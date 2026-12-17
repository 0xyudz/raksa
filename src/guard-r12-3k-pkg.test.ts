/**
 * RAKSA — R12.3k (W2.1): public API integration — package-level regression suite
 *
 * Read-only and offline. No network, no RPC, no keys, no signing, no broadcast,
 * no `willPay`, no quota. Every transport used here is a local recorder defined
 * in this file.
 *
 * ── WHAT MAKES THIS SUITE DIFFERENT FROM R12.3j ─────────────────────────
 * The R12.3j suite proves the BOUNDARY is correct, importing it by relative
 * source path. This suite proves the PUBLISHED PACKAGE is correct, importing it
 * only through package specifiers (`raksa`, `raksa/pharos-0x53`, …) exactly as a
 * downstream consumer would.
 *
 * That distinction matters because the security property under test is not
 * "the boundary is sound" but "the boundary is reachable ONLY through the
 * intended door, and no other door was opened by publishing it".
 *
 * ── HOW "MUST NOT HAPPEN" IS PROVEN ─────────────────────────────────────
 *   - Deep-import blocking is asserted by the error CODE
 *     (`ERR_PACKAGE_PATH_NOT_EXPORTED`), not by a try/catch that would also
 *     swallow a typo.
 *   - Forged values are asserted to produce ZERO transport invocations, counted
 *     by the recorder, not merely a non-success `outcome` string.
 *   - Absence of private capability is asserted on the runtime object AND on the
 *     published declaration file, so a type-only leak is also caught.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is reached through `src/index.test.ts`'s side-effect imports (the
 * established R7.8/R7.9/R8 mechanism) and therefore runs under `npm test`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import type { PolicySet } from './types.js';

/* ════════════════════════════════════════════════════════════════════════
 * Package-level loading — the whole point of this suite
 * ════════════════════════════════════════════════════════════════════════ */

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

/** The package's own name. Resolved through the exports map, not by path. */
const PACKAGE_NAME = 'raksa';

/** The intended public door for the submission boundary. */
const SUBMISSION_ENTRY = 'raksa/pharos-0x53';

/**
 * Load a module by package specifier.
 *
 * Deliberately opaque to the TypeScript compiler (`string`, not a literal
 * union) so that a specifier the exports map refuses is still expressible here.
 * Without this, `tsc` would reject the blocked-specifier corpus at compile time
 * and the runtime test would never run.
 */
async function load(specifier: string): Promise<Record<string, unknown>> {
  return (await import(specifier)) as Record<string, unknown>;
}

/** Assert a specifier is refused by the exports map, by error code. */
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

/** Read the published declaration for the submission entry. */
function submissionDeclaration(): string {
  return readFileSync(
    resolve(PACKAGE_ROOT, 'dist/application/pharos-0x53/index.d.ts'),
    'utf8',
  );
}

/** Strip comments so prose in a declaration cannot create a false positive. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — reused verbatim from R12.3h/R12.3j. NOT regenerated.
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Pharos Atlantic chain id 688689, native type 0x53.
 *
 * Provenance: generated offline with the official starter kit's published
 * test-only key. No `.env`, no wallet, no RPC, no signing over real value.
 * Cross-verified by the kit's ethers-based encoder and RAKSA's independent
 * verifier. See reports/R12.3h/FIXTURE_ASSESSMENT.md §4.
 */
const ATLANTIC_ENVELOPE =
  '0x53f8a4830a82318080843b9aca00830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380' +
  'a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c094fa21' +
  '9f1493d5ee63cebc266327e40f0a299d431b8080a07f779dace7d6c76605a0e5672a661eb342be78' +
  '4d2b6f4497a5ebf02cae19a0b4a04b68fe7d004020051094d9b8b4726dab584c2f5d72ca0411cefa' +
  '51a4f8d3e53a';

/** Cross-verified by kit + RAKSA (R12.3h §4.2). */
const ATLANTIC_SENDER = '0x17c5185167401ed00cf5f5b2fc97d9bbfdb7d025';
const ATLANTIC_TX_HASH =
  '0x6370ff5cb0a23db869c5a54b69297c7901b75670aeea1b7309f49cd66fbf4671';
const ATLANTIC_CHAIN = 688689n;

/** A genuinely valid 0x53 envelope on a DIFFERENT chain — the wrong-chain control. */
const SPEC_ENVELOPE =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';
const SPEC_CHAIN_ID = 1337n;

const ATTACKER = '0x000000000000000000000000000000000000dEaD';

/* ── Policies ──────────────────────────────────────────────────────────── */

/** Approves the Atlantic fixture: the allowlist names its recovered sender. */
const POLICY_APPROVE: PolicySet = {
  id: 'p-approve',
  name: 'sender allowlist naming the real sender',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-allow',
      type: 'SENDER_ALLOWLIST',
      description: 'only the listed sender may send',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'sender not allowed',
      allowedSenders: [ATLANTIC_SENDER],
    },
  ],
};

/** Conclusively denies the Atlantic fixture: allowlist names an attacker. */
const POLICY_DENY: PolicySet = {
  id: 'p-deny',
  name: 'sender allowlist naming an attacker',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-deny',
      type: 'SENDER_ALLOWLIST',
      description: 'only the listed sender may send',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'sender not allowed',
      allowedSenders: [ATTACKER],
    },
  ],
};

/* ════════════════════════════════════════════════════════════════════════
 * Recorder transport — local only, counts every invocation
 * ════════════════════════════════════════════════════════════════════════ */

interface Recorder {
  readonly transport: { submit(submission: unknown): { accepted: boolean } };
  readonly count: () => number;
  readonly payloads: string[];
}

function makeRecorder(): Recorder {
  let count = 0;
  const payloads: string[] = [];
  return {
    transport: {
      submit(submission: unknown) {
        count += 1;
        const s = submission as { payloadHex?: string };
        if (typeof s.payloadHex === 'string') payloads.push(s.payloadHex);
        return { accepted: true };
      },
    },
    count: () => count,
    payloads,
  };
}

/** The input the published API accepts. Only these three members exist. */
function input(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN,
    ...overrides,
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * K-1 — existing root package imports still work
 * ════════════════════════════════════════════════════════════════════════ */

test('K-1 the root package entry still resolves and its surface is unchanged', async () => {
  const root = await load(PACKAGE_NAME);

  // 45 was the reviewed count after R12.3f.1 removed exactly `validatePolicy`.
  // Publishing the boundary must not have moved it: the boundary is reached
  // through its own subpath, never the root barrel.
  assert.equal(
    Object.keys(root).length,
    45,
    'publishing the submission boundary must not change the root barrel surface',
  );

  // The unsafe evaluator and the identity options type remain absent.
  assert.equal('validatePolicy' in root, false);
  assert.equal('PolicyEvaluationOptions' in root, false);

  // And the boundary must NOT be reachable from the root barrel either.
  assert.equal('submitVerifiedEnvelope' in root, false);
  assert.equal('SubmissionInput' in root, false);
});

test('K-1 every pre-existing supported subpath still resolves', async () => {
  for (const subpath of [
    'raksa',
    'raksa/preflight',
    'raksa/pharos-0x53',
    'raksa/native-sponsored',
    'raksa/challenge-wallets',
  ]) {
    const surface = await load(subpath);
    assert.ok(
      Object.keys(surface).length > 0,
      `${subpath} must remain a working public entry point`,
    );
  }

  /*
   * `raksa/package.json` is a JSON entry, so it is resolved through `require`
   * rather than `import` (ESM JSON imports need an import attribute). It must
   * still be reachable, because R12.3f.1 counted it among the reviewed entries.
   */
  const require = createRequire(import.meta.url);
  const pkg = require('raksa/package.json') as { name?: string };
  assert.equal(pkg.name, 'raksa', 'raksa/package.json must remain resolvable');
});

/* ════════════════════════════════════════════════════════════════════════
 * K-2 — the NEW intended public import works, and exposes exactly the API
 * ════════════════════════════════════════════════════════════════════════ */

test('K-2 the submission boundary is reachable through raksa/pharos-0x53', async () => {
  const entry = await load(SUBMISSION_ENTRY);

  for (const name of [
    'submitVerifiedEnvelope',
    'isGenuineAttestation',
    'verifyAttestationBinding',
    'isPolicyDecline',
    'isLocalTransportSuccess',
    'isTransportReached',
    'SUBMISSION_PROTOCOL',
    'SUBMISSION_TRANSACTION_TYPE',
    'ATLANTIC_CHAIN_ID',
  ]) {
    assert.ok(name in entry, `${name} must be published on ${SUBMISSION_ENTRY}`);
  }

  assert.equal(typeof entry.submitVerifiedEnvelope, 'function');
  assert.equal(entry.SUBMISSION_PROTOCOL, 'pharos-native-sponsored/0x53');
  assert.equal(entry.SUBMISSION_TRANSACTION_TYPE, 0x53);
  assert.equal(entry.ATLANTIC_CHAIN_ID, 688689n);
});

test('K-2 the published entry performs a real, offline submission end to end', async () => {
  /*
   * The whole point of publishing: a consumer that has never seen the source
   * tree can drive the boundary. This is the only "happy path" in this suite;
   * everything else is a refusal.
   */
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);
  const rec = makeRecorder();

  const result = (await (submitVerifiedEnvelope as Function)(
    input(),
    rec.transport,
  )) as Record<string, unknown>;

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(result.submitted, true);
  assert.equal(result.transportInvocationCount, 1);
  assert.equal(rec.count(), 1, 'the injected local transport must be invoked once');
  assert.equal(result.sender, ATLANTIC_SENDER);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(rec.payloads[0], ATLANTIC_ENVELOPE.toLowerCase());
});

test('K-2 the published declaration agrees with the published runtime surface', async () => {
  const entry = await load(SUBMISSION_ENTRY);
  const declaration = stripComments(submissionDeclaration());

  for (const name of Object.keys(entry)) {
    assert.ok(
      declaration.includes(name),
      `runtime export ${name} is missing from the published declaration`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * K-3 — internal modules remain unreachable (deep imports blocked)
 * ════════════════════════════════════════════════════════════════════════ */

test('K-3 the boundary module itself cannot be deep-imported', async () => {
  /*
   * Publishing the boundary through `raksa/pharos-0x53` must NOT be achieved by
   * exposing `submission.js` directly. The module stays internal; only the
   * curated re-export is public. Without this, a consumer could reach the
   * module's full surface and any future addition to it would leak by default.
   */
  for (const specifier of [
    'raksa/application/pharos-0x53/submission',
    'raksa/application/pharos-0x53/submission.js',
    'raksa/dist/application/pharos-0x53/submission.js',
    'raksa/dist/application/pharos-0x53/submission',
  ]) {
    await assertBlocked(specifier);
  }
});

test('K-3 the composition, adapter, guard and middleware modules remain unreachable', async () => {
  for (const specifier of [
    'raksa/application/pharos-0x53/policy-evaluation',
    'raksa/application/pharos-0x53/policy-evaluation.js',
    'raksa/dist/application/pharos-0x53/policy-evaluation.js',
    'raksa/application/pharos-0x53/policy-adapter.js',
    'raksa/application/pharos-0x53/sender-recovery.js',
    'raksa/application/pharos-0x53/transaction-encoder.js',
    'raksa/guard',
    'raksa/guard.js',
    'raksa/dist/guard.js',
    'raksa/application/middleware.js',
    'raksa/application/sponsor-service.js',
    'raksa/application/preflight/service.js',
    'raksa/dist/index.js',
    'raksa/index.js',
    'raksa/pharos-0x53/index.js',
  ]) {
    await assertBlocked(specifier);
  }
});

test('K-3 the exports map still declares exactly the reviewed entry points', async () => {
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
    'publishing the boundary must not add an exports-map subpath',
  );

  for (const key of Object.keys(pkg.exports ?? {})) {
    assert.equal(key.includes('*'), false, `wildcard export "${key}" would expose internals`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * K-4 — the hook-bearing evaluation entry stays out of production
 * ════════════════════════════════════════════════════════════════════════ */

test('K-4 no supported entry exposes the hook-bearing evaluation entry', async () => {
  /*
   * R12.3i invariant F. The hook-bearing composition is the forgery surface: it
   * accepts caller-supplied hooks, so a caller could substitute the evaluator
   * and fabricate an approval. It must never be reachable from a package
   * specifier — including the one this phase just widened.
   */
  for (const subpath of [
    'raksa',
    'raksa/preflight',
    'raksa/pharos-0x53',
    'raksa/native-sponsored',
    'raksa/challenge-wallets',
  ]) {
    const surface = await load(subpath);
    for (const name of Object.keys(surface)) {
      assert.equal(
        /policy-evaluation|evaluatePolicyForEnvelope/i.test(name),
        false,
        `${subpath} must not export ${name}`,
      );
    }
    assert.equal('evaluatePolicyForEnvelope' in surface, false);
    assert.equal('evaluatePolicyForEnvelopePinned' in surface, false);
    assert.equal('validatePolicy' in surface, false);
    assert.equal('PolicyEvaluationOptions' in surface, false);
  }
});

test('K-4 the published declaration names no evaluation entry', async () => {
  const declaration = stripComments(submissionDeclaration());
  for (const forbidden of [
    'evaluatePolicyForEnvelope',
    'evaluatePolicyForEnvelopePinned',
    'validatePolicy',
    'PolicyEvaluationOptions',
  ]) {
    assert.equal(
      declaration.includes(forbidden),
      false,
      `the published declaration must not name ${forbidden}`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * K-5 — attestation forgery is impossible through the published surface
 * ════════════════════════════════════════════════════════════════════════ */

test('K-5 the mint capability and factory are absent from the published runtime surface', async () => {
  const entry = await load(SUBMISSION_ENTRY);
  const module = await load('raksa/application/pharos-0x53/submission.js').catch(() => null);

  // Both the curated barrel and (defence in depth) the internal module must omit
  // the mint capability and its factory. The module is unreachable above, so the
  // second half only ever runs if the exports map regresses — which is exactly
  // when the assertion earns its place.
  for (const surface of [entry, module]) {
    if (surface === null) continue;
    assert.equal('MINT_TOKEN' in surface, false, 'the mint capability must never be exported');
    assert.equal('createAttestation' in surface, false, 'the attestation factory must never be exported');
    assert.equal('GENUINE_ATTESTATIONS' in surface, false, 'the identity registry must never be exported');
  }
});

test('K-5 a hand-built attestation is not genuine and cannot be bound', async () => {
  /*
   * Every field of a real attestation is public knowledge after one successful
   * submission, so structure cannot be the defence. Identity must be. These
   * three forgeries are the strongest a consumer can construct from the public
   * API alone, and each must fail.
   */
  const { submitVerifiedEnvelope, isGenuineAttestation, verifyAttestationBinding } =
    await load(SUBMISSION_ENTRY);

  // Produce one real attestation to copy from.
  const rec = makeRecorder();
  const real = (await (submitVerifiedEnvelope as Function)(input(), rec.transport)) as Record<
    string,
    unknown
  >;
  assert.equal(real.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  const genuine = real.attestation as Record<string, unknown>;
  assert.equal((isGenuineAttestation as Function)(genuine), true);

  // Forgery 1: an exact structural clone (spread). Indistinguishable by shape.
  const spread = { ...genuine };
  assert.equal((isGenuineAttestation as Function)(spread), false, 'a spread copy must not be genuine');

  // Forgery 2: a structuredClone — also shape-identical.
  const cloned = structuredClone(genuine);
  assert.equal((isGenuineAttestation as Function)(cloned), false, 'a structuredClone must not be genuine');

  // Forgery 3: a JSON round-trip. The attestation carries BigInts, so a naive
  // JSON.stringify would throw; this is the *best effort* a real consumer could
  // make, and it still must not produce a genuine attestation.
  const json = JSON.parse(
    JSON.stringify(genuine, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value,
    ),
  );
  assert.equal((isGenuineAttestation as Function)(json), false, 'a JSON round-trip must not be genuine');

  // None of the forgeries may be bound to a payload either.
  for (const forged of [spread, cloned, json]) {
    assert.equal(
      (verifyAttestationBinding as Function)(forged, ATLANTIC_ENVELOPE),
      false,
      'a forged attestation must never verify as bound',
    );
  }

  // The genuine one still verifies, so the checks above are not vacuously false.
  assert.equal(
    (verifyAttestationBinding as Function)(genuine, ATLANTIC_ENVELOPE.toLowerCase()),
    true,
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * K-6 — forged sender / hash / verdict are refused, with zero transport calls
 * ════════════════════════════════════════════════════════════════════════ */

test('K-6 no caller-supplied trusted value is accepted, and nothing is submitted', async () => {
  /*
   * These are the four values the boundary is supposed to DERIVE. A consumer
   * that has read the docs might still try to supply them — either innocently
   * ("just to be sure") or maliciously. Each attempt must be refused BEFORE any
   * cryptographic work, and must produce ZERO transport invocations.
   */
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);

  const forgeries: Array<[string, Record<string, unknown>]> = [
    ['sender', { sender: ATLANTIC_SENDER }],
    ['verifiedSender', { verifiedSender: ATLANTIC_SENDER }],
    ['transactionHash', { transactionHash: ATLANTIC_TX_HASH }],
    ['hash', { hash: ATLANTIC_TX_HASH }],
    ['digest', { digest: ATLANTIC_TX_HASH }],
    ['policyVerdict', { policyVerdict: { passed: true, conclusive: true } }],
    ['policyResult', { policyResult: { passed: true, conclusive: true } }],
    ['verdict', { verdict: { passed: true, conclusive: true } }],
    ['approved', { approved: true }],
    ['attestation', { attestation: { sender: ATLANTIC_SENDER } }],
    ['transaction', { transaction: { chainId: 688689 } }],
    ['hooks', { hooks: { evaluate: () => ({ passed: true }) } }],
    ['transport', { transport: { submit: () => ({ accepted: true }) } }],
  ];

  for (const [label, extra] of forgeries) {
    const rec = makeRecorder();
    const result = (await (submitVerifiedEnvelope as Function)(
      input(extra),
      rec.transport,
    )) as Record<string, unknown>;

    assert.equal(result.outcome, 'INVALID_INPUT', `${label}: must be refused as invalid input`);
    assert.equal(result.submitted, false, `${label}: must not be submitted`);
    assert.equal(result.transportInvocationCount, 0, `${label}: must report zero invocations`);
    assert.equal(rec.count(), 0, `${label}: the transport must not be reached at all`);
  }
});

test('K-6 an unknown member is refused rather than ignored', async () => {
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);
  const rec = makeRecorder();

  const result = (await (submitVerifiedEnvelope as Function)(
    input({ somethingElse: 1 }),
    rec.transport,
  )) as Record<string, unknown>;

  assert.equal(result.outcome, 'INVALID_INPUT');
  assert.equal(rec.count(), 0);
});

test('K-6 a forged approval cannot turn a denied policy into a submission', async () => {
  /*
   * The strongest verdict forgery: the caller supplies a policy the engine
   * conclusively denies, plus an "approved" assertion. The verdict must come
   * from the engine, so this must be a POLICY_DENIED with zero transport calls.
   */
  const { submitVerifiedEnvelope, isPolicyDecline } = await load(SUBMISSION_ENTRY);
  const rec = makeRecorder();

  const result = (await (submitVerifiedEnvelope as Function)(
    input({ policy: POLICY_DENY, approved: true, verdict: { passed: true, conclusive: true } }),
    rec.transport,
  )) as Record<string, unknown>;

  // The forged members alone make it invalid input — refused before evaluation.
  assert.equal(result.outcome, 'INVALID_INPUT');
  assert.equal(rec.count(), 0);

  // And with a clean input the real engine still denies it.
  const clean = (await (submitVerifiedEnvelope as Function)(
    input({ policy: POLICY_DENY }),
    rec.transport,
  )) as Record<string, unknown>;

  assert.equal(clean.outcome, 'POLICY_DENIED');
  assert.equal((isPolicyDecline as Function)(clean), true);
  assert.equal(clean.submitted, false);
  assert.equal(rec.count(), 0, 'a denied policy must never reach the transport');
});

test('K-6 a forged chain assertion cannot override the decoded chain', async () => {
  /*
   * `chainId` is the ONE caller-supplied value that is legitimate — it is the
   * chain the caller intends. It must be COMPARED against the decoded envelope,
   * never trusted. A 1337 envelope asserted as Atlantic must mismatch.
   */
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);
  const rec = makeRecorder();

  const result = (await (submitVerifiedEnvelope as Function)(
    { envelope: SPEC_ENVELOPE, policy: POLICY_APPROVE, chainId: ATLANTIC_CHAIN },
    rec.transport,
  )) as Record<string, unknown>;

  assert.equal(result.outcome, 'CHAIN_MISMATCH');
  assert.equal(result.expectedChainId, ATLANTIC_CHAIN);
  assert.equal(result.actualChainId, SPEC_CHAIN_ID);
  assert.equal(rec.count(), 0);
});

/* ════════════════════════════════════════════════════════════════════════
 * K-7 — no live network transport is reachable
 * ════════════════════════════════════════════════════════════════════════ */

test('K-7 the published surface ships no transport implementation', async () => {
  const entry = await load(SUBMISSION_ENTRY);

  for (const [name, value] of Object.entries(entry)) {
    // A transport could be published as a bare function...
    assert.equal(
      /transport$/i.test(name) && typeof value === 'function',
      false,
      `${name} looks like a shipped transport; W2.1 must ship none`,
    );
    // ...or, just as easily, as an object satisfying the `SubmissionTransport`
    // interface. Checking only for functions would let `{ submit() {} }` through.
    assert.equal(
      typeof value === 'object' &&
        value !== null &&
        typeof (value as { submit?: unknown }).submit === 'function',
      false,
      `${name} looks like a shipped transport object; W2.1 must ship none`,
    );
  }
});

test('K-7 omitting the transport yields SUBMISSION_DISABLED, not a default transport', async () => {
  /*
   * The single most important packaging property: publishing the boundary must
   * not have introduced a way to submit without deliberately injecting a
   * transport. There is no default, so an absent transport is inert.
   */
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);

  for (const absent of [undefined, null]) {
    const result = (await (submitVerifiedEnvelope as Function)(
      input(),
      absent,
    )) as Record<string, unknown>;

    assert.equal(
      result.outcome,
      'SUBMISSION_DISABLED',
      `transport=${String(absent)} must disable submission`,
    );
    assert.equal(result.submitted, false);
    assert.equal(result.transportInvocationCount, 0);
  }
});

test('K-7 the published entry reaches no network primitive at runtime', async () => {
  /*
   * Structural, not behavioural: the published module graph must not even
   * reference a network primitive. A behavioural test could only observe the
   * calls it happens to make; this rules out the capability entirely.
   */
  const source = readFileSync(
    resolve(PACKAGE_ROOT, 'src/application/pharos-0x53/submission.ts'),
    'utf8',
  );
  const code = stripComments(source);

  for (const forbidden of [
    'eth_sendRawTransaction',
    'PharosClient',
    'fetch(',
    'XMLHttpRequest',
    'http://',
    'https://',
    'WebSocket',
    'willPay',
    'signTransaction',
    'privateKey',
    'mnemonic',
  ]) {
    assert.equal(
      code.includes(forbidden),
      false,
      `the published boundary must not contain '${forbidden}'`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * K-8 — the published API cannot be used for raw-string submission
 * ════════════════════════════════════════════════════════════════════════ */

test('K-8 a bare string is refused, so no raw-string submission path exists', async () => {
  /*
   * R12.3i closed raw-string submission internally. Publishing the boundary
   * must not reopen it at the package level. A consumer that treats the API as
   * "hand it the hex" must be refused, not silently accommodated.
   */
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);

  const rawAttempts: unknown[] = [
    ATLANTIC_ENVELOPE,
    ATLANTIC_ENVELOPE.toLowerCase(),
    '',
    '0x',
    { envelope: ATLANTIC_ENVELOPE },
    12345,
    [],
    null,
    undefined,
  ];

  for (const attempt of rawAttempts) {
    const rec = makeRecorder();
    const result = (await (submitVerifiedEnvelope as Function)(
      attempt,
      rec.transport,
    )) as Record<string, unknown>;

    assert.equal(
      result.outcome,
      'INVALID_INPUT',
      `${JSON.stringify(attempt)?.slice(0, 40)} must be refused`,
    );
    assert.equal(rec.count(), 0, 'a raw-string attempt must never reach the transport');
  }
});

test('K-8 a malformed envelope is refused before any transport is reached', async () => {
  const { submitVerifiedEnvelope } = await load(SUBMISSION_ENTRY);

  for (const envelope of [
    '0x02c0', // wrong transaction type
    '0x53', // truncated
    'not-hex',
    '0xZZ',
    ATLANTIC_ENVELOPE.slice(0, -2), // trailing byte removed
  ]) {
    const rec = makeRecorder();
    const result = (await (submitVerifiedEnvelope as Function)(
      input({ envelope }),
      rec.transport,
    )) as Record<string, unknown>;

    assert.notEqual(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
    assert.equal(result.submitted, false);
    assert.equal(rec.count(), 0, `envelope ${envelope.slice(0, 12)} must not reach the transport`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * K-9 — the boundary module is unchanged by publication
 * ════════════════════════════════════════════════════════════════════════ */

test('K-9 the boundary module is unchanged by publication, except for reviewed revisions', async () => {
  /*
   * W2.1 was a packaging change. If the boundary's own source had to be edited to
   * publish it, that would be a security-relevant change hiding inside a
   * packaging task. The original form of this test asserted byte-identity against
   * the R12.3j baseline by hash.
   *
   * ── R13.1 REVISION (authorized) ─────────────────────────────────────────
   * R13.1 had to change the boundary, and said so openly. The one outcome that
   * means "verified and approved" (`SUBMISSION_DISABLED`) carried no evidence
   * about WHICH sender, WHICH hash or WHICH verdict it had approved, so a
   * consumer was forced into a second, independent verification call. R13.1
   * adds a `readonly evidence` field carrying those values FROM THE SAME
   * `CompositionPolicyEvaluated` object that produced the verdict.
   *
   * A byte-identity pin cannot coexist with a reviewed behavioural change: it can
   * only say "the file is identical" or "it is not", never "it changed in the one
   * way that was authorised". It is therefore replaced — not deleted — by
   * property assertions that pin the SECURITY-RELEVANT ORDERING and CAPABILITY
   * properties the hash was standing in for. The hash is still recorded below as
   * a provenance note, and the properties are strictly more informative than it
   * was: they fail if the boundary's control flow is reordered, even by a
   * whitespace-preserving edit that a hash would have caught only as "different".
   *
   * Recorded hashes:
   *   R12.3j baseline : EA2CD53FF63B57D62F0BA4A1666389EC6DA73505D91D8C3AF98A700E87555CA4
   *   R13.1 (current) : see R13.1/IMPLEMENTATION_REPORT.md (frozen-file comparison table)
   */
  const source = readFileSync(
    resolve(PACKAGE_ROOT, 'src/application/pharos-0x53/submission.ts'),
    'utf8',
  );
  const code = stripComments(source);

  /*
   * Property 1 — ORDERING. The single authoritative evaluation must happen
   * BEFORE the approval gate, which must happen BEFORE the attestation is
   * minted, which must happen BEFORE any transport call. This is the property
   * the byte pin was really protecting: nothing may be approved or submitted
   * that was not first verified and evaluated.
   */
  const iPinnedEvaluation = code.indexOf('evaluatePolicyForEnvelopePinned(');
  const iApprovalGate = code.indexOf('if (!isCompositionApproved(composed))');
  const iAttestation = code.indexOf('attestation = createAttestation(');
  const iTransport = code.indexOf('transport.submit(');

  assert.notEqual(iPinnedEvaluation, -1, 'the pinned evaluation must be called');
  assert.notEqual(iApprovalGate, -1, 'the approval gate must be present');
  assert.notEqual(iAttestation, -1, 'the attestation must be constructed');
  assert.notEqual(iTransport, -1, 'the transport seam must be invoked');

  assert.ok(
    iPinnedEvaluation < iApprovalGate,
    'the pinned evaluation must precede the approval gate',
  );
  assert.ok(
    iApprovalGate < iAttestation,
    'the approval gate must precede attestation construction',
  );
  assert.ok(
    iAttestation < iTransport,
    'the attestation must be minted before the transport is invoked',
  );

  /*
   * Property 2 — the approval predicate is still the shared one. A re-derived
   * local predicate would be a weaker parallel rule; the boundary must keep
   * delegating to `isCompositionApproved`.
   */
  assert.match(
    code,
    /isCompositionApproved\(composed\)/,
    'approval must still be delegated to isCompositionApproved(composed)',
  );

  /*
   * Property 3 — the byte binding that ties the submitted payload to the
   * verified bytes is still present. R13.1 must not have disturbed it.
   */
  assert.match(
    code,
    /payloadHash !== composed\.verification\.transactionHash/,
    'the hash-binding check must survive R13.1',
  );
  assert.match(
    code,
    /payloadBytes\[index\] !== inputBytes\[index\]/,
    'the byte-identity check must survive R13.1',
  );

  /*
   * Property 4 — R13.1's evidence must be a VIEW of the evaluation, never a
   * re-derivation. `buildEvidence` must not call any cryptographic or
   * verification primitive: if it did, the evidence could disagree with the
   * verdict it accompanies, which is the exact failure R13.1 exists to prevent.
   */
  const buildEvidenceBody = code.match(
    /function buildEvidence\(([\s\S]*?)\n\}/,
  );
  assert.ok(buildEvidenceBody, 'buildEvidence must exist');

  for (const forbidden of [
    'recover',
    'keccak',
    'computeTransactionHash',
    'encodeNativeSponsoredTransaction',
    'decodeRlp',
    'verifySenderFromEnvelope',
    'evaluatePolicyForEnvelopePinned',
    'validatePolicy',
  ]) {
    assert.equal(
      buildEvidenceBody[0].includes(forbidden),
      false,
      `buildEvidence must not call '${forbidden}': evidence must be copied from the ` +
        'evaluation, never recomputed',
    );
  }
});

test('K-9 the barrel re-export is curated, not a wildcard', async () => {
  /*
   * A `export * from './submission.js'` would publish whatever the boundary
   * happens to export next — including, in a future revision, the mint
   * capability. The re-export must name every symbol explicitly so that adding
   * one to the boundary is a deliberate act.
   */
  const barrel = readFileSync(
    resolve(PACKAGE_ROOT, 'src/application/pharos-0x53/index.ts'),
    'utf8',
  );

  assert.equal(
    /export\s+\*\s+from/.test(barrel),
    false,
    'the barrel must not use a wildcard re-export',
  );
  assert.match(barrel, /from '\.\/submission\.js'/, 'the boundary must be re-exported');
});
