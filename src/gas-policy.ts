/**
 * RAKSA — Pharos-compliant gas policy: the single source of truth.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS MODULE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * RAKSA previously carried a 10,000,000 gas ceiling in its `permissive` policy
 * template (and, mirrored, in the web `standard` preset). Tracing that value
 * shows it is NOT a Pharos protocol limit and NOT a sponsor constraint: it is
 * an internal placeholder that was copied from a library template into the web
 * preset and then described, misleadingly, as "protocol limits" / "protocol-
 * shaped ceilings". No official Pharos source was found that specifies it.
 *
 * This module replaces every such value with an evidence-classified rule and
 * makes the classification part of the data, so the UI and the API can never
 * present an internal RAKSA choice as a Pharos protocol fact.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVIDENCE (official sources, in priority order)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * 1. Pharos Gas Model documentation —
 *    https://docs.pharos.xyz/getting-started/gas-model.md
 *    - "Opcode pricing: Fully aligned with Ethereum EVM opcode gas table."
 *    - "Transaction fee model: Charged by gas_limit at inclusion time."
 *    - "Refund logic: Full EVM-style refund tracking supported, but refund
 *      does not affect charge."
 *    - Best practices: use `estimateGas()` and add a buffer; worked example
 *      `gasLimit = estimatedGas.mul(12).div(10)` (a 20% buffer), and
 *      "expect 100,000 gas used → set the gas limit to 120,000".
 *
 * 2. Official challenge starter kit v0.20.0 —
 *    https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit
 *    README, "Pinned Protocol Rules", rule 2:
 *    "quota policies reserve/deduct gasLimit * maxFeePerGas upfront … This kit
 *    defaults to ceil(eth_estimateGas * 1.20)."
 *
 * 3. Official challenge sponsor source (kit `contracts/ChallengeSponsor.sol`) —
 *    `willPay` declines with `GasLimitTooHigh` when
 *    `ctx.gasLimit > maxGasLimitPerTx`, and reserves
 *    `reserveWei = ctx.gasLimit * ctx.maxFeePerGas`. `maxGasLimitPerTx` is an
 *    immutable constructor parameter; its deployed value is read live from the
 *    sponsor at a pinned block by the existing pipeline, never assumed here.
 *
 * 4. Official Step 2 guide —
 *    https://gist.github.com/code-tsao/92d422995552b995c03150009f3c9249
 *    "Each approved call reserves gasLimit × maxFeePerGas from the budget";
 *    a sponsor decline is still included (status `0x0`) and the SENDER pays.
 *
 * 5. Atlantic network page — https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md
 *    Chain ID 688689. It specifies no per-transaction gas ceiling.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT OFFICIAL DOCUMENTATION DOES NOT SPECIFY
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Per-transaction protocol gas ceiling:
 *    NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION
 *
 * The block gas limit is a separate block parameter and is not a
 * per-transaction ceiling. No value in this module is presented as a Pharos
 * protocol transaction ceiling, because none is documented.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CLASSIFICATION VOCABULARY
 * ─────────────────────────────────────────────────────────────────────────────
 *  - `PHAROS_PROTOCOL`     — stated by official Pharos documentation.
 *  - `OFFICIAL_KIT_DEFAULT`— the official starter kit's documented default.
 *  - `SPONSOR_CONSTRAINT`  — enforced by a sponsor contract, read live.
 *  - `RAKSA_INTERNAL_POLICY` — a RAKSA operator choice, labelled as such.
 *  - `NOT_SPECIFIED`       — no official value exists; nothing is invented.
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
 * Justification: the official Pharos Gas Model states opcode pricing is
 * "fully aligned with Ethereum EVM opcode gas table". The EVM intrinsic
 * transaction cost for a plain transfer under that table is 21,000 gas.
 * This is therefore a value DERIVED FROM an officially documented alignment,
 * not a Pharos-published transaction ceiling and not an observed Pharos
 * measurement. RAKSA uses it only to (a) size a native-transfer draft's
 * estimate and (b) keep the deliberately-tight `transfer-gas` demonstration
 * preset honest about what it represents.
 */
export const NATIVE_TRANSFER_INTRINSIC_GAS = 21_000n;

/* ════════════════════════════════════════════════════════════════════════
 * Estimate safety margin
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Default safety margin applied to an `eth_estimateGas` result, in basis
 * points (2,000 bps = 20%).
 *
 * Justification (two independent official sources agree):
 *  - Starter kit README rule 2: "This kit defaults to
 *    ceil(eth_estimateGas * 1.20)."
 *  - Pharos Gas Model best-practice example:
 *    `gasLimit = estimatedGas.mul(12).div(10)`.
 *
 * This margin is a *sizing* rule for a requested gas limit. It is never a
 * sponsorship verdict: estimation success does not produce APPROVED anywhere
 * in RAKSA. Callers may still override it explicitly; the value actually
 * applied is recorded in the gas evidence.
 */
export const ESTIMATE_SAFETY_MARGIN_BPS = 2_000;

/**
 * Gas-limit bloat detection threshold, in basis points, as a MULTIPLE of the
 * documented sizing target (`ceil(eth_estimateGas × 1.20)`).
 *
 * `20_000` bps = 2× the documented sizing target, i.e. 2.4× the raw estimate.
 *
 * ── PROVENANCE: RAKSA INTERNAL POLICY, NOT A PHAROS LIMIT ────────────────────
 * No official Pharos source specifies a maximum gas limit (see the
 * "Per-transaction protocol gas ceiling" evidence entry). This number is
 * therefore a RAKSA internal WARNING threshold, and it is labelled as such
 * everywhere it appears. It never rejects a transaction: a gas limit above it
 * still executes. It exists because the official kit documents the cost of
 * over-sizing:
 *
 *   "Setting gasLimit arbitrarily huge silently burns extra user quota inside
 *    willPay even though SponsorRegistry only settles gasUsed *
 *    effectiveGasPrice at block end."
 *   — starter kit v0.20.0, lib/gas_sizer.mjs
 *
 * and because `ChallengeSponsor._evaluate` reserves
 * `reserveWei = gasLimit × maxFeePerGas` upfront, so an over-sized limit
 * reserves proportionally more quota than the call can possibly use.
 */
export const GAS_LIMIT_BLOAT_THRESHOLD_BPS = 20_000;

/** The provenance label attached to the bloat threshold. Never a protocol fact. */
export const GAS_LIMIT_BLOAT_PROVENANCE = 'RAKSA_INTERNAL_POLICY' as const;

/** The same margin as an exact rational, for integer-safe arithmetic. */
export const ESTIMATE_SAFETY_MARGIN_NUMERATOR = 120n;
export const ESTIMATE_SAFETY_MARGIN_DENOMINATOR = 100n;

/**
 * Apply the documented estimate safety margin with ceiling integer division:
 * `ceil(estimate * 120 / 100)`. Pure bigint arithmetic — no floating point is
 * involved at any magnitude, so wei/gas figures never lose precision.
 *
 * @throws if the estimate is negative.
 */
export function applyEstimateSafetyMargin(estimate: bigint): bigint {
  if (estimate < 0n) {
    throw new Error('applyEstimateSafetyMargin requires a non-negative estimate');
  }
  const scaled = estimate * ESTIMATE_SAFETY_MARGIN_NUMERATOR;
  return (scaled + ESTIMATE_SAFETY_MARGIN_DENOMINATOR - 1n) / ESTIMATE_SAFETY_MARGIN_DENOMINATOR;
}

/** Apply an arbitrary basis-point margin with ceiling division (gas.ts parity). */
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
 * Classify a transaction shape (as seen by the draft builder, which only ever
 * builds native transfers, or by a decoded envelope in Developer Mode).
 *
 * Conservative by construction: anything that is not provably a plain native
 * transfer is NOT silently treated as one.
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
 * - Native transfer: requirement = intrinsic gas from the officially aligned
 *   EVM table; the sizing suggestion applies the documented 20% margin.
 * - Contract interaction: requirement = `eth_estimateGas` at a pinned block
 *   plus the documented 20% margin; estimation failure is reported honestly
 *   (UNAVAILABLE) and never converted into a pass.
 * - Unknown: no determination, no silent classification as a transfer.
 *
 * No class carries an invented RAKSA ceiling. The only ceilings that can
 * reject a transaction are (a) an explicitly selected, server-owned policy
 * preset rule, and (b) a sponsor constraint read live from the sponsor
 * contract (`maxGasLimitPerTx`).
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
 * The suggested gas limit for a native-transfer draft: the intrinsic cost
 * with the documented 20% estimate margin applied. This is a sizing
 * suggestion for the wallet/application flow, not a protocol requirement and
 * not a sponsorship decision.
 */
export function suggestedNativeTransferGasLimit(): bigint {
  return applyEstimateSafetyMargin(NATIVE_TRANSFER_INTRINSIC_GAS);
}

/* ════════════════════════════════════════════════════════════════════════
 * Preserved internal policies (labelled, never presented as protocol facts)
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The standard preset's value ceiling: 100 PHRS in wei.
 *
 * This is a RAKSA INTERNAL policy (server-owned, operator-configurable in
 * `src/web/config.ts`). It is deliberately INDEPENDENT of every gas figure
 * above and is preserved unchanged: correcting the gas ceiling must not move
 * the value ceiling.
 */
export const STANDARD_VALUE_CEILING_WEI = 100n * 10n ** 18n;

/**
 * Pre-existing SDK template ceilings (`restricted`, `rateLimited`).
 *
 * These are RAKSA internal operator choices for those named templates. They
 * are NOT Pharos protocol limits, NOT sponsor constraints, and are NOT
 * applied by any web preset. They are centralised here so no gas figure
 * survives anywhere in the codebase without a provenance label.
 */
export const INTERNAL_TEMPLATE_GAS_CEILINGS = Object.freeze({
  restricted: 1_000_000n,
  rateLimited: 500_000n,
  defiProtocol: 3_000_000n,
});

/* ════════════════════════════════════════════════════════════════════════
 * Evidence table (rendered by /api/config and the Settings page)
 * ════════════════════════════════════════════════════════════════════════ */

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
 * The machine-readable gas-policy summary exposed by `GET /api/config` and
 * rendered by the Settings page. Values are decimal strings (JSON has no
 * bigint). `standardGasCeiling` is explicitly `null`: the absence of a
 * ceiling is itself the honest, evidence-based configuration.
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
