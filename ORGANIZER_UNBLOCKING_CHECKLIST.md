# UNBLOCKING CHECKLIST — Organizer Actions Required

> **Historical record (banner added R18.9).** This checklist was written at
> R17.2 when execution was blocked on organizer answers. Both questions were
> subsequently resolved: wallet reuse was authorized by the project owner and A,
> B and C executed in R18.1; the Step 2 guide defined Challenge 02 (`run(0)` →
> `ZeroInput()`), which was then executed as Boundary 1. Kept for provenance;
> the current public record is [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) and
> [`README.md`](README.md). Paths under `reports/` below are local-only and
> gitignored.

## For the hackathon organizers

This checklist records the state at R17.2 when execution was blocked, and how
each decision was later resolved.

### **Decision 1: Wallet reuse authorization — RESOLVED (executed)**

**Historical status (R17.2):**
- Organizer-provided wallets A/B/C existed in `.env` (addresses: `0xEE860B`, `0x1ECF2e`, `0xDF25bc`)
- Earlier accidental exposure of private keys in this session
- Official challenge instructions (starter kit repo, Step 2 gist, submission form) were not accessible from this environment
- R17.2 instruction #7 forbade signing/broadcasting until reuse was confirmed

**Resolution:** the project owner authorized reuse; A, B and C were signed,
broadcast and confirmed by receipt in R18.1 (A and B sponsored, C declined with
the sender paying). See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

**Options that were proposed at the time (historical):**

```
✓ OPTION A (Reuse as-is):
  "The A/B/C test wallets may be reused for challenge submission 
   despite the earlier exposure; no rotation is required."
  → Then RAKSA can execute Challenge 01, 02, B control immediately.
  → Estimated 30 minutes to completion.

✓ OPTION B (Rotation):
  "New challenge wallet keys/addresses (A/B/C) + role mapping."
  → Then RAKSA re-runs safe readiness checks with new addresses.
  → Then execute challenges.
  → Estimated 45 minutes to completion.
```

### **Decision 2: Challenge 02 reverting vector — RESOLVED**

**Status: answered by the organizer's Step 2 guide, verified on chain.**

The guide specifies: `run(n)` succeeds for `n > 0`, `run(0)` reverts. Verified
read-only at block 34,435,591:

- `run(1)` → returns `0x…0001` (succeeds)
- `run(0)` → revert data `0xaf458c07` = `ZeroInput()`

Reachable through the allowlisted selector `0xa444f5e9` on the allowlisted
target `0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983`.

**Resolution:** RAKSA's preflight refused `run(0)` (`INCONCLUSIVE` /
`GAS_UNVERIFIABLE`); the owner explicitly authorized broadcasting the
preflight-refused reverting probe, and the transaction was executed as
Boundary 1 (tx `0x7b30dce5…`, block 34,436,810, `status 0x0`; sponsor paid,
sender paid 0; no refund observed through block 34,436,947). See
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Boundary 1".

No organizer answer is needed for the vector any more. If a decision is wanted,
it is: *"is broadcasting a preflight-refused reverting probe acceptable
evidence?"*

---

## Reproduction commands (for verification)

These are the historical reproduction commands for the pre-broadcast checks.
**Signing and broadcasting are two separate commands**, each with its own gate —
there is no single `--sign --submit` invocation:

```bash
# 1. Confirm chain connectivity
node scripts/live-validation.mjs
# Output: 7/7 checks pass

# 2. Derive wallet addresses from env (read-only; no signing, no broadcast)
npm run build
node --env-file=.env dist/application/challenge-wallets/cli.js --derive

# 3. Sign Challenge 01 offline (issues zero RPC requests)
node dist/application/preflight/cli.js sign \
  --role C \
  --to 0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --gas-limit 100000 --max-fee-per-gas 10000000000 \
  --payer 0xfa219F1493D5ee63cEbC266327E40F0A299D431B --json

# 4. Preflight the signed envelope (read-only)
node dist/application/preflight/cli.js preflight \
  --envelope <signed-hex> --policy policy.json --sponsor-role challenge --json

# 5. Broadcast — ONLY if step 4 returned APPROVED. Requires --broadcast.
node dist/application/preflight/cli.js submit \
  --payload <signed-hex> --broadcast --json

# 6. Read the receipt of an INCLUDED transaction (pure read; cannot cause inclusion)
node dist/application/preflight/cli.js receipt --tx-hash <hash> --json
# -> FOUND (echoes node status) | NOT_FOUND (pending/never sent) | UNREADABLE
# A NOT_FOUND receipt is NOT proof of failure.
```

---

## What RAKSA has already verified (no organizer action needed)

| Item | Evidence | File |
|---|---|---|
| Pharos Atlantic is live | Chain ID, block pin, gas estimation, simulation | [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md), `evidence/final/` |
| Sponsor contract deployed | 12,968 bytes at `0xfa219F...` | `evidence/final/`, [`docs/PHAROS_ATLANTIC.md`](docs/PHAROS_ATLANTIC.md) |
| Reference app deployed | 440 bytes at `0x8c8bd...` | `evidence/final/`, [`docs/PHAROS_ATLANTIC.md`](docs/PHAROS_ATLANTIC.md) |
| Accounts A/B have quota | A: 0.02 PROS, B: 0.01 PROS | `evidence/final/challenge01-vectors-checkpayment-preview.json` |
| All 1,611 unique tests pass | Type-check clean, build clean, 52 test files reachable, 0 unreachable | [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Reproduction Commands" |
| Signing and submission paths implemented | `src/application/challenge-wallets/signer.ts`, `src/application/pharos-0x53/transports/rpc-submission-transport.ts` | tracked source |

---

## Contact/handoff template (historical — not a current request)

> **Superseded.** Both questions this template was written for were resolved
> before execution: wallet reuse was authorized and Challenge 02 was defined by
> the Step 2 guide (`run(0)` → `ZeroInput()`) and executed as Boundary 1. Do not
> send this as a current request; see [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md)
> for the tracked record and [`README.md`](README.md) for remaining owner
> decisions.

---

**Executed already (no further permission needed):**

| Role | Hash | Status |
|---|---|---|
| A | [`0x43109054…`](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d) | `0x1` success, sponsored |
| B (control) | [`0xb9dfb9b8…`](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d) | `0x1` success, sponsored |
| C | [`0xb3b00898…`](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35) | `0x0` reverted, C paid its own gas |

Challenge 02 (Boundary 1): [`0x7b30dce5…`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c) — block 34,436,810, `status 0x0`.

**Classification: `EXECUTED`** — A/B/C executed in R18.1, and Challenge 02
executed separately: tx `0x7b30dce5…`, block 34,436,810, `status 0x0`, quota
−1.5e15 wei, sponsor paid, sender paid 0. The vector was defined by the Step 2
guide (`run(0)` → `ZeroInput()`) and verified on chain before broadcast.

**Superseded note:** the "Decision 1 / Decision 2" framing at the top of this
file is historical. Wallets were reused and A/B/C executed in R18.1; the vector
was defined by the Step 2 guide and Challenge 02 was executed as Boundary 1.
Full public record: [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) and
`evidence/step2/`.
