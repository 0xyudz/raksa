# RAKSA — Execution Guide (challenge execution)

**Status: BLOCKED — EXTERNAL REQUIREMENT.**
This guide describes exactly how to run the challenge vectors *once* the
organizer's wallet-reuse authorization is established. It does not claim any
challenge has been executed. See `reports/R17.2/SUBMISSION_READINESS.md` for the
authoritative blocker record.

---

## 0. What is actually implemented

Every command in this guide is a real, tested code path. Nothing here is
aspirational.

| Capability | Command | Signing? | Broadcast? |
|---|---|---|---|
| Read-only sponsor/wallet snapshot | `node scripts/readonly-sponsor-state.mjs` | no | no |
| Live connectivity validation (7 checks) | `node scripts/live-validation.mjs` | no | no |
| Derive A/B/C addresses from env keys | `node --env-file=.env dist/application/challenge-wallets/cli.js --derive` | no | no |
| Preflight a **signed** envelope | `node dist/application/preflight/cli.js preflight …` | no | no |
| Sign a transaction offline | `node dist/application/preflight/cli.js sign …` | **yes** | no |
| Broadcast signed bytes | `node dist/application/preflight/cli.js submit … --broadcast` | no | **yes** |

The two irreversible actions are **separate commands**. `sign` cannot broadcast;
`submit` cannot sign; `submit` sends nothing unless `--broadcast` is supplied.

---

## 1. Prerequisites

```bash
npm run build          # required: the CLI runs from dist/
node scripts/live-validation.mjs
```

Expected: `7/7 checks passed`. If any check fails, stop — a flaky endpoint
cannot produce a trustworthy preflight.

---

## 2. Derive the wallet addresses (read-only)

```bash
node --env-file=.env dist/application/challenge-wallets/cli.js --derive
```

This derives A/B/C addresses from `CHALLENGE_WALLET_{A,B,C}_PRIVATE_KEY` **and
does nothing else**. It does not sign, does not transact, and does not print key
material. `--write` only persists the derived public addresses.

Confirm the balances and quota with the read-only snapshot:

```bash
node scripts/readonly-sponsor-state.mjs > baseline.json
```

---

## 3. The `sign` step

Signing is **offline**. It performs no RPC request at all, which is asserted by
`guard-r18-signer.test.ts` (S-4 counts `fetch` calls; the count must be zero).

### Challenge 01 — sender C (zero quota), sponsored by ChallengeSponsor

The vector is: an account with **no** quota attempts a sponsored transaction. The
sponsor must decline. RAKSA's contribution is to *predict* that decline without
spending quota.

```bash
# C signs its own transaction. C has no quota; the sponsor will refuse to pay.
node dist/application/preflight/cli.js sign \
  --role C \
  --to   0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --gas-limit 100000 \
  --max-fee-per-gas 10000000000 \
  --payer 0xfa219F1493D5ee63cEbC266327E40F0A299D431B \
  --json > c01-signed.json
```

Extract the payload for the next step:

```bash
node -e "console.log(JSON.parse(require('fs').readFileSync('c01-signed.json','utf8')).serialized)" > c01-envelope.hex
```

> **There is no "forged signature" trick here, and this guide previously implied
> one.** A sender signature must recover to the sender's own address; RAKSA
> refuses to assemble a transaction whose signature does not. Challenge 01 is a
> *zero-quota sender* vector, not a signature-forgery vector.

### Challenge 02 — target reverts but the transaction is included

The reverting vector is **now defined by the organizer's Step 2 guide**:
`run(0)` on ReferenceApp reverts with `ZeroInput()`. It was verified on chain at
block 34,435,591 — `eth_call` to `0xa444f5e9` + 32 zero bytes returns revert
data `0xaf458c07`, which is `keccak256("ZeroInput()")[0:4]`.

RAKSA still cannot *approve* it, and should not: the call reverts, so gas
estimation fails and the pipeline stops at `GAS` with `GAS_UNVERIFIABLE` before
reaching `SPONSOR_PREVIEW`. That is the tool working correctly. Demonstrating
Challenge 02 — sponsor approves, target reverts, quota still decrements —
required broadcasting a payload the preflight declined to endorse, which was done
on explicit authorization.

**Executed.** Tx [`0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c),
block 34,436,810, `status 0x0`. Quota −1,500,000,000,000,000 wei; sponsor paid
34,233,000,000,000 wei; sender paid 0. One measured disagreement with the guide:
no refund of the reservation to the actual fee was observed. Full record:
`reports/STEP2/CHALLENGE_02_RESULT.md`. This transaction is **Boundary 1** of the
submission (on-chain evidence); see [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

Once defined, the shape is the same as above with the organizer's calldata.

---

## 4. The `preflight` step

`preflight` takes the **signed envelope** and the policy to judge it against.
Identity is recovered from the bytes; it is never taken from a command-line
argument.

```bash
node dist/application/preflight/cli.js preflight \
  --envelope "$(cat c01-envelope.hex)" \
  --policy   policy.json \
  --sponsor-role challenge \
  --json > c01-preflight.json
```

Exit codes:

| Code | Meaning |
|---|---|
| `0` | `APPROVED` — every mandatory check passed |
| `1` | `REJECTED` — a definite negative |
| `2` | `INCONCLUSIVE` — could not decide; **retry, do not submit** |
| `3` | usage/configuration error |

**`INCONCLUSIVE` is not a soft yes.** It means RAKSA could not establish an
answer and refuses to guess. Never treat it as permission to submit.

### Writing `policy.json`

The CLI reads a `PolicySet` JSON file. Note one real limitation: JSON has no
`bigint`, so a numeric bound above `2^53-1` becomes an inexact `number` on read
and the engine reports `POLICY_INDETERMINATE` rather than silently rounding it.
Keep policy bounds within the safe-integer range, or build the policy in-process
via the SDK. This is pinned by `parity-r18.test.ts` (P-7).

---

## 5. The `submit` step

```bash
node dist/application/preflight/cli.js submit \
  --payload "$(cat c01-envelope.hex)" \
  --broadcast \
  --json > c01-submission.json
```

Without `--broadcast`, this command reports what it *would* send and exits `0`
having sent nothing. That gate is proven behaviourally: `cli-r18.test.ts` (C-7)
asserts the fetch count is zero without the flag.

Outcomes:

- **accepted** → the node returned a 32-byte hash. Record it.
- **JSON-RPC error** → a *definite* refusal. Not ambiguous; do not retry blindly.
- **transport error after send** → **outcome UNKNOWN.** The transaction may
  already be in the mempool. Check the hash before doing anything else. RAKSA
  never retries automatically, because a retry could double-submit.

---

## 6. Verify the effect (read-only)

```bash
node scripts/readonly-sponsor-state.mjs > after.json
```

Compare against `baseline.json`:

- **Challenge 01** — C's quota is unchanged and no quota was consumed, because
  the sponsor declined.
- **Challenge 02** — the sponsor's quota decreased by the gas cost, and the
  sender's balance is unchanged (the sponsor paid).

`receipt` reads a receipt for a transaction that is **already included**:

```bash
node dist/application/preflight/cli.js receipt --tx-hash <hash> --json
```

It is a pure read (`eth_getTransactionReceipt`, now on the read-only allowlist).
It cannot cause inclusion, sign, or consume quota. Three honest answers:

| Result | Meaning |
|---|---|
| `FOUND` | The node returned a receipt. `status` is echoed as-is (`0x1` success, `0x0` reverted). |
| `NOT_FOUND` | The node returned `null`: pending, or never submitted. **Not** proof of failure. |
| `UNREADABLE` | The read itself failed. Absence of evidence, not a verdict. |

RAKSA never derives a verdict from a receipt it did not receive.

---

## 7. What this guide will not do

- It will not tell you to run a "forged signature" vector. That is not a real
  challenge vector and RAKSA rejects it by construction.
- It will not conflate `INCONCLUSIVE` with approval.
- It will not submit without an explicit `--broadcast`.
- It will not report a receipt it could not read.
- It will not claim a challenge passed without on-chain evidence.

---

## 8. The blocker, stated plainly

Before any signing or broadcasting, the organizer must confirm that reusing
wallets A/B/C is still permitted after the earlier key exposure. That permission
is **not establishable from the material available** (challenge material absent;
`api.github.com` unreachable). RAKSA therefore stops *before* signing.

Quota spent to date: **zero.** Transactions signed for the challenge: **zero.**
Transaction hashes: **none.**
