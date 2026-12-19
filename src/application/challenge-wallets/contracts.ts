/**
 * RAKSA — Challenge Contract References
 *
 * Configuration-only references for the Pharos Atlantic challenge contracts.
 * These addresses are references to inspect, never proof of capability.
 *
 * READ-ONLY CONTRACT
 *   Nothing in this module or its consumers calls a state-changing function.
 *   The only contract interaction is `eth_getCode`, a pure read that cannot
 *   mutate state, consume quota, or emit logs.
 *
 * NON-INFERENCE RULES
 *   1. Bytecode presence proves only that an account has code. It does NOT
 *      prove the contract is the expected implementation, is unpaused, is
 *      funded, is correctly configured, or will sponsor anything.
 *   2. Bytecode presence at TargetedSponsor does NOT establish sponsorship
 *      readiness; that remains UNKNOWN pending organizer confirmation and a
 *      satisfiable `willPay` context.
 *   3. Whether SponsorRegistry registration gates sponsorship is unverified.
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
   * Byte length used as a soft signal in reports, or null when not
   * established. A mismatch is reported as an observation, never a hard
   * failure, because proxy/implementation upgrades are legitimate.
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
 * `activeForChallenge` means "this is the Step 2 quota payer" and is true for
 * ChallengeSponsor only. TargetedSponsor sponsors any sender calling an
 * allowlisted target (including zero-quota Account C), so it is retained for
 * inspection but is not the quota payer.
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
