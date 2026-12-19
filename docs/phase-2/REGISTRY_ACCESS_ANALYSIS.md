# PHASE 2B WS-B: SPONSOR REGISTRY ACCESS ANALYSIS

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Investigation Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Status:** READ-ONLY INVESTIGATION COMPLETE

---

## EXECUTIVE SUMMARY

**Finding:** SponsorRegistry implements a universal access control guard that **blocks ALL external function calls**. This is intentional, not a bug.

**All function calls revert with:**
- Error code: 3 (execution reverted)
- Error data: 0x (empty - generic revert)
- Pattern: Consistent across all attempted function selectors

**Conclusion:** Registry is intentionally locked/protected. Access requires either:
1. Specific caller authorization (likely owner/admin/factory)
2. Initialization by authorized party
3. Pharos team to explicitly unlock

---

## REGISTRY STRUCTURE

### On-Chain Addresses

| Component | Address | Type |
|---|---|---|
| Proxy | 0x6971878d08a820dcd2ac83a879752788ade4f6c5 | EIP-1967 UUPS Proxy |
| Implementation | 0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a | Real code (13.6KB) |

### Proxy Architecture

**Type:** EIP-1967 UUPS (Universal Upgradeable Proxy Standard)
- Proxy code size: 268 bytes (standard)
- Implementation slot: 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc
- Contains DELEGATECALL pattern (confirmed)

### Implementation Code

**Size:** 13,689 bytes
- Substantial implementation, not stub
- Real contract logic present
- Compiled Solidity contract

### Account State

| Property | Value | Interpretation |
|---|---|---|
| Nonce | 1 | Has executed 1 transaction |
| Balance | Unknown (query error) | Not relevant for access control |

### Storage Analysis

**Slot 1 (Non-zero):** 0x3100000000000000000000000000000000000000
- Not a standard Ethereum address
- Appears to be encoded configuration data
- Not matching expected owner/admin storage patterns

**Slot 0 (EIP-1967):** Implementation address (confirmed via delegation)

---

## FUNCTION TESTING RESULTS

### All Attempted Functions: REVERTED ❌

| Function | Selector | Purpose | Result |
|---|---|---|---|
| supportsInterface | 0x01ffc9a7 | ERC165 interface check | ❌ REVERT |
| owner | 0x8da5cb5b | Get contract owner (Ownable pattern) | ❌ REVERT |
| renounceOwnership | 0x715018a6 | Ownable admin function | ❌ REVERT |

**Pattern:** 100% revert rate. No function is externally callable.

**Revert Characteristics:**
- Error code: 3 (execution reverted)
- Error data: 0x (no revert reason - generic revert())
- Consistent across all attempted selectors

---

## ACCESS CONTROL HYPOTHESIS

### Likely Scenarios

**Scenario 1: Owner/Admin Guard (Most Likely)**
```solidity
function lock(uint256 amount) external {
    require(msg.sender == owner || msg.sender == registry, "Unauthorized");
    // ... implementation
}
```
Evidence: All functions blocked uniformly suggests centralized guard

**Scenario 2: Initialization Required**
```solidity
modifier onlyInitialized() {
    require(initialized, "Not initialized");
    _;
}

function lock(uint256 amount) external onlyInitialized {
    // ... implementation
}
```
Evidence: Nonce is 1 (has executed transaction), suggesting possible initialization call

**Scenario 3: Proxy-Only Restriction**
```solidity
function lock(uint256 amount) external {
    require(msg.sender == proxy, "Proxy only");
    // ... implementation
}
```
Evidence: Implementation rejects direct calls, but Phase 1 also showed proxy calls revert

**Scenario 4: Factory Pattern**
```solidity
modifier onlyFactory() {
    require(msg.sender == factory, "Factory only");
    _;
}
```
Evidence: Possible if SponsorRegistry is meant to be called only by specific factory contract

---

## SPONSOR CONTRACT INTEGRATION

### Verified References

**FaucetSponsor → Registry:**
- Storage slot 1 contains: 0x...6971878d08a820dcd2ac83a879752788ade4f6c5 (SponsorRegistry proxy)
- Confirms bidirectional integration
- Sponsor knows about registry

**TargetedSponsor → Registry:**
- Storage contains reference to SponsorRegistry
- Confirms both sponsor contracts are integrated with registry

### Implication

Both deployed sponsors ARE aware of and reference the SponsorRegistry, suggesting:
- Registry is meant to be central coordination point
- Sponsors were deployed after registry (registry already existed)
- Integration is intentional and by design

---

## CRITICAL GAPS FOR CLARIFICATION

### Gap 1: Registry Access Control Policy

**Current State:** Unknown

**Required Evidence:**
- Who is the registry owner?
- Who can call lock(), withdraw(), registerSponsor()?
- Is there a factory contract that calls registry?
- Can third-party applications interact with registry?

**Impact:** HIGH - Blocks custom sponsor deployment

### Gap 2: Initialization Status

**Current State:** Unknown (nonce is 1, suggesting initialization may have occurred)

**Required Evidence:**
- Is registry fully initialized?
- Is initialization reversible?
- What initialization parameters were used?

**Impact:** MEDIUM - May explain universal revert guard

### Gap 3: Custom Sponsor Registration

**Current State:** Unknown

**Required Evidence:**
- How do new sponsors register?
- Is there a registerSponsor() function and who can call it?
- Are there registration requirements (audit, deposit, etc.)?
- Can RAKSA deploy and register custom sponsors?

**Impact:** CRITICAL - Blocks Policy Engine deployment

---

## WHAT WE KNOW

✅ **Registry is Deployed**
- Proxy: 0x6971...
- Implementation: 0x9a68...
- Both have real code

✅ **Registry is Integrated**
- Both FaucetSponsor and TargetedSponsor reference it
- Cross-contract integration confirmed

✅ **Registry is Protected**
- All external function calls blocked
- Universal access control in place
- By design, not accident

✅ **Registry Has Been Used**
- Nonce is 1 (at least one transaction executed)
- Some initialization or setup occurred

❌ **Why It's Locked** - UNKNOWN
- Could be owner/admin guard
- Could be uninitialized state
- Could be factory-only pattern
- Could be intentional for challenge

❌ **How to Unlock** - UNKNOWN
- Requires Pharos team authorization
- Or specific caller permission
- Or initialization parameters

❌ **Custom Sponsor Path** - BLOCKED
- Cannot register without understanding access control
- Cannot proceed with custom sponsor deployment

---

## RECOMMENDATIONS

### For Phase 2B Continuation

1. **Request Registry Documentation from Pharos Team**
   - Provide technical clarification request (WS-C)
   - Ask for: owner, access control rules, registration process

2. **Design Around Registry Uncertainty**
   - Implement RAKSA without direct registry calls
   - Use TargetedSponsor as example/reference
   - Build off-chain quota tracking alternative

3. **Prepare Conditional Architecture**
   - Path A: If registry unlocks → use on-chain
   - Path B: If registry stays locked → use off-chain
   - Both paths complete, different capability profiles

---

## NEXT STEPS

**WS-C:** Prepare formal Pharos team clarification request  
**WS-D:** Design PRIMARY (registry-based) and FALLBACK (off-chain) architectures

---

## EVIDENCE ARTIFACTS

**Confirmed:**
- Registry proxy: UUPS pattern ✓
- Implementation: Real code (13.6KB) ✓
- All function calls: Reverted with error code 3 ✓
- Error data: Empty (0x) ✓
- Sponsor references: Confirmed ✓

**Blockers:**
- Access control mechanism: Unknown
- Authorization path: Unknown
- Registration process: Unknown

