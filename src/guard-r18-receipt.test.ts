/**
 * RAKSA — R18.0: receipt parser tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * A JSON-RPC receipt is untrusted input. The parser is the boundary that turns
 * it into something `lens.ts` can analyse, so its failure modes matter more
 * than its success path.
 *
 *   1. A well-formed receipt parses, and the `lens.ts` helpers agree with it.
 *   2. A malformed receipt is REFUSED with a stated code — never cast, never
 *      partially populated, never silently defaulted.
 *   3. `payer` is never taken from the receipt (which does not carry it).
 *   4. `revertReason` is never invented when the node did not report one.
 *   5. A missing `status` is refused rather than treated as success.
 *
 * OFFLINE: pure functions, no network, no keys.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRawReceipt } from './application/receipt-parser.js';
import {
  calculateActualFee,
  didRevert,
  ranOutOfGas,
  wasSuccessful,
} from './lens.js';

/* ── Fixtures ──────────────────────────────────────────────────────────── */

const TX_HASH = '0x' + 'ab'.repeat(32);
const BLOCK_HASH = '0x' + 'cd'.repeat(32);
const FROM = '0xee860b6c3bc592459f3566dfbcc376cc057330bc';
const TO = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983';
const PAYER = '0xfa219f1493d5ee63cebc266327e40f0a299d431b';

/** A minimal, well-formed success receipt. */
function successReceipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    transactionHash: TX_HASH,
    blockNumber: '0x20cab0d',
    blockHash: BLOCK_HASH,
    gasUsed: '0x715e',
    cumulativeGasUsed: '0x715e',
    effectiveGasPrice: '0x2540be400',
    gasLimit: '0x249f0',
    status: '0x1',
    from: FROM,
    to: TO,
    logs: [],
    ...overrides,
  };
}

/** A reverted receipt: status 0x0, gas fully consumed. */
function revertedReceipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return successReceipt({
    status: '0x0',
    gasUsed: '0x249f0',
    cumulativeGasUsed: '0x249f0',
    ...overrides,
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * 1. THE SUCCESS PATH
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 R-1 a well-formed success receipt parses and the lens helpers agree', () => {
  const result = parseRawReceipt(successReceipt());
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const r = result.receipt;
  assert.equal(r.transactionHash, TX_HASH);
  assert.equal(r.status, 1);
  assert.equal(r.blockNumber, 34_384_653n);
  assert.equal(r.gasUsed, 29_022n);
  assert.equal(r.from.toLowerCase(), FROM);
  assert.equal(r.to?.toLowerCase(), TO);

  /* The existing lens helpers must interpret the parsed receipt consistently. */
  assert.equal(wasSuccessful(r), true);
  assert.equal(didRevert(r), false);
  assert.equal(ranOutOfGas(r), false);
  assert.equal(
    calculateActualFee(r),
    29_022n * 10_000_000_000n,
    'the fee is gasUsed * effectiveGasPrice',
  );
});

test('R18 R-2 a reverted receipt is recognised as included-but-reverted', () => {
  const result = parseRawReceipt(revertedReceipt());
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const r = result.receipt;
  assert.equal(r.status, 0);
  assert.equal(wasSuccessful(r), false);
  assert.equal(didRevert(r), true);
  assert.equal(
    ranOutOfGas(r),
    true,
    'gasUsed == gasLimit with status 0 is the out-of-gas signature',
  );
  assert.ok(calculateActualFee(r) > 0n, 'a reverted transaction still paid gas');
});

/* ════════════════════════════════════════════════════════════════════════
 * 2. MALFORMED INPUT IS REFUSED, NOT COERCED
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 R-3 a non-object receipt is refused', () => {
  for (const raw of [null, undefined, 'receipt', 42, [], [successReceipt()]]) {
    const result = parseRawReceipt(raw);
    assert.equal(result.ok, false, `${JSON.stringify(raw)} must be refused`);
    if (!result.ok) assert.equal(result.code, 'NOT_AN_OBJECT');
  }
});

test('R18 R-4 a missing or unrecognised status is refused, never treated as success', () => {
  /*
   * This is the single most dangerous default. A parser that treated an absent
   * `status` as success would report a reverted transaction as successful.
   */
  for (const status of [undefined, null, '0x2', 1, 'success', '0x']) {
    const raw = successReceipt();
    if (status === undefined) delete raw['status'];
    else raw['status'] = status;

    const result = parseRawReceipt(raw);
    assert.equal(result.ok, false, `status ${JSON.stringify(status)} must be refused`);
    if (!result.ok) assert.equal(result.code, 'MALFORMED_STATUS');
  }
});

test('R18 R-5 a malformed quantity is refused rather than becoming NaN or 0', () => {
  for (const bad of ['not-hex', '0xzz', 123, null, '0x']) {
    const result = parseRawReceipt(successReceipt({ gasUsed: bad }));
    assert.equal(result.ok, false, `gasUsed ${JSON.stringify(bad)} must be refused`);
    if (!result.ok) assert.equal(result.code, 'MALFORMED_QUANTITY');
  }
});

test('R18 R-6 a malformed hash or address is refused', () => {
  const badHashes = ['0xdead', 42, null, '0x' + 'zz'.repeat(32)];
  for (const bad of badHashes) {
    const result = parseRawReceipt(successReceipt({ transactionHash: bad }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'MALFORMED_HASH');
  }

  const badAddress = parseRawReceipt(successReceipt({ from: '0xdead' }));
  assert.equal(badAddress.ok, false);
  if (!badAddress.ok) assert.equal(badAddress.code, 'MALFORMED_HASH');
});

test('R18 R-7 a missing effectiveGasPrice is refused rather than assumed zero', () => {
  /*
   * A fee computed from an absent gas price would be silently 0, which would
   * understate what the sponsor actually paid. Refuse instead.
   */
  const raw = successReceipt();
  delete raw['effectiveGasPrice'];
  delete raw['gasPrice'];

  const result = parseRawReceipt(raw);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'MALFORMED_QUANTITY');
});

test('R18 R-8 a legacy gasPrice is accepted when effectiveGasPrice is absent', () => {
  const raw = successReceipt();
  delete raw['effectiveGasPrice'];
  raw['gasPrice'] = '0x2540be400';

  const result = parseRawReceipt(raw);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.receipt.gasPrice, 10_000_000_000n);
});

test('R18 R-9 malformed logs are refused', () => {
  for (const logs of [null, 'logs', {}, [null], [{ address: '0xdead' }]]) {
    const result = parseRawReceipt(successReceipt({ logs }));
    assert.equal(result.ok, false, `logs ${JSON.stringify(logs)} must be refused`);
    if (!result.ok) assert.equal(result.code, 'MALFORMED_LOGS');
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 3. NOTHING IS INVENTED
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 R-10 the payer IS read from the receipt (corrected in R18.1)', () => {
  /*
   * R18.0 asserted the opposite and was wrong. Live submission on Pharos
   * Atlantic returned `payer` and `type: 0x53` in every 0x53 receipt, so the
   * node-reported payer is now authoritative.
   *
   * What must still hold: a caller-supplied payer is a FALLBACK only, used when
   * the node omits the field — never an override of what the chain reported.
   */
  const raw = successReceipt({ payer: PAYER });

  const fromReceipt = parseRawReceipt(raw);
  assert.equal(fromReceipt.ok, true);
  if (fromReceipt.ok) {
    assert.equal(
      fromReceipt.receipt.payer?.toLowerCase(),
      PAYER,
      'the node-reported payer must be read, not discarded',
    );
  }

  /* The node's value wins over a conflicting caller-supplied one. */
  const other = '0x1111111111111111111111111111111111111111';
  const conflicting = parseRawReceipt(raw, { payer: other as `0x${string}` });
  assert.equal(conflicting.ok, true);
  if (conflicting.ok) {
    assert.equal(
      conflicting.receipt.payer?.toLowerCase(),
      PAYER,
      'a caller-supplied payer must never override the chain-reported one',
    );
  }

  /* When the node omits it, the caller-supplied value is used. */
  const noPayer = successReceipt();
  const fallback = parseRawReceipt(noPayer, { payer: other as `0x${string}` });
  assert.equal(fallback.ok, true);
  if (fallback.ok) {
    assert.equal(fallback.receipt.payer?.toLowerCase(), other);
  }

  /* And with neither, it stays absent rather than being invented. */
  const neither = parseRawReceipt(noPayer);
  assert.equal(neither.ok, true);
  if (neither.ok) assert.equal(neither.receipt.payer, undefined);
});

test('R18 R-11 a revert reason is never invented', () => {
  const result = parseRawReceipt(revertedReceipt());
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(
    result.receipt.revertReason,
    undefined,
    'a status-0 receipt does not tell us WHY; the reason must stay absent',
  );
});

test('R18 R-12 a node-reported revert reason is passed through verbatim', () => {
  const result = parseRawReceipt(
    revertedReceipt({ revertReason: 'execution reverted: quota exhausted' }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.receipt.revertReason, 'execution reverted: quota exhausted');
  }
});

test('R18 R-13 an unknown timestamp is 0n, never a fabricated time', () => {
  const result = parseRawReceipt(successReceipt());
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.receipt.timestamp, 0n, 'absent block read means 0n, not now()');
  }

  const supplied = parseRawReceipt(successReceipt(), { timestamp: 1_700_000_000n });
  assert.equal(supplied.ok, true);
  if (supplied.ok) assert.equal(supplied.receipt.timestamp, 1_700_000_000n);
});

test('R18 R-14 the parser never throws, whatever it is handed', () => {
  const hostile: unknown[] = [
    null,
    undefined,
    0,
    '',
    'x',
    [],
    {},
    { status: '0x1' },
    { status: '0x1', logs: 'no' },
    Object.create(null),
    new Proxy({}, { get: () => { throw new Error('hostile'); } }),
  ];

  for (const raw of hostile) {
    /* Must resolve to a result object; never throw. */
    const result = parseRawReceipt(raw);
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) assert.equal(typeof result.code, 'string');
  }
});
