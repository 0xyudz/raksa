/**
 * Pharos-compliant gas policy: the single source of truth for gas figures and
 * their provenance.
 *
 * Provenance vocabulary:
 *   PHAROS_PROTOCOL          stated by official Pharos documentation
 *   OFFICIAL_KIT_DEFAULT     default documented by the official starter kit
 *   SPONSOR_CONSTRAINT       enforced by a sponsor contract, read live
 *   RAKSA_INTERNAL_POLICY    RAKSA operator choice, labelled as such
 *   NOT_SPECIFIED            no official value exists; nothing is invented
 *
 * Official sources:
 *   1. Pharos Gas Model — https://docs.pharos.xyz/getting-started/gas-model.md
 *      Opcode pricing is aligned with the Ethereum EVM table; the estimate
 *      sizing example is `estimatedGas.mul(12).div(10)`.
 *   2. Starter kit v0.20.0 —
 *      https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit
 *      Rule 2 defaults to `ceil(eth_estimateGas * 1.20)`.
 *   3. ChallengeSponsor.sol — `willPay` declines with `GasLimitTooHigh` above
 *      immutable `maxGasLimitPerTx` and reserves `gasLimit * maxFeePerGas`
 *      upfront. The deployed cap is read live, never assumed here.
 *   4. Step 2 guide —
 *      https://gist.github.com/code-tsao/92d422995552b995c03150009f3c9249
 *      An approved call reserves gasLimit × maxFeePerGas; a declined call is
 *      still included and the sender pays.
 *   5. Atlantic testnet — chain id 688689; no per-transaction ceiling.
 *
 * No official source specifies a per-transaction protocol gas ceiling; the
 * block gas limit is a block parameter and is not one.
 */

/** How a gas-policy figure is justified. Surfaced verbatim to the UI/API. */
export type GasPolicyProvenance =
  | 'PHAROS_PROTOCOL'
  | 'OFFICIAL_KIT_DEFAULT'
  | 'SPONSOR_CONSTRAINT'
  | 'RAKSA_INTERNAL_POLICY'
  | 'NOT_SPECIFIED';

/** One evidence-classified gas-policy fact. */
export interface GasPolicyEvidence {
  readonly parameter: string;
  readonly provenance: GasPolicyProvenance;
  readonly source: string;
  readonly detail: string;
}

/** The exact statement required when official documentation defines nothing. */
export const NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION =
  'NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION';

/* ════════════════════════════════════════════════════════════════════════
 * Native-transfer intrinsic gas
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Intrinsic gas of a plain native transfer, in gas.
 *
 * Derived from the official Pharos Gas Model statement that opcode pricing is
 * aligned with the Ethereum EVM table (21,000 gas). It is used to size native
 * transfer drafts, not presented as a Pharos-published transaction ceiling.
 */
export const NATIVE_TRANSFER_INTRINSIC_GAS = 21_000n;

/* ════════════════════════════════════════════════════════════════════════
 * Estimate safety margin
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Default safety margin applied to an `eth_estimateGas` result, in basis
 * points (2,000 bps = 20%).
 *
 * Documented by the starter kit (`ceil(eth_estimateGas * 1.20)`) and the
 * Pharos Gas Model example (`estimatedGas.mul(12).div(10)`). This is a sizing
 * rule only and never produces APPROVED.
 */
export const ESTIMATE_SAFETY_MARGIN_BPS = 2_000;

/**
 * Gas-limit bloat warning threshold, in basis points, as a multiple of the
 * documented sizing target (`ceil(eth_estimateGas * 1.20)`).
 *
 * `20_000` bps = 2× the documented sizing target, i.e. 2.4× the raw estimate.
 *
 * RAKSA internal warning policy, not a Pharos limit: no official source
 * specifies a maximum gas limit. It never rejects a transaction. Over-sizing
 * matters because the starter kit notes that a huge gasLimit burns extra user
 * quota inside `willPay`, and ChallengeSponsor reserves
 * `gasLimit * maxFeePerGas` upfront.
 */
export const GAS_LIMIT_BLOAT_THRESHOLD_BPS = 20_000;

/** The provenance label attached to the bloat threshold. Never a protocol fact. */
export const GAS_LIMIT_BLOAT_PROVENANCE = 'RAKSA_INTERNAL_POLICY' as const;

/** The same margin as an exact rational, for integer-safe arithmetic. */
export const ESTIMATE_SAFETY_MARGIN_NUMERATOR = 120n;
export const ESTIMATE_SAFETY_MARGIN_DENOMINATOR = 100n;

/** Apply the 20% estimate margin with ceiling integer division. */
export function applyEstimateSafetyMargin(estimate: bigint): bigint {
  if (estimate < 0n) {
    throw new Error('applyEstimateSafetyMargin requires a non-negative estimate');
  }
  const scaled = estimate * ESTIMATE_SAFETY_MARGIN_NUMERATOR;
  return (scaled + ESTIMATE_SAFETY_MARGIN_DENOMINATOR - 1n) / ESTIMATE_SAFETY_MARGIN_DENOMINATOR;
}

/** Apply an arbitrary basis-point margin with ceiling division. */
export function applyBasisPointMargin(estimate: bigint, basisPoints: number): bigint {
  if (estimate < 0n) {
    throw new Error('applyBasisPointMargin requires a non-negative estimate');
  }
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new Error('applyBasisPointMargin requires a non-negative integer margin');
  }
  if (basisPoints === 0) return estimate;
  const scaled = estimate * BigInt(10_000 + basisPoints);
  return (scaled + 9_999n) / 10_000n;
}

/* ════════════════════════════════════════════════════════════════════════
 * Transaction classes
 * ════════════════════════════════════════════════════════════════════════ */

/** The transaction classes RAKSA's gas policy distinguishes. */
export type TransactionClass = 'NATIVE_TRANSFER' | 'CONTRACT_INTERACTION' | 'UNKNOWN';

/**
 * Classify a transaction shape. Conservative: anything that is not provably a
 * plain native transfer is not treated as one.
 */
export function classifyTransaction(input: {
  readonly to: string | null;
  readonly dataByteLength: number;
  readonly valueWei: bigint;
}): TransactionClass {
  if (input.to !== null && input.dataByteLength === 0) return 'NATIVE_TRANSFER';
  if (input.to !== null && input.dataByteLength > 0) return 'CONTRACT_INTERACTION';
  return 'UNKNOWN';
}

/** The gas policy that applies to one transaction class. */
export interface ClassGasPolicy {
  readonly transactionClass: TransactionClass;
  /**
   * How the gas requirement is determined for this class:
   *  - `INTRINSIC`        the aligned-EVM intrinsic cost (native transfer);
   *  - `ESTIMATE`         `eth_estimateGas` at a pinned block;
   *  - `UNSUPPORTED`      no determination is attempted.
   */
  readonly determination: 'INTRINSIC' | 'ESTIMATE' | 'UNSUPPORTED';
  /** The exact basis-point margin applied to an estimate (0 when not applicable). */
  readonly safetyMarginBps: number;
  readonly safetyMarginProvenance: GasPolicyProvenance;
  /**
   * The maximum ceiling RAKSA applies for this class, or `null` when RAKSA
   * applies no invented ceiling. A sponsor ceiling, when one exists, is read
   * live from the sponsor contract and is reported separately — it is never
   * baked in here.
   */
  readonly ceilingGas: bigint | null;
  readonly ceilingProvenance: GasPolicyProvenance;
  /** What happens when the requirement cannot be determined. */
  readonly onUnknownRequirement: string;
}

/**
 * The class-aware gas policy.
 *
 * No class carries an invented RAKSA ceiling. A transaction can only be
 * rejected by an explicitly selected policy preset rule or a sponsor
 * constraint (`maxGasLimitPerTx`) read live from the sponsor contract.
 */
export function gasPolicyForClass(transactionClass: TransactionClass): ClassGasPolicy {
  switch (transactionClass) {
    case 'NATIVE_TRANSFER':
      return {
        transactionClass,
        determination: 'INTRINSIC',
        safetyMarginBps: ESTIMATE_SAFETY_MARGIN_BPS,
        safetyMarginProvenance: 'OFFICIAL_KIT_DEFAULT',
        ceilingGas: null,
        ceilingProvenance: 'NOT_SPECIFIED',
        onUnknownRequirement:
          'If the node estimate cannot be read, gas sufficiency is UNAVAILABLE and the ' +
          'draft result is INCONCLUSIVE — never treated as sufficient.',
      };
    case 'CONTRACT_INTERACTION':
      return {
        transactionClass,
        determination: 'ESTIMATE',
        safetyMarginBps: ESTIMATE_SAFETY_MARGIN_BPS,
        safetyMarginProvenance: 'OFFICIAL_KIT_DEFAULT',
        ceilingGas: null,
        ceilingProvenance: 'NOT_SPECIFIED',
        onUnknownRequirement:
          'If eth_estimateGas fails or reverts, the gas check is UNAVAILABLE and the ' +
          'result is INCONCLUSIVE. Estimation success alone never produces APPROVED.',
      };
    case 'UNKNOWN':
      return {
        transactionClass,
        determination: 'UNSUPPORTED',
        safetyMarginBps: 0,
        safetyMarginProvenance: 'NOT_SPECIFIED',
        ceilingGas: null,
        ceilingProvenance: 'NOT_SPECIFIED',
        onUnknownRequirement:
          'Unknown transactions are not classified as native transfers. No gas ' +
          'requirement is asserted and the result cannot be a pass on gas.',
      };
  }
}

/**
 * Suggested gas limit for a native-transfer draft: intrinsic cost with the
 * documented 20% estimate margin. A sizing suggestion, not a sponsorship
 * decision.
 */
export function suggestedNativeTransferGasLimit(): bigint {
  return applyEstimateSafetyMargin(NATIVE_TRANSFER_INTRINSIC_GAS);
}

/* Preserved internal policies, labelled and never presented as protocol facts. */

/**
 * The standard preset's value ceiling: 100 PHRS in wei. A RAKSA internal
 * policy defined in `src/web/config.ts`, independent of all gas figures.
 */
export const STANDARD_VALUE_CEILING_WEI = 100n * 10n ** 18n;

/**
 * Ceilings for the pre-existing SDK templates (`restricted`, `rateLimited`,
 * `defiProtocol`). Internal operator choices, not Pharos protocol limits, not
 * sponsor constraints, and not applied by any web preset.
 */
export const INTERNAL_TEMPLATE_GAS_CEILINGS = Object.freeze({
  restricted: 1_000_000n,
  rateLimited: 500_000n,
  defiProtocol: 3_000_000n,
});

/* Evidence table, rendered by /api/config and the Settings page. */

export const GAS_POLICY_EVIDENCE: readonly GasPolicyEvidence[] = Object.freeze([
  Object.freeze({
    parameter: 'Native-transfer intrinsic gas (21,000)',
    provenance: 'PHAROS_PROTOCOL' as const,
    source: 'https://docs.pharos.xyz/getting-started/gas-model.md (Gas Model, Summary Table)',
    detail:
      'Official documentation states Pharos opcode pricing is "fully aligned with ' +
      'Ethereum EVM opcode gas table". The plain-transfer intrinsic cost under that ' +
      'aligned table is 21,000 gas. RAKSA derives the figure from the documented ' +
      'alignment; it is not a Pharos-published transaction ceiling.',
  }),
  Object.freeze({
    parameter: 'Estimate safety margin (20%, 2,000 bps)',
    provenance: 'OFFICIAL_KIT_DEFAULT' as const,
    source:
      'Starter kit v0.20.0 README "Pinned Protocol Rules" rule 2; Pharos Gas Model ' +
      'best-practice example (mul(12).div(10))',
    detail:
      'ceil(eth_estimateGas * 1.20). A sizing rule for a requested gas limit — never ' +
      'a sponsorship verdict. Estimation success alone never produces APPROVED.',
  }),
  Object.freeze({
    parameter: 'Sponsor reservation (gasLimit × maxFeePerGas)',
    provenance: 'SPONSOR_CONSTRAINT' as const,
    source:
      'Kit contracts/ChallengeSponsor.sol (_evaluate: reserveWei = gasLimit * maxFeePerGas); ' +
      'Step 2 guide, "Your A/B/C wallets"',
    detail:
      'Quota is reserved upfront on the requested gas limit, not on gas used; the ' +
      'registry settles gasUsed × effectiveGasPrice afterwards.',
  }),
  Object.freeze({
    parameter: 'Sponsor gas cap (maxGasLimitPerTx)',
    provenance: 'SPONSOR_CONSTRAINT' as const,
    source: 'Kit contracts/ChallengeSponsor.sol (immutable maxGasLimitPerTx; GasLimitTooHigh)',
    detail:
      'An immutable, sponsor-specific ceiling enforced by the sponsor contract. ' +
      'RAKSA reads the deployed value live at a pinned block; it is never assumed ' +
      'or hard-coded, and it is not a Pharos protocol limit.',
  }),
  Object.freeze({
    parameter: 'Per-transaction protocol gas ceiling',
    provenance: 'NOT_SPECIFIED' as const,
    source: NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION,
    detail:
      'No official Pharos source fetched for this policy specifies a per-transaction ' +
      'gas ceiling. The block gas limit is a separate block parameter. RAKSA applies ' +
      'no invented protocol ceiling.',
  }),
  Object.freeze({
    parameter: 'Former 10,000,000 gas ceiling',
    provenance: 'RAKSA_INTERNAL_POLICY' as const,
    source: 'Removed. Origin: RAKSA POLICY_TEMPLATES.permissive, mirrored into the web standard preset',
    detail:
      'Traced to an internal library template, not to any Pharos protocol or sponsor ' +
      'rule. It was described as a protocol limit, which was incorrect. No replacement ' +
      'ceiling has been invented in its place.',
  }),
  Object.freeze({
    parameter: 'Gas-limit bloat warning (2× the documented sizing target)',
    provenance: 'RAKSA_INTERNAL_POLICY' as const,
    source: 'RAKSA internal threshold. Cost of over-sizing: kit v0.20.0 lib/gas_sizer.mjs; ' +
      'upfront reservation: kit contracts/ChallengeSponsor.sol (_evaluate)',
    detail:
      'A WARNING, never a rejection and not a Pharos limit (no official Pharos source specifies a ' +
      'maximum gas limit). The official kit documents that "setting gasLimit arbitrarily huge ' +
      'silently burns extra user quota inside willPay", and ChallengeSponsor reserves ' +
      'gasLimit × maxFeePerGas upfront. RAKSA flags a requested limit above 2× the documented ' +
      'sizing target (ceil(estimate × 1.20)) as bloated. The gas check still PASSES; the flag ' +
      'is reported in the GAS evidence so an operator can see the over-reservation before ' +
      'broadcasting.',
  }),
  Object.freeze({
    parameter: 'Standard value ceiling (100 PHRS)',
    provenance: 'RAKSA_INTERNAL_POLICY' as const,
    source: 'RAKSA server-owned standard preset (src/web/config.ts)',
    detail:
      'Preserved unchanged and independent of all gas policy above. Gas limit, gas ' +
      'used, gas price, maximum fee, sponsor reservation, PHRS payment, PROS quota and ' +
      'transaction value are separate quantities and are never conflated.',
  }),
]);

/**
 * Machine-readable gas-policy summary for `GET /api/config`. Values are
 * decimal strings because JSON has no bigint; `standardGasCeiling` is `null`
 * because no protocol ceiling exists.
 */
export const GAS_POLICY_SUMMARY = Object.freeze({
  provenanceVocabulary: Object.freeze([
    'PHAROS_PROTOCOL',
    'OFFICIAL_KIT_DEFAULT',
    'SPONSOR_CONSTRAINT',
    'RAKSA_INTERNAL_POLICY',
    'NOT_SPECIFIED',
  ]),
  nativeTransferIntrinsicGas: NATIVE_TRANSFER_INTRINSIC_GAS.toString(),
  suggestedNativeTransferGasLimit: suggestedNativeTransferGasLimit().toString(),
  estimateSafetyMarginBps: ESTIMATE_SAFETY_MARGIN_BPS,
  estimateSafetyMargin: 'ceil(eth_estimateGas * 1.20)',
  protocolPerTransactionGasCeiling: null,
  protocolPerTransactionGasCeilingStatement: NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION,
  gasLimitBloatWarning: Object.freeze({
    thresholdBpsOverSizingTarget: GAS_LIMIT_BLOAT_THRESHOLD_BPS,
    thresholdMultipleOfSizingTarget: '2x',
    provenance: GAS_LIMIT_BLOAT_PROVENANCE,
    severity: 'WARNING',
    detail:
      'A RAKSA internal warning threshold, not a Pharos limit and not a rejection. Flags a ' +
      'requested gas limit above 2x the documented sizing target, because the sponsor ' +
      'reserves gasLimit x maxFeePerGas upfront and the official kit documents that an ' +
      'oversized limit burns extra user quota.',
  }),
  sponsorGasCap: Object.freeze({
    parameter: 'maxGasLimitPerTx',
    mode: 'live-read',
    detail:
      'Read live from the sponsor contract at the pinned block during a live ' +
      'preflight. Offline it is UNAVAILABLE, never assumed.',
  }),
  transactionClasses: Object.freeze([
    'NATIVE_TRANSFER',
    'CONTRACT_INTERACTION',
    'UNKNOWN',
  ] as const),
  evidence: GAS_POLICY_EVIDENCE,
});
