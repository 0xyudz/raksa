/**
 * RAKSA — R12.3b: Native transaction → legacy policy view adapter
 *
 * ── WHAT THIS MODULE IS ─────────────────────────────────────────────────
 * A pure, deterministic, total-or-throwing projection from the official
 * 14-field `NativeSponsoredTransaction` model onto the legacy 11-field
 * `Partial<SponsoredTransaction>` shape that `validatePolicy` already accepts.
 *
 * It exists so that R12.3c can feed a verified 0x53 transaction into the
 * existing policy engine **without changing `validatePolicy`'s signature** and
 * without evolving `SponsoredTransaction` (Option A in
 * `reports/R12.1/ARCHITECTURE_DECISION.md` §3.2).
 *
 * ── WHAT THIS MODULE IS NOT ─────────────────────────────────────────────
 * It performs NO signature recovery, NO verification, NO decoding, NO hashing,
 * and NO network or chain access. It imports no recovery module and defines no
 * function that accepts a sender address. It therefore cannot produce, certify,
 * or launder a `verifiedSender`.
 *
 * ── THE SENDER TRUST INVARIANT ──────────────────────────────────────────
 * `verifiedSender` is NOT a field of `SponsoredTransaction` and is NOT produced
 * here. It is a separate parameter of `validatePolicy`
 * (`PolicyEvaluationOptions.verifiedSender`) whose only legitimate source is a
 * successful `verifySenderFromEnvelope()` over the exact raw envelope that will
 * be submitted. This module has no parameter, return field, or export that
 * carries an address as "verified".
 *
 * ── THE RULE THAT SHAPES EVERY DECISION BELOW ───────────────────────────
 * Map a field only when the legacy slot carries the SAME meaning. Where the
 * meanings differ, either project conservatively and say so, or omit and say
 * so. Never invent a value, never substitute a default, never narrow silently.
 * Every departure from a 1:1 identity mapping is enumerated in
 * `LEGACY_PROJECTION_LIMITATIONS`, which is exported so callers and audits can
 * read it without parsing comments.
 *
 * ── FROZEN-FILE POLICY ──────────────────────────────────────────────────
 * Reads types and `TX_TYPE` from frozen modules; edits nothing. This file is
 * not exported from `pharos-0x53/index.ts` and is not referenced by any
 * production submission path. Import it by direct path:
 *
 *     import { toLegacyPolicyView } from './application/pharos-0x53/policy-adapter.js';
 *
 * Specification baseline (unchanged from R12.2/R12.3a):
 *   PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
 */

import type { SponsoredTransaction } from '../../types.js';
import type { NativeSponsoredTransaction } from '../native-sponsored-transaction/protocol.js';
import { TX_TYPE } from '../native-sponsored-transaction/protocol.js';

/*
 * `Hex` and `Address` are NOT imported from `viem`.
 *
 * They are derived from the legacy model itself via indexed access types, so
 * this module's only imports are project types plus one project constant. That
 * keeps the adapter free of any direct third-party dependency: it cannot reach
 * a crypto, hashing, or encoding library even by accident, because it does not
 * name one. `S-6` in the test suite enforces this.
 */
type LegacyHex = SponsoredTransaction['data'];
type LegacyAddress = SponsoredTransaction['payer'];

/* ════════════════════════════════════════════════════════════════════════
 * Result type
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The legacy policy view.
 *
 * Deliberately aliased to the exact type `validatePolicy` accepts, so the
 * adapter cannot drift from the consumer. It is `Partial` because several
 * legacy fields are intentionally absent (see
 * `LEGACY_PROJECTION_LIMITATIONS`).
 */
export type LegacyPolicyView = Partial<SponsoredTransaction>;

/* ════════════════════════════════════════════════════════════════════════
 * Errors
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Stable failure codes.
 *
 * Every code is a refusal, never a fallback. There is no code that means
 * "guessed" or "defaulted".
 */
export type PolicyAdapterErrorCode =
  /**
   * A `bigint` field cannot be represented exactly as a JavaScript `number`.
   * The legacy model declares `chainId` and `nonce` as `number`; a uint64 above
   * `Number.MAX_SAFE_INTEGER` (2^53 − 1) would be silently rounded by
   * `Number(value)`. This adapter refuses rather than truncate.
   */
  | 'INTEGER_NOT_SAFE'
  /** A field that must be non-negative was negative. */
  | 'NEGATIVE_INTEGER'
  /**
   * The input does not structurally match `NativeSponsoredTransaction` — a
   * required field is missing or of the wrong runtime type. Typically the
   * result of passing a legacy `SponsoredTransaction` (which has no
   * `maxFeePerGas`, no `payerData`, and no `senderSignature`) through a type
   * assertion. Rejected rather than mapped into an object full of `undefined`.
   */
  | 'MALFORMED_INPUT';

/** Raised when a native transaction cannot be faithfully projected. */
export class PolicyAdapterError extends Error {
  constructor(
    /** Stable machine-readable code. */
    readonly code: PolicyAdapterErrorCode,
    /** Human-readable explanation. Never contains secret material. */
    readonly reason: string,
  ) {
    super(`policy-adapter: ${reason}`);
    this.name = 'PolicyAdapterError';
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * Documented projection limitations
 *
 * Every field that is not a 1:1 identity mapping is listed here. This is the
 * machine-readable counterpart to the prose in
 * `reports/R12.3b/POLICY_ADAPTER_IMPLEMENTATION.md` §3.
 * ════════════════════════════════════════════════════════════════════════ */

/** How a native field relates to its legacy counterpart. */
export type ProjectionKind =
  /** Native field has no legacy slot at all; its value is not carried. */
  | 'DROPPED'
  /** Legacy slot exists and is populated, but the value is a projection, not an identity. */
  | 'PROJECTED'
  /** Legacy slot exists and is deliberately left unpopulated. */
  | 'OMITTED';

/** One documented departure from an identity mapping. */
export interface LegacyProjectionLimitation {
  /** Field name on `NativeSponsoredTransaction` (or `null` for a constant). */
  readonly nativeField: string | null;
  /** Field name on `SponsoredTransaction` (or `null` when there is no slot). */
  readonly legacyField: string | null;
  readonly kind: ProjectionKind;
  /** Why this is not a 1:1 mapping, and what a consumer may safely assume. */
  readonly reason: string;
}

/**
 * The complete, exhaustive list of non-identity mappings.
 *
 * Frozen so a caller cannot mutate the record of what was lost.
 */
export const LEGACY_PROJECTION_LIMITATIONS: readonly LegacyProjectionLimitation[] = Object.freeze([
  {
    nativeField: 'chainId',
    legacyField: 'chainId',
    kind: 'PROJECTED',
    reason:
      'uint64 bigint narrowed to a JavaScript number. Exact for every value in ' +
      '±(2^53 − 1); the adapter throws INTEGER_NOT_SAFE outside that range rather ' +
      'than round. Pharos Atlantic chain id 688689 is well inside the safe range.',
  },
  {
    nativeField: 'nonce',
    legacyField: 'nonce',
    kind: 'PROJECTED',
    reason:
      'uint64 bigint narrowed to a JavaScript number, with the same safe-integer ' +
      'guard as chainId. Throws INTEGER_NOT_SAFE above 2^53 − 1 instead of ' +
      'truncating; throws NEGATIVE_INTEGER for a negative value.',
  },
  {
    nativeField: 'maxFeePerGas',
    legacyField: 'gasPrice',
    kind: 'PROJECTED',
    reason:
      'The legacy model has one gas price field; the official model splits it into ' +
      'max_priority_fee_per_gas and max_fee_per_gas. gasPrice carries maxFeePerGas ' +
      'because that is the maximum the sender can be charged, so any policy bound ' +
      'on gasPrice remains a conservative upper bound on cost. This is an upper ' +
      'bound, NOT an equality with an effective price, and it is NOT the ' +
      'priority fee.',
  },
  {
    nativeField: 'maxPriorityFeePerGas',
    legacyField: null,
    kind: 'DROPPED',
    reason:
      'No legacy slot. It is deliberately not folded into gasPrice: gasPrice already ' +
      'carries maxFeePerGas, and adding the priority fee to it would fabricate a ' +
      'price the protocol never specified.',
  },
  {
    nativeField: 'accessList',
    legacyField: null,
    kind: 'DROPPED',
    reason:
      'No legacy slot. The legacy SponsoredTransaction model predates EIP-2930 and ' +
      'cannot express an access list. Policy rules do not read it.',
  },
  {
    nativeField: 'payerData',
    legacyField: null,
    kind: 'DROPPED',
    reason:
      'No legacy slot. payer_data is an opaque authorization blob whose meaning ' +
      'depends on the payer account code; it must not be reinterpreted as a legacy ' +
      'field. Policy rules do not read it.',
  },
  {
    nativeField: 'to',
    legacyField: 'to',
    kind: 'PROJECTED',
    reason:
      'Native represents contract creation as null; legacy represents it as an absent ' +
      'property. null therefore maps to an omitted key, not to undefined-as-a-value ' +
      'and not to a zero address. The address string is passed through byte-for-byte ' +
      'and is not re-checksummed.',
  },
  {
    nativeField: 'senderSignature.yParity',
    legacyField: 'v',
    kind: 'OMITTED',
    reason:
      'Legacy v is a legacy EIP-155 recovery identifier (27/28 or chain-id encoded). ' +
      'Copying yParity (0/1) into it would falsely imply a legacy signature shape. ' +
      'No policy rule reads v.',
  },
  {
    nativeField: 'senderSignature.r',
    legacyField: 'r',
    kind: 'OMITTED',
    reason:
      'The TypeScript types are compatible (Hex), which is exactly the trap. Copying r ' +
      'and s without a legacy v would present a half-populated signature that no ' +
      'verifier could accept. No policy rule reads r.',
  },
  {
    nativeField: 'senderSignature.s',
    legacyField: 's',
    kind: 'OMITTED',
    reason:
      'Same reasoning as r: deliberately omitted to avoid fabricating a legacy ' +
      'signature. No policy rule reads s.',
  },
]);

/* ════════════════════════════════════════════════════════════════════════
 * Runtime structural guards
 *
 * These are refusals, not coercions. They exist because the legacy shape and the
 * native shape share several property names, so a type assertion (or an object
 * spread of the wrong model) would otherwise produce a view whose fields are
 * `undefined` and whose failure would surface later, in policy evaluation,
 * looking like a policy decision rather than a mapping error.
 * ════════════════════════════════════════════════════════════════════════ */

function requireBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint') {
    throw new PolicyAdapterError(
      'MALFORMED_INPUT',
      `${field} must be a bigint; received ${typeof value}`,
    );
  }
  return value;
}

function requireHexString(value: unknown, field: string): LegacyHex {
  if (typeof value !== 'string' || !value.startsWith('0x')) {
    throw new PolicyAdapterError(
      'MALFORMED_INPUT',
      `${field} must be a 0x-prefixed hex string; received ${typeof value}`,
    );
  }
  return value as LegacyHex;
}

function requireAddress(value: unknown, field: string): LegacyAddress {
  if (typeof value !== 'string' || !value.startsWith('0x')) {
    throw new PolicyAdapterError(
      'MALFORMED_INPUT',
      `${field} must be a 0x-prefixed address string; received ${typeof value}`,
    );
  }
  return value as LegacyAddress;
}

/**
 * Narrow a uint64 `bigint` to a JavaScript `number`, refusing to lose precision.
 *
 * `Number.MAX_SAFE_INTEGER` is 2^53 − 1; every integer in `[0, 2^53 − 1]` maps
 * to a distinct `number`. Above that, `Number(value)` rounds, and a rounded
 * chain id or nonce is a different transaction than the one that was verified.
 */
function toLegacyNumber(value: bigint, field: string): number {
  if (value < 0n) {
    throw new PolicyAdapterError(
      'NEGATIVE_INTEGER',
      `${field} is ${value.toString()}; a uint64 must be non-negative`,
    );
  }
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new PolicyAdapterError(
      'INTEGER_NOT_SAFE',
      `${field} is ${value.toString()}, which exceeds Number.MAX_SAFE_INTEGER ` +
        `(${Number.MAX_SAFE_INTEGER}); narrowing it to a JavaScript number would ` +
        'round it to a different value',
    );
  }
  return Number(value);
}

/* ════════════════════════════════════════════════════════════════════════
 * The mapping
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Project a verified native 0x53 transaction onto the legacy policy view.
 *
 * Pure and deterministic: the same input always yields a deep-equal output, the
 * input is never mutated, and the result is a fresh object containing only the
 * fields enumerated below. Properties present on the input that are not part of
 * `NativeSponsoredTransaction` — including a caller-injected `sender` or
 * `verifiedSender` — are not copied, because the output is constructed field by
 * field rather than spread from the input.
 *
 * **This function does not and cannot certify a sender.** It takes no sender
 * argument, returns no sender field, and calls no recovery routine.
 *
 * @param tx A decoded `NativeSponsoredTransaction`.
 * @returns The legacy view, safe to pass as the first argument of `validatePolicy`.
 * @throws {PolicyAdapterError} `MALFORMED_INPUT` if a required field is missing
 *   or of the wrong runtime type; `NEGATIVE_INTEGER` / `INTEGER_NOT_SAFE` if a
 *   uint64 cannot be represented exactly as a `number`.
 */
export function toLegacyPolicyView(tx: NativeSponsoredTransaction): LegacyPolicyView {
  /* ── Structural guards first: refuse rather than emit undefined fields ── */
  const chainId = requireBigInt(tx.chainId, 'chainId');
  const nonce = requireBigInt(tx.nonce, 'nonce');
  const maxFeePerGas = requireBigInt(tx.maxFeePerGas, 'maxFeePerGas');
  const gasLimit = requireBigInt(tx.gasLimit, 'gasLimit');
  const value = requireBigInt(tx.value, 'value');
  const data = requireHexString(tx.data, 'data');
  const payer = requireAddress(tx.payer, 'payer');

  /*
   * `to` must be an EXPLICIT `null` or a 20-byte address string.
   *
   * The native model declares `to: EthAddress | null` and states that
   * "`undefined` is rejected: the intent must be explicit". Treating an absent
   * property as contract creation would silently substitute an intent the
   * caller never expressed, so `undefined` is refused here too.
   */
  if (tx.to === null) {
    // Contract creation — handled below.
  } else if (tx.to === undefined) {
    throw new PolicyAdapterError(
      'MALFORMED_INPUT',
      'to is undefined; the native model requires an explicit null for contract creation',
    );
  } else {
    requireAddress(tx.to, 'to');
  }

  /* ── Exact mappings ──────────────────────────────────────────────────── */
  const view: LegacyPolicyView = {
    // Constant discriminant. NativeSponsoredTransaction represents exactly one
    // type; the decoder rejects any other type byte. Not fabricated.
    type: TX_TYPE,

    // Narrowed, guarded: exact for every safe integer.
    chainId: toLegacyNumber(chainId, 'chainId'),
    nonce: toLegacyNumber(nonce, 'nonce'),

    // Documented conservative projection (see LEGACY_PROJECTION_LIMITATIONS).
    gasPrice: maxFeePerGas,

    // Identity mappings: same type, same meaning, same value.
    gasLimit,
    value,
    data,
    payer,
  };

  /*
   * `to`: native `null` means contract creation, which the legacy model
   * represents as an ABSENT property. Omitting the key — rather than assigning
   * `undefined` — keeps `'to' in view === false`, which is the strongest and
   * least ambiguous statement that there is no target.
   *
   * The address string is copied verbatim. It is NOT re-checksummed: `getAddress`
   * would change the casing of a lower-case input, which would be a silent
   * mutation of a value the caller may be comparing byte-for-byte.
   */
  if (tx.to !== null) {
    view.to = tx.to;
  }

  /*
   * Deliberately NOT set: v, r, s. See LEGACY_PROJECTION_LIMITATIONS. Their
   * TypeScript types are compatible with the native signature fields, which is
   * precisely why they must be omitted explicitly rather than copied.
   *
   * Deliberately NOT set: sender, verifiedSender, from, accessList, payerData,
   * maxFeePerGas, maxPriorityFeePerGas. None of these are legacy
   * SponsoredTransaction properties, and inventing them would make an
   * unsupported concept look supported.
   */

  return view;
}

/* ════════════════════════════════════════════════════════════════════════
 * Introspection helpers (read-only, for tests and reporting)
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The legacy properties this adapter can populate.
 *
 * Exported so a test can assert the output key set is exactly this, and so a
 * future consumer can reason about coverage without reading the body.
 */
export const MAPPED_LEGACY_FIELDS = Object.freeze([
  'type',
  'chainId',
  'nonce',
  'gasPrice',
  'gasLimit',
  'to',
  'value',
  'data',
  'payer',
] as const);

/** Legacy properties this adapter never populates. */
export const UNMAPPED_LEGACY_FIELDS = Object.freeze(['v', 'r', 's'] as const);
