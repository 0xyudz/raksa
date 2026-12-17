/**
 * RAKSA Read-Only RPC Transport (R7.9)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * `PharosClient.call` is a private method with no request timeout. Two
 * consequences made it unsuitable for sponsor inspection:
 *
 *   1. A hung socket blocks forever. There is no way for a caller to bound the
 *      wait, so "the sponsor did not answer" cannot be distinguished from
 *      "we are still waiting".
 *   2. It is a general-purpose transport that can carry `eth_sendRawTransaction`.
 *      Read-only sponsor inspection must not sit on top of a channel that can
 *      broadcast.
 *
 * This module provides a narrow, auditable transport for read paths.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READ-ONLY BY CONSTRUCTION
 * ─────────────────────────────────────────────────────────────────────────────
 * {@link READ_ONLY_METHODS} is an allowlist, checked before any request is
 * built. A method outside it throws `FORBIDDEN_METHOD` and never reaches the
 * network. There is no signing method, no `eth_sendRawTransaction`, no
 * `eth_sendTransaction` and no account-unlock method in the allowlist — so this
 * transport *cannot* broadcast or sign, regardless of what a caller passes.
 *
 * This is a structural guarantee, not a convention: the check happens on the
 * method string itself, and there is no bypass parameter.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RETRY POLICY (bounded and documented)
 * ─────────────────────────────────────────────────────────────────────────────
 * Retries exist only to survive transient transport faults. They are bounded:
 *
 *   - default 2 attempts total (1 retry), configurable but never unbounded
 *   - linear backoff: `retryDelayMs * attempt` (default 250ms, 1000ms for rate
 *     limits so a rate-limited endpoint is backed off, not hammered)
 *   - NEVER retried: `FORBIDDEN_METHOD`, `MALFORMED`, and any decoded contract
 *     decision. A contract that answers is not a transport failure, and
 *     retrying it would manufacture a second, possibly different, answer.
 *
 * There is deliberately no jittered storm and no parallel fan-out: a single
 * request at a time, in sequence. No concurrent boundary sweeps.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ERROR CLASSIFICATION
 * ─────────────────────────────────────────────────────────────────────────────
 * Every failure carries a `kind` discriminant so callers never have to
 * string-match a message to tell a timeout from a revert from a rate limit:
 *
 *   TIMEOUT         the request did not complete within `timeoutMs`
 *   RATE_LIMITED    the endpoint refused for capacity reasons (429 / quota)
 *   RPC_ERROR       the node answered with a JSON-RPC error object
 *   MALFORMED       the response shape was not valid JSON-RPC
 *   TRANSPORT       the connection itself failed (DNS, reset, refused)
 *   FORBIDDEN_METHOD the method is not on the read-only allowlist
 *
 * A rate limit is NEVER reported as an RPC_ERROR-as-decline, and a timeout is
 * never reported as an empty result. Callers must handle `null` distinctly from
 * zero at every layer above this one.
 */

/* ────────────────────────────────────────────────────────────────────
 * Read-only method allowlist
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The only JSON-RPC methods this transport will ever send.
 *
 * All are pure reads. `eth_call` is included because it executes a call in a
 * throwaway context and discards state — it cannot persist a write. Note there
 * is intentionally no `eth_sendRawTransaction`, `eth_sendTransaction`,
 * `eth_sign`, `eth_signTransaction` or `eth_accounts`.
 *
 * ── R14.0 (C13): ONE AUTHORITATIVE METHOD POLICY ────────────────────────────
 * R14.0 Phase 0 found TWO read-only transports with DIVERGENT allowlists: this
 * one, and `application/challenge-wallets/rpc-adapter.ts`. The adapter permitted
 * `eth_getBalance` and `eth_getTransactionCount`; this one did not. So the
 * preflight/sponsor path — the path that needs sender activation and nonce
 * context — structurally could not read either.
 *
 * The reconciliation is additive and deliberately minimal. Each method below is
 * present because an IMPLEMENTED capability requires it, and each is annotated
 * with the capability that owns it. Nothing was added "for completeness", and
 * no write method was added at any point.
 *
 * Both transports now derive from this single list, so the allowlists cannot
 * drift apart again. The adapter keeps its own narrower historical export for
 * backward compatibility, but asserts at load time that it is a subset.
 */
export const READ_ONLY_METHODS: ReadonlySet<string> = new Set([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_call',
  // R14.0 C8/C10: account nonce, for gas/nonce context. Read-only.
  'eth_getTransactionCount',
  // R14.0 C8: account existence/balance context. Read-only. Never used as an
  // activation signal (see `readSenderActivation`).
  'eth_getBalance',
  // R14.0 C10: gas estimation. `eth_estimateGas` executes the call in a
  // throwaway context against a state snapshot and returns a gas figure; it
  // cannot persist state and cannot submit. It is a READ for our purposes.
  'eth_estimateGas',
  // R18.0 (P3): transaction receipt lookup. PURE READ. It returns the receipt of
  // an ALREADY-INCLUDED transaction; it cannot submit, sign, mutate or consume
  // quota, and it cannot cause inclusion. It is the only way to observe the
  // effect of a transaction after broadcast, which is why it is worth adding:
  // without it, "verify the on-chain effect" has no implementation.
  //
  // NOTE: this method being allowlisted does NOT make submission reachable.
  // `eth_sendRawTransaction` remains absent, so no code path here can send.
  'eth_getTransactionReceipt',
]);

/* ────────────────────────────────────────────────────────────────────
 * Errors
 * ──────────────────────────────────────────────────────────────────── */

/** Why a read-only RPC request failed. */
export type ReadOnlyRpcFailureKind =
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'RPC_ERROR'
  | 'MALFORMED'
  | 'TRANSPORT'
  | 'FORBIDDEN_METHOD';

/**
 * A classified read-only RPC failure.
 *
 * `code`, `message` and `data` are preserved from the node when it supplied
 * them, so a diagnostic can quote the node's own words instead of a summary.
 */
export class ReadOnlyRpcError extends Error {
  readonly kind: ReadOnlyRpcFailureKind;
  /** JSON-RPC error code, when the node supplied one. */
  readonly code: number | null;
  /** Raw `error.data` from the node (often a revert payload), when present. */
  readonly data: string | null;
  /** HTTP status, when the failure was an HTTP-level one. */
  readonly httpStatus: number | null;

  constructor(
    kind: ReadOnlyRpcFailureKind,
    message: string,
    options: { code?: number | null; data?: string | null; httpStatus?: number | null } = {},
  ) {
    super(message);
    this.name = 'ReadOnlyRpcError';
    this.kind = kind;
    this.code = options.code ?? null;
    this.data = options.data ?? null;
    this.httpStatus = options.httpStatus ?? null;
  }

  /** True when retrying this failure could plausibly succeed. */
  get retryable(): boolean {
    switch (this.kind) {
      case 'TIMEOUT':
      case 'TRANSPORT':
      case 'RATE_LIMITED':
        return true;
      case 'RPC_ERROR':
        // -32603 internal error and -32005 limit exceeded are transient node
        // conditions. Everything else (bad params, revert) is deterministic and
        // retrying would only repeat the same answer.
        return this.code === -32603 || this.code === -32005;
      case 'MALFORMED':
      case 'FORBIDDEN_METHOD':
        return false;
    }
  }
}

/** Type guard for {@link ReadOnlyRpcError}. */
export function isReadOnlyRpcError(error: unknown): error is ReadOnlyRpcError {
  return error instanceof ReadOnlyRpcError;
}

/**
 * Decide whether a JSON-RPC error is a capacity refusal rather than a semantic
 * error.
 *
 * Rate limiting is separated out because it is the failure mode that previously
 * produced non-monotonic, contradictory sponsor results: the same question asked
 * twice returned different answers, not because the sponsor changed its mind but
 * because the endpoint was shedding load. Treating that as a decision would be a
 * correctness bug.
 */
export function isRateLimitSignal(code: number | null, message: string): boolean {
  if (code === 429) return true;
  return /rate[ _-]?limit|too many requests|quota exceeded|request limit|throttl/i.test(message);
}

/* ────────────────────────────────────────────────────────────────────
 * Transport
 * ──────────────────────────────────────────────────────────────────── */

/** Constructor options for {@link ReadOnlyRpcTransport}. */
export interface ReadOnlyRpcTransportOptions {
  readonly rpcUrl: string;
  /** Hard per-attempt timeout. Default 10s. */
  readonly timeoutMs?: number;
  /** Total attempts including the first. Default 2. Clamped to 1..3. */
  readonly maxAttempts?: number;
  /** Base backoff between attempts. Default 250ms. */
  readonly retryDelayMs?: number;
  /**
   * Maximum number of requests this transport will have in flight at once.
   * Default 1 (strictly sequential). Clamped to 1..8.
   *
   * R14.0 (C13): the transport was already sequential; this makes the bound
   * explicit and configurable rather than an accident of implementation, and
   * guarantees a caller cannot turn one transport into a request amplifier
   * against a public endpoint by issuing concurrent reads.
   */
  readonly maxConcurrent?: number;
  /**
   * Maximum accepted response body size, in bytes. Default 8 MiB. Clamped to
   * 1 KiB..64 MiB.
   *
   * R14.0 (C13): without this, a hostile or malfunctioning endpoint could stream
   * an unbounded body and exhaust memory before `JSON.parse` ever ran. The cap is
   * enforced while reading, not after buffering.
   */
  readonly maxResponseBytes?: number;
  /**
   * Injectable fetch, for deterministic offline tests. Defaults to the global
   * `fetch`. Tests pass a fake here; production never does.
   */
  readonly fetchImpl?: typeof fetch;
  /** Injectable sleep, so tests do not actually wait. */
  readonly sleepImpl?: (ms: number) => Promise<void>;
}

/** A minimal JSON-RPC response envelope. */
interface JsonRpcEnvelope {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly result?: unknown;
  readonly error?: unknown;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 2;
const DEFAULT_RETRY_DELAY_MS = 250;
const RATE_LIMIT_BACKOFF_MS = 1_000;
const DEFAULT_MAX_CONCURRENT = 1;
const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * A conservative, read-only JSON-RPC transport.
 *
 * Bounded on every axis that a caller can influence:
 *
 *   - METHODS    a hard allowlist, checked before serialization;
 *   - TIME       a per-attempt timeout and a bounded retry count;
 *   - DEPTH      a bounded in-flight count (default 1: strictly sequential);
 *   - SIZE       a bounded response body, enforced while streaming.
 *
 * R14.0 (C13): the concurrency and response-size bounds are new. They exist
 * because a preflight issues several reads in sequence, and a caller that fanned
 * those out — or an endpoint that answered with an unbounded body — could
 * otherwise turn a local tool into a resource exhaustion vector.
 */
export class ReadOnlyRpcTransport {
  private readonly rpcUrl: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  private readonly maxConcurrent: number;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private requestSeq = 0;

  /** In-flight request count, for the concurrency bound. */
  private inFlight = 0;
  /** Waiters queued behind the concurrency bound. */
  private readonly queue: (() => void)[] = [];

  constructor(options: ReadOnlyRpcTransportOptions) {
    if (!options.rpcUrl) throw new Error('RPC URL is required');

    this.rpcUrl = options.rpcUrl;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxAttempts = Math.min(3, Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.maxConcurrent = Math.min(
      8,
      Math.max(1, Math.floor(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)),
    );
    this.maxResponseBytes = Math.min(
      64 * 1024 * 1024,
      Math.max(1024, Math.floor(options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES)),
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl =
      options.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new Error('timeoutMs must be a positive number');
    }
  }

  /** The methods this transport is permitted to send. */
  get allowedMethods(): readonly string[] {
    return [...READ_ONLY_METHODS];
  }

  /** The current in-flight request count. Exposed for tests and diagnostics. */
  get inFlightCount(): number {
    return this.inFlight;
  }

  /** Acquire a concurrency slot, waiting if the bound is saturated. */
  private async acquireSlot(): Promise<void> {
    if (this.inFlight < this.maxConcurrent) {
      this.inFlight += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.inFlight += 1;
        resolve();
      });
    });
  }

  /** Release a concurrency slot, waking the next waiter if any. */
  private releaseSlot(): void {
    this.inFlight -= 1;
    const next = this.queue.shift();
    if (next !== undefined) next();
  }

  /**
   * Perform a read-only JSON-RPC request.
   *
   * @throws {ReadOnlyRpcError} classified by `kind`. Never throws a bare Error,
   *         so callers can always tell a timeout from a revert from a rate limit.
   */
  async request(method: string, params: readonly unknown[]): Promise<unknown> {
    // Structural read-only guarantee. Checked before anything is serialized.
    if (!READ_ONLY_METHODS.has(method)) {
      throw new ReadOnlyRpcError(
        'FORBIDDEN_METHOD',
        `Method "${method}" is not on the read-only allowlist. This transport cannot sign or broadcast.`,
      );
    }

    await this.acquireSlot();
    try {
      return await this.requestWithRetries(method, params);
    } finally {
      this.releaseSlot();
    }
  }

  /** Retry loop, holding one concurrency slot for the whole attempt sequence. */
  private async requestWithRetries(
    method: string,
    params: readonly unknown[],
  ): Promise<unknown> {
    let lastError: ReadOnlyRpcError | null = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        return await this.attempt(method, params);
      } catch (error) {
        const failure =
          error instanceof ReadOnlyRpcError
            ? error
            : new ReadOnlyRpcError('TRANSPORT', describeUnknown(error));

        lastError = failure;

        if (!failure.retryable || attempt === this.maxAttempts) {
          throw failure;
        }

        const backoff =
          failure.kind === 'RATE_LIMITED'
            ? RATE_LIMIT_BACKOFF_MS * attempt
            : this.retryDelayMs * attempt;

        await this.sleepImpl(backoff);
      }
    }

    // Unreachable: the loop either returns or throws.
    throw lastError ?? new ReadOnlyRpcError('TRANSPORT', 'Read-only RPC request failed');
  }

  /** One attempt, with an explicit timeout. */
  private async attempt(method: string, params: readonly unknown[]): Promise<unknown> {
    const payload = {
      jsonrpc: '2.0',
      method,
      params,
      id: ++this.requestSeq,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(this.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ReadOnlyRpcError(
          'TIMEOUT',
          `RPC request "${method}" timed out after ${this.timeoutMs}ms`,
        );
      }
      throw new ReadOnlyRpcError('TRANSPORT', describeUnknown(error));
    } finally {
      clearTimeout(timer);
    }

    // Read the body once; HTTP-level failures still carry useful JSON-RPC error
    // bodies (rate limiters commonly answer 429 with a JSON error object).
    //
    // R14.0 (C13): the body is bounded WHILE reading. A `Content-Length` header is
    // not trusted (it can be absent, wrong, or chunked), so the cap is applied to
    // the accumulated byte count and reading stops the moment it is exceeded.
    let bodyText: string;
    try {
      bodyText = await readBoundedBody(response, this.maxResponseBytes, method, controller);
    } catch (error) {
      if (error instanceof ReadOnlyRpcError) throw error;
      if (controller.signal.aborted) {
        throw new ReadOnlyRpcError(
          'TIMEOUT',
          `RPC response body for "${method}" timed out after ${this.timeoutMs}ms`,
        );
      }
      throw new ReadOnlyRpcError('TRANSPORT', describeUnknown(error));
    }

    let envelope: JsonRpcEnvelope;
    try {
      envelope = JSON.parse(bodyText) as JsonRpcEnvelope;
    } catch {
      // A non-JSON body on a 429 is a rate limiter, not a malformed node reply.
      if (response.status === 429) {
        throw new ReadOnlyRpcError('RATE_LIMITED', 'RPC endpoint rate limited the request (HTTP 429)', {
          httpStatus: 429,
        });
      }
      throw new ReadOnlyRpcError(
        'MALFORMED',
        `RPC response for "${method}" was not valid JSON (HTTP ${response.status})`,
        { httpStatus: response.status },
      );
    }

    if (typeof envelope !== 'object' || envelope === null) {
      throw new ReadOnlyRpcError('MALFORMED', `RPC response for "${method}" was not a JSON object`);
    }

    if (envelope.error !== undefined && envelope.error !== null) {
      throw this.classifyRpcError(envelope.error, response.status);
    }

    if (envelope.result === undefined) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        `RPC response for "${method}" contained neither result nor error`,
      );
    }

    return envelope.result;
  }

  /** Turn a JSON-RPC `error` object into a classified failure. */
  private classifyRpcError(error: unknown, httpStatus: number): ReadOnlyRpcError {
    const record = (typeof error === 'object' && error !== null ? error : {}) as Record<
      string,
      unknown
    >;

    const rawCode = record['code'];
    const code = typeof rawCode === 'number' ? rawCode : null;
    const message = typeof record['message'] === 'string' ? record['message'] : 'Unknown RPC error';
    const data = typeof record['data'] === 'string' ? record['data'] : null;

    if (isRateLimitSignal(code, message)) {
      return new ReadOnlyRpcError('RATE_LIMITED', message, { code, data, httpStatus });
    }

    return new ReadOnlyRpcError('RPC_ERROR', message, { code, data, httpStatus });
  }
}

/** Render an unknown thrown value as a message string. */
function describeUnknown(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/**
 * Read a response body, refusing to buffer more than `maxBytes`.
 *
 * R14.0 (C13). Prefers the streaming reader so the cap is enforced incrementally;
 * falls back to `text()` for fetch implementations (including the fakes used in
 * tests) that expose no `body`. The fallback still checks the length afterwards,
 * so the bound is never silently skipped — only its enforcement point differs.
 *
 * @throws {ReadOnlyRpcError} `MALFORMED` when the body exceeds the cap.
 */
async function readBoundedBody(
  response: Response,
  maxBytes: number,
  method: string,
  controller: AbortController,
): Promise<string> {
  const body = response.body as ReadableStream<Uint8Array> | null | undefined;

  if (body === null || body === undefined || typeof body.getReader !== 'function') {
    // Non-streaming fake or platform. Bound still applies, just after the fact.
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        `RPC response for "${method}" exceeded the ${maxBytes}-byte response cap`,
      );
    }
    return text;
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
        // Stop reading immediately. Cancelling releases the socket rather than
        // draining an arbitrarily large body we have already refused.
        void reader.cancel().catch(() => undefined);
        throw new ReadOnlyRpcError(
          'MALFORMED',
          `RPC response for "${method}" exceeded the ${maxBytes}-byte response cap`,
        );
      }
      chunks.push(value);
    }
  } finally {
    if (!controller.signal.aborted) {
      void reader.cancel().catch(() => undefined);
    }
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

/* ────────────────────────────────────────────────────────────────────
 * eth_call / block-read surface
 * ──────────────────────────────────────────────────────────────────── */

/** A pinned block, so every read in a group shares one consistent snapshot. */
export interface BlockContext {
  /** The tag used for the reads (`0x…` hex block number). */
  readonly tag: string;
  readonly number: bigint;
  readonly hash: string;
  readonly timestamp: bigint | null;
}

/**
 * The narrow read surface the sponsor reader depends on.
 *
 * Deliberately tiny and read-only: an implementer of this interface has no way
 * to express a write. Tests supply a fake; production supplies
 * {@link PharosReadOnlyRpc}.
 */
export interface EthCallRpc {
  ethCall(
    call: { readonly from?: string; readonly to: string; readonly data: string },
    blockTag: string,
  ): Promise<string>;
  getCode(address: string): Promise<string>;
  getBlockByNumber(tag: string): Promise<{ number: string; hash: string; timestamp: string } | null>;
  getBlockNumber(): Promise<string>;
  /**
   * R8 (optional, additive): `eth_chainId`.
   *
   * Lets a caller attribute a read to a chain ID the NODE reported rather than
   * to a locally configured constant. Optional so that every R7.9 fake and
   * implementer keeps compiling; when absent, callers fall back to configuration
   * and must say so.
   */
  getChainId?(): Promise<string>;

  /* ── R14.0 (C13): additive read surface ────────────────────────────────────
   * Optional, for the same backward-compatibility reason as `getChainId`: every
   * existing fake and implementer keeps compiling. A capability that needs one
   * of these MUST treat its absence as "unavailable" and fail closed — it may
   * never substitute a local guess.
   */

  /**
   * `eth_getCode` at a specific block. Distinct from `getCode`, which pins
   * `latest`; activation and payer-kind checks need block consistency.
   */
  getCodeAt?(address: string, blockTag: string): Promise<string>;

  /** `eth_getTransactionCount` (the account nonce) at a specific block. */
  getTransactionCount?(address: string, blockTag: string): Promise<string>;

  /** `eth_getBalance` at a specific block. */
  getBalance?(address: string, blockTag: string): Promise<string>;

  /**
   * R18.0 (P3): `eth_getTransactionReceipt`.
   *
   * Optional, for the same backward-compatibility reason as everything in this
   * block: existing fakes keep compiling, and a caller that needs a receipt MUST
   * treat the method's absence as "cannot read" rather than inventing one.
   *
   * Returns `null` when the node does not know the hash — pending, or never
   * sent. `null` is a normal answer and must not be reported as failure.
   */
  getTransactionReceipt?(transactionHash: string): Promise<Record<string, unknown> | null>;

  /**
   * `eth_estimateGas` against a specific block.
   *
   * Returns the node's estimate as a `0x` quantity string. This is an ESTIMATE
   * produced by executing the call in a throwaway context; it is not a promise
   * that a later transaction with that gas will succeed.
   */
  estimateGas?(
    call: {
      readonly from?: string;
      readonly to: string;
      readonly data?: string;
      readonly value?: string;
      readonly gas?: string;
    },
    blockTag: string,
  ): Promise<string>;
}

/**
 * {@link EthCallRpc} backed by {@link ReadOnlyRpcTransport}.
 *
 * Every method maps to one allowlisted read. Response shapes are validated here
 * so the layer above never sees a `number` where it expected a hex string.
 */
export class PharosReadOnlyRpc implements EthCallRpc {
  private readonly transport: ReadOnlyRpcTransport;

  constructor(transport: ReadOnlyRpcTransport) {
    this.transport = transport;
  }

  async ethCall(
    call: { readonly from?: string; readonly to: string; readonly data: string },
    blockTag: string,
  ): Promise<string> {
    const params: Record<string, string> = { to: call.to, data: call.data };
    // `from` matters for `willPay`, whose first check is `ctx.sender == msg.sender`.
    if (call.from !== undefined) params['from'] = call.from;

    const result = await this.transport.request('eth_call', [params, blockTag]);

    if (typeof result !== 'string' || !result.startsWith('0x')) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_call did not return a 0x-prefixed hex string');
    }
    if (result.length % 2 !== 0) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_call returned an odd-length hex string');
    }
    return result;
  }

  async getCode(address: string): Promise<string> {
    const result = await this.transport.request('eth_getCode', [address, 'latest']);
    if (typeof result !== 'string' || !result.startsWith('0x')) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_getCode did not return a 0x-prefixed hex string');
    }
    return result;
  }

  async getBlockByNumber(
    tag: string,
  ): Promise<{ number: string; hash: string; timestamp: string } | null> {
    const result = await this.transport.request('eth_getBlockByNumber', [tag, false]);
    if (result === null) return null;
    if (typeof result !== 'object') {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_getBlockByNumber did not return an object');
    }

    const record = result as Record<string, unknown>;
    const number = record['number'];
    const hash = record['hash'];
    const timestamp = record['timestamp'];

    if (typeof number !== 'string' || typeof hash !== 'string' || typeof timestamp !== 'string') {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'eth_getBlockByNumber block is missing number/hash/timestamp',
      );
    }

    return { number, hash, timestamp };
  }

  async getBlockNumber(): Promise<string> {
    const result = await this.transport.request('eth_blockNumber', []);
    if (typeof result !== 'string' || !result.startsWith('0x')) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_blockNumber did not return a hex string');
    }
    return result;
  }

  /**
   * R18.0 (P3): read a transaction receipt.
   *
   * Returns `null` when the node does not know the hash — which is the normal,
   * expected answer for a transaction that is still pending, or that was never
   * sent. `null` is NOT an error and must never be reported as failure.
   *
   * This method only reads. `eth_getTransactionReceipt` is a pure lookup of an
   * already-included transaction; it cannot submit, sign, or consume quota.
   *
   * The returned object is returned VERBATIM (a shallow copy), not re-shaped:
   * RAKSA does not know the node's full receipt schema, and inventing fields
   * would be fabrication. Interpretation is left to the caller (see `lens.ts`).
   */
  async getTransactionReceipt(transactionHash: string): Promise<Record<string, unknown> | null> {
    if (typeof transactionHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(transactionHash)) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'getTransactionReceipt requires a 0x-prefixed 32-byte transaction hash',
      );
    }

    const result = await this.transport.request('eth_getTransactionReceipt', [transactionHash]);

    if (result === null) return null;
    if (typeof result !== 'object' || Array.isArray(result)) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'eth_getTransactionReceipt did not return an object or null',
      );
    }

    return { ...(result as Record<string, unknown>) };
  }

  /** `eth_chainId` — a pure read, already on the allowlist. */
  async getChainId(): Promise<string> {
    const result = await this.transport.request('eth_chainId', []);
    if (typeof result !== 'string' || !result.startsWith('0x')) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_chainId did not return a hex string');
    }
    return result;
  }

  /* ── R14.0 (C13): the additive read surface ────────────────────────────────
   * Each method validates the response shape here, so the layer above never sees
   * a `number` where it expected a hex string, and never sees a silently coerced
   * value. Every one of these is a pure read on the single allowlist above.
   */

  /** `eth_getCode` pinned to `blockTag`. */
  async getCodeAt(address: string, blockTag: string): Promise<string> {
    const result = await this.transport.request('eth_getCode', [address, blockTag]);
    if (typeof result !== 'string' || !result.startsWith('0x')) {
      throw new ReadOnlyRpcError('MALFORMED', 'eth_getCode did not return a 0x-prefixed hex string');
    }
    return result;
  }

  /** `eth_getTransactionCount` (account nonce) pinned to `blockTag`. */
  async getTransactionCount(address: string, blockTag: string): Promise<string> {
    const result = await this.transport.request('eth_getTransactionCount', [address, blockTag]);
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(result)) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'eth_getTransactionCount did not return a 0x-prefixed hex quantity',
      );
    }
    return result;
  }

  /** `eth_getBalance` pinned to `blockTag`. */
  async getBalance(address: string, blockTag: string): Promise<string> {
    const result = await this.transport.request('eth_getBalance', [address, blockTag]);
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(result)) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'eth_getBalance did not return a 0x-prefixed hex quantity',
      );
    }
    return result;
  }

  /**
   * `eth_estimateGas` pinned to `blockTag`.
   *
   * The call object is assembled here from a fixed, explicit field list — a
   * caller cannot smuggle extra members (such as a `nonce` that would change the
   * estimated frame, or `stateOverride`) through this surface.
   */
  async estimateGas(
    call: {
      readonly from?: string;
      readonly to: string;
      readonly data?: string;
      readonly value?: string;
      readonly gas?: string;
    },
    blockTag: string,
  ): Promise<string> {
    const params: Record<string, string> = { to: call.to };
    if (call.from !== undefined) params['from'] = call.from;
    if (call.data !== undefined) params['data'] = call.data;
    if (call.value !== undefined) params['value'] = call.value;
    if (call.gas !== undefined) params['gas'] = call.gas;

    const result = await this.transport.request('eth_estimateGas', [params, blockTag]);

    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(result)) {
      throw new ReadOnlyRpcError(
        'MALFORMED',
        'eth_estimateGas did not return a 0x-prefixed hex quantity',
      );
    }
    return result;
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Block pinning
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Pin a block so a group of related reads shares one snapshot.
 *
 * Without this, reading `remainingBudgetWei` at block N and `vaultStatus` at
 * block N+1 could report a budget that never coexisted with the vault state.
 * The block context is returned alongside the tag so results can state exactly
 * which block they describe.
 */
export async function pinBlock(rpc: EthCallRpc): Promise<BlockContext> {
  const numberHex = await rpc.getBlockNumber();
  const block = await rpc.getBlockByNumber(numberHex);

  if (block === null) {
    throw new ReadOnlyRpcError('RPC_ERROR', `Block ${numberHex} was not found`);
  }

  return {
    tag: numberHex,
    number: parseQuantity(block.number, 'block.number'),
    hash: block.hash,
    timestamp: parseQuantity(block.timestamp, 'block.timestamp'),
  };
}

/**
 * Parse a `0x`-prefixed JSON-RPC quantity into a bigint.
 *
 * Rejects anything that is not strict hex, rather than letting `BigInt()` throw
 * an opaque `SyntaxError` or `parseInt` silently truncate a large value.
 */
export function parseQuantity(value: string, field: string): bigint {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new ReadOnlyRpcError('MALFORMED', `${field} is not a valid 0x-prefixed hex quantity`);
  }
  return BigInt(value);
}
