/**
 * RAKSA — receipt inspection summary.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS MODULE SEPARATES (three different questions, three answers)
 * ─────────────────────────────────────────────────────────────────────────────
 * 1. Did the transaction EXECUTE?        receipt `status` (1 success / 0 failed).
 * 2. Did a SPONSOR pay?                  only verifiable sponsorship evidence.
 * 3. Was sponsor QUOTA consumed?         only the decoded `QuotaReserved`
 *                                        reservation, when such a log exists.
 *
 * A failed receipt alone proves NONE of the payment facts: on Pharos a
 * sponsor decline is still included with status 0x0 and the sender pays,
 * while an approved-then-reverted call also has status 0x0 but the sponsor
 * HAS reserved quota. Status therefore never appears below as payment
 * evidence.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * R18.3 CORRECTION — A RECEIPT `payer` FIELD IS NOT PROOF OF SPONSORSHIP
 * ─────────────────────────────────────────────────────────────────────────────
 * R18.0/R18.1 treated a node-reported `payer` as sponsorship evidence in its
 * own right (`SPONSOR_PAYER_REPORTED`). The recorded on-chain evidence proves
 * that reading wrong:
 *
 *   tx C  (0xb3b00898…, block 34421140, status 0x0) carries
 *         `payer = 0xfa219f…` on its receipt, yet the sender's balance fell by
 *         exactly the gas fee (28,612 × 1 gwei) and the sponsor budget did not
 *         move. The sender paid. The receipt still echoed the declared payer.
 *
 * So on this chain the receipt `payer` field echoes the payer the transaction
 * DECLARED, whether or not that payer actually paid. It is a statement about
 * the envelope, not about the money.
 *
 * What actually settles who paid, per the official kit's forensics rules
 * (`pharos-challenge-kit/lib/forensics.mjs`), is the SENDER BALANCE DELTA
 * across the receipt's block:
 *
 *   delta === 0            → the sender was not charged
 *   delta === -(gasUsed × effectiveGasPrice) → the sender paid the fee
 *   anything else          → mixed or unexplained
 *
 * This module therefore:
 *   - never upgrades a bare `payer` field to sponsorship evidence;
 *   - uses a decoded ChallengeSponsor `QuotaReserved` log as the only proof
 *     that the sponsor APPROVED and reserved quota;
 *   - uses the sender balance delta, when the caller could read it, to decide
 *     who actually bore the fee; and
 *   - reports CONFLICTING_EVIDENCE rather than choosing when the two disagree.
 *
 * Pure and read-only: it classifies an already-fetched receipt object
 * (parsed by `receipt-parser.ts`) plus an already-read balance observation and
 * performs no I/O of its own.
 */

import { keccak256, toHex } from 'viem';
import type { SponsoredTransactionReceipt } from '../types.js';

/** The ChallengeSponsor contract (canonical role table, `src/network.ts`). */
export const CHALLENGE_SPONSOR_ADDRESS = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';

/**
 * `QuotaReserved(address,uint64,uint256,uint256)` topic 0, from the official
 * kit's `contracts/ChallengeSponsor.sol` event declaration:
 * `event QuotaReserved(address indexed sender, uint64 indexed nonce,
 * uint256 reservedWei, uint256 remainingWei)`.
 */
export const QUOTA_RESERVED_TOPIC0 = keccak256(
  toHex('QuotaReserved(address,uint64,uint256,uint256)'),
);

export type ExecutionOutcome = 'SUCCEEDED' | 'FAILED';

/**
 * What the evidence establishes about SPONSOR PAYMENT.
 *
 * Closed set. Every value is either something a decoded on-chain artefact
 * proves, or an explicit statement that nothing was proved.
 *
 * Note what is absent: there is no value meaning "the receipt named a payer,
 * so the sponsor paid". That inference was the R18.0 defect.
 */
export type SponsorPaymentEvidence =
  /**
   * A ChallengeSponsor `QuotaReserved` log was decoded from this receipt. The
   * sponsor approved the call and reserved quota for it. This is the strongest
   * payment evidence a receipt can carry.
   */
  | 'SPONSOR_QUOTA_RESERVED'
  /**
   * The receipt names a payer other than the sender, but NO `QuotaReserved`
   * log was decoded. The field is a statement about the declared payer, and
   * the recorded tx C proves the sender can pay while the field still names the
   * sponsor. NOT proof of sponsorship on its own.
   */
  | 'SPONSOR_PAYER_REPORTED_UNCONFIRMED'
  /**
   * The sender's balance fell by exactly the gas fee and no sponsor payment
   * evidence exists. The sender bore the cost. (On a 0x53 transaction this is
   * the signature of a sponsor decline at execution; the receipt alone does not
   * record the decline reason, so it is not asserted here.)
   */
  | 'SENDER_PAID_NO_SPONSOR_EVIDENCE'
  /**
   * The evidence disagrees with itself: a `QuotaReserved` log exists yet the
   * sender was also charged the fee. Reported as a conflict, never resolved by
   * preferring one side.
   */
  | 'CONFLICTING_EVIDENCE'
  /** Nothing established who paid. */
  | 'UNVERIFIED';

/**
 * Who actually bore the gas fee, as far as the evidence goes.
 *
 * Derived from the sender balance delta when one could be read, never from the
 * receipt's `payer` field alone.
 */
export type FeeBearer =
  /** The sender's balance was unchanged across the block and a payer is named. */
  | 'SPONSOR'
  /** The sender's balance fell by exactly `gasUsed × effectiveGasPrice`. */
  | 'SENDER'
  /** The sender's balance moved by something other than zero or the fee. */
  | 'MIXED_OR_UNEXPLAINED'
  /** No sender balance observation exists, so who paid is unknown. */
  | 'UNVERIFIED';

/**
 * A sender balance observation spanning the receipt's block.
 *
 * Two `eth_getBalance` reads: one at `blockNumber - 1` and one at
 * `blockNumber`. Both are pure reads. The delta is computed here with exact
 * bigint arithmetic and kept as a decimal string (JSON has no bigint).
 */
export interface SenderBalanceObservation {
  readonly address: string;
  readonly blockNumberBefore: string;
  readonly blockNumberAfter: string;
  readonly balanceBeforeWei: string;
  readonly balanceAfterWei: string;
  /** `balanceAfterWei - balanceBeforeWei`, exact, signed, decimal string. */
  readonly deltaWei: string;
}

/** Optional evidence the caller gathered alongside the receipt. */
export interface ReceiptFeeEvidence {
  /**
   * Sender balance before/after the receipt's block. `null`/omitted when the
   * caller could not read it — which must never be read as "delta zero".
   */
  readonly senderBalance?: SenderBalanceObservation | null;
  /**
   * Why a balance read was attempted and failed. Surfaced in the limitations so
   * an unread balance is visibly unread rather than silently absent.
   */
  readonly senderBalanceFailure?: string | null;
}

export interface DecodedQuotaReservation {
  readonly logIndex: number;
  readonly sender: string;
  readonly reservedWei: string;
  readonly remainingWei: string | null;
}

export interface ReceiptSummary {
  readonly transactionHash: string;
  readonly execution: ExecutionOutcome;
  readonly blockNumber: string;
  readonly gasUsed: string;
  readonly effectiveGasPriceWei: string;
  /** `gasUsed × effectiveGasPrice`, exact bigint arithmetic. */
  readonly feeWei: string;
  readonly from: string;
  readonly to: string | null;
  readonly valueWei: string;
  /** Receipt `type` as the node reported it (e.g. `0x53`), when supplied. */
  readonly type: string | null;
  /** Node-reported payer when the receipt carries one; otherwise null. */
  readonly payer: string | null;
  /** True when the receipt names a payer other than the sender. NOT proof. */
  readonly payerIsSponsor: boolean;
  readonly sponsorPayment: SponsorPaymentEvidence;
  readonly sponsorPaymentDetail: string;
  readonly feeBearer: FeeBearer;
  readonly feeBearerDetail: string;
  /** The balance observation the fee attribution used, or `null`. */
  readonly senderBalance: SenderBalanceObservation | null;
  /** Decoded ChallengeSponsor quota reservations in this receipt's logs. */
  readonly quotaReservations: readonly DecodedQuotaReservation[];
  readonly logCount: number;
  readonly limitations: readonly string[];
}

function decodeQuotaReservation(
  log: SponsoredTransactionReceipt['logs'][number],
  logIndex: number,
): DecodedQuotaReservation | null {
  if (log.address.toLowerCase() !== CHALLENGE_SPONSOR_ADDRESS.toLowerCase()) return null;
  if (log.topics[0]?.toLowerCase() !== QUOTA_RESERVED_TOPIC0.toLowerCase()) return null;

  const senderTopic = log.topics[1] ?? '';
  const sender = senderTopic.length === 66 ? `0x${senderTopic.slice(26)}` : '';
  const data = log.data.startsWith('0x') ? log.data.slice(2) : log.data;
  let reservedWei = '0';
  let remainingWei: string | null = null;
  try {
    if (data.length >= 64) reservedWei = BigInt(`0x${data.slice(0, 64)}`).toString();
    if (data.length >= 128) remainingWei = BigInt(`0x${data.slice(64, 128)}`).toString();
  } catch {
    /* malformed data stays at the stated defaults; never invented */
  }
  return { logIndex, sender, reservedWei, remainingWei };
}

/** What the sender's balance delta establishes about who paid. */
type DeltaFinding =
  | { readonly kind: 'UNREAD' }
  | { readonly kind: 'UNCHANGED' }
  | { readonly kind: 'PAID_FEE' }
  | { readonly kind: 'OTHER'; readonly deltaWei: string };

function classifyDelta(
  observation: SenderBalanceObservation | null | undefined,
  feeWei: bigint,
): DeltaFinding {
  if (observation === null || observation === undefined) return { kind: 'UNREAD' };

  let before: bigint;
  let after: bigint;
  try {
    before = BigInt(observation.balanceBeforeWei);
    after = BigInt(observation.balanceAfterWei);
  } catch {
    /* An unparseable observation is an unread one, never a zero delta. */
    return { kind: 'UNREAD' };
  }

  /*
   * The delta is recomputed from the two balances rather than trusted from the
   * caller's `deltaWei`, so a mis-computed field cannot mis-attribute the fee.
   */
  const delta = after - before;
  if (delta === 0n) return { kind: 'UNCHANGED' };
  if (delta === -feeWei) return { kind: 'PAID_FEE' };
  return { kind: 'OTHER', deltaWei: delta.toString() };
}

/**
 * Classify a parsed receipt. `rawType` is the receipt's `type` field as
 * reported by the node (e.g. `0x53`), when the caller read it; it is echoed
 * into the summary rather than treated as payment proof by itself.
 *
 * `evidence` carries what the caller could read alongside the receipt. Omitting
 * it is safe: every payment conclusion that needs it degrades to `UNVERIFIED`,
 * never to a guess.
 */
export function summarizeReceipt(
  receipt: SponsoredTransactionReceipt,
  rawType: string | null = null,
  evidence: ReceiptFeeEvidence = {},
): ReceiptSummary {
  const execution: ExecutionOutcome = receipt.status === 1 ? 'SUCCEEDED' : 'FAILED';
  const feeWei = receipt.gasUsed * receipt.gasPrice;

  const quotaReservations = receipt.logs
    .map((log, index) => decodeQuotaReservation(log, index))
    .filter((entry): entry is DecodedQuotaReservation => entry !== null);

  const payer = receipt.payer ?? null;
  const payerIsSponsor = payer !== null && payer.toLowerCase() !== receipt.from.toLowerCase();

  const observation = evidence.senderBalance ?? null;
  const delta = classifyDelta(observation, feeWei);

  /* ── Who actually paid? ─────────────────────────────────────────────────── */
  let feeBearer: FeeBearer;
  let feeBearerDetail: string;
  switch (delta.kind) {
    case 'UNREAD':
      feeBearer = 'UNVERIFIED';
      feeBearerDetail =
        'No sender balance observation is available for this block, so who bore the gas ' +
        'fee cannot be established from this receipt. The receipt’s payer field records the ' +
        'payer the transaction declared; it does not by itself show who paid.';
      break;
    case 'UNCHANGED':
      if (payer !== null) {
        feeBearer = 'SPONSOR';
        feeBearerDetail =
          `The sender’s balance was unchanged across block ${receipt.blockNumber.toString()} ` +
          `(read at ${observation?.blockNumberBefore ?? '?'} → ${observation?.blockNumberAfter ?? '?'}), ` +
          `so the sender did not pay the ${feeWei.toString()} wei fee, and the receipt names ` +
          `${payer} as payer.`;
      } else {
        feeBearer = 'UNVERIFIED';
        feeBearerDetail =
          `The sender’s balance was unchanged across block ${receipt.blockNumber.toString()}, so the ` +
          'sender did not pay the fee, but the receipt names no payer: who paid is not identified.';
      }
      break;
    case 'PAID_FEE':
      feeBearer = 'SENDER';
      feeBearerDetail =
        `The sender’s balance fell by exactly the gas fee (${feeWei.toString()} wei = ` +
        `${receipt.gasUsed.toString()} gas × ${receipt.gasPrice.toString()} wei) across block ` +
        `${receipt.blockNumber.toString()}, so the sender bore the cost.`;
      break;
    case 'OTHER':
      feeBearer = 'MIXED_OR_UNEXPLAINED';
      feeBearerDetail =
        `The sender’s balance changed by ${delta.deltaWei} wei across block ` +
        `${receipt.blockNumber.toString()}, which is neither zero nor the gas fee ` +
        `(-${feeWei.toString()} wei). Who bore the fee is not attributable from this evidence.`;
      break;
  }

  /* ── What does the SPONSOR evidence establish? ──────────────────────────── */
  let sponsorPayment: SponsorPaymentEvidence;
  let sponsorPaymentDetail: string;

  const reservedTotal = quotaReservations.reduce((sum, r) => sum + BigInt(r.reservedWei), 0n);

  if (quotaReservations.length > 0 && delta.kind === 'PAID_FEE') {
    /*
     * The two pieces of evidence contradict each other. RAKSA reports the
     * conflict and does not pick a winner: either the log belongs to a
     * different accounting path or the balance read spans something else, and
     * neither possibility is established here.
     */
    sponsorPayment = 'CONFLICTING_EVIDENCE';
    sponsorPaymentDetail =
      `ChallengeSponsor emitted QuotaReserved reserving ${reservedTotal.toString()} wei, yet the ` +
      `sender’s balance also fell by exactly the gas fee. These two facts conflict, so who paid ` +
      'is reported as unresolved rather than decided.';
  } else if (quotaReservations.length > 0) {
    sponsorPayment = 'SPONSOR_QUOTA_RESERVED';
    sponsorPaymentDetail =
      `ChallengeSponsor emitted QuotaReserved reserving ${reservedTotal.toString()} wei of quota ` +
      'budget for this transaction. ' +
      (execution === 'FAILED'
        ? 'The target call reverted AFTER approval, so the reservation stands and the ' +
          'sponsor pays for the gas used.'
        : 'The call executed successfully after approval.');
  } else if (delta.kind === 'PAID_FEE') {
    sponsorPayment = 'SENDER_PAID_NO_SPONSOR_EVIDENCE';
    sponsorPaymentDetail =
      'The sender’s balance fell by exactly the gas fee and no ChallengeSponsor QuotaReserved ' +
      'log was decoded, so the sponsor did not pay this transaction. ' +
      (payer !== null
        ? `The receipt still names ${payer} as payer: on this chain that field echoes the ` +
          'declared payer even when the sender actually paid, so it is not proof of sponsorship.'
        : '');
  } else if (payerIsSponsor) {
    sponsorPayment = 'SPONSOR_PAYER_REPORTED_UNCONFIRMED';
    sponsorPaymentDetail =
      `The receipt reports payer ${payer}${rawType ? ` (type ${rawType})` : ''}, but no ` +
      'ChallengeSponsor QuotaReserved log was decoded and no sender balance observation ' +
      'confirms the sender was not charged. A receipt payer field records the payer the ' +
      'transaction declared; it does not by itself prove who paid.';
  } else if (payer !== null) {
    sponsorPayment = 'UNVERIFIED';
    sponsorPaymentDetail =
      'The receipt reports the sender itself as payer. No separate sponsor payment ' +
      'evidence was found in the payer field or logs.';
  } else {
    sponsorPayment = 'UNVERIFIED';
    sponsorPaymentDetail =
      'No payer field and no ChallengeSponsor QuotaReserved log were found, so who ' +
      'paid cannot be verified from this receipt' +
      (execution === 'FAILED'
        ? '. A failed receipt alone does not prove who paid for gas.'
        : '.');
  }

  const limitations: string[] = [
    'Execution status and payment are reported separately: a successful call does not ' +
      'by itself prove sponsorship, and a failed call does not by itself prove the sender paid.',
    'Quota consumption is stated only when a QuotaReserved log was decoded; otherwise it is unknown, not zero.',
    'The receipt’s payer field echoes the payer the transaction declared. Recorded tx C ' +
      '(0xb3b00898…, block 34421140) carries payer 0xfa219f… while the sender paid the fee, so ' +
      'that field is never treated as payment proof on its own.',
  ];
  if (receipt.revertReason !== undefined) {
    limitations.push(`The node supplied a revert reason: ${receipt.revertReason}`);
  } else if (execution === 'FAILED') {
    limitations.push(
      'No revert reason is present in the receipt, so WHY it failed is unknown and is not guessed.',
    );
  }
  if (observation === null) {
    const why = evidence.senderBalanceFailure;
    limitations.push(
      'Sender balance before/after the block was not read' +
        (why ? ` (${why})` : '') +
        ', so the fee bearer is UNVERIFIED. This is an absent observation, not a zero delta.',
    );
  }
  if (payer === null && quotaReservations.length === 0 && observation === null) {
    limitations.push(
      'Sender-paid gas is the likely reading only when no sponsor evidence exists; it is ' +
        'labelled UNVERIFIED here rather than asserted.',
    );
  }

  return {
    transactionHash: receipt.transactionHash,
    execution,
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPriceWei: receipt.gasPrice.toString(),
    feeWei: feeWei.toString(),
    from: receipt.from,
    to: receipt.to ?? null,
    valueWei: receipt.value.toString(),
    type: rawType,
    payer,
    payerIsSponsor,
    sponsorPayment,
    sponsorPaymentDetail,
    feeBearer,
    feeBearerDetail,
    senderBalance: observation,
    quotaReservations,
    logCount: receipt.logs.length,
    limitations,
  };
}
