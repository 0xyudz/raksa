/**
 * RAKSA ChallengeSponsor Read Service (R7.9)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS DOES
 * ─────────────────────────────────────────────────────────────────────────────
 * Answers, using only read-only `eth_call`, the questions a preflight needs
 * about the Pharos ChallengeSponsor:
 *
 *   - what budget does account X have?           (remainingBudgetWei / granted)
 *   - is the sponsor paused?                     (paused)
 *   - what does it allow?                        (allowedTarget / allowedSelector /
 *                                                 maxGasLimitPerTx)
 *   - what is its gas-price cap?                 (vaultStatus.maxGasPriceWei)
 *   - would it pay for this exact call?          (checkPayment preview)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CENTRAL DISCIPLINE: FIVE DISTINCT FACTS
 * ─────────────────────────────────────────────────────────────────────────────
 * The single most dangerous mistake here is collapsing these into one another:
 *
 *   1. QUOTA_READ        the contract answered with a value (possibly 0)
 *   2. QUOTA_ZERO        the contract answered, and the value is exactly zero
 *   3. METHOD_UNAVAILABLE the function does not exist on this contract
 *   4. RPC_ERROR / TIMEOUT / RATE_LIMITED   the contract was never asked
 *   5. MALFORMED         the contract answered, but not with a decodable value
 *
 * Case 3 deserves emphasis. If `remainingBudgetWei` is missing from a contract,
 * `eth_call` returns `0x` — an EMPTY byte string — because the EVM returns
 * success with no data when a call matches no function. Decoding `0x` as
 * zero would silently claim "this account has no quota", which is a factual
 * assertion the node never made. So `0x` is classified `METHOD_UNAVAILABLE`,
 * never `QUOTA_ZERO`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO SUBSTITUTION, NO GUESSING
 * ─────────────────────────────────────────────────────────────────────────────
 * Every entry point takes the sponsor address explicitly and verifies it against
 * the `challenge` role with `assertSponsorRole` before sending anything. Passing
 * TargetedSponsor's address throws `SponsorSubstitutionError`. There is no
 * fallback path and no default address.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EXPECTED vs OBSERVED
 * ─────────────────────────────────────────────────────────────────────────────
 * The announced quotas (A 0.02 / B 0.01 / C 0 PROS) live in
 * {@link ANNOUNCED_CHALLENGE_QUOTAS_WEI} and are compared against the chain
 * read. They are NEVER used as a fallback for a failed read — a mismatch is
 * reported, and a failed read stays failed.
 */

import { encodeFunctionData } from 'viem';

import {
  CHALLENGE_SPONSOR_READ_ABI,
  classifyCheckPaymentResult,
  classifyRpcFailure,
  type SponsorProbeOutcome,
} from './sponsor-intelligence.js';
import {
  ReadOnlyRpcError,
  isReadOnlyRpcError,
  pinBlock,
  type BlockContext,
  type EthCallRpc,
} from './read-only-rpc.js';
import { assertSponsorRole, resolveChallengeSponsor } from './sponsor-roles.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

// Re-exported so callers can type a fake RPC without reaching into the
// transport module directly.
export type { BlockContext, EthCallRpc } from './read-only-rpc.js';

/* ────────────────────────────────────────────────────────────────────
 * Constants
 * ──────────────────────────────────────────────────────────────────── */

/** 1 PROS in wei. PROS uses 18 decimals. */
export const WEI_PER_PROS = 10n ** 18n;

/**
 * Quotas announced for the Step 2 challenge, in wei.
 *
 * These are EXPECTATIONS, not observations. They are used only to label a
 * successful read as matching or deviating. A failed read never falls back to
 * them, and no test asserts a live chain value against them.
 */
export const ANNOUNCED_CHALLENGE_QUOTAS_WEI = Object.freeze({
  A: 20_000_000_000_000_000n, // 0.02 PROS
  B: 10_000_000_000_000_000n, // 0.01 PROS
  C: 0n, // 0 PROS
} as const);

/** The label of a challenge account whose budget is being read. */
export type ChallengeAccountLabel = 'A' | 'B' | 'C';

/* ────────────────────────────────────────────────────────────────────
 * Result vocabulary
 * ──────────────────────────────────────────────────────────────────── */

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

/* ────────────────────────────────────────────────────────────────────
 * Formatting (bigint → display only, never the reverse)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Render wei as a PROS decimal string.
 *
 * Implemented with integer division on `bigint` throughout. No `Number()`, no
 * floating point: a quota above 2^53 wei would lose precision, and even 0.02
 * PROS (2e16 wei) already exceeds `Number.MAX_SAFE_INTEGER`.
 *
 * Trailing zeros are trimmed but at least one decimal place is kept, so 0 wei
 * renders as `"0.0"` rather than an ambiguous empty string.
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

/* ────────────────────────────────────────────────────────────────────
 * Low-level read helpers
 * ──────────────────────────────────────────────────────────────────── */

/** Context needed by every read: which sponsor, which block, which chain. */
export interface ReadContext {
  readonly sponsor: `0x${string}`;
  readonly block: BlockContext;
  readonly chainId: bigint;
}

/**
 * Classify a thrown transport/decoding error into a {@link QuotaReadFailure}.
 *
 * Note the mapping of `ReadOnlyRpcError.kind` — the transport already decided
 * whether the failure was a timeout, a rate limit, or a node error, so this
 * function does not re-derive that from message text.
 */
function toReadFailure(
  sponsor: `0x${string}`,
  block: BlockContext | null,
  error: unknown,
): QuotaReadFailure {
  if (isReadOnlyRpcError(error)) {
    const kind: QuotaReadFailureKind =
      error.kind === 'TIMEOUT'
        ? 'TIMEOUT'
        : error.kind === 'RATE_LIMITED'
          ? 'RATE_LIMITED'
          : error.kind === 'MALFORMED'
            ? 'MALFORMED'
            : 'RPC_ERROR';

    return {
      status: 'ERROR',
      kind,
      message: error.message,
      code: error.code,
      data: error.data,
      sponsor,
      block,
    };
  }

  const outcome = classifyRpcFailure({ sponsor, error });
  const kind: QuotaReadFailureKind =
    outcome.outcome === 'TIMEOUT'
      ? 'TIMEOUT'
      : outcome.outcome === 'RATE_LIMITED'
        ? 'RATE_LIMITED'
        : 'RPC_ERROR';

  return {
    status: 'ERROR',
    kind,
    message: 'message' in outcome ? outcome.message : 'Unknown read failure',
    code: 'code' in outcome ? outcome.code : null,
    data: null,
    sponsor,
    block,
  };
}

/**
 * Distinguish "no data" from "zero".
 *
 * The EVM returns `0x` with success when a call matches no function selector.
 * That is not a zero and not an error — it is the absence of the method.
 */
function isEmptyResult(result: string): boolean {
  return result === '0x' || result === '0x0';
}

/**
 * Decode a single static 32-byte word as a `uint256`.
 *
 * Rejects anything that is not exactly one word, so a truncated or padded
 * response fails closed instead of being partially interpreted.
 */
function decodeUint256(result: string): bigint {
  const body = result.slice(2);
  if (body.length !== 64) {
    throw new ReadOnlyRpcError(
      'MALFORMED',
      `Expected a single 32-byte word, received ${body.length / 2} bytes`,
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(body)) {
    throw new ReadOnlyRpcError('MALFORMED', 'Return data is not valid hex');
  }
  return BigInt(result);
}

/** Decode a single static 32-byte word as a `bool`, rejecting non-0/1 words. */
function decodeBool(result: string): boolean {
  const value = decodeUint256(result);
  if (value === 0n) return false;
  if (value === 1n) return true;
  throw new ReadOnlyRpcError('MALFORMED', `bool return value out of range: ${value.toString()}`);
}

/** Decode a single static 32-byte word as an `address`, rejecting dirty bits. */
function decodeAddress(result: string): `0x${string}` {
  const body = result.slice(2);
  if (body.length !== 64) {
    throw new ReadOnlyRpcError('MALFORMED', 'Expected a single 32-byte address word');
  }
  const high = body.slice(0, 24);
  if (!/^0+$/.test(high)) {
    throw new ReadOnlyRpcError('MALFORMED', 'Address return value has non-zero high bytes');
  }
  return `0x${body.slice(24).toLowerCase()}`;
}

/** Decode a single static 32-byte word as a `bytes4`, taking the leading 4 bytes. */
function decodeBytes4(result: string): `0x${string}` {
  const body = result.slice(2);
  if (body.length !== 64) {
    throw new ReadOnlyRpcError('MALFORMED', 'Expected a single 32-byte bytes4 word');
  }
  const trailing = body.slice(8);
  if (!/^0+$/.test(trailing)) {
    throw new ReadOnlyRpcError('MALFORMED', 'bytes4 return value has non-zero trailing bytes');
  }
  return `0x${body.slice(0, 8).toLowerCase()}`;
}

/**
 * Run one no-argument view that returns a single static word.
 *
 * Encodes with viem (so the selector is derived from the verified ABI rather
 * than hand-written), then decodes with the supplied decoder.
 */
async function readStaticView<T>(
  rpc: EthCallRpc,
  ctx: ReadContext,
  functionName: 'paused' | 'allowedTarget' | 'allowedSelector' | 'maxGasLimitPerTx',
  decode: (result: string) => T,
): Promise<QuotaRead<T>> {
  let data: string;
  try {
    data = encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName,
    });
  } catch {
    // An encoder failure is a RAKSA bug, not a chain fact. Fail closed loudly.
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: `Could not encode ${functionName} call data`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  let result: string;
  try {
    result = await rpc.ethCall({ to: ctx.sponsor, data }, ctx.block.tag);
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }

  if (isEmptyResult(result)) {
    return {
      status: 'UNAVAILABLE',
      kind: 'METHOD_UNAVAILABLE',
      message: `${functionName}() returned no data; the function is not present on ${ctx.sponsor}`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  try {
    return { status: 'OK', value: decode(result), block: ctx.block, sponsor: ctx.sponsor };
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Budget reads
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Read `remainingBudgetWei(account)`.
 *
 * The returned value is the contract's own number. It is never inferred from a
 * wallet balance or a receipt, and a failed read is `null`-valued via the
 * `UNAVAILABLE`/`ERROR` statuses rather than defaulted to zero.
 */
export async function readRemainingBudget(
  rpc: EthCallRpc,
  ctx: ReadContext,
  account: `0x${string}`,
): Promise<QuotaRead<bigint>> {
  let data: string;
  try {
    data = encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName: 'remainingBudgetWei',
      args: [account],
    });
  } catch {
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: 'Could not encode remainingBudgetWei call data',
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  let result: string;
  try {
    result = await rpc.ethCall({ to: ctx.sponsor, data }, ctx.block.tag);
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }

  // `0x` means the selector did not match — NOT a zero budget.
  if (isEmptyResult(result)) {
    return {
      status: 'UNAVAILABLE',
      kind: 'METHOD_UNAVAILABLE',
      message: `remainingBudgetWei(address) returned no data; not present on ${ctx.sponsor}`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  try {
    return {
      status: 'OK',
      value: decodeUint256(result),
      block: ctx.block,
      sponsor: ctx.sponsor,
    };
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }
}

/** Read `granted(account)`. Same zero-vs-unavailable discipline as the budget. */
export async function readGranted(
  rpc: EthCallRpc,
  ctx: ReadContext,
  account: `0x${string}`,
): Promise<QuotaRead<boolean>> {
  let data: string;
  try {
    data = encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName: 'granted',
      args: [account],
    });
  } catch {
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: 'Could not encode granted call data',
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  let result: string;
  try {
    result = await rpc.ethCall({ to: ctx.sponsor, data }, ctx.block.tag);
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }

  if (isEmptyResult(result)) {
    return {
      status: 'UNAVAILABLE',
      kind: 'METHOD_UNAVAILABLE',
      message: `granted(address) returned no data; not present on ${ctx.sponsor}`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  try {
    return { status: 'OK', value: decodeBool(result), block: ctx.block, sponsor: ctx.sponsor };
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Vault / gas-price cap
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Read `vaultStatus()`.
 *
 * This is the AUTHORITATIVE source of the sponsor's gas-price cap:
 * `maxGasPriceWei = registry.maxGasPriceOf(address(this))`. The network's
 * current gas price is a different quantity entirely and is never substituted
 * for it — see {@link inspectGasPriceCap}.
 */
export async function readVaultStatus(
  rpc: EthCallRpc,
  ctx: ReadContext,
): Promise<QuotaRead<VaultStatus>> {
  let data: string;
  try {
    data = encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName: 'vaultStatus',
    });
  } catch {
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: 'Could not encode vaultStatus call data',
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  let result: string;
  try {
    result = await rpc.ethCall({ to: ctx.sponsor, data }, ctx.block.tag);
  } catch (error) {
    return toReadFailure(ctx.sponsor, ctx.block, error);
  }

  if (isEmptyResult(result)) {
    return {
      status: 'UNAVAILABLE',
      kind: 'METHOD_UNAVAILABLE',
      message: `vaultStatus() returned no data; not present on ${ctx.sponsor}`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  // Four static words, 128 bytes, no dynamic tail.
  const body = result.slice(2);
  if (body.length !== 256) {
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: `vaultStatus() returned ${body.length / 2} bytes, expected 128`,
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }

  try {
    return {
      status: 'OK',
      value: {
        lockedWei: BigInt(`0x${body.slice(0, 64)}`),
        maxGasPriceWei: BigInt(`0x${body.slice(64, 128)}`),
        pendingExitWei: BigInt(`0x${body.slice(128, 192)}`),
        exitReadyBlock: BigInt(`0x${body.slice(192, 256)}`),
      },
      block: ctx.block,
      sponsor: ctx.sponsor,
    };
  } catch {
    return {
      status: 'ERROR',
      kind: 'MALFORMED',
      message: 'vaultStatus() return data could not be decoded',
      code: null,
      data: null,
      sponsor: ctx.sponsor,
      block: ctx.block,
    };
  }
}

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
       * The cap could not be read.
       *
       * R7.9: reported as `NOT_AVAILABLE` and NOT substituted with the network
       * gas price, which measures a different thing. An unknown cap is not a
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

/* ────────────────────────────────────────────────────────────────────
 * Snapshot
 * ──────────────────────────────────────────────────────────────────── */

/** Parameters for {@link readChallengeSponsorSnapshot}. */
export interface SnapshotParameters {
  readonly rpc: EthCallRpc;
  /** The sponsor to inspect. Must be the ChallengeSponsor; never substituted. */
  readonly sponsor?: `0x${string}`;
  readonly accounts: readonly {
    readonly label: ChallengeAccountLabel;
    readonly address: `0x${string}`;
  }[];
  /** Expected chain ID, for reporting only. */
  readonly chainId?: bigint;
  /**
   * R8 (optional, additive): a block already pinned by the caller.
   *
   * When supplied, every read in this snapshot is executed against this exact
   * block instead of pinning a fresh one. This is what lets a preflight place
   * the state read and the `checkPayment` preview inside ONE snapshot; without
   * it the two would pin independently and could observe different blocks (the
   * R7.9 observation: snapshot at 34282572, preview at 34282577).
   *
   * When omitted, behaviour is unchanged from R7.9.
   */
  readonly block?: BlockContext;
}

/**
 * Read a complete ChallengeSponsor snapshot at one pinned block.
 *
 * Reads are issued SEQUENTIALLY, not in parallel. That is deliberate: the target
 * endpoint is a public RPC that rate-limits, and a parallel fan-out is how a
 * caller accidentally turns one snapshot into a burst. All reads share a single
 * pinned block tag, so the reported budget and vault state are guaranteed to
 * describe the same moment.
 *
 * The sponsor address is verified against the `challenge` role first. Passing
 * any other sponsor's address throws rather than silently reading the wrong
 * contract.
 */
export async function readChallengeSponsorSnapshot(
  params: SnapshotParameters,
): Promise<ChallengeSponsorSnapshot> {
  const sponsor = resolveSponsorAddress(params.sponsor);

  // Pin the block once; every subsequent read uses this tag. A caller-supplied
  // block is honoured so the caller can share one snapshot across stages.
  const block = params.block ?? (await pinBlock(params.rpc));

  const ctx: ReadContext = {
    sponsor,
    block,
    /*
     * R15.1: the default chain id is derived from `PHAROS_ATLANTIC_CONFIG`
     * rather than restated. It is used to ENCODE the `checkPayment` preview
     * call, so a drifting literal would silently preview against a different
     * chain than the one the rest of the build is bound to.
     */
    chainId: params.chainId ?? BigInt(PHAROS_ATLANTIC_CONFIG.chainId),
  };

  const paused = await readStaticView(params.rpc, ctx, 'paused', decodeBool);
  const allowedTarget = await readStaticView(params.rpc, ctx, 'allowedTarget', decodeAddress);
  const allowedSelector = await readStaticView(params.rpc, ctx, 'allowedSelector', decodeBytes4);
  const maxGasLimitPerTx = await readStaticView(
    params.rpc,
    ctx,
    'maxGasLimitPerTx',
    decodeUint256,
  );
  const vault = await readVaultStatus(params.rpc, ctx);

  const accounts: ChallengeAccountQuota[] = [];
  for (const account of params.accounts) {
    const granted = await readGranted(params.rpc, ctx, account.address);
    const remaining = await readRemainingBudget(params.rpc, ctx, account.address);

    const announcedWei = ANNOUNCED_CHALLENGE_QUOTAS_WEI[account.label];

    accounts.push({
      label: account.label,
      account: account.address,
      sponsor,
      granted,
      remaining,
      remainingPros: remaining.status === 'OK' ? formatPros(remaining.value) : null,
      announcedWei,
      // Only a successful read can match. An unread budget is not a match.
      matchesAnnouncement:
        remaining.status === 'OK' ? remaining.value === announcedWei : null,
    });
  }

  return {
    sponsor,
    chainId: ctx.chainId,
    block,
    paused,
    allowedTarget,
    allowedSelector,
    maxGasLimitPerTx,
    vault,
    accounts,
  };
}

/**
 * Resolve and verify the sponsor address, refusing any substitution.
 *
 * Defaults to the configured ChallengeSponsor. If a caller supplies an address,
 * it must be exactly the ChallengeSponsor's; anything else — including
 * TargetedSponsor — throws `SponsorSubstitutionError`.
 */export function resolveSponsorAddress(candidate?: `0x${string}`): `0x${string}` {
  const canonical = resolveChallengeSponsor().address;

  if (candidate === undefined) return canonical;

  // `assertSponsorRole` is the single anti-substitution gate; reuse it so the
  // rule is enforced in exactly one place.
  assertSponsorRole('challenge', candidate);
  return canonical;
}

/* ────────────────────────────────────────────────────────────────────
 * willPay preview
 * ──────────────────────────────────────────────────────────────────── */

/** Inputs for a sponsorship preview. */
export interface WillPayPreviewInput {
  readonly rpc: EthCallRpc;
  readonly sponsor?: `0x${string}`;
  readonly sender: `0x${string}`;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  /**
   * Field 5 of the `PaymentContext` — the OFFICIAL `effectivePriorityFeePerGas`.
   *
   * For an EOA sender on Atlantic this is the signed `maxPriorityFeePerGas`
   * passed straight through, which is exactly what the official kit does. The
   * name is deliberate: it prevents a caller from believing they are choosing an
   * independent tip when the node treats the value as the effective fee.
   */
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: `0x${string}`;
  readonly value?: bigint;
  readonly data: `0x${string}`;
  readonly payerData?: `0x${string}`;
  readonly chainId?: bigint;
  /**
   * R8 (optional, additive): a block already pinned by the caller.
   *
   * Supplying this makes the preview observe the SAME block as a preceding state
   * read, which is what lets a preflight report a genuinely single-snapshot
   * result. Omitted, behaviour is unchanged from R7.9 (the preview pins its own).
   */
  readonly block?: BlockContext;
}

/**
 * Why a preview produced no decision.
 *
 * R8: surfaced as a separate field so a caller does not have to reverse-engineer
 * the reason from an outcome string. `METHOD_UNAVAILABLE` in particular is a
 * statement about the CONTRACT (the selector is absent), not about the network.
 */
export type PreviewFailureKind =
  | 'METHOD_UNAVAILABLE'
  | 'MALFORMED'
  | 'REVERT'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'RPC_ERROR';

/** A completed preview, with full diagnostic context. */
export interface WillPayPreviewResult {
  readonly outcome: SponsorProbeOutcome;
  readonly sponsor: `0x${string}`;
  readonly sender: `0x${string}`;
  readonly to: `0x${string}`;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly value: bigint;
  readonly nonce: bigint;
  readonly block: BlockContext | null;
  /**
   * R8: the transport/contract reason a preview produced no decision, or `null`
   * when the contract actually answered (approved or declined).
   *
   * Kept distinct from `outcome` so `INCONCLUSIVE` can still be split into its
   * operational causes (`METHOD_UNAVAILABLE` vs `RATE_LIMITED` vs `TIMEOUT`)
   * without changing the R7.9 outcome vocabulary.
   */
  readonly failureKind: PreviewFailureKind | null;
  /** Which contract function produced the decision. */
  readonly method: 'checkPayment';
  /** The exact calldata sent, for auditability. */
  readonly calldata: `0x${string}`;
  /**
   * Whether the call was executed against real state.
   *
   * Always `false`: an `eth_call` is a simulation. It proves nothing about
   * inclusion, and no caller may treat a preview as evidence a transaction was
   * mined.
   */
  readonly included: false;
}

/**
 * Preview what ChallengeSponsor would decide for a call, without signing.
 *
 * ── WHY `checkPayment` AND NOT `willPay` ────────────────────────────────────
 * `willPay` is NOT a view function: on approval it writes
 * `remainingBudgetWei[msg.sender]` and emits `QuotaReserved`. Calling it through
 * `eth_call` would simulate a state mutation. It also returns only a bare
 * `bool`, so a `false` gives no reason at all — an operator could not tell
 * "paused" from "insufficient budget" from "wrong target".
 *
 * `checkPayment` is `view`, returns `(decision, reserveWei, availableWei)`, and
 * is documented in the contract as the preview path that "preflight tools and
 * the starter kit use to explain a decline". It is the authoritative preview.
 *
 * ── WHY A REVERT IS NOT A DECLINE ──────────────────────────────────────────
 * `checkPayment` contains no `revert`. Every policy outcome is a returned enum
 * value. A revert therefore indicates a problem outside the policy logic, and is
 * classified `INCONCLUSIVE` with the raw diagnostic preserved.
 */
export async function previewWillPay(input: WillPayPreviewInput): Promise<WillPayPreviewResult> {
  const sponsor = resolveSponsorAddress(input.sponsor);
  const chainId = input.chainId ?? BigInt(PHAROS_ATLANTIC_CONFIG.chainId);
  const value = input.value ?? 0n;
  const payerData = input.payerData ?? '0x';

  const calldata = encodeCheckPayment({
    chainId,
    sender: input.sender,
    nonce: input.nonce,
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    to: input.to,
    value,
    data: input.data,
    payerData,
  });

  const base = {
    sponsor,
    sender: input.sender,
    to: input.to,
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    value,
    nonce: input.nonce,
    method: 'checkPayment' as const,
    calldata,
    included: false as const,
  };

  // Pin the block so the decision is attributable to a specific state, unless
  // the caller already pinned one (R8: shared preflight snapshot).
  let block: BlockContext;
  try {
    block = input.block ?? (await pinBlock(input.rpc));
  } catch (error) {
    return {
      ...base,
      block: null,
      failureKind: classifyPreviewFailure(error),
      outcome: classifyRpcFailure({ sponsor, error }),
    };
  }

  let result: string;
  try {
    result = await input.rpc.ethCall(
      // `from` is the recovered sender. `checkPayment` does not consult
      // `msg.sender`, but setting it makes the simulation faithful to the
      // transaction that would eventually be sent.
      { from: input.sender, to: sponsor, data: calldata },
      block.tag,
    );
  } catch (error) {
    return {
      ...base,
      block,
      failureKind: classifyPreviewFailure(error),
      outcome: classifyRpcFailure({ sponsor, error }),
    };
  }

  // `0x` from checkPayment means the selector is absent — not "approved".
  if (result === '0x' || result === '0x0') {
    return {
      ...base,
      block,
      failureKind: 'METHOD_UNAVAILABLE',
      outcome: {
        outcome: 'INCONCLUSIVE',
        evidence: false,
        message:
          'checkPayment returned no data; the function is not present at the sponsor address, ' +
          'so no decision can be attributed to it',
        sponsor,
      },
    };
  }

  return {
    ...base,
    block,
    // A contract that answered is never a "failure"; a payload we cannot decode
    // is. The distinction is recorded rather than left to the outcome string.
    failureKind: classifyPreviewOutcome(result as `0x${string}`),
    outcome: classifyCheckPaymentResult({ sponsor, blockNumber: block.number, result: result as `0x${string}` }),
  };
}

/**
 * Whether a non-empty `checkPayment` payload decoded into a real decision.
 *
 * Returns `null` when it did (approved or declined) and `'MALFORMED'` when the
 * bytes did not match `(uint8,uint256,uint256)`. Kept separate from the
 * classifier so the wire value and the interpretability of the wire value stay
 * distinguishable.
 */
function classifyPreviewOutcome(result: `0x${string}`): PreviewFailureKind | null {
  const probe = classifyCheckPaymentResult({ sponsor: '0x' as `0x${string}`, blockNumber: 0n, result });
  return probe.evidence === true ? null : 'MALFORMED';
}

/**
 * Split a preview failure into an operational kind.
 *
 * R8 addition: the R7.9 outcome vocabulary already separated `RATE_LIMITED`,
 * `TIMEOUT` and `RPC_ERROR`, but `INCONCLUSIVE` covered three different
 * situations. Preflight needs to report WHY it could not decide, so this maps
 * the transport's structured `kind` (or the classified outcome) onto a single
 * closed set. It never upgrades a failure into a decision.
 */
function classifyPreviewFailure(error: unknown): PreviewFailureKind {
  // Ask the shared classifier first: it is the ONE place that knows what a
  // revert looks like, and it maps a revert to INCONCLUSIVE.
  const outcome = classifyRpcFailure({ sponsor: '0x' as `0x${string}`, error });

  switch (outcome.outcome) {
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'INCONCLUSIVE':
      // A revert: the contract was reached but its execution did not complete.
      // Distinct from a decode failure, and never a policy decline.
      return 'REVERT';
    default:
      break;
  }

  // Not a revert/timeout/rate limit: fall back to the transport's own kind so a
  // malformed response is not mistaken for an unavailable endpoint.
  if (isReadOnlyRpcError(error) && error.kind === 'MALFORMED') return 'MALFORMED';
  return 'RPC_ERROR';
}

/**
 * Encode the `checkPayment` calldata.
 *
 * Uses the verified ABI components from `sponsor-intelligence.ts`, so the
 * selector and tuple layout are derived from the ABI rather than hand-built.
 * Field 5 is passed under its official name and is NOT reinterpreted here.
 */
function encodeCheckPayment(input: {
  readonly chainId: bigint;
  readonly sender: `0x${string}`;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: `0x${string}`;
  readonly value: bigint;
  readonly data: `0x${string}`;
  readonly payerData: `0x${string}`;
}): `0x${string}` {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'checkPayment',
    args: [
      {
        chainId: input.chainId,
        sender: input.sender,
        nonce: input.nonce,
        gasLimit: input.gasLimit,
        maxFeePerGas: input.maxFeePerGas,
        effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
        calls: [{ to: input.to, value: input.value, data: input.data }],
        payerData: input.payerData,
      },
    ],
  });
}
