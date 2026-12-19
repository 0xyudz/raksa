/**
 * RAKSA unified preflight service.
 *
 * Composes existing building blocks in a fixed order and returns one
 * normalized decision:
 *
 *   1. input validation
 *   2. Policy Engine + Guard (`runPreflightValidation`)
 *   3. sponsor role / configuration (`assertSponsorRole`)
 *   4. ChallengeSponsor state read (read-only `eth_call`)
 *   5. `checkPayment` preview (read-only view; does not reserve quota)
 *   6. normalization to APPROVED / DECLINED / INCONCLUSIVE
 *
 * This pipeline accepts a caller-supplied `sender` address and never sees a
 * signature, so it cannot verify identity, estimate gas, or simulate the
 * target. It never emits APPROVED; its strongest positive signal is
 * INCONCLUSIVE / `SPONSOR_READY_UNVERIFIED`. `runUnifiedPreflight` in
 * `./unified.ts` is the only authoritative producer of APPROVED.
 *
 * No state-changing call is possible here: `willPay` is never built or sent
 * (it reserves quota), no private key is read, and nothing is signed or
 * broadcast.
 *
 * Snapshot consistency: by default every read shares one pinned block
 * (`atomic: true`, `consistency: 'SINGLE_BLOCK'`). `sharedSnapshot: false`
 * pins reads independently and reports `MULTIPLE_BLOCKS` when they differ.
 * If pinning fails, consistency is `NOT_GUARANTEED` and the outcome is
 * INCONCLUSIVE because a preview without a block is not attributable.
 */

import type { Address } from 'viem';

import { runPreflightValidation } from '../../guard.js';
import type { SponsoredTransaction } from '../../types.js';
import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';

import {
  previewWillPay,
  readChallengeSponsorSnapshot,
  readGranted,
  readRemainingBudget,
  inspectGasPriceCap,
  resolveSponsorAddress,
  formatPros,
  type BlockContext,
  type EthCallRpc,
  type QuotaRead,
  type VaultStatus,
} from '../challenge-sponsor-reader.js';
import {
  assertSponsorRole,
  identifySponsorRole,
  type SponsorRole,
} from '../sponsor-roles.js';
import {
  isSponsorEvidence,
  type SponsorProbeOutcome,
} from '../sponsor-intelligence.js';
import { ReadOnlyRpcError, isReadOnlyRpcError, parseQuantity } from '../read-only-rpc.js';

import { normalizeInput } from './service/normalize.js';
import { recordingRpc } from './service/record.js';
import {
  reasonCodeForPreviewFailure,
  reasonCodeForQuotaFailure,
  reasonCodeForTransportError,
} from './service/reason-codes.js';
import { buildSnapshot } from './service/snapshot.js';
import type {
  PreflightContext,
  PreflightDiagnostic,
  PreflightGuarantees,
  PreflightOutcome,
  PreflightReadRecord,
  PreflightReasonCode,
  PreflightRequest,
  PreflightResult,
  PreflightSponsorSummary,
  PreflightStage,
  PreflightTransactionSummary,
  SnapshotMetadata,
} from './service/types.js';

export { REASON_CODE_OUTCOME } from './service/types.js';
export type {
  PreflightContext,
  PreflightDiagnostic,
  PreflightGuarantees,
  PreflightOutcome,
  PreflightReadRecord,
  PreflightReasonCode,
  PreflightRequest,
  PreflightResult,
  PreflightSponsorSummary,
  PreflightStage,
  PreflightStageName,
  PreflightTransactionSummary,
  SnapshotMetadata,
} from './service/types.js';
export { renderPreflightText, serializePreflightResult } from './service/render.js';

/**
 * Run one preflight.
 *
 * Deterministic precedence: input → Policy/Guard → sponsor role → state read →
 * preview → normalize. A definitive local rejection returns immediately with
 * `shortCircuitedBeforeRpc: true` and issues ZERO RPC requests, which is both
 * cheaper and safer than asking a chain a question whose answer cannot change
 * the verdict.
 */
export async function runPreflight(
  request: PreflightRequest,
  context: PreflightContext,
): Promise<PreflightResult> {
  const reads: PreflightReadRecord[] = [];
  const stages: PreflightStage[] = [];
  const diagnostics: PreflightDiagnostic[] = [];
  const notes: string[] = [];

  const expectedChainId =
    context.expectedChainId ?? PHAROS_ATLANTIC_CONFIG.chainId;
  const sharedSnapshot = request.sharedSnapshot ?? true;

  // Placeholder snapshot, replaced once a block is known. Declared up front so
  // every early return can still report honestly that nothing was pinned.
  const emptySnapshot = (
    overrides: Partial<SnapshotMetadata> = {},
  ): SnapshotMetadata => ({
    atomic: false,
    consistency: 'NOT_GUARANTEED',
    chainId: null,
    chainIdSource: 'unavailable',
    blockNumber: null,
    blockHash: null,
    blockTimestamp: null,
    distinctBlocks: [],
    reads,
    missingBlockMetadata: false,
    notes,
    ...overrides,
  });

  const baseSponsor = (
    role: SponsorRole,
    address: Address,
    overrides: Partial<PreflightSponsorSummary> = {},
  ): PreflightSponsorSummary => ({
    role,
    address,
    identifiedRole: identifySponsorRole(address),
    roleVerified: false,
    senderGranted: null,
    senderRemainingBudgetWei: null,
    senderRemainingBudgetPros: null,
    maxGasPriceWei: null,
    previewReserveWei: null,
    previewAvailableWei: null,
    previewRemainingAfterReserveWei: null,
    paused: null,
    ...overrides,
  });

  const guarantees: PreflightGuarantees = Object.freeze({
    previewGuaranteesSponsorship: false as const,
    signed: false as const,
    broadcast: false as const,
    willPayInvoked: false as const,
    stateMayChangeAfterPreflight: true as const,
  });

  /** Build a terminal result. Single exit point keeps the shape uniform. */
  const finish = (params: {
    outcome: PreflightOutcome;
    reasonCode: PreflightReasonCode;
    reason: string;
    sponsor: PreflightSponsorSummary;
    transaction: PreflightTransactionSummary;
    snapshot: SnapshotMetadata;
    shortCircuitedBeforeRpc: boolean;
  }): PreflightResult => ({
    outcome: params.outcome,
    reasonCode: params.reasonCode,
    reason: params.reason,
    stages,
    snapshot: params.snapshot,
    sponsor: params.sponsor,
    transaction: params.transaction,
    diagnostics,
    guarantees,
    shortCircuitedBeforeRpc: params.shortCircuitedBeforeRpc,
  });

  // Stage 1: input validation

  const normalized = normalizeInput(request);

  if (!normalized.ok) {
    stages.push({
      stage: 'INPUT',
      status: 'FAIL',
      detail: normalized.errors.join('; '),
    });
    for (const message of normalized.errors) {
      diagnostics.push({ stage: 'INPUT', code: 'INPUT_INVALID', message });
    }

    // Nothing downstream can run: no addresses to read, no tuple to encode.
    // The transaction summary is best-effort and explicitly not trusted.
    return finish({
      outcome: 'DECLINED',
      reasonCode: 'INPUT_INVALID',
      reason: `Transaction request is malformed: ${normalized.errors.join('; ')}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? '0x') as Address),
      transaction: {
        chainId: request.chainId,
        nonce: Number(request.nonce),
        sender: request.sender,
        payer: request.payer ?? request.sender,
        to: request.to,
        valueWei: request.value ?? 0n,
        gasLimit: request.gasLimit,
        maxFeePerGasWei: request.maxFeePerGas,
        effectivePriorityFeePerGasWei: request.maxPriorityFeePerGas ?? 0n,
        dataLength: typeof request.data === 'string' ? request.data.length : 0,
        selector: null,
      },
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  const input = normalized.value;

  const transaction: PreflightTransactionSummary = {
    chainId: input.chainId,
    nonce: input.nonce,
    sender: input.sender,
    payer: input.payer,
    to: input.to,
    valueWei: input.value,
    gasLimit: input.gasLimit,
    maxFeePerGasWei: input.maxFeePerGas,
    effectivePriorityFeePerGasWei: input.effectivePriorityFeePerGas,
    dataLength: input.data.length,
    selector: input.selector,
  };

  stages.push({ stage: 'INPUT', status: 'PASS', detail: 'Request structure is valid' });

  // Stage 2+3: Policy Engine and Guard (existing implementation)

  const guardTx: Partial<SponsoredTransaction> = {
    type: 0x53,
    chainId: input.chainId,
    nonce: input.nonce,
    gasPrice: input.maxFeePerGas,
    gasLimit: input.gasLimit,
    to: input.to,
    value: input.value,
    data: input.data,
    payer: input.payer,
  };

  const guardReport = runPreflightValidation(guardTx, request.policy, {
    chainId: expectedChainId,
  });

  if (!guardReport.protocolValidation.passed) {
    stages.push({
      stage: 'PROTOCOL',
      status: 'FAIL',
      detail: guardReport.protocolValidation.errors.map((e) => `${e.code}: ${e.message}`).join('; '),
    });
    for (const error of guardReport.protocolValidation.errors) {
      diagnostics.push({
        stage: 'PROTOCOL',
        code: error.code,
        message: error.message,
      });
    }

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'GUARD_REJECTED',
      reason: `Guard protocol validation rejected the transaction: ${guardReport.explanation}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({ stage: 'PROTOCOL', status: 'PASS', detail: 'Protocol validation passed' });

  const policyValidation = guardReport.policyValidation;

  if (policyValidation) {
    /*
     * A mandatory rule that could not be evaluated is not a rejection and not
     * an approval: it is INCONCLUSIVE. A sender-allowlist rule gets
     * `SENDER_UNVERIFIABLE` (the actionable case); otherwise
     * `POLICY_INDETERMINATE`.
     */
    if (policyValidation.mandatoryIndeterminate.length > 0) {
      const ids = policyValidation.mandatoryIndeterminate.map((r) => r.ruleId).join(', ');
      const senderRuleBlocked = policyValidation.mandatoryIndeterminate.some(
        (r) => r.ruleType === 'SENDER_ALLOWLIST',
      );
      const reasonCode: PreflightReasonCode = senderRuleBlocked
        ? 'SENDER_UNVERIFIABLE'
        : 'POLICY_INDETERMINATE';

      stages.push({
        stage: 'POLICY',
        status: 'FAIL',
        detail:
          `Mandatory rule(s) could not be evaluated: ${ids}. ` +
          'An unevaluated mandatory rule is never treated as an approval.',
      });
      for (const rule of policyValidation.mandatoryIndeterminate) {
        diagnostics.push({
          stage: 'POLICY',
          code: reasonCode,
          message: rule.message,
        });
      }

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode,
        reason: senderRuleBlocked
          ? 'The transaction sender could not be verified, so a mandatory sender allowlist ' +
            'rule could not be evaluated. The sender is not a transaction field: it is ' +
            'recovered from the sender signature, which preflight does not perform. A ' +
            'caller-supplied address is not accepted as proof of identity. This is not a ' +
            'policy refusal — it is an inability to evaluate.'
          : `Policy could not be conclusively evaluated: ${policyValidation.explanation}`,
        sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
        transaction,
        snapshot: emptySnapshot(),
        shortCircuitedBeforeRpc: true,
      });
    }

    if (!policyValidation.passed && policyValidation.blockingViolations.length > 0) {
      stages.push({
        stage: 'POLICY',
        status: 'FAIL',
        detail: policyValidation.blockingViolations.map((v) => v.message).join('; '),
      });
      for (const violation of policyValidation.blockingViolations) {
        diagnostics.push({
          stage: 'POLICY',
          code: `POLICY_${violation.ruleType}`,
          message: violation.message,
        });
      }

      return finish({
        outcome: 'DECLINED',
        reasonCode: 'POLICY_REJECTED',
        reason: `Local policy rejected the transaction: ${policyValidation.explanation}`,
        sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
        transaction,
        snapshot: emptySnapshot(),
        shortCircuitedBeforeRpc: true,
      });
    }

    const advisory = policyValidation.advisoryViolations;
    stages.push({
      stage: 'POLICY',
      status: 'PASS',
      detail:
        advisory.length > 0
          ? `No blocking violations; ${advisory.length} advisory warning(s)`
          : 'All policy rules satisfied',
    });
    for (const violation of advisory) {
      diagnostics.push({
        stage: 'POLICY',
        code: `ADVISORY_${violation.ruleType}`,
        message: violation.message,
      });
    }

    /*
     * Non-mandatory indeterminacy is reported as a diagnostic only and does
     * not change the outcome; only mandatory rules block.
     */
    for (const rule of policyValidation.indeterminate) {
      if (rule.indeterminate && !policyValidation.mandatoryIndeterminate.includes(rule)) {
        diagnostics.push({
          stage: 'POLICY',
          code: 'ADVISORY_INDETERMINATE',
          message:
            `${rule.message} (non-mandatory: reported only, does not block)`,
        });
      }
    }
  } else {
    stages.push({
      stage: 'POLICY',
      status: 'SKIPPED',
      detail: 'No PolicySet supplied; Policy Engine not evaluated',
    });
  }

  if (guardReport.recommendation === 'REJECTED') {
    // Defensive: protocol+blocking-policy paths above already returned. If a
    // future Guard change adds a rejection reason, it must not be swallowed.
    stages.push({ stage: 'GUARD', status: 'FAIL', detail: guardReport.explanation });
    diagnostics.push({ stage: 'GUARD', code: 'GUARD_REJECTED', message: guardReport.explanation });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'GUARD_REJECTED',
      reason: `Guard rejected the transaction: ${guardReport.explanation}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({
    stage: 'GUARD',
    status: 'PASS',
    detail: guardReport.recommendation === 'RISKY' ? 'Passed with advisory warnings' : 'Passed',
  });

  // Stage 4: sponsor role / configuration

  let sponsorAddress: Address;
  let roleVerified = false;

  try {
    if (request.sponsor !== undefined) {
      const definition = assertSponsorRole(request.sponsorRole, request.sponsor);
      sponsorAddress = definition.address as Address;
      roleVerified = true;
    } else if (request.sponsorRole === 'challenge') {
      sponsorAddress = resolveSponsorAddress() as Address;
      roleVerified = true;
    } else {
      // No address supplied and not the challenge role: RAKSA will not guess.
      const definition = assertSponsorRole(request.sponsorRole, request.sponsor ?? '');
      sponsorAddress = definition.address as Address;
      roleVerified = true;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Sponsor role could not be resolved';
    stages.push({ stage: 'SPONSOR_ROLE', status: 'FAIL', detail: message });
    diagnostics.push({ stage: 'SPONSOR_ROLE', code: 'SPONSOR_ROLE_INVALID', message });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_ROLE_INVALID',
      reason: `Sponsor role/configuration is invalid: ${message}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? '0x') as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({
    stage: 'SPONSOR_ROLE',
    status: 'PASS',
    detail: `Role "${request.sponsorRole}" verified against ${sponsorAddress}`,
  });

  const sponsorSummary = baseSponsor(request.sponsorRole, sponsorAddress, { roleVerified });

  /*
   * Only ChallengeSponsor has a verified read-only surface in this codebase.
   * FaucetSponsor and TargetedSponsor use different ABIs and quota models, so
   * they are not routed through ChallengeSponsor state; doing so would be
   * sponsor substitution.
   */
  if (request.sponsorRole !== 'challenge') {
    const message =
      `Role "${request.sponsorRole}" has no verified read-only preview path in RAKSA R8. ` +
      'Only ChallengeSponsor state is readable, and it will not be used as a substitute.';
    stages.push({ stage: 'SPONSOR_STATE', status: 'SKIPPED', detail: message });
    stages.push({ stage: 'SPONSOR_PREVIEW', status: 'SKIPPED', detail: message });
    diagnostics.push({ stage: 'SPONSOR_PREVIEW', code: 'INCONCLUSIVE', message });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: 'INCONCLUSIVE',
      reason: message,
      sponsor: sponsorSummary,
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  // Stage 5: pin a block, read chain ID, read sponsor state

  const recording = recordingRpc(context.rpc, reads, 'SPONSOR_STATE');

  let block: BlockContext | null = request.block ?? null;

  if (block === null) {
    try {
      const numberHex = await context.rpc.getBlockNumber();
      const header = await context.rpc.getBlockByNumber(numberHex);
      if (header === null) {
        throw new ReadOnlyRpcError('RPC_ERROR', `Block ${numberHex} was not found`);
      }
      block = {
        tag: numberHex,
        number: parseQuantity(header.number, 'block.number'),
        hash: header.hash,
        timestamp: parseQuantity(header.timestamp, 'block.timestamp'),
      };
    } catch (error) {
      const isMetadataFailure = isReadOnlyRpcError(error) && error.kind === 'MALFORMED';
      const code: PreflightReasonCode = isMetadataFailure
        ? 'MISSING_BLOCK_METADATA'
        : reasonCodeForTransportError(error);

      const message = error instanceof Error ? error.message : 'Block could not be pinned';
      stages.push({ stage: 'SPONSOR_STATE', status: 'FAIL', detail: message });
      diagnostics.push({
        stage: 'SPONSOR_STATE',
        code,
        message,
        rpcCode: isReadOnlyRpcError(error) ? error.code : null,
        rpcData: isReadOnlyRpcError(error) ? error.data : null,
      });

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: code,
        reason:
          `Could not establish a block to read sponsor state at: ${message}. ` +
          'No decision can be attributed to a block that was never pinned.',
        sponsor: sponsorSummary,
        transaction,
        snapshot: emptySnapshot({ missingBlockMetadata: isMetadataFailure }),
        shortCircuitedBeforeRpc: false,
      });
    }
  }

  // Chain ID: prefer what the node reports, and say which was used.
  let chainId: bigint | null = null;
  let chainIdSource: 'node' | 'config' | 'unavailable' = 'unavailable';
  if (typeof context.rpc.getChainId === 'function') {
    try {
      chainId = parseQuantity(await context.rpc.getChainId(), 'chainId');
      chainIdSource = 'node';
    } catch {
      // A chain ID is descriptive metadata, not a decision input. Falling back
      // to configuration is recorded, not hidden.
      chainId = BigInt(expectedChainId);
      chainIdSource = 'config';
      notes.push('eth_chainId could not be read; chain ID is the configured value, not observed.');
    }
  } else {
    chainId = BigInt(expectedChainId);
    chainIdSource = 'config';
    notes.push('RPC surface does not expose eth_chainId; chain ID is the configured value.');
  }

  const stateStage = recording;

  let snapshotState;
  try {
    snapshotState = await readChallengeSponsorSnapshot({
      rpc: stateStage,
      sponsor: sponsorAddress,
      accounts: [],
      chainId: chainId,
      block,
    });
  } catch (error) {
    const code = reasonCodeForTransportError(error);
    const message = error instanceof Error ? error.message : 'Sponsor state read failed';
    stages.push({ stage: 'SPONSOR_STATE', status: 'FAIL', detail: message });
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code,
      message,
      rpcCode: isReadOnlyRpcError(error) ? error.code : null,
      rpcData: isReadOnlyRpcError(error) ? error.data : null,
    });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: code,
      reason: `ChallengeSponsor state could not be read: ${message}`,
      sponsor: sponsorSummary,
      transaction,
      snapshot: emptySnapshot({
        chainId,
        chainIdSource,
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimestamp: block.timestamp,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  // Per-read budget for the sender, at the SAME block.
  const readCtx = { sponsor: sponsorAddress, block, chainId: chainId ?? BigInt(expectedChainId) };
  const grantedRead = await readGranted(recording, readCtx, input.sender);
  const remainingRead = await readRemainingBudget(recording, readCtx, input.sender);

  const paused = snapshotState.paused.status === 'OK' ? snapshotState.paused.value : null;
  const maxGasPriceWei =
    snapshotState.vault.status === 'OK' ? snapshotState.vault.value.maxGasPriceWei : null;

  const withState: PreflightSponsorSummary = {
    ...sponsorSummary,
    paused,
    maxGasPriceWei,
    senderGranted: grantedRead.status === 'OK' ? grantedRead.value : null,
    senderRemainingBudgetWei: remainingRead.status === 'OK' ? remainingRead.value : null,
    senderRemainingBudgetPros:
      remainingRead.status === 'OK' ? formatPros(remainingRead.value) : null,
  };

  /*
   * A failed state read is not a decision. The sponsor-wide config must be
   * readable for the preview to be interpretable at all: without `paused`,
   * `allowedTarget` and `allowedSelector` a decline cannot be attributed to a
   * known sponsor configuration.
   *
   * `granted`/`remainingBudgetWei` are reported but NOT required: the
   * authoritative answer for this specific call is `checkPayment`, which reads
   * them itself. A missing budget read downgrades the diagnostic, not the
   * decision.
   */
  const configReads: readonly { name: string; read: QuotaRead<unknown> }[] = [
    { name: 'paused', read: snapshotState.paused },
    { name: 'allowedTarget', read: snapshotState.allowedTarget },
    { name: 'allowedSelector', read: snapshotState.allowedSelector },
    { name: 'maxGasLimitPerTx', read: snapshotState.maxGasLimitPerTx },
    { name: 'vaultStatus', read: snapshotState.vault },
  ];

  const failedConfig = configReads.find((entry) => entry.read.status !== 'OK');

  if (failedConfig && failedConfig.read.status !== 'OK') {
    const failure = failedConfig.read;
    const code = reasonCodeForQuotaFailure(failure.kind);

    stages.push({
      stage: 'SPONSOR_STATE',
      status: 'FAIL',
      detail: `${failedConfig.name} could not be read (${failure.kind}): ${failure.message}`,
    });
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code,
      message: `${failedConfig.name}: ${failure.message}`,
      rpcCode: failure.code,
      rpcData: failure.data,
    });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: code,
      reason:
        `ChallengeSponsor configuration could not be read (${failedConfig.name}: ${failure.kind}). ` +
        'Without it, a preview answer could not be attributed to a known sponsor configuration.',
      sponsor: withState,
      transaction,
      snapshot: buildSnapshot({
        reads,
        block,
        chainId,
        chainIdSource,
        atomic: false,
        consistency: 'NOT_GUARANTEED',
        missingBlockMetadata: false,
        notes,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  stages.push({
    stage: 'SPONSOR_STATE',
    status: 'PASS',
    detail:
      `paused=${String(paused)} allowedTarget=${String(snapshotState.allowedTarget.status === 'OK' ? snapshotState.allowedTarget.value : null)} ` +
      `allowedSelector=${String(snapshotState.allowedSelector.status === 'OK' ? snapshotState.allowedSelector.value : null)} ` +
      `maxGasLimitPerTx=${String(snapshotState.maxGasLimitPerTx.status === 'OK' ? snapshotState.maxGasLimitPerTx.value : null)}`,
  });

  if (grantedRead.status !== 'OK') {
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code: reasonCodeForQuotaFailure(grantedRead.kind),
      message: `granted(sender) could not be read: ${grantedRead.message}`,
      rpcCode: grantedRead.code,
      rpcData: grantedRead.data,
    });
  }
  if (remainingRead.status !== 'OK') {
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code: reasonCodeForQuotaFailure(remainingRead.kind),
      message: `remainingBudgetWei(sender) could not be read: ${remainingRead.message}`,
      rpcCode: remainingRead.code,
      rpcData: remainingRead.data,
    });
  }

  // Gas-price cap: a definitive pre-inclusion rejection

  const capVerdict = inspectGasPriceCap({
    vault: snapshotState.vault as QuotaRead<VaultStatus>,
    proposedMaxFeePerGasWei: input.maxFeePerGas,
    block,
  });

  if (capVerdict.status === 'EXCEEDS_CAP') {
    stages.push({ stage: 'SPONSOR_PREVIEW', status: 'SKIPPED', detail: capVerdict.explanation });
    diagnostics.push({
      stage: 'SPONSOR_PREVIEW',
      code: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      message: capVerdict.explanation,
    });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      reason:
        `Proposed maxFeePerGas exceeds the sponsor vault's on-chain cap by ` +
        `${capVerdict.overByWei.toString()} wei. The node would reject the transaction before ` +
        'inclusion. This is a pre-inclusion rejection, NOT a sponsor policy decline.',
      sponsor: withState,
      transaction,
      snapshot: buildSnapshot({
        reads,
        block,
        chainId,
        chainIdSource,
        atomic: sharedSnapshot,
        consistency: sharedSnapshot ? 'SINGLE_BLOCK' : 'NOT_GUARANTEED',
        missingBlockMetadata: false,
        notes,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  // Stage 6: the read-only checkPayment preview

  const previewRpc = sharedSnapshot ? recording : recordingRpc(context.rpc, reads, 'SPONSOR_PREVIEW');

  const preview = await previewWillPay({
    rpc: previewRpc,
    sponsor: sponsorAddress,
    sender: input.sender,
    nonce: BigInt(input.nonce),
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    to: input.to,
    value: input.value,
    data: input.data,
    chainId: chainId ?? BigInt(expectedChainId),
    // With a shared snapshot the preview is pinned to the same block as the
    // state read; otherwise it pins its own block independently.
    ...(sharedSnapshot ? { block } : {}),
  });

  const outcome: SponsorProbeOutcome = preview.outcome;

  // Normalize the sponsor answer

  const finalSnapshot = buildSnapshot({
    reads,
    block,
    chainId,
    chainIdSource,
    // Atomicity is COMPUTED, never assumed.
    atomic: sharedSnapshot && preview.block !== null && preview.block.number === block.number,
    consistency: 'SINGLE_BLOCK',
    missingBlockMetadata: false,
    notes,
    previewBlock: preview.block,
  });

  const sponsorWithPreview: PreflightSponsorSummary = {
    ...withState,
    previewReserveWei: isSponsorEvidence(outcome) ? outcome.reserveWei : null,
    previewAvailableWei: isSponsorEvidence(outcome) ? outcome.availableWei : null,
    previewRemainingAfterReserveWei: isSponsorEvidence(outcome)
      ? outcome.remainingWeiAfterReserveWei
      : null,
  };

  if (isSponsorEvidence(outcome)) {
    if (outcome.decision === 'UNKNOWN_DECISION') {
      // The contract answered, but with an index this SDK does not know. That is
      // evidence of an answer and NOT evidence of a decline.
      stages.push({
        stage: 'SPONSOR_PREVIEW',
        status: 'FAIL',
        detail: `checkPayment returned unrecognised decision index ${String(outcome.decisionIndex)}`,
      });
      diagnostics.push({
        stage: 'SPONSOR_PREVIEW',
        code: 'DECODE_ERROR',
        message:
          `checkPayment returned decision index ${String(outcome.decisionIndex)}, which is not in ` +
          `the known ChallengeSponsor enum (0..${9}). It is not interpreted as a decline.`,
      });

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: 'DECODE_ERROR',
        reason:
          `The sponsor answered with an unrecognised decision index ` +
          `${String(outcome.decisionIndex)}. The answer cannot be mapped to a known policy outcome.`,
        sponsor: sponsorWithPreview,
        transaction,
        snapshot: finalSnapshot,
        shortCircuitedBeforeRpc: false,
      });
    }

    if (outcome.outcome === 'APPROVED') {
      stages.push({
        stage: 'SPONSOR_PREVIEW',
        status: 'PASS',
        detail:
          `checkPayment returned Approved; reserve ${outcome.reserveWei?.toString() ?? 'null'} wei, ` +
          `available ${outcome.availableWei?.toString() ?? 'null'} wei`,
      });

      /*
       * The sponsor preview returned Approved, but this pipeline has not
       * verified the sender signature, estimated gas, or simulated the target
       * call. Report INCONCLUSIVE/`SPONSOR_READY_UNVERIFIED` rather than a
       * false approval; only `runUnifiedPreflight` can reach APPROVED.
       */
      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: 'SPONSOR_READY_UNVERIFIED',
        reason:
          `ChallengeSponsor's own preview returned Approved at block ${block.number.toString()}, ` +
          'so the sponsor is willing to pay for this call from the supplied address. This is NOT ' +
          'an approval of the transaction: the sender was supplied by the caller and no signature ' +
          'was verified, gas was not estimated, and the target call was not simulated. Use ' +
          'runUnifiedPreflight for a decision that covers those checks.',
        sponsor: sponsorWithPreview,
        transaction,
        snapshot: finalSnapshot,
        shortCircuitedBeforeRpc: false,
      });
    }

    // A known decline index is a real policy decision.
    stages.push({
      stage: 'SPONSOR_PREVIEW',
      status: 'FAIL',
      detail: `checkPayment returned ${outcome.reason ?? 'a decline'} (index ${String(outcome.decisionIndex)})`,
    });
    diagnostics.push({
      stage: 'SPONSOR_PREVIEW',
      code: 'SPONSOR_DECLINED',
      message: `ChallengeSponsor declined with reason ${outcome.reason ?? 'unknown'} (index ${String(outcome.decisionIndex)})`,
    });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_DECLINED',
      reason:
        `ChallengeSponsor's own preview declined this call: ${outcome.reason ?? 'unknown reason'} ` +
        `(decision index ${String(outcome.decisionIndex)}) at block ${block.number.toString()}.`,
      sponsor: sponsorWithPreview,
      transaction,
      snapshot: finalSnapshot,
      shortCircuitedBeforeRpc: false,
    });
  }

  // No decision: transport or contract-level failure

  const code = reasonCodeForPreviewFailure(preview.failureKind);
  const message = 'message' in outcome ? outcome.message : 'Preview produced no decision';

  stages.push({
    stage: 'SPONSOR_PREVIEW',
    status: 'FAIL',
    detail: `${preview.failureKind ?? outcome.outcome}: ${message}`,
  });
  diagnostics.push({
    stage: 'SPONSOR_PREVIEW',
    code,
    message,
    rpcCode: 'code' in outcome ? outcome.code : null,
    rpcData: null,
  });

  return finish({
    outcome: 'INCONCLUSIVE',
    reasonCode: code,
    reason:
      `No reliable sponsor decision could be established (${preview.failureKind ?? outcome.outcome}). ` +
      'This is an infrastructure or decoding condition, not a sponsor refusal.',
    sponsor: sponsorWithPreview,
    transaction,
    snapshot: finalSnapshot,
    shortCircuitedBeforeRpc: false,
  });
}
