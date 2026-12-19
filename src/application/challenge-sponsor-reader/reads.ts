/**
 * Read-only ChallengeSponsor eth_call reads and strict return decoding.
 */

import { encodeFunctionData } from 'viem';

import { CHALLENGE_SPONSOR_READ_ABI, classifyRpcFailure } from '../sponsor-intelligence.js';
import {
  ReadOnlyRpcError,
  isReadOnlyRpcError,
  type BlockContext,
  type EthCallRpc,
} from '../read-only-rpc.js';
import type {
  QuotaRead,
  QuotaReadFailure,
  QuotaReadFailureKind,
  ReadContext,
  VaultStatus,
} from './contracts.js';

/**
 * Classify a thrown transport/decoding error into a {@link QuotaReadFailure}.
 *
 * Uses the transport's structured `kind` when present rather than parsing
 * message text.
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
export function decodeUint256(result: string): bigint {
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
export function decodeBool(result: string): boolean {
  const value = decodeUint256(result);
  if (value === 0n) return false;
  if (value === 1n) return true;
  throw new ReadOnlyRpcError('MALFORMED', `bool return value out of range: ${value.toString()}`);
}

/** Decode a single static 32-byte word as an `address`, rejecting dirty bits. */
export function decodeAddress(result: string): `0x${string}` {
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
export function decodeBytes4(result: string): `0x${string}` {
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
export async function readStaticView<T>(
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

/**
 * Read `remainingBudgetWei(account)`.
 *
 * Returns the contract's own value, never inferred from a wallet balance or
 * receipt. A failed read keeps its `UNAVAILABLE`/`ERROR` status rather than
 * being defaulted to zero.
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

/**
 * Read `vaultStatus()`.
 *
 * This is the authoritative source of the sponsor's gas-price cap
 * (`maxGasPriceWei`). The network's current gas price is a different quantity
 * and is never substituted for it — see {@link inspectGasPriceCap}.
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
