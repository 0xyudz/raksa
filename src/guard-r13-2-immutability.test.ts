/**
 * RAKSA — R13.2: evidence immutability suite
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE EXISTS TO PROVE
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.1 established that sender, transaction hash and policy verdict carried on
 * a result all come from the SAME authoritative composition. It froze the
 * OUTER evidence object with `Object.freeze(evidence)`.
 *
 * `Object.freeze` is SHALLOW. The nested `transaction` reference stayed fully
 * mutable, so a consumer of returned evidence could rewrite the very
 * transaction the evidence claimed to describe. This suite pins the R13.2 fix:
 * the immutability contract is DEEP at runtime, not just at the top level.
 *
 * ── HOW THE TESTS ARE WRITTEN ───────────────────────────────────────────
 * Every assertion is against ACTUAL RUNTIME BEHAVIOUR of real objects produced
 * by the real boundary — never against TypeScript declarations. The envelopes
 * are real, canonically-encoded, cryptographically valid 0x53 transactions
 * verified through `submitVerifiedEnvelope`. No mocks, no stubs, no
 * hand-constructed `SubmissionEvidence`.
 *
 * ── THE VULNERABILITY THESE TESTS CLOSE (probe-confirmed pre-fix) ───────
 *   evidence.transaction.chainId = 999n              -> SUCCEEDED
 *   evidence.transaction.data = '0xdeadbeef'         -> SUCCEEDED
 *   evidence.transaction.accessList.push({...})      -> SUCCEEDED
 * while `Object.isFrozen(evidence) === true` the whole time.
 *
 * ── REGISTRATION ────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit dist
 * paths, so this file is side-loaded from `src/index.test.ts` — the mechanism
 * established in R7.8 for exactly this situation.
 *
 * ── SCOPE ───────────────────────────────────────────────────────────────
 * No signing, no wallet, no RPC, no transport, no network. Local evaluation
 * only; every envelope below is a static hex literal.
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
 * Fixtures — reused verbatim from R12.3h/R13.1. NOT regenerated.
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

/** A genuinely valid 0x53 envelope on a DIFFERENT chain (1337). */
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

/**
 * A valid 0x53 envelope carrying a NON-EMPTY access list.
 *
 * WHY THIS EXISTS: no fixture in the repository has a populated `access_list`,
 * so the nested-array coverage R13.2 requires (`accessList` -> entry objects ->
 * `storageKeys` arrays) could not otherwise be exercised end to end.
 *
 * It is built with the project's own frozen encoder from a transaction struct
 * with two storage keys, so it is a canonically encoded 0x53 envelope by
 * construction. The signature is the same (r, s, yParity) triple as the
 * Atlantic fixture; because `verifySenderFromEnvelope` performs ECDSA recovery
 * without comparing against an expected address, a well-formed signature over
 * the digest verifies and the recovered sender is whatever that key pair
 * yields. It is NOT an Atlantic-eligible transaction and nothing is submitted.
 */
const ACCESS_LIST_ENVELOPE =
  '0x53f8e0830a823101018477359400830186a0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380' +
  '84a444f5e9f85bf859941563915e194d8cfba1943570603f7606a3115508f842a00000000000000000' +
  '000000000000000000000000000000000000000000000001a000000000000000000000000000000000' +
  '0000000000000000000000000000000294fa219f1493d5ee63cebc266327e40f0a299d431b8080a07f' +
  '779dace7d6c76605a0e5672a661eb342be784d2b6f4497a5ebf02cae19a0b4a04b68fe7d0040200510' +
  '94d9b8b4726dab584c2f5d72ca0411cefa51a4f8d3e53a';

const ATTACKER = '0x000000000000000000000000000000000000dEaD';

/* ── Policies ──────────────────────────────────────────────────────────── */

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

/** Decidable for any envelope, so the access-list fixture reaches approval. */
const POLICY_GAS_CEILING: PolicySet = {
  id: 'p-gas',
  name: 'generous gas ceiling',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-gas',
      type: 'GAS_LIMIT',
      description: 'gas ceiling',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'gas too high',
      maxGasLimit: 1_000_000n,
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

function evidenceOf(result: SubmissionResult, label: string): SubmissionEvidence {
  const evidence = (result as { readonly evidence?: SubmissionEvidence }).evidence;
  assert.ok(
    evidence !== undefined,
    `${label}: the SDK must attach evidence for outcome ${result.outcome}`,
  );
  return evidence;
}

/** Retrieve the evidence for the standard approved Atlantic fixture. */
async function approvedEvidence(): Promise<SubmissionEvidence> {
  const result = await submitVerifiedEnvelope(input());
  assert.equal(result.outcome, 'SUBMISSION_DISABLED');
  return evidenceOf(result, 'approval');
}

/**
 * Assert that a mutation attempt is refused.
 *
 * Accepts either a thrown `TypeError` (strict-mode assignment to a frozen
 * property) or a silently-ignored write, but then proves the value did not
 * change. This matters because the guarantee under test is "the evidence
 * cannot be altered", not "the engine throws in a particular way" — a future
 * module-mode change must not be able to make these tests pass vacuously.
 */
function assertImmutable(
  label: string,
  attempt: () => void,
  read: () => unknown,
  expected: unknown,
): void {
  try {
    attempt();
  } catch (error) {
    assert.ok(
      error instanceof TypeError,
      `${label}: expected TypeError, received ${String(error)}`,
    );
  }
  assert.deepEqual(read(), expected, `${label}: the value must be unchanged after the attempt`);
}

/* ════════════════════════════════════════════════════════════════════════
 * I-1..I-4 — the OUTER evidence object (R13.1 invariant, kept)
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-1 the outer evidence object is frozen at runtime', async () => {
  const evidence = await approvedEvidence();
  assert.equal(Object.isFrozen(evidence), true, 'the evidence object must be frozen');
  assert.equal(Object.isExtensible(evidence), false, 'the evidence must not be extensible');
});

test('R13.2 I-2 top-level sender, hash, digest and chain cannot be overwritten', async () => {
  const evidence = await approvedEvidence();
  const original = {
    sender: evidence.sender,
    transactionHash: evidence.transactionHash,
    senderDigest: evidence.senderDigest,
    chainId: evidence.chainId,
    verification: evidence.verification,
  };

  assertImmutable(
    'sender',
    () => { (evidence as { sender: string }).sender = ATTACKER; },
    () => evidence.sender,
    original.sender,
  );
  assertImmutable(
    'transactionHash',
    () => { (evidence as { transactionHash: string }).transactionHash = ATTACKER; },
    () => evidence.transactionHash,
    original.transactionHash,
  );
  assertImmutable(
    'senderDigest',
    () => { (evidence as { senderDigest: string }).senderDigest = ATTACKER; },
    () => evidence.senderDigest,
    original.senderDigest,
  );
  assertImmutable(
    'chainId',
    () => { (evidence as { chainId: bigint }).chainId = 1n; },
    () => evidence.chainId,
    original.chainId,
  );
  assertImmutable(
    'verification',
    () => { (evidence as { verification: string }).verification = 'UNVERIFIED'; },
    () => evidence.verification,
    original.verification,
  );
});

test('R13.2 I-3 protected top-level properties cannot be deleted or redefined', async () => {
  const evidence = await approvedEvidence();

  /* `delete` on a frozen property is a TypeError in strict mode (ESM). */
  assert.throws(
    () => { delete (evidence as unknown as Record<string, unknown>).sender; },
    TypeError,
    'deleting a protected property must throw',
  );
  assert.equal(evidence.sender, ATLANTIC_SENDER, 'the sender must survive the delete attempt');

  assert.throws(
    () => {
      Object.defineProperty(evidence, 'transactionHash', {
        value: ATTACKER,
        configurable: true,
      });
    },
    TypeError,
    'redefining a protected property must throw',
  );
  assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);

  /* Adding a brand-new member must also be refused. */
  assert.throws(
    () => {
      Object.defineProperty(evidence, 'injected', { value: 'x', configurable: true });
    },
    TypeError,
    'adding a member to frozen evidence must throw',
  );
  assert.equal(
    'injected' in (evidence as unknown as Record<string, unknown>),
    false,
    'no new member may be added',
  );
});

test('R13.2 I-4 evidence.transaction cannot be replaced wholesale', async () => {
  const evidence = await approvedEvidence();
  const originalTransaction = evidence.transaction;

  assertImmutable(
    'replace transaction',
    () => { (evidence as { transaction: unknown }).transaction = { chainId: 1n }; },
    () => evidence.transaction,
    originalTransaction,
  );
  assert.equal(evidence.transaction.chainId, ATLANTIC_CHAIN);
});

/* ════════════════════════════════════════════════════════════════════════
 * I-5..I-10 — the NESTED transaction (the R13.2 fix)
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-5 the nested transaction object and its sub-objects are frozen', async () => {
  /*
   * THE REGRESSION TEST FOR THE R13.2 FINDING.
   *
   * Before R13.2 every one of these reported `false` while the outer evidence
   * object reported `true` — the exact shallow-freeze gap.
   */
  const evidence = await approvedEvidence();
  const transaction = evidence.transaction;

  assert.equal(Object.isFrozen(transaction), true, 'evidence.transaction must be frozen');
  assert.equal(Object.isFrozen(transaction.senderSignature), true, 'senderSignature must be frozen');
  assert.equal(Object.isFrozen(transaction.accessList), true, 'accessList must be frozen');
  assert.equal(Object.isExtensible(transaction), false, 'the transaction must not be extensible');
});

test('R13.2 I-6 nested transaction fields cannot be mutated through the evidence', async () => {
  const evidence = await approvedEvidence();
  const transaction = evidence.transaction;
  const original = {
    chainId: transaction.chainId,
    nonce: transaction.nonce,
    gasLimit: transaction.gasLimit,
    to: transaction.to,
    value: transaction.value,
    data: transaction.data,
    payer: transaction.payer,
    payerData: transaction.payerData,
  };

  assertImmutable(
    'nested chainId',
    () => { (transaction as { chainId: bigint }).chainId = 999n; },
    () => transaction.chainId,
    original.chainId,
  );
  assertImmutable(
    'nested nonce',
    () => { (transaction as { nonce: bigint }).nonce = 424242n; },
    () => transaction.nonce,
    original.nonce,
  );
  assertImmutable(
    'nested gasLimit',
    () => { (transaction as { gasLimit: bigint }).gasLimit = 1n; },
    () => transaction.gasLimit,
    original.gasLimit,
  );
  assertImmutable(
    'nested to',
    () => { (transaction as { to: string | null }).to = ATTACKER; },
    () => transaction.to,
    original.to,
  );
  assertImmutable(
    'nested value',
    () => { (transaction as { value: bigint }).value = 1_000_000n; },
    () => transaction.value,
    original.value,
  );
  assertImmutable(
    'nested payer',
    () => { (transaction as { payer: string }).payer = ATTACKER; },
    () => transaction.payer,
    original.payer,
  );
});

test('R13.2 I-7 transaction.data cannot be modified through the returned evidence', async () => {
  /*
   * `data` is the calldata the transaction would execute. It is a viem `Hex`
   * STRING — not a Uint8Array — so the only mutation path is property
   * assignment, which the freeze must block. There is no byte-buffer alias to
   * exploit because the decoder returns hex strings, never raw views.
   */
  const evidence = await approvedEvidence();
  const transaction = evidence.transaction;
  const originalData = transaction.data;

  assert.equal(typeof originalData, 'string', 'calldata must be a hex string, not a byte view');

  assertImmutable(
    'data',
    () => { (transaction as { data: string }).data = '0xdeadbeef'; },
    () => transaction.data,
    originalData,
  );
  assertImmutable(
    'payerData',
    () => { (transaction as { payerData: string }).payerData = '0xdeadbeef'; },
    () => transaction.payerData,
    evidence.transaction.payerData,
  );

  /* No byte-view member may exist that would allow in-place byte writes. */
  for (const forbidden of ['dataBytes', 'bytes', 'buffer', 'rawBytes']) {
    assert.equal(
      forbidden in (transaction as unknown as Record<string, unknown>),
      false,
      `the transaction must not expose a mutable '${forbidden}' view`,
    );
  }
});

test('R13.2 I-8 the sender signature cannot be mutated through the evidence', async () => {
  const evidence = await approvedEvidence();
  const signature = evidence.transaction.senderSignature;
  const original = { yParity: signature.yParity, r: signature.r, s: signature.s };

  assertImmutable(
    'signature.yParity',
    () => { (signature as { yParity: number }).yParity = 1; },
    () => signature.yParity,
    original.yParity,
  );
  assertImmutable(
    'signature.r',
    () => { (signature as { r: string }).r = ATTACKER; },
    () => signature.r,
    original.r,
  );
  assertImmutable(
    'signature.s',
    () => { (signature as { s: string }).s = ATTACKER; },
    () => signature.s,
    original.s,
  );
});

test('R13.2 I-9 a populated accessList and its storage keys are immutable end to end', async () => {
  /*
   * Uses a REAL verified envelope with a non-empty access list, so the nested
   * array/object coverage is exercised through the actual decode -> verify ->
   * evidence path rather than on a hand-built object.
   */
  const result = await submitVerifiedEnvelope(
    input({ envelope: ACCESS_LIST_ENVELOPE, policy: POLICY_GAS_CEILING }),
  );
  assert.equal(result.outcome, 'SUBMISSION_DISABLED', `expected approval, got ${result.reason}`);
  const evidence = evidenceOf(result, 'access list approval');
  const accessList = evidence.transaction.accessList;

  assert.equal(accessList.length, 1, 'the fixture must carry exactly one access-list entry');
  const entry = accessList[0]!;
  assert.equal(entry.storageKeys.length, 2, 'the entry must carry two storage keys');

  assert.equal(Object.isFrozen(accessList), true, 'accessList must be frozen');
  assert.equal(Object.isFrozen(entry), true, 'the access-list entry must be frozen');
  assert.equal(Object.isFrozen(entry.storageKeys), true, 'storageKeys must be frozen');

  const originalAddress = entry.address;
  const originalKeys = [...entry.storageKeys];

  /* No push / pop / splice / index-write on the list. */
  assert.throws(
    () => { (accessList as unknown as unknown[]).push({ address: ATTACKER, storageKeys: [] }); },
    TypeError,
    'pushing onto a frozen accessList must throw',
  );
  assert.equal(accessList.length, 1, 'the access list must not grow');

  assertImmutable(
    'accessList[0].address',
    () => { (entry as { address: string }).address = ATTACKER; },
    () => entry.address,
    originalAddress,
  );

  /* And the storage-key array itself, including element writes. */
  assert.throws(
    () => { (entry.storageKeys as unknown as string[]).push('0x' + '00'.repeat(32)); },
    TypeError,
    'pushing a storage key must throw',
  );
  assertImmutable(
    'storageKeys[0]',
    () => { (entry.storageKeys as unknown as string[])[0] = '0xdead'; },
    () => entry.storageKeys[0],
    originalKeys[0],
  );
  assert.deepEqual([...entry.storageKeys], originalKeys, 'storage keys must be unchanged');
});

test('R13.2 I-10 nested structures cannot be deleted or redefined', async () => {
  const evidence = await approvedEvidence();
  const transaction = evidence.transaction;

  assert.throws(
    () => { delete (transaction as unknown as Record<string, unknown>).data; },
    TypeError,
    'deleting nested calldata must throw',
  );
  assert.equal(transaction.data.length > 2, true, 'calldata must survive the delete attempt');

  assert.throws(
    () => {
      Object.defineProperty(transaction, 'chainId', { value: 1n, configurable: true });
    },
    TypeError,
    'redefining a nested field must throw',
  );
  assert.equal(transaction.chainId, ATLANTIC_CHAIN);

  assert.throws(
    () => { delete (transaction.senderSignature as unknown as Record<string, unknown>).r; },
    TypeError,
    'deleting a signature component must throw',
  );
  assert.equal(transaction.senderSignature.r.length, 66);
});

/* ════════════════════════════════════════════════════════════════════════
 * I-11..I-13 — source mutation and retrieved-representation mutation
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-11 mutating the source envelope string or policy after the call cannot alter the evidence', async () => {
  /*
   * The caller owns the input object and the policy configuration. Neither may
   * be a live channel into already-returned evidence.
   *
   * Strings are immutable in JavaScript, so the envelope is covered by
   * construction; the interesting half is the POLICY, whose rule objects are
   * caller-owned and mutable. The evidence must carry the verdict the engine
   * produced, not a view onto the caller's policy.
   */
  const policy: PolicySet = {
    id: 'p-mutable',
    name: 'caller-owned policy',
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

  const result = await submitVerifiedEnvelope({
    envelope: ATLANTIC_ENVELOPE,
    policy,
    chainId: ATLANTIC_CHAIN,
  });
  assert.equal(result.outcome, 'SUBMISSION_DISABLED');
  const evidence = evidenceOf(result, 'mutable policy');

  const verdictBefore = {
    passed: evidence.policy!.passed,
    conclusive: evidence.policy!.conclusive,
    explanation: evidence.policy!.explanation,
    ruleIds: evidence.policy!.ruleResults.map((rule) => rule.ruleId),
  };

  /* Mutate the caller's policy object AFTER the evaluation returned. */
  (policy.rules[0] as { allowedSenders: string[] }).allowedSenders = [ATTACKER];
  (policy as { evaluationMode: string }).evaluationMode = 'ANY';

  assert.equal(evidence.policy!.passed, verdictBefore.passed, 'the verdict must not follow the caller policy');
  assert.equal(evidence.policy!.conclusive, verdictBefore.conclusive);
  assert.equal(evidence.policy!.explanation, verdictBefore.explanation);
  assert.deepEqual(
    evidence.policy!.ruleResults.map((rule) => rule.ruleId),
    verdictBefore.ruleIds,
    'the carried rule results must not be re-derived from the mutated policy',
  );
});

test('R13.2 I-12 mutating a retrieved representation cannot alter the authoritative transaction', async () => {
  /*
   * A consumer that copies the transaction into its own structure and mutates
   * the COPY must not affect the authoritative object, and a later retrieval
   * must still observe the original values.
   *
   * Note the second half: because the authoritative transaction is frozen, the
   * only representable copy is a genuine new object (`{ ...tx }`), so there is
   * no way to alias it.
   */
  const evidence = await approvedEvidence();
  const before = {
    chainId: evidence.transaction.chainId,
    data: evidence.transaction.data,
    sender: evidence.sender,
  };

  /* A consumer's own mutable copy. */
  const copy = { ...evidence.transaction } as Record<string, unknown>;
  copy.chainId = 1n;
  copy.data = '0xdeadbeef';
  assert.equal(copy.chainId, 1n, 'the copy is mutable, as expected');

  /* The authoritative object is untouched. */
  assert.equal(evidence.transaction.chainId, before.chainId);
  assert.equal(evidence.transaction.data, before.data);

  /* A fresh evaluation observes the same authoritative values. */
  const second = await approvedEvidence();
  assert.equal(second.transaction.chainId, before.chainId);
  assert.equal(second.transaction.data, before.data);
  assert.equal(second.sender, before.sender);
});

test('R13.2 I-13 a rejected mutation attempt does not corrupt later evaluations', async () => {
  /*
   * Attempt every attack, ignore the failures, then confirm a NEW evaluation is
   * completely unaffected. This catches a freeze implementation that mutates
   * shared module state rather than the per-evaluation object.
   */
  const evidence = await approvedEvidence();
  const transaction = evidence.transaction;

  const attempts: Array<() => void> = [
    () => { (transaction as { chainId: bigint }).chainId = 1n; },
    () => { (transaction as { data: string }).data = '0xdeadbeef'; },
    () => { (transaction.accessList as unknown as unknown[]).push({ address: ATTACKER, storageKeys: [] }); },
    () => { (transaction.senderSignature as { r: string }).r = ATTACKER; },
    () => { (evidence.policy as { passed: boolean }).passed = false; },
  ];
  for (const attempt of attempts) {
    try { attempt(); } catch { /* expected */ }
  }

  const fresh = await approvedEvidence();
  assert.equal(fresh.transaction.chainId, ATLANTIC_CHAIN);
  assert.equal(fresh.transaction.data, evidence.transaction.data);
  assert.equal(fresh.transaction.accessList.length, 0);
  assert.equal(fresh.transaction.senderSignature.r.length, 66);
  assert.equal(fresh.policy?.passed, true, 'a later evaluation must still approve');

  /* The already-returned evidence also still describes the verified transaction. */
  assert.equal(evidence.transaction.chainId, ATLANTIC_CHAIN);
  assert.equal(evidence.transaction.accessList.length, 0);
});

/* ════════════════════════════════════════════════════════════════════════
 * I-14..I-17 — policy evidence protection
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-14 the policy verdict and its arrays are frozen', async () => {
  const evidence = await approvedEvidence();
  const policy = evidence.policy;
  assert.ok(policy !== undefined, 'the approval path must carry the verdict');

  assert.equal(Object.isFrozen(policy), true, 'the verdict must be frozen');
  for (const key of [
    'ruleResults',
    'blockingViolations',
    'advisoryViolations',
    'indeterminate',
    'mandatoryIndeterminate',
  ] as const) {
    assert.equal(Object.isFrozen(policy[key]), true, `policy.${key} must be frozen`);
  }
  assert.equal(Object.isFrozen(policy.ruleResults[0]), true, 'each rule result must be frozen');
});

test('R13.2 I-15 the policy verdict cannot be rewritten, deleted or redefined', async () => {
  const evidence = await approvedEvidence();
  const policy = evidence.policy!;

  assertImmutable(
    'policy.passed',
    () => { (policy as { passed: boolean }).passed = false; },
    () => policy.passed,
    true,
  );
  assertImmutable(
    'policy.conclusive',
    () => { (policy as { conclusive: boolean }).conclusive = false; },
    () => policy.conclusive,
    true,
  );
  assertImmutable(
    'policy.explanation',
    () => { (policy as { explanation: string }).explanation = 'rewritten'; },
    () => policy.explanation,
    evidence.policy!.explanation,
  );

  assert.throws(
    () => { delete (policy as unknown as Record<string, unknown>).passed; },
    TypeError,
    'deleting the verdict must throw',
  );
  assert.throws(
    () => { Object.defineProperty(policy, 'passed', { value: false }); },
    TypeError,
    'redefining the verdict must throw',
  );
  assert.equal(policy.passed, true);
});

test('R13.2 I-16 blocking violations and rule results cannot be modified', async () => {
  /*
   * Uses the DENIAL path, which is the one that actually populates
   * `blockingViolations`, so the assertion is not vacuous.
   */
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }));
  assert.equal(result.outcome, 'POLICY_DENIED');
  const evidence = evidenceOf(result, 'denial');
  const policy = evidence.policy!;

  assert.equal(policy.passed, false, 'a denial must stay a denial');
  assert.equal(policy.blockingViolations.length > 0, true, 'the denial must record a blocking violation');

  const blocking = policy.blockingViolations;
  const originalRuleId = blocking[0]!.ruleId;
  const originalStatus = blocking[0]!.status;

  assert.throws(
    () => { (blocking as unknown as unknown[]).push({ ruleId: 'injected' }); },
    TypeError,
    'pushing a violation must throw',
  );
  assert.equal(blocking.length, 1, 'the blocking violation list must not grow');

  assertImmutable(
    'blockingViolations[0].status',
    () => { (blocking[0] as { status: string }).status = 'PASS'; },
    () => blocking[0]!.status,
    originalStatus,
  );
  assertImmutable(
    'blockingViolations[0].passed',
    () => { (blocking[0] as { passed: boolean }).passed = true; },
    () => blocking[0]!.passed,
    false,
  );
  assertImmutable(
    'blockingViolations[0].ruleId',
    () => { (blocking[0] as { ruleId: string }).ruleId = 'rewritten'; },
    () => blocking[0]!.ruleId,
    originalRuleId,
  );

  /* The rule results array is likewise closed. */
  assert.throws(
    () => { (policy.ruleResults as unknown as unknown[]).splice(0, 1); },
    TypeError,
    'splicing ruleResults must throw',
  );
  assert.equal(policy.ruleResults.length, 1);
});

test('R13.2 I-17 policy evidence stays consistent with the composed result', async () => {
  /*
   * `evidence.policy` and the top-level `policy` field are the SAME frozen
   * object on the denial path (R13.1 invariant). Freezing must not have split
   * them into two divergent copies.
   */
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }));
  assert.equal(result.outcome, 'POLICY_DENIED');
  const evidence = evidenceOf(result, 'denial');

  if (result.outcome === 'POLICY_DENIED') {
    assert.equal(
      evidence.policy,
      result.policy,
      'evidence.policy and result.policy must remain the same object',
    );
    assert.equal(Object.isFrozen(result.policy), true, 'the top-level verdict must be frozen too');
    assert.deepEqual(
      evidence.policy,
      result.policy,
      'the two views must be deep-equal as well as identical',
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * I-18..I-20 — binding and composition (R13.1 invariants, re-asserted)
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-18 evidence sender, hash, chain and content come from the same composition', async () => {
  /*
   * Freezing must not have decoupled the evidence from the composition. Compare
   * against an INDEPENDENT evaluation of the same pinned composition: if the
   * frozen evidence had been built from a copy or a re-derivation, these would
   * disagree.
   */
  const { evaluatePolicyForEnvelopePinned } = await import(
    './application/pharos-0x53/policy-evaluation.js'
  );

  const evidence = await approvedEvidence();
  const independent = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, POLICY_APPROVE);
  assert.equal(independent.outcome, 'POLICY_EVALUATED');
  if (independent.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(evidence.sender, independent.verification.sender);
  assert.equal(evidence.transactionHash, independent.verification.transactionHash);
  assert.equal(evidence.senderDigest, independent.verification.senderDigest);
  assert.equal(evidence.chainId, independent.verification.transaction.chainId);

  /* The full transaction content must match, field for field. */
  assert.deepEqual(
    evidence.transaction,
    independent.verification.transaction,
    'the carried transaction must be the composition transaction, not a reconstruction',
  );
  assert.deepEqual(evidence.policy, independent.policy);
});

test('R13.2 I-19 concurrent evaluations with different envelopes never cross-bind frozen evidence', async () => {
  const jobs: Array<Promise<{ readonly label: string; readonly result: SubmissionResult }>> = [];
  for (let index = 0; index < 6; index += 1) {
    jobs.push(
      submitVerifiedEnvelope(input()).then((result) => ({ label: 'atlantic', result })),
    );
    jobs.push(
      submitVerifiedEnvelope(
        input({ envelope: SPEC_ENVELOPE, policy: POLICY_APPROVE, chainId: SPEC_CHAIN_ID }),
      ).then((result) => ({ label: 'spec', result })),
    );
    jobs.push(
      submitVerifiedEnvelope(
        input({ envelope: ACCESS_LIST_ENVELOPE, policy: POLICY_GAS_CEILING }),
      ).then((result) => ({ label: 'access-list', result })),
    );
  }

  const settled = await Promise.all(jobs);
  for (const { label, result } of settled) {
    const evidence = evidenceOf(result, label);
    assert.equal(Object.isFrozen(evidence.transaction), true, `${label}: transaction must be frozen`);
    if (label === 'atlantic') {
      assert.equal(evidence.sender, ATLANTIC_SENDER);
      assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);
      assert.equal(evidence.chainId, ATLANTIC_CHAIN);
      assert.equal(evidence.transaction.accessList.length, 0);
    } else if (label === 'spec') {
      assert.equal(evidence.sender, SPEC_SENDER);
      assert.equal(evidence.transactionHash, SPEC_TX_HASH);
      assert.equal(evidence.chainId, SPEC_CHAIN_ID);
      assert.equal(evidence.transaction.to, null, 'the spec fixture is a contract creation');
    } else {
      assert.equal(evidence.transaction.accessList.length, 1, 'the access-list fixture must keep its entry');
      assert.equal(evidence.transaction.accessList[0]!.storageKeys.length, 2);
      assert.notEqual(evidence.transactionHash, ATLANTIC_TX_HASH);
    }
  }
});

test('R13.2 I-20 immutability adds no second verification and no independent policy evaluation', async () => {
  /*
   * Structural proof that the R13.2 change did not reintroduce the coupling
   * R13.1 removed. Freezing is a property change on the SAME objects; if the
   * implementation had needed a re-verification or a re-evaluation to obtain a
   * protectable copy, a second call site would appear here.
   */
  const source = readFileSync(
    resolve(HERE, '..', 'src/application/pharos-0x53/submission.ts'),
    'utf8',
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  assert.equal(
    [...code.matchAll(/evaluatePolicyForEnvelopePinned\s*\(/g)].length,
    1,
    'the pinned composition must still be invoked exactly once per submission',
  );
  assert.equal(
    /verifySenderFromEnvelope\s*\(/.test(code),
    false,
    'the boundary must not run a second verification to obtain evidence',
  );
  assert.equal(
    /verifySenderFromTransaction\s*\(/.test(code),
    false,
    'the boundary must not re-verify a transaction to obtain evidence',
  );

  /* And freezing must be idempotent-safe: the same object, no clone helper. */
  assert.equal(
    /structuredClone\s*\(/.test(code),
    false,
    'evidence must not be built from a structured clone of the composition result',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * I-21..I-26 — negative outcomes stay negative
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-21 malformed envelopes produce no verified evidence at all', async () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['truncated', ATLANTIC_ENVELOPE.slice(0, ATLANTIC_ENVELOPE.length - 8)],
    ['trailing bytes', ATLANTIC_ENVELOPE + '00'],
    ['non-hex', '0xzz'],
    ['empty', '0x'],
    ['zero address calldata only', '0x53c0'],
  ];

  for (const [label, envelope] of cases) {
    const result = await submitVerifiedEnvelope(input({ envelope }));
    assert.equal('evidence' in result, false, `${label}: no evidence may be produced`);
    assert.equal(result.outcome, 'ENVELOPE_INVALID', `${label}: must be a definite negative`);
    assert.equal(result.submitted, false, `${label}: must not submit`);
  }
});

test('R13.2 I-22 chain mismatch produces no verified evidence for that chain', async () => {
  const result = await submitVerifiedEnvelope(
    input({ envelope: SPEC_ENVELOPE, chainId: ATLANTIC_CHAIN }),
  );

  assert.equal(result.outcome, 'CHAIN_MISMATCH');
  assert.equal('evidence' in result, false, 'a mismatched chain must not expose evidence');
  assert.equal(result.submitted, false);
  if (result.outcome === 'CHAIN_MISMATCH') {
    assert.equal(result.expectedChainId, ATLANTIC_CHAIN);
    assert.equal(result.actualChainId, SPEC_CHAIN_ID);
  }
});

test('R13.2 I-23 an indeterminate verification is never promoted to verified evidence', async () => {
  const result = await submitVerifiedEnvelope(
    input({ envelope: '0x02f8720182031184773594008504a817c80082520894' }),
  );

  assert.equal(result.outcome, 'ENVELOPE_INDETERMINATE');
  assert.equal('evidence' in result, false, 'an unsupported type must not yield evidence');
  assert.equal(result.submitted, false);
});

test('R13.2 I-24 a policy denial stays a denial, with frozen evidence', async () => {
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }));
  assert.equal(result.outcome, 'POLICY_DENIED');
  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);

  const evidence = evidenceOf(result, 'denial');
  assert.equal(Object.isFrozen(evidence), true);
  assert.equal(Object.isFrozen(evidence.transaction), true);
  assert.equal(evidence.policy?.passed, false, 'the denial must not become an approval');
  assert.equal(evidence.policy?.conclusive, true, 'the denial must remain conclusive');

  /* Mutating the denial evidence must not turn it into an approval. */
  assertImmutable(
    'denial policy.passed',
    () => { (evidence.policy as { passed: boolean }).passed = true; },
    () => evidence.policy!.passed,
    false,
  );
  assertImmutable(
    'denial blockingViolations',
    () => { (evidence.policy!.blockingViolations as unknown as unknown[]).length = 0; },
    () => evidence.policy!.blockingViolations.length,
    1,
  );
});

test('R13.2 I-25 a policy evaluation error never becomes an approval', async () => {
  /*
   * A throwing getter inside a rule makes the real engine throw. The boundary
   * must report an infrastructure error - never a decline and never an
   * approval - and the evidence, if any, must still be frozen.
   */
  const hostilePolicy = {
    id: 'p-hostile',
    name: 'hostile rule',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-hostile',
        type: 'GAS_LIMIT',
        description: 'd',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'v',
        get maxGasLimit(): bigint {
          throw new Error('hostile getter');
        },
      },
    ],
  } as unknown as PolicySet;

  const result = await submitVerifiedEnvelope(input({ policy: hostilePolicy }));

  assert.equal(result.outcome, 'POLICY_EVALUATION_ERROR');
  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);
  assert.notEqual(result.outcome, 'SUBMISSION_DISABLED', 'an error is never an approval');

  const evidence = (result as { readonly evidence?: SubmissionEvidence }).evidence;
  if (evidence !== undefined) {
    assert.equal(Object.isFrozen(evidence), true);
    assert.equal(Object.isFrozen(evidence.transaction), true);
    assert.equal(
      evidence.policyVerdict,
      'UNAVAILABLE',
      'no verdict may be invented for a failed evaluation',
    );
  }
});

test('R13.2 I-26 the submission-disabled behaviour is unchanged by the freeze', async () => {
  /*
   * R13.2 must not have introduced a submission path. With no transport the
   * result stays SUBMISSION_DISABLED, nothing is submitted, and the evidence
   * is frozen. The transport counter proves no transport was invoked.
   */
  const result = await submitVerifiedEnvelope(input());

  assert.equal(result.outcome, 'SUBMISSION_DISABLED');
  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);

  const evidence = evidenceOf(result, 'approval');
  assert.equal(evidence.policyVerdict, 'CARRIED');
  assert.equal(Object.isFrozen(evidence), true);
  assert.equal(Object.isFrozen(evidence.transaction), true);

  /* And there is still no way to request submission through the input. */
  for (const forbidden of ['transport', 'submit', 'broadcast', 'send']) {
    assert.equal(
      forbidden in (result as unknown as Record<string, unknown>),
      false,
      `the result must not expose '${forbidden}'`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * I-27..I-29 — unsupported types are handled explicitly, and the supported
 * set is machine-checked against a real evidence transaction
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.2 I-27 a real evidence transaction contains only supported value types', async () => {
  /*
   * The deep-freeze walker throws on any value it cannot make immutable (typed
   * arrays, Maps, class instances, functions). That branch must be shown
   * unreachable for real evidence, not merely asserted.
   *
   * This walks an actual evidence transaction and classifies every reachable
   * node, so a future change to the decoder that introduced, say, a
   * `Uint8Array` field would fail here - and in the boundary itself - rather
   * than silently leaving a mutation path open.
   */
  const evidence = await approvedEvidence();

  const classify = (value: unknown, path: string): void => {
    if (value === null) return;
    const kind = typeof value;
    if (kind === 'string' || kind === 'number' || kind === 'boolean' || kind === 'bigint') return;
    assert.equal(kind, 'object', `${path}: unsupported value type '${kind}'`);
    const node = value as object;
    if (Array.isArray(node)) {
      node.forEach((element, index) => classify(element, `${path}[${index}]`));
      return;
    }
    const prototype = Object.getPrototypeOf(node);
    assert.equal(
      prototype === Object.prototype || prototype === null,
      true,
      `${path}: unsupported object type ${Object.prototype.toString.call(node)}`,
    );
    for (const key of Object.keys(node as Record<string, unknown>)) {
      classify((node as Record<string, unknown>)[key], `${path}.${key}`);
    }
  };

  classify(evidence.transaction, 'transaction');
  classify(evidence.policy, 'policy');

  /* Every node reached is frozen - the walker's post-condition. */
  const assertAllFrozen = (value: unknown, path: string): void => {
    if (value === null || typeof value !== 'object') return;
    assert.equal(Object.isFrozen(value), true, `${path}: must be frozen`);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      assertAllFrozen((value as Record<string, unknown>)[key], `${path}.${key}`);
    }
  };
  assertAllFrozen(evidence.transaction, 'transaction');
  assertAllFrozen(evidence.policy, 'policy');
});

test('R13.2 I-28 byte data is a hex string with no mutable view anywhere in the evidence', async () => {
  /*
   * The R13.2 requirement "mutable byte data must not expose a path that can
   * alter the evidence" is satisfied structurally: the decoder emits hex
   * strings, never `Uint8Array`/`Buffer`. This asserts that property directly
   * on real evidence rather than trusting the type declaration.
   */
  const evidence = await approvedEvidence();

  const byteFields: ReadonlyArray<readonly [string, unknown]> = [
    ['transaction.data', evidence.transaction.data],
    ['transaction.payerData', evidence.transaction.payerData],
    ['transaction.senderSignature.r', evidence.transaction.senderSignature.r],
    ['transaction.senderSignature.s', evidence.transaction.senderSignature.s],
    ['senderDigest', evidence.senderDigest],
    ['transactionHash', evidence.transactionHash],
  ];

  for (const [label, value] of byteFields) {
    assert.equal(typeof value, 'string', `${label} must be a hex string`);
    assert.match(value as string, /^0x[0-9a-fA-F]*$/, `${label} must be valid hex`);
    assert.equal(
      ArrayBuffer.isView(value),
      false,
      `${label} must not be a typed-array/DataView view`,
    );
  }

  /* Sanity: the runtime primitive really does refuse to freeze a typed array. */
  assert.throws(
    () => { Object.freeze(new Uint8Array([1, 2, 3])); },
    TypeError,
    'freezing a non-empty typed array throws - which is why the walker rejects them explicitly',
  );
});

test('R13.2 I-29 the immutability walker is not exported and adds no forgeable surface', async () => {
  /*
   * The protection must not become a capability. No freeze helper, no seal
   * function, no error class is published by the barrel.
   */
  const barrel = await import('./application/pharos-0x53/index.js');
  const surface = barrel as unknown as Record<string, unknown>;

  for (const forbidden of [
    'deepFreezeEvidence',
    'freezeEvidenceValue',
    'freezeEvidenceNode',
    'sealEvidencePayloads',
    'EvidenceImmutabilityError',
    'buildEvidence',
  ]) {
    assert.equal(forbidden in surface, false, `${forbidden} must not be exported`);
  }
});
