/**
 * RAKSA — Challenge Wallet Configuration (Phase 2C.2C.1)
 *
 * Typed configuration layer for the three assigned challenge wallet roles.
 *
 * SCOPE
 *   Loading, validation, address derivation, and duplicate detection for the
 *   challenge wallet roles A / B / C.
 *
 * HARD SECURITY CONTRACT
 *   1. Private keys are read from the process environment only. They are never
 *      read from disk by this module, never returned to callers, never placed in
 *      error messages, and never serialised.
 *   2. The public configuration object contains ONLY public addresses and role
 *      metadata. It is safe to JSON.stringify, log, and embed in reports.
 *   3. Errors carry the *variable name* and a *reason code* — never the value.
 *
 * KNOWN LIMITATION (stated honestly, not papered over)
 *   JavaScript strings are immutable and garbage-collected. This module drops
 *   its reference to each private key as soon as the address is derived, but it
 *   cannot guarantee memory zeroisation. Key material transiently exists in the
 *   process heap during derivation. This is inherent to the JS runtime and is
 *   not fixable at this layer.
 *
 * NO SIGNING
 *   `privateKeyToAccount` performs pure key-to-address derivation. It does not
 *   sign, and this module never calls a signing function.
 */

import { getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { SECP256K1_N } from '../native-sponsored-transaction/protocol.js';

// ============================================================================
// ROLES
// ============================================================================

/** Canonical role ordering. Iteration order is stable and A/B/C. */
export const CHALLENGE_WALLET_ROLES = ['A', 'B', 'C'] as const;

export type ChallengeWalletRole = (typeof CHALLENGE_WALLET_ROLES)[number];

/**
 * How the challenge defines each role's sponsorship quota.
 *
 * These are *role semantics supplied by the challenge brief*, not on-chain
 * facts. Nothing here proves a quota exists, is registered, or is spendable.
 */
export type QuotaSemantics =
  | 'authorized-fixed-quota'
  | 'authorized-control-fixed-quota'
  | 'zero-quota-unauthorized';

export interface ChallengeWalletRoleMeta {
  readonly role: ChallengeWalletRole;
  readonly label: string;
  readonly quotaSemantics: QuotaSemantics;
  /** Env var holding the 32-byte hex private key. */
  readonly privateKeyEnvVar: string;
  /** Env var holding a public address, for key-free read-only operation. */
  readonly addressEnvVar: string;
}

export const CHALLENGE_WALLET_ROLE_META: Readonly<
  Record<ChallengeWalletRole, ChallengeWalletRoleMeta>
> = Object.freeze({
  A: Object.freeze({
    role: 'A',
    label: 'Authorized account with a fixed sponsorship quota',
    quotaSemantics: 'authorized-fixed-quota',
    privateKeyEnvVar: 'CHALLENGE_WALLET_A_PRIVATE_KEY',
    addressEnvVar: 'CHALLENGE_WALLET_A_ADDRESS',
  }),
  B: Object.freeze({
    role: 'B',
    label: 'Authorized control account with its own fixed sponsorship quota',
    quotaSemantics: 'authorized-control-fixed-quota',
    privateKeyEnvVar: 'CHALLENGE_WALLET_B_PRIVATE_KEY',
    addressEnvVar: 'CHALLENGE_WALLET_B_ADDRESS',
  }),
  C: Object.freeze({
    role: 'C',
    label: 'Zero-quota account for unauthorized sponsorship tests',
    quotaSemantics: 'zero-quota-unauthorized',
    privateKeyEnvVar: 'CHALLENGE_WALLET_C_PRIVATE_KEY',
    addressEnvVar: 'CHALLENGE_WALLET_C_ADDRESS',
  }),
});

// ============================================================================
// ERRORS
// ============================================================================

export type ChallengeWalletConfigErrorCode =
  | 'MISSING_PRIVATE_KEY'
  | 'MALFORMED_PRIVATE_KEY'
  | 'OUT_OF_RANGE_PRIVATE_KEY'
  | 'MISSING_PUBLIC_ADDRESS'
  | 'MALFORMED_PUBLIC_ADDRESS'
  | 'DUPLICATE_WALLET_ADDRESS'
  | 'DERIVATION_FAILED';

/**
 * Configuration error.
 *
 * The message contains a variable NAME and a reason. It never contains a key
 * value, key fragment, key length, or any substring of a key.
 */
export class ChallengeWalletConfigError extends Error {
  readonly code: ChallengeWalletConfigErrorCode;
  readonly role: ChallengeWalletRole | undefined;

  constructor(
    code: ChallengeWalletConfigErrorCode,
    message: string,
    role?: ChallengeWalletRole,
  ) {
    super(message);
    this.name = 'ChallengeWalletConfigError';
    this.code = code;
    this.role = role;
    // Restore prototype chain for instanceof under ES2020 target.
    Object.setPrototypeOf(this, ChallengeWalletConfigError.prototype);
  }
}

// ============================================================================
// PUBLIC CONFIGURATION SHAPE
// ============================================================================

export type Address = `0x${string}`;

export type WalletConfigMode = 'secret-derived' | 'public-only' | 'mixed';

export type WalletAddressSource = 'private-key' | 'public-address';

/**
 * The ONLY representation of a challenge wallet that crosses a module boundary.
 *
 * Deliberately contains no key material and no non-enumerable secret fields.
 */
export interface PublicChallengeWallet {
  readonly role: ChallengeWalletRole;
  /** EIP-55 checksummed address. */
  readonly address: Address;
  readonly label: string;
  readonly quotaSemantics: QuotaSemantics;
  readonly source: WalletAddressSource;
  /** Name of the env var the address came from. Never a value. */
  readonly envVar: string;
}

export interface ChallengeWalletConfig {
  readonly mode: WalletConfigMode;
  /** Always length 3, ordered A, B, C. */
  readonly wallets: readonly PublicChallengeWallet[];
  readonly byRole: Readonly<Record<ChallengeWalletRole, PublicChallengeWallet>>;
}

// ============================================================================
// ENVIRONMENT ACCESS
// ============================================================================

/** Minimal read-only view of an environment. Structurally satisfied by process.env. */
export interface EnvSource {
  readonly [name: string]: string | undefined;
}

const PRIVATE_KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

function readEnv(env: EnvSource, name: string): string | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * Validate a 32-byte hex private key WITHOUT echoing it.
 *
 * Rejects:
 *   - non-string / non-hex / wrong-length input
 *   - zero (not a valid secp256k1 scalar)
 *   - scalars >= the secp256k1 group order n
 *
 * Returns the validated lowercase hex string. Callers must drop the reference
 * as soon as derivation completes.
 */
export function validatePrivateKeyFormat(
  raw: string,
  role: ChallengeWalletRole,
): string {
  const meta = CHALLENGE_WALLET_ROLE_META[role];

  if (!PRIVATE_KEY_PATTERN.test(raw)) {
    throw new ChallengeWalletConfigError(
      'MALFORMED_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} must be a 0x-prefixed 32-byte (64 hex character) private key`,
      role,
    );
  }

  const scalar = BigInt(raw);
  if (scalar === 0n) {
    throw new ChallengeWalletConfigError(
      'OUT_OF_RANGE_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} is zero, which is not a valid secp256k1 private key`,
      role,
    );
  }
  if (scalar >= SECP256K1_N) {
    throw new ChallengeWalletConfigError(
      'OUT_OF_RANGE_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} is greater than or equal to the secp256k1 group order`,
      role,
    );
  }

  return raw.toLowerCase();
}

/** Normalise any well-formed 20-byte hex address to EIP-55 checksum form. */
export function normalizeAddress(address: string): Address {
  return getAddress(address);
}

/** True when two addresses are the same account, regardless of casing. */
export function isSameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// ============================================================================
// LOADERS
// ============================================================================

function buildConfig(wallets: PublicChallengeWallet[]): ChallengeWalletConfig {
  const byRole = {
    A: wallets[0]!,
    B: wallets[1]!,
    C: wallets[2]!,
  } as Record<ChallengeWalletRole, PublicChallengeWallet>;

  assertNoDuplicateAddresses(wallets);

  return Object.freeze({
    mode: resolveMode(wallets),
    wallets: Object.freeze(wallets.slice()),
    byRole: Object.freeze(byRole),
  });
}

function resolveMode(wallets: readonly PublicChallengeWallet[]): WalletConfigMode {
  const secretCount = wallets.filter((w) => w.source === 'private-key').length;
  if (secretCount === wallets.length) return 'secret-derived';
  if (secretCount === 0) return 'public-only';
  return 'mixed';
}

/**
 * Detect two roles resolving to the same account.
 *
 * This is a fail-closed check: duplicate challenge accounts would silently
 * invalidate the A/B/C quota demonstration, so it is an error rather than a
 * warning.
 */
export function assertNoDuplicateAddresses(
  wallets: readonly PublicChallengeWallet[],
): void {
  const seen = new Map<string, ChallengeWalletRole>();

  for (const wallet of wallets) {
    const key = wallet.address.toLowerCase();
    const prior = seen.get(key);
    if (prior !== undefined) {
      throw new ChallengeWalletConfigError(
        'DUPLICATE_WALLET_ADDRESS',
        `Challenge wallet roles ${prior} and ${wallet.role} resolve to the same address`,
        wallet.role,
      );
    }
    seen.set(key, wallet.role);
  }
}

function deriveAddressFromKey(
  rawKey: string,
  role: ChallengeWalletRole,
): Address {
  const key = validatePrivateKeyFormat(rawKey, role);
  try {
    // Pure derivation. No signing, no network.
    const account = privateKeyToAccount(key as Address);
    return normalizeAddress(account.address);
  } catch {
    // Deliberately swallows the original error: viem errors may embed the key.
    throw new ChallengeWalletConfigError(
      'DERIVATION_FAILED',
      `Unable to derive a public address for challenge wallet role ${role}`,
      role,
    );
  }
}

/**
 * Load challenge wallet configuration from an environment.
 *
 * For each role, a private key is preferred. If absent, a public address env
 * var is accepted, enabling fully key-free read-only operation.
 *
 * @throws {ChallengeWalletConfigError} on missing/malformed/duplicate input.
 */
export function loadChallengeWalletConfigFromEnv(
  env: EnvSource,
): ChallengeWalletConfig {
  const wallets: PublicChallengeWallet[] = [];

  for (const role of CHALLENGE_WALLET_ROLES) {
    const meta = CHALLENGE_WALLET_ROLE_META[role];
    const rawKey = readEnv(env, meta.privateKeyEnvVar);

    if (rawKey !== undefined) {
      wallets.push({
        role,
        address: deriveAddressFromKey(rawKey, role),
        label: meta.label,
        quotaSemantics: meta.quotaSemantics,
        source: 'private-key',
        envVar: meta.privateKeyEnvVar,
      });
      continue;
    }

    const rawAddress = readEnv(env, meta.addressEnvVar);
    if (rawAddress !== undefined) {
      if (!ADDRESS_PATTERN.test(rawAddress)) {
        throw new ChallengeWalletConfigError(
          'MALFORMED_PUBLIC_ADDRESS',
          `${meta.addressEnvVar} must be a 0x-prefixed 20-byte (40 hex character) address`,
          role,
        );
      }
      wallets.push({
        role,
        address: normalizeAddress(rawAddress),
        label: meta.label,
        quotaSemantics: meta.quotaSemantics,
        source: 'public-address',
        envVar: meta.addressEnvVar,
      });
      continue;
    }

    throw new ChallengeWalletConfigError(
      'MISSING_PRIVATE_KEY',
      `${meta.privateKeyEnvVar} is not set and no fallback ${meta.addressEnvVar} was supplied`,
      role,
    );
  }

  return buildConfig(wallets);
}

/**
 * Load configuration from public addresses only.
 *
 * Used for read-only verification on a machine that holds no key material at
 * all. Duplicate detection still applies.
 */
export function loadChallengeWalletConfigFromAddresses(
  addresses: Readonly<Record<ChallengeWalletRole, string>>,
): ChallengeWalletConfig {
  const wallets: PublicChallengeWallet[] = [];

  for (const role of CHALLENGE_WALLET_ROLES) {
    const meta = CHALLENGE_WALLET_ROLE_META[role];
    const raw = addresses[role];

    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new ChallengeWalletConfigError(
        'MISSING_PUBLIC_ADDRESS',
        `No public address supplied for challenge wallet role ${role}`,
        role,
      );
    }

    const trimmed = raw.trim();
    if (!ADDRESS_PATTERN.test(trimmed)) {
      throw new ChallengeWalletConfigError(
        'MALFORMED_PUBLIC_ADDRESS',
        `Challenge wallet role ${role} must be a 0x-prefixed 20-byte (40 hex character) address`,
        role,
      );
    }

    wallets.push({
      role,
      address: normalizeAddress(trimmed),
      label: meta.label,
      quotaSemantics: meta.quotaSemantics,
      source: 'public-address',
      envVar: meta.addressEnvVar,
    });
  }

  return buildConfig(wallets);
}

// ============================================================================
// REDACTION / INTROSPECTION HELPERS
// ============================================================================

/** Fixed placeholder used wherever a secret would otherwise appear. */
export const REDACTED = '[REDACTED]';

/** Replace any value with the redaction placeholder. Never returns the input. */
export function redactSecret(_value: unknown): string {
  return REDACTED;
}

export type EnvVarShape = 'absent' | 'empty' | 'present';

export interface EnvVarInspection {
  readonly name: string;
  readonly shape: EnvVarShape;
  /** Character length of the trimmed value. Structural metadata only. */
  readonly length: number;
  /** Leading '0x' if present. Never any key bytes. */
  readonly prefix: string;
}

/**
 * Describe env vars WITHOUT exposing values.
 *
 * This is how the wallet pack's actual format is documented safely: variable
 * names, presence, length, and prefix only.
 */
export function inspectEnvShape(
  env: EnvSource,
  names: readonly string[],
): readonly EnvVarInspection[] {
  return names.map((name) => {
    const raw = env[name];
    if (raw === undefined) {
      return { name, shape: 'absent' as const, length: 0, prefix: '' };
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return { name, shape: 'empty' as const, length: 0, prefix: '' };
    }
    const prefix = /^0x/i.test(trimmed) ? '0x' : '';
    return {
      name,
      shape: 'present' as const,
      length: trimmed.length,
      prefix,
    };
  });
}

/** Inspect the three private-key env vars by name only. */
export function inspectChallengeWalletEnv(env: EnvSource): readonly EnvVarInspection[] {
  return inspectEnvShape(
    env,
    CHALLENGE_WALLET_ROLES.map((role) => CHALLENGE_WALLET_ROLE_META[role].privateKeyEnvVar),
  );
}

/**
 * Render a configuration summary containing only public data.
 *
 * Safe to log. Contains addresses, roles, and env var names.
 */
export function describeChallengeWalletConfig(
  config: ChallengeWalletConfig,
): string {
  const lines = [`challenge wallet config (mode: ${config.mode})`];
  for (const wallet of config.wallets) {
    lines.push(
      `  role ${wallet.role}: ${wallet.address} [${wallet.quotaSemantics}] via ${wallet.envVar}`,
    );
  }
  return lines.join('\n');
}
