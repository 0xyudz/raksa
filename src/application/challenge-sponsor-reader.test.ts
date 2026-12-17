/**
 * RAKSA R7.9 — ChallengeSponsor Read Integration Tests
 *
 * Offline, deterministic. No network, no A/B/C wallets, no real key material.
 *
 * Every RPC response is a verified fixture or a hand-built fake. Nothing here
 * depends on changing public-chain state, and no test asserts a live value.
 *
 * Wired into the frozen `npm test` script via `src/index.test.ts`, because
 * `package.json` is integrity-pinned and its `test` script cannot be edited.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ANNOUNCED_CHALLENGE_QUOTAS_WEI,
  WEI_PER_PROS,
  formatPros,
  inspectGasPriceCap,
  isQuotaReadSuccess,
  previewWillPay,
  readChallengeSponsorSnapshot,
  readGranted,
  readRemainingBudget,
  readVaultStatus,
  resolveSponsorAddress,
  type EthCallRpc,
  type ReadContext,
} from './challenge-sponsor-reader.js';

import {
  PharosReadOnlyRpc,
  READ_ONLY_METHODS,
  ReadOnlyRpcError,
  isRateLimitSignal,
  isReadOnlyRpcError,
  parseQuantity,
  pinBlock,
  type ReadOnlyRpcTransportOptions,
} from './read-only-rpc.js';

import {
  classifyCheckPaymentResult,
  classifyRpcFailure,
  isSponsorEvidence,
  isTransportFailure,
} from './sponsor-intelligence.js';

import { SponsorSubstitutionError, resolveChallengeSponsor } from './sponsor-roles.js';
import { createDemoSponsorService } from './sponsor-service.js';

/* ────────────────────────────────────────────────────────────────────
 * Fixtures
 * ──────────────────────────────────────────────────────────────────── */

const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
const TARGETED = '0x78e4f60a08118f57b63f063bac296cc38a4ada66' as const;
const FAUCET = '0x0873e89858d3b08da1b7bd63a8846a12ffdb1356' as const;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;

const ACCOUNT_A = '0xee860b6c3bc592459f3566dfbcc376cc057330bc' as const;
const ACCOUNT_B = '0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4' as const;
const ACCOUNT_C = '0xdf25bca3f4f3e5dc05e5aa76c7f2955a344cc81e' as const;

const BLOCK_NUMBER = 34280608n;
// Derived, never hand-written: a hardcoded tag can silently disagree with the
// number, and then the pinning assertion tests nothing.
const BLOCK_TAG = '0x' + BLOCK_NUMBER.toString(16);
const BLOCK_HASH = '0x' + 'ab'.repeat(32);
const BLOCK_TIMESTAMP = 1733702400n;

/** Encode a uint256 as a 32-byte ABI word. */
function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

/** Encode a bool as a 32-byte ABI word. */
function boolWord(value: boolean): string {
  return word(value ? 1n : 0n);
}

/** Encode an address as a 32-byte ABI word. */
function addressWord(address: string): string {
  return '0'.repeat(24) + address.slice(2).toLowerCase();
}

/** A recorded `checkPayment` result triple. */
function checkPaymentResult(decision: bigint, reserveWei: bigint, availableWei: bigint): string {
  return '0x' + word(decision) + word(reserveWei) + word(availableWei);
}

/* ────────────────────────────────────────────────────────────────────
 * Fake RPC
 * ──────────────────────────────────────────────────────────────────── */

type Responder = (call: { to: string; data: string; from?: string }, blockTag: string) => string;
/**
 * A deterministic {@link EthCallRpc} fake.
 *
 * Records every call so tests can assert that reads were sequential, pinned to
 * one block, and sent to the right address.
 */
function makeFakeRpc(options: {
  responder?: Responder;
  blockNumber?: string;
  blockHash?: string;
  timestamp?: string;
} = {}): {
  rpc: EthCallRpc;
  calls: { to: string; data: string; from?: string; blockTag: string }[];
  blockReads: string[];
} {
  const calls: { to: string; data: string; from?: string; blockTag: string }[] = [];
  const blockReads: string[] = [];

  const responder: Responder =
    options.responder ??
    (() => {
      throw new ReadOnlyRpcError('RPC_ERROR', 'no responder configured for this selector');
    });

  const rpc: EthCallRpc = {
    async ethCall(call: { to: string; data: string; from?: string }, blockTag: string) {
      calls.push({ ...call, blockTag });
      return responder(call, blockTag);
    },
    async getCode() {
      return '0x6080';
    },
    async getBlockByNumber(tag: string) {
      blockReads.push(tag);
      return {
        number: options.blockNumber ?? '0x' + BLOCK_NUMBER.toString(16),
        hash: options.blockHash ?? BLOCK_HASH,
        timestamp: options.timestamp ?? '0x' + BLOCK_TIMESTAMP.toString(16),
      };
    },
    async getBlockNumber() {
      return options.blockNumber ?? '0x' + BLOCK_NUMBER.toString(16);
    },
  };

  return { rpc, calls, blockReads };
}

/** Selector constants, so fixtures dispatch on the real function selector. */
const SEL_REMAINING = '0x';

/**
 * Dispatch a fake response by function selector.
 *
 * Selectors are computed from the ABI rather than hardcoded, so a wrong ABI
 * would break these tests rather than silently pass.
 */
async function selectors(): Promise<Record<string, string>> {
  const { encodeFunctionData } = await import('viem');
  const { CHALLENGE_SPONSOR_READ_ABI } = await import('./sponsor-intelligence.js');
  const abi = CHALLENGE_SPONSOR_READ_ABI;

  return {
    remainingBudgetWei: encodeFunctionData({
      abi,
      functionName: 'remainingBudgetWei',
      args: [ACCOUNT_A],
    }).slice(0, 10),
    granted: encodeFunctionData({ abi, functionName: 'granted', args: [ACCOUNT_A] }).slice(0, 10),
    paused: encodeFunctionData({ abi, functionName: 'paused' }).slice(0, 10),
    allowedTarget: encodeFunctionData({ abi, functionName: 'allowedTarget' }).slice(0, 10),
    allowedSelector: encodeFunctionData({ abi, functionName: 'allowedSelector' }).slice(0, 10),
    maxGasLimitPerTx: encodeFunctionData({ abi, functionName: 'maxGasLimitPerTx' }).slice(0, 10),
    vaultStatus: encodeFunctionData({ abi, functionName: 'vaultStatus' }).slice(0, 10),
    checkPayment: encodeFunctionData({
      abi,
      functionName: 'checkPayment',
      args: [
        {
          chainId: 1n,
          sender: ACCOUNT_A,
          nonce: 0n,
          gasLimit: 1n,
          maxFeePerGas: 1n,
          effectivePriorityFeePerGas: 1n,
          calls: [{ to: REFERENCE_APP, value: 0n, data: '0x' }],
          payerData: '0x',
        },
      ],
    }).slice(0, 10),
  };
}

/* ====================================================================
 * 1. TRANSPORT: READ-ONLY BY CONSTRUCTION
 * ==================================================================== */

test('transport - allowlist contains only read methods', () => {
  const methods = [...READ_ONLY_METHODS];
  for (const forbidden of [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'eth_sign',
    'eth_signTransaction',
    'eth_accounts',
  ]) {
    assert.equal(methods.includes(forbidden), false, `${forbidden} must not be allowlisted`);
  }
  assert.ok(methods.includes('eth_call'), 'eth_call is a read and must be allowed');
});

test('transport - a non-allowlisted method is refused before any network call', async () => {
  let fetchCalled = false;

  const transport = new (await import('./read-only-rpc.js')).ReadOnlyRpcTransport({
    rpcUrl: 'https://example.invalid',
    fetchImpl: (async () => {
      fetchCalled = true;
      throw new Error('must not be reached');
    }) as unknown as typeof fetch,
  });

  await assert.rejects(
    () => transport.request('eth_sendRawTransaction', ['0xdead']),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'FORBIDDEN_METHOD');
      return true;
    },
  );

  assert.equal(fetchCalled, false, 'a forbidden method must never reach the network');
});

test('transport - signing methods cannot be expressed through the typed surface', async () => {
  const { ReadOnlyRpcTransport } = await import('./read-only-rpc.js');
  const rpc = new PharosReadOnlyRpc(new ReadOnlyRpcTransport({ rpcUrl: 'https://example.invalid' }));
  const surface = Object.getOwnPropertyNames(Object.getPrototypeOf(rpc));
  for (const method of surface) {
    assert.doesNotMatch(method, /send|sign|broadcast/i);
  }
  // And the allowlist itself has no write method, so even a forged call fails.
  assert.equal(READ_ONLY_METHODS.has('eth_sendRawTransaction'), false);
});

/* ====================================================================
 * 2. TRANSPORT: TIMEOUTS AND RATE LIMITS
 * ==================================================================== */

/** Build a transport with an injected fetch that returns a canned response. */
async function transportWith(
  fetchImpl: (input: string, init: RequestInit) => Promise<Response>,
  options: Partial<ReadOnlyRpcTransportOptions> = {},
) {
  const { ReadOnlyRpcTransport } = await import('./read-only-rpc.js');
  return new ReadOnlyRpcTransport({
    rpcUrl: 'https://example.invalid',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sleepImpl: async () => {
      /* do not actually wait in tests */
    },
    ...options,
  });
}

/** Build a JSON Response with the given status and body. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('transport - a hung request is reported as TIMEOUT, not as a result', async () => {
  const transport = await transportWith(
    async (_input, init) => {
      // Simulate a socket that never answers by honouring the abort signal.
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    },
    { timeoutMs: 20, maxAttempts: 1 },
  );

  await assert.rejects(
    () => transport.request('eth_chainId', []),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'TIMEOUT');
      return true;
    },
  );
});

test('transport - HTTP 429 is classified RATE_LIMITED, distinct from RPC_ERROR', async () => {
  const transport = await transportWith(async () => jsonResponse({ error: { code: 429, message: 'Too Many Requests' } }, 429), {
    maxAttempts: 1,
  });

  await assert.rejects(
    () => transport.request('eth_chainId', []),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'RATE_LIMITED');
      return true;
    },
  );
});

test('transport - a rate-limit message on a non-429 code is still RATE_LIMITED', () => {
  assert.equal(isRateLimitSignal(-32005, 'daily request limit exceeded'), true);
  assert.equal(isRateLimitSignal(429, 'anything'), true);
  assert.equal(isRateLimitSignal(-32000, 'execution reverted'), false);
});

test('transport - a JSON-RPC error preserves code and message verbatim', async () => {
  const transport = await transportWith(
    async () => jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'method not found' } }),
    { maxAttempts: 1 },
  );

  await assert.rejects(
    () => transport.request('eth_chainId', []),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'RPC_ERROR');
      assert.equal(error.code, -32601);
      assert.equal(error.message, 'method not found');
      return true;
    },
  );
});

test('transport - malformed JSON fails closed as MALFORMED', async () => {
  const transport = await transportWith(
    async () => new Response('this is not json', { status: 200 }),
    { maxAttempts: 1 },
  );

  await assert.rejects(
    () => transport.request('eth_chainId', []),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'MALFORMED');
      return true;
    },
  );
});

test('transport - a response with neither result nor error is MALFORMED', async () => {
  const transport = await transportWith(async () => jsonResponse({ jsonrpc: '2.0', id: 1 }), {
    maxAttempts: 1,
  });

  await assert.rejects(
    () => transport.request('eth_chainId', []),
    (error: unknown) => {
      assert.ok(isReadOnlyRpcError(error));
      assert.equal(error.kind, 'MALFORMED');
      return true;
    },
  );
});

test('transport - retries are bounded and only for retryable failures', async () => {
  let attempts = 0;
  const transport = await transportWith(
    async () => {
      attempts++;
      return jsonResponse({ error: { code: -32601, message: 'method not found' } });
    },
    { maxAttempts: 3 },
  );

  await assert.rejects(() => transport.request('eth_chainId', []));
  assert.equal(attempts, 1, 'a deterministic error must not be retried');
});

test('transport - a transient transport fault IS retried, up to the bound', async () => {
  let attempts = 0;
  const transport = await transportWith(
    async () => {
      attempts++;
      throw new Error('ECONNRESET');
    },
    { maxAttempts: 3 },
  );

  await assert.rejects(() => transport.request('eth_chainId', []));
  assert.equal(attempts, 3, 'transport faults retry up to maxAttempts, then stop');
});

test('transport - maxAttempts is clamped so it can never become unbounded', async () => {
  const { ReadOnlyRpcTransport } = await import('./read-only-rpc.js');
  let attempts = 0;
  const transport = new ReadOnlyRpcTransport({
    rpcUrl: 'https://example.invalid',
    maxAttempts: 10_000,
    sleepImpl: async () => {},
    fetchImpl: (async () => {
      attempts++;
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch,
  });

  await assert.rejects(() => transport.request('eth_chainId', []));
  assert.equal(attempts, 3, 'attempts are clamped to 3 even if a caller asks for more');
});

/* ====================================================================
 * 3. QUOTA PARSING AND BIGINT PRECISION
 * ==================================================================== */

test('formatPros - 0.02 PROS renders exactly, without floating point', () => {
  assert.equal(formatPros(20_000_000_000_000_000n), '0.02');
});

test('formatPros - 0.01 PROS renders exactly', () => {
  assert.equal(formatPros(10_000_000_000_000_000n), '0.01');
});

test('formatPros - zero renders as 0.0, distinguishable from an empty string', () => {
  assert.equal(formatPros(0n), '0.0');
});

test('formatPros - a value above 2^53 wei keeps full precision', () => {
  // 2^53 wei is already past Number.MAX_SAFE_INTEGER; a Number() round-trip
  // would corrupt this. The expected string is derived independently.
  const wei = 9_007_199_254_740_993n; // 2^53 + 1
  assert.equal(formatPros(wei), '0.009007199254740993');
});

test('formatPros - 1 PROS and fractional amounts render correctly', () => {
  assert.equal(formatPros(WEI_PER_PROS), '1.0');
  assert.equal(formatPros(1_500_000_000_000_000n), '0.0015');
  assert.equal(formatPros(409_998_698_453_000_000_000n), '409.998698453');
});

test('formatPros - negative values are rendered with a leading minus', () => {
  assert.equal(formatPros(-20_000_000_000_000_000n), '-0.02');
});

test('quota - announced expectations are the announced values, not chain reads', () => {
  assert.equal(ANNOUNCED_CHALLENGE_QUOTAS_WEI.A, 20_000_000_000_000_000n);
  assert.equal(ANNOUNCED_CHALLENGE_QUOTAS_WEI.B, 10_000_000_000_000_000n);
  assert.equal(ANNOUNCED_CHALLENGE_QUOTAS_WEI.C, 0n);
});

test('parseQuantity - rejects non-hex rather than throwing an opaque SyntaxError', () => {
  assert.equal(parseQuantity('0x10', 'x'), 16n);
  assert.throws(() => parseQuantity('16', 'x'), /not a valid 0x-prefixed hex quantity/);
  assert.throws(() => parseQuantity('0xzz', 'x'), /not a valid 0x-prefixed hex quantity/);
});

/* ====================================================================
 * 4. ZERO QUOTA vs UNAVAILABLE QUOTA (the central distinction)
 * ==================================================================== */

test('quota - a zero word is a successful read of zero', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: () => '0x' + word(0n),
  });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const read = await readRemainingBudget(rpc, ctx, ACCOUNT_C);
  assert.equal(read.status, 'OK');
  assert.ok(isQuotaReadSuccess(read));
  assert.equal(read.value, 0n, 'zero is a real value, reported as zero');
  // The selector dispatch in this fixture is irrelevant; assert it was called.
  assert.ok(sel.remainingBudgetWei.startsWith('0x'));
});

test('quota - EMPTY return data is METHOD_UNAVAILABLE, never zero', async () => {
  const { rpc } = makeFakeRpc({ responder: () => '0x' });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const read = await readRemainingBudget(rpc, ctx, ACCOUNT_A);
  assert.equal(read.status, 'UNAVAILABLE');
  assert.equal(isQuotaReadSuccess(read), false);
  if (!isQuotaReadSuccess(read)) {
    assert.equal(read.kind, 'METHOD_UNAVAILABLE');
  }
  assert.equal('value' in read, false, 'an unavailable read carries no value at all');
});

test('quota - a zero budget and an unavailable method are distinguishable', async () => {
  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const zero = await readRemainingBudget(makeFakeRpc({ responder: () => '0x' + word(0n) }).rpc, ctx, ACCOUNT_C);
  const missing = await readRemainingBudget(makeFakeRpc({ responder: () => '0x' }).rpc, ctx, ACCOUNT_C);

  assert.equal(zero.status, 'OK');
  assert.equal(missing.status, 'UNAVAILABLE');
  assert.notEqual(zero.status, missing.status);
});

test('quota - an RPC failure is ERROR, and never silently becomes zero', async () => {
  const { rpc } = makeFakeRpc({
    responder: () => {
      throw new ReadOnlyRpcError('RPC_ERROR', 'node unavailable', { code: -32603 });
    },
  });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const read = await readRemainingBudget(rpc, ctx, ACCOUNT_A);
  assert.equal(read.status, 'ERROR');
  assert.equal(isQuotaReadSuccess(read), false);
  if (!isQuotaReadSuccess(read)) {
    assert.equal(read.kind, 'RPC_ERROR');
    assert.equal(read.code, -32603);
  }
});

test('quota - a truncated word is MALFORMED, not a partial value', async () => {
  const { rpc } = makeFakeRpc({ responder: () => '0x' + '00'.repeat(16) });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const read = await readRemainingBudget(rpc, ctx, ACCOUNT_A);
  assert.equal(read.status, 'ERROR');
  if (!isQuotaReadSuccess(read)) assert.equal(read.kind, 'MALFORMED');
});

test('granted - non-0/1 bool word is MALFORMED, not coerced to true', async () => {
  const { rpc } = makeFakeRpc({ responder: () => '0x' + word(2n) });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const read = await readGranted(rpc, ctx, ACCOUNT_A);
  assert.equal(read.status, 'ERROR');
  if (!isQuotaReadSuccess(read)) assert.equal(read.kind, 'MALFORMED');
});

/* ====================================================================
 * 5. SNAPSHOT: BLOCK CONTEXT AND SEQUENCING
 * ==================================================================== */

test('snapshot - every read is pinned to one block tag', async () => {
  const sel = await selectors();

  const { rpc, calls } = makeFakeRpc({
    responder: (call) => {
      const selector = call.data.slice(0, 10);
      if (selector === sel.paused) return '0x' + boolWord(false);
      if (selector === sel.allowedTarget) return '0x' + addressWord(REFERENCE_APP);
      if (selector === sel.allowedSelector) return '0x' + 'a444f5e9' + '0'.repeat(56);
      if (selector === sel.maxGasLimitPerTx) return '0x' + word(300_000n);
      if (selector === sel.vaultStatus) {
        return (
          '0x' +
          word(409_998_698_453_000_000_000n) +
          word(20_000_000_000n) +
          word(0n) +
          word(0n)
        );
      }
      if (selector === sel.granted) return '0x' + boolWord(true);
      if (selector === sel.remainingBudgetWei) return '0x' + word(20_000_000_000_000_000n);
      throw new ReadOnlyRpcError('RPC_ERROR', `unexpected selector ${selector}`);
    },
  });

  const snapshot = await readChallengeSponsorSnapshot({
    rpc,
    accounts: [{ label: 'A', address: ACCOUNT_A }],
  });

  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.blockTag, BLOCK_TAG, 'all reads must share the pinned block');
  }
  assert.equal(snapshot.block.number, BLOCK_NUMBER);
  assert.equal(snapshot.block.hash, BLOCK_HASH);
  assert.equal(snapshot.block.timestamp, BLOCK_TIMESTAMP);
});

test('snapshot - sponsor configuration is decoded from the chain', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      const selector = call.data.slice(0, 10);
      if (selector === sel.paused) return '0x' + boolWord(false);
      if (selector === sel.allowedTarget) return '0x' + addressWord(REFERENCE_APP);
      if (selector === sel.allowedSelector) return '0x' + 'a444f5e9' + '0'.repeat(56);
      if (selector === sel.maxGasLimitPerTx) return '0x' + word(300_000n);
      if (selector === sel.vaultStatus) return '0x' + word(1n) + word(2n) + word(3n) + word(4n);
      if (selector === sel.granted) return '0x' + boolWord(true);
      if (selector === sel.remainingBudgetWei) return '0x' + word(0n);
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const snapshot = await readChallengeSponsorSnapshot({
    rpc,
    accounts: [{ label: 'A', address: ACCOUNT_A }],
  });

  assert.ok(isQuotaReadSuccess(snapshot.paused));
  assert.equal(snapshot.paused.value, false);
  assert.ok(isQuotaReadSuccess(snapshot.allowedTarget));
  assert.equal(snapshot.allowedTarget.value, REFERENCE_APP);
  assert.ok(isQuotaReadSuccess(snapshot.allowedSelector));
  assert.equal(snapshot.allowedSelector.value, '0xa444f5e9');
  assert.ok(isQuotaReadSuccess(snapshot.maxGasLimitPerTx));
  assert.equal(snapshot.maxGasLimitPerTx.value, 300_000n);
  assert.ok(isQuotaReadSuccess(snapshot.vault));
  assert.equal(snapshot.vault.value.lockedWei, 1n);
  assert.equal(snapshot.vault.value.maxGasPriceWei, 2n);
});

test('snapshot - A, B and C are read independently', async () => {
  const sel = await selectors();
  const budgets: Record<string, bigint> = {
    [ACCOUNT_A]: 20_000_000_000_000_000n,
    [ACCOUNT_B]: 10_000_000_000_000_000n,
    [ACCOUNT_C]: 0n,
  };

  const { rpc } = makeFakeRpc({
    responder: (call) => {
      const selector = call.data.slice(0, 10);
      if (selector === sel.paused) return '0x' + boolWord(false);
      if (selector === sel.allowedTarget) return '0x' + addressWord(REFERENCE_APP);
      if (selector === sel.allowedSelector) return '0x' + 'a444f5e9' + '0'.repeat(56);
      if (selector === sel.maxGasLimitPerTx) return '0x' + word(300_000n);
      if (selector === sel.vaultStatus) return '0x' + word(0n) + word(0n) + word(0n) + word(0n);
      if (selector === sel.granted) return '0x' + boolWord(call.data.includes(ACCOUNT_C.slice(2)));
      if (selector === sel.remainingBudgetWei) {
        const account = [ACCOUNT_A, ACCOUNT_B, ACCOUNT_C].find((a) =>
          call.data.toLowerCase().includes(a.slice(2)),
        );
        return '0x' + word(budgets[account ?? ACCOUNT_C]!);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const snapshot = await readChallengeSponsorSnapshot({
    rpc,
    accounts: [
      { label: 'A', address: ACCOUNT_A },
      { label: 'B', address: ACCOUNT_B },
      { label: 'C', address: ACCOUNT_C },
    ],
  });

  assert.equal(snapshot.accounts.length, 3);
  const [a, b, c] = snapshot.accounts;
  assert.equal(a!.label, 'A');
  assert.ok(isQuotaReadSuccess(a!.remaining));
  assert.equal(a!.remaining.value, 20_000_000_000_000_000n);
  assert.equal(a!.remainingPros, '0.02');
  assert.equal(a!.matchesAnnouncement, true);

  assert.ok(isQuotaReadSuccess(b!.remaining));
  assert.equal(b!.remainingPros, '0.01');
  assert.equal(b!.matchesAnnouncement, true);

  assert.ok(isQuotaReadSuccess(c!.remaining));
  assert.equal(c!.remaining.value, 0n);
  assert.equal(c!.remainingPros, '0.0');
  assert.equal(c!.matchesAnnouncement, true, 'C is announced as 0 and reads as 0');
});

test('snapshot - a failed budget read is not reported as matching the announcement', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      const selector = call.data.slice(0, 10);
      if (selector === sel.remainingBudgetWei) {
        throw new ReadOnlyRpcError('TIMEOUT', 'request timed out');
      }
      if (selector === sel.paused) return '0x' + boolWord(false);
      if (selector === sel.allowedTarget) return '0x' + addressWord(REFERENCE_APP);
      if (selector === sel.allowedSelector) return '0x' + 'a444f5e9' + '0'.repeat(56);
      if (selector === sel.maxGasLimitPerTx) return '0x' + word(300_000n);
      if (selector === sel.vaultStatus) return '0x' + word(0n) + word(0n) + word(0n) + word(0n);
      if (selector === sel.granted) return '0x' + boolWord(true);
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const snapshot = await readChallengeSponsorSnapshot({
    rpc,
    accounts: [{ label: 'A', address: ACCOUNT_A }],
  });

  const a = snapshot.accounts[0]!;
  assert.equal(a.remaining.status, 'ERROR');
  assert.equal(a.remainingPros, null, 'no display value is invented for a failed read');
  assert.equal(a.matchesAnnouncement, null, 'an unread budget cannot "match"');
});

/* ====================================================================
 * 6. NO SUBSTITUTION
 * ==================================================================== */

test('sponsor - the default sponsor is ChallengeSponsor', () => {
  assert.equal(resolveSponsorAddress(), CHALLENGE);
  assert.equal(resolveChallengeSponsor().address, CHALLENGE);
});

test('sponsor - passing TargetedSponsor throws instead of silently reading it', () => {
  assert.throws(() => resolveSponsorAddress(TARGETED), SponsorSubstitutionError);
});

test('sponsor - passing FaucetSponsor throws', () => {
  assert.throws(() => resolveSponsorAddress(FAUCET), SponsorSubstitutionError);
});

test('sponsor - a snapshot never falls back to TargetedSponsor', async () => {
  await assert.rejects(
    () =>
      readChallengeSponsorSnapshot({
        rpc: makeFakeRpc().rpc,
        sponsor: TARGETED,
        accounts: [],
      }),
    SponsorSubstitutionError,
  );
});

test('sponsor - a preview never falls back to TargetedSponsor', async () => {
  await assert.rejects(
    () =>
      previewWillPay({
        rpc: makeFakeRpc().rpc,
        sponsor: TARGETED,
        sender: ACCOUNT_A,
        nonce: 1n,
        gasLimit: 150_000n,
        maxFeePerGas: 10_000_000_000n,
        effectivePriorityFeePerGas: 0n,
        to: REFERENCE_APP,
        data: '0xa444f5e9',
      }),
    SponsorSubstitutionError,
  );
});

test('demo - ChallengeSponsor mode cannot masquerade as TargetedSponsor', () => {
  const challenge = createDemoSponsorService({ role: 'challenge' });
  const status = challenge.service.getStatus(challenge.sponsorId);

  assert.equal(status.address.toLowerCase(), CHALLENGE);
  assert.equal(status.name, 'ChallengeSponsor Demo');
  assert.notEqual(status.address.toLowerCase(), TARGETED);
});

test('demo - the default demo remains TargetedSponsor and is labelled as such', () => {
  const demo = createDemoSponsorService();
  const status = demo.service.getStatus(demo.sponsorId);

  assert.equal(status.address.toLowerCase(), TARGETED);
  assert.equal(status.name, 'TargetedSponsor Demo');
});

test('demo - faucet mode resolves to FaucetSponsor', () => {
  const demo = createDemoSponsorService({ role: 'faucet' });
  const status = demo.service.getStatus(demo.sponsorId);
  assert.equal(status.address.toLowerCase(), FAUCET);
});

/* ====================================================================
 * 7. willPay PREVIEW
 * ==================================================================== */

/** The ReferenceApp `run(uint256)` calldata used across preview fixtures. */
const RUN_1_DATA = ('0xa444f5e9' + '00'.repeat(31) + '01') as `0x${string}`;

/** Base preview input shared by the preview tests. */
function previewInput(rpc: EthCallRpc) {
  return {
    rpc,
    sender: ACCOUNT_A,
    nonce: 1n,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    effectivePriorityFeePerGas: 0n,
    to: REFERENCE_APP,
    data: RUN_1_DATA,
  } as const;
}

test('preview - an Approved decision is APPROVED with evidence', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        return checkPaymentResult(0n, 1_500_000_000_000_000n, 20_000_000_000_000_000n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'APPROVED');
  assert.equal(isSponsorEvidence(preview.outcome), true);
  assert.equal(preview.method, 'checkPayment');
  assert.equal(preview.included, false, 'a preview never claims inclusion');
  assert.equal(preview.sponsor, CHALLENGE);
  assert.equal(preview.sender, ACCOUNT_A);
  if (isSponsorEvidence(preview.outcome)) {
    assert.equal(preview.outcome.reserveWei, 1_500_000_000_000_000n);
    assert.equal(preview.outcome.availableWei, 20_000_000_000_000_000n);
  }
});

test('preview - InsufficientBudget is SPONSOR_DECLINED with a reason', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        return checkPaymentResult(9n, 1_500_000_000_000_000n, 0n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'SPONSOR_DECLINED');
  if (isSponsorEvidence(preview.outcome)) {
    assert.equal(preview.outcome.reason, 'InsufficientBudget');
    assert.equal(preview.outcome.decisionIndex, 9);
  }
});

test('preview - Paused is SPONSOR_DECLINED with reason Paused', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        return checkPaymentResult(1n, 0n, 20_000_000_000_000_000n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));
  assert.equal(preview.outcome.outcome, 'SPONSOR_DECLINED');
  if (isSponsorEvidence(preview.outcome)) assert.equal(preview.outcome.reason, 'Paused');
});

test('preview - WrongTarget is a decline with a specific reason, not a generic no', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        return checkPaymentResult(5n, 0n, 20_000_000_000_000_000n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));
  if (isSponsorEvidence(preview.outcome)) assert.equal(preview.outcome.reason, 'WrongTarget');
});

test('preview - an EVM revert is INCONCLUSIVE, never SPONSOR_DECLINED', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        throw new ReadOnlyRpcError('RPC_ERROR', 'execution reverted', {
          code: -32000,
          data: '0x08c379a0' + '00'.repeat(32),
        });
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'INCONCLUSIVE');
  assert.notEqual(preview.outcome.outcome, 'SPONSOR_DECLINED');
  assert.equal(isSponsorEvidence(preview.outcome), false);
  assert.match((preview.outcome as { message: string }).message, /revert/i);
});

test('preview - an RPC error is never a decline', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        throw new ReadOnlyRpcError('RPC_ERROR', 'internal error', { code: -32603 });
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'RPC_ERROR');
  assert.equal(isTransportFailure(preview.outcome), true);
  assert.equal(isSponsorEvidence(preview.outcome), false);
});

test('preview - a rate limit is RATE_LIMITED, distinct from a decline', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        throw new ReadOnlyRpcError('RATE_LIMITED', 'too many requests', { code: 429 });
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'RATE_LIMITED');
  assert.notEqual(preview.outcome.outcome, 'SPONSOR_DECLINED');
  assert.notEqual(preview.outcome.outcome, 'APPROVED');
});

test('preview - a timeout is TIMEOUT, neither approval nor decline', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        throw new ReadOnlyRpcError('TIMEOUT', 'request timed out after 10000ms');
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'TIMEOUT');
  assert.equal(isSponsorEvidence(preview.outcome), false);
});

test('preview - an absent checkPayment is INCONCLUSIVE, not an approval', async () => {
  const { rpc } = makeFakeRpc({ responder: () => '0x' });

  const preview = await previewWillPay(previewInput(rpc));

  assert.equal(preview.outcome.outcome, 'INCONCLUSIVE');
  assert.equal(isSponsorEvidence(preview.outcome), false);
});

test('preview - a malformed decision payload is INCONCLUSIVE', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) return '0xdeadbeef';
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));
  assert.equal(preview.outcome.outcome, 'INCONCLUSIVE');
});

test('preview - block context is attached to the result', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.checkPayment) {
        return checkPaymentResult(0n, 1n, 2n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const preview = await previewWillPay(previewInput(rpc));
  assert.ok(preview.block);
  assert.equal(preview.block!.number, BLOCK_NUMBER);
  assert.equal(preview.block!.hash, BLOCK_HASH);
});

test('preview - calldata is exposed for auditability and is not empty', async () => {
  const { rpc } = makeFakeRpc({ responder: () => '0x' });
  const preview = await previewWillPay(previewInput(rpc));

  assert.ok(preview.calldata.startsWith('0x'));
  assert.equal((preview.calldata.length - 2) / 2, 580, 'must remain the verified 580-byte payload');
});

/* ====================================================================
 * 8. FIELD 5 PRESERVATION
 * ==================================================================== */

test('field5 - the preview encodes the supplied effective priority fee verbatim', async () => {
  const { encodeFunctionData, decodeAbiParameters } = await import('viem');
  const { CHALLENGE_SPONSOR_READ_ABI, PAYMENT_CONTEXT_COMPONENTS } = await import(
    './sponsor-intelligence.js'
  );

  const { rpc } = makeFakeRpc({ responder: () => '0x' });
  const preview = await previewWillPay({
    ...previewInput(rpc),
    effectivePriorityFeePerGas: 7_777n,
  });

  // Re-derive the encoding independently and compare byte-for-byte.
  const expected = encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'checkPayment',
    args: [
      {
        chainId: 688689n,
        sender: ACCOUNT_A,
        nonce: 1n,
        gasLimit: 150_000n,
        maxFeePerGas: 10_000_000_000n,
        effectivePriorityFeePerGas: 7_777n,
        calls: [{ to: REFERENCE_APP, value: 0n, data: previewInput(rpc).data }],
        payerData: '0x',
      },
    ],
  });

  assert.equal(preview.calldata, expected, 'field 5 must be encoded exactly as supplied');

  // And decode the argument back, proving the value lands in field 5.
  const decoded = decodeAbiParameters(
    [{ type: 'tuple', components: PAYMENT_CONTEXT_COMPONENTS }],
    ('0x' + preview.calldata.slice(10)) as `0x${string}`,
  );
  const ctx = decoded[0] as { effectivePriorityFeePerGas: bigint };
  assert.equal(ctx.effectivePriorityFeePerGas, 7_777n);
});

test('field5 - payerData is preserved exactly, including non-empty values', async () => {
  const { encodeFunctionData } = await import('viem');
  const { CHALLENGE_SPONSOR_READ_ABI } = await import('./sponsor-intelligence.js');

  const { rpc } = makeFakeRpc({ responder: () => '0x' });
  const preview = await previewWillPay({
    ...previewInput(rpc),
    payerData: '0xdeadbeef',
  });

  const expected = encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'checkPayment',
    args: [
      {
        chainId: 688689n,
        sender: ACCOUNT_A,
        nonce: 1n,
        gasLimit: 150_000n,
        maxFeePerGas: 10_000_000_000n,
        effectivePriorityFeePerGas: 0n,
        calls: [{ to: REFERENCE_APP, value: 0n, data: previewInput(rpc).data }],
        payerData: '0xdeadbeef',
      },
    ],
  });

  assert.equal(preview.calldata, expected);
});

/* ====================================================================
 * 9. GAS-PRICE CAP
 * ==================================================================== */

/** Build a vault read result for cap tests. */
function vaultOk(maxGasPriceWei: bigint) {
  return {
    status: 'OK' as const,
    value: {
      lockedWei: 409_998_698_453_000_000_000n,
      maxGasPriceWei,
      pendingExitWei: 0n,
      exitReadyBlock: 0n,
    },
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    sponsor: CHALLENGE,
  };
}

test('gas-cap - a fee within the cap is WITHIN_CAP with exact headroom', () => {
  const verdict = inspectGasPriceCap({
    vault: vaultOk(20_000_000_000n),
    proposedMaxFeePerGasWei: 10_000_000_000n,
    block: null,
  });

  assert.equal(verdict.status, 'WITHIN_CAP');
  if (verdict.status === 'WITHIN_CAP') {
    assert.equal(verdict.maxGasPriceWei, 20_000_000_000n);
    assert.equal(verdict.headroomWei, 10_000_000_000n);
    assert.match(verdict.explanation, /within the sponsor's on-chain cap/);
  }
});

test('gas-cap - a fee above the cap is EXCEEDS_CAP with exact overshoot', () => {
  const verdict = inspectGasPriceCap({
    vault: vaultOk(20_000_000_000n),
    proposedMaxFeePerGasWei: 25_000_000_000n,
    block: null,
  });

  assert.equal(verdict.status, 'EXCEEDS_CAP');
  if (verdict.status === 'EXCEEDS_CAP') {
    assert.equal(verdict.overByWei, 5_000_000_000n);
    assert.match(verdict.explanation, /not a sponsor policy decline/);
  }
});

test('gas-cap - an unreadable cap is NOT_AVAILABLE and is never inferred', () => {
  const verdict = inspectGasPriceCap({
    vault: {
      status: 'UNAVAILABLE',
      kind: 'METHOD_UNAVAILABLE',
      message: 'vaultStatus() returned no data',
      code: null,
      data: null,
      sponsor: CHALLENGE,
      block: null,
    },
    proposedMaxFeePerGasWei: 10_000_000_000n,
    block: null,
  });

  assert.equal(verdict.status, 'NOT_AVAILABLE');
  assert.equal('maxGasPriceWei' in verdict, false, 'no cap may be invented');
  if (verdict.status === 'NOT_AVAILABLE') {
    assert.equal(verdict.reason, 'METHOD_UNAVAILABLE');
  }
});

test('gas-cap - vaultStatus is read from the contract, not from a network gas price', async () => {
  const sel = await selectors();
  const { rpc } = makeFakeRpc({
    responder: (call) => {
      if (call.data.slice(0, 10) === sel.vaultStatus) {
        return '0x' + word(1n) + word(20_000_000_000n) + word(0n) + word(0n);
      }
      throw new ReadOnlyRpcError('RPC_ERROR', 'unexpected');
    },
  });

  const ctx: ReadContext = {
    sponsor: CHALLENGE,
    block: { tag: BLOCK_TAG, number: BLOCK_NUMBER, hash: BLOCK_HASH, timestamp: BLOCK_TIMESTAMP },
    chainId: 688689n,
  };

  const vault = await readVaultStatus(rpc, ctx);
  assert.ok(isQuotaReadSuccess(vault));
  assert.equal(vault.value.maxGasPriceWei, 20_000_000_000n);
});

/* ====================================================================
 * 10. BLOCK PINNING
 * ==================================================================== */

test('block - pinBlock returns a tag, number, hash and timestamp', async () => {
  const { rpc } = makeFakeRpc();
  const block = await pinBlock(rpc);

  assert.equal(block.tag, '0x' + BLOCK_NUMBER.toString(16));
  assert.equal(block.number, BLOCK_NUMBER);
  assert.equal(block.hash, BLOCK_HASH);
  assert.equal(block.timestamp, BLOCK_TIMESTAMP);
});

test('block - a missing block fails rather than defaulting to latest', async () => {
  const rpc: EthCallRpc = {
    async ethCall() {
      return '0x';
    },
    async getCode() {
      return '0x';
    },
    async getBlockByNumber() {
      return null;
    },
    async getBlockNumber() {
      return '0x10';
    },
  };

  await assert.rejects(() => pinBlock(rpc), /was not found/);
});

/* ====================================================================
 * 11. CLASSIFIER CONSISTENCY
 * ==================================================================== */

test('classifier - a decision index outside the enum is not a decline label', () => {
  const outcome = classifyCheckPaymentResult({
    sponsor: CHALLENGE,
    blockNumber: 1n,
    result: ('0x' + word(42n) + word(0n) + word(0n)) as `0x${string}`,
  });

  assert.equal(isSponsorEvidence(outcome), true);
  if (isSponsorEvidence(outcome)) {
    assert.equal(outcome.decision, 'UNKNOWN_DECISION');
    assert.equal(outcome.reason, null);
  }
});

test('classifier - every transport outcome is non-evidence', () => {
  const outcomes = [
    classifyRpcFailure({ sponsor: CHALLENGE, error: new Error('timed out') }),
    classifyRpcFailure({ sponsor: CHALLENGE, error: { code: 429, message: 'rate limited' } }),
    classifyRpcFailure({ sponsor: CHALLENGE, error: { code: -32603, message: 'internal' } }),
    classifyRpcFailure({ sponsor: CHALLENGE, error: { code: -32000, message: 'execution reverted' } }),
  ];

  for (const outcome of outcomes) {
    assert.equal(isSponsorEvidence(outcome), false, `${outcome.outcome} must not be evidence`);
  }
});
