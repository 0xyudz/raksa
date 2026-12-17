#!/usr/bin/env node
/**
 * R17.2 — Read-only sponsor/quota state snapshot
 *
 * Issues ONLY read-only JSON-RPC (eth_chainId/eth_blockNumber/eth_getBlockByNumber/
 * eth_getBalance/eth_getTransactionCount/eth_call). No signing, no broadcast,
 * no key material read here (addresses are public and passed as arguments).
 */

const RPC = process.env.PHAROS_RPC_URL || 'https://atlantic.dplabs-internal.com';
const CHALLENGE_SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';

const WALLETS = {
  A: '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc',
  B: '0x1ECF2e86407315b01D9F6FE78376852b9D8dF5b4',
  C: '0xDF25bca3F4F3E5DC05e5aA76C7F2955a344cC81E',
};

const SEL = {
  paused: '0x5c975abb',
  allowedTarget: '0x73a8c682',
  allowedSelector: '0xe0615b01',
  maxGasLimitPerTx: '0xac42f2d4',
  vaultStatus: '0x24a8166e',
  granted: '0x85aa6e09',
  remainingBudget: '0x41c354d9',
};

let id = 0;
async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

const pad = (addr) => '0x' + addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const wordToBigInt = (hex) => BigInt(hex);
const wordToBool = (hex) => BigInt(hex) !== 0n;
const wordToAddress = (hex) => '0x' + hex.slice(-40);
const wordToBytes4 = (hex) => '0x' + hex.slice(2, 10);

async function callData(to, data, blockTag) {
  return rpc('eth_call', [{ to, data }, blockTag]);
}

async function main() {
  const chainId = await rpc('eth_chainId', []);
  const blockNumber = await rpc('eth_blockNumber', []);
  const block = await rpc('eth_getBlockByNumber', [blockNumber, false]);

  const sponsor = {
    paused: wordToBool(await callData(CHALLENGE_SPONSOR, SEL.paused, blockNumber)),
    allowedTarget: wordToAddress(await callData(CHALLENGE_SPONSOR, SEL.allowedTarget, blockNumber)),
    allowedSelector: wordToBytes4(await callData(CHALLENGE_SPONSOR, SEL.allowedSelector, blockNumber)),
    maxGasLimitPerTx: wordToBigInt(await callData(CHALLENGE_SPONSOR, SEL.maxGasLimitPerTx, blockNumber)).toString(),
  };

  const vaultRaw = await callData(CHALLENGE_SPONSOR, SEL.vaultStatus, blockNumber);
  const vaultWords = vaultRaw.slice(2).match(/.{64}/g) || [];
  sponsor.vaultStatus = {
    lockedWei: vaultWords[0] ? BigInt('0x' + vaultWords[0]).toString() : null,
    maxGasPriceWei: vaultWords[1] ? BigInt('0x' + vaultWords[1]).toString() : null,
    pendingExitWei: vaultWords[2] ? BigInt('0x' + vaultWords[2]).toString() : null,
    exitReadyBlock: vaultWords[3] ? BigInt('0x' + vaultWords[3]).toString() : null,
  };

  const accounts = {};
  for (const [role, address] of Object.entries(WALLETS)) {
    const balance = await rpc('eth_getBalance', [address, blockNumber]);
    const nonce = await rpc('eth_getTransactionCount', [address, blockNumber]);
    const granted = wordToBool(await callData(CHALLENGE_SPONSOR, SEL.granted + pad(address).slice(2), blockNumber));
    const remaining = wordToBigInt(
      await callData(CHALLENGE_SPONSOR, SEL.remainingBudget + pad(address).slice(2), blockNumber),
    );
    accounts[role] = {
      address,
      balanceWei: BigInt(balance).toString(),
      balancePhrs: (Number(BigInt(balance)) / 1e18).toFixed(6),
      nonce: BigInt(nonce).toString(),
      granted,
      remainingBudgetWei: remaining.toString(),
    };
  }

  const out = {
    timestamp: new Date().toISOString(),
    network: 'Pharos Atlantic Testnet',
    rpc: RPC,
    chainId,
    expectedChainId: '0xa8231',
    chainIdVerified: chainId === '0xa8231',
    block: { number: blockNumber, hash: block.hash, timestamp: block.timestamp },
    challengeSponsor: { address: CHALLENGE_SPONSOR, ...sponsor },
    accounts,
    readOnly: true,
    signed: false,
    broadcast: false,
  };
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
