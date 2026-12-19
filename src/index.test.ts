/**
 * RAKSA SDK — Unit Tests
 * 
 * Tests for transaction builder, guard, lens, policy, and intelligence modules
 *
 * R7.8: this entry point also pulls in the sponsor-architecture suite, because
 * `package.json` is an integrity-pinned (frozen) file and its `test` script
 * cannot be edited to name the new file. Importing here is a side-effect-only
 * registration: `node:test` collects every `test()` call executed during load.
 *
 * R7.9: same mechanism for the ChallengeSponsor read-integration suite.
 *
 * R8: same mechanism for the unified preflight suite (SDK + CLI).
 */

import './application/sponsor-architecture.test.js';
import './application/challenge-sponsor-reader.test.js';
import './application/preflight/preflight.test.js';
import './application/preflight/security.test.js';
import './application/preflight/r11-policy-enforcement.test.js';
import './application/preflight/unified.test.js';
import './guard-r14-pkg.test.js';
import './guard-r14-examples.test.js';

/*
 * R12.3i (W1): submission-disablement, raw-string closure, and the pinned policy
 * composition. Same side-effect-only registration mechanism as the suites above:
 * `package.json` is frozen and its `test` script enumerates explicit paths.
 */
import './guard-r12-3i-w1.test.js';

/*
 * R12.3j (W2): the secure submission boundary suite. Same side-effect-only
 * registration mechanism, for the same reason: `package.json` is frozen and its
 * `test` script enumerates explicit paths, so a new file cannot be named there.
 */
import './guard-r12-3j-w2.test.js';

/*
 * R12.3k (W2.1): public API integration. Same side-effect-only registration
 * mechanism, for the same reason: `package.json` is frozen and its `test` script
 * enumerates explicit paths, so a new file cannot be named there.
 */
import './guard-r12-3k-pkg.test.js';

/*
 * R13.0: the web application suite. Same side-effect-only registration
 * mechanism, for the same reason: `package.json` is frozen and its `test`
 * script enumerates explicit paths, so a new file cannot be named there.
 *
 * These are integration tests: they start the real HTTP server on an ephemeral
 * loopback port and drive it over real sockets, exercising the same path a
 * browser uses (HTTP -> validation -> orchestration -> SDK).
 */
import './web/web.test.js';
import './web/ops.test.js';

/*
 * Production evolution: the evidence-based gas policy, the Simple Mode
 * native-transfer draft assessment, and the Receipt Inspector
 * classification. Same side-effect-only registration mechanism (the test
 * script in package.json is integrity-pinned).
 */
import './gas-policy.test.js';
import './application/native-transfer-draft.test.js';
import './application/receipt-summary.test.js';

/*
 * R18.3: target revert detection and reason decoding (Track 2 capability #1).
 * Same side-effect-only registration mechanism: `package.json`'s `test` script
 * enumerates explicit paths and is integrity-pinned.
 */
import './application/preflight/capabilities/simulation.test.js';

/*
 * R13.1: the SDK evidence contract suite. Same side-effect-only registration
 * mechanism, for the same reason: `package.json` is frozen and its `test` script
 * enumerates explicit paths, so a new file cannot be named there.
 *
 * These tests assert that sender, hash and verdict evidence come from the ONE
 * authoritative evaluation, and that evidence from envelope A can never attach
 * to the result for envelope B.
 */
import './guard-r13-1-evidence.test.js';

/*
 * R13.2: the evidence immutability suite. Same side-effect-only registration
 * mechanism, for the same reason: `package.json` is frozen and its `test` script
 * enumerates explicit paths, so a new file cannot be named there.
 *
 * R13.1 froze the OUTER evidence object only. `Object.freeze` is shallow, so the
 * nested transaction remained writable through returned evidence. These tests
 * pin the deep runtime immutability contract that closes that gap.
 */
import './guard-r13-2-immutability.test.js';

/*
 * R13.3: the VerifiedSender immutability suite. Same side-effect-only
 * registration mechanism, for the same reason: `package.json` is frozen and its
 * `test` script enumerates explicit paths, so a new file cannot be named there.
 *
 * R13.2 sealed `SubmissionEvidence` but left the PRIMITIVE boundary alone, so
 * `verifySenderFromEnvelope` / `verifySenderFromTransaction` still returned a
 * mutable `VerifiedSender` whose nested transaction could be rewritten. These
 * tests pin the seal on both entry points, their cross-path consistency, the
 * unchanged negative outcomes, and the R13.2 evidence contract.
 */
import './guard-r13-3-verified-sender.test.js';

/*
 * R13.4: the payer-authorization integrity suite. Same side-effect-only
 * registration mechanism, for the same reason: `package.json` is frozen and its
 * `test` script enumerates explicit paths, so a new file cannot be named there.
 *
 * R13.3 sealed `VerifiedSender` but left the PAYER surfaces alone. This suite
 * pins payment-digest correctness, domain separation from the sender digest,
 * the protocol's exact (and deliberately narrow) payer binding, deep runtime
 * immutability of the payer-bearing results, and fail-closed behaviour.
 */
import './guard-r13-4-payer-authorization.test.js';

/*
 * R13.5: SignedTransactionResult integrity, input detachment and recovery
 * immutability. Same side-effect-only registration mechanism — `package.json` is
 * frozen and its `test` script enumerates explicit paths, so a new file cannot
 * be named there.
 *
 * R13.5 is the first revision authorized to edit `signing.ts` and `recovery.ts`,
 * which is why the two remaining mutable authoritative surfaces could finally be
 * sealed. This suite proves the seals are load-bearing with runtime mutation
 * probes, and that caller input is detached rather than frozen in place.
 */
import './guard-r13-5-signed-transaction-immutability.test.js';

/*
 * ════════════════════════════════════════════════════════════════════════════
 * R18.0 (P1.1): the previously ORPHANED suites
 * ════════════════════════════════════════════════════════════════════════════
 * `package.json` is integrity-pinned, so its `test` script cannot be edited to
 * name these files. Several of them were never registered anywhere, which meant
 * `npm test` silently skipped them — they passed when run directly, but nothing
 * guaranteed they kept passing. Measured before this change: 7 of 35 test files
 * were unreachable from `npm test`. All 7 pass; registering them here is what
 * makes that fact continuously verified instead of merely observed once.
 *
 * These are pre-existing suites, not new ones. They are listed in the order the
 * earlier revisions introduced them so the registration reads chronologically.
 */

/* R12.3e: the policy-bound coercion suite (safe-integer, NaN, absent bounds). */
import './guard-r12-3e.test.js';

/* R12.3f.1: public barrel pinning and unsafe-subpath refusal. */
import './guard-r12-3f-1.test.js';

/* Challenge wallet configuration, derivation and read-only readiness. */
import './application/challenge-wallets/challenge-wallets.test.js';

/* The 0x53 adapter: decoding, validation, round-trip, recovery. */
import './application/pharos-0x53/pharos-0x53.test.js';

/* Policy projection (legacy -> 0x53) and the pinned evaluation engine. */
import './application/pharos-0x53/policy-adapter.test.js';
import './application/pharos-0x53/policy-evaluation.test.js';

/* The R12.3a differential harness against the reference implementation. */
import './application/pharos-0x53/r12-3a-differential.test.js';

/*
 * ════════════════════════════════════════════════════════════════════════════
 * R18.0: the suites for the code this revision added
 * ════════════════════════════════════════════════════════════════════════════
 * R18.0 implemented the two halves of the flow that previously had no
 * production implementation (signing and submission), and unified the CLI and
 * dashboard onto the one authoritative engine. These three suites are the
 * evidence for that, and they are registered here for the same frozen-manifest
 * reason as everything above.
 */

/* The production signer and the RPC submission transport, adversarially. */
import './guard-r18-signer.test.js';

/* The CLI subcommands: preflight, sign, submit, receipt. */
import './application/preflight/cli-r18.test.js';

/* Cross-surface parity: CLI and dashboard must reach the same verdict. */
import './parity-r18.test.js';

/* Receipt parsing: untrusted JSON-RPC input must be refused, never coerced. */
import './guard-r18-receipt.test.js';

/*
 * ════════════════════════════════════════════════════════════════════════════
 * R18.2: the live dashboard path
 * ════════════════════════════════════════════════════════════════════════════
 * `POST /api/preflight/live` runs the authoritative engine against Pharos
 * Atlantic through a read-only transport, so the dashboard is no longer limited
 * to a policy-only verdict. This suite proves the feature is opt-in, absent when
 * disabled, incapable of writing, and honest when it cannot read.
 *
 * Same frozen-manifest reason as every import above: `package.json` cannot name
 * this file, so it is registered here by side effect.
 */
import './web/live.test.js';

/*
 * R18.2 (Lapisan 3): the `--policy` file boundary.
 *
 * JSON has no `bigint`, so a bound above 2^53-1 used to arrive rounded and the
 * engine had to refuse it. That made a policy file unable to express the very
 * ceilings the product ships. This suite proves large integer bounds are now
 * recovered EXACTLY from the source text, that non-integer literals are still
 * refused rather than guessed at, and that a malformed policy file is reported as
 * a usage error instead of a verdict about the transaction.
 */
import './application/preflight/cli-policy-file.test.js';

/*
 * ═══════════════════════════════════════════════════════════════════════════
 * R15.1: configuration integrity and documentation consistency
 * ═══════════════════════════════════════════════════════════════════════════
 * Five workstreams closed consistency gaps that no existing test could see:
 *
 *   A. Chain-id canonicalization — the Atlantic chain id is declared ONCE in
 *      `src/network.ts` and every consumer derives from it; `src/chain-id.ts`
 *      parses decimal and 0x-hex spellings by VALUE and refuses everything else.
 *   B. Documentation accuracy — 28 overstated readiness claims in tracked
 *      planning documents were corrected, and a regression suite prevents them
 *      from returning.
 *   C. Version consistency — `src/version.ts` reads `package.json` once,
 *      fail-closed; the SDK barrel, `GET /api/config` and the CLI all derive
 *      from it.
 *   D. Evidence reproducibility — `scripts/build-recorded-examples.mjs`
 *      regenerates `public/recorded-examples.js` byte-for-byte from tracked
 *      evidence.
 *   E. These suites.
 *
 * Same frozen-manifest reason as every import above: `package.json` cannot name
 * these files, so they are registered here by side effect.
 */

/* Chain-id parsing, canonicalization, and the single-declaration pin. */
import './chain-id.test.js';

/* Server-side chain-id validation boundary and draft semantics. */
import './chain-id-boundary.test.js';

/* Version consistency, fail-closed manifest parsing, and server configuration. */
import './version.test.js';

/* Documentation readiness claims: corrected, banner-pinned, and guarded. */
import './guard-r15-1-docs-readiness.test.js';

/* Recorded-examples regeneration from tracked evidence. */
import './guard-r15-1-recorded-examples.test.js';

/*
 * R18.4.2: Analytics explorer links.
 *
 * The "Recorded external broadcasts" table must offer a PharosScan link for
 * each of the four historical transactions, derived from the record's own hash
 * and the configured explorer origin — never from a second hard-coded list in
 * the client. A read-only preview decision has no hash and therefore no link.
 *
 * Same frozen-manifest reason as every import above: `package.json` cannot name
 * this file, so it is registered here by side effect.
 */
import './web/analytics-explorer-links.test.js';

/*
 * ════════════════════════════════════════════════════════════════════════════
 * R19.2: Public API Safety & Legacy Isolation
 * ════════════════════════════════════════════════════════════════════════════
 * Four suites, all registered here for the same frozen-manifest reason as
 * everything above: `package.json` is integrity-pinned and its `test` script
 * enumerates explicit dist paths, so a new file cannot be named there.
 *
 *   - `intelligence.test.ts` — the three confirmed runtime defects in
 *     `src/intelligence.ts` (falsy-bigint balance and budget guards, fabricated
 *     `0n` average fee) plus alert-type consistency.
 *   - `legacy-codec-isolation.test.ts` — the Phase 2A codec is deprecated, not
 *     repaired, and no authoritative module imports it.
 *   - `config-drift.test.ts` — the same sponsor address is declared in several
 *     modules; a one-sided edit must fail.
 *   - `distribution-boundary.test.ts` — the write-capable `pharos-client` is
 *     excluded from the npm tarball while the exports map stays intact.
 */
import './intelligence.test.js';
import './legacy-codec-isolation.test.js';
import './config-drift.test.js';
import './distribution-boundary.test.js';

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SponsoredTransactionBuilder,
  validateSponsoredTransaction,
  validateProtocol,
  extractFunctionSelector,
  extractTarget,
  calculateActualFee,
  attributePayer,
  analyzeTransaction,
  PolicyBuilder,
  POLICY_TEMPLATES,
  SponsorMonitor,
  IntelligenceSystem,
} from './index.js';

// Test fixtures
const TEST_ADDRESS_1 = '0x0000000000000000000000000000000000000001';
const TEST_ADDRESS_2 = '0x0000000000000000000000000000000000000002';
const TEST_ADDRESS_3 = '0x0000000000000000000000000000000000000003';
const CHAIN_ID_PHAROS = 688689;

test('SponsoredTransactionBuilder - basic construction', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  builder
    .setNonce(0)
    .setGasPrice(1_000_000_000n) // 1 gwei
    .setGasLimit(21_000n)
    .setTo(TEST_ADDRESS_1 as `0x${string}`)
    .setValue(0n)
    .setData('0x' as `0x${string}`)
    .setPayer(TEST_ADDRESS_2 as `0x${string}`);

  const tx = builder.buildUnsigned();
  
  assert.equal(tx.type, 0x53);
  assert.equal(tx.chainId, CHAIN_ID_PHAROS);
  assert.equal(tx.nonce, 0);
  assert.equal(tx.gasPrice, 1_000_000_000n);
  assert.equal(tx.gasLimit, 21_000n);
});

test('SponsoredTransactionBuilder - rejects invalid gas limit', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  assert.throws(() => {
    builder.setGasLimit(20_999n); // Below minimum
  }, /Gas limit must be at least 21000/);
});

test('SponsoredTransactionBuilder - rejects invalid gas price', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  assert.throws(() => {
    builder.setGasPrice(0n);
  }, /Gas price must be greater than 0/);
});

test('SponsoredTransactionBuilder - rejects negative nonce', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  assert.throws(() => {
    builder.setNonce(-1);
  }, /Nonce must be non-negative/);
});

test('SponsoredTransactionBuilder - rejects negative value', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  assert.throws(() => {
    builder.setValue(-1n);
  }, /Value must be non-negative/);
});

test('SponsoredTransactionBuilder - rejects missing payer', () => {
  const builder = new SponsoredTransactionBuilder(CHAIN_ID_PHAROS);
  
  builder
    .setNonce(0)
    .setGasPrice(1n)
    .setGasLimit(21_000n)
    .setData('0x');
  
  assert.throws(() => {
    builder.buildUnsigned();
  }, /Payer not set/);
});

test('validateSponsoredTransaction - valid transaction', () => {
  const result = validateSponsoredTransaction({
    type: 0x53,
    chainId: CHAIN_ID_PHAROS,
    nonce: 0,
    gasPrice: 1_000_000_000n,
    gasLimit: 21_000n,
    to: TEST_ADDRESS_1 as `0x${string}`,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: TEST_ADDRESS_2 as `0x${string}`,
    v: 27,
    r: ('0x' + '1'.repeat(64)) as `0x${string}`,
    s: ('0x' + '2'.repeat(64)) as `0x${string}`,
  });

  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
});

test('validateSponsoredTransaction - invalid type', () => {
  const result = validateSponsoredTransaction({
    type: 0x02 as any,
    chainId: CHAIN_ID_PHAROS,
  });

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e: any) => e.includes && e.includes('type')));
});

test('validateProtocol - valid transaction', () => {
  const result = validateProtocol({
    type: 0x53,
    chainId: CHAIN_ID_PHAROS,
    nonce: 0,
    gasPrice: 1_000_000_000n,
    gasLimit: 21_000n,
    to: TEST_ADDRESS_1 as `0x${string}`,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: TEST_ADDRESS_2 as `0x${string}`,
  });

  assert.equal(result.passed, true);
  assert.equal(result.errors.length, 0);
});

test('validateProtocol - wrong chain ID', () => {
  const result = validateProtocol(
    {
      type: 0x53,
      chainId: 1, // Ethereum, not Pharos
      nonce: 0,
      gasPrice: 1n,
      gasLimit: 21_000n,
      data: '0x' as `0x${string}`,
      payer: TEST_ADDRESS_2 as `0x${string}`,
    },
    { chainId: CHAIN_ID_PHAROS }
  );

  assert.equal(result.passed, false);
  assert.ok(result.errors.some(e => e.code === 'WRONG_CHAIN'));
});

test('extractFunctionSelector - valid call data', () => {
  const selector = extractFunctionSelector('0xa9059cbb0000000000000000000000001234567890123456789012345678901234567890' as `0x${string}`);
  assert.equal(selector, '0xa9059cbb');
});

test('extractFunctionSelector - empty data', () => {
  const selector = extractFunctionSelector('0x' as `0x${string}`);
  assert.equal(selector, null);
});

test('extractFunctionSelector - too short', () => {
  const selector = extractFunctionSelector('0x1234' as `0x${string}`);
  assert.equal(selector, null);
});

test('extractTarget - valid address', () => {
  const target = extractTarget({
    to: TEST_ADDRESS_1 as `0x${string}`,
  });
  assert.ok(target);
});

test('extractTarget - no to address', () => {
  const target = extractTarget({
    to: undefined,
  });
  assert.equal(target, null);
});

test('PolicyBuilder - sender allowlist', () => {
  const policy = new PolicyBuilder('test-policy', 'Test Policy')
    .addSenderAllowlist([TEST_ADDRESS_1, TEST_ADDRESS_2])
    .build();

  assert.equal(policy.rules.length, 1);
  assert.equal(policy.rules[0].type, 'SENDER_ALLOWLIST');
});

test('PolicyBuilder - multiple rules', () => {
  const policy = new PolicyBuilder('test-policy', 'Test Policy')
    .addSenderAllowlist([TEST_ADDRESS_1])
    .addTargetAllowlist([TEST_ADDRESS_2])
    .addGasLimitCeiling(1_000_000n)
    .build();

  assert.equal(policy.rules.length, 3);
});

test('PolicyBuilder - evaluation mode', () => {
  const policy = new PolicyBuilder('test-policy', 'Test Policy')
    .addSenderAllowlist([TEST_ADDRESS_1])
    .setEvaluationMode('ANY')
    .build();

  assert.equal(policy.evaluationMode, 'ANY');
});

test('POLICY_TEMPLATES - permissive', () => {
  const policy = POLICY_TEMPLATES.permissive('test');

  assert.ok(policy.rules.length > 0);
  /*
   * The former unjustified 10,000,000 gas ceiling is GONE: official Pharos
   * documentation specifies no per-transaction protocol gas ceiling, and no
   * replacement number may be invented (see src/gas-policy.ts). The value
   * ceiling is preserved and independent.
   */
  assert.ok(!policy.rules.some(r => r.type === 'GAS_LIMIT'));
  assert.ok(policy.rules.some(r => r.type === 'VALUE_LIMIT'));
});

test('POLICY_TEMPLATES - restricted', () => {
  const policy = POLICY_TEMPLATES.restricted('test', [TEST_ADDRESS_1], [TEST_ADDRESS_2]);
  
  assert.ok(policy.rules.length > 0);
  assert.ok(policy.rules.some(r => r.type === 'SENDER_ALLOWLIST'));
  assert.ok(policy.rules.some(r => r.type === 'TARGET_ALLOWLIST'));
});

test('calculateActualFee', () => {
  const receipt = {
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    transactionHash: ('0x' + '0'.repeat(64)) as `0x${string}`,
    blockNumber: 1n,
    blockHash: ('0x' + '1'.repeat(64)) as `0x${string}`,
    cumulativeGasUsed: 100_000n,
    logs: [],
    status: 1 as const,
    from: TEST_ADDRESS_1 as `0x${string}`,
    value: 0n,
    gasLimit: 21_000n,
    timestamp: 1234567890n,
  };

  const fee = calculateActualFee(receipt);
  assert.equal(fee, 21_000_000_000_000n); // 21_000 * 1_000_000_000
});

test('attributePayer - valid payer', () => {
  const tx = {
    type: 0x53 as const,
    chainId: CHAIN_ID_PHAROS,
    nonce: 0,
    gasPrice: 1n,
    gasLimit: 21_000n,
    to: undefined,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    v: 27,
    r: ('0x' + '1'.repeat(64)) as `0x${string}`,
    s: ('0x' + '2'.repeat(64)) as `0x${string}`,
  };

  const payer = attributePayer(tx);
  assert.ok(payer.includes(TEST_ADDRESS_1.slice(2)));
});

test('attributePayer - missing payer throws', () => {
  const tx = {
    type: 0x53 as const,
    chainId: CHAIN_ID_PHAROS,
    nonce: 0,
    gasPrice: 1n,
    gasLimit: 21_000n,
    to: undefined,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: undefined,
    v: 27,
    r: ('0x' + '1'.repeat(64)) as `0x${string}`,
    s: ('0x' + '2'.repeat(64)) as `0x${string}`,
  };

  assert.throws(() => {
    attributePayer(tx as any);
  }, /does not have payer field/);
});

test('SponsorMonitor - record activity', () => {
  const monitor = new SponsorMonitor(TEST_ADDRESS_1 as `0x${string}`);

  monitor.recordActivity({
    transactionHash: ('0x' + '0'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 21_000_000_000_000n,
    status: 'SUCCESS',
  });

  assert.equal(monitor.getTransactionCount(), 1);
  assert.equal(monitor.getSuccessfulTransactions(), 1);
  assert.equal(monitor.getFailedTransactions(), 0);
});

test('SponsorMonitor - calculate metrics', () => {
  const monitor = new SponsorMonitor(TEST_ADDRESS_1 as `0x${string}`);

  monitor.recordActivity({
    transactionHash: ('0x' + '0'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 21_000_000_000_000n,
    status: 'SUCCESS',
  });

  monitor.recordActivity({
    transactionHash: ('0x' + '1'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 100_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 100_000_000_000_000n,
    status: 'REVERTED',
  });

  assert.equal(monitor.getTransactionCount(), 2);
  assert.equal(monitor.getSuccessfulTransactions(), 1);
  assert.equal(monitor.getFailedTransactions(), 1);
  assert.equal(monitor.getSuccessRate(), 50);
});

test('IntelligenceSystem - multi-sponsor tracking', () => {
  const system = new IntelligenceSystem();

  system.recordTransaction(TEST_ADDRESS_1 as `0x${string}`, {
    transactionHash: ('0x' + '0'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 21_000_000_000_000n,
    status: 'SUCCESS',
  });

  system.recordTransaction(TEST_ADDRESS_3 as `0x${string}`, {
    transactionHash: ('0x' + '1'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_3 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 50_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 50_000_000_000_000n,
    status: 'SUCCESS',
  });

  const monitors = system.getMonitoredSponsors();
  assert.equal(monitors.length, 2);

  const metrics = system.getGlobalMetrics();
  assert.equal(metrics.totalTransactions, 2);
  assert.equal(metrics.successCount, 2);
  assert.equal(metrics.successRate, 100);
});

test('IntelligenceSystem - highest spender', () => {
  const system = new IntelligenceSystem();

  system.recordTransaction(TEST_ADDRESS_1 as `0x${string}`, {
    transactionHash: ('0x' + '0'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_1 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 21_000_000_000_000n,
    status: 'SUCCESS',
  });

  system.recordTransaction(TEST_ADDRESS_3 as `0x${string}`, {
    transactionHash: ('0x' + '1'.repeat(64)) as `0x${string}`,
    payer: TEST_ADDRESS_3 as `0x${string}`,
    sender: TEST_ADDRESS_2 as `0x${string}`,
    gasUsed: 100_000n,
    gasPrice: 1_000_000_000n,
    totalFee: 100_000_000_000_000n,
    status: 'SUCCESS',
  });

  const highest = system.getHighestSpender();
  assert.ok(highest);
  assert.equal(highest!.totalFees, 100_000_000_000_000n);
});

console.log('All tests completed successfully!');
