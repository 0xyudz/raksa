/**
 * RAKSA — R13.0 Web Application: execution evidence
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURPOSE
 * ─────────────────────────────────────────────────────────────────────────────
 * This module is the ONLY source of "network" information in the `/api/evidence`
 * payload, and it deliberately contains no network code.
 *
 * Every value here is a frozen transcription of an observation that was
 * captured during an earlier, separately-authorized read-only phase
 * (R12.4.2). It is presented as HISTORICAL EVIDENCE with its original
 * timestamp, block pin, endpoint and source file. It is never refreshed,
 * never re-fetched, and never presented as current status.
 *
 * R18.2: the application now has ONE opt-in live read path
 * (`POST /api/preflight/live`). Its results are returned to the caller and are
 * never written into this module or into the `/api/evidence` payload, so the
 * historical/configured distinction below remains exactly as it was.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS AT ALL
 * ─────────────────────────────────────────────────────────────────────────────
 * The Dashboard requirement is explicit: configured values must be
 * distinguishable from values actually observed through an RPC request, and the
 * application must not claim a sponsor is ready unless evidence exists.
 *
 * The honest implementation is therefore:
 *   - configured values      -> read from the SDK's own constants,
 *   - observed values        -> the historical capture below, with provenance,
 *   - live status            -> "not observed by this build", stated plainly.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PROVENANCE
 * ─────────────────────────────────────────────────────────────────────────────
 * Source: reports/R12.4.2/evidence/rpc_capture_raw.json
 *         reports/R12.4.2/evidence/eth_call_result.hex
 *         reports/R12.4.2/evidence/eth_getCode_result.hex
 *
 * Capture window: 2026-12-10T19:31:23.597Z .. 2026-12-10T19:31:24.694Z
 * Endpoint:       https://atlantic.dplabs-internal.com
 * Pinned block:   0x20c0ede (34344670)
 * Requests:       2 (eth_getCode, eth_call) — both HTTP 200, no JSON-RPC error
 *
 * The `eth_call` used selector 0xba6e0dc6, which is `checkPayment`, a `view`
 * function. It was a read-only quota preview with `sender = address(0)` and it
 * returned `remainingWei = 0`. It did NOT call `willPay`, did NOT sign, and did
 * NOT consume quota.
 */

/* ════════════════════════════════════════════════════════════════════════
 * Observation state of THIS PAYLOAD
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The state of the `/api/evidence` payload.
 *
 * R18.2 correction: the previous explanation said "this build performs no RPC
 * calls". That is no longer unconditionally true — the opt-in live preflight
 * (`POST /api/preflight/live`) reads chain state at request time. Rather than
 * leave a claim standing that the code has outgrown, the wording is narrowed to
 * what this endpoint actually guarantees:
 *
 *   - THIS payload contains no live observation. It is assembled from the static
 *     capture below and from compile-time constants.
 *   - A live preflight result belongs to the caller who requested it. It is not
 *     stored, not merged into this payload, and not presented as evidence.
 *
 * `state` is unchanged and remains a constant, not a probe: nothing here is
 * derived from a request, so the value cannot vary with network conditions.
 */
export const RPC_OBSERVATION_STATE = Object.freeze({
  state: 'NOT_OBSERVED_BY_THIS_BUILD' as const,
  explanation:
    'This payload contains no live network observation: no block height, sponsor status or ' +
    'balance shown here was read while serving this request. Every network-derived value in ' +
    'it is a historical observation, labelled with its original capture time and source file. ' +
    'A live preflight, when enabled, returns its result to the caller who asked for it and ' +
    'does not write into this payload.',
});

/* ════════════════════════════════════════════════════════════════════════
 * Provenance block
 * ════════════════════════════════════════════════════════════════════════ */

export const HISTORICAL_RPC_PROVENANCE = Object.freeze({
  capturedAt: '2026-12-10T19:31:23.597Z',
  capturedAtLocal: '2026-12-10 19:31:23 UTC',
  captureWindowEnd: '2026-12-10T19:31:24.694Z',
  endpoint: 'https://atlantic.dplabs-internal.com',
  pinnedBlockHex: '0x20c0ede',
  pinnedBlockNumber: '34344670',
  requestCount: 2,
  phase: 'R12.4.2 — read-only sponsor contract verification',
  sourceFiles: Object.freeze([
    'reports/R12.4.2/evidence/rpc_capture_raw.json',
    'reports/R12.4.2/evidence/eth_call_result.hex',
    'reports/R12.4.2/evidence/eth_getCode_result.hex',
  ]),
  authorization:
    'Captured during a separately authorized read-only RPC phase. Not re-executed, not ' +
    'refreshed, and not presented as current status by this build.',
});

/* ════════════════════════════════════════════════════════════════════════
 * Individual historical observations
 * ════════════════════════════════════════════════════════════════════════ */

export interface HistoricalObservation {
  readonly id: string;
  readonly method: string;
  readonly description: string;
  readonly requestSummary: string;
  readonly httpStatus: number;
  readonly durationMs: number;
  readonly jsonRpcError: string | null;
  /** A short, human-meaningful digest of the result. Never a fabricated value. */
  readonly resultSummary: string;
  /** The verbatim result for small payloads; `null` when too large to inline. */
  readonly resultVerbatim: string | null;
  /** Where the verbatim result is preserved when not inlined. */
  readonly resultSourceFile: string | null;
  readonly capturedAt: string;
  readonly pinnedBlockHex: string;
  /** What this observation does NOT establish. */
  readonly limitation: string;
}

export const HISTORICAL_RPC_EVIDENCE: readonly HistoricalObservation[] = Object.freeze([
  Object.freeze({
    id: 'getcode-challenge-sponsor',
    method: 'eth_getCode',
    description: 'Deployed bytecode of the ChallengeSponsor contract.',
    requestSummary:
      'eth_getCode("0xfa219F1493D5ee63cEbC266327E40F0A299D431B", "0x20c0ede")',
    httpStatus: 200,
    durationMs: 814,
    jsonRpcError: null,
    resultSummary:
      '6,483 bytes of deployed bytecode returned. The dispatch table contains the ' +
      'checkPayment selector 0xba6e0dc6. Code presence proves a contract is deployed at ' +
      'that address; it does not prove the sponsor is funded or willing to pay.',
    resultVerbatim: null,
    resultSourceFile: 'reports/R12.4.2/evidence/eth_getCode_result.hex',
    capturedAt: '2026-12-10T19:31:23.597Z',
    pinnedBlockHex: '0x20c0ede',
    limitation:
      'Deployed code is necessary but not sufficient for sponsorship readiness. No funding, ' +
      'quota, or authorization conclusion follows from this observation.',
  }),
  Object.freeze({
    id: 'checkpayment-readonly-preview',
    method: 'eth_call',
    description:
      'Read-only checkPayment preview, called with sender = address(0).',
    requestSummary:
      'eth_call({to: ChallengeSponsor, data: "0xba6e0dc6…"}, "0x20c0ede") — 580 bytes of ' +
      'calldata, selector 0xba6e0dc6 (checkPayment, a view function)',
    httpStatus: 200,
    durationMs: 281,
    jsonRpcError: null,
    resultSummary:
      'Three 32-byte words decoded as (decision = 9 = InsufficientBudget, reserveWei = ' +
      '0x05543df729c000 = 1,500,000,000,000,000 wei = 0.0015 PHRS, remainingWei = 0). ' +
      'remainingWei = 0 is the expected answer for address(0), which has no budget, and ' +
      'Approved is unreachable because remainingWei < reserveWei.',
    resultVerbatim:
      '0x0000000000000000000000000000000000000000000000000000000000000009' +
      '0000000000000000000000000000000000000000000000000005543df729c000' +
      '0000000000000000000000000000000000000000000000000000000000000000',
    resultSourceFile: 'reports/R12.4.2/evidence/eth_call_result.hex',
    capturedAt: '2026-12-10T19:31:23.597Z',
    pinnedBlockHex: '0x20c0ede',
    limitation:
      'This used address(0), not a real sender, so remainingWei = 0 says nothing about any ' +
      'actual account\'s budget. checkPayment is a view function: it consumed no quota and ' +
      'committed nothing. willPay was never called.',
  }),
]);

/* ════════════════════════════════════════════════════════════════════════
 * Configured (not observed) network values
 * ════════════════════════════════════════════════════════════════════════
 *
 * These come from the SDK's own `PHAROS_ATLANTIC_CONFIG` constant. They are
 * CONFIGURATION — what the build was compiled to target — not observations.
 * The UI must label them as such.
 */

export interface ConfiguredNetworkValue {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}

export const CONFIGURED_NETWORK_VALUES: readonly ConfiguredNetworkValue[] = Object.freeze([
  Object.freeze({
    label: 'Chain ID',
    value: '688689',
    note: 'Configured target. Not re-verified against the live chain by this build.',
  }),
  Object.freeze({
    label: 'Chain name',
    value: 'Pharos Atlantic Testnet',
    note: 'Configured label from the SDK network module.',
  }),
  Object.freeze({
    label: 'Native token',
    value: 'PHRS',
    note: 'Configured token symbol.',
  }),
  Object.freeze({
    label: 'RPC endpoint',
    value: 'https://atlantic.dplabs-internal.com',
    note:
      'Configured endpoint. Contacted only by the opt-in live preflight (read-only methods), ' +
      'never while rendering this page.',
  }),
  Object.freeze({
    label: 'Explorer',
    value: 'https://atlantic.pharosscan.xyz',
    note: 'Configured explorer URL. Never contacted by this build.',
  }),
  Object.freeze({
    label: 'Faucet sponsor',
    value: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356',
    note: 'Configured address. Role: Step 1 warmup only. Not observed in this build.',
  }),
  Object.freeze({
    label: 'Challenge sponsor',
    value: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
    note:
      'Configured address. Role: Step 2 quota exercises. Deployed code was observed ' +
      'historically (see evidence), but funding and readiness were not.',
  }),
  Object.freeze({
    label: 'Targeted sponsor',
    value: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66',
    note: 'Configured address. Role: Step 3 participant apps. Not observed in this build.',
  }),
  Object.freeze({
    label: 'Reference app',
    value: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
    note: 'Configured allowed target for the ChallengeSponsor. Not observed in this build.',
  }),
]);
