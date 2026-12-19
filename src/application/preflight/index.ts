/**
 * RAKSA unified preflight module.
 *
 * Shared preflight implementation used by both the SDK and CLI. Composes the
 * Policy Engine, Guard, and ChallengeSponsor read integration into a normalized
 * decision with three outcomes:
 *
 *   APPROVED | DECLINED | INCONCLUSIVE
 *
 * `runUnifiedPreflight` (in `./unified.js`) is the only authoritative producer
 * of APPROVED. `runPreflight` is a legacy sponsor-readiness probe that accepts
 * a caller-supplied sender address and never emits APPROVED.
 *
 * Read-only: no signing, broadcasting, `willPay` invocation, or quota
 * consumption is performed or reachable here. `src/index.ts` does not re-export
 * this module; import it through the `raksa/preflight` specifier.
 */
// The service: one implementation, no duplicates.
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

// CLI entry point, re-exported so tests and tooling can drive it in-process.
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

// Authoritative pipeline: the only entry point that can produce APPROVED.
// `runPreflight` above is a sponsor-readiness probe whose best outcome is
// INCONCLUSIVE.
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
