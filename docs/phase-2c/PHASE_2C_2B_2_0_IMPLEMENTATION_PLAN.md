# PHASE 2C.2B.2.0 — IMPLEMENTATION PLAN

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Revision:** 1
**Date:** 2026-06-09
**Status:** AUDIT OUTPUT — plan only. No production code written in this phase.
**Phase:** 2C.2B.2.0
**Next phase (requires separate authorization):** 2C.2B.2 — digest construction and signature recovery.

**Companion documents:**
- `PHASE_2C_2B_2_0_DIGEST_SPECIFICATION.md` — exact formulas, field orders, fixture values.
- `PHASE_2C_2B_2_0_SIGNATURE_SECURITY_AUDIT.md` — protection inventory, library gaps, fail-closed rules.

---

## 1. BASELINE (recorded before any change)

| Item | Value |
| --- | --- |
| Working directory | `D:\Hackathon Project\raksa` |
| Git repository | **none** (`.git` absent; 0 found recursively). Not initialized. |
| Build | `npm run build` → exit 0, no diagnostics |
| Tests | `npm test` → **299 tests, 299 pass, 0 fail** |
| Dependencies | `{"viem": "^2.0.0"}` — unchanged |
| `package-lock.json` | `CA6E2DC5…178208` — unchanged |

---

## 2. PROPOSED MODULE ARCHITECTURE

### 2.1 Two new modules, no God File

```
src/application/native-sponsored-transaction/
├── protocol.ts                      (B.1.1, unchanged)
├── validation.ts                    (B.1.1, unchanged)
├── encoding/
│   ├── rlp-primitives.ts            (B.1.2, unchanged)
│   ├── envelope.ts                  (B.1.3, unchanged)
│   ├── digests.ts                   ← NEW  (B.2)
│   └── digests.test.ts              ← NEW  (B.2)
├── signature/
│   ├── recovery.ts                  ← NEW  (B.2)
│   └── recovery.test.ts             ← NEW  (B.2)
└── index.ts                         (export additions only)
```

**Why two modules and not one:** digest construction is a **pure synchronous** function of transaction fields. Signature recovery is **asynchronous** (see §3) and involves an external cryptographic library plus address comparison. Mixing them would force the digest functions to be `async` for no reason and would couple pure hashing to a dependency on recovery behaviour.

**Why not more:** a separate module per digest would be four files of three lines each. Two is the minimum that preserves the purity boundary.

### 2.2 Responsibilities

| Module | Single responsibility | Exports | Must NOT |
| --- | --- | --- | --- |
| `encoding/digests.ts` | Compute the two signing digests | `computeSenderDigest`, `computePayerDigest` | recover, validate, sign, touch RPC |
| `signature/recovery.ts` | Recover and verify signer addresses | `recoverSender`, `recoverPayer`, `verifySenderSignature`, `verifyPayerSignature` | hash, serialize, sign, touch RPC |

### 2.3 Deliberate non-modules

| Candidate | Verdict |
| --- | --- |
| `signing.ts` | **Rejected.** Signing requires private keys and is out of scope for this SDK phase. |
| `payment-context-abi.ts` | **Deferred** to a later phase. Wrong encoding domain (ABI, not RLP). |
| `contract-payer.ts` | **Deferred.** Requires `eth_getCode` + `willPay` call + gas accounting. |
| `transaction-hash.ts` | **Deferred.** Hash generation is separately authorized. |

---

## 3. DEPENDENCY CONSTRAINT — RECOVERY IS ASYNC

`[LOCAL-VERIFIED]` `viem`'s `recoverAddress` and `verifyHash` are **`async`** and return `Promise`. Internally they `await import('@noble/curves/secp256k1')` for lazy loading.

**Consequence:** signature recovery functions **must** be `async`. This is not a design choice; it is imposed by the only available dependency path.

`@noble/curves@1.9.1` is present in `node_modules` but is a **transitive** dependency of `viem`, **not** a declared project dependency. Importing it directly would:
- rely on an undeclared dependency (fragile, and a lockfile/`package.json` change would be required to make it honest),
- violate the no-new-dependencies constraint.

**Therefore: use `viem`'s `recoverAddress`.** Digest construction stays fully synchronous, which is why the two concerns are split into separate modules (§2.1).

`tsconfig.json` targets **ES2020** with `module: ESNext`, so `async`/`await` and dynamic `import()` are fully supported.

---

## 4. PLANNED API

### 4.1 `encoding/digests.ts` — pure, synchronous

```ts
export function computeSenderDigest(tx: NativeSponsoredTransactionUnsigned): Digest32;
export function computePayerDigest(
  tx: NativeSponsoredTransactionUnsigned,
  sender: EthAddress,
): Digest32;
```

- `computeSenderDigest` = `keccak256(0x53 ‖ encodeUnsignedFields(tx))`.
  Reuses B.1.3 verbatim; inherits `validateUnsigned`. **No field list duplication.**
- `computePayerDigest` takes `sender` **explicitly**, because `sender` is not a payload field and must come from recovery (see §4.3). It builds a 6-field literal list.

Both throw `SerializationError` on invalid input (via existing validation).

### 4.2 `signature/recovery.ts` — async

```ts
export async function recoverSender(
  tx: NativeSponsoredTransaction,
): Promise<EthAddress>;

export async function recoverPayer(
  tx: NativeSponsoredTransaction,
  sender: EthAddress,
): Promise<EthAddress>;

export async function verifySenderSignature(
  tx: NativeSponsoredTransaction,
): Promise<boolean>;

export async function verifyPayerSignature(
  tx: NativeSponsoredTransaction,
  sender: EthAddress,
): Promise<boolean>;
```

Each function performs, **in order**:
1. static validation (`validateNativeSponsoredTransaction` / `validateSignatureScalars` / `validateYParity`) — fail closed;
2. digest construction via `digests.ts`;
3. `viem.recoverAddress`;
4. case-normalized comparison.

### 4.3 Ordering is mandatory and non-commutative

```
computeSenderDigest(tx)
  → recoverSender(tx)            // yields sender
    → computePayerDigest(tx, sender)
      → recoverPayer(tx, sender)
```

`computePayerDigest` **cannot** be called before recovery. The signature `(tx, sender)` makes this dependency explicit in the type system rather than in a comment.

### 4.4 Explicitly NOT exported

- no `sign*` function,
- no `calculateTransactionHash`,
- no `broadcast*`,
- no contract-payer authorization.

---

## 5. IMPLEMENTATION SEQUENCE (proposed for B.2)

| Step | Work | Gate |
| --- | --- | --- |
| 1 | `encoding/digests.ts` + tests | `sender_digest` and `payer_digest` match the official fixture **exactly** |
| 2 | `signature/recovery.ts` + tests | recovered sender and payer match the fixture (case-insensitively) |
| 3 | Export additions in `index.ts`; register both test files in `package.json` | 299 baseline tests still pass |
| 4 | Negative/fail-closed tests (§6) | every rejection path exercised |
| 5 | Independent verification (outside the suite) | cross-check against a second encoder path |

Steps 1 and 2 must not be merged: step 1's fixture test is the only thing that can catch a field-order error before recovery muddies the signal.

---

## 6. REQUIRED TEST CASES (specified now, implemented in B.2)

### 6.1 Official fixture (primary oracle)

- `computeSenderDigest(official) === 0xbcdd6a47…69e761`
- `computePayerDigest(official, sender) === 0xa869aff4…401143`
- `recoverSender(official) === 0x19e7e376…daff2a` (case-insensitive)
- `recoverPayer(official, sender) === 0x1563915e…115508` (case-insensitive)
- **No fabricated values.** Every expectation is a published fixture constant.

### 6.2 Structural / domain

- sender preimage byte index 2 is `≥ 0xc0`; payer preimage byte index 2 is `0x00`.
- sender preimage length 106 bytes; payer preimage length 33 bytes.
- `computeSenderDigest` uses `encodeUnsignedFields` output verbatim (assert the list is a byte-exact prefix of the signed payload, as in B.1.3).
- payer digest changes when `sender` changes; does not change when `to`/`value`/`data`/`accessList` change.

### 6.3 Field-binding matrix (mirrors audit §2.1 / §3.1)

| Mutation | `sender_digest` | `payer_digest` |
| --- | --- | --- |
| chain_id, nonce, both fees, gasLimit | changes | changes |
| to, value, data, accessList, payer, payerData | changes | same |
| sender (address arg) | n/a | changes |

### 6.4 Fail-closed negatives

| Case | Expected |
| --- | --- |
| `y_parity = 27` / `28` | rejected **before** recovery (`YPARITY_INVALID`) |
| `r = 0` / `s = 0` | rejected (`SIGNATURE_SCALAR_ZERO`) |
| `r ≥ n` / `s ≥ n` | rejected (`SIGNATURE_SCALAR_OUT_OF_RANGE`) |
| `s = n/2 + 1` (high-s) | rejected (`SIGNATURE_HIGH_S`) |
| `s = n/2` exactly | **accepted** (boundary) |
| wrong-length `r`/`s` | rejected (`SIGNATURE_COMPONENT_LENGTH`) |
| `payer_data` ≠ 65 bytes on EOA path | rejected |
| valid signature over a **different** digest | recovers to a non-matching address ⇒ verification `false` |
| malleated `(r, n−s, 1−y)` | rejected by low-s (audit §5) |

### 6.5 Anti-patterns to avoid

- No encode-then-decode-with-the-same-code round trip as the only check.
- No test that asserts a digest equals a value produced by the same function under test.
- No test relying on `viem`'s recovery to validate `y_parity` or low-s — it does not (audit §5.3, §6.2).

---

## 7. KNOWN HAZARDS AND THEIR MITIGATIONS

| # | Hazard | Mitigation | Source |
| --- | --- | --- | --- |
| H1 | `viem` silently accepts `y_parity` 27/28 | Validate `∈ {0,1}` first; never pass raw | audit §6.2 |
| H2 | `viem` does not enforce low-s | Enforce via `validateSignatureScalars` | audit §5.3 |
| H3 | `recoverAddress` returns checksummed address | Normalize case before comparing | audit §11 |
| H4 | `payer_digest` needs recovered `sender` | Explicit `sender` parameter; documented ordering | digest spec §2.5 |
| H5 | `PaymentContext` field order ≠ payer digest order | Positional literal array, never object iteration | digest spec §4.5 |
| H6 | Duplicating the 11-field list | Reuse `encodeUnsignedFields`; assert prefix equality | digest spec §1.4 |
| H7 | Dropping the `0x00` magic byte | Structural regression test on preimage byte 2 | audit §9 |
| H8 | `@noble/curves` is transitive only | Use `viem.recoverAddress`, not a direct import | plan §3 |
| H9 | Async recovery leaking into digest layer | Separate modules; digests stay synchronous | plan §2.1 |

---

## 8. PRESERVATION CONSTRAINTS

- B.1.1, B.1.2, B.1.3 modules are **frozen**. No modification unless a reproducible integration defect is found and reported first.
- All **299** existing tests must continue to pass.
- No new dependencies; `package-lock.json` untouched.
- No Git initialization; no automatic commits.
- No signing, no private-key handling, no broadcasting, no RPC writes, no deployment, no SponsorRegistry interaction.

---

## 9. WHAT PHASE 2C.2B.2 WILL NOT DO

- **Will not sign.** No private key is read, no signature is produced.
- **Will not broadcast.**
- **Will not implement contract-payer authorization** (`willPay`), nor invent a contract payer signature format.
- **Will not generate transaction hashes** (separately authorized).
- **Will not claim authenticity.** Recovery establishes "this signature recovers to this address", which is a *necessary* condition. The protocol explicitly warns that this is not sufficient — and the low-s / y_parity rules exist precisely because recovery success alone is not validity.

---

## 10. OPEN ITEMS CARRIED FORWARD

| Item | Status |
| --- | --- |
| GAP-003 — SponsorRegistry locked; all calls revert (code 3) | **Open**, awaiting Pharos team response |
| E-1 Atlantic accepts `0x53` | `[UNVERIFIED]` — Phase 2C.2C |
| E-2 typed receipt format | `[UNVERIFIED]` — Phase 2C.2C |
| E-3 deployed sponsors honour `willPay` | `[UNVERIFIED]` — Phase 2C.2C |
| E-4 registry `M`/`G`/`P` values | `[UNVERIFIED]` — Phase 2C.2C |
| E-5 `TargetedSponsor` expected `payer_data` | `[UNVERIFIED]` — Phase 2C.2C |
| E-6 access-list gas discounts | `[UNVERIFIED]` — Phase 2C.2C |
| `chain_id` width in payer digest (uint64 vs uint256) | **Immaterial** for `≤ 2^64−1`; already bounded by validation. Recorded, not resolved. |

---

## 11. ACCEPTANCE CRITERIA FOR B.2

1. Both digests match the official fixture exactly.
2. Both recovered addresses match the official fixture.
3. All fail-closed negatives in §6.4 rejected with the correct error codes.
4. Structural assertions in §6.2 pass (preimage lengths, byte-2 invariant, prefix reuse).
5. 299 baseline tests still pass; new test count reported separately.
6. Baseline SHA-256 hashes unchanged for B.1.1/B.1.2/B.1.3 files.
7. Independent verification outside the test suite, not relying solely on encode/decode round trips.
8. No signing, no hashing beyond the two digests, no network I/O.
