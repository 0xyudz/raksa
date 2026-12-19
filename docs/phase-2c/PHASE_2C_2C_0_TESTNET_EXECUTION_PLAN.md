# PHASE 2C.2C.0 — Testnet Execution Plan

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Phase:** 2C.2C.0 — Atlantic Testnet Readiness & Network Conformance Audit
**Nature of this document:** a *plan*, not an authorization. **Nothing in this plan may be executed until explicitly authorised.**
**Deadline:** 2026-12-17
**Companion documents:** `PHASE_2C_2C_0_NETWORK_CONFORMANCE_REPORT.md`, `PHASE_2C_2C_0_SPONSOR_READINESS.md`

---

## 0. PRE-CONDITIONS (ALL MUST HOLD BEFORE ANY BROADCAST)

This plan is **fail-closed**. If any pre-condition is unmet, execution stops.

| # | Pre-condition | Current state | Blocks what |
|---|---|---|---|
| **P-1** | A `willPay` context is known to return `true` on the target sponsor | ❌ **NOT MET** — every constructible context reverts | **Everything** |
| **P-2** | Sponsor settlement model confirmed (registry-mediated vs sponsor-held) | ❌ **NOT MET** — UNVERIFIED | Fee settlement |
| **P-3** | Challenge accounts A, B, C supplied with quota semantics | ❌ **NOT MET** — no addresses | Quota demo |
| **P-4** | Gas price hard-clamped to ≤ 20 gwei in code | ⚠️ Not yet implemented | Prevents guaranteed rejection |
| **P-5** | Payer EOA/contract dispatch via `eth_getCode` at pinned block | ⚠️ Not yet implemented | Correct payer path |
| **P-6** | Nonce read live at submit time | ⚠️ Not yet implemented | Nonce correctness |
| **P-7** | Local assembly reproduces the official fixture byte-exactly | ✅ **MET** — Phase 2C.2B.2.2 | — |
| **P-8** | Build clean, 387/387 tests pass | ✅ **MET** | — |
| **P-9** | Explicit written authorization to broadcast | ❌ **NOT MET** | **All writes** |

**Current gate status: `BLOCKED` at P-1, P-2, P-3, P-9.**

---

## 1. STAGING — EACH STAGE IS A HARD GATE

No stage may begin until the previous stage's exit criteria are met. A failure at any stage returns to the previous stage; it never skips forward.

```
S0  Local conformance (DONE)
S1  Read-only preflight against live chain
S2  Sponsor authorization proof (eth_call only)
S3  First broadcast — single, minimal, disposable
S4  Receipt + attribution verification
S5  Quota differentiation (A/B/C)
S6  Demo hardening
```

---

## 2. S0 — LOCAL CONFORMANCE ✅ COMPLETE

| Item | Result |
|---|---|
| Build | exit 0 |
| Tests | 387 / 387 pass |
| Official chain-1337 fixture | byte-exact (173 B, hash `0xc66e09ea…9607fe`) |
| Digest / signature / recovery | verified, 23/23 independent checks |
| Frozen-file SHA-256 | 0 changed |

**Exit criteria:** met. Proceed to S1.

---

## 3. S1 — READ-ONLY PREFLIGHT (per attempt)

Run immediately before any broadcast. All read-only.

| Step | Call | Expected | Fail action |
|---|---|---|---|
| S1.1 | `eth_chainId` | `0xa8231` (688689) | **ABORT** — wrong network |
| S1.2 | `eth_syncing` | `false` | **ABORT** — node not synced |
| S1.3 | `eth_blockNumber` → pin `B` | monotonic | record `B`; all later reads pinned to it |
| S1.4 | `eth_gasPrice` | ≤ 20 gwei | if > 20 gwei, clamp `maxFeePerGas` to 20 gwei or **ABORT** |
| S1.5 | `eth_getCode(sponsor, B)` | non-empty (268 B proxy) | **ABORT** — sponsor missing |
| S1.6 | `eth_call` sponsor `willPay(...)` with the exact planned context | returns `0x…0001` | **ABORT** — P-1 not satisfied |
| S1.7 | `eth_getCode(payer, B)` | decide EOA vs contract | dispatch payer path; contract → **ABORT** (unsupported) |
| S1.8 | `eth_getTransactionCount(sender, 'pending')` | matches planned nonce | re-sign with live nonce |
| S1.9 | `eth_call` full 0x53 object | no `TX_SPONSOR_GASPRICE_TOO_HIGH`, no `TX_GAS_PAYER_AUTH_NULL` | **ABORT** and decode the error |
| S1.10 | `eth_estimateGas` 0x53 object | plausible gas | **ABORT** if `-32013` |

**Exit criteria:** S1.6 returns exactly `0x0000…0001`. **This is the gate that currently cannot pass.**

> **Critical:** S1.6 must use the *exact same* `PaymentContext` that will be derived from the signed transaction — same `chainId`, `sender`, `nonce`, `gasLimit`, `maxFeePerGas`, `maxPriorityFeePerGas`, call target, and `payerData`. A context that differs in any field is not evidence.

---

## 4. S2 — SPONSOR AUTHORIZATION PROOF (no broadcast)

Goal: prove the sponsor will pay, **without** spending anything.

| Step | Action | Why |
|---|---|---|
| S2.1 | Build the unsigned payload with live nonce, clamped gas price | real inputs |
| S2.2 | Derive `PaymentContext` per spec §4.3 (single `Call`, `to`=zero-address if creation) | spec-exact |
| S2.3 | ABI-encode `willPay(PaymentContext)` | `0x1e0cf379` + tuple |
| S2.4 | `eth_call` to the **proxy** (not impl), `from = sender`, `gas` ≥ cap | delegatecall path |
| S2.5 | Assert return is **exactly 32 bytes == `0x…0001`** | spec §3.2 |
| S2.6 | Repeat at 3 consecutive blocks | rule out transient state |

**Exit criteria:** S2.5 passes at all three blocks.

**Known failure mode:** return of `false` (32 bytes of zero) or a revert with empty data. Both are **abort**, not retry.

> **Note on `eth_call` fidelity:** `eth_call` discards state, so it does **not** consume quota and does **not** prove quota remains. It proves the *policy predicate* passes at that block. Quota exhaustion is only discoverable at broadcast. Budget for this.

---

## 5. S3 — FIRST BROADCAST (single, minimal, disposable)

**This stage requires explicit written authorization. Do not proceed otherwise.**

Design principles:

- **One** transaction. No batch. No loop.
- **Minimal**: `value = 0`, `data = '0x'`, `to` = a target the sponsor allows, `gasLimit` = estimate × 1.2.
- **Disposable**: assume it may fail; nothing downstream may depend on it.
- **Reversible**: no state-changing call to any contract RAKSA cares about.

| Step | Action | Abort condition |
|---|---|---|
| S3.1 | Re-run S1 fully (fresh block, fresh nonce) | any S1 failure |
| S3.2 | Re-run S2 fully | any S2 failure |
| S3.3 | Sign with **ephemeral test key only** | never a user wallet key |
| S3.4 | Verify locally: `recoverSender`, `recoverPayer` both match | mismatch → **ABORT** |
| S3.5 | Verify serialized envelope decodes to 14 fields, type `0x53` | malformed → **ABORT** |
| S3.6 | `eth_sendRawTransaction(serialized)` — **the only write in this plan** | — |
| S3.7 | Capture the returned hash; record block, timestamp | — |

**Exit criteria:** a transaction hash is returned (not an error).

**Expected first-attempt failure modes and their meaning:**

| Error | Meaning | Action |
|---|---|---|
| `TX_SPONSOR_GASPRICE_TOO_HIGH` | gas price > 20 gwei | clamp and retry (S1.4) |
| `TX_GAS_PAYER_AUTH_NULL` | payer missing/zero | build error — fix assembly |
| `PARAM_VERIFY_ERROR` | `payerData` without `payer` | build error — fix assembly |
| `-32013: Generic execution failure` | `willPay` returned false/reverted | **P-1 not satisfied** — stop, escalate |
| nonce too low / too high | stale nonce | re-read, re-sign |
| insufficient funds (sponsor) | reading (b) is correct | **P-2 fails** — escalate |

> **Do not retry a `-32013` more than once.** It is a policy rejection, not a transient fault. Retrying burns time and tells you nothing new.

---

## 6. S4 — RECEIPT AND ATTRIBUTION VERIFICATION

| Step | Call | Expected |
|---|---|---|
| S4.1 | `eth_getTransactionReceipt(hash)` | non-null, `status = 0x1` |
| S4.2 | `eth_getTransactionByHash(hash)` | `type = 0x53` |
| S4.3 | Receipt `from` | equals the sender address |
| S4.4 | Receipt `to` | equals the planned target |
| S4.5 | Gas used | ≤ `gasLimit`; consistent with estimate |
| S4.6 | Effective gas price | ≤ 20 gwei |
| S4.7 | Sender balance delta | **0** if fully sponsored (sender paid nothing) |
| S4.8 | `eth_getLogs` for the sponsor address, that block | identify sponsor debit/settlement event if emitted |

**Exit criteria:** status 1, type `0x53`, sender balance unchanged.

**S4.7 is the actual proof of sponsorship.** A `0x53` transaction that still debits the sender is not sponsored — it is merely typed. Do not claim sponsorship without this check.

> **Caveat:** the protocol specifies the payer is the sponsor; the *sender's* native balance being unchanged is necessary but not sufficient. If the sponsor is registry-funded (reading (a)), also check the registry balance delta at the same block.

---

## 7. S5 — QUOTA DIFFERENTIATION (A / B / C)

**Requires P-3 (addresses).**

| Account | Expected | How to demonstrate |
|---|---|---|
| **A** | authorized, fixed quota | N successful sponsored txs; N+1 rejected once quota exhausted |
| **B** | authorized, separate quota | independent N; exhausting A must not affect B |
| **C** | zero quota | **first** sponsored tx rejected |

**Exit criteria:**

1. A and B each succeed within quota and fail beyond it.
2. Exhausting A leaves B unaffected (**separate** quotas — this is the non-trivial part).
3. C fails on the very first attempt.

**Failure interpretation:** if C succeeds, either C is not actually zero-quota, or the sponsor has no per-sender enforcement — the latter would be a **major finding** and would invalidate the "quota differentiation" challenge requirement.

> **Do not run S5 before S4 passes.** Quota testing against a sponsor that cannot settle is meaningless.

---

## 8. S6 — DEMO HARDENING

| Item | Requirement |
|---|---|
| Deterministic fixture | official chain-1337 fixture reproduced in CI, no network |
| Live demo path | read-only preflight → sponsored tx → receipt, with graceful failure |
| Failure UX | each node error code mapped to a human sentence |
| Layer labelling | UI must state whether a control is on-chain or RAKSA-policy |
| No secrets | ephemeral keys generated per run; never logged, never persisted |
| Recorded evidence | tx hash, block, receipt, balances before/after |

---

## 9. TIMELINE AGAINST THE 2026-12-17 DEADLINE

Assuming today is **2026-12-08** (per chain timestamp), **9 days** remain.

| Days | Work | Owner | Dependency |
|---|---|---|---|
| **D1 (now)** | Escalate P-1/P-2/P-3 to Pharos + organiser. Implement P-4/P-5/P-6 locally. | RAKSA | none |
| **D2–D3** | Build S1/S2 preflight tooling (read-only). Test against live chain. | RAKSA | none |
| **D4** | **Await Pharos answer.** If none: freeze on fallback path. | — | **external** |
| **D5–D6** | If unblocked: S3 → S4. If not: fallback demo (local fixture + read-only live proof). | RAKSA | P-1 |
| **D7–D8** | S5 quota demo (if A/B/C supplied). Buffer. | RAKSA | P-3 |
| **D9** | Freeze, record evidence, rehearse demo end-to-end. | RAKSA | — |

**Critical path is external.** RAKSA's own work (P-4, P-5, P-6, S1/S2 tooling, fallback demo) fits comfortably in the available time. The blockers are **answers**, not code.

> **Recommendation:** begin the fallback demo path **in parallel from D1**, not as a contingency. If P-1 resolves late, the fallback is already shippable; if it resolves early, the fallback is discarded. Waiting is the only unrecoverable choice.

---

## 10. FALLBACK DEMONSTRATION PATH (no sponsored broadcast required)

If P-1/P-2/P-3 do not resolve before the deadline, a credible submission is still possible. It must be **honest about what it does and does not prove.**

**What can be shown truthfully:**

| Claim | How it is proven | Strength |
|---|---|---|
| RAKSA builds byte-exact `0x53` envelopes | official fixture reproduced byte-for-byte, incl. signature bytes | **strong** |
| Digests match the protocol | published digest values reproduced; independent re-derivation via `toRlp` + `keccak256` | **strong** |
| Signatures are canonical and non-malleable | low-s enforced, high-s rejected, y_parity normalised from viem's legacy `v` | **strong** |
| Recovery is correct | both signatures recover to the intended accounts; cross-checked against raw viem | **strong** |
| Atlantic **implements** `0x53` | node error taxonomy (`TX_SPONSOR_GASPRICE_TOO_HIGH`, `TX_GAS_PAYER_AUTH_NULL`) | **strong** |
| Atlantic enforces a 20 gwei sponsor ceiling | binary search at live block | **strong** |
| Sponsors are live UUPS/OZ-v5 with real `willPay` | bytecode, selector, dispatcher analysis, state reads | **strong** |
| A sponsored transaction **succeeds** on Atlantic | **not shown** | **absent** |

**What must NOT be claimed:** that the system is "working on Atlantic", "deployed", "integrated", or "testnet-verified end-to-end". Local byte-exactness plus node-level error taxonomy is **not** a successful sponsored transaction.

**The honest framing:** *"RAKSA is protocol-conformant and network-ready; final settlement is blocked on sponsor registration, which is pending Pharos."* That is a defensible engineering statement. An inflated claim that collapses under one question is not.

---

## 11. EXPLICIT PROHIBITIONS FOR THIS PHASE

Restating the audit constraints, because a plan that authorises broadcast invites drift:

- ❌ No broadcast of any transaction **in Phase 2C.2C.0**.
- ❌ No RPC write methods (`eth_sendRawTransaction`, `eth_sendTransaction`, `personal_*`, `miner_*`, `admin_*`).
- ❌ No signing with any user wallet key; no request for private keys; no keystore reads.
- ❌ No contract deployment.
- ❌ No sponsor registration.
- ❌ No deposit, withdrawal, `lock`, `claim`, or quota change.
- ❌ No attempt to bypass SponsorRegistry restrictions.
- ❌ No modification of production source, tests, dependencies, or configuration.
- ❌ No Git initialization.

Permitted: read-only RPC, local test execution, local signing with **ephemeral** keys or the **published public fixture** keys (`0x11…11`, `0x22…22`).

---

## 12. PLAN STATUS

| Gate | Status |
|---|---|
| S0 local conformance | ✅ **COMPLETE** |
| S1 read-only preflight | 🟡 **tooling not yet built** |
| S2 sponsor authorization proof | 🔴 **blocked by P-1** |
| S3 first broadcast | 🔴 **blocked by P-1, P-9** |
| S4 receipt verification | 🔴 blocked by S3 |
| S5 quota differentiation | 🔴 blocked by P-3 |
| S6 demo hardening | 🟡 not started |
| Fallback demo path | 🟡 **recommended to start now** |

**Execution plan status: `READY_WITH_BLOCKERS`.**

The plan is complete and actionable. It cannot proceed past S1 until **P-1** (a satisfiable `willPay` context) is resolved, and it cannot demonstrate the challenge's quota requirement until **P-3** (accounts A/B/C) is supplied. Neither is within RAKSA's control.

**Awaiting explicit authorization before any broadcast or transaction submission.**
