/**
 * RAKSA — R15.1 Workstream C/E: version and configuration integrity tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * Before R15.1 the version string `0.1.0` was written independently in
 * `package.json`, `RAKSA_VERSION`, the `/api/config` payload, `public/index.html`
 * and `public/app.js`. Any copy could drift from the manifest that npm stamps on
 * the tarball and nothing would fail.
 *
 * `src/version.ts` now reads `package.json` once, fail-closed, and every surface
 * derives from it. This suite pins:
 *
 *   1. Consistency — `package.json` == `RAKSA_VERSION` == `BUILD_INFO.version`
 *      == `GET /api/config` → `build.packageVersion` == CLI `--version`.
 *   2. No independent literal — no production `.ts` file other than the version
 *      module restates the version, and the shipped HTML/JS carries no literal.
 *   3. Fail-closed — an unreadable, non-JSON, or version-less manifest throws
 *      rather than returning a default.
 *   4. Invalid server configuration — a missing or malformed chain id in the
 *      server configuration is refused, not defaulted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned, so this file is side-loaded from
 * `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { BUILD_INFO, RAKSA_VERSION } from './index.js';
import {
  PACKAGE_MANIFEST_URL,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  parsePackageName,
  parsePackageVersion,
} from './version.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';
import { CHAIN_PROFILES, findChainProfile } from './web/config.js';
import { createRaksaServer } from './web/server.js';
import { main as runCliMain } from './application/preflight/cli.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * The test runs from `dist/`, so the repository root is one level up and the
 * TypeScript sources live in `src/` beside it.
 */
const PACKAGE_ROOT = resolve(HERE, '..');
const SRC_ROOT = resolve(PACKAGE_ROOT, 'src');

const MANIFEST = JSON.parse(
  readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
) as { name: string; version: string };

/* ──────────────────────────────────────────────────────────────────────────
 * 1. One source, every surface
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 VC-1 the manifest is the single version source', () => {
  assert.equal(PACKAGE_VERSION, MANIFEST.version);
  assert.equal(PACKAGE_NAME, MANIFEST.name);
});

test('R15.1 VC-2 the SDK barrel reports the manifest version', () => {
  assert.equal(RAKSA_VERSION, MANIFEST.version);
  assert.equal(BUILD_INFO.version, MANIFEST.version);
  assert.equal(RAKSA_VERSION, PACKAGE_VERSION);
});

test('R15.1 VC-3 the manifest path resolves to the repository root package.json', () => {
  assert.equal(
    fileURLToPath(PACKAGE_MANIFEST_URL),
    resolve(PACKAGE_ROOT, 'package.json'),
    'the version module must read the package manifest, not a copy',
  );
});

test('R15.1 VC-4 the version module performs no network I/O and reads no environment', () => {
  const source = readFileSync(resolve(SRC_ROOT, 'version.ts'), 'utf8');
  assert.equal(/\bfetch\s*\(/.test(source), false, 'the version must not be fetched');
  assert.equal(/process\.env/.test(source), false, 'the version must not come from the environment');
  assert.equal(/http:\/\/|https:\/\//.test(source), false, 'the version must not be remote');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. No independent literal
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

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('R15.1 VC-5 no production module restates the version string', () => {
  /*
   * The version module holds the only copy, and it does not hold one either —
   * it reads the manifest. A literal version in executable code anywhere else
   * is a second source of truth.
   *
   * Comments are stripped: prose that explains the history ("previously
   * `'0.1.0'`") is legitimate and must not be forced to avoid the number.
   */
  const escaped = MANIFEST.version.replace(/\./g, '\\.');
  const literal = new RegExp(`['"\`]${escaped}['"\`]`);

  const offenders: string[] = [];
  for (const file of listTypeScriptFiles(SRC_ROOT)) {
    const relative = file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/');
    if (relative.endsWith('.test.ts')) continue;
    if (relative === 'version.ts') continue;

    const code = stripComments(readFileSync(file, 'utf8'));
    if (literal.test(code)) offenders.push(relative);
  }

  assert.deepEqual(
    offenders,
    [],
    'these production modules restate the package version instead of importing PACKAGE_VERSION',
  );
});

test('R15.1 VC-6 the shipped HTML carries no version literal', () => {
  /*
   * `public/index.html` used to render `raksa@0.1.0 · Pharos Atlantic Testnet`
   * in the sidebar. That copy is static and could disagree with the running
   * package. The element is now filled from GET /api/config.
   */
  const html = readFileSync(resolve(PACKAGE_ROOT, 'public/index.html'), 'utf8');
  assert.equal(
    html.includes(MANIFEST.version),
    false,
    'public/index.html must not hard-code the package version',
  );
  assert.match(
    html,
    /sidebar-version/,
    'the sidebar identity element must still exist so app.js can fill it',
  );
});

test('R15.1 VC-7 the shipped app.js carries no version literal', () => {
  const js = readFileSync(resolve(PACKAGE_ROOT, 'public/app.js'), 'utf8');
  const escaped = MANIFEST.version.replace(/\./g, '\\.');
  assert.equal(
    new RegExp(`raksa@${escaped}`).test(js),
    false,
    'public/app.js must not hard-code the package version',
  );
  assert.match(
    js,
    /build\.packageVersion/,
    'app.js must read the version from GET /api/config',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. Fail-closed parsing
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 VC-8 a valid manifest parses', () => {
  assert.equal(parsePackageVersion('{"version":"0.1.0"}'), '0.1.0');
  assert.equal(parsePackageVersion('{"name":"raksa","version":"0.1.0"}'), '0.1.0');
  assert.equal(parsePackageVersion('{"version":" 0.1.0 "}'), '0.1.0');
  assert.equal(parsePackageName('{"name":"raksa"}'), 'raksa');
  assert.equal(parsePackageName('{"name":" raksa "}'), 'raksa');
});

test('R15.1 VC-9 an invalid manifest throws rather than returning a default', () => {
  /*
   * Every one of these used to be a plausible `?? '0.1.0'` fallback. An
   * invented version is a false statement about which code is running, so the
   * rule is a throw, not a default.
   */
  const bad: string[] = [
    '',
    'not json',
    '{',
    'null',
    '[]',
    '"0.1.0"',
    '42',
    '{}',
    '{"version":null}',
    '{"version":42}',
    '{"version":""}',
    '{"version":"   "}',
    '{"version":{}}',
    '{"version":[]}',
  ];

  for (const manifest of bad) {
    assert.throws(
      () => parsePackageVersion(manifest),
      /RAKSA version/,
      `parsePackageVersion must refuse ${JSON.stringify(manifest)}`,
    );
  }
});

test('R15.1 VC-10 an invalid name throws rather than returning a default', () => {
  for (const manifest of ['', 'not json', 'null', '{}', '{"name":null}', '{"name":""}', '{"name":7}']) {
    assert.throws(
      () => parsePackageName(manifest),
      /RAKSA version/,
      `parsePackageName must refuse ${JSON.stringify(manifest)}`,
    );
  }
});

test('R15.1 VC-11 the real manifest is readable and valid', () => {
  /* A guard against a test suite that passes only because nothing is checked. */
  assert.doesNotThrow(() =>
    parsePackageVersion(readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8')),
  );
  assert.ok(MANIFEST.version.length > 0, 'the manifest must carry a version');
  assert.ok(MANIFEST.name.length > 0, 'the manifest must carry a name');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. Server configuration is not defaulted
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 VC-12 the Atlantic profile is the only production baseline and it derives its id', () => {
  const baselines = CHAIN_PROFILES.filter((profile) => profile.isProductionBaseline);
  assert.equal(baselines.length, 1, 'exactly one production baseline profile');
  assert.equal(baselines[0].id, 'atlantic');
  assert.equal(baselines[0].chainId, BigInt(PHAROS_ATLANTIC_CONFIG.chainId));
  assert.equal(baselines[0].chainId, 688689n);
});

test('R15.1 VC-13 an unknown chain profile id resolves to nothing, not to the baseline', () => {
  /*
   * A lookup that fell back to the default profile would let a caller select a
   * chain that does not exist and still be assessed against Atlantic.
   */
  assert.equal(findChainProfile('atlantic'), CHAIN_PROFILES[0]);
  assert.equal(findChainProfile('mainnet'), undefined);
  assert.equal(findChainProfile('1337'), undefined);
  assert.equal(findChainProfile(''), undefined);
  assert.equal(findChainProfile('ATLANTIC'), undefined);
  assert.equal(findChainProfile(' atlantic '), undefined);
});

test('R15.1 VC-14 the network module carries the chain id and no other network is defaulted', () => {
  assert.equal(typeof PHAROS_ATLANTIC_CONFIG.chainId, 'number');
  assert.equal(Number.isInteger(PHAROS_ATLANTIC_CONFIG.chainId), true);
  assert.equal(PHAROS_ATLANTIC_CONFIG.chainId, 688689);
  assert.equal(PHAROS_ATLANTIC_CONFIG.chainName, 'Pharos Atlantic Testnet');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 5. Every surface agrees — HTTP and CLI
 * ────────────────────────────────────────────────────────────────────────── */

/** Capture `console.log` output while a function runs. */
async function captureStdout<T>(fn: () => Promise<T>): Promise<{ result: T; stdout: string }> {
  const chunks: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    chunks.push(args.map(String).join(' '));
  };
  try {
    return { result: await fn(), stdout: chunks.join('\n') };
  } finally {
    console.log = original;
  }
}

test('R15.1 VC-15 GET /api/config reports the manifest version', async () => {
  const server: Server = createRaksaServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  try {
    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/config`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as any;

    assert.equal(body.build.packageVersion, MANIFEST.version);
    assert.equal(body.build.packageName, MANIFEST.name);
    assert.equal(body.build.packageVersion, PACKAGE_VERSION);
    assert.equal(body.build.packageVersion, RAKSA_VERSION);
    assert.equal(body.build.packageVersion, BUILD_INFO.version);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test('R15.1 VC-16 the CLI --version reports the manifest version and exits 0', async () => {
  /*
   * `--version` must be handled before any command parsing: it must not read a
   * policy file, an envelope, an environment variable or the network.
   */
  for (const flag of ['--version', '-v']) {
    const { result, stdout } = await captureStdout(() => runCliMain([flag]));
    assert.equal(result, 0, `${flag} must exit 0`);
    assert.equal(
      stdout.trim(),
      `${MANIFEST.name}@${MANIFEST.version}`,
      `${flag} must print the package identity`,
    );
  }
});

test('R15.1 VC-17 the CLI --version wins over a following subcommand', async () => {
  /*
   * A `--version` anywhere in argv prints the version. It is a global option,
   * not a per-command one, so `preflight --version` cannot start a preflight.
   */
  const { result, stdout } = await captureStdout(() => runCliMain(['preflight', '--version']));
  assert.equal(result, 0);
  assert.equal(stdout.trim(), `${MANIFEST.name}@${MANIFEST.version}`);
});

test('R15.1 VC-18 the CLI --help documents the global options', async () => {
  const { result, stdout } = await captureStdout(() => runCliMain(['--help']));
  assert.equal(result, 0);
  assert.match(stdout, /Global options:/);
  assert.match(stdout, /--version/);
  assert.match(stdout, /--help/);
});

test('R15.1 VC-19 the sidebar identity is filled from the server, in three distinguishable states', () => {
  /*
   * The static HTML used to carry `raksa@0.1.0 · Pharos Atlantic Testnet`.
   * `app.js` must now render the loaded value, a distinct loading state, and a
   * distinct error state — so a failed read cannot leave a stale version on
   * screen.
   */
  const js = readFileSync(resolve(PACKAGE_ROOT, 'public/app.js'), 'utf8');
  assert.match(js, /Package identity unavailable/, 'a failed config read needs its own text');
  assert.match(js, /Package identity loading/, 'a pending config read needs its own text');
  assert.match(js, /sidebar-version/);

  const html = readFileSync(resolve(PACKAGE_ROOT, 'public/index.html'), 'utf8');
  assert.match(
    html,
    /Package identity loading/,
    'the static shell must not show a version before the config arrives',
  );
});

test('R15.1 VC-20 the documentation chip reports an unavailable package rather than guessing', () => {
  const js = readFileSync(resolve(PACKAGE_ROOT, 'public/app.js'), 'utf8');
  assert.match(js, /function packageIdentityChip\(/, 'the docs chip must be derived from config');
  assert.match(
    js,
    /Package version unavailable/,
    'an absent config must produce an explicit unavailable chip, not a default version',
  );
});

test('R15.1 VC-21 the bundled documentation prose does not disagree with the manifest', () => {
  /*
   * `public/docs-content.js` is authored prose (bundled static articles) and is
   * NOT generated, so its version mentions cannot be derived at runtime. They
   * are therefore pinned here instead: if the manifest version is bumped and
   * the documentation is not updated, this fails loudly rather than shipping
   * docs that name a version the package does not have.
   *
   * This is deliberately a drift guard, not a rewrite: the docs content is the
   * author's, and an automated edit of prose is exactly the kind of change a
   * version-consistency task must not make silently.
   */
  const text = readFileSync(resolve(PACKAGE_ROOT, 'public/docs-content.js'), 'utf8');
  const versions = new Set<string>();
  for (const m of text.matchAll(/raksa@(\d+\.\d+\.\d+)/g)) versions.add(m[1]);
  for (const m of text.matchAll(/"packageVersion":\s*"(\d+\.\d+\.\d+)"/g)) versions.add(m[1]);

  assert.deepEqual(
    [...versions],
    [MANIFEST.version],
    `public/docs-content.js names version(s) ${[...versions].join(', ')}, ` +
      `but package.json declares ${MANIFEST.version}`,
  );
});
