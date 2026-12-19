/**
 * RAKSA — Challenge Wallet Signing
 *
 * Production signing path for challenge wallet transactions. All Pharos
 * Atlantic sponsors are contracts, so the correct path is
 * `signContractPayerTransaction`; the EOA-payer path (`signAndAssemble`) is not
 * used here.
 *
 * SECURITY CONTRACT
 *   1. The key comes only from the caller-supplied `EnvSource` (never
 *      `process.env` directly), is validated by `validatePrivateKeyFormat`,
 *      passed to `privateKeyToAccount`, adapted via `digestSignerFromAccount`,
 *      and the local reference is dropped.
 *   2. No function returns, logs, serialises, or embeds key material; results
 *      contain only public addresses, signatures, and serialized bytes.
 *   3. Signing is local and offline: no network I/O, no RPC, no broadcast.
 *      Signing is a separate explicit action from preflight.
 *
 * JavaScript strings cannot be zeroised, so the key transiently exists on the
 * heap during derivation; what is guaranteed is that no key value escapes into
 * any returned value.
 */

import { privateKeyToAccount } from 'viem/accounts';

import type {
  DigestSigner,
  EthAddress,
  NativeSponsoredTransactionUnsigned,
  RawBytes,
} from '../native-sponsored-transaction/index.js';
import { digestSignerFromAccount } from '../native-sponsored-transaction/index.js';

import type { ContractPayerSignedResult, PayerKind } from '../contract-payer.js';
import { signContractPayerTransaction } from '../contract-payer.js';

/*
 * The transaction hash comes from the frozen hashing module, so there is exactly
 * one definition of "the hash of this envelope". That module imports only the
 * canonical encoder and the keccak primitive, so this adds no cycle.
 */
import { computeTransactionHash } from '../pharos-0x53/transaction-hash.js';

import type { ChallengeWalletRole, EnvSource } from './config.js';
import {
  CHALLENGE_WALLET_ROLE_META,
  ChallengeWalletConfigError,
  normalizeAddress,
  validatePrivateKeyFormat,
} from './config.js';

export type ChallengeWalletSignerErrorCode =
  /** The role's private-key env var is absent or empty. */
  | 'MISSING_PRIVATE_KEY'
  /** The env var holds a public address, not a key. Signing is impossible. */
  | 'PUBLIC_ONLY_CONFIGURATION'
  /** The key is present but malformed, zero, or out of range. */
  | 'INVALID_PRIVATE_KEY'
  /** The derived account could not be adapted to a signer. */
  | 'SIGNER_UNAVAILABLE';

/**
 * A signing failure.
 *
 * Like `ChallengeWalletConfigError`, the message names the ENV VAR and a reason
 * code. It never contains a key value, a key fragment, or a key length.
 */
export class ChallengeWalletSignerError extends Error {
  readonly code: ChallengeWalletSignerErrorCode;
  readonly role: ChallengeWalletRole | undefined;

  constructor(
    code: ChallengeWalletSignerErrorCode,
    message: string,
    role?: ChallengeWalletRole,
  ) {
    super(message);
    this.name = 'ChallengeWalletSignerError';
    this.code = code;
    this.role = role;
    Object.setPrototypeOf(this, ChallengeWalletSignerError.prototype);
  }
}

/**
 * A signer bound to one challenge role.
 *
 * `signer` is a `DigestSigner`: it can sign a 32-byte digest and reports the
 * address it controls. It exposes no key, and there is no accessor that returns
 * one — the type has exactly two members (`address`, `sign`).
 */
export interface RoleSigner {
  readonly role: ChallengeWalletRole;
  /** EIP-55 address this signer controls. Public, non-secret. */
  readonly address: EthAddress;
  /** The env var the key came from. A NAME, never a value. */
  readonly envVar: string;
  /** The local signer. Holds the key internally; exposes only `address`/`sign`. */
  readonly signer: DigestSigner;
}

/**
 * Build a signer for one challenge role from an environment.
 *
 * @throws {ChallengeWalletSignerError} `MISSING_PRIVATE_KEY` when the env var
 *   is unset, `PUBLIC_ONLY_CONFIGURATION` when only a public address is present,
 *   `INVALID_PRIVATE_KEY` when the key is malformed/zero/out-of-range.
 */
export function roleSignerFromEnv(
  env: EnvSource,
  role: ChallengeWalletRole,
): RoleSigner {
  const meta = CHALLENGE_WALLET_ROLE_META[role];
  const raw = env[meta.privateKeyEnvVar];
  const key = typeof raw === 'string' ? raw.trim() : '';

  if (key.length === 0) {
    /*
     * Distinguish "no key and no address" from "a public address is configured,
     * so read-only verification works but signing is impossible". The second is
     * a real deployment state (the key-free mode `config.ts` supports) and must
     * not be reported as a malformed key.
     */
    const addressOnly = env[meta.addressEnvVar];
    if (typeof addressOnly === 'string' && addressOnly.trim().length > 0) {
      throw new ChallengeWalletSignerError(
        'PUBLIC_ONLY_CONFIGURATION',
        `${meta.privateKeyEnvVar} is not set; only ${meta.addressEnvVar} is configured, ` +
          'so this role can be verified but not signed for',
        role,
      );
    }
    throw new ChallengeWalletSignerError(
      'MISSING_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} is not set, so role ${role} cannot sign`,
      role,
    );
  }

  /* Reuse the existing validator: it owns the scalar-range rules and its errors
   * name only the env var. Wrapping keeps the error type consistent here. */
  let validated: string;
  try {
    validated = validatePrivateKeyFormat(key, role);
  } catch (error) {
    if (error instanceof ChallengeWalletConfigError) {
      throw new ChallengeWalletSignerError('INVALID_PRIVATE_KEY', error.message, role);
    }
    throw new ChallengeWalletSignerError(
      'INVALID_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} could not be validated`,
      role,
    );
  }

  let signer: DigestSigner;
  let address: EthAddress;
  try {
    /* Pure derivation + adaptation. `validated` is not stored anywhere. */
    const account = privateKeyToAccount(validated as `0x${string}`);
    signer = digestSignerFromAccount(account);
    address = normalizeAddress(signer.address);
  } catch {
    /*
     * Deliberately swallows the original error. A viem error can echo its input
     * in some paths, and the input here is a private key. The replacement
     * message names the env var only.
     */
    throw new ChallengeWalletSignerError(
      'SIGNER_UNAVAILABLE',
      `${meta.privateKeyEnvVar} is present but no signer could be derived from it`,
      role,
    );
  }

  return Object.freeze({ role, address, envVar: meta.privateKeyEnvVar, signer });
}

/** Parameters for {@link signChallengeTransaction}. */
export interface SignChallengeTransactionParameters {
  /** Environment holding the role's private key. Never logged. */
  readonly env: EnvSource;
  /** Which challenge wallet signs. */
  readonly role: ChallengeWalletRole;
  /** Fields 0..10. `payerData` is replaced by `payerData` below when supplied. */
  readonly transaction: NativeSponsoredTransactionUnsigned;
  /**
   * The payer's kind, as classified from its on-chain code.
   *
   * Required, with no default. `classifyPayerKind` produces it from an
   * `eth_getCode` result. Defaulting would let a caller reach the wrong branch
   * silently, which is exactly what `contract-payer.ts` refuses to allow.
   */
  readonly payerKind: PayerKind;
  /** Opaque bytes for a contract payer. Defaults to the transaction's own. */
  readonly payerData?: RawBytes;
}

/**
 * The result of signing.
 *
 * Everything here is public: a signature, a payer address, canonical bytes and
 * a hash. No key material is present or reachable.
 */
export interface SignedChallengeTransaction {
  readonly role: ChallengeWalletRole;
  /** Address recovered from the produced signature. Never caller-supplied. */
  readonly sender: EthAddress;
  /** The contract payer named in field 9. */
  readonly payer: EthAddress;
  /** `0x53 ‖ RLP([field_0 … field_13])`, canonical. */
  readonly serialized: RawBytes;
  /** keccak256 of `serialized`. What a node would report as the tx hash. */
  readonly transactionHash: RawBytes;
  readonly byteLength: number;
  /** Always `true`: the underlying signer throws rather than return unverified. */
  readonly verified: true;
  /**
   * Stated on every result so no consumer can infer otherwise. Signing is not
   * submission: these bytes have not been sent anywhere.
   */
  readonly broadcast: false;
}

/**
 * Sign one sponsored transaction with a challenge role's key.
 *
 * Steps: resolve the signer from the environment, delegate to the existing
 * contract-payer path (which signs the sender digest, recovers the sender and
 * throws on any mismatch), then hash the canonical bytes.
 *
 * The transaction hash is computed over the SAME `serialized` bytes that are
 * returned, so a caller cannot submit one payload and report another's hash.
 *
 * @throws {ChallengeWalletSignerError} when no signer can be resolved.
 * @throws {PayerKindMismatchError} when `payerKind` disagrees with the path.
 * @throws {InvalidPayerError} on an invalid or zero payer address.
 */
export async function signChallengeTransaction(
  parameters: SignChallengeTransactionParameters,
): Promise<SignedChallengeTransaction> {
  const { env, role, transaction, payerKind, payerData } = parameters;

  const { signer } = roleSignerFromEnv(env, role);

  /*
   * `contract-payer.ts` owns the contract branch and refuses an EOA kind, so a
   * caller that misclassifies the payer is stopped there rather than here. The
   * EOA-payer path (`signAndAssemble`) is intentionally NOT reachable from this
   * function: the challenge sponsors are contracts, and offering both branches
   * behind one entry point would invite the wrong one.
   */
  const signed: ContractPayerSignedResult = await signContractPayerTransaction({
    transaction,
    senderSigner: signer,
    payerKind,
    ...(payerData === undefined ? {} : { payerData }),
  });

  const transactionHash = computeTransactionHash(signed.serialized);

  return Object.freeze({
    role,
    sender: signed.sender,
    payer: signed.payer,
    serialized: signed.serialized,
    transactionHash,
    byteLength: signed.byteLength,
    verified: true,
    broadcast: false,
  });
}

/*
 * This module deliberately has NO submission function. It produces bytes and
 * stops. Submission lives elsewhere, is constructed explicitly, and is never
 * imported here — so "sign" and "broadcast" remain two separate, separately
 * authorised actions. A caller cannot reach the network by calling anything in
 * this file.
 */
