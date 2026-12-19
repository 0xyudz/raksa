/**
 * RAKSA preflight CLI.
 *
 * A thin argument parser and renderer around `runUnifiedPreflight`. It contains
 * no decision logic: it builds the input, calls the shared engine, and prints
 * the result.
 *
 * Subcommands:
 *   preflight   Verify a signed 0x53 envelope and decide
 *               APPROVED / REJECTED / INCONCLUSIVE against chain state.
 *               Read-only.
 *   sign        Produce canonical signed 0x53 bytes offline. Never broadcasts.
 *   submit      Broadcast already-signed bytes. The only write path; requires
 *               an explicit --broadcast flag.
 *   receipt     Read the receipt of an already-included transaction. Read-only.
 *
 * Legacy probe mode (`--sender ...`) calls `runPreflight` on an unsigned
 * transaction with a caller-supplied sender. It is a readiness probe and can
 * never emit APPROVED.
 *
 * Exit codes:
 *   0  APPROVED / success
 *   1  REJECTED / DECLINED (definitive negative)
 *   2  INCONCLUSIVE (no reliable decision established)
 *   3  usage or configuration error
 *   4  submission refused or failed
 *
 * No private key or environment-variable value is printed; only variable names.
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../../version.js';
import {
  PharosReadOnlyRpc,
  ReadOnlyRpcError,
  ReadOnlyRpcTransport,
  type EthCallRpc,
} from '../read-only-rpc.js';
import {
  runUnifiedPreflight,
  type UnifiedPreflightResult,
} from './unified.js';
import {
  renderPreflightText,
  runPreflight,
  serializePreflightResult,
  type PreflightRequest,
  type PreflightResult,
} from './service.js';
import type { PolicySet } from '../../types.js';
import type { SponsorRole } from '../sponsor-roles.js';
import { RpcSubmissionTransport } from '../pharos-0x53/transports/rpc-submission-transport.js';
import {
  ChallengeWalletSignerError,
  signChallengeTransaction,
} from '../challenge-wallets/signer.js';
import type { PayerKind } from '../contract-payer.js';
import type { NativeSponsoredTransactionUnsigned } from '../native-sponsored-transaction/index.js';
import { parseRawReceipt } from '../receipt-parser.js';
import { summarizeReceipt, type SenderBalanceObservation } from '../receipt-summary.js';
import {
  calculateActualFee,
  didRevert,
  ranOutOfGas,
  wasSuccessful,
} from '../../lens.js';

// Exit codes — one per decision class

export const EXIT_APPROVED = 0;
export const EXIT_DECLINED = 1;
export const EXIT_INCONCLUSIVE = 2;
export const EXIT_USAGE = 3;
export const EXIT_SUBMISSION = 4;

/** The exit code for a decision. Exported so a test can assert the mapping. */
export function exitCodeFor(result: { readonly outcome: string }): number {
  switch (result.outcome) {
    case 'APPROVED':
      return EXIT_APPROVED;
    case 'REJECTED':
    case 'DECLINED':
      return EXIT_DECLINED;
    case 'INCONCLUSIVE':
      return EXIT_INCONCLUSIVE;
    default:
      return EXIT_INCONCLUSIVE;
  }
}

// Argument parsing

/** Read the value of `--name value` or `--name=value`. */
function flagValue(argv: readonly string[], name: string): string | undefined {
  const withEquals = argv.find((token) => token.startsWith(`${name}=`));
  if (withEquals) return withEquals.slice(name.length + 1);

  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) return undefined;
  return next;
}

function hasFlag(argv: readonly string[], name: string): boolean {
  return argv.includes(name) || argv.some((token) => token.startsWith(`${name}=`));
}

/** A usage error: reported as exit 3, never as a decision. */
export class PreflightCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreflightCliUsageError';
  }
}

const USAGE = `RAKSA — sponsored-transaction preflight (Pharos Atlantic, chain ${PHAROS_ATLANTIC_CONFIG.chainId})

Usage:
  node dist/application/preflight/cli.js <command> [options]

Commands:
  preflight   Verify a signed 0x53 envelope and decide APPROVED / REJECTED /
              INCONCLUSIVE using live chain state. Read-only.
  sign        Sign a transaction with a challenge wallet key and print the
              canonical 0x53 bytes. Offline. Never broadcasts.
  submit      Broadcast already-signed bytes. Requires --broadcast.
  receipt     Read the receipt of an ALREADY-INCLUDED transaction. Read-only.

preflight options:
  --envelope <hex>            Signed 0x53 envelope (required)
  --policy <path>             PolicySet JSON file (required: the verdict is the
                              caller's policy applied to verified bytes)
  --sponsor-role <role>       faucet | challenge | targeted (default challenge)
  --sponsor <address>         Explicit sponsor address, checked against the role
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --safety-margin-bps <n>     Optional gas safety margin (default 2000)
  --json                      Emit machine-readable JSON

sign options:
  --role <A|B|C>              Which challenge wallet signs (required)
  --to <address>              Callee
  --data <hex>                Calldata
  --gas-limit <n>             Gas limit
  --max-fee-per-gas <n>       maxFeePerGas in wei
  --nonce <n>                 Sender nonce (default 0)
  --value <n>                 Call value in wei (default 0)
  --priority-fee <n>          maxPriorityFeePerGas in wei (default 0)
  --payer <address>           Sponsor contract address (default: the role's)
  --payer-kind <contract|eoa> Default: contract
  --json                      Emit machine-readable JSON

submit options:
  --payload <hex>             Signed 0x53 bytes (or --payload-file <path>)
  --broadcast                 Required confirmation; without it nothing is sent
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --json                      Emit machine-readable JSON

receipt options:
  --tx-hash <hash>            The transaction hash to look up (required)
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --json                      Emit machine-readable JSON

Global options:
  --version                   Print the package version and exit
  --help                      Print this text and exit

Exit codes:
  0 APPROVED/success, 1 REJECTED, 2 INCONCLUSIVE, 3 usage error,
  4 submission refused or failed.

The 'preflight' and 'sign' commands cannot sign-and-broadcast in one step, and
'submit' cannot sign. Signing and broadcasting are separate, separately
authorised actions.

'receipt' reads an ALREADY-INCLUDED transaction. It cannot cause inclusion, and
a null receipt means "pending or never sent", not "failed".`;

/** The recognised subcommands. */
export type CliCommand = 'preflight' | 'sign' | 'submit' | 'receipt';

const COMMANDS: readonly CliCommand[] = ['preflight', 'sign', 'submit', 'receipt'];

function parseCommand(argv: readonly string[]): CliCommand {
  const first = argv[0];
  if (first === undefined || first.startsWith('-')) {
    throw new PreflightCliUsageError(`A command is required.\n\n${USAGE}`);
  }
  if (!(COMMANDS as readonly string[]).includes(first)) {
    throw new PreflightCliUsageError(
      `Unknown command "${first}". Expected one of: ${COMMANDS.join(', ')}.\n\n${USAGE}`,
    );
  }
  return first as CliCommand;
}

/**
 * Rule fields that carry a numeric ceiling.
 *
 * These are the only fields the policy engine compares against a transaction
 * value, and therefore the only fields where an inexact number can change a
 * verdict.
 */
export const POLICY_BOUND_FIELDS: ReadonlySet<string> = new Set([
  'maxGasLimit',
  'maxValue',
  'maxSpendPerWallet',
]);

/**
 * `JSON.parse` reviver that recovers integer bounds exactly from the source text.
 *
 * `PolicySet` declares `maxGasLimit`, `maxValue` and `maxSpendPerWallet` as
 * `bigint`, but JSON has no `bigint`. A bare `JSON.parse` turns large bounds
 * into rounded doubles above `Number.MAX_SAFE_INTEGER` (2^53-1), which the
 * policy engine refuses to compare.
 *
 * Node passes the matched source text as the reviver's third argument. For a
 * bound field whose value is an unsafe integer, the exact `bigint` is
 * reconstructed from that text instead of the rounded double.
 *
 * It never touches fields outside {@link POLICY_BOUND_FIELDS}, never rewrites
 * already-safe integers, and never repairs malformed literals (`1.5`, `1e400`,
 * `-1`, `"300000"`, `null` are left as parsed for the engine's validator).
 * Only a plain integer literal is treated as an exact ceiling.
 */
export function revivePolicyBounds(
  key: string,
  value: unknown,
  context?: { readonly source?: string },
): unknown {  if (typeof value !== 'number') return value;
  if (!POLICY_BOUND_FIELDS.has(key)) return value;
  /* Already lossless: the engine accepts it as-is. Nothing to recover. */
  if (Number.isSafeInteger(value)) return value;

  const source = context?.source;
  if (typeof source !== 'string') return value; // No source text: leave it inexact.
  /* Only a plain integer literal. Exponents, fractions and signs are left alone. */
  if (!/^\d+$/.test(source)) return value;

  let exact: bigint;
  try {
    exact = BigInt(source);
  } catch {
    return value;
  }
  return exact;
}

/**
 * Read a `PolicySet` from disk, or throw a usage error.
 *
 * Unreadable files, invalid JSON and valid JSON that is not a policy set are
 * distinguished as configuration errors (exit 3), never as a decision.
 */
function readPolicy(path: string): PolicySet {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new PreflightCliUsageError(`Could not read policy file: ${path}`);
  }

  let parsed: unknown;
  try {
    /*
     * The cast is required because the ES2020 lib signature omits the third
     * reviver argument. Node supplies it; its absence leaves the value alone.
     */
    parsed = JSON.parse(
      raw,
      revivePolicyBounds as unknown as (this: unknown, key: string, value: unknown) => unknown,
    );
  } catch {
    throw new PreflightCliUsageError(`Policy file is not valid JSON: ${path}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new PreflightCliUsageError(
      `Policy file must contain a JSON object with a "rules" array: ${path}`,
    );
  }
  const candidate = parsed as { readonly rules?: unknown };
  if (!Array.isArray(candidate.rules)) {
    throw new PreflightCliUsageError(
      `Policy file has no "rules" array, so it is not a policy set: ${path}`,
    );
  }

  return parsed as PolicySet;
}

function parseSponsorRole(argv: readonly string[]): SponsorRole {
  const role = flagValue(argv, '--sponsor-role') ?? 'challenge';
  if (role !== 'faucet' && role !== 'challenge' && role !== 'targeted') {
    throw new PreflightCliUsageError(
      `--sponsor-role must be one of faucet | challenge | targeted, got "${role}"`,
    );
  }
  return role;
}

/** Parsed `preflight` invocation. */
export interface PreflightInvocation {
  readonly command: 'preflight';
  readonly envelope: string;
  readonly policy: PolicySet;
  readonly sponsorRole: SponsorRole;
  readonly sponsor?: `0x${string}`;
  readonly rpcUrl: string;
  readonly safetyMarginBps?: number;
  readonly json: boolean;
}

/** Parsed `sign` invocation. */
export interface SignInvocation {
  readonly command: 'sign';
  readonly role: 'A' | 'B' | 'C';
  readonly transaction: NativeSponsoredTransactionUnsigned;
  readonly payerKind: PayerKind;
  readonly json: boolean;
}

/** Parsed `submit` invocation. */
export interface SubmitInvocation {
  readonly command: 'submit';
  readonly payloadHex: string;
  readonly broadcast: boolean;
  readonly rpcUrl: string;
  readonly json: boolean;
}

/** Parsed `receipt` invocation. */
export interface ReceiptInvocation {
  readonly command: 'receipt';
  readonly transactionHash: string;
  readonly rpcUrl: string;
  readonly json: boolean;
}

export type CliInvocation =
  | PreflightInvocation
  | SignInvocation
  | SubmitInvocation
  | ReceiptInvocation;

/**
 * Build an invocation from argv.
 *
 * @throws {PreflightCliUsageError} on misuse.
 */
export function parseArgs(argv: readonly string[]): CliInvocation {
  const command = parseCommand(argv);
  const json = hasFlag(argv, '--json');

  if (command === 'preflight') {
    const envelope = flagValue(argv, '--envelope');
    const policyPath = flagValue(argv, '--policy');

    const missing = [
      ['--envelope', envelope],
      ['--policy', policyPath],
    ]
      .filter(([, value]) => value === undefined)
      .map(([name]) => name);

    if (missing.length > 0) {
      throw new PreflightCliUsageError(
        `Missing required option(s) for 'preflight': ${missing.join(', ')}\n\n${USAGE}`,
      );
    }

    const sponsor = flagValue(argv, '--sponsor');
    const margin = flagValue(argv, '--safety-margin-bps');

    return {
      command,
      envelope: envelope!,
      policy: readPolicy(policyPath!),
      sponsorRole: parseSponsorRole(argv),
      ...(sponsor === undefined ? {} : { sponsor: sponsor as `0x${string}` }),
      rpcUrl: flagValue(argv, '--rpc-url') ?? PHAROS_ATLANTIC_CONFIG.rpcUrl,
      ...(margin === undefined ? {} : { safetyMarginBps: Number(margin) }),
      json,
    };
  }

  if (command === 'sign') {
    const role = flagValue(argv, '--role');
    if (role !== 'A' && role !== 'B' && role !== 'C') {
      throw new PreflightCliUsageError(`--role must be A, B or C, got "${role ?? '(none)'}"`);
    }

    const missing = [
      ['--to', flagValue(argv, '--to')],
      ['--data', flagValue(argv, '--data')],
      ['--gas-limit', flagValue(argv, '--gas-limit')],
      ['--max-fee-per-gas', flagValue(argv, '--max-fee-per-gas')],
    ]
      .filter(([, value]) => value === undefined)
      .map(([name]) => name);

    if (missing.length > 0) {
      throw new PreflightCliUsageError(
        `Missing required option(s) for 'sign': ${missing.join(', ')}\n\n${USAGE}`,
      );
    }

    const payerKindArg = flagValue(argv, '--payer-kind') ?? 'contract';
    if (payerKindArg !== 'contract' && payerKindArg !== 'eoa') {
      throw new PreflightCliUsageError(
        `--payer-kind must be contract or eoa, got "${payerKindArg}"`,
      );
    }

    /*
     * The payer defaults to the role's own sponsor contract, which is what the
     * challenge uses. An explicit `--payer` overrides it.
     */
    const payer = flagValue(argv, '--payer') ?? PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge;

    return {
      command,
      role,
      transaction: {
        chainId: BigInt(PHAROS_ATLANTIC_CONFIG.chainId),
        nonce: BigInt(flagValue(argv, '--nonce') ?? '0'),
        maxPriorityFeePerGas: BigInt(flagValue(argv, '--priority-fee') ?? '0'),
        maxFeePerGas: BigInt(flagValue(argv, '--max-fee-per-gas')!),
        gasLimit: BigInt(flagValue(argv, '--gas-limit')!),
        to: flagValue(argv, '--to') as `0x${string}`,
        value: BigInt(flagValue(argv, '--value') ?? '0'),
        data: flagValue(argv, '--data') as `0x${string}`,
        accessList: [],
        payer: payer as `0x${string}`,
        payerData: '0x',
      },
      payerKind: payerKindArg,
      json,
    };
  }

  if (command === 'submit') {
    const inline = flagValue(argv, '--payload');
    const file = flagValue(argv, '--payload-file');

    if (inline === undefined && file === undefined) {
      throw new PreflightCliUsageError(
        `'submit' requires --payload <hex> or --payload-file <path>\n\n${USAGE}`,
      );
    }

    let payloadHex = inline;
    if (payloadHex === undefined) {
      try {
        payloadHex = readFileSync(file!, 'utf8').trim();
      } catch {
        throw new PreflightCliUsageError(`Could not read payload file: ${file}`);
      }
    }

    return {
      command,
      payloadHex: payloadHex!,
      broadcast: hasFlag(argv, '--broadcast'),
      rpcUrl: flagValue(argv, '--rpc-url') ?? PHAROS_ATLANTIC_CONFIG.rpcUrl,
      json,
    };
  }

  /* receipt */
  const hash = flagValue(argv, '--tx-hash');
  if (hash === undefined) {
    throw new PreflightCliUsageError(`'receipt' requires --tx-hash <hash>\n\n${USAGE}`);
  }
  return {
    command: 'receipt',
    transactionHash: hash,
    rpcUrl: flagValue(argv, '--rpc-url') ?? PHAROS_ATLANTIC_CONFIG.rpcUrl,
    json,
  };
}

// Rendering

/** Render a unified result as JSON, with bigints made JSON-safe. */
export function serializeUnifiedResult(result: UnifiedPreflightResult): string {
  return JSON.stringify(
    result,
    (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}

/** Render a unified result for a human. */
export function renderUnifiedResult(result: UnifiedPreflightResult): string {
  const lines: string[] = [];
  lines.push(`Outcome   : ${result.outcome}`);
  lines.push(`Reason    : ${result.reasonCode}`);
  lines.push(`Detail    : ${result.reason}`);
  lines.push('');
  lines.push('Checks:');
  for (const check of result.checks) {
    const mandatory = check.mandatory ? '' : ' (advisory)';
    lines.push(`  ${check.name.padEnd(20)} ${check.status}${mandatory}`);
    if (check.detail) lines.push(`    ${check.detail}`);
  }

  if (result.evidence !== null) {
    lines.push('');
    lines.push('Evidence:');
    lines.push(`  sender          : ${result.evidence.sender}`);
    lines.push(`  payer           : ${result.evidence.payer}`);
    lines.push(`  chainId         : ${result.evidence.chainId}`);
    lines.push(`  transactionHash : ${result.evidence.transactionHash}`);
    lines.push(`  block           : ${result.evidence.blockNumber ?? '(not pinned)'}`);
    lines.push(`  snapshotAtomic  : ${result.evidence.snapshotAtomic}`);
  }

  lines.push('');
  lines.push(
    'Nothing was signed and nothing was broadcast. A preflight approval is not ' +
      'inclusion and not execution.',
  );
  return lines.join('\n');
}

/*
 * Legacy probe mode — retained unchanged for compatibility.
 *
 * `--sender ...` describes an unsigned transaction with a caller-supplied
 * sender. It is a readiness probe through `runPreflight`: it never sees a
 * signature, estimates gas, or simulates the target, and its best outcome is
 * INCONCLUSIVE (`SPONSOR_READY_UNVERIFIED`). It can never emit APPROVED.
 */

/** Build a {@link PreflightRequest} from legacy argv. */
export function parsePreflightArgs(argv: readonly string[]): {
  request: PreflightRequest;
  rpcUrl: string;
  json: boolean;
  dryRun: boolean;
} {
  const dryRun = hasFlag(argv, '--dry-run');
  const json = hasFlag(argv, '--json');

  const sender = flagValue(argv, '--sender');
  const to = flagValue(argv, '--to');
  const data = flagValue(argv, '--data');

  const missing = [
    ['--sender', sender],
    ['--to', to],
    ['--data', data],
    ['--gas-limit', flagValue(argv, '--gas-limit')],
    ['--max-fee-per-gas', flagValue(argv, '--max-fee-per-gas')],
  ]
    .filter(([, value]) => value === undefined)
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new PreflightCliUsageError(`Missing required option(s): ${missing.join(', ')}\n\n${USAGE}`);
  }

  const roleArg = flagValue(argv, '--sponsor-role') ?? 'challenge';
  if (roleArg !== 'faucet' && roleArg !== 'challenge' && roleArg !== 'targeted') {
    throw new PreflightCliUsageError(
      `--sponsor-role must be one of faucet | challenge | targeted, got "${roleArg}"`,
    );
  }

  let policy: PolicySet | undefined;
  const policyPath = flagValue(argv, '--policy');
  if (policyPath !== undefined) {
    policy = readPolicy(policyPath);
  }

  const sponsor = flagValue(argv, '--sponsor');

  const request: PreflightRequest = {
    chainId: PHAROS_ATLANTIC_CONFIG.chainId,
    nonce: Number(flagValue(argv, '--nonce') ?? '0'),
    gasLimit: BigInt(flagValue(argv, '--gas-limit')!),
    maxFeePerGas: BigInt(flagValue(argv, '--max-fee-per-gas')!),
    maxPriorityFeePerGas: BigInt(flagValue(argv, '--priority-fee') ?? '0'),
    to: to as `0x${string}`,
    value: BigInt(flagValue(argv, '--value') ?? '0'),
    data: data as `0x${string}`,
    sender: sender as `0x${string}`,
    sponsorRole: roleArg as SponsorRole,
    ...(sponsor === undefined ? {} : { sponsor: sponsor as `0x${string}` }),
    ...(policy !== undefined ? { policy } : {}),
  };

  return {
    request,
    rpcUrl: flagValue(argv, '--rpc-url') ?? PHAROS_ATLANTIC_CONFIG.rpcUrl,
    json,
    dryRun,
  };
}

/** True when argv selects the legacy probe style rather than a subcommand. */
function isLegacyProbe(argv: readonly string[]): boolean {
  return hasFlag(argv, '--sender') && !(COMMANDS as readonly string[]).includes(argv[0] ?? '');
}

/** Run the legacy readiness probe. */
async function runLegacyProbe(
  argv: readonly string[],
  deps: PreflightCliDeps,
): Promise<number> {
  let parsed: ReturnType<typeof parsePreflightArgs>;

  try {
    parsed = parsePreflightArgs(argv);
  } catch (error) {
    if (error instanceof PreflightCliUsageError) {
      console.error(error.message);
      return EXIT_USAGE;
    }
    throw error;
  }

  const { request, rpcUrl, json, dryRun } = parsed;

  if (!json) {
    console.log('RAKSA preflight — read-only. This command cannot sign, broadcast, or reserve quota.');
    console.log(`Endpoint: ${rpcUrl}`);
    if (dryRun) console.log('Mode: --dry-run (no RPC request will be issued)');
    console.log('');
  }

  /*
   * `--dry-run` still runs the ONE shared service; it only replaces the
   * transport with one that refuses to touch the network.
   */
  const rpc = dryRun
    ? offlineRpc()
    : (deps.rpcFactory?.(rpcUrl) ??
      new PharosReadOnlyRpc(
        new ReadOnlyRpcTransport({ rpcUrl, timeoutMs: 10_000, maxAttempts: 3 }),
      ));

  const result = await runPreflight(request, { rpc });

  console.log(json ? serializePreflightResult(result) : renderPreflightText(result));

  return exitCodeForLegacy(result);
}

/** The legacy exit-code mapping, over `PreflightResult`. */
function exitCodeForLegacy(result: PreflightResult): number {
  switch (result.outcome) {
    case 'APPROVED':
      return EXIT_APPROVED;
    case 'DECLINED':
      return EXIT_DECLINED;
    case 'INCONCLUSIVE':
      return EXIT_INCONCLUSIVE;
  }
}

// Main

/**
 * Injectable dependencies for {@link main}.
 *
 * `rpcFactory` and `submissionFetch` exist so tests can drive the real code path
 * without network access; they substitute only the transport, not the decision
 * engine. `signerEnv` supplies a scoped environment instead of the process
 * environment.
 */
export interface PreflightCliDeps {
  readonly rpcFactory?: (rpcUrl: string) => EthCallRpc;
  readonly signerEnv?: Record<string, string | undefined>;
  /** Injected fetch for the submission transport, for offline tests. */
  readonly submissionFetch?: typeof fetch;
}

/** An offline transport whose every read fails; used for `--dry-run`. */
function offlineRpc(): EthCallRpc {
  const refuse = async (): Promise<never> => {
    throw new ReadOnlyRpcError('TRANSPORT', 'no RPC transport was supplied');
  };
  return {
    ethCall: refuse,
    getCode: refuse,
    getBlockByNumber: refuse,
    getBlockNumber: refuse,
  };
}

/**
 * Run the CLI.
 *
 * Returns the process exit code rather than calling `process.exit`, so a test
 * can drive it in-process and observe the code for each decision class.
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  deps: PreflightCliDeps = {},
): Promise<number> {
  if (hasFlag(argv, '--help') || hasFlag(argv, '-h')) {
    console.log(USAGE);
    return EXIT_APPROVED;
  }

  /*
   * Version comes from `src/version.ts` (which reads `package.json`). It is
   * handled before command parsing, so it reads no policy file, envelope,
   * environment variable, or network.
   */
  if (hasFlag(argv, '--version') || hasFlag(argv, '-v')) {
    console.log(`${PACKAGE_NAME}@${PACKAGE_VERSION}`);
    return EXIT_APPROVED;
  }

  /*
   * Two invocation styles, one entry point. The legacy probe is selected only
   * by `--sender` and never by a subcommand name.
   */
  if (isLegacyProbe(argv)) {
    return runLegacyProbe(argv, deps);
  }

  let invocation: CliInvocation;
  try {
    invocation = parseArgs(argv);
  } catch (error) {
    if (error instanceof PreflightCliUsageError) {
      console.error(error.message);
      return EXIT_USAGE;
    }
    throw error;
  }

  switch (invocation.command) {
    case 'preflight':
      return runPreflightCommand(invocation, deps);
    case 'sign':
      return runSignCommand(invocation, deps);
    case 'submit':
      return runSubmitCommand(invocation, deps);
    case 'receipt':
      return runReceiptCommand(invocation, deps);
  }
}

// preflight

async function runPreflightCommand(
  invocation: PreflightInvocation,
  deps: PreflightCliDeps,
): Promise<number> {
  const { envelope, policy, sponsorRole, sponsor, rpcUrl, safetyMarginBps, json } = invocation;

  if (!json) {
    console.log('RAKSA preflight — read-only. Nothing is signed or broadcast.');
    console.log(`Endpoint: ${rpcUrl}`);
    console.log(`Sponsor role: ${sponsorRole}`);
    console.log('');
  }

  const rpc =
    deps.rpcFactory?.(rpcUrl) ??
    new PharosReadOnlyRpc(
      new ReadOnlyRpcTransport({ rpcUrl, timeoutMs: 10_000, maxAttempts: 3 }),
    );

  const result = await runUnifiedPreflight({
    envelope,
    policy,
    chainId: BigInt(PHAROS_ATLANTIC_CONFIG.chainId),
    rpc,
    sponsorRole,
    ...(sponsor === undefined ? {} : { sponsor }),
    ...(safetyMarginBps === undefined ? {} : { safetyMarginBps }),
  });

  console.log(json ? serializeUnifiedResult(result) : renderUnifiedResult(result));
  return exitCodeFor(result);
}

// sign

async function runSignCommand(
  invocation: SignInvocation,
  deps: PreflightCliDeps,
): Promise<number> {
  const { role, transaction, payerKind, json } = invocation;

  /*
   * The environment is supplied explicitly; the default is the process
   * environment, where challenge keys live. No key value is ever printed.
   */
  const env = deps.signerEnv ?? (process.env as Record<string, string | undefined>);

  try {
    const signed = await signChallengeTransaction({ env, role, transaction, payerKind });

    if (json) {
      console.log(
        JSON.stringify(
          {
            role: signed.role,
            sender: signed.sender,
            payer: signed.payer,
            serialized: signed.serialized,
            transactionHash: signed.transactionHash,
            byteLength: signed.byteLength,
            verified: signed.verified,
            broadcast: signed.broadcast,
          },
          null,
          2,
        ),
      );
    } else {
      console.log('RAKSA sign — offline. Nothing was broadcast.');
      console.log(`Role            : ${signed.role}`);
      console.log(`Sender          : ${signed.sender}`);
      console.log(`Payer           : ${signed.payer}`);
      console.log(`Transaction hash: ${signed.transactionHash}`);
      console.log(`Byte length     : ${signed.byteLength}`);
      console.log('');
      console.log('Signed payload:');
      console.log(signed.serialized);
    }
    return EXIT_APPROVED;
  } catch (error) {
    if (error instanceof ChallengeWalletSignerError) {
      /* The message names an env var, never a value. */
      console.error(`Cannot sign: ${error.message}`);
      return EXIT_USAGE;
    }
    console.error(
      `Signing failed: ${error instanceof Error ? error.message : 'unexpected failure'}`,
    );
    return EXIT_USAGE;
  }
}

// submit

async function runSubmitCommand(
  invocation: SubmitInvocation,
  deps: PreflightCliDeps,
): Promise<number> {
  const { payloadHex, broadcast, rpcUrl, json } = invocation;

  /*
   * Explicit broadcast gate: without `--broadcast` this command reports what it
   * would send and exits 0 having sent nothing. Broadcast is never reachable by
   * default or inherited configuration.
   */
  if (!broadcast) {
    if (json) {
      console.log(
        JSON.stringify(
          {
            broadcast: false,
            reason: 'refused: --broadcast was not supplied',
            payloadByteLength: Math.max(0, (payloadHex.length - 2) / 2),
            endpoint: rpcUrl,
          },
          null,
          2,
        ),
      );
    } else {
      console.log('RAKSA submit — NOT SENT.');
      console.log('Reason: --broadcast was not supplied.');
      console.log(`Endpoint: ${rpcUrl}`);
      console.log(`Payload byte length: ${Math.max(0, (payloadHex.length - 2) / 2)}`);
      console.log('');
      console.log('Nothing was broadcast. Re-run with --broadcast to send.');
    }
    return EXIT_APPROVED;
  }

  const transport = new RpcSubmissionTransport({
    rpcUrl,
    ...(deps.submissionFetch === undefined ? {} : { fetchImpl: deps.submissionFetch }),
  });

  const outcome = await transport.submit({
    /* The attestation is a boundary-internal capability; a direct broadcast from
     * the CLI does not travel through `submitVerifiedEnvelope`, so there is no
     * attestation to carry. The transport only requires the payload. */
    attestation: undefined as never,
    payloadHex,
  });

  if (json) {
    console.log(JSON.stringify(outcome, null, 2));
  } else if (outcome.accepted) {
    console.log('RAKSA submit — ACCEPTED by the node.');
    console.log(outcome.detail);
  } else {
    console.log('RAKSA submit — NOT ACCEPTED.');
    console.log(outcome.detail);
    if ((outcome as { outcomeUnknown?: boolean }).outcomeUnknown) {
      console.log('');
      console.log(
        'The outcome is UNKNOWN: the request may have been accepted. Do NOT ' +
          'retry blindly — check the transaction hash first.',
      );
    }
  }

  return outcome.accepted ? EXIT_APPROVED : EXIT_SUBMISSION;
}

// receipt

async function runReceiptCommand(
  invocation: ReceiptInvocation,
  deps: PreflightCliDeps,
): Promise<number> {
  const { transactionHash, json, rpcUrl } = invocation;

  /*
   * Read an already-included transaction's receipt. `null` means the node does
   * not know the hash (pending or never sent); it is reported as PENDING/UNKNOWN,
   * never as a failure or a success.
   */
  const rpc =
    deps.rpcFactory?.(rpcUrl) ??
    new PharosReadOnlyRpc(new ReadOnlyRpcTransport({ rpcUrl, timeoutMs: 10_000, maxAttempts: 3 }));

  let receipt: Record<string, unknown> | null;
  try {
    /*
     * `getTransactionReceipt` is optional on `EthCallRpc`; absence is reported
     * as "cannot read", never worked around with a guess.
     */
    if (typeof rpc.getTransactionReceipt !== 'function') {
      throw new Error('the supplied RPC transport cannot read transaction receipts');
    }
    receipt = await rpc.getTransactionReceipt(transactionHash);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unexpected failure';
    if (json) {
      console.log(
        JSON.stringify(
          { status: 'UNREADABLE', transactionHash, reason: detail },
          null,
          2,
        ),
      );
    } else {
      console.log('RAKSA receipt — COULD NOT READ.');
      console.log(`Transaction hash: ${transactionHash}`);
      console.log(`Reason: ${detail}`);
    }
    /*
     * Exit 2, not 4: an unreadable receipt is absence of evidence, not a
     * submission failure.
     */
    return EXIT_INCONCLUSIVE;
  }

  if (receipt === null) {
    if (json) {
      console.log(
        JSON.stringify(
          {
            status: 'NOT_FOUND',
            transactionHash,
            reason:
              'The node returned null: the transaction is pending, or it was never submitted. ' +
              'A null receipt is NOT proof of failure.',
          },
          null,
          2,
        ),
      );
    } else {
      console.log('RAKSA receipt — NOT FOUND.');
      console.log(`Transaction hash: ${transactionHash}`);
      console.log(
        'The node returned null: the transaction is pending, or it was never submitted. ' +
          'A null receipt is NOT proof of failure.',
      );
    }
    return EXIT_INCONCLUSIVE;
  }

  /*
   * Report what the node returned and interpret it via `lens.ts`. The parse is
   * strict: a malformed receipt is reported as unreadable, never cast.
   */
  const parsed = parseRawReceipt(receipt);

  if (!parsed.ok) {
    if (json) {
      console.log(
        JSON.stringify(
          {
            status: 'MALFORMED',
            transactionHash,
            code: parsed.code,
            reason: parsed.detail,
            raw: receipt,
          },
          null,
          2,
        ),
      );
    } else {
      console.log('RAKSA receipt — MALFORMED.');
      console.log(`Transaction hash: ${transactionHash}`);
      console.log(`Reason: ${parsed.detail}`);
    }
    return EXIT_INCONCLUSIVE;
  }

  const r = parsed.receipt;
  const succeeded = wasSuccessful(r);
  const reverted = didRevert(r);
  const outOfGas = ranOutOfGas(r);
  const fee = calculateActualFee(r);

  /*
   * The receipt's `payer` field echoes the payer the transaction declared; it
   * is not proof of who paid. Derive the fee bearer from the sender balance
   * delta across the receipt's block (two `eth_getBalance` reads). If balance
   * reads are unavailable, report UNVERIFIED with the reason rather than
   * assuming from `payer`.
   */
  let senderBalance: SenderBalanceObservation | null = null;
  let senderBalanceFailure: string | null = null;
  if (typeof rpc.getBalance === 'function' && r.blockNumber > 0n) {
    try {
      const beforeTag = `0x${(r.blockNumber - 1n).toString(16)}`;
      const afterTag = `0x${r.blockNumber.toString(16)}`;
      const beforeRaw = await rpc.getBalance(r.from, beforeTag);
      const afterRaw = await rpc.getBalance(r.from, afterTag);
      const before = BigInt(beforeRaw);
      const after = BigInt(afterRaw);
      senderBalance = {
        address: r.from,
        blockNumberBefore: (r.blockNumber - 1n).toString(),
        blockNumberAfter: r.blockNumber.toString(),
        balanceBeforeWei: before.toString(),
        balanceAfterWei: after.toString(),
        deltaWei: (after - before).toString(),
      };
    } catch (error) {
      senderBalanceFailure =
        error instanceof Error ? error.message : 'the sender balance read failed';
    }
  } else {
    senderBalanceFailure =
      typeof rpc.getBalance !== 'function'
        ? 'this transport has no eth_getBalance'
        : 'the receipt is in genesis; there is no prior block to read';
  }

  const summary = summarizeReceipt(r, typeof receipt['type'] === 'string' ? receipt['type'] : null, {
    senderBalance,
    senderBalanceFailure,
  });

  if (json) {
    console.log(
      JSON.stringify(
        {
          status: 'FOUND',
          transactionHash,
          receipt,
          analysis: {
            succeeded,
            reverted,
            outOfGas,
            gasUsed: r.gasUsed.toString(),
            effectiveGasPriceWei: r.gasPrice.toString(),
            actualFeeWei: fee.toString(),
            /*
             * The receipt may carry the 0x53 payer field, but it is not payment
             * proof — see `sponsorPayment` and `feeBearer` below.
             */
            payer: r.payer ?? null,
            payerSource:
              r.payer === undefined
                ? 'not reported'
                : 'node-reported receipt field',
            revertReason: r.revertReason ?? null,
            /* Fee attribution derived from the sender balance delta. */
            feeBearer: summary.feeBearer,
            feeBearerDetail: summary.feeBearerDetail,
            sponsorPayment: summary.sponsorPayment,
            sponsorPaymentDetail: summary.sponsorPaymentDetail,
            senderBalance: summary.senderBalance,
            quotaReservations: summary.quotaReservations,
          },
        },
        null,
        2,
      ),
    );
  } else {
    console.log('RAKSA receipt — FOUND.');
    console.log(`Transaction hash : ${transactionHash}`);
    console.log(`Block number     : ${r.blockNumber.toString()}`);
    console.log(`Status           : ${r.status === 1 ? '0x1 (success)' : '0x0 (reverted)'}`);
    console.log(`Gas used         : ${r.gasUsed.toString()}`);
    console.log(`Effective price  : ${r.gasPrice.toString()} wei`);
    console.log(`Actual fee       : ${fee.toString()} wei`);
    console.log(`From             : ${r.from}`);
    console.log(`To               : ${r.to ?? '(contract creation)'}`);
    console.log(`Out of gas       : ${outOfGas ? 'yes (gasUsed == gasLimit, reverted)' : 'no'}`);
    console.log(`Revert reason    : ${r.revertReason ?? '(not reported by the node)'}`);
    console.log(`Reported payer   : ${r.payer ?? '(not reported by the node)'}`);
    console.log(`Fee bearer       : ${summary.feeBearer}`);
    console.log(`  ${summary.feeBearerDetail}`);
    console.log(`Sponsor payment  : ${summary.sponsorPayment}`);
    console.log(`  ${summary.sponsorPaymentDetail}`);
    console.log(
      `Quota logs       : ${summary.quotaReservations.length === 0 ? 'none decoded (quota consumption unknown, not zero)' : `${summary.quotaReservations.length} QuotaReserved log(s)`}`,
    );
    console.log('');
    console.log(
      succeeded
        ? 'The transaction executed successfully. This says nothing about whether the ' +
            'sponsor paid — see the fee bearer above.'
        : reverted
          ? 'The transaction REVERTED but was still included, and gas was still consumed. ' +
            'An included-but-reverted transaction is a real, paid outcome, not a failure to send.'
          : 'The receipt status was not interpretable.',
    );
  }

  return EXIT_APPROVED;
}

/*
 * Run only when invoked as a script, so importing this module in a test does
 * not execute a network request. Compare `pathToFileURL(process.argv[1])`
 * against this module's URL rather than matching the filename, which other CLIs
 * share.
 */
const invokedDirectly =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      // Value-free last-resort handler: no request payloads, no environment
      // contents, no key material.
      console.error('Fatal:', error instanceof Error ? error.message : 'unexpected failure');
      process.exitCode = EXIT_USAGE;
    });
}
