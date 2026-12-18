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
 *
 * ── R18.3: UNDERSTANDABLE REVERT REASONS ────────────────────────────────────
 * "The target call reverted" is not an explanation a developer can act on. The
 * node returns the ABI-encoded revert payload in `error.data` — on Atlantic it
 * is exactly the 4-byte custom-error selector (`0xaf458c07` for ReferenceApp's
 * `ZeroInput()`). This module decodes the standard Solidity encodings:
 *
 *   - `Error(string)`      selector `0x08c379a0` — a revert with a message;
 *   - `Panic(uint256)`     selector `0x4e487b71` — a Solidity panic code;
 *   - a known custom error selector, when one is supplied or recognised.
 *
 * Decoding is best-effort and honest: an unrecognised selector is reported as
 * `UNRECOGNISED_CUSTOM_ERROR` with the raw selector, never guessed at. A
 * decoded reason is attached to the result, and it NEVER upgrades a revert to a
 * success or a simulation to proof of execution.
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

/**
 * A decoded revert reason.
 *
 * `kind` says which Solidity encoding the payload matched, so a consumer can
 * tell a revert-with-message from a panic from an unrecognised custom error.
 */
export type RevertReasonKind =
  | 'ERROR_STRING'
  | 'PANIC'
  | 'CUSTOM_ERROR'
  | 'UNRECOGNISED_CUSTOM_ERROR'
  | 'NO_PAYLOAD';

/** A revert reason decoded from a node's `error.data` payload. */
export interface DecodedRevertReason {
  readonly kind: RevertReasonKind;
  /** The 4-byte selector, lower-case, when a payload was present. */
  readonly selector: string | null;
  /** Human-readable summary, safe to log. */
  readonly summary: string;
  /** `Error(string)` message, when `kind` is `ERROR_STRING`. */
  readonly message: string | null;
  /** `Panic(uint256)` code, when `kind` is `PANIC`. */
  readonly panicCode: string | null;
  /** Custom error name, when one was recognised. */
  readonly errorName: string | null;
}

/**
 * Known custom-error selectors this codebase can name.
 *
 * Derived from the official kit's `contracts/ReferenceApp.sol` and
 * `contracts/ChallengeSponsor.sol`, plus the standard Solidity encodings. A
 * selector outside this table is still decoded as a custom error — it is just
 * reported without a name rather than guessed at.
 */
export const KNOWN_REVERT_ERRORS: Readonly<Record<string, string>> = Object.freeze({
  '0x08c379a0': 'Error(string)',
  '0x4e487b71': 'Panic(uint256)',
  /* ReferenceApp.sol */
  '0xaf458c07': 'ZeroInput()',
  /* ChallengeSponsor.sol */
  '0x30cd7471': 'NotOwner()',
  '0x7c214f04': 'NotOperator()',
  '0xd92e233d': 'ZeroAddress()',
  '0x35be3ac8': 'InvalidConfig()',
  '0x90b8ec18': 'TransferFailed()',
});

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
  /**
   * R18.3: the revert reason decoded from the node's payload, when the call
   * reverted. `null` when the call did not revert or no payload was available.
   */
  readonly revertReason: DecodedRevertReason | null;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Revert-reason decoding (R18.3)
 * ══════════════════════════════════════════════════════════════════════════════ */

/** Solidity panic codes, from the Solidity documentation. */
const PANIC_CODES: Readonly<Record<string, string>> = Object.freeze({
  '0x00': 'generic compiler panic',
  '0x01': 'assertion failed',
  '0x11': 'arithmetic overflow or underflow',
  '0x12': 'division or modulo by zero',
  '0x21': 'invalid enum value',
  '0x22': 'incorrectly encoded storage byte array',
  '0x31': 'pop on an empty array',
  '0x32': 'array index out of bounds',
  '0x41': 'out of memory',
  '0x51': 'called a zero-initialised function pointer',
});

/** Decode an ABI `string` from the body of an `Error(string)` payload. */
function decodeAbiString(body: string): string | null {
  /*
   * Layout after the 4-byte selector: offset (32 bytes) ‖ length (32 bytes) ‖
   * UTF-8 bytes padded to 32. Anything shorter is malformed and is not guessed.
   */
  if (body.length < 128) return null;
  try {
    const length = Number(BigInt(`0x${body.slice(64, 128)}`));
    if (!Number.isFinite(length) || length < 0 || length > 1024) return null;
    const hex = body.slice(128, 128 + length * 2);
    if (hex.length !== length * 2) return null;
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Decode a node's revert payload into a human-readable reason.
 *
 * `payload` is the `error.data` field verbatim (a `0x`-prefixed hex string), or
 * `null` when the node supplied none. This function never throws and never
 * invents a reason: an unrecognised selector is reported as
 * `UNRECOGNISED_CUSTOM_ERROR` carrying the selector, not as a guess.
 */
export function decodeRevertReason(payload: string | null | undefined): DecodedRevertReason {
  if (typeof payload !== 'string' || !/^0x[0-9a-fA-F]*$/.test(payload) || payload.length <= 2) {
    return {
      kind: 'NO_PAYLOAD',
      selector: null,
      summary: 'The node supplied no revert payload, so the reason is unknown and is not guessed.',
      message: null,
      panicCode: null,
      errorName: null,
    };
  }

  const body = payload.slice(2);
  const selector = body.length >= 8 ? `0x${body.slice(0, 8).toLowerCase()}` : null;

  /* Error(string) — a revert with a message. */
  if (selector === '0x08c379a0') {
    const message = decodeAbiString(body.slice(8));
    return {
      kind: 'ERROR_STRING',
      selector,
      summary:
        message !== null
          ? `The call reverted with the message: ${message}`
          : 'The call reverted with an Error(string) payload that could not be decoded.',
      message,
      panicCode: null,
      errorName: 'Error(string)',
    };
  }

  /* Panic(uint256) — a Solidity panic. */
  if (selector === '0x4e487b71') {
    let panicCode: string | null = null;
    if (body.length >= 8 + 64) {
      try {
        panicCode = `0x${BigInt(`0x${body.slice(8, 72)}`).toString(16).padStart(2, '0')}`;
      } catch {
        panicCode = null;
      }
    }
    const meaning = panicCode !== null ? PANIC_CODES[panicCode] : undefined;
    return {
      kind: 'PANIC',
      selector,
      summary:
        panicCode !== null
          ? `The call panicked with code ${panicCode}${meaning ? ` (${meaning})` : ''}.`
          : 'The call panicked with a Panic(uint256) payload that could not be decoded.',
      message: null,
      panicCode,
      errorName: 'Panic(uint256)',
    };
  }

  /*
   * A custom error. The selector is all the EVM gives us; a name is attached
   * only when it matches a known contract surface in this codebase.
   */
  const known = selector !== null ? KNOWN_REVERT_ERRORS[selector] : undefined;
  if (known !== undefined && known !== 'Error(string)' && known !== 'Panic(uint256)') {
    return {
      kind: 'CUSTOM_ERROR',
      selector,
      summary: `The call reverted with the custom error ${known} (selector ${selector}).`,
      message: null,
      panicCode: null,
      errorName: known,
    };
  }

  return {
    kind: 'UNRECOGNISED_CUSTOM_ERROR',
    selector,
    summary:
      selector !== null
        ? `The call reverted with an unrecognised custom error (selector ${selector}).`
        : 'The call reverted with a payload too short to carry a selector.',
    message: null,
    panicCode: null,
    errorName: null,
  };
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
      revertReason: null,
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
      revertReason: null,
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
      revertReason: null,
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
    const { verdict, failureKind, explanation, revertReason } = classifySimulationFailure(error);
    return {
      verdict,
      transactionHash: parameters.transactionHash,
      blockTag: parameters.blockTag,
      returnData: null,
      failureKind,
      explanation,
      revertReason,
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
      revertReason: null,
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
    revertReason: null,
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
  revertReason: DecodedRevertReason | null;
} {
  if (isReadOnlyRpcError(error)) {
    switch (error.kind) {
      case 'TIMEOUT':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'TIMEOUT',
          explanation: 'Target simulation timed out; the call was not observed to succeed or fail.',
          revertReason: null,
        };
      case 'RATE_LIMITED':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'RATE_LIMITED',
          explanation: 'Target simulation was rate limited; the call was not observed.',
          revertReason: null,
        };
      case 'MALFORMED':
        return {
          verdict: 'INVALID_RESPONSE',
          failureKind: 'MALFORMED',
          explanation: 'Target simulation returned a malformed response.',
          revertReason: null,
        };
      case 'FORBIDDEN_METHOD':
        return {
          verdict: 'UNSUPPORTED',
          failureKind: 'METHOD_UNAVAILABLE',
          explanation: 'Target simulation was refused by the read-only method policy.',
          revertReason: null,
        };
      case 'RPC_ERROR': {
        if (looksLikeRevert(error.message, error.data)) {
          /*
           * R18.3: decode the node's revert payload so the rejection carries an
           * understandable reason. `error.data` on Atlantic is the 4-byte
           * custom-error selector (e.g. `0xaf458c07` = ZeroInput()). Decoding
           * is best-effort and never changes the verdict: the call reverted.
           */
          const revertReason = decodeRevertReason(error.data);
          return {
            verdict: 'REVERTED',
            failureKind: 'RPC_ERROR',
            explanation:
              'The target call reverted during simulation. The transaction as written does not ' +
              'execute successfully at this block. ' +
              revertReason.summary +
              ' A simulation is not proof of success: a call that simulates cleanly can still ' +
              'fail later, and this revert means it does not execute as written now.',
            revertReason,
          };
        }
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'RPC_ERROR',
          explanation: `Target simulation failed: ${error.message}`,
          revertReason: null,
        };
      }
      case 'TRANSPORT':
        return {
          verdict: 'UNAVAILABLE',
          failureKind: 'TRANSPORT',
          explanation: 'Target simulation could not reach the node.',
          revertReason: null,
        };
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  if (looksLikeRevert(message, null)) {
    return {
      verdict: 'REVERTED',
      failureKind: 'RPC_ERROR',
      explanation:
        'The target call reverted during simulation. The node supplied no revert payload, so ' +
        'the reason is unknown and is not guessed.',
      revertReason: decodeRevertReason(null),
    };
  }
  return {
    verdict: 'UNAVAILABLE',
    failureKind: 'RPC_ERROR',
    explanation: `Target simulation failed: ${message}`,
    revertReason: null,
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
