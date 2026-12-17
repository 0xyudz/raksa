/**
 * RAKSA — Challenge Wallet Readiness CLI (Phase 2C.2C.1)
 *
 * STRICTLY READ-ONLY. This CLI cannot sign, simulate, or broadcast anything.
 * It issues only eth_chainId, eth_blockNumber, eth_getBlockByNumber,
 * eth_getBalance, and eth_getCode.
 *
 * USAGE (run from the repository root, so `.env` is picked up)
 *
 *   # 1. Inspect the wallet pack format WITHOUT reading secret values:
 *   node --env-file=.env dist/application/challenge-wallets/cli.js --inspect
 *
 *   # 2. Key-free read-only verification using public addresses:
 *   CHALLENGE_WALLET_A_ADDRESS=0x... \
 *   CHALLENGE_WALLET_B_ADDRESS=0x... \
 *   CHALLENGE_WALLET_C_ADDRESS=0x... \
 *   node dist/application/challenge-wallets/cli.js
 *
 *   # 3. Derive addresses locally from the keys in .env (opt-in, still read-only):
 *   node --env-file=.env dist/application/challenge-wallets/cli.js --derive
 *
 *   # 4. Write the report artifacts:
 *   node --env-file=.env dist/application/challenge-wallets/cli.js --derive --write
 *
 * SAFETY
 *   - No private key is ever printed, logged, or written to a report.
 *   - `--inspect` prints only variable names, presence, length, and prefix.
 *   - Reports contain public addresses only.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CHALLENGE_WALLET_ROLE_META,
  ChallengeWalletConfigError,
  inspectChallengeWalletEnv,
  loadChallengeWalletConfigFromAddresses,
  loadChallengeWalletConfigFromEnv,
  type ChallengeWalletConfig,
} from './config.js';
import { createReadOnlyRpc } from './rpc-adapter.js';
import {
  EXPECTED_RPC_URL,
  renderReadinessMarkdown,
  serializeReadinessReport,
  verifyChallengeWalletReadiness,
} from './readiness.js';

const REPORT_DIR = join('reports', 'challenge-wallets');

function hasFlag(name: string): boolean {
  return process.argv.slice(2).includes(name);
}

function printEnvInspection(): void {
  const inspections = inspectChallengeWalletEnv(process.env);
  console.log('Challenge wallet env inspection (names and shape only, no values):');
  console.log('');
  for (const item of inspections) {
    console.log(
      `  ${item.name}: ${item.shape}` +
        (item.shape === 'present' ? ` length=${item.length} prefix="${item.prefix}"` : ''),
    );
  }
  console.log('');
  console.log('No private key value has been read, printed, or transmitted.');
}

function resolveConfig(): ChallengeWalletConfig {
  const addresses = {
    A: process.env['CHALLENGE_WALLET_A_ADDRESS']?.trim() ?? '',
    B: process.env['CHALLENGE_WALLET_B_ADDRESS']?.trim() ?? '',
    C: process.env['CHALLENGE_WALLET_C_ADDRESS']?.trim() ?? '',
  };

  // --derive opts in to local key usage. Never automatic.
  if (hasFlag('--derive')) {
    return loadChallengeWalletConfigFromEnv(process.env);
  }

  const haveAllAddresses = addresses.A && addresses.B && addresses.C;
  if (haveAllAddresses) {
    return loadChallengeWalletConfigFromAddresses(addresses);
  }

  // No public addresses and no --derive: check whether keys exist, and if so
  // explain the safe options rather than silently reading them.
  const keysPresent = inspectChallengeWalletEnv(process.env).every(
    (i) => i.shape === 'present',
  );
  if (keysPresent) {
    throw new ChallengeWalletConfigError(
      'MISSING_PUBLIC_ADDRESS',
      'Private keys are present but public addresses were not supplied. ' +
        'Re-run with --derive to derive addresses locally (read-only), ' +
        'or supply CHALLENGE_WALLET_A_ADDRESS / _B_ / _C_.',
    );
  }

  throw new ChallengeWalletConfigError(
    'MISSING_PRIVATE_KEY',
    'No challenge wallet configuration available. Supply public addresses ' +
      '(CHALLENGE_WALLET_A_ADDRESS / _B_ / _C_) or run with --env-file=.env --derive.',
  );
}

async function main(): Promise<number> {
  if (hasFlag('--inspect')) {
    printEnvInspection();
    return 0;
  }

  let config: ChallengeWalletConfig;
  try {
    config = resolveConfig();
  } catch (error) {
    if (error instanceof ChallengeWalletConfigError) {
      console.error(`Configuration error (${error.code}): ${error.message}`);
      return 2;
    }
    throw error;
  }

  // Public data only.
  console.log(`Challenge wallet configuration resolved (mode: ${config.mode})`);
  for (const wallet of config.wallets) {
    console.log(`  role ${wallet.role}: ${wallet.address}  [${wallet.quotaSemantics}]`);
  }
  console.log('');

  const rpcUrl = process.env['PHAROS_RPC_URL']?.trim() || EXPECTED_RPC_URL;
  const rpc = createReadOnlyRpc(rpcUrl);

  console.log(`Running read-only verification against ${rpcUrl} ...`);
  const report = await verifyChallengeWalletReadiness({ rpc, config });

  console.log('');
  console.log(renderReadinessMarkdown(report));

  if (hasFlag('--write')) {
    mkdirSync(REPORT_DIR, { recursive: true });
    // Machine-generated snapshot. The authoritative narrative report is
    // WALLET_READINESS_REPORT.md, which is hand-authored and NOT overwritten
    // by this CLI.
    const jsonPath = join(REPORT_DIR, 'wallet-readiness.json');
    const mdPath = join(REPORT_DIR, 'wallet-readiness.md');
    writeFileSync(jsonPath, serializeReadinessReport(report) + '\n', 'utf8');
    writeFileSync(mdPath, renderReadinessMarkdown(report), 'utf8');
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${mdPath}`);
  }

  console.log('');
  console.log('Transactions signed: 0');
  console.log('Transactions broadcast: 0');
  console.log('Sponsorship quota consumed: NONE');
  console.log('Private keys exposed: NO');

  return report.verdict === 'READY_FOR_AUTHORIZATION' ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    // Last-resort handler: print the message only. Config errors are already
    // value-free; unexpected errors are summarised without request payloads.
    console.error(
      'Fatal:',
      error instanceof Error ? error.message : 'unexpected failure',
    );
    process.exitCode = 1;
  });
