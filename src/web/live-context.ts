/**
 * Live preflight mode context and the default read-only Pharos transport.
 *
 * A transport is created lazily per request, and only when live mode is
 * enabled. The injected factory must return an {@link EthCallRpc}, which
 * exposes read methods only.
 */

import {
  LIVE_PREFLIGHT_MAX_ATTEMPTS,
  LIVE_PREFLIGHT_TIMEOUT_MS,
} from './config.js';
import {
  PharosReadOnlyRpc,
  ReadOnlyRpcTransport,
  type EthCallRpc,
} from '../application/read-only-rpc.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';

/** Live path state resolved once at server construction. */
export interface LivePreflightContext {
  readonly enabled: boolean;
  /** Builds a read-only transport. Never called when `enabled` is false. */
  readonly createRpc: () => EthCallRpc;
}

/** Default factory: the real Pharos Atlantic read-only RPC. */
export function createAtlanticReadOnlyRpc(): EthCallRpc {
  return new PharosReadOnlyRpc(
    new ReadOnlyRpcTransport({
      rpcUrl: PHAROS_ATLANTIC_CONFIG.rpcUrl,
      timeoutMs: LIVE_PREFLIGHT_TIMEOUT_MS,
      maxAttempts: LIVE_PREFLIGHT_MAX_ATTEMPTS,
    }),
  );
}
