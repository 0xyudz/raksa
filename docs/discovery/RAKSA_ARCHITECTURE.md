# RAKSA ARCHITECTURE

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Status:** PHASE 0 DESIGN PROPOSAL  
**Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Revision:** 1.0 - Conditional (Primary + Fallback Architectures)

---

## 1. Executive Summary

RAKSA is designed as a **modular gas sponsorship platform** providing protection, control, and intelligence for sponsored transactions on Pharos. This document proposes two architectures:

- **PRIMARY:** Custom `willPay` policy contracts (if GAP-004 closure is positive)
- **FALLBACK:** Hybrid on-chain validation + off-chain policy engine (if custom sponsors cannot be deployed)

Both architectures provide RAKSA's core value: programmable protection, preflight validation, and transaction monitoring.

---

## 2. Architecture Overview

### 2.1 System Components

```
┌─────────────────────────────────────────────────────────────────┐
│                        RAKSA Platform                            │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐           │
│  │ RAKSA Policy │  │  RAKSA Guard │  │  RAKSA Lens  │           │
│  │   Engine     │  │              │  │              │           │
│  └──────────────┘  └──────────────┘  └──────────────┘           │
│        │                   │                   │                 │
│        ├─────────────────────────────────────────────────────    │
│        │                                                │        │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │        │
│  │ RAKSA SDK    │  │ RAKSA CLI    │  │ RAKSA Dash   │ │        │
│  │              │  │              │  │              │ │        │
│  └──────────────┘  └──────────────┘  └──────────────┘ │        │
│        │                   │                   │       │        │
└────────┼───────────────────┼───────────────────┼───────┼────────┘
         │                   │                   │       │
      ┌──┴──────────────────────────────────────┴───────┴──┐
      │                                                    │
      │         RAKSA Intelligence Module                 │
      │  (Sponsor pool monitoring, quota tracking)        │
      │                                                    │
      └──┬─────────────────────────────────────────────┬──┘
         │                                             │
   ┌─────┴──────────────────────────┬──────────────────┴──────┐
   │                                │                        │
┌──┴────────────────┐    ┌─────────┴───────┐    ┌────────────┴──┐
│  RAKSA Contracts  │    │  SponsorRegistry│    │  Pharos      │
│  (willPay impl.)  │    │  (native)       │    │  Network     │
│                   │    │                 │    │              │
│  - Policy Engine  │    │  - Vault mgmt   │    │  - 0x53 Tx   │
│  - Verification   │    │  - Fee settling │    │  - Sponsors  │
│  - Quota store    │    │  - Collateral   │    │  - Routing   │
└───────────────────┘    └─────────────────┘    └──────────────┘
```

### 2.2 Trust Model

| Component | Runs | Trust Assumption | 
|-----------|------|------------------|
| Policy Engine | On-chain (PRIMARY) / Off-chain (FALLBACK) | Deterministic policy evaluation |
| Guard | Off-chain (Developer) | Local preflight validation |
| Lens | Off-chain (Read-only) | Chain state correctly represents sponsorship |
| SDK | Client (Developer) | Tx construction matches Pharos spec |
| Intelligence | Off-chain (RAKSA) | Accurate block monitoring |

---

## 3. PRIMARY ARCHITECTURE: Custom willPay Policies

**Prerequisites:** GAP-001, GAP-002, GAP-003, GAP-004 must close POSITIVE

### 3.1 Core Flow: Primary Architecture

```
Developer               RAKSA                    Pharos Network
    │                      │                           │
    ├──Create Policy───────>│                           │
    │  (Solidity)           │                           │
    │                       ├──Deploy Policy Contract──>│
    │                       │                           │
    │                       │<──Policy Address---------│
    │                       │                           │
    ├──Create Tx Params────>│                           │
    │  (sender, payer,      │                           │
    │   destination, data)  │                           │
    │                       │                           │
    │                       ├──eth_call willPay────────>│
    │                       │  (preflight test)         │
    │                       │                           │
    │                       │<──willPay result────────│
    │                       │                           │
    ├─<Choose to Continue>─>│                           │
    │                       │                           │
    │                       ├──Build 0x53 Tx──────────>│
    │                       │                           │
    │                       ├──Sign (sender + payer)───>│
    │                       │                           │
    │                       ├──eth_sendRawTransaction──>│
    │                       │  (0x53 encoded)           │
    │                       │                           │
    │                       │<──Tx Hash──────────────│
    │                       │                           │
    │<────Monitor Status────┤<──Receipt/Status────────│
    │                       │                           │
    │                       ├──eth_call willPay────────>│
    │                       │  (verify post-tx)         │
    │                       │  (optional audit)         │
    │                       │                           │
    │<────Analytics────────│<──Payer attribution────│
```

### 3.2 Components: Primary Architecture

#### 3.2.1 RAKSA Policy Engine Contract

**Deployed to Pharos by application developer**

```solidity
pragma solidity ^0.8.20;

import {ISponsor} from "@pharos/interfaces/ISponsor.sol";
import {PaymentContext} from "@pharos/interfaces/PaymentContext.sol";

contract RAKSAPolicyEngine is ISponsor {
    // Policy configuration
    mapping(address sender => bool allowed) public senderAllowlist;
    mapping(address target => bool allowed) public targetAllowlist;
    mapping(bytes4 selector => bool allowed) public functionAllowlist;
    mapping(address sender => uint256 spent) public senderSpending;
    
    uint256 public maxPerTransaction;
    uint256 public maxPerSenderPerDay;
    address public policyAdmin;
    
    // Events
    event PolicyEnforced(
        address indexed sender,
        address indexed target,
        bytes4 selector,
        uint256 gasCost,
        bool allowed
    );
    
    constructor(address admin) {
        policyAdmin = admin;
    }
    
    // Core willPay implementation
    function willPay(PaymentContext calldata ctx) 
        external 
        override 
        returns (bool willing)
    {
        // Check 1: Sender allowlist
        if (!senderAllowlist[ctx.sender]) {
            emit PolicyEnforced(ctx.sender, address(0), bytes4(0), 0, false);
            return false;
        }
        
        // Check 2: Target allowlist (if call is to contract)
        if (ctx.calls.length > 0) {
            address target = ctx.calls[0].to;
            if (target != address(0) && !targetAllowlist[target]) {
                emit PolicyEnforced(ctx.sender, target, bytes4(0), 0, false);
                return false;
            }
        }
        
        // Check 3: Function selector allowlist
        if (ctx.calls.length > 0 && ctx.calls[0].data.length >= 4) {
            bytes4 selector = bytes4(ctx.calls[0].data[:4]);
            if (!functionAllowlist[selector]) {
                emit PolicyEnforced(
                    ctx.sender, ctx.calls[0].to, selector, 0, false
                );
                return false;
            }
        }
        
        // Check 4: Per-transaction gas limit
        uint256 estimatedCost = ctx.gasLimit * ctx.maxFeePerGas;
        if (estimatedCost > maxPerTransaction) {
            emit PolicyEnforced(
                ctx.sender, address(0), bytes4(0), estimatedCost, false
            );
            return false;
        }
        
        // Check 5: Per-sender daily spending (optional, requires oracle/time)
        // This would require external data or timestamp-based tracking
        // Simplified version omitted for clarity
        
        // Authorization accepted
        emit PolicyEnforced(
            ctx.sender, 
            ctx.calls.length > 0 ? ctx.calls[0].to : address(0),
            ctx.calls.length > 0 && ctx.calls[0].data.length >= 4 
                ? bytes4(ctx.calls[0].data[:4]) 
                : bytes4(0),
            estimatedCost,
            true
        );
        return true;
    }
    
    // Admin functions
    function setSenderAllowlist(address[] calldata senders, bool[] calldata allowed)
        external
        onlyAdmin
    {
        for (uint i = 0; i < senders.length; i++) {
            senderAllowlist[senders[i]] = allowed[i];
        }
    }
    
    function setTargetAllowlist(address[] calldata targets, bool[] calldata allowed)
        external
        onlyAdmin
    {
        for (uint i = 0; i < targets.length; i++) {
            targetAllowlist[targets[i]] = allowed[i];
        }
    }
    
    modifier onlyAdmin() {
        require(msg.sender == policyAdmin);
        _;
    }
}
```

**Responsibility:**
- Enforce sender/target/function policies
- Validate gas limits and spending
- Return true/false authorization decision
- Emit events for audit trail
- Can update quota state (locked in authorization frame)

**Deployment:** Developer deploys to Pharos testnet, registers with SponsorRegistry

#### 3.2.2 RAKSA SDK

**Client library (TypeScript/JavaScript, Python, Go)**

Provides:
- 0x53 transaction encoding/decoding
- Sponsor selection (by policy)
- Preflight willPay testing (eth_call)
- Transaction signing (sender + payer)
- RPC submission helpers
- Receipt parsing and payer attribution

```typescript
// Example SDK usage (TypeScript)
import { RAKSAClient, SponsorType } from "@raksa/sdk";

const client = new RAKSAClient({
    rpcUrl: "https://atlantic.dplabs-internal.com",
    chainId: 688689
});

// Step 1: Create sponsored transaction params
const txParams = {
    sender: senderAddress,
    payer: sponsorAddress,
    to: targetContract,
    value: ethers.parseEther("0"),
    data: contractInterface.encodeFunctionData("mint", [recipientAddress]),
    maxFeePerGas: ethers.parseUnits("10", "gwei"),
    maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
    gas: 100000
};

// Step 2: Preflight check (eth_call willPay without committing)
const preflight = await client.preflightCheck(txParams);
if (!preflight.willPay) {
    console.log("Policy rejected:", preflight.reason);
    return;
}

// Step 3: Sign and submit
const tx0x53 = client.buildSponsoredTransaction(txParams);
const signedTx = await client.signTransaction(tx0x53, senderPrivateKey, payerPrivateKey);
const txHash = await client.submitTransaction(signedTx);

// Step 4: Monitor
const receipt = await client.waitForReceipt(txHash);
console.log("Payer:", receipt.payer);
console.log("Status:", receipt.status);
```

#### 3.2.3 RAKSA Guard

**Off-chain preflight validation service**

Runs locally by application developer

**Responsibility:**
- Validate 0x53 transaction encoding
- Check sender/payer signatures without submitting
- Call willPay via eth_call to test policy
- Provide diagnostic feedback
- Cache policy results to reduce RPC calls

**Output:** "PASS" or "FAIL" with detailed reason

#### 3.2.4 RAKSA Lens

**Read-only transaction inspection service**

**Responsibility:**
- Query historical sponsored transactions
- Extract payer attribution from tx bodies
- Analyze receipts (status, gas used, logs)
- Correlate transactions to policies
- Reconstruct fee obligations from receipts

#### 3.2.5 RAKSA Intelligence

**Off-chain monitoring and analytics**

**Responsibility:**
- Monitor sponsor pool balances
- Track payer vault states
- Calculate quota utilization
- Alert on depletion risks
- Generate reconciliation reports

#### 3.2.6 RAKSA Dashboard

**Web UI for visibility**

**Features:**
- Policy administration
- Sponsor pool monitoring
- Transaction history
- Quota analytics
- Alert configuration

---

## 4. FALLBACK ARCHITECTURE: Hybrid On-Chain/Off-Chain

**Prerequisites:** GAP-004 closure is NEGATIVE or confirms custom sponsors cannot be registered

**Assumption:** Pharos network only allows pre-deployed sponsors, or registration is restricted

### 4.1 Core Flow: Fallback Architecture

```
Developer               RAKSA Off-Chain            Pharos Network
    │                        │                            │
    ├──Define Policy────────>│                            │
    │  (JSON/declarative)    │                            │
    │                        ├──Monitor Events───────────>│
    │                        │  (willPay calls)           │
    │                        │                            │
    ├──Create Tx────────────>│                            │
    │  (candidate 0x53)      │                            │
    │                        ├──Validate Policy Locally──>│
    │                        │  (signer checks, limits)   │
    │                        │                            │
    │                        ├──Approve/Reject───────────>│
    │                        │  (emit via signed message) │
    │                        │                            │
    │<──Approval Signal──────│                            │
    │                        │                            │
    ├──Sign Tx (Sender)─────>│                            │
    │                        │                            │
    ├──Sign Approval────────>│                            │
    │  (RAKSA off-chain sig) │                            │
    │                        │                            │
    ├──Compose Full Tx──────>│                            │
    │  (include RAKSA sig    │                            │
    │   in payer_data)       │                            │
    │                        │                            │
    │                        ├──eth_sendRawTransaction───>│
    │                        │  (0x53 to network)         │
    │                        │                            │
    │                        │<──Monitor for event───────│
    │                        │  (willPay from pre-deploy │
    │                        │   sponsor that checks sig) │
    │                        │                            │
    │<──Payer attribution────│<──Receipt with payer──────│
```

### 4.2 Components: Fallback Architecture

#### 4.2.1 Pre-Deployed RAKSA Sponsor Contract

**Deployed once to Pharos by RAKSA team**

Implements `ISponsor.willPay()` to verify off-chain RAKSA signatures:

```solidity
pragma solidity ^0.8.20;

import {ISponsor} from "@pharos/interfaces/ISponsor.sol";
import {PaymentContext} from "@pharos/interfaces/PaymentContext.sol";
import {SignatureVerification} from "./SignatureVerification.sol";

contract RAKSAUberSponsor is ISponsor {
    // RAKSA signing key (multisig or DAO-controlled)
    address public raksa_signer;
    
    // Policy metadata stored off-chain, referenced by hash
    mapping(bytes32 policyHash => PolicyMetadata) public policies;
    
    struct PolicyMetadata {
        address owner;
        bytes32 configHash;
        bool active;
    }
    
    function willPay(PaymentContext calldata ctx)
        external
        override
        returns (bool willing)
    {
        // Expect payer_data to contain:
        // [0:32] - policy hash
        // [32:64] - RAKSA signature (truncated or full)
        // [64:] - sender authorization from RAKSA system
        
        require(ctx.payerData.length >= 32, "Invalid payer_data format");
        
        bytes32 policyHash = bytes32(ctx.payerData[:32]);
        require(policies[policyHash].active, "Policy not active");
        
        // Reconstruct message signed by RAKSA off-chain
        bytes32 message = keccak256(abi.encode(
            ctx.sender,
            ctx.chainId,
            ctx.nonce,
            ctx.calls[0].to,
            keccak256(ctx.calls[0].data),
            ctx.maxFeePerGas,
            ctx.gasLimit,
            policyHash
        ));
        
        // Verify RAKSA signature in payer_data
        bool valid = SignatureVerification.verify(
            message,
            ctx.payerData[32:], // RAKSA signature
            raksa_signer
        );
        
        return valid;
    }
}
```

**Responsibility:**
- Verify signatures from RAKSA off-chain policy engine
- Authorize transactions that RAKSA has approved
- Cannot implement custom policies (all policies off-chain)

#### 4.2.2 RAKSA Off-Chain Policy Engine

**Runs as service by RAKSA team (or developer if self-hosted)**

**Input:** Transaction metadata, policy definition

**Process:**
1. Validate sender against policy allowlist
2. Validate target contract and function
3. Check gas limits and spending caps
4. Verify signatures
5. Generate RAKSA approval signature

**Output:** Signed approval that can be embedded in payer_data

**Code (Pseudocode):**
```typescript
class RAKSAPolicyEngine {
    async evaluateAndSign(
        policyHash: string,
        txMetadata: TransactionMetadata,
        senderSig: string,
        payerSig: string
    ): Promise<{ approved: boolean; signature: string }> {
        // 1. Load policy from storage
        const policy = await this.loadPolicy(policyHash);
        
        // 2. Validate sender
        if (!policy.senderAllowlist.includes(txMetadata.sender)) {
            return { approved: false, signature: "" };
        }
        
        // 3. Validate target
        if (!policy.targetAllowlist.includes(txMetadata.to)) {
            return { approved: false, signature: "" };
        }
        
        // 4. Check limits
        const estimatedCost = txMetadata.gas * txMetadata.maxFeePerGas;
        if (estimatedCost > policy.maxPerTx) {
            return { approved: false, signature: "" };
        }
        
        // 5. If all checks pass, sign approval
        const message = ethers.solidityPackedKeccak256(
            ["address", "uint256", "uint64", "address", "bytes32", "uint256", "uint256", "bytes32"],
            [
                txMetadata.sender,
                txMetadata.chainId,
                txMetadata.nonce,
                txMetadata.to,
                keccak256(txMetadata.data),
                txMetadata.maxFeePerGas,
                txMetadata.gas,
                policyHash
            ]
        );
        
        const signature = this.sign(message, this.privateKey);
        return { approved: true, signature };
    }
}
```

#### 4.2.3 RAKSA SDK (Fallback)

Modified to work with off-chain policy engine:

```typescript
// Step 1: Send policy evaluation request to RAKSA service
const evaluation = await client.evaluatePolicyOffchain({
    policyHash: policyId,
    sender: senderAddress,
    to: targetContract,
    data: encodedCalldata,
    maxFeePerGas: ethers.parseUnits("10", "gwei"),
    gas: 100000
});

if (!evaluation.approved) {
    throw new Error("Policy rejected: " + evaluation.reason);
}

// Step 2: Build 0x53 tx with RAKSA approval signature in payer_data
const txParams = {
    // ... standard fields ...
    payer: RAKSAUberSponsorAddress,
    payer_data: evaluation.signature + ethers.getAddress(policyHash).slice(2)
};

// Step 3: Sign and submit as before
const signed = await client.signTransaction(txParams, senderKey, payerKey);
await client.submitTransaction(signed);
```

---

## 5. Comparison: Primary vs. Fallback

| Aspect | PRIMARY | FALLBACK |
|--------|---------|----------|
| **Custom Contracts** | ✓ Deploy own willPay | ✗ Use RAKSA sponsor |
| **Policy Latency** | ~200ms (eth_call + RPC) | ~50ms (local eval) |
| **Policy Determinism** | On-chain (guaranteed) | Off-chain (depends on service) |
| **Customization** | Full Solidity expressiveness | Limited to predefined checks |
| **Sovereignty** | Developer controls logic | RAKSA controls signer |
| **Cost** | Sponsor deployment + storage | Lower (shared infrastructure) |
| **Audit Trail** | On-chain willPay logs | Off-chain signatures |
| **Verification Lab** | On-chain challenge bounds | Signed receipts + signatures |
| **Scalability** | Multi-sponsor federation | Single RAKSA service |

**Recommendation if PRIMARY not available:** Fallback provides 80% of RAKSA value with simpler infrastructure.

---

## 6. Data Flow: Shared Components

Both architectures share:
- RAKSA Guard (preflight validation)
- RAKSA Lens (transaction inspection)
- RAKSA Intelligence (monitoring)
- RAKSA SDK (transaction construction)

### 6.1 Sponsor Pool Monitoring

```
Pharos Network
    │
    ├──Block events (every block)
    │
RAKSA Intelligence Service
    │
    ├──Monitor SponsorRegistry
    │  - Vault balance changes
    │  - Fee settlements
    │  - Collateral locks/unlocks
    │
    ├──Monitor Policy Contracts (PRIMARY)
    │  - willPay calls (via event logs)
    │  - Policy rejections
    │  - State updates
    │
    ├──Update internal state
    │  - Quota tracking
    │  - Sponsor reputation
    │  - Depletion predictions
    │
    └──Generate alerts/dashboards
       - Low balance warnings
       - Usage analytics
       - Policy performance
```

### 6.2 Transaction Inspection (RAKSA Lens)

```
Input: Transaction hash or pending tx
    │
    ├──Fetch transaction (eth_getTransactionByHash)
    │  - Parse 0x53 structure
    │  - Extract payer from payload
    │  - Identify policy/sponsor
    │
    ├──Fetch receipt (eth_getTransactionReceipt)
    │  - Gas used, status
    │  - Logs (if PRIMARY, includes willPay logs)
    │
    ├──Reconstruct context
    │  - Fee obligation: gas_used * effective_gas_price
    │  - Payer attribution: from tx.payer field
    │  - Sender/target/data: from tx.calls or main tx fields
    │
    └──Output: Detailed transaction analysis
       - Payer identity
       - Policy applied
       - Fee charged
       - Status
```

---

## 7. Smart Contract Architecture (PRIMARY)

### 7.1 Contracts to Deploy

| Contract | Purpose | Owner | Upgradeable |
|----------|---------|-------|------------|
| RAKSAPolicyEngine | Implements willPay | App Developer | Yes (UUPS) |
| RAKSAQuotaStore (optional) | Tracks sender spending | App Developer | Yes |
| RAKSAVerificationLab (optional) | Challenge proof storage | App Developer | No |

### 7.2 Registry Interface Integration

Policy contracts must:
1. Implement `ISponsor` interface
2. Support ERC-165 interface detection
3. Pass 3-probe registry verification at registration time
4. Store payer_data authorization data for each transaction

### 7.3 Policy State Considerations

**Safety Rules for willPay:**

- ⚠️ **Shared mutable state:** Updates to sender spending quotas happen inside willPay authorization frame
- ✓ **Atomicity:** If body fails, quota updates stay (authorization is committed)
- ✓ **Rollback:** If willPay reverts, all state changes are rolled back
- ⚠️ **Reentrancy:** willPay cannot call untrusted contracts without risk

**Example: Spending limit enforcement**

```solidity
function willPay(PaymentContext calldata ctx) external returns (bool) {
    uint256 today = block.timestamp / 1 days;
    uint256 spendToday = senderSpendingByDay[ctx.sender][today];
    uint256 cost = ctx.gasLimit * ctx.maxFeePerGas;
    
    if (spendToday + cost > dailyLimit) {
        return false; // Reject
    }
    
    // Update quota (stays committed even if tx body reverts)
    senderSpendingByDay[ctx.sender][today] += cost;
    
    return true;
}
```

---

## 8. SDK Architecture

### 8.1 Core Modules

```
RAKSAClient (main entry point)
    │
    ├── TransactionBuilder
    │   ├── buildSponsoredTx(params)
    │   ├── signSenderTransaction(tx, senderPrivateKey)
    │   ├── signPayerTransaction(tx, payerPrivateKey)
    │   └── encodePaymentContext()
    │
    ├── PreflightValidator
    │   ├── validateSignatures(tx)
    │   ├── validateFieldConstraints(tx)
    │   ├── callWillPay(tx) // eth_call
    │   └── estimateGas(tx)
    │
    ├── TransactionSubmitter
    │   ├── submitTransaction(signedTx)
    │   ├── waitForReceipt(txHash, timeout)
    │   ├── waitForConfirmation(txHash, numBlocks)
    │   └── estimateGasCost(tx)
    │
    ├── LensClient
    │   ├── getTransaction(txHash)
    │   ├── getReceipt(txHash)
    │   ├── parsePayer(tx)
    │   ├── analyzePolicy(tx)
    │   └── getFeeObligation(receipt)
    │
    └── IntelligenceClient
        ├── getSponsorBalance(sponsorAddress)
        ├── getVaultState(payerAddress)
        ├── getPolicyMetadata(policyAddress)
        └── getRecentTransactions(filters)
```

### 8.2 Language Support

- **TypeScript/JavaScript** (primary, ethers.js v6)
- **Python** (via web3.py)
- **Go** (via go-ethereum)
- **Rust** (future)

---

## 9. Trust & Security Boundaries

### 9.1 On-Chain Trust Boundaries (PRIMARY)

```
┌─────────────────────────────────────────┐
│   RAKSA Policy Contract                 │
│   (Developer-deployed)                  │
│                                         │
│   ✓ Cannot be altered by RAKSA team    │
│   ✓ Cannot be altered by Pharos        │
│   ✓ Deterministic execution on-chain   │
│   ✓ Audit trail in event logs          │
│                                         │
│   willPay() receives PaymentContext     │
│   - Cannot trust caller (Pharos)       │
│   - CAN trust calldata (signed by node)│
│   - CAN trust block context            │
└─────────────────────────────────────────┘
```

### 9.2 Off-Chain Trust Boundaries (FALLBACK)

```
┌─────────────────────────────────────────┐
│   RAKSA Off-Chain Policy Engine         │
│   (RAKSA-operated service)              │
│                                         │
│   ✓ Signs approvals with private key   │
│   ✓ Approvals verified on-chain        │
│   ✗ Could be compromised (key leak)    │
│   ✗ Could go offline                   │
│   ✗ Centralized failure point          │
│                                         │
│   Mitigation:                           │
│   - Multi-signature approval            │
│   - Rate limiting                       │
│   - Audit logging                       │
└─────────────────────────────────────────┘
```

---

## 10. Deployment Topology

### 10.1 Network Setup

```
Developer's Environment
    ├── RAKSA SDK (npm package)
    └── RAKSA Guard (optional, CLI or service)

Pharos Atlantic Testnet
    ├── SponsorRegistry (native, pre-deployed)
    ├── RAKSAPolicyEngine (developer-deployed) [PRIMARY]
    │   └── Registered as ISponsor
    ├── RAKSAUberSponsor (RAKSA-deployed) [FALLBACK]
    │   └── Pre-registered, hardcoded
    └── Reference Application (developer contract)

RAKSA Infrastructure (Optional)
    ├── RAKSA Intelligence Service
    │   └── Block indexer, monitoring
    ├── RAKSA Off-Chain Engine [FALLBACK]
    │   └── Policy evaluation, signing
    └── RAKSA Dashboard
        └── Web UI for monitoring
```

### 10.2 Deployment Sequence: PRIMARY

1. **Phase 1 - Setup**
   - Developer deploys target application to Pharos
   - Developer creates RAKSAPolicyEngine contract

2. **Phase 2 - Policy Deployment**
   - Developer deploys RAKSAPolicyEngine to Pharos
   - Developer configures policies (allowlists, limits)
   - Developer registers with SponsorRegistry

3. **Phase 3 - Integration**
   - Application obtains sponsor pool funds
   - Developer integrates RAKSA SDK
   - Transactions begin flowing

4. **Phase 4 - Monitoring (Optional)**
   - Deploy RAKSA Intelligence service
   - Enable dashboard/alerts

### 10.3 Deployment Sequence: FALLBACK

1. **Phase 1 - Setup**
   - RAKSA team deploys RAKSAUberSponsor (one-time)
   - Developer defines policy (JSON)

2. **Phase 2 - Integration**
   - Developer integrates RAKSA SDK
   - SDK calls RAKSA off-chain engine for approval
   - Transactions include RAKSA signature in payer_data

3. **Phase 3 - Monitoring**
   - Use RAKSA Intelligence for visibility

---

## 11. Phased Implementation Roadmap

(See IMPLEMENTATION_PLAN.md for detailed phases)

---

## 12. Known Limitations & Assumptions

### 12.1 PRIMARY Architecture Assumptions

- ✓ Custom sponsors can be deployed to Pharos
- ✓ SponsorRegistry allows registration of new sponsors
- ✓ willPay function signature matches proposal spec
- ✓ 0x53 transactions are accepted by validators
- ⚠️ No MEV/transaction ordering guarantees

### 12.2 FALLBACK Architecture Limitations

- ✗ No custom policy contracts per-application
- ✗ All policies share one RAKSA-controlled sponsor
- ✗ RAKSA service becomes single point of failure
- ✗ Off-chain policies not verifiable on-chain

### 12.3 Both Architectures

- ⚠️ No privacy for transaction details (all on-chain)
- ⚠️ Payer is exposed in transaction body
- ⚠️ No DoS protection if network accepts invalid 0x53 transactions

---

## 13. Architecture Decision Matrix

**Choose PRIMARY if:**
- ✓ Custom sponsors can be deployed
- ✓ Application needs unique policies
- ✓ Full on-chain verifiability required
- ✓ Higher cost acceptable

**Choose FALLBACK if:**
- ✓ Custom sponsors restricted
- ✓ Standard policies sufficient
- ✓ Cost is priority
- ✓ Off-chain signing acceptable

**Can mix both:**
- Some transactions use PRIMARY (custom contract)
- Some transactions use FALLBACK (RAKSA uber-sponsor)
- SDK handles both transparently

---

## 14. Future Directions

**Version 2.0 (Post-MVP):**
- Multiple sponsor pools per application
- Automated sponsor selection
- Policy templates library
- Cross-chain sponsorship federation
- Advanced quota mechanics (time-based, tier-based)
- Sponsor reputation scoring

**Version 3.0 (Advanced):**
- Decentralized policy oracles
- Sponsor marketplace
- Policy-as-a-service templates
- Advanced verification lab proofs
- Hardware-enforced policy verification
