# PHASE 2C.2B.1 — IMPLEMENTATION SPECIFICATION (CORRECTED)

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 2 (post-audit correction)
**Date:** 2026-12-08
**Status:** CONTINUATION-READY BLUEPRINT — corrected, fixture-verified
**Primary source:** [`PharosNetwork/pharos-proposal/proposals/sponsored_transaction.md`](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md)
**Supersedes:** Revision 1, which contained **incorrect RLP prefix constants**, an **incorrect `PaymentContext` encoding domain** (RLP instead of ABI), **`number` types for uint64 fields**, a **fabricated test vector**, and a **needless dependency**.

**Implementation is NOT authorised by this document.** This is a specification only.

---

## 0. WHAT CHANGED FROM REVISION 1

| # | Rev-1 defect | Rev-2 correction |
| --- | --- | --- |
| 1 | Byte-string prefix given as `0xc0` | `0x80` (short) / `0xb7` (long) |
| 2 | List prefix given as `0xc0` for both cases | `0xc0` (short) / `0xf7` (long) |
| 3 | `uint64` documented as "8 bytes", `uint256` as "32 bytes" | Range constraints only; RLP is minimal big-endian |
| 4 | `PaymentContext` to be RLP-encoded | **ABI-encoded** (Solidity calldata); never RLP |
| 5 | `chainId`/`nonce` typed `number` | **`bigint`** |
| 6 | Field indices `0–13` with contradictory `(0-7)`…`(13-20)` comments | Clean zero-based `0–13` only |
| 7 | "Example 1" with invented bytes presented as fixture | **Official chain-1337 vector**, byte-verified |
| 8 | Recommends installing `rlp` | **No dependency** — viem suffices |
| 9 | `SponsoredTransactionBuilder` name collides with Phase 2A | **`NativeSponsoredTransactionBuilder`** |
| 10 | `call-encoder.ts` confuses envelope `to/value/data` with `Call[]` | Envelope is flat; `Call[]` exists only in `PaymentContext` |

---

## PART 1 — VERIFIED PROTOCOL CONTRACT

### 1.1 Envelope `[SPEC]`

```text
TX_TYPE ‖ rlp([14 fields])          TX_TYPE = 0x53
```

### 1.2 Field table — zero-based, official order `[SPEC]`

| Idx | Field | Type | RLP representation | Mandatory | Validation | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `chain_id` | uint64 | minimal-BE scalar | yes | `0 ≤ v ≤ 2^64-1` | payload list | SPEC |
| 1 | `nonce` | uint64 | minimal-BE scalar | yes | `0 ≤ v ≤ 2^64-1` | payload list | SPEC |
| 2 | `max_priority_fee_per_gas` | uint64 | minimal-BE scalar | yes | `≤ max_fee_per_gas` | payload list | SPEC |
| 3 | `max_fee_per_gas` | uint64 | minimal-BE scalar | yes | `≥ max_priority_fee_per_gas` | payload list | SPEC |
| 4 | `gas_limit` | uint64 | minimal-BE scalar | yes | covers intrinsic gas | payload list | SPEC |
| 5 | `to` | address \| empty | 0 or 20 bytes | yes | empty ⇔ creation | payload list | SPEC |
| 6 | `value` | uint256 | minimal-BE scalar | yes | `0 ≤ v ≤ 2^256-1` | payload list | SPEC |
| 7 | `data` | bytes | byte string | yes | may be empty | payload list | SPEC |
| 8 | `access_list` | nested list | `[[addr,[key…]]…]` | yes | may be `[]` | payload list | SPEC |
| 9 | `payer` | address | exactly 20 bytes | yes | non-zero | payload list | SPEC |
| 10 | `payer_data` | bytes | byte string | yes | 65 bytes iff empty-code payer | payload list | SPEC |
| 11 | `y_parity` | `0\|1` | scalar | yes | `∈{0,1}` | payload list | SPEC |
| 12 | `r` | uint256 | minimal-BE scalar | yes | `0 < r < n` | payload list | SPEC |
| 13 | `s` | uint256 | minimal-BE scalar | yes | `0 < s ≤ n/2` | payload list | SPEC |

Exactly 14 fields. Fewer or more ⇒ invalid `[SPEC]`.

**`uint64`/`uint256` denote numeric ranges, never fixed RLP widths.** Integer `0` ⇒ empty byte string ⇒ `0x80`.

### 1.3 `PaymentContext` — eight fields `[SPEC]`

```solidity
struct Call { address to; uint256 value; bytes data; }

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
```

### 1.4 Transaction → PaymentContext mapping `[SPEC]`

| `PaymentContext` | Source | Rule |
| --- | --- | --- |
| `chainId` | idx 0 | direct |
| `sender` | **recovered** from sender signature | not a payload field |
| `nonce` | idx 1 | direct |
| `gasLimit` | idx 4 | direct |
| `maxFeePerGas` | idx 3 | direct |
| `maxPriorityFeePerGas` | idx 2 | direct |
| `calls` | idx 5,6,7 | **exactly one** `Call` |
| `payerData` | idx 10 | unchanged; MAY be empty |

Contract creation: envelope `to` empty ⇒ `Call.to` = **zero address**.

### 1.5 Sender signature placement `[SPEC]`

Indices 11–13 (`y_parity`, `r`, `s`) are the sender's ECDSA signature. `sender` is **recovered**, never stored.

`sender_digest = keccak256(0x53 ‖ rlp(fields 0..10))` — 11 fields, 106 bytes preimage for the official vector.

### 1.6 Payer authorization placement `[SPEC]`

* **Empty-code payer:** authorization lives entirely inside `payer_data` (idx 10) as `r ‖ s ‖ y_parity` (65 bytes).
* **Non-empty-code payer:** `payer_data` is opaque contract data; authorization happens via `willPay(PaymentContext)` selector `0x1e0cf379`.

`payer_digest = keccak256(0x53 ‖ 0x00 ‖ rlp([chain_id, sender, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit]))` — 6 fields, 33 bytes preimage for the official vector.

### 1.7 Chain ID and nonce encoding `[SPEC]`

Both are minimal-BE RLP scalars, both inside **both** signing preimages. `nonce` is the sender's account nonce; no payer nonce exists.

---

## PART 2 — TYPESCRIPT TYPE DEFINITIONS

Semantic type separation is mandatory. Five distinct kinds, never interchangeable.

```typescript
import type { Address, Hex } from 'viem';

// ─── Semantic aliases ────────────────────────────────────────────────
/** 20-byte account address, 0x-prefixed, 40 hex chars. */
export type EthAddress = Address;
/** Arbitrary-length raw bytes, 0x-prefixed, even-length hex. */
export type RawBytes = Hex;
/** RLP-encoded bytes produced by the serializer. */
export type RlpEncodedBytes = Hex;
/** keccak256 digest, exactly 32 bytes. */
export type Digest32 = Hex;

/** 0 | 1 — EIP-2718 y-parity, never 27/28. */
export type YParity = 0 | 1;

// ─── Numeric bounds ──────────────────────────────────────────────────
export const UINT64_MAX = (1n << 64n) - 1n;
export const UINT256_MAX = (1n << 256n) - 1n;
/** secp256k1 curve order n. */
export const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** EIP-2 low-s ceiling = floor(n / 2). */
export const SECP256K1_HALF_N = SECP256K1_N / 2n;

// ─── EIP-2930 ────────────────────────────────────────────────────────
export interface AccessListItem {
  readonly address: EthAddress;
  readonly storageKeys: readonly RawBytes[]; // each exactly 32 bytes
}

// ─── Envelope ────────────────────────────────────────────────────────
/** Unsigned portion of the 0x53 payload: fields 0..10. */
export interface NativeSponsoredTransactionUnsigned {
  readonly chainId: bigint;                 // uint64
  readonly nonce: bigint;                   // uint64
  readonly maxPriorityFeePerGas: bigint;    // uint64
  readonly maxFeePerGas: bigint;            // uint64
  readonly gasLimit: bigint;                // uint64
  readonly to: EthAddress | null;           // null ⇒ contract creation
  readonly value: bigint;                   // uint256
  readonly data: RawBytes;
  readonly accessList: readonly AccessListItem[];
  readonly payer: EthAddress;               // non-zero
  readonly payerData: RawBytes;
}

/** Sender signature components: fields 11..13. */
export interface SenderSignature {
  readonly yParity: YParity;
  readonly r: RawBytes;                     // 32 bytes
  readonly s: RawBytes;                     // 32 bytes
}

/** Complete signed envelope: fields 0..13. */
export interface NativeSponsoredTransaction
  extends NativeSponsoredTransactionUnsigned {
  readonly senderSignature: SenderSignature;
}

// ─── PaymentContext (ABI domain, NOT RLP) ────────────────────────────
export interface SponsoredCall {
  readonly to: EthAddress;                  // zero address for creation
  readonly value: bigint;                   // uint256
  readonly data: RawBytes;
}

export interface PaymentContext {
  readonly chainId: bigint;                 // uint256 in Solidity
  readonly sender: EthAddress;              // recovered
  readonly nonce: bigint;                   // uint64
  readonly gasLimit: bigint;                // uint64
  readonly maxFeePerGas: bigint;            // uint256
  readonly maxPriorityFeePerGas: bigint;    // uint256
  readonly calls: readonly SponsoredCall[]; // exactly 1
  readonly payerData: RawBytes;
}

// ─── Serialization I/O ───────────────────────────────────────────────
export interface SerializationInput {
  readonly transaction: NativeSponsoredTransaction;
}

export interface SerializationOutput {
  /** `0x53 ‖ rlp(14 fields)` */
  readonly serialized: RlpEncodedBytes;
  /** keccak256(serialized) */
  readonly transactionHash: Digest32;
  /** Byte length of `serialized`. */
  readonly byteLength: number;
}

// ─── Errors ──────────────────────────────────────────────────────────
export type ValidationSeverity = 'error' | 'warning';

export interface ValidationError {
  readonly code: string;
  readonly field: string;         // e.g. 'nonce', 'senderSignature.r'
  readonly message: string;
  readonly severity: ValidationSeverity;
  readonly actual?: unknown;      // never secrets
}

export class SerializationError extends Error {
  constructor(
    readonly operation: string,
    readonly reason: string,
    readonly cause?: unknown,
  ) {
    super(`${operation}: ${reason}`);
    this.name = 'SerializationError';
  }
}
```

**Rules:**
* **Every** protocol integer is `bigint`. No `number` for uint64/uint256 — JS `number` loses precision above 2^53.
* `to: null` means contract creation. Never `undefined`, never `''`.
* `YParity` is a literal union, so `27` is a compile error.
* All interfaces are `readonly`.

---

## PART 3 — MODULE ARCHITECTURE

```
src/application/native-sponsored-transaction/
├── index.ts                    # public exports only
├── protocol.ts                 # types + constants (no logic)
├── validation.ts               # STATIC validation only
├── encoding/
│   ├── rlp-primitives.ts       # bigint/bytes/list RLP — no tx knowledge
│   └── envelope.ts             # 14-field 0x53 serialization
└── native-sponsored-transaction.ts  # builder orchestration
```

Plus tests:
```
src/application/native-sponsored-transaction/
├── rlp-primitives.test.ts
├── validation.test.ts
└── envelope.test.ts
```

### 3.1 Responsibilities

| File | Single responsibility | Exports | Must NOT |
| --- | --- | --- | --- |
| `protocol.ts` | Type declarations + numeric constants | all interfaces, `UINT64_MAX`, `UINT256_MAX`, `SECP256K1_N`, `SECP256K1_HALF_N`, `TX_TYPE` | contain any function with behaviour |
| `validation.ts` | **Static** field validation against protocol constraints | `validateNativeSponsoredTransaction`, `validateUnsigned`, `validateSenderSignature`, `validateAccessList`, `validatePayerData` | touch RPC, chain state, block context, or signing |
| `encoding/rlp-primitives.ts` | RLP primitives only | `encodeInteger(bigint)`, `encodeBytes(RawBytes)`, `encodeList(items)`, `toMinimalBytes(bigint)` | know anything about transactions or `PaymentContext` |
| `encoding/envelope.ts` | 14-field 0x53 envelope | `serializeNativeSponsoredTransaction`, `calculateTransactionHash`, `encodeUnsignedFields` | validate policy, sign, or broadcast |
| `native-sponsored-transaction.ts` | Fluent builder orchestration | `NativeSponsoredTransactionBuilder` | duplicate RLP or validation logic |
| `index.ts` | Public surface | re-exports | contain logic |

### 3.2 Deliberate non-modules (removed from Rev 1)

| Rev-1 module | Verdict |
| --- | --- |
| `call-encoder.ts` | **Removed.** The envelope is flat (`to`/`value`/`data`); there is no call array to encode. `Call` exists only inside `PaymentContext`, which is ABI-encoded. Keeping this file would have institutionalised the Rev-1 confusion. |
| `payment-context-encoder.ts` | **Removed from 2C.2B.1.** Wrong encoding domain (RLP vs ABI). ABI calldata encoding is deferred to **2C.2B.2** as `encoding/payment-context-abi.ts` — correctly named, correctly scoped. |
| `sponsored-transaction.ts` | **Renamed** `native-sponsored-transaction.ts`, class `NativeSponsoredTransactionBuilder`, to avoid collision with the Phase 2A `SponsoredTransactionBuilder`. |

### 3.3 Public API (`index.ts`)

```typescript
export type {
  EthAddress, RawBytes, RlpEncodedBytes, Digest32, YParity,
  AccessListItem, NativeSponsoredTransactionUnsigned, SenderSignature,
  NativeSponsoredTransaction, SponsoredCall, PaymentContext,
  SerializationInput, SerializationOutput, ValidationError,
} from './protocol.js';
export { UINT64_MAX, UINT256_MAX, SECP256K1_N, SECP256K1_HALF_N, TX_TYPE } from './protocol.js';
export { SerializationError } from './protocol.js';

export {
  validateNativeSponsoredTransaction, validateUnsigned,
  validateSenderSignature, validateAccessList, validatePayerData,
} from './validation.js';

export {
  encodeInteger, encodeBytes, encodeList, toMinimalBytes,
} from './encoding/rlp-primitives.js';

export {
  serializeNativeSponsoredTransaction, calculateTransactionHash,
  encodeUnsignedFields,
} from './encoding/envelope.js';

export { NativeSponsoredTransactionBuilder } from './native-sponsored-transaction.js';
```

**No broadcast function is exported. No signing function is exported.**

---

## PART 4 — RLP ENCODING SPECIFICATION

### 4.1 Correct prefixes (Rev 1 was wrong)

| Input | Prefix | Notes |
| --- | --- | --- |
| single byte `0x00–0x7f` | the byte itself | 1 byte total |
| empty byte string | `0x80` | |
| short string, payload 1–55 | `0x80 + len` (`0x81–0xb7`) | |
| long string, payload ≥ 56 | `0xb7 + lenOfLen`, then length | |
| empty list | `0xc0` | |
| short list, payload 1–55 | `0xc0 + len` (`0xc1–0xf7`) | |
| long list, payload ≥ 56 | `0xf7 + lenOfLen`, then length | |

**Rev-1 errors corrected:** byte strings are **not** `0xc0`-prefixed (that is lists); lists are **not** `0xc0` for both cases (that is short-only).

### 4.2 Integer encoding

```text
toMinimalBytes(0n)      -> 0x            (empty)
toMinimalBytes(1n)      -> 0x01
toMinimalBytes(127n)    -> 0x7f
toMinimalBytes(128n)    -> 0x80
toMinimalBytes(256n)    -> 0x0100
toMinimalBytes(uint64max) -> 0xffffffffffffffff
```

Algorithm: `0n ⇒ empty`; otherwise `n.toString(16)`, left-pad to even length, prefix `0x`. **Never** left-pad to a fixed width.

Then `encodeInteger(n) = encodeBytes(toMinimalBytes(n))`.

**Decoding (strict):** reject a non-empty integer whose first byte is `0x00` (leading zero); reject integer `0` encoded as anything other than the empty string.

### 4.3 Verified primitive fixtures

Computed during this audit with viem (read-only). These are **independently derivable by hand** from §4.1.

**Integers**

| Input | Minimal bytes | RLP |
| --- | --- | --- |
| `0n` | *(empty)* | `0x80` |
| `1n` | `01` | `0x01` |
| `127n` | `7f` | `0x7f` |
| `128n` | `80` | `0x8180` |
| `255n` | `ff` | `0x81ff` |
| `256n` | `0100` | `0x820100` |
| `1337n` | `0539` | `0x820539` |
| `50000n` | `c350` | `0x82c350` |
| `2^64-1` | `ffffffffffffffff` | `0x88ffffffffffffffff` |
| `2^256-1` | 32×`ff` | `0xa0` + 32×`ff` |

**Byte strings**

| Input | RLP | Total bytes |
| --- | --- | --- |
| `0x` | `0x80` | 1 |
| `0x01` | `0x01` | 1 |
| 54 bytes | `0xb6…` | 55 |
| 55 bytes | `0xb7…` | 56 |
| 56 bytes | `0xb838…` | 58 |
| 65 bytes (`payer_data`) | `0xb841…` | 67 |

**Lists** (payload length = sum of *encoded* item lengths)

| Input | RLP | Total |
| --- | --- | --- |
| `[]` | `0xc0` | 1 |
| `['0x01']` | `0xc101` | 2 |
| 55 × `0x01` (payload 55) | `0xf7` + 55×`01` | 56 |
| 56 × `0x01` (payload 56) | `0xf838` + 56×`01` | 58 |
| one 54-byte string (payload 55) | `0xf7b6…` | 56 |
| one 55-byte string (payload 56) | `0xf838b7…` | 58 |

**Nested**

| Input | RLP | Derivation |
| --- | --- | --- |
| `[[0x01],[0x02]]` | `0xc4c101c102` | `c101`(2)+`c102`(2)=4 ⇒ `c4` |
| `[[[0x01]]]` | `0xc3c2c101` | `c101`⇒`c2c101`(3) ⇒ `c3` |
| `[[addr,[key32]]]` | `0xf838f794⟨20⟩e1a0⟨32⟩` | key `a0+32`=33; keys-list `e1+33`=34; entry `94+20`+34=55 ⇒ `f7`; outer `f8 38` |

### 4.4 Non-minimal integer encodings — must be rejected

| Bytes | Decodes as | Verdict |
| --- | --- | --- |
| `0x8100` | non-canonical (viem throws `RlpNonCanonicalError`) | **invalid integer** |
| `0x8101` | non-canonical (viem throws) | **invalid integer** |
| `0x820001` | `0x0001` (valid *string*, leading zero) | **invalid integer** |

A strict integer decoder must reject all three. Note `0x820001` decodes without error at the *string* level — so integer-level checks are mandatory and cannot be delegated to the RLP library alone.

### 4.5 Envelope encoding algorithm

```text
encodeUnsignedFields(tx) = encodeList([
  encodeInteger(tx.chainId),
  encodeInteger(tx.nonce),
  encodeInteger(tx.maxPriorityFeePerGas),
  encodeInteger(tx.maxFeePerGas),
  encodeInteger(tx.gasLimit),
  encodeBytes(tx.to ?? '0x'),
  encodeInteger(tx.value),
  encodeBytes(tx.data),
  encodeList(tx.accessList.map(encodeAccessListEntry)),
  encodeBytes(tx.payer),
  encodeBytes(tx.payerData),
])

serialize(tx) = concatHex([
  '0x53',
  encodeList([
    ...11 unsigned fields,
    encodeInteger(BigInt(tx.senderSignature.yParity)),
    encodeInteger(tx.senderSignature.r),
    encodeInteger(tx.senderSignature.s),
  ]),
])

transactionHash = keccak256(serialize(tx))
```

`encodeAccessListEntry({address, storageKeys}) = encodeList([encodeBytes(address), encodeList(storageKeys.map(encodeBytes))])`

**Critical:** the transaction hash is `keccak256` over the **complete signed** envelope (all 14 fields), *not* over the unsigned 11.

### 4.6 RLP vs. outer envelope — an explicit distinction

RLP encodes the **14-field list**. The `0x53` type byte is **not** RLP — it is an EIP-2718 outer envelope byte prefixed to the RLP output. RLP itself never emits `0x53` as a list prefix (list prefixes are `0xc0–0xff`).

Corollary: `rlp_decode(bytes)` cannot parse a full envelope. Strip the type byte first.

---

## PART 5 — INDEPENDENT TEST FIXTURES

### 5.1 The official vector is the primary oracle `[SPEC]`

Mandatory. Reproduced verbatim from the proposal; **no byte may be altered**.

```text
chain_id = 1337
nonce = 0
max_priority_fee_per_gas = 1
max_fee_per_gas = 10
gas_limit = 50000
to = 0x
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

**Independence argument:** these values were published by the proposal authors, not produced by RAKSA code. They are an external oracle. During this audit all five published values were reproduced **exactly** from first principles using only viem primitives — confirming both the fixtures and the derivation method.

**Scope limit — state this in the test file:** the vector verifies *encoding, digest construction, and EOA signature recovery*. It does **not** verify successful network execution, nor Atlantic conformance.

### 5.2 Fixture A — envelope byte layout (hand-derivable)

Derivation: field encodings from §4.3 summed to 170 bytes ⇒ long list ⇒ `f8 aa`.

| Segment | Bytes |
| --- | --- |
| type | `53` |
| list header | `f8 aa` |
| chain_id | `82 0539` |
| nonce (0) | `80` |
| max_priority | `01` |
| max_fee | `0a` |
| gas_limit | `82 c350` |
| to (empty) | `80` |
| value (0) | `80` |
| data | `82 6000` |
| access_list | `c0` |
| payer | `94 1563915e194d8cfba1943570603f7606a3115508` |
| payer_data | `b8 41` + 65 bytes |
| y_parity | `01` |
| r | `a0` + 32 bytes |
| s | `a0` + 32 bytes |
| **total** | **173** |

Every byte is independently checkable by hand. No implementation output is required to derive it.

### 5.3 Fixture B — integer zero is the empty string (regression guard for R-1)

```text
encodeInteger(0n) === '0x80'
encodeInteger(0n) !== '0x00'        // ← the trap
toMinimalBytes(0n) === '0x'
```

**Verified experimentally:** viem's `toRlp('0x00')` returns `0x00`, while `toRlp('0x')` returns `0x80`. An implementation that passes a `0x00` byte string for integer zero produces a 1-byte protocol violation. This fixture must exist and must fail if anyone "simplifies" the conversion away.

### 5.4 Fixture C — `payer_data` field ordering (regression guard for R-2)

```text
payer_data = r ‖ s ‖ y_parity        // 32 + 32 + 1 = 65
payer_data[0..32]  === r
payer_data[32..64] === s
payer_data[64]     === yParity       // 0x00 or 0x01
```

Assert recovery over `payer_digest` with this split yields the official `payer` `0x1563…5508`, and that a `v‖r‖s` split yields a different (wrong) address. The negative case is what proves ordering.

### 5.5 Required test cases

**RLP primitives** — integers `0, 1, 127, 128, 255, 256, 1337, 50000, 2^64-1, 2^256-1`; strings empty/1/54/55/56/65 bytes; lists empty/1-item/55-payload/56-payload; nested 2-deep and 3-deep; access-list entry; rejection of `0x8100`, `0x8101`, `0x820001` as integers.

**Validation (static)** — each rule in §7.1 with one positive and one negative case.

**Envelope** — official vector round-trip; byte-length 173; prefix `53 f8 aa`; `transactionHash` equals official; determinism (two calls, identical output); contract-creation `to: null` ⇒ `80`; non-zero `to` ⇒ `94…`; `accessList: []` ⇒ `c0`.

**Error paths** — 13-field and 15-field lists rejected; `payer = 0x0` rejected; `r = 0` / `s = 0` rejected; `s > n/2` rejected; `yParity: 27` rejected at the type level.

### 5.6 Anti-pattern to avoid

A test that only encodes then decodes with the same function proves **internal consistency only**. It cannot detect a wrong prefix table, because encode and decode share the same error. Every fixture must carry an expected byte string derived independently — by hand from §4.1, or from the official proposal.

---

## PART 6 — DEPENDENCY DECISION (REVISED)

### 6.1 Decision: add NO dependency

Revision 1 recommended installing `rlp@^3`. **This audit found that unnecessary and it is withdrawn.**

`viem@^2.0.0` is already a production dependency and exports everything required:

| Need | viem export | Verified in this audit |
| --- | --- | --- |
| RLP encode | `toRlp` | ✅ |
| RLP decode | `fromRlp` | ✅ |
| keccak256 | `keccak256` | ✅ |
| concat bytes | `concatHex` | ✅ |
| signature recovery | `recoverAddress`, `serializeSignature` | ✅ |
| address validation | `getAddress` | ✅ |

The official vector was reproduced **exactly** using only these. `viem`'s decoder also enforces canonical RLP (`RlpNonCanonicalError`), which is a security benefit.

### 6.2 Rationale

* **No lockfile change** — removes a supply-chain delta from the audit.
* **No duplication** — two RLP libraries in one codebase is a correctness hazard.
* **Provenance already established** — viem is already trusted and pinned by the existing project.
* Custom hand-rolled RLP is **explicitly discouraged**: Fixture B shows how easily the zero-encoding rule is broken.

### 6.3 Caveat

`viem` treats its input as byte strings, not integers. `toRlp('0x00') === '0x00'`. Therefore `encodeInteger` **must** convert `bigint → minimal bytes` first. viem supplies the RLP framing; RAKSA supplies the integer semantics. This split must be explicit in `rlp-primitives.ts`.

---

## PART 7 — VALIDATION BOUNDARY

### 7.1 Static validation — in scope for 2C.2B.1

Pure functions over inputs. **No I/O, no chain state.**

| Check | Rule |
| --- | --- |
| Integer ranges | `chainId`, `nonce`, `maxPriorityFeePerGas`, `maxFeePerGas`, `gasLimit` ∈ `[0, 2^64-1]` |
| `value` range | `[0, 2^256-1]` |
| Fee ordering | `maxFeePerGas >= maxPriorityFeePerGas` |
| `gasLimit` | `> 0` |
| Address shape | `to` (if not null), `payer` are 20-byte hex |
| `payer` non-zero | `payer !== 0x000…000` |
| `to` encoding | `null` ⇒ empty bytes; else exactly 20 bytes |
| Hex shape | even length, `0x`-prefixed, valid hex chars |
| Access list | each entry: 20-byte address + array of exactly-32-byte keys |
| `payerData` shape | valid hex; **if 65 bytes, structurally a signature** (`r`,`s` 32 bytes, final byte `∈{0,1}`) |
| `yParity` | `=== 0 \|\| === 1` |
| `r`, `s` | exactly 32 bytes; `0 < r < n`; `0 < s < n`; `s <= n/2` |
| Field count | serializer always emits 14; decoder rejects ≠14 |
| Determinism | identical input ⇒ identical bytes |

**Note on `payerData`:** static validation can only check *structural* validity. It **cannot** determine whether 65 bytes is the right *kind* of `payer_data` — that depends on the payer's account code (§7.2).

### 7.2 Contextual validation — explicitly OUT of scope

Requires external state. Must **not** be claimed by pure input validation:

| Check | Requires |
| --- | --- |
| chain ID matches network | `eth_chainId` |
| nonce is next-available | `eth_getTransactionCount` |
| `maxFeePerGas >= base_fee` | block header |
| `gasLimit <= block gas limit` | block header / chain config |
| payer authorization kind (ECDSA vs contract) | `eth_getCode(payer)` |
| funding eligibility, water level `W`, `withdraw_pending_amount`, `max_gasprice` | `SponsorRegistry` vault |
| sender balance covers `value` | `eth_getBalance(sender)` |
| sender has empty/delegation code | `eth_getCode(sender)` |

**B.1.1 is static-only.** No function in `validation.ts` may accept a provider, URL, or block context.

### 7.3 Rev-1 errors corrected

Rev 1 put `validateNonce(nonce)` "must be next available" and `validateGasLimit` "≤ blockGasLimit" in static validation. Both are **contextual** and cannot be evaluated from inputs alone. Corrected above.

---

## PART 8 — SIGNATURE RULES (specification reference only)

**Not implemented in 2C.2B.1.** Recorded so B.1.2/B.2 build on correct rules.

### 8.1 Sender `[SPEC]`
* ECDSA over `sender_digest = keccak256(0x53 ‖ rlp(fields 0..10))`.
* `sender` = recovery result; never a payload field.
* Constraints: `yParity ∈ {0,1}`, `r ≠ 0`, `s ≠ 0`, `r < n`, `s < n`, `s <= n/2`.

### 8.2 EOA payer `[SPEC]`
* `payer_data = r ‖ s ‖ y_parity` — **65 bytes, in this order**.
* `payer_digest = keccak256(0x53 ‖ 0x00 ‖ rlp([chain_id, sender, nonce, maxPriorityFeePerGas, maxFeePerGas, gas_limit]))`.
* Must recover to `payer`; same signature constraints.
* Binds fees/sender/nonce only — **not** `to`, `value`, `data`, `access_list`.

### 8.3 Contract payer `[SPEC]`
* Selected by **non-empty payer code**; no payload discriminator.
* `willPay(PaymentContext)`, selector `0x1e0cf379`, non-static, caller `sender`, value 0, depth 1.
* Succeeds iff call succeeds, returns exactly 32 bytes `0x00…01`, and no `SELFDESTRUCT` anywhere in the frame or descendants.
* Gas: `min(cap, gas after intrinsic)`, `cap = min(G, 20_000_000)` or `20_000_000` if `G == 0`.
* Failure ⇒ frame state/logs/refunds rolled back. Success ⇒ writes/logs persist even if the body later fails.

### 8.4 Do not invent
* No contract-sender path exists. The sender **MUST** have empty or delegation code `[SPEC]`.
* No `sender_auth_kind` / `payer_auth_kind` field exists.
* No payer nonce, no expiry, no revocation field exists.

---

## PART 9 — FEE AND EXECUTION SEMANTICS

### 9.1 Fee formula `[SPEC]`

```text
priority_fee_per_gas = min(max_priority_fee_per_gas, max_fee_per_gas - base_fee_per_gas)
effective_gas_price  = base_fee_per_gas + priority_fee_per_gas
```

### 9.2 Invalid transaction (funding or payer-authorization failure) `[SPEC]`

* no canonical receipt
* no fee charge
* **no nonce increment**
* no body execution
* no committed state changes, logs, or refunds

### 9.3 Accepted transaction, body reverts `[SPEC]`

* sender nonce increment **persists**
* payer owes `gas_used × effective_gas_price` (post-refund)
* body `value` transfer **reverts**
* contract-payer accepted authorization effects are **outside** the body rollback boundary

### 9.4 `gas_limit` is a ceiling, not a charge `[SPEC]`

Fees are `gas_used × effective_gas_price`. Unused gas is never charged. Intrinsic gas includes `payer_data` at calldata byte rates; contract-payer authorization consumes gas from the transaction.

### 9.5 No prepayment `[SPEC]`

No `gas_limit × max_fee` pre-debit, no ordinary-account refund. `payer == sender` keeps vault and ordinary balance separate; no combined check.

### 9.6 Block-level settlement `[SPEC]`

```text
charged = min(owed, L_prev, L_final)
```

Shortfall does not reject or roll back the block, is not retried, and is not charged to the sender. Priority component `= gas_used × priority_fee_per_gas`; base fee excluded from author tip.

### 9.7 Testnet caveat

All of §9 is `[SPEC]`. **None of it is `[OBSERVED]` on Atlantic.** No settlement, water-level, or funding behavior has been observed. Do not describe the registry as operational.

---

## PART 10 — EXISTING CODE INTEGRATION

### 10.1 Reuse unchanged
* `src/network.ts` — `PHAROS_ATLANTIC_CONFIG` (chainId, addresses).
* `src/application/pharos-client.ts` — read-only RPC (later phases).
* viem primitives.

### 10.2 Do NOT reuse — carries protocol defects

| Module | Defect | Action |
| --- | --- | --- |
| `src/types.ts` `PaymentContext` | wrong 7-field shape (`payer`,`gasPrice`,`callValue?`,`callData`,`nonce?`) | **do not import**; new type in `protocol.ts` |
| `src/types.ts` `SponsoredTransaction` | `gasPrice` instead of fee pair; `number` for uint64; `v: number`; no `accessList`/`payerData` | **do not import** |
| `src/transaction-builder.ts` `encodeSignedSponsoredTransaction` | hex concatenation, not RLP; wrong field order | **do not extend** |
| `src/transaction-builder.ts` `decodeSponsoredTransaction` | returns hard-coded dummies | **do not extend** |
| `src/transaction-builder.ts` `calculateSponsoredTransactionHash` | `encodePacked` over wrong fields | **do not extend** |
| `src/guard.ts` `validateProtocol` | validates the old shape (`v ∈ 0..255`) | **do not reuse** for 0x53 |

### 10.3 Breaking-change policy

**None permitted in this phase.** The new module is additive and self-contained. Existing exports in `src/index.ts` are untouched. `src/types.ts`, `src/guard.ts`, `src/lens.ts`, `src/transaction-builder.ts` are **not modified**.

The defective Phase-2A encoder/hash functions remain in place and remain wrong. They are documented here as defective; correcting them is a **separate, later decision** requiring its own authorisation, because they may be referenced by existing tests.

### 10.4 Circular-dependency analysis

New module imports: `viem` and (later) `../network.js`. It imports **nothing** from `src/types.ts`, `src/transaction-builder.ts`, `src/guard.ts`, or `src/lens.ts`. Dependency graph stays acyclic:

```
native-sponsored-transaction/ → network.ts → (leaf)
native-sponsored-transaction/ → viem    → (external)
```

### 10.5 Naming disambiguation

| Existing | New | Note |
| --- | --- | --- |
| `SponsoredTransactionBuilder` (Phase 2A) | `NativeSponsoredTransactionBuilder` | distinct protocols; no inheritance |
| `SponsoredTransaction` (Phase 2A) | `NativeSponsoredTransaction` | distinct shapes |
| `PaymentContext` (Phase 2A, wrong) | `PaymentContext` (new module) | name collision is **intentional** — different module path; `index.ts` must not re-export both at top level |

**Action for B.1.4:** when wiring `src/index.ts`, export the new types under a namespace (`export * as nativeSponsored from './application/native-sponsored-transaction/index.js'`) or with explicit aliases, to avoid shadowing the Phase 2A `PaymentContext`.

---

## PART 11 — IMPLEMENTATION SEQUENCE

Each task is independently verifiable and independently reviewable.

### B.1.1 — Protocol types and static validation
**Scope:** `protocol.ts`, `validation.ts`, `validation.test.ts`.
**Acceptance:** all types from Part 2 present; every §7.1 rule implemented with ≥1 positive and ≥1 negative test; `bigint` used for all protocol integers; no `number` for uint64; no I/O in `validation.ts`; build clean; existing 88 tests pass.
**Exclusions:** no RLP, no serialization, no signing, no RPC, no ABI encoding.

### B.1.2 — RLP primitives
**Scope:** `encoding/rlp-primitives.ts`, `rlp-primitives.test.ts`.
**Acceptance:** `toMinimalBytes`, `encodeInteger`, `encodeBytes`, `encodeList`; every fixture in §4.3 passes; Fixture B (§5.3) passes and fails if zero-conversion is removed; non-minimal integer rejection (§4.4); determinism.
**Exclusions:** no transaction knowledge; no `PaymentContext`.

### B.1.3 — Envelope serialization
**Scope:** `encoding/envelope.ts`, `envelope.test.ts`.
**Acceptance:** official vector (§5.1) reproduces `signed_transaction` **byte-for-byte** and `transaction_hash` exactly; Fixture A (§5.2) segment-by-segment; 173-byte total; prefix `53 f8 aa`; `to: null` ⇒ `80`; 13/15-field rejection; determinism.
**Exclusions:** no signing, no digests, no broadcasting.

### B.1.4 — Builder and public exports
**Scope:** `native-sponsored-transaction.ts`, `index.ts`.
**Acceptance:** fluent builder producing `NativeSponsoredTransaction`; delegates to `validation.ts` and `envelope.ts` (**no duplicated logic**); `src/index.ts` namespace export with no shadowing of Phase 2A types; no broadcast/sign export; existing 88 tests pass.
**Exclusions:** no signing, no nonce manager, no submission.

### B.1.5 — Independent fixture hardening
**Scope:** fixture file + test hardening.
**Acceptance:** every fixture carries an independently derived expected byte string (hand-derivation noted in a comment or the official proposal cited); no round-trip-only tests; explicit negative cases; documented scope limit (encoding/recovery only, not network execution).
**Exclusions:** no new production code.

**Ordering constraint:** B.1.2 → B.1.3 → B.1.4. B.1.1 may run in parallel with B.1.2.

---

## PART 12 — SECURITY ARCHITECTURE

### 12.1 Serialization / signing separation
`envelope.ts` accepts an **already-populated** `SenderSignature`. It never derives, requests, or produces a signature. No signing primitive is imported into the module.

### 12.2 Secret isolation
* No private key parameter exists anywhere in the module.
* `ValidationError.actual` is typed `unknown` and **must never** carry key material, signatures, or `payer_data` contents.
* Error messages contain field names and rule codes only.

### 12.3 Sender identity preservation
`sender` is only ever a **recovery result**, never a caller-supplied field. Serialization cannot set or override it.

### 12.4 Chain ID validation
`chainId` is mandatory and typed `bigint`. Static validation enforces the uint64 range; contextual equality against `eth_chainId` is deferred (§7.2) and must never be simulated.

### 12.5 Replay protection
`chain_id` is inside **both** preimages, and the payer domain is separated by the extra `0x00` byte. A signature valid in one domain must be invalid in the other. This must be asserted in B.2, not assumed.

### 12.6 Broadcast boundary
Phase 2C.2B.1 exports **no** function that performs network I/O. Fail-closed: absence of capability, not a runtime flag. No `eth_sendRawTransaction`, `eth_sendTransaction`, or wallet call exists in the module.

### 12.7 Fail-closed validation
`validateNativeSponsoredTransaction` returns an **array of errors**; the serializer throws `SerializationError` if any `severity: 'error'` entry exists. Empty array ⇒ valid. No silent coercion, no defaulting of missing fields.

---

## PART 13 — CONTINUATION HANDOFF

### 13.1 Starting point

```bash
cd "D:\Hackathon Project\raksa"
npm run build     # expect: 0 errors
npm test          # expect: 88 passing
```

Read, in order: `docs/phase-2c/PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md` (rev 2) → this document → the official proposal.

### 13.2 Files to inspect before coding
* `src/network.ts` — chain ID, addresses.
* `src/application/pharos-client.ts` — error-handling conventions.
* `src/index.ts` — export style (to add the namespace export safely).
* `node_modules/viem` exports — confirm `toRlp`, `fromRlp`, `concatHex`, `keccak256`.

### 13.3 Commands

```bash
# no dependency installation required
npm run build
npm test
```

To regenerate the audit fixtures (optional, offline):
```bash
node --input-type=module < fixture-script
```

### 13.4 Known uncertainties carried forward

| # | Uncertainty | Status | Phase |
| --- | --- | --- | --- |
| E-1 | Atlantic accepts `0x53` in `eth_sendRawTransaction` | UNVERIFIED | 2C.2C |
| E-2 | Atlantic returns typed `0x53` receipt | UNVERIFIED | 2C.2C |
| E-3 | Deployed sponsors implement `willPay` per spec | UNVERIFIED | 2C.2C |
| E-4 | Registry initialized; `M`/`G`/`P` values | UNVERIFIED | 2C.2C |
| E-5 | `TargetedSponsor` expected `payer_data` | UNVERIFIED | 2C.2C |
| E-6 | Access-list gas discounts applied | UNVERIFIED | post-MVP |

**These do not block 2C.2B.1**, which performs no network I/O.

### 13.5 Required final report format (for the implementation session)

1. Files created (exact paths) and line counts.
2. Module inventory with single responsibility per file.
3. Confirmed 14-field mapping table.
4. Confirmed 8-field `PaymentContext` mapping table.
5. RLP implementation notes, incl. how the integer-zero rule is enforced.
6. Dependency decision: confirm **none added**; `package.json`/lockfile unchanged.
7. Fixture methodology: which values are hand-derived vs. from the official vector.
8. Test results: existing count, new count, passing, failing, skipped, with **actual command output**.
9. Compatibility assessment (no breaking changes; Phase 2A untouched).
10. Confirmed vs. assumed behavior, using the `[SPEC]`/`[OBSERVED]`/`[ASSUMED]`/`[UNVERIFIED]` tags.
11. Remaining gaps: E-1…E-6 restated.
12. Explicit statement that **zero transactions were broadcast** and no key material was handled.

---

## PART 14 — QUALITY GATE

Before declaring 2C.2B.1 complete:

1. ☐ Every protocol claim traceable to the official proposal or a tagged audit observation.
2. ☐ No field marked confirmed that is not `[SPEC]` or `[OBSERVED]`.
3. ☐ Types internally consistent; all protocol integers `bigint`.
4. ☐ Module boundaries match Part 3; no God File; no duplicated RLP or validation.
5. ☐ Every fixture has an independently derived expected value (hand-derived or official).
6. ☐ No round-trip-only test presented as correctness proof.
7. ☐ `encodeInteger(0n) === '0x80'` asserted (Fixture B).
8. ☐ `payer_data` ordering `r‖s‖y_parity` asserted with a negative case (Fixture C).
9. ☐ Official vector reproduced byte-for-byte.
10. ☐ No dependency added; lockfile unchanged.
11. ☐ No signing, no keys, no network I/O, no broadcast capability.
12. ☐ Existing 88 tests still pass; build clean.
