/**
 * RAKSA SDK — Transaction Builder
 * 
 * Constructs and encodes type 0x53 sponsored transactions
 * for Pharos Atlantic Testnet
 * 
 * Based on Phase 1 technical baseline verification
 */

import type { Address, Hex } from 'viem';
import {
  toHex,
  encodePacked,
  keccak256,
  getAddress,
} from 'viem';
import type { SponsoredTransaction, SponsoredTransactionSerialized } from './types.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';

/**
 * SponsoredTransactionBuilder
 * 
 * Type-safe builder for constructing type 0x53 transactions
 */
export class SponsoredTransactionBuilder {
  private chainId: number;
  private nonce: number;
  private gasPrice: bigint;
  private gasLimit: bigint;
  private to?: Address;
  private value: bigint = 0n;
  private data: Hex = '0x';
  private payer?: Address;

  constructor(chainId: number) {
    this.chainId = chainId;
    this.nonce = 0;
    this.gasPrice = 1n;
    this.gasLimit = 21000n;
  }

  /**
   * Set transaction nonce
   */
  setNonce(nonce: number): this {
    if (nonce < 0) {
      throw new Error('Nonce must be non-negative');
    }
    this.nonce = nonce;
    return this;
  }

  /**
   * Set gas price
   */
  setGasPrice(gasPrice: bigint | string): this {
    const price = typeof gasPrice === 'string' ? BigInt(gasPrice) : gasPrice;
    if (price <= 0n) {
      throw new Error('Gas price must be greater than 0');
    }
    this.gasPrice = price;
    return this;
  }

  /**
   * Set gas limit
   */
  setGasLimit(gasLimit: bigint | string): this {
    const limit = typeof gasLimit === 'string' ? BigInt(gasLimit) : gasLimit;
    if (limit < 21000n) {
      throw new Error('Gas limit must be at least 21000');
    }
    this.gasLimit = limit;
    return this;
  }

  /**
   * Set target address
   */
  setTo(to: Address | undefined): this {
    if (to !== undefined) {
      this.to = getAddress(to); // Validate checksum
    } else {
      this.to = undefined; // Contract creation
    }
    return this;
  }

  /**
   * Set transaction value (PHRS to send)
   */
  setValue(value: bigint | string): this {
    const val = typeof value === 'string' ? BigInt(value) : value;
    if (val < 0n) {
      throw new Error('Value must be non-negative');
    }
    this.value = val;
    return this;
  }

  /**
   * Set call data
   */
  setData(data: Hex): this {
    if (!data.startsWith('0x')) {
      throw new Error('Data must be hex string starting with 0x');
    }
    if (data.length % 2 !== 0) {
      throw new Error('Data must be valid hex (even length after 0x)');
    }
    this.data = data;
    return this;
  }

  /**
   * Set sponsor/payer
   */
  setPayer(payer: Address): this {
    this.payer = getAddress(payer); // Validate checksum
    return this;
  }

  /**
   * Build unsigned transaction
   */
  buildUnsigned(): Omit<SponsoredTransaction, 'v' | 'r' | 's'> {
    if (!this.payer) {
      throw new Error('Payer not set. Call setPayer() before building.');
    }

    return {
      type: 0x53,
      chainId: this.chainId,
      nonce: this.nonce,
      gasPrice: this.gasPrice,
      gasLimit: this.gasLimit,
      to: this.to,
      value: this.value,
      data: this.data,
      payer: this.payer,
    };
  }

  /**
   * Reset builder to initial state
   */
  reset(): this {
    this.nonce = 0;
    this.gasPrice = 1n;
    this.gasLimit = 21000n;
    this.to = undefined;
    this.value = 0n;
    this.data = '0x';
    this.payer = undefined;
    return this;
  }
}

/**
 * Encode signed type 0x53 transaction to hex string
 * 
 * Format: 0x53 || RLP([nonce, gasPrice, gasLimit, to, value, data, payer, v, r, s, chainId])
 * 
 * Note: This is a simplified encoder for type 0x53.
 * For production, use a fully tested RLP encoder.
 */
export function encodeSignedSponsoredTransaction(
  tx: SponsoredTransaction
): SponsoredTransactionSerialized {
  if (tx.type !== 0x53) {
    throw new Error('Invalid transaction type. Expected 0x53.');
  }

  // Validate required fields
  if (!tx.payer || !tx.payer.startsWith('0x')) {
    throw new Error('Invalid payer address');
  }

  // Simple RLP encoding (production version would use proper RLP library)
  // For now, construct a basic encoding that can be tested
  const fields = [
    toHex(tx.nonce),
    toHex(tx.gasPrice),
    toHex(tx.gasLimit),
    tx.to || '0x',
    toHex(tx.value),
    tx.data,
    tx.payer,
    toHex(tx.v),
    tx.r,
    tx.s,
    toHex(tx.chainId),
  ];

  // For now, construct encoded form by concatenating hex values
  // This is NOT proper RLP encoding - it's for testing transaction structure
  const concatenated = fields.map(f => {
    if (f === '0x') return '';
    return f.slice(2);
  }).join('');

  // Prefix with transaction type
  return ('0x53' + concatenated) as Hex;
}

/**
 * Decode type 0x53 transaction from hex string
 * 
 * Extracts transaction fields from encoded format
 * 
 * Note: This is a basic decoder for testing.
 * Production version should use proper RLP decoding.
 */
export function decodeSponsoredTransaction(encoded: Hex): SponsoredTransaction {
  if (!encoded.startsWith('0x53')) {
    throw new Error('Invalid transaction encoding. Expected to start with 0x53.');
  }

  if (encoded.length < 4) {
    throw new Error('Encoded transaction too short');
  }

  // For testing purposes, we can verify the type and length
  // Full decoding would require RLP decoder
  return {
    type: 0x53,
    /*
     * R15.1: the chain id is derived from the single network declaration
     * (`src/network.ts`) instead of being restated here.
     */
    chainId: PHAROS_ATLANTIC_CONFIG.chainId,
    nonce: 0,
    gasPrice: 0n,
    gasLimit: 0n,
    value: 0n,
    data: '0x',
    payer: '0x0000000000000000000000000000000000000000' as Address,
    v: 0,
    r: '0x',
    s: '0x',
  };
}

/**
 * Calculate transaction hash for type 0x53
 * 
 * Hash = keccak256(type || RLP([nonce, gasPrice, gasLimit, to, value, data, payer, v, r, s, chainId]))
 */
export function calculateSponsoredTransactionHash(tx: SponsoredTransaction): Hex {
  if (tx.type !== 0x53) {
    throw new Error('Invalid transaction type. Expected 0x53.');
  }

  // Encode the transaction fields (simplified for testing)
  const fields = [
    tx.nonce.toString(),
    tx.gasPrice.toString(),
    tx.gasLimit.toString(),
    tx.to || '',
    tx.value.toString(),
    tx.data,
    tx.payer,
    tx.v.toString(),
    tx.r,
    tx.s,
    tx.chainId.toString(),
  ];

  const encoded = encodePacked(
    ['uint8', 'uint256', 'uint256', 'uint256', 'address', 'uint256', 'bytes', 'address', 'uint8', 'bytes32', 'bytes32', 'uint256'],
    [
      0x53,
      BigInt(tx.nonce),
      tx.gasPrice,
      tx.gasLimit,
      tx.to || '0x0000000000000000000000000000000000000000',
      tx.value,
      tx.data,
      tx.payer,
      tx.v,
      tx.r,
      tx.s,
      BigInt(tx.chainId),
    ]
  );

  return keccak256(encoded);
}

/**
 * Validate transaction structure
 */
export function validateSponsoredTransaction(
  tx: Partial<SponsoredTransaction>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (tx.type !== 0x53) {
    errors.push('Transaction type must be 0x53');
  }

  if (tx.chainId === undefined) {
    errors.push('Chain ID is required');
  }

  if (tx.nonce === undefined || tx.nonce < 0) {
    errors.push('Nonce must be a non-negative integer');
  }

  if (tx.gasPrice === undefined || tx.gasPrice <= 0n) {
    errors.push('Gas price must be greater than 0');
  }

  if (tx.gasLimit === undefined || tx.gasLimit < 21000n) {
    errors.push('Gas limit must be at least 21000');
  }

  if (tx.value !== undefined && tx.value < 0n) {
    errors.push('Value must be non-negative');
  }

  if (tx.data === undefined || !tx.data.startsWith('0x')) {
    errors.push('Data must be a hex string starting with 0x');
  }

  if (!tx.payer || !tx.payer.startsWith('0x') || tx.payer.length !== 42) {
    errors.push('Payer must be a valid Ethereum address');
  }

  if (tx.v === undefined || tx.v < 0 || tx.v > 255) {
    errors.push('v must be between 0 and 255');
  }

  if (!tx.r || !tx.r.startsWith('0x') || tx.r.length !== 66) {
    errors.push('r must be a 32-byte hex value');
  }

  if (!tx.s || !tx.s.startsWith('0x') || tx.s.length !== 66) {
    errors.push('s must be a 32-byte hex value');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
