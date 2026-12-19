/**
 * Preflight validation: protocol checks, policy rule evaluation, and the
 * policy-result authorization helpers.
 *
 * Rule results are tri-state (PASS / FAIL / INDETERMINATE). A rule that cannot
 * be evaluated is INDETERMINATE, never PASS; a malformed bound or malformed
 * rule configuration is never treated as satisfied.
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
/* Shared protocol integer ranges from the leaf protocol module. */
import { UINT256_MAX, UINT64_MAX } from './application/native-sponsored-transaction/protocol.js';

/** A protocol validation failure. */
export interface ProtocolValidationError {
  code: string;
  message: string;
  field: string;
}

/** Protocol validation outcome. */
export interface ProtocolValidationResult {
  passed: boolean;
  errors: ProtocolValidationError[];
}

/** Validate network protocol constraints (not policies). */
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

  // Note: sender recovery requires the signed payload and is not checked here.

  // Optional to address (absent for contract creation).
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

/** Extract the 4-byte function selector (first 4 bytes of calldata). */
export function extractFunctionSelector(callData: Hex): Hex | null {
  if (!callData || callData === '0x') {
    return null; // No data, likely ETH transfer or contract creation
  }

  if (callData.length < 10) {
    return null; // Not enough bytes for selector (0x + 8 hex chars)
  }

  return callData.slice(0, 10) as Hex;
}

/** Extract the checksummed target address, or `null`. */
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
 * Optional verified sender identity, recovered by the caller from the
 * transaction's signed digest (e.g. `recoverSender`). Never sourced from
 * `request.sender`, `tx.sender`, `PaymentContext.sender`, headers, or other
 * caller-supplied fields. It is the only input that lets SENDER_ALLOWLIST
 * evaluate; without it the rule is INDETERMINATE.
 */
export interface PolicyEvaluationOptions {
  /** Address recovered from the sender signature. Never a caller-supplied field. */
  readonly verifiedSender?: Address;
}

/** Strict 20-byte hex address shape. */
const VERIFIED_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/*
 * Numeric-bound validation.
 *
 * A bound is usable only when it is a bigint or exactly representable safe
 * integer in [0, max]. Missing, null, negative, non-integer, unsafe, and
 * out-of-range values are INDETERMINATE — never PASS or FAIL. Strings and
 * non-integer numbers are refused rather than coerced.
 */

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
 * Validate a rule's numeric ceiling without throwing.
 *
 * JSON-decoded policies carry bounds as `number`, so safe integers are
 * accepted and normalized to bigint; fractions, NaN, Infinity, and unsafe
 * integers are refused. Strings and other types are never coerced.
 *
 * @param value raw runtime value taken off the rule object
 * @param field rule field name for diagnostics
 * @param max   protocol maximum for the compared transaction field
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
    // NaN and Infinity are typeof 'number' and fail isInteger.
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

/** Validate the transaction-side numeric field with the same rules. */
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

/*
 * Rule-level configuration validation.
 *
 * Unknown rule types are configuration-valid here and resolved by evaluation;
 * malformed numeric bounds are configuration defects.
 */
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
 * Validate one rule's configuration. Never throws, even for `null`, a Proxy,
 * or an object with throwing getters.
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
 * Validate transaction against a policy set.
 *
 * Every rule yields a tri-state `status`; a rule that cannot be evaluated is
 * INDETERMINATE, never PASS. `passed` is true only when every mandatory rule
 * produced an answer and no blocking violation exists (plus at least one PASS
 * in ANY mode).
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
    // Default fail-closed: a rule starts unevaluated; only an explicit PASS
    // promotes it.
    let status: RuleEvaluationStatus = 'INDETERMINATE';
    let message = `Rule ${ruleId} was not evaluated`;

    switch (rule.type) {
      case 'SENDER_ALLOWLIST': {
        /*
         * The sender is not a transaction field; it is recovered from the
         * sender's signature over `sender_digest`, which preflight does not
         * perform. Only `options.verifiedSender` is accepted as proof of
         * identity; a caller-supplied sender is not.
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
         * Both operands are validated before comparison so a missing or
         * malformed value cannot produce a false PASS.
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
        // Same two-sided validation as GAS_LIMIT.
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
        // Quota validation needs transaction history; advisory at preflight.
        status = 'INDETERMINATE';
        message = `Rule ${ruleId} cannot be evaluated at preflight: quota validation requires transaction history (advisory).`;
        break;
      }

      case 'AUTHORIZATION': {
        // Requires signature verification, which is skipped at preflight.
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
     * Backstop: a rule with malformed configuration must never report PASS.
     * Only PASS is demoted; FAIL stays FAIL and INDETERMINATE stays
     * INDETERMINATE.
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
      // Only an explicit `isMandatory: false` marks a violation advisory.

      if (rule.isMandatory !== false) {
        blockingViolations.push(result);
      } else {
        advisoryViolations.push(result);
      }
    }
  }

  const indeterminate = ruleResults.filter(r => r.status === 'INDETERMINATE');

  /*
   * Fail-closed mandatoriness: only a literal `isMandatory: false` marks a
   * rule advisory. Missing or ambiguous flags are treated as mandatory.
   */
  const isMandatoryRule = (ruleId: string): boolean => {
    const definition = policySet.rules.find(candidate => candidate.id === ruleId);
    if (definition === undefined) return true; // unattributable -> mandatory
    return definition.isMandatory !== false;
  };

  const mandatoryIndeterminate = indeterminate.filter(r => isMandatoryRule(r.ruleId));

  // Any indeterminate mandatory rule makes the result inconclusive.
  const conclusive = mandatoryIndeterminate.length === 0;

  /*
   * Approval requires both `conclusive` (no indeterminate mandatory rule) and
   * no blocking violation. ALL approves with no blocking/indeterminate rules;
   * ANY additionally requires at least one PASS. An advisory failure does not
   * block either mode.
   */
  const noBlockingViolation = blockingViolations.length === 0;

  let overallPassed: boolean;
  if (policySet.evaluationMode === 'ALL') {
    overallPassed = noBlockingViolation && conclusive;
  } else {
    // ANY: at least one PASS, no blocking violation, and conclusive.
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
 * Sender is not a transaction field; it requires ECDSA recovery over the
 * signed payload (`recoverSender`). Returns `null` and callers must treat that
 * as INDETERMINATE, never as a pass. Never return `tx.sender` or another
 * caller-supplied address, and never synthesize a payload from this legacy
 * transaction shape.
 */
function extractSenderFromTx(tx: Partial<SponsoredTransaction>): Address | null {
  // Returning an address without signature recovery would bypass identity checks.
  void tx;
  return null;
}

/**
 * Whether a policy result authorises submission. Requires both `passed` and
 * `conclusive`; an inconclusive result is an unknown, not an approval.
 */
export function isPolicyConclusive(result: PolicyValidationResult): boolean {
  return result.conclusive === true && result.passed === true;
}

/** Explain why a policy result does not authorise submission, or `null`. */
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

/** Run protocol validation and, when provided, policy validation. */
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
    // Inconclusive mandatory checks map to REJECTED in this legacy union;
    // `policyValidation.conclusive` preserves the distinction for callers.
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

/** Whether the preflight report recommends blocking. */
export function wouldBeBlockedByPreflight(
  report: PreflightReport
): boolean {
  return report.recommendation === 'REJECTED';
}

/** Whether the preflight report carries advisory warnings. */
export function hasAdvisoryWarnings(report: PreflightReport): boolean {
  return report.recommendation === 'RISKY';
}
