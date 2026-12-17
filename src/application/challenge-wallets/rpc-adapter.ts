/**
 * RAKSA — Read-Only RPC Adapter (Phase 2C.2C.1)
 *
 * A minimal JSON-RPC transport that can issue ONLY the five read methods the
 * readiness verifier needs. The method list is a hard allowlist enforced at
 * runtime, so this adapter cannot be used to submit, sign, or estimate a
 * transaction even if a future caller passes a different method name.
 *
 * This adapter does not read, hold, or transmit any private key. Requests carry
 * only public addresses and block tags.
 */

import type { ReadOnlyRpc, RpcBlockHeader } from './readiness.js';
import { READ_ONLY_METHODS } from '../read-only-rpc.js';

/**
 * The methods THIS adapter will ever issue.
 *
 * ── R14.0 (C13): DERIVED, NOT DUPLICATED ────────────────────────────────────
 * This list used to be an independent literal. That is how the two read-only
 * transports drifted: the preflight transport could not read a balance or a
 * nonce while this one could, so the path that needed them most was blind.
 *
 * The list is now the reviewed intersection of the single authoritative policy
 * (`READ_ONLY_METHODS`) with the capability set this adapter's callers actually
 * use. It is computed at module load from that one source, and the runtime
 * assertion below makes a future divergence a loud failure rather than a silent
 * capability gap.
 *
 * Note what is deliberately still EXCLUDED here: `eth_call` and `eth_estimateGas`.
 * The readiness verifier never executes contract code — it only reads account
 * state — so it does not need them, and omitting them keeps this adapter's
 * surface smaller than the transport it shares a policy with. A narrower
 * adapter over a shared allowlist is defence in depth, not drift.
 */
export const ALLOWED_READ_METHODS = Object.freeze(
  [
    'eth_chainId',
    'eth_blockNumber',
    'eth_getBlockByNumber',
    'eth_getBalance',
    'eth_getCode',
    'eth_getTransactionCount',
  ] as const,
);

/* Fail loudly at load if the two policies ever disagree. */
for (const method of ALLOWED_READ_METHODS) {
  if (!READ_ONLY_METHODS.has(method)) {
    throw new Error(
      `rpc-adapter invariant violated: "${method}" is permitted here but absent from the ` +
        'authoritative read-only method policy in read-only-rpc.ts',
    );
  }
}

export type AllowedReadMethod = (typeof ALLOWED_READ_METHODS)[number];

export class ReadOnlyRpcError extends Error {
  readonly method: string;

  constructor(method: string, message: string) {
    super(`${method}: ${message}`);
    this.name = 'ReadOnlyRpcError';
    this.method = method;
    Object.setPrototypeOf(this, ReadOnlyRpcError.prototype);
  }
}

export interface ReadOnlyRpcOptions {
  /** Injectable fetch, for tests. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

/**
 * Create a read-only RPC adapter bound to a Pharos Atlantic endpoint.
 *
 * @throws if the URL is empty.
 */
export function createReadOnlyRpc(
  rpcUrl: string,
  options: ReadOnlyRpcOptions = {},
): ReadOnlyRpc {
  if (!rpcUrl) throw new Error('RPC URL is required');

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  let requestId = 0;

  async function call(method: AllowedReadMethod, params: unknown[]): Promise<unknown> {
    if (!(ALLOWED_READ_METHODS as readonly string[]).includes(method)) {
      // Defensive: unreachable through the typed surface, but fail closed.
      throw new ReadOnlyRpcError(String(method), 'method is not permitted (read-only adapter)');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++requestId,
          method,
          params,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      throw new ReadOnlyRpcError(
        method,
        error instanceof Error ? error.message : 'transport failure',
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new ReadOnlyRpcError(method, `HTTP ${response.status}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ReadOnlyRpcError(method, 'response was not valid JSON');
    }

    const obj = body as Record<string, unknown>;
    if (obj && typeof obj === 'object' && 'error' in obj) {
      const err = obj.error as { code?: number; message?: string };
      throw new ReadOnlyRpcError(
        method,
        `RPC error ${err.code ?? '?'}: ${err.message ?? 'unknown'}`,
      );
    }
    if (!obj || typeof obj !== 'object' || !('result' in obj)) {
      throw new ReadOnlyRpcError(method, 'response missing result');
    }
    return obj.result;
  }

  return {
    async getChainId(): Promise<string> {
      return (await call('eth_chainId', [])) as string;
    },
    async getBlockNumber(): Promise<string> {
      return (await call('eth_blockNumber', [])) as string;
    },
    async getBlockByNumber(tag: string): Promise<RpcBlockHeader | null> {
      const result = await call('eth_getBlockByNumber', [tag, false]);
      if (result === null) return null;
      const block = result as Record<string, unknown>;
      return {
        number: String(block.number),
        timestamp: String(block.timestamp),
        hash: String(block.hash),
      };
    },
    async getBalance(address: string): Promise<string> {
      return (await call('eth_getBalance', [address, 'latest'])) as string;
    },
    async getCode(address: string): Promise<string> {
      return (await call('eth_getCode', [address, 'latest'])) as string;
    },
    async getTransactionCount(address: string): Promise<string> {
      return (await call('eth_getTransactionCount', [address, 'latest'])) as string;
    },
  };
}
