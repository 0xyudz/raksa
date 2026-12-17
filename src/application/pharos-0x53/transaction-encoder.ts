/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: canonical round-trip verifier
 *
 * This module does NOT implement a second RLP encoder. It delegates to the
 * frozen `serializeNativeSponsoredTransaction`, whose output is already proven
 * byte-exact against the official fixture (R12.1, 6/6).
 *
 * ── WHY A ROUND-TRIP CHECK EXISTS AT ALL ────────────────────────────────
 * The decoder has to widen minimal `r`/`s` scalars to 32 bytes so the frozen
 * recovery module can consume them. That widening is lossless in principle,
 * but "in principle" is not a security argument. The check here makes it
 * mechanical:
 *
 *     re_serialize(decode(bytes)) == bytes
 *
 * If that holds, the decoded structure is *exactly* the transaction the bytes
 * describe, and every non-canonical encoding class is rejected at once — a
 * leading-zero integer, a padded scalar, a redundant long-form header, an
 * over-long access list key. The frozen encoder is used as the canonicality
 * oracle, so there is one definition of the wire format, not two.
 *
 * ── WHY REJECT RATHER THAN NORMALISE ────────────────────────────────────
 * A normalising decoder would accept a byte string that a node rejects. RAKSA
 * would then verify a sender for a transaction that can never be included.
 * Every mismatch is therefore a hard failure, never a silent repair.
 */

import type { NativeSponsoredTransaction, RlpEncodedBytes } from '../native-sponsored-transaction/protocol.js';
import { SerializationError } from '../native-sponsored-transaction/protocol.js';
import { serializeNativeSponsoredTransaction } from '../native-sponsored-transaction/encoding/envelope.js';
import type { AdapterErrorCode } from './types.js';
import { bytesToHex, hexToBytes } from './rlp-decoder.js';

/** Raised when re-encoding a decoded transaction does not reproduce the input. */
export class CanonicalRoundTripError extends Error {
  constructor(
    /** Stable machine-readable code. */
    readonly code: AdapterErrorCode,
    /** Human-readable explanation. Never contains secret material. */
    readonly reason: string,
    /** The canonical bytes the frozen encoder produced. */
    readonly canonical: string,
    /** The bytes that were supplied. */
    readonly supplied: string,
  ) {
    super(`roundtrip: ${reason}`);
    this.name = 'CanonicalRoundTripError';
  }
}

/**
 * Assert that `transaction` re-encodes to exactly `envelope`.
 *
 * Compares bytes rather than hex strings so casing can never cause a spurious
 * mismatch, and reports the first differing offset to make a failure
 * diagnosable.
 *
 * @param envelope The original envelope the transaction was decoded from.
 * @param transaction The decoded transaction.
 * @throws {CanonicalRoundTripError} when the encodings differ.
 * @throws {SerializationError} when the frozen encoder rejects the transaction.
 */
export function assertCanonicalRoundTrip(
  envelope: string,
  transaction: NativeSponsoredTransaction,
): RlpEncodedBytes {
  let canonical: RlpEncodedBytes;
  try {
    canonical = serializeNativeSponsoredTransaction(transaction);
  } catch (cause) {
    throw new CanonicalRoundTripError(
      'SERIALIZATION_FAILED',
      `the frozen serializer rejected the decoded transaction: ${
        cause instanceof SerializationError ? cause.message : String(cause)
      }`,
      '',
      envelope,
    );
  }

  const suppliedBytes = hexToBytes(envelope);
  const canonicalBytes = hexToBytes(canonical);

  if (suppliedBytes.length !== canonicalBytes.length) {
    throw new CanonicalRoundTripError(
      'NON_CANONICAL_ENCODING',
      `input is ${suppliedBytes.length} bytes but its canonical encoding is ${canonicalBytes.length}`,
      canonical,
      envelope,
    );
  }

  for (let index = 0; index < suppliedBytes.length; index += 1) {
    if (suppliedBytes[index] !== canonicalBytes[index]) {
      throw new CanonicalRoundTripError(
        'NON_CANONICAL_ENCODING',
        `byte ${index} differs: input 0x${suppliedBytes[index]
          .toString(16)
          .padStart(2, '0')}, canonical 0x${canonicalBytes[index].toString(16).padStart(2, '0')}`,
        canonical,
        envelope,
      );
    }
  }

  return canonical;
}

/**
 * Re-exported so callers do not need to import the frozen module directly to
 * obtain canonical bytes for a struct they already hold.
 */
export function encodeNativeSponsoredTransaction(
  transaction: NativeSponsoredTransaction,
): RlpEncodedBytes {
  return serializeNativeSponsoredTransaction(transaction);
}

/** Convenience: canonical hex for a transaction. */
export function encodeNativeSponsoredTransactionHex(
  transaction: NativeSponsoredTransaction,
): string {
  return bytesToHex(hexToBytes(serializeNativeSponsoredTransaction(transaction)));
}
