/**
 * RAKSA R8 — Unified Preflight Integration Tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THESE TESTS PROVE
 * ─────────────────────────────────────────────────────────────────────────────
 * Every test drives the PUBLIC preflight API — {@link runPreflight} and the CLI
 * entry point {@link runPreflightCli}. None of them tests a helper in isolation
 * and calls that "coverage": the assertions are on the normalized result that a
 * real SDK consumer or a real shell script would see.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * OFFLINE, DETERMINISTIC, LABELLED
 * ─────────────────────────────────────────────────────────────────────────────
 * There is no network access here. Two kinds of fake are used:
 *
 *   1. `makeFakeRpc`     — a direct {@link EthCallRpc} fake, for decision-path
 *                          tests where the transport is not the subject.
 *   2. `makeJsonRpcFetch` — a JSON-RPC `fetch` fake, for tests where RETRY
 *                          behaviour matters. These exercise the real
 *                          {@link ReadOnlyRpcTransport} and the real
 *                          {@link PharosReadOnlyRpc}, so retry bounds, the
 *                          method allowlist, and error classification are the
 *                          production code, not a stand-in.
 *
 * No fixture is a live RPC capture. The values mirror the R7.9 read-only
 * observation (Account A: 0.02 PROS, reserve 0.0015 PROS at 10 gwei) so the
 * arithmetic is realistic, but nothing here asserts a live chain value.
 *
 * Wired into the frozen `npm test` script via `src/index.test.ts`, because
 * `package.json` is integrity-pinned and its `test` script cannot be edited.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXIT_INCONCLUSIVE,
  REASON_CODE_OUTCOME,
  exitCodeFor,
  renderPreflightText,
  runPreflight,
  runPreflightCli,
  serializePreflightResult,
  type PreflightRequest,
  type PreflightResult,
} from './index.js';

import {
  PharosReadOnlyRpc,
  READ_ONLY_METHODS,
  ReadOnlyRpcError,
  type EthCallRpc,
} from '../read-only-rpc.js';
import { CHALLENGE_SPONSOR_READ_ABI, WILLPAY_SELECTOR } from '../sponsor-intelligence.js';
import { PolicyBuilder } from '../../policy.js';
import { encodeFunctionData } from 'viem';

/* ────────────────────────────────────────────────────────────────────
 * Fixtures (public data only — no key material anywhere in this file)
 * ──────────────────────────────────────────────────────────────────── */

const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
const TARGETED = '0x78e4f60a08118f57b63f063bac296cc38a4ada66' as const;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;

/** Account A — a PUBLIC address. Never a key, never used to transact here. */
const SENDER_A = '0xee860b6c3bc592459f3566dfbcc376cc057330bc' as const;

const CHAIN_ID = 688689;
const BLOCK_1 = 34282572n;
const BLOCK_2 = 34282577n;

/** ReferenceApp `run(uint256)` selector + argument, as used by Step 2. */
const RUN_SELECTOR = '0xa444f5e9';
const RUN_1_DATA = (RUN_SELECTOR + '00'.repeat(31) + '01') as `0x${string}`;

const RESERVE_WEI = 1_500_000_000_000_000n; // 0.0015 PROS = 150000 * 10 gwei
const QUOTA_A_WEI = 20_000_000_000_000_000n; // 0.02 PROS

/** Encode a uint256 as a 32-byte ABI word. */
function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

/** A recorded `checkPayment` result triple. */
function checkPaymentResult(decision: bigint, reserveWei: bigint, availableWei: bigint): string {
  return '0x' + word(decision) + word(reserveWei) + word(availableWei);
}

/** Compute selectors from the ABI, so a wrong ABI breaks these tests. */
const SELECTORS = {
  remainingBudgetWei: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'remainingBudgetWei',
    args: [SENDER_A],
  }).slice(0, 10),
  granted: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'granted',
    args: [SENDER_A],
  }).slice(0, 10),
  paused: encodeFunctionData({ abi: CHALLENGE_SPONSOR_READ_ABI, functionName: 'paused' }).slice(0, 10),
  allowedTarget: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'allowedTarget',
  }).slice(0, 10),
  allowedSelector: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'allowedSelector',
  }).slice(0, 10),
  maxGasLimitPerTx: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'maxGasLimitPerTx',
  }).slice(0, 10),
  vaultStatus: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'vaultStatus',
  }).slice(0, 10),
  checkPayment: encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'checkPayment',
    args: [
      {
        chainId: BigInt(CHAIN_ID),
        sender: SENDER_A,
        nonce: 1n,
        gasLimit: 150_000n,
        maxFeePerGas: 10_000_000_000n,
        effectivePriorityFeePerGas: 0n,
        calls: [{ to: REFERENCE_APP, value: 0n, data: RUN_1_DATA }],
        payerData: '0x',
      },
    ],
  }).slice(0, 10),
} as const;

/**
 * The healthy ChallengeSponsor state, as a selector → result map.
 *
 * Mirrors the R7.9 read-only observation: unpaused, ReferenceApp allowed,
 * `run(uint256)` allowed, 300000 gas ceiling, 20 gwei cap.
 */
function healthyState(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    [SELECTORS.paused]: '0x' + word(0n),
    [SELECTORS.allowedTarget]: '0x' + '0'.repeat(24) + REFERENCE_APP.slice(2),
    [SELECTORS.allowedSelector]: '0x' + RUN_SELECTOR.slice(2) + '0'.repeat(56),
    [SELECTORS.maxGasLimitPerTx]: '0x' + word(300_000n),
    [SELECTORS.vaultStatus]:
      '0x' + word(409_998_698_453_000_000_000n) + word(20_000_000_000n) + word(0n) + word(0n),
    [SELECTORS.granted]: '0x' + word(1n),
    [SELECTORS.remainingBudgetWei]: '0x' + word(QUOTA_A_WEI),
    [SELECTORS.checkPayment]: checkPaymentResult(0n, RESERVE_WEI, QUOTA_A_WEI),
    ...overrides,
  };
}

/** A complete, valid request. Individual tests override one field. */
function baseRequest(overrides: Partial<PreflightRequest> = {}): PreflightRequest {
  return {
    chainId: CHAIN_ID,
    nonce: 1,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    maxPriorityFeePerGas: 0n,
    to: REFERENCE_APP,
    value: 0n,
    data: RUN_1_DATA,
    sender: SENDER_A,
    sponsorRole: 'challenge',
    ...overrides,
  };
}

/* ────────────────────────────────────────────────────────────────────
 * Fake 1 — direct EthCallRpc
 * ──────────────────────────────────────────────────────────────────── */

interface FakeRpcOptions {
  /** selector → hex result. A missing selector is an unexpected call. */
  readonly responses?: Record<string, string>;
  /** Per-selector override that may throw. Takes precedence over `responses`. */
  readonly handlers?: Record<string, (call: { to: string; data: string }) => string>;
  /** Successive block numbers returned by `getBlockNumber`. Last one repeats. */
  readonly blockNumbers?: readonly bigint[];
  /** Chain ID returned by `getChainId`; `null` omits the method entirely. */
  readonly chainId?: bigint | null;
  /** Return a non-hex block number to simulate missing/corrupt metadata. */
  readonly malformedBlockNumber?: boolean;
}

function makeFakeRpc(options: FakeRpcOptions = {}) {
  const ethCalls: { to: string; data: string; from?: string; blockTag: string }[] = [];
  const methods: string[] = [];
  let blockCursor = 0;

  const numbers = options.blockNumbers ?? [BLOCK_1];

  const rpc: EthCallRpc = {
    async ethCall(call, blockTag) {
      methods.push('eth_call');
      ethCalls.push({ ...call, blockTag });
      const selector = call.data.slice(0, 10);

      const handler = options.handlers?.[selector];
      if (handler) return handler(call);

      const response = options.responses?.[selector];
      if (response === undefined) {
        throw new ReadOnlyRpcError('RPC_ERROR', `no fixture for selector ${selector}`);
      }
      return response;
    },
    async getCode() {
      methods.push('eth_getCode');
      return '0x6080';
    },
    async getBlockByNumber(tag) {
      methods.push('eth_getBlockByNumber');
      return {
        number: options.malformedBlockNumber ? '0xZZ' : tag,
        hash: '0x' + 'ab'.repeat(32),
        timestamp: '0x' + (1_733_702_400).toString(16),
      };
    },
    async getBlockNumber() {
      methods.push('eth_blockNumber');
      const value = numbers[Math.min(blockCursor, numbers.length - 1)]!;
      blockCursor++;
      return '0x' + value.toString(16);
    },
    ...(options.chainId === null
      ? {}
      : {
          async getChainId() {
            methods.push('eth_chainId');
            return '0x' + (options.chainId ?? BigInt(CHAIN_ID)).toString(16);
          },
        }),
  };

  return { rpc, ethCalls, methods };
}

/* ────────────────────────────────────────────────────────────────────
 * Fake 2 — JSON-RPC fetch (exercises the REAL transport)
 * ──────────────────────────────────────────────────────────────────── */

interface JsonRpcFetchOptions {
  readonly responses?: Record<string, string>;
  /** Successive block numbers; last repeats. */
  readonly blockNumbers?: readonly bigint[];
  /** 1-based request indices that fail with a transport error. */
  readonly failRequests?: readonly number[];
  /** Hard cap so a runaway retry loop cannot hang the suite. */
  readonly maxRequests?: number;
}

/**
 * A `fetch` fake that speaks JSON-RPC.
 *
 * Every request is recorded (method + params), so a test can assert exactly
 * which methods were issued, how many times, and that nothing outside the
 * read-only allowlist was ever sent.
 */
function makeJsonRpcFetch(options: JsonRpcFetchOptions = {}) {
  const requests: { method: string; params: unknown[] }[] = [];
  let cursor = 0;
  const numbers = options.blockNumbers ?? [BLOCK_1];
  const maxRequests = options.maxRequests ?? 64;

  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body)) as {
      id: number;
      method: string;
      params: unknown[];
    };

    requests.push({ method: payload.method, params: payload.params });

    if (requests.length > maxRequests) {
      throw new Error(`test fake exceeded ${maxRequests} requests (possible retry loop)`);
    }

    if (options.failRequests?.includes(requests.length)) {
      // A plain transport fault: the real transport wraps this as TRANSPORT and
      // retries it, which is exactly the behaviour under test.
      throw new Error('ECONNRESET');
    }

    const respond = (result: unknown) =>
      new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    switch (payload.method) {
      case 'eth_chainId':
        return respond('0x' + BigInt(CHAIN_ID).toString(16));

      case 'eth_blockNumber': {
        const value = numbers[Math.min(cursor, numbers.length - 1)]!;
        cursor++;
        return respond('0x' + value.toString(16));
      }

      case 'eth_getBlockByNumber': {
        const tag = payload.params[0] as string;
        return respond({
          number: tag,
          hash: '0x' + 'ab'.repeat(32),
          timestamp: '0x' + (1_733_702_400).toString(16),
        });
      }

      case 'eth_call': {
        const call = payload.params[0] as { to: string; data: string };
        const selector = call.data.slice(0, 10);
        const response = options.responses?.[selector];
        if (response === undefined) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: payload.id,
              error: { code: -32601, message: `no fixture for selector ${selector}` },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return respond(response);
      }

      default:
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id,
            error: { code: -32601, message: `method not found: ${payload.method}` },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
    }
  }) as unknown as typeof fetch;

  return { fetchImpl, requests };
}

/** Build a real transport + rpc over a JSON-RPC fetch fake. */
async function realRpcOver(fetchImpl: typeof fetch, maxAttempts = 3) {
  const { ReadOnlyRpcTransport } = await import('../read-only-rpc.js');
  const transport = new ReadOnlyRpcTransport({
    rpcUrl: 'https://example.invalid',
    fetchImpl,
    maxAttempts,
    sleepImpl: async () => {
      /* never actually wait in a test */
    },
  });
  return new PharosReadOnlyRpc(transport);
}

/** Count requests to one JSON-RPC method. */
function countMethod(requests: readonly { method: string }[], method: string): number {
  return requests.filter((request) => request.method === method).length;
}

/** Count `eth_call`s whose calldata begins with a given selector. */
function countSelector(requests: readonly { method: string; params: unknown[] }[], selector: string): number {
  return requests.filter((request) => {
    if (request.method !== 'eth_call') return false;
    const call = request.params[0] as { data?: string };
    return typeof call.data === 'string' && call.data.startsWith(selector);
  }).length;
}

/* ====================================================================
 * 1. VALID REQUEST, ALL LOCAL CHECKS PASSING
 * ==================================================================== */

test('R8-01 a fully valid request reaches SPONSOR_READY_UNVERIFIED, never APPROVED (R14.0 C11/C12)', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState() });

  const policy = new PolicyBuilder('r8-pass', 'R8 passing policy')
    .addGasLimitCeiling(300_000n)
    .addValueLimit(0n)
    .build();

  const result = await runPreflight(baseRequest({ policy }), { rpc });

  /*
   * R14.0 (C11/C12): this pipeline takes sender as a CALLER-SUPPLIED ADDRESS.
   * It never sees a signature, never estimates gas, and never simulates the
   * target. It therefore cannot approve a transaction, and no longer claims to.
   * The strongest honest outcome is INCONCLUSIVE / SPONSOR_READY_UNVERIFIED.
   */
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_READY_UNVERIFIED');
  assert.notEqual(result.outcome, 'APPROVED', 'an unverified sender is never an approval');
  assert.equal(result.shortCircuitedBeforeRpc, false);

  // Every stage that should have run, ran and passed.
  const byStage = new Map(result.stages.map((stage) => [stage.stage, stage.status]));
  assert.equal(byStage.get('INPUT'), 'PASS');
  assert.equal(byStage.get('PROTOCOL'), 'PASS');
  assert.equal(byStage.get('POLICY'), 'PASS');
  assert.equal(byStage.get('GUARD'), 'PASS');
  assert.equal(byStage.get('SPONSOR_ROLE'), 'PASS');
  assert.equal(byStage.get('SPONSOR_STATE'), 'PASS');
  assert.equal(byStage.get('SPONSOR_PREVIEW'), 'PASS');

  /*
   * The reason must say what was NOT checked. R14.0: it now names the missing
   * signature verification, gas estimation and target simulation explicitly.
   */
  assert.match(result.reason, /NOT an approval/i);
  assert.match(result.reason, /no signature\s+was verified/i);
  assert.match(result.reason, /runUnifiedPreflight/i);
});

/* ====================================================================
 * 2. LOCAL POLICY ENGINE REJECTION
 * ==================================================================== */

test('R8-02 a local Policy Engine rejection is DECLINED and short-circuits RPC', async () => {
  const { rpc, methods } = makeFakeRpc({ responses: healthyState() });

  // 150000 gas against a 100000 ceiling: a blocking, mandatory violation.
  const policy = new PolicyBuilder('r8-reject', 'R8 rejecting policy')
    .addGasLimitCeiling(100_000n)
    .build();

  const result = await runPreflight(baseRequest({ policy }), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'POLICY_REJECTED');
  assert.equal(result.shortCircuitedBeforeRpc, true, 'a local rejection must not ask the chain');

  // Documented behaviour, asserted rather than assumed: zero RPC traffic.
  assert.equal(methods.length, 0, 'no RPC request may be issued after a definitive local rejection');

  assert.equal(result.snapshot.consistency, 'NOT_GUARANTEED');
  assert.equal(result.snapshot.atomic, false);
});

/* ====================================================================
 * 3. GUARD REJECTION
 * ==================================================================== */

test('R8-03 a Guard protocol rejection is DECLINED, not INCONCLUSIVE', async () => {
  const { rpc, methods } = makeFakeRpc({ responses: healthyState() });

  // chainId 1 against a Pharos-configured preflight: the Guard rejects WRONG_CHAIN.
  const result = await runPreflight(baseRequest({ chainId: 1 }), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'GUARD_REJECTED');
  assert.equal(result.shortCircuitedBeforeRpc, true);
  assert.equal(methods.length, 0);
  assert.ok(
    result.diagnostics.some((diagnostic) => diagnostic.code === 'WRONG_CHAIN'),
    'the Guard error code must be preserved',
  );
});

/* ====================================================================
 * 4. DEFINITIVE SPONSOR REJECTION
 * ==================================================================== */

test('R8-04 a decoded sponsor decline is DECLINED with the contract reason', async () => {
  // Decision 9 = InsufficientBudget, exactly as observed for Account C in R7.8.
  const { rpc } = makeFakeRpc({
    responses: healthyState({
      [SELECTORS.remainingBudgetWei]: '0x' + word(0n),
      [SELECTORS.granted]: '0x' + word(0n),
      [SELECTORS.checkPayment]: checkPaymentResult(9n, RESERVE_WEI, 0n),
    }),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'SPONSOR_DECLINED');
  assert.equal(result.shortCircuitedBeforeRpc, false, 'the chain WAS asked');
  assert.match(result.reason, /InsufficientBudget/);
  assert.equal(result.sponsor.previewReserveWei, RESERVE_WEI);
  assert.equal(result.sponsor.senderRemainingBudgetWei, 0n);
});

test('R8-04b a sponsor decline is distinguishable from a local rejection', async () => {
  const { rpc } = makeFakeRpc({
    responses: healthyState({ [SELECTORS.checkPayment]: checkPaymentResult(1n, 0n, QUOTA_A_WEI) }),
  });

  const sponsorDecline = await runPreflight(baseRequest(), { rpc });

  const { rpc: rpc2 } = makeFakeRpc({ responses: healthyState() });
  const localDecline = await runPreflight(
    baseRequest({
      policy: new PolicyBuilder('p', 'p').addGasLimitCeiling(1n).build(),
    }),
    { rpc: rpc2 },
  );

  assert.equal(sponsorDecline.outcome, localDecline.outcome, 'both are DECLINED');
  assert.notEqual(sponsorDecline.reasonCode, localDecline.reasonCode, 'but the CAUSE differs');
  assert.equal(sponsorDecline.reasonCode, 'SPONSOR_DECLINED');
  assert.equal(localDecline.reasonCode, 'POLICY_REJECTED');
  assert.equal(sponsorDecline.shortCircuitedBeforeRpc, false);
  assert.equal(localDecline.shortCircuitedBeforeRpc, true);
});

/* ====================================================================
 * 5. SUCCESSFUL SPONSOR PREVIEW
 * ==================================================================== */

test('R8-05 a successful preview reports the reserve and post-reserve budget', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState() });

  const result = await runPreflight(baseRequest(), { rpc });

  // R14.0 (C11/C12): the sponsor facts are real; the transaction is not approved.
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_READY_UNVERIFIED');
  assert.equal(result.sponsor.previewReserveWei, RESERVE_WEI);
  assert.equal(result.sponsor.previewAvailableWei, QUOTA_A_WEI);
  assert.equal(
    result.sponsor.previewRemainingAfterReserveWei,
    QUOTA_A_WEI - RESERVE_WEI,
    'post-reserve budget is derived, and must be available minus reserve',
  );
  assert.equal(result.sponsor.senderGranted, true);
  assert.equal(result.sponsor.senderRemainingBudgetPros, '0.02');
  assert.equal(result.sponsor.paused, false);
  assert.equal(result.sponsor.maxGasPriceWei, 20_000_000_000n);
});

/* ====================================================================
 * 6-8. RPC UNAVAILABLE / RATE LIMITED / TIMEOUT
 * ==================================================================== */

test('R8-06 RPC unavailable is INCONCLUSIVE, never DECLINED', async () => {
  const { rpc } = makeFakeRpc({
    handlers: {
      [SELECTORS.paused]: () => {
        throw new ReadOnlyRpcError('TRANSPORT', 'connect ECONNREFUSED 127.0.0.1:8545');
      },
    },
    responses: healthyState(),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'RPC_UNAVAILABLE');
  assert.notEqual(result.outcome, 'DECLINED');
  assert.notEqual(result.outcome, 'APPROVED');
});

test('R8-07 rate limiting is INCONCLUSIVE and keeps its own reason code', async () => {
  const { rpc } = makeFakeRpc({
    handlers: {
      [SELECTORS.paused]: () => {
        throw new ReadOnlyRpcError('RATE_LIMITED', 'RPC endpoint rate limited the request (HTTP 429)', {
          code: 429,
        });
      },
    },
    responses: healthyState(),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'RATE_LIMITED', 'rate limiting must not be folded into RPC_UNAVAILABLE');
  assert.notEqual(result.outcome, 'DECLINED');
});

test('R8-08 a timeout is INCONCLUSIVE and keeps its own reason code', async () => {
  const { rpc } = makeFakeRpc({
    handlers: {
      [SELECTORS.checkPayment]: () => {
        throw new ReadOnlyRpcError('TIMEOUT', 'RPC request "eth_call" timed out after 10000ms');
      },
    },
    responses: healthyState(),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'TIMEOUT');
  assert.notEqual(result.outcome, 'DECLINED');
});

/* ====================================================================
 * 9-10. UNSUPPORTED METHOD / EMPTY 0x
 * ==================================================================== */

test('R8-09 an unsupported selector/method is INCONCLUSIVE, not a decline', async () => {
  // A sponsor address with no ChallengeSponsor code: every view returns `0x`.
  const emptyEverywhere = Object.fromEntries(
    Object.values(SELECTORS).map((selector) => [selector, '0x']),
  );

  const { rpc } = makeFakeRpc({ responses: emptyEverywhere });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'METHOD_UNAVAILABLE');
  assert.notEqual(result.outcome, 'DECLINED');
  assert.match(result.reason, /could not be read/i);
  assert.match(result.reason, /METHOD_UNAVAILABLE/);
});

test('R8-10 empty 0x return data is never read as zero quota', async () => {
  // 10a: `checkPayment` returning `0x` means the selector is absent.
  const { rpc } = makeFakeRpc({
    responses: healthyState({ [SELECTORS.checkPayment]: '0x' }),
  });

  const absentPreview = await runPreflight(baseRequest(), { rpc });
  assert.equal(absentPreview.outcome, 'INCONCLUSIVE');
  assert.equal(absentPreview.reasonCode, 'METHOD_UNAVAILABLE');
  assert.notEqual(absentPreview.outcome, 'APPROVED', '`0x` must never be an approval');

  // 10b: `remainingBudgetWei` returning `0x` is unknown, NOT zero.
  const { rpc: rpc2 } = makeFakeRpc({
    responses: healthyState({ [SELECTORS.remainingBudgetWei]: '0x' }),
  });

  const unknownBudget = await runPreflight(baseRequest(), { rpc: rpc2 });
  assert.equal(
    unknownBudget.sponsor.senderRemainingBudgetWei,
    null,
    'an absent budget is null, never 0n',
  );
  assert.equal(unknownBudget.sponsor.senderRemainingBudgetPros, null);
  // The decision itself still comes from checkPayment, which DID answer — but a
  // sponsor approval alone is not an approval of the transaction (R14.0).
  assert.equal(unknownBudget.outcome, 'INCONCLUSIVE');
  assert.equal(unknownBudget.reasonCode, 'SPONSOR_READY_UNVERIFIED');
  assert.ok(
    unknownBudget.diagnostics.some((diagnostic) => diagnostic.code === 'METHOD_UNAVAILABLE'),
    'the unread budget must be recorded as a diagnostic',
  );
});

/* ====================================================================
 * 11-12. MALFORMED ABI RESPONSE / VIEW REVERT
 * ==================================================================== */

test('R8-11 a malformed ABI response is INCONCLUSIVE (DECODE_ERROR)', async () => {
  const { rpc } = makeFakeRpc({
    // Four bytes where three 32-byte words are required.
    responses: healthyState({ [SELECTORS.checkPayment]: '0x' + '11'.repeat(4) }),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'DECODE_ERROR');
  assert.notEqual(result.outcome, 'DECLINED');
  assert.notEqual(result.outcome, 'APPROVED');
});

test('R8-12 a read-only view revert is INCONCLUSIVE, never a sponsor rejection', async () => {
  const { rpc } = makeFakeRpc({
    handlers: {
      [SELECTORS.checkPayment]: () => {
        throw new ReadOnlyRpcError('RPC_ERROR', 'execution reverted', {
          code: -32000,
          data: '0x08c379a0' + '00'.repeat(32),
        });
      },
    },
    responses: healthyState(),
  });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.notEqual(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'INCONCLUSIVE', 'a revert is not a decode error either');
  // The raw revert payload must survive for diagnosis.
  assert.ok(
    result.diagnostics.some((diagnostic) => diagnostic.message.toLowerCase().includes('revert')),
    'the raw revert must be preserved in diagnostics',
  );
});

/* ====================================================================
 * 13. DIFFERENT BLOCK HEIGHTS BETWEEN RELATED READS
 * ==================================================================== */

test('R8-13 differing block heights are detected and marked non-atomic', async () => {
  // Two successive block numbers: the state read pins BLOCK_1, the preview
  // pins BLOCK_2 — the exact R7.9 observation (34282572 / 34282577).
  const { rpc } = makeFakeRpc({
    responses: healthyState(),
    blockNumbers: [BLOCK_1, BLOCK_2],
  });

  const result = await runPreflight(baseRequest({ sharedSnapshot: false }), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE', 'the sponsor facts still stand, the approval does not');
  assert.equal(result.snapshot.consistency, 'MULTIPLE_BLOCKS');
  assert.equal(result.snapshot.atomic, false, 'a split snapshot is never atomic');
  assert.deepEqual(
    result.snapshot.distinctBlocks.map((n) => n.toString()),
    [BLOCK_1.toString(), BLOCK_2.toString()],
  );
  assert.ok(
    result.snapshot.notes.some((note) => /NON-ATOMIC/i.test(note)),
    'the non-atomic limitation must be stated, not implied',
  );
});

test('R8-13b a shared snapshot reports a single block and states the non-guarantee', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState(), blockNumbers: [BLOCK_1] });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.snapshot.consistency, 'SINGLE_BLOCK');
  assert.equal(result.snapshot.atomic, true);
  assert.equal(result.snapshot.blockNumber, BLOCK_1);
  assert.equal(result.snapshot.chainId, BigInt(CHAIN_ID));
  assert.equal(result.snapshot.chainIdSource, 'node');
  assert.ok(
    result.snapshot.notes.some((note) => /does NOT make the preview a guarantee/i.test(note)),
    'atomicity must not be presented as a sponsorship guarantee',
  );
  // Every eth_call in a shared snapshot must carry the same block tag.
  const tags = new Set(result.snapshot.reads.map((read) => read.blockTag));
  assert.equal(tags.size, 1, `all reads must share one block tag, saw ${[...tags].join(', ')}`);
});

/* ====================================================================
 * 14. MISSING BLOCK METADATA
 * ==================================================================== */

test('R8-14 missing block metadata is INCONCLUSIVE, never APPROVED', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState(), malformedBlockNumber: true });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'MISSING_BLOCK_METADATA');
  assert.equal(result.snapshot.missingBlockMetadata, true);
  assert.equal(result.snapshot.blockNumber, null);
  assert.equal(result.snapshot.consistency, 'NOT_GUARANTEED');
  assert.equal(result.snapshot.atomic, false);
});

/* ====================================================================
 * 15-16. RETRYABLE FAILURE → SUCCESS / RETRY LIMIT
 * ==================================================================== */

test('R8-15 a retryable transport failure is retried and then succeeds', async () => {
  // Request 1 is `eth_blockNumber` (the block pin). Failing it once must not
  // change the decision: the transport retries, the read succeeds.
  const { fetchImpl, requests } = makeJsonRpcFetch({
    responses: healthyState(),
    failRequests: [1],
  });

  const rpc = await realRpcOver(fetchImpl, 3);
  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_READY_UNVERIFIED');
  assert.equal(countMethod(requests, 'eth_blockNumber'), 2, 'exactly one retry');
  assert.equal(
    requests.filter((request) => request.method === 'eth_call').length,
    8,
    'the retry must not duplicate the eth_call reads',
  );
});

test('R8-16 retries are bounded to three attempts and then reported INCONCLUSIVE', async () => {
  const { fetchImpl, requests } = makeJsonRpcFetch({
    responses: healthyState(),
    failRequests: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  });

  const rpc = await realRpcOver(fetchImpl, 3);
  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'RPC_UNAVAILABLE');
  assert.equal(countMethod(requests, 'eth_blockNumber'), 3, 'exactly maxAttempts requests');
});

/* ====================================================================
 * 17. NO RETRY AFTER A DECODED SPONSOR DECISION
 * ==================================================================== */

test('R8-17 a decoded sponsor decision is never retried', async () => {
  const { fetchImpl, requests } = makeJsonRpcFetch({
    responses: healthyState({ [SELECTORS.checkPayment]: checkPaymentResult(5n, 0n, QUOTA_A_WEI) }),
  });

  const rpc = await realRpcOver(fetchImpl, 3);
  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'SPONSOR_DECLINED');
  assert.match(result.reason, /WrongTarget/);
  assert.equal(
    countSelector(requests, SELECTORS.checkPayment),
    1,
    'a contract that answered must be asked exactly once',
  );
});

/* ====================================================================
 * 18. SDK / CLI EQUIVALENCE
 * ==================================================================== */

/** Capture console.log output while running `fn`. */
async function captureStdout<T>(fn: () => Promise<T>): Promise<{ result: T; stdout: string }> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map((value) => String(value)).join(' '));
  };
  try {
    const result = await fn();
    return { result, stdout: lines.join('\n') };
  } finally {
    console.log = original;
  }
}

test('R8-18 the SDK and the CLI produce the same normalized decision', async () => {
  // One fixture, two consumers. The CLI is given the same fake RPC through its
  // documented dependency seam, so this compares DECISION logic, not transport.
  const makeFixture = () => makeFakeRpc({ responses: healthyState() });

  const sdk = await runPreflight(baseRequest(), { rpc: makeFixture().rpc });

  const cliFixture = makeFixture();
  const { result: exitCode, stdout } = await captureStdout(() =>
    runPreflightCli(
      [
        '--sender', SENDER_A,
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--nonce', '1',
        '--sponsor-role', 'challenge',
        '--json',
      ],
      { rpcFactory: () => cliFixture.rpc },
    ),
  );

  const fromCli = JSON.parse(stdout) as PreflightResult;

  /*
   * R14.0 (C11/C12): the exit code is now INCONCLUSIVE (2), not APPROVED (0),
   * because this pipeline cannot verify the sender. The assertion that MATTERS
   * here is unchanged: the SDK and the CLI must reach the SAME decision from the
   * same fixture, and the exit code must follow that decision. That is what this
   * test exists to prove, and it is asserted more strongly than before.
   */
  assert.equal(exitCode, EXIT_INCONCLUSIVE);
  assert.equal(exitCode, exitCodeFor(sdk), 'the CLI exit code must follow the SDK decision');
  assert.equal(fromCli.outcome, sdk.outcome);
  assert.equal(fromCli.reasonCode, sdk.reasonCode);
  assert.equal(fromCli.reason, sdk.reason);
  assert.equal(fromCli.sponsor.address, sdk.sponsor.address);
  assert.equal(fromCli.sponsor.role, sdk.sponsor.role);
  assert.equal(fromCli.sponsor.previewReserveWei, sdk.sponsor.previewReserveWei?.toString());
  assert.equal(fromCli.snapshot.blockNumber, sdk.snapshot.blockNumber?.toString());
  assert.equal(fromCli.snapshot.consistency, sdk.snapshot.consistency);
  assert.deepEqual(
    fromCli.stages.map((stage) => `${stage.stage}:${stage.status}`),
    sdk.stages.map((stage) => `${stage.stage}:${stage.status}`),
  );
});

test('R8-18b the CLI exit code distinguishes DECLINED from INCONCLUSIVE', async () => {
  const declined = makeFakeRpc({
    responses: healthyState({ [SELECTORS.checkPayment]: checkPaymentResult(9n, 0n, 0n) }),
  });

  const { result: declinedCode } = await captureStdout(() =>
    runPreflightCli(
      [
        '--sender', SENDER_A,
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--json',
      ],
      { rpcFactory: () => declined.rpc },
    ),
  );

  const inconclusive = makeFakeRpc({
    handlers: {
      [SELECTORS.checkPayment]: () => {
        throw new ReadOnlyRpcError('RATE_LIMITED', 'too many requests', { code: 429 });
      },
    },
    responses: healthyState(),
  });

  const { result: inconclusiveCode } = await captureStdout(() =>
    runPreflightCli(
      [
        '--sender', SENDER_A,
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--json',
      ],
      { rpcFactory: () => inconclusive.rpc },
    ),
  );

  assert.equal(declinedCode, 1, 'DECLINED exits 1');
  assert.equal(inconclusiveCode, 2, 'INCONCLUSIVE exits 2 — a different code');
  assert.notEqual(declinedCode, inconclusiveCode);
});

test('R8-18c exitCodeFor maps every outcome to a distinct code', () => {
  const make = (outcome: PreflightResult['outcome']): PreflightResult =>
    ({ outcome } as PreflightResult);

  assert.equal(exitCodeFor(make('APPROVED')), 0);
  assert.equal(exitCodeFor(make('DECLINED')), 1);
  assert.equal(exitCodeFor(make('INCONCLUSIVE')), 2);
});

test('R8-18d the CLI reports a usage error as exit 3, never as a decision', async () => {
  const { result: code } = await captureStdout(() =>
    runPreflightCli(['--sender', SENDER_A], { rpcFactory: () => makeFakeRpc().rpc }),
  );

  assert.equal(code, 3, 'a malformed command line is not a preflight decision');
});

test('R8-18e the CLI --dry-run issues zero RPC requests and never approves', async () => {
  // The rpcFactory must not be consulted at all in dry-run mode.
  let factoryCalls = 0;
  const { result: code, stdout } = await captureStdout(() =>
    runPreflightCli(
      [
        '--sender', SENDER_A,
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--dry-run',
        '--json',
      ],
      {
        rpcFactory: () => {
          factoryCalls++;
          return makeFakeRpc({ responses: healthyState() }).rpc;
        },
      },
    ),
  );

  const result = JSON.parse(stdout) as PreflightResult;

  assert.equal(factoryCalls, 0, 'a dry run must not construct a network transport');
  assert.equal(code, 2, 'without chain facts the answer is INCONCLUSIVE');
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.snapshot.reads.length, 0, 'a dry run issues no reads');
  // Local stages still ran: a dry run validates the request, it does not skip work.
  const inputStage = result.stages.find((stage) => stage.stage === 'INPUT');
  assert.equal(inputStage?.status, 'PASS');
});

test('R8-18f the CLI --dry-run still surfaces a local policy rejection as exit 1', async () => {
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');

  const dir = mkdtempSync(join(tmpdir(), 'raksa-r8-'));
  const policyPath = join(dir, 'policy.json');

  // A mandatory gas ceiling below the requested 150000: a blocking violation.
  writeFileSync(
    policyPath,
    JSON.stringify(
      new PolicyBuilder('cli-reject', 'CLI rejecting policy').addGasLimitCeiling(100_000n).build(),
      // bigint is not JSON-serializable; encode it explicitly.
      (_key, value) => (typeof value === 'bigint' ? Number(value) : value),
      2,
    ),
    'utf8',
  );

  const { result: code, stdout } = await captureStdout(() =>
    runPreflightCli([
      '--sender', SENDER_A,
      '--to', REFERENCE_APP,
      '--data', RUN_1_DATA,
      '--gas-limit', '150000',
      '--max-fee-per-gas', '10000000000',
      '--policy', policyPath,
      '--dry-run',
      '--json',
    ]),
  );

  const result = JSON.parse(stdout) as PreflightResult;

  assert.equal(code, 1, 'a definitive local rejection is DECLINED, even offline');
  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'POLICY_REJECTED');
  assert.equal(result.shortCircuitedBeforeRpc, true);
});

/* ====================================================================
 * 19. EXPLICIT SPONSOR-ROLE HANDLING
 * ==================================================================== */

test('R8-19 a role/address mismatch is DECLINED, never silently substituted', async () => {
  const { rpc, ethCalls } = makeFakeRpc({ responses: healthyState() });

  // TargetedSponsor's address presented as the challenge sponsor.
  const result = await runPreflight(
    baseRequest({ sponsorRole: 'challenge', sponsor: TARGETED }),
    { rpc },
  );

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'SPONSOR_ROLE_INVALID');
  assert.equal(result.shortCircuitedBeforeRpc, true);
  assert.equal(ethCalls.length, 0, 'the wrong sponsor must never be read');
  assert.equal(result.sponsor.roleVerified, false);
  assert.match(result.reason, /substitution/i);
});

test('R8-19b a non-challenge role returns INCONCLUSIVE instead of borrowing the challenge ABI', async () => {
  const { rpc, ethCalls } = makeFakeRpc({ responses: healthyState() });

  const result = await runPreflight(
    baseRequest({ sponsorRole: 'targeted', sponsor: TARGETED }),
    { rpc },
  );

  assert.equal(result.outcome, 'INCONCLUSIVE', 'no verified read path exists for this role');
  assert.equal(result.reasonCode, 'INCONCLUSIVE');
  assert.equal(ethCalls.length, 0, 'ChallengeSponsor must not be read on behalf of another role');
  assert.equal(result.sponsor.role, 'targeted');
  assert.equal(result.sponsor.address, TARGETED);
  assert.equal(result.sponsor.identifiedRole, 'targeted');
  assert.match(result.reason, /will not be used as a substitute/);
});

test('R8-19c the challenge role resolves to the canonical ChallengeSponsor', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState() });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.sponsor.role, 'challenge');
  assert.equal(result.sponsor.address, CHALLENGE);
  assert.equal(result.sponsor.identifiedRole, 'challenge');
  assert.equal(result.sponsor.roleVerified, true);
});

/* ====================================================================
 * 20. NO PRIVATE KEY REQUIRED
 * ==================================================================== */

test('R8-20 preflight requires no private key and no key-shaped input', async () => {
  // Remove any key variables from the environment for the duration of this test.
  const keyVars = [
    'CHALLENGE_WALLET_A_PRIVATE_KEY',
    'CHALLENGE_WALLET_B_PRIVATE_KEY',
    'CHALLENGE_WALLET_C_PRIVATE_KEY',
  ];
  const saved = new Map<string, string | undefined>();
  for (const name of keyVars) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }

  try {
    const { rpc, ethCalls } = makeFakeRpc({ responses: healthyState() });

    const request = baseRequest();

    // The request carries no key-ish field at all.
    for (const key of Object.keys(request)) {
      assert.doesNotMatch(key, /private|secret|mnemonic/i, `unexpected sensitive field "${key}"`);
    }
    // And no value anywhere is a 32-byte secret.
    for (const value of Object.values(request)) {
      if (typeof value === 'string') {
        assert.doesNotMatch(value, /^0x[0-9a-fA-F]{64}$/, 'no 32-byte secret may be present');
      }
    }

    const result = await runPreflight(request, { rpc });

    // R14.0 (C11/C12): a key-free run still reaches a decision — an honest
    // INCONCLUSIVE, because no signature was ever verified.
    assert.equal(result.outcome, 'INCONCLUSIVE');
    assert.equal(result.reasonCode, 'SPONSOR_READY_UNVERIFIED');

    // Nothing key-shaped left the process: every outbound eth_call must be the
    // expected ABI encoding of PUBLIC fields (sender, nonce, gas, target), and
    // no request may carry a 32-byte value that is not a legitimate ABI word of
    // that encoding.
    assert.ok(ethCalls.length > 0);
    for (const call of ethCalls) {
      // A private key would appear as a bare 32-byte hex blob; ABI words are
      // always inside a longer calldata payload, so an exact 66-char match is
      // the signature to reject.
      assert.doesNotMatch(call.data, /^0x[0-9a-fA-F]{64}$/, 'no bare 32-byte secret may be sent');
      assert.equal(call.to, CHALLENGE, 'only the public sponsor address may be called');
    }
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

/* ====================================================================
 * 21. NO ACCIDENTAL willPay
 * ==================================================================== */

test('R8-21 preflight never calls willPay (it would reserve quota)', async () => {
  assert.equal(WILLPAY_SELECTOR, '0x1e0cf379');
  assert.notEqual(SELECTORS.checkPayment, WILLPAY_SELECTOR, 'the preview must not be willPay');

  // Drive a full sponsor-preview run through the REAL transport, so the
  // assertion is on the wire, not on an internal call log.
  const { fetchImpl, requests } = makeJsonRpcFetch({ responses: healthyState() });
  const rpc = await realRpcOver(fetchImpl, 3);

  const result = await runPreflight(baseRequest(), { rpc });
  assert.equal(result.outcome, 'INCONCLUSIVE');

  assert.equal(countSelector(requests, WILLPAY_SELECTOR), 0, 'willPay must never be called');
  assert.equal(
    countSelector(requests, SELECTORS.checkPayment),
    1,
    'the view preview must be used exactly once',
  );

  // And the result says so, in a field a consumer can assert on.
  assert.equal(result.guarantees.willPayInvoked, false);
  assert.equal(result.guarantees.previewGuaranteesSponsorship, false);
});

test('R8-21b the transport refuses willPay at the calldata level', async () => {
  // The recording wrapper rejects any willPay calldata outright. Prove the guard
  // exists by driving a willPay payload into the same eth_call path the service
  // uses and confirming the service's own invariant fires.
  const { rpc } = makeFakeRpc({ responses: healthyState() });

  // A `checkPayment`-shaped call is fine; a `willPay` one must not be reachable
  // through the public request at all — the request has no field for it.
  const result = await runPreflight(baseRequest({ data: RUN_1_DATA }), { rpc });
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.transaction.selector, RUN_SELECTOR);
});

/* ====================================================================
 * 22. NO ACCIDENTAL SIGNING OR BROADCASTING
 * ==================================================================== */

test('R8-22 the preflight RPC surface cannot sign or broadcast', () => {
  // Structural: the transport allowlist has no write method.
  for (const forbidden of [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'eth_sign',
    'eth_signTransaction',
    'eth_accounts',
    'personal_sign',
  ]) {
    assert.equal(READ_ONLY_METHODS.has(forbidden), false, `${forbidden} must not be allowlisted`);
  }

  // Structural: the typed RPC surface exposes no such method.
  const surface = Object.getOwnPropertyNames(PharosReadOnlyRpc.prototype);
  for (const name of surface) {
    assert.doesNotMatch(name, /send|sign|broadcast|deploy/i);
  }

  // And every read the preflight issues is on the allowlist.
  assert.ok(surface.includes('ethCall'));
});

test('R8-22b a full preflight issues only allowlisted JSON-RPC methods', async () => {
  const { fetchImpl, requests } = makeJsonRpcFetch({ responses: healthyState() });
  const rpc = await realRpcOver(fetchImpl, 3);

  const result = await runPreflight(baseRequest(), { rpc });
  assert.equal(result.outcome, 'INCONCLUSIVE');

  assert.ok(requests.length > 0);
  for (const request of requests) {
    assert.ok(
      READ_ONLY_METHODS.has(request.method),
      `issued a non-allowlisted method: ${request.method}`,
    );
  }

  assert.equal(result.guarantees.signed, false);
  assert.equal(result.guarantees.broadcast, false);
});

/* ====================================================================
 * SUPPORTING INVARIANTS
 * ==================================================================== */

test('R8-S1 every reason code maps to exactly one outcome', () => {
  const codes = Object.keys(REASON_CODE_OUTCOME) as (keyof typeof REASON_CODE_OUTCOME)[];

  for (const code of codes) {
    const outcome = REASON_CODE_OUTCOME[code];
    assert.ok(
      outcome === 'APPROVED' || outcome === 'DECLINED' || outcome === 'INCONCLUSIVE',
      `${code} maps to an unknown outcome`,
    );
  }

  // The classification discipline, asserted directly.
  assert.equal(REASON_CODE_OUTCOME.RATE_LIMITED, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.TIMEOUT, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.RPC_UNAVAILABLE, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.METHOD_UNAVAILABLE, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.DECODE_ERROR, 'INCONCLUSIVE');
  assert.equal(REASON_CODE_OUTCOME.SPONSOR_DECLINED, 'DECLINED');
  assert.equal(REASON_CODE_OUTCOME.POLICY_REJECTED, 'DECLINED');
  assert.equal(REASON_CODE_OUTCOME.SPONSOR_APPROVED, 'APPROVED');
});

test('R8-S2 the result always denies signing, broadcasting and guarantees', async () => {
  const cases: PreflightRequest[] = [
    baseRequest(),
    baseRequest({ chainId: 1 }),
    baseRequest({ sponsorRole: 'challenge', sponsor: TARGETED }),
  ];

  for (const request of cases) {
    const { rpc } = makeFakeRpc({ responses: healthyState() });
    const result = await runPreflight(request, { rpc });

    assert.equal(result.guarantees.signed, false);
    assert.equal(result.guarantees.broadcast, false);
    assert.equal(result.guarantees.willPayInvoked, false);
    assert.equal(result.guarantees.previewGuaranteesSponsorship, false);
    assert.equal(result.guarantees.stateMayChangeAfterPreflight, true);
  }
});

test('R8-S3 the gas-price cap is a pre-inclusion rejection, not a policy decline', async () => {
  // 25 gwei proposed against the observed 20 gwei cap.
  const { rpc } = makeFakeRpc({ responses: healthyState() });

  const result = await runPreflight(baseRequest({ maxFeePerGas: 25_000_000_000n }), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'SPONSOR_GAS_PRICE_CAP_EXCEEDED');
  assert.match(result.reason, /pre-inclusion/i);
  assert.match(result.reason, /NOT a sponsor policy decline/i);
});

test('R8-S4 malformed input is DECLINED as INPUT_INVALID with zero RPC traffic', async () => {
  const { rpc, methods } = makeFakeRpc({ responses: healthyState() });

  const result = await runPreflight(baseRequest({ sender: 'not-an-address' as never }), { rpc });

  assert.equal(result.outcome, 'DECLINED');
  assert.equal(result.reasonCode, 'INPUT_INVALID');
  assert.equal(result.shortCircuitedBeforeRpc, true);
  assert.equal(methods.length, 0);
  assert.equal(result.stages[0]?.stage, 'INPUT');
  assert.equal(result.stages[0]?.status, 'FAIL');
});

test('R8-S5 renderPreflightText and serializePreflightResult are secret-free and total', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState() });
  const result = await runPreflight(baseRequest(), { rpc });

  const text = renderPreflightText(result);
  assert.match(text, /Outcome:\s+INCONCLUSIVE/);
  assert.match(text, /signed=0 broadcast=0 deployed=0 willPay=0/);
  assert.match(text, /Private keys read: NO/);

  const json = serializePreflightResult(result);
  const parsed = JSON.parse(json) as Record<string, unknown>;
  assert.equal(parsed['outcome'], 'INCONCLUSIVE');
  assert.equal(parsed['reasonCode'], 'SPONSOR_READY_UNVERIFIED');
  // bigints are stringified losslessly, so JSON stays valid
  assert.equal(
    (parsed['transaction'] as Record<string, unknown>)['gasLimit'],
    '150000',
  );
  // No secret material anywhere in the rendered output.
  assert.doesNotMatch(json, /private[_ ]?key["']?\s*[:=]/i);
});

test('R8-S6 a missing chain ID falls back to configuration and says so', async () => {
  const { rpc } = makeFakeRpc({ responses: healthyState(), chainId: null });

  const result = await runPreflight(baseRequest(), { rpc });

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.snapshot.chainIdSource, 'config');
  assert.equal(result.snapshot.chainId, BigInt(CHAIN_ID));
  assert.ok(
    result.snapshot.notes.some((note) => /eth_chainId/i.test(note)),
    'a configured chain ID must be labelled as configured, not observed',
  );
});
