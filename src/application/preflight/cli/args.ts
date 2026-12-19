import { readFileSync } from 'node:fs';

/**
 * Preflight CLI argument parsing for subcommands and legacy probe mode.
 */

import { PHAROS_ATLANTIC_CONFIG } from '../../../network.js';
import type { PolicySet } from '../../../types.js';
import type { SponsorRole } from '../../sponsor-roles.js';
import type { PayerKind } from '../../contract-payer.js';
import type { NativeSponsoredTransactionUnsigned } from '../../native-sponsored-transaction/index.js';
import type { PreflightRequest } from '../service.js';
import { readPolicy } from './policy.js';
import {
  PreflightCliUsageError,
  USAGE,
  flagValue,
  hasFlag,
} from './usage.js';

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
export function isLegacyProbe(argv: readonly string[]): boolean {
  return hasFlag(argv, '--sender') && !(COMMANDS as readonly string[]).includes(argv[0] ?? '');
}
