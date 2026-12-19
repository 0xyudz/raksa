/**
 * ChallengeSponsor checkPayment preview (read-only, never willPay).
 */

import { encodeFunctionData } from 'viem';

import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';
import {
  CHALLENGE_SPONSOR_READ_ABI,
  classifyCheckPaymentResult,
  classifyRpcFailure,
  type SponsorProbeOutcome,
} from '../sponsor-intelligence.js';
import {
  isReadOnlyRpcError,
  pinBlock,
  type BlockContext,
  type EthCallRpc,
} from '../read-only-rpc.js';
import { resolveSponsorAddress } from './snapshot.js';

/* ────────────────────────────────────────────────────────────────────
 * willPay preview
 * ──────────────────────────────────────────────────────────────────── */

/** Inputs for a sponsorship preview. */
export interface WillPayPreviewInput {
  readonly rpc: EthCallRpc;
  readonly sponsor?: `0x${string}`;
  readonly sender: `0x${string}`;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  /**
   * Field 5 of the `PaymentContext` — the OFFICIAL `effectivePriorityFeePerGas`.
   *
   * For an EOA sender on Atlantic this is the signed `maxPriorityFeePerGas`
   * passed straight through, which is exactly what the official kit does. The
   * name is deliberate: it prevents a caller from believing they are choosing an
   * independent tip when the node treats the value as the effective fee.
   */
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: `0x${string}`;
  readonly value?: bigint;
  readonly data: `0x${string}`;
  readonly payerData?: `0x${string}`;
  readonly chainId?: bigint;
  /**
   * A block already pinned by the caller.
   *
   * The preview observes the same block as a preceding state read, enabling a
   * single-snapshot preflight. When omitted, the preview pins its own block.
   */
  readonly block?: BlockContext;
}

/**
 * Why a preview produced no decision.
 *
 * Surfaced as a separate field so a caller does not have to reverse-engineer
 * the reason from an outcome string. `METHOD_UNAVAILABLE` is a statement about
 * the contract (the selector is absent), not about the network.
 */
export type PreviewFailureKind =
  | 'METHOD_UNAVAILABLE'
  | 'MALFORMED'
  | 'REVERT'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'RPC_ERROR';

/** A completed preview, with full diagnostic context. */
export interface WillPayPreviewResult {
  readonly outcome: SponsorProbeOutcome;
  readonly sponsor: `0x${string}`;
  readonly sender: `0x${string}`;
  readonly to: `0x${string}`;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly value: bigint;
  readonly nonce: bigint;
  readonly block: BlockContext | null;
  /**
   * The transport/contract reason a preview produced no decision, or `null`
   * when the contract answered (approved or declined). Kept distinct from
   * `outcome` so `INCONCLUSIVE` can be split into operational causes
   * (`METHOD_UNAVAILABLE`, `RATE_LIMITED`, `TIMEOUT`) without changing the
   * outcome vocabulary.
   */
  readonly failureKind: PreviewFailureKind | null;
  /** Which contract function produced the decision. */
  readonly method: 'checkPayment';
  /** The exact calldata sent, for auditability. */
  readonly calldata: `0x${string}`;
  /**
   * Whether the call was executed against real state.
   *
   * Always `false`: an `eth_call` is a simulation. It proves nothing about
   * inclusion, and no caller may treat a preview as evidence a transaction was
   * mined.
   */
  readonly included: false;
}

/**
 * Preview what ChallengeSponsor would decide for a call, without signing.
 *
 * ── WHY `checkPayment` AND NOT `willPay` ────────────────────────────────────
 * `willPay` is NOT a view function: on approval it writes
 * `remainingBudgetWei[msg.sender]` and emits `QuotaReserved`. Calling it through
 * `eth_call` would simulate a state mutation. It also returns only a bare
 * `bool`, so a `false` gives no reason at all — an operator could not tell
 * "paused" from "insufficient budget" from "wrong target".
 *
 * `checkPayment` is `view`, returns `(decision, reserveWei, availableWei)`, and
 * is documented in the contract as the preview path that "preflight tools and
 * the starter kit use to explain a decline". It is the authoritative preview.
 *
 * ── WHY A REVERT IS NOT A DECLINE ──────────────────────────────────────────
 * `checkPayment` contains no `revert`. Every policy outcome is a returned enum
 * value. A revert therefore indicates a problem outside the policy logic, and is
 * classified `INCONCLUSIVE` with the raw diagnostic preserved.
 */
export async function previewWillPay(input: WillPayPreviewInput): Promise<WillPayPreviewResult> {
  const sponsor = resolveSponsorAddress(input.sponsor);
  const chainId = input.chainId ?? BigInt(PHAROS_ATLANTIC_CONFIG.chainId);
  const value = input.value ?? 0n;
  const payerData = input.payerData ?? '0x';

  const calldata = encodeCheckPayment({
    chainId,
    sender: input.sender,
    nonce: input.nonce,
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    to: input.to,
    value,
    data: input.data,
    payerData,
  });

  const base = {
    sponsor,
    sender: input.sender,
    to: input.to,
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    value,
    nonce: input.nonce,
    method: 'checkPayment' as const,
    calldata,
    included: false as const,
  };

  // Pin the block so the decision is attributable to a specific state, unless
  // the caller already pinned one for a shared preflight snapshot.
  let block: BlockContext;
  try {
    block = input.block ?? (await pinBlock(input.rpc));
  } catch (error) {
    return {
      ...base,
      block: null,
      failureKind: classifyPreviewFailure(error),
      outcome: classifyRpcFailure({ sponsor, error }),
    };
  }

  let result: string;
  try {
    result = await input.rpc.ethCall(
      // `from` is the recovered sender. `checkPayment` does not consult
      // `msg.sender`, but setting it makes the simulation faithful to the
      // transaction that would eventually be sent.
      { from: input.sender, to: sponsor, data: calldata },
      block.tag,
    );
  } catch (error) {
    return {
      ...base,
      block,
      failureKind: classifyPreviewFailure(error),
      outcome: classifyRpcFailure({ sponsor, error }),
    };
  }

  // `0x` from checkPayment means the selector is absent — not "approved".
  if (result === '0x' || result === '0x0') {
    return {
      ...base,
      block,
      failureKind: 'METHOD_UNAVAILABLE',
      outcome: {
        outcome: 'INCONCLUSIVE',
        evidence: false,
        message:
          'checkPayment returned no data; the function is not present at the sponsor address, ' +
          'so no decision can be attributed to it',
        sponsor,
      },
    };
  }

  return {
    ...base,
    block,
    // A contract that answered is never a "failure"; a payload we cannot decode
    // is. The distinction is recorded rather than left to the outcome string.
    failureKind: classifyPreviewOutcome(result as `0x${string}`),
    outcome: classifyCheckPaymentResult({ sponsor, blockNumber: block.number, result: result as `0x${string}` }),
  };
}

/**
 * Whether a non-empty `checkPayment` payload decoded into a real decision.
 *
 * Returns `null` when it did (approved or declined) and `'MALFORMED'` when the
 * bytes did not match `(uint8,uint256,uint256)`. Kept separate from the
 * classifier so the wire value and the interpretability of the wire value stay
 * distinguishable.
 */
function classifyPreviewOutcome(result: `0x${string}`): PreviewFailureKind | null {
  const probe = classifyCheckPaymentResult({ sponsor: '0x' as `0x${string}`, blockNumber: 0n, result });
  return probe.evidence === true ? null : 'MALFORMED';
}

/**
 * Split a preview failure into an operational kind.
 *
 * `INCONCLUSIVE` covers several distinct situations; preflight needs to report
 * why it could not decide, so this maps the transport's structured `kind` (or
 * the classified outcome) onto a closed set. It never upgrades a failure into a
 * decision.
 */
function classifyPreviewFailure(error: unknown): PreviewFailureKind {
  // Ask the shared classifier first: it is the ONE place that knows what a
  // revert looks like, and it maps a revert to INCONCLUSIVE.
  const outcome = classifyRpcFailure({ sponsor: '0x' as `0x${string}`, error });

  switch (outcome.outcome) {
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'INCONCLUSIVE':
      // A revert: the contract was reached but its execution did not complete.
      // Distinct from a decode failure, and never a policy decline.
      return 'REVERT';
    default:
      break;
  }

  // Not a revert/timeout/rate limit: fall back to the transport's own kind so a
  // malformed response is not mistaken for an unavailable endpoint.
  if (isReadOnlyRpcError(error) && error.kind === 'MALFORMED') return 'MALFORMED';
  return 'RPC_ERROR';
}

/**
 * Encode the `checkPayment` calldata.
 *
 * Uses the verified ABI components from `sponsor-intelligence.ts`, so the
 * selector and tuple layout are derived from the ABI rather than hand-built.
 * Field 5 is passed under its official name and is NOT reinterpreted here.
 */
function encodeCheckPayment(input: {
  readonly chainId: bigint;
  readonly sender: `0x${string}`;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: `0x${string}`;
  readonly value: bigint;
  readonly data: `0x${string}`;
  readonly payerData: `0x${string}`;
}): `0x${string}` {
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
        payerData: input.payerData,
      },
    ],
  });
}
