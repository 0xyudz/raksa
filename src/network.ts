/**
 * RAKSA Network Configuration
 * Pharos Atlantic Testnet v18.0
 * 
 * This module provides network configuration and RPC connectivity
 * for Pharos Atlantic Testnet.
 */

export const PHAROS_ATLANTIC_CONFIG = {
  // Network identifiers
  chainId: 688689,
  chainName: 'Pharos Atlantic Testnet',
  nativeToken: 'PHRS',
  
  // RPC endpoints
  rpcUrl: 'https://atlantic.dplabs-internal.com',
  
  // Block explorer
  explorerUrl: 'https://atlantic.pharosscan.xyz',
  
  // Known sponsor contracts.
  //
  // R7.8 correction: `challengeSponsor` was previously MISSING here, which is
  // why the Step 2 A/B/C quota exercises had no payer to point at. The three
  // sponsors are NOT interchangeable — see `src/application/sponsor-roles.ts`
  // for the authoritative role model and the anti-substitution guard.
  //
  //   faucet     — Step 1 warmup only (daily allowance, any activated sender)
  //   challenge  — Step 2 A/B/C quota exercises (per-sender budget, ReferenceApp)
  //   targeted   — Step 3 participant apps only (target allowlist, no per-sender quota)
  sponsorAddresses: {
    faucet: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356',
    challenge: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
    targeted: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66',
  },

  // The single contract ChallengeSponsor is allowed to sponsor in Step 2.
  // Mirrors `allowedTarget` read from ChallengeSponsor itself.
  referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
  
  // Registry (Phase 1 discovered, access currently blocked)
  sponsorRegistry: {
    proxy: '0x6971878d08a820dcd2ac83a879752788ade4f6c5',
    implementation: '0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a',
  },
  
  // Transaction type for sponsored transactions
  sponsoredTransactionType: 0x53,
} as const;

export type NetworkConfig = typeof PHAROS_ATLANTIC_CONFIG;
