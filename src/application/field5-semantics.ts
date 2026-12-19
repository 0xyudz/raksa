/**
 * RAKSA Field 5 semantics.
 *
 * `PaymentContext` field 5 is `maxPriorityFeePerGas` in RAKSA's frozen
 * protocol module and `effectivePriorityFeePerGas` in the official
 * `ISponsor` interface. Both are `uint256` at the same position, so the
 * selector and calldata are identical. The difference is interpretation only:
 * for an EOA sender the signed cap is passed through as the effective priority
 * fee. Do not change the wire encoding.
 */

/** The name RAKSA's frozen protocol type uses for field 5. */
export const FIELD5_RAKSA_NAME = 'maxPriorityFeePerGas' as const;

/** The name the official `ISponsor.PaymentContext` uses for field 5. */
export const FIELD5_OFFICIAL_NAME = 'effectivePriorityFeePerGas' as const;

/**
 * How field 5 was obtained.
 *
 * `signed-cap` is the only supported mode and the mode the official kit uses.
 * `node-reported` is reserved for a future node-supplied value.
 */
export type Field5Source = 'signed-cap' | 'node-reported';

/**
 * Map a signed `maxPriorityFeePerGas` into the context's
 * `effectivePriorityFeePerGas`.
 *
 * This is the exact pass-through mapping the official kit performs: for an EOA
 * sender the effective priority fee equals the signed cap.
 */
export function effectivePriorityFeeFromSignedCap(maxPriorityFeePerGas: bigint): bigint {
  if (maxPriorityFeePerGas < 0n) {
    throw new RangeError('maxPriorityFeePerGas must be non-negative');
  }
  return maxPriorityFeePerGas;
}

/**
 * Describe the semantics of field 5 for a given source, for reports and logs.
 *
 * Secret-free and pure.
 */
export function describeField5Semantics(source: Field5Source = 'signed-cap'): {
  readonly raksaName: typeof FIELD5_RAKSA_NAME;
  readonly officialName: typeof FIELD5_OFFICIAL_NAME;
  readonly source: Field5Source;
  readonly wirePosition: 5;
  readonly abiType: 'uint256';
  readonly encodingAffected: false;
  readonly explanation: string;
} {
  return {
    raksaName: FIELD5_RAKSA_NAME,
    officialName: FIELD5_OFFICIAL_NAME,
    source,
    wirePosition: 5,
    abiType: 'uint256',
    encodingAffected: false,
    explanation:
      'Same ABI slot and type, therefore the same selector and identical calldata. ' +
      'RAKSA names the position for the signed transaction field it is sourced from; ' +
      'the official interface names it for what the node hands the sponsor. ' +
      'For an EOA sender the signed cap IS the effective priority fee, which is why ' +
      'the official kit passes maxPriorityFeePerGas straight through. Do not change ' +
      'the wire encoding: the divergence is naming and interpretation only.',
  };
}

/** The FaucetSponsor per-transaction cost bound: 0.01 PROS in wei. */
export const FAUCET_COST_CEILING_WEI = 10_000_000_000_000_000n;

/**
 * Evaluate the FaucetSponsor product rule against a prospective call.
 *
 *     gasLimit * min(field5, maxFeePerGas) <= 0.01 PROS
 *
 * `field5` is passed under its official name so the caller cannot silently feed
 * in a differently-interpreted value. The `min()` is retained because it is
 * what the observed boundary fits: it is a cost bound, not a clamp.
 */
export function evaluateFaucetCostRule(params: {
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
}): {
  readonly withinCeiling: boolean;
  readonly costWei: bigint;
  readonly ceilingWei: bigint;
} {
  const { gasLimit, maxFeePerGas, effectivePriorityFeePerGas } = params;

  if (gasLimit < 0n || maxFeePerGas < 0n || effectivePriorityFeePerGas < 0n) {
    throw new RangeError('gasLimit and fee fields must be non-negative');
  }

  const unitPrice =
    effectivePriorityFeePerGas < maxFeePerGas
      ? effectivePriorityFeePerGas
      : maxFeePerGas;

  const costWei = gasLimit * unitPrice;

  return {
    withinCeiling: costWei <= FAUCET_COST_CEILING_WEI,
    costWei,
    ceilingWei: FAUCET_COST_CEILING_WEI,
  };
}

/**
 * Compute the upfront reserve ChallengeSponsor deducts inside `willPay`.
 *
 * This is `gasLimit * maxFeePerGas` — ChallengeSponsor ignores the priority
 * fee for reservation purposes. It is distinct from the Faucet product rule;
 * conflating the two produces wrong predictions.
 */
export function computeChallengeReserveWei(params: {
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
}): bigint {
  const { gasLimit, maxFeePerGas } = params;
  if (gasLimit < 0n || maxFeePerGas < 0n) {
    throw new RangeError('gasLimit and maxFeePerGas must be non-negative');
  }
  return gasLimit * maxFeePerGas;
}

/**
 * How many whole sponsored calls a budget covers at a given reserve.
 *
 * Returns `0n` when the reserve is zero, rather than dividing by zero. This is a
 * convenience for preflight reporting, matching the kit's
 * `revertCallsAffordable` figure.
 */
export function affordableCallCount(params: {
  readonly budgetWei: bigint;
  readonly reservePerCallWei: bigint;
}): bigint {
  const { budgetWei, reservePerCallWei } = params;
  if (reservePerCallWei <= 0n) return 0n;
  if (budgetWei <= 0n) return 0n;
  return budgetWei / reservePerCallWei;
}
