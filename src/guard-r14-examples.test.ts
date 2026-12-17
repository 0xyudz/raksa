/**
 * RAKSA — R14.0 (C16): runnable-example integrity tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * Documentation that ships a runnable example must keep running. A README can
 * describe an API that no longer exists and still look correct; this suite
 * executes the examples instead of trusting the prose.
 *
 * It also pins the two teaching properties:
 *   - without a transport the authoritative pipeline is INCONCLUSIVE, and
 *   - a mandatory policy violation is REJECTED with ZERO chain reads.
 *
 * The examples use the package's self-referencing exports (`raksa`,
 * `raksa/preflight`, `raksa/pharos-0x53`), so this also exercises the published
 * surface from a directory outside `src/`.
 *
 * OFFLINE: the examples inject no transport and perform no RPC.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const runFile = promisify(execFile);

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

async function runExample(relativePath: string): Promise<RunResult> {
  try {
    const { stdout, stderr } = await runFile(process.execPath, [relativePath], {
      cwd: PACKAGE_ROOT,
      timeout: 30_000,
    });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    const failure = error as {
      stdout?: string;
      stderr?: string;
      code?: number;
      message: string;
    };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? failure.message,
      code: failure.code ?? 1,
    };
  }
}

test('R14.0 E-1 the basic example runs offline and refuses to approve', async () => {
  const result = await runExample('examples/basic-preflight/index.mjs');

  assert.equal(result.code, 0, `example exited ${result.code}: ${result.stderr}`);
  assert.match(result.stdout, /sender: 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a/);
  assert.match(result.stdout, /outcome {3}: INCONCLUSIVE/);
  assert.match(result.stdout, /reasonCode: SNAPSHOT_UNAVAILABLE/);

  /* The example must never demonstrate an approval without a chain read. */
  assert.doesNotMatch(result.stdout, /outcome {3}: APPROVED/);
});

test('R14.0 E-2 the custom-policy example rejects locally with zero reads', async () => {
  const result = await runExample('examples/custom-policy/index.mjs');

  assert.equal(result.code, 0, `example exited ${result.code}: ${result.stderr}`);
  assert.match(result.stdout, /outcome {3}: REJECTED/);
  assert.match(result.stdout, /reasonCode: POLICY_REJECTED/);
  assert.match(result.stdout, /Chain reads performed: 0/);

  /* A local policy rejection is definitive, not inconclusive. */
  assert.doesNotMatch(result.stdout, /outcome {3}: APPROVED/);
});
