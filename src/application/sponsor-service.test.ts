/**
 * RAKSA Sponsor Service — Unit Tests
 * 
 * Complete coverage of sponsor lifecycle, policy management, and quota tracking.
 * Tests use correct Phase 2A types and actual implementation APIs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SponsorService,
  createSponsorId,
  createDemoSponsorService,
  type SponsorId,
} from './sponsor-service.js';
import type { PolicySet, SponsoredTransaction } from '../types.js';
import { PolicyBuilder } from '../policy.js';

// ============================================================================
// UTILITY FUNCTION TESTS
// ============================================================================

test('createSponsorId - accepts valid address', () => {
  const sponsorId = createSponsorId('0x1234567890123456789012345678901234567890');
  assert.ok(sponsorId);
  assert.equal(typeof sponsorId, 'string');
  assert.equal(sponsorId, '0x1234567890123456789012345678901234567890');
});

test('createSponsorId - rejects invalid address', () => {
  assert.throws(
    () => createSponsorId('invalid'),
    /Invalid sponsor address/
  );

  assert.throws(
    () => createSponsorId('0x123'),
    /Invalid sponsor address/
  );

  assert.throws(
    () => createSponsorId('0x12345678901234567890123456789012345678901'),
    /Invalid sponsor address/
  );
});

// ============================================================================
// SPONSOR LIFECYCLE TESTS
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

test('SponsorService - gets sponsor by address', () => {
  const service = new SponsorService();
  const address = '0x' + '1'.repeat(40);

  const sponsorId = service.onboardSponsor({
    address,
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const status = service.getSponsorByAddress(address);

  assert.ok(status);
  assert.equal(status.sponsorId, sponsorId);
  assert.equal(status.name, 'Test Sponsor');
});

test('SponsorService - returns null for missing sponsor by address', () => {
  const service = new SponsorService();

  const status = service.getSponsorByAddress('0x' + '9'.repeat(40));

  assert.equal(status, null);
});

// ============================================================================
// SPONSOR STATUS TESTS
// ============================================================================

test('SponsorService - gets sponsor status', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const status = service.getStatus(sponsorId);

  assert.ok(status);
  assert.equal(status.sponsorId, sponsorId);
  assert.equal(status.name, 'Test Sponsor');
  assert.equal(status.activePolicyCount, 0);
  assert.equal(status.status, 'active');
  assert.ok(Array.isArray(status.policies));
});

// ============================================================================
// POLICY MANAGEMENT TESTS
// ============================================================================

test('SponsorService - creates policy for sponsor', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const policy: PolicySet = {
    id: 'test-policy-1',
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  const policies = service.getPolicies(sponsorId);
  assert.equal(policies.length, 1);
  assert.equal(policies[0].id, 'test-policy-1');
});

test('SponsorService - prevents duplicate policy ID', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const policy: PolicySet = {
    id: 'test-policy-1',
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  assert.throws(
    () => service.createPolicy(sponsorId, policy),
    /Policy already exists/
  );
});

test('SponsorService - retrieves specific policy', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const policy: PolicySet = {
    id: 'test-policy-1',
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  const retrieved = service.getPolicy(sponsorId, 'test-policy-1');

  assert.ok(retrieved);
  assert.equal(retrieved.id, 'test-policy-1');
  assert.equal(retrieved.name, 'Test Policy');
});

test('SponsorService - returns null for missing policy', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const retrieved = service.getPolicy(sponsorId, 'nonexistent');

  assert.equal(retrieved, null);
});

test('SponsorService - updates policy', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const policy: PolicySet = {
    id: 'test-policy-1',
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  const updated: PolicySet = {
    id: 'test-policy-1',
    name: 'Updated Policy',
    rules: [],
    evaluationMode: 'ANY',
  };

  service.updatePolicy(sponsorId, updated);

  const retrieved = service.getPolicy(sponsorId, 'test-policy-1');
  assert.equal(retrieved?.name, 'Updated Policy');
  assert.equal(retrieved?.evaluationMode, 'ANY');
});

test('SponsorService - deletes policy', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const policy: PolicySet = {
    id: 'test-policy-1',
    name: 'Test Policy',
    rules: [],
    evaluationMode: 'ALL',
  };

  service.createPolicy(sponsorId, policy);

  service.deletePolicy(sponsorId, 'test-policy-1');

  const policies = service.getPolicies(sponsorId);
  assert.equal(policies.length, 0);
});

test('SponsorService - evaluates transaction against policies', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  // Create a permissive policy
  const policy = new PolicyBuilder('test-policy', 'Test Policy').build();
  service.createPolicy(sponsorId, policy);

  const tx: SponsoredTransaction = {
    type: 0x53,
    chainId: 688689,
    nonce: 0,
    gasPrice: 1_000_000_000n,
    gasLimit: 100_000n,
    to: '0x' + '2'.repeat(40) as `0x${string}`,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: '0x' + '1'.repeat(40) as `0x${string}`,
    v: 27,
    r: '0x' + '3'.repeat(64) as `0x${string}`,
    s: '0x' + '4'.repeat(64) as `0x${string}`,
  };

  const matched = service.evaluateTransaction(sponsorId, tx);

  assert.ok(matched);
  assert.equal(matched.id, 'test-policy');
});

test('SponsorService - returns null when no policy matches', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const tx: SponsoredTransaction = {
    type: 0x53,
    chainId: 688689,
    nonce: 0,
    gasPrice: 1_000_000_000n,
    gasLimit: 100_000n,
    to: '0x' + '2'.repeat(40) as `0x${string}`,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: '0x' + '1'.repeat(40) as `0x${string}`,
    v: 27,
    r: '0x' + '3'.repeat(64) as `0x${string}`,
    s: '0x' + '4'.repeat(64) as `0x${string}`,
  };

  const matched = service.evaluateTransaction(sponsorId, tx);

  assert.equal(matched, null);
});

// ============================================================================
// QUOTA MANAGEMENT TESTS
// ============================================================================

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

test('SponsorService - rejects quota reservation if insufficient', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  const cost = 150n * 10n ** 18n; // More than available

  assert.throws(
    () => service.reserveQuotaForTransaction(sponsorId, cost),
    /Insufficient quota estimate/
  );
});

test('SponsorService - confirms quota consumption', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  // Reserve quota
  const estimatedCost = 10n * 10n ** 18n;
  service.reserveQuotaForTransaction(sponsorId, estimatedCost);

  // Confirm consumption (actual cost slightly less than estimate)
  const actualCost = 8n * 10n ** 18n;
  service.confirmQuotaConsumption(sponsorId, estimatedCost, actualCost);

  const quota = service.getQuotaEstimate(sponsorId);
  
  // Should refund difference: 100 - 8 = 92
  assert.equal(quota.currentQuota, 92n * 10n ** 18n);
  assert.equal(quota.estimatedCost, 0n);
});

test('SponsorService - releases quota reservation', () => {
  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'Test Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  // Reserve quota
  const reserved = 10n * 10n ** 18n;
  service.reserveQuotaForTransaction(sponsorId, reserved);

  // Release reservation
  service.releaseQuotaReservation(sponsorId, reserved);

  const quota = service.getQuotaEstimate(sponsorId);
  
  // Should restore: 100 (back to full)
  assert.equal(quota.currentQuota, 100n * 10n ** 18n);
  assert.equal(quota.estimatedCost, 0n);
});

// ============================================================================
// DEMO SETUP TESTS
// ============================================================================

test('createDemoSponsorService - creates demo setup', () => {
  const { service, sponsorId, policyId } = createDemoSponsorService();

  assert.ok(sponsorId);
  assert.ok(policyId);

  const status = service.getStatus(sponsorId);
  assert.equal(status.name, 'TargetedSponsor Demo');
  assert.equal(status.activePolicyCount, 1);
});
