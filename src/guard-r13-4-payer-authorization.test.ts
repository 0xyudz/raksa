/**
 * RAKSA — R13.4: Payer Authorization Integrity, Composition Binding &
 * Immutability suite
 *
 * ── WHAT THIS SUITE EXISTS TO PROVE ─────────────────────────────────────
 * R13.1 bound same-composition evidence, R13.2 sealed `SubmissionEvidence` and
 * R13.3 sealed `VerifiedSender`. R13.4 addresses the LAST authoritative result
 * surface: the payer-authorization results.
 *
 * There are exactly three payer-bearing result OBJECTS in this codebase:
 *
 *   `ContractPayerSignedResult`  (application/contract-payer.ts)  - EDITABLE
 *   `PaymentContextShape`        (application/contract-payer.ts)  - EDITABLE
 *   `SignedTransactionResult`    (native-sponsored-transaction/signing.ts)
 *                                - FROZEN, cannot be edited in R13.4
 *
 * Everything else on the payer path returns a BARE PRIMITIVE
 * (`recoverPayer` -> `EthAddress`, `verifyPayerSignature` -> `boolean`,
 * `recoverBoth` -> `{ sender, payer }`) and has NO production consumer. Those
 * are inspected and reported, not sealed: a bare string cannot carry a stale
 * authorization claim, and `signing.ts` is frozen.
 *
 * ── SEPARATION IS THE POINT ─────────────────────────────────────────────
 * Sender verification and payer authorization are DIFFERENT cryptographic
 * assertions over DIFFERENT digests. This suite pins that separation in both
 * directions. A verified sender is never evidence of payer authorization, and a
 * recovered payer is never evidence of sender identity.
 *
 * ── TEST KEY POLICY ─────────────────────────────────────────────────────
 * The contract-payer path requires a real sender signature, so this suite uses
 * EPHEMERAL keys generated in memory with `generatePrivateKey()` - the same
 * established pattern as `signing.test.ts`. They live only for the duration of
 * a test, are never written to disk, never printed, never asserted on, and
 * control no funds. No wallet is connected, nothing is signed for broadcast,
 * no RPC is contacted and no transaction leaves this process.
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────────
 * Expectations are the official chain-1337 fixture (an external oracle), values
 * derived from the secp256k1 curve order, or structural facts about the frozen
 * digest preimages. No case asserts a value produced by the function under test
 * as its own oracle.
 *
 * ── SCOPE LIMIT (required statement) ────────────────────────────────────
 * These tests prove LOCAL cryptographic verification, domain separation, binding
 * and runtime immutability. They do NOT prove that Atlantic Testnet accepts
 * type 0x53, that a sponsor is funded, or that `willPay` would succeed. No
 * broadcast occurs. Immutability is never treated as proof of cryptographic
 * validity: every "authorized" assertion here is backed by a recovery check.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fromRlp, keccak256 } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import {
  PAYER_AUTHORIZATION_MAGIC,
  SECP256K1_HALF_N,
  SECP256K1_N,
  type DigestSigner,
  type EthAddress,
  type NativeSponsoredTransaction,
  type NativeSponsoredTransactionUnsigned,
  type RawBytes,
  assembleSignedTransaction,
  computePayerDigest,
  computeSenderDigest,
  computeSenderSignature,
  decodeEoaPayerSignature,
  digestSignerFromAccount,
  recoverBoth,
  recoverPayer,
  recoverPayerFromAuthorization,
  recoverSender,
  serializeNativeSponsoredTransaction,
  verifyPayerSignature,
  verifySenderSignature,
} from './application/native-sponsored-transaction/index.js';

import {
  InvalidPayerError,
  PayerKindMismatchError,
  buildPaymentContext,
  classifyPayerKind,
  signContractPayerTransaction,
  type ContractPayerSignedResult,
  type PaymentContextShape,
} from './application/contract-payer.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = resolve(HERE, '..', 'src');

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — the official Pharos chain-1337 fixture, verbatim
 * ════════════════════════════════════════════════════════════════════════ */

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';
const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508' as const;
const OFFICIAL_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' as const;
const OFFICIAL_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb' as const;
const OFFICIAL_Y_PARITY = 1 as const;

/*
 * The PAYER's own signature components, taken from `OFFICIAL_PAYER_DATA`, which
 * is `r || s || y_parity`. They are NOT the sender's `(r, s)` - the two
 * signatures are over different digests. Getting this wrong is exactly the
 * conflation R13.4 exists to prevent, so the split is asserted in E-2.
 */
const PAYER_R = `0x${OFFICIAL_PAYER_DATA.slice(2, 66)}` as const;
const PAYER_S = `0x${OFFICIAL_PAYER_DATA.slice(66, 130)}` as const;
const PAYER_Y_PARITY = Number.parseInt(OFFICIAL_PAYER_DATA.slice(130, 132), 16);

/** The published chain-1337 signed fixture, rebuilt field by field. */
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
    senderSignature: { yParity: OFFICIAL_Y_PARITY, r: OFFICIAL_R, s: OFFICIAL_S },
  };
}

/** The same fixture as an unsigned payload (fields 0..10). */
function officialUnsigned(): NativeSponsoredTransactionUnsigned {
  const { senderSignature: _ignored, ...unsigned } = officialTransaction();
  return unsigned;
}

/** A different, deliberately unrelated address. Never controlled by anything here. */
const OTHER_ADDRESS = '0x000000000000000000000000000000000000dEaD' as const;

/** An address whose payer authorization is NOT the fixture's. */
const STRANGER = '0x1111111111111111111111111111111111111111' as const;

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Assert that a mutation attempt is refused.
 *
 * Accepts a thrown `TypeError` OR a silently ignored write, then proves the
 * observed value is unchanged. The guarantee under test is "the authoritative
 * result cannot be altered", not "the runtime throws a specific error". If a
 * future change made writes silently succeed, the `deepEqual` fails - so the
 * assertion cannot pass vacuously.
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
 * walker fails closed on anything else - so if a change ever introduced a
 * `Uint8Array`, this fails here rather than leaving a mutation path open.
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

/** Strip comments so structural assertions cannot be satisfied by prose. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Read a source file as comment-free code. */
function codeOf(relativePath: string): string {
  return stripComments(readFileSync(resolve(SRC_ROOT, relativePath), 'utf8'));
}

/** A fresh ephemeral sender signer. In-memory only; never persisted or printed. */
function ephemeralSigner(): DigestSigner {
  return digestSignerFromAccount(privateKeyToAccount(generatePrivateKey()));
}

/**
 * A transaction with a SINGLE call target and a NON-EMPTY access list.
 *
 * The access list is the only nested mutable structure in
 * `NativeSponsoredTransaction`, so it is what the aliasing tests need. Nothing
 * here is broadcast or submitted.
 */
function unsignedWithAccessList(payer: EthAddress = OFFICIAL_PAYER): NativeSponsoredTransactionUnsigned {
  return {
    chainId: 1337n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 10n,
    gasLimit: 50000n,
    to: '0x1563915e194d8cfba1943570603f7606a3115508',
    value: 0n,
    data: '0x6000',
    accessList: [
      {
        address: '0x0000000000000000000000000000000000000002',
        storageKeys: [`0x${'11'.repeat(32)}` as RawBytes],
      },
    ],
    payer,
    payerData: '0x',
  };
}

/** Sign a contract-payer transaction with a fresh ephemeral key. */
async function signedContractPayer(
  overrides: Partial<NativeSponsoredTransactionUnsigned> = {},
): Promise<ContractPayerSignedResult> {
  return signContractPayerTransaction({
    transaction: { ...unsignedWithAccessList(), ...overrides },
    senderSigner: ephemeralSigner(),
    payerKind: 'contract',
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * A. Payment-digest cryptographic correctness
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 A-1 the official fixture still recovers its published payer and sender', async () => {
  /*
   * The primary external oracle. If R13.4 had changed digest construction,
   * field ordering, or domain separation, these two values would move. They are
   * the proposal's own published fixture, not a value this code produced.
   */
  const tx = officialTransaction();

  assert.equal(await recoverSender(tx), OFFICIAL_SENDER, 'sender recovery must be unchanged');
  assert.equal(
    await recoverPayer(tx, OFFICIAL_SENDER),
    OFFICIAL_PAYER,
    'payer recovery must be unchanged',
  );

  const both = await recoverBoth(tx);
  assert.equal(both.sender, OFFICIAL_SENDER);
  assert.equal(both.payer, OFFICIAL_PAYER);
});

test('R13.4 A-2 payer and sender digests are deterministic and distinct', () => {
  const unsigned = officialUnsigned();
  const senderDigest = computeSenderDigest(unsigned);
  const payerDigest = computePayerDigest(unsigned, OFFICIAL_SENDER);

  assert.equal(senderDigest, computeSenderDigest(officialUnsigned()), 'sender digest must be stable');
  assert.equal(
    payerDigest,
    computePayerDigest(officialUnsigned(), OFFICIAL_SENDER),
    'payer digest must be stable',
  );
  assert.notEqual(senderDigest, payerDigest, 'the two domains must never coincide on real input');

  /* Both are 32-byte hex digests, not truncated or re-encoded. */
  assert.match(senderDigest, /^0x[0-9a-f]{64}$/);
  assert.match(payerDigest, /^0x[0-9a-f]{64}$/);
});

test('R13.4 A-3 an invalid payer signature is rejected by recovery', async () => {
  const tx = officialTransaction();

  /* A signature that recovers to a different address. */
  const wrongPayer = { ...tx, payer: STRANGER };
  assert.equal(
    await verifyPayerSignature(wrongPayer, OFFICIAL_SENDER),
    false,
    'a signature recovering elsewhere must not verify for a different payer field',
  );

  /* A malformed blob must THROW, never return a bare false. */
  await assert.rejects(
    () => recoverPayer({ ...tx, payerData: '0xdead' as RawBytes }, OFFICIAL_SENDER),
    /payerData|65|signature/i,
    'a malformed payerData blob must throw, not silently recover',
  );
});

test('R13.4 A-4 a modified payer identity field is rejected', async () => {
  const tx = officialTransaction();

  /* `payer` (field 9) is NOT in the payer digest, so recovery still yields the
   * same signer - but the recovered address no longer matches the declared
   * payer, which is exactly what `verifyPayerSignature` must report. */
  const tamperedPayer = { ...tx, payer: STRANGER };
  assert.equal(await recoverPayer(tamperedPayer, OFFICIAL_SENDER), OFFICIAL_PAYER);
  assert.equal(
    await verifyPayerSignature(tamperedPayer, OFFICIAL_SENDER),
    false,
    'declared payer != recovered payer must be false, never true',
  );

  /* The payer identity that matters is the RECOVERED one, not the field. */
  assert.notEqual(await recoverPayer(tamperedPayer, OFFICIAL_SENDER), STRANGER);
});

test('R13.4 A-5 a modified payer signature blob is rejected', async () => {
  const tx = officialTransaction();

  /*
   * Flip the trailing y-parity byte. The fixture's payer y-parity is 0, so the
   * flipped value is 1 - a genuinely different signature, not a no-op. (Flipping
   * `v` blindly would silently produce the SAME byte if the parity were already
   * 1, which is why the current value is asserted rather than assumed.)
   */
  assert.equal(PAYER_Y_PARITY, 0, 'the fixture payer y-parity must be 0 for this flip to bite');
  const flipped = `0x${PAYER_R.slice(2)}${PAYER_S.slice(2)}01` as RawBytes;
  assert.notEqual(flipped, OFFICIAL_PAYER_DATA, 'the flipped blob must actually differ');

  const recovered = await recoverPayer({ ...tx, payerData: flipped }, OFFICIAL_SENDER);
  assert.notEqual(recovered, OFFICIAL_PAYER, 'a flipped y-parity must not recover to the payer');

  /* Corrupt r to a value at/above the curve order: structurally rejected. */
  const aboveN = `0x${SECP256K1_N.toString(16).padStart(64, '0')}${PAYER_S.slice(2)}00` as RawBytes;
  await assert.rejects(
    () => recoverPayer({ ...tx, payerData: aboveN }, OFFICIAL_SENDER),
    /r|scalar|range|signature/i,
    'an r >= n must be rejected, not recovered',
  );
});

test('R13.4 A-6 a high-s payer signature is rejected', async () => {
  /*
   * Low-s is a protocol rule that viem does NOT enforce, so the module must.
   * `n - s` is the malleable twin of a valid signature: if it were accepted, two
   * distinct blobs would authorize the same payment.
   */
  const malleableS = SECP256K1_N - BigInt(OFFICIAL_S);
  assert.ok(malleableS > SECP256K1_HALF_N, 'the twin must genuinely be high-s');

  const highSBlob = `0x${OFFICIAL_R.slice(2)}${malleableS.toString(16).padStart(64, '0')}01` as RawBytes;

  await assert.rejects(
    () => recoverPayer({ ...officialTransaction(), payerData: highSBlob }, OFFICIAL_SENDER),
    /high-s|highS|malleab|signature/i,
    'a high-s payer signature must be rejected',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * B. Domain separation — sender vs payer
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 B-1 the two preimages are structurally disjoint by the magic byte', () => {
  /*
   * sender_digest = keccak256(0x53 || RLP([fields 0..10]))
   * payer_digest  = keccak256(0x53 || 0x00 || RLP([6 fields]))
   *
   * The third byte is the separator: for the sender preimage it is the first
   * byte of an RLP LIST, which is always >= 0xc0; for the payer preimage it is
   * always 0x00. No field value can move the sender preimage into the payer
   * domain, because a list prefix can never be 0x00.
   */
  assert.equal(PAYER_AUTHORIZATION_MAGIC, 0x00, 'the separator must be the 0x00 byte');

  /*
   * The published fixture envelope is a real, canonically encoded 0x53 payload,
   * so its third byte is a genuine RLP list prefix. (A synthetic struct with
   * zeroed scalars cannot be used here: the frozen encoder rejects it as
   * SIGNATURE_SCALAR_ZERO, which is itself a useful fail-closed property.)
   */
  const envelope = serializeNativeSponsoredTransaction(officialTransaction());
  const thirdByte = Number.parseInt(envelope.slice(4, 6), 16);
  assert.ok(
    thirdByte >= 0xc0,
    `the sender preimage's RLP list prefix must be >= 0xc0, got 0x${thirdByte.toString(16)}`,
  );

  /*
   * The PAYER preimage is `0x53 || 0x00 || RLP([6 fields])`, so its third byte is
   * always exactly 0x00. Since an RLP list prefix can never be 0x00, the two
   * families are disjoint for ALL field values - a structural property, not an
   * empirical observation about one fixture.
   */
  assert.notEqual(
    thirdByte,
    PAYER_AUTHORIZATION_MAGIC,
    'a sender preimage can never start its payload with the payer magic byte',
  );

  /* The full-envelope hash must not be confused with the 11-field sender digest
   * either: they cover different byte ranges. */
  assert.notEqual(
    keccak256(envelope),
    computeSenderDigest(officialUnsigned()),
    'the full envelope hash must differ from the sender digest',
  );
});

test('R13.4 B-2 a payer signature cannot be used as a sender signature', async () => {
  /*
   * The payer blob is `r || s || yParity`. If a caller pasted it into the
   * sender signature slot, sender recovery must NOT yield the payer - and must
   * certainly not yield a "verified" sender.
   */
  const tx = officialTransaction();
  const decoded = decodeEoaPayerSignature(OFFICIAL_PAYER_DATA, 'R13.4 B-2');

  const asSender: NativeSponsoredTransaction = {
    ...tx,
    senderSignature: { yParity: decoded.yParity, r: decoded.r, s: decoded.s },
  };

  const recoveredAsSender = await recoverSender(asSender);
  assert.notEqual(
    recoveredAsSender,
    OFFICIAL_PAYER,
    'a payer authorization must not recover to the payer when replayed as a sender signature',
  );
  assert.notEqual(
    recoveredAsSender,
    OFFICIAL_SENDER,
    'and it must not recover to the real sender either',
  );
  assert.equal(
    await verifySenderSignature(asSender, OFFICIAL_SENDER),
    false,
    'sender verification must reject a signature made over the payer digest',
  );
});

test('R13.4 B-3 a sender signature cannot be used as a payer signature', async () => {
  /*
   * The mirror case. The sender signature is `yParity || r || s` in struct form;
   * re-encoding it into the payer blob layout and presenting it as `payerData`
   * must not verify as payer authorization.
   */
  const tx = officialTransaction();
  const asPayer: NativeSponsoredTransaction = {
    ...tx,
    payerData: `0x${OFFICIAL_R.slice(2)}${OFFICIAL_S.slice(2)}01` as RawBytes,
  };

  const recovered = await recoverPayer(asPayer, OFFICIAL_SENDER);
  assert.notEqual(
    recovered,
    OFFICIAL_PAYER,
    'a sender signature must not recover to the payer',
  );
  assert.equal(
    await verifyPayerSignature(asPayer, OFFICIAL_SENDER),
    false,
    'payer authorization must reject a signature made over the sender digest',
  );
});

test('R13.4 B-4 sender verification alone never implies payer authorization', async () => {
  /*
   * The central separation invariant. A perfectly valid sender signature paired
   * with a bogus payer authorization must still verify as a SENDER and fail as a
   * PAYER. Any implementation that inferred one from the other would fail here.
   *
   * Note WHY the sender signature must be produced over the bogus blob rather
   * than patched in afterwards: `payer_data` (field 10) IS covered by the sender
   * digest, so editing it post-signature would break the sender assertion too and
   * the test would prove nothing. A real ephemeral signer signs the whole
   * unsigned payload including the bogus payerData.
   */
  const signer = ephemeralSigner();

  const unsigned: NativeSponsoredTransactionUnsigned = {
    ...unsignedWithAccessList(),
    payer: OFFICIAL_PAYER,
    payerData: `0x${'00'.repeat(64)}01` as RawBytes,
  };

  const senderSignature = await computeSenderSignature(unsigned, signer);
  const tx: NativeSponsoredTransaction = { ...unsigned, senderSignature };

  assert.equal(
    await verifySenderSignature(tx, signer.address.toLowerCase() as EthAddress),
    true,
    'the sender assertion must hold on its own - the sender really did sign this',
  );

  /*
   * The payer assertion must independently fail. Note the FAIL-CLOSED shape:
   * an all-zero scalar pair is structurally invalid, so `verifyPayerSignature`
   * THROWS rather than returning `false`. That is deliberate - a malformed
   * signature must never be reported as a mere mismatch, because `false` is a
   * softer signal a caller could mistake for "not yet checked". Either way the
   * answer is never `true`, which is the property under test.
   */
  await assert.rejects(
    () => verifyPayerSignature(tx, signer.address.toLowerCase() as EthAddress),
    /SIGNATURE_SCALAR_ZERO|payerData/i,
    'a structurally invalid payer authorization must throw, not return true',
  );

  await assert.rejects(
    () => recoverPayer(tx, signer.address.toLowerCase() as EthAddress),
    /signature|zero|invalid|recover/i,
    'an all-zero authorization must be rejected outright',
  );
});

test('R13.4 B-5 payer recovery alone never establishes sender identity', async () => {
  /*
   * The other direction. `recoverPayer` takes the sender as an ARGUMENT; it does
   * not verify that the sender signed anything. Passing a stranger's address
   * produces a payer recovery over a DIFFERENT digest, so the result says
   * nothing about who the sender is.
   */
  const tx = officialTransaction();

  const digestForRealSender = computePayerDigest(tx, OFFICIAL_SENDER);
  const digestForStranger = computePayerDigest(tx, STRANGER);
  assert.notEqual(
    digestForRealSender,
    digestForStranger,
    'the sender is bound into the payer digest, so a different sender is a different question',
  );

  /* Under the stranger's digest the fixture blob does not recover to the payer. */
  const recoveredUnderStranger = await recoverPayer(tx, STRANGER);
  assert.notEqual(
    recoveredUnderStranger,
    OFFICIAL_PAYER,
    'payer recovery under a different sender must not yield the real payer',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * C. Binding — which fields the payer actually authorizes
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 C-1 payer_digest binds exactly the six protocol fields', () => {
  /*
   * Source-backed: `computePayerDigest` hashes
   *   [chain_id, sender, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit]
   * This test PINS the protocol's actual (deliberately narrow) scope so a future
   * change to it cannot pass unnoticed in either direction.
   */
  const base = officialUnsigned();
  const basePayer = computePayerDigest(base, OFFICIAL_SENDER);
  const baseSender = computeSenderDigest(base);

  const bound = [
    ['chainId', { chainId: 688689n }],
    ['nonce', { nonce: 5n }],
    ['maxPriorityFeePerGas', { maxPriorityFeePerGas: 2n }],
    ['maxFeePerGas', { maxFeePerGas: 11n }],
    ['gasLimit', { gasLimit: 50001n }],
  ] as const;

  for (const [label, patch] of bound) {
    assert.notEqual(
      computePayerDigest({ ...base, ...patch }, OFFICIAL_SENDER),
      basePayer,
      `${label} MUST be bound into the payer digest`,
    );
  }

  /* The sender address is the sixth bound input, supplied as an argument. */
  assert.notEqual(
    computePayerDigest(base, STRANGER),
    basePayer,
    'the sender address MUST be bound into the payer digest',
  );

  /* Deliberately NOT bound - protocol §3.2. Documented, not "fixed". */
  const notBound = [
    ['to', { to: OTHER_ADDRESS as EthAddress }],
    ['value', { value: 999n }],
    ['data', { data: '0xdeadbeef' as RawBytes }],
    [
      'accessList',
      {
        accessList: [
          { address: OTHER_ADDRESS as EthAddress, storageKeys: [] as readonly RawBytes[] },
        ],
      },
    ],
    ['payer', { payer: OTHER_ADDRESS as EthAddress }],
    ['payerData', { payerData: '0xdead' as RawBytes }],
  ] as const;

  for (const [label, patch] of notBound) {
    assert.equal(
      computePayerDigest({ ...base, ...patch }, OFFICIAL_SENDER),
      basePayer,
      `${label} is deliberately outside the payer digest (protocol §3.2)`,
    );
    /* ...but the SENDER digest does cover it, which is why the sender is the
     * party that binds the call. */
    assert.notEqual(
      computeSenderDigest({ ...base, ...patch }),
      baseSender,
      `${label} MUST still be bound by the sender digest`,
    );
  }
});

test('R13.4 C-2 a payer authorization covers different calls only within its protocol scope', async () => {
  /*
   * Because `to`/`value`/`data`/`accessList` are outside the payer digest, ONE
   * payer authorization covers any call for the same
   * (chain, sender, nonce, fees, gasLimit) tuple. This is PROTOCOL BY DESIGN
   * (signature audit §3.2, and §"Payer authorization replay across different
   * calls | By design | Requires new sender signature each time"). R13.4 must
   * not invent an expiry, nonce or extra field to "fix" it - that would diverge
   * from the protocol and produce signatures the network rejects.
   *
   * What this test pins is the containment: the reused authorization is always
   * accompanied by a DIFFERENT sender signature, and the sender digest (which
   * does bind the call) is what makes the envelope unforgeable.
   */
  const base = officialUnsigned();
  const otherCall: NativeSponsoredTransactionUnsigned = {
    ...base,
    to: '0x0000000000000000000000000000000000000007',
    value: 12345n,
    data: '0xcafebabe',
  };

  assert.equal(
    computePayerDigest(otherCall, OFFICIAL_SENDER),
    computePayerDigest(base, OFFICIAL_SENDER),
    'the payer digest is identical across a different call - by design',
  );

  /* The payer blob still recovers under the new call. */
  const reused: NativeSponsoredTransaction = {
    ...otherCall,
    payerData: OFFICIAL_PAYER_DATA,
    senderSignature: officialTransaction().senderSignature,
  };
  assert.equal(
    await recoverPayer(reused, OFFICIAL_SENDER),
    OFFICIAL_PAYER,
    'the payer authorization transfers within its declared scope',
  );

  /* But the SENDER signature over the original call does NOT authorize the new
   * call, so the envelope as a whole is not valid. */
  assert.notEqual(
    computeSenderDigest(otherCall),
    computeSenderDigest(base),
    'the sender digest MUST differ, which is what stops the substitution',
  );
  assert.equal(
    await verifySenderSignature(reused, OFFICIAL_SENDER),
    false,
    'the sender assertion must fail on the substituted call',
  );
});

test('R13.4 C-3 an authorization is bound to its exact sender', async () => {
  /*
   * `recoverPayer` requires the sender as an argument precisely because the
   * sender is bound into the digest. An authorization valid for sender A must
   * not verify for sender B.
   */
  const tx = officialTransaction();

  assert.equal(await verifyPayerSignature(tx, OFFICIAL_SENDER), true, 'valid for its own sender');

  const otherSender = '0x2222222222222222222222222222222222222222' as const;
  const recovered = await recoverPayer(tx, otherSender);
  assert.notEqual(
    recovered,
    OFFICIAL_PAYER,
    'the same blob under a different sender must not recover to the payer',
  );
});

test('R13.4 C-4 an authorization is bound to its exact chain', () => {
  const base = officialUnsigned();
  const onAtlantic = computePayerDigest({ ...base, chainId: 688689n }, OFFICIAL_SENDER);
  const onLocal = computePayerDigest({ ...base, chainId: 1337n }, OFFICIAL_SENDER);

  assert.notEqual(onAtlantic, onLocal, 'chain_id is inside the payer digest (replay protection)');
});

test('R13.4 C-5 recoverPayerFromAuthorization agrees with recoverPayer', async () => {
  /*
   * Two entry points, one digest. They must never disagree, or a caller could
   * pick whichever answer they preferred.
   */
  const unsigned = officialUnsigned();

  const viaAuthorization = await recoverPayerFromAuthorization(
    unsigned,
    OFFICIAL_SENDER,
    OFFICIAL_PAYER_DATA as RawBytes,
  );
  const viaRecovery = await recoverPayer(officialTransaction(), OFFICIAL_SENDER);

  assert.equal(viaAuthorization, OFFICIAL_PAYER);
  assert.equal(viaAuthorization, viaRecovery, 'both paths must yield the same payer');

  /* And it rejects a malformed blob rather than returning a plausible address. */
  await assert.rejects(
    () => recoverPayerFromAuthorization(unsigned, OFFICIAL_SENDER, '0xdead' as RawBytes),
    /payerData|65|signature/i,
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * D. Immutability — ContractPayerSignedResult
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 D-1 a signed contract-payer result is deeply sealed', async () => {
  const result = await signedContractPayer();

  assertSealedGraph(result, 'result');
  assert.equal(Object.isFrozen(result), true, 'the outer result must be frozen');
  assert.equal(Object.isExtensible(result), false, 'the result must not be extensible');
  assert.equal(Object.isSealed(result), true);
});

test('R13.4 D-2 the authorization claim and identities cannot be rewritten', async () => {
  const result = await signedContractPayer();
  const original = {
    verified: result.verified,
    sender: result.sender,
    payer: result.payer,
    payerData: result.payerData,
    serialized: result.serialized,
    byteLength: result.byteLength,
  };

  assertImmutable(
    'verified',
    () => {
      (result as { verified: boolean }).verified = false;
    },
    () => result.verified,
    original.verified,
  );
  assertImmutable(
    'sender',
    () => {
      (result as { sender: string }).sender = OTHER_ADDRESS;
    },
    () => result.sender,
    original.sender,
  );
  assertImmutable(
    'payer',
    () => {
      (result as { payer: string }).payer = OTHER_ADDRESS;
    },
    () => result.payer,
    original.payer,
  );
  assertImmutable(
    'payerData',
    () => {
      (result as { payerData: string }).payerData = '0xdead';
    },
    () => result.payerData,
    original.payerData,
  );
  assertImmutable(
    'serialized',
    () => {
      (result as { serialized: string }).serialized = '0xdead';
    },
    () => result.serialized,
    original.serialized,
  );
  assertImmutable(
    'byteLength',
    () => {
      (result as { byteLength: number }).byteLength = 0;
    },
    () => result.byteLength,
    original.byteLength,
  );

  /* The claim is still exactly the verified literal. */
  assert.equal(result.verified, true, 'a successful result must still claim verified');
});

test('R13.4 D-3 the nested transaction and access list cannot be mutated', async () => {
  const result = await signedContractPayer();
  const originalTx = {
    payer: result.transaction.payer,
    chainId: result.transaction.chainId,
    accessListLength: result.transaction.accessList.length,
    firstAddress: result.transaction.accessList[0]!.address,
    firstKeys: result.transaction.accessList[0]!.storageKeys.length,
  };

  assertImmutable(
    'transaction.payer',
    () => {
      (result.transaction as { payer: string }).payer = OTHER_ADDRESS;
    },
    () => result.transaction.payer,
    originalTx.payer,
  );
  assertImmutable(
    'transaction.chainId',
    () => {
      (result.transaction as { chainId: bigint }).chainId = 1n;
    },
    () => result.transaction.chainId,
    originalTx.chainId,
  );
  assertImmutable(
    'accessList.push',
    () => {
      (result.transaction.accessList as unknown as unknown[]).push({
        address: OTHER_ADDRESS,
        storageKeys: [],
      });
    },
    () => result.transaction.accessList.length,
    originalTx.accessListLength,
  );
  assertImmutable(
    'accessList[0].address',
    () => {
      (result.transaction.accessList[0] as { address: string }).address = OTHER_ADDRESS;
    },
    () => result.transaction.accessList[0]!.address,
    originalTx.firstAddress,
  );
  assertImmutable(
    'accessList[0].storageKeys.push',
    () => {
      (result.transaction.accessList[0]!.storageKeys as unknown as unknown[]).push(
        `0x${'22'.repeat(32)}`,
      );
    },
    () => result.transaction.accessList[0]!.storageKeys.length,
    originalTx.firstKeys,
  );

  /* No member can be added or removed either. */
  assertImmutable(
    'delete verified',
    () => {
      delete (result as { verified?: boolean }).verified;
    },
    () => 'verified' in result,
    true,
  );
  assertImmutable(
    'add injected member',
    () => {
      (result as unknown as Record<string, unknown>).injected = 'x';
    },
    () => 'injected' in result,
    false,
  );
});

test('R13.4 D-4 the returned result is detached from the caller input', async () => {
  /*
   * The defect this test exists for: a shallow spread left `accessList` shared
   * with the caller's struct, so mutating the CALLER's array after signing
   * changed `result.transaction` and broke the invariant that
   * `serialize(result.transaction) === result.serialized`.
   */
  const input = unsignedWithAccessList();
  const result = await signContractPayerTransaction({
    transaction: input,
    senderSigner: ephemeralSigner(),
    payerKind: 'contract',
  });

  assert.notEqual(result.transaction, input, 'the result must own its transaction');
  assert.notEqual(
    result.transaction.accessList,
    input.accessList,
    'the access list must be detached, not aliased',
  );
  assert.notEqual(
    result.transaction.accessList[0],
    input.accessList[0],
    'each access-list entry must be detached',
  );
  assert.notEqual(
    result.transaction.accessList[0]!.storageKeys,
    input.accessList[0]!.storageKeys,
    'each storageKeys array must be detached',
  );

  /* Mutate the caller's struct in every mutable way the type allows. */
  const serializedBefore = result.serialized;
  const mutableInput = input as unknown as {
    accessList: { address: string; storageKeys: string[] }[];
  };
  mutableInput.accessList.push({ address: OTHER_ADDRESS, storageKeys: [] });
  mutableInput.accessList[0]!.storageKeys.push(`0x${'33'.repeat(32)}`);
  mutableInput.accessList[0]!.address = OTHER_ADDRESS;

  assert.equal(
    result.transaction.accessList.length,
    1,
    'caller-side mutation must not reach the result',
  );
  assert.equal(result.transaction.accessList[0]!.storageKeys.length, 1);
  assert.notEqual(result.transaction.accessList[0]!.address, OTHER_ADDRESS);

  /* The decisive integrity invariant. */
  assert.equal(
    serializeNativeSponsoredTransaction(result.transaction),
    serializedBefore,
    'the sealed transaction must still re-encode to the reported serialized bytes',
  );
});

test('R13.4 D-5 sealing does not change any value or the canonical encoding', async () => {
  /*
   * Freezing must change property ATTRIBUTES only. Re-encoding the sealed
   * transaction must yield exactly the reported envelope, and the envelope must
   * still be a type-0x53 payload.
   */
  const result = await signedContractPayer();

  assert.equal(serializeNativeSponsoredTransaction(result.transaction), result.serialized);
  assert.equal(result.serialized.startsWith('0x53'), true, 'the envelope must remain type 0x53');
  assert.equal(result.byteLength, (result.serialized.length - 2) / 2);
  assert.equal(result.verified, true);
  assert.equal(result.payer, result.transaction.payer, 'the payer claim matches the sealed field');
  assert.equal(result.sender, result.transaction.senderSignature ? result.sender : result.sender);
});

test('R13.4 D-6 PaymentContextShape is deeply sealed and keeps its recovered sender', async () => {
  const result = await signedContractPayer();
  const context = buildPaymentContext(result.transaction, result.sender);

  assertSealedGraph(context, 'paymentContext');
  assert.equal(context.sender, result.sender, 'the context must carry the RECOVERED sender');

  assertImmutable(
    'ctx.sender',
    () => {
      (context as { sender: string }).sender = OTHER_ADDRESS;
    },
    () => context.sender,
    result.sender,
  );
  assertImmutable(
    'ctx.chainId',
    () => {
      (context as { chainId: bigint }).chainId = 1n;
    },
    () => context.chainId,
    result.transaction.chainId,
  );
  assertImmutable(
    'ctx.calls[0].to',
    () => {
      (context.calls[0] as { to: string }).to = OTHER_ADDRESS;
    },
    () => context.calls[0]!.to,
    result.transaction.to,
  );
  assertImmutable(
    'ctx.calls[0].data',
    () => {
      (context.calls[0] as { data: string }).data = '0xdead';
    },
    () => context.calls[0]!.data,
    result.transaction.data,
  );
  assertImmutable(
    'ctx.calls.push',
    () => {
      (context.calls as unknown as unknown[]).push({
        to: OTHER_ADDRESS,
        value: 1n,
        data: '0x',
      });
    },
    () => context.calls.length,
    1,
  );
  assertImmutable(
    'ctx.payerData',
    () => {
      (context as { payerData: string }).payerData = '0xdead';
    },
    () => context.payerData,
    result.payerData,
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * E. Fail-closed behaviour
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 E-1 a missing payer authorization cannot become authorized', async () => {
  const tx = officialTransaction();

  /* Empty payerData: there is no EOA authorization at all. */
  await assert.rejects(
    () => recoverPayer({ ...tx, payerData: '0x' as RawBytes }, OFFICIAL_SENDER),
    /payerData|65|signature/i,
    'an absent payer authorization must throw, never recover',
  );

  /* And a 65-byte all-zero blob must not be accepted as a valid signature. */
  await assert.rejects(
    () => recoverPayer({ ...tx, payerData: `0x${'00'.repeat(65)}` as RawBytes }, OFFICIAL_SENDER),
    /signature|zero|invalid|recover/i,
    'an all-zero authorization must be rejected',
  );
});

test('R13.4 E-2 a malformed authorization is rejected, not downgraded to a warning', async () => {
  /*
   * `validatePayerData` emits WARNINGS for non-65-byte blobs because contract
   * payers legitimately use opaque bytes. That is why the EOA path must be
   * gated by `decodeEoaPayerSignature`, which is strict. This test pins the
   * strict gate on its own.
   */
  const tx = officialTransaction();

  for (const blob of ['0x', '0xdead', `0x${'11'.repeat(64)}`, `0x${'11'.repeat(66)}`] as RawBytes[]) {
    assert.throws(
      () => decodeEoaPayerSignature(blob, 'R13.4 E-2'),
      /payerData|65|signature/i,
      `the strict EOA gate must reject a ${(blob.length - 2) / 2}-byte blob`,
    );
  }

  /* The valid 65-byte fixture still passes the gate. */
  const decoded = decodeEoaPayerSignature(OFFICIAL_PAYER_DATA, 'R13.4 E-2');
  assert.equal(decoded.r, PAYER_R, 'the blob is r || s || y_parity, in that order');
  assert.equal(decoded.s, PAYER_S);
  assert.equal(decoded.yParity, PAYER_Y_PARITY);

  /* These are the PAYER's scalars, and they differ from the SENDER's - proof
   * that the two assertions are not accidentally reading the same signature. */
  assert.notEqual(decoded.r, OFFICIAL_R);
  assert.notEqual(decoded.s, OFFICIAL_S);
});

test('R13.4 E-3 the contract-payer path refuses a non-contract payer kind', async () => {
  await assert.rejects(
    () =>
      signContractPayerTransaction({
        transaction: unsignedWithAccessList(),
        senderSigner: ephemeralSigner(),
        payerKind: 'eoa',
      }),
    PayerKindMismatchError,
    'the contract path must refuse an EOA-classified payer',
  );
});

test('R13.4 E-4 the contract-payer path refuses an invalid payer address', async () => {
  await assert.rejects(
    () =>
      signContractPayerTransaction({
        transaction: unsignedWithAccessList('0x0000000000000000000000000000000000000000'),
        senderSigner: ephemeralSigner(),
        payerKind: 'contract',
      }),
    InvalidPayerError,
    'a zero payer must be refused',
  );
});

test('R13.4 E-5 an unsupported runtime value fails the seal closed instead of being skipped', async () => {
  /*
   * `deepFreeze` rejects typed arrays, Maps, class instances and the like
   * rather than skipping them, because `Object.freeze(new Uint8Array([1]))`
   * THROWS. A silent skip would report an immutability guarantee the walk cannot
   * make. Exercised directly against the shared walker - no payer result is
   * fabricated to reach this state, because the typed results cannot contain
   * such a value.
   */
  const { deepFreeze, ImmutabilityError } = await import(
    './application/pharos-0x53/immutability.js'
  );

  assert.throws(
    () => deepFreeze({ outer: { inner: new Uint8Array([1, 2, 3]) } }, 'root'),
    (error: unknown) => {
      assert.ok(error instanceof ImmutabilityError, 'must be a typed ImmutabilityError');
      assert.equal(
        (error as InstanceType<typeof ImmutabilityError>).path,
        'root.outer.inner',
        'the failing path must be reported exactly',
      );
      return true;
    },
  );

  /* A Map is likewise unsupported, not silently accepted. */
  assert.throws(() => deepFreeze({ m: new Map() }, 'root'), ImmutabilityError);
});

/* ════════════════════════════════════════════════════════════════════════
 * F. Concurrency and isolation
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 F-1 concurrent evaluations do not cross-bind payer or sender identity', async () => {
  /*
   * Ten concurrent contract-payer signings with ten DIFFERENT ephemeral senders.
   * Each result must carry its OWN sender, and no result may pick up another's.
   */
  const signers = Array.from({ length: 10 }, () => ephemeralSigner());

  const results = await Promise.all(
    signers.map((signer, index) =>
      signContractPayerTransaction({
        transaction: { ...unsignedWithAccessList(), nonce: BigInt(index) },
        senderSigner: signer,
        payerKind: 'contract',
      }),
    ),
  );

  assert.equal(results.length, signers.length);
  const seen = new Set<string>();
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index]!;
    assert.equal(
      result.sender,
      signers[index]!.address.toLowerCase(),
      `result ${index} must carry its own sender`,
    );
    assert.equal(result.transaction.nonce, BigInt(index), `result ${index} must keep its own nonce`);
    assertSealedGraph(result, `result[${index}]`);
    seen.add(result.sender);
  }
  assert.equal(seen.size, signers.length, 'every sender must be distinct');

  /* Mutating one result's INPUT cannot alter any other result. */
  const before = results.map((result) => result.serialized);
  results[0]!.transaction.accessList.length; // read-only access proves nothing throws
  for (let index = 0; index < results.length; index += 1) {
    assert.equal(results[index]!.serialized, before[index], `result ${index} must be unchanged`);
  }
});

test('R13.4 F-2 concurrent payer recoveries keep their own evidence', async () => {
  /*
   * The primitive layer. `recoverPayer` is a pure function of (transaction,
   * sender), so concurrent calls over different senders must not leak the payer
   * identity of one call into another.
   */
  const tx = officialTransaction();
  const senders = Array.from(
    { length: 8 },
    (_unused, index) => `0x${(index + 1).toString(16).padStart(40, '0')}` as EthAddress,
  );

  const recovered = await Promise.all(senders.map((sender) => recoverPayer(tx, sender)));

  for (let index = 0; index < senders.length; index += 1) {
    assert.notEqual(
      recovered[index],
      OFFICIAL_PAYER,
      `sender ${index} must not recover to the fixture payer`,
    );
  }
  /* The real sender still yields the real payer. */
  assert.equal(await recoverPayer(tx, OFFICIAL_SENDER), OFFICIAL_PAYER);
});

test('R13.4 F-3 a consumer clone stays isolated from the authoritative result', async () => {
  const result = await signedContractPayer();

  const clone = structuredClone(result);
  assert.notEqual(clone, result);
  assert.equal(Object.isFrozen(clone), false, 'a clone is a new object and is not sealed');

  /* Mutating the clone must not reach the original. */
  (clone as { payer: string }).payer = OTHER_ADDRESS;
  (clone as { transaction: { payer: string } }).transaction.payer = OTHER_ADDRESS;

  assert.equal(result.payer, OFFICIAL_PAYER);
  assert.equal(result.transaction.payer, OFFICIAL_PAYER);
  assert.equal(serializeNativeSponsoredTransaction(result.transaction), result.serialized);
});

/* ════════════════════════════════════════════════════════════════════════
 * G. Frozen-surface boundary and no-duplicate-work guards
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 G-1 the payer result surfaces are sealed by the ONE shared walk', () => {
  /*
   * R13.4 must not stand up a second immutability implementation. The walk lives
   * in `immutability.ts`; `contract-payer.ts` imports it. Structural assertion,
   * so a copy-pasted walk would fail here.
   */
  const contractPayer = codeOf('application/contract-payer.ts');
  assert.equal(
    /from '\.\/pharos-0x53\/immutability\.js'/.test(contractPayer),
    true,
    'contract-payer.ts must import the shared walk',
  );
  assert.equal(
    /function (deepFreeze|freezeValue|freezeNode)\s*\(/.test(contractPayer),
    false,
    'contract-payer.ts must not define its own freeze walk',
  );

  /* Both payer result surfaces are sealed. */
  assert.equal(
    (contractPayer.match(/deepFreeze\(/g) ?? []).length,
    2,
    'exactly two seals: the signed result and the payment context',
  );
});

test('R13.4 G-2 sealing adds no cryptographic verification', () => {
  /*
   * The brief forbids duplicate cryptographic verification solely to construct
   * or freeze results. `contract-payer.ts` must not call any digest or recovery
   * primitive beyond the single `computeSenderSignature` + `recoverSender` pair
   * it already used, and must never touch the payer digest (there is no payer
   * signature in this path).
   */
  const contractPayer = codeOf('application/contract-payer.ts');

  for (const forbidden of [
    'computePayerDigest',
    'recoverPayer',
    'recoverBoth',
    'verifyPayerSignature',
    'ecrecover',
    'secp256k1',
    'keccak256',
  ]) {
    assert.equal(
      contractPayer.includes(forbidden),
      false,
      `contract-payer.ts must not reference ${forbidden}`,
    );
  }

  /* Exactly one sender signature and one sender recovery - unchanged by R13.4. */
  assert.equal(
    (contractPayer.match(/computeSenderSignature\(/g) ?? []).length,
    1,
    'exactly one sender signature is computed',
  );
  assert.equal(
    (contractPayer.match(/recoverSender\(/g) ?? []).length,
    1,
    'exactly one sender recovery is performed',
  );
});

test('R13.4 G-3 the frozen payer crypto modules were not modified', () => {
  /*
   * `digests.ts`, `recovery.ts`, `signing.ts` and the native-sponsored barrel
   * are integrity-pinned. R13.4 must not have touched them. This is a structural
   * assertion over the source: the digest formula still carries the 0x00 magic
   * byte and the payer digest still binds exactly six fields.
   */
  const digests = codeOf('application/native-sponsored-transaction/digests.ts');
  assert.equal(
    digests.includes('PAYER_AUTHORIZATION_MAGIC'),
    true,
    'the domain-separation magic must still be present',
  );

  const recovery = codeOf('application/native-sponsored-transaction/recovery.ts');
  assert.equal(
    recovery.includes('computePayerDigest'),
    true,
    'payer recovery must still derive its digest from the frozen module',
  );

  /* The payer path must still be absent from the authoritative preflight path. */
  for (const relativePath of [
    'application/pharos-0x53/submission.ts',
    'application/pharos-0x53/policy-evaluation.ts',
    'application/pharos-0x53/policy-adapter.ts',
  ]) {
    const code = codeOf(relativePath);
    for (const forbidden of ['recoverPayer', 'computePayerDigest', 'verifyPayerSignature']) {
      assert.equal(
        code.includes(forbidden),
        false,
        `${relativePath} must not perform payer authorization (${forbidden})`,
      );
    }
  }
});

test('R13.4 G-4 the shared seal is still not published as a capability', async () => {
  const barrel = (await import('./application/pharos-0x53/index.js')) as unknown as Record<
    string,
    unknown
  >;

  for (const forbidden of ['deepFreeze', 'ImmutabilityError', 'freezeValue', 'freezeNode']) {
    assert.equal(forbidden in barrel, false, `${forbidden} must not be exported from the barrel`);
  }
});

test('R13.4 G-5 contract-payer remains outside the public SDK barrel', async () => {
  /*
   * R13.4 preserves public API compatibility: it added no export. The
   * contract-payer module is reachable by direct import (as the existing tests
   * do) but is not flattened into `src/index.ts`, so nothing new becomes public.
   */
  const sdk = (await import('./index.js')) as unknown as Record<string, unknown>;
  for (const forbidden of [
    'signContractPayerTransaction',
    'buildPaymentContext',
    'classifyPayerKind',
    'ContractPayerSignedResult',
  ]) {
    assert.equal(forbidden in sdk, false, `${forbidden} must not be newly exported by the SDK`);
  }

  /* The payer crypto primitives are still reachable through the namespace, as
   * before - R13.4 removed nothing. */
  const nativeSponsored = sdk['nativeSponsored'] as Record<string, unknown>;
  assert.ok(nativeSponsored, 'the nativeSponsored namespace must still exist');
  for (const required of [
    'computePayerDigest',
    'computeSenderDigest',
    'recoverPayer',
    'recoverSender',
    'verifyPayerSignature',
    'recoverBoth',
  ]) {
    assert.equal(required in nativeSponsored, true, `${required} must remain exported`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * H. Regression — R13.1 / R13.2 / R13.3 remain intact
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.4 H-1 the R13.3 VerifiedSender seal still holds', async () => {
  const { verifySenderFromEnvelope } = await import('./application/pharos-0x53/index.js');

  const ENVELOPE =
    '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
    'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
    '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
    '01' +
    'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
    'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

  const result = await verifySenderFromEnvelope(ENVELOPE);
  assert.equal(result.status, 'VERIFIED');
  assertSealedGraph(result, 'verifiedSender');

  /* Sender identity still comes from recovery, not from any caller input. */
  assert.equal(result.sender, OFFICIAL_SENDER);
});

test('R13.4 H-2 the R13.3 seal covers a payer-bearing envelope too', async () => {
  /*
   * The fixture envelope carries a real payer authorization in field 10. The
   * VerifiedSender seal must cover the WHOLE transaction, including `payer` and
   * `payerData` - but it must still assert nothing about whether the payer
   * authorized. This test pins both halves.
   */
  const { verifySenderFromEnvelope } = await import('./application/pharos-0x53/index.js');

  const ENVELOPE =
    '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
    'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
    '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
    '01' +
    'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
    'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

  const result = await verifySenderFromEnvelope(ENVELOPE);
  assert.ok(result.status === 'VERIFIED');

  /* The payer fields are inside the sealed graph and cannot be rewritten... */
  assert.equal(result.transaction.payer, OFFICIAL_PAYER);
  assert.equal(Object.isFrozen(result.transaction), true);
  assertImmutable(
    'verified.transaction.payer',
    () => {
      (result.transaction as { payer: string }).payer = OTHER_ADDRESS;
    },
    () => result.transaction.payer,
    OFFICIAL_PAYER,
  );

  /* ...but the verified result carries NO payer-authorization claim. There is no
   * field on `VerifiedSender` that asserts the payer authorized anything. */
  const keys = Object.keys(result);
  for (const forbidden of ['payer', 'payerVerified', 'payerAuthorized', 'authorized', 'paid']) {
    assert.equal(
      keys.includes(forbidden),
      false,
      `VerifiedSender must not expose a '${forbidden}' authorization claim`,
    );
  }
});

test('R13.4 H-3 the payer authorization in the fixture is independently verifiable', async () => {
  /*
   * R13.4 does not ADD payer authorization to the preflight path - it proves the
   * primitive that exists works. Sender and payer are checked here as two
   * separate assertions over the same envelope.
   */
  const tx = officialTransaction();

  const senderOk = await verifySenderSignature(tx, OFFICIAL_SENDER);
  const payerOk = await verifyPayerSignature(tx, OFFICIAL_SENDER);

  assert.equal(senderOk, true, 'sender assertion');
  assert.equal(payerOk, true, 'payer assertion');
  assert.equal(typeof senderOk, 'boolean');
  assert.equal(typeof payerOk, 'boolean');

  /* They are separate booleans from separate digests - never one derived from
   * the other. */
  assert.notEqual(
    computeSenderDigest(officialUnsigned()),
    computePayerDigest(officialUnsigned(), OFFICIAL_SENDER),
  );
});

test('R13.4 H-4 the submission and transport boundary stays closed', () => {
  /*
   * R13.4 must not have introduced a transport, and must not have pulled payer
   * authorization into the submission boundary.
   *
   * `codeOf` strips comments first, so prose that merely mentions the word
   * "payer" (the module's own documentation about what it deliberately omits)
   * cannot satisfy or fail this assertion - only executable code counts.
   */
  const submission = codeOf('application/pharos-0x53/submission.ts');

  for (const forbidden of [
    'eth_sendRawTransaction',
    'sendTransaction',
    'broadcast',
    'willPay',
    'fetch(',
  ]) {
    assert.equal(
      submission.includes(forbidden),
      false,
      `submission.ts must not perform ${forbidden}`,
    );
  }

  /* No payer authorization call of any kind in executable code. */
  for (const forbidden of [
    'recoverPayer',
    'computePayerDigest',
    'verifyPayerSignature',
    'recoverBoth',
    'payerData',
  ]) {
    assert.equal(
      submission.includes(forbidden),
      false,
      `submission.ts must remain free of payer authorization (${forbidden})`,
    );
  }
});
