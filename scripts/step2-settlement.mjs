/**
 * Did the upfront reservation get settled/refunded to the actual fee?
 * The guide says: reserve gasLimit x maxFeePerGas, settle gasUsed x effectiveGasPrice.
 */
import { readFileSync } from 'node:fs';

const RPC = 'https://atlantic.dplabs-internal.com';
const SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const A = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const TX = '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c';
const SEL = { remaining: '0x41c354d9' };
const pad = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');

let id = 0;
async function rpc(method, params) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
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
      if (attempt === 5) throw error;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

const before = JSON.parse(readFileSync('evidence/step2/challenge02-before.json', 'utf8'));
const receipt = await rpc('eth_getTransactionReceipt', [TX]);
const receiptBlock = BigInt(receipt.blockNumber);

const budgetAt = async (tag) =>
  BigInt(await rpc('eth_call', [{ to: SPONSOR, data: SEL.remaining + pad(A) }, tag]));

const latest = await rpc('eth_blockNumber', []);
const latestDec = BigInt(latest);

const beforeBudget = BigInt(before.sender.remainingBudgetWei);
const atReceipt = await budgetAt(receipt.blockNumber);
const atLatest = await budgetAt(latest);

const fee = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice);
const reserve = 150000n * 10_000_000_000n;

console.log('block 34436792 (before)  :', beforeBudget.toString());
console.log('block', receiptBlock.toString(), '(receipt) :', atReceipt.toString());
console.log('block', latestDec.toString(), '(latest)  :', atLatest.toString());
console.log('');
console.log('reservation (gasLimit x maxFee) :', reserve.toString());
console.log('actual fee  (gasUsed x effGasPr):', fee.toString());
console.log('refund if settled               :', (reserve - fee).toString());
console.log('');
console.log('at receipt block, spent         :', (beforeBudget - atReceipt).toString());
console.log('at latest block,  spent         :', (beforeBudget - atLatest).toString());
console.log('');
console.log('spent at receipt == reserve     :', beforeBudget - atReceipt === reserve);
console.log('spent at latest  == actual fee  :', beforeBudget - atLatest === fee);
console.log('');
console.log('A balance now :', BigInt(await rpc('eth_getBalance', [A, 'latest'])).toString());
console.log('A balance bef :', before.sender.balanceWei);
const aNow = BigInt(await rpc('eth_getBalance', [A, 'latest']));
const aBef = BigInt(before.sender.balanceWei);
console.log('A delta       :', (aNow - aBef).toString());
console.log('A paid?       :', aNow !== aBef);
