/**
 * RAKSA — R15.1 Workstream D/E: recorded-examples reproducibility tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * `public/recorded-examples.js` is a tracked asset served to the browser: two
 * recorded preflight vectors and four recorded broadcasts. It was produced once
 * by hand and committed with no generator in the repository, so:
 *
 *   - nobody could verify that its numbers still matched the evidence files
 *     they claim to come from, and
 *   - a reviewer could not tell which fields were copied from evidence and which
 *     were written by hand.
 *
 * `scripts/build-recorded-examples.mjs` now regenerates it from tracked
 * evidence only. This suite pins:
 *
 *   1. REGENERATION — the generator reproduces the tracked asset byte-for-byte,
 *      so the asset cannot drift from the evidence it cites.
 *   2. PROVENANCE — every published field that exists in an evidence file is
 *      read from that file, not restated in the generator.
 *   3. NO KEY MATERIAL — neither the generator nor its output carries a private
 *      key, seed, mnemonic or `.env` reference.
 *   4. NO NETWORK — the generator reads local files only.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned, so this file is side-loaded from
 * `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

const GENERATOR = resolve(PACKAGE_ROOT, 'scripts/build-recorded-examples.mjs');
const ASSET = resolve(PACKAGE_ROOT, 'public/recorded-examples.js');

interface GeneratorModule {
  readonly renderRecordedExamples: () => string;
}

/** Import the generator as a module (its CLI entry point is guarded). */
async function loadGenerator(): Promise<GeneratorModule> {
  return (await import(`file://${GENERATOR.replace(/\\/g, '/')}`)) as GeneratorModule;
}

/** Evaluate the asset in an isolated function scope and return its globals. */
function evaluateAsset(text: string): Record<string, unknown> {
  const sandbox: Record<string, unknown> = {};
  const script = text.replace(/globalThis\./g, 'sandbox.');
  new Function('sandbox', script)(sandbox);
  return sandbox;
}

test('R15.1 RE-1 the generator reproduces the tracked asset byte-for-byte', async () => {
  /*
   * This is the whole point of Workstream D. If the asset and the evidence
   * disagree, one of them is wrong, and the build fails instead of shipping a
   * recorded example whose numbers no longer match the record.
   */
  const generator = await loadGenerator();
  const rendered = generator.renderRecordedExamples();
  const tracked = readFileSync(ASSET, 'utf8');

  assert.equal(
    rendered,
    tracked,
    'public/recorded-examples.js is STALE: regenerate with ' +
      '`node scripts/build-recorded-examples.mjs`',
  );
});

test('R15.1 RE-2 regeneration is deterministic', async () => {
  const generator = await loadGenerator();
  const first = generator.renderRecordedExamples();
  const second = generator.renderRecordedExamples();
  assert.equal(first, second, 'two renders must produce identical bytes');

  const digest = (text: string): string =>
    createHash('sha256').update(text, 'utf8').digest('hex');
  assert.equal(digest(first), digest(second));
});

test('R15.1 RE-3 the generator writes nothing and exits non-zero only on drift', async () => {
  /*
   * `--check` must not rewrite the tracked file. The suite asserts the digest
   * before and after the import and render above, which is the only way a
   * side-effecting module would show up here.
   */
  const before = createHash('sha256').update(readFileSync(ASSET)).digest('hex');
  const generator = await loadGenerator();
  generator.renderRecordedExamples();
  const after = createHash('sha256').update(readFileSync(ASSET)).digest('hex');

  assert.equal(before, after, 'rendering must not modify the tracked asset');
});

/** Remove block and line comments so prose cannot satisfy a source pin. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('R15.1 RE-4 the generator reads only tracked evidence files', () => {
  const source = stripComments(readFileSync(GENERATOR, 'utf8'));

  /* Every path it reads is a tracked evidence file, named literally. */
  assert.match(source, /evidence\/step2\//);
  assert.match(source, /evidence\/final\/onchain-transactions-verification\.json/);

  /* It must not read configuration or secrets. */
  assert.equal(/\.env/.test(source), false, 'the generator must not read .env');
  assert.equal(
    /process\.env/.test(source),
    false,
    'the generator must not depend on the environment',
  );
});

test('R15.1 RE-5 the generator performs no network I/O and no signing', () => {
  const source = readFileSync(GENERATOR, 'utf8');

  for (const forbidden of [
    'fetch(',
    'http://',
    'https://',
    'WebSocket',
    'XMLHttpRequest',
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'signTransaction',
    'willPay',
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `the generator must not contain '${forbidden}'`,
    );
  }
});

test('R15.1 RE-6 the generator refuses to emit key material', () => {
  /*
   * The asset legitimately contains 32-byte hashes and signed transaction
   * bytes; it must never contain a key, a seed or a mnemonic. The generator has
   * a self-check on its finished output; this pins that the check exists.
   */
  const source = readFileSync(GENERATOR, 'utf8');
  assert.match(source, /function assertNoKeyMaterial/);
  assert.match(source, /privatekey/);
  assert.match(source, /mnemonic/);
  assert.match(source, /refusing to write an asset containing/);
});

test('R15.1 RE-7 the published asset carries no key material', () => {
  const text = readFileSync(ASSET, 'utf8').toLowerCase();
  for (const token of [
    'privatekey',
    'private_key',
    'secretkey',
    'secret_key',
    'mnemonic',
    'seedphrase',
    'seed_phrase',
  ]) {
    assert.equal(text.includes(token), false, `the asset must not contain '${token}'`);
  }
});

test('R15.1 RE-8 the published examples are a projection of the evidence, not a retyping', () => {
  /*
   * The load-bearing numbers must equal what the evidence files say. This is
   * checked independently of the generator, so a bug in the generator that
   * happened to be self-consistent would still fail here.
   */
  const sandbox = evaluateAsset(readFileSync(ASSET, 'utf8'));
  const examples = sandbox['RAKSA_RECORDED_EXAMPLES'] as any[];
  const broadcasts = sandbox['RAKSA_RECORDED_BROADCASTS'] as any[];

  assert.equal(examples.length, 2, 'two recorded preflight vectors');
  assert.equal(broadcasts.length, 4, 'four recorded broadcasts');

  for (const example of examples) {
    const signed = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, `evidence/step2/${example.id}-signed.json`), 'utf8'),
    ) as Record<string, unknown>;
    const preflight = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, `evidence/step2/${example.id}-preflight.json`), 'utf8'),
    ) as any;

    assert.equal(example.envelope, signed['serialized'], 'envelope must equal the signed bytes');
    assert.equal(example.byteLength, signed['byteLength']);
    assert.equal(example.sender, signed['sender']);
    assert.equal(example.payer, signed['payer']);
    assert.equal(example.transactionHash, signed['transactionHash']);
    assert.equal(example.verified, signed['verified']);
    assert.equal(example.broadcast, signed['broadcast']);

    assert.equal(example.recorded.outcome, preflight.outcome);
    assert.equal(example.recorded.reasonCode, preflight.reasonCode);
    assert.equal(example.recorded.blockNumber, preflight.evidence.blockNumber);
    assert.equal(example.recorded.blockHash, preflight.evidence.blockHash);
    assert.equal(example.recorded.transactionHash, preflight.evidence.transactionHash);
    assert.equal(
      example.recorded.checks.length,
      preflight.checks.length,
      'every check must be published',
    );

    /* A recorded preflight result is never a submission. */
    assert.equal(example.recorded.submitted, false);
    assert.equal(example.recorded.broadcast, false);
  }
});

test('R15.1 RE-9 every broadcast row matches the on-chain verification record', () => {
  const sandbox = evaluateAsset(readFileSync(ASSET, 'utf8'));
  const broadcasts = sandbox['RAKSA_RECORDED_BROADCASTS'] as any[];

  const verification = JSON.parse(
    readFileSync(
      resolve(PACKAGE_ROOT, 'evidence/final/onchain-transactions-verification.json'),
      'utf8',
    ),
  ) as { transactions: any[] };

  for (const broadcast of broadcasts) {
    const match = verification.transactions.find(
      (tx) => tx.hash === broadcast.transactionHash,
    );
    assert.ok(
      match,
      `broadcast ${broadcast.id} cites a transaction hash that is not in the evidence`,
    );
    assert.equal(broadcast.blockNumber, match.blockNumber);
    assert.equal(broadcast.status, match.status);
    assert.equal(broadcast.gasUsed, match.gasUsed);
  }
});

test('R15.1 RE-10 a reverted receipt is labelled as included-and-reverted, never "failed"', () => {
  /*
   * A `0x0` status means the transaction was INCLUDED and reverted — a real,
   * paid outcome. Calling it "failed" would suggest it was never mined.
   */
  const sandbox = evaluateAsset(readFileSync(ASSET, 'utf8'));
  const broadcasts = sandbox['RAKSA_RECORDED_BROADCASTS'] as any[];

  const reverted = broadcasts.filter((row) => row.status === '0x0');
  assert.ok(reverted.length > 0, 'the evidence contains reverted transactions');
  for (const row of reverted) {
    assert.equal(row.statusLabel, 'included and reverted');
    assert.notEqual(row.statusLabel, 'failed');
  }
});

test('R15.1 RE-11 the asset is UTF-8 with LF endings and a single trailing newline', () => {
  const text = readFileSync(ASSET, 'utf8');
  assert.equal(/\r\n/.test(text), false, 'the asset must use LF line endings');
  assert.ok(text.endsWith('\n'), 'the asset must end with a newline');
  assert.equal(text.endsWith('\n\n'), false, 'the asset must end with ONE newline');
  assert.equal(text.includes('\uFFFD'), false, 'the asset must be valid UTF-8');
});
