/**
 * Human-readable and JSON renderers for preflight results.
 */

import type { PreflightResult } from './types.js';

/* Rendering (shared by the CLI, so output has exactly one source) */

/**
 * Render a result as human-readable text.
 *
 * Lives beside the service, not in the CLI, so the CLI cannot drift into being a
 * second interpretation of the decision.
 */
export function renderPreflightText(result: PreflightResult): string {
  const lines: string[] = [];

  lines.push(`Outcome:      ${result.outcome}`);
  lines.push(`Reason code:  ${result.reasonCode}`);
  lines.push(`Reason:       ${result.reason}`);
  lines.push('');
  lines.push('Sponsor:');
  lines.push(`  role:        ${result.sponsor.role}`);
  lines.push(`  address:     ${result.sponsor.address}`);
  lines.push(`  identified:  ${result.sponsor.identifiedRole ?? 'unrecognised'}`);
  lines.push(`  verified:    ${result.sponsor.roleVerified ? 'YES' : 'NO'}`);
  lines.push(`  paused:      ${result.sponsor.paused === null ? 'UNREAD' : String(result.sponsor.paused)}`);
  lines.push(
    `  granted:     ${result.sponsor.senderGranted === null ? 'UNREAD' : String(result.sponsor.senderGranted)}`,
  );
  lines.push(
    `  budget:      ${
      result.sponsor.senderRemainingBudgetPros === null
        ? 'UNREAD'
        : `${result.sponsor.senderRemainingBudgetPros} PROS`
    }`,
  );
  lines.push(
    `  gas cap:     ${
      result.sponsor.maxGasPriceWei === null ? 'UNREAD' : `${result.sponsor.maxGasPriceWei.toString()} wei`
    }`,
  );
  lines.push(
    `  reserve:     ${
      result.sponsor.previewReserveWei === null ? 'N/A' : `${result.sponsor.previewReserveWei.toString()} wei`
    }`,
  );
  lines.push('');
  lines.push('Snapshot:');
  lines.push(`  consistency: ${result.snapshot.consistency}`);
  lines.push(`  atomic:      ${result.snapshot.atomic ? 'YES' : 'NO'}`);
  lines.push(`  chainId:     ${result.snapshot.chainId === null ? 'UNKNOWN' : result.snapshot.chainId.toString()} (${result.snapshot.chainIdSource})`);
  lines.push(`  block:       ${result.snapshot.blockNumber === null ? 'UNKNOWN' : result.snapshot.blockNumber.toString()}`);
  lines.push(
    `  blocks seen: ${result.snapshot.distinctBlocks.length === 0 ? 'none' : result.snapshot.distinctBlocks.map((n) => n.toString()).join(', ')}`,
  );
  lines.push(`  reads:       ${result.snapshot.reads.length}`);
  lines.push('');
  lines.push('Stages:');
  for (const stage of result.stages) {
    lines.push(`  [${stage.status.padEnd(7)}] ${stage.stage.padEnd(16)} ${stage.detail}`);
  }

  if (result.diagnostics.length > 0) {
    lines.push('');
    lines.push('Diagnostics:');
    for (const diagnostic of result.diagnostics) {
      lines.push(`  ${diagnostic.stage}/${diagnostic.code}: ${diagnostic.message}`);
    }
  }

  if (result.snapshot.notes.length > 0) {
    lines.push('');
    lines.push('Notes:');
    for (const note of result.snapshot.notes) lines.push(`  - ${note}`);
  }

  lines.push('');
  lines.push('Blockchain activity: signed=0 broadcast=0 deployed=0 willPay=0 quota consumed=0');
  lines.push('Private keys read: NO');

  return lines.join('\n');
}

/**
 * Serialize a result as JSON.
 *
 * `bigint` is rendered as a decimal string so the output is lossless and valid
 * JSON — `JSON.stringify` would throw on a raw bigint.
 */
export function serializePreflightResult(result: PreflightResult): string {
  return JSON.stringify(
    result,
    (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}
