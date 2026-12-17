/**
 * RAKSA — R12.2 Dedicated Pharos 0x53 Adapter: public surface
 *
 * The adapter's single entry point. Importable by direct module path:
 *
 *     import { verifySenderFromEnvelope } from './application/pharos-0x53/index.js';
 *
 * ── WHY A DIRECT PATH AND NOT A BARREL RE-EXPORT ────────────────────────
 * `src/index.ts` and `native-sponsored-transaction/index.ts` are both frozen
 * (R12.1 §8.1 / R12.2 baseline). Neither may be edited to expose this module.
 * Importing by path is the codebase's established convention for post-freeze
 * modules — see `src/application/preflight/index.ts` L28-34, which documents
 * exactly this situation for `runPreflight`.
 *
 * ── SCOPE ───────────────────────────────────────────────────────────────
 * Inbound 0x53 decoding, 14-field structural validation, canonical round-trip
 * verification, transaction hashing, and sender recovery into a three-state
 * result.
 *
 * NOT IN THIS MODULE:
 *   - Guard / middleware / sponsor-service integration (deferred, R12.3+)
 *   - Any production call site for `verifiedSender` (deferred)
 *   - Payer authorization (`recoverPayer`, `willPay`, `PaymentContext` ABI)
 *   - RPC, network I/O, broadcasting, signing, key handling
 *
 * `SENDER_ALLOWLIST` is NOT operational. This module makes sender recovery
 * *possible*; nothing wires it into policy evaluation yet.
 */

/* ── Types and limits ──────────────────────────────────────────────────── */
export type {
  AdapterErrorCode,
  RlpItem,
  SenderVerificationResult,
  VerificationFailure,
  VerificationStage,
  VerifiedSender,
} from './types.js';
export {
  FIELD_COUNT,
  FIELD_INDEX,
  MAX_ENVELOPE_BYTES,
  MAX_RLP_DEPTH,
  MAX_RLP_ITEMS,
} from './types.js';

/* ── Canonical RLP decoding ────────────────────────────────────────────── */
export {
  RlpDecodeError,
  bytesToHex,
  decodeRlp,
  hexToBytes,
} from './rlp-decoder.js';

/* ── 14-field transaction decoding ─────────────────────────────────────── */
export {
  TransactionDecodeError,
  decodeNativeSponsoredTransaction,
} from './transaction-decoder.js';

/* ── Canonical encoding / round-trip verification ──────────────────────── */
export {
  CanonicalRoundTripError,
  assertCanonicalRoundTrip,
  encodeNativeSponsoredTransaction,
  encodeNativeSponsoredTransactionHex,
} from './transaction-encoder.js';

/* ── Transaction hash ──────────────────────────────────────────────────── */
export {
  computeTransactionHash,
  computeTransactionHashOf,
} from './transaction-hash.js';

/* ── Verified-sender boundary ──────────────────────────────────────────── */
export {
  isVerified,
  verifySenderFromEnvelope,
  verifySenderFromTransaction,
} from './sender-recovery.js';

/* ── R12.3k (W2.1): secure submission boundary ───────────────────────────
 *
 * The R12.3j boundary was complete but unpublished: no supported entry point
 * exposed it, so a consumer could not reach it without a deep import, and deep
 * imports are refused by the export map.
 *
 * This is the deliberate, supported publication. It re-exports the boundary's
 * PUBLIC API and nothing else. What is deliberately NOT re-exported, because it
 * must remain module-private to the boundary:
 *
 *   - the attestation mint capability (a module-private unique symbol),
 *   - the attestation factory, and
 *   - the genuine-attestation identity registry.
 *
 * Those three are unreachable here: the boundary does not export them at all, so
 * a re-export cannot name them. A caller therefore still cannot construct an
 * attestation, cannot supply a trusted sender, transaction hash or verdict, and
 * cannot substitute the pinned evaluation path — the boundary derives all four
 * itself and accepts only `{ envelope, policy, chainId }`.
 *
 * The hook-bearing evaluation entry stays out of production: this barrel does
 * not re-export it, and the boundary calls only the pinned entry with exactly
 * two arguments.
 *
 * No transport is published. W2 ships none, so `submitVerifiedEnvelope` without
 * an injected transport yields `SUBMISSION_DISABLED`.
 */

export {
  ATLANTIC_CHAIN_ID,
  SUBMISSION_PROTOCOL,
  SUBMISSION_TRANSACTION_TYPE,
  isGenuineAttestation,
  isLocalTransportSuccess,
  isPolicyDecline,
  isTransportReached,
  submitVerifiedEnvelope,
  verifyAttestationBinding,
} from './submission.js';

export type {
  SubmissionAdapterRejected,
  SubmissionAttestation,
  SubmissionAttestationFailure,
  SubmissionChainMismatch,
  SubmissionDisabled,
  SubmissionEnvelopeIndeterminate,
  SubmissionEnvelopeInvalid,
  SubmissionEvidence,
  SubmissionInput,
  SubmissionInvalidInput,
  SubmissionNotSubmitted,
  SubmissionOutcome,
  SubmissionPolicyDenied,
  SubmissionPolicyEvaluationError,
  SubmissionPolicyIndeterminate,
  SubmissionResult,
  SubmissionTransport,
  SubmissionTransportFailure,
  SubmissionTransportSuccess,
  TransportOutcome,
  TransportSubmission,
} from './submission.js';
