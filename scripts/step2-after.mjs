/**
 * Step 3: read the receipt and the "after" state at the receipt's own block.
 * READ-ONLY. Cannot sign, cannot broadcast.
 */
import { writeFileSync } from 'node:fs';

const RPC = 'https://atlantic.dplabs-internal.com';
const SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
const A = '0xEE860B6c3bc592459f3566dfBCC376CC057330Bc';
const TX = '0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c';
const SEL_REMAINING = '0x41c354d9';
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

/* Poll for the receipt: a broadcast is not an inclusion. */
let receipt = null;
for (let i = 0; i < 40; i += 1) {
  receipt = await rpc('eth_getTransactionReceipt', [TX]);
  if (receipt !== null) break;
  await new Promise((r) => setTimeout(r, 3000));
}

if (receipt === null) {
  console.log('NOT_FOUND: no receipt after ~120s. This is NOT proof of failure —');
  console.log('the transaction may still be pending. Do not resend.');
  process.exitCode = 1;
} else {
  const blockTag = receipt.blockNumber;
  const block = await rpc('eth_getBlockByNumber', [blockTag, false]);
  const remainingAfter = BigInt(
    await rpc('eth_call', [{ to: SPONSOR, data: SEL_REMAINING + pad(A) }, blockTag]),
  );
  const aBalanceAfter = BigInt(await rpc('eth_getBalance', [A, blockTag]));
  const sponsorBalanceAfter = BigInt(await rpc('eth_getBalance', [SPONSOR, blockTag]));

  const before = JSON.parse(
    (await import('node:fs')).readFileSync('evidence/step2/challenge02-before.json', 'utf8'),
  );
  const remainingBefore = BigInt(before.sender.remainingBudgetWei);
  const aBalanceBefore = BigInt(before.sender.balanceWei);

  const record = {
    capturedAt: new Date().toISOString(),
    purpose: 'Challenge 02 on-chain result: run(0) approved-then-reverted',
    readOnly: true,
    rpc: RPC,
    transactionHash: TX,
    receipt: {
      blockNumber: blockTag,
      blockNumberDecimal: BigInt(blockTag).toString(),
      blockHash: block.hash,
      status: receipt.status,
      gasUsed: BigInt(receipt.gasUsed).toString(),
      effectiveGasPrice: receipt.effectiveGasPrice ? BigInt(receipt.effectiveGasPrice).toString() : null,
      from: receipt.from,
      to: receipt.to,
      transactionType: receipt.type,
      payer: receipt.payer ?? null,
      logs: receipt.logs.map((log) => ({
        address: log.address,
        topics: log.topics,
        data: log.data,
      })),
    },
    budget: {
      beforeBlock: before.block.number,
      beforeBlockDecimal: before.block.decimal,
      beforeWei: remainingBefore.toString(),
      afterBlock: blockTag,
      afterBlockDecimal: BigInt(blockTag).toString(),
      afterWei: remainingAfter.toString(),
      deltaWei: (remainingAfter - remainingBefore).toString(),
      changed: remainingAfter !== remainingBefore,
    },
    balances: {
      senderBeforeWei: aBalanceBefore.toString(),
      senderAfterWei: aBalanceAfter.toString(),
      senderDeltaWei: (aBalanceAfter - aBalanceBefore).toString(),
      sponsorAfterWei: sponsorBalanceAfter.toString(),
    },
    logCount: receipt.logs.length,
  };

  writeFileSync('evidence/step2/challenge02-receipt.json', JSON.stringify(record, null, 2), 'utf8');

  console.log('block           :', BigInt(blockTag).toString());
  console.log('blockHash       :', block.hash);
  console.log('status          :', receipt.status);
  console.log('gasUsed         :', BigInt(receipt.gasUsed).toString());
  console.log('effectiveGasPrice:', record.receipt.effectiveGasPrice);
  console.log('type            :', receipt.type);
  console.log('payer           :', receipt.payer ?? '(not reported)');
  console.log('logs            :', receipt.logs.length);
  for (const log of receipt.logs) {
    console.log('   address:', log.address);
    console.log('   topics :', log.topics.join(' | '));
    console.log('   data   :', log.data);
  }
  console.log('');
  console.log('remainingBudget before:', remainingBefore.toString());
  console.log('remainingBudget after :', remainingAfter.toString());
  console.log('delta                 :', record.budget.deltaWei);
  console.log('budget changed        :', record.budget.changed);
  console.log('');
  console.log('A balance delta       :', record.balances.senderDeltaWei);
  console.log('Sponsor balance after :', record.balances.sponsorAfterWei);
}
