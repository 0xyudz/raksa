/**
 * Chain id parsing and canonicalization.
 *
 * Chain ids are compared by value across decimal strings, `0x` hex strings,
 * safe integers, and bigints. Parsing fails closed: malformed, zero, negative,
 * or out-of-uint64 values are refused and unknown inputs are never replaced by
 * a configured default.
 *
 * This module has no imports or side effects and is safe for the public SDK.
 */

/** Widest chain id the 0x53 envelope can carry (`chain_id` is a uint64). */
export const MAX_CHAIN_ID = (1n << 64n) - 1n;

export type ChainIdParseResult =
  | {
      readonly ok: true;
      readonly value: bigint;
      /** Canonical decimal form, e.g. `"688689"`. */
      readonly decimal: string;
      /** Canonical lowercase hex form, e.g. `"0xa8231"`. */
      readonly hex: string;
    }
  | { readonly ok: false; readonly reason: string };

const HEX_QUANTITY = /^0[xX][0-9a-fA-F]+$/;
const DECIMAL_DIGITS = /^[0-9]+$/;

/**
 * Parse a chain id from a decimal string, `0x`-prefixed hex string, safe
 * positive integer, or positive bigint. Refuses zero, negative, non-integer,
 * unsafe, out-of-range, and malformed values.
 */
export function parseChainId(input: unknown): ChainIdParseResult {
  let value: bigint;

  if (typeof input === 'bigint') {
    value = input;
  } else if (typeof input === 'number') {
    if (!Number.isInteger(input) || !Number.isSafeInteger(input)) {
      return {
        ok: false,
        reason: 'chain id must be a safe integer (got a non-integer or unsafe number)',
      };
    }
    value = BigInt(input);
  } else if (typeof input === 'string') {
    const text = input.trim();
    if (text.length === 0) {
      return { ok: false, reason: 'chain id is empty' };
    }
    if (HEX_QUANTITY.test(text)) {
      value = BigInt(text);
    } else if (DECIMAL_DIGITS.test(text)) {
      value = BigInt(text);
    } else {
      return {
        ok: false,
        reason: 'chain id must be decimal digits or a 0x-prefixed hex quantity',
      };
    }
  } else {
    return { ok: false, reason: 'chain id must be a string, number or bigint' };
  }

  if (value <= 0n) {
    return { ok: false, reason: 'chain id must be positive' };
  }
  if (value > MAX_CHAIN_ID) {
    return { ok: false, reason: 'chain id exceeds the uint64 range' };
  }

  return {
    ok: true,
    value,
    decimal: value.toString(),
    hex: `0x${value.toString(16)}`,
  };
}

/** Canonical decimal chain id, or `null` when the input is not a valid chain id. */
export function normalizeChainId(input: unknown): string | null {
  const parsed = parseChainId(input);
  return parsed.ok ? parsed.decimal : null;
}

/** True only when both representations parse and denote the same chain id. */
export function chainIdsEqual(left: unknown, right: unknown): boolean {
  const a = parseChainId(left);
  const b = parseChainId(right);
  return a.ok && b.ok && a.value === b.value;
}
