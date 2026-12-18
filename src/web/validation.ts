/**
 * RAKSA — R13.0 Web Application: API-boundary input validation
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RESPONSIBILITY
 * ─────────────────────────────────────────────────────────────────────────────
 * Everything arriving from a browser is untrusted. This module is the single
 * place that decides whether a request is acceptable, and it does so BEFORE any
 * SDK code runs, any bytes are decoded, or any cryptography is attempted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DESIGN NOTES
 * ─────────────────────────────────────────────────────────────────────────────
 *  - The accepted request shape is deliberately tiny and closed: exactly
 *    `envelope`, `policyPresetId`, `chainProfileId`. Unknown members are
 *    rejected rather than ignored, so a client cannot smuggle a `sender`,
 *    `policy`, `verdict`, or `chainId` alongside a legitimate envelope.
 *
 *  - `policyPresetId` and `chainProfileId` are IDENTIFIERS, resolved against the
 *    server-owned tables in `config.ts`. The caller selects from a fixed menu; it
 *    cannot define what it selected. This is what keeps "no caller-supplied
 *    policy verdict" true at the transport layer, not merely by convention.
 *
 *  - Validation returns a discriminated result rather than throwing, so the HTTP
 *    layer has no `try/catch` around parsing and cannot leak a stack trace.
 *
 *  - Rejection messages are written for a human reading the UI. They never echo
 *    the submitted envelope back, so a malformed body cannot be reflected.
 */

import {
  MAX_ENVELOPE_HEX_CHARS,
  findChainProfile,
  findPolicyPreset,
  type ChainProfile,
  type PolicyPreset,
} from './config.js';
import type { SponsorRole } from '../application/sponsor-roles.js';
import { normalizeChainId } from '../chain-id.js';

/* ════════════════════════════════════════════════════════════════════════
 * Result type
 * ════════════════════════════════════════════════════════════════════════ */

export interface ValidatedPreflightRequest {
  readonly envelope: string;
  readonly chainProfile: ChainProfile;
  readonly policyPreset: PolicyPreset;
}

/**
 * R18.2 — the LIVE request shape.
 *
 * Identical to {@link ValidatedPreflightRequest} plus exactly one extra
 * server-owned SELECTOR: `sponsorRole`.
 *
 * Why a separate type instead of widening the offline shape: the offline
 * endpoint's closed contract ("exactly `envelope`, `policyPresetId`,
 * `chainProfileId`") is pinned by tests, and a caller who wants a policy-only
 * verdict should not be able to nudge it toward a chain read by adding a member.
 * Two endpoints, two shapes, one shared envelope/preset/profile validator.
 *
 * `sponsorRole` is an identifier resolved against `SPONSOR_ROLES`; it is never
 * an address. A caller may select WHICH sponsor role to evaluate, never WHICH
 * address that role is — the address comes from the canonical role table, so
 * sponsor substitution is still structurally impossible.
 */
export interface ValidatedLivePreflightRequest extends ValidatedPreflightRequest {
  readonly sponsorRole: SponsorRole;
}

export type ValidationFailure = {
  readonly ok: false;
  /** Short machine-readable reason. Safe to display. */
  readonly code: string;
  /** Human-readable explanation. Safe to display. Never contains input. */
  readonly message: string;
};

export type ValidationOutcome =
  | { readonly ok: true; readonly value: ValidatedPreflightRequest }
  | ValidationFailure;

/** R18.2 — the outcome of validating a live request. */
export type LiveValidationOutcome =
  | { readonly ok: true; readonly value: ValidatedLivePreflightRequest }
  | ValidationFailure;

/**
 * Simple Mode — the native-transfer DRAFT request shape.
 *
 * Deliberately separate from the preflight shapes: a draft carries a sender
 * (`from`, asserted by the connected wallet in the browser) and an amount,
 * but it can never carry a verdict, a policy, or an envelope — those members
 * are refused by name below. The draft endpoint's result type cannot express
 * APPROVED at all (see `native-transfer-draft.ts`).
 */
export interface ValidatedDraftRequest {
  readonly from: string;
  readonly to: string;
  readonly amountPhars: string;
  readonly chainId: string;
}

export type DraftValidationOutcome =
  | { readonly ok: true; readonly value: ValidatedDraftRequest }
  | ValidationFailure;

const ALLOWED_DRAFT_MEMBERS: readonly string[] = Object.freeze([
  'from',
  'to',
  'amountPhars',
  'chainId',
]);

function fail(code: string, message: string): ValidationFailure {
  return { ok: false, code, message };
}

/* ════════════════════════════════════════════════════════════════════════
 * Members the request may carry
 * ════════════════════════════════════════════════════════════════════════ */

const ALLOWED_MEMBERS: readonly string[] = Object.freeze([
  'envelope',
  'policyPresetId',
  'chainProfileId',
]);

/**
 * R18.2 — members the LIVE endpoint may carry: the offline three plus
 * `sponsorRole`.
 *
 * Kept as a separate list rather than widening {@link ALLOWED_MEMBERS}, so the
 * offline endpoint keeps refusing `sponsorRole` as an unknown member. That is
 * deliberate: an offline request must not look like it is about to read a chain.
 */
const ALLOWED_LIVE_MEMBERS: readonly string[] = Object.freeze([
  'envelope',
  'policyPresetId',
  'chainProfileId',
  'sponsorRole',
]);

/** The sponsor roles a caller may name. Identifiers only — never addresses. */
const SELECTABLE_SPONSOR_ROLES: readonly SponsorRole[] = Object.freeze([
  'faucet',
  'challenge',
  'targeted',
]);

/**
 * Members that a caller might reasonably try in order to assert trust. They are
 * named explicitly so the rejection is diagnostic instead of a generic
 * "unknown member" — a client attempting to supply a sender should be told
 * precisely why that is refused.
 */
const REFUSED_MEMBERS: readonly string[] = Object.freeze([
  'sender',
  'verifiedSender',
  'transactionHash',
  'hash',
  'digest',
  'verdict',
  'approved',
  'policy',
  'policyVerdict',
  'policyResult',
  'attestation',
  'chainId',
  'transaction',
  'payload',
  'transport',
  'hooks',
  'evaluate',
  'adapt',
]);

const HEX_BODY = /^[0-9a-fA-F]+$/;

/* ════════════════════════════════════════════════════════════════════════
 * Validation
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Validate an already-parsed JSON body.
 *
 * `body` is `unknown` because it comes from `JSON.parse`. A throwing getter or
 * proxy trap is not reachable through `JSON.parse`, but the whole body is still
 * wrapped so an unforeseen failure cannot escape.
 */
export function validatePreflightRequest(body: unknown): ValidationOutcome {
  return validateBody(body, ALLOWED_MEMBERS);
}

/**
 * R18.2 — validate a LIVE preflight request.
 *
 * Same body rules as {@link validatePreflightRequest}, plus a required
 * `sponsorRole` identifier. The role is resolved to an ADDRESS later, from the
 * canonical table; nothing here accepts an address.
 */
export function validateLivePreflightRequest(
  body: unknown,
): LiveValidationOutcome {
  const base = validateBody(body, ALLOWED_LIVE_MEMBERS);
  if (!base.ok) return base;

  const record = body as Record<string, unknown>;
  const rawRole = record['sponsorRole'];

  if (rawRole === undefined) {
    return fail('SPONSOR_ROLE_MISSING', 'A sponsorRole is required for a live preflight.');
  }
  if (typeof rawRole !== 'string') {
    return fail('SPONSOR_ROLE_NOT_STRING', 'sponsorRole must be a string.');
  }
  if (!SELECTABLE_SPONSOR_ROLES.includes(rawRole as SponsorRole)) {
    return fail(
      'SPONSOR_ROLE_UNKNOWN',
      `'${rawRole}' is not a known sponsor role. The role table is server-owned; ` +
        `select one of: ${SELECTABLE_SPONSOR_ROLES.join(', ')}.`,
    );
  }

  return { ok: true, value: { ...base.value, sponsorRole: rawRole as SponsorRole } };
}

/**
 * Validate a Simple Mode draft request.
 *
 * Boundary rules only (closed member list, string types, bounded lengths,
 * numeric chain id). Amount/address SEMANTICS are assessed by
 * `assessNativeTransferDraft` so the UI can show them as draft findings
 * rather than transport errors — except that no approval can ever result.
 */
export function validateDraftRequest(body: unknown): DraftValidationOutcome {
  try {
    if (typeof body !== 'object' || body === null) {
      return fail('BODY_NOT_OBJECT', 'The request body must be a JSON object.');
    }
    if (Array.isArray(body)) {
      return fail('BODY_IS_ARRAY', 'The request body must be a JSON object, not an array.');
    }
    const record = body as Record<string, unknown>;

    for (const member of REFUSED_MEMBERS) {
      /*
       * `chainId` is refused on the signed-envelope endpoints (the chain is
       * derived from the envelope there) but is a legitimate, allowed member
       * of a draft, whose whole point is to declare its target network.
       */
      if (member === 'chainId') continue;
      if (Object.prototype.hasOwnProperty.call(record, member)) {
        return fail(
          'REFUSED_MEMBER',
          `The request must not supply '${member}'. A draft carries only from, to, ` +
            'amountPhars and chainId; it cannot assert a verdict, a policy or an envelope.',
        );
      }
    }
    for (const key of Object.keys(record)) {
      if (!ALLOWED_DRAFT_MEMBERS.includes(key)) {
        return fail(
          'UNKNOWN_MEMBER',
          `The request contains an unsupported member '${key}'. Accepted members are: ` +
            `${ALLOWED_DRAFT_MEMBERS.join(', ')}.`,
        );
      }
    }

    const readString = (member: string, maxLength: number): string | ValidationFailure => {
      const value = record[member];
      if (typeof value !== 'string') {
        return fail(`${member.toUpperCase()}_NOT_STRING`, `${member} must be a string.`);
      }
      if (value.length > maxLength) {
        return fail(
          `${member.toUpperCase()}_TOO_LARGE`,
          `${member} exceeds the maximum accepted length of ${maxLength} characters.`,
        );
      }
      return value;
    };

    const from = readString('from', 256);
    if (typeof from !== 'string') return from;
    const to = readString('to', 256);
    if (typeof to !== 'string') return to;
    const amountPhars = readString('amountPhars', 128);
    if (typeof amountPhars !== 'string') return amountPhars;
    const chainId = readString('chainId', 32);
    if (typeof chainId !== 'string') return chainId;
    /*
     * R15.1: accept BOTH decimal and 0x-prefixed hex chain ids, and compare by
     * VALUE downstream. The previous rule accepted only `/^\d+$/`, which
     * rejected the `0xa8231` form every wallet actually reports through
     * `eth_chainId` — the browser then had to re-spell the value before it
     * could be assessed.
     *
     * A chain id that does not parse (including `0`, `0x`, signs, exponents,
     * separators, and anything above uint64) is refused here with the same
     * `CHAIN_ID_INVALID` code. Nothing is substituted for it.
     */
    const normalizedChainId = normalizeChainId(chainId);
    if (normalizedChainId === null) {
      return fail(
        'CHAIN_ID_INVALID',
        'chainId must be a positive chain id in decimal (688689) or 0x-prefixed hex (0xa8231).',
      );
    }

    /*
     * The canonical decimal form is what leaves the boundary, so downstream
     * code never has to re-parse and two spellings of the same chain cannot
     * disagree.
     */
    return { ok: true, value: { from, to, amountPhars, chainId: normalizedChainId } };
  } catch {
    return fail('BODY_UNREADABLE', 'The request body could not be read.');
  }
}

export type HashValidationOutcome =
  | { readonly ok: true; readonly hash: string }
  | ValidationFailure;

/** Validate a receipt-inspector hash (query parameter, already a string). */
export function validateTransactionHash(value: unknown): HashValidationOutcome {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    return fail(
      'HASH_INVALID',
      'A transaction hash is required: 0x followed by 64 hexadecimal characters.',
    );
  }
  return { ok: true, hash: value };
}

/**
 * The one implementation both public validators share.
 *
 * `allowed` is the closed member list for the endpoint in question. Everything
 * else — refusal of forged trust members, envelope framing, preset/profile
 * resolution — is identical, so the two endpoints cannot drift apart.
 */
function validateBody(
  body: unknown,
  allowed: readonly string[],
): ValidationOutcome {
  try {
    if (typeof body !== 'object' || body === null) {
      return fail('BODY_NOT_OBJECT', 'The request body must be a JSON object.');
    }
    if (Array.isArray(body)) {
      return fail('BODY_IS_ARRAY', 'The request body must be a JSON object, not an array.');
    }

    const record = body as Record<string, unknown>;

    /* Forged trust inputs are refused by name, before anything else. */
    for (const member of REFUSED_MEMBERS) {
      if (Object.prototype.hasOwnProperty.call(record, member)) {
        return fail(
          'REFUSED_MEMBER',
          `The request must not supply '${member}'. Sender identity, transaction hash and the ` +
            'policy verdict are derived by RAKSA from the envelope and the pinned production ' +
            'composition; they are never accepted from the caller.',
        );
      }
    }

    /* Any other unexpected member is refused rather than ignored. */
    for (const key of Object.keys(record)) {
      if (!allowed.includes(key)) {
        return fail(
          'UNKNOWN_MEMBER',
          `The request contains an unsupported member '${key}'. Accepted members are: ` +
            `${allowed.join(', ')}.`,
        );
      }
    }

    /* ── envelope ────────────────────────────────────────────────────── */
    const envelope = record['envelope'];
    if (typeof envelope !== 'string') {
      return fail('ENVELOPE_NOT_STRING', 'The envelope must be a string.');
    }
    if (envelope.length === 0) {
      return fail('ENVELOPE_EMPTY', 'The envelope is empty. Paste a 0x-prefixed 0x53 transaction.');
    }
    if (envelope.length > MAX_ENVELOPE_HEX_CHARS) {
      return fail(
        'ENVELOPE_TOO_LARGE',
        `The envelope exceeds the maximum accepted size of ${MAX_ENVELOPE_HEX_CHARS} hex characters.`,
      );
    }
    if (!envelope.startsWith('0x') && !envelope.startsWith('0X')) {
      return fail('ENVELOPE_NO_PREFIX', 'The envelope must start with 0x.');
    }
    const hexBody = envelope.slice(2);
    if (hexBody.length === 0) {
      return fail('ENVELOPE_EMPTY', 'The envelope contains no bytes after the 0x prefix.');
    }
    if (hexBody.length % 2 !== 0) {
      return fail(
        'ENVELOPE_ODD_LENGTH',
        'The envelope must contain whole bytes: the hex digit count after 0x must be even.',
      );
    }
    if (!HEX_BODY.test(hexBody)) {
      return fail(
        'ENVELOPE_NOT_HEX',
        'The envelope contains non-hexadecimal characters. Only 0-9 and a-f are accepted.',
      );
    }

    /* ── policyPresetId ──────────────────────────────────────────────── */
    const policyPresetId = record['policyPresetId'];
    if (policyPresetId === undefined) {
      return fail('POLICY_PRESET_MISSING', 'A policyPresetId is required.');
    }
    if (typeof policyPresetId !== 'string') {
      return fail('POLICY_PRESET_NOT_STRING', 'policyPresetId must be a string.');
    }
    const policyPreset = findPolicyPreset(policyPresetId);
    if (policyPreset === undefined) {
      return fail(
        'POLICY_PRESET_UNKNOWN',
        `'${policyPresetId}' is not a known policy preset. The policy set is server-owned; ` +
          'select one of the published presets.',
      );
    }

    /* ── chainProfileId ──────────────────────────────────────────────── */
    const chainProfileId = record['chainProfileId'];
    if (chainProfileId === undefined) {
      return fail('CHAIN_PROFILE_MISSING', 'A chainProfileId is required.');
    }
    if (typeof chainProfileId !== 'string') {
      return fail('CHAIN_PROFILE_NOT_STRING', 'chainProfileId must be a string.');
    }
    const chainProfile = findChainProfile(chainProfileId);
    if (chainProfile === undefined) {
      return fail(
        'CHAIN_PROFILE_UNKNOWN',
        `'${chainProfileId}' is not a known chain profile. The chain binding is server-owned; ` +
          'select one of the published profiles.',
      );
    }

    /*
     * Normalise the prefix only. The SDK performs its own casing-insensitive
     * parse and its own canonicality check; normalising here merely avoids
     * rejecting a valid 0X-prefixed envelope at the boundary.
     */
    const normalisedEnvelope = '0x' + hexBody;

    return {
      ok: true,
      value: { envelope: normalisedEnvelope, chainProfile, policyPreset },
    };
  } catch {
    /* Defence in depth: a hostile getter or proxy trap rejects, never escapes. */
    return fail('BODY_UNREADABLE', 'The request body could not be read.');
  }
}
