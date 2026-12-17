/**
 * RAKSA Lens — Transaction Analysis
 * 
 * Analyzes sponsored transactions and receipts to extract:
 * - Payer attribution (from original transaction)
 * - Gas usage and fees
 * - Execution result and revert reasons
 * - Event logs and analysis
 * 
 * Note: Payer information must be extracted from original transaction,
 * not from receipt alone. This is verified in Phase 1 testing.
 */

import type { Address, Hex } from 'viem';
import { getAddress } from 'viem';
import type {
  SponsoredTransaction,
  SponsoredTransactionReceipt,
  TransactionAnalysisReport,
  TransactionLog,
} from './types.js';

/**
 * Parse transaction receipt status
 */
function parseReceiptStatus(status: 1 | 0 | undefined): 'SUCCESS' | 'REVERTED' {
  return status === 1 ? 'SUCCESS' : 'REVERTED';
}

/**
 * Calculate actual fee from receipt
 */
export function calculateActualFee(receipt: SponsoredTransactionReceipt): bigint {
  return receipt.gasUsed * receipt.gasPrice;
}

/**
 * Attribute payer from sponsored transaction
 * 
 * CRITICAL: The payer is stored in the type 0x53 transaction structure,
 * NOT in the standard receipt. Must extract from original transaction.
 * 
 * This is a key verification finding from Phase 1 testing.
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

/**
 * Analyze transaction execution result
 */
function analyzeExecutionResult(
  receipt: SponsoredTransactionReceipt
): 'SUCCESS' | 'REVERTED' | 'OUT_OF_GAS' | 'REJECTED' {
  if (receipt.status === 1) {
    return 'SUCCESS';
  }

  // Heuristic: if gasUsed equals gasLimit, likely out of gas
  // This is not reliable, but helpful for analysis
  if (receipt.gasUsed === receipt.gasLimit) {
    return 'OUT_OF_GAS';
  }

  return 'REVERTED';
}

/**
 * Analyze transaction receipt
 * 
 * Extracts all relevant information from receipt and transaction
 */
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

/**
 * Calculate effective gas price used
 */
export function getEffectiveGasPrice(receipt: SponsoredTransactionReceipt): bigint {
  return receipt.gasPrice;
}

/**
 * Calculate gas refund (if any)
 * 
 * Note: Refund behavior on reverted calls is unverified in Phase 1.
 * Assume full fee charged until verified otherwise.
 */
export function getGasRefund(
  receipt: SponsoredTransactionReceipt
): bigint {
  // Phase 1 finding: Refund behavior unknown
  // Conservative approach: assume no refund
  return 0n;
}

/**
 * Check if transaction was successfully executed
 */
export function wasSuccessful(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.status === 1;
}

/**
 * Check if transaction reverted
 */
export function didRevert(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.status === 0;
}

/**
 * Check if transaction likely ran out of gas
 */
export function ranOutOfGas(receipt: SponsoredTransactionReceipt): boolean {
  return receipt.gasUsed === receipt.gasLimit && receipt.status === 0;
}

/**
 * Find logs from specific contract
 */
export function findLogsFromContract(
  logs: TransactionLog[],
  contractAddress: Address
): TransactionLog[] {
  const normalized = getAddress(contractAddress);
  return logs.filter(log => getAddress(log.address) === normalized);
}

/**
 * Find logs with specific topic
 */
export function findLogsWithTopic(
  logs: TransactionLog[],
  topic: Hex
): TransactionLog[] {
  return logs.filter(log => log.topics.includes(topic));
}

/**
 * Decode transfer event
 * 
 * Standard ERC20/ERC721 Transfer event:
 * signature: Transfer(address indexed from, address indexed to, uint256 value)
 * topic[0]: keccak256("Transfer(address,address,uint256)")
 * topic[1]: from (indexed)
 * topic[2]: to (indexed)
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
    // Extract addresses from topics (remove 0x prefix and pad to 20 bytes)
    const from = `0x${log.topics[1].slice(-40)}` as Address;
    const to = `0x${log.topics[2].slice(-40)}` as Address;

    // Extract amount from data
    const amount = BigInt(log.data || '0x0');

    return { from, to, amount };
  } catch {
    return null;
  }
}

/**
 * Find all transfer events in transaction
 */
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

/**
 * Calculate gas efficiency
 * 
 * Returns: cost per byte of call data + returned data
 */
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

/**
 * Compare two transactions by fee
 */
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

/**
 * Export transaction analysis as JSON
 */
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

/**
 * Export transaction analysis as human-readable text
 */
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
