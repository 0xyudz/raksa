/**
 * RAKSA — R19.2: distribution boundary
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
 * This suite inspects the REAL tarball listing (`npm pack --dry-run --json`), so
 * the exclusion cannot silently stop working. It also pins the manifest
 * properties the exclusion must not disturb: the `exports` map, the license
 * declaration, and the frozen `test` script.
 *
 * The module still compiles and its own suite still runs from the repository:
 * `package.json`'s `test` script names `dist/application/pharos-client.test.js`,
 * and that is deliberately unchanged. Only DISTRIBUTION is narrowed.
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
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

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
});

test('R19.2 DIST-3 the only distributed code that can write is the submission transport', async () => {
  /*
   * After the exclusion, exactly one shipped non-test module contains
   * `eth_sendRawTransaction` in executable code: the RPC submission transport.
   * That object is intentional — it is the single write-capable production
   * object, constructed explicitly by a caller who intends to submit, and it is
   * not reachable from `raksa/preflight`.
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
   * `dist/application/middleware.js` is shipped and imports
   * `./pharos-client.js`, which is not shipped. That would be a broken package
   * if any consumer could reach it. It cannot: `middleware` is not an
   * `exports`-map entry, and no shipped module reachable from one imports it.
   *
   * This walks the published graph from the six exports-map entry points, so a
   * future export that reaches `middleware` fails here rather than shipping a
   * module whose dependency is missing.
   */
  const pack = await packListing();

  const stripComments = (source: string): string =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/[^\n]*/gm, '');

  const relativeDeps = (path: string): string[] => {
    if (!existsSync(resolve(PACKAGE_ROOT, path))) return [];
    const code = stripComments(readFileSync(resolve(PACKAGE_ROOT, path), 'utf8'));
    const out: string[] = [];
    const pattern = /from\s+'(\.[^']+)'/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      const joined = join(dirname(path), match[1]).replace(/\\/g, '/');
      out.push(joined);
    }
    return out;
  };

  /* Entry points: every exports-map target that resolves to a module. */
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
  assert.ok(entries.length >= 5, 'expected at least five module entry points');

  const reachable = new Set<string>();
  const queue = [...entries];
  const missing = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);

    for (const dependency of relativeDeps(current)) {
      if (!pack.paths.has(dependency)) {
        missing.add(dependency);
        continue;
      }
      if (!reachable.has(dependency)) queue.push(dependency);
    }
  }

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
