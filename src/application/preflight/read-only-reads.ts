/**
 * Read-only chain observations used by the draft assessment and receipt
 * inspection endpoints.
 *
 * Reads use only `EthCallRpc` methods. Failures are returned as explicit
 * reasons so unavailable observations are never reported as passing values.
 */

import {
  parsePharsToWei,
  type DraftChainFacts,
} from '../native-transfer-draft.js';
import {
  isReadOnlyRpcError,
  parseQuantity,
  pinBlock,
  type EthCallRpc,
} from '../read-only-rpc.js';
import type { SenderBalanceObservation } from '../receipt-summary.js';

/** Bounded, leak-free failure text (kind only, never a stack). */
function readFailureText(error: unknown): string {
  if (isReadOnlyRpcError(error)) return error.kind.toLowerCase().replace(/_/g, ' ');
  return 'transport failure';
}

/**
 * Gather the optional chain facts used by a draft assessment. A failed read
 * becomes `null` plus a reason; reads share one pinned block when pinning
 * succeeds.
 */
export async function gatherDraftFacts(
  rpc: EthCallRpc,
  input: { readonly from: string; readonly to: string; readonly amountPhars: string },
): Promise<DraftChainFacts> {
  let observedChainId: string | null = null;
  let balanceWei: bigint | null = null;
  let balanceFailure: string | null = null;
  let estimateGas: bigint | null = null;
  let estimateFailure: string | null = null;
  let blockTag: string | null = null;

  try {
    if (typeof rpc.getChainId === 'function') {
      const raw = await rpc.getChainId();
      observedChainId = parseQuantity(raw, 'eth_chainId').toString();
    }
  } catch (error) {
    observedChainId = null;
  }

  try {
    const pinned = await pinBlock(rpc);
    blockTag = pinned.tag;
  } catch {
    blockTag = null;
  }
  const tag = blockTag ?? 'latest';

  try {
    if (typeof rpc.getBalance !== 'function') throw new Error('balance read unsupported');
    const raw = await rpc.getBalance(input.from, tag);
    balanceWei = parseQuantity(raw, 'eth_getBalance');
  } catch (error) {
    balanceFailure = readFailureText(error);
  }

  const parsed = parsePharsToWei(input.amountPhars);
  if (!parsed.ok || parsed.wei === 0n) {
    estimateFailure = 'amount is not a positive parseable value, so no estimate was attempted';
  } else {
    try {
      if (typeof rpc.estimateGas !== 'function') throw new Error('estimate unsupported');
      const raw = await rpc.estimateGas(
        {
          from: input.from,
          to: input.to,
          data: '0x',
          value: `0x${parsed.wei.toString(16)}`,
        },
        tag,
      );
      estimateGas = parseQuantity(raw, 'eth_estimateGas');
    } catch (error) {
      estimateFailure = readFailureText(error);
    }
  }

  return {
    liveAvailable: true,
    observedChainId,
    balanceWei,
    balanceFailure,
    estimateGas,
    estimateFailure,
    blockTag,
  };
}

/**
 * Read the sender's balance immediately before and after the receipt's block.
 * The balance delta is fee-attribution evidence; the receipt's `payer` field
 * alone does not establish who paid. Both calls are pinned reads on the
 * allowlist, and failures are returned as explicit reasons.
 */
export async function readSenderBalanceAcrossBlock(
  rpc: EthCallRpc,
  sender: string,
  blockNumber: bigint,
): Promise<{
  readonly observation: SenderBalanceObservation | null;
  readonly failure: string | null;
}> {
  if (typeof rpc.getBalance !== 'function') {
    return { observation: null, failure: 'this transport has no eth_getBalance' };
  }
  if (blockNumber === 0n) {
    return { observation: null, failure: 'the receipt is in genesis; there is no prior block to read' };
  }

  const beforeTag = `0x${(blockNumber - 1n).toString(16)}`;
  const afterTag = `0x${blockNumber.toString(16)}`;
  try {
    const beforeRaw = await rpc.getBalance(sender, beforeTag);
    const afterRaw = await rpc.getBalance(sender, afterTag);
    const before = parseQuantity(beforeRaw, 'eth_getBalance');
    const after = parseQuantity(afterRaw, 'eth_getBalance');
    return {
      observation: {
        address: sender,
        blockNumberBefore: (blockNumber - 1n).toString(),
        blockNumberAfter: blockNumber.toString(),
        balanceBeforeWei: before.toString(),
        balanceAfterWei: after.toString(),
        deltaWei: (after - before).toString(),
      },
      failure: null,
    };
  } catch (error) {
    return { observation: null, failure: readFailureText(error) };
  }
}
