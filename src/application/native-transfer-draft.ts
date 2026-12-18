/**
 * RAKSA — native PHRS transfer drafts (Simple Mode).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DISTINCTION THIS MODULE PROTECTS
 * ─────────────────────────────────────────────────────────────────────────────
 * A draft built in the browser is an UNSIGNED statement of intent:
 * "from A, send X PHRS to B". It is not a signed 0x53 transaction envelope.
 * The authoritative preflight pipeline verifies a signature, recovers the
 * sender, binds the chain, and applies server-owned policy to exact signed
 * bytes. A draft has none of those properties, so this module is built so
 * that it CANNOT claim otherwise:
 *
 *  - the result type carries `approved: false` and
 *    `signedEnvelopeVerified: false` as literal types;
 *  - its classification vocabulary (`DRAFT_READY_FOR_WALLET_FLOW` /
 *    `DRAFT_NOT_READY` / `DRAFT_UNVERIFIABLE`) contains no APPROVED;
 *  - checks that need a signed envelope are `DELEGATED`, checks that need a
 *    chain read that did not happen are `UNAVAILABLE`, and neither is ever
 *    reported as `PASS`;
 *  - a successful estimate or simulation is never promoted to an approval.
 *
 * Only the existing unified preflight pipeline (`runUnifiedPreflight`, used
 * by Developer Mode's signed-envelope path) may produce APPROVED.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AMOUNT PARSING
 * ─────────────────────────────────────────────────────────────────────────────
 * Amounts arrive as decimal PHRS strings and are converted to wei with pure
 * bigint string arithmetic. No `Number`, no floating point, no exponent
 * notation, no thousands separators: `0.29` PHRS is exactly
 * 290000000000000000 wei, and `1e-3` is refused rather than reinterpreted.
 */

import { isAddress } from 'viem';
import {
  STANDARD_VALUE_CEILING_WEI,
  applyEstimateSafetyMargin,
  classifyTransaction,
  suggestedNativeTransferGasLimit,
  type TransactionClass,
} from '../gas-policy.js';
import { PHAROS_ATLANTIC_CONFIG } from '../network.js';
import { chainIdsEqual, normalizeChainId } from '../chain-id.js';

/**
 * The Atlantic chain id a native-transfer draft is bound to, in canonical
 * decimal form.
 *
 * R15.1: derived from `PHAROS_ATLANTIC_CONFIG.chainId`, which is the single
 * chain-id declaration in this repository. The exported NAME is kept because
 * existing consumers import it; the VALUE is no longer an independent literal.
 */
export const ATLANTIC_CHAIN_ID_DECIMAL = String(PHAROS_ATLANTIC_CONFIG.chainId);

/** Wei per PHRS (18 decimals, consistent with the repository's value ceiling). */
export const WEI_PER_PHRS = 10n ** 18n;

/* ════════════════════════════════════════════════════════════════════════
 * Amount parsing / formatting (integer-safe)
 * ════════════════════════════════════════════════════════════════════════ */

export type ParseAmountResult =
  | { readonly ok: true; readonly wei: bigint }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * Parse a decimal PHRS amount string into wei.
 *
 * Accepted: `1`, `1.5`, `0.000000000000000001` (1 wei), leading zeros.
 * Refused: empty, signs, exponents, separators, hex, more than 18 fractional
 * digits (sub-wei precision), and zero (checked by the caller as its own
 * rule so the message can distinguish "zero" from "gaarbage").
 */
export function parsePharsToWei(amount: string): ParseAmountResult {
  const text = amount.trim();
  if (text.length === 0) {
    return { ok: false, code: 'AMOUNT_EMPTY', message: 'Enter an amount in PHRS.' };
  }
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return {
      ok: false,
      code: 'AMOUNT_INVALID',
      message:
        'Enter a plain decimal amount such as 1.5 — no sign, exponent, or thousands separators.',
    };
  }
  const [wholePart, fractionPart = ''] = text.split('.');
  if (fractionPart.length > 18) {
    return {
      ok: false,
      code: 'AMOUNT_INVALID_PRECISION',
      message: 'PHRS amounts support at most 18 decimal places (1 wei is the smallest unit).',
    };
  }
  const whole = BigInt(wholePart);
  const fraction = fractionPart.length === 0 ? 0n : BigInt(fractionPart.padEnd(18, '0'));
  return { ok: true, wei: whole * WEI_PER_PHRS + fraction };
}

/** Format wei as an exact decimal PHRS string (trailing zeros trimmed). */
export function formatWeiAsPhars(wei: bigint): string {
  const negative = wei < 0n;
  const absolute = negative ? -wei : wei;
  const whole = absolute / WEI_PER_PHRS;
  const fraction = absolute % WEI_PER_PHRS;
  const sign = negative ? '-' : '';
  if (fraction === 0n) return `${sign}${whole.toString()}`;
  const fractionText = fraction.toString().padStart(18, '0').replace(/0+$/, '');
  return `${sign}${whole.toString()}.${fractionText}`;
}

/* ════════════════════════════════════════════════════════════════════════
 * Draft assessment
 * ════════════════════════════════════════════════════════════════════════ */

export type DraftCheckStatus = 'PASS' | 'FAIL' | 'UNAVAILABLE' | 'DELEGATED';

export interface DraftCheck {
  readonly name: string;
  readonly status: DraftCheckStatus;
  readonly detail: string;
}

/** The closed classification set for a draft. APPROVED is deliberately absent. */
export type DraftClassification =
  | 'DRAFT_READY_FOR_WALLET_FLOW'
  | 'DRAFT_NOT_READY'
  | 'DRAFT_UNVERIFIABLE';

/** Chain facts gathered by the server over the read-only transport. */
export interface DraftChainFacts {
  /** Whether a live read was attempted at all (operator opted in). */
  readonly liveAvailable: boolean;
  /** `eth_chainId` observed on the node, decimal. `null` = not read. */
  readonly observedChainId: string | null;
  /** `eth_getBalance(from)` in wei. `null` = not read. */
  readonly balanceWei: bigint | null;
  /** Why the balance read produced no value, when it did not. */
  readonly balanceFailure: string | null;
  /** `eth_estimateGas` for the draft transfer. `null` = not obtained. */
  readonly estimateGas: bigint | null;
  /** Why no estimate exists, when it does not. */
  readonly estimateFailure: string | null;
  /** The pinned block tag the reads share, when live reads happened. */
  readonly blockTag: string | null;
}

/** A validated-at-the-boundary draft request (semantics are assessed here). */
export interface NativeTransferDraftInput {
  readonly from: string;
  readonly to: string;
  readonly amountPhars: string;
  readonly chainId: string;
}

export interface DraftAssessment {
  /** Always false: a draft can never be approved. */
  readonly approved: false;
  /** Always false: no signed envelope was verified. */
  readonly signedEnvelopeVerified: false;
  readonly classification: DraftClassification;
  readonly checks: readonly DraftCheck[];
  readonly draft: {
    readonly from: string;
    readonly to: string;
    readonly valueWei: string;
    readonly amountPhars: string;
    readonly chainId: string;
    readonly transactionClass: TransactionClass;
    /** Sizing suggestion only (intrinsic + documented 20% margin). */
    readonly suggestedGasLimit: string;
    readonly estimatedGas: string | null;
  };
  readonly interpretation: string;
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function check(name: string, status: DraftCheckStatus, detail: string): DraftCheck {
  return { name, status, detail };
}

/**
 * Assess a native-transfer draft against local rules and the chain facts the
 * server actually obtained. Pure: performs no I/O, throws on nothing.
 *
 * A `FAIL` anywhere makes the draft `DRAFT_NOT_READY`; otherwise any
 * `UNAVAILABLE` makes it `DRAFT_UNVERIFIABLE`; otherwise the draft is ready
 * for the wallet/application flow — which is still NOT sponsorship approval
 * (the signature and sponsor checks remain `DELEGATED`).
 */
export function assessNativeTransferDraft(
  input: NativeTransferDraftInput,
  facts: DraftChainFacts,
): DraftAssessment {
  const checks: DraftCheck[] = [];

  /* ── Addresses ─────────────────────────────────────────────────────── */
  const fromValid = isAddress(input.from);
  checks.push(
    fromValid
      ? check('sender-address', 'PASS', `Sender ${input.from} is a valid address.`)
      : check(
          'sender-address',
          'FAIL',
          'The connected sender is not a valid address. Reconnect the wallet.',
        ),
  );

  const toValid = isAddress(input.to);
  const toIsZero = toValid && input.to.toLowerCase() === ZERO_ADDRESS;
  checks.push(
    !toValid
      ? check('recipient-address', 'FAIL', `'${input.to}' is not a valid recipient address.`)
      : toIsZero
        ? check(
            'recipient-address',
            'FAIL',
            'The recipient is the zero address. PHRS sent there cannot be recovered.',
          )
        : check('recipient-address', 'PASS', `Recipient ${input.to} is a valid address.`),
  );

  if (fromValid && toValid && input.from.toLowerCase() === input.to.toLowerCase()) {
    checks.push(
      check(
        'self-transfer',
        'PASS',
        'Sender and recipient are the same address. This sends funds to yourself and ' +
          'only spends gas; it cannot demonstrate sponsorship eligibility.',
      ),
    );
  }

  /* ── Amount ────────────────────────────────────────────────────────── */
  const parsed = parsePharsToWei(input.amountPhars);
  let valueWei: bigint | null = null;
  if (!parsed.ok) {
    checks.push(check('amount', 'FAIL', parsed.message));
  } else if (parsed.wei === 0n) {
    checks.push(check('amount', 'FAIL', 'The amount must be greater than zero.'));
  } else {
    valueWei = parsed.wei;
    checks.push(
      check(
        'amount',
        'PASS',
        `Amount ${formatWeiAsPhars(parsed.wei)} PHRS (${parsed.wei.toString()} wei) is a ` +
          'positive, exactly representable value.',
      ),
    );
  }

  /* ── Value ceiling (independent of gas; preserved RAKSA policy) ────── */
  if (valueWei !== null) {
    checks.push(
      valueWei <= STANDARD_VALUE_CEILING_WEI
        ? check(
            'value-ceiling',
            'PASS',
            `Value ${formatWeiAsPhars(valueWei)} PHRS is within the standard 100 PHRS ` +
              'value ceiling. This ceiling is separate from every gas figure.',
          )
        : check(
            'value-ceiling',
            'FAIL',
            `Value ${formatWeiAsPhars(valueWei)} PHRS exceeds the standard 100 PHRS value ` +
              'ceiling. Reduce the amount below 100 PHRS.',
          ),
    );
  }

  /* ── Network ───────────────────────────────────────────────────────── */
  /*
   * R15.1: chain ids are compared BY VALUE, never by spelling. The draft may
   * declare `688689` or `0xa8231`; both denote Pharos Atlantic. A draft value
   * that is not a chain id at all is a definite failure, never a pass and never
   * silently replaced with the configured chain.
   */
  const expectedChainId = ATLANTIC_CHAIN_ID_DECIMAL;
  const draftChainIdValid = normalizeChainId(input.chainId) !== null;

  if (!draftChainIdValid) {
    checks.push(
      check(
        'network',
        'FAIL',
        `The draft declares '${input.chainId}', which is not a valid chain id. ` +
          'Rebuild the draft from the connected wallet.',
      ),
    );
  } else if (!chainIdsEqual(input.chainId, expectedChainId)) {
    checks.push(
      check(
        'network',
        'FAIL',
        `Draft chain ${input.chainId} is not Pharos Atlantic Testnet (${expectedChainId}). ` +
          'Switch the wallet network or rebuild the draft on Atlantic.',
      ),
    );
  } else if (!facts.liveAvailable) {
    checks.push(
      check(
        'network',
        'PASS',
        `Draft is bound to Pharos Atlantic Testnet (${expectedChainId}). The chain id was not ` +
          'observed live because live reads are disabled on this server.',
      ),
    );
  } else if (facts.observedChainId === null) {
    checks.push(
      check(
        'network',
        'UNAVAILABLE',
        'The node chain id could not be read, so the network could not be observed. ' +
          `The draft itself declares ${expectedChainId}.`,
      ),
    );
  } else if (!chainIdsEqual(facts.observedChainId, expectedChainId)) {
    checks.push(
      check(
        'network',
        'FAIL',
        `The node reports chain ${facts.observedChainId}, not ${expectedChainId}. The chain the ` +
          'server read is not Pharos Atlantic Testnet.',
      ),
    );
  } else {
    checks.push(
      check(
        'network',
        'PASS',
        `Draft and node both report Pharos Atlantic Testnet (${expectedChainId})${facts.blockTag ? ` at block ${facts.blockTag}` : ''}.`,
      ),
    );
  }

  /* ── Balance (live read; excludes gas on purpose) ──────────────────── */
  if (!facts.liveAvailable) {
    checks.push(
      check(
        'balance',
        'UNAVAILABLE',
        'Live reads are disabled on this server (RAKSA_LIVE_PREFLIGHT=1 not set), so ' +
          'the sender balance was not read. Connect a wallet to see the balance there.',
      ),
    );
  } else if (facts.balanceWei === null) {
    checks.push(
      check(
        'balance',
        'UNAVAILABLE',
        `The sender balance could not be read${facts.balanceFailure ? `: ${facts.balanceFailure}` : ''}.`,
      ),
    );
  } else if (valueWei !== null && facts.balanceWei < valueWei) {
    checks.push(
      check(
        'balance',
        'FAIL',
        `Sender balance ${formatWeiAsPhars(facts.balanceWei)} PHRS is below the ` +
          `transfer amount ${formatWeiAsPhars(valueWei)} PHRS.`,
      ),
    );
  } else {
    checks.push(
      check(
        'balance',
        'PASS',
        `Sender balance ${facts.balanceWei === null ? 'unknown' : formatWeiAsPhars(facts.balanceWei)} PHRS ` +
          'covers the transfer amount. Gas is not included in this comparison: the sender ' +
          'also needs gas unless a sponsor actually pays.',
      ),
    );
  }

  /* ── Gas estimate ──────────────────────────────────────────────────── */
  let estimatedGas: bigint | null = null;
  if (!facts.liveAvailable) {
    checks.push(
      check(
        'gas-estimate',
        'UNAVAILABLE',
        'Live reads are disabled, so eth_estimateGas was not called. The sizing ' +
          `suggestion remains the intrinsic cost plus the documented 20% margin: ` +
          `${suggestedNativeTransferGasLimit().toString()} gas.`,
      ),
    );
  } else if (facts.estimateGas === null) {
    checks.push(
      check(
        'gas-estimate',
        'UNAVAILABLE',
        `eth_estimateGas produced no usable figure${facts.estimateFailure ? `: ${facts.estimateFailure}` : ''}. ` +
          'Gas sufficiency is unverified — this is not a pass.',
      ),
    );
  } else {
    estimatedGas = facts.estimateGas;
    checks.push(
      check(
        'gas-estimate',
        'PASS',
        `The node estimates ${facts.estimateGas.toString()} gas at block ` +
          `${facts.blockTag ?? 'latest'}; with the documented 20% margin the sizing ` +
          `suggestion is ${applyEstimateSafetyMargin(facts.estimateGas).toString()} gas. ` +
          'An estimate is not sponsorship approval.',
      ),
    );
  }

  /* ── Delegated checks: honestly unavailable for an unsigned draft ──── */
  checks.push(
    check(
      'sponsor-eligibility',
      'DELEGATED',
      'Sponsor eligibility is decided by the selected sponsor contract against a ' +
        'SIGNED 0x53 envelope, not against this draft. Sponsor policies differ: for ' +
        'example the challenge sponsor requires zero value and a single call to its ' +
        'reference app, so a plain value transfer would be declined by that sponsor. ' +
        'No sponsor conclusion is drawn here.',
    ),
  );
  checks.push(
    check(
      'signed-envelope-verification',
      'DELEGATED',
      'Signature recovery and exact-envelope verification happen only in Developer ' +
        'Mode, where the unified preflight pipeline evaluates the signed bytes. ' +
        'This draft is unsigned by design and was not verified as an envelope.',
    ),
  );
  checks.push(
    check(
      'execution-simulation',
      'DELEGATED',
      'A value-transfer simulation is delegated to the wallet/application flow that ' +
        'will sign the real transaction. Successful simulation or estimation would ' +
        'not, by itself, be sponsorship approval.',
    ),
  );

  /* ── Classification ────────────────────────────────────────────────── */
  const hasFail = checks.some((c) => c.status === 'FAIL');
  const hasUnavailable = checks.some((c) => c.status === 'UNAVAILABLE');
  const classification: DraftClassification = hasFail
    ? 'DRAFT_NOT_READY'
    : hasUnavailable
      ? 'DRAFT_UNVERIFIABLE'
      : 'DRAFT_READY_FOR_WALLET_FLOW';

  const transactionClass = classifyTransaction({
    to: input.to,
    dataByteLength: 0,
    valueWei: valueWei ?? 0n,
  });

  const interpretation =
    classification === 'DRAFT_NOT_READY'
      ? 'This draft cannot proceed as written: at least one definite check failed. ' +
        'Fix the failing item and check the draft again. Nothing was signed, submitted or broadcast.'
      : classification === 'DRAFT_UNVERIFIABLE'
        ? 'This draft passed every check that could be decided, but at least one check ' +
          'is UNAVAILABLE, so RAKSA cannot confirm readiness. Unavailable is not a pass. ' +
          'Nothing was signed, submitted or broadcast.'
        : 'This draft passed every decidable check and is ready for the wallet/application ' +
          'flow. That is NOT sponsorship approval: the draft is unsigned, sponsor ' +
          'eligibility is delegated to the eventual signed transaction, and approval ' +
          'does not guarantee inclusion or settlement. Nothing was signed, submitted or broadcast.';

  return {
    approved: false,
    signedEnvelopeVerified: false,
    classification,
    checks,
    draft: {
      from: input.from,
      to: input.to,
      valueWei: valueWei === null ? '0' : valueWei.toString(),
      amountPhars: valueWei === null ? input.amountPhars : formatWeiAsPhars(valueWei),
      /*
       * R15.1: reported in canonical decimal form when the declared chain id
       * parses (so `0xa8231` is reported as `688689`), and echoed verbatim
       * otherwise — an unparseable declaration is never rewritten into a
       * plausible-looking chain id.
       */
      chainId: normalizeChainId(input.chainId) ?? input.chainId,
      transactionClass,
      suggestedGasLimit:
        estimatedGas === null
          ? suggestedNativeTransferGasLimit().toString()
          : applyEstimateSafetyMargin(estimatedGas).toString(),
      estimatedGas: estimatedGas === null ? null : estimatedGas.toString(),
    },
    interpretation,
  };
}
