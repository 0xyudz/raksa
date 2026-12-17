/**
 * RAKSA — Challenge Wallets Module (Phase 2C.2C.1)
 *
 * Public surface for challenge wallet preparation and read-only verification.
 *
 * SCOPE
 *   Typed configuration for challenge wallet roles A/B/C, address derivation,
 *   duplicate detection, secret redaction, and read-only network/balance/code
 *   verification.
 *
 * EXPLICITLY NOT IN THIS MODULE
 *   - Transaction signing                 (no signing capability exists here)
 *   - Transaction broadcasting            (no write RPC method is reachable)
 *   - Sponsored transaction execution
 *   - Sponsor quota consumption
 *   - Account activation or funding
 *   - Sponsor registration or configuration changes
 *   - Contract deployment
 *
 * NOTE ON `src/index.ts`
 *   `src/index.ts` is a frozen, integrity-pinned file for Phase 2C.2C.1 and is
 *   therefore NOT modified to re-export this module. Import by path:
 *     import { ... } from './application/challenge-wallets/index.js'
 */

/* Configuration, derivation, redaction */
export type {
  Address,
  ChallengeWalletConfig,
  ChallengeWalletConfigErrorCode,
  ChallengeWalletRole,
  ChallengeWalletRoleMeta,
  EnvSource,
  EnvVarInspection,
  EnvVarShape,
  PublicChallengeWallet,
  QuotaSemantics,
  WalletAddressSource,
  WalletConfigMode,
} from './config.js';
export {
  CHALLENGE_WALLET_ROLES,
  CHALLENGE_WALLET_ROLE_META,
  ChallengeWalletConfigError,
  REDACTED,
  assertNoDuplicateAddresses,
  describeChallengeWalletConfig,
  inspectChallengeWalletEnv,
  inspectEnvShape,
  isSameAddress,
  loadChallengeWalletConfigFromAddresses,
  loadChallengeWalletConfigFromEnv,
  normalizeAddress,
  redactSecret,
  validatePrivateKeyFormat,
} from './config.js';

/* Contract references */
export type { ChallengeContractName, ChallengeContractRef } from './contracts.js';
export {
  CHALLENGE_CONTRACTS,
  PHRS_DECIMALS,
  WEI_PER_PHRS,
  formatPhrs,
  getChallengeContract,
} from './contracts.js';

/* Read-only verification */
export type {
  BlockObservation,
  ChainVerification,
  CheckStatus,
  ContractCodeReading,
  RpcBlockHeader,
  RpcConnectivity,
  ReadOnlyRpc,
  ReadinessVerdict,
  VerifyOptions,
  WalletBalanceReading,
  WalletReadinessReport,
} from './readiness.js';
export {
  BLOCK_STALENESS_THRESHOLD_SECONDS,
  EXPECTED_CHAIN_ID,
  EXPECTED_EXPLORER_URL,
  EXPECTED_NATIVE_TOKEN,
  EXPECTED_RPC_URL,
  checkContractCode,
  findDuplicateAddresses,
  observeHeadBlock,
  readWalletBalance,
  renderReadinessMarkdown,
  retryRead,
  serializeReadinessReport,
  toJsonReadyReport,
  verifyChallengeWalletReadiness,
  verifyChainId,
} from './readiness.js';
