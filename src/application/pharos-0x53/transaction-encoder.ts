/**
 * Canonical round-trip verification.
 *
 * Delegates encoding to the frozen `serializeNativeSponsoredTransaction` and
 * requires `re_serialize(decode(bytes)) == bytes`. Any mismatch is a hard
 * failure rather than a silent repair, so a non-canonical encoding that a node
 * would reject can never be verified as a transaction.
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
