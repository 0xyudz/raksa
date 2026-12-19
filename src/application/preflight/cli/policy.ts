/**
 * Exact integer-bound revival and policy-file loading for the preflight CLI.
 */

import { readFileSync } from 'node:fs';

import type { PolicySet } from '../../../types.js';
import { PreflightCliUsageError } from './usage.js';

/**
 * Rule fields that carry a numeric ceiling.
 *
 * These are the only fields the policy engine compares against a transaction
 * value, and therefore the only fields where an inexact number can change a
 * verdict.
 */
export const POLICY_BOUND_FIELDS: ReadonlySet<string> = new Set([
  'maxGasLimit',
  'maxValue',
  'maxSpendPerWallet',
]);

/**
 * `JSON.parse` reviver that recovers integer bounds exactly from the source text.
 *
 * `PolicySet` declares `maxGasLimit`, `maxValue` and `maxSpendPerWallet` as
 * `bigint`, but JSON has no `bigint`. A bare `JSON.parse` turns large bounds
 * into rounded doubles above `Number.MAX_SAFE_INTEGER` (2^53-1), which the
 * policy engine refuses to compare.
 *
 * Node passes the matched source text as the reviver's third argument. For a
 * bound field whose value is an unsafe integer, the exact `bigint` is
 * reconstructed from that text instead of the rounded double.
 *
 * It never touches fields outside {@link POLICY_BOUND_FIELDS}, never rewrites
 * already-safe integers, and never repairs malformed literals (`1.5`, `1e400`,
 * `-1`, `"300000"`, `null` are left as parsed for the engine's validator).
 * Only a plain integer literal is treated as an exact ceiling.
 */
export function revivePolicyBounds(
  key: string,
  value: unknown,
  context?: { readonly source?: string },
): unknown {  if (typeof value !== 'number') return value;
  if (!POLICY_BOUND_FIELDS.has(key)) return value;
  /* Already lossless: the engine accepts it as-is. Nothing to recover. */
  if (Number.isSafeInteger(value)) return value;

  const source = context?.source;
  if (typeof source !== 'string') return value; // No source text: leave it inexact.
  /* Only a plain integer literal. Exponents, fractions and signs are left alone. */
  if (!/^\d+$/.test(source)) return value;

  let exact: bigint;
  try {
    exact = BigInt(source);
  } catch {
    return value;
  }
  return exact;
}

/**
 * Read a `PolicySet` from disk, or throw a usage error.
 *
 * Unreadable files, invalid JSON and valid JSON that is not a policy set are
 * distinguished as configuration errors (exit 3), never as a decision.
 */
export function readPolicy(path: string): PolicySet {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new PreflightCliUsageError(`Could not read policy file: ${path}`);
  }

  let parsed: unknown;
  try {
    /*
     * The cast is required because the ES2020 lib signature omits the third
     * reviver argument. Node supplies it; its absence leaves the value alone.
     */
    parsed = JSON.parse(
      raw,
      revivePolicyBounds as unknown as (this: unknown, key: string, value: unknown) => unknown,
    );
  } catch {
    throw new PreflightCliUsageError(`Policy file is not valid JSON: ${path}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new PreflightCliUsageError(
      `Policy file must contain a JSON object with a "rules" array: ${path}`,
    );
  }
  const candidate = parsed as { readonly rules?: unknown };
  if (!Array.isArray(candidate.rules)) {
    throw new PreflightCliUsageError(
      `Policy file has no "rules" array, so it is not a policy set: ${path}`,
    );
  }

  return parsed as PolicySet;
}
