/**
 * Snapshot metadata assembly from recorded preflight reads.
 */

import type { BlockContext } from '../../read-only-rpc.js';
import type { PreflightReadRecord, SnapshotMetadata } from './types.js';

/* Snapshot assembly */

/** Compute snapshot metadata from what was ACTUALLY recorded. */
export function buildSnapshot(params: {
  reads: readonly PreflightReadRecord[];
  block: BlockContext;
  chainId: bigint | null;
  chainIdSource: 'node' | 'config' | 'unavailable';
  atomic: boolean;
  consistency: 'SINGLE_BLOCK' | 'MULTIPLE_BLOCKS' | 'NOT_GUARANTEED';
  missingBlockMetadata: boolean;
  notes: string[];
  previewBlock?: BlockContext | null;
}): SnapshotMetadata {
  const notes = [...params.notes];

  const observed = new Set<bigint>();
  if (params.block.number !== null) observed.add(params.block.number);
  if (params.previewBlock && params.previewBlock.number !== null) {
    observed.add(params.previewBlock.number);
  }

  const distinctBlocks = [...observed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // The headline consistency claim is derived, never passed in blind.
  let consistency: SnapshotMetadata['consistency'] = params.consistency;
  let atomic = params.atomic;

  if (distinctBlocks.length > 1) {
    consistency = 'MULTIPLE_BLOCKS';
    atomic = false;
    notes.push(
      `Related reads observed different blocks (${distinctBlocks.map((n) => n.toString()).join(', ')}). ` +
        'The snapshot is NON-ATOMIC: the preview and the state read did not describe the same moment.',
    );
  } else if (consistency === 'SINGLE_BLOCK' && distinctBlocks.length === 1) {
    notes.push(
      `All reads were pinned to block ${distinctBlocks[0]!.toString()}. A pinned block makes the ` +
        'reads internally consistent, but does NOT make the preview a guarantee of later sponsorship.',
    );
  }

  notes.push(
    'Sponsor quota and pause state can change between this preflight and any later submission. ' +
      'A preview is a simulation of one block, not a reservation.',
  );

  return {
    atomic,
    consistency,
    chainId: params.chainId,
    chainIdSource: params.chainIdSource,
    blockNumber: params.block.number,
    blockHash: params.block.hash,
    blockTimestamp: params.block.timestamp,
    distinctBlocks,
    reads: params.reads,
    missingBlockMetadata: params.missingBlockMetadata,
    notes,
  };
}
