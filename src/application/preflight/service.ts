/**
 * RAKSA Unified Preflight Service (R8)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE implementation that composes the pieces RAKSA already had, in a fixed
 * order, and returns a single normalized decision:
 *
 *   1. input validation            (structure the Guard cannot see)
 *   2. Policy Engine + Guard       (`runPreflightValidation` — existing engine)
 *   3. sponsor role / configuration (`assertSponsorRole` — anti-substitution)
 *   4. ChallengeSponsor state read  (read-only `eth_call`)
 *   5. `checkPayment` preview       (read-only, view, does NOT reserve quota)
 *   6. normalization                (three outcomes, structured reason codes)
 *
 * The SDK and the CLI both call {@link runPreflight}. The CLI has no decision
 * logic of its own — it parses arguments, calls this function, and renders the
 * result. There is exactly one decision engine.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE THREE OUTCOMES, AND WHAT THEY DO NOT MEAN
 * ─────────────────────────────────────────────────────────────────────────────
 *   APPROVED      ── R14.0 (C11/C12): NO LONGER PRODUCED BY THIS PIPELINE ──────
 *                 This function used to emit APPROVED when the sponsor preview
 *                 said yes. That was a false approval: the `sender` is a
 *                 CALLER-SUPPLIED ADDRESS (no signature is ever seen), gas is
 *                 never estimated, and the target call is never simulated. A
 *                 reverting call was reported APPROVED.
 *
 *                 The strongest outcome this pipeline may now emit is
 *                 INCONCLUSIVE / `SPONSOR_READY_UNVERIFIED`, which states the one
 *                 verified fact (the sponsor would pay for a call from that
 *                 address at that block) and names what is missing.
 *
 *                 APPROVED is reachable ONLY through `runUnifiedPreflight`
 *                 (`./unified.ts`), which decodes a signed envelope, verifies the
 *                 signature, estimates gas, simulates the target, and reads the
 *                 sponsor preview — all bound to one pinned block.
 *
 *   DECLINED      a DEFINITIVE negative answer from a source that actually
 *                 answered: an input/Guard/Policy rule rejected the request, the
 *                 sponsor role was invalid, the gas-price cap was provably
 *                 exceeded, or the contract's preview returned a known decline
 *                 index. Never produced from a transport failure.
 *
 *   INCONCLUSIVE  no reliable decision could be established: RPC unavailable,
 *                 timeout, rate limit, unsupported selector/method, undecodable
 *                 return data, a view revert, missing block metadata, or — as of
 *                 R14.0 — a sponsor approval that this pipeline cannot fully
 *                 substantiate.
 *                 INCONCLUSIVE is never silently upgraded to APPROVED and never
 *                 downgraded to DECLINED.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO STATE-CHANGING CALL IS POSSIBLE FROM HERE
 * ─────────────────────────────────────────────────────────────────────────────
 * The preview uses `checkPayment`, which is `view`. `willPay` is NOT a view: on
 * approval it writes `remainingBudgetWei` and emits `QuotaReserved`, so calling
 * it would reserve quota. This module never builds a `willPay` request. The
 * transport underneath (`ReadOnlyRpcTransport`) additionally has a method
 * allowlist with no `eth_sendRawTransaction`, so even a bug here could not
 * broadcast.
 *
 * No private key is read, derived, or required. The sender is a public address
 * supplied by the caller; nothing is signed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SNAPSHOT CONSISTENCY — WHAT IS AND IS NOT CLAIMED
 * ─────────────────────────────────────────────────────────────────────────────
 * By default every read in a preflight is issued with ONE pinned block tag, so
 * the state read and the preview describe the same block. That is recorded as
 * `snapshot.atomic: true` and `consistency: 'SINGLE_BLOCK'`.
 *
 * `sharedSnapshot: false` reproduces the R7.9 arrangement, where the state read
 * and the preview pin independently and may land on different blocks. That is
 * detected and reported (`consistency: 'MULTIPLE_BLOCKS'`, `atomic: false`). It
 * does not by itself change the decision — it qualifies it.
 *
 * When pinning fails, no block number can be attributed to the reads at all:
 * `consistency: 'NOT_GUARANTEED'`, `atomic: false`, and the decision is
 * INCONCLUSIVE because a preview without a block is not attributable.
 */

import type { Address, Hex } from 'viem';

import { runPreflightValidation } from '../../guard.js';
import type { PolicySet, SponsoredTransaction } from '../../types.js';
import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';

import {
  previewWillPay,
  readChallengeSponsorSnapshot,
  readGranted,
  readRemainingBudget,
  inspectGasPriceCap,
  resolveSponsorAddress,
  formatPros,
  type BlockContext,
  type EthCallRpc,
  type PreviewFailureKind,
  type QuotaRead,
  type VaultStatus,
} from '../challenge-sponsor-reader.js';
import {
  assertSponsorRole,
  identifySponsorRole,
  type SponsorRole,
} from '../sponsor-roles.js';
import {
  WILLPAY_SELECTOR,
  isSponsorEvidence,
  type SponsorProbeOutcome,
} from '../sponsor-intelligence.js';
import { ReadOnlyRpcError, isReadOnlyRpcError, parseQuantity } from '../read-only-rpc.js';

/* ────────────────────────────────────────────────────────────────────
 * Outcome vocabulary
 * ──────────────────────────────────────────────────────────────────── */

/** The three top-level preflight outcomes. There are no others. */
export type PreflightOutcome = 'APPROVED' | 'DECLINED' | 'INCONCLUSIVE';

/**
 * Structured reason codes.
 *
 * Closed set: every code maps to exactly one outcome, so a consumer can switch
 * on the code alone. `SPONSOR_GAS_PRICE_CAP_EXCEEDED` is included because a
 * successfully read cap that the proposal exceeds is a definitive negative
 * answer — but it is a NODE pre-inclusion rejection, not a sponsor policy
 * decline, and is labelled as such.
 *
 * ── R14.0 (C11/C12): WHY `SPONSOR_APPROVED` IS UNREACHABLE ────────────────────
 * This pipeline (R8) takes a `sender` ADDRESS from the caller. It never sees a
 * signed envelope, so it cannot verify a signature, cannot assess gas, and cannot
 * simulate the target call. Its former `APPROVED` outcome therefore asserted more
 * than it had checked, and R14.0 Phase 0 demonstrated a false approval: a
 * reverting target call was reported APPROVED.
 *
 * `SPONSOR_APPROVED` is retained in the vocabulary — `REASON_CODE_OUTCOME` still
 * maps it, and the type still expresses it — but NO code path emits it any more.
 * The best this pipeline can now report is `SPONSOR_READY_UNVERIFIED`, which is
 * `INCONCLUSIVE` by construction. Use `runUnifiedPreflight` for a real decision.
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
     * R14.0: the strongest outcome this pipeline may emit. The sponsor answered
     * Approved and every local check passed — but the sender was never verified
     * and the target was never simulated, so it is not an approval of the
     * transaction. INCONCLUSIVE is the honest word for that.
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

/* ────────────────────────────────────────────────────────────────────
 * Input
 * ──────────────────────────────────────────────────────────────────── */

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

  /* ── Sponsor selection: explicit, never defaulted ─────────────────── */

  /**
   * The sponsor ROLE this preflight is about.
   *
   * Required and explicit. There is no default, because a default is how
   * ChallengeSponsor silently becomes TargetedSponsor. Passing `'targeted'` is
   * accepted only if the caller also passes that sponsor's address, and the
   * result is labelled with that role — R8 does not implement a TargetedSponsor
   * read path, so it returns INCONCLUSIVE rather than pretending.
   */
  readonly sponsorRole: SponsorRole;
  /**
   * Optional explicit sponsor address. When supplied it MUST match
   * `sponsorRole`, or the preflight is DECLINED as `SPONSOR_ROLE_INVALID`.
   */
  readonly sponsor?: Address;

  /* ── Local policy ─────────────────────────────────────────────────── */

  /** Optional PolicySet evaluated by the existing Policy Engine. */
  readonly policy?: PolicySet;

  /* ── Read controls ────────────────────────────────────────────────── */

  /**
   * Use one pinned block for the state read AND the preview. Default `true`.
   *
   * Set `false` to reproduce the R7.9 two-snapshot arrangement; the result will
   * then report `consistency: 'MULTIPLE_BLOCKS'` when the blocks differ.
   */
  readonly sharedSnapshot?: boolean;
  /** A block the caller already pinned, reused instead of pinning a new one. */
  readonly block?: BlockContext;
}

/* ────────────────────────────────────────────────────────────────────
 * Snapshot metadata
 * ──────────────────────────────────────────────────────────────────── */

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

/* ────────────────────────────────────────────────────────────────────
 * Result
 * ──────────────────────────────────────────────────────────────────── */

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

/* ────────────────────────────────────────────────────────────────────
 * Input normalization
 * ──────────────────────────────────────────────────────────────────── */

interface NormalizedInput {
  readonly chainId: number;
  readonly nonce: number;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  readonly effectivePriorityFeePerGas: bigint;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
  readonly sender: Address;
  readonly payer: Address;
  readonly selector: Hex | null;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX_RE = /^0x[0-9a-fA-F]*$/;

/**
 * Validate the parts of a request that no existing engine checks.
 *
 * This runs BEFORE the Policy Engine and the Guard. A failure here is a
 * definitive DECLINED (`INPUT_INVALID`): the request is malformed, so there is
 * nothing for the chain to answer. That is a developer error, not an
 * infrastructure condition, so it must not be INCONCLUSIVE.
 */
function normalizeInput(
  request: PreflightRequest,
): { ok: true; value: NormalizedInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (!Number.isInteger(request.chainId) || request.chainId <= 0) {
    errors.push('chainId must be a positive integer');
  }

  const nonce = typeof request.nonce === 'bigint' ? Number(request.nonce) : request.nonce;
  if (!Number.isInteger(nonce) || nonce < 0) {
    errors.push('nonce must be a non-negative integer');
  }

  if (typeof request.gasLimit !== 'bigint' || request.gasLimit <= 0n) {
    errors.push('gasLimit must be a positive bigint');
  }

  if (typeof request.maxFeePerGas !== 'bigint' || request.maxFeePerGas <= 0n) {
    errors.push('maxFeePerGas must be a positive bigint');
  }

  const priorityFee = request.maxPriorityFeePerGas ?? 0n;
  if (typeof priorityFee !== 'bigint' || priorityFee < 0n) {
    errors.push('maxPriorityFeePerGas must be a non-negative bigint');
  }

  if (typeof request.to !== 'string' || !ADDRESS_RE.test(request.to)) {
    errors.push('to must be a 0x-prefixed 20-byte address');
  }

  if (request.value !== undefined && (typeof request.value !== 'bigint' || request.value < 0n)) {
    errors.push('value must be a non-negative bigint when supplied');
  }

  if (typeof request.data !== 'string' || !HEX_RE.test(request.data) || request.data.length % 2 !== 0) {
    errors.push('data must be an even-length 0x-prefixed hex string');
  }

  if (typeof request.sender !== 'string' || !ADDRESS_RE.test(request.sender)) {
    errors.push('sender must be a 0x-prefixed 20-byte address (a public address, never a key)');
  }

  if (request.payer !== undefined && (typeof request.payer !== 'string' || !ADDRESS_RE.test(request.payer))) {
    errors.push('payer must be a 0x-prefixed 20-byte address when supplied');
  }

  if (request.sponsor !== undefined && (typeof request.sponsor !== 'string' || !ADDRESS_RE.test(request.sponsor))) {
    errors.push('sponsor must be a 0x-prefixed 20-byte address when supplied');
  }

  if (request.sponsorRole !== 'faucet' && request.sponsorRole !== 'challenge' && request.sponsorRole !== 'targeted') {
    errors.push("sponsorRole must be one of 'faucet' | 'challenge' | 'targeted'");
  }

  if (errors.length > 0) return { ok: false, errors };

  const data = request.data;
  const selector = data.length >= 10 ? (data.slice(0, 10) as Hex) : null;

  return {
    ok: true,
    value: {
      chainId: request.chainId,
      nonce,
      gasLimit: request.gasLimit,
      maxFeePerGas: request.maxFeePerGas,
      effectivePriorityFeePerGas: priorityFee,
      to: request.to,
      value: request.value ?? 0n,
      data,
      sender: request.sender,
      payer: request.payer ?? request.sender,
      selector,
    },
  };
}

/* ────────────────────────────────────────────────────────────────────
 * Read recording
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Wrap an {@link EthCallRpc} so every read is recorded with its block tag.
 *
 * This is what makes `snapshot.reads` an OBSERVATION rather than a claim. It
 * also refuses, structurally, to record a `willPay` call: the preflight must
 * never issue one, and if a future change did, the assertion would fire.
 */
function recordingRpc(rpc: EthCallRpc, reads: PreflightReadRecord[], stage: PreflightStageName): EthCallRpc {
  return {
    async ethCall(call, blockTag) {
      const label = `${call.to.toLowerCase()}:${call.data.slice(0, 10)}`;
      if (call.data.startsWith(WILLPAY_SELECTOR)) {
        throw new Error(
          'R8 preflight invariant violated: willPay must never be called (it reserves quota).',
        );
      }
      try {
        const result = await rpc.ethCall(call, blockTag);
        reads.push({
          stage,
          method: label,
          blockTag,
          blockNumber: parseQuantitySafe(blockTag),
          status: 'OK',
        });
        return result;
      } catch (error) {
        reads.push({
          stage,
          method: label,
          blockTag,
          blockNumber: parseQuantitySafe(blockTag),
          status: 'FAILED',
        });
        throw error;
      }
    },
    getCode: (address) => rpc.getCode(address),
    getBlockByNumber: (tag) => rpc.getBlockByNumber(tag),
    getBlockNumber: () => rpc.getBlockNumber(),
    ...(rpc.getChainId ? { getChainId: () => rpc.getChainId!() } : {}),
  };
}

/** Parse a block tag to a number, tolerating `latest`/`pending` (→ null). */
function parseQuantitySafe(tag: string): bigint | null {
  try {
    return parseQuantity(tag, 'blockTag');
  } catch {
    return null;
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Failure → reason code
 * ──────────────────────────────────────────────────────────────────── */

/** Map a preview failure kind onto a reason code. Never yields a decline. */
function reasonCodeForPreviewFailure(kind: PreviewFailureKind | null): PreflightReasonCode {
  switch (kind) {
    case 'METHOD_UNAVAILABLE':
      return 'METHOD_UNAVAILABLE';
    case 'MALFORMED':
      return 'DECODE_ERROR';
    case 'REVERT':
      // A view that reverts is an execution failure, not a sponsor policy
      // answer. It is NOT a decode error either: the bytes were never produced.
      return 'INCONCLUSIVE';
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'RPC_ERROR':
      return 'RPC_UNAVAILABLE';
    default:
      return 'INCONCLUSIVE';
  }
}

/** Map a state-read failure onto a reason code. Never yields a decline. */
function reasonCodeForQuotaFailure(kind: string): PreflightReasonCode {
  switch (kind) {
    case 'METHOD_UNAVAILABLE':
      return 'METHOD_UNAVAILABLE';
    case 'MALFORMED':
      return 'DECODE_ERROR';
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
      return 'TIMEOUT';
    default:
      return 'RPC_UNAVAILABLE';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * The service
 * ──────────────────────────────────────────────────────────────────── */

/** Everything {@link runPreflight} needs that is not part of the request. */
export interface PreflightContext {
  /** Read-only RPC surface. Tests inject a fake; production injects the real one. */
  readonly rpc: EthCallRpc;
  /** Expected chain ID from configuration. Defaults to Pharos Atlantic. */
  readonly expectedChainId?: number;
}

/**
 * Run one preflight.
 *
 * Deterministic precedence: input → Policy/Guard → sponsor role → state read →
 * preview → normalize. A definitive local rejection returns immediately with
 * `shortCircuitedBeforeRpc: true` and issues ZERO RPC requests, which is both
 * cheaper and safer than asking a chain a question whose answer cannot change
 * the verdict.
 */
export async function runPreflight(
  request: PreflightRequest,
  context: PreflightContext,
): Promise<PreflightResult> {
  const reads: PreflightReadRecord[] = [];
  const stages: PreflightStage[] = [];
  const diagnostics: PreflightDiagnostic[] = [];
  const notes: string[] = [];

  const expectedChainId =
    context.expectedChainId ?? PHAROS_ATLANTIC_CONFIG.chainId;
  const sharedSnapshot = request.sharedSnapshot ?? true;

  // Placeholder snapshot, replaced once a block is known. Declared up front so
  // every early return can still report honestly that nothing was pinned.
  const emptySnapshot = (
    overrides: Partial<SnapshotMetadata> = {},
  ): SnapshotMetadata => ({
    atomic: false,
    consistency: 'NOT_GUARANTEED',
    chainId: null,
    chainIdSource: 'unavailable',
    blockNumber: null,
    blockHash: null,
    blockTimestamp: null,
    distinctBlocks: [],
    reads,
    missingBlockMetadata: false,
    notes,
    ...overrides,
  });

  const baseSponsor = (
    role: SponsorRole,
    address: Address,
    overrides: Partial<PreflightSponsorSummary> = {},
  ): PreflightSponsorSummary => ({
    role,
    address,
    identifiedRole: identifySponsorRole(address),
    roleVerified: false,
    senderGranted: null,
    senderRemainingBudgetWei: null,
    senderRemainingBudgetPros: null,
    maxGasPriceWei: null,
    previewReserveWei: null,
    previewAvailableWei: null,
    previewRemainingAfterReserveWei: null,
    paused: null,
    ...overrides,
  });

  const guarantees: PreflightGuarantees = Object.freeze({
    previewGuaranteesSponsorship: false as const,
    signed: false as const,
    broadcast: false as const,
    willPayInvoked: false as const,
    stateMayChangeAfterPreflight: true as const,
  });

  /** Build a terminal result. Single exit point keeps the shape uniform. */
  const finish = (params: {
    outcome: PreflightOutcome;
    reasonCode: PreflightReasonCode;
    reason: string;
    sponsor: PreflightSponsorSummary;
    transaction: PreflightTransactionSummary;
    snapshot: SnapshotMetadata;
    shortCircuitedBeforeRpc: boolean;
  }): PreflightResult => ({
    outcome: params.outcome,
    reasonCode: params.reasonCode,
    reason: params.reason,
    stages,
    snapshot: params.snapshot,
    sponsor: params.sponsor,
    transaction: params.transaction,
    diagnostics,
    guarantees,
    shortCircuitedBeforeRpc: params.shortCircuitedBeforeRpc,
  });

  /* ── Stage 1: input validation ──────────────────────────────────── */

  const normalized = normalizeInput(request);

  if (!normalized.ok) {
    stages.push({
      stage: 'INPUT',
      status: 'FAIL',
      detail: normalized.errors.join('; '),
    });
    for (const message of normalized.errors) {
      diagnostics.push({ stage: 'INPUT', code: 'INPUT_INVALID', message });
    }

    // Nothing downstream can run: no addresses to read, no tuple to encode.
    // The transaction summary is best-effort and explicitly not trusted.
    return finish({
      outcome: 'DECLINED',
      reasonCode: 'INPUT_INVALID',
      reason: `Transaction request is malformed: ${normalized.errors.join('; ')}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? '0x') as Address),
      transaction: {
        chainId: request.chainId,
        nonce: Number(request.nonce),
        sender: request.sender,
        payer: request.payer ?? request.sender,
        to: request.to,
        valueWei: request.value ?? 0n,
        gasLimit: request.gasLimit,
        maxFeePerGasWei: request.maxFeePerGas,
        effectivePriorityFeePerGasWei: request.maxPriorityFeePerGas ?? 0n,
        dataLength: typeof request.data === 'string' ? request.data.length : 0,
        selector: null,
      },
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  const input = normalized.value;

  const transaction: PreflightTransactionSummary = {
    chainId: input.chainId,
    nonce: input.nonce,
    sender: input.sender,
    payer: input.payer,
    to: input.to,
    valueWei: input.value,
    gasLimit: input.gasLimit,
    maxFeePerGasWei: input.maxFeePerGas,
    effectivePriorityFeePerGasWei: input.effectivePriorityFeePerGas,
    dataLength: input.data.length,
    selector: input.selector,
  };

  stages.push({ stage: 'INPUT', status: 'PASS', detail: 'Request structure is valid' });

  /* ── Stage 2+3: Policy Engine and Guard (existing implementation) ── */

  const guardTx: Partial<SponsoredTransaction> = {
    type: 0x53,
    chainId: input.chainId,
    nonce: input.nonce,
    gasPrice: input.maxFeePerGas,
    gasLimit: input.gasLimit,
    to: input.to,
    value: input.value,
    data: input.data,
    payer: input.payer,
  };

  const guardReport = runPreflightValidation(guardTx, request.policy, {
    chainId: expectedChainId,
  });

  if (!guardReport.protocolValidation.passed) {
    stages.push({
      stage: 'PROTOCOL',
      status: 'FAIL',
      detail: guardReport.protocolValidation.errors.map((e) => `${e.code}: ${e.message}`).join('; '),
    });
    for (const error of guardReport.protocolValidation.errors) {
      diagnostics.push({
        stage: 'PROTOCOL',
        code: error.code,
        message: error.message,
      });
    }

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'GUARD_REJECTED',
      reason: `Guard protocol validation rejected the transaction: ${guardReport.explanation}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({ stage: 'PROTOCOL', status: 'PASS', detail: 'Protocol validation passed' });

  const policyValidation = guardReport.policyValidation;

  if (policyValidation) {
    /*
     * R10: a mandatory rule that could not be evaluated is NOT a rejection and
     * NOT an approval. It is INCONCLUSIVE, with its own reason code so a
     * consumer can tell "we could not check" apart from "we checked and it
     * failed". `SENDER_UNVERIFIABLE` is used when the indeterminacy is the
     * sender allowlist specifically, because that is the case a developer can
     * act on; otherwise `POLICY_INDETERMINATE`.
     */
    if (policyValidation.mandatoryIndeterminate.length > 0) {
      const ids = policyValidation.mandatoryIndeterminate.map((r) => r.ruleId).join(', ');
      const senderRuleBlocked = policyValidation.mandatoryIndeterminate.some(
        (r) => r.ruleType === 'SENDER_ALLOWLIST',
      );
      const reasonCode: PreflightReasonCode = senderRuleBlocked
        ? 'SENDER_UNVERIFIABLE'
        : 'POLICY_INDETERMINATE';

      stages.push({
        stage: 'POLICY',
        status: 'FAIL',
        detail:
          `Mandatory rule(s) could not be evaluated: ${ids}. ` +
          'An unevaluated mandatory rule is never treated as an approval.',
      });
      for (const rule of policyValidation.mandatoryIndeterminate) {
        diagnostics.push({
          stage: 'POLICY',
          code: reasonCode,
          message: rule.message,
        });
      }

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode,
        reason: senderRuleBlocked
          ? 'The transaction sender could not be verified, so a mandatory sender allowlist ' +
            'rule could not be evaluated. The sender is not a transaction field: it is ' +
            'recovered from the sender signature, which preflight does not perform. A ' +
            'caller-supplied address is not accepted as proof of identity. This is not a ' +
            'policy refusal — it is an inability to evaluate.'
          : `Policy could not be conclusively evaluated: ${policyValidation.explanation}`,
        sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
        transaction,
        snapshot: emptySnapshot(),
        shortCircuitedBeforeRpc: true,
      });
    }

    if (!policyValidation.passed && policyValidation.blockingViolations.length > 0) {
      stages.push({
        stage: 'POLICY',
        status: 'FAIL',
        detail: policyValidation.blockingViolations.map((v) => v.message).join('; '),
      });
      for (const violation of policyValidation.blockingViolations) {
        diagnostics.push({
          stage: 'POLICY',
          code: `POLICY_${violation.ruleType}`,
          message: violation.message,
        });
      }

      return finish({
        outcome: 'DECLINED',
        reasonCode: 'POLICY_REJECTED',
        reason: `Local policy rejected the transaction: ${policyValidation.explanation}`,
        sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
        transaction,
        snapshot: emptySnapshot(),
        shortCircuitedBeforeRpc: true,
      });
    }

    const advisory = policyValidation.advisoryViolations;
    stages.push({
      stage: 'POLICY',
      status: 'PASS',
      detail:
        advisory.length > 0
          ? `No blocking violations; ${advisory.length} advisory warning(s)`
          : 'All policy rules satisfied',
    });
    for (const violation of advisory) {
      diagnostics.push({
        stage: 'POLICY',
        code: `ADVISORY_${violation.ruleType}`,
        message: violation.message,
      });
    }

    /*
     * R10: a non-mandatory rule that could not be evaluated is reported as a
     * diagnostic but does not change the outcome. Documented behaviour: only
     * MANDATORY indeterminacy blocks. This preserves the existing meaning of
     * `isMandatory: false`.
     */
    for (const rule of policyValidation.indeterminate) {
      if (rule.indeterminate && !policyValidation.mandatoryIndeterminate.includes(rule)) {
        diagnostics.push({
          stage: 'POLICY',
          code: 'ADVISORY_INDETERMINATE',
          message:
            `${rule.message} (non-mandatory: reported only, does not block)`,
        });
      }
    }
  } else {
    stages.push({
      stage: 'POLICY',
      status: 'SKIPPED',
      detail: 'No PolicySet supplied; Policy Engine not evaluated',
    });
  }

  if (guardReport.recommendation === 'REJECTED') {
    // Defensive: protocol+blocking-policy paths above already returned. If a
    // future Guard change adds a rejection reason, it must not be swallowed.
    stages.push({ stage: 'GUARD', status: 'FAIL', detail: guardReport.explanation });
    diagnostics.push({ stage: 'GUARD', code: 'GUARD_REJECTED', message: guardReport.explanation });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'GUARD_REJECTED',
      reason: `Guard rejected the transaction: ${guardReport.explanation}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? input.payer) as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({
    stage: 'GUARD',
    status: 'PASS',
    detail: guardReport.recommendation === 'RISKY' ? 'Passed with advisory warnings' : 'Passed',
  });

  /* ── Stage 4: sponsor role / configuration ──────────────────────── */

  let sponsorAddress: Address;
  let roleVerified = false;

  try {
    if (request.sponsor !== undefined) {
      const definition = assertSponsorRole(request.sponsorRole, request.sponsor);
      sponsorAddress = definition.address as Address;
      roleVerified = true;
    } else if (request.sponsorRole === 'challenge') {
      sponsorAddress = resolveSponsorAddress() as Address;
      roleVerified = true;
    } else {
      // No address supplied and not the challenge role: RAKSA will not guess.
      const definition = assertSponsorRole(request.sponsorRole, request.sponsor ?? '');
      sponsorAddress = definition.address as Address;
      roleVerified = true;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Sponsor role could not be resolved';
    stages.push({ stage: 'SPONSOR_ROLE', status: 'FAIL', detail: message });
    diagnostics.push({ stage: 'SPONSOR_ROLE', code: 'SPONSOR_ROLE_INVALID', message });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_ROLE_INVALID',
      reason: `Sponsor role/configuration is invalid: ${message}`,
      sponsor: baseSponsor(request.sponsorRole, (request.sponsor ?? '0x') as Address),
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  stages.push({
    stage: 'SPONSOR_ROLE',
    status: 'PASS',
    detail: `Role "${request.sponsorRole}" verified against ${sponsorAddress}`,
  });

  const sponsorSummary = baseSponsor(request.sponsorRole, sponsorAddress, { roleVerified });

  /*
   * R8 SCOPE LIMIT, stated rather than papered over.
   *
   * Only ChallengeSponsor has a verified read-only surface in this codebase
   * (`CHALLENGE_SPONSOR_READ_ABI`). FaucetSponsor and TargetedSponsor have
   * different ABIs and quota models, and none of them were audited. Returning
   * APPROVED for those roles would mean asserting a decision nobody read, and
   * silently routing them through the ChallengeSponsor ABI would be exactly the
   * substitution R7.8 exists to prevent.
   */
  if (request.sponsorRole !== 'challenge') {
    const message =
      `Role "${request.sponsorRole}" has no verified read-only preview path in RAKSA R8. ` +
      'Only ChallengeSponsor state is readable, and it will not be used as a substitute.';
    stages.push({ stage: 'SPONSOR_STATE', status: 'SKIPPED', detail: message });
    stages.push({ stage: 'SPONSOR_PREVIEW', status: 'SKIPPED', detail: message });
    diagnostics.push({ stage: 'SPONSOR_PREVIEW', code: 'INCONCLUSIVE', message });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: 'INCONCLUSIVE',
      reason: message,
      sponsor: sponsorSummary,
      transaction,
      snapshot: emptySnapshot(),
      shortCircuitedBeforeRpc: true,
    });
  }

  /* ── Stage 5: pin a block, read chain ID, read sponsor state ────── */

  const recording = recordingRpc(context.rpc, reads, 'SPONSOR_STATE');

  let block: BlockContext | null = request.block ?? null;

  if (block === null) {
    try {
      const numberHex = await context.rpc.getBlockNumber();
      const header = await context.rpc.getBlockByNumber(numberHex);
      if (header === null) {
        throw new ReadOnlyRpcError('RPC_ERROR', `Block ${numberHex} was not found`);
      }
      block = {
        tag: numberHex,
        number: parseQuantity(header.number, 'block.number'),
        hash: header.hash,
        timestamp: parseQuantity(header.timestamp, 'block.timestamp'),
      };
    } catch (error) {
      const isMetadataFailure = isReadOnlyRpcError(error) && error.kind === 'MALFORMED';
      const code: PreflightReasonCode = isMetadataFailure
        ? 'MISSING_BLOCK_METADATA'
        : reasonCodeForTransportError(error);

      const message = error instanceof Error ? error.message : 'Block could not be pinned';
      stages.push({ stage: 'SPONSOR_STATE', status: 'FAIL', detail: message });
      diagnostics.push({
        stage: 'SPONSOR_STATE',
        code,
        message,
        rpcCode: isReadOnlyRpcError(error) ? error.code : null,
        rpcData: isReadOnlyRpcError(error) ? error.data : null,
      });

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: code,
        reason:
          `Could not establish a block to read sponsor state at: ${message}. ` +
          'No decision can be attributed to a block that was never pinned.',
        sponsor: sponsorSummary,
        transaction,
        snapshot: emptySnapshot({ missingBlockMetadata: isMetadataFailure }),
        shortCircuitedBeforeRpc: false,
      });
    }
  }

  // Chain ID: prefer what the node reports, and say which was used.
  let chainId: bigint | null = null;
  let chainIdSource: 'node' | 'config' | 'unavailable' = 'unavailable';
  if (typeof context.rpc.getChainId === 'function') {
    try {
      chainId = parseQuantity(await context.rpc.getChainId(), 'chainId');
      chainIdSource = 'node';
    } catch {
      // A chain ID is descriptive metadata, not a decision input. Falling back
      // to configuration is recorded, not hidden.
      chainId = BigInt(expectedChainId);
      chainIdSource = 'config';
      notes.push('eth_chainId could not be read; chain ID is the configured value, not observed.');
    }
  } else {
    chainId = BigInt(expectedChainId);
    chainIdSource = 'config';
    notes.push('RPC surface does not expose eth_chainId; chain ID is the configured value.');
  }

  const stateStage = recording;

  let snapshotState;
  try {
    snapshotState = await readChallengeSponsorSnapshot({
      rpc: stateStage,
      sponsor: sponsorAddress,
      accounts: [],
      chainId: chainId,
      block,
    });
  } catch (error) {
    const code = reasonCodeForTransportError(error);
    const message = error instanceof Error ? error.message : 'Sponsor state read failed';
    stages.push({ stage: 'SPONSOR_STATE', status: 'FAIL', detail: message });
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code,
      message,
      rpcCode: isReadOnlyRpcError(error) ? error.code : null,
      rpcData: isReadOnlyRpcError(error) ? error.data : null,
    });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: code,
      reason: `ChallengeSponsor state could not be read: ${message}`,
      sponsor: sponsorSummary,
      transaction,
      snapshot: emptySnapshot({
        chainId,
        chainIdSource,
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimestamp: block.timestamp,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  // Per-read budget for the sender, at the SAME block.
  const readCtx = { sponsor: sponsorAddress, block, chainId: chainId ?? BigInt(expectedChainId) };
  const grantedRead = await readGranted(recording, readCtx, input.sender);
  const remainingRead = await readRemainingBudget(recording, readCtx, input.sender);

  const paused = snapshotState.paused.status === 'OK' ? snapshotState.paused.value : null;
  const maxGasPriceWei =
    snapshotState.vault.status === 'OK' ? snapshotState.vault.value.maxGasPriceWei : null;

  const withState: PreflightSponsorSummary = {
    ...sponsorSummary,
    paused,
    maxGasPriceWei,
    senderGranted: grantedRead.status === 'OK' ? grantedRead.value : null,
    senderRemainingBudgetWei: remainingRead.status === 'OK' ? remainingRead.value : null,
    senderRemainingBudgetPros:
      remainingRead.status === 'OK' ? formatPros(remainingRead.value) : null,
  };

  /*
   * A FAILED state read is not a decision. The sponsor-wide config must be
   * readable for the preview to be interpretable at all: without `paused`,
   * `allowedTarget` and `allowedSelector` we cannot say whether a decline came
   * from policy or from a contract that is not the one we think it is.
   *
   * `granted`/`remainingBudgetWei` are reported but are NOT required: the
   * authoritative answer for this specific call is `checkPayment`, which reads
   * them itself. A missing budget read downgrades the DIAGNOSTIC, not the
   * decision — and the result says so.
   */
  const configReads: readonly { name: string; read: QuotaRead<unknown> }[] = [
    { name: 'paused', read: snapshotState.paused },
    { name: 'allowedTarget', read: snapshotState.allowedTarget },
    { name: 'allowedSelector', read: snapshotState.allowedSelector },
    { name: 'maxGasLimitPerTx', read: snapshotState.maxGasLimitPerTx },
    { name: 'vaultStatus', read: snapshotState.vault },
  ];

  const failedConfig = configReads.find((entry) => entry.read.status !== 'OK');

  if (failedConfig && failedConfig.read.status !== 'OK') {
    const failure = failedConfig.read;
    const code = reasonCodeForQuotaFailure(failure.kind);

    stages.push({
      stage: 'SPONSOR_STATE',
      status: 'FAIL',
      detail: `${failedConfig.name} could not be read (${failure.kind}): ${failure.message}`,
    });
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code,
      message: `${failedConfig.name}: ${failure.message}`,
      rpcCode: failure.code,
      rpcData: failure.data,
    });

    return finish({
      outcome: 'INCONCLUSIVE',
      reasonCode: code,
      reason:
        `ChallengeSponsor configuration could not be read (${failedConfig.name}: ${failure.kind}). ` +
        'Without it, a preview answer could not be attributed to a known sponsor configuration.',
      sponsor: withState,
      transaction,
      snapshot: buildSnapshot({
        reads,
        block,
        chainId,
        chainIdSource,
        atomic: false,
        consistency: 'NOT_GUARANTEED',
        missingBlockMetadata: false,
        notes,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  stages.push({
    stage: 'SPONSOR_STATE',
    status: 'PASS',
    detail:
      `paused=${String(paused)} allowedTarget=${String(snapshotState.allowedTarget.status === 'OK' ? snapshotState.allowedTarget.value : null)} ` +
      `allowedSelector=${String(snapshotState.allowedSelector.status === 'OK' ? snapshotState.allowedSelector.value : null)} ` +
      `maxGasLimitPerTx=${String(snapshotState.maxGasLimitPerTx.status === 'OK' ? snapshotState.maxGasLimitPerTx.value : null)}`,
  });

  if (grantedRead.status !== 'OK') {
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code: reasonCodeForQuotaFailure(grantedRead.kind),
      message: `granted(sender) could not be read: ${grantedRead.message}`,
      rpcCode: grantedRead.code,
      rpcData: grantedRead.data,
    });
  }
  if (remainingRead.status !== 'OK') {
    diagnostics.push({
      stage: 'SPONSOR_STATE',
      code: reasonCodeForQuotaFailure(remainingRead.kind),
      message: `remainingBudgetWei(sender) could not be read: ${remainingRead.message}`,
      rpcCode: remainingRead.code,
      rpcData: remainingRead.data,
    });
  }

  /* ── Gas-price cap: a definitive pre-inclusion rejection ────────── */

  const capVerdict = inspectGasPriceCap({
    vault: snapshotState.vault as QuotaRead<VaultStatus>,
    proposedMaxFeePerGasWei: input.maxFeePerGas,
    block,
  });

  if (capVerdict.status === 'EXCEEDS_CAP') {
    stages.push({ stage: 'SPONSOR_PREVIEW', status: 'SKIPPED', detail: capVerdict.explanation });
    diagnostics.push({
      stage: 'SPONSOR_PREVIEW',
      code: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      message: capVerdict.explanation,
    });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_GAS_PRICE_CAP_EXCEEDED',
      reason:
        `Proposed maxFeePerGas exceeds the sponsor vault's on-chain cap by ` +
        `${capVerdict.overByWei.toString()} wei. The node would reject the transaction before ` +
        'inclusion. This is a pre-inclusion rejection, NOT a sponsor policy decline.',
      sponsor: withState,
      transaction,
      snapshot: buildSnapshot({
        reads,
        block,
        chainId,
        chainIdSource,
        atomic: sharedSnapshot,
        consistency: sharedSnapshot ? 'SINGLE_BLOCK' : 'NOT_GUARANTEED',
        missingBlockMetadata: false,
        notes,
      }),
      shortCircuitedBeforeRpc: false,
    });
  }

  /* ── Stage 6: the read-only checkPayment preview ────────────────── */

  const previewRpc = sharedSnapshot ? recording : recordingRpc(context.rpc, reads, 'SPONSOR_PREVIEW');

  const preview = await previewWillPay({
    rpc: previewRpc,
    sponsor: sponsorAddress,
    sender: input.sender,
    nonce: BigInt(input.nonce),
    gasLimit: input.gasLimit,
    maxFeePerGas: input.maxFeePerGas,
    effectivePriorityFeePerGas: input.effectivePriorityFeePerGas,
    to: input.to,
    value: input.value,
    data: input.data,
    chainId: chainId ?? BigInt(expectedChainId),
    // With a shared snapshot the preview is pinned to the SAME block as the
    // state read. Otherwise it pins its own, reproducing R7.9.
    ...(sharedSnapshot ? { block } : {}),
  });

  const outcome: SponsorProbeOutcome = preview.outcome;

  // ── Normalize the sponsor answer ──────────────────────────────────

  const finalSnapshot = buildSnapshot({
    reads,
    block,
    chainId,
    chainIdSource,
    // Atomicity is COMPUTED, never assumed.
    atomic: sharedSnapshot && preview.block !== null && preview.block.number === block.number,
    consistency: 'SINGLE_BLOCK',
    missingBlockMetadata: false,
    notes,
    previewBlock: preview.block,
  });

  const sponsorWithPreview: PreflightSponsorSummary = {
    ...withState,
    previewReserveWei: isSponsorEvidence(outcome) ? outcome.reserveWei : null,
    previewAvailableWei: isSponsorEvidence(outcome) ? outcome.availableWei : null,
    previewRemainingAfterReserveWei: isSponsorEvidence(outcome)
      ? outcome.remainingWeiAfterReserveWei
      : null,
  };

  if (isSponsorEvidence(outcome)) {
    if (outcome.decision === 'UNKNOWN_DECISION') {
      // The contract answered, but with an index this SDK does not know. That is
      // evidence of an answer and NOT evidence of a decline.
      stages.push({
        stage: 'SPONSOR_PREVIEW',
        status: 'FAIL',
        detail: `checkPayment returned unrecognised decision index ${String(outcome.decisionIndex)}`,
      });
      diagnostics.push({
        stage: 'SPONSOR_PREVIEW',
        code: 'DECODE_ERROR',
        message:
          `checkPayment returned decision index ${String(outcome.decisionIndex)}, which is not in ` +
          `the known ChallengeSponsor enum (0..${9}). It is not interpreted as a decline.`,
      });

      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: 'DECODE_ERROR',
        reason:
          `The sponsor answered with an unrecognised decision index ` +
          `${String(outcome.decisionIndex)}. The answer cannot be mapped to a known policy outcome.`,
        sponsor: sponsorWithPreview,
        transaction,
        snapshot: finalSnapshot,
        shortCircuitedBeforeRpc: false,
      });
    }

    if (outcome.outcome === 'APPROVED') {
      stages.push({
        stage: 'SPONSOR_PREVIEW',
        status: 'PASS',
        detail:
          `checkPayment returned Approved; reserve ${outcome.reserveWei?.toString() ?? 'null'} wei, ` +
          `available ${outcome.availableWei?.toString() ?? 'null'} wei`,
      });

      /*
       * ── R14.0 (C11/C12): THIS IS NOT AN APPROVAL ─────────────────────────
       *
       * The sponsor said yes. That is one real, verified fact. It is not the
       * whole preflight:
       *
       *   - `sender` was supplied by the caller as an address. No signature was
       *     seen, so the sender was never verified. A caller could name any
       *     address and receive "the sponsor would pay for a call from it".
       *   - Gas was never estimated against the target.
       *   - The target call was never simulated, so a call that REVERTS at this
       *     very block would still reach this branch.
       *
       * Emitting APPROVED here was the false-approval defect R14.0 exists to
       * close. The honest outcome is INCONCLUSIVE with a reason code that says
       * exactly what was established and what was not.
       *
       * `runUnifiedPreflight` is the pipeline that CAN reach APPROVED, because it
       * verifies the signature, estimates gas, simulates the target, and reads
       * the same sponsor preview — all bound to one pinned block and one set of
       * bytes.
       */
      return finish({
        outcome: 'INCONCLUSIVE',
        reasonCode: 'SPONSOR_READY_UNVERIFIED',
        reason:
          `ChallengeSponsor's own preview returned Approved at block ${block.number.toString()}, ` +
          'so the sponsor is willing to pay for this call from the supplied address. This is NOT ' +
          'an approval of the transaction: the sender was supplied by the caller and no signature ' +
          'was verified, gas was not estimated, and the target call was not simulated. Use ' +
          'runUnifiedPreflight for a decision that covers those checks.',
        sponsor: sponsorWithPreview,
        transaction,
        snapshot: finalSnapshot,
        shortCircuitedBeforeRpc: false,
      });
    }

    // A known decline index is a real policy decision.
    stages.push({
      stage: 'SPONSOR_PREVIEW',
      status: 'FAIL',
      detail: `checkPayment returned ${outcome.reason ?? 'a decline'} (index ${String(outcome.decisionIndex)})`,
    });
    diagnostics.push({
      stage: 'SPONSOR_PREVIEW',
      code: 'SPONSOR_DECLINED',
      message: `ChallengeSponsor declined with reason ${outcome.reason ?? 'unknown'} (index ${String(outcome.decisionIndex)})`,
    });

    return finish({
      outcome: 'DECLINED',
      reasonCode: 'SPONSOR_DECLINED',
      reason:
        `ChallengeSponsor's own preview declined this call: ${outcome.reason ?? 'unknown reason'} ` +
        `(decision index ${String(outcome.decisionIndex)}) at block ${block.number.toString()}.`,
      sponsor: sponsorWithPreview,
      transaction,
      snapshot: finalSnapshot,
      shortCircuitedBeforeRpc: false,
    });
  }

  // ── No decision: transport or contract-level failure ─────────────

  const code = reasonCodeForPreviewFailure(preview.failureKind);
  const message = 'message' in outcome ? outcome.message : 'Preview produced no decision';

  stages.push({
    stage: 'SPONSOR_PREVIEW',
    status: 'FAIL',
    detail: `${preview.failureKind ?? outcome.outcome}: ${message}`,
  });
  diagnostics.push({
    stage: 'SPONSOR_PREVIEW',
    code,
    message,
    rpcCode: 'code' in outcome ? outcome.code : null,
    rpcData: null,
  });

  return finish({
    outcome: 'INCONCLUSIVE',
    reasonCode: code,
    reason:
      `No reliable sponsor decision could be established (${preview.failureKind ?? outcome.outcome}). ` +
      'This is an infrastructure or decoding condition, not a sponsor refusal.',
    sponsor: sponsorWithPreview,
    transaction,
    snapshot: finalSnapshot,
    shortCircuitedBeforeRpc: false,
  });
}

/* ────────────────────────────────────────────────────────────────────
 * Snapshot assembly
 * ──────────────────────────────────────────────────────────────────── */

/** Compute snapshot metadata from what was ACTUALLY recorded. */
function buildSnapshot(params: {
  reads: readonly PreflightReadRecord[];
  block: BlockContext;
  chainId: bigint | null;
  chainIdSource: 'node' | 'config' | 'unavailable';
  atomic: boolean;
  consistency: 'SINGLE_BLOCK' | 'MULTIPLE_BLOCKS' | 'NOT_GUARANTEED';
  missingBlockMetadata: boolean;
  notes: string[];
  previewBlock?: BlockContext | null;
}): SnapshotMetadata {
  const notes = [...params.notes];

  const observed = new Set<bigint>();
  if (params.block.number !== null) observed.add(params.block.number);
  if (params.previewBlock && params.previewBlock.number !== null) {
    observed.add(params.previewBlock.number);
  }

  const distinctBlocks = [...observed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // The headline consistency claim is derived, never passed in blind.
  let consistency: SnapshotMetadata['consistency'] = params.consistency;
  let atomic = params.atomic;

  if (distinctBlocks.length > 1) {
    consistency = 'MULTIPLE_BLOCKS';
    atomic = false;
    notes.push(
      `Related reads observed different blocks (${distinctBlocks.map((n) => n.toString()).join(', ')}). ` +
        'The snapshot is NON-ATOMIC: the preview and the state read did not describe the same moment.',
    );
  } else if (consistency === 'SINGLE_BLOCK' && distinctBlocks.length === 1) {
    notes.push(
      `All reads were pinned to block ${distinctBlocks[0]!.toString()}. A pinned block makes the ` +
        'reads internally consistent, but does NOT make the preview a guarantee of later sponsorship.',
    );
  }

  notes.push(
    'Sponsor quota and pause state can change between this preflight and any later submission. ' +
      'A preview is a simulation of one block, not a reservation.',
  );

  return {
    atomic,
    consistency,
    chainId: params.chainId,
    chainIdSource: params.chainIdSource,
    blockNumber: params.block.number,
    blockHash: params.block.hash,
    blockTimestamp: params.block.timestamp,
    distinctBlocks,
    reads: params.reads,
    missingBlockMetadata: params.missingBlockMetadata,
    notes,
  };
}

/** Map an arbitrary thrown error onto a transport-level reason code. */
function reasonCodeForTransportError(error: unknown): PreflightReasonCode {
  if (isReadOnlyRpcError(error)) {
    switch (error.kind) {
      case 'RATE_LIMITED':
        return 'RATE_LIMITED';
      case 'TIMEOUT':
        return 'TIMEOUT';
      case 'MALFORMED':
        return 'DECODE_ERROR';
      case 'FORBIDDEN_METHOD':
        return 'RPC_UNAVAILABLE';
      default:
        return 'RPC_UNAVAILABLE';
    }
  }
  return 'RPC_UNAVAILABLE';
}

/* ────────────────────────────────────────────────────────────────────
 * Rendering (shared by the CLI, so output has exactly one source)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Render a result as human-readable text.
 *
 * Lives beside the service, not in the CLI, so the CLI cannot drift into being a
 * second interpretation of the decision.
 */
export function renderPreflightText(result: PreflightResult): string {
  const lines: string[] = [];

  lines.push(`Outcome:      ${result.outcome}`);
  lines.push(`Reason code:  ${result.reasonCode}`);
  lines.push(`Reason:       ${result.reason}`);
  lines.push('');
  lines.push('Sponsor:');
  lines.push(`  role:        ${result.sponsor.role}`);
  lines.push(`  address:     ${result.sponsor.address}`);
  lines.push(`  identified:  ${result.sponsor.identifiedRole ?? 'unrecognised'}`);
  lines.push(`  verified:    ${result.sponsor.roleVerified ? 'YES' : 'NO'}`);
  lines.push(`  paused:      ${result.sponsor.paused === null ? 'UNREAD' : String(result.sponsor.paused)}`);
  lines.push(
    `  granted:     ${result.sponsor.senderGranted === null ? 'UNREAD' : String(result.sponsor.senderGranted)}`,
  );
  lines.push(
    `  budget:      ${
      result.sponsor.senderRemainingBudgetPros === null
        ? 'UNREAD'
        : `${result.sponsor.senderRemainingBudgetPros} PROS`
    }`,
  );
  lines.push(
    `  gas cap:     ${
      result.sponsor.maxGasPriceWei === null ? 'UNREAD' : `${result.sponsor.maxGasPriceWei.toString()} wei`
    }`,
  );
  lines.push(
    `  reserve:     ${
      result.sponsor.previewReserveWei === null ? 'N/A' : `${result.sponsor.previewReserveWei.toString()} wei`
    }`,
  );
  lines.push('');
  lines.push('Snapshot:');
  lines.push(`  consistency: ${result.snapshot.consistency}`);
  lines.push(`  atomic:      ${result.snapshot.atomic ? 'YES' : 'NO'}`);
  lines.push(`  chainId:     ${result.snapshot.chainId === null ? 'UNKNOWN' : result.snapshot.chainId.toString()} (${result.snapshot.chainIdSource})`);
  lines.push(`  block:       ${result.snapshot.blockNumber === null ? 'UNKNOWN' : result.snapshot.blockNumber.toString()}`);
  lines.push(
    `  blocks seen: ${result.snapshot.distinctBlocks.length === 0 ? 'none' : result.snapshot.distinctBlocks.map((n) => n.toString()).join(', ')}`,
  );
  lines.push(`  reads:       ${result.snapshot.reads.length}`);
  lines.push('');
  lines.push('Stages:');
  for (const stage of result.stages) {
    lines.push(`  [${stage.status.padEnd(7)}] ${stage.stage.padEnd(16)} ${stage.detail}`);
  }

  if (result.diagnostics.length > 0) {
    lines.push('');
    lines.push('Diagnostics:');
    for (const diagnostic of result.diagnostics) {
      lines.push(`  ${diagnostic.stage}/${diagnostic.code}: ${diagnostic.message}`);
    }
  }

  if (result.snapshot.notes.length > 0) {
    lines.push('');
    lines.push('Notes:');
    for (const note of result.snapshot.notes) lines.push(`  - ${note}`);
  }

  lines.push('');
  lines.push('Blockchain activity: signed=0 broadcast=0 deployed=0 willPay=0 quota consumed=0');
  lines.push('Private keys read: NO');

  return lines.join('\n');
}

/**
 * Serialize a result as JSON.
 *
 * `bigint` is rendered as a decimal string so the output is lossless and valid
 * JSON — `JSON.stringify` would throw on a raw bigint.
 */
export function serializePreflightResult(result: PreflightResult): string {
  return JSON.stringify(
    result,
    (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
}
