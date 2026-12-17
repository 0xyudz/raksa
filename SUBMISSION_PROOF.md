# Submission Boundary & Fee Attribution Proof

- **Environment**: Pharos Atlantic Testnet (Chain ID `688689` / `0xa8231`)
- **Secret Scan**: Passed — no configured key or private-key assignment is present in this file or in any committed evidence artifact; `.env` is gitignored and was never staged.
- **Attribution Method**: Per-transaction `0x53` envelope, `receipt.gasUsed * effectiveGasPrice`, sender balance delta, and decoded payer logs (independent of shared Vault balance noise).
- **Baseline commit**: `5f065eb8f992502f836e3ec35d4305a2102b1e63` (`main`, UI frozen)
- **Evidence commit**: `389620ae2f57d4e002a36dd4930d870b1316f342` (`main`) — the commit that adds `evidence/final/` and this file
- **Generated**: 2026-12-17

> **Honest scope.** This file is compiled from artifacts that exist in this
> repository. It is **not** the output of `./lab proof-pack`, which scans and
> writes inside the starter-kit workspace. Every row below is re-verified
> read-only from the chain in
> [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json).
> No transaction was created for this submission.

---

## Confirmed On-Chain Transactions

| Step / Boundary | Type | Receipt Status | Sender | Actual Gas Fee | Fee Bearer | Explorer Link |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `R18.1 A — funded role (run(1))` | `0x53` | `0x1` success | `0xee860b6c...` | `0.000034266 PROS` | Sponsor (sender delta `0`) | [0x43109054...](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d) |
| `R18.1 B — clean control (run(1))` | `0x53` | `0x1` success | `0x1ecf2e86...` | `0.000034266 PROS` | Sponsor (sender delta `0`) | [0xb9dfb9b8...](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d) |
| `R18.1 C — zero quota (run(1), declined)` | `0x53` | `0x0` reverted | `0xdf25bca3...` | `0.000028612 PROS` | **Sender C** (delta `-28612000000000`) | [0xb3b00898...](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35) |
| `Challenge 02 — run(0) approved then target reverted` | `0x53` | `0x0` reverted | `0xee860b6c...` | `0.000034233 PROS` | Sponsor (sender delta `0`) | [0x7b30dce5...](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c) |

### Blocks, gas and sender deltas

| Transaction | Block | Gas used | Effective gas price | Actual fee (wei) | Sender balance delta (wei) | Logs |
| --- | --- | --- | --- | --- | --- | --- |
| A | 34,421,069 | 34,266 | 1 gwei | 34,266,000,000,000 | `0` | 1 |
| B | 34,421,113 | 34,266 | 1 gwei | 34,266,000,000,000 | `0` | 1 |
| C | 34,421,140 | 28,612 | 1 gwei | 28,612,000,000,000 | `−28,612,000,000,000` | 0 |
| Challenge 02 | 34,436,810 | 34,233 | 1 gwei | 34,233,000,000,000 | `0` | 1 |

### Fee attribution, by the rule the kit requires

| Question | Answer | How it is known |
| --- | --- | --- |
| Who paid for A and B? | The sponsor | `senderDeltaWei === 0n`; sponsor budget decreased; reservation log present. |
| Who paid for C? | **C itself** | `senderDeltaWei === −gasUsed × effectiveGasPrice`; no reservation log; C's budget stayed `0`. |
| Who paid for Challenge 02? | The sponsor | `senderDeltaWei === 0n`; sponsor budget −`1.5e15` wei; vault −`34,233,000,000,000` wei; reservation log present. |

A failed receipt alone cannot answer these questions. The sender balance delta
can, and it is measured here directly.

---

## Boundary verification

### Boundary 1 — Challenge 02: approved call whose target reverted (ON-CHAIN)

- **Transaction:** `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c`
- **Included:** block 34,436,810, type `0x53`
- **Execution:** reverted, `receipt.status = 0x0` (calldata `run(0)`; `ZeroInput()` established by `eth_call` at block 34,435,591)
- **Quota:** A `remainingBudgetWei` `18,500,000,000,000,000` (block 34,436,792) → `17,000,000,000,000,000` (block 34,436,810)
- **Sponsor paid:** vault `lockedWei` −`34,233,000,000,000` wei = `gasUsed × effectiveGasPrice`
- **Sender paid:** `0`
- **Preflight for these exact bytes:** `INCONCLUSIVE` / `GAS_UNVERIFIABLE` (the tool did **not** approve it)

### Boundary 2 — Challenge 01: identity & call isolation (READ-ONLY SPONSOR PREVIEW)

Official vectors from `pharos-challenge-kit/challenges/01-identity-and-call-isolation.mjs`:

| Vector | Sender | Payload | Sponsor `checkPayment` decision | Block |
| --- | --- | --- | --- | --- |
| C spoofing A via `payerData` | C | `abi.encode(address A, uint256 1)` in `payerData` | `SPONSOR_DECLINED` / `InsufficientBudget` (index 9) | 34,857,364 |
| A tampering `value = 1` | A | `run(1)` with `value = 1` wei | `SPONSOR_DECLINED` / `NonZeroValue` (index 6) | 34,857,374 |

A's budget was unchanged by both: `availableWei = 17,000,000,000,000,000` and
`remainingWeiAfterReserveWei = 17,000,000,000,000,000` on the value-tamper
evaluation.

**No receipt exists for either vector.** Both vectors were declined by the live
sponsor's own read-only view; neither was broadcast. Broadcasting them requires
an organizer decision about the challenge keys that were exposed earlier in the
project session (treated as compromised). See
[`ORGANIZER_UNBLOCKING_CHECKLIST.md`](ORGANIZER_UNBLOCKING_CHECKLIST.md).

### Control — Account B clean control (ON-CHAIN)

- Included in block 34,421,113, type `0x53`, `receipt.status = 0x1`
- `senderDeltaWei === 0n`
- Sponsor paid; reservation log present with `reserve = 1,500,000,000,000,000` and `remaining = 8,500,000,000,000,000`
- **Does not count as a boundary** (per the kit's acceptance rule)

---

## Artifacts

| Artifact | Content |
| --- | --- |
| [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json) | Re-verification of all four receipts: status, type, gas, fee, sender delta, logs |
| [`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json) | Live read-only `checkPayment` results for both official Challenge 01 vectors + quota snapshot |
| [`evidence/final/challenge01-budget-at-stated-blocks.json`](evidence/final/challenge01-budget-at-stated-blocks.json) | A and B budgets unchanged across C's included-reverted block |
| [`evidence/final/challenge02-budget-at-stated-blocks.json`](evidence/final/challenge02-budget-at-stated-blocks.json) | Historical `remainingBudgetWei` reads at eight stated block heights |
| [`evidence/step2/`](evidence/step2/) | Signed bytes, preflights, before-snapshot, submit response, receipt |
| [`reports/FINAL-SUBMISSION/`](reports/FINAL-SUBMISSION/) | Full submission package (gitignored; present in the working tree) |

---

## Reproduction Commands

```bash
# Offline — no chain access, no broadcast
npm ci
npm run build
npm test
node examples/basic-preflight/index.mjs
node examples/custom-policy/index.mjs

# Read-only — re-verify a receipt and its sender delta
node -e "
const RPC='https://atlantic.dplabs-internal.com';
const call=(m,p)=>fetch(RPC,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:m,params:p})}).then(r=>r.json()).then(j=>j.result);
(async()=>{
  const h='0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d';
  const r=await call('eth_getTransactionReceipt',[h]);
  const b=BigInt(r.blockNumber);
  const before=await call('eth_getBalance',['0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4','0x'+(b-1n).toString(16)]);
  const after =await call('eth_getBalance',['0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4',r.blockNumber]);
  console.log({status:r.status,type:r.type,gasUsed:r.gasUsed,delta:(BigInt(after)-BigInt(before)).toString(),logs:r.logs.length});
})();
"
# → { status: '0x1', type: '0x53', gasUsed: '0x85da', delta: '0', logs: 1 }

# Read-only — preflight a recorded envelope with the CLI
node dist/application/preflight/cli.js preflight \
  --envelope <recorded-example:run1> \
  --policy evidence/step2/policy-standard.json \
  --sponsor-role challenge --json
# → exit 0, APPROVED / ALL_CHECKS_PASSED, 12 checks

# NOT RUN — requires organizer confirmation about the exposed challenge keys
# node dist/application/preflight/cli.js submit --payload <hex> --broadcast
```

The starter kit's own workflow (run inside the kit directory, with the kit's
`.env` populated by the reviewer) remains available to an organizer:

```bash
cp .env.example .env   # Reviewer populates held-back A / B / C test keys
npm ci
./lab preflight
npm run challenge:01 -- --broadcast
npm run challenge:02 -- --broadcast
./lab proof-pack
```

---

## Not claimed

- Not claimed: that Challenge 01 has on-chain receipts. It does not.
- Not claimed: that RAKSA approved the Challenge 02 transaction. It returned
  `INCONCLUSIVE` / `GAS_UNVERIFIABLE`.
- Not claimed: that the sponsor reservation event is named `QuotaReserved`. The
  name is unverified; the log is reported by emitter, topic and decoded fields.
- Not claimed: that no quota refund will ever occur. No refund was observed
  through block 34,436,947 — that is the scope of the measurement.
- Not claimed: that this submission has been accepted by the organizer.
