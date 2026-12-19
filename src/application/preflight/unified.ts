/**
 * RAKSA authoritative preflight pipeline.
 *
 * Runs every mandatory check in a fixed order over one pinned block and one
 * set of signed bytes, and returns one decision:
 *
 *   1. decode the envelope, enforce canonical encoding, hash it
 *   2. recover and verify the sender signature
 *   3. verify payer authorization (or delegate it explicitly)
 *   4. evaluate policy against the verified transaction and sender
 *   5. validate chain identity against the decoded envelope
 *   6. read and interpret sponsor state
 *   7. observe sender activation (UNKNOWN; no authoritative read exists)
 *   8. assess gas sufficiency against `eth_estimateGas`
 *   9. simulate the target call with `eth_call`
 *  10. preview the sponsor's own `checkPayment` decision
 *  11. build immutable evidence bound to the exact transaction
 *  12. produce the final decision
 *
 * Decision rule:
 *   APPROVED      every mandatory check returned PASS
 *   REJECTED      at least one mandatory check returned a definitive FAIL
 *   INCONCLUSIVE  no mandatory check failed, but at least one could not be
 *                 established (UNAVAILABLE, or DELEGATED without a passing
 *                 substitute)
 *
 * This is the only pipeline that produces APPROVED. It accepts no
 * caller-supplied sender/verified/approved/payer identity: identity comes only
 * from the verified bytes. It performs no write, signing, broadcast, or
 * `willPay` call.
 */

import type { Address } from 'viem';

import {
  inspectGasPriceCap,
  previewWillPay,
  readChallengeSponsorSnapshot,
  type BlockContext,
  type ChallengeSponsorSnapshot,
  type QuotaRead,
} from '../challenge-sponsor-reader.js';
import { pinBlock } from '../read-only-rpc.js';
import { isSponsorEvidence } from '../sponsor-intelligence.js';

import { assessGas } from './capabilities/gas.js';
import { simulateTargetCall } from './capabilities/simulation.js';
import { observeSenderActivation } from './capabilities/activation.js';
import {
  assessWatermark,
  interpretQuotaRead,
  type SponsorObservation,
} from './capabilities/sponsor-state.js';
import { runPreSnapshotChecks } from './unified/pre-snapshot.js';
import {
  buildEvidence,
  everyMandatoryCheckPassed,
  finalize,
} from './unified/result.js';
import type {
  CheckResult,
  UnifiedPreflightInput,
  UnifiedPreflightResult,
} from './unified/types.js';

export { UNIFIED_REASON_OUTCOME } from './unified/types.js';
export type {
  CheckName,
  CheckResult,
  CheckStatus,
  UnifiedEvidence,
  UnifiedGuarantees,
  UnifiedOutcome,
  UnifiedPreflightInput,
  UnifiedPreflightResult,
  UnifiedReasonCode,
} from './unified/types.js';

/* Re-exported so a consumer can type a fake transport without a deep import. */
export type { EthCallRpc } from '../challenge-sponsor-reader.js';
export { isReadOnlyRpcError } from '../read-only-rpc.js';
export { isQuotaReadSuccess } from '../challenge-sponsor-reader.js';

export async function runUnifiedPreflight(
  input: UnifiedPreflightInput,
): Promise<UnifiedPreflightResult> {
  const checks: CheckResult[] = [];
  const observations: SponsorObservation<unknown>[] = [];

  const pre = await runPreSnapshotChecks(input, checks, observations);
  if (!pre.ready) return pre.result;
  const {
    verification,
    transaction,
    to,
    payerRecovered,
    payerDelegated,
    sponsorAddress,
  } = pre;

  // Pin one block; every RPC observation below shares this tag.
  let block: BlockContext;
  try {
    block = await pinBlock(input.rpc);
  } catch (error) {
    checks.push({
      name: 'SNAPSHOT',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `A consistent block could not be pinned, so no state was observed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'BLOCK_UNAVAILABLE',
    });
    return finalize('INCONCLUSIVE', 'SNAPSHOT_UNAVAILABLE', checks, null, observations);
  }

  /*
   * SNAPSHOT records that one block was pinned before the first read and
   * reused for every observation. Separate from CHAIN_IDENTITY because they
   * fail independently.
   */
  checks.push({
    name: 'SNAPSHOT',
    status: 'PASS',
    mandatory: true,
    detail:
      `One block was pinned before the first read and reused for every observation: ` +
      `block ${block.number.toString()} (${block.hash}). Reads therefore describe a single ` +
      'consistent state, not a sequence of drifting ones.',
    code: null,
  });

  // Stage 6: sponsor state
  let snapshot: ChallengeSponsorSnapshot;
  try {
    snapshot = await readChallengeSponsorSnapshot({
      rpc: input.rpc,
      sponsor: sponsorAddress,
      accounts: [{ label: 'A', address: verification.sender as `0x${string}` }],
      chainId: transaction.chainId,
      block,
    });
  } catch (error) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `Sponsor state could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'SPONSOR_READ_FAILED',
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_STATE_UNAVAILABLE', checks, null, observations);
  }

  /* Interpret each observation. `0x` never becomes zero; a failure never becomes 0n. */
  const pausedObs = interpretQuotaRead(snapshot.paused, (v) => v === false);
  const targetObs = interpretQuotaRead(
    snapshot.allowedTarget,
    (v) => v.toLowerCase() === '0x0000000000000000000000000000000000000000',
  );
  const selectorObs = interpretQuotaRead(snapshot.allowedSelector, (v) => v === '0x00000000');
  const maxGasObs = interpretQuotaRead(snapshot.maxGasLimitPerTx, (v) => v === 0n);
  const vaultObs = interpretQuotaRead(snapshot.vault, (v) => v.lockedWei === 0n);

  const accountQuota = snapshot.accounts[0];
  const grantedObs = interpretQuotaRead(accountQuota!.granted, (v) => v === false);
  const budgetObs = interpretQuotaRead(accountQuota!.remaining, (v) => v === 0n);

  observations.push(pausedObs, targetObs, selectorObs, maxGasObs, vaultObs, grantedObs, budgetObs);

  const watermark = assessWatermark(snapshot.vault);

  /*
   * The sponsor configuration must be readable for the preview to be
   * interpretable: without `paused`, `allowedTarget` and `allowedSelector`, a
   * decline cannot be attributed to a known sponsor configuration. A failed
   * config read is therefore a mandatory INCONCLUSIVE.
   */
  const configReads = [pausedObs, targetObs, selectorObs, maxGasObs];
  const configFailure = configReads.find((observation) => observation.verified !== true);

  if (configFailure !== undefined) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `Sponsor configuration is not readable at block ${block.number.toString()}: ` +
        `${configFailure.state} — ${configFailure.explanation}`,
      code: configFailure.state,
    });
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_STATE_UNAVAILABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({
          sender: verification.sender,
          blockTag: block.tag,
        }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  /* A verified pause is a definitive sponsor refusal. */
  if (pausedObs.value === true) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'FAIL',
      mandatory: true,
      detail: 'The sponsor contract is paused at this block, so it will not pay for any call.',
      code: 'SPONSOR_PAUSED',
    });
    return finalize(
      'REJECTED',
      'SPONSOR_DECLINED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  /*
   * The sponsor's on-chain gas-price cap.
   *
   * `vaultStatus.maxGasPriceWei` is the registry's `maxGasPriceOf(sponsor)`, an
   * authoritative ceiling on `maxFeePerGas`. A transaction above it is rejected
   * by the node before inclusion, so it cannot be sponsored.
   *
   * When the vault read failed there is no cap to compare against: that is a
   * mandatory INCONCLUSIVE, not a pass or a decline.
   */
  const capVerdict = inspectGasPriceCap({
    vault: snapshot.vault,
    proposedMaxFeePerGasWei: transaction.maxFeePerGas,
    block,
  });

  if (capVerdict.status === 'EXCEEDS_CAP') {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'FAIL',
      mandatory: true,
      detail: capVerdict.explanation,
      code: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
    });
    return finalize(
      'REJECTED',
      'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (capVerdict.status === 'NOT_AVAILABLE') {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `The sponsor's gas-price cap could not be read (${capVerdict.reason}: ` +
        `${capVerdict.message}), so the proposed maxFeePerGas ${transaction.maxFeePerGas.toString()} ` +
        'wei cannot be compared against it. The network gas price is a different quantity and is ' +
        'never substituted for the on-chain cap.',
      code: capVerdict.reason,
    });
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_STATE_UNAVAILABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'SPONSOR_STATE',
    status: 'PASS',
    mandatory: true,
    detail:
      `Sponsor configuration read at block ${block.number.toString()}: not paused, ` +
      `allowedTarget ${String(targetObs.value)}, allowedSelector ${String(selectorObs.value)}, ` +
      `maxGasLimitPerTx ${String(maxGasObs.value)}. ` +
      `Gas-price cap: proposed maxFeePerGas ${transaction.maxFeePerGas.toString()} wei is within ` +
      `the on-chain cap ${capVerdict.maxGasPriceWei.toString()} wei ` +
      `(headroom ${capVerdict.headroomWei.toString()} wei). ` +
      `Per-sender budget: ${budgetObs.state}. ` +
      `Watermark: ${watermark.verdict} (${watermark.explanation.split('.')[0]}).`,
    code: null,
  });

  // Stage 7: sender activation — UNKNOWN, non-blocking
  const activation = observeSenderActivation({
    sender: verification.sender,
    blockTag: block.tag,
  });

  checks.push({
    name: 'SENDER_ACTIVATION',
    status: 'UNAVAILABLE',
    mandatory: false,
    detail: activation.explanation,
    code: activation.unknownReason,
  });

  // Stage 8: gas
  const gas = await assessGas({
    rpc: input.rpc,
    from: verification.sender,
    // transaction.to is non-null here (contract creation returned above); use
    // the decoded callee so the estimate covers the exact signed call.
    to,
    data: transaction.data,
    value: transaction.value,
    requestedGasLimit: transaction.gasLimit,
    blockTag: block.tag,
    ...(input.safetyMarginBps === undefined ? {} : { safetyMarginBps: input.safetyMarginBps }),
  });

  if (gas.verdict === 'INSUFFICIENT') {
    checks.push({
      name: 'GAS',
      status: 'FAIL',
      mandatory: true,
      detail: gas.explanation,
      code: 'GAS_INSUFFICIENT',
    });
    return finalize(
      'REJECTED',
      'GAS_INSUFFICIENT',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation: null,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (gas.verdict !== 'SUFFICIENT') {
    checks.push({
      name: 'GAS',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: gas.explanation,
      code: gas.failureKind ?? gas.verdict,
    });
    return finalize(
      'INCONCLUSIVE',
      'GAS_UNVERIFIABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation: null,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'GAS',
    status: 'PASS',
    mandatory: true,
    detail: gas.explanation,
    code: null,
  });

  // Stage 9: target simulation
  const simulation = await simulateTargetCall({
    rpc: input.rpc,
    transactionHash: verification.transactionHash,
    expectedTransactionHash: verification.transactionHash,
    sender: verification.sender,
    to,
    value: transaction.value,
    data: transaction.data,
    blockTag: block.tag,
  });

  if (simulation.verdict === 'REVERTED') {
    checks.push({
      name: 'TARGET_SIMULATION',
      status: 'FAIL',
      mandatory: true,
      detail: simulation.explanation,
      code: 'SIMULATION_REVERTED',
    });
    return finalize(
      'REJECTED',
      'SIMULATION_REVERTED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (simulation.verdict !== 'SUCCEEDED') {
    checks.push({
      name: 'TARGET_SIMULATION',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: simulation.explanation,
      code: simulation.failureKind ?? simulation.verdict,
    });
    return finalize(
      'INCONCLUSIVE',
      'SIMULATION_UNVERIFIABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'TARGET_SIMULATION',
    status: 'PASS',
    mandatory: true,
    detail: simulation.explanation,
    code: null,
  });

  // Stage 10: the sponsor's own preview
  const preview = await previewWillPay({
    rpc: input.rpc,
    sponsor: sponsorAddress,
    sender: verification.sender as `0x${string}`,
    nonce: transaction.nonce,
    gasLimit: transaction.gasLimit,
    maxFeePerGas: transaction.maxFeePerGas,
    effectivePriorityFeePerGas: transaction.maxPriorityFeePerGas,
    // Decoded callee verbatim: `transaction.to` is non-null here (contract
    // creation returned above), and the preview must describe the exact call
    // the sender signed.
    to,
    value: transaction.value,
    data: transaction.data,
    payerData: transaction.payerData,
    chainId: transaction.chainId,
    block,
  });

  const evidence = buildEvidence({
    verification,
    block,
    payerRecovered,
    gas,
    simulation,
    activation,
    watermark,
    snapshotAtomic: true,
  });

  if (!isSponsorEvidence(preview.outcome)) {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `No sponsor decision could be established: ${preview.outcome.outcome} — ${
        'message' in preview.outcome ? preview.outcome.message : 'no message'
      }`,
      code: preview.failureKind ?? preview.outcome.outcome,
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_PREVIEW_UNAVAILABLE', checks, evidence, observations);
  }

  if (preview.outcome.decision === 'UNKNOWN_DECISION') {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `checkPayment returned decision index ${String(preview.outcome.decisionIndex)}, which is ` +
        'not in the known ChallengeSponsor enum. It is not interpreted as a decline.',
      code: 'UNKNOWN_DECISION_INDEX',
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_PREVIEW_UNAVAILABLE', checks, evidence, observations);
  }

  if (preview.outcome.outcome === 'APPROVED') {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'PASS',
      mandatory: true,
      detail:
        `checkPayment returned Approved at block ${block.number.toString()}; reserve ` +
        `${preview.outcome.reserveWei?.toString() ?? 'null'} wei, available ` +
        `${preview.outcome.availableWei?.toString() ?? 'null'} wei.` +
        (payerDelegated
          ? ' This preview is also the authoritative contract-payer authorization check.'
          : ''),
      code: null,
    });
  } else {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'FAIL',
      mandatory: true,
      detail:
        `ChallengeSponsor declined: ${preview.outcome.reason ?? 'unknown reason'} ` +
        `(decision index ${String(preview.outcome.decisionIndex)}) at block ` +
        `${block.number.toString()}.`,
      code: 'SPONSOR_DECLINED',
    });
    return finalize('REJECTED', 'SPONSOR_DECLINED', checks, evidence, observations);
  }

  // Stages 11–12: the one approval path
  if (!everyMandatoryCheckPassed(checks)) {
    // Structural backstop: every non-PASS mandatory check returns above, and
    // any future stage added without a return still cannot slip past approval.
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_PREVIEW_UNAVAILABLE',
      checks,
      evidence,
      observations,
    );
  }

  return finalize(
    'APPROVED',
    'ALL_CHECKS_PASSED',
    checks,
    evidence,
    observations,
    `Every mandatory check passed at block ${block.number.toString()}: the envelope is canonical, ` +
      `the sender signature recovered to ${verification.sender}, payer authorization is ` +
      `${payerDelegated ? 'delegated to and satisfied by the sponsor preview' : 'verified'}, ` +
      'policy passed, chain identity matched, sponsor state was read, gas was sufficient, the ' +
      'target call simulated successfully, and the sponsor preview approved. This is a ' +
      'PREFLIGHT: nothing was signed, broadcast, or included, and state may change before any ' +
      'submission.',
  );
}
