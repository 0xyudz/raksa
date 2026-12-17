/**
 * RAKSA SDK Type Definitions
 * 
 * Type-safe interfaces for Pharos sponsored transactions
 * Based on Phase 1 technical baseline verification
 */

import type { Address, Hex, TransactionSerializable } from 'viem';

/**
 * PaymentContext
 * 
 * Struct passed to sponsor contract willPay() function
 * Verified present and accessible in Phase 1 testing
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
  
  /** ETH/PHRS value to send in transaction (optional, assumed present per proposal) */
  callValue?: bigint;
  
  /** Encoded call data (may be empty for contract creation) */
  callData: Hex;
  
  /** Transaction nonce (assumed present, unverified) */
  nonce?: bigint;
}

/**
 * Sponsored Transaction (Type 0x53)
 * 
 * Native Pharos sponsored transaction format
 * Verified on-chain in block 44,721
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

/**
 * Serialized Sponsored Transaction
 * 
 * Hex-encoded transaction ready for submission
 */
export type SponsoredTransactionSerialized = Hex;

/**
 * Transaction Receipt with Payer Attribution
 * 
 * Standard EIP receipt with payer field derived from transaction
 * Phase 1 verified: payer must be extracted from original tx, not receipt alone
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

/**
 * Transaction Log
 */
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

/**
 * Policy Enforcement Layer
 * 
 * Classifies where a policy is enforced
 */
export type PolicyEnforcementLayer = 
  | 'ONCHAIN'    // Enforced by sponsor contract willPay
  | 'OFFCHAIN'   // Enforced by RAKSA Guard preflight
  | 'ADVISORY';  // Advisory only, not enforced

/**
 * Policy Rule Definition
 * 
 * Base interface for all RAKSA policy rules
 */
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

/**
 * Sender Allowlist Policy
 */
export interface SenderAllowlistRule extends PolicyRule {
  type: 'SENDER_ALLOWLIST';
  allowedSenders: Address[];
}

/**
 * Target Allowlist Policy
 */
export interface TargetAllowlistRule extends PolicyRule {
  type: 'TARGET_ALLOWLIST';
  allowedTargets: Address[];
}

/**
 * Function Selector Allowlist Policy
 */
export interface FunctionSelectorRule extends PolicyRule {
  type: 'FUNCTION_SELECTOR';
  allowedSelectors: Hex[];
}

/**
 * Gas Limit Ceiling Policy
 */
export interface GasLimitRule extends PolicyRule {
  type: 'GAS_LIMIT';
  maxGasLimit: bigint;
}

/**
 * Transaction Value Limit Policy
 */
export interface ValueLimitRule extends PolicyRule {
  type: 'VALUE_LIMIT';
  maxValue: bigint;
}

/**
 * Per-Wallet Quota Policy
 */
export interface QuotaRule extends PolicyRule {
  type: 'QUOTA';
  maxSpendPerWallet: bigint;
  windowDuration?: number; // seconds, optional for rolling window
}

/**
 * Authorization Requirement Policy
 */
export interface AuthorizationRule extends PolicyRule {
  type: 'AUTHORIZATION';
  requireSignature: boolean;
  nonceBased?: boolean;
}

/**
 * Union of all policy rule types
 */
export type PolicyRuleType = 
  | SenderAllowlistRule
  | TargetAllowlistRule
  | FunctionSelectorRule
  | GasLimitRule
  | ValueLimitRule
  | QuotaRule
  | AuthorizationRule;

/**
 * Policy Set
 * 
 * Collection of policy rules for a sponsorship
 */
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
 * Policy Validation Result
 *
 * Result of evaluating a transaction against policy rules.
 *
 * R10 (security): `passed` is now a strictly-derived projection. It is `true`
 * ONLY when every mandatory rule conclusively PASSED. A rule that could not be
 * evaluated (INDETERMINATE) forces `passed: false` and `conclusive: false`.
 * Consumers must gate on `conclusive` as well as `passed`; see
 * `isPolicyConclusive` in `guard.ts`.
 */
export interface PolicyValidationResult {
  /** Overall validation result. Never `true` while any mandatory rule is indeterminate. */
  passed: boolean;

  /**
   * R10: true only when every mandatory rule was actually evaluated (PASS or
   * FAIL). False when at least one mandatory rule is INDETERMINATE, i.e. the
   * engine could not establish an answer. `passed: false` + `conclusive: true`
   * means "definitely rejected"; `conclusive: false` means "unknown — do not
   * treat as approval".
   */
  conclusive: boolean;

  /** Per-rule validation results */
  ruleResults: RuleValidationResult[];

  /** Blocking violations (if any) */
  blockingViolations: RuleValidationResult[];

  /** Advisory violations (warnings) */
  advisoryViolations: RuleValidationResult[];

  /**
   * R10: every rule that could not be evaluated, mandatory or not.
   * Non-empty means at least one rule produced no answer.
   */
  indeterminate: RuleValidationResult[];

  /**
   * R10: indeterminate rules whose `isMandatory` is true. A non-empty array
   * MUST block approval and MUST prevent submission.
   */
  mandatoryIndeterminate: RuleValidationResult[];

  /** Detailed explanation */
  explanation: string;
}

/**
 * Tri-state rule evaluation status (R10).
 *
 * `passed` remains the boolean projection for backward compatibility, but it
 * carries less information: `passed: false` conflates FAIL with INDETERMINATE.
 * Always prefer `status` when the distinction matters.
 */
export type RuleEvaluationStatus = 'PASS' | 'FAIL' | 'INDETERMINATE';

/**
 * Individual Rule Validation Result
 */
export interface RuleValidationResult {
  ruleId: string;
  ruleType: string;
  /**
   * Boolean projection. TRUE only when `status === 'PASS'`.
   * Never true for an INDETERMINATE rule.
   */
  passed: boolean;
  enforcement: PolicyEnforcementLayer;
  message: string;
  /** R10: explicit tri-state. `passed` is exactly `status === 'PASS'`. */
  status: RuleEvaluationStatus;
  /** R10: convenience flag, exactly `status === 'INDETERMINATE'`. */
  indeterminate: boolean;
}

/**
 * Error Response from willPay
 * 
 * When sponsor.willPay() rejects a transaction
 */
export interface SponsorRejection {
  /** Whether transaction was rejected */
  rejected: true;
  
  /** Reason for rejection */
  reason: string;
  
  /** Raw error data from contract (if available) */
  errorData?: Hex;
}

/**
 * Success Response from willPay
 * 
 * When sponsor.willPay() approves a transaction
 */
export interface SponsorApproval {
  /** Whether transaction was approved */
  rejected: false;
  
  /** Optional data from sponsor */
  data?: Hex;
}

/**
 * Sponsor Decision
 * 
 * Result from calling sponsor.willPay()
 */
export type SponsorDecision = SponsorApproval | SponsorRejection;

/**
 * Preflight Validation Report
 * 
 * Complete preflight validation result
 */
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

/**
 * Transaction Analysis Report
 * 
 * Complete transaction analysis after submission and receipt
 */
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

/**
 * Sponsor Information
 * 
 * Public information about a sponsor
 */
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

/**
 * Intelligence Metric
 * 
 * Monitoring metric for a sponsor
 */
export interface IntelligenceMetric {
  /** Metric timestamp */
  timestamp: number;
  
  /** Sponsor address */
  sponsor: Address;
  
  /** Number of sponsored transactions */
  transactionCount: number;
  
  /** Total fees paid */
  totalFeesPaid: bigint;
  
  /** Average fee per transaction */
  averageFee: bigint;
  
  /** Transactions succeeded */
  successCount: number;
  
  /** Transactions reverted */
  revertCount: number;
  
  /** Success rate */
  successRate: number;
}
