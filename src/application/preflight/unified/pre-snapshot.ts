/**
 * Pre-snapshot stages of the authoritative preflight pipeline.
 *
 * Covers envelope verification, payer authorization, policy, chain identity,
 * sponsor-role resolution, and the contract-creation refusal.
 */

import {
  evaluatePolicyForEnvelopePinned,
  type PolicyEvaluationResult,
  type VerifiedSender,
} from '../../pharos-0x53/policy-evaluation.js';
import { recoverPayer } from '../../native-sponsored-transaction/recovery.js';
import { SignatureRecoveryError } from '../../native-sponsored-transaction/recovery.js';
import type { NativeSponsoredTransaction } from '../../native-sponsored-transaction/protocol.js';
import { resolveChallengeSponsor, assertSponsorRole } from '../../sponsor-roles.js';
import type { SponsorObservation } from '../capabilities/sponsor-state.js';
import { finalize } from './result.js';
import type {
  CheckName,
  CheckResult,
  UnifiedPreflightInput,
  UnifiedPreflightResult,
} from './types.js';

export type PreSnapshotReady = {
  readonly ready: true;
  readonly verification: VerifiedSender;
  readonly transaction: NativeSponsoredTransaction;
  readonly to: NonNullable<NativeSponsoredTransaction['to']>;
  readonly payerRecovered: string | null;
  readonly payerDelegated: boolean;
  readonly sponsorAddress: `0x${string}`;
};

export type PreSnapshotResult =
  | { readonly ready: false; readonly result: UnifiedPreflightResult }
  | PreSnapshotReady;

export async function runPreSnapshotChecks(
  input: UnifiedPreflightInput,
  checks: CheckResult[],
  observations: SponsorObservation<unknown>[],
): Promise<PreSnapshotResult> {
  const stop = (...args: Parameters<typeof finalize>): PreSnapshotResult => ({
    ready: false,
    result: finalize(...args),
  });

  // Stage 1–4: decode, canonicalize, recover, verify payer, evaluate policy.
  // One call reuses the pinned composition; nothing below re-verifies.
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
    return stop('INCONCLUSIVE', 'ENVELOPE_INDETERMINATE', checks, null, observations);
  }

  if (composed.outcome === 'VERIFICATION_FAILED') {
    /*
     * INVALID is a definite negative answer about these bytes. INDETERMINATE
     * means the adapter does not implement that transaction type — an inability
     * to answer, not a rejection.
     *
     * The failing stage decides which check is reported: a recovery failure
     * concerns SENDER_SIGNATURE, not decoding. Both map to ENVELOPE_INVALID /
     * REJECTED because a signature that does not recover makes the signed
     * envelope invalid.
     */
    const rejected = composed.status === 'INVALID';
    const failedCheck: CheckName =
      composed.stage === 'RECOVERY' ? 'SENDER_SIGNATURE' : 'ENVELOPE_DECODE';

    // If failure occurred at or after recovery, decoding succeeded; record
    // that PASS so the check list reflects what actually ran.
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
    return stop(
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

  /*
   * Payer authorization paths:
   *
   *   EOA payer       payerData is a 65-byte signature over payer_digest,
   *                   verified locally with recoverPayer and compared to the
   *                   envelope's payer field.
   *
   *   Contract payer  payerData is opaque contract data, so no local
   *                   verification is possible. Calling willPay to ask is
   *                   forbidden (it reserves quota); authorization is delegated
   *                   to the sponsor's own checkPayment preview, which must
   *                   pass for approval.
   *
   * A 65-byte blob that fails recovery is EOA-shaped but unusable. It could be
   * a corrupted EOA signature or contract data; without the payer's account
   * code RAKSA cannot distinguish them, so it is reported INCONCLUSIVE rather
   * than delegated (which could launder a broken signature into an approval).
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
      return stop('REJECTED', 'PAYER_AUTHORIZATION_FAILED', checks, null, observations);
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
       * Not EOA-shaped, so this is the contract-payer path: not a failure and
       * not a pass, but a check delegated to the sponsor's checkPayment preview
       * (which must pass).
       */
      payerDelegated = true;
      checks.push({
        name: 'PAYER_AUTHORIZATION',
        status: 'DELEGATED',
        mandatory: true,
        /* Name the substitute at the point of delegation so approval can verify
         * it actually passed; delegation without a passing substitute is never
         * an approval. */
        delegatedTo: 'SPONSOR_PREVIEW',
        detail:
          `payerData is ${payerDataByteLength} bytes, not a 65-byte EOA signature, so the payer ` +
          'is a contract account. Contract-payer authorization cannot be verified locally and ' +
          "is delegated to the sponsor's own checkPayment preview, which must pass for approval.",
        code: 'CONTRACT_PAYER_DELEGATED',
      });
    } else {
      /*
       * A genuine recovery/transport failure, or a 65-byte EOA-shaped blob
       * that does not verify: cannot establish authorization, never delegated
       * and never rejected.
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
      return stop(
        'INCONCLUSIVE',
        'PAYER_AUTHORIZATION_INDETERMINATE',
        checks,
        null,
        observations,
      );
    }
  }

  // Stage 4: policy, from the engine's own verdict
  if (composed.outcome === 'ADAPTER_REJECTED') {
    checks.push({
      name: 'POLICY',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `Verification succeeded but the transaction could not be projected for policy: ${composed.reason}`,
      code: composed.code,
    });
    return stop('INCONCLUSIVE', 'POLICY_INDETERMINATE', checks, null, observations);
  }

  if (composed.outcome === 'EVALUATION_ERROR') {
    checks.push({
      name: 'POLICY',
      status: 'UNAVAILABLE',
      mandatory: true,
      detail: `The policy engine threw: ${composed.reason}`,
      code: composed.code,
    });
    return stop('INCONCLUSIVE', 'POLICY_EVALUATION_ERROR', checks, null, observations);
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
    return stop('INCONCLUSIVE', 'POLICY_INDETERMINATE', checks, null, observations);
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
    return stop('REJECTED', 'POLICY_REJECTED', checks, null, observations);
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

  // Stage 5: chain identity, from the decoded envelope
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
    return stop('REJECTED', 'CHAIN_MISMATCH', checks, null, observations);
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

  // Sponsor role resolution (anti-substitution)
  let sponsorAddress: `0x${string}`;
  try {
    /*
     * An explicit sponsor address must match the ChallengeSponsor's byte for
     * byte. `assertSponsorRole` is the anti-substitution gate, preventing
     * TargetedSponsor's address from being passed off as the quota payer.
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
    return stop('REJECTED', 'SPONSOR_ROLE_INVALID', checks, null, observations);
  }

  if (input.sponsorRole !== 'challenge') {
    /*
     * RAKSA implements a ChallengeSponsor read path only. FaucetSponsor and
     * TargetedSponsor are reported as unsupported rather than approximated.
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
    return stop('INCONCLUSIVE', 'SPONSOR_ROLE_UNSUPPORTED', checks, null, observations);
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

  // Contract creation: refused explicitly, before any read
  if (transaction.to === null) {
    /*
     * A deployment has no callee. Gas estimation and simulation both need a
     * `to`, and substituting one would evaluate a different call than signed.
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
    return stop('INCONCLUSIVE', 'CONTRACT_CREATION_UNSUPPORTED', checks, null, observations);
  }

  return {
    ready: true,
    verification,
    transaction,
    to: transaction.to,
    payerRecovered,
    payerDelegated,
    sponsorAddress,
  };
}
