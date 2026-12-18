/**
 * RAKSA — R18.2 Web Application: the LIVE preflight endpoint
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS SUITE PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * R18.2 added a second evaluation endpoint to the dashboard:
 * `POST /api/preflight/live`. It runs the SAME authoritative engine the CLI uses,
 * with chain state read through a read-only transport. That addition creates four
 * new ways to be dishonest, and this suite closes each one:
 *
 *   A. DISABLED MEANS ABSENT. When the operator has not opted in, the route must
 *      answer exactly like any unknown path, and no transport may be constructed.
 *      A feature that is "off" but still builds a transport is off in name only.
 *
 *   B. THE OFFLINE CONTRACT IS UNCHANGED. `/api/preflight` must still perform zero
 *      network I/O and must still refuse `sponsorRole` as an unknown member. The
 *      new endpoint must not widen the old one.
 *
 *   C. THE LIVE PATH CANNOT WRITE. Every RPC method this route issues must be on
 *      the read-only allowlist. This is asserted against the methods a fake
 *      transport actually RECEIVED, not against a comment.
 *
 *   D. NO CHAIN STATE MEANS NO APPROVAL. A transport that refuses every read must
 *      produce INCONCLUSIVE over HTTP, never APPROVED.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * OFFLINE
 * ────────────────────────────────────────────────────────────────────────────
 * Nothing here touches the network. The live route is driven with an injected
 * `liveRpcFactory`, and the transport it returns is a local fake. The real
 * Atlantic endpoint is never contacted by this file.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { createRaksaServer, type RaksaServerOptions } from './server.js';
import {
  READ_ONLY_METHODS,
  ReadOnlyRpcError,
  type EthCallRpc,
} from '../application/read-only-rpc.js';
import { CHALLENGE_SPONSOR_READ_ABI } from '../application/sponsor-intelligence.js';
import { encodeFunctionData } from 'viem';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * A real, canonical 0x53 envelope bound to chain 688689: EOA-shaped payer,
 * ReferenceApp `run(1)`, 234 bytes. Public test vector — no key material.
 *
 * The same bytes the unified-pipeline suite and the CLI parity suite use, so a
 * divergence between those surfaces and this one would show up as a different
 * verdict rather than as a passing test.
 */
const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;
const RUN_1_DATA = `0xa444f5e9${'00'.repeat(31)}01` as const;

const BLOCK_NUMBER = 34_278_028n;
const BLOCK_HASH = `0x${'ab'.repeat(32)}`;

/* Sponsor values mirroring a healthy ChallengeSponsor. They are FIXTURES, not
 * chain state, and this file never claims otherwise. */
const RESERVE_WEI = 1_500_000_000_000_000n;
const QUOTA_WEI = 20_000_000_000_000_000n;
const MAX_GAS_PRICE_WEI = 20_000_000_000n;
const LOCKED_WEI = 409_998_698_453_000_000_000n;

/* ════════════════════════════════════════════════════════════════════════
 * ABI word helpers and selectors — derived, never hand-copied
 * ════════════════════════════════════════════════════════════════════════ */

function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

function addressWord(address: string): string {
  return `${'0'.repeat(24)}${address.slice(2)}`;
}

function boolWord(value: boolean): string {
  return word(value ? 1n : 0n);
}

function selectorOf(
  functionName:
    | 'paused'
    | 'allowedTarget'
    | 'allowedSelector'
    | 'maxGasLimitPerTx'
    | 'vaultStatus'
    | 'checkPayment',
): string {
  if (functionName === 'checkPayment') {
    /*
     * `checkPayment` takes a tuple, so viem requires a placeholder value to
     * compute the selector. Only the 4-byte selector is kept; the encoded
     * argument bytes are discarded, so no value here can influence a test.
     */
    return encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName,
      args: [
        {
          chainId: 0n,
          sender: '0x0000000000000000000000000000000000000000',
          nonce: 0n,
          gasLimit: 0n,
          maxFeePerGas: 0n,
          effectivePriorityFeePerGas: 0n,
          calls: [],
          payerData: '0x',
        },
      ],
    }).slice(0, 10);
  }
  return encodeFunctionData({ abi: CHALLENGE_SPONSOR_READ_ABI, functionName }).slice(0, 10);
}

function selectorForAccount(
  functionName: 'granted' | 'remainingBudgetWei',
  account: `0x${string}`,
): string {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName,
    args: [account],
  }).slice(0, 10);
}

const SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;

const SEL = {
  paused: selectorOf('paused'),
  allowedTarget: selectorOf('allowedTarget'),
  allowedSelector: selectorOf('allowedSelector'),
  maxGasLimitPerTx: selectorOf('maxGasLimitPerTx'),
  vaultStatus: selectorOf('vaultStatus'),
  checkPayment: selectorOf('checkPayment'),
  granted: selectorForAccount('granted', SENDER),
  remainingBudget: selectorForAccount('remainingBudgetWei', SENDER),
} as const;

/* ════════════════════════════════════════════════════════════════════════
 * Fake transports
 * ════════════════════════════════════════════════════════════════════════ */

interface RecordedRead {
  readonly method: string;
  readonly blockTag: string | null;
}

/**
 * A recording transport that answers like a healthy ChallengeSponsor.
 *
 * Every method name is recorded so the read-only claim can be checked against
 * what the route ACTUALLY sent rather than against a comment.
 */
function healthyRpc(): { rpc: EthCallRpc; methods: RecordedRead[] } {
  const methods: RecordedRead[] = [];

  const responses: Record<string, string> = {
    [SEL.paused]: `0x${boolWord(false)}`,
    [SEL.allowedTarget]: `0x${addressWord(REFERENCE_APP)}`,
    [SEL.allowedSelector]: `0x${RUN_1_DATA.slice(2, 10)}${'0'.repeat(56)}`,
    [SEL.maxGasLimitPerTx]: `0x${word(300_000n)}`,
    [SEL.vaultStatus]: `0x${word(LOCKED_WEI)}${word(MAX_GAS_PRICE_WEI)}${word(0n)}${word(0n)}`,
    [SEL.granted]: `0x${boolWord(true)}`,
    [SEL.remainingBudget]: `0x${word(QUOTA_WEI)}`,
    /* `checkPayment` → (decision = 0 = Approved, reserve, available). */
    [SEL.checkPayment]: `0x${word(0n)}${word(RESERVE_WEI)}${word(QUOTA_WEI)}`,
    /* The simulated target call: ReferenceApp.run(1) returning uint256 1. */
    [RUN_1_DATA.slice(0, 10)]: `0x${word(1n)}`,
  };

  const rpc: EthCallRpc = {
    async ethCall(
      call: { readonly from?: string; readonly to: string; readonly data: string },
      blockTag: string,
    ): Promise<string> {
      methods.push({ method: 'eth_call', blockTag });
      const selector = call.data.slice(0, 10);
      const response = responses[selector];
      if (response === undefined) {
        throw new ReadOnlyRpcError('RPC_ERROR', `no fixture for selector ${selector}`);
      }
      return response;
    },

    async getCode(): Promise<string> {
      methods.push({ method: 'eth_getCode', blockTag: null });
      return '0x6080';
    },

    async getBlockNumber(): Promise<string> {
      methods.push({ method: 'eth_blockNumber', blockTag: null });
      return `0x${BLOCK_NUMBER.toString(16)}`;
    },

    async getBlockByNumber(
      tag: string,
    ): Promise<{ number: string; hash: string; timestamp: string }> {
      methods.push({ method: 'eth_getBlockByNumber', blockTag: tag });
      return { number: tag, hash: BLOCK_HASH, timestamp: '0x674a1e00' };
    },

    async estimateGas(_call: unknown, blockTag: string): Promise<string> {
      methods.push({ method: 'eth_estimateGas', blockTag });
      /* 120,000 gas, comfortably under the envelope's 150,000 limit. */
      return '0x1d4c0';
    },
  };

  return { rpc, methods };
}

/** A transport that refuses every read, exactly like an unreachable node. */
function refusingRpc(): { rpc: EthCallRpc; methods: RecordedRead[] } {
  const methods: RecordedRead[] = [];
  const refuse = (method: string): never => {
    methods.push({ method, blockTag: null });
    throw new ReadOnlyRpcError('TRANSPORT', 'the node could not be reached');
  };

  const rpc: EthCallRpc = {
    ethCall: async () => refuse('eth_call'),
    getCode: async () => refuse('eth_getCode'),
    getBlockNumber: async () => refuse('eth_blockNumber'),
    getBlockByNumber: async () => refuse('eth_getBlockByNumber'),
    estimateGas: async () => refuse('eth_estimateGas'),
  };

  return { rpc, methods };
}

/* ════════════════════════════════════════════════════════════════════════
 * Server helper
 * ════════════════════════════════════════════════════════════════════════ */

interface RunningServer {
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
}

async function listen(options: RaksaServerOptions): Promise<RunningServer> {
  const server: Server = createRaksaServer(options);
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function post(
  baseUrl: string,
  path: string,
  payload: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

async function get(baseUrl: string, path: string): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`);
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const LIVE_BODY = {
  envelope: TEST_ENVELOPE,
  policyPresetId: 'standard',
  chainProfileId: 'atlantic',
  sponsorRole: 'challenge',
} as const;

/* ════════════════════════════════════════════════════════════════════════
 * A. Disabled means absent
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 L-1 a disabled live route answers 404 and builds no transport', async () => {
  let factoryCalls = 0;
  const running = await listen({
    livePreflight: false,
    liveRpcFactory: () => {
      factoryCalls += 1;
      return healthyRpc().rpc;
    },
  });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 404);
    assert.equal(body.error, 'NOT_FOUND');
    /*
     * The load-bearing assertion: the factory must never run. A disabled route
     * that still constructs a transport has already done part of the work it was
     * supposed to have skipped.
     */
    assert.equal(factoryCalls, 0, 'a disabled live route must not construct a transport');
  } finally {
    await running.close();
  }
});

test('R18.2 L-2 a disabled live route is indistinguishable from an unknown path', async () => {
  const running = await listen({ livePreflight: false });
  try {
    const disabled = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    const unknown = await post(running.baseUrl, '/api/not-a-route', LIVE_BODY);

    assert.equal(disabled.status, unknown.status);
    assert.deepEqual(disabled.body, unknown.body);
  } finally {
    await running.close();
  }
});

test('R18.2 L-3 a disabled live route refuses GET the same way, not with 405', async () => {
  /*
   * A 405 would confirm the route exists but wants POST. When the feature is off,
   * a probe must not learn that. The generic 404 is the honest answer.
   */
  const running = await listen({ livePreflight: false });
  try {
    const { status, body } = await get(running.baseUrl, '/api/preflight/live');
    assert.equal(status, 404);
    assert.equal(body.error, 'NOT_FOUND');
  } finally {
    await running.close();
  }
});

test('R18.2 L-4 /api/config advertises live availability as a build capability', async () => {
  const disabled = await listen({ livePreflight: false });
  const enabled = await listen({ livePreflight: true, liveRpcFactory: () => healthyRpc().rpc });

  try {
    const off = await get(disabled.baseUrl, '/api/config');
    assert.equal(off.status, 200);
    assert.equal(off.body.livePreflight.enabled, false);
    assert.equal(off.body.livePreflight.endpoint, null);
    /* The chain it WOULD use is a compile-time constant, not an observation. */
    assert.equal(off.body.livePreflight.chainId, '688689');
    assert.equal(off.body.livePreflight.readOnly, true);

    const on = await get(enabled.baseUrl, '/api/config');
    assert.equal(on.status, 200);
    assert.equal(on.body.livePreflight.enabled, true);
    assert.equal(on.body.livePreflight.endpoint, '/api/preflight/live');
    /*
     * Only the ChallengeSponsor read path is implemented, so only that role may
     * be advertised as supported. The other identifiers remain selectable so the
     * engine can report INCONCLUSIVE for them honestly.
     */
    assert.deepEqual(on.body.livePreflight.supportedSponsorRoles, ['challenge']);
    assert.deepEqual(on.body.livePreflight.selectableSponsorRoles, [
      'faucet',
      'challenge',
      'targeted',
    ]);
  } finally {
    await disabled.close();
    await enabled.close();
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * B. Enabled: the authoritative engine actually runs
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 L-5 an enabled live route returns the engine verdict over HTTP', async () => {
  const { rpc } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 200, `expected 200, got ${status}: ${JSON.stringify(body)}`);
    assert.equal(body.ok, true);

    const result = body.result;
    /*
     * The engine's OWN vocabulary is the proof that the unified pipeline ran:
     * `outcome` + `reasonCode` + `checks`. The offline endpoint emits
     * `displayState` and `policy`, and cannot emit this shape.
     */
    assert.equal(result.outcome, 'APPROVED');
    assert.equal(result.reasonCode, 'ALL_CHECKS_PASSED');
    assert.equal(result.approved, true);
    assert.equal(result.submitted, false, 'a preflight never submits');

    /* Twelve checks, compared by NAME so a silently removed stage cannot pass. */
    assert.deepEqual(
      result.checks.map((c: { name: string }) => c.name),
      [
        'ENVELOPE_DECODE',
        'SENDER_SIGNATURE',
        'PAYER_AUTHORIZATION',
        'POLICY',
        'CHAIN_IDENTITY',
        'SPONSOR_ROLE',
        'SNAPSHOT',
        'SPONSOR_STATE',
        'SENDER_ACTIVATION',
        'GAS',
        'TARGET_SIMULATION',
        'SPONSOR_PREVIEW',
      ],
    );

    /* The decision is bound to ONE block, and the evidence says which. */
    assert.equal(result.snapshotAtomic, true);
    assert.equal(result.blockNumber, BLOCK_NUMBER.toString());

    /* Evidence recovered from the bytes, never supplied by the caller. */
    assert.equal(result.sender, SENDER);
    assert.equal(result.chainId, '688689');

    /* The role the caller selected is echoed; the ADDRESS came from the table. */
    assert.equal(result.sponsorRole, 'challenge');
    assert.equal(result.chainProfile.id, 'atlantic');
    assert.equal(result.policyPreset.id, 'standard');
  } finally {
    await running.close();
  }
});

test('R18.2 L-16 a live result carries the values it actually read, not just prose', async () => {
  /*
   * THE DEFECT THIS CLOSES.
   *
   * `runUnifiedPreflight` returns typed `sponsorObservations`, but the live
   * evaluation used to drop them and keep only the `detail` strings. The result
   * was a dashboard that could say "the sponsor is not paused" with no structured
   * value behind it, while the only structured on-chain data anywhere in the UI
   * was a historical capture from an earlier phase. A reader could not tell what
   * the current verdict was based on.
   *
   * `observations` now carries every value the pipeline read, with the pipeline's
   * own state vocabulary, its block tag, and exact decimal strings for bigints.
   */
  const { rpc } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 200, JSON.stringify(body));

    const obs = body.result.observations;
    assert.ok(obs !== null, 'a run that read sponsor state must report what it read');

    /* Bound to the same pinned snapshot as the verdict. */
    assert.equal(obs.blockNumber, BLOCK_NUMBER.toString());
    assert.equal(obs.blockHash, BLOCK_HASH);
    assert.equal(obs.atomic, true);

    /*
     * Seven named reads, in pipeline order. Asserting the COUNT and the states
     * means a silently dropped read cannot pass: the panel would otherwise show
     * fewer rows and still look complete.
     */
    assert.equal(obs.sponsor.length, 7, 'every sponsor read must be reported');
    for (const entry of obs.sponsor) {
      assert.equal(entry.verified, true, `read ${entry.state} should be verified in this fixture`);
      assert.equal(
        entry.blockTag,
        `0x${BLOCK_NUMBER.toString(16)}`,
        'each observation must name the pinned block',
      );
    }

    /*
     * The values are the FIXTURE values, exactly. `paused` is `false` — a valid
     * bool, not a falsy accident — and the vault is a structured read whose
     * bigints must arrive as exact decimal strings, not as rounded numbers.
     */
    const byIndex = (i: number) => obs.sponsor[i];
    assert.equal(byIndex(0).value, false, 'paused must be the boolean false, not "false"');
    assert.equal(byIndex(3).value, '300000', 'maxGasLimitPerTx as an exact string');

    const vault = byIndex(4).value;
    assert.equal(typeof vault, 'object', 'a structured read must not collapse to null');
    assert.equal(vault.lockedWei, LOCKED_WEI.toString());
    assert.equal(vault.maxGasPriceWei, MAX_GAS_PRICE_WEI.toString());

    /* And the derived assessments are present, not implied by a sentence. */
    assert.equal(obs.gas.verdict, 'SUFFICIENT');
    assert.equal(obs.gas.estimatedGas, '120000', 'the node estimate, exactly');
    assert.equal(obs.simulation.verdict, 'SUCCEEDED');
    assert.equal(obs.activation.status, 'UNKNOWN');
    assert.equal(obs.activation.authoritative, false, 'activation is not authoritative');
    assert.equal(obs.watermark.observedLockedWei, LOCKED_WEI.toString());
    assert.equal(obs.watermark.thresholdWei, null, 'no threshold is defined, so none is invented');
  } finally {
    await running.close();
  }
});

test('R18.2 L-17 observations are null, not empty, when no chain state was read', async () => {
  /*
   * An empty observation block would imply "read and found nothing". When the
   * pipeline stops before sponsor state — here, because the role has no read path
   * — no chain values exist, so the field is `null`. The distinction matters: a
   * consumer must be able to tell "nothing was read" from "reads returned zero".
   */
  const { rpc, methods } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', {
      ...LIVE_BODY,
      sponsorRole: 'faucet',
    });
    assert.equal(status, 200);
    assert.equal(body.result.reasonCode, 'SPONSOR_ROLE_UNSUPPORTED');
    assert.equal(body.result.observations, null, 'no read happened, so no observations exist');
    assert.equal(methods.length, 0, 'and indeed no RPC was issued');
  } finally {
    await running.close();
  }
});

test('R18.2 L-6 every RPC method the live route issues is on the read-only allowlist', async () => {
  const { rpc, methods } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 200, JSON.stringify(body));

    /* The route genuinely read the chain — otherwise this test proves nothing. */
    assert.ok(methods.length > 0, 'the live route must actually perform reads');

    for (const read of methods) {
      assert.ok(
        READ_ONLY_METHODS.has(read.method),
        `${read.method} is not on the read-only allowlist`,
      );
    }

    /* And the one method that would make this a submission surface is absent. */
    assert.equal(
      methods.some((m) => m.method === 'eth_sendRawTransaction'),
      false,
      'the live route must never send a raw transaction',
    );

    /* Structural, not incidental: the allowlist itself has no write method. */
    for (const forbidden of [
      'eth_sendRawTransaction',
      'eth_sendTransaction',
      'personal_sign',
      'eth_sign',
      'eth_signTransaction',
    ]) {
      assert.equal(READ_ONLY_METHODS.has(forbidden), false, `${forbidden} must not be allowlisted`);
    }

    /* Every read was pinned to the snapshot block or to the block lookup itself. */
    for (const read of methods) {
      if (read.blockTag === null) continue;
      assert.equal(read.blockTag, `0x${BLOCK_NUMBER.toString(16)}`);
    }
  } finally {
    await running.close();
  }
});

test('R18.2 L-7 a transport that refuses every read is INCONCLUSIVE, never APPROVED', async () => {
  /*
   * The load-bearing safety property at the HTTP layer. If this route could
   * approve without observing the chain it would be inventing state.
   */
  const { rpc } = refusingRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.result.approved, false, 'no chain state means no approval');
    assert.equal(body.result.outcome, 'INCONCLUSIVE');
    assert.notEqual(body.result.reasonCode, 'ALL_CHECKS_PASSED');
  } finally {
    await running.close();
  }
});

test('R18.2 L-8 a non-challenge role is reported unsupported, not approximated', async () => {
  const { rpc, methods } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    for (const role of ['faucet', 'targeted']) {
      const { status, body } = await post(running.baseUrl, '/api/preflight/live', {
        ...LIVE_BODY,
        sponsorRole: role,
      });
      assert.equal(status, 200, JSON.stringify(body));
      assert.equal(body.result.outcome, 'INCONCLUSIVE');
      assert.equal(body.result.reasonCode, 'SPONSOR_ROLE_UNSUPPORTED');
      assert.equal(body.result.approved, false);
      assert.equal(body.result.sponsorRole, role);
    }

    /*
     * Neither role has an implemented read path, so the pipeline stops before
     * pinning a block. Zero reads is the honest consequence.
     */
    assert.equal(methods.length, 0, 'an unsupported role must not read the chain');
  } finally {
    await running.close();
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * C. The boundary: one shared validator, two closed shapes
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 L-9 the live endpoint refuses a forged trust member like the offline one', async () => {
  let factoryCalls = 0;
  const running = await listen({
    livePreflight: true,
    liveRpcFactory: () => {
      factoryCalls += 1;
      return healthyRpc().rpc;
    },
  });

  try {
    for (const member of ['verifiedSender', 'sender', 'transactionHash', 'verdict', 'approved']) {
      const { status, body } = await post(running.baseUrl, '/api/preflight/live', {
        ...LIVE_BODY,
        [member]: '0x000000000000000000000000000000000000dEaD',
      });
      assert.equal(status, 400, `member '${member}' must be refused`);
      assert.equal(body.error, 'REFUSED_MEMBER');
      assert.match(body.message, new RegExp(member));
    }
    /* Refused at the boundary, so no transport was ever built. */
    assert.equal(factoryCalls, 0, 'a refused request must not construct a transport');
  } finally {
    await running.close();
  }
});

test('R18.2 L-10 the live endpoint requires a known sponsor role identifier', async () => {
  const running = await listen({ livePreflight: true, liveRpcFactory: () => healthyRpc().rpc });

  try {
    const missing = await post(running.baseUrl, '/api/preflight/live', {
      envelope: TEST_ENVELOPE,
      policyPresetId: 'standard',
      chainProfileId: 'atlantic',
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, 'SPONSOR_ROLE_MISSING');

    const unknown = await post(running.baseUrl, '/api/preflight/live', {
      ...LIVE_BODY,
      sponsorRole: 'challengeSponsor',
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, 'SPONSOR_ROLE_UNKNOWN');

    const notString = await post(running.baseUrl, '/api/preflight/live', {
      ...LIVE_BODY,
      sponsorRole: 7,
    });
    assert.equal(notString.status, 400);
    assert.equal(notString.body.error, 'SPONSOR_ROLE_NOT_STRING');

    /*
     * A caller cannot substitute an ADDRESS for a role. The role table is
     * server-owned, so the address can never come from the request.
     */
    const address = await post(running.baseUrl, '/api/preflight/live', {
      ...LIVE_BODY,
      sponsorRole: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    });
    assert.equal(address.status, 400);
    assert.equal(address.body.error, 'SPONSOR_ROLE_UNKNOWN');
  } finally {
    await running.close();
  }
});

test('R18.2 L-11 the offline endpoint still refuses sponsorRole and still makes no RPC call', async () => {
  let factoryCalls = 0;
  const running = await listen({
    livePreflight: true,
    liveRpcFactory: () => {
      factoryCalls += 1;
      return healthyRpc().rpc;
    },
  });

  try {
    /*
     * `sponsorRole` is an unknown member on the OFFLINE endpoint. The two
     * endpoints have two closed shapes; adding a live one must not widen this.
     */
    const refused = await post(running.baseUrl, '/api/preflight', {
      envelope: TEST_ENVELOPE,
      policyPresetId: 'standard',
      chainProfileId: 'atlantic',
      sponsorRole: 'challenge',
    });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, 'UNKNOWN_MEMBER');

    /*
     * And a well-formed offline request still reaches the policy-only path: it
     * returns the offline vocabulary, with no transport involved.
     */
    const accepted = await post(running.baseUrl, '/api/preflight', {
      envelope: TEST_ENVELOPE,
      policyPresetId: 'standard',
      chainProfileId: 'atlantic',
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.ok, true);
    assert.equal(typeof accepted.body.result.displayState, 'string');
    assert.equal(accepted.body.result.submitted, false);
    assert.equal(
      factoryCalls,
      0,
      'the offline endpoint must not construct a live transport even when live mode is enabled',
    );
  } finally {
    await running.close();
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * D. Evidence stays honest
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 L-12 a live evaluation does not leak into the evidence payload', async () => {
  /*
   * `/api/evidence` is a static payload: historical captures plus compile-time
   * constants. A live result belongs to the caller who asked for it. If running
   * one changed this payload, the historical/live distinction would collapse.
   */
  const { rpc } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const before = await get(running.baseUrl, '/api/evidence');
    assert.equal(before.status, 200);

    const live = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(live.status, 200);

    const after = await get(running.baseUrl, '/api/evidence');
    assert.equal(after.status, 200);

    assert.deepEqual(after.body, before.body, 'the evidence payload must not change');
    assert.equal(after.body.rpcObservation.liveChecksPerformedByThisBuild, 0);
    assert.equal(after.body.rpcObservation.state, 'NOT_OBSERVED_BY_THIS_BUILD');
    assert.deepEqual(after.body.onChainExecutions, []);

    /* And the live result is not stored as an execution record. */
    const raw = JSON.stringify(after.body);
    assert.ok(!raw.includes(BLOCK_HASH), 'no live block hash may appear in the evidence payload');
  } finally {
    await running.close();
  }
});

test('R18.2 L-15 the evidence text does not deny a transport that is enabled', async () => {
  /*
   * `/api/evidence` used to state, unconditionally, that the application "injects
   * no transport". That was true in R13.0 and became false in R18.2 when the live
   * path was added. The payload is user-visible prose, so an inaccurate sentence
   * there is a false statement about the running build — not a stale comment.
   *
   * The distinction that must survive is: the live path READS, and no preflight
   * path can broadcast. Both wordings assert the second; only the enabled wording
   * may acknowledge the first.
   */
  const disabled = await listen({ livePreflight: false });
  const enabled = await listen({ livePreflight: true, liveRpcFactory: () => healthyRpc().rpc });

  try {
    const off = await get(disabled.baseUrl, '/api/evidence');
    const on = await get(enabled.baseUrl, '/api/evidence');

    /* Neither wording may claim a transport exists when it does not. */
    assert.ok(
      !off.body.onChainExplanation.includes('injects no transport') ||
        off.body.onChainExplanation.includes('has no live transport enabled'),
      'a disabled server may state that no transport is enabled',
    );

    /* The enabled wording must not deny the live path that is actually running. */
    assert.ok(
      !on.body.onChainExplanation.includes('injects no transport'),
      `an enabled server must not claim it has no transport: ${on.body.onChainExplanation}`,
    );
    assert.match(on.body.onChainExplanation, /reads chain state only/i);
    assert.match(on.body.onChainExplanation, /no transaction has been submitted/i);

    /* And the invariant holds either way: nothing was executed. */
    assert.deepEqual(on.body.onChainExecutions, []);
    assert.deepEqual(off.body.onChainExecutions, []);
  } finally {
    await disabled.close();
    await enabled.close();
  }
});

test('R18.2 L-13 the live response never echoes the envelope', async () => {
  const { rpc } = healthyRpc();
  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });

  try {
    const response = await fetch(`${running.baseUrl}/api/preflight/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(LIVE_BODY),
    });
    assert.equal(response.status, 200);
    const raw = await response.text();

    /*
     * The envelope is a signed transaction. The engine reports a HASH of it, not
     * the bytes, and this route must not add the bytes back.
     */
    assert.ok(!raw.includes(TEST_ENVELOPE), 'the response must not echo the submitted envelope');
    assert.ok(raw.includes('transactionHash'), 'the hash of the evaluated bytes is expected');
  } finally {
    await running.close();
  }
});

test('R18.2 L-14 a broken transport factory fails closed with no verdict', async () => {
  const running = await listen({
    livePreflight: true,
    liveRpcFactory: () => {
      throw new Error('transport construction failed');
    },
  });

  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/live', LIVE_BODY);
    assert.equal(status, 500);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'INTERNAL_ERROR');
    /* No result object at all: a failure to read is not a verdict. */
    assert.equal(body.result, undefined);
    /* And the internal message is never exposed. */
    assert.ok(!JSON.stringify(body).includes('transport construction failed'));
  } finally {
    await running.close();
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * Production evolution: draft endpoint (live) + Receipt Inspector
 * ════════════════════════════════════════════════════════════════════════ */

const DRAFT_FROM = '0x1111111111111111111111111111111111111111';
const DRAFT_TO = '0x2222222222222222222222222222222222222222';
const RECEIPT_HASH = `0x${'cd'.repeat(32)}`;

function draftRpc(): EthCallRpc {
  const base = healthyRpc().rpc;
  return {
    ...base,
    getChainId: async () => `0x${(688689).toString(16)}`,
    getBalance: async () => `0x${(5n * 10n ** 18n).toString(16)}`,
    getTransactionReceipt: async (hash: string) => {
      if (hash.toLowerCase() !== RECEIPT_HASH) return null;
      return {
        transactionHash: RECEIPT_HASH,
        blockNumber: '0x100',
        blockHash: BLOCK_HASH,
        gasUsed: '0x5208',
        cumulativeGasUsed: '0x5208',
        logs: [],
        status: '0x1',
        from: DRAFT_FROM,
        value: '0x0',
        effectiveGasPrice: '0x3b9aca00',
        gasLimit: '0x7530',
        to: DRAFT_TO,
        transactionIndex: '0x0',
        type: '0x2',
      };
    },
  } as EthCallRpc;
}

test('PE-LIVE-1: a live draft with all facts is READY_FOR_WALLET_FLOW — still never APPROVED', async () => {
  const running = await listen({ livePreflight: true, liveRpcFactory: () => draftRpc() });
  try {
    const { status, body } = await post(running.baseUrl, '/api/preflight/draft', {
      from: DRAFT_FROM,
      to: DRAFT_TO,
      amountPhars: '1.5',
      chainId: '688689',
    });
    assert.equal(status, 200);
    assert.equal(body.result.classification, 'DRAFT_READY_FOR_WALLET_FLOW');
    assert.equal(body.result.approved, false);
    assert.equal(body.result.signedEnvelopeVerified, false);
    /* Estimate in the fake is 120,000 → suggested = ceil(×1.20) = 144,000. */
    assert.equal(body.result.draft.estimatedGas, '120000');
    assert.equal(body.result.draft.suggestedGasLimit, '144000');
    const byName = Object.fromEntries(body.result.checks.map((c: any) => [c.name, c.status]));
    assert.equal(byName['balance'], 'PASS');
    assert.equal(byName['gas-estimate'], 'PASS');
    assert.equal(byName['sponsor-eligibility'], 'DELEGATED');
  } finally {
    await running.close();
  }
});

test('PE-LIVE-2: receipt inspector returns found/not-found distinctly, read-only', async () => {
  const running = await listen({ livePreflight: true, liveRpcFactory: () => draftRpc() });
  try {
    const found = await get(running.baseUrl, `/api/receipt?hash=${RECEIPT_HASH}`);
    assert.equal(found.status, 200);
    assert.equal(found.body.found, true);
    assert.equal(found.body.summary.execution, 'SUCCEEDED');
    assert.equal(found.body.summary.feeWei, '21000000000000');
    assert.equal(found.body.summary.sponsorPayment, 'UNVERIFIED');

    const missing = await get(running.baseUrl, `/api/receipt?hash=0x${'99'.repeat(32)}`);
    assert.equal(missing.status, 200);
    assert.equal(missing.body.found, false);
    assert.match(missing.body.message, /pending/);

    const badHash = await get(running.baseUrl, '/api/receipt?hash=0x1234');
    assert.equal(badHash.status, 400);
    assert.equal(badHash.body.error, 'HASH_INVALID');

    const wrongMethod = await post(running.baseUrl, `/api/receipt?hash=${RECEIPT_HASH}`, {});
    assert.equal(wrongMethod.status, 405);
  } finally {
    await running.close();
  }
});

test('PE-LIVE-3: draft and receipt routes issue only allowlisted reads', async () => {
  const { rpc, methods } = healthyRpc();
  const withReceipt = {
    ...rpc,
    getChainId: async () => `0x${(688689).toString(16)}`,
    getBalance: async () => `0x${(5n * 10n ** 18n).toString(16)}`,
    getTransactionReceipt: async () => null,
  } as EthCallRpc;
  const running = await listen({ livePreflight: true, liveRpcFactory: () => withReceipt });
  try {
    await post(running.baseUrl, '/api/preflight/draft', {
      from: DRAFT_FROM,
      to: DRAFT_TO,
      amountPhars: '1',
      chainId: '688689',
    });
    await get(running.baseUrl, `/api/receipt?hash=${RECEIPT_HASH}`);
  } finally {
    await running.close();
  }
  for (const entry of methods) {
    assert.ok(
      READ_ONLY_METHODS.has(entry.method),
      `${entry.method} must be on the read-only allowlist`,
    );
    assert.ok(
      !['eth_sendTransaction', 'eth_sendRawTransaction'].includes(entry.method),
      'no write method may be issued',
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * R18.3: fee attribution over HTTP rests on the sender balance delta
 * ════════════════════════════════════════════════════════════════════════ */

const SPONSOR = '0xfa219f1493d5ee63cebc266327e40f0a299d431b';
const QUOTA_TOPIC0 =
  '0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599';
const TXC_HASH = `0x${'c3'.repeat(32)}`;

/**
 * A transport that serves ONE receipt and returns chosen balances for the two
 * blocks around it. `balances` maps block tag → hex quantity; a missing tag
 * makes `eth_getBalance` throw, which is how a pruned/limited node behaves.
 */
function receiptRpc(options: {
  readonly receipt: Record<string, unknown>;
  readonly balances?: Readonly<Record<string, string>>;
  readonly balanceThrows?: boolean;
}): { rpc: EthCallRpc; methods: Array<{ method: string }> } {
  const methods: Array<{ method: string }> = [];
  const base = healthyRpc().rpc;
  const rpc = {
    ...base,
    getBalance: async (_address: string, tag: string) => {
      methods.push({ method: 'eth_getBalance' });
      if (options.balanceThrows === true) {
        throw new ReadOnlyRpcError('TIMEOUT', 'eth_getBalance timed out');
      }
      const value = options.balances?.[tag];
      if (value === undefined) {
        throw new ReadOnlyRpcError('RPC_ERROR', 'missing historical state');
      }
      return value;
    },
    getTransactionReceipt: async (hash: string) => {
      methods.push({ method: 'eth_getTransactionReceipt' });
      return hash.toLowerCase() === String(options.receipt['transactionHash']).toLowerCase()
        ? options.receipt
        : null;
    },
  } as EthCallRpc;
  return { rpc, methods };
}

test('R18.3 PE-LIVE-4 tx C shape: receipt names the sponsor, balance delta proves the sender paid', async () => {
  /*
   * Recorded tx C (0xb3b00898…, block 34421140): the receipt carries
   * `payer = 0xfa219f…`, no QuotaReserved log, and the sender's balance fell by
   * exactly 28,612 × 1 gwei. The route must report SENDER_PAID — not sponsor.
   */
  const fee = 28_612n * 1_000_000_000n;
  const before = 20_000_000_000_000_000n;
  const { rpc, methods } = receiptRpc({
    receipt: {
      transactionHash: TXC_HASH,
      blockNumber: '0x20d2714',
      blockHash: BLOCK_HASH,
      gasUsed: '0x6fc4',
      cumulativeGasUsed: '0x6fc4',
      logs: [],
      status: '0x0',
      from: DRAFT_FROM,
      value: '0x0',
      effectiveGasPrice: '0x3b9aca00',
      gasLimit: '0x249f0',
      to: REFERENCE_APP,
      transactionIndex: '0x0',
      type: '0x53',
      payer: SPONSOR,
    },
    balances: {
      '0x20d2713': `0x${before.toString(16)}`,
      '0x20d2714': `0x${(before - fee).toString(16)}`,
    },
  });

  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });
  try {
    const { status, body } = await get(running.baseUrl, `/api/receipt?hash=${TXC_HASH}`);
    assert.equal(status, 200);
    assert.equal(body.found, true);

    const summary = body.summary;
    assert.equal(summary.execution, 'FAILED');
    assert.equal(summary.payer?.toLowerCase(), SPONSOR, 'the receipt DOES name the sponsor');
    assert.equal(summary.feeBearer, 'SENDER', 'the balance delta proves the sender paid');
    assert.equal(summary.sponsorPayment, 'SENDER_PAID_NO_SPONSOR_EVIDENCE');
    assert.equal(summary.senderBalance.deltaWei, (-fee).toString());
    assert.equal(summary.quotaReservations.length, 0);
  } finally {
    await running.close();
  }

  for (const entry of methods) {
    assert.ok(READ_ONLY_METHODS.has(entry.method), `${entry.method} must be read-only`);
  }
});

test('R18.3 PE-LIVE-5 a QuotaReserved receipt with an unchanged sender balance is SPONSOR', async () => {
  /*
   * Recorded Challenge 02 shape: status 0x0, one QuotaReserved log reserving
   * 1.5e15, sender balance unchanged across the block.
   */
  const before = 20_000_000_000_000_000n;
  const reserved = 1_500_000_000_000_000n;
  const remaining = 17_000_000_000_000_000n;
  const word = (v: bigint): string => v.toString(16).padStart(64, '0');

  const { rpc } = receiptRpc({
    receipt: {
      transactionHash: RECEIPT_HASH,
      blockNumber: '0x20d5dca',
      blockHash: BLOCK_HASH,
      gasUsed: '0x85b9',
      cumulativeGasUsed: '0x85b9',
      logs: [
        {
          address: SPONSOR,
          topics: [
            QUOTA_TOPIC0,
            `0x${'00'.repeat(12)}${DRAFT_FROM.slice(2)}`,
            `0x${word(2n)}`,
          ],
          data: `0x${word(reserved)}${word(remaining)}`,
          blockNumber: '0x20d5dca',
          transactionHash: RECEIPT_HASH,
          logIndex: '0x0',
          blockHash: BLOCK_HASH,
          transactionIndex: '0x0',
          removed: false,
        },
      ],
      status: '0x0',
      from: DRAFT_FROM,
      value: '0x0',
      effectiveGasPrice: '0x3b9aca00',
      gasLimit: '0x249f0',
      to: REFERENCE_APP,
      transactionIndex: '0x0',
      type: '0x53',
      payer: SPONSOR,
    },
    balances: {
      '0x20d5dc9': `0x${before.toString(16)}`,
      '0x20d5dca': `0x${before.toString(16)}`,
    },
  });

  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });
  try {
    const { body } = await get(running.baseUrl, `/api/receipt?hash=${RECEIPT_HASH}`);
    const summary = body.summary;
    assert.equal(summary.execution, 'FAILED');
    assert.equal(summary.feeBearer, 'SPONSOR');
    assert.equal(summary.sponsorPayment, 'SPONSOR_QUOTA_RESERVED');
    assert.equal(summary.quotaReservations.length, 1);
    assert.equal(summary.quotaReservations[0].reservedWei, reserved.toString());
    assert.equal(summary.quotaReservations[0].remainingWei, remaining.toString());
  } finally {
    await running.close();
  }
});

test('R18.3 PE-LIVE-6 an unreadable sender balance leaves the fee bearer UNVERIFIED', async () => {
  /*
   * When the node cannot serve historical balances, the receipt still names the
   * sponsor as payer. The route must NOT fall back to that field as proof.
   */
  const { rpc } = receiptRpc({
    receipt: {
      transactionHash: TXC_HASH,
      blockNumber: '0x20d2714',
      blockHash: BLOCK_HASH,
      gasUsed: '0x6fc4',
      cumulativeGasUsed: '0x6fc4',
      logs: [],
      status: '0x0',
      from: DRAFT_FROM,
      value: '0x0',
      effectiveGasPrice: '0x3b9aca00',
      gasLimit: '0x249f0',
      to: REFERENCE_APP,
      transactionIndex: '0x0',
      type: '0x53',
      payer: SPONSOR,
    },
    balanceThrows: true,
  });

  const running = await listen({ livePreflight: true, liveRpcFactory: () => rpc });
  try {
    const { status, body } = await get(running.baseUrl, `/api/receipt?hash=${TXC_HASH}`);
    assert.equal(status, 200);
    const summary = body.summary;
    assert.equal(summary.feeBearer, 'UNVERIFIED');
    assert.equal(summary.sponsorPayment, 'SPONSOR_PAYER_REPORTED_UNCONFIRMED');
    assert.equal(summary.senderBalance, null);
    assert.ok(
      summary.limitations.some((l: string) => l.includes('absent observation, not a zero delta')),
      'an unread balance must be reported as unread',
    );
  } finally {
    await running.close();
  }
});
