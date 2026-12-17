/**
 * RAKSA — basic preflight example (offline)
 * ─────────────────────────────────────────────────────────────────────────────
 * What this shows
 *   1. Sender identity is recovered from the signed bytes, with no network.
 *   2. The authoritative pipeline REFUSES TO APPROVE when it has no chain
 *      transport. It returns INCONCLUSIVE, not a guess.
 *
 * Why the pipeline is deliberately not given a transport
 *   This build ships none, and the examples must not invent one or claim a live
 *   result. Supplying a real read-only transport is a separate, explicitly
 *   authorized integration step. Until then, the honest answer is
 *   "I cannot decide".
 *
 * Run:
 *   npm run build
 *   node examples/basic-preflight/index.mjs
 *
 * The fixture is a signed 0x53 envelope produced offline from PUBLIC test-only
 * keys. It controls no value. No key material is used at runtime.
 */

import { PolicyBuilder } from 'raksa';
import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';
import { runUnifiedPreflight } from 'raksa/preflight';

/* A fixed, public test fixture. Not a secret, not live state. */
const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

/* No transport: every read is unavailable. That is the point of this example. */
const NO_TRANSPORT = {
  async ethCall() {
    throw new Error('No chain transport configured.');
  },
  async getCode() {
    throw new Error('No chain transport configured.');
  },
  async getBlockByNumber() {
    throw new Error('No chain transport configured.');
  },
  async getBlockNumber() {
    throw new Error('No chain transport configured.');
  },
  async estimateGas() {
    throw new Error('No chain transport configured.');
  },
};

const policy = new PolicyBuilder('basic', 'Basic allowlist')
  .addSenderAllowlist(['0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'])
  .addTargetAllowlist(['0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983'])
  .setEvaluationMode('ALL')
  .build();

console.log('1. Verifying the envelope offline...');
const verification = await verifySenderFromEnvelope(TEST_ENVELOPE);

if (verification.status !== 'VERIFIED') {
  console.error('   refused:', verification.status, verification.code, verification.reason);
  process.exitCode = 1;
} else {
  console.log('   sender:', verification.sender);
  console.log('   hash  :', verification.transactionHash);
  console.log('   target:', verification.transaction.to);

  console.log('\n2. Running the authoritative preflight without a transport...');
  const result = await runUnifiedPreflight({
    envelope: TEST_ENVELOPE,
    policy,
    chainId: 688689n,
    sponsorRole: 'challenge',
    rpc: NO_TRANSPORT,
  });

  console.log('   outcome   :', result.outcome);
  console.log('   reasonCode:', result.reasonCode);
  for (const check of result.checks) {
    console.log(`   - ${check.name.padEnd(20)} ${check.status}`);
  }

  /*
   * This is a self-check, not a demo of success. If a transport-less pipeline
   * ever returned APPROVED, that would be a fail-open and this example must fail.
   */
  if (result.outcome === 'APPROVED') {
    console.error('\nFAIL: the pipeline approved without any chain observation.');
    process.exitCode = 1;
  } else {
    console.log(
      '\nCorrect: with no chain transport the pipeline cannot decide, so it is INCONCLUSIVE.',
    );
  }
}
