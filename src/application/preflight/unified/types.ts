/**
 * Authoritative preflight vocabulary, evidence, input/output types, and reason mapping.
 */

import type { PolicySet } from '../../../types.js';
import type { EthCallRpc } from '../../read-only-rpc.js';
import type { SponsorRole } from '../../sponsor-roles.js';
import type { ActivationObservation } from '../capabilities/activation.js';
import type { GasAssessment } from '../capabilities/gas.js';
import type { SimulationAssessment } from '../capabilities/simulation.js';
import type {
  SponsorObservation,
  WatermarkAssessment,
} from '../capabilities/sponsor-state.js';

/* Vocabulary */

/** The three authoritative preflight outcomes. There are no others. */
export type UnifiedOutcome = 'APPROVED' | 'REJECTED' | 'INCONCLUSIVE';

/**
 * One check's status.
 *
 * `DELEGATED` is not a pass: the check cannot be performed locally and an
 * authoritative on-chain substitute covers it. Approval still requires that
 * substitute to PASS.
 *
 * There is deliberately no `SKIPPED`: a check that never ran is absent from
 * `checks`, so an entry always represents a decision the pipeline reached.
 */
export type CheckStatus = 'PASS' | 'FAIL' | 'UNAVAILABLE' | 'DELEGATED';

/** Every check the pipeline performs, in execution order. */
export type CheckName =
  | 'ENVELOPE_DECODE'
  | 'SENDER_SIGNATURE'
  | 'PAYER_AUTHORIZATION'
  | 'POLICY'
  | 'CHAIN_IDENTITY'
  | 'SPONSOR_ROLE'
  | 'SNAPSHOT'
  | 'SPONSOR_STATE'
  | 'SENDER_ACTIVATION'
  | 'GAS'
  | 'TARGET_SIMULATION'
  | 'SPONSOR_PREVIEW';

/** One check's result. */
export interface CheckResult {
  readonly name: CheckName;
  readonly status: CheckStatus;
  /** Whether a non-PASS status on this check blocks APPROVED. */
  readonly mandatory: boolean;
  /** Human-readable explanation, safe to log. Never contains secret material. */
  readonly detail: string;
  /** Machine-readable reason code, when the check produced one. */
  readonly code: string | null;
  /**
   * For `status === 'DELEGATED'`: the check that authoritatively answers this
   * one instead. `everyMandatoryCheckPassed` requires that named substitute to
   * be present and PASS, so delegation is never a free pass.
   */
  readonly delegatedTo?: CheckName;
}

/* Evidence */

/**
 * Immutable evidence, bound to the exact transaction that was evaluated.
 *
 * Every RPC observation below carries the `blockTag` it was taken at, and every
 * one of them shares the SAME tag, because the pipeline pins exactly one block
 * before the first read. `snapshotAtomic` states whether that held.
 */
export interface UnifiedEvidence {
  /** keccak256 over the canonical 0x53 envelope. The binding anchor. */
  readonly transactionHash: string;
  /** The `sender_digest` the sender signature was verified against. */
  readonly senderDigest: string;
  /** Sender recovered from the signature. Never caller-supplied. */
  readonly sender: string;
  /** Payer field as decoded from the envelope. */
  readonly payer: string;
  /** Address the payer signature recovered to, or `null` on the delegated path. */
  readonly payerRecovered: string | null;
  /** Chain id DECODED from the envelope (not the requested one). */
  readonly chainId: string;
  /** The canonical envelope bytes that were verified. */
  readonly serializedEnvelope: string;
  /** The pinned block every observation belongs to. `null` before pinning. */
  readonly blockTag: string | null;
  readonly blockNumber: string | null;
  readonly blockHash: string | null;
  /** True only when every RPC observation used the same pinned block. */
  readonly snapshotAtomic: boolean;
  /** Gas assessment, or `null` when it was never attempted. */
  readonly gas: GasAssessment | null;
  /** Target simulation, or `null` when it was never attempted. */
  readonly simulation: SimulationAssessment | null;
  /** Sender activation observation. Always present once the pipeline runs. */
  readonly activation: ActivationObservation | null;
  /** Sponsor-wide watermark assessment. */
  readonly watermark: WatermarkAssessment | null;
  /** Whether the sender signature was cryptographically verified. Always true here. */
  readonly senderVerified: true;
}

/* Input */

/**
 * The complete input to the authoritative pipeline.
 *
 * Note what is absent: there is no `sender`, no `payer`, no `verified`, and no
 * `approved`. Identity can only come from the bytes.
 */
export interface UnifiedPreflightInput {
  /** Raw `0x`-prefixed 0x53 signed envelope. */
  readonly envelope: string;
  /** Policy set to evaluate the verified transaction against. */
  readonly policy: PolicySet;
  /** The chain the caller believes it is talking to. Compared to the envelope. */
  readonly chainId: bigint;
  /** Read-only transport. This module ships none. */
  readonly rpc: EthCallRpc;
  /** Which sponsor role this preflight is about. Explicit, never defaulted. */
  readonly sponsorRole: SponsorRole;
  /** Optional explicit sponsor address; must match `sponsorRole`. */
  readonly sponsor?: `0x${string}`;
  /**
   * Optional gas safety margin, in basis points. Default 2,000 bps (20%), per
   * the official starter-kit sizing rule (`ceil(eth_estimateGas * 1.20)`) and
   * the Pharos Gas Model example.
   *
   * Supplying a value overrides the default (including `0`, which disables the
   * margin) and the applied value is echoed into the evidence. The margin is a
   * sizing rule only: estimation success never produces APPROVED on its own.
   */
  readonly safetyMarginBps?: number;
}

/** The pipeline's complete result. */
export interface UnifiedPreflightResult {
  readonly outcome: UnifiedOutcome;
  /** Stable machine-readable code. Closed set. */
  readonly reasonCode: UnifiedReasonCode;
  /** One-sentence explanation of the decision. */
  readonly reason: string;
  /**
   * Every check reached, in execution order. A check is absent when the
   * pipeline stopped before reaching it; `checks` ends at the check that
   * decided the outcome.
   */
  readonly checks: readonly CheckResult[];
  /** Evidence, present only when a verified transaction existed. */
  readonly evidence: UnifiedEvidence | null;
  /** Interpreted sponsor observations, for the dashboard. */
  readonly sponsorObservations: readonly SponsorObservation<unknown>[];
  /**
   * Guarantees that hold for EVERY result, stated explicitly so a consumer never
   * has to infer them.
   */
  readonly guarantees: UnifiedGuarantees;
}

/** What this pipeline promises, and what it does not. */
export interface UnifiedGuarantees {
  /** A signature was verified. Always true for a produced result. */
  readonly senderSignatureVerified: true;
  /** Evidence is bound to the exact bytes evaluated. Always true. */
  readonly evidenceBoundToTransaction: true;
  /** This is a preflight: nothing was signed. */
  readonly signed: false;
  /** Nothing was broadcast. */
  readonly broadcast: false;
  /** `willPay` was never called, so no quota was reserved. */
  readonly willPayInvoked: false;
  /** A preflight approval is NOT inclusion and NOT execution. */
  readonly guaranteesInclusion: false;
  /** State may change between this preflight and any submission. */
  readonly stateMayChangeAfterPreflight: true;
}

/** The closed set of reason codes. */
export type UnifiedReasonCode =
  | 'ALL_CHECKS_PASSED'
  | 'ENVELOPE_INVALID'
  | 'ENVELOPE_INDETERMINATE'
  | 'PAYER_AUTHORIZATION_FAILED'
  | 'PAYER_AUTHORIZATION_INDETERMINATE'
  | 'POLICY_REJECTED'
  | 'POLICY_INDETERMINATE'
  | 'POLICY_EVALUATION_ERROR'
  | 'CHAIN_MISMATCH'
  | 'SNAPSHOT_UNAVAILABLE'
  | 'CONTRACT_CREATION_UNSUPPORTED'
  | 'SPONSOR_ROLE_INVALID'
  | 'SPONSOR_ROLE_UNSUPPORTED'
  | 'SPONSOR_STATE_UNAVAILABLE'
  | 'SPONSOR_DECLINED'
  | 'SPONSOR_GAS_PRICE_CAP_EXCEEDED'
  | 'SPONSOR_PREVIEW_UNAVAILABLE'
  | 'GAS_INSUFFICIENT'
  | 'GAS_UNVERIFIABLE'
  | 'SIMULATION_REVERTED'
  | 'SIMULATION_UNVERIFIABLE';

/** Which outcome each reason code implies. */
export const UNIFIED_REASON_OUTCOME: Readonly<Record<UnifiedReasonCode, UnifiedOutcome>> =
  Object.freeze({
    ALL_CHECKS_PASSED: 'APPROVED',
    ENVELOPE_INVALID: 'REJECTED',
    ENVELOPE_INDETERMINATE: 'INCONCLUSIVE',
    /*
     * A DEFINITE payer failure: the signature recovered to a different address
     * than the envelope named. The payer did not authorize these bytes.
     */
    PAYER_AUTHORIZATION_FAILED: 'REJECTED',
    /*
     * The payer check could not be performed at all (malformed signature,
     * library throw). An inability to check is never a rejection.
     */
    PAYER_AUTHORIZATION_INDETERMINATE: 'INCONCLUSIVE',
    POLICY_REJECTED: 'REJECTED',
    POLICY_INDETERMINATE: 'INCONCLUSIVE',
    POLICY_EVALUATION_ERROR: 'INCONCLUSIVE',
    CHAIN_MISMATCH: 'REJECTED',
    /* No consistent block could be pinned, so nothing was observed. */
    SNAPSHOT_UNAVAILABLE: 'INCONCLUSIVE',
    /* Deployment has no callee to estimate or simulate; not approximated. */
    CONTRACT_CREATION_UNSUPPORTED: 'INCONCLUSIVE',
    /* The supplied sponsor address is not the ChallengeSponsor's: a real refusal. */
    SPONSOR_ROLE_INVALID: 'REJECTED',
    /* The role is real but this pipeline has no read path for it. */
    SPONSOR_ROLE_UNSUPPORTED: 'INCONCLUSIVE',
    SPONSOR_STATE_UNAVAILABLE: 'INCONCLUSIVE',
    SPONSOR_DECLINED: 'REJECTED',
    /*
     * A DEFINITE pre-inclusion refusal: the transaction's maxFeePerGas exceeds
     * the sponsor vault's on-chain cap, so the node would discard it before the
     * sponsor ever saw it. Not a policy decline, but unambiguously not sponsorable.
     */
    SPONSOR_GAS_PRICE_CAP_EXCEEDED: 'REJECTED',
    SPONSOR_PREVIEW_UNAVAILABLE: 'INCONCLUSIVE',
    GAS_INSUFFICIENT: 'REJECTED',
    GAS_UNVERIFIABLE: 'INCONCLUSIVE',
    SIMULATION_REVERTED: 'REJECTED',
    SIMULATION_UNVERIFIABLE: 'INCONCLUSIVE',
  });
