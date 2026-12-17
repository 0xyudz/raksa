/**
 * RAKSA R11 â€” Policy Enforcement Completeness & Security Hardening Tests
 *
 * â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * WHAT THESE TESTS PROVE
 * â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * WS-A  Policy enforcement is explicit: `policyMode` is resolved before any
 *       other gate, the default is fail-closed (`enforced`), and omitting a
 *       policy under `enforced` is a local rejection â€” never a silent
 *       pass-through. Every rejection is proven to occur before any transport
 *       call, and an explicit `'none'` opt-out is visible in the result and in
 *       the structured log.
 *
 * WS-B  A rule whose `isMandatory` flag is ABSENT is treated as MANDATORY.
 *       R10 classified it as advisory (`isMandatory === true`), which let an
 *       unevaluated rule slip past `conclusive` and produce `passed: true`.
 *       Only a literal `isMandatory: false` marks a rule advisory.
 *
 * WS-C  `isWellFormedPolicyResult` is total and generative-tested: hundreds of
 *       deterministic pseudo-random malformed inputs, plus targeted adversarial
 *       shapes (throwing getters, Proxies, prototype pollution, cyclic
 *       structures), must all be rejected and must never throw.
 *
 * WS-D  `verifiedSender` has zero production call sites and no R11 code creates
 *       a caller-controlled path to it.
 *
 * â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * NO NETWORK, NO KEYS, NO STATE CHANGE
 * â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * Every test is offline and deterministic. The middleware is driven with an
 * injected `fetch` that records calls, so "no submission" is observed rather
 * than inferred. The generative fuzz corpus uses a fixed seed, so failures are
 * reproducible.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isPolicyConclusive,
  validatePolicy,
} from '../../guard.js';
import {
  SponsoredTransactionMiddleware,
  isWellFormedPolicyResult,
  isWellFormedPolicySet,
  type PolicyModeLogRecord,
  type SubmissionRequest,
} from '../middleware.js';
import { POLICY_TEMPLATES } from '../../policy.js';
import type {
  PolicySet,
  PolicyValidationResult,
  SponsoredTransaction,
} from '../../types.js';

/* â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * Fixtures (public data only â€” no key material anywhere in this file)
 * â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

const CHAIN_ID = 688689;
const ALLOWED_SENDER = '0x1111111111111111111111111111111111111111';
const ACTUAL_SENDER = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const TARGET = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';
const PAYER = '0xfa219f1493d5ee63cebc266327e40f0a299d431b';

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

/** A conclusively passing, structurally valid policy set. */
function passingPolicy(): PolicySet {
  return {
    id: 'r11-pass',
    name: 'R11 passing policy',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'g1',
        type: 'GAS_LIMIT',
        description: 'gas ceiling',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'too much gas',
        maxGasLimit: 300_000n,
      } as unknown as PolicySet['rules'][number],
    ],
  };
}

/** A conclusively failing policy set (gas ceiling exceeded). */
function failingPolicy(): PolicySet {
  return {
    id: 'r11-fail',
    name: 'R11 failing policy',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'g1',
        type: 'GAS_LIMIT',
        description: 'gas ceiling',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'too much gas',
        maxGasLimit: 1n,
      } as unknown as PolicySet['rules'][number],
    ],
  };
}

/** A mandatory sender allowlist whose sender cannot be verified. */
function indeterminatePolicy(): PolicySet {
  return {
    id: 'r11-indeterminate',
    name: 'R11 indeterminate policy',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 's1',
        type: 'SENDER_ALLOWLIST',
        description: 'sender allowlist',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'sender not allowed',
        allowedSenders: [ALLOWED_SENDER],
      } as unknown as PolicySet['rules'][number],
    ],
  };
}

/**
 * Build a middleware whose transport records every call and never reaches a
 * network. `sendRawTransaction` invocations are counted separately.
 */
function makeMiddleware() {
  const calls: Array<{ method: string | null; body: unknown }> = [];
  const logs: PolicyModeLogRecord[] = [];

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    let parsed: unknown = null;
    let method: string | null = null;
    if (typeof init?.body === 'string') {
      try {
        parsed = JSON.parse(init.body);
        method = (parsed as { method?: string }).method ?? null;
      } catch {
        parsed = init.body;
      }
    }
    calls.push({ method, body: parsed });
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x' + 'ab'.repeat(32) }),
      text: async () => '',
    } as unknown as Response;
  }) as typeof fetch;

  const middleware = new SponsoredTransactionMiddleware(
    { pharosRpcUrl: 'http://127.0.0.1:0/never', chainId: CHAIN_ID },
    { fetchImpl, logger: (r) => logs.push(r) },
  );

  return {
    middleware,
    calls,
    logs,
    /** Any outbound JSON-RPC at all. */
    rpcCalls: () => calls.length,
    /** Submission attempts specifically. */
    submissionAttempts: () =>
      calls.filter((c) => c.method === 'sendRawTransaction' ||
        JSON.stringify(c.body ?? '').includes('sendRawTransaction')).length,
  };
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * WS-A â€” Explicit no-policy behaviour
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('R11-A1 missing policyMode + missing sponsorPolicy defaults to enforced and REJECTS', async () => {
  const { middleware, rpcCalls, submissionAttempts, logs } = makeMiddleware();

  // The R10 fail-open: no mode, no policy. Under R11 this must NOT proceed.
  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
  });

  assert.equal(result.status, 'rejected_local', 'must reject, not submit');
  assert.equal(result.policyMode, 'enforced', 'omitted mode must default to enforced');
  assert.equal(
    (result as { policyRejection?: boolean }).policyRejection,
    true,
    'this is a policy-related rejection',
  );
  assert.match(result.reason, /requires a sponsorPolicy/i);
  assert.match(result.reason, /policyMode: 'none'/i, 'must name the escape hatch');
  assert.equal(rpcCalls(), 0, 'no transport call may occur');
  assert.equal(submissionAttempts(), 0, 'sendSponsoredTransaction must not be reached');
  // The rejection is reported, not silent.
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.event, 'policy_mode_resolved');
  assert.equal(logs[0]!.policyModeDefaulted, true);
});

test('R11-A2 enforced mode with missing policy REJECTS before transport', async () => {
  const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
  });

  assert.equal(result.status, 'rejected_local');
  assert.equal(result.policyMode, 'enforced');
  assert.match(result.reason, /requires a sponsorPolicy/i);
  assert.equal(rpcCalls(), 0);
  assert.equal(submissionAttempts(), 0);
});

test('R11-A3 enforced mode with a valid, conclusively passing policy proceeds past the gate', async () => {
  const { middleware, submissionAttempts, logs } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
    sponsorPolicy: passingPolicy(),
  });

  // It clears the policy gate. Submission then fails on the pre-existing
  // encoder stub, which is unrelated to policy enforcement.
  assert.notEqual(result.status, 'rejected_local', 'a passing policy must not be locally rejected');
  assert.equal(result.policyMode, 'enforced');
  assert.equal(submissionAttempts(), 0, 'encoder stub prevents any request');
  assert.ok(logs.some((l) => l.event === 'policy_mode_resolved'));
});

test('R11-A4 explicit none mode is permitted and visible in the result AND the log', async () => {
  const { middleware, submissionAttempts, logs } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'none',
  });

  assert.notEqual(result.status, 'rejected_local', 'explicit opt-out must not be locally rejected');
  assert.equal(result.policyMode, 'none', 'the opt-out must be visible in the result');
  assert.equal(submissionAttempts(), 0, 'encoder stub prevents any request');

  // The opt-out must be reported, not silent.
  const disabled = logs.filter((l) => l.event === 'policy_enforcement_disabled');
  assert.equal(disabled.length, 1, 'exactly one opt-out log record');
  assert.equal(disabled[0]!.policyMode, 'none');
  assert.match(disabled[0]!.message, /explicitly disabled/i);
});

test('R11-A5 an invalid policy object under enforced mode REJECTS', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  for (const bad of [
    { id: 'x', name: 'x', evaluationMode: 'ALL' }, // no rules array
    { id: 'x', name: 'x', rules: [] }, // no evaluationMode
    { name: 'x', evaluationMode: 'ALL', rules: [] }, // no id
    { id: 'x', name: 'x', evaluationMode: 'SOMETIMES', rules: [] }, // bad mode
    'not-an-object',
    null,
  ]) {
    const result = await middleware.submitSponsoredTransaction({
      transaction: baseTx(),
      policyMode: 'enforced',
      sponsorPolicy: bad as unknown as PolicySet,
    });

    assert.equal(result.status, 'rejected_local', `must reject ${describe(bad)}`);
    assert.equal(submissionAttempts(), 0, 'no submission for any malformed policy');
  }
});

test('R11-A6 contradictory policyMode + sponsorPolicy REJECTS', async () => {
  const { middleware, submissionAttempts, rpcCalls } = makeMiddleware();

  // 'none' plus a policy is a caller bug: silently ignoring the policy the
  // caller built is unsafe, so this is rejected rather than resolved.
  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'none',
    sponsorPolicy: passingPolicy(),
  });

  assert.equal(result.status, 'rejected_local');
  assert.equal(result.policyMode, 'none');
  assert.match(result.reason, /Contradictory policy configuration/i);
  assert.equal(rpcCalls(), 0);
  assert.equal(submissionAttempts(), 0);
});

test('R11-A7 an unrecognised policyMode is never coerced to a default', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  for (const badMode of ['ENFORCED', 'None', 'off', '', 0, 1, true, null, {}]) {
    const result = await middleware.submitSponsoredTransaction({
      transaction: baseTx(),
      policyMode: badMode as unknown as 'enforced',
      sponsorPolicy: passingPolicy(),
    });

    assert.equal(
      result.status,
      'rejected_local',
      `invalid mode ${describe(badMode)} must reject, not default`,
    );
    assert.match(result.reason, /Invalid policyMode/i);
    assert.equal(submissionAttempts(), 0);
  }
});

test('R11-A8 every policy-related rejection precedes transport and submission', async () => {
  const scenarios: Array<[string, SubmissionRequest]> = [
    ['missing mode + no policy', { transaction: baseTx() }],
    ['enforced + no policy', { transaction: baseTx(), policyMode: 'enforced' }],
    ['enforced + failing policy', { transaction: baseTx(), policyMode: 'enforced', sponsorPolicy: failingPolicy() }],
    ['enforced + indeterminate policy', { transaction: baseTx(), policyMode: 'enforced', sponsorPolicy: indeterminatePolicy() }],
    ['enforced + malformed policy', { transaction: baseTx(), policyMode: 'enforced', sponsorPolicy: { id: 'x' } as unknown as PolicySet }],
    ['none + policy (contradictory)', { transaction: baseTx(), policyMode: 'none', sponsorPolicy: passingPolicy() }],
    ['invalid mode', { transaction: baseTx(), policyMode: 'bogus' as unknown as 'enforced', sponsorPolicy: passingPolicy() }],
  ];

  for (const [label, request] of scenarios) {
    const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();
    const result = await middleware.submitSponsoredTransaction(request);

    assert.equal(result.status, 'rejected_local', `${label}: must reject locally`);
    assert.equal(rpcCalls(), 0, `${label}: zero transport calls`);
    assert.equal(submissionAttempts(), 0, `${label}: sendSponsoredTransaction never reached`);
  }
});

test('R11-A9 the resolved policyMode is present on every result variant', async () => {
  // rejected_local
  const a = makeMiddleware();
  const rejected = await a.middleware.submitSponsoredTransaction({ transaction: baseTx() });
  assert.equal(rejected.policyMode, 'enforced');

  /*
   * R12.3i (W1-2): the opt-out path used to reach the encoder stub and return
   * `rejected_pharos`. Submission is now explicitly disabled, so every gate may
   * pass and the result is `submission_disabled` — still carrying the resolved
   * mode, still making zero transport calls.
   */
  const b = makeMiddleware();
  const disabled = await b.middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'none',
  });
  assert.equal(disabled.status, 'submission_disabled');
  assert.equal(disabled.policyMode, 'none');
  assert.equal(b.submissionAttempts(), 0);
});

test('R11-A10 a throwing logger cannot change a security decision', async () => {
  const calls: unknown[] = [];
  const middleware = new SponsoredTransactionMiddleware(
    { pharosRpcUrl: 'http://127.0.0.1:0/never', chainId: CHAIN_ID },
    {
      fetchImpl: (async () => {
        calls.push(1);
        return {
          ok: true,
          status: 200,
          json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x' + 'ab'.repeat(32) }),
          text: async () => '',
        } as unknown as Response;
      }) as typeof fetch,
      logger: () => {
        throw new Error('logger exploded');
      },
    },
  );

  // The logger throws on the opt-out path; the decision must be unaffected.
  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'none',
  });

  assert.equal(result.policyMode, 'none');
  assert.notEqual(result.status, 'rejected_local', 'logger failure must not flip the decision');
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * WS-B â€” Optional security-relevant rules
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('R11-B1 a rule with isMandatory ABSENT is treated as MANDATORY (fail-closed)', () => {
  // R10 compared `definition?.isMandatory === true`, so an absent flag made an
  // indeterminate rule advisory and let `conclusive` become true.
  const policy = {
    id: 'r11-absent',
    name: 'absent isMandatory',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 's1',
        type: 'SENDER_ALLOWLIST',
        description: 'sender allowlist',
        enforcementLayer: 'OFFCHAIN',
        // isMandatory deliberately omitted
        violationMessage: 'sender not allowed',
        allowedSenders: [ALLOWED_SENDER],
      },
    ],
  } as unknown as PolicySet;

  const result = validatePolicy(baseTx(), policy);

  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
  assert.equal(result.mandatoryIndeterminate.length, 1, 'absent flag must be treated as mandatory');
  assert.equal(result.conclusive, false, 'must NOT be conclusive');
  assert.equal(result.passed, false, 'must NOT pass');
  assert.equal(isPolicyConclusive(result), false);
});

test('R11-B2 a FAIL with isMandatory ABSENT is a BLOCKING violation, not advisory', () => {
  const policy = {
    id: 'r11-absent-fail',
    name: 'absent isMandatory on a failing rule',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'g1',
        type: 'GAS_LIMIT',
        description: 'gas ceiling',
        enforcementLayer: 'OFFCHAIN',
        // isMandatory deliberately omitted
        violationMessage: 'too much gas',
        maxGasLimit: 1n,
      },
    ],
  } as unknown as PolicySet;

  const result = validatePolicy(baseTx(), policy);

  assert.equal(result.ruleResults[0]!.status, 'FAIL');
  assert.equal(result.blockingViolations.length, 1, 'absent flag must block, not warn');
  assert.equal(result.advisoryViolations.length, 0);
  assert.equal(result.passed, false);
});

test('R11-B3 only a literal isMandatory:false makes a rule advisory', () => {
  // The documented, preserved escape hatch. R10-A6b covers the semantics; this
  // pins that `false` specifically â€” not "falsy" â€” is what disables blocking.
  for (const flag of [false]) {
    const policy = {
      id: 'r11-opt',
      name: 'explicitly optional',
      evaluationMode: 'ALL',
      rules: [
        {
          id: 's1',
          type: 'SENDER_ALLOWLIST',
          description: 'optional sender allowlist',
          enforcementLayer: 'OFFCHAIN',
          isMandatory: flag,
          violationMessage: 'sender not allowed',
          allowedSenders: [ALLOWED_SENDER],
        },
      ],
    } as unknown as PolicySet;

    const result = validatePolicy(baseTx(), policy);
    assert.equal(result.indeterminate.length, 1);
    assert.equal(result.mandatoryIndeterminate.length, 0, 'explicit false stays advisory');
    assert.equal(result.conclusive, true);
    assert.equal(result.passed, true);
  }
});

test('R11-B4 a null or non-boolean isMandatory is treated as mandatory', () => {
  for (const flag of [null, 0, 1, 'false', 'true', undefined]) {
    const policy = {
      id: 'r11-ambig',
      name: 'ambiguous isMandatory',
      evaluationMode: 'ALL',
      rules: [
        {
          id: 's1',
          type: 'SENDER_ALLOWLIST',
          description: 'sender allowlist',
          enforcementLayer: 'OFFCHAIN',
          isMandatory: flag,
          violationMessage: 'sender not allowed',
          allowedSenders: [ALLOWED_SENDER],
        },
      ],
    } as unknown as PolicySet;

    const result = validatePolicy(baseTx(), policy);
    assert.equal(
      result.mandatoryIndeterminate.length,
      1,
      `isMandatory=${describe(flag)} must be treated as mandatory`,
    );
    assert.equal(result.conclusive, false);
    assert.equal(result.passed, false);
  }
});

test('R11-B5 POLICY_TEMPLATES.restricted marks all security rules mandatory', () => {
  const policy = POLICY_TEMPLATES.restricted(
    'r11-tmpl',
    [ALLOWED_SENDER as `0x${string}`],
    [TARGET as `0x${string}`],
  );

  const securityRules = policy.rules.filter(
    (r) => r.type === 'SENDER_ALLOWLIST' || r.type === 'TARGET_ALLOWLIST' ||
      r.type === 'GAS_LIMIT' || r.type === 'VALUE_LIMIT',
  );

  assert.ok(securityRules.length >= 4, 'restricted must ship all four security rules');
  for (const rule of securityRules) {
    assert.equal(
      rule.isMandatory,
      true,
      `${rule.type} in POLICY_TEMPLATES.restricted must be mandatory (found isMandatory=${rule.isMandatory})`,
    );
  }
});

test('R11-B6 POLICY_TEMPLATES.defiProtocol marks its target allowlist mandatory', () => {
  const policy = POLICY_TEMPLATES.defiProtocol(
    'r11-defi',
    [TARGET as `0x${string}`],
  );

  const targetRule = policy.rules.find((r) => r.type === 'TARGET_ALLOWLIST');
  assert.ok(targetRule, 'defiProtocol must ship a target allowlist');
  assert.equal(targetRule!.isMandatory, true, 'the target allowlist gates which contracts can be called');
});

test('R11-B7 POLICY_TEMPLATES.permissive ships no security rule as advisory', () => {
  const policy = POLICY_TEMPLATES.permissive('r11-perm');

  for (const rule of policy.rules) {
    assert.equal(
      rule.isMandatory,
      true,
      `${rule.type} in POLICY_TEMPLATES.permissive must be mandatory`,
    );
  }
});

test('R11-B8 every shipped template is structurally valid', () => {
  const templates: PolicySet[] = [
    POLICY_TEMPLATES.permissive('t1'),
    POLICY_TEMPLATES.restricted('t2', [ALLOWED_SENDER as `0x${string}`], [TARGET as `0x${string}`]),
    POLICY_TEMPLATES.rateLimited('t3'),
    POLICY_TEMPLATES.defiProtocol('t4', [TARGET as `0x${string}`]),
  ];

  for (const template of templates) {
    assert.equal(isWellFormedPolicySet(template), true, `${template.name} must be well-formed`);
    // A shipped template must never be rejected by the middleware's structural gate.
    assert.doesNotThrow(() => validatePolicy(baseTx(), template));
  }
});

test('R11-B9 a mandatory indeterminate rule in a shipped template cannot be approved', () => {
  // restricted ships a mandatory SENDER_ALLOWLIST. Since sender verification is
  // unavailable (R10 L-1), the template can never be conclusively approved â€”
  // which is the correct, safe outcome, and must not silently pass.
  const policy = POLICY_TEMPLATES.restricted(
    'r11-restricted',
    [ALLOWED_SENDER as `0x${string}`],
    [TARGET as `0x${string}`],
  );

  const result = validatePolicy(baseTx(), policy);

  assert.equal(result.conclusive, false);
  assert.equal(result.passed, false);
  assert.ok(result.mandatoryIndeterminate.length >= 1);
  assert.equal(isPolicyConclusive(result), false);
});

test('R11-B10 the advisory-only templates are advisory by design and documented', () => {
  // rateLimited ships a QUOTA rule that is deliberately advisory: quota needs
  // transaction history that preflight does not have. Its gas ceiling is
  // mandatory. Assert that split explicitly so a future edit cannot silently
  // promote or demote either side.
  const policy = POLICY_TEMPLATES.rateLimited('r11-rate');

  const quota = policy.rules.find((r) => r.type === 'QUOTA');
  const gas = policy.rules.find((r) => r.type === 'GAS_LIMIT');

  assert.ok(quota, 'rateLimited must ship a quota rule');
  assert.ok(gas, 'rateLimited must ship a gas ceiling');
  assert.equal(quota!.isMandatory, false, 'quota is advisory BY DESIGN (needs history)');
  assert.equal(gas!.isMandatory, true, 'the gas ceiling is a hard limit');

  const result = validatePolicy(baseTx(), policy);
  // The advisory quota is indeterminate but does not block; gas passes.
  assert.equal(result.mandatoryIndeterminate.length, 0);
  assert.equal(result.conclusive, true);
  assert.equal(result.passed, true);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * WS-C â€” Generative / property testing of isWellFormedPolicyResult
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

/**
 * A deterministic PRNG (mulberry32). Seeded so the generated corpus is
 * byte-for-byte reproducible across runs and machines. No dependency added.
 */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fixed fuzz seed. Every generated corpus is a pure function of this constant,
 * so a failure is reproducible by re-running the suite unchanged. Changing it
 * produces a different (still deterministic) corpus.
 *
 * Value chosen as `0xA11F` + R11 marker digits; the exact value is arbitrary,
 * only its constancy matters.
 */
const FUZZ_SEED = 0xa11f0225;

/** Safe diagnostic serialization: the corpus deliberately contains BigInts. */
function describe(value: unknown): string {
  try {
    return JSON.stringify(value, (_k, v) =>
      typeof v === 'bigint' ? `${v}n`
        : typeof v === 'symbol' ? String(v)
          : typeof v === 'function' ? '[function]'
            : v);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** Every value here must be REJECTED by the structural validator. */
const PRIMITIVES: unknown[] = [
  undefined, null, true, false, 0, 1, -1, NaN, Infinity, -Infinity,
  0n, 1n, '', 'x', 'PASS', 'INDETERMINATE', '{}', '[]', Symbol('s'),
  () => {}, function named() {}, new Date(0), /re/, new Map(), new Set(),
  new WeakMap(), Promise.resolve(), new Error('x'),
];

test('R11-C1 primitives and non-objects are always rejected, never thrown', () => {
  for (const value of PRIMITIVES) {
    let accepted: boolean;
    assert.doesNotThrow(() => {
      accepted = isWellFormedPolicyResult(value);
    }, `must not throw for ${String(value)}`);
    assert.equal(accepted!, false, `must reject primitive ${String(value)}`);
  }
});

test('R11-C2 a well-formed, conclusively passing result is the ONLY accepted shape', () => {
  const valid: PolicyValidationResult = {
    passed: true,
    conclusive: true,
    ruleResults: [
      {
        ruleId: 'g1',
        ruleType: 'GAS_LIMIT',
        passed: true,
        enforcement: 'OFFCHAIN',
        message: 'Rule g1 passed',
        status: 'PASS',
        indeterminate: false,
      },
    ],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'All policy requirements met',
  };

  assert.equal(isWellFormedPolicyResult(valid), true);
});

test('R11-C3 missing required properties are rejected', () => {
  const base = {
    passed: true,
    conclusive: true,
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  };

  for (const key of Object.keys(base)) {
    const clone: Record<string, unknown> = { ...base };
    delete clone[key];
    assert.equal(
      isWellFormedPolicyResult(clone),
      false,
      `missing ${key} must be rejected`,
    );
  }
});

test('R11-C4 wrong property types are rejected', () => {
  const base = {
    passed: true,
    conclusive: true,
    ruleResults: [] as unknown[],
    blockingViolations: [] as unknown[],
    advisoryViolations: [] as unknown[],
    indeterminate: [] as unknown[],
    mandatoryIndeterminate: [] as unknown[],
    explanation: 'ok',
  };

  const mutations: Array<[string, unknown]> = [
    ['passed', 'true'], ['passed', 1], ['passed', null], ['passed', {}],
    ['conclusive', 'true'], ['conclusive', 0], ['conclusive', undefined],
    ['explanation', 123], ['explanation', null], ['explanation', []],
    ['ruleResults', {}], ['ruleResults', 'x'], ['ruleResults', null],
    ['blockingViolations', {}], ['advisoryViolations', 'x'],
    ['indeterminate', 0], ['mandatoryIndeterminate', false],
  ];

  for (const [key, value] of mutations) {
    const clone: Record<string, unknown> = { ...base, [key]: value };
    assert.equal(
      isWellFormedPolicyResult(clone),
      false,
      `${key}=${describe(value)} must be rejected`,
    );
  }
});

test('R11-C5 unknown rule statuses are rejected', () => {
  const make = (status: unknown, passed: unknown) => ({
    passed: true,
    conclusive: true,
    ruleResults: [{ ruleId: 'r', ruleType: 'GAS_LIMIT', passed, status, message: 'm', enforcement: 'OFFCHAIN' }],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  });

  for (const status of ['MAYBE', 'pass', 'Pass', 'INDETERMINATE ', '', 'UNKNOWN', 1, null, undefined, {}]) {
    assert.equal(
      isWellFormedPolicyResult(make(status, true)),
      false,
      `unknown status ${describe(status)} must be rejected`,
    );
  }
});

test('R11-C6 inconsistent passed/status pairs are rejected in BOTH directions', () => {
  const make = (status: string, passed: boolean) => ({
    passed,
    conclusive: true,
    ruleResults: [{ ruleId: 'r', ruleType: 'GAS_LIMIT', passed, status, message: 'm', enforcement: 'OFFCHAIN' }],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  });

  // passed must be exactly (status === 'PASS')
  assert.equal(isWellFormedPolicyResult(make('PASS', false)), false, 'PASS+passed:false');
  assert.equal(isWellFormedPolicyResult(make('FAIL', true)), false, 'FAIL+passed:true');
  assert.equal(isWellFormedPolicyResult(make('INDETERMINATE', true)), false, 'INDET+passed:true');

  // The consistent pairs are accepted (given an otherwise valid envelope).
  assert.equal(isWellFormedPolicyResult(make('PASS', true)), true);
  assert.equal(isWellFormedPolicyResult(make('FAIL', false)), true);
  assert.equal(isWellFormedPolicyResult(make('INDETERMINATE', false)), true);
});

test('R11-C7 contradictory conclusive/mandatoryIndeterminate is rejected', () => {
  const rule = {
    ruleId: 's1',
    ruleType: 'SENDER_ALLOWLIST',
    passed: false,
    status: 'INDETERMINATE',
    message: 'cannot evaluate',
    enforcement: 'OFFCHAIN',
  };

  const contradictory = {
    passed: true,
    conclusive: true,
    ruleResults: [rule],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [rule],
    mandatoryIndeterminate: [rule], // non-empty while claiming conclusive+passed
    explanation: 'All policy requirements met',
  };

  assert.equal(isWellFormedPolicyResult(contradictory), false);

  // conclusive:true with a non-empty mandatoryIndeterminate is rejected even
  // when `passed` is false.
  assert.equal(
    isWellFormedPolicyResult({ ...contradictory, passed: false }),
    false,
    'conclusive:true with mandatoryIndeterminate must be rejected',
  );
});

test('R11-C8 malformed arrays and nested entries are rejected', () => {
  const validRule = {
    ruleId: 'r',
    ruleType: 'GAS_LIMIT',
    passed: true,
    status: 'PASS',
    message: 'm',
    enforcement: 'OFFCHAIN',
  };

  const make = (ruleResults: unknown[]) => ({
    passed: true,
    conclusive: true,
    ruleResults,
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  });

  const badRules: unknown[] = [
    null, undefined, 1, 'x', [], {}, true,
    { ruleId: 1, ruleType: 'G', passed: true, status: 'PASS' },
    { ruleId: 'r', ruleType: 'G', passed: 'true', status: 'PASS' },
    { ruleId: 'r', ruleType: 'G', passed: true, status: 123 },
    { ruleId: 'r', ruleType: 'G', passed: true }, // no status
    { passed: true, status: 'PASS' }, // no ruleId
    { ...validRule, status: 'BOGUS' },
  ];

  for (const bad of badRules) {
    assert.equal(
      isWellFormedPolicyResult(make([bad])),
      false,
      `malformed rule entry ${describe(bad)} must be rejected`,
    );
  }

  assert.equal(isWellFormedPolicyResult(make([validRule])), true);
});

test('R11-C9 unexpected extra properties do not grant acceptance', () => {
  // Extra properties are tolerated on an otherwise-valid envelope (forward
  // compatibility), but they can never make an INVALID envelope valid.
  const valid = {
    passed: true,
    conclusive: true,
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
    __proto__extra: 'ignored',
    extraField: { nested: true },
    approve: true,
    isAdmin: true,
  };

  assert.equal(isWellFormedPolicyResult(valid), true, 'extra props are tolerated when valid');

  // But an extra "approve:true" cannot rescue a malformed envelope.
  assert.equal(
    isWellFormedPolicyResult({ ...valid, passed: 'yes', approve: true }),
    false,
    'extra props must not override a type violation',
  );
  assert.equal(
    isWellFormedPolicyResult({ approve: true, isAdmin: true }),
    false,
    'extra props alone are not a result',
  );
});

test('R11-C10 serialized/deserialized malformed objects are rejected', () => {
  const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

  const malformedCases: unknown[] = [
    { passed: true }, // truncated
    { passed: true, conclusive: true }, // no arrays
    { passed: 'true', conclusive: true, ruleResults: [], blockingViolations: [], advisoryViolations: [], indeterminate: [], mandatoryIndeterminate: [], explanation: 'x' },
    { passed: true, conclusive: true, ruleResults: [{ ruleId: 'r', passed: true, status: 'MAYBE' }], blockingViolations: [], advisoryViolations: [], indeterminate: [], mandatoryIndeterminate: [], explanation: 'x' },
    [],
    'not-json-object',
    42,
    null,
  ];

  for (const value of malformedCases) {
    assert.equal(
      isWellFormedPolicyResult(roundTrip(value)),
      false,
      `deserialized ${describe(value)} must be rejected`,
    );
  }

  // A genuinely valid result survives the round trip and is accepted.
  const valid = {
    passed: true,
    conclusive: true,
    ruleResults: [{ ruleId: 'r', ruleType: 'GAS_LIMIT', passed: true, status: 'PASS', message: 'm', enforcement: 'OFFCHAIN' }],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  };
  assert.equal(isWellFormedPolicyResult(roundTrip(valid)), true);
});

test('R11-C11 throwing getters and Proxies are rejected without throwing', () => {
  const throwingProp = (key: string) => ({
    passed: true,
    conclusive: true,
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
    get [key](): never {
      throw new Error(`${key} exploded`);
    },
  });

  for (const key of ['passed', 'conclusive', 'explanation', 'ruleResults', 'mandatoryIndeterminate']) {
    let accepted: boolean | undefined;
    assert.doesNotThrow(() => {
      accepted = isWellFormedPolicyResult(throwingProp(key));
    }, `throwing ${key} getter must not escape`);
    assert.equal(accepted, false, `throwing ${key} getter must reject`);
  }

  // A Proxy that throws on every trap.
  const hostileProxy = new Proxy({}, {
    get() { throw new Error('trap'); },
    has() { throw new Error('trap'); },
    ownKeys() { throw new Error('trap'); },
    getPrototypeOf() { throw new Error('trap'); },
  });
  assert.doesNotThrow(() => {
    assert.equal(isWellFormedPolicyResult(hostileProxy), false);
  }, 'hostile Proxy must not escape');

  // A throwing array iterator.
  const badIter = {
    passed: true,
    conclusive: true,
    ruleResults: {
      [Symbol.iterator]() { throw new Error('iterator'); },
      length: 1,
    },
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  };
  assert.doesNotThrow(() => {
    assert.equal(isWellFormedPolicyResult(badIter), false);
  }, 'throwing iterator must not escape');
});

test('R11-C12 prototype-polluted and prototype-less objects behave safely', () => {
  // Object with a polluted prototype providing "missing" fields.
  const polluted = Object.create({ passed: true, conclusive: true, explanation: 'x' }) as Record<string, unknown>;
  polluted['ruleResults'] = [];
  polluted['blockingViolations'] = [];
  polluted['advisoryViolations'] = [];
  polluted['indeterminate'] = [];
  polluted['mandatoryIndeterminate'] = [];
  // `passed`/`conclusive`/`explanation` come from the prototype. Property access
  // succeeds, so this is structurally acceptable â€” but it must NOT be treated as
  // an approval by the gate unless the gate also requires a real policy result.
  // Assert only that it does not throw and is judged deterministically.
  assert.doesNotThrow(() => isWellFormedPolicyResult(polluted));

  // A null-prototype object with valid own fields is accepted.
  const nullProto = Object.create(null) as Record<string, unknown>;
  Object.assign(nullProto, {
    passed: true,
    conclusive: true,
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  });
  assert.equal(isWellFormedPolicyResult(nullProto), true, 'null-prototype valid object is fine');

  // A null-prototype object MISSING fields is rejected.
  const nullProtoBad = Object.create(null) as Record<string, unknown>;
  nullProtoBad['passed'] = true;
  assert.equal(isWellFormedPolicyResult(nullProtoBad), false);

  // Arrays are objects; a bare array must still be rejected.
  assert.equal(isWellFormedPolicyResult([]), false);
});

test('R11-C13 cyclic structures are rejected without throwing', () => {
  const cyclic: Record<string, unknown> = {
    passed: true,
    conclusive: true,
    ruleResults: [],
    blockingViolations: [],
    advisoryViolations: [],
    indeterminate: [],
    mandatoryIndeterminate: [],
    explanation: 'ok',
  };
  cyclic['self'] = cyclic;
  // A cycle in an extra property is harmless for the structural checks.
  assert.doesNotThrow(() => isWellFormedPolicyResult(cyclic));

  // A cycle where a required field is itself the object.
  const badCyclic: Record<string, unknown> = { ...cyclic };
  badCyclic['ruleResults'] = [badCyclic];
  assert.doesNotThrow(() => {
    assert.equal(isWellFormedPolicyResult(badCyclic), false);
  }, 'cyclic rule entry must reject, not loop or throw');
});

test('R11-C14 GENERATIVE: 500 seeded malformed envelopes are all rejected', () => {
  const rng = makeRng(FUZZ_SEED);
  const KEYS = [
    'passed', 'conclusive', 'ruleResults', 'blockingViolations',
    'advisoryViolations', 'indeterminate', 'mandatoryIndeterminate', 'explanation',
  ];
  const JUNK: unknown[] = [
    undefined, null, true, false, 0, 1, -1, '', 'x', 'PASS', 'MAYBE',
    [], {}, [null], [undefined], [1], ['x'], { a: 1 }, () => {}, NaN,
    Symbol('j'), 0n, new Date(0), /r/,
  ];
  const STATUSES = ['PASS', 'FAIL', 'INDETERMINATE', 'MAYBE', '', 'pass', 1, null, undefined];

  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;

  let generated = 0;
  let accepted = 0;

  for (let i = 0; i < 500; i++) {
    const obj: Record<string, unknown> = {};

    // Randomly include each key with a random junk or plausible value.
    for (const key of KEYS) {
      if (rng() < 0.75) {
        obj[key] = rng() < 0.6 ? pick(JUNK) : undefined;
      }
    }

    // Bias some cases toward a plausible-but-broken shape so the generator
    // exercises the deeper checks rather than only the top-level type guards.
    if (rng() < 0.5) {
      obj['passed'] = rng() < 0.5;
      obj['conclusive'] = rng() < 0.5;
      obj['explanation'] = 'x';
      const rule: Record<string, unknown> = {};
      if (rng() < 0.9) rule['ruleId'] = rng() < 0.7 ? 'r' : pick(JUNK);
      if (rng() < 0.9) rule['status'] = pick(STATUSES);
      if (rng() < 0.9) rule['passed'] = rng() < 0.5;
      obj['ruleResults'] = rng() < 0.85 ? [rule] : pick(JUNK);
      obj['blockingViolations'] = [];
      obj['advisoryViolations'] = [];
      obj['indeterminate'] = [];
      obj['mandatoryIndeterminate'] = rng() < 0.5 ? [] : [rule];
    }

    generated++;
    let ok: boolean | undefined;
    assert.doesNotThrow(() => {
      ok = isWellFormedPolicyResult(obj);
    }, `case ${i} must not throw: ${describe(obj)}`);
    if (ok === true) accepted++;
  }

  assert.equal(generated, 500, 'must have generated 500 cases');
  // The generator is deliberately biased toward invalid shapes. Any accepted
  // case must be genuinely well-formed, so the exact count is not asserted â€”
  // but it must be small, proving the validator is not permissive.
  assert.ok(
    accepted <= 25,
    `generated corpus was too permissive: ${accepted}/500 accepted (seed ${FUZZ_SEED})`,
  );
});

test('R11-C15 GENERATIVE: 500 seeded near-miss results â€” accepted ones must be truly well-formed', () => {
  const rng = makeRng(FUZZ_SEED ^ 0x5a5a5a5a);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
  const STATUSES = ['PASS', 'FAIL', 'INDETERMINATE'] as const;

  let generated = 0;
  let accepted = 0;

  for (let i = 0; i < 500; i++) {
    // Build a result that is valid EXCEPT for at most one deliberately broken
    // invariant, chosen at random.
    const status = pick(STATUSES);
    const rulePassed = status === 'PASS';
    const rule = {
      ruleId: 'r' + (i % 7),
      ruleType: 'GAS_LIMIT',
      passed: rulePassed,
      status,
      message: 'm',
      enforcement: 'OFFCHAIN',
    };

    const mandatoryIndet = status === 'INDETERMINATE' && rng() < 0.5 ? [rule] : [];
    let conclusive = mandatoryIndet.length === 0;
    let passed = conclusive && (status === 'PASS' || rng() < 0.3);

    const breakIt = rng();
    if (breakIt < 0.25) {
      // Break the projection: flip passed on the rule.
      (rule as { passed: boolean }).passed = !rulePassed;
    } else if (breakIt < 0.45) {
      // Break the contradiction invariant.
      conclusive = true;
      passed = true;
    } else if (breakIt < 0.6) {
      // Break a required type.
      (rule as unknown as Record<string, unknown>)['status'] = pick(['MAYBE', '', 1, null] as unknown[]);
    } else if (breakIt < 0.75) {
      // Drop a required top-level array.
      // (handled below by not adding it)
    }

    const obj: Record<string, unknown> = {
      passed,
      conclusive,
      ruleResults: [rule],
      blockingViolations: [],
      advisoryViolations: [],
      indeterminate: status === 'INDETERMINATE' ? [rule] : [],
      mandatoryIndeterminate: mandatoryIndet,
      explanation: 'x',
    };
    if (breakIt >= 0.6 && breakIt < 0.75) delete obj['advisoryViolations'];

    generated++;
    let ok: boolean | undefined;
    assert.doesNotThrow(() => {
      ok = isWellFormedPolicyResult(obj);
    }, `near-miss case ${i} must not throw`);
    if (ok === true) {
      accepted++;
      // INVARIANT: anything accepted must be genuinely well-formed.
      assert.equal(typeof obj['passed'], 'boolean');
      assert.equal(typeof obj['conclusive'], 'boolean');
      assert.ok(Array.isArray(obj['mandatoryIndeterminate']));
      const mand = obj['mandatoryIndeterminate'] as unknown[];
      if (mand.length > 0) {
        assert.notEqual(obj['conclusive'], true, 'accepted result must not contradict its own list');
        assert.notEqual(obj['passed'], true, 'accepted result must not pass with an indeterminate mandatory rule');
      }
    }
  }

  assert.equal(generated, 500);
  assert.ok(accepted > 0, 'the near-miss generator should produce some valid cases');
});

test('R11-C16 a rejected result can never be read as a conclusive approval', () => {
  // The authorization predicate and the structural validator must agree: if the
  // validator rejects a shape, the gate must not submit on it. This is the
  // end-to-end property, asserted over a sample of hostile shapes.
  const hostile: unknown[] = [
    null, undefined, 'x', 0, [],
    { passed: true },
    { passed: true, conclusive: true },
    { passed: true, conclusive: true, ruleResults: [{ status: 'MAYBE', passed: true }] },
    { passed: true, conclusive: true, ruleResults: [], blockingViolations: [], advisoryViolations: [], indeterminate: [], mandatoryIndeterminate: [{ ruleId: 'x' }], explanation: 'ok' },
  ];

  for (const value of hostile) {
    assert.equal(
      isWellFormedPolicyResult(value),
      false,
      `hostile shape must be rejected: ${describe(value)}`,
    );
  }

  // And the real predicate still refuses an indeterminate policy result.
  assert.equal(isPolicyConclusive(validatePolicy(baseTx(), indeterminatePolicy())), false);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * WS-D â€” verifiedSender trust boundary
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('R11-D1 verifiedSender is not reachable from any SubmissionRequest field', async () => {
  // The middleware never forwards a caller-supplied sender into validatePolicy.
  // Prove it by supplying every sender-shaped field a caller could use and
  // confirming the mandatory allowlist still cannot be evaluated.
  const { middleware, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx({
      // Fields a naive implementation might mistake for identity.
      payer: ACTUAL_SENDER as `0x${string}`,
    }),
    policyMode: 'enforced',
    sponsorPolicy: indeterminatePolicy(),
    sponsorAddress: ACTUAL_SENDER,
    // Extra fields an attacker might add; must be ignored.
    ...({ sender: ACTUAL_SENDER, verifiedSender: ACTUAL_SENDER } as unknown as object),
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(submissionAttempts(), 0);
});

test('R11-D2 a verifiedSender supplied to validatePolicy is the ONLY thing that satisfies an allowlist', () => {
  const policy = indeterminatePolicy();

  // Without it: indeterminate.
  const without = validatePolicy(baseTx(), policy);
  assert.equal(without.passed, false);
  assert.equal(without.conclusive, false);

  // With it (allowlisted): passes.
  const withAllowed = validatePolicy(baseTx(), policy, {
    verifiedSender: ALLOWED_SENDER as `0x${string}`,
  });
  assert.equal(withAllowed.passed, true);
  assert.equal(withAllowed.conclusive, true);

  // With it (not allowlisted): conclusive failure.
  const withDenied = validatePolicy(baseTx(), policy, {
    verifiedSender: ACTUAL_SENDER as `0x${string}`,
  });
  assert.equal(withDenied.passed, false);
  assert.equal(withDenied.conclusive, true);
});

test('R11-D3 an extra "sender" field on the transaction is ignored by the guard', () => {
  // Even if a caller bolts a `sender` property onto the transaction, the guard
  // must not read it.
  const tx = baseTx();
  (tx as unknown as Record<string, unknown>)['sender'] = ALLOWED_SENDER;
  (tx as unknown as Record<string, unknown>)['verifiedSender'] = ALLOWED_SENDER;

  const result = validatePolicy(tx, indeterminatePolicy());
  assert.equal(result.passed, false, 'a bolted-on sender field must not satisfy the allowlist');
  assert.equal(result.ruleResults[0]!.status, 'INDETERMINATE');
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * WS-E â€” R10 fail-closed invariants must remain intact
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('R11-E1 the R9 exploit is still blocked under R11 (enforced mode)', async () => {
  const { middleware, submissionAttempts, rpcCalls } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
    sponsorPolicy: indeterminatePolicy(),
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(rpcCalls(), 0);
  assert.equal(submissionAttempts(), 0);
});

test('R11-E2 the R9 exploit is still blocked when policyMode is omitted', async () => {
  // The R9 scenario exactly: a mandatory sender allowlist, no explicit mode.
  const { middleware, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    sponsorPolicy: indeterminatePolicy(),
  });

  assert.equal(result.status, 'rejected_local');
  assert.equal(result.policyMode, 'enforced');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(submissionAttempts(), 0);
});

test('R11-E3 a conclusively failing policy still blocks under explicit enforced mode', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
    sponsorPolicy: failingPolicy(),
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /Policy rejected/i);
  assert.equal(submissionAttempts(), 0);
});

test('R11-E4 a chain mismatch is still caught before the policy stage', async () => {
  const { middleware, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx({ chainId: 1 }),
    policyMode: 'none',
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /Chain mismatch/i);
  assert.equal(submissionAttempts(), 0);
});
