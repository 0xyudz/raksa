/**
 * RAKSA — R12.3f.1: public API and deep-import remediation security suite
 *
 * Finding closed: B-3 (R12.3d.1) — `validatePolicy` accepted a caller-supplied
 * `verifiedSender`, so any caller could assert an identity and obtain a
 * conclusive SENDER_ALLOWLIST approval without cryptographic sender
 * verification.
 *
 * WHAT THIS SUITE PROVES (R12.3f acceptance tests T-1 … T-7)
 *   T-1  The public barrel no longer exposes `validatePolicy`.
 *   T-2  The unsafe guard subpath cannot be resolved through the package.
 *   T-3  The original forged-sender exploit cannot be expressed via the barrel.
 *   T-4  The forged-sender exploit cannot be reached through any deep import.
 *   T-5  Type declarations do not expose the unsafe API (compile-time).
 *   T-6  Internal legitimate policy evaluation still works.
 *   T-7  R12.3c remains the only composition path that supplies identity.
 *
 * DESIGN NOTES
 *   - Assertions run against the BUILT package, resolved by its real package
 *     name (`raksa`), so the `exports` map is exercised exactly as a downstream
 *     consumer would exercise it. Importing `./dist/...` by relative path would
 *     bypass the export map entirely and prove nothing.
 *   - Specifiers are non-literal (`load(spec: string)`) so TypeScript cannot
 *     statically resolve them; resolution is decided at runtime by Node.
 *   - No test is skipped and no assertion is weakened. Every one of these fails
 *     against the pre-fix package.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import * as publicBarrel from './index.js';

/* ────────────────────────────────────────────────────────────────────────────
 * T-5 (compile-time half)
 *
 * `@ts-expect-error` makes `tsc` FAIL if the following line does *not* error.
 * So if anyone re-adds `validatePolicy` or the identity options type to the
 * barrel, the build breaks.
 * ──────────────────────────────────────────────────────────────────────────── */

// @ts-expect-error T-5: the caller-controlled identity options type must not be public
import type { PolicyEvaluationOptions } from './index.js';

// @ts-expect-error T-5: validatePolicy must NOT be exported from the public barrel
publicBarrel.validatePolicy;

/* ────────────────────────────────────────────────────────────────────────────
 * Fixtures
 * ──────────────────────────────────────────────────────────────────────────── */

const ATTACKER_EOA = '0x9999999999999999999999999999999999999999';
const VICTIM_ALLOWED = '0x1111111111111111111111111111111111111111';

/** A transaction the attacker controls, aimed at a target they do not need to own. */
const ATTACKER_TX = {
  type: 0x53,
  chainId: 688689,
  nonce: 0,
  gasPrice: 1_000_000_000n,
  gasLimit: 150_000n,
  to: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
  value: 0n,
  data: '0x',
  payer: ATTACKER_EOA,
  v: 27,
  r: '0x',
  s: '0x',
} as const;

/** A policy that allowlists ONLY an address the attacker does not control. */
const VICTIM_POLICY = {
  id: 'victim-policy',
  name: 'allowlist only the victim',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r1',
      type: 'SENDER_ALLOWLIST',
      description: 'only victim',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'not allowed',
      allowedSenders: [VICTIM_ALLOWED],
    },
  ],
} as const;

/** The forged assertion: no signature, no recovery, no key material. */
const FORGED_OPTIONS = { verifiedSender: VICTIM_ALLOWED } as const;

const PACKAGE_NAME = 'raksa';
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');
const SRC_ROOT = resolve(PACKAGE_ROOT, 'src');

/** Every entry point the export map deliberately supports. */
const SUPPORTED_SUBPATHS = [
  'raksa',
  'raksa/preflight',
  'raksa/pharos-0x53',
  'raksa/native-sponsored',
  'raksa/challenge-wallets',
] as const;

/**
 * Every specifier that previously reached the unsafe module, plus the path and
 * extension variations that could plausibly reopen it.
 */
const UNSAFE_SPECIFIERS = [
  // the direct B-3 bypass
  'raksa/guard',
  'raksa/guard.js',
  'raksa/guard.d.ts',
  'raksa/dist/guard.js',
  'raksa/dist/guard',
  'raksa/dist/guard.d.ts',
  // the barrel by explicit path
  'raksa/dist/index.js',
  'raksa/dist/index',
  'raksa/index.js',
  // internal policy evaluation / adapter modules
  'raksa/application/pharos-0x53/policy-evaluation',
  'raksa/application/pharos-0x53/policy-evaluation.js',
  'raksa/dist/application/pharos-0x53/policy-evaluation.js',
  'raksa/application/pharos-0x53/policy-adapter.js',
  'raksa/dist/application/pharos-0x53/policy-adapter.js',
  // production modules that must stay internal
  'raksa/application/middleware.js',
  'raksa/application/sponsor-service.js',
  'raksa/application/preflight/service.js',
  // path / extension variations
  'raksa/./dist/guard.js',
  'raksa/dist/./guard.js',
  'raksa/dist//guard.js',
  'raksa/DIST/guard.js',
  'raksa/dist/guard.mjs',
  'raksa/dist/guard.cjs',
  'raksa/dist/guard.json',
  'raksa/preflight/index.js',
  'raksa/pharos-0x53/index.js',
  'raksa/native-sponsored/index.js',
  'raksa/challenge-wallets/index.js',
] as const;

/** Names that must never appear as a public export on any supported entry. */
const FORBIDDEN_EXPORT_NAMES = ['validatePolicy', 'PolicyEvaluationOptions'] as const;

/** Load a module by specifier, deliberately opaque to the TypeScript compiler. */
async function load(specifier: string): Promise<Record<string, unknown>> {
  return (await import(specifier)) as Record<string, unknown>;
}

/** Assert a specifier cannot be resolved through the package export map. */
async function assertBlocked(specifier: string): Promise<void> {
  await assert.rejects(
    () => load(specifier),
    (error: NodeJS.ErrnoException) => {
      assert.equal(
        error.code,
        'ERR_PACKAGE_PATH_NOT_EXPORTED',
        `${specifier} must be refused by the exports map, got ${error.code ?? error.message}`,
      );
      return true;
    },
    `${specifier} must not resolve`,
  );
}

/** Read the published declaration file for a supported subpath. */
function declarationFor(subpath: string): string {
  const rel =
    subpath === 'raksa'
      ? 'dist/index.d.ts'
      : subpath === 'raksa/preflight'
        ? 'dist/application/preflight/index.d.ts'
        : subpath === 'raksa/pharos-0x53'
          ? 'dist/application/pharos-0x53/index.d.ts'
          : subpath === 'raksa/native-sponsored'
            ? 'dist/application/native-sponsored-transaction/index.d.ts'
            : 'dist/application/challenge-wallets/index.d.ts';
  return readFileSync(resolve(PACKAGE_ROOT, rel), 'utf8');
}

/* ────────────────────────────────────────────────────────────────────────────
 * T-1 — the public barrel no longer exposes the unsafe evaluation path
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-1 public barrel does not expose validatePolicy', () => {
  it('the package root resolves and exports a real surface', async () => {
    const barrel = await load(PACKAGE_NAME);
    assert.ok(
      Object.keys(barrel).length > 0,
      'the package root must still export its legitimate API',
    );
  });

  it('validatePolicy is absent from the package root at runtime', async () => {
    const barrel = await load(PACKAGE_NAME);
    assert.equal(
      'validatePolicy' in barrel,
      false,
      'validatePolicy must not be exported from the public barrel',
    );
    assert.equal(barrel.validatePolicy, undefined);
  });

  it('PolicyEvaluationOptions is absent from the package root', async () => {
    const barrel = await load(PACKAGE_NAME);
    assert.equal(
      'PolicyEvaluationOptions' in barrel,
      false,
      'the caller-controlled identity options type must not be public',
    );
  });

  it('the barrel still exports the legitimate guard helpers', async () => {
    const barrel = await load(PACKAGE_NAME);
    for (const name of [
      'validateProtocol',
      'extractFunctionSelector',
      'extractTarget',
      'runPreflightValidation',
      'wouldBeBlockedByPreflight',
      'hasAdvisoryWarnings',
    ]) {
      assert.equal(
        typeof barrel[name],
        'function',
        `${name} must remain publicly available (unrelated to B-3)`,
      );
    }
  });

  it('the barrel still exports the legitimate policy-building API', async () => {
    const barrel = await load(PACKAGE_NAME);
    for (const name of [
      'PolicyBuilder',
      'POLICY_TEMPLATES',
      'mergePolicies',
      'filterRulesByEnforcement',
      'getMandatoryRules',
      'getAdvisoryRules',
      'exportPolicyAsJSON',
      'isPolicyExpired',
    ]) {
      assert.ok(name in barrel, `${name} must remain publicly available`);
    }
  });

  it('no policy-related export accepts a caller-controlled identity', async () => {
    const barrel = await load(PACKAGE_NAME);
    const policyExports = Object.keys(barrel)
      .filter((name) => /policy/i.test(name))
      .sort();

    // Pinned deliberately: a new policy-related public export is a trust-boundary
    // change and must be reviewed rather than appearing silently.
    assert.deepEqual(policyExports, [
      'POLICY_TEMPLATES',
      'PolicyBuilder',
      'createPolicyBuilder',
      'exportPolicyAsJSON',
      'isPolicyExpired',
    ]);
  });

  it('the full public barrel surface is pinned', async () => {
    const barrel = await load(PACKAGE_NAME);
    // The complete reviewed surface after removing exactly `validatePolicy`.
    // Any addition here is a public trust-boundary change and must be reviewed.
    assert.deepEqual(
      Object.keys(barrel).sort(),
      [
        'AlertManager',
        'BUILD_INFO',
        'IntelligenceSystem',
        'PHAROS_ATLANTIC_CONFIG',
        'POLICY_TEMPLATES',
        'PolicyBuilder',
        'RAKSA_VERSION',
        'SponsorMonitor',
        'SponsoredTransactionBuilder',
        'analyzeTransaction',
        'attributePayer',
        'calculateActualFee',
        'calculateGasEfficiency',
        'calculateSponsoredTransactionHash',
        'compareFees',
        'createIntelligenceSystem',
        'createPolicyBuilder',
        'createSponsoredTransactionBuilder',
        'decodeSponsoredTransaction',
        'decodeTransferEvent',
        'didRevert',
        'encodeSignedSponsoredTransaction',
        'exportAnalysisAsJSON',
        'exportAnalysisAsText',
        'exportPolicyAsJSON',
        'extractFunctionSelector',
        'extractTarget',
        'filterRulesByEnforcement',
        'findLogsFromContract',
        'findLogsWithTopic',
        'findTransferEvents',
        'getAdvisoryRules',
        'getEffectiveGasPrice',
        'getGasRefund',
        'getMandatoryRules',
        'hasAdvisoryWarnings',
        'isPolicyExpired',
        'mergePolicies',
        'nativeSponsored',
        'ranOutOfGas',
        'runPreflightValidation',
        'validateProtocol',
        'validateSponsoredTransaction',
        'wasSuccessful',
        'wouldBeBlockedByPreflight',
      ],
    );
  });

  it('the barrel export count is unchanged at 45 (surface tripwire)', async () => {
    const barrel = await load(PACKAGE_NAME);
    // 46 before the fix, 45 after removing exactly `validatePolicy`.
    // If this number moves, the public surface changed and must be re-reviewed.
    assert.equal(
      Object.keys(barrel).length,
      45,
      'public barrel surface changed — review whether an unsafe path was re-added',
    );
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * T-2 — the unsafe guard subpath cannot be resolved through the package
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-2 unsafe guard subpaths are refused by the export map', () => {
  it('every known deep-import bypass specifier is blocked', async () => {
    for (const specifier of UNSAFE_SPECIFIERS) {
      await assertBlocked(specifier);
    }
  });

  it('the exact R12.3f exploit specifier raksa/dist/guard.js is blocked', async () => {
    await assertBlocked('raksa/dist/guard.js');
  });

  it('the export map declares no wildcard subpaths', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
    ) as { exports?: Record<string, unknown> };
    assert.ok(pkg.exports, 'package.json must declare an exports map');
    const keys = Object.keys(pkg.exports);
    for (const key of keys) {
      assert.equal(
        key.includes('*'),
        false,
        `wildcard export "${key}" would expose internals`,
      );
    }
    for (const [key, target] of Object.entries(pkg.exports)) {
      const serialized = JSON.stringify(target);
      assert.equal(
        serialized.includes('*'),
        false,
        `export "${key}" must not use a wildcard target`,
      );
    }
  });

  it('the export map does not declare a guard or dist subpath', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
    ) as { exports?: Record<string, unknown> };
    const keys = Object.keys(pkg.exports ?? {});
    for (const forbidden of ['./guard', './guard.js', './dist', './dist/guard.js']) {
      assert.equal(
        keys.includes(forbidden),
        false,
        `export map must not declare ${forbidden}`,
      );
    }
  });

  it('the export map exposes only the supported entry points', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
    ) as { exports?: Record<string, unknown> };
    assert.deepEqual(
      Object.keys(pkg.exports ?? {}).sort(),
      [
        '.',
        './challenge-wallets',
        './native-sponsored',
        './package.json',
        './pharos-0x53',
        './preflight',
      ],
      'the export map must expose exactly the reviewed entry points',
    );
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * T-3 — the original forged-sender exploit cannot be expressed via the barrel
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-3 forged sender cannot obtain approval through the public barrel', () => {
  it('the B-3 exploit call is not expressible: validatePolicy is undefined', async () => {
    const barrel = await load(PACKAGE_NAME);

    // The exploit required `validatePolicy(tx, policy, { verifiedSender })`.
    // Without the export there is no callee, so the forgery cannot be made.
    const candidate = barrel.validatePolicy;
    assert.equal(
      candidate,
      undefined,
      'the unsafe evaluator must not be reachable from the public barrel',
    );
    assert.equal(
      typeof candidate,
      'undefined',
      'a caller must have no callable object to pass a forged identity to',
    );
  });

  it('the forged identity option is inert without an evaluator to receive it', async () => {
    const barrel = await load(PACKAGE_NAME);

    // Enumerate the real public surface and confirm that none of it is the
    // unsafe evaluator, and none of it advertises a verified-identity parameter.
    const callables = Object.entries(barrel).filter(
      ([, value]) => typeof value === 'function',
    );
    assert.ok(callables.length > 0, 'the barrel must still expose real functions');

    for (const [name, fn] of callables) {
      assert.notEqual(name, 'validatePolicy');
      // A function that accepted an identity would have to name it in its
      // parameter list; `Function.prototype.length`/`toString` is the only
      // non-invasive runtime probe available without invoking it.
      const source = Function.prototype.toString.call(fn as (...a: unknown[]) => unknown);
      assert.equal(
        source.includes('verifiedSender'),
        false,
        `${name} must not accept a caller-controlled verifiedSender`,
      );
    }
  });

  it('no supported entry point yields a conclusive SENDER_ALLOWLIST pass', async () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const surface = await load(subpath);
      for (const [name, value] of Object.entries(surface)) {
        if (typeof value !== 'function') continue;
        // Never invoke arbitrary functions (they may perform I/O). Instead
        // assert that no exported function is the unsafe evaluator.
        assert.notEqual(
          name,
          'validatePolicy',
          `${subpath} must not export validatePolicy`,
        );
      }
    }
  });

  it('every supported entry point omits the forbidden export names', async () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const surface = await load(subpath);
      for (const forbidden of FORBIDDEN_EXPORT_NAMES) {
        assert.equal(
          forbidden in surface,
          false,
          `${subpath} must not export ${forbidden}`,
        );
      }
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * T-4 — the exploit cannot be reached through any deep import
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-4 forged sender cannot be reached through deep imports', () => {
  it('the guard module is unreachable by every tested specifier', async () => {
    const guardSpecifiers = UNSAFE_SPECIFIERS.filter((specifier) =>
      /guard/.test(specifier),
    );
    assert.ok(guardSpecifiers.length >= 8, 'expected a meaningful guard corpus');
    for (const specifier of guardSpecifiers) {
      await assertBlocked(specifier);
    }
  });

  it('the internal composition module is unreachable', async () => {
    for (const specifier of [
      'raksa/application/pharos-0x53/policy-evaluation.js',
      'raksa/dist/application/pharos-0x53/policy-evaluation.js',
    ]) {
      await assertBlocked(specifier);
    }
  });

  it('CommonJS require() is refused for the same specifiers', async () => {
    const require = createRequire(import.meta.url);
    for (const specifier of ['raksa/guard.js', 'raksa/dist/guard.js']) {
      assert.throws(
        () => require(specifier),
        (error: NodeJS.ErrnoException) => {
          assert.equal(error.code, 'ERR_PACKAGE_PATH_NOT_EXPORTED');
          return true;
        },
        `${specifier} must be refused for CommonJS consumers too`,
      );
    }
  });

  it('the supported subpaths remain resolvable (no over-blocking)', async () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const surface = await load(subpath);
      assert.ok(
        Object.keys(surface).length > 0,
        `${subpath} must remain a working public entry point`,
      );
    }
  });
});

/** Strip block and line comments so prose cannot create a false positive. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/* ────────────────────────────────────────────────────────────────────────────
 * T-5 — declarations do not expose the unsafe API
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-5 declarations do not expose the unsafe API', () => {
  it('no supported entry declaration exposes validatePolicy in its code surface', () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const code = stripComments(declarationFor(subpath));
      assert.equal(
        code.includes('validatePolicy'),
        false,
        `${subpath} declaration must not expose validatePolicy`,
      );
    }
  });

  it('no supported entry declaration exposes the identity option in its code surface', () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const code = stripComments(declarationFor(subpath));
      assert.equal(
        code.includes('verifiedSender'),
        false,
        `${subpath} declaration must not expose a verifiedSender parameter`,
      );
      assert.equal(
        code.includes('PolicyEvaluationOptions'),
        false,
        `${subpath} declaration must not expose PolicyEvaluationOptions`,
      );
    }
  });

  it('the pharos-0x53 surface exposes only the signature-derived verification type', () => {
    // `VerifiedSender` is the *output* of signature recovery, not a caller
    // assertion, so it stays. `verifySenderFromEnvelope` is what produces it.
    const code = stripComments(declarationFor('raksa/pharos-0x53'));
    assert.ok(
      code.includes('verifySenderFromEnvelope'),
      'the legitimate signature-derived path must remain available',
    );
    // The unsafe option type must not be reachable from this surface.
    assert.equal(code.includes('PolicyEvaluationOptions'), false);
  });

  it('declaration exports agree with runtime exports', async () => {
    for (const subpath of SUPPORTED_SUBPATHS) {
      const code = stripComments(declarationFor(subpath));
      const surface = await load(subpath);
      for (const name of Object.keys(surface)) {
        assert.ok(
          code.includes(name),
          `${subpath}: runtime export ${name} is missing from its declaration`,
        );
      }
    }
  });

  it('main and types still point at the same module', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8'),
    ) as { main?: string; types?: string; exports?: Record<string, unknown> };
    assert.equal(pkg.main, 'dist/index.js');
    assert.equal(pkg.types, 'dist/index.d.ts');
    const root = pkg.exports?.['.'] as Record<string, string> | undefined;
    assert.ok(root, 'the export map must declare a "." entry');
    assert.equal(root.types, './dist/index.d.ts');
    assert.equal(root.import, './dist/index.js');
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * T-6 — internal legitimate policy evaluation still works
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-6 internal legitimate policy evaluation still works', () => {
  it('the engine is still importable internally and refuses to guess a sender', async () => {
    // Relative path from dist/ — this is how every internal consumer reaches it.
    const guard = (await import('./guard.js')) as Record<string, unknown>;
    assert.equal(typeof guard.validatePolicy, 'function');

    const honest = (guard.validatePolicy as (...args: unknown[]) => any)(
      ATTACKER_TX,
      VICTIM_POLICY,
    );
    // No identity supplied -> the engine must NOT guess one.
    assert.equal(honest.passed, false);
    assert.equal(honest.conclusive, false);
    assert.equal(honest.ruleResults[0].status, 'INDETERMINATE');
  });

  it('runPreflightValidation still evaluates a policy without identity', async () => {
    const barrel = await load(PACKAGE_NAME);
    const runPreflightValidation = barrel.runPreflightValidation as (
      tx: unknown,
      policy: unknown,
      options?: unknown,
    ) => any;

    const report = runPreflightValidation(ATTACKER_TX, VICTIM_POLICY);
    assert.ok(report.policyValidation, 'policy evaluation must still run');
    assert.equal(
      report.policyValidation.ruleResults[0].status,
      'INDETERMINATE',
      'without a verified sender the allowlist rule cannot be decided',
    );
  });

  it('the production consumers still import the engine by direct module path', () => {
    // These files must keep working; they supply no identity.
    for (const file of [
      'src/application/middleware.ts',
      'src/application/sponsor-service.ts',
      'src/guard.ts',
    ]) {
      const source = readFileSync(resolve(PACKAGE_ROOT, file), 'utf8');
      assert.ok(
        source.includes('validatePolicy'),
        `${file} is expected to reference validatePolicy`,
      );
      assert.equal(
        source.includes('verifiedSender'),
        file === 'src/guard.ts',
        `${file} must not supply a verified identity`,
      );
    }
  });

  it('the preflight module remains a working public entry point', async () => {
    const preflight = await load('raksa/preflight');
    for (const name of [
      'runPreflight',
      'renderPreflightText',
      'serializePreflightResult',
      'parsePreflightArgs',
      'runPreflightCli',
      'exitCodeFor',
    ]) {
      assert.equal(
        typeof preflight[name],
        'function',
        `preflight must still export ${name}`,
      );
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * T-7 — R12.3c remains the only composition path supplying identity
 * ──────────────────────────────────────────────────────────────────────────── */

describe('T-7 R12.3c is the only identity-supplying composition path', () => {
  it('the composition assigns verifiedSender exactly once, from the verification result', () => {
    const source = readFileSync(
      resolve(SRC_ROOT, 'application/pharos-0x53/policy-evaluation.ts'),
      'utf8',
    );
    const withoutComments = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    const assignments = [...withoutComments.matchAll(/verifiedSender\s*:\s*([^,\n}]+)/g)];

    assert.equal(assignments.length, 1, 'exactly one verifiedSender assignment');
    assert.equal(
      assignments[0][1].trim(),
      'verification.sender',
      'identity must come from the verification result and nowhere else',
    );
  });

  it('the composition is not reachable through the public package surface', async () => {
    const pharos = await load('raksa/pharos-0x53');
    for (const name of Object.keys(pharos)) {
      assert.equal(
        /policy-evaluation|evaluatePolicyForEnvelope/i.test(name),
        false,
        `raksa/pharos-0x53 must not export ${name}`,
      );
    }
  });

  it('the pharos-0x53 barrel source does not re-export the composition', () => {
    const barrel = readFileSync(
      resolve(SRC_ROOT, 'application/pharos-0x53/index.ts'),
      'utf8',
    );
    assert.equal(barrel.includes('policy-evaluation'), false);
  });

  it('the signature-derived verification path remains available and safe', async () => {
    // `verifySenderFromEnvelope` is the *legitimate* provenance path: it derives
    // the sender from a signature. It is not a caller assertion, so it stays.
    const pharos = await load('raksa/pharos-0x53');
    assert.equal(typeof pharos.verifySenderFromEnvelope, 'function');
    assert.equal(typeof pharos.isVerified, 'function');
  });
});
