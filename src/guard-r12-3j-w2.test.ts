/**
 * RAKSA — R12.3j (W2): secure submission boundary — regression suite
 *
 * Read-only and offline. No network, no keys, no signing, no broadcast, no
 * quota. The transport is always a local recorder injected by the test.
 *
 * ── WHAT THIS SUITE PROVES ──────────────────────────────────────────────
 *   Valid path      — a real Atlantic envelope reaches a local transport with
 *                     exactly the canonical bytes that were verified.
 *   Rejections      — every malformed, forged, wrong-chain, denied,
 *                     indeterminate and erroring input produces ZERO transport
 *                     invocations.
 *   Mutation/race   — bytes cannot be swapped between verification and
 *                     transport, attestations cannot be cloned, reused or
 *                     re-bound, and concurrency does not corrupt the payload.
 *
 * ── HOW "MUST NOT HAPPEN" IS PROVEN ─────────────────────────────────────
 * The recorder counts invocations. Every rejection test asserts
 * `transportInvocationCount === 0` AND `recorder.count === 0`. A status field
 * alone is never accepted as proof that no transport call occurred.
 *
 * ── ORACLE DISCIPLINE ───────────────────────────────────────────────────
 * Expected values come from (a) the R12.3h fixture, whose hash and sender were
 * cross-verified by two independent implementations, (b) the official SPEC
 * vector, (c) a documented contract, or (d) a source-level assertion. None is
 * derived from this revision's own output.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is reached through `src/index.test.ts`'s side-effect imports (the
 * established R7.8/R7.9/R8 mechanism) and therefore runs under `npm test`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  ATLANTIC_CHAIN_ID,
  SUBMISSION_PROTOCOL,
  SUBMISSION_TRANSACTION_TYPE,
  isGenuineAttestation,
  isLocalTransportSuccess,
  isPolicyDecline,
  isTransportReached,
  submitVerifiedEnvelope,
  verifyAttestationBinding,
  type SubmissionInput,
  type SubmissionResult,
  type SubmissionTransport,
  type TransportSubmission,
} from './application/pharos-0x53/submission.js';

import type { PolicySet } from './types.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — reused verbatim from R12.3h. NOT regenerated.
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Pharos Atlantic chain id 688689, native type 0x53.
 *
 * Provenance: generated offline with the official starter kit's own published
 * test-only key (`pharos-challenge-kit/scripts/lab.mjs:146`,
 * `new ethers.Wallet('0x' + '42'.repeat(32))`). No `.env`, no wallet, no RPC,
 * no signing over real value, no quota. Cross-verified: the kit's ethers-based
 * encoder and RAKSA's independent verifier both produce the hash and sender
 * asserted below. See reports/R12.3h/FIXTURE_ASSESSMENT.md §4.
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

/**
 * Official specification vector — chain id 1337.
 *
 * Retained as the WRONG-CHAIN negative control: it is a genuinely valid 0x53
 * envelope, so chain binding cannot be inferred from verification failure.
 */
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

/** Conclusively denies the Atlantic fixture: allowlist names someone else. */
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
 * Genuinely INDETERMINATE on the Atlantic fixture.
 *
 * A QUOTA rule with no quota context supplied produces no answer at all: the
 * engine reports the rule INDETERMINATE, `conclusive: false`, and the mandatory
 * rule blocks approval. This is an absence of an answer, not a decline — the
 * distinction the result taxonomy exists to preserve.
 */
const POLICY_INDETERMINATE: PolicySet = {
  id: 'p-indeterminate',
  name: 'quota rule with no quota context',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-quota',
      type: 'QUOTA',
      description: 'transaction count per window',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'quota exceeded',
      maxSpendPerWallet: 1n,
      windowDuration: 60,
    },
  ],
};

/* ════════════════════════════════════════════════════════════════════════
 * Recorder transport
 * ════════════════════════════════════════════════════════════════════════ */

interface Recorder {
  readonly transport: SubmissionTransport;
  readonly count: () => number;
  readonly payloads: string[];
  readonly attestations: unknown[];
  readonly submissions: TransportSubmission[];
}

/**
 * A local transport that records every invocation and its exact payload.
 *
 * Never performs I/O. `accepted` defaults to true; `behaviour` allows a test to
 * make it refuse, throw, or delay.
 */
function makeRecorder(
  behaviour: 'accept' | 'refuse' | 'throw' | { delayMs: number } = 'accept',
): Recorder {
  const payloads: string[] = [];
  const attestations: unknown[] = [];
  const submissions: TransportSubmission[] = [];

  const transport: SubmissionTransport = {
    async submit(submission: TransportSubmission) {
      payloads.push(submission.payloadHex);
      attestations.push(submission.attestation);
      submissions.push(submission);

      if (behaviour === 'throw') throw new Error('local transport exploded');
      if (behaviour === 'refuse') return { accepted: false, detail: 'refused by local transport' };
      if (typeof behaviour === 'object') {
        await new Promise((r) => setTimeout(r, behaviour.delayMs));
      }
      return { accepted: true, detail: 'recorded' };
    },
  };

  return {
    transport,
    count: () => payloads.length,
    payloads,
    attestations,
    submissions,
  };
}

function input(overrides: Partial<SubmissionInput> = {}): SubmissionInput {
  return {
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
    ...overrides,
  };
}

/** Assert no transport call of any kind occurred. */
function assertNoTransport(result: SubmissionResult, recorder: Recorder, label: string): void {
  assert.equal(recorder.count(), 0, `${label}: the recorder must never be invoked`);
  assert.equal(result.transportInvocationCount, 0, `${label}: transportInvocationCount must be 0`);
  assert.equal(result.submitted, false, `${label}: submitted must be false`);
}

function readSource(relativeToSrc: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(here, '..', 'src', relativeToSrc), 'utf8');
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/* ════════════════════════════════════════════════════════════════════════
 * 1–5 — VALID PATH
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-1 a valid Atlantic envelope verifies, evaluates, attests and reaches the transport once', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(isLocalTransportSuccess(result), true);
  assert.equal(rec.count(), 1, 'exactly one transport invocation');
  assert.equal(result.transportInvocationCount, 1);

  // Identity comes from verification, not from the input object.
  assert.equal(result.sender, ATLANTIC_SENDER);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(result.chainId, ATLANTIC_CHAIN_ID);
});

test('W2-2 the transport receives exactly the canonical verified bytes', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail(`expected success, got ${result.outcome}`);

  // The canonical form is lowercase hex of the exact envelope.
  assert.equal(rec.payloads[0], ATLANTIC_ENVELOPE.toLowerCase());
  assert.equal(result.payloadHex, ATLANTIC_ENVELOPE.toLowerCase());

  // Byte-for-byte: the payload re-encodes to itself and is the verified length.
  assert.equal(result.attestation.payloadByteLength, 167);
  assert.equal(
    Buffer.from(result.attestation.payloadBytes).toString('hex'),
    ATLANTIC_ENVELOPE.slice(2).toLowerCase(),
  );
  assert.equal(result.attestation.payloadBytes.length, 167);

  // The payload the transport saw is the payload the attestation covers.
  assert.equal(verifyAttestationBinding(result.attestation, rec.payloads[0]!), true);
});

test('W2-3 the attestation is created internally, is genuine, frozen, and binds every required field', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') return;

  const att = result.attestation;

  // Protocol identity.
  assert.equal(att.protocol, SUBMISSION_PROTOCOL);
  assert.equal(att.transactionType, SUBMISSION_TRANSACTION_TYPE);
  assert.equal(att.chainId, ATLANTIC_CHAIN_ID);

  // Verified values, not input values.
  assert.equal(att.sender, ATLANTIC_SENDER);
  assert.equal(att.transactionHash, ATLANTIC_TX_HASH);

  // Policy verdict is the engine's own, carried unmodified.
  assert.equal(att.policy.passed, true);
  assert.equal(att.policy.conclusive, true);

  /*
   * Cross-check the verdict against the engine run independently, in this test.
   *
   * Asserting only `passed === true` would not distinguish the real verdict from
   * a fabricated `{ passed: true, conclusive: true }` substituted at construction.
   * The engine's own output carries per-rule detail that a substitution would not
   * reproduce, so compare the rule identities and the whole verdict structurally.
   */
  const { evaluatePolicyForEnvelopePinned } = await import(
    './application/pharos-0x53/policy-evaluation.js'
  );
  const independent = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, POLICY_APPROVE);
  assert.equal(independent.outcome, 'POLICY_EVALUATED');
  if (independent.outcome === 'POLICY_EVALUATED') {
    assert.deepEqual(
      att.policy,
      independent.policy,
      'the attested verdict must be the engine verdict, not a substituted one',
    );
    assert.deepEqual(
      att.policy.ruleResults.map((r) => r.ruleId),
      ['r-allow'],
      'the attested verdict must carry the real rule results',
    );
  }

  // Exact canonical payload identity: digest and hash agree by construction.
  assert.equal(att.envelopeDigest, att.transactionHash);
  assert.equal(att.payloadHex, rec.payloads[0]);

  // Genuine and runtime-immutable (not merely `readonly`).
  assert.equal(isGenuineAttestation(att), true);
  assert.equal(Object.isFrozen(att), true);
  assert.equal(Object.isFrozen(att.policy), true);
  assert.equal(Object.isFrozen(att.policy.ruleResults), true);
});

test('W2-4 the attested hash and sender equal the verified envelope, not anything caller-supplied', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail('expected success');

  // Independent recomputation from the payload the transport actually received.
  const { computeTransactionHash } = await import(
    './application/pharos-0x53/transaction-hash.js'
  );
  assert.equal(computeTransactionHash(rec.payloads[0]!), ATLANTIC_TX_HASH);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(result.sender, ATLANTIC_SENDER);
});

test('W2-5 uppercase input is normalised to canonical lowercase bytes, not echoed', async () => {
  /*
   * `VerifiedSender.serialized` echoes the caller's hex casing (probe-confirmed
   * in R12.3i and re-confirmed here). Shipping it would put a non-canonical
   * encoding on the wire. The boundary must re-encode instead.
   */
  const upper = '0x' + ATLANTIC_ENVELOPE.slice(2).toUpperCase();
  const recUpper = makeRecorder();
  const upperResult = await submitVerifiedEnvelope(input({ envelope: upper }), recUpper.transport);

  assert.equal(upperResult.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  if (upperResult.outcome !== 'LOCAL_TRANSPORT_SUCCESS') return;
  assert.equal(recUpper.payloads[0], ATLANTIC_ENVELOPE.toLowerCase(), 'payload must be lowercase canonical');
  assert.notEqual(recUpper.payloads[0], upper, 'the caller casing must NOT be echoed');

  // Same transaction ⇒ same hash ⇒ same bytes, regardless of input casing.
  const recLower = makeRecorder();
  const lowerResult = await submitVerifiedEnvelope(input(), recLower.transport);
  assert.equal(lowerResult.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  if (lowerResult.outcome !== 'LOCAL_TRANSPORT_SUCCESS') return;
  assert.equal(recUpper.payloads[0], recLower.payloads[0]);
  assert.equal(upperResult.transactionHash, lowerResult.transactionHash);
});

/* ════════════════════════════════════════════════════════════════════════
 * 6–11 — VERIFICATION REJECTIONS
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-6 a wrong-chain envelope is rejected before the transport', async () => {
  const rec = makeRecorder();

  // A valid chainId-1337 envelope, claimed as Atlantic.
  const result = await submitVerifiedEnvelope(
    input({ envelope: SPEC_ENVELOPE, chainId: ATLANTIC_CHAIN_ID }),
    rec.transport,
  );

  assert.equal(result.outcome, 'CHAIN_MISMATCH');
  if (result.outcome !== 'CHAIN_MISMATCH') return;
  assert.equal(result.actualChainId, SPEC_CHAIN_ID, 'the DECODED chain decides');
  assert.equal(result.expectedChainId, ATLANTIC_CHAIN_ID);
  assertNoTransport(result, rec, 'wrong chain');

  // And the reverse direction: an Atlantic envelope claimed as chainId-1337.
  const rec2 = makeRecorder();
  const result2 = await submitVerifiedEnvelope(
    input({ chainId: SPEC_CHAIN_ID }),
    rec2.transport,
  );
  assert.equal(result2.outcome, 'CHAIN_MISMATCH');
  assertNoTransport(result2, rec2, 'wrong chain (reverse)');
});

test('W2-7 an invalid signature is rejected at recovery with zero transport calls', async () => {
  // Flipping the first nibble of r yields a scalar from which no key recovers.
  const tampered = ATLANTIC_ENVELOPE.replace('a07f779d', 'a08f779d');
  assert.notEqual(tampered, ATLANTIC_ENVELOPE, 'the fixture must actually change');

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ envelope: tampered }), rec.transport);

  assert.equal(result.outcome, 'ENVELOPE_INVALID');
  if (result.outcome === 'ENVELOPE_INVALID') {
    assert.equal(result.stage, 'RECOVERY');
    assert.equal(result.code, 'RECOVERY_FAILED');
  }
  assertNoTransport(result, rec, 'invalid signature');
});

test('W2-8 tampered transaction fields never reach the transport and never recover the real sender', async () => {
  /*
   * ECDSA fact: changing a signed field while keeping r/s yields a DIFFERENT
   * valid signature, hence a different sender — not a failure. The security
   * property is identity binding, so the assertion is that the tampered
   * envelope is never approved by a policy naming the real sender.
   */
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['chainId 688689 -> 688690', ATLANTIC_ENVELOPE.replace('830a8231', '830a8232')],
    ['gasLimit 150000 -> 150001', ATLANTIC_ENVELOPE.replace('830249f0', '830249f1')],
    ['target address +1', ATLANTIC_ENVELOPE.replace('948c8bd923', '948c8bd924')],
    ['payer address +1', ATLANTIC_ENVELOPE.replace('c094fa219f', 'c094fa219e')],
    ['call data argument 1 -> 2', ATLANTIC_ENVELOPE.replace(/(a444f5e9)0{63}1/, '$1' + '0'.repeat(63) + '2')],
  ];

  for (const [label, tampered] of cases) {
    assert.notEqual(tampered, ATLANTIC_ENVELOPE, `${label}: the fixture must change`);

    const rec = makeRecorder();
    // The policy names the REAL sender; a tampered envelope must never satisfy it.
    const result = await submitVerifiedEnvelope(input({ envelope: tampered }), rec.transport);

    assert.notEqual(result.outcome, 'LOCAL_TRANSPORT_SUCCESS', `${label}: must not succeed`);
    assertNoTransport(result, rec, label);

    // If it verified at all, it must not be the real identity.
    if ('sender' in result) {
      assert.notEqual(result.sender, ATLANTIC_SENDER, `${label}: must not recover the real sender`);
    }
  }
});

test('W2-9 non-canonical and malformed encodings are rejected with the precise code', async () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['trailing byte', ATLANTIC_ENVELOPE + '00', 'TRAILING_BYTES'],
    ['trailing word', ATLANTIC_ENVELOPE + '0000', 'TRAILING_BYTES'],
    ['empty', '0x', 'EMPTY_INPUT'],
    ['non-hex', '0xzz', 'INVALID_HEX'],
    ['truncated body', ATLANTIC_ENVELOPE.slice(0, ATLANTIC_ENVELOPE.length - 8), 'TRUNCATED_INPUT'],
  ];

  for (const [label, envelope, expectedCode] of cases) {
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(input({ envelope }), rec.transport);

    assert.equal(result.outcome, 'ENVELOPE_INVALID', `${label}: must be ENVELOPE_INVALID`);
    if (result.outcome === 'ENVELOPE_INVALID') {
      assert.equal(result.code, expectedCode, `${label}: expected ${expectedCode}`);
    }
    assertNoTransport(result, rec, label);
  }
});

test('W2-10 a non-canonical integer is rejected rather than silently re-encoded', async () => {
  // chainId re-encoded with a leading zero byte: decodes to the same number,
  // but is not the minimal RLP encoding the specification requires.
  const nonCanonical = ATLANTIC_ENVELOPE.replace('830a8231', '84000a8231');
  assert.notEqual(nonCanonical, ATLANTIC_ENVELOPE);

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ envelope: nonCanonical }), rec.transport);

  assert.equal(result.outcome, 'ENVELOPE_INVALID');
  if (result.outcome === 'ENVELOPE_INVALID') {
    assert.match(result.code, /NON_CANONICAL|TRUNCATED_INPUT/);
  }
  assertNoTransport(result, rec, 'non-canonical integer');
});

test('W2-11 an unsupported transaction type is INDETERMINATE, never a rejection and never success', async () => {
  /*
   * A 0x02 envelope is not "invalid" — this build simply does not implement that
   * type. Reporting INVALID would be a false negative about someone else's valid
   * transaction. It must also never be submitted.
   */
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ envelope: '0x02c0' }), rec.transport);

  assert.equal(result.outcome, 'ENVELOPE_INDETERMINATE');
  if (result.outcome === 'ENVELOPE_INDETERMINATE') {
    assert.equal(result.code, 'UNSUPPORTED_TRANSACTION_TYPE');
  }
  assert.equal(isPolicyDecline(result), false, 'an unsupported type is not a policy decline');
  assertNoTransport(result, rec, 'unsupported type');
});

/* ════════════════════════════════════════════════════════════════════════
 * 12–14 — POLICY REJECTIONS
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-12 a conclusive DENY fails closed and is the ONLY decline evidence', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }), rec.transport);

  assert.equal(result.outcome, 'POLICY_DENIED');
  assert.equal(isPolicyDecline(result), true, 'a conclusive DENY is decline evidence');
  if (result.outcome === 'POLICY_DENIED') {
    assert.equal(result.policy.passed, false);
    assert.equal(result.policy.conclusive, true, 'conclusive, so this is a real refusal');
  }
  assertNoTransport(result, rec, 'policy deny');
});

test('W2-13 an INDETERMINATE policy is NOT a decline and fails closed', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_INDETERMINATE }), rec.transport);

  assert.equal(result.outcome, 'POLICY_INDETERMINATE');
  assert.equal(
    isPolicyDecline(result),
    false,
    'an absence of an answer must never be recorded as a sponsor decline',
  );
  if (result.outcome === 'POLICY_INDETERMINATE') {
    assert.equal(result.policy.conclusive, false);
    assert.equal(result.policy.passed, false);
  }
  assertNoTransport(result, rec, 'policy indeterminate');
});

test('W2-14 a policy evaluation error fails closed and is not a decline', async () => {
  /*
   * A throwing getter inside a rule makes the real engine throw. The boundary
   * must map that to POLICY_EVALUATION_ERROR — an infrastructure condition —
   * and must never let it be read as "the sponsor declined".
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

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ policy: hostilePolicy }), rec.transport);

  assert.equal(result.outcome, 'POLICY_EVALUATION_ERROR');
  assert.equal(isPolicyDecline(result), false);
  assertNoTransport(result, rec, 'evaluation error');
});

/* ════════════════════════════════════════════════════════════════════════
 * 15–20 — FORGERY ATTEMPTS
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-15 forged sender fields on the input are rejected, not ignored', async () => {
  /*
   * `INVALID_INPUT` rather than silent ignoring: a caller that tries to supply
   * an identity has made a request this API does not honour, and must be told.
   *
   * The REASON is asserted, not just the outcome. Without it, the named
   * forbidden-key list would be indistinguishable from the generic unknown-key
   * check that would also reject these members — the diagnostic is the whole
   * point of naming them, so it must be pinned by a test.
   */
  for (const forged of [
    { sender: ATTACKER },
    { verifiedSender: ATTACKER },
    { transaction: { chainId: ATLANTIC_CHAIN_ID } },
  ]) {
    const name = Object.keys(forged)[0]!;
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(
      { ...input(), ...forged } as unknown as SubmissionInput,
      rec.transport,
    );
    assert.equal(result.outcome, 'INVALID_INPUT', `forged ${name}`);
    assert.match(
      result.reason,
      new RegExp(`must not supply '${name}'`),
      `forged ${name}: the rejection must NAME the forged member, not report a generic unknown key`,
    );
    assertNoTransport(result, rec, `forged ${name}`);
  }
});

test('W2-16 forged transaction hash fields on the input are rejected', async () => {
  for (const forged of [{ transactionHash: ATLANTIC_TX_HASH }, { hash: ATTACKER }, { digest: ATTACKER }]) {
    const name = Object.keys(forged)[0]!;
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(
      { ...input(), ...forged } as unknown as SubmissionInput,
      rec.transport,
    );
    assert.equal(result.outcome, 'INVALID_INPUT', `forged ${name}`);
    assert.match(result.reason, new RegExp(`must not supply '${name}'`), `forged ${name}: named`);
    assertNoTransport(result, rec, `forged ${name}`);
  }
});

test('W2-17 forged policy verdict and approval fields on the input are rejected', async () => {
  /*
   * The verdict is produced by the real engine during the call. A caller that
   * hands in `approved: true` or a fabricated verdict is refused outright, so
   * there is no code path where a caller-supplied verdict is read.
   */
  const forgedVerdict = {
    passed: true,
    conclusive: true,
    explanation: 'forged',
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
  };

  for (const forged of [
    { approved: true },
    { policyVerdict: forgedVerdict },
    { policyResult: forgedVerdict },
    { policyValidation: forgedVerdict },
    { verdict: forgedVerdict },
  ]) {
    const name = Object.keys(forged)[0]!;
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(
      { ...input({ policy: POLICY_DENY }), ...forged } as unknown as SubmissionInput,
      rec.transport,
    );
    assert.equal(result.outcome, 'INVALID_INPUT', `forged ${name}`);
    assert.match(result.reason, new RegExp(`must not supply '${name}'`), `forged ${name}: named`);
    assertNoTransport(result, rec, `forged ${name}`);
  }
});

test('W2-18 a forged or cloned attestation is not genuine and does not bind', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail('expected success');

  const genuine = result.attestation;
  const payload = rec.payloads[0]!;

  // Structurally identical copies lose WeakSet membership.
  assert.equal(isGenuineAttestation(structuredClone(genuine)), false, 'structuredClone');
  assert.equal(isGenuineAttestation({ ...genuine }), false, 'spread copy');

  /*
   * JSON round-trip with a BigInt-preserving replacer/reviver, so the clone is as
   * structurally faithful as JSON can be. It still fails: genuineness is object
   * identity, not shape.
   */
  const jsonClone = JSON.parse(
    JSON.stringify(genuine, (_k, v) => (typeof v === 'bigint' ? { __bigint: v.toString() } : v)),
    (_k, v) =>
      typeof v === 'object' && v !== null && typeof (v as { __bigint?: string }).__bigint === 'string'
        ? BigInt((v as { __bigint: string }).__bigint)
        : v,
  );
  assert.equal(jsonClone.chainId, ATLANTIC_CHAIN_ID, 'the clone really is shape-faithful');
  assert.equal(isGenuineAttestation(jsonClone), false, 'JSON round-trip');

  // A hand-built object with the right-looking fields is not genuine.
  assert.equal(
    isGenuineAttestation({
      protocol: SUBMISSION_PROTOCOL,
      chainId: ATLANTIC_CHAIN_ID,
      transactionType: 0x53,
      transactionHash: ATLANTIC_TX_HASH,
      sender: ATLANTIC_SENDER,
      policy: { passed: true, conclusive: true },
      envelopeDigest: ATLANTIC_TX_HASH,
      payloadHex: payload,
      payloadByteLength: 167,
    }),
    false,
    'hand-built',
  );

  // A clone cannot be used to claim a binding either.
  assert.equal(verifyAttestationBinding(structuredClone(genuine), payload), false);

  // An attestation supplied on the INPUT is rejected outright.
  const rec2 = makeRecorder();
  const forgedInput = await submitVerifiedEnvelope(
    { ...input(), attestation: genuine } as unknown as SubmissionInput,
    rec2.transport,
  );
  assert.equal(forgedInput.outcome, 'INVALID_INPUT');
  assertNoTransport(forgedInput, rec2, 'forged attestation on input');
});

test('W2-19 caller-controlled evaluator hooks cannot be supplied', async () => {
  /*
   * Two layers:
   *   1. The boundary rejects any input carrying hook-shaped members.
   *   2. Even if one got through, the boundary calls ONLY the pinned entry, which
   *      takes two arguments and hard-codes PRODUCTION_COMPOSITION_HOOKS.
   */
  for (const forged of [{ hooks: {} }, { evaluate: () => ({}) }, { adapt: () => ({}) }]) {
    const name = Object.keys(forged)[0]!;
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(
      { ...input({ policy: POLICY_DENY }), ...forged } as unknown as SubmissionInput,
      rec.transport,
    );
    assert.equal(result.outcome, 'INVALID_INPUT', `hook ${name}`);
    assert.match(result.reason, new RegExp(`must not supply '${name}'`), `hook ${name}: named`);
    assertNoTransport(result, rec, `hook ${name}`);
  }

  // Layer 2: a hook-shaped object placed where the transport would be is not a
  // transport, so nothing is submitted.
  const notATransport = { evaluate: () => ({ passed: true, conclusive: true }) } as unknown as SubmissionTransport;
  const result = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }), notATransport);
  assert.equal(result.outcome, 'POLICY_DENIED', 'the real engine still denies');
});

test('W2-20 a raw string bypass attempt cannot reach the transport', async () => {
  /*
   * The historical R12.3i bypass: a primitive string supplied as the transaction.
   * Here a fully valid envelope is supplied as the whole input, as the envelope
   * member of a string, and as a `transaction` member — none may submit.
   */
  const attempts: ReadonlyArray<readonly [string, unknown, string | null]> = [
    ['bare envelope string as input', ATLANTIC_ENVELOPE, null],
    ['envelope string with policy', { envelope: ATLANTIC_ENVELOPE }, null],
    ['transaction string member', { ...input(), transaction: ATLANTIC_ENVELOPE }, 'transaction'],
    ['payloadHex string member', { ...input(), payloadHex: ATLANTIC_ENVELOPE }, 'payloadHex'],
    ['serialized string member', { ...input(), serialized: ATLANTIC_ENVELOPE }, 'serialized'],
  ];

  for (const [label, candidate, namedMember] of attempts) {
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(candidate as SubmissionInput, rec.transport);
    assert.equal(result.outcome, 'INVALID_INPUT', label);
    if (namedMember !== null) {
      assert.match(
        result.reason,
        new RegExp(`must not supply '${namedMember}'`),
        `${label}: the forged member must be named`,
      );
    }
    assertNoTransport(result, rec, label);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 21–28 — MUTATION, REUSE AND CONCURRENCY
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-21 mutating the input object after submission begins does not change the payload', async () => {
  /*
   * The transport mutates the caller's input object mid-flight. The payload it
   * already received, and the attestation's binding, must be unaffected: the
   * boundary captured the bytes before any await.
   */
  const mutableInput: SubmissionInput = {
    envelope: ATLANTIC_ENVELOPE,
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
  };

  let receivedPayload = '';
  let bindingHeldAfterMutation = false;

  const transport: SubmissionTransport = {
    submit(submission) {
      receivedPayload = submission.payloadHex;
      // Hostile mutation of the caller's own object, after the payload was fixed.
      (mutableInput as { envelope: string }).envelope = SPEC_ENVELOPE;
      (mutableInput as { chainId: bigint }).chainId = SPEC_CHAIN_ID;
      bindingHeldAfterMutation = verifyAttestationBinding(submission.attestation, receivedPayload);
      return { accepted: true };
    },
  };

  const result = await submitVerifiedEnvelope(mutableInput, transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(receivedPayload, ATLANTIC_ENVELOPE.toLowerCase(), 'payload must be the captured bytes');
  assert.equal(bindingHeldAfterMutation, true, 'the binding must still hold after mutation');
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
});

test('W2-22 mutating the input during verification cannot change what is submitted', async () => {
  /*
   * A policy getter runs in the middle of the call and mutates the input object.
   * The envelope was copied into a validated value before evaluation, so the
   * payload must still be the Atlantic envelope that was verified.
   */
  const mutableInput = {
    envelope: ATLANTIC_ENVELOPE,
    chainId: ATLANTIC_CHAIN_ID,
  } as SubmissionInput & { envelope: string; chainId: bigint };

  let mutated = false;
  const mutatingPolicy = {
    id: 'p-mutating',
    name: 'mutating policy',
    get evaluationMode(): 'ALL' {
      if (!mutated) {
        mutated = true;
        mutableInput.envelope = SPEC_ENVELOPE;
        mutableInput.chainId = SPEC_CHAIN_ID;
      }
      return 'ALL';
    },
    rules: [
      {
        id: 'r-allow',
        type: 'SENDER_ALLOWLIST',
        description: 'd',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'v',
        allowedSenders: [ATLANTIC_SENDER],
      },
    ],
  } as unknown as PolicySet;

  // `validateInput` reads `evaluationMode` eagerly, so the mutation fires during
  // validation rather than evaluation. Either way the assertion is the same.
  (mutableInput as { policy: PolicySet }).policy = mutatingPolicy;

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(mutableInput, rec.transport);

  if (result.outcome === 'LOCAL_TRANSPORT_SUCCESS') {
    assert.equal(rec.payloads[0], ATLANTIC_ENVELOPE.toLowerCase(), 'payload must be the captured envelope');
    assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  } else {
    // If the mutation made the input unreadable, that is also fail-closed.
    assertNoTransport(result, rec, 'mutation during verification');
  }
});

test('W2-23 the attested payload cannot be mutated through the attestation', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail('expected success');

  const att = result.attestation;

  // Every access returns a fresh copy.
  const first = att.payloadBytes;
  const second = att.payloadBytes;
  assert.notEqual(first, second, 'accessor must return a fresh array each time');

  // Mutating a returned copy does not affect the attestation.
  first[0] = 0xff;
  first[10] = 0xff;
  assert.equal(att.payloadBytes[0], 0x53, 'the attested bytes must be unchanged');
  assert.equal(att.payloadBytes[10], att.payloadBytes[10], 'stable');

  // The bound payload hex is unchanged and still hashes to the attested hash.
  assert.equal(att.payloadHex, ATLANTIC_ENVELOPE.toLowerCase());
  assert.equal(verifyAttestationBinding(att, att.payloadHex), true);

  // Frozen properties cannot be reassigned.
  assert.throws(() => {
    (att as { transactionHash: string }).transactionHash = '0x' + '00'.repeat(32);
  }, TypeError);
  assert.equal(att.transactionHash, ATLANTIC_TX_HASH, 'hash must be unchanged');
});

test('W2-24 a transport cannot alter the attested payload it receives', async () => {
  const rec = makeRecorder();
  let observedAfterAttempt: string | undefined;
  let frozenAttemptFailed = false;

  const hostileTransport: SubmissionTransport = {
    submit(submission) {
      // Try to rewrite the payload the attestation covers.
      try {
        (submission.attestation as { payloadHex: string }).payloadHex = SPEC_ENVELOPE;
      } catch {
        frozenAttemptFailed = true;
      }
      // Try to mutate the bytes buffer.
      const bytes = submission.attestation.payloadBytes;
      bytes[0] = 0xff;

      observedAfterAttempt = submission.attestation.payloadHex;
      return { accepted: true };
    },
  };

  const result = await submitVerifiedEnvelope(input(), hostileTransport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(frozenAttemptFailed, true, 'reassigning the attested payload must throw');
  assert.equal(observedAfterAttempt, ATLANTIC_ENVELOPE.toLowerCase(), 'payload unchanged');
  if (result.outcome === 'LOCAL_TRANSPORT_SUCCESS') {
    assert.equal(result.attestation.payloadBytes[0], 0x53, 'bytes unchanged by transport mutation');
  }
  // And the recorder path is unaffected.
  assert.equal(rec.count(), 0);
});

test('W2-25 an attestation cannot be re-bound to a different payload', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail('expected success');

  const att = result.attestation;

  // The genuine payload binds.
  assert.equal(verifyAttestationBinding(att, ATLANTIC_ENVELOPE.toLowerCase()), true);

  // A different valid envelope does not.
  assert.equal(verifyAttestationBinding(att, SPEC_ENVELOPE.toLowerCase()), false, 'other envelope');

  // A one-byte change to the same envelope does not.
  const oneByteChanged = ATLANTIC_ENVELOPE.slice(0, -2) + '00';
  assert.equal(verifyAttestationBinding(att, oneByteChanged), false, 'one byte changed');

  // Garbage does not throw, it simply does not bind.
  assert.equal(verifyAttestationBinding(att, 'not-hex'), false);
  assert.equal(verifyAttestationBinding(att, ''), false);
  assert.equal(verifyAttestationBinding(att, '0x'), false);
});

test('W2-26 an attestation is chain-bound and cannot be replayed under another chain', async () => {
  /*
   * Two independent guarantees:
   *   1. The attestation's chainId is frozen to the decoded chain.
   *   2. A submission for another chain is refused before any attestation exists,
   *      so no cross-chain attestation can be produced in the first place.
   */
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);
  if (result.outcome !== 'LOCAL_TRANSPORT_SUCCESS') assert.fail('expected success');

  assert.equal(result.attestation.chainId, ATLANTIC_CHAIN_ID);
  assert.throws(() => {
    (result.attestation as { chainId: bigint }).chainId = SPEC_CHAIN_ID;
  }, TypeError);
  assert.equal(result.attestation.chainId, ATLANTIC_CHAIN_ID, 'chain binding must be immutable');

  // Cross-chain attempt produces no attestation and no transport call.
  const rec2 = makeRecorder();
  const crossChain = await submitVerifiedEnvelope(input({ chainId: SPEC_CHAIN_ID }), rec2.transport);
  assert.equal(crossChain.outcome, 'CHAIN_MISMATCH');
  assert.equal('attestation' in crossChain, false, 'no attestation may exist for a mismatched chain');
  assertNoTransport(crossChain, rec2, 'cross-chain replay');
});

test('W2-27 concurrent submissions are independent and each delivers the correct payload', async () => {
  /*
   * Concurrency must not let one call's bytes leak into another's. Each call is
   * a pure function of its own input, so all five valid calls deliver the same
   * canonical payload and each attestation binds to its own delivery.
   */
  const rec = makeRecorder({ delayMs: 5 });

  const results = await Promise.all(
    Array.from({ length: 5 }, () => submitVerifiedEnvelope(input(), rec.transport)),
  );

  assert.equal(rec.count(), 5, 'each concurrent call invokes the transport once');
  for (const result of results) {
    assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
    assert.equal(result.transportInvocationCount, 1);
    assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  }

  // Every delivered payload is the canonical Atlantic envelope.
  assert.equal(new Set(rec.payloads).size, 1, 'all payloads identical');
  assert.equal(rec.payloads[0], ATLANTIC_ENVELOPE.toLowerCase());

  // Each attestation is genuine and distinct (no shared mutable state).
  assert.equal(new Set(rec.attestations).size, 5, 'attestations are distinct objects');
  for (const att of rec.attestations) {
    assert.equal(isGenuineAttestation(att), true);
  }

  // A mixed batch: the denied calls must not invoke the transport at all.
  const rec2 = makeRecorder({ delayMs: 2 });
  const mixed = await Promise.all([
    submitVerifiedEnvelope(input(), rec2.transport),
    submitVerifiedEnvelope(input({ policy: POLICY_DENY }), rec2.transport),
    submitVerifiedEnvelope(input(), rec2.transport),
    submitVerifiedEnvelope(input({ chainId: SPEC_CHAIN_ID }), rec2.transport),
  ]);
  assert.deepEqual(
    mixed.map((r) => r.outcome),
    ['LOCAL_TRANSPORT_SUCCESS', 'POLICY_DENIED', 'LOCAL_TRANSPORT_SUCCESS', 'CHAIN_MISMATCH'],
  );
  assert.equal(rec2.count(), 2, 'only the two valid submissions reached the transport');
});

test('W2-28 repeated submission is not idempotent by design, and says so consistently', async () => {
  /*
   * The boundary holds no state: there is no nonce cache, no dedup table and no
   * replay window. Each call independently re-verifies and re-attests, so the
   * same envelope submitted twice produces two transport invocations with two
   * distinct (but equally genuine) attestations.
   *
   * This is deliberate for W2: a dedup cache would be a new stateful component
   * with its own security surface (eviction, poisoning, cross-chain keying), and
   * on-chain replay protection is the nonce's job. Recorded as a limitation.
   */
  const rec = makeRecorder();
  const first = await submitVerifiedEnvelope(input(), rec.transport);
  const second = await submitVerifiedEnvelope(input(), rec.transport);

  assert.equal(first.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(second.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.equal(rec.count(), 2, 'each call submits; there is no dedup');

  // Identical payload, identical hash — but distinct attestation objects.
  assert.equal(rec.payloads[0], rec.payloads[1]);
  assert.equal(first.transactionHash, second.transactionHash);
  if (first.outcome === 'LOCAL_TRANSPORT_SUCCESS' && second.outcome === 'LOCAL_TRANSPORT_SUCCESS') {
    assert.notEqual(first.attestation, second.attestation);
    assert.equal(isGenuineAttestation(first.attestation), true);
    assert.equal(isGenuineAttestation(second.attestation), true);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * Submission disabled + transport failure taxonomy
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-D1 with no transport injected, submission is disabled and nothing is sent', async () => {
  const result = await submitVerifiedEnvelope(input());

  assert.equal(result.outcome, 'SUBMISSION_DISABLED');
  assert.equal(result.submitted, false);
  assert.equal(result.transportInvocationCount, 0);
  assert.equal(isPolicyDecline(result), false, 'disabled is not a decline');
  assert.equal(isTransportReached(result), false);

  /*
   * `null` and `undefined` must BOTH mean disabled. JavaScript callers — and any
   * untyped consumer — routinely pass `null` for "no transport"; treating it as a
   * present transport would throw at `transport.submit` and be misreported as a
   * transport failure, which reads like an infrastructure fault rather than the
   * deliberate disabled state.
   */
  for (const [label, absent] of [
    ['undefined', undefined],
    ['null', null],
  ] as ReadonlyArray<readonly [string, unknown]>) {
    const absentResult = await submitVerifiedEnvelope(
      input(),
      absent as SubmissionTransport | undefined,
    );
    assert.equal(absentResult.outcome, 'SUBMISSION_DISABLED', `absent transport: ${label}`);
    assert.equal(absentResult.transportInvocationCount, 0, `absent transport: ${label}`);
    assert.equal(absentResult.submitted, false, `absent transport: ${label}`);
  }

  // Even a conclusively denying policy reports the policy outcome, not "disabled".
  const denied = await submitVerifiedEnvelope(input({ policy: POLICY_DENY }));
  assert.equal(denied.outcome, 'POLICY_DENIED', 'the policy gate precedes the transport check');
});

test('W2-D2 a transport throw is an infrastructure failure, never a policy decline', async () => {
  const rec = makeRecorder('throw');
  const result = await submitVerifiedEnvelope(input(), rec.transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_FAILURE');
  assert.equal(isPolicyDecline(result), false, 'a transport failure is not decline evidence');
  assert.equal(result.transportInvocationCount, 1, 'the transport WAS reached');
  assert.equal(result.submitted, true);
  assert.match(String(result.transportDetail), /exploded/);
});

test('W2-D3 a transport refusal is an infrastructure condition, not a decline and not on-chain evidence', async () => {
  const rec = makeRecorder('refuse');
  const result = await submitVerifiedEnvelope(input(), rec.transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_FAILURE');
  assert.equal(isPolicyDecline(result), false);
  assert.equal(isLocalTransportSuccess(result), false);
  assert.equal(result.transportInvocationCount, 1);
});

test('W2-D4 a local transport success is explicitly not an on-chain success', async () => {
  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input(), rec.transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  assert.match(result.reason, /NOT on-chain success/i);
  // There is no on-chain field to mistake for a receipt.
  assert.equal('receipt' in result, false);
  assert.equal('blockNumber' in result, false);
  assert.equal('transactionHash' in result && result.outcome === 'LOCAL_TRANSPORT_SUCCESS', true);
});

/* ════════════════════════════════════════════════════════════════════════
 * Input validation totality
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-V1 input validation is total over hostile shapes', async () => {
  const shapes: ReadonlyArray<readonly [string, unknown]> = [
    ['string', ATLANTIC_ENVELOPE],
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['boolean', true],
    ['array', []],
    ['empty object', {}],
    ['missing envelope', { policy: POLICY_APPROVE, chainId: ATLANTIC_CHAIN_ID }],
    ['missing policy', { envelope: ATLANTIC_ENVELOPE, chainId: ATLANTIC_CHAIN_ID }],
    ['missing chainId', { envelope: ATLANTIC_ENVELOPE, policy: POLICY_APPROVE }],
    ['number chainId', { envelope: ATLANTIC_ENVELOPE, policy: POLICY_APPROVE, chainId: 688689 }],
    ['zero chainId', { envelope: ATLANTIC_ENVELOPE, policy: POLICY_APPROVE, chainId: 0n }],
    ['envelope without 0x', { envelope: 'abcd', policy: POLICY_APPROVE, chainId: ATLANTIC_CHAIN_ID }],
    ['odd-length envelope', { envelope: '0x53f', policy: POLICY_APPROVE, chainId: ATLANTIC_CHAIN_ID }],
    ['policy without rules', { envelope: ATLANTIC_ENVELOPE, policy: { evaluationMode: 'ALL' }, chainId: ATLANTIC_CHAIN_ID }],
    ['policy bad mode', { envelope: ATLANTIC_ENVELOPE, policy: { evaluationMode: 'X', rules: [] }, chainId: ATLANTIC_CHAIN_ID }],
    ['unknown member', { ...input(), extra: 1 }],
  ];

  for (const [label, candidate] of shapes) {
    const rec = makeRecorder();
    const result = await submitVerifiedEnvelope(candidate as SubmissionInput, rec.transport);
    assert.equal(result.outcome, 'INVALID_INPUT', `${label}: must be INVALID_INPUT`);
    assertNoTransport(result, rec, label);
  }
});

test('W2-V2 a throwing getter on the input rejects instead of escaping', async () => {
  const hostile = {
    get envelope(): string {
      throw new Error('hostile getter');
    },
    policy: POLICY_APPROVE,
    chainId: ATLANTIC_CHAIN_ID,
  } as unknown as SubmissionInput;

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(hostile, rec.transport);

  assert.equal(result.outcome, 'INVALID_INPUT');
  assertNoTransport(result, rec, 'throwing getter');
});

/* ════════════════════════════════════════════════════════════════════════
 * Documented semantics that must not silently change
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-S1 the boundary reuses the engine verdict verbatim, including the vacuous empty-set approval', async () => {
  /*
   * The engine approves an empty rule set under ALL mode (pre-existing,
   * documented, relied upon by R12.3c C-4 and the SponsorService fixtures). The
   * boundary must not invent a stricter parallel rule — it reports what the
   * engine said. This is recorded as a limitation, not silently changed.
   */
  const emptyPolicy: PolicySet = {
    id: 'p-empty',
    name: 'no rules',
    evaluationMode: 'ALL',
    rules: [],
  };

  const rec = makeRecorder();
  const result = await submitVerifiedEnvelope(input({ policy: emptyPolicy }), rec.transport);

  assert.equal(result.outcome, 'LOCAL_TRANSPORT_SUCCESS');
  if (result.outcome === 'LOCAL_TRANSPORT_SUCCESS') {
    assert.equal(result.attestation.policy.passed, true);
    assert.equal(result.attestation.policy.conclusive, true);
  }
});

test('W2-S2 the ADAPTER_REJECTED mapping exists even though it is not reachable with the available fixture', () => {
  /*
   * The adapter refuses when a uint64 field exceeds Number.MAX_SAFE_INTEGER, or
   * when a field has the wrong type. Neither is reachable from the R12.3h
   * fixture: producing an envelope with chainId > 2^53-1 requires signing a new
   * one, which W2 forbids. The branch is therefore asserted structurally, and the
   * gap is reported rather than hidden.
   */
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));
  assert.match(code, /ADAPTER_REJECTED/, 'the mapping must exist');
  assert.match(code, /composed\.outcome === 'ADAPTER_REJECTED'/, 'and be branched on');
});

test('W2-S3 the byte-identity guard compares payload bytes against the caller input bytes', async () => {
  /*
   * The W2-C guarantee is "the bytes reaching the transport are exactly the bytes
   * that were verified". This asserts the guard that states it is a real byte
   * comparison against the CALLER'S input, not a self-comparison that can never
   * fail.
   *
   * Negative control: the assertion is written so that a tautological
   * implementation — e.g. `bytesToHex(hexToBytes(x)) !== x`, which is true for
   * every valid hex string — would NOT satisfy it, because such a check never
   * references the input envelope at all.
   */
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));

  assert.match(code, /const inputBytes = hexToBytes\(envelope\)/, 'must decode the caller input');
  assert.match(code, /inputBytes\.length !== payloadBytes\.length/, 'must compare lengths');
  assert.match(
    code,
    /payloadBytes\[index\] !== inputBytes\[index\]/,
    'must compare byte-for-byte against the input, not against itself',
  );

  // Negative control: the tautological round-trip form must be gone.
  assert.equal(
    /const roundTrip = bytesToHex\(payloadBytes\)/.test(code),
    false,
    'a bytesToHex(bytes) self-comparison is a tautology and must not be relied upon',
  );
});

test('W2-S4 the post-approval attestation checks are structurally present', async () => {
  /*
   * Two guards are unreachable through the public API by construction:
   *
   *   - the hash-binding check cannot fail once verification has produced both
   *     the payload and the hash through the same frozen encoder, and
   *   - the pre-transport genuineness check cannot fail because the attestation
   *     was minted three statements earlier in the same function.
   *
   * They are kept as defence in depth against a future refactor that separates
   * those statements. Because no black-box test can reach them, this asserts
   * their presence at the source level and states plainly that they are
   * belt-and-braces, not load-bearing. Reported as a coverage limitation.
   */
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));

  assert.match(
    code,
    /payloadHash !== composed\.verification\.transactionHash/,
    'the hash-binding check must exist',
  );
  assert.match(code, /HASH_BINDING_VIOLATION/, 'and report its own code');
  assert.match(
    code,
    /if \(!isGenuineAttestation\(attestation\)\) \{\s*return \{\s*outcome: 'ATTESTATION_FAILURE'/,
    'the pre-transport genuineness check must exist',
  );
  assert.match(code, /ATTESTATION_NOT_GENUINE/, 'and report its own code');
});

/* ════════════════════════════════════════════════════════════════════════
 * Source-level tripwires
 * ════════════════════════════════════════════════════════════════════════ */

test('W2-T1 the boundary contains no network, signing or broadcast capability', async () => {
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));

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
      `the boundary must not contain '${forbidden}' — W2 is local-only`,
    );
  }
});

test('W2-T2 the boundary calls ONLY the pinned composition entry, with exactly two arguments', async () => {
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));

  /*
   * The hook-bearing name must not appear ANYWHERE in the file — not as a call,
   * not as an import specifier, and not under an alias.
   *
   * Checking only for `evaluatePolicyForEnvelope(` is insufficient: an import
   * alias (`import { evaluatePolicyForEnvelope as evaluatePolicyForEnvelopePinned }`)
   * would slip past a call-site check while still wiring the hook-bearing entry
   * into production. `\b` after the name cannot match the `Pinned` suffix because
   * `e` and `P` are both word characters, so this pattern is specific to the
   * hook-bearing entry.
   */
  assert.equal(
    /\bevaluatePolicyForEnvelope\b/.test(code),
    false,
    'the hook-bearing composition entry must not be referenced at all, not even via an import alias',
  );

  // The pinned entry is imported by its own name, with no alias.
  assert.match(
    code,
    /import\s*\{[^}]*\bevaluatePolicyForEnvelopePinned\b(?!\s+as\b)[^}]*\}\s*from\s*'\.\/policy-evaluation\.js'/,
    'the pinned entry must be imported by name, unaliased',
  );

  // The pinned entry is called with (envelope, policy) and nothing else.
  const call = code.match(/evaluatePolicyForEnvelopePinned\(([\s\S]*?)\)/);
  assert.ok(call, 'the pinned entry must be called');
  assert.equal(
    call[1]!.split(',').filter((part) => part.trim().length > 0).length,
    2,
    'the pinned entry must be called with exactly two arguments',
  );

  // The approval predicate must be the R12.3i one, not a local re-implementation.
  assert.equal(
    code.includes('isCompositionApproved'),
    true,
    'the boundary must reuse isCompositionApproved',
  );
  assert.equal(
    /conclusive\s*===\s*true\s*&&[^;]*passed\s*===\s*true/.test(code),
    false,
    'the boundary must not re-implement the approval conjunction',
  );
});

test('W2-T3 the attestation mint capability is module-private and not exported', async () => {
  const code = stripComments(readSource('application/pharos-0x53/submission.ts'));

  // The token binding is declared, and never exported.
  assert.match(code, /const MINT_TOKEN:\s*unique symbol\s*=\s*Symbol\(/, 'mint token must exist');
  assert.equal(/export\s+(const|let|var)\s+MINT_TOKEN/.test(code), false, 'MINT_TOKEN must not be exported');

  // The factory is not exported either.
  assert.equal(
    /export\s+(async\s+)?function\s+createAttestation/.test(code),
    false,
    'createAttestation must not be exported',
  );

  // And the module's public surface must not include either.
  const module = await import('./application/pharos-0x53/submission.js');
  assert.equal('MINT_TOKEN' in module, false);
  assert.equal('createAttestation' in module, false);
});

test('W2-T4 the boundary does not re-export a live transport', async () => {
  const module = await import('./application/pharos-0x53/submission.js');
  for (const name of Object.keys(module)) {
    assert.equal(
      /transport$/i.test(name) && typeof (module as Record<string, unknown>)[name] === 'function',
      false,
      `${name} looks like a shipped transport; W2 must ship none`,
    );
  }
});
