/**
 * RAKSA — R12.3a DIFFERENTIAL CROSS-VALIDATION (validation-only)
 *
 * Compares the R12.2 adapter (`src/application/pharos-0x53/`) against
 * independently sourced expected values.
 *
 * ── ORACLE DISCIPLINE: RAKSA IS NEVER ITS OWN ORACLE ────────────────────
 * Every expected value in this file comes from one of three independent tiers:
 *
 *   TIER 1 — PUBLISHED CONSTANT
 *     Transcribed verbatim from the official specification's §Test Cases
 *     (PharosNetwork/pharos-proposal@64682a4, proposals/sponsored_transaction.md)
 *     or from the reference starter kit's published behaviour
 *     (code-tsao/pharos-sponsored-tx-challenge-starter-kit@9e5d8d6, lib/sponsored_tx.js).
 *
 *   TIER 2 — INDEPENDENT REIMPLEMENTATION
 *     `r12-3a-reference.ts` — own RLP, own digests, own recovery, built on
 *     @noble/hashes + @noble/curves (a different crypto stack from RAKSA's
 *     `viem`), importing no RAKSA module.
 *
 *   TIER 3 — DERIVED FROM A PUBLISHED RULE
 *     Where a test asserts "must be rejected", the violated rule is quoted from
 *     the SPEC or the RLP specification. No expected value is invented.
 *
 * RAKSA's output is compared against these, never used to define them.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and enumerates test paths, so this suite is not in
 * `npm test`. Run explicitly:
 *
 *     npx tsc && node --test dist/application/pharos-0x53/r12-3a-differential.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/* ── Subject under test: the R12.2 adapter ─────────────────────────────── */
import {
  FIELD_COUNT,
  RlpDecodeError,
  TransactionDecodeError,
  assertCanonicalRoundTrip,
  computeTransactionHash,
  computeTransactionHashOf,
  decodeNativeSponsoredTransaction,
  decodeRlp,
  hexToBytes,
  isVerified,
  verifySenderFromEnvelope,
} from './index.js';
import { computeSenderDigest } from '../native-sponsored-transaction/digests.js';

/* ── Tier 2: independent oracle ────────────────────────────────────────── */
import {
  REF_HALF_N,
  REF_OFFICIAL_FIXTURE,
  REF_SECP256K1_N,
  cat,
  refPayerDigest,
  refRecoverSender,
  refSenderDigest,
  refSerialize,
  refTransactionHash,
  rlpDecode,
  rlpEncode,
  toHex,
} from './r12-3a-reference.js';
import type { RefValue } from './r12-3a-reference.js';

/* ════════════════════════════════════════════════════════════════════════
 * TIER 1 — OFFICIAL EXPECTED CONSTANTS
 *
 * Source : PharosNetwork/pharos-proposal@64682a4369f17d061ebabb3bc8e3eddc4a39bb46
 * File   : proposals/sponsored_transaction.md
 * Section: "Test Cases" → final vector block
 *
 * Independently corroborated by:
 *   code-tsao/pharos-sponsored-tx-challenge-starter-kit@9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d
 *   lib/sponsored_tx.js → decodeSponsoredTransaction() returns
 *   `hash: ethers.keccak256(bytes)` and recovers via `ethers.recoverAddress`.
 * ════════════════════════════════════════════════════════════════════════ */

/** SPEC §Test Cases: `signed_transaction` (verbatim, one line). */
const SPEC_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** SPEC §Test Cases: `transaction_hash`. */
const SPEC_TRANSACTION_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

/** SPEC §Test Cases: `sender_digest`. */
const SPEC_SENDER_DIGEST =
  '0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761';

/** SPEC §Test Cases: `payer_digest`. */
const SPEC_PAYER_DIGEST =
  '0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143';

/** SPEC §Test Cases: `sender`. */
const SPEC_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';

/** SPEC §Test Cases: `payer`. */
const SPEC_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508';

/** SPEC §Test Cases: `payer_data`. */
const SPEC_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a97868' +
  '13be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';

/** SPEC §Test Cases: `r` and `s` of the sender signature. */
const SPEC_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0';
const SPEC_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/**
 * SPEC §Test Cases: the remaining scalar fields, stated as `key = value` lines
 * in the same block. Transcribed, not inferred.
 */
const SPEC_FIELDS = {
  chainId: 1337n,
  nonce: 0n,
  maxPriorityFeePerGas: 1n,
  maxFeePerGas: 10n,
  gasLimit: 50000n,
  to: null,
  value: 0n,
  data: '0x6000',
  yParity: 1,
} as const;

/* ════════════════════════════════════════════════════════════════════════
 * HELPERS
 * ════════════════════════════════════════════════════════════════════════ */

/** Prefix a `0x53` type byte onto an RLP payload. */
function cat53(payload: Uint8Array): Uint8Array {
  return cat([Uint8Array.of(0x53), payload]);
}

/**
 * Decode the SPEC envelope with the Tier-2 decoder and return the 14 fields as
 * a mutable value tree. Mutations are applied here and re-encoded, so no
 * malformed input is ever produced by RAKSA's own encoder.
 */
function specFields(): RefValue[] {
  const decoded = rlpDecode(hexToBytes(SPEC_SIGNED_TRANSACTION).subarray(1));
  assert.ok(Array.isArray(decoded), 'payload must be an RLP list');
  return [...(decoded as readonly RefValue[])];
}

/** Re-encode a mutated field list into a `0x53` envelope. */
function envelopeFromFields(fields: readonly unknown[]): string {
  return toHex(cat53(rlpEncode(fields as never)));
}

/** Bytes of a decoded leaf. */
function leaf(value: unknown): Uint8Array {
  assert.ok(value instanceof Uint8Array, 'expected a byte-string leaf');
  return value;
}

/* ════════════════════════════════════════════════════════════════════════
 * INDEPENDENCE SELF-CHECK
 *
 * The claim "this oracle does not depend on RAKSA" is mechanically verified
 * rather than asserted: the reference module's own source is read and scanned
 * for any RAKSA import.
 * ════════════════════════════════════════════════════════════════════════ */

test('IND-1 the Tier-2 oracle imports no RAKSA module', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  // `here` is dist/application/pharos-0x53 → three levels up is the repo root.
  const sourcePath = resolve(here, '../../../src/application/pharos-0x53/r12-3a-reference.ts');
  const source = readFileSync(sourcePath, 'utf8');

  const specifiers = [...source.matchAll(/from\s*'([^']+)'/g)]
    .map((match) => match[1])
    .filter((value): value is string => typeof value === 'string');

  assert.ok(specifiers.length > 0, 'reference module should have imports');

  for (const specifier of specifiers) {
    assert.equal(
      specifier.includes('pharos-0x53'),
      false,
      `oracle must not import the module under test, found: ${specifier}`,
    );
    assert.equal(
      specifier.includes('native-sponsored-transaction'),
      false,
      `oracle must not import frozen RAKSA primitives, found: ${specifier}`,
    );
  }

  // And it must use a different crypto stack than the subject (viem).
  assert.equal(
    specifiers.some((value) => value.startsWith('@noble/')),
    true,
    'oracle should use @noble, not viem',
  );
  assert.equal(
    specifiers.some((value) => value === 'viem' || value.startsWith('viem/')),
    false,
    'oracle must not use viem',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * A. ENVELOPE DECODING — all 14 fields, independently compared
 * ════════════════════════════════════════════════════════════════════════ */

test('A-1 type byte is 0x53 per SPEC §Parameters', () => {
  assert.equal(hexToBytes(SPEC_SIGNED_TRANSACTION)[0], 0x53);
});

test('A-2 RAKSA decodes all 14 fields to the SPEC values', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);

  // Fields 0..4 — uint64 scalars.
  assert.equal(tx.chainId, SPEC_FIELDS.chainId, 'field 0 chain_id');
  assert.equal(tx.nonce, SPEC_FIELDS.nonce, 'field 1 nonce');
  assert.equal(
    tx.maxPriorityFeePerGas,
    SPEC_FIELDS.maxPriorityFeePerGas,
    'field 2 max_priority_fee_per_gas',
  );
  assert.equal(tx.maxFeePerGas, SPEC_FIELDS.maxFeePerGas, 'field 3 max_fee_per_gas');
  assert.equal(tx.gasLimit, SPEC_FIELDS.gasLimit, 'field 4 gas_limit');

  // Field 5 — empty string means contract creation.
  assert.equal(tx.to, SPEC_FIELDS.to, 'field 5 to');

  // Fields 6..7.
  assert.equal(tx.value, SPEC_FIELDS.value, 'field 6 value');
  assert.equal(tx.data, SPEC_FIELDS.data, 'field 7 data');

  // Field 8 — empty access list.
  assert.deepEqual(tx.accessList, [], 'field 8 access_list');

  // Fields 9..10 — payer and its authorization blob.
  assert.equal(tx.payer, SPEC_PAYER, 'field 9 payer');
  assert.equal(tx.payerData, SPEC_PAYER_DATA, 'field 10 payer_data');

  // Fields 11..13 — sender signature.
  assert.equal(tx.senderSignature.yParity, SPEC_FIELDS.yParity, 'field 11 y_parity');
  assert.equal(tx.senderSignature.r, SPEC_R, 'field 12 r');
  assert.equal(tx.senderSignature.s, SPEC_S, 'field 13 s');
});

test('A-3 field count is exactly 14', () => {
  // SPEC §Transaction payload: "The payload MUST contain exactly 14 fields".
  assert.equal(FIELD_COUNT, 14);
});

test('A-4 RAKSA structure equals the Tier-2 independent decode, field by field', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const fields = specFields();
  assert.equal(fields.length, 14, 'independent decoder must also see 14 fields');

  const asBig = (index: number): bigint => {
    let value = 0n;
    for (const byte of leaf(fields[index])) value = (value << 8n) | BigInt(byte);
    return value;
  };

  assert.equal(tx.chainId, asBig(0), 'field 0');
  assert.equal(tx.nonce, asBig(1), 'field 1');
  assert.equal(tx.maxPriorityFeePerGas, asBig(2), 'field 2');
  assert.equal(tx.maxFeePerGas, asBig(3), 'field 3');
  assert.equal(tx.gasLimit, asBig(4), 'field 4');
  assert.equal(tx.to, leaf(fields[5]).length === 0 ? null : toHex(leaf(fields[5])), 'field 5');
  assert.equal(tx.value, asBig(6), 'field 6');
  assert.equal(tx.data, toHex(leaf(fields[7])), 'field 7');
  assert.equal(tx.accessList.length, (fields[8] as readonly unknown[]).length, 'field 8');
  assert.equal(tx.payer, toHex(leaf(fields[9])), 'field 9');
  assert.equal(tx.payerData, toHex(leaf(fields[10])), 'field 10');
  assert.equal(BigInt(tx.senderSignature.yParity), asBig(11), 'field 11');
  assert.equal(BigInt(tx.senderSignature.r), asBig(12), 'field 12');
  assert.equal(BigInt(tx.senderSignature.s), asBig(13), 'field 13');
});

/* ════════════════════════════════════════════════════════════════════════
 * B. CANONICAL RLP — encode, round-trip, rejection
 * ════════════════════════════════════════════════════════════════════════ */

test('B-1 RAKSA round-trip reproduces the SPEC envelope byte-for-byte', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const canonical = assertCanonicalRoundTrip(SPEC_SIGNED_TRANSACTION, tx);
  assert.equal(canonical.toLowerCase(), SPEC_SIGNED_TRANSACTION.toLowerCase());
});

test('B-2 Tier-2 independent serializer reproduces the SPEC envelope', () => {
  // Proves the oracle itself is faithful before it is used to judge RAKSA.
  assert.equal(
    toHex(refSerialize(REF_OFFICIAL_FIXTURE)).toLowerCase(),
    SPEC_SIGNED_TRANSACTION.toLowerCase(),
  );
});

test('B-3 RAKSA re-encode equals Tier-2 re-encode', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const fromRaksa = assertCanonicalRoundTrip(SPEC_SIGNED_TRANSACTION, tx);
  const fromReference = toHex(refSerialize(REF_OFFICIAL_FIXTURE));
  assert.equal(fromRaksa.toLowerCase(), fromReference.toLowerCase());
});

test('B-4 non-canonical single byte is rejected (RLP spec: <0x80 is its own encoding)', () => {
  assert.throws(
    () => decodeRlp(new Uint8Array([0x81, 0x05])),
    (error: unknown) =>
      error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_SINGLE_BYTE',
  );
});

test('B-5 long-form header on a short payload is rejected (RLP spec: <=55 uses short form)', () => {
  assert.throws(
    () => decodeRlp(new Uint8Array([0xb8, 0x02, 0xaa, 0xbb])),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_LENGTH',
  );
});

test('B-6 length prefix with leading zero is rejected (RLP spec: minimal length)', () => {
  const bytes = new Uint8Array([0xb9, 0x00, 0x38, ...new Array(56).fill(0xaa)]);
  assert.throws(
    () => decodeRlp(bytes),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_LENGTH',
  );
});

test('B-7 trailing bytes are rejected (EIP-2718: envelope is exactly one item)', () => {
  assert.throws(
    () => decodeNativeSponsoredTransaction(`${SPEC_SIGNED_TRANSACTION}ff`),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'TRAILING_BYTES',
  );
});

test('B-8 truncated envelope is rejected', () => {
  assert.throws(() => decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION.slice(0, -20)));
});

test('B-9 Tier-2 decoder agrees with RAKSA on rejecting trailing bytes', () => {
  // Agreement on a negative case matters as much as agreement on a positive one.
  const withTrailing = hexToBytes(`${SPEC_SIGNED_TRANSACTION}ff`);
  assert.throws(() => rlpDecode(withTrailing.subarray(1)), /rlp:/);
  assert.throws(() => decodeNativeSponsoredTransaction(`${SPEC_SIGNED_TRANSACTION}ff`));
});

/* ════════════════════════════════════════════════════════════════════════
 * C. CRYPTOGRAPHIC OUTPUTS — three-way comparison
 *
 * For each value: SPEC constant (Tier 1) | RAKSA (subject) | Tier-2 oracle.
 * ════════════════════════════════════════════════════════════════════════ */

test('C-1 sender_digest: RAKSA equals the SPEC value and the Tier-2 value', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const fromRaksa = computeSenderDigest(tx).toLowerCase();
  const fromReference = toHex(refSenderDigest(REF_OFFICIAL_FIXTURE)).toLowerCase();

  assert.equal(fromRaksa, SPEC_SENDER_DIGEST.toLowerCase(), 'RAKSA vs SPEC');
  assert.equal(fromReference, SPEC_SENDER_DIGEST.toLowerCase(), 'Tier-2 vs SPEC');
  assert.equal(fromRaksa, fromReference, 'RAKSA vs Tier-2');
});

test('C-2 transaction_hash: RAKSA equals the SPEC value and the Tier-2 value', () => {
  const fromRaksa = computeTransactionHash(SPEC_SIGNED_TRANSACTION).toLowerCase();
  const fromReference = toHex(
    refTransactionHash(hexToBytes(SPEC_SIGNED_TRANSACTION)),
  ).toLowerCase();

  assert.equal(fromRaksa, SPEC_TRANSACTION_HASH.toLowerCase(), 'RAKSA vs SPEC');
  assert.equal(fromReference, SPEC_TRANSACTION_HASH.toLowerCase(), 'Tier-2 vs SPEC');
  assert.equal(fromRaksa, fromReference, 'RAKSA vs Tier-2');
});

test('C-3 struct-path hash agrees with the byte-path hash', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  assert.equal(computeTransactionHashOf(tx).toLowerCase(), SPEC_TRANSACTION_HASH.toLowerCase());
});

test('C-4 sender recovery: RAKSA equals the SPEC sender and the Tier-2 sender', async () => {
  const result = await verifySenderFromEnvelope(SPEC_SIGNED_TRANSACTION);
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  // Tier-2 recovery, from the SPEC's own published digest.
  const fromReference = refRecoverSender(
    hexToBytes(SPEC_SENDER_DIGEST),
    1n,
    BigInt(SPEC_R),
    BigInt(SPEC_S),
  );

  assert.equal(result.sender, SPEC_SENDER, 'RAKSA vs SPEC');
  assert.equal(fromReference, SPEC_SENDER, 'Tier-2 vs SPEC');
  assert.equal(result.sender, fromReference, 'RAKSA vs Tier-2');
});

test('C-5 payer_digest: Tier-2 reproduces the SPEC value (domain separation is real)', () => {
  const fromReference = toHex(refPayerDigest(REF_OFFICIAL_FIXTURE, SPEC_SENDER)).toLowerCase();
  assert.equal(fromReference, SPEC_PAYER_DIGEST.toLowerCase());
});

test('C-6 the two hash domains are distinct', () => {
  // SPEC: sender_digest covers 11 fields; transaction_hash covers all 14
  // including the signature. Conflating them is a protocol error.
  assert.notEqual(SPEC_SENDER_DIGEST.toLowerCase(), SPEC_TRANSACTION_HASH.toLowerCase());

  // Hashing only the 11-field preimage must NOT reproduce the transaction hash.
  const elevenFieldPreimage = cat53(
    rlpEncode([
      REF_OFFICIAL_FIXTURE.chainId,
      REF_OFFICIAL_FIXTURE.nonce,
      REF_OFFICIAL_FIXTURE.maxPriorityFeePerGas,
      REF_OFFICIAL_FIXTURE.maxFeePerGas,
      REF_OFFICIAL_FIXTURE.gasLimit,
      new Uint8Array(0),
      REF_OFFICIAL_FIXTURE.value,
      hexToBytes(REF_OFFICIAL_FIXTURE.data),
      [],
      hexToBytes(REF_OFFICIAL_FIXTURE.payer),
      hexToBytes(REF_OFFICIAL_FIXTURE.payerData),
    ]),
  );
  assert.notEqual(
    toHex(refTransactionHash(elevenFieldPreimage)).toLowerCase(),
    SPEC_TRANSACTION_HASH.toLowerCase(),
    'hash over the unsigned preimage must not equal the transaction hash',
  );
});

test('C-7 signature scalars are minimal RLP integers, widened losslessly', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  assert.equal(BigInt(tx.senderSignature.r), BigInt(SPEC_R));
  assert.equal(BigInt(tx.senderSignature.s), BigInt(SPEC_S));

  // Independent decode must agree on the same numeric values.
  const fields = specFields();
  assert.equal(BigInt(toHex(leaf(fields[12]))), BigInt(SPEC_R));
  assert.equal(BigInt(toHex(leaf(fields[13]))), BigInt(SPEC_S));
});

test('C-8 recovery identifier is 0/1, never 27/28', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  assert.equal(tx.senderSignature.yParity, 1);
  assert.ok([0, 1].includes(tx.senderSignature.yParity));
});

/* ════════════════════════════════════════════════════════════════════════
 * D. NEGATIVE / TAMPERED INPUTS
 *
 * Expected behaviour derives from a published rule (Tier 3), quoted per test.
 * Where a mutation yields a still-well-formed transaction, the SPEC's
 * commitment property predicts a DIFFERENT sender and digest — checked against
 * the Tier-2 oracle, not against RAKSA itself.
 * ════════════════════════════════════════════════════════════════════════ */

/** Build a fixture variant through the Tier-2 serializer (never via RAKSA). */
function envelopeWith(overrides: Partial<typeof REF_OFFICIAL_FIXTURE>): string {
  return toHex(refSerialize({ ...REF_OFFICIAL_FIXTURE, ...overrides }));
}

test('D-1 field mutation (value): sender, digest and hash all change', async () => {
  const tampered = envelopeWith({ value: 1n });

  const baseline = await verifySenderFromEnvelope(SPEC_SIGNED_TRANSACTION);
  const result = await verifySenderFromEnvelope(tampered);
  assert.equal(baseline.status, 'VERIFIED');
  assert.equal(result.status, 'VERIFIED');
  if (baseline.status !== 'VERIFIED' || result.status !== 'VERIFIED') return;

  assert.notEqual(result.sender, baseline.sender);
  assert.notEqual(result.senderDigest.toLowerCase(), baseline.senderDigest.toLowerCase());
  assert.notEqual(result.transactionHash.toLowerCase(), baseline.transactionHash.toLowerCase());

  // Tier-2 predicts the same digest independently.
  const refDigest = toHex(refSenderDigest({ ...REF_OFFICIAL_FIXTURE, value: 1n })).toLowerCase();
  assert.notEqual(refDigest, SPEC_SENDER_DIGEST.toLowerCase());
  assert.equal(result.senderDigest.toLowerCase(), refDigest);
});

test('D-2 field mutation (payer): sender changes, and Tier-2 agrees', async () => {
  const newPayer = '0x000000000000000000000000000000000000dEaD';
  const result = await verifySenderFromEnvelope(envelopeWith({ payer: newPayer }));
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  assert.notEqual(result.sender, SPEC_SENDER);
  const refDigest = toHex(
    refSenderDigest({ ...REF_OFFICIAL_FIXTURE, payer: newPayer }),
  ).toLowerCase();
  assert.equal(result.senderDigest.toLowerCase(), refDigest);
});

test('D-3 field mutation (data): sender changes', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ data: '0x6001' }));
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.notEqual(result.sender, SPEC_SENDER);
});

test('D-4 field mutation (chainId): sender changes', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ chainId: 1n }));
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.notEqual(result.sender, SPEC_SENDER);
});

test('D-5 field omission: a 13-field payload is rejected', () => {
  // SPEC §Transaction validity 1: the payload must decode to "exactly the field
  // list above". A short list cannot be padded.
  const fields = specFields();
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(fields.slice(0, 13))),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('D-6 field addition: a 15-field payload is rejected', () => {
  // SPEC §Transaction validity 2: "a payload with extra fields fails the exact
  // field-count check".
  const fields = specFields();
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields([...fields, new Uint8Array([0x01])])),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('D-7 field reordering: swapping two scalars changes the recovered sender', async () => {
  // The digest commits to field order, so a permutation is a different
  // transaction. Swapping nonce and max_priority_fee_per_gas keeps both
  // well-typed but changes the preimage.
  const result = await verifySenderFromEnvelope(
    envelopeWith({ nonce: 1n, maxPriorityFeePerGas: 0n }),
  );
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.notEqual(result.sender, SPEC_SENDER);
});

test('D-8 integer encoding mutation: leading zero byte is rejected', () => {
  // RLP spec: integers carry no leading zero byte.
  const fields = specFields();
  const mutated = [...fields];
  mutated[1] = new Uint8Array([0x00]); // nonce = 0 encoded as 0x00
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'NON_CANONICAL_INTEGER',
  );
});

test('D-9 address mutation: a 19-byte `to` is rejected', () => {
  const fields = specFields();
  const mutated = [...fields];
  mutated[5] = new Uint8Array(19).fill(0x11);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_ADDRESS_LENGTH',
  );
});

test('D-10 access-list mutation: a 31-byte storage key is rejected', () => {
  const fields = specFields();
  const mutated = [...fields];
  mutated[8] = [
    [new Uint8Array(20).fill(0x11), [new Uint8Array(31).fill(0x22)]],
  ];
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_STORAGE_KEY_LENGTH',
  );
});

test('D-11 payer-data mutation changes the sender digest', async () => {
  // SPEC §Sender authorization: "The preimage includes payer and payer_data, so
  // the sender signature commits to ... the supplied authorization data."
  const result = await verifySenderFromEnvelope(
    envelopeWith({ payerData: SPEC_PAYER_DATA.slice(0, -2) + '01' }),
  );
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.notEqual(result.sender, SPEC_SENDER);
});

test('D-12 signature mutation (r): never recovers the original sender', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ r: REF_OFFICIAL_FIXTURE.r + 1n }));
  // Either rejected as invalid, or recovered to a different address. Both are
  // correct; recovering the ORIGINAL sender would be a defect.
  if (result.status === 'VERIFIED') {
    assert.notEqual(result.sender, SPEC_SENDER);
  } else {
    assert.equal(result.status, 'INVALID');
  }
});

test('D-13 recovery identifier mutation (yParity 0) recovers a different sender', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ yParity: 0n }));
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.notEqual(result.sender, SPEC_SENDER);

  // Tier-2 independently predicts what yParity=0 recovers.
  const refSender = refRecoverSender(
    hexToBytes(SPEC_SENDER_DIGEST),
    0n,
    REF_OFFICIAL_FIXTURE.r,
    REF_OFFICIAL_FIXTURE.s,
  );
  assert.equal(result.sender, refSender);
});

test('D-14 recovery identifier mutation (yParity 27) is rejected', () => {
  // SPEC: "y_parity is 0 or 1". 27/28 is the legacy `v` form and is not valid.
  const fields = specFields();
  const mutated = [...fields];
  mutated[11] = new Uint8Array([0x1b]); // 27
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_YPARITY',
  );
});

test('D-15 high-s signature is rejected (SPEC: s <= n/2, EIP-2 low-s)', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ s: REF_HALF_N + 1n }));
  if (result.status === 'VERIFIED') assert.fail('high-s must not verify');
  assert.equal(result.status, 'INVALID');
});

test('D-16 s = n (out of range) is rejected', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ s: REF_SECP256K1_N }));
  if (result.status === 'VERIFIED') assert.fail('s = n must not verify');
  assert.equal(result.status, 'INVALID');
});

test('D-17 r = 0 is rejected (SPEC: r is non-zero)', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ r: 0n }));
  if (result.status === 'VERIFIED') assert.fail('r = 0 must not verify');
  assert.equal(result.status, 'INVALID');
});

test('D-18 zero payer is rejected (SPEC validity 2: non-zero 20-byte address)', async () => {
  const result = await verifySenderFromEnvelope(envelopeWith({ payer: `0x${'00'.repeat(20)}` }));
  if (result.status === 'VERIFIED') assert.fail('zero payer must not verify');
  assert.equal(result.status, 'INVALID');
});

test('D-19 non-minimal integer in r is rejected', () => {
  // r = 1 left-padded to 32 bytes — the exact hazard the KIT warns about.
  const fields = specFields();
  const mutated = [...fields];
  const padded = new Uint8Array(32);
  padded[31] = 0x01;
  mutated[12] = padded;
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'NON_CANONICAL_INTEGER',
  );
});

test('D-20 non-0x53 type is INDETERMINATE, not INVALID', async () => {
  // This adapter implements one type. Calling another type INVALID would be a
  // false negative about a transaction it does not understand.
  const result = await verifySenderFromEnvelope(`0x02${SPEC_SIGNED_TRANSACTION.slice(4)}`);
  assert.equal(result.status, 'INDETERMINATE');
  assert.equal('sender' in result, false);
});

test('D-21 an indeterminate result never carries a sender', async () => {
  for (const input of ['0x02', '0x01', '0x7e', `0x02${SPEC_SIGNED_TRANSACTION.slice(4)}`]) {
    const result = await verifySenderFromEnvelope(input);
    assert.notEqual(result.status, 'VERIFIED');
    assert.equal('sender' in result, false);
  }
});

test('D-22 legacy 11-field payload is rejected, never upgraded by synthesis', () => {
  // R12.1's core defect: a legacy SponsoredTransaction (gasPrice, v, no
  // accessList/payerData) must not be padded into a 14-field payload.
  const fields = specFields();
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(fields.slice(0, 11))),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('D-23 malformed access list (entry not a list) is rejected', () => {
  const fields = specFields();
  const mutated = [...fields];
  mutated[8] = [new Uint8Array(20).fill(0x11)];
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeFromFields(mutated)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_ACCESS_LIST_STRUCTURE',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * E. CROSS-IMPLEMENTATION AGREEMENT SUMMARY
 * ════════════════════════════════════════════════════════════════════════ */

test('E-1 all four published outputs agree across SPEC, RAKSA and Tier-2', async () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const result = await verifySenderFromEnvelope(SPEC_SIGNED_TRANSACTION);
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  const observed = {
    serialized: assertCanonicalRoundTrip(SPEC_SIGNED_TRANSACTION, tx).toLowerCase(),
    senderDigest: computeSenderDigest(tx).toLowerCase(),
    transactionHash: computeTransactionHash(SPEC_SIGNED_TRANSACTION).toLowerCase(),
    sender: result.sender.toLowerCase(),
  };

  const published = {
    serialized: SPEC_SIGNED_TRANSACTION.toLowerCase(),
    senderDigest: SPEC_SENDER_DIGEST.toLowerCase(),
    transactionHash: SPEC_TRANSACTION_HASH.toLowerCase(),
    sender: SPEC_SENDER.toLowerCase(),
  };

  const independent = {
    serialized: toHex(refSerialize(REF_OFFICIAL_FIXTURE)).toLowerCase(),
    senderDigest: toHex(refSenderDigest(REF_OFFICIAL_FIXTURE)).toLowerCase(),
    transactionHash: toHex(refTransactionHash(hexToBytes(SPEC_SIGNED_TRANSACTION))).toLowerCase(),
    sender: refRecoverSender(hexToBytes(SPEC_SENDER_DIGEST), 1n, BigInt(SPEC_R), BigInt(SPEC_S)),
  };

  for (const key of Object.keys(published) as (keyof typeof published)[]) {
    assert.equal(observed[key], published[key], `RAKSA vs SPEC: ${key}`);
    assert.equal(independent[key], published[key], `Tier-2 vs SPEC: ${key}`);
    assert.equal(observed[key], independent[key], `RAKSA vs Tier-2: ${key}`);
  }
});

test('E-2 verification is deterministic across repeated runs', async () => {
  const first = await verifySenderFromEnvelope(SPEC_SIGNED_TRANSACTION);
  const second = await verifySenderFromEnvelope(SPEC_SIGNED_TRANSACTION);
  assert.deepEqual(first, second);
  assert.equal(isVerified(first), true);
});
