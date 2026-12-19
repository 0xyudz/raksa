/**
 * RAKSA 0x53 submission input contract and total validation.
 *
 * Validates the caller input before any decoding, recovery, hashing or policy
 * evaluation. Accepted members are exactly envelope, policy and chainId;
 * forged trusted values and unknown members are rejected before cryptographic work.
 */

import type { PolicySet } from '../../../types.js';
import { MAX_ENVELOPE_BYTES } from '../types.js';

/* Input contract: three members, no trusted values. */

/**
 * The complete input to the boundary.
 *
 * `policy` is the caller's policy CONFIGURATION. It is not a verdict: the
 * verdict is produced by the real engine during the call and is never read from
 * here. Supplying a policy that denies is legal and yields `POLICY_DENIED`.
 */
export interface SubmissionInput {
  /** `0x`-prefixed hex 0x53 envelope. Casing-insensitive; non-canonical bytes are rejected. */
  readonly envelope: string;
  /** The policy set to evaluate the verified transaction against. */
  readonly policy: PolicySet;
  /** The chain this submission is bound to. Compared against the decoded envelope. */
  readonly chainId: bigint;
}

/** Members a caller may supply. Anything else is rejected. */
const ALLOWED_INPUT_KEYS: readonly string[] = Object.freeze(['envelope', 'policy', 'chainId']);

/**
 * Members that must never appear on an input, even though they would otherwise
 * be "unknown keys". Listed separately purely so the rejection reason is
 * diagnostic rather than generic — a caller that tries to pass `verifiedSender`
 * should be told exactly what it did wrong.
 */
const FORBIDDEN_INPUT_KEYS: readonly string[] = Object.freeze([
  'sender',
  'verifiedSender',
  'transactionHash',
  'hash',
  'digest',
  'policyVerdict',
  'policyResult',
  'policyValidation',
  'verdict',
  'approved',
  'attestation',
  'transaction',
  'payload',
  'payloadHex',
  'serialized',
  'transport',
  'hooks',
  'evaluate',
  'adapt',
]);

/* Input validation: total, and strict about extra members. */

interface InputOk {
  readonly ok: true;
  readonly value: SubmissionInput;
}
interface InputBad {
  readonly ok: false;
  readonly reason: string;
}
type InputCheck = InputOk | InputBad;

/**
 * Validate the input object before any cryptographic work.
 *
 * Total: never throws, whatever it is handed. Rejecting here means a malformed
 * request costs no decoding, no recovery and no policy evaluation.
 */
export function validateInput(candidate: unknown): InputCheck {
  try {
    if (typeof candidate !== 'object' || candidate === null) {
      return { ok: false, reason: 'input must be an object' };
    }
    if (Array.isArray(candidate)) {
      return { ok: false, reason: 'input must not be an array' };
    }

    const record = candidate as Record<string, unknown>;

    /* Forged "trusted" values are named explicitly, for diagnostics. */
    for (const forbidden of FORBIDDEN_INPUT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(record, forbidden)) {
        return {
          ok: false,
          reason:
            `input must not supply '${forbidden}': trusted values are derived from the ` +
            'envelope and the production policy engine, never accepted from the caller',
        };
      }
    }

    /* Any other unexpected member is rejected rather than ignored. */
    for (const key of Object.keys(record)) {
      if (!ALLOWED_INPUT_KEYS.includes(key)) {
        return {
          ok: false,
          reason: `input has unsupported member '${key}'; accepted members are ${ALLOWED_INPUT_KEYS.join(', ')}`,
        };
      }
    }

    const { envelope, policy, chainId } = record;

    if (typeof envelope !== 'string') {
      return { ok: false, reason: 'input.envelope must be a 0x-prefixed hex string' };
    }
    if (!envelope.startsWith('0x')) {
      return { ok: false, reason: 'input.envelope must start with 0x' };
    }
    if (envelope.length % 2 !== 0) {
      return { ok: false, reason: 'input.envelope must contain whole bytes (even hex digits)' };
    }
    if (envelope.length > MAX_ENVELOPE_BYTES * 2 + 2) {
      return { ok: false, reason: `input.envelope exceeds ${MAX_ENVELOPE_BYTES} bytes` };
    }

    if (typeof policy !== 'object' || policy === null || Array.isArray(policy)) {
      return { ok: false, reason: 'input.policy must be a policy set object' };
    }
    const policyRecord = policy as Record<string, unknown>;
    if (!Array.isArray(policyRecord['rules'])) {
      return { ok: false, reason: 'input.policy.rules must be an array' };
    }
    if (policyRecord['evaluationMode'] !== 'ALL' && policyRecord['evaluationMode'] !== 'ANY') {
      return { ok: false, reason: "input.policy.evaluationMode must be 'ALL' or 'ANY'" };
    }

    if (typeof chainId !== 'bigint') {
      return { ok: false, reason: 'input.chainId must be a bigint' };
    }
    if (chainId <= 0n) {
      return { ok: false, reason: 'input.chainId must be positive' };
    }

    return { ok: true, value: { envelope, policy: policy as PolicySet, chainId } };
  } catch {
    /* A throwing getter or Proxy trap rejects; it never escapes. */
    return { ok: false, reason: 'input could not be read (hostile getter or proxy trap)' };
  }
}
