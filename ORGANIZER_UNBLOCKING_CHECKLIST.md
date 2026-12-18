# UNBLOCKING CHECKLIST — Organizer Actions Required

## For the hackathon organizers

RAKSA is complete and ready. It is blocked on two external decisions:

### **Decision 1: Wallet reuse authorization (PRIMARY)**

**Current status:**
- Organizer-provided wallets A/B/C exist in `.env` (addresses: `0xEE860B`, `0x1ECF2e`, `0xDF25bc`)
- Earlier accidental exposure of private keys in this session
- Official challenge instructions (starter kit repo, Step 2 gist, submission form) are not accessible from this environment
- R17.2 instruction #7 forbids signing/broadcasting until reuse is confirmed

**Organizer must confirm ONE of:**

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

**What remains is an operator decision, not an organizer one:** RAKSA's preflight
refuses `run(0)` (`INCONCLUSIVE` / `GAS_UNVERIFIABLE`, stops at `GAS`), because a
reverting call is never approved. Broadcasting it to demonstrate that the sponsor
reserves quota before the target call requires sending a payload preflight
declined to endorse. See `reports/STEP2/README.md` §5.

No organizer answer is needed for the vector any more. If a decision is wanted,
it is: *"is broadcasting a preflight-refused reverting probe acceptable
evidence?"*

---

## Reproduction commands (for verification)

Once organizer provides reuse confirmation or new keys. Note that **signing and
broadcasting are two separate commands**, each with its own gate — there is no
single `--sign --submit` invocation:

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
| Pharos Atlantic is live | Chain ID, block pin, gas estimation, simulation | `reports/R16.0/LIVE_NETWORK_EVIDENCE.md` |
| Sponsor contract deployed | 12,968 bytes at `0xfa219F...` | `reports/R17.2/ONCHAIN_EVIDENCE.md` |
| Reference app deployed | 440 bytes at `0x8c8bd...` | `reports/R17.2/ONCHAIN_EVIDENCE.md` |
| Accounts A/B have quota | A: 0.02 PROS, B: 0.01 PROS | `reports/R17.2/ONCHAIN_EVIDENCE.md` |
| All 1,421 unique tests pass | Type-check clean, build clean, 39/39 files reachable, 0 orphans | `reports/R18.0/TEST_RESULTS.md` |
| Signing and submission paths implemented | `signer.ts`, `rpc-submission-transport.ts` | `reports/R18.0/` |

---

## Contact/handoff template

**Send to organizer:**

> RAKSA challenge execution is ready. Two external confirmations needed:
> 
> 1. **Challenge 02 vector:** Which calldata/parameter causes the target to revert?
>    (Wallets A/B/C have already been executed; see below.)
>
> Once the vector is confirmed, Challenge 02 execution takes ~15 minutes.
>
> Evidence so far: `reports/R18.1/ONCHAIN_EVIDENCE.md`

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

**Superseded note:** the "Decision 1 / Decision 2" framing above is historical.
Wallets were reused and A/B/C executed in R18.1; the vector was defined by the
Step 2 guide. Full record: `reports/STEP2/CHALLENGE_02_RESULT.md`.
