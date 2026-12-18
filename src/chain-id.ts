/**
 * RAKSA — chain id parsing and canonicalization
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS MODULE EXISTS (R15.1)
 * ─────────────────────────────────────────────────────────────────────────────
 * Before R15.1 the Pharos Atlantic chain id (688689) was written as an
 * independent literal in more than a dozen production modules: the SDK barrel,
 * the transaction builder, the web configuration, the evidence payload, the
 * draft assessor, the challenge-wallet readiness check, the sponsor reader, the
 * preflight service and the CLI usage text. Any one of them could drift from
 * `src/network.ts` without a single test failing.
 *
 * The chain id is now declared ONCE, in `PHAROS_ATLANTIC_CONFIG.chainId`
 * (`src/network.ts`), and every other module derives from it. This module
 * supplies the two operations those modules actually need:
 *
 *   - `parseChainId`  — accept a decimal string, a `0x`-prefixed hex string, a
 *     safe integer or a bigint, and return the canonical value, or a refusal.
 *   - `normalizeChainId` / `chainIdsEqual` — compare two representations by
 *     value, not by spelling, so `0xa8231` and `688689` are the same chain and
 *     neither is silently coerced.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FAIL-CLOSED RULES
 * ─────────────────────────────────────────────────────────────────────────────
 * Every refusal returns `{ ok: false }`. Nothing here ever substitutes the
 * expected chain for an unreadable or malformed one:
 *
 *   - empty, whitespace-only, `0x`, negative, `+1`, `1e6`, `1.0`, `1,000`,
 *     `0xzz` and non-string/number/bigint inputs are all refused;
 *   - zero is refused: no chain id in this protocol is zero, and accepting it
 *     would let an "unknown" sentinel pass as a chain;
 *   - values above uint64 are refused: the 0x53 envelope's `chain_id` field is
 *     a uint64, so a wider value can never be a valid target.
 *
 * This module has no imports and no side effects. It performs no I/O and knows
 * nothing about the network, so it is safe for the published package surface.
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
 * Parse a chain id from any representation RAKSA accepts.
 *
 * Accepts:
 *   - a decimal string of digits (`"688689"`, `"00688689"`);
 *   - a `0x`/`0X`-prefixed hex string (`"0xa8231"`);
 *   - a safe positive integer (`688689`);
 *   - a positive bigint (`688689n`).
 *
 * Refuses everything else, including `null`, `undefined`, booleans, objects,
 * arrays, negative values, zero, values above uint64, and strings containing
 * signs, exponents, separators or whitespace inside the digits. Leading and
 * trailing whitespace on a string is trimmed before parsing, because a browser
 * input field may carry it; the trimmed value still has to match one of the two
 * accepted grammars exactly.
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

/**
 * Canonical decimal chain id, or `null` when the input is not a valid chain id.
 *
 * `null` means "not a chain id" — never "use the configured chain".
 */
export function normalizeChainId(input: unknown): string | null {
  const parsed = parseChainId(input);
  return parsed.ok ? parsed.decimal : null;
}

/**
 * True only when BOTH representations parse and denote the same positive
 * chain id. An unparseable side is never equal to anything, including itself.
 */
export function chainIdsEqual(left: unknown, right: unknown): boolean {
  const a = parseChainId(left);
  const b = parseChainId(right);
  return a.ok && b.ok && a.value === b.value;
}
