/**
 * RAKSA — Local Signing & Signed Transaction Assembly (type 0x53)
 *
 * Produces a locally signed Pharos native sponsored transaction:
 *
 *     sender_signature = ECDSA(sender_digest, senderKey)      → (y_parity, r, s)
 *     payer_data       = ECDSA(payer_digest,  payerKey)       → r ‖ s ‖ y_parity
 *     envelope         = 0x53 ‖ RLP([field_0 … field_13])
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_2_0_DIGEST_SPECIFICATION.md  (§1–§3)
 *   docs/phase-2c/PHASE_2C_2B_2_0_SIGNATURE_SECURITY_AUDIT.md  (§5–§12)
 *
 * ── SCOPE ───────────────────────────────────────────────────────────
 * LOCAL ONLY. This module signs and assembles. It does NOT broadcast, does not
 * send RPC writes, does not deploy, does not activate wallets, and does not
 * interact with the SponsorRegistry. It performs no network I/O of any kind.
 *
 * ── NO KEY MATERIAL PASSES THROUGH THIS MODULE ──────────────────────
 * No function here accepts, stores, returns, or logs a private key. Signing is
 * delegated to a `DigestSigner` — an object that already holds its own key and
 * exposes only `address` and `sign({ hash })`. Use
 * `digestSignerFromAccount(privateKeyToAccount(pk))` from `viem/accounts`.
 *
 * ── NO DUPLICATION ──────────────────────────────────────────────────
 *   - digests come from `digests.ts`   (`computeSenderDigest`/`computePayerDigest`)
 *   - scalar/low-s/y_parity rules come from `validation.ts`
 *   - envelope bytes come from `encoding/envelope.ts`
 *   - recovery/verification comes from `recovery.ts`
 * Nothing is re-implemented here; this module only sequences those layers.
 *
 * ── VIEM RETURNS LEGACY `v`, NOT `y_parity` ─────────────────────────
 * `LocalAccount.sign({ hash })` returns a 65-byte hex blob whose TRAILING byte
 * is `1b` (27) or `1c` (28) — the legacy `v` encoding — not `00`/`01`. This was
 * verified empirically against viem@2.58.10. Passing that byte through as
 * `y_parity` would produce a protocol-invalid transaction. Every signature is
 * therefore PARSED and NORMALISED to `y_parity ∈ {0,1}` here, and any trailing
 * byte outside {0,1,27,28} is rejected.
 *
 * ── LOW-S IS ENFORCED INDEPENDENTLY ─────────────────────────────────
 * viem signs with `lowS: true`, but that is an implementation detail of the
 * library, not a contract we control. Every produced signature is re-validated
 * with `validateSignatureScalars`, which enforces `0 < r < n`, `0 < s < n`, and
 * `s <= n/2`. A signer that returns a high-s signature is rejected.
 *
 * ── EOA PAYER ONLY ──────────────────────────────────────────────────
 * `signPayerAuthorization` implements the EOA payer path only. A contract payer
 * does NOT sign a digest: it authorizes through
 * `ISponsor.willPay(PaymentContext)`, an executed call with state, gas
 * accounting, and a SELFDESTRUCT prohibition. That is deliberately NOT
 * implemented here. `assertEoaPayerPath` makes the boundary explicit and
 * throws `ContractPayerUnsupportedError` for a payer with code.
 *
 * ── WHAT A SIGNED TRANSACTION DOES NOT PROVE ────────────────────────
 * That any network accepts it. Local assembly proves the bytes are canonically
 * encoded, the digests match the protocol, and both signatures recover to the
 * intended accounts. It proves nothing about Atlantic Testnet acceptance,
 * sponsor funding, nonce availability, or fee sufficiency.
 */

import { recoverAddress } from 'viem';
import type { LocalAccount } from 'viem/accounts';

import type {
  AccessListItem,
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
  SenderSignature,
  YParity,
} from './protocol.js';
import { EOA_PAYER_DATA_BYTE_LENGTH } from './protocol.js';
import {
  hexByteLength,
  isEthAddress,
  isHexString,
  isYParity,
  validateSignatureScalars,
} from './validation.js';
import { computePayerDigest, computeSenderDigest } from './digests.js';
import { serializeNativeSponsoredTransaction } from './encoding/envelope.js';
import { decodeEoaPayerSignature, recoverPayer, recoverSender } from './recovery.js';
import { deepFreeze } from '../pharos-0x53/immutability.js';

/* ────────────────────────────────────────────────────────────────────
 * Errors
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Stable, documented failure codes.
 *
 * Callers may branch on `code` without parsing message text. No message ever
 * contains key material: only addresses, lengths, and field paths.
 */
export type SigningErrorCode =
  /** The supplied signer object is unusable (no address, no sign method). */
  | 'SIGNER_INVALID'
  /** The signer produced something that is not a 65-byte hex signature. */
  | 'SIGNATURE_MALFORMED'
  /** The signature violates the protocol scalar / y_parity / low-s rules. */
  | 'SIGNATURE_INVALID'
  /** Recovery did not yield the expected sender account. */
  | 'SENDER_MISMATCH'
  /** Recovery did not yield the expected payer account. */
  | 'PAYER_MISMATCH'
  /** `unsigned.payer` does not equal the payer signer's address. */
  | 'PAYER_ACCOUNT_MISMATCH'
  /** A contract payer was requested; that path is not implemented. */
  | 'CONTRACT_PAYER_UNSUPPORTED'
  /** The signer threw while signing. */
  | 'SIGNING_FAILED';

/** Raised when signing or assembly cannot proceed. Carries no secrets. */
export class SigningError extends Error {
  constructor(
    /** The operation that failed, e.g. `computeSenderSignature`. */
    readonly operation: string,
    /** Stable machine-readable code. */
    readonly code: SigningErrorCode,
    /** Why it failed. Never contains key material. */
    readonly reason: string,
    /** Optional structured cause (validation findings, library error). */
    readonly cause?: unknown,
  ) {
    super(`${operation}: ${reason}`);
    this.name = 'SigningError';
  }
}

/**
 * Raised when a contract-payer authorization is requested.
 *
 * Separate from `SigningError` so a caller cannot accidentally swallow it as a
 * generic signing failure: a contract payer is not an error condition to retry,
 * it is an unimplemented protocol path.
 */
export class ContractPayerUnsupportedError extends Error {
  constructor(
    /** The operation that refused. */
    readonly operation: string,
    /** Always the literal kind that was requested. */
    readonly payerKind: string,
  ) {
    super(
      `${operation}: contract-payer authorization is not implemented. ` +
        `A payer with non-empty account code authorizes through ` +
        `ISponsor.willPay(PaymentContext), not an ECDSA signature.`,
    );
    this.name = 'ContractPayerUnsupportedError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Signer abstraction
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The minimum a local signer must expose.
 *
 * Structurally satisfied by viem's `LocalAccount` via
 * `digestSignerFromAccount`. Holding the key is the signer's business; this
 * module never sees it.
 */
export interface DigestSigner {
  /** The account address the signer controls. 20 bytes, any hex casing. */
  readonly address: EthAddress;
  /** Sign a 32-byte digest, returning a 65-byte `r ‖ s ‖ v` hex blob. */
  sign(parameters: { readonly hash: Digest32 }): Promise<RawBytes>;
}

/**
 * Adapt a viem `LocalAccount` to `DigestSigner`.
 *
 * `LocalAccount.sign` is optional in viem's types, so this narrows it and
 * fails loudly if the account cannot sign (for example a JSON-RPC account).
 *
 * @throws {SigningError} `SIGNER_INVALID`.
 */
export function digestSignerFromAccount(account: LocalAccount): DigestSigner {
  if (typeof account !== 'object' || account === null) {
    throw new SigningError('digestSignerFromAccount', 'SIGNER_INVALID', 'account must be an object');
  }
  if (!isEthAddress(account.address)) {
    throw new SigningError(
      'digestSignerFromAccount',
      'SIGNER_INVALID',
      'account.address must be a 20-byte hex address',
    );
  }
  if (typeof account.sign !== 'function') {
    throw new SigningError(
      'digestSignerFromAccount',
      'SIGNER_INVALID',
      'account cannot sign; a JSON-RPC account has no local key',
    );
  }
  const sign = account.sign.bind(account);
  return {
    address: account.address,
    sign: async ({ hash }) => (await sign({ hash })) as RawBytes,
  };
}

/* ────────────────────────────────────────────────────────────────────
 * Internal helpers
 * ──────────────────────────────────────────────────────────────────── */

/** Assert a signer is structurally usable. */
function assertSigner(signer: unknown, operation: string): asserts signer is DigestSigner {
  if (typeof signer !== 'object' || signer === null) {
    throw new SigningError(operation, 'SIGNER_INVALID', 'signer must be an object');
  }
  const candidate = signer as Partial<DigestSigner>;
  if (!isEthAddress(candidate.address)) {
    throw new SigningError(
      operation,
      'SIGNER_INVALID',
      'signer.address must be a 20-byte hex address',
    );
  }
  if (typeof candidate.sign !== 'function') {
    throw new SigningError(operation, 'SIGNER_INVALID', 'signer must expose a sign() method');
  }
}

/** Summarise blocking validation findings into one deterministic string. */
function summarize(findings: readonly { code: string; field: string; severity: string }[]): string {
  return findings
    .filter((finding) => finding.severity === 'error')
    .map((finding) => `${finding.code}(${finding.field})`)
    .join(', ');
}

/**
 * Parse a 65-byte `r ‖ s ‖ v` blob into validated `(r, s, yParity)`.
 *
 * ── THE TRAILING BYTE IS NOT y_parity ───────────────────────────────
 * viem emits the legacy `v` (27/28) here, not the EIP-2718 `y_parity` (0/1).
 * Accepting only 0/1 would reject every viem signature; accepting 27/28
 * verbatim would produce a protocol-invalid transaction. Both encodings are
 * therefore decoded to the canonical `y_parity ∈ {0,1}`, and anything else is
 * rejected outright — never coerced.
 *
 * `validateSignatureScalars` then enforces `0 < r < n`, `0 < s < n`, and the
 * EIP-2 low-s rule, with the caller's field prefix so findings name the right
 * field.
 *
 * @throws {SigningError} `SIGNATURE_MALFORMED` or `SIGNATURE_INVALID`.
 */
function parseSignature(
  signatureHex: unknown,
  operation: string,
  fieldPrefix: string,
): SenderSignature {
  if (!isHexString(signatureHex)) {
    throw new SigningError(
      operation,
      'SIGNATURE_MALFORMED',
      'signer returned a value that is not a 0x-prefixed hex string',
    );
  }
  const byteLength = hexByteLength(signatureHex);
  if (byteLength !== EOA_PAYER_DATA_BYTE_LENGTH) {
    throw new SigningError(
      operation,
      'SIGNATURE_MALFORMED',
      `signer must return exactly ${EOA_PAYER_DATA_BYTE_LENGTH} bytes (r ‖ s ‖ v); received ${byteLength}`,
    );
  }

  const body = signatureHex.slice(2);
  const r = `0x${body.slice(0, 64)}` as RawBytes;
  const s = `0x${body.slice(64, 128)}` as RawBytes;
  const trailing = parseInt(body.slice(128, 130), 16);

  // Decode legacy `v` (27/28) and canonical y_parity (0/1) to y_parity.
  const yParity: YParity | null =
    trailing === 0 || trailing === 27 ? 0 : trailing === 1 || trailing === 28 ? 1 : null;

  if (yParity === null || !isYParity(yParity)) {
    throw new SigningError(
      operation,
      'SIGNATURE_INVALID',
      `${fieldPrefix} trailing byte must be 0, 1, 27, or 28; received 0x${body.slice(128, 130)}`,
    );
  }

  // Range + low-s enforcement, reusing the B.1.1 validator.
  const scalarResult = validateSignatureScalars(r, s, fieldPrefix);
  if (!scalarResult.valid) {
    throw new SigningError(
      operation,
      'SIGNATURE_INVALID',
      `${fieldPrefix} failed scalar validation: ${summarize(scalarResult.errors)}`,
      scalarResult,
    );
  }

  return { yParity, r, s };
}

/** Invoke the signer, converting any throw into a deterministic error. */
async function signDigest(
  signer: DigestSigner,
  digest: Digest32,
  operation: string,
): Promise<RawBytes> {
  try {
    return await signer.sign({ hash: digest });
  } catch (cause) {
    throw new SigningError(
      operation,
      'SIGNING_FAILED',
      'signer threw while signing the digest',
      cause,
    );
  }
}

/** Normalise an address for comparison. */
function normalizeAddress(address: string): string {
  return address.toLowerCase();
}

/* ────────────────────────────────────────────────────────────────────
 * Contract payer boundary
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Refuse the contract-payer path explicitly.
 *
 * The payer authorization path is selected by the payer's ACCOUNT CODE, which
 * is contextual state obtained from the chain. This SDK phase cannot read it,
 * so the caller must supply it. When `payerHasCode` is true, no ECDSA
 * signature exists to produce: the contract authorizes by executing
 * `willPay(PaymentContext)`.
 *
 * @throws {ContractPayerUnsupportedError} when `payerHasCode` is true.
 */
export function assertEoaPayerPath(
  payerHasCode: boolean,
  operation = 'assertEoaPayerPath',
): void {
  if (payerHasCode) {
    throw new ContractPayerUnsupportedError(operation, 'contract');
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Sender signing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Sign the sender digest and return the three payload signature fields.
 *
 * Steps:
 *   1. `computeSenderDigest(unsigned)` — reused, never recomputed here.
 *   2. sign via the supplied local account;
 *   3. parse and normalise `v` → `y_parity`, enforcing low-s and scalar ranges;
 *   4. recover the signer from the resulting signature and confirm it matches
 *      the signing account.
 *
 * Step 4 is not redundant: it is the only check that the produced signature is
 * actually consistent with the digest and the claimed address.
 *
 * @throws {SigningError} on any invalid input, signature, or mismatch.
 */
export async function computeSenderSignature(
  unsigned: NativeSponsoredTransactionUnsigned,
  sender: DigestSigner,
): Promise<SenderSignature> {
  assertSigner(sender, 'computeSenderSignature');

  const digest = computeSenderDigest(unsigned);
  const raw = await signDigest(sender, digest, 'computeSenderSignature');
  const signature = parseSignature(raw, 'computeSenderSignature', 'senderSignature');

  // Verify by recovery, reusing the B.2.1 recovery layer end to end.
  const probe: NativeSponsoredTransaction = { ...unsigned, senderSignature: signature };
  const recovered = await recoverSender(probe);

  if (recovered !== normalizeAddress(sender.address)) {
    throw new SigningError(
      'computeSenderSignature',
      'SENDER_MISMATCH',
      `signature recovers to ${recovered}, not the signing account ${normalizeAddress(sender.address)}`,
    );
  }

  return signature;
}

/* ────────────────────────────────────────────────────────────────────
 * EOA payer signing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Sign the EOA payer digest and return the 65-byte `payerData` blob.
 *
 *     payer_data = r[32] ‖ s[32] ‖ y_parity[1]
 *
 * Note the order: `r`, then `s`, then `y_parity`. This is NOT `v ‖ r ‖ s` and
 * NOT `r ‖ s ‖ v`; the trailing byte is a raw `y_parity` byte, normalised from
 * whatever `v` the signer returned.
 *
 * EOA PATH ONLY. Call `assertEoaPayerPath(payerHasCode)` first when the account
 * code is known. `unsigned.payer` must equal the payer signer's address, which
 * is checked — a mismatched payer would produce an authorization that the
 * assembled transaction could never satisfy.
 *
 * @param unsigned The unsigned payload (supplies the payer-digest fields).
 * @param sender The RECOVERED sender address — `payer_digest` binds it.
 * @param payer The local EOA payer account.
 * @throws {SigningError} on invalid input, signature, or mismatch.
 * @throws {ContractPayerUnsupportedError} never — see `assertEoaPayerPath`.
 */
export async function computePayerAuthorization(
  unsigned: NativeSponsoredTransactionUnsigned,
  sender: EthAddress,
  payer: DigestSigner,
): Promise<RawBytes> {
  assertSigner(payer, 'computePayerAuthorization');

  const payerAddress = normalizeAddress(payer.address);
  const declaredPayer = isEthAddress(unsigned.payer)
    ? normalizeAddress(unsigned.payer)
    : null;

  if (declaredPayer === null) {
    throw new SigningError(
      'computePayerAuthorization',
      'PAYER_ACCOUNT_MISMATCH',
      'unsigned.payer must be a 20-byte hex address',
    );
  }
  if (declaredPayer !== payerAddress) {
    throw new SigningError(
      'computePayerAuthorization',
      'PAYER_ACCOUNT_MISMATCH',
      `unsigned.payer is ${declaredPayer} but the payer signer controls ${payerAddress}`,
    );
  }

  const digest = computePayerDigest(unsigned, sender);
  const raw = await signDigest(payer, digest, 'computePayerAuthorization');
  const signature = parseSignature(raw, 'computePayerAuthorization', 'payerData');

  const payerData = `0x${signature.r.slice(2)}${signature.s.slice(2)}${signature.yParity
    .toString(16)
    .padStart(2, '0')}` as RawBytes;

  if (hexByteLength(payerData) !== EOA_PAYER_DATA_BYTE_LENGTH) {
    throw new SigningError(
      'computePayerAuthorization',
      'SIGNATURE_MALFORMED',
      `payerData must be exactly ${EOA_PAYER_DATA_BYTE_LENGTH} bytes`,
    );
  }

  // Verify by recovery. `decodeEoaPayerSignature` re-validates the blob's
  // layout, so a malformed encoding cannot slip through as "recovered fine".
  decodeEoaPayerSignature(payerData, 'computePayerAuthorization');

  const probe: NativeSponsoredTransaction = {
    ...unsigned,
    payerData,
    senderSignature: { yParity: 0, r: `0x${'00'.repeat(32)}`, s: `0x${'00'.repeat(32)}` },
  };
  const recovered = await recoverPayer(probe, sender);

  if (recovered !== payerAddress) {
    throw new SigningError(
      'computePayerAuthorization',
      'PAYER_MISMATCH',
      `payerData recovers to ${recovered}, not the payer account ${payerAddress}`,
    );
  }

  return payerData;
}

/* ────────────────────────────────────────────────────────────────────
 * Assembly
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Verification metadata returned alongside an assembled transaction.
 *
 * `verified` is the literal `true`: the assembly function throws unless BOTH
 * signature checks pass, so a returned result is always fully verified. The
 * type makes that guarantee visible to callers instead of relying on a comment.
 */
export interface SignedTransactionMetadata {
  /** Always `true` — assembly fails closed, so this can never be `false`. */
  readonly verified: true;
  /** The sender recovered from the assembled sender signature. */
  readonly sender: EthAddress;
  /** The EOA payer recovered from the assembled `payerData`. */
  readonly payer: EthAddress;
  /** Byte length of the serialized envelope. */
  readonly byteLength: number;
}

/** A fully signed, verified, serialized sponsored transaction. */
export interface SignedTransactionResult {
  /** The complete 14-field signed transaction. */
  readonly transaction: NativeSponsoredTransaction;
  /** `0x53 ‖ RLP([field_0 … field_13])`. */
  readonly serialized: RawBytes;
  /** Verification metadata. `verified` is always `true` here. */
  readonly metadata: SignedTransactionMetadata;
}

/** Options for {@link signAndAssemble}. */
export interface SignAndAssembleParameters {
  /** The unsigned payload (fields 0..10). */
  readonly transaction: NativeSponsoredTransactionUnsigned;
  /** Local account that signs the sender digest. */
  readonly senderSigner: DigestSigner;
  /** Local EOA account that signs the payer digest. */
  readonly payerSigner: DigestSigner;
  /**
   * The payer's authorization kind. Only `'eoa'` is implemented.
   *
   * Typed as the single literal `'eoa'` so passing `'contract'` is a
   * COMPILE-TIME error. A runtime guard repeats the check for plain-JS callers.
   */
  readonly payerKind?: 'eoa';
}

/* ────────────────────────────────────────────────────────────────────
 * R13.5 — input detachment and result sealing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Copy an access list so the returned transaction never shares a mutable array
 * with caller-owned input.
 *
 * `Object.freeze` changes property ATTRIBUTES, not values, so sealing a result
 * that aliased caller data would freeze the caller's own arrays — a surprising
 * side effect this module must not cause. Every field of an `AccessListItem`
 * (`address`, `storageKeys`) is reconstructed here: `address` is a string and
 * `storageKeys` is a fresh array, so no mutable reference survives.
 */
function detachAccessList(accessList: readonly AccessListItem[]): AccessListItem[] {
  return accessList.map((item) => ({
    address: item.address,
    storageKeys: [...item.storageKeys],
  }));
}

/**
 * Build the returned signed transaction from fresh containers.
 *
 * Primitives and byte strings are copied by value; `accessList` and
 * `senderSignature` are rebuilt so that freezing the result cannot reach back
 * into `signed`, which may hold caller-owned objects.
 */
function detachSignedTransaction(signed: NativeSponsoredTransaction): NativeSponsoredTransaction {
  return {
    ...signed,
    accessList: detachAccessList(signed.accessList),
    senderSignature: {
      yParity: signed.senderSignature.yParity,
      r: signed.senderSignature.r,
      s: signed.senderSignature.s,
    },
  };
}

/**
 * Detach, serialize, and deep-freeze a signed transaction result.
 *
 * Shared by BOTH construction sites so there is exactly one sealing path.
 * Serialization runs on the detached transaction that is actually returned, so
 * the sealed `transaction` and the `serialized` bytes are guaranteed consistent.
 *
 * Any failure here — detachment, encoding, or the immutability walk — is a
 * signing failure. It must never surface as an unhandled exception or as a
 * partially protected "success".
 */
function finalizeSignedTransactionResult(
  operation: string,
  signed: NativeSponsoredTransaction,
  sender: EthAddress,
  payer: EthAddress,
): SignedTransactionResult {
  try {
    const transaction = detachSignedTransaction(signed);
    const serialized = serializeNativeSponsoredTransaction(transaction);
    const result: SignedTransactionResult = {
      transaction,
      serialized,
      metadata: {
        verified: true,
        sender,
        payer,
        byteLength: (serialized.length - 2) / 2,
      },
    };
    deepFreeze(result, 'signedTransactionResult');
    return result;
  } catch (cause) {
    throw new SigningError(
      operation,
      'SIGNING_FAILED',
      `signed transaction result could not be sealed immutably: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      cause,
    );
  }
}

/**
 * Sign both digests, assemble the 14-field transaction, verify, and serialize.
 *
 * ── ORDERING: THE PAYER SIGNS FIRST ─────────────────────────────────
 * The two digests have an apparently circular dependency:
 *
 *   - `payer_digest` binds the sender ADDRESS;
 *   - `sender_digest` binds `payer_data`.
 *
 * The cycle is broken by the fact that the sender's address is already KNOWN —
 * it is the signing account's own address, no recovery required. So:
 *
 *   1. take `senderSigner.address` as the sender identity;
 *   2. sign `payer_digest` (which needs only that address) → `payerData`;
 *   3. sign `sender_digest` over the payload INCLUDING that `payerData`;
 *   4. verify by recovery that step 3 really yields `senderSigner.address`.
 *
 * Signing the sender first and attaching `payerData` afterwards would produce a
 * signature that no longer recovers to the sender, because `payerData` is one
 * of the eleven fields the sender commits to. Recovery in step 4 is the check
 * that catches any such misordering, so it is not redundant.
 *
 * Transaction HASH generation is deliberately NOT performed here: it is a
 * separately authorised concern (see `encoding/envelope.ts`).
 *
 * @throws {SigningError} on any invalid input, signature, or mismatch.
 * @throws {ContractPayerUnsupportedError} if a non-EOA `payerKind` is supplied.
 */
export async function signAndAssemble(
  parameters: SignAndAssembleParameters,
): Promise<SignedTransactionResult> {
  const { transaction, senderSigner, payerSigner } = parameters;

  // Runtime guard mirroring the `'eoa'` literal type, for JS callers.
  if (parameters.payerKind !== undefined && parameters.payerKind !== 'eoa') {
    throw new ContractPayerUnsupportedError('signAndAssemble', String(parameters.payerKind));
  }

  assertSigner(senderSigner, 'signAndAssemble');
  assertSigner(payerSigner, 'signAndAssemble');

  // 1. The sender identity is the signing account's own address — known up
  //    front, so no recovery is needed to break the digest cycle.
  const senderAddress = normalizeAddress(senderSigner.address) as EthAddress;

  // 2. Payer authorization. `payer_digest` binds the sender address, and does
  //    NOT bind `payerData`, so this can be produced before the sender signs.
  const payerData = await computePayerAuthorization(transaction, senderAddress, payerSigner);

  // 3. Sender signature over the payload INCLUDING the final `payerData`.
  const withPayerData: NativeSponsoredTransactionUnsigned = { ...transaction, payerData };
  const senderSignature = await computeSenderSignature(withPayerData, senderSigner);

  const signed: NativeSponsoredTransaction = { ...withPayerData, senderSignature };

  // 4. Verify the sender recovers to the signing account.
  const verifiedSender = await recoverSender(signed);
  if (verifiedSender !== senderAddress) {
    throw new SigningError(
      'signAndAssemble',
      'SENDER_MISMATCH',
      `sender signature recovers to ${verifiedSender}, not the signing account ${senderAddress}`,
    );
  }

  // 5. Verify the payer authorization against the final transaction.
  const payer = await recoverPayer(signed, verifiedSender);
  if (payer !== normalizeAddress(payerSigner.address)) {
    throw new SigningError(
      'signAndAssemble',
      'PAYER_MISMATCH',
      `payerData recovers to ${payer}, not the payer account ${normalizeAddress(payerSigner.address)}`,
    );
  }

  // 6. Detach caller-owned input, serialize, and seal the result. Sealing is
  //    load-bearing: without it metadata.verified and nested fields could be
  //    rewritten after return. Any seal failure is a SigningError, never success.
  return finalizeSignedTransactionResult('signAndAssemble', signed, verifiedSender, payer);
}

/**
 * Assemble and verify a transaction from PRE-COMPUTED signatures.
 *
 * The counterpart to {@link signAndAssemble} for callers that already hold a
 * sender signature and payer authorization (for example, a wallet that signed
 * elsewhere). Performs the same verification and serialization, and throws on
 * any mismatch — it never returns an unverified result.
 *
 * @throws {SigningError} on any invalid input, signature, or mismatch.
 */
export async function assembleSignedTransaction(parameters: {
  readonly transaction: NativeSponsoredTransactionUnsigned;
  readonly senderSignature: SenderSignature;
  readonly payerData: RawBytes;
  readonly expectedSender: EthAddress;
  readonly expectedPayer: EthAddress;
}): Promise<SignedTransactionResult> {
  const { transaction, senderSignature, payerData, expectedSender, expectedPayer } = parameters;

  if (!isEthAddress(expectedSender)) {
    throw new SigningError(
      'assembleSignedTransaction',
      'SENDER_MISMATCH',
      'expectedSender must be a 20-byte hex address',
    );
  }
  if (!isEthAddress(expectedPayer)) {
    throw new SigningError(
      'assembleSignedTransaction',
      'PAYER_MISMATCH',
      'expectedPayer must be a 20-byte hex address',
    );
  }

  const signed: NativeSponsoredTransaction = { ...transaction, senderSignature, payerData };

  const sender = await recoverSender(signed);
  if (sender !== normalizeAddress(expectedSender)) {
    throw new SigningError(
      'assembleSignedTransaction',
      'SENDER_MISMATCH',
      `sender signature recovers to ${sender}, not ${normalizeAddress(expectedSender)}`,
    );
  }

  const payer = await recoverPayer(signed, sender);
  if (payer !== normalizeAddress(expectedPayer)) {
    throw new SigningError(
      'assembleSignedTransaction',
      'PAYER_MISMATCH',
      `payerData recovers to ${payer}, not ${normalizeAddress(expectedPayer)}`,
    );
  }

  // Detach caller-supplied signature/access-list data, serialize, and seal.
  // `senderSignature` may itself be a caller object, so it is rebuilt before
  // the walk freezes the result.
  return finalizeSignedTransactionResult('assembleSignedTransaction', signed, sender, payer);
}

/**
 * Recover a payer address from a raw `payerData` blob without assembling.
 *
 * Exposed for callers that receive a `payerData` blob out of band and need to
 * check it against a known sender before building a transaction.
 *
 * EOA PATH ONLY — never call this on contract `payerData`.
 *
 * @throws {SigningError} on malformed input or a library throw.
 */
export async function recoverPayerFromAuthorization(
  unsigned: NativeSponsoredTransactionUnsigned,
  sender: EthAddress,
  payerData: RawBytes,
): Promise<EthAddress> {
  const decoded = decodeEoaPayerSignature(payerData, 'recoverPayerFromAuthorization');
  const digest = computePayerDigest(unsigned, sender);
  const signatureHex = `0x${decoded.r.slice(2)}${decoded.s.slice(2)}${decoded.yParity
    .toString(16)
    .padStart(2, '0')}` as RawBytes;

  try {
    const recovered = await recoverAddress({ hash: digest, signature: signatureHex });
    return normalizeAddress(recovered) as EthAddress;
  } catch (cause) {
    throw new SigningError(
      'recoverPayerFromAuthorization',
      'SIGNATURE_INVALID',
      'payerData is not a valid signature over the payer digest',
      cause,
    );
  }
}
