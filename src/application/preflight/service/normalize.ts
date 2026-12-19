/**
 * Preflight request validation and normalization.
 */

import type { Address, Hex } from 'viem';
import type { PreflightRequest } from './types.js';

export interface NormalizedInput {
  readonly chainId: number;
  readonly nonce: number;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
  readonly sender: Address;
  readonly payer: Address;
  readonly selector: Hex | null;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX_RE = /^0x[0-9a-fA-F]*$/;

/**
 * Validate the parts of a request that no existing engine checks.
 *
 * This runs BEFORE the Policy Engine and the Guard. A failure here is a
 * definitive DECLINED (`INPUT_INVALID`): the request is malformed, so there is
 * nothing for the chain to answer. That is a developer error, not an
 * infrastructure condition, so it must not be INCONCLUSIVE.
 */
export function normalizeInput(
  request: PreflightRequest,
): { ok: true; value: NormalizedInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (!Number.isInteger(request.chainId) || request.chainId <= 0) {
    errors.push('chainId must be a positive integer');
  }

  const nonce = typeof request.nonce === 'bigint' ? Number(request.nonce) : request.nonce;
  if (!Number.isInteger(nonce) || nonce < 0) {
    errors.push('nonce must be a non-negative integer');
  }

  if (typeof request.gasLimit !== 'bigint' || request.gasLimit <= 0n) {
    errors.push('gasLimit must be a positive bigint');
  }

  if (typeof request.maxFeePerGas !== 'bigint' || request.maxFeePerGas <= 0n) {
    errors.push('maxFeePerGas must be a positive bigint');
  }

  const priorityFee = request.maxPriorityFeePerGas ?? 0n;
  if (typeof priorityFee !== 'bigint' || priorityFee < 0n) {
    errors.push('maxPriorityFeePerGas must be a non-negative bigint');
  }

  if (typeof request.to !== 'string' || !ADDRESS_RE.test(request.to)) {
    errors.push('to must be a 0x-prefixed 20-byte address');
  }

  if (request.value !== undefined && (typeof request.value !== 'bigint' || request.value < 0n)) {
    errors.push('value must be a non-negative bigint when supplied');
  }

  if (typeof request.data !== 'string' || !HEX_RE.test(request.data) || request.data.length % 2 !== 0) {
    errors.push('data must be an even-length 0x-prefixed hex string');
  }

  if (typeof request.sender !== 'string' || !ADDRESS_RE.test(request.sender)) {
    errors.push('sender must be a 0x-prefixed 20-byte address (a public address, never a key)');
  }

  if (request.payer !== undefined && (typeof request.payer !== 'string' || !ADDRESS_RE.test(request.payer))) {
    errors.push('payer must be a 0x-prefixed 20-byte address when supplied');
  }

  if (request.sponsor !== undefined && (typeof request.sponsor !== 'string' || !ADDRESS_RE.test(request.sponsor))) {
    errors.push('sponsor must be a 0x-prefixed 20-byte address when supplied');
  }

  if (request.sponsorRole !== 'faucet' && request.sponsorRole !== 'challenge' && request.sponsorRole !== 'targeted') {
    errors.push("sponsorRole must be one of 'faucet' | 'challenge' | 'targeted'");
  }

  if (errors.length > 0) return { ok: false, errors };

  const data = request.data;
  const selector = data.length >= 10 ? (data.slice(0, 10) as Hex) : null;

  return {
    ok: true,
    value: {
      chainId: request.chainId,
      nonce,
      gasLimit: request.gasLimit,
      maxFeePerGas: request.maxFeePerGas,
      effectivePriorityFeePerGas: priorityFee,
      to: request.to,
      value: request.value ?? 0n,
      data,
      sender: request.sender,
      payer: request.payer ?? request.sender,
      selector,
    },
  };
}
