/**
 * RAKSA — custom policy example (offline)
 * ─────────────────────────────────────────────────────────────────────────────
 * What this shows
 *   1. Building policies declaratively with `PolicyBuilder`.
 *   2. A mandatory policy violation is a definitive REJECTED decision.
 *   3. Policy is evaluated BEFORE any chain read, so a local rejection costs
 *      zero RPC calls.
 *
 * The transport below counts calls and fails if touched. Both policies must
 * reject without ever reaching it.
 *
 * Run:
 *   npm run build
 *   node examples/custom-policy/index.mjs
 *
 * The fixture is a signed 0x53 envelope produced offline from PUBLIC test-only
 * keys. It controls no value.
 */

import { PolicyBuilder } from 'raksa';
import { runUnifiedPreflight } from 'raksa/preflight';

const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

const ACTUAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
const ACTUAL_TARGET = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983';

let rpcCalls = 0;

/* Must never be reached by either rejection below. */
const COUNTING_TRANSPORT = {
  async ethCall() {
    rpcCalls += 1;
    throw new Error('Policy should have rejected before any chain read.');
  },
  async getCode() {
    rpcCalls += 1;
    throw new Error('Policy should have rejected before any chain read.');
  },
  async getBlockByNumber() {
    rpcCalls += 1;
    throw new Error('Policy should have rejected before any chain read.');
  },
  async getBlockNumber() {
    rpcCalls += 1;
    throw new Error('Policy should have rejected before any chain read.');
  },
};

async function decide(label, policy) {
  const result = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy,
    chainId: 688689n,
    sponsorRole: 'challenge',
    rpc: COUNTING_TRANSPORT,
  });

  console.log(`\n${label}`);
  console.log('  outcome   :', result.outcome);
  console.log('  reasonCode:', result.reasonCode);

  const policyCheck = result.checks.find((check) => check.name === 'POLICY');
  if (policyCheck !== undefined) {
    console.log('  POLICY    :', policyCheck.status, '|', policyCheck.code ?? '');
    console.log('  detail    :', policyCheck.detail);
  }
  return result;
}

/* Policy A: the target allowlist deliberately excludes the real target. */
const wrongTargetPolicy = new PolicyBuilder('wrong-target', 'Wrong target allowlist')
  .addSenderAllowlist([ACTUAL_SENDER])
  .addTargetAllowlist(['0x000000000000000000000000000000000000dead'])
  .setEvaluationMode('ALL')
  .build();

/* Policy B: the sender allowlist deliberately excludes the real sender. */
const wrongSenderPolicy = new PolicyBuilder('wrong-sender', 'Wrong sender allowlist')
  .addSenderAllowlist(['0x000000000000000000000000000000000000beef'])
  .addTargetAllowlist([ACTUAL_TARGET])
  .setEvaluationMode('ALL')
  .build();

const a = await decide('Policy A — target not allowlisted', wrongTargetPolicy);
const b = await decide('Policy B — sender not allowlisted', wrongSenderPolicy);

console.log('\nChain reads performed:', rpcCalls);

/*
 * Self-checks. A policy rejection must be REJECTED and must stop before RPC.
 * If either were APPROVED, or if a read occurred, this example fails loudly.
 */
const failed =
  a.outcome !== 'REJECTED' ||
  b.outcome !== 'REJECTED' ||
  rpcCalls !== 0;

if (failed) {
  console.error('FAIL: expected two local REJECTED decisions with zero chain reads.');
  process.exitCode = 1;
} else {
  console.log('Correct: both violations are definitive and decided locally.');
}
