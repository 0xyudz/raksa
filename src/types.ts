/**
 * RAKSA SDK type definitions for Pharos sponsored transactions.
 */

import type { Address, Hex, TransactionSerializable } from 'viem';

/**
 * Payment context passed to the sponsor contract's willPay() function.
 */
export interface PaymentContext {
  /** Sponsor contract or account paying for gas */
  payer: Address;
  
  /** Original transaction sender (tx.from) */
  sender: Address;
  
  /** Effective gas price for this transaction */
  gasPrice: bigint;
  
  /** Gas limit submitted with transaction */
  gasLimit: bigint;
  
  /** Value to send in the transaction */
  callValue?: bigint;
  
  /** Encoded call data (may be empty for contract creation) */
  callData: Hex;
  
  /** Transaction nonce (optional) */
  nonce?: bigint;
}

/**
 * Sponsored transaction (type 0x53) in its native Pharos format.
 */
export interface SponsoredTransaction {
  /** Transaction type (0x53 for sponsored) */
  type: 0x53;
  
  /** Chain ID for replay protection */
  chainId: number;
  
  /** Transaction nonce */
  nonce: number;
  
  /** Gas price (wei) */
  gasPrice: bigint;
  
  /** Gas limit */
  gasLimit: bigint;
  
  /** Target address (may be undefined for contract creation) */
  to?: Address;
  
  /** Value to transfer (wei) */
  value: bigint;
  
  /** Call data */
  data: Hex;
  
  /** Sponsor contract or account paying for gas */
  payer: Address;
  
  /** Signature components */
  v: number;
  r: Hex;
  s: Hex;
}

/** Hex-encoded transaction ready for submission. */
export type SponsoredTransactionSerialized = Hex;

/**
 * Transaction receipt with payer attribution. `payer` must be derived from the
 * original transaction, not from the receipt alone.
 */
export interface SponsoredTransactionReceipt {
  /** Transaction hash */
  transactionHash: Hex;
  
  /** Block number */
  blockNumber: bigint;
  
  /** Block hash */
  blockHash: Hex;
  
  /** Gas used */
  gasUsed: bigint;
  
  /** Cumulative gas used */
  cumulativeGasUsed: bigint;
  
  /** Contract address (if contract creation) */
  contractAddress?: Address;
  
  /** Logs emitted */
  logs: TransactionLog[];
  
  /** Status: 1 for success, 0 for revert */
  status: 1 | 0;
  
  /** Revert reason (if status == 0) */
  revertReason?: string;
  
  /** Original transaction sender */
  from: Address;
  
  /** Target address */
  to?: Address;
  
  /** Original value */
  value: bigint;
  
  /** Original gas price */
  gasPrice: bigint;
  
  /** Gas limit */
  gasLimit: bigint;
  
  /** Sponsor/payer (derived from original transaction type 0x53) */
  payer?: Address;
  
  /** Actual fee paid (gasUsed * gasPrice) */
  actualFee?: bigint;
  
  /** Timestamp from block */
  timestamp: bigint;
}

/** Transaction log entry. */
export interface TransactionLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
  blockHash: Hex;
  transactionIndex: number;
  removed: boolean;
}

/** Where a policy is enforced. */
export type PolicyEnforcementLayer = 
  | 'ONCHAIN'    // Enforced by sponsor contract willPay
  | 'OFFCHAIN'   // Enforced by RAKSA Guard preflight
  | 'ADVISORY';  // Advisory only, not enforced

/** Base policy rule definition. */
export interface PolicyRule {
  /** Unique rule identifier */
  id: string;
  
  /** Human-readable rule description */
  description: string;
  
  /** Where this rule is enforced */
  enforcementLayer: PolicyEnforcementLayer;
  
  /** Whether rule violations are fatal */
  isMandatory: boolean;
  
  /** Explanation when rule is violated */
  violationMessage: string;
}

/** Sender allowlist rule. */
export interface SenderAllowlistRule extends PolicyRule {
  type: 'SENDER_ALLOWLIST';
  allowedSenders: Address[];
}

/** Target allowlist rule. */
export interface TargetAllowlistRule extends PolicyRule {
  type: 'TARGET_ALLOWLIST';
  allowedTargets: Address[];
}

/** Function selector allowlist rule. */
export interface FunctionSelectorRule extends PolicyRule {
  type: 'FUNCTION_SELECTOR';
  allowedSelectors: Hex[];
}

/** Gas limit ceiling rule. */
export interface GasLimitRule extends PolicyRule {
  type: 'GAS_LIMIT';
  maxGasLimit: bigint;
}

/** Transaction value limit rule. */
export interface ValueLimitRule extends PolicyRule {
  type: 'VALUE_LIMIT';
  maxValue: bigint;
}

/** Per-wallet quota rule. */
export interface QuotaRule extends PolicyRule {
  type: 'QUOTA';
  maxSpendPerWallet: bigint;
  windowDuration?: number; // seconds, optional for rolling window
}

/** Authorization requirement rule. */
export interface AuthorizationRule extends PolicyRule {
  type: 'AUTHORIZATION';
  requireSignature: boolean;
  nonceBased?: boolean;
}

/** Union of all policy rule types. */
export type PolicyRuleType = 
  | SenderAllowlistRule
  | TargetAllowlistRule
  | FunctionSelectorRule
  | GasLimitRule
  | ValueLimitRule
  | QuotaRule
  | AuthorizationRule;

/** Collection of policy rules for a sponsorship. */
export interface PolicySet {
  /** Unique policy set identifier */
  id: string;
  
  /** Human-readable name */
  name: string;
  
  /** Policy rules */
  rules: PolicyRuleType[];
  
  /** Whether all rules must pass (AND) or any rule can pass (OR) */
  evaluationMode: 'ALL' | 'ANY';
  
  /** Policy expiration time (optional) */
  expiresAt?: number;
  
  /** Additional metadata */
  metadata?: Record<string, unknown>;
}

/**
 * Result of evaluating a transaction against policy rules.
 *
 * `passed` is true only when every mandatory rule conclusively passed and no
 * blocking violation exists (and, in ANY mode, at least one rule passed). An
 * INDETERMINATE rule makes the result inconclusive: `conclusive: false` means
 * "unknown — do not treat as approval". Consumers must gate on `conclusive`
 * as well as `passed`; see `isPolicyConclusive` in `guard.ts`.
 */
export interface PolicyValidationResult {
  /** Overall validation result. Never `true` while any mandatory rule is indeterminate. */
  passed: boolean;

  /**
   * True only when every mandatory rule was evaluated (PASS or FAIL). False
   * when at least one mandatory rule is INDETERMINATE. `passed: false` with
   * `conclusive: true` means "definitely rejected"; `conclusive: false` means
   * "unknown — do not treat as approval".
   */
  conclusive: boolean;

  /** Per-rule validation results */
  ruleResults: RuleValidationResult[];

  /** Blocking violations (if any) */
  blockingViolations: RuleValidationResult[];

  /** Advisory violations (warnings) */
  advisoryViolations: RuleValidationResult[];

  /** Every rule that could not be evaluated, mandatory or not. */
  indeterminate: RuleValidationResult[];

  /**
   * Indeterminate rules treated as mandatory. Non-empty MUST block approval
   * and MUST prevent submission.
   */
  mandatoryIndeterminate: RuleValidationResult[];

  /** Detailed explanation */
  explanation: string;
}

/**
 * Tri-state rule evaluation status. `passed` is the boolean projection for
 * backward compatibility; prefer `status` when distinguishing FAIL from
 * INDETERMINATE.
 */
export type RuleEvaluationStatus = 'PASS' | 'FAIL' | 'INDETERMINATE';

/** Individual rule validation result. */
export interface RuleValidationResult {
  ruleId: string;
  ruleType: string;
  /** Boolean projection: true only when `status === 'PASS'`. */
  passed: boolean;
  enforcement: PolicyEnforcementLayer;
  message: string;
  /** Explicit tri-state. `passed` is exactly `status === 'PASS'`. */
  status: RuleEvaluationStatus;
  /** Convenience flag, exactly `status === 'INDETERMINATE'`. */
  indeterminate: boolean;
}

/** Rejection response from the sponsor's willPay(). */
export interface SponsorRejection {
  /** Whether transaction was rejected */
  rejected: true;
  
  /** Reason for rejection */
  reason: string;
  
  /** Raw error data from contract (if available) */
  errorData?: Hex;
}

/** Approval response from the sponsor's willPay(). */
export interface SponsorApproval {
  /** Whether transaction was approved */
  rejected: false;
  
  /** Optional data from sponsor */
  data?: Hex;
}

/** Result from calling the sponsor's willPay(). */
export type SponsorDecision = SponsorApproval | SponsorRejection;

/** Complete preflight validation report. */
export interface PreflightReport {
  /** Timestamp of validation */
  timestamp: number;
  
  /** Transaction being validated */
  transaction: Partial<SponsoredTransaction>;
  
  /** Protocol validation result */
  protocolValidation: {
    passed: boolean;
    errors: Array<{ code: string; message: string; field: string }>;
  };
  
  /** Policy validation result */
  policyValidation?: PolicyValidationResult;
  
  /** Sponsor decision result */
  sponsorDecision?: SponsorDecision;
  
  /** Overall recommendation */
  recommendation: 'SAFE' | 'RISKY' | 'REJECTED';
  
  /** Detailed explanation */
  explanation: string;
}

/** Complete transaction analysis after submission and receipt. */
export interface TransactionAnalysisReport {
  /** Transaction hash */
  transactionHash: Hex;
  
  /** Original transaction */
  transaction: SponsoredTransaction;
  
  /** Receipt */
  receipt: SponsoredTransactionReceipt;
  
  /** Payer attribution */
  payer: Address;
  
  /** Sender attribution */
  sender: Address;
  
  /** Fee analysis */
  feeAnalysis: {
    gasUsed: bigint;
    gasPrice: bigint;
    totalFee: bigint;
    totalFeeUSD?: number;
  };
  
  /** Execution result */
  executionResult: 'SUCCESS' | 'REVERTED' | 'OUT_OF_GAS' | 'REJECTED';
  
  /** Revert reason (if reverted) */
  revertReason?: string;
  
  /** Logs and events */
  events: TransactionLog[];
  
  /** Timeline */
  timeline: {
    submittedAt: number;
    minedAt: number;
    blockNumber: bigint;
  };
}

/** Public information about a sponsor. */
export interface SponsorInfo {
  /** Sponsor address */
  address: Address;
  
  /** Sponsor type (contract or EOA) */
  type: 'CONTRACT' | 'EOA';
  
  /** Whether sponsor is registered (if queryable) */
  isRegistered?: boolean;
  
  /** Current balance (observed on-chain) */
  balance?: bigint;
  
  /** Maximum gas price sponsor will cover (if queryable) */
  maxGasPrice?: bigint;
  
  /** Estimated remaining quota (advisory, may be UNKNOWN) */
  estimatedQuotaRemaining?: bigint | 'UNKNOWN';
  
  /** Last activity timestamp */
  lastActivityAt?: number;
}

/** Monitoring metric for a sponsor. */
export interface IntelligenceMetric {
  /** Metric timestamp */
  timestamp: number;
  
  /** Sponsor address */
  sponsor: Address;
  
  /** Number of sponsored transactions */
  transactionCount: number;
  
  /** Total fees paid */
  totalFeesPaid: bigint;
  
  /**
   * Average fee per transaction, or `UNKNOWN` when no transaction has been
   * recorded. `0n` would be a fabricated observation, not an average.
   */
  averageFee: bigint | 'UNKNOWN';
  
  /** Transactions succeeded */
  successCount: number;
  
  /** Transactions reverted */
  revertCount: number;
  
  /** Success rate */
  successRate: number;
}
