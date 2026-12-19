/**
 * RAKSA — R19.2/R19.3: distribution boundary and package closure
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * `src/application/pharos-client.ts` contains `sendSponsoredTransaction`, which
 * issues `eth_sendRawTransaction`, plus `eth_feeHistory` and `eth_getTransaction`
 * — none of which is in `READ_ONLY_METHODS`. It has exactly one production
 * importer (`src/application/middleware.ts`), and that importer is itself
 * unreachable from every `exports`-map entry point.
 *
 * Unreachable is not the same as absent. The compiled `dist/application/
 * pharos-client.*` files were being shipped in the npm tarball: a write-capable
 * RPC client, in the published package, reachable by any consumer willing to
 * resolve a relative path inside `node_modules`. R19.2 excludes it with a
 * `files` negation.
 *
 * R19.3 closes what that exclusion left dangling: `dist/application/
 * middleware.*` was still packed and imports `./pharos-client.js`, which is not
 * — an unresolved relative import in a published JavaScript file. R19.3 also
 * stops shipping the 220 compiled `*.test.*` artefacts, which are not package
 * code and were the only other files that transitively reached the excluded
 * client. The package is now closed: every packed `dist` module resolves every
 * relative import it makes.
 *
 * This suite inspects the REAL tarball listing (`npm pack --dry-run --json`), so
 * the exclusions cannot silently stop working. It pins the manifest properties
 * the exclusions must not disturb (the `exports` map, the license declaration,
 * the frozen `test` script), verifies the complete published dependency graph
 * (not just the exports map), pins the broadcast-transport boundary, and stages
 * the packed file list into a temporary `node_modules` to import every published
 * specifier for real.
 *
 * The excluded modules still compile and their suites still run from the
 * repository: `package.json`'s `test` script names `dist/application/
 * pharos-client.test.js` and `dist/application/application.test.js`, and that is
 * deliberately unchanged. Only DISTRIBUTION is narrowed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned and its `test` script enumerates explicit
 * dist paths, so this file is side-loaded from `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { READ_ONLY_METHODS } from './application/read-only-rpc.js';

const runFile = promisify(execFile);

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

/* ──────────────────────────────────────────────────────────────────────────
 * Manifest and pack listing
 * ────────────────────────────────────────────────────────────────────────── */

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly files: readonly string[];
  readonly main: string;
  readonly types: string;
  readonly exports: Readonly<Record<string, unknown>>;
  readonly scripts: Readonly<Record<string, string>>;
}

const MANIFEST = JSON.parse(
  readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
) as Manifest;

interface PackFile {
  readonly path: string;
  readonly size: number;
}

interface PackListing {
  readonly entryCount: number;
  readonly files: readonly PackFile[];
  readonly paths: ReadonlySet<string>;
}

/**
 * Locate npm's CLI entry point.
 *
 * `npm` is a shell shim on Windows, so `execFile('npm', …)` does not work
 * without a shell. Running `node <npm-cli.js>` avoids the shell entirely. The
 * candidate list covers: the path npm exports to its own scripts, a Windows
 * Node install, and a POSIX system install.
 */
function resolveNpmCli(): string | null {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

let cachedPack: Promise<PackListing> | undefined;

/** Ask npm for the exact file list it would publish. */
function packListing(): Promise<PackListing> {
  if (cachedPack) return cachedPack;

  cachedPack = (async (): Promise<PackListing> => {
    const npmCli = resolveNpmCli();
    const args = ['pack', '--dry-run', '--json'];

    /*
     * `npm pack --dry-run` writes no tarball and performs no install; it reads
     * the manifest and the `files` globs and prints the resulting listing.
     */
    const { stdout } = npmCli
      ? await runFile(process.execPath, [npmCli, ...args], {
          cwd: PACKAGE_ROOT,
          timeout: 60_000,
          maxBuffer: 64 * 1024 * 1024,
        })
      : await runFile('npm', args, {
          cwd: PACKAGE_ROOT,
          timeout: 60_000,
          maxBuffer: 64 * 1024 * 1024,
          shell: true,
        });

    const parsed = JSON.parse(stdout) as readonly {
      entryCount?: number;
      files?: readonly PackFile[];
    }[];

    const first = parsed[0];
    assert.ok(first, 'npm pack --dry-run --json returned no package entry');
    const files = first!.files ?? [];
    assert.ok(files.length > 0, 'the pack listing must not be empty');

    return {
      entryCount: first!.entryCount ?? files.length,
      files,
      paths: new Set(files.map((file) => file.path)),
    };
  })();

  return cachedPack;
}

/* ──────────────────────────────────────────────────────────────────────────
 * 1. The write-capable client is not distributed
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DIST-1 no pharos-client artefact is present in the npm tarball', async () => {
  const pack = await packListing();

  const shipped = [...pack.paths].filter((path) => path.includes('pharos-client'));

  assert.deepEqual(
    shipped,
    [],
    'the write-capable RPC client must not be distributed: ' +
      'it contains eth_sendRawTransaction, eth_feeHistory and eth_getTransaction',
  );
});

test('R19.2 DIST-2 the exclusion is a files negation, not a build deletion', async () => {
  /*
   * `package.json`'s `test` script still names
   * `dist/application/pharos-client.test.js`, and the module is still compiled
   * and exercised from the repository. The exclusion narrows DISTRIBUTION only.
   * If someone "fixes" this by deleting the module, the frozen test script stops
   * resolving and this fails first, with the reason.
   *
   * R19.3 adds two more negations for the same reason: `middleware.*` and the
   * compiled test artefacts stay in the repository and stay runnable.
   */
  const shipped = await packListing();

  assert.ok(
    MANIFEST.files.includes('dist'),
    'the manifest must still ship dist/',
  );
  assert.ok(
    MANIFEST.files.includes('!dist/application/pharos-client.*'),
    'the manifest must exclude the client by pattern, not by removing the module',
  );
  assert.ok(
    MANIFEST.files.includes('!dist/application/middleware.*'),
    'the manifest must exclude the unreachable legacy middleware by pattern',
  );
  assert.ok(
    MANIFEST.files.includes('!dist/**/*.test.*'),
    'the manifest must exclude compiled test artefacts from the tarball',
  );

  const onDisk = readdirSync(resolve(PACKAGE_ROOT, 'dist/application')).filter((name) =>
    name.startsWith('pharos-client'),
  );
  assert.ok(
    onDisk.length > 0,
    'the client must still be built so the repository suite can run it',
  );

  for (const name of onDisk) {
    assert.equal(
      shipped.paths.has(`dist/application/${name}`),
      false,
      `dist/application/${name} must not be packed`,
    );
  }

  const middlewareOnDisk = readdirSync(resolve(PACKAGE_ROOT, 'dist/application')).filter(
    (name) => name.startsWith('middleware'),
  );
  assert.ok(
    middlewareOnDisk.length > 0,
    'the middleware must still be built so its suites can run from the repository',
  );
  for (const name of middlewareOnDisk) {
    assert.equal(
      shipped.paths.has(`dist/application/${name}`),
      false,
      `dist/application/${name} must not be packed`,
    );
  }

  assert.match(
    MANIFEST.scripts['test'] ?? '',
    /dist\/application\/pharos-client\.test\.js/,
    'the frozen test script must keep naming the client suite',
  );
  assert.equal(
    existsSync(resolve(PACKAGE_ROOT, 'dist/application/pharos-client.test.js')),
    true,
    'the compiled client suite must exist for the frozen test script',
  );
  assert.equal(
    existsSync(resolve(PACKAGE_ROOT, 'dist/application/application.test.js')),
    true,
    'the compiled middleware suite must exist for the frozen test script',
  );
});

test('R19.2 DIST-3 the only distributed code that can write is the submission transport', async () => {
  /*
   * After the exclusions, exactly one shipped non-test module contains
   * `eth_sendRawTransaction` in executable code: the RPC submission transport.
   * That object is intentional — it is the single write-capable production
   * object, constructed explicitly by a caller who intends to submit. Its
   * reachability is pinned separately (R19.3 BCAST-*): no read-only entry point
   * reaches it, and the CLI constructs it only after the `--broadcast` gate.
   *
   * `read-only-rpc.ts` mentions the method name in a COMMENT explaining its
   * absence; comments are stripped before this check so prose cannot satisfy it.
   */
  const pack = await packListing();

  const stripComments = (source: string): string =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/[^\n]*/gm, '');

  const offenders: string[] = [];

  for (const path of pack.paths) {
    if (!path.startsWith('dist/') || !path.endsWith('.js')) continue;
    if (path.endsWith('.test.js')) continue;

    const code = stripComments(readFileSync(resolve(PACKAGE_ROOT, path), 'utf8'));
    if (code.includes('eth_sendRawTransaction')) offenders.push(path);
  }

  assert.deepEqual(
    offenders,
    ['dist/application/pharos-0x53/transports/rpc-submission-transport.js'],
    'exactly one distributed module may contain a chain-write method',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. The published surface is unchanged
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DIST-4 every exports-map target is still present in the tarball', async () => {
  const pack = await packListing();

  const targets = new Set<string>();
  for (const value of Object.values(MANIFEST.exports)) {
    if (typeof value === 'string') {
      targets.add(value);
      continue;
    }
    for (const nested of Object.values(value as Record<string, unknown>)) {
      if (typeof nested === 'string') targets.add(nested);
    }
  }

  assert.ok(targets.size > 0, 'the exports map must declare resolvable targets');

  for (const target of targets) {
    const path = target.replace(/^\.\//, '');
    assert.equal(
      pack.paths.has(path),
      true,
      `exports target ${target} must be in the published tarball`,
    );
  }
});

test('R19.2 DIST-5 the exports map still declares exactly the six reviewed entry points', () => {
  /*
   * Narrowing distribution must not narrow the public API. The six keys are
   * pinned identically in `guard-r12-3k-pkg.test.ts`; this repeats the pin next
   * to the `files` change so the two cannot drift apart.
   */
  assert.deepEqual(
    Object.keys(MANIFEST.exports).sort(),
    [
      '.',
      './challenge-wallets',
      './native-sponsored',
      './package.json',
      './pharos-0x53',
      './preflight',
    ],
  );

  for (const key of Object.keys(MANIFEST.exports)) {
    assert.equal(key.includes('*'), false, `wildcard export "${key}" would expose internals`);
  }

  assert.equal(MANIFEST.main, 'dist/index.js');
  assert.equal(MANIFEST.types, 'dist/index.d.ts');
});

test('R19.2 DIST-6 the license declaration and package identity are unchanged', () => {
  /*
   * R18.9 invariant: no license has been chosen, and the manifest says so in
   * the npm convention. The lockfile root entry must agree.
   */
  assert.equal(MANIFEST.license, 'UNLICENSED');

  const lock = JSON.parse(
    readFileSync(resolve(PACKAGE_ROOT, 'package-lock.json'), 'utf8'),
  ) as { packages?: Record<string, { license?: string }> };
  assert.equal(
    lock.packages?.['']?.license,
    'UNLICENSED',
    'the lockfile root entry must declare the same license status',
  );

  const licenseText = readFileSync(resolve(PACKAGE_ROOT, 'LICENSE'), 'utf8');
  assert.match(
    licenseText,
    /LICENSE STATUS: NOT YET DETERMINED/,
    'LICENSE must remain the placeholder, not an invented grant',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. The excluded module's only dependent is unreachable
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DIST-7 the excluded client leaves no reachable dangling import', async () => {
  /*
   * `dist/application/middleware.js` imports `./pharos-client.js`, which is not
   * shipped. R19.2's answer was that nothing could reach `middleware`; R19.3
   * closes the hole at its source by not shipping `middleware` either. This test
   * still walks the published graph from the six exports-map entry points, so a
   * future export that reaches a missing module fails here.
   */
  const pack = await packListing();
  const entries = publishedModuleEntries();
  assert.ok(entries.length >= 5, 'expected at least five module entry points');

  const { reachable, missing } = walkGraph(entries, pack);

  assert.deepEqual(
    [...missing],
    [],
    'no module reachable from the published entry points may import a file the tarball omits',
  );

  assert.equal(
    reachable.has('dist/application/middleware.js'),
    false,
    'the middleware must stay unreachable from the exports map',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * Shared graph helpers (R19.3)
 * ────────────────────────────────────────────────────────────────────────── */

/** Strip block and line comments so prose cannot satisfy a code assertion. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/[^\n]*/gm, '');
}

/**
 * Every relative specifier a packed module resolves, as package-relative paths.
 *
 * Covers the three forms the compiler emits: `from './x.js'` (static import and
 * re-export), bare `import './x.js'` (side-effect), and `import('./x.js')`
 * (dynamic — used in emitted `.d.ts` for inline type imports). Triple-slash
 * references do not occur in this build, but are included so a future one
 * cannot slip through.
 */
function relativeDependencies(path: string): string[] {
  if (!existsSync(resolve(PACKAGE_ROOT, path))) return [];

  const code = stripComments(readFileSync(resolve(PACKAGE_ROOT, path), 'utf8'));
  const specifiers = new Set<string>();

  const patterns = [
    /from\s+'(\.[^']+)'/g,
    /\bimport\s+'(\.[^']+)'/g,
    /\bimport\(\s*'(\.[^']+)'\s*\)/g,
    /\/\/\/\s*<reference\s+path="(\.[^"]+)"/g,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      specifiers.add(match[1]!);
    }
  }

  return [...specifiers].map((specifier) =>
    posix.normalize(posix.join(posix.dirname(path), specifier)),
  );
}

/** The module entry points the `exports` map publishes (runtime targets only). */
function publishedModuleEntries(): string[] {
  const entries: string[] = [];

  for (const value of Object.values(MANIFEST.exports)) {
    const strings =
      typeof value === 'string'
        ? [value]
        : Object.values(value as Record<string, unknown>).filter(
            (nested): nested is string => typeof nested === 'string',
          );

    for (const target of strings) {
      if (!target.startsWith('./dist/')) continue;
      if (!target.endsWith('.js')) continue;
      entries.push(target.replace(/^\.\//, ''));
    }
  }

  return entries;
}

/**
 * Walk the relative-import graph from `entries`, restricted to what the tarball
 * actually ships. Returns every module reached and every dependency the tarball
 * omits.
 */
function walkGraph(
  entries: readonly string[],
  pack: PackListing,
): { reachable: Set<string>; missing: Set<string> } {
  const reachable = new Set<string>();
  const missing = new Set<string>();
  const queue = [...entries];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);

    for (const dependency of relativeDependencies(current)) {
      if (!pack.paths.has(dependency)) {
        missing.add(dependency);
        continue;
      }
      if (!reachable.has(dependency)) queue.push(dependency);
    }
  }

  return { reachable, missing };
}

/* ──────────────────────────────────────────────────────────────────────────
 * 4. R19.3 — the published package is closed
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.3 CLOSE-1 no packed JavaScript or declaration file has an unresolved relative import', async () => {
  /*
   * The defect this revision fixes: `dist/application/middleware.js` was in the
   * tarball and imports `./pharos-client.js`, which is not. Checking only the
   * exports map is not enough — `middleware` is not an exports entry, and the
   * file was still published and still importable by relative path.
   *
   * This checks EVERY packed `dist` `.js` and `.d.ts` file, reachable or not.
   */
  const pack = await packListing();

  const offenders: string[] = [];

  for (const path of pack.paths) {
    if (!path.startsWith('dist/')) continue;
    if (!path.endsWith('.js') && !path.endsWith('.d.ts')) continue;

    for (const dependency of relativeDependencies(path)) {
      if (pack.paths.has(dependency)) continue;
      offenders.push(`${path} -> ${dependency}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'every relative import in a published module must resolve inside the tarball',
  );
});

test('R19.3 CLOSE-2 no packed JavaScript file has a missing transitive dependency', async () => {
  /*
   * Direct-import closure is necessary but not sufficient: a file could import a
   * shipped module that itself imports a missing one. This walks the full graph
   * from every packed `dist` JavaScript file.
   */
  const pack = await packListing();

  const entries = [...pack.paths].filter(
    (path) => path.startsWith('dist/') && path.endsWith('.js'),
  );
  assert.ok(entries.length > 0, 'the tarball must ship compiled JavaScript');

  const { missing } = walkGraph(entries, pack);

  assert.deepEqual(
    [...missing],
    [],
    'every packed module must have a complete transitive dependency closure',
  );
});

test('R19.3 CLOSE-3 the legacy middleware is not distributed', async () => {
  const pack = await packListing();

  assert.deepEqual(
    [...pack.paths].filter((path) => path.includes('middleware')),
    [],
    'the unreachable legacy middleware must not be packed',
  );
});

test('R19.3 CLOSE-4 no compiled test artefact is distributed', async () => {
  const pack = await packListing();

  assert.deepEqual(
    [...pack.paths].filter((path) => /\.test\./.test(path)),
    [],
    'test artefacts are repository-only and must not be packed',
  );
});

test('R19.3 CLOSE-5 the middleware has no production importer in the source tree', () => {
  /*
   * The exclusion is safe because nothing outside the test suite imports the
   * middleware. This re-derives that from the source tree rather than trusting
   * the R19.3 analysis note: if a future production module imports it, the
   * module must be brought back into the package (with its dependency fixed)
   * rather than left dangling.
   */
  const sources: string[] = [];

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts')) sources.push(full);
    }
  };
  walk(resolve(PACKAGE_ROOT, 'src'));

  const importers: string[] = [];

  for (const file of sources) {
    if (file.endsWith('.test.ts')) continue;
    if (file.endsWith(`${join('application', 'middleware.ts')}`)) continue;

    const code = stripComments(readFileSync(file, 'utf8'));
    if (/from\s+'[^']*\/middleware(\.js)?'/.test(code)) {
      importers.push(file.slice(PACKAGE_ROOT.length + 1).replace(/\\/g, '/'));
    }
  }

  assert.deepEqual(
    importers,
    [],
    'no production module may import the unpublished middleware',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 5. R19.3 — broadcast transport reachability boundary
 * ────────────────────────────────────────────────────────────────────────── */

const TRANSPORT_MODULE = 'dist/application/pharos-0x53/transports/rpc-submission-transport.js';

test('R19.3 BCAST-1 read-only entry points cannot reach the broadcast transport', async () => {
  /*
   * The read-only surfaces are: the root barrel, the authoritative preflight
   * engine, the inbound 0x53 adapter, the native protocol primitives, the
   * challenge-wallet utilities, the dashboard server, and the submission
   * boundary module itself (which takes an INJECTED transport; it never
   * constructs one).
   *
   * None of them may even statically reach the module that contains
   * `eth_sendRawTransaction`.
   */
  const pack = await packListing();

  const readOnlyEntries = [
    'dist/index.js',
    'dist/application/preflight/unified.js',
    'dist/application/preflight/service.js',
    'dist/application/preflight/read-only-reads.js',
    'dist/application/pharos-0x53/index.js',
    'dist/application/pharos-0x53/submission.js',
    'dist/application/native-sponsored-transaction/index.js',
    'dist/application/challenge-wallets/index.js',
    'dist/application/read-only-rpc.js',
    'dist/web/server.js',
  ];

  for (const entry of readOnlyEntries) {
    assert.equal(
      pack.paths.has(entry),
      true,
      `${entry} must be shipped so its read-only property is meaningful`,
    );

    const { reachable } = walkGraph([entry], pack);
    assert.equal(
      reachable.has(TRANSPORT_MODULE),
      false,
      `${entry} must not reach the write-capable submission transport`,
    );
  }
});

test('R19.3 BCAST-2 the CLI is the only route to the transport, and only past the --broadcast gate', async () => {
  /*
   * `raksa/preflight` re-exports the CLI, and the CLI imports
   * `RpcSubmissionTransport`. That is the ONE reachable path, and it is gated:
   *
   *   - the `submit` command returns early when `--broadcast` is absent;
   *   - the transport is constructed AFTER that early return;
   *   - no other command (`preflight`, `sign`, `receipt`, legacy probe) touches
   *     it.
   *
   * The gate is checked at the SOURCE level here because the ordering is the
   * property: a construction that moved above the gate would still pass every
   * behavioural test that supplies `--broadcast`.
   */
  const pack = await packListing();

  const cli = stripComments(
    readFileSync(resolve(PACKAGE_ROOT, 'src/application/preflight/cli.ts'), 'utf8'),
  );

  const gateIndex = cli.indexOf('if (!broadcast) {');
  const constructionIndex = cli.indexOf('new RpcSubmissionTransport(');

  assert.ok(gateIndex >= 0, 'the explicit --broadcast gate must exist');
  assert.ok(constructionIndex >= 0, 'the transport must be constructed somewhere');
  assert.ok(
    gateIndex < constructionIndex,
    'the --broadcast gate must precede the transport construction',
  );

  /* One construction site, and it is inside `runSubmitCommand`. */
  assert.equal(
    cli.split('new RpcSubmissionTransport(').length - 1,
    1,
    'the transport must be constructed in exactly one place',
  );

  const submitFnIndex = cli.indexOf('async function runSubmitCommand(');
  assert.ok(submitFnIndex >= 0, 'runSubmitCommand must exist');
  assert.ok(
    submitFnIndex < constructionIndex,
    'the construction must live inside the submit command',
  );

  /* The gate must return, not fall through. */
  assert.match(
    cli.slice(gateIndex, constructionIndex),
    /return EXIT_APPROVED;/,
    'the no-broadcast branch must return before any transport is built',
  );

  /*
   * `raksa/preflight` reaches the CLI (and therefore the transport) because the
   * entry point exports the CLI. `unified.js` — the authoritative engine — does
   * not: BCAST-1 already pinned that. Record the CLI edge explicitly so a new
   * import in `unified.ts` cannot be mistaken for it.
   */
  const preflightEntry = walkGraph(['dist/application/preflight/index.js'], pack);
  assert.equal(
    preflightEntry.reachable.has(TRANSPORT_MODULE),
    true,
    'the CLI entry point is the documented route to the transport',
  );
  assert.equal(
    preflightEntry.reachable.has('dist/application/preflight/cli.js'),
    true,
    'raksa/preflight must still export the CLI',
  );
});

test('R19.3 BCAST-3 no read-only workflow can issue eth_sendRawTransaction', async () => {
  /*
   * Two independent facts, both checked:
   *
   *   1. `READ_ONLY_METHODS` — the allowlist every read transport enforces —
   *      contains no write method. This is the runtime barrier: a read transport
   *      refuses any method outside the set.
   *   2. The read-only reachable closures from BCAST-1 contain no module whose
   *      executable code names `eth_sendRawTransaction`.
   */
  const forbidden = [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'eth_sign',
    'eth_signTransaction',
    'eth_accounts',
  ];

  for (const method of forbidden) {
    assert.equal(
      READ_ONLY_METHODS.has(method),
      false,
      `${method} must not be in the read-only allowlist`,
    );
  }

  assert.ok(
    READ_ONLY_METHODS.size > 0 && READ_ONLY_METHODS.size <= 9,
    'the read-only allowlist must stay small and explicit',
  );

  const pack = await packListing();

  const readOnlyEntries = [
    'dist/index.js',
    'dist/application/preflight/unified.js',
    'dist/application/preflight/service.js',
    'dist/application/pharos-0x53/index.js',
    'dist/application/pharos-0x53/submission.js',
    'dist/application/native-sponsored-transaction/index.js',
    'dist/application/challenge-wallets/index.js',
    'dist/web/server.js',
  ];

  for (const entry of readOnlyEntries) {
    const { reachable } = walkGraph([entry], pack);

    for (const module of reachable) {
      if (!module.endsWith('.js')) continue;
      if (!existsSync(resolve(PACKAGE_ROOT, module))) continue;

      const code = stripComments(readFileSync(resolve(PACKAGE_ROOT, module), 'utf8'));
      assert.equal(
        code.includes('eth_sendRawTransaction'),
        false,
        `${module} is reachable from read-only ${entry} and must not name a chain-write method`,
      );
    }
  }
});

test('R19.3 BCAST-4 the submission boundary never constructs a transport of its own', () => {
  /*
   * `submitVerifiedEnvelope` takes an injected `SubmissionTransport`. That is
   * what makes "not shipped by this build" true rather than aspirational: the
   * module has no default and no factory that could conjure one.
   */
  const submission = stripComments(
    readFileSync(resolve(PACKAGE_ROOT, 'src/application/pharos-0x53/submission.ts'), 'utf8'),
  );

  assert.equal(
    submission.includes('RpcSubmissionTransport'),
    false,
    'the submission boundary must not reference the concrete RPC transport',
  );
  assert.equal(
    submission.includes('rpc-submission-transport'),
    false,
    'the submission boundary must not import the concrete RPC transport',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 6. R19.3 — staged-tarball import smoke test
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.3 SMOKE-1 the packed file list imports every published specifier for real', async () => {
  /*
   * The pack listing proves what npm WOULD ship; this proves that what it would
   * ship actually loads. The listed files are copied verbatim into a throwaway
   * `node_modules/raksa` and imported through the package specifiers, so the
   * `exports` map, the emitted JavaScript and the relative imports between them
   * are all exercised the way a consumer would.
   *
   * `viem` is the one runtime dependency; it is linked from the repository's
   * installed `node_modules` rather than re-installed, so the test stays offline.
   */
  const pack = await packListing();

  const viem = resolve(PACKAGE_ROOT, 'node_modules/viem');
  if (!existsSync(viem)) return; // no dependency tree: nothing to stage against

  const stage = mkdtempSync(join(tmpdir(), 'raksa-pack-smoke-'));
  const packageDir = join(stage, 'node_modules', 'raksa');

  try {
    for (const path of pack.paths) {
      const destination = join(packageDir, path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(resolve(PACKAGE_ROOT, path), destination);
    }

    symlinkSync(
      viem,
      join(stage, 'node_modules', 'viem'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const specifiers = [
      'raksa',
      'raksa/preflight',
      'raksa/pharos-0x53',
      'raksa/native-sponsored',
      'raksa/challenge-wallets',
    ];

    const probe = join(stage, 'probe.mjs');
    writeFileSync(
      probe,
      [
        `const specifiers = ${JSON.stringify(specifiers)};`,
        'const counts = {};',
        'for (const specifier of specifiers) {',
        '  const loaded = await import(specifier);',
        '  counts[specifier] = Object.keys(loaded).length;',
        '}',
        'console.log(JSON.stringify(counts));',
        '',
      ].join('\n'),
      'utf8',
    );

    const { stdout } = await runFile(process.execPath, [probe], {
      cwd: stage,
      timeout: 60_000,
      maxBuffer: 8 * 1024 * 1024,
    });

    const counts = JSON.parse(stdout.trim().split('\n').pop()!) as Record<string, number>;

    for (const specifier of specifiers) {
      assert.ok(
        (counts[specifier] ?? 0) > 0,
        `${specifier} must load from the staged tarball and export at least one name`,
      );
    }

    /* The root barrel's reviewed count, pinned identically in the API guards. */
    assert.equal(counts['raksa'], 45, 'the root barrel must keep its 45 exports');
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
});
