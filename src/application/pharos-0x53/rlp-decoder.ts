/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: canonical RLP decoder
 *
 * A strict, self-contained RLP decoder for the 0x53 envelope. It produces a
 * neutral `RlpItem` tree and enforces every canonicality rule the RLP
 * specification requires, so that a later stage can interpret fields without
 * having to re-check framing.
 *
 * ── WHY A NEW DECODER RATHER THAN `viem` ────────────────────────────────
 * R12.1 established that the frozen module has an encoder but NO decoder, so
 * nothing in RAKSA could ingest an envelope from the wire. `viem` exposes no
 * public RLP *decoder*, and `ethers` is not a declared dependency (adding one
 * would require editing the frozen `package.json`). A local decoder is
 * therefore the only option that respects the frozen-file policy.
 *
 * ── CANONICALITY IS THE POINT ───────────────────────────────────────────
 * A permissive decoder is worse than none: it would accept a byte string that
 * a node rejects, letting RAKSA verify a sender for a transaction that cannot
 * exist on-chain. Every rule below is a MUST from the RLP specification:
 *
 *   1. A single byte below 0x80 is its own encoding. `0x81 0x05` is invalid.
 *   2. A string of 1..55 bytes uses a one-byte header. A long-form header
 *      carrying a length <= 55 is invalid.
 *   3. A long-form length must be minimally encoded — no leading zero byte.
 *   4. A list payload must be consumed exactly; a child may not overrun it.
 *   5. No bytes may remain after the top-level item.
 *
 * The decoder additionally enforces local resource bounds (input size, nesting
 * depth, total item count) because it consumes attacker-controlled bytes.
 *
 * ── WHAT THIS MODULE DOES NOT DO ────────────────────────────────────────
 * It does not know what a transaction is. It never interprets a field, never
 * converts to `bigint`, and never touches signatures. Field semantics live in
 * `transaction-decoder.ts`.
 */

import {
  MAX_ENVELOPE_BYTES,
  MAX_RLP_DEPTH,
  MAX_RLP_ITEMS,
} from './types.js';
import type { AdapterErrorCode, RlpItem } from './types.js';

/* ────────────────────────────────────────────────────────────────────
 * RLP header ranges (from the RLP specification)
 * ──────────────────────────────────────────────────────────────────── */

const SINGLE_BYTE_MAX = 0x7f;
const SHORT_STRING_OFFSET = 0x80;
const SHORT_STRING_MAX = 0xb7;
const LONG_STRING_OFFSET = 0xb7;
const LONG_STRING_MAX = 0xbf;
const SHORT_LIST_OFFSET = 0xc0;
const SHORT_LIST_MAX = 0xf7;
const LONG_LIST_OFFSET = 0xf7;

/** Shortest payload that legitimately requires long-form framing. */
const LONG_FORM_MIN_PAYLOAD = 56;

/* ────────────────────────────────────────────────────────────────────
 * Error
 * ──────────────────────────────────────────────────────────────────── */

/** Raised on any non-canonical or malformed RLP input. */
export class RlpDecodeError extends Error {
  constructor(
    /** Stable machine-readable code. */
    readonly code: AdapterErrorCode,
    /** Human-readable explanation. Never contains secret material. */
    readonly reason: string,
    /** Byte offset at which the problem was detected, when known. */
    readonly offset?: number,
  ) {
    super(`rlp: ${reason}`);
    this.name = 'RlpDecodeError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Hex helpers
 * ──────────────────────────────────────────────────────────────────── */

const HEX_BODY = /^[0-9a-fA-F]*$/;

/**
 * Decode a `0x`-prefixed hex string to bytes.
 *
 * Rejects odd digit counts rather than silently padding, matching the frozen
 * encoder's convention (`rlp-primitives.ts` `assertByteString`).
 */
export function hexToBytes(value: string): Uint8Array {
  if (typeof value !== 'string' || !value.startsWith('0x')) {
    throw new RlpDecodeError('INVALID_HEX', 'input must be a 0x-prefixed hex string');
  }
  const body = value.slice(2);
  if (!HEX_BODY.test(body)) {
    throw new RlpDecodeError('INVALID_HEX', 'input contains non-hexadecimal characters');
  }
  if (body.length % 2 !== 0) {
    throw new RlpDecodeError(
      'INVALID_HEX',
      `input has an odd number of hex digits (${body.length}); byte strings must be whole bytes`,
    );
  }
  const bytes = new Uint8Array(body.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** Encode bytes as lower-case `0x`-prefixed hex. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '0x';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/* ────────────────────────────────────────────────────────────────────
 * Decoder state
 * ──────────────────────────────────────────────────────────────────── */

interface DecodeState {
  readonly bytes: Uint8Array;
  pos: number;
  items: number;
}

/** Read a long-form length, enforcing minimal encoding. */
function readLongLength(state: DecodeState, lengthOfLength: number): number {
  const { bytes } = state;

  if (lengthOfLength === 0) {
    throw new RlpDecodeError('NON_CANONICAL_LENGTH', 'long-form header with a zero length-of-length', state.pos);
  }
  if (lengthOfLength > 8) {
    throw new RlpDecodeError(
      'NON_CANONICAL_LENGTH',
      `length-of-length ${lengthOfLength} exceeds 8 bytes`,
      state.pos,
    );
  }
  if (state.pos + lengthOfLength > bytes.length) {
    throw new RlpDecodeError('TRUNCATED_INPUT', 'input ends inside a length prefix', state.pos);
  }

  // Rule 3: a long-form length is minimally encoded, so its first byte is non-zero.
  if (bytes[state.pos] === 0x00) {
    throw new RlpDecodeError(
      'NON_CANONICAL_LENGTH',
      'length prefix has a leading zero byte (non-minimal)',
      state.pos,
    );
  }

  let length = 0;
  for (let index = 0; index < lengthOfLength; index += 1) {
    length = length * 256 + bytes[state.pos + index];
  }
  state.pos += lengthOfLength;

  // Rule 2: a payload of at most 55 bytes must use the short form.
  if (length < LONG_FORM_MIN_PAYLOAD) {
    throw new RlpDecodeError(
      'NON_CANONICAL_LENGTH',
      `long-form header declares ${length} bytes; payloads under ${LONG_FORM_MIN_PAYLOAD} must use the short form`,
      state.pos,
    );
  }

  if (!Number.isSafeInteger(length)) {
    // A length this large cannot be satisfied by any input we would accept.
    throw new RlpDecodeError('INPUT_TOO_LARGE', 'declared payload length exceeds a safe integer', state.pos);
  }

  return length;
}

/** Read one RLP item, recursing into lists. */
function readItem(state: DecodeState, depth: number): RlpItem {
  const { bytes } = state;

  if (depth > MAX_RLP_DEPTH) {
    throw new RlpDecodeError(
      'NESTING_TOO_DEEP',
      `RLP nesting exceeds the limit of ${MAX_RLP_DEPTH}`,
      state.pos,
    );
  }

  state.items += 1;
  if (state.items > MAX_RLP_ITEMS) {
    throw new RlpDecodeError(
      'ITEM_BUDGET_EXCEEDED',
      `RLP item count exceeds the limit of ${MAX_RLP_ITEMS}`,
      state.pos,
    );
  }

  if (state.pos >= bytes.length) {
    throw new RlpDecodeError('TRUNCATED_INPUT', 'input ends where an item was expected', state.pos);
  }

  const prefix = bytes[state.pos];

  /* ── Rule 1: a single byte below 0x80 is its own encoding ──────────── */
  if (prefix <= SINGLE_BYTE_MAX) {
    state.pos += 1;
    return { kind: 'bytes', value: bytes.slice(state.pos - 1, state.pos) };
  }

  /* ── Short string: 0x80..0xb7 ──────────────────────────────────────── */
  if (prefix <= SHORT_STRING_MAX) {
    const length = prefix - SHORT_STRING_OFFSET;
    const start = state.pos + 1;
    const end = start + length;
    if (end > bytes.length) {
      throw new RlpDecodeError('TRUNCATED_INPUT', 'input ends inside a short string', state.pos);
    }
    // Rule 1 again: a 1-byte string whose byte is < 0x80 must be the byte itself.
    if (length === 1 && bytes[start] <= SINGLE_BYTE_MAX) {
      throw new RlpDecodeError(
        'NON_CANONICAL_SINGLE_BYTE',
        'single byte below 0x80 was encoded with a 0x81 prefix',
        state.pos,
      );
    }
    state.pos = end;
    return { kind: 'bytes', value: bytes.slice(start, end) };
  }

  /* ── Long string: 0xb8..0xbf ───────────────────────────────────────── */
  if (prefix <= LONG_STRING_MAX) {
    state.pos += 1;
    const length = readLongLength(state, prefix - LONG_STRING_OFFSET);
    const start = state.pos;
    const end = start + length;
    if (end > bytes.length) {
      throw new RlpDecodeError('TRUNCATED_INPUT', 'input ends inside a long string', state.pos);
    }
    state.pos = end;
    return { kind: 'bytes', value: bytes.slice(start, end) };
  }

  /* ── Short list: 0xc0..0xf7 ────────────────────────────────────────── */
  if (prefix <= SHORT_LIST_MAX) {
    const payloadLength = prefix - SHORT_LIST_OFFSET;
    state.pos += 1;
    return readListItems(state, state.pos + payloadLength, depth);
  }

  /* ── Long list: 0xf8..0xff ─────────────────────────────────────────── */
  state.pos += 1;
  const payloadLength = readLongLength(state, prefix - LONG_LIST_OFFSET);
  const end = state.pos + payloadLength;
  if (end > bytes.length) {
    throw new RlpDecodeError('TRUNCATED_INPUT', 'input ends inside a long list', state.pos);
  }
  return readListItems(state, end, depth);
}

/**
 * Decode items until `end` is reached exactly.
 *
 * Rule 4: the payload must be consumed precisely. A child that overruns `end`
 * is a malformed list, and finishing before `end` is equally malformed.
 */
function readListItems(state: DecodeState, end: number, depth: number): RlpItem {
  const items: RlpItem[] = [];

  while (state.pos < end) {
    const item = readItem(state, depth + 1);
    if (state.pos > end) {
      throw new RlpDecodeError(
        'TRUNCATED_INPUT',
        'a list element overran its enclosing list payload',
        state.pos,
      );
    }
    items.push(item);
  }

  if (state.pos !== end) {
    throw new RlpDecodeError(
      'TRUNCATED_INPUT',
      'list payload was not consumed exactly',
      state.pos,
    );
  }

  return { kind: 'list', items };
}

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Decode a single RLP item from `bytes`, requiring the whole input to be
 * consumed.
 *
 * Rule 5: trailing bytes are rejected. An envelope with data appended after
 * its list is not the transaction the node would decode, so accepting it would
 * let RAKSA verify a payload that cannot be submitted.
 *
 * @param bytes Raw bytes to decode.
 * @throws {RlpDecodeError} on any malformed or non-canonical input.
 */
export function decodeRlp(bytes: Uint8Array): RlpItem {
  if (bytes.length === 0) {
    throw new RlpDecodeError('EMPTY_INPUT', 'input is empty');
  }
  if (bytes.length > MAX_ENVELOPE_BYTES) {
    throw new RlpDecodeError(
      'INPUT_TOO_LARGE',
      `input is ${bytes.length} bytes; the limit is ${MAX_ENVELOPE_BYTES}`,
    );
  }

  const state: DecodeState = { bytes, pos: 0, items: 0 };
  const item = readItem(state, 0);

  if (state.pos !== bytes.length) {
    throw new RlpDecodeError(
      'TRAILING_BYTES',
      `${bytes.length - state.pos} trailing byte(s) after the top-level item`,
      state.pos,
    );
  }

  return item;
}
