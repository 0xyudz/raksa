/**
 * RAKSA — R14.0: package-consumer test for the authoritative preflight surface
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * The R14.0 unified pipeline is reachable by a DOWNSTREAM CONSUMER through the
 * published package specifier `raksa/preflight`, not merely through a relative
 * source path. A consumer that runs `npm install raksa` and writes
 *
 *     import { runUnifiedPreflight } from 'raksa/preflight';
 *
 * gets a working pipeline, not a stub.
 *
 * This suite is deliberately SEPARATE from `unified.test.ts`:
 *
 *   - `unified.test.ts` proves the pipeline's LOGIC, importing by relative path.
 *   - this file proves the pipeline's DELIVERY, importing only by specifier.
 *
 * A boundary can be logically correct and still be unreachable because the
 * exports map forgot it. That failure mode is invisible to a relative import.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * OFFLINE AND FIXTURE-ONLY
 * ════════════════════════════════════════════════════════════════════════════
 * Same fixed VALID envelope as `unified.test.ts` (234 bytes, generated offline
 * from the public test keys). No key material is present in this file, nothing
 * is signed at runtime, and the transport is a local recorder. No network, no
 * RPC, no wallet, no broadcast, no `willPay`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { PolicySet } from './types.js';

/* ──────────────────────────────────────────────────────────────────────────
 * Package-level loading — the whole point of this suite
 * ────────────────────────────────────────────────────────────────────────── */

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

const requireFromRoot = createRequire(pathToFileURL(resolve(PACKAGE_ROOT, 'package.json')).href);

/** Import a package specifier exactly as a consumer would resolve it. */
async function load(specifier: string): Promise<Record<string, unknown>> {
  return (await import(specifier)) as Record<string, unknown>;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Fixture — the same fixed VALID envelope used by the logic suite
 * ────────────────────────────────────────────────────────────────────────── */

const CHAIN_ID = 688689n;
const BLOCK_NUMBER = 34_278_028n;
const BLOCK_HASH = `0x${'ab'.repeat(32)}`;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;
const SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;
const RUN_1_DATA = `0xa444f5e9${'00'.repeat(31)}01` as const;

const VALID_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

const RESERVE_WEI = 1_500_000_000_000_000n;
const QUOTA_WEI = 20_000_000_000_000_000n;
const MAX_GAS_PRICE_WEI = 20_000_000_000n;
const LOCKED_WEI = 409_998_698_453_000_000_000n;

/*
 * Selectors are literals here on purpose: this file must not import a source
 * module to compute them, or it would stop being a pure consumer test. They are
 * pinned by `unified.test.ts` against the ABI, so a drift there fails loudly.
 */
const SEL = {
  paused: '0x5c975abb',
  allowedTarget: '0x73a8c682',
  allowedSelector: '0xe0615b01',
  maxGasLimitPerTx: '0xac42f2d4',
  vaultStatus: '0x24a8166e',
  checkPayment: '0xba6e0dc6',
  granted: '0x85aa6e09',
  remainingBudget: '0x41c354d9',
  run: RUN_1_DATA.slice(0, 10),
} as const;

function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

function boolWord(value: boolean): string {
  return word(value ? 1n : 0n);
}

function makeConsumerRpc() {
  const calls: { readonly data: string; readonly blockTag: string }[] = [];
  const responses: Record<string, string> = {
    [SEL.paused]: `0x${boolWord(false)}`,
    [SEL.allowedTarget]: `0x${'0'.repeat(24)}${REFERENCE_APP.slice(2)}`,
    [SEL.allowedSelector]: `0x${RUN_1_DATA.slice(2, 10)}${'0'.repeat(56)}`,
    [SEL.maxGasLimitPerTx]: `0x${word(300_000n)}`,
    [SEL.vaultStatus]: `0x${word(LOCKED_WEI)}${word(MAX_GAS_PRICE_WEI)}${word(0n)}${word(0n)}`,
    [SEL.granted]: `0x${boolWord(true)}`,
    [SEL.remainingBudget]: `0x${word(QUOTA_WEI)}`,
    [SEL.checkPayment]: `0x${word(0n)}${word(RESERVE_WEI)}${word(QUOTA_WEI)}`,
    [SEL.run]: `0x${word(1n)}`,
  };

  return {
    calls,
    rpc: {
      async ethCall(call: { readonly to: string; readonly data: string }, blockTag: string) {
        calls.push({ data: call.data, blockTag });
        const selector = call.data.slice(0, 10);
        const response = responses[selector];
        if (response === undefined) throw new Error(`no fixture for selector ${selector}`);
        return response;
      },
      async getCode() {
        return '0x6080';
      },
      async getBlockNumber() {
        return `0x${BLOCK_NUMBER.toString(16)}`;
      },
      async getBlockByNumber(tag: string) {
        return { number: tag, hash: BLOCK_HASH, timestamp: '0x674a1e00' };
      },
      async estimateGas() {
        return '0x1d4c0';
      },
    },
  };
}

const POLICY: PolicySet = {
  id: 'consumer',
  name: 'Package-consumer policy',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'sender-allowlist',
      type: 'SENDER_ALLOWLIST',
      description: 'Only the fixture sender',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'Sender not allowlisted',
      allowedSenders: [SENDER],
    },
  ],
};

/* ══════════════════════════════════════════════════════════════════════════
 * 1. The surface is reachable through the published specifier
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 P-1 raksa/preflight exposes the authoritative pipeline', async () => {
  const preflight = await load('raksa/preflight');

  assert.equal(
    typeof preflight.runUnifiedPreflight,
    'function',
    'a consumer importing raksa/preflight must receive runUnifiedPreflight',
  );
  assert.equal(typeof preflight.UNIFIED_REASON_OUTCOME, 'object');
  assert.ok(Object.isFrozen(preflight.UNIFIED_REASON_OUTCOME));

  /*
   * The legacy probe must still be reachable too: adding the unified pipeline
   * must not remove an existing, documented export.
   */
  for (const name of [
    'runPreflight',
    'runPreflightCli',
    'exitCodeFor',
    'parsePreflightArgs',
    'serializePreflightResult',
    'renderPreflightText',
  ]) {
    assert.equal(typeof preflight[name], 'function', `raksa/preflight must still export ${name}`);
  }
});

test('R14.0 P-2 the package specifier and the source barrel are the same module', async () => {
  /*
   * Identity, not shape. If the exports map pointed at a second copy of the
   * module, two different reason-code tables would exist and a consumer could
   * compare codes across them and get a false mismatch. `===` catches that.
   */
  const viaPackage = await load('raksa/preflight');
  const viaSource = await import('./application/preflight/index.js');

  assert.equal(
    viaPackage.runUnifiedPreflight,
    viaSource.runUnifiedPreflight,
    'the package specifier must resolve to the same function object',
  );
  assert.equal(
    viaPackage.UNIFIED_REASON_OUTCOME,
    viaSource.UNIFIED_REASON_OUTCOME,
    'the reason-code table must be one frozen object, not two copies',
  );
});

/* ══════════════════════════════════════════════════════════════════════════
 * 2. A consumer can actually run a decision end to end
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 P-3 a consumer drives a full APPROVED decision through the package', async () => {
  const { runUnifiedPreflight, UNIFIED_REASON_OUTCOME } = (await load('raksa/preflight')) as {
    runUnifiedPreflight: (input: unknown) => Promise<{
      outcome: string;
      reasonCode: string;
      checks: { name: string; status: string; mandatory?: boolean }[];
      evidence: { transactionHash: string; sender: string } | null;
      guarantees: Record<string, unknown>;
    }>;
    UNIFIED_REASON_OUTCOME: Record<string, string>;
  };

  const { rpc, calls } = makeConsumerRpc();
  const result = await runUnifiedPreflight({
    envelope: VALID_ENVELOPE,
    policy: POLICY,
    chainId: CHAIN_ID,
    rpc,
    sponsorRole: 'challenge',
  });

  assert.equal(result.outcome, 'APPROVED');
  assert.equal(result.reasonCode, 'ALL_CHECKS_PASSED');
  assert.equal(UNIFIED_REASON_OUTCOME[result.reasonCode], 'APPROVED');

  /* Identity came from the signature, through the package surface. */
  assert.ok(result.evidence !== null);
  assert.equal(result.evidence.sender, SENDER);

  /* Every read was pinned to one block. */
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.blockTag, `0x${BLOCK_NUMBER.toString(16)}`);
  }

  /* The read-only guarantees survive the package boundary. */
  assert.equal(result.guarantees.signed, false);
  assert.equal(result.guarantees.broadcast, false);
  assert.equal(result.guarantees.willPayInvoked, false);

  /*
   * `willPay` RESERVES QUOTA. It must never appear in a consumer preflight, even
   * one reached through the package surface.
   */
  for (const call of calls) {
    assert.notEqual(call.data.slice(0, 10), '0x1e0cf379', 'willPay must never be called');
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 3. Publishing the surface did not open a second door
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 P-4 the unified pipeline is not reachable through an unexported deep path', async () => {
  /*
   * `raksa/preflight` is the intended door. A deep path to the implementation
   * file would bypass the exports map's curation and could be renamed or removed
   * without a deprecation. The map must refuse it.
   *
   * The specifier is assembled at runtime so the TypeScript compiler does not
   * try to resolve a path that is deliberately unreachable; the runtime loader
   * still sees the exact string a consumer would write.
   */
  const deepSpecifier = ['raksa', 'dist', 'application', 'preflight', 'unified.js'].join('/');

  await assert.rejects(
    () => import(deepSpecifier),
    (error: NodeJS.ErrnoException) => {
      assert.equal(error.code, 'ERR_PACKAGE_PATH_NOT_EXPORTED');
      return true;
    },
  );
});

test('R14.0 P-5 the package metadata still declares the preflight subpath', async () => {
  /*
   * Read the real package.json (metadata only — no secrets) and assert the
   * exports map points `./preflight` at the barrel that actually ships the
   * unified pipeline. A consumer's bundler reads the same field.
   */
  const packageJson = requireFromRoot('./package.json') as {
    exports: Record<string, { types?: string; import?: string }>;
    license?: string;
    author?: unknown;
  };

  const preflight = packageJson.exports['./preflight'];
  assert.ok(preflight !== undefined, 'package.json must export ./preflight');
  assert.equal(preflight.types, './dist/application/preflight/index.d.ts');
  assert.equal(preflight.import, './dist/application/preflight/index.js');

  /*
   * R18.6: no licence has been chosen and no copyright holder has been
   * confirmed. The package metadata must not re-state an unconfirmed owner.
   */
  assert.equal(
    packageJson.license,
    'UNLICENSED',
    'package.json must declare UNLICENSED until the owner chooses a license',
  );
  assert.equal(
    packageJson.author,
    undefined,
    'package.json must not assert an unconfirmed author/copyright holder',
  );
});
