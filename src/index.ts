/**
 * RAKSA SDK — Main Index
 *
 * Complete export of RAKSA modules for Pharos Atlantic Testnet
 *
 * ── R14.0 (C15): ESM CORRECTNESS ─────────────────────────────────────────────
 * This package is ESM (`package.json` `"type": "module"`). The three quick-start
 * helpers below previously used CommonJS `require()` inside an ESM module. That
 * compiled cleanly — `@types/node` declares `require`, so `tsc` was satisfied —
 * and then threw at runtime for EVERY external consumer:
 *
 *     Error - Cannot find module './transaction-builder.js'
 *
 * `require` is not defined in an ESM module, and the relative specifier was
 * resolved against the caller's CWD rather than this file. All three helpers
 * were dead on arrival. No test caught it because no test called them.
 *
 * They now use ordinary static ESM imports of the very same classes the barrel
 * already re-exports, so the helpers cannot drift from the public surface.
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

// Transaction Builder (RAKSA SDK)
export {
  SponsoredTransactionBuilder,
  encodeSignedSponsoredTransaction,
  decodeSponsoredTransaction,
  calculateSponsoredTransactionHash,
  validateSponsoredTransaction,
} from './transaction-builder.js';

// Guard (Preflight Validation)
//
// SECURITY (R12.3f.1, finding B-3): `validatePolicy` is deliberately NOT
// exported from this barrel. Its third parameter accepts a caller-supplied
// `verifiedSender` address, so any caller could assert an identity and obtain
// a conclusive SENDER_ALLOWLIST approval without any cryptographic sender
// verification. That is an unsafe public trust boundary and must not be
// re-exported, aliased, or wrapped. Internal callers keep importing it by
// direct module path, and the R12.3c composition remains the only supported
// path that supplies a verified identity (derived from a signature).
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

/**
 * RAKSA SDK Version
 *
 * R15.1: read from `package.json` (via `src/version.ts`), which is the ONE
 * authoritative place a version is declared. The literal that used to live here
 * could drift from the manifest that npm actually stamps on the tarball, and no
 * test would have noticed.
 */
export const RAKSA_VERSION = PACKAGE_VERSION;

/**
 * RAKSA SDK Build Info
 *
 * `buildDate` and `phase` previously carried stale literals (`2026-12-08`,
 * `'Phase 2A'`) that were shipped as public API and could not be true for any
 * later build. They are replaced with values that cannot rot: the revision this
 * build identifies as, and an explicit statement that no live network state is
 * baked in.
 */
export const BUILD_INFO = {
  version: RAKSA_VERSION,
  /**
   * The network this build's submission boundary is bound to. Not a claim that
   * live state is baked in: `liveNetworkVerified` covers that, and it is true.
   */
  network: 'Pharos Atlantic Testnet',
  /*
   * R15.1: derived from `PHAROS_ATLANTIC_CONFIG.chainId` rather than restated.
   * The chain id has exactly one declaration in this repository; a second
   * literal here could drift from the network module and from the submission
   * boundary without any test noticing.
   */
  chainId: PHAROS_ATLANTIC_CONFIG.chainId,
  /** The revision of this SDK's own capability set. Static, not a timestamp. */
  revision: 'R18.2',
  /** No build date is claimed: a hardcoded date is a lie for every later build. */
  buildDate: null,
  /**
   * True because this build HAS been verified against live Atlantic RPC: the
   * live preflight path was exercised against the real endpoint, and three
   * sponsored transactions plus one Challenge 02 probe were broadcast and
   * receipt-verified (see `reports/R18.1/` and `reports/STEP2/`).
   *
   * This flag is a statement about verification, not about safety: it does not
   * mean the SDK submits transactions, and it does not make the dashboard a
   * hosted service.
   */
  liveNetworkVerified: true,
} as const;

/**
 * Quick start helper — create a builder for Pharos Atlantic.
 *
 * Uses the same class the barrel exports; there is no `require` and no dynamic
 * resolution, so this works in any ESM consumer.
 */
export function createSponsoredTransactionBuilder(): SponsoredTransactionBuilder {
  return new SponsoredTransactionBuilder(PHAROS_ATLANTIC_CONFIG.chainId);
}

/**
 * Quick start helper — create a policy builder.
 */
export function createPolicyBuilder(id: string, name: string): PolicyBuilder {
  return new PolicyBuilder(id, name);
}

/**
 * Quick start helper — create an intelligence system.
 */
export function createIntelligenceSystem(): IntelligenceSystem {
  return new IntelligenceSystem();
}
