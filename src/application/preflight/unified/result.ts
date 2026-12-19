/**
 * Authoritative preflight approval predicate, evidence construction, and finalization.
 */

import type { NativeSponsoredTransaction } from '../../native-sponsored-transaction/protocol.js';
import type { BlockContext } from '../../read-only-rpc.js';
import type { ActivationObservation } from '../capabilities/activation.js';
import type { GasAssessment } from '../capabilities/gas.js';
import type { SimulationAssessment } from '../capabilities/simulation.js';
import type {
  SponsorObservation,
  WatermarkAssessment,
} from '../capabilities/sponsor-state.js';
import {
  UNIFIED_REASON_OUTCOME,
  type CheckResult,
  type UnifiedEvidence,
  type UnifiedOutcome,
  type UnifiedPreflightResult,
  type UnifiedReasonCode,
} from './types.js';

/* Helpers */

/**
 * The single approval predicate.
 *
 * A mandatory check contributes to approval at PASS, or at DELEGATED only when
 * its named substitute is present and PASS. A DELEGATED check with no
 * substitute, an absent substitute, or a non-PASS substitute blocks approval
 * like any other non-PASS status.
 */
export function everyMandatoryCheckPassed(checks: readonly CheckResult[]): boolean {
  return checks.every((check) => {
    if (!check.mandatory) return true;
    if (check.status === 'PASS') return true;
    if (check.status !== 'DELEGATED') return false;

    /* Delegated: require a named substitute that is present and passed. */
    if (check.delegatedTo === undefined) return false;
    const substitute = checks.find((candidate) => candidate.name === check.delegatedTo);
    return substitute !== undefined && substitute.status === 'PASS';
  });
}

/** Build immutable evidence from the verified transaction and every observation. */
export function buildEvidence(params: {
  readonly verification: {
    readonly sender: string;
    readonly transactionHash: string;
    readonly senderDigest: string;
    readonly serialized: string;
    readonly transaction: NativeSponsoredTransaction;
  };
  readonly block: BlockContext;
  readonly payerRecovered: string | null;
  readonly gas: GasAssessment | null;
  readonly simulation: SimulationAssessment | null;
  readonly activation: ActivationObservation;
  readonly watermark: WatermarkAssessment;
  readonly snapshotAtomic: boolean;
}): UnifiedEvidence {
  const { verification, block } = params;

  return Object.freeze({
    transactionHash: verification.transactionHash,
    senderDigest: verification.senderDigest,
    sender: verification.sender,
    payer: verification.transaction.payer,
    payerRecovered: params.payerRecovered,
    chainId: verification.transaction.chainId.toString(),
    serializedEnvelope: verification.serialized,
    blockTag: block.tag,
    blockNumber: block.number.toString(),
    blockHash: block.hash,
    snapshotAtomic: params.snapshotAtomic,
    gas: params.gas,
    simulation: params.simulation,
    activation: params.activation,
    watermark: params.watermark,
    senderVerified: true,
  });
}

/** Assemble the final result. The only place an outcome is ever emitted. */
export function finalize(
  outcome: UnifiedOutcome,
  reasonCode: UnifiedReasonCode,
  checks: readonly CheckResult[],
  evidence: UnifiedEvidence | null,
  observations: readonly SponsorObservation<unknown>[],
  reasonOverride?: string,
): UnifiedPreflightResult {
  // Reason code and outcome must agree; a disagreement makes a decision
  // untrustworthy, so enforce the invariant rather than assume it.
  const expected = UNIFIED_REASON_OUTCOME[reasonCode];
  if (expected !== outcome) {
    throw new Error(
      `unified preflight invariant violated: reason code ${reasonCode} implies ${expected}, ` +
        `but outcome ${outcome} was emitted`,
    );
  }

  const failed = checks.filter((check) => check.mandatory && check.status === 'FAIL');

  const reason =
    reasonOverride ??
    (outcome === 'REJECTED'
      ? `Rejected: ${failed.map((check) => `${check.name} — ${check.detail}`).join(' | ')}`
      : outcome === 'INCONCLUSIVE'
        ? `Inconclusive: ${
            checks
              .filter((check) => check.mandatory && check.status !== 'PASS')
              .map((check) => `${check.name} — ${check.detail}`)
              .join(' | ') || 'a mandatory check produced no answer'
          }`
        : 'All mandatory checks passed.');

  return Object.freeze({
    outcome,
    reasonCode,
    reason,
    checks: Object.freeze([...checks]),
    evidence,
    sponsorObservations: Object.freeze([...observations]),
    guarantees: Object.freeze({
      senderSignatureVerified: true as const,
      evidenceBoundToTransaction: true as const,
      signed: false as const,
      broadcast: false as const,
      willPayInvoked: false as const,
      guaranteesInclusion: false as const,
      stateMayChangeAfterPreflight: true as const,
    }),
  });
}
