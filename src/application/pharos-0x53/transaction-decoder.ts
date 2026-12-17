/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: transaction decoder
 *
 * Converts a raw 0x53 envelope into a `NativeSponsoredTransaction`, enforcing
 * the exact 14-field layout from the official specification. This is the stage
 * that turns a neutral RLP tree into protocol meaning.
 *
 * ── FIELD TABLE (specification §Transaction payload) ────────────────────
 *
 *   0  chain_id                  uint64
 *   1  nonce                     uint64
 *   2  max_priority_fee_per_gas  uint64
 *   3  max_fee_per_gas           uint64
 *   4  gas_limit                 uint64
 *   5  to                        20-byte address, or EMPTY for creation
 *   6  value                     uint256
 *   7  data                      bytes
 *   8  access_list               [[address, [storage_key, ...]], ...]
 *   9  payer                     20-byte NON-ZERO address
 *   10 payer_data                bytes
 *   11 y_parity                  0 | 1
 *   12 r                         uint256
 *   13 s                         uint256
 *
 * ── NO FIELD IS EVER SYNTHESISED ────────────────────────────────────────
 * A missing field is an error, never a default. This is the rule that keeps a
 * legacy 11-field `SponsoredTransaction` from being silently "upgraded" into a
 * 0x53 payload: the legacy object has no `accessList`, no `payerData`, and no
 * `maxPriorityFeePerGas`, and this decoder will reject any envelope that does
 * not carry all 14, rather than inventing the difference.
 *
 * ── CANONICALITY OF SCALARS ─────────────────────────────────────────────
 * The specification defines `r` and `s` as uint256 RLP *integers*, encoded
 * minimally — not as fixed 32-byte strings. The reference kit makes the same
 * point (`rlpSignatureScalar` strips leading zeros, and its comment notes that
 * a leading zero "triggers an intermittent node RLP decode rejection").
 *
 * This decoder therefore rejects a `r`/`s` field that is longer than 32 bytes,
 * and re-widens the minimal scalar to 32 bytes for the frozen recovery module,
 * which requires exact 32-byte components. That widening is lossless and is
 * verified by the round-trip equality check in `transaction-encoder.ts`.
 */

import type {
  AccessListItem,
  EthAddress,
  NativeSponsoredTransaction,
  RawBytes,
  YParity,
} from '../native-sponsored-transaction/protocol.js';
import {
  ADDRESS_BYTE_LENGTH,
  STORAGE_KEY_BYTE_LENGTH,
  TX_TYPE,
} from '../native-sponsored-transaction/protocol.js';
import { FIELD_COUNT, FIELD_INDEX } from './types.js';
import type { AdapterErrorCode, RlpItem } from './types.js';
import { bytesToHex, decodeRlp, hexToBytes, RlpDecodeError } from './rlp-decoder.js';

/* ────────────────────────────────────────────────────────────────────
 * Error
 * ──────────────────────────────────────────────────────────────────── */

/** Raised when an RLP tree is not a well-formed 0x53 transaction. */
export class TransactionDecodeError extends Error {
  constructor(
    /** Stable machine-readable code. */
    readonly code: AdapterErrorCode,
    /** Human-readable explanation. Never contains secret material. */
    readonly reason: string,
  ) {
    super(`decode: ${reason}`);
    this.name = 'TransactionDecodeError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Item accessors
 * ──────────────────────────────────────────────────────────────────── */

/** Assert an item is a byte string and return it. */
function expectBytes(item: RlpItem | undefined, field: string): Uint8Array {
  if (item === undefined) {
    throw new TransactionDecodeError('WRONG_FIELD_COUNT', `${field} is missing`);
  }
  if (item.kind !== 'bytes') {
    throw new TransactionDecodeError('UNEXPECTED_LIST', `${field} must be a byte string, not a list`);
  }
  return item.value;
}

/** Assert an item is a list and return it. */
function expectList(item: RlpItem | undefined, field: string): readonly RlpItem[] {
  if (item === undefined) {
    throw new TransactionDecodeError('WRONG_FIELD_COUNT', `${field} is missing`);
  }
  if (item.kind !== 'list') {
    throw new TransactionDecodeError('UNEXPECTED_BYTE_STRING', `${field} must be a list`);
  }
  return item.items;
}

/**
 * Decode a canonical RLP integer from a byte string.
 *
 * Rejects a leading zero byte, which is the canonicality rule that makes the
 * integer encoding unique. The empty string is integer zero.
 */
function expectInteger(item: RlpItem | undefined, field: string): bigint {
  const bytes = expectBytes(item, field);

  if (bytes.length > 0 && bytes[0] === 0x00) {
    throw new TransactionDecodeError(
      'NON_CANONICAL_INTEGER',
      `${field} has a leading zero byte (non-minimal integer encoding)`,
    );
  }

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value;
}

/** Decode a 20-byte address, or `null` when the field is empty (creation). */
function expectAddressOrNull(item: RlpItem | undefined, field: string): EthAddress | null {
  const bytes = expectBytes(item, field);
  if (bytes.length === 0) return null;
  if (bytes.length !== ADDRESS_BYTE_LENGTH) {
    throw new TransactionDecodeError(
      'INVALID_ADDRESS_LENGTH',
      `${field} must be ${ADDRESS_BYTE_LENGTH} bytes or empty; received ${bytes.length}`,
    );
  }
  return bytesToHex(bytes) as EthAddress;
}

/** Decode a mandatory 20-byte address. */
function expectAddress(item: RlpItem | undefined, field: string): EthAddress {
  const bytes = expectBytes(item, field);
  if (bytes.length !== ADDRESS_BYTE_LENGTH) {
    throw new TransactionDecodeError(
      'INVALID_ADDRESS_LENGTH',
      `${field} must be ${ADDRESS_BYTE_LENGTH} bytes; received ${bytes.length}`,
    );
  }
  return bytesToHex(bytes) as EthAddress;
}

/**
 * Decode a signature scalar to exactly 32 bytes.
 *
 * The protocol encodes `r` and `s` as minimal integers. The frozen recovery
 * module requires exact 32-byte components, so a minimal scalar is left-padded
 * back to 32 bytes here. This is lossless: the value is unchanged, and
 * `transaction-encoder.ts` re-encodes it minimally and asserts byte equality
 * with the input, which proves the widening round-trips.
 */
function expectScalar32(item: RlpItem | undefined, field: string): RawBytes {
  const bytes = expectBytes(item, field);

  if (bytes.length > 32) {
    throw new TransactionDecodeError(
      'INVALID_SIGNATURE_SCALAR',
      `${field} is ${bytes.length} bytes; a uint256 scalar cannot exceed 32`,
    );
  }
  if (bytes.length > 0 && bytes[0] === 0x00) {
    throw new TransactionDecodeError(
      'NON_CANONICAL_INTEGER',
      `${field} has a leading zero byte (non-minimal integer encoding)`,
    );
  }
  if (bytes.length === 0) {
    // Zero is a syntactically valid RLP integer but an invalid scalar. It is
    // left for the frozen validator to reject with its own precise code, so
    // the failure is reported consistently whether the input arrived as bytes
    // or as a struct. Widening zero to 32 zero bytes is the faithful reading.
    return `0x${'00'.repeat(32)}` as RawBytes;
  }

  const padded = new Uint8Array(32);
  padded.set(bytes, 32 - bytes.length);
  return bytesToHex(padded) as RawBytes;
}

/** Decode the EIP-2930 access list. */
function expectAccessList(item: RlpItem | undefined): readonly AccessListItem[] {
  const entries = expectList(item, 'accessList');
  const result: AccessListItem[] = [];

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry.kind !== 'list') {
      throw new TransactionDecodeError(
        'INVALID_ACCESS_LIST_STRUCTURE',
        `accessList[${index}] must be a list`,
      );
    }
    if (entry.items.length !== 2) {
      throw new TransactionDecodeError(
        'INVALID_ACCESS_LIST_STRUCTURE',
        `accessList[${index}] must have exactly 2 elements; received ${entry.items.length}`,
      );
    }

    const addressBytes = expectBytes(entry.items[0], `accessList[${index}].address`);
    if (addressBytes.length !== ADDRESS_BYTE_LENGTH) {
      throw new TransactionDecodeError(
        'INVALID_ADDRESS_LENGTH',
        `accessList[${index}].address must be ${ADDRESS_BYTE_LENGTH} bytes; received ${addressBytes.length}`,
      );
    }

    const keyItems = expectList(entry.items[1], `accessList[${index}].storageKeys`);
    const storageKeys: RawBytes[] = [];
    for (let keyIndex = 0; keyIndex < keyItems.length; keyIndex += 1) {
      const keyBytes = expectBytes(keyItems[keyIndex], `accessList[${index}].storageKeys[${keyIndex}]`);
      if (keyBytes.length !== STORAGE_KEY_BYTE_LENGTH) {
        throw new TransactionDecodeError(
          'INVALID_STORAGE_KEY_LENGTH',
          `accessList[${index}].storageKeys[${keyIndex}] must be ${STORAGE_KEY_BYTE_LENGTH} bytes; received ${keyBytes.length}`,
        );
      }
      storageKeys.push(bytesToHex(keyBytes) as RawBytes);
    }

    result.push({
      address: bytesToHex(addressBytes) as EthAddress,
      storageKeys,
    });
  }

  return result;
}

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Decode raw envelope bytes into a `NativeSponsoredTransaction`.
 *
 * Stages, in order:
 *   1. Type byte must be `TX_TYPE` (0x53).
 *   2. The remaining bytes must be one canonical RLP list.
 *   3. That list must contain exactly 14 items.
 *   4. Each item must match its field's declared shape.
 *
 * Integer *range* checks (uint64 bounds, `0 < r,s < n`, low-S, non-zero payer)
 * are deliberately NOT duplicated here. They live in the frozen
 * `validateNativeSponsoredTransaction`, which the caller must run next. Keeping
 * one definition of each rule is what prevents the two from drifting apart.
 *
 * @param envelope `0x`-prefixed hex envelope.
 * @throws {RlpDecodeError} on malformed or non-canonical RLP.
 * @throws {TransactionDecodeError} on a wrong type byte, field count, or shape.
 */
export function decodeNativeSponsoredTransaction(envelope: string): NativeSponsoredTransaction {
  const bytes = hexToBytes(envelope);

  if (bytes.length === 0) {
    throw new TransactionDecodeError('EMPTY_INPUT', 'envelope is empty');
  }

  // ── Stage 1: EIP-2718 type byte ──────────────────────────────────────
  const typeByte = bytes[0];
  if (typeByte !== TX_TYPE) {
    throw new TransactionDecodeError(
      'UNSUPPORTED_TRANSACTION_TYPE',
      `expected type byte 0x${TX_TYPE.toString(16)}, received 0x${typeByte.toString(16).padStart(2, '0')}`,
    );
  }

  // ── Stage 2: the payload must be exactly one canonical RLP list ──────
  const payloadBytes = bytes.subarray(1);
  if (payloadBytes.length === 0) {
    throw new TransactionDecodeError('TRUNCATED_INPUT', 'envelope has a type byte but no payload');
  }

  const root = decodeRlp(payloadBytes);
  if (root.kind !== 'list') {
    throw new TransactionDecodeError('UNEXPECTED_BYTE_STRING', '0x53 payload must be an RLP list');
  }

  // ── Stage 3: exact field count, checked BEFORE any indexing ──────────
  if (root.items.length !== FIELD_COUNT) {
    throw new TransactionDecodeError(
      'WRONG_FIELD_COUNT',
      `payload must contain exactly ${FIELD_COUNT} fields; received ${root.items.length}`,
    );
  }

  // ── Stage 4: per-field shape ─────────────────────────────────────────
  const items = root.items;

  const yParityValue = expectInteger(items[FIELD_INDEX.yParity], 'yParity');
  if (yParityValue !== 0n && yParityValue !== 1n) {
    throw new TransactionDecodeError(
      'INVALID_YPARITY',
      `yParity must be 0 or 1 (never 27/28); received ${yParityValue.toString()}`,
    );
  }

  return {
    chainId: expectInteger(items[FIELD_INDEX.chainId], 'chainId'),
    nonce: expectInteger(items[FIELD_INDEX.nonce], 'nonce'),
    maxPriorityFeePerGas: expectInteger(items[FIELD_INDEX.maxPriorityFeePerGas], 'maxPriorityFeePerGas'),
    maxFeePerGas: expectInteger(items[FIELD_INDEX.maxFeePerGas], 'maxFeePerGas'),
    gasLimit: expectInteger(items[FIELD_INDEX.gasLimit], 'gasLimit'),
    to: expectAddressOrNull(items[FIELD_INDEX.to], 'to'),
    value: expectInteger(items[FIELD_INDEX.value], 'value'),
    data: bytesToHex(expectBytes(items[FIELD_INDEX.data], 'data')) as RawBytes,
    accessList: expectAccessList(items[FIELD_INDEX.accessList]),
    payer: expectAddress(items[FIELD_INDEX.payer], 'payer'),
    payerData: bytesToHex(expectBytes(items[FIELD_INDEX.payerData], 'payerData')) as RawBytes,
    senderSignature: {
      yParity: Number(yParityValue) as YParity,
      r: expectScalar32(items[FIELD_INDEX.r], 'r'),
      s: expectScalar32(items[FIELD_INDEX.s], 's'),
    },
  };
}
