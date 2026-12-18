/**
 * RAKSA — Challenge Wallet Readiness Verification (Phase 2C.2C.1)
 *
 * STRICTLY READ-ONLY.
 *
 * The only RPC methods this module is permitted to issue are the four declared
 * on `ReadOnlyRpc`:
 *
 *   eth_chainId            — network identity
 *   eth_blockNumber        — head height
 *   eth_getBlockByNumber   — head timestamp (block freshness)
 *   eth_getBalance         — per-wallet native balance
 *   eth_getCode            — contract code presence
 *
 * There is no `eth_sendRawTransaction`, no `eth_sendTransaction`, no `eth_call`
 * with value, no `eth_estimateGas`, and no signing capability anywhere in this
 * module. The narrow interface is the enforcement mechanism: a caller cannot
 * reach a write method through this module even by mistake.
 *
 * WHAT THIS MODULE DOES **NOT** PROVE
 *   - A nonzero balance does NOT prove sponsorship eligibility.
 *   - Contract bytecode presence does NOT prove TargetedSponsor readiness.
 *   - SponsorRegistry registration is NOT assumed to be required.
 *   - Nothing here proves the sponsor `willPay` predicate is satisfiable.
 *     That remains blocked (P-1).
 */

import {
  CHALLENGE_CONTRACTS,
  type ChallengeContractRef,
  formatPhrs,
} from './contracts.js';
import type {
  Address,
  ChallengeWalletConfig,
  PublicChallengeWallet,
} from './config.js';
import { PHAROS_ATLANTIC_CONFIG } from '../../network.js';
import { parseChainId } from '../../chain-id.js';

// ============================================================================
// EXPECTED NETWORK
// ============================================================================

/**
 * Pharos Atlantic Testnet chain ID, per official configuration.
 *
 * R15.1: derived from `PHAROS_ATLANTIC_CONFIG.chainId` (the single chain-id
 * declaration in this repository) rather than restated as an independent
 * literal. The exported NAME is unchanged; the VALUE is now the one authority.
 */
export const EXPECTED_CHAIN_ID = PHAROS_ATLANTIC_CONFIG.chainId;

export const EXPECTED_RPC_URL = PHAROS_ATLANTIC_CONFIG.rpcUrl;

export const EXPECTED_EXPLORER_URL = PHAROS_ATLANTIC_CONFIG.explorerUrl;

export const EXPECTED_NATIVE_TOKEN = PHAROS_ATLANTIC_CONFIG.nativeToken;

/** Head older than this is reported as stale (Atlantic produces ~1 block/2s). */
export const BLOCK_STALENESS_THRESHOLD_SECONDS = 120n;

// ============================================================================
// READ-ONLY RPC SURFACE
// ============================================================================

export interface RpcBlockHeader {
  number: string;
  timestamp: string;
  hash: string;
}

/**
 * The complete set of RPC capabilities available to the readiness verifier.
 *
 * Deliberately narrow: read-only by construction. All quantities are returned
 * as hex strings exactly as the node reports them, so callers can apply bigint
 * arithmetic without any lossy intermediate `number` conversion.
 */
export interface ReadOnlyRpc {
  getChainId(): Promise<string>;
  getBlockNumber(): Promise<string>;
  getBlockByNumber(tag: string): Promise<RpcBlockHeader | null>;
  getBalance(address: string): Promise<string>;
  getCode(address: string): Promise<string>;
  getTransactionCount(address: string): Promise<string>;
}

// ============================================================================
// RESULT TYPES
// ============================================================================

export type CheckStatus = 'PASS' | 'FAIL' | 'UNKNOWN';

export type ReadinessVerdict = 'READY_FOR_AUTHORIZATION' | 'BLOCKED';

export interface WalletBalanceReading {
  readonly role: 'A' | 'B' | 'C';
  readonly address: Address;
  /** Exact wei, as a bigint. */
  readonly balanceWei: bigint;
  /** Exact decimal PHRS string derived from balanceWei. */
  readonly balancePhrs: string;
  readonly isZero: boolean;
  /**
   * Account kind determined from `eth_getCode` at the observed block.
   * Never caller-supplied.
   */
  readonly accountType: 'EOA' | 'CONTRACT' | 'UNKNOWN';
  /** Transaction count (nonce) at the observed block, or null if unreadable. */
  readonly nonce: bigint | null;
  /**
   * True when nonce > 0, i.e. the account has sent at least one transaction.
   * This is a factual observation about account history — it is NOT proof of
   * sponsorship activation or eligibility.
   */
  readonly hasSentTransaction: boolean | null;
}

export interface ContractCodeReading {
  readonly name: string;
  readonly address: Address;
  readonly hasCode: boolean;
  readonly codeBytes: number;
  readonly expectedCodeBytes: number | null;
  readonly matchesExpectedLength: boolean | null;
  readonly activeForChallenge: boolean;
  readonly status: CheckStatus;
}

export interface ChainVerification {
  readonly expectedChainId: number;
  readonly observedChainId: number | null;
  readonly chainIdVerified: boolean;
  readonly status: CheckStatus;
}

export interface BlockObservation {
  readonly blockNumber: bigint | null;
  readonly blockHash: string | null;
  readonly blockTimestampSeconds: bigint | null;
  readonly blockTimestampIso: string | null;
  readonly observedAtIso: string;
  readonly headAgeSeconds: bigint | null;
  readonly isFresh: boolean | null;
  /** True when the block timestamp was ahead of local time (local clock skew). */
  readonly clockSkewObserved?: boolean;
}

export interface RpcConnectivity {
  readonly reachable: boolean;
  readonly status: CheckStatus;
  /** Sanitised failure description. Never contains credentials or key material. */
  readonly error: string | null;
}

export interface WalletReadinessReport {
  readonly phase: '2C.2C.1';
  readonly generatedAtIso: string;
  readonly network: {
    readonly name: 'Pharos Atlantic Testnet';
    readonly rpcUrl: string;
    readonly explorerUrl: string;
    readonly nativeToken: string;
  };
  readonly connectivity: RpcConnectivity;
  readonly chain: ChainVerification;
  readonly block: BlockObservation;
  readonly wallets: readonly WalletBalanceReading[];
  readonly duplicateAddressCheck: {
    readonly passed: boolean;
    readonly duplicates: readonly string[];
  };
  readonly contracts: readonly ContractCodeReading[];
  readonly activationStatus: 'UNKNOWN';
  readonly sponsorshipReadiness: 'UNKNOWN';
  readonly quotaConsumption: 'NONE';
  readonly transactionsSigned: 0;
  readonly transactionsBroadcast: 0;
  readonly privateKeysExposed: false;
  readonly verdict: ReadinessVerdict;
  readonly blockers: readonly string[];
  readonly limitations: readonly string[];
}

// ============================================================================
// HELPERS
// ============================================================================

function parseQuantity(value: string): bigint {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error('Malformed hex quantity in RPC response');
  }
  return BigInt(value);
}

function hexBodyByteLength(code: string): number {
  if (typeof code !== 'string' || !code.startsWith('0x')) return 0;
  return (code.length - 2) / 2;
}

/** Extract a short, safe error description. Never includes request payloads. */
function describeError(error: unknown): string {
  if (error instanceof Error) {
    // Cap length so a pathological transport error cannot flood a report.
    return error.message.slice(0, 200);
  }
  return 'Unknown RPC failure';
}

function isoFromSeconds(seconds: bigint): string {
  return new Date(Number(seconds) * 1000).toISOString();
}

/** Resolve after `ms` milliseconds. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retry a read-only probe a bounded number of times.
 *
 * Read-only calls are safe to repeat (they cannot consume quota, change state,
 * or broadcast). This exists purely to absorb transient transport failures such
 * as a cold TLS handshake, which were observed against the live endpoint.
 */
export async function retryRead<T>(
  operation: () => Promise<T>,
  attempts: number = 3,
  baseDelayMs: number = 150,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await delay(baseDelayMs * attempt);
    }
  }
  throw lastError;
}

// ============================================================================
// INDIVIDUAL CHECKS
// ============================================================================

/** Verify the node reports the expected chain ID. Fail-closed on mismatch. */
export async function verifyChainId(rpc: ReadOnlyRpc): Promise<ChainVerification> {
  try {
    const raw = await rpc.getChainId();
    /*
     * R15.1: the node's `eth_chainId` is a hex quantity, so `parseQuantity`
     * stays strict about its FORM; the COMPARISON is by value against the one
     * configured chain id, and a malformed or unreadable value becomes a FAIL
     * with no observed chain — never a substitute for the expected chain.
     */
    const observed = parseQuantity(raw);
    const expected = parseChainId(EXPECTED_CHAIN_ID);
    const verified = expected.ok && observed === expected.value;
    return {
      expectedChainId: EXPECTED_CHAIN_ID,
      observedChainId: Number(observed),
      chainIdVerified: verified,
      status: verified ? 'PASS' : 'FAIL',
    };
  } catch {
    return {
      expectedChainId: EXPECTED_CHAIN_ID,
      observedChainId: null,
      chainIdVerified: false,
      status: 'FAIL',
    };
  }
}

/** Read the head block and assess freshness. */
export async function observeHeadBlock(
  rpc: ReadOnlyRpc,
  nowMs: number = Date.now(),
): Promise<BlockObservation> {
  const observedAtIso = new Date(nowMs).toISOString();
  const empty: BlockObservation = {
    blockNumber: null,
    blockHash: null,
    blockTimestampSeconds: null,
    blockTimestampIso: null,
    observedAtIso,
    headAgeSeconds: null,
    isFresh: null,
  };

  try {
    const blockNumber = parseQuantity(await rpc.getBlockNumber());
    const header = await rpc.getBlockByNumber('latest');
    if (!header) return { ...empty, blockNumber };

    const timestamp = parseQuantity(header.timestamp);
    const nowSeconds = BigInt(Math.floor(nowMs / 1000));
    const rawAge = nowSeconds - timestamp;
    // Clamp negative ages: a head timestamp ahead of local time indicates local
    // clock skew, not a future block. Reported as 0 with a note in `limitations`.
    const ageSeconds = rawAge < 0n ? 0n : rawAge;

    return {
      blockNumber,
      blockHash: header.hash,
      blockTimestampSeconds: timestamp,
      blockTimestampIso: isoFromSeconds(timestamp),
      observedAtIso,
      headAgeSeconds: ageSeconds,
      isFresh: ageSeconds <= BLOCK_STALENESS_THRESHOLD_SECONDS,
      clockSkewObserved: rawAge < 0n,
    };
  } catch {
    return empty;
  }
}

/**
 * Read one wallet's balance, account kind, and nonce.
 *
 * A zero balance is recorded as an observation, NOT as an error: a zero-balance
 * account may still be sponsorship-eligible, and a funded account may not be.
 *
 * Account kind is determined from `eth_getCode` rather than any caller-supplied
 * value, per project rule.
 */
export async function readWalletBalance(
  rpc: ReadOnlyRpc,
  wallet: PublicChallengeWallet,
): Promise<WalletBalanceReading> {
  const balanceWei = parseQuantity(await rpc.getBalance(wallet.address));

  let accountType: WalletBalanceReading['accountType'] = 'UNKNOWN';
  try {
    const code = await rpc.getCode(wallet.address);
    accountType = hexBodyByteLength(code) > 0 ? 'CONTRACT' : 'EOA';
  } catch {
    accountType = 'UNKNOWN';
  }

  let nonce: bigint | null = null;
  try {
    nonce = parseQuantity(await rpc.getTransactionCount(wallet.address));
  } catch {
    nonce = null;
  }

  return {
    role: wallet.role,
    address: wallet.address,
    balanceWei,
    balancePhrs: formatPhrs(balanceWei),
    isZero: balanceWei === 0n,
    accountType,
    nonce,
    hasSentTransaction: nonce === null ? null : nonce > 0n,
  };
}

/**
 * Check contract code presence for one reference.
 *
 * Presence is reported as PASS/FAIL for *code existence only*. It carries no
 * implication about configuration, funding, pause state, or readiness.
 */
export async function checkContractCode(
  rpc: ReadOnlyRpc,
  contract: ChallengeContractRef,
): Promise<ContractCodeReading> {
  let hasCode = false;
  let codeBytes = 0;

  try {
    const code = await rpc.getCode(contract.address);
    codeBytes = hexBodyByteLength(code);
    hasCode = codeBytes > 0;
  } catch {
    hasCode = false;
    codeBytes = 0;
  }

  const matchesExpectedLength =
    contract.expectedCodeBytes === null || !hasCode
      ? null
      : codeBytes === contract.expectedCodeBytes;

  return {
    name: contract.name,
    address: contract.address,
    hasCode,
    codeBytes,
    expectedCodeBytes: contract.expectedCodeBytes,
    matchesExpectedLength,
    activeForChallenge: contract.activeForChallenge,
    status: hasCode ? 'PASS' : 'FAIL',
  };
}

// ============================================================================
// ORCHESTRATION
// ============================================================================

export interface VerifyOptions {
  readonly rpc: ReadOnlyRpc;
  readonly config: ChallengeWalletConfig;
  /** Injectable clock, for deterministic tests. */
  readonly nowMs?: number;
}

/**
 * Run the full read-only readiness verification.
 *
 * Never throws for network conditions; failures are captured in the report so a
 * blocked run still produces an auditable artifact. Throws only for programming
 * errors (e.g. a malformed config object).
 */
export async function verifyChallengeWalletReadiness(
  options: VerifyOptions,
): Promise<WalletReadinessReport> {
  const { rpc, config } = options;
  const nowMs = options.nowMs ?? Date.now();
  const generatedAtIso = new Date(nowMs).toISOString();

  // 1. Connectivity — probe chain ID, which every later step depends on.
  let connectivity: RpcConnectivity;
  let chain: ChainVerification;
  try {
    await retryRead(() => rpc.getChainId());
    connectivity = { reachable: true, status: 'PASS', error: null };
    chain = await verifyChainId(rpc);
  } catch (error) {
    connectivity = {
      reachable: false,
      status: 'FAIL',
      error: describeError(error),
    };
    chain = {
      expectedChainId: EXPECTED_CHAIN_ID,
      observedChainId: null,
      chainIdVerified: false,
      status: 'FAIL',
    };
  }

  // 2. Block observation.
  const block = connectivity.reachable
    ? await observeHeadBlock(rpc, nowMs)
    : {
        blockNumber: null,
        blockHash: null,
        blockTimestampSeconds: null,
        blockTimestampIso: null,
        observedAtIso: generatedAtIso,
        headAgeSeconds: null,
        isFresh: null,
      };

  // 3. Wallet balances. A read failure is recorded, not thrown.
  const wallets: WalletBalanceReading[] = [];
  for (const wallet of config.wallets) {
    try {
      wallets.push(await readWalletBalance(rpc, wallet));
    } catch {
      wallets.push({
        role: wallet.role,
        address: wallet.address,
        balanceWei: 0n,
        balancePhrs: formatPhrs(0n),
        isZero: true,
        accountType: 'UNKNOWN',
        nonce: null,
        hasSentTransaction: null,
      });
    }
  }

  // 4. Duplicate detection over the resolved addresses.
  const duplicates = findDuplicateAddresses(wallets.map((w) => w.address));

  // 5. Contract code presence.
  const contracts: ContractCodeReading[] = [];
  for (const contract of CHALLENGE_CONTRACTS) {
    contracts.push(await checkContractCode(rpc, contract));
  }

  // 6. Blockers — what still prevents challenge execution.
  const blockers: string[] = [];
  if (!chain.chainIdVerified) {
    blockers.push(
      `CHAIN_ID_NOT_VERIFIED: expected ${EXPECTED_CHAIN_ID}, observed ${chain.observedChainId ?? 'unreachable'}`,
    );
  }
  if (!connectivity.reachable) {
    blockers.push('RPC_UNREACHABLE: no read-only verification possible');
  }
  if (duplicates.length > 0) {
    blockers.push(`DUPLICATE_WALLET_ADDRESS: ${duplicates.join(', ')}`);
  }
  const missingCode = contracts.filter((c) => c.status === 'FAIL');
  if (missingCode.length > 0) {
    blockers.push(
      `CONTRACT_CODE_MISSING: ${missingCode.map((c) => c.name).join(', ')}`,
    );
  }
  blockers.push(
    'SPONSORSHIP_READINESS_UNKNOWN: organizer has not confirmed TargetedSponsor readiness',
  );
  blockers.push(
    'WILLPAY_UNSATISFIED (P-1): no PaymentContext is known to return true; blocks all sponsored execution',
  );
  blockers.push(
    'ACTIVATION_STATUS_UNKNOWN: no reliable on-chain activation evidence established',
  );

  // Verdict: read-only prerequisites only. Never a sponsorship guarantee.
  const readOnlyPrerequisitesMet =
    connectivity.reachable &&
    chain.chainIdVerified &&
    duplicates.length === 0 &&
    missingCode.length === 0;

  return {
    phase: '2C.2C.1',
    generatedAtIso,
    network: {
      name: 'Pharos Atlantic Testnet',
      rpcUrl: EXPECTED_RPC_URL,
      explorerUrl: EXPECTED_EXPLORER_URL,
      nativeToken: EXPECTED_NATIVE_TOKEN,
    },
    connectivity,
    chain,
    block,
    wallets,
    duplicateAddressCheck: {
      passed: duplicates.length === 0,
      duplicates,
    },
    contracts,
    activationStatus: 'UNKNOWN',
    sponsorshipReadiness: 'UNKNOWN',
    quotaConsumption: 'NONE',
    transactionsSigned: 0,
    transactionsBroadcast: 0,
    privateKeysExposed: false,
    verdict: readOnlyPrerequisitesMet ? 'READY_FOR_AUTHORIZATION' : 'BLOCKED',
    blockers,
    limitations: [
      'Nonzero balance does not prove sponsorship eligibility.',
      'Contract bytecode presence does not prove TargetedSponsor readiness.',
      'SponsorRegistry registration requirement is unverified, not assumed.',
      'Activation status is UNKNOWN: no reliable evidence established.',
      'Read-only verification cannot prove the willPay predicate is satisfiable.',
      'Local verification does not prove Atlantic acceptance.',
      ...(block.clockSkewObserved
        ? [
            'Head timestamp was ahead of local clock; head age clamped to 0. Local clock skew observed.',
          ]
        : []),
    ],
  };
}

export function findDuplicateAddresses(
  addresses: readonly string[],
): readonly string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const address of addresses) {
    const key = address.toLowerCase();
    if (seen.has(key)) duplicates.add(key);
    else seen.add(key);
  }
  return [...duplicates];
}

// ============================================================================
// SERIALISATION
// ============================================================================

/**
 * Build a JSON-safe view of a readiness report.
 *
 * bigint values are converted to decimal strings so `JSON.stringify` cannot
 * throw. Addresses and env var names only — no secret material is reachable
 * from a `WalletReadinessReport`, by type construction.
 */
export function toJsonReadyReport(report: WalletReadinessReport): Record<string, unknown> {
  return {
    phase: report.phase,
    generatedAtIso: report.generatedAtIso,
    network: report.network,
    connectivity: report.connectivity,
    chain: report.chain,
    block: {
      blockNumber: report.block.blockNumber?.toString() ?? null,
      blockHash: report.block.blockHash,
      blockTimestampSeconds: report.block.blockTimestampSeconds?.toString() ?? null,
      blockTimestampIso: report.block.blockTimestampIso,
      observedAtIso: report.block.observedAtIso,
      headAgeSeconds: report.block.headAgeSeconds?.toString() ?? null,
      isFresh: report.block.isFresh,
    },
    wallets: report.wallets.map((w) => ({
      role: w.role,
      address: w.address,
      balanceWei: w.balanceWei.toString(),
      balancePhrs: w.balancePhrs,
      isZero: w.isZero,
      accountType: w.accountType,
      nonce: w.nonce?.toString() ?? null,
      hasSentTransaction: w.hasSentTransaction,
    })),
    duplicateAddressCheck: report.duplicateAddressCheck,
    contracts: report.contracts,
    activationStatus: report.activationStatus,
    sponsorshipReadiness: report.sponsorshipReadiness,
    quotaConsumption: report.quotaConsumption,
    transactionsSigned: report.transactionsSigned,
    transactionsBroadcast: report.transactionsBroadcast,
    privateKeysExposed: report.privateKeysExposed,
    verdict: report.verdict,
    blockers: report.blockers,
    limitations: report.limitations,
  };
}

export function serializeReadinessReport(report: WalletReadinessReport): string {
  return JSON.stringify(toJsonReadyReport(report), null, 2);
}

/**
 * Render the human-readable readiness report (Markdown).
 *
 * Only public data is interpolated. This function has no access to secrets.
 */
export function renderReadinessMarkdown(report: WalletReadinessReport): string {
  const lines: string[] = [];

  lines.push('# RAKSA — Challenge Wallet Readiness Report');
  lines.push('');
  lines.push(`**Phase:** ${report.phase} (read-only verification)`);
  lines.push(`**Generated:** ${report.generatedAtIso}`);
  lines.push(`**Verdict:** \`${report.verdict}\``);
  lines.push('');

  lines.push('## Network');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push(`| Network | ${report.network.name} |`);
  lines.push(`| RPC | ${report.network.rpcUrl} |`);
  lines.push(`| Explorer | ${report.network.explorerUrl} |`);
  lines.push(`| Gas token | ${report.network.nativeToken} |`);
  lines.push(
    `| Chain ID (expected) | ${report.chain.expectedChainId} |`,
  );
  lines.push(
    `| Chain ID (observed) | ${report.chain.observedChainId ?? 'UNKNOWN'} |`,
  );
  lines.push(`| Chain ID verified | ${report.chain.chainIdVerified} |`);
  lines.push(`| RPC reachable | ${report.connectivity.reachable} |`);
  if (report.connectivity.error) {
    lines.push(`| RPC error | ${report.connectivity.error} |`);
  }
  lines.push('');

  lines.push('## Block observation');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push(`| Block number | ${report.block.blockNumber?.toString() ?? 'UNKNOWN'} |`);
  lines.push(`| Block hash | ${report.block.blockHash ?? 'UNKNOWN'} |`);
  lines.push(
    `| Block timestamp | ${report.block.blockTimestampIso ?? 'UNKNOWN'} |`,
  );
  lines.push(`| Observed at | ${report.block.observedAtIso} |`);
  lines.push(
    `| Head age (s) | ${report.block.headAgeSeconds?.toString() ?? 'UNKNOWN'} |`,
  );
  lines.push(`| Head fresh | ${report.block.isFresh ?? 'UNKNOWN'} |`);
  lines.push('');

  lines.push('## Challenge wallets');
  lines.push('');
  lines.push('| Role | Address | Balance (PHRS) | Balance (wei) | Zero | Account | Nonce |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const wallet of report.wallets) {
    lines.push(
      `| ${wallet.role} | \`${wallet.address}\` | ${wallet.balancePhrs} | ${wallet.balanceWei.toString()} | ${wallet.isZero} | ${wallet.accountType} | ${wallet.nonce?.toString() ?? 'UNKNOWN'} |`,
    );
  }
  lines.push('');
  lines.push(
    '> Account kind is derived from `eth_getCode` at the observed block, not from any caller-supplied value. A nonzero nonce means the account has sent at least one transaction; it is **not** proof of sponsorship activation or eligibility.',
  );
  lines.push('');
  lines.push(
    `**Duplicate-address check:** ${report.duplicateAddressCheck.passed ? 'PASS (no duplicates)' : `FAIL (${report.duplicateAddressCheck.duplicates.join(', ')})`}`,
  );
  lines.push('');

  lines.push('## Contract code presence');
  lines.push('');
  lines.push(
    '> Code presence proves only that an account has bytecode. It does **not** prove the contract is correctly configured, funded, unpaused, or ready to sponsor.',
  );
  lines.push('');
  lines.push('| Contract | Address | Code | Bytes | Expected | Active | Status |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const contract of report.contracts) {
    lines.push(
      `| ${contract.name} | \`${contract.address}\` | ${contract.hasCode} | ${contract.codeBytes} | ${contract.expectedCodeBytes ?? 'n/a'} | ${contract.activeForChallenge} | ${contract.status} |`,
    );
  }
  lines.push('');

  lines.push('## Status');
  lines.push('');
  lines.push(`- **Activation status:** \`${report.activationStatus}\``);
  lines.push(`- **Sponsorship readiness:** \`${report.sponsorshipReadiness}\``);
  lines.push(`- **Quota consumed:** \`${report.quotaConsumption}\``);
  lines.push(`- **Transactions signed:** \`${report.transactionsSigned}\``);
  lines.push(`- **Transactions broadcast:** \`${report.transactionsBroadcast}\``);
  lines.push(`- **Private keys exposed:** \`${report.privateKeysExposed}\``);
  lines.push('');

  lines.push('## Blockers');
  lines.push('');
  for (const blocker of report.blockers) {
    lines.push(`- ${blocker}`);
  }
  lines.push('');

  lines.push('## Limitations');
  lines.push('');
  for (const limitation of report.limitations) {
    lines.push(`- ${limitation}`);
  }
  lines.push('');

  return lines.join('\n');
}
