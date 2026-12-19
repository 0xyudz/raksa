# PHASE 2A TYPE REFERENCE

> **Historical document (R18.9).** Retained for provenance. This file describes an
> earlier project phase and is not current status or usage guidance. Start at
> [`docs/README.md`](../README.md) for the documentation map and
> [`SUBMISSION_PROOF.md`](../../SUBMISSION_PROOF.md) for the tracked evidence record.

**Purpose:** Source of truth for Phase 2A types  
**Date:** 2026-12-08  
**Authority:** Phase 2A source code (src/types.ts, src/guard.ts, src/lens.ts, src/policy.ts)

---

## TYPE DEFINITIONS

### 1. SponsoredTransaction

**Location:** `src/types.ts` lines 45-77

**Actual Type:**
```typescript
export interface SponsoredTransaction {
  type: 0x53;
  chainId: number;
  nonce: number;
  gasPrice: bigint;      // ← Simple gas price (EIP-155 style)
  gasLimit: bigint;
  to?: Address;
  value: bigint;
  data: Hex;
  payer: Address;
  v: number;             // ← Signature included
  r: Hex;
  s: Hex;
}
```

**Key Points:**
- Uses `gasPrice` (not `maxPriorityFeePerGas` or `maxFeePerGas`)
- Includes signature fields (v, r, s)
- `to` is optional (for contract creation)
- No `payerData` field

---

### 2. SponsoredTransactionReceipt

**Location:** `src/types.ts` lines 92-143

**Actual Type:**
```typescript
export interface SponsoredTransactionReceipt {
  transactionHash: Hex;
  blockNumber: bigint;
  blockHash: Hex;
  gasUsed: bigint;
  cumulativeGasUsed: bigint;
  contractAddress?: Address;
  logs: TransactionLog[];
  status: 1 | 0;
  revertReason?: string;
  from: Address;
  to?: Address;
  value: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  payer?: Address;        // ← May be populated from tx
  actualFee?: bigint;     // ← Actual fee paid
  timestamp: bigint;
}
```

**Key Points:**
- `blockNumber` is `bigint` (not `number`)
- `gasUsed` is `bigint` (not `number`)
- `status` is `1 | 0` (success/revert)
- `payer` is optional (derived from original tx)

---

### 3. PreflightReport

**Location:** `src/types.ts` lines 361-385

**Actual Type:**
```typescript
export interface PreflightReport {
  timestamp: number;
  transaction: Partial<SponsoredTransaction>;
  protocolValidation: {
    passed: boolean;
    errors: Array<{ code: string; message: string; field: string }>;
  };
  policyValidation?: PolicyValidationResult;
  sponsorDecision?: SponsorDecision;
  recommendation: 'SAFE' | 'RISKY' | 'REJECTED';  // ← Key field
  explanation: string;
}
```

**Key Points:**
- `recommendation` field determines validation outcome (not `verdict` or `blockingIssues`)
- `recommendation === 'REJECTED'` means validation failed
- Contains nested protocol and policy validation results

---

### 4. PolicyValidationResult

**Location:** `src/types.ts` lines 292-307

**Actual Type:**
```typescript
export interface PolicyValidationResult {
  passed: boolean;        // ← Key field
  ruleResults: RuleValidationResult[];
  blockingViolations: RuleValidationResult[];
  advisoryViolations: RuleValidationResult[];
  explanation: string;
}
```

**Key Points:**
- `passed` field determines if policy validation succeeded
- Not `allowed` or `rejected`
- Detailed breakdown by violation type

---

### 5. TransactionAnalysisReport

**Location:** `src/types.ts` lines 392-430+ (truncated, but sufficient)

**Actual Type:**
```typescript
export interface TransactionAnalysisReport {
  transactionHash: Hex;
  transaction: SponsoredTransaction;
  receipt: SponsoredTransactionReceipt;
  payer: Address;
  sender: Address;
  feeAnalysis: {
    // Fee calculation details
  };
  // Additional fields for complete analysis
}
```

**Key Points:**
- Input to result processor: `(tx: SponsoredTransaction, receipt: SponsoredTransactionReceipt)`
- Output from Lens: `TransactionAnalysisReport`
- Contains both original transaction AND receipt

---

### 6. PolicySet

**Location:** `src/types.ts` lines 267-285

**Actual Type:**
```typescript
export interface PolicySet {
  id: string;
  name: string;
  rules: PolicyRuleType[];
  evaluationMode: 'ALL' | 'ANY';    // ← Evaluation strategy
  expiresAt?: number;
  metadata?: Record<string, unknown>;
}
```

**Key Points:**
- `evaluationMode` determines how rules are combined
- No `createdAt` field in interface

---

## FUNCTION SIGNATURES

### Guard.ts Functions

**Function: validateProtocol**
```typescript
export function validateProtocol(
  tx: Partial<SponsoredTransaction>,
  options?: { chainId?: number }
): ProtocolValidationResult;
```

**Function: validatePolicy**
```typescript
export function validatePolicy(
  tx: SponsoredTransaction,
  policy: PolicySet
): PolicyValidationResult;
```

**Function: runPreflightValidation**
```typescript
export function runPreflightValidation(
  tx: Partial<SponsoredTransaction>
): PreflightReport;
```

---

### Lens.ts Functions

**Function: analyzeTransaction**
```typescript
export function analyzeTransaction(
  transaction: SponsoredTransaction,
  receipt: SponsoredTransactionReceipt
): TransactionAnalysisReport;
```

**Function: attributePayer**
```typescript
export function attributePayer(tx: SponsoredTransaction): Address;
```

---

### Policy.ts Functions

**Function: PolicyBuilder constructor**
```typescript
export class PolicyBuilder {
  constructor(id: string, name: string);
  // Returns PolicySet when build() called
}
```

---

### Intelligence.ts Functions

**Function: recordTransaction**
```typescript
export class IntelligenceSystem {
  recordTransaction(entry: {
    transactionHash: Hex;
    sponsor: Address;
    status: 'SUCCESS' | 'REVERTED' | 'PENDING';
    gasUsed: number;
    gasPrice: bigint;
    totalFee: bigint;
    timestamp: number;
  }): void;
}
```

---

## FIVE IDENTIFIED TYPE MISMATCHES

### MISMATCH 1: SponsoredTransaction.gasPrice vs maxFeePerGas

**Expected (by application):**
```typescript
maxPriorityFeePerGas: bigint;
maxFeePerGas: bigint;
```

**Actual (Phase 2A):**
```typescript
gasPrice: bigint;
```

**Root Cause:** Application assumed EIP-1559 (dynamic fees) but Phase 2A uses EIP-155 (simple gasPrice)

**Resolution:** Use `gasPrice` field; remove `maxPriorityFeePerGas` and `maxFeePerGas`

---

### MISMATCH 2: SponsoredTransaction signature fields

**Expected (by application):**
```typescript
// No signature fields
```

**Actual (Phase 2A):**
```typescript
v: number;
r: Hex;
s: Hex;
```

**Root Cause:** Application assumed serialized form without signatures; actual type includes signature

**Resolution:** Include v, r, s fields in all test fixtures

---

### MISMATCH 3: PreflightReport.verdict vs recommendation

**Expected (by application):**
```typescript
preflightReport.verdict  // → 'BLOCK' | 'ACCEPT'
preflightReport.blockingIssues
```

**Actual (Phase 2A):**
```typescript
preflightReport.recommendation  // → 'SAFE' | 'RISKY' | 'REJECTED'
preflightReport.explanation
```

**Root Cause:** Application created own field names instead of reading source

**Resolution:** Check `preflightReport.recommendation === 'REJECTED'`; use `preflightReport.explanation`

---

### MISMATCH 4: PolicyValidationResult.allowed vs passed

**Expected (by application):**
```typescript
result.allowed: boolean;
result.rejectionReason: string;
```

**Actual (Phase 2A):**
```typescript
result.passed: boolean;
result.explanation: string;
```

**Root Cause:** Application guessed at field names

**Resolution:** Check `result.passed`; use `result.explanation`

---

### MISMATCH 5: Lens integration flow

**Expected (by application):**
```typescript
// Treat receipt as analysis
analyzeTransaction(tx, analysis)  // Wrong
// Try to access analysis.gasUsed  // Wrong
```

**Actual (Phase 2A):**
```typescript
// Lens is called after receipt is obtained
receipt = await getTransactionReceipt(txHash);
analysis = analyzeTransaction(tx, receipt);  // Correct
// Access analysis fields (which include receipt)
```

**Root Cause:** Application didn't understand Lens pipeline

**Resolution:** Call analyzeTransaction AFTER receipt is obtained; use correct parameter order

---

## CORRECTIONS REQUIRED

| Component | File | Issue | Fix |
|-----------|------|-------|-----|
| Test Fixtures | middleware.test.ts | gasPrice/maxFeePerGas | Use gasPrice; add v,r,s |
| Test Fixtures | result-processor.test.ts | gasPrice/maxFeePerGas | Use gasPrice; add v,r,s |
| Test Fixtures | sponsor-service.test.ts | gasPrice/maxFeePerGas | Use gasPrice; add v,r,s |
| Middleware | middleware.ts | verdict → recommendation | Update checks |
| Middleware | middleware.ts | blockingIssues → explanation | Update error messages |
| Sponsor Service | sponsor-service.ts | allowed → passed | Update policy check |
| Result Processor | result-processor.ts | Lens flow | Fix parameter order |
| Result Processor | result-processor.ts | Receipt vs Analysis | Use receipt as input |

---

## VERIFICATION CHECKLIST

- [ ] All 5 mismatches understood
- [ ] All type corrections applied
- [ ] No type casts or `any` used
- [ ] TypeScript strict mode compiles
- [ ] All 40+ tests execute
- [ ] No real transactions submitted
- [ ] Code clean review passed

---

## CONCLUSION

The 5 mismatches are straightforward corrections, not architectural issues. All are caused by assumption rather than unclear specification. Phase 2A types are clear and consistent.

**Estimated correction time:** 1-2 hours

