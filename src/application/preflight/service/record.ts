/**
 * Read-only RPC recording wrapper and block-tag parsing.
 */

import { parseQuantity } from '../../read-only-rpc.js';
import type { EthCallRpc } from '../../read-only-rpc.js';
import { WILLPAY_SELECTOR } from '../../sponsor-intelligence.js';
import type { PreflightReadRecord, PreflightStageName } from './types.js';

/* Read recording */

/**
 * Wrap an {@link EthCallRpc} so every read is recorded with its block tag.
 *
 * This is what makes `snapshot.reads` an OBSERVATION rather than a claim. It
 * also refuses, structurally, to record a `willPay` call: the preflight must
 * never issue one, and if a future change did, the assertion would fire.
 */
export function recordingRpc(rpc: EthCallRpc, reads: PreflightReadRecord[], stage: PreflightStageName): EthCallRpc {
  return {
    async ethCall(call, blockTag) {
      const label = `${call.to.toLowerCase()}:${call.data.slice(0, 10)}`;
      if (call.data.startsWith(WILLPAY_SELECTOR)) {
        throw new Error(
          'R8 preflight invariant violated: willPay must never be called (it reserves quota).',
        );
      }
      try {
        const result = await rpc.ethCall(call, blockTag);
        reads.push({
          stage,
          method: label,
          blockTag,
          blockNumber: parseQuantitySafe(blockTag),
          status: 'OK',
        });
        return result;
      } catch (error) {
        reads.push({
          stage,
          method: label,
          blockTag,
          blockNumber: parseQuantitySafe(blockTag),
          status: 'FAILED',
        });
        throw error;
      }
    },
    getCode: (address) => rpc.getCode(address),
    getBlockByNumber: (tag) => rpc.getBlockByNumber(tag),
    getBlockNumber: () => rpc.getBlockNumber(),
    ...(rpc.getChainId ? { getChainId: () => rpc.getChainId!() } : {}),
  };
}

/** Parse a block tag to a number, tolerating `latest`/`pending` (→ null). */
function parseQuantitySafe(tag: string): bigint | null {
  try {
    return parseQuantity(tag, 'blockTag');
  } catch {
    return null;
  }
}
