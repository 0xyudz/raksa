/**
 * LEGACY Phase 2A codec for type 0x53 transactions — NON-CANONICAL.
 *
 * NOT THE SUPPORTED CODEC. Nothing in this module produces or accepts the
 * canonical `0x53 ‖ rlp(14 fields)` envelope that Pharos Atlantic actually
 * uses:
 *
 *   - `encodeSignedSponsoredTransaction` concatenates fields as hex with no
 *     RLP framing, so its output is not a valid 0x53 envelope.
 *   - `decodeSponsoredTransaction` ignores the payload entirely and returns a
 *     placeholder with zeroed fields.
 *   - `calculateSponsoredTransactionHash` hashes a packed concatenation, which
 *     is not `keccak256(TX_TYPE ‖ rlp(fields))`.
 *
 * The authoritative implementation is:
 *   - `raksa/pharos-0x53` — inbound decode, canonical round-trip verification,
 *     transaction hash, sender recovery, and the submission boundary.
 *   - `raksa/native-sponsored` — protocol primitives, encoding, digests,
 *     recovery, and local signing/assembly.
 *
 * These exports are retained only so existing imports keep compiling and keep
 * their current behaviour. They are deprecated and are not repaired here: a
 * correction requires a separately authorised change (see the Phase 2C.2B.1
 * implementation specification, retired from the deployed tree in R20.0 and
 * readable in git history). Do not build new code on this module, and do not
 * feed its output to a node.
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
 * Type-safe builder for type 0x53 transactions.
 *
 * @deprecated Legacy Phase 2A builder. Its shape predates the canonical
 * 14-field 0x53 envelope (it has no access list, no separate max-fee /
 * priority-fee fields, and a single `gasPrice`), so a transaction it builds
 * cannot be encoded into a valid Atlantic envelope. Use the protocol module
 * `raksa/native-sponsored` for canonical 0x53 construction and
 * `raksa/pharos-0x53` for verification. Retained for compatibility only.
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

  /** Set transaction nonce. */
  setNonce(nonce: number): this {
    if (nonce < 0) {
      throw new Error('Nonce must be non-negative');
    }
    this.nonce = nonce;
    return this;
  }

  /** Set gas price. */
  setGasPrice(gasPrice: bigint | string): this {
    const price = typeof gasPrice === 'string' ? BigInt(gasPrice) : gasPrice;
    if (price <= 0n) {
      throw new Error('Gas price must be greater than 0');
    }
    this.gasPrice = price;
    return this;
  }

  /** Set gas limit. */
  setGasLimit(gasLimit: bigint | string): this {
    const limit = typeof gasLimit === 'string' ? BigInt(gasLimit) : gasLimit;
    if (limit < 21000n) {
      throw new Error('Gas limit must be at least 21000');
    }
    this.gasLimit = limit;
    return this;
  }

  /** Set target address, or `undefined` for contract creation. */
  setTo(to: Address | undefined): this {
    if (to !== undefined) {
      this.to = getAddress(to); // Validate checksum
    } else {
      this.to = undefined; // Contract creation
    }
    return this;
  }

  /** Set transaction value (PHRS to send). */
  setValue(value: bigint | string): this {
    const val = typeof value === 'string' ? BigInt(value) : value;
    if (val < 0n) {
      throw new Error('Value must be non-negative');
    }
    this.value = val;
    return this;
  }

  /** Set call data. */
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

  /** Set sponsor/payer. */
  setPayer(payer: Address): this {
    this.payer = getAddress(payer); // Validate checksum
    return this;
  }

  /** Build the unsigned transaction. */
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

  /** Reset builder to initial state. */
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
 * Encode a signed type 0x53 transaction to a hex string.
 *
 * Simplified encoder: `0x53 || nonce || gasPrice || gasLimit || to || value ||
 * data || payer || v || r || s || chainId` as concatenated hex fields.
 *
 * @deprecated NON-CANONICAL. The output is not `0x53 ‖ rlp(14 fields)`; it has
 * no RLP framing and cannot be submitted to Pharos Atlantic. It fails the
 * authoritative verifier (`verifySenderFromEnvelope` in `raksa/pharos-0x53`).
 * Use `raksa/native-sponsored` to encode a real envelope. Retained for
 * compatibility; not repaired here.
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

  // Concatenate fields as hex (not canonical RLP).
  const concatenated = fields.map(f => {
    if (f === '0x') return '';
    return f.slice(2);
  }).join('');

  // Prefix with transaction type
  return ('0x53' + concatenated) as Hex;
}

/**
 * Decode a type 0x53 transaction from a hex string. Simplified decoder that
 * validates the type prefix and returns a placeholder structure.
 *
 * @deprecated NON-CANONICAL and lossy. This function does not read the payload:
 * it checks only that the string starts with `0x53` and returns a placeholder
 * whose fields are zero/empty regardless of input. A decoded value from here is
 * never evidence about the envelope — do not use it to recover a sender, a
 * payer, a nonce or a hash. Use `decodeNativeSponsoredTransaction` in
 * `raksa/pharos-0x53` instead. Retained for compatibility; not repaired here.
 */
export function decodeSponsoredTransaction(encoded: Hex): SponsoredTransaction {
  if (!encoded.startsWith('0x53')) {
    throw new Error('Invalid transaction encoding. Expected to start with 0x53.');
  }

  if (encoded.length < 4) {
    throw new Error('Encoded transaction too short');
  }

  return {
    type: 0x53,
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
 * Calculate the transaction hash for a type 0x53 transaction using the
 * packed encoding of all fields prefixed by the type byte.
 *
 * @deprecated NON-CANONICAL. This hashes `encodePacked(...)`, not
 * `keccak256(TX_TYPE ‖ rlp([field_0 … field_13]))`, so the result is not a
 * Pharos transaction hash and will not match what a node reports. Use
 * `computeTransactionHash` in `raksa/pharos-0x53` instead. Retained for
 * compatibility; not repaired here.
 */
export function calculateSponsoredTransactionHash(tx: SponsoredTransaction): Hex {
  if (tx.type !== 0x53) {
    throw new Error('Invalid transaction type. Expected 0x53.');
  }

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
 * Validate transaction structure.
 *
 * @deprecated Validates the legacy Phase 2A `SponsoredTransaction` shape, not
 * the canonical 14-field 0x53 envelope. A `valid: true` here says nothing about
 * whether an envelope is well-formed or acceptable to Pharos Atlantic; the
 * authoritative structural validation is the static validator reached through
 * `raksa/pharos-0x53`. Retained for compatibility.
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
