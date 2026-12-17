/**
 * RAKSA â€” R12.3i (W1): submission-disablement, raw-string closure, and pinned
 * policy composition â€” regression suite.
 *
 * Read-only and offline. No network, no keys, no signing, no chain state, no
 * quota. Every transport-shaped assertion uses an injected `fetch` that COUNTS
 * calls and is never expected to be invoked.
 *
 * â”€â”€ WHAT THIS SUITE PROVES â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 *   W1-1  the throwing encoder stub and the `typeof tx === 'string'` echo are
 *         gone from the source, and no code path reaches the transport;
 *   W1-2  primitive strings and malformed objects are rejected explicitly, with
 *         zero transport calls, before any evaluation;
 *   W1-3  the production composition entry takes no hooks, so a forged
 *         evaluator cannot produce an approval the real engine denies;
 *   W1-4  the approval predicate is `isPolicyConclusive`-based and never
 *         promotes INDETERMINATE, DENY, or an evaluation error;
 *   W1-5  the thirteen required categories from the brief.
 *
 * â”€â”€ HOW "MUST NOT HAPPEN" IS PROVEN â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * Not by reading a status field. Where a call could occur, a counter is
 * incremented and asserted to be zero. Where the claim is about source shape,
 * the source is read with comments stripped and matched structurally.
 *
 * â”€â”€ ORACLE DISCIPLINE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * Expected values come from (a) the official specification's test vector, (b)
 * the R12.3h fixture whose hash and sender were cross-verified by two
 * independent implementations, (c) a logical consequence of a documented
 * contract, or (d) a source-level assertion. None is derived from this
 * revision's own output.
 *
 * â”€â”€ HOW TO RUN â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is reached through `src/index.test.ts`'s side-effect imports (the
 * established R7.8/R7.9/R8 mechanism) and therefore runs under `npm test`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  SponsoredTransactionMiddleware,
  formatSubmissionResult,
  isSubmissionDisabled,
  isSubmissionFailed,
  isSubmissionRejected,
  isSubmissionSuccess,
  isSupportedTransactionShape,
  type SubmissionResult,
} from './application/middleware.js';

import {
  evaluatePolicyForEnvelope,
  evaluatePolicyForEnvelopePinned,
  isCompositionApproved,
} from './application/pharos-0x53/policy-evaluation.js';

import { verifySenderFromEnvelope } from './application/pharos-0x53/sender-recovery.js';
import { validatePolicy } from './guard.js';
import type { PolicySet, SponsoredTransaction } from './types.js';

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Fixtures
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

/**
 * R12.3h fixture â€” Pharos Atlantic chain id 688689, native type 0x53.
 *
 * Provenance: generated offline with the official starter kit's own published
 * test-only key (`pharos-challenge-kit/scripts/lab.mjs:146`,
 * `new ethers.Wallet('0x' + '42'.repeat(32))`). No `.env`, no wallet, no RPC,
 * no signing over real value, no quota. Cross-verified: the kit's ethers-based
 * encoder and RAKSA's independent verifier both produce the hash and sender
 * asserted below.
 *
 * See reports/R12.3h/FIXTURE_ASSESSMENT.md Â§4.
 */
const ATLANTIC_ENVELOPE =
  '0x53f8a4830a82318080843b9aca00830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380' +
  'a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c094fa21' +
  '9f1493d5ee63cebc266327e40f0a299d431b8080a07f779dace7d6c76605a0e5672a661eb342be78' +
  '4d2b6f4497a5ebf02cae19a0b4a04b68fe7d004020051094d9b8b4726dab584c2f5d72ca0411cefa' +
  '51a4f8d3e53a';

const ATLANTIC_CHAIN_ID = 688689;
/** The verified transaction exposes `chainId` as a bigint (native 0x53 field). */
const ATLANTIC_CHAIN_ID_BIGINT = 688689n;
/** Cross-verified by kit + RAKSA (R12.3h Â§4.2). */
const ATLANTIC_SENDER = '0x17c5185167401ed00cf5f5b2fc97d9bbfdb7d025';
const ATLANTIC_TX_HASH =
  '0x6370ff5cb0a23db869c5a54b69297c7901b75670aeea1b7309f49cd66fbf4671';

/**
 * Official specification vector â€” chain id 1337 (PharosNetwork/pharos-proposal
 * @64682a4, proposals/sponsored_transaction.md Â§Test Cases).
 *
 * Retained deliberately as the WRONG-CHAIN negative control for Atlantic.
 */
const SPEC_ENVELOPE =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const SPEC_CHAIN_ID = 1337;
const SPEC_CHAIN_ID_BIGINT = 1337n;
const SPEC_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';

/** An address that appears in no fixture. */
const ATTACKER = '0x000000000000000000000000000000000000dEaD';

/* â”€â”€ Policies â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function senderAllowlist(allowedSenders: readonly string[]): PolicySet {
  return {
    id: 'p-sender',
    name: 'sender allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-sender',
        type: 'SENDER_ALLOWLIST',
        description: 'only the listed senders may send',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'sender not allowed',
        allowedSenders: [...allowedSenders] as `0x${string}`[],
      },
    ],
  };
}

/** Mandatory rule that PASSES for the Atlantic fixture: gas limit 150000. */
const GAS_LIMIT_PASS: PolicySet = {
  id: 'p-gas-pass',
  name: 'gas ceiling allows 150000',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'r-gas-pass',
      type: 'GAS_LIMIT',
      description: 'gas limit at or below 150000',
      enforcementLayer: 'OFFCHAIN',
      isMandatory: true,
      violationMessage: 'gas limit too high',
      maxGasLimit: 150_000n,
    },
  ],
};

/** Mandatory rule that conclusively FAILS for the Atlantic fixture. */
const GAS_LIMIT_FAIL: PolicySet = {
  id: 'p-gas-fail',
  name: 'gas ceiling rejects 150000',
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
 * Mandatory rule that cannot be decided for this fixture: the Atlantic
 * transaction is a single call to a real target, so an empty target allowlist
 * is a conclusive DENY, not an INDETERMINATE. To obtain a genuine INDETERMINATE
 * we use the SPEC vector, which is contract creation (no target) â€” the engine's
 * own documented indeterminate path.
 */
const TARGET_ALLOWLIST_ON_CREATION: PolicySet = {
  id: 'p-target-ind',
  name: 'target allowlist on a creation transaction',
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

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Harness
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const RPC_URL = 'http://127.0.0.1:0/never';
const MIDDLEWARE_CHAIN_ID = ATLANTIC_CHAIN_ID;

/**
 * A middleware whose transport counts calls and never answers.
 *
 * `submissionAttempts` counts `eth_sendRawTransaction` specifically â€” the
 * transport sink W1-2 must make unreachable. `rpcCalls` counts every request.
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
    { pharosRpcUrl: RPC_URL, chainId: MIDDLEWARE_CHAIN_ID },
    { fetchImpl },
  );

  return {
    middleware,
    calls,
    rpcCalls: () => calls.length,
    submissionAttempts: () =>
      calls.filter((c) => JSON.stringify(c.body ?? '').includes('sendRawTransaction')).length,
  };
}

/** A well-formed transaction object for the middleware's own gates. */
function baseTx(overrides: Partial<SponsoredTransaction> = {}): SponsoredTransaction {
  return {
    type: 0x53,
    chainId: MIDDLEWARE_CHAIN_ID,
    nonce: 0,
    gasPrice: 1_000_000_000n,
    gasLimit: 150_000n,
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    value: 0n,
    data: ('0xa444f5e9' + '0'.repeat(63) + '1') as `0x${string}`,
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    v: 27,
    r: ('0x' + '3'.repeat(64)) as `0x${string}`,
    s: ('0x' + '4'.repeat(64)) as `0x${string}`,
    ...overrides,
  };
}

/**
 * Read a source file by its path relative to the REPOSITORY ROOT.
 *
 * This module compiles to `dist/guard-r12-3i-w1.test.js`, so the file's own
 * directory is `dist/` and the repository root is one level up. Resolving
 * against the repo root (rather than `src/`) keeps the assertions anchored to
 * the real source tree regardless of where the compiled output lands.
 */
function readSource(relativeToRepoRoot: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(here, '..', relativeToRepoRoot), 'utf8');
}

function readSrc(relativeToSrc: string): string {
  return readSource(`src/${relativeToSrc}`);
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 11/12 + 13 â€” raw strings and malformed objects, zero transport
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-2 a primitive string transaction is rejected with zero transport calls', async () => {
  /*
   * The historical bypass: `encodeTransactionForSubmission` echoed a primitive
   * string straight back to `sendSponsoredTransaction`, whose only check was a
   * `0x` prefix. The envelope below is a REAL, VERIFIED Atlantic 0x53 envelope,
   * so this is the strongest form of the attack: a genuinely valid raw envelope
   * supplied as the `transaction` field.
   */
  const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: ATLANTIC_ENVELOPE as unknown as SponsoredTransaction,
    policyMode: 'none',
  });

  assert.equal(result.status, 'rejected_local', 'a string must be rejected explicitly');
  assert.match(result.reason, /Unsupported transaction shape/i);
  assert.equal(rpcCalls(), 0, 'no RPC call of any kind');
  assert.equal(submissionAttempts(), 0, 'eth_sendRawTransaction must never be reached');
});

test('W1-2 every malformed transaction shape is rejected with zero transport calls', async () => {
  const shapes: ReadonlyArray<readonly [string, unknown]> = [
    ['a bare 0x string', '0x'],
    ['a non-0x string', 'not-a-transaction'],
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['a boolean', true],
    ['an array', []],
    ['an array of transaction fields', [baseTx()]],
    ['an empty object', {}],
    ['an object missing every field', { chainId: MIDDLEWARE_CHAIN_ID }],
    ['string field types where bigints are required', { ...baseTx(), gasLimit: '150000' }],
    ['bigint where a number is required', { ...baseTx(), nonce: 0n }],
    ['a numeric chainId as a string', { ...baseTx(), chainId: '688689' }],
  ];

  for (const [label, value] of shapes) {
    const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();
    const result = await middleware.submitSponsoredTransaction({
      transaction: value as SponsoredTransaction,
      policyMode: 'none',
    });

    assert.equal(result.status, 'rejected_local', `${label}: must be rejected locally`);
    assert.equal(rpcCalls(), 0, `${label}: zero RPC calls`);
    assert.equal(submissionAttempts(), 0, `${label}: no raw submission`);
  }
});

test('W1-2 a throwing getter on the transaction rejects instead of escaping', async () => {
  // A hostile object must produce a typed rejection, never an unhandled throw
  // that would bypass every gate below the shape check.
  const hostile = {
    get chainId(): number {
      throw new Error('hostile getter');
    },
  } as unknown as SponsoredTransaction;

  const { middleware, rpcCalls } = makeMiddleware();
  const result = await middleware.submitSponsoredTransaction({
    transaction: hostile,
    policyMode: 'none',
  });

  assert.equal(result.status, 'rejected_local');
  assert.equal(rpcCalls(), 0);
});

test('W1-2 the shape predicate is total over the primitives JavaScript can produce', () => {
  for (const value of [null, undefined, 0, 1n, '', '0x', true, Symbol('x'), () => {}, []]) {
    assert.equal(isSupportedTransactionShape(value), false);
  }
  assert.equal(isSupportedTransactionShape(baseTx()), true);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 13 â€” submission is impossible after every gate passes
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-1 a fully approved transaction still makes zero transport calls', async () => {
  /*
   * The strongest positive control: chain matches, protocol preflight passes,
   * and the policy conclusively approves. In the pre-W1 build this is the path
   * that reached the encoder stub; here it must reach an explicit disabled
   * state and nothing else.
   */
  const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
    sponsorPolicy: GAS_LIMIT_PASS,
  });

  assert.equal(result.status, 'submission_disabled');
  assert.equal(isSubmissionDisabled(result), true);
  assert.equal(result.policyRejection, false, 'disabled is not a policy decline');
  assert.equal(result.policyMode, 'enforced');
  assert.equal(rpcCalls(), 0, 'no RPC call');
  assert.equal(submissionAttempts(), 0, 'no raw submission');
});

test('W1-1 the disabled result is not confusable with any other variant', async () => {
  const { middleware } = makeMiddleware();
  const disabled = await middleware.submitSponsoredTransaction({
    transaction: baseTx(),
    policyMode: 'enforced',
    sponsorPolicy: GAS_LIMIT_PASS,
  });

  assert.equal(isSubmissionDisabled(disabled), true);
  assert.equal(isSubmissionSuccess(disabled), false);
  assert.equal(isSubmissionRejected(disabled), false);
  assert.equal(isSubmissionFailed(disabled), false);
  assert.match(formatSubmissionResult(disabled), /^Disabled: /);
});

test('W1-1 the source contains no encoder stub and no transport call', () => {
  const code = stripComments(readSrc('application/middleware.ts'));

  // The removed stub and its dangerous branch.
  assert.equal(
    code.includes('encodeTransactionForSubmission'),
    false,
    'the encoder stub must be gone, not merely unreachable',
  );
  assert.equal(
    /typeof\s+\w+\s*===\s*'string'/.test(code),
    false,
    "the `typeof tx === 'string'` echo branch must be gone",
  );
  assert.equal(
    code.includes('as unknown as string'),
    false,
    'no string coercion may remain',
  );

  // No reference to the transport sink at all.
  assert.equal(
    code.includes('sendSponsoredTransaction'),
    false,
    'the middleware must not reference the raw submission sink',
  );
});

test('W1-1 submission cannot be reached by constructing a success result', () => {
  /*
   * `SubmissionSuccess` still exists as a type (public API shape preserved), but
   * no code path in the middleware can produce one. Prove the producer is gone
   * rather than trusting the type.
   *
   * The distinction used here is syntactic and reliable: an interface member is
   * terminated by `;`, an object-literal property by `,`. So `status: 'success';`
   * is the type declaration, and `status: 'success',` would be a produced value.
   */
  const code = stripComments(readSrc('application/middleware.ts'));

  assert.equal(
    /status:\s*'success'\s*,/.test(code),
    false,
    'no object literal may carry a success status while submission is disabled',
  );

  // The declaration is still present exactly once, so the public shape is intact.
  assert.equal(
    [...code.matchAll(/status:\s*'success'\s*;/g)].length,
    1,
    'the SubmissionSuccess type member must remain declared exactly once',
  );
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 1 â€” valid Atlantic fixture passes the intended verification path
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-5.1 the Atlantic chainId-688689 fixture verifies with the cross-verified hash and sender', async () => {
  const result = await verifySenderFromEnvelope(ATLANTIC_ENVELOPE);

  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  assert.equal(result.sender, ATLANTIC_SENDER);
  assert.equal(result.transactionHash, ATLANTIC_TX_HASH);
  assert.equal(result.transaction.chainId, ATLANTIC_CHAIN_ID_BIGINT);
  assert.equal(result.serialized, ATLANTIC_ENVELOPE, 'the canonical bytes echo the input');
});

test('W1-5.1 the Atlantic fixture approves under a policy naming its verified sender', async () => {
  const result = await evaluatePolicyForEnvelopePinned(
    ATLANTIC_ENVELOPE,
    senderAllowlist([ATLANTIC_SENDER]),
  );

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  assert.equal(isCompositionApproved(result), true);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 2 â€” wrong-chain fixture is rejected
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-5.2 the chainId-1337 SPEC vector verifies but is not an Atlantic transaction', async () => {
  /*
   * The SPEC vector is a genuine, valid 0x53 envelope â€” verification must accept
   * it. Its chainId is what makes it wrong for Atlantic. A chain-binding check
   * therefore has to be explicit; it cannot be inferred from verification
   * failure, because there is none.
   */
  const result = await verifySenderFromEnvelope(SPEC_ENVELOPE);

  assert.equal(result.status, 'VERIFIED');
  if (result.status !== 'VERIFIED') return;

  assert.equal(result.transaction.chainId, SPEC_CHAIN_ID_BIGINT);
  assert.notEqual(result.transaction.chainId, ATLANTIC_CHAIN_ID_BIGINT);
  assert.equal(result.sender, SPEC_SENDER);
});

test('W1-5.2 the middleware rejects a chainId-1337 transaction before any transport', async () => {
  const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx({ chainId: SPEC_CHAIN_ID }),
    policyMode: 'none',
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /Chain mismatch/i);
  assert.equal(rpcCalls(), 0);
  assert.equal(submissionAttempts(), 0);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Categories 3/4/5 â€” invalid signature, tampered fields, non-canonical RLP
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-5.3 an unrecoverable signature fails closed at the recovery stage', async () => {
  /*
   * Flipping the first nibble of `r` produces a scalar from which no public key
   * can be recovered. This is the "invalid signature" case as distinct from
   * "valid signature over different content" (below).
   */
  const tampered = ATLANTIC_ENVELOPE.replace('a07f779d', 'a08f779d');
  assert.notEqual(tampered, ATLANTIC_ENVELOPE, 'the fixture must actually change');

  const result = await verifySenderFromEnvelope(tampered);

  if (result.status !== 'VERIFIED') {
    assert.equal(result.stage, 'RECOVERY');
    assert.equal(result.code, 'RECOVERY_FAILED');
  } else {
    assert.fail('an unrecoverable signature must not verify');
  }
});

test('W1-5.4 tampering with any signed field changes the recovered sender or fails closed', async () => {
  /*
   * IMPORTANT AND DELIBERATE: ECDSA recovery does not "detect tampering" by
   * throwing. Changing a signed field while keeping r/s yields a DIFFERENT
   * valid signature, so recovery returns a DIFFERENT sender. The security
   * property is therefore identity binding, not tamper detection:
   *
   *   - every tampered envelope recovers an identity that is NOT the fixture's
   *     sender, or fails closed outright;
   *   - therefore a policy naming the real sender can never approve a tampered
   *     envelope.
   *
   * Asserting "tampering throws" would be asserting a falsehood about ECDSA.
   */
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['chainId 688689 -> 688690', ATLANTIC_ENVELOPE.replace('830a8231', '830a8232')],
    ['gasLimit 150000 -> 150001', ATLANTIC_ENVELOPE.replace('830249f0', '830249f1')],
    ['target address +1', ATLANTIC_ENVELOPE.replace('948c8bd923', '948c8bd924')],
    ['payer address +1', ATLANTIC_ENVELOPE.replace('c094fa219f', 'c094fa219e')],
    ['call data argument 1 -> 2', ATLANTIC_ENVELOPE.replace(/(a444f5e9)0{63}1/, '$1' + '0'.repeat(63) + '2')],
  ];

  const realSenderPolicy = senderAllowlist([ATLANTIC_SENDER]);

  for (const [label, tampered] of cases) {
    assert.notEqual(tampered, ATLANTIC_ENVELOPE, `${label}: the fixture must actually change`);

    const verification = await verifySenderFromEnvelope(tampered);
    if (verification.status === 'VERIFIED') {
      assert.notEqual(
        verification.sender,
        ATLANTIC_SENDER,
        `${label}: a tampered envelope must not recover the real sender`,
      );
      assert.notEqual(
        verification.transactionHash,
        ATLANTIC_TX_HASH,
        `${label}: a tampered envelope must not reproduce the real hash`,
      );
    }

    // Whatever happened, a policy naming the real sender must not approve it.
    const composed = await evaluatePolicyForEnvelopePinned(tampered, realSenderPolicy);
    assert.equal(
      isCompositionApproved(composed),
      false,
      `${label}: the real-sender policy must not approve a tampered envelope`,
    );
  }
});

test('W1-5.5 non-canonical and truncated envelopes fail closed', async () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['trailing byte', ATLANTIC_ENVELOPE + '00'],
    ['trailing word', ATLANTIC_ENVELOPE + '0000'],
    ['truncated mid-body', ATLANTIC_ENVELOPE.slice(0, ATLANTIC_ENVELOPE.length - 8)],
    ['empty', '0x'],
    ['non-hex characters', '0xzz'],
    ['odd hex digit count', '0x53f'],
    ['type byte only', '0x53'],
  ];

  for (const [label, envelope] of cases) {
    const result = await verifySenderFromEnvelope(envelope);
    assert.equal(result.status, 'INVALID', `${label}: must be INVALID`);
  }

  // Trailing bytes specifically, with the documented code.
  const trailing = await verifySenderFromEnvelope(ATLANTIC_ENVELOPE + '00');
  if (trailing.status !== 'VERIFIED') {
    assert.equal(trailing.code, 'TRAILING_BYTES');
  }

  // A non-0x53 type is INDETERMINATE (unsupported), not silently accepted.
  const wrongType = await verifySenderFromEnvelope('0x02c0');
  assert.equal(wrongType.status, 'INDETERMINATE');
});

test('W1-5.5 a non-canonical integer is rejected as NON_CANONICAL_INTEGER', async () => {
  /*
   * The specification requires minimal RLP integer encoding. Re-encoding the
   * chainId with a leading zero byte is non-canonical even though it decodes to
   * the same number.
   */
  const nonCanonical = ATLANTIC_ENVELOPE.replace('830a8231', '84000a8231');
  assert.notEqual(nonCanonical, ATLANTIC_ENVELOPE);

  const result = await verifySenderFromEnvelope(nonCanonical);
  if (result.status !== 'VERIFIED') {
    assert.match(
      result.code,
      /NON_CANONICAL|TRUNCATED_INPUT/,
      `expected a canonicality or structural rejection, got ${result.code}`,
    );
  } else {
    assert.fail('a non-canonical envelope must not verify');
  }
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 6 â€” forged evaluation hooks
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-3 the pinned entry has no hooks parameter, so a forged evaluator cannot be supplied', async () => {
  assert.equal(evaluatePolicyForEnvelopePinned.length, 2, 'pinned arity must be exactly 2');

  /*
   * Attack: a permissive evaluator that approves everything. Passed to the
   * hook-bearing entry it works (negative control below). Passed to the pinned
   * entry it must be ignored, because the production binding is hard-coded.
   */
  const forged = {
    evaluate: () => ({
      passed: true,
      conclusive: true,
      explanation: 'forged approval',
      ruleResults: [],
      blockingViolations: [],
      advisoryViolations: [],
      indeterminate: [],
      mandatoryIndeterminate: [],
    }),
  };

  const callPinned = evaluatePolicyForEnvelopePinned as unknown as (
    rawEnvelope: string,
    policySet: PolicySet,
    hooks: unknown,
  ) => Promise<ReturnType<typeof evaluatePolicyForEnvelope> extends Promise<infer R> ? R : never>;

  const result = await callPinned(ATLANTIC_ENVELOPE, GAS_LIMIT_FAIL, forged);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  // The REAL engine's verdict: the gas limit exceeds 100.
  assert.equal(result.policy.passed, false, 'the real engine must deny');
  assert.equal(result.policy.conclusive, true);
  assert.equal(isCompositionApproved(result), false, 'a forged hook must not approve');
});

test('W1-3 negative control: the same forged evaluator DOES approve through the hook-bearing entry', async () => {
  /*
   * This is the mutation-detection half of the pair. If the hook-bearing entry
   * did not still honour hooks, the test above would prove nothing â€” it could
   * pass merely because hooks are broken everywhere. Together the two tests show
   * the forgery is real and that pinning is what defeats it.
   */
  const forged = {
    evaluate: () => ({
      passed: true,
      conclusive: true,
      explanation: 'forged approval',
      ruleResults: [],
      blockingViolations: [],
      advisoryViolations: [],
      indeterminate: [],
      mandatoryIndeterminate: [],
    }),
  };

  const result = await evaluatePolicyForEnvelope(ATLANTIC_ENVELOPE, GAS_LIMIT_FAIL, forged);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.passed, true, 'the forged evaluator does approve â€” that is the vulnerability');
  assert.equal(
    isCompositionApproved(result),
    true,
    'unpinned, the forgery succeeds â€” which is exactly why production must use the pinned entry',
  );
});

test('W1-3 the forged adapter hook cannot change which transaction is evaluated', async () => {
  /*
   * An `adapt` override is a second substitution surface. It cannot forge an
   * identity (the options object is built from verification), but it could swap
   * the transaction. Pinning removes it entirely.
   */
  let adapterCalls = 0;
  const forged = {
    adapt: () => {
      adapterCalls += 1;
      return {
        chainId: ATLANTIC_CHAIN_ID,
        nonce: 0,
        gasLimit: 1n,
        value: 0n,
        data: '0x',
        to: null,
        payer: '0x0000000000000000000000000000000000000000',
      };
    },
  };

  const callPinned = evaluatePolicyForEnvelopePinned as unknown as (
    rawEnvelope: string,
    policySet: PolicySet,
    hooks: unknown,
  ) => Promise<unknown>;

  const result = (await callPinned(ATLANTIC_ENVELOPE, GAS_LIMIT_FAIL, forged)) as {
    outcome: string;
    policy?: { passed: boolean };
  };

  assert.equal(adapterCalls, 0, 'the pinned entry must never consult a caller-supplied adapter');
  assert.equal(result.outcome, 'POLICY_EVALUATED');
  assert.equal(result.policy?.passed, false, 'the real adapter and real engine ran');
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 7 â€” forged sender identity
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-5.7 a sender allowlist naming an attacker cannot be satisfied by request fields', async () => {
  /*
   * The middleware's request object is a caller-controlled shape. Bolting on
   * every identity-looking field must not let a policy naming the attacker
   * approve. (The middleware evaluates `validatePolicy` without any
   * `verifiedSender`, so a mandatory allowlist is INDETERMINATE â€” never a pass.)
   */
  const { middleware, rpcCalls } = makeMiddleware();

  const result = await middleware.submitSponsoredTransaction({
    transaction: baseTx({ payer: ATTACKER as `0x${string}` }),
    policyMode: 'enforced',
    sponsorPolicy: senderAllowlist([ATTACKER]),
    sponsorAddress: ATTACKER,
    ...({ sender: ATTACKER, verifiedSender: ATTACKER } as unknown as object),
  });

  assert.equal(result.status, 'rejected_local');
  assert.match(result.reason, /could not be conclusively evaluated/i);
  assert.equal(rpcCalls(), 0);
});

test('W1-5.7 identity reaches the policy engine only from verification', async () => {
  const result = await evaluatePolicyForEnvelopePinned(
    ATLANTIC_ENVELOPE,
    senderAllowlist([ATTACKER]),
  );

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.ruleResults[0]!.status, 'FAIL', 'the attacker is not the sender');
  assert.equal(isCompositionApproved(result), false);
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Categories 8/9/10 â€” DENY, INDETERMINATE, evaluation failure
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-4 a conclusive DENY is not an approval', async () => {
  const result = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, GAS_LIMIT_FAIL);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.passed, false);
  assert.equal(result.policy.conclusive, true);
  assert.equal(isCompositionApproved(result), false);
});

test('W1-4 an INDETERMINATE mandatory rule is not an approval', async () => {
  // The SPEC vector is contract creation, so a target allowlist cannot be decided.
  const result = await evaluatePolicyForEnvelopePinned(SPEC_ENVELOPE, TARGET_ALLOWLIST_ON_CREATION);

  assert.equal(result.outcome, 'POLICY_EVALUATED');
  if (result.outcome !== 'POLICY_EVALUATED') return;

  assert.equal(result.policy.conclusive, false);
  assert.equal(result.policy.passed, false);
  assert.equal(isCompositionApproved(result), false);
});

test('W1-4 an evaluation error is not an approval', async () => {
  /*
   * A throwing evaluator is reachable only through the hook-bearing entry. The
   * pinned entry cannot be given one, so this proves the composition's error
   * mapping independently: a throw becomes EVALUATION_ERROR, which the approval
   * predicate rejects.
   */
  const throwing = {
    evaluate: () => {
      throw new Error('evaluator exploded');
    },
  };

  const result = await evaluatePolicyForEnvelope(ATLANTIC_ENVELOPE, GAS_LIMIT_PASS, throwing);

  assert.equal(result.outcome, 'EVALUATION_ERROR');
  assert.equal(isCompositionApproved(result), false, 'a throw must never approve');
});

test('W1-4 verification failure and adapter rejection are not approvals', async () => {
  const badEnvelope = await evaluatePolicyForEnvelopePinned('0x', GAS_LIMIT_PASS);
  assert.equal(badEnvelope.outcome, 'VERIFICATION_FAILED');
  assert.equal(isCompositionApproved(badEnvelope), false);

  // An empty rule set is well-formed and vacuously approves; assert that the
  // predicate tracks the engine rather than a hard-coded boolean.
  const emptyPolicy: PolicySet = {
    id: 'p-empty',
    name: 'no rules',
    evaluationMode: 'ALL',
    rules: [],
  };
  const vacuous = await evaluatePolicyForEnvelopePinned(ATLANTIC_ENVELOPE, emptyPolicy);
  assert.equal(vacuous.outcome, 'POLICY_EVALUATED');
  if (vacuous.outcome !== 'POLICY_EVALUATED') return;
  assert.equal(
    isCompositionApproved(vacuous),
    vacuous.policy.conclusive === true && vacuous.policy.passed === true,
    'the predicate must be exactly isPolicyConclusive over the engine verdict',
  );
});

test('W1-4 the engine never reports passed=true with conclusive=false', async () => {
  /*
   * This is the invariant that makes `isPolicyConclusive` well-formed, and it is
   * worth asserting explicitly because it explains why the approval predicate
   * cannot be fooled by dropping one half of the conjunction.
   *
   * `guard.ts` computes `overallPassed = noBlockingViolation && conclusive` in
   * ALL mode and `... && conclusive` in ANY mode, so a passing result is
   * necessarily conclusive. The converse does not hold — a conclusive DENY is
   * `passed: false, conclusive: true` — which is why BOTH halves are required.
   */
  const policies: ReadonlyArray<readonly [string, PolicySet]> = [
    ['pass', GAS_LIMIT_PASS],
    ['fail', GAS_LIMIT_FAIL],
    ['sender pass', senderAllowlist([ATLANTIC_SENDER])],
    ['sender fail', senderAllowlist([ATTACKER])],
  ];

  for (const [label, policy] of policies) {
    const result = validatePolicy(
      {
        type: 0x53,
        chainId: ATLANTIC_CHAIN_ID,
        nonce: 0,
        gasPrice: 1_000_000_000n,
        gasLimit: 150_000n,
        to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
        value: 0n,
        data: ('0xa444f5e9' + '0'.repeat(63) + '1') as `0x${string}`,
        payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
        v: 27,
        r: ('0x' + '3'.repeat(64)) as `0x${string}`,
        s: ('0x' + '4'.repeat(64)) as `0x${string}`,
      },
      policy,
      { verifiedSender: ATLANTIC_SENDER },
    );

    assert.equal(
      result.passed && !result.conclusive,
      false,
      `${label}: the engine must never produce passed=true with conclusive=false`,
    );
  }
});

test('W1-4 the approval predicate denies a forged or inconsistent result object', async () => {
  /*
   * `isCompositionApproved` is a PUBLIC function taking a `PolicyEvaluationResult`.
   * A caller can hand-construct one — or deserialize one from untrusted JSON — so
   * the predicate must not rely on the type system's promise that the variants
   * are well-formed.
   *
   * Each forged shape below is one the real engine can never emit. All must be
   * denied. These are the cases where each half of the conjunction earns its
   * place:
   *
   *   - `passed: true, conclusive: false` is contradictory. The engine cannot
   *     produce it (asserted above), but a forged object can. Only the
   *     `conclusive` half rejects it.
   *   - a non-evaluated outcome carrying a smuggled `policy` field must not be
   *     read as an approval. Only the `outcome` half rejects it.
   */
  const forgedContradictory = {
    outcome: 'POLICY_EVALUATED',
    status: 'VERIFIED',
    verification: {},
    policyView: {},
    policy: {
      passed: true,
      conclusive: false,
      explanation: 'forged',
      ruleResults: [],
      blockingViolations: [],
      advisoryViolations: [],
      indeterminate: [],
      mandatoryIndeterminate: [],
    },
  } as unknown as Parameters<typeof isCompositionApproved>[0];

  assert.equal(
    isCompositionApproved(forgedContradictory),
    false,
    'passed=true with conclusive=false must be denied',
  );

  const forgedNonEvaluated = {
    outcome: 'VERIFICATION_FAILED',
    status: 'INVALID',
    stage: 'DECODE',
    code: 'INVALID_HEX',
    reason: 'forged',
    // Smuggled approval that the predicate must ignore.
    policy: {
      passed: true,
      conclusive: true,
      explanation: 'forged',
      ruleResults: [],
      blockingViolations: [],
      advisoryViolations: [],
      indeterminate: [],
      mandatoryIndeterminate: [],
    },
  } as unknown as Parameters<typeof isCompositionApproved>[0];

  assert.equal(
    isCompositionApproved(forgedNonEvaluated),
    false,
    'a non-evaluated outcome must be denied even if a policy is smuggled onto it',
  );
});

test('W1-4 the approval predicate agrees with isPolicyConclusive on every verdict', async () => {
  /*
   * A drift check. The predicate must be the engine's own rule, not a
   * re-implementation. Evaluate several policies and compare the two answers.
   */
  const cases: ReadonlyArray<readonly [string, string, PolicySet]> = [
    ['pass', ATLANTIC_ENVELOPE, GAS_LIMIT_PASS],
    ['fail', ATLANTIC_ENVELOPE, GAS_LIMIT_FAIL],
    ['indeterminate', SPEC_ENVELOPE, TARGET_ALLOWLIST_ON_CREATION],
    ['sender pass', ATLANTIC_ENVELOPE, senderAllowlist([ATLANTIC_SENDER])],
    ['sender fail', ATLANTIC_ENVELOPE, senderAllowlist([ATTACKER])],
  ];

  for (const [label, envelope, policy] of cases) {
    const result = await evaluatePolicyForEnvelopePinned(envelope, policy);
    assert.equal(result.outcome, 'POLICY_EVALUATED', `${label}: must evaluate`);
    if (result.outcome !== 'POLICY_EVALUATED') continue;

    assert.equal(
      isCompositionApproved(result),
      result.policy.conclusive === true && result.policy.passed === true,
      `${label}: the predicate must equal conclusive && passed`,
    );
  }
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Category 13 (cont.) â€” middleware policy gates still make zero transport calls
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-4 every middleware policy rejection precedes any transport call', async () => {
  const scenarios: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['enforced without a policy', { transaction: baseTx(), policyMode: 'enforced' }],
    ['enforced with a denying policy', {
      transaction: baseTx(),
      policyMode: 'enforced',
      sponsorPolicy: GAS_LIMIT_FAIL,
    }],
    ['enforced with an indeterminate policy', {
      transaction: baseTx(),
      policyMode: 'enforced',
      sponsorPolicy: senderAllowlist([ATLANTIC_SENDER]),
    }],
    ['enforced with a malformed policy', {
      transaction: baseTx(),
      policyMode: 'enforced',
      sponsorPolicy: { id: 'x' },
    }],
    ['none with a policy supplied', {
      transaction: baseTx(),
      policyMode: 'none',
      sponsorPolicy: GAS_LIMIT_PASS,
    }],
    ['an invalid policy mode', {
      transaction: baseTx(),
      policyMode: 'bogus',
      sponsorPolicy: GAS_LIMIT_PASS,
    }],
  ];

  for (const [label, request] of scenarios) {
    const { middleware, rpcCalls, submissionAttempts } = makeMiddleware();
    const result = await middleware.submitSponsoredTransaction(request as never);

    assert.equal(result.status, 'rejected_local', `${label}: must reject locally`);
    assert.equal(rpcCalls(), 0, `${label}: zero RPC calls`);
    assert.equal(submissionAttempts(), 0, `${label}: zero raw submissions`);
  }
});

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Source-level tripwires
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

test('W1-3 no production module imports the hook-bearing composition entry', () => {
  /*
   * Invariant F's enforcement. The hook-bearing entry is the forgery surface; it
   * must remain unreachable from production. Enumerated explicitly so a renamed
   * file cannot silently escape coverage.
   */
  const productionFiles = [
    'guard.ts',
    'index.ts',
    'application/middleware.ts',
    'application/sponsor-service.ts',
    'application/pharos-0x53/index.ts',
    'application/preflight/service.ts',
    'application/challenge-sponsor-reader.ts',
  ];

  for (const relative of productionFiles) {
    const source = stripComments(readSrc(relative));
    assert.equal(
      /\bevaluatePolicyForEnvelope\s*\(/.test(source),
      false,
      `${relative} must not call the hook-bearing composition entry`,
    );
    assert.equal(
      source.includes('evaluatePolicyForEnvelopePinned'),
      false,
      `${relative} must not yet be wired to the composition (activation is W2)`,
    );
  }
});

test('W1-3 the composition module keeps the pinned entry hook-free at the source level', () => {
  const code = stripComments(readSrc('application/pharos-0x53/policy-evaluation.ts'));

  const pinned = code.match(
    /export async function evaluatePolicyForEnvelopePinned\(([\s\S]*?)\)\s*:/,
  );
  assert.ok(pinned, 'the pinned entry must exist');
  assert.equal(
    /\bhooks\b/.test(pinned[1]!),
    false,
    'the pinned entry must declare no hooks parameter',
  );
  assert.equal(
    pinned[1]!.split(',').filter((p) => p.trim().length > 0).length,
    2,
    'the pinned entry must take exactly two parameters',
  );
});
