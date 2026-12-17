/**
 * RAKSA — Native Sponsored Transaction Signature Recovery (type 0x53)
 *
 * Recovers the sender and EOA payer addresses from their ECDSA signatures, and
 * compares recovered addresses against expected ones.
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_2_0_SIGNATURE_SECURITY_AUDIT.md  (§5–§12)
 *   docs/phase-2c/PHASE_2C_2B_2_0_DIGEST_SPECIFICATION.md  (§3)
 *   docs/phase-2c/PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md (rev 2)  §3
 *
 * ── SCOPE ───────────────────────────────────────────────────────────
 * Recovery only. This module does NOT sign, does NOT hold or request private
 * keys, does NOT broadcast, does NOT touch RPC, and does NOT serialize or hash
 * transactions. Digests come from `digests.ts`.
 *
 * ── ASYNC BY NECESSITY ──────────────────────────────────────────────
 * `viem`'s `recoverAddress` is `async`; it lazily imports `@noble/curves`
 * internally. `@noble/curves` is a TRANSITIVE dependency of `viem`, not a
 * declared project dependency, so importing it directly would be undeclared
 * and would require a manifest change. Every exported function here is
 * therefore `async`.
 *
 * ── RECOVERY IS NOT VALIDATION ──────────────────────────────────────
 * The protocol is explicit: "clients MUST NOT accept a signature merely
 * because it recovers to an address." Two protocol rules are NOT enforced by
 * `viem`, verified empirically against viem@2.58.10:
 *
 *   1. `y_parity ∈ {0,1}` — viem's internal `toRecoveryBit` silently coerces
 *      27 → 0 and 28 → 1. A transaction carrying 28 would recover "fine".
 *   2. Low-s (`s <= n/2`) — viem accepts `s = n/2 + 1` and `s = n - 1`, and
 *      `verifyHash` returns `true` for a high-s signature.
 *
 * Both are enforced here, BEFORE any recovery call, using the B.1.1 validators.
 * A malleated `(r, n-s, 1-y_parity)` twin of a valid signature would otherwise
 * produce a second valid transaction with a different hash for one intent.
 *
 * ── EOA ONLY — CONTRACT PAYERS ARE A DIFFERENT PATH ─────────────────
 * `recoverPayer` applies ONLY when the payer account has EMPTY code.
 *
 * Which authorization path applies is decided by the payer's account code —
 * contextual state that is NOT available here. It MUST NOT be inferred from
 * `payerData` length: a contract payer may legitimately supply 65 bytes of
 * arbitrary contract-specific data that happens to be 65 bytes long. There is
 * also no payer public key to recover to for a contract, and no signature
 * format for contract payers is defined by the protocol.
 *
 * A contract payer authorizes through `ISponsor.willPay(PaymentContext)` — an
 * executed call with state, gas accounting, and a `SELFDESTRUCT` prohibition.
 * That is deliberately NOT implemented here, and this module must never
 * interpret arbitrary contract `payerData` as an ECDSA signature.
 *
 * ── WHAT A SUCCESSFUL RECOVERY PROVES ───────────────────────────────
 * That a signature is arithmetically consistent with a digest and an address.
 * It proves nothing about Atlantic Testnet acceptance, sponsor funding, nonce
 * availability, or whether the payer's account has code.
 */

import { recoverAddress } from 'viem';

import type {
  EthAddress,
  NativeSponsoredTransaction,
  RawBytes,
  YParity,
} from './protocol.js';
import {
  ADDRESS_BYTE_LENGTH,
  EOA_PAYER_DATA_BYTE_LENGTH,
} from './protocol.js';
import type { ValidationError } from './protocol.js';
import {
  hexByteLength,
  isEthAddress,
  isHexString,
  isYParity,
  validateNativeSponsoredTransaction,
  validateSignatureScalars,
  validateUnsigned,
  validateYParity,
} from './validation.js';
import { computePayerDigest, computeSenderDigest } from './digests.js';
import { deepFreeze } from '../pharos-0x53/immutability.js';

/* ────────────────────────────────────────────────────────────────────
 * Errors
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Stable, documented failure codes.
 *
 * Every invalid input path raises `SignatureRecoveryError` with one of these.
 * Callers may branch on `code` without parsing message text.
 */
export type RecoveryErrorCode =
  /** The unsigned payload failed static validation. */
  | 'UNSIGNED_INVALID'
  /** `senderSignature` failed the protocol signature constraints. */
  | 'SENDER_SIGNATURE_INVALID'
  /** `payerData` is not a well-formed 65-byte EOA signature. */
  | 'PAYER_DATA_INVALID'
  /** The expected address argument is not a 20-byte hex address. */
  | 'EXPECTED_ADDRESS_INVALID'
  /** `viem` threw during recovery; treated as invalid, never as "unknown". */
  | 'RECOVERY_FAILED';

/**
 * Raised when recovery cannot proceed on invalid input.
 *
 * Carries no secret material: only codes, field paths, and — for validation
 * failures — the structured `ValidationError` findings as `cause`.
 */
export class SignatureRecoveryError extends Error {
  constructor(
    /** The operation that failed, e.g. `recoverSender`. */
    readonly operation: string,
    /** Stable machine-readable code. */
    readonly code: RecoveryErrorCode,
    /** Why it failed. Never contains secrets. */
    readonly reason: string,
    /** Optional structured cause (validation findings, library error). */
    readonly cause?: unknown,
  ) {
    super(`${operation}: ${reason}`);
    this.name = 'SignatureRecoveryError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Internal helpers
 * ──────────────────────────────────────────────────────────────────── */

/** Summarise blocking validation findings into one deterministic string. */
function summarize(findings: readonly ValidationError[]): string {
  return findings
    .filter((finding) => finding.severity === 'error')
    .map((finding) => `${finding.code}(${finding.field})`)
    .join(', ');
}

/**
 * Reject a transaction whose UNSIGNED payload fails static validation.
 *
 * Used by the payer path, where the sender signature is irrelevant to the
 * digest being checked.
 */
function assertUnsignedValid(transaction: unknown, operation: string): void {
  const result = validateUnsigned(transaction);
  if (result.valid) return;
  throw new SignatureRecoveryError(
    operation,
    'UNSIGNED_INVALID',
    `unsigned payload failed static validation: ${summarize(result.errors)}`,
    result,
  );
}

/**
 * Reject a transaction whose sender signature fails the protocol constraints.
 *
 * Runs the full static pass (unsigned payload + sender signature). This is the
 * mandatory pre-gate that covers `y_parity ∈ {0,1}`, `0 < r,s < n`, and
 * low-s — the two rules `viem` does not enforce plus the range rules it
 * enforces only incidentally.
 *
 * `payerData` findings are WARNINGS by design and never block here: whether
 * `payerData` must be an EOA signature depends on the payer's account code.
 */
function assertSenderSignatureValid(transaction: unknown, operation: string): void {
  const result = validateNativeSponsoredTransaction(transaction);
  if (result.valid) return;
  throw new SignatureRecoveryError(
    operation,
    'SENDER_SIGNATURE_INVALID',
    `sender signature failed static validation: ${summarize(result.errors)}`,
    result,
  );
}

/**
 * Normalise an address to lowercase for comparison.
 *
 * `viem`'s `recoverAddress` returns an EIP-55 CHECKSUMMED address, so a naive
 * `===` against a lowercase expected value fails even when the addresses are
 * identical. Both sides are normalised before every comparison.
 */
function normalizeAddress(address: string): string {
  return address.toLowerCase();
}

/**
 * Validate an expected address argument and return it lowercased.
 *
 * @throws {SignatureRecoveryError} `EXPECTED_ADDRESS_INVALID`.
 */
function requireAddress(value: unknown, field: string, operation: string): EthAddress {
  if (!isEthAddress(value)) {
    throw new SignatureRecoveryError(
      operation,
      'EXPECTED_ADDRESS_INVALID',
      `${field} must be a 0x-prefixed, ${ADDRESS_BYTE_LENGTH}-byte hex address`,
    );
  }
  return value.toLowerCase() as EthAddress;
}

/**
 * Build the 65-byte `r ‖ s ‖ y_parity` signature blob `viem` expects.
 *
 * `r` and `s` are already known to be exactly 32 bytes and `yParity` to be
 * exactly 0 or 1, so the concatenation is exact and the trailing byte can only
 * be `00` or `01`. That matters: `viem` would silently accept `1b`/`1c`
 * (27/28), and we never hand it such a value.
 */
function toSignatureHex(
  r: RawBytes,
  s: RawBytes,
  yParity: YParity,
): RawBytes {
  const parityHex = yParity.toString(16).padStart(2, '0');
  return `0x${r.slice(2).toLowerCase()}${s.slice(2).toLowerCase()}${parityHex}` as RawBytes;
}

/**
 * Call `viem.recoverAddress`, converting any throw into a deterministic error.
 *
 * A library throw is treated as INVALID. It is never "unknown" and never
 * "allow": fail closed.
 */
async function recoverAddressOrThrow(
  digest: RawBytes,
  signature: RawBytes,
  operation: string,
): Promise<EthAddress> {
  try {
    const recovered = await recoverAddress({ hash: digest, signature });
    return normalizeAddress(recovered) as EthAddress;
  } catch (cause) {
    throw new SignatureRecoveryError(
      operation,
      'RECOVERY_FAILED',
      'signature recovery threw; the signature is invalid for this digest',
      cause,
    );
  }
}

/* ────────────────────────────────────────────────────────────────────
 * EOA payerData decoding
 * ──────────────────────────────────────────────────────────────────── */

/** The decoded EOA payer authorization carried in `payerData`. */
export interface EoaPayerSignature {
  /** `r`, exactly 32 bytes, `0 < r < n`. */
  readonly r: RawBytes;
  /** `s`, exactly 32 bytes, `0 < s <= n/2`. */
  readonly s: RawBytes;
  /** `y_parity`, exactly `0` or `1` — never 27/28. */
  readonly yParity: YParity;
}

/**
 * Decode and validate the 65-byte EOA payer signature in `payerData`.
 *
 *     payer_data = r[32] ‖ s[32] ‖ y_parity[1]
 *
 * This is NOT `v ‖ r ‖ s` and NOT `r ‖ s ‖ v`. The trailing byte is a raw
 * `y_parity` byte, not a legacy `v`.
 *
 * ── WHY THIS EXISTS RATHER THAN REUSING `validatePayerData` ─────────
 * `validatePayerData` (B.1.1) deliberately emits WARNINGS, never errors, for a
 * 65-byte blob failing signature constraints — because a contract payer's
 * `payerData` is opaque bytes and only the payer's account code decides the
 * path. That is correct for the STATIC pass and must not be changed.
 *
 * This function is the EOA-path gate: it is called only when the caller has
 * established (by account code) that the payer is an EOA, and it is
 * deliberately strict. It reuses `validateSignatureScalars` and
 * `validateYParity` for the rules, so no second conflicting validator exists.
 *
 * @throws {SignatureRecoveryError} `PAYER_DATA_INVALID`.
 */
export function decodeEoaPayerSignature(
  payerData: unknown,
  operation = 'decodeEoaPayerSignature',
): EoaPayerSignature {
  if (!isHexString(payerData)) {
    throw new SignatureRecoveryError(
      operation,
      'PAYER_DATA_INVALID',
      'payerData must be a 0x-prefixed hex string with an even digit count',
    );
  }

  const byteLength = hexByteLength(payerData);
  if (byteLength !== EOA_PAYER_DATA_BYTE_LENGTH) {
    throw new SignatureRecoveryError(
      operation,
      'PAYER_DATA_INVALID',
      `EOA payerData must be exactly ${EOA_PAYER_DATA_BYTE_LENGTH} bytes; received ${byteLength}`,
    );
  }

  const body = payerData.slice(2);
  const r = `0x${body.slice(0, 64)}` as RawBytes;
  const s = `0x${body.slice(64, 128)}` as RawBytes;
  const parityByte = body.slice(128, 130);
  const yParity = parseInt(parityByte, 16);

  // Reuse the B.1.1 scalar rules with the payer field prefix, so findings name
  // `payerData.r` / `payerData.s` rather than `senderSignature.*`.
  const scalarResult = validateSignatureScalars(r, s, 'payerData');
  if (!scalarResult.valid) {
    throw new SignatureRecoveryError(
      operation,
      'PAYER_DATA_INVALID',
      `payerData signature scalars failed validation: ${summarize(scalarResult.errors)}`,
      scalarResult,
    );
  }

  // Reuse the B.1.1 y_parity rule. `validateYParity` hard-codes its field path
  // to `senderSignature.yParity`, so the finding is re-pointed at `payerData`
  // rather than re-deriving the rule. Same code, correct path.
  if (!isYParity(yParity)) {
    const parityResult = validateYParity(yParity);
    throw new SignatureRecoveryError(
      operation,
      'PAYER_DATA_INVALID',
      `payerData trailing y_parity byte must be 0x00 or 0x01 (never 27/28); received 0x${parityByte}`,
      parityResult,
    );
  }

  return { r, s, yParity };
}

/* ────────────────────────────────────────────────────────────────────
 * Public API — recovery
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Recover the sender address from `(y_parity, r, s)` over `sender_digest`.
 *
 * Pre-gate: full static validation of the unsigned payload and the sender
 * signature. `y_parity` 27/28, zero scalars, out-of-range scalars, high-s, and
 * wrong component widths are all rejected BEFORE `viem` is called.
 *
 * @throws {SignatureRecoveryError} on invalid input or a library throw.
 */
export async function recoverSender(
  transaction: NativeSponsoredTransaction,
): Promise<EthAddress> {
  assertSenderSignatureValid(transaction, 'recoverSender');

  const signature = transaction.senderSignature;
  const digest = computeSenderDigest(transaction);
  const signatureHex = toSignatureHex(signature.r, signature.s, signature.yParity);

  return recoverAddressOrThrow(digest, signatureHex, 'recoverSender');
}

/**
 * Recover the EOA payer address from the 65-byte `payerData` over
 * `payer_digest`.
 *
 * EOA PATH ONLY. Call this only when the payer account is known to have EMPTY
 * code. Contract payers authorize via `willPay(PaymentContext)` and their
 * `payerData` must never be parsed as an ECDSA signature.
 *
 * `sender` is an explicit parameter because `payer_digest` binds the RECOVERED
 * sender, which is not a payload field:
 *
 *     recoverSender(tx) → recoverPayer(tx, sender)
 *
 * @param transaction The transaction supplying the payer-digest fields.
 * @param sender The RECOVERED sender address.
 * @throws {SignatureRecoveryError} on invalid input or a library throw.
 */
export async function recoverPayer(
  transaction: NativeSponsoredTransaction,
  sender: EthAddress,
): Promise<EthAddress> {
  const normalizedSender = requireAddress(sender, 'sender', 'recoverPayer');
  assertUnsignedValid(transaction, 'recoverPayer');

  const { r, s, yParity } = decodeEoaPayerSignature(
    transaction.payerData,
    'recoverPayer',
  );

  const digest = computePayerDigest(transaction, normalizedSender);
  const signatureHex = toSignatureHex(r, s, yParity);

  return recoverAddressOrThrow(digest, signatureHex, 'recoverPayer');
}

/* ────────────────────────────────────────────────────────────────────
 * Public API — verification
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Verify that `expectedSender` signed this transaction.
 *
 * The expected address MUST be supplied: `sender` is not a payload field, so
 * there is nothing inside the transaction to compare against. This is why the
 * function is not `verifySenderSignature(tx)`.
 *
 * Returns `false` for a well-formed signature that recovers to a different
 * address. THROWS for structurally invalid input, so a malformed signature can
 * never be mistaken for a mere mismatch.
 *
 * @throws {SignatureRecoveryError} on invalid input or a library throw.
 */
export async function verifySenderSignature(
  transaction: NativeSponsoredTransaction,
  expectedSender: EthAddress,
): Promise<boolean> {
  const expected = requireAddress(
    expectedSender,
    'expectedSender',
    'verifySenderSignature',
  );
  const recovered = await recoverSender(transaction);
  return recovered === expected;
}

/**
 * Verify that the EOA payer signature in `payerData` recovers to `tx.payer`.
 *
 * EOA PATH ONLY — see `recoverPayer`. Here the expected address IS available
 * inside the payload (field 9), so no extra argument is needed.
 *
 * Returns `false` when the signature recovers to a different address; throws
 * on structurally invalid input.
 *
 * @throws {SignatureRecoveryError} on invalid input or a library throw.
 */
export async function verifyPayerSignature(
  transaction: NativeSponsoredTransaction,
  sender: EthAddress,
): Promise<boolean> {
  const expectedPayer = requireAddress(
    transaction.payer,
    'payer',
    'verifyPayerSignature',
  );
  const recovered = await recoverPayer(transaction, sender);
  return recovered === expectedPayer;
}

/**
 * Run the full EOA sponsorship authorization chain.
 *
 *     sender_digest → recover sender → payer_digest → recover payer
 *
 * Both signatures must be present and valid; `payer == sender` does not waive
 * either one. Returns both recovered addresses so the caller can bind them
 * into a `PaymentContext` later without recomputing.
 *
 * ── THE RESULT IS EVIDENCE, NOT AUTHORIZATION (R13.5) ───────────────
 * This function takes NO expected address and performs NO comparison. It
 * reports what the two signatures recover to; it does NOT assert that either
 * address is the one the caller intended, and it does NOT authorize payment.
 * A caller that needs authorization must compare these values against its own
 * expectations — `verifySenderSignature` / `verifyPayerSignature` do exactly
 * that. Treating the returned pair as a verified authorization is a misuse.
 *
 * The two domains stay separate: the `sender` value is evidence about the
 * sender digest only, and the `payer` value about the payer digest only. Neither
 * implies the other.
 *
 * The returned object is sealed by the shared immutability walker (R13.5), so a
 * caller cannot rewrite a result another caller already observed. A seal failure
 * surfaces as `RECOVERY_FAILED` — never as a successful recovery.
 *
 * EOA PATH ONLY: this asserts nothing about a contract payer.
 *
 * @throws {SignatureRecoveryError} on invalid input, a library throw, or a
 *   failed seal.
 */
export async function recoverBoth(
  transaction: NativeSponsoredTransaction,
): Promise<{ readonly sender: EthAddress; readonly payer: EthAddress }> {
  const sender = await recoverSender(transaction);
  const payer = await recoverPayer(transaction, sender);

  /*
   * R13.5: the result is recovery EVIDENCE, not an authorization claim — it is
   * two recovered addresses, with no expected-address comparison here. It is
   * still a returned value, so a caller mutating it must not change what a
   * previous caller observed. Seal the outer object and both primitives.
   */
  const result = { sender, payer };
  try {
    deepFreeze(result, 'recoverBoth');
  } catch (cause) {
    throw new SignatureRecoveryError(
      'recoverBoth',
      'RECOVERY_FAILED',
      `recovered identities could not be sealed immutably: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      cause,
    );
  }
  return result;
}

/* ────────────────────────────────────────────────────────────────────
 * NOTE ON CONSTANTS
 * `SECP256K1_N` and `SECP256K1_HALF_N` are the authoritative bounds and are
 * exported from `protocol.ts`. They are NOT re-exported here: the module index
 * already exports them, and a second export path would create two names for
 * one constant.
 * ──────────────────────────────────────────────────────────────────── */
