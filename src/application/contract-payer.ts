/**
 * RAKSA contract-payer path.
 *
 * Contract sponsors have no private key and authorize payment on-chain via
 * `willPay(PaymentContext)`. Only the sender signs; the sender signature is
 * always verified by recovery before a result is returned. This path never
 * signs with an unprovided key, reads a key from the environment, or performs I/O.
 */

import type {
  DigestSigner,
  EthAddress,
  NativeSponsoredTransaction,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
  SenderSignature,
} from './native-sponsored-transaction/index.js';
import {
  computeSenderSignature,
  isEthAddress,
  isHexString,
  isZeroAddress,
  recoverSender,
  serializeNativeSponsoredTransaction,
} from './native-sponsored-transaction/index.js';

// Shared immutability walk. `immutability.ts` is a leaf module, so this adds no
// import cycle.
import { deepFreeze } from './pharos-0x53/immutability.js';

/** Raised when the contract-payer path is used for an EOA payer, or vice versa. */
export class PayerKindMismatchError extends Error {
  readonly expected: PayerKind;
  readonly actual: PayerKind;

  constructor(expected: PayerKind, actual: PayerKind, operation: string) {
    super(
      `${operation}: expected a ${expected} payer but the account was classified as ${actual}. ` +
        (expected === 'contract'
          ? 'Use signContractPayerTransaction only when the payer account has code.'
          : 'Use the EOA payer path in signing.ts for an account with no code.'),
    );
    this.name = 'PayerKindMismatchError';
    this.expected = expected;
    this.actual = actual;
  }
}

/** Raised when a payer address is missing, malformed, or the zero address. */
export class InvalidPayerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPayerError';
  }
}

/** Whether the gas payer is a deployed contract or an externally owned account. */
export type PayerKind = 'contract' | 'eoa';

/**
 * Classify a payer from its account code.
 *
 * The node itself decides the authorization kind by asking exactly this
 * question, so callers should pass the `eth_getCode` result rather than guess.
 * A missing or malformed code value is an error: inferring the kind from
 * `payerData` alone is explicitly forbidden by the protocol docs.
 *
 * `0x` and `0x0` both mean "no code" — JSON-RPC clients differ on whether they
 * render an empty byte string as `0x` or as a single zero nibble, so both are
 * treated as an EOA rather than as malformed input.
 */
export function classifyPayerKind(code: string): PayerKind {
  if (typeof code !== 'string' || !code.startsWith('0x')) {
    throw new InvalidPayerError(
      'Payer account code must be a 0x-prefixed hex string; refusing to guess the payer kind',
    );
  }

  const body = code.slice(2);

  if (body.length === 0) return 'eoa';
  if (!/^[0-9a-fA-F]+$/.test(body)) {
    throw new InvalidPayerError('Payer account code is not valid hex');
  }

  // An all-zero body (including the single-nibble `0x0`) is an empty account.
  if (/^0+$/.test(body)) return 'eoa';

  if (body.length % 2 !== 0) {
    throw new InvalidPayerError('Payer account code has an odd hex length');
  }

  return 'contract';
}

/** Parameters for {@link signContractPayerTransaction}. */
export interface ContractPayerSignParameters {
  /** Fields 0..10. `payerData` is overridden by `payerData` below. */
  readonly transaction: NativeSponsoredTransactionUnsigned;
  /** Local account that signs the sender digest. The ONLY signer involved. */
  readonly senderSigner: DigestSigner;
  /**
   * Result of classifying the payer's account code. Must be `'contract'`.
   * Required explicitly so a caller cannot accidentally reach this path for an
   * EOA payer.
   */
  readonly payerKind: PayerKind;
  /**
   * Opaque bytes passed to the sponsor's policy. Usually `0x` for
   * ChallengeSponsor, which ignores it. Defaults to `0x`.
   */
  readonly payerData?: RawBytes;
}

/** A signed contract-payer transaction, verified before it is returned. */
export interface ContractPayerSignedResult {
  readonly transaction: NativeSponsoredTransaction;
  /** `0x53 ‖ RLP([field_0 … field_13])`. */
  readonly serialized: RawBytes;
  /** Always `true`: this function throws unless sender recovery succeeds. */
  readonly verified: true;
  /** Sender recovered from the assembled signature. */
  readonly sender: EthAddress;
  /** The contract payer named in field 9. */
  readonly payer: EthAddress;
  /** Byte length of the serialized envelope. */
  readonly byteLength: number;
  /** The `payerData` actually placed in field 10. */
  readonly payerData: RawBytes;
}

/**
 * Assemble and verify a sponsored transaction whose gas payer is a CONTRACT.
 *
 * Only the sender signs. The payer authorizes on-chain by executing
 * `willPay(PaymentContext)` when the node processes the transaction, so no payer
 * signature is produced or expected here.
 *
 * The returned result is always verified: the sender signature is recovered and
 * compared against the signing account, and the function throws on any
 * mismatch. It never returns an unverified envelope.
 *
 * @throws {PayerKindMismatchError} when `payerKind` is not `'contract'`.
 * @throws {InvalidPayerError} when the payer address is invalid or zero.
 */
export async function signContractPayerTransaction(
  parameters: ContractPayerSignParameters,
): Promise<ContractPayerSignedResult> {
  const { transaction, senderSigner, payerKind } = parameters;

  // 1. Refuse misuse: this path is only for contract payers.
  if (payerKind !== 'contract') {
    throw new PayerKindMismatchError('contract', payerKind, 'signContractPayerTransaction');
  }

  // 2. Validate the payer address. A zero payer is never valid.
  if (!isEthAddress(transaction.payer)) {
    throw new InvalidPayerError('transaction.payer must be a 20-byte hex address');
  }
  if (isZeroAddress(transaction.payer)) {
    throw new InvalidPayerError('transaction.payer must not be the zero address');
  }

  // 3. Validate the opaque payerData blob.
  const payerData = (parameters.payerData ?? transaction.payerData ?? '0x') as RawBytes;
  if (!isHexString(payerData)) {
    throw new InvalidPayerError('payerData must be a 0x-prefixed hex string');
  }

  // 4. Build the unsigned payload with the final payerData. `payerData` is NOT
  //    covered by the payer digest and is signed by the sender below, so the
  //    sender binds it.
  //
  //    Detach from the caller's object graph so the returned result owns its
  //    own `accessList` entries and `storageKeys` arrays.
  const withPayerData: NativeSponsoredTransactionUnsigned = {
    ...detachTransaction(transaction),
    payerData,
  };

  // 5. The sender signs. This is the only signature in the contract-payer flow.
  const senderSignature: SenderSignature = await computeSenderSignature(
    withPayerData,
    senderSigner,
  );

  const signed: NativeSponsoredTransaction = { ...withPayerData, senderSignature };

  // 6. Verify by recovery — fail closed. Reuses the frozen recovery module, so
  //    scalar range, y_parity and high-s checks all still apply.
  const recoveredSender = await recoverSender(signed);

  const expectedSender = normalizeAddress(senderSigner.address);
  if (recoveredSender !== expectedSender) {
    throw new InvalidPayerError(
      `sender signature recovers to ${recoveredSender}, not the signing account ${expectedSender}`,
    );
  }

  // 7. Serialize via the frozen envelope module — no duplicated RLP.
  const serialized = serializeNativeSponsoredTransaction(signed);

  // 8. Seal the result before returning it. Freezing changes property attributes
  //    only, preserving values and object identity. A result that cannot be
  //    sealed is not returned as verified (fail closed).
  const result: ContractPayerSignedResult = {
    transaction: signed,
    serialized,
    verified: true,
    sender: recoveredSender,
    payer: normalizeAddress(transaction.payer) as EthAddress,
    byteLength: (serialized.length - 2) / 2,
    payerData,
  };

  deepFreeze(result, 'contractPayerSignedResult');

  return result;
}

/**
 * Detach a transaction struct from the caller's object graph.
 *
 * Copies the nested mutable structures (`accessList` entries and their
 * `storageKeys` arrays) without changing any value, so canonical encoding is
 * byte-identical to the input.
 */
function detachTransaction(
  transaction: NativeSponsoredTransactionUnsigned,
): NativeSponsoredTransactionUnsigned {
  return {
    ...transaction,
    accessList: transaction.accessList.map((entry) => ({
      address: entry.address,
      storageKeys: entry.storageKeys.slice(),
    })),
  };
}

/** Lowercase an address for stable comparison. */
function normalizeAddress(address: string): EthAddress {
  return (address.startsWith('0x') ? address : `0x${address}`).toLowerCase() as EthAddress;
}

/** The 8-field PaymentContext, as a plain object ready for ABI encoding. */
export interface PaymentContextShape {
  readonly chainId: bigint;
  readonly sender: EthAddress;
  readonly nonce: bigint;
  readonly gasLimit: bigint;
  readonly maxFeePerGas: bigint;
  /**
   * Field 5.
   *
   * Named with the OFFICIAL semantics here. The frozen `protocol.ts` names the
   * same position `maxPriorityFeePerGas`; the ABI type is identical so the wire
   * encoding is unaffected. See `field5-semantics.ts` for the full analysis.
   */
  readonly effectivePriorityFeePerGas: bigint;
  readonly calls: ReadonlyArray<{
    readonly to: EthAddress;
    readonly value: bigint;
    readonly data: RawBytes;
  }>;
  readonly payerData: RawBytes;
}

/**
 * Build the `PaymentContext` the node will construct for this transaction.
 *
 * `sender` is taken from the RECOVERED sender, never from a payload field,
 * because the node derives it from the signature. This mirrors
 * `ChallengeSponsor.willPay`'s `ctx.sender == msg.sender` invariant.
 *
 * Note the field-5 mapping: the envelope's `maxPriorityFeePerGas` (field 2) is
 * placed into the context's `effectivePriorityFeePerGas`. For an EOA sender on
 * Atlantic the node reports the effective priority fee as the signed cap, which
 * is why the official kit performs exactly this mapping.
 *
 * @throws {InvalidPayerError} when the transaction has no single call target.
 */
export function buildPaymentContext(
  transaction: NativeSponsoredTransaction,
  recoveredSender: EthAddress,
): PaymentContextShape {
  if (transaction.to === null) {
    throw new InvalidPayerError(
      'PaymentContext requires a single call target; contract creation is not sponsorable',
    );
  }

  // Fresh containers share no mutable structure with the transaction. Seal the
  // context before return so a consumer cannot repoint the recovered sender.
  const context: PaymentContextShape = {
    chainId: transaction.chainId,
    sender: recoveredSender,
    nonce: transaction.nonce,
    gasLimit: transaction.gasLimit,
    maxFeePerGas: transaction.maxFeePerGas,
    effectivePriorityFeePerGas: transaction.maxPriorityFeePerGas,
    calls: [
      {
        to: transaction.to,
        value: transaction.value,
        data: transaction.data,
      },
    ],
    payerData: transaction.payerData,
  };

  deepFreeze(context, 'paymentContext');

  return context;
}
