/**
 * ChallengeSponsor snapshot reads pinned to one block.
 */

import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';
import { pinBlock, type BlockContext, type EthCallRpc } from '../read-only-rpc.js';
import { assertSponsorRole, resolveChallengeSponsor } from '../sponsor-roles.js';
import {
  ANNOUNCED_CHALLENGE_QUOTAS_WEI,
  formatPros,
  type ChallengeAccountLabel,
  type ChallengeAccountQuota,
  type ChallengeSponsorSnapshot,
  type QuotaRead,
  type ReadContext,
  type VaultStatus,
} from './contracts.js';
import {
  decodeAddress,
  decodeBool,
  decodeBytes4,
  decodeUint256,
  readGranted,
  readRemainingBudget,
  readStaticView,
  readVaultStatus,
} from './reads.js';

/** Parameters for {@link readChallengeSponsorSnapshot}. */
export interface SnapshotParameters {
  readonly rpc: EthCallRpc;
  /** The sponsor to inspect. Must be the ChallengeSponsor; never substituted. */
  readonly sponsor?: `0x${string}`;
  readonly accounts: readonly {
    readonly label: ChallengeAccountLabel;
    readonly address: `0x${string}`;
  }[];
  /** Expected chain ID, for reporting only. */
  readonly chainId?: bigint;
  /**
   * A block already pinned by the caller.
   *
   * When supplied, every read in this snapshot executes against this exact
   * block so the state read and `checkPayment` preview share one snapshot.
   * When omitted, a fresh block is pinned.
   */
  readonly block?: BlockContext;
}

/**
 * Read a complete ChallengeSponsor snapshot at one pinned block.
 *
 * Reads are issued SEQUENTIALLY, not in parallel. That is deliberate: the target
 * endpoint is a public RPC that rate-limits, and a parallel fan-out is how a
 * caller accidentally turns one snapshot into a burst. All reads share a single
 * pinned block tag, so the reported budget and vault state are guaranteed to
 * describe the same moment.
 *
 * The sponsor address is verified against the `challenge` role first. Passing
 * any other sponsor's address throws rather than silently reading the wrong
 * contract.
 */
export async function readChallengeSponsorSnapshot(
  params: SnapshotParameters,
): Promise<ChallengeSponsorSnapshot> {
  const sponsor = resolveSponsorAddress(params.sponsor);

  // Pin the block once; every subsequent read uses this tag. A caller-supplied
  // block is honoured so the caller can share one snapshot across stages.
  const block = params.block ?? (await pinBlock(params.rpc));

  const ctx: ReadContext = {
    sponsor,
    block,
    /*
     * Derive the default chain id from `PHAROS_ATLANTIC_CONFIG`. It is used to
     * encode the `checkPayment` preview call, so a drifting literal would
     * preview against a different chain.
     */
    chainId: params.chainId ?? BigInt(PHAROS_ATLANTIC_CONFIG.chainId),
  };

  const paused = await readStaticView(params.rpc, ctx, 'paused', decodeBool);
  const allowedTarget = await readStaticView(params.rpc, ctx, 'allowedTarget', decodeAddress);
  const allowedSelector = await readStaticView(params.rpc, ctx, 'allowedSelector', decodeBytes4);
  const maxGasLimitPerTx = await readStaticView(
    params.rpc,
    ctx,
    'maxGasLimitPerTx',
    decodeUint256,
  );
  const vault = await readVaultStatus(params.rpc, ctx);

  const accounts: ChallengeAccountQuota[] = [];
  for (const account of params.accounts) {
    const granted = await readGranted(params.rpc, ctx, account.address);
    const remaining = await readRemainingBudget(params.rpc, ctx, account.address);

    const announcedWei = ANNOUNCED_CHALLENGE_QUOTAS_WEI[account.label];

    accounts.push({
      label: account.label,
      account: account.address,
      sponsor,
      granted,
      remaining,
      remainingPros: remaining.status === 'OK' ? formatPros(remaining.value) : null,
      announcedWei,
      // Only a successful read can match. An unread budget is not a match.
      matchesAnnouncement:
        remaining.status === 'OK' ? remaining.value === announcedWei : null,
    });
  }

  return {
    sponsor,
    chainId: ctx.chainId,
    block,
    paused,
    allowedTarget,
    allowedSelector,
    maxGasLimitPerTx,
    vault,
    accounts,
  };
}

/**
 * Resolve and verify the sponsor address, refusing any substitution.
 *
 * Defaults to the configured ChallengeSponsor. If a caller supplies an address,
 * it must be exactly the ChallengeSponsor's; anything else — including
 * TargetedSponsor — throws `SponsorSubstitutionError`.
 */export function resolveSponsorAddress(candidate?: `0x${string}`): `0x${string}` {
  const canonical = resolveChallengeSponsor().address;

  if (candidate === undefined) return canonical;

  // `assertSponsorRole` is the single anti-substitution gate; reuse it so the
  // rule is enforced in exactly one place.
  assertSponsorRole('challenge', candidate);
  return canonical;
}
