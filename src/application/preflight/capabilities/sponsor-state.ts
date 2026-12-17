/**
 * RAKSA — R14.0 (C9): Sponsor-State Interpretation
 *
 * ── THE DEFECT THIS CLOSES ───────────────────────────────────────────────────
 * `challenge-sponsor-reader.ts` already performs the reads correctly and already
 * refuses to decode `0x` as zero. What was missing was an INTERPRETATION layer:
 * a typed vocabulary that a pipeline, a dashboard, and a CLI can all switch on,
 * so that "the contract said zero" and "the contract was never asked" cannot be
 * confused by a consumer three layers up.
 *
 * ── THE DISTINCTION THAT MATTERS MOST ────────────────────────────────────────
 * For a `uint256` view, the two responses are byte-different and mean opposite
 * things:
 *
 *     eth_call -> 0x0000…0000   (32 zero bytes)   the function EXISTS, value is 0
 *     eth_call -> 0x            (empty)           the function does NOT EXIST
 *
 * The EVM returns success with no return data when a call matches no function
 * selector. So `0x` is `METHOD_UNAVAILABLE` — a statement about the contract —
 * and it must never be rendered as a zero balance. Equally, 32 zero bytes is a
 * VERIFIED ZERO: a real, contract-authored fact.
 *
 * ── WHAT THIS MODULE REFUSES TO INVENT ───────────────────────────────────────
 * No pool watermark threshold. No quota safety margin. The repository contains no
 * authoritative definition of either, so `assessWatermark` returns `UNKNOWN`
 * with the blocker named, and the pipeline reports it as a non-blocking
 * diagnostic rather than silently treating an unknown sponsor balance as
 * sufficient headroom.
 *
 * ── WHY "UNKNOWN" IS NOT A BLOCKER HERE ──────────────────────────────────────
 * The authoritative answer for THIS call is `checkPayment`, which the sponsor
 * contract itself computes from its own budget accounting. A sponsor-wide
 * watermark is a different, coarser question ("is the sponsor running low in
 * general?"), and the protocol does not define a threshold that would make it a
 * precondition for a specific sponsorship decision. Treating an undefined
 * threshold as mandatory would block every transaction forever, which is a
 * fabricated guarantee in the opposite direction. So it is reported, not gated.
 */

import type { QuotaRead, QuotaReadFailureKind, VaultStatus } from '../../challenge-sponsor-reader.js';

/* ══════════════════════════════════════════════════════════════════════════════
 * Observation vocabulary
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * The state of one sponsor observation. Closed set, and every member is
 * distinguishable from every other — that is the whole point.
 */
export type SponsorObservationState =
  /** The contract answered with a decodable value that is exactly zero. */
  | 'VERIFIED_ZERO'
  /** The contract answered with a decodable value that is not zero. */
  | 'VERIFIED_NON_ZERO'
  /** The selector is absent on this contract (`0x` return). Never a zero. */
  | 'METHOD_UNAVAILABLE'
  /** The contract answered, but the payload is not a valid encoding of the type. */
  | 'UNSUPPORTED_RESPONSE'
  /** The node never answered: transport, timeout, rate limit. */
  | 'RPC_FAILURE'
  /** No observation was attempted, or the state cannot be established. */
  | 'UNKNOWN';

/** One interpreted sponsor observation. */
export interface SponsorObservation<T> {
  readonly state: SponsorObservationState;
  /** The decoded value, only when the state is `VERIFIED_*`. */
  readonly value: T | null;
  /** True only for `VERIFIED_ZERO` and `VERIFIED_NON_ZERO`. */
  readonly verified: boolean;
  /** The block tag the observation belongs to, when one was used. */
  readonly blockTag: string | null;
  /** The underlying read failure kind, when the read failed. */
  readonly failureKind: QuotaReadFailureKind | null;
  /** Human-readable explanation, safe to log. Never contains secret material. */
  readonly explanation: string;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Interpretation
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Interpret one `QuotaRead` as a typed observation.
 *
 * @param read The reader's own result. Never re-read, never re-decoded.
 * @param isZero Predicate deciding "this value is zero". Required rather than
 *   inferred so that `false` (a valid bool) and `0n` (a valid uint) are each
 *   classified by their own type's rule instead of a truthiness accident.
 */
export function interpretQuotaRead<T>(
  read: QuotaRead<T>,
  isZero: (value: T) => boolean,
): SponsorObservation<T> {
  if (read.status === 'OK') {
    const zero = isZero(read.value);
    return {
      state: zero ? 'VERIFIED_ZERO' : 'VERIFIED_NON_ZERO',
      value: read.value,
      verified: true,
      blockTag: read.block.tag,
      failureKind: null,
      explanation: zero
        ? 'The contract answered and the decoded value is exactly zero.'
        : 'The contract answered and the decoded value is non-zero.',
    };
  }

  /* ── Failure: classify WITHOUT ever producing a value. ──────────────────── */
  const blockTag = read.block?.tag ?? null;

  switch (read.kind) {
    case 'METHOD_UNAVAILABLE':
      return {
        state: 'METHOD_UNAVAILABLE',
        value: null,
        verified: false,
        blockTag,
        failureKind: read.kind,
        explanation:
          'The call returned no data, which means the selector is not present on this contract. ' +
          'This is NOT a zero value: the node never made a claim about the quantity.',
      };
    case 'MALFORMED':
      return {
        state: 'UNSUPPORTED_RESPONSE',
        value: null,
        verified: false,
        blockTag,
        failureKind: read.kind,
        explanation:
          'The contract answered, but the payload could not be decoded as the expected type. ' +
          'An undecodable answer is not a value.',
      };
    case 'TIMEOUT':
    case 'RATE_LIMITED':
    case 'RPC_ERROR':
      return {
        state: 'RPC_FAILURE',
        value: null,
        verified: false,
        blockTag,
        failureKind: read.kind,
        explanation: `The sponsor state could not be read (${read.kind}). The contract was never asked.`,
      };
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Watermark — deliberately UNKNOWN
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The watermark verdict vocabulary. `UNKNOWN` is a first-class answer. */
export type WatermarkVerdict =
  | 'ABOVE_WATERMARK'
  | 'BELOW_WATERMARK'
  | 'UNKNOWN';

/** A watermark assessment. */
export interface WatermarkAssessment {
  readonly verdict: WatermarkVerdict;
  /** Whether a below-watermark result should block approval. `false` today. */
  readonly blocking: boolean;
  /** The observed locked balance, when one was read. */
  readonly observedLockedWei: bigint | null;
  /** The threshold applied, always `null` until one is authoritatively defined. */
  readonly thresholdWei: bigint | null;
  readonly blockTag: string | null;
  readonly explanation: string;
}

/**
 * Assess whether the sponsor vault is above its watermark.
 *
 * ALWAYS returns `UNKNOWN`. The pinned protocol and starter-kit sources define
 * no watermark threshold, and this module will not invent one: a made-up number
 * would either block every transaction or approve an insolvent sponsor, and both
 * are fabricated guarantees.
 *
 * The observed locked balance IS reported when it was read, so an operator can
 * see the real number even though no threshold is applied to it.
 */
export function assessWatermark(vault: QuotaRead<VaultStatus>): WatermarkAssessment {
  const observed = vault.status === 'OK' ? vault.value.lockedWei : null;
  const blockTag = vault.status === 'OK' ? vault.block.tag : (vault.block?.tag ?? null);

  return {
    verdict: 'UNKNOWN',
    blocking: false,
    observedLockedWei: observed,
    thresholdWei: null,
    blockTag,
    explanation:
      'No sponsor watermark threshold is defined in the authoritative sources, so no comparison ' +
      'is made. The observed locked balance is reported for diagnostics only. This condition is ' +
      'UNKNOWN — not "sufficient" and not "insufficient". The authoritative per-call answer is ' +
      "the sponsor's own checkPayment preview.",
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Convenience predicates
 * ══════════════════════════════════════════════════════════════════════════════ */

/** Is this observation a verified, contract-authored fact? */
export function isVerifiedObservation<T>(
  observation: SponsorObservation<T>,
): observation is SponsorObservation<T> & { readonly value: T; readonly verified: true } {
  return observation.verified === true && observation.value !== null;
}

/** Is this observation a verified zero? The only state that means "no quota". */
export function isVerifiedZero<T>(observation: SponsorObservation<T>): boolean {
  return observation.state === 'VERIFIED_ZERO';
}
