/**
 * RAKSA — R13.1: SDK evidence contract suite
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE EXISTS TO PROVE
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.1's primary goal is that the sender, the transaction hash and the policy
 * verdict reported for a preflight result all come from the SAME authoritative
 * evaluation — not from a second verification pass, not from a caller, and not
 * reconstructed from the input.
 *
 * Before R13.1 the approval outcome (`SUBMISSION_DISABLED`) carried no evidence
 * at all, so a consumer had to run `verifySenderFromEnvelope` a second time and
 * hope it agreed with the verdict. That is a coupling by convention. These tests
 * assert the replacement: a `SubmissionEvidence` object built inside the one
 * evaluation that produced the verdict.
 *
 * ── THE THREE PROPERTIES ────────────────────────────────────────────────
 *   1. CARRIED: every outcome that follows a successful verification carries
 *      evidence naming the real recovered sender and the real transaction hash.
 *   2. BOUND: evidence from envelope A can never appear on a result produced for
 *      envelope B. This is the binding property R13.1 requires explicitly.
 *   3. NOT FORGEABLE: no caller-supplied value can enter the evidence, and the
 *      evidence cannot be mutated after construction.
 *
 * ── REGISTRATION ────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit dist paths,
 * so this file is side-loaded from `src/index.test.ts` — the mechanism
 * established in R7.8 for exactly this situation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PolicySet } from './types.js';
import {
  ATLANTIC_CHAIN_ID,
  submitVerifiedEnvelope,
} from './application/pharos-0x53/index.js';
import type {
  SubmissionEvidence,
  SubmissionResult,
} from './application/pharos-0x53/index.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — reused verbatim from R12.3h/R12.3j. NOT regenerated.
 * ════════════════════════════════════════════════════════════════════════ */

const HERE = dirname(fileURLToPath(import.meta.url));

/** Pharos Atlantic, chain id 688689, native type 0x53. */
const ATLANTIC_ENVELOPE =
  '0x53f8a4830a82318080843b9aca00830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380' +
  'a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c094fa21' +
  '9f1493d5ee63cebc266327e40f0a299d431b8080a07f779dace7d6c76605a0e5672a661eb342be78' +
  '4d2b6f4497a5ebf02cae19a0b4a04b68fe7d004020051094d9b8b4726dab584c2f5d72ca0411cefa' +
  '51a4f8d3e53a';

const ATLANTIC_SENDER = '0x17c5185167401ed00cf5f5b2fc97d9bbfdb7d025';
const ATLANTIC_TX_HASH =
  '0x6370ff5cb0a23db869c5a54b69297c7901b75670aeea1b7309f49cd66fbf4671';
const ATLANTIC_CHAIN = 688689n;

/**
 * A genuinely valid 0x53 envelope on a DIFFERENT chain (1337).
 *
 * This is the second envelope the binding tests need: it is a real, signed,
 * canonically-encoded transaction with a DIFFERENT sender and hash, so evidence
 * from it is distinguishable from Atlantic evidence at the field level.
 */
const SPEC_ENVELOPE =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';
const SPEC_CHAIN_ID = 1337n;
const SPEC_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const SPEC_TX_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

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

/** Conclusively denies the Atlantic fixture. */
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

/**
 * Indeterminate for a contract-creation envelope: `TARGET_ALLOWLIST` cannot be
 * decided when there is no `to` address.
 */
const POLICY_INDETERMINATE: PolicySet = {
  id: 'p-indeterminate',
  name: 'target allowlist, undecidable without a target',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-target',
      type: 'TARGET_ALLOWLIST',
      description: 'only the listed target may be sponsored',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'target not allowed',
      allowedTargets: ['0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983'],
    },
  ],
};

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

interface Input {
  readonly envelope: string;
  readonly policy: PolicySet;
  readonly chainId: bigint;
}

function input(overrides: Partial<Input> = {}): Input {
  return {
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN,
    ...overrides,
  };
}

/**
 * Read the evidence off a result, failing the test if it is absent.
 *
 * A helper rather than a cast at each site so that "the SDK attached evidence"
 * is asserted once, with a useful message, instead of producing a
 * `undefined`-property error deep inside an assertion.
 */
function evidenceOf(result: SubmissionResult, label: string): SubmissionEvidence {
  const evidence = (result as { readonly evidence?: SubmissionEvidence }).evidence;
  assert.ok(
    evidence !== undefined,
    `${label}: the SDK must attach evidence for outcome ${result.outcome}`,
  );
  return evidence;
}

/* ════════════════════════════════════════════════════════════════════════
 * E-1 — the approval path carries evidence (the primary R13.1 goal)
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-1 the approval outcome carries the verified sender, hash, chain and verdict', async () => {
  /*
   * `SUBMISSION_DISABLED` is the outcome that means "verified and approved".
   * Before R13.1 it carried nothing; this is the regression test for the gap.
   */
  const result = await submitVerifiedEnvelope(input());

  assert.equal(result.outcome, 'SUBMISSION_DISABLED');
  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);

  const evidence = evidenceOf(result, 'approval');

  assert.equal(evidence.verification, 'VERIFIED');
  assert.equal(evidence.sender, ATLANTIC_SENDER);
  assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(evidence.chainId, ATLANTIC_CHAIN);
  /* The chain came from the DECODED envelope, not from the caller's chainId. */
  assert.equal(evidence.transaction.chainId, ATLANTIC_CHAIN);

  /* The verdict is genuinely carried on the approval path. */
  assert.equal(evidence.policyVerdict, 'CARRIED');
  assert.ok(evidence.policy !== undefined, 'the approval must carry the engine verdict');
  assert.equal(evidence.policy.passed, true);
  assert.equal(evidence.policy.conclusive, true);
  assert.deepEqual(
    evidence.policy.ruleResults.map((rule) => rule.ruleId),
    ['r-allow'],
    'the carried verdict must be the real engine output, not a reconstruction',
  );
});

test('R13.1 E-2 the carried verdict is byte-for-byte the engine verdict for the same evaluation', async () => {
  /*
   * Prove the verdict was not re-derived by the boundary: compare it to an
   * independent evaluation of the same pinned composition over the same bytes.
   * If the boundary had invented or reshaped a verdict, these would differ.
   */
  const { evaluatePolicyForEnvelopePinned } = await import(
    './application/pharos-0x53/policy-evaluation.js'
  );

  const result = await submitVerifiedEnvelope(input());
  const evidence = evidenceOf(result, 'approval');

  const independent = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, POLICY_APPROVE);
  assert.equal(independent.outcome, 'POLICY_EVALUATED');
  if (independent.outcome !== 'POLICY_EVALUATED') return;

  assert.deepEqual(
    evidence.policy,
    independent.policy,
    'the carried verdict must equal the engine verdict for this envelope',
  );
  assert.equal(
    evidence.sender,
    independent.verification.sender,
    'the carried sender must equal the sender the composition recovered',
  );
  assert.equal(
    evidence.transactionHash,
    independent.verification.transactionHash,
    'the carried hash must equal the hash the composition computed',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * E-3 — every post-verification outcome carries evidence
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-3 denial and indeterminate outcomes carry evidence alongside their verdict', async () => {
  const denied = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }));
  assert.equal(denied.outcome, 'POLICY_DENIED');
  const deniedEvidence = evidenceOf(denied, 'denial');

  assert.equal(deniedEvidence.sender, ATLANTIC_SENDER);
  assert.equal(deniedEvidence.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(deniedEvidence.policyVerdict, 'CARRIED');
  assert.equal(deniedEvidence.policy?.passed, false);
  assert.equal(deniedEvidence.policy?.conclusive, true);

  /*
   * The evidence verdict and the top-level `policy` field must be the SAME
   * object, so a consumer reading either cannot observe a disagreement.
   */
  if (denied.outcome === 'POLICY_DENIED') {
    assert.equal(
      deniedEvidence.policy,
      denied.policy,
      'evidence.policy and result.policy must be the same object, not two copies',
    );
  }

  const indeterminate = await submitVerifiedEnvelope(
    input({ envelope: SPEC_ENVELOPE, policy: POLICY_INDETERMINATE, chainId: SPEC_CHAIN_ID }),
  );
  assert.equal(indeterminate.outcome, 'POLICY_INDETERMINATE');
  const indeterminateEvidence = evidenceOf(indeterminate, 'indeterminate');

  /*
   * The spec envelope is a contract creation (`to: null`), which is what makes
   * TARGET_ALLOWLIST genuinely undecidable — the engine returns INDETERMINATE
   * rather than inventing a PASS or a FAIL.
   */
  assert.equal(indeterminateEvidence.sender, SPEC_SENDER);
  assert.equal(indeterminateEvidence.policyVerdict, 'CARRIED');
  assert.equal(indeterminateEvidence.policy?.conclusive, false);
  /* INDETERMINATE is never promoted to an approval anywhere in the evidence. */
  assert.notEqual(indeterminateEvidence.policy?.passed, true);
});

/* ════════════════════════════════════════════════════════════════════════
 * E-4 — outcomes WITHOUT a verified sender carry NO evidence
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-4 no evidence exists when verification did not succeed', async () => {
  /*
   * The fail-closed half of the contract. A recovered address must never be
   * exposed for an envelope that failed verification or was not understood.
   */
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['malformed/truncated', ATLANTIC_ENVELOPE.slice(0, ATLANTIC_ENVELOPE.length - 8)],
    ['trailing bytes', ATLANTIC_ENVELOPE + '00'],
    ['non-hex', '0xzz'],
    ['empty', '0x'],
    ['unsupported type', '0x02f8720182031184773594008504a817c80082520894'],
  ];

  for (const [label, envelope] of cases) {
    const result = await submitVerifiedEnvelope(input({ envelope }));
    assert.equal(
      'evidence' in result,
      false,
      `${label}: a result with no verified sender must not carry evidence`,
    );
    assert.equal(result.submitted, false, `${label}: must not be submitted`);
  }
});

test('R13.1 E-5 chain mismatch carries no evidence, because no sender was verified for that chain', async () => {
  /*
   * The SPEC envelope verifies cryptographically, but not against the chain the
   * caller asked for. Exposing its sender would present a verified identity for
   * a chain that was never evaluated, so the evidence is deliberately withheld
   * and the two chain ids are reported instead.
   */
  const result = await submitVerifiedEnvelope(
    input({ envelope: SPEC_ENVELOPE, chainId: ATLANTIC_CHAIN }),
  );

  assert.equal(result.outcome, 'CHAIN_MISMATCH');
  assert.equal('evidence' in result, false, 'a mismatched chain must not expose evidence');
  if (result.outcome === 'CHAIN_MISMATCH') {
    assert.equal(result.expectedChainId, ATLANTIC_CHAIN);
    assert.equal(result.actualChainId, SPEC_CHAIN_ID);
  }
  assert.equal(result.submitted, false);
});

/* ════════════════════════════════════════════════════════════════════════
 * E-6/E-7 — THE BINDING PROPERTY (explicitly required by R13.1)
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-6 evidence for envelope A is never attached to the result for envelope B', async () => {
  /*
   * THE BINDING TEST.
   *
   * Two genuinely different signed envelopes, each evaluated under a policy that
   * approves its own sender. If evidence were cached, reused, or reconstructed
   * from anything other than the envelope actually evaluated, one of these would
   * carry the other's sender or hash.
   *
   * The two envelopes differ in chain (688689 vs 1337), sender and hash, so a
   * leak in either direction is unmissable.
   */
  const atlantic = await submitVerifiedEnvelope(
    input({ envelope: ATLANTIC_ENVELOPE, policy: POLICY_APPROVE, chainId: ATLANTIC_CHAIN }),
  );
  const spec = await submitVerifiedEnvelope(
    input({ envelope: SPEC_ENVELOPE, policy: POLICY_APPROVE, chainId: SPEC_CHAIN_ID }),
  );

  const atlanticEvidence = evidenceOf(atlantic, 'Atlantic envelope');
  const specEvidence = evidenceOf(spec, 'spec envelope');

  /* Each result names its OWN envelope's identity. */
  assert.equal(atlanticEvidence.sender, ATLANTIC_SENDER);
  assert.equal(atlanticEvidence.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(atlanticEvidence.chainId, ATLANTIC_CHAIN);

  assert.equal(specEvidence.sender, SPEC_SENDER);
  assert.equal(specEvidence.transactionHash, SPEC_TX_HASH);
  assert.equal(specEvidence.chainId, SPEC_CHAIN_ID);

  /* And NOT the other envelope's. This is the assertion that matters. */
  assert.notEqual(atlanticEvidence.sender, SPEC_SENDER, 'Atlantic result must not carry the spec sender');
  assert.notEqual(atlanticEvidence.transactionHash, SPEC_TX_HASH, 'Atlantic result must not carry the spec hash');
  assert.notEqual(specEvidence.sender, ATLANTIC_SENDER, 'spec result must not carry the Atlantic sender');
  assert.notEqual(specEvidence.transactionHash, ATLANTIC_TX_HASH, 'spec result must not carry the Atlantic hash');

  /* The evidence objects themselves are distinct, not one shared instance. */
  assert.notEqual(atlanticEvidence, specEvidence, 'two evaluations must produce two evidence objects');
});

test('R13.1 E-7 interleaved and concurrent evaluations never cross-contaminate evidence', async () => {
  /*
   * Concurrency is where a module-level cache or a shared mutable buffer would
   * show up. Ten alternating evaluations are launched together; every result must
   * still name its own envelope.
   */
  const jobs: Array<Promise<{ readonly label: string; readonly result: SubmissionResult }>> = [];
  for (let index = 0; index < 5; index += 1) {
    jobs.push(
      submitVerifiedEnvelope(input({ envelope: ATLANTIC_ENVELOPE, chainId: ATLANTIC_CHAIN })).then(
        (result) => ({ label: 'atlantic', result }),
      ),
    );
    jobs.push(
      submitVerifiedEnvelope(
        input({ envelope: SPEC_ENVELOPE, policy: POLICY_APPROVE, chainId: SPEC_CHAIN_ID }),
      ).then((result) => ({ label: 'spec', result })),
    );
  }

  const settled = await Promise.all(jobs);
  for (const { label, result } of settled) {
    const evidence = evidenceOf(result, label);
    if (label === 'atlantic') {
      assert.equal(evidence.sender, ATLANTIC_SENDER, 'atlantic job carried the wrong sender');
      assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH, 'atlantic job carried the wrong hash');
      assert.equal(evidence.chainId, ATLANTIC_CHAIN);
    } else {
      assert.equal(evidence.sender, SPEC_SENDER, 'spec job carried the wrong sender');
      assert.equal(evidence.transactionHash, SPEC_TX_HASH, 'spec job carried the wrong hash');
      assert.equal(evidence.chainId, SPEC_CHAIN_ID);
    }
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * E-8 — evidence is immutable and not caller-forgeable
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-8 the evidence object is frozen and cannot be rewritten', async () => {
  const result = await submitVerifiedEnvelope(input());
  const evidence = evidenceOf(result, 'approval');

  assert.equal(Object.isFrozen(evidence), true, 'the evidence object must be frozen');

  assert.throws(() => {
    (evidence as { sender: string }).sender = ATTACKER;
  }, TypeError);
  assert.equal(evidence.sender, ATLANTIC_SENDER, 'the sender must be unchanged after the attempt');

  assert.throws(() => {
    (evidence as { transactionHash: string }).transactionHash = ATTACKER;
  }, TypeError);
  assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);
});

test('R13.1 E-9 no caller-supplied member can influence the evidence', async () => {
  /*
   * Every one of these members is refused at the boundary, so the call never
   * reaches verification and no evidence is produced at all. This is the
   * "never accept sender/hash/verdict from the caller" requirement, asserted
   * against the evidence surface specifically.
   */
  for (const forged of [
    { sender: ATTACKER },
    { verifiedSender: ATTACKER },
    { transactionHash: ATTACKER },
    { hash: ATTACKER },
    { digest: ATTACKER },
    { verdict: { passed: true, conclusive: true } },
    { approved: true },
    { policyVerdict: 'CARRIED' },
    { attestation: {} },
    { evidence: { sender: ATTACKER } },
    { transaction: { chainId: ATLANTIC_CHAIN } },
  ]) {
    const name = Object.keys(forged)[0]!;
    const result = await submitVerifiedEnvelope({
      ...input(),
      ...forged,
    } as unknown as Input);

    assert.equal(result.outcome, 'INVALID_INPUT', `forged ${name} must be refused`);
    assert.equal('evidence' in result, false, `forged ${name} must not produce evidence`);
    assert.equal(result.submitted, false, `forged ${name} must not submit`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * E-10 — the evidence is a VIEW, not a re-derivation
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-10 evidence is produced without a second verification or evaluation pass', async () => {
  /*
   * Structural proof of the "same evaluation" requirement.
   *
   * The boundary must call the pinned composition exactly ONCE, and must not
   * reference the standalone verification entry at all. If a future change added
   * a second call to obtain evidence, this fails.
   */
  const source = readFileSync(
    resolve(HERE, '..', 'src/application/pharos-0x53/submission.ts'),
    'utf8',
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const compositionCalls = [...code.matchAll(/evaluatePolicyForEnvelopePinned\s*\(/g)].length;
  assert.equal(
    compositionCalls,
    1,
    'the pinned composition must be invoked exactly once per submission (one call site)',
  );

  assert.equal(
    /verifySenderFromEnvelope\s*\(/.test(code),
    false,
    'the boundary must not run a second, independent verification to obtain evidence',
  );
});

test('R13.1 E-11 the evidence type is published and its fields are all readonly', async () => {
  /*
   * The published contract must expose the evidence type so a consumer can name
   * it, and every field must be `readonly` so the type system also resists
   * after-the-fact rewriting.
   */
  const declaration = readFileSync(
    resolve(HERE, '..', 'dist/application/pharos-0x53/index.d.ts'),
    'utf8',
  );
  assert.match(declaration, /SubmissionEvidence/, 'the evidence type must be published');

  const evidenceDeclaration = readFileSync(
    resolve(HERE, '..', 'dist/application/pharos-0x53/submission.d.ts'),
    'utf8',
  );  const block = evidenceDeclaration.match(
    /export interface SubmissionEvidence \{([\s\S]*?)\n\}/,
  );
  assert.ok(block, 'SubmissionEvidence must be declared in the published declaration');

  const fieldLines = block[1]!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('*') && !line.startsWith('/'));

  assert.ok(fieldLines.length >= 6, 'the evidence must declare all required fields');
  for (const line of fieldLines) {
    assert.match(line, /^readonly /, `every evidence field must be readonly, got: ${line}`);
  }
});

test('R13.1 E-12 the evidence contract exposes nothing forgeable or private', async () => {
  /*
   * R13.1 must not widen the attack surface while adding the contract: no mint
   * capability, no attestation factory, no approval token.
   */
  const barrel = await import('./application/pharos-0x53/index.js');
  const surface = barrel as unknown as Record<string, unknown>;

  for (const forbidden of [
    'MINT_TOKEN',
    'createAttestation',
    'GENUINE_ATTESTATIONS',
    'buildEvidence',
  ]) {
    assert.equal(forbidden in surface, false, `${forbidden} must not be exported`);
  }

  /* And no export may look like an approval token or a trust assertion. */
  for (const name of Object.keys(surface)) {
    assert.equal(
      /approvalToken|trustedSender|assertSender|forceApprove/i.test(name),
      false,
      `${name} looks like a forgeable trust primitive`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * E-13 — every reachable outcome is accounted for
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-13 evidence presence matches the outcome taxonomy exactly', async () => {
  /*
   * A single table asserting, for every outcome reachable without a transport,
   * whether evidence is present. This is the machine-checkable form of "never
   * expose a sender as verified when verification did not succeed".
   */
  const cases: ReadonlyArray<{
    readonly label: string;
    readonly run: () => Promise<SubmissionResult>;
    readonly outcome: SubmissionResult['outcome'];
    readonly hasEvidence: boolean;
  }> = [
    {
      label: 'approval',
      run: () => submitVerifiedEnvelope(input()),
      outcome: 'SUBMISSION_DISABLED',
      hasEvidence: true,
    },
    {
      label: 'denial',
      run: () => submitVerifiedEnvelope(input({ policy: POLICY_DENY })),
      outcome: 'POLICY_DENIED',
      hasEvidence: true,
    },
    {
      label: 'indeterminate',
      run: () =>
        submitVerifiedEnvelope(
          input({ envelope: SPEC_ENVELOPE, policy: POLICY_INDETERMINATE, chainId: SPEC_CHAIN_ID }),
        ),
      outcome: 'POLICY_INDETERMINATE',
      hasEvidence: true,
    },
    {
      label: 'chain mismatch',
      run: () =>
        submitVerifiedEnvelope(input({ envelope: SPEC_ENVELOPE, chainId: ATLANTIC_CHAIN })),
      outcome: 'CHAIN_MISMATCH',
      hasEvidence: false,
    },
    {
      label: 'malformed',
      run: () => submitVerifiedEnvelope(input({ envelope: '0xzz' })),
      outcome: 'ENVELOPE_INVALID',
      hasEvidence: false,
    },
    {
      label: 'unsupported type',
      run: () =>
        submitVerifiedEnvelope(input({ envelope: '0x02f8720182031184773594008504a817c80082520894' })),
      outcome: 'ENVELOPE_INDETERMINATE',
      hasEvidence: false,
    },
    {
      label: 'invalid input',
      run: () => submitVerifiedEnvelope({ envelope: 'nope' } as unknown as Input),
      outcome: 'INVALID_INPUT',
      hasEvidence: false,
    },
  ];

  for (const testCase of cases) {
    const result = await testCase.run();
    assert.equal(result.outcome, testCase.outcome, `${testCase.label}: wrong outcome`);
    assert.equal(
      'evidence' in result,
      testCase.hasEvidence,
      `${testCase.label}: evidence presence must be ${testCase.hasEvidence}`,
    );
    assert.equal(result.submitted, false, `${testCase.label}: submitted must be false`);
    assert.equal(
      result.transportInvocationCount,
      0,
      `${testCase.label}: no transport may be invoked`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * E-14 — evidence does not imply submission or execution
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.1 E-14 carrying evidence never implies submission, execution or on-chain effect', async () => {
  /*
   * The evaluation/approval/submission/execution distinction must survive R13.1.
   * The evidence type deliberately has no `submitted`/`executed` field, and the
   * result's own literal flags stay false.
   */
  const result = await submitVerifiedEnvelope(input());
  const evidence = evidenceOf(result, 'approval');

  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);

  for (const forbidden of [
    'submitted',
    'executed',
    'broadcast',
    'onChain',
    'receipt',
    'blockNumber',
    'approved',
  ]) {
    assert.equal(
      forbidden in (evidence as unknown as Record<string, unknown>),
      false,
      `evidence must not carry '${forbidden}': it would blur evaluation with submission`,
    );
  }

  /* An approval is still not a decline. */
  const { isPolicyDecline, isTransportReached } = await import(
    './application/pharos-0x53/index.js'
  );
  assert.equal(isPolicyDecline(result), false);
  assert.equal(isTransportReached(result), false);
});
