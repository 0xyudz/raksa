/**
 * RAKSA Field 5 Semantics (R7.8)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DIVERGENCE
 * ─────────────────────────────────────────────────────────────────────────────
 * `PaymentContext` field 5 has two names for the same ABI slot:
 *
 *   RAKSA frozen `protocol.ts`  : maxPriorityFeePerGas
 *   Official `ISponsor.sol`     : effectivePriorityFeePerGas
 *
 * Both are `uint256` at the same position, so:
 *   - the function selector is IDENTICAL (`0x1e0cf379`)
 *   - the ABI calldata is BYTE-IDENTICAL
 *
 * The R7.8 audit proved this empirically: RAKSA and the official kit produced
 * the same 580-byte payload for the same inputs.
 *
 * So this is NOT a wire-format bug and MUST NOT be "fixed" by changing the
 * encoding. It is a naming/semantics question, and it matters in exactly one
 * place: how the value is *interpreted* when deriving sponsor product rules.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT EACH NAME MEANS
 * ─────────────────────────────────────────────────────────────────────────────
 * `maxPriorityFeePerGas` is a SIGNED TRANSACTION FIELD (envelope field 2): the
 * cap the sender is willing to pay as a tip.
 *
 * `effectivePriorityFeePerGas` is a NODE-DERIVED value handed to the sponsor:
 * the priority fee actually in effect for this transaction after the node
 * applies its fee logic. It is an *effective* quantity, not a *maximum*.
 *
 * The official kit bridges them explicitly:
 *
 *     effectivePriorityFeePerGas: tx.maxPriorityFeePerGas
 *
 * i.e. the kit passes the signed cap through as the effective value. That is
 * correct for an EOA sender on Atlantic, where the effective priority fee equals
 * the signed cap (the audit observed 41 real transactions all using
 * maxPriorityFeePerGas = 0, and preflight used 0 too).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT MATTERS FOR FAUCETSPONSOR
 * ─────────────────────────────────────────────────────────────────────────────
 * The FaucetSponsor product rule derived in earlier phases is:
 *
 *     gasLimit * min(field5, maxFeePerGas) <= 10^16 wei   (0.01 PROS)
 *
 * The `min()` is only meaningful if field5 is a *cap that could exceed*
 * maxFeePerGas. If field5 is instead an *effective* (already-clamped) value, the
 * `min()` is redundant-but-harmless for EOA senders — the node never reports an
 * effective priority fee above the signed max fee. The rule still holds, but its
 * *justification* changes: it is a cost bound, not a clamp.
 *
 * Consequence: the numeric boundary is unchanged and the 41-transaction
 * empirical fit is unaffected. What changes is the explanation, and the fact
 * that the value must be sourced from the signed transaction field rather than
 * treated as an independently-chosen tip.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SCOPE
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure functions, no I/O, no frozen-file changes. The frozen `protocol.ts` type
 * is left exactly as it is; this module is the authoritative interpretation
 * layer and documents the mapping in one place.
 */

/* ────────────────────────────────────────────────────────────────────
 * Vocabulary
 * ──────────────────────────────────────────────────────────────────── */

/** The name RAKSA's frozen protocol type uses for field 5. */
export const FIELD5_RAKSA_NAME = 'maxPriorityFeePerGas' as const;

/** The name the official `ISponsor.PaymentContext` uses for field 5. */
export const FIELD5_OFFICIAL_NAME = 'effectivePriorityFeePerGas' as const;

/**
 * How field 5 was obtained.
 *
 * `signed-cap` is the only mode RAKSA currently supports, and it is the mode the
 * official kit uses. `node-reported` is reserved for a future node-supplied
 * value and is deliberately not implemented.
 */
export type Field5Source = 'signed-cap' | 'node-reported';

/* ────────────────────────────────────────────────────────────────────
 * Mapping
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Map a signed `maxPriorityFeePerGas` into the context's
 * `effectivePriorityFeePerGas`.
 *
 * This is the exact mapping the official kit performs. It is a pass-through by
 * design: for an EOA sender the effective priority fee equals the signed cap.
 *
 * The function exists so the mapping is explicit and testable rather than an
 * anonymous field copy buried in an encoder.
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

/* ────────────────────────────────────────────────────────────────────
 * FaucetSponsor product rule
 * ──────────────────────────────────────────────────────────────────── */

/** The FaucetSponsor per-transaction cost bound: 0.01 PROS in wei. */
export const FAUCET_COST_CEILING_WEI = 10_000_000_000_000_000n;

/**
 * Evaluate the FaucetSponsor product rule against a prospective call.
 *
 * Rule (derived empirically in earlier phases, 41/41 transactions):
 *
 *     gasLimit * min(field5, maxFeePerGas) <= 0.01 PROS
 *
 * `field5` is passed under its OFFICIAL name so the caller cannot silently feed
 * in a differently-interpreted value. The `min()` is retained because it is what
 * the observed boundary fits; see the module header for why it is a cost bound
 * rather than a clamp.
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

/* ────────────────────────────────────────────────────────────────────
 * ChallengeSponsor reserve rule (deliberately DIFFERENT)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Compute the upfront reserve ChallengeSponsor deducts inside `willPay`.
 *
 * This is `gasLimit * maxFeePerGas` — NOT the Faucet product rule, and NOT
 * RAKSA's gas-ceiling rule. ChallengeSponsor ignores the priority fee entirely
 * for reservation purposes.
 *
 * Keeping this next to the Faucet rule is deliberate: the two sponsors compute
 * quota differently, and conflating them produces wrong predictions. The R7.8
 * audit confirmed this boundary empirically (Account A approved at 133 gwei,
 * declined at 134, for gasLimit 150000 and a 0.02 PROS budget).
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
