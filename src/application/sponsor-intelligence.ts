/**
 * RAKSA read-only sponsor integration boundary.
 *
 * Defines the outcome vocabulary and pure read paths needed to answer whether
 * a sponsor would pay for a transaction, without signing, broadcasting, or
 * mutating anything. A sponsor decline and a transport failure are distinct
 * facts: a failed read is never evidence about the sponsor.
 *
 * ABI fragments are taken from the official kit v0.20.0
 * (`contracts/ChallengeSponsor.sol`, `lib/forensics.mjs`).
 */

import type { SponsorRole } from './sponsor-roles.js';
import { isRateLimitSignal } from './read-only-rpc.js';

/**
 * The sponsor's decision, as returned by the contract.
 *
 * `UNKNOWN_DECISION` is used when the contract returns an unrecognised decision
 * index — it is deliberately NOT mapped to a decline.
 */
export type SponsorDecision =
  | 'APPROVED'
  | 'SPONSOR_DECLINED'
  | 'UNKNOWN_DECISION';

/**
 * A single classified read-only outcome.
 *
 * `evidence` is `true` only when the contract actually answered. Any transport
 * or timeout outcome carries `evidence: false`, which lets callers assert on it.
 */
export type SponsorProbeOutcome =
  | {
      readonly outcome: 'APPROVED' | 'SPONSOR_DECLINED';
      readonly evidence: true;
      readonly decision: SponsorDecision;
      /** Raw decision index as returned by the contract, when available. */
      readonly decisionIndex: number | null;
      /** Reason label from the ChallengeSponsor decision enum, when known. */
      readonly reason: string | null;
      /** Upfront reserve in wei, when the contract reported one. */
      readonly reserveWei: bigint | null;
      /**
       * Budget available to the sender BEFORE the reserve is deducted.
       *
       * `checkPayment` returns `(decision, reserveWei, availableWei)`, where
       * the third slot is `remainingBudgetWei[ctx.sender]` at entry, not what
       * would remain afterwards.
       */
      readonly availableWei: bigint | null;
      /**
       * Budget that WOULD remain after this call reserves its fee.
       *
       * Derived (`availableWei - reserveWei` on approval, `availableWei` on a
       * decline, since a decline reserves nothing). `null` only when the
       * contract did not report the inputs. Derived locally so the wire value is
       * never misreported as post-call state.
       */
      readonly remainingWeiAfterReserveWei: bigint | null;
      readonly blockNumber: bigint;
      readonly sponsor: `0x${string}`;
    }
  | {
      readonly outcome: 'RPC_ERROR';
      readonly evidence: false;
      readonly message: string;
      readonly code: number | null;
      readonly sponsor: `0x${string}`;
    }
  | {
      /**
       * The endpoint refused for capacity reasons.
       *
       * Kept as its own outcome because the sponsor was never asked, so there is
       * no evidence about the sponsor.
       */
      readonly outcome: 'RATE_LIMITED';
      readonly evidence: false;
      readonly message: string;
      readonly code: number | null;
      readonly sponsor: `0x${string}`;
    }
  | {
      readonly outcome: 'TIMEOUT';
      readonly evidence: false;
      readonly message: string;
      readonly sponsor: `0x${string}`;
    }
  | {
      readonly outcome: 'INCONCLUSIVE';
      readonly evidence: false;
      readonly message: string;
      readonly sponsor: `0x${string}`;
    };

/**
 * Why a transaction never reached inclusion.
 *
 * Kept separate from {@link SponsorDecision} because a node-level rejection is
 * NOT the sponsor refusing to pay.
 */
export type PreInclusionRejection =
  | 'REJECTED_BEFORE_INCLUSION'
  | 'INSUFFICIENT_FUNDS'
  | 'NONCE_TOO_LOW'
  | 'GAS_PRICE_TOO_LOW'
  | 'SPONSOR_BELOW_WATER_LEVEL'
  | 'SPONSOR_GASPRICE_TOO_HIGH'
  | 'SPONSOR_WITHDRAW_PENDING'
  | 'PAYER_AUTH_MISSING'
  | 'DECODE_FAILED'
  | 'UNKNOWN';

/** Convenience: does this outcome count as evidence about the sponsor? */
export function isSponsorEvidence(
  outcome: SponsorProbeOutcome,
): outcome is Extract<SponsorProbeOutcome, { evidence: true }> {
  return outcome.evidence === true;
}

/**
 * True when the outcome is a transport-level failure rather than a decision.
 *
 * Callers MUST use this before drawing any conclusion about a sponsor.
 */
export function isTransportFailure(outcome: SponsorProbeOutcome): boolean {
  return (
    outcome.outcome === 'RPC_ERROR' ||
    outcome.outcome === 'TIMEOUT' ||
    outcome.outcome === 'RATE_LIMITED'
  );
}

/**
 * `ChallengeSponsor.Decision` in declaration order.
 *
 * Source: `contracts/ChallengeSponsor.sol`. Index 0 is `Approved`; the rest are
 * decline reasons.
 */
export const CHALLENGE_DECISIONS = Object.freeze([
  'Approved',
  'Paused',
  'WrongChain',
  'SenderMismatch',
  'NotSingleCall',
  'WrongTarget',
  'NonZeroValue',
  'WrongSelector',
  'GasLimitTooHigh',
  'InsufficientBudget',
] as const);

/** Map a raw decision index to a label, or `null` when out of range. */
export function decisionLabel(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= CHALLENGE_DECISIONS.length) {
    return null;
  }
  return CHALLENGE_DECISIONS[index] ?? null;
}

/**
 * `PaymentContext` ABI components, in official field order.
 *
 * Field 5 is `effectivePriorityFeePerGas` — the OFFICIAL name. RAKSA's frozen
 * protocol module calls the same position `maxPriorityFeePerGas`. The ABI type
 * is identical, so the selector and the wire encoding are unaffected; only the
 * application-level meaning differs. See `field5-semantics.ts`.
 */
export const PAYMENT_CONTEXT_COMPONENTS = [
  { name: 'chainId', type: 'uint256' },
  { name: 'sender', type: 'address' },
  { name: 'nonce', type: 'uint64' },
  { name: 'gasLimit', type: 'uint64' },
  { name: 'maxFeePerGas', type: 'uint256' },
  { name: 'effectivePriorityFeePerGas', type: 'uint256' },
  {
    name: 'calls',
    type: 'tuple[]',
    components: [
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
  },
  { name: 'payerData', type: 'bytes' },
] as const;

/** Human-readable signature fragment for the context tuple (docs/assertions). */
export const PAYMENT_CONTEXT_TUPLE =
  'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, ' +
  'uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, ' +
  'tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';

/** `willPay(PaymentContext)` function selector. */
export const WILLPAY_SELECTOR = '0x1e0cf379' as const;

/**
 * Minimal ABI for the read-only ChallengeSponsor surface.
 *
 * `checkPayment` is a `view` preview of the decision `willPay` would make. It
 * does not mutate state, so it is safe to call from an unprivileged context and
 * does not consume quota.
 */
export const CHALLENGE_SPONSOR_READ_ABI = Object.freeze([
  {
    type: 'function',
    name: 'remainingBudgetWei',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'granted',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'paused',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'allowedTarget',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'allowedSelector',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes4' }],
  },
  {
    type: 'function',
    name: 'maxGasLimitPerTx',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'vaultStatus',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'lockedWei', type: 'uint256' },
      { name: 'maxGasPriceWei', type: 'uint256' },
      { name: 'pendingExitWei', type: 'uint256' },
      { name: 'exitReadyBlock', type: 'uint256' },
    ],
  },
  {
    type: 'function',
    name: 'checkPayment',
    stateMutability: 'view',
    inputs: [{ name: 'ctx', type: 'tuple', components: PAYMENT_CONTEXT_COMPONENTS }],
    outputs: [
      { name: 'decision', type: 'uint8' },
      { name: 'reserveWei', type: 'uint256' },
      { name: 'remainingWei', type: 'uint256' },
    ],
  },
] as const);

/* ────────────────────────────────────────────────────────────────────
 * Request construction (pure — no I/O)
 * ──────────────────────────────────────────────────────────────────── */

/** A sponsor's read-only question about one prospective sponsored call. */
export interface SponsorQuotaQuery {
  readonly sponsor: `0x${string}`;
  readonly role: SponsorRole;
  /** Public account address whose budget is being read. */
  readonly account: `0x${string}`;
}

/** The context fields needed to preview a ChallengeSponsor decision. */
export interface PaymentPreviewInput {
  readonly chainId: bigint;
  readonly sender: `0x${string}`;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  /**
   * The value placed in field 5 of the PaymentContext.
   *
   * Official name: `effectivePriorityFeePerGas`. For an EOA sender on Atlantic
   * the kit passes the transaction's `maxPriorityFeePerGas` here.
   */
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: `0x${string}`;
  readonly value: bigint;
  readonly data: `0x${string}`;
  readonly payerData?: `0x${string}`;
}

/**
 * Build the `checkPayment` call data for a prospective sponsored call.
 *
 * Pure function: encodes arguments only. The caller decides whether to send it.
 */
export function encodeCheckPaymentData(input: PaymentPreviewInput): `0x${string}` {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'checkPayment',
    args: [
      {
        chainId: input.chainId,
        sender: input.sender,
        nonce: input.nonce,
        gasLimit: input.gasLimit,
        maxFeePerGas: input.maxFeePerGas,
        effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
        calls: [{ to: input.to, value: input.value, data: input.data }],
        payerData: input.payerData ?? '0x',
      },
    ],
  });
}

/** Build the `remainingBudgetWei` call data. */
export function encodeRemainingBudgetData(account: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'remainingBudgetWei',
    args: [account],
  });
}

/** Build the `granted` call data. */
export function encodeGrantedData(account: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName: 'granted',
    args: [account],
  });
}

/**
 * Classify a raw `checkPayment` return value into a probe outcome.
 *
 * The caller supplies the raw hex result and the block it was pinned to. This
 * function performs no I/O and never invents a decision: an unrecognised index
 * becomes `UNKNOWN_DECISION` with `evidence: true` (the contract DID answer),
 * which is different from a transport failure.
 */
export function classifyCheckPaymentResult(params: {
  readonly sponsor: `0x${string}`;
  readonly blockNumber: bigint;
  readonly result: `0x${string}`;
}): SponsorProbeOutcome {
  const { sponsor, blockNumber, result } = params;

  if (typeof result !== 'string' || !result.startsWith('0x') || result.length < 2) {
    return {
      outcome: 'INCONCLUSIVE',
      evidence: false,
      message: 'checkPayment returned a non-hex result',
      sponsor,
    };
  }

  let decoded: readonly [number, bigint, bigint];
  try {
    decoded = decodeFunctionResult({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName: 'checkPayment',
      data: result,
    }) as unknown as readonly [number, bigint, bigint];
  } catch {
    return {
      outcome: 'INCONCLUSIVE',
      evidence: false,
      message: 'checkPayment return data did not match (uint8,uint256,uint256)',
      sponsor,
    };
  }

  const decisionIndex = Number(decoded[0]);
  const reserveWei = decoded[1];
  const availableWei = decoded[2];
  const reason = decisionLabel(decisionIndex);

  if (decisionIndex === 0) {
    return {
      outcome: 'APPROVED',
      evidence: true,
      decision: 'APPROVED',
      decisionIndex,
      reason,
      reserveWei,
      availableWei,
      remainingWeiAfterReserveWei: availableWei - reserveWei,
      blockNumber,
      sponsor,
    };
  }

  // A known decline index is a real policy decision. An unknown index is still
  // evidence (the contract answered) but must not be silently read as a decline.
  return {
    outcome: 'SPONSOR_DECLINED',
    evidence: true,
    decision: reason === null ? 'UNKNOWN_DECISION' : 'SPONSOR_DECLINED',
    decisionIndex,
    reason,
    reserveWei,
    availableWei,
    // A decline reserves nothing, so the post-reserve figure is the budget
    // itself. Reported explicitly rather than left for the caller to infer.
    remainingWeiAfterReserveWei: availableWei,
    blockNumber,
    sponsor,
  };
}

/**
 * Map a thrown RPC/transport error into a classified non-evidence outcome.
 *
 * Keeps a flaky endpoint from masquerading as a sponsor decline. Timeouts and
 * rate limits are separated from other transport errors for operational clarity.
 *
 * A revert is reported as `INCONCLUSIVE`, never `SPONSOR_DECLINED`:
 * ChallengeSponsor policy outcomes are return values, not reverts, so a revert
 * indicates something outside the policy logic. Raw revert data is preserved
 * for diagnosis.
 */
export function classifyRpcFailure(params: {
  readonly sponsor: `0x${string}`;
  readonly error: unknown;
}): SponsorProbeOutcome {
  const { sponsor, error } = params;

  // Prefer the structured failure kind when the caller passed a
  // ReadOnlyRpcError, so classification does not depend on message text.
  const structuredKind =
    typeof error === 'object' && error !== null && 'kind' in error
      ? String((error as { kind: unknown }).kind)
      : null;

  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown RPC failure';

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? (() => {
          const raw = (error as { code: unknown }).code;
          return typeof raw === 'number' ? raw : null;
        })()
      : null;

  const data =
    typeof error === 'object' && error !== null && 'data' in error
      ? (() => {
          const raw = (error as { data: unknown }).data;
          return typeof raw === 'string' ? raw : null;
        })()
      : null;

  if (structuredKind === 'RATE_LIMITED' || isRateLimitSignal(code, message)) {
    return { outcome: 'RATE_LIMITED', evidence: false, message, code, sponsor };
  }

  if (structuredKind === 'TIMEOUT' || isTimeoutMessage(message, code)) {
    return { outcome: 'TIMEOUT', evidence: false, message, sponsor };
  }

  // A revert is an execution outcome we cannot interpret as a policy decision.
  if (structuredKind === 'RPC_ERROR' && isRevertSignal(message, code, data)) {
    return {
      outcome: 'INCONCLUSIVE',
      evidence: false,
      message: `EVM execution did not complete; raw revert preserved: ${message}`,
      sponsor,
    };
  }

  if (isRevertSignal(message, code, data)) {
    return {
      outcome: 'INCONCLUSIVE',
      evidence: false,
      message: `EVM execution did not complete; raw revert preserved: ${message}`,
      sponsor,
    };
  }

  return { outcome: 'RPC_ERROR', evidence: false, message, code, sponsor };
}

/** Detect a timeout without relying on a single library's wording. */
function isTimeoutMessage(message: string, code: number | null): boolean {
  if (code === -32000 && /timeout/i.test(message)) return true;
  return /timeout|timed out|aborted|ETIMEDOUT|ECONNRESET/i.test(message);
}

/**
 * Detect an EVM execution revert.
 *
 * Matches the node phrasings ("execution reverted", "revert", "invalid opcode",
 * "out of gas") and the presence of a revert selector in `error.data`. This is
 * used only to route the failure to `INCONCLUSIVE`; it never produces a decline.
 */
function isRevertSignal(message: string, code: number | null, data: string | null): boolean {
  if (/execution reverted|revert|invalid opcode|out of gas|vm execution error/i.test(message)) {
    return true;
  }
  // Standard Error(string) selector and Panic(uint256) selector.
  if (typeof data === 'string' && (data.startsWith('0x08c379a0') || data.startsWith('0x4e487b71'))) {
    return true;
  }
  // A node-reported execution failure with no result is treated as a revert-like
  // failure rather than a decision, but only for the classic execution code.
  return code === 3;
}

/* viem imports kept at the bottom so the file reads top-down. */
import { decodeFunctionResult, encodeFunctionData } from 'viem';
