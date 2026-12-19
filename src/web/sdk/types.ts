/**
 * Web dashboard display vocabulary and SDK evaluation result types.
 */

import type { EthCallRpc } from '../../application/read-only-rpc.js';
import type { SponsorRole } from '../../application/sponsor-roles.js';
import type {
  UnifiedPreflightResult,
  UnifiedReasonCode,
} from '../../application/preflight/unified.js';
import type { ChainProfile, PolicyPreset } from '../config.js';

/* Display vocabulary. Each SDK outcome maps to exactly one display state, and
 * the original outcome string is carried through alongside the display label. */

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
   * Where `passed` / `conclusive` came from:
   *
   *  - `SDK_RESULT`: the verdict object was carried on the submission result's
   *    evidence and is reported verbatim. This includes the approval path.
   *  - `IMPLIED_BY_APPROVAL_GATE`: no verdict object was carried, but the
   *    outcome is reachable only after the SDK's approval gate passed.
   *    Defensive fallback; unreachable with the current evidence contract.
   *  - `NONE`: no verdict exists.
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

export interface EvaluateOptions {
  /** Raw `0x`-prefixed 0x53 envelope. Already validated at the API boundary. */
  readonly envelope: string;
  /** Server-owned chain profile. Never caller-supplied chain id. */
  readonly chainProfile: ChainProfile;
  /** Server-owned policy preset. Never caller-supplied rules. */
  readonly policyPreset: PolicyPreset;
}

/** One check, flattened for display. */
export interface LiveCheck {
  readonly name: string;
  readonly status: string;
  readonly mandatory: boolean;
  readonly detail: string;
}

/**
 * One sponsor value the pipeline actually read at the pinned block.
 *
 * Every field is copied from the pipeline's typed observation. `value` is
 * `null` unless `verified` is true, so an unreadable read is never rendered as
 * zero. `state` keeps the pipeline's vocabulary (`VERIFIED_ZERO`,
 * `METHOD_UNAVAILABLE`, `RPC_FAILURE`, …) rather than collapsing to a boolean:
 * "the contract said zero" and "the node never answered" are different facts.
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
   * Gas-limit bloat warning. `NOT_ASSESSED` when no estimate exists,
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
   * The revert reason decoded from the node's payload, or `null` when the call
   * did not revert or no payload was available.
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
