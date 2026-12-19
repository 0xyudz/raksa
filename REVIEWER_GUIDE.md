# RAKSA — Reviewer Reproduction Guide

Everything below uses **tracked public files only**. `reports/` is gitignored and
is not needed for any step. No wallet, no `.env`, no private key and no
transaction broadcast is required — every command is offline or read-only.

- **What this is:** a preflight verifier for Pharos Atlantic sponsored
  transactions (native type `0x53`).
- **What this is not:** a signing service, a broadcaster, a `willPay` policy
  contract, or a hosted multi-user product. See §"What each step proves" and
  [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Not claimed".
- **Evidence record:** [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

---

## 0. Prerequisites

| Requirement | Value |
| --- | --- |
| Node.js | `>= 20.0.0` (`package.json` `engines.node`; recorded runs used 24.18.0) |
| npm | lockfile v3; `packageManager` is `npm@11.16.0` |
| Wallet / key / `.env` | **not required** for any command in this guide |
| Network | only for §3 and §4; §1, §2, §5 and §6 are fully offline |

---

## 1. Offline — install, type-check, build

```bash
npm ci                  # exact tree from package-lock.json
npm run lint            # tsc --noEmit
npm run build           # tsc -> dist/
```

Expected on this revision:

| Command | Expected |
| --- | --- |
| `npm ci` | 16 packages, 0 vulnerabilities |
| `npm run lint` | exit 0, no output |
| `npm run build` | exit 0; `dist/` contains 388 emitted files |

There is no `npm test` step in this revision. The 56 `src/**/*.test.ts` suites
and the frozen `test` script that named eleven `dist/*.test.js` entry points were
removed in R20.1, so the earlier 1,678-test count is **withdrawn**; do not read
its absence as a passing suite. The `exports` map is unchanged.

---

## 2. Offline — the two runnable examples

```bash
node examples/basic-preflight/index.mjs
node examples/custom-policy/index.mjs
```

| Command | Expected |
| --- | --- |
| `examples/basic-preflight` | sender + hash recovered offline, then `INCONCLUSIVE` / `SNAPSHOT_UNAVAILABLE` — with no chain transport the pipeline refuses to approve |
| `examples/custom-policy` | two `REJECTED` / `POLICY_REJECTED` verdicts, **0 chain reads** |

Both exit 0 and perform no network I/O.

Optional integrity check that the recorded example asset is still the projection
of the tracked evidence:

```bash
node scripts/build-recorded-examples.mjs --check
# -> recorded-examples.js is up to date
```

---

## 3. Read-only — preflight a recorded signed envelope (needs RPC)

The envelope is the recorded signed `run(1)` transaction in
[`evidence/step2/run1-signed.json`](evidence/step2/run1-signed.json), field
`serialized`. Copy that hex string and pass it as `--envelope`:

```bash
node dist/application/preflight/cli.js preflight \
  --envelope <the "serialized" hex string from evidence/step2/run1-signed.json> \
  --policy evidence/step2/policy-standard.json \
  --sponsor-role challenge --json
```

Expected: **exit 0**, `outcome: "APPROVED"`, `reasonCode: "ALL_CHECKS_PASSED"`,
12 checks, and `guarantees.signed/broadcast/willPayInvoked/guaranteesInclusion`
all `false`.

Note the envelope's own hash is `0x2147fd9e…` (nonce 2) — it is a **recorded
vector that was never broadcast** and is *not* the on-chain wallet-A
transaction `0x43109054…` (nonce 1). The `run(0)` envelope in
`evidence/step2/run0-signed.json` *is* the envelope that was later broadcast as
Challenge 02 (`0x7b30dce5…`). See
[`public/recorded-examples.js`](public/recorded-examples.js) for both records.

The public endpoint (`https://atlantic.dplabs-internal.com`) is intermittent; a
read that fails is reported as `UNVERIFIED` or `INCONCLUSIVE`, never assumed
zero or assumed passing.

---

## 4. Read-only — re-verify the four receipts and their fee bearer (needs RPC)

```bash
# Sender-pays case (tx C)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35 --json

# Boundary 1 (Challenge 02)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json

# B control, and A's funded-role transaction
node dist/application/preflight/cli.js receipt \
  --tx-hash 0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d --json
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d --json
```

Each reads one `eth_getTransactionReceipt` and two `eth_getBalance` calls
(`blockNumber − 1` and `blockNumber`) from the allowlisted public RPC. The
verdict fields live under `analysis`:

| Transaction | `receipt.status` | `feeBearer` | `sponsorPayment` | `senderBalance.deltaWei` |
| --- | --- | --- | --- | --- |
| C — zero quota | `0x0` | `SENDER` | `SENDER_PAID_NO_SPONSOR_EVIDENCE` | `-28612000000000` |
| Challenge 02 — Boundary 1 | `0x0` | `SPONSOR` | `SPONSOR_QUOTA_RESERVED` | `0` |
| B — control | `0x1` | `SPONSOR` | `SPONSOR_QUOTA_RESERVED` | `0` |
| A — funded role | `0x1` | `SPONSOR` | `SPONSOR_QUOTA_RESERVED` | `0` |

All four receipts report the **sponsor** in `receipt.payer`, including tx C where
the sender paid. The `payer` field is not payment proof; attribution comes from
the recomputed sender balance delta, the decoded `QuotaReserved` log and the
per-sender budget change.

---

## 5. Read-only — the reproducible boundary-verification scripts

These are the scripts that produced the tracked evidence. They are tracked,
read-only, and re-read everything from chain:

```bash
node scripts/step2-verify.mjs        # independent re-verification of Challenge 02
node scripts/step2-settlement.mjs    # did the reservation settle or stay spent?
```

`scripts/step2-verify.mjs` re-reads the receipt, decodes the `QuotaReserved`
log, and re-reads `remainingBudgetWei` and the vault at stated block heights.
Expected (measured on this revision):

| Check | Expected |
| --- | --- |
| block | `34436810` |
| `status` / `type` | `0x0` (reverted) / `0x53` |
| `gasUsed × effectiveGasPrice` | `34233000000000` wei |
| log `topic0` | `0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599` (`QuotaReserved`) |
| decoded `reserve` / `remaining` | `1500000000000000` / `17000000000000000` |
| budget `before` → `after` | `18500000000000000` → `17000000000000000` (`-1500000000000000`) |
| vault `lockedWei` delta | `-34233000000000` |
| A balance before → after | `19979000000000000` → `19979000000000000` (delta `0`) |

`scripts/step2-settlement.mjs` shows that the reservation was **not** refunded:
`spent at receipt == reserve` is `true` and `spent at latest == actual fee` is
`false`. The script compares against `latest`, so the second line reflects the
state at the block it read — that is the measurement, not a protocol claim.

The remaining `scripts/step2-*.mjs` files (`step2-before`, `step2-after`) are
the scripts that **wrote** the tracked `evidence/step2/` snapshots. They are
read-only too, but re-running them rewrites tracked files, so do not run them
unless you intend to modify the evidence tree.

---

## 6. Package installation and public API import

```bash
npm pack --dry-run --json          # 433 entries, no src/ reports/ .env node_modules
npm pack                           # writes raksa-0.1.0.tgz
```

The tarball contains `dist/`, `docs/` (8 files: 5 documents plus 3 console
screenshots under `docs/screenshots/`), `examples/`, `evidence/`,
`public/` and the root documents; it excludes `dist/application/pharos-client.*`
(8 artefacts, a write-capable RPC client) and `dist/application/middleware.*`
(4 artefacts).
`npm pack --dry-run` is 433 entries and the published dependency graph is
closed: 0 unresolved relative imports and 0 missing transitive dependencies
across every packed module.

One documentation nuance, unchanged from earlier revisions: `package.json`
`files` lists named root documents, so `REVIEWER_GUIDE.md` is **not** inside the
tarball, even though the packed `README.md` and `docs/README.md` link to it. In a
git checkout every link resolves; in an unpacked tarball that particular link
does not. Nothing in the published API depends on it.

Install it into a scratch directory and import every published specifier:

```bash
mkdir /tmp/raksa-consumer && cd /tmp/raksa-consumer
npm init -y
npm install /path/to/raksa-0.1.0.tgz
node --input-type=module -e "
  for (const s of ['raksa','raksa/preflight','raksa/pharos-0x53','raksa/native-sponsored','raksa/challenge-wallets']) {
    const m = await import(s);
    console.log(s, Object.keys(m).length);
  }
"
```

Expected export counts: `45 / 18 / 29 / 52 / 34`.

The package depends on `viem` only; `@noble/hashes` and `@noble/curves` arrive
transitively through `viem`. Deep imports outside the `exports` map are refused
by design.

---

## 7. What each step proves, and what it does not

| Step | Proves | Does **not** prove |
| --- | --- | --- |
| §2 examples | the pipeline refuses to approve without a pinned snapshot, and policy rejection is local | live sponsor behaviour |
| §3 CLI preflight | the recorded signed bytes decode, round-trip, recover the sender, and reach `APPROVED` against **one pinned block** | live sponsor acceptance at submission time, inclusion, or who paid |
| §4 CLI receipt | who was debited, recomputed from balances, logs and budget | whether the sponsor will accept a future transaction |
| §5 scripts | the Challenge 02 result is independently re-derivable from chain state | the kit's two unexecuted invariants (`directChargedToSender`, `directBudgetUntouched`) |
| §6 pack + import | the published package is closed and importable | runtime behaviour against a real chain |

There is no regression-suite step in this revision: the 56 test suites and the
`npm test` script were removed in R20.1. The type-check and the build are the
only automated checks left on this tree, and neither executes the pipeline
end-to-end — §2 and §3 do.

A preflight `APPROVED` is a verdict about one block snapshot. It is not live
sponsor acceptance, not inclusion, and not proof of who paid. Conversely,
inclusion is not success: tx C and Challenge 02 were both included and reverted.

---

## 8. Known limitations (short list)

The full list is [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Not claimed" and
[`README.md`](README.md) §"Remaining blockers". The items a reviewer is most
likely to look for:

- **Boundary 2 has no receipt.** The two Challenge 01 vectors were declined by
  the live sponsor's read-only `checkPayment` view and were never broadcast, so
  there is no transaction hash and no explorer link for them.
- **Kit `allPassed` is not claimed.** Two kit invariants need a direct
  self-paid `0x02` `willPay` transaction that was never sent.
- **No quota refund was observed** through block 34,436,947.
- **Explorer pages are not machine-verifiable.** PharosScan is a client-rendered
  SPA with no public API; the facts are verified against the chain.
- **Only Pharos Atlantic (chain 688689) is supported.**
- **Hosted multi-user deployment is not supported** — local loopback operator
  console only, no authentication.
- **Real-wallet A1–A10 scenarios are NOT VERIFIED** against a browser extension.
- **No license has been selected** (`UNLICENSED`; `LICENSE` is a placeholder).

---

## 9. Release-candidate gate (R20.1)

Measured on this revision from a clean tree:

| Gate | Result |
| --- | --- |
| `npm ci` | 16 packages, 0 vulnerabilities |
| `npm run lint` (`tsc --noEmit`) | exit 0 |
| `npm run build` (`tsc`) | exit 0; 388 emitted files |
| `npm pack --dry-run` | 433 entries; no `src/`, `reports/`, `.env`, `node_modules`; 0 middleware / pharos-client / `*.test.*` artefacts |
| Extracted tarball | 433 files; imports every published specifier (45/18/29/52/34) |
| Dependency closure | 0 unresolved relative imports, 0 missing transitive dependencies |
| Secret scan | 0 findings across 165 tracked files and every revision in history; `.env` never tracked |
| Working tree | clean at commit |

**No `npm test` row.** The 56 `src/**/*.test.ts` suites and the `test` script
were removed in R20.1; the 1,678-test figure measured in R19.4 and R20.0 is
withdrawn and is no longer asserted. The broadcast-boundary assertions
(`CLOSE-1…5`, `BCAST-1…4`, `SMOKE-1`) were part of
`src/distribution-boundary.test.ts` and went with it — the property they checked
is still enforced by the code, but it is no longer machine-checked on this tree.

Compare with R20.0: the same export counts. `dist/` now emits 388 files instead
of 612 because the 224 compiled `dist/**/*.test.*` artefacts are gone, and the
pack is 430 entries instead of 431 because `EXECUTION_GUIDE.md` left `files`.
Those R20.1 figures are historical; the current pack is **433** entries after
the three console screenshots under `docs/screenshots/` were added (tracked
files 162 → 165, no code change).
No executable behaviour changed; no invariant was relaxed, but the automated
coverage that enforced it is no longer present.

---

## 10. Owner decisions still open

See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Owner decisions" and
[`README.md`](README.md) §"Remaining blockers". No decision has been taken on
the owner's behalf: license and copyright holder, public GitHub repository and
remote, push permission, npm publication, removal of the deprecated legacy codec
exports, handling of the previously exposed Challenge 01 keys, hosted
deployment, and real-wallet A2–A10 testing. (The disposition of the historical
documents was decided by the owner: removed in R20.0 and R20.1.)
