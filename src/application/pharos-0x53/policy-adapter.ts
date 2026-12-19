/**
 * Native 0x53 transaction → legacy policy view adapter.
 *
 * Pure, deterministic projection from the 14-field NativeSponsoredTransaction
 * model onto the Partial<SponsoredTransaction> shape validatePolicy accepts.
 * It performs no recovery, verification, decoding, hashing or network access,
 * and cannot produce or accept a verified sender.
 *
 * A field is mapped only when the legacy slot has the same meaning; otherwise
 * it is projected conservatively or omitted, never invented. Departures from
 * identity mapping are enumerated in LEGACY_PROJECTION_LIMITATIONS.
 *
 * Spec: PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
 */

import type { SponsoredTransaction } from '../../types.js';
import type { NativeSponsoredTransaction } from '../native-sponsored-transaction/protocol.js';
import { TX_TYPE } from '../native-sponsored-transaction/protocol.js';

// Derived from the legacy model so this module needs no direct `viem` import.
type LegacyHex = SponsoredTransaction['data'];
type LegacyAddress = SponsoredTransaction['payer'];

/* Result type */

/**
 * The legacy policy view, aliased to the exact type validatePolicy accepts so
 * the adapter cannot drift from its consumer. `Partial` because several
 * legacy fields are intentionally absent (see LEGACY_PROJECTION_LIMITATIONS).
 */
export type LegacyPolicyView = Partial<SponsoredTransaction>;

/* Errors */

/** Stable failure codes. Every code is a refusal, never a fallback. */
export type PolicyAdapterErrorCode =
  /**
   * A `bigint` field cannot be represented exactly as a JavaScript `number`;
   * refused rather than rounded.
   */
  | 'INTEGER_NOT_SAFE'
  /** A field that must be non-negative was negative. */
  | 'NEGATIVE_INTEGER'
  /** The input does not structurally match `NativeSponsoredTransaction`. */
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

/* Documented projection limitations: every non-identity mapping */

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

/** Complete, exhaustive, frozen list of non-identity mappings. */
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

/* Runtime structural guards: refusals, not coercions */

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
 * `Number.MAX_SAFE_INTEGER` is 2^53 − 1; above that `Number(value)` rounds, and
 * a rounded chain id or nonce is a different transaction than the one verified.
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

/* The mapping */

/**
 * Project a verified native 0x53 transaction onto the legacy policy view.
 *
 * Pure and deterministic; the input is never mutated and unknown properties
 * (including a caller-injected sender) are not copied. It takes no sender
 * argument, returns no sender field, and cannot certify an identity.
 *
 * @param tx A decoded `NativeSponsoredTransaction`.
 * @returns The legacy view, safe to pass as the first argument of `validatePolicy`.
 * @throws {PolicyAdapterError} `MALFORMED_INPUT` for a missing or mistyped field;
 *   `NEGATIVE_INTEGER` / `INTEGER_NOT_SAFE` if a uint64 cannot be represented
 *   exactly as a `number`.
 */
export function toLegacyPolicyView(tx: NativeSponsoredTransaction): LegacyPolicyView {
  // Structural guards first: refuse rather than emit undefined fields.
  const chainId = requireBigInt(tx.chainId, 'chainId');
  const nonce = requireBigInt(tx.nonce, 'nonce');
  const maxFeePerGas = requireBigInt(tx.maxFeePerGas, 'maxFeePerGas');
  const gasLimit = requireBigInt(tx.gasLimit, 'gasLimit');
  const value = requireBigInt(tx.value, 'value');
  const data = requireHexString(tx.data, 'data');
  const payer = requireAddress(tx.payer, 'payer');

  // `to` must be an explicit `null` or a 20-byte address string; `undefined`
  // is rejected rather than treated as contract creation.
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

  // Exact mappings
  const view: LegacyPolicyView = {
    // Constant discriminant; the decoder rejects any other type byte.
    type: TX_TYPE,

    // Narrowed, guarded: exact for every safe integer.
    chainId: toLegacyNumber(chainId, 'chainId'),
    nonce: toLegacyNumber(nonce, 'nonce'),

    // Conservative projection (see LEGACY_PROJECTION_LIMITATIONS).
    gasPrice: maxFeePerGas,

    gasLimit,
    value,
    data,
    payer,
  };

  // Native `null` (contract creation) maps to an ABSENT legacy property.
  // Address strings are copied verbatim and never re-checksummed.
  if (tx.to !== null) {
    view.to = tx.to;
  }

  // Deliberately NOT set: v, r, s (see LEGACY_PROJECTION_LIMITATIONS), nor
  // sender, verifiedSender, from, accessList, payerData, maxFeePerGas,
  // maxPriorityFeePerGas — none are legacy SponsoredTransaction properties.

  return view;
}

/* Introspection helpers (read-only, for tests and reporting) */

/**
 * The legacy properties this adapter can populate.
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
