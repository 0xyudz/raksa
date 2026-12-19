/**
 * Receipt inspection endpoint: `GET /api/receipt?hash=0x...`.
 *
 * Available only when live read-only mode is enabled. The receipt and sender
 * balance observations are read through the read-only transport; payment and
 * quota conclusions are delegated to `summarizeReceipt`.
 */

import type { ServerResponse } from 'node:http';

import { sendJson } from './http.js';
import { type LivePreflightContext } from './live-context.js';
import { validateTransactionHash } from './validation.js';
import { readSenderBalanceAcrossBlock } from '../application/preflight/read-only-reads.js';
import { parseRawReceipt } from '../application/receipt-parser.js';
import { summarizeReceipt } from '../application/receipt-summary.js';

export async function handleReceipt(
  res: ServerResponse,
  live: LivePreflightContext,
  hashParam: string | null,
): Promise<void> {
  if (!live.enabled) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  const validated = validateTransactionHash(hashParam);
  if (!validated.ok) {
    sendJson(res, 400, { ok: false, error: validated.code, message: validated.message });
    return;
  }
  const hash = validated.hash;

  const rpc = live.createRpc();
  if (typeof rpc.getTransactionReceipt !== 'function') {
    sendJson(res, 502, {
      ok: false,
      error: 'RPC_UNAVAILABLE',
      message: 'This server’s read-only transport cannot read transaction receipts.',
    });
    return;
  }

  let raw: Record<string, unknown> | null;
  try {
    raw = await rpc.getTransactionReceipt(hash);
  } catch {
    sendJson(res, 502, {
      ok: false,
      error: 'RPC_UNAVAILABLE',
      message:
        'The read-only RPC endpoint could not be reached or refused the receipt read. ' +
        'No receipt evidence is available for this hash from this server right now.',
    });
    return;
  }

  if (raw === null) {
    sendJson(res, 200, {
      ok: true,
      found: false,
      transactionHash: hash,
      message:
        'No receipt exists for this hash on the node that was queried. The transaction ' +
        'may still be pending, may have been dropped, or may never have been sent. ' +
        'This proves nothing about sponsorship.',
    });
    return;
  }

  const rawType = typeof raw['type'] === 'string' ? raw['type'] : null;
  const parsed = parseRawReceipt(raw);
  if (!parsed.ok) {
    sendJson(res, 200, {
      ok: true,
      found: true,
      transactionHash: hash,
      summary: null,
      parseError: { code: parsed.code, detail: parsed.detail },
      message:
        'A receipt exists for this hash, but it could not be parsed safely, so no ' +
        'execution, payment or quota conclusion is drawn from it.',
    });
    return;
  }

  const balance = await readSenderBalanceAcrossBlock(
    rpc,
    parsed.receipt.from,
    parsed.receipt.blockNumber,
  );

  sendJson(res, 200, {
    ok: true,
    found: true,
    transactionHash: hash,
    rawType,
    summary: summarizeReceipt(parsed.receipt, rawType, {
      senderBalance: balance.observation,
      senderBalanceFailure: balance.failure,
    }),
  });
}
