/**
 * Policy framework for defining sponsorship rules and enforcement layers
 * (on-chain, off-chain, advisory).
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

/** Fluent builder for policy sets. */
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

  /** Add a sender allowlist rule. */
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

  /** Add a target contract allowlist rule. */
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

  /** Add a function selector allowlist rule. */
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

  /** Add a gas limit ceiling rule. */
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

  /** Add a transaction value limit rule. */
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

  /** Add a per-wallet quota rule. */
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

  /** Add an authorization requirement rule. */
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

  /** Set evaluation mode (ALL rules must pass, or ANY rule can pass). */
  setEvaluationMode(mode: 'ALL' | 'ANY'): this {
    this.evaluationMode = mode;
    return this;
  }

  /** Set policy expiration time. */
  setExpiresAt(timestamp: number): this {
    this.expiresAt = timestamp;
    return this;
  }

  /** Build the policy set. */
  build(): PolicySet {
    return {
      id: this.id,
      name: this.name,
      rules: this.rules,
      evaluationMode: this.evaluationMode,
      expiresAt: this.expiresAt,
    };
  }

  /** Clear rules and restore defaults. */
  reset(): this {
    this.rules = [];
    this.evaluationMode = 'ALL';
    this.expiresAt = undefined;
    return this;
  }
}

/** Pre-built policy templates for common sponsorship scenarios. */
export const POLICY_TEMPLATES = {
  /**
   * Minimal restrictions: value ceiling only. No per-transaction protocol gas
   * ceiling is applied; sponsor gas caps are live sponsor constraints.
   */
  permissive: (id: string): PolicySet => {
    return new PolicyBuilder(id, 'Permissive Policy')
      .addValueLimit(STANDARD_VALUE_CEILING_WEI, { enforcementLayer: 'ONCHAIN' }) // 100 PHRS value ceiling
      .setEvaluationMode('ALL')
      .build();
  },

  /** Allowlists for senders and targets, with gas and value ceilings. */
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

  /** Per-wallet quota and gas ceiling for rate limiting. */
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

  /** DeFi interaction template restricting targets and common selectors. */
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

/** Whether the policy has an expiry timestamp in the past. */
export function isPolicyExpired(policy: PolicySet, nowTimestamp?: number): boolean {
  if (!policy.expiresAt) {
    return false;
  }

  const now = nowTimestamp ?? Math.floor(Date.now() / 1000);
  return now > policy.expiresAt;
}

/** Merge policies conservatively: all rules from every policy, mode ALL. */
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

/** Filter rules by enforcement layer. */
export function filterRulesByEnforcement(
  policy: PolicySet,
  layer: PolicyEnforcementLayer
): PolicyRuleType[] {
  return policy.rules.filter(rule => rule.enforcementLayer === layer);
}

/** Return mandatory rules only. */
export function getMandatoryRules(policy: PolicySet): PolicyRuleType[] {
  return policy.rules.filter(rule => rule.isMandatory);
}

/** Return advisory rules only. */
export function getAdvisoryRules(policy: PolicySet): PolicyRuleType[] {
  return policy.rules.filter(rule => !rule.isMandatory);
}

/** Export a policy summary as JSON. */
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
