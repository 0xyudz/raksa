/**
 * RAKSA — Receipt Inspector classification tests.
 *
 * Pins the separation of (1) execution, (2) sponsor payment evidence, and
 * (3) quota consumption — in particular that a failed receipt alone never
 * proves who paid.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * R18.3: THE FEE-ATTRIBUTION DEFECT THESE TESTS GUARD
 * ─────────────────────────────────────────────────────────────────────────────
 * The recorded on-chain evidence (`evidence/final/onchain-transactions-verification.json`)
 * shows that the receipt `payer` field echoes the payer the transaction
 * DECLARED, on all four 0x53 transactions, including tx C where the sender
 * actually paid. The former classification treated a bare `payer` field as
 * sponsorship proof (`SPONSOR_PAYER_REPORTED`), so it would have called tx C
 * "sponsored" when the sender paid every wei of the fee.
 *
 * The tests below are pinned to those four recorded transactions. They are
 * offline: the fixtures carry the values read from the evidence file, and no
 * network call is made.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRawReceipt } from './receipt-parser.js';
import {
  CHALLENGE_SPONSOR_ADDRESS,
  QUOTA_RESERVED_TOPIC0,
  summarizeReceipt,
  type ReceiptFeeEvidence,
} from './receipt-summary.js';

const HASH = `0x${'cd'.repeat(32)}`;
const BLOCK_HASH = `0x${'ef'.repeat(32)}`;
const SENDER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const WORD = (hex: string): string => hex.padStart(64, '0');

/* ── Recorded on-chain facts (evidence/final/onchain-transactions-verification.json) ── */

/** The four recorded 0x53 transactions, reduced to what these tests need. */
const RECORDED = {
  A: {
    hash: '0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d',
    blockNumber: '34421069',
    status: '0x1',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    gasUsed: '34266',
    feeWei: '34266000000000',
    senderDeltaWei: '0',
    quotaLogs: 1,
    reservedWei: '1500000000000000',
    remainingWei: '18500000000000000',
  },
  B: {
    hash: '0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d',
    blockNumber: '34421113',
    status: '0x1',
    from: '0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    gasUsed: '34266',
    feeWei: '34266000000000',
    senderDeltaWei: '0',
    quotaLogs: 1,
    reservedWei: '1500000000000000',
    remainingWei: '8500000000000000',
  },
  C: {
    hash: '0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35',
    blockNumber: '34421140',
    status: '0x0',
    from: '0xdf25bca3f4f3e5dc05e5aa76c7f2955a344cc81e',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    gasUsed: '28612',
    feeWei: '28612000000000',
    senderDeltaWei: '-28612000000000',
    quotaLogs: 0,
    reservedWei: null,
    remainingWei: null,
  },
  Challenge02: {
    hash: '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c',
    blockNumber: '34436810',
    status: '0x0',
    from: '0xee860b6c3bc592459f3566dfbcc376cc057330bc',
    payer: '0xfa219f1493d5ee63cebc266327e40f0a299d431b',
    gasUsed: '34233',
    feeWei: '34233000000000',
    senderDeltaWei: '0',
    quotaLogs: 1,
    reservedWei: '1500000000000000',
    remainingWei: '17000000000000000',
  },
} as const;

type RecordedTx = (typeof RECORDED)[keyof typeof RECORDED];

/** Build a raw receipt matching one recorded transaction, with its real logs. */
function recordedReceipt(tx: RecordedTx): Record<string, unknown> {
  const logs = [];
  if (tx.quotaLogs > 0 && tx.reservedWei !== null && tx.remainingWei !== null) {
    logs.push({
      address: CHALLENGE_SPONSOR_ADDRESS,
      topics: [
        QUOTA_RESERVED_TOPIC0,
        `0x${'00'.repeat(12)}${tx.from.slice(2)}`,
        `0x${WORD('1')}`,
      ],
      data: `0x${WORD(BigInt(tx.reservedWei).toString(16))}${WORD(BigInt(tx.remainingWei).toString(16))}`,
      blockNumber: `0x${BigInt(tx.blockNumber).toString(16)}`,
      transactionHash: tx.hash,
      logIndex: '0x0',
      blockHash: BLOCK_HASH,
      transactionIndex: '0x0',
      removed: false,
    });
  }
  return {
    transactionHash: tx.hash,
    blockNumber: `0x${BigInt(tx.blockNumber).toString(16)}`,
    blockHash: BLOCK_HASH,
    gasUsed: `0x${BigInt(tx.gasUsed).toString(16)}`,
    cumulativeGasUsed: `0x${BigInt(tx.gasUsed).toString(16)}`,
    logs,
    status: tx.status,
    from: tx.from,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00', // 1 gwei — every recorded 0x53 tx
    gasLimit: '0x249f0', // 150,000
    to: '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983',
    transactionIndex: '0x0',
    type: '0x53',
    payer: tx.payer,
  };
}

/** Build the balance observation the receipt handler reads for that tx. */
function recordedBalance(tx: RecordedTx): ReceiptFeeEvidence {
  const before = 20_000_000_000_000_000n;
  const delta = BigInt(tx.senderDeltaWei);
  return {
    senderBalance: {
      address: tx.from,
      blockNumberBefore: (BigInt(tx.blockNumber) - 1n).toString(),
      blockNumberAfter: tx.blockNumber,
      balanceBeforeWei: before.toString(),
      balanceAfterWei: (before + delta).toString(),
      deltaWei: delta.toString(),
    },
    senderBalanceFailure: null,
  };
}

function summarize(raw: Record<string, unknown>, evidence: ReceiptFeeEvidence = {}) {
  const parsed = parseRawReceipt(raw);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.detail);
  return summarizeReceipt(
    parsed.receipt,
    typeof raw['type'] === 'string' ? raw['type'] : null,
    evidence,
  );
}

/* ════════════════════════════════════════════════════════════════════════════
 * Fixture integrity — the recorded numbers must match the evidence file
 * ════════════════════════════════════════════════════════════════════════════ */

test('RC-0 the recorded fixtures are the exact facts in the tracked evidence file', async () => {
  const { readFileSync } = await import('node:fs');
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const here = dirname(fileURLToPath(import.meta.url));
  /* `dist/application/` → repository root is two levels up. */
  const evidencePath = resolve(here, '../../evidence/final/onchain-transactions-verification.json');
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) as {
    transactions: Array<{
      role: string;
      hash: string;
      blockNumber: string;
      status: string;
      from: string;
      payer: string;
      gasUsed: string;
      actualFeeWei: string;
      senderDeltaWei: string;
      logCount: number;
    }>;
  };

  for (const role of ['A', 'B', 'C', 'Challenge02'] as const) {
    const recorded = evidence.transactions.find((t) => t.role === role);
    assert.ok(recorded, `evidence file must contain role ${role}`);
    const fixture = RECORDED[role];
    assert.equal(fixture.hash, recorded.hash, `${role} hash`);
    assert.equal(fixture.blockNumber, recorded.blockNumber, `${role} blockNumber`);
    assert.equal(fixture.status, recorded.status, `${role} status`);
    assert.equal(fixture.from, recorded.from, `${role} from`);
    assert.equal(fixture.payer, recorded.payer, `${role} payer`);
    assert.equal(fixture.gasUsed, recorded.gasUsed, `${role} gasUsed`);
    assert.equal(fixture.feeWei, recorded.actualFeeWei, `${role} fee`);
    assert.equal(fixture.senderDeltaWei, recorded.senderDeltaWei, `${role} sender delta`);
    assert.equal(fixture.quotaLogs, recorded.logCount, `${role} log count`);
  }

  /*
   * The defect this suite guards: EVERY recorded receipt carries the sponsor as
   * `payer`, including tx C where the sender's balance fell by the full fee.
   */
  const c = evidence.transactions.find((t) => t.role === 'C');
  assert.ok(c);
  assert.equal(c.payer.toLowerCase(), CHALLENGE_SPONSOR_ADDRESS.toLowerCase());
  assert.equal(c.senderDeltaWei, '-28612000000000');
});

/* ════════════════════════════════════════════════════════════════════════════
 * 1. The basic separation
 * ════════════════════════════════════════════════════════════════════════════ */

test('RC-1 a successful plain receipt: execution passes, payment UNVERIFIED, fee exact', () => {
  const summary = summarize({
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
    to: OTHER,
    transactionIndex: '0x0',
  });
  assert.equal(summary.execution, 'SUCCEEDED');
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  /* 21,000 × 1 gwei = 21,000,000,000,000 wei — exact, no float. */
  assert.equal(summary.feeWei, '21000000000000');
  assert.equal(summary.quotaReservations.length, 0);
  assert.equal(summary.payer, null);
  assert.equal(summary.feeBearer, 'UNVERIFIED');
});

test('RC-2 a bare receipt payer field is NOT sponsorship proof (it is unconfirmed)', () => {
  /*
   * The R18.0 behaviour — "the node reported a payer other than the sender, so
   * the sponsor paid" — was wrong. Recorded tx C disproves it. With no
   * QuotaReserved log and no balance observation, the honest answer is
   * SPONSOR_PAYER_REPORTED_UNCONFIRMED.
   */
  const summary = summarize({
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    logs: [],
    status: '0x1',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x7530',
    to: OTHER,
    transactionIndex: '0x0',
    payer: CHALLENGE_SPONSOR_ADDRESS,
    type: '0x53',
  });
  assert.equal(summary.sponsorPayment, 'SPONSOR_PAYER_REPORTED_UNCONFIRMED');
  assert.equal(summary.payer?.toLowerCase(), CHALLENGE_SPONSOR_ADDRESS.toLowerCase());
  assert.equal(summary.payerIsSponsor, true);
  assert.match(summary.sponsorPaymentDetail, /does not by itself prove who paid/);
});

test('RC-3 payer equal to the sender is NOT sponsor evidence', () => {
  const summary = summarize({
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    logs: [],
    status: '0x1',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x7530',
    to: OTHER,
    transactionIndex: '0x0',
    payer: SENDER,
  });
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  assert.equal(summary.payerIsSponsor, false);
});

test('RC-4 QuotaReserved on a FAILED receipt proves approval-then-revert payment', () => {
  const reserved = 1_500_000_000_000_000n;
  const remaining = 18_500_000_000_000_000n;
  const summary = summarize({
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    status: '0x0',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x7530',
    to: OTHER,
    transactionIndex: '0x0',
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
  });
  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.sponsorPayment, 'SPONSOR_QUOTA_RESERVED');
  assert.match(summary.sponsorPaymentDetail, /reverted AFTER approval/);
  assert.equal(summary.quotaReservations.length, 1);
  assert.equal(summary.quotaReservations[0].reservedWei, reserved.toString());
  assert.equal(summary.quotaReservations[0].remainingWei, remaining.toString());
  assert.equal(summary.quotaReservations[0].sender.toLowerCase(), SENDER.toLowerCase());
});

test('RC-5 a failed receipt with no sponsor evidence stays UNVERIFIED', () => {
  const summary = summarize({
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    logs: [],
    status: '0x0',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x7530',
    to: OTHER,
    transactionIndex: '0x0',
  });
  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  assert.match(summary.sponsorPaymentDetail, /failed receipt alone does not prove who paid/);
  assert.ok(
    summary.limitations.some((l) => l.includes('WHY it failed is unknown')),
    'revert reason must not be guessed',
  );
});

test('RC-6 a QuotaReserved-shaped log from another contract is ignored', () => {
  const summary = summarize({
    transactionHash: HASH,
    blockNumber: '0x100',
    blockHash: BLOCK_HASH,
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    status: '0x1',
    from: SENDER,
    value: '0x0',
    effectiveGasPrice: '0x3b9aca00',
    gasLimit: '0x7530',
    to: OTHER,
    transactionIndex: '0x0',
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
  });
  assert.equal(summary.sponsorPayment, 'UNVERIFIED');
  assert.equal(summary.quotaReservations.length, 0);
});

/* ════════════════════════════════════════════════════════════════════════════
 * 2. Regressions pinned to the four recorded on-chain transactions
 * ════════════════════════════════════════════════════════════════════════════ */

test('RC-7 recorded tx C: the receipt names the sponsor as payer, but the SENDER paid', () => {
  /*
   * This is the exact case the old classification got wrong. Tx C's receipt
   * carries `payer = 0xfa219f…`; the sender's balance fell by exactly the gas
   * fee (28,612 × 1 gwei) and no QuotaReserved log exists.
   */
  const summary = summarize(recordedReceipt(RECORDED.C), recordedBalance(RECORDED.C));

  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.payer?.toLowerCase(), CHALLENGE_SPONSOR_ADDRESS.toLowerCase());
  assert.equal(summary.payerIsSponsor, true, 'the receipt DOES name the sponsor');
  assert.equal(summary.feeBearer, 'SENDER', 'but the balance delta proves the sender paid');
  assert.equal(summary.sponsorPayment, 'SENDER_PAID_NO_SPONSOR_EVIDENCE');
  assert.equal(summary.quotaReservations.length, 0);
  assert.match(summary.sponsorPaymentDetail, /not proof of sponsorship/);
  assert.match(summary.feeBearerDetail, /fell by exactly the gas fee/);
});

test('RC-8 recorded tx C without a balance read: fee bearer UNVERIFIED, never "sponsor"', () => {
  /*
   * If the balance read fails, the receipt still carries the sponsor's address
   * as payer. The honest answer must be UNVERIFIED — NOT a sponsor payment.
   * An absent observation is not a zero delta.
   */
  const summary = summarize(recordedReceipt(RECORDED.C), {
    senderBalance: null,
    senderBalanceFailure: 'eth_getBalance timed out',
  });

  assert.equal(summary.feeBearer, 'UNVERIFIED');
  assert.equal(summary.sponsorPayment, 'SPONSOR_PAYER_REPORTED_UNCONFIRMED');
  assert.ok(
    summary.limitations.some((l) => l.includes('eth_getBalance timed out')),
    'the reason the balance was unread must be reported',
  );
  assert.ok(
    summary.limitations.some((l) => l.includes('absent observation, not a zero delta')),
    'an unread balance must not be described as a zero delta',
  );
});

test('RC-9 recorded tx A and B: QuotaReserved plus an unchanged sender balance', () => {
  for (const role of ['A', 'B'] as const) {
    const tx = RECORDED[role];
    const summary = summarize(recordedReceipt(tx), recordedBalance(tx));

    assert.equal(summary.execution, 'SUCCEEDED', `${role} executed`);
    assert.equal(summary.feeBearer, 'SPONSOR', `${role}: sender balance unchanged`);
    assert.equal(summary.sponsorPayment, 'SPONSOR_QUOTA_RESERVED', `${role}: log proves approval`);
    assert.equal(summary.quotaReservations.length, 1);
    assert.equal(summary.quotaReservations[0].reservedWei, tx.reservedWei);
    assert.equal(summary.quotaReservations[0].remainingWei, tx.remainingWei);
    assert.equal(summary.feeWei, tx.feeWei);
  }
});

test('RC-10 recorded Challenge 02: approved-then-reverted, sponsor paid, sender unchanged', () => {
  const tx = RECORDED.Challenge02;
  const summary = summarize(recordedReceipt(tx), recordedBalance(tx));

  assert.equal(summary.execution, 'FAILED');
  assert.equal(summary.feeBearer, 'SPONSOR');
  assert.equal(summary.sponsorPayment, 'SPONSOR_QUOTA_RESERVED');
  assert.match(summary.sponsorPaymentDetail, /reverted AFTER approval/);
  assert.equal(summary.feeWei, '34233000000000');
  assert.equal(summary.quotaReservations.length, 1);
  assert.equal(summary.quotaReservations[0].reservedWei, '1500000000000000');
  assert.equal(summary.quotaReservations[0].remainingWei, '17000000000000000');
});

/* ════════════════════════════════════════════════════════════════════════════
 * 3. Contradictory evidence is reported, never resolved by preference
 * ════════════════════════════════════════════════════════════════════════════ */

test('RC-11 a QuotaReserved log AND a sender-charged balance is a reported conflict', () => {
  /*
   * Neither piece of evidence is discarded. If a log says the sponsor reserved
   * quota while the sender's balance also fell by the fee, RAKSA states the
   * conflict instead of picking the answer that looks nicer.
   */
  const tx = RECORDED.Challenge02;
  const contradictory: ReceiptFeeEvidence = {
    senderBalance: {
      address: tx.from,
      blockNumberBefore: (BigInt(tx.blockNumber) - 1n).toString(),
      blockNumberAfter: tx.blockNumber,
      balanceBeforeWei: '20000000000000000',
      /* The fee, but not zero — as if the sender had also been charged. */
      balanceAfterWei: (20_000_000_000_000_000n - 34_233_000_000_000n).toString(),
      deltaWei: '-34233000000000',
    },
    senderBalanceFailure: null,
  };

  const summary = summarize(recordedReceipt(tx), contradictory);
  assert.equal(summary.sponsorPayment, 'CONFLICTING_EVIDENCE');
  assert.equal(summary.feeBearer, 'SENDER');
  assert.match(summary.sponsorPaymentDetail, /conflict/);
});

test('RC-12 a sender delta that is neither zero nor the fee is MIXED_OR_UNEXPLAINED', () => {
  const tx = RECORDED.A;
  const odd: ReceiptFeeEvidence = {
    senderBalance: {
      address: tx.from,
      blockNumberBefore: (BigInt(tx.blockNumber) - 1n).toString(),
      blockNumberAfter: tx.blockNumber,
      balanceBeforeWei: '20000000000000000',
      balanceAfterWei: '19999000000000000', // -1e12, not the 34,266e9 fee
      deltaWei: '-1000000000000',
    },
    senderBalanceFailure: null,
  };

  const summary = summarize(recordedReceipt(tx), odd);
  assert.equal(summary.feeBearer, 'MIXED_OR_UNEXPLAINED');
  assert.match(summary.feeBearerDetail, /neither zero nor the gas fee/);
});

test('RC-13 the delta is recomputed from the two balances, not trusted from the caller', () => {
  /*
   * A mis-computed `deltaWei` field must not mis-attribute the fee. The two
   * balances are the observation; the delta is derived.
   */
  const tx = RECORDED.C;
  const lying: ReceiptFeeEvidence = {
    senderBalance: {
      address: tx.from,
      blockNumberBefore: (BigInt(tx.blockNumber) - 1n).toString(),
      blockNumberAfter: tx.blockNumber,
      balanceBeforeWei: '20000000000000000',
      /* The real delta here is zero… */
      balanceAfterWei: '20000000000000000',
      /* …but the caller's field claims the fee was charged. */
      deltaWei: '-28612000000000',
    },
    senderBalanceFailure: null,
  };

  const summary = summarize(recordedReceipt(tx), lying);
  assert.equal(summary.feeBearer, 'SPONSOR', 'recomputed delta is zero, so the sender was not charged');
});

test('RC-14 an unparseable balance observation is UNREAD, never a zero delta', () => {
  const summary = summarize(recordedReceipt(RECORDED.C), {
    senderBalance: {
      address: RECORDED.C.from,
      blockNumberBefore: '1',
      blockNumberAfter: '2',
      balanceBeforeWei: 'not-a-number',
      balanceAfterWei: 'also-not',
      deltaWei: '0',
    },
    senderBalanceFailure: null,
  });
  assert.equal(summary.feeBearer, 'UNVERIFIED');
});

/* ════════════════════════════════════════════════════════════════════════════
 * 4. The receipt `payer` field is explicitly documented as non-proof
 * ════════════════════════════════════════════════════════════════════════════ */

test('RC-15 every summary carries the payer-field limitation and cites recorded tx C', () => {
  const summary = summarize(recordedReceipt(RECORDED.C), recordedBalance(RECORDED.C));
  const limitation = summary.limitations.find((l) => l.includes('payer field echoes'));
  assert.ok(limitation, 'the payer-field limitation must always be present');
  assert.match(limitation, /0xb3b00898/);
  assert.match(limitation, /0xfa219f/);
  assert.match(limitation, /never treated as payment proof/);
});
