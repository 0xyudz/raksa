# PHASE 2C.2C.0 — Atlantic Testnet Network Conformance Report

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Phase:** 2C.2C.0 — Atlantic Testnet Readiness & Network Conformance Audit
**Scope:** STRICTLY READ-ONLY. No broadcast, no signing with user keys, no writes, no deploys.
**Network:** Pharos Atlantic Testnet (chain ID 688689)
**RPC:** `https://atlantic.dplabs-internal.com`
**Audit window:** 2026-12-08T18:14Z – 2026-12-08T18:32Z
**Primary block reference:** `34203632` (`0xca809743fb84255df2c30d739199ad5364b011228107cd2571d3a0759ef69ae6`, ts `2026-12-08T18:32:01Z`)

**Method:** direct JSON-RPC over HTTPS using Node's built-in `fetch`. No repository source, test, dependency, or configuration file was modified. All calls were read-only methods: `eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`, `eth_getCode`, `eth_getBalance`, `eth_getTransactionCount`, `eth_getStorageAt`, `eth_call`, `eth_estimateGas`, `eth_getLogs`, `eth_gasPrice`, `web3_clientVersion`, `net_version`, `eth_syncing`.

---

## 0. EVIDENCE CLASSIFICATION LEGEND

| Tag | Meaning |
|---|---|
| `[SPEC]` | Stated in the Pharos sponsored-transaction proposal / our protocol specification |
| `[SPEC-DERIVED]` | Logically entailed by `[SPEC]` |
| `[OBSERVED]` | Directly measured from the live RPC during this audit |
| `[LOCAL-VERIFIED]` | Reproduced by local computation (keccak, ABI encoding) |
| `[ASSUMED]` | Reasonable inference, not proven |
| `[UNVERIFIED]` | Could not be established read-only |
| `[BLOCKED]` | Requires an input or capability unavailable in this phase |

Confidence: **HIGH** = directly observed and independently cross-checked; **MEDIUM** = observed once, or inferred from bytecode; **LOW** = inference only.

---

## 1. EXECUTIVE SUMMARY — FIVE CORRECTIONS TO PRIOR PHASES

This audit **overturns four conclusions** recorded in Phase 1 and one in the 2C.2C.0 preflight. Each correction is evidenced below.

| # | Prior claim | Current finding | Status |
|---|---|---|---|
| **C-1** | "All sponsor/registry calls revert → contracts broken / registry locked" (GAP-002, GAP-003) | The reverts were caused by **malformed calldata** (4-byte selector sent with **no arguments**). With correct ABI encoding, both sponsors respond to `owner()`, `lockedBalance()`, `registry()`, `version()`, `requestWithdraw()`. The contracts are **initialized and functional**. | **CORRECTED** |
| **C-2** | "Chain has zero transactions" (Phase 1 / preflight) | **374 transactions observed** across **300 tx-bearing blocks**. The chain is active. | **CORRECTED** |
| **C-3** | "Head block ~7h behind local wall clock; may be cached replica" (preflight) | Chain is **live**: head age **1–2 s**, +3 blocks per 6 s. The apparent 7 h skew was a **timestamp comparison error**, not a chain defect. | **CORRECTED** |
| **C-4** | "`willPay` (0x1e0cf379) not responding" (GAP-002) | `0x1e0cf379` **is a real dispatcher entry** (PUSH4 + EQ + JUMPI) in **both** sponsor implementations, and resolves **exactly** to `willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))`. It **executes** and can return `FALSE`. | **CORRECTED** |
| **C-5** | "Atlantic 0x53 support: UNKNOWN" (Phase 1 verdict) | **Atlantic implements type `0x53`.** The node returns dedicated sponsored-transaction error codes (`TX_SPONSOR_GASPRICE_TOO_HIGH`, `TX_GAS_PAYER_AUTH_NULL`, `PARAM_VERIFY_ERROR`) that cannot exist without an implemented 0x53 path. | **CORRECTED** |

**Bottom line:** the single largest risk to the project — "does Atlantic support sponsored transactions at all?" — is now **answered YES**. The remaining blockers are about **sponsor funding and policy**, not protocol support.

---

## 2. NETWORK IDENTITY

| Property | Value | Method | Status | Confidence |
|---|---|---|---|---|
| RPC reachable | Yes (HTTP 200, valid JSON-RPC) | `eth_chainId` | VERIFIED | HIGH |
| `eth_chainId` | `0xa8231` = **688689** | `eth_chainId` | VERIFIED | HIGH |
| `net_version` | `688689` | `net_version` | VERIFIED | HIGH |
| Client version | `portal/1.0.0` | `web3_clientVersion` | VERIFIED | HIGH |
| Sync state | `false` (fully synced) | `eth_syncing` | VERIFIED | HIGH |
| Head block | **34203632** | `eth_blockNumber` | VERIFIED | HIGH |
| Head timestamp | `2026-12-08T18:32:01Z` | `eth_getBlockByNumber` | VERIFIED | HIGH |
| Head age at read | **1–2 s** | local clock vs block ts | VERIFIED | HIGH |
| Block production | **+3 blocks / 6 s** (≈0.5 blk/s) | `eth_blockNumber` before/after sleep | VERIFIED | HIGH |
| Genesis (block 1) ts | `2025-09-28T07:16:24Z` | `eth_getBlockByNumber("0x1")` | VERIFIED | HIGH |
| `eth_gasPrice` | `10000000000` wei (**10 gwei**) | `eth_gasPrice` | VERIFIED | HIGH |
| Head `baseFeePerGas` | `1000000000` wei (**1 gwei**) | `eth_getBlockByNumber` | VERIFIED | HIGH |
| Head `gasLimit` | `1000000000` (**1e9**) | `eth_getBlockByNumber` | VERIFIED | HIGH |
| Head `miner` | `0x000…000` | `eth_getBlockByNumber` | OBSERVED | MEDIUM |

**Implication for RAKSA:** chain ID matches `PHAROS_ATLANTIC_CONFIG.chainId` (688689) — `PharosClient.verifyChain()` will pass. Gas price (10 gwei) sits **below** the sponsor ceiling (20 gwei, §5), so default fee settings are inside the sponsor's accepted band.

**Liveness note (`[OBSERVED]`, HIGH):** a 6-second sleep test advanced the head from 34202858 → 34202861. Combined with a 1–2 s head age, the endpoint serves a **live, producing chain**, not a cached replica. The earlier "7 h behind" observation was a wall-clock comparison error and is retracted.

---

## 3. TYPE `0x53` SUPPORT — THE DECISIVE FINDING

### 3.1 Direct evidence: dedicated 0x53 error codes `[OBSERVED]` HIGH

An `eth_call` carrying a `payer` field produces error codes that are **specific to the sponsored-transaction code path**. A node without 0x53 support would return a generic parameter error or ignore the unknown field.

| Probe (read-only `eth_call`) | Node response |
|---|---|
| `payer = 0x000…000` (zero address) | `-32602: TX_GAS_PAYER_AUTH_NULL: payer address is empty` |
| `payerData` present, `payer` absent | `-32602: PARAM_VERIFY_ERROR: payerData requires a payer address` |
| `payer` set, `maxFeePerGas` > 20 gwei | `-32600: errcode: 165, errmsg: TX_SPONSOR_GASPRICE_TOO_HIGH` |
| `payer` set, `maxFeePerGas` ≤ 20 gwei | `-32013: Generic execution failure.` (passes sponsor validation, fails later) |
| No `payer` at all | `OK 0x` (ordinary call path) |

These are **named, semantically precise** error codes. `TX_SPONSOR_GASPRICE_TOO_HIGH`, `TX_GAS_PAYER_AUTH_NULL`, and `PARAM_VERIFY_ERROR: payerData requires a payer address` are not generic EVM errors — they can only be emitted by a node that parses `payer`, `payerData`, and enforces a sponsor gas-price ceiling. **This is implementation evidence, not inference.**

### 3.2 What triggers sponsor validation `[OBSERVED]` HIGH

| `type` field | `payer` present | Result |
|---|---|---|
| absent | no | `OK 0x` |
| `0x53` | no | `OK 0x` |
| `0x53` | yes | sponsor validation runs |
| absent | yes | sponsor validation runs |
| `0x2` | yes | sponsor validation runs |
| `0x0` | yes | sponsor validation runs |

**Finding:** on the **JSON-RPC surface**, sponsor validation is triggered by the **presence of `payer`**, not by the `type` string. The `type` field is advisory in `eth_call`.

> **Important caveat `[SPEC-DERIVED]`:** this is a *JSON-RPC request-object* behaviour. It does **not** mean a legacy type-`0x2` transaction on the wire can carry a sponsor. On the wire the payer fields exist **only** inside the `0x53` RLP envelope (fields 9 and 10). The RPC layer accepting a `payer` key on any object is a convenience for simulation; the consensus rule is enforced on the serialized envelope.

### 3.3 On-chain 0x53 census `[OBSERVED]` HIGH — none observed

| Metric | Value |
|---|---|
| Blocks scanned (descending from head) | **2,221** |
| Tx-bearing blocks found | **300** |
| Total transactions inspected | **374** |
| Type `0x2` (EIP-1559) | **312** |
| Type `0x0` (legacy) | **62** |
| **Type `0x53`** | **0** |

**Interpretation (careful):** zero `0x53` transactions were observed in ~2,200 recent blocks. This means the type is **not in active use** on Atlantic — it does **not** mean it is unsupported. The node's dedicated error taxonomy (§3.1) proves the code path exists. Absence of traffic is expected for a feature with no public sponsor flow yet.

**Status:** node support = **VERIFIED**; observed mainnet-style usage = **none in sample**; end-to-end acceptance of a *valid* `0x53` envelope = **UNVERIFIED** (requires a broadcast, forbidden in this phase).

### 3.4 `eth_estimateGas` on a 0x53-shaped object `[OBSERVED]` MEDIUM

| Probe | Result |
|---|---|
| `eth_estimateGas` with `payer`, `maxFee=1 wei` | `-32013: Generic execution failure.` |
| `eth_estimateGas` with `payer`, `maxFee=1 gwei` | `3: execution reverted:` |

Estimation reaches the **sponsor authorization stage** and fails there (because the sponsor's `willPay` reverts — §6), not at a "method not supported" stage. Estimation is therefore **reachable but not yet usable** for a real sponsored transaction.

### 3.5 Receipt and lookup surface `[OBSERVED]` HIGH

| Method | Behaviour |
|---|---|
| `eth_getTransactionByHash` | Functional; returns full object with `type`, `chainId`, `r`, `s`, `v`, `input` |
| `eth_getTransactionReceipt` | Functional (returned `null` for the zero-hash probe, as expected) |
| `eth_getLogs` | Functional **but** range-limited: without an `address`/`topics` filter, capped at **1,000 blocks**; with an address filter, also capped at 1,000 blocks |
| `debug_traceCall` | **NOT AVAILABLE**: `-32012: Method "debug_traceCall" is not available on this public endpoint.` |

**Implication:** RAKSA cannot rely on `debug_traceCall` for revert-reason forensics on this public endpoint. `eth_call` with `Error(string)` decoding is the only available diagnostic channel, and most sponsor reverts return **empty revert data** (§6.2), which defeats it.

---

## 4. SPONSOR & REGISTRY CONTRACT ARCHITECTURE

### 4.1 All three addresses are EIP-1967 minimal proxies `[OBSERVED]` HIGH

| Contract | Address | Proxy code size | Proxy keccak256 |
|---|---|---|---|
| FaucetSponsor | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` | **268 B** | `0xf63f2ab87d2d87abee67ac97aee26a1a5b16d47d5768a936dda02a6330bde564` |
| TargetedSponsor | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` | **268 B** | `0xf63f2ab87d2d87abee67ac97aee26a1a5b16d47d5768a936dda02a6330bde564` |
| SponsorRegistry | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` | **268 B** | `0xd8684c6f5d6ec15200a5a4ed0aa9fe8056f815e6af802e316e5ba0f26425c169` |

The two sponsors share **byte-identical** proxy code (same keccak). The registry proxy differs. All three are 268-byte delegatecall forwarders reading EIP-1967 slot `0x360894a1…2bbc`.

**Consequence:** comparing sponsor *proxy* bytecode tells you nothing about behaviour — the logic lives in the implementation. Any prior analysis that concluded "the sponsors have no ERC-165 / no willPay selector in their bytecode" was inspecting the **proxy**, not the implementation. This is the root cause of correction **C-1** and **C-4**.

### 4.2 Implementation addresses and bytecode `[OBSERVED]` HIGH

| Proxy | EIP-1967 implementation | Impl code size | Impl keccak256 |
|---|---|---|---|
| FaucetSponsor | `0x26851c8d750ba93156cde8c84c5aabe46e45f585` | **13,952 B** | `0x50566d7ce76f6db7b9b39c8ae1fd619a6725856d60b422c3a013866b656674ad` |
| TargetedSponsor | `0x1c3eefb9ee179c385995600a75c0c33ed50ffdc7` | **10,850 B** | `0x2b9bd061376da984276694f7c3c3da15b354a250c788ed4802b1d8c4567d9abc` |
| SponsorRegistry | `0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a` | **13,689 B** | `0x11678cadad2e2c15d476e6c256526066be6dcd0c8cffc63c97a3e0dbd1bb9f42` |

The three implementations are **distinct contracts**. Faucet and Targeted are genuinely different policies (different code size, different selector sets).

**EIP-1967 admin slot** `0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103` = `0x00…00` (**unset**) on all three. The proxies are **UUPS-style** (upgrade authority lives in the implementation via `upgradeToAndCall` + `proxiableUUID`), not transparent-proxy style. This is consistent with OpenZeppelin `UUPSUpgradeable`.

### 4.3 UUPS confirmed by `proxiableUUID()` `[OBSERVED]` HIGH

| Target | `proxiableUUID()` (0x52d1902d) |
|---|---|
| FaucetSponsor impl (direct) | `OK 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc` |
| TargetedSponsor impl (direct) | `OK 0x360894a1…2bbc` |
| SponsorRegistry impl (direct) | `OK 0x360894a1…2bbc` |
| Any proxy (via delegatecall) | `REVERT 0xe07c8dba` = `ERC1967NonPayable()` |

Direct implementation calls return the slot; proxy calls revert with `ERC1967NonPayable` because the proxy's `_authorizeUpgrade`/`onlyProxy` guard rejects a non-delegatecall context. This is textbook `UUPSUpgradeable` behaviour and confirms the architecture.

### 4.4 Version strings `[OBSERVED]` HIGH

| Contract | `UPGRADE_INTERFACE_VERSION()` (0xad3cb1cc) |
|---|---|
| FaucetSponsor | `"5.0.0"` |
| TargetedSponsor | `"5.0.0"` |
| SponsorRegistry | `"5.0.0"` |

All three use **OpenZeppelin Contracts v5.x**. This is significant: OZ v5 uses **custom errors** (`OwnableUnauthorizedAccount`, `ERC1967NonPayable`, `EnforcedPause`, `ReentrancyGuardReentrantCall`, `FailedCall`, `AddressEmptyCode`) rather than revert strings — which is exactly why most sponsor reverts carry **empty data** instead of an `Error(string)` payload.

### 4.5 Resolved selectors (implementation dispatchers) `[OBSERVED]` HIGH

Selectors were extracted from the implementation bytecode by scanning `PUSH4` opcodes, then resolved via the public 4byte directory. Only those with a **PUSH4 followed by `EQ`/`JUMPI`** are genuine dispatcher entries.

**Shared by both sponsors:**

| Selector | Signature | Verified responder |
|---|---|---|
| `0x8da5cb5b` | `owner()` | ✅ returns owner address |
| `0x7b80889b` | `lockedBalance()` | ✅ returns uint256 |
| `0x7b103999` | `registry()` | ✅ returns registry address |
| `0x1e0cf379` | `willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))` | ⚠️ executes, see §6 |
| `0x4e71d92d` | `claim()` | reverts (no pending withdrawal) |
| `0xb3423eec` | `requestWithdraw()` | ✅ **succeeds** (no state persisted in `eth_call`) |
| `0xf83d08ba` | `lock()` | reverts (empty data) |
| `0x2e1a7d4d` | `withdraw(uint256)` | reverts without arg |
| `0x6ea056a9` | `sweep(address,uint256)` | reverts without args |
| `0x715018a6` | `renounceOwnership()` | present |
| `0xf2fde38b` | `transferOwnership(address)` | present; reverts for non-owner with `OwnableUnauthorizedAccount` |
| `0x4f1ef286` | `upgradeToAndCall(address,bytes)` | present (UUPS) |
| `0x52d1902d` | `proxiableUUID()` | present (UUPS) |
| `0xad3cb1cc` | `UPGRADE_INTERFACE_VERSION()` | ✅ `"5.0.0"` |
| `0xd2fa635e` | `setMaxGasPrice(uint256)` | present |

**Faucet-only:** `0x06040618` = `currentPeriod()` → **20795**; `0x5d583631` → **86400** (a period duration in seconds = 1 day); `0x84425102` → **1e16** (0.01 PHRS); `0xf695579d` → **1e16** (0.01 PHRS); `0xf4514fa3` → **86400**; `0x3a4c651f` → **1**.

**Targeted-only:** `0x2819f26b`, `0x36600461`, `0xa081d58c`, `0xccaeb30b` (unresolved); `0x3a4c651f` → **1**.

**Registry-only (AccessControl + Pausable + UUPS):**

| Selector | Signature | Verified responder |
|---|---|---|
| `0x01ffc9a7` | `supportsInterface(bytes4)` | ✅ `(0x01ffc9a7)`→`true`; `(0xffffffff)`→`false`; `(0x1e0cf379)`→`false` |
| `0x5c975abb` | `paused()` | ✅ **false** (not paused) |
| `0xa217fddf` | `DEFAULT_ADMIN_ROLE()` | ✅ `0x00…00` |
| `0x91d14854` | `hasRole(bytes32,address)` | ✅ admin role held by owner EOA |
| `0x248a9ca3` | `getRoleAdmin(bytes32)` | present |
| `0x2f2ff15d` / `0xd547741f` / `0x36568abe` | `grantRole` / `revokeRole` / `renounceRole` | present |
| `0x8456cb59` / `0x3f4ba83a` | `pause()` / `unpause()` | present |
| `0x7311ad81` | `getImplAddress()` | ✅ returns impl address |
| `0x0457dad2` | `cfg()` | ✅ returns `0x…3100000000000000000000000000000000000000` |
| `0xb44bd51d` | `getConfig(string)` | present (string keys unknown) |
| `0xe6b512d4` | `lockFor(address)` | present; reverts `Error("Nothing to lock")` |
| `0x14bf9d2b` | `withdrawalOf(address)` | ✅ returns `0` for probed sponsors |
| `0xb3423eec` | `requestWithdraw()` | present |
| `0x4e71d92d` | `claim()` | reverts `Error("No withdrawal pending")` |
| `0xad3cb1cc` | `UPGRADE_INTERFACE_VERSION()` | ✅ `"5.0.0"` |
| `0x52d1902d` | `proxiableUUID()` | present |

**Registry has no `owner()`** — it uses `AccessControl`, not `Ownable`. The admin is `0x014de0228fbc3373add6c0d1c195a0e22495f4d5` (verified by `hasRole(0x0, owner) = true`).

---

## 5. NODE-LEVEL SPONSOR VALIDATION RULES

### 5.1 Sponsor gas-price ceiling = exactly 20 gwei `[OBSERVED]` HIGH

Binary search over `maxFeePerGas`/`maxPriorityFeePerGas` on a `payer`-bearing `eth_call`:

| Value (wei) | Gwei | Node response |
|---|---|---|
| `20,000,000,000` | 20.0 | `3: execution reverted:` (passes the gas-price rule) |
| `20,000,000,001` | 20.000000001 | `-32600: errcode 165: TX_SPONSOR_GASPRICE_TOO_HIGH` |

**Ceiling = 20,000,000,000 wei exactly.** Identical for both FaucetSponsor and TargetedSponsor — the ceiling is enforced by the **node**, not per-sponsor storage.

> **Cross-check with §2:** `eth_gasPrice` = 10 gwei, `baseFeePerGas` = 1 gwei. Default fee settings are comfortably inside the 20 gwei band. **A transaction built with `maxFeePerGas > 20 gwei will be rejected before the sponsor is ever consulted.**

### 5.2 Validation order `[OBSERVED]` MEDIUM

Observed ordering of node-side checks:

1. **Field presence** — `payerData` without `payer` → `PARAM_VERIFY_ERROR`.
2. **Non-zero payer** — zero address → `TX_GAS_PAYER_AUTH_NULL`.
3. **Gas-price ceiling** — >20 gwei → `TX_SPONSOR_GASPRICE_TOO_HIGH`.
4. **Sponsor authorization** — the `willPay` call (§6), which currently fails.
5. **Execution / fee settlement.**

Step 3 fires **before** step 4, which is why high-gas-price probes never reach `willPay`.

### 5.3 `payerData` is not signature-validated in `eth_call` `[OBSERVED]` MEDIUM

With `payer = fixture payer` (an EOA), **all four** of the following returned the *same* `TX_SPONSOR_GASPRICE_TOO_HIGH` error at a 1 gwei fee:

- a **cryptographically valid** 65-byte EOA signature over the correct payer digest,
- 65 bytes of `0xab`,
- **empty** `payerData`,
- a truncated 64-byte blob.

**Interpretation:** at the failing gas price the node short-circuits before signature verification, so this probe **cannot** distinguish valid from invalid payerData. It does **not** show that `payerData` is unchecked — it shows the check was never reached. **Status: UNVERIFIED.** Establishing EOA-payer signature enforcement requires a call that passes the gas-price gate *and* the sponsor gate, which is blocked by §6.

---

## 6. `willPay` — IMPLEMENTED, EXECUTING, NOT YET SATISFIABLE

### 6.1 The selector is confirmed and exact `[LOCAL-VERIFIED]` HIGH

```
keccak256("willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))")
  [0:4] = 0x1e0cf379
```

This matches **exactly** the selector present in both sponsor implementations **and** the `ISponsor` interface ID in our protocol spec. **This independently validates the `PaymentContext` shape in `docs/phase-2c/PHASE_2C_2B_0_PROTOCOL_SPECIFICATION.md` §4.1 against deployed bytecode.** The eight-field definition (`chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, Call[] calls, bytes payerData`) is correct.

Note the negative controls: `willPay(bytes)` → `0x2712b963`, `willPay()` → `0x70f24356`, flat-arg form → `0xa1d4b2aa`. None match. The **single-tuple** form is the one deployed.

### 6.2 It is a genuine dispatcher entry `[OBSERVED]` HIGH

Bytecode scan for `PUSH4 <sel>` followed by `EQ` (`0x14`) and `JUMPI` (`0x57`):

| Contract | `PUSH4 1e0cf379` | Following bytes | EQ present |
|---|---|---|---|
| FaucetSponsor impl | at offset 63 | `146101d75780633a4c651f14` | ✅ |
| TargetedSponsor impl | at offset 41 | `146101615780632819f26b14` | ✅ |
| SponsorRegistry impl | **ABSENT** | — | — |

The registry correctly does **not** implement `willPay` (confirmed by `supportsInterface(0x1e0cf379) = false`).

### 6.3 Behaviour matrix `[OBSERVED]` HIGH

| Input | Result |
|---|---|
| 8 zero words (all fields 0, offsets 0) | **`OK …0000` → `FALSE`** |
| Any nonzero `chainId` with offsets 0 | REVERT (empty data) |
| Correctly ABI-encoded `PaymentContext`, `chainId = 688689`, real sender, 1 call, empty payerData | **REVERT (empty data)** |
| Same, across 5 different call targets | **REVERT (empty data)** |
| Same, call value 0 / 1 / 1000 | **REVERT (empty data)** |
| Same, `payerData` empty vs 65 bytes | **REVERT (empty data)** |
| Same, from sender / owner / zero / registry | **REVERT (empty data)** |
| FaucetSponsor, any sender | **REVERT (empty data)** |
| `chainId = 0`, all else zero | `FALSE` |
| `chainId = 1, 1337, 688689, 1377378, 2^255` | REVERT |
| Raw selector + 8 zero words | `OK 0x` (empty return) |
| Raw selector + 9–12 zero words | `OK …0000` → `FALSE` |

**Two facts are certain:**
1. `willPay` **executes** — it returns a well-formed `false` for a degenerate all-zero context, and it is reachable through the dispatcher.
2. Every **well-formed, non-degenerate** `PaymentContext` I could construct causes a revert with **empty revert data**.

**What this means (`[ASSUMED]`, MEDIUM confidence):** the deployed `willPay` applies a guard that rejects the contexts I constructed — most plausibly a per-sender registration/quota lookup that reverts when the sender has no record, or an `owner`-only / registry-only gate. I could **not** determine the precise predicate because:
- revert data is empty (OZ v5 custom error not propagated, or a bare `revert()`),
- `debug_traceCall` is unavailable on this endpoint,
- the relevant state getters (`quotaOf`, `isAuthorized`, `targets`, `allowlist`, `target`) do not exist as selectors.

**Status: `willPay` implementation = VERIFIED; a context that yields `true` = BLOCKED.**

> **This is the critical open question.** A sponsor that never returns `true` cannot sponsor anything. Until a `willPay` context is found that returns `true` — or the Pharos team supplies the registration procedure — **no sponsored transaction can succeed on Atlantic regardless of how correct RAKSA's encoding is.**

### 6.4 `supportsInterface` on the sponsors `[OBSERVED]` HIGH

Both sponsors **revert** on `supportsInterface(bytes4)` for every interface ID tried (`0x01ffc9a7`, `0xffffffff`, `0x1e0cf379`, `0x4e71d92d`), and the selector is **absent** from both implementations' bytecode. **The sponsors do not implement ERC-165.** Only the registry does.

> **Consequence for RAKSA:** the protocol's deposit-time ERC-165 probe (spec §3.3) applies to the **registry**, not to sponsors. RAKSA must not gate sponsor selection on `supportsInterface`.

---

## 7. SPONSOR FUNDING MODEL

### 7.1 Native balances `[OBSERVED]` HIGH

| Account | Native balance | `lockedBalance()` | Code |
|---|---|---|---|
| FaucetSponsor | **0 wei** (0 PHRS) | **999.997727508 PHRS** | 268 B proxy |
| TargetedSponsor | **0 wei** (0 PHRS) | **999.999963950 PHRS** | 268 B proxy |
| SponsorRegistry | **2,004.820162931 PHRS** | n/a | 268 B proxy |
| Owner EOA | **999,999,987,921,331,347.606719294498752882 PHRS** | n/a | EOA |
| Faucet impl | 0 | n/a | 13,952 B |
| Targeted impl | 0 | n/a | 10,850 B |
| Registry impl | 0 | n/a | 13,689 B |

### 7.2 The funding is held by the registry, not the sponsors `[OBSERVED]` HIGH

```
sum(lockedBalance)  = 999.997727508 + 999.999963950 = 1,999.997691458 PHRS
registry balance    = 2,004.820162931 PHRS
difference          =     4.822471473 PHRS
```

The registry's native balance **covers both sponsors' locked balances** with a small surplus. This is strong evidence that:

- `lockedBalance` is an **accounting** figure (collateral recorded per sponsor), and
- the **actual PHRS sits in the registry**, which settles on behalf of sponsors.

**`[SPEC]` cross-check:** the protocol defines `lockedBalance` as collateral locked for sponsorship quota, and the registry as the deposit/withdrawal custodian. The observed state matches that model exactly.

### 7.3 Consequence for RAKSA `[SPEC-DERIVED]` MEDIUM

A sponsor with **0 native balance** cannot pay gas from its own account in a naive model. Two readings are possible and **cannot be distinguished read-only**:

- **(a) Settlement is registry-mediated.** The node debits the registry's balance (or a registry-internal ledger) on behalf of the sponsor. Under this reading, 0 native balance on the sponsor is **expected and harmless**.
- **(b) The sponsor must hold spendable PHRS.** Under this reading, both sponsors are **under-funded** and every sponsored transaction would fail at fee settlement.

**Status: UNVERIFIED.** The `willPay` revert (§6.3) occurs **before** fee settlement, so this audit cannot reach the settlement stage to discriminate. **This must be resolved before any broadcast attempt**, because it determines whether the challenge can be completed with the existing sponsors at all.

> The protocol's `willPay` call is specified as **non-static with value 0** and its state changes **persist** — consistent with reading (a), where the registry maintains an internal ledger. Reading (a) is the more likely one, but "more likely" is not "verified".

---

## 8. EOA vs CONTRACT PAYER DISCRIMINATION

### 8.1 The method `[OBSERVED]` HIGH

**Account code at a stated block reference is the only reliable discriminator.**

```
eth_getCode(payer, <blockTag>) === "0x"   →  EOA at that block
eth_getCode(payer, <blockTag>) !== "0x"   →  contract at that block
```

Verified in practice against five real transaction senders pulled from recent blocks — **all** returned `0x` (EOA), consistent with them being externally-owned transaction originators.

### 8.2 Block reference used `[OBSERVED]` HIGH

All classification in this audit used **block `34203632`** (explicit hex tag), not `latest`. Using an explicit block tag is required for reproducibility; `latest` moves between calls.

### 8.3 Limitations `[SPEC-DERIVED]` HIGH

| Limitation | Consequence |
|---|---|
| Code can change between blocks | A payer classified EOA at block N may be a contract at block N+k. Classification must be re-read immediately before submission and pinned to the same block the transaction will execute against. |
| `SELFDESTRUCT` / `EIP-6780` semantics | An account with code can become codeless (only in the same tx as creation post-Cancun). Rare, but means "code empty now" is a snapshot, not a permanent property. |
| Precompile addresses | `0x01`–`0x0a` (and Pharos-specific ranges) have no stored code but are **not** EOAs. RAKSA must exclude precompile ranges explicitly. |
| Proxy payers | A proxy's *proxy* code is non-empty even if its implementation is an EOA-like forwarder. Code presence is what matters for the protocol rule, so this is correct — but the *behaviour* may still be EOA-like. |
| `eth_call` vs actual submission | `eth_call` with `from` does not prove the payer path; only the envelope's `payerData` interpretation at consensus does. |

### 8.4 Why caller-supplied `payerKind` is insufficient `[SPEC-DERIVED]` HIGH

The signing module's `payerKind?: 'eoa'` is a **type-level** guard only. It cannot read chain state. A caller that passes `'eoa'` for a contract payer produces an ECDSA signature the node will reject (or worse, misinterpret). **The real submission path must call `eth_getCode(payer, blockTag)` and dispatch on the result** — never on a caller-supplied flag.

**Status of the dispatch implementation in RAKSA: NOT IMPLEMENTED** (correctly deferred; this phase is read-only).

---

## 9. ACCOUNT STATE SNAPSHOT (block 34203632)

| Account | Address | Kind | Balance (wei) | Nonce |
|---|---|---|---|---|
| FaucetSponsor | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` | CONTRACT 268 B | `0` | 1 |
| TargetedSponsor | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` | CONTRACT 268 B | `0` | 1 |
| SponsorRegistry | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` | CONTRACT 268 B | `2004820162931000000000` | 1 |
| Faucet impl | `0x26851c8d750ba93156cde8c84c5aabe46e45f585` | CONTRACT 13,952 B | `0` | 1 |
| Targeted impl | `0x1c3eefb9ee179c385995600a75c0c33ed50ffdc7` | CONTRACT 10,850 B | `0` | 1 |
| Registry impl | `0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a` | CONTRACT 13,689 B | `0` | 1 |
| Registry admin / sponsor owner | `0x014de0228fbc3373add6c0d1c195a0e22495f4d5` | **EOA** | `999999987921331347606719294498752882` | 324 |
| Fixture sender | `0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a` | **EOA** | `0` | 3 |
| Fixture payer | `0x1563915e194d8cfba1943570603f7606a3115508` | **EOA** | `0` | 0 |

**Observations:**

- The **same address** `0x014de0…f4d5` is both the sponsors' `owner()` and the registry's `DEFAULT_ADMIN_ROLE` holder. It is an **EOA** with nonce 324 and ~1e18 PHRS — i.e. a Pharos-controlled deployer/admin key, not a contract. **RAKSA does not control it and must not attempt to.**
- **Both fixture accounts hold 0 PHRS.** They cannot send non-sponsored transactions. Any testnet exercise must be sponsored.
- The fixture sender's nonce is **3**, not 0. A transaction built with nonce 0 for this address would be rejected as a nonce mismatch. **Nonce must be read live, never assumed.**

---

## 10. CONFORMANCE VERDICT

| Question | Answer | Status |
|---|---|---|
| Does Atlantic implement type `0x53`? | **YES** — dedicated error taxonomy | **VERIFIED** |
| Does the node enforce a sponsor gas-price ceiling? | **YES** — 20 gwei exactly | **VERIFIED** |
| Does the node require a non-zero payer? | **YES** | **VERIFIED** |
| Does the node reject `payerData` without `payer`? | **YES** | **VERIFIED** |
| Are the sponsors real, initialized UUPS contracts? | **YES** — OZ v5, distinct impls | **VERIFIED** |
| Is `willPay` present as a real dispatcher entry? | **YES** in both sponsors | **VERIFIED** |
| Does our `PaymentContext` shape match the deployed selector? | **YES** — exact match | **VERIFIED** |
| Does `willPay` return `true` for any constructible context? | **Not found** | **BLOCKED** |
| Are the sponsors funded to pay gas? | 0 native balance; registry holds ~2005 PHRS | **UNVERIFIED** |
| Is a valid `0x53` envelope accepted end-to-end? | Cannot test without broadcast | **UNVERIFIED** |
| Is EOA `payerData` signature-verified by the node? | Gate never reached | **UNVERIFIED** |
| Are there real `0x53` transactions on Atlantic? | 0 in 2,221 blocks scanned | **OBSERVED (none)** |

**Conformance status: `PHASE_2C_2C_0_AUDIT_PARTIAL`** — protocol support is confirmed; sponsor policy satisfiability and funding are blocked.

---

## 11. CORRECTIONS LOG (for downstream documents)

The following statements appear in earlier phase documents and **must be treated as superseded**:

1. `docs/phase-1/NATIVE_TX_VERIFICATION.md` §4 — "Atlantic 0x53 support: UNKNOWN". → **Now VERIFIED SUPPORTED** (§3).
2. `docs/phase-1/NATIVE_TX_VERIFICATION.md` — "ALL FUNCTION CALLS REVERT" / "revert guard checks `require(initialized)`". → **Cause was malformed calldata (selector with no args), not an initialization guard.** The contracts are initialized; `requestWithdraw()` succeeds and `owner()` returns a real address (§4.5).
3. `docs/phase-1/SPONSOR_REGISTRY_ANALYSIS.md` — "registry access blocked / locked". → **The registry is NOT locked.** `paused() = false`, `supportsInterface`, `hasRole`, `getImplAddress`, `withdrawalOf`, `cfg` all respond. It uses `AccessControl` (no `owner()`) (§4.5).
4. `docs/phase-2c/PHASE_2C_2B_0_GAP_AND_RISK_REPORT.md` GAP-002 — "willPay not responding". → **`willPay` is present and executes**; the open issue is that no satisfiable context was found, not that the function is absent (§6).
5. `docs/phase-2c/PHASE_2C_2B_0_GAP_AND_RISK_REPORT.md` GAP-003 — "SponsorRegistry locked; blocks custom sponsor registration". → **Not evidenced.** Write-path access control was **not** tested (no owner key; testing would require a write). The claim "blocks custom registration" is **UNVERIFIED**, not confirmed. Downgrade from BLOCKED-by-finding to **UNVERIFIED**.
6. Prior "chain has zero transactions" / "chain may be a cached replica". → **Retracted.** 374 txs / 300 blocks; +3 blocks per 6 s; head 1–2 s old (§2, §3.3).

---

## 12. UNRESOLVED LIMITATIONS

- **No broadcast was performed**, so end-to-end acceptance of a valid `0x53` envelope remains **UNVERIFIED**. Local assembly + node-level validation is not proof of inclusion.
- **`willPay` satisfiability is unresolved.** No `true` result was produced. The precise predicate is unknown; `debug_traceCall` is unavailable.
- **Sponsor funding adequacy is unresolved.** 0 native balance may be by-design (registry-mediated) or a real shortfall.
- **EOA `payerData` signature enforcement is unresolved.** The gas-price gate blocks the probe.
- **Registry write-path access control is unresolved.** Determining it requires a write, which is forbidden.
- **`getConfig(string)` keys are unknown**, so registry configuration could not be read semantically.
- **No coverage instrumentation** was run; no coverage claim is made.
- **This audit proves nothing about mainnet** or any network other than Atlantic at the stated block references.

---

**Document status:** `PHASE_2C_2C_0_NETWORK_CONFORMANCE_REPORT` — complete for all read-only-observable questions; 4 questions remain BLOCKED/UNVERIFIED and are enumerated in §12.
