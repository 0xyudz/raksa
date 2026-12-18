/**
 * RAKSA — Pharos-compliant gas policy tests.
 *
 * Pins the evidence-based correction of the former 10,000,000 ceiling:
 *  - the safety margin is the documented 20% (kit default + docs example),
 *    applied with ceiling integer arithmetic;
 *  - no transaction class carries an invented ceiling;
 *  - the protocol per-transaction ceiling is explicitly NOT SPECIFIED;
 *  - the 100 PHRS value ceiling is preserved and independent of gas;
 *  - no preset or template still enforces 10,000,000.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ESTIMATE_SAFETY_MARGIN_BPS,
  GAS_LIMIT_BLOAT_PROVENANCE,
  GAS_LIMIT_BLOAT_THRESHOLD_BPS,
  GAS_POLICY_EVIDENCE,
  GAS_POLICY_SUMMARY,
  INTERNAL_TEMPLATE_GAS_CEILINGS,
  NATIVE_TRANSFER_INTRINSIC_GAS,
  NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION,
  STANDARD_VALUE_CEILING_WEI,
  applyBasisPointMargin,
  applyEstimateSafetyMargin,
  classifyTransaction,
  gasPolicyForClass,
  suggestedNativeTransferGasLimit,
} from './gas-policy.js';
import { POLICY_TEMPLATES } from './policy.js';
import { POLICY_PRESETS } from './web/config.js';

test('GP-1 the documented 20% margin is applied with ceiling integer arithmetic', () => {
  assert.equal(ESTIMATE_SAFETY_MARGIN_BPS, 2_000);
  assert.equal(applyEstimateSafetyMargin(100_000n), 120_000n);
  assert.equal(applyEstimateSafetyMargin(NATIVE_TRANSFER_INTRINSIC_GAS), 25_200n);
  /* Ceiling, never floor: 1 gas still needs a whole unit of headroom. */
  assert.equal(applyEstimateSafetyMargin(1n), 2n);
  assert.equal(applyEstimateSafetyMargin(0n), 0n);
  assert.throws(() => applyEstimateSafetyMargin(-1n));
});

test('GP-2 basis-point margin matches the pipeline arithmetic', () => {
  assert.equal(applyBasisPointMargin(140_000n, 2_000), 168_000n);
  assert.equal(applyBasisPointMargin(120_000n, 2_000), 144_000n);
  assert.equal(applyBasisPointMargin(50_000n, 0), 50_000n);
  assert.throws(() => applyBasisPointMargin(1n, -5));
  assert.throws(() => applyBasisPointMargin(1n, 1.5));
});

test('GP-3 transaction classes are determined conservatively', () => {
  assert.equal(
    classifyTransaction({ to: '0x000000000000000000000000000000000000dEaD', dataByteLength: 0, valueWei: 1n }),
    'NATIVE_TRANSFER',
  );
  assert.equal(
    classifyTransaction({ to: '0x000000000000000000000000000000000000dEaD', dataByteLength: 4, valueWei: 0n }),
    'CONTRACT_INTERACTION',
  );
  /* Contract creation (no `to`) is never silently a native transfer. */
  assert.equal(classifyTransaction({ to: null, dataByteLength: 0, valueWei: 0n }), 'UNKNOWN');
});

test('GP-4 every class policy carries no invented ceiling', () => {
  for (const cls of ['NATIVE_TRANSFER', 'CONTRACT_INTERACTION', 'UNKNOWN'] as const) {
    const policy = gasPolicyForClass(cls);
    assert.equal(policy.transactionClass, cls);
    assert.equal(policy.ceilingGas, null, `${cls} must not invent a ceiling`);
    assert.equal(policy.ceilingProvenance, 'NOT_SPECIFIED');
  }
  assert.equal(gasPolicyForClass('NATIVE_TRANSFER').determination, 'INTRINSIC');
  assert.equal(gasPolicyForClass('CONTRACT_INTERACTION').determination, 'ESTIMATE');
  assert.equal(gasPolicyForClass('UNKNOWN').determination, 'UNSUPPORTED');
  assert.equal(gasPolicyForClass('CONTRACT_INTERACTION').safetyMarginBps, 2_000);
  assert.equal(gasPolicyForClass('CONTRACT_INTERACTION').safetyMarginProvenance, 'OFFICIAL_KIT_DEFAULT');
});

test('GP-5 the protocol ceiling is explicitly NOT SPECIFIED, never a number', () => {
  assert.equal(GAS_POLICY_SUMMARY.protocolPerTransactionGasCeiling, null);
  assert.equal(
    GAS_POLICY_SUMMARY.protocolPerTransactionGasCeilingStatement,
    NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION,
  );
  const entry = GAS_POLICY_EVIDENCE.find((e) => e.parameter.includes('Per-transaction protocol'));
  assert.ok(entry);
  assert.equal(entry.provenance, 'NOT_SPECIFIED');
});

test('GP-6 the 100 PHRS value ceiling is preserved and independent of gas', () => {
  assert.equal(STANDARD_VALUE_CEILING_WEI, 100n * 10n ** 18n);
  assert.equal(GAS_POLICY_SUMMARY.nativeTransferIntrinsicGas, '21000');
  assert.equal(GAS_POLICY_SUMMARY.suggestedNativeTransferGasLimit, '25200');
  assert.equal(suggestedNativeTransferGasLimit(), 25_200n);
});

test('GP-7 no preset or template enforces the former 10,000,000 ceiling', () => {
  for (const preset of POLICY_PRESETS) {
    for (const rule of preset.policy.rules) {
      if (rule.type === 'GAS_LIMIT') {
        assert.notEqual(rule.maxGasLimit, 10_000_000n, `${preset.id} still enforces 10M`);
      }
    }
  }
  const standard = POLICY_PRESETS.find((p) => p.id === 'standard');
  assert.ok(standard);
  assert.ok(!standard.policy.rules.some((r) => r.type === 'GAS_LIMIT'));
  assert.ok(standard.policy.rules.some((r) => r.type === 'VALUE_LIMIT'));

  const permissive = POLICY_TEMPLATES.permissive('gp-permissive');
  assert.ok(!permissive.rules.some((r) => r.type === 'GAS_LIMIT'));

  const transferGas = POLICY_PRESETS.find((p) => p.id === 'transfer-gas');
  assert.ok(transferGas);
  const rule = transferGas.policy.rules.find((r) => r.type === 'GAS_LIMIT');
  assert.ok(rule && rule.type === 'GAS_LIMIT');
  assert.equal(rule.maxGasLimit, NATIVE_TRANSFER_INTRINSIC_GAS);
});

test('GP-8 remaining internal template ceilings are centralised and unchanged', () => {
  assert.equal(INTERNAL_TEMPLATE_GAS_CEILINGS.restricted, 1_000_000n);
  assert.equal(INTERNAL_TEMPLATE_GAS_CEILINGS.rateLimited, 500_000n);
  assert.equal(INTERNAL_TEMPLATE_GAS_CEILINGS.defiProtocol, 3_000_000n);

  const restricted = POLICY_TEMPLATES.restricted('gp-restricted', [], []);
  const gasRule = restricted.rules.find((r) => r.type === 'GAS_LIMIT');
  assert.ok(gasRule && gasRule.type === 'GAS_LIMIT');
  assert.equal(gasRule.maxGasLimit, INTERNAL_TEMPLATE_GAS_CEILINGS.restricted);
});

test('GP-9 every evidence entry carries a provenance and an official source or gap statement', () => {
  for (const entry of GAS_POLICY_EVIDENCE) {
    assert.ok(entry.source.length > 0, `${entry.parameter} needs a source`);
    assert.ok(entry.detail.length > 0, `${entry.parameter} needs a detail`);
    if (entry.provenance === 'NOT_SPECIFIED') {
      assert.equal(entry.source, NOT_SPECIFIED_BY_OFFICIAL_PHAROS_DOCUMENTATION);
    }
  }
  const former = GAS_POLICY_EVIDENCE.find((e) => e.parameter.startsWith('Former 10,000,000'));
  assert.ok(former);
  assert.equal(former.provenance, 'RAKSA_INTERNAL_POLICY');
});

test('GP-10 gas-limit bloat detection is an internal warning, never a Pharos limit', () => {
  /*
   * No official Pharos source specifies a maximum gas limit, so the bloat
   * threshold must be labelled RAKSA_INTERNAL_POLICY and must never be
   * presented as a protocol rule or a rejection.
   */
  assert.equal(GAS_LIMIT_BLOAT_PROVENANCE, 'RAKSA_INTERNAL_POLICY');
  assert.equal(GAS_LIMIT_BLOAT_THRESHOLD_BPS, 20_000);

  const summary = GAS_POLICY_SUMMARY.gasLimitBloatWarning;
  assert.equal(summary.provenance, 'RAKSA_INTERNAL_POLICY');
  assert.equal(summary.severity, 'WARNING');
  assert.equal(summary.thresholdBpsOverSizingTarget, 20_000);
  assert.equal(summary.thresholdMultipleOfSizingTarget, '2x');

  /* The evidence table must carry the entry with its internal-policy label. */
  const entry = GAS_POLICY_EVIDENCE.find((e) => e.parameter.includes('Gas-limit bloat'));
  assert.ok(entry, 'the bloat threshold must be documented in the evidence table');
  assert.equal(entry.provenance, 'RAKSA_INTERNAL_POLICY');
  assert.match(entry.detail, /never a rejection/i);
  assert.match(entry.detail, /not a Pharos/i);

  /*
   * The protocol ceiling must STAY absent: adding a bloat warning must not
   * smuggle in an invented ceiling.
   */
  assert.equal(GAS_POLICY_SUMMARY.protocolPerTransactionGasCeiling, null);
  for (const cls of ['NATIVE_TRANSFER', 'CONTRACT_INTERACTION', 'UNKNOWN'] as const) {
    assert.equal(gasPolicyForClass(cls).ceilingGas, null);
  }
});
