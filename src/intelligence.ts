/**
 * Monitoring and analytics for sponsored transactions. Tracks observed
 * activity without fabricating unavailable data; unknown values report as
 * `UNKNOWN`.
 */

import type { Address, Hex } from 'viem';
import type { IntelligenceMetric, SponsoredTransactionReceipt } from './types.js';
import { getAddress } from 'viem';

/** Sponsor activity log entry. */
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

/** Tracks observed activity for one sponsor. */
export class SponsorMonitor {
  private sponsor: Address;
  private activityLog: SponsorActivityEntry[] = [];
  private observedBalance?: bigint;
  private lastUpdateTime: number = 0;

  constructor(sponsorAddress: Address) {
    this.sponsor = getAddress(sponsorAddress);
  }

  /** Record sponsored transaction activity. */
  recordActivity(entry: Omit<SponsorActivityEntry, 'timestamp'>): void {
    this.activityLog.push({
      ...entry,
      timestamp: Math.floor(Date.now() / 1000),
    });
    this.lastUpdateTime = Math.floor(Date.now() / 1000);
  }

  /** Update the observed on-chain sponsor balance (not collateral or quota). */
  updateObservedBalance(balance: bigint): void {
    this.observedBalance = balance;
    this.lastUpdateTime = Math.floor(Date.now() / 1000);
  }

  /** Observed balance, or `UNKNOWN` if never observed. */
  getObservedBalance(): bigint | 'UNKNOWN' {
    return this.observedBalance ?? 'UNKNOWN';
  }

  /** Total fees paid by sponsor. */
  getTotalFeesPaid(): bigint {
    return this.activityLog.reduce((sum, entry) => sum + entry.totalFee, 0n);
  }

  /** Number of recorded transactions. */
  getTransactionCount(): number {
    return this.activityLog.length;
  }

  /** Number of successful transactions. */
  getSuccessfulTransactions(): number {
    return this.activityLog.filter(entry => entry.status === 'SUCCESS').length;
  }

  /** Number of failed/reverted transactions. */
  getFailedTransactions(): number {
    return this.activityLog.filter(entry => entry.status === 'REVERTED').length;
  }

  /** Success rate as a percentage. */
  getSuccessRate(): number {
    const total = this.getTransactionCount();
    if (total === 0) return 0;
    return (this.getSuccessfulTransactions() / total) * 100;
  }

  /** Average fee per transaction, or `UNKNOWN` when empty. */
  getAverageFee(): bigint | 'UNKNOWN' {
    const total = this.getTransactionCount();
    if (total === 0) return 'UNKNOWN';
    return this.getTotalFeesPaid() / BigInt(total);
  }

  /** Fees within the trailing window, in seconds. */
  getFeesInWindow(seconds: number): bigint {
    const cutoff = Math.floor(Date.now() / 1000) - seconds;
    return this.activityLog
      .filter(entry => entry.timestamp > cutoff)
      .reduce((sum, entry) => sum + entry.totalFee, 0n);
  }

  /** Transactions within the trailing window, in seconds. */
  getTransactionsInWindow(seconds: number): SponsorActivityEntry[] {
    const cutoff = Math.floor(Date.now() / 1000) - seconds;
    return this.activityLog.filter(entry => entry.timestamp > cutoff);
  }

  /**
   * Estimate remaining budget from observed fees (not on-chain quota).
   *
   * Returns `UNKNOWN` only when no initial budget was supplied. An observed
   * budget of `0n` is a real observation (an exhausted or never-funded budget),
   * not a missing value, so it is computed rather than reported as `UNKNOWN`.
   */
  estimateRemainingBudget(initialBudget?: bigint): bigint | 'UNKNOWN' {
    if (initialBudget === undefined) return 'UNKNOWN';
    const spent = this.getTotalFeesPaid();
    if (spent > initialBudget) return 0n; // Over budget
    return initialBudget - spent;
  }

  /**
   * Advisory check for low observed balance.
   *
   * `0n` is a valid observation, so an observed zero balance is evaluated like
   * any other balance. Without an observed balance, or without any recorded
   * activity to derive an average fee from, no estimate can be made and the
   * check reports `false` rather than inventing a burn rate.
   */
  isRunningLow(
    threshold: number = 0.2 // 20% remaining
  ): boolean {
    const balance = this.observedBalance;
    if (balance === undefined) return false;

    // Check if estimated spend is approaching balance
    const avgFee = this.getAverageFee();
    if (avgFee === 'UNKNOWN') return false;

    const estimatedCost = avgFee * BigInt(10); // Estimate 10 more txs at current rate
    return estimatedCost > balance * BigInt(Math.round(threshold * 100)) / 100n;
  }

  /**
   * Generate an activity metric snapshot.
   *
   * `averageFee` is `UNKNOWN` while no transaction has been recorded: there is
   * no observation to average, and reporting `0n` would claim fees of zero.
   */
  generateMetric(): IntelligenceMetric {
    const averageFee = this.getAverageFee();
    return {
      timestamp: Math.floor(Date.now() / 1000),
      sponsor: this.sponsor,
      transactionCount: this.getTransactionCount(),
      totalFeesPaid: this.getTotalFeesPaid(),
      averageFee,
      successCount: this.getSuccessfulTransactions(),
      revertCount: this.getFailedTransactions(),
      successRate: this.getSuccessRate(),
    };
  }

  /** Export a copy of the activity log. */
  exportActivityLog(): SponsorActivityEntry[] {
    return [...this.activityLog];
  }

  /** Clear the activity log. */
  clearActivityLog(): void {
    this.activityLog = [];
  }

  /** Last update timestamp. */
  getLastUpdateTime(): number {
    return this.lastUpdateTime;
  }
}

/** Multi-sponsor intelligence system. */
export class IntelligenceSystem {
  private monitors: Map<Address, SponsorMonitor> = new Map();
  private globalMetrics = {
    totalTransactions: 0,
    totalFeesPaid: 0n,
    successCount: 0,
    failureCount: 0,
  };

  /** Get or create the monitor for a sponsor. */
  getMonitor(sponsor: Address): SponsorMonitor {
    const normalized = getAddress(sponsor);
    
    if (!this.monitors.has(normalized)) {
      this.monitors.set(normalized, new SponsorMonitor(normalized));
    }

    return this.monitors.get(normalized)!;
  }

  /** Record a transaction across a sponsor and global metrics. */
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

  /** All monitored sponsor addresses. */
  getMonitoredSponsors(): Address[] {
    return Array.from(this.monitors.keys());
  }

  /**
   * System-wide metrics.
   *
   * `averageFeePerTransaction` is `UNKNOWN` when no transaction has been
   * recorded. `0n` would be an invented observation: no fee history exists to
   * average.
   */
  getGlobalMetrics(): {
    totalTransactions: number;
    totalFeesPaid: bigint;
    successCount: number;
    failureCount: number;
    successRate: number;
    averageFeePerTransaction: bigint | 'UNKNOWN';
  } {
    const successRate =
      this.globalMetrics.totalTransactions === 0
        ? 0
        : (this.globalMetrics.successCount / this.globalMetrics.totalTransactions) * 100;

    const avgFee: bigint | 'UNKNOWN' =
      this.globalMetrics.totalTransactions === 0
        ? 'UNKNOWN'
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

  /** Sponsor with the highest recorded fees, or `null`. */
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

  /** Sponsor with the best success rate, or `null`. */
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

  /** Generate a human-readable system report. */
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
      `Average Fee: ${
        metrics.averageFeePerTransaction === 'UNKNOWN'
          ? 'UNKNOWN'
          : `${metrics.averageFeePerTransaction.toString()} wei/tx`
      }`,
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
 * Budget alert record.
 *
 * `alertType` lists exactly the alerts `AlertManager` can produce. Earlier
 * revisions declared `HIGH_BURN_RATE` and `APPROACHING_LIMIT`, which no code
 * path ever generated — a consumer switching on them would wait forever for an
 * alert that cannot occur. Those members are removed rather than left as
 * documented-but-unreachable values; adding a real generator means adding the
 * member back with the code that emits it.
 */
export interface BudgetAlert {
  sponsor: Address;
  alertType: 'LOW_BALANCE';
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  timestamp: number;
}

/** Collects advisory sponsor alerts. */
export class AlertManager {
  private alerts: BudgetAlert[] = [];
  /**
   * Thresholds used by the one implemented alert (`LOW_BALANCE`).
   *
   * `highBurnRateMultiplier` and `limitApproachPercent` are retained as
   * reserved tuning values: no alert type currently consumes them, and no
   * `BudgetAlert.alertType` member claims them.
   */
  private thresholds = {
    lowBalancePercent: 0.2, // 20%
    highBurnRateMultiplier: 2, // 2x average
    limitApproachPercent: 0.8, // 80%
  };

  /** Check monitors and generate alerts. */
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

  /** All alerts. */
  getAllAlerts(): BudgetAlert[] {
    return [...this.alerts];
  }

  /** Alerts filtered by severity. */
  getAlertsBySeverity(severity: 'INFO' | 'WARNING' | 'CRITICAL'): BudgetAlert[] {
    return this.alerts.filter(alert => alert.severity === severity);
  }

  /** Remove alerts older than the given age in seconds. */
  clearOldAlerts(olderThanSeconds: number = 86400): void {
    const cutoff = Math.floor(Date.now() / 1000) - olderThanSeconds;
    this.alerts = this.alerts.filter(alert => alert.timestamp > cutoff);
  }
}
