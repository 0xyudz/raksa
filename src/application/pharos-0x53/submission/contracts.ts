/**
 * RAKSA 0x53 submission contract vocabulary.
 *
 * Defines the outcome taxonomy, non-evidence result variants, attestation
 * contract, and injected transport seam shared by the submission boundary.
 */

import type { PolicyValidationResult } from '../../../types.js';
import type {
  Digest32,
  EthAddress,
} from '../../native-sponsored-transaction/protocol.js';

/** Stable protocol identifier bound into every attestation. */
export const SUBMISSION_PROTOCOL = 'pharos-native-sponsored/0x53' as const;

/** The only native transaction type this boundary accepts. */
export const SUBMISSION_TRANSACTION_TYPE = 0x53 as const;

/* Result taxonomy. `outcome` is the decision class; `code` (where present) is
 * the precise machine-readable reason, so an infrastructure condition is never
 * confused with a policy decline. */

export type SubmissionOutcome =
  /** The input object was not shaped as this API requires (incl. forged keys). */
  | 'INVALID_INPUT'
  /** Verification rejected the envelope: malformed, non-canonical, or bad signature. */
  | 'ENVELOPE_INVALID'
  /** The envelope is a valid transaction of a type this build does not implement. */
  | 'ENVELOPE_INDETERMINATE'
  /** The envelope decoded to a different chain than the one requested. */
  | 'CHAIN_MISMATCH'
  /** Verification passed but the transaction could not be projected for policy. */
  | 'ADAPTER_REJECTED'
  /** The policy engine conclusively refused. THIS is Challenge 01 decline evidence. */
  | 'POLICY_DENIED'
  /** A mandatory rule could not be decided. NOT a decline — an absence of answer. */
  | 'POLICY_INDETERMINATE'
  /** The policy engine threw, or the composition failed before producing a verdict. */
  | 'POLICY_EVALUATION_ERROR'
  /** No transport was supplied: submission is not enabled in this build. */
  | 'SUBMISSION_DISABLED'
  /** Internal binding check failed after approval. Nothing was submitted. */
  | 'ATTESTATION_FAILURE'
  /** The injected local transport accepted the attested payload. NOT on-chain success. */
  | 'LOCAL_TRANSPORT_SUCCESS'
  /** The injected local transport refused or threw. NOT a policy decline. */
  | 'LOCAL_TRANSPORT_FAILURE';

/**
 * Common shape of every outcome that did NOT reach the transport.
 *
 * `submitted: false` and `transportInvocationCount: 0` are literal types, so a
 * consumer cannot widen them and a producer cannot claim otherwise.
 */
export interface SubmissionNotSubmitted {
  readonly submitted: false;
  readonly transportInvocationCount: 0;
  readonly reason: string;
}

export interface SubmissionInvalidInput extends SubmissionNotSubmitted {
  readonly outcome: 'INVALID_INPUT';
}

export interface SubmissionEnvelopeInvalid extends SubmissionNotSubmitted {
  readonly outcome: 'ENVELOPE_INVALID';
  /** Stage the verification pipeline failed in. */
  readonly stage: string;
  /** Precise adapter error code (`INVALID_HEX`, `TRAILING_BYTES`, `RECOVERY_FAILED`, …). */
  readonly code: string;
}

export interface SubmissionEnvelopeIndeterminate extends SubmissionNotSubmitted {
  readonly outcome: 'ENVELOPE_INDETERMINATE';
  readonly stage: string;
  /** Always `UNSUPPORTED_TRANSACTION_TYPE` today; typed as string for forward compat. */
  readonly code: string;
}

export interface SubmissionChainMismatch extends SubmissionNotSubmitted {
  readonly outcome: 'CHAIN_MISMATCH';
  readonly expectedChainId: bigint;
  readonly actualChainId: bigint;
}

/**
 * The attestation, and only the attestation, reaches the transport.
 *
 * Every field is bound at construction and frozen. `payloadBytes` is an accessor
 * returning a FRESH copy: a caller (or the transport) cannot retain a reference
 * and mutate the attested bytes afterwards.
 */
export interface SubmissionAttestation {
  /** Protocol identifier, always `pharos-native-sponsored/0x53`. */
  readonly protocol: typeof SUBMISSION_PROTOCOL;
  /** Chain the submission is bound to, decoded from the envelope. */
  readonly chainId: bigint;
  /** Native transaction type, always 0x53. */
  readonly transactionType: typeof SUBMISSION_TRANSACTION_TYPE;
  /** keccak256 of the complete canonical typed envelope. */
  readonly transactionHash: Digest32;
  /** Sender recovered from THIS envelope. Never caller-supplied. */
  readonly sender: EthAddress;
  /** The policy engine's verdict, frozen. */
  readonly policy: PolicyValidationResult;
  /** keccak256 of the canonical payload bytes. Equals `transactionHash` by construction. */
  readonly envelopeDigest: Digest32;
  /** Length in bytes of the canonical payload. */
  readonly payloadByteLength: number;
  /** Canonical lowercase `0x` hex — the exact wire payload. */
  readonly payloadHex: string;
  /** A FRESH copy of the canonical payload bytes on every access. */
  readonly payloadBytes: Uint8Array;
}

/* Transport interface: injected, narrow, never shipped by this module. */

/**
 * What the transport receives.
 *
 * No raw caller string and no mutable `Uint8Array`: `payloadHex` is an immutable
 * primitive derived from the attestation's canonical bytes.
 */
export interface TransportSubmission {
  readonly attestation: SubmissionAttestation;
  readonly payloadHex: string;
}

/** What the transport reports back. `accepted` means "the local transport took it". */
export interface TransportOutcome {
  readonly accepted: boolean;
  readonly detail?: string;
}

/**
 * The transport seam. Callers inject one; this module ships none, and
 * supplying none yields `SUBMISSION_DISABLED`.
 */
export interface SubmissionTransport {
  submit(submission: TransportSubmission): TransportOutcome | Promise<TransportOutcome>;
}
