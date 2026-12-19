/**
 * Verified sender → policy evaluation composition.
 *
 * Turns a raw 0x53 envelope into a policy verdict by composing sender
 * verification, the legacy policy-view adapter, and validatePolicy. The
 * verified sender and transaction are produced internally from the envelope;
 * there is no caller-supplied sender or transaction parameter.
 *
 * Spec: PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
 */

import type { PolicySet, PolicyValidationResult } from '../../types.js';
import type { PolicyEvaluationOptions } from '../../guard.js';
import { isPolicyConclusive, validatePolicy } from '../../guard.js';
import type {
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
  RlpEncodedBytes,
  ValidationError,
} from '../native-sponsored-transaction/protocol.js';
import type {
  AdapterErrorCode,
  SenderVerificationResult,
  VerificationStage,
  VerifiedSender,
} from './types.js';
import { verifySenderFromEnvelope } from './sender-recovery.js';
import type { LegacyPolicyView, PolicyAdapterErrorCode } from './policy-adapter.js';
import { PolicyAdapterError, toLegacyPolicyView } from './policy-adapter.js';

/*
 * Result type: four outcomes, discriminated by `outcome`. `status` is carried
 * alongside but is not unique across variants, so consumers must branch on
 * `outcome`.
 */

/** Why a composition attempt did not produce a policy verdict. */
export type PolicyCompositionOutcome =
  /** Verification rejected the envelope. Nothing was mapped, nothing evaluated. */
  | 'VERIFICATION_FAILED'
  /** Verification succeeded; the adapter refused to project the transaction. */
  | 'ADAPTER_REJECTED'
  /** Verification and mapping succeeded; the policy engine threw. */
  | 'EVALUATION_ERROR'
  /** Verification, mapping and policy evaluation all completed. */
  | 'POLICY_EVALUATED';

/**
 * Verification did not produce a sender, so no policy work was attempted.
 * Carries no policy view, policy or address.
 */
export interface CompositionVerificationFailed {
  readonly outcome: 'VERIFICATION_FAILED';
  /** `INVALID` (definite rejection) or `INDETERMINATE` (unsupported input). */
  readonly status: 'INVALID' | 'INDETERMINATE';
  /** The stage the verification pipeline failed in. */
  readonly stage: VerificationStage;
  /** Stable machine-readable verification code. */
  readonly code: AdapterErrorCode;
  /** Human-readable explanation. Never contains secret material. */
  readonly reason: string;
  /** Structured findings, when the failure came from static validation. */
  readonly details?: readonly ValidationError[];
}

/**
 * Verification succeeded but the transaction could not be projected onto the
 * legacy policy view. No verdict exists and policy evaluation was not attempted.
 */
export interface CompositionAdapterRejected {
  readonly outcome: 'ADAPTER_REJECTED';
  readonly status: 'VERIFIED';
  /** The exact object returned by verification. Never rebuilt. */
  readonly verification: VerifiedSender;
  /** `PolicyAdapterErrorCode` for a documented refusal, or the sentinel below. */
  readonly code: PolicyAdapterErrorCode | 'UNEXPECTED_ADAPTER_FAILURE';
  readonly reason: string;
}

/** Verification and mapping succeeded but `validatePolicy` threw. */
export interface CompositionEvaluationError {
  readonly outcome: 'EVALUATION_ERROR';
  readonly status: 'VERIFIED';
  readonly verification: VerifiedSender;
  readonly policyView: LegacyPolicyView;
  readonly code: 'POLICY_EVALUATION_THREW';
  readonly reason: string;
}

/**
 * The composed result: the verified identity, the view it was evaluated
 * against, and the policy engine's verdict returned unmodified (no promotion,
 * downgrade or convenience boolean).
 */
export interface CompositionPolicyEvaluated {
  readonly outcome: 'POLICY_EVALUATED';
  readonly status: 'VERIFIED';
  /** The exact object returned by verification. Never rebuilt. */
  readonly verification: VerifiedSender;
  /** The view passed to `validatePolicy`, i.e. `toLegacyPolicyView(verification.transaction)`. */
  readonly policyView: LegacyPolicyView;
  /** The engine's own result, unmodified. */
  readonly policy: PolicyValidationResult;
}

/** The complete result of a composition attempt. */
export type PolicyEvaluationResult =
  | CompositionVerificationFailed
  | CompositionAdapterRejected
  | CompositionEvaluationError
  | CompositionPolicyEvaluated;

/* Security invariants, machine-readable */

export interface CompositionInvariant {
  readonly id: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  readonly statement: string;
  readonly enforcedBy: string;
}

export const COMPOSITION_SECURITY_INVARIANTS: readonly CompositionInvariant[] = Object.freeze([
  {
    id: 'A',
    statement:
      'verifiedSender originates exclusively from the VERIFIED result of ' +
      'verifySenderFromEnvelope(rawEnvelope). It is never read from request.sender, ' +
      'tx.sender, PaymentContext.sender, a legacy transaction field, a separately ' +
      'decoded transaction, a caller-provided address, or a separately invoked ' +
      'recovery function.',
    enforcedBy:
      'The public function has no sender parameter and no transaction parameter; the ' +
      'only address in scope is `verification.sender`, taken from the VERIFIED branch.',
  },
  {
    id: 'B',
    statement:
      'The transaction passed to toLegacyPolicyView is the exact object returned by ' +
      'verification of the same raw envelope.',
    enforcedBy:
      '`verification.transaction` is passed directly; the module never calls a decoder ' +
      'and never accepts a transaction argument.',
  },
  {
    id: 'C',
    statement:
      'For INVALID and INDETERMINATE verification results, toLegacyPolicyView is not ' +
      'called, validatePolicy is not called, and no policy context containing a ' +
      'verifiedSender is constructed.',
    enforcedBy:
      'Both failure statuses return from the same branch, before the adapter and before ' +
      'the evaluator, with a result variant that has no policy fields.',
  },
  {
    id: 'D',
    statement:
      'There is no public API accepting an already-decoded transaction together with a ' +
      'caller-provided verified sender.',
    enforcedBy:
      'No exported function has a sender or transaction parameter. The hook-bearing ' +
      'entry point is (rawEnvelope, policySet, hooks?) where hooks are function ' +
      'overrides for adapter/evaluator observation and cannot carry an identity; it is ' +
      'test-only and superseded for production by the hook-free ' +
      '`evaluatePolicyForEnvelopePinned` (invariant F).',
  },
  {
    id: 'E',
    statement:
      'No production activation: guard.ts, middleware.ts, sponsor-service.ts and ' +
      'production submission paths are untouched, and SENDER_ALLOWLIST remains ' +
      'NON-OPERATIONAL in production.',
    enforcedBy:
      'No production module imports this file; it is not re-exported from ' +
      'pharos-0x53/index.ts.',
  },
  {
    id: 'F',
    statement:
      'The production entry point `evaluatePolicyForEnvelopePinned` accepts no hooks, ' +
      'no callbacks, and no evaluator. A caller therefore cannot substitute the policy ' +
      'engine and cannot fabricate an approval for a policy the real engine denies. ' +
      'Hook-based substitution is confined to `evaluatePolicyForEnvelope`, which is ' +
      'retained for differential testing only and is imported by no production module.',
    enforcedBy:
      'The pinned function takes exactly (rawEnvelope, policySet) and calls the module-' +
      'private `runComposition` with `PRODUCTION_COMPOSITION_HOOKS` hard-coded. The ' +
      'optional-hooks parameter exists only on the test-only entry point, and a source ' +
      'scan asserts no production module references it.',
  },
]);

/*
 * Composition hooks: test-only observation seams. They can observe or
 * substitute the adapter/evaluator in tests but cannot forge a sender:
 * verification is not overridable, the view has no sender field, and the
 * verified sender reaches validatePolicy only from `verification.sender`.
 */

export interface CompositionHooks {
  /** Override the transaction→view projection. Defaults to `toLegacyPolicyView`. */
  readonly adapt?: (transaction: NativeSponsoredTransaction) => LegacyPolicyView;
  /**
   * Override the policy evaluator. Defaults to `validatePolicy`.
   *
   * The options argument is supplied by this module and always carries the
   * verified sender; an override cannot remove or replace it.
   */
  readonly evaluate?: (
    view: LegacyPolicyView,
    policySet: PolicySet,
    options: PolicyEvaluationOptions,
  ) => PolicyValidationResult;
}

/** The production binding. Frozen; a test asserts both members are the real functions. */
export const PRODUCTION_COMPOSITION_HOOKS: Readonly<CompositionHooks> = Object.freeze({
  adapt: toLegacyPolicyView,
  evaluate: validatePolicy,
});

/* The composition */

/**
 * Verify a raw 0x53 envelope, then evaluate it against a policy set.
 *
 * Production entry point: accepts no hooks, callbacks or evaluator, and runs
 * with PRODUCTION_COMPOSITION_HOOKS hard-coded so the verdict always comes
 * from the real validatePolicy. Extra runtime arguments are ignored.
 *
 * @param rawEnvelope `0x`-prefixed hex 0x53 envelope to verify and evaluate.
 * @param policySet The policy set to evaluate the verified transaction against.
 * @returns A four-way discriminated result. Never throws.
 */
export async function evaluatePolicyForEnvelopePinned(
  rawEnvelope: string,
  policySet: PolicySet,
): Promise<PolicyEvaluationResult> {
  return evaluatePolicyForEnvelope(rawEnvelope, policySet, PRODUCTION_COMPOSITION_HOOKS);
}

/**
 * Verify a raw 0x53 envelope, then evaluate it against a policy set.
 *
 * TEST-ONLY ENTRY POINT: the optional `hooks` parameter exists so differential
 * tests can observe or substitute the adapter/evaluator without patching frozen
 * ESM bindings. An `evaluate` override can fabricate an approval, so production
 * must call `evaluatePolicyForEnvelopePinned` (no hooks); a source scan asserts
 * no production module imports this function.
 *
 * Flow: verify the envelope; on failure return VERIFICATION_FAILED without
 * calling the adapter or evaluator; project the exact verified transaction
 * (never re-decoded); evaluate with `{ verifiedSender: verification.sender }`;
 * return the engine's verdict unmodified. Never throws.
 *
 * @param rawEnvelope `0x`-prefixed hex 0x53 envelope to verify and evaluate.
 * @param policySet The policy set to evaluate the verified transaction against.
 * @param hooks Observation overrides. Defaults to the production binding; they
 *   cannot supply or alter a sender.
 * @returns A four-way discriminated result. Never throws.
 */
export async function evaluatePolicyForEnvelope(
  rawEnvelope: string,
  policySet: PolicySet,
  hooks: CompositionHooks = PRODUCTION_COMPOSITION_HOOKS,
): Promise<PolicyEvaluationResult> {
  const adapt = hooks.adapt ?? toLegacyPolicyView;
  const evaluate = hooks.evaluate ?? validatePolicy;

  // Step 1: verification. Contractually non-throwing; the catch is
  // defense-in-depth and still prevents any adapter/evaluator call.
  let verification: SenderVerificationResult;
  try {
    verification = await verifySenderFromEnvelope(rawEnvelope);
  } catch (error) {
    return {
      outcome: 'VERIFICATION_FAILED',
      status: 'INVALID',
      // Unattributable: the pipeline is not supposed to throw, so no stage can
      // be named honestly. Reported as the entry stage with a distinct code.
      stage: 'DECODE',
      code: 'UNEXPECTED_FAILURE',
      reason: `verification threw unexpectedly: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  // Invariant C: INVALID and INDETERMINATE both stop here, before the adapter
  // or evaluator, and return no policy fields.
  if (verification.status !== 'VERIFIED') {
    return {
      outcome: 'VERIFICATION_FAILED',
      status: verification.status,
      stage: verification.stage,
      code: verification.code,
      reason: verification.reason,
      ...(verification.details === undefined ? {} : { details: verification.details }),
    };
  }

  // Invariant B: project the exact verified transaction object by reference.
  let policyView: LegacyPolicyView;
  try {
    policyView = adapt(verification.transaction);
  } catch (error) {
    if (error instanceof PolicyAdapterError) {
      return {
        outcome: 'ADAPTER_REJECTED',
        status: 'VERIFIED',
        verification,
        code: error.code,
        reason: error.reason,
      };
    }
    return {
      outcome: 'ADAPTER_REJECTED',
      status: 'VERIFIED',
      verification,
      code: 'UNEXPECTED_ADAPTER_FAILURE',
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  // Invariant A: verification.sender is the sole source of the identity that
  // reaches validatePolicy; there is no other address in scope.
  const options: PolicyEvaluationOptions = { verifiedSender: verification.sender };

  let policy: PolicyValidationResult;
  try {
    policy = evaluate(policyView, policySet, options);
  } catch (error) {
    return {
      outcome: 'EVALUATION_ERROR',
      status: 'VERIFIED',
      verification,
      policyView,
      code: 'POLICY_EVALUATION_THREW',
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  // Step 5: return the engine's verdict untouched.
  return {
    outcome: 'POLICY_EVALUATED',
    status: 'VERIFIED',
    verification,
    policyView,
    policy,
  };
}

/* Narrowing helpers */

/** True only when the envelope verified AND the policy engine produced a verdict. */
export function isPolicyEvaluated(
  result: PolicyEvaluationResult,
): result is CompositionPolicyEvaluated {
  return result.outcome === 'POLICY_EVALUATED';
}

/**
 * The single approval predicate for a composition result.
 *
 * Requires both completion (`outcome === 'POLICY_EVALUATED'`) and the policy
 * engine's own `isPolicyConclusive(policy)`, so INDETERMINATE, DENY and
 * evaluation errors are never approved. Uses the engine predicate directly so
 * the two cannot drift.
 */
export function isCompositionApproved(result: PolicyEvaluationResult): boolean {
  if (result.outcome !== 'POLICY_EVALUATED') return false;
  return isPolicyConclusive(result.policy);
}

/** True when verification rejected the envelope; no policy work was attempted. */
export function isVerificationFailed(
  result: PolicyEvaluationResult,
): result is CompositionVerificationFailed {
  return result.outcome === 'VERIFICATION_FAILED';
}

/**
 * The address actually used as `verifiedSender`, if any. Returns `undefined`
 * for VERIFICATION_FAILED, which carries no identity.
 */
export function evaluatedSender(
  result: PolicyEvaluationResult,
): EthAddress | undefined {
  return result.outcome === 'VERIFICATION_FAILED' ? undefined : result.verification.sender;
}

/* Re-exported types; no verification, recovery, decoding, hashing or encoding
 * function is re-exported. */

export type {
  Digest32,
  EthAddress,
  RlpEncodedBytes,
  SenderVerificationResult,
  VerifiedSender,
};
