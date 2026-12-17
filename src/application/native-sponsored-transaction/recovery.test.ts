/**
 * RAKSA — Signature Recovery Tests (type 0x53)
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────
 * Every expectation is either the official Pharos chain-1337 fixture
 * (an external oracle) or a value derived from the secp256k1 curve order.
 * No case asserts a value produced by the function under test.
 *
 * ── SCOPE LIMIT (required statement) ─────────────────────────────────
 * Recovering the fixture's sender and payer proves the recovery ARITHMETIC and
 * the digest construction are right. It does NOT prove that any signature is
 * authentic for a real account, that Atlantic Testnet accepts type 0x53, or
 * that the deployed SponsorRegistry settles correctly.
 *
 * A successful recovery is a NECESSARY condition, never a sufficient one.
 * The protocol states this explicitly; the rejection matrix below exists
 * precisely because "it recovered to an address" is not validity.
 *
 * ── WHAT IS NOT TESTED HERE ─────────────────────────────────────────
 * Signing, private keys, broadcasting, RPC, contract-payer `willPay`
 * authorization, PaymentContext ABI encoding, and registry interaction are all
 * out of scope and deliberately absent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SECP256K1_HALF_N,
  SECP256K1_N,
  type NativeSponsoredTransaction,
} from './protocol.js';
import {
  SignatureRecoveryError,
  decodeEoaPayerSignature,
  recoverBoth,
  recoverPayer,
  recoverSender,
  verifyPayerSignature,
  verifySenderSignature,
} from './recovery.js';

/* ────────────────────────────────────────────────────────────────────
 * Official Pharos chain-1337 fixture — verbatim, no byte altered.
 * ──────────────────────────────────────────────────────────────────── */

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';

const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const OFFICIAL_SENDER_CHECKSUMMED = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508';

const OFFICIAL_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0';
const OFFICIAL_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** Encode a `bigint` as a 32-byte big-endian hex string. */
function scalar32(value: bigint): `0x${string}` {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

/** Build a 65-byte `r ‖ s ‖ y_parity` payer blob. */
function payerBlob(r: bigint, s: bigint, yParity: number): `0x${string}` {
  return `0x${r.toString(16).padStart(64, '0')}${s
    .toString(16)
    .padStart(64, '0')}${yParity.toString(16).padStart(2, '0')}`;
}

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

/* ────────────────────────────────────────────────────────────────────
 * 1. Official fixture — the primary oracle
 * ──────────────────────────────────────────────────────────────────── */

test('recovered sender matches the published fixture', async () => {
  const sender = await recoverSender(officialTransaction());
  assert.equal(sender, OFFICIAL_SENDER);
});

test('recovered EOA payer matches the published fixture', async () => {
  const payer = await recoverPayer(officialTransaction(), OFFICIAL_SENDER);
  assert.equal(payer, OFFICIAL_PAYER);
});

test('recoverBoth returns the published sender and payer', async () => {
  const { sender, payer } = await recoverBoth(officialTransaction());
  assert.equal(sender, OFFICIAL_SENDER);
  assert.equal(payer, OFFICIAL_PAYER);
});

test('recovered addresses are normalised to lowercase', async () => {
  // viem returns EIP-55 CHECKSUMMED output; this module must normalise it,
  // otherwise a naive comparison against the lowercase fixture would fail.
  const sender = await recoverSender(officialTransaction());
  assert.equal(sender, sender.toLowerCase());
  assert.equal(sender, OFFICIAL_SENDER);
  // Prove the naive comparison really would have failed.
  assert.notEqual(OFFICIAL_SENDER_CHECKSUMMED, OFFICIAL_SENDER);
});

test('verifySenderSignature accepts the published sender', async () => {
  assert.equal(await verifySenderSignature(officialTransaction(), OFFICIAL_SENDER), true);
});

test('verifyPayerSignature accepts the published payer', async () => {
  assert.equal(await verifyPayerSignature(officialTransaction(), OFFICIAL_SENDER), true);
});

/* ────────────────────────────────────────────────────────────────────
 * 2. Address normalisation in comparisons
 * ──────────────────────────────────────────────────────────────────── */

test('verification accepts checksummed and uppercase expected addresses', async () => {
  const tx = officialTransaction();
  const uppercase = OFFICIAL_SENDER.toUpperCase().replace('0X', '0x');

  assert.equal(await verifySenderSignature(tx, OFFICIAL_SENDER_CHECKSUMMED), true);
  assert.equal(await verifySenderSignature(tx, uppercase as `0x${string}`), true);
  assert.equal(await verifySenderSignature(tx, OFFICIAL_SENDER), true);
});

test('verification returns false for a different well-formed address', async () => {
  const other = '0x2222222222222222222222222222222222222222';
  assert.equal(await verifySenderSignature(officialTransaction(), other), false);
});

test('verification rejects a malformed expected address', async () => {
  for (const bad of ['0x1234', 'not-an-address', '', '0xzz']) {
    await assert.rejects(
      () => verifySenderSignature(officialTransaction(), bad as `0x${string}`),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'EXPECTED_ADDRESS_INVALID',
      `expected EXPECTED_ADDRESS_INVALID for ${JSON.stringify(bad)}`,
    );
  }
});

/* ────────────────────────────────────────────────────────────────────
 * 3. Sender signature rejection matrix
 *
 * Every case must fail BEFORE viem is consulted. The `code` is asserted so
 * callers can branch on it without parsing message text.
 * ──────────────────────────────────────────────────────────────────── */

/** Build a transaction whose sender signature has the given fields. */
function withSenderSignature(patch: {
  yParity?: number;
  r?: string;
  s?: string;
}): NativeSponsoredTransaction {
  const base = officialTransaction();
  return {
    ...base,
    senderSignature: {
      yParity: (patch.yParity ?? 1) as 0 | 1,
      r: (patch.r ?? OFFICIAL_R) as `0x${string}`,
      s: (patch.s ?? OFFICIAL_S) as `0x${string}`,
    },
  };
}

test('rejects y_parity = 27 and 28 (legacy v) before recovery', async () => {
  for (const yParity of [27, 28]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ yParity })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
      `expected rejection for y_parity ${yParity}`,
    );
  }
});

test('rejects y_parity = 2 and other out-of-range recovery bits', async () => {
  for (const yParity of [2, 3, 255]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ yParity })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
});

test('rejects r = 0 and s = 0', async () => {
  await assert.rejects(
    () => recoverSender(withSenderSignature({ r: scalar32(0n) })),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
  await assert.rejects(
    () => recoverSender(withSenderSignature({ s: scalar32(0n) })),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
});

test('rejects r >= n and s >= n', async () => {
  for (const r of [SECP256K1_N, SECP256K1_N + 1n]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ r: scalar32(r) })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
  for (const s of [SECP256K1_N, SECP256K1_N + 1n]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ s: scalar32(s) })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
});

test('rejects high-s: s = n/2 + 1 and s = n - 1', async () => {
  for (const s of [SECP256K1_HALF_N + 1n, SECP256K1_N - 1n]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ s: scalar32(s) })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
});

test('rejects wrong-width signature components', async () => {
  for (const r of ['0x01', `0x${'11'.repeat(31)}`, `0x${'11'.repeat(33)}`]) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ r })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
});

test('rejects malformed hex in signature components', async () => {
  for (const r of ['0xzz', 'not-hex', '0x']) {
    await assert.rejects(
      () => recoverSender(withSenderSignature({ r })),
      (error: unknown) =>
        error instanceof SignatureRecoveryError &&
        error.code === 'SENDER_SIGNATURE_INVALID',
    );
  }
});

test('rejects invalid scalar types (number instead of bigint-carrying hex)', async () => {
  await assert.rejects(
    () => recoverSender(withSenderSignature({ r: 12345 as unknown as string })),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
});

test('rejects an invalid unsigned payload on the sender path', async () => {
  const base = officialTransaction();
  await assert.rejects(
    () => recoverSender({ ...base, gasLimit: 0n }),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 4. Malleability regression — the audit's confirmed pair
 *
 * (r, s, y_parity) and (r, n-s, 1-y_parity) both recover to the sender over
 * the same digest. Without low-s enforcement both would be accepted, yielding
 * two distinct serialized transactions and two transaction hashes for one
 * intent.
 * ──────────────────────────────────────────────────────────────────── */

test('the malleated high-s twin is rejected before recovery', async () => {
  const r = BigInt(OFFICIAL_R);
  const s = BigInt(OFFICIAL_S);

  // The published signature is low-s and must recover.
  const original = withSenderSignature({ yParity: 1, r: scalar32(r), s: scalar32(s) });
  assert.equal(await recoverSender(original), OFFICIAL_SENDER);

  // Its malleated twin: same r, s replaced by n-s, parity flipped.
  const malleated = withSenderSignature({
    yParity: 0,
    r: scalar32(r),
    s: scalar32(SECP256K1_N - s),
  });

  // Confirm the twin really IS high-s, so this test is not vacuous.
  assert.equal(SECP256K1_N - s > SECP256K1_HALF_N, true);

  await assert.rejects(
    () => recoverSender(malleated),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
});

test('the low-s boundary s = n/2 exactly is accepted by the scalar rule', async () => {
  // `s = n/2` is the inclusive ceiling. It is not a valid signature for this
  // digest, so recovery yields some address — but it must pass the PRE-GATE,
  // proving the bound is `<=` and not `<`. That distinction is the difference
  // between rejecting a legal signature and accepting a malleable one.
  const tx = withSenderSignature({ yParity: 0, s: scalar32(SECP256K1_HALF_N) });
  // Must not throw: the scalar gate permits it. Recovery itself may return any
  // address; we assert only that the pre-gate did not reject it.
  const recovered = await recoverSender(tx);
  assert.equal(typeof recovered, 'string');
  assert.equal(recovered, recovered.toLowerCase());
});

/* ────────────────────────────────────────────────────────────────────
 * 5. EOA payerData decoding and rejection matrix
 * ──────────────────────────────────────────────────────────────────── */

test('decodes the official payerData into r, s, and y_parity', () => {
  const decoded = decodeEoaPayerSignature(OFFICIAL_PAYER_DATA);
  assert.equal(decoded.r, '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a97868');
  assert.equal(decoded.s, '0x13be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f');
  assert.equal(decoded.yParity, 0);
});

test('rejects payerData shorter or longer than 65 bytes', () => {
  const tooShort = OFFICIAL_PAYER_DATA.slice(0, -2); // 64 bytes
  const tooLong = `${OFFICIAL_PAYER_DATA}00`; // 66 bytes
  const empty = '0x';

  for (const bad of [tooShort, tooLong, empty]) {
    assert.throws(
      () => decodeEoaPayerSignature(bad),
      (error: unknown) =>
        error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
      `expected PAYER_DATA_INVALID for a ${(bad.length - 2) / 2}-byte blob`,
    );
  }
});

test('rejects an invalid payerData recovery byte (27/28/2)', () => {
  const r = BigInt(OFFICIAL_R);
  const s = BigInt(OFFICIAL_S);
  for (const yParity of [27, 28, 2, 255]) {
    assert.throws(
      () => decodeEoaPayerSignature(payerBlob(r, s, yParity)),
      (error: unknown) =>
        error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
      `expected PAYER_DATA_INVALID for payerData y_parity ${yParity}`,
    );
  }
});

test('rejects payerData with zero or out-of-range scalars', () => {
  const r = BigInt(OFFICIAL_R);
  const s = BigInt(OFFICIAL_S);
  for (const blob of [
    payerBlob(0n, s, 0),
    payerBlob(r, 0n, 0),
    payerBlob(SECP256K1_N, s, 0),
    payerBlob(r, SECP256K1_N, 0),
  ]) {
    assert.throws(
      () => decodeEoaPayerSignature(blob),
      (error: unknown) =>
        error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
    );
  }
});

test('rejects payerData with a high-s scalar', () => {
  const r = BigInt(OFFICIAL_R);
  for (const s of [SECP256K1_HALF_N + 1n, SECP256K1_N - 1n]) {
    assert.throws(
      () => decodeEoaPayerSignature(payerBlob(r, s, 0)),
      (error: unknown) =>
        error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
    );
  }
});

test('rejects malformed payerData hex', () => {
  for (const bad of ['0xzz', 'not-hex', '0x123']) {
    assert.throws(
      () => decodeEoaPayerSignature(bad),
      (error: unknown) =>
        error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
    );
  }
});

test('recoverPayer rejects a non-65-byte payerData', async () => {
  const base = officialTransaction();
  await assert.rejects(
    () => recoverPayer({ ...base, payerData: '0xdeadbeef' }, OFFICIAL_SENDER),
    (error: unknown) =>
      error instanceof SignatureRecoveryError && error.code === 'PAYER_DATA_INVALID',
  );
});

test('recoverPayer rejects a malformed sender argument', async () => {
  await assert.rejects(
    () => recoverPayer(officialTransaction(), '0x1234' as `0x${string}`),
    (error: unknown) =>
      error instanceof SignatureRecoveryError && error.code === 'EXPECTED_ADDRESS_INVALID',
  );
});

/* ────────────────────────────────────────────────────────────────────
 * 6. Cross-domain and field-binding consequences
 * ──────────────────────────────────────────────────────────────────── */

test('a signature over the wrong digest recovers to a non-matching address', async () => {
  // Substituting the payer changes sender_digest, so the original signature
  // no longer recovers to the sender. This is how payer substitution is caught.
  const base = officialTransaction();
  const substituted: NativeSponsoredTransaction = {
    ...base,
    payer: '0x2222222222222222222222222222222222222222',
  };
  assert.equal(await verifySenderSignature(substituted, OFFICIAL_SENDER), false);
});

test('payerData substitution invalidates the sender signature', async () => {
  const base = officialTransaction();
  const substituted: NativeSponsoredTransaction = {
    ...base,
    payerData: `0x${'00'.repeat(65)}`,
  };
  assert.equal(await verifySenderSignature(substituted, OFFICIAL_SENDER), false);
});

test('the payer signature does not recover to the payer on the wrong digest', async () => {
  // Swap the payer's own authorization onto a different nonce: the payer digest
  // changes, so it must no longer recover to the published payer.
  const base = officialTransaction();
  const moved: NativeSponsoredTransaction = { ...base, nonce: 1n };
  assert.equal(await verifyPayerSignature(moved, OFFICIAL_SENDER), false);
});

test('verifyPayerSignature returns false when tx.payer does not match recovery', async () => {
  const base = officialTransaction();
  const wrongPayer: NativeSponsoredTransaction = {
    ...base,
    payer: '0x3333333333333333333333333333333333333333',
  };
  // The signature still recovers to the original payer, which is no longer the
  // declared `payer` field — so verification must fail.
  assert.equal(await verifyPayerSignature(wrongPayer, OFFICIAL_SENDER), false);
});

/* ────────────────────────────────────────────────────────────────────
 * 7. Error surface contract
 * ──────────────────────────────────────────────────────────────────── */

test('SignatureRecoveryError carries a stable code and operation', async () => {
  try {
    await recoverSender(withSenderSignature({ yParity: 27 }));
    assert.fail('expected a throw');
  } catch (error) {
    assert.equal(error instanceof SignatureRecoveryError, true);
    const recoveryError = error as SignatureRecoveryError;
    assert.equal(recoveryError.name, 'SignatureRecoveryError');
    assert.equal(recoveryError.operation, 'recoverSender');
    assert.equal(recoveryError.code, 'SENDER_SIGNATURE_INVALID');
    // The message must be deterministic and must not leak secrets.
    assert.equal(recoveryError.message.startsWith('recoverSender: '), true);
  }
});

test('invalid recovery input never silently coerces y_parity 27 to 0', async () => {
  // Directly demonstrates the viem hazard this module defends against: viem
  // would accept 27 and recover a DIFFERENT address. Our gate refuses it.
  const asTwentySeven = withSenderSignature({ yParity: 27 });
  const asZero = withSenderSignature({ yParity: 0 });

  const zeroResult = await recoverSender(asZero);
  assert.notEqual(zeroResult, OFFICIAL_SENDER); // 27-as-0 would give this

  await assert.rejects(
    () => recoverSender(asTwentySeven),
    (error: unknown) =>
      error instanceof SignatureRecoveryError &&
      error.code === 'SENDER_SIGNATURE_INVALID',
  );
});
