/**
 * Verified-sender boundary.
 *
 * The only way to obtain a verified sender is the full pipeline:
 *
 *     envelope bytes
 *       -> canonical RLP decode            (rlp-decoder.ts)
 *       -> 14-field structural decode      (transaction-decoder.ts)
 *       -> frozen static validation        (native-sponsored-transaction/validation.ts)
 *       -> canonical round-trip equality   (transaction-encoder.ts)
 *       -> frozen sender digest            (native-sponsored-transaction/digests.ts)
 *       -> frozen ECDSA recovery           (native-sponsored-transaction/recovery.ts)
 *       -> transaction hash                (transaction-hash.ts)
 *       -> VerifiedSender
 *
 * No public parameter accepts a caller-supplied sender, so a caller cannot
 * assert an identity. Every failure path returns a `VerificationFailure`; the
 * only `VerifiedSender` construction site is the single literal at the end of
 * `verifySenderFromEnvelope`. The result and its nested transaction are
 * deep-frozen before being returned.
 *
 * Payer authorization is deliberately separate: this module never calls
 * `recoverPayer`, never parses `payerData` as a signature, and never builds a
 * `PaymentContext`.
 */

import type {
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
  RlpEncodedBytes,
  ValidationError,
} from '../native-sponsored-transaction/protocol.js';
import { SerializationError } from '../native-sponsored-transaction/protocol.js';
import {
  validateNativeSponsoredTransaction,
} from '../native-sponsored-transaction/validation.js';
import { computeSenderDigest } from '../native-sponsored-transaction/digests.js';
import {
  recoverSender,
  SignatureRecoveryError,
} from '../native-sponsored-transaction/recovery.js';
import type { AdapterErrorCode, SenderVerificationResult, VerificationStage, VerifiedSender } from './types.js';
import { RlpDecodeError, hexToBytes } from './rlp-decoder.js';
import { TransactionDecodeError, decodeNativeSponsoredTransaction } from './transaction-decoder.js';
import {
  CanonicalRoundTripError,
  assertCanonicalRoundTrip,
  encodeNativeSponsoredTransaction,
} from './transaction-encoder.js';
import { computeTransactionHash } from './transaction-hash.js';
import { deepFreeze } from './immutability.js';

/* Failure construction. */

/**
 * Map a thrown error to a `VerificationFailure`. Anything unrecognised becomes
 * `UNEXPECTED_FAILURE` — still a failure, never an escaping exception.
 */
function toFailure(error: unknown, stage: VerificationStage): SenderVerificationResult {
  if (error instanceof RlpDecodeError) {
    return { status: 'INVALID', stage: 'DECODE', code: error.code, reason: error.reason };
  }
  if (error instanceof TransactionDecodeError) {
    return { status: 'INVALID', stage: 'STRUCTURE', code: error.code, reason: error.reason };
  }
  if (error instanceof CanonicalRoundTripError) {
    return { status: 'INVALID', stage: 'STRUCTURE', code: error.code, reason: error.reason };
  }
  if (error instanceof SerializationError) {
    return { status: 'INVALID', stage: 'VALIDATION', code: 'SERIALIZATION_FAILED', reason: error.message };
  }
  if (error instanceof SignatureRecoveryError) {
    // The frozen module distinguishes a range/shape failure from an
    // arithmetically unrecoverable signature. Both are INVALID here, but the
    // code is preserved so a caller can tell them apart.
    return {
      status: 'INVALID',
      stage: 'RECOVERY',
      code: error.code === 'RECOVERY_FAILED' ? 'RECOVERY_FAILED' : 'STATIC_VALIDATION_FAILED',
      reason: `${error.code}: ${error.reason}`,
      details: Array.isArray(error.cause)
        ? (error.cause as readonly ValidationError[])
        : undefined,
    };
  }

  return {
    status: 'INVALID',
    stage,
    code: 'UNEXPECTED_FAILURE',
    reason: error instanceof Error ? error.message : String(error),
  };
}

/* Public API. */

/**
 * Verify the sender of a raw 0x53 envelope.
 *
 * This is the only function that can produce a `VerifiedSender` from bytes.
 * It performs every stage atomically: a caller cannot decode with one payload
 * and recover over another, because it never sees an intermediate value.
 *
 * @param envelope `0x`-prefixed hex 0x53 envelope.
 * @returns `VERIFIED` with the recovered sender, or a typed failure.
 */
export async function verifySenderFromEnvelope(
  envelope: string,
): Promise<SenderVerificationResult> {
  /* Stage 0: cheap framing check, before allocating anything. */
  let bytes: Uint8Array;
  try {
    bytes = hexToBytes(envelope);
  } catch (error) {
    return toFailure(error, 'DECODE');
  }

  if (bytes.length === 0) {
    return {
      status: 'INVALID',
      stage: 'DECODE',
      code: 'EMPTY_INPUT',
      reason: 'envelope is empty',
    };
  }

  /*
   * A non-0x53 type byte is INDETERMINATE, not INVALID. This adapter only
   * implements one transaction type; it makes no claim about whether some
   * other type is valid. Reporting INVALID here would be a false negative
   * about a transaction this module simply does not understand.
   */
  if (bytes[0] !== 0x53) {
    return {
      status: 'INDETERMINATE',
      stage: 'DECODE',
      code: 'UNSUPPORTED_TRANSACTION_TYPE',
      reason: `this adapter implements only type 0x53; received 0x${bytes[0]
        .toString(16)
        .padStart(2, '0')}`,
    };
  }

  /* Stage 1: canonical RLP decode + 14-field structural decode. */
  let transaction: NativeSponsoredTransaction;
  try {
    transaction = decodeNativeSponsoredTransaction(envelope);
  } catch (error) {
    return toFailure(error, 'STRUCTURE');
  }

  /* Stage 2: frozen static validation (ranges, payer non-zero, …). */
  const validation = validateNativeSponsoredTransaction(transaction);
  if (!validation.valid) {
    const blocking = validation.errors.filter((finding) => finding.severity === 'error');
    return {
      status: 'INVALID',
      stage: 'VALIDATION',
      code: 'STATIC_VALIDATION_FAILED',
      reason: `transaction failed static validation: ${blocking
        .map((finding) => `${finding.code}(${finding.field})`)
        .join(', ')}`,
      details: validation.errors,
    };
  }

  /* Stage 3: canonical round-trip — the input IS its own encoding. */
  try {
    assertCanonicalRoundTrip(envelope, transaction);
  } catch (error) {
    return toFailure(error, 'STRUCTURE');
  }

  /* Stage 4: sender digest over the 11-field unsigned payload. */
  let senderDigest: Digest32;
  try {
    senderDigest = computeSenderDigest(transaction);
  } catch (error) {
    return toFailure(error, 'DIGEST');
  }

  /* Stage 5: ECDSA recovery, via the frozen pre-gated primitive. */
  let sender: EthAddress;
  try {
    sender = await recoverSender(transaction);
  } catch (error) {
    return toFailure(error, 'RECOVERY');
  }

  /* Stage 6: transaction hash over the complete verified envelope. */
  let transactionHash: Digest32;
  try {
    transactionHash = computeTransactionHash(envelope);
  } catch (error) {
    return toFailure(error, 'HASH');
  }

  /*
   * The single construction site of `VerifiedSender`, reached only when every
   * stage above succeeded. It is deep-frozen in place before being returned:
   * the result and its whole transaction subtree must not be mutable by a
   * caller. If sealing fails, the result is reported as an `INVALID` failure —
   * a mutable object is never handed out as verified.
   */
  const verified: VerifiedSender = {
    status: 'VERIFIED',
    sender,
    transactionHash,
    senderDigest,
    serialized: envelope as RlpEncodedBytes,
    transaction,
  };

  try {
    deepFreeze(verified, 'verifiedSender');
  } catch (error) {
    /*
     * Unreachable for caller input: every field is produced by this module's
     * own decoder/digest/recovery/hash code. If reached, reporting INVALID is
     * the only safe answer; a mutable or partially sealed verified object is
     * never acceptable.
     */
    return toFailure(
      error instanceof Error
        ? error
        : new Error(`verified sender could not be sealed: ${String(error)}`),
      'VALIDATION',
    );
  }

  return verified;
}

/**
 * Verify the sender of an already-decoded transaction struct. The struct is
 * re-serialized and verified through the same byte-level path, so there is one
 * verification implementation and the result is sealed by the single
 * construction site. The caller's input struct is not frozen.
 *
 * @param transaction A signed 0x53 transaction struct.
 */
export async function verifySenderFromTransaction(
  transaction: NativeSponsoredTransaction,
): Promise<SenderVerificationResult> {
  let envelope: RlpEncodedBytes;
  try {
    envelope = encodeNativeSponsoredTransaction(transaction);
  } catch (error) {
    return toFailure(error, 'VALIDATION');
  }

  return verifySenderFromEnvelope(envelope);
}

/**
 * Type guard narrowing a result to the verified branch.
 */
export function isVerified(
  result: SenderVerificationResult,
): result is Extract<SenderVerificationResult, { status: 'VERIFIED' }> {
  return result.status === 'VERIFIED';
}

/**
 * Stable failure codes, re-exported for callers that branch on `code` without
 * importing the internal error classes.
 */
export type { AdapterErrorCode } from './types.js';
