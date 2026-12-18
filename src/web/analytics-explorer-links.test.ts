/**
 * RAKSA — R18.4.2: Analytics explorer links
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * The Analytics page ("Recorded external broadcasts") must offer a direct
 * PharosScan link for each of the four historical transactions. Those links are
 * DERIVED, never stored:
 *
 *   1. URL DERIVATION — `https://<configured explorer>/tx/<hash>` is built from
 *      the record's own transaction hash plus `network.explorerUrl` as served by
 *      `GET /api/config`. No explorer origin and no transaction list is
 *      hard-coded in `public/app.js`.
 *   2. EXACT HASH PRESERVATION — the hash in the link is byte-identical to the
 *      hash in the recorded-broadcast asset and in the tracked evidence file.
 *      It is never shortened, lower-cased or re-encoded.
 *   3. NETWORK SELECTION — with the Atlantic config the origin is
 *      `https://atlantic.pharosscan.xyz`; a different configured https explorer
 *      changes the origin without touching this file (proving derivation).
 *   4. NO LINK WITHOUT A TRANSACTION — a missing, empty, short, non-hex or
 *      non-string hash yields no anchor at all. Read-only preview decisions are
 *      not transaction records and never receive a link.
 *   5. SAFE EXTERNAL LINKS — every anchor carries `target="_blank"` and
 *      `rel="noopener noreferrer"`, and the visible label is exactly
 *      `View on PharosScan ↗`.
 *   6. NO REGRESSION — the table still shows status, block, gas used, role, the
 *      full hash and the recorded note for every record.
 *
 * HOW THE SHIPPED CODE IS EXERCISED
 * The functions are extracted from the real served `public/app.js` and run in a
 * `node:vm` context against the real `public/recorded-examples.js` asset and the
 * real `GET /api/config` payload. Nothing is re-implemented here: the assertions
 * are about the bytes the browser actually receives.
 *
 * OFFLINE: loopback only, no RPC, no wallet, no signing, no broadcast.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { createRaksaServer } from './server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..', '..');

const APP_JS = resolve(PACKAGE_ROOT, 'public/app.js');
const RECORDED_EXAMPLES_JS = resolve(PACKAGE_ROOT, 'public/recorded-examples.js');
const ONCHAIN_EVIDENCE = resolve(PACKAGE_ROOT, 'evidence/final/onchain-transactions-verification.json');

const EXPECTED_EXPLORER_ORIGIN = 'https://atlantic.pharosscan.xyz';
const EXPECTED_LINK_LABEL = 'View on PharosScan \u2197';

/** The four historical transactions, in the order the asset publishes them. */
const EXPECTED_RECORDS: ReadonlyArray<{ id: string; hash: string; block: string; status: string }> = [
  {
    id: 'A',
    hash: '0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d',
    block: '34421069',
    status: '0x1',
  },
  {
    id: 'B',
    hash: '0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d',
    block: '34421113',
    status: '0x1',
  },
  {
    id: 'C',
    hash: '0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35',
    block: '34421140',
    status: '0x0',
  },
  {
    id: 'challenge02',
    hash: '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c',
    block: '34436810',
    status: '0x0',
  },
];

/* ════════════════════════════════════════════════════════════════════════
 * Server lifecycle
 * ════════════════════════════════════════════════════════════════════════ */

let server: Server;
let baseUrl: string;

test.before(async () => {
  server = createRaksaServer();
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
});

/* ════════════════════════════════════════════════════════════════════════
 * Extraction helpers
 *
 * `public/app.js` is a single IIFE whose top-level declarations are indented by
 * exactly two spaces and whose bodies close with a line that is exactly `  }`.
 * That makes it possible to lift a named function verbatim without evaluating
 * the whole application (which would require a DOM).
 * ════════════════════════════════════════════════════════════════════════ */

function extractFunction(source: string, name: string): string {
  const lines = source.split('\n');
  const prefixes = [`  function ${name}(`, `  async function ${name}(`];
  const start = lines.findIndex((line) => prefixes.some((prefix) => line.startsWith(prefix)));
  if (start === -1) {
    throw new Error(
      `public/app.js: function ${name}() was not found at the expected two-space indentation. ` +
        'If it was renamed or re-nested, update this extraction rather than the assertion.',
    );
  }
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index] === '  }') return lines.slice(start, index + 1).join('\n');
  }
  throw new Error(`public/app.js: function ${name}() has no closing brace at two-space indentation`);
}

function extractConst(source: string, name: string): string {
  const line = source.split('\n').find((candidate) => candidate.startsWith(`  const ${name} = `));
  if (line === undefined) {
    throw new Error(`public/app.js: const ${name} was not found at the expected two-space indentation`);
  }
  return line;
}

/* ════════════════════════════════════════════════════════════════════════
 * Sandbox: the shipped functions + the shipped asset + the real config
 * ════════════════════════════════════════════════════════════════════════ */

interface ExplorerApi {
  explorerBaseUrl(): string;
  explorerTxUrl(transactionHash: unknown): string;
  explorerLinkHtml(transactionHash: unknown): string;
  broadcastsTableHtml(): string;
}

interface Sandbox {
  __api: ExplorerApi;
  __setConfig(config: unknown): void;
  RAKSA_RECORDED_BROADCASTS: ReadonlyArray<Record<string, unknown>>;
  RAKSA_RECORDED_EXAMPLES: ReadonlyArray<Record<string, unknown>>;
}

function buildSandbox(appSource: string, assetSource: string, initialConfig: unknown): Sandbox {
  const sandbox: Record<string, unknown> = { console, URL };
  sandbox.globalThis = sandbox;
  createContext(sandbox);

  /* The real published asset: this is the only transaction list involved. */
  runInContext(assetSource, sandbox);

  let config: unknown = initialConfig;
  sandbox.configData = () => config;
  sandbox.__setConfig = (next: unknown) => {
    config = next;
  };
  sandbox.BROADCASTS = sandbox.RAKSA_RECORDED_BROADCASTS;

  const harness = [
    /* Display helpers the table depends on. */
    extractFunction(appSource, 'cleanText'),
    extractFunction(appSource, 'esc'),
    extractFunction(appSource, 'isObj'),
    extractFunction(appSource, 'dash'),
    extractFunction(appSource, 'groupDigits'),
    extractFunction(appSource, 'fmtInt'),
    extractFunction(appSource, 'toneClassForTone'),
    extractFunction(appSource, 'noticeHtml'),
    /* The subject of this suite. */
    extractConst(appSource, 'TX_HASH_PATTERN'),
    extractConst(appSource, 'EXPLORER_LINK_LABEL'),
    extractFunction(appSource, 'explorerBaseUrl'),
    extractFunction(appSource, 'explorerTxUrl'),
    extractFunction(appSource, 'explorerLinkHtml'),
    extractFunction(appSource, 'broadcastsTableHtml'),
    'globalThis.__api = { explorerBaseUrl, explorerTxUrl, explorerLinkHtml, broadcastsTableHtml };',
  ].join('\n');

  runInContext(harness, sandbox);
  return sandbox as unknown as Sandbox;
}

/* ════════════════════════════════════════════════════════════════════════
 * 1. The asset and the evidence agree — four records, four real hashes
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-1: the recorded-broadcast asset carries the four historical hashes', () => {
  const asset = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const sandbox: Record<string, unknown> = { console };
  sandbox.globalThis = sandbox;
  createContext(sandbox);
  runInContext(asset, sandbox);

  const broadcasts = sandbox.RAKSA_RECORDED_BROADCASTS as ReadonlyArray<Record<string, unknown>>;
  assert.equal(broadcasts.length, 4, 'the asset must publish exactly the four historical broadcasts');

  for (const expected of EXPECTED_RECORDS) {
    const record = broadcasts.find((entry) => entry.id === expected.id);
    assert.ok(record, `the asset must contain a record with id ${expected.id}`);
    assert.equal(
      record.transactionHash,
      expected.hash,
      `record ${expected.id} must keep its exact transaction hash`,
    );
    assert.equal(record.blockNumber, expected.block, `record ${expected.id} must keep its block number`);
    assert.equal(record.status, expected.status, `record ${expected.id} must keep its receipt status`);
  }
});

test('R18.4.2 EX-2: the asset hashes match the tracked on-chain evidence file', () => {
  const evidence = JSON.parse(readFileSync(ONCHAIN_EVIDENCE, 'utf8')) as {
    transactions: Array<{ role: string; hash: string }>;
  };
  const byRole = new Map(evidence.transactions.map((tx) => [tx.role, tx.hash]));

  for (const expected of EXPECTED_RECORDS) {
    const role = expected.id === 'challenge02' ? 'Challenge02' : expected.id;
    assert.equal(
      byRole.get(role),
      expected.hash,
      `the evidence file must still hold the recorded hash for role ${role}`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 2. Explorer URL generation for all four records
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-3: the Atlantic config supplies the explorer origin', async () => {
  const response = await fetch(`${baseUrl}/api/config`);
  assert.equal(response.status, 200);
  const body = (await response.json()) as { network: { explorerUrl: string } };
  assert.equal(
    body.network.explorerUrl,
    EXPECTED_EXPLORER_ORIGIN,
    'GET /api/config must expose the Atlantic PharosScan origin',
  );
});

test('R18.4.2 EX-4: every recorded broadcast derives its exact PharosScan URL', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);

  for (const expected of EXPECTED_RECORDS) {
    const url = sandbox.__api.explorerTxUrl(expected.hash);
    assert.equal(
      url,
      `${EXPECTED_EXPLORER_ORIGIN}/tx/${expected.hash}`,
      `record ${expected.id} must resolve to its exact Atlantic PharosScan transaction URL`,
    );
  }
});

test('R18.4.2 EX-5: the hash in the generated URL is byte-identical to the recorded hash', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);
  const broadcasts = sandbox.RAKSA_RECORDED_BROADCASTS;

  for (const record of broadcasts) {
    const hash = String(record.transactionHash);
    const url = sandbox.__api.explorerTxUrl(hash);
    assert.equal(
      url.slice(url.lastIndexOf('/') + 1),
      hash,
      `the path segment must be the recorded hash for ${String(record.id)}, unchanged`,
    );
    assert.equal(hash, hash.toLowerCase(), 'recorded hashes are lower-case hex and must stay that way');
    assert.equal(hash.length, 66, 'a transaction hash is 0x + 64 hex characters');
  }
});

test('R18.4.2 EX-6: the explorer origin comes from config, not from a literal in app.js', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  /* No explorer origin may be hard-coded in the shipped client. The link LABEL
   * names PharosScan, which is required; what must not be baked in is the host
   * that the URL is built from. */
  assert.equal(
    /atlantic\.pharosscan\.xyz/i.test(appSource),
    false,
    'public/app.js must not hard-code the PharosScan host; it must derive it from GET /api/config',
  );
  assert.equal(
    /https?:\/\/atlantic/i.test(appSource),
    false,
    'public/app.js must not carry the Atlantic host as a literal',
  );
  assert.equal(
    /explorerUrl\s*[:=]\s*['"]/.test(appSource),
    false,
    'public/app.js must not assign a literal explorer URL',
  );

  const sandbox = buildSandbox(appSource, assetSource, config);
  const record = EXPECTED_RECORDS[0];

  /* Same code, a different configured explorer: the origin follows config. */
  sandbox.__setConfig({ network: { explorerUrl: 'https://explorer.example.test' } });
  assert.equal(
    sandbox.__api.explorerTxUrl(record.hash),
    `https://explorer.example.test/tx/${record.hash}`,
    'a different configured explorer must produce that explorer, proving the URL is derived',
  );

  /* A trailing slash in config must not produce a doubled slash. */
  sandbox.__setConfig({ network: { explorerUrl: 'https://explorer.example.test/' } });
  assert.equal(
    sandbox.__api.explorerTxUrl(record.hash),
    `https://explorer.example.test/tx/${record.hash}`,
    'a trailing slash on the configured origin must not double',
  );

  /* Non-https and malformed origins are refused rather than linked. */
  sandbox.__setConfig({ network: { explorerUrl: 'http://explorer.example.test' } });
  assert.equal(sandbox.__api.explorerTxUrl(record.hash), '', 'a non-https explorer must not be linked');

  sandbox.__setConfig({ network: { explorerUrl: 'not a url' } });
  assert.equal(sandbox.__api.explorerTxUrl(record.hash), '', 'a malformed explorer must not be linked');
});

/* ════════════════════════════════════════════════════════════════════════
 * 3. No link without a real transaction hash
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-7: an invalid or missing transaction hash produces no explorer link', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);

  const invalid: unknown[] = [
    undefined,
    null,
    '',
    '   ',
    '0x',
    '0x1234',
    `0x${'a'.repeat(63)}`, // one character short
    `0x${'a'.repeat(65)}`, // one character long
    `0x${'g'.repeat(64)}`, // not hex
    '43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d', // no 0x prefix
    12345,
    { hash: EXPECTED_RECORDS[0].hash },
  ];

  for (const value of invalid) {
    assert.equal(
      sandbox.__api.explorerTxUrl(value),
      '',
      `explorerTxUrl(${JSON.stringify(value)}) must return an empty string`,
    );
    const html = sandbox.__api.explorerLinkHtml(value);
    assert.equal(
      html.includes('<a '),
      false,
      `explorerLinkHtml(${JSON.stringify(value)}) must not render an anchor`,
    );
    assert.equal(
      html.includes('pharosscan'),
      false,
      `explorerLinkHtml(${JSON.stringify(value)}) must not name PharosScan without a link`,
    );
  }
});

test('R18.4.2 EX-8: a valid hash with no configured explorer produces no link', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');

  const sandbox = buildSandbox(appSource, assetSource, { network: {} });
  const html = sandbox.__api.explorerLinkHtml(EXPECTED_RECORDS[0].hash);

  assert.equal(html.includes('<a '), false, 'no configured explorer must mean no anchor');
  assert.match(
    html,
    /Explorer link unavailable/,
    'the cell must say the link is unavailable rather than inventing a URL',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * 4. Read-only preview decisions stay separate from transaction records
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-9: recorded preflight decisions are not transactions and get no explorer link', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();

  /*
   * Structural pin: the explorer link helper has exactly one call site, and it
   * lives in the recorded-broadcast table. The recorded-example (preflight
   * decision) table cannot reach it, so a read-only preview decision can never
   * be rendered with an explorer link.
   */
  const callSites = appSource.match(/explorerLinkHtml\(/g) ?? [];
  assert.equal(
    callSites.length,
    2,
    'explorerLinkHtml must appear once as a declaration and once as a call site',
  );

  const broadcastsFn = extractFunction(appSource, 'broadcastsTableHtml');
  assert.match(
    broadcastsFn,
    /explorerLinkHtml\(b\.transactionHash\)/,
    'the recorded-broadcast table must be the call site',
  );

  const examplesFn = extractFunction(appSource, 'recordedExamplesTableHtml');
  assert.equal(
    /explorer/i.test(examplesFn),
    false,
    'the recorded preflight-decision table must not reference an explorer at all',
  );

  /* The asset marks both recorded examples as never broadcast. */
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const sandbox: Record<string, unknown> = { console };
  sandbox.globalThis = sandbox;
  createContext(sandbox);
  runInContext(assetSource, sandbox);
  const examples = sandbox.RAKSA_RECORDED_EXAMPLES as ReadonlyArray<Record<string, unknown>>;
  assert.equal(examples.length, 2, 'there are two recorded preflight decisions');
  for (const example of examples) {
    assert.equal(example.broadcast, false, `recorded example ${String(example.id)} was never broadcast`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 5. The rendered table: links, labels, safety attributes, and no regression
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-10: the table renders four safe external links with the exact label', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);
  const html = sandbox.__api.broadcastsTableHtml();

  const anchors = html.match(/<a\b[^>]*>/g) ?? [];
  assert.equal(anchors.length, 4, 'one anchor per recorded broadcast, and no more');

  for (const expected of EXPECTED_RECORDS) {
    const href = `${EXPECTED_EXPLORER_ORIGIN}/tx/${expected.hash}`;
    assert.ok(
      html.includes(`href="${href}"`),
      `the table must link record ${expected.id} to ${href}`,
    );
  }

  for (const anchor of anchors) {
    assert.match(anchor, /target="_blank"/, 'every explorer link must open in a new tab');
    assert.match(
      anchor,
      /rel="noopener noreferrer"/,
      'every explorer link must carry rel="noopener noreferrer"',
    );
    assert.match(anchor, /href="https:\/\//, 'every explorer link must be an absolute https URL');
    assert.equal(anchor.includes('javascript:'), false, 'no script URL may appear in an anchor');
  }

  const labelMatches = html.match(/View on PharosScan \u2197/g) ?? [];
  assert.equal(labelMatches.length, 4, 'all four links carry the exact required label');
  assert.equal(
    EXPECTED_LINK_LABEL,
    'View on PharosScan \u2197',
    'the label constant is the required string',
  );
});

test('R18.4.2 EX-11: the existing Analytics table content is preserved', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);
  const html = sandbox.__api.broadcastsTableHtml();

  /* The columns that existed before the explorer link are still present. */
  for (const header of [
    'Recorded broadcast',
    'Receipt status',
    'Block',
    'Gas used',
    'Transaction hash',
    'Recorded note',
  ]) {
    assert.ok(html.includes(`<th>${header}</th>`), `the ${header} column must still be present`);
  }
  assert.ok(html.includes('<th>Explorer</th>'), 'the Explorer column is added alongside them');

  /* Every record keeps its label, role, status, block, gas, full hash and note. */
  for (const expected of EXPECTED_RECORDS) {
    const record = sandbox.RAKSA_RECORDED_BROADCASTS.find((entry) => entry.id === expected.id);
    assert.ok(record, `record ${expected.id} must exist`);
    assert.ok(html.includes(String(record.label)), `label for ${expected.id} must be rendered`);
    assert.ok(html.includes(`role ${String(record.role)}`), `role for ${expected.id} must be rendered`);
    assert.ok(html.includes(String(record.statusLabel)), `status label for ${expected.id} must be rendered`);
    assert.ok(html.includes(expected.hash), `the full hash for ${expected.id} must be rendered`);
    assert.ok(html.includes(String(record.note)), `the recorded note for ${expected.id} must be rendered`);
    assert.ok(
      html.includes(String(record.blockNumber).replace(/\B(?=(\d{3})+(?!\d))/g, ',')),
      `the block number for ${expected.id} must be rendered`,
    );
  }

  /* The section still states that RAKSA did not execute these transactions. */
  const renderAnalytics = extractFunction(appSource, 'renderAnalytics');
  assert.match(
    renderAnalytics,
    /Recorded external broadcasts/,
    'the section heading must remain "Recorded external broadcasts"',
  );
  assert.match(
    renderAnalytics,
    /RAKSA never signs, submits or broadcasts/,
    'the section must keep stating that RAKSA never signs, submits or broadcasts',
  );
  assert.match(
    renderAnalytics,
    /signed and sent outside RAKSA/,
    'the section must keep attributing the broadcasts to an external signer',
  );
});

test('R18.4.2 EX-12: long hashes cannot break the layout', async () => {
  const appSource = await (await fetch(`${baseUrl}/app.js`)).text();
  const assetSource = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');
  const config = (await (await fetch(`${baseUrl}/api/config`)).json()) as unknown;

  const sandbox = buildSandbox(appSource, assetSource, config);
  const html = sandbox.__api.broadcastsTableHtml();

  /* The 66-character hash sits in a `.break` cell, which the stylesheet gives
     `overflow-wrap: anywhere`, and the table sits in a scrollable wrapper. */
  assert.equal(
    (html.match(/<span class="mono break">0x[0-9a-f]{64}<\/span>/g) ?? []).length,
    4,
    'each full hash must stay in a wrapping `.break` cell',
  );
  assert.match(html, /^<div class="table-wrap"><table class="table">/, 'the table keeps its scroll wrapper');

  const css = await (await fetch(`${baseUrl}/styles.css`)).text();
  assert.match(css, /\.break\s*\{[^}]*overflow-wrap:\s*anywhere/, '.break must allow the hash to wrap');
  assert.match(css, /\.table-wrap\s*\{[^}]*overflow-x:\s*auto/, 'the table wrapper must scroll horizontally');
  assert.match(css, /\.ext-link\s*\{[^}]*max-width:\s*100%/, 'the link button must stay inside its cell');
});

/* ════════════════════════════════════════════════════════════════════════
 * 6. The asset is served unchanged and carries no key material
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.4.2 EX-13: the served recorded-broadcast asset is still the tracked one', async () => {
  const served = await (await fetch(`${baseUrl}/recorded-examples.js`)).text();
  const tracked = readFileSync(RECORDED_EXAMPLES_JS, 'utf8');

  assert.equal(served, tracked, 'the server must serve the tracked asset byte-for-byte');
  assert.match(served, /RAKSA_RECORDED_BROADCASTS/);
  assert.equal(
    /privateKey|private_key|secretKey|secret_key|mnemonic/i.test(served),
    false,
    'the asset must carry no key material',
  );

  /* No explorer URL is stored in the asset: the link is derived, not data. */
  assert.equal(
    /pharosscan/i.test(tracked),
    false,
    'the recorded-broadcast asset must not embed explorer URLs; they are derived from the hash',
  );
});
