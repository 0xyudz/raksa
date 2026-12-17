/**
 * RAKSA R7.8 — Sponsor Architecture Tests
 *
 * Offline, deterministic. No network, no A/B/C wallets, no real key material.
 *
 * The sender signer uses a THROWAWAY, published test key that exists only to
 * exercise signature construction and recovery. It is a well-known Hardhat/Ganache
 * development key, is not funded on any network, and is not any challenge wallet.
 *
 * Wired into the frozen `npm test` script via `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SPONSOR_ROLES,
  SponsorSubstitutionError,
  SponsorRoleUnconfiguredError,
  assertSponsorRole,
  assertSponsorServesStep,
  describeSponsorRoles,
  getSponsorRole,
  identifySponsorRole,
  resolveChallengeSponsor,
  resolveReferenceApp,
  resolveSponsorRole,
} from './sponsor-roles.js';

import {
  CHALLENGE_DECISIONS,
  CHALLENGE_SPONSOR_READ_ABI,
  PAYMENT_CONTEXT_TUPLE,
  WILLPAY_SELECTOR,
  classifyCheckPaymentResult,
  classifyRpcFailure,
  decisionLabel,
  encodeCheckPaymentData,
  encodeGrantedData,
  encodeRemainingBudgetData,
  isSponsorEvidence,
  isTransportFailure,
} from './sponsor-intelligence.js';

import {
  PayerKindMismatchError,
  buildPaymentContext,
  classifyPayerKind,
  signContractPayerTransaction,
} from './contract-payer.js';

import {
  FAUCET_COST_CEILING_WEI,
  FIELD5_OFFICIAL_NAME,
  FIELD5_RAKSA_NAME,
  affordableCallCount,
  computeChallengeReserveWei,
  describeField5Semantics,
  effectivePriorityFeeFromSignedCap,
  evaluateFaucetCostRule,
} from './field5-semantics.js';

import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

/* ────────────────────────────────────────────────────────────────────
 * Fixtures
 * ──────────────────────────────────────────────────────────────────── */

const FAUCET = '0x0873e89858d3b08da1b7bd63a8846a12ffdb1356' as const;
const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
const TARGETED = '0x78e4f60a08118f57b63f063bac296cc38a4ada66' as const;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;

/**
 * Throwaway development key (Hardhat account #0). Public, unfunded on Atlantic,
 * and unrelated to the challenge. Used only to produce real sender signatures so
 * recovery is genuinely exercised.
 */
const TEST_SENDER_KEY =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const RUN_1_DATA = ('0xa444f5e9' + 1n.toString(16).padStart(64, '0')) as `0x${string}`;

/** Empty bytes, typed so it satisfies the `RawBytes` literal union. */
const EMPTY = '0x' as `0x${string}`;

/** The zero address, used to prove the contract-payer path rejects it. */
const ZERO_ADDRESS = ('0x' + '00'.repeat(20)) as `0x${string}`;

async function makeSenderSigner() {
  const { privateKeyToAccount } = await import('viem/accounts');
  const { digestSignerFromAccount } = await import(
    './native-sponsored-transaction/index.js'
  );
  return digestSignerFromAccount(privateKeyToAccount(TEST_SENDER_KEY));
}

/* ====================================================================
 * 1. SPONSOR ROLE SELECTION
 * ==================================================================== */

test('roles - all three sponsors are defined with distinct addresses', () => {
  assert.equal(SPONSOR_ROLES.length, 3);
  const addresses = SPONSOR_ROLES.map((r: { address: string }) => r.address);
  assert.equal(new Set(addresses).size, 3, 'sponsor addresses must be distinct');
});

test('roles - ChallengeSponsor is the ONLY Step 2 quota payer', () => {
  const challenge = getSponsorRole('challenge');
  assert.equal(challenge.address, CHALLENGE);
  assert.equal(challenge.step, 'step-2-quota');
  assert.equal(challenge.enforcesPerSenderQuota, true);
  assert.equal(challenge.sponsorsAnySenderForAllowlistedTarget, false);

  // No other role may claim the quota-exercise role.
  const quotaRoles = SPONSOR_ROLES.filter((r: { enforcesPerSenderQuota: boolean }) => r.enforcesPerSenderQuota);
  assert.equal(quotaRoles.length, 1);
  assert.equal(quotaRoles[0]!.role, 'challenge');
});

test('roles - TargetedSponsor is NOT the Step 2 quota payer', () => {
  const targeted = getSponsorRole('targeted');
  assert.equal(targeted.step, 'step-3-apps');
  assert.equal(targeted.enforcesPerSenderQuota, false);
  // This is exactly why it must never run the quota exercises: it would sponsor
  // Account C (zero quota) as well.
  assert.equal(targeted.sponsorsAnySenderForAllowlistedTarget, true);
});

test('roles - FaucetSponsor is Step 1 only and separate from Step 2', () => {
  const faucet = getSponsorRole('faucet');
  assert.equal(faucet.step, 'step-1-warmup');
  assert.notEqual(faucet.step, getSponsorRole('challenge').step);
  assert.equal(faucet.enforcesPerSenderQuota, false);
});

test('roles - every sponsor is a CONTRACT payer', () => {
  // All three are deployed contracts; none is an EOA. This is why the EOA-only
  // signing path could never serve them.
  for (const role of SPONSOR_ROLES) {
    assert.equal(role.payerKind, 'contract', `${role.displayName} must be a contract payer`);
  }
});

test('roles - no role permits fallback to another sponsor', () => {
  for (const role of SPONSOR_ROLES) {
    assert.equal(role.fallbackAllowed, false);
  }
});

test('roles - identifySponsorRole round-trips every address', () => {
  assert.equal(identifySponsorRole(FAUCET), 'faucet');
  assert.equal(identifySponsorRole(CHALLENGE), 'challenge');
  assert.equal(identifySponsorRole(TARGETED), 'targeted');
  assert.equal(identifySponsorRole(REFERENCE_APP), null, 'ReferenceApp is not a sponsor');
  assert.equal(identifySponsorRole('0x' + '11'.repeat(20)), null);
});

test('roles - identifySponsorRole tolerates mixed case and missing 0x', () => {
  assert.equal(identifySponsorRole(CHALLENGE.toUpperCase().replace('0X', '0x')), 'challenge');
  assert.equal(identifySponsorRole(CHALLENGE.slice(2)), 'challenge');
});

/* ====================================================================
 * 2. ANTI-SUBSTITUTION (no accidental fallback)
 * ==================================================================== */

test('roles - assertSponsorRole rejects TargetedSponsor for the challenge role', () => {
  assert.throws(
    () => assertSponsorRole('challenge', TARGETED),
    SponsorSubstitutionError,
  );
});

test('roles - assertSponsorRole rejects every cross-role substitution', () => {
  const pairs: Array<[Parameters<typeof assertSponsorRole>[0], string]> = [
    ['challenge', FAUCET],
    ['challenge', TARGETED],
    ['faucet', CHALLENGE],
    ['targeted', CHALLENGE],
  ];
  for (const [role, address] of pairs) {
    assert.throws(() => assertSponsorRole(role, address), SponsorSubstitutionError);
  }
});

test('roles - assertSponsorRole accepts the correct address', () => {
  const def = assertSponsorRole('challenge', CHALLENGE);
  assert.equal(def.role, 'challenge');
});

test('roles - substitution error names both expected and actual', () => {
  try {
    assertSponsorRole('challenge', TARGETED);
    assert.fail('should have thrown');
  } catch (error) {
    assert.ok(error instanceof SponsorSubstitutionError);
    const substitution = error as SponsorSubstitutionError;
    assert.equal(substitution.expected, CHALLENGE);
    assert.equal(substitution.actual, TARGETED);
    assert.match(substitution.message, /not interchangeable/);
  }
});

test('roles - assertSponsorServesStep rejects quota step for TargetedSponsor', () => {
  assert.throws(
    () => assertSponsorServesStep('targeted', 'step-2-quota'),
    SponsorSubstitutionError,
  );
  assert.doesNotThrow(() => assertSponsorServesStep('challenge', 'step-2-quota'));
});

/* ====================================================================
 * 3. CHALLENGE CONFIGURATION RESOLUTION
 * ==================================================================== */

test('config - resolveChallengeSponsor returns ChallengeSponsor, not Targeted', () => {
  const resolved = resolveChallengeSponsor();
  assert.equal(resolved.address, CHALLENGE);
  assert.notEqual(resolved.address, TARGETED);
});

test('config - network config carries the challenge address', () => {
  // Config may be checksummed; compare case-insensitively.
  assert.equal(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge.toLowerCase(), CHALLENGE);
  assert.equal(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.targeted.toLowerCase(), TARGETED);
  assert.equal(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.faucet.toLowerCase(), FAUCET);
});

test('config - referenceApp resolves to the ChallengeSponsor allowedTarget', () => {
  assert.equal(resolveReferenceApp(), REFERENCE_APP);
});

test('config - resolveSponsorRole works for all three roles', () => {
  assert.equal(resolveSponsorRole('faucet').address, FAUCET);
  assert.equal(resolveSponsorRole('challenge').address, CHALLENGE);
  assert.equal(resolveSponsorRole('targeted').address, TARGETED);
});

test('config - unknown role raises SponsorRoleUnconfiguredError', () => {
  assert.throws(
    () => getSponsorRole('bogus' as never),
    SponsorRoleUnconfiguredError,
  );
});

test('config - describeSponsorRoles is secret-free and complete', () => {
  const described = describeSponsorRoles();
  assert.equal(described.length, 3);
  const serialized = JSON.stringify(described);
  assert.ok(!/private|key|secret/i.test(serialized), 'role description must not leak key material');
  for (const entry of described) {
    assert.ok(entry.address.startsWith('0x'));
    assert.equal(entry.address.length, 42);
  }
});

/* ====================================================================
 * 4. CONTRACT-PAYER CLASSIFICATION
 * ==================================================================== */

test('contract-payer - classifyPayerKind detects contract from non-empty code', () => {
  assert.equal(classifyPayerKind('0x6080'), 'contract');
  assert.equal(classifyPayerKind('0x' + '60'.repeat(268)), 'contract');
});

test('contract-payer - classifyPayerKind detects EOA from empty code', () => {
  assert.equal(classifyPayerKind('0x'), 'eoa');
  assert.equal(classifyPayerKind('0x0'), 'eoa', 'single nibble 0x0 is still no code');
});

test('contract-payer - classifyPayerKind refuses to guess from malformed code', () => {
  assert.throws(() => classifyPayerKind('not-hex'), /0x-prefixed hex/);
  assert.throws(() => classifyPayerKind('0xabc'), /odd hex length/);
  assert.throws(() => classifyPayerKind(undefined as never), /0x-prefixed hex/);
});

test('contract-payer - signing refuses an EOA-classified payer', async () => {
  const senderSigner = await makeSenderSigner();
  await assert.rejects(
    () =>
      signContractPayerTransaction({
        transaction: {
          chainId: 688689n,
          nonce: 1n,
          maxPriorityFeePerGas: 0n,
          maxFeePerGas: 10_000_000_000n,
          gasLimit: 150_000n,
          to: REFERENCE_APP,
          value: 0n,
          data: RUN_1_DATA,
          accessList: [],
          payer: CHALLENGE,
          payerData: EMPTY,
        },
        senderSigner,
        payerKind: 'eoa',
      }),
    PayerKindMismatchError,
  );
});

test('contract-payer - signing rejects the zero payer address', async () => {
  const senderSigner = await makeSenderSigner();
  await assert.rejects(
    () =>
      signContractPayerTransaction({
        transaction: {
          chainId: 688689n,
          nonce: 1n,
          maxPriorityFeePerGas: 0n,
          maxFeePerGas: 10_000_000_000n,
          gasLimit: 150_000n,
          to: REFERENCE_APP,
          value: 0n,
          data: RUN_1_DATA,
          accessList: [],
          payer: ZERO_ADDRESS,
          payerData: EMPTY,
        },
        senderSigner,
        payerKind: 'contract',
      }),
    /zero address/,
  );
});

/* ====================================================================
 * 5. CONTRACT-PAYER SIGNING (real signature, empty payerData)
 * ==================================================================== */

test('contract-payer - signs with EMPTY payerData and verifies sender', async () => {
  const senderSigner = await makeSenderSigner();

  const result = await signContractPayerTransaction({
    transaction: {
      chainId: 688689n,
      nonce: 1n,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: RUN_1_DATA,
      accessList: [],
      payer: CHALLENGE,
      payerData: EMPTY,
    },
    senderSigner,
    payerKind: 'contract',
  });

  assert.equal(result.verified, true);
  assert.equal(result.payerData, '0x', 'contract payer carries no EOA signature');
  assert.equal(result.payer, CHALLENGE);
  assert.equal(result.sender, senderSigner.address.toLowerCase());
  assert.ok(result.serialized.startsWith('0x53'), 'envelope must carry type 0x53');
  assert.ok(result.byteLength > 0);
});

test('contract-payer - serialized envelope is deterministic', async () => {
  const senderSigner = await makeSenderSigner();
  const params = {
    transaction: {
      chainId: 688689n,
      nonce: 7n,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: RUN_1_DATA,
      accessList: [],
      payer: CHALLENGE,
      payerData: EMPTY,
    },
    senderSigner,
    payerKind: 'contract' as const,
  };

  const a = await signContractPayerTransaction(params);
  const b = await signContractPayerTransaction(params);
  assert.equal(a.serialized, b.serialized);
});

/* ====================================================================
 * 6. PAYMENTCONTEXT CONSTRUCTION + FIELD 5 MAPPING
 * ==================================================================== */

test('payment-context - field 5 receives the signed priority-fee cap', async () => {
  const senderSigner = await makeSenderSigner();
  const result = await signContractPayerTransaction({
    transaction: {
      chainId: 688689n,
      nonce: 1n,
      maxPriorityFeePerGas: 1234n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: RUN_1_DATA,
      accessList: [],
      payer: CHALLENGE,
      payerData: EMPTY,
    },
    senderSigner,
    payerKind: 'contract',
  });

  const ctx = buildPaymentContext(result.transaction, result.sender);
  assert.equal(ctx.effectivePriorityFeePerGas, 1234n);
  assert.equal(ctx.maxFeePerGas, 10_000_000_000n);
  assert.equal(ctx.chainId, 688689n);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0]!.to, REFERENCE_APP);
});

test('payment-context - sender comes from recovery, not a payload field', async () => {
  const senderSigner = await makeSenderSigner();
  const result = await signContractPayerTransaction({
    transaction: {
      chainId: 688689n,
      nonce: 1n,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: RUN_1_DATA,
      accessList: [],
      payer: CHALLENGE,
      payerData: EMPTY,
    },
    senderSigner,
    payerKind: 'contract',
  });

  const ctx = buildPaymentContext(result.transaction, result.sender);
  assert.equal(ctx.sender, result.sender);
});

test('payment-context - contract creation is rejected (no single call target)', async () => {
  const senderSigner = await makeSenderSigner();
  const result = await signContractPayerTransaction({
    transaction: {
      chainId: 688689n,
      nonce: 1n,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: null,
      value: 0n,
      data: '0x',
      accessList: [],
      payer: CHALLENGE,
      payerData: EMPTY,
    },
    senderSigner,
    payerKind: 'contract',
  });

  assert.throws(() => buildPaymentContext(result.transaction, result.sender), /single call target/);
});

/* ====================================================================
 * 7. FIELD 5 SEMANTICS
 * ==================================================================== */

test('field5 - the two names refer to the same wire position', () => {
  assert.equal(FIELD5_RAKSA_NAME, 'maxPriorityFeePerGas');
  assert.equal(FIELD5_OFFICIAL_NAME, 'effectivePriorityFeePerGas');

  const described = describeField5Semantics();
  assert.equal(described.wirePosition, 5);
  assert.equal(described.abiType, 'uint256');
  assert.equal(described.encodingAffected, false);
});

test('field5 - signed cap passes through to effective priority fee', () => {
  assert.equal(effectivePriorityFeeFromSignedCap(0n), 0n);
  assert.equal(effectivePriorityFeeFromSignedCap(1234n), 1234n);
  assert.throws(() => effectivePriorityFeeFromSignedCap(-1n), RangeError);
});

test('field5 - official PaymentContext tuple uses the official name', () => {
  assert.match(PAYMENT_CONTEXT_TUPLE, /effectivePriorityFeePerGas/);
  assert.doesNotMatch(PAYMENT_CONTEXT_TUPLE, /maxPriorityFeePerGas/);
});

test('field5 - willPay selector is unchanged at 0x1e0cf379', () => {
  assert.equal(WILLPAY_SELECTOR, '0x1e0cf379');
});

/* ====================================================================
 * 8. FAUCET vs CHALLENGE QUOTA RULES ARE DIFFERENT
 * ==================================================================== */

test('faucet-rule - product rule uses min(priority, maxFee)', () => {
  const result = evaluateFaucetCostRule({
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    effectivePriorityFeePerGas: 0n,
  });
  assert.equal(result.costWei, 0n);
  assert.equal(result.withinCeiling, true);
});

test('faucet-rule - ceiling is 0.01 PROS', () => {
  assert.equal(FAUCET_COST_CEILING_WEI, 10_000_000_000_000_000n);
});

test('challenge-reserve - reserves gasLimit * maxFeePerGas, ignoring priority fee', () => {
  // The R7.8 audit boundary: 150000 * 10 gwei = 0.0015 PROS per call.
  const reserve = computeChallengeReserveWei({
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
  });
  assert.equal(reserve, 1_500_000_000_000_000n);
});

test('challenge-reserve - the two sponsors disagree, so they must not be conflated', () => {
  const params = {
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    effectivePriorityFeePerGas: 5_000_000_000n,
  };
  const faucet = evaluateFaucetCostRule(params);
  const challenge = computeChallengeReserveWei({
    gasLimit: params.gasLimit,
    maxFeePerGas: params.maxFeePerGas,
  });

  assert.equal(faucet.costWei, 750_000_000_000_000n); // 150000 * 5 gwei
  assert.equal(challenge, 1_500_000_000_000_000n); // 150000 * 10 gwei
  assert.notEqual(faucet.costWei, challenge);
});

test('challenge-reserve - affordable call counts match the observed quotas', () => {
  const perCall = computeChallengeReserveWei({
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
  });

  // Account A: 0.02 PROS -> 13 calls; Account B: 0.01 PROS -> 6 calls.
  assert.equal(
    affordableCallCount({ budgetWei: 20_000_000_000_000_000n, reservePerCallWei: perCall }),
    13n,
  );
  assert.equal(
    affordableCallCount({ budgetWei: 10_000_000_000_000_000n, reservePerCallWei: perCall }),
    6n,
  );
  // Account C: zero budget -> zero calls, and no division by zero.
  assert.equal(
    affordableCallCount({ budgetWei: 0n, reservePerCallWei: perCall }),
    0n,
  );
  assert.equal(affordableCallCount({ budgetWei: 1n, reservePerCallWei: 0n }), 0n);
});

/* ====================================================================
 * 9. DECISION VOCABULARY + OUTCOME CLASSIFICATION
 * ==================================================================== */

test('decisions - enum matches ChallengeSponsor declaration order', () => {
  assert.equal(CHALLENGE_DECISIONS[0], 'Approved');
  assert.equal(CHALLENGE_DECISIONS[9], 'InsufficientBudget');
  assert.equal(decisionLabel(0), 'Approved');
  assert.equal(decisionLabel(9), 'InsufficientBudget');
  assert.equal(decisionLabel(99), null);
  assert.equal(decisionLabel(-1), null);
  assert.equal(decisionLabel(1.5), null);
});

test('classification - decision 0 is APPROVED with evidence', () => {
  // (uint8 decision, uint256 reserve, uint256 remaining)
  const result =
    '0x' +
    '00'.padStart(64, '0') +
    (1_500_000_000_000_000n).toString(16).padStart(64, '0') +
    (20_000_000_000_000_000n).toString(16).padStart(64, '0');

  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 34280608n,
    result: result as `0x${string}`,
  });

  assert.equal(outcome.outcome, 'APPROVED');
  assert.equal(isSponsorEvidence(outcome), true);
  assert.equal(isTransportFailure(outcome), false);
  if (isSponsorEvidence(outcome)) {
    assert.equal(outcome.decisionIndex, 0);
    assert.equal(outcome.reserveWei, 1_500_000_000_000_000n);
    // R7.9: the third wire slot is the budget BEFORE the reserve, not after.
    assert.equal(outcome.availableWei, 20_000_000_000_000_000n);
    assert.equal(
      outcome.remainingWeiAfterReserveWei,
      18_500_000_000_000_000n,
      'post-reserve figure is derived, not taken from the wire slot',
    );
    assert.equal(outcome.blockNumber, 34280608n);
  }
});

test('classification - decision 9 is SPONSOR_DECLINED (Account C case)', () => {
  const result =
    '0x' +
    '09'.padStart(64, '0') +
    (1_500_000_000_000_000n).toString(16).padStart(64, '0') +
    '0'.padStart(64, '0');

  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 34280608n,
    result: result as `0x${string}`,
  });

  assert.equal(outcome.outcome, 'SPONSOR_DECLINED');
  assert.equal(isSponsorEvidence(outcome), true);
  if (isSponsorEvidence(outcome)) {
    assert.equal(outcome.reason, 'InsufficientBudget');
    assert.equal(outcome.availableWei, 0n);
    // A decline reserves nothing, so nothing is deducted.
    assert.equal(outcome.remainingWeiAfterReserveWei, 0n);
  }
});

test('classification - unknown decision index is evidence but NOT a decline', () => {
  const result =
    '0x' +
    '42'.padStart(64, '0') +
    '0'.padStart(64, '0') +
    '0'.padStart(64, '0');

  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 1n,
    result: result as `0x${string}`,
  });

  assert.equal(isSponsorEvidence(outcome), true);
  if (isSponsorEvidence(outcome)) {
    assert.equal(outcome.decision, 'UNKNOWN_DECISION');
    assert.equal(outcome.reason, null);
  }
});

test('classification - malformed return data is INCONCLUSIVE, not a decline', () => {
  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 1n,
    result: '0xdeadbeef' as `0x${string}`,
  });
  assert.equal(outcome.outcome, 'INCONCLUSIVE');
  assert.equal(isSponsorEvidence(outcome), false);
});

test('classification - non-hex result is INCONCLUSIVE', () => {
  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 1n,
    result: 'nonsense' as `0x${string}`,
  });
  assert.equal(outcome.outcome, 'INCONCLUSIVE');
  assert.equal(isSponsorEvidence(outcome), false);
});

/* ====================================================================
 * 10. RPC FAILURE vs SPONSOR DECLINE (the critical distinction)
 * ==================================================================== */

test('classification - RPC error is NOT a sponsor decline', () => {
  const outcome = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: { code: -32603, message: 'internal error' },
  });

  assert.equal(outcome.outcome, 'RPC_ERROR');
  assert.equal(isSponsorEvidence(outcome), false);
  assert.equal(isTransportFailure(outcome), true);
  assert.notEqual(outcome.outcome, 'SPONSOR_DECLINED');
});

test('classification - timeout is separated from other RPC errors', () => {
  const outcome = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: new Error('request timed out after 30000ms'),
  });
  assert.equal(outcome.outcome, 'TIMEOUT');
  assert.equal(isSponsorEvidence(outcome), false);
  assert.equal(isTransportFailure(outcome), true);
});

test('classification - rate limiting is its own outcome, never a decision', () => {
  const outcome = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: { code: 429, message: 'rate limit exceeded, too many requests' },
  });
  // R7.9: RATE_LIMITED is distinct from RPC_ERROR so a caller can back off.
  assert.equal(outcome.outcome, 'RATE_LIMITED');
  assert.equal(isSponsorEvidence(outcome), false);
  assert.equal(isTransportFailure(outcome), true);
});

test('classification - a revert is INCONCLUSIVE, never a sponsor decline', () => {
  // ChallengeSponsor's views contain no revert; a revert therefore means
  // something outside its policy logic failed. It must not be read as a "no".
  const outcome = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: { code: -32000, message: 'execution reverted', data: '0x08c379a0' + '00'.repeat(32) },
  });
  assert.equal(outcome.outcome, 'INCONCLUSIVE');
  assert.equal(isSponsorEvidence(outcome), false);
  assert.match(
    (outcome as { message: string }).message,
    /revert/i,
    'raw revert diagnostics must be preserved',
  );
});

test('classification - transport failure carries the sponsor and no code for timeouts', () => {
  const timeout = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: new Error('ETIMEDOUT'),
  });
  assert.equal(timeout.sponsor, CHALLENGE);
  assert.equal('code' in timeout, false, 'timeout outcome has no code field');

  const rpc = classifyRpcFailure({
    sponsor: CHALLENGE,
    error: { code: -32601, message: 'method not found' },
  });
  assert.equal('code' in rpc, true);
  if ('code' in rpc) assert.equal(rpc.code, -32601);
});

/* ====================================================================
 * 11. REQUEST ENCODING (read-only eth_call payloads)
 * ==================================================================== */

test('encoding - checkPayment data is 580 bytes, matching the official kit', () => {
  const data = encodeCheckPaymentData({
    chainId: 688689n,
    sender: '0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4',
    nonce: 1n,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    effectivePriorityFeePerGas: 0n,
    to: REFERENCE_APP,
    value: 0n,
    data: RUN_1_DATA,
  });

  // 4-byte selector + 576 bytes of ABI arguments.
  assert.equal((data.length - 2) / 2, 580);
  assert.ok(data.startsWith('0x'));
});

test('encoding - budget and granted helpers target the right selectors', () => {
  const account = '0xee860b6c3bc592459f3566dfbcc376cc057330bc';
  const budget = encodeRemainingBudgetData(account);
  const granted = encodeGrantedData(account);

  assert.notEqual(budget, granted);
  // 4-byte selector + one 32-byte word.
  assert.equal((budget.length - 2) / 2, 36);
  assert.equal((granted.length - 2) / 2, 36);
});

test('abi - read ABI exposes exactly the verified view functions', () => {
  const names = CHALLENGE_SPONSOR_READ_ABI.map((entry: { name: string }) => entry.name).sort();
  assert.deepEqual(names, [
    'allowedSelector',
    'allowedTarget',
    'checkPayment',
    'granted',
    'maxGasLimitPerTx',
    'paused',
    'remainingBudgetWei',
    'vaultStatus',
  ]);
  for (const entry of CHALLENGE_SPONSOR_READ_ABI as ReadonlyArray<{ name: string; stateMutability: string }>) {
    assert.equal(entry.stateMutability, 'view', `${entry.name} must be a view function`);
  }
});
