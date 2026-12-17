/**
 * RAKSA — Native Sponsored Transaction Signing Digests (type 0x53)
 *
 * Builds the two ECDSA signing digests of the Pharos native sponsored
 * transaction:
 *
 *     sender_digest = keccak256( 0x53 ‖ RLP([fields 0..10]) )
 *
 *     payer_digest  = keccak256( 0x53 ‖ 0x00 ‖ RLP([
 *                       chain_id, sender, nonce,
 *                       max_priority_fee_per_gas, max_fee_per_gas, gas_limit
 *                     ]) )
 *
 * Specification baseline:
 *   docs/phase-2c/PHASE_2C_2B_2_0_DIGEST_SPECIFICATION.md  (§1, §2)
 *   docs/phase-2c/PHASE_2C_2B_2_0_SIGNATURE_SECURITY_AUDIT.md  (§4, §9)
 *   docs/phase-2c/PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md (rev 2)  §2
 *
 * ── SCOPE ───────────────────────────────────────────────────────────
 * Pure, synchronous, deterministic functions of their arguments. This module
 * hashes and does nothing else:
 *
 *   - it does NOT recover, verify, sign, or compare addresses;
 *   - it does NOT serialize a transaction envelope;
 *   - it does NOT produce a transaction hash;
 *   - it performs no I/O and has no hidden network activity.
 *
 * Recovery lives in `recovery.ts`. The split is deliberate: digest
 * construction is synchronous, while `viem`'s `recoverAddress` is `async`.
 * Keeping them apart stops the async dependency from leaking into the pure
 * hashing layer.
 *
 * ── NO DUPLICATE ENCODING ───────────────────────────────────────────
 * The sender digest reuses `encodeUnsignedFields` (Phase 2C.2B.1.3) verbatim.
 * The 11-field RLP list is defined in exactly one place. If that function and
 * the sender digest ever disagree, the sender digest is wrong by definition.
 *
 * The payer digest uses a SIX-field list that has no counterpart in the
 * envelope: the envelope has no `sender` field, so the 6-field list cannot be
 * a slice of the 11-field list. It is built here, positionally, from a single
 * literal array. It is NOT derived from `PaymentContext`, whose ABI field
 * order differs (see `protocol.ts` §PaymentContext).
 *
 * ── ORDERING IS NON-COMMUTATIVE ─────────────────────────────────────
 * `payer_digest` binds the recovered sender address, which is not a payload
 * field. Therefore `computePayerDigest` takes `sender` as an EXPLICIT
 * parameter and cannot be called before sender recovery:
 *
 *     computeSenderDigest(tx) → recover sender → computePayerDigest(tx, sender)
 *
 * ── EOA ONLY ────────────────────────────────────────────────────────
 * `computePayerDigest` is the EOA payer digest. A contract payer does not use
 * it: a contract authorizes through `ISponsor.willPay(PaymentContext)`, an
 * executed call with state, not through an ECDSA digest. Which path applies is
 * decided by the payer account code — contextual state that is NOT available
 * here and MUST NOT be inferred from `payerData`.
 *
 * ── WHAT A MATCHING DIGEST PROVES ───────────────────────────────────
 * Nothing about authenticity. Reproducing the published fixture proves the
 * digest FORMULA and the encoding are right. It does not prove that Atlantic
 * Testnet accepts type 0x53, that the deployed registry settles, or that any
 * signature is genuine for any account.
 */

import { keccak256 } from 'viem';

import type {
  Digest32,
  EthAddress,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
  RlpEncodedBytes,
} from './protocol.js';
import { SerializationError, TX_TYPE } from './protocol.js';
import { isEthAddress, validateUnsigned } from './validation.js';
import { encodeBytes, encodeInteger, encodeList } from './encoding/rlp-primitives.js';
import { encodeUnsignedFields } from './encoding/envelope.js';

/* ────────────────────────────────────────────────────────────────────
 * Domain separation constants
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Domain-separation byte used ONLY in the EOA payer digest preimage.
 *
 * It is never a payload field and never appears in `payerData`. Its purpose is
 * structural: the sender preimage is `0x53 ‖ <RLP list>`, whose third byte is
 * always a list prefix (`>= 0xc0`), whereas the payer preimage is
 * `0x53 ‖ 0x00 ‖ <RLP list>`, whose third byte is always `0x00`. The two
 * preimage families therefore cannot collide for ANY field values.
 */
export const PAYER_AUTHORIZATION_MAGIC = 0x00 as const;

/** The EIP-2718 type byte as a hex fragment, derived from `TX_TYPE`. */
const TYPE_BYTE_HEX = TX_TYPE.toString(16).padStart(2, '0');

/** The magic byte as a hex fragment, derived from the constant above. */
const MAGIC_HEX = PAYER_AUTHORIZATION_MAGIC.toString(16).padStart(2, '0');

/* ────────────────────────────────────────────────────────────────────
 * Internal helpers
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Reject a transaction whose static validation produced any `error` finding.
 *
 * Mirrors the error surface of `encoding/envelope.ts` so both layers fail the
 * same way: a `SerializationError` carrying the structured findings as cause.
 * Warnings never block — they exist for checks a static pass cannot decide.
 */
function assertValidUnsigned(transaction: unknown, operation: string): void {
  const result = validateUnsigned(transaction);
  if (result.valid) return;

  const blocking = result.errors.filter((finding) => finding.severity === 'error');
  const summary = blocking
    .map((finding) => `${finding.code}(${finding.field})`)
    .join(', ');
  throw new SerializationError(
    operation,
    `transaction failed static validation: ${summary}`,
    result,
  );
}

/**
 * Validate and canonicalise a sender address.
 *
 * RLP encodes BYTES, so hex casing carries no information: a checksummed,
 * lowercase, or all-uppercase spelling of the same address yields an identical
 * digest. Normalising to lowercase anyway keeps this module's output
 * deterministic and stops casing from ever reaching a comparison.
 *
 * @throws {SerializationError} when `sender` is not a 20-byte hex address.
 */
function normalizeSender(sender: unknown, operation: string): EthAddress {
  if (!isEthAddress(sender)) {
    throw new SerializationError(
      operation,
      'sender must be a 0x-prefixed, 20-byte hex address',
    );
  }
  return sender.toLowerCase() as EthAddress;
}

/**
 * `keccak256(0x ‖ prefixHex ‖ bodyHex)`.
 *
 * The preimage is assembled by raw concatenation. It is deliberately NOT
 * wrapped in RLP: `0x53` is an EIP-2718 envelope byte, not an RLP item, and
 * the magic byte is a literal domain separator. Routing either through an RLP
 * encoder would produce a different — and wrong — digest.
 */
function keccakOfPreimage(prefixHex: string, bodyHex: string): Digest32 {
  return keccak256(`0x${prefixHex}${bodyHex}` as RawBytes);
}

/* ────────────────────────────────────────────────────────────────────
 * Public API
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Compute `sender_digest`.
 *
 *     keccak256( 0x53 ‖ RLP([
 *       chain_id, nonce,
 *       max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
 *       to, value, data, access_list,
 *       payer, payer_data
 *     ]) )
 *
 * The sender commits to the ENTIRE unsigned payload, including `payer` and
 * `payer_data`. That is what makes payer substitution and `payerData`
 * substitution detectable: either change invalidates the sender signature.
 *
 * Fields 11..13 (`y_parity`, `r`, `s`) are excluded — they ARE the signature
 * over this digest.
 *
 * The 11-field list is produced by `encodeUnsignedFields`, so this function
 * adds only the type byte and the hash. No field list is re-derived here.
 *
 * @throws {SerializationError} when the unsigned payload fails validation.
 */
export function computeSenderDigest(
  transaction: NativeSponsoredTransactionUnsigned,
): Digest32 {
  const unsignedList: RlpEncodedBytes = encodeUnsignedFields(transaction);
  return keccakOfPreimage(TYPE_BYTE_HEX, unsignedList.slice(2));
}

/**
 * Compute the EOA `payer_digest`.
 *
 *     keccak256( 0x53 ‖ 0x00 ‖ RLP([
 *       chain_id, sender, nonce,
 *       max_priority_fee_per_gas, max_fee_per_gas, gas_limit
 *     ]) )
 *
 * Field order is taken from the protocol specification and is a literal array
 * below — never from an object's key order and never from `PaymentContext`,
 * whose ABI order places `gasLimit` before the two fee fields while the RLP
 * digest places the fee fields before `gasLimit`.
 *
 * The payer deliberately binds only these six fields. It does NOT bind `to`,
 * `value`, `data`, `access_list`, `payer`, or `payer_data`, so one payer
 * authorization can cover different calls for the same
 * `(chain, sender, nonce, fees, gasLimit)` tuple. That asymmetry is by design:
 * the payer bounds the MONEY, the sender bounds the ACTION, and every
 * alternative call needs a fresh sender signature.
 *
 * `sender` is an explicit parameter because it is recovered from the sender
 * signature and is not a payload field.
 *
 * @param transaction The unsigned payload (validated).
 * @param sender The RECOVERED sender address, 20 bytes, any hex casing.
 * @throws {SerializationError} on an invalid payload or a malformed address.
 */
export function computePayerDigest(
  transaction: NativeSponsoredTransactionUnsigned,
  sender: EthAddress,
): Digest32 {
  const normalizedSender = normalizeSender(sender, 'computePayerDigest');
  assertValidUnsigned(transaction, 'computePayerDigest');

  // Positional, literal, six fields. Order is protocol, not incidental.
  const items: RlpEncodedBytes[] = [
    /* 0 */ encodeInteger(transaction.chainId),
    /* 1 */ encodeBytes(normalizedSender),
    /* 2 */ encodeInteger(transaction.nonce),
    /* 3 */ encodeInteger(transaction.maxPriorityFeePerGas),
    /* 4 */ encodeInteger(transaction.maxFeePerGas),
    /* 5 */ encodeInteger(transaction.gasLimit),
  ];

  const payerList = encodeList(items);
  return keccakOfPreimage(`${TYPE_BYTE_HEX}${MAGIC_HEX}`, payerList.slice(2));
}
