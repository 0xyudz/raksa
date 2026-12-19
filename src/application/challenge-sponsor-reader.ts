/**
 * RAKSA ChallengeSponsor read service.
 *
 * Reads ChallengeSponsor state and previews decisions using only read-only
 * `eth_call`. Each fact is kept distinct: a successful value, zero, an absent
 * method (`0x`), a transport failure, and malformed data are never collapsed.
 * A failed read is never defaulted to zero or substituted with an announcement.
 *
 * The sponsor address is verified against the `challenge` role before any read;
 * substitution throws `SponsorSubstitutionError`.
 */

// Re-exported so callers can type a fake RPC without reaching into the
// transport module directly.
export type { BlockContext, EthCallRpc } from './read-only-rpc.js';

export {
  ANNOUNCED_CHALLENGE_QUOTAS_WEI,
  WEI_PER_PROS,
  formatPros,
  isQuotaReadSuccess,
  type ChallengeAccountLabel,
  type ChallengeAccountQuota,
  type ChallengeSponsorSnapshot,
  type QuotaRead,
  type QuotaReadFailure,
  type QuotaReadFailureKind,
  type QuotaReadSuccess,
  type ReadContext,
  type VaultStatus,
} from './challenge-sponsor-reader/contracts.js';

export {
  readGranted,
  readRemainingBudget,
  readVaultStatus,
} from './challenge-sponsor-reader/reads.js';

export { inspectGasPriceCap, type GasPriceCapVerdict } from './challenge-sponsor-reader/gas-cap.js';

export {
  readChallengeSponsorSnapshot,
  resolveSponsorAddress,
  type SnapshotParameters,
} from './challenge-sponsor-reader/snapshot.js';

export {
  previewWillPay,
  type PreviewFailureKind,
  type WillPayPreviewInput,
  type WillPayPreviewResult,
} from './challenge-sponsor-reader/preview.js';
