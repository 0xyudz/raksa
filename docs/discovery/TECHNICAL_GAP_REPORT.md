# TECHNICAL GAP REPORT

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** PHASE 0 DISCOVERY  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0

---

## Overview

This report lists every critical technical question that remains unresolved and blocks architectural decisions for RAKSA. Each gap is classified by severity and includes the evidence needed to close it.

---

## Critical Gaps (BLOCKS IMPLEMENTATION)

### GAP-001: Type 0x53 Transaction Acceptance

**Severity:** 🔴 CRITICAL

**Question:** Does Atlantic Testnet v18.0 actually accept and process transaction type 0x53?

**Why It Matters:**
- The entire RAKSA product depends on native sponsored transactions
- If 0x53 is not supported, RAKSA cannot function as designed
- Without this, we must pivot to an entirely different architecture (ERC-4337, etc.)

**Current Evidence:**
- Official proposal specifies 0x53 format ✓
- Both sponsor contracts exist and have code ✓
- No example showing successful 0x53 submission ✗
- No SDK found for constructing 0x53 transactions ✗
- Cannot construct without custom encoder (need specification interpretation) ✗

**Verification Steps:**
1. Obtain or build a 0x53 transaction encoder (use proposal specification)
2. Construct a minimal valid 0x53 transaction:
   - sender = test account with funds
   - payer = another test account with SponsorRegistry vault
   - destination = simple contract (e.g., counter increment)
   - Use correct payload encoding: TX_TYPE || RLP([14 fields])
3. Attempt `eth_sendRawTransaction` with encoded tx
4. Query `eth_getTransactionByHash` to confirm inclusion
5. Query `eth_getTransactionReceipt` to verify execution
6. Analyze receipt for payer attribution

**Success Criteria:**
- Transaction accepted and mined
- Receipt generated with status 1 (success)
- Sender nonce incremented
- Payer balance/vault affected

**Blocking:** Everything else

---

### GAP-002: willPay Function Implementation

**Severity:** 🔴 CRITICAL

**Question:** Does the willPay function exist and work as specified?

**Why It Matters:**
- willPay is the core authorization mechanism for contract payers
- Required for RAKSA to implement custom policies
- If broken or missing, policy enforcement is off-chain only (reduces value)

**Current Evidence:**
- Official spec defines willPay interface ✓
- Sponsor contracts claim ERC165 support ✓
- Direct willPay calls revert with error code 3 ✗
- Cannot determine if implementation exists in bytecode ✗

**Verification Steps:**
1. Disassemble the 268-byte contract bytecode
   - Identify if it's a proxy (look for delegatecall pattern)
   - If proxy, find implementation address
   - If not proxy, decode function selectors
2. If proxy, fetch implementation code and analyze
3. If not proxy, verify function selector 0x1e0cf379 exists in bytecode
4. Attempt willPay with correct PaymentContext encoding:
   - Build struct with valid fields
   - ABI-encode as calldata
   - eth_call to sponsor
5. If still reverts, capture revert reason via trace/debug methods

**Success Criteria:**
- Function exists in runtime bytecode (or in implementation)
- Calling with valid input returns `true` (0x01 ABI-encoded)
- Authorization prevents invalid transactions

**Blocking:** Custom sponsor contract development, policy engine design

---

### GAP-003: SponsorRegistry Functionality

**Severity:** 🔴 CRITICAL

**Question:** Is the SponsorRegistry functional for account registration, vault management, and fee settlement?

**Why It Matters:**
- Registry manages sponsor accounts, collateral, and quotas
- Required for fee accounting and settlement
- Without functional registry, sponsorship has no quota enforcement

**Current Evidence:**
- Registry contract exists at 0x6971878d08a820dcd2ac83a879752788ade4f6c5 ✓
- Has 2004.82 PHRS balance ✓
- Has nonce=1 (been used) ✓
- Returns true for ERC165 check ✓
- Calls to functions revert or don't work ✗
- Cannot verify lock(), withdraw(), or claim() ✗

**Verification Steps:**
1. Locate registry source or decode bytecode
2. Identify all public functions:
   - lock(uint256)
   - lockFor(address, uint256)
   - withdraw(uint256)
   - claim()
   - getVault(address)
   - Any others
3. For each function, attempt call with minimal valid input
4. If revert, capture revert reason
5. Query storage to understand vault state structure
6. Attempt to mutate state (lock funds) if possible

**Success Criteria:**
- lock() accepts deposit and updates vault state
- getVault() returns vault balance and configuration
- withdraw() can remove collateral
- Vault state persists across blocks
- Fee settlement logic is verifiable

**Blocking:** Quota accounting, sponsor management, fee structure

---

### GAP-004: Custom Sponsor Deployment & Registration

**Severity:** 🔴 CRITICAL

**Question:** Can RAKSA deploy its own sponsor contract and register it with the network?

**Why It Matters:**
- RAKSA needs to implement willPay with custom policy logic
- If only pre-deployed sponsors are allowed, RAKSA cannot add custom features
- Affects entire architecture decision (custom contract vs. off-chain validation)

**Current Evidence:**
- Two sponsor contracts pre-deployed ✓
- Both have same bytecode (unclear if factory-deployed or manual) ✗
- No documentation on registration process ✗
- No example showing sponsor deployment ✗

**Verification Steps:**
1. Search for factory contract (if pattern is EIP-1167 clones or similar)
2. Check if there's a SponsorRegistry.registerSponsor() or similar
3. Determine if SponsorRegistry interface validation is enforced at:
   - Deployment time
   - Registration time
   - Transaction time
4. Attempt to deploy simple sponsor contract to testnet
5. Attempt to register it with SponsorRegistry
6. Query if newly deployed sponsor can receive transactions
7. Verify what happens if requirements (ERC165, ISponsor) are not met

**Success Criteria:**
- Custom sponsor deployable to testnet
- Registration succeeds with valid ISponsor implementation
- Registration fails appropriately for invalid contracts
- No organizer approval required (or requirements are documented)

**Blocking:** RAKSA Policy Engine architecture

---

### GAP-005: Payer Authorization Path - Signature Validation

**Severity:** 🔴 CRITICAL

**Question:** For EOA payers using ECDSA, is the payer_digest computed and validated as specified?

**Why It Matters:**
- Payer authorization is part of core transaction validity
- Incorrect signature validation = security hole
- Affects transaction construction and verification

**Current Evidence:**
- Proposal defines exact payer_digest computation ✓
- Proposal defines ECDSA signature format in payer_data ✓
- Not tested on actual network ✗

**Verification Steps:**
1. Using test vector from proposal (included in spec):
   - chain_id = 1337
   - sender = 0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a
   - nonce = 0
   - Reconstruct payer_digest
   - Use provided payer_data (signature)
2. Verify signature recovers to expected payer address
3. Construct full 0x53 transaction with this data
4. Submit to network
5. If accepted, verify in block
6. If rejected, capture reason

**Success Criteria:**
- Signature validation matches proposal specification
- Test vector transaction accepted
- Payer correctly identified from signature

**Blocking:** EOA payer support, transaction construction

---

## High Priority Gaps (AFFECTS DESIGN DECISIONS)

### GAP-006: Reverted Transaction Fee Handling

**Severity:** 🟠 HIGH

**Question:** When a transaction body reverts but payer authorization succeeded, who pays the gas?

**Why It Matters:**
- Proposal states payer pays even if body reverts
- Must verify this behavior to design quota and monitoring features
- Affects RAKSA Intelligence (fee tracking)

**Current Evidence:**
- Proposal specifies payer is responsible ✓
- Not tested on actual network ✗

**Verification Steps:**
1. Construct 0x53 transaction with:
   - Valid payer authorization
   - Destination that reverts (require(false))
   - Measurable gas consumption
2. Submit and confirm inclusion
3. Query receipt: status should be 0 (reverted) but transaction included
4. Verify payer vault was debited for gas_used * effective_gas_price

**Success Criteria:**
- Reverted transactions still consume payer balance
- Receipt status = 0 but no nonce rollback
- Payer fee obligation computed correctly

**Affects:** Fee accounting, dashboard display, refund logic

---

### GAP-007: Block-Level Fee Settlement

**Severity:** 🟠 HIGH

**Question:** How are fees settled at block level? Is there a canonical mechanism visible in state?

**Why It Matters:**
- Proposal describes settlement algorithm but it's not user-facing
- Must understand to verify quota reconciliation and fee tracking
- Affects RAKSA Verification Lab (evidence generation)

**Current Evidence:**
- Proposal specifies settlement algorithm ✓
- Not visible in state or receipts ✗
- Cannot construct reconciliation proof without understanding ✗

**Verification Steps:**
1. Submit multiple 0x53 transactions in a block
2. Query post-block state of payer vault
3. Calculate expected settlement: min(owed, L_prev, L_final)
4. Verify actual vault debit matches calculation
5. Check if any on-chain events log settlement

**Success Criteria:**
- Settlement formula matches proposal
- Can reconstruct payer fee obligations from receipts
- Can verify vault balance changes

**Affects:** Fee reconciliation, quota accounting, monitoring

---

### GAP-008: Access List Support in 0x53

**Severity:** 🟠 HIGH

**Question:** Does access_list field work in 0x53 transactions as specified in EIP-1559?

**Why It Matters:**
- Affects gas cost calculations
- Required for transaction optimization
- Needed for RAKSA Guard validation

**Current Evidence:**
- Proposal includes access_list in 14-field payload ✓
- Not tested on network ✗

**Verification Steps:**
1. Construct 0x53 with and without access_list
2. Compare gas_used in receipts
3. Verify gas savings from access_list are honored
4. Test with multi-contract calls

**Success Criteria:**
- Access list reduces gas cost
- Calculation matches EIP-1559 rules
- Invalid access list causes transaction rejection

**Affects:** Transaction optimization, guard validation

---

### GAP-009: Receipt Format & Payer Attribution

**Severity:** 🟠 HIGH

**Question:** How can payer be identified from a receipt?

**Why It Matters:**
- Payer is not in receipt per spec (only in tx body)
- Must be able to reconstruct payer for RAKSA Lens
- Required for fee analytics

**Current Evidence:**
- Proposal: payer not in receipt, must read from tx ✓
- Not tested on actual receipt format ✗

**Verification Steps:**
1. Submit 0x53 transaction
2. Query eth_getTransactionReceipt
3. Analyze receipt format and fields
4. Verify receipt matches EIP-1559 format (no extra fields)
5. Query eth_getTransactionByHash to verify payer is in tx body
6. Verify tx body can be parsed to extract payer

**Success Criteria:**
- Receipt format matches EIP-1559 (type 0x02 format)
- Transaction body contains payer field
- Can reliably recover payer from onchain data

**Affects:** RAKSA Lens implementation, fee tracking

---

### GAP-010: Contract Payer Call Depth & Gas Allocation

**Severity:** 🟠 HIGH

**Question:** How much gas is allocated to willPay call? Can it make external calls?

**Why It Matters:**
- willPay may need to query quota storage, fetch configs, etc.
- If gas is too limited, complex policies become impossible
- Affects policy engine design

**Current Evidence:**
- Proposal: cap is min(G, 20M) where G is block gas limit ✓
- Proposal: call starts at depth 1 ✓
- Not tested on network ✗

**Verification Steps:**
1. Construct policy contract willPay that:
   - Calls external contract (storage read)
   - Consumes measurable gas
2. Submit 0x53 transaction with varying gas_limit
3. Measure gas available to willPay
4. Test if willPay can make calls to other contracts
5. Verify gas consumption is deducted from tx allowance

**Success Criteria:**
- Gas allocation matches specification
- willPay can make external calls if within gas
- Insufficient gas causes authorization failure (not execution failure)

**Affects:** Policy engine complexity, smart contract design

---

## Medium Priority Gaps (FEATURES & POLISH)

### GAP-011: Nonce Ordering for Same Sender

**Severity:** 🟡 MEDIUM

**Question:** When same sender submits multiple 0x53 and 0x02 transactions in pool, is nonce ordering enforced?

**Why It Matters:**
- Affects transaction sequencing
- Important for preflight validation
- Could cause issues if ordering is not strict

**Current Evidence:**
- Proposal: sender nonce checked as usual ✓
- Pool behavior not tested ✗

**Verification Steps:**
1. Submit two 0x53 transactions from same sender:
   - Tx1: nonce=N, payer=A
   - Tx2: nonce=N+1, payer=B
2. Submit in reverse order (Tx2 then Tx1)
3. Verify order of inclusion in block
4. Test with mixed 0x02 and 0x53 from same sender

**Success Criteria:**
- Lower nonce included first
- Higher nonce rejected if lower not included

**Affects:** RAKSA Guard sequencing logic

---

### GAP-012: MaxFeePerGas Cap Validation

**Severity:** 🟡 MEDIUM

**Question:** Is max_fee_per_gas validated against payer's vault max_gasprice?

**Why It Matters:**
- Prevents payer from spending more than configured
- Required for quota enforcement
- Part of funding checks per proposal

**Current Evidence:**
- Proposal specifies check: max_fee_per_gas <= P (vault max_gasprice) ✓
- Not tested on network ✗

**Verification Steps:**
1. Create sponsor with max_gasprice = 10 Gwei
2. Attempt 0x53 with max_fee_per_gas = 11 Gwei
3. Expect rejection during admission
4. Attempt with max_fee_per_gas = 10 Gwei
5. Expect acceptance

**Success Criteria:**
- Transactions exceeding max_gasprice rejected
- Transactions within limit accepted
- Error is admission-time rejection, not execution failure

**Affects:** Sponsor configuration, limit enforcement

---

### GAP-013: Collateral & Locked Balance Mechanics

**Severity:** 🟡 MEDIUM

**Question:** How does locked_balance work? What is relationship to pending_withdrawal?

**Why It Matters:**
- Collateral protects the network
- Must understand to implement quota monitoring
- Affects sponsor onboarding

**Current Evidence:**
- Proposal: vault has locked_balance and withdraw_pending_amount ✓
- Proposal: funding checks require withdraw_pending_amount = 0 ✓
- Not tested on actual vault ✗

**Verification Steps:**
1. Query SponsorRegistry vault state structure
2. Deposit collateral for test sponsor
3. Initiate withdrawal
4. Verify withdraw_pending_amount is set
5. Verify locked_balance cannot be used during pending withdrawal
6. Complete withdrawal and verify state changes

**Success Criteria:**
- Collateral mechanics match proposal
- Pending withdrawals block new sponsorship
- State transitions are correct

**Affects:** Sponsor state management, withdrawal delays

---

### GAP-014: Integration with ChainConfig

**Severity:** 🟡 MEDIUM

**Question:** Are there chain configuration values that affect 0x53 processing (gas limits, fee caps, etc.)?

**Why It Matters:**
- Maximum gas limit per transaction may be in config
- Fee parameters may be configurable
- Affects transaction validation logic

**Current Evidence:**
- Pharos has ChainConfig contract ✓
- Not checked for sponsorship-related values ✗

**Verification Steps:**
1. Query ChainConfig contract for relevant keys:
   - sponsored_tx_gas_limit_max
   - sponsored_tx_fee_cap
   - max_transactions_per_block
   - Any sponsorship-related config
2. Understand how values affect 0x53 validation

**Success Criteria:**
- Configuration values documented
- Impact on transaction validation understood
- Changes to config are traceable

**Affects:** Transaction validation, limit enforcement

---

## Low Priority Gaps (NICE-TO-HAVE FEATURES)

### GAP-015: Delegation Code Support

**Severity:** 🟢 LOW

**Question:** Can payers with delegation code (not plain EOAs, not full contracts) work as expected?

**Why It Matters:**
- Some proxy patterns use delegation code
- Specification mentions delegation code compatibility
- Affects which contracts can be payers

**Current Evidence:**
- Proposal mentions delegation code support ✓
- Not tested on network ✗

**Verification Steps:**
1. Create contract with delegation code (ERC-1967 proxy or similar)
2. Register as payer with SponsorRegistry
3. Submit 0x53 transaction with this payer
4. Verify willPay is called correctly

**Success Criteria:**
- Delegation code payers can authorize sponsorship
- willPay interaction works correctly

**Affects:** Payer account flexibility

---

### GAP-016: Intrinsic Gas Calculation for payer_data

**Severity:** 🟢 LOW

**Question:** Is payer_data included in intrinsic gas calculation as specified?

**Why It Matters:**
- Affects gas cost estimation
- Minor impact on costs
- Mostly cosmetic

**Current Evidence:**
- Proposal: payer_data charged at calldata rates ✓
- Not tested on actual transactions ✗

**Verification Steps:**
1. Submit two 0x53 transactions:
   - Tx1: payer_data length = 65 bytes (EOA sig)
   - Tx2: payer_data length = 100 bytes (contract data)
2. All else equal, compare gas_used
3. Calculate expected difference: (100-65) * 16 = 560 gas
4. Verify actual matches expected

**Success Criteria:**
- payer_data intrinsic gas matches calculation

**Affects:** Gas prediction accuracy

---

### GAP-017: Revert Data in Authorization Failure

**Severity:** 🟢 LOW

**Question:** When willPay reverts, is revert reason captured in any way?

**Why It Matters:**
- Would help with debugging policy rejections
- Might be available via eth_call or logs
- Useful for RAKSA diagnostics

**Current Evidence:**
- Proposal doesn't mention revert reason capture ✓
- Probably not stored on-chain ✗

**Verification Steps:**
1. Create policy that reverts with reason "policy_violated"
2. Submit 0x53 that triggers revert
3. Query eth_getTransactionReceipt - check for revert data
4. Query eth_call with same tx - capture output data

**Success Criteria:**
- Revert reason available via eth_call
- Can be extracted for debugging

**Affects:** Diagnostic capabilities

---

## Summary Table

| Gap | Severity | Category | Status | Blocks |
|-----|----------|----------|--------|--------|
| GAP-001 | 🔴 CRITICAL | Protocol | UNKNOWN | EVERYTHING |
| GAP-002 | 🔴 CRITICAL | Contract | BROKEN | Policies |
| GAP-003 | 🔴 CRITICAL | Contract | BROKEN | Accounting |
| GAP-004 | 🔴 CRITICAL | Infrastructure | UNKNOWN | Architecture |
| GAP-005 | 🔴 CRITICAL | Protocol | UNTESTED | EOA Payers |
| GAP-006 | 🟠 HIGH | Behavior | UNTESTED | Fee Tracking |
| GAP-007 | 🟠 HIGH | Behavior | UNTESTED | Reconciliation |
| GAP-008 | 🟠 HIGH | Feature | UNTESTED | Optimization |
| GAP-009 | 🟠 HIGH | Feature | UNTESTED | Lens |
| GAP-010 | 🟠 HIGH | Constraint | UNTESTED | Policies |
| GAP-011 | 🟡 MEDIUM | Behavior | UNTESTED | Guard |
| GAP-012 | 🟡 MEDIUM | Validation | UNTESTED | Enforcement |
| GAP-013 | 🟡 MEDIUM | Mechanic | UNTESTED | Monitoring |
| GAP-014 | 🟡 MEDIUM | Config | UNKNOWN | Validation |
| GAP-015 | 🟢 LOW | Feature | UNTESTED | Flexibility |
| GAP-016 | 🟢 LOW | Estimation | UNTESTED | Accuracy |
| GAP-017 | 🟢 LOW | Debug | PROBABLY MISSING | Diagnostics |

---

## Verification Priority

**Before implementation can begin, MUST close:**
1. GAP-001 (0x53 acceptance)
2. GAP-002 (willPay works)
3. GAP-003 (Registry functional)
4. GAP-004 (Custom sponsor deployment)
5. GAP-005 (Payer signature validation)

**Before v1 release, should close:**
- All 🟠 HIGH gaps

**Nice-to-have:**
- 🟢 LOW gaps

---

## Recommendation

**Current Status:** RED LIGHT ⛔

RAKSA cannot proceed to implementation until at minimum GAP-001, GAP-002, and GAP-003 are closed with positive verification. The current state suggests the testnet infrastructure may not be fully functional or complete.

**Recommended Action:** Engage Pharos team to confirm:
1. Status of 0x53 implementation on Atlantic
2. Status of sponsor contracts (why identical bytecode?)
3. Status of SponsorRegistry (is it complete?)
4. Expected timeline for full functionality
5. Any known issues or limitations
