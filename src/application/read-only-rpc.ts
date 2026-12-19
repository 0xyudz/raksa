/**
 * RAKSA read-only RPC transport.
 *
 * A narrow JSON-RPC transport whose method allowlist is checked before any
 * request is built. There is no signing or broadcast method in the allowlist,
 * so this transport cannot sign or broadcast. Retries, timeouts, concurrency,
 * and response size are bounded; every failure carries a `kind` discriminant so
 * timeouts, rate limits, node errors, malformed responses, and transport faults
 * are never confused with one another or with a contract decision.
 */

/**
 * The only JSON-RPC methods this transport will ever send.
 *
 * All are pure reads. `eth_call` executes in a throwaway context and discards
 * state. There is intentionally no `eth_sendRawTransaction`,
 * `eth_sendTransaction`, `eth_sign`, `eth_signTransaction`, or `eth_accounts`.
 * Both read-only transports derive from this single list so the allowlists
 * cannot diverge.
 */
export const READ_ONLY_METHODS: ReadonlySet<string> = new Set([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_call',
  // Account nonce, for gas/nonce context. Read-only.
  'eth_getTransactionCount',
  // Account existence/balance context. Read-only. Never used as an activation
  // signal (see `readSenderActivation`).
  'eth_getBalance',
  // Gas estimation executes in a throwaway context against a state snapshot and
  // cannot persist state or submit.
  'eth_estimateGas',
  // Transaction receipt lookup. Pure read of an already-included transaction;
  // cannot submit, sign, mutate, or consume quota. Allowlisting it does not make
  // submission reachable because `eth_sendRawTransaction` remains absent.
  'eth_getTransactionReceipt',
]);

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
 * A rate limit means the sponsor was never asked and is never a decision or
 * evidence about the sponsor.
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
   * Maximum requests in flight at once. Default 1 (strictly sequential).
   * Clamped to 1..8.
   *
   * Makes the concurrency bound explicit so a caller cannot turn one transport
   * into a request amplifier against a public endpoint.
   */
  readonly maxConcurrent?: number;
  /**
   * Maximum accepted response body size, in bytes. Default 8 MiB. Clamped to
   * 1 KiB..64 MiB.
   *
   * Enforced while reading, not after buffering, so an unbounded body cannot
   * exhaust memory.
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
 * Bounded on every axis a caller can influence: methods (allowlist checked
 * before serialization), time (per-attempt timeout and bounded retries), depth
 * (bounded in-flight count, default 1), and size (bounded response body enforced
 * while streaming).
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
    // The body is bounded while reading: `Content-Length` is not trusted, so the
    // cap is applied to the accumulated byte count and reading stops once
    // exceeded.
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
 * Prefers the streaming reader so the cap is enforced incrementally; falls back
 * to `text()` for fetch implementations that expose no `body` and still checks
 * the length afterwards.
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
   * `eth_chainId` (optional). Lets a caller attribute a read to a chain ID the
   * node reported rather than a configured constant; when absent, callers fall
   * back to configuration and must say so.
   */
  getChainId?(): Promise<string>;

  /*
   * Optional additive read surface. A capability that needs one of these MUST
   * treat its absence as unavailable and fail closed, never substitute a local
   * guess.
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
   * `eth_getTransactionReceipt` (optional). A caller that needs a receipt MUST
   * treat the method's absence as "cannot read" rather than inventing one.
   *
   * Returns `null` when the node does not know the hash (pending or never
   * sent). `null` is a normal answer and must not be reported as failure.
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
   * Read a transaction receipt.
   *
   * Returns `null` when the node does not know the hash (pending or never sent).
   * `null` is not an error and must never be reported as failure.
   *
   * Pure lookup of an already-included transaction; it cannot submit, sign, or
   * consume quota. The returned object is a shallow copy returned verbatim, not
   * re-shaped: interpretation is left to the caller (see `lens.ts`).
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

  /*
   * Additive read surface. Each method validates the response shape here, so
   * the layer above never sees a `number` where it expected a hex string, and
   * never sees a silently coerced value. Every one is a pure read on the single
   * allowlist above.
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
