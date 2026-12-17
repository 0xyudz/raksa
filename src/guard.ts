/**
 * RAKSA Guard â€” Preflight Validation
 * 
 * Validates sponsored transactions against protocol requirements,
 * sponsor policies, and known restrictions before submission.
 * 
 * Clearly classifies each validation as:
 * - PROTOCOL: Network/transaction format validation
 * - POLICY: Sponsor policy compliance
 * - ADVISORY: Recommendations, not enforced
 */

import type { Address, Hex } from 'viem';
import { getAddress } from 'viem';
import type {
  SponsoredTransaction,
  PolicySet,
  PolicyValidationResult,
  PreflightReport,
  RuleEvaluationStatus,
  RuleValidationResult,
} from './types.js';
import { PHAROS_ATLANTIC_CONFIG } from './network.js';
/*
 * R12.3e (H-1): the protocol's own integer ranges, imported rather than
 * redefined. `protocol.ts` is a leaf module (its only import is a type-only
 * `viem` import), so this creates no cycle, and it keeps a single definition of
 * "the supported integer range" instead of a second one that could drift.
 */
import { UINT256_MAX, UINT64_MAX } from './application/native-sponsored-transaction/protocol.js';

/**
 * Protocol Validation Error
 */
export interface ProtocolValidationError {
  code: string;
  message: string;
  field: string;
}

/**
 * Protocol Validation Result
 */
export interface ProtocolValidationResult {
  passed: boolean;
  errors: ProtocolValidationError[];
}

/**
 * Validate transaction against protocol requirements
 * 
 * This checks network protocol constraints only, not policies.
 */
export function validateProtocol(
  tx: Partial<SponsoredTransaction>,
  options?: {
    chainId?: number;
  }
): ProtocolValidationResult {
  const errors: ProtocolValidationError[] = [];
  const expectedChainId = options?.chainId ?? PHAROS_ATLANTIC_CONFIG.chainId;

  // Type validation
  if (tx.type !== 0x53) {
    errors.push({
      code: 'INVALID_TYPE',
      message: `Transaction type must be 0x53, got ${tx.type}`,
      field: 'type',
    });
  }

  // Chain ID validation
  if (tx.chainId !== undefined && tx.chainId !== expectedChainId) {
    errors.push({
      code: 'WRONG_CHAIN',
      message: `Chain ID mismatch. Expected ${expectedChainId}, got ${tx.chainId}`,
      field: 'chainId',
    });
  }

  // Nonce validation
  if (tx.nonce === undefined || tx.nonce < 0) {
    errors.push({
      code: 'INVALID_NONCE',
      message: 'Nonce must be a non-negative integer',
      field: 'nonce',
    });
  }

  // Gas price validation
  if (tx.gasPrice === undefined || tx.gasPrice <= 0n) {
    errors.push({
      code: 'INVALID_GAS_PRICE',
      message: 'Gas price must be greater than 0',
      field: 'gasPrice',
    });
  }

  // Gas limit validation
  if (tx.gasLimit === undefined || tx.gasLimit < 21000n) {
    errors.push({
      code: 'INVALID_GAS_LIMIT',
      message: 'Gas limit must be at least 21000',
      field: 'gasLimit',
    });
  }

  // Value validation
  if (tx.value !== undefined && tx.value < 0n) {
    errors.push({
      code: 'INVALID_VALUE',
      message: 'Value must be non-negative',
      field: 'value',
    });
  }

  // Data validation
  if (tx.data === undefined || !tx.data.startsWith('0x')) {
    errors.push({
      code: 'INVALID_DATA',
      message: 'Data must be a hex string starting with 0x',
      field: 'data',
    });
  } else if (tx.data.length % 2 !== 0) {
    errors.push({
      code: 'INVALID_DATA',
      message: 'Data must have even length (valid hex)',
      field: 'data',
    });
  }

  // Payer validation
  if (!tx.payer) {
    errors.push({
      code: 'MISSING_PAYER',
      message: 'Payer address is required',
      field: 'payer',
    });
  } else {
    try {
      getAddress(tx.payer); // Validate checksum
    } catch {
      errors.push({
        code: 'INVALID_PAYER',
        message: `Invalid payer address: ${tx.payer}`,
        field: 'payer',
      });
    }
  }

  // Sender validation (inferred from signature, but we can't check here)
  // This would be done during signature verification

  // To address validation (optional for contract creation)
  if (tx.to !== undefined) {
    try {
      getAddress(tx.to);
    } catch {
      errors.push({
        code: 'INVALID_TO',
        message: `Invalid target address: ${tx.to}`,
        field: 'to',
      });
    }
  }

  return {
    passed: errors.length === 0,
    errors,
  };
}

/**
 * Extract function selector from call data
 * 
 * First 4 bytes of callData is the function selector
 */
export function extractFunctionSelector(callData: Hex): Hex | null {
  if (!callData || callData === '0x') {
    return null; // No data, likely ETH transfer or contract creation
  }

  if (callData.length < 10) {
    return null; // Not enough bytes for selector (0x + 8 hex chars)
  }

  return callData.slice(0, 10) as Hex;
}

/**
 * Extract target address from transaction
 */
export function extractTarget(tx: Partial<SponsoredTransaction>): Address | null {
  if (tx.to) {
    try {
      return getAddress(tx.to);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * R10: an OPTIONAL, explicitly-verified sender identity.
 *
 * This is the only way a `SENDER_ALLOWLIST` rule can be evaluated. It exists
 * so a caller that HAS performed signature recovery over the signed payload
 * can pass the recovered address in, rather than having the rule silently pass.
 *
 * Trust boundary — the caller must guarantee all of:
 *   1. The value came from ECDSA recovery over the transaction's signed digest
 *      (e.g. `recoverSender` in `native-sponsored-transaction/recovery.ts`).
 *   2. It did NOT come from `request.sender`, `tx.sender`,
 *      `PaymentContext.sender`, a header, or any other caller-supplied field.
 *
 * `validatePolicy` cannot verify this claim. It therefore treats the value as
 * UNTRUSTED-BY-DEFAULT in the sense that it is never inferred: if the caller
 * does not supply it, the rule is INDETERMINATE. Supplying it is an explicit
 * assertion of verification, which is why it is a separate parameter and not a
 * field on the transaction.
 */
export interface PolicyEvaluationOptions {
  /** Address recovered from the sender signature. Never a caller-supplied field. */
  readonly verifiedSender?: Address;
}

/** Strict 20-byte hex address shape. */
const VERIFIED_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/* ════════════════════════════════════════════════════════════════════════
 * R12.3e (H-1): numeric-bound validation
 *
 * ── THE DEFECT THIS CLOSES ──────────────────────────────────────────────
 * `GAS_LIMIT` and `VALUE_LIMIT` compared the transaction field directly
 * against the rule's bound:
 *
 *     status = tx.gasLimit > rule.maxGasLimit ? 'FAIL' : 'PASS';
 *
 * JavaScript's relational operators do not require their operands to be
 * numbers, and they do not throw. Every non-numeric right-hand side is simply
 * `false`, so the ternary selected `'PASS'`:
 *
 *     5000000n > undefined        -> false -> PASS
 *     5000000n > NaN              -> false -> PASS
 *     5000000n > Infinity         -> false -> PASS
 *     5000000n > 'not-a-number'   -> false -> PASS
 *
 * A rule whose ceiling could not be read therefore reported that the ceiling
 * was respected. That is the same class of defect R10 fixed for
 * `INDETERMINATE` and R11 fixed for `isMandatory`: an absence of information
 * being read as a satisfied check.
 *
 * ── THE RULE ────────────────────────────────────────────────────────────
 * A bound is usable ONLY when it is a `bigint` in `[0, max]`. Everything else
 * is INDETERMINATE — never PASS, never FAIL. Reporting FAIL would be equally
 * wrong: a malformed policy has not been violated, it has not been evaluated,
 * and the two must stay distinguishable for reporting and for `conclusive`.
 *
 * Strings and `number` are deliberately NOT coerced. `Number('300000')` would
 * succeed and `Number('')` would yield `0`, so accepting strings would make the
 * bound depend on JavaScript coercion rules rather than on the policy author's
 * intent. `number` is refused because it cannot represent the full uint64 range
 * exactly; silently narrowing a `number` into a `bigint` is the same class of
 * lossy projection the R12.3b adapter refuses with `INTEGER_NOT_SAFE`.
 * ════════════════════════════════════════════════════════════════════════ */

/** Why a numeric bound was refused. Stable codes for diagnostics and tests. */
export type PolicyBoundRejection =
  | 'BOUND_MISSING'
  | 'BOUND_NOT_BIGINT'
  | 'BOUND_NEGATIVE'
  | 'BOUND_OUT_OF_RANGE'
  /** A `number` bound that is not an exact integer (fractional, NaN, Infinity). */
  | 'BOUND_NOT_INTEGER'
  /** A `number` bound that is an integer but cannot be represented exactly. */
  | 'BOUND_UNSAFE_INTEGER';

export interface PolicyBoundCheck {
  readonly ok: boolean;
  /** Present only when `ok === false`. */
  readonly code?: PolicyBoundRejection;
  /** Present only when `ok === false`; never contains secret material. */
  readonly reason?: string;
  /**
   * Present only when `ok === true` and the input was a JSON-decoded `number`
   * that was converted. Callers that compare must use this value, not the raw
   * field, so the conversion happens in exactly one place.
   */
  readonly normalized?: bigint;
}

/**
 * Validate a rule's numeric ceiling.
 *
 * @param value   the raw runtime value taken off the rule object.
 * @param field   the rule's field name, for the diagnostic message.
 * @param max     the protocol maximum for the compared transaction field.
 *
 * ── WHY `number` IS ACCEPTED, BUT ONLY EXACTLY ─────────────────────────
 * `PolicySet` declares `maxGasLimit: bigint` / `maxValue: bigint`, but a policy
 * set can also arrive as JSON: `preflight/cli.ts` does
 *
 *     policy = JSON.parse(raw) as PolicySet;
 *
 * with no reviver, so a bound read from a `--policy` file is a `number` at
 * runtime. Refusing every `number` would therefore reject a legitimate,
 * shipped configuration path — an over-correction that trades a fail-open for a
 * false rejection. The bound is instead accepted only when the conversion is
 * provably lossless:
 *
 *   - `Number.isInteger` excludes `NaN`, `±Infinity` and fractions, all of
 *     which would otherwise silently round to some other ceiling;
 *   - `Number.isSafeInteger` excludes magnitudes where adjacent integers are
 *     no longer distinguishable, so `Number` could not have represented the
 *     author's intended ceiling.
 *
 * Both conditions are properties of the value itself, not of the field, so
 * nothing is coerced on the strength of where the value came from. A `number`
 * that fails either test is rejected outright rather than rounded.
 *
 * Strings are still NOT accepted. `Number('')` is `0` and `Number('300000')` is
 * `300000`, so accepting strings would make the ceiling depend on JavaScript
 * coercion rules rather than on the policy author's intent.
 *
 * Totality: this function never throws, including for hostile inputs such as an
 * object with throwing `valueOf`/`toString`.
 */
export function checkPolicyBound(
  value: unknown,
  field: string,
  max: bigint,
): PolicyBoundCheck {
  if (value === undefined || value === null) {
    return {
      ok: false,
      code: 'BOUND_MISSING',
      reason: `${field} is ${value === null ? 'null' : 'missing'}`,
    };
  }

  let normalized: bigint;

  if (typeof value === 'bigint') {
    normalized = value;
  } else if (typeof value === 'number') {
    /*
     * `typeof NaN` and `typeof Infinity` are both `'number'`, so they reach
     * this branch. `Number.isInteger` rejects both, together with fractions.
     */
    if (!Number.isInteger(value)) {
      return {
        ok: false,
        code: 'BOUND_NOT_INTEGER',
        reason: `${field} must be an integer, received ${String(value)}`,
      };
    }
    if (!Number.isSafeInteger(value)) {
      return {
        ok: false,
        code: 'BOUND_UNSAFE_INTEGER',
        reason:
          `${field} is outside the exactly-representable integer range ` +
          `(${String(value)} cannot be converted to a bigint without precision loss)`,
      };
    }
    normalized = BigInt(value);
  } else {
    /*
     * Strings, booleans, objects and functions are all refused. Naming the
     * actual runtime type makes the diagnostic actionable.
     */
    return {
      ok: false,
      code: 'BOUND_NOT_BIGINT',
      reason: `${field} must be a bigint or a safe integer, received ${typeof value}`,
    };
  }

  if (normalized < 0n) {
    return { ok: false, code: 'BOUND_NEGATIVE', reason: `${field} is negative (${normalized})` };
  }

  if (normalized > max) {
    return {
      ok: false,
      code: 'BOUND_OUT_OF_RANGE',
      reason: `${field} exceeds the supported integer range (${normalized} > ${max})`,
    };
  }

  return { ok: true, normalized };
}

/**
 * Validate the transaction-side numeric field before comparing it.
 *
 * R12.3e: the comparison has two operands and the pre-fix code validated
 * neither. `tx.gasLimit = 'abc'` produced `'abc' > 10000000n` -> `false` ->
 * PASS. The transaction side must therefore be checked with the same rigour as
 * the policy side, otherwise a malformed transaction still obtains approval.
 *
 * This delegates to `checkPolicyBound` so the two operands cannot drift apart:
 * one definition of "a usable integer" governs both sides of the comparison.
 * The only difference is the diagnostic wording for a missing field, which
 * says "no gasLimit on the transaction" rather than "gasLimit is missing".
 */
function checkTxNumeric(
  value: unknown,
  field: string,
  max: bigint,
): PolicyBoundCheck {
  const check = checkPolicyBound(value, field, max);
  if (check.ok || check.code !== 'BOUND_MISSING') return check;
  return {
    ok: false,
    code: 'BOUND_MISSING',
    reason: `no ${field} on the transaction`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * R12.3e (H-1, brief §2.6): rule-level structural validation
 *
 * A standalone predicate so a *configuration* validator can reject a malformed
 * rule before evaluation, and so the same rule can be asserted by test without
 * going through `validatePolicy`. It is not a second policy engine: it answers
 * only "is this rule's configuration well-formed?" and never looks at a
 * transaction.
 *
 * Unknown rule types are reported as well-formed here and INDETERMINATE by the
 * evaluator. That split is deliberate: "we do not know this rule type" is a
 * forward-compatibility concern, whereas "this rule's bound is unreadable" is a
 * configuration defect. Conflating them would let a future rule type be
 * rejected as malformed.
 * ════════════════════════════════════════════════════════════════════════ */

export interface RuleConfigurationCheck {
  readonly ok: boolean;
  readonly ruleId?: string;
  readonly ruleType?: string;
  readonly code?: PolicyBoundRejection | 'RULE_NOT_OBJECT' | 'RULE_ID_MISSING' | 'RULE_TYPE_MISSING';
  readonly reason?: string;
}

/** Fields that must be a string on every rule. */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Validate one rule's configuration. Total: never throws, even for `null`,
 * a Proxy, or an object with throwing getters.
 */
export function checkRuleConfiguration(rule: unknown): RuleConfigurationCheck {
  try {
    if (typeof rule !== 'object' || rule === null) {
      return { ok: false, code: 'RULE_NOT_OBJECT', reason: 'rule is not an object' };
    }

    const entry = rule as Record<string, unknown>;
    const id = entry['id'];
    const type = entry['type'];

    if (!isNonEmptyString(id)) {
      return { ok: false, code: 'RULE_ID_MISSING', reason: 'rule has no string id' };
    }
    if (!isNonEmptyString(type)) {
      return { ok: false, ruleId: id, code: 'RULE_TYPE_MISSING', reason: 'rule has no string type' };
    }

    switch (type) {
      case 'GAS_LIMIT': {
        const check = checkPolicyBound(entry['maxGasLimit'], 'maxGasLimit', UINT64_MAX);
        return check.ok
          ? { ok: true, ruleId: id, ruleType: type }
          : { ok: false, ruleId: id, ruleType: type, code: check.code, reason: check.reason };
      }
      case 'VALUE_LIMIT': {
        const check = checkPolicyBound(entry['maxValue'], 'maxValue', UINT256_MAX);
        return check.ok
          ? { ok: true, ruleId: id, ruleType: type }
          : { ok: false, ruleId: id, ruleType: type, code: check.code, reason: check.reason };
      }
      default:
        // Unknown / not-numeric rules: configuration-valid, evaluation decides.
        return { ok: true, ruleId: id, ruleType: type };
    }
  } catch {
    // A throwing getter or a hostile Proxy must not escape this validator.
    return { ok: false, code: 'RULE_NOT_OBJECT', reason: 'rule could not be inspected' };
  }
}

/**
 * Validate transaction against policy set
 *
 * This checks sponsor-defined policies.
 * Returns which checks PASSED and which FAILED.
 * Does NOT throw on failure - caller must interpret results.
 *
 * R10 (security): every rule now yields a tri-state `status`. A rule that
 * cannot be evaluated is INDETERMINATE, never PASS. `passed` is the boolean
 * projection (`status === 'PASS'`) and `conclusive` reports whether every
 * mandatory rule produced an answer.
 */
export function validatePolicy(
  tx: Partial<SponsoredTransaction>,
  policySet: PolicySet,
  options: PolicyEvaluationOptions = {}
): PolicyValidationResult {
  const ruleResults: RuleValidationResult[] = [];
  const blockingViolations: RuleValidationResult[] = [];
  const advisoryViolations: RuleValidationResult[] = [];

  for (const rule of policySet.rules) {
    const ruleId = rule.id;
    // Default is FAIL-safe: a rule starts unevaluated, and only an explicit
    // PASS promotes it. R9 initialised this to `true`, which is what made an
    // un-evaluated rule indistinguishable from a satisfied one.
    let status: RuleEvaluationStatus = 'INDETERMINATE';
    let message = `Rule ${ruleId} was not evaluated`;

    switch (rule.type) {
      case 'SENDER_ALLOWLIST': {
        /*
         * R10 SECURITY FIX (was: fail-open).
         *
         * The sender is NOT a transaction field. It is recovered from the
         * sender's ECDSA signature over `sender_digest`, which preflight does
         * not perform and must not perform. `extractSenderFromTx` therefore
         * returns null, and this rule CANNOT be evaluated.
         *
         * R9 left `passed` at its initial `true` in this branch, so a mandatory
         * sender allowlist reported "Rule passed" for a sender it never saw.
         * The correct answer is INDETERMINATE.
         *
         * A caller-supplied sender is NOT acceptable here: `request.sender`,
         * `tx.sender` and `PaymentContext.sender` are attacker-controlled, and
         * the sponsor contract itself refuses them (`ctx.sender != msg.sender`).
         * The ONLY accepted source is `options.verifiedSender`, which the caller
         * asserts was obtained by signature recovery.
         */
        const recovered = options.verifiedSender;

        if (recovered === undefined) {
          const sender = extractSenderFromTx(tx);
          if (sender === null) {
            status = 'INDETERMINATE';
            message =
              `Rule ${ruleId} cannot be evaluated: the sender is not a transaction ` +
              'field and no verified signature recovery was supplied. A caller-supplied ' +
              'sender is not accepted as proof of identity.';
            break;
          }
          // Unreachable today; kept so a future trusted source is honoured.
        }

        const verifiedSender = recovered ?? extractSenderFromTx(tx);
        if (verifiedSender === null || !VERIFIED_ADDRESS_RE.test(verifiedSender)) {
          status = 'INDETERMINATE';
          message =
            `Rule ${ruleId} cannot be evaluated: the supplied verified sender is not a ` +
            'well-formed 20-byte address.';
          break;
        }

        if (rule.allowedSenders.length === 0) {
          // Documented existing semantics: an empty allowlist is not a filter.
          status = 'PASS';
          message = `Rule ${ruleId} passed (empty allowlist: no sender restriction)`;
          break;
        }

        const allowed = rule.allowedSenders.some(
          addr => addr.toLowerCase() === verifiedSender.toLowerCase()
        );
        status = allowed ? 'PASS' : 'FAIL';
        message = allowed
          ? `Rule ${ruleId} passed`
          : `Sender ${verifiedSender} not in allowlist`;
        break;
      }

      case 'TARGET_ALLOWLIST': {
        const target = extractTarget(tx);
        if (target === null) {
          status = 'INDETERMINATE';
          message = `Rule ${ruleId} cannot be evaluated: no target address on the transaction.`;
          break;
        }
        if (rule.allowedTargets.length === 0) {
          status = 'PASS';
          message = `Rule ${ruleId} passed (empty allowlist: no target restriction)`;
          break;
        }
        const allowed = rule.allowedTargets.some(
          addr => addr.toLowerCase() === target.toLowerCase()
        );
        status = allowed ? 'PASS' : 'FAIL';
        message = allowed
          ? `Rule ${ruleId} passed`
          : `Target ${target} not in allowlist`;
        break;
      }

      case 'FUNCTION_SELECTOR': {
        const selector = extractFunctionSelector(tx.data || '0x');
        if (selector === null) {
          status = 'INDETERMINATE';
          message =
            `Rule ${ruleId} cannot be evaluated: calldata carries no function selector ` +
            '(empty data or fewer than 4 bytes).';
          break;
        }
        if (rule.allowedSelectors.length === 0) {
          status = 'PASS';
          message = `Rule ${ruleId} passed (empty allowlist: no selector restriction)`;
          break;
        }
        const allowed = rule.allowedSelectors.some(
          s => s.toLowerCase() === selector.toLowerCase()
        );
        status = allowed ? 'PASS' : 'FAIL';
        message = allowed
          ? `Rule ${ruleId} passed`
          : `Function selector ${selector} not in allowlist`;
        break;
      }

      case 'GAS_LIMIT': {
        /*
         * R12.3e (H-1): BOTH operands are validated before the comparison.
         *
         * Pre-fix, `tx.gasLimit > rule.maxGasLimit` was evaluated with no type
         * check on either side. A missing, `null`, `NaN`, `Infinity`,
         * non-numeric-string or out-of-range bound made the comparison `false`
         * and the rule reported PASS. A malformed *transaction* field did the
         * same. Neither is an evaluation, so neither may be a PASS or a FAIL.
         */
        const txCheck = checkTxNumeric(tx.gasLimit, 'gasLimit', UINT64_MAX);
        if (!txCheck.ok) {
          status = 'INDETERMINATE';
          message = `Rule ${ruleId} cannot be evaluated: ${txCheck.reason}.`;
          break;
        }

        const boundCheck = checkPolicyBound(rule.maxGasLimit, 'maxGasLimit', UINT64_MAX);
        if (!boundCheck.ok) {
          status = 'INDETERMINATE';
          message =
            `Rule ${ruleId} cannot be evaluated: the rule's gas ceiling is malformed ` +
            `(${boundCheck.reason}). A malformed bound is never treated as satisfied.`;
          break;
        }

        const gasLimit = txCheck.normalized!;
        const maxGasLimit = boundCheck.normalized!;
        status = gasLimit > maxGasLimit ? 'FAIL' : 'PASS';
        if (status === 'FAIL') {
          message = `Gas limit ${gasLimit} exceeds maximum ${maxGasLimit}`;
        } else {
          message = `Rule ${ruleId} passed`;
        }
        break;
      }

      case 'VALUE_LIMIT': {
        // R12.3e (H-1): same two-sided validation as `GAS_LIMIT` above.
        const txCheck = checkTxNumeric(tx.value, 'value', UINT256_MAX);
        if (!txCheck.ok) {
          status = 'INDETERMINATE';
          message = `Rule ${ruleId} cannot be evaluated: ${txCheck.reason}.`;
          break;
        }

        const boundCheck = checkPolicyBound(rule.maxValue, 'maxValue', UINT256_MAX);
        if (!boundCheck.ok) {
          status = 'INDETERMINATE';
          message =
            `Rule ${ruleId} cannot be evaluated: the rule's value ceiling is malformed ` +
            `(${boundCheck.reason}). A malformed bound is never treated as satisfied.`;
          break;
        }

        const value = txCheck.normalized!;
        const maxValue = boundCheck.normalized!;
        status = value > maxValue ? 'FAIL' : 'PASS';
        if (status === 'FAIL') {
          message = `Transaction value ${value} exceeds maximum ${maxValue}`;
        } else {
          message = `Rule ${ruleId} passed`;
        }
        break;
      }

      case 'QUOTA': {
        // Quota validation requires state tracking - advisory only at preflight
        status = 'INDETERMINATE';
        message = `Rule ${ruleId} cannot be evaluated at preflight: quota validation requires transaction history (advisory).`;
        break;
      }

      case 'AUTHORIZATION': {
        // Authorization validation requires signature verification
        // Can't verify here without actual signature
        status = 'INDETERMINATE';
        message = `Rule ${ruleId} cannot be evaluated at preflight: authorization validation requires signature verification (skipped at preflight).`;
        break;
      }

      default: {
        // An unknown rule type is never a pass.
        status = 'INDETERMINATE';
        message = `Rule ${ruleId} has an unsupported type and cannot be evaluated.`;
        break;
      }
    }

    /*
     * R12.3e (H-1, brief §2.6): RULE-LEVEL CONFIGURATION GATE.
     *
     * This runs AFTER the per-type switch, as a backstop that no individual
     * branch can forget. Its purpose is to make one specific guarantee
     * unconditional: a rule whose own configuration is malformed must never
     * report PASS, whichever branch produced the verdict and whichever
     * construction path built the rule.
     *
     * `GAS_LIMIT` and `VALUE_LIMIT` already validate their bound inside their
     * own branch (so the diagnostic names the offending field precisely). This
     * gate is the defence-in-depth layer required by §2.6 and §2.7: if a future
     * rule type gains a numeric bound, or a branch is refactored and loses its
     * check, a malformed configuration still cannot become an approval.
     *
     * Only a PASS is demoted. A FAIL stays a FAIL (the rule was evaluated and
     * the transaction violated it) and an INDETERMINATE stays INDETERMINATE.
     * Demoting a FAIL would understate a real violation; the invariant we need
     * is narrower and stronger: *no malformed rule is ever a pass*.
     */
    if (status === 'PASS') {
      const configCheck = checkRuleConfiguration(rule);
      if (!configCheck.ok) {
        status = 'INDETERMINATE';
        message =
          `Rule ${ruleId} cannot be evaluated: the rule's configuration is malformed ` +
          `(${configCheck.reason}). A malformed rule is never treated as satisfied.`;
      }
    }

    const result: RuleValidationResult = {
      ruleId: rule.id,
      ruleType: rule.type,
      passed: status === 'PASS',
      enforcement: rule.enforcementLayer,
      message,
      status,
      indeterminate: status === 'INDETERMINATE',
    };

    ruleResults.push(result);

    if (status === 'FAIL') {
      /*
       * R11 (WS-B): same fail-closed mandatoriness rule as `mandatoryIndeterminate`
       * below. Only a literal `isMandatory: false` makes a violation advisory; an
       * absent or ambiguous flag is treated as mandatory so a malformed policy
       * cannot downgrade a real violation into a warning.
       */
      if (rule.isMandatory !== false) {
        blockingViolations.push(result);
      } else {
        advisoryViolations.push(result);
      }
    }
  }

  const indeterminate = ruleResults.filter(r => r.status === 'INDETERMINATE');

  /*
   * R11 (WS-B): FAIL-CLOSED MANDATORINESS.
   *
   * R10 classified an indeterminate rule as "mandatory" only when its
   * definition carried a literal `isMandatory === true`:
   *
   *     return definition?.isMandatory === true;
   *
   * That is a fail-open for a rule whose `isMandatory` field is ABSENT — which
   * is reachable whenever a policy set is hand-built or partially deserialized
   * from JSON, because `undefined === true` is false. Such a rule was reported
   * as INDETERMINATE yet excluded from `mandatoryIndeterminate`, so
   * `conclusive` became `true` and the whole set could report
   * `passed: true` while a rule had never been evaluated.
   *
   * The fix is to treat "not explicitly optional" as mandatory:
   *
   *     return definition?.isMandatory !== false;
   *
   * Only a literal `false` marks a rule advisory. A missing, `null`, or
   * non-boolean value is treated as MANDATORY, because the conservative reading
   * of an ambiguous security attribute is the stricter one. This matches the
   * `PolicyBuilder` defaults (`isMandatory ?? true`) and closes the gap.
   */
  const isMandatoryRule = (ruleId: string): boolean => {
    const definition = policySet.rules.find(candidate => candidate.id === ruleId);
    if (definition === undefined) return true; // unattributable -> treat as mandatory
    return definition.isMandatory !== false;
  };

  const mandatoryIndeterminate = indeterminate.filter(r => isMandatoryRule(r.ruleId));

  /*
   * R10: an indeterminate MANDATORY rule always blocks approval, in both modes.
   * "We could not check this" is never grounds for "any rule passed, so go".
   */
  const conclusive = mandatoryIndeterminate.length === 0;

  /*
   * ── R12.3e (H-2): the evaluation-mode truth table ─────────────────────
   *
   * TWO independent conditions gate approval, in BOTH modes:
   *
   *   1. `conclusive` — every mandatory rule produced an answer (PASS or FAIL).
   *      An INDETERMINATE mandatory rule means "we could not check", which is
   *      never grounds for approval. (R10.)
   *
   *   2. `blockingViolations.length === 0` — no rule declared a *fatal*
   *      violation. `PolicyRule.isMandatory` is documented as "Whether rule
   *      violations are fatal" (types.ts L185-186), and `blockingViolations`
   *      is populated on exactly that basis (above). A fatal violation cannot
   *      be neutralised by an unrelated rule passing.
   *
   * `ALL` additionally requires that no rule be advisory-failing, because
   * "all rules must pass" is the mode's contract.
   *
   * ── WHAT WAS WRONG BEFORE ──────────────────────────────────────────────
   * The `ANY` branch read:
   *
   *     overallPassed = ruleResults.some(r => r.passed) && conclusive;
   *
   * `blockingViolations` was computed and then never read in this branch. So a
   * mandatory `SENDER_ALLOWLIST` FAIL was overridden by any other rule passing:
   * the result reported `passed: true conclusive: true` while simultaneously
   * listing the violation in `blockingViolations`. The result contradicted
   * itself, and a consumer reading only `passed` saw an approval.
   *
   * ── THE TRUTH TABLE ────────────────────────────────────────────────────
   *
   * Measured against the implementation, not assumed. `conclusive` means "no
   * mandatory rule is INDETERMINATE"; `blockingViolations` holds mandatory
   * FAILs only (advisory failures land in `advisoryViolations`).
   *
   *   # | mandatory INDET | blocking FAIL | any PASS | ALL  | ANY
   *   --+-----------------+---------------+----------+------+-----
   *   1 |       yes       |       -       |     -    | no   | no   "could not check"
   *   2 |       no        |      yes      |     -    | no   | no   fatal violation
   *   3 |       no        |      no       |    yes   | yes  | yes
   *   4 |       no        |      no       |     no   | yes  | no
   *   5 |   empty rule set (no INDET, no blocking, no PASS)  | yes  | no
   *
   * Rows 1 and 2 are the H-2 fix: both modes refuse. They are the rows that
   * were previously wrong for `ANY`.
   *
   * Rows 3, 4 and 5 are the preserved, pre-existing difference between the
   * modes, and they are narrower than the words "ALL" and "ANY" suggest:
   *
   *   - `ALL` does NOT require every rule to PASS. It requires that no rule
   *     declared a *fatal* violation and that every mandatory rule produced an
   *     answer. An advisory (`isMandatory: false`) failure, an advisory
   *     indeterminate rule, or an empty rule set all yield `passed: true`
   *     under `ALL`. This is the documented R10 advisory contract and it is
   *     preserved here unchanged — R12.3e is not authorised to redefine it.
   *
   *   - `ANY` requires at least one rule to have genuinely PASSED. So `ANY` is
   *     a strict subset of `ALL`: every `ANY` approval is also an `ALL`
   *     approval, but not conversely.
   *
   *   Row 5's asymmetry (empty set approves under `ALL`, not under `ANY`) is
   *   pre-existing, is relied upon by R12.3c test C-4 and the `SponsorService`
   *   fixtures, and is recorded as a remaining limitation rather than changed.
   */
  const noBlockingViolation = blockingViolations.length === 0;

  let overallPassed: boolean;
  if (policySet.evaluationMode === 'ALL') {
    overallPassed = noBlockingViolation && conclusive;
  } else {
    /*
     * ANY: at least one rule must have genuinely PASSED, AND no fatal
     * violation may exist, AND every mandatory rule must have produced an
     * answer. A PASS is necessary but not sufficient.
     */
    overallPassed = noBlockingViolation && ruleResults.some(r => r.passed) && conclusive;
  }

  const explanationParts: string[] = [];
  if (blockingViolations.length > 0) {
    explanationParts.push(`${blockingViolations.length} blocking violation(s) found`);
  }
  if (mandatoryIndeterminate.length > 0) {
    explanationParts.push(
      `${mandatoryIndeterminate.length} mandatory rule(s) could not be evaluated ` +
        `(${mandatoryIndeterminate.map(r => r.ruleId).join(', ')})`
    );
  }
  if (explanationParts.length === 0) {
    explanationParts.push('All policy requirements met');
  }

  return {
    passed: overallPassed,
    conclusive,
    ruleResults,
    blockingViolations,
    advisoryViolations,
    indeterminate,
    mandatoryIndeterminate,
    explanation: explanationParts.join('; '),
  };
}

/**
 * Extract sender from transaction (helper)
 *
 * The sender is NOT a transaction field. It is recovered from the sender's
 * ECDSA signature over `sender_digest` (see `native-sponsored-transaction/
 * recovery.ts` â†’ `recoverSender`), which requires the signed payload.
 *
 * R10: this deliberately still returns `null`, and callers must treat that as
 * INDETERMINATE rather than as a pass. Two things must NOT be done here:
 *
 *   1. Do not return `tx.sender` or any caller-supplied address. Those fields
 *      are attacker-controlled; the sponsor contract itself rejects them
 *      (`if (ctx.sender != msg.sender) return false;`).
 *   2. Do not synthesise a signed payload from a `SponsoredTransaction`. The
 *      legacy `SponsoredTransaction` carries `gasPrice` and no `accessList` /
 *      `payerData`, while the official digest binds `maxPriorityFeePerGas`,
 *      `access_list` and `payer_data`. Recovering over a guessed payload would
 *      produce an address for a transaction that was never signed.
 */
function extractSenderFromTx(tx: Partial<SponsoredTransaction>): Address | null {
  // No verified recovery path exists for this transaction shape. Returning an
  // address here without signature recovery would be a security regression.
  void tx;
  return null;
}

/**
 * R10: the single authoritative "may this policy result authorise submission?"
 * predicate.
 *
 * `passed` alone is NOT sufficient. A result can be `passed: false` for two
 * very different reasons:
 *
 *   - `conclusive: true`  â†’ a rule was evaluated and violated. Definitive no.
 *   - `conclusive: false` â†’ a mandatory rule could not be evaluated. Unknown.
 *
 * Neither may authorise submission, and the caller must be able to tell them
 * apart for reporting. This helper answers only the authorisation question.
 */
export function isPolicyConclusive(result: PolicyValidationResult): boolean {
  return result.conclusive === true && result.passed === true;
}

/**
 * R10: describe why a policy result does not authorise submission.
 * Returns `null` when it does authorise submission.
 */
export function describePolicyBlock(result: PolicyValidationResult): string | null {
  if (isPolicyConclusive(result)) return null;

  if (result.conclusive === false) {
    const ids = result.mandatoryIndeterminate.map(r => r.ruleId).join(', ');
    return (
      `Policy could not be conclusively evaluated (mandatory rule(s): ${ids || 'unknown'}). ` +
      'An indeterminate mandatory rule is never treated as an approval.'
    );
  }

  return `Policy rejected: ${result.explanation}`;
}

/**
 * Run complete preflight validation
 * 
 * Validates protocol, then optionally validates against policy
 */
export function runPreflightValidation(
  tx: Partial<SponsoredTransaction>,
  policySet?: PolicySet,
  options?: {
    chainId?: number;
  }
): PreflightReport {
  const timestamp = Math.floor(Date.now() / 1000);

  // Protocol validation (always run)
  const protocolValidation = validateProtocol(tx, options);

  // Policy validation (optional)
  let policyValidation: PolicyValidationResult | undefined;
  if (policySet) {
    policyValidation = validatePolicy(tx, policySet);
  }

  // Determine recommendation
  let recommendation: 'SAFE' | 'RISKY' | 'REJECTED' = 'SAFE';
  let explanation = 'Transaction passes all validations';

  if (!protocolValidation.passed) {
    recommendation = 'REJECTED';
    explanation = `Protocol validation failed: ${protocolValidation.errors
      .map(e => e.message)
      .join('; ')}`;
  } else if (policyValidation && policyValidation.conclusive === false) {
    /*
     * R10: a mandatory rule could not be evaluated. `SAFE` would assert that
     * the transaction passed every check, which is false â€” one check never ran.
     * There is no "unknown" member of this legacy union, so the conservative
     * projection is `REJECTED` (do not proceed), with an explanation that
     * distinguishes "could not evaluate" from "evaluated and violated".
     * `policyValidation.conclusive` carries the distinction for callers that
     * need it.
     */
    recommendation = 'REJECTED';
    explanation = `Policy could not be conclusively evaluated: ${policyValidation.explanation}`;
  } else if (policyValidation && !policyValidation.passed) {
    if (policyValidation.blockingViolations.length > 0) {
      recommendation = 'REJECTED';
      explanation = `Policy violations: ${policyValidation.blockingViolations
        .map(v => v.message)
        .join('; ')}`;
    } else if (policyValidation.advisoryViolations.length > 0) {
      recommendation = 'RISKY';
      explanation = `Advisory violations: ${policyValidation.advisoryViolations
        .map(v => v.message)
        .join('; ')}`;
    }
  }

  return {
    timestamp,
    transaction: tx,
    protocolValidation,
    policyValidation,
    recommendation,
    explanation,
  };
}

/**
 * Check if transaction would be blocked by preflight
 */
export function wouldBeBlockedByPreflight(
  report: PreflightReport
): boolean {
  return report.recommendation === 'REJECTED';
}

/**
 * Check if transaction has advisory warnings
 */
export function hasAdvisoryWarnings(report: PreflightReport): boolean {
  return report.recommendation === 'RISKY';
}
