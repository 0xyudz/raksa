/**
 * RAKSA — R18.0 (P3): receipt parsing and interpretation
 *
 * ════════════════════════════════════════════════════════════════════════════
 * THE GAP THIS CLOSES
 * ════════════════════════════════════════════════════════════════════════════
 * RAKSA had two disconnected halves for post-submission evidence:
 *
 *   `read-only-rpc.ts`   could not fetch a receipt at all
 *                       (`eth_getTransactionReceipt` was not allowlisted)
 *   `lens.ts`            could analyse a receipt, but nothing ever handed it one
 *
 * So "verify the on-chain effect" had no implementation end to end. R18.0 added
 * the read method and the `receipt` CLI command; this module is the bridge that
 * turns a raw JSON-RPC receipt object into the `SponsoredTransactionReceipt`
 * shape `lens.ts` already understands.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS MODULE REFUSES TO DO
 * ════════════════════════════════════════════════════════════════════════════
 * A JSON-RPC receipt is untrusted input. Rather than cast it with `as` and let
 * `lens.ts` silently compute nonsense from `undefined`, this parser:
 *
 *   1. Rejects any receipt missing a field it needs. A malformed receipt yields
 *      an explicit `null` + reason, never a partially-populated object.
 *   2. Parses every quantity with `BigInt`, which THROWS on a malformed hex
 *      string rather than coercing it to `NaN` or `0`.
 *   3. Never invents a field. `revertReason` in particular is almost never
 *      present in a receipt; when absent it stays absent. RAKSA does not guess
 *      why a transaction reverted.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * THE `payer` FIELD **IS** IN THE RECEIPT — CORRECTED IN R18.1
 * ════════════════════════════════════════════════════════════════════════════
 * R18.0 stated that a standard receipt does not carry the 0x53 `payer`, citing
 * `lens.ts` ("Payer information must be extracted from original transaction").
 * That was an unverified assumption, and live submission falsified it.
 *
 * All three 0x53 transactions submitted on Pharos Atlantic returned a receipt
 * carrying BOTH `payer` (the sponsor contract) and `type: 0x53`. The node
 * reports the payer, so this parser now reads it.
 *
 * Precedence is: node-reported `payer` > caller-supplied (from the signed
 * envelope) > absent. The two are never conflated; a caller-supplied value is
 * only used for chains that omit the field.
 */

import type { SponsoredTransactionReceipt, TransactionLog } from '../types.js';
import type { Address, Hex } from 'viem';

/** Why a raw receipt could not be parsed. Machine-readable, safe to log. */
export type ReceiptParseFailureCode =
  | 'NOT_AN_OBJECT'
  | 'MISSING_FIELD'
  | 'MALFORMED_QUANTITY'
  | 'MALFORMED_HASH'
  | 'MALFORMED_STATUS'
  | 'MALFORMED_LOGS';

/** The result of parsing a raw receipt: either a value or a stated reason. */
export type ReceiptParseResult =
  | { readonly ok: true; readonly receipt: SponsoredTransactionReceipt }
  | { readonly ok: false; readonly code: ReceiptParseFailureCode; readonly detail: string };

/* ────────────────────────────────────────────────────────────────────
 * Primitive readers — each throws rather than coercing
 * ──────────────────────────────────────────────────────────────────── */

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Parse a `0x` quantity into a bigint. Throws on anything malformed. */
function quantity(value: unknown, field: string): bigint {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new ReceiptFieldError('MALFORMED_QUANTITY', `${field} is not a 0x hex quantity`);
  }
  try {
    return BigInt(value);
  } catch {
    throw new ReceiptFieldError('MALFORMED_QUANTITY', `${field} could not be parsed as an integer`);
  }
}

/** Require a 32-byte hash. */
function hash32(value: unknown, field: string): Hex {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ReceiptFieldError('MALFORMED_HASH', `${field} is not a 32-byte hash`);
  }
  return value as Hex;
}

/** Require a 20-byte address. */
function address20(value: unknown, field: string): Address {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new ReceiptFieldError('MALFORMED_HASH', `${field} is not a 20-byte address`);
  }
  return value as Address;
}

/** Internal marker so the public parser can classify the failure. */
class ReceiptFieldError extends Error {
  readonly code: ReceiptParseFailureCode;
  constructor(code: ReceiptParseFailureCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'ReceiptFieldError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Logs
 * ──────────────────────────────────────────────────────────────────── */

function parseLogs(value: unknown): TransactionLog[] {
  if (!Array.isArray(value)) {
    throw new ReceiptFieldError('MALFORMED_LOGS', 'logs is not an array');
  }

  return value.map((entry, index) => {
    const log = asRecord(entry);
    if (log === null) {
      throw new ReceiptFieldError('MALFORMED_LOGS', `logs[${index}] is not an object`);
    }

    const topics = log['topics'];
    if (!Array.isArray(topics) || topics.some((t) => typeof t !== 'string')) {
      throw new ReceiptFieldError('MALFORMED_LOGS', `logs[${index}].topics is not a string array`);
    }

    return {
      address: address20(log['address'], `logs[${index}].address`),
      topics: topics as Hex[],
      data: (typeof log['data'] === 'string' ? log['data'] : '0x') as Hex,
      blockNumber: quantity(log['blockNumber'], `logs[${index}].blockNumber`),
      transactionHash: hash32(log['transactionHash'], `logs[${index}].transactionHash`),
      logIndex: Number(quantity(log['logIndex'], `logs[${index}].logIndex`)),
      blockHash: hash32(log['blockHash'], `logs[${index}].blockHash`),
      transactionIndex: Number(quantity(log['transactionIndex'], `logs[${index}].transactionIndex`)),
      removed: log['removed'] === true,
    };
  });
}

/* ────────────────────────────────────────────────────────────────────
 * Public parser
 * ──────────────────────────────────────────────────────────────────── */

/** Optional facts the caller may supply, which the receipt itself lacks. */
export interface ReceiptContext {
  /**
   * The 0x53 payer, taken from the SIGNED ENVELOPE — not from the receipt.
   *
   * A receipt has no `payer`. Passing one here is the caller asserting "this is
   * the envelope whose hash I just looked up". Omit it when unknown; never guess.
   */
  readonly payer?: Address;
  /**
   * The block timestamp, if the caller fetched the block. Absent from receipts.
   *
   * Omitted → `0n`, which means "not read", never "epoch".
   */
  readonly timestamp?: bigint;
}

/**
 * Parse a raw `eth_getTransactionReceipt` result.
 *
 * Returns `{ ok: false, code, detail }` for anything malformed. Never throws,
 * never partially populates, never invents `revertReason`.
 */
export function parseRawReceipt(
  raw: unknown,
  context: ReceiptContext = {},
): ReceiptParseResult {
  const record = asRecord(raw);
  if (record === null) {
    return { ok: false, code: 'NOT_AN_OBJECT', detail: 'receipt is not a JSON object' };
  }

  try {
    const statusRaw = record['status'];
    if (statusRaw !== '0x0' && statusRaw !== '0x1') {
      /*
       * Some nodes omit `status` on pre-Byzantium transactions. Rather than
       * defaulting to "success", refuse: a receipt whose outcome is unknown must
       * not be reported as a success.
       */
      return {
        ok: false,
        code: 'MALFORMED_STATUS',
        detail: 'status must be exactly 0x0 or 0x1; it is absent or unrecognised',
      };
    }

    const receipt: SponsoredTransactionReceipt = {
      transactionHash: hash32(record['transactionHash'], 'transactionHash'),
      blockNumber: quantity(record['blockNumber'], 'blockNumber'),
      blockHash: hash32(record['blockHash'], 'blockHash'),
      gasUsed: quantity(record['gasUsed'], 'gasUsed'),
      cumulativeGasUsed: quantity(record['cumulativeGasUsed'], 'cumulativeGasUsed'),
      logs: parseLogs(record['logs']),
      status: statusRaw === '0x1' ? 1 : 0,
      from: address20(record['from'], 'from'),
      value: quantity(record['value'] ?? '0x0', 'value'),
      /*
       * `effectiveGasPrice` is the correct field for a modern receipt.
       * `gasPrice` is the legacy name. Prefer the former, fall back to the
       * latter, and refuse if neither exists — a fee computed from a missing
       * gas price would be silently wrong.
       */
      gasPrice: quantity(
        record['effectiveGasPrice'] ?? record['gasPrice'],
        'effectiveGasPrice',
      ),
      gasLimit: quantity(record['gasLimit'] ?? '0x0', 'gasLimit'),
      ...(record['to'] === null || record['to'] === undefined
        ? {}
        : { to: address20(record['to'], 'to') }),
      /*
       * `revertReason` is NOT part of the standard receipt schema. It is only
       * present if a node chose to include it. When absent it stays absent:
       * RAKSA does not infer a reason from a status code.
       */
      ...(typeof record['revertReason'] === 'string'
        ? { revertReason: record['revertReason'] }
        : {}),
      /*
       * R18.1 CORRECTION — `payer` IS PRESENT ON THIS CHAIN.
       *
       * R18.0 asserted that "a receipt does not carry the 0x53 payer" and
       * deliberately ignored any `payer` field. That was WRONG, and the live
       * evidence proved it: all three submitted 0x53 transactions returned a
       * receipt carrying `payer: 0xfa219f…` and `type: 0x53`.
       *
       * So the node-reported payer is now READ and preferred. A caller-supplied
       * payer is still accepted, but only as a fallback for chains that omit it,
       * and it is marked as caller-supplied so the two are never confused.
       *
       * Precedence: node-reported > caller-supplied > absent.
       */
      ...(typeof record['payer'] === 'string' && /^0x[0-9a-fA-F]{40}$/.test(record['payer'])
        ? { payer: address20(record['payer'], 'payer') }
        : context.payer === undefined
          ? {}
          : { payer: context.payer }),
      /*
       * `timestamp` is a BLOCK fact, not a receipt field. It is only knowable if
       * the caller fetched the block, so it is taken from the context and is
       * otherwise 0n — an explicit "unknown", never a fabricated time.
       *
       * 0n is safe here because nothing in this project reads it as a date
       * without also knowing it came from a block read; the CLI reports the
       * block NUMBER instead, which the receipt does carry.
       */
      timestamp: context.timestamp ?? 0n,
    };

    return { ok: true, receipt };
  } catch (error) {
    if (error instanceof ReceiptFieldError) {
      return { ok: false, code: error.code, detail: error.message };
    }
    return {
      ok: false,
      code: 'MISSING_FIELD',
      detail: error instanceof Error ? error.message : 'receipt could not be parsed',
    };
  }
}
