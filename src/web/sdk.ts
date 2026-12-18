/**
 * RAKSA — R13.0 Web Application: SDK integration layer
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RESPONSIBILITY
 * ─────────────────────────────────────────────────────────────────────────────
 * This module is the ONLY place in the web application that imports RAKSA SDK
 * code. It calls exactly one SDK function — `submitVerifiedEnvelope`, the
 * published, transport-less submission boundary — and translates its result into
 * the web application's own display vocabulary.
 *
 * It performs no cryptography, no policy logic, and no decision-making of its
 * own. Every verdict and every piece of evidence it reports was produced by the
 * SDK.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.1 — ONE EVALUATION, ONE SOURCE OF TRUTH
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.0 called `verifySenderFromEnvelope` a SECOND time to obtain display
 * evidence, because `SubmissionResult` exposed `sender` / `transactionHash` only
 * on the `LOCAL_TRANSPORT_*` outcomes — which this build never reaches, since it
 * injects no transport.
 *
 * R13.1 added `SubmissionEvidence`, carried on the result itself and built from
 * the same `CompositionPolicyEvaluated` object that produced the verdict. The
 * second call is therefore gone. Consequences:
 *
 *   - The sender, the transaction hash and the verdict now come from ONE
 *     evaluation of ONE envelope. They cannot describe different inputs, because
 *     they are fields of the same object.
 *   - The evidence is bound to the verdict by construction, not by the
 *     coincidence that two pure calls over the same bytes agree.
 *   - `verification.state` is derived from whether the SDK actually attached
 *     evidence, so an address can never be displayed for a result that did not
 *     verify.
 *
 * The web layer's only remaining judgement is PRESENTATION: which of the eight
 * display labels to show, and whether the evidence fields are worth rendering.
 * It never decides whether an envelope is approved, denied or indeterminate.
 */

import {
  ATLANTIC_CHAIN_ID,
  SUBMISSION_PROTOCOL,
  SUBMISSION_TRANSACTION_TYPE,
  submitVerifiedEnvelope,
} from '../application/pharos-0x53/index.js';
import type {
  SubmissionEvidence,
  SubmissionResult,
} from '../application/pharos-0x53/index.js';
import type { PolicySet, PolicyValidationResult, RuleValidationResult } from '../types.js';
import type { ChainProfile, PolicyPreset } from './config.js';

/* ════════════════════════════════════════════════════════════════════════
 * Display vocabulary
 * ════════════════════════════════════════════════════════════════════════
 *
 * The task requires eight display states. They are NOT a flattening of the
 * SDK's twelve outcomes: each SDK outcome maps to exactly one display state,
 * and the original outcome string is always carried through so the UI can show
 * the precise SDK fact alongside the display label.
 */

export type VerificationState =
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'INDETERMINATE'
  | 'NOT_ATTEMPTED'
  /** Cryptographically valid, but bound to a different chain than the profile. */
  | 'VERIFIED_WRONG_CHAIN';

export type PolicyState =
  | 'POLICY_APPROVED'
  | 'POLICY_DENIED'
  | 'POLICY_INDETERMINATE'
  | 'NOT_EVALUATED';

export type DisplayState =
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'INDETERMINATE'
  | 'POLICY_APPROVED'
  | 'POLICY_DENIED'
  | 'POLICY_INDETERMINATE'
  | 'INVALID_TRANSACTION'
  | 'INTERNAL_ERROR';

/** Per-rule evidence, flattened to JSON-safe primitives. */
export interface RuleEvidence {
  readonly ruleId: string;
  readonly ruleType: string;
  readonly status: 'PASS' | 'FAIL' | 'INDETERMINATE';
  readonly message: string;
  readonly enforcement: string;
  readonly passed: boolean;
}

/** The subset of a decoded transaction that is safe and useful to display. */
export interface TransactionEvidence {
  readonly chainId: string;
  readonly nonce: string;
  readonly maxPriorityFeePerGas: string;
  readonly maxFeePerGas: string;
  readonly gasLimit: string;
  /** `null` means contract creation. */
  readonly to: string | null;
  readonly value: string;
  readonly dataByteLength: number;
  readonly accessListLength: number;
  readonly payer: string;
  readonly payerDataByteLength: number;
  readonly transactionType: string;
}

export interface VerificationEvidence {
  readonly state: VerificationState;
  /**
   * Populated ONLY when `state === 'VERIFIED'`. Every other state leaves this
   * undefined so a recovered address can never be rendered as verified.
   */
  readonly sender?: string;
  readonly transactionHash?: string;
  readonly senderDigest?: string;
  readonly transaction?: TransactionEvidence;
  /** SDK failure code, when verification did not succeed. */
  readonly code?: string;
  /** SDK pipeline stage, when verification did not succeed. */
  readonly stage?: string;
  /** Human-readable SDK reason, when verification did not succeed. */
  readonly reason?: string;
}

export interface PolicyEvidence {
  readonly state: PolicyState;
  /** The engine's own verdict, flattened. Present only when the SDK produced one. */
  readonly passed?: boolean;
  readonly conclusive?: boolean;
  readonly explanation?: string;
  readonly ruleResults?: readonly RuleEvidence[];
  readonly blockingRuleIds?: readonly string[];
  readonly mandatoryIndeterminateRuleIds?: readonly string[];
  /**
   * Where `passed` / `conclusive` came from. This distinction is load-bearing:
   *
   *  - `SDK_RESULT`                  the verdict object was carried on the
   *                                  submission result's evidence and is
   *                                  reported verbatim. As of R13.1 this
   *                                  includes the APPROVAL path, because
   *                                  `SUBMISSION_DISABLED` now carries the real
   *                                  engine verdict.
   *  - `IMPLIED_BY_APPROVAL_GATE`    the verdict object was NOT carried, but the
   *                                  outcome is only reachable after the SDK's
   *                                  own approval gate passed. Defensive only:
   *                                  unreachable with the R13.1 contract.
   *  - `NONE`                        no verdict exists.
   */
  readonly verdictSource: 'SDK_RESULT' | 'IMPLIED_BY_APPROVAL_GATE' | 'NONE';
  /**
   * Set when `verdictSource` is `IMPLIED_BY_APPROVAL_GATE`, explaining why the
   * per-rule breakdown is unavailable even though the outcome is known.
   */
  readonly verdictNote?: string;
}

/** One entry per rule in the evaluated policy preset, as configured server-side. */
export interface PolicyRuleSummary {
  readonly ruleId: string;
  readonly type: string;
  readonly enforcementLayer: string;
  readonly isMandatory: boolean;
  readonly description: string;
}

export interface PreflightEvaluation {
  /** The eight-state label the UI renders as the headline. */
  readonly displayState: DisplayState;
  /** The SDK's own outcome string, unmodified. */
  readonly sdkOutcome: string;
  /** The SDK's own human-readable reason, unmodified. */
  readonly sdkReason: string;
  readonly verification: VerificationEvidence;
  readonly policy: PolicyEvidence;
  /** Rules that were configured for this evaluation (server-owned). */
  readonly evaluatedRules: readonly PolicyRuleSummary[];
  /** The chain profile this evaluation was bound to. */
  readonly chainProfile: {
    readonly id: string;
    readonly label: string;
    readonly chainId: string;
    readonly isProductionBaseline: boolean;
  };
  /** The policy preset this evaluation used. */
  readonly policyPreset: {
    readonly id: string;
    readonly label: string;
  };
  /** True only when the SDK reported approval AND bound it to this exact chain. */
  readonly approved: boolean;
  /** True only when the envelope actually reached a transport. Always false here. */
  readonly submitted: boolean;
  /** Plain-language explanation of what the result does and does not mean. */
  readonly interpretation: string;
}

/* ════════════════════════════════════════════════════════════════════════
 * Mapping: SDK outcome -> display state
 * ════════════════════════════════════════════════════════════════════════
 *
 * Every one of the twelve `SubmissionResult` variants is listed. There is no
 * default branch: adding a variant to the SDK must break compilation here rather
 * than silently fall into a generic bucket.
 */

interface OutcomeMapping {
  readonly displayState: DisplayState;
  readonly verificationState: VerificationState;
  readonly policyState: PolicyState;
  /**
   * Whether the SDK result for this outcome is expected to carry
   * `SubmissionEvidence`.
   *
   * This is a statement about which SDK outcomes ATTACH evidence, not a
   * permission to display an address. Display is gated on the evidence actually
   * being present (`readEvidence`), so a mismatch between this table and the SDK
   * can only ever withhold an address, never invent one.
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
       * appeared it would mean a transport had been wired in, which this phase
       * forbids — so it is reported as an internal error, never as a success.
       */
      return {
        displayState: 'INTERNAL_ERROR',
        verificationState: 'VERIFIED',
        policyState: 'NOT_EVALUATED',
        carriesEvidence: true,
      };
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * Flattening helpers
 * ════════════════════════════════════════════════════════════════════════ */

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
 * Read the SDK's evidence off a submission result, if it attached any.
 *
 * ── WHY THIS IS A TYPE GUARD, NOT A TRUST ASSUMPTION ────────────────────
 * `SubmissionEvidence` is only ever attached by the boundary on paths where
 * sender verification actually succeeded, so the presence of the field IS the
 * verification result. Checking it here means the web layer cannot display a
 * sender for an outcome that did not verify, even if `mapOutcome` were wrong:
 * the address is read from the object, never reconstructed.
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

/* ════════════════════════════════════════════════════════════════════════
 * Public entry point
 * ════════════════════════════════════════════════════════════════════════ */

export interface EvaluateOptions {
  /** Raw `0x`-prefixed 0x53 envelope. Already validated at the API boundary. */
  readonly envelope: string;
  /** Server-owned chain profile. Never caller-supplied chain id. */
  readonly chainProfile: ChainProfile;
  /** Server-owned policy preset. Never caller-supplied rules. */
  readonly policyPreset: PolicyPreset;
}

/**
 * Run a full local preflight evaluation.
 *
 * Contractually non-throwing: the SDK boundary is non-throwing, and this
 * function contains no other fallible step. There is now exactly ONE SDK call,
 * so there is no second failure mode to swallow.
 */
export async function evaluateEnvelope(options: EvaluateOptions): Promise<PreflightEvaluation> {
  const { envelope, chainProfile, policyPreset } = options;

  /*
   * THE single authoritative evaluation.
   *
   * It decodes, validates canonically, recovers the sender, hashes the
   * transaction, binds the chain and runs the PINNED production composition. No
   * transport is passed, which is why approval surfaces as `SUBMISSION_DISABLED`.
   */
  const submission: SubmissionResult = await submitVerifiedEnvelope({
    envelope,
    policy: policyPreset.policy,
    chainId: chainProfile.chainId,
  });

  const mapping = mapOutcome(submission.outcome);

  /*
   * Evidence comes from the result itself. If the SDK attached evidence, the
   * sender really was verified — and it is the sender for THIS envelope, since
   * the evidence was built inside the same evaluation that produced the verdict.
   *
   * If the outcome says evidence should be present but it is not, we do NOT fall
   * back to a second verification call or to anything derived from the browser
   * input: we report the mapped failure state. Failing closed here is deliberate.
   */
  const evidence = mapping.carriesEvidence ? readEvidence(submission) : undefined;

  /*
   * Failure diagnostics also come from the result, never from a second call.
   * `ENVELOPE_INVALID` and `ENVELOPE_INDETERMINATE` carry `code`/`stage` on the
   * result itself, so the precise SDK reason survives without re-verification.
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
   * The policy verdict is read from the SDK, never derived here.
   *
   * `evidence.policy` is present exactly when the SDK carried a verdict
   * (`policyVerdict === 'CARRIED'`). On the approval path this is now the real
   * engine verdict including the per-rule breakdown — the R13.0
   * `IMPLIED_BY_APPROVAL_GATE` derivation is gone, because the verdict is
   * genuinely available.
   */
  let policy: PolicyEvidence = { state: mapping.policyState, verdictSource: 'NONE' };
  if (evidence !== undefined && evidence.policy !== undefined) {
    policy = { ...flattenPolicy(evidence.policy), state: mapping.policyState };
  } else if (mapping.policyState === 'POLICY_APPROVED') {
    /*
     * Defensive fallback only. With R13.1's contract the approval path carries a
     * verdict, so this branch should be unreachable. It is retained so that a
     * future SDK change which stopped carrying the verdict on approval would
     * still produce an HONESTLY LABELLED result rather than a silent claim of
     * rule-level evidence that does not exist.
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

/* ════════════════════════════════════════════════════════════════════════
 * R18.0 — the LIVE path: the same authoritative engine the CLI uses
 * ════════════════════════════════════════════════════════════════════════
 *
 * THE GAP THIS CLOSES
 * `evaluateEnvelope` above calls `submitVerifiedEnvelope`, which decodes,
 * verifies and runs the pinned policy engine but performs NO RPC. So the
 * dashboard's verdict was a POLICY verdict only: it never read sponsor state,
 * never estimated gas, never simulated the target and never previewed the
 * sponsor's decision. The CLI, meanwhile, used a THIRD engine. Three surfaces,
 * three different answers to "would this be sponsored?".
 *
 * `evaluateEnvelopeLive` closes that by calling `runUnifiedPreflight` — the one
 * pipeline that can produce APPROVED — with an injected read-only transport.
 * The policy-only function is retained because it is genuinely useful offline
 * and its contract is still true; it is simply not the live path.
 *
 * READ-ONLY. The transport supplied here is the read-only allowlist, which has
 * no write method at all. This path cannot sign and cannot broadcast, by
 * construction rather than by convention.
 */

import { runUnifiedPreflight } from '../application/preflight/unified.js';
import type {
  UnifiedPreflightResult,
  UnifiedReasonCode,
} from '../application/preflight/unified.js';
import type { EthCallRpc } from '../application/read-only-rpc.js';
import type { SponsorRole } from '../application/sponsor-roles.js';

/** One check, flattened for display. */
export interface LiveCheck {
  readonly name: string;
  readonly status: string;
  readonly mandatory: boolean;
  readonly detail: string;
}

/**
 * One sponsor value the pipeline ACTUALLY read at the pinned block.
 *
 * ── WHY THIS TYPE EXISTS ────────────────────────────────────────────────────
 * `runUnifiedPreflight` already returns these as `sponsorObservations`, but the
 * live evaluation used to drop them and keep only the prose `detail` strings.
 * The consequence was visible and wrong: the dashboard could say "not paused"
 * in a sentence while showing no evidence for it, and the only structured
 * on-chain data anywhere in the UI was a HISTORICAL capture from an earlier
 * phase. A production operator could not see what this run actually observed.
 *
 * Every field here is copied from the pipeline's typed observation. `value` is
 * `null` unless `verified` is true, so an unreadable read can never be rendered
 * as a zero. `state` keeps the pipeline's own vocabulary (`VERIFIED_ZERO`,
 * `METHOD_UNAVAILABLE`, `RPC_FAILURE`, …) rather than collapsing to a boolean,
 * because "the contract said zero" and "the node never answered" are different
 * facts and must not look alike.
 */
export interface LiveObservation {
  readonly state: string;
  /**
   * The decoded value, exactly as the pipeline read it.
   *
   * `bigint` becomes a decimal string (JSON has no bigint; `toString()` is exact
   * at every magnitude). A read whose value is a STRUCTURE — the vault returns
   * `{lockedWei, maxGasPriceWei, pendingExitWei, exitReadyBlock}` — becomes a
   * record of decimal strings rather than `null`, so a verified read never
   * presents itself as an absent one.
   */
  readonly value: string | boolean | Readonly<Record<string, string>> | null;
  readonly verified: boolean;
  readonly blockTag: string | null;
  readonly failureKind: string | null;
  readonly explanation: string;
}

/** Gas assessment, flattened. Values are decimal strings: JSON has no bigint. */
export interface LiveGasAssessment {
  readonly verdict: string;
  readonly requestedGasLimit: string;
  readonly estimatedGas: string | null;
  readonly requiredGasWithMargin: string | null;
  readonly safetyMarginBps: number;
  readonly failureKind: string | null;
  readonly explanation: string;
  /**
   * R18.3: gas-limit bloat warning. `NOT_ASSESSED` when no estimate exists,
   * `WITHIN_INTERNAL_THRESHOLD` or `BLOATED` otherwise. A RAKSA internal
   * warning — never a Pharos limit and never a rejection.
   */
  readonly gasLimitBloat: string;
  /** Requested limit as a multiple of the sizing target, in basis points. */
  readonly gasLimitMultipleBps: number | null;
  /** The internal threshold applied, in basis points. */
  readonly bloatThresholdBps: number;
  /** Always `RAKSA_INTERNAL_POLICY`. */
  readonly bloatThresholdProvenance: string;
}

/** Target simulation, flattened. */
export interface LiveSimulationAssessment {
  readonly verdict: string;
  readonly transactionHash: string | null;
  readonly blockTag: string | null;
  readonly returnData: string | null;
  readonly failureKind: string | null;
  readonly explanation: string;
  /**
   * R18.3: the revert reason decoded from the node's payload. `null` when the
   * call did not revert or no payload was available.
   */
  readonly revertReason: {
    readonly kind: string;
    readonly selector: string | null;
    readonly summary: string;
    readonly message: string | null;
    readonly panicCode: string | null;
    readonly errorName: string | null;
  } | null;
}

/** Sender activation, flattened. */
export interface LiveActivationAssessment {
  readonly status: string;
  readonly authoritative: boolean;
  readonly blocking: boolean;
  readonly blockTag: string | null;
  readonly explanation: string;
}

/** Sponsor-wide watermark, flattened. */
export interface LiveWatermarkAssessment {
  readonly verdict: string;
  readonly blocking: boolean;
  readonly observedLockedWei: string | null;
  readonly thresholdWei: string | null;
  readonly blockTag: string | null;
  readonly explanation: string;
}

/**
 * Everything the pipeline observed about the chain for one evaluation.
 *
 * Present only when the pipeline reached the sponsor-state stage. `blockNumber`
 * and `blockHash` identify the single pinned snapshot every value below belongs
 * to; `atomic` is true only when every read used that same block.
 */
export interface LiveObservations {
  readonly blockNumber: string | null;
  readonly blockHash: string | null;
  readonly atomic: boolean;
  /** Named sponsor reads, in pipeline order. Never reordered, never filled in. */
  readonly sponsor: readonly LiveObservation[];
  readonly gas: LiveGasAssessment | null;
  readonly simulation: LiveSimulationAssessment | null;
  readonly activation: LiveActivationAssessment | null;
  readonly watermark: LiveWatermarkAssessment | null;
}

/** The live evaluation, in the dashboard's vocabulary. */
export interface LivePreflightEvaluation {
  /** `APPROVED` | `REJECTED` | `INCONCLUSIVE` — the engine's own word. */
  readonly outcome: string;
  readonly reasonCode: UnifiedReasonCode;
  readonly reason: string;
  readonly checks: readonly LiveCheck[];
  /** Sender recovered from the bytes. `null` when no evidence was produced. */
  readonly sender: string | null;
  readonly payer: string | null;
  readonly transactionHash: string | null;
  readonly chainId: string | null;
  readonly blockNumber: string | null;
  readonly snapshotAtomic: boolean;
  /** True only when the engine reported APPROVED. */
  readonly approved: boolean;
  /**
   * Always `false`. This path injects a READ-ONLY transport, so no submission
   * can occur. Stated explicitly so a consumer never has to infer it.
   */
  readonly submitted: false;
  /** The engine's own guarantees, passed through unmodified. */
  readonly guarantees: UnifiedPreflightResult['guarantees'];
  readonly chainProfile: {
    readonly id: string;
    readonly label: string;
    readonly chainId: string;
    readonly isProductionBaseline: boolean;
  };
  readonly policyPreset: { readonly id: string; readonly label: string };
  /**
   * Which sponsor role this evaluation was about.
   *
   * Echoed so a result can never be read as being about a different sponsor than
   * the one requested. It is the role IDENTIFIER; the address was resolved
   * server-side from the canonical role table and is reported in `checks`.
   */
  readonly sponsorRole: SponsorRole;
  /**
   * What this run actually observed on chain, or `null` when the pipeline
   * stopped before reading sponsor state.
   *
   * This is the difference between "the sponsor was not paused" as a sentence
   * and the value that sentence is based on. It is populated from the
   * pipeline's own typed observations, never re-derived and never invented.
   */
  readonly observations: LiveObservations | null;
  readonly interpretation: string;
}

export interface EvaluateLiveOptions extends EvaluateOptions {
  /** Read-only transport. Required: the live path never guesses chain state. */
  readonly rpc: EthCallRpc;
  /** Which sponsor role this evaluation is about. Explicit, never defaulted. */
  readonly sponsorRole: SponsorRole;
}

/**
 * Flatten one pipeline observation into the wire shape.
 *
 * A `bigint` is rendered as a decimal STRING because JSON has no bigint and
 * `JSON.stringify` would throw on one. Nothing is rounded: `value.toString()` on
 * a bigint is exact for every magnitude, which is the whole reason the engine
 * carries bigints in the first place.
 */
function flattenObservation(
  observation: import('../application/preflight/capabilities/sponsor-state.js').SponsorObservation<unknown>,
): LiveObservation {
  const raw = observation.value;
  let value: LiveObservation['value'];
  if (raw === null || raw === undefined) {
    value = null;
  } else if (typeof raw === 'bigint') {
    value = raw.toString();
  } else if (typeof raw === 'boolean' || typeof raw === 'string') {
    value = raw;
  } else if (typeof raw === 'number') {
    value = String(raw);
  } else if (typeof raw === 'object') {
    /*
     * A STRUCTURED value (the vault read) is flattened field by field. Every
     * bigint becomes an exact decimal string; anything else is stringified
     * explicitly rather than handed to `JSON.stringify`, which would throw on a
     * nested bigint. A verified read must never surface as `null` — that would
     * read as "nothing was read" when in fact a whole record was.
     */
    const record: Record<string, string> = {};
    for (const [key, field] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof field === 'bigint') record[key] = field.toString();
      else if (field === null || field === undefined) record[key] = '';
      else if (typeof field === 'object') record[key] = JSON.stringify(field);
      else record[key] = String(field);
    }
    value = record;
  } else {
    /*
     * A function or symbol cannot come from a decoded ABI read. Reporting `null`
     * keeps the observation honest instead of inventing a printable form.
     */
    value = null;
  }

  return {
    state: observation.state,
    value,
    verified: observation.verified,
    blockTag: observation.blockTag,
    failureKind: observation.failureKind,
    explanation: observation.explanation,
  };
}

/**
 * Build the observation block from the pipeline's own result.
 *
 * Returns `null` when the pipeline never reached sponsor state, which is the
 * honest answer: no chain values were read, so none are reported. It does not
 * substitute an empty object, because an empty object would imply "read and
 * found nothing".
 */
function buildLiveObservations(result: UnifiedPreflightResult): LiveObservations | null {
  const evidence = result.evidence;

  /*
   * Sponsor state is the first stage that produces observations. Before it,
   * `sponsorObservations` is empty and there is no block. Reporting a block-less
   * observation block would be a claim that a snapshot exists.
   */
  if (result.sponsorObservations.length === 0) return null;

  const gas = evidence?.gas ?? null;
  const simulation = evidence?.simulation ?? null;
  const activation = evidence?.activation ?? null;
  const watermark = evidence?.watermark ?? null;

  return {
    blockNumber: evidence?.blockNumber ?? null,
    blockHash: evidence?.blockHash ?? null,
    atomic: evidence?.snapshotAtomic ?? false,
    sponsor: result.sponsorObservations.map(flattenObservation),
    gas:
      gas === null
        ? null
        : {
            verdict: gas.verdict,
            requestedGasLimit: gas.requestedGasLimit.toString(),
            estimatedGas: gas.estimatedGas === null ? null : gas.estimatedGas.toString(),
            requiredGasWithMargin:
              gas.requiredGasWithMargin === null ? null : gas.requiredGasWithMargin.toString(),
            safetyMarginBps: gas.safetyMarginBps,
            failureKind: gas.failureKind,
            explanation: gas.explanation,
            gasLimitBloat: gas.gasLimitBloat,
            gasLimitMultipleBps: gas.gasLimitMultipleBps,
            bloatThresholdBps: gas.bloatThresholdBps,
            bloatThresholdProvenance: gas.bloatThresholdProvenance,
          },
    simulation:
      simulation === null
        ? null
        : {
            verdict: simulation.verdict,
            transactionHash: simulation.transactionHash,
            blockTag: simulation.blockTag,
            returnData: simulation.returnData,
            failureKind: simulation.failureKind,
            explanation: simulation.explanation,
            revertReason:
              simulation.revertReason === null
                ? null
                : {
                    kind: simulation.revertReason.kind,
                    selector: simulation.revertReason.selector,
                    summary: simulation.revertReason.summary,
                    message: simulation.revertReason.message,
                    panicCode: simulation.revertReason.panicCode,
                    errorName: simulation.revertReason.errorName,
                  },
          },
    activation:
      activation === null
        ? null
        : {
            status: activation.status,
            authoritative: activation.authoritative,
            blocking: activation.blocking,
            blockTag: activation.blockTag,
            explanation: activation.explanation,
          },
    watermark:
      watermark === null
        ? null
        : {
            verdict: watermark.verdict,
            blocking: watermark.blocking,
            observedLockedWei:
              watermark.observedLockedWei === null ? null : watermark.observedLockedWei.toString(),
            thresholdWei: watermark.thresholdWei === null ? null : watermark.thresholdWei.toString(),
            blockTag: watermark.blockTag,
            explanation: watermark.explanation,
          },
  };
}

/**
 * Run the authoritative preflight with live chain state.
 *
 * Contractually non-throwing: `runUnifiedPreflight` never throws, and every
 * failure is a typed check plus a reason code.
 */
export async function evaluateEnvelopeLive(
  options: EvaluateLiveOptions,
): Promise<LivePreflightEvaluation> {
  const { envelope, chainProfile, policyPreset, rpc, sponsorRole } = options;

  const result = await runUnifiedPreflight({
    envelope,
    policy: policyPreset.policy,
    chainId: chainProfile.chainId,
    rpc,
    sponsorRole,
  });

  const evidence = result.evidence;

  return {
    outcome: result.outcome,
    reasonCode: result.reasonCode,
    reason: result.reason,
    checks: result.checks.map((check) => ({
      name: check.name,
      status: check.status,
      mandatory: check.mandatory,
      detail: check.detail,
    })),
    sender: evidence === null ? null : evidence.sender,
    payer: evidence === null ? null : evidence.payer,
    transactionHash: evidence === null ? null : evidence.transactionHash,
    chainId: evidence === null ? null : evidence.chainId,
    blockNumber: evidence === null ? null : evidence.blockNumber,
    snapshotAtomic: evidence === null ? false : evidence.snapshotAtomic,
    approved: result.outcome === 'APPROVED',
    submitted: false,
    guarantees: result.guarantees,
    chainProfile: {
      id: chainProfile.id,
      label: chainProfile.label,
      chainId: chainProfile.chainId.toString(),
      isProductionBaseline: chainProfile.isProductionBaseline,
    },
    policyPreset: { id: policyPreset.id, label: policyPreset.label },
    sponsorRole,
    observations: buildLiveObservations(result),
    interpretation: interpretLive(result, chainProfile),
  };
}

/**
 * A plain-language statement of what a live result does and does not mean.
 *
 * Deliberately conservative: an approval is a preflight verdict about one block
 * snapshot, never a claim of sponsorship, inclusion or execution.
 */
function interpretLive(
  result: UnifiedPreflightResult,
  chainProfile: ChainProfile,
): string {
  const chainNote = chainProfile.isProductionBaseline
    ? ''
    : ' This evaluation used a non-production test profile and says nothing about Pharos Atlantic eligibility.';

  const tail =
    ' Nothing was signed and nothing was broadcast: this is a read-only preflight, ' +
    'and chain state may change before any submission.';

  switch (result.outcome) {
    case 'APPROVED':
      return (
        'Every mandatory check passed against one pinned block snapshot: the sender signature ' +
        'verified, the policy approved, the sponsor was not paused, gas was sufficient, the target ' +
        'call simulated successfully and the sponsor previewed a payment.' +
        tail +
        chainNote
      );
    case 'REJECTED':
      return (
        'A check produced a DEFINITE negative answer. That is a conclusive "no" for this ' +
        'transaction against this policy and this block, not a transient failure.' +
        tail +
        chainNote
      );
    case 'INCONCLUSIVE':
      return (
        'RAKSA could not establish a reliable answer, so it refused to guess. An INCONCLUSIVE ' +
        'result is NOT an approval and NOT a denial: it means retry, not "send it anyway".' +
        tail +
        chainNote
      );
  }
}

/**
 * Values re-exported from the SDK so the API can report what the *build* was
 * compiled against, distinct from anything observed over the network.
 */
export const SDK_FACTS = Object.freeze({
  submissionProtocol: SUBMISSION_PROTOCOL,
  transactionType: `0x${SUBMISSION_TRANSACTION_TYPE.toString(16)}`,
  /** The chain id the SDK's own submission boundary is bound to. */
  atlanticChainId: ATLANTIC_CHAIN_ID.toString(),
});
