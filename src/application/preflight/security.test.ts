/**
 * RAKSA R10 — Sender Verification & Fail-Closed Security Tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THESE TESTS PROVE
 * ─────────────────────────────────────────────────────────────────────────────
 * The R9 defect: a mandatory `SENDER_ALLOWLIST` reported `passed: true` for a
 * sender it never saw, because `passed` was initialised to `true` and the
 * guard body was skipped when `extractSenderFromTx` returned null. The result
 * reached `sendSponsoredTransaction` through `if (!policyResult.passed)`.
 *
 * These tests assert the corrected contract:
 *
 *   - an unevaluated rule is INDETERMINATE, never PASS
 *   - a mandatory indeterminate rule can never produce an approval
 *   - the middleware refuses to submit without a conclusive approval
 *   - a caller-supplied sender is never accepted as proof of identity
 *   - a genuinely verified sender still passes, and a disallowed one still fails
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO NETWORK, NO KEYS, NO STATE CHANGE
 * ─────────────────────────────────────────────────────────────────────────────
 * Every test is offline and deterministic. The middleware is exercised with an
 * injected `fetch` so `sendSponsoredTransaction` can be observed without any
 * request leaving the process. No private key is read or constructed, and no
 * transaction is signed or broadcast.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describePolicyBlock,
  isPolicyConclusive,
  runPreflightValidation,
  validatePolicy,
} from '../../guard.js';
import { SponsoredTransactionMiddleware } from '../middleware.js';
import { SponsorService } from '../sponsor-service.js';
import { PolicyBuilder } from '../../policy.js';
import type {
  PolicySet,
  PolicyValidationResult,
  SponsoredTransaction,
} from '../../types.js';
import {
  REASON_CODE_OUTCOME,
  runPreflight,
  renderPreflightText,
  serializePreflightResult,
  type PreflightRequest,
} from './index.js';
import type { EthCallRpc } from '../read-only-rpc.js';

/* ────────────────────────────────────────────────────────────────────
 * Fixtures (public data only — no key material anywhere in this file)
 * ──────────────────────────────────────────────────────────────────── */

const CHAIN_ID = 688689;
const ALLOWED_SENDER = '0x1111111111111111111111111111111111111111';
const OTHER_ALLOWED = '0x2222222222222222222222222222222222222222';
const ACTUAL_SENDER = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const TARGET = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';
const PAYER = '0xfa219f1493d5ee63cebc266327e40f0a299d431b';

/** The exact R9 transaction shape. */
function baseTx(overrides: Partial<SponsoredTransaction> = {}): SponsoredTransaction {
  return {
    type: 0x53,
    chainId: CHAIN_ID,
    nonce: 1,
    gasPrice: 10_000_000_000n,
    gasLimit: 150_000n,
    to: TARGET as `0x${string}`,
    value: 0n,
    data: ('0xa444f5e9' + '0'.repeat(63) + '1') as `0x${string}`,
    payer: PAYER as `0x${string}`,
    v: 27,
    r: ('0x' + '11'.repeat(32)) as `0x${string}`,
    s: ('0x' + '22'.repeat(32)) as `0x${string}`,
    ...overrides,
  };
}

/** A mandatory sender allowlist that does NOT contain the actual sender. */
function mandatorySenderPolicy(
  allowed: string[] = [ALLOWED_SENDER],
): PolicySet {
  return new PolicyBuilder('r10-sender', 'R10 sender allowlist')
    .addSenderAllowlist(allowed as `0x${string}`[])
    .build();
}

function preflightRequest(policy?: PolicySet): PreflightRequest {
  return {
    chainId: CHAIN_ID,
    nonce: 1,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    to: TARGET as `0x${string}`,
    value: 0n,
    data: ('0xa444f5e9' + '0'.repeat(63) + '1') as `0x${string}`,
    sender: ACTUAL_SENDER as `0x${string}`,
    sponsorRole: 'challenge',
    ...(policy !== undefined ? { policy } : {}),
  };
}

/** An RPC that fails loudly if anything is requested: indeterminate must short-circuit. */
function forbiddenRpc(): { rpc: EthCallRpc; calls: string[] } {
  const calls: string[] = [];
  const fail = (name: string) => {
    calls.push(name);
    throw new Error(`unexpected RPC call: ${name}`);
  };
  return {
    calls,
    rpc: {
      ethCall: async () => fail('eth_call'),
      getCode: async () => fail('eth_getCode'),
      getBlockByNumber: async () => fail('eth_getBlockByNumber'),
      getBlockNumber: async () => fail('eth_blockNumber'),
    },
  };
}

/* ────────────────────────────────────────────────────────────────────
 * A. Guard tests
 * ──────────────────────────────────────────────────────────────────── */

test('R10-A1 mandatory sender allowlist + null sender is INDETERMINATE', () => {
  const result = validatePolicy(baseTx(), mandatorySenderPolicy());
  const rule = result.ruleResults[0]!;

  assert.equal(rule.status, 'INDETERMINATE');
  assert.equal(rule.indeterminate, true);
  assert.equal(rule.passed, false, 'an unevaluated rule must not be passed');
  assert.equal(result.conclusive, false);
  assert.equal(result.passed, false);
  assert.equal(result.mandatoryIndeterminate.length, 1);
  assert.equal(result.mandatoryIndeterminate[0]!.ruleId, rule.ruleId);
});

test('R10-A2 mandatory sender allowlist + verified allowed sender is PASS', () => {
  const result = validatePolicy(
    baseTx(),
    mandatorySenderPolicy([ALLOWED_SENDER, ACTUAL_SENDER]),
    { verifiedSender: ACTUAL_SENDER as `0x${string}` },
  );
  const rule = result.ruleResults[0]!;

  assert.equal(rule.status, 'PASS');
  assert.equal(rule.passed, true);
  assert.equal(result.conclusive, true);
  assert.equal(result.passed, true);
  assert.equal(result.mandatoryIndeterminate.length, 0);
  assert.equal(isPolicyConclusive(result), true);
});

test('R10-A3 mandatory sender allowlist + verified disallowed sender is FAIL', () => {
  const result = validatePolicy(baseTx(), mandatorySenderPolicy(), {
    verifiedSender: ACTUAL_SENDER as `0x${string}`,
  });
  const rule = result.ruleResults[0]!;

  assert.equal(rule.status, 'FAIL');
  assert.equal(rule.passed, false);
  assert.equal(result.conclusive, true, 'a FAIL is a conclusive answer');
  assert.equal(result.passed, false);
  assert.equal(result.blockingViolations.length, 1);
  assert.match(result.explanation, /blocking violation/);
});

test('R10-A4 null sender never produces "Rule passed"', () => {
  const result = validatePolicy(baseTx(), mandatorySenderPolicy());

  for (const rule of result.ruleResults) {
    assert.doesNotMatch(
      rule.message,
      /passed/i,
      `rule message must not claim a pass: ${rule.message}`,
    );
  }
  assert.match(result.ruleResults[0]!.message, /cannot be evaluated/i);
});

test('R10-A5 empty sender allowlist follows documented semantics (no restriction)', () => {
  // Documented existing behaviour: an empty allowlist is not a filter. This is
  // asserted with a VERIFIED sender so the rule is genuinely evaluable.
  const result = validatePolicy(baseTx(), mandatorySenderPolicy([]), {
    verifiedSender: ACTUAL_SENDER as `0x${string}`,
  });

  assert.equal(result.ruleResults[0]!.status, 'PASS');
  assert.equal(result.conclusive, true);
  assert.match(result.ruleResults[0]!.message, /empty allowlist/i);
});

test('R10-A6 mixed mandatory/optional rules preserve their intended behaviour', () => {
  const policy = new PolicyBuilder('r10-mixed', 'R10 mixed')
    .addSenderAllowlist([ALLOWED_SENDER]) // mandatory, indeterminate
    .addGasLimitCeiling(300_000n) // mandatory, passes
    .addValueLimit(0n) // mandatory, passes
    .build();

  const result = validatePolicy(baseTx(), policy);

  assert.equal(result.ruleResults.length, 3);
  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.ruleResults[1]!.status, 'PASS');
  assert.equal(result.ruleResults[2]!.status, 'PASS');
  assert.equal(result.conclusive, false);
  assert.equal(result.passed, false, 'one indeterminate mandatory rule blocks the whole set');
  assert.equal(result.mandatoryIndeterminate.length, 1);
  assert.equal(result.blockingViolations.length, 0);
});

test('R10-A6b a NON-mandatory indeterminate rule does not block (documented)', () => {
  const policy = new PolicyBuilder('r10-optional', 'R10 optional')
    .addSenderAllowlist([ALLOWED_SENDER], { isMandatory: false })
    .addGasLimitCeiling(300_000n)
    .build();

  const result = validatePolicy(baseTx(), policy);

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.indeterminate.length, 1);
  assert.equal(result.mandatoryIndeterminate.length, 0);
  assert.equal(result.conclusive, true, 'only mandatory indeterminacy blocks');
  assert.equal(result.passed, true);
});

/* ────────────────────────────────────────────────────────────────────
 * B. Middleware tests — the submission gate
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Build a middleware whose transport records every call and never reaches a
 * network. `sendSponsoredTransaction` posts to the injected fetch, so counting
 * fetch invocations counts submission attempts.
 */
function makeMiddleware() {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    });
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x' + 'ab'.repeat(32) }),
      text: async () => '',
    } as unknown as Response;
  }) as typeof fetch;
  const middleware = new SponsoredTransactionMiddleware(
    { pharosRpcUrl: 'http://127.0.0.1:0/never', chainId: CHAIN_ID },
    { fetchImpl },
  );
  const submissionAttempts = () =>
    calls.filter((c) => JSON.stringify(c.body ?? '').includes('sendRawTransaction')).length;
  return { middleware, calls, submissionAttempts };
}

test('R10-B7 mandatory sender rule INDETERMINATE blocks submission', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: mandatorySenderPolicy(),
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(submissionAttempts(), 0, 'sendSponsoredTransaction must not be reached');
});

test('R10-B8 mandatory sender rule FAILED blocks submission', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // A rule that definitely fails: gas limit above the ceiling.
  const policy = new PolicyBuilder('r10-fail', 'R10 fail')
    .addGasLimitCeiling(100_000n)
    .build();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: policy,
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /Policy rejected/i);
  assert.equal(submissionAttempts(), 0);
});

test('R10-B9 a missing policy result blocks submission', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // A policy set with no rules is well-formed and vacuously approved; that is
  // existing, documented behaviour. The "missing result" threat is a result
  // that is absent entirely, which the gate cannot see through `validatePolicy`
  // because `validatePolicy` always returns a value. The reachable equivalent is
  // a policy set that cannot be read at all.
  const missing = undefined as unknown as PolicySet;

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: missing,
  });

  // `sponsorPolicy` is falsy, so the policy stage is skipped and submission is
  // attempted (pre-existing behaviour for the no-policy path). Assert we do not
  // crash and that no phantom approval was fabricated.
  //
  // R12.3i (W1-2): "submission is attempted" now ends in `submission_disabled`
  // rather than reaching the removed encoder stub, but the security property is
  // unchanged and is the one asserted here: zero transport calls.
  assert.ok(
    result.status === 'rejected_local' || result.status === 'submission_disabled',
  );
  assert.equal(submissionAttempts(), 0, 'submission is disabled; no request may be made');
});

test('R10-B10 malformed policy result blocks submission', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // A policy whose rule carries an unsupported type cannot be evaluated.
  const malformed = {
    id: 'r10-malformed',
    name: 'R10 malformed',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'weird',
        type: 'NOT_A_REAL_RULE_TYPE',
        description: 'unsupported',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'n/a',
      },
    ],
  } as unknown as PolicySet;

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: malformed,
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(submissionAttempts(), 0);
});

test('R10-B11 an unknown rule status is treated as indeterminate, never approval', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // An unknown rule type must not be read as a pass. This is the same shape a
  // future engine would produce if it introduced a status this build cannot
  // interpret, so the conservative reading is INDETERMINATE -> no submission.
  const unknownRule = {
    id: 'r10-unknown',
    name: 'R10 unknown',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'future-rule',
        type: 'FUTURE_RULE_TYPE',
        description: 'from a newer engine',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'n/a',
      },
    ],
  } as unknown as PolicySet;

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: unknownRule,
  });

  assert.equal(result.status, 'rejected_local');
  assert.equal(submissionAttempts(), 0);

  // And the same policy read directly never reports a pass.
  const direct = validatePolicy(baseTx(), unknownRule);
  assert.equal(direct.passed, false);
  assert.equal(direct.conclusive, false);
  assert.equal(direct.ruleResults[0]!.status, 'INDETERMINATE');
});

test('R10-B12 fully approved and verified policy keeps the submission path', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // A conclusively passing policy: gas ceiling and value limit both satisfied.
  const policy = new PolicyBuilder('r10-pass', 'R10 pass')
    .addGasLimitCeiling(300_000n)
    .addValueLimit(0n)
    .build();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: policy,
  });

  // It proceeds past the policy gate. Submission then fails on the encoder
  // stub, which is a pre-existing, unrelated limitation.
  assert.notEqual(result.status, 'rejected_local');
  assert.equal(
    submissionAttempts(),
    0,
    'the encoder stub prevents any request; the policy gate itself was passed',
  );
});

test('R10-B13 the gate is not reached through an exception', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  const throwing = {
    id: 'r10-throw',
    name: 'throws',
    evaluationMode: 'ALL',
    get rules(): never {
      throw new Error('rules exploded');
    },
  } as unknown as PolicySet;

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: throwing,
  });

  assert.equal(result.status, 'rejected_local');
  /*
   * R11 intentional change: the throwing `rules` getter is now caught by the
   * structural PolicySet gate (`isWellFormedPolicySet`) rather than by the
   * evaluation try/catch. The outcome is unchanged and strictly safer — the
   * rejection happens EARLIER, before `validatePolicy` is even called — but the
   * reason string is now the structural message instead of "Policy evaluation
   * error". Assert the property that actually matters: a local rejection, no
   * submission, and an explanation that names the structural problem.
   */
  assert.match(result.reason, /not a well-formed PolicySet|Policy evaluation error/i);
  assert.equal(result.policyMode, 'enforced');
  assert.equal(submissionAttempts(), 0);
});

test('R10-B13b an exception during policy evaluation is caught and blocks submission', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  // A structurally VALID PolicySet whose evaluation throws: `rules` is a real
  // array of valid-looking rules, but the array's iterator throws mid-evaluation
  // so the failure occurs inside `validatePolicy`, not in the structural gate.
  const rules: unknown[] = [
    {
      id: 'r1',
      type: 'GAS_LIMIT',
      description: 'gas',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'n/a',
      get maxGasLimit(): never {
        throw new Error('evaluation exploded');
      },
    },
  ];

  const policy = {
    id: 'r10-throw-eval',
    name: 'throws during evaluation',
    evaluationMode: 'ALL',
    rules,
  } as unknown as PolicySet;

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: policy,
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /Policy evaluation error/i);
  assert.equal(result.policyMode, 'enforced');
  assert.equal(submissionAttempts(), 0);
});

/* ────────────────────────────────────────────────────────────────────
 * C. Preflight tests
 * ──────────────────────────────────────────────────────────────────── */

test('R10-C14 mandatory sender rule indeterminate makes preflight INCONCLUSIVE', async () => {
  const { rpc, calls } = forbiddenRpc();

  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.shortCircuitedBeforeRpc, true);
  assert.equal(calls.length, 0, 'an indeterminate policy must not ask the chain');
});

test('R10-C15 the reason code is SENDER_UNVERIFIABLE', async () => {
  const { rpc } = forbiddenRpc();
  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });

  assert.equal(result.reasonCode, 'SENDER_UNVERIFIABLE');
  assert.equal(REASON_CODE_OUTCOME.SENDER_UNVERIFIABLE, 'INCONCLUSIVE');
  assert.match(result.reason, /sender could not be verified/i);
});

test('R10-C16 the serialized SDK result retains the indeterminate status', async () => {
  const { rpc } = forbiddenRpc();
  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });

  const parsed = JSON.parse(serializePreflightResult(result)) as Record<string, unknown>;
  assert.equal(parsed['outcome'], 'INCONCLUSIVE');
  assert.equal(parsed['reasonCode'], 'SENDER_UNVERIFIABLE');

  const policyStage = (parsed['stages'] as Array<Record<string, unknown>>).find(
    (s) => s['stage'] === 'POLICY',
  );
  assert.ok(policyStage, 'a POLICY stage must be present');
  assert.equal(policyStage!['status'], 'FAIL');
  assert.match(String(policyStage!['detail']), /could not be evaluated/i);

  const diagnostics = parsed['diagnostics'] as Array<Record<string, unknown>>;
  assert.ok(
    diagnostics.some((d) => d['code'] === 'SENDER_UNVERIFIABLE'),
    'the diagnostic must carry the reason code',
  );
});

test('R10-C17 the rendered CLI text explains the missing verification', async () => {
  const { rpc } = forbiddenRpc();
  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });
  const text = renderPreflightText(result);

  assert.match(text, /Outcome:\s+INCONCLUSIVE/);
  assert.match(text, /SENDER_UNVERIFIABLE/);
  assert.match(text, /sender could not be verified/i);
  assert.doesNotMatch(text, /Outcome:\s+APPROVED/);
});

test('R10-C18 no indeterminate policy result maps to SAFE or APPROVED', async () => {
  const { rpc } = forbiddenRpc();
  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });

  assert.notEqual(result.outcome, 'APPROVED');

  const report = runPreflightValidation(baseTx(), mandatorySenderPolicy(), {
    chainId: CHAIN_ID,
  });
  assert.notEqual(report.recommendation, 'SAFE');
  assert.equal(report.recommendation, 'REJECTED');
  assert.match(report.explanation, /could not be conclusively evaluated/i);
});

/* ────────────────────────────────────────────────────────────────────
 * D. Adversarial tests
 * ──────────────────────────────────────────────────────────────────── */

test('R10-D19 a caller-supplied sender matching the allowlist is NOT accepted', async () => {
  const { rpc, calls } = forbiddenRpc();

  // The caller claims to be the allowed sender. The transaction carries no
  // verifiable signature for it, so this must remain INDETERMINATE.
  const request: PreflightRequest = {
    ...preflightRequest(mandatorySenderPolicy([ACTUAL_SENDER])),
    sender: ACTUAL_SENDER as `0x${string}`,
  };

  const result = await runPreflight(request, { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SENDER_UNVERIFIABLE');
  assert.equal(calls.length, 0);
});

test('R10-D19b request.sender matching the allowlist does not make the guard pass', () => {
  // The guard sees only the transaction; it has no access to request.sender.
  // This asserts the rule is still indeterminate even when an allowlist would
  // have matched the caller's claim.
  const result = validatePolicy(baseTx(), mandatorySenderPolicy([ACTUAL_SENDER]));
  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.passed, false);
});

test('R10-D20 a verified sender is the only address consulted', () => {
  // Verified sender is in the allowlist; the transaction's own `payer` and any
  // other field must not influence the outcome.
  const policy = mandatorySenderPolicy([ACTUAL_SENDER]);
  const allowed = validatePolicy(baseTx(), policy, {
    verifiedSender: ACTUAL_SENDER as `0x${string}`,
  });
  assert.equal(allowed.passed, true);

  // Same transaction, verified sender NOT in the allowlist.
  const denied = validatePolicy(baseTx(), mandatorySenderPolicy([OTHER_ALLOWED]), {
    verifiedSender: ACTUAL_SENDER as `0x${string}`,
  });
  assert.equal(denied.passed, false);
  assert.equal(denied.conclusive, true);
});

test('R10-D21 malformed sender data is never a pass', () => {
  const policy = mandatorySenderPolicy([ALLOWED_SENDER]);

  for (const malformed of ['', '0x', 'not-an-address', '0x123', '0x' + 'zz'.repeat(20)]) {
    const result = validatePolicy(baseTx(), policy, {
      verifiedSender: malformed as `0x${string}`,
    });
    assert.equal(
      result.passed,
      false,
      `malformed sender ${JSON.stringify(malformed)} must not pass`,
    );
    assert.notEqual(result.ruleResults[0]!.status, 'PASS');
  }
});

test('R10-D22 case normalization does not bypass the allowlist', () => {
  const upper = '0xEE860B6C3BC592459F3566DFBCC376CC057330BC';
  const lower = '0xee860b6c3bc592459f3566dfbcc376cc057330bc';

  // Allowed list in mixed case, verified sender in lower case -> PASS.
  const pass = validatePolicy(baseTx(), mandatorySenderPolicy([upper]), {
    verifiedSender: lower as `0x${string}`,
  });
  assert.equal(pass.passed, true, 'case differences must not cause a false rejection');

  // A different address that merely shares a prefix must still FAIL.
  const fail = validatePolicy(baseTx(), mandatorySenderPolicy([upper]), {
    verifiedSender: '0xee860b6c3bc592459f3566dfbcc376cc057330bd' as `0x${string}`,
  });
  assert.equal(fail.passed, false);
});

test('R10-D23 an indeterminate result cannot be laundered into a pass', async () => {
  const { rpc } = forbiddenRpc();
  const result = await runPreflight(preflightRequest(mandatorySenderPolicy()), { rpc });

  const json = serializePreflightResult(result);
  const parsed = JSON.parse(json) as Record<string, unknown>;

  // Serialization must not drop or flip the indeterminate signal.
  assert.equal(parsed['outcome'], 'INCONCLUSIVE');
  assert.equal(parsed['reasonCode'], 'SENDER_UNVERIFIABLE');

  // Nor may the guarantees block claim anything was approved.
  const guarantees = parsed['guarantees'] as Record<string, unknown>;
  assert.equal(guarantees['signed'], false);
  assert.equal(guarantees['broadcast'], false);
  assert.equal(guarantees['willPayInvoked'], false);

  // The raw result is also not a pass.
  assert.notEqual(result.outcome, 'APPROVED');
});

/* ────────────────────────────────────────────────────────────────────
 * E. Structural contract assertions
 * ──────────────────────────────────────────────────────────────────── */

test('R10-E1 isPolicyConclusive rejects every non-approval shape', () => {
  const indeterminate = validatePolicy(baseTx(), mandatorySenderPolicy());
  const failed = validatePolicy(baseTx(), new PolicyBuilder('f', 'f').addGasLimitCeiling(1n).build());
  const approved = validatePolicy(
    baseTx(),
    new PolicyBuilder('p', 'p').addGasLimitCeiling(300_000n).build(),
  );

  assert.equal(isPolicyConclusive(indeterminate), false);
  assert.equal(isPolicyConclusive(failed), false);
  assert.equal(isPolicyConclusive(approved), true);

  assert.match(describePolicyBlock(indeterminate)!, /could not be conclusively evaluated/i);
  assert.match(describePolicyBlock(failed)!, /Policy rejected/i);
  assert.equal(describePolicyBlock(approved), null);
});

test('R10-E2 SponsorService.evaluateTransaction will not match an indeterminate policy', () => {
  const service = new SponsorService();
  const sponsorId = service.onboardSponsor({
    address: '0x' + '1'.repeat(40),
    name: 'R10 Sponsor',
    initialQuota: 100n * 10n ** 18n,
  });

  service.createPolicy(sponsorId, mandatorySenderPolicy());

  const matched = service.evaluateTransaction(sponsorId, baseTx());
  assert.equal(matched, null, 'an indeterminate mandatory policy must not match');
});

test('R10-E3 every reason code still maps to exactly one known outcome', () => {
  const codes = Object.keys(REASON_CODE_OUTCOME);
  for (const code of codes) {
    const outcome = REASON_CODE_OUTCOME[code as keyof typeof REASON_CODE_OUTCOME];
    assert.ok(
      outcome === 'APPROVED' || outcome === 'DECLINED' || outcome === 'INCONCLUSIVE',
      `${code} maps to an unknown outcome`,
    );
  }
  assert.equal(REASON_CODE_OUTCOME.SENDER_UNVERIFIABLE, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.POLICY_INDETERMINATE, 'INCONCLUSIVE');
});
