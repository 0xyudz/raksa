/**
 * RAKSA — R13.0 Web Application: HTTP server
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RESPONSIBILITY
 * ─────────────────────────────────────────────────────────────────────────────
 * Transport only. This module:
 *   - serves the static frontend from `public/`,
 *   - exposes a small JSON API,
 *   - enforces request-size limits,
 *   - guarantees that no envelope bytes and no stack traces reach the browser.
 *
 * It contains NO verification logic, NO policy logic, and NO formatting logic
 * that decides what a result means. It delegates validation to
 * `validation.ts` and evaluation to `sdk.ts`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LOGGING POLICY
 * ─────────────────────────────────────────────────────────────────────────────
 * Submitted envelopes are never logged. The access log records only the method,
 * path, status, duration and byte counts. The envelope is a signed transaction
 * and is treated as sensitive input; it is not written to stdout, to a file, or
 * to any third party. There is no analytics and no telemetry.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * R18.2 — THE LIVE PATH (opt-in, read-only)
 * ─────────────────────────────────────────────────────────────────────────────
 * R13.0 stated "no outbound network request anywhere in this application". That
 * is no longer unconditionally true, so it is corrected here rather than left
 * standing:
 *
 *   - `/api/preflight`          remains policy-only and performs ZERO network I/O.
 *   - `/api/preflight/live`     runs the authoritative engine against Pharos
 *                               Atlantic through a READ-ONLY transport.
 *
 * The live path exists only when the operator opts in (`RAKSA_LIVE_PREFLIGHT=1`
 * or `livePreflight: true`). When it is disabled the route is not merely hidden:
 * it answers 404 and no transport is ever constructed. The read-only transport
 * has no write method on its allowlist, so this server still cannot sign,
 * broadcast, or consume quota even when live mode is on. It is a preflight, not
 * a submission surface.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ERROR POLICY
 * ─────────────────────────────────────────────────────────────────────────────
 * Any exception is caught at the request boundary and converted to a generic
 * `INTERNAL_ERROR` response. The exception message is not sent to the client.
 * In development a one-line diagnostic is written to stderr WITHOUT the request
 * body; in production (`NODE_ENV=production`) even that is suppressed.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BIND_HOST,
  CHAIN_PROFILES,
  LIVE_PREFLIGHT_MAX_ATTEMPTS,
  LIVE_PREFLIGHT_TIMEOUT_MS,
  MAX_CONCURRENT_REQUESTS,
  MAX_REQUEST_BODY_BYTES,
  POLICY_PRESETS,
  WEB_HEADERS_TIMEOUT_MS,
  WEB_KEEP_ALIVE_TIMEOUT_MS,
  WEB_RATE_LIMIT_MAX_REQUESTS,
  WEB_RATE_LIMIT_WINDOW_MS,
  WEB_REQUEST_TIMEOUT_MS,
  WEB_SHUTDOWN_GRACE_MS,
  allowsLivePreflight,
  allowsRemoteBind,
  isLoopbackHost,
  resolvePort,
} from './config.js';
import {
  validateDraftRequest,
  validateLivePreflightRequest,
  validatePreflightRequest,
  validateTransactionHash,
} from './validation.js';
import { SDK_FACTS, evaluateEnvelope, evaluateEnvelopeLive } from './sdk.js';
import { GAS_POLICY_SUMMARY } from '../gas-policy.js';
import {
  assessNativeTransferDraft,
  parsePharsToWei,
  type DraftChainFacts,
} from '../application/native-transfer-draft.js';
import { parseRawReceipt } from '../application/receipt-parser.js';
import {
  summarizeReceipt,
  type SenderBalanceObservation,
} from '../application/receipt-summary.js';
import {
  CONFIGURED_NETWORK_VALUES,
  HISTORICAL_RPC_EVIDENCE,
  HISTORICAL_RPC_PROVENANCE,
  RPC_OBSERVATION_STATE,
} from './evidence.js';
import {
  PharosReadOnlyRpc,
  ReadOnlyRpcTransport,
  isReadOnlyRpcError,
  parseQuantity,
  pinBlock,
  type EthCallRpc,
} from '../application/read-only-rpc.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../version.js';
import type { SponsorRole } from '../application/sponsor-roles.js';

/* ════════════════════════════════════════════════════════════════════════
 * Static file serving
 * ════════════════════════════════════════════════════════════════════════ */

const PUBLIC_ROOT = resolve(fileURLToPath(new URL('../../public/', import.meta.url)));

const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
});

/**
 * Resolve a URL path to a file inside `public/`, or `null`.
 *
 * Path traversal is prevented by resolving the candidate and requiring it to
 * remain inside `PUBLIC_ROOT`. `normalize` alone is not sufficient on its own,
 * so the containment check is the actual guarantee.
 */
function resolveStaticPath(urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null; // malformed percent-encoding
  }

  if (decoded.includes('\0')) return null;

  const relative = decoded === '/' ? '/index.html' : decoded;
  const candidate = resolve(PUBLIC_ROOT, '.' + normalize(relative));

  /* Containment: the resolved path must be the root itself or below it. */
  if (candidate !== PUBLIC_ROOT && !candidate.startsWith(PUBLIC_ROOT + sep)) {
    return null;
  }
  return candidate;
}

async function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
  const filePath = resolveStaticPath(urlPath);
  if (filePath === null) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }
  if (!info.isFile()) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }

  let body: Buffer;
  try {
    body = await readFile(filePath);
  } catch {
    sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'The file could not be read.' });
    return;
  }

  const type = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

/* ════════════════════════════════════════════════════════════════════════
 * Response helpers
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Headers applied to every response.
 *
 * The CSP forbids any external origin, which structurally prevents this
 * application from leaking a submitted envelope to a third party: there is no
 * permitted destination for such a request.
 */
const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; " +
    "script-src 'self'; " +
    "style-src 'self'; " +
    "img-src 'self' data:; " +
    "font-src 'self'; " +
    "connect-src 'self'; " +
    "form-action 'none'; " +
    "base-uri 'none'; " +
    "frame-ancestors 'none'",
});

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

/* ════════════════════════════════════════════════════════════════════════
 * Body reading with a hard cap
 * ════════════════════════════════════════════════════════════════════════ */

type BodyRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: 'TOO_LARGE' | 'READ_ERROR'; readonly message: string };

/**
 * Read the request body, aborting as soon as the cap is exceeded.
 *
 * The cap is enforced on the running total, not after buffering, so a hostile
 * `Content-Length` or a chunked flood cannot force an unbounded allocation.
 *
 * On overflow this stops buffering and resolves with `TOO_LARGE` WITHOUT
 * destroying the socket. The caller sends a 413 and only then closes the
 * connection (see `readJsonRequestBody`); destroying here would race the
 * response and surface to the client as a transport error rather than a clean
 * 413.
 */
function readBody(req: IncomingMessage): Promise<BodyRead> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (result: BodyRead): void => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > MAX_REQUEST_BODY_BYTES) {
        /* Stop accumulating immediately; the remaining bytes are discarded. */
        chunks.length = 0;
        finish({
          ok: false,
          code: 'TOO_LARGE',
          message: `The request body exceeds the maximum accepted size of ${MAX_REQUEST_BODY_BYTES} bytes.`,
        });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      finish({ ok: true, text: Buffer.concat(chunks).toString('utf8') });
    });

    req.on('error', () => {
      finish({ ok: false, code: 'READ_ERROR', message: 'The request body could not be read.' });
    });

    req.on('aborted', () => {
      finish({ ok: false, code: 'READ_ERROR', message: 'The request was aborted.' });
    });
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * API handlers
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * `GET /api/config` — everything the UI needs to render its selectors.
 *
 * Reports server-owned configuration only. It reports NO observed network
 * state: no block height, no sponsor status, no balance. Those can only come
 * from an evaluation, and a configuration read performs none.
 *
 * R18.2 adds one field that is a STATEMENT ABOUT THE BUILD rather than about the
 * chain: `livePreflight.enabled` says whether this process will accept a live
 * request. It is a capability flag, not an observation — nothing is read to
 * produce it.
 */
function handleConfig(res: ServerResponse, live: LivePreflightContext): void {
  sendJson(res, 200, {
    /*
     * Build facts. These describe the package that is serving the request, not
     * the chain. The version is the frozen package version (`package.json`),
     * reported so the UI does not have to hard-code it.
     */
    build: {
      /*
       * R15.1: name and version are read from `package.json` through
       * `src/version.ts`, never restated here. A literal in this handler could
       * disagree with the manifest npm stamps on the tarball, and the dashboard
       * would then display a version the running package does not have.
       */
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
        /*
         * Expose the rule's actual configured value. Without this, a UI can
         * only repeat the description ("gas ceiling") and cannot show the
         * exact ceiling the server will enforce. Values are decimal strings
         * because JSON has no bigint.
         */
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
    /*
     * The effective gas policy, exactly as enforced. This is the single
     * source the UI renders, so the displayed policy and the server policy
     * cannot disagree. It states plainly that no per-transaction protocol
     * ceiling is specified by official Pharos documentation and that the
     * former internal 10,000,000 ceiling was removed rather than replaced.
     */
    gasPolicy: GAS_POLICY_SUMMARY,
    limits: {
      maxRequestBodyBytes: MAX_REQUEST_BODY_BYTES,
    },
    /*
     * Configured network values. These are compile-time constants, not
     * observations: rendering this payload performs no network I/O. The UI must
     * label them as configured values, never as live chain state.
     *
     * `sponsorQuotaDenomination` is a product fact, not a chain read: the
     * native gas token is PHRS, while the ChallengeSponsor's per-sender quota
     * is denominated in PROS. Keeping both names explicit prevents a UI from
     * silently relabelling one as the other.
     */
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
    /*
     * The UI must be able to tell whether the live path exists WITHOUT
     * attempting a live request (which, when disabled, would be a 404 that looks
     * like a bug). This is a build statement: no network read produced it.
     */
    livePreflight: {
      enabled: live.enabled,
      endpoint: live.enabled ? '/api/preflight/live' : null,
      /*
       * The chain the live path would talk to. Reported even when disabled,
       * because it is a compile-time constant from `src/network.ts` and saying
       * which chain a disabled feature WOULD use is not a claim to have used it.
       */
      chainId: PHAROS_ATLANTIC_CONFIG.chainId.toString(),
      rpcUrl: PHAROS_ATLANTIC_CONFIG.rpcUrl,
      /**
       * Named explicitly so the UI cannot imply that a live read is a
       * submission. The transport's allowlist has no write method.
       */
      readOnly: true,
      /**
       * Only the ChallengeSponsor read path is implemented. Advertising the
       * other roles would promise an answer the pipeline refuses to give.
       */
      supportedSponsorRoles: ['challenge'] as readonly string[],
      selectableSponsorRoles: ['faucet', 'challenge', 'targeted'] as readonly string[],
    },
  });
}

/**
 * `GET /api/health` — local application health.
 *
 * This is a statement about the Node process serving the request. It is NOT a
 * statement about the network, the sponsor, or the chain.
 */
function handleHealth(res: ServerResponse): void {
  sendJson(res, 200, {
    status: 'ok',
    service: 'raksa-web',
    uptimeSeconds: Math.floor(process.uptime()),
    /** Explicitly names what this health check does and does not cover. */
    scope: 'local-process-only',
    networkObserved: false,
    sdkLoaded: true,
  });
}

/**
 * `GET /api/evidence` — execution evidence surface.
 *
 * Distinguishes three independent things that must never be conflated:
 *   1. local preflight verdicts produced by this browser session,
 *   2. historical read-only RPC observations, timestamped and provenance-labelled,
 *   3. on-chain execution evidence — of which there is none.
 */
function handleEvidence(res: ServerResponse, live: LivePreflightContext): void {
  sendJson(res, 200, {
    /*
     * This payload is assembled from static captures and compile-time constants.
     * It is NOT a probe: serving it issues no RPC, and a live preflight result is
     * never written into it. The count below is therefore a fact about this
     * payload, not about the process.
     */
    rpcObservation: {
      state: RPC_OBSERVATION_STATE.state,
      explanation: RPC_OBSERVATION_STATE.explanation,
      liveChecksPerformedByThisBuild: 0,
    },
    historicalObservations: HISTORICAL_RPC_EVIDENCE.map((entry) => ({ ...entry })),
    historicalProvenance: { ...HISTORICAL_RPC_PROVENANCE },
    /*
     * On-chain execution evidence requires a broadcast, which no preflight path
     * can perform. The empty array is the honest state.
     */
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

/**
 * `POST /api/preflight` — the single evaluation endpoint.
 *
 * Flow: size-capped body read -> JSON parse -> boundary validation ->
 * orchestration -> JSON response. Each stage fails closed with a safe message.
 */
async function handlePreflight(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validatePreflightRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  /*
   * From here on, every input is server-owned or already validated. The SDK
   * call is contractually non-throwing, and `evaluateEnvelope` wraps the
   * evidence pass, so this cannot normally throw. The outer handler still
   * catches, as defence in depth.
   */
  const evaluation = await evaluateEnvelope({
    envelope: validated.value.envelope,
    chainProfile: validated.value.chainProfile,
    policyPreset: validated.value.policyPreset,
  });

  sendJson(res, 200, { ok: true, result: evaluation });
}

/**
 * R18.2 — `POST /api/preflight/live`: the same authoritative engine, with chain
 * state read through a READ-ONLY transport.
 *
 * The difference from `/api/preflight` is exactly one thing: this path is given
 * a transport. Everything else — validation, the pinned policy composition, the
 * verdict vocabulary — is shared, so the two endpoints cannot disagree about
 * what "approved" means.
 *
 * NOT A SUBMISSION SURFACE. The transport's method allowlist contains reads
 * only, and the SDK result carries `submitted: false`. No key is loaded, nothing
 * is signed, nothing is broadcast, and `willPay` is never called.
 *
 * DISABLED MEANS ABSENT. When the operator has not opted in, the route answers
 * 404 with the same body as any unknown API path, and no transport object is
 * constructed at all. A caller therefore cannot distinguish "feature off" from
 * "endpoint does not exist", which is the correct amount of information.
 */
async function handleLivePreflight(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  /*
   * Belt and braces: the router already refuses this path when disabled. The
   * check is repeated here so no future caller can reach the transport by
   * invoking the handler directly.
   */
  if (!live.enabled) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validateLivePreflightRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  /*
   * The transport is built ONLY now, after validation, so a malformed request
   * cannot cause a single packet to leave this process.
   */
  const rpc = live.createRpc();

  const evaluation = await evaluateEnvelopeLive({
    envelope: validated.value.envelope,
    chainProfile: validated.value.chainProfile,
    policyPreset: validated.value.policyPreset,
    sponsorRole: validated.value.sponsorRole,
    rpc,
  });

  sendJson(res, 200, { ok: true, result: evaluation });
}

/** Bounded, leak-free failure text for a read failure (kind only, never a stack). */
function readFailureText(error: unknown): string {
  if (isReadOnlyRpcError(error)) return error.kind.toLowerCase().replace(/_/g, ' ');
  return 'transport failure';
}

/**
 * Gather the chain facts a draft assessment may use. Every read is optional
 * in effect: a failure becomes an explicit `null` + reason, which the pure
 * assessment reports as UNAVAILABLE — never as a pass, never as an invented
 * value. Reads share one pinned block when pinning succeeds.
 */
async function gatherDraftFacts(
  rpc: EthCallRpc,
  input: { readonly from: string; readonly to: string; readonly amountPhars: string },
): Promise<DraftChainFacts> {
  let observedChainId: string | null = null;
  let balanceWei: bigint | null = null;
  let balanceFailure: string | null = null;
  let estimateGas: bigint | null = null;
  let estimateFailure: string | null = null;
  let blockTag: string | null = null;

  try {
    if (typeof rpc.getChainId === 'function') {
      const raw = await rpc.getChainId();
      observedChainId = parseQuantity(raw, 'eth_chainId').toString();
    }
  } catch (error) {
    observedChainId = null;
  }

  try {
    const pinned = await pinBlock(rpc);
    blockTag = pinned.tag;
  } catch {
    blockTag = null;
  }
  const tag = blockTag ?? 'latest';

  try {
    if (typeof rpc.getBalance !== 'function') throw new Error('balance read unsupported');
    const raw = await rpc.getBalance(input.from, tag);
    balanceWei = parseQuantity(raw, 'eth_getBalance');
  } catch (error) {
    balanceFailure = readFailureText(error);
  }

  const parsed = parsePharsToWei(input.amountPhars);
  if (!parsed.ok || parsed.wei === 0n) {
    estimateFailure = 'amount is not a positive parseable value, so no estimate was attempted';
  } else {
    try {
      if (typeof rpc.estimateGas !== 'function') throw new Error('estimate unsupported');
      const raw = await rpc.estimateGas(
        {
          from: input.from,
          to: input.to,
          data: '0x',
          value: `0x${parsed.wei.toString(16)}`,
        },
        tag,
      );
      estimateGas = parseQuantity(raw, 'eth_estimateGas');
    } catch (error) {
      estimateFailure = readFailureText(error);
    }
  }

  return {
    liveAvailable: true,
    observedChainId,
    balanceWei,
    balanceFailure,
    estimateGas,
    estimateFailure,
    blockTag,
  };
}

/**
 * `POST /api/preflight/draft` — Simple Mode draft assessment.
 *
 * This endpoint assesses an UNSIGNED native-transfer draft. Its result type
 * cannot express APPROVED (`approved: false` is a literal): only the unified
 * pipeline over a signed envelope may approve. Local checks always run;
 * chain reads run only when the operator enabled the read-only live path,
 * and every unavailable read is reported as UNAVAILABLE, never as a pass.
 * Nothing is signed, submitted or broadcast; no key is involved.
 */
async function handleDraftPreflight(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validateDraftRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  const input = validated.value;
  let facts: DraftChainFacts;
  if (live.enabled) {
    const rpc = live.createRpc();
    facts = await gatherDraftFacts(rpc, input);
  } else {
    facts = {
      liveAvailable: false,
      observedChainId: null,
      balanceWei: null,
      balanceFailure: null,
      estimateGas: null,
      estimateFailure: null,
      blockTag: null,
    };
  }

  const assessment = assessNativeTransferDraft(
    {
      from: input.from,
      to: input.to,
      amountPhars: input.amountPhars,
      chainId: input.chainId,
    },
    facts,
  );

  sendJson(res, 200, { ok: true, result: assessment });
}

/**
 * Read the sender's balance immediately BEFORE and AFTER the receipt's block.
 *
 * This is what actually settles who paid: the official kit's forensics rules
 * attribute the fee from the sender balance delta, not from the receipt's
 * `payer` field (which echoes the declared payer even when the sender paid —
 * recorded tx C proves it).
 *
 * Two `eth_getBalance` calls at `blockNumber - 1` and `blockNumber`. Both are
 * pure reads on the allowlist. Every failure is returned as a stated reason so
 * an unread balance is visibly UNVERIFIED, never silently a zero delta.
 */
async function readSenderBalanceAcrossBlock(
  rpc: EthCallRpc,
  sender: string,
  blockNumber: bigint,
): Promise<{
  readonly observation: SenderBalanceObservation | null;
  readonly failure: string | null;
}> {
  if (typeof rpc.getBalance !== 'function') {
    return { observation: null, failure: 'this transport has no eth_getBalance' };
  }
  if (blockNumber === 0n) {
    return { observation: null, failure: 'the receipt is in genesis; there is no prior block to read' };
  }

  const beforeTag = `0x${(blockNumber - 1n).toString(16)}`;
  const afterTag = `0x${blockNumber.toString(16)}`;
  try {
    const beforeRaw = await rpc.getBalance(sender, beforeTag);
    const afterRaw = await rpc.getBalance(sender, afterTag);
    const before = parseQuantity(beforeRaw, 'eth_getBalance');
    const after = parseQuantity(afterRaw, 'eth_getBalance');
    return {
      observation: {
        address: sender,
        blockNumberBefore: (blockNumber - 1n).toString(),
        blockNumberAfter: blockNumber.toString(),
        balanceBeforeWei: before.toString(),
        balanceAfterWei: after.toString(),
        deltaWei: (after - before).toString(),
      },
      failure: null,
    };
  } catch (error) {
    return { observation: null, failure: readFailureText(error) };
  }
}

/**
 * `GET /api/receipt?hash=0x…` — Receipt Inspector (read-only).
 *
 * Exists only when the operator enabled the read-only live path; when
 * disabled the router answers the generic 404, exactly like the live
 * preflight route. A missing receipt is a normal 200 (`found: false`):
 * the transaction may be pending or may never have been sent. Execution,
 * payment and quota are classified separately by `summarizeReceipt`.
 *
 * The sender balance across the receipt's block is read alongside the receipt
 * so fee attribution rests on the balance delta rather than on the receipt's
 * `payer` field. That read is optional: if it fails the fee bearer is reported
 * as UNVERIFIED with the reason, never as a zero delta.
 */
async function handleReceipt(
  res: ServerResponse,
  live: LivePreflightContext,
  hashParam: string | null,
): Promise<void> {
  if (!live.enabled) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  const validated = validateTransactionHash(hashParam);
  if (!validated.ok) {
    sendJson(res, 400, { ok: false, error: validated.code, message: validated.message });
    return;
  }
  const hash = validated.hash;

  const rpc = live.createRpc();
  if (typeof rpc.getTransactionReceipt !== 'function') {
    sendJson(res, 502, {
      ok: false,
      error: 'RPC_UNAVAILABLE',
      message: 'This server’s read-only transport cannot read transaction receipts.',
    });
    return;
  }

  let raw: Record<string, unknown> | null;
  try {
    raw = await rpc.getTransactionReceipt(hash);
  } catch {
    sendJson(res, 502, {
      ok: false,
      error: 'RPC_UNAVAILABLE',
      message:
        'The read-only RPC endpoint could not be reached or refused the receipt read. ' +
        'No receipt evidence is available for this hash from this server right now.',
    });
    return;
  }

  if (raw === null) {
    sendJson(res, 200, {
      ok: true,
      found: false,
      transactionHash: hash,
      message:
        'No receipt exists for this hash on the node that was queried. The transaction ' +
        'may still be pending, may have been dropped, or may never have been sent. ' +
        'This proves nothing about sponsorship.',
    });
    return;
  }

  const rawType = typeof raw['type'] === 'string' ? raw['type'] : null;
  const parsed = parseRawReceipt(raw);
  if (!parsed.ok) {
    sendJson(res, 200, {
      ok: true,
      found: true,
      transactionHash: hash,
      summary: null,
      parseError: { code: parsed.code, detail: parsed.detail },
      message:
        'A receipt exists for this hash, but it could not be parsed safely, so no ' +
        'execution, payment or quota conclusion is drawn from it.',
    });
    return;
  }

  /*
   * Read the sender balance across the receipt's block, AFTER the receipt has
   * been fetched. The block number comes from the receipt itself, so the two
   * balance reads are pinned to the exact block that included the transaction
   * rather than to `latest`.
   */
  const balance = await readSenderBalanceAcrossBlock(
    rpc,
    parsed.receipt.from,
    parsed.receipt.blockNumber,
  );

  sendJson(res, 200, {
    ok: true,
    found: true,
    transactionHash: hash,
    rawType,
    summary: summarizeReceipt(parsed.receipt, rawType, {
      senderBalance: balance.observation,
      senderBalanceFailure: balance.failure,
    }),
  });
}

/** The parsed body, or a sent error response. */
type JsonBodyOutcome =
  | { readonly ok: true; readonly parsed: unknown }
  | { readonly ok: false };

/**
 * Read a size-capped body and parse it as JSON, answering 413/400 on failure.
 *
 * Shared by both preflight endpoints so the size limit, the oversize handling
 * and the "not valid JSON" message are identical. Divergence here would be a
 * security bug in one endpoint and not the other, which is exactly the kind of
 * asymmetry that goes unnoticed.
 */
async function readJsonRequestBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<JsonBodyOutcome> {
  const body = await readBody(req);
  if (!body.ok) {
    const status = body.code === 'TOO_LARGE' ? 413 : 400;
    if (body.code === 'TOO_LARGE') {
      /*
       * The client may still be streaming. Answer, then close the connection so
       * the remaining bytes are discarded instead of being read into the void.
       */
      res.setHeader('Connection', 'close');
    }
    sendJson(res, status, {
      ok: false,
      error: body.code,
      message: body.message,
    });
    if (body.code === 'TOO_LARGE') {
      res.on('finish', () => req.destroy());
    }
    return { ok: false };
  }

  try {
    return { ok: true, parsed: JSON.parse(body.text) as unknown };
  } catch {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_JSON',
      message: 'The request body is not valid JSON.',
    });
    return { ok: false };
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * Router
 * ════════════════════════════════════════════════════════════════════════ */

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  const method = req.method ?? 'GET';

  /* `req.url` is origin-form for a direct request; parse defensively. */
  let pathname: string;
  let requestUrl: URL | null = null;
  try {
    requestUrl = new URL(req.url ?? '/', 'http://localhost');
    pathname = requestUrl.pathname;
  } catch {
    sendJson(res, 400, { error: 'BAD_REQUEST', message: 'The request URL could not be parsed.' });
    return;
  }

  if (pathname === '/api/health') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleHealth(res);
  }

  if (pathname === '/api/config') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleConfig(res, live);
  }

  if (pathname === '/api/evidence') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleEvidence(res, live);
  }

  if (pathname === '/api/preflight') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handlePreflight(req, res);
  }

  /*
   * The live route exists ONLY when opted in. When it does not exist, the
   * request falls through to the generic 404 below — including for non-POST
   * methods, so a probe cannot learn the route is special by receiving a 405
   * instead of a 404.
   */
  if (live.enabled && pathname === '/api/preflight/live') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handleLivePreflight(req, res, live);
  }

  /*
   * Simple Mode draft assessment. Always present: local checks need no
   * network, and live reads are added only when the operator opted in
   * (reported as UNAVAILABLE otherwise, never silently skipped).
   */
  if (pathname === '/api/preflight/draft') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handleDraftPreflight(req, res, live);
  }

  /*
   * Receipt Inspector. Like the live preflight route, it exists only when
   * the operator opted in to read-only chain reads; disabled means the
   * generic 404 below, indistinguishable from an unknown path.
   */
  if (live.enabled && pathname === '/api/receipt') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleReceipt(res, live, requestUrl ? requestUrl.searchParams.get('hash') : null);
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  /* Anything else is a static asset request. */
  if (method !== 'GET' && method !== 'HEAD') {
    return methodNotAllowed(res, 'GET');
  }
  return serveStatic(res, pathname);
}

function methodNotAllowed(res: ServerResponse, allowed: string): void {
  res.writeHead(405, { 'Allow': allowed, ...SECURITY_HEADERS });
  const body = Buffer.from(
    JSON.stringify({ error: 'METHOD_NOT_ALLOWED', message: `Use ${allowed}.` }),
    'utf8',
  );
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', body.byteLength);
  res.end(body);
}

/* ════════════════════════════════════════════════════════════════════════
 * Server construction
 * ════════════════════════════════════════════════════════════════════════ */

/* ════════════════════════════════════════════════════════════════════════
 * Operational controls (C18)
 * ════════════════════════════════════════════════════════════════════════ */

interface AccessLogFields {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly durationMs: number;
  readonly client: string;
}

/**
 * Emit one structured access-log line.
 *
 * JSON so a log collector can parse it without a brittle regex, and one line
 * so it interleaves safely with concurrent requests. The record deliberately
 * excludes the body, the query string, and the envelope: an envelope is a
 * signed transaction and is never written anywhere.
 */
function logAccess(fields: AccessLogFields): void {
  process.stdout.write(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      event: 'http_request',
      method: fields.method,
      path: fields.path,
      status: fields.status,
      durationMs: Math.round(fields.durationMs * 10) / 10,
      client: fields.client,
    }) + '\n',
  );
}

/** Stable client key for throttling; strips the IPv4-mapped IPv6 prefix. */
function clientKey(req: IncomingMessage): string {
  const address = req.socket.remoteAddress ?? 'unknown';
  return address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
}

interface RateBucket {
  windowStart: number;
  count: number;
}

interface RateDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

/**
 * Fixed-window token counter per client.
 *
 * A fixed window can let a client burst at a boundary, which is acceptable
 * here: the goal is to stop a runaway loop, not to enforce a billing-grade
 * quota. State is bounded by clearing the map when it grows unreasonably, so a
 * spoofed-source flood cannot turn the limiter itself into a memory leak.
 */
function takeToken(
  buckets: Map<string, RateBucket>,
  key: string,
  now: number,
  maxRequests: number,
  windowMs: number,
): RateDecision {
  const bucket = buckets.get(key);

  if (bucket === undefined || now - bucket.windowStart >= windowMs) {
    if (buckets.size > 10_000) buckets.clear();
    buckets.set(key, { windowStart: now, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (bucket.count >= maxRequests) {
    const remainingMs = bucket.windowStart + windowMs - now;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
  }

  bucket.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

/* ════════════════════════════════════════════════════════════════════════
 * Server construction
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Everything the live path needs, resolved once at server construction.
 *
 * `createRpc` is a factory, not a value, for two reasons:
 *   1. A transport built at construction time would hold sockets for a feature
 *      that may never be used.
 *   2. Tests inject their own factory, so the live route can be exercised
 *      end-to-end over real HTTP without a single packet leaving the machine.
 */
export interface LivePreflightContext {
  readonly enabled: boolean;
  /** Builds a read-only transport. Never called when `enabled` is false. */
  readonly createRpc: () => EthCallRpc;
}

/** The default factory: the real Pharos Atlantic read-only RPC. */
function createAtlanticReadOnlyRpc(): EthCallRpc {
  return new PharosReadOnlyRpc(
    new ReadOnlyRpcTransport({
      rpcUrl: PHAROS_ATLANTIC_CONFIG.rpcUrl,
      timeoutMs: LIVE_PREFLIGHT_TIMEOUT_MS,
      maxAttempts: LIVE_PREFLIGHT_MAX_ATTEMPTS,
    }),
  );
}

/**
 * Optional overrides for the operational limits.
 *
 * Defaults come from `config.ts`. They are injectable so a regression test can
 * exercise the refusal paths (429/503) without issuing hundreds of real
 * requests, and so an embedding host can pick limits suited to its deployment.
 * Lowering them can only refuse MORE requests; it can never cause a different
 * verdict to be produced.
 */
export interface RaksaServerOptions {
  readonly maxConcurrentRequests?: number;
  readonly rateLimitMaxRequests?: number;
  readonly rateLimitWindowMs?: number;

  /* ── R18.2: the live path ──────────────────────────────────────────────── */

  /**
   * Enable `POST /api/preflight/live`. Defaults to `allowsLivePreflight()`,
   * i.e. `RAKSA_LIVE_PREFLIGHT=1`.
   *
   * An explicit `false` always wins over the environment, so a host that embeds
   * this server can guarantee the offline-only contract regardless of ambient
   * configuration.
   */
  readonly livePreflight?: boolean;

  /**
   * Build the read-only transport for one live evaluation.
   *
   * Injectable for tests. It must return an {@link EthCallRpc}; that interface
   * has no method that can write, so a substitute cannot turn this into a
   * submission surface.
   */
  readonly liveRpcFactory?: () => EthCallRpc;
}

export function createRaksaServer(options: RaksaServerOptions = {}): Server {
  const maxConcurrent = options.maxConcurrentRequests ?? MAX_CONCURRENT_REQUESTS;
  const rateMax = options.rateLimitMaxRequests ?? WEB_RATE_LIMIT_MAX_REQUESTS;
  const rateWindowMs = options.rateLimitWindowMs ?? WEB_RATE_LIMIT_WINDOW_MS;

  /*
   * Live mode is opt-in, and an explicit option beats the environment. The
   * factory is only consulted when the feature is enabled, so a disabled server
   * holds no transport and no endpoint URL.
   */
  const liveEnabled = options.livePreflight ?? allowsLivePreflight();
  const live: LivePreflightContext = Object.freeze({
    enabled: liveEnabled,
    createRpc: options.liveRpcFactory ?? createAtlanticReadOnlyRpc,
  });

  /*
   * Per-instance state. A new server starts empty, so an embedding host or a
   * test cannot inherit throttling state from a previous instance.
   */
  const buckets = new Map<string, RateBucket>();
  let inFlight = 0;

  const server = createServer((req, res) => {
    const startedAt = process.hrtime.bigint();
    const method = req.method ?? 'GET';
    /*
     * Access log: method, path, status, duration, client. Never the body, never
     * a query string, never an envelope.
     */
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const client = clientKey(req);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logAccess({ method, path, status: res.statusCode, durationMs, client });
    });

    /*
     * Concurrency bound first. Each in-flight request may hold a body buffer,
     * so this is the check that protects memory. Excess work is refused, never
     * queued: a queue only hides the same pressure behind latency.
     */
    if (inFlight >= maxConcurrent) {
      res.setHeader('Retry-After', '1');
      res.setHeader('Connection', 'close');
      sendJson(res, 503, {
        ok: false,
        error: 'SERVER_BUSY',
        message: 'The server is handling its maximum number of concurrent requests. Retry shortly.',
      });
      res.on('finish', () => req.destroy());
      return;
    }

    /* Then the per-client rate limit. */
    const rate = takeToken(buckets, client, Date.now(), rateMax, rateWindowMs);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      res.setHeader('Connection', 'close');
      sendJson(res, 429, {
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Too many requests from this client. Retry after the indicated delay.',
      });
      res.on('finish', () => req.destroy());
      return;
    }

    inFlight += 1;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      inFlight -= 1;
    };
    /* `close` fires for both completed and aborted requests, exactly once. */
    res.on('close', release);

    route(req, res, live).catch((error: unknown) => {
      /*
       * Generic surface. The message is never sent to the client. A one-line
       * diagnostic goes to stderr in non-production runs, without any request
       * body content.
       */
      if (process.env['NODE_ENV'] !== 'production') {
        const name = error instanceof Error ? error.name : 'UnknownError';
        process.stderr.write(`[raksa] unhandled request error: ${name}\n`);
      }
      if (!res.headersSent) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL_ERROR',
          message: 'RAKSA could not complete the request. No internal detail is exposed.',
        });
      } else {
        res.end();
      }
    });
  });

  /*
   * Transport-level timeouts. Node's default request budget is 300 s, which
   * lets a slow-drip client hold a socket for five minutes; a local tool has no
   * reason to accept that.
   */
  server.requestTimeout = WEB_REQUEST_TIMEOUT_MS;
  server.headersTimeout = WEB_HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = WEB_KEEP_ALIVE_TIMEOUT_MS;

  return server;
}

/** Start the server and resolve with the bound port. */
export function startRaksaServer(
  port: number = resolvePort(),
  host: string = BIND_HOST,
): Promise<{ server: Server; port: number; host: string }> {
  /*
   * Loopback-only by default. Binding a request parser to a routable interface
   * exposes the decision surface to the network for no benefit, so a
   * non-loopback host is refused unless the operator opts in explicitly.
   */
  if (!isLoopbackHost(host) && !allowsRemoteBind()) {
    return Promise.reject(
      new Error(
        `Refusing to bind to non-loopback host "${host}". ` +
          'This build is a local preflight tool; set RAKSA_ALLOW_REMOTE=1 only if you ' +
          'understand the exposure.',
      ),
    );
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const server = createRaksaServer();
    server.once('error', rejectPromise);
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort =
        typeof address === 'object' && address !== null ? address.port : port;
      resolvePromise({ server, port: boundPort, host });
    });
  });
}

/**
 * Stop accepting connections and let in-flight requests finish.
 *
 * Idle keep-alive sockets are closed immediately (they would otherwise delay
 * `close` until the keep-alive timeout), and any request still running when the
 * grace period expires is dropped. A shutdown that can hang forever is worse
 * than one that loses a single response.
 */
export async function stopRaksaServer(
  server: Server,
  graceMs: number = WEB_SHUTDOWN_GRACE_MS,
): Promise<void> {
  if (!server.listening) return;

  await new Promise<void>((resolveStop) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const done = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolveStop();
    };

    timer = setTimeout(() => {
      server.closeAllConnections();
      done();
    }, graceMs);
    /* Do not keep the process alive solely for the grace timer. */
    timer.unref();

    server.close(() => done());
    server.closeIdleConnections();
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * Direct execution: `node dist/web/server.js`
 * ════════════════════════════════════════════════════════════════════════ */

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  startRaksaServer()
    .then(({ server, port, host }) => {
      process.stdout.write(
        `\n  RAKSA — local preflight console\n` +
          `  ─────────────────────────────────────────────\n` +
          `  Listening on http://${host}:${port}\n` +
          `  Bound to ${isLoopbackHost(host) ? 'loopback' : 'a ROUTABLE interface (RAKSA_ALLOW_REMOTE=1)'}.\n` +
          `  Read-only wallet only; no signing, no broadcast: every chain read is read-only.\n` +
          `  Live preflight is ${allowsLivePreflight() ? 'ENABLED' : 'disabled (set RAKSA_LIVE_PREFLIGHT=1)'}.\n\n`,
      );

      /*
       * Graceful shutdown: stop accepting work, let in-flight requests finish
       * within the grace period, then release the process. A signal must not
       * leave the port bound while the operator waits for a restart.
       */
      /*
       * Bind each signal to its own literal name. The handler must not depend
       * on Node passing the signal name as an argument: a synthetic emit (or a
       * future runtime change) would otherwise log "undefined received".
       */
      const shutdown = (signal: NodeJS.Signals): void => {
        process.stdout.write(
          `[raksa] ${signal} received; shutting down within ${WEB_SHUTDOWN_GRACE_MS} ms\n`,
        );
        stopRaksaServer(server).then(
          () => {
            process.exitCode = 0;
          },
          () => {
            process.exitCode = 1;
          },
        );
      };

      process.once('SIGINT', () => shutdown('SIGINT'));
      process.once('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[raksa] failed to start: ${message}\n`);
      process.exitCode = 1;
    });
}
