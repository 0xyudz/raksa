/**
 * RAKSA — Digest Computation Tests (type 0x53)
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────
 * No case here asserts a digest equals a value produced by the function under
 * test. Every expectation is one of:
 *
 *   (a) the official Pharos chain-1337 fixture, published by the proposal
 *       authors — an external oracle, not RAKSA output;
 *   (b) a byte literal hand-derived from the specification's prefix table;
 *   (c) an independent re-encode using viem's `toRlp` VALUE semantics, which
 *       shares no code with `rlp-primitives.ts` (that module deliberately does
 *       not delegate list framing to `toRlp`, so the two paths are genuinely
 *       distinct implementations of the same RLP rules).
 *
 * ── SCOPE LIMIT (required statement) ─────────────────────────────────
 * The official vector verifies digest CONSTRUCTION and ENCODING only. It does
 * not verify signature authenticity, successful network execution, or Atlantic
 * Testnet conformance. A matching digest proves the formula is right; it proves
 * nothing about whether any chain accepts the result.
 *
 * ── WHAT IS NOT TESTED HERE ─────────────────────────────────────────
 * Recovery, address comparison, signing, key handling, transaction hashing as
 * a public API, ABI encoding, and RPC are all out of scope for this file.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { keccak256, toRlp } from 'viem';

import {
  TX_TYPE,
  type NativeSponsoredTransaction,
  type NativeSponsoredTransactionUnsigned,
} from './protocol.js';
import { encodeUnsignedFields, serializeNativeSponsoredTransaction } from './encoding/envelope.js';
import {
  PAYER_AUTHORIZATION_MAGIC,
  computePayerDigest,
  computeSenderDigest,
} from './digests.js';

/* ────────────────────────────────────────────────────────────────────
 * Official Pharos chain-1337 fixture — verbatim, no byte altered.
 * Source: Pharos sponsored_transaction proposal, via spec §5.1.
 * ──────────────────────────────────────────────────────────────────── */

const OFFICIAL_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';

const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508';

const OFFICIAL_SENDER_DIGEST =
  '0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761';
const OFFICIAL_PAYER_DIGEST =
  '0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143';
const OFFICIAL_TRANSACTION_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

const OFFICIAL_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0';
const OFFICIAL_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** The official fixture as a typed transaction. */
function officialTransaction(): NativeSponsoredTransaction {
  return {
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
}

/** The official fixture stripped to fields 0..10. */
function officialUnsigned(): NativeSponsoredTransactionUnsigned {
  const { senderSignature: _ignored, ...unsigned } = officialTransaction();
  return unsigned;
}

/* ────────────────────────────────────────────────────────────────────
 * 1. Official fixture — the primary oracle
 * ──────────────────────────────────────────────────────────────────── */

test('sender_digest matches the published chain-1337 fixture exactly', () => {
  assert.equal(computeSenderDigest(officialTransaction()), OFFICIAL_SENDER_DIGEST);
});

test('payer_digest matches the published chain-1337 fixture exactly', () => {
  assert.equal(
    computePayerDigest(officialTransaction(), OFFICIAL_SENDER),
    OFFICIAL_PAYER_DIGEST,
  );
});

test('digests are computed identically for signed and unsigned inputs', () => {
  // `computeSenderDigest` accepts the unsigned shape, so a caller need not hold
  // a signature to hash. Same fields ⇒ same digest.
  assert.equal(computeSenderDigest(officialUnsigned()), OFFICIAL_SENDER_DIGEST);
  assert.equal(
    computePayerDigest(officialUnsigned(), OFFICIAL_SENDER),
    OFFICIAL_PAYER_DIGEST,
  );
});

test('sender signature fields are excluded from the sender digest', () => {
  const tx = officialTransaction();
  const altered: NativeSponsoredTransaction = {
    ...tx,
    senderSignature: { yParity: 0, r: OFFICIAL_R, s: OFFICIAL_S },
  };
  // Only y_parity changed; the digest must not move, because fields 11..13 are
  // the signature OVER the digest, not inputs to it.
  assert.equal(computeSenderDigest(altered), OFFICIAL_SENDER_DIGEST);
});

/* ────────────────────────────────────────────────────────────────────
 * 2. Envelope compatibility — the digest layer must not disturb encoding
 * ──────────────────────────────────────────────────────────────────── */

test('signed envelope still matches the published fixture byte-for-byte', () => {
  assert.equal(
    serializeNativeSponsoredTransaction(officialTransaction()),
    OFFICIAL_SIGNED_TRANSACTION,
  );
});

test('published transaction_hash equals keccak256 of the published envelope', () => {
  const serialized = serializeNativeSponsoredTransaction(officialTransaction());
  assert.equal(keccak256(serialized), OFFICIAL_TRANSACTION_HASH);
  // Independent path: hash the published bytes directly, not our output.
  assert.equal(keccak256(OFFICIAL_SIGNED_TRANSACTION), OFFICIAL_TRANSACTION_HASH);
});

test('the sender-digest RLP list is a byte-exact prefix of the signed envelope', () => {
  const unsignedList = encodeUnsignedFields(officialTransaction());
  const serialized = serializeNativeSponsoredTransaction(officialTransaction());

  // Strip the type byte from both, then the list header (2 bytes: 0xf8 0xaa).
  const serializedBody = serialized.slice(2);
  assert.equal(serializedBody.startsWith('53f8aa'), true);
  const serializedItems = serializedBody.slice(6); // 2 type-byte chars + 4 header chars

  const unsignedBody = unsignedList.slice(2);
  assert.equal(unsignedBody.startsWith('f867'), true);
  const unsignedItems = unsignedBody.slice(4); // 4 header chars

  // The 11 unsigned fields must be the first bytes of the 14-field payload.
  // This is the anti-duplication invariant: one definition of the field list.
  assert.equal(
    serializedItems.startsWith(unsignedItems),
    true,
    'encodeUnsignedFields output must be a prefix of the full payload',
  );
});

test('sender digest is exactly keccak256(0x53 || encodeUnsignedFields(tx))', () => {
  const unsignedList = encodeUnsignedFields(officialTransaction());
  const recomputed = keccak256(`0x53${unsignedList.slice(2)}`);
  assert.equal(recomputed, OFFICIAL_SENDER_DIGEST);
  assert.equal(computeSenderDigest(officialTransaction()), recomputed);
});

/* ────────────────────────────────────────────────────────────────────
 * 3. Structural / domain-separation invariants
 * ──────────────────────────────────────────────────────────────────── */

test('PAYER_AUTHORIZATION_MAGIC is exactly the byte 0x00', () => {
  assert.equal(PAYER_AUTHORIZATION_MAGIC, 0x00);
});

test('TX_TYPE is exactly 0x53', () => {
  assert.equal(TX_TYPE, 0x53);
});

test('sender preimage is 106 bytes: 0x53 || 0xf867 || 103 payload bytes', () => {
  const unsignedList = encodeUnsignedFields(officialTransaction());
  // 105-byte list = 2-byte header (0xf8 0x67) + 103-byte payload.
  assert.equal((unsignedList.length - 2) / 2, 105);
  const preimageBytes = 1 + (unsignedList.length - 2) / 2;
  assert.equal(preimageBytes, 106);
});

test('payer preimage is 33 bytes: 0x53 || 0x00 || 0xde || 30 payload bytes', () => {
  // Rebuild the six-field list independently with viem's VALUE semantics.
  // `toRlp` treats each hex string as raw bytes, so minimal scalars are
  // supplied already-minimal and this path shares no code with our encoder.
  const independentList = toRlp([
    '0x0539', // chain_id  1337
    OFFICIAL_SENDER, // sender
    '0x', // nonce     0  -> empty byte string
    '0x01', // max_priority_fee_per_gas 1
    '0x0a', // max_fee_per_gas 10
    '0xc350', // gas_limit 50000
  ]);

  // 31-byte list = 1-byte header (0xde) + 30-byte payload.
  assert.equal(independentList, '0xde8205399419e7e376e7c213b7e7e7e46cc70a5dd086daff2a80010a82c350');
  assert.equal((independentList.length - 2) / 2, 31);

  const preimageBytes = 2 + (independentList.length - 2) / 2;
  assert.equal(preimageBytes, 33);
});

test('domain separation is structural: byte index 2 differs by construction', () => {
  const unsignedList = encodeUnsignedFields(officialTransaction());
  const senderListFirstByte = parseInt(unsignedList.slice(2, 4), 16);

  // A sender preimage's third byte is an RLP LIST prefix, always >= 0xc0.
  assert.equal(senderListFirstByte >= 0xc0, true, 'sender list must start with a list prefix');

  // A payer preimage's third byte is ALWAYS the magic 0x00, which is < 0xc0.
  // The two preimage families therefore cannot collide for any field values.
  assert.equal(PAYER_AUTHORIZATION_MAGIC < 0xc0, true);
  assert.notEqual(senderListFirstByte, PAYER_AUTHORIZATION_MAGIC);
});

test('payer digest is reproduced independently via viem toRlp', () => {
  // Independent oracle for the six-field list, then hash the preimage.
  const independentList = toRlp([
    '0x0539',
    OFFICIAL_SENDER,
    '0x',
    '0x01',
    '0x0a',
    '0xc350',
  ]);
  const independentDigest = keccak256(`0x5300${independentList.slice(2)}`);
  assert.equal(independentDigest, OFFICIAL_PAYER_DIGEST);
  assert.equal(
    computePayerDigest(officialTransaction(), OFFICIAL_SENDER),
    independentDigest,
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 4. Address normalisation — casing must never affect the digest
 * ──────────────────────────────────────────────────────────────────── */

test('payer digest is identical for checksummed, lowercase, and uppercase sender', () => {
  const tx = officialTransaction();
  const checksummed = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
  const lowercase = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
  const uppercase = '0x19E7E376E7C213B7E7E7E46CC70A5DD086DAFF2A';

  const a = computePayerDigest(tx, checksummed);
  const b = computePayerDigest(tx, lowercase);
  const c = computePayerDigest(tx, uppercase);

  assert.equal(a, OFFICIAL_PAYER_DIGEST);
  assert.equal(b, OFFICIAL_PAYER_DIGEST);
  assert.equal(c, OFFICIAL_PAYER_DIGEST);
});

test('payer digest rejects a malformed sender address', () => {
  const tx = officialTransaction();
  for (const bad of [
    '0x1234',
    'not-an-address',
    '',
    '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2', // 39 nibbles
    '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2aa', // 41 nibbles
    '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a', // missing 0x
  ]) {
    assert.throws(
      () => computePayerDigest(tx, bad as `0x${string}`),
      /computePayerDigest/,
      `expected rejection for ${JSON.stringify(bad)}`,
    );
  }
});

/* ────────────────────────────────────────────────────────────────────
 * 5. Field-binding matrix — mirrors audit §2.1 and §3.1
 * ──────────────────────────────────────────────────────────────────── */

test('sender digest changes when ANY of the eleven fields changes', () => {
  const base = officialTransaction();
  const baseline = computeSenderDigest(base);

  const mutations: Array<[string, Partial<NativeSponsoredTransactionUnsigned>]> = [
    ['chainId', { chainId: 1338n }],
    ['nonce', { nonce: 1n }],
    ['maxPriorityFeePerGas', { maxPriorityFeePerGas: 2n }],
    ['maxFeePerGas', { maxFeePerGas: 11n }],
    ['gasLimit', { gasLimit: 50001n }],
    ['to', { to: '0x1111111111111111111111111111111111111111' }],
    ['value', { value: 1n }],
    ['data', { data: '0x6001' }],
    [
      'accessList',
      {
        accessList: [
          { address: '0x1111111111111111111111111111111111111111', storageKeys: [] },
        ],
      },
    ],
    ['payer', { payer: '0x2222222222222222222222222222222222222222' }],
    ['payerData', { payerData: '0xdeadbeef' }],
  ];

  // Sanity: the matrix must cover all eleven unsigned fields.
  assert.equal(mutations.length, 11);

  for (const [label, patch] of mutations) {
    const mutated = { ...base, ...patch };
    assert.notEqual(
      computeSenderDigest(mutated),
      baseline,
      `sender digest must change when ${label} changes`,
    );
  }
});

test('payer digest changes when any of the six bound fields changes', () => {
  const base = officialTransaction();
  const baseline = computePayerDigest(base, OFFICIAL_SENDER);

  const mutations: Array<[string, Partial<NativeSponsoredTransactionUnsigned>]> = [
    ['chainId', { chainId: 1338n }],
    ['nonce', { nonce: 1n }],
    ['maxPriorityFeePerGas', { maxPriorityFeePerGas: 2n }],
    ['maxFeePerGas', { maxFeePerGas: 11n }],
    ['gasLimit', { gasLimit: 50001n }],
  ];

  for (const [label, patch] of mutations) {
    const mutated = { ...base, ...patch };
    assert.notEqual(
      computePayerDigest(mutated, OFFICIAL_SENDER),
      baseline,
      `payer digest must change when ${label} changes`,
    );
  }

  // The sixth bound field is `sender`, passed separately.
  assert.notEqual(
    computePayerDigest(base, '0x2222222222222222222222222222222222222222'),
    baseline,
    'payer digest must change when sender changes',
  );
});

test('payer digest is unchanged when only unbound fields change', () => {
  const base = officialTransaction();
  const baseline = computePayerDigest(base, OFFICIAL_SENDER);

  const mutations: Array<[string, Partial<NativeSponsoredTransactionUnsigned>]> = [
    ['to', { to: '0x1111111111111111111111111111111111111111' }],
    ['value', { value: 12345n }],
    ['data', { data: '0xdeadbeef' }],
    [
      'accessList',
      {
        accessList: [
          {
            address: '0x1111111111111111111111111111111111111111',
            storageKeys: [`0x${'11'.repeat(32)}`],
          },
        ],
      },
    ],
    ['payer', { payer: '0x2222222222222222222222222222222222222222' }],
    ['payerData', { payerData: '0x' }],
  ];

  for (const [label, patch] of mutations) {
    const mutated = { ...base, ...patch };
    assert.equal(
      computePayerDigest(mutated, OFFICIAL_SENDER),
      baseline,
      `payer digest must NOT change when only ${label} changes`,
    );
  }
});

/* ────────────────────────────────────────────────────────────────────
 * 6. Fail-closed on invalid payloads
 * ──────────────────────────────────────────────────────────────────── */

test('computeSenderDigest rejects an invalid unsigned payload', () => {
  const base = officialTransaction();

  // gasLimit must be positive.
  assert.throws(
    () => computeSenderDigest({ ...base, gasLimit: 0n }),
    /computeSenderDigest|encodeUnsignedFields/,
  );

  // maxFeePerGas must cover maxPriorityFeePerGas.
  assert.throws(
    () => computeSenderDigest({ ...base, maxFeePerGas: 1n, maxPriorityFeePerGas: 10n }),
    /computeSenderDigest|encodeUnsignedFields/,
  );

  // `payer` must not be the zero address.
  assert.throws(
    () => computeSenderDigest({ ...base, payer: `0x${'0'.repeat(40)}` }),
    /computeSenderDigest|encodeUnsignedFields/,
  );

  // `to` must be explicit: undefined is ambiguous, not "creation".
  assert.throws(
    () => computeSenderDigest({ ...base, to: undefined as unknown as null }),
    /computeSenderDigest|encodeUnsignedFields/,
  );
});

test('computePayerDigest rejects an invalid unsigned payload', () => {
  const base = officialTransaction();
  assert.throws(
    () => computePayerDigest({ ...base, chainId: -1n }, OFFICIAL_SENDER),
    /computePayerDigest/,
  );
  assert.throws(
    () => computePayerDigest({ ...base, data: '0xzz' }, OFFICIAL_SENDER),
    /computePayerDigest/,
  );
});

test('computeSenderDigest is deterministic', () => {
  const a = computeSenderDigest(officialTransaction());
  const b = computeSenderDigest(officialTransaction());
  assert.equal(a, b);
  assert.equal(a.length, 66); // 0x + 32 bytes
});
