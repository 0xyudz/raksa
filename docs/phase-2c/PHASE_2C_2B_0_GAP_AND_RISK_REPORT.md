# PHASE 2C.2B.0 — GAP AND RISK REPORT (CORRECTED)

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 2 (post-audit correction)
**Date:** 2026-12-08
**Status:** CORRECTED RISK ASSESSMENT
**Supersedes:** Revision 1, which mislabelled nine *specified* behaviors as unverified protocol gaps and invented two incorrect "conservative assumptions".

**Companion document:** `PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md` (rev. 2)

---

## 0. THE CENTRAL CORRECTION

Revision 1 reported "9 critical protocol gaps" and rated fee calculation, revert behavior, receipt format, and sponsor denial as **HIGH risk / unverified**. That was wrong. All nine are specified in the official proposal. They were never protocol gaps — they were **unread documentation**.

The real residual risk is a single, much narrower class of question:

> **Does Pharos Atlantic Testnet actually implement this draft proposal, and does its RPC accept type `0x53`?**

Everything else is either specified, or an empirical question about one deployed network.

### 0.1 Revised risk posture

| Category | Rev 1 | Rev 2 |
| --- | --- | --- |
| Specified by proposal, no implementation risk | 0 | **19 behaviors** |
| Empirically unverified on Atlantic | "9 protocol gaps" (wrong) | **6 empirical questions** |
| Genuine engineering risk | Overstated | **2 (RLP edge cases, payer_data ordering)** |

**Overall: risk is LOW-MODERATE and concentrated entirely in testnet conformance, not protocol understanding.**

---

## 1. THE NINE FORMER "GAPS", RECLASSIFIED

Each entry states the Rev-1 claim, the official position, and the corrected status.

### 1.1 Receipt format — WAS "UNVERIFIED / MEDIUM", NOW `[SPEC]`

**Rev 1:** "Do receipts include any 0x53-specific fields? Is there a payer field?"

**Official:** The receipt is `0x53 ‖ rlp([status, cumulative_gas_used, logs_bloom, logs])` — identical payload to an EIP-1559 receipt. **No sponsorship-specific fields.** The `payer` is deliberately **not** in the receipt; consumers read field 9 of the transaction body.

**Corrected status:** `SPECIFIED`. Not a gap.
**Residual:** whether Atlantic's `eth_getTransactionReceipt` returns a correctly-typed `0x53` receipt. `[UNVERIFIED]` — empirical, low risk.

---

### 1.2 Sponsor denial behavior — WAS "UNVERIFIED / HIGH", NOW `[SPEC]`

**Rev 1:** "If sponsor denies: does transaction revert? Full gas charged? Assume worst case (full fee)."

**Official:** A transaction failing **funding** or **payer authorization** is **invalid** and MUST NOT be included in a valid block. Validation MUST NOT commit state changes, logs, refunds, **nonce increments**, or **fee charges**.

**Corrected status:** `SPECIFIED`. Denial ⇒ **no fee, no nonce bump, no receipt, no execution**.
**Rev-1 assumption withdrawn:** "full gas charged on denial" was pessimistic and wrong. It would have caused over-conservative budgeting and a misleading product model.

---

### 1.3 Contract-payer `payer_data` format — WAS "UNVERIFIED / MEDIUM", NOW `[SPEC]` + `[UNVERIFIED]` (narrow)

**Rev 1:** "What format is payer_data expected? Does TargetedSponsor check it?"

**Official:** For a non-empty-code payer, `payer_data` is *contract-specific authorization data passed unchanged as `PaymentContext.payerData`*. The **protocol does not constrain its contents** — by design. `[SPEC]`

**Corrected status:** Protocol-specified as opaque. What the *deployed* `TargetedSponsor` expects is genuinely unknown. `[UNVERIFIED]`, but this is a **sponsor-policy** question, not a protocol gap.

---

### 1.4 Access list support — WAS "UNVERIFIED / LOW", NOW `[SPEC]`

**Official:** `access_list` uses the existing EIP-2930 typed-transaction layout; it is a mandatory payload field that may be `[]`.

**Corrected status:** `SPECIFIED`. Empty list encodes as `0xc0`. Whether Atlantic applies gas discounts is `[UNVERIFIED]` and irrelevant to correctness.

---

### 1.5 Fee calculation — WAS "UNVERIFIED / HIGH", NOW `[SPEC]`

**Rev 1:** "Does Pharos use EIP-1559? Which field determines the fee? Set max_priority = max_fee to simplify."

**Official:**

```text
priority_fee_per_gas = min(max_priority_fee_per_gas, max_fee_per_gas - base_fee_per_gas)
effective_gas_price  = base_fee_per_gas + priority_fee_per_gas
```

Also `max_fee_per_gas >= max_priority_fee_per_gas` and `>= base_fee_per_gas`; admission requires `max_fee_per_gas <= vault max_gasprice`.

**Corrected status:** `SPECIFIED`.
**Rev-1 recommendation withdrawn:** "set `max_priority_fee_per_gas = max_fee_per_gas`" is a valid *choice*, but presenting it as necessary because the semantics were unknown was wrong.

---

### 1.6 Nonce conflicts — WAS "UNVERIFIED / MEDIUM", NOW `[SPEC]`

**Official:** `nonce` is the **sender's** account nonce and must equal it. The sender nonce increments once on the accepted path. **There is no payer nonce and no payer nonce increment.** Same-sender transactions are ordered by that sender's nonce; different senders never share a payer nonce sequence.

**Corrected status:** `SPECIFIED`. Standard nonce management applies unchanged. A "payer nonce manager" — which Rev 1 implied — **must not be built**.

---

### 1.7 Sender vs. payer identity — WAS "PARTIALLY VERIFIED / LOW", NOW `[SPEC]`

**Official:** `sender` is not a payload field; it is recovered from `(y_parity, r, s)`. It remains the transaction origin **and** the caller of the initial EVM message. The sender signature commits to `payer` **and** `payer_data`, so the payer cannot be swapped post-signature. `payer` may equal `sender`, but self-payment still routes through the vault — it does **not** degrade to an ordinary EIP-1559 transaction.

**Corrected status:** `SPECIFIED`.

---

### 1.8 RPC type recognition — WAS "PARTIALLY VERIFIED / MEDIUM", NOW `[UNVERIFIED]` (genuine, empirical)

**Official:** `0x53` is an EIP-2718 typed transaction, so standard envelope framing applies.

**Corrected status:** Genuinely `[UNVERIFIED]`. Whether Atlantic's RPC accepts `0x53` in `eth_sendRawTransaction`, and returns a typed receipt, cannot be determined read-only. **This is the single most important remaining empirical question.** It is a *deployment* question, not a *specification* question.

**Mitigation:** offline byte-exact serialization against the official vector (already verified), then a single gated submission in Phase 2C.2C.

---

### 1.9 Atomicity — WAS "UNVERIFIED / HIGH", NOW `[SPEC]`

**Rev 1:** "If sponsor authorizes but app reverts, does sponsor still pay? Assume full fee, no refunds."

**Official:** If the body reverts **after** successful validation:

* sender nonce increment **persists**
* payer owes `gas_used × effective_gas_price` (post-refund, **not** `gas_limit × price`)
* the body's `value` transfer **reverts**
* contract-payer accepted authorization effects are **outside** the body rollback boundary

**Corrected status:** `SPECIFIED`.
**Rev-1 assumption withdrawn:** "full gas charged, no refunds" is wrong — refunds apply and `gas_used < gas_limit` is normal.

---

## 2. REMAINING EMPIRICAL QUESTIONS (the honest gap list)

Six questions, all about the deployed network rather than the protocol. None blocks Phase 2C.2B.1, which is offline-only.

| # | Question | Risk | Why it matters | Phase to resolve |
| --- | --- | --- | --- | --- |
| E-1 | Does Atlantic `eth_sendRawTransaction` accept type `0x53`? | **MEDIUM** | Gates the entire submission path | 2C.2C |
| E-2 | Does Atlantic return a correctly typed `0x53` receipt? | LOW | Receipt parsing | 2C.2C |
| E-3 | Do deployed sponsors actually implement `willPay` per spec? | **MEDIUM** | Contract-payer path viability | 2C.2C |
| E-4 | Is `SponsorRegistry` initialized, and what are `M`/`G`/`P`? | **MEDIUM** | Funding eligibility / water level | 2C.2C |
| E-5 | What `payer_data` does `TargetedSponsor` expect? | LOW | Contract-payer data format | 2C.2C |
| E-6 | Does Atlantic apply EIP-2930 access-list gas discounts? | LOW | Gas optimisation only | post-MVP |

**Note on E-4:** Phase 1 observed the registry is funded (2004.82 PHRS) but **every call reverted with error code 3**. Funding is *not* evidence of operational registry behavior. Rev 1 wrongly implied the registry was usable. It must not be described as operational without evidence.

---

## 3. GENUINE ENGINEERING RISKS (not protocol gaps)

These are the only implementation risks that survive the audit.

### R-1: RLP scalar encoding of integer zero — MEDIUM

**Hazard:** Integer `0` must encode as the **empty byte string** (`0x80`), not as `0x00`. Libraries that accept hex strings treat `0x00` as a 1-byte string and emit `0x00`, producing a valid-looking but protocol-invalid encoding.

**Verified during this audit:** viem's `toRlp('0x00')` returns `0x00`, while `toRlp('0x')` returns `0x80`. This trap is real and was confirmed experimentally.

**Mitigation:** an explicit `bigint → minimal-bytes` conversion step (zero ⇒ empty) before RLP, plus a dedicated fixture for `nonce = 0` (the official vector already covers it — field 1 encodes to `0x80`).

### R-2: `payer_data` field ordering — MEDIUM

**Hazard:** EOA `payer_data` is `r ‖ s ‖ y_parity`. Ordinary Ethereum signatures are `r ‖ s ‖ v` **or** `v ‖ r ‖ s` depending on the library. Mis-ordering produces a signature that silently fails recovery.

**Mitigation:** dedicated encode/decode helper with explicit named offsets, plus a fixture asserting `payer_data[64] == y_parity` and that recovery yields `payer`.

### R-3: RLP is already available — no new dependency needed — RESOLVED

Rev 1 recommended adding the `rlp` npm package. **This is unnecessary.** `viem@^2` (already a dependency) exports `toRlp`, `fromRlp`, `keccak256`, `concatHex`, `recoverAddress`, and `serializeSignature`, and the official vector was reproduced exactly using only those.

**Corrected dependency decision: add nothing.** This removes a supply-chain surface and a lockfile change. See `PHASE_2C_2B_1_IMPLEMENTATION_SPECIFICATION.md` §6.

---

## 4. IMPLEMENTATION GAPS (unchanged in substance, corrected in scope)

| Gap | Status | Phase |
| --- | --- | --- |
| RLP serialization of the 14-field envelope | To build (viem primitives) | 2C.2B.1 |
| Digest construction (11-field sender, 6-field payer) | To build | 2C.2B.2 |
| EOA `payer_data` encode/decode | To build | 2C.2B.2 |
| `willPay` ABI calldata encoding | To build | 2C.2B.2 |
| Static validation layer | To build | 2C.2B.1 |
| Nonce management | Reuse `PharosClient.getTransactionCount()` | 2C.2B.2 |
| Receipt polling | Reuse `PharosClient.getTransactionReceipt()` | 2C.2B.2 |
| Submission orchestrator | **Out of scope until 2C.2C** | 2C.2C |

**Correction:** Rev 1 listed "PayerDataEncoder" and "Submission Orchestrator" as Phase 2C.2B deliverables. Signing-adjacent work belongs to 2C.2B.2; broadcasting belongs to 2C.2C. Phase 2C.2B.1 is **types, validation, and RLP only**.

---

## 5. CODEBASE REUSE ANALYSIS (corrected)

### 5.1 Reusable as-is

* `src/application/pharos-client.ts` — read-only RPC methods (`getLatestBlockNumber`, `getBalance`, `getTransaction`, `getCode`, `getTransactionCount`, `getTransactionReceipt`).
* `src/network.ts` — `PHAROS_ATLANTIC_CONFIG` (chainId 688689, sponsor addresses, registry addresses).
* viem primitives — `toRlp`, `fromRlp`, `keccak256`, `concatHex`, `getAddress`.

### 5.2 Carries a protocol defect — must NOT be reused for 0x53

| Module | Defect |
| --- | --- |
| `src/types.ts` → `PaymentContext` | Wrong shape (`payer`, `gasPrice`, `callValue?`, `callData`, `nonce?`). Protocol requires the 8-field Solidity struct. |
| `src/types.ts` → `SponsoredTransaction` | Uses `gasPrice`; protocol requires `maxFeePerGas` + `maxPriorityFeePerGas`. `chainId`/`nonce` are `number`; must be `bigint` for uint64 safety. `v: number`; must be `yParity: 0 \| 1`. No `accessList`, no `payerData`. |
| `src/transaction-builder.ts` → `encodeSignedSponsoredTransaction` | Concatenates hex — **not RLP**. Comment admits it. Field order (`nonce, gasPrice, gasLimit, to, value, data, payer, v, r, s, chainId`) is **wrong** vs. the official 14-field order. |
| `src/transaction-builder.ts` → `decodeSponsoredTransaction` | Returns hard-coded dummy values. Not a decoder. |
| `src/transaction-builder.ts` → `calculateSponsoredTransactionHash` | Uses `encodePacked` over a wrong field list — **not** `keccak256(0x53 ‖ rlp(14 fields))`. Produces an incorrect hash. |
| `src/guard.ts` → `validateProtocol` | Validates the old `SponsoredTransaction` shape (single `gasPrice`, `v ∈ 0..255`). Not applicable to 0x53. |

**Consequence:** the Phase 2A `SponsoredTransactionBuilder` and its encoder/hash functions are **not** a foundation for 0x53. They must remain untouched (no breaking changes) but must **not** be extended, and must not be confused with the new module. This is precisely why the new builder is named `NativeSponsoredTransactionBuilder`.

### 5.3 Integration boundary

New code lives in `src/application/native-sponsored-transaction/`, importing only `viem` and `../network.js`. **No imports from `src/types.ts` or `src/transaction-builder.ts`** — this guarantees no circular dependency and no accidental reuse of the defective types.

---

## 6. DEPENDENCY ANALYSIS (corrected)

| Candidate | Verdict |
| --- | --- |
| `rlp` (npm, ^3) | **Not needed.** viem already provides canonical RLP with `RlpNonCanonicalError` enforcement. |
| `@ethereumjs/rlp` | Not needed; same reason. |
| ethers.js | Would duplicate viem; not needed. |
| Custom hand-rolled RLP | Discouraged — R-1 trap shows how easy it is to get zero-encoding wrong. |

**Decision: add no dependency. Do not modify `package.json` or the lockfile in this phase.**

---

## 7. REVISED PHASE PLAN

| Phase | Scope | Network | Risk |
| --- | --- | --- | --- |
| **2C.2B.1** | Protocol types, static validation, RLP primitives, 14-field envelope serialization, offline fixtures | None | LOW |
| **2C.2B.2** | Digest construction, signing abstraction (interface only), EOA `payer_data` codec, `willPay` ABI calldata | None | LOW-MED |
| **2C.2C** | Gated submission, live receipt parsing, empirical closure of E-1…E-6 | Testnet | MED |

Phase 2C.2B.1 has **no external blockers**. It is pure offline computation against a verified fixture.

---

## 8. CONCLUSION

**Corrected recommendation:** Phase 2C.2B.1 is **safe to authorise** on the strength of the verified official vector.

The prior report's alarm was misdirected. The protocol is not under-specified; the earlier documents were under-read. What remains genuinely unknown is narrow, empirical, and confined to a single testnet deployment — and none of it blocks offline serialization work.

**Mandatory framing for all downstream work:** an official **Draft** proposal is not proof that Atlantic Testnet implements every rule. Serialization correctness is verified against the official vector; *network conformance* is not verified and must not be claimed.
