/**
 * ChallengeSponsor read vocabulary, quotas, and PROS formatting.
 */

import type { BlockContext } from '../read-only-rpc.js';

export type { BlockContext, EthCallRpc } from '../read-only-rpc.js';

/** 1 PROS in wei. PROS uses 18 decimals. */
export const WEI_PER_PROS = 10n ** 18n;

/**
 * Quotas announced for the Step 2 challenge, in wei.
 *
 * These are expectations, not observations: used only to label a successful
 * read as matching or deviating. A failed read never falls back to them.
 */
export const ANNOUNCED_CHALLENGE_QUOTAS_WEI = Object.freeze({
  A: 20_000_000_000_000_000n, // 0.02 PROS
  B: 10_000_000_000_000_000n, // 0.01 PROS
  C: 0n, // 0 PROS
} as const);

/** The label of a challenge account whose budget is being read. */
export type ChallengeAccountLabel = 'A' | 'B' | 'C';

/**
 * Why a read produced no value.
 *
 * `METHOD_UNAVAILABLE` and `MALFORMED` are separated from the transport kinds
 * because they are statements about the CONTRACT, not about the connection.
 */
export type QuotaReadFailureKind =
  | 'METHOD_UNAVAILABLE'
  | 'MALFORMED'
  | 'RPC_ERROR'
  | 'TIMEOUT'
  | 'RATE_LIMITED';

/** A successful read of one uint256/bool view. */
export interface QuotaReadSuccess<T> {
  readonly status: 'OK';
  readonly value: T;
  readonly block: BlockContext;
  readonly sponsor: `0x${string}`;
}

/** A failed read. `kind` is never a policy decision. */
export interface QuotaReadFailure {
  readonly status: 'UNAVAILABLE' | 'ERROR';
  readonly kind: QuotaReadFailureKind;
  readonly message: string;
  /** JSON-RPC code when the node supplied one. */
  readonly code: number | null;
  /** Raw `error.data`, usually a revert payload, when present. */
  readonly data: string | null;
  readonly sponsor: `0x${string}`;
  readonly block: BlockContext | null;
}

export type QuotaRead<T> = QuotaReadSuccess<T> | QuotaReadFailure;

/** Type guard for a successful read. */
export function isQuotaReadSuccess<T>(read: QuotaRead<T>): read is QuotaReadSuccess<T> {
  return read.status === 'OK';
}

/**
 * One account's budget, as read from the chain.
 *
 * `remainingWei` is the contract's `remainingBudgetWei` value verbatim. It is
 * `null` only when the read did not succeed — it is never defaulted to `0n`.
 */
export interface ChallengeAccountQuota {
  readonly label: ChallengeAccountLabel;
  readonly account: `0x${string}`;
  readonly sponsor: `0x${string}`;
  /** `granted(account)`, or a failure descriptor. */
  readonly granted: QuotaRead<boolean>;
  /** `remainingBudgetWei(account)`, or a failure descriptor. */
  readonly remaining: QuotaRead<bigint>;
  /** Derived PROS display string, only when the read succeeded. */
  readonly remainingPros: string | null;
  /** Announced expectation for this label, for comparison only. */
  readonly announcedWei: bigint;
  /**
   * Whether the observed budget matches the announcement.
   *
   * `null` when the read failed — an unread budget cannot "match".
   */
  readonly matchesAnnouncement: boolean | null;
}

/** Sponsor-wide configuration and vault state. */
export interface ChallengeSponsorSnapshot {
  readonly sponsor: `0x${string}`;
  readonly chainId: bigint;
  readonly block: BlockContext;
  readonly paused: QuotaRead<boolean>;
  readonly allowedTarget: QuotaRead<`0x${string}`>;
  readonly allowedSelector: QuotaRead<`0x${string}`>;
  readonly maxGasLimitPerTx: QuotaRead<bigint>;
  readonly vault: QuotaRead<VaultStatus>;
  readonly accounts: readonly ChallengeAccountQuota[];
}

/** `vaultStatus()` return, in integer units exactly as returned. */
export interface VaultStatus {
  readonly lockedWei: bigint;
  readonly maxGasPriceWei: bigint;
  readonly pendingExitWei: bigint;
  readonly exitReadyBlock: bigint;
}

/**
 * Render wei as a PROS decimal string.
 *
 * Uses integer `bigint` arithmetic throughout — no `Number()` or floating point,
 * since values above `Number.MAX_SAFE_INTEGER` would lose precision. Trailing
 * zeros are trimmed but at least one decimal place is kept.
 */
export function formatPros(wei: bigint): string {
  const negative = wei < 0n;
  const magnitude = negative ? -wei : wei;

  const whole = magnitude / WEI_PER_PROS;
  const fraction = magnitude % WEI_PER_PROS;

  const fractionDigits = fraction.toString().padStart(18, '0').replace(/0+$/, '');
  const body = fractionDigits.length > 0 ? `${whole}.${fractionDigits}` : `${whole}.0`;

  return negative ? `-${body}` : body;
}

/** Context needed by every read: which sponsor, which block, which chain. */
export interface ReadContext {
  readonly sponsor: `0x${string}`;
  readonly block: BlockContext;
  readonly chainId: bigint;
}
