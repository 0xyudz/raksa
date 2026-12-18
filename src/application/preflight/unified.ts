/**
 * RAKSA — R14.0 (C12): The Authoritative Preflight Pipeline
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * THE DEFECT THIS CLOSES
 * ══════════════════════════════════════════════════════════════════════════════
 * R14.0 Phase 0 found two disconnected "preflight" implementations:
 *
 *   Pipeline A — `application/preflight/service.ts` (R8)
 *     Reads sponsor state over `eth_call`, previews `checkPayment`, evaluates a
 *     policy — but its `sender` is a CALLER-SUPPLIED ADDRESS. It never sees a
 *     signed envelope, so it never verifies a signature. When a mandatory
 *     `SENDER_ALLOWLIST` rule exists it fails closed with `SENDER_UNVERIFIABLE`,
 *     but with no allowlist rule it will happily return APPROVED for a sender
 *     nobody proved.
 *
 *   Pipeline B — `application/pharos-0x53/submission.ts` (R12.3/R13)
 *     Decodes the envelope, enforces canonical RLP, recovers the sender, verifies
 *     the payer signature, runs the pinned policy engine, and produces immutable
 *     evidence — but performs NO RPC, so it knows nothing about sponsor state,
 *     gas, or whether the target call even executes.
 *
 * Neither pipeline was wrong. Each was INCOMPLETE, and the union of two
 * incomplete pipelines is not a complete preflight — it is two ways to be wrong.
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * WHAT THIS MODULE IS
 * ══════════════════════════════════════════════════════════════════════════════
 * ONE orchestration path that runs every mandatory check, in a fixed order, over
 * ONE pinned block, against ONE set of bytes, and returns ONE decision.
 *
 *   1.  decode the envelope, enforce canonical encoding, hash it
 *   2.  recover and verify the sender signature
 *   3.  verify payer authorization (or delegate it explicitly)
 *   4.  evaluate policy against the VERIFIED transaction and sender
 *   5.  validate chain identity against the decoded envelope
 *   6.  read and interpret sponsor state
 *   7.  observe sender activation (honestly UNKNOWN today — see `activation.ts`)
 *   8.  assess gas sufficiency against `eth_estimateGas`
 *   9.  simulate the target call with `eth_call`
 *   10. preview the sponsor's own `checkPayment` decision
 *   11. build immutable evidence bound to the exact transaction
 *   12. produce the final decision
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * THE DECISION RULE (the whole point)
 * ══════════════════════════════════════════════════════════════════════════════
 *   APPROVED      every MANDATORY check returned PASS
 *   REJECTED      at least one mandatory check returned a definitive FAIL
 *   INCONCLUSIVE  no mandatory check failed, but at least one could not be
 *                 established (unavailable / unsupported / invalid response)
 *
 * A check that was UNAVAILABLE, or DELEGATED-but-unconfirmed, can never
 * contribute to APPROVED. There is exactly one `return` that emits APPROVED and
 * it is guarded by `everyMandatoryCheckPassed`.
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * WHAT THIS MODULE REFUSES
 * ══════════════════════════════════════════════════════════════════════════════
 *   - No caller-supplied `sender`, `verified`, `approved`, or `payer` argument.
 *     The only inputs are bytes, a policy, a chain id and a read-only transport.
 *   - No second verification call. The `VerifiedSender` produced in step 1 is the
 *     only identity that reaches steps 2–4 and the evidence, so evidence can never
 *     describe different bytes than the verdict.
 *   - No re-decode between stages.
 *   - No duplicate cryptography: `verifySenderFromEnvelope`, `recoverPayer`,
 *     `evaluatePolicyForEnvelopePinned` and `checkPayment` are all reused.
 *   - No write, no signature production, no broadcast, no `willPay`.
 */

import type { PolicySet } from '../../types.js';
import { evaluatePolicyForEnvelopePinned, type PolicyEvaluationResult } from '../pharos-0x53/policy-evaluation.js';
import { recoverPayer } from '../native-sponsored-transaction/recovery.js';
import { SignatureRecoveryError } from '../native-sponsored-transaction/recovery.js';
import type { NativeSponsoredTransaction } from '../native-sponsored-transaction/protocol.js';
import {
  inspectGasPriceCap,
  isQuotaReadSuccess,
  previewWillPay,
  readChallengeSponsorSnapshot,
  type BlockContext,
  type ChallengeSponsorSnapshot,
  type EthCallRpc,
  type QuotaRead,
} from '../challenge-sponsor-reader.js';
import { pinBlock, isReadOnlyRpcError } from '../read-only-rpc.js';
import { resolveChallengeSponsor, assertSponsorRole, type SponsorRole } from '../sponsor-roles.js';
import { isSponsorEvidence } from '../sponsor-intelligence.js';

import { assessGas, type GasAssessment } from './capabilities/gas.js';
import { simulateTargetCall, type SimulationAssessment } from './capabilities/simulation.js';
import { observeSenderActivation, type ActivationObservation } from './capabilities/activation.js';
import {
  assessWatermark,
  interpretQuotaRead,
  type SponsorObservation,
  type WatermarkAssessment,
} from './capabilities/sponsor-state.js';

/* ══════════════════════════════════════════════════════════════════════════════
 * Vocabulary
 * ══════════════════════════════════════════════════════════════════════════════ */

/** The three authoritative preflight outcomes. There are no others. */
export type UnifiedOutcome = 'APPROVED' | 'REJECTED' | 'INCONCLUSIVE';

/**
 * One check's status.
 *
 * `DELEGATED` is not a pass: it states that the check cannot be performed
 * locally and that an authoritative on-chain substitute covers it. The final
 * decision rule still requires the substitute to have passed.
 *
 * There is deliberately no `SKIPPED`. A check that never ran is ABSENT from
 * `checks`, which is unambiguous; a synthetic "skipped" entry would put a
 * decision in the list that the pipeline never made.
 */
export type CheckStatus = 'PASS' | 'FAIL' | 'UNAVAILABLE' | 'DELEGATED';

/** Every check the pipeline performs, in execution order. */
export type CheckName =
  | 'ENVELOPE_DECODE'
  | 'SENDER_SIGNATURE'
  | 'PAYER_AUTHORIZATION'
  | 'POLICY'
  | 'CHAIN_IDENTITY'
  | 'SPONSOR_ROLE'
  | 'SNAPSHOT'
  | 'SPONSOR_STATE'
  | 'SENDER_ACTIVATION'
  | 'GAS'
  | 'TARGET_SIMULATION'
  | 'SPONSOR_PREVIEW';

/** One check's result. */
export interface CheckResult {
  readonly name: CheckName;
  readonly status: CheckStatus;
  /** Whether a non-PASS status on this check blocks APPROVED. */
  readonly mandatory: boolean;
  /** Human-readable explanation, safe to log. Never contains secret material. */
  readonly detail: string;
  /** Machine-readable reason code, when the check produced one. */
  readonly code: string | null;
  /**
   * For `status === 'DELEGATED'`: the check that authoritatively answers this
   * one instead.
   *
   * This is not a formality. `DELEGATED` means "RAKSA cannot perform this
   * check", and it may only contribute to an approval when the named substitute
   * itself PASSED. `everyMandatoryCheckPassed` enforces exactly that, so a
   * delegation can never be a free pass.
   */
  readonly delegatedTo?: CheckName;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Evidence
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Immutable evidence, bound to the exact transaction that was evaluated.
 *
 * Every RPC observation below carries the `blockTag` it was taken at, and every
 * one of them shares the SAME tag, because the pipeline pins exactly one block
 * before the first read. `snapshotAtomic` states whether that held.
 */
export interface UnifiedEvidence {
  /** keccak256 over the canonical 0x53 envelope. The binding anchor. */
  readonly transactionHash: string;
  /** The `sender_digest` the sender signature was verified against. */
  readonly senderDigest: string;
  /** Sender recovered from the signature. Never caller-supplied. */
  readonly sender: string;
  /** Payer field as decoded from the envelope. */
  readonly payer: string;
  /** Address the payer signature recovered to, or `null` on the delegated path. */
  readonly payerRecovered: string | null;
  /** Chain id DECODED from the envelope (not the requested one). */
  readonly chainId: string;
  /** The canonical envelope bytes that were verified. */
  readonly serializedEnvelope: string;
  /** The pinned block every observation belongs to. `null` before pinning. */
  readonly blockTag: string | null;
  readonly blockNumber: string | null;
  readonly blockHash: string | null;
  /** True only when every RPC observation used the same pinned block. */
  readonly snapshotAtomic: boolean;
  /** Gas assessment, or `null` when it was never attempted. */
  readonly gas: GasAssessment | null;
  /** Target simulation, or `null` when it was never attempted. */
  readonly simulation: SimulationAssessment | null;
  /** Sender activation observation. Always present once the pipeline runs. */
  readonly activation: ActivationObservation | null;
  /** Sponsor-wide watermark assessment. */
  readonly watermark: WatermarkAssessment | null;
  /** Whether the sender signature was cryptographically verified. Always true here. */
  readonly senderVerified: true;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Input
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * The complete input to the authoritative pipeline.
 *
 * Note what is absent: there is no `sender`, no `payer`, no `verified`, and no
 * `approved`. Identity can only come from the bytes.
 */
export interface UnifiedPreflightInput {
  /** Raw `0x`-prefixed 0x53 signed envelope. */
  readonly envelope: string;
  /** Policy set to evaluate the verified transaction against. */
  readonly policy: PolicySet;
  /** The chain the caller believes it is talking to. Compared to the envelope. */
  readonly chainId: bigint;
  /** Read-only transport. This module ships none. */
  readonly rpc: EthCallRpc;
  /** Which sponsor role this preflight is about. Explicit, never defaulted. */
  readonly sponsorRole: SponsorRole;
  /** Optional explicit sponsor address; must match `sponsorRole`. */
  readonly sponsor?: `0x${string}`;
  /**
   * Optional gas safety margin, in basis points. Default 2,000 bps (20%), the
   * documented sizing rule from the official starter kit
   * (`ceil(eth_estimateGas * 1.20)`) and the Pharos Gas Model example.
   *
   * Supplying a value overrides that default explicitly (including `0`, which
   * disables the margin) and the value actually applied is echoed into the
   * evidence. The margin is a sizing rule only: estimation success never
   * produces APPROVED on its own.
   */
  readonly safetyMarginBps?: number;
}

/** The pipeline's complete result. */
export interface UnifiedPreflightResult {
  readonly outcome: UnifiedOutcome;
  /** Stable machine-readable code. Closed set. */
  readonly reasonCode: UnifiedReasonCode;
  /** One-sentence explanation of the decision. */
  readonly reason: string;
  /**
   * Every check that was reached, in execution order. Never reordered.
   *
   * A check is ABSENT when the pipeline stopped before reaching it: a rejection
   * at stage 3 never evaluates gas, and pretending otherwise with a synthetic
   * `SKIPPED` entry would imply a decision that was never attempted. So
   * "absent" is meaningful, and `checks` always ends at the check that decided
   * the outcome (or at `SPONSOR_PREVIEW` for an approval).
   */
  readonly checks: readonly CheckResult[];
  /** Evidence, present only when a verified transaction existed. */
  readonly evidence: UnifiedEvidence | null;
  /** Interpreted sponsor observations, for the dashboard. */
  readonly sponsorObservations: readonly SponsorObservation<unknown>[];
  /**
   * Guarantees that hold for EVERY result, stated explicitly so a consumer never
   * has to infer them.
   */
  readonly guarantees: UnifiedGuarantees;
}

/** What this pipeline promises, and what it does not. */
export interface UnifiedGuarantees {
  /** A signature was verified. Always true for a produced result. */
  readonly senderSignatureVerified: true;
  /** Evidence is bound to the exact bytes evaluated. Always true. */
  readonly evidenceBoundToTransaction: true;
  /** This is a preflight: nothing was signed. */
  readonly signed: false;
  /** Nothing was broadcast. */
  readonly broadcast: false;
  /** `willPay` was never called, so no quota was reserved. */
  readonly willPayInvoked: false;
  /** A preflight approval is NOT inclusion and NOT execution. */
  readonly guaranteesInclusion: false;
  /** State may change between this preflight and any submission. */
  readonly stateMayChangeAfterPreflight: true;
}

/** The closed set of reason codes. */
export type UnifiedReasonCode =
  | 'ALL_CHECKS_PASSED'
  | 'ENVELOPE_INVALID'
  | 'ENVELOPE_INDETERMINATE'
  | 'PAYER_AUTHORIZATION_FAILED'
  | 'PAYER_AUTHORIZATION_INDETERMINATE'
  | 'POLICY_REJECTED'
  | 'POLICY_INDETERMINATE'
  | 'POLICY_EVALUATION_ERROR'
  | 'CHAIN_MISMATCH'
  | 'SNAPSHOT_UNAVAILABLE'
  | 'CONTRACT_CREATION_UNSUPPORTED'
  | 'SPONSOR_ROLE_INVALID'
  | 'SPONSOR_ROLE_UNSUPPORTED'
  | 'SPONSOR_STATE_UNAVAILABLE'
  | 'SPONSOR_DECLINED'
  | 'SPONSOR_GAS_PRICE_CAP_EXCEEDED'
  | 'SPONSOR_PREVIEW_UNAVAILABLE'
  | 'GAS_INSUFFICIENT'
  | 'GAS_UNVERIFIABLE'
  | 'SIMULATION_REVERTED'
  | 'SIMULATION_UNVERIFIABLE';

/** Which outcome each reason code implies. */
export const UNIFIED_REASON_OUTCOME: Readonly<Record<UnifiedReasonCode, UnifiedOutcome>> =
  Object.freeze({
    ALL_CHECKS_PASSED: 'APPROVED',
    ENVELOPE_INVALID: 'REJECTED',
    ENVELOPE_INDETERMINATE: 'INCONCLUSIVE',
    /*
     * A DEFINITE payer failure: the signature recovered to a different address
     * than the envelope named. The payer did not authorize these bytes.
     */
    PAYER_AUTHORIZATION_FAILED: 'REJECTED',
    /*
     * The payer check could not be performed at all (malformed signature,
     * library throw). An inability to check is never a rejection.
     */
    PAYER_AUTHORIZATION_INDETERMINATE: 'INCONCLUSIVE',
    POLICY_REJECTED: 'REJECTED',
    POLICY_INDETERMINATE: 'INCONCLUSIVE',
    POLICY_EVALUATION_ERROR: 'INCONCLUSIVE',
    CHAIN_MISMATCH: 'REJECTED',
    /* No consistent block could be pinned, so nothing was observed. */
    SNAPSHOT_UNAVAILABLE: 'INCONCLUSIVE',
    /* Deployment has no callee to estimate or simulate; not approximated. */
    CONTRACT_CREATION_UNSUPPORTED: 'INCONCLUSIVE',
    /* The supplied sponsor address is not the ChallengeSponsor's: a real refusal. */
    SPONSOR_ROLE_INVALID: 'REJECTED',
    /* The role is real but this pipeline has no read path for it. */
    SPONSOR_ROLE_UNSUPPORTED: 'INCONCLUSIVE',
    SPONSOR_STATE_UNAVAILABLE: 'INCONCLUSIVE',
    SPONSOR_DECLINED: 'REJECTED',
    /*
     * A DEFINITE pre-inclusion refusal: the transaction's maxFeePerGas exceeds
     * the sponsor vault's on-chain cap, so the node would discard it before the
     * sponsor ever saw it. Not a policy decline, but unambiguously not sponsorable.
     */
    SPONSOR_GAS_PRICE_CAP_EXCEEDED: 'REJECTED',
    SPONSOR_PREVIEW_UNAVAILABLE: 'INCONCLUSIVE',
    GAS_INSUFFICIENT: 'REJECTED',
    GAS_UNVERIFIABLE: 'INCONCLUSIVE',
    SIMULATION_REVERTED: 'REJECTED',
    SIMULATION_UNVERIFIABLE: 'INCONCLUSIVE',
  });

/* ══════════════════════════════════════════════════════════════════════════════
 * The pipeline
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Run the complete authoritative preflight.
 *
 * Never throws. Every failure is a typed `CheckResult` plus a reason code, so a
 * caller cannot accidentally receive an exception instead of a decision, and a
 * throw can never be mistaken for a pass.
 */
export async function runUnifiedPreflight(
  input: UnifiedPreflightInput,
): Promise<UnifiedPreflightResult> {
  const checks: CheckResult[] = [];
  const observations: SponsorObservation<unknown>[] = [];

  /* ── Stage 1–4: decode, canonicalize, recover, verify payer, evaluate policy ─
   *
   * ONE call, reusing the pinned composition. It performs decode → static
   * validation → canonical round-trip → digest → recovery → hash → policy, and
   * returns the `VerifiedSender` it produced. Nothing below re-verifies.
   */
  let composed: PolicyEvaluationResult;
  try {
    composed = await evaluatePolicyForEnvelopePinned(input.envelope, input.policy);
  } catch (error) {
    // The pinned entry is contractually non-throwing; this is defence in depth.
    checks.push({
      name: 'ENVELOPE_DECODE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `The verification pipeline threw unexpectedly: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'VERIFICATION_THREW',
    });
    return finalize('INCONCLUSIVE', 'ENVELOPE_INDETERMINATE', checks, null, observations);
  }

  if (composed.outcome === 'VERIFICATION_FAILED') {
    /*
     * INVALID is a definite negative answer about these bytes. INDETERMINATE is
     * "this adapter does not implement that transaction type" — an inability to
     * answer, not a rejection. They must not be collapsed.
     *
     * The failing STAGE decides which check is reported. A recovery failure is a
     * statement about the SENDER SIGNATURE, not about decoding: reporting it as
     * `ENVELOPE_DECODE` would leave `SENDER_SIGNATURE` as vocabulary that is
     * declared but never emitted, and would tell an operator to look at the
     * wrong thing. Both stages still map to `ENVELOPE_INVALID` / `REJECTED`
     * because a signature that does not recover makes the envelope, as a signed
     * transaction, invalid — that reason code is accurate, not a euphemism.
     */
    const rejected = composed.status === 'INVALID';
    const failedCheck: CheckName =
      composed.stage === 'RECOVERY' ? 'SENDER_SIGNATURE' : 'ENVELOPE_DECODE';

    /*
     * When the failure is at or after recovery, decoding genuinely SUCCEEDED.
     * Recording that PASS keeps the check list a truthful narrative instead of
     * implying the bytes never parsed.
     */
    if (failedCheck !== 'ENVELOPE_DECODE') {
      checks.push({
        name: 'ENVELOPE_DECODE',
        status: 'PASS',
        mandatory: true,
        detail:
          'The envelope decoded and passed static validation; the failure reported below ' +
          `occurred later, at the ${composed.stage} stage.`,
        code: null,
      });
    }

    checks.push({
      name: failedCheck,
      status: rejected ? 'FAIL' : 'UNAVAILABLE',
      mandatory: true,
      detail: `${composed.stage}: ${composed.reason}`,
      code: composed.code,
    });
    return finalize(
      rejected ? 'REJECTED' : 'INCONCLUSIVE',
      rejected ? 'ENVELOPE_INVALID' : 'ENVELOPE_INDETERMINATE',
      checks,
      null,
      observations,
    );
  }

  /* From here on, verification succeeded and `composed.verification` exists. */
  const verification = composed.verification;
  const transaction: NativeSponsoredTransaction = verification.transaction;

  checks.push({
    name: 'ENVELOPE_DECODE',
    status: 'PASS',
    mandatory: true,
    detail:
      'Decoded, statically validated, canonically re-encoded and re-hashed to the same digest. ' +
      `Transaction hash ${verification.transactionHash}.`,
    code: null,
  });

  checks.push({
    name: 'SENDER_SIGNATURE',
    status: 'PASS',
    mandatory: true,
    detail:
      `Sender signature recovered to ${verification.sender} over sender_digest ` +
      `${verification.senderDigest}. The sender is derived from the signature, not supplied.`,
    code: null,
  });

  /* ── Stage 3: payer authorization ─────────────────────────────────────────
   *
   * Two paths, and they are NOT interchangeable:
   *
   *   EOA payer       `payerData` is a 65-byte signature over `payer_digest`.
   *                   Verified locally with `recoverPayer` and compared to the
   *                   `payer` field. A mismatch is a definitive FAIL.
   *
   *   Contract payer  `payerData` is opaque, contract-specific data. There is no
   *                   local verification possible, and calling `willPay` to ask
   *                   is forbidden (it reserves quota). Authorization is
   *                   therefore DELEGATED to the sponsor's own `checkPayment`,
   *                   which the contract computes from its own state. The
   *                   pipeline still requires that preview to pass.
   *
   * ── THE 65-BYTE AMBIGUITY, AND WHY IT IS NOT DELEGATED ─────────────────────
   * `recoverPayer` throws `PAYER_DATA_INVALID` for BOTH "not 65 bytes" and "65
   * bytes whose scalars are not a valid signature". Those two cases are NOT the
   * same thing:
   *
   *   - not 65 bytes      → cannot be an EOA signature, so it is contract data.
   *                         Delegation is correct.
   *   - 65 bytes, invalid → EOA-SHAPED but unusable. It might be a corrupted EOA
   *                         signature, or a contract blob that happens to be 65
   *                         bytes. RAKSA cannot tell without the payer's account
   *                         code, and it must not guess.
   *
   * Delegating the second case would let a broken EOA signature be laundered into
   * "the contract payer said yes" — a false approval. So it is reported
   * INCONCLUSIVE instead: honest about the limitation, never an approval.
   */
  let payerRecovered: string | null = null;
  let payerDelegated = false;
  const payerDataByteLength = (transaction.payerData.length - 2) / 2;

  try {
    const recovered = await recoverPayer(transaction, verification.sender as `0x${string}`);
    payerRecovered = recovered;

    if (recovered.toLowerCase() !== transaction.payer.toLowerCase()) {
      checks.push({
        name: 'PAYER_AUTHORIZATION',
        status: 'FAIL',
        mandatory: true,
        detail:
          `payerData recovers to ${recovered}, but the envelope names ${transaction.payer}. ` +
          'The payer did not authorize this transaction.',
        code: 'PAYER_MISMATCH',
      });
      return finalize('REJECTED', 'PAYER_AUTHORIZATION_FAILED', checks, null, observations);
    }

    checks.push({
      name: 'PAYER_AUTHORIZATION',
      status: 'PASS',
      mandatory: true,
      detail:
        `EOA payer authorization verified: payerData recovers to ${recovered}, matching the ` +
        'envelope payer field over payer_digest.',
      code: null,
    });
  } catch (error) {
    const code = error instanceof SignatureRecoveryError ? error.code : 'RECOVERY_FAILED';

    if (code === 'PAYER_DATA_INVALID' && payerDataByteLength !== 65) {
      /*
       * Not EOA-shaped at all, so this is the contract-payer path. NOT a failure
       * and NOT a pass: it is a check RAKSA cannot perform. The authoritative
       * substitute is the sponsor's checkPayment preview, which must pass.
       */
      payerDelegated = true;
      checks.push({
        name: 'PAYER_AUTHORIZATION',
        status: 'DELEGATED',
        mandatory: true,
        /*
         * The substitute is named HERE, at the point of delegation, so the
         * approval gate can verify that it actually passed. A delegation without
         * a named, passing substitute is never an approval.
         */
        delegatedTo: 'SPONSOR_PREVIEW',
        detail:
          `payerData is ${payerDataByteLength} bytes, not a 65-byte EOA signature, so the payer ` +
          'is a contract account. Contract-payer authorization cannot be verified locally and ' +
          "is delegated to the sponsor's own checkPayment preview, which must pass for approval.",
        code: 'CONTRACT_PAYER_DELEGATED',
      });
    } else {
      /*
       * Either a genuine recovery/transport failure, or a 65-byte blob that is
       * EOA-shaped but does not verify. Both are "cannot establish", never a
       * delegation and never a rejection.
       */
      const why =
        code === 'PAYER_DATA_INVALID'
          ? `payerData is 65 bytes (EOA-shaped) but is not a valid signature: ${
              error instanceof Error ? error.message : String(error)
            }. RAKSA cannot distinguish a corrupted EOA signature from a 65-byte contract ` +
            "blob without the payer's account code, so this is not delegated and not rejected."
          : `Payer authorization could not be established (${code}): ${
              error instanceof Error ? error.message : String(error)
            }`;

      checks.push({
        name: 'PAYER_AUTHORIZATION',
        status: 'UNAVAILABLE',
        mandatory: true,
        detail: why,
        code,
      });
      return finalize(
        'INCONCLUSIVE',
        'PAYER_AUTHORIZATION_INDETERMINATE',
        checks,
        null,
        observations,
      );
    }
  }

  /* ── Stage 4: policy, from the engine's own verdict ──────────────────────── */
  if (composed.outcome === 'ADAPTER_REJECTED') {
    checks.push({
      name: 'POLICY',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `Verification succeeded but the transaction could not be projected for policy: ${composed.reason}`,
      code: composed.code,
    });
    return finalize('INCONCLUSIVE', 'POLICY_INDETERMINATE', checks, null, observations);
  }

  if (composed.outcome === 'EVALUATION_ERROR') {
    checks.push({
      name: 'POLICY',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `The policy engine threw: ${composed.reason}`,
      code: composed.code,
    });
    return finalize('INCONCLUSIVE', 'POLICY_EVALUATION_ERROR', checks, null, observations);
  }

  const verdict = composed.policy;

  if (verdict.conclusive !== true) {
    checks.push({
      name: 'POLICY',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `The policy engine could not conclusively evaluate ${verdict.indeterminate.length} rule(s): ` +
        `${verdict.indeterminate.map((r) => r.ruleId ?? r.ruleType ?? 'unnamed').join(', ')}. ` +
        'An indeterminate mandatory rule is not an approval.',
      code: 'POLICY_INDETERMINATE',
    });
    return finalize('INCONCLUSIVE', 'POLICY_INDETERMINATE', checks, null, observations);
  }

  if (verdict.passed !== true) {
    checks.push({
      name: 'POLICY',
      status: 'FAIL',
      mandatory: true,
      detail:
        `The policy engine rejected this transaction: ` +
        `${verdict.blockingViolations.map((v) => v.message).join('; ') || 'no explanation supplied'}`,
      code: 'POLICY_REJECTED',
    });
    return finalize('REJECTED', 'POLICY_REJECTED', checks, null, observations);
  }

  checks.push({
    name: 'POLICY',
    status: 'PASS',
    mandatory: true,
    detail:
      `The policy engine passed all ${verdict.ruleResults.length} rule(s) against the VERIFIED ` +
      `transaction and the recovered sender ${verification.sender}.`,
    code: null,
  });

  /* ── Stage 5: chain identity, from the DECODED envelope ──────────────────── */
  if (transaction.chainId !== input.chainId) {
    checks.push({
      name: 'CHAIN_IDENTITY',
      status: 'FAIL',
      mandatory: true,
      detail:
        `The envelope is bound to chain ${transaction.chainId.toString()}, but the request ` +
        `expected ${input.chainId.toString()}.`,
      code: 'CHAIN_MISMATCH',
    });
    return finalize('REJECTED', 'CHAIN_MISMATCH', checks, null, observations);
  }

  checks.push({
    name: 'CHAIN_IDENTITY',
    status: 'PASS',
    mandatory: true,
    detail:
      `The envelope is bound to chain ${transaction.chainId.toString()}, which matches the ` +
      'requested chain. Identity is taken from the DECODED envelope, never from configuration.',
    code: null,
  });

  /* ── Sponsor role resolution (anti-substitution) ─────────────────────────── */
  let sponsorAddress: `0x${string}`;
  try {
    /*
     * An explicit sponsor address must be the ChallengeSponsor's, byte for byte.
     * `assertSponsorRole` is the ONE anti-substitution gate; reusing it here means
     * TargetedSponsor's address cannot be passed off as the Step 2 quota payer.
     */
    sponsorAddress =
      input.sponsor === undefined
        ? resolveChallengeSponsor().address
        : assertSponsorRole('challenge', input.sponsor).address;
  } catch (error) {
    checks.push({
      name: 'SPONSOR_ROLE',
      status: 'FAIL',
      mandatory: true,
      detail: `Sponsor role/address mismatch: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'SPONSOR_ROLE_INVALID',
    });
    return finalize('REJECTED', 'SPONSOR_ROLE_INVALID', checks, null, observations);
  }

  if (input.sponsorRole !== 'challenge') {
    /*
     * RAKSA implements a ChallengeSponsor read path only. Claiming to preflight a
     * FaucetSponsor or TargetedSponsor transaction would be a fabricated answer,
     * so this is reported rather than approximated.
     */
    checks.push({
      name: 'SPONSOR_ROLE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `No read path is implemented for sponsor role "${input.sponsorRole}". Only ` +
        '"challenge" is supported; the others are not approximated.',
      code: 'SPONSOR_ROLE_UNSUPPORTED',
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_ROLE_UNSUPPORTED', checks, null, observations);
  }

  checks.push({
    name: 'SPONSOR_ROLE',
    status: 'PASS',
    mandatory: true,
    detail:
      `Sponsor role "challenge" resolved to ${sponsorAddress}, verified against the canonical ` +
      'role table. No substitution occurred.',
    code: null,
  });

  /* ── Contract creation: refused explicitly, before any read ──────────────── */
  if (transaction.to === null) {
    /*
     * A deployment has no callee. Gas estimation and `eth_call` simulation both
     * need a `to`, and substituting the sponsor address (or any other) would
     * estimate and simulate a DIFFERENT call than the one signed — a fabricated
     * result. So this is refused up front, honestly, rather than approximated.
     */
    checks.push({
      name: 'TARGET_SIMULATION',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        'This transaction deploys a contract (to = null). Gas estimation and target ' +
        'simulation both require a callee, and substituting one would evaluate a different ' +
        'call than the one signed. Deployment is therefore not preflighted by this pipeline.',
      code: 'CONTRACT_CREATION_UNSUPPORTED',
    });
    return finalize('INCONCLUSIVE', 'CONTRACT_CREATION_UNSUPPORTED', checks, null, observations);
  }

  /* ── Pin ONE block. Every RPC observation below shares this tag. ─────────── */
  let block: BlockContext;
  try {
    block = await pinBlock(input.rpc);
  } catch (error) {
    checks.push({
      name: 'SNAPSHOT',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `A consistent block could not be pinned, so no state was observed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'BLOCK_UNAVAILABLE',
    });
    return finalize('INCONCLUSIVE', 'SNAPSHOT_UNAVAILABLE', checks, null, observations);
  }

  /*
   * SNAPSHOT records that ONE block was pinned before the first read and that
   * every observation below reuses it. It is a separate check from
   * CHAIN_IDENTITY because they fail independently: a caller can be on the right
   * chain and still be unable to pin a consistent block, and vice versa.
   */
  checks.push({
    name: 'SNAPSHOT',
    status: 'PASS',
    mandatory: true,
    detail:
      `One block was pinned before the first read and reused for every observation: ` +
      `block ${block.number.toString()} (${block.hash}). Reads therefore describe a single ` +
      'consistent state, not a sequence of drifting ones.',
    code: null,
  });

  /* ── Stage 6: sponsor state ──────────────────────────────────────────────── */
  let snapshot: ChallengeSponsorSnapshot;
  try {
    snapshot = await readChallengeSponsorSnapshot({
      rpc: input.rpc,
      sponsor: sponsorAddress,
      accounts: [{ label: 'A', address: verification.sender as `0x${string}` }],
      chainId: transaction.chainId,
      block,
    });
  } catch (error) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `Sponsor state could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
      code: 'SPONSOR_READ_FAILED',
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_STATE_UNAVAILABLE', checks, null, observations);
  }

  /* Interpret each observation. `0x` never becomes zero; a failure never becomes 0n. */
  const pausedObs = interpretQuotaRead(snapshot.paused, (v) => v === false);
  const targetObs = interpretQuotaRead(
    snapshot.allowedTarget,
    (v) => v.toLowerCase() === '0x0000000000000000000000000000000000000000',
  );
  const selectorObs = interpretQuotaRead(snapshot.allowedSelector, (v) => v === '0x00000000');
  const maxGasObs = interpretQuotaRead(snapshot.maxGasLimitPerTx, (v) => v === 0n);
  const vaultObs = interpretQuotaRead(snapshot.vault, (v) => v.lockedWei === 0n);

  const accountQuota = snapshot.accounts[0];
  const grantedObs = interpretQuotaRead(accountQuota!.granted, (v) => v === false);
  const budgetObs = interpretQuotaRead(accountQuota!.remaining, (v) => v === 0n);

  observations.push(pausedObs, targetObs, selectorObs, maxGasObs, vaultObs, grantedObs, budgetObs);

  const watermark = assessWatermark(snapshot.vault);

  /*
   * The sponsor CONFIGURATION must be readable for the preview to be
   * interpretable: without `paused`, `allowedTarget` and `allowedSelector` a
   * decline could come from a contract we do not understand. A failed config read
   * is therefore a mandatory INCONCLUSIVE, not a diagnostic.
   */
  const configReads = [pausedObs, targetObs, selectorObs, maxGasObs];
  const configFailure = configReads.find((observation) => observation.verified !== true);

  if (configFailure !== undefined) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `Sponsor configuration is not readable at block ${block.number.toString()}: ` +
        `${configFailure.state} — ${configFailure.explanation}`,
      code: configFailure.state,
    });
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_STATE_UNAVAILABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({
          sender: verification.sender,
          blockTag: block.tag,
        }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  /* A verified pause is a definitive sponsor refusal. */
  if (pausedObs.value === true) {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'FAIL',
      mandatory: true,
      detail: 'The sponsor contract is paused at this block, so it will not pay for any call.',
      code: 'SPONSOR_PAUSED',
    });
    return finalize(
      'REJECTED',
      'SPONSOR_DECLINED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  /*
   * ── The sponsor's on-chain gas-price cap ──────────────────────────────────
   *
   * `vaultStatus.maxGasPriceWei` is the registry's `maxGasPriceOf(sponsor)`, an
   * authoritative on-chain ceiling on `maxFeePerGas`. A transaction above it is
   * rejected by the node BEFORE inclusion, so it can never be sponsored — no
   * amount of budget or policy compliance changes that.
   *
   * The legacy R8 pipeline enforced this (`inspectGasPriceCap`); the unified
   * pipeline must too, or a caller could receive APPROVED for a transaction the
   * node is guaranteed to discard. That would be a false approval.
   *
   * When the vault read FAILED there is no cap to compare against. That is not a
   * pass and not a decline: it is an inability to answer, so it is a mandatory
   * INCONCLUSIVE — the same fail-closed rule as every other mandatory check.
   */
  const capVerdict = inspectGasPriceCap({
    vault: snapshot.vault,
    proposedMaxFeePerGasWei: transaction.maxFeePerGas,
    block,
  });

  if (capVerdict.status === 'EXCEEDS_CAP') {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'FAIL',
      mandatory: true,
      detail: capVerdict.explanation,
      code: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
    });
    return finalize(
      'REJECTED',
      'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (capVerdict.status === 'NOT_AVAILABLE') {
    checks.push({
      name: 'SPONSOR_STATE',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `The sponsor's gas-price cap could not be read (${capVerdict.reason}: ` +
        `${capVerdict.message}), so the proposed maxFeePerGas ${transaction.maxFeePerGas.toString()} ` +
        'wei cannot be compared against it. The network gas price is a different quantity and is ' +
        'never substituted for the on-chain cap.',
      code: capVerdict.reason,
    });
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_STATE_UNAVAILABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas: null,
        simulation: null,
        activation: observeSenderActivation({ sender: verification.sender, blockTag: block.tag }),
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'SPONSOR_STATE',
    status: 'PASS',
    mandatory: true,
    detail:
      `Sponsor configuration read at block ${block.number.toString()}: not paused, ` +
      `allowedTarget ${String(targetObs.value)}, allowedSelector ${String(selectorObs.value)}, ` +
      `maxGasLimitPerTx ${String(maxGasObs.value)}. ` +
      `Gas-price cap: proposed maxFeePerGas ${transaction.maxFeePerGas.toString()} wei is within ` +
      `the on-chain cap ${capVerdict.maxGasPriceWei.toString()} wei ` +
      `(headroom ${capVerdict.headroomWei.toString()} wei). ` +
      `Per-sender budget: ${budgetObs.state}. ` +
      `Watermark: ${watermark.verdict} (${watermark.explanation.split('.')[0]}).`,
    code: null,
  });

  /* ── Stage 7: sender activation — honestly UNKNOWN, non-blocking ─────────── */
  const activation = observeSenderActivation({
    sender: verification.sender,
    blockTag: block.tag,
  });

  checks.push({
    name: 'SENDER_ACTIVATION',
    status: 'UNAVAILABLE',
    mandatory: false,
    detail: activation.explanation,
    code: activation.unknownReason,
  });

  /* ── Stage 8: gas ────────────────────────────────────────────────────────── */
  const gas = await assessGas({
    rpc: input.rpc,
    from: verification.sender,
    /*
     * `transaction.to` is non-null here: contract creation returned above. Using
     * the decoded callee (never a substitute) keeps the estimate about the exact
     * call that was signed.
     */
    to: transaction.to,
    data: transaction.data,
    value: transaction.value,
    requestedGasLimit: transaction.gasLimit,
    blockTag: block.tag,
    ...(input.safetyMarginBps === undefined ? {} : { safetyMarginBps: input.safetyMarginBps }),
  });

  if (gas.verdict === 'INSUFFICIENT') {
    checks.push({
      name: 'GAS',
      status: 'FAIL',
      mandatory: true,
      detail: gas.explanation,
      code: 'GAS_INSUFFICIENT',
    });
    return finalize(
      'REJECTED',
      'GAS_INSUFFICIENT',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation: null,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (gas.verdict !== 'SUFFICIENT') {
    checks.push({
      name: 'GAS',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: gas.explanation,
      code: gas.failureKind ?? gas.verdict,
    });
    return finalize(
      'INCONCLUSIVE',
      'GAS_UNVERIFIABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation: null,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'GAS',
    status: 'PASS',
    mandatory: true,
    detail: gas.explanation,
    code: null,
  });

  /* ── Stage 9: target simulation ──────────────────────────────────────────── */
  const simulation = await simulateTargetCall({
    rpc: input.rpc,
    transactionHash: verification.transactionHash,
    expectedTransactionHash: verification.transactionHash,
    sender: verification.sender,
    to: transaction.to,
    value: transaction.value,
    data: transaction.data,
    blockTag: block.tag,
  });

  if (simulation.verdict === 'REVERTED') {
    checks.push({
      name: 'TARGET_SIMULATION',
      status: 'FAIL',
      mandatory: true,
      detail: simulation.explanation,
      code: 'SIMULATION_REVERTED',
    });
    return finalize(
      'REJECTED',
      'SIMULATION_REVERTED',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  if (simulation.verdict !== 'SUCCEEDED') {
    checks.push({
      name: 'TARGET_SIMULATION',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: simulation.explanation,
      code: simulation.failureKind ?? simulation.verdict,
    });
    return finalize(
      'INCONCLUSIVE',
      'SIMULATION_UNVERIFIABLE',
      checks,
      buildEvidence({
        verification,
        block,
        payerRecovered,
        gas,
        simulation,
        activation,
        watermark,
        snapshotAtomic: true,
      }),
      observations,
    );
  }

  checks.push({
    name: 'TARGET_SIMULATION',
    status: 'PASS',
    mandatory: true,
    detail: simulation.explanation,
    code: null,
  });

  /* ── Stage 10: the sponsor's own preview ─────────────────────────────────── */
  const preview = await previewWillPay({
    rpc: input.rpc,
    sponsor: sponsorAddress,
    sender: verification.sender as `0x${string}`,
    nonce: transaction.nonce,
    gasLimit: transaction.gasLimit,
    maxFeePerGas: transaction.maxFeePerGas,
    effectivePriorityFeePerGas: transaction.maxPriorityFeePerGas,
    /*
     * The decoded callee, verbatim. `transaction.to` is non-null here (contract
     * creation returned earlier), and no substitute is ever used: the preview
     * must describe the exact call the sender signed.
     */
    to: transaction.to,
    value: transaction.value,
    data: transaction.data,
    payerData: transaction.payerData,
    chainId: transaction.chainId,
    block,
  });

  const evidence = buildEvidence({
    verification,
    block,
    payerRecovered,
    gas,
    simulation,
    activation,
    watermark,
    snapshotAtomic: true,
  });

  if (!isSponsorEvidence(preview.outcome)) {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `No sponsor decision could be established: ${preview.outcome.outcome} — ${
        'message' in preview.outcome ? preview.outcome.message : 'no message'
      }`,
      code: preview.failureKind ?? preview.outcome.outcome,
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_PREVIEW_UNAVAILABLE', checks, evidence, observations);
  }

  if (preview.outcome.decision === 'UNKNOWN_DECISION') {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail:
        `checkPayment returned decision index ${String(preview.outcome.decisionIndex)}, which is ` +
        'not in the known ChallengeSponsor enum. It is not interpreted as a decline.',
      code: 'UNKNOWN_DECISION_INDEX',
    });
    return finalize('INCONCLUSIVE', 'SPONSOR_PREVIEW_UNAVAILABLE', checks, evidence, observations);
  }

  if (preview.outcome.outcome === 'APPROVED') {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'PASS',
      mandatory: true,
      detail:
        `checkPayment returned Approved at block ${block.number.toString()}; reserve ` +
        `${preview.outcome.reserveWei?.toString() ?? 'null'} wei, available ` +
        `${preview.outcome.availableWei?.toString() ?? 'null'} wei.` +
        (payerDelegated
          ? ' This preview is also the authoritative contract-payer authorization check.'
          : ''),
      code: null,
    });
  } else {
    checks.push({
      name: 'SPONSOR_PREVIEW',
      status: 'FAIL',
      mandatory: true,
      detail:
        `ChallengeSponsor declined: ${preview.outcome.reason ?? 'unknown reason'} ` +
        `(decision index ${String(preview.outcome.decisionIndex)}) at block ` +
        `${block.number.toString()}.`,
      code: 'SPONSOR_DECLINED',
    });
    return finalize('REJECTED', 'SPONSOR_DECLINED', checks, evidence, observations);
  }

  /* ── Stage 11–12: the ONE approval path ──────────────────────────────────── */
  if (!everyMandatoryCheckPassed(checks)) {
    /*
     * Unreachable by construction — every non-PASS mandatory check returns above.
     * Kept as a structural backstop: if a future stage is added without a return,
     * approval becomes impossible rather than silently easier.
     */
    return finalize(
      'INCONCLUSIVE',
      'SPONSOR_PREVIEW_UNAVAILABLE',
      checks,
      evidence,
      observations,
    );
  }

  return finalize(
    'APPROVED',
    'ALL_CHECKS_PASSED',
    checks,
    evidence,
    observations,
    `Every mandatory check passed at block ${block.number.toString()}: the envelope is canonical, ` +
      `the sender signature recovered to ${verification.sender}, payer authorization is ` +
      `${payerDelegated ? 'delegated to and satisfied by the sponsor preview' : 'verified'}, ` +
      'policy passed, chain identity matched, sponsor state was read, gas was sufficient, the ' +
      'target call simulated successfully, and the sponsor preview approved. This is a ' +
      'PREFLIGHT: nothing was signed, broadcast, or included, and state may change before any ' +
      'submission.',
  );
}

/* ══════════════════════════════════════════════════════════════════════════════
 * Helpers
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * The single approval predicate.
 *
 * A mandatory check contributes to approval at `PASS`, or at `DELEGATED` **only
 * when the check it names as its substitute actually PASSED**. Both halves
 * matter:
 *
 *   - Treating `DELEGATED` as a pass on its own would let any check exempt
 *     itself from approval by declaring itself delegated.
 *   - Treating `DELEGATED` as never admissible would make the contract-payer
 *     path — the NORMAL ChallengeSponsor case — impossible to approve, which
 *     would be a fabricated failure rather than an honest one.
 *
 * So the delegation is honoured, but only with proof. A `DELEGATED` check with
 * no `delegatedTo`, or whose substitute is absent from the result or did not
 * PASS, blocks approval exactly like any other non-PASS status.
 */
function everyMandatoryCheckPassed(checks: readonly CheckResult[]): boolean {
  return checks.every((check) => {
    if (!check.mandatory) return true;
    if (check.status === 'PASS') return true;
    if (check.status !== 'DELEGATED') return false;

    /* Delegated: require a named substitute that is present and passed. */
    if (check.delegatedTo === undefined) return false;
    const substitute = checks.find((candidate) => candidate.name === check.delegatedTo);
    return substitute !== undefined && substitute.status === 'PASS';
  });
}

/** Build immutable evidence from the verified transaction and every observation. */
function buildEvidence(params: {
  readonly verification: {
    readonly sender: string;
    readonly transactionHash: string;
    readonly senderDigest: string;
    readonly serialized: string;
    readonly transaction: NativeSponsoredTransaction;
  };
  readonly block: BlockContext;
  readonly payerRecovered: string | null;
  readonly gas: GasAssessment | null;
  readonly simulation: SimulationAssessment | null;
  readonly activation: ActivationObservation;
  readonly watermark: WatermarkAssessment;
  readonly snapshotAtomic: boolean;
}): UnifiedEvidence {
  const { verification, block } = params;

  return Object.freeze({
    transactionHash: verification.transactionHash,
    senderDigest: verification.senderDigest,
    sender: verification.sender,
    payer: verification.transaction.payer,
    payerRecovered: params.payerRecovered,
    chainId: verification.transaction.chainId.toString(),
    serializedEnvelope: verification.serialized,
    blockTag: block.tag,
    blockNumber: block.number.toString(),
    blockHash: block.hash,
    snapshotAtomic: params.snapshotAtomic,
    gas: params.gas,
    simulation: params.simulation,
    activation: params.activation,
    watermark: params.watermark,
    senderVerified: true,
  });
}

/** Assemble the final result. The only place an outcome is ever emitted. */
function finalize(
  outcome: UnifiedOutcome,
  reasonCode: UnifiedReasonCode,
  checks: readonly CheckResult[],
  evidence: UnifiedEvidence | null,
  observations: readonly SponsorObservation<unknown>[],
  reasonOverride?: string,
): UnifiedPreflightResult {
  /*
   * Structural cross-check: the reason code and the outcome must agree. This
   * cannot be wrong by construction, but a silent disagreement between the two
   * is exactly the kind of thing that makes a decision untrustworthy, so it is
   * enforced rather than assumed.
   */
  const expected = UNIFIED_REASON_OUTCOME[reasonCode];
  if (expected !== outcome) {
    throw new Error(
      `unified preflight invariant violated: reason code ${reasonCode} implies ${expected}, ` +
        `but outcome ${outcome} was emitted`,
    );
  }

  const failed = checks.filter((check) => check.mandatory && check.status === 'FAIL');

  const reason =
    reasonOverride ??
    (outcome === 'REJECTED'
      ? `Rejected: ${failed.map((check) => `${check.name} — ${check.detail}`).join(' | ')}`
      : outcome === 'INCONCLUSIVE'
        ? `Inconclusive: ${
            checks
              .filter((check) => check.mandatory && check.status !== 'PASS')
              .map((check) => `${check.name} — ${check.detail}`)
              .join(' | ') || 'a mandatory check produced no answer'
          }`
        : 'All mandatory checks passed.');

  return Object.freeze({
    outcome,
    reasonCode,
    reason,
    checks: Object.freeze([...checks]),
    evidence,
    sponsorObservations: Object.freeze([...observations]),
    guarantees: Object.freeze({
      senderSignatureVerified: true as const,
      evidenceBoundToTransaction: true as const,
      signed: false as const,
      broadcast: false as const,
      willPayInvoked: false as const,
      guaranteesInclusion: false as const,
      stateMayChangeAfterPreflight: true as const,
    }),
  });
}

/* Re-exported so a consumer can type a fake transport without a deep import. */
export type { EthCallRpc } from '../challenge-sponsor-reader.js';
export { isReadOnlyRpcError, isQuotaReadSuccess };
