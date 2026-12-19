/**
 * Live SDK evaluation path: run the authoritative preflight engine and flatten observations.
 */

import { runUnifiedPreflight } from '../../application/preflight/unified.js';
import type { UnifiedPreflightResult } from '../../application/preflight/unified.js';
import type { SponsorObservation } from '../../application/preflight/capabilities/sponsor-state.js';
import type { ChainProfile } from '../config.js';
import type {
  EvaluateLiveOptions,
  LiveObservation,
  LiveObservations,
  LivePreflightEvaluation,
} from './types.js';

/**
 * Flatten one pipeline observation into the wire shape.
 *
 * A `bigint` is rendered as an exact decimal string because JSON has no bigint
 * and would throw on one.
 */
function flattenObservation(
  observation: SponsorObservation<unknown>,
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
     * A structured value (the vault read) is flattened field by field; every
     * bigint becomes an exact decimal string and anything else is stringified
     * explicitly. A verified read must never surface as `null`, which would read
     * as "nothing was read".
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
     * A function or symbol cannot come from a decoded ABI read. Reporting
     * `null` keeps the observation honest rather than inventing a printable
     * form.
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
