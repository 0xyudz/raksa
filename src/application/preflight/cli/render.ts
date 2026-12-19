/**
 * Preflight CLI result renderers.
 */

import type { UnifiedPreflightResult } from '../unified.js';

// Rendering

/** Render a unified result as JSON, with bigints made JSON-safe. */
export function serializeUnifiedResult(result: UnifiedPreflightResult): string {
  return JSON.stringify(
    result,
    (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}

/** Render a unified result for a human. */
export function renderUnifiedResult(result: UnifiedPreflightResult): string {
  const lines: string[] = [];
  lines.push(`Outcome   : ${result.outcome}`);
  lines.push(`Reason    : ${result.reasonCode}`);
  lines.push(`Detail    : ${result.reason}`);
  lines.push('');
  lines.push('Checks:');
  for (const check of result.checks) {
    const mandatory = check.mandatory ? '' : ' (advisory)';
    lines.push(`  ${check.name.padEnd(20)} ${check.status}${mandatory}`);
    if (check.detail) lines.push(`    ${check.detail}`);
  }

  if (result.evidence !== null) {
    lines.push('');
    lines.push('Evidence:');
    lines.push(`  sender          : ${result.evidence.sender}`);
    lines.push(`  payer           : ${result.evidence.payer}`);
    lines.push(`  chainId         : ${result.evidence.chainId}`);
    lines.push(`  transactionHash : ${result.evidence.transactionHash}`);
    lines.push(`  block           : ${result.evidence.blockNumber ?? '(not pinned)'}`);
    lines.push(`  snapshotAtomic  : ${result.evidence.snapshotAtomic}`);
  }

  lines.push('');
  lines.push(
    'Nothing was signed and nothing was broadcast. A preflight approval is not ' +
      'inclusion and not execution.',
  );
  return lines.join('\n');
}
