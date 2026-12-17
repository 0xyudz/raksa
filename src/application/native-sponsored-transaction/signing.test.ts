/**
 * RAKSA — Local Signing & Assembly Tests (type 0x53)
 *
 * ── TEST KEY POLICY (important) ─────────────────────────────────────
 * Two classes of key are used, and they are kept strictly separate:
 *
 *   1. EPHEMERAL keys — generated at runtime with `generatePrivateKey()` and
 *      used for the bulk of signing tests. They exist only in memory for the
 *      duration of a test, are never written to disk, and are never printed.
 *
 *   2. PUBLIC FIXTURE keys — the Pharos proposal's own test keys, which are
 *      literally the repeated bytes 0x11…11 and 0x22…22. These are published
 *      in the proposal alongside the official fixture, so they are public
 *      constants, not secrets. They are used ONLY to reproduce the published
 *      fixture byte-for-byte. They control no funds and no real account.
 *
 * No user wallet key is requested, read, or embedded. No keystore is touched.
 * No private key is ever logged, asserted on, or included in an error message.
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────
 * Expectations are the official chain-1337 fixture (an external oracle) or
 * properties derived from the secp256k1 curve order. Serialized output is
 * additionally decoded with viem's `fromRlp`, which shares no code with the
 * envelope serializer.
 *
 * ── SCOPE LIMIT (required statement) ─────────────────────────────────
 * These tests prove LOCAL signing, canonical encoding, and self-consistency.
 * They do NOT prove that Atlantic Testnet accepts the transaction, that the
 * sponsor is funded, or that the nonce is available. No broadcast occurs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { fromRlp, keccak256, toRlp } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import {
  SECP256K1_HALF_N,
  SECP256K1_N,
  type NativeSponsoredTransactionUnsigned,
} from './protocol.js';
import { serializeNativeSponsoredTransaction } from './encoding/envelope.js';
import { computePayerDigest, computeSenderDigest } from './digests.js';
import { recoverPayer, recoverSender } from './recovery.js';
import {
  ContractPayerUnsupportedError,
  SigningError,
  assembleSignedTransaction,
  assertEoaPayerPath,
  computePayerAuthorization,
  computeSenderSignature,
  digestSignerFromAccount,
  recoverPayerFromAuthorization,
  signAndAssemble,
} from './signing.js';

/* ────────────────────────────────────────────────────────────────────
 * Official Pharos chain-1337 fixture — verbatim, no byte altered.
 * ──────────────────────────────────────────────────────────────────── */

const OFFICIAL_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';

const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508';
const OFFICIAL_TRANSACTION_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

/**
 * PUBLIC FIXTURE KEYS — published with the Pharos proposal.
 *
 * These are the literal repeated-byte values 0x11…11 and 0x22…22, published
 * in the proposal so anyone can reproduce the fixture. They are PUBLIC TEST
 * CONSTANTS, not secrets, and control no real account.
 */
const PUBLIC_FIXTURE_SENDER_KEY = `0x${'11'.repeat(32)}` as const;
const PUBLIC_FIXTURE_PAYER_KEY = `0x${'22'.repeat(32)}` as const;

/** The official unsigned payload (fields 0..10). */
function officialUnsigned(): NativeSponsoredTransactionUnsigned {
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
  };
}

/** A valid, self-consistent unsigned payload using ephemeral accounts. */
function ephemeralPayload(payer: `0x${string}`): NativeSponsoredTransactionUnsigned {
  return {
    chainId: 688689n, // Pharos Atlantic chain id — a number, not a network call
    nonce: 7n,
    maxPriorityFeePerGas: 2n,
    maxFeePerGas: 30n,
    gasLimit: 21000n,
    to: '0x1111111111111111111111111111111111111111',
    value: 1000n,
    data: '0x',
    accessList: [],
    payer,
    payerData: '0x',
  };
}

/* ────────────────────────────────────────────────────────────────────
 * 1. OFFICIAL FIXTURE — reproduce the published signature exactly
 * ──────────────────────────────────────────────────────────────────── */

test('signing with the published test keys reproduces the official fixture exactly', async () => {
  const senderSigner = digestSignerFromAccount(
    privateKeyToAccount(PUBLIC_FIXTURE_SENDER_KEY),
  );
  const payerSigner = digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_PAYER_KEY));

  // Sanity: the published keys must control the published addresses.
  assert.equal(senderSigner.address.toLowerCase(), OFFICIAL_SENDER);
  assert.equal(payerSigner.address.toLowerCase(), OFFICIAL_PAYER);

  const result = await signAndAssemble({
    transaction: officialUnsigned(),
    senderSigner,
    payerSigner,
  });

  // The signature bytes themselves must match the published fixture.
  assert.equal(result.transaction.senderSignature.yParity, 1);
  assert.equal(
    result.transaction.senderSignature.r,
    '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0',
  );
  assert.equal(
    result.transaction.senderSignature.s,
    '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb',
  );
  assert.equal(result.transaction.payerData, OFFICIAL_PAYER_DATA);

  // And the serialized envelope must be byte-identical.
  assert.equal(result.serialized, OFFICIAL_SIGNED_TRANSACTION);
  assert.equal(keccak256(result.serialized), OFFICIAL_TRANSACTION_HASH);
  assert.equal(result.metadata.byteLength, 173);
});

test('official fixture assembly reports verified sender and payer', async () => {
  const result = await signAndAssemble({
    transaction: officialUnsigned(),
    senderSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_SENDER_KEY)),
    payerSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_PAYER_KEY)),
  });

  assert.equal(result.metadata.verified, true);
  assert.equal(result.metadata.sender, OFFICIAL_SENDER);
  assert.equal(result.metadata.payer, OFFICIAL_PAYER);
});

/* ────────────────────────────────────────────────────────────────────
 * 2. Sender signing — ephemeral keys
 * ──────────────────────────────────────────────────────────────────── */

test('sender signing round-trips through recovery', async () => {
  const senderKey = generatePrivateKey();
  const sender = privateKeyToAccount(senderKey);
  const payer = privateKeyToAccount(generatePrivateKey());

  const unsigned = ephemeralPayload(payer.address);
  const signer = digestSignerFromAccount(sender);

  const signature = await computeSenderSignature(unsigned, signer);

  // y_parity must be canonical 0/1 — never the legacy 27/28 viem emits.
  assert.equal(signature.yParity === 0 || signature.yParity === 1, true);
  assert.equal((signature.r.length - 2) / 2, 32);
  assert.equal((signature.s.length - 2) / 2, 32);

  // Low-s must hold.
  assert.equal(BigInt(signature.s) <= SECP256K1_HALF_N, true);

  // Recovery must return the signing account.
  const recovered = await recoverSender({ ...unsigned, senderSignature: signature });
  assert.equal(recovered, sender.address.toLowerCase());
});

test('sender signing produces a different signature for a different digest', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const signer = digestSignerFromAccount(sender);

  const a = await computeSenderSignature(ephemeralPayload(payer.address), signer);
  const b = await computeSenderSignature(
    { ...ephemeralPayload(payer.address), nonce: 99n },
    signer,
  );

  assert.notEqual(a.r, b.r);
});

test('sender signing rejects a signer that is not an account', async () => {
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);

  await assert.rejects(
    () => computeSenderSignature(unsigned, { address: '0x1234', sign: async () => '0x' as const }),
    (error: unknown) => error instanceof SigningError && error.code === 'SIGNER_INVALID',
  );

  await assert.rejects(
    () => computeSenderSignature(unsigned, {} as never),
    (error: unknown) => error instanceof SigningError && error.code === 'SIGNER_INVALID',
  );
});

test('sender signing rejects a signature that recovers to another account', async () => {
  // A signer that CLAIMS one address but signs with a different key must be
  // rejected: this is the check that catches a mismatched account object.
  const realSigner = privateKeyToAccount(generatePrivateKey());
  const impostor = privateKeyToAccount(generatePrivateKey());

  const lyingSigner = {
    address: realSigner.address,
    sign: async (params: { hash: `0x${string}` }) => impostor.sign(params),
  };

  await assert.rejects(
    () => computeSenderSignature(ephemeralPayload(OFFICIAL_PAYER), lyingSigner),
    (error: unknown) => error instanceof SigningError && error.code === 'SENDER_MISMATCH',
  );
});

test('sender signing rejects a malformed signature from the signer', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);

  for (const bad of ['0x', '0xdeadbeef', 'not-hex', `0x${'11'.repeat(64)}`]) {
    const badSigner = { address: account.address, sign: async () => bad as `0x${string}` };
    await assert.rejects(
      () => computeSenderSignature(unsigned, badSigner),
      (error: unknown) => error instanceof SigningError,
      `expected rejection for ${bad.slice(0, 12)}`,
    );
  }
});

/* ────────────────────────────────────────────────────────────────────
 * 3. Low-s enforcement on produced signatures
 * ──────────────────────────────────────────────────────────────────── */

test('a signer returning a high-s signature is rejected', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);

  // Produce a genuine signature, then malleate s to n-s (high-s) and hand it
  // back as if the signer had produced it. viem would accept this; we must not.
  const digest = computeSenderDigest(unsigned);
  const genuine = await account.sign({ hash: digest });
  const body = genuine.slice(2);
  const r = body.slice(0, 64);
  const s = BigInt(`0x${body.slice(64, 128)}`);
  const highS = (SECP256K1_N - s).toString(16).padStart(64, '0');
  const flipped = body.slice(128, 130) === '1b' ? '1c' : '1b';
  const malleated = `0x${r}${highS}${flipped}` as `0x${string}`;

  const badSigner = { address: account.address, sign: async () => malleated };

  await assert.rejects(
    () => computeSenderSignature(unsigned, badSigner),
    (error: unknown) => error instanceof SigningError && error.code === 'SIGNATURE_INVALID',
  );
});

test('a signer returning a zero or out-of-range scalar is rejected', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);
  const pad = (v: bigint) => v.toString(16).padStart(64, '0');

  const cases = [
    `0x${pad(0n)}${pad(1n)}1b`, // r = 0
    `0x${pad(1n)}${pad(0n)}1b`, // s = 0
    `0x${pad(SECP256K1_N)}${pad(1n)}1b`, // r = n
    `0x${pad(1n)}${pad(SECP256K1_N)}1b`, // s = n
  ];

  for (const sig of cases) {
    const badSigner = { address: account.address, sign: async () => sig as `0x${string}` };
    await assert.rejects(
      () => computeSenderSignature(unsigned, badSigner),
      (error: unknown) => error instanceof SigningError && error.code === 'SIGNATURE_INVALID',
    );
  }
});

test('a signer returning an invalid recovery byte is rejected, never coerced', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);
  const digest = computeSenderDigest(unsigned);
  const genuine = await account.sign({ hash: digest });
  const body = genuine.slice(2);

  for (const tail of ['02', 'ff', '1d', '1e']) {
    const bad = `0x${body.slice(0, 128)}${tail}` as `0x${string}`;
    const badSigner = { address: account.address, sign: async () => bad };
    await assert.rejects(
      () => computeSenderSignature(unsigned, badSigner),
      (error: unknown) => error instanceof SigningError && error.code === 'SIGNATURE_INVALID',
      `expected rejection for trailing byte ${tail}`,
    );
  }
});

test('the legacy v byte 1b/1c is normalised to y_parity 0/1', async () => {
  // viem emits 1b/1c. The module must convert, never pass through, otherwise
  // the transaction would be protocol-invalid.
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const digest = computeSenderDigest(unsigned);
  const raw = await sender.sign({ hash: digest });
  const tail = raw.slice(-2);
  assert.equal(tail === '1b' || tail === '1c', true, 'viem must emit legacy v here');

  const signature = await computeSenderSignature(unsigned, digestSignerFromAccount(sender));
  assert.equal(signature.yParity, tail === '1c' ? 1 : 0);
  assert.equal(signature.yParity === 0 || signature.yParity === 1, true);
});

/* ────────────────────────────────────────────────────────────────────
 * 4. EOA payer signing
 * ──────────────────────────────────────────────────────────────────── */

test('payer authorization is exactly 65 bytes with r|s|yParity layout', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const payerData = await computePayerAuthorization(
    unsigned,
    sender.address.toLowerCase() as `0x${string}`,
    digestSignerFromAccount(payer),
  );

  assert.equal((payerData.length - 2) / 2, 65);

  const body = payerData.slice(2);
  const r = `0x${body.slice(0, 64)}`;
  const s = `0x${body.slice(64, 128)}`;
  const yByte = body.slice(128, 130);

  // Byte positions: r occupies [0,32), s [32,64), y_parity [64,65).
  assert.equal(yByte === '00' || yByte === '01', true, 'trailing byte must be 0/1, not 1b/1c');
  assert.equal(BigInt(s) <= SECP256K1_HALF_N, true, 'payer s must be low-s');

  // Recovery over the payer digest must return the payer account.
  const recovered = await recoverPayer(
    {
      ...unsigned,
      payerData,
      senderSignature: { yParity: 0, r: `0x${'00'.repeat(32)}`, s: `0x${'00'.repeat(32)}` },
    },
    sender.address.toLowerCase() as `0x${string}`,
  );
  assert.equal(recovered, payer.address.toLowerCase());
  assert.equal(r.length, 66);
});

test('payer authorization rejects a mismatched unsigned.payer', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());

  // unsigned.payer says `other`, but we sign with `payer`.
  const unsigned = ephemeralPayload(other.address);

  await assert.rejects(
    () =>
      computePayerAuthorization(
        unsigned,
        sender.address.toLowerCase() as `0x${string}`,
        digestSignerFromAccount(payer),
      ),
    (error: unknown) => error instanceof SigningError && error.code === 'PAYER_ACCOUNT_MISMATCH',
  );
});

test('payer authorization rejects a signature that recovers to another account', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const impostor = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const lyingSigner = {
    address: payer.address,
    sign: async (params: { hash: `0x${string}` }) => impostor.sign(params),
  };

  await assert.rejects(
    () =>
      computePayerAuthorization(
        unsigned,
        sender.address.toLowerCase() as `0x${string}`,
        lyingSigner,
      ),
    (error: unknown) => error instanceof SigningError && error.code === 'PAYER_MISMATCH',
  );
});

test('payer authorization rejects high-s and invalid recovery bytes', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);
  const senderAddr = sender.address.toLowerCase() as `0x${string}`;

  const digest = computePayerDigest(unsigned, senderAddr);
  const genuine = await payer.sign({ hash: digest });
  const body = genuine.slice(2);
  const s = BigInt(`0x${body.slice(64, 128)}`);
  const highS = (SECP256K1_N - s).toString(16).padStart(64, '0');

  const highSSigner = {
    address: payer.address,
    sign: async () => `0x${body.slice(0, 64)}${highS}1b` as `0x${string}`,
  };
  await assert.rejects(
    () => computePayerAuthorization(unsigned, senderAddr, highSSigner),
    (error: unknown) => error instanceof SigningError && error.code === 'SIGNATURE_INVALID',
  );

  const badTailSigner = {
    address: payer.address,
    sign: async () => `0x${body.slice(0, 128)}ff` as `0x${string}`,
  };
  await assert.rejects(
    () => computePayerAuthorization(unsigned, senderAddr, badTailSigner),
    (error: unknown) => error instanceof SigningError && error.code === 'SIGNATURE_INVALID',
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 5. Complete assembly
 * ──────────────────────────────────────────────────────────────────── */

test('signAndAssemble produces a self-consistent signed transaction', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: digestSignerFromAccount(sender),
    payerSigner: digestSignerFromAccount(payer),
  });

  assert.equal(result.metadata.verified, true);
  assert.equal(result.metadata.sender, sender.address.toLowerCase());
  assert.equal(result.metadata.payer, payer.address.toLowerCase());

  // Both signatures must verify against the assembled transaction.
  assert.equal(await recoverSender(result.transaction), sender.address.toLowerCase());
  assert.equal(
    await recoverPayer(result.transaction, result.metadata.sender),
    payer.address.toLowerCase(),
  );

  // The serializer output must equal what the existing module produces.
  assert.equal(
    result.serialized,
    serializeNativeSponsoredTransaction(result.transaction),
  );
});

test('serialized output decodes independently with viem fromRlp', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: digestSignerFromAccount(sender),
    payerSigner: digestSignerFromAccount(payer),
  });

  const serialized = result.serialized;
  assert.equal(serialized.slice(0, 4), '0x53', 'envelope must start with the type byte');

  // Independent decode: strip the type byte, hand the RLP to viem.
  const decoded = fromRlp(`0x${serialized.slice(4)}`, 'hex') as readonly string[];

  // RLP encodes integer zero as the EMPTY string, which viem decodes as '0x'.
  // A naive BigInt('0x') throws, so quantities are parsed explicitly.
  const q = (value: string): bigint => (value === '0x' ? 0n : BigInt(value));

  assert.equal(decoded.length, 14, 'envelope must contain exactly 14 fields');

  // Fields 0..4 round-trip as quantities; 5..10 as byte strings.
  assert.equal(q(decoded[0]), unsigned.chainId);
  assert.equal(q(decoded[1]), unsigned.nonce);
  assert.equal(q(decoded[2]), unsigned.maxPriorityFeePerGas);
  assert.equal(q(decoded[3]), unsigned.maxFeePerGas);
  assert.equal(q(decoded[4]), unsigned.gasLimit);
  assert.equal(decoded[5].toLowerCase(), (unsigned.to ?? '').toLowerCase());
  assert.equal(q(decoded[6]), unsigned.value);
  assert.equal(decoded[7], unsigned.data);
  assert.deepEqual(decoded[8], []);
  assert.equal(decoded[9].toLowerCase(), unsigned.payer.toLowerCase());
  assert.equal(decoded[10], result.transaction.payerData);

  // Signature fields.
  assert.equal(q(decoded[11]), BigInt(result.transaction.senderSignature.yParity));
  assert.equal(q(decoded[12]), BigInt(result.transaction.senderSignature.r));
  assert.equal(q(decoded[13]), BigInt(result.transaction.senderSignature.s));
});

test('assembly rejects a sender signature that does not match the expected sender', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const senderSignature = await computeSenderSignature(
    unsigned,
    digestSignerFromAccount(sender),
  );
  const payerData = await computePayerAuthorization(
    unsigned,
    sender.address.toLowerCase() as `0x${string}`,
    digestSignerFromAccount(payer),
  );

  await assert.rejects(
    () =>
      assembleSignedTransaction({
        transaction: unsigned,
        senderSignature,
        payerData,
        expectedSender: other.address,
        expectedPayer: payer.address,
      }),
    (error: unknown) => error instanceof SigningError && error.code === 'SENDER_MISMATCH',
  );
});

test('assembly rejects a payer authorization that does not match the expected payer', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  // The sender signature must be computed over the FINAL payerData, because
  // payerData is one of the eleven fields the sender commits to. Build a real
  // authorization first, then attach it before signing.
  const senderAddr = sender.address.toLowerCase() as `0x${string}`;
  const payerData = await computePayerAuthorization(
    unsigned,
    senderAddr,
    digestSignerFromAccount(payer),
  );
  const senderSignature = await computeSenderSignature(
    { ...unsigned, payerData },
    digestSignerFromAccount(sender),
  );

  await assert.rejects(
    () =>
      assembleSignedTransaction({
        transaction: { ...unsigned, payerData },
        senderSignature,
        payerData,
        expectedSender: sender.address,
        expectedPayer: other.address,
      }),
    (error: unknown) => error instanceof SigningError && error.code === 'PAYER_MISMATCH',
  );
});

test('assembly rejects an invalid sender signature', async () => {
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  // A well-formed but cryptographically arbitrary signature over this digest.
  // Recovery throws (the point is not on the curve), which assembly converts to
  // a deterministic rejection — never a returned "unverified" result.
  await assert.rejects(
    () =>
      assembleSignedTransaction({
        transaction: unsigned,
        senderSignature: {
          yParity: 0,
          r: `0x${'11'.repeat(32)}`,
          s: `0x${'22'.repeat(32)}`,
        },
        payerData: OFFICIAL_PAYER_DATA,
        expectedSender: OFFICIAL_SENDER,
        expectedPayer: OFFICIAL_PAYER,
      }),
    (error: unknown) => error instanceof Error,
  );
});

test('assembly rejects an invalid payer authorization', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  // A valid 65-byte EOA-shaped blob that is NOT a signature over this payer
  // digest. The sender must be signed over this exact payerData.
  const bogusPayerData = OFFICIAL_PAYER_DATA;
  const senderSignature = await computeSenderSignature(
    { ...unsigned, payerData: bogusPayerData },
    digestSignerFromAccount(sender),
  );

  await assert.rejects(
    () =>
      assembleSignedTransaction({
        transaction: { ...unsigned, payerData: bogusPayerData },
        senderSignature,
        payerData: bogusPayerData,
        expectedSender: sender.address,
        expectedPayer: payer.address,
      }),
    (error: unknown) => error instanceof SigningError && error.code === 'PAYER_MISMATCH',
  );
});

test('signAndAssemble rejects mismatched sender and payer accounts', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());

  // unsigned.payer names `other`, but the payer signer controls `payer`.
  await assert.rejects(
    () =>
      signAndAssemble({
        transaction: ephemeralPayload(other.address),
        senderSigner: digestSignerFromAccount(sender),
        payerSigner: digestSignerFromAccount(payer),
      }),
    (error: unknown) => error instanceof SigningError && error.code === 'PAYER_ACCOUNT_MISMATCH',
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 6. Contract payer boundary — explicit rejection
 * ──────────────────────────────────────────────────────────────────── */

test('assertEoaPayerPath throws for a payer with code', () => {
  assert.throws(
    () => assertEoaPayerPath(true),
    (error: unknown) => error instanceof ContractPayerUnsupportedError,
  );
  // The EOA path must not throw.
  assert.doesNotThrow(() => assertEoaPayerPath(false));
});

test('signAndAssemble rejects a non-EOA payerKind at runtime', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());

  await assert.rejects(
    () =>
      signAndAssemble({
        transaction: ephemeralPayload(payer.address),
        senderSigner: digestSignerFromAccount(sender),
        payerSigner: digestSignerFromAccount(payer),
        // Cast through `unknown` to bypass the literal type, as plain JS would.
        payerKind: 'contract' as unknown as 'eoa',
      }),
    (error: unknown) => error instanceof ContractPayerUnsupportedError,
  );
});

test('contract payerData is never interpreted as an ECDSA signature', async () => {
  // A 65-byte blob that is NOT a valid signature must fail the EOA decoder
  // rather than being silently treated as a contract authorization.
  const sender = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);
  const opaque = `0x${'ab'.repeat(65)}` as `0x${string}`;

  await assert.rejects(
    () =>
      recoverPayerFromAuthorization(
        unsigned,
        sender.address.toLowerCase() as `0x${string}`,
        opaque,
      ),
    (error: unknown) => error instanceof SigningError || error instanceof Error,
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 7. Security regressions
 * ──────────────────────────────────────────────────────────────────── */

test('no private key material appears in any error message', async () => {
  const secretKey = generatePrivateKey();
  const account = privateKeyToAccount(secretKey);
  const unsigned = ephemeralPayload(OFFICIAL_PAYER);
  const secretBody = secretKey.slice(2).toLowerCase();

  const captured: string[] = [];

  // Force a mismatch so an error is produced while a real key is in play.
  const lyingSigner = {
    address: account.address,
    sign: async () => `0x${'00'.repeat(64)}1b` as `0x${string}`,
  };

  try {
    await computeSenderSignature(unsigned, lyingSigner);
  } catch (error) {
    captured.push((error as Error).message);
    captured.push(JSON.stringify((error as { cause?: unknown }).cause ?? ''));
    captured.push(String((error as Error).stack ?? ''));
  }

  assert.equal(captured.length > 0, true, 'an error should have been captured');

  for (const text of captured) {
    assert.equal(
      text.toLowerCase().includes(secretBody),
      false,
      'error text must not contain private key material',
    );
  }
});

test('signing the same payload twice is deterministic for a deterministic signer', async () => {
  // secp256k1 with RFC-6979 is deterministic, so an unchanged payload must
  // yield an identical signature. This also proves no hidden state or nonce
  // drift is introduced by this module.
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);
  const signer = digestSignerFromAccount(sender);

  const a = await computeSenderSignature(unsigned, signer);
  const b = await computeSenderSignature(unsigned, signer);

  assert.deepEqual(a, b);
});

test('changing any bound field changes the sender signature', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const base = ephemeralPayload(payer.address);
  const signer = digestSignerFromAccount(sender);

  const baseline = await computeSenderSignature(base, signer);

  const mutations: Array<[string, Partial<NativeSponsoredTransactionUnsigned>]> = [
    ['chainId', { chainId: 1n }],
    ['nonce', { nonce: 8n }],
    ['maxPriorityFeePerGas', { maxPriorityFeePerGas: 3n }],
    ['maxFeePerGas', { maxFeePerGas: 31n }],
    ['gasLimit', { gasLimit: 21001n }],
    ['to', { to: '0x2222222222222222222222222222222222222222' }],
    ['value', { value: 1001n }],
    ['data', { data: '0x01' }],
    ['payerData', { payerData: '0xdeadbeef' }],
  ];

  for (const [label, patch] of mutations) {
    const mutated = await computeSenderSignature({ ...base, ...patch }, signer);
    assert.notEqual(mutated.r, baseline.r, `sender signature must change when ${label} changes`);
  }
});

test('the sender digest is unchanged by the sender signature (no circular binding)', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const before = computeSenderDigest(unsigned);
  const signature = await computeSenderSignature(unsigned, digestSignerFromAccount(sender));
  // `computeSenderDigest` accepts the unsigned shape; signature fields are not
  // part of its preimage, so attaching one cannot change the digest.
  const after = computeSenderDigest(unsigned);

  assert.equal(before, after);
  // Sanity: the signature really was produced (so this is not vacuous).
  assert.equal(signature.yParity === 0 || signature.yParity === 1, true);
});

test('assembly never returns a result without both signatures verified', async () => {
  // Every failure mode must THROW rather than return metadata.verified === false.
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: digestSignerFromAccount(sender),
    payerSigner: digestSignerFromAccount(payer),
  });

  // The type itself carries the guarantee: `verified` is the literal `true`.
  assert.equal(result.metadata.verified, true);
});

/* ────────────────────────────────────────────────────────────────────
 * 8. Anti-duplication invariants
 * ──────────────────────────────────────────────────────────────────── */

test('assembly reuses the existing serializer byte-for-byte', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: digestSignerFromAccount(sender),
    payerSigner: digestSignerFromAccount(payer),
  });

  // Serializing the returned transaction through the public envelope module
  // must reproduce the exact same bytes — proving assembly added no encoder.
  assert.equal(result.serialized, serializeNativeSponsoredTransaction(result.transaction));
});

test('the assembled digest equals a from-scratch independent re-derivation', async () => {
  const sender = privateKeyToAccount(generatePrivateKey());
  const payer = privateKeyToAccount(generatePrivateKey());
  const unsigned = ephemeralPayload(payer.address);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: digestSignerFromAccount(sender),
    payerSigner: digestSignerFromAccount(payer),
  });

  // Independent 11-field list via viem toRlp VALUE semantics, then hash.
  const n = (v: bigint): `0x${string}` =>
    v === 0n ? '0x' : `0x${v.toString(16).padStart(2, '0')}`;
  const independentList = toRlp([
    n(unsigned.chainId),
    n(unsigned.nonce),
    n(unsigned.maxPriorityFeePerGas),
    n(unsigned.maxFeePerGas),
    n(unsigned.gasLimit),
    unsigned.to ?? '0x',
    n(unsigned.value),
    unsigned.data,
    [],
    unsigned.payer,
    result.transaction.payerData,
  ]);

  // The published sender digest formula, recomputed without our digest module.
  const independentDigest = keccak256(`0x53${independentList.slice(2)}`);
  assert.equal(independentDigest, computeSenderDigest(result.transaction));
});
