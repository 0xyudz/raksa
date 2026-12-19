/**
 * Transaction hash for type 0x53.
 *
 * The Pharos transaction hash is:
 *
 *     transaction_hash = keccak256(TX_TYPE ‖ rlp([field_0 … field_13]))
 *
 * This is the complete signed typed envelope, not the Ethereum signing digest:
 * it includes the type byte and the signature fields.
 */

import { keccak256 } from 'viem';

import type { Digest32, NativeSponsoredTransaction, RawBytes } from '../native-sponsored-transaction/protocol.js';
import { serializeNativeSponsoredTransaction } from '../native-sponsored-transaction/encoding/envelope.js';
import { hexToBytes } from './rlp-decoder.js';

/**
 * `keccak256` over the complete signed 0x53 envelope.
 *
 * The input is validated as well-formed hex by `hexToBytes`, so a malformed
 * string fails loudly rather than hashing a truncated buffer.
 *
 * @param serialized The complete `0x53 ‖ rlp(14 fields)` envelope.
 * @returns 32-byte transaction hash.
 */
export function computeTransactionHash(serialized: string): Digest32 {
  const bytes = hexToBytes(serialized);
  if (bytes.length === 0) {
    throw new Error('computeTransactionHash: envelope is empty');
  }
  return keccak256(serialized as RawBytes);
}

/**
 * Convenience: hash a transaction struct by serializing it first.
 *
 * Uses the frozen serializer, so the hash is always over the canonical bytes —
 * never over a caller-assembled buffer.
 *
 * @param transaction A statically valid signed transaction.
 */
export function computeTransactionHashOf(transaction: NativeSponsoredTransaction): Digest32 {
  return computeTransactionHash(serializeNativeSponsoredTransaction(transaction));
}
