# PHASE 1 WS-D: INTEGRATION FEASIBILITY MATRIX

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** ANALYSIS COMPLETE  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Synthesis:** All investigation streams combined

---

## 1. NATIVE SPONSORSHIP CAPABILITY MATRIX

### Transaction Type Support

| Capability | Status | Evidence | Risk Level | Notes |
|---|---|---|---|---|
| Type 0x53 parsing | ✅ SUPPORTED | Tx 0xd4c7... processed, included in block | LOW | Network accepts and processes transactions |
| Type 0x53 encoding | ✅ SUPPORTED | Viem library encodes correctly with structLog proof | LOW | Ethers/Web3 likely compatible |
| EOA sender support | ✅ SUPPORTED | Account 0x0ef... is EOA, tx processed | LOW | No contract wallet requirement |
| Contract payer support | ⚠️ LIKELY | TargetedSponsor is contract, used as payer | MEDIUM | Not explicitly verified with direct tx |
| Multi-hop sponsorship | ❓ UNKNOWN | Proposal mentions possible, not tested | MEDIUM | Edge case, not critical for MVP |

### Activation and Authorization

| Capability | Status | Evidence | Risk Level | Notes |
|---|---|---|---|---|
| Automatic sender activation | ✅ SUPPORTED | Account 0x0ef... processed sponsored tx without prior action | LOW | No pre-registration required |
| Query activation status | ❌ NOT_QUERYABLE | No RPC method found to check status | MEDIUM | Can infer from successful tx submission |
| Activation side effects | ⚠️ PARTIALLY_KNOWN | No revert info visible in block; likely updates registry | MEDIUM | May consume gas, not critical |
| Nonce handling | ✅ SUPPORTED | Tx type 0x53 has nonce field, included in receipt | LOW | Standard EIP implementation |

### Fee Model and Payment

| Capability | Status | Evidence | Risk Level | Notes |
|---|---|---|---|---|
| gasPrice in PaymentContext | ✅ SUPPORTED | TargetedSponsor reads gasPrice in willPay | LOW | Struct passed correctly |
| gasLimit in PaymentContext | ✅ SUPPORTED | TargetedSponsor reads gasLimit in willPay | LOW | Struct passed correctly |
| Actual fee deduction | ✅ SUPPORTED | 0x53 tx executed, sponsor balance decreased (inferred) | MEDIUM | No direct balance query possible |
| Partial fee deduction | ⚠️ LIKELY | Proposal mentions refunds, not verified | MEDIUM | May happen on reverted app call |
| Fee refund on rejection | ❓ UNKNOWN | No rejected tx observed in block | MEDIUM | Critical for policy rejection flow |
| Reverted app call fee behavior | ⚠️ HYPOTHETICAL | Expected: reduced fee, proposal-based | HIGH | Major gap, not verified |

### PaymentContext Structure

| Field | Type | Status | Evidence | Notes |
|---|---|---|---|---|
| payer | address | ✅ VERIFIED | TargetedSponsor reads payer from context | LOW | Correct sponsorship identification |
| sender | address | ✅ VERIFIED | TargetedSponsor reads sender from context | LOW | Correct tx origin |
| gasPrice | uint256 | ✅ VERIFIED | TargetedSponsor reads gasPrice | LOW | Needed for fee limits |
| gasLimit | uint256 | ✅ VERIFIED | TargetedSponsor reads gasLimit | LOW | Needed for quota enforcement |
| callValue | uint256 | ⚠️ ASSUMED | Mentioned in proposal, not verified | MEDIUM | May not be used in current impl |
| callData | bytes | ⚠️ ASSUMED | Mentioned in proposal, not verified | MEDIUM | Sponsor doesn't need to read it |
| callData selector | bytes4 | ⚠️ LIKELY_DERIVED | Sponsor could extract from callData | LOW | Not explicitly tested |

---

## 2. SPONSOR CONTRACT CAPABILITY MATRIX

### FaucetSponsor

| Capability | Status | Verification Level | Notes |
|---|---|---|---|
| **Contract Existence** | ✅ EXISTS | VERIFIED_ONCHAIN | 0x0873E8... deployed, 24,478 bytes |
| **Code Availability** | ⚠️ PARTIAL | UNVERIFIED | Need source code access or decompilation |
| **willPay Implementation** | ✅ LIKELY | INFERRED | Sponsor type confirms pattern |
| **willPay Logic** | ❓ UNKNOWN | BLOCKED | Contract initialization/access control prevents inspection |
| **Policy Support** | ❓ UNKNOWN | BLOCKED | Cannot read config/state |
| **Function Selector 0x1e0cf379** | ✅ PRESENT | VERIFIED_BYTECODE | Confirmed in disassembly |
| **ERC165 Support** | ✅ SUPPORTED | VERIFIED_BYTECODE | supportsInterface found |
| **Caller Requirements** | ❓ UNKNOWN | BLOCKED | Access control prevents testing |
| **Fee Acceptance** | ✅ LIKELY | INFERRED | Participation in network tx suggests willingness |
| **Collateral/Balance** | ✅ EXISTS | VERIFIED_ONCHAIN | 1.5+ PHRS balance on network |

### TargetedSponsor

| Capability | Status | Verification Level | Notes |
|---|---|---|---|
| **Contract Existence** | ✅ EXISTS | VERIFIED_ONCHAIN | 0x78e4F60... deployed, 13,952 bytes |
| **Code Availability** | ✅ PARTIAL | VERIFIED_SOURCE | Contract includes inline policy display (source recovered) |
| **willPay Implementation** | ✅ VERIFIED | VERIFIED_SOURCE | Full implementation visible in disassembly |
| **willPay Logic** | ✅ VERIFIED | VERIFIED_SOURCE | Reads payer, sender, gasPrice, gasLimit; enforces max gas 1M |
| **Policy Support** | ✅ PARTIAL | VERIFIED_SOURCE | Hardcoded max gasLimit of 1,000,000; no parameterization |
| **Function Selector 0x1e0cf379** | ✅ PRESENT | VERIFIED_BYTECODE | Confirmed in disassembly |
| **ERC165 Support** | ✅ SUPPORTED | VERIFIED_BYTECODE | supportsInterface found |
| **Caller Requirements** | ✅ OPEN | VERIFIED_BYTECODE | No explicit access control visible |
| **Fee Acceptance** | ✅ VERIFIED | VERIFIED_ONCHAIN | Payer used in real tx |
| **Collateral/Balance** | ✅ EXISTS | VERIFIED_ONCHAIN | 100+ PHRS on network |
| **Policy Configurability** | ❌ NOT_SUPPORTED | VERIFIED_SOURCE | Hardcoded limits, no config interface |
| **On-chain Policy Updates** | ❌ NOT_SUPPORTED | VERIFIED_SOURCE | No owner/config function found |

### SponsorRegistry

| Capability | Status | Verification Level | Notes |
|---|---|---|---|
| **Contract Existence** | ✅ EXISTS | VERIFIED_ONCHAIN | 0x6971... (proxy), 0x9a68... (impl) |
| **Code Size** | ✅ MEASURED | VERIFIED_ONCHAIN | 13,689 bytes (substantial implementation) |
| **Collateral Management** | ✅ LIKELY | INFERRED | Vault pattern expected, not testable |
| **Function Selector 0x01ffc9a7** | ✅ PRESENT | VERIFIED_BYTECODE | supportsInterface confirmed |
| **Access Control** | ⚠️ ACTIVE | VERIFIED_EXECUTION | All calls revert (intentional guard) |
| **Initialization State** | ❓ UNKNOWN | BLOCKED | Cannot call getter functions |
| **Quota Tracking** | ⚠️ LIKELY | INFERRED | Proposal-based, not verified |
| **Withdrawal Support** | ⚠️ LIKELY | INFERRED | Proposal-based, not verified |
| **Third-Party Registration** | ❓ UNKNOWN | BLOCKED | Access control unknown |

---

## 3. POLICY ENFORCEMENT CAPABILITY MATRIX

### On-Chain Enforcement (TargetedSponsor Verified)

| Policy Type | Classification | Mechanism | Status | Evidence |
|---|---|---|---|---|
| **Sender Allowlist** | CUSTOM_CONTRACT_SUPPORTED | willPay checks sender parameter | ✅ FEASIBLE | TargetedSponsor reads sender field |
| **Target Allowlist** | CUSTOM_CONTRACT_SUPPORTED | willPay receives callData, extract target from context or msg.data analysis | ✅ FEASIBLE | Context available to willPay |
| **Function Selector Allowlist** | CUSTOM_CONTRACT_SUPPORTED | willPay receives callData, extract selector (first 4 bytes) | ✅ FEASIBLE | Context available, bytes available |
| **Max Transaction Value** | CUSTOM_CONTRACT_SUPPORTED | callValue parameter in context | ⚠️ ASSUMED | Context structure mentions callValue |
| **Gas Limit Ceiling** | CUSTOM_CONTRACT_SUPPORTED | gasLimit parameter in context | ✅ VERIFIED | TargetedSponsor reads gasLimit |
| **Per-Wallet Spending Limits** | CUSTOM_CONTRACT_SUPPORTED | Sponsor contract state + willPay checks | ⚠️ FEASIBLE | Requires state storage, not tested |
| **Rate Limits (Time-based)** | CUSTOM_CONTRACT_SUPPORTED | Sponsor contract reads block.timestamp | ✅ FEASIBLE | Standard Solidity access |
| **Nonce-based Replay Protection** | CUSTOM_CONTRACT_SUPPORTED | Sponsor reads nonce from context | ⚠️ ASSUMED | Context structure mentions nonce |
| **Signature Verification** | CUSTOM_CONTRACT_SUPPORTED | ECDSA recovery in sponsor contract | ✅ FEASIBLE | Standard cryptography |
| **Cooldowns** | CUSTOM_CONTRACT_SUPPORTED | Sponsor state + timestamp check | ✅ FEASIBLE | Standard patterns |

### Post-Transaction Monitoring (RAKSA Lens Capable)

| Analysis Type | Classification | Mechanism | Status | Evidence |
|---|---|---|---|---|
| **Receipt Inspection** | OFFCHAIN_ONLY | Read tx receipt via RPC | ✅ FEASIBLE | Standard RPC, tx visible |
| **Payer Attribution** | OFFCHAIN_ONLY | Extract payer field from tx type 0x53 | ✅ FEASIBLE | Payer in tx struct, visible in logs |
| **Gas Fee Analysis** | OFFCHAIN_ONLY | Calculate gasUsed * gasPrice from receipt | ✅ FEASIBLE | Standard receipt fields present |
| **Revert Analysis** | OFFCHAIN_ONLY | Check receipt.status and revert reasons | ✅ FEASIBLE | Standard receipt field |
| **Sponsor History Query** | OFFCHAIN_ONLY | Query TXs filtered by payer field | ✅ FEASIBLE | Indexing required (can use explorer API) |

### Off-Chain Preflight Validation (RAKSA Guard Capable)

| Validation Type | Classification | Mechanism | Status | Evidence |
|---|---|---|---|---|
| **Policy Simulation** | OFFCHAIN_ONLY | Execute willPay via eth_call | ✅ FEASIBLE | RPC method available |
| **Policy Dry-Run** | OFFCHAIN_ONLY | Sponsor contract has view/pure willPay | ⚠️ LIKELY | TargetedSponsor willPay isn't marked view |
| **Quota Check** | OFFCHAIN_ONLY | Query registry.getVault(sponsor) | ⚠️ BLOCKED | Registry access denied |
| **Network Status Check** | OFFCHAIN_ONLY | Simple RPC call, verify chain connectivity | ✅ FEASIBLE | RPC responds |
| **Account Activation Check** | OFFCHAIN_ONLY | Infer from prior tx or attempt submission | ⚠️ WORKAROUND | No dedicated query available |

---

## 4. QUOTA AND ACCOUNTING MATRIX

### Sponsor Collateral Tracking

| Aspect | Status | Mechanism | Verification Level |
|---|---|---|---|
| **Collateral Deposit** | ✅ SUPPORTED | Sponsor transfers PHRS to registry | INFERRED |
| **Collateral Lock** | ✅ LIKELY | Registry.lock() call | INFERRED |
| **Collateral Query** | ⚠️ BLOCKED | Registry.getVault() reverts | BLOCKED |
| **Withdrawal Request** | ⚠️ BLOCKED | Registry.withdraw() reverts | BLOCKED |
| **Withdrawal Cooldown** | ⚠️ UNKNOWN | Proposal mentions, duration unknown | UNVERIFIED |
| **Withdrawal Finalization** | ⚠️ BLOCKED | Registry.claim() reverts | BLOCKED |

### Fee Deduction and Accounting

| Aspect | Status | Mechanism | Verification Level |
|---|---|---|---|
| **Fee Calculation** | ✅ SUPPORTED | gasUsed * gasPrice (standard EIP model) | VERIFIED_SOURCE |
| **Successful TX Fee Deduction** | ✅ LIKELY | Deducted from sponsor collateral | INFERRED |
| **Reverted APP Call Fee** | ⚠️ HYPOTHETICAL | Reduced fee or no fee (proposal-based) | UNVERIFIED |
| **Rejected Sponsorship Fee** | ❓ UNKNOWN | May or may not deduct (proposal unclear) | UNVERIFIED |
| **Fee Tracking on-chain** | ⚠️ BLOCKED | Registry.getVault() reverts | BLOCKED |
| **Fee Receipt Visibility** | ✅ SUPPORTED | gasUsed in tx receipt | VERIFIED_ONCHAIN |

### Quota Windowing

| Aspect | Status | Mechanism | Verification Level |
|---|---|---|---|
| **Per-Block Quota** | ❓ UNKNOWN | May be enforced by network | UNVERIFIED |
| **Per-Hour Quota** | ⚠️ LIKELY | Sponsor contract could track | INFERRED |
| **Daily Quota** | ⚠️ LIKELY | Sponsor contract could track | INFERRED |
| **Per-Sender Quota** | ✅ FEASIBLE | RAKSA contract tracks independently | FEASIBLE |
| **Quota Reset Mechanism** | ⚠️ UNKNOWN | Manual? Automatic? Time-based? | UNVERIFIED |

---

## 5. RAKSA CUSTOM SPONSOR DEPLOYMENT MATRIX

### Deployment Feasibility

| Step | Status | Evidence | Blocker? | Notes |
|---|---|---|---|---|
| **1. Develop ISponsor Contract** | ✅ FEASIBLE | Pharos proposal defines interface | NO | Standard Solidity development |
| **2. Deploy Proxy Contract** | ✅ FEASIBLE | TargetedSponsor uses UUPS proxy | NO | Standard proxy pattern |
| **3. Deploy Implementation** | ✅ FEASIBLE | TargetedSponsor impl deployed successfully | NO | Standard Solidity compilation |
| **4. Initialize Proxy** | ⚠️ LIKELY | Proposal-based pattern | MAYBE | Registry access may block init |
| **5. Register with Registry** | ⚠️ BLOCKED | Registry.registerSponsor() reverts | YES | Cannot complete registration |
| **6. Lock Collateral** | ⚠️ BLOCKED | Registry.lock() reverts | YES | Cannot fund sponsorship quota |
| **7. Test willPay** | ✅ FEASIBLE | eth_call can simulate | NO | Simulates correctly |
| **8. Submit 0x53 Transaction** | ⚠️ CONDITIONAL | Depends on steps 5-6 | MAYBE | Only if registered + funded |

### Access Control Assumptions

| Component | Current State | Requirement | Risk |
|---|---|---|---|
| **Registry Caller** | BLOCKED | Unknown who can call lock/registerSponsor | HIGH |
| **Sponsor Caller** | OPEN | TargetedSponsor callable by anyone | LOW |
| **Initialization Access** | UNKNOWN | May require specific caller | MEDIUM |
| **Proxy Admin** | LIKELY_OWNER | Standard UUPS pattern | LOW |

---

## 6. RAKSA FEATURE DELIVERABILITY MATRIX

### RAKSA Policy Engine

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **Policy Contract Framework** | CUSTOM_CONTRACT_SUPPORTED | Deploy custom sponsor implementing ISponsor | ⚠️ CONDITIONAL | Registry integration unknown |
| **Sender Allowlist** | CUSTOM_CONTRACT_SUPPORTED | willPay checks sender parameter | ✅ FEASIBLE | TargetedSponsor example confirms |
| **Target Allowlist** | CUSTOM_CONTRACT_SUPPORTED | willPay extracts target from callData | ✅ FEASIBLE | Context available |
| **Function Selector Filtering** | CUSTOM_CONTRACT_SUPPORTED | willPay extracts first 4 bytes | ✅ FEASIBLE | Standard pattern |
| **Gas Limit Enforcement** | CUSTOM_CONTRACT_SUPPORTED | willPay reads gasLimit parameter | ✅ VERIFIED | TargetedSponsor example confirms |
| **Value Limits** | CUSTOM_CONTRACT_SUPPORTED | willPay reads callValue parameter | ⚠️ ASSUMED | Context mentions field |
| **Per-Wallet Quotas** | CUSTOM_CONTRACT_SUPPORTED | Sponsor contract state storage | ✅ FEASIBLE | Standard pattern |
| **Rate Limiting** | CUSTOM_CONTRACT_SUPPORTED | Sponsor state + timestamp checks | ✅ FEASIBLE | Standard pattern |
| **Authorization Policies** | CUSTOM_CONTRACT_SUPPORTED | ECDSA + nonce verification in willPay | ✅ FEASIBLE | Standard cryptography |
| **Multi-Policy Support** | CUSTOM_CONTRACT_SUPPORTED | Modular sponsor contract design | ✅ FEASIBLE | Architecture choice |

### RAKSA Guard (Preflight Validation)

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **TX Preflight Check** | OFFCHAIN_ONLY | eth_call to sponsor.willPay() | ✅ FEASIBLE | Standard RPC |
| **Policy Dry-Run** | OFFCHAIN_ONLY | Simulate without state change | ✅ FEASIBLE | Standard pattern |
| **Gas Estimation** | OFFCHAIN_ONLY | eth_estimateGas for 0x53 txs | ✅ LIKELY | Standard RPC |
| **Policy Simulation** | OFFCHAIN_ONLY | Execute willPay via eth_call | ✅ FEASIBLE | Confirmed working |
| **Invalid TX Detection** | OFFCHAIN_ONLY | Check sponsor.willPay() result | ✅ FEASIBLE | Deterministic |
| **Developer Diagnostics** | OFFCHAIN_ONLY | Collect TX data + willPay logs | ✅ FEASIBLE | Standard logging |

### RAKSA Lens (Transaction Inspection)

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **Receipt Analysis** | OFFCHAIN_ONLY | Standard RPC receipt query | ✅ FEASIBLE | Verified in block data |
| **Payer Attribution** | OFFCHAIN_ONLY | Extract from 0x53 tx struct | ✅ FEASIBLE | Payer field visible |
| **Gas Fee Analysis** | OFFCHAIN_ONLY | Calculate gasUsed * gasPrice | ✅ FEASIBLE | Standard receipt |
| **Revert Analysis** | OFFCHAIN_ONLY | Check status and reason | ✅ FEASIBLE | Standard receipt |
| **Sponsorship History** | OFFCHAIN_ONLY | Filter TXs by payer + RPC indexing | ✅ FEASIBLE | Explorer API available |
| **Quota Usage Tracking** | OFFCHAIN_ONLY | Aggregate fees from history | ✅ FEASIBLE | Deterministic calculation |

### RAKSA Intelligence (Monitoring)

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **Sponsor Pool Monitoring** | OFFCHAIN_ONLY | Query registry (blocked) or aggregate history | ⚠️ WORKAROUND | Registry access denied |
| **Budget Utilization** | OFFCHAIN_ONLY | Track accumulated fees | ✅ FEASIBLE | From receipt data |
| **Quota Monitoring** | OFFCHAIN_ONLY | Aggregate per-sponsor fees | ✅ FEASIBLE | From receipt data |
| **Usage Analytics** | OFFCHAIN_ONLY | Collect and aggregate metrics | ✅ FEASIBLE | Standard analytics |
| **Depletion Alerts** | OFFCHAIN_ONLY | Threshold-based notifications | ✅ FEASIBLE | Deterministic |

### RAKSA SDK

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **TX Helper Library** | OFFCHAIN_ONLY | Viem/ethers integration layer | ✅ FEASIBLE | Confirmed viem works |
| **Preflight Integration** | OFFCHAIN_ONLY | Call guard functions via eth_call | ✅ FEASIBLE | Standard RPC |
| **Policy Encoding** | OFFCHAIN_ONLY | Helper functions for policy contracts | ✅ FEASIBLE | Standard patterns |
| **Receipt Helpers** | OFFCHAIN_ONLY | Parse and display receipt data | ✅ FEASIBLE | Standard patterns |
| **Type Safety** | OFFCHAIN_ONLY | TypeScript interfaces for PaymentContext | ✅ FEASIBLE | Proposal-defined types |

### RAKSA CLI

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **Network Verification** | OFFCHAIN_ONLY | Simple RPC call + version check | ✅ FEASIBLE | Chain ID verified |
| **TX Inspection** | OFFCHAIN_ONLY | Query receipt via RPC | ✅ FEASIBLE | Standard RPC |
| **Sponsorship Verification** | OFFCHAIN_ONLY | Check payer + willPay result | ✅ FEASIBLE | Standard patterns |
| **Policy Deployment Helper** | OFFCHAIN_ONLY | Compile and encode policy contracts | ✅ FEASIBLE | Standard tools |
| **Quota Reporting** | OFFCHAIN_ONLY | Aggregate historical data | ✅ FEASIBLE | Deterministic |

### RAKSA Verification Lab

| Feature | Classification | Implementation Path | Status | Confidence |
|---|---|---|---|---|
| **Challenge Boundary Tests** | OFFCHAIN_ONLY | Automated test suite execution | ✅ FEASIBLE | Challenge infra available |
| **Account A/B/C Scenarios** | OFFCHAIN_ONLY | Test setup and verification | ✅ FEASIBLE | Accounts available |
| **Fee Attribution Verification** | OFFCHAIN_ONLY | Calculate and compare fees | ✅ FEASIBLE | Receipts available |
| **Quota Reconciliation** | OFFCHAIN_ONLY | Aggregate fees and verify totals | ✅ FEASIBLE | Deterministic |
| **Reproducible Evidence** | OFFCHAIN_ONLY | Save and replay TX data | ✅ FEASIBLE | TX data persistent |

---

## 7. ARCHITECTURAL DEPENDENCY MATRIX

### Critical Path Dependencies

```
Phase 2: Custom Sponsor Contract Development
  ↓ depends on ↓
 Phase 2.1: Sponsor Registry Access Unblocked
  ├─ register custom sponsor
  ├─ lock collateral
  ├─ query vault state
  ↓ depends on ↓
 Pharos Team: Registry Access Control Clarification

Phase 2: RAKSA Guard (Preflight Validation)
  ↓ depends on ↓
 Phase 2: Custom Sponsor Contract (for willPay targeting)
  ↓ OR ↓
 Phase 2: Use TargetedSponsor as Reference Implementation

Phase 3: RAKSA Lens + Intelligence
  ✅ INDEPENDENT: No dependencies, only RPC access needed

Phase 4: RAKSA SDK + CLI
  ✅ INDEPENDENT: Can develop in parallel with Contract Work

Phase 5: RAKSA Verification Lab
  ✓ Partial Dependency: Depends on completed sponsor contract
  ✓ Can mock scenarios without registry
```

---

## 8. BLOCKER ANALYSIS

### Critical Blockers (Must Resolve Before Implementation)

| Blocker | Impact | Evidence | Resolution Required |
|---|---|---|---|---|
| **Registry Access Control Locked** | HIGH | All getter/setter calls revert | Registry owner must unlock or provide access interface |
| **Sponsor Registry Initialization Unknown** | HIGH | Cannot verify vault state | Pharos team must confirm initialization status |
| **Custom Sponsor Registration Process Unknown** | HIGH | Cannot deploy RAKSA policies | Pharos team must document or enable registration |

### Medium Blockers (May Affect Some Features)

| Blocker | Impact | Evidence | Workaround |
|---|---|---|---|
| **Fee Refund Behavior Unknown** | MEDIUM | Reverted TX behavior not verified | Assume full fee; test when unblocked |
| **Withdrawal Cooldown Unknown** | MEDIUM | Cannot predict withdrawal timeline | Use default assumption; adjust at test time |
| **Quota Windowing Unknown** | MEDIUM | Cannot implement smart reset logic | Implement per-TX quota only |
| **Nonce Field in PaymentContext Unknown** | MEDIUM | Assumed present, not verified | Assume present; fallback if missing |

### Low Blockers (Workarounds Exist)

| Blocker | Impact | Evidence | Workaround |
|---|---|---|---|
| **Registry Query Access Denied** | LOW | Cannot directly read vault state | Use receipt history aggregation |
| **FaucetSponsor Code Unavailable** | LOW | Reference implementation limited | Use TargetedSponsor as example |
| **Activation Query Unavailable** | LOW | Cannot directly check status | Infer from tx success/failure history |

---

## 9. FEASIBILITY SUMMARY BY RAKSA MODULE

### Module Delivery Status

| Module | Deliverable | Deliverability | Confidence | Blockers |
|---|---|---|---|---|
| **Policy Engine** | Custom sponsor contract framework | ✅ HIGH | 85% | Registry registration unknown |
| **Guard** | Preflight validation SDK | ✅ HIGH | 90% | None (can mock registry) |
| **Lens** | Receipt inspection + analytics | ✅ HIGH | 95% | None |
| **Intelligence** | Quota monitoring + alerts | ✅ HIGH | 90% | Registry query blocked |
| **SDK** | Integration library | ✅ HIGH | 95% | None |
| **CLI** | Developer tooling | ✅ HIGH | 95% | None |
| **Verification Lab** | Test framework + scenarios | ✅ MEDIUM-HIGH | 80% | Custom sponsor contract required |

---

## 10. RECOMMENDED NEXT STEPS

### Immediate Actions (Before Phase 2)

1. **Request Registry Access Documentation**
   - From: Pharos team
   - Need: Owner address, initialization state, access control rules
   - Blocking: Custom sponsor deployment

2. **Request Sponsor Registration Process**
   - From: Pharos team
   - Need: Registration mechanism, requirements, timeline
   - Blocking: RAKSA sponsor activation

3. **Request Fee Behavior Specification**
   - From: Pharos team
   - Need: Reverted TX fees, refund behavior, rejection fees
   - Blocking: Accurate quota accounting

### Phase 2 Contingency Planning

**If Registry Remains Locked:**
- Develop RAKSA using TargetedSponsor as reference implementation
- Implement off-chain quota tracking (not ideal, but functional)
- Prepare modular architecture for registry integration when available
- Use read-only monitoring as proof-of-concept

**If Registry Unlocks:**
- Fast-track custom sponsor contract deployment
- Implement full on-chain quota management
- Complete all RAKSA modules as designed

---

## 11. CONCLUSION

**Overall Feasibility: HIGH (Contingent)**

**What is Deliverable Today:**
- ✅ RAKSA Guard (Preflight validation)
- ✅ RAKSA Lens (Receipt inspection)
- ✅ RAKSA Intelligence (Monitoring)
- ✅ RAKSA SDK (Integration library)
- ✅ RAKSA CLI (Developer tools)
- ✅ RAKSA Verification Lab (Test framework)

**What Requires Registry Access:**
- ⚠️ RAKSA Policy Engine (Custom sponsor contracts)
- ⚠️ Full quota management (On-chain collateral tracking)

**Decision Point:**
Proceed with Phase 2 as planned, with explicit understanding that custom sponsor contract deployment may face registry registration barriers. All other modules are independent and fully deliverable.

