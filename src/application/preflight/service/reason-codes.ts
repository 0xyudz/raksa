/**
 * Failure-to-reason-code mapping for preflight reads and previews.
 */

import type { PreviewFailureKind } from '../../challenge-sponsor-reader.js';
import { isReadOnlyRpcError } from '../../read-only-rpc.js';
import type { PreflightReasonCode } from './types.js';

/* Failure → reason code */

/** Map a preview failure kind onto a reason code. Never yields a decline. */
export function reasonCodeForPreviewFailure(kind: PreviewFailureKind | null): PreflightReasonCode {
  switch (kind) {
    case 'METHOD_UNAVAILABLE':
      return 'METHOD_UNAVAILABLE';
    case 'MALFORMED':
      return 'DECODE_ERROR';
    case 'REVERT':
      // A view that reverts is an execution failure, not a sponsor policy
      // answer. It is NOT a decode error either: the bytes were never produced.
      return 'INCONCLUSIVE';
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'RPC_ERROR':
      return 'RPC_UNAVAILABLE';
    default:
      return 'INCONCLUSIVE';
  }
}

/** Map a state-read failure onto a reason code. Never yields a decline. */
export function reasonCodeForQuotaFailure(kind: string): PreflightReasonCode {
  switch (kind) {
    case 'METHOD_UNAVAILABLE':
      return 'METHOD_UNAVAILABLE';
    case 'MALFORMED':
      return 'DECODE_ERROR';
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    default:
      return 'RPC_UNAVAILABLE';
  }
}

/** Map an arbitrary thrown error onto a transport-level reason code. */
export function reasonCodeForTransportError(error: unknown): PreflightReasonCode {
  if (isReadOnlyRpcError(error)) {
    switch (error.kind) {
      case 'RATE_LIMITED':
        return 'RATE_LIMITED';
      case 'TIMEOUT':
        return 'TIMEOUT';
      case 'MALFORMED':
        return 'DECODE_ERROR';
      case 'FORBIDDEN_METHOD':
        return 'RPC_UNAVAILABLE';
      default:
        return 'RPC_UNAVAILABLE';
    }
  }
  return 'RPC_UNAVAILABLE';
}
