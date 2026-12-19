# PHASE 2C.2C.0 — Sponsor Readiness Assessment

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Phase:** 2C.2C.0 — Atlantic Testnet Readiness & Network Conformance Audit
**Scope:** STRICTLY READ-ONLY.
**Primary block reference:** `34203632` (`0xca809743fb84255df2c30d739199ad5364b011228107cd2571d3a0759ef69ae6`, `2026-12-08T18:32:01Z`)
**Companion documents:** `PHASE_2C_2C_0_NETWORK_CONFORMANCE_REPORT.md`, `PHASE_2C_2C_0_TESTNET_EXECUTION_PLAN.md`

---

## 0. EVIDENCE LEGEND

`[SPEC]` proposal / our spec · `[SPEC-DERIVED]` entailed · `[OBSERVED]` measured live · `[LOCAL-VERIFIED]` reproduced locally · `[ASSUMED]` inference · `[UNVERIFIED]` not established · `[BLOCKED]` needs unavailable input/capability

Confidence: **HIGH** observed + cross-checked · **MEDIUM** observed once / bytecode-inferred · **LOW** inference only.

---

## 1. THE FOUR ENFORCEMENT LAYERS — NEVER CONFLATED

This document distinguishes four *independent* layers. A control existing in one layer says **nothing** about another. Confusing them is the single most common failure mode in sponsorship designs.

| Layer | Where it runs | Who can change it | Can it be bypassed by a direct RPC call? | Evidence status |
|---|---|---|---|---|
| **1. On-chain sponsor enforcement** | Inside `willPay` in the sponsor implementation; executed by the node during `0x53` validation | Pharos (UUPS upgrade, admin EOA) | **No** — consensus-enforced | **Partially VERIFIED** (§3) |
| **2. Off-chain RAKSA policy** | Our own `Guard` / SDK, before signing | RAKSA (us) | **Yes** — trivially, by anyone not using our code | Not on chain at all |
| **3. Network-level validation** | Node, before executing anything | Pharos (client release) | **No** | **VERIFIED** (§2) |
| **4. Application behaviour** | Our CLI/UI/UX choices | RAKSA | **Yes** | Not a security control |

**Hard rule for the rest of this project:** *off-chain RAKSA policy is not on-chain enforcement.* If RAKSA's `Guard` refuses a transaction, that is a **usability** decision, not a security guarantee. The only control a third party cannot bypass is layer 1 — and layer 1 is currently **unproven satisfiable** (§3).

---

## 2. LAYER 3 — NETWORK-LEVEL VALIDATION (VERIFIED)

These rules are enforced by the Pharos node for **every** `0x53` transaction, independent of RAKSA and independent of the sponsor contract.

| Rule | Evidence | Status | Confidence |
|---|---|---|---|
| `payer` must be present and non-zero | `TX_GAS_PAYER_AUTH_NULL: payer address is empty` | **VERIFIED** | HIGH |
| `payerData` without `payer` is rejected | `PARAM_VERIFY_ERROR: payerData requires a payer address` | **VERIFIED** | HIGH |
| `maxFeePerGas` must be **≤ 20 gwei** | binary search: 20,000,000,000 accepted by the rule; 20,000,000,001 → `TX_SPONSOR_GASPRICE_TOO_HIGH` (errcode 165) | **VERIFIED** | HIGH |
| Ceiling is identical for both sponsors | same boundary for Faucet and Targeted | **VERIFIED** | HIGH |
| Type `0x53` is implemented | dedicated error taxonomy; no generic "unknown type" | **VERIFIED** | HIGH |
| Sponsor authorization is attempted before execution | `-32013: Generic execution failure` at low fee vs `TX_SPONSOR_GASPRICE_TOO_HIGH` at high fee | **VERIFIED** | MEDIUM |

**Implication for RAKSA:** `maxFeePerGas` **must** be clamped to ≤ 20 gwei by construction, not by hope. A build that defaults to a higher fee will be rejected by the node before the sponsor is ever consulted, producing an opaque error. Recommend a hard constant `PHAROS_SPONSOR_MAX_GAS_PRICE_WEI = 20_000_000_000n` with a fail-closed check at assembly time.

**Note on ordering:** the gas-price ceiling is checked **before** sponsor authorization. Therefore a high-gas-price failure tells you **nothing** about whether the sponsor would have approved. Any diagnostic tooling must not conflate the two.

---

## 3. LAYER 1 — ON-CHAIN SPONSOR ENFORCEMENT

### 3.1 What is verified

| Finding | Evidence | Status | Confidence |
|---|---|---|---|
| `willPay` selector `0x1e0cf379` resolves exactly to `willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))` | local keccak vs bytecode PUSH4 | **VERIFIED** | HIGH |
| Selector is a **real dispatcher entry** in both sponsors | `PUSH4 1e0cf379` + `EQ` + `JUMPI` at offsets 63 (Faucet) / 41 (Targeted) | **VERIFIED** | HIGH |
| `PaymentContext` 8-field shape in our spec is correct | selector match is only possible if the type list is exact | **VERIFIED** | HIGH |
| `willPay` **executes** and can return `false` | all-zero context → `OK …0000` = `FALSE` | **VERIFIED** | HIGH |
| Registry does **not** implement `willPay` | selector absent; `supportsInterface(0x1e0cf379)` → `false` | **VERIFIED** | HIGH |
| Sponsors do **not** implement ERC-165 | selector absent from both impls; all `supportsInterface` calls revert | **VERIFIED** | HIGH |

### 3.2 What is NOT verified — and this is the project's critical path

| Finding | Evidence | Status |
|---|---|---|
| A `PaymentContext` that makes `willPay` return **`true`** | Every well-formed context tried reverts with **empty data** | **BLOCKED** |
| The predicate that causes the revert | Empty revert data; `debug_traceCall` unavailable (`-32012`); no state getters found (`quotaOf`, `isAuthorized`, `targets`, `allowlist`, `target` all absent) | **BLOCKED** |
| Per-sender quota state | No readable getter identified | **UNVERIFIED** |
| Whether senders must be registered before `willPay` succeeds | Inferred from revert-on-any-real-sender, not proven | **ASSUMED** (LOW) |

### 3.3 The full `willPay` behaviour matrix `[OBSERVED]` HIGH

| Context | FaucetSponsor | TargetedSponsor |
|---|---|---|
| 8 zero words | `FALSE` | `FALSE` |
| `chainId=0`, rest zero | `FALSE` | `FALSE` |
| `chainId=1/1337/688689/1377378/2^255` | REVERT (empty) | REVERT (empty) |
| Correct ABI, chainId 688689, real sender, 1 call, empty payerData | REVERT (empty) | REVERT (empty) |
| Same, 5 different call targets | REVERT (empty) | REVERT (empty) |
| Same, call value 0/1/1000 | — | REVERT (empty) |
| Same, payerData 0 B / 65 B | — | REVERT (empty) |
| Same, `from` = sender / owner / zero / registry | REVERT (empty) | REVERT (empty) |
| Raw selector + 8 zero words | — | `OK 0x` |
| Raw selector + 9–12 zero words | — | `FALSE` |

**Interpretation (`[ASSUMED]`, LOW–MEDIUM):** the most plausible explanation is a **lookup that reverts when the sender has no registration record** — e.g. `mapping(address => Quota) quotas; require(quotas[sender].initialized)` or an arithmetic underflow on an uninitialized period (`Panic(0x11)` was observed in one malformed probe). A secondary possibility is an owner/registry-only gate.

**Why this matters more than anything else in the audit:** a sponsor that never returns `true` **cannot sponsor any transaction**. All of RAKSA's encoding, signing, digest, and recovery work is necessary but **not sufficient**. If `willPay` cannot be satisfied, the challenge cannot be completed on Atlantic with the existing sponsors — regardless of code quality.

### 3.4 What the protocol says should happen `[SPEC]`

From `PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md` §3.2:

- The `willPay` call is **non-static**, caller = **sender**, value 0, depth 1.
- Authorization succeeds **only if** the call succeeds, returns **exactly 32 bytes equal to `0x…0001`**, and executes **no `SELFDESTRUCT`** in the frame or any descendant.
- On failure: the authorization frame's state changes are rolled back, logs and refunds discarded.
- On success: writes and logs **persist even if the body later fails**; logs precede body logs.

**Consequence for RAKSA's design:** `willPay` is **stateful**, not a pure predicate. A successful authorization can write state (e.g. debit a quota) that persists. RAKSA must therefore treat `willPay` as a **budget-consuming** operation and must never call it speculatively in a loop — each successful call may consume quota. Simulation via `eth_call` does **not** consume quota (state is discarded), which makes `eth_call` a safe preflight but an **unfaithful** predictor of quota exhaustion.

---

## 4. SPONSOR INVENTORY AND SUITABILITY

### 4.1 Identity and architecture `[OBSERVED]` HIGH

| Property | FaucetSponsor | TargetedSponsor |
|---|---|---|
| Proxy address | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` |
| Proxy code | 268 B, keccak `0xf63f2ab8…bde564` | 268 B, **same** keccak `0xf63f2ab8…bde564` |
| Implementation | `0x26851c8d750ba93156cde8c84c5aabe46e45f585` | `0x1c3eefb9ee179c385995600a75c0c33ed50ffdc7` |
| Impl code size | 13,952 B | 10,850 B |
| Impl keccak | `0x50566d7c…6674ad` | `0x2b9bd061…7d9abc` |
| Proxy pattern | EIP-1967 UUPS (admin slot unset) | EIP-1967 UUPS |
| OZ version | **5.0.0** | **5.0.0** |
| `owner()` | `0x014de0228fbc3373add6c0d1c195a0e22495f4d5` | **same** |
| `registry()` | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` | **same** |
| Native balance | **0 wei** | **0 wei** |
| `lockedBalance()` | **999.997727508 PHRS** | **999.999963950 PHRS** |
| Nonce | 1 | 1 |
| ERC-165 | **No** | **No** |
| `willPay` present | **Yes** | **Yes** |
| `willPay` satisfiable | **Not found** | **Not found** |

### 4.2 They are genuinely different policies `[OBSERVED]` HIGH

Identical **proxy** code, **different implementations** (13,952 B vs 10,850 B, different keccaks). Selector diff:

| Set | Selectors |
|---|---|
| Shared | 42 selectors incl. `owner`, `lockedBalance`, `registry`, `willPay`, `claim`, `requestWithdraw`, `lock`, `withdraw`, `sweep`, `setMaxGasPrice`, UUPS set |
| **Faucet-only** | `0x06040618` `currentPeriod()`, `0x5d583631`, `0x84425102`, `0xf695579d`, `0xf4514fa3`, `0x3a4c651f`, + 14 others |
| **Targeted-only** | `0x2819f26b`, `0x36600461`, `0xa081d58c`, `0xccaeb30b`, + 3 others |

**Faucet-only getters and their values `[OBSERVED]` HIGH:**

| Selector | Value | Plausible meaning |
|---|---|---|
| `0x06040618` `currentPeriod()` | **20795** | current quota period index |
| `0x5d583631` | **86400** | 1 day in seconds (period length) |
| `0xf4514fa3` | **86400** | 1 day in seconds (period length, second field) |
| `0x84425102` | **1e16 wei = 0.01 PHRS** | per-period allowance |
| `0xf695579d` | **1e16 wei = 0.01 PHRS** | per-period allowance (second field) |
| `0x3a4c651f` | **1** | boolean flag (enabled/initialized) |

**Interpretation (`[ASSUMED]`, MEDIUM):** FaucetSponsor implements a **time-bucketed faucet** — 0.01 PHRS per sender per 86,400-second period, currently at period 20,795. This is a *warmup/drip* design, exactly as the challenge brief describes ("FaucetSponsor suitable for warmup only").

**TargetedSponsor** exposes `0x3a4c651f = 1` (flag) but **none** of the faucet's period/allowance getters. Its policy is therefore **not** a simple time-bucketed drip — it is target-restricted, consistent with its name. **Its exact target/allowlist mechanism is UNVERIFIED** because no target getter was found and `willPay` reverts.

### 4.3 Suitability verdicts

| Question | Verdict | Status | Reasoning |
|---|---|---|---|
| **Is TargetedSponsor usable for the challenge?** | **NOT YET PROVEN** | **BLOCKED** | `willPay` returns `false`/reverts for every constructible context. Until a satisfying context is found or the registration procedure is supplied, it cannot sponsor anything. |
| **Do its target/gas restrictions match the planned app?** | **UNKNOWN** | **UNVERIFIED** | No target/allowlist getter exists as a selector. Restriction mechanism unknown. |
| **Does it have sufficient PHRS?** | **UNCLEAR** | **UNVERIFIED** | 0 native balance; `lockedBalance` 999.99996 PHRS held by the registry (§5). May be by-design or a shortfall. |
| **Is FaucetSponsor suitable for warmup only?** | **YES, consistent with design** | **VERIFIED (design) / BLOCKED (function)** | Time-bucketed 0.01 PHRS/day structure matches "warmup only". But `willPay` also reverts, so even warmup is currently blocked. |
| **Does SponsorRegistry block custom sponsor registration?** | **NOT EVIDENCED** | **UNVERIFIED** | Write-path access control was **not** tested (would require a write). `paused() = false`; `hasRole(ADMIN, owner) = true`. The registry is **not** locked. Prior GAP-003 overstated this. |
| **Can the fallback architecture satisfy the challenge without custom deployment?** | **CONDITIONALLY** | **UNVERIFIED** | Yes *if* `willPay` becomes satisfiable for an existing sponsor. No if it cannot. Custom deployment is **not** required by the protocol — but it is also **not** confirmed available. |

---

## 5. FUNDING MODEL — THE SECOND CRITICAL UNKNOWN

### 5.1 Observed balances `[OBSERVED]` HIGH (block 34203632)

| Account | Native PHRS | `lockedBalance` |
|---|---|---|
| FaucetSponsor | **0.000000000000000000** | 999.997727508 |
| TargetedSponsor | **0.000000000000000000** | 999.999963950 |
| SponsorRegistry | **2004.820162931000000000** | n/a |
| Owner EOA (`0x014de0…f4d5`) | **999999987921331347.606719294498752882** | n/a |

### 5.2 The arithmetic that matters `[LOCAL-VERIFIED]` HIGH

```
lockedBalance(Faucet)   =   999.997727508 PHRS
lockedBalance(Targeted) =   999.999963950 PHRS
                          ─────────────────
sum                     = 1,999.997691458 PHRS

registry native balance = 2,004.820162931 PHRS
surplus over locked sum =     4.822471473 PHRS
```

The registry holds **enough PHRS to cover both sponsors' locked balances**, plus a 4.82 PHRS surplus.

### 5.3 Two competing readings — and why they differ

**Reading (a): registry-mediated settlement (favoured).**
`lockedBalance` is per-sponsor *accounting*; the PHRS physically sits in the registry, which settles on the sponsor's behalf. Under this reading, 0 native balance on the sponsors is **correct and expected**, and the sponsors are **fully funded**. Supports: the registry balance exactly covering the sum; the protocol specifying that `willPay` state changes persist (an internal ledger model); the registry being the documented deposit/withdrawal custodian.

**Reading (b): sponsors must hold spendable PHRS (disfavoured).**
The sponsor pays from its own balance. Under this reading both sponsors are **unfunded** and every sponsored transaction fails at settlement. This would be a serious finding — but it contradicts the registry balance correlation.

**Status: `[UNVERIFIED]`, MEDIUM confidence in reading (a).**

**Why this cannot be closed read-only:** the `willPay` revert (§3.3) occurs **before** fee settlement. Settlement is therefore never reached, so the two readings cannot be distinguished by observation. Closing this requires either (i) a satisfying `willPay` context, or (ii) authoritative documentation from the Pharos team.

### 5.4 What RAKSA must do about it

- **Do not** pre-check sponsor native balance as a gating condition — under reading (a) it is always 0 and such a check would block every valid transaction.
- **Do** surface `lockedBalance` and registry balance as *diagnostics*, clearly labelled "not a spendability guarantee".
- **Do** treat settlement failure as a distinct, expected error class with an actionable message pointing at this document.

---

## 6. WHAT RAKSA CAN AND CANNOT ENFORCE

Explicit separation, per the audit requirement.

### 6.1 On-chain (sponsor contract) — layer 1

| Control | Enforced on chain? | Evidence |
|---|---|---|
| Gas-price ceiling | **Yes** — but by the **node**, not the contract (20 gwei) | §2 |
| Payer must be non-zero | **Yes** — node | §2 |
| Target restriction | **Presumed** in TargetedSponsor | UNVERIFIED |
| Per-sender quota | **Presumed** (Faucet has period getters) | UNVERIFIED |
| Sender allow/blocklist | **Unknown** | UNVERIFIED |
| Value caps | **Unknown** | UNVERIFIED |
| Revocation | **Unknown** | UNVERIFIED |

**No on-chain control beyond the 20 gwei ceiling and non-zero-payer rule is verified as effective**, because none could be exercised.

### 6.2 Off-chain (RAKSA policy) — layer 2

Anything RAKSA's `Guard`/SDK decides (allowlists, spend caps, cooldowns, per-sender budgets) is **advisory only**. It is enforced solely by our own code refusing to sign. **A user who bypasses RAKSA's SDK is subject to none of it.** This is acceptable for UX and safety rails; it is **not** a security claim and must never be presented as one.

### 6.3 Network-level — layer 3

The only controls that hold against *any* client: 20 gwei ceiling, non-zero payer, `payerData`-requires-`payer`, and (presumed) `willPay` returning exactly `0x…0001`.

### 6.4 Application-level — layer 4

UI warnings, confirmations, displayed quotas. **Not a security control.** A confirmation dialog does not prevent a transaction.

---

## 7. CHALLENGE ACCOUNT READINESS

The challenge requires three accounts with distinct quota behaviour:

| Account | Required property | Address supplied? | Status |
|---|---|---|---|
| **A** | authorized, fixed quota | **NO** | **BLOCKED — input missing** |
| **B** | authorized, separate fixed quota | **NO** | **BLOCKED — input missing** |
| **C** | zero quota | **NO** | **BLOCKED — input missing** |

**No addresses were invented.** Per the audit constraint, these are recorded as **missing inputs**, not as fabricated values.

**What is knowable without them (`[OBSERVED]` HIGH):**

- Any address can be classified **EOA vs contract** via `eth_getCode(addr, 34203632)` (§8 of the conformance report).
- Any address's **balance** and **nonce** can be read.
- **Activation status** — there is **no official read-only "is activated" method** on this node. No `eth_getAccountActivation`, no equivalent in the observed surface. Activation can only be **inferred** (e.g. nonce > 0, or presence in sponsor state), which is **not** the same as confirmed active.
- **Unknown activation status ≠ confirmed inactive.** An address with nonce 0 and zero balance may be perfectly valid and merely unused. RAKSA must not report such an address as "inactive".

**Blocking impact:** without A/B/C addresses, the challenge's *quota differentiation* requirement cannot be demonstrated on Atlantic. This is a **hard blocker** for the demo, independent of the `willPay` issue.

---

## 8. RISK REGISTER

| ID | Risk | Likelihood | Impact | Mitigation | Status |
|---|---|---|---|---|---|
| **R-1** | `willPay` never returns `true`; no sponsored tx can succeed | **HIGH** | **CRITICAL** | Escalate to Pharos team for registration procedure; hunt further contexts; prepare a local-simulation demo fallback | **OPEN** |
| **R-2** | Sponsor funding model is (b); sponsors unfunded | MEDIUM | CRITICAL | Resolve with Pharos team; do not pre-check native balance | **OPEN** |
| **R-3** | Challenge addresses A/B/C not supplied | HIGH | HIGH | Request from organiser; build the demo so addresses are injected, not hard-coded | **OPEN** |
| **R-4** | EOA `payerData` not signature-verified | LOW | MEDIUM | Cannot test until R-1 closes | **UNVERIFIED** |
| **R-5** | Gas price accidentally > 20 gwei | MEDIUM | MEDIUM | Hard clamp constant + fail-closed assembly check | **MITIGABLE NOW** |
| **R-6** | Nonce assumed rather than read | MEDIUM | HIGH | Always `eth_getTransactionCount(addr, 'pending')` at submit time | **MITIGABLE NOW** |
| **R-7** | Contract payer misclassified as EOA | MEDIUM | HIGH | `eth_getCode` dispatch at a pinned block; never trust caller `payerKind` | **MITIGABLE NOW** |
| **R-8** | `debug_traceCall` unavailable blocks forensics | HIGH | LOW | Use `eth_call` + decode `Error(string)`; document empty-revert limitation | **ACCEPTED** |
| **R-9** | Off-chain policy presented as on-chain enforcement | MEDIUM | HIGH (credibility) | This document; explicit layer separation everywhere | **MITIGABLE NOW** |
| **R-10** | Deadline (2026-12-17) hit before R-1/R-2 resolved | MEDIUM | CRITICAL | Prepare the fallback demo path now, in parallel | **OPEN** |

---

## 9. SPONSOR READINESS VERDICT

| Dimension | Verdict |
|---|---|
| Contracts exist, are initialized, are UUPS/OZ-v5 | **READY** ✅ |
| `willPay` present and executable | **READY** ✅ |
| `PaymentContext` encoding matches deployed selector exactly | **READY** ✅ |
| Node enforces 20 gwei ceiling and non-zero payer | **READY** ✅ |
| A `willPay` context returning `true` | **BLOCKED** ❌ |
| Sponsor funding adequacy | **UNVERIFIED** ⚠️ |
| Challenge accounts A/B/C | **BLOCKED** ❌ |
| Custom sponsor registration availability | **UNVERIFIED** ⚠️ |

**Overall sponsor readiness: `READY_WITH_BLOCKERS`.**

The architecture is sound and the contracts are live and correct. **Two hard blockers remain**, both external to RAKSA's code: (1) no satisfiable `willPay` context, and (2) no challenge account addresses. Neither can be closed by writing more RAKSA code.

---

## 10. MINIMUM ACTIONS TO UNBLOCK

Ordered by leverage. Only items 1–2 can actually move the critical path; the rest are code hygiene RAKSA can do now.

1. **Obtain the sponsor registration procedure from Pharos.** Ask specifically: *"Given sponsor `0x78e4F60a…dA66`, what must a sender do — and what `PaymentContext` will it accept — so that `willPay` returns `true`?"* This is the single highest-value question. Reference the exact revert (empty data) and the exact block.
2. **Obtain challenge account addresses A, B, C** from the organiser, plus each one's intended quota semantics.
3. **Confirm the settlement model** — does the node debit the registry on the sponsor's behalf (reading (a)), or must the sponsor hold native PHRS (reading (b))?
4. **Clamp gas price** to `20_000_000_000n` with a fail-closed check (§2).
5. **Implement `eth_getCode` payer dispatch** at a pinned block; retire reliance on caller `payerKind` (§8.4 of the conformance report).
6. **Read nonce live** at submit time; never assume (§9 of the conformance report).

Items 1–3 are **external dependencies**. Items 4–6 are **small, self-contained code changes** that can be completed and tested locally while waiting.

---

**Document status:** `PHASE_2C_2C_0_SPONSOR_READINESS` — complete. Verdict: **READY_WITH_BLOCKERS**.
