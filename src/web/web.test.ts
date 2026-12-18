/**
 * RAKSA — R13.0 Web Application: test suite
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE PROVES
 * ─────────────────────────────────────────────────────────────────────────────
 * These are integration tests. They start the real HTTP server on an ephemeral
 * loopback port and drive it over real sockets, so what is exercised is the same
 * code path a browser uses: HTTP -> validation -> orchestration -> SDK.
 *
 * Nothing is mocked. Every verdict asserted here is produced by the real pinned
 * production composition inside the SDK, from a real signed envelope.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE TWO ASSERTIONS THAT MATTER MOST
 * ─────────────────────────────────────────────────────────────────────────────
 *  1. INDETERMINATE IS NEVER PROMOTED TO APPROVED. Tested at the policy level,
 *     at the display level, and through the API, including a deliberate attempt
 *     to make the engine indeterminate and then verify no approval leaks out.
 *
 *  2. A RECOVERED SENDER IS NEVER SHOWN AS VERIFIED when the verification result
 *     is INDETERMINATE or FAILED. Tested for chain mismatch, malformed input,
 *     unsupported transaction type, and a bad signature.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit dist paths,
 * so this file cannot be added to it. It is side-loaded from `src/index.test.ts`
 * using the mechanism established in R7.8 for exactly this situation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { createRaksaServer } from './server.js';
import { validatePreflightRequest } from './validation.js';
import { evaluateEnvelope } from './sdk.js';
import {
  CHAIN_PROFILES,
  POLICY_PRESETS,
  MAX_REQUEST_BODY_BYTES,
  findChainProfile,
  findPolicyPreset,
} from './config.js';
import { HISTORICAL_RPC_EVIDENCE, RPC_OBSERVATION_STATE } from './evidence.js';

/* ════════════════════════════════════════════════════════════════════════
 * The published specification fixture.
 *
 * A real, signed chain-1337 0x53 envelope. Verbatim from the specification's
 * test cases, independently corroborated in R12.1.
 *
 *   sender: 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a
 *   hash:   0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe
 * ════════════════════════════════════════════════════════════════════════ */

const FIXTURE =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const FIXTURE_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const FIXTURE_HASH = '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe';

/* ════════════════════════════════════════════════════════════════════════
 * Server lifecycle
 * ════════════════════════════════════════════════════════════════════════ */

let server: Server;
let baseUrl: string;

test.before(async () => {
  server = createRaksaServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    /* Port 0 = ephemeral, so tests never collide with a running dev server. */
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

async function postPreflight(payload: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}/api/preflight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

/**
 * Read a response body as loosely-typed JSON.
 *
 * The API's response shapes are asserted field-by-field in the tests below, so a
 * permissive type here is deliberate: it keeps the assertions (not the compiler)
 * responsible for proving the shape.
 */
async function readJson(response: Response): Promise<any> {
  return response.json();
}

/** Convenience wrapper for a well-formed evaluation request. */
async function evaluate(
  envelope: string,
  policyPresetId: string,
  chainProfileId: string,
): Promise<any> {
  const { status, body } = await postPreflight({ envelope, policyPresetId, chainProfileId });
  assert.equal(status, 200, `expected 200, got ${status}: ${JSON.stringify(body)}`);
  assert.equal(body.ok, true);
  return body.result;
}

/* ════════════════════════════════════════════════════════════════════════
 * A. HTTP surface
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 A-1: GET / serves the application HTML', async () => {
  const response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  const html = await response.text();
  assert.match(html, /RAKSA/);
  /* Every product area is reachable from the shared shell. */
  assert.match(html, /Dashboard/);
  assert.match(html, /Preflight Check/);
  assert.match(html, /Transaction Studio/);
  assert.match(html, /Analytics/);
  assert.match(html, /Deployments/);
  assert.match(html, /Settings/);
  assert.match(html, /Documentation/);
  /* The shell must not pretend a transaction is safe to submit, or hard-code an account. */
  assert.doesNotMatch(html, /0xEE86/i);
  assert.doesNotMatch(html, /Safe to Submit/i);
});

test('R13.0 A-1b: the application shell carries honest local-tool framing', async () => {
  const html = await (await fetch(`${baseUrl}/`)).text();
  assert.match(html, /local preflight/i);
  /* Wallet support is READ-ONLY account/chain/balance access — the shell
   * says so, and still promises no signing and no broadcast. */
  assert.match(html, /read-only wallet/i);
  assert.match(html, /no signing/i);
  assert.match(html, /no broadcast/i);
});

test('PE-WALLET-0: app.js never invokes a sending or signing wallet method', async () => {
  const js = await (await fetch(`${baseUrl}/app.js`)).text();
  /* The forbidden surfaces must not even appear as call sites. */
  assert.doesNotMatch(js, /eth_sendTransaction/);
  assert.doesNotMatch(js, /eth_sendRawTransaction/);
  assert.doesNotMatch(js, /eth_signTransaction/);
  assert.doesNotMatch(js, /personal_sign/);
  /* The permitted read-only wallet surface must be present. */
  assert.match(js, /eth_requestAccounts/);
  assert.match(js, /eth_chainId/);
  assert.match(js, /eth_getBalance/);
});

test('PE-WALLET-1: the expected chain id is server-owned, never a client literal', async () => {
  const js = await (await fetch(`${baseUrl}/app.js`)).text();

  /*
   * The expected network must come from GET /api/config. A client-side chain-id
   * literal can drift from the server and, worse, lets the page declare a chain
   * the wallet never reported.
   */
  assert.doesNotMatch(js, /688689/, 'app.js must not carry the chain id as a literal');
  assert.doesNotMatch(
    js,
    /ATLANTIC_CHAIN_ID_DECIMAL/,
    'the duplicated chain-id constant must not exist',
  );

  /* The chain id is read from the production-baseline profile, else network. */
  assert.match(js, /isProductionBaseline/);
  assert.match(js, /function expectedChainId\(/);

  /*
   * A failed `eth_chainId` read must NOT be substituted with the expected
   * chain. The old defect was `walletState.chainId || <literal>`, which
   * silently declared the expected network.
   */
  assert.doesNotMatch(
    js,
    /walletState\.chainId\s*\|\|/,
    'a failed chain read must never fall back to the expected chain',
  );
  assert.match(js, /function walletNetworkState\(/);
  assert.match(js, /'unknown'/);

  /* The draft body sends the chain the wallet actually reported. */
  assert.match(js, /chainId:\s*walletState\.chainId\b(?!\s*\|\|)/);

  /* Three distinguishable UI states, so "unread" is not shown as "wrong". */
  assert.match(js, /chip\('Unsupported network', 'bad'\)/);
  assert.match(js, /chip\('Network unknown', 'warn'\)/);
});

test('R13.0 A-2: static assets are served with correct content types', async () => {
  const css = await fetch(`${baseUrl}/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);

  const js = await fetch(`${baseUrl}/app.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
});

test('R13.0 A-2b: recorded example envelopes are served without key material', async () => {
  const response = await fetch(`${baseUrl}/recorded-examples.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /javascript/);
  const text = await response.text();
  assert.match(text, /RAKSA_RECORDED_EXAMPLES/);
  assert.doesNotMatch(text, /privateKey|private_key|secretKey|secret_key|mnemonic/i);
});

test('R13.0 A-3: GET /api/health reports local-process scope only', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await readJson(response);
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'raksa-web');
  /*
   * The health check must not claim to have observed the network. This is the
   * machine-checkable form of "do not fabricate live network status".
   */
  assert.equal(body.networkObserved, false);
  assert.equal(body.scope, 'local-process-only');
});

test('R13.0 A-4: GET /api/config exposes server-owned presets and profiles', async () => {
  const response = await fetch(`${baseUrl}/api/config`);
  assert.equal(response.status, 200);
  const body = await readJson(response);

  assert.ok(Array.isArray(body.chainProfiles));
  assert.ok(Array.isArray(body.policyPresets));
  assert.equal(body.policyPresets.length, POLICY_PRESETS.length);
  assert.equal(body.chainProfiles.length, CHAIN_PROFILES.length);

  /* Every preset carries its rules so the UI can explain what will be applied. */
  for (const preset of body.policyPresets) {
    assert.ok(preset.rules.length > 0, `preset ${preset.id} must expose its rules`);
    assert.equal(typeof preset.description, 'string');
  }

  /* Exactly one profile is the production baseline. */
  const baselines = body.chainProfiles.filter((p: any) => p.isProductionBaseline);
  assert.equal(baselines.length, 1);
  assert.equal(baselines[0].chainId, '688689');

  /* The SDK facts are reported, and the Atlantic chain id matches. */
  assert.equal(body.sdk.atlanticChainId, '688689');
  assert.equal(body.sdk.transactionType, '0x53');

  /* Build facts describe this package, never the chain. */
  assert.equal(body.build.packageName, 'raksa');
  assert.equal(body.build.packageVersion, '0.1.0');
  assert.equal(body.build.service, 'raksa-web');

  /* Configured network facts are labelled configuration, not observations. */
  assert.equal(body.network.chainId, '688689');
  assert.equal(body.network.chainName, 'Pharos Atlantic Testnet');
  assert.equal(body.network.nativeToken, 'PHRS');
  assert.equal(body.network.sponsorQuotaDenomination, 'PROS');
  assert.equal(body.network.rpcUrl, 'https://atlantic.dplabs-internal.com');
  assert.equal(body.network.explorerUrl, 'https://atlantic.pharosscan.xyz');
  assert.equal(body.network.sponsoredTransactionType, '0x53');
  assert.equal(body.network.sponsorAddresses.challenge, '0xfa219F1493D5ee63cEbC266327E40F0A299D431B');
  assert.equal(body.network.referenceApp, '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983');
  assert.ok(Array.isArray(body.network.configuredValues));
  assert.ok(body.network.configuredValues.length >= 8);

  /* Rule values are exposed so the UI can show what the server enforces. */
  const standard = body.policyPresets.find((preset: any) => preset.id === 'standard');
  /*
   * No GAS_LIMIT rule survives in `standard`: the former 10,000,000 ceiling
   * was an internal placeholder with no official Pharos basis, and official
   * documentation specifies no per-transaction protocol gas ceiling
   * (see src/gas-policy.ts). The 100 PHRS value ceiling is preserved.
   */
  assert.equal(standard.rules.find((r: any) => r.type === 'GAS_LIMIT'), undefined);
  assert.equal(standard.rules.find((r: any) => r.type === 'VALUE_LIMIT').maxValue, '100000000000000000000');
  assert.ok(!JSON.stringify(standard).includes('"maxGasLimit":"10000000"'));

  /* The effective gas policy is exposed exactly as enforced. */
  assert.equal(body.gasPolicy.protocolPerTransactionGasCeiling, null);
  assert.equal(
    body.gasPolicy.protocolPerTransactionGasCeilingStatement,
    'NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION',
  );
  assert.equal(body.gasPolicy.nativeTransferIntrinsicGas, '21000');
  assert.equal(body.gasPolicy.suggestedNativeTransferGasLimit, '25200');
  assert.equal(body.gasPolicy.estimateSafetyMarginBps, 2000);
  assert.ok(Array.isArray(body.gasPolicy.evidence) && body.gasPolicy.evidence.length >= 6);
  const transferGas = body.policyPresets.find((preset: any) => preset.id === 'transfer-gas');
  assert.equal(transferGas.rules[0].maxGasLimit, '21000');
  const targetScoped = body.policyPresets.find((preset: any) => preset.id === 'target-scoped');
  assert.deepEqual(targetScoped.rules.find((r: any) => r.type === 'TARGET_ALLOWLIST').allowedTargets, [
    '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
  ]);
  const senderScoped = body.policyPresets.find((preset: any) => preset.id === 'sender-scoped');
  assert.deepEqual(senderScoped.rules.find((r: any) => r.type === 'SENDER_ALLOWLIST').allowedSenders, [
    '0x000000000000000000000000000000000000dEaD',
  ]);
});

test('R13.0 A-5: unknown API paths return 404 JSON', async () => {
  const response = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(response.status, 404);
  const body = await readJson(response);
  assert.equal(body.error, 'NOT_FOUND');
});

test('R13.0 A-6: wrong methods are refused with 405 and an Allow header', async () => {
  const get = await fetch(`${baseUrl}/api/preflight`);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');

  const post = await fetch(`${baseUrl}/api/health`, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET');
});

test('R13.0 A-7: path traversal cannot escape the public directory', async () => {
  for (const path of ['/../package.json', '/api/../package.json', '/..%2fpackage.json']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.ok(
      response.status === 404 || response.status === 400,
      `${path} must not be served (got ${response.status})`,
    );
    const text = await response.text();
    assert.ok(!text.includes('"name": "raksa"'), `${path} must not leak package.json`);
  }
});

test('R13.0 A-8: security headers are applied to responses', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  const csp = response.headers.get('content-security-policy') ?? '';
  /*
   * The CSP must forbid external origins. This is the structural guarantee that
   * a submitted envelope cannot be sent to a third party from the browser.
   */
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.ok(!csp.includes('http://') && !csp.includes('https://'), 'CSP must not allow external origins');
});

/* ════════════════════════════════════════════════════════════════════════
 * B. The approval path — real SDK verdict
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 B-1: a valid envelope reaches POLICY_APPROVED with real SDK evidence', async () => {
  const result = await evaluate(FIXTURE, 'standard', 'local-test');

  assert.equal(result.displayState, 'POLICY_APPROVED');
  /* The SDK's own outcome for "verified and approved, but no transport". */
  assert.equal(result.sdkOutcome, 'SUBMISSION_DISABLED');

  /* The sender and hash are the real recovered values, not caller-supplied. */
  assert.equal(result.verification.state, 'VERIFIED');
  assert.equal(result.verification.sender, FIXTURE_SENDER);
  assert.equal(result.verification.transactionHash, FIXTURE_HASH);

  /* Decoded transaction evidence is present and correct. */
  assert.equal(result.verification.transaction.chainId, '1337');
  assert.equal(result.verification.transaction.gasLimit, '50000');
  assert.equal(result.verification.transaction.to, null);
  assert.equal(result.verification.transaction.transactionType, '0x53');

  assert.equal(result.approved, true);
  /* Approval must never imply submission in this build. */
  assert.equal(result.submitted, false);
});

test('R13.0 B-2: approval under a non-baseline profile is labelled as such', async () => {
  const result = await evaluate(FIXTURE, 'standard', 'local-test');
  assert.equal(result.chainProfile.isProductionBaseline, false);
  /* The interpretation must warn that this says nothing about Atlantic. */
  assert.match(result.interpretation, /non-production test profile/i);
});

test('R13.0 B-3: the production baseline rejects the chain-1337 fixture honestly', async () => {
  const result = await evaluate(FIXTURE, 'standard', 'atlantic');

  assert.equal(result.displayState, 'VERIFICATION_FAILED');
  assert.equal(result.sdkOutcome, 'CHAIN_MISMATCH');
  assert.equal(result.approved, false);
  assert.equal(result.chainProfile.isProductionBaseline, true);
});

/* ════════════════════════════════════════════════════════════════════════
 * C. Policy outcomes
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 C-1: a conclusive policy violation produces POLICY_DENIED with rule evidence', async () => {
  const result = await evaluate(FIXTURE, 'transfer-gas', 'local-test');

  assert.equal(result.displayState, 'POLICY_DENIED');
  assert.equal(result.sdkOutcome, 'POLICY_DENIED');
  assert.equal(result.approved, false);

  assert.equal(result.policy.state, 'POLICY_DENIED');
  assert.equal(result.policy.passed, false);
  assert.equal(result.policy.conclusive, true);

  /* The failing rule is identified by id and carries the engine's own message. */
  const failing = result.policy.ruleResults.filter((r: any) => r.status === 'FAIL');
  assert.equal(failing.length, 1);
  assert.equal(failing[0].ruleId, 'gas-ceiling-transfer');
  assert.match(failing[0].message, /exceeds maximum/i);
});

test('R13.0 C-2: an undecidable mandatory rule produces POLICY_INDETERMINATE', async () => {
  const result = await evaluate(FIXTURE, 'target-scoped', 'local-test');

  assert.equal(result.displayState, 'POLICY_INDETERMINATE');
  assert.equal(result.sdkOutcome, 'POLICY_INDETERMINATE');
  assert.equal(result.approved, false);

  /* The engine itself reports non-conclusive; the web layer does not decide this. */
  assert.equal(result.policy.passed, false);
  assert.equal(result.policy.conclusive, false);
  assert.deepEqual(result.policy.mandatoryIndeterminateRuleIds, ['target-allowlist']);

  const rule = result.policy.ruleResults.find((r: any) => r.ruleId === 'target-allowlist');
  assert.equal(rule.status, 'INDETERMINATE');
});

test('R13.0 C-3: the pinned composition supplies the recovered sender to policy', async () => {
  /*
   * This is the strongest available proof that sender provenance reaches the
   * policy engine. The allowlist contains one unrelated address; the engine
   * rejects by NAME, quoting the address recovered from the envelope — a value
   * the caller never supplied and cannot influence.
   */
  const result = await evaluate(FIXTURE, 'sender-scoped', 'local-test');

  assert.equal(result.displayState, 'POLICY_DENIED');
  const rule = result.policy.ruleResults.find((r: any) => r.ruleId === 'sender-allowlist');
  assert.equal(rule.status, 'FAIL');
  assert.match(rule.message, /not in allowlist/i);
  assert.ok(
    rule.message.includes(FIXTURE_SENDER),
    'the denial message must quote the sender recovered from the envelope',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * D. INDETERMINATE is never promoted to APPROVED
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 D-1: an indeterminate policy result is never reported as approved', async () => {
  const result = await evaluate(FIXTURE, 'target-scoped', 'local-test');

  /* Four independent statements that must all hold together. */
  assert.notEqual(result.displayState, 'POLICY_APPROVED');
  assert.equal(result.approved, false);
  assert.equal(result.policy.conclusive, false);
  assert.equal(result.submitted, false);

  /* The interpretation must explicitly say this is not an approval. */
  assert.match(result.interpretation, /not an approval/i);
});

test('R13.0 D-2: no policy preset can turn an indeterminate verdict into an approval', async () => {
  /*
   * Sweep every preset. Any preset whose engine verdict is non-conclusive must
   * produce approved === false. This is the generic form of the invariant, so it
   * keeps holding if presets are added later.
   */
  for (const preset of POLICY_PRESETS) {
    const result = await evaluate(FIXTURE, preset.id, 'local-test');
    if (result.policy.conclusive === false) {
      assert.equal(
        result.approved,
        false,
        `preset ${preset.id} produced a non-conclusive verdict but reported approved`,
      );
      assert.notEqual(result.displayState, 'POLICY_APPROVED');
    }
    /* And approval is only ever claimed when the engine was conclusive and passed. */
    if (result.approved) {
      assert.equal(result.policy.conclusive, true, `preset ${preset.id}: approved without conclusiveness`);
      assert.equal(result.policy.passed, true, `preset ${preset.id}: approved without passing`);
      /* The verdict must be attributable, never a bare guess. */
      assert.notEqual(result.policy.verdictSource, 'NONE', `preset ${preset.id}: approved with no verdict source`);
    }
  }
});

test('R13.1 D-4: the approval verdict is carried verbatim from the SDK, with its rule table', async () => {
  /*
   * R13.0 could only INFER the approval verdict: `SUBMISSION_DISABLED` carried no
   * `policy` object, so the web layer derived passed/conclusive from the SDK's
   * control flow and labelled the result `IMPLIED_BY_APPROVAL_GATE`.
   *
   * R13.1 makes the SDK carry the verdict on the approval path, so the label is
   * now `SDK_RESULT` and the per-rule breakdown is genuinely present. This is
   * strictly stronger evidence than R13.0 could offer: the rule table is the
   * engine's own, not a reconstruction.
   */
  const result = await evaluate(FIXTURE, 'standard', 'local-test');
  assert.equal(result.displayState, 'POLICY_APPROVED');
  assert.equal(result.policy.verdictSource, 'SDK_RESULT');
  assert.equal(result.policy.passed, true);
  assert.equal(result.policy.conclusive, true);

  /* The per-rule breakdown now exists, and it is the engine's own. */
  assert.ok(Array.isArray(result.policy.ruleResults), 'the approval must carry a rule table');
  assert.ok(result.policy.ruleResults.length > 0, 'the rule table must not be empty');
  for (const rule of result.policy.ruleResults) {
    assert.equal(rule.status, 'PASS', `approval requires every rule to pass, got ${rule.ruleId}`);
  }
  /* No gate-implied note is needed because nothing is being implied. */
  assert.equal(result.policy.verdictNote, undefined);
});

test('R13.1 D-6: the approval evidence names the exact sender and hash that were approved', async () => {
  /*
   * The core R13.1 property: the evidence on the approval result must be the
   * recovered sender and the real transaction hash, taken from the SAME
   * evaluation that produced the verdict — not from a second verification call.
   */
  const result = await evaluate(FIXTURE, 'standard', 'local-test');

  assert.equal(result.sdkOutcome, 'SUBMISSION_DISABLED');
  assert.equal(result.verification.state, 'VERIFIED');
  assert.equal(result.verification.sender, FIXTURE_SENDER);
  assert.equal(result.verification.transactionHash, FIXTURE_HASH);
  /* The chain the evaluation was actually bound to, decoded from the envelope. */
  assert.equal(result.verification.transaction.chainId, '1337');

  /* Approval still never implies submission. */
  assert.equal(result.approved, true);
  assert.equal(result.submitted, false);
});

test('R13.0 D-5: denial and indeterminate verdicts are reported verbatim from the SDK', async () => {
  /* Where the SDK DOES carry a verdict, the web layer must not re-derive it. */
  const denied = await evaluate(FIXTURE, 'transfer-gas', 'local-test');
  assert.equal(denied.policy.verdictSource, 'SDK_RESULT');
  assert.ok(Array.isArray(denied.policy.ruleResults));
  assert.ok(denied.policy.ruleResults.length > 0);

  const indeterminate = await evaluate(FIXTURE, 'target-scoped', 'local-test');
  assert.equal(indeterminate.policy.verdictSource, 'SDK_RESULT');
  assert.ok(Array.isArray(indeterminate.policy.ruleResults));
  assert.ok(indeterminate.policy.ruleResults.length > 0);
});

test('R13.0 D-3: an unsupported transaction type is INDETERMINATE, not invalid and not approved', async () => {
  /* A well-formed EIP-1559 (0x02) transaction: valid, but not this adapter's type. */
  const result = await evaluate('0x02f8720182031184773594008504a817c80082520894', 'standard', 'local-test');

  assert.equal(result.displayState, 'INDETERMINATE');
  assert.equal(result.sdkOutcome, 'ENVELOPE_INDETERMINATE');
  assert.equal(result.verification.state, 'INDETERMINATE');
  assert.equal(result.approved, false);
  /* Crucially, an unsupported type is NOT mislabelled as invalid. */
  assert.notEqual(result.displayState, 'INVALID_TRANSACTION');
  assert.notEqual(result.displayState, 'POLICY_APPROVED');
});

/* ════════════════════════════════════════════════════════════════════════
 * E. A recovered sender is never shown when verification did not succeed
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 E-1: chain mismatch withholds the recovered sender', async () => {
  const result = await evaluate(FIXTURE, 'standard', 'atlantic');

  assert.equal(result.verification.state, 'VERIFIED_WRONG_CHAIN');
  /*
   * THE ASSERTION THAT MATTERS: even though the signature is cryptographically
   * valid, the address must not be surfaced, because it did not verify for the
   * selected network.
   */
  assert.equal(result.verification.sender, undefined);
  assert.equal(result.verification.transactionHash, undefined);
  assert.equal(result.verification.transaction, undefined);
});

test('R13.0 E-2: a malformed envelope exposes no sender and no policy verdict', async () => {
  const result = await evaluate('0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b841', 'standard', 'local-test');

  assert.equal(result.displayState, 'INVALID_TRANSACTION');
  assert.equal(result.verification.state, 'VERIFICATION_FAILED');
  assert.equal(result.verification.sender, undefined);
  assert.equal(result.policy.state, 'NOT_EVALUATED');
  /* The precise SDK code is carried through for diagnosis. */
  assert.equal(result.verification.code, 'TRUNCATED_INPUT');
  assert.equal(result.verification.stage, 'DECODE');
});

test('R13.0 E-3: an unsupported type exposes no sender', async () => {
  const result = await evaluate('0x02f8720182031184773594008504a817c80082520894', 'standard', 'local-test');
  assert.equal(result.verification.sender, undefined);
  assert.equal(result.verification.transactionHash, undefined);
});

test('R13.0 E-4: a non-canonical signature scalar is refused and exposes no sender', async () => {
  /* Replace the trailing 32-byte `s` with zeros, which is an invalid scalar. */
  const broken = FIXTURE.slice(0, -64) + '0'.repeat(64);
  const result = await evaluate(broken, 'standard', 'local-test');

  assert.equal(result.displayState, 'INVALID_TRANSACTION');
  assert.equal(result.verification.state, 'VERIFICATION_FAILED');
  assert.equal(result.verification.sender, undefined);
  assert.equal(result.policy.state, 'NOT_EVALUATED');
});

test('R13.0 E-5: trailing bytes after the envelope are rejected', async () => {
  const result = await evaluate(FIXTURE + 'ff', 'standard', 'local-test');
  assert.equal(result.displayState, 'INVALID_TRANSACTION');
  assert.equal(result.verification.code, 'TRAILING_BYTES');
  assert.equal(result.verification.sender, undefined);
});

/* ════════════════════════════════════════════════════════════════════════
 * F. The API boundary refuses forged trust inputs
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 F-1: a caller-asserted sender is refused at the boundary', async () => {
  const { status, body } = await postPreflight({
    envelope: FIXTURE,
    policyPresetId: 'standard',
    chainProfileId: 'local-test',
    verifiedSender: '0x000000000000000000000000000000000000dEaD',
  });
  assert.equal(status, 400);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'REFUSED_MEMBER');
  /* The rejection must name what was refused. */
  assert.match(body.message, /verifiedSender/);
});

test('R13.0 F-2: every caller-supplied trust member is refused', async () => {
  const refused = [
    'sender',
    'verifiedSender',
    'transactionHash',
    'hash',
    'digest',
    'verdict',
    'approved',
    'policy',
    'policyVerdict',
    'policyResult',
    'attestation',
    'chainId',
    'transaction',
    'payload',
    'transport',
    'hooks',
    'evaluate',
    'adapt',
  ];

  for (const member of refused) {
    const { status, body } = await postPreflight({
      envelope: FIXTURE,
      policyPresetId: 'standard',
      chainProfileId: 'local-test',
      [member]: 'forged',
    });
    assert.equal(status, 400, `member '${member}' must be refused`);
    assert.equal(body.error, 'REFUSED_MEMBER', `member '${member}' must be reported as refused`);
  }
});

test('R13.0 F-3: an unknown member is refused rather than ignored', async () => {
  const { status, body } = await postPreflight({
    envelope: FIXTURE,
    policyPresetId: 'standard',
    chainProfileId: 'local-test',
    somethingNew: 1,
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'UNKNOWN_MEMBER');
});

test('R13.0 F-4: an unknown policy preset is refused (policy is server-owned)', async () => {
  const { status, body } = await postPreflight({
    envelope: FIXTURE,
    policyPresetId: 'allow-everything',
    chainProfileId: 'local-test',
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'POLICY_PRESET_UNKNOWN');
});

test('R13.0 F-5: an unknown chain profile is refused (chain binding is server-owned)', async () => {
  const { status, body } = await postPreflight({
    envelope: FIXTURE,
    policyPresetId: 'standard',
    chainProfileId: 'mainnet',
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'CHAIN_PROFILE_UNKNOWN');
});

test('R13.0 F-6: malformed and hostile bodies are rejected safely', async () => {
  const cases: Array<[string, unknown]> = [
    ['malformed JSON', 'not json'],
    ['array body', []],
    ['null body', null],
    ['numeric body', 42],
    ['string envelope', { envelope: 5, policyPresetId: 'standard', chainProfileId: 'local-test' }],
    ['non-hex envelope', { envelope: 'hello', policyPresetId: 'standard', chainProfileId: 'local-test' }],
    ['odd hex', { envelope: '0x53f', policyPresetId: 'standard', chainProfileId: 'local-test' }],
    ['empty envelope', { envelope: '', policyPresetId: 'standard', chainProfileId: 'local-test' }],
    ['no 0x prefix', { envelope: '53aa', policyPresetId: 'standard', chainProfileId: 'local-test' }],
    ['missing preset', { envelope: FIXTURE, chainProfileId: 'local-test' }],
    ['missing chain', { envelope: FIXTURE, policyPresetId: 'standard' }],
  ];

  for (const [label, payload] of cases) {
    const { status, body } = await postPreflight(payload);
    assert.equal(status, 400, `${label} must be a 400`);
    assert.equal(body.ok, false, `${label} must report ok:false`);
    assert.equal(typeof body.error, 'string', `${label} must report an error code`);
    assert.equal(typeof body.message, 'string', `${label} must report a message`);
    /* The rejection must not echo the submitted envelope back. */
    assert.ok(!JSON.stringify(body).includes(FIXTURE), `${label} must not echo the envelope`);
    /* And must not leak internals. */
    assert.ok(!/at .*\.js:\d+/.test(body.message), `${label} must not leak a stack frame`);
  }
});

test('R13.0 F-7: an oversized body is refused with 413', async () => {
  const oversized = '0x' + 'ab'.repeat(MAX_REQUEST_BODY_BYTES);
  const response = await fetch(`${baseUrl}/api/preflight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      envelope: oversized,
      policyPresetId: 'standard',
      chainProfileId: 'local-test',
    }),
  }).catch(() => null);

  /* Either a clean 413, or the server closes the connection mid-stream. Both
     are safe outcomes; the point is that the body was never fully processed. */
  if (response !== null) {
    assert.equal(response.status, 413);
    const body = await readJson(response);
    assert.equal(body.error, 'TOO_LARGE');
  }
});

test('R13.0 F-8: validation is pure and rejects without touching the SDK', () => {
  /* Direct unit coverage of the boundary, independent of the HTTP layer. */
  const bad = validatePreflightRequest({ envelope: '0xzz', policyPresetId: 'standard', chainProfileId: 'local-test' });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, 'ENVELOPE_NOT_HEX');

  const good = validatePreflightRequest({ envelope: FIXTURE, policyPresetId: 'standard', chainProfileId: 'local-test' });
  assert.equal(good.ok, true);
  if (good.ok) {
    /* The profile and preset are resolved to server-owned objects. */
    assert.equal(good.value.chainProfile.id, 'local-test');
    assert.equal(good.value.policyPreset.id, 'standard');
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * G. Execution evidence is truthful
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 G-1: /api/evidence reports zero live RPC and no on-chain executions', async () => {
  const response = await fetch(`${baseUrl}/api/evidence`);
  assert.equal(response.status, 200);
  const body = await readJson(response);

  assert.equal(body.rpcObservation.liveChecksPerformedByThisBuild, 0);
  assert.equal(body.rpcObservation.state, 'NOT_OBSERVED_BY_THIS_BUILD');
  assert.deepEqual(body.onChainExecutions, []);
  /* The empty state must be explained rather than left blank. */
  assert.match(body.onChainExplanation, /no transaction has been submitted/i);
});

test('R13.0 G-2: historical observations carry timestamp, provenance and limitations', async () => {
  const response = await fetch(`${baseUrl}/api/evidence`);
  const body = await readJson(response);

  assert.ok(body.historicalObservations.length > 0);
  assert.ok(body.historicalProvenance.capturedAt);
  assert.ok(body.historicalProvenance.endpoint);
  assert.ok(body.historicalProvenance.pinnedBlockNumber);

  for (const observation of body.historicalObservations) {
    assert.ok(observation.capturedAt, 'every observation needs its own timestamp');
    assert.ok(observation.limitation, 'every observation must state what it does not prove');
    assert.equal(observation.jsonRpcError, null);
    /* No observation may be labelled as live. */
    assert.ok(!/live|current status/i.test(observation.resultSummary));
  }
});

test('R13.0 G-3: no fabricated execution data is present anywhere in the evidence payload', async () => {
  const response = await fetch(`${baseUrl}/api/evidence`);
  const raw = JSON.stringify(await readJson(response));

  /* There must be no receipt-like, settlement-like, or charge-like structure. */
  assert.ok(!/receipt/i.test(raw) || /no transaction/i.test(raw));
  assert.ok(!/"sponsorCharge"/.test(raw));
  assert.ok(!/"settlementStatus"/.test(raw));
  assert.ok(!/"blockNumber":\s*\d{5,}/.test(raw), 'no fabricated block number in the payload');
});

test('R13.0 G-4: the RPC observation state is a fixed constant, not a probe', () => {
  assert.equal(RPC_OBSERVATION_STATE.state, 'NOT_OBSERVED_BY_THIS_BUILD');
  /* The historical evidence set is static and non-empty. */
  assert.ok(HISTORICAL_RPC_EVIDENCE.length >= 2);
  for (const entry of HISTORICAL_RPC_EVIDENCE) {
    assert.equal(entry.httpStatus, 200);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * H. Orchestration invariants
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.0 H-1: every display state is one of the eight permitted values', async () => {
  const permitted = new Set([
    'VERIFIED',
    'VERIFICATION_FAILED',
    'INDETERMINATE',
    'POLICY_APPROVED',
    'POLICY_DENIED',
    'POLICY_INDETERMINATE',
    'INVALID_TRANSACTION',
    'INTERNAL_ERROR',
  ]);

  const samples: Array<[string, string, string]> = [
    [FIXTURE, 'standard', 'local-test'],
    [FIXTURE, 'standard', 'atlantic'],
    [FIXTURE, 'transfer-gas', 'local-test'],
    [FIXTURE, 'target-scoped', 'local-test'],
    [FIXTURE, 'sender-scoped', 'local-test'],
    ['0x02f8720182031184773594008504a817c80082520894', 'standard', 'local-test'],
    ['0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b841', 'standard', 'local-test'],
  ];

  for (const [envelope, preset, chain] of samples) {
    const result = await evaluate(envelope, preset, chain);
    assert.ok(
      permitted.has(result.displayState),
      `displayState '${result.displayState}' is not one of the eight permitted states`,
    );
  }
});

test('R13.0 H-2: distinct SDK outcomes are not collapsed into one display state', async () => {
  /*
   * CHAIN_MISMATCH, ENVELOPE_INVALID and ENVELOPE_INDETERMINATE are three
   * different SDK facts. They must not all land on the same display state, or the
   * UI would be unable to tell a wrong-network transaction from a malformed one.
   */
  const mismatch = await evaluate(FIXTURE, 'standard', 'atlantic');
  const invalid = await evaluate('0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b841', 'standard', 'local-test');
  const unsupported = await evaluate('0x02f8720182031184773594008504a817c80082520894', 'standard', 'local-test');

  assert.equal(mismatch.sdkOutcome, 'CHAIN_MISMATCH');
  assert.equal(invalid.sdkOutcome, 'ENVELOPE_INVALID');
  assert.equal(unsupported.sdkOutcome, 'ENVELOPE_INDETERMINATE');

  /* The two definite failures may share a display state, but the indeterminate
     one must be distinct from both. */
  assert.notEqual(unsupported.displayState, invalid.displayState);
  assert.notEqual(unsupported.displayState, mismatch.displayState);

  /* The raw SDK outcome is always carried, so no information is lost. */
  for (const result of [mismatch, invalid, unsupported]) {
    assert.equal(typeof result.sdkOutcome, 'string');
    assert.ok(result.sdkOutcome.length > 0);
  }
});

test('R13.0 H-3: evaluateEnvelope never throws on hostile input', async () => {
  const chainProfile = findChainProfile('local-test');
  const policyPreset = findPolicyPreset('standard');
  assert.ok(chainProfile && policyPreset);

  const hostile = [
    '',
    '0x',
    'not hex at all',
    '0x02',
    '0x' + 'ff'.repeat(500),
    FIXTURE.slice(0, 20),
  ];

  for (const envelope of hostile) {
    /* Contractually non-throwing: it must resolve with a result object. */
    const result = await evaluateEnvelope({ envelope, chainProfile, policyPreset });
    assert.equal(typeof result.displayState, 'string');
    assert.equal(result.approved, false);
  }
});

test('R13.0 H-4: the web layer never reports a caller-influenced sender', async () => {
  /*
   * The same envelope must always yield the same recovered sender, no matter
   * what else the request contains. Since forged members are refused outright,
   * the only accepted shape cannot carry an identity at all.
   */
  const first = await evaluate(FIXTURE, 'standard', 'local-test');
  const second = await evaluate(FIXTURE, 'standard', 'local-test');
  assert.equal(first.verification.sender, second.verification.sender);
  assert.equal(first.verification.sender, FIXTURE_SENDER);
});

test('R13.0 H-5: an approval never reports submitted:true', async () => {
  /*
   * No transport is injected in this build, so approval must always be paired
   * with submitted === false. This is the machine-checkable form of
   * "approval does not mean the transaction was sponsored or executed".
   */
  const result = await evaluate(FIXTURE, 'standard', 'local-test');
  assert.equal(result.displayState, 'POLICY_APPROVED');
  assert.equal(result.submitted, false);
  assert.match(result.interpretation, /nothing was submitted/i);
});

test('R13.0 H-6: evaluation is deterministic', async () => {
  const a = await evaluate(FIXTURE, 'standard', 'local-test');
  const b = await evaluate(FIXTURE, 'standard', 'local-test');
  assert.equal(a.displayState, b.displayState);
  assert.equal(a.sdkOutcome, b.sdkOutcome);
  assert.equal(a.verification.sender, b.verification.sender);
  assert.equal(a.verification.transactionHash, b.verification.transactionHash);
  assert.equal(a.policy.state, b.policy.state);
});

/* ════════════════════════════════════════════════════════════════════════
 * Simple Mode draft endpoint (live reads disabled on this server)
 * ════════════════════════════════════════════════════════════════════════ */

async function postDraft(payload: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}/api/preflight/draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const DRAFT_OK = {
  from: '0x1111111111111111111111111111111111111111',
  to: '0x2222222222222222222222222222222222222222',
  amountPhars: '1.5',
  chainId: '688689',
} as const;

test('PE-DRAFT-1: a draft with live reads disabled is UNVERIFIABLE and never APPROVED', async () => {
  const { status, body } = await postDraft(DRAFT_OK);
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  const result = body.result;
  assert.equal(result.approved, false);
  assert.equal(result.signedEnvelopeVerified, false);
  assert.equal(result.classification, 'DRAFT_UNVERIFIABLE');
  assert.notEqual(result.classification, 'APPROVED');
  const byName = Object.fromEntries(result.checks.map((c: any) => [c.name, c.status]));
  assert.equal(byName['recipient-address'], 'PASS');
  assert.equal(byName['amount'], 'PASS');
  assert.equal(byName['balance'], 'UNAVAILABLE');
  assert.equal(byName['gas-estimate'], 'UNAVAILABLE');
  assert.equal(byName['sponsor-eligibility'], 'DELEGATED');
  assert.equal(byName['signed-envelope-verification'], 'DELEGATED');
});

test('PE-DRAFT-2: definite draft failures are FAIL over HTTP, still never APPROVED', async () => {
  const { status, body } = await postDraft({ ...DRAFT_OK, to: '0x1234', amountPhars: '0' });
  assert.equal(status, 200);
  assert.equal(body.result.classification, 'DRAFT_NOT_READY');
  assert.equal(body.result.approved, false);
  const byName = Object.fromEntries(body.result.checks.map((c: any) => [c.name, c.status]));
  assert.equal(byName['recipient-address'], 'FAIL');
  assert.equal(byName['amount'], 'FAIL');
});

test('PE-DRAFT-3: a draft cannot smuggle trust members or an envelope verdict', async () => {
  for (const smuggled of [
    { ...DRAFT_OK, verdict: 'APPROVED' },
    { ...DRAFT_OK, approved: true },
    { ...DRAFT_OK, sender: DRAFT_OK.from },
    { ...DRAFT_OK, envelope: '0x53ff' },
  ]) {
    const { status, body } = await postDraft(smuggled);
    assert.equal(status, 400, JSON.stringify(smuggled));
    assert.equal(body.ok, false);
  }
  const wrongChainType = await postDraft({ ...DRAFT_OK, chainId: 'atlantic' });
  assert.equal(wrongChainType.status, 400);
});

test('PE-RCPT-1: the receipt route is absent (404) when live reads are disabled', async () => {
  const response = await fetch(
    `${baseUrl}/api/receipt?hash=0x${'ab'.repeat(32)}`,
  );
  assert.equal(response.status, 404);
  const body = await readJson(response);
  assert.equal(body.error, 'NOT_FOUND');
});

test('PE-DOCS-1: documentation matches the shipped wallet and gas-policy behavior', async () => {
  const docs = await (await fetch(`${baseUrl}/docs-content.js`)).text();
  /* The read-only wallet exists; docs must not claim otherwise. */
  assert.doesNotMatch(docs, /no wallet connection/i);
  assert.match(docs, /read-only/i);
  /* The removed internal 10,000,000 standard ceiling must not be documented
   * as enforced configuration anywhere. */
  assert.doesNotMatch(docs, /maxGasLimit = 10000000/);
  assert.doesNotMatch(docs, /"maxGasLimit": "10000000"/);
  assert.match(docs, /no per-transaction protocol gas ceiling/i);
  /* Both newer endpoints are documented with their honest semantics. */
  assert.match(docs, /\/api\/preflight\/draft/);
  assert.match(docs, /\/api\/receipt/);
  assert.match(docs, /cannot express an approval/);
  /* License status must not be overstated: the LICENSE file records that no
   * license has been selected yet, so docs must not claim MIT anywhere. */
  assert.doesNotMatch(docs, /<dt>License<\/dt><dd>MIT<\/dd>/);
  assert.doesNotMatch(docs, /MIT license/i);
  assert.match(docs, /not yet determined/i);
});
