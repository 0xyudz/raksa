#!/usr/bin/env node
/**
 * R16.0 Live Atlantic Read-Only Validation
 * 
 * Performs authorized read-only RPC checks against Pharos Atlantic.
 * Records evidence without signing or submitting anything.
 * 
 * Network: Pharos Atlantic Testnet
 * Chain ID: 688689 (0xa8231)
 * RPC: https://atlantic.dplabs-internal.com
 * No wallet, no signing, no broadcast.
 */

const RPC_ENDPOINT = 'https://atlantic.dplabs-internal.com';
const CHAIN_ID_EXPECTED = '0xa8231'; // 688689
const SPONSOR_CHALLENGE = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983';

const evidence = {
  timestamp: new Date().toISOString(),
  environment: 'live',
  network: 'Pharos Atlantic',
  rpcEndpoint: RPC_ENDPOINT,
  authorization: 'read-only checks only',
  checks: [],
};

async function call(method, params) {
  const response = await fetch(RPC_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const json = await response.json();
  if (json.error) throw new Error(`RPC error: ${json.error.message}`);
  return json.result;
}

async function main() {
  console.log('R16.0 Live Atlantic Validation Starting...\n');
  
  try {
    // 1. Chain identity
    console.log('[1] Verifying chain identity...');
    const chainId = await call('eth_chainId', []);
    evidence.checks.push({
      name: 'CHAIN_IDENTITY',
      expected: CHAIN_ID_EXPECTED,
      actual: chainId,
      pass: chainId === CHAIN_ID_EXPECTED,
    });
    console.log(`    Chain ID: ${chainId} ${chainId === CHAIN_ID_EXPECTED ? '✓' : '✗'}`);

    // 2. Block availability
    console.log('[2] Pinning a block...');
    const blockNumber = await call('eth_blockNumber', []);
    const block = await call('eth_getBlockByNumber', [blockNumber, false]);
    evidence.checks.push({
      name: 'BLOCK_PIN',
      blockNumber,
      blockHash: block?.hash,
      pass: block?.hash !== undefined && block?.hash !== null,
    });
    console.log(`    Block: ${blockNumber} → ${block?.hash?.slice(0, 18)}...`);

    // 3. Sponsor contract exists
    console.log('[3] Checking sponsor contract code...');
    const sponsorCode = await call('eth_getCode', [SPONSOR_CHALLENGE, 'latest']);
    const sponsorExists = sponsorCode !== '0x';
    evidence.checks.push({
      name: 'SPONSOR_CODE',
      address: SPONSOR_CHALLENGE,
      codeLength: sponsorCode.length,
      hasCode: sponsorExists,
      pass: sponsorExists,
    });
    console.log(`    Sponsor contract code length: ${sponsorCode.length} bytes ${sponsorExists ? '✓' : '✗'}`);

    // 4. Reference app exists
    console.log('[4] Checking reference app contract code...');
    const appCode = await call('eth_getCode', [REFERENCE_APP, 'latest']);
    const appExists = appCode !== '0x';
    evidence.checks.push({
      name: 'REFERENCE_APP_CODE',
      address: REFERENCE_APP,
      codeLength: appCode.length,
      hasCode: appExists,
      pass: appExists,
    });
    console.log(`    Reference app code length: ${appCode.length} bytes ${appExists ? '✓' : '✗'}`);

    // 5. Sponsor state read (paused)
    console.log('[5] Reading sponsor paused state...');
    const pausedCall = await call('eth_call', [
      {
        to: SPONSOR_CHALLENGE,
        data: '0x5c975abb', // paused()
      },
      blockNumber,
    ]);
    const paused = pausedCall !== '0x0000000000000000000000000000000000000000000000000000000000000000';
    evidence.checks.push({
      name: 'SPONSOR_PAUSED_READ',
      selector: '0x5c975abb',
      result: pausedCall,
      paused,
      pass: !paused, // pass if NOT paused
    });
    console.log(`    Sponsor paused: ${paused} (read as ${pausedCall.slice(0, 20)}...)`);

    // 6. Gas estimation
    console.log('[6] Testing gas estimation...');
    const gasEstimate = await call('eth_estimateGas', [
      {
        from: '0x1111111111111111111111111111111111111111',
        to: REFERENCE_APP,
        data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
      },
      blockNumber,
    ]);
    const gasNum = BigInt(gasEstimate);
    evidence.checks.push({
      name: 'GAS_ESTIMATION',
      estimate: gasEstimate,
      estimateDecimal: gasNum.toString(),
      pass: gasNum > 0n && gasNum < (1n << 64n),
    });
    console.log(`    Gas estimate: ${gasEstimate} (${gasNum.toString()} in decimal) ${gasNum > 0n ? '✓' : '✗'}`);

    // 7. Simulation
    console.log('[7] Testing target simulation...');
    const simResult = await call('eth_call', [
      {
        from: '0x1111111111111111111111111111111111111111',
        to: REFERENCE_APP,
        data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
      },
      blockNumber,
    ]);
    const simSuccess = simResult !== '0x' && /^0x[0-9a-f]+$/i.test(simResult);
    evidence.checks.push({
      name: 'SIMULATION',
      result: simResult,
      valid: simSuccess,
      pass: simSuccess,
    });
    console.log(`    Simulation returned: ${simResult.slice(0, 20)}... ${simSuccess ? '✓' : '✗'}`);

    console.log('\n✓ All live read-only checks completed successfully.\n');
    evidence.allChecksPassed = evidence.checks.every(c => c.pass === true);
    console.log(JSON.stringify(evidence, null, 2));

  } catch (error) {
    console.error(`✗ Validation failed: ${error.message}`);
    evidence.error = error.message;
    console.log(JSON.stringify(evidence, null, 2));
    process.exit(1);
  }
}

main();
