# PHASE 2B WS-C: PHAROS TEAM TECHNICAL CLARIFICATION REQUEST

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Prepared Date:** 2026-12-08  
**Network:** Pharos Atlantic Testnet v18.0  
**Purpose:** Clarify critical protocol and infrastructure questions blocking RAKSA Phase 2C

---

## BACKGROUND

RAKSA is proceeding with Phase 2 implementation on Pharos Atlantic Testnet. Phase 1 technical discovery identified the native sponsorship infrastructure (0x53 transactions, sponsor contracts, registry) but encountered three critical unknowns that block implementation decisions.

This document requests official clarification on those unknowns.

---

## QUESTION 1: SPONSOR REGISTRY ACCESS CONTROL

**Status:** CRITICAL BLOCKER

### Current Findings

- SponsorRegistry (0x6971...) deployed at proxy + implementation
- All external function calls revert with error code 3, empty error data
- Pattern is consistent across all attempted function selectors (supportsInterface, owner, etc.)
- Nonce is 1 (registry has executed transactions)
- Both FaucetSponsor and TargetedSponsor store registry address in state

### Request

**Question 1a:** What is the access control model for SponsorRegistry?

Specifically:
- Who is the owner/admin of the registry?
- What is the owner address?
- Who is authorized to call lock(), withdraw(), registerSponsor(), and other state-changing functions?
- Is registry restricted to specific caller (e.g., proxy only, factory only)?

**Question 1b:** Is SponsorRegistry intentionally locked for the challenge?

- Should third-party applications (like RAKSA) be able to interact with registry?
- Or is registry reserved for Pharos internal use only during this testnet phase?

**Question 1c:** What is the initialization status of SponsorRegistry?

- Is registry fully initialized?
- Are there initialization parameters we should know about?
- If uninitialized, what initialization is needed to unlock it?

**Question 1d:** Under what circumstances can registry access be granted for testing?

- Can Pharos team unlock registry for RAKSA integration testing?
- Or should RAKSA design around the locked registry?
- What authorization process is required?

### Why This Matters

**Blocks:**
- Custom RAKSA sponsor contract deployment
- On-chain collateral/quota management
- Full integration with challenge infrastructure

**Decision:** Affects whether RAKSA uses PRIMARY (on-chain) or FALLBACK (off-chain) architecture

---

## QUESTION 2: CUSTOM SPONSOR DEPLOYMENT AND REGISTRATION

**Status:** CRITICAL BLOCKER

### Current Findings

- FaucetSponsor and TargetedSponsor are deployed as separate instances
- Both use EIP-1967 UUPS proxy pattern (upgradeable)
- Both reference SponsorRegistry in storage
- Suggests factory or deployment pattern exists
- No documentation found on how to register new sponsors

### Request

**Question 2a:** How should third-party applications deploy custom ISponsor contracts?

- Is there a factory contract for sponsor deployment?
- Should we deploy proxies ourselves or use a factory?
- What are the requirements for a valid ISponsor implementation?

**Question 2b:** What is the sponsor registration process?

- How do new sponsors register with SponsorRegistry?
- Is there a registerSponsor() function and who can call it?
- Are there registration requirements (audit, deposit, permissions)?
- What parameters are required for registration?

**Question 2c:** Can RAKSA deploy and register a custom sponsor contract?

- Is custom sponsor deployment supported for third-party applications?
- Or are only Pharos-deployed sponsors usable?
- If supported, what is the exact process?

**Question 2d:** Are there restrictions on custom sponsor functionality?

- Can custom sponsors implement any ISponsor policy logic?
- Are there constraints on what willPay() can check?
- Must sponsors conform to specific patterns?

### Why This Matters

**Blocks:**
- RAKSA Policy Engine implementation
- Custom policy deployment
- Challenge task completion if custom sponsors required

**Decision:** Determines if RAKSA can offer full customization or must use reference implementations

---

## QUESTION 3: FEE BEHAVIOR ON REVERTED APPLICATION CALL

**Status:** HIGH - BLOCKS ACCURATE QUOTA ACCOUNTING

### Current Findings

- Pharos proposal mentions fee refunds on reverted application calls
- Proposal: "Sponsor receives partial refund if app call reverts, paying only base overhead"
- No test transactions found with reverted app calls to verify actual behavior
- Cannot test without submitting real transactions (outside read-only scope)

### Request

**Question 3a:** What is the actual fee behavior when an application call reverts?

- If sender submits transaction, proxy approves, but app.call() reverts (e.g., revert("insufficient balance")):
  - Is the full gas fee charged to sponsor?
  - Or is fee reduced to base overhead cost?
  - What is considered "base overhead"?

**Question 3b:** How is the refund calculated and applied?

- Is refund immediate or requires separate claim?
- How is refund amount determined?
- Is there a formula or per-sponsor configuration?

**Question 3c:** Is refund behavior configurable per sponsor?

- Can custom sponsors opt-in/out of refund behavior?
- Or is it network-wide policy?

**Question 3d:** What about other failure scenarios?

- Out of gas during execution: full fee or partial?
- Failed assertions: full fee or partial?
- Unimplemented function: full fee or partial?

### Why This Matters

**Blocks:**
- Accurate quota accounting
- Budget estimation
- Fee prediction for RAKSA users
- Charge-back handling

**Impact:** Medium - affects accuracy, not core functionality. Can proceed with conservative assumption (full fee charged)

---

## CLARIFICATION REQUEST TEMPLATE

**To:** Pharos Team  
**From:** RAKSA Development  
**Date:** 2026-12-08  
**Re:** Technical clarification for Phase 2 implementation

We are implementing RAKSA (gas sponsorship platform) on Pharos Atlantic Testnet v18.0. Our Phase 1 investigation confirmed the native sponsorship infrastructure is operational. However, three critical unknowns require clarification to proceed with Phase 2 implementation.

Please provide answers to the three questions above. Official responses should include:

1. Authoritative statement of current behavior
2. Confirmation whether behavior is intentional for this testnet phase
3. Any constraints or prerequisites for RAKSA integration
4. Contact/process for requesting access or configuration changes if needed

We will adjust our implementation plan based on responses:
- **If Question 1 → Unlocked:** Proceed with PRIMARY architecture (on-chain collateral/quota)
- **If Question 1 → Locked:** Proceed with FALLBACK architecture (off-chain tracking)
- **If Question 2 → Supported:** Implement custom sponsor deployment
- **If Question 2 → Not Supported:** Use reference implementations only
- **If Question 3 → Clarified:** Implement accurate quota accounting
- **If Question 3 → Unknown:** Use conservative assumptions

---

## CURRENT IMPLEMENTATION PLAN (PENDING CLARIFICATION)

### Phase 2A (COMPLETE)
- ✅ Core SDK built and tested
- ✅ Transaction construction, validation, analysis
- ✅ Policy framework implemented
- ✅ Monitoring system ready

### Phase 2B (IN PROGRESS)
- ✅ Phase 2A verification (27 tests: PASSED)
- ✅ Registry investigation (access control identified)
- 🔄 Pharos team clarification (THIS DOCUMENT)
- 🔄 Architecture decision (pending above answers)

### Phase 2C (CONDITIONAL)
**Path A - If Unlocked:**
- Deploy custom RAKSA sponsor
- Register with SponsorRegistry
- Implement on-chain quota management
- Full feature set

**Path B - If Locked:**
- Use TargetedSponsor as reference
- Implement off-chain quota tracking
- Full feature set via reference patterns
- Same user experience, different backend

---

## EVIDENCE & REFERENCES

**Phase 1 Discovery Documents:**
- `docs/phase-1/CONTRACT_FORENSICS.md` - Proxy/implementation discovery
- `docs/phase-1/NATIVE_TX_VERIFICATION.md` - 0x53 specification
- `docs/phase-1/SPONSOR_REGISTRY_ANALYSIS.md` - Registry analysis

**Current Investigation:**
- `docs/phase-2/REGISTRY_ACCESS_ANALYSIS.md` - Detailed access control findings

**Test Results:**
- 27/27 unit tests passing
- All core modules verified functional
- Ready for integration

---

## REQUESTED RESPONSE FORMAT

**For Each Question, Please Provide:**

1. **Direct Answer**
   - Clear statement of current behavior
   - Yes/No where applicable

2. **Explanation**
   - Why this behavior is in place
   - Constraints or prerequisites

3. **Implications for RAKSA**
   - What RAKSA should do given this answer
   - Any restrictions on implementation

4. **Contact/Process** (if applicable)
   - How to request access changes
   - Approval process
   - Timeline expectations

---

## TIMELINE EXPECTATIONS

**Expected Response Timeframe:** This week ideally

**Impact if Delayed:**
- RAKSA can proceed with Phase 2A verification (complete)
- Cannot finalize Phase 2C approach until clarity on Questions 1 & 2
- Can prepare both contingency architectures in parallel (reducing delay)

**Next Milestone:** Phase 2C decision and implementation (after clarification)

---

## SUBMISSION STATUS

**Status:** Ready for submission to Pharos team

**Date Prepared:** 2026-12-08  
**Prepared By:** RAKSA Development (Kiro)  
**Classification:** Technical clarification request

