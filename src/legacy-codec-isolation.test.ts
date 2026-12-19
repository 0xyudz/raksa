/**
 * RAKSA — R19.2: legacy codec deprecation and isolation
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * `src/transaction-builder.ts` is a Phase 2A codec that predates the canonical
 * `0x53 ‖ rlp(14 fields)` envelope. It is non-canonical by construction:
 *
 *   - its encoder concatenates hex fields with no RLP framing,
 *   - its decoder ignores the payload and returns a placeholder,
 *   - its hash is `keccak256(encodePacked(...))`, not the protocol hash.
 *
 * R19.2 does NOT repair it (a codec rewrite is out of scope and the behaviour
 * is retained for compatibility). R19.2 instead makes the boundary explicit:
 *
 *   1. Every legacy entry point carries a `@deprecated` marker that survives
 *      into the emitted `.d.ts`, so an editor or a doc generator sees it.
 *   2. No authoritative module imports the legacy codec: the 0x53 adapter and
 *      the native protocol module reach their own encoders/decoders/hashers.
 *   3. The legacy codec's output is refused by the authoritative verifier, and
 *      its decoder returns placeholder values for a real envelope. This is the
 *      evidence that the two codecs are NOT interchangeable.
 *   4. The legacy exports still exist, with unchanged shapes: deprecation is
 *      not a breaking public API change.
 *
 * OFFLINE: no network, no signing, no broadcast. The envelope is a tracked
 * recorded payload from `evidence/step2/run0-payload.txt`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned and its `test` script enumerates explicit
 * dist paths, so this file is side-loaded from `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SponsoredTransactionBuilder,
  calculateSponsoredTransactionHash,
  decodeSponsoredTransaction,
  encodeSignedSponsoredTransaction,
  validateSponsoredTransaction,
} from './transaction-builder.js';
import type { SponsoredTransaction } from './types.js';
import {
  computeTransactionHash,
  verifySenderFromEnvelope,
} from './application/pharos-0x53/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');
const SRC_ROOT = resolve(PACKAGE_ROOT, 'src');

/** A real, receipt-verified 0x53 envelope (Challenge 02 `run(0)`). */
const RECORDED_ENVELOPE = readFileSync(
  resolve(PACKAGE_ROOT, 'evidence/step2/run0-payload.txt'),
  'utf8',
).trim();

const RECORDED_TX_HASH =
  '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c';
const RECORDED_SENDER = '0xee860b6c3bc592459f3566dfbcc376cc057330bc';

const ADDRESS = '0x0000000000000000000000000000000000000001' as const;
const PAYER = '0x0000000000000000000000000000000000000002' as const;

/** A legacy-shaped signed transaction, used only to exercise the legacy codec. */
const LEGACY_TX: SponsoredTransaction = {
  type: 0x53,
  chainId: 688689,
  nonce: 3,
  gasPrice: 1_000_000_000n,
  gasLimit: 21_000n,
  to: ADDRESS,
  value: 0n,
  data: '0xa444f5e9',
  payer: PAYER,
  v: 27,
  r: ('0x' + '1'.repeat(64)) as `0x${string}`,
  s: ('0x' + '2'.repeat(64)) as `0x${string}`,
};

/* ──────────────────────────────────────────────────────────────────────────
 * 1. Deprecation markers
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 LEG-1 every legacy codec export carries a @deprecated marker', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'transaction-builder.ts'), 'utf8');
  const exported = [
    'SponsoredTransactionBuilder',
    'encodeSignedSponsoredTransaction',
    'decodeSponsoredTransaction',
    'calculateSponsoredTransactionHash',
    'validateSponsoredTransaction',
  ];

  for (const name of exported) {
    const index = source.search(
      new RegExp(`export (?:class|function) ${name}\\b`),
    );
    assert.ok(index > 0, `${name} must still be exported`);

    /*
     * The JSDoc block immediately preceding the declaration. Search backwards
     * for the closing delimiter and require `@deprecated` inside that block.
     */
    const before = source.slice(0, index);
    const close = before.lastIndexOf('*/');
    const open = before.lastIndexOf('/**', close);
    assert.ok(close > 0 && open >= 0, `${name} must have a JSDoc block`);
    const block = before.slice(open, close + 2);

    assert.match(
      block,
      /@deprecated/,
      `${name} must carry an @deprecated tag so editors and docs surface it`,
    );
    assert.match(
      block,
      /NON-CANONICAL|non-canonical|not the canonical|legacy Phase 2A/i,
      `${name} must state why it is deprecated, not merely that it is`,
    );
  }
});

test('R19.2 LEG-2 the module header declares the codec non-canonical and names the real one', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'transaction-builder.ts'), 'utf8');

  assert.match(source, /NON-CANONICAL/);
  assert.match(source, /raksa\/pharos-0x53/);
  assert.match(source, /raksa\/native-sponsored/);
  assert.match(
    source,
    /not repaired here/i,
    'the deprecation note must not imply the codec was fixed',
  );
});

test('R19.2 LEG-3 the deprecation survives into the emitted type declarations', () => {
  /*
   * `@deprecated` in the source is only useful if it reaches consumers. `tsc`
   * copies JSDoc onto the emitted `.d.ts`, so this asserts the built artefact a
   * downstream editor reads.
   */
  const dts = readFileSync(resolve(PACKAGE_ROOT, 'dist/transaction-builder.d.ts'), 'utf8');

  const declarations = [
    'SponsoredTransactionBuilder',
    'encodeSignedSponsoredTransaction',
    'decodeSponsoredTransaction',
    'calculateSponsoredTransactionHash',
    'validateSponsoredTransaction',
  ];

  for (const name of declarations) {
    const index = dts.search(new RegExp(`export declare (?:class|function) ${name}\\b`));
    assert.ok(index > 0, `${name} must be declared in the emitted .d.ts`);
    const before = dts.slice(0, index);
    const close = before.lastIndexOf('*/');
    const open = before.lastIndexOf('/**', close);
    assert.ok(open >= 0, `${name} must carry a JSDoc block in the .d.ts`);
    assert.match(
      before.slice(open, close + 2),
      /@deprecated/,
      `${name} must be marked @deprecated in the published declarations`,
    );
  }
});

test('R19.2 LEG-4 the barrel marks the legacy group and the factory as deprecated', () => {
  const barrel = readFileSync(resolve(SRC_ROOT, 'index.ts'), 'utf8');

  assert.match(barrel, /legacy Phase 2A — NON-CANONICAL codec/);

  /*
   * The JSDoc precedes the declaration, so search backwards from it the same
   * way LEG-1 does rather than slicing forwards.
   */
  const declaration = 'export function createSponsoredTransactionBuilder';
  const index = barrel.indexOf(declaration);
  assert.ok(index > 0, 'createSponsoredTransactionBuilder must still be exported');

  const before = barrel.slice(0, index);
  const close = before.lastIndexOf('*/');
  const open = before.lastIndexOf('/**', close);
  assert.ok(open >= 0 && close > open, 'the factory must have a JSDoc block');

  const doc = before.slice(open, close + 2);
  assert.match(doc, /@deprecated/);
  assert.match(doc, /raksa\/native-sponsored/);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. Isolation: no authoritative module imports the legacy codec
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 LEG-5 the 0x53 adapter never imports the legacy codec', () => {
  const directory = resolve(SRC_ROOT, 'application/pharos-0x53');
  const offenders: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
      const source = readFileSync(full, 'utf8');
      if (/transaction-builder/.test(source)) {
        offenders.push(full.slice(PACKAGE_ROOT.length + 1));
      }
    }
  };
  walk(directory);

  assert.deepEqual(
    offenders,
    [],
    'the authoritative 0x53 adapter must not route through the legacy codec',
  );
});

test('R19.2 LEG-6 the native protocol module never imports the legacy codec', () => {
  const directory = resolve(SRC_ROOT, 'application/native-sponsored-transaction');
  const offenders: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
      const source = readFileSync(full, 'utf8');
      if (/transaction-builder/.test(source)) {
        offenders.push(full.slice(PACKAGE_ROOT.length + 1));
      }
    }
  };
  walk(directory);

  assert.deepEqual(
    offenders,
    [],
    'the canonical protocol module must not route through the legacy codec',
  );
});

test('R19.2 LEG-7 the only production importer of the legacy codec is the root barrel', () => {
  /*
   * The legacy module is still reachable from `raksa` (compatibility), but no
   * other production module may depend on it. A new importer would quietly
   * spread the non-canonical codec into a path that claims to be canonical.
   */
  const importers: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
      const relative = full.slice(PACKAGE_ROOT.length + 1).replace(/\\/g, '/');
      if (relative === 'src/transaction-builder.ts') continue;
      const source = readFileSync(full, 'utf8');
      if (/from ['"][^'"]*transaction-builder(\.js)?['"]/.test(source)) {
        importers.push(relative);
      }
    }
  };
  walk(SRC_ROOT);

  assert.deepEqual(importers, ['src/index.ts']);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. The two codecs are not interchangeable
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 LEG-8 the authoritative verifier accepts the recorded envelope', async () => {
  const result = await verifySenderFromEnvelope(RECORDED_ENVELOPE);

  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.equal(result.sender, RECORDED_SENDER);
  assert.equal(result.transactionHash, RECORDED_TX_HASH);
});

test('R19.2 LEG-9 the legacy decoder returns placeholders for a real envelope', () => {
  /*
   * The defect the deprecation note describes: `decodeSponsoredTransaction`
   * never reads the payload. On a genuine, receipt-verified envelope it reports
   * a zero nonce, a zero gas limit, a zero address payer and empty signature
   * scalars. Nothing derived from it is evidence about the envelope.
   */
  const decoded = decodeSponsoredTransaction(RECORDED_ENVELOPE as `0x${string}`);

  assert.equal(decoded.type, 0x53);
  assert.equal(decoded.nonce, 0, 'the real nonce is 2; the placeholder says 0');
  assert.equal(decoded.gasLimit, 0n);
  assert.equal(decoded.gasPrice, 0n);
  assert.equal(decoded.payer, '0x0000000000000000000000000000000000000000');
  assert.equal(decoded.r, '0x');
  assert.equal(decoded.s, '0x');
});

test('R19.2 LEG-10 the legacy decoder output cannot stand in for the authoritative decode', async () => {
  const verified = await verifySenderFromEnvelope(RECORDED_ENVELOPE);
  assert.equal(verified.status, 'VERIFIED');
  if (verified.status !== 'VERIFIED') return;

  const legacy = decodeSponsoredTransaction(RECORDED_ENVELOPE as `0x${string}`);

  assert.notEqual(legacy.nonce, Number(verified.transaction.nonce));
  assert.notEqual(legacy.payer.toLowerCase(), verified.transaction.payer.toLowerCase());
  assert.notEqual(
    legacy.payer.toLowerCase(),
    '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    'the real payer is the ChallengeSponsor contract, not the zero address',
  );
});

test('R19.2 LEG-11 the legacy encoder output is refused by the authoritative verifier', async () => {
  /*
   * The strongest isolation statement available: feed the legacy encoder's own
   * output to `verifySenderFromEnvelope`. The authoritative boundary must refuse
   * it. If this ever returned VERIFIED, the legacy codec would have become a
   * second, unverified route into the protocol.
   *
   * Two probes, because the first one is almost too easy:
   *
   *   1. AS EMITTED — the legacy encoder concatenates unpadded `toHex` fields,
   *      so the result has an ODD number of hex digits. It is not even a valid
   *      byte string, and the verifier rejects it at the framing check.
   *   2. PADDED TO WHOLE BYTES — the most charitable reading. Even after
   *      appending the missing nibble, the concatenation is not RLP, so the
   *      decoder still refuses it.
   */
  const encoded = encodeSignedSponsoredTransaction(LEGACY_TX);
  assert.ok(encoded.startsWith('0x53'), 'the legacy encoder still prefixes the type byte');
  assert.equal(
    (encoded.length - 2) % 2,
    1,
    'the legacy encoder concatenates unpadded hex fields, producing an odd nibble count',
  );

  const asEmitted = await verifySenderFromEnvelope(encoded);
  assert.notEqual(asEmitted.status, 'VERIFIED');
  assert.equal(asEmitted.status, 'INVALID');
  if (asEmitted.status === 'INVALID') {
    assert.equal(asEmitted.stage, 'DECODE');
    assert.equal(asEmitted.code, 'INVALID_HEX');
  }

  /* Charitable variant: make the nibble count even. Still not RLP. */
  const padded = `${encoded}0`;
  assert.equal((padded.length - 2) % 2, 0);

  const asPadded = await verifySenderFromEnvelope(padded);
  assert.notEqual(asPadded.status, 'VERIFIED');
  assert.equal(asPadded.status, 'INVALID');
  if (asPadded.status === 'INVALID') {
    assert.equal(asPadded.stage, 'DECODE');
  }
});

test('R19.2 LEG-12 the legacy hash is not the protocol transaction hash', () => {
  /*
   * `computeTransactionHash` hashes `0x53 ‖ rlp(14 fields)`; the legacy
   * function hashes `encodePacked(...)` over a Phase 2A struct. They must
   * disagree, so a hash from the legacy function can never be mistaken for a
   * chain-verifiable transaction hash.
   */
  const protocolHash = computeTransactionHash(RECORDED_ENVELOPE);
  const legacyHash = calculateSponsoredTransactionHash(LEGACY_TX);

  assert.equal(protocolHash, RECORDED_TX_HASH);
  assert.match(legacyHash, /^0x[0-9a-f]{64}$/);
  assert.notEqual(legacyHash, protocolHash);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. Compatibility: deprecation is not removal
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 LEG-13 the legacy exports keep their names, kinds and behaviour', () => {
  assert.equal(typeof SponsoredTransactionBuilder, 'function');
  assert.equal(typeof encodeSignedSponsoredTransaction, 'function');
  assert.equal(typeof decodeSponsoredTransaction, 'function');
  assert.equal(typeof calculateSponsoredTransactionHash, 'function');
  assert.equal(typeof validateSponsoredTransaction, 'function');

  /* Behaviour retained: the builder still builds the Phase 2A shape. */
  const built = new SponsoredTransactionBuilder(688689)
    .setNonce(1)
    .setGasPrice(2n)
    .setGasLimit(21_000n)
    .setTo(ADDRESS)
    .setPayer(PAYER)
    .buildUnsigned();
  assert.equal(built.type, 0x53);
  assert.equal(built.nonce, 1);
  assert.equal(built.payer, PAYER);

  /* Behaviour retained: validation still accepts a legacy-shaped transaction. */
  assert.equal(validateSponsoredTransaction(LEGACY_TX).valid, true);

  /* Behaviour retained: the encoder still round-trips through the placeholder. */
  const encoded = encodeSignedSponsoredTransaction(LEGACY_TX);
  assert.equal(decodeSponsoredTransaction(encoded).type, 0x53);
});

test('R19.2 LEG-14 the legacy exports are still reachable from the root barrel', async () => {
  /*
   * Deprecating a public export is not removing it. A downstream consumer that
   * already imports these names must keep compiling and running; removal would
   * be a breaking change requiring explicit owner approval.
   */
  const barrel = (await import('./index.js')) as Record<string, unknown>;

  for (const name of [
    'SponsoredTransactionBuilder',
    'encodeSignedSponsoredTransaction',
    'decodeSponsoredTransaction',
    'calculateSponsoredTransactionHash',
    'validateSponsoredTransaction',
    'createSponsoredTransactionBuilder',
  ]) {
    assert.ok(name in barrel, `${name} must remain exported from the root barrel`);
    assert.equal(typeof barrel[name], 'function', `${name} must still be callable`);
  }
});
