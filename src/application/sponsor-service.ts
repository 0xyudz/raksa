/**
 * RAKSA Sponsor Service
 * 
 * Application-layer sponsor management with correct Phase 2A types.
 */

import type {
  PolicySet,
  SponsoredTransaction,
} from '../types.js';
import {
  isPolicyConclusive,
  validatePolicy,
} from '../guard.js';
import { PolicyBuilder } from '../policy.js';
import { getSponsorRole } from './sponsor-roles.js';

export type SponsorId = string & { readonly __brand: 'SponsorId' };

export function createSponsorId(address: string): SponsorId {
  if (!address.startsWith('0x') || address.length !== 42) {
    throw new Error('Invalid sponsor address');
  }
  return address.toLowerCase() as SponsorId;
}

export interface SponsorOnboarding {
  address: string;
  name: string;
  initialQuota: bigint;
  createdAt: number;
}

export interface SponsorStatus {
  sponsorId: SponsorId;
  name: string;
  address: string;
  policies: PolicySet[];
  activePolicyCount: number;
  createdAt: number;
  status: 'active' | 'paused' | 'disabled';
}

export interface SponsorQuota {
  sponsorId: SponsorId;
  initialQuota: bigint;
  currentQuota: bigint;
  estimatedCost: bigint;
  lastUpdated: number;
  source: 'estimated' | 'unknown';
}

/**
 * Sponsor Service
 */
export class SponsorService {
  private sponsors: Map<SponsorId, SponsorOnboarding> = new Map();
  private policies: Map<SponsorId, PolicySet[]> = new Map();
  private quotaEstimates: Map<SponsorId, SponsorQuota> = new Map();

  onboardSponsor(input: {
    address: string;
    name: string;
    initialQuota: bigint;
  }): SponsorId {
    const sponsorId = createSponsorId(input.address);

    if (this.sponsors.has(sponsorId)) {
      throw new Error(`Sponsor already onboarded: ${sponsorId}`);
    }

    this.sponsors.set(sponsorId, {
      address: input.address,
      name: input.name,
      initialQuota: input.initialQuota,
      createdAt: Date.now(),
    });

    this.policies.set(sponsorId, []);
    this.quotaEstimates.set(sponsorId, {
      sponsorId,
      initialQuota: input.initialQuota,
      currentQuota: input.initialQuota,
      estimatedCost: 0n,
      lastUpdated: Date.now(),
      source: 'estimated',
    });

    return sponsorId;
  }

  createPolicy(sponsorId: SponsorId, policy: PolicySet): PolicySet {
    if (!this.sponsors.has(sponsorId)) {
      throw new Error(`Sponsor not found: ${sponsorId}`);
    }

    const policies = this.policies.get(sponsorId);
    if (!policies) {
      throw new Error(`Policies not initialized for sponsor: ${sponsorId}`);
    }

    if (policies.some(p => p.id === policy.id)) {
      throw new Error(`Policy already exists: ${policy.id}`);
    }

    policies.push(policy);
    return policy;
  }

  getPolicies(sponsorId: SponsorId): PolicySet[] {
    if (!this.sponsors.has(sponsorId)) {
      throw new Error(`Sponsor not found: ${sponsorId}`);
    }

    return this.policies.get(sponsorId) ?? [];
  }

  getPolicy(sponsorId: SponsorId, policyId: string): PolicySet | null {
    const policies = this.getPolicies(sponsorId);
    return policies.find(p => p.id === policyId) ?? null;
  }

  updatePolicy(sponsorId: SponsorId, policy: PolicySet): PolicySet {
    const policies = this.getPolicies(sponsorId);
    const index = policies.findIndex(p => p.id === policy.id);

    if (index === -1) {
      throw new Error(`Policy not found: ${policy.id}`);
    }

    policies[index] = policy;
    return policy;
  }

  deletePolicy(sponsorId: SponsorId, policyId: string): void {
    const policies = this.getPolicies(sponsorId);
    const index = policies.findIndex(p => p.id === policyId);

    if (index === -1) {
      throw new Error(`Policy not found: ${policyId}`);
    }

    policies.splice(index, 1);
  }

  evaluateTransaction(
    sponsorId: SponsorId,
    transaction: SponsoredTransaction
  ): PolicySet | null {
    const policies = this.getPolicies(sponsorId);

    for (const policy of policies) {
      const result = validatePolicy(transaction, policy);
      // R10: require a conclusive approval, not merely the absence of a
      // recorded violation. An indeterminate mandatory rule must not match.
      if (isPolicyConclusive(result)) {
        return policy;
      }
    }

    return null;
  }

  getStatus(sponsorId: SponsorId): SponsorStatus {
    const sponsor = this.sponsors.get(sponsorId);
    if (!sponsor) {
      throw new Error(`Sponsor not found: ${sponsorId}`);
    }

    const policies = this.getPolicies(sponsorId);

    return {
      sponsorId,
      name: sponsor.name,
      address: sponsor.address,
      policies,
      activePolicyCount: policies.length,
      createdAt: sponsor.createdAt,
      status: 'active',
    };
  }

  getQuotaEstimate(sponsorId: SponsorId): SponsorQuota {
    if (!this.sponsors.has(sponsorId)) {
      throw new Error(`Sponsor not found: ${sponsorId}`);
    }

    const quota = this.quotaEstimates.get(sponsorId);
    if (!quota) {
      throw new Error(`Quota not initialized for sponsor: ${sponsorId}`);
    }

    return quota;
  }

  reserveQuotaForTransaction(
    sponsorId: SponsorId,
    estimatedCost: bigint
  ): void {
    const quota = this.getQuotaEstimate(sponsorId);

    if (quota.currentQuota < estimatedCost) {
      throw new Error(
        `Insufficient quota estimate: need ${estimatedCost}, have ${quota.currentQuota}`
      );
    }

    quota.currentQuota -= estimatedCost;
    quota.estimatedCost += estimatedCost;
    quota.lastUpdated = Date.now();
  }

  confirmQuotaConsumption(
    sponsorId: SponsorId,
    estimatedCost: bigint,
    actualCost: bigint
  ): void {
    const quota = this.getQuotaEstimate(sponsorId);

    quota.estimatedCost -= estimatedCost;
    quota.currentQuota += estimatedCost;
    quota.currentQuota -= actualCost;
    quota.lastUpdated = Date.now();
  }

  releaseQuotaReservation(
    sponsorId: SponsorId,
    reservedCost: bigint
  ): void {
    const quota = this.getQuotaEstimate(sponsorId);

    quota.estimatedCost -= reservedCost;
    quota.currentQuota += reservedCost;
    quota.lastUpdated = Date.now();
  }

  listSponsors(): SponsorStatus[] {
    return Array.from(this.sponsors.keys()).map(sponsorId =>
      this.getStatus(sponsorId)
    );
  }

  hasSponsor(sponsorId: SponsorId): boolean {
    return this.sponsors.has(sponsorId);
  }

  getSponsorByAddress(address: string): SponsorStatus | null {
    try {
      const sponsorId = createSponsorId(address);
      return this.getStatus(sponsorId);
    } catch {
      return null;
    }
  }
}

/**
 * Options for {@link createDemoSponsorService}.
 *
 * R7.9: sponsor selection is now EXPLICIT. Before this, the demo hardcoded
 * TargetedSponsor while the rest of the SDK was being corrected to treat
 * ChallengeSponsor as the Step 2 quota payer — so the demo's default silently
 * contradicted the corrected architecture and could be mistaken for a Step 2
 * setup.
 */
export interface DemoSponsorOptions {
  /**
   * Which sponsor role the demo should model. Defaults to `'targeted'`, which
   * preserves the historical demo behaviour — but the label is now derived from
   * the role, so it can never claim to be ChallengeSponsor while pointing at
   * TargetedSponsor.
   */
  readonly role?: 'faucet' | 'challenge' | 'targeted';
}

/**
 * Build an in-memory demo sponsor service.
 *
 * ── WHAT THIS IS NOT ───────────────────────────────────────────────────────
 * This is a LOCAL SIMULATION. `initialQuota` is a demo figure, not chain state,
 * and `SponsorQuota.source` reports `'estimated'` accordingly. Nothing here
 * reads or writes the real sponsor contract. To inspect actual budgets use
 * `challenge-sponsor-reader.ts`, which performs read-only `eth_call`s.
 *
 * ── NO SILENT SUBSTITUTION ─────────────────────────────────────────────────
 * The address comes from the canonical role table, so `role: 'challenge'` always
 * yields the real ChallengeSponsor address and never TargetedSponsor. The
 * display name is derived from the same role, so the label and the address
 * cannot disagree.
 *
 * @throws {SponsorRoleUnconfiguredError} for an unknown role.
 */
export function createDemoSponsorService(options: DemoSponsorOptions = {}): {
  service: SponsorService;
  sponsorId: SponsorId;
  policyId: string;
} {
  const role = options.role ?? 'targeted';
  const definition = getSponsorRole(role);

  const service = new SponsorService();

  const sponsorId = service.onboardSponsor({
    address: definition.address,
    name: `${definition.displayName} Demo`,
    initialQuota: 100n * 10n ** 18n,
  });

  const policy = new PolicyBuilder('demo-permissive', 'Demo Permissive Policy')
    .build();

  service.createPolicy(sponsorId, policy);

  return {
    service,
    sponsorId,
    policyId: policy.id,
  };
}
