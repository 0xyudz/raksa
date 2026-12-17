/**
 * Step 1 of the approved plan: capture the "before" state and evaluate all
 * seven abort conditions. READ-ONLY. Cannot sign, cannot broadcast.
 * Writes evidence/step2/challenge02-before.json only if every condition passes.
 */
import { writeFileSync } from 'node:fs';

const RPC = 'https://atlantic.dplabs-internal.com';
const SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const A = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983';
const SEL = {
  paused: '0x5c975abb',
  allowedTarget: '0x73a8c682',
  allowedSelector: '0xe0615b01',
  maxGasLimitPerTx: '0xac42f2d4',
  vaultStatus: '0x24a8166e',
  remainingBudget: '0x41c354d9',
};
const EXPECTED_NONCE = 2n;
const GAS_LIMIT = 150000n;
const MAX_FEE = 10_000_000_000n;
const REQUIRED_RESERVE = GAS_LIMIT * MAX_FEE;

let id = 0;
async function rpc(method, params) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: AbortSignal.timeout(20000),
      });
      const json = await res.json();
      if (json.error) throw new Error(`${method}: ${json.error.message}`);
      return json.result;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

const pad = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const word = (hex) => BigInt(hex);

const blockNumber = await rpc('eth_blockNumber', []);
const block = await rpc('eth_getBlockByNumber', [blockNumber, false]);
const chainId = await rpc('eth_chainId', []);

const call = async (data) => rpc('eth_call', [{ to: SPONSOR, data }, blockNumber]);

const paused = (await call(SEL.paused)) !== '0x' && word(await call(SEL.paused)) !== 0n;
const allowedTarget = '0x' + (await call(SEL.allowedTarget)).slice(-40);
const allowedSelector = '0x' + (await call(SEL.allowedSelector)).slice(2, 10);
const maxGasLimitPerTx = word(await call(SEL.maxGasLimitPerTx));
const vaultRaw = await call(SEL.vaultStatus);
const vaultWords = vaultRaw.slice(2).match(/.{64}/g) || [];
const maxGasPriceWei = BigInt('0x' + vaultWords[1]);
const remainingBudget = word(await call(SEL.remainingBudget + pad(A)));
const nonce = word(await rpc('eth_getTransactionCount', [A, blockNumber]));
const aBalance = word(await rpc('eth_getBalance', [A, blockNumber]));
const sponsorBalance = word(await rpc('eth_getBalance', [SPONSOR, blockNumber]));

const conditions = [
  ['chain id is Atlantic', chainId === '0xa8231', chainId],
  ['A nonce is still 2', nonce === EXPECTED_NONCE, nonce.toString()],
  ['allowedTarget unchanged', allowedTarget === REFERENCE_APP, allowedTarget],
  ['allowedSelector is run(uint256)', allowedSelector === '0xa444f5e9', allowedSelector],
  ['sponsor not paused', paused === false, String(paused)],
  ['maxGasLimitPerTx >= 150000', maxGasLimitPerTx >= GAS_LIMIT, maxGasLimitPerTx.toString()],
  ['maxGasPriceWei >= 10 gwei', maxGasPriceWei >= MAX_FEE, maxGasPriceWei.toString()],
  ['remainingBudget >= 0.0015 PROS', remainingBudget >= REQUIRED_RESERVE, remainingBudget.toString()],
];

console.log(`block ${blockNumber} = ${BigInt(blockNumber)}  hash ${block.hash}`);
console.log('');
let allPass = true;
for (const [label, ok, value] of conditions) {
  if (!ok) allPass = false;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(34)} ${value}`);
}
console.log('');
console.log('A balance       :', aBalance.toString(), 'wei');
console.log('Sponsor balance :', sponsorBalance.toString(), 'wei');
console.log('');

if (!allPass) {
  console.log('ABORT — a condition failed. Nothing was sent.');
  process.exitCode = 1;
} else {
  const record = {
    capturedAt: new Date().toISOString(),
    purpose: 'Challenge 02 "before" snapshot for the approved run(0) broadcast',
    readOnly: true,
    signed: false,
    broadcast: false,
    rpc: RPC,
    chainId,
    block: { number: blockNumber, decimal: BigInt(blockNumber).toString(), hash: block.hash },
    sponsor: {
      address: SPONSOR,
      paused,
      allowedTarget,
      allowedSelector,
      maxGasLimitPerTx: maxGasLimitPerTx.toString(),
      vaultStatus: {
        lockedWei: vaultWords[0] ? BigInt('0x' + vaultWords[0]).toString() : null,
        maxGasPriceWei: maxGasPriceWei.toString(),
        pendingExitWei: vaultWords[2] ? BigInt('0x' + vaultWords[2]).toString() : null,
        exitReadyBlock: vaultWords[3] ? BigInt('0x' + vaultWords[3]).toString() : null,
      },
      balanceWei: sponsorBalance.toString(),
    },
    sender: {
      address: A,
      nonce: nonce.toString(),
      balanceWei: aBalance.toString(),
      remainingBudgetWei: remainingBudget.toString(),
    },
    plannedTransaction: {
      hash: '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c',
      to: REFERENCE_APP,
      data: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000000',
      gasLimit: GAS_LIMIT.toString(),
      maxFeePerGasWei: MAX_FEE.toString(),
      nonce: EXPECTED_NONCE.toString(),
      requiredReserveWei: REQUIRED_RESERVE.toString(),
    },
    abortConditions: conditions.map(([label, ok, value]) => ({ label, passed: ok, observed: String(value) })),
  };
  writeFileSync('evidence/step2/challenge02-before.json', JSON.stringify(record, null, 2), 'utf8');
  console.log('All conditions passed. Before-state written to evidence/step2/challenge02-before.json');
  console.log('Nothing was sent. The broadcast is a separate, explicitly confirmed step.');
}
