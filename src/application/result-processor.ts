/**
 * RAKSA Transaction Result Processor
 * 
 * Connects Lens (transaction analysis) and Intelligence (monitoring) systems.
 * Correct Phase 2A type usage.
 */

import type {
  SponsoredTransaction,
  SponsoredTransactionReceipt,
  TransactionAnalysisReport,
} from '../types.js';
import {
  analyzeTransaction,
} from '../lens.js';
import { IntelligenceSystem } from '../intelligence.js';

export interface TransactionResultMetadata {
  transactionHash: string;
  sponsorAddress: string | null;
  senderAddress: string;
  success: boolean;
  gasUsed: bigint;
  gasPrice: bigint;
  actualFeeWei: bigint;
  timestamp: number;
}

export interface ResultProcessorConfig {
  intelligence: IntelligenceSystem;
}

/**
 * Transaction Result Processor
 */
export class TransactionResultProcessor {
  private intelligence: IntelligenceSystem;

  constructor(config: ResultProcessorConfig) {
    this.intelligence = config.intelligence;
  }

  /**
   * Process a completed transaction result
   * 
   * Flow: receipt → analyzeTransaction → analysis → metadata → intelligence
   */
  processResult(
    originalTransaction: SponsoredTransaction,
    receipt: SponsoredTransactionReceipt | null
  ): TransactionResultMetadata | null {
    if (!receipt) {
      return null;
    }

    try {
      // Step 1: Analyze transaction using Lens
      let analysis: TransactionAnalysisReport;
      try {
        analysis = analyzeTransaction(originalTransaction, receipt);
      } catch (error) {
        console.error('Failed to analyze transaction:', error);
        return null;
      }

      // Step 2: Extract metadata
      const success = receipt.status === 1;
      const sponsorAddress = receipt.payer ?? null;

      const metadata: TransactionResultMetadata = {
        transactionHash: receipt.transactionHash,
        sponsorAddress,
        senderAddress: receipt.from,
        success,
        gasUsed: receipt.gasUsed,
        gasPrice: receipt.gasPrice,
        actualFeeWei: receipt.actualFee ?? 0n,
        timestamp: Date.now(),
      };

      // Step 3: Publish to Intelligence
      try {
        this.publishToIntelligence(metadata);
      } catch (error) {
        console.error('Failed to publish to Intelligence:', error);
      }

      return metadata;
    } catch (error) {
      console.error('Failed to process result:', error);
      return null;
    }
  }

  private publishToIntelligence(metadata: TransactionResultMetadata): void {
    if (!metadata.sponsorAddress) {
      return;
    }

    this.intelligence.recordTransaction(
      metadata.sponsorAddress as `0x${string}`,
      {
        transactionHash: metadata.transactionHash as `0x${string}`,
        payer: metadata.sponsorAddress as `0x${string}`,
        sender: metadata.senderAddress as `0x${string}`,
        status: metadata.success ? 'SUCCESS' : 'REVERTED',
        gasUsed: metadata.gasUsed,
        gasPrice: metadata.gasPrice,
        totalFee: metadata.actualFeeWei,
      }
    );
  }

  getIntelligence(): IntelligenceSystem {
    return this.intelligence;
  }
}

export function createResultProcessor(): TransactionResultProcessor {
  const intelligence = new IntelligenceSystem();

  return new TransactionResultProcessor({
    intelligence,
  });
}

export function wasTransactionSuccessful(metadata: TransactionResultMetadata): boolean {
  return metadata.success;
}

export function formatResultMetadata(metadata: TransactionResultMetadata): string {
  const status = metadata.success ? 'success' : 'reverted';
  const gas = `${metadata.gasUsed} gas`;
  const fee = `${metadata.actualFeeWei} wei`;

  return `[${status}] ${metadata.transactionHash.substring(0, 10)}... (${gas}, ${fee})`;
}
