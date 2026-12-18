/**
 * RAKSA — R15.1 Workstream A/E: server-side chain-id validation boundary tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * The browser supplies a chain id in a Simple Mode draft, and a wallet reports
 * one through `eth_chainId`. Neither is independent proof of network identity:
 * the browser is the caller, and a wallet's answer is whatever the wallet says.
 *
 * This suite pins the SERVER boundary:
 *
 *   1. `validateDraftRequest` accepts both the decimal (`688689`) and the
 *      `0x`-hex (`0xa8231`) spelling, and returns the canonical decimal form,
 *      so two spellings of one chain can never disagree downstream.
 *   2. A chain id that is not a chain id is refused with `CHAIN_ID_INVALID` —
 *      never coerced, never replaced with the configured chain.
 *   3. `chainId` is a legitimate draft member even though the signed-envelope
 *      endpoints refuse it: a draft declares its target network, an envelope
 *      derives it from its own bytes.
 *   4. The draft assessor compares the declared chain against the configured
 *      one by VALUE, and treats an unreadable node chain id as UNAVAILABLE —
 *      never as a match and never as a pass.
 *   5. A draft can never produce APPROVED, whatever chain it declares.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned, so this file is side-loaded from
 * `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { validateDraftRequest } from './web/validation.js';
import {
  assessNativeTransferDraft,
  type DraftChainFacts,
  type NativeTransferDraftInput,
} from './application/native-transfer-draft.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';

const FROM = '0x1111111111111111111111111111111111111111';
const TO = '0x2222222222222222222222222222222222222222';

const EXPECTED_CHAIN_ID = String(PHAROS_ATLANTIC_CONFIG.chainId);
const EXPECTED_CHAIN_HEX = `0x${PHAROS_ATLANTIC_CONFIG.chainId.toString(16)}`;

/** A well-formed draft. The parameter type is the domain input, not a record. */
function draftBody(overrides: Partial<NativeTransferDraftInput> = {}): NativeTransferDraftInput {
  return {
    from: FROM,
    to: TO,
    amountPhars: '1.5',
    chainId: EXPECTED_CHAIN_ID,
    ...overrides,
  };
}

/** The same shape as a loose record, for the boundary-validation tests. */
function looseDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...draftBody(), ...overrides };
}

function liveFacts(overrides: Partial<DraftChainFacts> = {}): DraftChainFacts {
  return {
    liveAvailable: true,
    observedChainId: EXPECTED_CHAIN_ID,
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

/* ──────────────────────────────────────────────────────────────────────────
 * 1. The boundary accepts both spellings and canonicalizes
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 SV-1 the draft boundary accepts the decimal chain id and echoes it canonically', () => {
  const outcome = validateDraftRequest(draftBody({ chainId: EXPECTED_CHAIN_ID }));
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.value.chainId, EXPECTED_CHAIN_ID);
});

test('R15.1 SV-2 the draft boundary accepts the 0x-hex chain id and canonicalizes it', () => {
  /*
   * A wallet reports `eth_chainId` as a hex quantity (`0xa8231`). The boundary
   * used to accept only `/^\d+$/`, which rejected the form every wallet
   * actually produces and forced the browser to re-spell it. Both spellings are
   * now accepted and the canonical decimal form leaves the boundary.
   */
  const outcome = validateDraftRequest(draftBody({ chainId: EXPECTED_CHAIN_HEX }));
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.value.chainId, EXPECTED_CHAIN_ID);
  assert.equal(outcome.value.chainId, '688689');
});

test('R15.1 SV-3 every accepted spelling canonicalizes to one value', () => {
  const spellings = [
    EXPECTED_CHAIN_ID,
    `0x${PHAROS_ATLANTIC_CONFIG.chainId.toString(16)}`,
    `0X${PHAROS_ATLANTIC_CONFIG.chainId.toString(16).toUpperCase()}`,
    ` ${EXPECTED_CHAIN_ID} `,
    `00${EXPECTED_CHAIN_ID}`,
  ];

  for (const chainId of spellings) {
    const outcome = validateDraftRequest(draftBody({ chainId }));
    assert.equal(outcome.ok, true, `${JSON.stringify(chainId)} must be accepted`);
    if (!outcome.ok) continue;
    assert.equal(
      outcome.value.chainId,
      EXPECTED_CHAIN_ID,
      `${JSON.stringify(chainId)} must canonicalize to ${EXPECTED_CHAIN_ID}`,
    );
  }
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. Malformed chain ids fail closed at the boundary
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 SV-4 a chain id that is not a chain id is refused with CHAIN_ID_INVALID', () => {
  const refused: string[] = [
    '',
    '   ',
    '0x',
    '0',
    '0x0',
    '-688689',
    '+688689',
    '1e6',
    '688689.0',
    '688 689',
    '1,000',
    '0xzz',
    '688689abc',
    'atlantic',
    'Pharos Atlantic',
    '0b1010',
    '0o777',
    '18446744073709551616', // uint64 max + 1
    '0x10000000000000000',
  ];

  for (const chainId of refused) {
    const outcome = validateDraftRequest(looseDraft({ chainId }));
    assert.equal(
      outcome.ok,
      false,
      `${JSON.stringify(chainId)} must be refused by the boundary`,
    );
    if (outcome.ok) continue;
    assert.equal(
      outcome.code,
      'CHAIN_ID_INVALID',
      `${JSON.stringify(chainId)} must be refused with CHAIN_ID_INVALID, got ${outcome.code}`,
    );
  }
});

test('R15.1 SV-4b a non-string chainId is refused at the type check, before parsing', () => {
  /*
   * The boundary is typed: a JSON number, null or object is not a chain id and
   * is refused before any parsing happens. The code is derived from the member
   * name (`${member.toUpperCase()}_NOT_STRING`), so it reads `CHAINID_NOT_STRING`.
   */
  for (const chainId of [688689, null, undefined, true, {}, []]) {
    const outcome = validateDraftRequest(looseDraft({ chainId }));
    assert.equal(outcome.ok, false, `${JSON.stringify(chainId)} must be refused`);
    if (outcome.ok) continue;
    assert.equal(outcome.code, 'CHAINID_NOT_STRING');
  }
});

test('R15.1 SV-5 a missing chainId is refused, never defaulted to the configured chain', () => {
  const body = looseDraft();
  delete body['chainId'];

  const outcome = validateDraftRequest(body);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, 'CHAINID_NOT_STRING');
});

test('R15.1 SV-6 an over-long chainId is refused before parsing', () => {
  const outcome = validateDraftRequest(draftBody({ chainId: '9'.repeat(33) }));
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, 'CHAINID_TOO_LARGE');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. The draft member list is closed and chainId is the one carve-out
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 SV-7 chainId is allowed on a draft but refused on the signed-envelope endpoint', async () => {
  /*
   * A draft's whole point is to declare its target network. A signed envelope
   * derives its chain from its own bytes, so a caller-supplied `chainId` there
   * would be an attempt to assert trust.
   */
  const draft = validateDraftRequest(draftBody());
  assert.equal(draft.ok, true, 'a draft may carry chainId');

  const { validatePreflightRequest } = await import('./web/validation.js');
  const signed = validatePreflightRequest({
    envelope: `0x${'53'.repeat(4)}`,
    policyPresetId: 'standard',
    chainProfileId: 'atlantic',
    chainId: EXPECTED_CHAIN_ID,
  });
  assert.equal(signed.ok, false);
  if (signed.ok) return;
  assert.equal(signed.code, 'REFUSED_MEMBER');
});

test('R15.1 SV-8 a draft cannot smuggle a verdict, a sender or an envelope', () => {
  for (const extra of [
    { verdict: 'APPROVED' },
    { approved: true },
    { sender: FROM },
    { envelope: '0x53ff' },
    { policy: {} },
    { isProductionBaseline: true },
  ]) {
    const outcome = validateDraftRequest(looseDraft(extra));
    assert.equal(outcome.ok, false, `${JSON.stringify(extra)} must be refused`);
    if (outcome.ok) continue;
    assert.ok(
      outcome.code === 'REFUSED_MEMBER' || outcome.code === 'UNKNOWN_MEMBER',
      `expected a member refusal, got ${outcome.code}`,
    );
  }
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. The assessor compares by value and never promotes an unavailable read
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 SV-9 a draft declaring the hex spelling of the configured chain passes the network check', () => {
  const result = assessNativeTransferDraft(
    draftBody({ chainId: EXPECTED_CHAIN_HEX }),
    liveFacts(),
  );
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'PASS');
  assert.match(network.detail, new RegExp(EXPECTED_CHAIN_ID));
});

test('R15.1 SV-10 a draft declaring another chain FAILS the network check', () => {
  const result = assessNativeTransferDraft(draftBody({ chainId: '688690' }), liveFacts());
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'FAIL');
  assert.match(network.detail, /not Pharos Atlantic/);
});

test('R15.1 SV-11 a draft declaring a non-chain value FAILS, never passes and never substitutes', () => {
  /*
   * The refusal message must not report the configured chain as if the draft
   * had declared it. This is the property that stops an unparseable value from
   * being silently rewritten into the expected one.
   */
  for (const chainId of ['', 'atlantic', '0x', '0', '-1', '0xzz', '1e6']) {
    const result = assessNativeTransferDraft(draftBody({ chainId }), liveFacts());
    const network = checkNamed(result, 'network');
    assert.equal(network.status, 'FAIL', `${JSON.stringify(chainId)} must FAIL`);
    assert.match(
      network.detail,
      /not a valid chain id/,
      `${JSON.stringify(chainId)} must be reported as invalid, not as a mismatch`,
    );
  }
});

test('R15.1 SV-12 an unreadable node chain id is UNAVAILABLE, never PASS', () => {
  /*
   * A failed `eth_chainId` read is not evidence of a match. The draft's own
   * declaration is not independent proof either, so the check must report
   * UNAVAILABLE rather than promote either value to a pass.
   */
  const result = assessNativeTransferDraft(
    draftBody(),
    liveFacts({ observedChainId: null }),
  );
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'UNAVAILABLE');
  assert.match(network.detail, /could not be read/);
});

test('R15.1 SV-13 a node reporting another chain FAILS even when the draft declares the right one', () => {
  const result = assessNativeTransferDraft(
    draftBody(),
    liveFacts({ observedChainId: '688690' }),
  );
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'FAIL');
  assert.match(network.detail, /node reports chain 688690/);
});

test('R15.1 SV-14 a node reporting the chain in hex is compared by value, not by spelling', () => {
  const result = assessNativeTransferDraft(
    draftBody({ chainId: EXPECTED_CHAIN_HEX }),
    liveFacts({ observedChainId: EXPECTED_CHAIN_HEX }),
  );
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'PASS');
});

test('R15.1 SV-15 with live reads disabled the network check passes on the declaration alone and says so', () => {
  /*
   * This is a PASS only about the DRAFT's binding, and the detail says
   * explicitly that nothing was observed live. It is not a claim that the node
   * was on that chain.
   */
  const result = assessNativeTransferDraft(draftBody(), offlineFacts());
  const network = checkNamed(result, 'network');
  assert.equal(network.status, 'PASS');
  assert.match(network.detail, /not observed live/i);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 5. A draft can never be APPROVED
 * ────────────────────────────────────────────────────────────────────────── */

test('R15.1 SV-16 no chain declaration can make a draft APPROVED', () => {
  /*
   * The result type has no APPROVED member: `approved` is the literal `false`
   * and `signedEnvelopeVerified` is the literal `false`. Every combination of
   * chain declaration and observed chain is exercised here to pin that.
   */
  const declarations = [EXPECTED_CHAIN_ID, EXPECTED_CHAIN_HEX, '688690', 'atlantic', '0'];
  const observations = [EXPECTED_CHAIN_ID, EXPECTED_CHAIN_HEX, '688690', null];

  for (const chainId of declarations) {
    for (const observedChainId of observations) {
      const result = assessNativeTransferDraft(
        draftBody({ chainId }),
        liveFacts({ observedChainId }),
      );
      assert.equal(result.approved, false, 'a draft can never be approved');
      assert.equal(
        result.signedEnvelopeVerified,
        false,
        'a draft has no signed envelope, so it can never be verified as one',
      );
      assert.equal(
        (result.classification as string) === 'APPROVED',
        false,
        'no classification may be APPROVED',
      );
      assert.ok(
        ['DRAFT_READY_FOR_WALLET_FLOW', 'DRAFT_NOT_READY', 'DRAFT_UNVERIFIABLE'].includes(
          result.classification,
        ),
        `unexpected classification ${result.classification}`,
      );
    }
  }
});

test('R15.1 SV-17 every check status stays inside the four-value vocabulary', () => {
  const allowed = new Set(['PASS', 'FAIL', 'UNAVAILABLE', 'DELEGATED']);
  const result = assessNativeTransferDraft(draftBody(), liveFacts());
  for (const check of result.checks) {
    assert.ok(
      allowed.has(check.status),
      `check ${check.name} carries status ${check.status}, outside the vocabulary`,
    );
  }
});
