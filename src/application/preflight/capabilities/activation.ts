/**
 * Sender Activation Observation.
 *
 * The protocol sources record (both retired from the deployed tree in R20.0;
 * readable in git history as `docs/phase-1/INTEGRATION_FEASIBILITY_MATRIX.md`
 * and `docs/phase-1/NATIVE_TX_VERIFICATION.md`):
 *
 *   INTEGRATION_FEASIBILITY_MATRIX.md
 *     "Automatic sender activation            SUPPORTED"
 *     "Query activation status                NOT_QUERYABLE
 *        No RPC method found to check status"
 *     "Account Activation Check               OFFCHAIN_ONLY
 *        No dedicated query available"
 *   NATIVE_TX_VERIFICATION.md
 *     activation-research hypotheses only; none confirmed as a query.
 *
 * There is no authoritative activation read: no function selector, storage
 * slot, RPC method, or rule. Inventing one is forbidden, as is inferring
 * activation from balance, code presence, or an unrelated call success.
 *
 * This module returns a typed `UNKNOWN` observation naming the exact blocker.
 * It is non-blocking because the protocol documents atomic auto-activation on
 * the first sponsored transaction; gating on a pre-check the protocol does not
 * define would reject every first-time sender. `ACTIVE` and `INACTIVE` stay in
 * the type for a future verified probe, but are unreachable today.
 */

/* Vocabulary. */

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

/* The observation. */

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
 * Always returns `UNKNOWN` with `NO_AUTHORITATIVE_METHOD` while the protocol
 * defines no activation query; the exact blocker is stated in `explanation`.
 * The function takes no RPC and reads no chain state, so it cannot infer
 * activation from balance, code, or nonce.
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
