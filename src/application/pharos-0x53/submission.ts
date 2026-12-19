/**
 * Secure submission boundary for raw 0x53 envelopes.
 *
 * Pipeline:
 *
 *     raw envelope
 *       -> input validation              (this module; total, rejects extras)
 *       -> native 0x53 decoding          )  inside evaluatePolicyForEnvelopePinned
 *       -> canonical RLP validation      )  (single implementation, not duplicated)
 *       -> sender recovery               )
 *       -> transaction hash              )
 *       -> pinned policy evaluation      )  PRODUCTION_COMPOSITION_HOOKS, no hooks
 *       -> approval gate                 (isCompositionApproved; not a parallel rule)
 *       -> canonical re-encode           (this module; the byte binding)
 *       -> immutable submission attestation
 *       -> transport
 *
 * Three properties define the boundary:
 *
 * 1. No caller-supplied trust. The input is exactly {envelope, policy, chainId}.
 *    Sender, hash, verdict, approval and attestation are derived internally and
 *    cannot be injected. Unknown and explicitly forbidden keys are rejected at
 *    runtime, so a "trusted" value cannot be smuggled past the type system.
 *
 * 2. Byte binding. The transport payload is re-encoded from the verified
 *    transaction by the frozen encoder and re-hashed. It is compared byte-for-byte
 *    with the caller's envelope and against the verifier's hash; any difference
 *    means nothing is submitted. `VerifiedSender.serialized` is the caller's
 *    original string and may echo non-canonical hex casing, so it is never used
 *    as the payload.
 *
 * 3. No forgeable attestation. The attestation is built only by a module-private
 *    factory requiring a `unique symbol` capability that is not exported, and
 *    clones are rejected by an identity check (`isGenuineAttestation`). Runtime
 *    immutability is `Object.freeze` plus accessors returning fresh copies.
 *
 * This module performs no RPC, network, broadcast, signing, key handling,
 * `willPay`, or quota consumption. The transport is injected; none is shipped.
 * Decoding, RLP, hashing and recovery are not duplicated here.
 *
 * Specification baseline:
 *   PharosNetwork/pharos-proposal@64682a4 -> proposals/sponsored_transaction.md
 */

import type { PolicySet, PolicyValidationResult } from '../../types.js';
import type {
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
} from '../native-sponsored-transaction/protocol.js';
import type { PolicyEvaluationResult } from './policy-evaluation.js';
import { evaluatePolicyForEnvelopePinned, isCompositionApproved } from './policy-evaluation.js';
import type { VerifiedSender } from './types.js';
import { deepFreeze } from './immutability.js';
import { bytesToHex, hexToBytes } from './rlp-decoder.js';
import { encodeNativeSponsoredTransactionHex } from './transaction-encoder.js';
import { computeTransactionHash } from './transaction-hash.js';
import { MAX_ENVELOPE_BYTES } from './types.js';

/* Constants. */

/** Stable protocol identifier bound into every attestation. */
export const SUBMISSION_PROTOCOL = 'pharos-native-sponsored/0x53' as const;

/** The only native transaction type this boundary accepts. */
export const SUBMISSION_TRANSACTION_TYPE = 0x53 as const;

/**
 * Pharos Atlantic chain id, exported for tests and callers.
 *
 * Not a default: `chainId` is a required input member, so a caller cannot omit
 * chain binding and still succeed.
 */
export const ATLANTIC_CHAIN_ID = 688689n;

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

/* Evidence carried on the result. */

/**
 * Evidence for the identity and verdict that were approved.
 *
 * Every field is copied from the single `CompositionPolicyEvaluated` object
 * returned by `evaluatePolicyForEnvelopePinned`, or from the attestation minted
 * from it. Nothing is re-decoded, re-hashed, re-recovered, re-evaluated, or read
 * from caller input, so the evidence and verdict are bound as data.
 *
 * Deliberately absent: submission/execution flags (submission state lives in the
 * result's own `submitted` field), an approval boolean (`policy.passed` and
 * `policy.conclusive` are the engine's own), the caller's original `serialized`
 * string, and any attestation.
 *
 * The interface is fully `readonly`, and the nested transaction and policy
 * verdict are deep-frozen before construction (see `sealEvidencePayloads`), so
 * no value reachable from a returned evidence object can be changed.
 */
export interface SubmissionEvidence {
  /**
   * Always `'VERIFIED'`.
   *
   * This literal is the structural guarantee that evidence is only ever
   * attached to a result whose sender verification actually succeeded. There is
   * no way to construct evidence for an `INVALID` or `INDETERMINATE`
   * verification, because no evidence object is produced on those paths at all.
   */
  readonly verification: 'VERIFIED';
  /** Address recovered from THIS envelope's signature. Never caller-supplied. */
  readonly sender: EthAddress;
  /** keccak256 over the complete canonical 0x53 envelope that was verified. */
  readonly transactionHash: Digest32;
  /** The `sender_digest` the signature was verified against. */
  readonly senderDigest: Digest32;
  /**
   * The chain id the evaluation was actually bound to, decoded from the
   * envelope — not the `chainId` the caller requested.
   */
  readonly chainId: bigint;
  /** The decoded transaction that was verified. */
  readonly transaction: NativeSponsoredTransaction;
  /**
   * The policy engine's own verdict, present exactly when `policyVerdict` is
   * `'CARRIED'`.
   *
   * Where the enclosing result also exposes a top-level `policy` field
   * (`POLICY_DENIED`, `POLICY_INDETERMINATE`), this is the SAME OBJECT, so the
   * two can never disagree.
   */
  readonly policy?: PolicyValidationResult;
  /**
   * Whether a policy verdict accompanies this evidence.
   *
   *  - `'CARRIED'`      `policy` is present and is the engine's own verdict.
   *  - `'UNAVAILABLE'`  verification succeeded but no verdict exists for this
   *                     outcome (adapter rejection, engine throw), or the
   *                     verdict was never computed.
   *
   * This is an explicit presence flag rather than an optional-field
   * convention, so a consumer cannot mistake "no verdict" for "verdict with
   * falsey fields".
   */
  readonly policyVerdict: 'CARRIED' | 'UNAVAILABLE';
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

export interface SubmissionAdapterRejected extends SubmissionNotSubmitted {
  readonly outcome: 'ADAPTER_REJECTED';
  readonly code: string;
  /** Verification succeeded; the evidence for that verified identity. */
  readonly evidence: SubmissionEvidence;
}

export interface SubmissionPolicyDenied extends SubmissionNotSubmitted {
  readonly outcome: 'POLICY_DENIED';
  /** The engine's own verdict, unmodified. */
  readonly policy: PolicyValidationResult;
  /** Same verified identity and verdict, carried together. */
  readonly evidence: SubmissionEvidence;
}

export interface SubmissionPolicyIndeterminate extends SubmissionNotSubmitted {
  readonly outcome: 'POLICY_INDETERMINATE';
  readonly policy: PolicyValidationResult;
  readonly evidence: SubmissionEvidence;
}

export interface SubmissionPolicyEvaluationError extends SubmissionNotSubmitted {
  readonly outcome: 'POLICY_EVALUATION_ERROR';
  readonly code: string;
  /**
   * Present when verification had already succeeded before the engine failed.
   *
   * Absent only when the composition itself threw before producing any
   * verification (`COMPOSITION_THREW`), in which case there is no verified
   * identity to report and inventing one would be fabrication.
   */
  readonly evidence?: SubmissionEvidence;
}

export interface SubmissionDisabled extends SubmissionNotSubmitted {
  readonly outcome: 'SUBMISSION_DISABLED';
  /**
   * Evidence for the identity and verdict that were approved.
   *
   * This outcome is reachable only after verification succeeded, the chain
   * matched, the approval gate passed, the byte binding held, and the
   * attestation was minted. It always carries evidence.
   */
  readonly evidence: SubmissionEvidence;
}

export interface SubmissionAttestationFailure extends SubmissionNotSubmitted {
  readonly outcome: 'ATTESTATION_FAILURE';
  readonly code: string;
  /** Verification and approval both succeeded before the binding check failed. */
  readonly evidence: SubmissionEvidence;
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

export interface SubmissionTransportSuccess {
  readonly outcome: 'LOCAL_TRANSPORT_SUCCESS';
  readonly submitted: true;
  readonly transportInvocationCount: 1;
  readonly reason: string;
  readonly attestation: SubmissionAttestation;
  /** Exactly the payload the transport received. */
  readonly payloadHex: string;
  readonly transactionHash: Digest32;
  readonly sender: EthAddress;
  readonly chainId: bigint;
  /** Evidence for the identity that was verified and approved. */
  readonly evidence: SubmissionEvidence;
  readonly transportDetail?: string;
}

export interface SubmissionTransportFailure {
  readonly outcome: 'LOCAL_TRANSPORT_FAILURE';
  readonly submitted: true;
  readonly transportInvocationCount: 1;
  readonly reason: string;
  readonly attestation: SubmissionAttestation;
  readonly payloadHex: string;
  readonly transactionHash: Digest32;
  readonly sender: EthAddress;
  readonly chainId: bigint;
  /** Evidence for the identity that was verified and approved. */
  readonly evidence: SubmissionEvidence;
  readonly transportDetail?: string;
}

export type SubmissionResult =
  | SubmissionInvalidInput
  | SubmissionEnvelopeInvalid
  | SubmissionEnvelopeIndeterminate
  | SubmissionChainMismatch
  | SubmissionAdapterRejected
  | SubmissionPolicyDenied
  | SubmissionPolicyIndeterminate
  | SubmissionPolicyEvaluationError
  | SubmissionDisabled
  | SubmissionAttestationFailure
  | SubmissionTransportSuccess
  | SubmissionTransportFailure;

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

/* Attestation construction: module-private capability. */

/**
 * The mint capability. A `unique symbol` cannot be forged and this binding is
 * never exported, so `createAttestation` cannot be called from outside this
 * module; the token is also checked at runtime.
 */
const MINT_TOKEN: unique symbol = Symbol('raksa.submission.attestation.mint');

/**
 * Identity registry for genuine attestations.
 *
 * A clone, spread or JSON round-trip is structurally indistinguishable from a
 * genuine attestation, so membership in this WeakSet is the trusted check
 * (`isGenuineAttestation`). The transport path uses it as a defence-in-depth
 * check before invoking the transport.
 */
const GENUINE_ATTESTATIONS = new WeakSet<object>();

interface AttestationFields {
  readonly chainId: bigint;
  readonly transactionHash: Digest32;
  readonly sender: EthAddress;
  readonly policy: PolicyValidationResult;
  readonly envelopeDigest: Digest32;
  readonly payloadHex: string;
  readonly payloadByteLength: number;
}

/* ------------------------------------------------------------------------
 * Deep defensive immutability for carried evidence
 *
 * `Object.freeze` is shallow: the nested `transaction` and its `senderSignature`,
 * `accessList` entries and `storageKeys` arrays must also be frozen, along with
 * the policy verdict. The shared walk lives in `./immutability.ts` so the
 * `VerifiedSender` boundary and this module use the same implementation.
 *
 * The transaction is frozen in place because it is freshly decoded per call and
 * nothing downstream mutates it; freezing preserves object identity so the
 * evidence keeps the exact transaction from the same composition.
 * ------------------------------------------------------------------------ */

/**
 * Freeze the engine verdict recursively. The verdict object is produced fresh
 * per evaluation, so freezing cannot affect the engine; it prevents a caller
 * from mutating `attestation.policy` after the fact. Idempotent, so
 * `evidence.policy` and `result.policy` remain the same object.
 */
function freezeVerdict(verdict: PolicyValidationResult): PolicyValidationResult {
  deepFreeze(verdict, 'policy');
  return verdict;
}

/**
 * Seal every payload that evidence will carry, once per submission.
 *
 * Called immediately after the pinned composition returns, before any
 * evidence-bearing result is constructed, so a `deepFreeze` rejection becomes a
 * fail-closed result at the caller instead of an exception escaping
 * `submitVerifiedEnvelope`. Freezing is idempotent and copies nothing.
 *
 * @throws {ImmutabilityError} if a carried value cannot be protected.
 */
function sealEvidencePayloads(
  verification: VerifiedSender,
  policy: PolicyValidationResult | undefined,
): void {
  deepFreeze(verification.transaction, 'transaction');
  if (policy !== undefined) freezeVerdict(policy);
}

/**
 * Build the evidence record for a verified identity.
 *
 * Performs no verification, hashing, recovery or policy evaluation. It copies
 * fields from the `VerifiedSender` the pinned composition already produced and
 * attaches the verdict object from the same result. `verification: 'VERIFIED'`
 * is a literal because only a `VerifiedSender` can reach here.
 *
 * Both nested payloads are deep-frozen: `transaction` in place (same identity
 * and content as the composition's) and `policy` idempotently. No second
 * verification, re-hash, re-evaluation or copy occurs.
 *
 * @param verification The exact object returned by the composition. Never rebuilt.
 * @param policy The engine's verdict, or `undefined` when none exists.
 */
function buildEvidence(
  verification: VerifiedSender,
  policy: PolicyValidationResult | undefined,
): SubmissionEvidence {
  /*
   * Idempotent re-assertion. `sealEvidencePayloads` already froze these before
   * any evidence-bearing result was built, so this walk is a no-op that cannot
   * throw; it is kept so a future call site that skips the seal still cannot
   * hand out mutable evidence.
   */
  deepFreeze(verification.transaction, 'transaction');

  const evidence: SubmissionEvidence = {
    verification: 'VERIFIED',
    sender: verification.sender,
    transactionHash: verification.transactionHash,
    senderDigest: verification.senderDigest,
    chainId: verification.transaction.chainId,
    transaction: verification.transaction,
    ...(policy === undefined
      ? { policyVerdict: 'UNAVAILABLE' as const }
      : { policy: freezeVerdict(policy), policyVerdict: 'CARRIED' as const }),
  };
  return Object.freeze(evidence);
}

/**
 * The only construction site of `SubmissionAttestation`.
 *
 * @param fields Bound values derived by the caller from verification and
 *   canonical re-encoding, never from input.
 * @param token The module-private mint capability.
 */
function createAttestation(fields: AttestationFields, token: typeof MINT_TOKEN): SubmissionAttestation {
  if (token !== MINT_TOKEN) {
    /* Unreachable through the public API; fails loudly if ever exported. */
    throw new Error('submission attestation: invalid mint capability');
  }

  // Private copy: the accessor hands out fresh copies of this array.
  const canonicalBytes = hexToBytes(fields.payloadHex);

  if (canonicalBytes.length !== fields.payloadByteLength) {
    throw new Error('submission attestation: payload length mismatch');
  }

  const attestation = {
    protocol: SUBMISSION_PROTOCOL,
    chainId: fields.chainId,
    transactionType: SUBMISSION_TRANSACTION_TYPE,
    transactionHash: fields.transactionHash,
    sender: fields.sender,
    policy: freezeVerdict(fields.policy),
    envelopeDigest: fields.envelopeDigest,
    payloadByteLength: fields.payloadByteLength,
    get payloadHex(): string {
      return fields.payloadHex;
    },
    get payloadBytes(): Uint8Array {
      return Uint8Array.from(canonicalBytes);
    },
  };

  Object.freeze(attestation);
  GENUINE_ATTESTATIONS.add(attestation);
  return attestation as SubmissionAttestation;
}

/**
 * True only for an attestation produced by `createAttestation` in this module.
 * Rejects hand-built objects, spread copies, `structuredClone`s and JSON
 * round-trips, which are structurally identical to a genuine attestation.
 */
export function isGenuineAttestation(candidate: unknown): candidate is SubmissionAttestation {
  return typeof candidate === 'object' && candidate !== null && GENUINE_ATTESTATIONS.has(candidate);
}

/**
 * Re-derive the binding of an attestation to a payload and report whether it
 * holds: payload hash, transaction hash and byte length. Never throws: a
 * malformed payload is simply not a match.
 */
export function verifyAttestationBinding(
  attestation: SubmissionAttestation,
  payloadHex: string,
): boolean {
  if (!isGenuineAttestation(attestation)) return false;
  try {
    const bytes = hexToBytes(payloadHex);
    if (bytes.length !== attestation.payloadByteLength) return false;
    if (bytesToHex(bytes) !== attestation.payloadHex) return false;
    if (computeTransactionHash(payloadHex) !== attestation.transactionHash) return false;
    if (computeTransactionHash(payloadHex) !== attestation.envelopeDigest) return false;
    return true;
  } catch {
    return false;
  }
}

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
function validateInput(candidate: unknown): InputCheck {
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

/* The boundary. */

/**
 * Submit a raw native 0x53 envelope through the full verification and policy
 * pipeline to an injected local transport.
 *
 * `input` carries only what a caller legitimately knows: the bytes, the policy
 * configuration, and the intended chain. Everything trusted is derived: sender
 * from ECDSA recovery, hash from keccak over the canonical bytes, verdict from
 * the real engine, attestation from the module-private mint.
 *
 * An absent transport is the default and yields `SUBMISSION_DISABLED`; this
 * module ships no transport, so submission requires deliberate injection.
 *
 * @param input The envelope, policy configuration, and intended chain.
 * @param transport An injected transport. Omit to keep submission disabled.
 * @returns A discriminated result. Never throws.
 */
export async function submitVerifiedEnvelope(
  input: SubmissionInput,
  transport?: SubmissionTransport,
): Promise<SubmissionResult> {
  /*
   * Step 1: input validation, before any cryptographic work. The check is on the
   * raw candidate, so forbidden keys are refused before verification.
   */
  const checked = validateInput(input);
  if (!checked.ok) {
    return {
      outcome: 'INVALID_INPUT',
      submitted: false,
      transportInvocationCount: 0,
      reason: checked.reason,
    };
  }
  const { envelope, policy, chainId } = checked.value;

  /*
   * Step 2: verification and pinned policy evaluation. Decoding, canonical RLP
   * validation, sender recovery, transaction hashing and policy evaluation all
   * happen inside the pinned composition, called with exactly two arguments so
   * `PRODUCTION_COMPOSITION_HOOKS` is hard-coded and no caller-controlled
   * evaluator can be substituted.
   */
  let composed: PolicyEvaluationResult;
  try {
    composed = await evaluatePolicyForEnvelopePinned(envelope, policy);
  } catch {
    /*
     * The pinned composition is contractually non-throwing; this is
     * defence-in-depth. Reported as an evaluation error — never as a decline.
     */
    return {
      outcome: 'POLICY_EVALUATION_ERROR',
      submitted: false,
      transportInvocationCount: 0,
      code: 'COMPOSITION_THREW',
      reason: 'policy composition threw unexpectedly; nothing was submitted',
    };
  }

  /*
   * Step 2.5: seal the payloads that evidence will carry, once, before any
   * evidence-bearing result exists. Keeps the "never throws" contract: a value
   * the walker cannot protect is reported as a fail-closed result instead of
   * escaping as an exception. No recomputation happens here.
   */
  if (
    composed.outcome === 'ADAPTER_REJECTED' ||
    composed.outcome === 'EVALUATION_ERROR' ||
    composed.outcome === 'POLICY_EVALUATED'
  ) {
    try {
      sealEvidencePayloads(
        composed.verification,
        composed.outcome === 'POLICY_EVALUATED' ? composed.policy : undefined,
      );
    } catch (error) {
      /*
       * Unreachable for caller input: both payloads are produced by our own
       * decoder and policy engine. If ever reached, fail closed as an
       * infrastructure condition, never as a policy decline or approval.
       */
      return {
        outcome: 'POLICY_EVALUATION_ERROR',
        submitted: false,
        transportInvocationCount: 0,
        code: 'EVIDENCE_IMMUTABILITY_UNSUPPORTED',
        reason:
          'the verified transaction or policy verdict contains a value this build cannot make ' +
          'immutable, so no evidence was emitted; nothing was submitted' +
          (error instanceof Error ? `: ${error.message}` : ''),
      };
    }
  }

  /*
   * Step 3: map verification failures. `INVALID` (malformed, non-canonical, bad
   * signature) and `INDETERMINATE` (unsupported transaction type) are distinct
   * outcomes mirroring the adapter's three-state design.
   */
  if (composed.outcome === 'VERIFICATION_FAILED') {
    if (composed.status === 'INDETERMINATE') {
      return {
        outcome: 'ENVELOPE_INDETERMINATE',
        submitted: false,
        transportInvocationCount: 0,
        stage: composed.stage,
        code: composed.code,
        reason: composed.reason,
      };
    }
    return {
      outcome: 'ENVELOPE_INVALID',
      submitted: false,
      transportInvocationCount: 0,
      stage: composed.stage,
      code: composed.code,
      reason: composed.reason,
    };
  }

  if (composed.outcome === 'ADAPTER_REJECTED') {
    return {
      outcome: 'ADAPTER_REJECTED',
      submitted: false,
      transportInvocationCount: 0,
      code: composed.code,
      reason: composed.reason,
      /*
       * Verification succeeded before the legacy projection refused, so the
       * verified identity is real and reportable. No verdict exists: policy
       * evaluation was never attempted on this path.
       */
      evidence: buildEvidence(composed.verification, undefined),
    };
  }

  if (composed.outcome === 'EVALUATION_ERROR') {
    return {
      outcome: 'POLICY_EVALUATION_ERROR',
      submitted: false,
      transportInvocationCount: 0,
      code: composed.code,
      reason: composed.reason,
      /* Verification succeeded; the engine then threw, so no verdict exists. */
      evidence: buildEvidence(composed.verification, undefined),
    };
  }

  /*
   * Step 4: chain binding. The chain comes from the decoded envelope, not from
   * `input.chainId`, so a caller cannot make another chain's transaction pass by
   * asserting a different requested chain.
   */
  const actualChainId = composed.verification.transaction.chainId;
  if (actualChainId !== chainId) {
    return {
      outcome: 'CHAIN_MISMATCH',
      submitted: false,
      transportInvocationCount: 0,
      expectedChainId: chainId,
      actualChainId,
      reason: `chain mismatch: envelope is bound to ${actualChainId}, input requested ${chainId}`,
    };
  }

  /*
   * Step 5: approval gate. `isCompositionApproved` is the existing predicate
   * (evaluation completion and `isPolicyConclusive`), reused rather than
   * re-derived. A DENY and an INDETERMINATE are different facts and are reported
   * as such.
   */
  if (!isCompositionApproved(composed)) {
    const verdict = composed.policy;

    if (verdict.conclusive === true && verdict.passed === false) {
      return {
        outcome: 'POLICY_DENIED',
        submitted: false,
        transportInvocationCount: 0,
        policy: verdict,
        reason: `policy denied: ${verdict.explanation}`,
        /*
         * Same `composed` object as the verdict, so the sender and hash in this
         * evidence are the ones the engine judged; `freezeVerdict` is idempotent.
         */
        evidence: buildEvidence(composed.verification, verdict),
      };
    }

    return {
      outcome: 'POLICY_INDETERMINATE',
      submitted: false,
      transportInvocationCount: 0,
      policy: verdict,
      reason:
        'policy could not be conclusively evaluated (a mandatory rule produced no answer); ' +
        'an indeterminate verdict is not a decline and never authorises submission',
      evidence: buildEvidence(composed.verification, verdict),
    };
  }

  /*
   * Step 6: canonicalise and bind the exact bytes.
   *
   * The payload is re-encoded from the verified transaction object with the
   * frozen encoder, not from `verification.serialized` (which is the caller's
   * original string and may echo non-canonical hex casing). Two bindings are
   * checked:
   *
   *   - byte identity: canonical payload bytes equal the verified envelope
   *     bytes, compared byte-for-byte so hex casing cannot mask a difference;
   *   - hash binding: keccak256(canonical payload) equals the transaction hash
   *     the verifier computed, binding the payload to the policy-verified identity.
   *
   * Any disagreement is a hard stop, not a repair.
   */
  let payloadHex: string;
  let payloadBytes: Uint8Array;
  let payloadHash: Digest32;

  /*
   * Approved-path evidence built once from the same `composed` object that
   * produced the verdict. Every return below this point shares this frozen
   * object, so the identity and verdict are structurally the same.
   */
  const approvedEvidence = buildEvidence(composed.verification, composed.policy);

  try {
    payloadHex = encodeNativeSponsoredTransactionHex(composed.verification.transaction).toLowerCase();
    payloadBytes = hexToBytes(payloadHex);

    /*
     * Byte identity against the caller's input. `hexToBytes` is case-insensitive,
     * so an uppercase input compares equal; casing is not part of the bytes.
     * Length is checked first so the byte-offset diagnostic is meaningful.
     */
    const inputBytes = hexToBytes(envelope);
    if (inputBytes.length !== payloadBytes.length) {
      return {
        outcome: 'ATTESTATION_FAILURE',
        submitted: false,
        transportInvocationCount: 0,
        code: 'PAYLOAD_LENGTH_MISMATCH',
        evidence: approvedEvidence,
        reason:
          `the canonical payload is ${payloadBytes.length} bytes but the verified envelope was ` +
          `${inputBytes.length} bytes; refusing to submit bytes that were not verified`,
      };
    }

    let firstDifference = -1;
    for (let index = 0; index < payloadBytes.length; index += 1) {
      if (payloadBytes[index] !== inputBytes[index]) {
        firstDifference = index;
        break;
      }
    }
    if (firstDifference !== -1) {
      return {
        outcome: 'ATTESTATION_FAILURE',
        submitted: false,
        transportInvocationCount: 0,
        code: 'PAYLOAD_BYTE_MISMATCH',
        evidence: approvedEvidence,
        reason:
          `the canonical payload differs from the verified envelope at byte ${firstDifference}; ` +
          'the bytes about to be submitted are not the bytes that were verified',
      };
    }

    payloadHash = computeTransactionHash(payloadHex);
  } catch {
    return {
      outcome: 'ATTESTATION_FAILURE',
      submitted: false,
      transportInvocationCount: 0,
      code: 'CANONICALISATION_THREW',
      evidence: approvedEvidence,
      reason: 'canonical re-encoding failed; refusing to submit',
    };
  }

  if (payloadHash !== composed.verification.transactionHash) {
    return {
      outcome: 'ATTESTATION_FAILURE',
      submitted: false,
      transportInvocationCount: 0,
      code: 'HASH_BINDING_VIOLATION',
      evidence: approvedEvidence,
      reason:
        'the canonical payload does not hash to the transaction hash that was verified; ' +
        'the bytes about to be submitted are not the bytes that were verified',
    };
  }

  if (payloadBytes.length > MAX_ENVELOPE_BYTES) {
    return {
      outcome: 'ATTESTATION_FAILURE',
      submitted: false,
      transportInvocationCount: 0,
      code: 'PAYLOAD_TOO_LARGE',
      evidence: approvedEvidence,
      reason: `canonical payload exceeds ${MAX_ENVELOPE_BYTES} bytes`,
    };
  }

  /*
   * Step 7: attestation. Built only after verification, the approval gate and a
   * held byte binding. Every field comes from a verified or recomputed value.
   */
  let attestation: SubmissionAttestation;
  try {
    attestation = createAttestation(
      {
        chainId: actualChainId,
        transactionHash: composed.verification.transactionHash,
        sender: composed.verification.sender,
        policy: composed.policy,
        envelopeDigest: payloadHash,
        payloadHex,
        payloadByteLength: payloadBytes.length,
      },
      MINT_TOKEN,
    );
  } catch {
    return {
      outcome: 'ATTESTATION_FAILURE',
      submitted: false,
      transportInvocationCount: 0,
      code: 'ATTESTATION_CONSTRUCTION_FAILED',
      evidence: approvedEvidence,
      reason: 'attestation could not be constructed; refusing to submit',
    };
  }

  /*
   * Step 8: transport. No transport means submission is disabled; this is the
   * default state and is reported as such, not as a rejection or a decline.
   */
  if (transport === undefined || transport === null) {
    return {
      outcome: 'SUBMISSION_DISABLED',
      submitted: false,
      transportInvocationCount: 0,
      reason:
        'submission is disabled: no transport was injected. The envelope verified and the ' +
        'policy approved, but nothing was submitted.',
      /*
       * Evidence for the approved path, built from `composed` — the same object
       * the approval gate read — so it cannot describe a different envelope.
       * `policyVerdict` is `'CARRIED'`: the engine's verdict is available here.
       */
      evidence: approvedEvidence,
    };
  }

  /*
   * Defence in depth: the object about to be handed out must be one this module
   * minted. A tampered or cloned attestation cannot reach here, but the check is
   * cheap and makes the invariant explicit at the boundary.
   */
  if (!isGenuineAttestation(attestation)) {
    return {
      outcome: 'ATTESTATION_FAILURE',
      submitted: false,
      transportInvocationCount: 0,
      code: 'ATTESTATION_NOT_GENUINE',
      evidence: approvedEvidence,
      reason: 'attestation failed its own genuineness check; refusing to submit',
    };
  }

  let transportOutcome: TransportOutcome;
  try {
    transportOutcome = await transport.submit({ attestation, payloadHex });
  } catch (error) {
    /*
     * A transport throw is an infrastructure failure, not a policy decline.
     */
    return {
      outcome: 'LOCAL_TRANSPORT_FAILURE',
      submitted: true,
      transportInvocationCount: 1,
      attestation,
      payloadHex,
      transactionHash: attestation.transactionHash,
      sender: attestation.sender,
      chainId: attestation.chainId,
      evidence: approvedEvidence,
      transportDetail: error instanceof Error ? error.message : String(error),
      reason: 'local transport threw; this is an infrastructure failure, not a policy decline',
    };
  }

  if (transportOutcome === null || typeof transportOutcome !== 'object' || transportOutcome.accepted !== true) {
    return {
      outcome: 'LOCAL_TRANSPORT_FAILURE',
      submitted: true,
      transportInvocationCount: 1,
      attestation,
      payloadHex,
      transactionHash: attestation.transactionHash,
      sender: attestation.sender,
      chainId: attestation.chainId,
      evidence: approvedEvidence,
      ...(transportOutcome?.detail === undefined ? {} : { transportDetail: transportOutcome.detail }),
      reason:
        'local transport refused the payload; this is an infrastructure condition, ' +
        'not a policy decline and not on-chain evidence',
    };
  }

  /*
   * Local success only. This proves the boundary handed a correct payload to a
   * local transport that accepted it, not on-chain success.
   */
  return {
    outcome: 'LOCAL_TRANSPORT_SUCCESS',
    submitted: true,
    transportInvocationCount: 1,
    attestation,
    payloadHex,
    transactionHash: attestation.transactionHash,
    sender: attestation.sender,
    chainId: attestation.chainId,
    evidence: approvedEvidence,
    ...(transportOutcome.detail === undefined ? {} : { transportDetail: transportOutcome.detail }),
    reason:
      'local transport accepted the attested payload. This is NOT on-chain success: it ' +
      'proves only that the local boundary produced and delivered the verified bytes.',
  };
}

/* Narrowing helpers. */

/** True only for a local transport success. Never an on-chain claim. */
export function isLocalTransportSuccess(result: SubmissionResult): result is SubmissionTransportSuccess {
  return result.outcome === 'LOCAL_TRANSPORT_SUCCESS';
}

/** True when the transport was reached at all (success or failure). */
export function isTransportReached(
  result: SubmissionResult,
): result is SubmissionTransportSuccess | SubmissionTransportFailure {
  return result.transportInvocationCount === 1;
}

/**
 * True ONLY for a conclusive policy decline.
 *
 * This is the predicate for Challenge 01 decline evidence, and it is deliberately
 * narrow: DENY only. An indeterminate verdict, an evaluation error, a decoding
 * failure, a transport timeout, or a local implementation error are all
 * infrastructure or absence-of-answer conditions and must never be recorded as a
 * sponsor declining a transaction.
 */
export function isPolicyDecline(result: SubmissionResult): result is SubmissionPolicyDenied {
  return result.outcome === 'POLICY_DENIED';
}
