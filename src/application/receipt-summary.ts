/**
 * RAKSA — receipt inspection summary.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS MODULE SEPARATES (three different questions, three answers)
 * ─────────────────────────────────────────────────────────────────────────────
 * 1. Did the transaction EXECUTE?        receipt `status` (1 success / 0 failed).
 * 2. Did a SPONSOR pay?                  only verifiable sponsorship evidence:
 *                                        a node-reported `payer`, or a
 *                                        ChallengeSponsor `QuotaReserved` log.
 * 3. Was sponsor QUOTA consumed?         only the decoded `QuotaReserved`
 *                                        reservation, when such a log exists.
 *
 * A failed receipt alone proves NONE of the payment facts: on Pharos a
 * sponsor decline is still included with status 0x0 and the sender pays,
 * while an approved-then-reverted call also has status 0x0 but the sponsor
 * HAS reserved quota. Status therefore never appears below as payment
 * evidence — only the payer field and the decoded log do.
 *
 * Pure and read-only: it classifies an already-fetched receipt object
 * (parsed by `receipt-parser.ts`) and performs no I/O of its own.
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
export type SponsorPaymentEvidence =
  | 'SPONSOR_PAYER_REPORTED'
  | 'SPONSOR_QUOTA_RESERVED'
  | 'UNVERIFIED';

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
  /** Node-reported payer when the receipt carries one; otherwise null. */
  readonly payer: string | null;
  readonly sponsorPayment: SponsorPaymentEvidence;
  readonly sponsorPaymentDetail: string;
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

/**
 * Classify a parsed receipt. `rawType` is the receipt's `type` field as
 * reported by the node (e.g. `0x53`), when the caller read it; it is echoed
 * into the limitations rather than treated as payment proof by itself.
 */
export function summarizeReceipt(
  receipt: SponsoredTransactionReceipt,
  rawType: string | null = null,
): ReceiptSummary {
  const execution: ExecutionOutcome = receipt.status === 1 ? 'SUCCEEDED' : 'FAILED';
  const feeWei = receipt.gasUsed * receipt.gasPrice;

  const quotaReservations = receipt.logs
    .map((log, index) => decodeQuotaReservation(log, index))
    .filter((entry): entry is DecodedQuotaReservation => entry !== null);

  const payer = receipt.payer ?? null;

  let sponsorPayment: SponsorPaymentEvidence;
  let sponsorPaymentDetail: string;
  if (payer !== null && payer.toLowerCase() !== receipt.from.toLowerCase()) {
    sponsorPayment = 'SPONSOR_PAYER_REPORTED';
    sponsorPaymentDetail =
      `The node reports payer ${payer} on this receipt${rawType ? ` (type ${rawType})` : ''}: ` +
      'a sponsor other than the sender is recorded as the payer.';
  } else if (quotaReservations.length > 0) {
    sponsorPayment = 'SPONSOR_QUOTA_RESERVED';
    const total = quotaReservations.reduce((sum, r) => sum + BigInt(r.reservedWei), 0n);
    sponsorPaymentDetail =
      `ChallengeSponsor emitted QuotaReserved reserving ${total.toString()} wei of quota ` +
      'budget for this transaction. ' +
      (execution === 'FAILED'
        ? 'The target call reverted AFTER approval, so the reservation stands and the ' +
          'sponsor pays for the gas used.'
        : 'The call executed successfully after approval.');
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
  ];
  if (receipt.revertReason !== undefined) {
    limitations.push(`The node supplied a revert reason: ${receipt.revertReason}`);
  } else if (execution === 'FAILED') {
    limitations.push(
      'No revert reason is present in the receipt, so WHY it failed is unknown and is not guessed.',
    );
  }
  if (payer === null && quotaReservations.length === 0) {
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
    payer,
    sponsorPayment,
    sponsorPaymentDetail,
    quotaReservations,
    logCount: receipt.logs.length,
    limitations,
  };
}
