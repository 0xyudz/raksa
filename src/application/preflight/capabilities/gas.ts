/**
 * RAKSA — R14.0 (C10): Gas Assessment
 *
 * ── THE DEFECT THIS CLOSES ───────────────────────────────────────────────────
 * Before R14.0, `gasLimit` was a REQUIRED, CALLER-SUPPLIED field, validated only
 * as `bigint > 0`. A caller who supplied 21,000 gas for a call that needs
 * 300,000 received an APPROVED verdict. The preflight never checked whether the
 * transaction could actually execute. That is a false approval.
 *
 * ── WHAT THIS MODULE DOES, AND HOW THE MARGIN IS JUSTIFIED ───────────────────
 * It asks the node (`eth_estimateGas`) how much gas the same call needs at the
 * same pinned block, and compares that number against the requested limit.
 *
 * The safety margin is no longer "undefined, therefore zero". The product now
 * defines one from official sources (see src/gas-policy.ts):
 *  - starter kit README rule 2: "This kit defaults to
 *    ceil(eth_estimateGas * 1.20)";
 *  - Pharos Gas Model best-practice example: `mul(12).div(10)`.
 * The default is therefore 2,000 bps (20%), recorded verbatim in every result
 * so a decision stays reproducible. A caller may still override it explicitly
 * (including an explicit 0) and own that decision. Estimation success is a
 * gas-sufficiency finding only — it never, by itself, produces APPROVED.
 *
 * ── WHAT AN ESTIMATE IS NOT ──────────────────────────────────────────────────
 * `eth_estimateGas` executes the call in a throwaway context against a state
 * snapshot. A sufficient estimate means "at this block, the node believes this
 * call fits". It does NOT mean the transaction will be included, will not be
 * outbid, or will succeed later — state changes. The result type says so.
 *
 * ── R18.3: GAS-LIMIT BLOAT (A RAKSA INTERNAL WARNING, NOT A PHAROS LIMIT) ────
 * A limit far above the call's requirement is not a sufficiency problem — it
 * passes — but it is a real cost problem on this protocol. `ChallengeSponsor`
 * reserves `gasLimit × maxFeePerGas` upfront, and the official kit states that
 * "setting gasLimit arbitrarily huge silently burns extra user quota inside
 * willPay". So this module also reports how many times the sizing target the
 * requested limit is (`gasLimitMultipleBps`) and flags `BLOATED` above the
 * internal threshold (2× the sizing target).
 *
 * No official Pharos source specifies a maximum gas limit, so the threshold is
 * labelled `RAKSA_INTERNAL_POLICY` and NEVER changes `GasVerdict`: an oversized
 * limit still executes, and this check still PASSES. The warning travels in the
 * explanation and in dedicated evidence fields so an operator can see the
 * over-reservation before broadcasting.
 *
 * ── NO WRITE, NO BROADCAST ───────────────────────────────────────────────────
 * `eth_estimateGas` is on the read-only allowlist and cannot persist state. This
 * module performs no signing and holds no key.
 */

import {
  ESTIMATE_SAFETY_MARGIN_BPS,
  GAS_LIMIT_BLOAT_PROVENANCE,
  GAS_LIMIT_BLOAT_THRESHOLD_BPS,
} from '../../../gas-policy.js';
import { isReadOnlyRpcError, type EthCallRpc } from '../../read-only-rpc.js';

/* ══════════════════════════════════════════════════════════════════════════════
 * Verdict vocabulary
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * The gas verdict. Closed set: every value is either a definitive answer or an
 * explicit statement that no answer could be established.
 */
export type GasVerdict =
  /** The estimate is known and `requestedGasLimit >= estimate`. */
  | 'SUFFICIENT'
  /** The estimate is known and `requestedGasLimit < estimate`. Definitive. */
  | 'INSUFFICIENT'
  /** The RPC surface does not expose `eth_estimateGas`. Not a verdict. */
  | 'UNSUPPORTED'
  /** The estimate could not be read (transport, timeout, rate limit, revert). */
  | 'UNAVAILABLE'
  /** The node answered, but with a value that cannot be trusted as a gas figure. */
  | 'INVALID_ESTIMATE';

/** Why a gas assessment produced no usable estimate. */
export type GasFailureKind =
  | 'METHOD_UNAVAILABLE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'RPC_ERROR'
  | 'TRANSPORT'
  | 'MALFORMED'
  | 'REVERT'
  | 'OUT_OF_RANGE'
  | 'ZERO';

/**
 * Whether the requested gas limit is far larger than the call can use.
 *
 * This is a RAKSA INTERNAL warning, not a Pharos protocol verdict, and it never
 * changes `GasVerdict`: an oversized limit still executes. It exists because
 * the sponsor reserves `gasLimit × maxFeePerGas` upfront, so an oversized limit
 * reserves quota the call cannot consume.
 */
export type GasLimitBloatVerdict =
  /** No estimate exists, so over-sizing cannot be judged. Never "not bloated". */
  | 'NOT_ASSESSED'
  /** The limit is at or below the internal threshold. */
  | 'WITHIN_INTERNAL_THRESHOLD'
  /** The limit is above the internal threshold. A warning, not a rejection. */
  | 'BLOATED';

/** The result of one gas assessment. */
export interface GasAssessment {
  readonly verdict: GasVerdict;
  /** The requested limit, echoed so evidence binds the comparison. */
  readonly requestedGasLimit: bigint;
  /** The node's estimate, or `null` when none was established. */
  readonly estimatedGas: bigint | null;
  /**
   * `estimatedGas` scaled by the requested margin, i.e. the smallest limit this
   * module would accept. `null` when no estimate exists.
   */
  readonly requiredGasWithMargin: bigint | null;
  /** The margin applied, in basis points. Defaults to the documented 2,000 bps. */
  readonly safetyMarginBps: number;
  /** Why no estimate was produced, when `estimatedGas` is `null`. */
  readonly failureKind: GasFailureKind | null;
  /** Human-readable explanation, safe to log. Never contains secret material. */
  readonly explanation: string;

  /* ── R18.3: gas-limit bloat detection (RAKSA internal policy) ───────────── */

  /**
   * Whether `requestedGasLimit` exceeds the internal over-sizing threshold.
   *
   * `NOT_ASSESSED` whenever no estimate exists: an unmeasured limit is not a
   * "within threshold" limit.
   */
  readonly gasLimitBloat: GasLimitBloatVerdict;
  /**
   * `floor(requestedGasLimit × 10_000 / requiredGasWithMargin)` — how many
   * times the sizing target the requested limit is, in basis points. `null`
   * when no requirement can be computed. A FACT about the two numbers, not a
   * policy judgement.
   */
  readonly gasLimitMultipleBps: number | null;
  /** The internal threshold applied, in basis points over the sizing target. */
  readonly bloatThresholdBps: number;
  /**
   * Provenance of the threshold. Always `RAKSA_INTERNAL_POLICY`: no official
   * Pharos source specifies a maximum gas limit.
   */
  readonly bloatThresholdProvenance: typeof GAS_LIMIT_BLOAT_PROVENANCE;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Bounds
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * The protocol's `gas_limit` is a uint64. An estimate above this cannot be a
 * valid gas limit for this transaction type, so it is rejected rather than
 * silently truncated.
 */
export const MAX_GAS_LIMIT = (1n << 64n) - 1n;

/**
 * The largest margin this module will apply, in basis points (100%).
 *
 * The cap exists so a mistyped margin (e.g. `1_000_000` meaning 10x) cannot turn
 * a gas check into a rubber stamp. 10_000 bps = a doubled estimate, which is
 * already far beyond any documented need.
 */
export const MAX_SAFETY_MARGIN_BPS = 10_000;

/**
 * The margin applied when a caller does not specify one: the documented
 * 2,000 bps (20%) from `src/gas-policy.ts`. Re-exported here so existing
 * importers of this capability module can quote the default that was used.
 */
export const DEFAULT_SAFETY_MARGIN_BPS = ESTIMATE_SAFETY_MARGIN_BPS;

/* ══════════════════════════════════════════════════════════════════════════════
 * Assessment
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The call whose gas is being assessed. Public data only. */
export interface GasAssessmentParameters {
  /** Read-only RPC surface. */
  readonly rpc: EthCallRpc;
  /** The sender the call will execute as. Used for `from`, nothing else. */
  readonly from: string;
  /** Callee. */
  readonly to: string;
  /** Calldata (`0x` for a plain transfer). */
  readonly data: string;
  /** Native value transferred, in wei. */
  readonly value: bigint;
  /** The limit the caller intends to use. */
  readonly requestedGasLimit: bigint;
  /** The pinned block tag. Estimation must share the decision's snapshot. */
  readonly blockTag: string;
  /**
   * Optional safety margin in basis points. Default `ESTIMATE_SAFETY_MARGIN_BPS`
   * (2,000 bps = 20%), justified by the official starter kit default and the
   * Pharos Gas Model example — see `src/gas-policy.ts`. Supplying a value
   * (including an explicit 0) overrides the documented default and is recorded
   * verbatim in the result so evidence never hides it.
   */
  readonly safetyMarginBps?: number;
}

/**
 * Assess whether the requested gas limit is sufficient for this call.
 *
 * Never throws: every failure becomes an explicit `verdict` plus `failureKind`.
 * That is deliberate — a missing estimate must be a fail-closed INCONCLUSIVE at
 * the pipeline level, and it cannot be fail-closed if it can throw past the gate.
 */
export async function assessGas(parameters: GasAssessmentParameters): Promise<GasAssessment> {
  const requested = parameters.requestedGasLimit;
  const marginBps = clampMargin(parameters.safetyMarginBps ?? ESTIMATE_SAFETY_MARGIN_BPS);

  const base = {
    requestedGasLimit: requested,
    safetyMarginBps: marginBps,
    gasLimitBloat: 'NOT_ASSESSED' as GasLimitBloatVerdict,
    gasLimitMultipleBps: null,
    bloatThresholdBps: GAS_LIMIT_BLOAT_THRESHOLD_BPS,
    bloatThresholdProvenance: GAS_LIMIT_BLOAT_PROVENANCE,
  } as const;

  /* ── Precondition: the capability must exist. ───────────────────────────── */
  if (typeof parameters.rpc.estimateGas !== 'function') {
    return {
      ...base,
      verdict: 'UNSUPPORTED',
      estimatedGas: null,
      requiredGasWithMargin: null,
      failureKind: 'METHOD_UNAVAILABLE',
      explanation:
        'The RPC surface does not expose eth_estimateGas, so gas sufficiency could not be ' +
        'assessed. An unassessed mandatory check is never an approval.',
    };
  }

  /* ── Estimate. ──────────────────────────────────────────────────────────── */
  let raw: string;
  try {
    raw = await parameters.rpc.estimateGas(
      {
        from: parameters.from,
        to: parameters.to,
        data: parameters.data,
        value: `0x${parameters.value.toString(16)}`,
      },
      parameters.blockTag,
    );
  } catch (error) {
    const { kind, explanation } = classifyEstimateFailure(error);
    return {
      ...base,
      verdict: 'UNAVAILABLE',
      estimatedGas: null,
      requiredGasWithMargin: null,
      failureKind: kind,
      explanation,
    };
  }

  /* ── Validate the number before trusting it. ───────────────────────────── */
  const parsed = parseGasQuantity(raw);
  if (parsed === null) {
    return {
      ...base,
      verdict: 'INVALID_ESTIMATE',
      estimatedGas: null,
      requiredGasWithMargin: null,
      failureKind: 'MALFORMED',
      explanation: `eth_estimateGas returned "${truncateForLog(raw)}", which is not a valid gas quantity.`,
    };
  }

  if (parsed === 0n) {
    return {
      ...base,
      verdict: 'INVALID_ESTIMATE',
      estimatedGas: 0n,
      requiredGasWithMargin: null,
      failureKind: 'ZERO',
      explanation:
        'eth_estimateGas returned zero, which cannot be a real requirement for a signed ' +
        'transaction (the base intrinsic cost is always positive). Treated as untrustworthy.',
    };
  }

  if (parsed > MAX_GAS_LIMIT) {
    return {
      ...base,
      verdict: 'INVALID_ESTIMATE',
      estimatedGas: parsed,
      requiredGasWithMargin: null,
      failureKind: 'OUT_OF_RANGE',
      explanation:
        `eth_estimateGas returned ${parsed.toString()}, which exceeds the uint64 gas_limit ` +
        'field. It cannot describe this transaction type.',
    };
  }

  /* ── Compare, applying only the margin the caller asked for. ────────────── */
  const required = applyMargin(parsed, marginBps);

  /*
   * R18.3: how many times the sizing target is the requested limit?
   *
   * Computed from the numbers actually used, so it is a fact about this
   * transaction rather than a policy opinion. `required` is always > 0 here
   * (the estimate was validated above as non-zero and the margin never shrinks
   * it), so the division is safe.
   */
  const multipleBps = Number((requested * 10_000n) / required);
  const bloat: GasLimitBloatVerdict =
    multipleBps > GAS_LIMIT_BLOAT_THRESHOLD_BPS ? 'BLOATED' : 'WITHIN_INTERNAL_THRESHOLD';
  const bloatFields = {
    gasLimitBloat: bloat,
    gasLimitMultipleBps: multipleBps,
  } as const;

  /*
   * A bloat warning is appended to the explanation so it travels with the
   * evidence. It NEVER changes the verdict: an oversized limit executes, and
   * calling it insufficient or rejected would be false. The label states the
   * provenance, because no Pharos source defines a maximum gas limit.
   */
  const bloatNote =
    bloat === 'BLOATED'
      ? ` Gas-limit bloat warning (RAKSA internal policy, not a Pharos limit): the requested ` +
        `limit is ${(multipleBps / 10_000).toFixed(2)}x the sizing target ` +
        `(${required.toString()} gas). The sponsor reserves gasLimit x maxFeePerGas upfront, ` +
        'so an oversized limit reserves quota this call cannot consume. This is a warning ' +
        'only: the gas check still passes.'
      : '';

  if (requested < required) {
    const marginNote =
      marginBps > 0
        ? ` (estimate ${parsed.toString()} + ${marginBps} bps margin = ${required.toString()})`
        : '';
    return {
      ...base,
      ...bloatFields,
      verdict: 'INSUFFICIENT',
      estimatedGas: parsed,
      requiredGasWithMargin: required,
      failureKind: null,
      explanation:
        `The requested gas limit ${requested.toString()} is below the node's estimate ` +
        `${required.toString()}${marginNote}. The transaction would very likely run out of gas.`,
    };
  }

  const marginNote =
    marginBps > 0
      ? ` (estimate ${parsed.toString()}, ${marginBps} bps margin applied)`
      : ' (margin explicitly set to 0 by the caller, overriding the documented 2,000 bps default)';

  return {
    ...base,
    ...bloatFields,
    verdict: 'SUFFICIENT',
    estimatedGas: parsed,
    requiredGasWithMargin: required,
    failureKind: null,
    explanation:
      `The requested gas limit ${requested.toString()} covers the node's estimate ` +
      `${required.toString()}${marginNote}. This is an estimate at one block, not a ` +
      'guarantee of execution.' +
      bloatNote,
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Helpers
 * ══════════════════════════════════════════════════════════════════════════════ */

/** Clamp a margin into `[0, MAX_SAFETY_MARGIN_BPS]`, tolerating garbage input. */
function clampMargin(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(MAX_SAFETY_MARGIN_BPS, Math.floor(value));
}

/** Apply a basis-point margin, rounding up so a margin never shrinks a bound. */
function applyMargin(estimate: bigint, bps: number): bigint {
  if (bps <= 0) return estimate;
  const scaled = estimate * BigInt(10_000 + bps);
  const divisor = 10_000n;
  // Round UP: a fractional wei of gas must never make an insufficient limit pass.
  return (scaled + divisor - 1n) / divisor;
}

/**
 * Parse a `0x` gas quantity.
 *
 * Returns `null` for anything that is not strict, minimal hex — so a decimal
 * string, a negative number, or a JSON blob is a `MALFORMED` failure rather than
 * a value that `BigInt` might partially accept.
 */
function parseGasQuantity(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

/** Map a thrown estimate failure onto a failure kind. Never returns "ok". */
function classifyEstimateFailure(error: unknown): {
  kind: GasFailureKind;
  explanation: string;
} {
  if (isReadOnlyRpcError(error)) {
    switch (error.kind) {
      case 'TIMEOUT':
        return { kind: 'TIMEOUT', explanation: 'Gas estimation timed out.' };
      case 'RATE_LIMITED':
        return { kind: 'RATE_LIMITED', explanation: 'Gas estimation was rate limited.' };
      case 'MALFORMED':
        return { kind: 'MALFORMED', explanation: 'Gas estimation returned a malformed response.' };
      case 'FORBIDDEN_METHOD':
        return {
          kind: 'METHOD_UNAVAILABLE',
          explanation: 'Gas estimation was refused by the read-only method policy.',
        };
      case 'RPC_ERROR': {
        // A revert during estimation means the call itself would fail. That is
        // information, but it is *simulation* information, not a gas figure, so
        // it is reported as UNAVAILABLE here and surfaced by the simulation
        // stage as a target revert.
        const message = error.message.toLowerCase();
        if (message.includes('revert') || error.data !== null) {
          return {
            kind: 'REVERT',
            explanation: 'Gas estimation reverted; the target call does not execute as written.',
          };
        }
        return { kind: 'RPC_ERROR', explanation: `Gas estimation failed: ${error.message}` };
      }
      case 'TRANSPORT':
        return { kind: 'TRANSPORT', explanation: 'Gas estimation could not reach the node.' };
    }
  }
  return {
    kind: 'RPC_ERROR',
    explanation: `Gas estimation failed: ${error instanceof Error ? error.message : String(error)}`,
  };
}

/** Shorten an untrusted string for a diagnostic without echoing it in full. */
function truncateForLog(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value);
  return text.length <= 64 ? text : `${text.slice(0, 61)}...`;
}
