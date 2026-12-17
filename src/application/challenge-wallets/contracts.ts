/**
 * RAKSA — Challenge Contract References (Phase 2C.2C.1)
 *
 * Configuration-only references for the known Pharos Atlantic challenge
 * contracts. These addresses are treated as *references to check*, never as
 * proof of capability.
 *
 * READ-ONLY CONTRACT
 *   Nothing in this module or its consumers calls a state-changing function.
 *   The only contract interaction performed by Phase 2C.2C.1 is `eth_getCode`,
 *   which is a pure read and cannot mutate state, consume quota, or emit logs.
 *
 * EXPLICIT NON-INFERENCE RULES
 *   1. Bytecode presence proves ONLY that an account has code. It does NOT
 *      prove the contract is the expected implementation, is not paused, is
 *      funded, is correctly configured, or will sponsor anything.
 *   2. Bytecode presence at TargetedSponsor does NOT establish sponsorship
 *      readiness. That remains UNKNOWN pending organizer confirmation and a
 *      satisfiable `willPay` context (blocker P-1).
 *   3. SponsorRegistry registration is NOT assumed to be required. Whether
 *      registration gates sponsorship is UNVERIFIED.
 */

export type ChallengeContractName =
  | 'FaucetSponsor'
  | 'ChallengeSponsor'
  | 'TargetedSponsor'
  | 'SponsorRegistry';

export interface ChallengeContractRef {
  readonly name: ChallengeContractName;
  readonly address: `0x${string}`;
  /** Role in the challenge, for report readability. */
  readonly purpose: string;
  /** True for the contract the current challenge phase is expected to use. */
  readonly activeForChallenge: boolean;
  /**
   * Byte length observed during the Phase 2C.2C.0 audit, or null when not
   * established. Used ONLY as a soft signal in reports; a mismatch is reported
   * as an observation, never as a hard failure, because proxy/impl upgrades are
   * legitimate.
   */
  readonly expectedCodeBytes: number | null;
}

/**
 * Known challenge contract addresses.
 *
 * Source: official Pharos Atlantic Challenge Starter Kit v0.20.0
 * (`config.atlantic.json`) and the Step 2 guide, cross-checked against
 * `PHAROS_ATLANTIC_CONFIG` in `src/network.ts`.
 *
 * R7.8 CORRECTION
 *   This table previously marked **TargetedSponsor** as
 *   `activeForChallenge: true` and omitted **ChallengeSponsor** entirely. That
 *   inverted the Step 2 requirement: the A/B/C quota exercises are sponsored by
 *   ChallengeSponsor. TargetedSponsor sponsors *any* sender calling an
 *   allowlisted target — it would sponsor Account C (zero quota) as well, so
 *   running the quota exercises against it would prove nothing.
 *
 *   `activeForChallenge` now means "this is the Step 2 quota payer" and is true
 *   for ChallengeSponsor ONLY. TargetedSponsor is retained because it is still
 *   a real contract worth inspecting for Step 3, but it is not the quota payer.
 *
 * `[OBSERVED]` Byte lengths re-confirmed by the R7.8 read-only preflight
 * (block 34280608, chain 688689): Faucet/Targeted/Registry are 268-byte
 * EIP-1967 proxies; ChallengeSponsor is 6483 bytes (not a proxy).
 */
export const CHALLENGE_CONTRACTS: readonly ChallengeContractRef[] = Object.freeze([
  Object.freeze({
    name: 'FaucetSponsor' as const,
    address: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356' as const,
    purpose: 'Step 1 warmup sponsor (daily allowance; not the Step 2 quota payer)',
    activeForChallenge: false,
    expectedCodeBytes: 268,
  }),
  Object.freeze({
    name: 'ChallengeSponsor' as const,
    address: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B' as const,
    purpose: 'Step 2 A/B/C quota payer — the active challenge sponsor',
    activeForChallenge: true,
    expectedCodeBytes: 6483,
  }),
  Object.freeze({
    name: 'TargetedSponsor' as const,
    address: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66' as const,
    purpose:
      'Step 3 participant-app sponsor (any sender, allowlisted target; NOT the Step 2 quota payer)',
    activeForChallenge: false,
    expectedCodeBytes: 268,
  }),
  Object.freeze({
    name: 'SponsorRegistry' as const,
    address: '0x6971878d08a820dcd2ac83a879752788ade4f6c5' as const,
    purpose: 'Sponsor registry proxy',
    activeForChallenge: false,
    expectedCodeBytes: 268,
  }),
]);

export function getChallengeContract(
  name: ChallengeContractName,
): ChallengeContractRef {
  const found = CHALLENGE_CONTRACTS.find((c) => c.name === name);
  if (!found) {
    throw new Error(`Unknown challenge contract: ${name}`);
  }
  return found;
}

/** PHRS uses 18 decimals. Kept as a bigint exponent base for exact formatting. */
export const PHRS_DECIMALS = 18;

export const WEI_PER_PHRS = 10n ** 18n;

/**
 * Format a wei amount as an exact decimal PHRS string.
 *
 * Uses bigint arithmetic throughout — no floating point, so no precision loss
 * on uint256-scale balances. Trailing fractional zeros are trimmed; the value
 * is exact, not rounded.
 */
export function formatPhrs(wei: bigint): string {
  const negative = wei < 0n;
  const magnitude = negative ? -wei : wei;
  const whole = magnitude / WEI_PER_PHRS;
  const fraction = magnitude % WEI_PER_PHRS;

  let out = whole.toString();
  if (fraction > 0n) {
    const padded = fraction.toString().padStart(PHRS_DECIMALS, '0');
    out = `${out}.${padded.replace(/0+$/, '')}`;
  }
  return negative ? `-${out}` : out;
}
