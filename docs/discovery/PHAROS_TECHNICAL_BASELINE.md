# PHAROS ATLANTIC TESTNET v18.0 — TECHNICAL BASELINE

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** PHASE 0 DISCOVERY  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet  
**Chain ID:** 688689 (0xa8231)  
**RPC Endpoint:** https://atlantic.dplabs-internal.com  
**Explorer:** https://atlantic.pharosscan.xyz

---

## 1. Network Connectivity & Configuration

### 1.1 Basic Network Status

| Property | Value | Evidence |
|----------|-------|----------|
| Chain ID | 688689 | eth_chainId: 0xa8231 ✓ |
| Latest Block | 0x209afb8 (34,837,432) | eth_blockNumber ✓ |
| Gas Price | 0x2540be400 (10 Gwei) | eth_gasPrice ✓ |
| Network Status | LIVE | RPC responding to multiple methods ✓ |

**Verification:** `VERIFIED_ONCHAIN`

### 1.2 RPC Capabilities

**Supported Methods (Confirmed):**
- `eth_chainId` ✓
- `eth_blockNumber` ✓
- `eth_gasPrice` ✓
- `eth_getCode` ✓
- `eth_getBalance` ✓
- `eth_getTransactionCount` ✓
- `eth_getStorageAt` ✓
- `eth_call` ✓

**Unsupported Methods (Tested):**
- `rpc_methods` - Returns error: "method error; invalid method: rpc_methods"

**Note:** Standard trace/debug methods not tested; network may or may not support them.

---

## 2. Transaction Type 0x53 Support

### 2.1 Specification Compliance

The official Pharos proposal document specifies:

```
TX_TYPE = 0x53
PAYER_AUTHORIZATION_MAGIC = 0x00

Transaction payload (14 fields):
TX_TYPE ‖ rlp([
  chain_id,                    # uint64
  nonce,                       # uint64
  max_priority_fee_per_gas,    # uint64
  max_fee_per_gas,             # uint64
  gas_limit,                   # uint64
  to,                          # 20-byte address
  value,                       # uint256
  data,                        # bytes
  access_list,                 # [[address, [storage_key, ...]], ...]
  payer,                       # 20-byte non-zero address
  payer_data,                  # bytes: payer authorization data
  y_parity,                    # 0 | 1: sender signature
  r,                          # uint256: sender signature
  s                           # uint256: sender signature
])
```

**Source:** https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md

### 2.2 Actual Network Support - UNVERIFIED

**Current Status:** `UNKNOWN`

**Blocking Issues:**
- No example in official repositories showing 0x53 transaction submission
- No JavaScript/TypeScript SDK discovered for 0x53 transaction construction
- No test showing successful 0x53 submission to Atlantic testnet
- Sponsor contracts do not respond to `willPay()` call attempts

**Next Steps Required:**
1. Attempt to construct and submit a valid 0x53 transaction
2. Query RPC for transaction receipt to confirm inclusion
3. Verify error handling for invalid 0x53 transactions

---

## 3. Sponsor Contract Infrastructure

### 3.1 Deployed Sponsor Contracts

Both challenge-provided sponsor addresses contain code:

| Contract | Address | Code Size | Balance | Status |
|----------|---------|-----------|---------|--------|
| FaucetSponsor | 0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356 | 268 bytes | 0 PHRS | DEPLOYED |
| TargetedSponsor | 0x78e4F60a08118F57b63f063bAC296cC38a4adA66 | 268 bytes | 0 PHRS | DEPLOYED |

**Critical Finding:** Both contracts have IDENTICAL bytecode.

**Bytecode (268 bytes):**
```
0x6080604052600a6012565b6022565b5f90565b6018600e565b50601f60b5565b6020600960003960206000600060015af1600160016000f3fe6080604052600436106100415760003560e01c80630e4e4c7a14610046578063200d2ed214610079578063d0e30db01461008e575b600080fd5b34801561005257600080fd5b5061007760048036038101906100729190610142565b610098565b005b34801561008557600080fd5b5061008d6100a4565b005b6100966100b8565b005b8060015f1a81565b6002604051905090565b34156100c357600080fd5b56
```

**Interpretation:** This appears to be a minimal proxy or placeholder contract. The function selectors visible suggest it's not the full sponsorship implementation.

**Verification Status:** `VERIFIED_ONCHAIN`

### 3.2 Storage References

Both sponsor contracts maintain references to the same external contract:

**FaucetSponsor Storage Slot 1:**
```
0x0000000000000000000000006971878d08a820dcd2ac83a879752788ade4f6c5
```

**TargetedSponsor Storage Slot 0:**
```
0x00000000000000000000006971878d08a820dcd2ac83a879752788ade4f6c501
```

Address extracted: `0x6971878d08a820dcd2ac83a879752788ade4f6c5`

---

## 4. SponsorRegistry

### 4.1 Registry Contract Details

| Property | Value | Evidence |
|----------|-------|----------|
| Address | 0x6971878d08a820dcd2ac83a879752788ade4f6c5 | Storage reference ✓ |
| Code Size | 268 bytes | eth_getCode ✓ |
| Balance | 2004.820163 PHRS | eth_getBalance ✓ |
| Nonce | 1 | eth_getTransactionCount ✓ |
| ERC165 Support | true | supportsInterface(0x01ffc9a7) returns 0x01 ✓ |

**Bytecode:** Identical to both sponsor contracts (268 bytes)

**Critical Issue:** The registry also has 268-byte bytecode, same as the sponsors. This is highly unusual if it's supposed to implement SponsorRegistry functionality.

**Verification Status:** `VERIFIED_ONCHAIN`

### 4.2 Registry Interface Implementation

**Expected Interfaces (per proposal):**
- `ISponsor`: `supportsInterface(0x1e0cf379)` for willPay
- `IERC165`: `supportsInterface(0x01ffc9a7)` base interface

**Actual Results:**
- `supportsInterface(0x01ffc9a7)` → returns `0x0000...0001` (true) ✓
- `supportsInterface(0x1e0cf379)` → NOT TESTED (but willPay calls revert)

### 4.3 Registry Functions - UNVERIFIED

**Expected Functions (per proposal):**
- `lock(uint256 amount)` - deposit collateral
- `lockFor(address payer, uint256 amount)` - deposit for another payer
- `withdraw(uint256 amount)` - withdraw collateral
- `claim()` - claim fees accrued
- `getVault(address payer)` - query vault state

**Actual Status:** No working implementations confirmed.

---

## 5. PaymentContext & Sponsor Interface

### 5.1 Expected Interface Definition

From official proposal:

```solidity
struct Call {
    address to;
    uint256 value;
    bytes data;
}

struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64 nonce;
    uint64 gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    Call[] calls;
    bytes payerData;
}

interface ISponsor {
    function willPay(PaymentContext calldata ctx)
        external
        returns (bool willing);
}
```

### 5.2 Actual Implementation Status

**Direct Query Test:**
- Calling `willPay` selector `0x1e0cf379` on FaucetSponsor → reverts with error code 3
- Calling `willPay` selector `0x1e0cf379` on TargetedSponsor → reverts with error code 3
- Calling `willPay` selector `0x1e0cf379` on Registry → reverts with error code 3

**Interpretation:** Either:
1. The function exists but requires specific input encoding
2. The function does not exist in the runtime code
3. The contracts are proxies and the implementation is elsewhere

**Verification Status:** `UNVERIFIED`

---

## 6. Known Issues & Questions

### 6.1 Identical Bytecode Issue

**Problem:** All three contracts (2 sponsors + registry) have identical 268-byte bytecode.

**Possible Explanations:**
1. All are proxies pointing to a shared implementation (need to verify proxy pattern)
2. All are clones created from the same factory
3. All are placeholder/stub contracts pending real implementation
4. The deployment is incomplete

**Impact:** Critical - cannot verify functionality without understanding the actual pattern.

### 6.2 Missing willPay Implementation

**Problem:** Calls to willPay function selector revert on all three contracts.

**Possible Explanations:**
1. The runtime bytecode doesn't include willPay function
2. The function requires specific encoding or preconditions
3. The contracts are not the actual implementation

**Impact:** Cannot verify on-chain policy enforcement mechanism.

### 6.3 Missing SDK/Client Libraries

**Problem:** No JavaScript/TypeScript SDK found for constructing 0x53 transactions.

**Current State:**
- Example repositories show only standard EIP-1559 transactions
- No example shows 0x53 transaction construction
- No library found for Pharos-specific sponsorship

**Impact:** Cannot construct and test 0x53 submission without building custom encoder.

---

## 7. Policy Enforcement Capability Assessment

### 7.1 Proposed Features

Based on official proposal specification:

| Feature | Location | Status |
|---------|----------|--------|
| Sender authorization (ECDSA) | Protocol-level | SPECIFIED in proposal, UNTESTED on network |
| Payer authorization (EOA) | Protocol-level | SPECIFIED in proposal, UNTESTED on network |
| Contract payer (willPay) | Contract-level | SPECIFIED, NOT WORKING on network |
| Nonce validation | Protocol-level | SPECIFIED, UNTESTED |
| Fee parameter binding | Protocol-level | SPECIFIED, UNTESTED |
| Gas limit enforcement | Protocol-level | SPECIFIED, UNTESTED |
| SponsorRegistry vault | Contract-level | EXISTS but NOT FUNCTIONAL |

### 7.2 Classification Summary

```
ON-CHAIN ENFORCEMENT CAPABILITIES:
- Sender ECDSA: NATIVE_SUPPORTED (protocol-level, proposed but untested)
- Payer ECDSA: NATIVE_SUPPORTED (protocol-level, proposed but untested)
- Gas fee binding: NATIVE_SUPPORTED (protocol-level, proposed but untested)
- Gas limit ceiling: NATIVE_SUPPORTED (protocol-level, proposed but untested)

CONTRACT-LEVEL ENFORCEMENT:
- willPay() custom logic: CUSTOM_CONTRACT_SUPPORTED (spec'd but broken)
- Dynamic quota updates: CUSTOM_CONTRACT_SUPPORTED (spec'd but untested)

NOT YET VERIFIED:
- Actual 0x53 transaction acceptance by network
- Receipt generation and payer attribution
- Fee settlement from SponsorRegistry
- Block-level fee aggregation
```

---

## 8. Evidence Summary Table

| Capability | Evidence | Status | Confidence |
|-----------|----------|--------|------------|
| Network connectivity | RPC responds | VERIFIED_ONCHAIN | HIGH |
| Chain ID 688689 | eth_chainId return | VERIFIED_ONCHAIN | HIGH |
| Sponsor contract code exists | eth_getCode returns bytecode | VERIFIED_ONCHAIN | HIGH |
| Registry code exists | eth_getCode returns bytecode | VERIFIED_ONCHAIN | HIGH |
| ERC165 implementation | supportsInterface call succeeds | VERIFIED_ONCHAIN | HIGH |
| willPay function callable | eth_call reverts | UNVERIFIED | LOW |
| 0x53 transaction support | Not tested | UNKNOWN | NONE |
| SponsorRegistry functional | Not tested | UNKNOWN | NONE |
| Fee accounting mechanism | Not tested | UNKNOWN | NONE |
| Payer attribution in receipt | Not tested | UNKNOWN | NONE |

---

## 9. Missing Critical Verifications

**Before RAKSA implementation can proceed, the following must be verified READ-ONLY:**

1. **Can the network accept 0x53 transaction type?**
   - Construct valid 0x53 transaction (requires encoder)
   - Attempt submission via RPC
   - Query result without consuming quota

2. **Does willPay function actually exist and work?**
   - Decode the 268-byte contracts
   - Understand if they're proxies
   - Locate actual implementation
   - Test with valid PaymentContext

3. **What is the sponsor contract pattern?**
   - Are they EIP-1967 proxies?
   - Are they EIP-1167 clones?
   - What do they proxy to?

4. **Is SponsorRegistry functional?**
   - Can an account call lock()?
   - Can vault state be queried?
   - Is balance tracking working?

5. **Can custom sponsors be deployed?**
   - Is there a factory pattern?
   - What registration is required?
   - Can third-party contracts be registered?

---

## 10. Conclusion

**Current State:** Pharos Atlantic Testnet v18.0 appears to have sponsorship infrastructure deployed, but **core functionality is not verified on-chain**. The official proposal defines the protocol, but actual implementation behavior is unknown.

**Confidence Level:** LOW - too many untested assumptions about how the network handles 0x53 transactions and sponsor authorization.

**Recommended Next Steps:** See TECHNICAL_GAP_REPORT.md for detailed verification plan.
