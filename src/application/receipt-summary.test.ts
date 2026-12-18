/**
 * RAKSA — Receipt Inspector classification tests.
 *
 * Pins the separation of (1) execution, (2) sponsor payment evidence, and
 * (3) quota consumption — in particular that a failed receipt alone never
 * proves who paid.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRawReceipt } from './receipt-parser.js';
import {
  CHALLENGE_SPONSOR_ADDRESS,
  QUOTA_RESERVED_TOPIC0,
  summarizeReceipt,
} from './receipt-summary.js';

const HASH = `0x${'cd'.repeat(32)}`;
const BLOCK_HASH = `0x${'ef'.repeat(32)}`;
const SENDER = '0x1111111111111111111111111111111111111111';
const WORD = (hex: string): string => hex.padStart(64, '0');

function rawReceipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208', // 21,000
    cumulativeGasUsed: '0x5208',
    logs: [],
    status: '0x1',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00', // 1 gwei
    gasLimit: '0x7530',
    to: '0x2222222222222222222222222222222222222222',
    transactionIndex: '0x0',
    ...overrides,
  };
}

function summarize(raw: Record<string, unknown>) {
  const parsed = parseRawReceipt(raw);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.detail);
  return summarizeReceipt(parsed.receipt, typeof raw['type'] === 'string' ? raw['type'] : null);
}

test('RC-1 a successful plain receipt: execution passes, payment UNVERIFIED, fee exact', () => {
  const summary = summarize(rawReceipt());
  assert.equal(summary.execution, 'SUCCEEDED');
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  /* 21,000 × 1 gwei = 21,000,000,000,000 wei — exact, no float. */
  assert.equal(summary.feeWei, '21000000000000');
  assert.equal(summary.quotaReservations.length, 0);
  assert.equal(summary.payer, null);
});

test('RC-2 a node-reported payer is sponsor payment evidence (distinct from sender)', () => {
  const summary = summarize(rawReceipt({ payer: CHALLENGE_SPONSOR_ADDRESS, type: '0x53' }));
  assert.equal(summary.sponsorPayment, 'SPONSOR_PAYER_REPORTED');
  assert.equal(summary.payer?.toLowerCase(), CHALLENGE_SPONSOR_ADDRESS.toLowerCase());
});

test('RC-3 payer equal to the sender is NOT sponsor evidence', () => {
  const summary = summarize(rawReceipt({ payer: SENDER }));
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
});

test('RC-4 QuotaReserved on a FAILED receipt proves approval-then-revert payment', () => {
  const reserved = 1_500_000_000_000_000n;
  const remaining = 18_500_000_000_000_000n;
  const summary = summarize(
    rawReceipt({
      status: '0x0',
      logs: [
        {
          address: CHALLENGE_SPONSOR_ADDRESS,
          topics: [
            QUOTA_RESERVED_TOPIC0,
            `0x${'00'.repeat(12)}${SENDER.slice(2)}`,
            `0x${WORD('7')}`,
          ],
          data: `0x${WORD(reserved.toString(16))}${WORD(remaining.toString(16))}`,
          blockNumber: '0x100',
          transactionHash: HASH,
          logIndex: '0x0',
          blockHash: BLOCK_HASH,
          transactionIndex: '0x0',
          removed: false,
        },
      ],
    }),
  );
  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.sponsorPayment, 'SPONSOR_QUOTA_RESERVED');
  assert.match(summary.sponsorPaymentDetail, /reverted AFTER approval/);
  assert.equal(summary.quotaReservations.length, 1);
  assert.equal(summary.quotaReservations[0].reservedWei, reserved.toString());
  assert.equal(summary.quotaReservations[0].remainingWei, remaining.toString());
  assert.equal(summary.quotaReservations[0].sender.toLowerCase(), SENDER.toLowerCase());
});

test('RC-5 a failed receipt with no sponsor evidence stays UNVERIFIED', () => {
  const summary = summarize(rawReceipt({ status: '0x0' }));
  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  assert.match(summary.sponsorPaymentDetail, /failed receipt alone does not prove who paid/);
  assert.ok(
    summary.limitations.some((l) => l.includes('WHY it failed is unknown')),
    'revert reason must not be guessed',
  );
});

test('RC-6 a QuotaReserved-shaped log from another contract is ignored', () => {
  const summary = summarize(
    rawReceipt({
      logs: [
        {
          address: '0x3333333333333333333333333333333333333333',
          topics: [QUOTA_RESERVED_TOPIC0, `0x${'00'.repeat(12)}${SENDER.slice(2)}`],
          data: `0x${WORD('1')}`,
          blockNumber: '0x100',
          transactionHash: HASH,
          logIndex: '0x0',
          blockHash: BLOCK_HASH,
          transactionIndex: '0x0',
          removed: false,
        },
      ],
    }),
  );
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  assert.equal(summary.quotaReservations.length, 0);
});
