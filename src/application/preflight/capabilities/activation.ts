/**
 * RAKSA — R14.0 (C8): Sender Activation Observation
 *
 * ── THE DEFECT THIS ADDRESSES ────────────────────────────────────────────────
 * `challenge-wallets/readiness.ts` hardcodes `activationStatus: 'UNKNOWN'`, and
 * its tests assert it stays `'UNKNOWN'`. That is honest but disconnected: the
 * preflight pipeline never surfaced even that much, so a consumer had no way to
 * tell "activation is not a precondition" from "we forgot to check".
 *
 * ── WHAT THE SOURCES ACTUALLY SAY (and why nothing more is implemented) ──────
 * The repository's own protocol notes are unambiguous:
 *
 *   docs/INTEGRATION_FEASIBILITY_MATRIX.md
 *     "Automatic sender activation            SUPPORTED"
 *     "Query activation status                NOT_QUERYABLE
 *        No RPC method found to check status"
 *     "Account Activation Check               OFFCHAIN_ONLY
 *        No dedicated query available"
 *   docs/NATIVE_TX_VERIFICATION.md
 *     records the activation-research hypotheses, none confirmed as a query.
 *
 * So there is NO authoritative activation read: no function selector, no storage
 * slot, no RPC method, no rule. Inventing one is forbidden. Inferring activation
 * from a non-zero balance, a non-empty code, or a successful unrelated call is
 * also forbidden — each of those is a different fact and would be a fabricated
 * guarantee.
 *
 * ── THE RESULT THEREFORE IS `UNKNOWN`, ON PURPOSE AND LOUDLY ─────────────────
 * This module returns a typed `UNKNOWN` observation that names the exact blocker.
 * It is a non-blocking observation, not a mandatory gate, because the protocol's
 * documented behaviour is ATOMIC auto-activation: an unactivated account is
 * activated by its first sponsored transaction. Requiring a pre-check the
 * protocol does not define would reject every first-time sender.
 *
 * The one thing this module will never do is claim `ACTIVE` without an
 * authoritative probe. There is currently no such probe, so `ACTIVE` and
 * `INACTIVE` are unreachable on purpose — the type keeps them expressible for a
 * future session that obtains verified semantics, and a test pins today's truth.
 */

/* ══════════════════════════════════════════════════════════════════════════════
 * Vocabulary
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The activation state of a sender account. */
export type ActivationStatus =
  /** A verified authoritative read said the account is activated. */
  | 'ACTIVE'
  /** A verified authoritative read said the account is not activated. */
  | 'INACTIVE'
  /** No authoritative read exists, or a read failed. Never treated as active. */
  | 'UNKNOWN';

/** Why an activation observation produced no definitive state. */
export type ActivationUnknownReason =
  /** No authoritative RPC method / selector / layout is defined. The real case today. */
  | 'NO_AUTHORITATIVE_METHOD'
  /** A probe was supplied but the transport failed. */
  | 'RPC_UNAVAILABLE'
  /** A probe answered with a malformed payload. */
  | 'MALFORMED_RESPONSE';

/** One activation observation. */
export interface ActivationObservation {
  readonly status: ActivationStatus;
  /** Whether a definitive state came from an authoritative read. */
  readonly authoritative: boolean;
  /** Why the state is `UNKNOWN`; `null` when it is definitive. */
  readonly unknownReason: ActivationUnknownReason | null;
  /**
   * Whether a missing/inactive activation should block approval.
   *
   * `false` today, because the protocol documents auto-activation. This field is
   * explicit so the pipeline can say WHY it did not gate on activation instead
   * of leaving the omission implicit.
   */
  readonly blocking: boolean;
  /** The pinned block the observation belongs to, when one was used. */
  readonly blockTag: string | null;
  /** Human-readable explanation, safe to log. */
  readonly explanation: string;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * The observation
 * ══════════════════════════════════════════════════════════════════════════════ */

/** Parameters for {@link observeSenderActivation}. Kept minimal on purpose. */
export interface ActivationObservationParameters {
  /** The sender address. Echoed only for context; never used to infer anything. */
  readonly sender: string;
  /** The pinned block tag, for evidence binding. Optional. */
  readonly blockTag?: string;
}

/**
 * Observe a sender's activation state.
 *
 * Today this ALWAYS returns `UNKNOWN` with `NO_AUTHORITATIVE_METHOD`. That is not
 * a stub to be filled in later with a guess; it is the honest result of the
 * protocol not defining an activation query. The exact blocker is stated in the
 * returned `explanation` so a dashboard or CLI can show it verbatim.
 *
 * The function takes no RPC and reads no chain state, precisely so it CANNOT
 * accidentally infer activation from balance, code, or nonce.
 */
export function observeSenderActivation(
  parameters: ActivationObservationParameters,
): ActivationObservation {
  return {
    status: 'UNKNOWN',
    authoritative: false,
    unknownReason: 'NO_AUTHORITATIVE_METHOD',
    blocking: false,
    blockTag: parameters.blockTag ?? null,
    explanation:
      'Sender activation cannot be read: no authoritative Pharos method, selector, storage ' +
      'layout, or activation rule is defined in the pinned sources. The protocol documents ' +
      'automatic activation on the first sponsored transaction, so activation is not treated ' +
      'as a mandatory precondition. This state is UNKNOWN — not ACTIVE, and not INACTIVE.',
  };
}
