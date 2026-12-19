# RAKSA

**Preflight verification and policy enforcement for Pharos Atlantic sponsored
transactions (native transaction type `0x53`).**

RAKSA answers one question, and refuses to answer it dishonestly:

> *Would this exact signed transaction be sponsored, according to the bytes, the
> policy, and the sponsor's on-chain state as of one pinned block?*

It is a **preflight** tool. Its evaluation paths never sign, submit, broadcast, or
spend anything. A preflight approval is not inclusion and not execution.

Signing and broadcasting exist only as **separate, separately-invoked CLI
commands** (`sign`, `submit`), which cannot be reached from a preflight. `sign`
never broadcasts; `submit` never signs; and `submit` refuses to run without an
explicit `--broadcast` flag. See [`EXECUTION_GUIDE.md`](EXECUTION_GUIDE.md).

---

## Status

**Execution record (R18.1): wallets A/B/C executed on Pharos Atlantic. Three 0x53 transactions broadcast and confirmed by receipt.**

| Item | State |
| --- | --- |
| Type-check / build | ✅ passing (`tsc --noEmit` and `tsc` both exit 0) |
| Local regression suite | ✅ **1,678/1,678 passing, 0 fail** across **56 test files, 0 unreachable** |
| Live Atlantic RPC validation | ✅ recorded live reads in [`evidence/final/`](evidence/final/) and [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) (see [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md)) |
| Production signing path | ✅ implemented (`application/challenge-wallets/signer.ts`) — contract-payer path, offline |
| Submission transport | ✅ implemented (`application/pharos-0x53/transports/rpc-submission-transport.ts`) — one write method, no auto-retry |
| CLI / dashboard verdict source | ✅ both delegate to `runUnifiedPreflight` (parity pinned by `parity-r18.test.ts`) |
| Dashboard live preflight | ✅ implemented, **opt-in** (`POST /api/preflight/live`) — read-only transport, no write method reachable |
| Dashboard shows live observations | ✅ the values each run actually read, with block tag and exact decimal strings |
| Hosted / multi-user deployment | ❌ not supported — local loopback operator console only |
| **Wallet A** | ✅ **sponsored, `status 0x1`** — tx [`0x43109054…`](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d), block 34,421,069 |
| **Wallet B** | ✅ **sponsored, `status 0x1`** — tx [`0xb9dfb9b8…`](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d), block 34,421,113 — **the successful control, not a boundary** |
| **Wallet C** | ✅ **declined by sponsor, included and reverted (`status 0x0`)** — tx [`0xb3b00898…`](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35), block 34,421,140; the **sender** paid |
| Challenge 02 vector | ✅ **defined and verified on chain** — `run(0)` reverts with `ZeroInput()` (`0xaf458c07`); see [`evidence/step2/`](evidence/step2/) |
| **Challenge 02 execution** | ✅ **executed — Boundary 1 (on-chain)** — tx [`0x7b30dce5…`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c), block 34,436,810, `status 0x0`; quota −1.5e15 wei, sponsor paid 34,233e9 wei, sender paid 0 |
| **Challenge 01 vectors** | ⚠️ **declined in live read-only sponsor preview; not broadcast — Boundary 2 (reproducible preflight decision, no receipt)** — C `payerData` spoof → `InsufficientBudget` (9), A `value=1` → `NonZeroValue` (6); no transaction hash, no explorer link (see [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Boundary 2") |
| **Official kit v0.20.0** | ✅ **verified read-only** — kit at `v0.20.0` (`9e5d8d65`); preflight `ATLANTIC_PREFLIGHT_OK`; Challenge 01/02 dry-runs preview-only; kit `inspect` accepts the existing receipts. No broadcast. Two kit invariants (`directChargedToSender`, `directBudgetUntouched`) remain **NOT VERIFIED** — see [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md). Artifacts: [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) |
| Production readiness | ❌ not claimed |

**Latest repository revision: R19.4** (final submission readiness and
release-candidate gate: reviewer reproduction guide and demo script added,
evidence-audit corrections applied — stale counts, a non-canonical address
casing, a mislabelled byte-length figure, and a hex/decimal print in a tracked
verification script; no code, protocol, CLI, web or evidence behaviour changed).
**Latest capability change: R18.3** (receipt fee attribution, target revert
reason decoding, gas-limit bloat warning). `BUILD_INFO.revision` stays `R18.3`;
R18.4–R19.4 were documentation, metadata, comment/module-layout,
test-hardening, API-safety and packaging changes only.

See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) for the transactions, receipts,
measured quota impact, kit verification and fee attribution; machine-readable
evidence lives under [`evidence/`](evidence/). This revision's changes are
listed in [`CHANGELOG.md`](CHANGELOG.md).

**Final submission package:** [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) at the
repository root, with tracked evidence under [`evidence/final/`](evidence/final/),
[`evidence/step2/`](evidence/step2/) and
[`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/). Everything a reviewer needs is
tracked under `evidence/`, `docs/`, `src/`, `examples/` and the repository root.
`reports/` is a gitignored local working area and is not part of a public
checkout.

**Submission evidence, in one line each** (details in [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md)):

- **Boundary 1 (on-chain):** Challenge 02 `run(0)` — sponsor approved, target reverted with `ZeroInput()`, sponsor still paid, sender delta `0`, quota −1.5e15 wei. Tx [`0x7b30dce5…`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c).
- **Boundary 2 (reproducible preflight decision, no receipt):** Challenge 01 identity & call isolation — C `payerData` spoof → `InsufficientBudget`; A `value = 1` → `NonZeroValue`. Read-only sponsor previews; no transaction hash.
- **Successful control (not a boundary):** B `run(1)` — tx [`0xb9dfb9b8…`](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d), `status 0x1`.
- **Explorer links:** each `/tx/<hash>` route returns HTTP 200, but PharosScan is a client-rendered SPA with no public API — the transaction facts are verified against the chain, not against rendered HTML.

The build identifies itself as revision `R18.3` and reports
`liveNetworkVerified: true` in `BUILD_INFO`. That flag describes verification
against live Atlantic RPC (the live preflight path was exercised against the
real endpoint, and the recorded transactions were receipt-verified); it is not a
statement that the SDK's own submission boundary performs network I/O — that
boundary performs none by design. Live read-only connectivity, chain identity,
contract deployment and the four receipt re-verifications are recorded in
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) and [`evidence/final/`](evidence/final/).
Treat every "APPROVED" as a local verdict about one pinned snapshot, not as a
promise about the chain.

**Honest positioning.** RAKSA is not category-novel: ERC-4337 paymasters,
Tenderly/Blowfish simulation, and Pimlico/Biconomy/Gelato sponsorship
infrastructure all predate it. What is defensible is the discipline — the
`checkPayment` (view) vs `willPay` (state-changing) separation, three genuinely
distinct outcomes (`APPROVED` / `REJECTED` / `INCONCLUSIVE`) carried through to
exit codes, and a structural refusal to approve on incomplete evidence.

The C result is the strongest evidence for that discipline: the preflight said
`REJECTED`, the node still accepted the transaction, and only the receipt showed
that it reverted and cost gas. Node acceptance is not success.

### Where RAKSA sits (Track 2)

The challenge names three tracks — a custom `willPay` sponsorship policy
contract, a preflight guard / diagnostics CLI-SDK, and a minimal gasless dApp or
agent. RAKSA is submitted to the **preflight guard / diagnostics CLI-SDK track
(Track 2)**: a preflight verifier and policy-enforcement tool for `0x53`
transactions. Its Boundary 2 is the reproducible Challenge 01 preflight decision
(identity and call-isolation previews), not an on-chain receipt; Boundary 1 is
on-chain. RAKSA is not a `willPay` policy contract and not a gasless dApp/agent.

---

## Decision semantics

Every preflight returns exactly one of three outcomes.

| Outcome | Meaning |
| --- | --- |
| `APPROVED` | Every mandatory check ran and passed against one consistent block. Reachable only through the complete authoritative pipeline. |
| `REJECTED` | A mandatory condition was verified to fail. Definitive, not retryable without changing the input. |
| `INCONCLUSIVE` | A mandatory condition could not be evaluated: unsupported, unavailable, or unverifiable. **Never treated as a refusal, and never promoted to an approval.** |

There is no partial success. Eleven passing checks do not compensate for one
unavailable mandatory check.

### Four things that are not the same

| Stage | What it is | What RAKSA's preflight proves |
| --- | --- | --- |
| Preflight approval | A local verdict over one pinned block snapshot and signed bytes | This verdict only (`APPROVED`) |
| Live sponsor acceptance | The sponsor contract's decision when the transaction is actually submitted | Nothing — preflight never calls `willPay` and never submits |
| Transaction inclusion | The transaction appearing in a block with a receipt | Nothing — preflight never broadcasts or waits for inclusion |
| Actual fee payment | The balance movement around the receipt block | Nothing — fee-bearer analysis reads receipts separately |

A preflight approval is **not** live sponsor acceptance, **not** transaction
inclusion, and **not** proof of who paid. Conversely, inclusion in a block is
not success: wallet C was included and reverted (`status 0x0`), and Challenge 02
was included and reverted while the sponsor still paid.

---

## What RAKSA never does

- It never reads, prints, parses, or stores private keys, seeds, or credentials
  during preflight. (The separate, explicitly-invoked `sign` CLI command reads a
  key from the environment; it never prints it and never broadcasts.)
- It connects to a wallet in read-only mode only (account, chain ID and PHRS
  balance reads) and never signs anything during preflight; the browser never
  requests a signature and holds no key material.
- It never calls `willPay` (which reserves sponsor quota).
- It never calls `eth_sendRawTransaction` from any preflight path.
- The **offline** evaluation path (`POST /api/preflight`, the default) performs
  **zero network I/O**. It has no transport at all.
- The **live** evaluation path (`POST /api/preflight/live`) is **opt-in** and
  read-only: its transport's method allowlist contains reads only, and it can
  reach no write method. It returns a verdict to the caller and stores nothing.

These are enforced by the code and pinned by regression tests, not merely
promised here. `src/web/live.test.ts` asserts the read-only property against the
methods the route *actually issued*, not against a comment.

---

## Requirements

- Node.js 20 or newer (the suite is exercised on Node 24; `.nvmrc` pins `24`
  for version managers, and `package.json` declares `engines.node >=20.0.0`).
- npm (the lockfile is version 3; `package.json` declares `packageManager:
  npm@11.16.0` for Corepack users — verified with npm 11.16.0, and any npm that
  reads lockfile v3 works).

No other runtime dependency is added: the package depends on `viem` only.

---

## Build and test

```bash
npm ci             # clean install from package-lock.json (exact tree)
npm run build      # tsc -> dist/
npm test           # the frozen published-core test set
npm run lint       # tsc --noEmit
```

`npm ci` is the reproducible install: it deletes `node_modules/` and installs
exactly the locked tree (verified in R14 from a directory containing only
`package.json` + `package-lock.json` — 16 packages, `viem 2.58.10`). `npm install`
is also supported and reuses the same lockfile. A clean `tsc` build is
byte-identical across runs (612 emitted files, verified by hashing `dist/`
across two consecutive builds).

`npm test` runs the frozen `test` script's eleven explicit entry points; those
eleven side-load every other suite from `src/index.test.ts`, so the command
executes the **whole** regression suite — all 56 test files, 1,678 tests, 0
unreachable. The measured counts are recorded in
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Reproduction Commands".

Note: `package.json` is integrity-pinned and its `test` script enumerates eleven
explicit `dist` paths, so a new suite cannot be named there. New suites are
registered by side-effect import in `src/index.test.ts`, which is one of those
eleven entry points.

### Web console

```bash
npm run build                        # tsc -> dist/
node dist/web/server.js              # serves http://127.0.0.1:4173
```

The server binds **loopback only** (`127.0.0.1`) by design: it is a local
operator console with no authentication. Environment variables:

- `RAKSA_PORT` — port (default `4173`).
- `RAKSA_LIVE_PREFLIGHT=1` — opt in to the read-only live path
  (`POST /api/preflight/live`, draft chain reads, and the Receipt Inspector).
  Without it those routes are absent and drafts report UNAVAILABLE live checks.
- `RAKSA_ALLOW_REMOTE=1` — explicit opt-in required before any non-loopback
  bind is accepted; there are still no credentials, so remote exposure puts the
  decision surface on the network. Do not use it casually.

Health check: `GET /api/health` returns `{"status":"ok","service":"raksa-web",
"scope":"local-process-only","networkObserved":false,"sdkLoaded":true,...}`. It
reports process liveness only — never Pharos network health.

Shutdown: the process handles `SIGINT`/`SIGTERM`, stops accepting connections,
lets in-flight requests finish within 5 s, and releases the port. On Windows a
console Ctrl+C works; a programmatic `TerminateProcess` (for example
`child.kill()` from Node) ends the process immediately without the grace path.

Simple Mode (default) uses a **read-only** wallet connection and an unsigned
native-transfer draft; Developer Mode evaluates signed 0x53 envelopes. Only
the unified pipeline over a signed envelope can produce `APPROVED`.

### Hosted deployment

**Not supported.** This build has no authentication, no tenant isolation, and no
per-user RPC accounting; it is a single-operator loopback tool. See
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Operating model and hosted
deployment" for the controls that would be required before any hosted
deployment. Do not expose the server publicly.

---

## Quick start (SDK)

### 1. Verify an envelope offline

Sender recovery needs no network. Identity comes from the signature, never from
a caller-supplied address.

```js
import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';

const verification = await verifySenderFromEnvelope(signedEnvelopeHex);

if (verification.status !== 'VERIFIED') {
  // INVALID or INDETERMINATE: do not proceed.
  console.error(verification.status, verification.code, verification.reason);
} else {
  console.log('sender', verification.sender);
  console.log('hash  ', verification.transactionHash);
}
```

### 2. Run the authoritative preflight

`runUnifiedPreflight` is the **only** entry point that can produce `APPROVED`.
It requires a read-only transport that you supply; this package ships none.

```js
import { runUnifiedPreflight } from 'raksa/preflight';

const result = await runUnifiedPreflight({
  envelope: signedEnvelopeHex,
  policy,            // a PolicySet, see docs/SDK_USAGE.md
  chainId: 688689n,  // the chain you believe you are talking to
  rpc,               // an object implementing the EthCallRpc read surface
  sponsorRole: 'challenge',
});

switch (result.outcome) {
  case 'APPROVED':
    // One pinned snapshot passed every mandatory check.
    break;
  case 'REJECTED':
    // Definitive: read result.reasonCode.
    break;
  case 'INCONCLUSIVE':
    // Could not decide. Retry later or add the missing capability.
    // Do NOT treat this as a refusal.
    break;
}
```

Without a transport (or with one that cannot pin a block), the pipeline returns
`INCONCLUSIVE` with reason `SNAPSHOT_UNAVAILABLE`. That is deliberate: it fails
closed rather than guessing.

Runnable, offline examples live in:

- [`examples/basic-preflight/`](examples/basic-preflight/) — verify, then watch
  the pipeline refuse to approve when no chain transport is provided.
- [`examples/custom-policy/`](examples/custom-policy/) — build a custom policy
  and see a policy rejection happen with zero network reads.

---

## Package surface

The `exports` map is the supported API. Deep imports are refused by design.

| Specifier | Contents |
| --- | --- |
| `raksa` | Builders, policy engine, guard helpers, intelligence, protocol types. |
| `raksa/preflight` | The authoritative unified preflight pipeline, the legacy sponsor-readiness probe, and the CLI. |
| `raksa/pharos-0x53` | RLP decode, 14-field transaction decode, canonical round-trip, hashing, sender recovery, and the secure submission boundary. |
| `raksa/native-sponsored` | Protocol types, static validation, envelope serialization, digests, recovery, and local signing/assembly. |
| `raksa/challenge-wallets` | Deterministic challenge-wallet derivation utilities. |

**Legacy codec (deprecated, non-canonical).** The root barrel still exports
`SponsoredTransactionBuilder`, `encodeSignedSponsoredTransaction`,
`decodeSponsoredTransaction`, `calculateSponsoredTransactionHash`,
`validateSponsoredTransaction` and `createSponsoredTransactionBuilder`. Those
are the **Phase 2A** codec, which does **not** produce or accept the canonical
`0x53 ‖ rlp(14 fields)` envelope: its encoder concatenates hex fields without
RLP framing, its decoder returns a placeholder, and its hash is not the
protocol hash. They are retained, with unchanged behaviour, only so existing
imports keep compiling; they are marked `@deprecated` and are **not** repaired
here. Use `raksa/native-sponsored` to build and encode, and `raksa/pharos-0x53`
to decode, verify, hash and recover a sender.

**Not distributed:** `dist/application/pharos-client.*` (a write-capable RPC
client containing `eth_sendRawTransaction`) is excluded from the npm tarball by
a `files` negation, together with `dist/application/middleware.*` (its only
production importer, which is unreachable from the `exports` map) and every
compiled `dist/**/*.test.*` artefact. All three remain in the repository so the
frozen `test` script can still run them; only DISTRIBUTION is narrowed. With
those exclusions the published package is closed: every relative import in every
packed module resolves inside the tarball. The only write-capable module in the
published package is the explicit `RpcSubmissionTransport`, which no read-only
entry point reaches and which the CLI constructs only after the `--broadcast`
gate.

**Type change — `averageFee`.** `IntelligenceMetric.averageFee`,
`SponsorMonitor.getAverageFee()` and
`IntelligenceSystem.getGlobalMetrics().averageFeePerTransaction` are
`bigint | 'UNKNOWN'`. `'UNKNOWN'` means no fee observation exists; `0n` is
reserved for an observed zero. Narrow before doing arithmetic — see
[`docs/SDK_USAGE.md`](docs/SDK_USAGE.md) §9.

---

## Repository layout

```
src/
  index.ts                     root SDK barrel
  transaction-builder.ts       legacy Phase 2A codec — NON-CANONICAL, deprecated
  policy.ts                    policy construction
  guard.ts                     static protocol/guard helpers
  lens.ts                      receipt analysis
  intelligence.ts              sponsor monitoring
  application/
    preflight/                 authoritative pipeline (unified.ts) + legacy probe
    pharos-0x53/               inbound 0x53 adapter and secure submission boundary
    native-sponsored-transaction/  protocol, encoding, digests, signing, recovery
    challenge-sponsor-reader.ts     read-only sponsor state reads
    read-only-rpc.ts           the single read-method allowlist + transport
  web/                         local dashboard (loopback only); offline by default,
                               opt-in read-only live preflight
public/                        static dashboard assets
examples/                      offline runnable examples
docs/                          developer documentation and historical classification
evidence/                      tracked on-chain, step-2 and kit evidence
reports/                       local audit notes (gitignored; absent from a public checkout)
SUBMISSION_PROOF.md            organizer-required boundary & fee attribution proof
```

---

## Documentation

- [`docs/README.md`](docs/README.md) — documentation map and classification of
  current references versus retained historical records.
- [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) — ordered reproduction guide using
  tracked public files only: offline install/build/test, read-only CLI
  preflight and receipt re-verification, package install and import smoke.
- [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) — short demo script: the problem, the
  preflight decision, fee attribution, and what the evidence does not prove.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layers, trust boundaries,
  and the check pipeline.
- [`docs/PHAROS_ATLANTIC.md`](docs/PHAROS_ATLANTIC.md) — chain facts, sponsor
  roles, and what has and has not been verified.
- [`docs/PREFLIGHT_DECISIONS.md`](docs/PREFLIGHT_DECISIONS.md) — the full
  decision table and reason codes.
- [`docs/SDK_USAGE.md`](docs/SDK_USAGE.md) — API recipes.
- [`SECURITY.md`](SECURITY.md) — threat model and reporting.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — invariants and workflow.

---

## License

No license has been selected by the project owner. See [`LICENSE`](LICENSE).
`package.json` (and the root entry of `package-lock.json`) declares
`"license": "UNLICENSED"`, the npm convention for "no licence granted" — it is a
statement of the current status, not a licence choice, and grants no rights.
The owner must still choose a license and a copyright holder line.

---

## Remaining blockers

- **Challenge 01 on-chain receipts are not executed.** Both official vectors
  were declined by the live ChallengeSponsor `checkPayment` view (C `payerData`
  spoof → `InsufficientBudget`, index 9; A `value = 1` → `NonZeroValue`, index 6),
  but neither was broadcast, so no receipt exists. Broadcasting requires an
  organizer decision about the challenge keys that were exposed earlier in the
  project session; those keys are treated as compromised and no broadcast was
  performed with them. Full record and the exact decision needed:
  [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Boundary 2" and
  [`ORGANIZER_UNBLOCKING_CHECKLIST.md`](ORGANIZER_UNBLOCKING_CHECKLIST.md).
- **Challenge 02 is executed, with one documented disagreement.** Tx
  `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c` (block
  34,436,810, `status 0x0`): ChallengeSponsor approved `run(0)`, the target
  reverted with `ZeroInput()`, quota fell by the full 1.5e15 wei reservation, the
  sponsor paid 34,233e9 wei, and the sender paid nothing. RAKSA's preflight
  refused these same bytes (`GAS_UNVERIFIABLE`) and that verdict was correct —
  the call did revert; it was broadcast deliberately as a probe, on explicit
  authorization. The guide's "settled at `gasUsed × effectiveGasPrice`" was **not**
  observed: no refund of the 1,465,767,000,000,000 wei difference appeared
  through block 34,436,947. Full record: [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md)
  §"Boundary 1" and [`evidence/step2/`](evidence/step2/).
- **Sender activation** and **vault watermark** have no authoritative on-chain
  answer in the pinned sources. They are reported as typed `UNKNOWN`
  observations and do not silently pass.
- **Contract-creation** envelopes are refused as unsupported rather than
  approximated.
- **FaucetSponsor** and **TargetedSponsor** have no implemented read path;
  requesting either role yields `INCONCLUSIVE`, not a guess.
- **Only Pharos Atlantic (chain 688689) is supported.** The chain profile list is
  a *binding* list, not a network list: `local-test` exists so the published
  chain-1337 specification fixture can exercise the full pipeline. There is no
  multi-chain support and none is claimed.
- **Preflight history is session-only in the dashboard.** No evaluation is
  persisted to disk or to browser storage. This is deliberate — an on-disk log of
  evaluated envelopes is a record of signed transactions, and RAKSA does not
  create one without an explicit owner decision.
- **The receipt `payer` field is not payment proof.** All four recorded `0x53`
  receipts carry the sponsor's address in `payer` — including wallet C's, where
  the sender actually paid. RAKSA therefore derives the fee bearer from the
  sender's balance delta across the receipt block (`eth_getBalance` at
  `blockNumber − 1` and `blockNumber`, recomputed, never trusted from a caller)
  and reports `feeBearer` (`SPONSOR` | `SENDER` | `MIXED_OR_UNEXPLAINED` |
  `UNVERIFIED`) and `sponsorPayment` (`SPONSOR_QUOTA_RESERVED` |
  `SPONSOR_PAYER_REPORTED_UNCONFIRMED` | `SENDER_PAID_NO_SPONSOR_EVIDENCE` |
  `CONFLICTING_EVIDENCE` | `UNVERIFIED`) separately. A vault balance change
  alone is not final proof, and an unreadable balance is `UNVERIFIED` rather
  than assumed zero. See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).
- **No official Pharos source specifies a maximum gas limit.** RAKSA's
  gas-limit bloat warning (above 2× the documented sizing target) is labelled
  `RAKSA_INTERNAL_POLICY` and never changes the gas verdict.
- **Two starter-kit invariants are NOT VERIFIED.** The kit's Challenge 02 kata
  also checks `directChargedToSender` and `directBudgetUntouched`, which require
  a **direct self-paid `0x02` `willPay`** transaction that does not exist in
  any evidence file. They are additional starter-kit verification, not part of
  the Step 2 guide's submission minimum, and the kit's `allPassed` is therefore
  not claimed. Broadcasting that transaction is blocked on explicit
  authorization and would spend A's own balance. See
  [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Kit invariants".
- **Explorer rendering is not verifiable from here.** PharosScan returns the
  same client-rendered SPA shell (HTTP 200) for every `/tx/<hash>` route and
  exposes no public API. The transaction facts are verified against the chain;
  the explorer links are navigation aids. See
  [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"PharosScan explorer links".
- **Real-wallet A1–A10 scenarios are NOT VERIFIED.** The read-only EIP-1193
  surface is covered by mock-provider tests only; no real browser extension was
  available. The method list is `eth_accounts`, `eth_requestAccounts`,
  `eth_chainId`, `eth_getBalance`, `wallet_revokePermissions`; no signing or
  sending method exists. Not required by the challenge.
