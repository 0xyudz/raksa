/**
 * Offline SDK evaluation path: verify signed bytes and map the result to display evidence.
 */

import {
  SUBMISSION_TRANSACTION_TYPE,
  submitVerifiedEnvelope,
} from '../../application/pharos-0x53/index.js';
import type {
  SubmissionEvidence,
  SubmissionResult,
} from '../../application/pharos-0x53/index.js';
import type { PolicySet, PolicyValidationResult, RuleValidationResult } from '../../types.js';
import type { ChainProfile, PolicyPreset } from '../config.js';
import type {
  DisplayState,
  EvaluateOptions,
  PolicyEvidence,
  PolicyRuleSummary,
  PolicyState,
  PreflightEvaluation,
  RuleEvidence,
  TransactionEvidence,
  VerificationEvidence,
  VerificationState,
} from './types.js';

/* Mapping: SDK outcome -> display state. Every `SubmissionResult` variant is
 * listed; there is no default branch, so adding a variant breaks compilation
 * rather than silently falling into a generic bucket. */

interface OutcomeMapping {
  readonly displayState: DisplayState;
  readonly verificationState: VerificationState;
  readonly policyState: PolicyState;
  /**
   * Whether the SDK result for this outcome is expected to carry
   * `SubmissionEvidence`. Display is gated on the evidence actually being
   * present (`readEvidence`), so a mismatch can withhold an address, never
   * invent one.
   */
  readonly carriesEvidence: boolean;
}

function mapOutcome(outcome: SubmissionResult['outcome']): OutcomeMapping {
  switch (outcome) {
    case 'INVALID_INPUT':
      /*
       * The API boundary validates before calling the SDK, so this outcome means
       * the orchestrator handed the boundary something malformed — a server-side
       * defect, not a caller error. Reported as INTERNAL_ERROR rather than
       * blaming the transaction.
       */
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'NOT_ATTEMPTED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: false,
      };

    case 'ENVELOPE_INVALID':
      /* A definite negative: malformed, non-canonical, or a bad signature. */
      return {
        displayState: 'INVALID_TRANSACTION',
        verificationState: 'VERIFICATION_FAILED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: false,
      };

    case 'ENVELOPE_INDETERMINATE':
      /* Not a 0x53 transaction. "I do not understand this" != "this is invalid". */
      return {
        displayState: 'INDETERMINATE',
        verificationState: 'INDETERMINATE',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: false,
      };

    case 'CHAIN_MISMATCH':
      /*
       * The signature verified, but against a chain the selected profile does not
       * represent. Deliberately treated as a verification failure FOR THIS
       * NETWORK, and the recovered address is withheld: the requirement is that a
       * recovered sender is never presented as verified when verification did not
       * succeed for the selected chain. The two chain ids are surfaced instead.
       */
      return {
        displayState: 'VERIFICATION_FAILED',
        verificationState: 'VERIFIED_WRONG_CHAIN',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: false,
      };

    case 'ADAPTER_REJECTED':
      /* Verified, but the transaction could not be projected for policy. */
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'VERIFIED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: true,
      };

    case 'POLICY_DENIED':
      return {
        displayState: 'POLICY_DENIED',
        verificationState: 'VERIFIED',
        policyState: 'POLICY_DENIED',
        carriesEvidence: true,
      };

    case 'POLICY_INDETERMINATE':
      return {
        displayState: 'POLICY_INDETERMINATE',
        verificationState: 'VERIFIED',
        policyState: 'POLICY_INDETERMINATE',
        carriesEvidence: true,
      };

    case 'POLICY_EVALUATION_ERROR':
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'VERIFIED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: true,
      };

    case 'SUBMISSION_DISABLED':
      /*
       * THE APPROVAL PATH. The SDK verified the envelope, the pinned composition
       * approved it, and then nothing was submitted because no transport exists in
       * this build. "Approved" here means exactly that and no more.
       */
      return {
        displayState: 'POLICY_APPROVED',
        verificationState: 'VERIFIED',
        policyState: 'POLICY_APPROVED',
        carriesEvidence: true,
      };

    case 'ATTESTATION_FAILURE':
      /* Approval held but the byte-binding check failed. Nothing was submitted. */
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'VERIFIED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: true,
      };

    case 'LOCAL_TRANSPORT_SUCCESS':
    case 'LOCAL_TRANSPORT_FAILURE':
      /*
       * Unreachable in this build: no transport is injected, so the SDK returns
       * SUBMISSION_DISABLED before these. Mapped for exhaustiveness; if one ever
       * appeared it would mean a transport had been wired in, which this build
       * does not support — so it is reported as an internal error, never as a
       * success.
       */
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'VERIFIED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: true,
      };
  }
}

/* Flattening helpers. */

function flattenRule(rule: RuleValidationResult): RuleEvidence {
  return {
    ruleId: String(rule.ruleId),
    ruleType: String(rule.ruleType),
    status: rule.status,
    message: String(rule.message),
    enforcement: String(rule.enforcement),
    passed: rule.passed === true,
  };
}

function flattenPolicy(verdict: PolicyValidationResult): PolicyEvidence {
  return {
    state: 'NOT_EVALUATED', // overwritten by the caller with the mapped state
    passed: verdict.passed === true,
    conclusive: verdict.conclusive === true,
    explanation: String(verdict.explanation),
    ruleResults: (verdict.ruleResults ?? []).map(flattenRule),
    blockingRuleIds: (verdict.blockingViolations ?? []).map((r) => String(r.ruleId)),
    mandatoryIndeterminateRuleIds: (verdict.mandatoryIndeterminate ?? []).map((r) =>
      String(r.ruleId),
    ),
    verdictSource: 'SDK_RESULT',
  };
}

/**
 * Read the SDK's evidence off a submission result, if attached.
 *
 * `SubmissionEvidence` is attached only on paths where sender verification
 * succeeded, so its presence is the verification result. Re-checking the
 * discriminant here means the web layer cannot display a sender for an outcome
 * that did not verify; the address is read from the object, never reconstructed.
 */
function readEvidence(submission: SubmissionResult): SubmissionEvidence | undefined {
  const candidate = (submission as { readonly evidence?: SubmissionEvidence }).evidence;
  if (candidate === undefined) return undefined;
  /* Defence in depth: the SDK's own discriminant, re-checked. */
  return candidate.verification === 'VERIFIED' ? candidate : undefined;
}

/** Turn SDK evidence into display evidence. Used ONLY for display. */
function toVerificationEvidence(evidence: SubmissionEvidence): VerificationEvidence {
  return {
    state: 'VERIFIED',
    sender: String(evidence.sender),
    transactionHash: String(evidence.transactionHash),
    senderDigest: String(evidence.senderDigest),
    transaction: describeTransaction(evidence.transaction),
  };
}

function describeTransaction(tx: SubmissionEvidence['transaction']): TransactionEvidence {
  return {
    chainId: tx.chainId.toString(),
    nonce: tx.nonce.toString(),
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString(),
    maxFeePerGas: tx.maxFeePerGas.toString(),
    gasLimit: tx.gasLimit.toString(),
    to: tx.to === null ? null : String(tx.to),
    value: tx.value.toString(),
    dataByteLength: (tx.data.length - 2) / 2,
    accessListLength: tx.accessList.length,
    payer: String(tx.payer),
    payerDataByteLength: (tx.payerData.length - 2) / 2,
    transactionType: `0x${SUBMISSION_TRANSACTION_TYPE.toString(16)}`,
  };
}

function summariseRules(policy: PolicySet): readonly PolicyRuleSummary[] {
  return (policy.rules ?? []).map((rule) => ({
    ruleId: String(rule.id),
    type: String(rule.type),
    enforcementLayer: String(rule.enforcementLayer),
    isMandatory: rule.isMandatory === true,
    description: String(rule.description),
  }));
}

/**
 * A plain-language statement of what the result does and does not mean.
 *
 * Deliberately conservative: an approval never claims sponsorship, submission,
 * or on-chain execution.
 */
function interpret(evaluation: {
  displayState: DisplayState;
  chainProfile: ChainProfile;
  verification: VerificationEvidence;
  policy: PolicyEvidence;
  sdkReason: string;
}): string {
  const chainNote = evaluation.chainProfile.isProductionBaseline
    ? ''
    : ' This evaluation used a non-production test profile and says nothing about Pharos Atlantic eligibility.';

  switch (evaluation.displayState) {
    case 'POLICY_APPROVED':
      return (
        'The envelope decoded as a 0x53 transaction, the sender signature was verified against the ' +
        'recovered address, and the pinned production policy composition approved it. NOTHING was ' +
        'submitted: this build injects no transport, so no transaction was sent, broadcast, sponsored, ' +
        'or executed. Approval is a local preflight verdict only.' +
        chainNote
      );
    case 'POLICY_DENIED':
      return (
        'The envelope verified, but a policy rule conclusively refused it. A denial is a definite ' +
        'answer about the configured policy, not about the transaction\'s validity on chain.' +
        chainNote
      );
    case 'POLICY_INDETERMINATE':
      return (
        'The envelope verified, but a mandatory policy rule could not be evaluated, so the policy ' +
        'engine produced no answer. An indeterminate result is NOT an approval and NOT a denial — it ' +
        'never authorises submission.' +
        chainNote
      );
    case 'VERIFICATION_FAILED':
      return (
        'The envelope did not verify for the selected network. No sender address is shown, and no ' +
        'policy verdict was produced.' +
        chainNote
      );
    case 'INDETERMINATE':
      return (
        'The input is a well-formed transaction of a type this build does not implement. Verification ' +
        'was not attempted, so this is neither a pass nor a rejection of the transaction itself.' +
        chainNote
      );
    case 'INVALID_TRANSACTION':
      return (
        'The input is not a valid 0x53 sponsored transaction: it is malformed, non-canonical, or its ' +
        'signature does not recover. No sender address is shown.' +
        chainNote
      );
    case 'VERIFIED':
      return 'The sender signature verified, but no policy verdict was produced.' + chainNote;
    case 'INTERNAL_ERROR':
      return (
        'RAKSA could not complete the evaluation. No verdict is available, and nothing was submitted. ' +
        'The SDK reason below is the authoritative explanation.' +
        chainNote
      );
  }
}

/**
 * Run a full local preflight evaluation.
 *
 * Contractually non-throwing: the SDK boundary is non-throwing, and this
 * function contains no other fallible step. Exactly one SDK call is made.
 */
export async function evaluateEnvelope(options: EvaluateOptions): Promise<PreflightEvaluation> {
  const { envelope, chainProfile, policyPreset } = options;

  /*
   * The single authoritative evaluation: decodes, validates canonically,
   * recovers the sender, hashes the transaction, binds the chain and runs the
   * pinned production composition. No transport is passed, so approval surfaces
   * as `SUBMISSION_DISABLED`.
   */
  const submission: SubmissionResult = await submitVerifiedEnvelope({
    envelope,
    policy: policyPreset.policy,
    chainId: chainProfile.chainId,
  });

  const mapping = mapOutcome(submission.outcome);

  /*
   * Evidence comes from the result itself and was built in the same evaluation
   * that produced the verdict. If the outcome expects evidence but none is
   * present, fail closed to the mapped failure state rather than issuing a
   * second verification call or deriving anything from browser input.
   */
  const evidence = mapping.carriesEvidence ? readEvidence(submission) : undefined;

  /*
   * Failure diagnostics come from the result itself; `ENVELOPE_INVALID` and
   * `ENVELOPE_INDETERMINATE` carry `code`/`stage` on the result.
   */
  const failure = submission as { readonly code?: string; readonly stage?: string };

  const verification: VerificationEvidence = evidence === undefined
    ? {
        state: mapping.verificationState,
        ...(failure.code === undefined ? {} : { code: String(failure.code) }),
        ...(failure.stage === undefined ? {} : { stage: String(failure.stage) }),
        reason: String(submission.reason ?? ''),
      }
    : toVerificationEvidence(evidence);

  /*
   * The policy verdict is read from the SDK, never derived here. `evidence.policy`
   * is present exactly when the SDK carried a verdict (`policyVerdict ===
   * 'CARRIED'`), including on the approval path.
   */
  let policy: PolicyEvidence = { state: mapping.policyState, verdictSource: 'NONE' };
  if (evidence !== undefined && evidence.policy !== undefined) {
    policy = { ...flattenPolicy(evidence.policy), state: mapping.policyState };
  } else if (mapping.policyState === 'POLICY_APPROVED') {
    /*
     * Defensive fallback only: the approval path carries a verdict, so this is
     * unreachable unless a future SDK change stopped carrying it. It produces an
     * honestly labelled result rather than claiming rule-level evidence that does
     * not exist.
     */
    policy = {
      state: 'POLICY_APPROVED',
      passed: true,
      conclusive: true,
      verdictSource: 'IMPLIED_BY_APPROVAL_GATE',
      verdictNote:
        'The SDK approved this envelope but did not carry the policy verdict object on the ' +
        'submission result, so the per-rule breakdown and explanation are unavailable. ' +
        'passed/conclusive are implied by the SDK reaching its approval gate: that outcome is ' +
        'only reachable after isCompositionApproved() returned true.',
    };
  }

  const approved = mapping.displayState === 'POLICY_APPROVED';

  return {
    displayState: mapping.displayState,
    sdkOutcome: submission.outcome,
    sdkReason: String(submission.reason ?? ''),
    verification,
    policy,
    evaluatedRules: summariseRules(policyPreset.policy),
    chainProfile: {
      id: chainProfile.id,
      label: chainProfile.label,
      chainId: chainProfile.chainId.toString(),
      isProductionBaseline: chainProfile.isProductionBaseline,
    },
    policyPreset: { id: policyPreset.id, label: policyPreset.label },
    approved,
    /*
     * `submitted` is read from the SDK's own flag, not inferred. In this build it
     * is always false because no transport exists.
     */
    submitted: submission.submitted === true,
    interpretation: interpret({
      displayState: mapping.displayState,
      chainProfile,
      verification,
      policy,
      sdkReason: String(submission.reason ?? ''),
    }),
  };
}
