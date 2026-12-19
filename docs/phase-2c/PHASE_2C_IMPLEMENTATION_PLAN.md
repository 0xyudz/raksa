# PHASE 2C.0: IMPLEMENTATION PLAN

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Planning Date:** 2026-12-08  
**Start Date:** 2026-12-10 (target)  
**End Date:** 2027-02-20 (12 weeks)  
**Team Size:** 5-7 FTE  
**Methodology:** Agile (2-week sprints)

---

## EXECUTIVE SUMMARY

**Phase 2C Implementation Strategy: 6-Phase Delivery**

RAKSA Phase 2C breaks into 6 implementation phases spanning 12 weeks:

| Phase | Period | Deliverable | FTE | Days |
|-------|--------|-------------|-----|------|
| 2C.0 | Dec 8-10 | Architecture Planning & Audit | 2 | 3 |
| 2C.1 | Dec 10-24 | Foundation Integration | 3 | 15 |
| 2C.2 | Dec 24-Jan 10 | Fallback Architecture (Contingency) | 3 | 18 |
| 2C.3 | Jan 10-Feb 1 | Sponsor Management & UI | 5 | 23 |
| 2C.4 | Feb 1-15 | User Interface & Integration | 5 | 15 |
| 2C.5 | Feb 15-20 | Hardening & Submission | 3 | 6 |

**Total Effort:** ~82 person-days  
**Team Capacity:** 5 FTE × 60 days = 300 person-days available  
**Utilization:** 27% (comfortable; allows for review cycles and rework)

---

## PHASE 2C.1: FOUNDATION INTEGRATION (15 days)

**Objective:** Integrate Phase 2A foundation layer with application logic

**Timeline:** December 10-24, 2026

**Team:** 3 FTE (Backend Lead, Integration Engineer, QA Engineer)

### Sprint 2C.1.1: Pharos Client & Middleware (Days 1-5)

**Goal:** Connect RAKSA to Pharos Atlantic testnet

**Deliverables:**

1. **pharos-client.ts** (new file)
   ```typescript
   export interface PharosClient {
     // Send 0x53 transaction
     sendSponsoredTransaction(
       tx: SponsoredTransaction,
       signature: SignaturePair
     ): Promise<TransactionReceipt>
     
     // Get transaction status
     getTransactionStatus(txHash: Hex): Promise<TransactionStatus>
     
     // Get current gas prices
     getGasPrices(): Promise<GasPrices>
     
     // Check sponsor availability
     isSponsorAvailable(sponsor: Address): Promise<boolean>
   }
   ```

2. **middleware.ts** (new file)
   ```typescript
   export interface TransactionMiddleware {
     // Core pipeline
     process(
       tx: SponsoredTransaction,
       context: RequestContext
     ): Promise<MiddlewareResult>
     
     // Individual steps
     validateProtocol(tx): Promise<ValidationResult>
     validatePolicy(tx, policy): Promise<ValidationResult>
     estimateFees(tx): Promise<bigint>
     selectSponsor(tx): Promise<SponsorSelection>
     submitTransaction(tx): Promise<SubmissionResult>
   }
   ```

3. **Integration Tests** (8+ tests)
   - ✅ Connect to Pharos RPC
   - ✅ Send valid 0x53 transaction
   - ✅ Handle Pharos errors
   - ✅ Retry on temporary failure
   - ✅ Timeout handling
   - ✅ Invalid transaction handling

**Files:**
```
src/application/
├── pharos-client.ts (new)
├── pharos-client.test.ts (new)
├── middleware.ts (new)
├── middleware.test.ts (new)
└── types.ts (new)
```

**Effort:** 5 days (1 backend lead + 1 integration engineer)

**Success Criteria:**
- ✅ Can send 0x53 transactions to Pharos
- ✅ Can receive transaction receipts
- ✅ All 8+ integration tests passing
- ✅ Pharos connectivity documented

---

### Sprint 2C.1.2: Quota Management & Persistence (Days 6-10)

**Goal:** Implement quota tracking and SQLite storage

**Deliverables:**

1. **quota-store.ts** (new file)
   - SQLite schema creation
   - CRUD operations for quotas
   - Transaction logging
   - Consistency verification

2. **quota-manager.ts** (new file)
   - Reserve quota for pending transactions
   - Confirm quota when transaction succeeds
   - Release quota when transaction fails
   - Calculate estimated vs actual costs

3. **SQLite Schema**
   ```sql
   -- Created in quota-store.ts
   CREATE TABLE sponsor_quotas (
     sponsor_id TEXT PRIMARY KEY,
     initial_quota BLOB NOT NULL,
     current_quota BLOB NOT NULL,
     last_updated INTEGER NOT NULL
   );
   
   CREATE TABLE fallback_transactions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     tx_hash BLOB NOT NULL UNIQUE,
     sponsor_id TEXT NOT NULL,
     status TEXT NOT NULL,
     estimated_cost BLOB NOT NULL,
     actual_cost BLOB,
     timestamp INTEGER NOT NULL
   );
   ```

4. **Unit Tests** (10+ tests)
   - ✅ Reserve quota
   - ✅ Confirm quota
   - ✅ Release quota
   - ✅ Insufficient quota handling
   - ✅ Persistence across restarts
   - ✅ Quota consistency verification

**Files:**
```
src/application/
├── quota-store.ts (new)
├── quota-store.test.ts (new)
├── quota-manager.ts (new)
├── quota-manager.test.ts (new)
└── schema.sql (new)
```

**Effort:** 5 days (1 backend engineer + 1 QA engineer)

**Success Criteria:**
- ✅ Quota persists across restarts
- ✅ Reserve/confirm/release work correctly
- ✅ All 10+ tests passing
- ✅ Schema verified with sample data

---

### Sprint 2C.1.3: Policy DSL & Sponsor Setup (Days 11-15)

**Goal:** Implement sponsor onboarding and policy management

**Deliverables:**

1. **sponsor-service.ts** (new file)
   ```typescript
   export interface SponsorService {
     // Onboard new sponsor
     onboardSponsor(sponsor: {
       address: Address
       name: string
       initialQuota: bigint
     }): Promise<SponsorId>
     
     // Create sponsor policy
     createPolicy(sponsor: Address, policy: PolicySet): Promise<PolicyId>
     
     // List sponsor policies
     getPolicies(sponsor: Address): Promise<PolicySet[]>
     
     // Get sponsor status
     getStatus(sponsor: Address): Promise<SponsorStatus>
   }
   ```

2. **policy-engine.ts** (new file)
   - Evaluate transaction against policies
   - Calculate policy compliance
   - Support all 7 rule types
   - Provide detailed rejection reasons

3. **Demo Sponsor Setup**
   - Create test sponsor account
   - Allocate 100 PHRS quota
   - Create 3-5 demo policies
   - Document sponsor setup process

4. **Integration Tests** (12+ tests)
   - ✅ Onboard sponsor
   - ✅ Create policy
   - ✅ Evaluate transaction against policy
   - ✅ Reject non-compliant transaction
   - ✅ Approve compliant transaction
   - ✅ Multiple policies evaluation

**Files:**
```
src/application/
├── sponsor-service.ts (new)
├── sponsor-service.test.ts (new)
├── policy-engine.ts (new)
├── policy-engine.test.ts (new)
└── demo-sponsor-setup.ts (new)
```

**Effort:** 5 days (all 3 engineers)

**Success Criteria:**
- ✅ Can onboard sponsor
- ✅ Can create and store policies
- ✅ Policy evaluation works correctly
- ✅ All 12+ tests passing
- ✅ Demo sponsor ready for testing

---

### Phase 2C.1 Completion Checklist

- [ ] Pharos client implemented and tested
- [ ] Middleware pipeline complete
- [ ] Quota storage and management working
- [ ] Sponsor onboarding functional
- [ ] Policy DSL engine complete
- [ ] 30+ integration tests passing
- [ ] Code reviewed and merged
- [ ] Documentation updated

**Definition of Done:** ✅ Foundation layer successfully integrated; ready for Phase 2C.2/2C.3

---

## PHASE 2C.2: FALLBACK ARCHITECTURE (18 days)

**Objective:** Implement contingency hybrid on-chain/off-chain model

**Timeline:** December 24 - January 10, 2027 (contingent on Phase 2C.1 completion)

**Team:** 3 FTE (Optional; only if PRIMARY deployment blocked)

**Note:** This phase is CONTINGENT. If PRIMARY architecture (custom willPay contracts) successfully deploys to SponsorRegistry (GAP-004 closure), this phase is deferred. If PRIMARY blocked, activate immediately.

### Decision Point: December 24

**Question:** Has GAP-004 been closed? (Can custom sponsors be deployed?)

**Path A: GAP-004 CLOSED** → Skip Phase 2C.2, proceed to Phase 2C.3  
**Path B: GAP-004 NOT CLOSED** → Execute Phase 2C.2 contingency

### If Phase 2C.2 Activated:

#### Sprint 2C.2.1: Off-Chain Policy Engine (Days 1-6)

**Deliverables:**
- Off-chain policy evaluation (pure logic, no contracts)
- Signature generation for policy decisions
- Signature verification for audit
- Full test coverage

**Files:** `src/fallback/policy-engine.ts`, tests

**Effort:** 6 days

---

#### Sprint 2C.2.2: Quota Persistence Extension (Days 7-12)

**Deliverables:**
- SQLite schema extension for fallback
- Policy decision logging
- Audit trail generation
- Quota consistency verification

**Files:** `src/fallback/quota-store.ts`, schema updates

**Effort:** 6 days

---

#### Sprint 2C.2.3: Pharos Integration (Days 13-18)

**Deliverables:**
- Coordinate with Pharos team for signature support
- Modify transaction submission for FALLBACK mode
- End-to-end fallback tests
- Documentation update

**Files:** `src/fallback/authorization-handler.ts`, integration updates

**Effort:** 6 days

---

**Phase 2C.2 Contingency:** 18 days if activated, 0 days if skipped

---

## PHASE 2C.3: SPONSOR MANAGEMENT UI (23 days)

**Objective:** Build web interface for sponsor management

**Timeline:** January 10 - February 1, 2027

**Team:** 5 FTE (Full Stack: 2 Backend, 3 Frontend)

### Sprint 2C.3.1: Backend API (Days 1-8)

**Goal:** Build REST/GraphQL API for sponsor management

**Deliverables:**

1. **API Endpoints**
   ```
   POST   /api/sponsors          - Onboard new sponsor
   GET    /api/sponsors/:id      - Get sponsor details
   GET    /api/sponsors/:id/policies - List policies
   POST   /api/sponsors/:id/policies - Create policy
   GET    /api/sponsors/:id/transactions - Transaction history
   GET    /api/sponsors/:id/metrics - Analytics
   PUT    /api/sponsors/:id/quota - Update quota
   ```

2. **API Documentation**
   - OpenAPI/Swagger spec
   - Example requests/responses
   - Error codes and messages

3. **Backend Tests** (20+ tests)
   - Endpoint validation
   - Authentication/authorization
   - Error handling
   - Performance under load

**Tech Stack:** Node.js, Express, TypeScript, OpenAPI

**Effort:** 8 days (2 backend engineers)

---

### Sprint 2C.3.2: Frontend Framework (Days 9-16)

**Goal:** Build sponsor dashboard UI

**Deliverables:**

1. **Dashboard Pages**
   - Sponsor Overview (key metrics)
   - Policy Management (create/edit/delete)
   - Transaction History (search/filter/export)
   - Analytics (charts and trends)
   - Settings (quota, notifications)

2. **Components**
   - Policy builder (visual editor)
   - Transaction table (sortable, filterable)
   - Metric charts (gas, fee, success rate)
   - Notification system

3. **Frontend Tests** (15+ tests)
   - Component rendering
   - User interactions
   - Form validation
   - Error handling

**Tech Stack:** React, TypeScript, Tailwind CSS, React Query, Recharts

**Effort:** 8 days (3 frontend engineers)

---

### Sprint 2C.3.3: Integration & Polish (Days 17-23)

**Goal:** Connect frontend to backend API

**Deliverables:**

1. **API Integration**
   - Connect all pages to API endpoints
   - Error boundary implementation
   - Loading states
   - Retry logic

2. **UX Polish**
   - Animation and transitions
   - Responsive design (mobile/tablet/desktop)
   - Accessibility (WCAG 2.1 AA)
   - Performance optimization

3. **End-to-End Tests** (8+ tests)
   - Create sponsor flow
   - Create policy flow
   - View analytics flow
   - Error scenarios

**Effort:** 7 days (all 5 engineers)

---

**Phase 2C.3 Completion Checklist:**

- [ ] All API endpoints implemented and tested
- [ ] Dashboard UI complete and responsive
- [ ] Frontend/backend integration working
- [ ] 40+ tests passing (backend + frontend)
- [ ] Accessibility verified (WCAG 2.1 AA)
- [ ] Performance acceptable (< 2s page load)
- [ ] Code reviewed and deployed to staging

**Definition of Done:** ✅ Sponsor management fully functional; ready for user testing

---

## PHASE 2C.4: USER INTERFACE (15 days)

**Objective:** Build user-facing transaction submission interface

**Timeline:** February 1-15, 2027

**Team:** 5 FTE (Shared with Phase 2C.3)

### Sprint 2C.4.1: User Dashboard (Days 1-8)

**Goal:** Build interface for users to submit sponsored transactions

**Deliverables:**

1. **User Pages**
   - Transaction submission (simple form)
   - Available sponsors (directory)
   - Transaction history
   - Balance/quota info
   - Help & FAQ

2. **User Components**
   - Wallet connect button
   - Transaction builder (simple)
   - Sponsor selector
   - Transaction preview
   - Confirmation modal

3. **Tests** (10+ tests)
   - Form validation
   - Wallet connection
   - Transaction submission
   - Error handling

**Tech Stack:** React, wagmi, ethers.js

**Effort:** 8 days

---

### Sprint 2C.4.2: Integration & Testing (Days 9-15)

**Goal:** Connect user UI to RAKSA backend

**Deliverables:**

1. **Backend Integration**
   - User endpoints (profile, history)
   - Transaction submission endpoint
   - Real-time status updates (WebSocket)
   - Error reporting

2. **End-to-End Flows**
   - Complete transaction submission flow
   - Error recovery
   - Retry on failure
   - Success confirmation

3. **Tests** (10+ tests)
   - Full submission flow
   - Error scenarios
   - Performance under load
   - Browser compatibility

**Effort:** 7 days

---

**Phase 2C.4 Completion Checklist:**

- [ ] User interface complete and intuitive
- [ ] All user flows tested end-to-end
- [ ] Wallet integration working (MetaMask, WalletConnect)
- [ ] Transaction history displaying correctly
- [ ] Real-time updates functioning
- [ ] Mobile responsive
- [ ] 20+ tests passing
- [ ] Ready for public demo

**Definition of Done:** ✅ Users can submit sponsored transactions; ready for hackathon demo

---

## PHASE 2C.5: HARDENING & SUBMISSION (6 days)

**Objective:** Final testing, optimization, and hackathon submission

**Timeline:** February 15-20, 2027

**Team:** 3 FTE (Shared with earlier phases)

### Sprint 2C.5.1: Testing & Optimization (Days 1-4)

**Deliverables:**

1. **Load Testing**
   - Simulate 1,000 concurrent users
   - Identify bottlenecks
   - Optimize database queries
   - Cache strategies

2. **Security Review**
   - Code review for security issues
   - Input validation audit
   - Error message audit (no info leakage)
   - Dependency vulnerability scan

3. **Performance Optimization**
   - API response times < 200ms
   - Page load times < 2s
   - Database query optimization
   - Frontend bundle size reduction

4. **Browser Compatibility**
   - Chrome (latest)
   - Firefox (latest)
   - Safari (latest)
   - Edge (latest)

**Effort:** 4 days

---

### Sprint 2C.5.2: Submission Preparation (Days 5-6)

**Deliverables:**

1. **Final Documentation**
   - User guide (complete)
   - Technical reference (complete)
   - Deployment guide
   - Architecture diagrams

2. **Demo Preparation**
   - Demo script finalized
   - Demo video (5 min) recorded
   - Screenshots captured
   - Walkthrough guide

3. **Code Cleanup**
   - Remove debug logging
   - Code formatting (Prettier)
   - Comment cleanup
   - Remove TODO comments (or document as future work)

4. **Deployment**
   - Deploy to production testnet
   - Verify all systems working
   - Create disaster recovery plan
   - Document rollback procedures

5. **Judges' Packet**
   - All documentation compiled
   - Code repository verified
   - Demo video uploaded
   - README with quick start

**Effort:** 2 days

---

**Phase 2C.5 Completion Checklist:**

- [ ] Load testing completed; no blockers found
- [ ] Security review completed; no critical issues
- [ ] Performance optimization completed
- [ ] Browser compatibility verified
- [ ] All documentation completed
- [ ] Demo video recorded and edited
- [ ] Code repository ready for public
- [ ] Live demo deployed and tested
- [ ] Hackathon submission packet complete

**Definition of Done:** ✅ Hackathon submission ready; all deliverables complete

---

## RESOURCE ALLOCATION

### By Phase

| Phase | Duration | FTE | Total Person-Days |
|-------|----------|-----|-------------------|
| 2C.0 | 3 days | 2 | 6 |
| 2C.1 | 15 days | 3 | 45 |
| 2C.2 | 18 days (contingent) | 3 | 54 |
| 2C.3 | 23 days | 5 | 115 |
| 2C.4 | 15 days | 5 | 75 |
| 2C.5 | 6 days | 3 | 18 |
| **Total** | **~82 days** | **5-7 avg** | **313** |

### By Role

**Team Composition (5-7 FTE):**

| Role | FTE | Responsibility |
|------|-----|-----------------|
| Backend Lead | 1 | Architecture, Pharos integration, review |
| Backend Engineer (2x) | 2 | API development, quota management |
| Frontend Lead | 1 | UI architecture, dashboard design |
| Frontend Engineer (2x) | 2 | React components, responsive design |
| QA Engineer | 1 | Testing, documentation, demo prep |
| **Total** | **~7** | |

**Flexible Team:** Can scale 5-7 FTE depending on availability:
- Minimum 5 FTE: Longer timeline, focus on critical path
- Maximum 7 FTE: Optimal timeline, parallelization
- Current estimate: 5-7 FTE average

---

## RISK MITIGATION

### Risk 1: GAP-004 Not Closed (PRIMARY Blocked)

**Impact:** HIGH  
**Probability:** MEDIUM  

**Mitigation:**
- Phase 2C.2 contingency ready (18 days)
- Decision point at Day 15 (Dec 24)
- If blocked, activate FALLBACK immediately
- No delay to overall schedule (contingency built in)

---

### Risk 2: Pharos Changes 0x53 Specification

**Impact:** HIGH  
**Probability:** LOW  

**Mitigation:**
- Maintain close contact with Pharos team (weekly)
- Monitor Pharos GitHub for spec changes
- Build version-agnostic transaction encoder
- Quick rollback if spec changes (< 2 days)

---

### Risk 3: Team Member Becomes Unavailable

**Impact:** MEDIUM  
**Probability:** LOW  

**Mitigation:**
- Cross-training on critical components
- Detailed documentation for each module
- Code review practices (all code reviewed by 2+)
- Flexible FTE allocation (can redistribute work)

---

### Risk 4: Performance Issues at Scale

**Impact:** MEDIUM  
**Probability:** LOW  

**Mitigation:**
- Load testing in Phase 2C.5 (early identification)
- Database optimization before production
- Caching strategy (Redis optional)
- If needed, Phase 2E for scale optimization

---

### Risk 5: Security Vulnerabilities Discovered

**Impact:** MEDIUM  
**Probability:** MEDIUM  

**Mitigation:**
- Security review in Phase 2C.5
- Dependency vulnerability scanning (automated)
- Code review by security-minded engineer
- Incident response plan ready
- If critical: Delay submission 1 week max

---

## SUCCESS METRICS

### By Phase

**Phase 2C.1:**
- [ ] Pharos connectivity: 100% uptime in testing
- [ ] Middleware: All 30+ tests passing
- [ ] Code quality: 0 critical issues in review

**Phase 2C.2 (if activated):**
- [ ] Off-chain evaluation: Identical to PRIMARY contracts
- [ ] Fallback tests: All 20+ tests passing
- [ ] Pharos integration: Signature verification working

**Phase 2C.3:**
- [ ] API: All 20+ tests passing, < 200ms response time
- [ ] Dashboard: All pages loading in < 2s
- [ ] UX: All 15+ component tests passing

**Phase 2C.4:**
- [ ] User interface: All 20+ tests passing
- [ ] End-to-end: Complete sponsor + user flow working
- [ ] Mobile responsive: All pages work on mobile

**Phase 2C.5:**
- [ ] Load test: 1,000 concurrent users without errors
- [ ] Security: 0 critical vulnerabilities
- [ ] Demo: Complete sponsor + user flow working live

---

## ACCEPTANCE CRITERIA

### Code Quality

- [ ] 100% TypeScript strict mode (no `any` types)
- [ ] All public functions have JSDoc
- [ ] All modules have < 10 cyclomatic complexity
- [ ] No console.log in production code
- [ ] No hardcoded secrets in codebase

### Test Coverage

- [ ] Unit tests: 70%+ coverage
- [ ] Integration tests: All critical paths covered
- [ ] End-to-end tests: All user flows covered
- [ ] No flaky tests (100% pass rate)

### Documentation

- [ ] Architecture documented (diagrams + text)
- [ ] API documented (OpenAPI spec)
- [ ] Deployment guide complete
- [ ] User guide complete
- [ ] Demo script repeatable

### Performance

- [ ] API response time: < 200ms (p99)
- [ ] Page load time: < 2s (p99)
- [ ] Database query time: < 100ms (p99)
- [ ] No memory leaks (monitored)

### Security

- [ ] No critical vulnerabilities (OWASP Top 10)
- [ ] Input validation on all endpoints
- [ ] No sensitive data in logs
- [ ] No secrets in repository
- [ ] Dependency vulnerabilities: 0 critical

---

## TIMELINE GANTT

```
Phase 2C Implementation Timeline (12 weeks)

Week 1  |||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.0 Planning & Audit

Week 2-3 |||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.1.1 Pharos Client & Middleware

Week 3-4 |||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.1.2 Quota Management

Week 4-5 |||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.1.3 Policy DSL

Week 5-6 (optional contingency based on GAP-004)
        [2C.2.1 Off-Chain Engine]

Week 6-7 (optional contingency based on GAP-004)
        [2C.2.2 Quota Persistence]

Week 7-8 (optional contingency based on GAP-004)
        [2C.2.3 Pharos Integration]

Week 8-10|||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.3 Sponsor Management UI

Week 10-12 ||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.4 User Interface

Week 12 |||||||||||||||||||||||||||||||||||||||||||||||||||||
        2C.5 Hardening & Submission

Submission deadline: Feb 22, 2027 ✓
```

---

## CONCLUSION

**Phase 2C Implementation Plan: Achievable, Well-Planned, De-Risked**

✅ Clear phases with defined deliverables  
✅ Resource allocation realistic (5-7 FTE)  
✅ Timeline achievable (12 weeks)  
✅ Risk mitigation strategies in place  
✅ Contingency for PRIMARY blocker (Phase 2C.2)  
✅ Success metrics defined  
✅ Acceptance criteria clear  

**Next Step:** Begin Phase 2C.1 on December 10, 2026

"