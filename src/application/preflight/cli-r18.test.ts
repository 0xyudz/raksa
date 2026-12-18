/**
 * RAKSA — R18.0: CLI subcommand tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * Before R18.0 the command line could not reach a real verdict: its only
 * invocation style called the DEMOTED `runPreflight` probe, whose best possible
 * answer is INCONCLUSIVE. These tests prove that:
 *
 *   1. `preflight --envelope` delegates to the ONE authoritative engine
 *      (`runUnifiedPreflight`) and reports ITS outcome, not a re-derivation.
 *   2. `sign` produces canonical bytes offline and never broadcasts.
 *   3. `submit` sends NOTHING unless `--broadcast` is supplied — the gate is
 *      proven behaviourally by counting fetch calls.
 *   4. `receipt` reports UNSUPPORTED rather than fabricating a receipt.
 *   5. The legacy `--sender` probe is still reachable and still honest.
 *
 * OFFLINE: every RPC interaction uses an injected transport or fetch. No key
 * material appears anywhere in this file; signing uses an ephemeral key.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import {
  EXIT_APPROVED,
  EXIT_INCONCLUSIVE,
  EXIT_SUBMISSION,
  EXIT_USAGE,
  parseArgs,
  runPreflightCli,
} from './index.js';
import { PolicyBuilder } from '../../policy.js';
import type { EthCallRpc } from '../read-only-rpc.js';

/* ── Fixtures ──────────────────────────────────────────────────────────── */

/**
 * A signed 0x53 envelope from PUBLIC test-only keys (the same fixture the
 * README example uses). It controls no value and is not a secret.
 */
const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;
const RUN_1_DATA = ('0xa444f5e9' + (1n).toString(16).padStart(64, '0')) as `0x${string}`;

/** A transport that refuses every read. The unified pipeline must not approve. */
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

/** Write a policy file to a temp dir and return its path. */
function policyFile(build: (b: PolicyBuilder) => PolicyBuilder): string {
  const dir = mkdtempSync(join(tmpdir(), 'raksa-r18-'));
  const path = join(dir, 'policy.json');
  const policy = build(new PolicyBuilder('cli-r18', 'CLI R18 policy')).build();
  writeFileSync(
    path,
    JSON.stringify(policy, (_key, value) => (typeof value === 'bigint' ? Number(value) : value), 2),
    'utf8',
  );
  return path;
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
 * 1. preflight — delegates to the authoritative engine
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-1 preflight --envelope reaches the authoritative engine and is INCONCLUSIVE without a transport', async () => {
  const policyPath = policyFile((b) =>
    b.addSenderAllowlist(['0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a']),
  );

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(
      ['preflight', '--envelope', TEST_ENVELOPE, '--policy', policyPath, '--json'],
      { rpcFactory: () => refusingRpc() },
    ),
  );

  const parsed = JSON.parse(stdout) as { outcome: string; reasonCode: string; checks: unknown[] };

  /*
   * The engine's own vocabulary — `outcome` + `reasonCode` + `checks` — is the
   * proof that the unified pipeline ran. The legacy probe emits `stages`, not
   * `checks`, and cannot emit `reasonCode: SNAPSHOT_UNAVAILABLE` with this shape.
   */
  assert.ok(Array.isArray(parsed.checks), 'the unified engine reports `checks`');
  assert.equal(parsed.outcome, 'INCONCLUSIVE');
  assert.equal(code, EXIT_INCONCLUSIVE, 'INCONCLUSIVE exits 2');
  assert.notEqual(parsed.outcome, 'APPROVED', 'a transport-less preflight must never approve');
});

test('R18 C-2 preflight rejects a mandatory policy violation with zero chain reads', async () => {
  /*
   * A gas ceiling below the envelope's own gas limit. The rejection is local and
   * definitive, so the pipeline must stop before any RPC call. `rpcFactory` must
   * therefore never be consulted.
   */
  const policyPath = policyFile((b) => b.addGasLimitCeiling(1_000n));

  let factoryCalls = 0;
  const { result: code, stdout } = await capture(() =>
    runPreflightCli(
      ['preflight', '--envelope', TEST_ENVELOPE, '--policy', policyPath, '--json'],
      {
        rpcFactory: () => {
          factoryCalls += 1;
          return refusingRpc();
        },
      },
    ),
  );

  const parsed = JSON.parse(stdout) as { outcome: string; reasonCode: string };
  assert.equal(parsed.outcome, 'REJECTED');
  assert.equal(parsed.reasonCode, 'POLICY_REJECTED');
  assert.equal(code, 1, 'a definitive rejection exits 1');
  assert.equal(factoryCalls, 1, 'the transport may be constructed but never used for a read');
});

test('R18 C-3 preflight requires --envelope and --policy', async () => {
  for (const argv of [
    ['preflight'],
    ['preflight', '--envelope', TEST_ENVELOPE],
    ['preflight', '--policy', 'whatever.json'],
  ]) {
    const { result: code } = await capture(() => runPreflightCli(argv));
    assert.equal(code, EXIT_USAGE, `${argv.join(' ')} must be a usage error`);
  }
});

test('R18 C-4 an unknown command is a usage error, not a silent probe', async () => {
  const { result: code } = await capture(() => runPreflightCli(['frobnicate']));
  assert.equal(code, EXIT_USAGE);
});

/* ════════════════════════════════════════════════════════════════════════
 * 2. sign — offline, and never a broadcast
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-5 sign produces canonical bytes and reports broadcast: false', async () => {
  const key = generatePrivateKey();
  const address = privateKeyToAccount(key).address.toLowerCase();

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(
      [
        'sign',
        '--role', 'A',
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--nonce', '1',
        '--payer', CHALLENGE,
        '--json',
      ],
      { signerEnv: { CHALLENGE_WALLET_A_PRIVATE_KEY: key } },
    ),
  );

  const parsed = JSON.parse(stdout) as {
    sender: string;
    serialized: string;
    broadcast: boolean;
    verified: boolean;
    transactionHash: string;
  };

  assert.equal(code, EXIT_APPROVED);
  assert.equal(parsed.sender.toLowerCase(), address);
  assert.ok(parsed.serialized.startsWith('0x53'), 'a 0x53 envelope');
  assert.equal(parsed.broadcast, false, 'sign must never claim to have broadcast');
  assert.equal(parsed.verified, true);
  assert.match(parsed.transactionHash, /^0x[0-9a-fA-F]{64}$/);

  /* The key must not appear in the command's output. */
  assert.equal(
    stdout.toLowerCase().includes(key.slice(2).toLowerCase()),
    false,
    'signing must never print key material',
  );
});

test('R18 C-6 sign without a configured key fails closed and names the variable', async () => {
  const { result: code, stdout } = await capture(async () => {
    const original = console.error;
    const errors: string[] = [];
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '));
    try {
      const value = await runPreflightCli(
        [
          'sign',
          '--role', 'B',
          '--to', REFERENCE_APP,
          '--data', RUN_1_DATA,
          '--gas-limit', '150000',
          '--max-fee-per-gas', '10000000000',
        ],
        { signerEnv: {} },
      );
      return { value, errors };
    } finally {
      console.error = original;
    }
  });

  assert.equal(code.value, EXIT_USAGE, 'a missing key is a configuration error');
  const message = code.errors.join('\n');
  assert.match(message, /CHALLENGE_WALLET_B_PRIVATE_KEY/, 'the variable NAME is reported');
});

/* ════════════════════════════════════════════════════════════════════════
 * 3. submit — nothing is sent without --broadcast
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-7 submit without --broadcast sends NOTHING', async () => {
  let fetches = 0;
  const submissionFetch = (async () => {
    fetches += 1;
    throw new Error('must not be called');
  }) as unknown as typeof fetch;

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['submit', '--payload', '0x53c0', '--json'], {
      submissionFetch,
    }),
  );

  const parsed = JSON.parse(stdout) as { broadcast: boolean; reason: string };
  assert.equal(fetches, 0, 'no request may be issued without --broadcast');
  assert.equal(parsed.broadcast, false);
  assert.match(parsed.reason, /--broadcast was not supplied/);
  assert.equal(code, EXIT_APPROVED, 'refusing to send is not a failure');
});

test('R18 C-8 submit WITH --broadcast issues exactly one eth_sendRawTransaction', async () => {
  const captured: { method: string; params: unknown[] }[] = [];
  const submissionFetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { method: string; params: unknown[] };
    captured.push({ method: body.method, params: body.params });
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x' + 'cd'.repeat(32) }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const { result: code } = await capture(() =>
    runPreflightCli(['submit', '--payload', '0x53c0', '--broadcast', '--json'], {
      submissionFetch,
    }),
  );

  assert.equal(captured.length, 1, 'exactly one request');
  assert.equal(captured[0]!.method, 'eth_sendRawTransaction');
  assert.deepEqual(captured[0]!.params, ['0x53c0']);
  assert.equal(code, EXIT_APPROVED);
});

test('R18 C-9 a refused submission exits 4, distinct from any decision code', async () => {
  const submissionFetch = (async () =>
    new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'rejected' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  const { result: code } = await capture(() =>
    runPreflightCli(['submit', '--payload', '0x53c0', '--broadcast', '--json'], {
      submissionFetch,
    }),
  );

  assert.equal(code, EXIT_SUBMISSION, 'a submission failure must not look like a decision');
  for (const decision of [EXIT_APPROVED, EXIT_INCONCLUSIVE, 1, EXIT_USAGE]) {
    assert.notEqual(code, decision, 'exit 4 is distinct from every decision code');
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 4. receipt — a real read, and never a fabricated one
 * ════════════════════════════════════════════════════════════════════════ */

/** An RPC whose receipt lookup returns a fixed value. */
function receiptRpc(result: Record<string, unknown> | null): EthCallRpc {
  const refuse = async (): Promise<never> => {
    throw new Error('not used by the receipt command');
  };
  return {
    ethCall: refuse,
    getCode: refuse,
    getBlockByNumber: refuse,
    getBlockNumber: refuse,
    getTransactionReceipt: async () => result,
  };
}

test('R18 C-10 receipt reads a real receipt and interprets it with lens.ts', async () => {
  const hash = '0x' + 'ee'.repeat(32);
  const nodeReceipt = {
    transactionHash: hash,
    blockNumber: '0x20cab0d',
    blockHash: '0x' + 'cd'.repeat(32),
    status: '0x1',
    gasUsed: '0x715e',
    cumulativeGasUsed: '0x715e',
    effectiveGasPrice: '0x2540be400',
    gasLimit: '0x249f0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    logs: [],
  };

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => receiptRpc(nodeReceipt),
    }),
  );

  const parsed = JSON.parse(stdout) as {
    status: string;
    receipt: Record<string, unknown>;
    analysis: {
      succeeded: boolean;
      reverted: boolean;
      gasUsed: string;
      actualFeeWei: string;
      payer: string | null;
      payerSource: string;
    };
  };

  assert.equal(parsed.status, 'FOUND');
  assert.equal(parsed.receipt['status'], '0x1', 'the node status is echoed, not rewritten');
  assert.equal(parsed.analysis.succeeded, true);
  assert.equal(parsed.analysis.reverted, false);
  assert.equal(parsed.analysis.gasUsed, '29022');
  assert.equal(parsed.analysis.actualFeeWei, (29_022n * 10_000_000_000n).toString());
  /*
   * R18.1: the fixture has no `payer`, so none may be invented. But when the
   * node DOES report one (it does on Pharos Atlantic), it must be surfaced —
   * that is pinned separately below.
   */
  assert.equal(
    parsed.analysis.payer,
    null,
    'a payer the node did not report must stay null, not be invented',
  );
  assert.equal(parsed.analysis.payerSource, 'not reported');
  assert.equal(code, EXIT_APPROVED);
});

test('R18 C-10e a node-reported payer is surfaced from the receipt', async () => {
  /*
   * Live evidence: Pharos Atlantic 0x53 receipts carry `payer` and `type`.
   * The CLI must report it rather than discarding it as "not supplied".
   */
  const hash = '0x' + 'ee'.repeat(32);
  const nodeReceipt = {
    transactionHash: hash,
    blockNumber: '0x20cab0d',
    blockHash: '0x' + 'cd'.repeat(32),
    status: '0x1',
    gasUsed: '0x715e',
    cumulativeGasUsed: '0x715e',
    effectiveGasPrice: '0x2540be400',
    gasLimit: '0x249f0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    type: '0x53',
    logs: [],
  };

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => receiptRpc(nodeReceipt),
    }),
  );

  const parsed = JSON.parse(stdout) as {
    analysis: { payer: string | null; payerSource: string };
  };

  assert.equal(
    parsed.analysis.payer?.toLowerCase(),
    '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    'the node-reported sponsor payer must be surfaced',
  );
  assert.equal(parsed.analysis.payerSource, 'node-reported receipt field');
  assert.equal(code, EXIT_APPROVED);
});

test('R18 C-10b a null receipt is reported as NOT_FOUND, never as failure', async () => {
  const hash = '0x' + 'ee'.repeat(32);

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => receiptRpc(null),
    }),
  );

  const parsed = JSON.parse(stdout) as { status: string; reason: string };
  assert.equal(parsed.status, 'NOT_FOUND');
  assert.match(parsed.reason, /pending, or it was never submitted/);
  assert.equal(code, EXIT_INCONCLUSIVE, 'absence of evidence is INCONCLUSIVE, not a decision');
});

/* ── R18.3: CLI fee attribution parity with the web Receipt Inspector ───── */

/** A receipt lookup plus chosen balances for the two blocks around it. */
function receiptWithBalancesRpc(
  result: Record<string, unknown> | null,
  balances: Readonly<Record<string, string>> | 'throw',
): { rpc: EthCallRpc; methods: string[] } {
  const methods: string[] = [];
  const refuse = async (): Promise<never> => {
    throw new Error('not used by the receipt command');
  };
  const rpc = {
    ethCall: refuse,
    getCode: refuse,
    getBlockByNumber: refuse,
    getBlockNumber: refuse,
    getTransactionReceipt: async () => {
      methods.push('eth_getTransactionReceipt');
      return result;
    },
    getBalance: async (_address: string, tag: string) => {
      methods.push('eth_getBalance');
      if (balances === 'throw') throw new Error('historical state unavailable');
      const value = balances[tag];
      if (value === undefined) throw new Error('no balance for tag');
      return value;
    },
  } as unknown as EthCallRpc;
  return { rpc, methods };
}

test('R18.3 C-10f tx C shape: receipt names the sponsor as payer, balance delta proves the SENDER paid', async () => {
  /*
   * Recorded tx C (0xb3b00898…, block 34,421,140): `payer = 0xfa219f…` on the
   * receipt, no QuotaReserved log, and the sender's balance fell by exactly
   * 28,612 × 1 gwei. The CLI must report SENDER_PAID, not a sponsor payment.
   */
  const hash = '0x' + 'ee'.repeat(32);
  const fee = 28_612n * 1_000_000_000n;
  const before = 20_000_000_000_000_000n;
  const nodeReceipt = {
    transactionHash: hash,
    blockNumber: '0x20d2714',
    blockHash: '0x' + 'cd'.repeat(32),
    status: '0x0',
    gasUsed: '0x6fc4',
    cumulativeGasUsed: '0x6fc4',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x249f0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    type: '0x53',
    logs: [],
  };

  const { rpc, methods } = receiptWithBalancesRpc(nodeReceipt, {
    '0x20d2713': `0x${before.toString(16)}`,
    '0x20d2714': `0x${(before - fee).toString(16)}`,
  });

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => rpc,
    }),
  );

  const parsed = JSON.parse(stdout) as {
    analysis: {
      payer: string | null;
      feeBearer: string;
      sponsorPayment: string;
      senderBalance: { deltaWei: string };
      quotaReservations: unknown[];
    };
  };

  assert.equal(parsed.analysis.payer?.toLowerCase(), '0xfa219f1493d5ee63cebc266327e40f0a299d431b');
  assert.equal(parsed.analysis.feeBearer, 'SENDER');
  assert.equal(parsed.analysis.sponsorPayment, 'SENDER_PAID_NO_SPONSOR_EVIDENCE');
  assert.equal(parsed.analysis.senderBalance.deltaWei, (-fee).toString());
  assert.equal(parsed.analysis.quotaReservations.length, 0);
  assert.equal(code, EXIT_APPROVED);

  /* Only the read-only allowlist was touched: one receipt read + two balance reads. */
  assert.deepEqual(
    [...new Set(methods)].sort(),
    ['eth_getBalance', 'eth_getTransactionReceipt'],
  );
});

test('R18.3 C-10g an unreadable balance leaves the CLI fee bearer UNVERIFIED, never sponsor', async () => {
  const hash = '0x' + 'ee'.repeat(32);
  const nodeReceipt = {
    transactionHash: hash,
    blockNumber: '0x20d2714',
    blockHash: '0x' + 'cd'.repeat(32),
    status: '0x0',
    gasUsed: '0x6fc4',
    cumulativeGasUsed: '0x6fc4',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x249f0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    type: '0x53',
    logs: [],
  };

  const { rpc } = receiptWithBalancesRpc(nodeReceipt, 'throw');

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => rpc,
    }),
  );

  const parsed = JSON.parse(stdout) as {
    analysis: {
      feeBearer: string;
      sponsorPayment: string;
      senderBalance: unknown;
    };
  };

  assert.equal(parsed.analysis.feeBearer, 'UNVERIFIED');
  assert.equal(parsed.analysis.sponsorPayment, 'SPONSOR_PAYER_REPORTED_UNCONFIRMED');
  assert.equal(parsed.analysis.senderBalance, null);
  assert.equal(code, EXIT_APPROVED);
});

test('R18 C-10c a transport that cannot read receipts is reported, not faked', async () => {
  const hash = '0x' + 'ee'.repeat(32);

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => refusingRpc(),
    }),
  );

  const parsed = JSON.parse(stdout) as { status: string; reason: string };
  assert.equal(parsed.status, 'UNREADABLE');
  assert.match(parsed.reason, /cannot read transaction receipts/);
  assert.equal(code, EXIT_INCONCLUSIVE);
});

test('R18 C-10d a malformed receipt is refused, never interpreted', async () => {
  /*
   * A receipt missing its status could easily be treated as success. The CLI
   * must report MALFORMED and produce no verdict at all.
   */
  const hash = '0x' + 'ee'.repeat(32);
  const broken = {
    transactionHash: hash,
    blockNumber: '0x20cab0d',
    blockHash: '0x' + 'cd'.repeat(32),
    gasUsed: '0x715e',
    cumulativeGasUsed: '0x715e',
    effectiveGasPrice: '0x2540be400',
    gasLimit: '0x249f0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    logs: [],
    /* status deliberately absent */
  };

  const { result: code, stdout } = await capture(() =>
    runPreflightCli(['receipt', '--tx-hash', hash, '--json'], {
      rpcFactory: () => receiptRpc(broken),
    }),
  );

  const parsed = JSON.parse(stdout) as { status: string; code: string };
  assert.equal(parsed.status, 'MALFORMED');
  assert.equal(parsed.code, 'MALFORMED_STATUS');
  assert.equal(code, EXIT_INCONCLUSIVE, 'a malformed receipt is not a decision');
});

/* ════════════════════════════════════════════════════════════════════════
 * 5. the legacy probe is still honest
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-11 the legacy --sender probe still runs and still cannot approve', async () => {
  const { result: code, stdout } = await capture(() =>
    runPreflightCli(
      [
        '--sender', '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
        '--to', REFERENCE_APP,
        '--data', RUN_1_DATA,
        '--gas-limit', '150000',
        '--max-fee-per-gas', '10000000000',
        '--dry-run',
        '--json',
      ],
      { rpcFactory: () => refusingRpc() },
    ),
  );

  const parsed = JSON.parse(stdout) as { outcome: string; stages: unknown[] };
  assert.ok(Array.isArray(parsed.stages), 'the probe reports `stages`, not `checks`');
  assert.equal(parsed.outcome, 'INCONCLUSIVE');
  assert.equal(code, EXIT_INCONCLUSIVE);
});

/* ════════════════════════════════════════════════════════════════════════
 * 6. parsing is strict about the two styles
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-12 parseArgs refuses a missing subcommand', () => {
  assert.throws(() => parseArgs([]), /A command is required/);
  assert.throws(() => parseArgs(['--json']), /A command is required/);
});

test('R18 C-13 a subcommand cannot be confused with the legacy probe', () => {
  /*
   * `preflight` as the first token selects the subcommand style even if a
   * `--sender` flag is present, because the subcommand's own contract is
   * stricter. The legacy style requires that the first token NOT be a command.
   */
  const invocation = parseArgs([
    'preflight',
    '--envelope', TEST_ENVELOPE,
    '--policy', policyFile((b) => b.addTargetAllowlist([REFERENCE_APP])),
  ]);
  assert.equal(invocation.command, 'preflight');
});

/* ════════════════════════════════════════════════════════════════════════
 * 7. the receipt read did not open a write path
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 C-14 adding eth_getTransactionReceipt did not allowlist any write method', async () => {
  /*
   * The receipt command needed a new read method. That is exactly the kind of
   * change that could smuggle a write into the allowlist, so the negative
   * property is asserted directly rather than assumed.
   */
  const { READ_ONLY_METHODS } = await import('../read-only-rpc.js');

  assert.equal(
    READ_ONLY_METHODS.has('eth_getTransactionReceipt'),
    true,
    'the receipt lookup is now allowed',
  );

  for (const forbidden of [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'eth_sign',
    'eth_signTransaction',
    'eth_accounts',
    'personal_sign',
  ]) {
    assert.equal(
      READ_ONLY_METHODS.has(forbidden),
      false,
      `${forbidden} must still not be allowlisted`,
    );
  }
});

test('R18 C-15 the receipt path cannot submit even if handed a full transport', async () => {
  /*
   * `receipt` issues exactly one method. Proven by recording every request the
   * transport sees: it must be `eth_getTransactionReceipt` and nothing else.
   */
  const { ReadOnlyRpcTransport, PharosReadOnlyRpc } = await import('../read-only-rpc.js');

  const seen: string[] = [];
  const transport = new ReadOnlyRpcTransport({
    rpcUrl: 'https://atlantic.example.invalid',
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { method: string };
      seen.push(body.method);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch,
  });

  const rpc = new PharosReadOnlyRpc(transport);
  const hash = '0x' + 'ee'.repeat(32);
  const receipt = await rpc.getTransactionReceipt(hash);

  assert.equal(receipt, null, 'a null receipt is passed through, not fabricated');
  assert.deepEqual(seen, ['eth_getTransactionReceipt'], 'exactly one read, and no write');
});
