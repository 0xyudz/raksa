/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: test suite
 *
 * Read-only and offline. No network, no keys, no signing, no chain state.
 *
 * ── ORACLE DISCIPLINE ───────────────────────────────────────────────────
 * Every EXPECTED value in this file is one of:
 *   (a) published in the official specification's test vector
 *       (PharosNetwork/pharos-proposal@64682a4, §Test Cases), or
 *   (b) reproduced independently by the reference starter kit
 *       (code-tsao/pharos-sponsored-tx-challenge-starter-kit@9e5d8d6), or
 *   (c) a LOGICAL CONSEQUENCE of a mutation, stated in the test itself.
 *
 * No expected value is invented. Where a test asserts "must be rejected", the
 * rule being violated is named so the oracle is auditable.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is not picked up by `npm test`. Run it directly:
 *
 *     npx tsc && node --test dist/application/pharos-0x53/pharos-0x53.test.js
 *
 * This mirrors the existing precedent: six other test files in this repository
 * already sit outside `npm test` for the same reason.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CanonicalRoundTripError,
  FIELD_COUNT,
  MAX_ENVELOPE_BYTES,
  MAX_RLP_DEPTH,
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
  verifySenderFromTransaction,
} from './index.js';
import { computeSenderDigest } from '../native-sponsored-transaction/digests.js';

/* ════════════════════════════════════════════════════════════════════════
 * OFFICIAL FIXTURE — verbatim from the specification's §Test Cases
 *
 * Independently corroborated: R12.1 reproduced all six values from these bytes
 * without using them as an input to any encoder (reports/R12.1/_compat_verify.mjs).
 * ════════════════════════════════════════════════════════════════════════ */

const OFFICIAL = {
  chainId: 1337n,
  nonce: 0n,
  maxPriorityFeePerGas: 1n,
  maxFeePerGas: 10n,
  gasLimit: 50000n,
  to: null,
  value: 0n,
  data: '0x6000',
  accessList: [],
  sender: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
  payer: '0x1563915e194d8cfba1943570603f7606a3115508',
  payerDigest: '0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143',
  payerData:
    '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a97868' +
    '13be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00',
  senderDigest: '0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761',
  signedTransaction:
    '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
    'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
    '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
    '01' +
    'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
    'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb',
  transactionHash: '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe',
  yParity: 1,
  r: '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0',
  s: '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb',
} as const;

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = SECP256K1_N / 2n;

/* ════════════════════════════════════════════════════════════════════════
 * Test-local RLP encoder
 *
 * Used ONLY to craft malformed INPUTS. It is never used to produce an
 * expected value: all expected values come from the specification. Kept
 * independent of the production encoder on purpose, so a bug in the
 * production encoder cannot mask a decoder bug.
 * ════════════════════════════════════════════════════════════════════════ */

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bigEndianMinimal(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array(0);
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function rlpBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 1 && bytes[0] <= 0x7f) return bytes;
  if (bytes.length <= 55) {
    return concat([new Uint8Array([0x80 + bytes.length]), bytes]);
  }
  const lengthBytes = bigEndianMinimal(BigInt(bytes.length));
  return concat([new Uint8Array([0xb7 + lengthBytes.length]), lengthBytes, bytes]);
}

function rlpInt(value: bigint): Uint8Array {
  return rlpBytes(bigEndianMinimal(value));
}

function rlpList(encodedItems: readonly Uint8Array[]): Uint8Array {
  const payload = concat(encodedItems);
  if (payload.length <= 55) {
    return concat([new Uint8Array([0xc0 + payload.length]), payload]);
  }
  const lengthBytes = bigEndianMinimal(BigInt(payload.length));
  return concat([new Uint8Array([0xf7 + lengthBytes.length]), lengthBytes, payload]);
}

function toHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function addressBytes(address: string): Uint8Array {
  return hexToBytes(address);
}

/** Build the 14 encoded field items for a transaction shape. */
function fieldItems(options: {
  chainId?: bigint;
  nonce?: bigint;
  maxPriorityFeePerGas?: bigint;
  maxFeePerGas?: bigint;
  gasLimit?: bigint;
  to?: string | null;
  value?: bigint;
  data?: string;
  accessList?: readonly (readonly [string, readonly string[]])[];
  payer?: string;
  payerData?: string;
  yParity?: bigint;
  r?: bigint;
  s?: bigint;
}): Uint8Array[] {
  const accessList = (options.accessList ?? []).map(([address, keys]) =>
    rlpList([rlpBytes(addressBytes(address)), rlpList(keys.map((key) => rlpBytes(hexToBytes(key))))]),
  );

  return [
    rlpInt(options.chainId ?? 1337n),
    rlpInt(options.nonce ?? 0n),
    rlpInt(options.maxPriorityFeePerGas ?? 1n),
    rlpInt(options.maxFeePerGas ?? 10n),
    rlpInt(options.gasLimit ?? 50000n),
    rlpBytes(options.to ? addressBytes(options.to) : new Uint8Array(0)),
    rlpInt(options.value ?? 0n),
    rlpBytes(hexToBytes(options.data ?? '0x6000')),
    rlpList(accessList),
    rlpBytes(addressBytes(options.payer ?? OFFICIAL.payer)),
    rlpBytes(hexToBytes(options.payerData ?? OFFICIAL.payerData)),
    rlpInt(options.yParity ?? 1n),
    rlpInt(options.r ?? BigInt(OFFICIAL.r)),
    rlpInt(options.s ?? BigInt(OFFICIAL.s)),
  ];
}

/** Wrap encoded field items in a 0x53 envelope. */
function envelopeOf(items: readonly Uint8Array[]): string {
  return toHex(concat([new Uint8Array([0x53]), rlpList(items)]));
}

/** The official fixture expressed through the local encoder (sanity aid). */
function officialEnvelope(): string {
  return envelopeOf(fieldItems({}));
}

/* ════════════════════════════════════════════════════════════════════════
 * 1. VALID TRANSACTION — official fixture
 * ════════════════════════════════════════════════════════════════════════ */

test('V-1 official fixture decodes successfully', () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  assert.equal(typeof tx, 'object');
});

test('V-2 all 14 fields match the official reference', () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);

  assert.equal(tx.chainId, OFFICIAL.chainId, 'field 0 chain_id');
  assert.equal(tx.nonce, OFFICIAL.nonce, 'field 1 nonce');
  assert.equal(tx.maxPriorityFeePerGas, OFFICIAL.maxPriorityFeePerGas, 'field 2 max_priority_fee_per_gas');
  assert.equal(tx.maxFeePerGas, OFFICIAL.maxFeePerGas, 'field 3 max_fee_per_gas');
  assert.equal(tx.gasLimit, OFFICIAL.gasLimit, 'field 4 gas_limit');
  assert.equal(tx.to, OFFICIAL.to, 'field 5 to (contract creation -> null)');
  assert.equal(tx.value, OFFICIAL.value, 'field 6 value');
  assert.equal(tx.data, OFFICIAL.data, 'field 7 data');
  assert.deepEqual(tx.accessList, [], 'field 8 access_list');
  assert.equal(tx.payer, OFFICIAL.payer, 'field 9 payer');
  assert.equal(tx.payerData, OFFICIAL.payerData, 'field 10 payer_data');
  assert.equal(tx.senderSignature.yParity, OFFICIAL.yParity, 'field 11 y_parity');
  assert.equal(tx.senderSignature.r, OFFICIAL.r, 'field 12 r');
  assert.equal(tx.senderSignature.s, OFFICIAL.s, 'field 13 s');
});

test('V-3 canonical round-trip is byte-identical to the official envelope', () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  const canonical = assertCanonicalRoundTrip(OFFICIAL.signedTransaction, tx);
  assert.equal(canonical.toLowerCase(), OFFICIAL.signedTransaction.toLowerCase());
});

test('V-4 transaction hash matches the official expected value', () => {
  assert.equal(
    computeTransactionHash(OFFICIAL.signedTransaction).toLowerCase(),
    OFFICIAL.transactionHash.toLowerCase(),
  );
});

test('V-5 transaction hash of the decoded struct matches the official value', () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  assert.equal(computeTransactionHashOf(tx).toLowerCase(), OFFICIAL.transactionHash.toLowerCase());
});

test('V-6 signing digest matches the official expected value', () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  assert.equal(computeSenderDigest(tx).toLowerCase(), OFFICIAL.senderDigest.toLowerCase());
});

test('V-7 sender recovery matches the official expected address', async () => {
  const result = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.equal(result.sender, OFFICIAL.sender);
  assert.equal(result.transactionHash.toLowerCase(), OFFICIAL.transactionHash.toLowerCase());
  assert.equal(result.senderDigest.toLowerCase(), OFFICIAL.senderDigest.toLowerCase());
});

test('V-8 struct-based verification agrees with byte-based verification', async () => {
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  const result = await verifySenderFromTransaction(tx);
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.equal(result.sender, OFFICIAL.sender);
});

test('V-9 isVerified narrows to the verified branch', async () => {
  const result = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  assert.equal(isVerified(result), true);
});

test('V-10 a transaction with an access list and a real target round-trips', () => {
  // Protocol-grounded: EIP-2930 access lists and non-empty `to` are valid per
  // the specification's field table. Expectations are the inputs themselves.
  const envelope = envelopeOf(
    fieldItems({
      to: '0x1111111111111111111111111111111111111111',
      accessList: [
        ['0x2222222222222222222222222222222222222222', ['0x' + '00'.repeat(32), '0x' + 'ff'.repeat(32)]],
      ],
    }),
  );

  const tx = decodeNativeSponsoredTransaction(envelope);
  assert.equal(tx.to, '0x1111111111111111111111111111111111111111');
  assert.equal(tx.accessList.length, 1);
  assert.equal(tx.accessList[0].storageKeys.length, 2);
  assert.equal(assertCanonicalRoundTrip(envelope, tx).toLowerCase(), envelope.toLowerCase());
});

/* ════════════════════════════════════════════════════════════════════════
 * 2. MALFORMED INPUT — envelope framing
 * ════════════════════════════════════════════════════════════════════════ */

test('M-1 truncated envelope is rejected', () => {
  const truncated = OFFICIAL.signedTransaction.slice(0, -20);
  assert.throws(() => decodeNativeSponsoredTransaction(truncated), /TRUNCATED|rlp:/);
});

test('M-2 invalid type byte is rejected', () => {
  const wrongType = `0x54${OFFICIAL.signedTransaction.slice(4)}`;
  assert.throws(
    () => decodeNativeSponsoredTransaction(wrongType),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'UNSUPPORTED_TRANSACTION_TYPE',
  );
});

test('M-3 empty input is rejected', () => {
  assert.throws(() => decodeNativeSponsoredTransaction('0x'), TransactionDecodeError);
});

test('M-4 type byte with no payload is rejected', () => {
  assert.throws(
    () => decodeNativeSponsoredTransaction('0x53'),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'TRUNCATED_INPUT',
  );
});

test('M-5 trailing bytes after the envelope are rejected', () => {
  // Rule: an EIP-2718 envelope is exactly one item. Appended data means the
  // node would decode a different transaction than RAKSA verified.
  const withTrailing = `${OFFICIAL.signedTransaction}ff`;
  assert.throws(
    () => decodeNativeSponsoredTransaction(withTrailing),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'TRAILING_BYTES',
  );
});

test('M-6 payload that is not a list is rejected', () => {
  assert.throws(
    () => decodeNativeSponsoredTransaction('0x5380'),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'UNEXPECTED_BYTE_STRING',
  );
});

test('M-7 invalid hex is rejected', () => {
  assert.throws(
    () => decodeNativeSponsoredTransaction('0x53zz'),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'INVALID_HEX',
  );
});

test('M-8 odd-length hex is rejected', () => {
  assert.throws(
    () => decodeNativeSponsoredTransaction('0x53f'),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'INVALID_HEX',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * 3. MALFORMED INPUT — RLP canonicality
 * ════════════════════════════════════════════════════════════════════════ */

test('C-1 non-canonical single byte (0x81 0x05) is rejected', () => {
  // Rule: a byte below 0x80 is its own encoding, so 0x81 0x05 is not minimal.
  assert.throws(
    () => decodeRlp(new Uint8Array([0x81, 0x05])),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_SINGLE_BYTE',
  );
});

test('C-2 long-form length used for a short payload is rejected', () => {
  // Rule: payloads of 1..55 bytes must use the one-byte short form.
  assert.throws(
    () => decodeRlp(new Uint8Array([0xb8, 0x02, 0xaa, 0xbb])),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_LENGTH',
  );
});

test('C-3 length prefix with a leading zero byte is rejected', () => {
  // Rule: a long-form length is minimally encoded, so 0xb9 0x00 0x38 is invalid.
  const bytes = new Uint8Array([0xb9, 0x00, 0x38, ...new Array(56).fill(0xaa)]);
  assert.throws(
    () => decodeRlp(bytes),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NON_CANONICAL_LENGTH',
  );
});

test('C-4 non-canonical integer in a field is rejected', () => {
  // Field 1 (nonce) re-encoded as 0x00 instead of the empty string for zero.
  const items = fieldItems({});
  items[1] = rlpBytes(new Uint8Array([0x00]));
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'NON_CANONICAL_INTEGER',
  );
});

test('C-5 non-canonical integer with a leading zero byte in r is rejected', () => {
  // The exact case the reference kit warns "triggers an intermittent node RLP
  // decode rejection": a minimal scalar left-padded to 32 bytes with a leading
  // zero. Here r = 1 encoded as 32 bytes instead of as the single byte 0x01.
  const items = fieldItems({});
  const padded = new Uint8Array(32);
  padded[31] = 0x01;
  items[12] = rlpBytes(padded);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'NON_CANONICAL_INTEGER',
  );
});

test('C-6 a non-canonical envelope cannot survive the round-trip check', () => {
  // Even if a malformation reached the round-trip stage, re-encoding must differ.
  const tx = decodeNativeSponsoredTransaction(OFFICIAL.signedTransaction);
  const different = `0x53${'f8aa'}${'82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb'}ff`;
  assert.throws(() => assertCanonicalRoundTrip(different, tx), CanonicalRoundTripError);
});

/* ════════════════════════════════════════════════════════════════════════
 * 4. MALFORMED INPUT — field structure
 * ════════════════════════════════════════════════════════════════════════ */

test('S-1 wrong field count (13) is rejected', () => {
  const items = fieldItems({}).slice(0, 13);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('S-2 wrong field count (15) is rejected', () => {
  // The specification: "A payload with extra fields fails the exact field-count check."
  const items = [...fieldItems({}), rlpInt(0n)];
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('S-3 wrong field type (list where a scalar belongs) is rejected', () => {
  const items = fieldItems({});
  items[0] = rlpList([rlpInt(1n)]);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'UNEXPECTED_LIST',
  );
});

test('S-4 wrong field type (scalar where the access list belongs) is rejected', () => {
  const items = fieldItems({});
  items[8] = rlpBytes(new Uint8Array([0x01]));
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'UNEXPECTED_BYTE_STRING',
  );
});

test('S-5 integer overflow beyond uint64 is rejected by the frozen validator', async () => {
  // chain_id is uint64; 2^64 does not fit. Decoding is shape-only, so the range
  // rule belongs to the frozen validator, reached through the verify pipeline.
  const items = fieldItems({ chainId: 1n << 64n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  if (result.status === 'VERIFIED') assert.fail('uint64 overflow must not verify');
  assert.equal(result.status, 'INVALID');
  assert.equal(result.code, 'STATIC_VALIDATION_FAILED');
});

test('S-6 value overflow beyond uint256 is rejected by the frozen validator', async () => {
  const items = fieldItems({ value: 1n << 256n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-7 invalid address length (to) is rejected', () => {
  const items = fieldItems({});
  items[5] = rlpBytes(new Uint8Array(19).fill(0x11));
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_ADDRESS_LENGTH',
  );
});

test('S-8 invalid address length (payer) is rejected', () => {
  const items = fieldItems({});
  items[9] = rlpBytes(new Uint8Array(21).fill(0x11));
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_ADDRESS_LENGTH',
  );
});

test('S-9 zero payer is rejected by the frozen validator', async () => {
  // Specification validity rule 2: payer MUST NOT be the zero address.
  const items = fieldItems({ payer: `0x${'00'.repeat(20)}` });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  if (result.status === 'VERIFIED') assert.fail('zero payer must not verify');
  assert.equal(result.status, 'INVALID');
  assert.equal(result.code, 'STATIC_VALIDATION_FAILED');
});

test('S-10 malformed access list (entry not a list) is rejected', () => {
  const items = fieldItems({});
  items[8] = rlpList([rlpBytes(new Uint8Array(20).fill(0x11))]);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_ACCESS_LIST_STRUCTURE',
  );
});

test('S-11 malformed access list (wrong entry arity) is rejected', () => {
  const items = fieldItems({});
  items[8] = rlpList([rlpList([rlpBytes(new Uint8Array(20).fill(0x11))])]);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_ACCESS_LIST_STRUCTURE',
  );
});

test('S-12 malformed access list (storage key wrong length) is rejected', () => {
  const items = fieldItems({});
  items[8] = rlpList([
    rlpList([rlpBytes(new Uint8Array(20).fill(0x11)), rlpList([rlpBytes(new Uint8Array(31).fill(0x22))])]),
  ]);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_STORAGE_KEY_LENGTH',
  );
});

test('S-13 malformed payer data (non-hex) cannot be expressed; odd payload is rejected', () => {
  // payerData is raw bytes in RLP, so "non-hex" is unreachable by construction.
  // What IS reachable is a structurally broken envelope; assert it fails.
  assert.throws(() => decodeNativeSponsoredTransaction(`${OFFICIAL.signedTransaction}00`), Error);
});

test('S-14 invalid yParity (2) is rejected', () => {
  const items = fieldItems({ yParity: 2n });
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_YPARITY',
  );
});

test('S-15 invalid yParity (27) is rejected', () => {
  const items = fieldItems({ yParity: 27n });
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'INVALID_YPARITY',
  );
});

test('S-16 zero r is rejected', async () => {
  const items = fieldItems({ r: 0n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-17 out-of-range r (= n) is rejected', async () => {
  const items = fieldItems({ r: SECP256K1_N });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-18 zero s is rejected', async () => {
  const items = fieldItems({ s: 0n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-19 out-of-range s (= n) is rejected', async () => {
  const items = fieldItems({ s: SECP256K1_N });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-20 high-s (n/2 + 1) is rejected', async () => {
  // EIP-2 low-s requirement, restated in the specification's sender-authorization
  // section. The frozen recovery pre-gate enforces it before viem is called.
  const items = fieldItems({ s: HALF_N + 1n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  if (result.status === 'VERIFIED') assert.fail('high-s must not verify');
  assert.equal(result.status, 'INVALID');
  assert.ok(
    result.code === 'STATIC_VALIDATION_FAILED' || result.code === 'RECOVERY_FAILED',
    `expected a signature rejection, got ${result.code}`,
  );
});

test('S-21 high-s (n - 1) is rejected', async () => {
  const items = fieldItems({ s: SECP256K1_N - 1n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('S-22 oversized r (33 bytes, non-zero leading) is rejected', () => {
  const items = fieldItems({});
  const oversized = new Uint8Array(33);
  oversized.set(hexToBytes(OFFICIAL.r), 1);
  oversized[0] = 0x01;
  items[12] = rlpBytes(oversized);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) =>
      error instanceof TransactionDecodeError && error.code === 'INVALID_SIGNATURE_SCALAR',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * 5. RESOURCE LIMITS
 * ════════════════════════════════════════════════════════════════════════ */

test('R-1 oversized input is rejected', () => {
  const oversized = new Uint8Array(MAX_ENVELOPE_BYTES + 1);
  oversized[0] = 0xc0;
  assert.throws(
    () => decodeRlp(oversized),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'INPUT_TOO_LARGE',
  );
});

test('R-2 excessive nesting is rejected', () => {
  // Build a chain of single-element lists deeper than the limit.
  let nested = rlpBytes(new Uint8Array([0x01]));
  for (let index = 0; index < MAX_RLP_DEPTH + 2; index += 1) {
    nested = rlpList([nested]);
  }
  assert.throws(
    () => decodeRlp(nested),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'NESTING_TOO_DEEP',
  );
});

test('R-3 item budget is enforced', () => {
  // A flat list with a large number of tiny items exceeds MAX_RLP_ITEMS.
  const many = new Array(MAX_RLP_DEPTH === 16 ? 5000 : 5000).fill(rlpBytes(new Uint8Array([0x01])));
  assert.throws(
    () => decodeRlp(rlpList(many)),
    (error: unknown) => error instanceof RlpDecodeError && error.code === 'ITEM_BUDGET_EXCEEDED',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * 6. TAMPER MATRIX — every signed field is committed by the signature
 *
 * Expectation in each case is a LOGICAL CONSEQUENCE: the field is inside the
 * `sender_digest` preimage (specification §Sender authorization), so changing
 * it must change the digest and therefore the recovered address. R12.1
 * confirmed all 11 rows empirically (reports/R12.1/_tamper_matrix.mjs).
 * ════════════════════════════════════════════════════════════════════════ */

const tamperCases: readonly (readonly [string, () => string])[] = [
  ['payer', () => envelopeOf(fieldItems({ payer: '0x000000000000000000000000000000000000dead' }))],
  ['payerData', () => envelopeOf(fieldItems({ payerData: OFFICIAL.payerData.slice(0, -2) + '01' }))],
  ['to', () => envelopeOf(fieldItems({ to: '0x1111111111111111111111111111111111111111' }))],
  ['value', () => envelopeOf(fieldItems({ value: 1n }))],
  ['data', () => envelopeOf(fieldItems({ data: '0x6001' }))],
  [
    'accessList',
    () =>
      envelopeOf(
        fieldItems({
          accessList: [['0x2222222222222222222222222222222222222222', []]],
        }),
      ),
  ],
  ['chainId', () => envelopeOf(fieldItems({ chainId: 1n }))],
  ['nonce', () => envelopeOf(fieldItems({ nonce: 1n }))],
  ['gasLimit', () => envelopeOf(fieldItems({ gasLimit: 50001n }))],
  ['maxFeePerGas', () => envelopeOf(fieldItems({ maxFeePerGas: 11n }))],
];

for (const [field, build] of tamperCases) {
  test(`T-${field} modifying ${field} changes the digest and the recovered sender`, async () => {
    const tampered = build();
    const result = await verifySenderFromEnvelope(tampered);

    // Structurally the tampered envelope is still a valid 0x53 transaction, so
    // it verifies — but to a DIFFERENT address, and with a different hash.
    assert.equal(result.status, 'VERIFIED', `${field} mutation should still be well-formed`);
    if (result.status !== 'VERIFIED') return;

    assert.notEqual(result.sender, OFFICIAL.sender, `${field} mutation must change the recovered sender`);
    assert.notEqual(
      result.transactionHash.toLowerCase(),
      OFFICIAL.transactionHash.toLowerCase(),
      `${field} mutation must change the transaction hash`,
    );
    assert.notEqual(
      result.senderDigest.toLowerCase(),
      OFFICIAL.senderDigest.toLowerCase(),
      `${field} mutation must change the sender digest`,
    );
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * 7. SECURITY BOUNDARY
 * ════════════════════════════════════════════════════════════════════════ */

test('X-1 a caller-supplied sender cannot produce VERIFIED', async () => {
  // The adapter has no sender parameter. Passing an extra argument must have no
  // effect: the result reports the RECOVERED address, never the supplied one.
  const attacker = '0x000000000000000000000000000000000000dEaD';
  const call = verifySenderFromEnvelope as unknown as (
    envelope: string,
    supplied?: { sender: string },
  ) => Promise<ReturnType<typeof verifySenderFromEnvelope> extends Promise<infer R> ? R : never>;

  const result = await call(OFFICIAL.signedTransaction, { sender: attacker });
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;
  assert.equal(result.sender, OFFICIAL.sender);
  assert.notEqual(result.sender.toLowerCase(), attacker.toLowerCase());
});

test('X-2 a caller-supplied sender cannot rescue an invalid transaction', async () => {
  const attacker = '0x000000000000000000000000000000000000dEaD';
  const items = fieldItems({ s: HALF_N + 1n }); // high-s, invalid
  const call = verifySenderFromEnvelope as unknown as (
    envelope: string,
    supplied?: { sender: string },
  ) => Promise<{ status: string }>;

  const result = await call(envelopeOf(items), { sender: attacker });
  assert.notEqual(result.status, 'VERIFIED');
});

test('X-3 a legacy 11-field transaction cannot be upgraded by field synthesis', () => {
  // The exact defect R12.1 identified: the legacy SponsoredTransaction has
  // gasPrice, v, and no accessList/payerData/maxPriorityFeePerGas. An 11-field
  // payload must be rejected outright, never padded into a 14-field one.
  const legacyItems = fieldItems({}).slice(0, 11);
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(legacyItems)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('X-4 an incomplete signature (r only) cannot produce VERIFIED', () => {
  const items = fieldItems({}).slice(0, 13); // drops s
  assert.throws(
    () => decodeNativeSponsoredTransaction(envelopeOf(items)),
    (error: unknown) => error instanceof TransactionDecodeError && error.code === 'WRONG_FIELD_COUNT',
  );
});

test('X-5 an empty signature (r = s = 0) cannot produce VERIFIED', async () => {
  const items = fieldItems({ r: 0n, s: 0n });
  const result = await verifySenderFromEnvelope(envelopeOf(items));
  assert.equal(result.status, 'INVALID');
});

test('X-6 no exception path defaults to success', async () => {
  const malformed = [
    '0x',
    '0x53',
    '0x54',
    '0x5380',
    `${OFFICIAL.signedTransaction}ff`,
    OFFICIAL.signedTransaction.slice(0, 100),
    '0x53c0',
  ];

  for (const input of malformed) {
    const result = await verifySenderFromEnvelope(input);
    assert.notEqual(result.status, 'VERIFIED', `input ${input.slice(0, 20)}… must not verify`);
    assert.ok(
      result.status === 'INVALID' || result.status === 'INDETERMINATE',
      `input ${input.slice(0, 20)}… must fail closed`,
    );
    // A failure must never carry an address.
    assert.equal('sender' in result, false, 'a failure result must not expose a sender');
  }
});

test('X-7 a non-0x53 type is INDETERMINATE, not INVALID', async () => {
  // This adapter implements one transaction type. Reporting INVALID for an
  // unimplemented type would be a false negative about a transaction it simply
  // does not understand.
  const result = await verifySenderFromEnvelope(`0x02${OFFICIAL.signedTransaction.slice(4)}`);
  assert.equal(result.status, 'INDETERMINATE');
});

test('X-8 the verified branch is the only one carrying a sender', async () => {
  const ok = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  assert.equal(ok.status, 'VERIFIED');
  assert.equal('sender' in ok, true);

  const bad = await verifySenderFromEnvelope('0x53');
  assert.equal(bad.status, 'INVALID');
  assert.equal('sender' in bad, false);
});

test('X-9 verification is deterministic', async () => {
  const first = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  const second = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  assert.deepEqual(first, second);
});

/* ════════════════════════════════════════════════════════════════════════
 * 8. CROSS-IMPLEMENTATION AGREEMENT
 *
 * The reference kit computes `hash: ethers.keccak256(rawBytes)` and recovers the
 * sender independently. Both agree with the values asserted here, which come
 * from the specification document rather than from RAKSA.
 * ════════════════════════════════════════════════════════════════════════ */

test('I-1 RAKSA hash and sender agree with the specification vector', async () => {
  const result = await verifySenderFromEnvelope(OFFICIAL.signedTransaction);
  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  // Both values published in the specification's §Test Cases.
  assert.equal(result.sender, '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a');
  assert.equal(
    result.transactionHash,
    '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe',
  );
});

test('I-2 the local encoder reproduces the official envelope byte-for-byte', () => {
  // Guards the test harness itself: if the local encoder drifted, the malformed
  // cases built from it would no longer be meaningful.
  assert.equal(officialEnvelope().toLowerCase(), OFFICIAL.signedTransaction.toLowerCase());
});

test('I-3 FIELD_COUNT is 14', () => {
  assert.equal(FIELD_COUNT, 14);
});
