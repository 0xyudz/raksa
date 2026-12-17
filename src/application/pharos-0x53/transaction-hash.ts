/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: transaction hash
 *
 * ── DEFINITION (verified against the official sources, not assumed) ─────
 *
 * The specification's test-vector block states, for the fixture:
 *
 *     signed_transaction = 0x53f8aa…41eb
 *     transaction_hash   = 0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe
 *
 * and the reference implementation computes it as:
 *
 *     hash: ethers.keccak256(rawBytes)
 *
 * where `rawBytes` is the COMPLETE typed envelope `TX_TYPE ‖ rlp(14 fields)`.
 *
 * So the Pharos transaction hash is:
 *
 *     transaction_hash = keccak256( TX_TYPE ‖ rlp([field_0 … field_13]) )
 *
 * ── THIS IS NOT THE ETHEREUM RULE, AND THE DIFFERENCE MATTERS ───────────
 * It is deliberately NOT:
 *   - `keccak256(rlp(unsigned fields))` — that is `sender_digest`'s preimage
 *     shape (and even then the digest is over the 11-field list, not 14);
 *   - `keccak256(type ‖ rlp(unsigned fields))` — that is the *signing* digest,
 *     and it excludes the signature;
 *   - a hash of the payload without the type byte.
 *
 * Including the type byte is what makes the value an EIP-2718 transaction hash.
 * R12.1 confirmed the arithmetic empirically: `keccak256(serialize(tx))`
 * reproduces the fixture's `transaction_hash` exactly. This module simply
 * exposes that as a public function, which the frozen module deliberately does
 * not (`native-sponsored-transaction/index.ts` L11-12: transaction hashing is
 * "separately authorised").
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
