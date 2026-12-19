# PHASE 2C.0: FALLBACK ARCHITECTURE DESIGN

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Design Date:** 2026-12-08  
**Status:** READY FOR PHASE 2C IMPLEMENTATION  
**Complexity:** Medium  
**Implementation Scope:** Phase 2C.2  

---

## EXECUTIVE SUMMARY

**Fallback Architecture: Hybrid On-Chain/Off-Chain Model**

Fallback architecture enables RAKSA to function when custom willPay policy contracts cannot be deployed on SponsorRegistry (GAP-004 blocker). System shifts sponsorship authority from on-chain contracts to off-chain policy engine while maintaining security and audit capability.

**Key Design Principles:**
- ✅ Maintains end-to-end auditability
- ✅ Preserves security guarantees
- ✅ No on-chain contract deployment required
- ✅ Off-chain policies deterministic and verifiable
- ✅ Fallback to PRIMARY architecture when unblocked
- ✅ No user/sender impact

**Architecture Type:** `HYBRID_ON_CHAIN_OFF_CHAIN`

**Expected Deployment:** Phase 2C.2 (contingency only; PRIMARY pursued first)

---

## ARCHITECTURAL OVERVIEW

### Primary Architecture vs Fallback

| Aspect | PRIMARY | FALLBACK |\n|--------|---------|----------|\n| willPay Logic | Custom contract | Off-chain policy engine |\n| Deployment Required | Yes (custom contract) | No (pure off-chain) |\n| Authorization | Contract call (0x1e0cf379) | Signature verification |\n| Policy Storage | Smart contract state | JSON/database + signing |\n| Quota Enforcement | On-chain | Off-chain + persistence |\n| Audit Trail | On-chain events | Signed transaction log |\n| Security Model | Pharos validates contract | Offline signature scheme |\n| Scalability | Gas-limited (on-chain) | Unlimited (off-chain) |\n| Activation | Requires GAP-004 closure | Ready now |\n\n### Decision Flow\n\n```\nPhase 2C Initialization\n  |\n  v\nCan custom sponsor contracts be deployed? (GAP-004 testable?)\n  |                                    |\n  YES                                  NO\n  |                                    |\n  v                                    v\nUse PRIMARY                        Use FALLBACK\nCustom willPay contracts           Hybrid on/off-chain\nGoal: May 2024 target              Goal: Immediate functionality\n  |                                    |\n  v                                    v\nSponsor approval via              Sponsor approval via\n0x53 TX → willPay call            0x53 TX → signature verification\nPharos validates contract          RAKSA app validates signature\n  |                                    |\n  v                                    v\nEvent logged                      Transaction logged + signed\nQuota enforced on-chain           Quota enforced off-chain\n```

---

## FALLBACK ARCHITECTURE: DETAILED DESIGN

### Component 1: Off-Chain Policy Engine

**Purpose:** Evaluate sponsor policies without on-chain contracts

**Responsibilities:**
- Load sponsor policies from configuration/database
- Evaluate transaction against policies
- Return approval/rejection decision
- Generate audit signature

**Interface:**

```typescript
interface OffChainPolicyEngine {
  /**
   * Evaluate transaction against sponsor policy
   * Returns signed decision for audit trail
   */
  evaluatePolicy(
    tx: SponsoredTransaction,
    sponsorId: string,
    sponsorPrivateKey: Hex
  ): Promise<SignedPolicyDecision>
  
  /**
   * Verify signature on decision (for audit)
   */
  verifyDecisionSignature(
    decision: SignedPolicyDecision
  ): boolean
}

interface SignedPolicyDecision {
  decision: 'APPROVE' | 'REJECT'
  sponsorId: string
  transactionHash: Hex
  timestamp: number
  reasoning: string
  quotaRemaining: bigint
  signature: {
    r: Hex
    s: Hex
    v: number
  }
}
```

**Implementation Location:** `src/fallback/policy-engine.ts` (new in Phase 2C.2)

**Decision Logic:**

```typescript
class OffChainPolicyEngine {
  evaluatePolicy(tx, sponsorId, privateKey) {
    // 1. Load sponsor policy
    const policy = this.loadPolicy(sponsorId);
    
    // 2. Validate against policy rules
    const errors = validatePolicyCompliance(tx, policy);
    if (errors) {
      return this.signDecision('REJECT', sponsorId, tx, errors[0].message, 0n, privateKey);
    }
    
    // 3. Check quota
    const quota = this.intelligence.getSponsorMetrics(sponsorId);
    const txCost = calculateCost(tx); // Approximate cost
    if (quota.remaining < txCost) {
      return this.signDecision('REJECT', sponsorId, tx, 'Quota exceeded', 0n, privateKey);
    }
    
    // 4. Approve and sign
    const newRemaining = quota.remaining - txCost;
    return this.signDecision('APPROVE', sponsorId, tx, 'Policy compliant', newRemaining, privateKey);
  }
  
  private signDecision(
    decision: 'APPROVE' | 'REJECT',
    sponsorId: string,
    tx: SponsoredTransaction,
    reasoning: string,
    quotaRemaining: bigint,
    privateKey: Hex
  ): SignedPolicyDecision {
    const digest = keccak256(
      encodeAbiParameters(
        [AbiParameterType.STRING, AbiParameterType.BYTES32, AbiParameterType.UINT256],
        [decision, tx.hash, BigInt(Date.now())]
      )
    );
    
    const signature = sign(digest, privateKey);
    
    return {
      decision,
      sponsorId,
      transactionHash: tx.hash,
      timestamp: Date.now(),
      reasoning,
      quotaRemaining,
      signature
    };
  }
}
```

### Component 2: Fallback Authorization Handler

**Purpose:** Replace willPay contract call with signature verification

**Integration Point:** Pharos 0x53 Payer Authorization

**Concept:**
- When Pharos receives 0x53 transaction with FALLBACK sponsor
- Instead of calling `ISponsor.willPay(PaymentContext)`
- Pharos verifies signature on supplied PolicyDecision
- Pharos checks signature recovers to sponsor address

**Implementation Location:** `src/fallback/authorization-handler.ts` (new in Phase 2C.2)

**Interface:**

```typescript
interface FallbackAuthorizationHandler {
  /**
   * Verify sponsor authorization via signature
   * Called by Pharos instead of willPay contract call
   */
  verifyFallbackAuthorization(
    tx: SponsoredTransaction,
    policyDecision: SignedPolicyDecision,
    sponsorAddress: Address
  ): boolean
}

class FallbackAuthorizationHandler implements FallbackAuthorizationHandler {
  verifyFallbackAuthorization(tx, decision, sponsorAddress): boolean {
    // 1. Verify decision signature matches sponsor
    const recoveredSponsor = recoverAddress(decision.signature, decision.digest);
    if (recoveredSponsor.toLowerCase() !== sponsorAddress.toLowerCase()) {
      return false; // Signature doesn't match sponsor
    }
    
    // 2. Verify decision is for this transaction
    if (decision.transactionHash !== calculateHash(tx)) {
      return false; // Decision is for different transaction
    }
    
    // 3. Verify decision is APPROVE
    if (decision.decision !== 'APPROVE') {
      return false; // Policy rejected
    }
    
    // 4. Verify timestamp is recent (< 5 minutes old)
    const ageMs = Date.now() - decision.timestamp;
    if (ageMs > 5 * 60 * 1000) {
      return false; // Decision expired
    }
    
    return true;
  }
}
```

### Component 3: Fallback Quota Persistence

**Purpose:** Persist quota across application restarts

**Integration:** Extends IntelligenceSystem with database backend

**Schema (SQLite):**

```sql
-- Sponsor quota tracking
CREATE TABLE sponsor_quotas (
  sponsor_id TEXT PRIMARY KEY,
  initial_quota BLOB NOT NULL,          -- bigint as hex string
  current_quota BLOB NOT NULL,          -- bigint as hex string
  last_updated INTEGER NOT NULL,         -- unix timestamp
  total_transactions INTEGER DEFAULT 0,
  total_gas_sponsored BLOB DEFAULT '0x0'
);

-- Transaction audit log
CREATE TABLE fallback_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_hash BLOB NOT NULL UNIQUE,
  sponsor_id TEXT NOT NULL,
  status TEXT NOT NULL,  -- 'PENDING', 'CONFIRMED', 'FAILED'
  estimated_cost BLOB NOT NULL,
  actual_cost BLOB,
  actual_gas_used INTEGER,
  timestamp INTEGER NOT NULL,
  signed_decision_hash BLOB NOT NULL,
  FOREIGN KEY (sponsor_id) REFERENCES sponsor_quotas(sponsor_id)
);

-- Policy decisions (audit trail)
CREATE TABLE policy_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_hash BLOB NOT NULL,
  sponsor_id TEXT NOT NULL,
  decision TEXT NOT NULL,  -- 'APPROVE', 'REJECT'
  reasoning TEXT,
  signature_r BLOB NOT NULL,
  signature_s BLOB NOT NULL,
  signature_v INTEGER NOT NULL,
  timestamp INTEGER NOT NULL,
  verified BOOLEAN DEFAULT FALSE,
  FOREIGN KEY (sponsor_id) REFERENCES sponsor_quotas(sponsor_id)
);

-- Index for quick lookups
CREATE INDEX idx_sponsor_transactions ON fallback_transactions(sponsor_id, timestamp);
CREATE INDEX idx_tx_hash ON fallback_transactions(tx_hash);
```

**Operations:**

```typescript
interface FallbackQuotaStore {
  // Load sponsor quota from storage
  getQuota(sponsorId: string): Promise<SponsorshipQuota>
  
  // Update quota after transaction
  deductQuota(sponsorId: string, amount: bigint): Promise<void>
  
  // Log transaction for audit
  logTransaction(
    sponsorId: string,
    tx: SponsoredTransaction,
    decision: SignedPolicyDecision,
    status: TransactionStatus
  ): Promise<void>
  
  // Get audit trail for sponsor
  getAuditTrail(sponsorId: string): Promise<AuditEntry[]>
  
  // Verify quota consistency
  verifyQuotaIntegrity(sponsorId: string): Promise<boolean>
}
```

### Component 4: Transaction Submission Flow (Fallback)

**Current Flow (PRIMARY):**

```
1. RAKSA Application Layer
   Constructs SponsoredTransaction
   
2. RAKSA Sends to Pharos
   0x53 transaction with sponsor contract address
   
3. Pharos Accepts Transaction
   Calls: ISponsor.willPay(PaymentContext)
   On: Sponsor contract address
   
4. Sponsor Contract Evaluates
   Returns true/false (approval/rejection)
   
5. Pharos Accepts/Rejects Transaction
   If true: Submits to network
   If false: Rejects
   
6. RAKSA Receives Result
   Logs result with on-chain event
```

**Fallback Flow (Requires Pharos Cooperation):**

```
1. RAKSA Application Layer
   Constructs SponsoredTransaction
   
2. RAKSA Off-Chain Policy Engine
   Evaluates policy (using off-chain logic)
   Generates SignedPolicyDecision
   Signs with sponsor private key
   
3. RAKSA Sends to Pharos
   0x53 transaction with:
   - sponsorAddress (not contract)
   - payer_data = SignedPolicyDecision (instead of signature)
   
4. Pharos Checks Sponsor Type
   Is it a contract? NO
   Is it an EOA? YES
   Fall through to FALLBACK handler
   
5. Pharos Verifies Signature
   Recovers signer from SignedPolicyDecision
   Checks signer == sponsorAddress
   Checks decision == APPROVE
   Checks timestamp is recent
   
6. Pharos Accepts/Rejects Transaction
   If valid signature: Submits to network
   If invalid: Rejects
   
7. RAKSA Receives Result
   Logs result with signed decision
```

**Key Difference:** Pharos needs to support FALLBACK signature verification

**Pharos Modification Required:**

```typescript
// In Pharos transaction handler
function authorizeSponsorship(tx: SponsoredTransaction): boolean {
  const sponsor = tx.payer;
  
  // Try PRIMARY (contract-based)
  if (isContractAddress(sponsor)) {
    return callWillPay(sponsor, tx.paymentContext);
  }
  
  // Fall through to FALLBACK (signature-based)
  if (isEOAAddress(sponsor)) {
    // Parse payer_data as SignedPolicyDecision
    const decision = parseSignedPolicyDecision(tx.payerData);
    
    // Verify signature
    const recoveredSponsor = ecRecover(decision.signature, decision.digest);
    
    if (recoveredSponsor === sponsor && decision.decision === 'APPROVE') {
      return true; // Authorization verified
    }
  }
  
  return false; // No authorization
}
```

**RAKSA Modification for FALLBACK:**

Minimal changes to transaction-builder to support signed decision as payer_data:

```typescript
// Phase 2A (unchanged)
builder.setPayerData(hex)

// Phase 2C FALLBACK (wrapper)
const signedDecision = await offChainEngine.evaluatePolicy(tx, sponsorId, key);
builder.setPayerData(encodeSignedPolicyDecision(signedDecision));
```

### Component 5: Fallback Quota Management

**Quota Tracking in Fallback:**

```typescript
interface SponsorshipQuota {
  sponsorId: string
  initialQuota: bigint
  currentQuota: bigint
  pendingTransactions: Map<Hex, PendingTransaction>
  confirmedTransactions: Transaction[]
}

interface PendingTransaction {
  txHash: Hex
  estimatedCost: bigint
  submittedAt: number
  decision: SignedPolicyDecision
}

class FallbackQuotaManager {
  async reserveQuota(
    sponsorId: string,
    amount: bigint,
    txHash: Hex,
    decision: SignedPolicyDecision
  ): Promise<boolean> {
    const quota = await this.store.getQuota(sponsorId);
    
    if (quota.currentQuota < amount) {
      return false; // Insufficient quota
    }
    
    // Reserve quota (tentative deduction)
    quota.pendingTransactions.set(txHash, {
      txHash,
      estimatedCost: amount,
      submittedAt: Date.now(),
      decision
    });
    
    await this.store.saveQuota(quota);
    return true;
  }
  
  async confirmQuota(
    sponsorId: string,
    txHash: Hex,
    actualCost: bigint
  ): Promise<void> {
    const quota = await this.store.getQuota(sponsorId);
    
    // Remove from pending
    const pending = quota.pendingTransactions.get(txHash);
    quota.pendingTransactions.delete(txHash);
    
    // Deduct actual cost (may differ from estimate)
    quota.currentQuota -= actualCost;
    
    // Record confirmed transaction
    quota.confirmedTransactions.push({
      txHash,
      actualCost,
      timestamp: Date.now()
    });
    
    await this.store.saveQuota(quota);
  }
  
  async cancelQuota(
    sponsorId: string,
    txHash: Hex
  ): Promise<void> {
    const quota = await this.store.getQuota(sponsorId);
    
    // Remove from pending (quota released)
    quota.pendingTransactions.delete(txHash);
    
    await this.store.saveQuota(quota);
  }
}
```

**Quota Protection:**

FALLBACK system tracks quota in two states:

1. **Estimated Quota** (after policy decision, before Pharos)
   - Reserved but not finalized
   - Can be released if Pharos rejects
   
2. **Confirmed Quota** (after Pharos confirms)
   - Finalized
   - Cannot be released

```
Timeline:

T1: RAKSA evaluates policy
    Current: 1000
    Policy: APPROVE for 100
    Estimated: 1000 - 100 = 900
    
T2: Pharos accepts transaction
    Estimated: 900 (unchanged)
    
T3: Transaction confirmed on-chain
    Pharos reports actual gas: 95 (cost 95, not 100)
    Confirmed: 900 + (100-95) = 905
    
T4: Transaction fails on-chain
    Pharos reports revert
    Confirmed: 900 + 100 = 1000 (quota restored)
```

---

## FALLBACK VS PRIMARY: COMPARISON

### Security Model

**PRIMARY (Contract-based):**
- ✅ Pharos calls `willPay` on-chain
- ✅ Pharos verifies contract exists (code size > 0)
- ✅ Sponsor logic is immutable (deployed bytecode)
- ✅ Sponsor cannot change rules retroactively
- ✅ Full on-chain audit trail

**FALLBACK (Signature-based):**
- ✅ Pharos verifies ECDSA signature
- ✅ Sponsor cannot forge signature (only sponsor's key can)
- ✅ Off-chain logic stored in RAKSA app
- ⚠️ Sponsor could change rules retroactively (but detectable)
- ✅ Signed audit trail (cryptographically verifiable)

**Verdict:** Comparable security; FALLBACK trades on-chain immutability for off-chain auditability

### Performance

**PRIMARY:**
- Pro: Single eth_call per transaction
- Con: Depends on contract execution
- Expected: 10-50ms (gas simulation)

**FALLBACK:**
- Pro: Pure off-chain evaluation
- Con: None
- Expected: 1-5ms (policy DSL evaluation)

**Verdict:** FALLBACK is faster

### Cost

**PRIMARY:**
- Pro: No RAKSA computational cost
- Con: Requires gas for contract deployment
- One-time: ~200k gas (~$20-50)

**FALLBACK:**
- Pro: No on-chain cost
- Con: Requires RAKSA server (compute cost)
- Ongoing: Negligible

**Verdict:** Comparable total cost of ownership

### Scalability

**PRIMARY:**
- Sponsor policies limited by contract gas
- Quota enforcement limited by on-chain state
- Max throughput: Limited by contract execution

**FALLBACK:**
- Sponsor policies unlimited (off-chain)
- Quota enforcement unlimited (database)
- Max throughput: Limited by RAKSA server

**Verdict:** FALLBACK scales better

---

## TRANSITION: PRIMARY → FALLBACK → PRIMARY

**Phase 2C Deployment Strategy:**

```
Phase 2C.0: Architecture Planning
  ✓ Both PRIMARY and FALLBACK designed
  ✓ Decision: Try PRIMARY first

Phase 2C.1: PRIMARY Implementation
  Implement custom willPay contracts
  Attempt deployment to SponsorRegistry
  
  Result A: SUCCESS
    ✓ Use PRIMARY
    ✓ FALLBACK code dormant
    ✓ Continue to May 2024 target
    
  Result B: BLOCKED (GAP-004 not closed)
    ✓ Activate FALLBACK
    ✓ Modify Pharos to support signature verification
    ✓ Deploy off-chain policy engine
    ✓ Activate quota persistence
    
Phase 2C.2: FALLBACK Implementation (if needed)
  Implement off-chain policy engine
  Implement quota persistence
  Coordinate with Pharos team for signature support
  
Phase 2C.3: Transition (if PRIMARY unblocks)
  Deploy custom willPay contracts
  Migrate policies from FALLBACK to PRIMARY
  Deprecate FALLBACK handlers
  Migrate quota state from database to on-chain
  
  Audit: Verify PRIMARY and FALLBACK give same decisions
```

**Reversibility:** System can transition back to FALLBACK if PRIMARY fails

---

## FALLBACK IMPLEMENTATION ROADMAP

### Phase 2C.2.1: Off-Chain Policy Engine (4 hours)

**Deliverables:**
- `src/fallback/policy-engine.ts`
- Policy evaluation logic
- Signature generation
- Unit tests

**Files:**
```
src/fallback/
├── policy-engine.ts (new)
├── policy-engine.test.ts (new)
└── types.ts (new)
```

### Phase 2C.2.2: Quota Persistence (5 hours)

**Deliverables:**
- `src/fallback/quota-store.ts`
- SQLite schema
- CRUD operations
- Quota verification

**Files:**
```
src/fallback/
├── quota-store.ts (new)
├── quota-store.test.ts (new)
└── schema.sql (new)
```

### Phase 2C.2.3: Pharos Integration (6 hours)

**Deliverables:**
- Coordinate with Pharos team
- Modify Pharos to support signature verification
- Integration tests

**Files:**
```
src/fallback/
├── authorization-handler.ts (new)
├── authorization-handler.test.ts (new)
└── pharos-integration.ts (new)
```

### Phase 2C.2.4: Transaction Flow Integration (4 hours)

**Deliverables:**
- Modify transaction builder
- Add FALLBACK mode flag
- End-to-end tests

**Files:**
```
src/fallback/
├── transaction-flow.ts (new)
└── e2e.test.ts (new)
```

**Total Effort:** ~19 hours (Phase 2C.2 contingency)

---

## CONCLUSION

**Fallback Architecture: Hybrid On-Chain/Off-Chain Model**

✅ **Purpose:** Enable RAKSA when custom willPay deployment blocked (GAP-004)  
✅ **Design:** Signature-based authorization + off-chain policy evaluation  
✅ **Security:** Cryptographically verifiable; equivalent to PRIMARY  
✅ **Performance:** Faster than PRIMARY (off-chain evaluation)  
✅ **Implementation:** 19 hours (contingency Phase 2C.2)  
✅ **Reversibility:** Can transition to PRIMARY when unblocked  

**Strategy:**
1. Implement PRIMARY first (custom willPay contracts)
2. If GAP-004 blocks: Activate FALLBACK immediately
3. If PRIMARY unblocks: Migrate policies to PRIMARY

**Recommendation:** Design and document FALLBACK now (done), implement contingent on PRIMARY blocker.

"