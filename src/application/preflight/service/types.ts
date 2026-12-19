/**
 * RAKSA preflight outcome vocabulary, request/result types, and context.
 */

import type { Address, Hex } from 'viem';
import type { PolicySet } from '../../../types.js';
import type { BlockContext, EthCallRpc } from '../../read-only-rpc.js';
import type { SponsorRole } from '../../sponsor-roles.js';

/* Outcome vocabulary */

/** The three top-level preflight outcomes. There are no others. */
export type PreflightOutcome = 'APPROVED' | 'DECLINED' | 'INCONCLUSIVE';

/**
 * Structured reason codes.
 *
 * Closed set: every code maps to exactly one outcome. `SPONSOR_APPROVED` is
 * retained in the vocabulary but no path in this pipeline emits it; the
 * strongest positive result is `SPONSOR_READY_UNVERIFIED` (INCONCLUSIVE).
 * `SPONSOR_GAS_PRICE_CAP_EXCEEDED` is a node pre-inclusion rejection, not a
 * sponsor policy decline.
 */
export type PreflightReasonCode =
  | 'SPONSOR_APPROVED'
  | 'SPONSOR_READY_UNVERIFIED'
  | 'INPUT_INVALID'
  | 'GUARD_REJECTED'
  | 'POLICY_REJECTED'
  | 'POLICY_INDETERMINATE'
  | 'SENDER_UNVERIFIABLE'
  | 'SPONSOR_ROLE_INVALID'
  | 'SPONSOR_DECLINED'
  | 'SPONSOR_GAS_PRICE_CAP_EXCEEDED'
  | 'RPC_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'METHOD_UNAVAILABLE'
  | 'DECODE_ERROR'
  | 'MISSING_BLOCK_METADATA'
  | 'INCONCLUSIVE';

/** Which outcome each reason code implies. Used by tests and by the CLI. */
export const REASON_CODE_OUTCOME: Readonly<Record<PreflightReasonCode, PreflightOutcome>> =
  Object.freeze({
    SPONSOR_APPROVED: 'APPROVED',
    /*
     * Strongest outcome this pipeline may emit: the sponsor answered Approved
     * and local checks passed, but sender identity and the target call are
     * unverified, so this is not an approval.
     */
    SPONSOR_READY_UNVERIFIED: 'INCONCLUSIVE',
    INPUT_INVALID: 'DECLINED',
    GUARD_REJECTED: 'DECLINED',
    POLICY_REJECTED: 'DECLINED',
    POLICY_INDETERMINATE: 'INCONCLUSIVE',
    SENDER_UNVERIFIABLE: 'INCONCLUSIVE',
    SPONSOR_ROLE_INVALID: 'DECLINED',
    SPONSOR_DECLINED: 'DECLINED',
    SPONSOR_GAS_PRICE_CAP_EXCEEDED: 'DECLINED',
    RPC_UNAVAILABLE: 'INCONCLUSIVE',
    RATE_LIMITED: 'INCONCLUSIVE',
    TIMEOUT: 'INCONCLUSIVE',
    METHOD_UNAVAILABLE: 'INCONCLUSIVE',
    DECODE_ERROR: 'INCONCLUSIVE',
    MISSING_BLOCK_METADATA: 'INCONCLUSIVE',
    INCONCLUSIVE: 'INCONCLUSIVE',
  });

/** The ordered stages a preflight passes through. */
export type PreflightStageName =
  | 'INPUT'
  | 'PROTOCOL'
  | 'POLICY'
  | 'GUARD'
  | 'SPONSOR_ROLE'
  | 'SPONSOR_STATE'
  | 'SPONSOR_PREVIEW';

/** One stage's verdict, kept so a caller can see WHERE a decision came from. */
export interface PreflightStage {
  readonly stage: PreflightStageName;
  readonly status: 'PASS' | 'FAIL' | 'SKIPPED';
  readonly detail: string;
}

/* Input */

/**
 * A developer's transaction request, as preflight sees it.
 *
 * Everything here is PUBLIC data. There is deliberately no field for a private
 * key, a signature, or a signed payload: preflight cannot sign, and the sender
 * is an address the caller already knows.
 */
export interface PreflightRequest {
  /** Chain the transaction targets. Must match the configured network. */
  readonly chainId: number;
  /** Account nonce. Required for the PaymentContext tuple. */
  readonly nonce: number | bigint;
  /** Gas limit for the sponsored call. */
  readonly gasLimit: bigint;
  /** `maxFeePerGas` (wei). ChallengeSponsor reserves `gasLimit * maxFeePerGas`. */
  readonly maxFeePerGas: bigint;
  /**
   * Field 5 of the PaymentContext — officially `effectivePriorityFeePerGas`.
   *
   * For an EOA sender this is the signed `maxPriorityFeePerGas` passed straight
   * through. Named with the official name at the boundary so no caller believes
   * they are choosing an independent tip.
   */
  readonly maxPriorityFeePerGas?: bigint;
  /** Callee. ChallengeSponsor only sponsors its configured `allowedTarget`. */
  readonly to: Address;
  /** Call value (wei). ChallengeSponsor declines non-zero values. */
  readonly value?: bigint;
  /** Calldata. ChallengeSponsor only sponsors its configured `allowedSelector`. */
  readonly data: Hex;
  /** Transaction sender — a public address. Never a key. */
  readonly sender: Address;
  /**
   * Payer. Defaults to the resolved sponsor address, which is correct for a
   * contract payer: ChallengeSponsor pays by executing `willPay`.
   */
  readonly payer?: Address;

  // Sponsor selection: explicit, never defaulted

  /**
   * The sponsor ROLE this preflight is about.
   *
   * Required and explicit. There is no default, because a default is how
   * ChallengeSponsor silently becomes TargetedSponsor. Passing `'targeted'` is
   * accepted only if the caller also passes that sponsor's address; no
   * TargetedSponsor read path exists, so the result is INCONCLUSIVE.
   */
  readonly sponsorRole: SponsorRole;
  /**
   * Optional explicit sponsor address. When supplied it MUST match
   * `sponsorRole`, or the preflight is DECLINED as `SPONSOR_ROLE_INVALID`.
   */
  readonly sponsor?: Address;

  // Local policy

  /** Optional PolicySet evaluated by the existing Policy Engine. */
  readonly policy?: PolicySet;

  // Read controls

  /**
   * Use one pinned block for the state read AND the preview. Default `true`.
   *
   * Set `false` to pin the state read and preview independently; the result
   * reports `consistency: 'MULTIPLE_BLOCKS'` when the blocks differ.
   */
  readonly sharedSnapshot?: boolean;
  /** A block the caller already pinned, reused instead of pinning a new one. */
  readonly block?: BlockContext;
}

/* Snapshot metadata */

/** One read issued during the preflight, with the block it was pinned to. */
export interface PreflightReadRecord {
  readonly stage: PreflightStageName;
  /** A stable label for the read, e.g. `checkPayment` or `vaultStatus`. */
  readonly method: string;
  readonly blockTag: string | null;
  readonly blockNumber: bigint | null;
  readonly status: 'OK' | 'FAILED' | 'SKIPPED';
}

/** Everything the preflight can honestly say about block/chain consistency. */
export interface SnapshotMetadata {
  /**
   * True only when every read that produced a decision shared one verified
   * block. Never inferred: computed from the recorded per-read block numbers.
   */
  readonly atomic: boolean;
  readonly consistency: 'SINGLE_BLOCK' | 'MULTIPLE_BLOCKS' | 'NOT_GUARANTEED';
  /** Chain ID, when it could be established. */
  readonly chainId: bigint | null;
  /** Where the chain ID came from — a node answer or local configuration. */
  readonly chainIdSource: 'node' | 'config' | 'unavailable';
  /** The block every read was pinned to, when pinning succeeded. */
  readonly blockNumber: bigint | null;
  readonly blockHash: string | null;
  readonly blockTimestamp: bigint | null;
  /** Every distinct block number observed across reads, ascending. */
  readonly distinctBlocks: readonly bigint[];
  readonly reads: readonly PreflightReadRecord[];
  /** True when block metadata was requested but came back incomplete. */
  readonly missingBlockMetadata: boolean;
  /** Human-readable qualifications. Never claims more than was observed. */
  readonly notes: readonly string[];
}

/* Result */

/** Public, secret-free echo of the transaction the decision is about. */
export interface PreflightTransactionSummary {
  readonly chainId: number;
  readonly nonce: number;
  readonly sender: Address;
  readonly payer: Address;
  readonly to: Address;
  readonly valueWei: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGasWei: bigint;
  readonly effectivePriorityFeePerGasWei: bigint;
  readonly dataLength: number;
  readonly selector: Hex | null;
}

/** Sponsor identification and the quota facts that were actually read. */
export interface PreflightSponsorSummary {
  readonly role: SponsorRole;
  readonly address: Address;
  /** Which role the address really belongs to, or `null` if it matches none. */
  readonly identifiedRole: SponsorRole | null;
  /** True only when the address was verified against the requested role. */
  readonly roleVerified: boolean;
  /** `granted(sender)`, or `null` when it could not be read. */
  readonly senderGranted: boolean | null;
  /** `remainingBudgetWei(sender)` verbatim, or `null` when unread. */
  readonly senderRemainingBudgetWei: bigint | null;
  /** Display form of the above, or `null`. */
  readonly senderRemainingBudgetPros: string | null;
  /** `vaultStatus.maxGasPriceWei`, or `null` when unread. */
  readonly maxGasPriceWei: bigint | null;
  /** Reserve the contract reported for this call, or `null`. */
  readonly previewReserveWei: bigint | null;
  /** Budget the sender had BEFORE the reserve, per the contract, or `null`. */
  readonly previewAvailableWei: bigint | null;
  /** `availableWei - reserveWei` on approval; `availableWei` on a decline. */
  readonly previewRemainingAfterReserveWei: bigint | null;
  readonly paused: boolean | null;
}

/** A raw, secret-free diagnostic. Safe to log. */
export interface PreflightDiagnostic {
  readonly stage: PreflightStageName;
  readonly code: string;
  readonly message: string;
  /** JSON-RPC code from the node, when it supplied one. */
  readonly rpcCode?: number | null;
  /** Raw revert/error data from the node, when present. */
  readonly rpcData?: string | null;
}

/** What the result must NOT be read as. Always present, always false. */
export interface PreflightGuarantees {
  /** A preview is a simulation; it never guarantees later sponsorship. */
  readonly previewGuaranteesSponsorship: false;
  /** No transaction was signed. */
  readonly signed: false;
  /** No transaction was broadcast. */
  readonly broadcast: false;
  /** `willPay` was not called, so no quota was reserved. */
  readonly willPayInvoked: false;
  /** Sponsor state may change between this preflight and any submission. */
  readonly stateMayChangeAfterPreflight: true;
}

/** The normalized preflight result consumed by the SDK and the CLI. */
export interface PreflightResult {
  readonly outcome: PreflightOutcome;
  readonly reasonCode: PreflightReasonCode;
  /** One-sentence, human-readable explanation of the outcome. */
  readonly reason: string;
  /** Every stage, in evaluation order, including skipped ones. */
  readonly stages: readonly PreflightStage[];
  readonly snapshot: SnapshotMetadata;
  readonly sponsor: PreflightSponsorSummary;
  readonly transaction: PreflightTransactionSummary;
  readonly diagnostics: readonly PreflightDiagnostic[];
  readonly guarantees: PreflightGuarantees;
  /**
   * Whether the decision was reached by a definitive local rejection that
   * short-circuited the RPC reads. Documented behaviour, surfaced so a caller
   * can tell "we never asked the chain" from "the chain said no".
   */
  readonly shortCircuitedBeforeRpc: boolean;
}

/* The service context */

/* The service */

/** Everything {@link runPreflight} needs that is not part of the request. */
export interface PreflightContext {
  /** Read-only RPC surface. Tests inject a fake; production injects the real one. */
  readonly rpc: EthCallRpc;
  /** Expected chain ID from configuration. Defaults to Pharos Atlantic. */
  readonly expectedChainId?: number;
}
