/**
 * Transaction analysis: payer attribution, gas usage and fees, execution
 * result, and event decoding.
 *
 * Payer information comes from the original type 0x53 transaction, not from the
 * receipt alone.
 */

import type { Address, Hex } from 'viem';
import { getAddress } from 'viem';
import type {
  SponsoredTransaction,
  SponsoredTransactionReceipt,
  TransactionAnalysisReport,
  TransactionLog,
} from './types.js';

/** Parse receipt status. */
function parseReceiptStatus(status: 1 | 0 | undefined): 'SUCCESS' | 'REVERTED' {
  return status === 1 ? 'SUCCESS' : 'REVERTED';
}

/** Calculate actual fee from a receipt. */
export function calculateActualFee(receipt: SponsoredTransactionReceipt): bigint {
  return receipt.gasUsed * receipt.gasPrice;
}

/**
 * Attribute the payer from the original sponsored transaction. The payer is
 * stored in the type 0x53 transaction, not in the standard receipt.
 */
export function attributePayer(
  tx: SponsoredTransaction
): Address {
  if (!tx.payer) {
    throw new Error('Transaction does not have payer field. Not a sponsored transaction?');
  }

  try {
    return getAddress(tx.payer); // Validate checksum
  } catch (error) {
    throw new Error(`Invalid payer address in transaction: ${tx.payer}`);
  }
}

/** Analyze execution result from a receipt. */
function analyzeExecutionResult(
  receipt: SponsoredTransactionReceipt
): 'SUCCESS' | 'REVERTED' | 'OUT_OF_GAS' | 'REJECTED' {
  if (receipt.status === 1) {
    return 'SUCCESS';
  }

  // Heuristic: gasUsed equal to gasLimit suggests out of gas; not reliable.
  if (receipt.gasUsed === receipt.gasLimit) {
    return 'OUT_OF_GAS';
  }

  return 'REVERTED';
}

/** Analyze a transaction and its receipt into a report. */
export function analyzeTransaction(
  tx: SponsoredTransaction,
  receipt: SponsoredTransactionReceipt
): TransactionAnalysisReport {
  // Attribute payer from transaction (not receipt)
  const payer = attributePayer(tx);

  // Extract sender - use receipt's from field
  const sender = receipt.from ?? tx.payer;

  // Calculate fee
  const totalFee = calculateActualFee(receipt);

  // Analyze execution result
  const executionResult = analyzeExecutionResult(receipt);

  // Extract revert reason if available
  const revertReason = receipt.revertReason;

  // Determine if USD conversion available (would need price feed)
  const totalFeeUSD = undefined; // Not available without price feed

  // Build report
  const report: TransactionAnalysisReport = {
    transactionHash: receipt.transactionHash,
    transaction: tx,
    receipt,
    payer,
    sender,
    feeAnalysis: {
      gasUsed: receipt.gasUsed,
      gasPrice: receipt.gasPrice,
      totalFee,
      totalFeeUSD,
    },
    executionResult,
    revertReason: executionResult === 'REVERTED' ? revertReason : undefined,
    events: receipt.logs || [],
    timeline: {
      submittedAt: 0, // Not available from receipt alone
      minedAt: Number(receipt.timestamp),
      blockNumber: receipt.blockNumber,
    },
  };

  return report;
}

/** Effective gas price used. */
export function getEffectiveGasPrice(receipt: SponsoredTransactionReceipt): bigint {
  return receipt.gasPrice;
}

/**
 * Gas refund: conservative 0 until refund behavior is verified; the full fee
 * is assumed charged.
 */
export function getGasRefund(
  receipt: SponsoredTransactionReceipt
): bigint {
  return 0n;
}

/** Whether the transaction executed successfully. */
export function wasSuccessful(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.status === 1;
}

/** Whether the transaction reverted. */
export function didRevert(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.status === 0;
}

/** Whether the transaction likely ran out of gas. */
export function ranOutOfGas(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.gasUsed === receipt.gasLimit && receipt.status === 0;
}

/** Find logs emitted by a contract. */
export function findLogsFromContract(
  logs: TransactionLog[],
  contractAddress: Address
): TransactionLog[] {
  const normalized = getAddress(contractAddress);
  return logs.filter(log => getAddress(log.address) === normalized);
}

/** Find logs containing a topic. */
export function findLogsWithTopic(
  logs: TransactionLog[],
  topic: Hex
): TransactionLog[] {
  return logs.filter(log => log.topics.includes(topic));
}

/**
 * Decode an ERC20/ERC721 Transfer event:
 * topic[0] = keccak256("Transfer(address,address,uint256)"), topic[1] = from,
 * topic[2] = to, data = amount.
 */
export interface DecodedTransferEvent {
  from: Address;
  to: Address;
  amount: bigint;
}

export function decodeTransferEvent(log: TransactionLog): DecodedTransferEvent | null {
  if (log.topics.length < 3) {
    return null;
  }

  try {
    // Topics are 32-byte padded; the address is the last 20 bytes.
    const from = `0x${log.topics[1].slice(-40)}` as Address;
    const to = `0x${log.topics[2].slice(-40)}` as Address;

    // Extract amount from data
    const amount = BigInt(log.data || '0x0');

    return { from, to, amount };
  } catch {
    return null;
  }
}

/** Find all transfer events in the logs. */
export function findTransferEvents(logs: TransactionLog[]): DecodedTransferEvent[] {
  const transfers: DecodedTransferEvent[] = [];

  for (const log of logs) {
    const transfer = decodeTransferEvent(log);
    if (transfer) {
      transfers.push(transfer);
    }
  }

  return transfers;
}

/** Gas used per byte of call data. */
export function calculateGasEfficiency(
  report: TransactionAnalysisReport
): {
  callDataBytes: number;
  gasPerByte: bigint;
} {
  const callDataBytes = (report.transaction.data.length - 2) / 2; // Remove 0x prefix
  const gasPerByte = callDataBytes > 0 
    ? report.feeAnalysis.gasUsed / BigInt(callDataBytes)
    : 0n;

  return { callDataBytes, gasPerByte };
}

/** Compare two reports by total fee. */
export function compareFees(
  report1: TransactionAnalysisReport,
  report2: TransactionAnalysisReport
): {
  cheaper: TransactionAnalysisReport;
  expensive: TransactionAnalysisReport;
  difference: bigint;
  percentDifference: number;
} {
  const fee1 = report1.feeAnalysis.totalFee;
  const fee2 = report2.feeAnalysis.totalFee;

  const cheaper = fee1 <= fee2 ? report1 : report2;
  const expensive = fee1 > fee2 ? report1 : report2;
  const difference = expensive.feeAnalysis.totalFee - cheaper.feeAnalysis.totalFee;
  const percentDifference = Number((difference * 100n) / cheaper.feeAnalysis.totalFee);

  return {
    cheaper,
    expensive,
    difference,
    percentDifference,
  };
}

/** Export a transaction analysis report as JSON. */
export function exportAnalysisAsJSON(report: TransactionAnalysisReport): string {
  return JSON.stringify(
    {
      transactionHash: report.transactionHash,
      payer: report.payer,
      sender: report.sender,
      executionResult: report.executionResult,
      revertReason: report.revertReason,
      gasUsed: report.feeAnalysis.gasUsed.toString(),
      gasPrice: report.feeAnalysis.gasPrice.toString(),
      totalFee: report.feeAnalysis.totalFee.toString(),
      blockNumber: report.receipt.blockNumber.toString(),
      blockHash: report.receipt.blockHash,
      timestamp: report.timeline.minedAt.toString(),
      eventCount: report.events.length,
    },
    null,
    2
  );
}

/** Export a transaction analysis report as human-readable text. */
export function exportAnalysisAsText(report: TransactionAnalysisReport): string {
  const lines: string[] = [
    '=== RAKSA Transaction Analysis ===',
    '',
    `Transaction Hash: ${report.transactionHash}`,
    `Payer (Sponsor): ${report.payer}`,
    `Sender: ${report.sender}`,
    `Execution Result: ${report.executionResult}`,
    '',
    '=== Gas & Fees ===',
    `Gas Used: ${report.feeAnalysis.gasUsed.toString()} units`,
    `Gas Price: ${report.feeAnalysis.gasPrice.toString()} wei/unit`,
    `Total Fee: ${report.feeAnalysis.totalFee.toString()} wei`,
    '',
    '=== Block Info ===',
    `Block Number: ${report.receipt.blockNumber.toString()}`,
    `Block Hash: ${report.receipt.blockHash}`,
    `Timestamp: ${new Date(Number(report.timeline.minedAt) * 1000).toISOString()}`,
    '',
    '=== Events ===',
    `Event Count: ${report.events.length}`,
  ];

  if (report.revertReason) {
    lines.push('');
    lines.push('=== Revert Reason ===');
    lines.push(report.revertReason);
  }

  return lines.join('\n');
}
