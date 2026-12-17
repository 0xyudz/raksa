/**
 * RAKSA — RLP Primitive Tests
 *
 * Every expected value in this file is one of:
 *   (a) hand-derived from the RLP rules in the approved specification, or
 *   (b) produced by viem's `toRlp`, used as an independent reference
 *       implementation of byte-string and list framing.
 *
 * No case relies on encoding and decoding with this module alone. In
 * particular the mandatory boundary cases assert exact hexadecimal literals.
 *
 * SCOPE LIMIT: passing these tests proves the RLP primitive layer is correct.
 * It does NOT prove that a 14-field 0x53 transaction is valid. The official
 * Pharos chain-1337 vector is applied in the envelope phase (2C.2B.1.3).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { toRlp } from 'viem';

import {
  RLP_PREFIX,
  RlpEncodingError,
  encodeBytes,
  encodeInteger,
  encodeList,
  toMinimalBytes,
} from './rlp-primitives.js';

/* ── Helpers ────────────────────────────────────────────────────────── */

/** Repeat a two-digit hex byte `n` times, typed as a hex byte string. */
const rep = (byte: string, n: number): `0x${string}` => `0x${byte.repeat(n)}`;

/** Assert that `fn` throws an `RlpEncodingError` whose message matches `pattern`. */
function throwsRlp(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof RlpEncodingError, `expected RlpEncodingError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  });
}

/* ════════════════════════════════════════════════════════════════════
 * 1. toMinimalBytes — minimal big-endian representation
 * ════════════════════════════════════════════════════════════════════ */

test('toMinimalBytes - zero is the EMPTY byte string', () => {
  assert.equal(toMinimalBytes(0n), '0x');
});

test('toMinimalBytes - zero is never the raw byte 0x00', () => {
  assert.notEqual(toMinimalBytes(0n), '0x00');
});

test('toMinimalBytes - single-byte values', () => {
  assert.equal(toMinimalBytes(1n), '0x01');
  assert.equal(toMinimalBytes(0x0fn), '0x0f');
  assert.equal(toMinimalBytes(0x7fn), '0x7f');
  assert.equal(toMinimalBytes(0x80n), '0x80');
  assert.equal(toMinimalBytes(0xffn), '0xff');
});

test('toMinimalBytes - multi-byte values have no leading zero byte', () => {
  assert.equal(toMinimalBytes(0x100n), '0x0100');
  assert.equal(toMinimalBytes(0x0102n), '0x0102');
  assert.equal(toMinimalBytes(0xffffn), '0xffff');
  assert.equal(toMinimalBytes(0x010000n), '0x010000');
});

test('toMinimalBytes - uint64 maximum is exactly 8 bytes', () => {
  const encoded = toMinimalBytes(18446744073709551615n);
  assert.equal(encoded, '0xffffffffffffffff');
  assert.equal(encoded.length, 2 + 16, '8 bytes = 16 hex digits');
});

test('toMinimalBytes - uint256 maximum is exactly 32 bytes', () => {
  const encoded = toMinimalBytes((1n << 256n) - 1n);
  assert.equal(encoded, rep('ff', 32));
  assert.equal(encoded.length, 2 + 64, '32 bytes = 64 hex digits');
});

test('toMinimalBytes - always produces even-length hex', () => {
  for (let i = 0n; i <= 300n; i += 1n) {
    const encoded = toMinimalBytes(i);
    assert.equal((encoded.length - 2) % 2, 0, `odd length for ${i}: ${encoded}`);
  }
});

test('toMinimalBytes - output length grows with magnitude', () => {
  assert.equal(toMinimalBytes(0xffn).length, 4, '1 byte');
  assert.equal(toMinimalBytes(0x100n).length, 6, '2 bytes');
  assert.equal(toMinimalBytes(0xffffn).length, 6, '2 bytes');
  assert.equal(toMinimalBytes(0x10000n).length, 8, '3 bytes');
});

test('toMinimalBytes - rejects a non-bigint', () => {
  throwsRlp(() => toMinimalBytes(0 as unknown as bigint), /expected a bigint/);
  throwsRlp(() => toMinimalBytes('0' as unknown as bigint), /expected a bigint/);
  throwsRlp(() => toMinimalBytes(null as unknown as bigint), /expected a bigint/);
});

test('toMinimalBytes - rejects a negative integer', () => {
  throwsRlp(() => toMinimalBytes(-1n), /non-negative/);
});

/* ════════════════════════════════════════════════════════════════════
 * 2. encodeInteger — mandatory regression cases
 * ════════════════════════════════════════════════════════════════════ */

test('encodeInteger - mandatory specification cases', () => {
  assert.equal(encodeInteger(0n), '0x80');
  assert.equal(encodeInteger(1n), '0x01');
  assert.equal(encodeInteger(127n), '0x7f');
  assert.equal(encodeInteger(128n), '0x8180');
  assert.equal(encodeInteger(255n), '0x81ff');
  assert.equal(encodeInteger(256n), '0x820100');
});

test('encodeInteger - integer zero does NOT encode as the raw byte 0x00', () => {
  // The trap: passing 0x00 as a byte string would yield '0x00', a 1-byte
  // protocol violation. Integer zero must be the empty string => 0x80.
  assert.equal(encodeInteger(0n), '0x80');
  assert.notEqual(encodeInteger(0n), '0x00');
  assert.notEqual(encodeInteger(0n), '0x8100');
});

test('encodeInteger - official vector field values', () => {
  // From the Pharos chain-1337 test vector: chain_id 1337, nonce 0,
  // max_priority_fee_per_gas 1, max_fee_per_gas 10, gas_limit 50000.
  assert.equal(encodeInteger(1337n), '0x820539');
  assert.equal(encodeInteger(0n), '0x80');
  assert.equal(encodeInteger(1n), '0x01');
  assert.equal(encodeInteger(10n), '0x0a');
  assert.equal(encodeInteger(50000n), '0x82c350');
});

test('encodeInteger - uint64 and uint256 maxima', () => {
  assert.equal(encodeInteger(18446744073709551615n), '0x88ffffffffffffffff');
  assert.equal(encodeInteger((1n << 256n) - 1n), `0xa0${'ff'.repeat(32)}`);
});

test('encodeInteger - no leading zero bytes at any magnitude', () => {
  const cases: Array<[bigint, string]> = [
    [0x01n, '0x01'],
    [0x0100n, '0x820100'],
    [0x010000n, '0x83010000'],
    [0x01000000n, '0x8401000000'],
  ];
  for (const [value, expected] of cases) {
    assert.equal(encodeInteger(value), expected);
    // A leading zero byte would show up as a payload beginning "00".
    const payload = expected.slice(4); // skip header (2 bytes) for long forms
    assert.notEqual(payload.slice(0, 2), '00', `leading zero for ${value}`);
  }
});

test('encodeInteger - agrees with the independent RLP rule for all values 0..512', () => {
  // Independent oracle: build the expected encoding directly from the rules.
  const reference = (value: bigint): string => {
    if (value === 0n) return '0x80';
    let hex = value.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const body = hex;
    const bytes = body.length / 2;
    if (bytes === 1 && value < 0x80n) return `0x${body}`;
    return `0x${(0x80 + bytes).toString(16)}${body}`;
  };
  for (let i = 0n; i <= 512n; i += 1n) {
    assert.equal(encodeInteger(i), reference(i), `mismatch at ${i}`);
  }
});

test('encodeInteger - rejects negative values', () => {
  throwsRlp(() => encodeInteger(-1n), /non-negative/);
});

test('encodeInteger - rejects non-bigint input', () => {
  throwsRlp(() => encodeInteger(42 as unknown as bigint), /expected a bigint/);
});

/* ════════════════════════════════════════════════════════════════════
 * 3. encodeBytes — byte-string boundaries
 * ════════════════════════════════════════════════════════════════════ */

test('encodeBytes - empty string encodes as 0x80', () => {
  assert.equal(encodeBytes('0x'), '0x80');
  assert.equal(encodeBytes('0x'), `0x${RLP_PREFIX.emptyString.toString(16)}`);
});

test('encodeBytes - single byte below 0x80 is its own encoding', () => {
  assert.equal(encodeBytes('0x00'), '0x00');
  assert.equal(encodeBytes('0x01'), '0x01');
  assert.equal(encodeBytes('0x7f'), '0x7f');
});

test('encodeBytes - single byte equal to 0x80 gets a length prefix', () => {
  assert.equal(encodeBytes('0x80'), '0x8180');
});

test('encodeBytes - single byte above 0x80', () => {
  assert.equal(encodeBytes('0xff'), '0x81ff');
});

test('encodeBytes - 55-byte boundary uses a 1-byte header', () => {
  const encoded = encodeBytes(rep('aa', 55));
  assert.equal(encoded, `0xb7${'aa'.repeat(55)}`);
  assert.equal(encoded.slice(2, 4), 'b7', 'header is 0x80 + 55 = 0xb7');
  assert.equal((encoded.length - 2) / 2, 56, '1 header byte + 55 payload bytes');
});

test('encodeBytes - 56-byte boundary switches to a length-of-length header', () => {
  const encoded = encodeBytes(rep('aa', 56));
  assert.equal(encoded, `0xb838${'aa'.repeat(56)}`);
  assert.equal(encoded.slice(2, 6), 'b838', 'header 0xb8, then length 0x38 = 56');
  assert.equal((encoded.length - 2) / 2, 58, '2 header bytes + 56 payload bytes');
});

test('encodeBytes - 54 bytes is still short form', () => {
  const encoded = encodeBytes(rep('aa', 54));
  assert.equal(encoded, `0xb6${'aa'.repeat(54)}`);
});

test('encodeBytes - 65 bytes (EOA payer_data width)', () => {
  const encoded = encodeBytes(rep('aa', 65));
  assert.equal(encoded, `0xb841${'aa'.repeat(65)}`);
  assert.equal(encoded.slice(2, 6), 'b841', '0xb8 then length 0x41 = 65');
});

test('encodeBytes - 20-byte address uses 0x94', () => {
  const encoded = encodeBytes(rep('11', 20));
  assert.equal(encoded, `0x94${'11'.repeat(20)}`);
});

test('encodeBytes - 32-byte word uses 0xa0', () => {
  const encoded = encodeBytes(rep('22', 32));
  assert.equal(encoded, `0xa0${'22'.repeat(32)}`);
});

test('encodeBytes - agrees with viem reference across all lengths 0..70', () => {
  for (let n = 0; n <= 70; n += 1) {
    const input = rep('ab', n);
    assert.equal(encodeBytes(input), toRlp(input), `length ${n} disagrees with viem`);
  }
});

test('encodeBytes - rejects odd-length hex instead of silently padding', () => {
  // viem's toRlp('0x1') silently yields '0x01'. We must not inherit that.
  throwsRlp(() => encodeBytes('0x1' as `0x${string}`), /odd number of hex digits/);
  throwsRlp(() => encodeBytes('0xabc' as `0x${string}`), /odd number of hex digits/);
});

test('encodeBytes - rejects non-hex characters', () => {
  throwsRlp(() => encodeBytes('0xzz' as `0x${string}`), /non-hexadecimal/);
});

test('encodeBytes - rejects a missing 0x prefix', () => {
  throwsRlp(() => encodeBytes('abcd' as `0x${string}`), /0x-prefixed/);
});

test('encodeBytes - rejects non-string input', () => {
  throwsRlp(() => encodeBytes(42 as unknown as `0x${string}`), /expected a hex string/);
  throwsRlp(() => encodeBytes(null as unknown as `0x${string}`), /expected a hex string/);
});

/* ════════════════════════════════════════════════════════════════════
 * 4. encodeList — list boundaries
 * ════════════════════════════════════════════════════════════════════ */

test('encodeList - empty list encodes as 0xc0', () => {
  assert.equal(encodeList([]), '0xc0');
});

test('encodeList - single short item', () => {
  assert.equal(encodeList([encodeBytes('0x01')]), '0xc101');
});

test('encodeList - integer zero inside a list', () => {
  // Regression for the zero trap at the list level: the item is 0x80,
  // so the payload is one byte and the header is 0xc1.
  assert.equal(encodeList([encodeInteger(0n)]), '0xc180');
});

test('encodeList - does NOT re-encode already-encoded items', () => {
  // viem's toRlp(['0x80']) would yield '0xc28180' (double encoding).
  const ours = encodeList([encodeInteger(0n)]);
  assert.equal(ours, '0xc180');
  assert.notEqual(ours, '0xc28180');
  assert.notEqual(ours, toRlp([encodeInteger(0n)]), 'must differ from viem value-list semantics');
});

test('encodeList - 55-byte payload boundary uses a 1-byte header', () => {
  const items = Array.from({ length: 55 }, () => encodeBytes('0x01'));
  const encoded = encodeList(items);
  assert.equal(encoded, `0xf7${'01'.repeat(55)}`);
  assert.equal(encoded.slice(2, 4), 'f7', 'header is 0xc0 + 55 = 0xf7');
  assert.equal((encoded.length - 2) / 2, 56, '1 header byte + 55 payload bytes');
});

test('encodeList - 56-byte payload boundary switches to length-of-length', () => {
  const items = Array.from({ length: 56 }, () => encodeBytes('0x01'));
  const encoded = encodeList(items);
  assert.equal(encoded, `0xf838${'01'.repeat(56)}`);
  assert.equal(encoded.slice(2, 6), 'f838', 'header 0xf8, then length 0x38 = 56');
  assert.equal((encoded.length - 2) / 2, 58, '2 header bytes + 56 payload bytes');
});

test('encodeList - payload of exactly 55 via one long item', () => {
  // One 54-byte string encodes to 55 bytes (0xb6 + 54), so the list payload
  // is 55 and the header is 0xf7.
  const item = encodeBytes(rep('aa', 54));
  assert.equal(item.length, 2 + 2 + 54 * 2, 'b6 + 54 payload bytes');
  const encoded = encodeList([item]);
  assert.equal(encoded.slice(2, 4), 'f7');
});

test('encodeList - payload of exactly 56 via one long item', () => {
  // One 55-byte string encodes to 56 bytes (0xb7 + 55), so the list payload
  // is 56 and the header is 0xf838.
  const item = encodeBytes(rep('aa', 55));
  const encoded = encodeList([item]);
  assert.equal(encoded.slice(2, 6), 'f838');
});

test('encodeList - normalises upper-case item input to lower-case output', () => {
  // List framing is implemented here, not delegated to viem, so it must
  // normalise casing itself. Mixed-case output would break determinism.
  assert.equal(encodeList(['0xAB' as `0x${string}`]), '0xc1ab');
  assert.equal(encodeList(['0x01', '0xAB' as `0x${string}`]), '0xc201ab');
  assert.equal(
    encodeList([`0xB6${'AA'.repeat(54)}` as `0x${string}`]),
    `0xf7b6${'aa'.repeat(54)}`,
  );
});

test('encodeList - agrees with viem for lists of byte strings', () => {
  // For plain byte-string items, our framing must match viem's exactly.
  const cases: Array<Array<`0x${string}`>> = [
    [],
    ['0x'],
    ['0x01'],
    ['0x01', '0x02', '0x03'],
    Array.from({ length: 55 }, () => '0x01'),
    Array.from({ length: 56 }, () => '0x01'),
    [rep('aa', 54)],
    [rep('aa', 55)],
    [rep('aa', 65)],
  ];
  for (const items of cases) {
    assert.equal(
      encodeList(items.map((i) => encodeBytes(i as `0x${string}`))),
      toRlp(items),
      `disagrees with viem for ${items.length} item(s)`,
    );
  }
});

test('encodeList - rejects a non-array', () => {
  throwsRlp(() => encodeList('nope' as unknown as []), /expected an array/);
  throwsRlp(() => encodeList(null as unknown as []), /expected an array/);
});

test('encodeList - rejects malformed items', () => {
  throwsRlp(() => encodeList(['0x1' as `0x${string}`]), /not a valid encoded item/);
  throwsRlp(() => encodeList(['zz' as `0x${string}`]), /not a valid encoded item/);
  throwsRlp(() => encodeList([42 as unknown as `0x${string}`]), /not a valid encoded item/);
});

test('encodeList - reports the index of a malformed item', () => {
  assert.throws(
    () => encodeList([encodeBytes('0x01'), '0x2' as `0x${string}`]),
    (error: unknown) => {
      assert.ok(error instanceof RlpEncodingError);
      assert.match(error.message, /item 1/);
      return true;
    },
  );
});

/* ════════════════════════════════════════════════════════════════════
 * 5. Nested lists
 * ════════════════════════════════════════════════════════════════════ */

test('encodeList - nested two levels', () => {
  // [[0x01],[0x02]]: each inner list is 0xc101 (2 bytes), payload 4 => 0xc4
  assert.equal(
    encodeList([encodeList([encodeBytes('0x01')]), encodeList([encodeBytes('0x02')])]),
    '0xc4c101c102',
  );
});

test('encodeList - nested three levels', () => {
  // [[[0x01]]]: c101 -> c2c101 (3 bytes) -> c3c2c101
  assert.equal(
    encodeList([encodeList([encodeList([encodeBytes('0x01')])])]),
    '0xc3c2c101',
  );
});

test('encodeList - nested four levels', () => {
  assert.equal(
    encodeList([encodeList([encodeList([encodeList([encodeBytes('0x01')])])])]),
    '0xc4c3c2c101',
  );
});

test('encodeList - nesting agrees with viem at every level', () => {
  assert.equal(encodeList([encodeList([encodeBytes('0x01')])]), toRlp([['0x01']]));
  assert.equal(
    encodeList([encodeList([encodeList([encodeBytes('0x01')])])]),
    toRlp([[['0x01']]]),
  );
  assert.equal(
    encodeList([encodeList([encodeList([encodeList([encodeBytes('0x01')])])])]),
    toRlp([[[['0x01']]]]),
  );
});

test('encodeList - mixed nesting with integers and byte strings', () => {
  // A structure resembling an access-list entry: [address, [key]]
  const address = encodeBytes(rep('11', 20));
  const keys = encodeList([encodeBytes(rep('22', 32))]);
  const entry = encodeList([address, keys]);
  const accessList = encodeList([entry]);

  // Hand-derived: key a0+32=33, keys e1+33=34, address 94+20=21,
  // entry payload 21+34=55 => f7, outer payload 56 => f838
  assert.equal(entry, `0xf794${'11'.repeat(20)}e1a0${'22'.repeat(32)}`);
  assert.equal(accessList, `0xf838f794${'11'.repeat(20)}e1a0${'22'.repeat(32)}`);

  // Cross-check against viem's value semantics for the same structure.
  assert.equal(accessList, toRlp([[rep('11', 20), [rep('22', 32)]]]));
});

/* ════════════════════════════════════════════════════════════════════
 * 6. Canonical behaviour
 * ════════════════════════════════════════════════════════════════════ */

test('canonical - no unnecessary leading zeroes in integer encoding', () => {
  // 1 must be 0x01, never 0x8101 or 0x820001.
  assert.equal(encodeInteger(1n), '0x01');
  assert.notEqual(encodeInteger(1n), '0x8101');
  assert.notEqual(encodeInteger(1n), '0x820001');
});

test('canonical - integer zero is the empty string, not a raw zero byte', () => {
  assert.equal(encodeInteger(0n), '0x80');
  assert.notEqual(encodeInteger(0n), '0x00');
  assert.equal(toMinimalBytes(0n), '0x');
});

test('canonical - no accidental double encoding', () => {
  // Encoding an already-encoded integer must not happen by accident:
  // encodeInteger(0n) = 0x80, and encoding THAT as a byte string gives 0x8180.
  const once = encodeInteger(0n);
  assert.equal(once, '0x80');
  assert.equal(encodeBytes(once as `0x${string}`), '0x8180', 'double encoding is detectable');
  assert.notEqual(once, encodeBytes(once as `0x${string}`));
});

test('canonical - byte strings and lists are never confused', () => {
  // A single byte 0x01 and a list containing it differ in both header and length.
  assert.equal(encodeBytes('0x01'), '0x01');
  assert.equal(encodeList([encodeBytes('0x01')]), '0xc101');
  assert.notEqual(encodeBytes('0x01'), encodeList([encodeBytes('0x01')]));

  // The empty string and the empty list differ only in header byte.
  assert.equal(encodeBytes('0x'), '0x80');
  assert.equal(encodeList([]), '0xc0');
  assert.notEqual(encodeBytes('0x'), encodeList([]));

  // No byte-string output starts with a list header, and vice versa.
  for (const n of [0, 1, 55, 56, 65]) {
    const stringHeader = encodeBytes(rep('aa', n)).slice(2, 4);
    assert.ok(
      parseInt(stringHeader, 16) < 0xc0,
      `byte string of ${n} bytes used a list header ${stringHeader}`,
    );
    const listHeader = encodeList([encodeBytes(rep('aa', n))]).slice(2, 4);
    assert.ok(
      parseInt(listHeader, 16) >= 0xc0,
      `list of ${n}-byte item used a non-list header ${listHeader}`,
    );
  }
});

test('canonical - encoding is deterministic', () => {
  const build = (): string =>
    encodeList([
      encodeInteger(1337n),
      encodeBytes('0x6000'),
      encodeList([encodeInteger(0n), encodeBytes(rep('aa', 56))]),
    ]);
  const first = build();
  const second = build();
  assert.equal(first, second);
  assert.equal(build(), build());
});

test('canonical - output is always 0x-prefixed, even-length hex', () => {
  const outputs = [
    encodeInteger(0n),
    encodeInteger(255n),
    encodeBytes('0x'),
    encodeBytes(rep('aa', 56)),
    encodeList([]),
    encodeList([encodeInteger(0n)]),
  ];
  for (const out of outputs) {
    assert.ok(out.startsWith('0x'), `missing prefix: ${out}`);
    assert.equal((out.length - 2) % 2, 0, `odd length: ${out}`);
    assert.match(out.slice(2), /^[0-9a-f]*$/, `non-lowercase-hex: ${out}`);
  }
});

/* ════════════════════════════════════════════════════════════════════
 * 7. Header ranges
 * ════════════════════════════════════════════════════════════════════ */

test('RLP_PREFIX - header ranges are contiguous and correct', () => {
  assert.equal(RLP_PREFIX.singleByteMax, 0x7f);
  assert.equal(RLP_PREFIX.emptyString, 0x80);
  assert.equal(RLP_PREFIX.shortStringMin, 0x81);
  assert.equal(RLP_PREFIX.shortStringMax, 0xb7);
  assert.equal(RLP_PREFIX.longStringMin, 0xb8);
  assert.equal(RLP_PREFIX.longStringMax, 0xbf);
  assert.equal(RLP_PREFIX.emptyList, 0xc0);
  assert.equal(RLP_PREFIX.shortListMin, 0xc1);
  assert.equal(RLP_PREFIX.shortListMax, 0xf7);
  assert.equal(RLP_PREFIX.longListMin, 0xf8);
  assert.equal(RLP_PREFIX.longListMax, 0xff);

  // Ranges must not overlap and must be adjacent.
  assert.equal(RLP_PREFIX.shortStringMin, RLP_PREFIX.emptyString + 1);
  assert.equal(RLP_PREFIX.longStringMin, RLP_PREFIX.shortStringMax + 1);
  assert.equal(RLP_PREFIX.shortListMin, RLP_PREFIX.emptyList + 1);
  assert.equal(RLP_PREFIX.longListMin, RLP_PREFIX.shortListMax + 1);
});

test('RLP_PREFIX - short headers equal offset + length', () => {
  // 0x80 + 55 = 0xb7 and 0xc0 + 55 = 0xf7
  assert.equal(RLP_PREFIX.shortStringMax, RLP_PREFIX.emptyString + 55);
  assert.equal(RLP_PREFIX.shortListMax, RLP_PREFIX.emptyList + 55);
});

/* ════════════════════════════════════════════════════════════════════
 * 8. RlpEncodingError
 * ════════════════════════════════════════════════════════════════════ */

test('RlpEncodingError - carries operation and reason', () => {
  const error = new RlpEncodingError('encodeBytes', 'bad input');
  assert.equal(error.name, 'RlpEncodingError');
  assert.equal(error.operation, 'encodeBytes');
  assert.equal(error.reason, 'bad input');
  assert.equal(error.message, 'encodeBytes: bad input');
  assert.ok(error instanceof Error);
});
