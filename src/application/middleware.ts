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
 * Structural validation of a policy result before it can authorise submission.
 *
 * Defends against malformed, truncated, or unknown-status results: a shape this
 * build cannot fully interpret must never be read as an approval.
 */
export function isWellFormedPolicyResult(result: unknown): result is PolicyValidationResult {
  // Total check: a throwing getter or Proxy trap must yield false, never escape.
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
 * Explicit policy enforcement mode.
 *
 *   - `'enforced'` — a valid `sponsorPolicy` is required. Missing, malformed,
 *     or contradictory input is rejected locally before any transport call.
 *   - `'none'` — the caller explicitly opts out of policy enforcement.
 *
 * Omitting `policyMode` does not imply `'none'`; it defaults to `'enforced'`
 * so the fail-closed default never skips the check. Callers that do not want a
 * policy must say so explicitly.
 */
export type PolicyMode = 'enforced' | 'none';

/**
 * Structural validation of a `PolicySet` before it is evaluated.
 *
 * A policy missing its `rules` array or carrying an unsupported
 * `evaluationMode` cannot be evaluated faithfully, keeping "unusable policy"
 * distinct from "policy evaluated and rejected".
 */
export function isWellFormedPolicySet(candidate: unknown): candidate is PolicySet {
  // Total function: a throwing getter must yield false, never escape.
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
   * Enforcement mode. Defaults to `'enforced'` when omitted (fail-closed).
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
  /** The effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

export interface SubmissionRejected {
  status: 'rejected_local';
  reason: string;
  details: PreflightReport | null;
  policyRejection: boolean;
  submitted: number;
  /** The effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

export interface SubmissionFailed {
  status: 'rejected_pharos';
  reason: string;
  pharosError: PharosClientError;
  submitted: number;
  /** The effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
}

/**
 * Submission is deliberately unavailable in this build.
 *
 * Every gate above this point may have been satisfied and the middleware still
 * stops here. This is a distinct variant, not `rejected_local`, so a disabled
 * submission can never be mistaken for a genuine policy decline.
 */
export interface SubmissionDisabled {
  status: 'submission_disabled';
  reason: string;
  details: PreflightReport | null;
  submitted: number;
  /** The effective mode, echoed so the decision is auditable. */
  policyMode: PolicyMode;
  /** Always `false`: a disabled submission is never a policy decline. */
  policyRejection: false;
}

export type SubmissionResult =
  | SubmissionSuccess
  | SubmissionRejected
  | SubmissionFailed
  | SubmissionDisabled;

/** One structured log record for policy-mode decisions. */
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
 * Optional injection points.
 *
 * `fetchImpl` is a transport seam for tests; the middleware still runs its real
 * gate and its real `validatePolicy`. `logger` receives structured policy-mode
 * decisions so an explicit `'none'` opt-out is visible; it is a reporting seam
 * only and cannot influence the gate.
 */
export interface MiddlewareOptions {
  fetchImpl?: typeof fetch;
  logger?: PolicyModeLogger;
}

/**
 * Resolve the effective policy mode and report whether it was defaulted.
 *
 * Fail-closed rules:
 *   - `undefined`  -> `'enforced'`, flagged as defaulted.
 *   - `'enforced'` -> `'enforced'`.
 *   - `'none'`     -> `'none'`.
 *   - anything else -> returns `null`; the caller rejects it as an invalid mode
 *     so no default can be silently substituted for a typo.
 */
function resolvePolicyMode(raw: unknown): { mode: PolicyMode; defaulted: boolean } | null {
  if (raw === undefined) return { mode: 'enforced', defaulted: true };
  if (raw === 'enforced') return { mode: 'enforced', defaulted: false };
  if (raw === 'none') return { mode: 'none', defaulted: false };
  return null;
}

/**
 * Total structural check on the transaction argument.
 *
 * Shallow predicate ensuring the value is a non-null object carrying the fields
 * the pipeline reads, so a primitive string, `null`, array, or partial object is
 * rejected explicitly before protocol validation. Not a substitute for
 * `runPreflightValidation`, which runs next and does the real protocol work.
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
     * Resolve the enforcement mode first because it determines whether a policy
     * is required. An unrecognized mode is rejected outright and never coerced
     * to a default.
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
     * Step 0: input shape. Runs before every other gate so a primitive string,
     * null, array, or partial object cannot reach protocol validation, policy
     * evaluation, or submission. The check is total: it never throws.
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
     * Step 4: Policy enforcement — mode-driven, explicit, and fail-closed.
     *
     * Enforcement is an explicit caller decision, and the default is to enforce.
     * Absence of a policy must never be indistinguishable from a satisfied one.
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
       * Security gate — fail closed.
       *
       * The gate requires a positive, conclusive approval rather than the
       * absence of a recorded failure. Anything not provably approved does not
       * submit. Rejections in precedence order:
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
       * policyMode === 'none' — an explicit opt-out. Supplying a policy while
       * disabling enforcement is contradictory; reject rather than silently
       * ignore the policy the caller built.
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
     * Step 5: submission is disabled.
     *
     * Every prior gate may have passed, and this method still does not submit:
     * there is no code path from here to a transport. It never calls
     * `sendSponsoredTransaction`, and a separate pinned boundary binds canonical
     * bytes to a verified sender before any transport call is possible.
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
       * A logging failure must never change a security decision. The gate has
       * already been decided; swallowing a logger error keeps a faulty observer
       * from turning an approval or rejection into an exception.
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
 * True when every local gate passed but submission is disabled. This is not a
 * rejection and not a policy decline.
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
