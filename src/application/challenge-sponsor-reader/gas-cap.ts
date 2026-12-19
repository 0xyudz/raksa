/**
 * Sponsor vault gas-price cap interpretation.
 */

import type { BlockContext } from '../read-only-rpc.js';
import type { QuotaRead, QuotaReadFailureKind, VaultStatus } from './contracts.js';

/** Outcome of comparing a proposed fee against the sponsor's cap. */
export type GasPriceCapVerdict =
  | {
      /** The cap was read and the proposal is within it. */
      readonly status: 'WITHIN_CAP';
      readonly maxGasPriceWei: bigint;
      readonly proposedMaxFeePerGasWei: bigint;
      readonly headroomWei: bigint;
      readonly block: BlockContext;
      readonly explanation: string;
    }
  | {
      /** The cap was read and the proposal exceeds it. */
      readonly status: 'EXCEEDS_CAP';
      readonly maxGasPriceWei: bigint;
      readonly proposedMaxFeePerGasWei: bigint;
      readonly overByWei: bigint;
      readonly block: BlockContext;
      readonly explanation: string;
    }
  | {
      /**
       * The cap could not be read. Reported as `NOT_AVAILABLE` and never
       * substituted with the network gas price. An unknown cap is not a
       * passing cap.
       */
      readonly status: 'NOT_AVAILABLE';
      readonly reason: QuotaReadFailureKind;
      readonly message: string;
      readonly block: BlockContext | null;
    };

/**
 * Compare a proposed `maxFeePerGas` against the sponsor's on-chain cap.
 *
 * The comparison is exact integer arithmetic on `bigint`. Note that this is a
 * sponsor-vault limit, distinct from both the network base fee and the
 * `maxGasLimitPerTx` gas ceiling.
 */
export function inspectGasPriceCap(params: {
  readonly vault: QuotaRead<VaultStatus>;
  readonly proposedMaxFeePerGasWei: bigint;
  readonly block: BlockContext | null;
}): GasPriceCapVerdict {
  const { vault, proposedMaxFeePerGasWei, block } = params;

  if (vault.status !== 'OK') {
    return {
      status: 'NOT_AVAILABLE',
      reason: vault.kind,
      message: vault.message,
      block,
    };
  }

  const cap = vault.value.maxGasPriceWei;

  if (proposedMaxFeePerGasWei > cap) {
    return {
      status: 'EXCEEDS_CAP',
      maxGasPriceWei: cap,
      proposedMaxFeePerGasWei,
      overByWei: proposedMaxFeePerGasWei - cap,
      block: vault.block,
      explanation:
        `Proposed maxFeePerGas ${proposedMaxFeePerGasWei.toString()} wei exceeds the sponsor's ` +
        `on-chain cap ${cap.toString()} wei (vaultStatus.maxGasPriceWei) by ` +
        `${(proposedMaxFeePerGasWei - cap).toString()} wei. The node would reject the ` +
        'transaction before inclusion; this is not a sponsor policy decline.',
    };
  }

  return {
    status: 'WITHIN_CAP',
    maxGasPriceWei: cap,
    proposedMaxFeePerGasWei,
    headroomWei: cap - proposedMaxFeePerGasWei,
    block: vault.block,
    explanation:
      `Proposed maxFeePerGas ${proposedMaxFeePerGasWei.toString()} wei is within the sponsor's ` +
      `on-chain cap ${cap.toString()} wei (vaultStatus.maxGasPriceWei), ` +
      `headroom ${(cap - proposedMaxFeePerGasWei).toString()} wei.`,
  };
}
