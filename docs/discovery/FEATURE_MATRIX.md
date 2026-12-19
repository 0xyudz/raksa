# FEATURE MATRIX & CAPABILITY CLASSIFICATION

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** PHASE 0 DISCOVERY  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0

---

## Overview

This document classifies every intended RAKSA feature by implementation capability and enforcement location. Clear distinction is made between:

- **On-Chain Enforcement:** Pharos network validates; rejection prevents transaction inclusion
- **Off-Chain Preflight:** RAKSA validates locally; rejection prevents submission but transaction could technically execute if submitted
- **Post-Transaction Monitoring:** RAKSA tracks after inclusion; no enforcement
- **Not Supported:** No technical path forward

---

## 1. RAKSA Policy Engine Features

### 1.1 Sender Management

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Sender Allowlist | Allow only specified senders | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Check in willPay returns false if not allowed |
| Sender Blocklist | Reject specified senders | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Implemented via allowlist negation |
| Sender Registration | Register new senders into policy | CUSTOM_CONTRACT_SUPPORTED | On-Chain (admin) | PRIMARY ✓ / FALLBACK ✓ | Admin function on policy contract |

### 1.2 Target Contract Management

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Target Allowlist | Only allow calls to specified contracts | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Extract `to` from PaymentContext.calls[0] |
| Target Blocklist | Reject calls to specified contracts | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Negation of allowlist |
| Wildcard Targets | Allow any target contract | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Skip target check if flag set |

### 1.3 Function Selector Control

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Function Allowlist | Only allow specified function selectors | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Extract `data[:4]` from calls[0].data |
| Function Blocklist | Reject specified function selectors | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Negation of allowlist |
| Wildcard Functions | Allow any function selector | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Skip selector check if flag set |

### 1.4 Value Transfer Control

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Max Value Per Transaction | Cap value transferred per tx | NATIVE_SUPPORTED | Protocol (validation) | UNTESTED | Protocol validates tx.value against limit |
| Max Value Per Sender | Daily/periodic value caps | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay + storage) | PRIMARY ⚠️ / FALLBACK ⚠️ | Requires timestamp-based quota tracking |
| Value Allowlist | Specific values only | OFFCHAIN_ONLY | Preflight (Guard) | PRIMARY ⚠️ | Cannot enforce on-chain without custom logic |

### 1.5 Gas & Fee Control

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Max Gas Per Transaction | Gas limit ceiling | NATIVE_SUPPORTED | Protocol (validation) | UNTESTED | Protocol validates tx.gas_limit |
| Max Fee Per Gas | Reject high fee transactions | NATIVE_SUPPORTED | Protocol (validation) | UNTESTED | Protocol validates tx.max_fee_per_gas <= vault.max_gasprice |
| Max Total Gas Cost | Per-transaction cost ceiling | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ / FALLBACK ✓ | Compute gas_limit * max_fee_per_gas, check against limit |
| Per-Sender Gas Budget | Daily/periodic gas budget | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay + storage) | PRIMARY ⚠️ / FALLBACK ⚠️ | Requires state tracking |
| Dynamic Fee Adjustment | Adjust fee based on market | OFFCHAIN_ONLY | Preflight (SDK) | ✓ | SDK can query current fees and adjust |

### 1.6 Rate Limiting & Cooldowns

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Transactions Per Block | Max txs per sender per block | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ⚠️ | Can check tx count per block.number |
| Transactions Per Day | Daily transaction limit | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay + storage) | PRIMARY ⚠️ | Requires block.timestamp tracking |
| Cooldown Between Txs | Minimum delay between transactions | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay + storage) | PRIMARY ⚠️ | Track last transaction timestamp |

### 1.7 Authorization & Revocation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Nonce-Based Authorization | Each authorization consumed on use | NATIVE_SUPPORTED | Protocol | UNTESTED | Sender nonce is incremented per spec |
| Time-Expiring Vouchers | Authorization expires at timestamp | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay + storage) | PRIMARY ⚠️ | Check block.timestamp against expiry |
| Revocation Flag | Admin can revoke authorization | CUSTOM_CONTRACT_SUPPORTED | On-Chain (admin + willPay) | PRIMARY ✓ | Admin sets flag, willPay checks flag |
| Per-Sender Revocation | Revoke single sender without policy change | CUSTOM_CONTRACT_SUPPORTED | On-Chain (admin + willPay) | PRIMARY ✓ | Mapping sender => revoked |

### 1.8 Complex Policies

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| AND conditions | All conditions must pass | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ | Multiple checks in willPay |
| OR conditions | Any condition can pass | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ | Multiple accept paths |
| Conditional Logic | Branch based on data | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ✓ | Full Solidity expressiveness |
| External Data Calls | Use oracle for decisions | CUSTOM_CONTRACT_SUPPORTED | On-Chain (willPay) | PRIMARY ⚠️ | willPay can call oracles but costs gas |
| Circuit Breaker | Pause policy if threshold exceeded | CUSTOM_CONTRACT_SUPPORTED | On-Chain (admin + willPay) | PRIMARY ✓ | Admin flag checked in willPay |

---

## 2. RAKSA Guard Features

### 2.1 Signature Validation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Sender Signature Verification | Verify ECDSA sender signature | NATIVE_SUPPORTED | Local (Guard) | ✓ | Standard ECDSA recovery |
| Payer Signature Verification | Verify ECDSA payer signature (EOA) | NATIVE_SUPPORTED | Local (Guard) | ✓ | Standard ECDSA recovery |
| Signature Domain Separation | Verify different digests for sender/payer | NATIVE_SUPPORTED | Local (Guard) | ✓ | Per proposal: TX_TYPE || RLP vs TX_TYPE || 0x00 || RLP |
| Nonce Matching | Verify sender nonce matches transaction | NATIVE_SUPPORTED | Local (Guard) | ✓ | Query current nonce, compare with tx.nonce |

### 2.2 Transaction Encoding Validation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| 14-Field Payload Check | Verify exactly 14 RLP fields | NATIVE_SUPPORTED | Local (Guard) | ✓ | Parse RLP structure |
| Field Type Validation | Verify each field is correct type | NATIVE_SUPPORTED | Local (Guard) | ✓ | Schema validation |
| Field Constraint Checks | uint64 bounds, non-zero addresses | NATIVE_SUPPORTED | Local (Guard) | ✓ | Per proposal rules |
| TX_TYPE Recognition | Verify 0x53 transaction type | NATIVE_SUPPORTED | Local (Guard) | ✓ | First byte must be 0x53 |

### 2.3 Funding & Fee Validation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Payer Vault Funds Check | Verify payer has locked balance | OFFCHAIN_ONLY | Preflight (Guard, eth_call) | ✓ | Query vault state, check >= water level |
| Sender Value Balance Check | Verify sender has value to transfer | OFFCHAIN_ONLY | Preflight (Guard, eth_call) | ✓ | Query sender balance, check >= tx.value |
| Fee Parameter Validation | max_fee >= base_fee, priority_fee range | NATIVE_SUPPORTED | Local (Guard) | ✓ | Arithmetic checks |
| Gas Limit Reasonableness | Gas limit is not excessive | OFFCHAIN_ONLY | Preflight (Guard) | ✓ | Compare against block.gasLimit |

### 2.4 Preflight Policy Check

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| willPay Simulation | eth_call willPay before submission | CUSTOM_CONTRACT_SUPPORTED | Preflight (Guard) | PRIMARY ✓ | Call without committing |
| Policy Rejection Detection | Identify if policy will reject | CUSTOM_CONTRACT_SUPPORTED | Preflight (Guard) | PRIMARY ✓ | Check return value |
| Detailed Reject Reason | Capture revert reason from willPay | CUSTOM_CONTRACT_SUPPORTED | Preflight (Guard) | PRIMARY ⚠️ | Requires trace_call or similar |
| Gas Cost Estimation | Estimate gas for preflight call | OFFCHAIN_ONLY | Preflight (Guard) | ✓ | Local simulation |

### 2.5 Diagnostic Features

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Reject Reason Explanation | Human-readable policy violation | CUSTOM_CONTRACT_SUPPORTED | Preflight (Guard) | PRIMARY ⚠️ | Depends on willPay implementation |
| Transaction Simulation | Dry-run without committing | OFFCHAIN_ONLY | Preflight (Guard) | ✓ | eth_call to destination contract |
| Gas Estimation | Predict gas consumption | OFFCHAIN_ONLY | Preflight (Guard) | ✓ | Standard gas estimation |
| Fee Impact Analysis | Show fee cost breakdown | OFFCHAIN_ONLY | Preflight (Guard) | ✓ | Arithmetic on fee parameters |

---

## 3. RAKSA Lens Features

### 3.1 Transaction Inspection

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Parse 0x53 Transaction | Decode 14-field payload | NATIVE_SUPPORTED | Read (Lens) | ✓ | RLP parsing |
| Extract Payer Identity | Identify payer from tx body | NATIVE_SUPPORTED | Read (Lens) | ✓ | Direct field read |
| Extract Sender Identity | Recover sender from signature | NATIVE_SUPPORTED | Read (Lens) | ✓ | ECDSA recovery |
| Identify Target Contract | Extract `to` field | NATIVE_SUPPORTED | Read (Lens) | ✓ | Direct field read |
| Identify Function Called | Extract selector from data | NATIVE_SUPPORTED | Read (Lens) | ✓ | First 4 bytes of data |
| Decode Function Arguments | Decode calldata per ABI | OFFCHAIN_ONLY | Read (Lens) | ✓ | ABI-dependent |

### 3.2 Receipt Analysis

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Transaction Status | Success or revert | NATIVE_SUPPORTED | Read (Lens) | ✓ | receipt.status field |
| Gas Consumed | Actual gas used | NATIVE_SUPPORTED | Read (Lens) | ✓ | receipt.gasUsed field |
| Fee Obligation | Compute gas_used * effective_gas_price | NATIVE_SUPPORTED | Read (Lens) | ✓ | Arithmetic on gas + fee fields |
| Payer Debit Amount | Fee charged to payer vault | OFFCHAIN_ONLY | Read (Lens) | ⚠️ | No on-chain record (settlement at block level) |
| Logs/Events Captured | Extract transaction events | NATIVE_SUPPORTED | Read (Lens) | ✓ | receipt.logs field |
| Policy Decision Logged | Extract willPay logs (PRIMARY) | CUSTOM_CONTRACT_SUPPORTED | Read (Lens) | PRIMARY ✓ | If policy contract emits events |

### 3.3 Historical Analysis

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Transaction History | Query sender's transactions | OFFCHAIN_ONLY | Read (Lens) | ✓ | Requires indexing service |
| Payer Transactions | Query all txs for payer | OFFCHAIN_ONLY | Read (Lens) | ✓ | Requires indexing service |
| Policy Transactions | Query txs using specific policy | OFFCHAIN_ONLY | Read (Lens) | ✓ | Requires indexing + policy tracking |
| Fee Trends | Analyze fees over time | OFFCHAIN_ONLY | Read (Lens) | ✓ | Historical analysis |
| Rejection Patterns | Identify frequent policy rejections | OFFCHAIN_ONLY | Read (Lens) | ✓ | Pattern analysis |

---

## 4. RAKSA Intelligence Features

### 4.1 Sponsor Pool Monitoring

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Monitor Vault Balance | Track sponsor locked balance | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Poll SponsorRegistry vault state |
| Track Fee Accrual | Accumulate fees from transactions | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Sum gas_used * effective_gas_price per block |
| Collateral Tracking | Monitor locked vs. available | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Query vault structure |
| Withdrawal Pending State | Identify sponsors in withdrawal | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Query vault.withdraw_pending_amount |
| Multi-Sponsor Aggregation | Combine stats across sponsors | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Aggregation logic |

### 4.2 Quota Management

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Per-Sender Quota Tracking | Track spending by sender | OFFCHAIN_ONLY | Monitor (Intelligence) | PRIMARY ✓ / FALLBACK ✓ | Query willPay state or events |
| Per-Target Quota Tracking | Track spending by contract | OFFCHAIN_ONLY | Monitor (Intelligence) | PRIMARY ✓ | Requires policy event logs |
| Per-Day Quota Calculation | Reset quotas at day boundary | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Timestamp-based logic |
| Quota Depletion Alert | Notify when quota running low | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Threshold-based alerting |
| Quota Forecasting | Predict depletion time | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Trend extrapolation |

### 4.3 Health Monitoring

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Transaction Success Rate | % of accepted txs | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Requires indexing |
| Policy Rejection Rate | % of rejected txs | OFFCHAIN_ONLY | Monitor (Intelligence) | PRIMARY ✓ | From willPay logs |
| Revert Rate | % of reverted tx bodies | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | From receipt status |
| Gas Efficiency | Average gas per transaction | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Aggregation |
| Fee Performance | Average fee per transaction | OFFCHAIN_ONLY | Monitor (Intelligence) | ✓ | Aggregation |

### 4.4 Alerting

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Low Balance Alert | Warn when funds running low | OFFCHAIN_ONLY | Alert (Intelligence) | ✓ | Threshold-based |
| Depletion Alert | Warn when quota will deplete soon | OFFCHAIN_ONLY | Alert (Intelligence) | ✓ | Forecasting-based |
| Rejection Surge Alert | High policy rejection rate | OFFCHAIN_ONLY | Alert (Intelligence) | ✓ | Anomaly detection |
| Revert Surge Alert | High transaction failure rate | OFFCHAIN_ONLY | Alert (Intelligence) | ✓ | Anomaly detection |
| Email/Webhook Notification | Send alerts to external systems | OFFCHAIN_ONLY | Alert (Intelligence) | ✓ | Standard notification channels |

---

## 5. RAKSA SDK Features

### 5.1 Transaction Building

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Build 0x53 Transaction | Create transaction object | NATIVE_SUPPORTED | Build (SDK) | ✓ | RLP encoding per proposal |
| Sign Sender | ECDSA sign with sender private key | NATIVE_SUPPORTED | Build (SDK) | ✓ | Standard ECDSA |
| Sign Payer (EOA) | ECDSA sign with payer private key | NATIVE_SUPPORTED | Build (SDK) | ✓ | Standard ECDSA |
| Handle Contract Payer | Support contract payer_data | CUSTOM_CONTRACT_SUPPORTED | Build (SDK) | PRIMARY ✓ / FALLBACK ✓ | Accept arbitrary payer_data |
| Support Access List | Include EIP-2930 access list | NATIVE_SUPPORTED | Build (SDK) | ✓ | Standard encoding |
| Gas Estimation | Estimate gas for transaction | OFFCHAIN_ONLY | Build (SDK) | ✓ | Standard eth_estimateGas |

### 5.2 Transaction Submission

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Submit Raw Transaction | eth_sendRawTransaction | NATIVE_SUPPORTED | Submit (SDK) | ✓ | Standard RPC method |
| Wait for Receipt | Poll for confirmation | OFFCHAIN_ONLY | Submit (SDK) | ✓ | Standard pattern |
| Wait for Confirmation | Wait N blocks | OFFCHAIN_ONLY | Submit (SDK) | ✓ | Standard pattern |
| Retry on Failure | Resubmit on error | OFFCHAIN_ONLY | Submit (SDK) | ✓ | Configurable |
| Transaction Acceleration | Replace with higher gas (EIP-1559) | OFFCHAIN_ONLY | Submit (SDK) | ⚠️ | Requires careful sender nonce handling |

### 5.3 Error Handling

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Signature Invalid Error | Clear error on bad signature | NATIVE_SUPPORTED | Error (SDK) | ✓ | Standard ECDSA validation |
| Funding Insufficient Error | Clear error when payer unfunded | OFFCHAIN_ONLY | Error (SDK) | ✓ | Preflight check |
| Policy Rejected Error | Clear error when willPay returns false | CUSTOM_CONTRACT_SUPPORTED | Error (SDK) | PRIMARY ✓ / FALLBACK ✓ | Preflight willPay call |
| Field Constraint Violation | Error on invalid field values | NATIVE_SUPPORTED | Error (SDK) | ✓ | Local validation |
| Nonce Conflict Error | Error when sender nonce mismatched | OFFCHAIN_ONLY | Error (SDK) | ✓ | Query current nonce |

### 5.4 Preflight Validation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Full Validation Pipeline | Run all checks before submit | NATIVE_SUPPORTED | Validate (SDK) | ✓ | Composable validators |
| Skip Expensive Checks | Option to skip eth_call checks | OFFCHAIN_ONLY | Validate (SDK) | ✓ | Performance optimization |
| Detailed Report | List all checks and results | OFFCHAIN_ONLY | Validate (SDK) | ✓ | Diagnostic output |

---

## 6. RAKSA CLI Features

### 6.1 Developer Diagnostics

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Verify Network | Check Pharos connectivity | NATIVE_SUPPORTED | CLI (Diagnostic) | ✓ | Simple RPC ping |
| Check 0x53 Support | Query network for 0x53 support | UNKNOWN | CLI (Diagnostic) | UNTESTED | May require GAP-001 closure |
| List Sponsors | Show deployed sponsors | NATIVE_SUPPORTED | CLI (Diagnostic) | ✓ | Query chain |
| Verify Sponsor Interface | Check if sponsor is ISponsor | CUSTOM_CONTRACT_SUPPORTED | CLI (Diagnostic) | ✓ | ERC-165 check |
| Check Collateral | Query sponsor vault state | OFFCHAIN_ONLY | CLI (Diagnostic) | ✓ | Read SponsorRegistry |

### 6.2 Transaction Inspection

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Parse Transaction | Decode 0x53 transaction | NATIVE_SUPPORTED | CLI (Inspect) | ✓ | RLP parsing |
| Verify Signatures | Check sender/payer signatures | NATIVE_SUPPORTED | CLI (Inspect) | ✓ | ECDSA recovery |
| Analyze Receipt | Show transaction results | NATIVE_SUPPORTED | CLI (Inspect) | ✓ | Receipt parsing |
| Show Fee Breakdown | Display gas and fee calculations | NATIVE_SUPPORTED | CLI (Inspect) | ✓ | Arithmetic |
| Compare Against Policy | Show if policy would approve | CUSTOM_CONTRACT_SUPPORTED | CLI (Inspect) | PRIMARY ✓ | eth_call willPay |

### 6.3 Policy Management

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Deploy Policy Contract | Compile and deploy willPay contract | CUSTOM_CONTRACT_SUPPORTED | CLI (Admin) | PRIMARY ✓ | Foundry integration |
| Configure Allowlist | Update policy allowlists | CUSTOM_CONTRACT_SUPPORTED | CLI (Admin) | PRIMARY ✓ | Contract call |
| Set Limits | Update policy limits | CUSTOM_CONTRACT_SUPPORTED | CLI (Admin) | PRIMARY ✓ | Contract call |
| Revoke Sender | Block specific sender | CUSTOM_CONTRACT_SUPPORTED | CLI (Admin) | PRIMARY ✓ | Contract call |
| Pause Policy | Emergency pause | CUSTOM_CONTRACT_SUPPORTED | CLI (Admin) | PRIMARY ✓ | Contract call |

### 6.4 Benchmarking

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Gas Measurement | Measure actual gas per operation | NATIVE_SUPPORTED | CLI (Benchmark) | ✓ | Submit and analyze |
| Fee Analysis | Show fee cost breakdown | NATIVE_SUPPORTED | CLI (Benchmark) | ✓ | Arithmetic |
| Performance Report | Latency and throughput | OFFCHAIN_ONLY | CLI (Benchmark) | ✓ | Timing analysis |

---

## 7. RAKSA Verification Lab Features

### 7.1 Challenge Proof Generation

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Generate Sender Proof | Show sender was correctly identified | NATIVE_SUPPORTED | Verify Lab | ✓ | Tx parsing + signature recovery |
| Generate Payer Proof | Show payer was correctly identified | NATIVE_SUPPORTED | Verify Lab | ✓ | Tx parsing + field extraction |
| Generate Policy Proof | Show policy was correctly enforced | CUSTOM_CONTRACT_SUPPORTED | Verify Lab | PRIMARY ✓ | willPay logs + state changes |
| Generate Fee Proof | Show fee was correctly calculated | NATIVE_SUPPORTED | Verify Lab | ✓ | Receipt + calculation verification |
| Generate Revert Proof | Show application call reverted | NATIVE_SUPPORTED | Verify Lab | ✓ | Receipt status + logs |

### 7.2 Account Scenarios

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Account A Tests | Sender identity verification | NATIVE_SUPPORTED | Verify Lab | ✓ | Use challenge Account A |
| Account B Tests | Payer identity verification | NATIVE_SUPPORTED | Verify Lab | ✓ | Use challenge Account B |
| Account C Tests | Third-party observer verification | NATIVE_SUPPORTED | Verify Lab | ✓ | Use challenge Account C |
| Call Isolation Test | Verify only target contract called | OFFCHAIN_ONLY | Verify Lab | ⚠️ | Requires trace analysis |
| Fee Attribution Test | Verify payer was charged | OFFCHAIN_ONLY | Verify Lab | ⚠️ | Requires vault state tracking |
| Quota Reconciliation | Verify quota state matches expectations | CUSTOM_CONTRACT_SUPPORTED | Verify Lab | PRIMARY ✓ | Query willPay state |

### 7.3 Boundary Verification

| Feature | Description | Capability | Location | Status | Notes |
|---------|-------------|------------|----------|--------|-------|
| Gas Limit Boundary | Test maximum gas limit | NATIVE_SUPPORTED | Verify Lab | ✓ | Gradually increase gas_limit |
| Fee Ceiling Boundary | Test maximum fee per gas | NATIVE_SUPPORTED | Verify Lab | ✓ | Gradually increase max_fee_per_gas |
| Value Limit Boundary | Test maximum value transfer | NATIVE_SUPPORTED | Verify Lab | ✓ | Gradually increase value |
| Quota Ceiling Boundary | Test maximum spending | CUSTOM_CONTRACT_SUPPORTED | Verify Lab | PRIMARY ✓ | Gradually exhaust quota |
| Policy Rejection Test | Verify policy correctly rejects | CUSTOM_CONTRACT_SUPPORTED | Verify Lab | PRIMARY ✓ | Craft invalid transactions |

---

## 8. Summary by Capability Type

### Native Supported (Protocol-Level)

✓ **Fully on-chain, consensus-critical, cannot be bypassed**

- Sender ECDSA signature validation & recovery
- Payer ECDSA signature validation & recovery
- Max gas limit enforcement
- Fee parameter validation (max_fee >= base_fee)
- Nonce ordering
- Transaction encoding/decoding
- Receipt generation
- 0x53 transaction type (IF network supports it)

**Status:** Specification documented, **network support UNTESTED**

---

### Custom Contract Supported (willPay)

✓ **On-chain but application-specific, implemented in developer's policy contract**

- Sender allowlist/blocklist
- Target contract allowlist/blocklist
- Function selector allowlist/blocklist
- Per-transaction spending caps
- Per-sender quota tracking
- Rate limiting
- Time-expiring authorizations
- Policy revocation
- Complex policy logic (AND/OR/conditions)
- Policy event logging for audit trail

**Status:** Architecture designed, **implementation depends on GAP-004 closure (can deploy custom sponsors)**

---

### Off-Chain Only (Preflight or Monitoring)

✓ **Validated locally or via monitoring, not enforced on-chain**

- Guard preflight validation
- SDK transaction construction
- Policy rejection diagnosis
- Fee estimation
- Quota forecasting & depletion alerts
- Transaction history analysis
- Performance metrics
- Anomaly detection

**Status:** Standard patterns, **fully implementable with current evidence**

---

### Not Supported or Unknown

⚠️ **No technical path or insufficient evidence**

- Private transaction data (all on-chain)
- Payer privacy (payer exposed in tx)
- DoS prevention (depends on network admission policy)
- Multi-signature policy approval (can build, not natively supported)
- Cross-chain sponsorship (beyond scope)

---

## 9. Feature Availability by Architecture

### PRIMARY Architecture (Custom willPay)

**Fully Available:**
- All custom contract features
- Full policy expressiveness
- On-chain audit trail (willPay logs)
- Multiple independent sponsor policies
- Developer sovereignty

**Requires:**
- Custom sponsor deployment capability (GAP-004)
- willPay function working (GAP-002)

---

### FALLBACK Architecture (RAKSA Uber-Sponsor + Off-Chain Engine)

**Fully Available:**
- Standard policy checks (sender, target, function, gas, value)
- Off-chain policy flexibility
- Shared infrastructure cost
- Fallback if custom sponsors restricted

**Limited:**
- Cannot implement complex policies per-application
- Policy logic centralized in RAKSA service
- No on-chain policy verification

**Requires:**
- Ability to submit with custom payer_data (GAP-001)
- RAKSA service availability

---

## 10. Blockers by Feature

| Feature Category | PRIMARY Blocker | FALLBACK Blocker | Priority |
|------------------|-----------------|-----------------|----------|
| Sender Management | GAP-004 | None | CRITICAL |
| Target Management | GAP-004 | None | CRITICAL |
| Gas Control | GAP-001, GAP-003 | GAP-001 | CRITICAL |
| Fee Control | GAP-001, GAP-003 | GAP-001 | CRITICAL |
| Preflight Validation | GAP-002 (eth_call willPay) | None | HIGH |
| Monitoring | GAP-001 (0x53 acceptance) | GAP-001 | HIGH |
| Verification Lab | GAP-006, GAP-007 | GAP-006, GAP-007 | MEDIUM |

---

## 11. MVP Feature Set

**Minimum Viable Product for testnet launch:**

**PRIMARY MVP (if GAP-004 positive):**
- ✓ Deploy custom willPay contract
- ✓ Sender allowlist
- ✓ Target contract allowlist
- ✓ Per-transaction gas limit
- ✓ RAKSA Guard preflight validation
- ✓ RAKSA SDK transaction building
- ✓ RAKSA Lens transaction inspection
- ✓ Manual quota monitoring

**FALLBACK MVP (if GAP-004 negative):**
- ✓ Off-chain policy definition
- ✓ RAKSA Uber-Sponsor for contract payer
- ✓ RAKSA Guard validation
- ✓ RAKSA SDK with RAKSA service integration
- ✓ RAKSA Lens transaction inspection
- ✓ Manual monitoring

**Post-MVP (v1.1):**
- ✗ Per-sender quota tracking
- ✗ Time-based limits
- ✗ RAKSA Intelligence monitoring
- ✗ RAKSA Verification Lab
- ✗ RAKSA Dashboard
- ✗ RAKSA CLI

---

## 12. Recommendation

**All major features are IMPLEMENTABLE once critical gaps close:**

- PRIMARY architecture provides full customization and on-chain enforcement
- FALLBACK architecture provides solid functionality with less sovereignty
- Both share SDK, Guard, and Lens infrastructure
- Off-chain monitoring features fully available

**Confidence Level:** MEDIUM (depends on GAP closure)

**Next Step:** Complete GAP-001 through GAP-005 verification before feature prioritization.
