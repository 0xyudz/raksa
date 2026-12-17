/**
 * RAKSA — Unified Preflight Module (R8)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS
 * ─────────────────────────────────────────────────────────────────────────────
 * The single, shared preflight implementation used by BOTH the SDK and the CLI.
 * It composes the existing Policy Engine, Guard, and ChallengeSponsor read
 * integration into one evidence-producing workflow and returns a normalized
 * decision with exactly three possible outcomes:
 *
 *   APPROVED | DECLINED | INCONCLUSIVE
 *
 * The CLI (`./cli.js`) parses arguments and renders results. It contains no
 * decision logic, so the two surfaces cannot disagree about what the answer is.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SCOPE — READ-ONLY, AND DELIBERATELY SO
 * ─────────────────────────────────────────────────────────────────────────────
 * EXPLICITLY NOT IN THIS MODULE
 *   - Transaction signing                 (no signing capability exists here)
 *   - Transaction broadcasting            (no write RPC method is reachable)
 *   - `willPay` invocation                (it reserves quota; preview uses the
 *                                          `view` function `checkPayment`)
 *   - Sponsor quota consumption
 *   - Contract deployment
 *   - FaucetSponsor / TargetedSponsor substitution
 *
 * NOTE ON `src/index.ts`
 *   `src/index.ts` is a frozen, integrity-pinned file and is therefore NOT
 *   modified to re-export this module. Import by path:
 *     import { runPreflight } from './application/preflight/index.js'
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MINIMAL SDK EXAMPLE
 * ─────────────────────────────────────────────────────────────────────────────
 *   import { runPreflight, renderPreflightText } from '.../application/preflight/index.js';
 *   import { PharosReadOnlyRpc, ReadOnlyRpcTransport } from '.../application/read-only-rpc.js';
 *
 *   const rpc = new PharosReadOnlyRpc(
 *     new ReadOnlyRpcTransport({ rpcUrl: 'https://atlantic.dplabs-internal.com' }),
 *   );
 *
 *   const result = await runPreflight(
 *     {
 *       chainId: 688689,
 *       nonce: 1,
 *       gasLimit: 150_000n,
 *       maxFeePerGas: 10_000_000_000n,
 *       to: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
 *       data: '0xa444f5e9...',
 *       sender: '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc',
 *       sponsorRole: 'challenge',   // explicit: never defaulted
 *     },
 *     { rpc },
 *   );
 *
 *   if (result.outcome === 'APPROVED') { ... }
 *   else if (result.outcome === 'DECLINED') { ... }
 *   else { /* INCONCLUSIVE: retry later, do NOT treat as a refusal *\/ }
 */
/* The service: one implementation, no duplicates. */
export type {
  PreflightContext,
  PreflightDiagnostic,
  PreflightGuarantees,
  PreflightOutcome,
  PreflightReadRecord,
  PreflightReasonCode,
  PreflightRequest,
  PreflightResult,
  PreflightSponsorSummary,
  PreflightStage,
  PreflightStageName,
  PreflightTransactionSummary,
  SnapshotMetadata,
} from './service.js';
export {
  REASON_CODE_OUTCOME,
  renderPreflightText,
  runPreflight,
  serializePreflightResult,
} from './service.js';

/* The CLI entry point, re-exported so tests and tooling can drive it in-process. */
export type { PreflightCliDeps } from './cli.js';
export {
  EXIT_APPROVED,
  EXIT_DECLINED,
  EXIT_INCONCLUSIVE,
  EXIT_SUBMISSION,
  EXIT_USAGE,
  PreflightCliUsageError,
  exitCodeFor,
  main as runPreflightCli,
  parseArgs,
  parsePreflightArgs,
  renderUnifiedResult,
  serializeUnifiedResult,
} from './cli.js';
export type {
  CliCommand,
  CliInvocation,
  PreflightInvocation,
  ReceiptInvocation,
  SignInvocation,
  SubmitInvocation,
} from './cli.js';

/*
 * ── R14.0 (C12): the authoritative pipeline ────────────────────────────────
 *
 * This is the ONLY entry point that can produce APPROVED. `runPreflight` above
 * is retained as a sponsor-readiness probe: it never sees a signature, never
 * estimates gas, and never simulates the target, so its best outcome is
 * INCONCLUSIVE.
 */
export type {
  CheckName,
  CheckResult,
  CheckStatus,
  UnifiedEvidence,
  UnifiedGuarantees,
  UnifiedOutcome,
  UnifiedPreflightInput,
  UnifiedPreflightResult,
  UnifiedReasonCode,
} from './unified.js';
export { UNIFIED_REASON_OUTCOME, runUnifiedPreflight } from './unified.js';
