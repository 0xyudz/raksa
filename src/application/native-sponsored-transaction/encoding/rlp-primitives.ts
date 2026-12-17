/**
 * RAKSA — Canonical RLP Primitives
 *
 * Generic, deterministic, synchronous RLP encoding primitives for the Pharos
 * sponsored transaction (type 0x53) envelope.
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_1_IMPLEMENTATION_SPECIFICATION.md (revision 2), Part 4
 *   docs/phase-2c/PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md (revision 2), §4.3
 *
 * ── SCOPE ───────────────────────────────────────────────────────────
 * This module knows nothing about Pharos, RPC, transactions, signatures, or
 * the 14-field envelope. It encodes three things and nothing else:
 *
 *   - byte strings      `encodeBytes`
 *   - unsigned integers `encodeInteger` / `toMinimalBytes`
 *   - lists of already-encoded items `encodeList`
 *
 * The 14-field transaction envelope belongs to Phase 2C.2B.1.3.
 *
 * ── WHY viem IS NOT SUFFICIENT ON ITS OWN ───────────────────────────
 * The installed `viem@2.58.10` `toRlp` is a correct *byte-string* encoder, but
 * it has three properties that make it unsafe as a drop-in for this protocol.
 * Each was verified empirically against the installed package:
 *
 * 1. HEX IS A BYTE STRING, NEVER AN INTEGER.
 *      toRlp('0x')   === '0x80'   (empty string — correct for integer zero)
 *      toRlp('0x00') === '0x00'   (one raw byte — NOT integer zero)
 *    Passing `0x00` for integer zero yields a 1-byte protocol violation that
 *    still looks like valid hex. Therefore `encodeInteger` MUST convert the
 *    bigint to minimal big-endian bytes first. That conversion lives here.
 *
 * 2. ODD-LENGTH HEX IS SILENTLY LEFT-PADDED.
 *      toRlp('0x1')   === '0x01'
 *      toRlp('0xabc') === '0x820abc'
 *    Silent coercion hides caller bugs, so `encodeBytes` rejects odd-length
 *    input instead of inheriting the behaviour.
 *
 * 3. LISTS ARE RE-ENCODED AS BYTE STRINGS.
 *      toRlp(['0x80']) === '0xc28180'   (0x80 treated as a *value*, not RLP)
 *    A list of already-encoded RLP items cannot be passed to `toRlp` without
 *    double encoding. `encodeList` therefore performs its own list framing,
 *    which is the only correct way to compose encoded items.
 *
 * Byte-string framing is delegated to viem; list framing is implemented here
 * and cross-checked against viem in the test suite.
 *
 * ── COMPOSITION CONTRACT (read this before calling encodeList) ───────
 * `encodeList` takes items that are ALREADY RLP-ENCODED. It concatenates
 * their bodies and prepends one list header. It does NOT encode values.
 *
 *   encodeList([encodeInteger(0n)])              -> '0xc180'   (correct)
 *   encodeList([encodeBytes('0x00')])            -> '0xc100'   (correct)
 *   toRlp(['0x80'])                              -> '0xc28180' (WRONG)
 *
 * Feed `encodeList` the output of `encodeInteger` / `encodeBytes` /
 * `encodeList` — never raw values.
 */

import type { RawBytes, RlpEncodedBytes } from '../protocol.js';
import { toRlp } from 'viem';

/* ────────────────────────────────────────────────────────────────────
 * Errors
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Raised when a value cannot be canonically RLP-encoded.
 *
 * Distinct from `SerializationError` (which covers whole-envelope concerns):
 * this is the primitive layer. Messages never contain secret material.
 */
export class RlpEncodingError extends Error {
  constructor(
    /** The primitive that failed, e.g. `encodeInteger`. */
    readonly operation: string,
    /** Why it failed. */
    readonly reason: string,
  ) {
    super(`${operation}: ${reason}`);
    this.name = 'RlpEncodingError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Constants
 * ──────────────────────────────────────────────────────────────────── */

/** Short-form payload ceiling. Payloads up to this length use a 1-byte header. */
const SHORT_LENGTH_MAX = 55;

/** Byte-string short header offset. */
const STRING_SHORT_OFFSET = 0x80;

/** Byte-string long header offset. */
const STRING_LONG_OFFSET = 0xb7;

/** List short header offset. */
const LIST_SHORT_OFFSET = 0xc0;

/** List long header offset. */
const LIST_LONG_OFFSET = 0xf7;

/**
 * Largest payload accepted, matching viem's internal limit.
 *
 * A larger list would require a 5-byte length field, which viem rejects. We
 * reject it earlier with a clear error instead of surfacing viem's
 * "Length is too large." from deep inside the encoder.
 */
const MAX_PAYLOAD_BYTES = 0xffffffff;

const HEX_BODY = /^[0-9a-fA-F]*$/;

/* ────────────────────────────────────────────────────────────────────
 * Internal helpers
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Render a payload length as minimal, even-length big-endian hex.
 *
 * Delegates the byte representation to `toMinimalBytes` so there is exactly
 * one definition of "minimal big-endian" in this module. The safe-integer
 * guard stays here because payload lengths arrive as `number`, not `bigint`.
 */
function integerToBigEndianHex(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RlpEncodingError(
      'integerToBigEndianHex',
      `expected a non-negative safe integer, received ${String(value)}`,
    );
  }
  return toMinimalBytes(BigInt(value));
}

/** Byte length of a validated `0x`-prefixed, even-length hex string. */
function byteLengthOf(hex: string): number {
  return (hex.length - 2) / 2;
}

/**
 * Assert that `value` is a well-formed byte string.
 *
 * Rejects: non-strings, missing `0x`, odd digit counts, non-hex characters.
 * The odd-length rejection is deliberate — viem would silently left-pad.
 */
function assertByteString(value: unknown, operation: string): asserts value is RawBytes {
  if (typeof value !== 'string') {
    throw new RlpEncodingError(
      operation,
      `expected a hex string, received ${value === null ? 'null' : typeof value}`,
    );
  }
  if (!value.startsWith('0x')) {
    throw new RlpEncodingError(operation, 'expected a 0x-prefixed hex string');
  }
  const body = value.slice(2);
  if (!HEX_BODY.test(body)) {
    throw new RlpEncodingError(operation, 'contains non-hexadecimal characters');
  }
  if (body.length % 2 !== 0) {
    throw new RlpEncodingError(
      operation,
      `odd number of hex digits (${body.length}); byte strings must be whole bytes`,
    );
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Integer encoding
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Convert an unsigned integer to its minimal big-endian byte representation.
 *
 * This is the function that makes integer encoding canonical. Per the RLP
 * specification, integer zero is represented as the EMPTY byte string, and
 * every other integer is represented with no leading zero bytes.
 *
 *   0n  -> '0x'
 *   1n  -> '0x01'
 *   127n -> '0x7f'
 *   128n -> '0x80'
 *   256n -> '0x0100'
 *
 * The result is always even-length hex so it is a valid byte string.
 *
 * @throws {RlpEncodingError} if `value` is not a non-negative bigint.
 */
export function toMinimalBytes(value: bigint): RawBytes {
  if (typeof value !== 'bigint') {
    throw new RlpEncodingError(
      'toMinimalBytes',
      `expected a bigint, received ${value === null ? 'null' : typeof value}`,
    );
  }
  if (value < 0n) {
    throw new RlpEncodingError('toMinimalBytes', 'expected a non-negative integer');
  }
  // Integer zero is the empty byte string — never the raw byte 0x00.
  if (value === 0n) return '0x';

  const hex = value.toString(16);
  return `0x${hex.length % 2 === 0 ? hex : `0${hex}`}`;
}

/**
 * RLP-encode an unsigned integer.
 *
 * Converts to minimal big-endian bytes first, then applies byte-string
 * framing. This is the ONLY correct path: handing a raw `0x00` to the RLP
 * encoder would emit the byte `0x00` rather than the empty string.
 *
 *   0n  -> '0x80'
 *   1n  -> '0x01'
 *   127n -> '0x7f'
 *   128n -> '0x8180'
 *   255n -> '0x81ff'
 *   256n -> '0x820100'
 *
 * @throws {RlpEncodingError} if `value` is not a non-negative bigint.
 */
export function encodeInteger(value: bigint): RlpEncodedBytes {
  const minimal = toMinimalBytes(value);
  return encodeBytes(minimal);
}

/* ────────────────────────────────────────────────────────────────────
 * Byte-string encoding
 * ──────────────────────────────────────────────────────────────────── */

/**
 * RLP-encode a byte string.
 *
 * Framing rules:
 *   - a single byte below 0x80 is its own encoding
 *   - an empty string encodes as 0x80
 *   - payloads of 1..55 bytes use a 1-byte header (0x80 + length)
 *   - payloads of 56+ bytes use a length-of-length header (0xb7 + lenOfLen)
 *
 * Byte-string framing is delegated to viem's `toRlp`, which implements these
 * rules correctly. Input is validated first so viem's silent odd-length
 * padding can never occur.
 *
 * @throws {RlpEncodingError} on malformed input.
 */
export function encodeBytes(value: RawBytes): RlpEncodedBytes {
  assertByteString(value, 'encodeBytes');
  return toRlp(value) as RlpEncodedBytes;
}

/* ────────────────────────────────────────────────────────────────────
 * List encoding
 * ──────────────────────────────────────────────────────────────────── */

/**
 * RLP-encode a list of ALREADY-ENCODED items.
 *
 * Each item must be the complete RLP encoding of one element. The items'
 * bodies are concatenated and a single list header is prepended:
 *   - payloads of 1..55 bytes use a 1-byte header (0xc0 + length)
 *   - payloads of 56+ bytes use a length-of-length header (0xf7 + lenOfLen)
 *
 * This cannot delegate to viem's `toRlp`, which would treat each already-
 * encoded item as a raw byte string and re-encode it (see the module header).
 *
 *   encodeList([])                                  -> '0xc0'
 *   encodeList([encodeBytes('0x01')])               -> '0xc101'
 *   encodeList([encodeInteger(0n)])                 -> '0xc180'
 *   encodeList([encodeList([encodeBytes('0x01')])]) -> '0xc2c101'
 *
 * @throws {RlpEncodingError} on malformed items or an oversized payload.
 */
export function encodeList(items: readonly RlpEncodedBytes[]): RlpEncodedBytes {
  if (!Array.isArray(items)) {
    throw new RlpEncodingError(
      'encodeList',
      `expected an array of encoded items, received ${
        items === null ? 'null' : typeof items
      }`,
    );
  }

  // Validate every item before touching any output, so a failure cannot
  // produce a partially built result.
  for (let index = 0; index < items.length; index += 1) {
    try {
      assertByteString(items[index], `encodeList[${index}]`);
    } catch (cause) {
      throw new RlpEncodingError(
        'encodeList',
        `item ${index} is not a valid encoded item: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    }
  }

  // Lower-case each body so the output is byte-for-byte identical no matter
  // how the caller cased its input. `encodeBytes` normalises via viem; list
  // framing is ours, so it must normalise explicitly. Without this, an
  // upper-case item would produce mixed-case output like '0xc1AB'.
  const bodies = items.map((item) => item.slice(2).toLowerCase());
  const payloadHex = bodies.join('');
  const payloadLength = payloadHex.length / 2;

  if (payloadLength > MAX_PAYLOAD_BYTES) {
    throw new RlpEncodingError(
      'encodeList',
      `payload of ${payloadLength} bytes exceeds the maximum of ${MAX_PAYLOAD_BYTES}`,
    );
  }

  const header = encodeListHeader(payloadLength);
  return `0x${header.slice(2)}${payloadHex}` as RlpEncodedBytes;
}

/**
 * Build the list header for a payload of `payloadLength` bytes.
 *
 * Kept separate so the length arithmetic can be tested directly and so the
 * single-byte and multi-byte branches are each individually reachable.
 */
function encodeListHeader(payloadLength: number): RlpEncodedBytes {
  if (payloadLength <= SHORT_LENGTH_MAX) {
    return `0x${(LIST_SHORT_OFFSET + payloadLength).toString(16)}` as RlpEncodedBytes;
  }

  // Long form: header byte, then the payload length as big-endian bytes.
  const lengthHex = integerToBigEndianHex(payloadLength);
  const lengthOfLength = byteLengthOf(lengthHex);
  const headerByte = LIST_LONG_OFFSET + lengthOfLength;
  return `0x${headerByte.toString(16)}${lengthHex.slice(2)}` as RlpEncodedBytes;
}

/* ────────────────────────────────────────────────────────────────────
 * Reference constants (exported for tests and later phases)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The four RLP header ranges, exported so the envelope phase and the test
 * suite can assert against the same constants rather than duplicating magic
 * numbers.
 */
export const RLP_PREFIX = {
  /** `0x00`–`0x7f`: a single byte below 0x80 is its own encoding. */
  singleByteMax: 0x7f,
  /** `0x80`: the empty byte string. */
  emptyString: STRING_SHORT_OFFSET,
  /** `0x81`–`0xb7`: short byte string (payload 1–55). */
  shortStringMin: STRING_SHORT_OFFSET + 1,
  shortStringMax: STRING_LONG_OFFSET,
  /** `0xb8`–`0xbf`: long byte string. */
  longStringMin: STRING_LONG_OFFSET + 1,
  longStringMax: 0xbf,
  /** `0xc0`: the empty list. */
  emptyList: LIST_SHORT_OFFSET,
  /** `0xc1`–`0xf7`: short list (payload 1–55). */
  shortListMin: LIST_SHORT_OFFSET + 1,
  shortListMax: LIST_LONG_OFFSET,
  /** `0xf8`–`0xff`: long list. */
  longListMin: LIST_LONG_OFFSET + 1,
  longListMax: 0xff,
} as const;
