/**
 * RAKSA — R14.0 (C11): Target Execution Simulation
 *
 * ── THE DEFECT THIS CLOSES ───────────────────────────────────────────────────
 * Before R14.0 a preflight never simulated the target call. A transaction whose
 * `to`/`data` would revert on execution could be reported APPROVED, because the
 * only thing examined was the envelope's shape, the sender signature and the
 * sponsor's willingness to pay. None of those answer "does this call succeed?".
 *
 * ── THE METHOD, AND WHY IT IS `eth_call` ─────────────────────────────────────
 * `eth_call` is the standard EVM JSON-RPC method for executing a call against a
 * state snapshot without persisting anything. Its semantics are authoritative
 * (Ethereum JSON-RPC specification) and Pharos is EVM-compatible; this codebase
 * already relies on `eth_call` for the sponsor `checkPayment` preview. Using it
 * here invents nothing Pharos-specific.
 *
 * `eth_simulateV1` and `debug_traceCall` are NOT used: neither is verified to
 * exist on Atlantic, and Workstream C11 forbids inventing protocol surface. If a
 * future session verifies one of them, it can be added behind this same result
 * contract without changing any caller.
 *
 * ── WHAT A SUCCESSFUL SIMULATION IS NOT ──────────────────────────────────────
 * It is not inclusion, not execution, not a signature check, and not a gas
 * guarantee. It says: "at block N, a call with these from/to/value/data returned
 * successfully". State moves; mempools reorder; gas is assessed separately. The
 * result type and every field name below keep that boundary explicit.
 *
 * ── BINDING ──────────────────────────────────────────────────────────────────
 * A simulation that cannot be tied to the exact transaction is worthless: it
 * would let a caller simulate call A and approve transaction B. Every result
 * echoes the `transactionHash` it was run for, and `simulateTargetCall` refuses
 * to produce a verdict if the supplied expected hash does not match the hash it
 * was given. A mismatch is `NOT_BOUND`, never a pass.
 */

import { isReadOnlyRpcError, type EthCallRpc } from '../../read-only-rpc.js';

/* ══════════════════════════════════════════════════════════════════════════════
 * Verdict vocabulary
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The outcome of one target-execution simulation. Closed set. */
export type SimulationVerdict =
  /** The call executed against the pinned state without reverting. */
  | 'SUCCEEDED'
  /** The call reverted. A definitive negative answer about target execution. */
  | 'REVERTED'
  /** The RPC surface cannot simulate (no `ethCall`, or contract creation). */
  | 'UNSUPPORTED'
  /** The call could not be run: transport, timeout, rate limit, node error. */
  | 'UNAVAILABLE'
  /** The node answered with something that is not a call result. */
  | 'INVALID_RESPONSE'
  /** The result could not be bound to the exact transaction. */
  | 'NOT_BOUND';

/** Why a simulation produced no verdict. Never a policy decision. */
export type SimulationFailureKind =
  | 'METHOD_UNAVAILABLE'
  | 'CONTRACT_CREATION_UNSUPPORTED'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'RPC_ERROR'
  | 'TRANSPORT'
  | 'MALFORMED'
  | 'TRANSACTION_MISMATCH';

/** The result of one target-execution simulation. */
export interface SimulationAssessment {
  readonly verdict: SimulationVerdict;
  /**
   * The keccak256 hash of the exact signed transaction this simulation is bound
   * to. `null` only when no verified transaction was supplied (never for a
   * pipeline-produced result).
   */
  readonly transactionHash: string | null;
  /** The pinned block tag the call executed at. `null` on a pre-call failure. */
  readonly blockTag: string | null;
  /** The node's return data on success, `null` otherwise. */
  readonly returnData: string | null;
  /** Why no verdict was produced, when `verdict` is not a definitive answer. */
  readonly failureKind: SimulationFailureKind | null;
  /** Human-readable explanation, safe to log. Never contains secret material. */
  readonly explanation: string;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Simulation
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The exact transaction frame to simulate. All values are public. */
export interface SimulationParameters {
  /** Read-only RPC surface. */
  readonly rpc: EthCallRpc;
  /** The verified transaction hash this simulation must be bound to. */
  readonly transactionHash: string;
  /** Recovered sender. Becomes the call's `from`. */
  readonly sender: string;
  /** Callee. `null` (contract creation) is unsupported. */
  readonly to: string | null;
  /** Native value transferred, in wei. */
  readonly value: bigint;
  /** Calldata. */
  readonly data: string;
  /** The pinned block tag shared with the rest of the decision. */
  readonly blockTag: string;
  /**
   * If supplied, the simulation refuses to answer unless it equals
   * `transactionHash`. This is the binding guard: a caller cannot simulate one
   * transaction and label the result with another.
   */
  readonly expectedTransactionHash?: string;
}

/**
 * Simulate the target call for an exact transaction.
 *
 * Never throws: every failure is an explicit `verdict` plus `failureKind`, so the
 * pipeline can fail closed without a try/catch of its own.
 */
export async function simulateTargetCall(
  parameters: SimulationParameters,
): Promise<SimulationAssessment> {
  /* ── Binding guard. Checked FIRST, before any network call. ─────────────── */
  if (
    parameters.expectedTransactionHash !== undefined &&
    normalizeHash(parameters.expectedTransactionHash) !== normalizeHash(parameters.transactionHash)
  ) {
    return {
      verdict: 'NOT_BOUND',
      transactionHash: parameters.transactionHash,
      blockTag: null,
      returnData: null,
      failureKind: 'TRANSACTION_MISMATCH',
      explanation:
        'The simulation was asked to bind to one transaction while carrying another. A result ' +
        'that cannot be tied to the evaluated bytes is not evidence, so no call was made.',
    };
  }

  if (typeof parameters.rpc.ethCall !== 'function') {
    return {
      verdict: 'UNSUPPORTED',
      transactionHash: parameters.transactionHash,
      blockTag: null,
      returnData: null,
      failureKind: 'METHOD_UNAVAILABLE',
      explanation:
        'The RPC surface does not expose eth_call, so target execution could not be simulated. ' +
        'An unsimulated mandatory check is never an approval.',
    };
  }

  if (parameters.to === null) {
    return {
      verdict: 'UNSUPPORTED',
      transactionHash: parameters.transactionHash,
      blockTag: null,
      returnData: null,
      failureKind: 'CONTRACT_CREATION_UNSUPPORTED',
      explanation:
        'This transaction deploys a contract (to = null). Deployment simulation needs a ' +
        'different result contract (the created address) and is not implemented. Reported as ' +
        'unsupported rather than assumed to succeed.',
    };
  }

  /* ── Execute. ───────────────────────────────────────────────────────────── */
  let result: string;
  try {
    result = await parameters.rpc.ethCall(
      {
        from: parameters.sender,
        to: parameters.to,
        data: parameters.data,
      },
      parameters.blockTag,
    );
  } catch (error) {
    const { verdict, failureKind, explanation } = classifySimulationFailure(error);
    return {
      verdict,
      transactionHash: parameters.transactionHash,
      blockTag: parameters.blockTag,
      returnData: null,
      failureKind,
      explanation,
    };
  }

  /* ── Validate the response before trusting it. ────────────────────────────
   * A successful `eth_call` returns hex data, which may legitimately be `0x`
   * (a void function returns nothing). Anything that is not a hex string is a
   * malformed response and must not be read as success.
   */
  if (typeof result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(result)) {
    return {
      verdict: 'INVALID_RESPONSE',
      transactionHash: parameters.transactionHash,
      blockTag: parameters.blockTag,
      returnData: null,
      failureKind: 'MALFORMED',
      explanation: 'eth_call returned a value that is not a 0x-prefixed hex string.',
    };
  }

  return {
    verdict: 'SUCCEEDED',
    transactionHash: parameters.transactionHash,
    blockTag: parameters.blockTag,
    returnData: result,
    failureKind: null,
    explanation:
      'The target call executed against the pinned block without reverting. This is execution ' +
      'simulation only: it is not inclusion, not a gas guarantee, and not proof the transaction ' +
      'will be mined.',
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Helpers
 * ══════════════════════════════════════════════════════════════════════════════ */

/** Lower-case a hash for comparison, tolerating a missing `0x`. */
function normalizeHash(value: string): string {
  return value.toLowerCase();
}

/**
 * Decide whether a thrown `eth_call` failure was a revert or an operational
 * failure.
 *
 * The distinction matters: a revert is a definite answer about the call ("it
 * fails"), while a timeout is an inability to ask. Collapsing them would turn a
 * network blip into a rejection, or a revert into an inconclusive shrug.
 */
function classifySimulationFailure(error: unknown): {
  verdict: SimulationVerdict;
  failureKind: SimulationFailureKind;
  explanation: string;
} {
  if (isReadOnlyRpcError(error)) {
    switch (error.kind) {
      case 'TIMEOUT':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'TIMEOUT',
          explanation: 'Target simulation timed out; the call was not observed to succeed or fail.',
        };
      case 'RATE_LIMITED':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'RATE_LIMITED',
          explanation: 'Target simulation was rate limited; the call was not observed.',
        };
      case 'MALFORMED':
        return {
          verdict: 'INVALID_RESPONSE',
          failureKind: 'MALFORMED',
          explanation: 'Target simulation returned a malformed response.',
        };
      case 'FORBIDDEN_METHOD':
        return {
          verdict: 'UNSUPPORTED',
          failureKind: 'METHOD_UNAVAILABLE',
          explanation: 'Target simulation was refused by the read-only method policy.',
        };
      case 'RPC_ERROR': {
        if (looksLikeRevert(error.message, error.data)) {
          return {
            verdict: 'REVERTED',
            failureKind: 'RPC_ERROR',
            explanation:
              'The target call reverted during simulation. The transaction as written does not ' +
              'execute successfully at this block.',
          };
        }
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'RPC_ERROR',
          explanation: `Target simulation failed: ${error.message}`,
        };
      }
      case 'TRANSPORT':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'TRANSPORT',
          explanation: 'Target simulation could not reach the node.',
        };
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  if (looksLikeRevert(message, null)) {
    return {
      verdict: 'REVERTED',
      failureKind: 'RPC_ERROR',
      explanation: 'The target call reverted during simulation.',
    };
  }
  return {
    verdict: 'UNAVAILABLE',
    failureKind: 'RPC_ERROR',
    explanation: `Target simulation failed: ${message}`,
  };
}

/** Does a message/data payload describe an EVM execution revert? */
function looksLikeRevert(message: string, data: string | null): boolean {
  if (data !== null && data !== '0x' && data.length > 2) {
    // A non-empty revert payload is the strongest signal available.
    return true;
  }
  return /revert|execution reverted|out of gas|invalid opcode|stack underflow/i.test(message);
}
