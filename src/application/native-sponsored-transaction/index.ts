/**
 * RAKSA — Native Sponsored Transaction Module (type 0x53)
 *
 * Public surface for the Pharos native sponsored transaction protocol.
 *
 * SCOPE — Phase 2C.2B.1.1, 2C.2B.1.2, 2C.2B.1.3, 2C.2B.2.1, and 2C.2B.2.2
 *   Protocol types, constants, pure static validation, generic canonical RLP
 *   primitives, 0x53 envelope serialization, signing digests, EOA signature
 *   recovery, and local signing / signed-transaction assembly.
 *
 * NOT IN THIS MODULE
 *   - Transaction hashing as a public API   (separately authorised)
 *   - PaymentContext ABI encoding           (later phase)
 *   - Contract payer `willPay`              (later phase)
 *   - Any RPC or network I/O                (out of scope)
 *   - Transaction broadcasting              (Phase 2C.2C, separately authorised)
 *
 * TYPE COLLISION NOTICE
 *   `PaymentContext` and `NativeSponsoredTransaction` here are distinct from
 *   the Phase 2A `PaymentContext` / `SponsoredTransaction` in `src/types.ts`.
 *   Import from this module for type 0x53 work. `src/index.ts` re-exports this
 *   module under the `nativeSponsored` namespace so the two never shadow each
 *   other.
 */

/* Types */
export type {
  AccessListItem,
  Digest32,
  EthAddress,
  NativeSponsoredTransaction,
  NativeSponsoredTransactionUnsigned,
  PaymentContext,
  RawBytes,
  RlpEncodedBytes,
  SenderSignature,
  SerializationInput,
  SerializationOutput,
  SponsoredCall,
  ValidationError,
  ValidationResult,
  ValidationSeverity,
  YParity,
} from './protocol.js';

/* Constants and error type */
export {
  ADDRESS_BYTE_LENGTH,
  EOA_PAYER_DATA_BYTE_LENGTH,
  SECP256K1_HALF_N,
  SECP256K1_N,
  SIGNATURE_COMPONENT_BYTE_LENGTH,
  STORAGE_KEY_BYTE_LENGTH,
  SerializationError,
  TX_TYPE,
  UINT64_MAX,
  UINT256_MAX,
} from './protocol.js';

/* Static validation */
export {
  hexByteLength,
  isCanonicalHexQuantity,
  isEthAddress,
  isHexString,
  isValidNativeSponsoredTransaction,
  isYParity,
  isZeroAddress,
  parseCanonicalHexQuantity,
  validateAccessList,
  validateNativeSponsoredTransaction,
  validatePayerData,
  validateSenderSignature,
  validateSignatureScalars,
  validateUnsigned,
  validateYParity,
} from './validation.js';

/* Generic canonical RLP primitives (Phase 2C.2B.1.2) */
export {
  RLP_PREFIX,
  RlpEncodingError,
  encodeBytes,
  encodeInteger,
  encodeList,
  toMinimalBytes,
} from './encoding/rlp-primitives.js';

/* 0x53 envelope serialization (Phase 2C.2B.1.3) */
export {
  encodeUnsignedFields,
  serializeNativeSponsoredTransaction,
} from './encoding/envelope.js';

/* Signing digests (Phase 2C.2B.2.1) */
export {
  PAYER_AUTHORIZATION_MAGIC,
  computePayerDigest,
  computeSenderDigest,
} from './digests.js';

/* EOA signature recovery (Phase 2C.2B.2.1) */
export type { EoaPayerSignature, RecoveryErrorCode } from './recovery.js';
export {
  SignatureRecoveryError,
  decodeEoaPayerSignature,
  recoverBoth,
  recoverPayer,
  recoverSender,
  verifyPayerSignature,
  verifySenderSignature,
} from './recovery.js';

/* Local signing and assembly (Phase 2C.2B.2.2) */
export type {
  DigestSigner,
  SignAndAssembleParameters,
  SignedTransactionMetadata,
  SignedTransactionResult,
  SigningErrorCode,
} from './signing.js';
export {
  ContractPayerUnsupportedError,
  SigningError,
  assembleSignedTransaction,
  assertEoaPayerPath,
  computePayerAuthorization,
  computeSenderSignature,
  digestSignerFromAccount,
  recoverPayerFromAuthorization,
  signAndAssemble,
} from './signing.js';
