/**
 * RAKSA — Challenge Wallets Module
 *
 * Public surface for challenge wallet preparation and read-only verification:
 * typed configuration for roles A/B/C, address derivation, duplicate
 * detection, secret redaction, and read-only network/balance/code verification.
 *
 * NOT IN THIS MODULE
 *   - Transaction signing or broadcasting
 *   - Sponsored transaction execution or sponsor quota consumption
 *   - Account activation, funding, or sponsor registration changes
 *   - Contract deployment
 *
 * Import by path (module is not re-exported from `src/index.ts`):
 *   import { ... } from './application/challenge-wallets/index.js'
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
