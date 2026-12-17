/**
 * RAKSA — Static Validation for Native Sponsored Transactions
 *
 * Pure, side-effect-free validation of the type 0x53 payload against the
 * constraints that can be decided from the input alone.
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_1_IMPLEMENTATION_SPECIFICATION.md (revision 2), Part 7.1
 *
 * ── SCOPE BOUNDARY (enforced by design) ─────────────────────────────
 * Every function in this module is a pure function of its arguments.
 * No function accepts a provider, RPC URL, network client, block context,
 * or account-state reader, and none performs I/O.
 *
 * The following are CONTEXTUAL checks and are deliberately NOT implemented
 * here; they belong to later phases:
 *   - whether `chainId` equals the connected network's chain id
 *   - whether `nonce` is the sender's next available nonce
 *   - whether `maxFeePerGas` covers the block base fee
 *   - whether `gasLimit` is within the block gas limit
 *   - whether the payer has code (and therefore which authorization kind applies)
 *   - SponsorRegistry funding, water level, pending withdrawals, max_gasprice
 *   - whether the sender's balance covers `value`
 *
 * ── WHAT THIS MODULE DOES NOT CLAIM ─────────────────────────────────
 * Range checks on `r` and `s` do NOT establish signature authenticity.
 * A signature can satisfy every range and low-s constraint and still be
 * invalid for a given digest and account. Cryptographic verification
 * requires ECDSA recovery against the signing digest, which is out of scope
 * for this phase.
 */

import type {
  AccessListItem,
  EthAddress,
  NativeSponsoredTransaction,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
  SenderSignature,
  ValidationError,
  ValidationResult,
  YParity,
} from './protocol.js';
import {
  ADDRESS_BYTE_LENGTH,
  EOA_PAYER_DATA_BYTE_LENGTH,
  SECP256K1_HALF_N,
  SECP256K1_N,
  SIGNATURE_COMPONENT_BYTE_LENGTH,
  STORAGE_KEY_BYTE_LENGTH,
  UINT64_MAX,
  UINT256_MAX,
} from './protocol.js';

/* ────────────────────────────────────────────────────────────────────
 * Result helpers
 * ──────────────────────────────────────────────────────────────────── */

/** Build a `ValidationResult`; `valid` is true only when no error is present. */
function toResult(errors: readonly ValidationError[]): ValidationResult {
  return {
    valid: errors.every((e) => e.severity !== 'error'),
    errors,
  };
}

function err(
  code: string,
  field: string,
  message: string,
  actual?: ValidationError['actual'],
): ValidationError {
  return { code, field, message, severity: 'error', actual };
}

function warn(
  code: string,
  field: string,
  message: string,
  actual?: ValidationError['actual'],
): ValidationError {
  return { code, field, message, severity: 'warning', actual };
}

/* ────────────────────────────────────────────────────────────────────
 * Hex and address primitives
 * ──────────────────────────────────────────────────────────────────── */

const HEX_BODY = /^[0-9a-fA-F]*$/;
const ADDRESS_BODY = /^[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/** True when `value` is a `0x`-prefixed hex string with an even digit count. */
export function isHexString(value: unknown): value is RawBytes {
  if (typeof value !== 'string') return false;
  if (!value.startsWith('0x')) return false;
  const body = value.slice(2);
  return body.length % 2 === 0 && HEX_BODY.test(body);
}

/** Byte length of a well-formed hex string; `-1` when malformed. */
export function hexByteLength(value: unknown): number {
  return isHexString(value) ? (value.length - 2) / 2 : -1;
}

/** True when `value` is exactly 20 bytes of valid hex. */
export function isEthAddress(value: unknown): value is EthAddress {
  if (typeof value !== 'string') return false;
  if (!value.startsWith('0x')) return false;
  return ADDRESS_BODY.test(value.slice(2));
}

/** True when `value` is the all-zero address. */
export function isZeroAddress(value: unknown): boolean {
  return typeof value === 'string' && value.toLowerCase() === ZERO_ADDRESS;
}

/** True when `value` is the literal 0 or 1. */
export function isYParity(value: unknown): value is YParity {
  return value === 0 || value === 1;
}

/**
 * True when `value` is a canonical hex quantity.
 *
 * Canonical means: `0x0` for zero, otherwise no leading zero nibble.
 * `0x00`, `0x01`, and `0x0001` are all non-canonical and return false.
 *
 * This mirrors the protocol rule that integer zero encodes as the empty byte
 * string and that integers carry no leading zero bytes. It is used to reject
 * non-minimal integer representations when reading hex quantities.
 */
export function isCanonicalHexQuantity(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (!value.startsWith('0x')) return false;
  const body = value.slice(2);
  if (body.length === 0) return false;
  if (!HEX_BODY.test(body)) return false;
  if (body.length > 1 && body.startsWith('0')) return false;
  return true;
}

/**
 * Parse a canonical hex quantity to `bigint`.
 *
 * Throws on malformed or non-canonical input rather than silently coercing.
 * Use `isCanonicalHexQuantity` when a boolean answer is wanted instead.
 */
export function parseCanonicalHexQuantity(value: unknown): bigint {
  if (!isCanonicalHexQuantity(value)) {
    throw new Error(
      `Not a canonical hex quantity: ${typeof value === 'string' ? value : typeof value}`,
    );
  }
  return BigInt(value as string);
}

/* ────────────────────────────────────────────────────────────────────
 * Integer range validation
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Validate an unsigned integer field.
 *
 * Rejects non-`bigint` values outright. A JavaScript `number` is never
 * accepted or coerced, because uint64 values above 2^53 cannot be
 * represented exactly.
 */
function validateUint(
  value: unknown,
  field: string,
  max: bigint,
  maxLabel: string,
): ValidationError[] {
  if (typeof value !== 'bigint') {
    return [
      err(
        'INTEGER_NOT_BIGINT',
        field,
        `${field} must be a bigint; received ${value === null ? 'null' : typeof value}`,
        typeof value,
      ),
    ];
  }
  if (value < 0n) {
    return [err('INTEGER_NEGATIVE', field, `${field} must be non-negative`, value.toString())];
  }
  if (value > max) {
    return [
      err(
        'INTEGER_OUT_OF_RANGE',
        field,
        `${field} must not exceed ${maxLabel}`,
        value.toString(),
      ),
    ];
  }
  return [];
}

/* ────────────────────────────────────────────────────────────────────
 * Signature validation
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Validate a signature component (`r` or `s`) as a raw 32-byte value.
 *
 * Checks width and hex form only; numeric range checks are separate so the
 * caller can apply the correct bound for each component.
 */
function validateSignatureComponentBytes(
  value: unknown,
  field: string,
): ValidationError[] {
  if (!isHexString(value)) {
    return [err('SIGNATURE_COMPONENT_MALFORMED', field, `${field} must be a 0x-prefixed hex string with an even digit count`)];
  }
  const byteLength = hexByteLength(value);
  if (byteLength !== SIGNATURE_COMPONENT_BYTE_LENGTH) {
    return [
      err(
        'SIGNATURE_COMPONENT_LENGTH',
        field,
        `${field} must be exactly ${SIGNATURE_COMPONENT_BYTE_LENGTH} bytes`,
        byteLength,
      ),
    ];
  }
  return [];
}

/**
 * Check `y_parity`.
 *
 * `y_parity` must be exactly 0 or 1. The secp256k1 curve-order bound does NOT
 * apply to this field — it is a recovery bit, not a scalar.
 *
 * Internal array-returning form, used for composition.
 */
function checkYParity(value: unknown): ValidationError[] {
  if (!isYParity(value)) {
    return [
      err(
        'YPARITY_INVALID',
        'senderSignature.yParity',
        'yParity must be exactly 0 or 1 (never 27/28)',
        typeof value === 'number' ? value : typeof value,
      ),
    ];
  }
  return [];
}

/**
 * Validate `y_parity`.
 *
 * Public form. See `checkYParity` for the rule; this wraps it in the shared
 * `ValidationResult` shape used by every validator in this module.
 */
export function validateYParity(value: unknown): ValidationResult {
  return toResult(checkYParity(value));
}

/**
 * Check a signature's `r` and `s` values.
 *
 * Enforces, per the protocol's EIP-1559 signature rules:
 *   - `0 < r < n`
 *   - `0 < s < n`
 *   - `s <= n/2`  (EIP-2 low-s)
 *
 * This is a range check only. It does NOT verify that the signature is
 * cryptographically valid for any digest or account.
 *
 * Internal array-returning form, used for composition.
 */
function checkSignatureScalars(
  r: unknown,
  s: unknown,
  fieldPrefix = 'senderSignature',
): ValidationError[] {
  const findings: ValidationError[] = [];

  for (const [label, value] of [
    ['r', r],
    ['s', s],
  ] as const) {
    const field = `${fieldPrefix}.${label}`;
    const shape = validateSignatureComponentBytes(value, field);
    findings.push(...shape);
    if (shape.length > 0) continue;

    const scalar = BigInt(value as string);
    if (scalar === 0n) {
      findings.push(
        err('SIGNATURE_SCALAR_ZERO', field, `${label} must be greater than zero`, '0'),
      );
    } else if (scalar >= SECP256K1_N) {
      findings.push(
        err(
          'SIGNATURE_SCALAR_OUT_OF_RANGE',
          field,
          `${label} must be less than the secp256k1 curve order`,
          scalar.toString(),
        ),
      );
    } else if (label === 's' && scalar > SECP256K1_HALF_N) {
      findings.push(
        err(
          'SIGNATURE_HIGH_S',
          field,
          's must satisfy the EIP-2 low-s constraint (s <= n/2)',
          scalar.toString(),
        ),
      );
    }
  }

  return findings;
}

/**
 * Validate a signature's `r` and `s` values.
 *
 * Public form. See `checkSignatureScalars` for the rules; this wraps them in
 * the shared `ValidationResult` shape.
 */
export function validateSignatureScalars(
  r: unknown,
  s: unknown,
  fieldPrefix = 'senderSignature',
): ValidationResult {
  return toResult(checkSignatureScalars(r, s, fieldPrefix));
}

/**
 * Validate the complete sender signature block (fields 11..13).
 *
 * Combines `y_parity`, `r`, and `s` checks. Range validity does not imply
 * authenticity; see the module header.
 */
export function validateSenderSignature(signature: unknown): ValidationResult {
  if (typeof signature !== 'object' || signature === null) {
    return toResult([
      err('SIGNATURE_MISSING', 'senderSignature', 'senderSignature must be an object'),
    ]);
  }
  const sig = signature as Partial<SenderSignature>;
  const findings: ValidationError[] = [
    ...checkYParity(sig.yParity),
    ...checkSignatureScalars(sig.r, sig.s),
  ];
  return toResult(findings);
}

/* ────────────────────────────────────────────────────────────────────
 * Access list validation
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Validate an EIP-2930 access list.
 *
 * Each entry must carry a 20-byte address and an array of exactly-32-byte
 * storage keys. An empty list is valid.
 */
export function validateAccessList(accessList: unknown): ValidationResult {
  if (!Array.isArray(accessList)) {
    return toResult([
      err('ACCESS_LIST_NOT_ARRAY', 'accessList', 'accessList must be an array'),
    ]);
  }

  const findings: ValidationError[] = [];

  accessList.forEach((entry: unknown, index: number) => {
    const base = `accessList[${index}]`;
    if (typeof entry !== 'object' || entry === null) {
      findings.push(err('ACCESS_LIST_ENTRY_INVALID', base, `${base} must be an object`));
      return;
    }
    const item = entry as Partial<AccessListItem>;

    if (!isEthAddress(item.address)) {
      findings.push(
        err(
          'ACCESS_LIST_ADDRESS_INVALID',
          `${base}.address`,
          `${base}.address must be a 20-byte hex address`,
        ),
      );
    }

    if (!Array.isArray(item.storageKeys)) {
      findings.push(
        err(
          'ACCESS_LIST_KEYS_NOT_ARRAY',
          `${base}.storageKeys`,
          `${base}.storageKeys must be an array`,
        ),
      );
      return;
    }

    item.storageKeys.forEach((key: unknown, keyIndex: number) => {
      const keyField = `${base}.storageKeys[${keyIndex}]`;
      if (!isHexString(key)) {
        findings.push(
          err(
            'ACCESS_LIST_KEY_MALFORMED',
            keyField,
            `${keyField} must be a 0x-prefixed hex string with an even digit count`,
          ),
        );
        return;
      }
      const byteLength = hexByteLength(key);
      if (byteLength !== STORAGE_KEY_BYTE_LENGTH) {
        findings.push(
          err(
            'ACCESS_LIST_KEY_LENGTH',
            keyField,
            `${keyField} must be exactly ${STORAGE_KEY_BYTE_LENGTH} bytes`,
            byteLength,
          ),
        );
      }
    });
  });

  return toResult(findings);
}

/* ────────────────────────────────────────────────────────────────────
 * Payer data validation
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Validate the byte structure of `payer_data` (field 10).
 *
 * Only two things can be asserted statically:
 *   1. It must be well-formed hex (an error if not).
 *   2. If it is exactly 65 bytes, its shape is *consistent with* an EOA
 *      signature (`r ‖ s ‖ y_parity`).
 *
 * Point 2 produces a WARNING, never an error. Whether `payer_data` must be an
 * EOA signature depends on whether the payer account has code, which is
 * contextual state unavailable here. A 65-byte blob that fails signature
 * constraints is perfectly valid as contract-specific authorization data.
 * Inferring the authorization kind from this field alone would be a protocol
 * error, so this function deliberately does not do so.
 */
export function validatePayerData(payerData: unknown): ValidationResult {
  if (!isHexString(payerData)) {
    return toResult([
      err(
        'PAYER_DATA_MALFORMED',
        'payerData',
        'payerData must be a 0x-prefixed hex string with an even digit count',
      ),
    ]);
  }

  const byteLength = hexByteLength(payerData);
  if (byteLength !== EOA_PAYER_DATA_BYTE_LENGTH) {
    // Not EOA-shaped. This is legitimate for a contract payer and for the
    // empty case, so it is not an error and needs no warning.
    return toResult([]);
  }

  const body = payerData.slice(2);
  const r = `0x${body.slice(0, 64)}`;
  const s = `0x${body.slice(64, 128)}`;
  const yParityByte = body.slice(128, 130);

  const findings: ValidationError[] = [];
  const scalarFindings = checkSignatureScalars(r, s, 'payerData');

  for (const finding of scalarFindings) {
    findings.push(
      warn(
        'PAYER_DATA_EOA_SHAPE',
        finding.field,
        `payerData is 65 bytes but does not satisfy the EOA signature constraints (${finding.message}). ` +
          'This is only valid if the payer account has code (contract authorization).',
        finding.actual,
      ),
    );
  }

  if (yParityByte !== '00' && yParityByte !== '01') {
    findings.push(
      warn(
        'PAYER_DATA_EOA_YPARITY',
        'payerData.yParity',
        'payerData is 65 bytes but its trailing y_parity byte is not 0x00 or 0x01. ' +
          'This is only valid if the payer account has code (contract authorization).',
        yParityByte,
      ),
    );
  }

  return toResult(findings);
}

/* ────────────────────────────────────────────────────────────────────
 * Unsigned payload validation (fields 0..10)
 * ──────────────────────────────────────────────────────────────────── */

/** Validate fields 0..10 — the portion covered by `sender_digest`. */
export function validateUnsigned(transaction: unknown): ValidationResult {
  if (typeof transaction !== 'object' || transaction === null) {
    return toResult([
      err('TRANSACTION_MISSING', 'transaction', 'transaction must be an object'),
    ]);
  }

  const tx = transaction as Partial<NativeSponsoredTransactionUnsigned>;
  const findings: ValidationError[] = [];

  // Fields 0..4: uint64 scalars.
  findings.push(...validateUint(tx.chainId, 'chainId', UINT64_MAX, '2^64-1'));
  findings.push(...validateUint(tx.nonce, 'nonce', UINT64_MAX, '2^64-1'));
  findings.push(
    ...validateUint(
      tx.maxPriorityFeePerGas,
      'maxPriorityFeePerGas',
      UINT64_MAX,
      '2^64-1',
    ),
  );
  findings.push(...validateUint(tx.maxFeePerGas, 'maxFeePerGas', UINT64_MAX, '2^64-1'));
  findings.push(...validateUint(tx.gasLimit, 'gasLimit', UINT64_MAX, '2^64-1'));

  // Field 6: uint256.
  findings.push(...validateUint(tx.value, 'value', UINT256_MAX, '2^256-1'));

  // Field 5: `to` — null means contract creation; otherwise a 20-byte address.
  if (tx.to === undefined) {
    findings.push(
      err(
        'TO_UNDEFINED',
        'to',
        'to must be a 20-byte address or null for contract creation; undefined is ambiguous',
      ),
    );
  } else if (tx.to !== null && !isEthAddress(tx.to)) {
    findings.push(
      err('TO_INVALID', 'to', 'to must be a 20-byte hex address or null'),
    );
  }

  // Fee inequality.
  if (typeof tx.maxFeePerGas === 'bigint' && typeof tx.maxPriorityFeePerGas === 'bigint') {
    if (tx.maxFeePerGas < tx.maxPriorityFeePerGas) {
      findings.push(
        err(
          'FEE_ORDERING',
          'maxFeePerGas',
          'maxFeePerGas must be greater than or equal to maxPriorityFeePerGas',
          `${tx.maxFeePerGas.toString()} < ${tx.maxPriorityFeePerGas.toString()}`,
        ),
      );
    }
  }

  // Gas limit positivity.
  if (typeof tx.gasLimit === 'bigint' && tx.gasLimit <= 0n) {
    findings.push(
      err('GAS_LIMIT_NOT_POSITIVE', 'gasLimit', 'gasLimit must be greater than zero'),
    );
  }

  // Field 7: data.
  if (!isHexString(tx.data)) {
    findings.push(
      err(
        'DATA_MALFORMED',
        'data',
        'data must be a 0x-prefixed hex string with an even digit count',
      ),
    );
  }

  // Field 8: access list.
  findings.push(...validateAccessList(tx.accessList).errors);

  // Field 9: payer.
  if (!isEthAddress(tx.payer)) {
    findings.push(
      err('PAYER_INVALID', 'payer', 'payer must be a 20-byte hex address'),
    );
  } else if (isZeroAddress(tx.payer)) {
    findings.push(
      err('PAYER_ZERO_ADDRESS', 'payer', 'payer must not be the zero address'),
    );
  }

  // Field 10: payerData.
  findings.push(...validatePayerData(tx.payerData).errors);

  return toResult(findings);
}

/* ────────────────────────────────────────────────────────────────────
 * Full transaction validation (fields 0..13)
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Validate a complete signed native sponsored transaction.
 *
 * Performs every static check in this module and returns all findings.
 * Findings are ordered: unsigned payload first (field order 0..10), then the
 * sender signature (fields 11..13).
 *
 * `valid` is true only when no finding has severity `error`. Warnings are
 * advisory and never block serialization.
 *
 * This function does not, and cannot, establish: signature authenticity,
 * chain/network agreement, nonce availability, fee sufficiency against the
 * base fee, block gas-limit compliance, payer authorization kind, or sponsor
 * funding eligibility. See the module header.
 */
export function validateNativeSponsoredTransaction(
  transaction: unknown,
): ValidationResult {
  if (typeof transaction !== 'object' || transaction === null) {
    return toResult([
      err('TRANSACTION_MISSING', 'transaction', 'transaction must be an object'),
    ]);
  }

  const tx = transaction as Partial<NativeSponsoredTransaction>;

  return toResult([
    ...validateUnsigned(tx).errors,
    ...validateSenderSignature(tx.senderSignature).errors,
  ]);
}

/**
 * Convenience predicate over `validateNativeSponsoredTransaction`.
 *
 * Returns `true` only when the transaction has no `error`-severity findings.
 */
export function isValidNativeSponsoredTransaction(transaction: unknown): boolean {
  return validateNativeSponsoredTransaction(transaction).valid;
}
