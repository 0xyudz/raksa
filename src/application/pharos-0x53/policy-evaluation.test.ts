/**
 * RAKSA — R12.3c: verified sender → policy evaluation composition — test suite
 *
 * Read-only and offline. No network, no keys, no signing, no chain state.
 *
 * ── WHAT IS BEING PROVEN ────────────────────────────────────────────────
 * That policy evaluation is reachable ONLY from the `VERIFIED` branch of a
 * successful sender verification over the exact raw envelope supplied, and that
 * the transaction and the sender reaching the policy engine are the ones the
 * verifier produced — not ones a caller supplied.
 *
 * ── HOW FORBIDDEN CALLS ARE PROVEN ABSENT ───────────────────────────────
 * Every test that asserts "X must not happen" uses a counting hook, not just a
 * status check. `makeSpyHooks()` installs `adapt` and `evaluate` overrides that
 * increment counters and record arguments. A test that expects the adapter never
 * to run asserts `adaptCalls === 0`; it does not infer that from the returned
 * `outcome`. The returned `outcome` is asserted too, but it is not the proof.
 *
 * ── ORACLE DISCIPLINE ───────────────────────────────────────────────────
 * Expected values are of four kinds, and no others:
 *   (a) published in the official specification's test vector
 *       (PharosNetwork/pharos-proposal@64682a4, §Test Cases), or
 *   (b) the value literally present on an input object (identity), or
 *   (c) a LOGICAL CONSEQUENCE of the composition's documented contract, stated
 *       in the test, or
 *   (d) a source-level assertion over the module's own file, comments stripped.
 *
 * No expected value is derived from the module's own output.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is not picked up by `npm test`. Run it directly:
 *
 *     npx tsc && node --test dist/application/pharos-0x53/policy-evaluation.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import * as compositionModule from './policy-evaluation.js';
import {
  COMPOSITION_SECURITY_INVARIANTS,
  PRODUCTION_COMPOSITION_HOOKS,
  evaluatePolicyForEnvelope,
  evaluatedSender,
  isPolicyEvaluated,
  isVerificationFailed,
} from './policy-evaluation.js';
import type {
  CompositionHooks,
  PolicyEvaluationResult,
} from './policy-evaluation.js';
import { toLegacyPolicyView } from './policy-adapter.js';
import { verifySenderFromEnvelope } from './sender-recovery.js';
import { decodeNativeSponsoredTransaction } from './transaction-decoder.js';
import { validatePolicy } from '../../guard.js';
import type { PolicySet, SponsoredTransaction } from '../../types.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The official specification vector.
 *
 * Source: PharosNetwork/pharos-proposal@64682a4,
 *         proposals/sponsored_transaction.md §Test Cases -> `signed_transaction`.
 *
 * Published values used below: sender 0x19e7e376…ff2a, transaction hash
 * 0xc66e09ea…07fe, chain id 1337, nonce 0, max_fee_per_gas 10, gas_limit 50000,
 * value 0, data 0x6000, payer 0x1563915e…5508, to = contract creation.
 */
const SPEC_ENVELOPE =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** SPEC §Test Cases: the recovered sender. */
const SPEC_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';

/** SPEC §Test Cases: keccak256 over the complete envelope. */
const SPEC_TRANSACTION_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

/**
 * An address that appears nowhere in the SPEC envelope.
 *
 * Used as the "attacker" in identity-injection tests. Deliberately not derived
 * from anything the composition computes.
 */
const ATTACKER = '0x000000000000000000000000000000000000dEaD';

/* ── Policy sets ───────────────────────────────────────────────────────── */

/** A mandatory rule that PASSES: the SPEC gas limit is exactly 50000. */
const GAS_LIMIT_PASS: PolicySet = {
  id: 'p-gas-pass',
  name: 'gas ceiling allows 50000',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-gas-pass',
      type: 'GAS_LIMIT',
      description: 'gas limit at or below 50000',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'gas limit too high',
      maxGasLimit: 50000n,
    },
  ],
};

/** A mandatory rule that FAILS: the SPEC gas limit exceeds 100. */
const GAS_LIMIT_FAIL: PolicySet = {
  id: 'p-gas-fail',
  name: 'gas ceiling rejects 50000',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-gas-fail',
      type: 'GAS_LIMIT',
      description: 'gas limit at or below 100',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'gas limit too high',
      maxGasLimit: 100n,
    },
  ],
};

/**
 * A mandatory rule that is INDETERMINATE: the SPEC transaction is contract
 * creation, so there is no target to compare. This is the engine's own
 * indeterminate behaviour, not an error.
 */
const TARGET_INDETERMINATE: PolicySet = {
  id: 'p-target-ind',
  name: 'target allowlist on a creation tx',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-target-ind',
      type: 'TARGET_ALLOWLIST',
      description: 'only this target',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'target not allowed',
      allowedTargets: ['0x1563915e194d8cfba1943570603f7606a3115508'],
    },
  ],
};

/** A sender allowlist naming only the attacker — must never pass. */
const SENDER_ALLOWLIST_ATTACKER: PolicySet = {
  id: 'p-sender-attacker',
  name: 'sender allowlist naming the attacker',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-sender-attacker',
      type: 'SENDER_ALLOWLIST',
      description: 'only the attacker may send',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'sender not allowed',
      allowedSenders: [ATTACKER],
    },
  ],
};

/** A sender allowlist naming the real SPEC sender — must pass only via verification. */
const SENDER_ALLOWLIST_REAL: PolicySet = {
  id: 'p-sender-real',
  name: 'sender allowlist naming the real sender',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-sender-real',
      type: 'SENDER_ALLOWLIST',
      description: 'only the verified sender may send',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'sender not allowed',
      allowedSenders: [SPEC_SENDER],
    },
  ],
};

/** No rules at all. */
const EMPTY_POLICY: PolicySet = {
  id: 'p-empty',
  name: 'no rules',
  evaluationMode: 'ALL',
  rules: [],
};

/* ── Envelopes that must fail verification ─────────────────────────────── */

/**
 * Each entry is a `[label, envelope]` pair whose verification outcome is known
 * from the R12.2 contract, not from this revision's output.
 *
 *   INVALID          — definite rejection: empty, bad hex, truncated, wrong
 *                      field count.
 *   INDETERMINATE    — unsupported transaction type (not 0x53).
 */
const FAILING_ENVELOPES: ReadonlyArray<readonly [string, string, 'INVALID' | 'INDETERMINATE']> = [
  ['empty string', '0x', 'INVALID'],
  ['non-hex characters', '0xzz', 'INVALID'],
  ['odd hex digit count', '0x53f', 'INVALID'],
  ['type byte only, no RLP body', '0x53', 'INVALID'],
  ['RLP list with zero fields', '0x53c0', 'INVALID'],
  ['non-0x53 transaction type', '0x02c0', 'INDETERMINATE'],
  ['non-0x53 transaction type, long body', '0x02f8aa82053980', 'INDETERMINATE'],
];

/* ════════════════════════════════════════════════════════════════════════
 * Spy harness
 *
 * The whole point of this revision is a negative claim — that certain calls do
 * not happen — so the suite needs instrumentation that counts calls. Hooks are
 * the module's own supported observation seam; they cannot supply an identity
 * (see invariant A and test B-6).
 * ════════════════════════════════════════════════════════════════════════ */

interface SpyState {
  adaptCalls: number;
  evaluateCalls: number;
  adaptArgs: unknown[][];
  evaluateArgs: unknown[][];
  /** Views the adapter returned, in call order. */
  views: unknown[];
  /** Options objects the evaluator received, in call order. */
  options: unknown[];
}

function makeSpyHooks(): { hooks: CompositionHooks; state: SpyState } {
  const state: SpyState = {
    adaptCalls: 0,
    evaluateCalls: 0,
    adaptArgs: [],
    evaluateArgs: [],
    views: [],
    options: [],
  };

  const hooks: CompositionHooks = {
    adapt: (...args) => {
      state.adaptCalls += 1;
      state.adaptArgs.push(args);
      const view = toLegacyPolicyView(...args);
      state.views.push(view);
      return view;
    },
    evaluate: (...args) => {
      state.evaluateCalls += 1;
      state.evaluateArgs.push(args);
      state.options.push(args[2]);
      return validatePolicy(...args);
    },
  };

  return { hooks, state };
}

/** Hooks that always throw from the adapter, to exercise the refusal branch. */
function makeThrowingAdaptHooks(error: unknown): {
  hooks: CompositionHooks;
  state: SpyState;
} {
  const { hooks, state } = makeSpyHooks();
  return {
    hooks: {
      ...hooks,
      adapt: () => {
        state.adaptCalls += 1;
        throw error;
      },
    },
    state,
  };
}

/** Hooks whose evaluator throws, to exercise the evaluation-error branch. */
function makeThrowingEvaluateHooks(error: unknown): {
  hooks: CompositionHooks;
  state: SpyState;
} {
  const { hooks, state } = makeSpyHooks();
  return {
    hooks: {
      ...hooks,
      evaluate: () => {
        state.evaluateCalls += 1;
        throw error;
      },
    },
    state,
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * C — the composed happy path
 * ════════════════════════════════════════════════════════════════════════ */

test('C-1 a valid envelope produces a policy verdict', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  assert.equal(result.status, 'VERIFIED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.passed, true);
  assert.equal(result.policy.conclusive, true);
  assert.equal(result.policy.ruleResults.length, 1);
  assert.equal(result.policy.ruleResults[0].status, 'PASS');
});

test('C-2 the composed result carries the specification sender and hash', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  // Both values are published in the specification's §Test Cases.
  assert.equal(result.verification.sender, SPEC_SENDER);
  assert.equal(result.verification.transactionHash, SPEC_TRANSACTION_HASH);
});

test('C-3 the verified transaction reaches the engine with its SPEC fields intact', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  // SPEC §Test Cases values, read back off the view the engine evaluated.
  assert.equal(result.policyView.type, 0x53);
  assert.equal(result.policyView.chainId, 1337);
  assert.equal(result.policyView.nonce, 0);
  assert.equal(result.policyView.gasPrice, 10n);
  assert.equal(result.policyView.gasLimit, 50000n);
  assert.equal(result.policyView.value, 0n);
  assert.equal(result.policyView.data, '0x6000');
  assert.equal(result.policyView.payer, '0x1563915e194d8cfba1943570603f7606a3115508');
  assert.equal('to' in result.policyView, false, 'SPEC to = 0x is contract creation');
});

test('C-4 an empty policy set still produces a conclusive verdict', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, EMPTY_POLICY);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.ruleResults.length, 0);
  assert.equal(result.policy.conclusive, true);
  assert.equal(result.policy.passed, true);
});

test('C-5 the narrowing helpers agree with the discriminant', async () => {
  const ok = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  assert.equal(isPolicyEvaluated(ok), true);
  assert.equal(isVerificationFailed(ok), false);
  assert.equal(evaluatedSender(ok), SPEC_SENDER);

  const bad = await evaluatePolicyForEnvelope('0x', GAS_LIMIT_PASS);
  assert.equal(isPolicyEvaluated(bad), false);
  assert.equal(isVerificationFailed(bad), true);
  assert.equal(evaluatedSender(bad), undefined);
});

test('C-6 the adapter and evaluator each run exactly once on the success path', async () => {
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  assert.equal(state.adaptCalls, 1, 'adapter must run exactly once');
  assert.equal(state.evaluateCalls, 1, 'evaluator must run exactly once');
});

/* ════════════════════════════════════════════════════════════════════════
 * A — what the adapter and evaluator actually receive
 * ════════════════════════════════════════════════════════════════════════ */

test('A-1 the adapter receives the exact transaction object verification returned', async () => {
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(state.adaptArgs.length, 1);
  const received = state.adaptArgs[0][0] as unknown;

  // Object identity, not deep equality: the composition must forward the very
  // object the verifier produced, never a re-decoded or copied one.
  assert.equal(
    received,
    result.verification.transaction,
    'adapter argument must be the identical object held in verification.transaction',
  );
});

test('A-2 the adapter receives exactly one argument', async () => {
  const { hooks, state } = makeSpyHooks();
  await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(state.adaptArgs.length, 1);
  assert.equal(state.adaptArgs[0].length, 1, 'toLegacyPolicyView takes exactly one parameter');
});

test('A-3 the evaluator receives the view the adapter produced', async () => {
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(state.evaluateArgs.length, 1);
  assert.equal(state.evaluateArgs[0].length, 3, 'evaluator is called with (view, policySet, options)');
  assert.equal(state.evaluateArgs[0][0], state.views[0], 'first argument is the adapter output');
  assert.equal(state.evaluateArgs[0][1], GAS_LIMIT_PASS, 'second argument is the caller policy set');
  assert.equal(state.evaluateArgs[0][0], result.policyView, 'the evaluated view is the returned view');
});

test('A-4 the evaluator receives the exact verified sender, and nothing else', async () => {
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  const options = state.options[0] as Record<string, unknown>;

  assert.deepEqual(Object.keys(options), ['verifiedSender'], 'the options object carries only the sender');
  assert.equal(options.verifiedSender, result.verification.sender);
  assert.equal(options.verifiedSender, SPEC_SENDER);
});

/* ════════════════════════════════════════════════════════════════════════
 * S — sender identity cannot be injected
 * ════════════════════════════════════════════════════════════════════════ */

test('S-1 a sender allowlist naming the attacker fails, with the real sender used', async () => {
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, SENDER_ALLOWLIST_ATTACKER, hooks);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  const rule = result.policy.ruleResults[0];
  assert.equal(rule.status, 'FAIL', 'the attacker is not the sender, so the rule must fail');
  assert.equal(result.policy.passed, false);

  // The identity actually used is the SPEC sender, not the allowlisted attacker.
  const options = state.options[0] as Record<string, unknown>;
  assert.equal(options.verifiedSender, SPEC_SENDER);
  assert.notEqual(options.verifiedSender, ATTACKER);
});

test('S-2 a sender allowlist naming the real sender passes only because verification produced it', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, SENDER_ALLOWLIST_REAL);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.ruleResults[0].status, 'PASS');
  assert.equal(result.policy.passed, true);
});

test('S-3 sender-shaped properties smuggled onto the hooks object are ignored', async () => {
  // A caller cannot widen the API by attaching fields to the hooks object: the
  // module reads only `adapt` and `evaluate` from it.
  const { hooks, state } = makeSpyHooks();
  const smuggled = {
    ...hooks,
    sender: ATTACKER,
    verifiedSender: ATTACKER,
    from: ATTACKER,
    transaction: { sender: ATTACKER },
  } as unknown as CompositionHooks;

  const result = await evaluatePolicyForEnvelope(
    SPEC_ENVELOPE,
    SENDER_ALLOWLIST_ATTACKER,
    smuggled,
  );
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  const options = state.options[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(options), ['verifiedSender'], 'no smuggled key reaches the evaluator');
  assert.equal(options.verifiedSender, SPEC_SENDER);
  assert.equal(result.policy.ruleResults[0].status, 'FAIL');
  assert.equal(evaluatedSender(result), SPEC_SENDER);
});

test('S-4 extra positional arguments cannot supply a sender', async () => {
  // Arity is fixed; a fourth argument is dropped by the language, and the
  // identity still comes from verification.
  const call = evaluatePolicyForEnvelope as unknown as (
    ...args: unknown[]
  ) => Promise<PolicyEvaluationResult>;

  const { hooks, state } = makeSpyHooks();
  const result = await call(SPEC_ENVELOPE, SENDER_ALLOWLIST_ATTACKER, hooks, {
    sender: ATTACKER,
    verifiedSender: ATTACKER,
  });

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  const options = state.options[0] as Record<string, unknown>;
  assert.equal(options.verifiedSender, SPEC_SENDER);
  assert.equal(result.policy.ruleResults[0].status, 'FAIL');
});

test('S-5 the sender reaching the evaluator always equals the verifier result', async () => {
  // Independent verification of the same envelope, to show the composition is
  // not doing anything to the address on the way through.
  const independent = await verifySenderFromEnvelope(SPEC_ENVELOPE);
  assert.equal(independent.status, 'VERIFIED');
  if (independent.status !== 'VERIFIED') return;

  const { hooks, state } = makeSpyHooks();
  await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  const options = state.options[0] as Record<string, unknown>;
  assert.equal(options.verifiedSender, independent.sender);
});

/* ════════════════════════════════════════════════════════════════════════
 * F — fail-closed: INVALID and INDETERMINATE never reach policy work
 *
 * These are the tests the revision exists for. Each one asserts on the spy
 * counters, not on the returned status alone.
 * ════════════════════════════════════════════════════════════════════════ */

for (const [label, envelope, expectedStatus] of FAILING_ENVELOPES) {
  test(`F-1 ${label} → ${expectedStatus}, adapter and evaluator never called`, async () => {
    const { hooks, state } = makeSpyHooks();
    const result = await evaluatePolicyForEnvelope(envelope, GAS_LIMIT_PASS, hooks);

    assert.equal(result.outcome, 'VERIFICATION_FAILED');
    assert.equal(result.status, expectedStatus);

    // The proof: forbidden calls are counted, not inferred.
    assert.equal(state.adaptCalls, 0, 'toLegacyPolicyView must not be called');
    assert.equal(state.evaluateCalls, 0, 'validatePolicy must not be called');
  });
}

test('F-2 a failed verification result carries no view, no verdict and no identity', async () => {
  const result = await evaluatePolicyForEnvelope('0x', GAS_LIMIT_PASS);
  assert.equal(result.outcome, 'VERIFICATION_FAILED');

  const asRecord = result as unknown as Record<string, unknown>;
  assert.equal('policyView' in asRecord, false, 'no policy view may exist');
  assert.equal('policy' in asRecord, false, 'no verdict may exist');
  assert.equal('verification' in asRecord, false, 'no verified identity may be carried');
  assert.equal('sender' in asRecord, false, 'no address may be carried');
  assert.equal(evaluatedSender(result), undefined);
});

test('F-3 INVALID verification preserves the verifier stage and code', async () => {
  const result = await evaluatePolicyForEnvelope('0x', GAS_LIMIT_PASS);
  assert.equal(result.outcome, 'VERIFICATION_FAILED');
  if (result.outcome !== 'VERIFICATION_FAILED') return;

  // Independently verified: the composition must not rewrite these fields.
  const independent = await verifySenderFromEnvelope('0x');
  if (independent.status === 'VERIFIED') {
    assert.fail('verification of an empty envelope must not succeed');
  }
  assert.equal(independent.status, 'INVALID');

  assert.equal(result.status, independent.status);
  assert.equal(result.stage, independent.stage);
  assert.equal(result.code, independent.code);
  assert.equal(result.reason, independent.reason);
});

test('F-4 INDETERMINATE verification preserves the verifier stage and code', async () => {
  const result = await evaluatePolicyForEnvelope('0x02c0', GAS_LIMIT_PASS);
  assert.equal(result.outcome, 'VERIFICATION_FAILED');
  if (result.outcome !== 'VERIFICATION_FAILED') return;

  const independent = await verifySenderFromEnvelope('0x02c0');
  if (independent.status === 'VERIFIED') {
    assert.fail('verification of a non-0x53 type must not succeed');
  }
  assert.equal(independent.status, 'INDETERMINATE');

  assert.equal(result.status, 'INDETERMINATE');
  assert.equal(result.stage, independent.stage);
  assert.equal(result.code, independent.code);
});

test('F-5 a malformed envelope cannot reach policy evaluation even with a permissive policy', async () => {
  // The weakest possible policy: no rules. If the gate leaked, an empty policy
  // would return `passed: true` and look like an approval.
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope('0x53', EMPTY_POLICY, hooks);

  assert.equal(result.outcome, 'VERIFICATION_FAILED');
  assert.equal(state.adaptCalls, 0);
  assert.equal(state.evaluateCalls, 0);
  assert.equal(isPolicyEvaluated(result), false);
});

test('F-6 a truncated but well-typed envelope is INVALID and stops before mapping', async () => {
  // 0x53 followed by a truncated RLP list header: the type byte is right, so
  // this exercises the structural stage rather than the type gate.
  const { hooks, state } = makeSpyHooks();
  const result = await evaluatePolicyForEnvelope('0x53f8', GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'VERIFICATION_FAILED');
  assert.equal(result.status, 'INVALID');
  assert.equal(state.adaptCalls, 0);
  assert.equal(state.evaluateCalls, 0);
});

/* ════════════════════════════════════════════════════════════════════════
 * P — the policy verdict is preserved, not reinterpreted
 * ════════════════════════════════════════════════════════════════════════ */

test('P-1 a policy rejection stays a rejection', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_FAIL);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.passed, false, 'a FAIL must never be converted to success');
  assert.equal(result.policy.conclusive, true, 'a definite rejection is conclusive');
  assert.equal(result.policy.ruleResults[0].status, 'FAIL');
  assert.equal(result.policy.blockingViolations.length, 1);
});

test('P-2 a policy rejection is identical to what validatePolicy returns directly', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_FAIL);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  // The engine's own output, computed independently on the same inputs.
  const independent = validatePolicy(result.policyView, GAS_LIMIT_FAIL, {
    verifiedSender: SPEC_SENDER,
  });

  assert.deepEqual(result.policy, independent, 'the verdict must be handed back unmodified');
});

test('P-3 a policy INDETERMINATE stays INDETERMINATE and never becomes a pass', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, TARGET_INDETERMINATE);
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.ruleResults[0].status, 'INDETERMINATE');
  assert.equal(result.policy.conclusive, false, 'an unevaluated mandatory rule is never conclusive');
  assert.equal(result.policy.passed, false, 'an unevaluated rule is never a pass');
  assert.equal(result.policy.mandatoryIndeterminate.length, 1);
});

test('P-4 an indeterminate verdict is still an evaluated composition, not a verification failure', async () => {
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, TARGET_INDETERMINATE);

  // The distinction matters: verification succeeded, so this is NOT a
  // VERIFICATION_FAILED result. The policy engine simply had no answer.
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  assert.equal(result.status, 'VERIFIED');
  assert.equal(isVerificationFailed(result), false);
  assert.equal(evaluatedSender(result), SPEC_SENDER);
});

test('P-5 a passing and a failing policy on the same envelope differ only in the verdict', async () => {
  const pass = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  const fail = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_FAIL);

  assert.equal(pass.outcome, 'POLICY_EVALUATED');
  assert.equal(fail.outcome, 'POLICY_EVALUATED');
  if (pass.outcome !== 'POLICY_EVALUATED' || fail.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(pass.verification.sender, fail.verification.sender, 'same identity');
  assert.deepEqual(pass.policyView, fail.policyView, 'same view');
  assert.notEqual(pass.policy.passed, fail.policy.passed, 'the policy set is what changed the answer');
});

/* ════════════════════════════════════════════════════════════════════════
 * E — error handling follows project conventions
 * ════════════════════════════════════════════════════════════════════════ */

test('E-1 a PolicyAdapterError becomes ADAPTER_REJECTED with its code preserved', async () => {
  const { PolicyAdapterError } = await import('./policy-adapter.js');
  const { hooks, state } = makeThrowingAdaptHooks(
    new PolicyAdapterError('INTEGER_NOT_SAFE', 'nonce exceeds Number.MAX_SAFE_INTEGER'),
  );

  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'ADAPTER_REJECTED');
  if (result.outcome !== 'ADAPTER_REJECTED') return;

  assert.equal(result.code, 'INTEGER_NOT_SAFE', 'the adapter code is carried through');
  assert.equal(result.reason, 'nonce exceeds Number.MAX_SAFE_INTEGER');
  assert.equal(state.adaptCalls, 1);
  assert.equal(state.evaluateCalls, 0, 'a refused projection must never be evaluated');
});

test('E-2 an unexpected adapter error becomes ADAPTER_REJECTED without evaluating', async () => {
  const { hooks, state } = makeThrowingAdaptHooks(new TypeError('boom'));

  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'ADAPTER_REJECTED');
  if (result.outcome !== 'ADAPTER_REJECTED') return;

  assert.equal(result.code, 'UNEXPECTED_ADAPTER_FAILURE');
  assert.equal(result.reason, 'boom');
  assert.equal(state.evaluateCalls, 0);
});

test('E-3 an adapter rejection keeps the verification evidence for audit', async () => {
  const { hooks } = makeThrowingAdaptHooks(new TypeError('boom'));
  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'ADAPTER_REJECTED');
  if (result.outcome !== 'ADAPTER_REJECTED') return;

  // The sender really was recovered; only the projection failed.
  assert.equal(result.status, 'VERIFIED');
  assert.equal(result.verification.sender, SPEC_SENDER);
  assert.equal(evaluatedSender(result), SPEC_SENDER);
});

test('E-4 an evaluator exception becomes EVALUATION_ERROR and is not a pass', async () => {
  const { hooks, state } = makeThrowingEvaluateHooks(new Error('engine exploded'));

  const result = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooks);

  assert.equal(result.outcome, 'EVALUATION_ERROR');
  if (result.outcome !== 'EVALUATION_ERROR') return;

  assert.equal(result.code, 'POLICY_EVALUATION_THREW');
  assert.equal(result.reason, 'engine exploded');
  assert.equal(state.adaptCalls, 1);
  assert.equal(state.evaluateCalls, 1);
  assert.equal('policy' in (result as unknown as Record<string, unknown>), false);
  assert.equal(isPolicyEvaluated(result), false);
});

/* ════════════════════════════════════════════════════════════════════════
 * V — verification exceptions cannot cause policy evaluation
 *
 * `verifySenderFromEnvelope` is contractually non-throwing: every stage is
 * wrapped and mapped to a typed failure. The composition additionally guards the
 * call. These tests prove that no hostile input reaches policy work, and that the
 * guard sits before the adapter and evaluator in source order.
 * ════════════════════════════════════════════════════════════════════════ */

const HOSTILE_INPUTS: ReadonlyArray<readonly [string, unknown]> = [
  ['null', null],
  ['undefined', undefined],
  ['a number', 42],
  ['a plain object', {}],
  ['an array', []],
  ['a boolean', true],
  ['an object with a throwing getter', { get startsWith(): never { throw new Error('getter'); } }],
  ['a BigInt', 10n],
];

for (const [label, input] of HOSTILE_INPUTS) {
  test(`V-1 ${label} is reported as a failure, never an exception, and never reaches policy work`, async () => {
    const { hooks, state } = makeSpyHooks();
    const result = await evaluatePolicyForEnvelope(
      input as unknown as string,
      GAS_LIMIT_PASS,
      hooks,
    );

    assert.equal(result.outcome, 'VERIFICATION_FAILED');
    assert.equal(state.adaptCalls, 0);
    assert.equal(state.evaluateCalls, 0);
  });
}

test('V-2 the verification guard returns before the adapter and evaluator are referenced', async () => {
  const code = stripComments(readCompositionSource());

  // The gate on verification status must appear before the first adapter call
  // and before the first evaluator call. This is a structural statement about
  // ordering, which is what "cannot cause policy evaluation" means here.
  const gateIndex = code.indexOf("verification.status !== 'VERIFIED'");
  const adaptCallIndex = code.indexOf('adapt(verification.transaction)');
  const evaluateCallIndex = code.indexOf('evaluate(policyView, policySet, options)');

  assert.ok(gateIndex > -1, 'the VERIFIED gate must exist');
  assert.ok(adaptCallIndex > -1, 'the adapter call must exist');
  assert.ok(evaluateCallIndex > -1, 'the evaluator call must exist');

  assert.ok(gateIndex < adaptCallIndex, 'the gate must precede the adapter call');
  assert.ok(gateIndex < evaluateCallIndex, 'the gate must precede the evaluator call');
  assert.ok(adaptCallIndex < evaluateCallIndex, 'mapping must precede evaluation');
});

test('V-3 the verification catch returns a failure and performs no policy work', async () => {
  const code = stripComments(readCompositionSource());

  const catchIndex = code.indexOf('catch (error)', code.indexOf('verification = await verifySenderFromEnvelope'));
  assert.ok(catchIndex > -1, 'the defensive catch must exist');

  // Everything between the catch and the VERIFIED gate must be a failure return.
  const gateIndex = code.indexOf("verification.status !== 'VERIFIED'");
  const catchBody = code.slice(catchIndex, gateIndex);

  assert.ok(
    catchBody.includes("outcome: 'VERIFICATION_FAILED'"),
    'the catch must return a verification failure',
  );
  assert.equal(catchBody.includes('adapt('), false, 'the catch must not call the adapter');
  assert.equal(catchBody.includes('evaluate('), false, 'the catch must not call the evaluator');
  assert.equal(catchBody.includes('verifiedSender'), false, 'the catch must not build policy options');
});

/* ════════════════════════════════════════════════════════════════════════
 * D — determinism
 * ════════════════════════════════════════════════════════════════════════ */

test('D-1 repeated identical inputs produce deep-equal results', async () => {
  const first = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  const second = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);

  assert.deepEqual(first, second);
});

test('D-2 repeated failures are deep-equal too', async () => {
  const first = await evaluatePolicyForEnvelope('0x02c0', GAS_LIMIT_PASS);
  const second = await evaluatePolicyForEnvelope('0x02c0', GAS_LIMIT_PASS);

  assert.deepEqual(first, second);
});

test('D-3 each call is independent: no shared mutable state between invocations', async () => {
  const { hooks: hooksA, state: stateA } = makeSpyHooks();
  const { hooks: hooksB, state: stateB } = makeSpyHooks();

  const a = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooksA);
  const b = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS, hooksB);

  assert.equal(stateA.adaptCalls, 1);
  assert.equal(stateB.adaptCalls, 1);
  assert.deepEqual(a, b);
});

test('D-4 the caller policy set is not mutated', async () => {
  // BigInt-aware snapshot: the fixture carries `maxGasLimit: 50000n`, which
  // JSON.stringify cannot serialise without a replacer.
  const snapshot = serialize(GAS_LIMIT_PASS);
  await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  assert.equal(serialize(GAS_LIMIT_PASS), snapshot);
});

/* ════════════════════════════════════════════════════════════════════════
 * B — API boundary: no bypass exists
 * ════════════════════════════════════════════════════════════════════════ */

test('B-1 the composition function takes exactly two required parameters', () => {
  // `hooks` has a default, so it is not counted. Two parameters means there is
  // no slot for a sender and no slot for a transaction.
  assert.equal(
    evaluatePolicyForEnvelope.length,
    2,
    'the public API must be (rawEnvelope, policySet) plus optional observation hooks',
  );
});

test('B-2 no exported function declares a sender or transaction parameter', () => {
  const code = stripComments(readCompositionSource());

  // Every exported function signature, as written in source.
  const signatures = [...code.matchAll(/export (?:async )?function (\w+)\(([\s\S]*?)\)\s*:/g)];

  assert.ok(signatures.length >= 3, 'expected at least three exported functions');

  for (const [, name, params] of signatures) {
    assert.equal(
      /\bsender\s*:/.test(params),
      false,
      `${name} must not accept a sender parameter`,
    );
    assert.equal(
      /\b(verifiedSender|expectedSender|tx|transaction)\s*:/.test(params),
      false,
      `${name} must not accept a transaction or verified-sender parameter`,
    );
  }
});

test('B-3 the only assignment of verifiedSender is from the verification result', () => {
  const code = stripComments(readCompositionSource());
  const assignments = [...code.matchAll(/verifiedSender\s*:\s*([^,\n}]+)/g)];

  assert.equal(assignments.length, 1, 'there must be exactly one verifiedSender assignment');
  assert.equal(
    assignments[0][1].trim(),
    'verification.sender',
    'the identity must come from the verification result and nowhere else',
  );
});

test('B-4 the module never decodes, recovers, digests or hashes on its own', () => {
  const code = stripComments(readCompositionSource());

  for (const forbidden of [
    'decodeNativeSponsoredTransaction',
    'recoverSender',
    'recoverPayer',
    'computeSenderDigest',
    'computePayerDigest',
    'computeTransactionHash',
    'encodeNativeSponsoredTransaction',
    'decodeRlp',
    'hexToBytes',
    'ecrecover',
    'secp256k1',
  ]) {
    assert.equal(
      code.includes(forbidden),
      false,
      `the composition must not call ${forbidden}`,
    );
  }
});

test('B-5 the module imports exactly the layers it composes, and no lower layer', () => {
  const code = stripComments(readCompositionSource());

  /*
   * Anchor to real import statements at line start.
   *
   * A bare /from '...'/ scan also matches prose inside string literals — one of
   * the invariant descriptions below contains the words "re-exported from '".
   * Anchoring to `^import` extracts actual syntax rather than text.
   */
  const specifiers = [...code.matchAll(/^import[\s\S]*?from\s*'([^']+)'/gm)].map((m) => m[1]);
  const unique = [...new Set(specifiers)].sort();

  /*
   * An exact allowlist, not a blacklist.
   *
   * A blacklist is what failed here first: forbidding the token "recovery.js"
   * also forbade "./sender-recovery.js", which is precisely the verification
   * boundary this module is required to call. The distinction that matters is
   * between the BOUNDARY (sender-recovery.ts, which owns decode+validate+
   * recover+hash atomically) and the FROZEN PRIMITIVE
   * (native-sponsored-transaction/recovery.ts, which must never be reachable
   * from here). Naming the allowed set makes that distinction explicit and
   * fails on any import added later.
   */
  assert.deepEqual(unique, [
    '../../guard.js',                              // validatePolicy + its options type
    '../../types.js',                              // PolicySet, PolicyValidationResult
    '../native-sponsored-transaction/protocol.js', // types only (no runtime value)
    './policy-adapter.js',                         // toLegacyPolicyView + error class
    './sender-recovery.js',                        // verifySenderFromEnvelope
    './types.js',                                  // SenderVerificationResult shapes
  ]);

  // The frozen protocol module may be reached for types only. A runtime import
  // would mean the composition is using a protocol value directly.
  const protocolImport = code.match(
    /import\s+(type\s+)?\{[\s\S]*?\}\s+from\s+'\.\.\/native-sponsored-transaction\/protocol\.js'/,
  );
  assert.ok(protocolImport, 'the protocol module must be imported');
  assert.equal(
    protocolImport[1],
    'type ',
    'the protocol module must be imported as a type-only import',
  );
});

test('B-6 the production hooks are bound to the real functions', () => {
  assert.equal(PRODUCTION_COMPOSITION_HOOKS.adapt, toLegacyPolicyView, 'adapt is the real adapter');
  assert.equal(PRODUCTION_COMPOSITION_HOOKS.evaluate, validatePolicy, 'evaluate is the real engine');
  assert.equal(Object.isFrozen(PRODUCTION_COMPOSITION_HOOKS), true);
});

test('B-7 the default hooks are the production binding', async () => {
  // Omitting hooks must behave identically to passing the production binding.
  const withDefault = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, GAS_LIMIT_PASS);
  const withExplicit = await evaluatePolicyForEnvelope(
    SPEC_ENVELOPE,
    GAS_LIMIT_PASS,
    PRODUCTION_COMPOSITION_HOOKS,
  );
  assert.deepEqual(withDefault, withExplicit);
});

test('B-8 the module exports no verification, recovery or decoding function', () => {
  const exportedFunctions = Object.entries(compositionModule)
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name)
    .sort();

  assert.deepEqual(exportedFunctions, [
    'evaluatePolicyForEnvelope',
    'evaluatePolicyForEnvelopePinned',
    'evaluatedSender',
    'isCompositionApproved',
    'isPolicyEvaluated',
    'isVerificationFailed',
  ]);

  for (const name of exportedFunctions) {
    assert.equal(
      /verify|recover|decode|encode|hash|digest/i.test(name),
      false,
      `${name} suggests a lower-layer capability the composition must not expose`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * I — invariants recorded and isolation preserved
 * ════════════════════════════════════════════════════════════════════════ */

test('I-1 all six security invariants are recorded and frozen', () => {
  assert.equal(Object.isFrozen(COMPOSITION_SECURITY_INVARIANTS), true);
  assert.deepEqual(
    COMPOSITION_SECURITY_INVARIANTS.map((entry) => entry.id),
    ['A', 'B', 'C', 'D', 'E', 'F'],
  );

  for (const entry of COMPOSITION_SECURITY_INVARIANTS) {
    assert.ok(entry.statement.length > 40, `${entry.id} needs a real statement`);
    assert.ok(entry.enforcedBy.length > 20, `${entry.id} needs a real enforcement note`);
  }
});

test('I-2 the composition is not exported from the module barrel', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const barrelPath = resolve(here, '../../../src/application/pharos-0x53/index.ts');
  const barrel = readFileSync(barrelPath, 'utf8');

  assert.equal(barrel.includes('policy-evaluation'), false);
});

test('I-3 no production module imports the composition', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const srcRoot = resolve(here, '../../..');

  // Enumerated explicitly rather than by walking the tree: a test that globs
  // would silently stop covering a file that was renamed.
  const productionFiles = [
    'src/guard.ts',
    'src/index.ts',
    'src/application/middleware.ts',
    'src/application/sponsor-service.ts',
    'src/application/pharos-0x53/index.ts',
  ];

  for (const relative of productionFiles) {
    const source = readFileSync(resolve(srcRoot, relative), 'utf8');
    assert.equal(
      source.includes('policy-evaluation'),
      false,
      `${relative} must not import the composition`,
    );
  }
});

test('I-4 the composition does not import the guard module for anything but evaluation', async () => {
  const code = stripComments(readCompositionSource());

  // `validatePolicy` and the options type are the only guard symbols referenced
  // by the evaluation path.
  const guardSymbols = ['validatePolicy', 'PolicyEvaluationOptions'];
  for (const symbol of guardSymbols) {
    assert.ok(code.includes(symbol), `expected the composition to use ${symbol}`);
  }

  /*
   * R12.3i (W1-4): `isPolicyConclusive` is now deliberately imported.
   *
   * The original assertion forbade it because the composition was meant to hand
   * back the engine's verdict without forming any opinion about it. That is still
   * true of the evaluation path: `evaluatePolicyForEnvelope`/`...Pinned` return
   * the verdict unmodified, and nothing in the composition reads a blocking or
   * advisory field to second-guess it.
   *
   * The one legitimate use is `isCompositionApproved`, which must answer the
   * authorisation question using the engine's OWN predicate rather than a
   * re-implementation that could drift. Re-implementing `conclusive && passed`
   * locally is the riskier option, so the import is required, not optional.
   *
   * The prohibition that still matters — and is asserted here — is that the
   * composition must not reach for the guard's *diagnostic* helpers or for
   * protocol validation. Those would let it reinterpret or re-derive a verdict.
   */
  for (const forbidden of [
    'extractSenderFromTx',
    'extractTarget',
    'describePolicyBlock',
    'validateProtocol',
  ]) {
    assert.equal(
      code.includes(forbidden),
      false,
      `the composition must not reach into guard internals: ${forbidden}`,
    );
  }

  // `isPolicyConclusive` may appear only inside the approval predicate.
  const occurrences = [...code.matchAll(/isPolicyConclusive/g)].length;
  assert.ok(occurrences >= 1, 'the approval predicate must use the engine predicate');
  assert.equal(
    /(?:function\s+)?evaluatePolicyForEnvelope[\s\S]*?isPolicyConclusive/.test(
      code.slice(0, code.indexOf('isCompositionApproved')),
    ),
    false,
    'the evaluation path must not consult the approval predicate',
  );
});

test('I-5 SENDER_ALLOWLIST stays non-operational without a verification result', async () => {
  // The pre-R10 behaviour is intact: an unevaluated sender allowlist is
  // INDETERMINATE when no verifiedSender is supplied. This revision does not
  // change that — it only proves the composition supplies one when it has one.
  const view = toLegacyPolicyView(decodeNativeSponsoredTransaction(SPEC_ENVELOPE));
  const withoutIdentity = validatePolicy(view, SENDER_ALLOWLIST_REAL);

  assert.equal(withoutIdentity.ruleResults[0].status, 'INDETERMINATE');
  assert.equal(withoutIdentity.passed, false);
  assert.equal(withoutIdentity.conclusive, false);

  // With the composed identity, the same rule has an answer.
  const composed = await evaluatePolicyForEnvelope(SPEC_ENVELOPE, SENDER_ALLOWLIST_REAL);
  assert.equal(composed.outcome, 'POLICY_EVALUATED');
  if (composed.outcome !== 'POLICY_EVALUATED') return;
  assert.equal(composed.policy.ruleResults[0].status, 'PASS');
});

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

function readCompositionSource(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(here, '../../../src/application/pharos-0x53/policy-evaluation.ts'), 'utf8');
}

/** JSON with BigInt support, for structural snapshots. */
function serialize(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === 'bigint' ? `${item.toString()}n` : item,
  );
}

/**
 * Strip block and line comments so source-level assertions test CODE, not prose.
 *
 * Necessary because this module's documentation deliberately names the things it
 * does not do ("never calls recoverSender", "no decoder"), and scanning raw
 * source would produce false positives.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/\s.*$/gm, '');
}
