/**
 * RAKSA — single source of the package version
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS MODULE EXISTS (R15.1)
 * ─────────────────────────────────────────────────────────────────────────────
 * Before R15.1 the version string `0.1.0` was written independently in four
 * places: `package.json`, `RAKSA_VERSION` in the SDK barrel, the `/api/config`
 * payload, and the static documentation/HTML assets. Only `package.json` is
 * authoritative — it is what `npm pack` stamps on the tarball and what every
 * package manager reports. A copy of it anywhere else can drift silently: the
 * SDK would announce one version while the installed package said another, and
 * nothing would fail.
 *
 * This module reads the authoritative value ONCE and exports it. Every other
 * surface in the repository — the SDK barrel, `GET /api/config`, the CLI, the
 * dashboard — derives from here rather than restating it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FAIL-CLOSED
 * ─────────────────────────────────────────────────────────────────────────────
 * There is no default and no fallback. If `package.json` cannot be read, is not
 * JSON, or does not carry a non-empty string `version`, this module throws
 * rather than returning a plausible-looking number. An invented version is
 * worse than a loud failure: it is a false statement about which code is
 * running, and it is exactly the class of "documentation drift" this task
 * exists to close.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RESOLUTION
 * ─────────────────────────────────────────────────────────────────────────────
 * The path is resolved from this module's own URL (`../package.json`), which is
 * correct in all three layouts that matter:
 *
 *   - `src/version.ts`   → repository root `package.json`
 *   - `dist/version.js`  → repository root `package.json`
 *   - installed package  → `<pkg>/package.json` (the shipped manifest)
 *
 * No environment variable, no network read, and no build-time code generation
 * is involved. `node:fs` is a Node builtin, not a dependency.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The exact file this module reads. Exported so a test can assert the path. */
export const PACKAGE_MANIFEST_URL = new URL('../package.json', import.meta.url);

/**
 * Extract the version from a `package.json` document.
 *
 * Pure and exported so the fail-closed rules can be tested directly, without
 * having to damage the real manifest.
 */
export function parsePackageVersion(manifestJson: string): string {
  const manifest = parseManifest(manifestJson);
  const version = manifest.version;
  if (typeof version !== 'string' || version.trim().length === 0) {
    throw new Error('RAKSA version: package.json has no non-empty string "version"');
  }
  return version.trim();
}

/** Extract the package name from a `package.json` document, fail-closed. */
export function parsePackageName(manifestJson: string): string {
  const manifest = parseManifest(manifestJson);
  const name = manifest.name;
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new Error('RAKSA version: package.json has no non-empty string "name"');
  }
  return name.trim();
}

function parseManifest(manifestJson: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson);
  } catch {
    throw new Error('RAKSA version: package.json is not valid JSON');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('RAKSA version: package.json must be a JSON object');
  }

  return parsed as Record<string, unknown>;
}

/**
 * The version of the package that is running, read from its own manifest.
 *
 * This is the ONLY place the version is established. `RAKSA_VERSION`,
 * `GET /api/config` → `build.packageVersion`, the CLI `--version` output and the
 * dashboard all report this value.
 */
const MANIFEST_JSON = readFileSync(fileURLToPath(PACKAGE_MANIFEST_URL), 'utf8');

/** The version of the package that is running, read from its own manifest. */
export const PACKAGE_VERSION: string = parsePackageVersion(MANIFEST_JSON);

/** The package name, from the same manifest read. */
export const PACKAGE_NAME: string = parsePackageName(MANIFEST_JSON);
