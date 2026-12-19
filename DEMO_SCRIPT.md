# RAKSA — Short Demo Script

A five-part walkthrough of what RAKSA is, what it proves, and what it refuses to
claim. Every claim below is re-derivable from tracked files — commands are in
[`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md), the evidence record is
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

---

## 1. What problem RAKSA solves

On Pharos Atlantic, a sponsored transaction is native type `0x53`: the sender
signs, a sponsor contract pays the fee, and `msg.sender` stays the original
sender. The sponsor decides whether to pay by running its own policy.

The question a developer actually needs answered before sending is:

> *Would this exact signed transaction be sponsored, according to the bytes, the
> policy, and the sponsor's on-chain state as of one pinned block?*

RAKSA answers that question locally, and it refuses to answer it dishonestly.
It is a **preflight** tool: its evaluation paths never sign, submit, broadcast
or spend anything.

---

## 2. How preflight works

One authoritative pipeline, `runUnifiedPreflight`, and exactly three outcomes:

| Outcome | Meaning |
| --- | --- |
| `APPROVED` | every mandatory check ran and passed against **one** pinned block |
| `REJECTED` | a mandatory condition was verified to fail — definitive |
| `INCONCLUSIVE` | a mandatory condition could not be evaluated — never treated as a refusal, never promoted to an approval |

There is no partial success: eleven passing checks do not compensate for one
unavailable mandatory check.

The check order is: envelope decode → sender signature → payer authorization →
policy → chain identity → sponsor role → snapshot → sponsor state → sender
activation → gas → target simulation → sponsor preview. Two design choices
matter:

- **`checkPayment` (view) is separated from `willPay` (state-changing).** The
  preflight calls only the view. It never reserves quota.
- **Identity comes from the signature**, never from a caller-supplied address.

Run it offline and watch it fail closed:

```bash
node examples/basic-preflight/index.mjs
# -> INCONCLUSIVE / SNAPSHOT_UNAVAILABLE: no transport, so no verdict
```

---

## 3. Sponsorship readiness is not sponsor acceptance

Four different things are easy to confuse, and RAKSA keeps them apart:

| Stage | What it is | What a preflight proves about it |
| --- | --- | --- |
| Preflight approval | a local verdict over one pinned snapshot and signed bytes | this verdict only |
| Live sponsor acceptance | the sponsor contract's decision when the transaction is actually submitted | nothing |
| Transaction inclusion | the transaction appearing in a block with a receipt | nothing |
| Actual fee payment | the balance movement around the receipt block | nothing — that is read separately from the receipt |

A reproduced `APPROVED` is a statement about one snapshot; state changes between
that block and any submission.

The strongest evidence for the discipline is wallet C: the preflight said
`REJECTED`, the node still accepted the transaction, and only the receipt showed
that it reverted and that **the sender paid**. Node acceptance is not success,
and inclusion is not success.

---

## 4. How receipt inspection identifies fee attribution

**The receipt `payer` field is not payment proof.** All four recorded `0x53`
receipts carry the sponsor's address in `payer` — including tx C, where the
sender actually paid. The field echoes the payer the transaction *declared*.

So RAKSA derives the fee bearer from three independent signals:

1. the **sender balance delta** across the receipt block (`eth_getBalance` at
   `blockNumber − 1` and `blockNumber`, recomputed, never trusted from a caller);
2. the decoded **`QuotaReserved`** log;
3. the **per-sender budget change**.

and reports `feeBearer` and `sponsorPayment` separately. An unreadable balance is
`UNVERIFIED`, never assumed zero.

```bash
# sender paid
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35 --json
# -> feeBearer SENDER, sponsorPayment SENDER_PAID_NO_SPONSOR_EVIDENCE, delta -28612000000000

# sponsor paid (Boundary 1)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json
# -> feeBearer SPONSOR, sponsorPayment SPONSOR_QUOTA_RESERVED, delta 0
```

---

## 5. What the evidence proves — and what it does not

**Proves (on-chain, re-verifiable read-only):**

- **Boundary 1 (on-chain):** Challenge 02 `run(0)` at block 34,436,810 — the
  sponsor approved, the target reverted with `ZeroInput()`, the sponsor still
  paid `34,233,000,000,000` wei, the sender delta is `0`, and the per-sender
  budget fell by the full `1.5e15` wei reservation.
- **Control (on-chain):** Account B `run(1)` at block 34,421,113, `status 0x1`,
  sponsored — the successful control, which is **not** counted as a boundary.
- **Supporting (on-chain):** wallet A's sponsored `run(1)`; wallet C's declined
  `0x53`, where the sender paid and no quota was reserved.

**Proves (read-only, reproducible, no receipt):**

- **Boundary 2:** the two official Challenge 01 vectors were declined by the
  live sponsor's own `checkPayment` view — C spoofing `payerData` →
  `InsufficientBudget` (index 9) at block 34,857,364, and A sending
  `value = 1` → `NonZeroValue` (index 6) at block 34,857,374. Nothing was
  signed or broadcast, so **there is no transaction hash and no explorer link**.

**Does not prove / not claimed:**

- that Challenge 01 has on-chain receipts — it does not;
- that RAKSA approved the Challenge 02 bytes — it returned `INCONCLUSIVE` /
  `GAS_UNVERIFIABLE`, which was correct because the call reverted;
- that the sponsor's quota reservation was ever refunded — no refund was
  observed through block 34,436,947;
- that the starter kit's `allPassed` is true — two invariants need a direct
  self-paid `0x02` `willPay` transaction that was never sent;
- that a reverted receipt proves who paid;
- that RAKSA has a hosted deployment, a license, or organizer acceptance.

---

## 6. Sixty-second run

```bash
npm ci && npm run build && npm test          # 1,678 passing
node examples/basic-preflight/index.mjs      # INCONCLUSIVE — fails closed offline
node scripts/step2-verify.mjs                # re-derive Boundary 1 from chain
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35 --json
```

Then read [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) for the full record and
[`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) for the ordered reproduction steps.
