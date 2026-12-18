/**
 * RAKSA Policy Abstraction
 * 
 * Policy framework for defining sponsorship rules and enforcements.
 * Clearly separates on-chain, off-chain, and advisory enforcement layers.
 */

import type { Address, Hex } from 'viem';
import type {
  PolicySet,
  PolicyRuleType,
  PolicyEnforcementLayer,
  PolicyRule,
} from './types.js';
import {
  INTERNAL_TEMPLATE_GAS_CEILINGS,
  STANDARD_VALUE_CEILING_WEI,
} from './gas-policy.js';

/**
 * Policy Builder
 * 
 * Fluent API for constructing policy sets
 */
export class PolicyBuilder {
  private id: string;
  private name: string;
  private rules: PolicyRuleType[] = [];
  private evaluationMode: 'ALL' | 'ANY' = 'ALL';
  private expiresAt?: number;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }

  /**
   * Add sender allowlist rule
   * 
   * Enforcement: Can be on-chain (checked in sponsor.willPay)
   * or off-chain (checked by RAKSA Guard preflight)
   */
  addSenderAllowlist(
    senders: Address[],
    options?: {
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'SENDER_ALLOWLIST',
      id: `sender-allowlist-${this.rules.length}`,
      description: `Only allow transactions from: ${senders.join(', ')}`,
      enforcementLayer: options?.enforcementLayer ?? 'OFFCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: `Sender not in allowlist: ${senders.join(', ')}`,
      allowedSenders: senders,
    });
    return this;
  }

  /**
   * Add target contract allowlist rule
   * 
   * Enforcement: Off-chain (requires parsing callData)
   */
  addTargetAllowlist(
    targets: Address[],
    options?: {
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'TARGET_ALLOWLIST',
      id: `target-allowlist-${this.rules.length}`,
      description: `Only allow calls to: ${targets.join(', ')}`,
      enforcementLayer: options?.enforcementLayer ?? 'OFFCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: `Target not in allowlist: ${targets.join(', ')}`,
      allowedTargets: targets,
    });
    return this;
  }

  /**
   * Add function selector allowlist rule
   * 
   * Enforcement: Off-chain (requires parsing callData selector)
   */
  addFunctionSelectorAllowlist(
    selectors: Hex[],
    options?: {
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'FUNCTION_SELECTOR',
      id: `function-selector-${this.rules.length}`,
      description: `Only allow functions: ${selectors.join(', ')}`,
      enforcementLayer: options?.enforcementLayer ?? 'OFFCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: `Function selector not in allowlist: ${selectors.join(', ')}`,
      allowedSelectors: selectors,
    });
    return this;
  }

  /**
   * Add gas limit ceiling rule
   * 
   * Enforcement: On-chain (sponsor.willPay checks gasLimit from PaymentContext)
   * Example: TargetedSponsor enforces max 1M gas on-chain
   */
  addGasLimitCeiling(
    maxGas: bigint,
    options?: {
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'GAS_LIMIT',
      id: `gas-limit-${this.rules.length}`,
      description: `Maximum gas limit: ${maxGas.toString()}`,
      enforcementLayer: options?.enforcementLayer ?? 'ONCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: `Gas limit exceeds maximum: ${maxGas.toString()}`,
      maxGasLimit: maxGas,
    });
    return this;
  }

  /**
   * Add transaction value limit rule
   * 
   * Enforcement: On-chain (sponsor.willPay checks callValue from PaymentContext)
   */
  addValueLimit(
    maxValue: bigint,
    options?: {
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'VALUE_LIMIT',
      id: `value-limit-${this.rules.length}`,
      description: `Maximum transaction value: ${maxValue.toString()}`,
      enforcementLayer: options?.enforcementLayer ?? 'ONCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: `Transaction value exceeds maximum: ${maxValue.toString()}`,
      maxValue,
    });
    return this;
  }

  /**
   * Add per-wallet quota rule
   * 
   * Enforcement: On-chain (sponsor contract tracks per-wallet state) or off-chain
   * This is advisory until verified with real quota implementation
   */
  addPerWalletQuota(
    maxSpend: bigint,
    options?: {
      windowDuration?: number; // seconds
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'QUOTA',
      id: `quota-${this.rules.length}`,
      description: `Maximum spend per wallet: ${maxSpend.toString()} ${
        options?.windowDuration ? `per ${options.windowDuration}s` : ''
      }`,
      enforcementLayer: options?.enforcementLayer ?? 'ADVISORY',
      isMandatory: options?.isMandatory ?? false,
      violationMessage: `Wallet quota exceeded: ${maxSpend.toString()}`,
      maxSpendPerWallet: maxSpend,
      windowDuration: options?.windowDuration,
    });
    return this;
  }

  /**
   * Add authorization requirement rule
   * 
   * Enforcement: On-chain (sponsor contract verifies signature/nonce)
   */
  addAuthorizationRequirement(
    options?: {
      requireSignature?: boolean;
      nonceBased?: boolean;
      enforcementLayer?: PolicyEnforcementLayer;
      isMandatory?: boolean;
    }
  ): this {
    this.rules.push({
      type: 'AUTHORIZATION',
      id: `auth-${this.rules.length}`,
      description: `Requires ${options?.requireSignature ? 'signature' : ''} ${
        options?.nonceBased ? 'nonce-based' : ''
      } authorization`,
      enforcementLayer: options?.enforcementLayer ?? 'ONCHAIN',
      isMandatory: options?.isMandatory ?? true,
      violationMessage: 'Transaction not authorized',
      requireSignature: options?.requireSignature ?? true,
      nonceBased: options?.nonceBased,
    });
    return this;
  }

  /**
   * Set evaluation mode (ALL rules must pass, or ANY rule can pass)
   */
  setEvaluationMode(mode: 'ALL' | 'ANY'): this {
    this.evaluationMode = mode;
    return this;
  }

  /**
   * Set policy expiration time
   */
  setExpiresAt(timestamp: number): this {
    this.expiresAt = timestamp;
    return this;
  }

  /**
   * Build the policy set
   */
  build(): PolicySet {
    return {
      id: this.id,
      name: this.name,
      rules: this.rules,
      evaluationMode: this.evaluationMode,
      expiresAt: this.expiresAt,
    };
  }

  /**
   * Reset builder
   */
  reset(): this {
    this.rules = [];
    this.evaluationMode = 'ALL';
    this.expiresAt = undefined;
    return this;
  }
}

/**
 * Template Policies
 * 
 * Pre-built policy templates for common sponsorship scenarios
 */
export const POLICY_TEMPLATES = {
  /**
   * Permissive Policy
   *
   * Minimal restrictions. This template previously carried a 10,000,000 gas
   * ceiling described as enforcing "protocol limits". Tracing that value
   * (see src/gas-policy.ts) shows it was an internal placeholder with no
   * official Pharos basis: official documentation specifies NO
   * per-transaction protocol gas ceiling
   * (NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION), and sponsor gas caps
   * are per-sponsor contract constraints read live, not template constants.
   * The unjustified ceiling has therefore been REMOVED rather than replaced
   * with another arbitrary number. What remains is the value ceiling, which
   * is independent of gas policy and preserved unchanged.
   */
  permissive: (id: string): PolicySet => {
    return new PolicyBuilder(id, 'Permissive Policy')
      .addValueLimit(STANDARD_VALUE_CEILING_WEI, { enforcementLayer: 'ONCHAIN' }) // 100 PHRS value ceiling (independent of gas policy)
      .setEvaluationMode('ALL')
      .build();
  },

  /**
   * Restricted Policy
   * 
   * Strong restrictions, good for limited sponsorship budgets
   * Requires allowlists for senders and targets
   */
  restricted: (id: string, senders: Address[], targets: Address[]): PolicySet => {
    return new PolicyBuilder(id, 'Restricted Policy')
      .addSenderAllowlist(senders, { enforcementLayer: 'OFFCHAIN', isMandatory: true })
      .addTargetAllowlist(targets, { enforcementLayer: 'OFFCHAIN', isMandatory: true })
      .addGasLimitCeiling(INTERNAL_TEMPLATE_GAS_CEILINGS.restricted, { enforcementLayer: 'ONCHAIN', isMandatory: true })
      .addValueLimit(10n * 10n ** 18n, { enforcementLayer: 'ONCHAIN', isMandatory: true })
      .addPerWalletQuota(1n * 10n ** 18n, {
        enforcementLayer: 'ADVISORY',
        isMandatory: false,
      })
      .setEvaluationMode('ALL')
      .build();
  },

  /**
   * Rate Limited Policy
   * 
   * Prevents abuse through rate limiting
   * Good for protecting against quota exhaustion
   */
  rateLimited: (id: string): PolicySet => {
    return new PolicyBuilder(id, 'Rate Limited Policy')
      .addPerWalletQuota(10n * 10n ** 15n, {
        windowDuration: 3600, // 1 hour
        enforcementLayer: 'ADVISORY',
        isMandatory: false,
      })
      .addGasLimitCeiling(INTERNAL_TEMPLATE_GAS_CEILINGS.rateLimited, { enforcementLayer: 'ONCHAIN' })
      .setEvaluationMode('ALL')
      .build();
  },

  /**
   * DeFi Protocol Policy
   * 
   * Specific to DeFi interactions (swap, liquidity, etc.)
   * Restricts to known function selectors
   */
  defiProtocol: (id: string, protocols: Address[]): PolicySet => {
    const commonSelectors: Hex[] = [
      '0xa9059cbb', // transfer(address,uint256)
      '0x095ea7b3', // approve(address,uint256)
      '0xe8e33700', // addLiquidity(...)
      '0x18cbafe5', // swapExactTokensForTokens(...)
    ];

    return new PolicyBuilder(id, 'DeFi Protocol Policy')
      .addTargetAllowlist(protocols, { enforcementLayer: 'OFFCHAIN', isMandatory: true })
      .addFunctionSelectorAllowlist(commonSelectors, {
        enforcementLayer: 'OFFCHAIN',
        isMandatory: false,
      })
      .addGasLimitCeiling(INTERNAL_TEMPLATE_GAS_CEILINGS.defiProtocol, { enforcementLayer: 'ONCHAIN' })
      .setEvaluationMode('ALL')
      .build();
  },
} as const;

/**
 * Check if policy is expired
 */
export function isPolicyExpired(policy: PolicySet, nowTimestamp?: number): boolean {
  if (!policy.expiresAt) {
    return false;
  }

  const now = nowTimestamp ?? Math.floor(Date.now() / 1000);
  return now > policy.expiresAt;
}

/**
 * Merge multiple policies (conservative: ALL rules from all policies)
 */
export function mergePolicies(
  policies: PolicySet[],
  mergedId: string,
  mergedName: string
): PolicySet {
  const allRules: PolicyRuleType[] = [];

  for (const policy of policies) {
    allRules.push(...policy.rules);
  }

  return {
    id: mergedId,
    name: mergedName,
    rules: allRules,
    evaluationMode: 'ALL',
  };
}

/**
 * Filter rules by enforcement layer
 */
export function filterRulesByEnforcement(
  policy: PolicySet,
  layer: PolicyEnforcementLayer
): PolicyRuleType[] {
  return policy.rules.filter(rule => rule.enforcementLayer === layer);
}

/**
 * Get mandatory rules only
 */
export function getMandatoryRules(policy: PolicySet): PolicyRuleType[] {
  return policy.rules.filter(rule => rule.isMandatory);
}

/**
 * Get advisory rules only
 */
export function getAdvisoryRules(policy: PolicySet): PolicyRuleType[] {
  return policy.rules.filter(rule => !rule.isMandatory);
}

/**
 * Export policy as JSON
 */
export function exportPolicyAsJSON(policy: PolicySet): string {
  return JSON.stringify(
    {
      id: policy.id,
      name: policy.name,
      evaluationMode: policy.evaluationMode,
      expiresAt: policy.expiresAt,
      ruleCount: policy.rules.length,
      onchainRules: policy.rules.filter(r => r.enforcementLayer === 'ONCHAIN').length,
      offchainRules: policy.rules.filter(r => r.enforcementLayer === 'OFFCHAIN').length,
      advisoryRules: policy.rules.filter(r => r.enforcementLayer === 'ADVISORY').length,
    },
    null,
    2
  );
}
