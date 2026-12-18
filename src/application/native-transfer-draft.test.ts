/**
 * RAKSA — Simple Mode native-transfer draft tests.
 *
 * The load-bearing property: a draft can NEVER be APPROVED. The result type
 * has no such value; these tests pin that structural fact plus the check
 * semantics (FAIL / UNAVAILABLE / DELEGATED never upgraded to PASS).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assessNativeTransferDraft,
  formatWeiAsPhars,
  parsePharsToWei,
  type DraftChainFacts,
} from './native-transfer-draft.js';

const FROM = '0x1111111111111111111111111111111111111111';
const TO = '0x2222222222222222222222222222222222222222';

function liveFacts(overrides: Partial<DraftChainFacts> = {}): DraftChainFacts {
  return {
    liveAvailable: true,
    observedChainId: '688689',
    balanceWei: 5n * 10n ** 18n,
    balanceFailure: null,
    estimateGas: 21_000n,
    estimateFailure: null,
    blockTag: '0x2000000',
    ...overrides,
  };
}

function offlineFacts(): DraftChainFacts {
  return {
    liveAvailable: false,
    observedChainId: null,
    balanceWei: null,
    balanceFailure: null,
    estimateGas: null,
    estimateFailure: null,
    blockTag: null,
  };
}

function checkNamed(result: ReturnType<typeof assessNativeTransferDraft>, name: string) {
  const found = result.checks.find((c) => c.name === name);
  assert.ok(found, `check ${name} must exist`);
  return found;
}

/* ── Amount parsing ──────────────────────────────────────────────────── */

test('DT-1 amounts parse with exact integer arithmetic (no float error)', () => {
  assert.deepEqual(parsePharsToWei('1'), { ok: true, wei: 1_000_000_000_000_000_000n });
  assert.deepEqual(parsePharsToWei('0.29'), { ok: true, wei: 290_000_000_000_000_000n });
  assert.deepEqual(parsePharsToWei('0.000000000000000001'), { ok: true, wei: 1n });
  assert.deepEqual(parsePharsToWei(' 2.5 '), { ok: true, wei: 2_500_000_000_000_000_000n });
  assert.deepEqual(parsePharsToWei('007.500'), { ok: true, wei: 7_500_000_000_000_000_000n });
});

test('DT-2 invalid amounts are refused with distinct codes', () => {
  assert.equal(parsePharsToWei('').ok, false);
  assert.equal(parsePharsToWei('-1').ok, false);
  assert.equal(parsePharsToWei('+1').ok, false);
  assert.equal(parsePharsToWei('1e-3').ok, false);
  assert.equal(parsePharsToWei('1,000').ok, false);
  assert.equal(parsePharsToWei('0x10').ok, false);
  assert.equal(parsePharsToWei('.5').ok, false);
  assert.equal(parsePharsToWei('1.').ok, false);
  const precision = parsePharsToWei('0.0000000000000000001'); // 19 dp = sub-wei
  assert.equal(precision.ok, false);
  if (!precision.ok) assert.equal(precision.code, 'AMOUNT_INVALID_PRECISION');
});

test('DT-3 wei formatting is exact and round-trips', () => {
  assert.equal(formatWeiAsPhars(0n), '0');
  assert.equal(formatWeiAsPhars(1n), '0.000000000000000001');
  assert.equal(formatWeiAsPhars(1_500_000_000_000_000_000n), '1.5');
  assert.equal(formatWeiAsPhars(100n * 10n ** 18n), '100');
  const parsed = parsePharsToWei('12.3400');
  assert.ok(parsed.ok);
  assert.equal(formatWeiAsPhars(parsed.wei), '12.34');
});

/* ── Assessment semantics ────────────────────────────────────────────── */

test('DT-4 a fully decidable draft is READY for the wallet flow — never APPROVED', () => {
  const result = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1.5', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(result.classification, 'DRAFT_READY_FOR_WALLET_FLOW');
  assert.equal(result.approved, false);
  assert.equal(result.signedEnvelopeVerified, false);
  assert.notEqual(result.classification as string, 'APPROVED');
  assert.equal(result.draft.valueWei, '1500000000000000000');
  assert.equal(result.draft.estimatedGas, '21000');
  /* Suggested limit = estimate with the documented 20% margin. */
  assert.equal(result.draft.suggestedGasLimit, '25200');

  /* Delegated checks exist and are never PASS. */
  for (const name of ['sponsor-eligibility', 'signed-envelope-verification', 'execution-simulation']) {
    assert.equal(checkNamed(result, name).status, 'DELEGATED', name);
  }
  assert.match(result.interpretation, /NOT sponsorship approval/);
});

test('DT-5 invalid recipient / zero amount / bad precision are FAIL, never ready', () => {
  const badRecipient = assessNativeTransferDraft(
    { from: FROM, to: '0x1234', amountPhars: '1', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(badRecipient.classification, 'DRAFT_NOT_READY');
  assert.equal(checkNamed(badRecipient, 'recipient-address').status, 'FAIL');

  const zeroRecipient = assessNativeTransferDraft(
    { from: FROM, to: '0x0000000000000000000000000000000000000000', amountPhars: '1', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(checkNamed(zeroRecipient, 'recipient-address').status, 'FAIL');

  const zeroAmount = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '0', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(zeroAmount.classification, 'DRAFT_NOT_READY');
  assert.equal(checkNamed(zeroAmount, 'amount').status, 'FAIL');

  const negative = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '-2', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(checkNamed(negative, 'amount').status, 'FAIL');

  const precision = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '0.0000000000000000001', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(checkNamed(precision, 'amount').status, 'FAIL');
});

test('DT-6 insufficient balance and wrong network are FAIL', () => {
  const poor = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '10', chainId: '688689' },
    liveFacts({ balanceWei: 1n * 10n ** 18n }),
  );
  assert.equal(poor.classification, 'DRAFT_NOT_READY');
  assert.equal(checkNamed(poor, 'balance').status, 'FAIL');

  const wrongNet = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1', chainId: '1' },
    liveFacts(),
  );
  assert.equal(wrongNet.classification, 'DRAFT_NOT_READY');
  assert.equal(checkNamed(wrongNet, 'network').status, 'FAIL');

  const nodeMismatch = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1', chainId: '688689' },
    liveFacts({ observedChainId: '1337' }),
  );
  assert.equal(checkNamed(nodeMismatch, 'network').status, 'FAIL');
});

test('DT-7 the 100 PHRS value ceiling is enforced independently of gas', () => {
  const over = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '100.000000000000000001', chainId: '688689' },
    liveFacts({ balanceWei: 1_000n * 10n ** 18n }),
  );
  assert.equal(over.classification, 'DRAFT_NOT_READY');
  assert.equal(checkNamed(over, 'value-ceiling').status, 'FAIL');

  const atCeiling = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '100', chainId: '688689' },
    liveFacts({ balanceWei: 1_000n * 10n ** 18n }),
  );
  assert.equal(checkNamed(atCeiling, 'value-ceiling').status, 'PASS');
});

test('DT-8 unavailable live reads make the draft UNVERIFIABLE, never ready', () => {
  const offline = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1', chainId: '688689' },
    offlineFacts(),
  );
  assert.equal(offline.classification, 'DRAFT_UNVERIFIABLE');
  assert.equal(checkNamed(offline, 'balance').status, 'UNAVAILABLE');
  assert.equal(checkNamed(offline, 'gas-estimate').status, 'UNAVAILABLE');
  /* Offline suggestion still derives from the intrinsic cost + margin. */
  assert.equal(offline.draft.suggestedGasLimit, '25200');
  assert.equal(offline.draft.estimatedGas, null);

  const estimateFailed = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1', chainId: '688689' },
    liveFacts({ estimateGas: null, estimateFailure: 'rpc error' }),
  );
  assert.equal(estimateFailed.classification, 'DRAFT_UNVERIFIABLE');
  assert.equal(checkNamed(estimateFailed, 'gas-estimate').status, 'UNAVAILABLE');
});

test('DT-9 a successful estimate alone never upgrades the classification', () => {
  /* Balance unreadable, estimate fine: still UNVERIFIABLE. */
  const result = assessNativeTransferDraft(
    { from: FROM, to: TO, amountPhars: '1', chainId: '688689' },
    liveFacts({ balanceWei: null, balanceFailure: 'timeout' }),
  );
  assert.equal(result.classification, 'DRAFT_UNVERIFIABLE');
  assert.equal(result.approved, false);
  assert.match(checkNamed(result, 'gas-estimate').detail, /not sponsorship approval/);
});

test('DT-10 self-transfer is noted, not failed', () => {
  const result = assessNativeTransferDraft(
    { from: FROM, to: FROM, amountPhars: '0.5', chainId: '688689' },
    liveFacts(),
  );
  assert.equal(checkNamed(result, 'self-transfer').status, 'PASS');
  assert.match(checkNamed(result, 'self-transfer').detail, /only spends gas/);
});
