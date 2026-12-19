/**
 * Preflight CLI exit codes, option helpers, usage text, and usage error.
 */

import { PHAROS_ATLANTIC_CONFIG } from '../../../network.js';

// Exit codes — one per decision class

export const EXIT_APPROVED = 0;
export const EXIT_DECLINED = 1;
export const EXIT_INCONCLUSIVE = 2;
export const EXIT_USAGE = 3;
export const EXIT_SUBMISSION = 4;

/** The exit code for a decision. Exported so a test can assert the mapping. */
export function exitCodeFor(result: { readonly outcome: string }): number {
  switch (result.outcome) {
    case 'APPROVED':
      return EXIT_APPROVED;
    case 'REJECTED':
    case 'DECLINED':
      return EXIT_DECLINED;
    case 'INCONCLUSIVE':
      return EXIT_INCONCLUSIVE;
    default:
      return EXIT_INCONCLUSIVE;
  }
}

// Argument parsing

/** Read the value of `--name value` or `--name=value`. */
export function flagValue(argv: readonly string[], name: string): string | undefined {
  const withEquals = argv.find((token) => token.startsWith(`${name}=`));
  if (withEquals) return withEquals.slice(name.length + 1);

  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) return undefined;
  return next;
}

export function hasFlag(argv: readonly string[], name: string): boolean {
  return argv.includes(name) || argv.some((token) => token.startsWith(`${name}=`));
}

/** A usage error: reported as exit 3, never as a decision. */
export class PreflightCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreflightCliUsageError';
  }
}

export const USAGE = `RAKSA — sponsored-transaction preflight (Pharos Atlantic, chain ${PHAROS_ATLANTIC_CONFIG.chainId})

Usage:
  node dist/application/preflight/cli.js <command> [options]

Commands:
  preflight   Verify a signed 0x53 envelope and decide APPROVED / REJECTED /
              INCONCLUSIVE using live chain state. Read-only.
  sign        Sign a transaction with a challenge wallet key and print the
              canonical 0x53 bytes. Offline. Never broadcasts.
  submit      Broadcast already-signed bytes. Requires --broadcast.
  receipt     Read the receipt of an ALREADY-INCLUDED transaction. Read-only.

preflight options:
  --envelope <hex>            Signed 0x53 envelope (required)
  --policy <path>             PolicySet JSON file (required: the verdict is the
                              caller's policy applied to verified bytes)
  --sponsor-role <role>       faucet | challenge | targeted (default challenge)
  --sponsor <address>         Explicit sponsor address, checked against the role
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --safety-margin-bps <n>     Optional gas safety margin (default 2000)
  --json                      Emit machine-readable JSON

sign options:
  --role <A|B|C>              Which challenge wallet signs (required)
  --to <address>              Callee
  --data <hex>                Calldata
  --gas-limit <n>             Gas limit
  --max-fee-per-gas <n>       maxFeePerGas in wei
  --nonce <n>                 Sender nonce (default 0)
  --value <n>                 Call value in wei (default 0)
  --priority-fee <n>          maxPriorityFeePerGas in wei (default 0)
  --payer <address>           Sponsor contract address (default: the role's)
  --payer-kind <contract|eoa> Default: contract
  --json                      Emit machine-readable JSON

submit options:
  --payload <hex>             Signed 0x53 bytes (or --payload-file <path>)
  --broadcast                 Required confirmation; without it nothing is sent
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --json                      Emit machine-readable JSON

receipt options:
  --tx-hash <hash>            The transaction hash to look up (required)
  --rpc-url <url>             Default: the configured Atlantic endpoint
  --json                      Emit machine-readable JSON

Global options:
  --version                   Print the package version and exit
  --help                      Print this text and exit

Exit codes:
  0 APPROVED/success, 1 REJECTED, 2 INCONCLUSIVE, 3 usage error,
  4 submission refused or failed.

The 'preflight' and 'sign' commands cannot sign-and-broadcast in one step, and
'submit' cannot sign. Signing and broadcasting are separate, separately
authorised actions.

'receipt' reads an ALREADY-INCLUDED transaction. It cannot cause inclusion, and
a null receipt means "pending or never sent", not "failed".`;
