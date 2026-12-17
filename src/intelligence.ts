/**
 * RAKSA Intelligence Foundation
 * 
 * Monitoring and analytics for sponsored transactions.
 * Tracks observed on-chain activity without claiming access to unavailable data.
 * 
 * Key distinction: Does not fabricate quota data. Shows UNKNOWN when data unavailable.
 */

import type { Address, Hex } from 'viem';
import type { IntelligenceMetric, SponsoredTransactionReceipt } from './types.js';
import { getAddress } from 'viem';

/**
 * Sponsor Activity Log Entry
 */
export interface SponsorActivityEntry {
  timestamp: number;
  transactionHash: Hex;
  payer: Address;
  sender: Address;
  gasUsed: bigint;
  gasPrice: bigint;
  totalFee: bigint;
  status: 'SUCCESS' | 'REVERTED';
}

/**
 * Sponsor Monitoring State
 */
export class SponsorMonitor {
  private sponsor: Address;
  private activityLog: SponsorActivityEntry[] = [];
  private observedBalance?: bigint;
  private lastUpdateTime: number = 0;

  constructor(sponsorAddress: Address) {
    this.sponsor = getAddress(sponsorAddress);
  }

  /**
   * Record sponsored transaction activity
   */
  recordActivity(entry: Omit<SponsorActivityEntry, 'timestamp'>): void {
    this.activityLog.push({
      ...entry,
      timestamp: Math.floor(Date.now() / 1000),
    });
    this.lastUpdateTime = Math.floor(Date.now() / 1000);
  }

  /**
   * Update observed sponsor balance
   * 
   * Note: This is the OBSERVED on-chain balance, not locked collateral or quota
   */
  updateObservedBalance(balance: bigint): void {
    this.observedBalance = balance;
    this.lastUpdateTime = Math.floor(Date.now() / 1000);
  }

  /**
   * Get observed balance (or UNKNOWN if never observed)
   */
  getObservedBalance(): bigint | 'UNKNOWN' {
    return this.observedBalance ?? 'UNKNOWN';
  }

  /**
   * Get total fees paid by sponsor
   */
  getTotalFeesPaid(): bigint {
    return this.activityLog.reduce((sum, entry) => sum + entry.totalFee, 0n);
  }

  /**
   * Get number of transactions
   */
  getTransactionCount(): number {
    return this.activityLog.length;
  }

  /**
   * Get successful transactions
   */
  getSuccessfulTransactions(): number {
    return this.activityLog.filter(entry => entry.status === 'SUCCESS').length;
  }

  /**
   * Get failed/reverted transactions
   */
  getFailedTransactions(): number {
    return this.activityLog.filter(entry => entry.status === 'REVERTED').length;
  }

  /**
   * Get success rate
   */
  getSuccessRate(): number {
    const total = this.getTransactionCount();
    if (total === 0) return 0;
    return (this.getSuccessfulTransactions() / total) * 100;
  }

  /**
   * Get average fee per transaction
   */
  getAverageFee(): bigint | 'UNKNOWN' {
    const total = this.getTransactionCount();
    if (total === 0) return 'UNKNOWN';
    return this.getTotalFeesPaid() / BigInt(total);
  }

  /**
   * Get fees in time window
   */
  getFeesInWindow(seconds: number): bigint {
    const cutoff = Math.floor(Date.now() / 1000) - seconds;
    return this.activityLog
      .filter(entry => entry.timestamp > cutoff)
      .reduce((sum, entry) => sum + entry.totalFee, 0n);
  }

  /**
   * Get transactions in time window
   */
  getTransactionsInWindow(seconds: number): SponsorActivityEntry[] {
    const cutoff = Math.floor(Date.now() / 1000) - seconds;
    return this.activityLog.filter(entry => entry.timestamp > cutoff);
  }

  /**
   * Estimate remaining budget (if initial budget known)
   * 
   * Note: This is ESTIMATED based on observed fees, not on-chain quota.
   * Returns UNKNOWN if no initial budget set.
   */
  estimateRemainingBudget(initialBudget?: bigint): bigint | 'UNKNOWN' {
    if (!initialBudget) return 'UNKNOWN';
    const spent = this.getTotalFeesPaid();
    if (spent > initialBudget) return 0n; // Over budget
    return initialBudget - spent;
  }

  /**
   * Check if sponsor is running low on budget (advisory)
   */
  isRunningLow(
    threshold: number = 0.2 // 20% remaining
  ): boolean {
    const balance = this.observedBalance;
    if (!balance) return false;

    // Check if estimated spend is approaching balance
    const avgFee = this.getAverageFee();
    if (avgFee === 'UNKNOWN') return false;

    const estimatedCost = avgFee * BigInt(10); // Estimate 10 more txs at current rate
    return estimatedCost > balance * BigInt(Math.round(threshold * 100)) / 100n;
  }

  /**
   * Generate activity metric snapshot
   */
  generateMetric(): IntelligenceMetric {
    return {
      timestamp: Math.floor(Date.now() / 1000),
      sponsor: this.sponsor,
      transactionCount: this.getTransactionCount(),
      totalFeesPaid: this.getTotalFeesPaid(),
      averageFee: this.getAverageFee() === 'UNKNOWN' ? 0n : (this.getAverageFee() as bigint),
      successCount: this.getSuccessfulTransactions(),
      revertCount: this.getFailedTransactions(),
      successRate: this.getSuccessRate(),
    };
  }

  /**
   * Export activity log
   */
  exportActivityLog(): SponsorActivityEntry[] {
    return [...this.activityLog];
  }

  /**
   * Clear activity log
   */
  clearActivityLog(): void {
    this.activityLog = [];
  }

  /**
   * Get last update time
   */
  getLastUpdateTime(): number {
    return this.lastUpdateTime;
  }
}

/**
 * Multi-Sponsor Intelligence System
 */
export class IntelligenceSystem {
  private monitors: Map<Address, SponsorMonitor> = new Map();
  private globalMetrics = {
    totalTransactions: 0,
    totalFeesPaid: 0n,
    successCount: 0,
    failureCount: 0,
  };

  /**
   * Get or create monitor for sponsor
   */
  getMonitor(sponsor: Address): SponsorMonitor {
    const normalized = getAddress(sponsor);
    
    if (!this.monitors.has(normalized)) {
      this.monitors.set(normalized, new SponsorMonitor(normalized));
    }

    return this.monitors.get(normalized)!;
  }

  /**
   * Record transaction across system
   */
  recordTransaction(
    sponsor: Address,
    entry: Omit<SponsorActivityEntry, 'timestamp'>
  ): void {
    const monitor = this.getMonitor(sponsor);
    monitor.recordActivity(entry);

    // Update global metrics
    this.globalMetrics.totalTransactions++;
    this.globalMetrics.totalFeesPaid += entry.totalFee;
    if (entry.status === 'SUCCESS') {
      this.globalMetrics.successCount++;
    } else {
      this.globalMetrics.failureCount++;
    }
  }

  /**
   * Get all monitored sponsors
   */
  getMonitoredSponsors(): Address[] {
    return Array.from(this.monitors.keys());
  }

  /**
   * Get system-wide metrics
   */
  getGlobalMetrics(): {
    totalTransactions: number;
    totalFeesPaid: bigint;
    successCount: number;
    failureCount: number;
    successRate: number;
    averageFeePerTransaction: bigint;
  } {
    const successRate =
      this.globalMetrics.totalTransactions === 0
        ? 0
        : (this.globalMetrics.successCount / this.globalMetrics.totalTransactions) * 100;

    const avgFee =
      this.globalMetrics.totalTransactions === 0
        ? 0n
        : this.globalMetrics.totalFeesPaid / BigInt(this.globalMetrics.totalTransactions);

    return {
      totalTransactions: this.globalMetrics.totalTransactions,
      totalFeesPaid: this.globalMetrics.totalFeesPaid,
      successCount: this.globalMetrics.successCount,
      failureCount: this.globalMetrics.failureCount,
      successRate,
      averageFeePerTransaction: avgFee,
    };
  }

  /**
   * Find sponsor with highest fees
   */
  getHighestSpender(): {
    sponsor: Address;
    totalFees: bigint;
  } | null {
    let highest: { sponsor: Address; totalFees: bigint } | null = null;

    for (const [sponsor, monitor] of this.monitors) {
      const fees = monitor.getTotalFeesPaid();
      if (!highest || fees > highest.totalFees) {
        highest = { sponsor, totalFees: fees };
      }
    }

    return highest;
  }

  /**
   * Find sponsor with best success rate
   */
  getMostReliableSponsor(): {
    sponsor: Address;
    successRate: number;
  } | null {
    let best: { sponsor: Address; successRate: number } | null = null;

    for (const [sponsor, monitor] of this.monitors) {
      const rate = monitor.getSuccessRate();
      if (!best || rate > best.successRate) {
        best = { sponsor, successRate: rate };
      }
    }

    return best;
  }

  /**
   * Generate system report
   */
  generateReport(): string {
    const metrics = this.getGlobalMetrics();
    const highest = this.getHighestSpender();
    const most = this.getMostReliableSponsor();

    const lines: string[] = [
      '=== RAKSA Intelligence System Report ===',
      '',
      '=== Global Metrics ===',
      `Total Transactions: ${metrics.totalTransactions}`,
      `Successful: ${metrics.successCount}`,
      `Failed/Reverted: ${metrics.failureCount}`,
      `Success Rate: ${metrics.successRate.toFixed(2)}%`,
      `Total Fees Paid: ${metrics.totalFeesPaid.toString()} wei`,
      `Average Fee: ${metrics.averageFeePerTransaction.toString()} wei/tx`,
      '',
      `Monitored Sponsors: ${this.monitors.size}`,
    ];

    if (highest) {
      lines.push('');
      lines.push('=== Top Sponsor ===');
      lines.push(`Address: ${highest.sponsor}`);
      lines.push(`Total Fees: ${highest.totalFees.toString()} wei`);
    }

    if (most) {
      lines.push('');
      lines.push('=== Most Reliable Sponsor ===');
      lines.push(`Address: ${most.sponsor}`);
      lines.push(`Success Rate: ${most.successRate.toFixed(2)}%`);
    }

    lines.push('');
    lines.push('=== Per-Sponsor Breakdown ===');
    for (const [sponsor, monitor] of this.monitors) {
      lines.push(`${sponsor}: ${monitor.getTransactionCount()} txs, ${monitor.getTotalFeesPaid().toString()} wei`);
    }

    return lines.join('\n');
  }
}

/**
 * Budget Alert
 */
export interface BudgetAlert {
  sponsor: Address;
  alertType: 'LOW_BALANCE' | 'HIGH_BURN_RATE' | 'APPROACHING_LIMIT';
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  timestamp: number;
}

/**
 * Alert Manager
 */
export class AlertManager {
  private alerts: BudgetAlert[] = [];
  private thresholds = {
    lowBalancePercent: 0.2, // 20%
    highBurnRateMultiplier: 2, // 2x average
    limitApproachPercent: 0.8, // 80%
  };

  /**
   * Check sponsor and generate alerts
   */
  checkSponsors(monitors: Map<Address, SponsorMonitor>): BudgetAlert[] {
    const newAlerts: BudgetAlert[] = [];

    for (const [sponsor, monitor] of monitors) {
      // Check low balance
      if (monitor.isRunningLow(this.thresholds.lowBalancePercent)) {
        newAlerts.push({
          sponsor,
          alertType: 'LOW_BALANCE',
          message: `Sponsor ${sponsor} is running low on balance (< ${this.thresholds.lowBalancePercent * 100}%)`,
          severity: 'WARNING',
          timestamp: Math.floor(Date.now() / 1000),
        });
      }
    }

    this.alerts.push(...newAlerts);
    return newAlerts;
  }

  /**
   * Get all alerts
   */
  getAllAlerts(): BudgetAlert[] {
    return [...this.alerts];
  }

  /**
   * Get alerts by severity
   */
  getAlertsBySeverity(severity: 'INFO' | 'WARNING' | 'CRITICAL'): BudgetAlert[] {
    return this.alerts.filter(alert => alert.severity === severity);
  }

  /**
   * Clear old alerts
   */
  clearOldAlerts(olderThanSeconds: number = 86400): void {
    const cutoff = Math.floor(Date.now() / 1000) - olderThanSeconds;
    this.alerts = this.alerts.filter(alert => alert.timestamp > cutoff);
  }
}
