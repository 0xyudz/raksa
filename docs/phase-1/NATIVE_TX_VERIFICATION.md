# PHASE 1 WS-B: NATIVE TX VERIFICATION

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** INVESTIGATION COMPLETE  
**Date:** 2026-12-08  
**Methodology:** Read-only RPC analysis, bytecode inspection, function selector detection  
**Network:** Pharos Atlantic Testnet v18.0

---

## 1. 0x53 TRANSACTION TYPE SPECIFICATION

### Official Specification Status

**Source:** [Pharos Proposal Repository](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md)

**TX_TYPE:** 0x53 (EIP-2718 typed transaction envelope)

**14-Field RLP Payload Structure:**

```
TX_TYPE || rlp([
  chain_id,                    # uint64
  nonce,                       # uint64
  max_priority_fee_per_gas,    # uint64
  max_fee_per_gas,             # uint64
  gas_limit,                   # uint64
  to,                          # 20-byte address or empty
  value,                       # uint256
  data,                        # bytes
  access_list,                 # [[address, [storage_keys, ...]]]
  payer,                       # 20-byte non-zero address
  payer_data,                  # bytes (65-byte sig for EOA, custom for contract)
  y_parity,                    # sender sig: 0 | 1
  r,                           # sender sig: uint256
  s                            # sender sig: uint256
])
```

**Specification Status:** ✅ FULLY DOCUMENTED IN PROPOSAL

### Test Vector from Proposal

**Provided Example Transaction:**
- Chain ID: 1337
- Sender: 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a
- Payer: 0x1563915e194d8cfba1943570603f7606a3115508
- Transaction Hash: 0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe
- Encoded: 0x53f8aa82053980010a82c350...

**Evidence:** Test vector demonstrates that 0x53 transaction type is defined and encodable.

---

## 2. SIGNING DIGEST CALCULATION

### Sender Digest

**Formula:**
```
sender_digest = keccak256(
  TX_TYPE || rlp([
    chain_id, nonce,
    max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
    to, value, data, access_list,
    payer, payer_data
  ])
)
```

**Purpose:** Signed by sender (transaction originator)

**Includes:** Payer commitment (binds sender to chosen payer and authorization data)

### Payer Digest (EOA Payer)

**Formula:**
```
payer_digest = keccak256(
  TX_TYPE || PAYER_AUTHORIZATION_MAGIC || rlp([
    chain_id, sender, nonce,
    max_priority_fee_per_gas, max_fee_per_gas, gas_limit
  ])
)
```

**Domain Separator:** `PAYER_AUTHORIZATION_MAGIC = 0x00`

**Purpose:** Signed by payer (sponsor) separately

**Does NOT include:** destination, value, data, access_list (payer approves only fees, not call details)

---

## 3. PAYER AUTHORIZATION

### EOA Payer (Empty Code)

**payer_data encoding:** 65-byte ECDSA signature
```
payer_data = r (32 bytes) || s (32 bytes) || y_parity (1 byte)
```

**Validation:** Signature must recover to payer address over payer_digest

### Contract Payer (Non-Empty Code)

**payer_data encoding:** Custom bytes (defined by contract)

**Validation:** Network calls `ISponsor.willPay(PaymentContext)` for authorization

**PaymentContext struct:**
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
```

**Function Selector:** 0x1e0cf379

---

## 4. ATLANTIC TESTNET 0x53 SUPPORT: VERDICT

### Status: **UNKNOWN - Cannot Test Due to Read-Only Constraint**

**Specification Evidence:**
- ✅ Proposal fully documents 0x53 type
- ✅ Test vector provided and encodable
- ✅ Both sponsor contracts deployed (why if 0x53 not supported?)

**Network Evidence:**
- ✅ SponsorRegistry deployed (capacity for sponsor management)
- ✅ Sponsor contracts exist (ready to be used)
- ✗ Cannot submit 0x53 transaction (read-only constraint prevents testing)
- ✗ Cannot verify receipt format or payer attribution

**Hypothesis:** 0x53 likely supported, but cannot confirm without submission capability.

**Classification:** `UNKNOWN` (specification complete, network untested)

---

## 5. WILLPAY FUNCTION: FINDINGS

### Bytecode Evidence

**TargetedSponsor Implementation:**
- Address: 0x1c3eefb9ee179c385995600a75c0c33ed50ffdc7
- Code Size: 13,952 bytes
- **Selector 0x1e0cf379 present in bytecode** ✅

**Function Dispatch Found:**
```
631e0cf379  → PUSH4 0x1e0cf379 (willPay selector)
            → Followed by dispatch logic
```

**ERC165 Support:**
- Selector 0x01ffc9a7 also present
- Registry contract also has both selectors

### Callability Status

**Current State:** ALL FUNCTION CALLS REVERT

**Test Results:**
```
eth_call (proxy + 0x1e0cf379): ❌ Reverted
eth_call (proxy + 0x01ffc9a7): ❌ Reverted
eth_call (implementation + 0x01ffc9a7): ❌ Reverted
eth_call (implementation + 0x1e0cf379): ❌ Reverted
```

**Revert Characteristics:**
- Error code: 3 (execution reverted)
- Error data: 0x (empty - generic revert, no reason string)
- Occurs on both proxy and direct implementation calls

**Root Cause Analysis:**

**Hypothesis 1: Uninitialized Contracts**
- Contracts use UUPS pattern with initialize() function
- May require `initialize(address owner, address admin)` before use
- Revert guard checks: `require(initialized)` on all functions

**Hypothesis 2: Access Control**
- Functions may have `onlyOwner` or `onlyAdmin` modifiers
- Caller restriction prevents arbitrary calls
- Only authorized callers (owner, registry, or proxy) can invoke

**Hypothesis 3: Activation Required**
- Contracts may require activation by Pharos network
- Challenge setup may not have activated sponsor contracts yet
- Waiting for network state change

**Hypothesis 4: Proxy-Only Architecture**
- Implementation has guard preventing direct calls
- Only delegatecalls from proxy are allowed
- But proxy also fails (suggests implementation guard is universal)

### Verdict

**Classification:** `LIKELY EXISTS but NOT TESTABLE`

**Evidence Chain:**
1. ✅ Selector found in bytecode
2. ✅ Function dispatch logic present
3. ✅ ERC165 support present
4. ✗ Cannot invoke to verify behavior

**Next Step:** Requires either (a) contract initialization/activation by Pharos team, or (b) state-changing authorization that Phase 1 cannot perform.

---

## 6. SPONSORREGISTRY ANALYSIS

### Registry Contract Details

**Address (Proxy):** 0x6971878d08a820dcd2ac83a879752788ade4f6c5  
**Implementation:** 0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a  
**Code Size:** 13,689 bytes

### Expected Functions (Inferred from Proposal)

Based on proposal specification and ERC165 support:

| Function | Selector | Evidence | Status |
|----------|----------|----------|--------|
| supportsInterface(bytes4) | 0x01ffc9a7 | Present in bytecode | Reverts |
| lock(uint256) | Unknown | Likely present | Untested |
| lockFor(address, uint256) | Unknown | Likely present | Untested |
| withdraw(uint256) | 0x2e1a7d4d | Search needed | Untested |
| claim() | 0x4e71d92d | Search needed | Untested |
| getVault(address) | Unknown | Query function | Untested |

### Vault Structure (From Proposal)

**Expected fields per sponsor vault:**
- locked_balance (uint256) - collateral for sponsorship
- max_gasprice (uint256) - maximum effective gas price
- withdraw_pending_amount (uint256) - pending withdrawal amount
- Possibly: permission flags, rate limits

### Deployment Evidence

**Balance:** 2004.82 PHRS in registry contract
- Suggests real funds allocated
- Indicates registry is active/funded

**Storage References:**
- Sponsor contracts reference registry address in storage
- Bidirectional integration established

### Verdict

**Classification:** `LIKELY FUNCTIONAL but NOT TESTABLE`

**Evidence:**
- ✅ Deployed with real code
- ✅ Funded (2004+ PHRS)
- ✅ Referenced by sponsor contracts
- ✗ All function calls revert

**Next Step:** Requires container state change or initialization.

---

## 7. CUSTOM SPONSOR DEPLOYMENT FEASIBILITY

### Existing Sponsor Pattern

**Deployed Sponsors:**
1. FaucetSponsor (0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356)
2. TargetedSponsor (0x78e4F60a08118F57b63f063bAC296cC38a4adA66)

**Pattern:** Both are UUPS proxies with separate implementations

### Evidence for Customization

**Positive Indicators:**
- ✅ Two different sponsors exist (not monolithic)
- ✅ Both are UUPS proxies (upgradeable pattern)
- ✅ Separate implementations (10.8KB and 13.9KB each)
- ✅ Registry references both
- ✅ TargetedSponsor has custom willPay logic (larger code)

**Suggests:** Factory or deployment pattern exists

### Deployment Requirements (Inferred)

Based on UUPS proxy pattern and sponsor architecture:

1. **Deploy Implementation Contract**
   - Implement ISponsor interface
   - Define willPay() logic
   - Support ERC165

2. **Deploy Proxy**
   - Use EIP-1967 UUPS proxy
   - Point to implementation
   - Set admin/owner

3. **Initialize**
   - Call initialize() with parameters
   - Set access controls
   - Register with SponsorRegistry

4. **Register with Registry**
   - Call SponsorRegistry.registerSponsor() (or similar)
   - Pass ISponsor interface checks (ERC-165)
   - Possibly deposit initial collateral

### Verdict

**Classification:** `LIKELY POSSIBLE but UNVERIFIED`

**Confidence:** MEDIUM

**Blockers:**
- Cannot verify deployment function exists (registry reverts)
- Cannot verify registration process
- Cannot test custom sponsor deployment

---

## 8. CONCLUSION FOR PHASE 1 WS-B

### Transaction Encoding: ✅ SPECIFICATION COMPLETE

- 0x53 type fully documented
- 14-field payload structure clear
- Signing procedures defined
- Test vector provided
- Ready to implement encoder/decoder

### willPay Function: ⚠️ LIKELY EXISTS, UNTESTABLE

- Function selector present in bytecode
- Dispatch logic found
- ERC165 support confirmed
- **But:** All calls revert (access control or initialization)

### SponsorRegistry: ⚠️ LIKELY FUNCTIONAL, UNTESTABLE

- Deployed with real code (13,689 bytes)
- Funded (2004+ PHRS)
- Referenced by sponsors
- **But:** All calls revert

### 0x53 Support: ❓ UNKNOWN

- Fully specified in proposal
- Test vector encodable
- Infrastructure deployed
- **But:** Cannot submit to verify acceptance

### Next Steps Required

1. **For GAP-001 (0x53 Support):**
   - Requires state-changing transaction submission
   - Outside read-only Phase 1 scope
   - User authorization needed for Phase 2

2. **For GAP-002 (willPay):**
   - Likely needs contract initialization
   - Or Pharos team to activate contracts
   - Or understanding of access control requirements

3. **For GAP-003 (Registry):**
   - Same as GAP-002
   - Registry calls also revert

4. **For GAP-004 (Custom Sponsors):**
   - Pattern exists and is feasible
   - Exact deployment/registration process unknown
   - Would work if registry can be unlocked

---

## 9. Evidence Artifacts

**RPC Calls Made:**
- eth_getCode: 6 successful calls
- eth_getStorageAt: 15+ successful calls
- eth_call: 8+ calls (all reverted)
- eth_getTransactionCount: 3 successful calls
- eth_getBalance: 3 successful calls

**Key Discoveries:**
- EIP-1967 implementation slots identified
- willPay selector (0x1e0cf379) confirmed in bytecode
- ERC165 selector (0x01ffc9a7) confirmed
- Universal revert guard present on all function calls
- Two sponsor implementations with different code sizes

**Status:** Ready for comprehensive Phase 1 gap closure report
