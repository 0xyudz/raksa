/**
 * RAKSA — Native Pharos Sponsored Transaction Protocol Types
 *
 * Type declarations and protocol constants for the Pharos native sponsored
 * transaction type 0x53 (EIP-2718 envelope, 14-field RLP payload).
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_1_IMPLEMENTATION_SPECIFICATION.md (revision 2)
 * Protocol source:
 *   https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md
 *
 * SCOPE — Phase 2C.2B.1.1
 *   This module contains declarations only. It performs no encoding, no
 *   validation, no signing, and no network I/O.
 *
 * DELIBERATELY SEPARATE FROM PHASE 2A TYPES
 *   The Phase 2A `PaymentContext` / `SponsoredTransaction` types in
 *   `src/types.ts` describe a different (and incorrect) protocol shape:
 *   a single `gasPrice`, `v: number`, and no `accessList` / `payerData`.
 *   They are NOT reused here. Import from this module for type 0x53 work.
 */

import type { Address, Hex } from 'viem';

/* ────────────────────────────────────────────────────────────────────
 * Semantic value types
 *
 * These are structurally `Hex`, but naming them prevents the classic bug of
 * passing an address where raw bytes are expected (or vice versa). They are
 * aliases, not branded types, to stay compatible with viem.
 * ──────────────────────────────────────────────────────────────────── */

/** 20-byte account address, `0x`-prefixed, exactly 40 hex digits. */
export type EthAddress = Address;

/** Arbitrary-length raw bytes, `0x`-prefixed, even number of hex digits. */
export type RawBytes = Hex;

/** RLP-encoded bytes, as produced by the envelope serializer (Phase 2C.2B.1.3). */
export type RlpEncodedBytes = Hex;

/** A keccak256 digest, exactly 32 bytes. */
export type Digest32 = Hex;

/**
 * EIP-2718 `y_parity` recovery bit.
 *
 * Constrained to 0 or 1. It is NEVER 27 or 28 — the legacy `v` encoding does
 * not apply to typed transactions. Using `27` is a compile-time error.
 */
export type YParity = 0 | 1;

/* ────────────────────────────────────────────────────────────────────
 * Protocol constants
 * ──────────────────────────────────────────────────────────────────── */

/** EIP-2718 transaction type byte for Pharos sponsored transactions. */
export const TX_TYPE = 0x53 as const;

/** Maximum value of an unsigned 64-bit integer: 2^64 - 1. */
export const UINT64_MAX = (1n << 64n) - 1n;

/** Maximum value of an unsigned 256-bit integer: 2^256 - 1. */
export const UINT256_MAX = (1n << 256n) - 1n;

/**
 * secp256k1 curve order `n`.
 *
 * Signature components `r` and `s` must satisfy `0 < value < n`.
 * Note: this bound applies to `r` and `s` only — never to `y_parity`.
 */
export const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** EIP-2 low-s ceiling: `floor(n / 2)`. A valid `s` must satisfy `s <= this`. */
export const SECP256K1_HALF_N = SECP256K1_N / 2n;

/** Fixed byte width of an account address. */
export const ADDRESS_BYTE_LENGTH = 20;

/** Fixed byte width of a signature component (`r` or `s`). */
export const SIGNATURE_COMPONENT_BYTE_LENGTH = 32;

/** Fixed byte width of an EIP-2930 access-list storage key. */
export const STORAGE_KEY_BYTE_LENGTH = 32;

/** Exact byte length of an EOA payer signature carried in `payerData`. */
export const EOA_PAYER_DATA_BYTE_LENGTH = 65;

/* ────────────────────────────────────────────────────────────────────
 * EIP-2930 access list
 * ──────────────────────────────────────────────────────────────────── */

/** One `access_list` entry: an address plus the storage slots touched. */
export interface AccessListItem {
  readonly address: EthAddress;
  readonly storageKeys: readonly RawBytes[];
}

/* ────────────────────────────────────────────────────────────────────
 * Transaction envelope (14 fields, indices 0..13)
 *
 * The payload is `TX_TYPE ‖ rlp([field_0 … field_13])`. The split below
 * mirrors the signature boundary: fields 0..10 are signed by the sender,
 * fields 11..13 ARE the sender signature.
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Fields 0..10 — the unsigned portion of the payload.
 *
 * These are exactly the fields covered by `sender_digest`. All protocol
 * integers are `bigint`: JavaScript `number` cannot represent uint64 values
 * above 2^53 exactly.
 */
export interface NativeSponsoredTransactionUnsigned {
  /** Field 0 — `chain_id`, uint64. */
  readonly chainId: bigint;
  /** Field 1 — `nonce`, uint64: the SENDER's account nonce. */
  readonly nonce: bigint;
  /** Field 2 — `max_priority_fee_per_gas`, uint64. */
  readonly maxPriorityFeePerGas: bigint;
  /** Field 3 — `max_fee_per_gas`, uint64. */
  readonly maxFeePerGas: bigint;
  /** Field 4 — `gas_limit`, uint64. */
  readonly gasLimit: bigint;
  /**
   * Field 5 — `to`, 20-byte address.
   *
   * `null` means contract creation and encodes as an empty byte string.
   * `undefined` is rejected: the intent must be explicit.
   */
  readonly to: EthAddress | null;
  /** Field 6 — `value`, uint256. */
  readonly value: bigint;
  /** Field 7 — `data`, raw bytes (may be empty). */
  readonly data: RawBytes;
  /** Field 8 — `access_list`, EIP-2930 entries (may be empty). */
  readonly accessList: readonly AccessListItem[];
  /** Field 9 — `payer`, 20-byte non-zero address funding gas from its vault. */
  readonly payer: EthAddress;
  /**
   * Field 10 — `payer_data`, raw bytes.
   *
   * Exactly 65 bytes (`r ‖ s ‖ y_parity`) when the payer account has empty
   * code. Opaque contract-specific data when the payer has code. The
   * authorization kind is determined by the payer's account code — a
   * contextual check — and MUST NOT be inferred from this field alone.
   */
  readonly payerData: RawBytes;
}

/** Fields 11..13 — the sender's ECDSA signature. */
export interface SenderSignature {
  /** Field 11 — `y_parity`, 0 or 1. */
  readonly yParity: YParity;
  /** Field 12 — `r`, 32 bytes, `0 < r < n`. */
  readonly r: RawBytes;
  /** Field 13 — `s`, 32 bytes, `0 < s <= n/2`. */
  readonly s: RawBytes;
}

/** The complete signed envelope: fields 0..13. */
export interface NativeSponsoredTransaction
  extends NativeSponsoredTransactionUnsigned {
  readonly senderSignature: SenderSignature;
}

/* ────────────────────────────────────────────────────────────────────
 * PaymentContext — Solidity ABI domain (NOT RLP)
 *
 * Passed to `ISponsor.willPay(PaymentContext)` (selector 0x1e0cf379) for a
 * payer that has account code. Exactly eight top-level fields, in this order.
 *
 * ENCODING: Solidity ABI calldata. This struct is never RLP-encoded and never
 * placed in the transaction payload. ABI encoding is Phase 2C.2B.1.2 scope;
 * this phase only declares the shape.
 * ──────────────────────────────────────────────────────────────────── */

/** One element of `PaymentContext.calls`. The protocol requires exactly one. */
export interface SponsoredCall {
  /** Destination; the zero address for contract creation. */
  readonly to: EthAddress;
  /** Native value transferred from the sender. */
  readonly value: bigint;
  /** Call data. */
  readonly data: RawBytes;
}

/** On-chain authorization context for a contract payer. */
export interface PaymentContext {
  /** Solidity `uint256`. */
  readonly chainId: bigint;
  /** Solidity `address` — recovered from the sender signature, not a payload field. */
  readonly sender: EthAddress;
  /** Solidity `uint64`. */
  readonly nonce: bigint;
  /** Solidity `uint64`. */
  readonly gasLimit: bigint;
  /** Solidity `uint256`. */
  readonly maxFeePerGas: bigint;
  /** Solidity `uint256`. */
  readonly maxPriorityFeePerGas: bigint;
  /** Solidity `Call[]` — exactly one element. */
  readonly calls: readonly SponsoredCall[];
  /** Solidity `bytes` — `payer_data` passed through unchanged; MAY be empty. */
  readonly payerData: RawBytes;
}

/* ────────────────────────────────────────────────────────────────────
 * Serialization I/O (populated by Phase 2C.2B.1.3)
 * ──────────────────────────────────────────────────────────────────── */

/** Input to envelope serialization. */
export interface SerializationInput {
  readonly transaction: NativeSponsoredTransaction;
}

/** Output of envelope serialization. */
export interface SerializationOutput {
  /** `0x53 ‖ rlp(14 fields)`. */
  readonly serialized: RlpEncodedBytes;
  /** `keccak256(serialized)` over the complete signed envelope. */
  readonly transactionHash: Digest32;
  /** Byte length of `serialized`. */
  readonly byteLength: number;
}

/* ────────────────────────────────────────────────────────────────────
 * Validation result types
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Error severity.
 *
 * `error` blocks serialization. `warning` is advisory and never blocks; it is
 * used where a purely static check cannot decide validity because the answer
 * depends on contextual state (for example, the payer's account code).
 */
export type ValidationSeverity = 'error' | 'warning';

/** A single static validation finding. */
export interface ValidationError {
  /** Stable machine-readable code, e.g. `INTEGER_OUT_OF_RANGE`. */
  readonly code: string;
  /** Dotted path of the offending field, e.g. `senderSignature.s`. */
  readonly field: string;
  /** Human-readable explanation. Never contains secrets. */
  readonly message: string;
  /** Whether this finding blocks serialization. */
  readonly severity: ValidationSeverity;
  /**
   * Non-sensitive diagnostic context (lengths, stringified numbers).
   * MUST NOT carry key material, signatures, or payer data contents.
   */
  readonly actual?: string | number | boolean;
}

/** The result of a static validation pass. */
export interface ValidationResult {
  /** `true` only when no finding has severity `error`. */
  readonly valid: boolean;
  /** All findings, errors and warnings, in deterministic order. */
  readonly errors: readonly ValidationError[];
}

/* ────────────────────────────────────────────────────────────────────
 * Serialization error
 * ──────────────────────────────────────────────────────────────────── */

/** Raised when serialization cannot proceed. Carries no secret material. */
export class SerializationError extends Error {
  constructor(
    /** The operation that failed, e.g. `serializeNativeSponsoredTransaction`. */
    readonly operation: string,
    /** Why it failed. */
    readonly reason: string,
    /** Optional underlying cause. */
    readonly cause?: unknown,
  ) {
    super(`${operation}: ${reason}`);
    this.name = 'SerializationError';
  }
}
