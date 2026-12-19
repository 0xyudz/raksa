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

import { pathToFileURL } from 'node:url';

import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../../version.js';
import {
  PharosReadOnlyRpc,
  ReadOnlyRpcError,
  ReadOnlyRpcTransport,
  type EthCallRpc,
} from '../read-only-rpc.js';
import { runUnifiedPreflight } from './unified.js';
import {
  renderPreflightText,
  runPreflight,
  serializePreflightResult,
  type PreflightRequest,
  type PreflightResult,
} from './service.js';
import { RpcSubmissionTransport } from '../pharos-0x53/transports/rpc-submission-transport.js';
import {
  ChallengeWalletSignerError,
  signChallengeTransaction,
} from '../challenge-wallets/signer.js';
import { parseRawReceipt } from '../receipt-parser.js';
import { summarizeReceipt, type SenderBalanceObservation } from '../receipt-summary.js';
import {
  calculateActualFee,
  didRevert,
  ranOutOfGas,
  wasSuccessful,
} from '../../lens.js';

import {
  EXIT_APPROVED,
  EXIT_DECLINED,
  EXIT_INCONCLUSIVE,
  EXIT_SUBMISSION,
  EXIT_USAGE,
  PreflightCliUsageError,
  USAGE,
  exitCodeFor,
  hasFlag,
} from './cli/usage.js';
import {
  isLegacyProbe,
  parseArgs,
  parsePreflightArgs,
  type CliInvocation,
  type PreflightInvocation,
  type ReceiptInvocation,
  type SignInvocation,
  type SubmitInvocation,
} from './cli/args.js';
import { renderUnifiedResult, serializeUnifiedResult } from './cli/render.js';

export {
  EXIT_APPROVED,
  EXIT_DECLINED,
  EXIT_INCONCLUSIVE,
  EXIT_SUBMISSION,
  EXIT_USAGE,
  PreflightCliUsageError,
  exitCodeFor,
} from './cli/usage.js';
export { POLICY_BOUND_FIELDS, revivePolicyBounds } from './cli/policy.js';
export {
  parseArgs,
  parsePreflightArgs,
  type CliCommand,
  type CliInvocation,
  type PreflightInvocation,
  type ReceiptInvocation,
  type SignInvocation,
  type SubmitInvocation,
} from './cli/args.js';
export { renderUnifiedResult, serializeUnifiedResult } from './cli/render.js';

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
