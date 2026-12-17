/**
 * RAKSA — Protocol Type and Constant Tests
 *
 * Verifies the numeric bounds, curve constants, and type-level constraints
 * declared in `protocol.ts`. These are the values every later phase depends
 * on, so they are asserted arithmetically rather than by literal comparison
 * where possible.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ADDRESS_BYTE_LENGTH,
  EOA_PAYER_DATA_BYTE_LENGTH,
  SECP256K1_HALF_N,
  SECP256K1_N,
  SIGNATURE_COMPONENT_BYTE_LENGTH,
  STORAGE_KEY_BYTE_LENGTH,
  SerializationError,
  TX_TYPE,
  UINT64_MAX,
  UINT256_MAX,
} from './protocol.js';
import type {
  AccessListItem,
  NativeSponsoredTransaction,
  PaymentContext,
  SponsoredCall,
  YParity,
} from './protocol.js';

/* ── Constants ──────────────────────────────────────────────────────── */

test('TX_TYPE is the Pharos sponsored transaction type byte', () => {
  assert.equal(TX_TYPE, 0x53);
});

test('UINT64_MAX equals 2^64 - 1', () => {
  assert.equal(UINT64_MAX, (1n << 64n) - 1n);
  assert.equal(UINT64_MAX, 18446744073709551615n);
  assert.equal(UINT64_MAX.toString(16), 'ffffffffffffffff');
  assert.equal(UINT64_MAX.toString(16).length, 16, '16 hex digits = 8 bytes');
});

test('UINT256_MAX equals 2^256 - 1', () => {
  assert.equal(UINT256_MAX, (1n << 256n) - 1n);
  assert.equal(UINT256_MAX.toString(16), 'f'.repeat(64));
  assert.equal(UINT256_MAX.toString(16).length, 64, '64 hex digits = 32 bytes');
});

test('UINT64_MAX is beyond exact JavaScript number representation', () => {
  // This is why the protocol types use bigint: Number.MAX_SAFE_INTEGER is 2^53-1.
  assert.ok(UINT64_MAX > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(BigInt(Number(UINT64_MAX)), 18446744073709551616n, 'number coercion loses precision');
});

test('SECP256K1_N is the canonical secp256k1 curve order', () => {
  assert.equal(
    SECP256K1_N.toString(16),
    'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
  );
  assert.equal(SECP256K1_N.toString(16).length, 64);
});

test('SECP256K1_HALF_N is floor(n / 2)', () => {
  assert.equal(SECP256K1_HALF_N, SECP256K1_N / 2n);
  assert.ok(SECP256K1_HALF_N < SECP256K1_N);
  // n is odd, so n/2 truncated leaves the sum one short of n.
  assert.equal(SECP256K1_HALF_N * 2n + 1n, SECP256K1_N);
});

test('byte-length constants match the protocol field widths', () => {
  assert.equal(ADDRESS_BYTE_LENGTH, 20);
  assert.equal(SIGNATURE_COMPONENT_BYTE_LENGTH, 32);
  assert.equal(STORAGE_KEY_BYTE_LENGTH, 32);
  assert.equal(EOA_PAYER_DATA_BYTE_LENGTH, 65);
  assert.equal(EOA_PAYER_DATA_BYTE_LENGTH, 32 + 32 + 1, 'r ‖ s ‖ y_parity');
});

/* ── Type-level constraints ─────────────────────────────────────────── */

test('YParity accepts only 0 and 1', () => {
  const zero: YParity = 0;
  const one: YParity = 1;
  assert.deepEqual([zero, one], [0, 1]);

  // @ts-expect-error — 27 is not a valid YParity; legacy v is not used.
  const legacy: YParity = 27;
  assert.equal(legacy, 27);
});

test('NativeSponsoredTransaction composes unsigned fields and a signature', () => {
  const tx: NativeSponsoredTransaction = {
    chainId: 1337n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 10n,
    gasLimit: 50000n,
    to: null,
    value: 0n,
    data: '0x6000',
    accessList: [],
    payer: '0x1563915e194d8cfba1943570603f7606a3115508',
    payerData: '0x',
    senderSignature: {
      yParity: 1,
      r: '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0',
      s: '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb',
    },
  };
  assert.equal(tx.chainId, 1337n);
  assert.equal(tx.senderSignature.yParity, 1);
});

test('PaymentContext carries exactly the eight protocol fields', () => {
  const call: SponsoredCall = {
    to: '0x0000000000000000000000000000000000000000',
    value: 0n,
    data: '0x6000',
  };
  const ctx: PaymentContext = {
    chainId: 1337n,
    sender: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
    nonce: 0n,
    gasLimit: 50000n,
    maxFeePerGas: 10n,
    maxPriorityFeePerGas: 1n,
    calls: [call],
    payerData: '0x',
  };
  assert.deepEqual(Object.keys(ctx).sort(), [
    'calls',
    'chainId',
    'gasLimit',
    'maxFeePerGas',
    'maxPriorityFeePerGas',
    'nonce',
    'payerData',
    'sender',
  ]);
  assert.equal(ctx.calls.length, 1, 'exactly one call');
});

test('AccessListItem holds an address and storage keys', () => {
  const item: AccessListItem = {
    address: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
    storageKeys: [`0x${'22'.repeat(32)}`],
  };
  assert.equal(item.storageKeys.length, 1);
});

/* ── SerializationError ─────────────────────────────────────────────── */

test('SerializationError carries operation and reason', () => {
  const error = new SerializationError('serialize', 'field count mismatch');
  assert.equal(error.name, 'SerializationError');
  assert.equal(error.operation, 'serialize');
  assert.equal(error.reason, 'field count mismatch');
  assert.equal(error.message, 'serialize: field count mismatch');
  assert.ok(error instanceof Error);
});

test('SerializationError preserves an optional cause', () => {
  const cause = new Error('underlying');
  const error = new SerializationError('serialize', 'wrapped', cause);
  assert.equal(error.cause, cause);
});
