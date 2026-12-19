/**
 * RAKSA SDK public exports for Pharos Atlantic Testnet.
 */

import { SponsoredTransactionBuilder } from './transaction-builder.js';
import { PolicyBuilder } from './policy.js';
import { IntelligenceSystem } from './intelligence.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';
import { PACKAGE_VERSION } from './version.js';

// Network configuration
export { PHAROS_ATLANTIC_CONFIG } from './network.js';
export type { NetworkConfig } from './network.js';

// Type definitions
export type {
  PaymentContext,
  SponsoredTransaction,
  SponsoredTransactionSerialized,
  SponsoredTransactionReceipt,
  TransactionLog,
  PolicyEnforcementLayer,
  PolicyRule,
  SenderAllowlistRule,
  TargetAllowlistRule,
  FunctionSelectorRule,
  GasLimitRule,
  ValueLimitRule,
  QuotaRule,
  AuthorizationRule,
  PolicyRuleType,
  PolicySet,
  PolicyValidationResult,
  RuleValidationResult,
  PreflightReport,
  TransactionAnalysisReport,
  SponsorInfo,
  IntelligenceMetric,
  SponsorRejection,
  SponsorApproval,
  SponsorDecision,
} from './types.js';

// Transaction Builder (legacy Phase 2A — NON-CANONICAL codec)
//
// Retained so existing imports keep compiling and keep their behaviour. This
// group does not produce or accept the canonical `0x53 ‖ rlp(14 fields)`
// envelope and must not be used for new work: use `raksa/native-sponsored` to
// build and encode, and `raksa/pharos-0x53` to decode, verify, hash and recover
// a sender. See the module header in `src/transaction-builder.ts`.
export {
  SponsoredTransactionBuilder,
  encodeSignedSponsoredTransaction,
  decodeSponsoredTransaction,
  calculateSponsoredTransactionHash,
  validateSponsoredTransaction,
} from './transaction-builder.js';

// Guard (Preflight Validation)
//
// `validatePolicy` is deliberately not exported from this barrel: its options
// accept a caller-supplied verified sender, so exposing it publicly would let
// any caller assert an identity and obtain a conclusive SENDER_ALLOWLIST
// approval without signature verification. Internal callers import it by
// direct module path; the 0x53 composition is the supported path that supplies
// a verified identity derived from a signature.
export {
  validateProtocol,
  extractFunctionSelector,
  extractTarget,
  runPreflightValidation,
  wouldBeBlockedByPreflight,
  hasAdvisoryWarnings,
} from './guard.js';
export type { ProtocolValidationResult } from './guard.js';

// Lens (Transaction Analysis)
export {
  calculateActualFee,
  attributePayer,
  analyzeTransaction,
  getEffectiveGasPrice,
  getGasRefund,
  wasSuccessful,
  didRevert,
  ranOutOfGas,
  findLogsFromContract,
  findLogsWithTopic,
  decodeTransferEvent,
  findTransferEvents,
  calculateGasEfficiency,
  compareFees,
  exportAnalysisAsJSON,
  exportAnalysisAsText,
} from './lens.js';
export type { DecodedTransferEvent } from './lens.js';

// Policy (Policy Engine)
export {
  PolicyBuilder,
  POLICY_TEMPLATES,
  isPolicyExpired,
  mergePolicies,
  filterRulesByEnforcement,
  getMandatoryRules,
  getAdvisoryRules,
  exportPolicyAsJSON,
} from './policy.js';

// Intelligence (Monitoring)
export {
  SponsorMonitor,
  IntelligenceSystem,
  AlertManager,
} from './intelligence.js';
export type {
  SponsorActivityEntry,
  BudgetAlert,
} from './intelligence.js';

// Native Sponsored Transaction protocol (type 0x53)
//
// Exported as a namespace, not flattened: this module declares its own
// `PaymentContext` and `NativeSponsoredTransaction` types, which are distinct
// from the Phase 2A `PaymentContext` / `SponsoredTransaction` above. A
// namespace keeps both reachable without shadowing either.
export * as nativeSponsored from './application/native-sponsored-transaction/index.js';

/** RAKSA SDK version, read from `package.json` via `src/version.ts`. */
export const RAKSA_VERSION = PACKAGE_VERSION;

/** Static SDK build facts. No live network state is baked in. */
export const BUILD_INFO = {
  version: RAKSA_VERSION,
  /** The network this build's submission boundary is bound to. */
  network: 'Pharos Atlantic Testnet',
  /** Derived from `PHAROS_ATLANTIC_CONFIG.chainId`. */
  chainId: PHAROS_ATLANTIC_CONFIG.chainId,
  /** The revision of this SDK's own capability set. Static, not a timestamp. */
  revision: 'R18.3',
  /** No build date is claimed: a hardcoded date would not apply to later builds. */
  buildDate: null,
  /**
   * True because live preflight and recorded on-chain transactions were
   * verified against Atlantic RPC (see `SUBMISSION_PROOF.md` and `evidence/`).
   * A statement about verification, not safety: the SDK never submits
   * transactions, and the dashboard is not a hosted service.
   */
  liveNetworkVerified: true,
} as const;

/**
 * Create a transaction builder preconfigured for Pharos Atlantic.
 *
 * @deprecated Returns the legacy Phase 2A `SponsoredTransactionBuilder`, whose
 * transactions cannot be encoded into a canonical Atlantic 0x53 envelope. Use
 * `raksa/native-sponsored` for canonical construction and `raksa/pharos-0x53`
 * for verification. Retained for compatibility only.
 */
export function createSponsoredTransactionBuilder(): SponsoredTransactionBuilder {
  return new SponsoredTransactionBuilder(PHAROS_ATLANTIC_CONFIG.chainId);
}

/** Create a policy builder. */
export function createPolicyBuilder(id: string, name: string): PolicyBuilder {
  return new PolicyBuilder(id, name);
}

/** Create an intelligence system. */
export function createIntelligenceSystem(): IntelligenceSystem {
  return new IntelligenceSystem();
}
