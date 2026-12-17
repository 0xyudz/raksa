/**
 * RAKSA — Native Pharos Sponsored Transaction Envelope (type 0x53)
 *
 * Builds the EIP-2718 outer envelope for the Pharos native sponsored
 * transaction:
 *
 *     TX_TYPE ‖ RLP([field_0 … field_13])          TX_TYPE = 0x53
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_1_IMPLEMENTATION_SPECIFICATION.md (revision 2),
 *     Part 1.2 (field table), Part 4.5 (encoding algorithm), Part 5 (fixtures)
 *
 * ── SCOPE ───────────────────────────────────────────────────────────
 * This module does exactly one thing: turn a `NativeSponsoredTransaction`
 * into its canonical serialized bytes. It composes the three lower layers:
 *
 *   protocol.ts          the transaction model (no competing model here)
 *   validation.ts        static field validation
 *   encoding/rlp-primitives.ts   canonical RLP
 *
 * It performs no signing, no key handling, no signature recovery, no digest
 * construction, no hashing, and no network I/O. Signature fields are treated
 * as SUPPLIED INPUT and serialized verbatim.
 *
 * ── WHAT THIS MODULE DELIBERATELY DOES NOT PRODUCE ──────────────────
 * `SerializationOutput` in `protocol.ts` also declares `transactionHash`. That
 * field is intentionally NOT populated here: transaction-hash generation is a
 * separately authorised concern. `serializeNativeSponsoredTransaction` returns
 * the envelope bytes only, so no caller can mistake serialization for hashing
 * or for signature verification.
 *
 * ── TWO DISTINCT ENCODING DOMAINS ───────────────────────────────────
 * 1. The 14-field envelope — RLP. This module.
 * 2. `PaymentContext` — Solidity ABI calldata, selector `0x1e0cf379`.
 *    Never RLP, never part of the payload, and not implemented here.
 *
 * ── THE TYPE BYTE IS NOT RLP ────────────────────────────────────────
 * `0x53` is an EIP-2718 envelope byte prefixed to the RLP output. RLP itself
 * never emits it (list prefixes are `0xc0`–`0xff`). Consequently a full
 * envelope cannot be handed to an RLP decoder without stripping the type byte
 * first — the test suite does exactly that to decode independently.
 *
 * ── INTEGER REPRESENTATION ──────────────────────────────────────────
 * Per the field table, every numeric field — including `r` and `s` — is a
 * *minimal big-endian scalar*, never a fixed-width byte string. Integer zero
 * is therefore the empty string (`0x80`), not the byte `0x00`.
 *
 * `r` and `s` arrive as 32-byte `RawBytes` because that is how a signature is
 * shaped. They are converted to `bigint` and encoded as minimal scalars, which
 * is the representation the specification requires. For the official fixture
 * this is indistinguishable from raw 32-byte encoding, because neither scalar
 * has a leading zero byte — see the note in `scalarToBytes`.
 */

import type {
  AccessListItem,
  NativeSponsoredTransaction,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
  RlpEncodedBytes,
} from '../protocol.js';
import { SerializationError, TX_TYPE } from '../protocol.js';
import { validateNativeSponsoredTransaction, validateUnsigned } from '../validation.js';
import { encodeBytes, encodeInteger, encodeList } from './rlp-primitives.js';

/* ────────────────────────────────────────────────────────────────────
 * Constants
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The EIP-2718 type byte as a hex fragment, derived from `TX_TYPE` so the
 * value is never duplicated as a literal.
 */
const TYPE_BYTE_HEX = TX_TYPE.toString(16).padStart(2, '0');

/** Number of fields in the payload list. */
const FIELD_COUNT = 14;

const HEX_BODY = /^[0-9a-fA-F]*$/;

/* ────────────────────────────────────────────────────────────────────
 * Internal helpers
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Reject a transaction whose static validation produced any `error` finding.
 *
 * Warnings are advisory and never block: they exist precisely for checks that
 * a purely static pass cannot decide, such as whether `payer_data` is an EOA
 * signature (which depends on the payer's account code).
 *
 * The full `ValidationResult` is attached as the error cause so callers get
 * structured, machine-readable findings rather than a formatted string.
 */
function assertValid(
  transaction: unknown,
  operation: string,
  validate: (value: unknown) => { valid: boolean; errors: readonly { code: string; field: string; severity: string }[] },
): void {
  const result = validate(transaction);
  if (result.valid) return;

  const blocking = result.errors.filter((finding) => finding.severity === 'error');
  const summary = blocking.map((finding) => `${finding.code}(${finding.field})`).join(', ');
  throw new SerializationError(
    operation,
    `transaction failed static validation: ${summary}`,
    result,
  );
}

/**
 * Convert a hex byte string to a `bigint` so it can be encoded as a minimal
 * scalar.
 *
 * Note on `r`/`s` width: the specification defines both as uint256 scalars
 * encoded minimally. Converting through `bigint` is therefore correct, and
 * any leading zero byte a caller may have padded on would be dropped — which
 * is the canonical form. The official fixture cannot distinguish this from
 * raw 32-byte encoding because neither scalar begins with a zero byte.
 */
function scalarFromBytes(value: RawBytes, field: string): bigint {
  if (
    typeof value !== 'string' ||
    !value.startsWith('0x') ||
    !HEX_BODY.test(value.slice(2)) ||
    (value.length - 2) % 2 !== 0
  ) {
    throw new SerializationError(
      'scalarFromBytes',
      `${field} must be a 0x-prefixed hex string with an even digit count`,
    );
  }
  return value.length === 2 ? 0n : BigInt(value);
}

/**
 * Encode one EIP-2930 access-list entry.
 *
 *     [ address, [storageKey, …] ]
 *
 * The storage-key list is always a list, even when empty, so an entry is
 * `[addr, []]` rather than `[addr]`.
 */
function encodeAccessListEntry(entry: AccessListItem): RlpEncodedBytes {
  return encodeList([
    encodeBytes(entry.address),
    encodeList(entry.storageKeys.map((key) => encodeBytes(key))),
  ]);
}

/** Encode the access list. An empty list is `0xc0`, which is the valid empty form. */
function encodeAccessList(accessList: readonly AccessListItem[]): RlpEncodedBytes {
  return encodeList(accessList.map(encodeAccessListEntry));
}

/**
 * Build the eleven ALREADY-ENCODED items for fields 0..10.
 *
 * Returning items rather than a framed list lets the full envelope compose
 * them with the three signature fields without re-encoding or re-framing, so
 * there is exactly one definition of each field's representation.
 *
 * These are pre-encoded RLP items: `encodeList` must receive them as-is and
 * must not encode them again.
 */
function unsignedFieldItems(
  transaction: NativeSponsoredTransactionUnsigned,
): RlpEncodedBytes[] {
  return [
    /* 0 */ encodeInteger(transaction.chainId),
    /* 1 */ encodeInteger(transaction.nonce),
    /* 2 */ encodeInteger(transaction.maxPriorityFeePerGas),
    /* 3 */ encodeInteger(transaction.maxFeePerGas),
    /* 4 */ encodeInteger(transaction.gasLimit),
    /* 5 */ encodeBytes(transaction.to ?? '0x'),
    /* 6 */ encodeInteger(transaction.value),
    /* 7 */ encodeBytes(transaction.data),
    /* 8 */ encodeAccessList(transaction.accessList),
    /* 9 */ encodeBytes(transaction.payer),
    /* 10 */ encodeBytes(transaction.payerData),
  ];
}

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Encode fields 0..10 as a single RLP list.
 *
 * This is the unsigned portion of the payload — the exact structure that a
 * `sender_digest` preimage would wrap with the type byte. This function
 * produces the RLP list only; it does not hash anything and does not construct
 * a digest.
 *
 * Accepts `NativeSponsoredTransactionUnsigned`, so it works both for an
 * unsigned transaction and for the unsigned part of a signed one.
 *
 * @throws {SerializationError} when static validation finds an `error`.
 */
export function encodeUnsignedFields(
  transaction: NativeSponsoredTransactionUnsigned,
): RlpEncodedBytes {
  assertValid(transaction, 'encodeUnsignedFields', validateUnsigned);
  return encodeList(unsignedFieldItems(transaction));
}

/**
 * Serialize a complete signed transaction into its EIP-2718 envelope bytes.
 *
 *     serialize(tx) = 0x53 ‖ RLP([field_0 … field_13])
 *
 * The three signature fields are taken as supplied input and encoded in place:
 * `y_parity` as a scalar, `r` and `s` as minimal scalars.
 *
 * The result is deterministic: the function is pure and depends only on its
 * argument, so repeated calls with equal input return identical bytes.
 *
 * Range validity is checked by `validation.ts`; that is NOT authenticity
 * verification. A successful call proves the fields are well formed and
 * canonically encoded. It proves nothing about whether the signature was
 * produced by the claimed sender or whether the payer will honour the charge.
 *
 * @throws {SerializationError} when static validation finds an `error`.
 */
export function serializeNativeSponsoredTransaction(
  transaction: NativeSponsoredTransaction,
): RlpEncodedBytes {
  assertValid(transaction, 'serializeNativeSponsoredTransaction', validateNativeSponsoredTransaction);

  const signature = transaction.senderSignature;

  const items: RlpEncodedBytes[] = [
    ...unsignedFieldItems(transaction),
    /* 11 */ encodeInteger(BigInt(signature.yParity)),
    /* 12 */ encodeInteger(scalarFromBytes(signature.r, 'senderSignature.r')),
    /* 13 */ encodeInteger(scalarFromBytes(signature.s, 'senderSignature.s')),
  ];

  // Defence in depth: the field table fixes the payload at exactly 14 items.
  if (items.length !== FIELD_COUNT) {
    throw new SerializationError(
      'serializeNativeSponsoredTransaction',
      `envelope must contain exactly ${FIELD_COUNT} fields, built ${items.length}`,
    );
  }

  const payload = encodeList(items);
  return `0x${TYPE_BYTE_HEX}${payload.slice(2)}` as RlpEncodedBytes;
}
