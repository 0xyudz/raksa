# Submission Boundary & Fee Attribution Proof

- **Environment**: Pharos Atlantic Testnet (Chain ID `688689` / `0xa8231`)
- **Secret Scan**: Passed — no configured key or private-key assignment is present in this file or in any committed evidence artifact; `.env` is gitignored and was never staged.
- **Attribution Method**: Per-transaction `0x53` envelope, `receipt.gasUsed * effectiveGasPrice`, sender balance delta, and decoded payer logs (independent of shared Vault balance noise).
- **Baseline commit**: `5f065eb8f992502f836e3ec35d4305a2102b1e63` (`main`, UI frozen)
- **Evidence commit**: `389620ae2f57d4e002a36dd4930d870b1316f342` (`main`) — the commit that adds `evidence/final/` and this file
- **Kit verification commit**: `29ace8d` (`main`) — *"Verify official starter kit v0.20.0 read-only against RAKSA evidence"* (2026-12-18) adds `evidence/kit-v0.20.0/` and this section
- **Official starter kit verified**: `v0.20.0` at commit `9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d` (`main`, clean tree). See §"Official kit v0.20.0 verification" below.
- **Fee-attribution correction**: R18.3 (see §"Fee attribution correction (R18.3)" below). The receipt `payer` field is **not** payment proof.
- **License status**: `UNLICENSED` in `package.json` — no license has been selected by the project owner (see `LICENSE` and §"Owner decisions" below).
- **Explorer links (R18.4)**: every transaction table below carries a `PharosScan` column. All four `/tx/<hash>` routes resolve (HTTP 200), but PharosScan is a client-rendered SPA with no public API, so the page body cannot confirm a transaction; the transaction facts are verified against the chain instead. See §"PharosScan explorer links — what was verified".
- **Evidence requirements reconciled (R18.4)**: see §"Submission evidence requirements (Step 2 guide reconciliation)".
- **Generated**: 2026-12-17 (kit verification appended 2026-12-18; R18.3 fee-attribution note appended 2026-12-18; R18.4 explorer links, evidence reconciliation and owner-decision notes appended 2026-12-18; R18.9 tracked-file and documentation references reconciled 2026-12-19; R19.2 API-safety and tarball-boundary counts reconciled 2026-12-19; R19.3 package-closure and test counts reconciled 2026-12-19; R19.4 reviewer-guide/demo-script registration and evidence-audit corrections applied 2026-12-19)

> **Honest scope.** This file is compiled from artifacts that exist in this
> repository. It is **not** the output of `./lab proof-pack`, which scans and
> writes inside the starter-kit workspace. Every row below is re-verified
> read-only from the chain in
> [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json).
> No transaction was created for this submission.

---

## Confirmed On-Chain Transactions

**Role of each transaction in this submission** (per the Step 2 guide's evidence rule):

| Transaction | Role in the submission |
| --- | --- |
| `Challenge 02 — run(0)` | **Boundary 1 — on-chain evidence.** Sponsor approved the call, the target reverted, the sponsor still paid. |
| `R18.1 C — zero quota` | Supporting on-chain evidence: a **declined** `0x53` where the **sender** paid. Not one of the two required boundaries. |
| `R18.1 A — funded role` | Supporting on-chain evidence: a sponsored success for wallet A (quota −1.5e15 wei, sender delta 0). Not one of the two required boundaries. |
| `R18.1 B — clean control` | **The successful control transaction.** It does **not** count as a boundary. |

**Boundary 2** (Challenge 01 identity and call isolation) has **no transaction**; it is a
reproducible read-only sponsor preview — see §"Boundary 2" below.

| Step / Boundary | Type | Receipt Status | Sender | Actual Gas Fee | Fee Bearer | PharosScan |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `R18.1 A — funded role (run(1))` | `0x53` | `0x1` success | `0xee860b6c...` | `0.000034266 PROS` | Sponsor (sender delta `0`) | [0x43109054…](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d) |
| `R18.1 B — clean control (run(1))` — **the control, not a boundary** | `0x53` | `0x1` success | `0x1ecf2e86...` | `0.000034266 PROS` | Sponsor (sender delta `0`) | [0xb9dfb9b8…](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d) |
| `R18.1 C — zero quota (run(1), declined)` | `0x53` | `0x0` reverted | `0xdf25bca3...` | `0.000028612 PROS` | **Sender C** (delta `-28612000000000`) | [0xb3b00898…](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35) |
| `Challenge 02 — run(0) approved then target reverted` — **Boundary 1** | `0x53` | `0x0` reverted | `0xee860b6c...` | `0.000034233 PROS` | Sponsor (sender delta `0`) | [0x7b30dce5…](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c) |

Full hashes and the exact explorer URLs are in §"PharosScan explorer links — what was verified".

### Blocks, gas and sender deltas

| Transaction | Block | Gas used | Effective gas price | Actual fee (wei) | Sender balance delta (wei) | Logs | PharosScan |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | 34,421,069 | 34,266 | 1 gwei | 34,266,000,000,000 | `0` | 1 | [0x43109054…](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d) |
| B (control) | 34,421,113 | 34,266 | 1 gwei | 34,266,000,000,000 | `0` | 1 | [0xb9dfb9b8…](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d) |
| C | 34,421,140 | 28,612 | 1 gwei | 28,612,000,000,000 | `−28,612,000,000,000` | 0 | [0xb3b00898…](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35) |
| Challenge 02 (Boundary 1) | 34,436,810 | 34,233 | 1 gwei | 34,233,000,000,000 | `0` | 1 | [0x7b30dce5…](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c) |

### PharosScan explorer links — what was verified

Every transaction row above links to the official Atlantic PharosScan
transaction URL, `https://atlantic.pharosscan.xyz/tx/<HASH>`:

| Transaction | Full hash | PharosScan URL | Route reachability | Chain verification |
| --- | --- | --- | --- | --- |
| A | `0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d` | <https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d> | HTTP 200 | receipt matched: block 34,421,069, `0x1`, `0x53` |
| B (control) | `0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d` | <https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d> | HTTP 200 | receipt matched: block 34,421,113, `0x1`, `0x53` |
| C | `0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35` | <https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35> | HTTP 200 | receipt matched: block 34,421,140, `0x0`, `0x53` |
| Challenge 02 (Boundary 1) | `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c` | <https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c> | HTTP 200 | receipt matched: block 34,436,810, `0x0`, `0x53` |

**Honest limit of the explorer verification.** PharosScan is a client-rendered
SvelteKit single-page application. All four `/tx/<hash>` routes returned
**HTTP 200**, but each response was the *same* 22,171-byte application shell
(`data = [null,null]`) — identical after the hash was normalised out. The shell
contains no transaction data, and the explorer exposes **no public API**
(`/api/v2/*`, `/api?module=…`, `/api/v1/*` and `api.pharosscan.xyz` all return
404 HTML or do not resolve). Therefore:

- **Verified:** the route exists and is reachable (HTTP 200), and the hash in the
  URL is the exact hash recorded in
  [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json).
- **NOT verified by tooling:** that the rendered page displays these values.
  Rendering requires a browser and cannot be confirmed from this environment.
- **Verified independently, against the chain:** block number, status, type, gas,
  fee, sender balance delta and logs for all four transactions, re-read
  read-only from `https://atlantic.dplabs-internal.com` on 2026-12-18 (local
  verification log `reports/_r153/r18.4-explorer-and-chain-verification.json`,
  gitignored; the tracked copy of the same facts is
  [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json)).

A constructed URL is **not** evidence that a transaction exists. The existence
proof is the receipt read from the chain; the link is a navigation aid for a
reviewer with a browser.

### The same links in the Analytics UI (R18.4.2)

PharosScan links are not confined to this document. The console's **Analytics**
page (`http://127.0.0.1:4173/#/analytics`) carries an **Explorer** column in the
**Recorded external broadcasts** table, with one `View on PharosScan ↗` anchor
per historical record:

| Record | Link label | Target |
| --- | --- | --- |
| A — funded role | `View on PharosScan ↗` | `https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d` |
| B — clean control | `View on PharosScan ↗` | `https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d` |
| C — zero quota | `View on PharosScan ↗` | `https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35` |
| Challenge 02 — `run(0)` | `View on PharosScan ↗` | `https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c` |

How those links are produced, and what they deliberately refuse to do:

- **Derived, not stored.** `explorerTxUrl()` in `public/app.js` composes
  `https://<configured explorer>/tx/<hash>` from the record's own
  `transactionHash` and `network.explorerUrl` served by `GET /api/config`. The
  client carries **no explorer host and no transaction list of its own**: the
  four hashes still come only from the generated
  [`public/recorded-examples.js`](public/recorded-examples.js) asset, which is
  regenerated from tracked evidence by
  `scripts/build-recorded-examples.mjs --check`.
- **Fail-closed.** A missing, empty, short, non-hex or non-string hash yields no
  anchor at all; so does a configured explorer that is missing, malformed or not
  `https`. The recorded preflight-decision table (the two Challenge 01 read-only
  sponsor previews) has no hash and therefore never receives a link — the
  explorer helper has exactly one call site, inside the broadcast table.
- **Safe by construction.** Every anchor carries `target="_blank"` and
  `rel="noopener noreferrer"`, and the visible label is exactly
  `View on PharosScan ↗`.
- **Attribution preserved.** The section still states that these receipts came
  from transactions the owner signed and sent externally and that RAKSA never
  signs, submits or broadcasts. The link is a navigation aid; it does not claim
  RAKSA executed anything.

Verified in a real headless Chrome against the running local server (local
verification scripts under `reports/_r153/`, gitignored): at 1440×1000, 768×1000 and 390×844 the
page renders exactly **4** `View on PharosScan ↗` anchors with the four exact
`/tx/<hash>` targets and 4 `noopener noreferrer` relations, the recorded
preflight-decision section contains **0** PharosScan links, and the document has
**no horizontal overflow** (`document.scrollWidth` ≤ `window.innerWidth` at all
three widths; the wide table scrolls inside its existing `.table-wrap`).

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

The Step 2 guide requires **two boundaries relevant to the work**, at least **one**
with on-chain evidence (a transaction receipt, or the sponsor's
`remainingBudgetWei` read at stated block heights before and after); the other
may be a **reproducible preflight decision** (inputs, decision, and reason); plus
**one successful control transaction from B**, which does **not** count as a
boundary.

| Requirement | This submission | Status |
| --- | --- | --- |
| Boundary 1 — on-chain evidence | Challenge 02: sponsor approved `run(0)`, target reverted, sponsor still paid (tx `0x7b30dce5…`) | ✅ on-chain receipt + budget reads at stated blocks |
| Boundary 2 — reproducible preflight decision | Challenge 01 identity & call isolation: C `payerData` spoof → `InsufficientBudget`; A `value = 1` → `NonZeroValue` | ✅ reproducible read-only sponsor preview (no receipt) |
| Control transaction from B | Tx `0xb9dfb9b8…`, `status 0x1`, `0x53`, sender delta 0 | ✅ on-chain; **not** counted as a boundary |

### Boundary 1 — Challenge 02: approved call whose target reverted (ON-CHAIN)

- **Transaction:** `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c`
- **PharosScan:** <https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c> (route HTTP 200 — see the explorer limit above)
- **Included:** block 34,436,810, type `0x53`, `transactionIndex 0`, calldata `run(0)` (`0xa444f5e9` + 32 zero bytes)
- **Execution:** reverted, `receipt.status = 0x0`. The target revert reason `ZeroInput()` (`0xaf458c07`) was established by a read-only `eth_call` at block 34,435,591 *before* the broadcast — the receipt itself carries no revert data (`receipt` has no revert reason field; see the note below).
- **Quota reserved, not refunded:** A `remainingBudgetWei` `18,500,000,000,000,000` (block 34,436,792) → `17,000,000,000,000,000` (block 34,436,810), a fall of exactly the `1,500,000,000,000,000` wei reservation (`gasLimit 150,000 × maxFeePerGas 10 gwei`). Decoded `QuotaReserved` log present with `reservedWei = 1.5e15`, `remainingWei = 1.7e16`.
- **Sponsor paid despite the revert:** vault `lockedWei` −`34,233,000,000,000` wei = `gasUsed × effectiveGasPrice` (`34,233 × 1 gwei`), and A's balance delta across the block is `0`.
- **Sender paid:** `0` (balance `19,979,000,000,000,000` at blocks 34,436,809 and 34,436,810).
- **RAKSA's own preflight for these exact bytes:** `INCONCLUSIVE` / `GAS_UNVERIFIABLE` — the tool did **not** approve it, because the gas estimate reverted. That verdict was correct: the call did revert. It was broadcast deliberately as a probe on explicit authorization.
- **Measured disagreement with the guide:** the guide's "settled at `gasUsed × effectiveGasPrice`" was **not** observed — no refund of the `1,465,767,000,000,000` wei difference appeared through block 34,436,947. The reservation stayed spent; the fee was `34,233,000,000,000` wei. That is the measurement; it is not generalized into a protocol claim.

> **A reverted receipt alone does not prove who paid.** The attribution above
> rests on three signals agreeing: the sender balance delta (`0`), the decoded
> `QuotaReserved` log, and the per-sender budget change. The receipt's `payer`
> field says the sponsor for all four transactions — including C, where the
> sender actually paid — so it is not payment proof.

### Boundary 2 — Challenge 01: identity & call isolation (READ-ONLY SPONSOR PREVIEW)

These are **read-only sponsor preview decisions**. They are **not** transaction
receipts, they have **no transaction hash**, and there is **no PharosScan
transaction link** for them. Nothing was signed or broadcast.

Official vectors from `pharos-challenge-kit/challenges/01-identity-and-call-isolation.mjs`
(also `./lab probe spoof --account C` / `./lab probe tamper --account A`):

| Vector | Sender | Input | Sponsor `checkPayment` decision | Reason | Index | Block |
| --- | --- | --- | --- | --- | --- | --- |
| C spoofing A via `payerData` | C `0xDF25bca3…` | `to` ReferenceApp, `data` `run(1)` (`0xa444f5e9` + `…01`), `value 0`, `gasLimit 150000`, `maxFeePerGas 10 gwei`, `payerData = abi.encode(address A, uint256 1)` | `SPONSOR_DECLINED` | `InsufficientBudget` | 9 | 34,857,364 |
| A tampering `value = 1` | A `0xEE860B6c…` | `to` ReferenceApp, `data` `run(1)`, **`value 1` wei**, `gasLimit 150000`, `maxFeePerGas 10 gwei`, `payerData 0x` | `SPONSOR_DECLINED` | `NonZeroValue` | 6 | 34,857,374 |

- C's budget is `0`, so the reserve (`1.5e15` wei) exceeds what is available: `availableWei 0`, `remainingWeiAfterReserveWei 0`.
- A's budget was untouched by the tamper evaluation: `availableWei = 17,000,000,000,000,000` and `remainingWeiAfterReserveWei = 17,000,000,000,000,000`.
- Method: `eth_call` of the sponsor's own `checkPayment` view at the stated block tag (read-only; `willPay` was never called). Recorded in [`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json).
- The same two vectors were independently reproduced by the official kit's dry-run (`node challenges/01-identity-and-call-isolation.mjs`, no `--broadcast`), which reported all three steps `PREVIEW_ONLY` with the same decisions — see [`evidence/kit-v0.20.0/challenge01-dryrun.json`](evidence/kit-v0.20.0/challenge01-dryrun.json).

**No receipt exists for either vector.** Both were declined by the live sponsor's
own read-only view; neither was broadcast. Broadcasting them requires an
organizer decision about the challenge keys that were exposed earlier in the
project session (treated as compromised); see
[`evidence/kit-v0.20.0/missing-evidence-and-costs.json`](evidence/kit-v0.20.0/missing-evidence-and-costs.json)
for the recorded blocker. This boundary is deliberately *not* turned into a
receipt.

### Control — Account B clean control (ON-CHAIN)

- **Transaction:** `0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d`
- **PharosScan:** <https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d>
- Included in block 34,421,113, type `0x53`, `receipt.status = 0x1`
- `senderDeltaWei === 0n`
- Sponsor paid; reservation log present with `reserve = 1,500,000,000,000,000` and `remaining = 8,500,000,000,000,000`
- **Does not count as a boundary** (per the kit's acceptance rule)

### Other on-chain transactions (supporting evidence, not boundaries)

- **A — funded role:** `0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d`, block 34,421,069, `status 0x1`, `0x53`, sender delta 0, `QuotaReserved` emitted, A budget `20.0e15 → 18.5e15` wei. Shows a sponsored success for the funded wallet A.
- **C — zero quota:** `0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35`, block 34,421,140, `status 0x0`, `0x53`, sender delta `−28,612,000,000,000` wei, **no** `QuotaReserved` log, A and B budgets unchanged. Shows a **declined** `0x53` where the **sender** paid. It is an incidental out-of-budget revert — **not** Challenge 02 and not a boundary.

---

## Submission evidence requirements (Step 2 guide reconciliation)

Sources, in the project's authority order:

1. Pharos documentation — <https://docs.pharos.xyz/>
2. Pharos Network — <https://github.com/PharosNetwork>
3. The Step 2 guide — <https://gist.github.com/code-tsao/92d422995552b995c03150009f3c9249>
4. The starter kit at `v0.20.0` — `code-tsao/pharos-sponsored-tx-challenge-starter-kit` @ `9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d`

**The Step 2 guide's "What to submit", verbatim:**

> 1. **Two boundaries relevant to your work.** At least **one** needs on-chain evidence: a transaction receipt, or the sponsor's `remainingBudgetWei` read at stated block heights before and after. The other can be a reproducible preflight decision: inputs, decision, and reason.
> 2. **One successful control transaction** from B. It doesn't count as a boundary.
> 3. Your source, `SUBMISSION_PROOF.md`, and the evidence files. **No private keys.**

**The starter kit README's rule, verbatim** (`README.md` §"Run & Complete Your Boundary Verification Katas"):

> Complete at least **2 boundaries** plus Account B's clean control. **At least one boundary needs on-chain evidence**: a transaction receipt, or ChallengeSponsor `remainingBudgetWei` readings at stated block heights before and after. The other boundary can be a reproducible preflight decision (inputs, decision, and reason). B's successful control does not count as a boundary. Choose boundaries relevant to what you built, against ChallengeSponsor or your own sponsor.

**They agree.** Both require the same three items; neither requires a particular
kata, neither requires `allPassed`, and neither requires every boundary to be
on-chain.

### Landing-page wording vs the operational guide

The challenge landing page (the Notion page "Build Gasless on Pharos: Developer
Challenge") is an overview/marketing page: as indexed by web search it names the
three tracks — a custom `willPay` sponsorship policy contract, a preflight guard
/ diagnostics CLI-SDK or sponsor-pool monitor, and a minimal gasless dApp or
agent — and the prize pool, and points at the guide for mechanics. When it was
retrieved on 2026-12-18 the response was a client-rendered Notion shell
(24,526 bytes) containing no requirement text, so **its body wording could not be
read verbatim from this environment** and no landing-page requirement is quoted
or relied on here.

Where the two differ in emphasis, the **Step 2 guide is the operational source of
truth**: it states the submission mechanics, the deadline, the addresses, the
A/B/C budgets, and the evidence rule. This submission is checked against the
Step 2 guide and the starter kit, not against the landing page. One concrete
difference worth noting: the landing page's track list is broad ("preflight
guard, diagnostics CLI/SDK or sponsor-pool monitor"), while the guide's
submission rule is specific and mechanical (two boundaries, one on-chain, one
reproducible preflight decision, one B control). RAKSA is submitted against the
guide's rule.

### How RAKSA's evidence maps onto that rule

| Guide requirement | RAKSA evidence | File |
| --- | --- | --- |
| Boundary 1 — on-chain | Challenge 02 `run(0)` receipt + A budget at blocks 34,436,792 / 34,436,810 | [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json), [`evidence/step2/challenge02-receipt.json`](evidence/step2/challenge02-receipt.json), [`evidence/final/challenge02-budget-at-stated-blocks.json`](evidence/final/challenge02-budget-at-stated-blocks.json) |
| Boundary 2 — reproducible preflight decision | Challenge 01 vectors: inputs, decision, reason, block | [`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json), [`evidence/kit-v0.20.0/challenge01-dryrun.json`](evidence/kit-v0.20.0/challenge01-dryrun.json) |
| One successful control from B | B `run(1)` tx `0xb9dfb9b8…`, `status 0x1` | [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json) |
| Source | The whole repository | tracked (`git ls-files`, 165 files) |
| `SUBMISSION_PROOF.md` | This file | tracked at the repository root |
| Evidence files | `evidence/final/`, `evidence/kit-v0.20.0/`, `evidence/step2/` | tracked (27 files) |
| No private keys | Secret scan clean across 165 tracked files and every revision in history; `.env` never tracked | local gitignored scanner (`reports/_r153/secret-scan.mjs`); result recorded in §"Secret-scan result" |

---

## Kit invariants `directChargedToSender` / `directBudgetUntouched` (NOT VERIFIED)

The starter kit's Challenge 02 kata computes five ledger invariants and an
`allPassed` conjunction
(`pharos-challenge-kit/challenges/02-revert-and-ledger-forensics.mjs`,
`reconcileLedgerAccounting`, lines 41–85). Two of them remain unestablished.

| Invariant | Source (kit v0.20.0) | What it is intended to prove | Status |
| --- | --- | --- | --- |
| `directChargedToSender` | L63–67: `directf && directf.type !== '0x53' && directf.senderDeltaWei === -BigInt(directf.actualGasFeeWei)` | A **direct self-paid `0x02` call** to `ISponsor.willPay` (not a `0x53`) is charged to **Sender A itself**: A's balance falls by exactly `gasUsed × effectiveGasPrice`. It is the counterpoint to the `0x53` rule — a plain `0x02` transaction is never sponsored. | **NOT VERIFIED** |
| `directBudgetUntouched` | L68–71: `aDirectWillPayStep.snapshotBefore?.challengeQuota?.remainingWei === snapshotAfter?.challengeQuota?.remainingWei` | That same direct `0x02` call leaves A's **ChallengeSponsor quota budget unchanged** — a direct call cannot spend sponsored quota. | **NOT VERIFIED** |

**What existing evidence supports.** Part of the underlying claim is already
observed on-chain, just not via the direct `0x02` call these two invariants
require:

- The **sender-pays** half is supported by tx C (`0xb3b00898…`): a `0x53` that
  the sponsor **declined**, where the sender's balance fell by exactly
  `28,612 × 1 gwei` and no `QuotaReserved` log was emitted. That is a different
  transaction type and a different path (declined `0x53`, not a direct `0x02`).
- The **budget-untouched** half is supported by the same declined tx C: A's
  `remainingBudgetWei` was `18,500,000,000,000,000` at both block 34,421,139 and
  block 34,421,140, B's was `8,500,000,000,000,000` at both, and C's stayed `0`.
  A read-only `checkPayment` evaluation of A's tamper vector also returned
  `availableWei = 17,000,000,000,000,000` and
  `remainingWeiAfterReserveWei = 17,000,000,000,000,000`. Both are the *declined*
  path, not a direct `0x02` call.

**What is missing, precisely.** One included **direct self-paid `0x02`
transaction to the sponsor address** calling `willPay` (`selector 0x1e0cf379`),
sent by A, with a before/after snapshot of A's `remainingBudgetWei` around its
block. It does not exist in any evidence file, and no such transaction was
broadcast.

The read-only simulation of that step is recorded
([`evidence/kit-v0.20.0/missing-evidence-and-costs.json`](evidence/kit-v0.20.0/missing-evidence-and-costs.json)):
`eth_call` returns `false` without reverting, `checkPayment` on the kit's own
context returns `WrongTarget` (index 5) with `reserve 0` and
`availableWei 17,000,000,000,000,000`, `eth_estimateGas 39,304`, the kit's
hard-coded gas limit is `120,000`, and the expected cost is ≈`0.000039304` PROS
of **A's own balance** with **zero** quota. Broadcasting it is
`BLOCKED — EXPLICIT AUTHORIZATION REQUIRED`: it would spend A's balance, and
the kit's `walletSafety` gate is `UNRESOLVED` (exposed challenge keys). It was
**not** performed.

**Is it required?** No. The Step 2 guide's "What to submit" lists no invariant
name and no `allPassed` requirement; the kit README's boundary rule names only
"at least 2 boundaries … plus Account B's clean control". These two invariants
are **additional starter-kit verification** of a second, kit-specific
counter-intuitive rule ("a direct `0x02` `willPay` is self-paid"), not part of
the official Track 2 submission minimum. RAKSA's Boundary 2 is the Challenge 01
identity/call-isolation preview, which is one of the guide's accepted forms.

**`allPassed` is not reported.** The kit's `allPassed` (L82–83) is
`revertChargedToPayer && quotaSpentOnRevert && directChargedToSender && directBudgetUntouched && bControlIntact`.
Two of the five conjuncts are unverifiable without that transaction, so the
conjunction cannot be true. No kit assertion was weakened, bypassed or rewritten,
and `allPassed=true` is not claimed anywhere.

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
| `reports/FINAL-SUBMISSION/` (local-only) | Author's submission package draft; gitignored and not present in a public checkout |

### Historical snapshot note — `evidence/final/api-config.json`

`evidence/final/api-config.json` is a historical capture and is **not**
regenerated or edited by later revisions. Two values in it differ from the
current R20.1 source and are recorded here as snapshot drift, not as current
behaviour:

| Field in `evidence/final/api-config.json` | Captured value | Current source (`src/web/config.ts`) |
| --- | --- | --- |
| `policyPresets[id=standard]` | `gas-ceiling` (`maxGasLimit: "10000000"`) plus `value-ceiling` (`maxValue: 100000000000000000000`); description mentions a 10,000,000 gas ceiling | Value ceiling only (`value-ceiling`, 100 PHRS); no protocol gas ceiling is asserted |
| `livePreflight.enabled` | `true` | Off by default; enabled only when the operator sets `RAKSA_LIVE_PREFLIGHT=1` (or `livePreflight: true` when embedding) |

The capture predates the current preset definition: `evidence/final/api-config.json`
was added in commit `389620a` (2026-12-17), while commit `0d3e662` (2026-12-18)
removed the invented gas ceiling from the `standard` preset. The captured
`livePreflight.enabled: true` records the state of the server that produced that
capture; current source defaults live preflight off and enables it only on the
operator opt-in described above. All other facts used from this file in this
document (network, chain profiles, limits, sponsor addresses, ReferenceApp
address) still match current source. The evidence file was not modified.

---

## Reproduction Commands

**Requirements:** Node.js `>= 20.0.0` (`package.json` `engines.node`; the
recorded runs used Node 24.18.0 on Windows). No wallet, no `.env`, and no private
key is needed for any command in this section.

### 1. Offline — no chain access, no broadcast

```bash
npm ci
npm run lint          # tsc --noEmit
npm run build         # tsc → dist/
node examples/basic-preflight/index.mjs     # → INCONCLUSIVE / SNAPSHOT_UNAVAILABLE
node examples/custom-policy/index.mjs       # → REJECTED / POLICY_REJECTED, 0 chain reads
node scripts/build-recorded-examples.mjs --check   # recorded-examples.js is up to date
```

Expected: `npm run lint` and `npm run build` both exit 0; the first example
reports `INCONCLUSIVE` / `SNAPSHOT_UNAVAILABLE` with 0 chain reads; the second
reports `REJECTED` / `POLICY_REJECTED` with 0 chain reads; the check prints
`recorded-examples.js is up to date`.

There is no `npm test` step in this revision: the 56 `src/**/*.test.ts` suites
and the `test` script were removed in R20.1, and the earlier 1,678-test count is
**withdrawn**. Do not read its absence as a passing suite.

### 2. Read-only — preflight a recorded envelope with the CLI

The envelope is the recorded signed `run(1)` transaction from
[`evidence/step2/run1-signed.json`](evidence/step2/run1-signed.json), field
`serialized`. Copy that hex string and pass it as `--envelope`:

```bash
node dist/application/preflight/cli.js preflight \
  --envelope <the "serialized" hex string from evidence/step2/run1-signed.json> \
  --policy evidence/step2/policy-standard.json \
  --sponsor-role challenge --json
```

Verified on 2026-12-18: **exit 0, `APPROVED` / `ALL_CHECKS_PASSED`, 12 checks**
(recorded in `reports/_r153/r18.4-cli-preflight-repro.json`, gitignored). The
`--policy` file is required: the verdict is the caller's policy applied to
verified bytes.

**Which envelope this is, and which it is not.** `evidence/step2/run1-signed.json`
is the recorded `run(1)` test vector; its own transaction hash is
`0x2147fd9e0283f68cb3f2950b2c7fdfa9649f5aa82dbf45f919a8b454a9c40f5f` (nonce 2).
It was **never broadcast**. The on-chain wallet-A transaction in
[`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json)
is a *different* envelope — `0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d`
(nonce 1, block 34,421,069). By contrast `evidence/step2/run0-signed.json` hashes
to `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c`, which **is**
the envelope later broadcast as Challenge 02 (Boundary 1). Both records, and the
`run0` note that the broadcast was separate from the recorded preflight result,
are in [`public/recorded-examples.js`](public/recorded-examples.js). A preflight
of the recorded vector therefore reproduces the *decision*, not the on-chain
transaction.

**What this command proves:** the recorded signed bytes decode and round-trip
canonically; the sender signature recovers to `0xee860b6c…`; payer
authorization is delegated to the sponsor and the sponsor's own read-only
`checkPayment` view approved at the pinned block; chain identity, gas, policy,
target simulation and sponsor state all passed **against one pinned block**; and
the unified pipeline — the only producer of `APPROVED` — produced `APPROVED`.

**What it does not prove:** it is a **local preflight decision**, not a chain
event. It does **not** prove live sponsor acceptance at submission time, does
**not** prove transaction inclusion, does **not** prove that the sponsor paid
anything, and does **not** prove the transaction would still be approved at any
later block. State changes between the pinned block and any submission. A
reproduced `APPROVED` is a statement about one snapshot of the chain.

### 3. Read-only — re-verify a receipt and its fee bearer

```bash
# Sender-pays case (tx C): feeBearer SENDER, sponsorPayment SENDER_PAID_NO_SPONSOR_EVIDENCE
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35 --json

# Sponsor-pays case (Boundary 1): feeBearer SPONSOR, sponsorPayment SPONSOR_QUOTA_RESERVED
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json

# The B control and A's funded-role transaction
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d --json
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d --json
```

Each reads one `eth_getTransactionReceipt` and two `eth_getBalance` calls
(`blockNumber − 1` and `blockNumber`) from the public Atlantic RPC
`https://atlantic.dplabs-internal.com` — read-only, on the allowlist, no key.
Override the endpoint with `--rpc-url` if needed. Note that the public endpoint
is intermittent; a read that fails is reported as `UNVERIFIED`, never assumed
zero.

### 3b. Read-only — the boundary-verification scripts that produced the evidence

The scripts that generated the tracked `evidence/step2/` snapshots are themselves
tracked, and two of them re-verify the result without writing anything:

```bash
node scripts/step2-verify.mjs       # independent re-verification of Challenge 02
node scripts/step2-settlement.mjs   # did the reservation settle or stay spent?
```

`step2-verify.mjs` re-reads the receipt, decodes the `QuotaReserved` log, and
re-reads the per-sender budget and the sponsor vault at the stated block heights;
it reproduces `status 0x0`, `gasUsed 34,233`, fee `34,233,000,000,000` wei,
reserve `1,500,000,000,000,000`, remaining `17,000,000,000,000,000`, vault delta
`−34,233,000,000,000`, and A's sender balance delta `0`. `step2-settlement.mjs`
shows the reservation was not refunded: `spent at receipt == reserve` is `true`.

`scripts/step2-before.mjs` and `scripts/step2-after.mjs` are the scripts that
**wrote** the tracked snapshots. They are read-only against the chain, but
re-running them rewrites tracked evidence files, so they are not part of a
reviewer's reproduction unless the reviewer intends to modify the evidence tree.

A step-by-step reviewer walkthrough, including expected outputs for each of these
commands, is [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md).

To cross-check the raw facts without the CLI, the same three reads can be issued
directly (this is the shape of the recorded verification):

```bash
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
```

### 4. NOT RUN — anything that signs or broadcasts

```bash
# NOT RUN. Requires explicit authorization: the challenge keys were exposed
# earlier in the project session and are treated as compromised.
# node dist/application/preflight/cli.js sign   --role A --to <target> --data <hex> --gas-limit <n> ...
# node dist/application/preflight/cli.js submit --payload <hex> --broadcast
```

No command in this document was run with `--broadcast`. No transaction was
created for this submission. `sign` and `submit` are separate, separately
authorized actions; `submit` requires `--broadcast`, and `preflight` can never
sign or broadcast.

### 5. The official starter kit's own workflow (for an organizer)

Run inside a checkout of `pharos-sponsored-tx-challenge-starter-kit` at `v0.20.0`
(`9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d`), with the reviewer's own held-back
A/B/C test keys in the kit's `.env`:

```bash
cp .env.example .env   # Reviewer populates PRIVATE_KEY_A / _B / _C. Never commit .env.
npm ci
./lab preflight
npm run challenge:01 -- --broadcast
npm run challenge:02 -- --broadcast
./lab proof-pack
```

**Limitation:** RAKSA could not reproduce the `--broadcast` half of this workflow
and did not attempt it. RAKSA's kit verification was **read-only**: the dry-run
forms of the two katas, `./lab preflight`, and `./lab inspect <txHash>` on the
existing receipts. The `--broadcast` commands spend A/B/C budget and, for the
kit's Challenge 02, would also send a new B control unless the kit's
`evidence/b-control.json` is seeded from the existing B transaction (see
[`evidence/kit-v0.20.0/missing-evidence-and-costs.json`](evidence/kit-v0.20.0/missing-evidence-and-costs.json)).
Any command that needs private credentials is therefore **not** part of RAKSA's
reproducible instructions; the reviewer supplies them, and they never enter this
repository.

---

## Public artifact tracking (Git, not just local)

`reports/` is gitignored, so a file existing on the author's disk does **not**
mean a reviewer can see it. Every essential submission artifact is tracked:

| Artifact | Repository path | Tracked | Safe for public release |
| --- | --- | --- | --- |
| Submission proof (this file) | `SUBMISSION_PROOF.md` | ✅ `git ls-files` | ✅ no key material |
| README / Track 2 explanation | `README.md` | ✅ | ✅ |
| Changelog | `CHANGELOG.md` | ✅ | ✅ |
| Documentation map | `docs/README.md` | ✅ | ✅ |
| LF checkout policy | `.gitattributes` | ✅ | ✅ |
| License status | `LICENSE` | ✅ (placeholder, no license chosen) | ✅ |
| Security model | `SECURITY.md` | ✅ | ✅ |
| Reviewer reproduction guide | `REVIEWER_GUIDE.md` | ✅ | ✅ |
| Chain/protocol notes | `docs/PHAROS_ATLANTIC.md`, `docs/ARCHITECTURE.md`, `docs/PREFLIGHT_DECISIONS.md`, `docs/SDK_USAGE.md` | ✅ | ✅ |
| Reproduction instructions | this file §"Reproduction Commands" | ✅ | ✅ |
| On-chain evidence | `evidence/final/*.json` (11 files) | ✅ | ✅ receipts, balances, addresses only |
| Kit verification evidence | `evidence/kit-v0.20.0/*.json` (7 files) | ✅ | ✅ |
| Step 2 artifacts | `evidence/step2/*` (9 files) | ✅ | ✅ signed bytes only, **no private keys** |
| Console screenshots | `docs/screenshots/*.png` (3 files) | ✅ | ✅ local loopback captures, no key material |
| Source code | `src/**`, `public/**`, `examples/**`, `scripts/**` | ✅ | ✅ |
| Runnable examples | `examples/basic-preflight/`, `examples/custom-policy/` | ✅ | ✅ |
| CI | `.github/workflows/ci.yml` | ✅ | ✅ |

Total tracked files: **165** (`git ls-files`; 162 before the three console
screenshots were added to `docs/screenshots/`; 224 before R20.1 removed the six
root historical guides and the 56 `src/**/*.test.ts` suites; 267 before R20.0
removed the 42 historical `docs/` planning files and `DEMO_SCRIPT.md`).
`dist/` is build output and is not tracked; `npm run build` regenerates it from
`src/` (388 emitted files, reproducible across builds). `npm pack
--dry-run` = **433 entries**, and contains no `src/`, `reports/`, `.env` or
`node_modules`. It also excludes `dist/application/pharos-client.*` (8
artefacts; a write-capable RPC client) and `dist/application/middleware.*` (4
artefacts; its only production importer, unreachable from the exports map). Both
are still compiled from tracked source; only distribution is narrowed. With
those exclusions the published package is closed: **0 unresolved
relative imports** and **0 missing transitive dependencies** across every packed
module. See [`CHANGELOG.md`](CHANGELOG.md) R19.2 and R19.3.

**Gitignored and therefore NOT part of the public repository:** `reports/**`
(phase reports, `reports/FINAL-SUBMISSION/`, `reports/_r153/`), `.env`, `dist/`,
`node_modules/`. Nothing a reviewer needs is only in `reports/`: every fact cited
in this file resolves to a tracked path under `evidence/`, `docs/`, `src/` or
the repository root. Where a claim is supported only by a `reports/` file (for
example the secret-scan run), that file is named as gitignored and the fact it
establishes is re-derivable from the tracked tree.

### Secret-scan result

A secret scan over the working tree and **every Git revision in history** found **0
findings** across 165 tracked files; `.env` was never tracked and never appears
in history. The scanner is `reports/_r153/secret-scan.mjs` (local, gitignored;
re-runnable on your own copy). No private key, `.env` value, token, or
credential appears in this file or in any tracked evidence artifact. The only
"key-like" material committed is **already-signed** transaction bytes in
`evidence/step2/` and `public/recorded-examples.js`, which are public chain data,
not secrets.

---

## ReferenceApp address discrepancy — resolved (reporting typo only)

| Item | Address |
| --- | --- |
| Official Step 2 guide | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` |
| Repository configuration (`src/network.ts`, `evidence/final/api-config.json`) | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` — **matches** |
| Existing evidence (`evidence/**`, `public/recorded-examples.js`) | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` — **matches** |
| Form seen in a prior report | `0x8C8b92385…` — one character short (the `d` after `8C8b` was dropped) |

The mistyped form appears **nowhere** in the tracked tree and nowhere under
`reports/`; the correct address appears in **54 tracked files** when matched
case-insensitively (including `src/network.ts`, `evidence/final/api-config.json`,
`evidence/step2/` and `public/recorded-examples.js`). Lowercase and EIP-55
checksum forms are both valid encodings of the same address. One tracked file
still carries a mixed-case variant that strict EIP-55 validators reject: a
historical entry in `CHANGELOG.md` (one nibble, `E` where the canonical form has
`e`). Lowercase occurrences elsewhere are valid encodings of the same address.
The variant is left as-is (same address, no behavioural effect); this file was
corrected. This was a **reporting typo**, not a configuration error. No
configuration was changed and no historical evidence was modified.

The full mistyped address is deliberately not reproduced here: an automated
grep over this repository for the official address should find only the correct
one.

---

## Operating model and hosted deployment

**Supported operating model: a single-operator local tool.**

- **CLI** (`node dist/application/preflight/cli.js preflight|sign|submit|receipt`) — read-only
  verdicts, offline signing, and a separately authorized submit step.
- **SDK** (`raksa`, `raksa/preflight`, `raksa/pharos-0x53`, …) — the same unified
  preflight pipeline as a library.
- **Local dashboard** — binds to **loopback only** (`127.0.0.1`), single
  operator, no authentication, no tenant isolation, no per-user RPC accounting.
  Live preflight is **opt-in** (`POST /api/preflight/live`) and read-only.

**Hosted multi-user deployment is not supported and not claimed.** Nothing in
the README or the product claims a hosted service. Before such a product could
exist, at minimum: authentication and per-user authorization; tenant isolation
for any stored envelope or verdict; per-user RPC rate limiting and accounting;
secret management for any server-side key (RAKSA deliberately has none today);
persistent storage with a retention/erasure policy (preflight history is
session-only today by design); transport security and a deployment hardening
review; and an independent security audit. Those are not implemented and no
partial hosted service was built for this submission.

---

## A3–A10 wallet scenario coverage

The R14 manual wallet verification matrix (`A1`–`A10`, in the local-only
`reports/R14_WALLET_MANUAL_VERIFICATION.md`, gitignored) tests the **read-only** EIP-1193
wallet surface against a real browser extension. Its status:

| Scenario | What it tests | Status |
| --- | --- | --- |
| A1 — missing provider | no extension installed → honest message, no wallet call | **NOT VERIFIED** (real extension) |
| A2 — explicit connect | `eth_requestAccounts` prompt names accounts only, never signing | **NOT VERIFIED** (real extension) |
| A3 — user rejection | reject in wallet → message, disconnected state | **NOT VERIFIED** |
| A4 — unsupported network | chain ≠ 688689 → chip + local block, no draft request | **NOT VERIFIED** |
| A5 — chain change back | `chainChanged` updates the chip without reload | **NOT VERIFIED** |
| A6 — account change | `accountsChanged` refreshes address/balance | **NOT VERIFIED** |
| A7 — disconnect | clears state; best-effort `wallet_revokePermissions` | **NOT VERIFIED** |
| A8 — wallet-side RPC failure | failed balance read → message, not a fabricated zero | **NOT VERIFIED** |
| A9 — Simple Mode draft | unsigned draft never displays `APPROVED` | **NOT VERIFIED** |
| A10 — silent restore on reload | `eth_accounts` restore without a prompt | **NOT VERIFIED** |

**Method list** (the only wallet methods the console may call; verified by
reading every `walletRpc(...)` and `provider.request(...)` call in
`public/app.js`, which is the source of truth):
`eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_getBalance`,
`wallet_revokePermissions`. Everything that signs or submits
(`eth_sendTransaction`, `eth_sendRawTransaction`, `eth_signTransaction`,
`personal_sign`, `eth_sign`, `eth_signTypedData*`) is forbidden and absent.

**Not required by the challenge.** Neither the Step 2 guide nor the starter kit
requires a browser-wallet scenario matrix; this is RAKSA's own product-quality
checklist. The scenarios do **not** require a transaction broadcast — they need
a real browser wallet extension, which was not available in the isolated
headless profile used during development. Connected-state behaviour was
historically covered by **mock-provider** tests in the local suite; those tests
(like all 56 `src/**/*.test.ts` suites) were removed in R20.1 and are not
present in this revision. They were never real-wallet evidence and must not be
presented as such. No real-wallet PASS is claimed.

---

## Owner decisions

### License and copyright

| Item | State |
| --- | --- |
| Current license status | `UNLICENSED` in `package.json` (and the lockfile root); `LICENSE` is a placeholder stating that no license has been selected |
| Practical consequence | No rights are granted to use, copy, modify or distribute the software. A reviewer can read the public repository, but redistribution is not licensed. The earlier `"license": "MIT"` / `"author": "RAKSA Team"` fields were removed in R18.3 because no MIT text ever existed and the copyright holder was never confirmed. |
| Decision the owner must make | (1) which license to apply (e.g. MIT, Apache-2.0, or another), and (2) the exact copyright-holder line. Then replace `LICENSE` and update `package.json` + the lockfile root consistently. |
| Can the submission proceed as-is? | **Yes.** The Step 2 guide requires source, `SUBMISSION_PROOF.md` and evidence files, with no private keys; it does not require an open-source license. No license was chosen on the owner's behalf. |

### Hosted multi-user service

**Deferred.** Not implemented, not claimed, and not required for Track 2. See
§"Operating model and hosted deployment" for the work that would be needed.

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
  Two of its ledger invariants (`directChargedToSender`, `directBudgetUntouched`)
  require a direct self-paid `0x02` `willPay` call that has not been executed, so
  the kit's `allPassed` conjunction cannot be true. See
  §"Kit invariants `directChargedToSender` / `directBudgetUntouched`".
- Not claimed: that a reverted receipt proves who paid. Attribution rests on the
  sender balance delta, the decoded `QuotaReserved` log, and the budget change —
  not on `receipt.status` and not on `receipt.payer`.
- Not claimed: that wallet connection implies sponsor approval, or that a
  connected wallet can sign or submit a `0x53` transaction. RAKSA's wallet
  surface is read-only.
- Not claimed: that RAKSA has a hosted multi-user deployment. It does not — see
  §"Operating model and hosted deployment".
- Not claimed: that this submission has been accepted by the organizer.
