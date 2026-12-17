/**
 * RAKSA — R18.0 (G-A1): the RPC submission transport
 *
 * ════════════════════════════════════════════════════════════════════════════
 * THE GAP THIS CLOSES
 * ════════════════════════════════════════════════════════════════════════════
 * `submission.ts` defines a `SubmissionTransport` seam and states plainly:
 *
 *     "W2 ships NO implementation of this interface. Callers inject one."
 *
 * That is correct as a security posture, but it means RAKSA could not, in
 * production code, reach the network to submit anything. Every submission test
 * injected a recorder; no adapter existed. The product could preflight and could
 * sign, but the last hop — `eth_sendRawTransaction` — had no implementation.
 *
 * This module is that implementation, and it is deliberately the ONLY place in
 * the codebase that can express a write.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHY THIS DOES NOT WEAKEN THE READ-ONLY GUARANTEE
 * ════════════════════════════════════════════════════════════════════════════
 * `READ_ONLY_METHODS` in `read-only-rpc.ts` remains unchanged: it still contains
 * no write method, so `PharosReadOnlyRpc` still cannot broadcast. This transport
 * is a SEPARATE, single-purpose object that:
 *
 *   - is constructed explicitly by a caller who intends to submit,
 *   - is never imported by the preflight pipeline, the dashboard, or the
 *     read-only CLI,
 *   - exposes exactly ONE method, `submit()`, whose body issues exactly ONE
 *     JSON-RPC method, `eth_sendRawTransaction`,
 *   - is not reachable through `raksa/preflight` (the read-only surface).
 *
 * A preflight cannot become a submission by accident, because the object that
 * can write is not in scope anywhere a preflight runs.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT IT REFUSES TO DO
 * ════════════════════════════════════════════════════════════════════════════
 *   - No signing. It receives an already-signed payload and never sees a key.
 *   - No retry on an ambiguous outcome. A transport error after the request may
 *     have been accepted is reported as `accepted: false` with a diagnostic; it
 *     is NOT retried, because a retry could double-submit. The caller decides.
 *   - No fallback endpoint. One URL, exactly as configured.
 */

import type {
  SubmissionTransport,
  TransportOutcome,
  TransportSubmission,
} from '../submission.js';

/* ════════════════════════════════════════════════════════════════════════════
 * Options
 * ════════════════════════════════════════════════════════════════════════════ */

export interface RpcSubmissionTransportOptions {
  /** JSON-RPC endpoint. Must be `http:` or `https:`. */
  readonly rpcUrl: string;
  /** Hard per-attempt timeout. Default 20s. Submissions are slower than reads. */
  readonly timeoutMs?: number;
  /**
   * Injectable fetch, for deterministic offline tests. Defaults to the global
   * `fetch`. Production never passes this.
   */
  readonly fetchImpl?: typeof fetch;
  /**
   * Maximum accepted response body size in bytes. Default 256 KiB.
   *
   * A submission response is a single 32-byte hash; anything approaching this
   * cap is a malfunction or an attack, not a legitimate reply.
   */
  readonly maxResponseBytes?: number;
}

/** A transport-level failure that is NOT an accepted submission. */
export interface RpcSubmissionFailure extends TransportOutcome {
  readonly accepted: false;
  readonly detail: string;
  /**
   * True when the request was sent but the outcome is unknown (timeout, socket
   * reset after send). The caller must NOT blindly retry: the transaction may
   * already be in the mempool. Check the transaction hash first.
   *
   * `false` means the node DEFINITELY declined (a JSON-RPC error), which is a
   * safe, final answer.
   */
  readonly outcomeUnknown: boolean;
}

/** An accepted submission, with the node-reported hash. */
export interface RpcSubmissionSuccess extends TransportOutcome {
  readonly accepted: true;
  readonly detail: string;
  /** The 32-byte hash the node returned. */
  readonly transactionHash: string;
  readonly outcomeUnknown: false;
}

/**
 * What this transport reports.
 *
 * A strict SUPERSET of the seam's {@link TransportOutcome}: it adds the
 * structured ambiguity flag and the node-reported hash, while remaining
 * assignable to `TransportOutcome` so `SubmissionTransport` is satisfied
 * without modifying the frozen boundary module. Extra members are additive and
 * therefore safe for a consumer that only reads `accepted`/`detail`.
 */
export type RpcTransportOutcome = RpcSubmissionSuccess | RpcSubmissionFailure;

/* ════════════════════════════════════════════════════════════════════════════
 * Limits
 * ════════════════════════════════════════════════════════════════════════════ */

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_TIMEOUT_MS = 120_000;
const MIN_TIMEOUT_MS = 1_000;

/* ════════════════════════════════════════════════════════════════════════════
 * The transport
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * The single write-capable object in RAKSA.
 *
 * `submit()` never throws: a failure is returned as `accepted: false` with a
 * value-free diagnostic, because the boundary above it (`submission.ts`) is
 * contractually non-throwing and must be able to translate any outcome.
 */
export class RpcSubmissionTransport implements SubmissionTransport {
  readonly #url: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #maxResponseBytes: number;

  constructor(options: RpcSubmissionTransportOptions) {
    const url = options.rpcUrl;
    if (typeof url !== 'string' || url.length === 0) {
      throw new Error('RpcSubmissionTransport: rpcUrl is required');
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('RpcSubmissionTransport: rpcUrl is not a valid URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(
        `RpcSubmissionTransport: rpcUrl must be http(s), got "${parsed.protocol}"`,
      );
    }

    const rawTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) {
      throw new Error('RpcSubmissionTransport: timeoutMs must be a positive number');
    }

    this.#url = url;
    this.#timeoutMs = Math.min(Math.max(Math.trunc(rawTimeout), MIN_TIMEOUT_MS), MAX_TIMEOUT_MS);
    this.#fetch = options.fetchImpl ?? fetch;
    this.#maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  }

  /** The endpoint this transport submits to. Public and non-secret. */
  get endpoint(): string {
    return this.#url;
  }

  /**
   * Submit one already-signed envelope.
   *
   * This is the ONLY method, and it issues exactly one JSON-RPC method.
   * There is no parameter through which a caller could select a different RPC
   * method, so this object cannot be turned into a general-purpose writer.
   */
  async submit(submission: TransportSubmission): Promise<RpcTransportOutcome> {
    const payload = submission?.payloadHex;
    if (typeof payload !== 'string' || !/^0x[0-9a-fA-F]+$/.test(payload)) {
      return {
        accepted: false,
        detail: 'payloadHex is not 0x-prefixed hex; nothing was sent',
        outcomeUnknown: false,
      } satisfies RpcSubmissionFailure;
    }

    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_sendRawTransaction',
      params: [payload],
    });

    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      /*
       * The request may or may not have reached the node. A timeout or a socket
       * error AFTER the body was written is genuinely ambiguous, so it is
       * reported as such and never retried here.
       */
      return {
        accepted: false,
        detail: `transport error before a response: ${describeError(error)}`,
        outcomeUnknown: true,
      } satisfies RpcSubmissionFailure;
    }

    let text: string;
    try {
      text = await readBounded(response, this.#maxResponseBytes);
    } catch (error) {
      return {
        accepted: false,
        detail: `response could not be read: ${describeError(error)}`,
        outcomeUnknown: true,
      } satisfies RpcSubmissionFailure;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      return {
        accepted: false,
        detail: `response was not JSON (HTTP ${response.status})`,
        outcomeUnknown: true,
      } satisfies RpcSubmissionFailure;
    }

    if (typeof parsedJson !== 'object' || parsedJson === null) {
      return {
        accepted: false,
        detail: 'response was not a JSON-RPC object',
        outcomeUnknown: true,
      } satisfies RpcSubmissionFailure;
    }

    const envelope = parsedJson as {
      result?: unknown;
      error?: { message?: unknown; code?: unknown };
    };

    /*
     * A JSON-RPC error is a DEFINITE refusal: the node parsed the request and
     * declined it. That is not an ambiguous outcome, so `outcomeUnknown` is
     * false. This is the case Challenge 01 depends on — a genuine sponsor/node
     * decline must be distinguishable from a transport failure.
     */
    if (envelope.error !== undefined && envelope.error !== null) {
      const message =
        typeof envelope.error.message === 'string' ? envelope.error.message : 'unspecified';
      const code = typeof envelope.error.code === 'number' ? envelope.error.code : undefined;
      return {
        accepted: false,
        detail: `JSON-RPC error${code === undefined ? '' : ` ${code}`}: ${redact(message)}`,
        outcomeUnknown: false,
      } satisfies RpcSubmissionFailure;
    }

    if (typeof envelope.result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(envelope.result)) {
      return {
        accepted: false,
        detail: 'response contained no valid 32-byte transaction hash',
        outcomeUnknown: true,
      } satisfies RpcSubmissionFailure;
    }

    return {
      accepted: true,
      detail: `accepted by the node as ${envelope.result}`,
      transactionHash: envelope.result,
      outcomeUnknown: false,
    } satisfies RpcSubmissionSuccess;
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Read at most `maxBytes` of the body, failing rather than buffering without
 * bound. Mirrors the read transport's policy so a hostile endpoint cannot
 * exhaust memory through the write path either.
 */
async function readBounded(response: Response, maxBytes: number): Promise<string> {
  const body = response.body;
  if (body === null) {
    return await response.text();
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * A diagnostic that never carries a secret.
 *
 * An RPC error message is node-authored and cannot contain our key material, but
 * it can echo a payload, so it is length-capped and stripped of anything that
 * looks like a long hex blob before it is placed in evidence.
 */
function redact(message: string): string {
  return message
    .replace(/0x[0-9a-fA-F]{64,}/g, '0x<redacted>')
    .slice(0, 300);
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 300);
  }
  return 'unexpected failure';
}
