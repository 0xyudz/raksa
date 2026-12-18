# IMPLEMENTATION PLAN

> **Historical document — readiness language corrected (R15.1).** This file is
> a Phase 0 / Phase 2C planning artefact written on 2026-12-08, before the tool
> was built. Any statement below that treats the project as finished or
> deployable to mainnet described an INTENDED end state, not a verified one,
> and has been corrected in place where it was stated as fact.
>
> The currently verified deployment profile is a **local operator tool**:
> loopback-only, single operator, no authentication, no tenant isolation.
> Hosted multi-user deployment is **DEFERRED**. Passing automated tests is not
> evidence of production readiness, and no such claim is made by this
> repository.

**Status:** PHASE 0 DESIGN  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Target:** Complete, production-minded RAKSA product on testnet

---

## Overview

This plan provides a phased approach to implementing RAKSA from discovery through production deployment on Pharos Atlantic Testnet. Each phase has clear objectives, dependencies, deliverables, and acceptance criteria.

**Critical Assumption:** Phases 1-3 assume closure of GAP-001 through GAP-005 with positive verification. Alternative path provided if critical gaps cannot close.

---

## Phase Dependency Tree

```
Phase 0: Discovery (CURRENT)
    ↓
Phase 1: Gap Closure & Infrastructure
    ↓
Phase 2: Core SDK & Guard (Parallel work possible)
    ├─→ Phase 2A: SDK Development
    ├─→ Phase 2B: Guard Development
    ├─→ Phase 2C: Policy Contract Template
    └─→ Phase 2D: Test Suite
    ↓
Phase 3: Pilot Policy & End-to-End
    ├─→ Deploy pilot policy contract
    ├─→ End-to-end transaction flow
    ├─→ Verification lab setup
    └─→ Testnet public beta
    ↓
Phase 4: Monitoring & Intelligence
    ├─→ RAKSA Intelligence service
    ├─→ Sponsor pool monitoring
    ├─→ Quota tracking
    └─→ Alerting system
    ↓
Phase 5: Dashboard & CLI
    ├─→ RAKSA CLI tools
    ├─→ RAKSA Dashboard (optional)
    └─→ Documentation & examples
    ↓
Phase 6: Production Hardening
    ├─→ Security audit
    ├─→ Performance optimization
    ├─→ Disaster recovery
    └─→ Mainnet preparation
```

---

## PHASE 0: Technical Discovery ✅ IN PROGRESS

**Duration:** 1 week  
**Team:** 1 technical writer + 1 engineer  
**Status:** 60% complete

### Objectives

✓ Map Pharos Atlantic v18.0 technical capabilities  
✓ Identify critical gaps blocking implementation  
✓ Design two implementation architectures (PRIMARY + FALLBACK)  
✓ Classify all RAKSA features by capability  
✓ Create implementation roadmap

### Deliverables

- [x] PHAROS_TECHNICAL_BASELINE.md (network state, confirmed facts)
- [x] TECHNICAL_GAP_REPORT.md (17 gaps ranked by severity)
- [x] RAKSA_ARCHITECTURE.md (PRIMARY + FALLBACK designs)
- [x] FEATURE_MATRIX.md (all features classified)
- [x] IMPLEMENTATION_PLAN.md (this document)

### Acceptance Criteria

- [x] All 5 required documents produced
- [x] Evidence hierarchy followed (actual > source > doc > inferred)
- [x] Critical gaps clearly identified
- [x] No features claimed without evidence
- [ ] User reviews and approves approach

### Risks

- **Risk:** Network infrastructure incomplete (identical sponsor bytecode)
  - **Mitigation:** Phase 1 closure of GAP-001, GAP-002, GAP-003
- **Risk:** 0x53 not actually supported on testnet
  - **Mitigation:** Explicitly test before proceeding to Phase 2
- **Risk:** Cannot deploy custom sponsors
  - **Mitigation:** Switch to FALLBACK architecture (pre-designed)

### Next Steps

1. **[BLOCKER] User reviews and approves Phase 0 findings**
2. User confirms: Proceed with PRIMARY or FALLBACK or BOTH architectures?
3. Proceed to Phase 1

---

## PHASE 1: Gap Closure & Infrastructure Setup

**Duration:** 1-2 weeks  
**Team:** 1 engineer (protocol)  
**Prerequisite:** Phase 0 complete, user approval  
**Blocking:** Phases 2-6

### Objectives

✓ Verify network actually supports 0x53 transactions  
✓ Verify willPay function works as specified  
✓ Verify SponsorRegistry is functional  
✓ Determine if custom sponsors can be deployed  
✓ Set up development environment

### Deliverables

#### 1.1 GAP-001 Closure Report: 0x53 Acceptance

**Verification Steps:**
1. Build 0x53 transaction encoder (use proposal spec)
2. Construct minimal valid 0x53 transaction:
   - sender = test account
   - payer = sponsor account with vault funds
   - to = simple test contract (counter)
   - data = increment function call
3. Submit via `eth_sendRawTransaction`
4. Verify inclusion in block
5. Verify receipt generated
6. Verify payer balance affected

**Success Criteria:**
- Transaction accepted by network
- Mined in block
- Receipt has correct format
- Status = 1 (success)
- Payer vault debited

**Failure Criteria:**
- Rejected at admission
- Reverted with specific error
- Not included in block
- Format issues

**Output:** `GAP_001_VERIFICATION.md` (evidence-backed, detailed logs)

---

#### 1.2 GAP-002 Closure Report: willPay Function

**Verification Steps:**
1. If possible, decode 268-byte contract bytecode
   - Determine if it's a proxy (look for delegatecall)
   - If proxy, find and fetch implementation
2. Construct valid PaymentContext struct
3. Build calldata for `willPay(PaymentContext)`
4. Call via `eth_call` with correct input
5. Analyze result (true/revert/other)
6. If revert, capture reason via trace/debug methods

**Success Criteria:**
- Function exists and responds
- Returns `true` with valid input
- Authorization prevents invalid transactions

**Failure Criteria:**
- Function does not exist
- Always reverts
- Returns wrong format
- Cannot determine from bytecode

**Output:** `GAP_002_VERIFICATION.md` (function spec, test vectors, results)

---

#### 1.3 GAP-003 Closure Report: SponsorRegistry Functional

**Verification Steps:**
1. Locate actual registry implementation
2. Identify all public functions
3. For each function, attempt valid call with minimal input
4. Query vault state structure
5. Attempt to mutate state (deposit, withdraw)
6. Verify persistence across blocks

**Success Criteria:**
- Registry can accept deposits (lock)
- Registry can query vault state
- Vault tracking works
- State persists

**Failure Criteria:**
- Cannot deposit
- Cannot query
- Registry broken/incomplete

**Output:** `GAP_003_VERIFICATION.md` (registry ABI, state structure, functional test results)

---

#### 1.4 GAP-004 Closure Report: Custom Sponsor Deployment

**Verification Steps:**
1. Search for factory contract (if clones pattern)
2. Determine registration requirements
3. Deploy minimal ISponsor contract
4. Attempt registration with registry
5. Verify registration succeeds or document why it fails
6. Query if newly deployed sponsor can receive transactions

**Success Criteria:**
- Custom sponsor deployable
- Registration succeeds
- Can be used as payer in 0x53 transactions

**Failure Criteria:**
- Cannot deploy
- Registration blocked
- Cannot be used

**Output:** `GAP_004_VERIFICATION.md` (deployment guide, registration process, evidence)

---

#### 1.5 Development Environment Setup

**Deliverables:**
- [ ] GitHub repository initialized (preserve this empty raksa/ directory)
- [ ] Foundry setup for Solidity development
- [ ] TypeScript/Node.js environment configured
- [ ] RPC credentials configured for Atlantic testnet
- [ ] Test accounts set up with testnet funds
- [ ] ethers.js v6 / web3.py installed
- [ ] Hardhat/Foundry local forking configured (optional, for testing)

**Output:** `README.md` with setup instructions

---

### Acceptance Criteria

**All-or-Nothing Gate:** Phases 2-6 BLOCKED until all 5 gap verifications complete.

- [ ] GAP-001 verified (0x53 works) OR explicitly documented as unsupported
- [ ] GAP-002 verified (willPay works) OR explicitly documented as not implemented
- [ ] GAP-003 verified (Registry functional) OR explicitly documented as incomplete
- [ ] GAP-004 verified (custom deploy works) OR decided to use FALLBACK
- [ ] Development environment ready
- [ ] All verification reports signed off

### Risks

- **Risk:** Network not ready for integration
  - **Mitigation:** GAP verification will determine this conclusively
  - **Fallback:** Use FALLBACK architecture (off-chain policy)
  
- **Risk:** Critical bugs in Pharos implementation
  - **Mitigation:** Report to Pharos team, adjust expectations
  
- **Risk:** Gaps cannot be closed due to incomplete documentation
  - **Mitigation:** Contact Pharos team directly for clarification

### Success Criteria Checklist

```
[ ] 0x53 transactions accepted by testnet
[ ] willPay function callable and working
[ ] SponsorRegistry operationa and accepting deposits
[ ] Custom sponsor contracts can be deployed and used
[ ] Team can construct, sign, and submit valid transactions
```

---

## PHASE 2: Core SDK & Guard Development

**Duration:** 2-3 weeks  
**Team:** 2 engineers (SDK lead + Guard specialist), 1 QA  
**Prerequisite:** Phase 1 closure with positive verification  
**Can start:** After GAP-001 and partial GAP-004 (know the direction)

### 2A: RAKSA SDK Development

#### Objectives

✓ Implement 0x53 transaction encoder/decoder  
✓ Implement signer support (sender + payer)  
✓ Implement preflight validation logic  
✓ Implement RPC submission helpers  
✓ Support both PRIMARY and FALLBACK architectures

#### Deliverables

**TypeScript/JavaScript SDK Package (`@raksa/sdk`)**

```typescript
// Core classes
export class RAKSAClient {
    constructor(config: RAKSAConfig);
    
    // Transaction building
    buildSponsoredTransaction(params: TransactionParams): SponsoredTx;
    signTransaction(tx: SponsoredTx, senderKey: string, payerKey: string): SignedTx;
    
    // Submission
    submitTransaction(signedTx: SignedTx): Promise<string>; // txHash
    waitForReceipt(txHash: string, timeout?: number): Promise<TransactionReceipt>;
    
    // Preflight
    preflightCheck(tx: SponsoredTx): Promise<PreflightResult>;
    estimateGas(tx: SponsoredTx): Promise<bigint>;
    
    // Inspection
    parseTransaction(txData: string): ParsedTx;
    parseReceipt(receipt: any): AnalyzedReceipt;
}

// 0x53-specific types
export interface SponsoredTx {
    chainId: bigint;
    nonce: bigint;
    maxPriorityFeePerGas: bigint;
    maxFeePerGas: bigint;
    gasLimit: bigint;
    to: string | null; // null for contract creation
    value: bigint;
    data: string;
    accessList: AccessListItem[];
    payer: string;
    payerData: string;
}

export interface PaymentContext {
    chainId: bigint;
    sender: string;
    nonce: bigint;
    gasLimit: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    calls: Call[];
    payerData: string;
}

export interface Call {
    to: string;
    value: bigint;
    data: string;
}
```

**Implementation Checklist:**
- [ ] RLP encoding for 14-field payload
- [ ] RLP decoding for 14-field payload
- [ ] Sender digest calculation (keccak256)
- [ ] Payer digest calculation (keccak256 with 0x00 separator)
- [ ] ECDSA signing and recovery
- [ ] Transaction type byte (0x53) handling
- [ ] Access list support
- [ ] Gas estimation via RPC
- [ ] Type checking and validation
- [ ] Error messages (clear, actionable)
- [ ] TypeScript types (strict)

**Tests:**
- [ ] Unit tests for encoding/decoding
- [ ] Unit tests for signature generation/recovery
- [ ] Unit tests for validation
- [ ] Integration tests with testnet
- [ ] Test vector from proposal (must round-trip)

**Documentation:**
- [ ] API reference
- [ ] Usage examples
- [ ] Error codes and troubleshooting

#### Acceptance Criteria

- [ ] Package publishes to npm
- [ ] All unit tests pass
- [ ] Integration tests pass against testnet
- [ ] Proposal test vector passes
- [ ] TypeScript strict mode
- [ ] Zero external security vulnerabilities (audit or scan)

---

### 2B: RAKSA Guard Development

#### Objectives

✓ Implement comprehensive preflight validation  
✓ Detect policy rejections early  
✓ Provide detailed diagnostic feedback  
✓ Support both PRIMARY (willPay eth_call) and FALLBACK (off-chain service)

#### Deliverables

**Guard Service/Library (`@raksa/guard`)**

```typescript
export class RAKSAGuard {
    constructor(config: GuardConfig);
    
    async validateTransaction(tx: SponsoredTx): Promise<ValidationResult>;
    async validateSignatures(tx: SponsoredTx): Promise<SignatureValidation>;
    async validateFieldConstraints(tx: SponsoredTx): Promise<ConstraintValidation>;
    async testWillPay(tx: SponsoredTx): Promise<WillPayResult>; // PRIMARY
    async testOffchainPolicy(tx: SponsoredTx): Promise<OffchainPolicyResult>; // FALLBACK
    async estimateGasCost(tx: SponsoredTx): Promise<GasEstimate>;
    
    // Diagnostic helpers
    explain(result: ValidationResult): string; // Human-readable explanation
    suggestFix(error: ValidationError): string[]; // Suggestions to fix
}

export interface ValidationResult {
    valid: boolean;
    errors: ValidationError[];
    warnings: ValidationWarning[];
    diagnostics: Diagnostic[];
}

export interface ValidationError {
    code: string; // e.g., "INVALID_SIGNATURE", "INSUFFICIENT_FUNDS"
    message: string;
    field?: string;
    severity: "critical" | "error" | "warning";
}
```

**Implementation Checklist:**
- [ ] Sender nonce validation
- [ ] Sender/payer balance checks (via eth_call)
- [ ] Fee parameter validation (max_fee >= base_fee, etc.)
- [ ] Intrinsic gas calculation
- [ ] Field constraint checks (uint64 bounds, address format)
- [ ] Payload encoding validation
- [ ] Signature verification without submitting
- [ ] willPay simulation (eth_call) for PRIMARY
- [ ] Off-chain policy verification for FALLBACK
- [ ] Gas cost estimation
- [ ] Detailed error reporting
- [ ] Performance optimization (batch RPC calls)

**Tests:**
- [ ] Unit tests for validation logic
- [ ] Integration tests with testnet
- [ ] Test all error conditions
- [ ] Benchmark performance

**Documentation:**
- [ ] Guard usage guide
- [ ] Error code reference
- [ ] Integration with SDK

#### Acceptance Criteria

- [ ] Package publishes to npm
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] Rejects invalid transactions 100% of time
- [ ] Accepts valid transactions >95% of time
- [ ] <100ms latency for preflight check (excluding RPC)

---

### 2C: Policy Contract Template

#### Objectives

✓ Provide reference implementation of custom willPay  
✓ Document policy best practices  
✓ Enable rapid policy deployment for developers

#### Deliverables

**Template Contract Repository (`raksa-policy-template`)**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ISponsor} from "@pharos/interfaces/ISponsor.sol";
import {PaymentContext} from "@pharos/interfaces/PaymentContext.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/**
 * @title RAKSAPolicyTemplate
 * @notice Reference implementation of a RAKSA policy contract
 *
 * Features:
 * - Sender allowlist
 * - Target contract allowlist
 * - Function selector allowlist
 * - Per-transaction and per-sender spending limits
 * - Emergency pause mechanism
 * - Event logging for audit trail
 */
contract RAKSAPolicyTemplate is ISponsor, Ownable, UUPSUpgradeable {
    
    // Policy configuration
    mapping(address => bool) public senderAllowlist;
    mapping(address => bool) public targetAllowlist;
    mapping(bytes4 => bool) public functionAllowlist;
    
    uint256 public maxPerTransaction;
    mapping(address => uint256) public senderDailyBudget;
    mapping(address => uint256) public senderSpentToday;
    mapping(address => uint256) public senderLastReset;
    
    bool public paused;
    address public policyAdmin;
    
    // Events
    event PolicyEnforced(
        address indexed sender,
        address indexed target,
        bytes4 selector,
        uint256 gasCost,
        bool allowed,
        string reason
    );
    
    event ConfigurationUpdated(string key, uint256 value);
    event SenderAllowlistUpdated(address indexed sender, bool allowed);
    event TargetAllowlistUpdated(address indexed target, bool allowed);
    
    constructor(address admin) {
        policyAdmin = admin;
        paused = false;
    }
    
    // ============ Core willPay Implementation ============
    
    function willPay(PaymentContext calldata ctx)
        external
        override
        returns (bool willing)
    {
        require(!paused, "policy_paused");
        
        // Check 1: Sender allowlist
        if (!senderAllowlist[ctx.sender]) {
            emit PolicyEnforced(ctx.sender, address(0), bytes4(0), 0, false, "sender_not_allowed");
            return false;
        }
        
        // Check 2: Target contract allowlist
        if (ctx.calls.length > 0) {
            address target = ctx.calls[0].to;
            if (target != address(0) && !targetAllowlist[target]) {
                emit PolicyEnforced(ctx.sender, target, bytes4(0), 0, false, "target_not_allowed");
                return false;
            }
        }
        
        // Check 3: Function selector allowlist
        bytes4 selector = bytes4(0);
        if (ctx.calls.length > 0 && ctx.calls[0].data.length >= 4) {
            selector = bytes4(ctx.calls[0].data[:4]);
            if (!functionAllowlist[selector]) {
                emit PolicyEnforced(
                    ctx.sender, ctx.calls[0].to, selector, 0, false, "selector_not_allowed"
                );
                return false;
            }
        }
        
        // Check 4: Per-transaction gas limit
        uint256 estimatedCost = ctx.gasLimit * ctx.maxFeePerGas;
        if (estimatedCost > maxPerTransaction) {
            emit PolicyEnforced(
                ctx.sender, address(0), bytes4(0), estimatedCost, false, "exceeds_max_per_tx"
            );
            return false;
        }
        
        // Check 5: Per-sender daily budget
        uint256 today = block.timestamp / 1 days;
        if (senderLastReset[ctx.sender] < today) {
            senderSpentToday[ctx.sender] = 0;
            senderLastReset[ctx.sender] = today;
        }
        
        uint256 newSpent = senderSpentToday[ctx.sender] + estimatedCost;
        if (newSpent > senderDailyBudget[ctx.sender]) {
            emit PolicyEnforced(
                ctx.sender, address(0), bytes4(0), estimatedCost, false, "exceeds_daily_budget"
            );
            return false;
        }
        
        // Update spent (stays committed even if tx body reverts)
        senderSpentToday[ctx.sender] = newSpent;
        
        // Authorization accepted
        emit PolicyEnforced(
            ctx.sender,
            ctx.calls.length > 0 ? ctx.calls[0].to : address(0),
            selector,
            estimatedCost,
            true,
            "approved"
        );
        return true;
    }
    
    // ============ Admin Functions ============
    
    function setSenderAllowlist(address[] calldata senders, bool[] calldata allowed)
        external
        onlyAdmin
    {
        for (uint i = 0; i < senders.length; i++) {
            senderAllowlist[senders[i]] = allowed[i];
            emit SenderAllowlistUpdated(senders[i], allowed[i]);
        }
    }
    
    function setTargetAllowlist(address[] calldata targets, bool[] calldata allowed)
        external
        onlyAdmin
    {
        for (uint i = 0; i < targets.length; i++) {
            targetAllowlist[targets[i]] = allowed[i];
            emit TargetAllowlistUpdated(targets[i], allowed[i]);
        }
    }
    
    function setFunctionAllowlist(bytes4[] calldata selectors, bool[] calldata allowed)
        external
        onlyAdmin
    {
        for (uint i = 0; i < selectors.length; i++) {
            functionAllowlist[selectors[i]] = allowed[i];
        }
    }
    
    function setMaxPerTransaction(uint256 newMax) external onlyAdmin {
        maxPerTransaction = newMax;
        emit ConfigurationUpdated("maxPerTransaction", newMax);
    }
    
    function setSenderDailyBudget(address sender, uint256 budget) external onlyAdmin {
        senderDailyBudget[sender] = budget;
        emit ConfigurationUpdated("senderDailyBudget", budget);
    }
    
    function pause() external onlyAdmin {
        paused = true;
    }
    
    function unpause() external onlyAdmin {
        paused = false;
    }
    
    function _authorizeUpgrade(address newImplementation)
        internal
        override
        onlyOwner
    {}
    
    modifier onlyAdmin() {
        require(msg.sender == policyAdmin, "only_admin");
        _;
    }
}
```

**Deliverables:**
- [ ] Reference template contract (Solidity)
- [ ] Forge tests for template
- [ ] Deployment script (Foundry)
- [ ] Configuration guide
- [ ] Best practices documentation
- [ ] Security checklist

**Documentation:**
- [ ] Policy contract tutorial
- [ ] How to customize
- [ ] Security considerations
- [ ] Gas cost estimates

#### Acceptance Criteria

- [ ] Template compiles without warnings
- [ ] All tests pass
- [ ] Can be deployed to testnet successfully
- [ ] willPay returns correct values for test cases
- [ ] Clear documentation provided

---

### 2D: Comprehensive Test Suite

#### Objectives

✓ Full coverage of SDK, Guard, and policy template  
✓ Integration tests with Atlantic testnet  
✓ Performance benchmarks  
✓ Security test cases

#### Deliverables

**Test Coverage (`tests/` directory)**

**Unit Tests:**
- [ ] SDK encoding/decoding (100+ cases)
- [ ] Signature generation/recovery (50+ cases)
- [ ] Guard validation logic (100+ cases)
- [ ] Policy contract functions (100+ cases)

**Integration Tests:**
- [ ] Full transaction flow (SDK → Guard → Testnet → Receipt)
- [ ] Multiple senders/payers
- [ ] Policy rejections
- [ ] Reverted transactions
- [ ] Gas limit variations

**Edge Cases:**
- [ ] Empty calldata
- [ ] Large access lists
- [ ] Contract creation (to = null)
- [ ] Maximum field values (uint64 bounds)

**Performance:**
- [ ] SDK encoding < 10ms
- [ ] Guard validation < 100ms
- [ ] RPC calls batched optimally

**Security:**
- [ ] Signature forgery tests (should fail)
- [ ] Double-spend attempts (should fail)
- [ ] Policy bypass attempts (should fail)

**Output:**
```
tests/
├── unit/
│   ├── sdk.test.ts
│   ├── guard.test.ts
│   └── policy.test.ts
├── integration/
│   ├── e2e.test.ts
│   └── stress.test.ts
└── fixtures/
    ├── accounts.json
    ├── test-vectors.json
    └── contracts/
```

#### Acceptance Criteria

- [ ] 95%+ code coverage
- [ ] All tests pass against testnet
- [ ] No flaky tests
- [ ] Performance benchmarks meet targets
- [ ] Security tests pass (exploits fail as expected)

---

### PHASE 2 Acceptance Criteria

**All-or-Nothing Gate:** Phases 3-6 BLOCKED until Phase 2 complete.

- [ ] SDK package published and installable
- [ ] Guard package published and installable
- [ ] Policy template deployable and testable
- [ ] All unit tests pass
- [ ] All integration tests pass against testnet
- [ ] Code coverage >95%
- [ ] Security audit cleared (or documented issues)
- [ ] Performance meets targets
- [ ] Documentation complete

---

## PHASE 3: Pilot Policy & End-to-End Testing

**Duration:** 1-2 weeks  
**Team:** 1 engineer (integration), 1 QA (testing), 1 architect (design review)  
**Prerequisite:** Phase 2 complete

### Objectives

✓ Deploy reference policy contract to testnet  
✓ Execute complete end-to-end transaction flow  
✓ Verify fee accounting and quota mechanics  
✓ Set up RAKSA Verification Lab  
✓ Document integration guide for developers

### Deliverables

#### 3.1 Pilot Policy Deployment

**Contract:** Deployed RAKSAPolicyTemplate to Atlantic

**Configuration:**
- Sender allowlist: test accounts A, B, C
- Target allowlist: simple test contract (counter, token)
- Function allowlist: specific test functions
- Max per transaction: 0.1 PHRS equivalent
- Daily budget per sender: 1 PHRS equivalent

**Deployment checklist:**
- [ ] Contract deployed to testnet
- [ ] Registered with SponsorRegistry (if PRIMARY) or verified with RAKSA service (if FALLBACK)
- [ ] Admin functions verified working
- [ ] Event logging confirmed
- [ ] Gas costs measured

**Output:** `PILOT_DEPLOYMENT_REPORT.md`

---

#### 3.2 End-to-End Transaction Flow

**Test Scenario 1: Valid Transaction**
```
Sender: Account A
Payer: Sponsor pool account
Target: Counter contract
Function: increment()
Expected: Success, payer charged, counter incremented
```

**Execution Steps:**
1. Build transaction with SDK
2. Run preflight check with Guard
3. Sign (sender + payer)
4. Submit to testnet
5. Wait for receipt
6. Verify:
   - Transaction included
   - Function executed (counter incremented)
   - Payer vault debited
   - Sender nonce incremented

**Test Scenario 2: Policy Rejection**
```
Sender: Account D (not in allowlist)
Expected: Guard detects rejection, TX not submitted
```

**Test Scenario 3: Body Revert (Reverted Application)**
```
Target: Revert contract
Function: alwaysReverts()
Expected: TX included, payer still charged, status=0
```

**Test Scenario 4: Insufficient Gas**
```
Gas limit: 1000 (too low)
Expected: Included, runs out of gas, body reverts, payer charged
```

**Test Scenario 5: Quota Exhaustion**
```
Submitter runs multiple transactions until daily quota exhausted
Expected: Final transaction rejected by policy
```

**Execution Checklist:**
- [ ] All 5 scenarios pass as expected
- [ ] Guard correctly identifies rejections
- [ ] Receipts match expectations
- [ ] Payer vault state correct
- [ ] Sender nonce incremented appropriately

**Output:** `E2E_TEST_REPORT.md` (logs, receipts, state changes)

---

#### 3.3 Fee Accounting & Quota Verification

**Verification Steps:**

1. **Fee Calculation:**
   - For each transaction, calculate: gas_used * effective_gas_price
   - Verify receipt gas_used is correct
   - Verify payer vault is debited by expected amount

2. **Quota Tracking:**
   - Query policy contract state
   - Verify senderSpentToday matches accumulated costs
   - Verify daily reset at midnight boundary

3. **Settlement Verification:**
   - Query SponsorRegistry vault before/after block
   - Verify fees settled at block level
   - Verify settlement = min(owed, L_prev, L_final)

**Acceptance Criteria:**
- [ ] Fee calculation matches proposal specification
- [ ] Quota state maintained correctly
- [ ] Settlement formula verified
- [ ] No funds lost or duplicated

**Output:** `QUOTA_VERIFICATION_REPORT.md`

---

#### 3.4 RAKSA Verification Lab

**Purpose:** Generate reproducible proofs of correct behavior for challenge verification

**Setup:**

1. **Challenge Account Infrastructure:**
   - Account A (Sender): Defined test sender
   - Account B (Payer/Sponsor): Defined sponsor
   - Account C (Observer): Optional third-party
   - Reference Application: Test contract

2. **Proof Generation Templates:**

**Proof 1: Sender Identity & Authorization**
```
Input: 0x53 transaction
Output:
  - Recovered sender address (from signature)
  - Expected sender address
  - Match: YES/NO
  - Signature verification: PASS/FAIL
```

**Proof 2: Payer Identity & Policy Decision**
```
Input: 0x53 transaction + willPay logs
Output:
  - Payer address (from tx.payer field)
  - Policy contract (from tx payload)
  - willPay result (true/false)
  - Policy logs (events emitted)
  - Decision: APPROVED/REJECTED
```

**Proof 3: Fee Attribution**
```
Input: Transaction receipt
Output:
  - Gas used: X
  - Effective gas price: Y
  - Fee obligation: X * Y
  - Payer vault before: B_before
  - Payer vault after: B_after
  - Debit: B_before - B_after
  - Debit == Fee obligation: YES/NO
```

**Proof 4: Quota Reconciliation**
```
Input: N transactions from sender + policy state
Output:
  - Total spent: sum(fees)
  - senderSpentToday: state value
  - Remaining daily budget: max - spent
  - Match: YES/NO
```

**Implementation:**
- [ ] Automated proof generation script
- [ ] Proof templates with schema
- [ ] Export to JSON/CSV for submission
- [ ] Documentation on how to generate proofs

**Output:** `VERIFICATION_LAB_SETUP.md` + proof generation tooling

---

#### 3.5 Integration Guide for Developers

**Documentation:** `docs/integration-guide.md`

**Contents:**
1. Prerequisites (testnet account, funds, etc.)
2. Install SDK and Guard
3. Create policy contract
4. Deploy policy
5. Configure allowlists and limits
6. Build first transaction
7. Run preflight check
8. Submit transaction
9. Monitor status
10. Troubleshoot common issues

**Code Examples:**
```typescript
// Step 1: Install
npm install @raksa/sdk @raksa/guard

// Step 2: Import
import { RAKSAClient } from "@raksa/sdk";
import { RAKSAGuard } from "@raksa/guard";

// Step 3: Initialize
const client = new RAKSAClient({
    rpcUrl: "https://atlantic.dplabs-internal.com",
    chainId: 688689
});

const guard = new RAKSAGuard({
    rpcUrl: "https://atlantic.dplabs-internal.com",
    chainId: 688689
});

// Step 4: Craft transaction
const tx = client.buildSponsoredTransaction({
    sender: senderAddress,
    payer: sponsorAddress,
    to: targetContract,
    value: 0n,
    data: contractInterface.encodeFunctionData("mint", [recipientAddress]),
    maxFeePerGas: ethers.parseUnits("10", "gwei"),
    maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
    gas: 100000n
});

// Step 5: Preflight check
const preflight = await guard.validateTransaction(tx);
if (!preflight.valid) {
    console.error("Transaction rejected:", preflight.errors);
    return;
}

// Step 6: Sign
const signed = await client.signTransaction(tx, senderPrivateKey, payerPrivateKey);

// Step 7: Submit
const txHash = await client.submitTransaction(signed);

// Step 8: Wait
const receipt = await client.waitForReceipt(txHash);
console.log("Transaction:", receipt);
```

**Acceptance Criteria:**
- [ ] Guide follows real step-by-step flow
- [ ] All code examples tested and working
- [ ] Troubleshooting section addresses common issues
- [ ] Clear and professional documentation

---

### PHASE 3 Acceptance Criteria

**All-or-Nothing Gate:** Phases 4-6 BLOCKED until Phase 3 complete.

- [ ] Pilot policy successfully deployed
- [ ] All 5 end-to-end test scenarios pass
- [ ] Fee accounting verified against spec
- [ ] Quota mechanics working correctly
- [ ] Verification Lab operational
- [ ] Integration guide published
- [ ] Zero critical bugs
- [ ] Ready for external testing

---

## PHASE 4: Monitoring & Intelligence Service

**Duration:** 2 weeks  
**Team:** 1 backend engineer, 1 DevOps  
**Prerequisite:** Phase 3 complete  
**Parallel with:** Phase 5

### Objectives

✓ Deploy RAKSA Intelligence service (block monitoring)  
✓ Implement sponsor pool tracking  
✓ Implement quota accounting  
✓ Implement depletion alerts  
✓ Build internal dashboard (basic)

### Deliverables

#### 4.1 RAKSA Intelligence Service

**Architecture:**

```
Pharos Atlantic Testnet
    ↓ (block events every ~2s)
    ↓
RAKSA Intelligence Service
    ├── Block indexer (listen to new blocks)
    ├── Transaction parser (extract 0x53 details)
    ├── State tracker (SponsorRegistry vault, policy state)
    ├── Event analyzer (parse policy logs)
    ├── Quota calculator (accumulate spending per sender)
    ├── Alert engine (thresholds + notifications)
    └── Database (PostgreSQL or similar)
         └── Queries (quota state, history, analytics)
```

**Component: Block Indexer**
- Poll Atlantic RPC for new blocks
- Extract transactions (0x53 type)
- Parse transaction data
- Store in database

**Component: State Tracker**
- Poll SponsorRegistry vault state
- Track collateral, locked balance, withdrawals
- Poll policy contract state (if PRIMARY)
- Store state snapshots per block

**Component: Quota Calculator**
- For each transaction:
  - Gas_used * effective_gas_price = fee
  - Accumulate per sender
  - Reset at daily boundary
  - Track against configured limits

**Component: Alert Engine**
- Low balance alert (< 20% threshold)
- Depletion prediction (quota will run out in X hours)
- High rejection rate (> 10% rejected)
- Sudden revert spike (> 20% reverting)

**Implementation Checklist:**
- [ ] Block indexer implemented and tested
- [ ] State tracking implemented
- [ ] Quota calculation correct
- [ ] Alert thresholds configurable
- [ ] Database schema designed
- [ ] Service deployable via Docker

**Output:** Service running on RAKSA infrastructure, monitoring Atlantic testnet

---

#### 4.2 Sponsor Pool Monitoring Dashboard (Internal)

**Features:**

```
Dashboard Layout
├── At a Glance
│   ├── Total sponsor pool balance (current)
│   ├── 24h transaction count
│   ├── 24h fees collected
│   └── Current quota utilization (avg across senders)
│
├── Sponsor Pool Details
│   ├── List of active sponsors
│   ├── Balance per sponsor
│   ├── Collateral status
│   ├── Pending withdrawals
│   └── Max gas price per sponsor
│
├── Usage Analytics
│   ├── Transactions per hour (chart)
│   ├── Fees per hour (chart)
│   ├── Policy rejections per hour (chart)
│   ├── Reverts per hour (chart)
│   └── Top senders (by frequency, by fees)
│
├── Quota Tracking
│   ├── Per-sender quota (table)
│   ├── % utilization per sender
│   ├── Projected depletion time
│   └── Daily budget reset calendar
│
└── Alerts
    ├── Active alerts (dismissible)
    ├── Alert history
    └── Configuration
```

**Technology:** React + TypeScript, backend API, real-time updates (WebSocket)

**Acceptance Criteria:**
- [ ] Dashboard loads < 2 seconds
- [ ] Real-time updates (< 5s lag from block)
- [ ] Mobile-responsive
- [ ] All metrics accurate

---

### PHASE 4 Acceptance Criteria

- [ ] Intelligence service deployed and monitoring testnet
- [ ] Block indexing working correctly
- [ ] State tracking accurate
- [ ] Quota calculations verified
- [ ] Alerts triggering appropriately
- [ ] Dashboard operational
- [ ] Zero critical bugs
- [ ] 99%+ uptime over 7 days

---

## PHASE 5: CLI Tools & Documentation

**Duration:** 1-2 weeks  
**Team:** 1 engineer, 1 technical writer  
**Prerequisite:** Phase 3 complete  
**Parallel with:** Phase 4

### Deliverables

#### 5.1 RAKSA CLI (`raksa-cli`)

**Commands:**

```bash
# Network verification
raksa verify-network
raksa check-0x53-support
raksa list-sponsors
raksa verify-sponsor <address>

# Transaction diagnostics
raksa parse-tx <txData>
raksa verify-signatures <txData>
raksa analyze-receipt <receipt>
raksa compare-tx-policy <txData> <policyAddress>

# Policy management (PRIMARY)
raksa deploy-policy --contract ./policy.sol --config policy.json
raksa configure-allowlist --policy <addr> --senders senders.json
raksa set-limits --policy <addr> --maxPerTx 0.1PHRS --dailyBudget 1PHRS
raksa pause-policy --policy <addr>

# Monitoring (requires Intelligence service)
raksa monitor-pool
raksa check-quota --sender <addr>
raksa list-recent-txs --payer <addr>
raksa export-analytics --from 2026-12-01 --to 2026-12-08 --format csv

# Benchmarking
raksa benchmark-gas --policy <addr>
raksa benchmark-performance
```

**Implementation:**
- [ ] TypeScript CLI framework (Commander.js or similar)
- [ ] All commands tested
- [ ] Help text for each command
- [ ] Error messages actionable
- [ ] Installable via npm

**Output:** `@raksa/cli` npm package

---

#### 5.2 Comprehensive Documentation

**Docs Structure:**

```
docs/
├── README.md (overview, quick start)
├── INSTALLATION.md
├── GETTING_STARTED.md
├── ARCHITECTURE.md (high-level design)
├── SDK_REFERENCE.md (API docs)
├── GUARD_REFERENCE.md
├── CLI_REFERENCE.md
├── POLICY_GUIDE.md (how to write policies)
├── EXAMPLES/
│   ├── basic-transaction.md
│   ├── multi-sender-policy.md
│   ├── quota-based-policy.md
│   └── time-limited-policy.md
├── TROUBLESHOOTING.md
├── FAQ.md
├── SECURITY.md (threat model, best practices)
├── CONTRIBUTION.md
└── DISCOVERY_NOTES.md (Phase 0 findings)
```

**Key Documents:**

**SDK_REFERENCE.md**
- API reference (all classes and methods)
- Type definitions
- Usage examples for each API
- Error codes and meanings

**POLICY_GUIDE.md**
- How to write custom willPay contracts
- Policy best practices
- Gas optimization tips
- Security considerations
- Common patterns (allowlist, quota, rate limiting)

**EXAMPLES/** (copy-paste ready)
- Example 1: Simple allowlist policy
- Example 2: Multi-sender with shared budget
- Example 3: Time-based quotas
- Example 4: Tiered pricing
- All examples tested and working

**SECURITY.md**
- Trust model of RAKSA
- Threat analysis
- Signature validation details
- Policy vulnerabilities
- Secure deployment checklist

---

#### 5.3 Automated Documentation Generation

- [ ] JSDoc comments in TypeScript
- [ ] Autogenerated API reference from JSDoc
- [ ] Contract ABI documentation (Solidity natspec)
- [ ] README auto-updated with version

**Output:** Docs published to readthedocs or similar, versioned

---

### PHASE 5 Acceptance Criteria

- [ ] CLI package published
- [ ] All commands working
- [ ] Documentation comprehensive and accurate
- [ ] Examples all tested
- [ ] Zero broken links in docs
- [ ] Mobile-friendly docs site

---

## PHASE 6: Security & Production Hardening

**Duration:** 2 weeks  
**Team:** 1 security engineer, 1 architect, 1 QA  
**Prerequisite:** Phase 5 complete

### Deliverables

#### 6.1 Security Audit

**In-House Review:**
- [ ] Code review of all smart contracts
- [ ] Code review of SDK/Guard
- [ ] Threat modeling
- [ ] Attack surface analysis
- [ ] Dependency audit (npm packages, Solidity)

**Checklist:**
- [ ] No hardcoded secrets
- [ ] No reentrancy vulnerabilities
- [ ] No integer overflow/underflow
- [ ] No unchecked external calls
- [ ] Proper access controls
- [ ] All inputs validated
- [ ] Error handling correct
- [ ] Gas limits reasonable

**Output:** `SECURITY_AUDIT_REPORT.md`

**Optional: External Audit**
- Contract audit by reputable firm (OpenZeppelin, Trail of Bits, etc.)
- SDK security review
- Penetration testing

---

#### 6.2 Performance Optimization

**Benchmarks to meet:**
- SDK transaction encoding: < 10ms
- Guard validation: < 100ms
- Policy deployment: < 5 minutes
- Policy check gas: < 100,000 gas

**Optimization tasks:**
- [ ] Profile SDK for bottlenecks
- [ ] Batch RPC calls where possible
- [ ] Optimize willPay contract gas usage
- [ ] Cache frequently accessed data
- [ ] Load test Intelligence service

**Output:** `PERFORMANCE_REPORT.md` with before/after metrics

---

#### 6.3 Disaster Recovery & Backup

**Setup:**
- [ ] Database backups (daily)
- [ ] Encrypted backup storage (geo-distributed)
- [ ] Recovery procedure documented and tested
- [ ] Failover procedure for Intelligence service
- [ ] Contract upgrade procedure (if using UUPS)

**Testing:**
- [ ] Simulate database loss, verify recovery
- [ ] Simulate service crash, verify restart
- [ ] Simulate network partition, verify behavior

**Output:** `DISASTER_RECOVERY_PLAN.md`

---

#### 6.4 Mainnet Preparation

**Pre-mainnet checklist:**
- [ ] Testnet feature parity verified
- [ ] Mainnet fee structure understood
- [ ] Mainnet sponsor pool secured
- [ ] Mainnet emergency pause procedure
- [ ] Mainnet monitoring setup
- [ ] Mainnet support runbook
- [ ] Launch communication plan

**Contract Considerations:**
- [ ] Mainnet contract code audit signed off
- [ ] Mainnet contract deployment tested in mainnet fork
- [ ] Mainnet contract gas costs verified against estimates
- [ ] Mainnet collateral requirements calculated

**Output:** `MAINNET_LAUNCH_CHECKLIST.md`

---

### PHASE 6 Acceptance Criteria

- [ ] Zero critical or high-severity security findings
- [ ] All medium-severity findings documented and risk-accepted
- [ ] Performance benchmarks met
- [ ] Disaster recovery tested
- [ ] Ready for mainnet deployment (NOT MET — no mainnet deployment exists; hosted deployment deferred)

---

## Alternative Path: If Critical Gaps Cannot Close

### Scenario: GAP-004 Negative (Cannot Deploy Custom Sponsors)

**Decision:** Proceed with FALLBACK architecture exclusively

**Changes to implementation:**
- Phase 2: Deploy RAKSA Uber-Sponsor (once, by RAKSA team)
- Phase 2: Off-chain policy engine instead of contract template
- Phase 3: Deploy off-chain engine to RAKSA infrastructure
- Phase 3: Test RAKSA service-signed policy approvals
- Phases 4-6: Same as PRIMARY

**Timeline impact:** +1 week (server infrastructure setup)

**Cost impact:** Higher (server costs for off-chain service)

---

### Scenario: GAP-001 Negative (0x53 Not Supported)

**Decision:** Cannot implement RAKSA as designed

**Options:**
1. Implement via ERC-4337 Paymaster (complete redesign)
2. Wait for Pharos to enable 0x53
3. Pivot to different network

**Recommendation:** Engage Pharos team for status and timeline

---

## Success Metrics & KPIs

### Testnet Metrics

| Metric | Target | Phase |
|--------|--------|-------|
| SDK downloads | 100+ | Phase 2 completion |
| Transactions processed | 10,000+ | Phase 3 completion |
| Avg Guard latency | < 100ms | Phase 2 completion |
| SDK test coverage | > 95% | Phase 2 completion |
| Zero critical bugs | 100% | Phase 6 completion |
| Uptime (Intelligence svc) | > 99% | Phase 4 completion |

### Adoption Metrics

| Metric | Phase |
|--------|-------|
| Number of policies deployed | Phase 3 completion |
| Active developers using SDK | Phase 3 completion |
| Average transactions/day | Phase 4 completion |
| Community PRs/contributions | Phase 5 completion |

### Documentation Metrics

| Metric | Phase |
|--------|-------|
| Docs page views | Phase 5 completion |
| SDK examples used | Phase 5 completion |
| Support tickets resolved | Phase 5 completion |

---

## Risk Register

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|-----------|
| 0x53 not supported | Medium | Critical | Explicit GAP-001 test, early detection |
| willPay function broken | Medium | Critical | GAP-002 test + fallback architecture |
| Custom sponsors restricted | Medium | High | GAP-004 test + fallback architecture |
| Pharos spec changes | Low | Medium | Regular sync with Pharos team |
| Security vulnerability found | Low | Critical | Thorough audit in Phase 6 |
| Performance doesn't meet targets | Low | Medium | Optimization in Phase 6 |
| Staff turnover | Low | Medium | Knowledge transfer + documentation |
| Testnet goes offline | Low | Medium | Use mainnet fork for testing |

---

## Timeline & Resourcing Summary

```
Phase 0: 1 week      (2 people)      ✅ IN PROGRESS
Phase 1: 1-2 weeks   (1 person)      ⏳ BLOCKED on Phase 0
Phase 2: 2-3 weeks   (3 people)      ⏳ BLOCKED on Phase 1
Phase 3: 1-2 weeks   (3 people)      ⏳ BLOCKED on Phase 2
Phase 4: 2 weeks     (2 people)      ⏳ Parallel with Phase 5
Phase 5: 1-2 weeks   (2 people)      ⏳ Parallel with Phase 4
Phase 6: 2 weeks     (3 people)      ⏳ BLOCKED on Phase 5

TOTAL: ~12-16 weeks, 5-7 FTE
```

**Burn Rate:** Assuming 4 weeks/month
- Months 1-2: Foundation (Phases 0-2)
- Months 2-3: Integration (Phases 3-4)
- Months 3-4: Polish (Phases 5-6)

---

## Approval Gates

### After Phase 0

**User Signs Off:**
- [ ] Review and approve PHAROS_TECHNICAL_BASELINE.md
- [ ] Review and approve TECHNICAL_GAP_REPORT.md
- [ ] Review and approve RAKSA_ARCHITECTURE.md (PRIMARY or FALLBACK?)
- [ ] Confirm: Proceed to Phase 1?

### After Phase 1

**Tech Lead Signs Off:**
- [ ] All 5 GAP verification reports complete
- [ ] Gaps resolved or explicitly documented as unsupported
- [ ] Development environment ready
- [ ] Confirm: Proceed to Phase 2?

### After Phase 2

**QA Lead Signs Off:**
- [ ] Code coverage > 95%
- [ ] All tests passing
- [ ] Performance benchmarks met
- [ ] Security scan cleared
- [ ] Confirm: Proceed to Phase 3?

### After Phase 3

**Product Lead Signs Off:**
- [ ] E2E tests all passing
- [ ] Fee accounting verified
- [ ] Integration guide published
- [ ] Confirm: Ready for external beta?

### After Phase 5

**Security Lead Signs Off:**
- [ ] Audit findings resolved
- [ ] No critical or high-severity issues
- [ ] Disaster recovery tested
- [ ] Confirm: ready to run in production? (OUTSTANDING — no such claim is made)

---

## Conclusion

This plan provides a phased, evidence-based path to building RAKSA as a complete, production-minded gas sponsorship platform on Pharos Atlantic Testnet.

**Key principles:**
- ✓ Verify every assumption before implementation
- ✓ Design for both PRIMARY and FALLBACK architectures
- ✓ Thorough testing at each phase
- ✓ Clear approval gates prevent proceeding with unknowns
- ✓ Realistic timeline with clear resource requirements

**Next step:** User approves Phase 0 findings and chooses which architecture to pursue.
