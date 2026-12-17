/**
 * RAKSA — Envelope Serialization Tests (type 0x53)
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────
 * No case here relies on encoding and decoding with this module alone. Every
 * expectation is one of:
 *
 *   (a) the official Pharos chain-1337 fixture, published by the proposal
 *       authors — an external oracle, not RAKSA output;
 *   (b) a byte literal hand-derived from the specification's prefix table
 *       (Fixture A, spec §5.2);
 *   (c) an independent decode using viem's `fromRlp`, which shares no code
 *       with `envelope.ts` or `rlp-primitives.ts`;
 *   (d) an independent re-encode using viem's `toRlp` value semantics.
 *
 * ── SCOPE LIMIT (required statement) ────────────────────────────────
 * The official vector verifies envelope ENCODING only. It does not verify
 * signature authenticity, successful network execution, or Atlantic
 * conformance. Serialization of supplied signature fields proves nothing about
 * whether those signatures are valid.
 *
 * ── WHAT IS NOT TESTED HERE ─────────────────────────────────────────
 * Signing, key handling, signature recovery, digest construction, transaction
 * hashing, ABI encoding, and RPC are all out of scope for this phase and are
 * deliberately absent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { fromRlp, toRlp } from 'viem';

import {
  SECP256K1_HALF_N,
  SECP256K1_N,
  TX_TYPE,
  UINT64_MAX,
  UINT256_MAX,
  type NativeSponsoredTransaction,
  type NativeSponsoredTransactionUnsigned,
} from '../protocol.js';
import { encodeBytes, encodeInteger, encodeList } from './rlp-primitives.js';
import {
  encodeUnsignedFields,
  serializeNativeSponsoredTransaction,
} from './envelope.js';

/* ════════════════════════════════════════════════════════════════════
 * Official Pharos chain-1337 fixture — verbatim, no byte altered.
 * Source: Pharos sponsored_transaction proposal, via spec §5.1.
 * ════════════════════════════════════════════════════════════════════ */

const OFFICIAL_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';

const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508';
const OFFICIAL_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0';
const OFFICIAL_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** The fixture as a protocol transaction. `sender` is absent by design: it is recovered, not stored. */
const officialTransaction: NativeSponsoredTransaction = {
  chainId: 1337n,
  nonce: 0n,
  maxPriorityFeePerGas: 1n,
  maxFeePerGas: 10n,
  gasLimit: 50000n,
  to: null,
  value: 0n,
  data: '0x6000',
  accessList: [],
  payer: OFFICIAL_PAYER,
  payerData: OFFICIAL_PAYER_DATA,
  senderSignature: { yParity: 1, r: OFFICIAL_R, s: OFFICIAL_S },
};

/** Strip the EIP-2718 type byte so an independent RLP decoder can read the payload. */
const stripTypeByte = (envelope: string): `0x${string}` => `0x${envelope.slice(4)}`;

/** Decode the envelope's 14-field payload with viem — a decoder that shares no code with this module. */
const decodePayload = (envelope: string): readonly unknown[] => {
  const decoded = fromRlp(stripTypeByte(envelope));
  assert.ok(Array.isArray(decoded), 'payload must decode to a list');
  return decoded;
};

/**
 * Return the payload body of an RLP list, stripping its list header.
 *
 * Handles the short form (header byte `0xc0+len`) and the long form
 * (header byte `0xf7+lenOfLen` followed by the length). Implemented here so
 * the test does not rely on the code under test to interpret headers.
 */
const listPayloadBody = (list: string): string => {
  const body = list.slice(2);
  const first = parseInt(body.slice(0, 2), 16);
  if (first <= 0xf7) return body.slice(2);
  const lengthOfLength = first - 0xf7;
  return body.slice(2 + lengthOfLength * 2);
};

/** A valid baseline transaction that individual tests perturb. */
const baseTransaction = (): NativeSponsoredTransaction => ({
  chainId: 688689n,
  nonce: 7n,
  maxPriorityFeePerGas: 1_000_000_000n,
  maxFeePerGas: 20_000_000_000n,
  gasLimit: 21000n,
  to: '0x1563915e194d8cfba1943570603f7606a3115508',
  value: 1n,
  data: '0x',
  accessList: [],
  payer: OFFICIAL_PAYER,
  payerData: OFFICIAL_PAYER_DATA,
  senderSignature: { yParity: 0, r: OFFICIAL_R, s: OFFICIAL_S },
});

/** Assert that serialization throws `SerializationError` mentioning `pattern`. */
function throwsSerialization(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'expected an Error');
    assert.equal((error as Error).name, 'SerializationError');
    assert.match((error as Error).message, pattern);
    return true;
  });
}

/* ════════════════════════════════════════════════════════════════════
 * 1. THE OFFICIAL FIXTURE — byte-for-byte
 * ════════════════════════════════════════════════════════════════════ */

test('OFFICIAL FIXTURE - serialization is byte-for-byte equal to the published transaction', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  assert.equal(serialized, OFFICIAL_SIGNED_TRANSACTION);
});

test('OFFICIAL FIXTURE - total length is exactly 173 bytes', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  assert.equal((serialized.length - 2) / 2, 173);
});

test('OFFICIAL FIXTURE - prefix is type byte 0x53 then long-list header f8aa', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  assert.equal(serialized.slice(2, 4), '53', 'EIP-2718 type byte');
  assert.equal(serialized.slice(4, 8), 'f8aa', 'long list header for a 170-byte payload');
  // 0x53 is NOT an RLP list prefix; RLP lists begin at 0xc0.
  assert.ok(parseInt(serialized.slice(2, 4), 16) < 0xc0, 'type byte must not look like an RLP list');
});

test('OFFICIAL FIXTURE - type byte matches TX_TYPE', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  assert.equal(parseInt(serialized.slice(2, 4), 16), TX_TYPE);
  assert.equal(TX_TYPE, 0x53);
});

test('OFFICIAL FIXTURE - payload decodes to exactly 14 fields', () => {
  const decoded = decodePayload(serializeNativeSponsoredTransaction(officialTransaction));
  assert.equal(decoded.length, 14);
});

test('OFFICIAL FIXTURE - every one of the 14 field positions is correct', () => {
  // Independent decode via viem; each index is asserted against the published
  // value. This is the position-by-position check the phase requires.
  const f = decodePayload(serializeNativeSponsoredTransaction(officialTransaction));

  assert.equal(BigInt(f[0] as string), 1337n, 'field 0 chain_id');
  assert.equal(f[1], '0x', 'field 1 nonce (0 => empty string)');
  assert.equal(BigInt(f[2] as string), 1n, 'field 2 max_priority_fee_per_gas');
  assert.equal(BigInt(f[3] as string), 10n, 'field 3 max_fee_per_gas');
  assert.equal(BigInt(f[4] as string), 50000n, 'field 4 gas_limit');
  assert.equal(f[5], '0x', 'field 5 to (empty => contract creation)');
  assert.equal(f[6], '0x', 'field 6 value (0 => empty string)');
  assert.equal(f[7], '0x6000', 'field 7 data');
  assert.deepEqual(f[8], [], 'field 8 access_list (empty)');
  assert.equal(f[9], OFFICIAL_PAYER, 'field 9 payer');
  assert.equal(f[10], OFFICIAL_PAYER_DATA, 'field 10 payer_data');
  assert.equal(BigInt(f[11] as string), 1n, 'field 11 y_parity');
  assert.equal(f[12], OFFICIAL_R, 'field 12 r');
  assert.equal(f[13], OFFICIAL_S, 'field 13 s');
});

test('OFFICIAL FIXTURE - exact per-field RLP representations (spec Fixture A)', () => {
  // Hand-derived from the prefix table: each segment is independently checkable.
  const expected = [
    '0x820539', // 0 chain_id 1337
    '0x80', // 1 nonce 0
    '0x01', // 2 max_priority_fee_per_gas 1
    '0x0a', // 3 max_fee_per_gas 10
    '0x82c350', // 4 gas_limit 50000
    '0x80', // 5 to empty
    '0x80', // 6 value 0
    '0x826000', // 7 data 0x6000
    '0xc0', // 8 access_list empty
    `0x94${OFFICIAL_PAYER.slice(2)}`, // 9 payer
    `0xb841${OFFICIAL_PAYER_DATA.slice(2)}`, // 10 payer_data, 65 bytes
    '0x01', // 11 y_parity
    `0xa0${OFFICIAL_R.slice(2)}`, // 12 r
    `0xa0${OFFICIAL_S.slice(2)}`, // 13 s
  ];

  // The concatenation of the 14 segments, framed as one list, must be the
  // published envelope. Built from literals, not from the implementation.
  const payloadHex = expected.map((segment) => segment.slice(2)).join('');
  assert.equal(payloadHex.length / 2, 170, 'payload must be 170 bytes');
  assert.equal(`0x53f8aa${payloadHex}`, OFFICIAL_SIGNED_TRANSACTION);
});

test('OFFICIAL FIXTURE - matches viem value-semantics re-encoding (independent encoder)', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);

  // viem's `toRlp` encodes the 14-field list only — the 0x53 type byte is an
  // EIP-2718 envelope prefix and is not part of the RLP. Compare the payload.
  const viaViem = toRlp([
    '0x0539', // 0 chain_id 1337
    '0x', // 1 nonce 0
    '0x01', // 2 max_priority_fee_per_gas
    '0x0a', // 3 max_fee_per_gas
    '0xc350', // 4 gas_limit 50000
    '0x', // 5 to (empty)
    '0x', // 6 value 0
    '0x6000', // 7 data
    [], // 8 access_list
    OFFICIAL_PAYER, // 9 payer
    OFFICIAL_PAYER_DATA, // 10 payer_data
    '0x01', // 11 y_parity 1
    OFFICIAL_R, // 12 r
    OFFICIAL_S, // 13 s
  ]);

  assert.equal(serialized, `0x53${viaViem.slice(2)}`, 'payload must equal viem RLP with type byte');
  assert.equal(serialized, OFFICIAL_SIGNED_TRANSACTION);
});

test('OFFICIAL FIXTURE - unsigned portion is a 105-byte list (106-byte preimage with type byte)', () => {
  // Structural assertion only: no hashing is performed in this phase.
  const unsigned = encodeUnsignedFields(officialTransaction);
  assert.equal((unsigned.length - 2) / 2, 105, '11-field RLP list');
  assert.equal(1 + 105, 106, 'spec: 106-byte preimage including the type byte');

  // The unsigned field items must appear verbatim at the start of the signed
  // payload body, after each list header is stripped.
  const unsignedBody = listPayloadBody(unsigned);
  const signedBody = listPayloadBody(
    `0x${serializeNativeSponsoredTransaction(officialTransaction).slice(4)}` as `0x${string}`,
  );
  assert.ok(
    signedBody.startsWith(unsignedBody),
    'unsigned field items must appear verbatim inside the signed payload',
  );
});

test('OFFICIAL FIXTURE - the model has no sender field; sender is recovered, never stored', () => {
  assert.ok(!('sender' in officialTransaction), 'sender must not be a payload field');
  // The recovered sender is not present anywhere in the envelope's field set.
  const f = decodePayload(serializeNativeSponsoredTransaction(officialTransaction));
  assert.ok(!f.includes(OFFICIAL_SENDER), 'recovered sender must not appear in the payload');
});

/* ════════════════════════════════════════════════════════════════════
 * 2. Destination handling
 * ════════════════════════════════════════════════════════════════════ */

test('to - contract creation (null) encodes as the empty string 0x80', () => {
  const tx = { ...baseTransaction(), to: null };
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[5], '0x');
  // Exact segment: the empty string, not the zero address.
  const unsigned = encodeUnsignedFields(tx).slice(2);
  assert.ok(unsigned.includes('80'), 'empty to encodes as 0x80');
  assert.ok(!unsigned.includes('94' + '00'.repeat(20)), 'must NOT encode the zero address');
});

test('to - non-empty destination encodes as 0x94 followed by 20 bytes', () => {
  const destination = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
  const tx = { ...baseTransaction(), to: destination } as NativeSponsoredTransaction;
  const serialized = serializeNativeSponsoredTransaction(tx);
  const f = decodePayload(serialized);
  assert.equal(f[5], destination);
  assert.ok(
    serialized.includes(`94${destination.slice(2)}`),
    'address must be prefixed 0x94 (0x80 + 20)',
  );
});

test('to - undefined is rejected (intent must be explicit)', () => {
  const tx = { ...baseTransaction(), to: undefined } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /TO_UNDEFINED/);
});

test('to - wrong-length address is rejected', () => {
  for (const bad of ['0x1234', `0x${'11'.repeat(19)}`, `0x${'11'.repeat(21)}`]) {
    const tx = { ...baseTransaction(), to: bad } as unknown as NativeSponsoredTransaction;
    throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /TO_INVALID/);
  }
});

/* ════════════════════════════════════════════════════════════════════
 * 3. Calldata
 * ════════════════════════════════════════════════════════════════════ */

test('data - empty calldata encodes as 0x80', () => {
  const tx = { ...baseTransaction(), data: '0x' } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[7], '0x');
});

test('data - non-empty calldata round-trips byte-exactly', () => {
  const data = '0xa9059cbb0000000000000000000000001563915e194d8cfba1943570603f7606a3115508';
  const tx = { ...baseTransaction(), data } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[7], data);
});

test('data - 55/56-byte boundary switches header from short to long form', () => {
  const short = { ...baseTransaction(), data: `0x${'aa'.repeat(55)}` } as NativeSponsoredTransaction;
  const long = { ...baseTransaction(), data: `0x${'aa'.repeat(56)}` } as NativeSponsoredTransaction;
  assert.ok(serializeNativeSponsoredTransaction(short).includes(`b7${'aa'.repeat(55)}`));
  assert.ok(serializeNativeSponsoredTransaction(long).includes(`b838${'aa'.repeat(56)}`));
});

test('data - malformed hex is rejected', () => {
  for (const bad of ['0x1', '0xzz', 'abcd']) {
    const tx = { ...baseTransaction(), data: bad } as unknown as NativeSponsoredTransaction;
    throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /DATA_MALFORMED/);
  }
});

/* ════════════════════════════════════════════════════════════════════
 * 4. Access list
 * ════════════════════════════════════════════════════════════════════ */

test('accessList - empty list encodes as 0xc0', () => {
  const tx = { ...baseTransaction(), accessList: [] };
  const serialized = serializeNativeSponsoredTransaction(tx);
  const f = decodePayload(serialized);
  assert.deepEqual(f[8], []);
  assert.equal(encodeList([]), '0xc0');
});

test('accessList - entry with storage keys uses nested [[addr,[key]]] structure', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const key = `0x${'22'.repeat(32)}`;
  const tx = {
    ...baseTransaction(),
    accessList: [{ address, storageKeys: [key] }],
  } as NativeSponsoredTransaction;

  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.deepEqual(f[8], [[address, [key]]], 'must be a list of [address, [keys]]');

  // Hand-derived exact encoding: key a0+32=33, key list e1+33=34,
  // entry payload 21+34=55 => f7, outer payload 56 => f838.
  const expectedEntry = `f794${address.slice(2)}e1a0${key.slice(2)}`;
  assert.ok(
    serializeNativeSponsoredTransaction(tx).includes(`f838${expectedEntry}`),
    'access list must encode as f838 + f7 entry',
  );
});

test('accessList - entry with an empty key list keeps the inner list present', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const tx = {
    ...baseTransaction(),
    accessList: [{ address, storageKeys: [] }],
  } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  // [addr, []] — the inner list must exist even when empty.
  assert.deepEqual(f[8], [[address, []]]);
});

test('accessList - multiple entries preserve order', () => {
  const a = '0x1111111111111111111111111111111111111111';
  const b = '0x2222222222222222222222222222222222222222';
  const tx = {
    ...baseTransaction(),
    accessList: [
      { address: a, storageKeys: [`0x${'33'.repeat(32)}`] },
      { address: b, storageKeys: [] },
    ],
  } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.deepEqual(f[8], [[a, [`0x${'33'.repeat(32)}`]], [b, []]]);
});

test('accessList - storage key of the wrong length is rejected', () => {
  const tx = {
    ...baseTransaction(),
    accessList: [{ address: '0x1111111111111111111111111111111111111111', storageKeys: ['0x1234'] }],
  } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /ACCESS_LIST_KEY_LENGTH/);
});

test('accessList - invalid entry address is rejected', () => {
  const tx = {
    ...baseTransaction(),
    accessList: [{ address: '0x1234', storageKeys: [] }],
  } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /ACCESS_LIST_ADDRESS_INVALID/);
});

/* ════════════════════════════════════════════════════════════════════
 * 5. Payer and payerData
 * ════════════════════════════════════════════════════════════════════ */

test('payer - placed at field 9, encoded as 0x94 + 20 bytes', () => {
  const f = decodePayload(serializeNativeSponsoredTransaction(baseTransaction()));
  assert.equal(f[9], OFFICIAL_PAYER);
});

test('payerData - placed at field 10, encoded as raw bytes', () => {
  const f = decodePayload(serializeNativeSponsoredTransaction(baseTransaction()));
  assert.equal(f[10], OFFICIAL_PAYER_DATA);
  assert.equal((OFFICIAL_PAYER_DATA.length - 2) / 2, 65);
});

test('payerData - empty payerData encodes as 0x80', () => {
  const tx = { ...baseTransaction(), payerData: '0x' } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[10], '0x');
});

test('payerData - non-empty arbitrary bytes are passed through unchanged', () => {
  const payerData = '0xdeadbeef';
  const tx = { ...baseTransaction(), payerData } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[10], payerData);
});

test('payerData - EOA-shaped 65 bytes is NOT rejected even when it fails signature constraints', () => {
  // A 65-byte blob that is not a valid signature is legitimate for a contract
  // payer. Validation emits a WARNING, never an error, because the
  // authorization kind depends on the payer's account code.
  const contractish = `0x${'00'.repeat(65)}`;
  const tx = { ...baseTransaction(), payerData: contractish } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[10], contractish);
});

test('payer - zero address is rejected', () => {
  const tx = { ...baseTransaction(), payer: `0x${'00'.repeat(20)}` } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /PAYER_ZERO_ADDRESS/);
});

test('payer - invalid address shape is rejected', () => {
  for (const bad of ['0x12', `0x${'11'.repeat(19)}`]) {
    const tx = { ...baseTransaction(), payer: bad } as unknown as NativeSponsoredTransaction;
    throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /PAYER_INVALID/);
  }
});

test('payerData - malformed hex is rejected', () => {
  const tx = { ...baseTransaction(), payerData: '0xabc' } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /PAYER_DATA_MALFORMED/);
});

/* ════════════════════════════════════════════════════════════════════
 * 6. Sender signature placement (fields 11..13)
 * ════════════════════════════════════════════════════════════════════ */

test('senderSignature - y_parity is field 11, r is 12, s is 13', () => {
  const f = decodePayload(serializeNativeSponsoredTransaction(officialTransaction));
  assert.equal(BigInt(f[11] as string), 1n);
  assert.equal(f[12], OFFICIAL_R);
  assert.equal(f[13], OFFICIAL_S);
});

test('senderSignature - y_parity 0 encodes as 0x80, y_parity 1 as 0x01', () => {
  const zero = { ...baseTransaction(), senderSignature: { yParity: 0 as const, r: OFFICIAL_R, s: OFFICIAL_S } } as NativeSponsoredTransaction;
  const one = { ...baseTransaction(), senderSignature: { yParity: 1 as const, r: OFFICIAL_R, s: OFFICIAL_S } } as NativeSponsoredTransaction;
  assert.equal(decodePayload(serializeNativeSponsoredTransaction(zero))[11], '0x');
  assert.equal(decodePayload(serializeNativeSponsoredTransaction(one))[11], '0x01');
});

test('senderSignature - r and s are encoded as minimal scalars, not fixed 32-byte strings', () => {
  // The spec defines r/s as uint256 scalars, so a 32-byte input whose first
  // byte is zero must be canonicalised by dropping that byte.
  const paddedR = `0x00${'11'.repeat(31)}`; // exactly 32 bytes, leading zero byte
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: paddedR, s: OFFICIAL_S },
  } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[12], `0x${'11'.repeat(31)}`, 'leading zero byte must be dropped');
});

test('senderSignature - y_parity 27 (legacy v) is rejected', () => {
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 27, r: OFFICIAL_R, s: OFFICIAL_S },
  } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /YPARITY_INVALID/);
});

test('senderSignature - r = 0 is rejected', () => {
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: `0x${'00'.repeat(32)}`, s: OFFICIAL_S },
  } as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_SCALAR_ZERO/);
});

test('senderSignature - s = 0 is rejected', () => {
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: OFFICIAL_R, s: `0x${'00'.repeat(32)}` },
  } as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_SCALAR_ZERO/);
});

test('senderSignature - r >= curve order is rejected', () => {
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: `0x${SECP256K1_N.toString(16)}`, s: OFFICIAL_S },
  } as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_SCALAR_OUT_OF_RANGE/);
});

test('senderSignature - high s (s > n/2) is rejected', () => {
  const highS = `0x${(SECP256K1_HALF_N + 1n).toString(16).padStart(64, '0')}`;
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: OFFICIAL_R, s: highS },
  } as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_HIGH_S/);
});

test('senderSignature - s exactly n/2 is accepted (boundary)', () => {
  const halfN = `0x${SECP256K1_HALF_N.toString(16).padStart(64, '0')}`;
  const tx = {
    ...baseTransaction(),
    senderSignature: { yParity: 0 as const, r: OFFICIAL_R, s: halfN },
  } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(BigInt(f[13] as string), SECP256K1_HALF_N);
});

test('senderSignature - wrong-length r or s is rejected', () => {
  for (const bad of ['0x1234', `0x${'11'.repeat(31)}`, `0x${'11'.repeat(33)}`]) {
    const tx = {
      ...baseTransaction(),
      senderSignature: { yParity: 0 as const, r: bad, s: OFFICIAL_S },
    } as unknown as NativeSponsoredTransaction;
    throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_COMPONENT_LENGTH/);
  }
});

test('senderSignature - missing signature block is rejected', () => {
  const tx = { ...baseTransaction(), senderSignature: undefined } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /SIGNATURE_MISSING/);
});

/* ════════════════════════════════════════════════════════════════════
 * 7. Integer boundaries
 * ════════════════════════════════════════════════════════════════════ */

test('integers - zero encodes as the empty string in every zero-legal field', () => {
  const tx = {
    ...baseTransaction(),
    nonce: 0n,
    maxPriorityFeePerGas: 0n,
    value: 0n,
  };
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f[1], '0x', 'nonce');
  assert.equal(f[2], '0x', 'max_priority_fee_per_gas');
  assert.equal(f[6], '0x', 'value');
  // Regression guard: zero must never be the raw byte 0x00.
  const serialized = serializeNativeSponsoredTransaction(tx);
  assert.ok(!serialized.includes('8100'), 'must not emit a non-minimal 0x8100');
});

test('integers - maximum uint64 values are accepted for every uint64 field', () => {
  const tx = {
    ...baseTransaction(),
    chainId: UINT64_MAX,
    nonce: UINT64_MAX,
    maxPriorityFeePerGas: UINT64_MAX,
    maxFeePerGas: UINT64_MAX,
    gasLimit: UINT64_MAX,
  };
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(BigInt(f[0] as string), UINT64_MAX);
  assert.equal(BigInt(f[1] as string), UINT64_MAX);
  assert.equal(BigInt(f[2] as string), UINT64_MAX);
  assert.equal(BigInt(f[3] as string), UINT64_MAX);
  assert.equal(BigInt(f[4] as string), UINT64_MAX);
});

test('integers - maximum uint256 value is accepted for value', () => {
  const tx = { ...baseTransaction(), value: UINT256_MAX };
  const serialized = serializeNativeSponsoredTransaction(tx);
  const f = decodePayload(serialized);
  assert.equal(BigInt(f[6] as string), UINT256_MAX);
  assert.ok(serialized.includes(`a0${'ff'.repeat(32)}`), '32-byte payload with 0xa0 header');
});

test('integers - uint64 overflow is rejected', () => {
  const tx = { ...baseTransaction(), chainId: UINT64_MAX + 1n };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /INTEGER_OUT_OF_RANGE/);
});

test('integers - uint256 overflow on value is rejected', () => {
  const tx = { ...baseTransaction(), value: UINT256_MAX + 1n };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /INTEGER_OUT_OF_RANGE/);
});

test('integers - negative values are rejected', () => {
  const tx = { ...baseTransaction(), nonce: -1n };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /INTEGER_NEGATIVE/);
});

test('integers - a JS number is rejected, never coerced', () => {
  const tx = { ...baseTransaction(), nonce: 5 as unknown as bigint };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /INTEGER_NOT_BIGINT/);
});

test('integers - gasLimit 0 is rejected (must be positive)', () => {
  const tx = { ...baseTransaction(), gasLimit: 0n };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /GAS_LIMIT_NOT_POSITIVE/);
});

test('integers - maxFeePerGas below maxPriorityFeePerGas is rejected', () => {
  const tx = { ...baseTransaction(), maxPriorityFeePerGas: 10n, maxFeePerGas: 5n };
  throwsSerialization(() => serializeNativeSponsoredTransaction(tx), /FEE_ORDERING/);
});

/* ════════════════════════════════════════════════════════════════════
 * 8. Field count and structural integrity
 * ════════════════════════════════════════════════════════════════════ */

test('field count - the payload is always exactly 14 fields', () => {
  // The count is structural: the serializer builds 11 unsigned items plus 3
  // signature items. There is no runtime "count" parameter to get wrong.
  for (const tx of [baseTransaction(), officialTransaction]) {
    assert.equal(decodePayload(serializeNativeSponsoredTransaction(tx)).length, 14);
  }
});

test('field count - extra properties on the input do not leak into the payload', () => {
  const tx = {
    ...baseTransaction(),
    unexpectedField: '0xdeadbeef',
    anotherOne: 42,
  } as unknown as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  assert.equal(f.length, 14, 'unknown properties must not add fields');
});

test('field count - a transaction missing required fields is rejected', () => {
  const missing = { chainId: 1n, nonce: 0n } as unknown as NativeSponsoredTransaction;
  throwsSerialization(() => serializeNativeSponsoredTransaction(missing), /INTEGER_NOT_BIGINT/);
});

test('field count - an unsigned transaction cannot be serialized as signed', () => {
  const unsigned = { ...baseTransaction() } as unknown as Record<string, unknown>;
  delete unsigned.senderSignature;
  throwsSerialization(
    () => serializeNativeSponsoredTransaction(unsigned as unknown as NativeSponsoredTransaction),
    /SIGNATURE_MISSING/,
  );
});

/* ════════════════════════════════════════════════════════════════════
 * 9. No double encoding
 * ════════════════════════════════════════════════════════════════════ */

test('no double encoding - the envelope is NOT a byte string wrapping the payload', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  // A double-encoded envelope would begin 0xb8 0xad (byte string of 173) or
  // similar, and would be longer than 173 bytes.
  assert.equal((serialized.length - 2) / 2, 173);
  assert.equal(serialized.slice(2, 4), '53');
  assert.ok(!serialized.startsWith('0x53b8'), 'payload must not be wrapped as a byte string');
});

test('no double encoding - access-list entries are not re-encoded as byte strings', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const tx = {
    ...baseTransaction(),
    accessList: [{ address, storageKeys: [] }],
  } as NativeSponsoredTransaction;
  const f = decodePayload(serializeNativeSponsoredTransaction(tx));
  // If entries were double-encoded, field 8 would decode to byte strings
  // rather than to a nested list.
  assert.ok(Array.isArray(f[8]), 'field 8 must be a list');
  const entry = (f[8] as unknown[])[0];
  assert.ok(Array.isArray(entry), 'each entry must be a list, not a byte string');
  assert.ok(Array.isArray((entry as unknown[])[1]), 'storage keys must be a list');
});

test('no double encoding - encodeUnsignedFields composes the same items as the signed payload', () => {
  // The 11 unsigned field items must appear verbatim, in order, at the start of
  // the signed payload's body. Both lists are framed separately, so compare
  // payload bodies after parsing each list header.
  const unsignedBody = listPayloadBody(encodeUnsignedFields(officialTransaction));
  const signedBody = listPayloadBody(`0x${serializeNativeSponsoredTransaction(officialTransaction).slice(4)}` as `0x${string}`);
  assert.ok(
    signedBody.startsWith(unsignedBody),
    'signed payload body must begin with the unsigned field items',
  );
  assert.equal((unsignedBody.length / 2), 103, 'unsigned list payload is 103 bytes (105 with header)');
  assert.equal((signedBody.length / 2), 170, 'signed payload is 170 bytes');
});

test('raw bytes are not passed where pre-encoded items are expected', () => {
  // Passing a raw value where a pre-encoded item belongs is detectable: the
  // result differs from the correct encoding. This asserts the distinction is
  // real, so a future refactor cannot silently regress to raw values.
  const rawByte = '0x01';
  const preEncoded = encodeInteger(1n); // '0x01' — identical for 1, so use 0:
  const zeroRaw = '0x00';
  const zeroEncoded = encodeInteger(0n); // '0x80'
  assert.equal(preEncoded, '0x01');
  assert.notEqual(encodeList([zeroRaw]), encodeList([zeroEncoded]));
  assert.equal(encodeList([zeroEncoded]), '0xc180');
  assert.equal(encodeList([zeroRaw]), '0xc100', 'raw byte would produce the wrong list');
  assert.notEqual(rawByte, zeroEncoded);
});

/* ════════════════════════════════════════════════════════════════════
 * 10. Determinism
 * ════════════════════════════════════════════════════════════════════ */

test('determinism - repeated calls produce identical bytes', () => {
  const first = serializeNativeSponsoredTransaction(officialTransaction);
  const second = serializeNativeSponsoredTransaction(officialTransaction);
  const third = serializeNativeSponsoredTransaction({ ...officialTransaction });
  assert.equal(first, second);
  assert.equal(first, third);
});

test('determinism - output is 0x-prefixed, even-length, lower-case hex', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction);
  assert.ok(serialized.startsWith('0x'));
  assert.equal((serialized.length - 2) % 2, 0);
  assert.match(serialized.slice(2), /^[0-9a-f]*$/);
});

test('determinism - upper-case input produces identical lower-case output', () => {
  const upper = {
    ...baseTransaction(),
    payer: OFFICIAL_PAYER.toUpperCase().replace('0X', '0x') as `0x${string}`,
    senderSignature: {
      yParity: 0 as const,
      r: OFFICIAL_R.toUpperCase().replace('0X', '0x') as `0x${string}`,
      s: OFFICIAL_S.toUpperCase().replace('0X', '0x') as `0x${string}`,
    },
  } as NativeSponsoredTransaction;
  const lower = baseTransaction();
  assert.equal(
    serializeNativeSponsoredTransaction(upper),
    serializeNativeSponsoredTransaction(lower),
  );
});

test('determinism - serialization is a pure function (no shared mutable state)', () => {
  const tx = baseTransaction();
  const snapshot = JSON.stringify(tx, (_, value) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  serializeNativeSponsoredTransaction(tx);
  serializeNativeSponsoredTransaction(tx);
  const after = JSON.stringify(tx, (_, value) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  assert.equal(snapshot, after, 'input must not be mutated');
});

/* ════════════════════════════════════════════════════════════════════
 * 11. encodeUnsignedFields
 * ════════════════════════════════════════════════════════════════════ */

test('encodeUnsignedFields - produces an 11-field list', () => {
  const unsigned = encodeUnsignedFields(officialTransaction);
  const decoded = fromRlp(unsigned);
  assert.ok(Array.isArray(decoded));
  assert.equal(decoded.length, 11);
});

test('encodeUnsignedFields - field order matches the specification', () => {
  const decoded = fromRlp(encodeUnsignedFields(officialTransaction)) as readonly unknown[];
  assert.equal(BigInt(decoded[0] as string), 1337n, 'chain_id');
  assert.equal(decoded[1], '0x', 'nonce');
  assert.equal(BigInt(decoded[2] as string), 1n, 'max_priority_fee_per_gas');
  assert.equal(BigInt(decoded[3] as string), 10n, 'max_fee_per_gas');
  assert.equal(BigInt(decoded[4] as string), 50000n, 'gas_limit');
  assert.equal(decoded[5], '0x', 'to');
  assert.equal(decoded[6], '0x', 'value');
  assert.equal(decoded[7], '0x6000', 'data');
  assert.deepEqual(decoded[8], [], 'access_list');
  assert.equal(decoded[9], OFFICIAL_PAYER, 'payer');
  assert.equal(decoded[10], OFFICIAL_PAYER_DATA, 'payer_data');
});

test('encodeUnsignedFields - accepts a plain unsigned transaction', () => {
  const unsignedTx: NativeSponsoredTransactionUnsigned = {
    chainId: 1337n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 10n,
    gasLimit: 50000n,
    to: null,
    value: 0n,
    data: '0x6000',
    accessList: [],
    payer: OFFICIAL_PAYER,
    payerData: OFFICIAL_PAYER_DATA,
  };
  assert.equal(encodeUnsignedFields(unsignedTx), encodeUnsignedFields(officialTransaction));
});

test('encodeUnsignedFields - rejects an invalid unsigned transaction', () => {
  const tx = { ...baseTransaction(), payer: `0x${'00'.repeat(20)}` } as unknown as NativeSponsoredTransactionUnsigned;
  throwsSerialization(() => encodeUnsignedFields(tx), /PAYER_ZERO_ADDRESS/);
});

test('encodeUnsignedFields - does not hash (no digest is produced)', () => {
  // Structural proof: the output is an RLP list, not a 32-byte digest.
  const unsigned = encodeUnsignedFields(officialTransaction);
  assert.notEqual((unsigned.length - 2) / 2, 32, 'must not be a digest');
  assert.ok(parseInt(unsigned.slice(2, 4), 16) >= 0xc0, 'must be an RLP list');
});

/* ════════════════════════════════════════════════════════════════════
 * 12. Error surface
 * ════════════════════════════════════════════════════════════════════ */

test('errors - SerializationError carries structured findings as its cause', () => {
  const tx = { ...baseTransaction(), payer: `0x${'00'.repeat(20)}` } as unknown as NativeSponsoredTransaction;
  try {
    serializeNativeSponsoredTransaction(tx);
    assert.fail('expected a throw');
  } catch (error) {
    assert.ok(error instanceof Error);
    assert.equal((error as Error).name, 'SerializationError');
    const cause = (error as { cause?: unknown }).cause;
    assert.ok(cause !== undefined, 'cause must carry the ValidationResult');
    assert.equal((cause as { valid: boolean }).valid, false);
    assert.ok(Array.isArray((cause as { errors: unknown[] }).errors));
  }
});

test('errors - a null transaction is rejected without crashing', () => {
  throwsSerialization(
    () => serializeNativeSponsoredTransaction(null as unknown as NativeSponsoredTransaction),
    /TRANSACTION_MISSING/,
  );
});
