/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: verified-sender boundary
 *
 * This is the security boundary of the adapter. It exposes exactly one way to
 * obtain a verified sender, and that way is a full pipeline:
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
 * ── WHAT IS DELIBERATELY ABSENT ─────────────────────────────────────────
 * There is NO parameter named `sender`, `expectedSender`, or `verifiedSender`
 * anywhere in this module's public surface. A caller therefore has no way to
 * assert an identity. This is the structural guarantee that the adapter cannot
 * be used to launder a caller-supplied address into a "verified" one — the
 * mistake `guard.ts` L204-214 documents and refuses to make.
 *
 * ── FAIL-CLOSED BY CONSTRUCTION ─────────────────────────────────────────
 * Every failure path returns a `VerificationFailure`. The only place a
 * `VerifiedSender` is constructed is the single literal at the end of
 * `verifySenderFromEnvelope`, after all stages have succeeded. No catch block
 * returns a success value, and no default initialises one.
 *
 * ── R13.3: THE VERIFIED RESULT IS IMMUTABLE AT RUNTIME ──────────────────
 * That literal is deep-frozen in place before it is returned, so neither the
 * result nor its nested transaction, signature or access list can be altered
 * by a caller. `verifySenderFromTransaction` delegates here, so one seal covers
 * both entry points. If the seal itself fails the result is reported as an
 * `INVALID` failure — a mutable object is never handed out as verified. See
 * `./immutability.ts` for the walk and its classification rules.
 *
 * ── PAYER AUTHORIZATION IS NOT HERE ─────────────────────────────────────
 * This module never calls `recoverPayer`, never parses `payerData` as a
 * signature, and never builds a `PaymentContext`. Sender identity and payer
 * authorization are separate questions; conflating them is what the
 * specification's two distinct digests exist to prevent.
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

/* ────────────────────────────────────────────────────────────────────
 * Failure construction
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Map a thrown error to a `VerificationFailure`.
 *
 * Centralised so every stage reports failures in one shape and so a novel
 * error can never escape as an exception that a caller might mistake for
 * success. Anything unrecognised becomes `UNEXPECTED_FAILURE` — still a
 * failure.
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

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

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
  /* ── Stage 0: cheap framing check, before allocating anything ──────── */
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

  /* ── Stage 1: canonical RLP decode + 14-field structural decode ────── */
  let transaction: NativeSponsoredTransaction;
  try {
    transaction = decodeNativeSponsoredTransaction(envelope);
  } catch (error) {
    return toFailure(error, 'STRUCTURE');
  }

  /* ── Stage 2: frozen static validation (ranges, payer non-zero, …) ─── */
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

  /* ── Stage 3: canonical round-trip — the input IS its own encoding ─── */
  try {
    assertCanonicalRoundTrip(envelope, transaction);
  } catch (error) {
    return toFailure(error, 'STRUCTURE');
  }

  /* ── Stage 4: sender digest over the 11-field unsigned payload ─────── */
  let senderDigest: Digest32;
  try {
    senderDigest = computeSenderDigest(transaction);
  } catch (error) {
    return toFailure(error, 'DIGEST');
  }

  /* ── Stage 5: ECDSA recovery, via the frozen pre-gated primitive ───── */
  let sender: EthAddress;
  try {
    sender = await recoverSender(transaction);
  } catch (error) {
    return toFailure(error, 'RECOVERY');
  }

  /* ── Stage 6: transaction hash over the complete verified envelope ─── */
  let transactionHash: Digest32;
  try {
    transactionHash = computeTransactionHash(envelope);
  } catch (error) {
    return toFailure(error, 'HASH');
  }

  /*
   * The single construction site of `VerifiedSender`. Reached only when every
   * stage above returned normally.
   *
   * ── R13.3: SEAL THE RESULT BEFORE RETURNING IT ────────────────────────
   * This is the ONLY place a `VerifiedSender` is built, and
   * `verifySenderFromTransaction` routes through this function, so sealing here
   * covers BOTH public verification entry points with one change.
   *
   * Before R13.3 the returned object - and, critically, its nested
   * `transaction` - was fully mutable: a caller could rewrite
   * `result.transaction.chainId` or `result.sender` and then hand the object on
   * as "verified". Probe-confirmed. The seal closes that: the result and the
   * whole transaction subtree are frozen in place, preserving every value and
   * the object identity the composition relies on.
   *
   * Sealing is idempotent and touches no value, so canonical encoding is
   * unchanged; the caller's own `envelope` string is unaffected.
   *
   * ── FAIL CLOSED ───────────────────────────────────────────────────────
   * A value this build cannot protect must NOT be reported as a successful
   * verification. The throw is converted into a typed `INVALID` failure below -
   * the same shape every other stage uses - rather than escaping as an
   * exception or (far worse) returning a mutable VERIFIED result. No new result
   * variant is introduced: `SenderVerificationResult` stays a two-state
   * discriminated union with no `default`, so every existing consumer and
   * exhaustive switch keeps working unchanged.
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
     * Unreachable for caller input: every field above is produced by our own
     * decoder/digest/recovery/hash code (hex strings, bigints, arrays of plain
     * objects). If it is ever reached, reporting INVALID is the only safe
     * answer - a mutable or partially sealed "verified" object is exactly the
     * defect R13.3 exists to remove.
     *
     * `UNEXPECTED_FAILURE` is the established fail-closed code for "something
     * unforeseen went wrong"; it is already a member of `AdapterErrorCode`, so
     * no consumer needs to learn a new value.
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
 * Verify the sender of an already-decoded transaction struct.
 *
 * The struct is re-serialized with the frozen encoder and then verified through
 * the same byte-level path as `verifySenderFromEnvelope`. Routing through bytes
 * rather than trusting the struct directly means there is exactly one
 * verification implementation, and a caller cannot pass a struct whose fields
 * do not correspond to any encodable envelope.
 *
 * R13.3: because this delegates, the returned `VerifiedSender` is sealed by
 * `verifySenderFromEnvelope`'s single construction site. There is deliberately
 * NO second sealing call here - one construction site, one seal, both APIs
 * covered. Note that the caller's INPUT struct is not frozen (it is not a
 * returned value and may legitimately be reused); the verified result holds a
 * freshly decoded transaction, not the caller's object.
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
 * Type guard: narrow a result to the verified branch.
 *
 * Provided so callers can branch without repeating the discriminant check, and
 * so a `false` branch provably has no `sender` property.
 */
export function isVerified(
  result: SenderVerificationResult,
): result is Extract<SenderVerificationResult, { status: 'VERIFIED' }> {
  return result.status === 'VERIFIED';
}

/**
 * The adapter's stable failure codes, re-exported for callers that branch on
 * `code` without importing the internal error classes.
 */
export type { AdapterErrorCode } from './types.js';
