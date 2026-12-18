/**
 * RAKSA — R15.1 Workstream A/E: chain-id canonicalization tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * The chain id used to be an independently maintained literal in more than a
 * dozen production modules, and each of those modules spelled it differently:
 * `688689`, `688689n`, `'688689'`, `0xa8231`, `BigInt(688689)`. Two spellings
 * of the same chain can disagree with a naive comparison, and a malformed value
 * could be silently coerced into the expected chain.
 *
 * This suite pins the ONE parser every consumer now shares:
 *
 *   1. `parseChainId` accepts decimal, `0x`-hex, safe integer and bigint, and
 *      refuses everything else — including `0`, negatives, exponents, signs,
 *      separators, floats, and values wider than uint64.
 *   2. `normalizeChainId` returns the canonical DECIMAL string or `null`.
 *      `null` means "not a chain id" — never "use the configured chain".
 *   3. `chainIdsEqual` compares BY VALUE, so `688689` and `0xa8231` are equal
 *      and an unparseable side is equal to nothing, not even itself.
 *   4. The Atlantic chain id has exactly ONE declaration in production code:
 *      `PHAROS_ATLANTIC_CONFIG.chainId` in `src/network.ts`. Every other
 *      production module derives from it.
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
  MAX_CHAIN_ID,
  chainIdsEqual,
  normalizeChainId,
  parseChainId,
} from './chain-id.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * The test runs from `dist/`, so the repository root is one level up and the
 * TypeScript sources live in `src/` beside it.
 */
const PACKAGE_ROOT = resolve(HERE, '..');
const SRC_ROOT = resolve(PACKAGE_ROOT, 'src');

/** A safe label for any value, including bigint and symbol, for assertions. */
function label(value: unknown): string {
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'symbol') return 'Symbol';
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/* ──────────────────────────────────────────────────────────────────────────
 * 1. Parsing
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 CH-1 decimal and 0x-hex spellings of the same chain parse to one value', () => {
  const decimal = parseChainId('688689');
  const hex = parseChainId('0xa8231');
  const upperHex = parseChainId('0XA8231');
  const padded = parseChainId('00688689');

  for (const parsed of [decimal, hex, upperHex, padded]) {
    assert.equal(parsed.ok, true, 'each spelling must parse');
    if (!parsed.ok) continue;
    assert.equal(parsed.value, 688689n);
    assert.equal(parsed.decimal, '688689');
    assert.equal(parsed.hex, '0xa8231');
  }
});

test('R15.1 CH-2 integers, bigints and surrounding whitespace are accepted', () => {
  for (const input of [688689, 688689n, ' 688689 ', '\t0xa8231\n', ' 0XA8231 ']) {
    const parsed = parseChainId(input);
    assert.equal(parsed.ok, true, `${label(input)} must parse`);
    if (parsed.ok) assert.equal(parsed.decimal, '688689');
  }
});

test('R15.1 CH-3 the whole uint64 range is representable and one past it is refused', () => {
  const max = parseChainId(MAX_CHAIN_ID.toString());
  assert.equal(max.ok, true);
  if (max.ok) assert.equal(max.value, MAX_CHAIN_ID);

  const hexMax = parseChainId(`0x${MAX_CHAIN_ID.toString(16)}`);
  assert.equal(hexMax.ok, true);

  const over = parseChainId((MAX_CHAIN_ID + 1n).toString());
  assert.equal(over.ok, false);
  if (!over.ok) assert.match(over.reason, /uint64/i);
});

test('R15.1 CH-4 malformed chain ids are refused, never coerced', () => {
  /*
   * Each of these has been a real source of a wrong "match" in one parser or
   * another: `parseInt('688689abc', 16)` accepts a prefix, `Number('1e6')`
   * accepts an exponent, and `BigInt('')` throws. None of them may parse.
   */
  const refused: unknown[] = [
    '',
    '   ',
    '0x',
    '0x0',
    '0',
    0,
    0n,
    '-1',
    '-688689',
    -688689,
    '+688689',
    '1e6',
    '1E6',
    '1.0',
    '688689.0',
    '1,000',
    '688 689',
    '0xzz',
    '0x1234567890abcdef0x',
    '688689abc',
    'atlantic',
    'Pharos Atlantic',
    '0b1010',
    '0o777',
    'Infinity',
    'NaN',
    null,
    undefined,
    true,
    false,
    {},
    [],
    [688689],
    { chainId: 688689 },
    Number.MAX_SAFE_INTEGER + 1,
    1.5,
    Symbol('688689'),
  ];

  for (const input of refused) {
    const parsed = parseChainId(input);
    assert.equal(
      parsed.ok,
      false,
      `${label(input)} must be refused`,
    );
    assert.equal(
      normalizeChainId(input),
      null,
      'normalizeChainId must return null, never a substituted chain',
    );
  }
});

test('R15.1 CH-5 zero is refused because an "unknown" sentinel must not pass as a chain', () => {
  for (const input of ['0', '0x0', '000', 0, 0n, ' 0x00 ']) {
    const parsed = parseChainId(input);
    assert.equal(parsed.ok, false, `${String(input)} must be refused`);
    if (!parsed.ok) assert.match(parsed.reason, /positive/i);
  }
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. Normalization and comparison
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 CH-6 normalizeChainId always yields the canonical decimal string', () => {
  assert.equal(normalizeChainId('0xa8231'), '688689');
  assert.equal(normalizeChainId('0XA8231'), '688689');
  assert.equal(normalizeChainId('688689'), '688689');
  assert.equal(normalizeChainId(' 0xa8231 '), '688689');
  assert.equal(normalizeChainId(688689), '688689');
  assert.equal(normalizeChainId(688689n), '688689');
  assert.equal(normalizeChainId('0x1'), '1');
  assert.equal(normalizeChainId('0xffffffffffffffff'), MAX_CHAIN_ID.toString());
});

test('R15.1 CH-7 chainIdsEqual compares by value across spellings', () => {
  assert.equal(chainIdsEqual('688689', '0xa8231'), true);
  assert.equal(chainIdsEqual('0xa8231', '0XA8231'), true);
  assert.equal(chainIdsEqual(688689, '688689'), true);
  assert.equal(chainIdsEqual(688689n, '0xa8231'), true);
  assert.equal(chainIdsEqual(' 688689 ', '688689'), true);
});

test('R15.1 CH-8 an unparseable side is equal to nothing, including itself', () => {
  /*
   * This is the property that keeps a failed read from being mistaken for a
   * match. `'' === ''` and `null === null` are true in JavaScript; neither may
   * be true here, because "I could not read the chain" is not "the chain is the
   * one I expected".
   */
  const unparseable: unknown[] = ['', null, undefined, '0x', 'atlantic', '0', 0, NaN];
  for (const left of unparseable) {
    for (const right of [...unparseable, '688689', '0xa8231']) {
      assert.equal(
        chainIdsEqual(left, right),
        false,
        `chainIdsEqual(${JSON.stringify(left)}, ${JSON.stringify(right)}) must be false`,
      );
    }
  }
});

test('R15.1 CH-9 different chains are not equal, in either direction', () => {
  assert.equal(chainIdsEqual('688689', '688690'), false);
  assert.equal(chainIdsEqual('688689', '1337'), false);
  assert.equal(chainIdsEqual('0xa8231', '0xa8232'), false);
  assert.equal(chainIdsEqual('688689', '0x539'), false);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. One declaration
 * ────────────────────────────────────────────────────────────────────────── */

function listTypeScriptFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = resolve(directory, entry.name);
    if (entry.isDirectory()) found.push(...listTypeScriptFiles(full));
    else if (entry.name.endsWith('.ts')) found.push(full);
  }
  return found;
}

/** Remove block and line comments so prose cannot satisfy a source pin. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * Remove the CONTENTS of quoted strings, keeping the quotes.
 *
 * A chain id inside a sentence ("…in decimal (688689) or 0x-prefixed hex…") is
 * documentation, not a decision. A chain id used as a VALUE is either a numeric
 * literal in code or a string literal that is nothing but the id — both are
 * still detected below.
 */
function blankStringContents(source: string): string {
  return source.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, (_match, quote: string) => {
    return `${quote}${quote}`;
  });
}

test('R15.1 CH-10 the chain id is declared once in production code', () => {
  /*
   * Two shapes count as a second source of truth:
   *   - a numeric literal in code (`688689`, `688689n`, `0xa8231`), and
   *   - a string literal that is nothing but the id (`'688689'`, `"0xa8231"`),
   *     which is what a naive string comparison would use.
   *
   * Prose inside a longer message is deliberately NOT flagged: an error message
   * that explains the expected chain id is documentation, not a decision.
   *
   * The single intentional exception is `submission.ts`, which holds
   * `ATLANTIC_CHAIN_ID = 688689n` and is pinned there by an existing R12.3k
   * guard (K-1). It is listed explicitly rather than by pattern, so a NEW
   * exception cannot be added without editing this list.
   */
  const allowed = new Set(['network.ts', 'application/pharos-0x53/submission.ts']);

  const numericLiteral = /\b688689\b|0xa8231\b/i;
  const stringLiteral = /(['"`])\s*(?:688689|0xa8231)\s*\1/i;

  const offenders: string[] = [];
  for (const file of listTypeScriptFiles(SRC_ROOT)) {
    const relative = file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/');
    if (relative.endsWith('.test.ts')) continue;
    if (allowed.has(relative)) continue;

    const code = stripComments(readFileSync(file, 'utf8'));
    if (numericLiteral.test(blankStringContents(code)) || stringLiteral.test(code)) {
      offenders.push(relative);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'these production modules restate the Atlantic chain id instead of deriving it ' +
      'from PHAROS_ATLANTIC_CONFIG.chainId',
  );
});

test('R15.1 CH-11 network.ts is the single declaration and holds the expected value', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'network.ts'), 'utf8');
  const declarations = source.match(/\bchainId:\s*688689\b/g) ?? [];
  assert.equal(
    declarations.length,
    1,
    'network.ts must declare the Atlantic chain id exactly once',
  );
  assert.equal(PHAROS_ATLANTIC_CONFIG.chainId, 688689);
  assert.equal(normalizeChainId(PHAROS_ATLANTIC_CONFIG.chainId), '688689');
});

test('R15.1 CH-12 chain-id.ts is a leaf: no imports, no I/O, no network', () => {
  /*
   * The module is imported by the SDK barrel, the web layer and the CLI. If it
   * ever grew an import, it could drag a dependency (or a transport) into all
   * three. Keeping it a leaf is what makes that impossible.
   */
  const code = stripComments(readFileSync(resolve(SRC_ROOT, 'chain-id.ts'), 'utf8'));

  assert.equal(/^\s*import\s/m.test(code), false, 'chain-id.ts must not import anything');
  assert.equal(/\brequire\s*\(/.test(code), false, 'chain-id.ts must not require anything');
  assert.equal(/\bfetch\s*\(/.test(code), false, 'chain-id.ts must not perform I/O');
  assert.equal(/\bprocess\b/.test(code), false, 'chain-id.ts must not read the environment');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. Consumers derive from the single declaration
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 CH-13 the web configuration profile derives its chain id from network.ts', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'web/config.ts'), 'utf8');
  assert.match(
    source,
    /PHAROS_ATLANTIC_CONFIG\.chainId/,
    'web/config.ts must derive the Atlantic chain id from PHAROS_ATLANTIC_CONFIG',
  );
});

test('R15.1 CH-14 the draft assessor derives its expected chain id from network.ts', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'application/native-transfer-draft.ts'), 'utf8');
  assert.match(
    source,
    /PHAROS_ATLANTIC_CONFIG\.chainId/,
    'the draft assessor must derive the expected chain id from PHAROS_ATLANTIC_CONFIG',
  );
  assert.match(
    source,
    /chainIdsEqual\(/,
    'the draft assessor must compare chain ids by value, not by spelling',
  );
});

test('R15.1 CH-15 the evidence payload derives every network value from network.ts', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'web/evidence.ts'), 'utf8');
  assert.match(
    source,
    /PHAROS_ATLANTIC_CONFIG\.chainId/,
    'the evidence payload must derive the chain id from PHAROS_ATLANTIC_CONFIG',
  );
});

test('R15.1 CH-16 the wallet readiness check compares by value and fails closed', () => {
  const source = readFileSync(
    resolve(SRC_ROOT, 'application/challenge-wallets/readiness.ts'),
    'utf8',
  );
  assert.match(
    source,
    /parseChainId\(/,
    'readiness must parse the observed chain id rather than compare strings',
  );
  assert.equal(
    /EXPECTED_CHAIN_ID\s*=\s*688689/.test(source),
    false,
    'readiness must not restate the expected chain id as a literal',
  );
});
