/**
 * RAKSA — Static Validation Tests
 *
 * Covers `validation.ts` only. Every case asserts a specific error code so a
 * failure identifies the rule that broke, not merely "something went wrong".
 *
 * Fixtures are derived from the official Pharos proposal test vector
 * (chain_id 1337) where a realistic value is useful, plus synthetic boundary
 * values for range edges.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type {
  NativeSponsoredTransaction,
  SenderSignature,
} from './protocol.js';
import {
  SECP256K1_HALF_N,
  SECP256K1_N,
  UINT64_MAX,
  UINT256_MAX,
} from './protocol.js';
import {
  hexByteLength,
  isCanonicalHexQuantity,
  isEthAddress,
  isHexString,
  isYParity,
  isZeroAddress,
  isValidNativeSponsoredTransaction,
  parseCanonicalHexQuantity,
  validateAccessList,
  validateNativeSponsoredTransaction,
  validatePayerData,
  validateSenderSignature,
  validateSignatureScalars,
  validateUnsigned,
  validateYParity,
} from './validation.js';

/* ── Fixtures ───────────────────────────────────────────────────────── */

const PAYER = '0x1563915e194d8cfba1943570603f7606a3115508' as const;
const DEST = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

/** A plausible in-range `r` from the official vector. */
const R_OK = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' as const;
/** A plausible low-s from the official vector. */
const S_OK = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb' as const;

function baseUnsigned(): NativeSponsoredTransaction['senderSignature'] extends never
  ? never
  : Record<string, unknown> {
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
    payer: PAYER,
    payerData: '0x',
  };
}

function baseTransaction(): NativeSponsoredTransaction {
  return {
    ...(baseUnsigned() as unknown as Omit<NativeSponsoredTransaction, 'senderSignature'>),
    senderSignature: { yParity: 1, r: R_OK, s: S_OK },
  };
}

/** Codes present in a result, for order-insensitive assertions. */
function codes(result: { errors: readonly { code: string }[] }): string[] {
  return result.errors.map((e) => e.code);
}

/* ── Hex primitives ─────────────────────────────────────────────────── */

test('isHexString - accepts well-formed values', () => {
  assert.equal(isHexString('0x'), true);
  assert.equal(isHexString('0x00'), true);
  assert.equal(isHexString('0xdeadBEEF'), true);
});

test('isHexString - rejects malformed values', () => {
  assert.equal(isHexString('0x0'), false, 'odd digit count');
  assert.equal(isHexString('0xzz'), false, 'non-hex characters');
  assert.equal(isHexString('00'), false, 'missing 0x prefix');
  assert.equal(isHexString(''), false, 'empty string');
  assert.equal(isHexString(null), false);
  assert.equal(isHexString(123), false);
  assert.equal(isHexString(undefined), false);
});

test('hexByteLength - reports byte counts and -1 for malformed', () => {
  assert.equal(hexByteLength('0x'), 0);
  assert.equal(hexByteLength('0x00'), 1);
  assert.equal(hexByteLength('0x' + 'aa'.repeat(32)), 32);
  assert.equal(hexByteLength('0x' + 'aa'.repeat(65)), 65);
  assert.equal(hexByteLength('0x0'), -1);
  assert.equal(hexByteLength('nope'), -1);
});

test('isEthAddress - enforces exactly 20 bytes', () => {
  assert.equal(isEthAddress(PAYER), true);
  assert.equal(isEthAddress(ZERO_ADDRESS), true, 'zero address is well-formed');
  assert.equal(isEthAddress('0x' + '11'.repeat(19)), false, '19 bytes');
  assert.equal(isEthAddress('0x' + '11'.repeat(21)), false, '21 bytes');
  assert.equal(isEthAddress('0x' + 'gg'.repeat(20)), false, 'non-hex');
  assert.equal(isEthAddress('1563915e194d8cfba1943570603f7606a3115508'), false, 'no prefix');
});

test('isZeroAddress - detects the all-zero address only', () => {
  assert.equal(isZeroAddress(ZERO_ADDRESS), true);
  assert.equal(isZeroAddress('0x' + '0'.repeat(40)), true, 'unprefixed-length form');
  assert.equal(isZeroAddress(PAYER), false);
  assert.equal(isZeroAddress('0x' + '0'.repeat(39) + '1'), false);
});

test('isYParity - accepts only literal 0 and 1', () => {
  assert.equal(isYParity(0), true);
  assert.equal(isYParity(1), true);
  assert.equal(isYParity(27), false);
  assert.equal(isYParity(28), false);
  assert.equal(isYParity(2), false);
  assert.equal(isYParity('0'), false, 'string is not accepted');
  assert.equal(isYParity(null), false);
});

/* ── Canonical integer representations ──────────────────────────────── */

test('isCanonicalHexQuantity - accepts canonical quantities', () => {
  assert.equal(isCanonicalHexQuantity('0x0'), true);
  assert.equal(isCanonicalHexQuantity('0x1'), true);
  assert.equal(isCanonicalHexQuantity('0xa'), true);
  assert.equal(isCanonicalHexQuantity('0x10'), true);
  assert.equal(isCanonicalHexQuantity('0xff'), true);
});

test('isCanonicalHexQuantity - rejects leading-zero representations', () => {
  assert.equal(isCanonicalHexQuantity('0x00'), false, 'zero must be 0x0');
  assert.equal(isCanonicalHexQuantity('0x01'), false, 'leading zero nibble');
  assert.equal(isCanonicalHexQuantity('0x0001'), false, 'leading zeros');
  assert.equal(isCanonicalHexQuantity('0x'), false, 'empty body');
  assert.equal(isCanonicalHexQuantity('0xzz'), false, 'non-hex');
  assert.equal(isCanonicalHexQuantity(1), false);
});

test('parseCanonicalHexQuantity - parses canonical and rejects the rest', () => {
  assert.equal(parseCanonicalHexQuantity('0x0'), 0n);
  assert.equal(parseCanonicalHexQuantity('0x539'), 1337n);
  assert.equal(parseCanonicalHexQuantity('0xffffffffffffffff'), UINT64_MAX);
  assert.throws(() => parseCanonicalHexQuantity('0x00'), /canonical/);
  assert.throws(() => parseCanonicalHexQuantity('0x01'), /canonical/);
  assert.throws(() => parseCanonicalHexQuantity(42), /canonical/);
});

/* ── Integer range validation ───────────────────────────────────────── */

test('validateUnsigned - accepts a valid transaction', () => {
  const result = validateUnsigned(baseUnsigned());
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.deepEqual(codes(result), []);
});

test('validateUnsigned - accepts zero for every uint64 field', () => {
  const tx = {
    ...baseUnsigned(),
    chainId: 0n,
    nonce: 0n,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 0n,
    value: 0n,
  };
  const result = validateUnsigned(tx);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - accepts the uint64 maximum for uint64 fields', () => {
  const tx = {
    ...baseUnsigned(),
    chainId: UINT64_MAX,
    nonce: UINT64_MAX,
    maxPriorityFeePerGas: UINT64_MAX,
    maxFeePerGas: UINT64_MAX,
    gasLimit: UINT64_MAX,
  };
  const result = validateUnsigned(tx);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - rejects one above the uint64 maximum', () => {
  const result = validateUnsigned({ ...baseUnsigned(), chainId: UINT64_MAX + 1n });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('INTEGER_OUT_OF_RANGE'));
  assert.equal(result.errors[0]?.field, 'chainId');
});

test('validateUnsigned - rejects negative values', () => {
  const result = validateUnsigned({ ...baseUnsigned(), nonce: -1n });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('INTEGER_NEGATIVE'));
});

test('validateUnsigned - rejects JavaScript numbers instead of bigint', () => {
  const result = validateUnsigned({ ...baseUnsigned(), nonce: 0 });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('INTEGER_NOT_BIGINT'));
  assert.equal(result.errors[0]?.field, 'nonce');
});

test('validateUnsigned - accepts uint256 maximum for value', () => {
  const result = validateUnsigned({ ...baseUnsigned(), value: UINT256_MAX });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - rejects one above the uint256 maximum', () => {
  const result = validateUnsigned({ ...baseUnsigned(), value: UINT256_MAX + 1n });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('INTEGER_OUT_OF_RANGE'));
  assert.equal(result.errors[0]?.field, 'value');
});

/* ── Fee inequality and gas limit ───────────────────────────────────── */

test('validateUnsigned - accepts equal fee fields', () => {
  const result = validateUnsigned({
    ...baseUnsigned(),
    maxPriorityFeePerGas: 10n,
    maxFeePerGas: 10n,
  });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - rejects maxFeePerGas below maxPriorityFeePerGas', () => {
  const result = validateUnsigned({
    ...baseUnsigned(),
    maxPriorityFeePerGas: 10n,
    maxFeePerGas: 9n,
  });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('FEE_ORDERING'));
});

test('validateUnsigned - rejects a zero gas limit', () => {
  const result = validateUnsigned({ ...baseUnsigned(), gasLimit: 0n });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('GAS_LIMIT_NOT_POSITIVE'));
});

/* ── Addresses ──────────────────────────────────────────────────────── */

test('validateUnsigned - accepts null `to` for contract creation', () => {
  const result = validateUnsigned({ ...baseUnsigned(), to: null });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - accepts a 20-byte `to`', () => {
  const result = validateUnsigned({ ...baseUnsigned(), to: DEST });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateUnsigned - rejects undefined `to`', () => {
  const result = validateUnsigned({ ...baseUnsigned(), to: undefined });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('TO_UNDEFINED'));
});

test('validateUnsigned - rejects a malformed `to`', () => {
  for (const bad of ['0x1234', '0x' + '11'.repeat(19), 'not-an-address', 42]) {
    const result = validateUnsigned({ ...baseUnsigned(), to: bad });
    assert.equal(result.valid, false, `should reject ${String(bad)}`);
    assert.ok(codes(result).includes('TO_INVALID'));
  }
});

test('validateUnsigned - rejects a malformed payer', () => {
  for (const bad of ['0x1234', '0x' + '11'.repeat(21), '', null]) {
    const result = validateUnsigned({ ...baseUnsigned(), payer: bad });
    assert.equal(result.valid, false, `should reject ${String(bad)}`);
    assert.ok(codes(result).includes('PAYER_INVALID'));
  }
});

test('validateUnsigned - rejects the zero address as payer', () => {
  const result = validateUnsigned({ ...baseUnsigned(), payer: ZERO_ADDRESS });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('PAYER_ZERO_ADDRESS'));
});

/* ── Data ───────────────────────────────────────────────────────────── */

test('validateUnsigned - rejects malformed data', () => {
  for (const bad of ['0x0', 'abcd', 42, null]) {
    const result = validateUnsigned({ ...baseUnsigned(), data: bad });
    assert.equal(result.valid, false, `should reject ${String(bad)}`);
    assert.ok(codes(result).includes('DATA_MALFORMED'));
  }
});

/* ── Access list ────────────────────────────────────────────────────── */

test('validateAccessList - accepts an empty list', () => {
  const result = validateAccessList([]);
  assert.equal(result.valid, true);
});

test('validateAccessList - accepts a well-formed entry', () => {
  const result = validateAccessList([
    { address: DEST, storageKeys: ['0x' + '22'.repeat(32)] },
  ]);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateAccessList - accepts an entry with no storage keys', () => {
  const result = validateAccessList([{ address: DEST, storageKeys: [] }]);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateAccessList - rejects a non-array', () => {
  const result = validateAccessList('nope');
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('ACCESS_LIST_NOT_ARRAY'));
});

test('validateAccessList - rejects a malformed address', () => {
  const result = validateAccessList([{ address: '0x12', storageKeys: [] }]);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('ACCESS_LIST_ADDRESS_INVALID'));
});

test('validateAccessList - rejects a storage key of the wrong length', () => {
  const result = validateAccessList([
    { address: DEST, storageKeys: ['0x' + '22'.repeat(31)] },
  ]);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('ACCESS_LIST_KEY_LENGTH'));
});

test('validateAccessList - rejects a malformed storage key', () => {
  const result = validateAccessList([{ address: DEST, storageKeys: ['0xzz'] }]);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('ACCESS_LIST_KEY_MALFORMED'));
});

test('validateAccessList - rejects a non-array storageKeys field', () => {
  const result = validateAccessList([{ address: DEST, storageKeys: 'nope' }]);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('ACCESS_LIST_KEYS_NOT_ARRAY'));
});

/* ── y_parity ───────────────────────────────────────────────────────── */

test('validateYParity - accepts 0 and 1', () => {
  assert.equal(validateYParity(0).valid, true);
  assert.equal(validateYParity(1).valid, true);
});

test('validateYParity - rejects 27 and 28', () => {
  for (const bad of [27, 28]) {
    const result = validateYParity(bad);
    assert.equal(result.valid, false, `should reject ${bad}`);
    assert.ok(codes(result).includes('YPARITY_INVALID'));
  }
});

test('validateYParity - rejects other values', () => {
  for (const bad of [2, -1, '1', null, undefined, 1n]) {
    assert.equal(validateYParity(bad).valid, false, `should reject ${String(bad)}`);
  }
});

test('validateYParity - does not apply the curve-order bound', () => {
  // A y_parity of 1 is trivially far below n; the point is that the
  // curve-order rule must not be reachable for this field at all.
  const result = validateYParity(1);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
});

/* ── r and s scalars ────────────────────────────────────────────────── */

test('validateSignatureScalars - accepts in-range r and s', () => {
  const result = validateSignatureScalars(R_OK, S_OK);
  assert.equal(result.valid, true);
  assert.deepEqual(codes(result), []);
});

test('validateSignatureScalars - rejects r = 0', () => {
  const result = validateSignatureScalars(`0x${'0'.repeat(64)}`, S_OK);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_SCALAR_ZERO'));
  assert.ok(result.errors.some((e) => e.field === 'senderSignature.r'));
});

test('validateSignatureScalars - rejects s = 0', () => {
  const result = validateSignatureScalars(R_OK, `0x${'0'.repeat(64)}`);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_SCALAR_ZERO'));
  assert.ok(result.errors.some((e) => e.field === 'senderSignature.s'));
});

test('validateSignatureScalars - rejects r equal to the curve order', () => {
  const r = `0x${SECP256K1_N.toString(16)}`;
  const result = validateSignatureScalars(r, S_OK);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_SCALAR_OUT_OF_RANGE'));
});

test('validateSignatureScalars - rejects r above the curve order', () => {
  const r = `0x${(SECP256K1_N + 1n).toString(16)}`;
  const result = validateSignatureScalars(r, S_OK);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_SCALAR_OUT_OF_RANGE'));
});

test('validateSignatureScalars - rejects s equal to the curve order', () => {
  const s = `0x${SECP256K1_N.toString(16)}`;
  const result = validateSignatureScalars(R_OK, s);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_SCALAR_OUT_OF_RANGE'));
});

test('validateSignatureScalars - accepts s exactly at the low-s ceiling', () => {
  const s = `0x${SECP256K1_HALF_N.toString(16).padStart(64, '0')}`;
  const result = validateSignatureScalars(R_OK, s);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.deepEqual(codes(result), []);
});

test('validateSignatureScalars - rejects s one above the low-s ceiling', () => {
  const s = `0x${(SECP256K1_HALF_N + 1n).toString(16).padStart(64, '0')}`;
  const result = validateSignatureScalars(R_OK, s);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_HIGH_S'));
});

test('validateSignatureScalars - rejects components of the wrong byte length', () => {
  const short = validateSignatureScalars('0x1234', S_OK);
  assert.equal(short.valid, false);
  assert.ok(codes(short).includes('SIGNATURE_COMPONENT_LENGTH'));

  const long = validateSignatureScalars(R_OK, `0x${'aa'.repeat(33)}`);
  assert.equal(long.valid, false);
  assert.ok(codes(long).includes('SIGNATURE_COMPONENT_LENGTH'));
});

test('validateSignatureScalars - rejects malformed components', () => {
  const result = validateSignatureScalars('zz', S_OK);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_COMPONENT_MALFORMED'));
});

/* ── Sender signature block ─────────────────────────────────────────── */

test('validateSenderSignature - accepts a valid signature block', () => {
  const sig: SenderSignature = { yParity: 1, r: R_OK, s: S_OK };
  const result = validateSenderSignature(sig);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('validateSenderSignature - rejects a missing block', () => {
  assert.equal(validateSenderSignature(undefined).valid, false);
  assert.equal(validateSenderSignature(null).valid, false);
});

test('validateSenderSignature - rejects an invalid y_parity', () => {
  const result = validateSenderSignature({ yParity: 27, r: R_OK, s: S_OK });
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('YPARITY_INVALID'));
});

/* ── Payer data ─────────────────────────────────────────────────────── */

/** Build a 65-byte EOA-shaped payerData from r, s, and a y_parity byte. */
function eoaPayerData(r32: string, s32: string, yParityByte: string): string {
  return `0x${r32.slice(2)}${s32.slice(2)}${yParityByte}`;
}

test('validatePayerData - accepts empty payerData', () => {
  const result = validatePayerData('0x');
  assert.equal(result.valid, true);
  assert.deepEqual(codes(result), [], 'empty payerData is not EOA-shaped and needs no warning');
});

test('validatePayerData - accepts a well-formed 65-byte EOA signature', () => {
  const result = validatePayerData(eoaPayerData(R_OK, S_OK, '00'));
  assert.equal(result.valid, true);
  assert.deepEqual(codes(result), []);
});

test('validatePayerData - rejects malformed hex', () => {
  const result = validatePayerData('0xzz');
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('PAYER_DATA_MALFORMED'));
});

test('validatePayerData - treats a non-65-byte blob as valid contract data', () => {
  for (const length of [1, 32, 64, 66, 100]) {
    const result = validatePayerData('0x' + 'aa'.repeat(length));
    assert.equal(result.valid, true, `length ${length} must be accepted as opaque data`);
    assert.deepEqual(codes(result), [], 'no warning for non-EOA-shaped data');
  }
});

test('validatePayerData - warns but does not fail on a 65-byte non-signature blob', () => {
  // All-zero 65 bytes: r = s = 0, y_parity = 0x00.
  const result = validatePayerData('0x' + '00'.repeat(65));
  assert.equal(result.valid, true, 'a warning must not invalidate contract authorization data');
  assert.ok(codes(result).includes('PAYER_DATA_EOA_SHAPE'));
  assert.ok(result.errors.every((e) => e.severity === 'warning'));
});

test('validatePayerData - warns on a 65-byte blob with an out-of-range y_parity byte', () => {
  const result = validatePayerData(eoaPayerData(R_OK, S_OK, '02'));
  assert.equal(result.valid, true);
  assert.ok(codes(result).includes('PAYER_DATA_EOA_YPARITY'));
});

test('validatePayerData - does not infer authorization kind from length', () => {
  // A 65-byte blob is consistent with EOA authorization but does not prove it.
  // The warning path is the only conclusion available statically.
  const result = validatePayerData(eoaPayerData(R_OK, S_OK, '01'));
  assert.equal(result.valid, true);
  assert.deepEqual(codes(result), [], 'shape alone is not an error either way');
});

/* ── Full transaction ───────────────────────────────────────────────── */

test('validateNativeSponsoredTransaction - accepts a complete valid transaction', () => {
  const result = validateNativeSponsoredTransaction(baseTransaction());
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.deepEqual(codes(result), []);
});

test('validateNativeSponsoredTransaction - rejects a missing transaction', () => {
  assert.equal(validateNativeSponsoredTransaction(undefined).valid, false);
  assert.equal(validateNativeSponsoredTransaction(null).valid, false);
});

test('validateNativeSponsoredTransaction - rejects a missing signature block', () => {
  const tx = { ...baseTransaction() } as Record<string, unknown>;
  delete tx.senderSignature;
  const result = validateNativeSponsoredTransaction(tx);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('SIGNATURE_MISSING'));
});

test('validateNativeSponsoredTransaction - reports unsigned and signature errors together', () => {
  const tx = {
    ...baseTransaction(),
    gasLimit: 0n,
    senderSignature: { yParity: 27, r: R_OK, s: S_OK },
  };
  const result = validateNativeSponsoredTransaction(tx);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('GAS_LIMIT_NOT_POSITIVE'));
  assert.ok(codes(result).includes('YPARITY_INVALID'));
});

test('validateNativeSponsoredTransaction - orders findings unsigned-first', () => {
  const tx = {
    ...baseTransaction(),
    chainId: UINT64_MAX + 1n,
    senderSignature: { yParity: 27, r: R_OK, s: S_OK },
  };
  const result = validateNativeSponsoredTransaction(tx);
  assert.equal(result.errors[0]?.field, 'chainId');
  assert.equal(result.errors.at(-1)?.field, 'senderSignature.yParity');
});

test('isValidNativeSponsoredTransaction - mirrors validateNativeSponsoredTransaction', () => {
  assert.equal(isValidNativeSponsoredTransaction(baseTransaction()), true);
  assert.equal(
    isValidNativeSponsoredTransaction({ ...baseTransaction(), gasLimit: 0n }),
    false,
  );
});

test('validateNativeSponsoredTransaction - warnings alone do not fail validation', () => {
  const tx = { ...baseTransaction(), payerData: '0x' + '00'.repeat(65) };
  const result = validateNativeSponsoredTransaction(tx);
  assert.equal(result.valid, true, 'warning-only result must remain valid');
  assert.ok(result.errors.length > 0, 'the warning is still reported');
  assert.ok(result.errors.every((e) => e.severity === 'warning'));
});

/* ── Purity ─────────────────────────────────────────────────────────── */

test('validation is deterministic and does not mutate input', () => {
  const tx = baseTransaction();
  const snapshot = JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

  const first = validateNativeSponsoredTransaction(tx);
  const second = validateNativeSponsoredTransaction(tx);

  assert.deepEqual(first, second, 'repeated calls must agree');
  assert.equal(
    JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
    snapshot,
    'input must not be mutated',
  );
});
