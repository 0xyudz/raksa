/**
 * RAKSA Sponsored Transaction Middleware
 * 
 * Orchestration layer connecting RAKSA SDK and Pharos client.
 */

import type {
  SponsoredTransaction,
  PolicySet,
  PolicyValidationResult,
  PreflightReport,
} from '../types.js';
import {
  validatePolicy,
  runPreflightValidation,
} from '../guard.js';
import { PharosClient, PharosClientError } from './pharos-client.js';

/**
 * R10: structural validation of a policy result before it can authorise a
 * submission.
 *
 * This defends against a result that is malformed, truncated, deserialized
 * from untrusted JSON, or produced by a future engine version that introduced
 * a status this build does not understand. A shape we cannot fully interpret
 * must never be read as an approval.
 */
export function isWellFormedPolicyResult(result: unknown): result is PolicyValidationResult {
  /*
   * R11 (WS-C): the entire check is wrapped in try/catch.
   *
   * A structural validator inspects untrusted input, so it must be total: a
   * throwing getter, a Proxy trap, or a getter that recurses must yield
   * `false`, never an exception. An exception escaping here would propagate out
   * of `submitSponsoredTransaction` and bypass every gate below it â€” which is
   * exactly the failure mode R10-B13 guards against.
   */
  try {
    return isWellFormedPolicyResultUnsafe(result);
  } catch {
    return false;
  }
}

function isWellFormedPolicyResultUnsafe(result: unknown): result is PolicyValidationResult {
  if (typeof result !== 'object' || result === null) return false;

  const candidate = result as Partial<PolicyValidationResult>;

  if (typeof candidate.passed !== 'boolean') return false;
  if (typeof candidate.conclusive !== 'boolean') return false;
  if (typeof candidate.explanation !== 'string') return false;
  if (!Array.isArray(candidate.ruleResults)) return false;
  if (!Array.isArray(candidate.blockingViolations)) return false;
  if (!Array.isArray(candidate.advisoryViolations)) return false;
  if (!Array.isArray(candidate.indeterminate)) return false;
  if (!Array.isArray(candidate.mandatoryIndeterminate)) return false;

  const KNOWN_STATUSES: readonly string[] = ['PASS', 'FAIL', 'INDETERMINATE'];

  for (const rule of candidate.ruleResults) {
    if (typeof rule !== 'object' || rule === null) return false;
    const entry = rule as unknown as Record<string, unknown>;
    if (typeof entry['ruleId'] !== 'string') return false;
    if (typeof entry['passed'] !== 'boolean') return false;
    if (typeof entry['status'] !== 'string') return false;
    if (!KNOWN_STATUSES.includes(entry['status'] as string)) return false;
    // `passed` must remain a faithful projection of `status`.
    if (entry['passed'] !== (entry['status'] === 'PASS')) return false;
  }

  // `conclusive` must not contradict the mandatory-indeterminate list.
  if (candidate.conclusive === true && candidate.mandatoryIndeterminate.length > 0) return false;
  // A result may not claim to have passed while carrying an indeterminate mandatory rule.
  if (candidate.passed === true && candidate.mandatoryIndeterminate.length > 0) return false;

  return true;
}

/**
 * R11 (P0-3): explicit policy enforcement mode.
 *
 * Before R11 the policy stage was wrapped in `if (request.sponsorPolicy)`, so
 * omitting the policy silently skipped enforcement and proceeded to submission.
 * "No policy supplied" and "policy satisfied" were indistinguishable â€” a
 * fail-open shape (R10 finding F-3).
 *
 *   - `'enforced'` â€” a valid `sponsorPolicy` is REQUIRED. Missing, malformed, or
 *     contradictory input is rejected locally before any transport call.
 *   - `'none'`     â€” the caller explicitly opts out of policy enforcement. This
 *     is a deliberate, auditable decision, surfaced in the result and logged.
 *
 * Omitting `policyMode` does NOT imply `'none'`. It is treated as `'enforced'`,
 * because the fail-closed default must never be "skip the check". Callers that
 * genuinely do not want a policy must say so.
 */
export type PolicyMode = 'enforced' | 'none';

/**
 * R11 (P0-3): structural validation of a `PolicySet` before it is evaluated.
 *
 * A policy object that is missing its `rules` array, or carries an
 * `evaluationMode` this build does not understand, cannot be evaluated
 * faithfully. Rejecting it here keeps "the policy was unusable" distinct from
 * "the policy was evaluated and rejected".
 */
export function isWellFormedPolicySet(candidate: unknown): candidate is PolicySet {
  /*
   * R11 (WS-C): total function, same reasoning as `isWellFormedPolicyResult`.
   * A throwing `rules` getter must produce `false`, not an escaped exception.
   */
  try {
    return isWellFormedPolicySetUnsafe(candidate);
  } catch {
    return false;
  }
}

function isWellFormedPolicySetUnsafe(candidate: unknown): candidate is PolicySet {
  if (typeof candidate !== 'object' || candidate === null) return false;

  const policy = candidate as Partial<PolicySet>;

  if (typeof policy.id !== 'string') return false;
  if (typeof policy.name !== 'string') return false;
  if (!Array.isArray(policy.rules)) return false;
  if (policy.evaluationMode !== 'ALL' && policy.evaluationMode !== 'ANY') return false;

  for (const rule of policy.rules) {
    if (typeof rule !== 'object' || rule === null) return false;
    const entry = rule as unknown as Record<string, unknown>;
    if (typeof entry['id'] !== 'string') return false;
    if (typeof entry['type'] !== 'string') return false;
  }

  return true;
}

export interface SubmissionRequest {
  transaction: SponsoredTransaction;
  /**
   * R11: enforcement mode. Omitted â‡’ `'enforced'` (fail-closed default).
   * Use `'none'` to explicitly opt out of policy enforcement.
   */
  policyMode?: PolicyMode;
  sponsorPolicy?: PolicySet;
  sponsorAddress?: string;
}

export interface SubmissionSuccess {
  status: 'success';
  transactionHash: string;
  submitted: number;
  sponsorAddress: string | null;
  policyUsed: PolicySet | null;
  /** R11: the effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

export interface SubmissionRejected {
  status: 'rejected_local';
  reason: string;
  details: PreflightReport | null;
  policyRejection: boolean;
  submitted: number;
  /** R11: the effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

export interface SubmissionFailed {
  status: 'rejected_pharos';
  reason: string;
  pharosError: PharosClientError;
  submitted: number;
  /** R11: the effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

/**
 * R12.3i (W1-1/W1-2): submission is deliberately unavailable.
 *
 * Every gate above this point may have been satisfied — the chain matched, the
 * protocol preflight passed, and the policy conclusively approved — and the
 * middleware still stops here. That is the intended, explicit end state until
 * W2 installs a submission boundary that binds the exact canonical bytes to the
 * exact verified identity.
 *
 * This is a DISTINCT variant, not a `rejected_local`, for one concrete reason:
 * Challenge 01 requires that a genuine policy decline be distinguishable from
 * an infrastructure failure. If "submission is disabled" were reported as a
 * local rejection with `policyRejection: true`, it would be indistinguishable
 * from "the policy said no" and could be mis-recorded as decline evidence. The
 * dedicated status makes that misclassification impossible.
 */
export interface SubmissionDisabled {
  status: 'submission_disabled';
  reason: string;
  details: PreflightReport | null;
  submitted: number;
  /** R11: the effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
  /** Always `false`: a disabled submission is never a policy decline. */
  policyRejection: false;
}

export type SubmissionResult =
  | SubmissionSuccess
  | SubmissionRejected
  | SubmissionFailed
  | SubmissionDisabled;

/** R11: one structured log record for policy-mode decisions. */
export interface PolicyModeLogRecord {
  event: 'policy_mode_resolved' | 'policy_enforcement_disabled';
  policyMode: PolicyMode;
  /** True when the caller omitted `policyMode` and the fail-closed default applied. */
  policyModeDefaulted: boolean;
  chainId: number;
  message: string;
}

export type PolicyModeLogger = (record: PolicyModeLogRecord) => void;

export interface MiddlewareConfig {
  pharosRpcUrl: string;
  chainId: number;
}

/**
 * R10: optional injection points.
 *
 * `fetchImpl` lets a test observe the submission path without any request
 * leaving the process. It is a transport seam, not a decision seam â€” the
 * middleware still runs its real gate and its real `validatePolicy`.
 *
 * R11: `logger` receives structured policy-mode decisions so that an explicit
 * `'none'` opt-out is visible rather than silent. It is a *reporting* seam: it
 * cannot influence the gate.
 */
export interface MiddlewareOptions {
  fetchImpl?: typeof fetch;
  logger?: PolicyModeLogger;
}

/**
 * R11: resolve the effective policy mode and report whether it was defaulted.
 *
 * Fail-closed rules:
 *   - `undefined`  -> `'enforced'`, flagged as defaulted.
 *   - `'enforced'` -> `'enforced'`.
 *   - `'none'`     -> `'none'`.
 *   - anything else -> rejected by the caller as an invalid mode; this helper
 *     returns `null` so no default can be silently substituted for a typo.
 */
function resolvePolicyMode(raw: unknown): { mode: PolicyMode; defaulted: boolean } | null {
  if (raw === undefined) return { mode: 'enforced', defaulted: true };
  if (raw === 'enforced') return { mode: 'enforced', defaulted: false };
  if (raw === 'none') return { mode: 'none', defaulted: false };
  return null;
}

/**
 * R12.3i (W1-2): total structural check on the transaction argument.
 *
 * The type system says `transaction` is a `SponsoredTransaction`, but that is a
 * compile-time claim about a caller we do not control. A primitive string was
 * previously accepted here — `encodeTransactionForSubmission` echoed it straight
 * back to the transport sink, which only required a `0x` prefix. That is the
 * latent raw-string submission path R12.3g identified.
 *
 * This predicate is deliberately shallow: it establishes that the value is a
 * non-null object carrying the numeric/string fields the pipeline reads, so a
 * string, `null`, an array, or a partial object is rejected explicitly with a
 * typed reason rather than failing somewhere further in. It is NOT a substitute
 * for protocol validation (`runPreflightValidation` runs next and does the real
 * work); it exists so unsupported *shapes* are refused up front and audibly.
 */
export function isSupportedTransactionShape(candidate: unknown): candidate is SponsoredTransaction {
  try {
    if (typeof candidate !== 'object' || candidate === null) return false;
    if (Array.isArray(candidate)) return false;

    const tx = candidate as Record<string, unknown>;

    if (typeof tx['chainId'] !== 'number') return false;
    if (typeof tx['nonce'] !== 'number') return false;
    if (typeof tx['gasPrice'] !== 'bigint') return false;
    if (typeof tx['gasLimit'] !== 'bigint') return false;
    if (typeof tx['value'] !== 'bigint') return false;
    if (typeof tx['data'] !== 'string') return false;
    if (typeof tx['payer'] !== 'string') return false;
    if (typeof tx['v'] !== 'number') return false;
    if (typeof tx['r'] !== 'string') return false;
    if (typeof tx['s'] !== 'string') return false;

    return true;
  } catch {
    // A throwing getter or Proxy trap must reject, never escape.
    return false;
  }
}

/**
 * Sponsored Transaction Middleware
 */
export class SponsoredTransactionMiddleware {
  private readonly pharosClient: PharosClient;
  private readonly chainId: number;
  private readonly logger: PolicyModeLogger | undefined;

  constructor(config: MiddlewareConfig, options: MiddlewareOptions = {}) {
    this.pharosClient = new PharosClient(config.pharosRpcUrl, config.chainId, {
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
    });
    this.chainId = config.chainId;
    this.logger = options.logger;
  }

  async verifyPharosConnectivity(): Promise<number> {
    return this.pharosClient.verifyChain();
  }

  async submitSponsoredTransaction(
    request: SubmissionRequest
  ): Promise<SubmissionResult> {
    const submittedAt = Date.now();

    /*
     * R11 (P0-3): resolve the enforcement mode BEFORE anything else.
     *
     * This is the earliest gate, because the mode determines whether a policy is
     * required at all. An unrecognised mode is rejected outright â€” it is never
     * coerced to a default, so a typo cannot silently disable enforcement.
     */
    const resolvedMode = resolvePolicyMode(request.policyMode);
    if (resolvedMode === null) {
      return {
        status: 'rejected_local',
        reason:
          `Invalid policyMode ${JSON.stringify(request.policyMode)}. ` +
          "Expected 'enforced' or 'none'. Refusing to guess an enforcement mode.",
        details: null,
        policyRejection: true,
        submitted: submittedAt,
        policyMode: 'enforced',
      };
    }

    const { mode: policyMode, defaulted: policyModeDefaulted } = resolvedMode;

    /*
     * Step 0: input shape (R12.3i W1-2).
     *
     * Runs before every other gate so that a primitive string, null, array, or
     * partial object cannot reach protocol validation, policy evaluation, or the
     * submission stage. The check is total: it never throws.
     */
    if (!isSupportedTransactionShape(request.transaction)) {
      return {
        status: 'rejected_local',
        reason:
          'Unsupported transaction shape: expected a SponsoredTransaction object with ' +
          'numeric chainId/nonce/v, bigint gasPrice/gasLimit/value, and string ' +
          'data/payer/r/s. Primitive strings and malformed objects are rejected before ' +
          'any evaluation. Submission is disabled in this build (R12.3i W1).',
        details: null,
        policyRejection: false,
        submitted: submittedAt,
        policyMode,
      };
    }

    // Step 1: Validate chain
    if (request.transaction.chainId !== this.chainId) {
      return {
        status: 'rejected_local',
        reason: `Chain mismatch: transaction chainId ${request.transaction.chainId} != middleware chainId ${this.chainId}`,
        details: null,
        policyRejection: false,
        submitted: submittedAt,
        policyMode,
      };
    }

    // Step 2: Run protocol validation
    let preflightReport: PreflightReport;
    try {
      preflightReport = runPreflightValidation(request.transaction);
    } catch (error) {
      return {
        status: 'rejected_local',
        reason: `Preflight validation error: ${String(error)}`,
        details: null,
        policyRejection: false,
        submitted: submittedAt,
        policyMode,
      };
    }

    // Step 3: Check if protocol validation blocked submission
    if (preflightReport.recommendation === 'REJECTED') {
      return {
        status: 'rejected_local',
        reason: `Protocol validation blocked: ${preflightReport.explanation}`,
        details: preflightReport,
        policyRejection: false,
        submitted: submittedAt,
        policyMode,
      };
    }

    /*
     * Step 4: Policy enforcement â€” mode-driven, explicit, and fail-closed.
     *
     * R11 (P0-3). The previous `if (request.sponsorPolicy)` skipped the entire
     * stage when the policy was absent, so "no policy" was indistinguishable
     * from "policy satisfied". Enforcement is now a decision the caller must
     * make, and the default is to enforce.
     */
    if (policyMode === 'enforced') {
      // 4a. A policy is REQUIRED under 'enforced'. Its absence is a rejection.
      if (request.sponsorPolicy === undefined || request.sponsorPolicy === null) {
        this.emitPolicyModeLog({
          event: 'policy_mode_resolved',
          policyMode,
          policyModeDefaulted,
          chainId: this.chainId,
          message:
            'policyMode=enforced but no sponsorPolicy was supplied; refusing to submit. ' +
            "Pass policyMode='none' to explicitly opt out of policy enforcement.",
        });
        return {
          status: 'rejected_local',
          reason:
            "policyMode 'enforced' requires a sponsorPolicy, but none was supplied. " +
            'Refusing to submit without evaluating policy. ' +
            "If enforcement is genuinely not wanted, pass policyMode: 'none' explicitly.",
          details: preflightReport,
          policyRejection: true,
          submitted: submittedAt,
          policyMode,
        };
      }

      // 4b. The policy object itself must be structurally usable.
      if (!isWellFormedPolicySet(request.sponsorPolicy)) {
        return {
          status: 'rejected_local',
          reason:
            'sponsorPolicy is not a well-formed PolicySet ' +
            '(requires string id/name, a rules array, and evaluationMode ALL|ANY). ' +
            'Refusing to submit.',
          details: preflightReport,
          policyRejection: true,
          submitted: submittedAt,
          policyMode,
        };
      }

      let policyResult: PolicyValidationResult;
      try {
        policyResult = validatePolicy(request.transaction, request.sponsorPolicy);
      } catch (error) {
        return {
          status: 'rejected_local',
          reason: `Policy evaluation error: ${String(error)}`,
          details: preflightReport,
          policyRejection: false,
          submitted: submittedAt,
          policyMode,
        };
      }

      /*
       * R10 SECURITY GATE â€” fail closed.
       *
       * The R9 defect was here: `if (!policyResult.passed)` trusted a boolean
       * that was `true` for a rule that never ran. The gate now requires a
       * POSITIVE, conclusive approval rather than the absence of a recorded
       * failure. Anything that is not provably approved does not submit.
       *
       * Enumerated rejections, in precedence order:
       *   1. malformed / unknown shape            -> reject
       *   2. mandatory rule indeterminate         -> reject
       *   3. not conclusive                       -> reject
       *   4. conclusive but not passed            -> reject
       * Only `conclusive === true && passed === true` reaches Step 5.
       */
      if (!isWellFormedPolicyResult(policyResult)) {
        return {
          status: 'rejected_local',
          reason:
            'Policy result was malformed or carried an unknown status; refusing to submit. ' +
            'Only a conclusive approval may proceed.',
          details: preflightReport,
          policyRejection: false,
          submitted: submittedAt,
          policyMode,
        };
      }

      if (policyResult.conclusive === false) {
        const ids = policyResult.mandatoryIndeterminate.map((r) => r.ruleId).join(', ');
        return {
          status: 'rejected_local',
          reason:
            `Policy could not be conclusively evaluated (mandatory rule(s): ${ids || 'unknown'}). ` +
            'An indeterminate mandatory policy never authorises submission.',
          details: preflightReport,
          policyRejection: true,
          submitted: submittedAt,
          policyMode,
        };
      }

      if (!policyResult.passed) {
        return {
          status: 'rejected_local',
          reason: `Policy rejected: ${policyResult.explanation}`,
          details: preflightReport,
          policyRejection: true,
          submitted: submittedAt,
          policyMode,
        };
      }

      this.emitPolicyModeLog({
        event: 'policy_mode_resolved',
        policyMode,
        policyModeDefaulted,
        chainId: this.chainId,
        message: policyModeDefaulted
          ? 'policyMode omitted; defaulted to enforced and the policy conclusively approved.'
          : 'policyMode=enforced and the policy conclusively approved.',
      });
    } else {
      /*
       * policyMode === 'none' â€” an explicit opt-out.
       *
       * R11: supplying a policy while disabling enforcement is contradictory
       * and almost certainly a caller bug. Reject rather than silently ignore
       * the policy the caller took the trouble to build.
       */
      if (request.sponsorPolicy !== undefined && request.sponsorPolicy !== null) {
        return {
          status: 'rejected_local',
          reason:
            "Contradictory policy configuration: policyMode 'none' was requested but a " +
            'sponsorPolicy was also supplied. Refusing to submit, because silently ignoring ' +
            'a policy the caller built is unsafe.',
          details: preflightReport,
          policyRejection: true,
          submitted: submittedAt,
          policyMode,
        };
      }

      this.emitPolicyModeLog({
        event: 'policy_enforcement_disabled',
        policyMode,
        policyModeDefaulted,
        chainId: this.chainId,
        message:
          'policyMode=none: policy enforcement was explicitly disabled by the caller. ' +
          'No sponsor policy was evaluated for this submission.',
      });
    }

    /*
     * Step 5: submission — DISABLED (R12.3i W1-1/W1-2).
     *
     * Every prior gate may have passed, and we still do not submit. The previous
     * revision called `pharosClient.sendSponsoredTransaction(this.encodeTransactionForSubmission(...))`
     * here, where `encodeTransactionForSubmission` either echoed a caller-supplied
     * string back verbatim or threw. Both behaviours were defects:
     *
     *   - Echoing a primitive string made the submission sink reachable with
     *     arbitrary caller-controlled bytes and no byte/identity binding.
     *   - Throwing for every reachable object input meant the only path that
     *     could ever submit was the unsafe one.
     *
     * Both are gone. There is now NO code path from this method to the transport.
     * `encodeTransactionForSubmission` no longer exists, and this method never
     * references `sendSponsoredTransaction`. W2 will introduce a separate,
     * pinned boundary that binds canonical bytes to a verified sender before any
     * transport call is possible.
     */
    return {
      status: 'submission_disabled',
      reason:
        'Submission is disabled in this build (R12.3i W1). All local gates were ' +
        'evaluated and no transport call was made. A secure submission boundary ' +
        'that binds canonical bytes to a verified sender is not yet installed (W2).',
      details: preflightReport,
      submitted: submittedAt,
      policyMode,
      policyRejection: false,
    };
  }

  async getTransactionReceipt(transactionHash: string) {
    return this.pharosClient.getTransactionReceipt(transactionHash);
  }

  private emitPolicyModeLog(record: PolicyModeLogRecord): void {
    if (this.logger === undefined) return;
    try {
      this.logger(record);
    } catch {
      /*
       * R11: a logging failure must never change a security decision. The gate
       * has already been decided by the time this runs; swallowing a logger
       * error keeps a faulty observer from turning an approval into a crash
       * (or, worse, a rejection into an unhandled exception on the submit path).
       */
    }
  }
}

export function isSubmissionSuccess(result: SubmissionResult): result is SubmissionSuccess {
  return result.status === 'success';
}

export function isSubmissionRejected(result: SubmissionResult): result is SubmissionRejected {
  return result.status === 'rejected_local';
}

export function isSubmissionFailed(result: SubmissionResult): result is SubmissionFailed {
  return result.status === 'rejected_pharos';
}

/**
 * R12.3i (W1-1/W1-2): true when every local gate passed but submission is
 * disabled. This is NOT a rejection and NOT a policy decline.
 */
export function isSubmissionDisabled(result: SubmissionResult): result is SubmissionDisabled {
  return result.status === 'submission_disabled';
}

export function formatSubmissionResult(result: SubmissionResult): string {
  if (isSubmissionSuccess(result)) {
    return `Success [${result.transactionHash.substring(0, 10)}...]`;
  }

  if (isSubmissionRejected(result)) {
    return `Rejected (local): ${result.reason}`;
  }

  if (isSubmissionDisabled(result)) {
    return `Disabled: ${result.reason}`;
  }

  return `Failed (Pharos): ${result.reason}`;
}
