/**
 * RAKSA — R13.0 Web Application: server-owned configuration
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * The preflight API accepts exactly two caller-supplied values: the raw envelope
 * and the *identifier* of a policy preset. It does NOT accept a policy object, a
 * chain id, a sender, a verdict, or a transaction hash.
 *
 * Everything in this file is server-owned. A caller can select a preset by id,
 * and that is all: it cannot invent a rule, widen a ceiling, add itself to an
 * allowlist, or choose an arbitrary chain. This is the structural reason the web
 * layer cannot be used to forge an approval — the verdict-producing inputs are
 * fixed here at build time.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CHAIN PROFILES — why there is more than one
 * ─────────────────────────────────────────────────────────────────────────────
 * RAKSA targets Pharos Atlantic (chain id 688689). The `atlantic` profile is the
 * production baseline and is the default.
 *
 * The published specification fixture is a chain-1337 envelope. Binding it to
 * 688689 correctly produces `CHAIN_MISMATCH`, which is the honest answer but
 * means the approved / denied / indeterminate policy paths can never be
 * exercised through the UI. The `local-test` profile therefore exists so the
 * full pipeline can be demonstrated against the specification's own test vector.
 *
 * This is a *target network selection*, not a bypass. The chain-binding check
 * still runs on every request and still compares the decoded envelope chain
 * against the selected profile. Selecting `local-test` does not make a 1337
 * envelope valid for Atlantic; it evaluates it against the chain it actually
 * declares, and every result is labelled with the profile it was evaluated
 * under. `isProductionBaseline` is surfaced to the UI so an approval under
 * `local-test` can never be mistaken for Atlantic sponsorship eligibility.
 */

import type { PolicySet } from '../types.js';
import {
  NATIVE_TRANSFER_INTRINSIC_GAS,
  STANDARD_VALUE_CEILING_WEI,
} from '../gas-policy.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

/* ════════════════════════════════════════════════════════════════════════
 * Chain profiles
 * ════════════════════════════════════════════════════════════════════════ */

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
    /*
     * R15.1: derived from the single network declaration in `src/network.ts`.
     * A second literal here could drift from the SDK's own chain binding.
     */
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

/* ════════════════════════════════════════════════════════════════════════
 * Policy presets
 * ════════════════════════════════════════════════════════════════════════
 *
 * Each preset is a complete `PolicySet`. They are frozen and shared, never
 * mutated, and never assembled from caller input.
 *
 * The four presets deliberately span the three policy outcomes the task
 * requires the UI to distinguish, so that each outcome is reachable through a
 * real engine evaluation rather than a hard-coded demo value:
 *
 *   standard       -> every rule PASSES            -> POLICY_APPROVED
 *   transfer-gas   -> gas ceiling violated         -> POLICY_DENIED
 *   target-scoped  -> target undecidable (to=null) -> POLICY_INDETERMINATE
 *   sender-scoped  -> sender not enrolled          -> POLICY_DENIED
 *
 * The `sender-scoped` preset is the strongest evidence that the pinned
 * composition really does supply the recovered sender to the policy engine: its
 * rejection message names the address recovered from the envelope, which the
 * caller never supplied and cannot influence.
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
 * `standard` — value-ceiling policy with NO invented gas ceiling.
 *
 * This preset previously carried a 10,000,000 gas ceiling mirrored from
 * `POLICY_TEMPLATES.permissive`. Tracing that value (see `src/gas-policy.ts`)
 * shows it was an internal placeholder, not a Pharos protocol limit and not
 * a sponsor constraint, and describing it as "protocol-shaped" was incorrect.
 * Official Pharos documentation specifies no per-transaction protocol gas
 * ceiling (NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION), so no
 * replacement number has been invented.
 *
 * Gas is instead governed where evidence actually exists:
 *  - offline, gas sufficiency is not decidable from the envelope alone and
 *    is not asserted here;
 *  - live, the unified pipeline reads the sponsor's immutable
 *    `maxGasLimitPerTx` at a pinned block and applies the documented
 *    estimate-plus-20% sufficiency check.
 *
 * The 100 PHRS value ceiling is preserved unchanged and remains fully
 * independent of gas policy. It is decidable for any structurally valid
 * 0x53 envelope, so this preset still reaches the approval path.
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
 * `transfer-gas` — a deliberately tight gas ceiling at the native-transfer
 * intrinsic cost.
 *
 * 21,000 is the plain-transfer intrinsic cost under the EVM gas table that
 * official Pharos documentation states Pharos pricing is fully aligned with
 * (see `src/gas-policy.ts`). Any envelope requesting more is refused by a
 * decidable rule, which produces a real `POLICY_DENIED` (not an
 * indeterminate). This preset is a RAKSA demonstration policy built on that
 * documented figure; it is not a Pharos protocol ceiling and not a sponsor
 * rule.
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
 * `TARGET_ALLOWLIST` is genuinely undecidable for a contract-creation envelope
 * (no `to` address exists), and the engine reports INDETERMINATE rather than
 * inventing a PASS or a FAIL. That makes this the preset that demonstrates the
 * "absence of an answer is not an approval" property.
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
 * `sender-scoped` — an allowlist with one enrolled address that is deliberately
 * NOT the fixture sender.
 *
 * The point is the rejection message: it names the address recovered from the
 * envelope. If the composition were not supplying `verifiedSender`, the rule
 * would be INDETERMINATE instead of FAIL. A FAIL here is therefore positive
 * evidence that sender provenance reached the policy engine.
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

/* ════════════════════════════════════════════════════════════════════════
 * Request limits
 * ════════════════════════════════════════════════════════════════════════
 *
 * The API boundary enforces these before any SDK work happens. They are
 * independent of the SDK's own `MAX_ENVELOPE_BYTES` so that a hostile body is
 * rejected without ever being buffered in full.
 */

/** Maximum accepted HTTP request body, in bytes. */
export const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;

/** Maximum accepted envelope string length, in characters (2 MiB of hex + `0x`). */
export const MAX_ENVELOPE_HEX_CHARS = 2 * 1024 * 1024 + 2;

/* ──────────────────────────────────────────────────────────────────────────
 * Operational limits (C18)
 * ──────────────────────────────────────────────────────────────────────────
 *
 * These bound *availability*, not trust. They exist so one client cannot
 * starve the process of sockets, memory, or event-loop time, and so a hung
 * upload cannot hold a connection forever. They never change a verdict: a
 * throttled request is refused (429/503), it is never evaluated with a
 * degraded rule set.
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

/* ──────────────────────────────────────────────────────────────────────────
 * R18.2 — the live preflight opt-in
 * ──────────────────────────────────────────────────────────────────────────
 *
 * R13.0's web application performed no network I/O at all. R18.2 adds ONE
 * read-only path to the real chain, and it is OFF by default for a reason that
 * is not merely conservative:
 *
 *   - The offline contract is pinned by regression tests that assert this build
 *     performs zero RPC calls. Silently enabling a network path would make those
 *     assertions false while they still passed, which is worse than a failing
 *     test.
 *   - A local tool that reaches a public endpoint on page load is a surprise.
 *     Reaching it only when the operator says so is the honest default.
 *
 * Opting in is a single explicit act (`RAKSA_LIVE_PREFLIGHT=1`, or
 * `livePreflight: true` when embedding the server). Opting in does NOT enable
 * any write: the transport's method allowlist contains reads only.
 */

/**
 * Whether the live preflight endpoint is enabled.
 *
 * Off unless `RAKSA_LIVE_PREFLIGHT=1`. The comparison is exact, so `true`,
 * `yes`, `TRUE` and `0` all leave it off — an ambiguous value must not be read
 * as consent.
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
