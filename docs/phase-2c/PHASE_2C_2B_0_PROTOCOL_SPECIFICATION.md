# PHASE 2C.2B.0 — PROTOCOL SPECIFICATION (CORRECTED)

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 2 (post-audit correction)
**Date:** 2026-12-08
**Status:** CORRECTED EVIDENCE-BASED SPECIFICATION
**Primary source:** [`PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md`](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md) — retrieved and read in full during this audit.
**Secondary source:** `docs/phase-1/NATIVE_TX_VERIFICATION.md` (read-only testnet observations)
**Supersedes:** Revision 1 of this document, which contained incorrect RLP prefixes, an incorrect PaymentContext definition, and unsafe `number` integer types.

---

## 0. EVIDENCE CLASSIFICATION LEGEND

Every claim in this document carries exactly one tag:

| Tag | Meaning |
| --- | --- |
| `[SPEC]` | Stated by the official Pharos proposal text. |
| `[SPEC-DERIVED]` | Directly computable from `[SPEC]` without new information. |
| `[OBSERVED]` | Observed on Pharos Atlantic Testnet via read-only RPC in Phase 1. |
| `[ASSUMED]` | Conservative engineering assumption; **not** protocol fact. |
| `[UNVERIFIED]` | Required behavior is unknown and cannot be established read-only. |

**Critical framing:** the proposal is marked **Draft**. `[SPEC]` means "the draft says this", **not** "Atlantic Testnet implements this". Conflating the two was the central error in Revision 1.

---

## 1. TRANSACTION TYPE AND PAYLOAD

### 1.1 Envelope form `[SPEC]`

```text
TX_TYPE ‖ rlp([14 fields])
```

* `TX_TYPE = 0x53` — the EIP-2718 type byte.
* `PAYER_AUTHORIZATION_MAGIC = 0x00` — domain-separation byte used **only** in the EOA payer digest, never in the payload.

### 1.2 The 14 fields, zero-based, official order `[SPEC]`

| Idx | Field | Protocol type | RLP representation | Mandatory | Validation |
| --- | --- | --- | --- | --- | --- |
| 0 | `chain_id` | uint64 | scalar, minimal BE | yes | `0 ≤ v ≤ 2^64-1` |
| 1 | `nonce` | uint64 | scalar, minimal BE | yes | `0 ≤ v ≤ 2^64-1`; must equal sender account nonce |
| 2 | `max_priority_fee_per_gas` | uint64 | scalar, minimal BE | yes | `≤ max_fee_per_gas` |
| 3 | `max_fee_per_gas` | uint64 | scalar, minimal BE | yes | `≥ max_priority_fee_per_gas`; `≥ base_fee_per_gas`; `≤ vault max_gasprice` at admission |
| 4 | `gas_limit` | uint64 | scalar, minimal BE | yes | must cover intrinsic gas |
| 5 | `to` | 20-byte address **or empty** | byte string, 0 or 20 bytes | yes (may be empty) | empty ⇔ contract creation |
| 6 | `value` | uint256 | scalar, minimal BE | yes | `0 ≤ v ≤ 2^256-1` |
| 7 | `data` | bytes | byte string | yes (may be empty) | — |
| 8 | `access_list` | `[[address,[storage_key,…]],…]` | nested list | yes (may be `[]`) | EIP-2930 layout |
| 9 | `payer` | 20-byte address | byte string, exactly 20 | yes | non-zero; `payer` may equal sender |
| 10 | `payer_data` | bytes | byte string | yes (may be empty) | 65 bytes iff payer has empty code |
| 11 | `y_parity` | `0 \| 1` | scalar | yes | `∈ {0,1}` — **not** 27/28 |
| 12 | `r` | uint256 | scalar, minimal BE | yes | `0 < r < n`, low-s applies to `s` |
| 13 | `s` | uint256 | scalar, minimal BE | yes | `0 < s ≤ n/2` (EIP-2 low-s) |

The payload **MUST** contain exactly 14 fields; a list with more or fewer fails the exact field-count check `[SPEC]`.

### 1.3 Field width vs. RLP length — the corrected distinction

Revision 1 wrongly printed `uint64 (8 bytes)` and `uint256 (32 bytes)` as though these were fixed RLP payload lengths. They are not.

* `uint64` / `uint256` are **numeric range constraints**.
* RLP scalars are encoded as **minimal big-endian byte strings with no leading zero bytes**; integer `0` encodes as the **empty string**.
* Therefore `nonce = 0` occupies **1 byte** on the wire (`0x80`), and `chain_id = 1337` occupies **3 bytes** (`0x820539`), not 8.

Confirmed against the official vector `[SPEC-DERIVED]`:

| Field | Value | Minimal BE payload | Encoded length |
| --- | --- | --- | --- |
| `chain_id` | 1337 | `0539` | 3 bytes |
| `nonce` | 0 | *(empty)* | 1 byte |
| `max_priority_fee_per_gas` | 1 | `01` | 1 byte |
| `max_fee_per_gas` | 10 | `0a` | 1 byte |
| `gas_limit` | 50000 | `c350` | 3 bytes |
| `to` | — (creation) | *(empty)* | 1 byte |
| `value` | 0 | *(empty)* | 1 byte |
| `data` | `6000` | `6000` | 3 bytes |
| `access_list` | `[]` | — | 1 byte |
| `payer` | 20 bytes | 20 bytes | 21 bytes |
| `payer_data` | 65 bytes | 65 bytes | 67 bytes |
| `y_parity` | 1 | `01` | 1 byte |
| `r` | 32 bytes | 32 bytes | 33 bytes |
| `s` | 32 bytes | 32 bytes | 33 bytes |
| **Σ payload** | | | **170 bytes** |

Envelope: `53` ‖ `f8 aa` ‖ 170 bytes = **173 bytes** total `[SPEC-DERIVED]`, matching the published `signed_transaction` byte-for-byte.

### 1.4 `to` is empty only for contract creation `[SPEC]`

The payload has a single top-level `to`/`value`/`data` triple. There is no call array in the envelope. The call array exists **only** inside `PaymentContext` (§4).

---

## 2. SIGNING DOMAINS

Two distinct preimages. Both begin with `TX_TYPE`. They are separated by the extra `0x00` byte.

### 2.1 Sender digest — 11 fields `[SPEC]`

```text
sender_digest = keccak256(TX_TYPE ‖ rlp([
  chain_id, nonce,
  max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
  to, value, data, access_list,
  payer, payer_data
]))
```

* Sender commits to the **entire unsigned payload**, including `payer` and `payer_data`.
* `sender` is **not a payload field**; it is recovered from `(y_parity, r, s)` over `sender_digest`.
* Recovered `sender` is the transaction origin **and** the caller of the initial EVM message. Naming a `payer` never substitutes for the caller.

Byte accounting for the official vector `[SPEC-DERIVED]`: 11-field payload = 103 bytes → `f8 67`; preimage = `53` ‖ `f8 67` ‖ 103 = **106 bytes**.

### 2.2 EOA payer digest — 6 fields `[SPEC]`

```text
payer_digest = keccak256(TX_TYPE ‖ PAYER_AUTHORIZATION_MAGIC ‖ rlp([
  chain_id, sender, nonce,
  max_priority_fee_per_gas, max_fee_per_gas, gas_limit
]))
```

* Binds **fees, gas limit, chain, sender, nonce only**.
* Does **not** bind `to`, `value`, `data`, `access_list`, `payer`.
* `payer` identity comes from signature recovery, so the digest does not repeat it.
* `sender` here is the address recovered in §2.1.

Byte accounting for the official vector `[SPEC-DERIVED]`: 6-field payload = 30 bytes → `de`; preimage = `53` `00` `de` ‖ 30 = **33 bytes**.

### 2.3 Signature validity — identical for sender and EOA payer `[SPEC]`

Both `(y_parity, r, s)` and the EOA `payer_data` signature MUST satisfy EIP-1559 constraints:

* `y_parity ∈ {0, 1}`
* `r ≠ 0`, `s ≠ 0`
* `r < n`, `s < n` where `n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141`
* `s ≤ n/2` (EIP-2 low-s)

Clients **MUST NOT** accept a signature merely because it recovers to an address `[SPEC]`.

### 2.4 Replay and authorization reuse `[SPEC]`

* There is **no payer nonce**, no expiry, and no per-authorization revocation field.
* A payer authorization is reusable against different `to`/`value`/`data`/`access_list` while its signed fields are unchanged — each alternative requires a new **sender** signature.
* Once the sender nonce is consumed, a competing transaction on that nonce cannot execute.

---

## 3. PAYER AUTHORIZATION PATHS

Authorization kind is selected **by the payer account code**, not by a payload field. The payload has no `payer_auth_kind` or `sender_auth_kind` `[SPEC]`.

### 3.1 Empty-code payer → ECDSA `[SPEC]`

```text
payer_data = r ‖ s ‖ y_parity        # 32 + 32 + 1 = 65 bytes
```

Note the byte order: **`r`, then `s`, then `y_parity`** — *not* the `v‖r‖s` ordering used by ordinary Ethereum transaction signatures. Mixing these up is a silent-failure hazard.

`payer_data` length ≠ 65 ⇒ invalid EOA authorization `[SPEC]`.

### 3.2 Non-empty-code payer → contract call `[SPEC]`

* Calldata: `willPay(PaymentContext)`, selector **`0x1e0cf379`** (also the `ISponsor` ERC-165 interface ID).
* Call is **non-static**, caller is `sender`, value `0`, depth 1.
* Authorization **succeeds only if** the call succeeds, returns exactly 32 bytes equal to `0x00…01`, and executes **no `SELFDESTRUCT`** in the frame or any descendant (including a descendant that later reverts).
* Gas allowance: `min(cap, gas remaining after intrinsic gas)` where `cap = min(G, 20_000_000)`, or `20_000_000` when `G == 0`; `G` is the block's configured max gas limit per transaction. Non-positive allowance ⇒ authorization failure.
* On failure: authorization frame state changes rolled back, logs and refund counter discarded.
* On success: writes and logs **persist even if the body later fails**; logs precede body logs; refund counters combine under one transaction cap.

### 3.3 Registry deposit-time ERC-165 probes `[SPEC]`

Applies to `lock()` / `lockFor(payer)` for **non-empty-code payers only** — not to the sponsored-transaction path:

1. `supportsInterface(0x01ffc9a7)` → `true`
2. `supportsInterface(0xffffffff)` → `false`
3. `supportsInterface(0x1e0cf379)` → `true`

Each probe is a `STATICCALL` from `SponsorRegistry`, gas limit `30_000`, canonical 32-byte ABI boolean. Any revert/OOG/malformed/unexpected result reverts the deposit. Withdrawals and claims MUST NOT depend on interface support. Clients MUST NOT add ERC-165 probes to the sponsored-transaction authorization procedure.

### 3.4 `[OBSERVED]` testnet evidence (Phase 1)

* `TargetedSponsor` `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` — UUPS proxy, 13,952 bytes, selector `0x1e0cf379` present in bytecode, ERC-165 selector `0x01ffc9a7` present.
* `FaucetSponsor` `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` — UUPS proxy, 10,816 bytes.
* `SponsorRegistry` `0x6971878d08a820dcd2ac83a879752788ade4f6c5` — UUPS proxy, 13,689 bytes, balance 2004.82 PHRS.
* All `eth_call` probes against these contracts reverted with error code 3 and empty data.

**Interpretation:** selector presence proves the function exists in bytecode. It does **not** prove the contract behaves as specified, is initialized, or will authorize anything. `[UNVERIFIED]`

---

## 4. PAYMENTCONTEXT — EIGHT FIELDS, ABI-ENCODED

### 4.1 Official Solidity definition `[SPEC]`

```solidity
struct Call {
    address to;
    uint256 value;
    bytes data;
}

struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64  nonce;
    uint64  gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    Call[]  calls;
    bytes   payerData;
}

interface ISponsor {
    function willPay(PaymentContext calldata ctx) external returns (bool willing);
}
```

Exactly **eight** top-level fields, in that order.

### 4.2 Encoding domain — ABI, **not** RLP

Revision 1 proposed `encodePaymentContext()` as an RLP encoder. **That was wrong.** `PaymentContext` is a Solidity `calldata` struct passed to a contract function; its on-chain encoding is **Solidity ABI encoding** of the function call (`selector ‖ abi.encode(ctx)`), with dynamic-offset/tail semantics for `Call[]` and `bytes`. It is never RLP-encoded, and it is never placed in the transaction payload.

Three encoding domains must never be conflated:

| Domain | Purpose | Encoding |
| --- | --- | --- |
| A. Transaction RLP | 14-field payload; sender preimage (11 fields); EOA payer preimage (6 fields) | RLP over `TX_TYPE ‖ …` |
| B. `willPay` calldata | Contract-payer authorization call | Solidity ABI, selector `0x1e0cf379` |
| C. `PaymentContext` mapping | Derivation of the struct from the transaction | Plain value projection, no encoding |

### 4.3 Transaction → PaymentContext mapping `[SPEC]`

| `PaymentContext` field | Source | Transformation |
| --- | --- | --- |
| `chainId` | field 0 `chain_id` | direct |
| `sender` | **recovered** from sender signature | address recovered over `sender_digest` |
| `nonce` | field 1 `nonce` | direct |
| `gasLimit` | field 4 `gas_limit` | direct |
| `maxFeePerGas` | field 3 `max_fee_per_gas` | direct |
| `maxPriorityFeePerGas` | field 2 `max_priority_fee_per_gas` | direct |
| `calls` | fields 5, 6, 7 | **exactly one** `Call { to, value, data }` |
| `payerData` | field 10 `payer_data` | unchanged; MAY be empty |

**Contract creation:** envelope `to` is the empty byte string ⇒ `Call.to` is the **zero address** `0x0000000000000000000000000000000000000000` `[SPEC]`. The envelope stays empty; only the struct substitutes zero.

**`calls` length is exactly 1** `[SPEC]`. There is no multi-call batching in this transaction type.

### 4.4 Revision-1 `PaymentContext` is void

The interface previously published (`payer`, `gasPrice`, `callValue?`, `callData`, `nonce?`) **does not exist** in the protocol. It is retained nowhere. Note that `src/types.ts` currently exports this incorrect shape and `src/guard.ts`/`src/lens.ts` consume it; see §8.

---

## 5. VALIDITY, GAS ACCOUNTING, SETTLEMENT

### 5.1 Fee formula `[SPEC]` — exact

```text
priority_fee_per_gas = min(max_priority_fee_per_gas, max_fee_per_gas - base_fee_per_gas)
effective_gas_price  = base_fee_per_gas + priority_fee_per_gas
```

Revision 1 called this "unverified" and proposed guessing between the two fields. The proposal states it exactly. It is `[SPEC]`.

### 5.2 Invalid transaction `[SPEC]`

A transaction failing a **funding check** or **payer authorization** is **invalid** and MUST NOT be included in a valid block. Validation MUST NOT commit:

* state changes
* logs
* refunds
* nonce increments
* fee charges

⇒ **no canonical receipt**, **no fee**, **no nonce increment**, **no body execution**.

Revision 1's conservative assumption "sponsor denial = reverted with full gas charged" was **pessimistic and incorrect**. The correct model is *invalid ⇒ nothing happens*, which is materially safer for the sender.

### 5.3 Accepted transaction whose body reverts `[SPEC]`

* sender nonce increment **persists**
* payer owes `gas_used × effective_gas_price`
* applicable refunds reduce `gas_used`
* the body's `value` transfer **reverts**
* for a contract payer, accepted authorization effects are **outside** the body's rollback boundary

### 5.4 `gas_limit` is not always fully charged `[SPEC]`

Fees are `gas_used × effective_gas_price` where `gas_used` is post-refund. `gas_limit` is a ceiling that must cover intrinsic gas; unused gas is never charged. Revision 1's "full gas charged" assumption is wrong in both directions and is withdrawn.

Intrinsic gas includes `payer_data` at normal calldata byte rates. Contract-payer authorization additionally consumes gas from this transaction.

### 5.5 No prepayment `[SPEC]`

Neither ordinary balance is pre-debited `gas_limit × max_fee_per_gas`. There is no gas refund credited to an ordinary account. When `payer == sender`, vault and ordinary balance remain **separate** funding sources; there is no combined `gas_limit × max_fee + value` check.

### 5.6 Funding eligibility and water level `[SPEC]`

Let `M` = max tx count per block, `G` = max gas limit per tx, `P` = vault `max_gasprice`:

```text
W = min(M * G * P, 2^256 - 1)        # computed without intermediate overflow
```

Vault MUST have `withdraw_pending_amount == 0` and `lock_balance >= W`. A zero `M` or `G` makes the transaction invalid. Admission requires `max_fee_per_gas <= P` (latest committed vault). Validation for block `N` reads the vault at `N-1` and requires `effective_gas_price <= P`. Top-ups/`max_gasprice` increases in block `N` take effect from `N+1`.

Admission also requires the **sender's ordinary balance** to cover `value`. Funding checks reserve nothing per transaction.

### 5.7 Block-level settlement `[SPEC]`

Per `payer` in block `N`: `owed` = sum of fee obligations, `L_prev` = locked balance at `N-1`, `L_final` = locked balance after the block's writes but before settlement.

```text
charged = min(owed, L_prev, L_final)
new locked balance = L_final - charged
```

If `charged < owed`, the shortfall does **not** reject or roll back the block, is **not** retried, and is **not** charged to the sender. Settlement does not revise receipts or priority fees. Priority component = `gas_used × priority_fee_per_gas`; base-fee component is excluded from the block author's tip.

Official settlement vectors `[SPEC]`: `(L_prev, L_final, owed) = (1000, 0, 300) → charged = 0`; `(500, 500, 500) → charged = 500`.

### 5.8 Sender account code constraint `[SPEC]`

The sender account MUST have **empty code or delegation code**. Ordinary contract senders are not valid sponsored-transaction senders.

---

## 6. RECEIPT `[SPEC]`

```text
0x53 ‖ rlp([status, cumulative_gas_used, logs_bloom, logs])
```

* Payload is **identical to an EIP-1559 (`0x02`) receipt payload** — four fields, no sponsorship-specific fields.
* **`payer` is NOT in the receipt.** A consumer needing the payer reads it from the **transaction body** (`payer`, field 9).
* The receipts root changes only through the envelope type byte.

Revision 1 listed receipt format and payer attribution as unknown/Medium risk. Both are specified.

---

## 7. ACCESS LIST `[SPEC]`

```text
access_list = [[address, [storage_key, …]], …]
```

Uses the existing EIP-2930 typed-transaction layout; the proposal states fields "retain their corresponding RLP scalar encodings" and `to`, `data`, `access_list` "use the existing typed-transaction layouts". Empty list `[]` is valid and encodes to `0xc0`.

Whether Atlantic processes access lists (and whether they reduce fees) is `[UNVERIFIED]` empirically, but the *structure* is specified.

---

## 8. CHAIN ID AND NONCE

* `chain_id` is a payload field (field 0), included in **both** signing preimages ⇒ replay protection across chains `[SPEC]`.
* Pharos Atlantic chain ID `688689` `[OBSERVED]`; must equal `eth_chainId`.
* `nonce` is the **sender's** account nonce, must equal it at validation `[SPEC]`.
* There is **no payer nonce** and **no payer nonce increment** `[SPEC]`.
* Transactions from different senders do not share a payer nonce sequence; same-sender transactions remain ordered by that sender's nonce.

---

## 9. OFFICIAL TEST VECTOR — VERIFIED

Source: proposal §"Test Cases". Reproduced **verbatim**; no byte was altered.

```text
chain_id = 1337
nonce = 0
max_priority_fee_per_gas = 1
max_fee_per_gas = 10
gas_limit = 50000
to = 0x                       # contract creation
value = 0
data = 0x6000
access_list = []
sender = 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a
payer  = 0x1563915e194d8cfba1943570603f7606a3115508
payer_digest = 0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143
payer_data   = 0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00
sender_digest = 0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761
signed_transaction = 0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb
transaction_hash = 0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe
```

### 9.1 Independent verification performed during this audit `[SPEC-DERIVED]`

Verified locally with read-only computation (no signing, no network, no state change):

| Check | Result |
| --- | --- |
| RLP decodes to exactly 14 fields | ✅ |
| Re-encoding the decoded list reproduces the payload byte-for-byte | ✅ |
| `keccak256(0x53 ‖ rlp(fields 0..10))` = published `sender_digest` | ✅ exact match |
| `keccak256(0x53 ‖ 0x00 ‖ rlp([chain, sender, nonce, maxPrio, maxFee, gasLimit]))` = published `payer_digest` | ✅ exact match |
| `keccak256(signed_transaction)` = published `transaction_hash` | ✅ exact match |
| Recovery over `sender_digest` yields `0x19e7…ff2a` | ✅ |
| Recovery over `payer_digest` from `payer_data[0:32]‖[32:64]‖[64]` yields `0x1563…5508` | ✅ |
| `payer_data` is exactly 65 bytes, `y_parity = 0x00` | ✅ |
| All four signature components satisfy `0 < v < n` and `s ≤ n/2` | ✅ |
| Envelope length 173 bytes, payload 170, prefix `f8 aa` | ✅ |

**Scope limit:** this vector verifies *encoding, digest construction, and EOA signature recovery*. It does **not** assert successful execution, nor that Atlantic Testnet accepts type `0x53`. `[UNVERIFIED]`

---

## 10. CONFIRMED vs. ASSUMED — SUMMARY

### Specified by the proposal (`[SPEC]`)
Payload layout and order; 14-field exact count; minimal-BE scalar encoding; both signing domains and their field sets; EOA `payer_data` layout `r‖s‖y_parity`; signature constraints incl. low-s; authorization-kind selection by account code; `willPay` selector, semantics, gas cap, return encoding, SELFDESTRUCT ban, rollback rules; registry ERC-165 probes; fee formula; invalid-vs-reverted accounting; no prepayment; water level; block-level settlement; receipt shape and payer absence; access-list layout; no payer nonce.

### Observed on Atlantic (`[OBSERVED]`)
Chain ID 688689; the three contract addresses and code sizes; selector presence; registry funded 2004.82 PHRS; registry calls reverting with code 3.

### Assumed (`[ASSUMED]`)
Only where a client must act before empirical confirmation: that Atlantic RPC accepts EIP-2718 type `0x53`; that Atlantic implements this draft faithfully; that the deployed registry enforces the documented vault preconditions.

### Unverified (`[UNVERIFIED]`)
Atlantic RPC acceptance of `0x53`; actual deployed sponsor authorization behavior; actual registry vault state and settlement behavior; `M`/`G`/`P` chain-config values; contract-payer `payer_data` format expected by `TargetedSponsor`; whether access lists are processed.

---

## 11. IMPLEMENTATION-RELEVANT HAZARDS

1. **Integer 0 is the empty byte string.** `0x00` as a byte string is *not* integer 0. A serializer that passes `0x00` through produces `0x00`, not `0x80` — a 1-byte protocol violation that still "looks" like hex.
2. **`payer_data` order is `r‖s‖y_parity`**, unlike ordinary `v‖r‖s`.
3. **`y_parity` is 0/1**, not 27/28.
4. **`PaymentContext` is ABI-encoded**, never RLP-encoded.
5. **Contract creation substitutes the zero address** only inside `PaymentContext.calls[0].to`; the envelope field stays empty.
6. **Do not append a `0x00` magic byte to the sender preimage.** The magic byte belongs to the payer domain only.
7. **Low-s and `r,s < n` must be checked explicitly**; recovery success is insufficient.
