# Submission Boundary & Fee Attribution Proof

- **Environment**: Pharos Atlantic Testnet (Chain ID `688689` / `0xa8231`)
- **Secret Scan**: Passed — no configured key or private-key assignment is present in this file or in any committed evidence artifact; `.env` is gitignored and was never staged.
- **Attribution Method**: Per-transaction `0x53` envelope, `receipt.gasUsed * effectiveGasPrice`, sender balance delta, and decoded payer logs (independent of shared Vault balance noise).
- **Baseline commit**: `5f065eb8f992502f836e3ec35d4305a2102b1e63` (`main`, UI frozen)
- **Evidence commit**: `389620ae2f57d4e002a36dd4930d870b1316f342` (`main`) — the commit that adds `evidence/final/` and this file
- **Kit verification commit**: `29ace8d` (`main`) — *"Verify official starter kit v0.20.0 read-only against RAKSA evidence"* (2026-12-18) adds `evidence/kit-v0.20.0/` and this section
- **Official starter kit verified**: `v0.20.0` at commit `9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d` (`main`, clean tree). See §"Official kit v0.20.0 verification" below.
- **Fee-attribution correction**: R18.3 (see §"Fee attribution correction (R18.3)" below). The receipt `payer` field is **not** payment proof.
- **License status**: `UNLICENSED` in `package.json` — no license has been selected by the project owner (see `LICENSE`).
- **Generated**: 2026-12-17 (kit verification appended 2026-12-18; R18.3 fee-attribution note appended 2026-12-18)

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

### Fee attribution correction (R18.3)

**The receipt `payer` field is not payment proof.** All four `0x53` receipts
above carry `payer = 0xfa219F1493D5ee63cEbC266327E40F0A299D431B` (the sponsor),
**including tx C, where the sender actually paid.** The field echoes the payer
the transaction *declared*; it does not report who was debited.

RAKSA's Receipt Inspector (`GET /api/receipt`) and the CLI `receipt` command
were corrected accordingly. They now report, separately:

| Field | Meaning |
| --- | --- |
| `feeBearer` | `SPONSOR` (sender delta `0`) · `SENDER` (delta exactly `−(gasUsed × effectiveGasPrice)`) · `MIXED_OR_UNEXPLAINED` (any other delta) · `UNVERIFIED` (balance unreadable — an absent observation, never assumed `0`) |
| `sponsorPayment` | `SPONSOR_QUOTA_RESERVED` (a decoded `QuotaReserved` log) · `SPONSOR_PAYER_REPORTED_UNCONFIRMED` (receipt `payer` only) · `SENDER_PAID_NO_SPONSOR_EVIDENCE` · `CONFLICTING_EVIDENCE` · `UNVERIFIED` |
| `senderBalance` | The two `eth_getBalance` reads at `blockNumber − 1` and `blockNumber`, and the recomputed delta (never trusted from a caller) |
| `quotaReservations` | Decoded `QuotaReserved` logs; empty means quota consumption is **unknown**, not zero |

The balance delta is always recomputed from the two reads. Read-only: two
`eth_getBalance` calls and one `eth_getTransactionReceipt`, all on the allowlist.

### Receipt verification for Challenge 02 (`./lab inspect`, read-only)

The existing Challenge 02 receipt
`0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c` was
re-verified with the official kit's `./lab inspect` command (read-only; the
receipt was fetched, nothing was broadcast). The kit's forensics engine accepts
the receipt and labels the sponsor log `CHALLENGE_QUOTA_RESERVED`; see
[`evidence/kit-v0.20.0/kit-inspect-existing-receipts.json`](evidence/kit-v0.20.0/kit-inspect-existing-receipts.json).

The distinction that matters: **a vault balance change alone is not final
proof.** Attribution here rests on three independent signals agreeing — the
sender balance delta (`0`), the decoded `QuotaReserved` log, and the sponsor's
per-sender budget change (`−1.5e15` wei) — not on the vault balance alone and
not on the receipt `payer` field. Where those signals disagree or are
unreadable, RAKSA reports `CONFLICTING_EVIDENCE` / `UNVERIFIED` / `INCONCLUSIVE`
rather than guessing between *sponsor declined*, *sponsor approved but target
reverted*, *sender paid*, and *sponsor paid*.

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

## Official kit v0.20.0 verification

The official starter kit was checked out at exactly **`v0.20.0`** —
`9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d`, branch `main`, clean tree — and run
**read-only** against Pharos Atlantic. Nothing was broadcast.

| Step | Official command | Result |
| --- | --- | --- |
| Preflight | `node scripts/lab.mjs preflight` | `ATLANTIC_PREFLIGHT_OK`, block 34,870,326, chain 688689, gas price 10 gwei, `warnings: []` |
| Challenge 01 dry-run | `node challenges/01-identity-and-call-isolation.mjs` | C spoof → `InsufficientBudget`; A tamper → `NonZeroValue`; B control → `Approved`. All three `PREVIEW_ONLY` |
| Challenge 02 dry-run | `node challenges/02-revert-and-ledger-forensics.mjs` | A `run(0)` → `Approved`, reserve `1.5e15` wei; direct `willPay` step → `PREVIEW_ONLY`; B control → `Approved` |
| Inspect existing receipts | `node scripts/lab.mjs inspect <txHash>` | The kit's own forensics engine accepts both RAKSA receipts and labels the sponsor log `CHALLENGE_QUOTA_RESERVED` |

Preflight account state: A `0.017` PROS remaining (granted), B `0.0085` (granted),
C `0` (not granted); vault locked `409.988421987` PROS; gas-price cap `20 gwei`;
`maxGasLimitPerTx` `300000`; `allowedTarget` `ReferenceApp`; `allowedSelector`
`0xa444f5e9`; `paused: false`.

**The kit reads `PRIVATE_KEY_A|B|C` from its own `.env` or the process
environment.** The kit has no `.env`. RAKSA ran the kit with those three
variables supplied in the child process environment only — no kit `.env` was
created, and no key value was printed, copied or committed. Addresses were
derived in-process and match A/B/C.

Artifacts: [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) —
`preflight.json`, `challenge01-dryrun.json`, `challenge02-dryrun.json`,
`kit-inspect-existing-receipts.json`, `reconciliation-with-existing-evidence.json`,
`missing-evidence-and-costs.json`, `event-topic-verification.json`.

### What the kit's invariants say about the existing evidence

Evaluated with the kit's own `isCleanControl` and `inspectTransactionForensics`:

| Invariant | Result | Basis |
| --- | --- | --- |
| `bControlClean` / `bControlIntact` | ✅ true | Kit `isCleanControl()` on tx `0xb9dfb9b8…` |
| `revertChargedToPayer` | ✅ true | Kit forensics on tx `0x7b30dce5…`: `0x53`, status 0, `sponsorApproved` true, sender delta 0, fee > 0 |
| `quotaSpentOnRevert` | ✅ true | A budget `18.5e15 → 17.0e15`, reservation `1.5e15` |
| `bBudgetIndependentOfA` | ✅ true | B budget `8.5e15` unchanged at blocks 34,436,792 and 34,436,810 |
| `cWasBlocked`, `aTamperBlocked` | ⚠️ preview only | Live `checkPayment` declined both; **no receipt** (not broadcast) |
| `directChargedToSender`, `directBudgetUntouched` | ❌ missing | No direct self-paid `0x02` `willPay` transaction exists |

---

## Artifacts

| Artifact | Content |
| --- | --- |
| [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json) | Re-verification of all four receipts: status, type, gas, fee, sender delta, logs |
| [`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json) | Live read-only `checkPayment` results for both official Challenge 01 vectors + quota snapshot |
| [`evidence/final/challenge01-budget-at-stated-blocks.json`](evidence/final/challenge01-budget-at-stated-blocks.json) | A and B budgets unchanged across C's included-reverted block |
| [`evidence/final/challenge02-budget-at-stated-blocks.json`](evidence/final/challenge02-budget-at-stated-blocks.json) | Historical `remainingBudgetWei` reads at eight stated block heights |
| [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) | Official starter-kit v0.20.0 preflight, Challenge 01 and 02 dry-run previews, kit `inspect` of existing receipts, invariant reconciliation, missing-evidence cost plan, event-topic verification |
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
- **Corrected 2026-12-18:** the sponsor reservation event **is**
  `QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)`.
  An earlier note hashed the signature with a `uint256` nonce
  (`0x568a9df1…`) and wrongly concluded the name was unverified. The correct
  `uint64` signature hashes to `0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599`,
  which is exactly the observed `topic[0]` and is present in the deployed
  `ChallengeSponsor` bytecode (6,483 bytes). The kit v0.20.0 decoder labels the
  same log `CHALLENGE_QUOTA_RESERVED`. See
  [`evidence/kit-v0.20.0/event-topic-verification.json`](evidence/kit-v0.20.0/event-topic-verification.json).
- Not claimed: that no quota refund will ever occur. No refund was observed
  through block 34,436,947 — that is the scope of the measurement.
- Not claimed: that the Challenge 02 kit kata passes its full invariant set.
  Two of its six invariants (`directChargedToSender`, `directBudgetUntouched`)
  require a direct self-paid `0x02` `willPay` call that has not been executed.
- Not claimed: that this submission has been accepted by the organizer.
