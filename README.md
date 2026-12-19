# RAKSA — Pharos Sponsored-Transaction Preflight Guard

**Check before you send.**

[![License: UNLICENSED](https://img.shields.io/badge/license-UNLICENSED-lightgrey)](#15-technology-stack-and-license)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-3c873a)](#8-quickstart)
[![Pharos Atlantic: 688689](https://img.shields.io/badge/Pharos%20Atlantic-688689-4b6bfb)](#9-pharos-network-compatibility)
[![Transaction type: 0x53](https://img.shields.io/badge/tx%20type-0x53-555555)](#9-pharos-network-compatibility)
[![Test suite: none in this revision](https://img.shields.io/badge/test%20suite-none%20in%20R20.1-orange)](#12-limitations-and-non-goals)

RAKSA is a local preflight verifier and policy-enforcement tool for **Pharos
Atlantic sponsored transactions** (native transaction type `0x53`). It answers
one question, using the signed bytes, an explicit policy, and a single pinned
block:

> *Would this exact signed transaction be sponsored, according to the bytes, the
> policy, and the sponsor's on-chain state as of one pinned block?*

RAKSA is a **preflight guard**, not a wallet, not a gasless transaction
executor, and not a guaranteed sponsorship service. A preflight approval is a
local verdict about one block snapshot: it is not live sponsor acceptance, not
inclusion, and not proof of who paid. Every evaluation path reads only; it never
signs, submits, broadcasts, or calls `willPay`.

**Hackathon track:** Pharos Developer Challenge — **Track 2: Preflight Guard /
Monitor (SDK or CLI)**.

---

## 1. Current status

| Item | State |
| --- | --- |
| Package | `raksa` `0.1.0`, ESM, TypeScript; **not published to npm** |
| Target network | Pharos Atlantic Testnet, chain ID `688689`, transaction type `0x53` |
| Latest repository revision | R20.1 (cleanup of non-deployed markdown and test suites) |
| `BUILD_INFO` | `version: "0.1.0"`, `network: "Pharos Atlantic Testnet"`, `chainId: 688689`, `revision: "R18.3"`, `buildDate: null`, `liveNetworkVerified: true` |
| Evaluation surfaces | SDK (`raksa`, `raksa/preflight`, …), CLI, local HTTP API, local web console |
| On-chain evidence | Four recorded `0x53` transactions, receipts, fee attribution and budget reads in [`evidence/final/`](evidence/final/) and [`evidence/step2/`](evidence/step2/) |
| Starter-kit evidence | Official kit v0.20.0 read-only verification in [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) |
| Automated test suite | **None in this revision** — R20.1 removed the 56 `src/**/*.test.ts` suites and the `npm test` script; the earlier 1,678-test count is withdrawn |
| Hosted deployment | **None** — the web console binds `127.0.0.1` only and has no authentication |
| Production readiness | **Not claimed** |
| License | `UNLICENSED`; [`LICENSE`](LICENSE) is a placeholder — no open-source license selected |

`BUILD_INFO.revision` (`R18.3`) identifies the SDK capability set, not the
documentation revision. `liveNetworkVerified: true` records that the live
read-only path was exercised against Atlantic and four transactions were
receipt-verified; it is not a safety claim, a security audit, or a promise about
future chain state.

---

## Contents

1. [Current status](#1-current-status)
2. [Demo and quick access](#2-demo-and-quick-access)
3. [The problem](#3-the-problem)
4. [How RAKSA works](#4-how-raksa-works)
5. [User workflow](#5-user-workflow)
6. [Architecture](#6-architecture)
7. [Features](#7-features)
8. [Quickstart](#8-quickstart)
9. [Pharos network compatibility](#9-pharos-network-compatibility)
10. [Evidence and verification](#10-evidence-and-verification)
11. [Security model](#11-security-model)
12. [Limitations and non-goals](#12-limitations-and-non-goals)
13. [Hackathon track mapping](#13-hackathon-track-mapping)
14. [Documentation index](#14-documentation-index)
15. [Technology stack and license](#15-technology-stack-and-license)

---

## 2. Demo and quick access

**There is no hosted deployment or hosted demo for RAKSA.** The tool runs
locally from a checkout of this repository. The repository is public at
<https://github.com/0xyudz/raksa>.

| Resource | Where |
| --- | --- |
| Source repository | <https://github.com/0xyudz/raksa> |
| Reproduction guide (tracked files only) | [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) |
| Evidence record | [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md), [`evidence/`](evidence/) |
| Developer documentation | [`docs/README.md`](docs/README.md), in-app at `http://127.0.0.1:4173/#/docs` (15 articles) |
| Runnable offline examples | [`examples/basic-preflight/`](examples/basic-preflight/), [`examples/custom-policy/`](examples/custom-policy/) |

### Local demo (no wallet, no key)

> `npm ci` fetches the locked dependency tree from the npm registry. After that
> install, every command in this block runs offline — no wallet, key or chain
> connection is needed.

```bash
npm ci
npm run build
node examples/basic-preflight/index.mjs   # offline verify + fail-closed no-transport preflight
node examples/custom-policy/index.mjs     # two local REJECTED verdicts, zero chain reads
node dist/web/server.js                   # local console at http://127.0.0.1:4173
```

### Local demo (read-only against Pharos Atlantic)

```bash
# Re-verify the Challenge 02 receipt and its fee bearer (one receipt + two balance reads)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json
```

To exercise the browser console's live read-only path, start the server with
`RAKSA_LIVE_PREFLIGHT=1` (see [Quickstart](#8-quickstart)). All other console
pages work without network access.

### Console screenshots (local capture)

These are captures of the console running locally from this checkout at
`http://127.0.0.1:4173` on a loopback-only server, **not** a hosted deployment.
The wallet shown is a read-only browser-extension connection to a local account;
no signing, submission or broadcast is involved, and the console displays no key
material. Live verification is disabled in these captures (`RAKSA_LIVE_PREFLIGHT`
not set), which is the default posture.

**Dashboard — `#/dashboard`**

[![Dashboard: wallet read-only panel, signed-envelope workspace, system status and evidence overview](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png)

**Preflight Check — `#/preflight`**

[![Preflight Check: Simple Mode with connected read-only wallet, recipient and amount fields, and draft result area](docs/screenshots/preflight-check.png)](docs/screenshots/preflight-check.png)

**Transaction Studio — `#/studio`**

[![Transaction Studio: the two recorded test vectors, run(1) APPROVED and run(0) INCONCLUSIVE / GAS_UNVERIFIABLE](docs/screenshots/transaction-studio.png)](docs/screenshots/transaction-studio.png)

The screenshots are documentation aids only. They are not evidence of chain
state, not a sponsorship guarantee, and not a substitute for the tracked
evidence in [`evidence/`](evidence/) and [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

The connected wallet visible in the Dashboard and Preflight Check captures is a
single local capture of the read-only EIP-1193 surface. It is **not** a
verification of the A1–A10 wallet scenario matrix, which remains **NOT
VERIFIED**; no real-wallet PASS is claimed (see
[Limitations and non-goals](#12-limitations-and-non-goals)).

---

## 3. The problem

### A valid transaction is not automatically a sponsored transaction

A sender can sign a well-formed `0x53` envelope and still be declined by a
sponsor. Sponsorship depends on conditions that the sender's signature alone
cannot establish:

- the sponsor is not paused;
- the call targets the sponsor's allowed target and selector;
- the sender has a positive remaining quota budget;
- the upfront reservation (`gasLimit × maxFeePerGas`) fits within that budget;
- the transaction requests no value where the sponsor forbids it;
- the requested fee is within the sponsor vault's on-chain gas-price cap;
- the requested gas limit is within the sponsor's per-transaction ceiling;
- payer authorization is valid for the declared payer;
- the target call does not revert when simulated at the current state;
- the sponsor's own `checkPayment` preview approves the exact call.

A wallet or generic gas estimator cannot answer these questions. Sending the
transaction to find out can waste gas, consume a nonce, or revert.

### Node acceptance is not execution success

Wallet C's recorded transaction was included in a block and reverted
(`status 0x0`). The sender paid `28,612,000,000,000` wei. Inclusion proves the
node accepted the bytes; it does not prove the sponsor paid or the call
succeeded.

### Sponsor payment is not execution success

Challenge 02's recorded transaction (`run(0)`) was approved by the sponsor,
included in a block, and reverted on the target call (`status 0x0`). The sponsor
still paid `34,233,000,000,000` wei and the sender's balance did not change. A
successful sponsorship decision and a successful execution are separate facts.

### A receipt's `payer` field is not fee-attribution proof

All four recorded `0x53` receipts report the sponsor address in the receipt's
`payer` field — **including Wallet C's receipt, where the sender actually
paid**. The field echoes the declared payer. Proving who paid requires
recomputing the sender's balance delta across the receipt block and decoding
quota-reservation logs, not reading one field or a receipt status.

### "I cannot verify this" is not "no"

A preflight tool that guesses is worse than one that abstains. RAKSA therefore
has three outcomes — `APPROVED`, `REJECTED`, and `INCONCLUSIVE` — and refuses to
promote missing, unsupported, or unverifiable evidence into an approval, or to
turn it into a refusal. Developers get a machine-readable outcome, reason code,
and per-check diagnostics they can branch on.

---

## 4. How RAKSA works

### End-to-end workflow

The five artifacts below are distinct and are produced by different actors.
RAKSA itself produces only stage 3 (preflight decision) and stage 5 (read-only
receipt inspection). Stage 2 and stage 4 happen outside preflight via separate,
explicitly authorized tools.

```mermaid
flowchart TD
    subgraph DRAFT["1. Draft transaction - unsigned"]
        D1["Simple Mode input: sender, recipient, amount in PHRS"]
        D2["POST /api/preflight/draft"]
        D3["Draft assessment: DRAFT_READY_FOR_WALLET_FLOW / DRAFT_NOT_READY / DRAFT_UNVERIFIABLE - never APPROVED"]
        D1 --> D2 --> D3
    end

    subgraph SIGNED["2. Signed envelope - native type 0x53"]
        S1["Separate external signing or explicit CLI sign command"]
        S2["Signed 0x53 envelope hex: 14 RLP fields"]
        S1 --> S2
    end

    subgraph PREFLIGHT["3. Preflight decision - read-only"]
        P1["runUnifiedPreflight"]
        P2["12 ordered checks on verified bytes and one pinned block"]
        P3{"Outcome"}
        P4["APPROVED - ALL_CHECKS_PASSED"]
        P5["REJECTED - a mandatory condition verified to fail"]
        P6["INCONCLUSIVE - a mandatory condition unavailable or unverifiable"]
        P1 --> P2 --> P3
        P3 --> P4
        P3 --> P5
        P3 --> P6
    end

    subgraph EXECUTION["4. On-chain execution - outside preflight"]
        X1["Separate explicit CLI submit --broadcast"]
        X2["Node includes the 0x53 transaction in a block"]
        X3["Receipt status 0x1 success or 0x0 reverted"]
        X1 --> X2 --> X3
    end

    subgraph EVIDENCE["5. Sponsor payment evidence - read-only"]
        E1["CLI receipt / GET /api/receipt / Receipt Inspector"]
        E2["Recompute sender balance delta across receipt block and decode QuotaReserved logs"]
        E3["feeBearer: SPONSOR / SENDER / MIXED_OR_UNEXPLAINED / UNVERIFIED"]
        E4["sponsorPayment evidence classification"]
        E1 --> E2 --> E3
        E2 --> E4
    end

    D3 -. "preparation only; draft is not signed or approved" .-> S1
    S2 --> P1
    P4 -. "approval is not inclusion or submission" .-> X1
    X3 --> E1
```

### What each stage proves

| Stage | Artifact | Produced by | What it proves |
| --- | --- | --- | --- |
| 1. Draft | Unsigned native PHRS transfer intent | Simple Mode / `POST /api/preflight/draft` | Whether the draft passes local input checks and whatever live chain facts were actually fetched. It can never be `APPROVED`. |
| 2. Signed envelope | Canonical 14-field `0x53` signed transaction | External signer or the separate CLI `sign` command | The sender signed these exact bytes. Signing is never part of preflight. |
| 3. Preflight decision | `APPROVED` / `REJECTED` / `INCONCLUSIVE` plus checks and reason code | `runUnifiedPreflight` (SDK, CLI `preflight`, live API) | A read-only verdict about one pinned block snapshot. Never inclusion or live sponsor acceptance. |
| 4. On-chain execution | Block inclusion and receipt status | External submission or separate CLI `submit --broadcast` | The chain included the transaction and whether the call reverted. Inclusion alone does not prove who paid. |
| 5. Sponsor payment evidence | `feeBearer`, `sponsorPayment`, decoded quota logs, balance delta | CLI `receipt`, `GET /api/receipt`, Receipt Inspector | Who was actually debited, derived from balance changes, logs and budget state — not from `receipt.payer` alone. |

### The implemented preflight pipeline

`runUnifiedPreflight` in `src/application/preflight/unified.ts` is the **only**
producer of `APPROVED`. It executes a fixed sequence of 12 checks. Checks are
recorded in order and stop at the deciding check; an unreached check is absent,
never synthesized as "skipped".

| # | Check | Mandatory | What it establishes |
| --- | --- | --- | --- |
| 1 | `ENVELOPE_DECODE` | yes | Bounded RLP decode, exact 14-field structure, canonical re-encode and hash round-trip. |
| 2 | `SENDER_SIGNATURE` | yes | Sender signature recovers over the canonical sender digest; sender identity is derived, never caller-supplied. |
| 3 | `PAYER_AUTHORIZATION` | yes | EOA payer authorized these bound fields, or a contract payer check is delegated to the verified sponsor preview. |
| 4 | `POLICY` | yes | The verified transaction satisfies the supplied mandatory policy rules. |
| 5 | `CHAIN_IDENTITY` | yes | The envelope's own chain ID matches the requested chain. |
| 6 | `SPONSOR_ROLE` | yes | The requested role resolves to the canonical sponsor address; mismatch or substitution is rejected. |
| 7 | `SNAPSHOT` | yes | Exactly one block is pinned and reused for every chain read. |
| 8 | `SPONSOR_STATE` | yes | Sponsor pause flag, allowed target and selector, gas cap, sender budget, vault observation. |
| 9 | `SENDER_ACTIVATION` | no | Reported as typed `UNKNOWN` — no authoritative activation method exists in the pinned sources. |
| 10 | `GAS` | yes | Gas estimate plus safety margin (default 2,000 bps), checked against the sponsor's gas ceiling; oversized limits carry a `RAKSA_INTERNAL_POLICY` bloat warning. |
| 11 | `TARGET_SIMULATION` | yes | `eth_call` of the exact decoded call at the pinned block; reverts are decoded into a reason (`Error(string)`, `Panic(uint256)`, known custom-error selector, `NO_PAYLOAD`, or `UNRECOGNISED_CUSTOM_ERROR`). |
| 12 | `SPONSOR_PREVIEW` | yes | The sponsor's `checkPayment` view returns a recognised approval for these exact fields. `willPay` is never called. |

### Outcomes and guarantees

| Outcome | Meaning | CLI exit code |
| --- | --- | --- |
| `APPROVED` | Every mandatory check ran and passed against one consistent block. Reason code is always `ALL_CHECKS_PASSED`. | `0` |
| `REJECTED` | A mandatory condition was verified to fail for these exact bytes. Fix the input or abandon. | `1` |
| `INCONCLUSIVE` | A mandatory condition could not be evaluated (missing, unsupported, unavailable, unverifiable). Retry later, supply the missing capability, or stop. Never treated as a refusal and never promoted to approval. | `2` |

CLI exit codes also define `3` for usage/configuration errors and `4` for
submission refused or failed.

Every unified result carries explicit guarantees:

```ts
{
  senderSignatureVerified: true,
  evidenceBoundToTransaction: true,
  signed: false,
  broadcast: false,
  willPayInvoked: false,
  guaranteesInclusion: false,
  stateMayChangeAfterPreflight: true,
}
```

Rejection and inconclusive reason codes (for example `POLICY_REJECTED`,
`SPONSOR_DECLINED`, `SPONSOR_GAS_PRICE_CAP_EXCEEDED`, `GAS_INSUFFICIENT`,
`SIMULATION_REVERTED`, `SNAPSHOT_UNAVAILABLE`, `SPONSOR_PREVIEW_UNAVAILABLE`,
`GAS_UNVERIFIABLE`, `CONTRACT_CREATION_UNSUPPORTED`) are defined in
[`docs/PREFLIGHT_DECISIONS.md`](docs/PREFLIGHT_DECISIONS.md).

### Execution evidence and receipt attribution

Preflight never broadcasts. Recorded on-chain evidence comes from externally
executed transactions (and evidence captures) that are tracked under
[`evidence/`](evidence/). Receipt inspection is a separate read-only operation:

1. Fetch one receipt (`eth_getTransactionReceipt`).
2. Read sender balance at `blockNumber − 1` and `blockNumber` (`eth_getBalance`)
   and recompute the delta.
3. Decode `QuotaReserved(address indexed sender, uint64 indexed nonce, uint256
   reservedWei, uint256 remainingWei)` logs (`topic0`
   `0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599`).
4. Report `feeBearer` (`SPONSOR`, `SENDER`, `MIXED_OR_UNEXPLAINED`,
   `UNVERIFIED`) and `sponsorPayment` (for example `SPONSOR_QUOTA_RESERVED`,
   `SPONSOR_PAYER_REPORTED_UNCONFIRMED`, `SENDER_PAID_NO_SPONSOR_EVIDENCE`,
   `CONFLICTING_EVIDENCE`, `UNVERIFIED`) separately from `receipt.status`.

An empty quota-log list means quota consumption is **unknown**, not zero; a
vault balance change alone is not final proof; an unreadable balance is
`UNVERIFIED`, never assumed zero.

---

## 5. User workflow

RAKSA offers the same authoritative preflight engine through four surfaces:
CLI, SDK, local HTTP API, and local web console. The web console has seven
areas reachable by hash routing; none of them signs or sends transactions.

### Web console pages

| Page | Route | What it does |
| --- | --- | --- |
| Dashboard | `#/dashboard` | Shows process health, server configuration, network facts, historical evidence links; states clearly that live data is not observed while rendering. |
| Preflight Check | `#/preflight` | Default Simple Mode; Developer Mode at `#/preflight/developer`. Runs draft assessment or envelope preflight and displays outcome, reason codes, per-check diagnostics, and guarantees. |
| Transaction Studio | `#/studio` | Read-only reference page for the two recorded signed vectors generated from `evidence/step2`; copies an envelope into Preflight Check. It has no transaction builder, wallet, signer, simulator or broadcaster. |
| Analytics | `#/analytics` | Fixed recorded evidence tables (external broadcasts with explorer links, recorded preflight decisions) plus the Receipt Inspector. Usage counters and trends are shown as `Unavailable` because RAKSA stores nothing. |
| Deployments | `#/deployments` | Build facts reported by the running server, configured chain profile, and local integration guidance. No deployment action exists. |
| Settings | `#/settings` | Read-only reference of the server-owned configuration values; nothing is editable in the UI. |
| Documentation | `#/docs` | 15 built-in reference articles served from `public/docs-content.js`. |

### Simple Mode (default)

Simple Mode prepares an **unsigned native PHRS transfer draft**:

- The wallet connection is **read-only** EIP-1193. The console calls only
  `eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_getBalance` and
  `wallet_revokePermissions`. No signing, typed-data or send method exists in
  the browser code.
- The connected account only binds the draft sender; it never proves
  sponsorship readiness.
- The draft is posted to `POST /api/preflight/draft` as
  `{ from, to, amountPhars, chainId }` (closed member list; caller cannot supply
  a verdict, policy, envelope, sender proof or extra members).
- Local checks cover address validity, zero recipient, self-transfer,
  exact-decimal PHRS amount parsing, non-zero amount, Atlantic chain binding,
  value ceiling, and draft gas sizing.
- If the server has `RAKSA_LIVE_PREFLIGHT=1`, the server additionally performs
  read-only chain ID, sender balance, and `eth_estimateGas` reads; otherwise
  those checks report `UNAVAILABLE`.
- The result type cannot express approval: `approved` and
  `signedEnvelopeVerified` are always `false`. The classification is one of
  `DRAFT_READY_FOR_WALLET_FLOW`, `DRAFT_NOT_READY`, `DRAFT_UNVERIFIABLE`.
  "Ready for wallet flow" still means the signature and sponsor checks remain
  delegated.

No wallet extension is required for Developer Mode. Real-browser-extension
verification of the read-only wallet matrix (A1–A10) is **NOT VERIFIED** in this
repository; no real-wallet PASS is claimed.

### Developer Mode

Developer Mode evaluates an **already-signed `0x53` envelope**:

- Paste the signed envelope hex, choose a policy preset (`standard`,
  `transfer-gas`, `target-scoped`, `sender-scoped`) and a chain profile
  (`atlantic` default, or `local-test` for the published chain-1337 fixture).
- **Offline** (`POST /api/preflight`): verifies the envelope and evaluates the
  policy with **zero network I/O**. It reports a display state such as
  `POLICY_APPROVED`, `POLICY_DENIED`, `POLICY_INDETERMINATE`,
  `INVALID_TRANSACTION` or `INDETERMINATE`, and its SDK outcome is
  `SUBMISSION_DISABLED` — nothing was submitted.
- **Live** (`POST /api/preflight/live`, only when the server operator enabled
  `RAKSA_LIVE_PREFLIGHT=1`): runs the full 12-check authoritative pipeline with
  read-only chain reads pinned to one block and displays `APPROVED`, `REJECTED`
  or `INCONCLUSIVE`, per-check details, observations, gas analysis, simulation
  result, sponsor preview and guarantees.
- When live mode is disabled, `/api/preflight/live` and `/api/receipt` return
  the same 404 as an unknown path, and no transport is constructed.

### Diagnostics

Each result exposes machine-readable `outcome` (or display state), `reasonCode`,
ordered `checks` with status (`PASS`, `FAIL`, `UNAVAILABLE`, `DELEGATED`) and
never a free-text-only verdict. Target simulation reverts are decoded; gas
analysis reports estimate, required margin, and any bloat warning labelled
`RAKSA_INTERNAL_POLICY`. In the live console, exact decimal strings, block
number, block hash, and read observations are shown for the specific run; the
console never persists preflight history to disk or browser storage.

### Receipt inspection

The **Receipt Inspector** on the Analytics page (and CLI `receipt`, and
`GET /api/receipt?hash=0x…`) inspects an already-included transaction when live
mode is enabled. It requires a `0x` + 64-hex-character transaction hash and
returns the receipt summary: execution outcome, `feeBearer`, `sponsorPayment`,
decoded quota reservations, sender balance observation and raw transaction
type. A missing receipt reports that the transaction may be pending, dropped,
or never sent — not that it failed or was declined.

### CLI workflow

```bash
node dist/application/preflight/cli.js --help
node dist/application/preflight/cli.js --version

# Read-only preflight of a signed 0x53 envelope (needs RPC; live chain state)
node dist/application/preflight/cli.js preflight \
  --envelope <signed-0x53-hex> \
  --policy evidence/step2/policy-standard.json \
  --sponsor-role challenge --json

# Read-only receipt inspection of an already-included transaction (needs RPC)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json
```

`preflight` options include `--policy`, `--sponsor-role` (`challenge` default,
or `faucet` / `targeted` which have no implemented read path and therefore yield
`INCONCLUSIVE`), `--sponsor`, `--rpc-url` (defaults to the configured Atlantic
endpoint), `--safety-margin-bps` (default 2000), `--json`.

Two additional CLI commands exist strictly **outside** preflight:

- `sign` — signs a transaction with a challenge-wallet key from the process
  environment and prints canonical `0x53` bytes. Offline; never broadcasts. It
  is not reachable from any evaluation path.
- `submit` — broadcasts already-signed bytes. It requires the explicit
  `--broadcast` flag; without it nothing is sent. It cannot sign.

No command in this README was needed to broadcast anything for this
documentation. The repository does not include a broadcast workflow beyond the
CLI's explicit `submit` command.

---

## 6. Architecture

### High-level architecture

```mermaid
flowchart LR
    subgraph BROWSER["Browser - local operator"]
        UI["public/index.html + app.js + styles.css<br/>read-only EIP-1193 wallet<br/>no keys, no signing, no sending"]
    end

    subgraph WEB["src/web - local HTTP server, loopback only"]
        SRV["server.ts + routes.ts<br/>limits, rate limit, security headers"]
        VAL["validation.ts<br/>closed request shapes"]
        DISC["/api/health, /api/config, /api/evidence<br/>no network I/O"]
        OFF["POST /api/preflight<br/>offline evaluation"]
        LIVE["POST /api/preflight/live<br/>opt-in read-only"]
        DRAFT["POST /api/preflight/draft<br/>unsigned transfer draft"]
        REC["GET /api/receipt<br/>opt-in read-only"]
    end

    subgraph SDK["Published SDK surfaces - package exports"]
        ROOT["raksa"]
        PRE["raksa/preflight"]
        ADAPTER["raksa/pharos-0x53"]
        NATIVE["raksa/native-sponsored"]
        WALLETS["raksa/challenge-wallets"]
    end

    subgraph APP["src/application - authoritative logic"]
        UNI["preflight/unified.ts<br/>runUnifiedPreflight"]
        CAPS["preflight/capabilities/*<br/>gas, simulation, activation, sponsor-state"]
        DEC["pharos-0x53/*<br/>decode, canonical roundtrip, hash, recovery"]
        PROTO["native-sponsored-transaction/*<br/>protocol, RLP encoding, digests, signing"]
        RPC["read-only-rpc.ts<br/>READ_ONLY_METHODS allowlist"]
        SPONSOR["challenge-sponsor-reader/*<br/>checkPayment preview and sponsor views"]
        RECEIPT["receipt-parser.ts + receipt-summary.ts"]
        DRAFTM["native-transfer-draft.ts"]
    end

    subgraph EXTERNAL["External"]
        CHAIN["Pharos Atlantic RPC<br/>https://atlantic.dplabs-internal.com"]
        CLI["CLI - separate commands<br/>preflight / receipt read-only<br/>sign offline / submit --broadcast"]
        EVID["evidence/ and public/recorded-examples.js"]
    end

    UI --> WEB
    WEB --> VAL
    VAL --> OFF
    VAL --> LIVE
    VAL --> DRAFT
    VAL --> REC
    OFF --> ADAPTER
    LIVE --> UNI
    DRAFT --> DRAFTM
    REC --> RECEIPT
    ROOT --> PROTO
    PRE --> UNI
    ADAPTER --> DEC
    NATIVE --> PROTO
    UNI --> CAPS
    UNI --> DEC
    UNI --> SPONSOR
    CAPS --> RPC
    SPONSOR --> RPC
    RPC -. "read-only JSON-RPC, pinned block" .-> CHAIN
    CLI --> UNI
    CLI --> RECEIPT
    CLI -.-> RPC
    EVID --> UI
    EVID --> DISC
```

### Main modules and responsibilities

| Layer | Path | Responsibility |
| --- | --- | --- |
| Root SDK barrel | `src/index.ts`, `src/policy.ts`, `src/guard.ts`, `src/lens.ts`, `src/intelligence.ts`, `src/types.ts` | Public `raksa` exports: policy building/evaluation, guard helpers, receipt lens, sponsor intelligence, shared types. `src/transaction-builder.ts` is the deprecated, non-canonical Phase 2A codec kept only for import compatibility. |
| Network and policy constants | `src/network.ts`, `src/gas-policy.ts`, `src/chain-id.ts`, `src/version.ts` | Single sources for Atlantic chain facts, sponsor addresses and role table, gas figures with provenance labels, chain-id normalization, package name/version loaded fail-closed from `package.json`. |
| Authoritative preflight | `src/application/preflight/unified.ts`, `src/application/preflight/unified/*`, `src/application/preflight/capabilities/*` | The only `APPROVED` producer. Fixed 12-check pipeline, pinned snapshot, sponsor state, gas sizing, `eth_call` simulation, `checkPayment` preview, explicit guarantees. |
| Legacy readiness probe | `src/application/preflight/service.ts`, `src/application/preflight/service/*` | `runPreflight` operates on a caller-described request, never sees a signature and cannot approve; best outcome is `INCONCLUSIVE`. |
| Protocol adapter | `src/application/pharos-0x53/*` | Bounded RLP decoder, 14-field transaction decoder/encoder, canonical round-trip, transaction hash, sender recovery, policy adapter, secure submission boundary, and `transports/rpc-submission-transport.ts` (the only write-capable published module; never reachable from preflight, constructed by CLI only after `--broadcast`). |
| Protocol primitives | `src/application/native-sponsored-transaction/*` | `0x53` protocol types, static validation, envelope serialization, RLP primitives, sender/payer digests, recovery, local signing/assembly helpers. |
| Read-only transport | `src/application/read-only-rpc.ts` | Single `READ_ONLY_METHODS` allowlist (9 read methods), bounded retries/concurrency, pinned-block reads, no write method exists. |
| Sponsor integration | `src/application/challenge-sponsor-reader.ts`, `src/application/challenge-sponsor-reader/*` | Read-only `ChallengeSponsor` views: `paused`, `allowedTarget`, `allowedSelector`, `maxGasLimitPerTx`, `vaultStatus`, `granted`, `remainingBudgetWei`, `checkPayment`; snapshot and gas-cap handling. `willPay` is never called. |
| Receipt and draft analysis | `src/application/receipt-parser.ts`, `src/application/receipt-summary.ts`, `src/application/native-transfer-draft.ts`, `src/application/preflight/read-only-reads.ts` | Raw receipt parsing, fee-bearer and sponsor-payment attribution, Simple Mode draft assessment with exact bigint PHRS arithmetic, server draft chain reads. |
| Wallet tooling | `src/application/challenge-wallets/*` | Challenge-wallet environment inspection, key-free config validation, offline signer (`signer.ts`), readiness checks, wallet CLI. |
| CLI | `src/application/preflight/cli.ts`, `src/application/preflight/cli/*` | Thin argument parser and renderer around the shared engine: `preflight`, `sign`, `submit`, `receipt`; exit codes 0–4. |
| Web server | `src/web/server.ts`, `routes.ts`, `config.ts`, `validation.ts`, `http.ts`, `static-assets.ts`, `transport-ops.ts`, `live-context.ts` | Local loopback server, server-owned chain profiles/policy presets/limits, closed request validation, bounded body/concurrency/rate limits, security headers, static asset serving. |
| Web handlers | `src/web/discovery-endpoints.ts`, `preflight-endpoints.ts`, `receipt-endpoint.ts`, `sdk/offline.ts`, `sdk/live.ts`, `sdk/types.ts`, `evidence.ts` | HTTP endpoints delegated to SDK/pipeline; historical evidence responses explicitly labelled as historical and not live observations. |
| Browser UI | `public/index.html`, `public/app.js`, `public/styles.css`, `public/recorded-examples.js`, `public/docs-content.js`, `public/favicon.svg` | Static local console; hash routing; read-only wallet reads; calls the local API; no build step and no external origins. |
| Scripts and evidence | `scripts/*`, `evidence/final/`, `evidence/step2/`, `evidence/kit-v0.20.0/` | Recorded read-only captures and verification scripts; `scripts/build-recorded-examples.mjs --check` verifies the checked-in UI example asset matches evidence. |

`src/application/pharos-client.ts` (a write-capable RPC client containing
`eth_sendRawTransaction`) and `src/application/middleware.ts` (its only
production importer) are compiled from tracked source but excluded from the
published tarball by `package.json` `files` negations and unreachable from the
`exports` map.

### Data flow

1. **Request boundary:** `src/web/validation.ts` accepts only closed request
   shapes. Signed-envelope requests allow exactly `envelope`, `policyPresetId`,
   `chainProfileId` (and `sponsorRole` only on the live endpoint). Members such
   as `sender`, `verdict`, `approved`, `policy`, `chainId` or `transport` are
   refused by name. Presets, profiles and roles resolve from server-owned
   tables.
2. **Envelope evaluation:** the envelope is decoded and canonically re-hashed,
   sender identity is recovered from the signature, policy is evaluated before
   chain reads, and chain binding is checked from the decoded envelope.
3. **Optional live reads:** with live mode enabled, a single pinned block is
   obtained; the read-only transport performs allowlisted reads for sponsor
   state, gas estimate, simulation and `checkPayment` preview. Every read is
   tied to that snapshot.
4. **Decision:** `runUnifiedPreflight` returns one outcome, ordered checks,
   reason code, observations/evidence, and guarantees. UI display states are
   mapped from results; only the unified pipeline can produce `APPROVED`.
5. **Receipt inspection:** separate read-only path using one receipt read and
   two balance reads across the receipt block; attribution logic is in
   `receipt-summary.ts`.

### Surface boundaries

| Surface | Entry point | Write capability | Network behaviour |
| --- | --- | --- | --- |
| SDK | Package exports in `package.json`: `raksa`, `raksa/preflight`, `raksa/pharos-0x53`, `raksa/native-sponsored`, `raksa/challenge-wallets`, `raksa/package.json` | No preflight signing/broadcast. `submitVerifiedEnvelope` returns `SUBMISSION_DISABLED` unless a transport is injected by the caller. `native-sponsored` exposes local signing helpers for callers that explicitly opt in. | No transport is shipped. The caller supplies an `EthCallRpc` for live evaluation. |
| CLI | `node dist/application/preflight/cli.js <command>` | `sign` is offline and only prints signed bytes; `submit` is the only broadcast command and requires `--broadcast`; `preflight` and `receipt` are read-only. | `preflight` and `receipt` contact RPC; `sign` is offline; `submit` contacts RPC only with `--broadcast`. |
| Local HTTP API | `http://127.0.0.1:<port>/api/*` | No API endpoint signs, submits or broadcasts. Live endpoints exist only when enabled by the operator. | `/api/preflight` has no transport; `/api/preflight/live`, `/api/receipt` and live draft facts use the read-only transport; discovery endpoints perform no network I/O. |
| Web UI | `http://127.0.0.1:4173/` | No signing or sending; read-only EIP-1193 methods only. | Calls only the local API (same origin). No external origins are allowed by the CSP. |

### Pharos integration boundaries

- Chain facts and sponsor addresses come from `src/network.ts` and the canonical
  role table; RPC reads use `READ_ONLY_METHODS` and the `ChallengeSponsor` read
  selectors pinned in `src/application/sponsor-intelligence.ts`.
- The only live Pharos interaction during preflight is read-only JSON-RPC plus
  `eth_call` to the sponsor's `checkPayment` view. `willPay` is a state-changing
  call and is absent from the allowlist and code paths.
- `eth_getCode` distinguishes an EOA payer (65-byte `payerData` signature) from
  a contract payer (opaque `payerData`, delegated to sponsor preview). Contract
  creation (`to` empty) is refused as unsupported.
- Simulation uses `eth_call` only; `eth_simulateV1` and `debug_traceCall` are
  not used.

### Security-sensitive components

| Component | Location | Role |
| --- | --- | --- |
| RPC method allowlist | `READ_ONLY_METHODS` in `src/application/read-only-rpc.ts` | Single authoritative set of 9 read methods; write methods throw `FORBIDDEN_METHOD`. |
| Request validation | `src/web/validation.ts`, `src/web/config.ts` | Closed shapes, refused trust members, server-owned presets/profiles/roles, bounded body/envelope size. |
| Envelope verification | `src/application/pharos-0x53/rlp-decoder.ts`, `transaction-decoder.ts`, `transaction-encoder.ts`, `transaction-hash.ts`, `sender-recovery.ts` | Bounded decoding, structural validation, canonical round-trip, signature-derived identity. |
| Sponsor reads and preview | `src/application/challenge-sponsor-reader/*`, `src/application/sponsor-intelligence.ts` | Read-only views; unreadable cap/preview/budget becomes `INCONCLUSIVE`. |
| Receipt attribution | `src/application/receipt-parser.ts`, `src/application/receipt-summary.ts` | Recomputes balance delta; never trusts `receipt.payer` or `receipt.status` as fee proof. |
| Web server protections | `src/web/server.ts`, `src/web/http.ts`, `src/web/transport-ops.ts` | Loopback bind default, security headers/CSP, body cap, concurrency cap, rate limit, timeouts, generic error responses, no body logging, `no-store`. |
| Secrets boundary | `.gitignore`, `.env.example`, `src/application/challenge-wallets/*` | `.env` gitignored and never auto-loaded; error messages name variable names, not values; signer reads keys only from the process environment when `sign` is explicitly invoked. |

---

## 7. Features

Only features present in this revision are listed. Nothing below implies a test
suite was run.

| Feature | What it does | Implementation status | Main location |
| --- | --- | --- | --- |
| Unified preflight decision pipeline | 12 ordered checks produce exactly `APPROVED`, `REJECTED` or `INCONCLUSIVE` with machine-readable reason codes and guarantees. | Implemented | `src/application/preflight/unified.ts`, `docs/PREFLIGHT_DECISIONS.md` |
| Envelope inspection and sender recovery | Bounded RLP decode of the 14-field `0x53` envelope; static validation; canonical re-encode/re-hash; sender recovered from signature; legacy Phase 2A codec is deprecated and non-canonical. | Implemented | `src/application/pharos-0x53/*`, `src/application/native-sponsored-transaction/*` |
| Policy engine and presets | Declarative SDK policies plus four web presets: `standard` (100 PHRS value ceiling), `transfer-gas` (21,000 gas ceiling), `target-scoped` (reference app), `sender-scoped` (example sender allowlist). Policy is evaluated before chain reads. | Implemented | `src/policy.ts`, `src/web/config.ts`, `examples/custom-policy/` |
| Sponsorship readiness diagnostics | Reads sponsor pause flag, allowed target/selector, max gas limit, vault gas-price cap, sender grant/budget; reports typed `UNKNOWN` for sender activation; unreadable mandatory state is `INCONCLUSIVE`. | Implemented for `ChallengeSponsor` role; `faucet`/`targeted` read paths absent | `src/application/challenge-sponsor-reader/*` |
| Gas and fee analysis | Default 2,000 bps estimate safety margin (`ceil(estimate × 1.20)`); mandatory sufficiency check; gas-limit bloat warning above 2× sizing target labelled `RAKSA_INTERNAL_POLICY`; vault gas-price cap enforcement. | Implemented | `src/gas-policy.ts`, `src/application/preflight/capabilities/gas.ts` |
| Target simulation and revert decoding | `eth_call` simulation at the pinned block; decodes `Error(string)`, `Panic(uint256)`, known custom-error selectors (including `ZeroInput()` `0xaf458c07`), unknown selectors and empty payload. | Implemented (simulation is pre-send evidence, not a guarantee) | `src/application/preflight/capabilities/simulation.ts` |
| Read-only sponsor preview | `checkPayment` view call for the exact transaction at the pinned block; never calls `willPay`; used to resolve contract-payer delegation and final approval. | Implemented | `src/application/challenge-sponsor-reader/preview.ts` |
| Receipt inspection | Reads an already-included transaction's receipt and reports execution outcome, fee bearer, sponsor payment evidence, quota reservations and sender balance delta. | Implemented; CLI always available (read-only RPC), HTTP/UI only when `RAKSA_LIVE_PREFLIGHT=1` | `src/application/receipt-summary.ts`, `src/application/preflight/cli.ts`, `src/web/receipt-endpoint.ts` |
| Fee attribution and balance delta | Recomputes `eth_getBalance` at `blockNumber − 1` and `blockNumber`; separates `feeBearer` from `sponsorPayment`; treats `receipt.payer` as declared data, not proof; empty logs mean unknown quota consumption. | Implemented | `src/application/receipt-summary.ts` |
| Quota reservation decoding | Decodes `QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)` logs and reports the reservation fields. | Implemented | `src/application/receipt-summary.ts`, `src/application/receipt-parser.ts` |
| Simple Mode draft assessment | Unsigned native PHRS transfer assessment with exact bigint decimal parsing, local checks and optional read-only chain facts; classification excludes approval. | Implemented | `src/application/native-transfer-draft.ts`, `public/app.js` |
| Read-only wallet integration | Browser EIP-1193 reads limited to account, chain ID and balance; no signing or sending methods. | Implemented; real-extension scenario matrix A1–A10 **NOT VERIFIED** | `public/app.js` |
| CLI | `preflight`, `sign`, `submit`, `receipt`, `--version`, `--help`; text or `--json` output; exit codes 0–4. | Implemented | `src/application/preflight/cli.ts` |
| SDK | Five importable specifiers with frozen `exports` map; no shipped transport; `submitVerifiedEnvelope` disabled unless caller injects a transport. | Implemented | `package.json`, `src/index.ts`, `src/application/*` |
| Local HTTP API | `GET /api/health`, `/api/config`, `/api/evidence`; `POST /api/preflight`; opt-in `POST /api/preflight/live`, `POST /api/preflight/draft`; opt-in `GET /api/receipt`. | Implemented | `src/web/*` |
| Local web console | Dashboard, Preflight Check (Simple/Developer), Transaction Studio, Analytics with Receipt Inspector, Deployments, Settings, Documentation. | Implemented; local loopback only | `public/*`, `src/web/*` |
| Legacy readiness probe | `runPreflight` for caller-described unsigned requests; cannot approve; best outcome `INCONCLUSIVE` (`SPONSOR_READY_UNVERIFIED`). | Retained legacy/compatibility | `src/application/preflight/service.ts` |
| Recorded-examples integrity check | `node scripts/build-recorded-examples.mjs --check` confirms `public/recorded-examples.js` matches tracked evidence. | Implemented; run by CI | `scripts/build-recorded-examples.mjs` |
| Automated regression tests | Test suites and `npm test` script. | **Not present in this revision** (removed in R20.1) | — |

---

## 8. Quickstart

### Prerequisites

| Requirement | Value |
| --- | --- |
| Node.js | `>= 20.0.0` (`package.json` `engines.node`); `.nvmrc` pins `24` |
| npm | lockfile version 3; `packageManager` is `npm@11.16.0` |
| Wallet / private key / `.env` | **Not required** for offline evaluation, examples, or read-only CLI/API preflight and receipt checks |
| Network | Needed only for live read-only preflight, receipt inspection, and read-only verification scripts |
| OS | Windows, macOS or Linux (scripts use Node APIs; `npm run clean` is cross-platform) |

### Install, type-check and build

```bash
npm ci                 # exact locked dependency tree
npm run lint           # tsc --noEmit (type-check only)
npm run build          # tsc -> dist/
npm run dev            # tsc --watch (optional)
npm run clean          # removes dist/ only (scripts/clean.mjs)
```

There is **no `npm test` script** and no test suite in this revision. Type-check
and build verify compilation; they do not execute the pipeline end-to-end. The
offline examples and the recorded-examples check below exercise actual runtime
behaviour.

### Environment configuration

Copy [`.env.example`](.env.example) to `.env` only if you need its variables, and
never commit `.env`. RAKSA does **not** auto-load `.env`; pass variables through
the process environment (for example `node --env-file=.env <script>` when you
intend to load them). `.env` is gitignored.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `CHALLENGE_WALLET_A_PRIVATE_KEY`, `CHALLENGE_WALLET_B_PRIVATE_KEY`, `CHALLENGE_WALLET_C_PRIVATE_KEY` | CLI `sign` (and `application/challenge-wallets/cli.ts`) | 32-byte hex secp256k1 private key for explicit signing. Never needed by preflight and never printed. |
| `CHALLENGE_WALLET_A_ADDRESS`, `CHALLENGE_WALLET_B_ADDRESS`, `CHALLENGE_WALLET_C_ADDRESS` | Challenge-wallet config/readiness tooling | Optional public addresses for key-free read-only checks. |
| `PHAROS_RPC_URL` | `src/application/challenge-wallets/cli.ts` RPC adapter | Optional RPC override for that tool. The preflight/receipt CLI uses `--rpc-url` (defaults to the configured Atlantic endpoint). |
| `RAKSA_PORT` | `node dist/web/server.js` | Web server port (default `4173`). |
| `RAKSA_LIVE_PREFLIGHT=1` | Web server | Enables `POST /api/preflight/live`, draft chain reads, and the Receipt Inspector endpoints. Exact match `"1"`; off by default. |
| `RAKSA_ALLOW_REMOTE=1` | Web server | Explicit opt-in required before binding a non-loopback host. There is still no authentication; do not enable casually. |

### Run the offline checks and examples

```bash
node examples/basic-preflight/index.mjs
# Verifies the fixture envelope offline, then INCONCLUSIVE / SNAPSHOT_UNAVAILABLE
# because no chain transport is supplied. Fails if the pipeline ever approves.

node examples/custom-policy/index.mjs
# Two REJECTED / POLICY_REJECTED decisions with 0 chain reads.

node scripts/build-recorded-examples.mjs --check
# Verifies public/recorded-examples.js is up to date with tracked evidence.
```

### Run the local web console

```bash
npm run build
node dist/web/server.js
# Listening on http://127.0.0.1:4173
```

Default posture: loopback only, offline evaluation available, no live chain
transport constructed. To enable the read-only live endpoints:

```bash
# bash / macOS / Linux
RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js

# PowerShell
$env:RAKSA_LIVE_PREFLIGHT = '1'; node dist/web/server.js
```

`GET /api/health` reports local process liveness only
(`scope: "local-process-only"`, `networkObserved: false`) — never Pharos network
health. The server handles `SIGINT`/`SIGTERM` with a graceful shutdown window.

**Hosted deployment is not supported:** there is no authentication, tenant
isolation, or per-user RPC accounting. Do not expose the server to a network.

### Run the CLI

```bash
# Inspect CLI help / version (offline)
node dist/application/preflight/cli.js --help
node dist/application/preflight/cli.js --version

# Read-only preflight of a signed 0x53 envelope (needs RPC; live chain state)
node dist/application/preflight/cli.js preflight \
  --envelope <signed-0x53-envelope-hex> \
  --policy evidence/step2/policy-standard.json \
  --sponsor-role challenge --json

# Read-only receipt inspection (needs RPC)
node dist/application/preflight/cli.js receipt \
  --tx-hash 0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c --json

# Offline signing (explicit; constructs signed bytes only, never broadcasts)
# Requires CHALLENGE_WALLET_A_PRIVATE_KEY (or B/C) in the environment.
node dist/application/preflight/cli.js sign \
  --role A --to 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --gas-limit 150000 --max-fee-per-gas 10000000000 --nonce 0
```

The `submit` command is the only write path and requires an explicit
`--broadcast` flag plus already-signed bytes (`--payload <hex>` or
`--payload-file <path>`). It cannot sign. Do not broadcast unless you have
separately authorized it.

A recorded signed envelope suitable for the `preflight` command is the
`serialized` field of [`evidence/step2/run1-signed.json`](evidence/step2/run1-signed.json)
(never broadcast; hash `0x2147fd9e…`). The envelope in
[`evidence/step2/run0-signed.json`](evidence/step2/run0-signed.json) is the one
later broadcast as Challenge 02 (`0x7b30dce5…`).

### Run the local HTTP API

Start the server first. Endpoints:

| Method | Path | Availability | Request / notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Always | Process liveness only. |
| `GET` | `/api/config` | Always | Server-owned network facts, chain profiles, policy presets, limits; no live reads. |
| `GET` | `/api/evidence` | Always | Historical recorded observations only; explicitly not live. |
| `POST` | `/api/preflight` | Always | JSON `{ "envelope": "0x…", "chainProfileId": "atlantic", "policyPresetId": "standard" }`. Offline; zero network I/O. |
| `POST` | `/api/preflight/live` | Only with `RAKSA_LIVE_PREFLIGHT=1` | Same fields plus required `"sponsorRole": "challenge"` (or `faucet`/`targeted`). Read-only; one pinned block. |
| `POST` | `/api/preflight/draft` | Always | JSON `{ "from": "0x…", "to": "0x…", "amountPhars": "1.5", "chainId": "688689" }`. Chain reads only when live mode is enabled. |
| `GET` | `/api/receipt?hash=0x…` | Only with `RAKSA_LIVE_PREFLIGHT=1` | Read-only receipt + fee attribution. |

Example (placeholder envelope must be replaced with a real signed `0x53` hex
string; arbitrary text is not a valid envelope):

```bash
curl -s http://127.0.0.1:4173/api/health
curl -s http://127.0.0.1:4173/api/config
curl -s -X POST http://127.0.0.1:4173/api/preflight \
  -H 'content-type: application/json' \
  -d '{"envelope":"<signed-0x53-hex>","chainProfileId":"atlantic","policyPresetId":"standard"}'
curl -s 'http://127.0.0.1:4173/api/receipt?hash=0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c'
```

### What needs RPC and what does not

| Capability | Network needed? |
| --- | --- |
| SDK envelope verify/hash/sender recovery; policy evaluation | No |
| `examples/basic-preflight`, `examples/custom-policy`, recorded-examples check | No |
| `POST /api/preflight` (offline) | No — no transport exists |
| `POST /api/preflight/draft` local checks | No (chain facts report `UNAVAILABLE` without live mode) |
| CLI `sign`, SDK local signing/assembly | No |
| CLI `preflight`, `POST /api/preflight/live`, SDK `runUnifiedPreflight` with caller transport | Yes — reads RPC, read-only |
| CLI `receipt`, `GET /api/receipt`, dashboard Receipt Inspector | Yes — reads RPC, read-only, live opt-in for HTTP/UI |
| `POST /api/preflight/draft` live chain facts (chain ID, balance, estimate) | Yes — only with `RAKSA_LIVE_PREFLIGHT=1` |
| CLI `submit --broadcast` | Yes — **writes to the chain; outside preflight; do not run casually** |
| `scripts/step2-verify.mjs`, `scripts/step2-settlement.mjs` | Yes — read-only re-verification |

The public RPC endpoint can be intermittent; failed reads are reported as
`UNAVAILABLE` / `UNVERIFIED` / `INCONCLUSIVE`, never assumed to pass or assumed
zero.

---

## 9. Pharos Network Compatibility

### Source priority

When sources disagree or are silent, RAKSA uses this order:

1. Official Pharos documentation: <https://docs.pharos.xyz/>
2. Official Pharos repositories: <https://github.com/PharosNetwork>
3. Official challenge guide
4. Official starter kit
5. Explicitly adopted protocol specifications
6. Read-only network observations

The categories are kept separate: official protocol rules, sponsor-contract
constraints read live, and RAKSA internal policies are labelled differently in
code and evidence.

### Chain facts and classification

| Fact | Value in this build | Classification / source |
| --- | --- | --- |
| Network | Pharos Atlantic Testnet | Configured network fact (`src/network.ts`); observed chain ID `0xa8231` = `688689` in recorded evidence |
| Chain ID | `688689` | Same |
| Native gas token | `PHRS` | Configured network fact (`src/network.ts`, `GET /api/config`) |
| Sponsorship quota denomination | `PROS` | Distinct from the native gas token. Sponsor quota/vault/budget values in evidence and kit output are labelled PROS. Do not conflate PHRS and PROS. |
| Sponsored transaction type | `0x53` | Protocol implementation (`src/application/native-sponsored-transaction/protocol.ts`, `src/network.ts`); all four recorded receipts report type `0x53` |
| Configured RPC endpoint | `https://atlantic.dplabs-internal.com` | Configuration, not evidence. Contacted only by explicit live reads / CLI preflight/receipt / scripts. |
| Configured explorer | `https://atlantic.pharosscan.xyz` | Configuration; navigation aid only. |
| `0x53` envelope | Exactly 14 RLP fields, order: `chainId`, `nonce`, `maxPriorityFeePerGas`, `maxFeePerGas`, `gasLimit`, `to`, `value`, `data`, `accessList`, `payer`, `payerData`, `yParity`, `r`, `s` | RAKSA protocol implementation and adopted spec notes (`docs/PHAROS_ATLANTIC.md`) |
| Payer authorization scope | Payer digest binds only `chainId`, `sender`, `nonce`, `maxFeePerGas`, `maxPriorityFeePerGas`, `gasLimit` — not `to`, `value`, `data`, `accessList`, `payer`, or `payerData` | Adopted protocol detail; RAKSA does not treat it as broader authorization |
| `payerData` semantics | 65-byte EOA signature when payer has no code; opaque contract-defined bytes when payer has code | RAKSA protocol implementation (`contract-payer.ts`, `field5-semantics.ts`) |
| Exact fee check | Sender delta `0` ⇒ sponsor; delta exactly `−(gasUsed × effectiveGasPrice)` ⇒ sender; other ⇒ `MIXED_OR_UNEXPLAINED`; unreadable ⇒ `UNVERIFIED` | RAKSA attribution rule (`receipt-summary.ts`) |
| Native-transfer intrinsic gas | `21,000` gas | Official gas model alignment (EVM table); used by `gas-policy.ts` and the `transfer-gas` preset |
| Default estimate safety margin | `2,000` bps = `ceil(estimate × 1.20)` | Documented sizing rule from official Pharos Gas Model example and official starter kit; used as default in `gas-policy.ts` |

### Sponsor roles and sponsor-specific constraints

Sponsor addresses are configured from the canonical role table and role
selection is explicit; using a wrong role or attempting address substitution is
rejected or inconclusive, never guessed.

| Role | Address | Read path in this build |
| --- | --- | --- |
| `faucet` | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` | No implemented read path → `INCONCLUSIVE` (`SPONSOR_ROLE_UNSUPPORTED` when requested) |
| `challenge` | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` | Implemented read-only `ChallengeSponsor` views + `checkPayment` preview |
| `targeted` | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` | No implemented read path → `INCONCLUSIVE` |

`ChallengeSponsor` sponsor-specific constraints (read live at the pinned block,
not universal protocol constants):

- allowed target: ReferenceApp `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`;
- allowed selector: `0xa444f5e9` (`run(uint256)`);
- `paused` state;
- `maxGasLimitPerTx` (recorded as `300000` in `evidence/kit-v0.20.0/preflight.json`);
- `vaultStatus`: locked balance, max gas price (recorded cap `20000000000` wei =
  20 gwei in kit evidence), pending exit; the vault gas-price cap is enforced as
  a mandatory rejection condition;
- per-sender `granted(address)` and `remainingBudgetWei(address)`;
- `checkPayment(...)` view preview: the authoritative per-call answer RAKSA
  consults. `willPay(...)` reserves quota on-chain and is **never called** by
  RAKSA.

Sponsor registry handles recorded in configuration/docs: proxy
`0x6971878d08a820dcd2ac83a879752788ade4f6c5`, implementation
`0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a`.

### What official documentation does not define

RAKSA does not invent protocol facts. Where the pinned official sources do not
define a behavior, this document uses the exact classification **NOT SPECIFIED
BY OFFICIAL PHAROS DOCUMENTATION**:

| Question | RAKSA behavior |
| --- | --- |
| Maximum per-transaction gas limit | **NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION.** The sponsor contract's own `maxGasLimitPerTx` is read live and enforced as a sponsor-specific constraint. The gas-limit bloat warning above 2× the sizing target is labelled `RAKSA_INTERNAL_POLICY` and never changes the gas verdict. |
| Sender activation criterion / read method | **NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION** in the pinned sources. RAKSA reports a non-blocking `UNKNOWN` observation for `SENDER_ACTIVATION`; it does not claim `ACTIVE` or `INACTIVE`. |
| Vault watermark threshold | **NOT SPECIFIED BY OFFICIAL PHAROS DOCUMENTATION** in the pinned sources. RAKSA reports the observed locked balance and typed `UNKNOWN` for the watermark; it applies no invented threshold. |

### Scope limits and Pacific Mainnet

- **Only Pharos Atlantic Testnet (chain ID `688689`) is supported.** The
  `local-test` chain profile (chain ID `1337`) exists only to evaluate the
  published specification fixture; any result under it is explicitly labelled
  not evidence of Atlantic eligibility. This is a binding list, not multi-chain
  support.
- **Pacific Mainnet is not supported or verified in this revision.** Do not
  transfer Atlantic chain IDs, addresses, gas assumptions, sponsor behavior or
  protocol assumptions to Pacific Mainnet without fresh official verification
  and live testing.
- Contract creation (`to` empty) is refused as `CONTRACT_CREATION_UNSUPPORTED`
  (`INCONCLUSIVE`), because there is no callee to estimate or simulate against.
- Simulation uses `eth_call` only.

---

## 10. Evidence and verification

All evidence below is tracked in this repository. Values are copied from the
linked files; nothing in this section is inferred from an explorer page or a
preflight approval.

### On-chain evidence (Pharos Atlantic, chain `688689`, type `0x53`)

Source: [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json),
[`evidence/step2/challenge02-receipt.json`](evidence/step2/challenge02-receipt.json),
[`evidence/final/challenge02-budget-at-stated-blocks.json`](evidence/final/challenge02-budget-at-stated-blocks.json),
[`evidence/final/challenge01-budget-at-stated-blocks.json`](evidence/final/challenge01-budget-at-stated-blocks.json).

| Scenario | Evidence Type | Observed Result | What It Proves |
| --- | --- | --- | --- |
| Wallet A — sponsored `run(1)` (funded role) | On-chain receipt at block `34,421,069`; tx `0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d` | `status 0x1`, type `0x53`; sender `0xee860b6c3bc592459f3566dfbcc376cc057330bc`; `gasUsed 34266`; fee `34,266,000,000,000` wei; sender delta `0`; 1 `QuotaReserved` log; receipt `payer` = sponsor | Sponsor paid and execution succeeded; sender paid nothing. Supporting evidence, not a boundary. |
| Wallet B — clean control `run(1)` | On-chain receipt at block `34,421,113`; tx `0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d` | `status 0x1`, type `0x53`; sender `0x1ecf2e86407315b01d9f6fe78376852b9d8df5b4`; `gasUsed 34266`; fee `34,266,000,000,000` wei; sender delta `0`; 1 `QuotaReserved` log | Successful control transaction; **not** one of the boundaries. |
| Wallet C — declined, sender paid | On-chain receipt at block `34,421,140`; tx `0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35` | `status 0x0`, type `0x53`; `gasUsed 28612`; fee `28,612,000,000,000` wei; sender delta `−28,612,000,000,000` wei; logs `0`; receipt `payer` still reports the sponsor address; C remaining budget `0` at block `34,421,140` | Sponsor did not pay; the sender paid despite `receipt.payer` naming the sponsor. Inclusion is not success; `receipt.payer` is not payment proof. Empty quota logs alone mean quota consumption is unknown, not proven zero. A and B budgets were unchanged across C's block (`18,500,000,000,000,000` and `8,500,000,000,000,000`). |
| Challenge 02 `run(0)` — **Boundary 1** | On-chain receipt at block `34,436,810`; tx `0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c` | `status 0x0`, type `0x53`; `gasUsed 34233`; fee `34,233,000,000,000` wei; sender delta `0`; 1 `QuotaReserved` log (`reserve 1,500,000,000,000,000` wei, `remaining 17,000,000,000,000,000` wei); A budget `18,500,000,000,000,000` at block `34,436,792` → `17,000,000,000,000,000` at block `34,436,810`; still `17,000,000,000,000,000` at block `34,436,947`; B budget unchanged `8,500,000,000,000,000` | Sponsor approved and paid/reserved quota while the target call reverted. Execution success and sponsor payment are separate; sponsor payment is proven by sender delta `0` plus decoded reservation log plus budget change, not by receipt status or `payer` alone. No refund was observed through block `34,436,947` (scope of that measurement). |

Notes:

- Receipt `payer` for all four receipts is the sponsor address
  `0xfa219F1493D5ee63CbC266327E40F0A299D431B` (lowercase in receipts:
  `0xfa219f1493d5ee63cebc266327e40f0a299d431b`). For Wallet C that field did not
  reflect who actually paid.
- Challenge 02's exact signed envelope is tracked in
  [`evidence/step2/run0-signed.json`](evidence/step2/run0-signed.json). RAKSA's
  own preflight of those bytes returned `INCONCLUSIVE` / `GAS_UNVERIFIABLE`
  because the gas estimate reverted — it did **not** approve the transaction. The
  transaction was broadcast deliberately as a probe on explicit authorization;
  the preflight verdict was correct about the reverting call.
- The PharosScan URLs (`https://atlantic.pharosscan.xyz/tx/<hash>`) return HTTP
  200 for all four hashes, but PharosScan is a client-rendered SPA with no public
  API. Explorer links are navigation aids; the chain facts above come from RPC
  reads recorded in the evidence files.

### Read-only preview, preflight and kit evidence

| Scenario | Evidence Type | Observed Result | What It Proves |
| --- | --- | --- | --- |
| Challenge 01 vector 1 — C `payerData` spoof (Boundary 2) | Read-only `ChallengeSponsor.checkPayment` preview at block `34,857,364`, **not broadcast** ([`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json)) | `SPONSOR_DECLINED`, decision index `9`, `InsufficientBudget`; reserve `1,500,000,000,000,000` wei; available `0`; remaining after reserve `0`; `signed: false`, `broadcast: false`, `willPayInvoked: false` | The sponsor's own view rejects the spoofed payer identity for sender C. This is a reproducible preflight preview with **no transaction hash and no receipt**. |
| Challenge 01 vector 2 — A `value = 1` (Boundary 2) | Read-only `checkPayment` preview at block `34,857,374`, **not broadcast** (same file) | `SPONSOR_DECLINED`, decision index `6`, `NonZeroValue`; available `17,000,000,000,000,000` wei | The sponsor rejects a non-zero value even with sufficient budget. Read-only preview; no receipt. |
| Challenge 01 clean control preview | Read-only `checkPayment` preview at block `34,857,375`, **not broadcast** (same file) | B sender `0x1ECF2e86407315b01D9F6FE78376852b9D8dF5b4`: `APPROVED`, index `0`; reserve `1,500,000,000,000,000`; available `8,500,000,000,000,000`; remaining after reserve `7,000,000,000,000,000` | The preview can approve at a pinned block; this is still not inclusion and was not broadcast. |
| Recorded envelope `run(1)` (never broadcast) — CLI live preflight | Read-only live CLI run ([`evidence/final/cli-preflight-run1.json`](evidence/final/cli-preflight-run1.json); API run in [`evidence/final/api-live-preflight-run1.json`](evidence/final/api-live-preflight-run1.json)) | Exit `0`; `APPROVED` / `ALL_CHECKS_PASSED`; 12 checks; guarantees `signed/broadcast/willPayInvoked/guaranteesInclusion: false`; API live run reports block `34,857,657`; envelope hash `0x2147fd9e…` is distinct from on-chain tx A `0x43109054…` | The authoritative pipeline can reach `APPROVED` for one pinned block using read-only reads plus `checkPayment`; approval is not submission or inclusion. |
| Recorded envelope `run(0)` — CLI live preflight | [`evidence/final/cli-preflight-run0.json`](evidence/final/cli-preflight-run0.json), [`evidence/step2/run0-preflight.json`](evidence/step2/run0-preflight.json) | Exit `2`; `INCONCLUSIVE` / `GAS_UNVERIFIABLE`; `PAYER_AUTHORIZATION` `DELEGATED` to `SPONSOR_PREVIEW`; gas estimate reverted | The pipeline fails closed on a call that reverts; it did not approve the bytes later broadcast as Challenge 02. |
| Offline API preflight | [`evidence/final/api-offline-preflight-run1.json`](evidence/final/api-offline-preflight-run1.json) | `displayState: POLICY_APPROVED`, `sdkOutcome: SUBMISSION_DISABLED`; no transport injected | The offline path verifies bytes and policy with zero network I/O and cannot submit. |
| Health/discovery endpoints | [`evidence/final/api-health.json`](evidence/final/api-health.json), [`evidence/final/api-config.json`](evidence/final/api-config.json), [`evidence/final/api-evidence.json`](evidence/final/api-evidence.json) | Health: `scope: local-process-only`, `networkObserved: false`; evidence payload: `state: NOT_OBSERVED_BY_THIS_BUILD`, `liveChecksPerformedByThisBuild: 0` | Discovery endpoints report server configuration and labelled historical observations only; they do not present historical reads as live network status. |
| Official starter kit v0.20.0 | [`evidence/kit-v0.20.0/preflight.json`](evidence/kit-v0.20.0/preflight.json), [`kit-inspect-existing-receipts.json`](evidence/kit-v0.20.0/kit-inspect-existing-receipts.json), [`reconciliation-with-existing-evidence.json`](evidence/kit-v0.20.0/reconciliation-with-existing-evidence.json), [`challenge01-dryrun.json`](evidence/kit-v0.20.0/challenge01-dryrun.json), [`challenge02-dryrun.json`](evidence/kit-v0.20.0/challenge02-dryrun.json) | Kit tag `v0.20.0` commit `9e5d8d65ab04525ca082cc3f1d99bc3fba689e9d`; kit preflight `ATLANTIC_PREFLIGHT_OK` at block `34,870,326`; kit `inspect` accepts B and Challenge 02 receipts and labels the log `CHALLENGE_QUOTA_RESERVED`; dry-runs are preview-only | External kit compatibility with RAKSA-read receipts. Two kit invariants (`directChargedToSender`, `directBudgetUntouched`) remain **NOT VERIFIED**; kit `allPassed` is not claimed. |
| Missing-evidence and wallet-safety gate | [`evidence/kit-v0.20.0/missing-evidence-and-costs.json`](evidence/kit-v0.20.0/missing-evidence-and-costs.json) | `walletSafety.status: UNRESOLVED`; `broadcast: false`; `keysPrintedOrCopied: false`; `kitEnvFileCreated: false`; records A/B/C public addresses and preconditions only | No broadcast was performed for the missing evidence items; signing/broadcast remains gated on organizer confirmation about previously exposed challenge keys. |

### Distinctions that must be preserved

- **On-chain evidence vs read-only preview:** Wallet A/B/C and Challenge 02
  have receipts; Challenge 01 vectors are `checkPayment` previews only, not
  broadcast, with no hash or receipt.
- **Preflight decision vs execution receipt:** `APPROVED` is a local verdict
  about one block snapshot; a receipt is chain evidence of inclusion and
  execution status. Neither substitutes for the other.
- **Reported payer vs verified fee bearer:** the `payer` field on all four
  receipts is the sponsor, including Wallet C where the sender paid.
  Attribution is recomputed from balance deltas, decoded logs, and budget
  changes.
- **Empty quota logs vs zero quota consumption:** no `QuotaReserved` log means
  quota consumption is unknown from logs alone, not proven zero.
- **Sponsor payment vs execution success:** Challenge 02 was a sponsored
  payment on a reverted execution (`status 0x0`, sender delta `0`, budget
  decreased); Wallet C was a reverted execution with no sponsor payment (sender
  paid).
- **Withdrawn claim:** the earlier 1,678-test count is withdrawn; this revision
  has no test suite and no test results to cite.

---

## 11. Security model

RAKSA's security posture is documented in [`SECURITY.md`](SECURITY.md). This
section summarizes the enforced boundaries and the non-guarantees.

### Enforced boundaries

| Area | Enforcement in this repository |
| --- | --- |
| Trusted vs untrusted input | Signed envelope bytes, RPC responses and caller HTTP input are untrusted. Envelopes undergo bounded RLP decoding, exact 14-field validation, canonical re-encode/re-hash and signature recovery before any field is trusted. |
| Identity | Sender identity is recovered from the signature over the canonical sender digest. No API accepts `sender`, `verifiedSender`, `hash`, `verdict`, `approved`, `policy` or similar trust assertions; those members are refused by name at the HTTP boundary. |
| Read-only RPC | `READ_ONLY_METHODS` in `src/application/read-only-rpc.ts` is the single allowlist: `eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`, `eth_getCode`, `eth_call`, `eth_getTransactionCount`, `eth_getBalance`, `eth_estimateGas`, `eth_getTransactionReceipt`. Other methods throw `FORBIDDEN_METHOD`. No write method exists in the allowlist. |
| No `willPay` | The state-changing, quota-reserving `willPay` call is not implemented in any preflight path and is never called. Only the read-only `checkPayment` view is used. |
| No signing or broadcast during preflight | `runUnifiedPreflight` returns `signed: false`, `broadcast: false`, `willPayInvoked: false`, `guaranteesInclusion: false`. Contract-payer authorization is delegated to the sponsor preview and cannot approve unless that check runs and passes. |
| Browser key safety | The browser holds no private keys. The EIP-1193 wallet surface is read-only and limited to `eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_getBalance` and `wallet_revokePermissions`. No signing, typed-data or send method is called. |
| Signing/broadcast separation | Signing and broadcasting are separate, explicitly invoked CLI commands outside preflight. `sign` never broadcasts; `submit` never signs and refuses to send without `--broadcast`. The SDK's `submitVerifiedEnvelope` returns `SUBMISSION_DISABLED` unless a transport is injected by the caller; no transport is shipped. |
| Distribution boundary | `dist/application/pharos-client.*` (contains `eth_sendRawTransaction`) and `dist/application/middleware.*` are excluded from the npm tarball and unreachable from the `exports` map. The only write-capable published module is `RpcSubmissionTransport`, which no preflight/read-only entry point reaches. |
| Fail closed | A missing, unsupported, unreadable or unverifiable mandatory condition produces `INCONCLUSIVE`. Eleven passing checks never offset one unavailable mandatory check. No partial approval exists. |
| Web server posture | Binds `127.0.0.1` by default; non-loopback bind is refused unless `RAKSA_ALLOW_REMOTE=1` is set (and there is still no authentication). Request bodies are capped at 2 MiB; concurrency is capped at 64 in-flight requests; rate limiting is 600 requests per 60 s per client; request timeouts are bounded. Security headers include `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a restrictive CSP allowing no external origins, and `Cache-Control: no-store`. Access logging records method, path, status, duration and client only — never envelope bytes. Unexpected errors return a generic `INTERNAL_ERROR` with no stack trace or envelope content. |
| Live endpoints are opt-in | `POST /api/preflight/live` and `GET /api/receipt` exist only when the operator sets `RAKSA_LIVE_PREFLIGHT=1` (or `livePreflight: true` when embedding). When disabled they return the same 404 as an unknown route and construct no transport. The offline `POST /api/preflight` path has no transport at all and performs zero network I/O. |
| Secrets | `.env` is gitignored and never committed; `.env.example` contains placeholder names only. RAKSA does not auto-load `.env` and error messages name environment variables, never values. Preflight never needs a key. Examples use public, test-only fixtures that control no value. |
| Immutability | Verified results and evidence objects are deeply sealed at runtime; caller input is detached rather than frozen in place. |

### Explicit non-guarantees

- A preflight `APPROVED` is **not** a sponsorship guarantee, **not** live
  sponsor acceptance, **not** inclusion, and **not** proof of fee payment. State
  can change after preflight (`stateMayChangeAfterPreflight: true`).
- No live/real-browser wallet extension scenario (A1–A10) has been verified;
  no real-wallet PASS is claimed.
- No independent security audit has been performed. Live read-only validation
  and recorded receipts are not a security audit. Production readiness is not
  claimed.
- This revision has no automated test suite; the type-check and build do not
  execute the pipeline. See [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) for the
  commands reviewers can actually run.
- Hosting this server on a network moves it outside its stated threat model.
  There is no authentication, tenant isolation, or per-user RPC accounting.
- The RPC endpoint is an external dependency and the public endpoint can be
  intermittent. RAKSA treats its responses as untrusted input and fails closed
  on errors, but cannot control its availability or correctness.

### Reporting

Report security issues privately to the project owner through the owner's
established channel; do not open a public issue and do not include keys, seeds
or credentials. See [`SECURITY.md`](SECURITY.md).

---

## 12. Limitations and non-goals

### Supported and unsupported transaction scope

- **Only Pharos Atlantic Testnet chain ID `688689` is supported.** The
  `local-test` profile (chain ID `1337`) exists solely to exercise the
  specification fixture and is not Atlantic eligibility evidence. There is no
  multi-chain support. Pacific Mainnet is not verified or supported.
- **Only native type `0x53` sponsored transactions are verified.** Other
  transaction types are refused or reported indeterminate; the legacy Phase 2A
  codec (`src/transaction-builder.ts` and related root exports) is deprecated
  and does not implement the canonical `0x53` envelope.
- **Contract creation is unsupported** (`to` empty): refused as
  `CONTRACT_CREATION_UNSUPPORTED` / `INCONCLUSIVE`, because there is no callee to
  estimate or simulate.
- **Sponsor read paths:** only the `challenge` (`ChallengeSponsor`) role has an
  implemented read path. `faucet` and `targeted` roles have no implemented read
  path and yield `INCONCLUSIVE`.
- **Simulation is `eth_call` only** at a pinned block. It cannot prove future
  execution or inclusion; `eth_simulateV1` and `debug_traceCall` are not used.

### Undetermined or unverified behaviors

- **Sender activation** and **vault watermark** are reported as typed `UNKNOWN`
  observations; no authoritative definition exists in the pinned sources (see
  section 9).
- **Challenge 01 has no on-chain receipts.** Both official vectors were
  declined in read-only `checkPayment` previews and were not broadcast. No
  transaction hash or explorer link exists for them. Boundary 2 is a
  reproducible read-only preflight decision, not on-chain evidence.
- **Challenge 02 kit invariants are NOT VERIFIED.** The official kit's
  `directChargedToSender` and `directBudgetUntouched` checks require a direct
  self-paid `0x02` `willPay` transaction that was never executed; the kit's
  `allPassed` is not claimed. See
  [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Kit invariants".
- **No quota refund was observed through block `34,436,947`.** That is the scope
  of the measurement; no claim is made about later blocks or protocol rules.
- **Wallet broadcast gate:** previously exposed challenge keys remain under an
  unresolved wallet-safety decision; no further broadcast was performed for
  missing evidence. See
  [`evidence/kit-v0.20.0/missing-evidence-and-costs.json`](evidence/kit-v0.20.0/missing-evidence-and-costs.json).
- **Explorer pages are not machine-verifiable:** PharosScan is a client-rendered
  SPA with no public API. HTTP 200 on `/tx/<hash>` proves route reachability, not
  rendered contents; chain facts are verified via RPC evidence.
- **Real-wallet A1–A10 scenarios are NOT VERIFIED** against a real browser
  extension; the connected read-only wallet surface is implemented, but no
  real-wallet PASS is claimed.

### Operational and product non-goals

- **No hosted deployment, authentication, multi-tenancy, or per-user RPC
  accounting.** RAKSA is a single-operator local tool bound to loopback by
  default. Hosted multi-user service is deferred, not implemented, not claimed.
- **No package publication.** The package is not published to npm; use from the
  repository or a locally packed tarball. `REVIEWER_GUIDE.md` is not included in
  the npm tarball because `package.json` `files` names specific root documents.
- **No dashboard persistence.** Preflight history is session-only; nothing is
  written to disk or browser storage. Usage counters, approval rates and trends
  are shown as `Unavailable` rather than invented.
- **No in-app transaction builder or wallet signer.** Transaction Studio is a
  read-only reference page. Simple Mode prepares an unsigned draft that can
  never be `APPROVED`; Developer Mode accepts only an already-signed envelope.
- **No arbitrary contract interactions verified.** The only verified call
  example is `run(uint256)` (`0xa444f5e9`) on the ReferenceApp
  `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`; no DEX, token, pool or other
  contract templates are offered.
- **No automated test suite in this revision.** The 56 test files and `npm test`
  script were intentionally removed in R20.1 by owner decision. Type-check,
  build, examples, recorded-examples integrity check and packaging checks are not
  a substitute for tests.
- **No open-source license.** `UNLICENSED`; no rights granted; no production
  readiness or security audit claim.

---

## 13. Hackathon track mapping

Target: **Pharos Developer Challenge — Track 2: Preflight Guard / Monitor (SDK
or CLI)**. Status reflects what is implemented and evidenced in this revision;
incomplete or unverified items are marked as such.

| Track Expectation | RAKSA Implementation | Evidence | Status |
| --- | --- | --- | --- |
| Preflight decision before submission | `runUnifiedPreflight` 12-check pipeline returning `APPROVED` / `REJECTED` / `INCONCLUSIVE` with machine-readable reason codes and CLI exit codes | [`docs/PREFLIGHT_DECISIONS.md`](docs/PREFLIGHT_DECISIONS.md), [`evidence/final/cli-preflight-run1.json`](evidence/final/cli-preflight-run1.json), [`evidence/final/cli-preflight-run0.json`](evidence/final/cli-preflight-run0.json) | Implemented |
| Verify the actual signed transaction bytes | Bounded RLP decode, exact 14-field `0x53` structure, canonical re-encode/re-hash, signature-derived sender identity | `src/application/pharos-0x53/*`, `src/application/native-sponsored-transaction/*`, [`docs/PHAROS_ATLANTIC.md`](docs/PHAROS_ATLANTIC.md) | Implemented |
| Sponsorship readiness diagnostics | Read-only `ChallengeSponsor` state, vault gas-price cap, sender budget/grant, gas estimate and margin, target simulation with decoded reverts, `checkPayment` preview | `src/application/challenge-sponsor-reader/*`, `src/application/preflight/capabilities/*`, [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Implemented for `challenge` role; `faucet`/`targeted` read paths absent (`INCONCLUSIVE`) |
| Policy enforcement | Declarative policy engine with mandatory/advisory rules; web presets `standard`, `transfer-gas`, `target-scoped`, `sender-scoped`; policy evaluated before chain reads; policy rejection is local | [`examples/custom-policy/`](examples/custom-policy/), `src/policy.ts`, `src/web/config.ts` | Implemented |
| Understandable rejection reasons and diagnostics | Stable reason codes, ordered per-check status/detail, decoded revert reasons, gas bloat warning labelled `RAKSA_INTERNAL_POLICY`, explicit guarantees object | [`docs/PREFLIGHT_DECISIONS.md`](docs/PREFLIGHT_DECISIONS.md), `src/application/preflight/unified/*` | Implemented |
| Read-only safety / no accidental broadcast | 9-method `READ_ONLY_METHODS` allowlist, offline default with zero network I/O, opt-in live mode, `willPay` never called, read-only wallet methods, `sign`/`submit` separate CLI commands with `--broadcast` gate | `src/application/read-only-rpc.ts`, `src/web/server.ts`, [`SECURITY.md`](SECURITY.md) | Implemented and structurally enforced |
| CLI and/or SDK delivery | Five package export specifiers; CLI `preflight`, `receipt`, `sign`, `submit` with JSON output and exit codes 0–4 | [`package.json`](package.json), [`docs/SDK_USAGE.md`](docs/SDK_USAGE.md), [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) | Implemented |
| API and local UI | Local HTTP API (`/api/health`, `/api/config`, `/api/evidence`, `/api/preflight`, opt-in `/api/preflight/live`, `/api/draft`, `/api/receipt`) and local web console (Simple Mode, Developer Mode, Transaction Studio, Analytics, Receipt Inspector, Documentation) | `src/web/*`, `public/*`, [`evidence/final/api-*.json`](evidence/final/) | Implemented; local loopback only, no hosted deployment |
| Receipt inspection and fee attribution | Separate execution outcome, `feeBearer`, `sponsorPayment`, decoded `QuotaReserved` logs, recomputed sender balance delta | `src/application/receipt-summary.ts`, [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) §4, [`evidence/final/onchain-transactions-verification.json`](evidence/final/onchain-transactions-verification.json) | Implemented |
| Reproducible evidence on Pharos Atlantic | Four recorded on-chain `0x53` transactions (A, B control, C, Challenge 02), historical budget reads, read-only Challenge 01 previews, CLI/API captures, official kit v0.20.0 verification | [`evidence/`](evidence/), [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) | Implemented and recorded |
| Boundary 1 — on-chain failure boundary | Challenge 02: sponsor approved, target call reverted, sponsor still paid, sender delta `0`, quota reserved, no refund observed through block `34,436,947` | [`evidence/step2/challenge02-receipt.json`](evidence/step2/challenge02-receipt.json), [`evidence/final/challenge02-budget-at-stated-blocks.json`](evidence/final/challenge02-budget-at-stated-blocks.json) | Complete on-chain (block `34,436,810`) |
| Boundary 2 — identity/call-isolation decision | Challenge 01 vectors declined by read-only `checkPayment` preview: C spoof → `InsufficientBudget` (index 9), A `value = 1` → `NonZeroValue` (index 6) | [`evidence/final/challenge01-vectors-checkpayment-preview.json`](evidence/final/challenge01-vectors-checkpayment-preview.json), [`evidence/final/challenge01-budget-at-stated-blocks.json`](evidence/final/challenge01-budget-at-stated-blocks.json) | Read-only preview only — **no on-chain receipt, not broadcast** |
| Official starter kit compatibility | Kit v0.20.0 preflight `ATLANTIC_PREFLIGHT_OK`; kit dry-runs preview-only; kit `inspect` accepts existing receipts | [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) | Verified read-only; kit `allPassed` **not claimed** — `directChargedToSender` / `directBudgetUntouched` **NOT VERIFIED** |
| Automated test coverage | No test suite in this revision (removed R20.1) | `package.json` scripts, [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) §1 | **Not present in this revision** |
| Hosted multi-user service and browser-extension validation | Not implemented / not performed | [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Operating model" and §"A3–A10" | **Not implemented / NOT VERIFIED** (not claimed) |

---

## 14. Documentation index

Only documents that exist in this repository are listed.

### Root documents

| File | Purpose |
| --- | --- |
| [`README.md`](README.md) | This document: product overview, architecture, quickstart, compatibility, evidence, security and track mapping. |
| [`REVIEWER_GUIDE.md`](REVIEWER_GUIDE.md) | Ordered, tracked-files-only reproduction guide: offline install/build, runnable examples, read-only CLI preflight and receipt checks, package install/import, R20.1 gate. |
| [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) | Organizer-facing proof record: transactions, blocks/gas/deltas, fee attribution, boundaries, kit invariants, evidence requirements, operating model, owner decisions, "Not claimed". |
| [`SECURITY.md`](SECURITY.md) | Threat model, enforced guarantees, deliberate limitations, secrets handling, web posture, private reporting. |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Repository invariants and change workflow, including the explicit note that no test suite exists in this revision. |
| [`CHANGELOG.md`](CHANGELOG.md) | Revision history including R20.0/R20.1 removals and prior changes. |
| [`LICENSE`](LICENSE) | Placeholder stating no license has been selected and no rights are granted. |
| [`.env.example`](.env.example) | Environment variable template (names and placeholders only; never secrets). |

### Developer documentation (`docs/`)

| File | Purpose |
| --- | --- |
| [`docs/README.md`](docs/README.md) | Documentation map and disposition of removed historical documents. |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layers, trust boundaries, 12-check pipeline, single sources of truth, deliberate absences. |
| [`docs/PHAROS_ATLANTIC.md`](docs/PHAROS_ATLANTIC.md) | Chain facts, 14-field envelope, payer digest asymmetry, sponsor roles, read-only sponsor surface, undefined facts. |
| [`docs/PREFLIGHT_DECISIONS.md`](docs/PREFLIGHT_DECISIONS.md) | Outcomes, check statuses, check order, complete reason-code table, distinctions, guarantees, legacy probe. |
| [`docs/SDK_USAGE.md`](docs/SDK_USAGE.md) | Supported imports and recipes: offline verify, policy building, unified preflight, transport shape, legacy probe, signing/submission boundaries, dashboard, immutability, `averageFee: bigint \| 'UNKNOWN'`, error handling. |

### Examples, scripts and evidence

| Path | Purpose |
| --- | --- |
| [`examples/basic-preflight/README.md`](examples/basic-preflight/README.md) | Offline example: sender recovery and fail-closed `INCONCLUSIVE` without a transport. |
| [`examples/custom-policy/README.md`](examples/custom-policy/README.md) | Offline example: declarative policies rejected locally with zero chain reads. |
| [`evidence/final/`](evidence/final/) | Consolidated read-only on-chain verification, Challenge 01/02 previews and budget reads, CLI/API captures, discovery endpoint captures. |
| [`evidence/step2/`](evidence/step2/) | Challenge 02 pre-snapshot, signed payloads, preflight outputs, broadcast record and receipt. |
| [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/) | Official starter kit v0.20.0 read-only preflight, dry-runs, receipt inspect, reconciliation, event-topic verification and missing-evidence costs. |
| `scripts/build-recorded-examples.mjs` | Regenerates/verifies `public/recorded-examples.js` (`--check` writes nothing). |
| `scripts/step2-verify.mjs`, `scripts/step2-settlement.mjs` | Read-only independent re-verification scripts for Challenge 02 receipt/budget/refund observation. |
| `scripts/step2-before.mjs`, `scripts/step2-after.mjs`, `scripts/live-validation.mjs`, `scripts/readonly-sponsor-state.mjs`, `scripts/step2-verify.mjs` | Evidence capture/verification scripts; the `step2-before`/`step2-after` scripts rewrite tracked evidence files if re-run — do not run them unless you intend to modify evidence. |

In-app documentation: `public/docs-content.js` contains 15 articles served at
`http://127.0.0.1:4173/#/docs` (introduction/architecture, quick start,
installation, SDK usage, CLI usage, preflight workflow, offline vs live,
integration examples, policy presets, chain configuration, statuses/reason
codes, API reference, error handling, security model/limitations,
troubleshooting).

---

## 15. Technology stack and license

### Stack

| Component | Technology (from repository) |
| --- | --- |
| Runtime | Node.js `>=20.0.0` (`package.json` `engines.node`); `.nvmrc` pins `24` |
| Language / module system | TypeScript `^5.3.0`, strict mode (`tsconfig.json`), ESM (`"type": "module"`), output to `dist/` |
| Runtime dependency | `viem` `^2.0.0` (only direct runtime dependency; supplies Ethereum primitives such as secp256k1/keccak) |
| Dev dependencies | `typescript` `^5.3.0`, `@types/node` `^20.0.0` |
| Protocol implementation | RAKSA's own `0x53` modules: RLP decode/encode primitives, envelope encoding, digests, recovery, signing, policy adapter (`src/application/native-sponsored-transaction/`, `src/application/pharos-0x53/`) |
| Web server | Node.js built-in `node:http`; no web framework or database; static assets served from `public/` |
| Browser UI | Vanilla HTML, CSS and JavaScript (`public/index.html`, `public/app.js`, `public/styles.css`); no bundler, no external script/style origins |
| CLI | Node.js ESM entry `dist/application/preflight/cli.js` |
| CI | GitHub Actions `.github/workflows/ci.yml`: Node 20 and 24 matrix, `npm ci`, `npm run lint`, `npm run build`, recorded-examples check, `npm pack --dry-run` (no test step) |
| Packaging | npm package manifest with frozen `exports` map and explicit `files` allowlist; tarball excludes `pharos-client`, `middleware` and `dist/**/*.test.*` artefacts |
| Documentation | Markdown in root and `docs/`, Mermaid diagrams in this README, in-app HTML articles in `public/docs-content.js` |

### License

**`UNLICENSED` — no open-source license has been selected, and no license is
granted.**

- `package.json` and the root entry of `package-lock.json` declare
  `"license": "UNLICENSED"`.
- [`LICENSE`](LICENSE) is a deliberate placeholder stating that no license has
  been chosen and that it grants no rights to use, copy, modify or distribute
  the software.
- No open-source license claim is made. The project owner must choose a license
  and a copyright-holder line in writing before any different status applies.
- The package is not published to npm, is not production-ready, and has no
  automated test suite in this revision.
