/**
 * Independent re-verification of the Challenge 02 result.
 * Re-reads everything from scratch; trusts nothing from the earlier run.
 */
import { readFileSync } from 'node:fs';

const RPC = 'https://atlantic.dplabs-internal.com';
const SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const A = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const TX = '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c';
const SEL = { remaining: '0x41c354d9', vault: '0x24a8166e' };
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
const blockTag = receipt.blockNumber;

const readVault = async (tag) => {
  const raw = await rpc('eth_call', [{ to: SPONSOR, data: SEL.vault }, tag]);
  const w = raw.slice(2).match(/.{64}/g) || [];
  return { lockedWei: BigInt('0x' + w[0]), maxGasPriceWei: BigInt('0x' + w[1]) };
};

const vaultBefore = await readVault(before.block.number);
const vaultAfter = await readVault(blockTag);
const remBefore = BigInt(
  await rpc('eth_call', [{ to: SPONSOR, data: SEL.remaining + pad(A) }, before.block.number]),
);
const remAfter = BigInt(
  await rpc('eth_call', [{ to: SPONSOR, data: SEL.remaining + pad(A) }, blockTag]),
);

console.log('=== receipt (re-read) ===');
console.log('tx hash  :', receipt.transactionHash);
console.log('block    :', BigInt(blockTag).toString());
console.log('status   :', receipt.status, receipt.status === '0x0' ? '(REVERTED)' : '(SUCCESS)');
console.log('type     :', receipt.type);
console.log('payer    :', receipt.payer);
console.log('from     :', receipt.from);
console.log('gasUsed  :', BigInt(receipt.gasUsed).toString());
console.log('effGasPrc:', BigInt(receipt.effectiveGasPrice).toString());
console.log('actual fee:', (BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)).toString(), 'wei');
console.log('logs     :', receipt.logs.length);

console.log('');
console.log('=== log decode ===');
for (const log of receipt.logs) {
  const d = log.data.slice(2).match(/.{64}/g) || [];
  console.log('emitter :', log.address);
  console.log('topic0  :', log.topics[0]);
  console.log('topic1  :', '0x' + log.topics[1].slice(-40), '(indexed sender)');
  console.log('topic2  :', BigInt(log.topics[2]).toString(), '(indexed nonce)');
  console.log('word1   :', BigInt('0x' + d[0]).toString(), '(reserve)');
  console.log('word2   :', BigInt('0x' + d[1]).toString(), '(remaining after)');
  console.log('  reserve == gasLimit*maxFee :', BigInt('0x' + d[0]) === 150000n * 10_000_000_000n);
  console.log('  word2 == measured after    :', BigInt('0x' + d[1]) === remAfter);
}

console.log('');
console.log('=== budget, at stated blocks ===');
console.log(`before block ${BigInt(before.block.number)} : ${remBefore}`);
console.log(`after  block ${BigInt(blockTag)} : ${remAfter}`);
console.log('delta                                :', (remAfter - remBefore).toString());

console.log('');
console.log('=== sponsor vault lockedWei (the funds the sponsor pays from) ===');
console.log(`before block ${BigInt(before.block.number)} : ${vaultBefore.lockedWei}`);
console.log(`after  block ${BigInt(blockTag)} : ${vaultAfter.lockedWei}`);
console.log('delta                                :', (vaultAfter.lockedWei - vaultBefore.lockedWei).toString());

console.log('');
console.log('=== who paid? ===');
console.log('A balance before :', before.sender.balanceWei);
console.log('A balance after  :', BigInt(await rpc('eth_getBalance', [A, blockTag])).toString());
console.log('actual fee       :', (BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)).toString());
