/**
 * Service discovery and status endpoints for the RAKSA web server:
 * `GET /api/config`, `GET /api/health`, and `GET /api/evidence`.
 *
 * These payloads describe server-owned configuration, build facts, and
 * historical observations. Serving them performs no network I/O.
 */

import type { ServerResponse } from 'node:http';

import {
  CHAIN_PROFILES,
  MAX_REQUEST_BODY_BYTES,
  POLICY_PRESETS,
} from './config.js';
import { sendJson } from './http.js';
import { type LivePreflightContext } from './live-context.js';
import {
  CONFIGURED_NETWORK_VALUES,
  HISTORICAL_RPC_EVIDENCE,
  HISTORICAL_RPC_PROVENANCE,
  RPC_OBSERVATION_STATE,
} from './evidence.js';
import { SDK_FACTS } from './sdk.js';
import { GAS_POLICY_SUMMARY } from '../gas-policy.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../version.js';

/** `GET /api/config` — server-owned selectors and build capabilities. */
export function handleConfig(res: ServerResponse, live: LivePreflightContext): void {
  sendJson(res, 200, {
    build: {
      packageName: PACKAGE_NAME,
      packageVersion: PACKAGE_VERSION,
      service: 'raksa-web',
    },
    chainProfiles: CHAIN_PROFILES.map((profile) => ({
      id: profile.id,
      label: profile.label,
      chainId: profile.chainId.toString(),
      description: profile.description,
      isProductionBaseline: profile.isProductionBaseline,
    })),
    policyPresets: POLICY_PRESETS.map((preset) => ({
      id: preset.id,
      label: preset.label,
      description: preset.description,
      evaluationMode: preset.policy.evaluationMode,
      rules: preset.policy.rules.map((rule) => {
        const base = {
          ruleId: String(rule.id),
          type: String(rule.type),
          enforcementLayer: String(rule.enforcementLayer),
          isMandatory: rule.isMandatory === true,
          description: String(rule.description),
        };
        switch (rule.type) {
          case 'GAS_LIMIT':
            return { ...base, maxGasLimit: rule.maxGasLimit.toString() };
          case 'VALUE_LIMIT':
            return { ...base, maxValue: rule.maxValue.toString() };
          case 'TARGET_ALLOWLIST':
            return { ...base, allowedTargets: rule.allowedTargets.map(String) };
          case 'SENDER_ALLOWLIST':
            return { ...base, allowedSenders: rule.allowedSenders.map(String) };
          case 'FUNCTION_SELECTOR':
            return { ...base, allowedSelectors: rule.allowedSelectors.map(String) };
          case 'QUOTA':
            return {
              ...base,
              maxSpendPerWallet: rule.maxSpendPerWallet.toString(),
              windowDuration: rule.windowDuration ?? null,
            };
          case 'AUTHORIZATION':
            return {
              ...base,
              requireSignature: rule.requireSignature === true,
              nonceBased: rule.nonceBased === true,
            };
          default:
            return base;
        }
      }),
    })),
    sdk: SDK_FACTS,
    gasPolicy: GAS_POLICY_SUMMARY,
    limits: {
      maxRequestBodyBytes: MAX_REQUEST_BODY_BYTES,
    },
    network: {
      chainId: PHAROS_ATLANTIC_CONFIG.chainId.toString(),
      chainName: PHAROS_ATLANTIC_CONFIG.chainName,
      nativeToken: PHAROS_ATLANTIC_CONFIG.nativeToken,
      sponsorQuotaDenomination: 'PROS',
      rpcUrl: PHAROS_ATLANTIC_CONFIG.rpcUrl,
      explorerUrl: PHAROS_ATLANTIC_CONFIG.explorerUrl,
      sponsoredTransactionType: `0x${PHAROS_ATLANTIC_CONFIG.sponsoredTransactionType.toString(16)}`,
      sponsorAddresses: { ...PHAROS_ATLANTIC_CONFIG.sponsorAddresses },
      referenceApp: PHAROS_ATLANTIC_CONFIG.referenceApp,
      configuredValues: CONFIGURED_NETWORK_VALUES.map((value) => ({ ...value })),
    },
    livePreflight: {
      enabled: live.enabled,
      endpoint: live.enabled ? '/api/preflight/live' : null,
      chainId: PHAROS_ATLANTIC_CONFIG.chainId.toString(),
      rpcUrl: PHAROS_ATLANTIC_CONFIG.rpcUrl,
      readOnly: true,
      supportedSponsorRoles: ['challenge'] as readonly string[],
      selectableSponsorRoles: ['faucet', 'challenge', 'targeted'] as readonly string[],
    },
  });
}

/** `GET /api/health` — local process health only, not chain state. */
export function handleHealth(res: ServerResponse): void {
  sendJson(res, 200, {
    status: 'ok',
    service: 'raksa-web',
    uptimeSeconds: Math.floor(process.uptime()),
    scope: 'local-process-only',
    networkObserved: false,
    sdkLoaded: true,
  });
}

/**
 * `GET /api/evidence` — static evidence surface. Historical RPC observations
 * are labelled with provenance; no on-chain execution evidence exists.
 */
export function handleEvidence(res: ServerResponse, live: LivePreflightContext): void {
  sendJson(res, 200, {
    rpcObservation: {
      state: RPC_OBSERVATION_STATE.state,
      explanation: RPC_OBSERVATION_STATE.explanation,
      liveChecksPerformedByThisBuild: 0,
    },
    historicalObservations: HISTORICAL_RPC_EVIDENCE.map((entry) => ({ ...entry })),
    historicalProvenance: { ...HISTORICAL_RPC_PROVENANCE },
    onChainExecutions: [] as readonly unknown[],
    onChainExplanation:
      'No transaction has been submitted, broadcast, sponsored, or executed by this build. ' +
      (live.enabled
        ? 'The opt-in live path reads chain state only, so an approved preflight result still ' +
          'stops at a local verdict: there are no transaction receipts, no settlement records, ' +
          'and no sponsor charges to display.'
        : 'This server has no live transport enabled, so an approved preflight result stops at ' +
          'a local verdict. There are therefore no transaction receipts, no settlement records, ' +
          'and no sponsor charges to display.'),
  });
}
