/**
 * Server-owned web configuration: chain profiles, policy presets, limits, and
 * the live-preflight opt-in.
 *
 * The preflight API accepts only a raw envelope and the identifier of a policy
 * preset. Everything here is server-owned: callers cannot invent a rule, widen
 * a ceiling, add an allowlist entry, supply a sender or verdict, or choose an
 * arbitrary chain. A caller selects a preset by id, and that is all.
 *
 * Two chain profiles exist:
 *  - `atlantic`: the production baseline (Pharos Atlantic, chain id 688689)
 *    and the default.
 *  - `local-test`: binds to chain 1337 so the specification fixture can
 *    exercise the full pipeline. It is a target-network selection, not a
 *    bypass: chain binding still runs on every request, and
 *    `isProductionBaseline` lets the UI label results so an approval under
 *    `local-test` is never presented as Atlantic eligibility.
 */

import type { PolicySet } from '../types.js';
import {
  NATIVE_TRANSFER_INTRINSIC_GAS,
  STANDARD_VALUE_CEILING_WEI,
} from '../gas-policy.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

/* Chain profiles. */

export interface ChainProfile {
  /** Stable identifier the API accepts. */
  readonly id: string;
  /** Chain id the envelope is bound to for this profile. */
  readonly chainId: bigint;
  /** Short label for the UI. */
  readonly label: string;
  /** Longer explanation, shown next to the selector. */
  readonly description: string;
  /**
   * True only for the Pharos Atlantic production baseline. The UI must not
   * present an approval under any other profile as Atlantic sponsorship
   * eligibility.
   */
  readonly isProductionBaseline: boolean;
}

export const CHAIN_PROFILES: readonly ChainProfile[] = Object.freeze([
  Object.freeze({
    id: 'atlantic',
    /* Derived from the single network declaration in `src/network.ts`. */
    chainId: BigInt(PHAROS_ATLANTIC_CONFIG.chainId),
    label: PHAROS_ATLANTIC_CONFIG.chainName,
    description:
      `Production baseline. Envelopes are bound to chain id ${PHAROS_ATLANTIC_CONFIG.chainId}. ` +
      'This is the only profile that reflects real Pharos Atlantic sponsorship eligibility.',
    isProductionBaseline: true,
  }),
  Object.freeze({
    id: 'local-test',
    chainId: 1337n,
    label: 'Local test vector (chain 1337)',
    description:
      'Evaluation profile for the published specification fixture, which is a ' +
      'chain-1337 envelope. Use this only to exercise the verification and policy ' +
      'pipeline. A result here is NOT evidence of Atlantic eligibility.',
    isProductionBaseline: false,
  }),
]);

export const DEFAULT_CHAIN_PROFILE_ID = 'atlantic';

export function findChainProfile(id: string): ChainProfile | undefined {
  return CHAIN_PROFILES.find((profile) => profile.id === id);
}

/*
 * Policy presets. Each is a complete frozen `PolicySet`, never mutated and
 * never assembled from caller input. They span the three policy outcomes
 * through real engine evaluations:
 *
 *   standard       -> all rules PASS              -> POLICY_APPROVED
 *   transfer-gas   -> gas ceiling violated        -> POLICY_DENIED
 *   target-scoped  -> target undecidable (to=null)-> POLICY_INDETERMINATE
 *   sender-scoped  -> sender not enrolled         -> POLICY_DENIED
 *
 * `sender-scoped` shows that provenance reaches the engine: its rejection
 * message names the address recovered from the envelope, which the caller never
 * supplies and cannot influence.
 */

export interface PolicyPreset {
  /** Stable identifier the API accepts. */
  readonly id: string;
  /** Short label for the UI. */
  readonly label: string;
  /** What this preset is for, and what a result under it does and does not mean. */
  readonly description: string;
  /** The frozen policy set handed to the pinned composition. */
  readonly policy: PolicySet;
}

/**
 * `standard` — value-ceiling policy with no invented gas ceiling.
 *
 * Official Pharos documentation specifies no per-transaction protocol gas
 * ceiling, so none is asserted here. Gas is governed where evidence exists:
 * offline, sufficiency is not decidable from the envelope alone; live, the
 * unified pipeline reads the sponsor's immutable `maxGasLimitPerTx` at a pinned
 * block and applies the estimate-plus-20% sufficiency check.
 *
 * The 100 PHRS value ceiling is decidable for any structurally valid 0x53
 * envelope, so this preset still reaches the approval path.
 */
const STANDARD: PolicySet = Object.freeze({
  id: 'standard',
  name: 'Standard sponsorship policy',
  evaluationMode: 'ALL',
  rules: Object.freeze([
    Object.freeze({
      id: 'value-ceiling',
      description: 'Transferred value must not exceed the sponsorship ceiling',
      enforcementLayer: 'ONCHAIN' as const,
      isMandatory: true,
      type: 'VALUE_LIMIT' as const,
      maxValue: STANDARD_VALUE_CEILING_WEI,
    }),
  ]),
}) as PolicySet;

/**
 * `transfer-gas` — a tight demonstration ceiling at the native-transfer
 * intrinsic cost (21,000 gas, aligned with the Ethereum EVM table).
 *
 * Any envelope requesting more is refused by a decidable rule, producing a
 * real `POLICY_DENIED`. This is a RAKSA demonstration policy built on that
 * documented figure; it is not a Pharos protocol ceiling or a sponsor rule.
 */
const TRANSFER_GAS: PolicySet = Object.freeze({
  id: 'transfer-gas',
  name: 'Transfer-class gas ceiling (21000)',
  evaluationMode: 'ALL',
  rules: Object.freeze([
    Object.freeze({
      id: 'gas-ceiling-transfer',
      description: 'Only plain-transfer gas budgets are sponsored',
      enforcementLayer: 'ONCHAIN' as const,
      isMandatory: true,
      type: 'GAS_LIMIT' as const,
      maxGasLimit: NATIVE_TRANSFER_INTRINSIC_GAS,
    }),
  ]),
}) as PolicySet;

/**
 * `target-scoped` — restrict sponsorship to the ChallengeSponsor reference app.
 *
 * `TARGET_ALLOWLIST` is undecidable for a contract-creation envelope (no `to`
 * address exists), so the engine reports INDETERMINATE rather than inventing a
 * PASS or FAIL: absence of an answer is not an approval.
 */
const TARGET_SCOPED: PolicySet = Object.freeze({
  id: 'target-scoped',
  name: 'Target-scoped sponsorship (reference app only)',
  evaluationMode: 'ALL',
  rules: Object.freeze([
    Object.freeze({
      id: 'target-allowlist',
      description: 'Only the ChallengeSponsor reference app may be sponsored',
      enforcementLayer: 'OFFCHAIN' as const,
      isMandatory: true,
      type: 'TARGET_ALLOWLIST' as const,
      allowedTargets: Object.freeze(['0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983']),
    }),
  ]),
}) as PolicySet;

/**
 * `sender-scoped` — an allowlist holding one address that is deliberately not
 * the fixture sender. A valid envelope is refused, and the rejection names the
 * sender recovered from the envelope, which only the engine can supply.
 */
const SENDER_SCOPED: PolicySet = Object.freeze({
  id: 'sender-scoped',
  name: 'Sender-scoped sponsorship (example allowlist)',
  evaluationMode: 'ALL',
  rules: Object.freeze([
    Object.freeze({
      id: 'sender-allowlist',
      description: 'Only enrolled senders may be sponsored',
      enforcementLayer: 'OFFCHAIN' as const,
      isMandatory: true,
      type: 'SENDER_ALLOWLIST' as const,
      allowedSenders: Object.freeze(['0x000000000000000000000000000000000000dEaD']),
    }),
  ]),
}) as PolicySet;

export const POLICY_PRESETS: readonly PolicyPreset[] = Object.freeze([
  Object.freeze({
    id: 'standard',
    label: 'Standard sponsorship',
    description:
      'Value ceiling 100 PHRS, and no invented gas ceiling. Official Pharos documentation ' +
      'specifies no per-transaction protocol gas ceiling, so none is asserted here; live ' +
      'evaluations instead read the sponsor gas cap and check estimate sufficiency. The ' +
      'value rule is decidable for any valid envelope, so this preset reaches the approval path.',
    policy: STANDARD,
  }),
  Object.freeze({
    id: 'transfer-gas',
    label: 'Transfer-class gas ceiling',
    description:
      'Rejects any envelope requesting more than 21,000 gas. A decidable rule, ' +
      'so a violation produces a conclusive denial rather than an indeterminate.',
    policy: TRANSFER_GAS,
  }),
  Object.freeze({
    id: 'target-scoped',
    label: 'Target-scoped (reference app)',
    description:
      'Allows only the ChallengeSponsor reference app. Undecidable for a ' +
      'contract-creation envelope, which demonstrates INDETERMINATE ≠ approval.',
    policy: TARGET_SCOPED,
  }),
  Object.freeze({
    id: 'sender-scoped',
    label: 'Sender-scoped (example allowlist)',
    description:
      'Requires the recovered sender to be enrolled. The allowlist holds one ' +
      'unrelated address, so a valid envelope is refused and the message names ' +
      'the sender recovered from the envelope.',
    policy: SENDER_SCOPED,
  }),
]);

export const DEFAULT_POLICY_PRESET_ID = 'standard';

export function findPolicyPreset(id: string): PolicyPreset | undefined {
  return POLICY_PRESETS.find((preset) => preset.id === id);
}

/*
 * Request limits, enforced before any SDK work. Independent of the SDK's own
 * `MAX_ENVELOPE_BYTES` so a hostile body is rejected without being buffered in
 * full.
 */

/** Maximum accepted HTTP request body, in bytes. */
export const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;

/** Maximum accepted envelope string length, in characters (2 MiB of hex + `0x`). */
export const MAX_ENVELOPE_HEX_CHARS = 2 * 1024 * 1024 + 2;

/*
 * Operational limits. These bound availability, not trust: one client cannot
 * starve the process of sockets, memory, or event-loop time, and a hung upload
 * cannot hold a connection forever. They never change a verdict: a throttled
 * request is refused (429/503), never evaluated with a degraded rule set.
 */

/**
 * Wall-clock budget for receiving a complete request, in milliseconds.
 *
 * Node's default is 300 s, which lets a slow-drip upload occupy a socket for
 * five minutes. A local tool has no reason to accept a body that slowly.
 */
export const WEB_REQUEST_TIMEOUT_MS = 30_000;

/** Budget for receiving the request headers only. */
export const WEB_HEADERS_TIMEOUT_MS = 15_000;

/** Idle keep-alive socket lifetime, in milliseconds. */
export const WEB_KEEP_ALIVE_TIMEOUT_MS = 5_000;

/**
 * Maximum requests being processed concurrently.
 *
 * Each in-flight request may hold up to `MAX_REQUEST_BODY_BYTES`, so an
 * unbounded count is an unbounded memory commitment. Excess requests are
 * refused with 503 rather than queued, because a queue would just move the
 * memory problem behind a delay.
 */
export const MAX_CONCURRENT_REQUESTS = 64;

/** Length of the per-client rate-limit window, in milliseconds. */
export const WEB_RATE_LIMIT_WINDOW_MS = 60_000;

/**
 * Requests allowed per client per window.
 *
 * Deliberately generous: the bundled UI and the regression suite together make
 * a few dozen requests from loopback, and this is a local single-user tool.
 * The limit exists to stop a runaway loop, not to ration normal use.
 */
export const WEB_RATE_LIMIT_MAX_REQUESTS = 600;

/** Time allowed for in-flight requests to finish during shutdown. */
export const WEB_SHUTDOWN_GRACE_MS = 5_000;

/** Server port. Overridable by environment variable for local convenience. */
export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['RAKSA_PORT'];
  if (raw === undefined || raw === '') return 4173;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return 4173;
  return parsed;
}

/** Host to bind. Loopback only — this build is a local developer tool. */
export const BIND_HOST = '127.0.0.1';

/**
 * Whether a bind host is a loopback address.
 *
 * This build is a local preflight tool: it holds no credentials and speaks to
 * no chain, but binding it to a routable interface would still expose a
 * request parser and a decision surface to the network for no benefit. Only
 * loopback is accepted unless the operator explicitly opts in.
 */
export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

/**
 * Whether the operator has explicitly allowed binding to a non-loopback host.
 *
 * Off unless `RAKSA_ALLOW_REMOTE=1`. This is a deliberate speed bump, not a
 * security control: an operator who truly wants remote access must say so in
 * the environment, which also makes the decision visible in process listings.
 */
export function allowsRemoteBind(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['RAKSA_ALLOW_REMOTE'] === '1';
}

/*
 * Live preflight opt-in.
 *
 * Offline verification performs no network I/O; the live preflight adds one
 * read-only path to the chain, OFF by default. Opting in is an explicit act
 * (`RAKSA_LIVE_PREFLIGHT=1`, or `livePreflight: true` when embedding): a local
 * tool must not reach a public endpoint on page load, and the offline contract
 * (zero RPC calls) stays true unless requested. Opting in never enables a
 * write; the transport's method allowlist contains reads only.
 */

/**
 * Whether the live preflight endpoint is enabled.
 *
 * Off unless `RAKSA_LIVE_PREFLIGHT=1`. The comparison is exact, so ambiguous
 * values such as `true`, `yes`, `TRUE` and `0` leave it off.
 */
export function allowsLivePreflight(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['RAKSA_LIVE_PREFLIGHT'] === '1';
}

/**
 * The live preflight is bound to exactly one endpoint: the Pharos Atlantic RPC
 * in `src/network.ts`. These are the transport bounds for one live evaluation,
 * kept here so the route and the `/api/config` advertisement cannot disagree.
 */
export const LIVE_PREFLIGHT_TIMEOUT_MS = 10_000;

/** Total live read attempts, including the first. Clamped by the transport. */
export const LIVE_PREFLIGHT_MAX_ATTEMPTS = 3;
