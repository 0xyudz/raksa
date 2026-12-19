/**
 * Pharos 0x53 adapter public surface.
 *
 * Inbound 0x53 decoding, 14-field structural validation, canonical round-trip
 * verification, transaction hashing, sender recovery, and the secure
 * submission boundary. No hook-bearing composition entry is re-exported.
 */

// Types and limits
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

// Canonical RLP decoding
export {
  RlpDecodeError,
  bytesToHex,
  decodeRlp,
  hexToBytes,
} from './rlp-decoder.js';

// 14-field transaction decoding
export {
  TransactionDecodeError,
  decodeNativeSponsoredTransaction,
} from './transaction-decoder.js';

// Canonical encoding / round-trip verification
export {
  CanonicalRoundTripError,
  assertCanonicalRoundTrip,
  encodeNativeSponsoredTransaction,
  encodeNativeSponsoredTransactionHex,
} from './transaction-encoder.js';

// Transaction hash
export {
  computeTransactionHash,
  computeTransactionHashOf,
} from './transaction-hash.js';

// Verified-sender boundary
export {
  isVerified,
  verifySenderFromEnvelope,
  verifySenderFromTransaction,
} from './sender-recovery.js';

/*
 * Secure submission boundary: publishes only the boundary's public API. The
 * attestation mint capability, attestation factory and genuine-attestation
 * registry stay module-private, so callers cannot forge an attestation or
 * inject a sender, hash, verdict or evaluator. No transport is published;
 * omitting an injected transport yields SUBMISSION_DISABLED.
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
