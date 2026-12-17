/**
 * RAKSA — R18.0: cross-surface parity tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * THE DEFECT THIS CLOSES
 * ════════════════════════════════════════════════════════════════════════════
 * Before R18.0 RAKSA had THREE evaluation engines reachable from three surfaces:
 *
 *   CLI        `runPreflight`            (a sponsor-readiness probe; can never
 *                                         produce APPROVED)
 *   Dashboard  `submitVerifiedEnvelope`  (policy only; no gas, no simulation,
 *                                         no sponsor state)
 *   SDK        `runUnifiedPreflight`     (the authoritative pipeline)
 *
 * Three engines meant three possible answers to the same question. This suite
 * proves that the CLI and the dashboard now BOTH delegate to the single
 * authoritative pipeline, and that identical inputs produce identical outcomes,
 * reason codes and check sequences across the two surfaces.
 *
 * It also pins the property that makes the parity meaningful: neither surface
 * can approve without a chain observation, because neither can invent one.
 *
 * OFFLINE: the same injected read-only transport is given to both surfaces.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runUnifiedPreflight } from './application/preflight/unified.js';
import { runPreflightCli } from './application/preflight/index.js';
import { evaluateEnvelopeLive } from './web/sdk.js';
import { findChainProfile, findPolicyPreset } from './web/config.js';
import { PolicyBuilder } from './policy.js';
import type { PolicySet } from './types.js';
import type { EthCallRpc } from './application/read-only-rpc.js';

/* ── Fixtures ──────────────────────────────────────────────────────────── */

/** A signed 0x53 envelope from PUBLIC test-only keys. Not a secret. */
const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

/** A transport whose every read fails, so no chain fact can be invented. */
function refusingRpc(): EthCallRpc {
  const refuse = async (): Promise<never> => {
    throw new Error('no transport in this test');
  };
  return {
    ethCall: refuse,
    getCode: refuse,
    getBlockByNumber: refuse,
    getBlockNumber: refuse,
  };
}

/** Capture stdout while a function runs. */
async function capture<T>(fn: () => Promise<T>): Promise<{ result: T; stdout: string }> {
  const chunks: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    chunks.push(args.map(String).join(' '));
  };
  try {
    const result = await fn();
    return { result, stdout: chunks.join('\n') };
  } finally {
    console.log = original;
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * 1. THE THREE SURFACES AGREE
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 P-1 CLI and dashboard produce the SAME outcome and reason code', async () => {
  const rpc = refusingRpc();

  /* The authoritative engine, called directly. This is the reference answer. */
  const reference = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy: findPolicyPreset('standard')!.policy,
    chainId: 688689n,
    rpc,
    sponsorRole: 'challenge',
  });

  /* The dashboard's live path. */
  const dashboard = await evaluateEnvelopeLive({
    envelope: TEST_ENVELOPE,
    chainProfile: findChainProfile('atlantic')!,
    policyPreset: findPolicyPreset('standard')!,
    rpc,
    sponsorRole: 'challenge',
  });

  assert.equal(dashboard.outcome, reference.outcome, 'dashboard must report the engine outcome');
  assert.equal(dashboard.reasonCode, reference.reasonCode, 'and the engine reason code');
  assert.deepEqual(
    dashboard.checks.map((check) => `${check.name}:${check.status}`),
    reference.checks.map((check) => `${check.name}:${check.status}`),
    'and the identical check sequence',
  );
});

test('R18 P-2 the CLI reports the engine outcome verbatim', async () => {
  const rpc = refusingRpc();
  const policy = parityPolicy();
  const policyPath = writePolicyFile(policy);

  const reference = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy,
    chainId: 688689n,
    rpc,
    sponsorRole: 'challenge',
  });

  const { stdout } = await capture(() =>
    runPreflightCli(
      ['preflight', '--envelope', TEST_ENVELOPE, '--policy', policyPath, '--json'],
      { rpcFactory: () => rpc },
    ),
  );

  const fromCli = JSON.parse(stdout) as {
    outcome: string;
    reasonCode: string;
    checks: { name: string; status: string }[];
  };

  assert.equal(fromCli.outcome, reference.outcome);
  assert.equal(fromCli.reasonCode, reference.reasonCode);
  assert.deepEqual(
    fromCli.checks.map((check) => `${check.name}:${check.status}`),
    reference.checks.map((check) => `${check.name}:${check.status}`),
  );
});

/*
 * ── A REAL LIMITATION, FOUND BY THIS SUITE AND RECORDED HONESTLY ──────────
 *
 * JSON has no `bigint`. A `PolicySet` read from a `--policy` file therefore
 * carries `number` bounds at runtime even though the type declares `bigint`.
 * The engine converts a number losslessly ONLY when it is an exact safe integer
 * (`guard-r12-3e` H-1); anything above 2^53-1 is refused rather than rounded.
 *
 * The dashboard's `standard` preset includes a `VALUE_LIMIT` of 1e20 wei, which
 * is far above 2^53-1. Serialising that preset to JSON and reading it back
 * therefore turns a PASS into `POLICY_INDETERMINATE`. That is the engine
 * correctly refusing to guess, not a bug in this suite — but it means a policy
 * file and an in-process preset are NOT interchangeable for large values.
 *
 * The parity test above uses a policy whose bounds survive a JSON round-trip, so
 * it compares the two SURFACES rather than comparing a lossy encoding. The
 * limitation itself is pinned below so it cannot be forgotten.
 */

/** A policy whose bounds are all exact safe integers, so JSON round-trips. */
function parityPolicy(): PolicySet {
  return new PolicyBuilder('parity', 'Parity policy')
    .addGasLimitCeiling(10_000_000n)
    .addSenderAllowlist(['0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'])
    .setEvaluationMode('ALL')
    .build();
}

test('R18 P-7 a policy bound above 2^53-1 does not survive a JSON round-trip', async () => {
  /*
   * This pins the limitation above as an OBSERVED behaviour rather than a
   * comment. A large VALUE_LIMIT becomes `number` on read, the engine refuses to
   * compare an inexact bound, and the result is INDETERMINATE - never a silent
   * PASS.
   */
  const big = new PolicyBuilder('big', 'Big bound')
    .addValueLimit(100_000_000_000_000_000_000n) // 1e20, > Number.MAX_SAFE_INTEGER
    .setEvaluationMode('ALL')
    .build();

  const roundTripped = JSON.parse(
    JSON.stringify(big, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
  ) as PolicySet;

  assert.equal(
    typeof (roundTripped.rules[0] as { maxValue: unknown }).maxValue,
    'number',
    'JSON cannot carry a bigint, so the bound becomes a number',
  );

  /* The in-process policy is conclusive; the round-tripped one cannot be. */
  const inProcess = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy: big,
    chainId: 688689n,
    rpc: refusingRpc(),
    sponsorRole: 'challenge',
  });
  const fromFile = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy: roundTripped,
    chainId: 688689n,
    rpc: refusingRpc(),
    sponsorRole: 'challenge',
  });

  assert.notEqual(
    fromFile.outcome,
    'APPROVED',
    'an inexact bound must never be treated as satisfied',
  );
  assert.equal(
    fromFile.checks.some((check) => check.status === 'UNAVAILABLE'),
    true,
    'the inexact bound must surface as UNAVAILABLE, not be silently rounded',
  );
  assert.equal(
    fromFile.reasonCode,
    'POLICY_INDETERMINATE',
    'the engine says it cannot decide, rather than guessing',
  );
  assert.notEqual(inProcess.reasonCode, fromFile.reasonCode, 'the two are genuinely different');
});

test('R18 P-3 no surface can approve without a chain observation', async () => {
  /*
   * The load-bearing safety property. A transport that refuses every read must
   * produce INCONCLUSIVE on both surfaces — never APPROVED. If any surface could
   * approve here it would be inventing chain state.
   */
  const rpc = refusingRpc();

  const dashboard = await evaluateEnvelopeLive({
    envelope: TEST_ENVELOPE,
    chainProfile: findChainProfile('atlantic')!,
    policyPreset: findPolicyPreset('standard')!,
    rpc,
    sponsorRole: 'challenge',
  });

  assert.equal(dashboard.approved, false, 'the dashboard must not approve without chain state');
  assert.notEqual(dashboard.outcome, 'APPROVED');

  const { stdout } = await capture(() =>
    runPreflightCli(
      ['preflight', '--envelope', TEST_ENVELOPE, '--policy', writePolicyFile(parityPolicy()), '--json'],
      { rpcFactory: () => rpc },
    ),
  );
  const fromCli = JSON.parse(stdout) as { outcome: string };
  assert.notEqual(fromCli.outcome, 'APPROVED', 'the CLI must not approve without chain state');
});

test('R18 P-4 the dashboard live path never claims a submission', async () => {
  const dashboard = await evaluateEnvelopeLive({
    envelope: TEST_ENVELOPE,
    chainProfile: findChainProfile('atlantic')!,
    policyPreset: findPolicyPreset('standard')!,
    rpc: refusingRpc(),
    sponsorRole: 'challenge',
  });

  assert.equal(dashboard.submitted, false, 'a read-only path must never report a submission');
  assert.equal(dashboard.guarantees.signed, false, 'nothing was signed');
  assert.equal(dashboard.guarantees.broadcast, false, 'nothing was broadcast');
  assert.equal(dashboard.guarantees.willPayInvoked, false, 'willPay must never be called');
  assert.equal(dashboard.guarantees.guaranteesInclusion, false, 'a preflight is not inclusion');
});

test('R18 P-5 the live path surfaces the same evidence the engine produced', async () => {
  const rpc = refusingRpc();

  const reference = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy: findPolicyPreset('standard')!.policy,
    chainId: 688689n,
    rpc,
    sponsorRole: 'challenge',
  });

  const dashboard = await evaluateEnvelopeLive({
    envelope: TEST_ENVELOPE,
    chainProfile: findChainProfile('atlantic')!,
    policyPreset: findPolicyPreset('standard')!,
    rpc,
    sponsorRole: 'challenge',
  });

  if (reference.evidence === null) {
    assert.equal(dashboard.sender, null, 'no evidence must surface as no sender');
    assert.equal(dashboard.transactionHash, null);
  } else {
    assert.equal(dashboard.sender, reference.evidence.sender);
    assert.equal(dashboard.payer, reference.evidence.payer);
    assert.equal(dashboard.transactionHash, reference.evidence.transactionHash);
    assert.equal(dashboard.chainId, reference.evidence.chainId);
  }
});

test('R18 P-6 the live path is contractually non-throwing on hostile input', async () => {
  const hostile = ['', '0x', 'not hex at all', '0x02', '0x' + 'ff'.repeat(500)];

  for (const envelope of hostile) {
    const result = await evaluateEnvelopeLive({
      envelope,
      chainProfile: findChainProfile('atlantic')!,
      policyPreset: findPolicyPreset('standard')!,
      rpc: refusingRpc(),
      sponsorRole: 'challenge',
    });

    assert.equal(typeof result.outcome, 'string');
    assert.equal(result.approved, false);
    assert.equal(result.submitted, false);
  }
});

/* ── Helpers ───────────────────────────────────────────────────────────── */

/**
 * Write a policy set to a temp file so the CLI can read it.
 *
 * The CLI deliberately takes a policy FILE rather than a preset id: the command
 * line has no server-owned preset table, and inventing one would be a second
 * source of policy truth.
 */
function writePolicyFile(policy: PolicySet): string {
  const dir = mkdtempSync(join(tmpdir(), 'raksa-r18-parity-'));
  const path = join(dir, 'policy.json');
  writeFileSync(
    path,
    JSON.stringify(policy, (_key, value) => (typeof value === 'bigint' ? Number(value) : value), 2),
    'utf8',
  );
  return path;
}

/* ════════════════════════════════════════════════════════════════════════
 * 8. THE FULL CHAIN: sign -> preflight -> verdict
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 P-8 an ephemeral signer reaches a real verdict through the one engine', async () => {
  /*
   * End-to-end composition of the two halves R18.0 implemented, driven through
   * the CLI, with a transport that refuses every read.
   *
   * This is the regression guard for the whole flow: sign with a real (but
   * ephemeral) key, then preflight the resulting bytes. The point is that the
   * envelope produced by the signer is ACCEPTED by the pipeline's decoder and
   * signature recovery — i.e. the two halves actually fit together — and that
   * the final answer is INCONCLUSIVE rather than a fabricated approval.
   */
  const { generatePrivateKey } = await import('viem/accounts');

  const key = generatePrivateKey();
  /*
   * A policy WITHOUT a sender allowlist: the ephemeral sender is not a known
   * address, so an allowlist would reject it locally and the pipeline would
   * never reach the chain-dependent checks this test is about.
   */
  const policyPath = writePolicyFile(
    new PolicyBuilder('parity-e2e', 'Parity e2e policy')
      .addGasLimitCeiling(10_000_000n)
      .setEvaluationMode('ALL')
      .build(),
  );

  /* 1. Sign, capturing the serialized envelope from stdout. */
  const signedOut = await capture(() =>
    runPreflightCli(
      [
        'sign',
        '--role', 'A',
        '--to', '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
        '--data', '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--nonce', '1',
        '--payer', '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
        '--json',
      ],
      { signerEnv: { CHALLENGE_WALLET_A_PRIVATE_KEY: key } },
    ),
  );

  const signed = JSON.parse(signedOut.stdout) as { serialized: string; broadcast: boolean };
  assert.ok(signed.serialized.startsWith('0x53'), 'a real 0x53 envelope');
  assert.equal(signed.broadcast, false, 'signing must not broadcast');

  /* 2. Preflight those exact bytes. */
  const { result: code, stdout } = await capture(() =>
    runPreflightCli(
      ['preflight', '--envelope', signed.serialized, '--policy', policyPath, '--json'],
      { rpcFactory: () => refusingRpc() },
    ),
  );

  const result = JSON.parse(stdout) as {
    outcome: string;
    checks: { name: string; status: string }[];
  };

  /*
   * The signer's output must survive the pipeline's decode and signature
   * recovery. If the two halves disagreed about the encoding, these would fail.
   */
  const byName = new Map(result.checks.map((c) => [c.name, c.status]));
  assert.equal(byName.get('ENVELOPE_DECODE'), 'PASS', 'the signer produced decodable bytes');
  assert.equal(byName.get('SENDER_SIGNATURE'), 'PASS', 'the signature recovers correctly');
  assert.equal(byName.get('POLICY'), 'PASS', 'the signed bytes satisfy the policy');

  /* And with no transport, it must still refuse to approve. */
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(code, 2, 'INCONCLUSIVE exits 2');
});
