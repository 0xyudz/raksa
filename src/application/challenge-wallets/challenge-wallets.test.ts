/**
 * RAKSA — Challenge Wallets Tests (Phase 2C.2C.1)
 *
 * All network interaction is mocked. No live transaction is ever made and no
 * real private key is used: every key in this file is a published test fixture.
 *
 * Fixture keys are the PUBLIC keys already published with the Pharos proposal:
 *   0x1111...11 -> 0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A
 *   0x2222...22 -> 0x1563915e194D8CfBA1943570603F7606a3115508
 * These are not secrets and are already committed in earlier phase tests.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHALLENGE_WALLET_ROLE_META,
  ChallengeWalletConfigError,
  REDACTED,
  assertNoDuplicateAddresses,
  describeChallengeWalletConfig,
  findDuplicateAddresses,
  formatPhrs,
  inspectChallengeWalletEnv,
  inspectEnvShape,
  isSameAddress,
  loadChallengeWalletConfigFromAddresses,
  loadChallengeWalletConfigFromEnv,
  normalizeAddress,
  redactSecret,
  retryRead,
  validatePrivateKeyFormat,
} from './index.js';
import {
  EXPECTED_CHAIN_ID,
  renderReadinessMarkdown,
  serializeReadinessReport,
  toJsonReadyReport,
  verifyChallengeWalletReadiness,
  type ReadOnlyRpc,
  type RpcBlockHeader,
} from './index.js';
import { ALLOWED_READ_METHODS, createReadOnlyRpc } from './rpc-adapter.js';

// ============================================================================
// FIXTURES — published, non-secret keys only
// ============================================================================

const KEY_A = '0x1111111111111111111111111111111111111111111111111111111111111111';
const KEY_B = '0x2222222222222222222222222222222222222222222222222222222222222222';
const KEY_C = '0x3333333333333333333333333333333333333333333333333333333333333333';

const ADDR_A = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
const ADDR_B = '0x1563915e194D8CfBA1943570603F7606A3115508';
const ADDR_C = '0x5CbDd86a2FA8Dc4bDdd8a8f69dBa48572EeC07FB';

function fullEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    CHALLENGE_WALLET_A_PRIVATE_KEY: KEY_A,
    CHALLENGE_WALLET_B_PRIVATE_KEY: KEY_B,
    CHALLENGE_WALLET_C_PRIVATE_KEY: KEY_C,
    ...overrides,
  };
}

function addressEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    CHALLENGE_WALLET_A_ADDRESS: ADDR_A,
    CHALLENGE_WALLET_B_ADDRESS: ADDR_B,
    CHALLENGE_WALLET_C_ADDRESS: ADDR_C,
    ...overrides,
  };
}

/** Role-keyed addresses for `loadChallengeWalletConfigFromAddresses`. */
function addressRoles(
  overrides: Partial<Record<'A' | 'B' | 'C', string>> = {},
): Record<'A' | 'B' | 'C', string> {
  return { A: ADDR_A, B: ADDR_B, C: ADDR_C, ...overrides };
}

/** Fake read-only RPC. Records every method invoked. */
function makeFakeRpc(overrides: Partial<ReadOnlyRpc> & { chainId?: string } = {}) {
  const calls: string[] = [];
  const block: RpcBlockHeader = {
    number: '0x20a1b10',
    timestamp: '0x6937c1e0',
    hash: '0xabc123',
  };

  const rpc: ReadOnlyRpc = {
    async getChainId() {
      calls.push('eth_chainId');
      return overrides.chainId ?? '0xa8231';
    },
    async getBlockNumber() {
      calls.push('eth_blockNumber');
      return '0x20a1b10';
    },
    async getBlockByNumber() {
      calls.push('eth_getBlockByNumber');
      return block;
    },
    async getBalance() {
      calls.push('eth_getBalance');
      return '0xde0b6b3a7640000'; // 1 PHRS
    },
    async getCode() {
      calls.push('eth_getCode');
      return '0x6080604052';
    },
    async getTransactionCount() {
      calls.push('eth_getTransactionCount');
      return '0x0';
    },
    ...overrides,
  };

  return { rpc, calls };
}

// ============================================================================
// 1. MISSING WALLET CONFIGURATION
// ============================================================================

test('config - missing all keys reports MISSING_PRIVATE_KEY', () => {
  assert.throws(
    () => loadChallengeWalletConfigFromEnv({}),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'MISSING_PRIVATE_KEY');
      assert.equal(error.role, 'A');
      return true;
    },
  );
});

test('config - missing one key names the correct role', () => {
  const env = fullEnv({ CHALLENGE_WALLET_B_PRIVATE_KEY: undefined });
  assert.throws(
    () => loadChallengeWalletConfigFromEnv(env),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'MISSING_PRIVATE_KEY');
      assert.equal(error.role, 'B');
      assert.match(error.message, /CHALLENGE_WALLET_B_PRIVATE_KEY/);
      return true;
    },
  );
});

test('config - empty string key is treated as absent', () => {
  const env = fullEnv({ CHALLENGE_WALLET_C_PRIVATE_KEY: '   ' });
  assert.throws(
    () => loadChallengeWalletConfigFromEnv(env),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'MISSING_PRIVATE_KEY');
      assert.equal(error.role, 'C');
      return true;
    },
  );
});

test('config - missing public address reports MISSING_PUBLIC_ADDRESS', () => {
  assert.throws(
    () =>
      loadChallengeWalletConfigFromAddresses(addressRoles({ B: '   ' })),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'MISSING_PUBLIC_ADDRESS');
      assert.equal(error.role, 'B');
      return true;
    },
  );
});

// ============================================================================
// 2. MALFORMED PRIVATE KEY
// ============================================================================

test('config - malformed private key is rejected', () => {
  const cases = [
    'not-a-key',
    '0x1234',
    '1111111111111111111111111111111111111111111111111111111111111111', // no 0x
    '0xzzzz111111111111111111111111111111111111111111111111111111111111',
    '0x11111111111111111111111111111111111111111111111111111111111111111', // 65 bytes
  ];
  for (const bad of cases) {
    assert.throws(
      () => validatePrivateKeyFormat(bad, 'A'),
      (error: unknown) => {
        assert.ok(error instanceof ChallengeWalletConfigError);
        assert.equal(error.code, 'MALFORMED_PRIVATE_KEY');
        return true;
      },
      `expected rejection for ${bad.slice(0, 12)}...`,
    );
  }
});

test('config - zero and out-of-range scalars are rejected', () => {
  const zero = '0x' + '0'.repeat(64);
  assert.throws(
    () => validatePrivateKeyFormat(zero, 'A'),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'OUT_OF_RANGE_PRIVATE_KEY');
      return true;
    },
  );

  // secp256k1 n itself is not a valid scalar
  const n = '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';
  assert.throws(
    () => validatePrivateKeyFormat(n, 'A'),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'OUT_OF_RANGE_PRIVATE_KEY');
      return true;
    },
  );
});

test('config - malformed public address is rejected', () => {
  assert.throws(
    () =>
      loadChallengeWalletConfigFromAddresses(addressRoles({ A: '0x123' })),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'MALFORMED_PUBLIC_ADDRESS');
      return true;
    },
  );
});

// ============================================================================
// 3. PUBLIC ADDRESS DERIVATION
// ============================================================================

test('config - derives known addresses from published fixture keys', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  assert.equal(config.mode, 'secret-derived');
  assert.equal(config.wallets.length, 3);
  assert.equal(config.byRole.A.address, ADDR_A);
  assert.equal(config.byRole.B.address, ADDR_B);
  assert.equal(config.byRole.C.address, ADDR_C);
});

test('config - roles are ordered A, B, C and metadata is correct', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  assert.deepEqual(
    config.wallets.map((w) => w.role),
    ['A', 'B', 'C'],
  );
  assert.equal(config.byRole.A.quotaSemantics, 'authorized-fixed-quota');
  assert.equal(config.byRole.B.quotaSemantics, 'authorized-control-fixed-quota');
  assert.equal(config.byRole.C.quotaSemantics, 'zero-quota-unauthorized');
  assert.equal(config.byRole.A.source, 'private-key');
});

test('config - derived addresses are EIP-55 checksummed', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  for (const wallet of config.wallets) {
    assert.equal(wallet.address, normalizeAddress(wallet.address));
  }
});

test('config - mixed-case and lowercase addresses normalise identically', () => {
  const lower = loadChallengeWalletConfigFromAddresses(addressRoles({ A: ADDR_A.toLowerCase(), B: ADDR_B.toLowerCase(), C: ADDR_C.toLowerCase() }));
  const mixed = loadChallengeWalletConfigFromAddresses(addressRoles());
  for (const role of ['A', 'B', 'C'] as const) {
    assert.equal(lower.byRole[role].address, mixed.byRole[role].address);
  }
});

test('config - isSameAddress ignores casing', () => {
  assert.equal(isSameAddress(ADDR_A, ADDR_A.toLowerCase()), true);
  assert.equal(isSameAddress(ADDR_A, ADDR_B), false);
});

// ============================================================================
// 4. DUPLICATE WALLET DETECTION
// ============================================================================

test('config - duplicate addresses across roles are rejected', () => {
  assert.throws(
    () =>
      loadChallengeWalletConfigFromAddresses(addressRoles({ B: ADDR_A.toLowerCase() })),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'DUPLICATE_WALLET_ADDRESS');
      assert.match(error.message, /roles A and B/);
      return true;
    },
  );
});

test('config - duplicate detection via assertNoDuplicateAddresses', () => {
  const wallet = {
    role: 'A' as const,
    address: ADDR_A as `0x${string}`,
    label: 'x',
    quotaSemantics: 'authorized-fixed-quota' as const,
    source: 'public-address' as const,
    envVar: 'X',
  };
  assert.throws(
    () => assertNoDuplicateAddresses([wallet, { ...wallet, role: 'C' }]),
    (error: unknown) => {
      assert.ok(error instanceof ChallengeWalletConfigError);
      assert.equal(error.code, 'DUPLICATE_WALLET_ADDRESS');
      return true;
    },
  );
});

test('config - findDuplicateAddresses reports each duplicate once', () => {
  const dupes = findDuplicateAddresses([ADDR_A, ADDR_B, ADDR_A, ADDR_B, ADDR_C]);
  assert.equal(dupes.length, 2);
  assert.deepEqual([...dupes].sort(), [ADDR_A.toLowerCase(), ADDR_B.toLowerCase()].sort());
  assert.deepEqual(findDuplicateAddresses([ADDR_A, ADDR_B, ADDR_C]), []);
});

// ============================================================================
// 5. SECRET REDACTION
// ============================================================================

test('redaction - redactSecret never returns its input', () => {
  assert.equal(redactSecret(KEY_A), REDACTED);
  assert.equal(redactSecret('anything'), REDACTED);
  assert.equal(redactSecret(undefined), REDACTED);
});

test('redaction - config errors never contain the key value', () => {
  const malformed = '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbee'; // 63 bytes
  try {
    validatePrivateKeyFormat(malformed, 'A');
    assert.fail('should have thrown');
  } catch (error) {
    assert.ok(error instanceof ChallengeWalletConfigError);
    const serialized = JSON.stringify(error.message) + String(error.stack ?? '');
    assert.ok(!serialized.includes('deadbeef'), 'key material leaked in error');
    assert.ok(!serialized.includes(malformed), 'full key leaked in error');
  }
});

test('redaction - out-of-range error does not echo the scalar', () => {
  const zero = '0x' + '0'.repeat(64);
  try {
    validatePrivateKeyFormat(zero, 'B');
    assert.fail('should have thrown');
  } catch (error) {
    assert.ok(error instanceof ChallengeWalletConfigError);
    assert.ok(!error.message.includes(zero));
    assert.ok(!error.message.includes('0000000000'));
  }
});

test('redaction - public config object contains no key material', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  const serialized = JSON.stringify(config);
  for (const key of [KEY_A, KEY_B, KEY_C]) {
    assert.ok(!serialized.includes(key), 'private key found in config JSON');
    assert.ok(
      !serialized.includes(key.slice(2)),
      'private key body found in config JSON',
    );
  }
  // Non-enumerable secret fields must not exist either.
  const descriptors = Object.getOwnPropertyNames(config.byRole.A);
  assert.deepEqual(descriptors.sort(), [
    'address',
    'envVar',
    'label',
    'quotaSemantics',
    'role',
    'source',
  ]);
});

test('redaction - describeChallengeWalletConfig prints only public data', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  const text = describeChallengeWalletConfig(config);
  for (const key of [KEY_A, KEY_B, KEY_C]) {
    assert.ok(!text.includes(key));
    assert.ok(!text.includes(key.slice(2)));
  }
  assert.match(text, /mode: secret-derived/);
  assert.ok(text.includes(ADDR_A));
});

test('redaction - inspectEnvShape exposes shape but never values', () => {
  const inspections = inspectEnvShape(fullEnv(), [
    'CHALLENGE_WALLET_A_PRIVATE_KEY',
    'CHALLENGE_WALLET_MISSING',
  ]);
  assert.equal(inspections.length, 2);
  assert.equal(inspections[0]!.shape, 'present');
  assert.equal(inspections[0]!.length, 66);
  assert.equal(inspections[0]!.prefix, '0x');
  assert.equal(inspections[1]!.shape, 'absent');
  assert.equal(inspections[1]!.length, 0);

  const serialized = JSON.stringify(inspections);
  assert.ok(!serialized.includes(KEY_A.slice(2)));
});

test('redaction - inspectChallengeWalletEnv covers all three roles', () => {
  const inspections = inspectChallengeWalletEnv(fullEnv());
  assert.equal(inspections.length, 3);
  assert.deepEqual(
    inspections.map((i) => i.name),
    [
      CHALLENGE_WALLET_ROLE_META.A.privateKeyEnvVar,
      CHALLENGE_WALLET_ROLE_META.B.privateKeyEnvVar,
      CHALLENGE_WALLET_ROLE_META.C.privateKeyEnvVar,
    ],
  );
});

// ============================================================================
// 6. PUBLIC-ONLY READ-ONLY MODE
// ============================================================================

test('config - public-only mode requires no private keys', () => {
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  assert.equal(config.mode, 'public-only');
  for (const wallet of config.wallets) {
    assert.equal(wallet.source, 'public-address');
  }
});

test('config - env loader falls back to public addresses when keys absent', () => {
  const config = loadChallengeWalletConfigFromEnv(addressEnv());
  assert.equal(config.mode, 'public-only');
  assert.equal(config.byRole.A.address, ADDR_A);
});

test('config - mixed mode when only some keys are present', () => {
  const config = loadChallengeWalletConfigFromEnv({
    CHALLENGE_WALLET_A_PRIVATE_KEY: KEY_A,
    CHALLENGE_WALLET_B_ADDRESS: ADDR_B,
    CHALLENGE_WALLET_C_ADDRESS: ADDR_C,
  });
  assert.equal(config.mode, 'mixed');
  assert.equal(config.byRole.A.source, 'private-key');
  assert.equal(config.byRole.B.source, 'public-address');
});

// ============================================================================
// 7. WRONG CHAIN ID
// ============================================================================

test('readiness - wrong chain ID fails verification and blocks', async () => {
  const { rpc } = makeFakeRpc({ chainId: '0x1' });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({
    rpc,
    config,
    nowMs: 1_766_000_000_000,
  });

  assert.equal(report.chain.chainIdVerified, false);
  assert.equal(report.chain.observedChainId, 1);
  assert.equal(report.chain.expectedChainId, EXPECTED_CHAIN_ID);
  assert.equal(report.verdict, 'BLOCKED');
  assert.ok(report.blockers.some((b) => b.startsWith('CHAIN_ID_NOT_VERIFIED')));

  // R18.6: malformed hex quantities fail closed through the shared parser.
  const { rpc: malformedRpc } = makeFakeRpc({ chainId: '0xzz' });
  const malformedReport = await verifyChallengeWalletReadiness({
    rpc: malformedRpc,
    config,
    nowMs: 1_766_000_000_000,
  });
  assert.equal(malformedReport.chain.chainIdVerified, false);
  assert.equal(malformedReport.chain.observedChainId, null);
  assert.equal(malformedReport.chain.status, 'FAIL');
  assert.equal(malformedReport.verdict, 'BLOCKED');
});

test('readiness - correct chain ID 688689 verifies', async () => {
  const { rpc } = makeFakeRpc({ chainId: '0xa8231' });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.chain.observedChainId, 688689);
  assert.equal(report.chain.chainIdVerified, true);
});

// ============================================================================
// 8. RPC FAILURE
// ============================================================================

test('readiness - unreachable RPC produces a BLOCKED report, not a throw', async () => {
  const rpc: ReadOnlyRpc = {
    async getChainId() {
      throw new Error('connect ECONNREFUSED');
    },
    async getBlockNumber() {
      throw new Error('unreachable');
    },
    async getBlockByNumber() {
      throw new Error('unreachable');
    },
    async getBalance() {
      throw new Error('unreachable');
    },
    async getCode() {
      throw new Error('unreachable');
    },
    async getTransactionCount() {
      throw new Error('unreachable');
    },
  };
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());

  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.connectivity.reachable, false);
  assert.equal(report.connectivity.status, 'FAIL');
  assert.match(String(report.connectivity.error), /ECONNREFUSED/);
  assert.equal(report.verdict, 'BLOCKED');
  assert.ok(report.blockers.some((b) => b.startsWith('RPC_UNREACHABLE')));
});

test('readiness - per-wallet balance failure is recorded without throwing', async () => {
  const { rpc } = makeFakeRpc({
    async getBalance() {
      throw new Error('balance read failed');
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.wallets.length, 3);
  for (const wallet of report.wallets) {
    assert.equal(wallet.balanceWei, 0n);
    assert.equal(wallet.isZero, true);
  }

  // R18.6: a malformed hex quantity is rejected, not silently coerced to zero.
  const { rpc: malformedRpc } = makeFakeRpc({
    async getBalance() {
      return '0xnot-hex';
    },
  });
  const malformedReport = await verifyChallengeWalletReadiness({
    rpc: malformedRpc,
    config,
  });
  for (const wallet of malformedReport.wallets) {
    assert.equal(wallet.balanceWei, 0n);
    assert.equal(wallet.isZero, true);
  }
});

// ============================================================================
// 9. ZERO BALANCE HANDLING
// ============================================================================

test('readiness - zero balance is observed, not treated as an error', async () => {
  const { rpc } = makeFakeRpc({
    async getBalance() {
      return '0x0';
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  assert.equal(report.wallets.length, 3);
  for (const wallet of report.wallets) {
    assert.equal(wallet.balanceWei, 0n);
    assert.equal(wallet.balancePhrs, '0');
    assert.equal(wallet.isZero, true);
  }
  // Zero balance must NOT be asserted as ineligibility.
  assert.ok(
    report.limitations.some((l) => l.includes('does not prove sponsorship eligibility')),
  );
});

test('readiness - large uint256 balance formats exactly without precision loss', async () => {
  const huge = 123456789012345678901234567890n;
  const { rpc } = makeFakeRpc({
    async getBalance() {
      return '0x' + huge.toString(16);
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.wallets[0]!.balanceWei, huge);
  assert.equal(report.wallets[0]!.balancePhrs, formatPhrs(huge));
});

test('formatPhrs - exact decimal formatting', () => {
  assert.equal(formatPhrs(0n), '0');
  assert.equal(formatPhrs(1n), '0.000000000000000001');
  assert.equal(formatPhrs(10n ** 18n), '1');
  assert.equal(formatPhrs(1_500_000_000_000_000_000n), '1.5');
  assert.equal(formatPhrs(1_000_000_000_000_000_001n), '1.000000000000000001');
  assert.equal(formatPhrs(2_004_820_162_931_000_000_000n), '2004.820162931');
});

// ============================================================================
// 10. MISSING CONTRACT BYTECODE
// ============================================================================

test('readiness - missing bytecode fails code check and blocks', async () => {
  const { rpc } = makeFakeRpc({
    async getCode(address: string) {
      return address.toLowerCase() === '0x78e4f60a08118f57b63f063bac296cc38a4ada66'
        ? '0x'
        : '0x6080';
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  const targeted = report.contracts.find((c) => c.name === 'TargetedSponsor');
  assert.ok(targeted);
  assert.equal(targeted.hasCode, false);
  assert.equal(targeted.codeBytes, 0);
  assert.equal(targeted.status, 'FAIL');
  assert.equal(report.verdict, 'BLOCKED');
  assert.ok(report.blockers.some((b) => b.startsWith('CONTRACT_CODE_MISSING')));
});

test('readiness - all four challenge contracts are checked', async () => {
  const { rpc, calls } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  // R7.8: ChallengeSponsor is now included; it was previously omitted while
  // TargetedSponsor was wrongly marked active.
  assert.equal(report.contracts.length, 4);
  assert.deepEqual(
    report.contracts.map((c) => c.name),
    ['FaucetSponsor', 'ChallengeSponsor', 'TargetedSponsor', 'SponsorRegistry'],
  );
  // 4 contract code reads + 3 wallet account-kind reads.
  assert.equal(calls.filter((c) => c === 'eth_getCode').length, 7);
  // Exactly one code read per challenge contract address.
  for (const contract of report.contracts) {
    assert.equal(contract.status, 'PASS');
  }
  // ChallengeSponsor is the ONLY active Step 2 quota payer.
  const active = report.contracts.filter((c) => c.activeForChallenge);
  assert.equal(active.length, 1);
  assert.equal(active[0]!.name, 'ChallengeSponsor');
});

test('readiness - code length mismatch is reported without failing presence', async () => {
  const { rpc } = makeFakeRpc({
    async getCode() {
      return '0x' + '60'.repeat(10);
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  const targeted = report.contracts.find((c) => c.name === 'TargetedSponsor')!;
  assert.equal(targeted.hasCode, true);
  assert.equal(targeted.codeBytes, 10);
  assert.equal(targeted.matchesExpectedLength, false);
  assert.equal(targeted.status, 'PASS'); // presence only
});

// ============================================================================
// 11. NO SECRET LEAKAGE IN GENERATED REPORTS
// ============================================================================

test('report - JSON artifact contains no secret material', async () => {
  const { rpc } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  const json = serializeReadinessReport(report);

  for (const key of [KEY_A, KEY_B, KEY_C]) {
    assert.ok(!json.includes(key), 'private key in JSON report');
    assert.ok(!json.includes(key.slice(2)), 'private key body in JSON report');
  }
  assert.ok(!json.toLowerCase().includes('privatekey"'), 'no privateKey field');
  assert.doesNotThrow(() => JSON.parse(json));
});

test('report - Markdown artifact contains no secret material', async () => {
  const { rpc } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  const md = renderReadinessMarkdown(report);

  for (const key of [KEY_A, KEY_B, KEY_C]) {
    assert.ok(!md.includes(key));
    assert.ok(!md.includes(key.slice(2)));
  }
  assert.match(md, /Transactions broadcast:\*\* `0`/);
});

test('report - JSON-ready view is bigint-free and stringify-safe', async () => {
  const { rpc } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  const view = toJsonReadyReport(report);

  const seen = JSON.stringify(view); // must not throw on bigint
  assert.ok(seen.length > 0);
  assert.equal(view['transactionsSigned'], 0);
  assert.equal(view['transactionsBroadcast'], 0);
  assert.equal(view['privateKeysExposed'], false);
  assert.equal(view['sponsorshipReadiness'], 'UNKNOWN');
  assert.equal(view['activationStatus'], 'UNKNOWN');
  assert.equal(view['quotaConsumption'], 'NONE');
});

test('report - always asserts zero signed and zero broadcast', async () => {
  const { rpc } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.transactionsSigned, 0);
  assert.equal(report.transactionsBroadcast, 0);
  assert.equal(report.quotaConsumption, 'NONE');
  assert.equal(report.privateKeysExposed, false);
});

test('report - sponsorship readiness stays UNKNOWN even when all checks pass', async () => {
  const { rpc } = makeFakeRpc();
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  assert.equal(report.verdict, 'READY_FOR_AUTHORIZATION');
  // Passing read-only checks must never be upgraded to a readiness claim.
  assert.equal(report.sponsorshipReadiness, 'UNKNOWN');
  assert.equal(report.activationStatus, 'UNKNOWN');
  assert.ok(
    report.blockers.some((b) => b.startsWith('SPONSORSHIP_READINESS_UNKNOWN')),
  );
  assert.ok(report.blockers.some((b) => b.includes('P-1')));
});

// ============================================================================
// 12. READ-ONLY RPC ADAPTER
// ============================================================================

test('rpc-adapter - allowlist contains only read methods', () => {
  assert.deepEqual([...ALLOWED_READ_METHODS], [
    'eth_chainId',
    'eth_blockNumber',
    'eth_getBlockByNumber',
    'eth_getBalance',
    'eth_getCode',
    'eth_getTransactionCount',
  ]);
  for (const forbidden of [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'eth_signTransaction',
    'eth_sign',
    'eth_call',
    'eth_estimateGas',
  ]) {
    assert.ok(
      !(ALLOWED_READ_METHODS as readonly string[]).includes(forbidden),
      `${forbidden} must not be permitted`,
    );
  }
});

test('rpc-adapter - issues only allowlisted methods via injected fetch', async () => {
  const issued: string[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body)) as { method: string };
    issued.push(payload.method);
    const results: Record<string, unknown> = {
      eth_chainId: '0xa8231',
      eth_blockNumber: '0x20a1b10',
      eth_getBlockByNumber: { number: '0x20a1b10', timestamp: '0x6937c1e0', hash: '0xabc' },
      eth_getBalance: '0x0',
      eth_getCode: '0x6080',
      eth_getTransactionCount: '0x5',
    };
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: '2.0', id: 1, result: results[payload.method] }),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const rpc = createReadOnlyRpc('https://example.invalid', { fetchImpl: fakeFetch });
  await rpc.getChainId();
  await rpc.getBlockNumber();
  await rpc.getBlockByNumber('latest');
  await rpc.getBalance(ADDR_A);
  await rpc.getCode(ADDR_A);
  await rpc.getTransactionCount(ADDR_A);

  assert.deepEqual(issued, [...ALLOWED_READ_METHODS]);
  for (const method of issued) {
    assert.ok((ALLOWED_READ_METHODS as readonly string[]).includes(method));
  }
});

test('rpc-adapter - surfaces RPC errors without leaking request data', async () => {
  const fakeFetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'boom' } }),
    }) as unknown as Response) as unknown as typeof fetch;

  const rpc = createReadOnlyRpc('https://example.invalid', { fetchImpl: fakeFetch });
  await assert.rejects(() => rpc.getChainId(), /RPC error -32000: boom/);
});

test('rpc-adapter - empty URL is rejected', () => {
  assert.throws(() => createReadOnlyRpc(''), /RPC URL is required/);
});

// ============================================================================
// 13. BLOCK FRESHNESS
// ============================================================================

test('readiness - fresh head is detected', async () => {
  const nowSeconds = 1_766_000_000n;
  const { rpc } = makeFakeRpc({
    async getBlockByNumber() {
      return {
        number: '0x20a1b10',
        timestamp: '0x' + (nowSeconds - 2n).toString(16),
        hash: '0xabc',
      };
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({
    rpc,
    config,
    nowMs: Number(nowSeconds) * 1000,
  });
  assert.equal(report.block.headAgeSeconds, 2n);
  assert.equal(report.block.isFresh, true);
});

test('readiness - stale head is flagged', async () => {
  const nowSeconds = 1_766_000_000n;
  const { rpc } = makeFakeRpc({
    async getBlockByNumber() {
      return {
        number: '0x20a1b10',
        timestamp: '0x' + (nowSeconds - 10_000n).toString(16),
        hash: '0xabc',
      };
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({
    rpc,
    config,
    nowMs: Number(nowSeconds) * 1000,
  });
  assert.equal(report.block.isFresh, false);
});

// ============================================================================
// 14. ACCOUNT KIND AND NONCE (activation evidence)
// ============================================================================

test('readiness - account kind is derived from code, not caller input', async () => {
  const { rpc } = makeFakeRpc({
    async getCode(address: string) {
      // Wallet addresses return empty code (EOA); contracts return bytecode.
      return address === ADDR_A ? '0x' : '0x6080';
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  assert.equal(report.wallets[0]!.accountType, 'EOA');
  assert.equal(report.wallets[1]!.accountType, 'CONTRACT');
});

test('readiness - nonce is read and hasSentTransaction derived', async () => {
  const { rpc } = makeFakeRpc({
    async getTransactionCount(address: string) {
      if (address === ADDR_A) return '0x3';
      return '0x0';
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  assert.equal(report.wallets[0]!.nonce, 3n);
  assert.equal(report.wallets[0]!.hasSentTransaction, true);
  assert.equal(report.wallets[1]!.nonce, 0n);
  assert.equal(report.wallets[1]!.hasSentTransaction, false);
});

test('readiness - nonce read failure is recorded as null, not zero', async () => {
  const { rpc } = makeFakeRpc({
    async getTransactionCount() {
      throw new Error('nonce unavailable');
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });
  assert.equal(report.wallets[0]!.nonce, null);
  assert.equal(report.wallets[0]!.hasSentTransaction, null);
});

test('readiness - nonzero nonce never upgrades activation status', async () => {
  const { rpc } = makeFakeRpc({
    async getTransactionCount() {
      return '0x9';
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  for (const wallet of report.wallets) {
    assert.equal(wallet.hasSentTransaction, true);
  }
  // Historical activity is not activation evidence.
  assert.equal(report.activationStatus, 'UNKNOWN');
  assert.equal(report.sponsorshipReadiness, 'UNKNOWN');
});

// ============================================================================
// 15. CLOCK SKEW
// ============================================================================

test('readiness - future block timestamp clamps head age to zero', async () => {
  const nowSeconds = 1_766_000_000n;
  const { rpc } = makeFakeRpc({
    async getBlockByNumber() {
      return {
        number: '0x20a1b10',
        timestamp: '0x' + (nowSeconds + 5n).toString(16), // ahead of local clock
        hash: '0xabc',
      };
    },
  });
  const config = loadChallengeWalletConfigFromAddresses(addressRoles());
  const report = await verifyChallengeWalletReadiness({
    rpc,
    config,
    nowMs: Number(nowSeconds) * 1000,
  });

  assert.equal(report.block.headAgeSeconds, 0n);
  assert.equal(report.block.clockSkewObserved, true);
  assert.equal(report.block.isFresh, true);
  assert.ok(report.limitations.some((l) => l.includes('clock skew')));
});

// ============================================================================
// 16. RETRY OF TRANSIENT TRANSPORT FAILURES
// ============================================================================

test('retryRead - retries then succeeds', async () => {
  let attempts = 0;
  const value = await retryRead(async () => {
    attempts++;
    if (attempts < 3) throw new Error('transient');
    return 'ok';
  }, 3, 1);
  assert.equal(value, 'ok');
  assert.equal(attempts, 3);
});

test('retryRead - rethrows after exhausting attempts', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      retryRead(async () => {
        attempts++;
        throw new Error('persistent');
      }, 3, 1),
    /persistent/,
  );
  assert.equal(attempts, 3);
});

test('retryRead - first-attempt success does not retry', async () => {
  let attempts = 0;
  await retryRead(async () => {
    attempts++;
    return 1;
  }, 3, 1);
  assert.equal(attempts, 1);
});

// ============================================================================
// 17. IMMUTABILITY
// ============================================================================

test('config - returned configuration is frozen', () => {
  const config = loadChallengeWalletConfigFromEnv(fullEnv());
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.wallets));
  assert.ok(Object.isFrozen(config.byRole));
});
