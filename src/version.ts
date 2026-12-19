/**
 * Single source of the package name and version.
 *
 * The values are read from the package's own manifest once. Invalid or
 * unreadable manifests fail closed rather than falling back to a default.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The manifest file read by this module. */
export const PACKAGE_MANIFEST_URL = new URL('../package.json', import.meta.url);

/** Extract the version from a `package.json` document, fail-closed. */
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

const MANIFEST_JSON = readFileSync(fileURLToPath(PACKAGE_MANIFEST_URL), 'utf8');

/** The running package version, read from its manifest. */
export const PACKAGE_VERSION: string = parsePackageVersion(MANIFEST_JSON);

/** The package name, read from the same manifest. */
export const PACKAGE_NAME: string = parsePackageName(MANIFEST_JSON);
