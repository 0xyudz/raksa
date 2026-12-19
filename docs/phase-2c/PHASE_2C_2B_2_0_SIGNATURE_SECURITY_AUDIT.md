# PHASE 2C.2B.2.0 — SIGNATURE SECURITY AUDIT

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 1
**Date:** 2026-06-09
**Status:** AUDIT OUTPUT — read-only. No production code written.
**Phase:** 2C.2B.2.0

**Method:** every claim below was checked against the official proposal text and, where marked `[LOCAL-VERIFIED]`, reproduced by read-only local computation using the installed `viem@2.58.10`. No private key was accessed, no signature was produced, no network call was made.

---

## 0. EVIDENCE TAGS

`[SPEC]` proposal text · `[SPEC-DERIVED]` computable from `[SPEC]` · `[LOCAL-VERIFIED]` reproduced locally read-only · `[UNVERIFIED]` unknown.

---

## 1. PROTECTION INVENTORY — PROTOCOL vs. IMPLEMENTATION

The central audit question: **which protections does the protocol provide for free, and which must our code actively enforce?**

| # | Protection | Provided by | Our obligation |
| --- | --- | --- | --- |
| P1 | Sender commits to `payer` and `payer_data` | **Protocol** (digest field set) | none beyond correct field order |
| P2 | Sender commits to all call fields | **Protocol** | none |
| P3 | Chain-ID replay protection | **Protocol** (digest includes `chain_id`) | none |
| P4 | Nonce replay protection | **Protocol** (digest includes `nonce`) | none |
| P5 | Payer/`payer_data` substitution detection | **Protocol** (P1) | none |
| P6 | Domain separation (sender vs payer) | **Protocol** (`0x00` magic byte) | none |
| P7 | `y_parity ∈ {0,1}` | **Protocol rule** | **IMPLEMENTATION** — viem does not enforce |
| P8 | `r,s ≠ 0` and `r,s < n` | **Protocol rule** | **IMPLEMENTATION** — viem throws, but must not be relied on |
| P9 | Low-s (`s ≤ n/2`) | **Protocol rule** | **IMPLEMENTATION** — viem does **not** enforce |
| P10 | Recovered address comparison | — | **IMPLEMENTATION** — case normalization |
| P11 | Payer account-code check before EOA path | — | **IMPLEMENTATION** (later phase) |
| P12 | Fail-closed on any invalid signature | **Protocol rule** | **IMPLEMENTATION** |

**Headline finding: P7 and P9 are protocol requirements that the underlying library does not enforce.** Relying on `viem`'s `recoverAddress` alone would accept signatures the protocol forbids. This is the most important actionable result of this audit.

---

## 2. SENDER SIGNATURE BINDING

### 2.1 What the sender commits to `[SPEC]` `[LOCAL-VERIFIED]`

The sender digest covers all **11** unsigned fields. Verified empirically by mutating each field and observing whether `sender_digest` changes:

| Field mutated | `sender_digest` | `payer_digest` |
| --- | --- | --- |
| `chain_id` | **changes** | **changes** |
| `nonce` | **changes** | **changes** |
| `max_priority_fee_per_gas` | **changes** | **changes** |
| `max_fee_per_gas` | **changes** | **changes** |
| `gas_limit` | **changes** | **changes** |
| `to` | **changes** | same |
| `value` | **changes** | same |
| `data` | **changes** | same |
| `access_list` | **changes** | same |
| `payer` | **changes** | same |
| `payer_data` | **changes** | same |

This exactly matches the proposal: "The preimage includes `payer` and `payer_data`, so the `sender` signature commits to the chosen `payer` and the supplied authorization data." `[SPEC]`

### 2.2 Consequence: payer substitution is detected by the sender signature `[LOCAL-VERIFIED]`

Changing only `payer` changes `sender_digest`. Recovery of the original `(y_parity, r, s)` over the new digest yields a **different, non-sender address** (`0x958a7ac1268B2B8db96f51368E69b9cE121D175f`), not the sender. An attacker cannot redirect sponsorship to a different payer without invalidating the sender signature.

### 2.3 Consequence: `payer_data` substitution is detected by the sender signature `[LOCAL-VERIFIED]`

Changing only `payer_data` likewise changes `sender_digest`; recovery yields `0xaD5fc5aE6eD117E53159953C2e3B9248Aa741076`, not the sender. An attacker cannot swap in a different payer authorization without invalidating the sender signature.

### 2.4 Residual risk `[SPEC-DERIVED]`

P1–P5 protect **integrity of the chosen payer**, not **payer consent to the call**. The sender selects `payer`; the sender signature proves the sender agreed to that payer. It does **not** prove the payer agreed to fund *this* call — that is the payer signature's job, and the payer signature deliberately has a narrower field set (§3).

**This is a designed asymmetry, not a vulnerability.** It is why the payer digest binds fees/gas but not `to`/`value`/`data`: the payer authorizes *how much gas money* may be spent, while the sender authorizes *what is executed*. The proposal states this explicitly `[SPEC]`: "This allows the sender to change the call without obtaining another payer signature, provided that the payer-bound fields remain unchanged."

**Wallets must surface both scopes.** A payer signing a `payer_digest` is authorizing an open-ended gas allowance for one sender-nonce-fee-tuple. See §7 (blind signing).

---

## 3. EOA PAYER SIGNATURE — LIMITED FIELD BINDING

### 3.1 What the payer commits to `[SPEC]` `[LOCAL-VERIFIED]`

Six fields only: `chain_id`, `sender`, `nonce`, `max_priority_fee_per_gas`, `max_fee_per_gas`, `gas_limit`.

Confirmed empirically: mutating `to`, `value`, `data`, `access_list`, `payer`, or `payer_data` leaves `payer_digest` **unchanged**.

### 3.2 The deliberate gap `[SPEC]`

> "It does not bind `to`, `value`, `data`, or `access_list`."

**Consequence:** a payer authorization is reusable against *different* destinations, values, calldata, and access lists, as long as `chain_id`, `sender`, `nonce`, both fee fields, and `gas_limit` are unchanged.

### 3.3 Why this is safe in combination `[SPEC]`

Each alternative call requires a **new sender signature**, because the sender digest covers the call fields (P1, P2). So the pairing is:

- payer bounds the **money**,
- sender bounds the **action**,
- and the sender's signature binds the *specific* `payer_data` blob used.

An attacker who holds a payer authorization for `(chain, sender, nonce, fees, gasLimit)` still cannot use it without a valid sender signature over the specific call **and** that exact `payer_data`.

### 3.4 Residual risks to record

| Risk | Severity | Note |
| --- | --- | --- |
| Payer authorization replay across different calls | **By design** | Requires new sender signature each time |
| Payer authorization replay after nonce consumed | Mitigated | Sender nonce ordering prevents re-execution `[SPEC]` |
| No expiry | **By design** | `[SPEC]`: "no independent payer nonce, expiry, or per-authorization revocation field" |
| No revocation | **By design** | Funding withdrawal can prevent use, but does not invalidate the signature `[SPEC]` |
| Payer cannot bound destination/value | **By design** | Payer should be treated as a **gas allowance**, not a payment approval |

**Implementation must not invent** an expiry, nonce, or revocation field to "fix" this. Doing so would diverge from the protocol and produce signatures the network rejects.

---

## 4. REPLAY PROTECTION

### 4.1 Chain-ID binding `[SPEC]` `[LOCAL-VERIFIED]`

`chain_id` is in **both** digests. Verified: changing `chain_id` from 1337 to 1 changes `sender_digest`, and the original signature then recovers to `0x4e56bAD24ec828F780Cb08bb462D5e6EeD18c9Bc`, not the sender.

**A transaction signed for one chain cannot be replayed on another.** This is protocol-level (P3); the implementation need only include `chain_id` in the right position.

### 4.2 Nonce binding `[SPEC]`

`nonce` is in both digests. Once a sender nonce is consumed, a competing transaction on that nonce cannot execute. There is **no payer nonce** — transactions from different senders do not share a payer nonce sequence `[SPEC]`.

### 4.3 Cross-domain replay `[SPEC]` `[LOCAL-VERIFIED]`

Verified: a sender signature validated over `payer_digest` recovers to `0x27C320210ee2b808dfA91463E8115D6C3785DfC9` — neither sender nor payer. A payer signature validated over `sender_digest` recovers to `0x189E72587c0ADc65F0e146cecD942e25078a2dE0` — not the payer. **Neither signature substitutes for the other.**

### 4.4 Structural domain separation `[LOCAL-VERIFIED]`

The separation is **structural, not probabilistic**, which is stronger than a mere different-hash argument:

- sender preimage: `0x53` ‖ **RLP list** — byte 2 is **always ≥ `0xc0`** (a list prefix; `0xf8` for the fixture).
- payer preimage: `0x53` ‖ **`0x00`** ‖ RLP list — byte 2 is **always `0x00`**.

Since `0x00 < 0xc0`, the two preimage families can never collide by construction, regardless of field values. The `PAYER_AUTHORIZATION_MAGIC` byte is what guarantees this.

**Implementation must never omit the `0x00` magic byte**, and must never place it anywhere but immediately after the type byte.

---

## 5. SIGNATURE MALLEABILITY

### 5.1 The vulnerability class `[SPEC]`

ECDSA signatures are malleable: if `(r, s)` is valid for a digest and key, then `(r, n−s)` with flipped recovery parity is also valid for the same digest and key. This yields **two distinct 65-byte signatures, two distinct serialized transactions, and two distinct transaction hashes — all recovering to the same sender.**

### 5.2 Confirmed empirically `[LOCAL-VERIFIED]`

For the official fixture's `sender_digest`:

| Signature | `s ≤ n/2`? | Recovers to |
| --- | --- | --- |
| `(r, s, y=1)` — published | ✅ low-s | `0x19E7E376…DAff2A` — **sender** |
| `(r, n−s, y=0)` — malleated | ❌ high-s | `0x19E7E376…DAff2A` — **sender (same!)** |
| `(r, n−s, y=1)` | ❌ high-s | `0x1C94a311…Bfb07a` — other |
| `(r, s, y=0)` | ✅ low-s | `0x1C94a311…Bfb07a` — other |

**Both the published signature and its malleated twin recover to the sender.** Without a low-s rule, both would be accepted, giving two valid transactions with different hashes for one logical intent.

### 5.3 Does `viem` protect us? **NO** `[LOCAL-VERIFIED]`

Probed directly against `viem@2.58.10`:

| Input | `recoverAddress` result |
| --- | --- |
| `s = n/2` exactly | **accepted** |
| `s = n/2 + 1` (high-s) | **accepted** |
| `s = n − 1` (high-s) | **accepted** |
| `verifyHash(...)` with high-s | **returns `true`** |

`recoverAddress` performs **no** low-s check. `verifyHash` returns `true` for a high-s signature. **Neither may be used as the sole validity gate.**

### 5.4 Required mitigation `[SPEC]` — IMPLEMENTATION

The protocol *mandates* `s ≤ n/2` `[SPEC]`. Since the library does not enforce it, the implementation **must** enforce it explicitly, for **both** the sender signature and the EOA payer signature, **before** accepting a recovery result.

B.1.1's `validateSignatureScalars` already implements exactly this (`SIGNATURE_HIGH_S`) using `SECP256K1_HALF_N`. The mitigation is therefore **reuse, not new code**.

---

## 6. `y_parity` HANDLING

### 6.1 Protocol requirement `[SPEC]`

`y_parity ∈ {0, 1}`. Never 27/28 — those are the legacy `v` encoding, which does not apply to typed transactions.

### 6.2 Does `viem` enforce it? **NO** `[LOCAL-VERIFIED]`

`viem`'s `recoverPublicKey` contains a `toRecoveryBit` helper that **silently maps** 27 → 0 and 28 → 1. Probed:

| `y_parity` input | Result |
| --- | --- |
| `0` | accepted → `0x1C94a311…Bfb07a` |
| `1` | accepted → sender |
| **`27`** | **accepted**, silently treated as 0 |
| **`28`** | **accepted**, silently treated as 1 |
| `2` | throws `Invalid yParityOrV value` |
| `255` | throws `Invalid yParityOrV value` |

**This is a silent-coercion hazard.** A transaction carrying `y_parity = 28` would recover successfully in `viem` but is **invalid** per protocol, and would also serialize into a payload the network must reject (or, worse, accept under a different interpretation).

### 6.3 Required mitigation `[SPEC]` — IMPLEMENTATION

Enforce `y_parity ∈ {0,1}` **before** recovery, using a strict check (`=== 0 || === 1`). B.1.1's `validateYParity` does this; `YParity` is typed `0 | 1`, making 27 a compile-time error in TypeScript.

**Do not** pass an unvalidated `y_parity` to `viem`. Its permissive coercion must be treated as an untrusted input path.

---

## 7. ZERO / INVALID SCALARS

### 7.1 Protocol requirement `[SPEC]`

`r ≠ 0`, `s ≠ 0`, `r < n`, `s < n`, `s ≤ n/2`.

### 7.2 Library behaviour `[LOCAL-VERIFIED]`

| Input | `recoverAddress` |
| --- | --- |
| `r = 0` | throws `expected valid r` |
| `s = 0` | throws `expected valid s` |
| `r = n` | throws `expected valid r` |
| `s = n` | throws `expected valid s` |
| `r = n + 1` | throws `expected valid r` |

So the `(0, n)` range **is** enforced by the underlying `@noble/curves` constructor. But:

- The error is a **generic library error**, not a protocol-typed error, and the check happens *inside* recovery — it is not a validation step we control.
- Relying on it means the SDK's error surface depends on a transitive dependency's internal messages.

### 7.3 Required mitigation — IMPLEMENTATION

Validate scalars **explicitly and first** via B.1.1 (`validateSignatureScalars`), producing `SIGNATURE_SCALAR_ZERO` / `SIGNATURE_SCALAR_OUT_OF_RANGE` findings. Treat library throws as a **defence-in-depth backstop**, never as the primary check.

Note the asymmetry worth documenting: **the curve-order bound does not apply to `y_parity`** — it is a recovery bit, not a scalar. Applying `r,s < n` logic to `y_parity` would be a category error.

---

## 8. INCORRECT RLP FIELD ORDERING

### 8.1 Hazard

Both digests are order-sensitive. A permuted field list produces a valid-looking 32-byte digest that is simply **wrong**, and recovery then yields a random address — usually surfacing as "signature doesn't match sender" rather than as a clear error.

### 8.2 The two orderings that are easy to confuse `[SPEC]`

| Structure | Order |
| --- | --- |
| **Payer digest** (RLP, 6 fields) | `chain_id, sender, nonce, max_priority, max_fee, gas_limit` |
| **`PaymentContext`** (ABI, 8 fields) | `chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData` |

The trailing four are **swapped** (`gasLimit` first in ABI, fees first in RLP). Copying the ABI order into the RLP digest is a silent-failure hazard flagged in §4.5 of the digest specification.

### 8.3 Mitigation — IMPLEMENTATION

- Build the payer digest list **positionally** from a single literal array, never by iterating an object.
- The sender digest must **reuse** `encodeUnsignedFields` verbatim (§1.4 of the digest spec), so its order is inherited from a module already verified against the official vector. Duplicating that field list is the single highest-risk refactor in this phase.
- The official vector is the regression oracle: `sender_digest` and `payer_digest` must both match exactly.

---

## 9. INCORRECT DOMAIN SEPARATION

### 9.1 Hazard

Omitting `PAYER_AUTHORIZATION_MAGIC` (`0x00`) would make the two preimages differ only by field count. Since a 6-field list and an 11-field list still differ, they would not collide *in this fixture* — but the magic byte is the protocol's explicit guarantee, and dropping it violates `[SPEC]`.

### 9.2 Additional hazard: type byte must be `0x53`, not a `0x02`-style prefix

The preimage begins with the **raw type byte** `0x53`, not an EIP-191 personal-message prefix and not a domain-separator struct. Using `0x02` (EIP-1559) or any `0x19`-prefixed scheme produces a wrong digest.

### 9.3 Mitigation — IMPLEMENTATION

- Hard-code the preimage prefix as exactly `0x53` and `0x5300`.
- Add a regression test asserting the two preimages differ at **byte index 2** (`≥ 0xc0` vs `0x00`), which is the structural invariant from §4.4.
- Never route these digests through `hashMessage`, `hashTypedData`, or any EIP-191/712 helper.

---

## 10. PAYER SUBSTITUTION AND `payerData` SUBSTITUTION — SUMMARY

| Attack | Detected by | Status |
| --- | --- | --- |
| Replace `payer` with attacker address | `sender_digest` (P1) | **Prevented** — sender signature breaks `[LOCAL-VERIFIED]` |
| Replace `payer_data` with attacker's authorization | `sender_digest` (P1) | **Prevented** — sender signature breaks `[LOCAL-VERIFIED]` |
| Replay payer authorization on another chain | `payer_digest` (P3) | **Prevented** `[LOCAL-VERIFIED]` |
| Replay payer authorization on another nonce | `payer_digest` (P4) | **Prevented** |
| Replay payer authorization for a different call | **Not prevented — by design** | Sender signature still required `[SPEC]` |
| Reuse authorization after withdrawal | **Not prevented — by design** | Funding check may fail instead `[SPEC]` |

The two "not prevented" rows are protocol design, not defects. **Do not add mitigations for them.**

---

## 11. ADDRESS COMPARISON HAZARD

`[LOCAL-VERIFIED]` `viem`'s `recoverAddress` returns **EIP-55 checksummed** output:

```
recovered : 0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A
published : 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a
strict ===  : false      <-- naive comparison FAILS
case-insensitive: true
```

**Implementation must normalize before comparing** (e.g. `toLowerCase()` on both sides, or `isAddressEqual` from `viem`). A checksum-vs-lowercase mismatch would otherwise present as a spurious "wrong sender" failure in tests and in production.

---

## 12. FAIL-CLOSED REQUIREMENTS

Per `[SPEC]`: "clients MUST NOT accept a signature merely because it recovers to an address." Validation of an invalid transaction MUST NOT commit state changes, logs, refunds, nonce increments, or fee charges.

The implementation must therefore treat **any** of the following as a hard failure, checked **before** any recovery is trusted:

1. `y_parity ∉ {0,1}` (incl. 27/28) — `YPARITY_INVALID`
2. `r = 0` or `s = 0` — `SIGNATURE_SCALAR_ZERO`
3. `r ≥ n` or `s ≥ n` — `SIGNATURE_SCALAR_OUT_OF_RANGE`
4. `s > n/2` — `SIGNATURE_HIGH_S`
5. Signature component wrong byte width — `SIGNATURE_COMPONENT_LENGTH`
6. `payer_data` length ≠ 65 on the EOA path — EOA authorization invalid
7. Recovered address ≠ expected address — mismatch
8. Any library throw during recovery — treat as invalid, never as "unknown/allow"

All of 1–5 are already implemented in B.1.1 `validation.ts`. Items 6–8 belong to Phase 2C.2B.2.

---

## 13. WHAT THIS AUDIT DOES NOT ESTABLISH

- **No authenticity claim.** Reproducing the published fixture proves the digest *formula* and recovery *arithmetic*. It does not prove that any particular signature was produced by the claimed key for a real account.
- **No network conformance.** Whether Atlantic Testnet accepts type `0x53`, enforces low-s, or settles via the deployed registry is `[UNVERIFIED]`. The proposal is a **Draft**.
- **No contract-payer coverage.** `willPay` authorization semantics are specified but not auditable read-only without chain state and gas accounting.
- **No claim that `viem` is unsafe in general.** The findings in §5.3 and §6.2 are that specific *validity rules* are outside `recoverAddress`'s contract. `viem` is correct for what it claims; the protocol's extra rules are our responsibility.

---

## 14. ACTIONABLE CONCLUSIONS FOR PHASE 2C.2B.2

1. **Reuse B.1.1 validation as the mandatory pre-gate.** It already covers findings 1–5 in §12. Do not reimplement.
2. **Reuse `encodeUnsignedFields` verbatim** for the sender digest. Do not duplicate the 11-field list.
3. **Enforce low-s and `y_parity` explicitly** — `viem` will not.
4. **Normalize address casing** before comparing recovered addresses.
5. **Keep the payer digest list positional and literal**; never derive it from `PaymentContext` field order.
6. **Separate the two digests into distinct functions** with the sender recovery step explicit between them, because `payer_digest` depends on the recovered sender.
7. **Do not implement contract-payer authorization** in this phase, and do not invent a contract signature format.
8. **Fail closed** on every condition in §12.
