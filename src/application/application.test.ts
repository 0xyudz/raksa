/**
 * RAKSA Application Layer — Unit Tests
 * 
 * Tests for middleware, sponsor service, and result processor
 * Using correct Phase 2A types
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SponsoredTransactionMiddleware,
  isSubmissionSuccess,
  isSubmissionRejected,
} from './middleware.js';
import {
  SponsorService,
  createSponsorId,
  createDemoSponsorService,
} from './sponsor-service.js';
import {
  TransactionResultProcessor,
  createResultProcessor,
  wasTransactionSuccessful,
} from './result-processor.js';
import type { SponsoredTransaction, PolicySet } from '../types.js';

// Test fixtures with CORRECT types
const TEST_CHAIN_ID = 688689;
const TEST_RPC_URL = 'https://atlantic.dplams-internal.com';

const createTestTransaction = (): SponsoredTransaction => ({
  type: 0x53,
  chainId: TEST_CHAIN_ID,
  nonce: 0,
  gasPrice: 1_000_000_000n,
  gasLimit: 100_000n,
  to: '0x' + '1'.repeat(40) as `0x${string}`,
  value: 0n,
  data: '0x' as `0x${string}`,
  payer: '0x' + '2'.repeat(40) as `0x${string}`,
  v: 27,
  r: '0x' + '3'.repeat(64) as `0x${string}`,
  s: '0x' + '4'.repeat(64) as `0x${string}`,
});

// ============================================================================
// MIDDLEWARE TESTS
// ============================================================================

test('SponsoredTransactionMiddleware - rejects transaction with wrong chain ID', async () => {
  const middleware = new SponsoredTransactionMiddleware({
    pharosRpcUrl: TEST_RPC_URL,
    chainId: TEST_CHAIN_ID,
  });

  const tx = createTestTransaction();
  tx.chainId = 1;

  const result = await middleware.submitSponsoredTransaction({
    transaction: tx,
  });

  assert.ok(isSubmissionRejected(result));
  assert.match(result.reason, /Chain mismatch/);
});

test('SponsoredTransactionMiddleware - accepts transaction with matching chain ID', async () => {
  const middleware = new SponsoredTransactionMiddleware({
    pharosRpcUrl: TEST_RPC_URL,
    chainId: TEST_CHAIN_ID,
  });

  const tx = createTestTransaction();

  /*
   * R11 intentional breaking change (P0-3).
   *
   * This test previously called `submitSponsoredTransaction({ transaction })`
   * with no policy and asserted the result was not `rejected_local`. That
   * asserted the old fail-open behaviour: omitting the policy silently skipped
   * enforcement and proceeded to submission.
   *
   * Under R11, a missing `policyMode` defaults to `'enforced'`, and enforced
   * mode without a policy is rejected locally. The test's actual intent is to
   * verify that a matching chain ID is not rejected *for chain mismatch*, so it
   * now explicitly opts out of policy enforcement with `policyMode: 'none'`.
   */
  const result = await middleware.submitSponsoredTransaction({
    transaction: tx,
    policyMode: 'none',
  });

  /*
   * R12.3i (W1-2): with submission disabled, the meaningful assertion is that a
   * matching chain ID passes the chain gate. It must not be a `rejected_local`
   * chain-mismatch rejection; it must reach the explicit disabled state.
   */
  assert.notEqual(result.status, 'rejected_local');
  assert.equal(result.status, 'submission_disabled');
  assert.equal(result.policyMode, 'none');
});

test('isSubmissionSuccess - identifies success results', () => {
  const result = {
    status: 'success' as const,
    transactionHash: '0x' + '1'.repeat(64),
    submitted: Date.now(),
    sponsorAddress: null,
    policyUsed: null,
    // R11: `policyMode` is now a required member of every SubmissionResult, so
    // that the effective enforcement mode is always auditable from the result.
    policyMode: 'enforced' as const,
  };

  assert.ok(isSubmissionSuccess(result));
});

test('isSubmissionRejected - identifies rejection results', () => {
  const result = {
    status: 'rejected_local' as const,
    reason: 'Policy rejected',
    details: null,
    policyRejection: true,
    submitted: Date.now(),
    policyMode: 'enforced' as const,
  };

  assert.ok(isSubmissionRejected(result));
});

// ============================================================================
// SPONSOR SERVICE TESTS
// ============================================================================

test('SponsorService - onboards sponsor', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  assert.ok(sponsorId);
  assert.ok(service.hasSponsor(sponsorId));
});

test('SponsorService - prevents duplicate onboarding', () => {
  const service = new SponsorService();
  const address = '0x' + '1'.repeat(40);

  service.onboardSponsor({
    address,
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  assert.throws(
    () => service.onboardSponsor({
      address,
      name: 'Duplicate',
      initialQuota: 50n * 10n ** 18n,
    }),
    /Sponsor already onboarded/
  );
});

test('SponsorService - creates policy for sponsor', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const { policyId } = createDemoSponsorService();
  const policy: PolicySet = {
    id: policyId,
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  const policies = service.getPolicies(sponsorId);
  assert.equal(policies.length, 1);
  assert.equal(policies[0].id, policyId);
});

test('SponsorService - tracks quota estimate', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const quota = service.getQuotaEstimate(sponsorId);

  assert.equal(quota.initialQuota, 100n * 10n ** 18n);
  assert.equal(quota.currentQuota, 100n * 10n ** 18n);
  assert.equal(quota.estimatedCost, 0n);
});

test('SponsorService - reserves quota for transaction', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const cost = 10n * 10n ** 18n;
  service.reserveQuotaForTransaction(sponsorId, cost);

  const quota = service.getQuotaEstimate(sponsorId);
  assert.equal(quota.currentQuota, 90n * 10n ** 18n);
  assert.equal(quota.estimatedCost, 10n * 10n ** 18n);
});

test('SponsorService - lists all sponsors', () => {
  const service = new SponsorService();

  const id1 = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Sponsor 1',
    initialQuota: 100n * 10n ** 18n,
  });

  const id2 = service.onboardSponsor({
    address: '0x' + '2'.repeat(40),
    name: 'Sponsor 2',
    initialQuota: 50n * 10n ** 18n,
  });

  const sponsors = service.listSponsors();

  assert.equal(sponsors.length, 2);
  assert.ok(sponsors.some(s => s.sponsorId === id1));
  assert.ok(sponsors.some(s => s.sponsorId === id2));
});

// ============================================================================
// RESULT PROCESSOR TESTS
// ============================================================================

test('TransactionResultProcessor - processes successful transaction', () => {
  const processor = createResultProcessor();
  const tx = createTestTransaction();
  
  const receipt = {
    transactionHash: '0x' + '1'.repeat(64) as `0x${string}`,
    blockNumber: 100n,
    blockHash: '0x' + '2'.repeat(64) as `0x${string}`,
    gasUsed: 21_000n,
    cumulativeGasUsed: 100_000n,
    logs: [],
    status: 1 as const,
    from: tx.payer,
    to: tx.to,
    value: tx.value,
    gasPrice: tx.gasPrice,
    gasLimit: tx.gasLimit,
    payer: tx.payer,
    actualFee: 21_000_000_000_000n,
    timestamp: 1_000_000n,
  };

  const metadata = processor.processResult(tx, receipt);

  assert.ok(metadata);
  assert.equal(metadata.transactionHash, receipt.transactionHash);
  assert.equal(metadata.gasUsed, 21_000n);
  assert.equal(metadata.success, true);
});

test('TransactionResultProcessor - handles null receipt', () => {
  const processor = createResultProcessor();
  const tx = createTestTransaction();

  const metadata = processor.processResult(tx, null);

  assert.equal(metadata, null);
});

test('wasTransactionSuccessful - identifies successful transaction', () => {
  const metadata = {
    transactionHash: '0x' + '1'.repeat(64),
    sponsorAddress: '0x' + '2'.repeat(40),
    senderAddress: '0x' + '3'.repeat(40),
    success: true,
    gasUsed: 21_000n,
    gasPrice: 1_000_000_000n,
    actualFeeWei: 42_000_000_000n,
    timestamp: Date.now(),
  };

  assert.ok(wasTransactionSuccessful(metadata));
});

test('createDemoSponsorService - creates demo setup', () => {
  const { service, sponsorId, policyId } = createDemoSponsorService();

  assert.ok(sponsorId);
  assert.ok(policyId);

  const status = service.getStatus(sponsorId);
  assert.equal(status.name, 'TargetedSponsor Demo');
  assert.equal(status.activePolicyCount, 1);
});

test('createResultProcessor - creates processor with Intelligence', () => {
  const processor = createResultProcessor();
  const intelligence = processor.getIntelligence();
  
  assert.ok(intelligence);
});
