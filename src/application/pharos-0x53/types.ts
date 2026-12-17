/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: shared types, limits, results
 *
 * This module is the *new* isolated 0x53 boundary introduced by R12.2 (Option A
 * from `reports/R12.1/ARCHITECTURE_DECISION.md`). It adds an inbound decoder, a
 * transaction-hash function, and a verified-sender result — none of which exist
 * in the frozen native module.
 *
 * ── WHAT THIS MODULE IS NOT ─────────────────────────────────────────────
 * It is NOT a second implementation of the protocol. It contains no RLP
 * *encoder*, no digest construction, and no ECDSA recovery of its own. Those
 * live in the frozen `native-sponsored-transaction/` modules and are imported
 * read-only. This module only *orchestrates* them and adds a decoder in front.
 *
 * ── FROZEN-FILE POLICY ──────────────────────────────────────────────────
 * Every symbol imported from `../native-sponsored-transaction/**` is imported,
 * never modified. No frozen file is edited by R12.2.
 *
 * Specification baseline:
 *   PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
 *   code-tsao/pharos-sponsored-tx-challenge-starter-kit@9e5d8d6 -> lib/sponsored_tx.js
 */

import type {
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
  RlpEncodedBytes,
  ValidationError,
} from '../native-sponsored-transaction/protocol.js';

/* ────────────────────────────────────────────────────────────────────
 * Resource limits
 *
 * The decoder consumes attacker-controlled bytes. The specification does
 * not prescribe an envelope size cap, so these are local defensive bounds,
 * not protocol rules. They are deliberately generous enough that any
 * realistically valid transaction passes, while still bounding memory and
 * recursion for a hostile input.
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Maximum accepted envelope size, in bytes.
 *
 * 1 MiB. A 14-field transaction carries one `data` blob, one `payer_data`
 * blob, and an access list; block gas limits bound calldata long before this
 * figure. The cap exists so a hostile 100 MB input cannot be buffered.
 */
export const MAX_ENVELOPE_BYTES = 1024 * 1024;

/**
 * Maximum RLP nesting depth.
 *
 * A 0x53 payload is at most four levels deep:
 *   transaction list -> access-list entry list -> storage-key list.
 * Sixteen leaves headroom for malformed-but-shallow inputs while making
 * stack exhaustion unreachable.
 */
export const MAX_RLP_DEPTH = 16;

/**
 * Maximum number of RLP items decoded from one envelope.
 *
 * Bounds the total work a single input can cause, independently of depth.
 */
export const MAX_RLP_ITEMS = 4096;

/** Exact number of fields in a 0x53 payload list. */
export const FIELD_COUNT = 14;

/** Positional field indices, named so no magic number appears in the code. */
export const FIELD_INDEX = {
  chainId: 0,
  nonce: 1,
  maxPriorityFeePerGas: 2,
  maxFeePerGas: 3,
  gasLimit: 4,
  to: 5,
  value: 6,
  data: 7,
  accessList: 8,
  payer: 9,
  payerData: 10,
  yParity: 11,
  r: 12,
  s: 13,
} as const;

/* ────────────────────────────────────────────────────────────────────
 * Decoded RLP tree
 *
 * The decoder produces this neutral tree. Field interpretation happens in a
 * separate stage so that "is this valid RLP?" and "is this a valid 0x53
 * transaction?" are independently testable and independently reportable.
 * ──────────────────────────────────────────────────────────────────── */

/** A decoded RLP item: either a byte string or a list of items. */
export type RlpItem =
  | { readonly kind: 'bytes'; readonly value: Uint8Array }
  | { readonly kind: 'list'; readonly items: readonly RlpItem[] };

/* ────────────────────────────────────────────────────────────────────
 * Error taxonomy
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Stable, machine-readable failure codes.
 *
 * Callers may branch on these without parsing message text. Every code maps
 * to exactly one stage below.
 */
export type AdapterErrorCode =
  /* Input framing */
  | 'INVALID_HEX'
  | 'EMPTY_INPUT'
  | 'INPUT_TOO_LARGE'
  | 'UNSUPPORTED_TRANSACTION_TYPE'
  /* RLP structure */
  | 'TRUNCATED_INPUT'
  | 'TRAILING_BYTES'
  | 'NON_CANONICAL_LENGTH'
  | 'NON_CANONICAL_SINGLE_BYTE'
  | 'NON_CANONICAL_INTEGER'
  | 'NON_CANONICAL_ENCODING'
  | 'NESTING_TOO_DEEP'
  | 'ITEM_BUDGET_EXCEEDED'
  | 'UNEXPECTED_LIST'
  | 'UNEXPECTED_BYTE_STRING'
  /* Field structure */
  | 'WRONG_FIELD_COUNT'
  | 'INTEGER_OUT_OF_RANGE'
  | 'INVALID_ADDRESS_LENGTH'
  | 'INVALID_STORAGE_KEY_LENGTH'
  | 'INVALID_ACCESS_LIST_STRUCTURE'
  | 'INVALID_YPARITY'
  | 'INVALID_SIGNATURE_SCALAR'
  /* Frozen-module delegation */
  | 'STATIC_VALIDATION_FAILED'
  | 'SERIALIZATION_FAILED'
  | 'RECOVERY_FAILED'
  /* Anything unforeseen — always fail closed */
  | 'UNEXPECTED_FAILURE';

/** The pipeline stage a failure was detected in. */
export type VerificationStage =
  | 'DECODE'
  | 'STRUCTURE'
  | 'VALIDATION'
  | 'DIGEST'
  | 'RECOVERY'
  | 'HASH';

/* ────────────────────────────────────────────────────────────────────
 * Verified-sender result
 *
 * The security boundary. Three states, and only one of them carries an
 * address. There is no fourth "assume verified" state and no default.
 * ──────────────────────────────────────────────────────────────────── */

/**
 * A transaction that passed every check, with its cryptographically recovered
 * sender.
 *
 * Constructible only by `verifySenderFromEnvelope` / `verifySenderFromTransaction`
 * after decoding, static validation, canonical round-trip, digest construction
 * and ECDSA recovery have all succeeded. No exported function accepts a
 * caller-supplied sender, so this state cannot be asserted by a caller.
 */
export interface VerifiedSender {
  readonly status: 'VERIFIED';
  /** Address recovered from `(y_parity, r, s)` over `sender_digest`. */
  readonly sender: EthAddress;
  /** `keccak256` over the complete signed 0x53 envelope. */
  readonly transactionHash: Digest32;
  /** `sender_digest` the signature was verified against. */
  readonly senderDigest: Digest32;
  /** The canonical envelope bytes the sender was verified over. */
  readonly serialized: RlpEncodedBytes;
  /** The decoded transaction that was verified. */
  readonly transaction: NativeSponsoredTransaction;
}

/** A rejection. Never carries an address. */
export interface VerificationFailure {
  /**
   * `INVALID`  — the input was malformed, non-canonical, structurally or
   *              cryptographically invalid. A definite negative answer.
   * `INDETERMINATE` — verification could not be attempted because this
   *              adapter does not support the input (for example, a
   *              non-0x53 transaction type). NOT a pass and NOT a rejection
   *              of the transaction itself.
   */
  readonly status: 'INVALID' | 'INDETERMINATE';
  /** Which stage produced the failure. */
  readonly stage: VerificationStage;
  /** Stable machine-readable code. */
  readonly code: AdapterErrorCode;
  /** Human-readable explanation. Never contains secret material. */
  readonly reason: string;
  /** Structured findings, when the failure came from static validation. */
  readonly details?: readonly ValidationError[];
}

/** The complete result of a sender-verification attempt. */
export type SenderVerificationResult = VerifiedSender | VerificationFailure;
