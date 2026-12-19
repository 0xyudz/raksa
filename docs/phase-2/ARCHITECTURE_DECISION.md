# PHASE 2B WS-D: ARCHITECTURE DECISION FRAMEWORK

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Decision Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Status:** DECISION FRAMEWORK PREPARED (Pending clarification responses)

---

## EXECUTIVE SUMMARY

Two architectures are viable:

**PRIMARY ARCHITECTURE** (Recommended if registry unlocks)
- Custom RAKSA sponsor contracts deployed on-chain
- On-chain policy enforcement via sponsor.willPay()
- On-chain collateral management via registry
- Full feature set with strong security guarantees

**FALLBACK ARCHITECTURE** (Recommended if registry stays locked)
- Reference implementation using existing TargetedSponsor
- Off-chain policy validation via RAKSA Guard
- Off-chain quota tracking via RAKSA Intelligence
- Full user-facing feature set, different internal mechanics

**Both deliver RAKSA value. Architecture choice depends on registry access.**

---

## ARCHITECTURE COMPARISON

### PRIMARY ARCHITECTURE: Custom On-Chain Sponsors

#### Design

```
User Transaction (0x53)
    ↓
RAKSA Guard (Preflight)  [Off-chain validation]
    ↓
Pharos Network
    ↓
Custom RAKSA Sponsor (On-chain)  [willPay enforces policy]
    ↓
SponsorRegistry (On-chain)  [Tracks collateral/quota]
    ↓
Application Call
    ↓
RAKSA Lens (Analysis)  [Post-flight inspection]
```

#### Implementation Steps

1. **Deploy custom RAKSA sponsor contract**
   - Implements ISponsor interface
   - Stores policy rules in contract state
   - willPay() enforces policies on-chain

2. **Register with SponsorRegistry**
   - Call registry.registerSponsor()
   - Lock initial collateral
   - Sponsor becomes active

3. **Publish policies on-chain**
   - Policy rules stored in sponsor contract
   - Immutable once deployed
   - Updates require new deployment

4. **Execute sponsored transactions**
   - User submits 0x53 tx with RAKSA sponsor as payer
   - Pharos calls sponsor.willPay() to authorize
   - On-chain policy enforcement
   - Registry deducts fees from sponsor collateral

#### Supported Capabilities

| Capability | Supported | Notes |
|---|---|---|
| Sender allowlist | ✅ YES | On-chain check in willPay |
| Target allowlist | ⚠️ PARTIAL | Requires parsing callData in willPay (gas cost) |
| Function selector filtering | ⚠️ PARTIAL | Requires parsing callData in willPay (gas cost) |
| Gas limit enforcement | ✅ YES | Direct check on gasLimit from PaymentContext |
| Value limits | ✅ YES | Direct check on callValue from PaymentContext |
| Per-wallet quota | ✅ YES | Sponsor contract maintains quota state |
| Rate limiting | ✅ YES | Sponsor uses block.timestamp for time-based limits |
| Authorization/signatures | ✅ YES | ECDSA recovery in sponsor contract |
| Preflight validation | ✅ YES | Off-chain via RAKSA Guard |
| Receipt analysis | ✅ YES | Off-chain via RAKSA Lens |
| Quota monitoring | ✅ YES | On-chain via registry.getVault() |
| Budget tracking | ✅ YES | Real-time, on-chain authoritative |

#### Advantages

✅ **Strong Security**
- Policies enforced on-chain by Pharos network
- Cannot be bypassed by off-chain systems
- Collateral enforced at protocol level

✅ **Deterministic Behavior**
- Policies are immutable once deployed
- Outcomes cannot be gamed
- Full audit trail on-chain

✅ **Scalable**
- Supports unlimited sponsors
- Registry coordinates all collateral
- Per-sponsor state fully managed

✅ **Full Feature Set**
- All policy types supported
- Quota management precise
- Quota refunds handled on-chain

✅ **Compliance & Auditability**
- All decisions recorded on-chain
- Full transparency
- Regulatory alignment possible

#### Disadvantages

❌ **Requires Registry Access**
- Cannot proceed if registry locked
- Access control unknown
- May require Pharos team approval

❌ **Higher Gas Costs**
- Policy enforcement consumes gas
- Calldata parsing adds overhead
- Sponsor pays for execution

❌ **Deployment Complexity**
- Must deploy custom contracts
- Must handle upgrades/changes
- More moving parts

❌ **Registry Integration Required**
- Depends on registry being unlocked
- Collateral management critical
- If registry down, quota system fails

#### Prerequisites for Viability

1. **Registry Access Control Clarified**
   - Third-party apps can register sponsors
   - Registry accessible (not locked)

2. **Custom Sponsor Registration Supported**
   - registerSponsor() function exists
   - Third-party deployment allowed
   - Clear registration process

3. **Willpay Callable in Transaction Flow**
   - Pharos calls sponsor.willPay() during tx execution
   - PaymentContext passed correctly
   - Revert properly handled

#### Current Readiness

| Component | Status | Notes |
|---|---|---|
| Custom sponsor code | ✅ READY | RAKSA SDK supports ISponsor interface |
| Sponsor deployment | ✅ READY | Contract ready to deploy |
| Policy definition | ✅ READY | RAKSA PolicyBuilder ready |
| Registry integration | ❌ BLOCKED | Registry access unknown |
| Testing infrastructure | ✅ READY | Test framework prepared |

---

### FALLBACK ARCHITECTURE: Reference Implementation

#### Design

```
User Transaction (0x53)
    ↓
RAKSA Guard (Preflight)  [Off-chain policy validation]
    ↓
Pharos Network
    ↓
Existing TargetedSponsor (On-chain)  [Generic willPay]
    ↓
Application Call
    ↓
RAKSA Lens (Analysis)  [Off-chain policy verification]
    ↓
RAKSA Intelligence (Quota Tracking)  [Off-chain quota management]
```

#### Implementation Steps

1. **Use TargetedSponsor as reference implementation**
   - No custom sponsor deployment
   - Use existing on-chain sponsor
   - TargetedSponsor as "default" policy engine

2. **Define policies in RAKSA off-chain**
   - Policies stored in RAKSA database/config
   - Not on-chain
   - User-editable

3. **Validate policies via RAKSA Guard (preflight)**
   - Off-chain validation before submission
   - Check transaction against policies
   - Block violations before sending

4. **Track quota off-chain via RAKSA Intelligence**
   - Aggregate transaction history
   - Track fees from receipts
   - Maintain budget estimates

5. **Verify policies post-flight via RAKSA Lens**
   - After transaction, verify outcome
   - Check if policy was respected
   - Update quota tracking

#### Supported Capabilities

| Capability | Supported | Enforcement Layer |
|---|---|---|
| Sender allowlist | ✅ YES | Off-chain (RAKSA Guard) |
| Target allowlist | ✅ YES | Off-chain (RAKSA Guard) |
| Function selector filtering | ✅ YES | Off-chain (RAKSA Guard) |
| Gas limit enforcement | ⚠️ ADVISORY | Off-chain (TargetedSponsor has hardcoded limit) |
| Value limits | ⚠️ ADVISORY | Off-chain (TargetedSponsor generic) |
| Per-wallet quota | ✅ YES | Off-chain (RAKSA tracking) |
| Rate limiting | ✅ YES | Off-chain (RAKSA tracking) |
| Authorization/signatures | ⚠️ LIMITED | Off-chain (RAKSA verification) |
| Preflight validation | ✅ YES | Off-chain (RAKSA Guard) |
| Receipt analysis | ✅ YES | Off-chain (RAKSA Lens) |
| Quota monitoring | ✅ YES | Off-chain (RAKSA Intelligence) |
| Budget tracking | ✅ YES | Off-chain (estimated from history) |

#### Advantages

✅ **No Registry Dependency**
- Works if registry stays locked
- No approval required from Pharos
- Immediate implementation possible

✅ **Lower Complexity**
- Uses existing sponsor contracts
- No custom deployment needed
- Faster time to market

✅ **Lower Gas Costs**
- Generic sponsor, minimal overhead
- No complex policy checking
- Cheaper transactions

✅ **Flexible Policy Updates**
- Policies configurable off-chain
- Changes without redeployment
- Quick iteration

✅ **User Experience Same**
- Users see same RAKSA interface
- Same preflight validation
- Same monitoring

#### Disadvantages

❌ **Off-Chain Policy Enforcement**
- RAKSA Guard can warn, cannot enforce
- Policies are advisory only
- Nothing stops policy violation

❌ **Non-Deterministic Quota**
- Quota tracked off-chain
- Requires external state management
- If RAKSA offline, tracking fails
- Potential for double-spending

❌ **Limited Customization**
- Sponsor policies are fixed (TargetedSponsor hardcoded)
- Cannot implement per-user policies
- Generic sponsorship only

❌ **Weaker Security**
- Collateral not enforced on-chain
- Quota violations not prevented
- Sponsor can overspend if not monitored

❌ **Post-Hoc Verification**
- Cannot guarantee policy was checked before execution
- Violations discovered after transaction
- Reactive rather than proactive

❌ **Audit Trail Complexity**
- Policies stored off-chain
- Difficult to prove what policy applied
- Potential disputes

#### Prerequisites for Viability

1. **TargetedSponsor Must Accept Transactions**
   - Must be accessible as payer
   - Must process user transactions
   - Must work with RAKSA user base

2. **Receipt Analysis Must Work**
   - Standard receipt fields available
   - Event logs accessible
   - Payer attribution reliable

3. **Off-Chain Storage Solution**
   - RAKSA must maintain policy/quota state
   - Persistence layer required
   - Database or persistent storage

#### Current Readiness

| Component | Status | Notes |
|---|---|---|
| Preflight validation | ✅ READY | RAKSA Guard complete |
| Receipt analysis | ✅ READY | RAKSA Lens complete |
| Quota tracking | ✅ READY | RAKSA Intelligence complete |
| TargetedSponsor usage | ✅ READY | Sponsor operational |
| Policy storage | ⚠️ PARTIAL | Need persistent storage |
| Monitoring | ✅ READY | RAKSA Intelligence ready |

---

## DECISION MATRIX

### If Registry Unlocks (Pharos Clarification Positive)

**Recommendation:** PRIMARY ARCHITECTURE

**Rationale:**
- Registry access confirms third-party sponsorship supported
- Custom sponsor deployment unblocked
- On-chain collateral/quota provides stronger guarantees
- Aligns with challenge requirements

**Timeline:** 2-3 weeks (Phase 2C)

**Deliverables:**
- Custom RAKSA sponsor contract
- Registry integration
- On-chain quota management
- Full feature set

### If Registry Stays Locked (Pharos Clarification: "Not supported for third-party")

**Recommendation:** FALLBACK ARCHITECTURE

**Rationale:**
- Cannot deploy custom sponsors
- Use existing TargetedSponsor as reference
- Off-chain policy validation sufficient for MVP
- Faster deployment, same user experience

**Timeline:** 1-2 weeks (Phase 2C)

**Deliverables:**
- Off-chain policy enforcement
- Quota tracking system
- Reference implementation documentation
- Full feature set via different mechanism

### If Unclear / No Response

**Recommendation:** DUAL-PATH

**Rationale:**
- Implement both architectures in parallel
- Prepare PRIMARY for future unlock
- Deploy FALLBACK immediately
- Maximum flexibility

**Timeline:** 3-4 weeks

**Result:** FALLBACK deploys on schedule, PRIMARY ready if registry opens

---

## COMPARATIVE ANALYSIS

### Security Comparison

| Aspect | PRIMARY (On-chain) | FALLBACK (Off-chain) |
|---|---|---|
| Policy enforcement | ✅ Guaranteed | ⚠️ Advisory |
| Collateral guarantee | ✅ On-chain | ❌ Off-chain tracking |
| Quota enforcement | ✅ Prevents overspend | ⚠️ Detects post-hoc |
| Sponsor reliability | ✅ Protocol-level | ⚠️ Depends on RAKSA |
| Auditability | ✅ Full on-chain | ⚠️ Logs may diverge |

### User Experience Comparison

| Aspect | PRIMARY | FALLBACK |
|---|---|---|
| Policy customization | ✅ Full | ⚠️ Limited |
| Policy updates | ⚠️ Redeploy | ✅ Immediate |
| Quota visibility | ✅ Real-time on-chain | ⚠️ Eventual consistency |
| Cost predictability | ✅ Deterministic | ⚠️ Estimated |
| Integration complexity | ⚠️ Medium | ✅ Low |

### Operational Comparison

| Aspect | PRIMARY | FALLBACK |
|---|---|---|
| Deployment complexity | ⚠️ High | ✅ Low |
| Operational overhead | ✅ Low (protocol) | ⚠️ Medium (RAKSA) |
| Failure modes | ✅ Limited | ⚠️ Off-chain failures |
| Scaling | ✅ Linear | ⚠️ Limited by RAKSA |
| Cost (gas) | ⚠️ Higher | ✅ Lower |

---

## RECOMMENDATION LOGIC

### Primary Architecture (PRIMARY) is Recommended If:

1. ✅ Pharos confirms registry is accessible to third-party apps
2. ✅ Pharos confirms custom sponsor registration supported
3. ✅ Pharos confirms willPay callable in transaction flow
4. ✅ Challenge requires on-chain policy enforcement
5. ✅ Security > cost optimization

**Prerequisite:** Pharos clarification positive on Question 1 & 2

### Fallback Architecture (FALLBACK) is Recommended If:

1. ✅ Registry stays locked/no access available
2. ✅ Custom sponsor deployment not supported
3. ✅ Time-to-market critical
4. ✅ Off-chain tracking acceptable
5. ✅ TargetedSponsor sufficient as reference

**Prerequisite:** No registry access or Pharos approves reference implementation approach

### Dual-Path is Recommended If:

1. ✅ Pharos response timeline uncertain
2. ✅ Timeline pressure exists
3. ✅ Resources available for parallel work
4. ✅ Future flexibility valuable

**Strategy:** Deploy FALLBACK immediately, prepare PRIMARY for future

---

## CURRENT RECOMMENDATION

**Based on Phase 2B findings:**

### Recommended Strategy: FALLBACK → PRIMARY Pipeline

**Phase 2C Approach:**
1. Deploy FALLBACK immediately (1-2 weeks)
   - Uses existing TargetedSponsor
   - Off-chain policy/quota
   - Full user feature set
   - No approval needed

2. Prepare PRIMARY for conditional deployment
   - Custom sponsor code ready
   - Registry integration prepared
   - Waiting on clarification

3. If registry unlocks (Phase 2D or later)
   - Migrate to PRIMARY
   - Activate on-chain policies
   - Existing users unaffected (same interface)

**Advantages:**
- ✅ Delivers working RAKSA quickly
- ✅ Establishes user base early
- ✅ Maintains optionality for PRIMARY
- ✅ Reduces risk if registry stays locked
- ✅ Proves concept with existing infrastructure

**Timeline:**
- Week 1 (Phase 2C): FALLBACK deployment
- Week 2 (Phase 2C): Testing & launch
- TBD (Phase 2D): PRIMARY upgrade if registry available

---

## NEXT STEPS

### Immediate (Phase 2B Completion)

1. ✅ Submit Pharos clarification request (WS-C)
2. ✅ Document both architectures (WS-D - THIS DOCUMENT)
3. ⏳ Await Pharos response (1-7 days expected)

### Based on Pharos Response (Phase 2C)

**If Registry Unlocked:**
- Proceed with PRIMARY architecture
- Deploy custom sponsor
- Implement on-chain policies

**If Registry Locked:**
- Proceed with FALLBACK architecture
- Use TargetedSponsor as reference
- Deploy off-chain system

**If Unclear:**
- Begin FALLBACK deployment immediately
- Prepare PRIMARY in parallel
- Decide architecture after response

### Fallback Implementation (Ready to Start)

Already prepared and can begin immediately:
- Off-chain policy validation (RAKSA Guard - complete)
- Receipt analysis (RAKSA Lens - complete)
- Quota tracking (RAKSA Intelligence - complete)
- Persistent storage (need to add)
- Database integration (need to add)

---

## CONCLUSION

Both PRIMARY and FALLBACK architectures deliver RAKSA value. Architecture selection depends on registry access, which is currently unknown.

**Recommendation:** Prepare FALLBACK for immediate deployment while awaiting clarification on PRIMARY path. This maximizes delivery timeline while maintaining future optionality.

**Decision Point:** After Pharos team responds to WS-C clarification request (expected within 1 week).

