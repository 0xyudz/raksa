/**
 * RAKSA — R12.3j (W2): secure submission boundary
 *
 * ── WHAT THIS MODULE IS ─────────────────────────────────────────────────
 * The one place where a raw 0x53 envelope can become a transport submission.
 * It closes the gap R12.3i left open on purpose: after W1 there was no way to
 * submit at all, and no safe way to add one.
 *
 * ── THE SEQUENCE, AND WHY EACH STEP IS WHERE IT IS ──────────────────────
 *
 *     raw envelope
 *       -> input validation              (this module; total, rejects extras)
 *       -> native 0x53 decoding          )  inside evaluatePolicyForEnvelopePinned
 *       -> canonical RLP validation      )  (single implementation, not duplicated)
 *       -> sender recovery               )
 *       -> transaction hash              )
 *       -> pinned policy evaluation      )  PRODUCTION_COMPOSITION_HOOKS, no hooks
 *       -> approval gate                 (isCompositionApproved; not a parallel rule)
 *       -> canonical re-encode           (THIS module; the byte binding)
 *       -> immutable submission attestation
 *       -> transport
 *
 * ── THE THREE PROPERTIES THIS MODULE EXISTS TO PROVE ────────────────────
 *
 * 1. NO CALLER-SUPPLIED TRUST. The input is exactly {envelope, policy, chainId}.
 *    There is no parameter for a sender, a hash, a verdict, an approval flag, an
 *    attestation, or a pre-verified transaction. Those are derived internally and
 *    cannot be injected. Extra keys are rejected at runtime, not merely ignored,
 *    so a caller cannot smuggle a "trusted" value past the type system.
 *
 * 2. BYTE BINDING. The payload handed to the transport is re-derived from the
 *    VERIFIED transaction object by the frozen encoder and re-hashed, then
 *    compared against the hash the verifier computed over the caller's own bytes.
 *    If they differ, nothing is submitted. This is what makes "the bytes sent are
 *    the bytes verified" a checked fact rather than an assumption.
 *
 *    The subtlety that makes this necessary: `VerifiedSender.serialized` is the
 *    caller's ORIGINAL string, so it echoes whatever hex casing was supplied
 *    (probe-confirmed: uppercase input yields uppercase `serialized`). Using it
 *    as the transport payload would ship a non-canonical wire encoding. It is
 *    therefore never used as the payload; the canonical form is re-encoded and
 *    re-hashed, and the two hashes must agree.
 *
 * 3. NO FORGEABLE ATTESTATION. The attestation can only be built by a module-
 *    private factory that demands a `unique symbol` capability. The token is not
 *    exported, so no caller can name it, and a structural clone of a genuine
 *    attestation is rejected by an identity check (see `isGenuineAttestation`).
 *    TypeScript `readonly` is a compile-time hint only; runtime immutability is
 *    `Object.freeze` plus accessor properties that hand out fresh copies.
 *
 * ── WHAT THIS MODULE DELIBERATELY DOES NOT DO ───────────────────────────
 *   - No RPC, no network, no `eth_sendRawTransaction`, no broadcast.
 *   - No signing, no key handling, no `willPay`, no quota consumption.
 *   - No live transport. The transport is INJECTED and this module ships none.
 *   - No duplicate decoder, RLP codec, hash or recovery implementation.
 *
 * Specification baseline (unchanged from R12.2/R12.3a/R12.3b/R12.3i):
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

/* ════════════════════════════════════════════════════════════════════════
 * Constants
 * ════════════════════════════════════════════════════════════════════════ */

/** Stable protocol identifier bound into every attestation. */
export const SUBMISSION_PROTOCOL = 'pharos-native-sponsored/0x53' as const;

/** The only native transaction type this boundary accepts. */
export const SUBMISSION_TRANSACTION_TYPE = 0x53 as const;

/**
 * R12.3h fixture chain (Pharos Atlantic).
 *
 * Exported for tests and callers, but NOT used as a default: `chainId` is a
 * required input member. A default would let a caller forget chain binding and
 * still succeed, which is precisely the class of mistake this boundary prevents.
 */
export const ATLANTIC_CHAIN_ID = 688689n;

/* ════════════════════════════════════════════════════════════════════════
 * Input contract — three members, no trusted values
 * ════════════════════════════════════════════════════════════════════════ */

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

/* ════════════════════════════════════════════════════════════════════════
 * Result taxonomy
 *
 * `outcome` is the DECISION class; `code` (where present) is the precise
 * machine-readable reason. The two-level split exists so that no consumer can
 * confuse an infrastructure condition with a policy decline: they are different
 * `outcome` values, not different strings in one value.
 * ════════════════════════════════════════════════════════════════════════ */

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

/* ════════════════════════════════════════════════════════════════════════
 * R13.1 — evidence carried on the result
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────
 * Before R13.1 the one outcome that means "verified and approved"
 * (`SUBMISSION_DISABLED`) carried no evidence about WHICH sender, WHICH
 * transaction hash, or WHICH verdict it had approved. A consumer that wanted
 * that evidence had to run a SECOND, independent `verifySenderFromEnvelope`
 * call and hope it agreed — which is precisely the coupling this type removes.
 *
 * ── WHERE THE VALUES COME FROM (the whole point) ────────────────────────
 * Every field is copied out of the single `CompositionPolicyEvaluated` object
 * returned by `evaluatePolicyForEnvelopePinned`, or out of the attestation
 * minted from it. Nothing here is re-decoded, re-hashed, re-recovered,
 * re-evaluated, or read from caller input. Because the evidence and the verdict
 * are taken from the SAME object, "this evidence belongs to this verdict" is a
 * property of the data rather than a convention at the call site.
 *
 * ── WHAT IS DELIBERATELY ABSENT ─────────────────────────────────────────
 *   - No `submitted` / `executed` / `broadcast` flag. Submission state belongs
 *     to the result's own literal `submitted: false` field, and conflating the
 *     two here would blur evaluation with execution.
 *   - No approval boolean. `policy.passed`/`policy.conclusive` are the engine's
 *     own, and `policyVerdict` says whether they are present at all. Adding an
 *     `approved` flag would create a second, weaker approval predicate.
 *   - No caller-original `serialized` string (it echoes caller hex casing).
 *   - No attestation. Attestations are minted only on the post-binding path and
 *     stay where they were; this type must not become a back door to one.
 *
 * ── FIELDS ARE READ-ONLY BY TYPE, AND IMMUTABLE AT RUNTIME ─────────────
 * The interface is entirely `readonly`, and the object is frozen at
 * construction, so a consumer cannot rewrite history after the fact.
 *
 * R13.2: `readonly` and a top-level `Object.freeze` were not enough. The
 * nested `transaction` is a separate object, and `Object.freeze` is SHALLOW,
 * so `evidence.transaction.chainId = 999n` (and `data` writes, and
 * `accessList.push`) all succeeded while `Object.isFrozen(evidence)` reported
 * `true`. The transaction and the policy verdict are therefore deep-frozen
 * before this object is built — see `sealEvidencePayloads`. The guarantee a
 * consumer may rely on is: NO value reachable from a returned evidence object
 * can be changed. Fields are primitives (hex strings and `bigint`), so there is
 * no byte buffer to alias.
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
   * R13.1: the evidence for the identity and verdict that were approved.
   *
   * This outcome is reachable only after verification succeeded, the chain
   * matched, the approval gate passed, the byte binding held, and the
   * attestation was minted. It therefore always carries evidence.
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
  /** R13.1 evidence for the identity that was verified and approved. */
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
  /** R13.1 evidence for the identity that was verified and approved. */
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

/* ════════════════════════════════════════════════════════════════════════
 * Transport interface — injected, narrow, and never shipped by this module
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * What the transport receives.
 *
 * Note what is absent: no raw caller string, no mutable `Uint8Array`, no
 * independently supplied hash. `payloadHex` is an immutable primitive derived
 * from the attestation's own canonical bytes, so there is nothing here for a
 * transport to mutate and nothing for a caller to substitute.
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
 * The transport seam.
 *
 * W2 ships NO implementation of this interface. Callers inject one; the test
 * suite injects a recorder. There is no RPC transport in this build, and
 * supplying none yields `SUBMISSION_DISABLED`.
 */
export interface SubmissionTransport {
  submit(submission: TransportSubmission): TransportOutcome | Promise<TransportOutcome>;
}

/* ════════════════════════════════════════════════════════════════════════
 * Attestation construction — module-private capability
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * The mint capability.
 *
 * A `unique symbol` cannot be forged: no other value is assignable to the type,
 * and this binding is never exported. `createAttestation` therefore cannot be
 * called from outside this module — not by a cast, because the parameter is
 * checked at runtime as well.
 */
const MINT_TOKEN: unique symbol = Symbol('raksa.submission.attestation.mint');

/**
 * Identity registry for genuine attestations.
 *
 * A `structuredClone`, a spread (`{...att}`), or a JSON round-trip produces an
 * object that is structurally indistinguishable from a genuine one. Membership
 * in this WeakSet is not part of the object's data, so it cannot be copied.
 * `isGenuineAttestation` is the only way to test it, and the transport path uses
 * it as a defence-in-depth check before invoking the transport.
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
 * R13.2/R13.3 - deep, defensive immutability for carried evidence
 *
 * WHY THIS EXISTS
 * ---------------
 * R13.1 froze the OUTER evidence object. `Object.freeze` is SHALLOW, so the
 * nested `transaction` - and its `senderSignature`, `accessList`, the
 * per-entry objects and the `storageKeys` arrays - stayed fully mutable
 * through the returned evidence. Probe-confirmed before this change: a caller
 * could write `evidence.transaction.chainId`, rewrite `evidence.transaction.data`,
 * and `evidence.transaction.accessList.push(...)`; all three succeeded, while
 * `Object.isFrozen(evidence)` still reported `true`. The evidence then
 * described a transaction that was never verified.
 *
 * R13.3 moved the walk itself into `./immutability.ts` so that the
 * `VerifiedSender` boundary can share the SAME implementation instead of
 * growing a second one. See that module for the classification rules, the
 * fail-closed contract and why the transaction contains no byte arrays.
 *
 * The transaction is frozen IN PLACE, deliberately. It is freshly decoded per
 * verification call, nothing downstream writes to it (the encoder and the hash
 * function only read), and freezing preserves object identity - so the evidence
 * keeps the exact transaction content from the same composition instead of a
 * copy that could drift.
 * ------------------------------------------------------------------------ */

/**
 * Freeze the engine verdict, recursively.
 *
 * The verdict object is produced fresh per evaluation, so freezing it cannot
 * affect the engine. Without this, a caller could mutate `attestation.policy`
 * after the fact and make an audit read a verdict that was never returned.
 *
 * Uses the shared walker rather than hand-listing the five array keys: the
 * hand-written version was correct for today's `PolicyValidationResult` (five
 * arrays of primitive-only `RuleValidationResult` objects), but only by
 * inspection - a future nested field would have been silently left mutable.
 * Idempotent, so `evidence.policy` and `result.policy` remain the SAME object.
 */
function freezeVerdict(verdict: PolicyValidationResult): PolicyValidationResult {
  deepFreeze(verdict, 'policy');
  return verdict;
}

/**
 * R13.2: seal every payload that will be carried by evidence, ONCE per submission.
 *
 * Called immediately after the pinned composition returns, before any
 * evidence-bearing result is constructed. Sealing here rather than inside
 * `buildEvidence` is what keeps the boundary's "never throws" contract: a
 * `deepFreeze` rejection becomes a fail-closed result at the caller
 * instead of an exception escaping `submitVerifiedEnvelope`.
 *
 * Freezing is idempotent, so `buildEvidence` may be called any number of times
 * afterwards and the transaction/verdict stay the same objects with the same
 * content. Nothing is copied, re-verified or re-evaluated.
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
 * Build the R13.1 evidence record for a verified identity.
 *
 * ── THE ONE RULE ────────────────────────────────────────────────────────
 * This function performs NO verification, NO hashing, NO recovery and NO
 * policy evaluation. It copies fields out of the `VerifiedSender` that the
 * pinned composition already produced, and optionally attaches the verdict
 * object from the same composition result. That is the entire contract: the
 * evidence is a view of the evaluation, never a re-run of it.
 *
 * `verification: 'VERIFIED'` is a literal because `VerifiedSender.status` is
 * already the literal `'VERIFIED'`; a non-verified identity has no
 * `VerifiedSender` and therefore cannot reach here.
 *
 * ── R13.2: RUNTIME IMMUTABILITY IS DEEP, NOT JUST SHALLOW ───────────────
 * `Object.freeze(evidence)` alone froze only the outer record. The nested
 * `transaction` (and `senderSignature`, `accessList`, per-entry objects and
 * `storageKeys`) remained writable through the returned evidence, so a
 * consumer could make the evidence describe a transaction that was never
 * verified. Both nested payloads are now deep-frozen:
 *
 *   - `transaction` - the exact object from `verification.transaction`, frozen
 *     in place, so content AND identity are the composition's;
 *   - `policy` - the engine's own verdict object, frozen (idempotent).
 *
 * No second verification, no re-hash, no re-evaluation, no copy: freezing
 * changes neither semantics nor canonical encoding.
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
 * @param fields Bound values. All are derived by the caller from verification and
 *   canonical re-encoding — never from input.
 * @param token The module-private mint capability.
 */
function createAttestation(fields: AttestationFields, token: typeof MINT_TOKEN): SubmissionAttestation {
  if (token !== MINT_TOKEN) {
    /*
     * Unreachable through the public API. Present so that a future refactor that
     * accidentally exports this function fails loudly at runtime rather than
     * silently minting forgeable attestations.
     */
    throw new Error('submission attestation: invalid mint capability');
  }

  // Private copy. The accessor below hands out fresh copies of THIS array, so a
  // consumer can never reach the buffer that the attestation is bound to.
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
 *
 * Rejects hand-built objects, spread copies, `structuredClone`s and JSON
 * round-trips — all of which are structurally identical to a genuine attestation.
 */
export function isGenuineAttestation(candidate: unknown): candidate is SubmissionAttestation {
  return typeof candidate === 'object' && candidate !== null && GENUINE_ATTESTATIONS.has(candidate);
}

/**
 * Re-derive the binding of an attestation to a payload and report whether it holds.
 *
 * Checks the payload hash, the transaction hash and the byte length. Provided so
 * a consumer can independently confirm that a payload it holds is the one the
 * attestation covers — and so the reuse attacks in the test matrix are
 * expressible as ordinary checks rather than as trust.
 *
 * Never throws: a malformed payload is simply not a match.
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

/* ════════════════════════════════════════════════════════════════════════
 * Input validation — total, and strict about extra members
 * ════════════════════════════════════════════════════════════════════════ */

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

/* ════════════════════════════════════════════════════════════════════════
 * The boundary
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Submit a raw native 0x53 envelope through the full verification and policy
 * pipeline, to an injected local transport.
 *
 * ── THE API, AND WHY IT TAKES WHAT IT TAKES ─────────────────────────────
 * `input` carries only what a caller legitimately knows: the bytes, the policy
 * configuration, and the chain they intend. Everything the boundary TRUSTS is
 * derived: sender from ECDSA recovery, hash from keccak over the canonical
 * bytes, verdict from the real engine, attestation from the module-private mint.
 *
 * ── WHY `transport` IS OPTIONAL ─────────────────────────────────────────
 * An absent transport is the DEFAULT and yields `SUBMISSION_DISABLED`. This
 * keeps W2's guarantee explicit: the boundary is fully wired, and it still does
 * not submit unless a caller deliberately injects a transport. There is no
 * default transport to accidentally reach, because this build ships none.
 *
 * @param input The envelope, the policy configuration, and the intended chain.
 * @param transport An injected transport. Omit to keep submission disabled.
 * @returns A discriminated result. Never throws.
 */
export async function submitVerifiedEnvelope(
  input: SubmissionInput,
  transport?: SubmissionTransport,
): Promise<SubmissionResult> {
  /* ── Step 1: input validation ─────────────────────────────────────────
   *
   * Runs before anything expensive, and before any cryptographic claim. Note
   * that the check is on the RAW candidate: a caller passing a string, a
   * transaction object, or an object with `verifiedSender` on it is refused
   * here and never reaches verification.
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

  /* ── Step 2: verification + pinned policy evaluation ──────────────────
   *
   * Decoding, canonical RLP validation, sender recovery, transaction hashing and
   * policy evaluation all happen inside the PINNED composition. It is called with
   * exactly two arguments, so `PRODUCTION_COMPOSITION_HOOKS` is hard-coded and no
   * caller-controlled evaluator can be substituted.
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

  /* ── Step 2.5: seal the payloads that evidence will carry ─────────────
   *
   * R13.2. Runs ONCE, on the objects the composition produced, before any
   * evidence-bearing result exists. Freezing here means every return below
   * shares one already-immutable transaction and verdict, and it keeps this
   * function's "never throws" contract: a value the walker cannot protect is
   * reported as a fail-closed result instead of escaping as an exception.
   *
   * Only reached after verification succeeded, so `composed.verification`
   * exists. No verification, hashing, recovery or policy evaluation happens
   * here - freezing is a property change, never a recomputation.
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
       * Unreachable for caller input (see `deepFreeze`): both payloads
       * are produced by our own decoder and policy engine. If it ever is
       * reached, emitting mutable evidence would be worse than refusing, so
       * this fails closed. Reported as an infrastructure condition - never as
       * a policy decline and never as an approval.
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

  /* ── Step 3: map verification failures ────────────────────────────────
   *
   * `INVALID` (malformed / non-canonical / bad signature) and `INDETERMINATE`
   * (a type this build does not implement) are distinct outcomes, mirroring the
   * adapter's own three-state design. Collapsing them would misreport
   * "I do not understand this" as "this is invalid".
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

  /* ── Step 4: chain binding ────────────────────────────────────────────
   *
   * The chain comes from the DECODED envelope, not from `input.chainId`, so a
   * caller cannot make a 1337 transaction pass as Atlantic by asserting 688689.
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

  /* ── Step 5: approval gate ────────────────────────────────────────────
   *
   * `isCompositionApproved` is the R12.3i predicate — evaluation completion AND
   * `isPolicyConclusive`. It is reused rather than re-derived, so a weaker
   * parallel rule cannot drift into existence here.
   *
   * When it says no, the verdict itself decides which of the three refusals this
   * is. A DENY and an INDETERMINATE are different facts and are reported as such.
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
         * Same `composed` object as the verdict above, so the sender/hash in
         * this evidence are provably the ones the engine judged. `freezeVerdict`
         * is idempotent, so the evidence shares the frozen verdict rather than
         * holding a divergent copy.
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

  /* ── Step 6: canonicalise and bind the exact bytes ────────────────────
   *
   * THE CORE OF W2-C.
   *
   * The payload is re-encoded from the VERIFIED transaction object with the
   * frozen encoder. It is NOT `verification.serialized`, because that field is
   * the caller's original string and therefore echoes the caller's hex casing —
   * shipping it would put a non-canonical encoding on the wire.
   *
   * Two independent bindings are then checked, and they check DIFFERENT things:
   *
   *   - BYTE IDENTITY: the canonical payload bytes must be byte-for-byte equal
   *     to the bytes of the envelope the caller handed in. This is the direct
   *     statement of W2-C — "the bytes reaching the transport are the bytes that
   *     were verified" — and it is a comparison of bytes, not of strings, so hex
   *     casing and any string-level equality quirk cannot mask a difference.
   *
   *   - HASH BINDING: keccak256(canonical payload) must equal the transaction
   *     hash the verifier computed. This catches a divergence that byte identity
   *     would miss if the verifier had hashed something other than what it
   *     returned, and it binds the payload to the identity used for policy.
   *
   * Any disagreement is a hard stop, not a repair.
   */
  let payloadHex: string;
  let payloadBytes: Uint8Array;
  let payloadHash: Digest32;

  /*
   * R13.1: the approved-path evidence, built ONCE from the same `composed`
   * object that produced the verdict. Every return below this point is either
   * an approval (SUBMISSION_DISABLED), a post-approval binding failure
   * (ATTESTATION_FAILURE), or a transport outcome — all of which describe the
   * same verified identity and the same verdict. Sharing one frozen object
   * makes that identity structural rather than repeated.
   */
  const approvedEvidence = buildEvidence(composed.verification, composed.policy);

  try {
    payloadHex = encodeNativeSponsoredTransactionHex(composed.verification.transaction).toLowerCase();
    payloadBytes = hexToBytes(payloadHex);

    /*
     * Byte identity against the caller's input. `hexToBytes` is case-insensitive,
     * so an uppercase input still compares equal here — which is correct: the
     * caller's BYTES are what was verified, and casing is not part of the bytes.
     *
     * Length is compared first so the offset in any diagnostic is meaningful.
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

  /* ── Step 7: attestation ──────────────────────────────────────────────
   *
   * Built only now: after verification, after the approval gate, and after the
   * byte binding held. Every field comes from a verified or recomputed value.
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

  /* ── Step 8: transport ────────────────────────────────────────────────
   *
   * No transport means submission is disabled. This is the default state of the
   * build, and it is reported as such — not as a rejection and not as a decline.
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
       * R13.1: THE APPROVAL EVIDENCE.
       *
       * This is the outcome that means "verified and approved". Before R13.1 it
       * returned no sender, no hash and no verdict, forcing a consumer to run a
       * second verification pass to find out what had been approved. The
       * evidence is built from `composed` — the same object whose `policy` the
       * approval gate just read — so it cannot describe a different envelope.
       *
       * `policyVerdict` is `'CARRIED'` here: the engine's verdict, including the
       * per-rule breakdown, is genuinely available on this path.
       */
      evidence: approvedEvidence,
    };
  }

  /*
   * Defence in depth: the object about to be handed out must be one this module
   * minted. A tampered or cloned attestation cannot get this far, but the check
   * is cheap and makes the invariant explicit at the boundary.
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
     * A transport throw is an INFRASTRUCTURE failure. It is reported as such and
     * is deliberately not classified as a policy decline.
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
   * LOCAL success. Not on-chain success: this only proves the boundary handed a
   * correct payload to a local transport that accepted it.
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

/* ════════════════════════════════════════════════════════════════════════
 * Narrowing helpers
 * ════════════════════════════════════════════════════════════════════════ */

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
