/**
 * RAKSA — R13.3: VerifiedSender immutability suite
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE EXISTS TO PROVE
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.2 made `SubmissionEvidence` deeply immutable at runtime, but explicitly
 * left the PRIMITIVE boundary alone. The result was an inconsistency that a
 * probe confirmed:
 *
 *     const r = await verifySenderFromEnvelope(ATLANTIC_ENVELOPE);
 *     Object.isFrozen(r)                  -> false
 *     r.transaction.chainId = 999n        -> SUCCEEDED
 *     r.sender = '0x...dEaD'              -> SUCCEEDED
 *
 * A caller could therefore take a genuinely VERIFIED result, rewrite the
 * transaction and the recovered address inside it, and pass the object on as
 * "verified". The evidence path was sealed; the surface that PRODUCES the
 * verified identity was not.
 *
 * R13.3 closes that. This suite pins, against actual runtime behaviour:
 *
 *   A. `verifySenderFromEnvelope`  — frozen result, frozen transaction subtree,
 *                                    frozen access list, immutable `data`,
 *                                    independence from the input, and refusal
 *                                    of field replacement.
 *   B. `verifySenderFromTransaction` — the same guarantees through the struct
 *                                    entry point, including independence from
 *                                    the CALLER'S mutable input struct.
 *   C. Cross-path consistency      — equivalent values, one construction site,
 *                                    one seal, no duplicate cryptography.
 *   D. Negative outcomes           — invalid stays invalid, indeterminate is
 *                                    never promoted, and an immutability
 *                                    failure is never a successful verification.
 *   E. R13.2 regression            — `SubmissionEvidence` stays deeply frozen,
 *                                    binding is unchanged, no second
 *                                    verification enters evidence construction.
 *
 * ── HOW THE TESTS ARE WRITTEN ───────────────────────────────────────────
 * Every immutability assertion is made against REAL objects produced by the
 * REAL boundary. The fixtures are canonically encoded, cryptographically valid
 * 0x53 envelopes; nothing is mocked, stubbed or hand-constructed.
 *
 * Mutation attempts go through `assertImmutable`, which accepts either a thrown
 * `TypeError` (strict-mode write to a frozen property) or a silently ignored
 * write, but then proves the value did not change. The guarantee under test is
 * "the value cannot be altered", not "the engine throws a particular way" — so
 * a future module-mode change cannot make these tests pass vacuously.
 *
 * ── SCOPE ───────────────────────────────────────────────────────────────
 * No signing, no wallet, no RPC, no transport, no network, no submission.
 * Every envelope below is a static hex literal, or is built locally by the
 * project's own frozen encoder from a static struct. Local evaluation only.
 *
 * ── REGISTRATION ────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit dist
 * paths, so this file is side-loaded from `src/index.test.ts` — the mechanism
 * established in R7.8 and reused by R13.1/R13.2 for exactly this situation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PolicySet } from './types.js';
import {
  ATLANTIC_CHAIN_ID,
  computeTransactionHash,
  decodeNativeSponsoredTransaction,
  encodeNativeSponsoredTransactionHex,
  submitVerifiedEnvelope,
  verifySenderFromEnvelope,
  verifySenderFromTransaction,
} from './application/pharos-0x53/index.js';
import type {
  SenderVerificationResult,
  SubmissionEvidence,
  SubmissionResult,
  VerifiedSender,
} from './application/pharos-0x53/index.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — the same static vectors used by R12.3h / R13.1 / R13.2.
 * NOT regenerated, NOT re-signed.
 * ════════════════════════════════════════════════════════════════════════ */

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = resolve(HERE, '..', 'src');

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
 * A valid 0x53 envelope carrying a NON-EMPTY access list (1 entry, 2 storage
 * keys). Reused verbatim from R13.2, where it was synthesised with the project's
 * own frozen encoder because no repository fixture has a populated `access_list`.
 *
 * It is a canonically encoded 0x53 envelope by construction, and its signature
 * is a well-formed (r, s, yParity) triple, so ECDSA recovery succeeds and yields
 * a stable address. It is NOT Atlantic-eligible and nothing is submitted.
 */
const ACCESS_LIST_ENVELOPE =
  '0x53f8e0830a823101018477359400830186a0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380' +
  '84a444f5e9f85bf859941563915e194d8cfba1943570603f7606a3115508f842a00000000000000000' +
  '000000000000000000000000000000000000000000000001a000000000000000000000000000000000' +
  '0000000000000000000000000000000294fa219f1493d5ee63cebc266327e40f0a299d431b8080a07f' +
  '779dace7d6c76605a0e5672a661eb342be784d2b6f4497a5ebf02cae19a0b4a04b68fe7d0040200510' +
  '94d9b8b4726dab584c2f5d72ca0411cefa51a4f8d3e53a';
const ACCESS_LIST_SENDER = '0xac6c9d2b7b203dc60b9cdef8b03fce0df8da6e20';
const ACCESS_LIST_TX_HASH =
  '0x633ded68322df8703ece0068bce0b212217c0a57f4ee88961596dfe92d429537';

const ATTACKER = '0x000000000000000000000000000000000000dEaD';

/* ── Policies (only used by the R13.2 regression group) ─────────────────── */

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

/**
 * Assert that a mutation attempt is refused.
 *
 * Accepts a thrown `TypeError` OR a silently ignored write, then proves the
 * observed value is unchanged. This is deliberate: the guarantee under test is
 * "the verified result cannot be altered", not "the runtime throws a specific
 * error". If a future change made writes silently succeed, the `deepEqual`
 * below would fail — so these tests cannot pass vacuously.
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

/**
 * Walk a value and assert it is fully sealed: every reachable node is frozen,
 * non-extensible, and inside the supported value set (primitives, arrays, plain
 * objects). Classification is part of the assertion because the immutability
 * walker fails closed on anything else — so if a decoder change ever introduced
 * a `Uint8Array`, this would fail here rather than leaving a mutation path open.
 */
function assertSealedGraph(value: unknown, path: string): void {
  if (value === null) return;

  const kind = typeof value;
  if (kind !== 'object') {
    assert.ok(
      kind === 'string' ||
        kind === 'number' ||
        kind === 'boolean' ||
        kind === 'bigint' ||
        kind === 'undefined' ||
        kind === 'symbol',
      `${path}: unsupported leaf type '${kind}'`,
    );
    return;
  }

  const node = value as object;
  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index += 1) {
      assertSealedGraph(node[index], `${path}[${index}]`);
    }
  } else {
    const prototype = Object.getPrototypeOf(node);
    assert.equal(
      prototype === Object.prototype || prototype === null,
      true,
      `${path}: unsupported object type ${Object.prototype.toString.call(node)}`,
    );
    for (const key of Object.keys(node as Record<string, unknown>)) {
      assertSealedGraph((node as Record<string, unknown>)[key], `${path}.${key}`);
    }
  }

  assert.equal(Object.isFrozen(node), true, `${path}: must be frozen`);
  assert.equal(Object.isExtensible(node), false, `${path}: must not be extensible`);
}

/** Narrow a result to the failure branch, failing the test with `label` if not. */
function failureOf(
  result: SenderVerificationResult,
  label: string,
): Extract<SenderVerificationResult, { status: 'INVALID' | 'INDETERMINATE' }> {
  assert.notEqual(result.status, 'VERIFIED', `${label}: expected a failure, received VERIFIED`);
  assert.ok(result.status !== 'VERIFIED', `${label}: must not be verified`);
  return result;
}

/** Narrow a result to the verified branch, failing the test with `label` if not. */
function verified(result: SenderVerificationResult, label: string): VerifiedSender {
  assert.equal(
    result.status,
    'VERIFIED',
    `${label}: expected a verified result, received ${result.status}` +
      (result.status === 'VERIFIED' ? '' : ` (${result.code})`),
  );
  assert.ok(result.status === 'VERIFIED', `${label}: must be verified`);
  return result;
}

/** Strip comments so structural assertions cannot be satisfied by prose. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Read a source file as comment-free code. */
function codeOf(relativePath: string): string {
  return stripComments(readFileSync(resolve(SRC_ROOT, relativePath), 'utf8'));
}

/** Recursively list `.ts` files under a directory. */
function listTypeScriptFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = resolve(directory, entry.name);
    if (entry.isDirectory()) found.push(...listTypeScriptFiles(full));
    else if (entry.name.endsWith('.ts')) found.push(full);
  }
  return found;
}

/** Count non-overlapping occurrences of a literal in a string. */
function count(haystack: string, needle: string): number {
  let total = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    total += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return total;
}

function evidenceOf(result: SubmissionResult, label: string): SubmissionEvidence {
  const evidence = (result as { readonly evidence?: SubmissionEvidence }).evidence;
  assert.ok(
    evidence !== undefined,
    `${label}: the SDK must attach evidence for outcome ${result.outcome}`,
  );
  return evidence;
}

/* ════════════════════════════════════════════════════════════════════════
 * A. verifySenderFromEnvelope — the byte-level primitive
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.3 A-1 a successful envelope verification returns a frozen result', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');

  assert.equal(Object.isFrozen(result), true, 'the VerifiedSender must be frozen');
  assert.equal(Object.isExtensible(result), false, 'the VerifiedSender must not be extensible');
  assert.equal(Object.isSealed(result), true, 'the VerifiedSender must be sealed');

  /* The recovered identity is still exactly the specification value. */
  assert.equal(result.sender, ATLANTIC_SENDER);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(result.transaction.chainId, ATLANTIC_CHAIN);
  assert.equal(result.status, 'VERIFIED');
});

test('R13.3 A-2 sender, hash, digest, serialized and status cannot be overwritten', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');
  const original = {
    status: result.status,
    sender: result.sender,
    transactionHash: result.transactionHash,
    senderDigest: result.senderDigest,
    serialized: result.serialized,
  };

  assertImmutable(
    'sender',
    () => { (result as unknown as { sender: string }).sender = ATTACKER; },
    () => result.sender,
    original.sender,
  );
  assertImmutable(
    'transactionHash',
    () => { (result as unknown as { transactionHash: string }).transactionHash = ATTACKER; },
    () => result.transactionHash,
    original.transactionHash,
  );
  assertImmutable(
    'senderDigest',
    () => { (result as unknown as { senderDigest: string }).senderDigest = ATTACKER; },
    () => result.senderDigest,
    original.senderDigest,
  );
  assertImmutable(
    'serialized',
    () => { (result as unknown as { serialized: string }).serialized = '0x53'; },
    () => result.serialized,
    original.serialized,
  );
  assertImmutable(
    'status',
    () => { (result as unknown as { status: string }).status = 'INVALID'; },
    () => result.status,
    original.status,
  );
});

test('R13.3 A-3 protected members cannot be deleted, redefined, or added', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');

  for (const member of ['sender', 'transactionHash', 'senderDigest', 'serialized', 'transaction']) {
    assert.throws(
      () => { delete (result as unknown as Record<string, unknown>)[member]; },
      TypeError,
      `deleting ${member} from a frozen result must throw`,
    );
  }
  assert.equal(result.sender, ATLANTIC_SENDER, 'the sender must survive the delete attempts');
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);

  assert.throws(
    () => {
      Object.defineProperty(result, 'sender', { value: ATTACKER, configurable: true });
    },
    TypeError,
    'redefining a protected member must throw',
  );
  assert.equal(result.sender, ATLANTIC_SENDER);

  assert.throws(
    () => {
      Object.defineProperty(result, 'injected', { value: 'x', configurable: true });
    },
    TypeError,
    'adding a member to a frozen result must throw',
  );
  assert.equal('injected' in result, false);

  /* Replacing the prototype would change every read; it must be refused too. */
  assert.throws(
    () => { Object.setPrototypeOf(result, { sender: ATTACKER }); },
    TypeError,
    'replacing the prototype of a frozen result must throw',
  );
  assert.equal(result.sender, ATLANTIC_SENDER);
});

test('R13.3 A-4 the nested transaction and every sub-object are frozen', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');

  assert.equal(Object.isFrozen(result.transaction), true, 'the transaction must be frozen');
  assert.equal(
    Object.isFrozen(result.transaction.senderSignature),
    true,
    'the sender signature must be frozen',
  );
  assert.equal(Object.isFrozen(result.transaction.accessList), true, 'the access list must be frozen');

  /* Full walk: every reachable node is frozen, non-extensible and supported. */
  assertSealedGraph(result.transaction, 'transaction');

  /* The sealed graph covers the result too, without descending into a cycle. */
  assert.equal(Object.isFrozen(result), true);
});

test('R13.3 A-5 nested transaction fields cannot be mutated', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');
  const transaction = result.transaction as unknown as {
    chainId: bigint;
    nonce: bigint;
    maxPriorityFeePerGas: bigint;
    maxFeePerGas: bigint;
    gasLimit: bigint;
    to: string | null;
    value: bigint;
    data: string;
    payer: string;
    payerData: string;
  };

  const original = {
    chainId: transaction.chainId,
    nonce: transaction.nonce,
    maxPriorityFeePerGas: transaction.maxPriorityFeePerGas,
    maxFeePerGas: transaction.maxFeePerGas,
    gasLimit: transaction.gasLimit,
    to: transaction.to,
    value: transaction.value,
    data: transaction.data,
    payer: transaction.payer,
    payerData: transaction.payerData,
  };

  assertImmutable(
    'transaction.chainId',
    () => { transaction.chainId = 1n; },
    () => result.transaction.chainId,
    original.chainId,
  );
  assertImmutable(
    'transaction.nonce',
    () => { transaction.nonce = 0n; },
    () => result.transaction.nonce,
    original.nonce,
  );
  assertImmutable(
    'transaction.maxFeePerGas',
    () => { transaction.maxFeePerGas = 1n; },
    () => result.transaction.maxFeePerGas,
    original.maxFeePerGas,
  );
  assertImmutable(
    'transaction.gasLimit',
    () => { transaction.gasLimit = 1n; },
    () => result.transaction.gasLimit,
    original.gasLimit,
  );
  assertImmutable(
    'transaction.to',
    () => { transaction.to = ATTACKER; },
    () => result.transaction.to,
    original.to,
  );
  assertImmutable(
    'transaction.value',
    () => { transaction.value = 1n; },
    () => result.transaction.value,
    original.value,
  );
  assertImmutable(
    'transaction.payer',
    () => { transaction.payer = ATTACKER; },
    () => result.transaction.payer,
    original.payer,
  );
  assertImmutable(
    'transaction.payerData',
    () => { transaction.payerData = '0xdead'; },
    () => result.transaction.payerData,
    original.payerData,
  );
});

test('R13.3 A-6 transaction.data cannot be modified through the returned result', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');
  const originalData = result.transaction.data;

  assert.match(originalData, /^0xa444f5e9/, 'fixture sanity: the calldata must be present');

  assertImmutable(
    'transaction.data (assign)',
    () => {
      (result.transaction as unknown as { data: string }).data =
        '0xdeadbeefdeadbeefdeadbeefdeadbeef';
    },
    () => result.transaction.data,
    originalData,
  );

  /* A caller cannot even empty it, which would change the selector a policy saw. */
  assertImmutable(
    'transaction.data (empty)',
    () => { (result.transaction as unknown as { data: string }).data = '0x'; },
    () => result.transaction.data,
    originalData,
  );

  /* And `data` is a hex STRING, not a mutable view over bytes. */
  assert.equal(typeof originalData, 'string');
  assert.equal(ArrayBuffer.isView(originalData), false);
});

test('R13.3 A-7 a populated access list is immutable end to end', async () => {
  const result = verified(await verifySenderFromEnvelope(ACCESS_LIST_ENVELOPE), 'access-list');
  const accessList = result.transaction.accessList;

  assert.equal(result.sender, ACCESS_LIST_SENDER, 'fixture sanity: recovered sender');
  assert.equal(result.transactionHash, ACCESS_LIST_TX_HASH, 'fixture sanity: hash');
  assert.equal(accessList.length, 1, 'fixture sanity: one access-list entry');

  const entry = accessList[0] as unknown as {
    address: string;
    storageKeys: string[];
  };
  assert.equal(entry.storageKeys.length, 2, 'fixture sanity: two storage keys');

  /* The array itself. */
  assertImmutable(
    'accessList.push',
    () => { (accessList as unknown as unknown[]).push({ address: ATTACKER, storageKeys: [] }); },
    () => result.transaction.accessList.length,
    1,
  );
  assertImmutable(
    'accessList.length',
    () => { (accessList as unknown as unknown[]).length = 0; },
    () => result.transaction.accessList.length,
    1,
  );

  /* The entry object. */
  assertImmutable(
    'accessList[0].address',
    () => { entry.address = ATTACKER; },
    () => result.transaction.accessList[0]!.address,
    entry.address,
  );

  /* The nested storage-key array. */
  assertImmutable(
    'storageKeys.push',
    () => {
      (result.transaction.accessList[0]!.storageKeys as unknown as string[]).push(
        '0x0000000000000000000000000000000000000000000000000000000000000003',
      );
    },
    () => result.transaction.accessList[0]!.storageKeys.length,
    2,
  );
  assertImmutable(
    'storageKeys[0]',
    () => {
      (result.transaction.accessList[0]!.storageKeys as unknown as string[])[0] =
        '0x00000000000000000000000000000000000000000000000000000000000000ff';
    },
    () => result.transaction.accessList[0]!.storageKeys[0],
    entry.storageKeys[0],
  );

  assertSealedGraph(result.transaction.accessList, 'transaction.accessList');
});

test('R13.3 A-8 the transaction reference itself cannot be replaced', async () => {
  const result = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'atlantic');
  const original = result.transaction;

  assertImmutable(
    'transaction (assign)',
    () => { (result as unknown as { transaction: unknown }).transaction = { ...original }; },
    () => result.transaction,
    original,
  );
  assert.throws(
    () => {
      Object.defineProperty(result, 'transaction', { value: original, configurable: true });
    },
    TypeError,
    'redefining `transaction` must throw',
  );
  assert.equal(result.transaction, original, 'the transaction must remain the identical object');
});

test('R13.3 A-9 the result has no mutable alias to the caller input and no shared singleton', async () => {
  /*
   * The envelope entry point takes a STRING, which is a primitive: it cannot be
   * aliased or mutated, so there is no input object whose later mutation could
   * reach the result. The two properties worth pinning are therefore that the
   * result carries the exact bytes it was verified over, and that each call
   * yields its own sealed object rather than a cached singleton.
   */
  const first = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'first');
  const second = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'second');

  assert.equal(typeof first.serialized, 'string', 'serialized must be the hex string, not a buffer');
  assert.equal(first.serialized, ATLANTIC_ENVELOPE, 'the result must carry the exact input bytes');

  assert.notEqual(first, second, 'each call must produce its own result object');
  assert.notEqual(first.transaction, second.transaction, 'each call must decode its own transaction');
  assert.equal(Object.isFrozen(second), true, 'every result must be frozen, not just the first');
  assert.equal(Object.isFrozen(second.transaction), true);

  /* Same content, independently sealed. */
  assert.deepEqual(first, second, 'verification must remain deterministic');
});

/* ════════════════════════════════════════════════════════════════════════
 * B. verifySenderFromTransaction — the struct-level primitive
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.3 B-1 a successful struct verification returns a frozen result and frozen transaction', async () => {
  const callerStruct = decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE);
  const result = verified(await verifySenderFromTransaction(callerStruct), 'atlantic-struct');

  assert.equal(Object.isFrozen(result), true, 'the VerifiedSender must be frozen');
  assert.equal(Object.isExtensible(result), false);
  assert.equal(Object.isFrozen(result.transaction), true, 'the transaction must be frozen');
  assert.equal(Object.isFrozen(result.transaction.senderSignature), true);
  assert.equal(Object.isFrozen(result.transaction.accessList), true);

  assertSealedGraph(result.transaction, 'transaction');

  /* Values are unchanged by the struct entry point. */
  assert.equal(result.sender, ATLANTIC_SENDER);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(result.transaction.chainId, ATLANTIC_CHAIN);
});

test('R13.3 B-2 sender, hash, digest and status cannot be overwritten through the struct path', async () => {
  const result = verified(
    await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE)),
    'atlantic-struct',
  );
  const original = {
    status: result.status,
    sender: result.sender,
    transactionHash: result.transactionHash,
    senderDigest: result.senderDigest,
  };

  assertImmutable(
    'sender',
    () => { (result as unknown as { sender: string }).sender = ATTACKER; },
    () => result.sender,
    original.sender,
  );
  assertImmutable(
    'transactionHash',
    () => { (result as unknown as { transactionHash: string }).transactionHash = ATTACKER; },
    () => result.transactionHash,
    original.transactionHash,
  );
  assertImmutable(
    'senderDigest',
    () => { (result as unknown as { senderDigest: string }).senderDigest = ATTACKER; },
    () => result.senderDigest,
    original.senderDigest,
  );
  assertImmutable(
    'status',
    () => { (result as unknown as { status: string }).status = 'INVALID'; },
    () => result.status,
    original.status,
  );

  assert.throws(
    () => { delete (result as unknown as Record<string, unknown>).sender; },
    TypeError,
    'deleting the sender must throw',
  );
  assert.equal(result.sender, ATLANTIC_SENDER);
});

test('R13.3 B-3 nested transaction fields cannot be mutated through the struct path', async () => {
  const result = verified(
    await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE)),
    'atlantic-struct',
  );
  const transaction = result.transaction as unknown as {
    chainId: bigint;
    data: string;
    value: bigint;
    nonce: bigint;
  };
  const original = {
    chainId: transaction.chainId,
    data: transaction.data,
    value: transaction.value,
    nonce: transaction.nonce,
  };

  assertImmutable(
    'transaction.chainId',
    () => { transaction.chainId = 1n; },
    () => result.transaction.chainId,
    original.chainId,
  );
  assertImmutable(
    'transaction.data',
    () => { transaction.data = '0xdeadbeef'; },
    () => result.transaction.data,
    original.data,
  );
  assertImmutable(
    'transaction.value',
    () => { transaction.value = 1n; },
    () => result.transaction.value,
    original.value,
  );
  assertImmutable(
    'transaction.nonce',
    () => { transaction.nonce = 0n; },
    () => result.transaction.nonce,
    original.nonce,
  );

  assert.throws(
    () => {
      Object.defineProperty(result.transaction, 'chainId', { value: 1n, configurable: true });
    },
    TypeError,
    'redefining a nested transaction field must throw',
  );
  assert.equal(result.transaction.chainId, original.chainId);
});

test('R13.3 B-4 a populated access list is immutable through the struct path', async () => {
  const result = verified(
    await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ACCESS_LIST_ENVELOPE)),
    'access-list-struct',
  );
  const accessList = result.transaction.accessList;

  assert.equal(accessList.length, 1, 'fixture sanity: one entry survives the struct round trip');

  assertImmutable(
    'accessList.push',
    () => { (accessList as unknown as unknown[]).push({ address: ATTACKER, storageKeys: [] }); },
    () => result.transaction.accessList.length,
    1,
  );
  assertImmutable(
    'storageKeys.push',
    () => {
      (result.transaction.accessList[0]!.storageKeys as unknown as string[]).push(
        '0x0000000000000000000000000000000000000000000000000000000000000003',
      );
    },
    () => result.transaction.accessList[0]!.storageKeys.length,
    2,
  );

  assertSealedGraph(result.transaction.accessList, 'transaction.accessList');
});

test('R13.3 B-5 mutating the CALLER input struct after the call cannot alter the result', async () => {
  /*
   * This is the struct path's "input mutation independence" requirement. The
   * caller owns a mutable struct; the boundary re-serializes it and then decodes
   * its own transaction, so the returned result must not be a live view over the
   * caller's object.
   */
  const callerStruct = decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE);
  const result = verified(await verifySenderFromTransaction(callerStruct), 'struct');

  const before = {
    sender: result.sender,
    transactionHash: result.transactionHash,
    senderDigest: result.senderDigest,
    chainId: result.transaction.chainId,
    data: result.transaction.data,
    value: result.transaction.value,
    payer: result.transaction.payer,
  };

  /* The caller's struct is deliberately NOT frozen - it is not a returned value. */
  assert.equal(
    Object.isFrozen(callerStruct),
    false,
    'the caller input struct must remain usable; freezing it would be a surprise side effect',
  );

  /* Rewrite the caller's struct in every way that would matter if it were aliased. */
  (callerStruct as unknown as { chainId: bigint }).chainId = 1n;
  (callerStruct as unknown as { data: string }).data = '0xdeadbeef';
  (callerStruct as unknown as { value: bigint }).value = 1n;
  (callerStruct as unknown as { payer: string }).payer = ATTACKER;

  assert.equal(result.sender, before.sender, 'sender must not follow the caller struct');
  assert.equal(result.transactionHash, before.transactionHash, 'hash must not follow the caller struct');
  assert.equal(result.senderDigest, before.senderDigest);
  assert.equal(result.transaction.chainId, before.chainId, 'chain id must not follow the caller struct');
  assert.equal(result.transaction.data, before.data, 'calldata must not follow the caller struct');
  assert.equal(result.transaction.value, before.value);
  assert.equal(result.transaction.payer, before.payer);
});

test('R13.3 B-6 the result holds a fresh decode, not the caller object, with identical values', async () => {
  const callerStruct = decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE);
  const result = verified(await verifySenderFromTransaction(callerStruct), 'struct');

  assert.notEqual(
    result.transaction,
    callerStruct,
    'the verified transaction must be the boundary\'s own decode, not the caller object',
  );
  assert.deepEqual(
    result.transaction,
    callerStruct,
    'field-for-field the verified transaction must match what the caller supplied',
  );

  /* Same 14 fields, so nothing was dropped or synthesised by the seal. */
  assert.deepEqual(
    Object.keys(result.transaction).sort(),
    [
      'accessList',
      'chainId',
      'data',
      'gasLimit',
      'maxFeePerGas',
      'maxPriorityFeePerGas',
      'nonce',
      'payer',
      'payerData',
      'senderSignature',
      'to',
      'value',
    ].sort(),
    'the verified transaction must keep every field',
  );

  /* A new call with a mutated struct re-verifies from scratch: no caching by identity. */
  (callerStruct as unknown as { value: bigint }).value = 1n;
  const reRun = verified(await verifySenderFromTransaction(callerStruct), 'struct-mutated');
  assert.notEqual(
    reRun.transactionHash,
    result.transactionHash,
    'a mutated struct must produce a different verification, not a cached one',
  );
  assert.equal(reRun.transaction.value, 1n);
});

test('R13.3 B-7 the struct path refuses field replacement and deletion', async () => {
  const result = verified(
    await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE)),
    'struct',
  );
  const original = result.transaction;

  assertImmutable(
    'transaction (assign)',
    () => { (result as unknown as { transaction: unknown }).transaction = { ...original }; },
    () => result.transaction,
    original,
  );
  assert.throws(
    () => { delete (result as unknown as Record<string, unknown>).transaction; },
    TypeError,
    'deleting `transaction` must throw',
  );
  assert.equal(result.transaction, original);

  /* Nested deletion attempts are refused too. */
  assert.throws(
    () => { delete (result.transaction as unknown as Record<string, unknown>).senderSignature; },
    TypeError,
    'deleting the nested signature must throw',
  );
  assert.equal(result.transaction.senderSignature.r, original.senderSignature.r);
});

/* ════════════════════════════════════════════════════════════════════════
 * C. Cross-path consistency
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.3 C-1 both APIs return equivalent verified values for equivalent inputs', async () => {
  const fromBytes = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'bytes');
  const fromStruct = verified(
    await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE)),
    'struct',
  );

  assert.equal(fromStruct.sender, fromBytes.sender, 'the recovered sender must be identical');
  assert.equal(fromStruct.transactionHash, fromBytes.transactionHash, 'the hash must be identical');
  assert.equal(fromStruct.senderDigest, fromBytes.senderDigest, 'the digest must be identical');
  assert.equal(fromStruct.serialized, fromBytes.serialized, 'the canonical bytes must be identical');
  assert.deepEqual(
    fromStruct.transaction,
    fromBytes.transaction,
    'the verified transaction content must be identical across both entry points',
  );

  /* Neither path invented a different identity. */
  assert.equal(fromBytes.sender, ATLANTIC_SENDER);
  assert.equal(fromStruct.sender, ATLANTIC_SENDER);
  assert.equal(fromBytes.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(fromStruct.transactionHash, ATLANTIC_TX_HASH);
});

test('R13.3 C-2 both paths seal their result, and the seal preserves canonical encoding', async () => {
  for (const [label, result] of [
    ['bytes', verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'bytes')],
    [
      'struct',
      verified(
        await verifySenderFromTransaction(decodeNativeSponsoredTransaction(ATLANTIC_ENVELOPE)),
        'struct',
      ),
    ],
  ] as ReadonlyArray<readonly [string, VerifiedSender]>) {
    assert.equal(Object.isFrozen(result), true, `${label}: result must be frozen`);
    assert.equal(Object.isFrozen(result.transaction), true, `${label}: transaction must be frozen`);

    /*
     * Freezing changes property ATTRIBUTES, never values. Re-encoding the frozen
     * transaction must reproduce the exact envelope, and hashing it must
     * reproduce the reported hash - so no serialization consumer is affected.
     */
    const reEncoded = encodeNativeSponsoredTransactionHex(result.transaction);
    assert.equal(
      reEncoded.toLowerCase(),
      ATLANTIC_ENVELOPE.toLowerCase(),
      `${label}: the frozen transaction must re-encode to the identical envelope`,
    );
    assert.equal(
      computeTransactionHash(reEncoded).toLowerCase(),
      result.transactionHash.toLowerCase(),
      `${label}: the frozen transaction must still hash to the reported hash`,
    );

    /* Freezing must not hide fields from enumeration / spread / JSON consumers. */
    assert.deepEqual(
      Object.keys(result),
      ['status', 'sender', 'transactionHash', 'senderDigest', 'serialized', 'transaction'],
      `${label}: every field must stay enumerable`,
    );
    const descriptor = Object.getOwnPropertyDescriptor(result, 'sender');
    assert.ok(descriptor !== undefined, `${label}: sender must have an own property descriptor`);
    assert.equal(descriptor.enumerable, true, `${label}: sender must stay enumerable`);
    assert.equal(descriptor.writable, false, `${label}: sender must not be writable`);
    assert.equal(descriptor.configurable, false, `${label}: sender must not be configurable`);
  }
});

test('R13.3 C-3 there is exactly one VerifiedSender construction site and one seal', async () => {
  /*
   * The structural reason both APIs are covered: `verifySenderFromTransaction`
   * delegates to `verifySenderFromEnvelope`, and the envelope function has a
   * single `status: 'VERIFIED'` construction site which is sealed exactly once.
   * If a second construction site were added later, it could silently return an
   * unfrozen result - this test makes that impossible to miss.
   */
  const source = codeOf('application/pharos-0x53/sender-recovery.ts');

  /*
   * `status: 'VERIFIED',` (with the trailing comma) is an object-literal member;
   * the type guard's `Extract<..., { status: 'VERIFIED' }>` annotation has no
   * comma and is deliberately not counted.
   */
  assert.equal(
    count(source, "status: 'VERIFIED',"),
    1,
    'there must be exactly ONE VerifiedSender construction site',
  );
  assert.equal(
    count(source, 'const verified: VerifiedSender = {'),
    1,
    'the construction site must be the single explicitly typed VerifiedSender literal',
  );
  assert.equal(
    count(source, 'deepFreeze(verified'),
    1,
    'that single construction site must be sealed exactly once',
  );
  assert.equal(
    count(source, 'return verifySenderFromEnvelope(envelope)'),
    1,
    'verifySenderFromTransaction must delegate rather than verify independently',
  );

  /* The delegation body must not contain its own seal: one site, one seal. */
  const structStart = source.indexOf('export async function verifySenderFromTransaction');
  assert.notEqual(structStart, -1, 'verifySenderFromTransaction must exist');
  const structBody = source.slice(structStart);
  assert.equal(
    count(structBody, 'deepFreeze'),
    0,
    'the struct entry point must not seal a second time - it inherits the single seal',
  );
  assert.equal(
    count(structBody, "status: 'VERIFIED',"),
    0,
    'the struct entry point must not construct a second VerifiedSender',
  );
});

test('R13.3 C-4 sealing adds no cryptographic work to either path', async () => {
  /*
   * Freezing is a property change on objects that already exist. If the
   * implementation had needed a re-derivation to obtain a protectable copy, a
   * second digest/recovery/hash call site would appear here.
   */
  const source = codeOf('application/pharos-0x53/sender-recovery.ts');

  assert.equal(count(source, 'recoverSender('), 1, 'ECDSA recovery must run exactly once');
  assert.equal(
    count(source, 'computeSenderDigest('),
    1,
    'the sender digest must be computed exactly once',
  );
  assert.equal(
    count(source, 'computeTransactionHash('),
    1,
    'the transaction hash must be computed exactly once',
  );
  assert.equal(count(source, 'decodeNativeSponsoredTransaction('), 1, 'the envelope must be decoded once');
  assert.equal(
    /structuredClone\s*\(/.test(source),
    false,
    'the verified result must not be built from a clone of the transaction',
  );
});

test('R13.3 C-5 both surfaces share ONE immutability implementation, and it is not published', async () => {
  /*
   * R13.2 built the deep walk inside `submission.ts`. R13.3 needed the same
   * guarantee at the primitive boundary; the brief forbids a second, independent
   * implementation. The walk therefore lives in `immutability.ts`, imported by
   * both consumers. This test pins that there is exactly one definition and
   * exactly two non-test importers, so a future divergence is caught.
   *
   * R13.4 EXTENDS this list - it does not relax it. The payer-authorization
   * surfaces (`ContractPayerSignedResult` and `PaymentContextShape`) are sealed
   * by the same walk, so `contract-payer.ts` is a legitimate third importer.
   * R13.5 adds the two signed-result surfaces: `signing.ts` (seals
   * `SignedTransactionResult`) and `recovery.ts` (seals `recoverBoth`), both
   * importing via `../pharos-0x53/immutability.js`.
   * The assertion stays exact (deepEqual, not "at least"), so a SIXTH importer
   * or a second `deepFreeze` definition still fails here.
   */
  const files = listTypeScriptFiles(SRC_ROOT);
  const definitions: string[] = [];
  const importers: string[] = [];

  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'));
    if (/export function deepFreeze\s*\(/.test(code)) definitions.push(file);
    if (
      /from '\.\/immutability\.js'/.test(code) ||
      /from '\.\/pharos-0x53\/immutability\.js'/.test(code) ||
      /from '\.\.\/pharos-0x53\/immutability\.js'/.test(code)
    ) {
      importers.push(file);
    }
  }

  assert.deepEqual(
    definitions.map((file) => file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/')),
    ['application/pharos-0x53/immutability.ts'],
    'the deep immutability walk must be defined in exactly one module',
  );

  const productionImporters = importers
    .filter((file) => !file.endsWith('.test.ts'))
    .map((file) => file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/'))
    .sort();
  assert.deepEqual(
    productionImporters,
    [
      'application/contract-payer.ts',
      'application/native-sponsored-transaction/recovery.ts',
      'application/native-sponsored-transaction/signing.ts',
      'application/pharos-0x53/sender-recovery.ts',
      'application/pharos-0x53/submission.ts',
    ],
    'every immutability boundary must share the one implementation',
  );

  /* The mechanism must not become a capability: no freeze helper is published. */
  const barrel = (await import('./application/pharos-0x53/index.js')) as unknown as Record<
    string,
    unknown
  >;
  for (const forbidden of ['deepFreeze', 'ImmutabilityError', 'freezeValue', 'freezeNode']) {
    assert.equal(forbidden in barrel, false, `${forbidden} must not be exported from the barrel`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * D. Negative outcomes
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.3 D-1 an invalid signature stays invalid and exposes no sender', async () => {
  /*
   * A high-s signature is rejected by the frozen static validation that runs
   * inside the encoder, so the struct path fails before any recovery. This is
   * the only route to a genuinely INVALID signature through the struct API: the
   * envelope API would need an envelope that decodes but fails recovery, and the
   * canonical round-trip plus static validation run first.
   */
  const highSStruct = {
    chainId: 688689n,
    nonce: 1n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2_000_000_000n,
    gasLimit: 100_000n,
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const,
    value: 0n,
    data: '0xa444f5e9' as const,
    accessList: [] as const,
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const,
    payerData: '0x' as const,
    senderSignature: {
      yParity: 0 as const,
      r: '0x7f779dace7d6c76605a0e5672a661eb342be784d2b6f4497a5ebf02cae19a0b4' as const,
      // n - 1: above the EIP-2 low-s bound.
      s: '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140' as const,
    },
  };

  const result = failureOf(await verifySenderFromTransaction(highSStruct), 'high-s');
  assert.equal(result.status, 'INVALID');
  assert.equal(result.code, 'SERIALIZATION_FAILED', 'the rejection reason must be preserved');
  assert.equal('sender' in result, false, 'a failure must not carry a sender');
  assert.equal('transaction' in result, false, 'a failure must not carry a transaction');
  assert.equal('transactionHash' in result, false);
});

test('R13.3 D-2 malformed envelopes remain rejected with their original codes', async () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['non-hex', '0xzz', 'INVALID_HEX'],
    ['empty', '0x', 'EMPTY_INPUT'],
    ['truncated', '0x53', 'TRUNCATED_INPUT'],
    ['trailing bytes', ATLANTIC_ENVELOPE + '00', 'TRAILING_BYTES'],
    ['not a 0x53 type', '0x02c0', 'UNSUPPORTED_TRANSACTION_TYPE'],
  ];

  for (const [label, envelope, expectedCode] of cases) {
    const result = failureOf(await verifySenderFromEnvelope(envelope), label);
    assert.equal(result.code, expectedCode, `${label}: the failure code must be unchanged`);
    assert.equal('sender' in result, false, `${label}: no sender may be exposed`);
    assert.equal('transaction' in result, false, `${label}: no transaction may be exposed`);
  }
});

test('R13.3 D-3 an indeterminate result is never promoted to VERIFIED', async () => {
  const result = failureOf(await verifySenderFromEnvelope('0x02c0'), 'unsupported');

  assert.equal(result.status, 'INDETERMINATE', 'an unsupported type stays indeterminate');
  assert.equal(result.code, 'UNSUPPORTED_TRANSACTION_TYPE');
  assert.equal('sender' in result, false);
  assert.equal(
    (result as unknown as { readonly status: string }).status === 'VERIFIED',
    false,
    'the discriminant must not be rewritable into a pass',
  );

  /* The two-state union is unchanged: no third shape was introduced. */
  assert.ok(
    ['INVALID', 'INDETERMINATE'].includes(result.status),
    'a non-verified result must remain INVALID or INDETERMINATE',
  );
});

test('R13.3 D-4 chain semantics are unchanged: the primitive has no chain gate, the boundary does', async () => {
  /*
   * R13.3 must not alter verification semantics. The primitive verifier has no
   * `chainId` parameter and never had one - it verifies whatever chain the
   * envelope declares, which is exactly why the submission boundary performs the
   * chain comparison itself. Both halves of that split are re-asserted here so a
   * future "fix" cannot quietly move the gate.
   */
  const offChain = verified(await verifySenderFromEnvelope(SPEC_ENVELOPE), 'chain-1337');
  assert.equal(offChain.transaction.chainId, SPEC_CHAIN_ID, 'the primitive reports the declared chain');
  assert.equal(offChain.sender, SPEC_SENDER);
  assert.equal(offChain.transactionHash, SPEC_TX_HASH);

  /* The boundary still refuses that envelope for Atlantic and emits no evidence. */
  const boundary = await submitVerifiedEnvelope({
    envelope: SPEC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
  });
  assert.equal(boundary.outcome, 'CHAIN_MISMATCH', 'the boundary must still reject a wrong chain');
  assert.equal('evidence' in boundary, false, 'a mismatched chain must not expose evidence');
  assert.equal(boundary.submitted, false);
  if (boundary.outcome === 'CHAIN_MISMATCH') {
    assert.equal(boundary.expectedChainId, ATLANTIC_CHAIN_ID);
    assert.equal(boundary.actualChainId, SPEC_CHAIN_ID);
  }
});

test('R13.3 D-5 an immutability failure can never become a successful verification', async () => {
  /*
   * FAULT INJECTION, not caller-reachable input.
   *
   * Every field of a `VerifiedSender` is produced by our own decoder / digest /
   * recovery / hash code, so the seal cannot fail for real input. To prove the
   * fail-closed branch is wired correctly - and that a partially sealed object
   * cannot escape - `Object.freeze` is made to throw at two different depths
   * while the real boundary runs. Each run must yield a typed INVALID failure
   * with no identity at all, never a VERIFIED result and never an exception.
   */
  const realFreeze = Object.freeze;
  const objectWithFreeze = Object as unknown as { freeze: unknown };

  const runWithFault = async (
    label: string,
    shouldFail: (target: object) => boolean,
  ): Promise<{ readonly result: SenderVerificationResult; readonly faults: number }> => {
    let faults = 0;
    try {
      objectWithFreeze.freeze = function patched<T extends object>(target: T): T {
        if (target !== null && typeof target === 'object' && shouldFail(target)) {
          faults += 1;
          throw new TypeError(`fault injection (${label}): simulated seal failure`);
        }
        return realFreeze(target);
      };
      const result = await verifySenderFromEnvelope(ATLANTIC_ENVELOPE);
      return { result, faults };
    } finally {
      objectWithFreeze.freeze = realFreeze;
    }
  };

  /* Depth 1: the outer VerifiedSender refuses to freeze. */
  const outerFault = await runWithFault(
    'outer',
    (target) => (target as { status?: unknown }).status === 'VERIFIED',
  );
  assert.equal(outerFault.faults, 1, 'the injected fault must actually have fired');
  assert.equal(Object.freeze, realFreeze, 'the runtime must be restored');

  const outer = outerFault.result;
  assert.equal(outer.status, 'INVALID', 'a seal failure must not be reported as VERIFIED');
  assert.equal(outer.code, 'UNEXPECTED_FAILURE', 'it must use the established fail-closed code');
  assert.equal(outer.stage, 'VALIDATION');
  assert.equal('sender' in outer, false, 'no sender may be exposed on a seal failure');
  assert.equal('transaction' in outer, false, 'no transaction may be exposed on a seal failure');
  assert.equal('transactionHash' in outer, false);
  assert.equal('senderDigest' in outer, false);

  /* Depth 2: the nested transaction refuses to freeze, leaving a partial seal. */
  const nestedFault = await runWithFault(
    'nested',
    (target) =>
      typeof (target as { chainId?: unknown }).chainId === 'bigint' &&
      'senderSignature' in target,
  );
  assert.equal(nestedFault.faults, 1, 'the nested fault must actually have fired');

  const nested = nestedFault.result;
  assert.equal(nested.status, 'INVALID', 'a partial seal must not be reported as VERIFIED');
  assert.equal(nested.code, 'UNEXPECTED_FAILURE');
  assert.equal('sender' in nested, false);
  assert.equal(
    'transaction' in nested,
    false,
    'the partially frozen transaction must be discarded, not handed back',
  );

  /* And the boundary is intact afterwards: no cross-test contamination. */
  const recovered = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'post-fault');
  assert.equal(recovered.sender, ATLANTIC_SENDER);
  assert.equal(Object.isFrozen(recovered), true);
});

test('R13.3 D-6 the immutability walk fails closed on unsupported values instead of skipping them', async () => {
  /*
   * The walker's classification is part of the contract: a typed array, Map, Set,
   * class instance, Date, function, or a hostile proxy must be REPORTED, never
   * silently skipped (which would report a guarantee that does not hold) and
   * never silently copied (which would break object identity).
   */
  const { deepFreeze, ImmutabilityError } = await import(
    './application/pharos-0x53/immutability.js'
  );

  const unsupported: ReadonlyArray<readonly [string, unknown]> = [
    ['Uint8Array', new Uint8Array([1, 2, 3])],
    ['Map', new Map<string, string>()],
    ['Set', new Set<string>()],
    ['Date', new Date(0)],
    ['class instance', new (class Instance {})()],
    ['function', () => undefined],
    ['throwing proxy', new Proxy({}, { ownKeys: () => { throw new Error('refused'); } })],
    ['seal-refusing proxy', new Proxy({}, { preventExtensions: () => false })],
  ];

  for (const [label, value] of unsupported) {
    assert.throws(
      () => { deepFreeze(value, 'probe'); },
      ImmutabilityError,
      `${label}: the walk must reject an unsupported value`,
    );
  }

  /* A nested unsupported value is reported with its exact path, not silently skipped. */
  let caught: unknown;
  try {
    deepFreeze({ outer: { inner: new Map() } }, 'root');
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ImmutabilityError, 'a nested unsupported value must be reported');
  assert.equal((caught as InstanceType<typeof ImmutabilityError>).path, 'root.outer.inner');

  /* Cycles terminate rather than recursing forever (defensive, not reachable today). */
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic.self = cyclic;
  deepFreeze(cyclic, 'cyclic');
  assert.equal(Object.isFrozen(cyclic), true);
  assert.equal(Object.isFrozen(cyclic.self), true);
});

/* ════════════════════════════════════════════════════════════════════════
 * E. R13.2 regression — the evidence contract is unchanged
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.3 E-1 SubmissionEvidence remains deeply frozen', async () => {
  const result = await submitVerifiedEnvelope({
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
  });
  assert.equal(result.outcome, 'SUBMISSION_DISABLED', 'no transport is wired, so nothing is submitted');

  const evidence = evidenceOf(result, 'approval');
  assert.equal(Object.isFrozen(evidence), true, 'the evidence object must stay frozen');
  assert.equal(Object.isFrozen(evidence.transaction), true, 'the nested transaction must stay frozen');
  assert.equal(Object.isFrozen(evidence.policy), true, 'the policy verdict must stay frozen');
  assertSealedGraph(evidence.transaction, 'evidence.transaction');
  assertSealedGraph(evidence.policy, 'evidence.policy');

  /* Values are unchanged by the R13.3 seal. */
  assert.equal(evidence.sender, ATLANTIC_SENDER);
  assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(evidence.chainId, ATLANTIC_CHAIN);
  assert.equal(evidence.verification, 'VERIFIED');

  /* The R13.2 mutation guarantee still holds through evidence. */
  assertImmutable(
    'evidence.transaction.chainId',
    () => { (evidence.transaction as unknown as { chainId: bigint }).chainId = 999n; },
    () => evidence.transaction.chainId,
    ATLANTIC_CHAIN,
  );
});

test('R13.3 E-2 evidence still carries the composition\'s own transaction and verdict', async () => {
  /*
   * R13.1's binding: evidence is a VIEW of the pinned composition, not a
   * re-derivation. Compare against an independent evaluation of the same pinned
   * composition; if the seal had forced a copy or a re-verification, these would
   * diverge.
   */
  const { evaluatePolicyForEnvelopePinned } = await import(
    './application/pharos-0x53/policy-evaluation.js'
  );

  const result = await submitVerifiedEnvelope({
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
  });
  const evidence = evidenceOf(result, 'approval');

  const independent = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, POLICY_APPROVE);
  assert.equal(independent.outcome, 'POLICY_EVALUATED');
  if (independent.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(evidence.sender, independent.verification.sender);
  assert.equal(evidence.transactionHash, independent.verification.transactionHash);
  assert.equal(evidence.senderDigest, independent.verification.senderDigest);
  assert.equal(evidence.chainId, independent.verification.transaction.chainId);
  assert.deepEqual(
    evidence.transaction,
    independent.verification.transaction,
    'the carried transaction must still be the composition transaction',
  );
  assert.deepEqual(evidence.policy, independent.policy);

  /* Evidence sender and hash agree with the PRIMITIVE API on the same bytes. */
  const primitive = verified(await verifySenderFromEnvelope(ATLANTIC_ENVELOPE), 'primitive');
  assert.equal(evidence.sender, primitive.sender);
  assert.equal(evidence.transactionHash, primitive.transactionHash);
  assert.equal(evidence.senderDigest, primitive.senderDigest);
});

test('R13.3 E-3 the R13.3 seal reaches the composition path before evidence is built', async () => {
  /*
   * Because `evaluatePolicyForEnvelopePinned` calls the primitive verifier, the
   * transaction it hands to the policy adapter is now sealed by R13.3 - before
   * `sealEvidencePayloads` runs. That makes the evidence-side seal an idempotent
   * re-assertion rather than the only line of defence. This asserts the ordering
   * directly: the composed verification's transaction is already frozen.
   */
  const { evaluatePolicyForEnvelopePinned } = await import(
    './application/pharos-0x53/policy-evaluation.js'
  );

  const composed = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, POLICY_APPROVE);
  assert.equal(composed.outcome, 'POLICY_EVALUATED');
  if (composed.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(
    Object.isFrozen(composed.verification),
    true,
    'the composition must receive an already-sealed VerifiedSender',
  );
  assert.equal(
    Object.isFrozen(composed.verification.transaction),
    true,
    'the transaction handed to the policy adapter must already be frozen',
  );

  /* The adapter still read it successfully: freezing did not break the projection. */
  assert.equal(composed.policy.passed, true, 'the approved verdict must survive the freeze');
});

test('R13.3 E-4 evidence construction still adds no second verification or evaluation', async () => {
  const submission = codeOf('application/pharos-0x53/submission.ts');

  assert.equal(
    count(submission, 'evaluatePolicyForEnvelopePinned('),
    1,
    'the pinned composition must still be invoked exactly once per submission',
  );
  assert.equal(
    /verifySenderFromEnvelope\s*\(/.test(submission),
    false,
    'the evidence boundary must not run a second verification',
  );
  assert.equal(
    /verifySenderFromTransaction\s*\(/.test(submission),
    false,
    'the evidence boundary must not re-verify a transaction',
  );
  assert.equal(
    /structuredClone\s*\(/.test(submission),
    false,
    'evidence must not be built from a structured clone',
  );
});

test('R13.3 E-5 concurrent evaluations never cross-bind, and every result is sealed', async () => {
  type Job =
    | { readonly kind: 'submission'; readonly label: string; readonly result: SubmissionResult }
    | { readonly kind: 'primitive'; readonly label: string; readonly result: SenderVerificationResult };

  const jobs: Array<Promise<Job>> = [];
  for (let index = 0; index < 4; index += 1) {
    jobs.push(
      submitVerifiedEnvelope({
        envelope: ATLANTIC_ENVELOPE,
        policy: POLICY_APPROVE,
        chainId: ATLANTIC_CHAIN_ID,
      }).then((result) => ({ kind: 'submission', label: 'atlantic', result })),
    );
    jobs.push(
      submitVerifiedEnvelope({
        envelope: ACCESS_LIST_ENVELOPE,
        policy: POLICY_GAS_CEILING,
        chainId: ATLANTIC_CHAIN_ID,
      }).then((result) => ({ kind: 'submission', label: 'access-list', result })),
    );
    jobs.push(
      verifySenderFromEnvelope(SPEC_ENVELOPE).then((result) => ({
        kind: 'primitive',
        label: 'spec',
        result,
      })),
    );
  }

  const settled = await Promise.all(jobs);
  for (const job of settled) {
    const { label } = job;
    if (job.kind === 'primitive') {
      const direct = verified(job.result, 'spec');
      assert.equal(Object.isFrozen(direct), true, 'spec: primitive result must be sealed');
      assert.equal(direct.sender, SPEC_SENDER);
      assert.equal(direct.transactionHash, SPEC_TX_HASH);
      continue;
    }

    const evidence = evidenceOf(job.result, label);
    assert.equal(Object.isFrozen(evidence.transaction), true, `${label}: transaction must be frozen`);
    if (label === 'atlantic') {
      assert.equal(evidence.sender, ATLANTIC_SENDER, 'atlantic: no cross-binding');
      assert.equal(evidence.transactionHash, ATLANTIC_TX_HASH);
      assert.equal(evidence.transaction.accessList.length, 0);
    } else {
      assert.equal(evidence.sender, ACCESS_LIST_SENDER, 'access-list: no cross-binding');
      assert.equal(evidence.transactionHash, ACCESS_LIST_TX_HASH);
      assert.equal(evidence.transaction.accessList.length, 1);
      assert.equal(evidence.transaction.accessList[0]!.storageKeys.length, 2);
    }
  }
});
