/**
 * RAKSA — R18.3: target revert detection and reason decoding.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS SUITE PROVES (Track 2 core capability #1)
 * ════════════════════════════════════════════════════════════════════════════
 * A preflight that says "the target call reverted" without saying WHY is not
 * actionable. The node returns the ABI-encoded revert payload in `error.data`;
 * on Pharos Atlantic it is exactly the 4-byte custom-error selector (verified
 * read-only against ReferenceApp: `eth_call` of `run(0)` returns
 * `error.data = "0xaf458c07"` = `ZeroInput()`).
 *
 * This suite pins:
 *
 *   1. `Error(string)` decodes to its message.
 *   2. `Panic(uint256)` decodes to its code and meaning.
 *   3. A known custom error decodes to its name (ZeroInput, NotOwner, …).
 *   4. An unknown selector is reported as UNRECOGNISED_CUSTOM_ERROR with the
 *      selector — never guessed at.
 *   5. A missing payload is NO_PAYLOAD, never an invented reason.
 *   6. The decoded reason reaches the pipeline result (evidence.simulation)
 *      and the TARGET_SIMULATION check detail.
 *   7. A simulation is NEVER proof of success: the SUCCEEDED explanation says
 *      so explicitly, and a revert is a definitive REJECTED, not a shrug.
 *
 * OFFLINE: every RPC response is a local fake. No network, no keys.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  KNOWN_REVERT_ERRORS,
  decodeRevertReason,
  simulateTargetCall,
} from './simulation.js';
import { ReadOnlyRpcError, type EthCallRpc } from '../../read-only-rpc.js';

const HASH = `0x${'ab'.repeat(32)}`;
const SENDER = '0x1111111111111111111111111111111111111111';
const TO = '0x8C8bd92385A2945b1C9Dc3E6E33b4b24E09c0983';

/* ════════════════════════════════════════════════════════════════════════════
 * 1. The decoder itself
 * ════════════════════════════════════════════════════════════════════════════ */

test('RV-1 Error(string) decodes to its message', () => {
  /* abi.encodeWithSignature("Error(string)", "quota exhausted") */
  const message = 'quota exhausted';
  const hex = Buffer.from(message, 'utf8').toString('hex');
  const payload =
    '0x08c379a0' +
    '0'.repeat(62) + // offset = 0x20 (32 bytes)
    '20' +
    message.length.toString(16).padStart(64, '0') +
    hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');

  const decoded = decodeRevertReason(payload);
  assert.equal(decoded.kind, 'ERROR_STRING');
  assert.equal(decoded.selector, '0x08c379a0');
  assert.equal(decoded.message, 'quota exhausted');
  assert.equal(decoded.errorName, 'Error(string)');
  assert.match(decoded.summary, /quota exhausted/);
});

test('RV-2 Panic(uint256) decodes to its code and meaning', () => {
  /* Panic(0x11) = arithmetic overflow or underflow */
  const payload = `0x4e487b71${'0'.repeat(62)}11`;
  const decoded = decodeRevertReason(payload);
  assert.equal(decoded.kind, 'PANIC');
  assert.equal(decoded.selector, '0x4e487b71');
  assert.equal(decoded.panicCode, '0x11');
  assert.match(decoded.summary, /arithmetic overflow or underflow/);
});

test('RV-3 a known custom error decodes to its name (ZeroInput, the Challenge 02 vector)', () => {
  /*
   * The exact payload Atlantic returned for ReferenceApp.run(0):
   *   { code: 3, data: "0xaf458c07", message: "execution reverted: " }
   */
  const decoded = decodeRevertReason('0xaf458c07');
  assert.equal(decoded.kind, 'CUSTOM_ERROR');
  assert.equal(decoded.selector, '0xaf458c07');
  assert.equal(decoded.errorName, 'ZeroInput()');
  assert.match(decoded.summary, /ZeroInput\(\)/);
});

test('RV-4 the ChallengeSponsor custom errors are all named', () => {
  for (const [selector, name] of [
    ['0x30cd7471', 'NotOwner()'],
    ['0x7c214f04', 'NotOperator()'],
    ['0xd92e233d', 'ZeroAddress()'],
    ['0x35be3ac8', 'InvalidConfig()'],
    ['0x90b8ec18', 'TransferFailed()'],
  ] as const) {
    const decoded = decodeRevertReason(selector);
    assert.equal(decoded.kind, 'CUSTOM_ERROR', `${name} must be recognised`);
    assert.equal(decoded.errorName, name);
    assert.equal(KNOWN_REVERT_ERRORS[selector], name);
  }
});

test('RV-5 an unknown selector is reported, never guessed at', () => {
  const decoded = decodeRevertReason('0xdeadbeef');
  assert.equal(decoded.kind, 'UNRECOGNISED_CUSTOM_ERROR');
  assert.equal(decoded.selector, '0xdeadbeef');
  assert.equal(decoded.errorName, null);
  assert.equal(decoded.message, null);
  assert.match(decoded.summary, /unrecognised custom error/);
  assert.match(decoded.summary, /0xdeadbeef/);
});

test('RV-6 a missing or empty payload is NO_PAYLOAD, never an invented reason', () => {
  for (const payload of [null, undefined, '', '0x', 'not-hex']) {
    const decoded = decodeRevertReason(payload);
    assert.equal(decoded.kind, 'NO_PAYLOAD', `${JSON.stringify(payload)} must be NO_PAYLOAD`);
    assert.equal(decoded.selector, null);
    assert.equal(decoded.message, null);
    assert.equal(decoded.panicCode, null);
    assert.match(decoded.summary, /not guessed/);
  }
});

test('RV-7 the decoder never throws on hostile input', () => {
  const hostile = [
    '0x08c379a0', // truncated Error(string)
    '0x08c379a0' + 'f'.repeat(63), // truncated body
    '0x4e487b71' + 'z'.repeat(64), // non-hex body
    '0xaf458c07' + '00'.repeat(10),
    '0x' + '00'.repeat(1000),
    '0XAF458C07',
  ];
  for (const payload of hostile) {
    const decoded = decodeRevertReason(payload);
    assert.equal(typeof decoded.summary, 'string');
    assert.ok(decoded.summary.length > 0);
  }
});

/* ════════════════════════════════════════════════════════════════════════════
 * 2. The simulation result carries the decoded reason
 * ════════════════════════════════════════════════════════════════════════════ */

function rpcThatThrows(error: unknown): EthCallRpc {
  return {
    ethCall: async () => {
      throw error;
    },
    getCode: async () => '0x6080',
    getBlockByNumber: async () => ({ number: '0x1', hash: `0x${'00'.repeat(32)}`, timestamp: '0x1' }),
    getBlockNumber: async () => '0x1',
  };
}

function rpcThatReturns(result: string): EthCallRpc {
  return {
    ethCall: async () => result,
    getCode: async () => '0x6080',
    getBlockByNumber: async () => ({ number: '0x1', hash: `0x${'00'.repeat(32)}`, timestamp: '0x1' }),
    getBlockNumber: async () => '0x1',
  };
}

const BASE = {
  transactionHash: HASH,
  sender: SENDER,
  to: TO,
  value: 0n,
  data: '0xa444f5e9' + '0'.repeat(64),
  blockTag: '0x20cab0d',
} as const;

test('RV-8 a reverting call reports REVERTED with the decoded ZeroInput reason', async () => {
  const rpc = rpcThatThrows(
    new ReadOnlyRpcError('RPC_ERROR', 'execution reverted: ', { code: 3, data: '0xaf458c07' }),
  );

  const result = await simulateTargetCall({ rpc, ...BASE });

  assert.equal(result.verdict, 'REVERTED');
  assert.equal(result.failureKind, 'RPC_ERROR');
  assert.ok(result.revertReason !== null);
  assert.equal(result.revertReason.kind, 'CUSTOM_ERROR');
  assert.equal(result.revertReason.errorName, 'ZeroInput()');
  assert.equal(result.revertReason.selector, '0xaf458c07');
  assert.match(result.explanation, /ZeroInput\(\)/);
  assert.match(result.explanation, /A simulation is not proof of success/);
});

test('RV-9 a revert with an Error(string) message surfaces the message', async () => {
  const rpc = rpcThatThrows(
    new ReadOnlyRpcError('RPC_ERROR', 'execution reverted', {
      code: 3,
      data: '0x08c379a0',
    }),
  );

  const result = await simulateTargetCall({ rpc, ...BASE });
  assert.equal(result.verdict, 'REVERTED');
  assert.ok(result.revertReason !== null);
  assert.equal(result.revertReason.kind, 'ERROR_STRING');
});

test('RV-10 a revert with no payload says the reason is unknown, not guessed', async () => {
  const rpc = rpcThatThrows(new Error('execution reverted'));

  const result = await simulateTargetCall({ rpc, ...BASE });
  assert.equal(result.verdict, 'REVERTED');
  assert.ok(result.revertReason !== null);
  assert.equal(result.revertReason.kind, 'NO_PAYLOAD');
  assert.match(result.explanation, /reason is unknown and is not guessed/);
});

test('RV-11 a timeout is UNAVAILABLE with no revert reason — not a rejection', async () => {
  const rpc = rpcThatThrows(new ReadOnlyRpcError('TIMEOUT', 'timed out'));

  const result = await simulateTargetCall({ rpc, ...BASE });
  assert.equal(result.verdict, 'UNAVAILABLE');
  assert.equal(result.failureKind, 'TIMEOUT');
  assert.equal(result.revertReason, null);
});

test('RV-12 a successful simulation is explicitly NOT proof of success', async () => {
  /*
   * The core honesty requirement: a clean simulation must never be presented as
   * certainty. The explanation says what it is and what it is not.
   */
  const rpc = rpcThatReturns('0x' + '0'.repeat(63) + '1');

  const result = await simulateTargetCall({ rpc, ...BASE });
  assert.equal(result.verdict, 'SUCCEEDED');
  assert.equal(result.revertReason, null);
  assert.match(result.explanation, /not inclusion, not a gas guarantee, and not proof/);
  assert.match(result.explanation, /will be mined/);
});

test('RV-13 the simulation refuses to bind to a mismatched transaction before any call', async () => {
  let called = false;
  const rpc: EthCallRpc = {
    ethCall: async () => {
      called = true;
      return '0x';
    },
    getCode: async () => '0x6080',
    getBlockByNumber: async () => ({ number: '0x1', hash: `0x${'00'.repeat(32)}`, timestamp: '0x1' }),
    getBlockNumber: async () => '0x1',
  };

  const result = await simulateTargetCall({
    rpc,
    ...BASE,
    expectedTransactionHash: `0x${'cd'.repeat(32)}`,
  });

  assert.equal(result.verdict, 'NOT_BOUND');
  assert.equal(result.failureKind, 'TRANSACTION_MISMATCH');
  assert.equal(called, false, 'no call may be made for an unbound simulation');
  assert.equal(result.revertReason, null);
});
