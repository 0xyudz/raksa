/**
 * RAKSA — R12.3c: verified sender → policy evaluation composition
 *
 * ── WHAT THIS MODULE IS ─────────────────────────────────────────────────
 * The one place where a raw 0x53 envelope is turned into a policy verdict.
 * It composes three already-validated pieces and adds nothing else:
 *
 *     rawEnvelope
 *       -> verifySenderFromEnvelope(rawEnvelope)   (R12.2 boundary)
 *       -> toLegacyPolicyView(result.transaction)  (R12.3b adapter)
 *       -> validatePolicy(view, policySet, { verifiedSender: result.sender })
 *       -> typed, four-way result
 *
 * ── THE PROPERTY THIS MODULE EXISTS TO PROVE ────────────────────────────
 * Policy evaluation is reachable ONLY from the `VERIFIED` branch of a
 * successful sender verification over the exact envelope that was supplied.
 * There is no other entry point, no sender parameter, and no decoded-transaction
 * parameter. The transaction handed to the adapter is the *same object* the
 * verifier returned — it is never re-decoded, never copied from an argument,
 * and never rebuilt from caller input.
 *
 * ── WHAT IS DELIBERATELY ABSENT ─────────────────────────────────────────
 * There is NO parameter named `sender`, `verifiedSender`, `expectedSender`,
 * `transaction`, or `tx` anywhere in this module's public surface. A caller
 * therefore cannot assert an identity and cannot supply a transaction. Both
 * are produced internally by verification or not at all.
 *
 * ── NO PRODUCTION ACTIVATION ────────────────────────────────────────────
 * This module is imported by no production submission path. It does not touch
 * `guard.ts`, `middleware.ts`, or `sponsor-service.ts`, and it is not exported
 * from `pharos-0x53/index.ts`. `SENDER_ALLOWLIST` remains NON-OPERATIONAL in
 * production: this module makes the composition *possible and provable*, it
 * does not make it *live*.
 *
 * ── R12.3i (W1-3/W1-4): PINNED ENTRY + APPROVAL PREDICATE ───────────────
 * The hook-bearing entry point remains for differential testing only. The
 * production entry point is `evaluatePolicyForEnvelopePinned(rawEnvelope,
 * policySet)`, which accepts no hooks and therefore cannot be handed a
 * substituting evaluator. `isCompositionApproved` is the sole approval
 * predicate; it requires evaluation to have completed AND the engine's own
 * `isPolicyConclusive` to hold, so INDETERMINATE, DENY and evaluation errors
 * are never promoted.
 *
 * ── FROZEN-FILE POLICY ──────────────────────────────────────────────────
 * Imports from frozen and R12.2/R12.3b modules are reads, never edits. No
 * frozen file is modified by R12.3c.
 *
 * Specification baseline (unchanged from R12.2/R12.3a/R12.3b):
 *   PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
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

/* ════════════════════════════════════════════════════════════════════════
 * Result type — four outcomes, no fifth state and no default
 *
 * `outcome` is the discriminant. `status` is carried alongside because the
 * verification boundary already speaks in those terms, but it is NOT unique
 * across variants (three variants are `VERIFIED`), so consumers must branch on
 * `outcome`.
 * ════════════════════════════════════════════════════════════════════════ */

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
 *
 * This variant deliberately carries NO `policyView`, NO `policy`, and NO
 * address. A consumer cannot mistake it for a partial result, and there is no
 * field on it from which a sender could be read.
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
 * legacy policy view. Policy evaluation was NOT attempted.
 *
 * `verification` is carried so the failure is auditable — the sender really was
 * recovered — but the absence of `policy` states plainly that no verdict exists.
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
 * The composed result: a verified identity, the view it was evaluated against,
 * and the policy engine's verdict — returned exactly as the engine produced it.
 *
 * The verdict is NOT reinterpreted. `passed: false` stays `false`;
 * `conclusive: false` stays `false`. This module adds no promotion, no
 * downgrade, and no convenience boolean.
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

/* ════════════════════════════════════════════════════════════════════════
 * Security invariants, machine-readable
 *
 * Exported so an audit can read the guarantees without parsing prose, and so a
 * test can assert the list did not silently shrink. Frozen so a caller cannot
 * edit the record of what this module promises.
 * ════════════════════════════════════════════════════════════════════════ */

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

/* ════════════════════════════════════════════════════════════════════════
 * Composition hooks — observation only, never identity
 *
 * These exist so a test can prove that the adapter and the evaluator are (or are
 * not) invoked, and with which exact arguments, without patching frozen ESM
 * bindings. They are deliberately incapable of forging a sender:
 *
 *   - `verify` is NOT overridable. Sender provenance is therefore unconditional;
 *     no hook, argument, or default can produce an identity.
 *   - `adapt` maps a transaction to a view. It cannot introduce an address: the
 *     view type has no sender field, and `validatePolicy` reads the sender only
 *     from its options, which this module populates from `verification.sender`.
 *   - `evaluate` produces a verdict. Substituting it changes policy outcomes in a
 *     test, never sender identity.
 *
 * `PRODUCTION_COMPOSITION_HOOKS` is the only binding used by production code, and
 * a test asserts that it references the real `toLegacyPolicyView` and the real
 * `validatePolicy` by reference identity.
 * ════════════════════════════════════════════════════════════════════════ */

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

/* ════════════════════════════════════════════════════════════════════════
 * The composition
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Verify a raw 0x53 envelope, then evaluate it against a policy set.
 *
 * ── R12.3i (W1-3): THIS IS THE PRODUCTION ENTRY POINT ───────────────────
 *
 * It takes no hooks, no callbacks, and no evaluator. The composition below runs
 * with `PRODUCTION_COMPOSITION_HOOKS` hard-coded, so the policy engine that
 * produces the verdict is unconditionally the real `validatePolicy`. A caller
 * cannot substitute a permissive evaluator and therefore cannot fabricate an
 * approval for a policy the real engine denies (R12.3g B-1).
 *
 * Any third argument passed at runtime is ignored by JavaScript, so this holds
 * even for an untyped caller.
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
 * ── R12.3i (W1-3): TEST-ONLY ENTRY POINT ────────────────────────────────
 *
 * The optional `hooks` parameter exists solely so the differential suite can
 * observe whether the adapter and evaluator ran, and with which arguments,
 * without patching frozen ESM bindings. It is an *observation* seam that the
 * R12.3g audit correctly identified as also being a *substitution* seam: an
 * `evaluate` override can return `{ passed: true, conclusive: true }` for a
 * policy the real engine denies.
 *
 * That capability must never be reachable from production. It is therefore
 * confined to this function, and a source scan asserts that no production
 * module imports it. Production code MUST call
 * `evaluatePolicyForEnvelopePinned`, which has no hooks parameter at all.
 *
 * The two arguments are otherwise the only inputs: the envelope to be evaluated
 * and the policies to evaluate it against. There is no sender argument, no
 * transaction argument, and no way to supply either.
 *
 * Flow, and the guarantees at each step:
 *
 *   1. `verifySenderFromEnvelope(rawEnvelope)` — atomic decode, static
 *      validation, canonical round-trip, digest, recovery and hash. The envelope
 *      string is passed through untouched.
 *   2. If the result is not `VERIFIED`, return `VERIFICATION_FAILED`. The
 *      adapter is not called, the evaluator is not called, and no options object
 *      is built.
 *   3. Otherwise `toLegacyPolicyView(result.transaction)` — the exact object the
 *      verifier returned, not a re-decode. A refusal is reported as
 *      `ADAPTER_REJECTED` and the evaluator is not called.
 *   4. `validatePolicy(view, policySet, { verifiedSender: result.sender })` —
 *      the sender comes from the VERIFIED branch and nowhere else. A throw is
 *      reported as `EVALUATION_ERROR`.
 *   5. Return the engine's verdict unmodified.
 *
 * @param rawEnvelope `0x`-prefixed hex 0x53 envelope to verify and evaluate.
 * @param policySet The policy set to evaluate the verified transaction against.
 * @param hooks Observation overrides. Defaults to the production binding; see
 *   `CompositionHooks`. They cannot supply or alter a sender.
 * @returns A four-way discriminated result. Never throws.
 */
export async function evaluatePolicyForEnvelope(
  rawEnvelope: string,
  policySet: PolicySet,
  hooks: CompositionHooks = PRODUCTION_COMPOSITION_HOOKS,
): Promise<PolicyEvaluationResult> {
  const adapt = hooks.adapt ?? toLegacyPolicyView;
  const evaluate = hooks.evaluate ?? validatePolicy;

  /* ── Step 1: verification ──────────────────────────────────────────────
   *
   * `verifySenderFromEnvelope` is contractually non-throwing: every internal
   * stage is wrapped and mapped to a typed failure. This try/catch is therefore
   * defense-in-depth rather than a reachable branch — it exists so that a future
   * change to the verification boundary cannot turn an exception into an
   * unhandled rejection at a submission-path call site. It does not change the
   * ordering guarantee: a throw here still precedes, and therefore precludes,
   * any adapter or evaluator call.
   */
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

  /* ── Step 2: fail-closed gate ──────────────────────────────────────────
   *
   * INVARIANT C. `INVALID` and `INDETERMINATE` are handled by the same return,
   * so neither can reach the adapter or the evaluator. The result carries the
   * verification failure verbatim and has no policy fields at all.
   */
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

  /* ── Step 3: project the EXACT verified transaction ────────────────────
   *
   * INVARIANT B. `verification.transaction` is the object the verifier decoded
   * from this envelope. It is passed by reference, unmodified. Nothing here
   * decodes, copies, or accepts a transaction from the caller.
   */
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

  /* ── Step 4: evaluate, with the sender from verification only ──────────
   *
   * INVARIANT A. `verification.sender` is the sole source of the identity that
   * reaches `validatePolicy`. There is no other address in scope.
   */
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

  /* ── Step 5: hand back the verdict untouched ───────────────────────────
   *
   * No promotion of INDETERMINATE to PASS, no conversion of FAIL to success,
   * no summarising boolean. Whatever the engine decided is what the caller sees.
   */
  return {
    outcome: 'POLICY_EVALUATED',
    status: 'VERIFIED',
    verification,
    policyView,
    policy,
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * Narrowing helpers
 *
 * Provided so a consumer branches on the discriminant without repeating the
 * check, and so a `false` branch provably has no policy fields.
 * ════════════════════════════════════════════════════════════════════════ */

/** True only when the envelope verified AND the policy engine produced a verdict. */
export function isPolicyEvaluated(
  result: PolicyEvaluationResult,
): result is CompositionPolicyEvaluated {
  return result.outcome === 'POLICY_EVALUATED';
}

/**
 * R12.3i (W1-4): the single approval predicate for a composition result.
 *
 * This is the fail-closed answer to "may this composition authorise anything?".
 * It requires BOTH:
 *
 *   1. `outcome === 'POLICY_EVALUATED'` — verification, adaptation and evaluation
 *      all completed. This is *completion*, not approval.
 *   2. `isPolicyConclusive(policy)` — the R10 engine's own predicate, i.e.
 *      `policy.conclusive === true && policy.passed === true`.
 *
 * Neither condition is sufficient alone, and this helper performs no promotion:
 *
 *   - `VERIFICATION_FAILED`  -> false (no identity, no verdict)
 *   - `ADAPTER_REJECTED`     -> false (no verdict)
 *   - `EVALUATION_ERROR`     -> false (evaluation threw; not an approval)
 *   - `POLICY_EVALUATED` with `conclusive: false` (INDETERMINATE) -> false
 *   - `POLICY_EVALUATED` with `passed: false` (DENY)               -> false
 *   - `POLICY_EVALUATED` with `passed: true, conclusive: true`     -> true
 *
 * The predicate is deliberately the *same* one the engine exports, not a
 * re-implementation, so the two can never drift apart.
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
 * The address that was actually used as `verifiedSender`, if any.
 *
 * Exists so an audit can confirm the identity that reached the policy engine
 * without reaching into the result shape. Returns `undefined` for
 * `VERIFICATION_FAILED`, which by construction has no identity.
 */
export function evaluatedSender(
  result: PolicyEvaluationResult,
): EthAddress | undefined {
  return result.outcome === 'VERIFICATION_FAILED' ? undefined : result.verification.sender;
}

/* ════════════════════════════════════════════════════════════════════════
 * Re-exported shapes used by this module's contract
 *
 * Deliberately limited to types. No verification, recovery, decoding, hashing
 * or encoding function is re-exported, so importing this module cannot be used
 * as a shortcut to the lower layers.
 * ════════════════════════════════════════════════════════════════════════ */

export type {
  Digest32,
  EthAddress,
  RlpEncodedBytes,
  SenderVerificationResult,
  VerifiedSender,
};
