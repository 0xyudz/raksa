#!/usr/bin/env node
/**
 * RAKSA — cross-platform build clean.
 *
 * Replaces `rm -rf dist`, which failed on Windows (cmd/PowerShell have no
 * `rm`). Node's own `fs.rmSync` is portable and needs no shell, so
 * `npm run clean` now behaves identically on Windows, macOS and Linux.
 *
 * It removes ONLY the TypeScript output directory. It never touches
 * `node_modules/`, `.env`, `evidence/`, `public/` or anything else.
 */

import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(REPO_ROOT, 'dist');

rmSync(DIST, { recursive: true, force: true });
console.log('Removed dist/ (if it existed).');
