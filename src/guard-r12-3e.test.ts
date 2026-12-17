/**
 * R12.3e — Policy Engine Fail-Closed Remediation
 *
 * Regression suite for findings H-1, H-2 and H-3 from R12.3d.1.
 *
 * Every test here is written to FAIL against the pre-R12.3e implementation.
 * That is the point: these are exploit regressions, not feature tests. Where a
 * test asserts behaviour that was already correct (e.g. a valid positive bound
 * still passing), it is present as a *guard against over-correction* — the fix
 * must not break the legitimate paths while closing the fail-open ones.
 *
 * Scope note: `guard.ts` is the only production file this revision edits. The
 * suite therefore asserts at the `validatePolicy` / `checkPolicyBound` /
 * `checkRuleConfiguration` boundary, which is the boundary every caller
 * (`middleware.ts`, `sponsor-service.ts`, `policy-evaluation.ts`,
 * `runPreflightValidation`) actually crosses.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validatePolicy,
  isPolicyConclusive,
  describePolicyBlock,
  checkPolicyBound,
  checkRuleConfiguration,
} from './guard.js';

import type {
  PolicySet,
  SponsoredTransaction,
  PolicyValidationResult,
  RuleValidationResult,
} from './types.js';

import { PolicyBuilder } from './policy.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures
 * ════════════════════════════════════════════════════════════════════════ */

const TARGET = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';
const PAYER = '0xfa219f1493d5ee63cebc266327e40f0a299d431b';
const ALLOWED_SENDER = '0x1111111111111111111111111111111111111111';
const OTHER_SENDER = '0x2222222222222222222222222222222222222222';

/** A well-formed 0x53 transaction. `gasLimit` 5,000,000; `value` 0. */
function baseTx(overrides: Partial<SponsoredTransaction> = {}): SponsoredTransaction {
  return {
    type: 0x53,
    chainId: 688689,
    nonce: 0,
    gasPrice: 10_000_000_000n,
    gasLimit: 5_000_000n,
    to: TARGET as `0x${string}`,
    value: 0n,
    data: '0x' as `0x${string}`,
    payer: PAYER as `0x${string}`,
    v: 27,
    r: '0x' as `0x${string}`,
    s: '0x' as `0x${string}`,
    ...overrides,
  };
}

/**
 * Build a policy set from raw rule objects.
 *
 * The rules are deliberately typed `unknown` and cast once, because the whole
 * point of H-1 is that a rule object can violate its declared TypeScript type
 * at runtime — it may have been hand-built, spread from JSON, or produced by a
 * deserializer. A test that only passes type-correct rules would never
 * reproduce the exploit.
 */
function policy(
  rules: unknown[],
  evaluationMode: 'ALL' | 'ANY' = 'ALL',
): PolicySet {
  return {
    id: 'r12-3e',
    name: 'R12.3e fixture',
    evaluationMode,
    rules: rules as PolicySet['rules'],
  };
}

/** A rule with every non-type-specific field present and mandatory. */
function rule(overrides: Record<string, unknown>): unknown {
  return {
    id: 'r1',
    description: 'fixture rule',
    enforcementLayer: 'OFFCHAIN',
    isMandatory: true,
    violationMessage: 'violated',
    ...overrides,
  };
}

/** Assert a rule result is a non-approval INDETERMINATE with a useful message. */
function assertIndeterminate(result: RuleValidationResult, context: string): void {
  assert.equal(result.status, 'INDETERMINATE', `${context}: status must be INDETERMINATE`);
  assert.equal(result.passed, false, `${context}: must not report passed`);
  assert.equal(result.indeterminate, true, `${context}: indeterminate flag must be set`);
  assert.doesNotMatch(result.message, /passed/i, `${context}: must not claim a pass`);
}

/** Assert the whole policy result can never be read as an approval. */
function assertNotApproved(result: PolicyValidationResult, context: string): void {
  assert.equal(result.passed, false, `${context}: passed must be false`);
  assert.equal(
    isPolicyConclusive(result),
    false,
    `${context}: isPolicyConclusive must be false (never an approval)`,
  );
  assert.notEqual(describePolicyBlock(result), null, `${context}: a block reason must exist`);
}

/* ════════════════════════════════════════════════════════════════════════
 * H-1 — GAS_LIMIT / VALUE_LIMIT must fail closed
 *
 * The pre-fix comparison `tx.gasLimit > rule.maxGasLimit` produced `false` for
 * every non-numeric right-hand side, and the ternary turned that into 'PASS'.
 * Each case below was `passed=true conclusive=true` before R12.3e.
 * ════════════════════════════════════════════════════════════════════════ */

const GAS_LIMIT_MALFORMED: ReadonlyArray<readonly [string, unknown]> = [
  ['missing', undefined],
  ['undefined', undefined],
  ['null', null],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['negative bigint', -1n],
  ['negative number', -1],
  ['fractional number', 300_000.5],
  ['invalid string', 'not-a-number'],
  ['numeric string', '300000'],
  ['empty string', ''],
  ['unsafe integer', Number.MAX_SAFE_INTEGER + 2],
  ['boolean true', true],
  ['plain object', {}],
  ['array', []],
  ['function', () => 1n],
  ['bigint above uint64', 1n << 64n],
  ['bigint above uint256', 1n << 256n],
];

for (const [label, bound] of GAS_LIMIT_MALFORMED) {
  test(`H-1 GAS_LIMIT with ${label} bound is INDETERMINATE, never a pass`, () => {
    const result = validatePolicy(baseTx(), policy([rule({ type: 'GAS_LIMIT', maxGasLimit: bound })]));

    assert.equal(result.ruleResults.length, 1);
    assertIndeterminate(result.ruleResults[0]!, `GAS_LIMIT ${label}`);
    assertNotApproved(result, `GAS_LIMIT ${label}`);
    // A malformed configuration is a failure to evaluate, not a violation.
    assert.equal(
      result.blockingViolations.length,
      0,
      'a malformed bound must not be reported as a rule violation',
    );
  });
}

const VALUE_LIMIT_MALFORMED: ReadonlyArray<readonly [string, unknown]> = [
  ['missing', undefined],
  ['undefined', undefined],
  ['null', null],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['negative bigint', -1n],
  ['negative number', -1],
  ['fractional number', 1_000.25],
  ['invalid string', 'not-a-number'],
  ['numeric string', '1000000000000000000'],
  ['empty string', ''],
  ['unsafe integer', Number.MAX_SAFE_INTEGER + 2],
  ['boolean false', false],
  ['plain object', {}],
  ['bigint above uint256', 1n << 256n],
];

for (const [label, bound] of VALUE_LIMIT_MALFORMED) {
  test(`H-1 VALUE_LIMIT with ${label} bound is INDETERMINATE, never a pass`, () => {
    const result = validatePolicy(baseTx(), policy([rule({ type: 'VALUE_LIMIT', maxValue: bound })]));

    assert.equal(result.ruleResults.length, 1);
    assertIndeterminate(result.ruleResults[0]!, `VALUE_LIMIT ${label}`);
    assertNotApproved(result, `VALUE_LIMIT ${label}`);
    assert.equal(result.blockingViolations.length, 0);
  });
}

/* ── Valid bounds must keep working (over-correction guard) ───────────── */

test('H-1 GAS_LIMIT with a valid positive bound still PASSES', () => {
  const result = validatePolicy(
    baseTx({ gasLimit: 100n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 300_000n })]),
  );

  assert.equal(result.ruleResults[0]!.status, 'PASS');
  assert.equal(result.ruleResults[0]!.passed, true);
  assert.equal(result.passed, true);
  assert.equal(result.conclusive, true);
  assert.equal(isPolicyConclusive(result), true);
});

test('H-1 GAS_LIMIT with a valid positive bound still FAILS when exceeded', () => {
  const result = validatePolicy(
    baseTx({ gasLimit: 5_000_000n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 300_000n })]),
  );

  assert.equal(result.ruleResults[0]!.status, 'FAIL');
  assert.equal(result.ruleResults[0]!.passed, false);
  assert.equal(result.blockingViolations.length, 1);
  assert.equal(result.passed, false);
  assert.equal(result.conclusive, true, 'a FAIL is a conclusive answer');
  assert.equal(isPolicyConclusive(result), false);
});

test('H-1 GAS_LIMIT zero bound is valid and behaves as a strict ceiling', () => {
  // 0n is a legitimate bound ("no gas at all"), not a malformed value. It must
  // be accepted as configuration and compared, not rejected as falsy.
  const atZero = validatePolicy(
    baseTx({ gasLimit: 0n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 0n })]),
  );
  assert.equal(atZero.ruleResults[0]!.status, 'PASS', 'gasLimit 0 <= ceiling 0');

  const aboveZero = validatePolicy(
    baseTx({ gasLimit: 1n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 0n })]),
  );
  assert.equal(aboveZero.ruleResults[0]!.status, 'FAIL', 'gasLimit 1 > ceiling 0');
});

test('H-1 VALUE_LIMIT valid bounds pass and fail correctly', () => {
  const passes = validatePolicy(
    baseTx({ value: 0n }),
    policy([rule({ type: 'VALUE_LIMIT', maxValue: 1_000n })]),
  );
  assert.equal(passes.ruleResults[0]!.status, 'PASS');
  assert.equal(isPolicyConclusive(passes), true);

  const fails = validatePolicy(
    baseTx({ value: 5_000n }),
    policy([rule({ type: 'VALUE_LIMIT', maxValue: 1_000n })]),
  );
  assert.equal(fails.ruleResults[0]!.status, 'FAIL');
  assert.equal(fails.blockingViolations.length, 1);
});

test('H-1 exact-boundary equality is not a violation (<= ceiling)', () => {
  const gas = validatePolicy(
    baseTx({ gasLimit: 300_000n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 300_000n })]),
  );
  assert.equal(gas.ruleResults[0]!.status, 'PASS');

  const value = validatePolicy(
    baseTx({ value: 1_000n }),
    policy([rule({ type: 'VALUE_LIMIT', maxValue: 1_000n })]),
  );
  assert.equal(value.ruleResults[0]!.status, 'PASS');
});

test('H-1 a uint64-max GAS_LIMIT bound is accepted (range edge, valid side)', () => {
  const result = validatePolicy(
    baseTx({ gasLimit: 5_000_000n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: (1n << 64n) - 1n })]),
  );
  assert.equal(result.ruleResults[0]!.status, 'PASS');
});

/* ── Transaction-side values (the other operand) ──────────────────────── */

const TX_GAS_MALFORMED: ReadonlyArray<readonly [string, unknown]> = [
  ['string "abc"', 'abc'],
  ['numeric string', '5000000'],
  ['null', null],
  ['undefined', undefined],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['fractional number', 5_000_000.5],
  ['unsafe integer', Number.MAX_SAFE_INTEGER + 2],
  ['negative bigint', -1n],
  ['negative number', -1],
];

for (const [label, gasLimit] of TX_GAS_MALFORMED) {
  test(`H-1 tx.gasLimit of ${label} cannot produce an approval`, () => {
    // A permissive bound: pre-fix, any malformed gasLimit compared `false`
    // against it and the rule reported PASS.
    const result = validatePolicy(
      baseTx({ gasLimit: gasLimit as bigint }),
      policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 10_000_000n })]),
    );

    assertIndeterminate(result.ruleResults[0]!, `tx.gasLimit ${label}`);
    assertNotApproved(result, `tx.gasLimit ${label}`);
  });
}

const TX_VALUE_MALFORMED: ReadonlyArray<readonly [string, unknown]> = [
  ['string "abc"', 'abc'],
  ['numeric string', '0'],
  ['null', null],
  ['undefined', undefined],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['fractional number', 0.5],
  ['negative bigint', -1n],
];

for (const [label, value] of TX_VALUE_MALFORMED) {
  test(`H-1 tx.value of ${label} cannot produce an approval`, () => {
    const result = validatePolicy(
      baseTx({ value: value as bigint }),
      policy([rule({ type: 'VALUE_LIMIT', maxValue: 1_000n })]),
    );

    assertIndeterminate(result.ruleResults[0]!, `tx.value ${label}`);
    assertNotApproved(result, `tx.value ${label}`);
  });
}

test('H-1 a malformed transaction field is INDETERMINATE even with a malformed bound', () => {
  // Both operands bad: the message must still be a non-pass and must not throw.
  const result = validatePolicy(
    baseTx({ gasLimit: 'abc' as unknown as bigint }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: undefined })]),
  );
  assertIndeterminate(result.ruleResults[0]!, 'both operands malformed');
  assertNotApproved(result, 'both operands malformed');
});

test('H-1 a JSON-decoded number bound is accepted when it is an exact safe integer', () => {
  /*
   * COMPATIBILITY CASE, discovered while running the existing suites.
   *
   * `preflight/cli.ts` L195 does `policy = JSON.parse(raw) as PolicySet` with no
   * reviver, so a policy set read from a `--policy` JSON file carries `number`
   * bounds at runtime even though `PolicySet` declares `bigint`. The pre-flight
   * suite's R8-18f test depends on that path producing a *rejection*, not an
   * INDETERMINATE.
   *
   * Refusing every `number` would therefore break a shipped configuration path.
   * The rule is "exact only": integers within the safe range are converted
   * losslessly; everything else is refused.
   */
  const fromJson = JSON.parse(
    JSON.stringify(
      new PolicyBuilder('json', 'JSON policy').addGasLimitCeiling(300_000n).build(),
      (_k, v) => (typeof v === 'bigint' ? Number(v) : v),
    ),
  ) as PolicySet;

  assert.equal(typeof (fromJson.rules[0] as { maxGasLimit: unknown }).maxGasLimit, 'number');

  // The bound is honoured, not ignored: 5,000,000 > 300,000 is a real violation.
  const violated = validatePolicy(baseTx({ gasLimit: 5_000_000n }), fromJson);
  assert.equal(violated.ruleResults[0]!.status, 'FAIL', 'the number bound must be compared');
  assert.equal(violated.blockingViolations.length, 1);
  assert.equal(violated.conclusive, true);
  assert.equal(isPolicyConclusive(violated), false);

  // And it still permits a transaction within the ceiling.
  const within = validatePolicy(baseTx({ gasLimit: 150_000n }), fromJson);
  assert.equal(within.ruleResults[0]!.status, 'PASS');
  assert.equal(isPolicyConclusive(within), true);
});

test('H-1 a number bound is converted once, so 0 and MAX_SAFE_INTEGER both work', () => {
  const zero = validatePolicy(
    baseTx({ gasLimit: 0n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 0 })]),
  );
  assert.equal(zero.ruleResults[0]!.status, 'PASS');

  const maxSafe = validatePolicy(
    baseTx({ gasLimit: 5_000_000n }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: Number.MAX_SAFE_INTEGER })]),
  );
  assert.equal(maxSafe.ruleResults[0]!.status, 'PASS');
  assert.equal(isPolicyConclusive(maxSafe), true);
});

test('H-1 a fractional or unsafe number bound is refused, never rounded', () => {
  for (const bound of [300_000.5, Number.MAX_SAFE_INTEGER + 2, 1e300]) {
    const result = validatePolicy(baseTx(), policy([rule({ type: 'GAS_LIMIT', maxGasLimit: bound })]));
    assertIndeterminate(result.ruleResults[0]!, `number bound ${bound}`);
    assertNotApproved(result, `number bound ${bound}`);
  }
});

test('H-1 a safe-integer transaction field is converted, not ignored', () => {
  // The same exact-only conversion applies to the transaction operand, so a
  // JSON-sourced transaction cannot smuggle a malformed value past the check
  // while a legitimate one still works.
  const result = validatePolicy(
    baseTx({ gasLimit: 5_000_000 as unknown as bigint }),
    policy([rule({ type: 'GAS_LIMIT', maxGasLimit: 1_000_000 })]),
  );

  assert.equal(result.ruleResults[0]!.status, 'FAIL', '5,000,000 > 1,000,000');
  assert.equal(result.blockingViolations.length, 1);
});

/* ── Direct evaluation, bypassing any configuration validator ─────────── */

test('H-1 direct evaluation of a malformed policy cannot approve (bypass path)', () => {
  /*
   * The brief (§2.7) requires that a caller who skips the structural
   * configuration gate still cannot obtain an approval. `validatePolicy` is
   * called directly here — no `isWellFormedPolicySet`, no middleware — which is
   * exactly how `runPreflightValidation`, `sponsor-service` and
   * `policy-evaluation` reach the engine.
   */
  const malformedSets: Array<readonly [string, PolicySet]> = [
    ['GAS_LIMIT without a bound', policy([rule({ type: 'GAS_LIMIT' })])],
    ['GAS_LIMIT NaN bound', policy([rule({ type: 'GAS_LIMIT', maxGasLimit: NaN })])],
    ['VALUE_LIMIT without a bound', policy([rule({ type: 'VALUE_LIMIT' })])],
    ['VALUE_LIMIT null bound', policy([rule({ type: 'VALUE_LIMIT', maxValue: null })])],
    [
      'valid rule alongside a malformed one (ALL)',
      policy([
        rule({ id: 'ok', type: 'GAS_LIMIT', maxGasLimit: 10_000_000n }),
        rule({ id: 'bad', type: 'VALUE_LIMIT', maxValue: Infinity }),
      ]),
    ],
    [
      'valid rule alongside a malformed one (ANY)',
      policy(
        [
          rule({ id: 'ok', type: 'GAS_LIMIT', maxGasLimit: 10_000_000n }),
          rule({ id: 'bad', type: 'VALUE_LIMIT', maxValue: Infinity }),
        ],
        'ANY',
      ),
    ],
  ];

  for (const [label, set] of malformedSets) {
    const result = validatePolicy(baseTx(), set);
    assertNotApproved(result, label);
  }
});

test('H-1 the exploit shape from R12.3d.1 no longer approves', () => {
  /*
   * Verbatim reproduction of the reported finding: a GAS_LIMIT rule object
   * whose `maxGasLimit` was never populated. Pre-fix this returned
   * `{ passed: true, conclusive: true }`.
   */
  const result = validatePolicy(
    baseTx(),
    policy([
      {
        id: 'gas-no-bound',
        type: 'GAS_LIMIT',
        description: 'gas ceiling (bound forgotten)',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'gas too high',
        // maxGasLimit intentionally absent
      },
    ]),
  );

  assert.equal(result.passed, false);
  assert.equal(result.conclusive, false);
  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.mandatoryIndeterminate.length, 1);
  assert.equal(isPolicyConclusive(result), false);
});

/* ── checkPolicyBound: the validator itself ───────────────────────────── */

test('H-1 checkPolicyBound classifies each rejection with a stable code', () => {
  const UINT64 = (1n << 64n) - 1n;

  assert.deepEqual(checkPolicyBound(undefined, 'maxGasLimit', UINT64).code, 'BOUND_MISSING');
  assert.deepEqual(checkPolicyBound(null, 'maxGasLimit', UINT64).code, 'BOUND_MISSING');
  assert.deepEqual(checkPolicyBound(NaN, 'maxGasLimit', UINT64).code, 'BOUND_NOT_INTEGER');
  assert.deepEqual(checkPolicyBound(Infinity, 'maxGasLimit', UINT64).code, 'BOUND_NOT_INTEGER');
  assert.deepEqual(checkPolicyBound(-Infinity, 'maxGasLimit', UINT64).code, 'BOUND_NOT_INTEGER');
  assert.deepEqual(checkPolicyBound(1.5, 'maxGasLimit', UINT64).code, 'BOUND_NOT_INTEGER');
  assert.deepEqual(
    checkPolicyBound(Number.MAX_SAFE_INTEGER + 2, 'maxGasLimit', UINT64).code,
    'BOUND_UNSAFE_INTEGER',
  );
  assert.deepEqual(checkPolicyBound('300000', 'maxGasLimit', UINT64).code, 'BOUND_NOT_BIGINT');
  assert.deepEqual(checkPolicyBound(true, 'maxGasLimit', UINT64).code, 'BOUND_NOT_BIGINT');
  assert.deepEqual(checkPolicyBound(-1n, 'maxGasLimit', UINT64).code, 'BOUND_NEGATIVE');
  assert.deepEqual(checkPolicyBound(-1, 'maxGasLimit', UINT64).code, 'BOUND_NEGATIVE');
  assert.deepEqual(checkPolicyBound(UINT64 + 1n, 'maxGasLimit', UINT64).code, 'BOUND_OUT_OF_RANGE');

  assert.equal(checkPolicyBound(0n, 'maxGasLimit', UINT64).ok, true);
  assert.equal(checkPolicyBound(UINT64, 'maxGasLimit', UINT64).ok, true);
  assert.equal(checkPolicyBound(300_000n, 'maxGasLimit', UINT64).ok, true);
  assert.equal(checkPolicyBound(300_000, 'maxGasLimit', UINT64).ok, true);
});

test('H-1 checkPolicyBound returns a normalized bigint for every accepted bound', () => {
  const UINT64 = (1n << 64n) - 1n;

  assert.equal(checkPolicyBound(300_000n, 'maxGasLimit', UINT64).normalized, 300_000n);
  assert.equal(checkPolicyBound(300_000, 'maxGasLimit', UINT64).normalized, 300_000n);
  assert.equal(checkPolicyBound(0, 'maxGasLimit', UINT64).normalized, 0n);
  assert.equal(checkPolicyBound(0n, 'maxGasLimit', UINT64).normalized, 0n);
  assert.equal(checkPolicyBound(undefined, 'maxGasLimit', UINT64).normalized, undefined);
});

test('H-1 checkPolicyBound never throws on hostile input', () => {
  const hostile = {
    valueOf() {
      throw new Error('valueOf trap');
    },
    toString() {
      throw new Error('toString trap');
    },
  };

  assert.doesNotThrow(() => checkPolicyBound(hostile, 'maxGasLimit', (1n << 64n) - 1n));
  assert.equal(checkPolicyBound(hostile, 'maxGasLimit', (1n << 64n) - 1n).ok, false);
});

/* ── checkRuleConfiguration: the structural gate ──────────────────────── */

test('H-1 checkRuleConfiguration accepts well-formed rules', () => {
  assert.equal(checkRuleConfiguration(rule({ type: 'GAS_LIMIT', maxGasLimit: 1n })).ok, true);
  assert.equal(checkRuleConfiguration(rule({ type: 'VALUE_LIMIT', maxValue: 0n })).ok, true);
  assert.equal(checkRuleConfiguration(rule({ type: 'TARGET_ALLOWLIST', allowedTargets: [] })).ok, true);
});

test('H-1 checkRuleConfiguration rejects malformed numeric bounds', () => {
  for (const bound of [
    undefined,
    null,
    NaN,
    Infinity,
    -1n,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 2,
    '300000',
    true,
    1n << 256n,
  ]) {
    const gas = checkRuleConfiguration(rule({ type: 'GAS_LIMIT', maxGasLimit: bound }));
    assert.equal(gas.ok, false, `GAS_LIMIT bound ${String(bound)} must be rejected`);
    assert.equal(gas.ruleType, 'GAS_LIMIT');

    const value = checkRuleConfiguration(rule({ type: 'VALUE_LIMIT', maxValue: bound }));
    assert.equal(value.ok, false, `VALUE_LIMIT bound ${String(bound)} must be rejected`);
    assert.equal(value.ruleType, 'VALUE_LIMIT');
  }

  // An exact safe-integer bound is configuration-valid (JSON policy files).
  assert.equal(checkRuleConfiguration(rule({ type: 'GAS_LIMIT', maxGasLimit: 300_000 })).ok, true);
});

test('H-1 checkRuleConfiguration rejects non-object rules and missing identity', () => {
  assert.equal(checkRuleConfiguration(null).ok, false);
  assert.equal(checkRuleConfiguration(undefined).ok, false);
  assert.equal(checkRuleConfiguration('rule').ok, false);
  assert.equal(checkRuleConfiguration(42).ok, false);

  assert.equal(checkRuleConfiguration({ type: 'GAS_LIMIT', maxGasLimit: 1n }).code, 'RULE_ID_MISSING');
  assert.equal(checkRuleConfiguration({ id: 'x', maxGasLimit: 1n }).code, 'RULE_TYPE_MISSING');
});

test('H-1 checkRuleConfiguration does not reject unknown rule types as malformed', () => {
  /*
   * An unrecognised rule type is a forward-compatibility concern, not a
   * configuration defect. The evaluator already reports it INDETERMINATE (so it
   * can never approve); classifying it as *malformed* here would make a future
   * rule type indistinguishable from a corrupt policy.
   */
  const check = checkRuleConfiguration(rule({ type: 'FUTURE_RULE_TYPE' }));
  assert.equal(check.ok, true);
});

test('H-1 checkRuleConfiguration is total for hostile objects', () => {
  const throwing = {
    get id(): string {
      throw new Error('id getter');
    },
  };
  assert.doesNotThrow(() => checkRuleConfiguration(throwing));
  assert.equal(checkRuleConfiguration(throwing).ok, false);
});

/* ════════════════════════════════════════════════════════════════════════
 * H-2 — blocking violations gate BOTH modes
 *
 * Pre-fix, `ANY` computed `blockingViolations` and never read it:
 *     overallPassed = ruleResults.some(r => r.passed) && conclusive;
 * so one passing rule neutralised a fatal violation.
 * ════════════════════════════════════════════════════════════════════════ */

/** A rule that genuinely PASSES against `baseTx()`. */
function passingGas(): unknown {
  return rule({ id: 'pass-gas', type: 'GAS_LIMIT', maxGasLimit: 10_000_000n });
}

/** A rule that genuinely FAILS against `baseTx()` (gasLimit 5,000,000 > 1). */
function failingGas(): unknown {
  return rule({ id: 'fail-gas', type: 'GAS_LIMIT', maxGasLimit: 1n });
}

/** A mandatory rule that is INDETERMINATE (sender cannot be verified). */
function indeterminateSender(): unknown {
  return rule({
    id: 'indet-sender',
    type: 'SENDER_ALLOWLIST',
    allowedSenders: [ALLOWED_SENDER],
  });
}

test('H-2 ANY: one passing rule + one blocking failure is NOT approved', () => {
  const result = validatePolicy(
    baseTx(),
    policy([passingGas(), failingGas()], 'ANY'),
  );

  assert.equal(result.ruleResults[0]!.status, 'PASS');
  assert.equal(result.ruleResults[1]!.status, 'FAIL');
  assert.equal(result.blockingViolations.length, 1, 'the failure must be recorded as blocking');
  assert.equal(result.passed, false, 'a fatal violation must not be overridden by a pass');
  assert.equal(result.conclusive, true, 'both rules produced an answer');
  assert.equal(isPolicyConclusive(result), false);
  assert.match(result.explanation, /blocking violation/i);
});

test('H-2 ANY: multiple passing rules + one blocking failure is NOT approved', () => {
  const result = validatePolicy(
    baseTx(),
    policy(
      [
        passingGas(),
        rule({ id: 'pass-target', type: 'TARGET_ALLOWLIST', allowedTargets: [TARGET] }),
        rule({ id: 'pass-value', type: 'VALUE_LIMIT', maxValue: 0n }),
        failingGas(),
      ],
      'ANY',
    ),
  );

  assert.equal(result.ruleResults.filter(r => r.status === 'PASS').length, 3);
  assert.equal(result.blockingViolations.length, 1);
  assert.equal(result.passed, false);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 ANY: the R12.3d.1 sender-allowlist exploit is blocked', () => {
  /*
   * The reported exploit: a mandatory SENDER_ALLOWLIST that FAILS, plus any
   * other rule that passes, under ANY. Pre-fix this returned
   * `passed: true conclusive: true` while listing the violation in
   * `blockingViolations` — a self-contradictory result.
   */
  const result = validatePolicy(
    baseTx(),
    policy(
      [
        rule({
          id: 'sender',
          type: 'SENDER_ALLOWLIST',
          allowedSenders: [ALLOWED_SENDER],
        }),
        passingGas(),
      ],
      'ANY',
    ),
    { verifiedSender: OTHER_SENDER },
  );

  assert.equal(result.ruleResults[0]!.status, 'FAIL');
  assert.equal(result.ruleResults[1]!.status, 'PASS');
  assert.equal(result.blockingViolations.length, 1);
  assert.equal(result.passed, false, 'the passing rule must not neutralise the violation');
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 ALL: one passing rule + one blocking failure is NOT approved', () => {
  const result = validatePolicy(baseTx(), policy([passingGas(), failingGas()], 'ALL'));

  assert.equal(result.blockingViolations.length, 1);
  assert.equal(result.passed, false);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 ALL: all rules passing IS approved', () => {
  const result = validatePolicy(
    baseTx(),
    policy(
      [
        passingGas(),
        rule({ id: 'pass-value', type: 'VALUE_LIMIT', maxValue: 0n }),
        rule({ id: 'pass-target', type: 'TARGET_ALLOWLIST', allowedTargets: [TARGET] }),
      ],
      'ALL',
    ),
  );

  assert.equal(result.blockingViolations.length, 0);
  assert.equal(result.passed, true);
  assert.equal(result.conclusive, true);
  assert.equal(isPolicyConclusive(result), true);
  assert.equal(describePolicyBlock(result), null);
});

test('H-2 ANY: all rules passing IS approved', () => {
  const result = validatePolicy(
    baseTx(),
    policy([passingGas(), rule({ id: 'pass-value', type: 'VALUE_LIMIT', maxValue: 0n })], 'ANY'),
  );

  assert.equal(result.passed, true);
  assert.equal(isPolicyConclusive(result), true);
});

test('H-2 ANY: all rules failing is NOT approved', () => {
  // baseTx().value is 0n, so a VALUE_LIMIT of 0n PASSES. Use a transaction whose
  // value genuinely exceeds the ceiling so that BOTH rules fail.
  const stricter = validatePolicy(
    baseTx({ value: 5_000n }),
    policy([failingGas(), rule({ id: 'fail-value', type: 'VALUE_LIMIT', maxValue: 0n })], 'ANY'),
  );

  assert.equal(stricter.ruleResults.filter(r => r.status === 'FAIL').length, 2);
  assert.equal(stricter.blockingViolations.length, 2);
  assert.equal(stricter.passed, false);
  assert.equal(stricter.conclusive, true);
  assert.equal(isPolicyConclusive(stricter), false);
});

test('H-2 ALL: all rules failing is NOT approved', () => {
  const result = validatePolicy(
    baseTx({ value: 5_000n }),
    policy([failingGas(), rule({ id: 'fail-value', type: 'VALUE_LIMIT', maxValue: 0n })], 'ALL'),
  );

  assert.equal(result.ruleResults.filter(r => r.status === 'FAIL').length, 2);
  assert.equal(result.blockingViolations.length, 2);
  assert.equal(result.passed, false);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 ANY with a mandatory INDETERMINATE is never approved, even with a pass', () => {
  const result = validatePolicy(
    baseTx(),
    policy([indeterminateSender(), passingGas()], 'ANY'),
  );

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.ruleResults[1]!.status, 'PASS');
  assert.equal(result.conclusive, false, 'an unevaluated mandatory rule breaks conclusiveness');
  assert.equal(result.passed, false);
  assert.equal(result.mandatoryIndeterminate.length, 1);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 ANY with only a non-mandatory INDETERMINATE and one pass is approved', () => {
  /*
   * An advisory rule that cannot be evaluated does not block (documented R10
   * behaviour: `isMandatory: false` means the rule's outcome is not fatal).
   * This pins that the H-2 fix did not turn every indeterminate into a blocker.
   */
  const advisorySender = rule({
    id: 'advisory-sender',
    type: 'SENDER_ALLOWLIST',
    allowedSenders: [ALLOWED_SENDER],
    isMandatory: false,
  });

  const result = validatePolicy(baseTx(), policy([advisorySender, passingGas()], 'ANY'));

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.conclusive, true, 'a non-mandatory indeterminate does not break conclusiveness');
  assert.equal(result.mandatoryIndeterminate.length, 0);
  assert.equal(result.passed, true);
  assert.equal(isPolicyConclusive(result), true);
});

test('H-2 ANY with a malformed rule result cannot be approved via another pass', () => {
  /*
   * A malformed bound yields INDETERMINATE. Under ANY, the other rule passing
   * must not convert that into approval.
   */
  const result = validatePolicy(
    baseTx(),
    policy(
      [rule({ id: 'bad', type: 'GAS_LIMIT' }), passingGas()],
      'ANY',
    ),
  );

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.ruleResults[1]!.status, 'PASS');
  assert.equal(result.passed, false);
  assert.equal(result.conclusive, false);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-2 empty policy set: ALL approves vacuously, ANY does not (pre-existing)', () => {
  /*
   * Pre-existing, deliberately preserved behaviour. R12.3c test C-4 and the
   * SponsorService fixtures both depend on an empty ALL policy being
   * conclusive. R12.3e is not authorised to redefine empty-set semantics, so
   * this is pinned rather than changed, and recorded as a remaining limitation.
   */
  const all = validatePolicy(baseTx(), policy([], 'ALL'));
  assert.equal(all.ruleResults.length, 0);
  assert.equal(all.conclusive, true);
  assert.equal(all.passed, true);

  const any = validatePolicy(baseTx(), policy([], 'ANY'));
  assert.equal(any.ruleResults.length, 0);
  assert.equal(any.passed, false, 'no rule passed, so ANY cannot pass');
  assert.equal(isPolicyConclusive(any), false);
});

test('H-2 ANY and ALL still differ for valid non-blocking outcomes', () => {
  /*
   * The documented mode difference must survive the fix. Measured semantics
   * (see the truth table in guard.ts):
   *
   *   - `ALL` does not require every rule to PASS; it requires that no rule
   *     declared a FATAL violation. An advisory failure is tolerated.
   *   - `ANY` additionally requires at least one genuine PASS, so ANY is a
   *     strict subset of ALL.
   */
  const advisoryFail = rule({
    id: 'advisory-fail',
    type: 'GAS_LIMIT',
    maxGasLimit: 1n,
    isMandatory: false,
  });

  const any = validatePolicy(baseTx(), policy([passingGas(), advisoryFail], 'ANY'));
  assert.equal(any.blockingViolations.length, 0, 'advisory failures are not blocking');
  assert.equal(any.passed, true, 'ANY: one pass is sufficient');

  const all = validatePolicy(baseTx(), policy([passingGas(), advisoryFail], 'ALL'));
  assert.equal(all.blockingViolations.length, 0);
  assert.equal(
    all.passed,
    true,
    'ALL: an advisory failure is not fatal, so the set still passes (preserved R10 contract)',
  );
  assert.equal(all.advisoryViolations.length, 1, 'the advisory failure is still recorded');

  // The difference appears when NOTHING passes: ALL still approves, ANY does not.
  const anyNoPass = validatePolicy(baseTx(), policy([advisoryFail], 'ANY'));
  assert.equal(anyNoPass.passed, false, 'ANY requires at least one genuine pass');
  assert.equal(isPolicyConclusive(anyNoPass), false);

  const allNoPass = validatePolicy(baseTx(), policy([advisoryFail], 'ALL'));
  assert.equal(allNoPass.passed, true, 'ALL only requires the absence of fatal violations');

  // Therefore every ANY approval is also an ALL approval (ANY ⊆ ALL).
  for (const set of [
    policy([passingGas(), advisoryFail], 'ANY'),
    policy([passingGas()], 'ANY'),
    policy([passingGas(), failingGas()], 'ANY'),
    policy([], 'ANY'),
  ]) {
    const anyResult = validatePolicy(baseTx(), set);
    const allResult = validatePolicy(baseTx(), { ...set, evaluationMode: 'ALL' });
    if (anyResult.passed) {
      assert.equal(
        allResult.passed,
        true,
        'ANY must be a subset of ALL: an ANY approval implies an ALL approval',
      );
    }
  }
});

test('H-2 ANY ignores nothing: blocking violations are never empty on a fatal failure', () => {
  /*
   * The self-contradiction guard. Whatever `passed` says, `blockingViolations`
   * must agree with it. This is the invariant the fix restores.
   */
  const cases: Array<readonly [string, PolicySet, Record<string, unknown>]> = [
    ['ANY pass+fail', policy([passingGas(), failingGas()], 'ANY'), {}],
    ['ALL pass+fail', policy([passingGas(), failingGas()], 'ALL'), {}],
    ['ANY fail only', policy([failingGas()], 'ANY'), {}],
    ['ANY pass only', policy([passingGas()], 'ANY'), {}],
    [
      'ANY sender fail + pass',
      policy(
        [rule({ id: 'sender', type: 'SENDER_ALLOWLIST', allowedSenders: [ALLOWED_SENDER] }), passingGas()],
        'ANY',
      ),
      { verifiedSender: OTHER_SENDER },
    ],
  ];

  for (const [label, set, options] of cases) {
    const result = validatePolicy(baseTx(), set, options);
    if (result.blockingViolations.length > 0) {
      assert.equal(
        result.passed,
        false,
        `${label}: a non-empty blockingViolations must never accompany passed=true`,
      );
    }
    if (result.passed) {
      assert.equal(
        result.blockingViolations.length,
        0,
        `${label}: passed=true must never accompany a blocking violation`,
      );
      assert.equal(result.conclusive, true, `${label}: passed=true must be conclusive`);
    }
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * H-3 — evaluation completion vs policy approval
 *
 * `isPolicyEvaluated` (R12.3c, policy-evaluation.ts) means "the engine produced
 * a verdict". It is NOT an approval predicate, and this revision is not
 * permitted to edit that file. The approval predicate is `isPolicyConclusive`
 * in guard.ts. These tests pin the distinction so no caller can confuse them.
 * ════════════════════════════════════════════════════════════════════════ */

test('H-3 isPolicyConclusive is true only for a conclusive pass', () => {
  const approved = validatePolicy(baseTx(), policy([passingGas()]));
  const rejected = validatePolicy(baseTx(), policy([failingGas()]));
  const indeterminate = validatePolicy(baseTx(), policy([indeterminateSender()]));
  const malformed = validatePolicy(baseTx(), policy([rule({ type: 'GAS_LIMIT' })]));

  assert.equal(isPolicyConclusive(approved), true, 'passed + conclusive => approval');

  assert.equal(isPolicyConclusive(rejected), false, 'a rejected verdict is not an approval');
  assert.equal(rejected.conclusive, true, 'a rejection IS conclusive — but not an approval');
  assert.equal(rejected.passed, false);

  assert.equal(isPolicyConclusive(indeterminate), false, 'INDETERMINATE is not an approval');
  assert.equal(indeterminate.conclusive, false);

  assert.equal(isPolicyConclusive(malformed), false, 'malformed input is not an approval');
});

test('H-3 a rejected verdict is never reported as success by describePolicyBlock', () => {
  const rejected = validatePolicy(baseTx(), policy([failingGas()]));
  const block = describePolicyBlock(rejected);
  assert.notEqual(block, null);
  assert.match(block!, /rejected/i);

  const indeterminate = validatePolicy(baseTx(), policy([indeterminateSender()]));
  assert.match(describePolicyBlock(indeterminate)!, /could not be conclusively evaluated/i);

  const approved = validatePolicy(baseTx(), policy([passingGas()]));
  assert.equal(describePolicyBlock(approved), null);
});

test('H-3 every non-approval state is distinguishable from every other', () => {
  /*
   * Four states must be tellable apart:
   *   passed     : passed === true  && conclusive === true
   *   rejected   : passed === false && conclusive === true
   *   unknown    : passed === false && conclusive === false
   * and within "unknown", malformed configuration must still not approve.
   */
  const passed = validatePolicy(baseTx(), policy([passingGas()]));
  const rejected = validatePolicy(baseTx(), policy([failingGas()]));
  const unknown = validatePolicy(baseTx(), policy([indeterminateSender()]));
  const malformed = validatePolicy(baseTx(), policy([rule({ type: 'GAS_LIMIT' })]));

  // passed
  assert.deepEqual([passed.passed, passed.conclusive], [true, true]);
  // rejected — definitively not an approval, but the engine did answer
  assert.deepEqual([rejected.passed, rejected.conclusive], [false, true]);
  // unknown — the engine could not answer
  assert.deepEqual([unknown.passed, unknown.conclusive], [false, false]);
  // malformed — also unknown, never passed
  assert.deepEqual([malformed.passed, malformed.conclusive], [false, false]);

  // The three non-approvals are pairwise distinguishable by (passed, conclusive)
  // only for rejected vs unknown; malformed shares the unknown shape but must
  // carry a distinguishable rule-level status and message.
  assert.equal(malformed.ruleResults[0]!.status, 'INDETERMINATE');
  assert.match(malformed.ruleResults[0]!.message, /malformed|cannot be evaluated/i);
});

test('H-3 a rule result can never claim passed with a non-PASS status', () => {
  /*
   * Structural invariant across a broad set of policies: `passed` is a strict
   * projection of `status === 'PASS'`. A result that reported `passed: true`
   * while `status` was INDETERMINATE would be the shape-level success the H-3
   * finding warns about.
   */
  const sets: PolicySet[] = [
    policy([passingGas()]),
    policy([failingGas()]),
    policy([indeterminateSender()]),
    policy([rule({ type: 'GAS_LIMIT' })]),
    policy([rule({ type: 'VALUE_LIMIT', maxValue: NaN })]),
    policy([rule({ type: 'UNKNOWN_FUTURE_TYPE' })]),
    policy([], 'ALL'),
    policy([], 'ANY'),
    policy([passingGas(), failingGas()], 'ANY'),
  ];

  for (const set of sets) {
    const result = validatePolicy(baseTx(), set);
    for (const r of result.ruleResults) {
      assert.equal(
        r.passed,
        r.status === 'PASS',
        `rule ${r.ruleId}: passed must equal (status === 'PASS')`,
      );
      if (r.status === 'INDETERMINATE') {
        assert.equal(r.indeterminate, true);
        assert.doesNotMatch(r.message, /passed/i, `rule ${r.ruleId}: indeterminate claimed a pass`);
      }
    }
    // Overall passed must imply every rule genuinely passed or the set is empty.
    if (result.passed && result.ruleResults.length > 0) {
      assert.equal(
        result.ruleResults.some(r => r.status === 'PASS'),
        true,
        'overall passed with no passing rule',
      );
    }
    if (result.passed) {
      assert.equal(result.conclusive, true, 'overall passed must be conclusive');
    }
  }
});

test('H-3 an unsupported rule type is INDETERMINATE and never approves', () => {
  const result = validatePolicy(baseTx(), policy([rule({ type: 'NOT_A_REAL_RULE' })]));

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.passed, false);
  assert.equal(result.conclusive, false);
  assert.equal(isPolicyConclusive(result), false);
});

test('H-3 an evaluation error cannot be turned into an approval', () => {
  /*
   * `validatePolicy` must not throw on a hostile policy: an exception escaping
   * the engine would bypass every downstream gate. A throwing `rules` getter is
   * the shape R10-B13 covers; here the hostile object is a rule whose bound is
   * an object with throwing coercion hooks.
   */
  const hostileBound = {
    valueOf() {
      throw new Error('hostile valueOf');
    },
    toString() {
      throw new Error('hostile toString');
    },
  };

  let result: PolicyValidationResult | undefined;
  assert.doesNotThrow(() => {
    result = validatePolicy(
      baseTx(),
      policy([rule({ type: 'GAS_LIMIT', maxGasLimit: hostileBound })]),
    );
  });

  assert.notEqual(result, undefined);
  assert.equal(result!.passed, false);
  assert.equal(isPolicyConclusive(result!), false);
});

test('H-3 the engine never mutates the policy set it evaluates', () => {
  /*
   * Approval predicates read the result, not the policy. Confirming the engine
   * leaves its input untouched also confirms a malformed rule cannot be
   * "repaired" in place and then re-evaluated as valid.
   */
  const set = policy([rule({ type: 'GAS_LIMIT' })]);
  const before = JSON.stringify(set, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));

  validatePolicy(baseTx(), set);

  const after = JSON.stringify(set, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
  assert.equal(after, before, 'validatePolicy must not mutate its input policy set');
});
