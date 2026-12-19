# PHASE 2C.2B.2.0 — DIGEST SPECIFICATION

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 1
**Date:** 2026-06-09
**Status:** AUDIT OUTPUT — implementation-ready specification. No production code written.
**Phase:** 2C.2B.2.0 (digest and signature protocol audit)
**Supersedes:** nothing. Extends `PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md` (rev 2) §2.

**Primary source:** [`PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md`](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md) — retrieved and read in full during this audit. Sections "Sender authorization", "Payer authorization", "Contract payer authorization", "Security Considerations".
**Local inputs:** `protocol.ts` (B.1.1), `validation.ts` (B.1.1), `encoding/rlp-primitives.ts` (B.1.2), `encoding/envelope.ts` (B.1.3).

---

## 0. EVIDENCE CLASSIFICATION LEGEND

| Tag | Meaning |
| --- | --- |
| `[SPEC]` | Stated by the official Pharos proposal text. |
| `[SPEC-DERIVED]` | Directly computable from `[SPEC]` without new information. |
| `[LOCAL-VERIFIED]` | Reproduced locally during this audit by read-only computation against the installed `viem@2.58.10`; no signing, no network, no state change. |
| `[OBSERVED]` | Observed on Pharos Atlantic Testnet via read-only RPC in Phase 1. |
| `[ASSUMED]` | Conservative engineering assumption; **not** protocol fact. |
| `[UNVERIFIED]` | Required behavior unknown; cannot be established read-only. |

**Critical framing:** the proposal is marked **Draft**. `[SPEC]` means "the draft says this", **not** "Atlantic Testnet implements this". Reproducing the published chain-1337 fixture proves *encoding, digest construction, and ECDSA recovery arithmetic*. It does **not** prove Atlantic conformance.

---

## 1. SENDER DIGEST

### 1.1 Formula `[SPEC]`

```text
sender_digest = keccak256(
  TX_TYPE ‖ rlp([
    chain_id,                 # uint64   field 0
    nonce,                    # uint64   field 1
    max_priority_fee_per_gas, # uint64   field 2
    max_fee_per_gas,          # uint64   field 3
    gas_limit,                # uint64   field 4
    to,                       # 0|20 bytes field 5
    value,                    # uint256  field 6
    data,                     # bytes    field 7
    access_list,              # nested   field 8
    payer,                    # 20 bytes field 9
    payer_data                # bytes    field 10
  ])
)
```

`TX_TYPE = 0x53` `[SPEC]`.

### 1.2 Exact field order `[SPEC]`

Eleven fields, indices **0..10**, in the order above. This is exactly the unsigned prefix of the 14-field payload. Fields 11–13 (`y_parity`, `r`, `s`) are **excluded** — they *are* the signature over this digest.

### 1.3 Exact byte representation `[SPEC-DERIVED]`

Each field uses the same representation as in the envelope (B.1.3):

| Idx | Field | Representation |
| --- | --- | --- |
| 0 | `chain_id` | minimal-BE scalar; `0` ⇒ empty string `0x80` |
| 1 | `nonce` | minimal-BE scalar |
| 2 | `max_priority_fee_per_gas` | minimal-BE scalar |
| 3 | `max_fee_per_gas` | minimal-BE scalar |
| 4 | `gas_limit` | minimal-BE scalar |
| 5 | `to` | byte string, 0 bytes for creation ⇒ `0x80`; else `0x94` ‖ 20 bytes |
| 6 | `value` | minimal-BE scalar |
| 7 | `data` | byte string |
| 8 | `access_list` | `[[address, [storage_key, …]], …]` |
| 9 | `payer` | byte string, `0x94` ‖ 20 bytes |
| 10 | `payer_data` | byte string, forwarded verbatim |

`uint64`/`uint256` denote **numeric ranges, never fixed widths** `[SPEC]`.

### 1.4 Relationship with `encodeUnsignedFields` — REUSE, NO DUPLICATION `[LOCAL-VERIFIED]`

`sender_digest`'s RLP list is **byte-identical** to the value already returned by `encodeUnsignedFields()` (B.1.3). Therefore:

```ts
sender_digest = keccak256(concatHex([TX_TYPE_HEX, encodeUnsignedFields(tx)]))
```

Verified locally: `encodeUnsignedFields(officialVector)` produces a 105-byte list starting `0xf867`; prefixing `0x53` gives a **106-byte** preimage, exactly matching the spec's accounting `[SPEC-DERIVED]`.

**The existing implementation is reusable without any duplicate encoding.** The digest layer must add only:
- the `0x53` type-byte prefix concatenation,
- `keccak256`.

It must **not** re-derive the field list, and must **not** re-encode fields. `encodeUnsignedFields` already applies `validateUnsigned` internally, so no second validation pass is needed for the sender digest.

> **Anti-duplication rule for implementation:** if a future change makes `encodeUnsignedFields` and the sender-digest preimage diverge, the sender digest is wrong by definition. There must be exactly one function producing the 11-field list.

### 1.5 Expected digest for the official vector `[LOCAL-VERIFIED]`

```
preimage        = 0x53 ‖ 0xf867 ‖ <103 payload bytes>      (106 bytes total)
sender_digest   = 0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761
```

Reproduced exactly during this audit. Matches the published value.

---

## 2. EOA PAYER DIGEST

### 2.1 Formula `[SPEC]`

```text
payer_digest = keccak256(
  TX_TYPE ‖ PAYER_AUTHORIZATION_MAGIC ‖ rlp([
    chain_id,                 # uint256 (field is uint64 in payload; see 2.7)
    sender,                   # 20-byte address, RECOVERED
    nonce,                    # uint64
    max_priority_fee_per_gas, # uint64
    max_fee_per_gas,          # uint64
    gas_limit                 # uint64
  ])
)
```

`TX_TYPE = 0x53`, `PAYER_AUTHORIZATION_MAGIC = 0x00` `[SPEC]`.

### 2.2 Exact field order `[SPEC]`

Six fields in the order above. **Note the position of `sender`**: it is the **second** element, immediately after `chain_id`. This ordering differs from the payload (where `payer` is field 9), and reordering it silently produces a wrong digest.

The `PaymentContext` struct uses a *different* order (`chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData`) — see §4.5. **The payer digest order must not be taken from `PaymentContext`.**

### 2.3 Exact sender address representation `[SPEC-DERIVED]` `[LOCAL-VERIFIED]`

`sender` is encoded as a **20-byte RLP byte string** (`0x94` ‖ 20 bytes), identically to how `payer` is encoded in the payload.

`sender` is **not a payload field**; it is the address recovered from `(y_parity, r, s)` over `sender_digest` `[SPEC]`.

Verified locally: the address casing (lowercase, EIP-55 checksummed, all-uppercase) produces an **identical** digest, because RLP encodes bytes and hex casing carries no information. Implementation may accept any casing, but must produce canonical lowercase output when serializing.

### 2.4 Signature payload layout `[SPEC]`

```text
payer_data = r ‖ s ‖ y_parity        # 32 + 32 + 1 = 65 bytes
```

- `r`, `s`: 32-byte **big-endian** integers.
- `y_parity`: exactly **one byte**, `0x00` or `0x01`.

**This is NOT the `v ‖ r ‖ s` ordering** used by ordinary Ethereum transaction signatures, and it is **NOT** the `r ‖ s ‖ v` layout used by some tooling. Verified locally that the `v‖r‖s` interpretation fails to recover the published payer (and in this fixture throws `Invalid yParityOrV value`, since the first byte `0x8d` is not 0/1/27/28).

`payer_data` length ≠ 65 ⇒ invalid EOA authorization `[SPEC]`.

### 2.5 Relationship between recovered sender and payer `[SPEC]` `[LOCAL-VERIFIED]`

**Ordering is mandatory and non-commutative:**

1. Compute `sender_digest` from the 11 unsigned fields.
2. Recover `sender` from `(y_parity, r, s)` over `sender_digest`.
3. Compute `payer_digest` using that recovered `sender`.
4. Recover `payer` from `payer_data` over `payer_digest`.

**`payer_digest` cannot be computed before step 2**, because `sender` is an input to it and is not available in the payload. Any API that exposes `payer_digest` construction must therefore either accept the recovered sender as a parameter or perform recovery itself.

`payer` identity comes from **signature recovery**, not from a digest field, so the digest does not repeat `payer` `[SPEC]`.

The proposal does not require `payer ≠ sender`; when they are equal and the payer has empty code, **both** signatures are still required `[SPEC]`.

### 2.6 Expected digest and recovered payer for the official vector `[LOCAL-VERIFIED]`

```
payer preimage  = 0x53 ‖ 0x00 ‖ 0xde ‖ <30 payload bytes>   (33 bytes total)
payer_digest    = 0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143
recovered payer = 0x1563915e194d8cfba1943570603f7606a3115508
```

Reproduced exactly. The 6-field list is **31 bytes total** (`0xde` header + 30 payload), matching the spec's `[SPEC-DERIVED]` accounting of a 33-byte preimage.

`payer_data` split for the fixture:

```
r = 0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a97868
s = 0x13be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f
y = 0x00
```

### 2.7 Numeric-domain note `[SPEC-DERIVED]` `[UNVERIFIED]`

The proposal's `PaymentContext` declares `chainId` as `uint256`, while the payload declares `chain_id` as `uint64`. In the payer digest the proposal writes no explicit width for `chain_id`. Because both are encoded as **minimal big-endian scalars**, the two interpretations coincide for all `chain_id ≤ 2^64-1`. Since `validation.ts` already enforces the uint64 bound on `chain_id`, this ambiguity is **immaterial to implementation** — but it is recorded here rather than silently resolved.

---

## 3. SIGNATURE REPRESENTATION — TWO DISTINCT FORMATS

These two representations are **structurally different** and must never be conflated `[SPEC]`:

> "Clients MUST decode these two representations separately."

### 3.1 Sender signature — three top-level RLP fields

| Position | Field | Encoding |
| --- | --- | --- |
| Payload index **11** | `y_parity` | RLP scalar, `0x80` or `0x01` |
| Payload index **12** | `r` | RLP minimal-BE scalar |
| Payload index **13** | `s` | RLP minimal-BE scalar |

Spread across three separate RLP list elements.

### 3.2 EOA payer signature — one 65-byte byte string

| Offset (bytes) | Content |
| --- | --- |
| `[0..32)` | `r`, 32-byte big-endian |
| `[32..64)` | `s`, 32-byte big-endian |
| `[64]` | `y_parity`, one byte `0x00`/`0x01` |

Carried as a **single RLP byte string** at payload index **10** (`payer_data`).

### 3.3 Comparison table

| Property | Sender signature | EOA payer signature |
| --- | --- | --- |
| Location | payload indices 11, 12, 13 | payload index 10 (`payer_data`) |
| RLP structure | three separate scalars | one byte string |
| Byte order | n/a (separate fields) | `r`, then `s`, then `y_parity` |
| `y_parity` encoding | RLP scalar (`0x80`/`0x01`) | raw byte `0x00`/`0x01` |
| Fixed width | no (minimal scalars) | yes (exactly 65 bytes) |
| Digest | `sender_digest` | `payer_digest` |
| Applies when | always | payer account code is **empty** |

### 3.4 Validity constraints — identical for both `[SPEC]`

Both signatures MUST satisfy the EIP-1559 signature rules:

| Constraint | Rule |
| --- | --- |
| `y_parity` | exactly `0` or `1` — **never** 27/28 |
| `r` | `r ≠ 0` and `r < n` |
| `s` | `s ≠ 0` and `s < n` |
| Low-s (EIP-2) | `s ≤ n/2` |

where `n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141`.

> "A signature failing any of these is invalid; clients MUST NOT accept a signature merely because it recovers to an address." `[SPEC]`

### 3.5 Byte order `[SPEC]`

`r` and `s` are **32-byte big-endian** integers. `y_parity` is a single byte. In the sender's case they are separate RLP scalars and therefore variable-width; in the payer's case they are fixed 32-byte slots inside a 65-byte blob.

### 3.6 Address recovery requirements `[SPEC]` `[LOCAL-VERIFIED]`

Recovery yields a 20-byte address. Two implementation hazards were confirmed empirically against `viem@2.58.10`:

1. **`recoverAddress` returns an EIP-55 checksummed address**, not lowercase. `0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A` vs published `0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a`. A naive `===` comparison **fails**. Comparison must be case-insensitive (or normalize both sides).
2. **Recovery must be given the digest, not the preimage.** `recoverAddress({ hash })` expects a 32-byte hash.

### 3.7 Invalid signature handling `[SPEC]`

A signature failing any §3.4 constraint makes the **transaction invalid**. Per the proposal: validation of an invalid transaction MUST NOT commit state changes, logs, refunds, nonce increments, or fee charges.

**Implementation must fail closed**: reject before serialization/broadcast, and never proceed on "recovery succeeded" alone.

---

## 4. CONTRACT PAYER DISTINCTION

### 4.1 The selector: payer account code, not a payload field `[SPEC]`

> "Payer authorization is selected by the `payer` account code: empty code uses ECDSA; non-empty code uses the contract-authorization path."

The payload contains **no** `payer_auth_kind` or `sender_auth_kind` field `[SPEC]`. Authorization kind is therefore **contextual state**, not payload data.

### 4.2 Why EOA recovery does not apply automatically `[SPEC-DERIVED]`

Three independent reasons:

1. **`payer_data` is not required to be 65 bytes** for a contract payer. It is "contract-specific authorization data passed as `PaymentContext.payerData`" `[SPEC]`. A 65-byte blob from a contract payer may be arbitrary data that happens to be 65 bytes.
2. **There is no payer public key to recover to.** A contract account has no ECDSA key. Recovery would produce some address, but its equality with `payer` would be meaningless — any contract could be "recovered" to by chance 1-in-2^160, and more importantly the *contract* never signed anything.
3. **The contract itself decides.** Authorization is an *executed call* with state, not a pure arithmetic check.

Therefore: **a 65-byte `payer_data` is NOT evidence of an EOA payer.** Inferring the path from `payer_data` length is a protocol error.

This is already correctly reflected in B.1.1: `validatePayerData` emits a **warning**, never an error, for a 65-byte blob failing signature constraints, precisely because "whether `payer_data` must be an EOA signature depends on whether the payer account has code, which is contextual state unavailable here."

### 4.3 Contract `payer_data` is custom bytes, forwarded unchanged `[SPEC]`

> "`payerData` MUST contain `payer_data` unchanged. This field is interpreted by the payer contract and MAY be empty."

The SDK's obligation is to **carry the bytes through unmodified**. It must not parse, normalize, truncate, or re-encode them.

### 4.4 `willPay(PaymentContext)` performs contract authorization `[SPEC]`

```solidity
function willPay(PaymentContext calldata ctx) external returns (bool willing);
```

Selector **`0x1e0cf379`** (also the `ISponsor` ERC-165 interface ID).

Authorization succeeds **only if** all hold:
- the call succeeds,
- it returns exactly 32 bytes equal to `0x00…01` (canonical ABI `true`),
- no `SELFDESTRUCT` executes in the authorization frame or any descendant, **including a descendant that later reverts**.

Failure ⇒ invalid transaction, authorization frame rolled back, logs and refund counter discarded.

**This is out of scope for Phase 2C.2B.2.** It requires chain state (`eth_getCode`), gas accounting, and a non-static call. It belongs to a later phase.

### 4.5 `PaymentContext` field order ≠ payer digest field order `[SPEC]`

| | Field order |
| --- | --- |
| **Payer digest (RLP)** | `chain_id, sender, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit` |
| **`PaymentContext` (ABI)** | `chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData` |

The last four fields are **swapped** between the two (`gasLimit` before the fee fields in ABI; fee fields before `gasLimit` in RLP), and `PaymentContext` appends `calls` and `payerData`. These are different encoding domains (RLP vs. Solidity ABI). Copying one order into the other is a silent-failure hazard.

### 4.6 No contract payer signature format may be invented `[SPEC]`

The proposal defines **no** ECDSA format for contract payers. No digest, no `r/s/y_parity` layout, no length. Any such invention would be fabricated protocol.

---

## 5. SUMMARY OF CONFIRMED VALUES

All six published values were reproduced locally, read-only `[LOCAL-VERIFIED]`:

| Value | Published | Reproduced |
| --- | --- | --- |
| `sender_digest` | `0xbcdd6a47…69e761` | ✅ exact |
| `payer_digest` | `0xa869aff4…401143` | ✅ exact |
| `signed_transaction` | `0x53f8aa82…441eb` (173 bytes) | ✅ exact |
| `transaction_hash` | `0xc66e09ea…9607fe` | ✅ exact |
| recovered `sender` | `0x19e7e376…daff2a` | ✅ exact (checksummed) |
| recovered `payer` | `0x1563915e…115508` | ✅ exact (checksummed) |

---

## 6. SCOPE LIMITS

- This document specifies digest construction and ECDSA recovery **arithmetic**. It does not authorize signing.
- Reproducing the fixture proves the *formula* is right. It does **not** prove Atlantic Testnet accepts type `0x53`, that the deployed `SponsorRegistry` settles correctly, or that any signature is authentic for any account. `[UNVERIFIED]`
- Contract payer authorization (§4.4) is specified here for boundary clarity only and is **not** implemented in Phase 2C.2B.2.
