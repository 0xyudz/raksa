/**
 * RAKSA Sponsor Role Model (R7.8)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS MODULE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * Before R7.8, sponsor identity was carried only as loose keys in
 * `PHAROS_ATLANTIC_CONFIG.sponsorAddresses`, and `CHALLENGE_CONTRACTS` marked
 * **TargetedSponsor** as `activeForChallenge: true` while **omitting
 * ChallengeSponsor entirely**. That inverted the official Step 2 requirement:
 * the A/B/C quota exercises are sponsored by ChallengeSponsor, never by
 * TargetedSponsor.
 *
 * The three sponsors are NOT interchangeable. They differ in payer kind, target
 * policy, quota model and challenge step. Treating them as interchangeable is
 * the defect this module prevents.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AUTHORITY
 * ─────────────────────────────────────────────────────────────────────────────
 * Addresses and roles are taken from the official Pharos Atlantic Challenge
 * Starter Kit v0.20.0 (`config.atlantic.json`, `README.md`, `AGENT.md`) and the
 * Step 2 guide — not from RAKSA's prior assumptions.
 *
 *   FaucetSponsor     0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356   268 B proxy
 *   ChallengeSponsor  0xfa219F1493D5ee63cEbC266327E40F0A299D431B  6483 B (not a proxy)
 *   TargetedSponsor   0x78e4F60a08118F57b63f063bAC296cC38a4adA66   268 B proxy
 *   ReferenceApp      0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983   219 B
 *
 * Byte lengths were observed by the R7.8 read-only preflight (block 34280608,
 * chain 688689). They are recorded as *observations*, never as proof of
 * capability: bytecode presence does not establish that a sponsor is funded,
 * unpaused, correctly configured, or willing to pay.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SCOPE
 * ─────────────────────────────────────────────────────────────────────────────
 * This module is PURE CONFIGURATION AND VALIDATION. It performs no I/O, reads no
 * keys, signs nothing and broadcasts nothing. It cannot sponsor a transaction on
 * its own; it only prevents the wrong sponsor from being selected.
 */

import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

/* ────────────────────────────────────────────────────────────────────
 * Role vocabulary
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The three distinct sponsorship roles defined by the challenge.
 *
 * `challenge` is the Step 2 quota payer. It is deliberately a separate role
 * from `targeted` so that no code path can conflate them.
 */
export type SponsorRole = 'faucet' | 'challenge' | 'targeted';

/**
 * How the payer authorizes payment.
 *
 * All three challenge sponsors are DEPLOYED CONTRACTS that authorize by
 * executing `willPay(PaymentContext)`. None is an EOA. This is why the EOA-only
 * signing path could never serve any of them — see `contract-payer.ts`.
 */
export type PayerKind = 'contract' | 'eoa';

/** Which challenge step a role belongs to. */
export type ChallengeStep = 'step-1-warmup' | 'step-2-quota' | 'step-3-apps';

/**
 * Immutable description of one sponsor role.
 *
 * Every field here is load-bearing for substitution safety. In particular
 * `fallbackAllowed` is `false` for every role: no role may silently resolve to
 * a different sponsor.
 */
export interface SponsorRoleDefinition {
  readonly role: SponsorRole;
  /** Canonical lowercase address for this role. */
  readonly address: `0x${string}`;
  /** Human-readable name matching the official kit. */
  readonly displayName: string;
  /** What this sponsor is for. */
  readonly purpose: string;
  /** Which challenge step this sponsor serves. */
  readonly step: ChallengeStep;
  /** Whether the payer is a contract (all three are) or an EOA. */
  readonly payerKind: PayerKind;
  /**
   * Whether a failure to use this sponsor may silently fall back to another.
   * Always `false` — substitution must be an explicit, reported decision.
   */
  readonly fallbackAllowed: false;
  /** True only for sponsors that enforce a per-sender budget. */
  readonly enforcesPerSenderQuota: boolean;
  /** True only for sponsors that sponsor any sender calling an allowlisted target. */
  readonly sponsorsAnySenderForAllowlistedTarget: boolean;
  /**
   * Byte length observed during the R7.8 read-only preflight, or `null` when
   * not established. A soft signal only — proxies and upgrades are legitimate.
   */
  readonly observedCodeBytes: number | null;
}

/* ────────────────────────────────────────────────────────────────────
 * Errors
 * ──────────────────────────────────────────────────────────────────── */

/** Raised when a sponsor address does not match the role it is used for. */
export class SponsorSubstitutionError extends Error {
  readonly role: SponsorRole;
  readonly expected: string;
  readonly actual: string;

  constructor(role: SponsorRole, expected: string, actual: string) {
    super(
      `Sponsor substitution rejected for role "${role}": expected ${expected}, got ${actual}. ` +
        'Sponsor roles are not interchangeable — ChallengeSponsor is the Step 2 quota payer ' +
        'and must never be replaced by TargetedSponsor.',
    );
    this.name = 'SponsorSubstitutionError';
    this.role = role;
    this.expected = expected;
    this.actual = actual;
  }
}

/** Raised when a role is not configured in the active network config. */
export class SponsorRoleUnconfiguredError extends Error {
  readonly role: SponsorRole;

  constructor(role: SponsorRole) {
    super(
      `Sponsor role "${role}" is not configured for this network. ` +
        'RAKSA will not guess or substitute a different sponsor.',
    );
    this.name = 'SponsorRoleUnconfiguredError';
    this.role = role;
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Canonical role table
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The authoritative role table.
 *
 * Order is significant for deterministic reporting: faucet → challenge →
 * targeted mirrors the challenge progression.
 */
export const SPONSOR_ROLES: readonly SponsorRoleDefinition[] = Object.freeze([
  Object.freeze({
    role: 'faucet' as const,
    address: '0x0873e89858d3b08da1b7bd63a8846a12ffdb1356' as const,
    displayName: 'FaucetSponsor',
    purpose: 'Step 1 warmup: sponsors any activated sender within a small daily allowance.',
    step: 'step-1-warmup' as const,
    payerKind: 'contract' as const,
    fallbackAllowed: false as const,
    enforcesPerSenderQuota: false,
    sponsorsAnySenderForAllowlistedTarget: false,
    observedCodeBytes: 268,
  }),
  Object.freeze({
    role: 'challenge' as const,
    address: '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const,
    displayName: 'ChallengeSponsor',
    purpose:
      'Step 2 A/B/C quota exercises: per-sender budget, single call to ReferenceApp.run(uint256).',
    step: 'step-2-quota' as const,
    payerKind: 'contract' as const,
    fallbackAllowed: false as const,
    enforcesPerSenderQuota: true,
    sponsorsAnySenderForAllowlistedTarget: false,
    observedCodeBytes: 6483,
  }),
  Object.freeze({
    role: 'targeted' as const,
    address: '0x78e4f60a08118f57b63f063bac296cc38a4ada66' as const,
    displayName: 'TargetedSponsor',
    purpose:
      'Step 3 participant apps: sponsors ANY sender calling an allowlisted target. No per-sender quota.',
    step: 'step-3-apps' as const,
    payerKind: 'contract' as const,
    fallbackAllowed: false as const,
    enforcesPerSenderQuota: false,
    sponsorsAnySenderForAllowlistedTarget: true,
    observedCodeBytes: 268,
  }),
]);

/** Lookup by role. Throws for unknown roles rather than returning undefined. */
const ROLE_INDEX: ReadonlyMap<SponsorRole, SponsorRoleDefinition> = new Map(
  SPONSOR_ROLES.map((definition) => [definition.role, definition]),
);

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

/** Normalize an address for comparison. Tolerates missing `0x` and mixed case. */
function normalize(address: string): string {
  const trimmed = address.trim().toLowerCase();
  return trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`;
}

/** Return the definition for a role. */
export function getSponsorRole(role: SponsorRole): SponsorRoleDefinition {
  const definition = ROLE_INDEX.get(role);
  if (!definition) {
    throw new SponsorRoleUnconfiguredError(role);
  }
  return definition;
}

/**
 * Identify which role an address belongs to, or `null` when it matches none.
 *
 * This is the reverse lookup used by preflight reporting to prove which sponsor
 * a diagnostic actually talked to, instead of trusting a label.
 */
export function identifySponsorRole(address: string): SponsorRole | null {
  const candidate = normalize(address);
  const match = SPONSOR_ROLES.find((definition) => definition.address === candidate);
  return match ? match.role : null;
}

/**
 * Assert that `address` really is the sponsor for `role`.
 *
 * This is the anti-substitution gate. Every path that is about to treat an
 * address as a particular sponsor must pass through here, so that swapping in
 * TargetedSponsor for the Step 2 exercises fails loudly instead of silently
 * producing plausible-looking results against the wrong payer.
 *
 * @throws {SponsorSubstitutionError} when the address belongs to another role.
 */
export function assertSponsorRole(role: SponsorRole, address: string): SponsorRoleDefinition {
  const definition = getSponsorRole(role);
  const candidate = normalize(address);

  if (candidate !== definition.address) {
    throw new SponsorSubstitutionError(role, definition.address, candidate);
  }

  return definition;
}

/**
 * The Step 2 quota payer, resolved explicitly and without fallback.
 *
 * Reads the configured challenge address from `PHAROS_ATLANTIC_CONFIG` and
 * verifies it against the canonical role table. If configuration and the role
 * table disagree, this throws — it never substitutes TargetedSponsor.
 *
 * @throws {SponsorRoleUnconfiguredError} when no challenge address is configured.
 * @throws {SponsorSubstitutionError} when the configured address is wrong.
 */
export function resolveChallengeSponsor(): SponsorRoleDefinition {
  const configured = PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge;

  if (!configured) {
    throw new SponsorRoleUnconfiguredError('challenge');
  }

  return assertSponsorRole('challenge', configured);
}

/**
 * Resolve any role against the active network configuration.
 *
 * Returns the CANONICAL definition from the role table, so callers get a
 * normalized lowercase address regardless of how the config spelled it. This
 * matters because checksummed and lowercase forms compare unequal as strings.
 *
 * Same anti-substitution guarantees as {@link resolveChallengeSponsor}.
 */
export function resolveSponsorRole(role: SponsorRole): SponsorRoleDefinition {
  const configured = PHAROS_ATLANTIC_CONFIG.sponsorAddresses[role];

  if (!configured) {
    throw new SponsorRoleUnconfiguredError(role);
  }

  // Verify the configured address really is this role, then hand back the
  // canonical (lowercase) definition rather than the raw config string.
  assertSponsorRole(role, configured);
  return getSponsorRole(role);
}

/**
 * The ReferenceApp ChallengeSponsor is allowed to sponsor.
 *
 * ChallengeSponsor enforces `calls[0].to == allowedTarget` and
 * `calls[0].data[0..4] == allowedSelector`. A call to any other target is
 * declined with `WrongTarget`, so this is not merely advisory metadata.
 */
export function resolveReferenceApp(): `0x${string}` {
  const configured = PHAROS_ATLANTIC_CONFIG.referenceApp;
  return configured.toLowerCase() as `0x${string}`;
}

/**
 * Reject any attempt to use a sponsor for a step it does not serve.
 *
 * The failure mode this prevents: running Step 2 quota exercises against
 * TargetedSponsor, which would sponsor Account C (zero quota) as well and make
 * the exercise look like it passed when it proved nothing.
 *
 * @throws {SponsorSubstitutionError} when the role does not serve the step.
 */
export function assertSponsorServesStep(role: SponsorRole, step: ChallengeStep): void {
  const definition = getSponsorRole(role);
  if (definition.step !== step) {
    throw new SponsorSubstitutionError(
      role,
      `${definition.address} (serves ${definition.step})`,
      `${definition.address} used for ${step}`,
    );
  }
}

/**
 * A compact, secret-free description of every role, for preflight output.
 *
 * Deliberately contains no key material and no RPC data — only the static role
 * table, so it can be logged safely.
 */
export function describeSponsorRoles(): ReadonlyArray<{
  readonly role: SponsorRole;
  readonly displayName: string;
  readonly address: `0x${string}`;
  readonly step: ChallengeStep;
  readonly payerKind: PayerKind;
}> {
  return SPONSOR_ROLES.map((definition) => ({
    role: definition.role,
    displayName: definition.displayName,
    address: definition.address,
    step: definition.step,
    payerKind: definition.payerKind,
  }));
}
