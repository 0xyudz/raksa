# SDK usage

Recipes for the supported public surface. Every example is offline unless it
explicitly injects a transport, and this build ships none.

For the decision model behind the results, read
[`PREFLIGHT_DECISIONS.md`](PREFLIGHT_DECISIONS.md).

---

## Imports

```js
// Root SDK: builders, policy engine, guard helpers, intelligence
import {
  PolicyBuilder,
  PHAROS_ATLANTIC_CONFIG,
} from 'raksa';

// Authoritative preflight (the only APPROVED producer)
import { runUnifiedPreflight, UNIFIED_REASON_OUTCOME } from 'raksa/preflight';

// Inbound 0x53 adapter: decode, canonical check, hash, sender recovery
import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';

// Protocol primitives: encoding, digests, recovery, local signing/assembly
import * as nativeSponsored from 'raksa/native-sponsored';
```

Deep imports such as `raksa/dist/...` are refused by the `exports` map. The
specifiers above are the supported API.

> **Do not use `createSponsoredTransactionBuilder` or the other Phase 2A codec
> exports.** The root barrel still exports `SponsoredTransactionBuilder`,
> `encodeSignedSponsoredTransaction`, `decodeSponsoredTransaction`,
> `calculateSponsoredTransactionHash`, `validateSponsoredTransaction` and
> `createSponsoredTransactionBuilder`. They are deprecated and **non-canonical**:
> the encoder emits concatenated hex with no RLP framing, the decoder ignores the
> payload and returns a placeholder, and the hash is not
> `keccak256(TX_TYPE ‖ rlp(14 fields))`. They are kept only so existing imports
> keep compiling, and they were not repaired. Build and encode with
> `raksa/native-sponsored`; decode, verify, hash and recover a sender with
> `raksa/pharos-0x53`.

---

## 1. Verify an envelope without a network

```js
import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';

const result = await verifySenderFromEnvelope(envelopeHex);

if (result.status === 'VERIFIED') {
  console.log(result.sender);          // recovered address
  console.log(result.transactionHash); // keccak256 of the full envelope
  console.log(result.transaction);     // decoded 14-field transaction
} else {
  // result.status is 'INVALID' or 'INDETERMINATE'
  console.log(result.status, result.stage, result.code, result.reason);
}
```

`INVALID` is a definite negative answer about the bytes. `INDETERMINATE` means
verification could not be attempted (for example, a non-`0x53` type); it is not a
pass and not a rejection of the transaction.

No exported function accepts a caller-supplied sender. Identity is derived from
the signature only.

---

## 2. Build a policy

```js
import { PolicyBuilder } from 'raksa';

const policy = new PolicyBuilder('demo', 'Demo policy')
  .addSenderAllowlist(['0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'])
  .addTargetAllowlist(['0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983'])
  .addFunctionSelectorAllowlist(['0xa444f5e9'])
  .addGasLimitCeiling(300_000n)
  .addValueLimit(0n)
  .setEvaluationMode('ALL')
  .build();
```

Available rules (`PolicyRuleType`):

| Rule | Builder | Checks |
| --- | --- | --- |
| `SENDER_ALLOWLIST` | `addSenderAllowlist` | Recovered sender is in the list. |
| `TARGET_ALLOWLIST` | `addTargetAllowlist` | Callee is in the list. |
| `FUNCTION_SELECTOR` | `addFunctionSelectorAllowlist` | Calldata selector is in the list. |
| `GAS_LIMIT` | `addGasLimitCeiling` | Gas limit is at or below the ceiling. |
| `VALUE_LIMIT` | `addValueLimit` | Transferred value is at or below the limit. |
| `QUOTA` | `addPerWalletQuota` | Per-wallet spend quota. |
| `AUTHORIZATION` | `addAuthorizationRequirement` | Signature/authorization requirement. |

`evaluationMode` is `'ALL'` (every rule must pass) or `'ANY'`.

A `PolicySet` is plain data; you can also construct it literally. Keep the
mandatory rules mandatory: an advisory rule does not block approval.

---

## 3. Run the authoritative preflight

```js
import { runUnifiedPreflight } from 'raksa/preflight';

const result = await runUnifiedPreflight({
  envelope: envelopeHex,   // raw 0x53 signed envelope
  policy,                  // PolicySet
  chainId: 688689n,        // the chain you believe you are on
  sponsorRole: 'challenge',// explicit, never defaulted
  rpc,                     // EthCallRpc you supply
  // optional:
  // sponsor: '0xfa21...', // must match the role
  // safetyMarginBps: 2000, // clamped to 0..10_000; default 2000 (20%)
});
```

### What the pipeline will not accept from you

There is no `sender`, `payer`, `verified`, or `approved` input. Those are derived.

### Reading the result

```js
const { outcome, reasonCode, checks, evidence, guarantees } = result;

if (outcome === 'APPROVED') {
  // evidence is non-null and bound to the exact bytes.
} else if (outcome === 'REJECTED') {
  // Definitive for these bytes.
} else {
  // INCONCLUSIVE: not a refusal. Retry or supply the missing capability.
}

// The reason-code -> outcome mapping is frozen and exported:
console.assert(UNIFIED_REASON_OUTCOME[reasonCode] === outcome);
```

`checks` lists only checks that were reached, in order. A missing check means the
pipeline stopped before it.

### The transport you must supply

`rpc` must implement this structural shape:

```ts
interface EthCallRpc {
  ethCall(
    call: { from?: string; to: string; data: string },
    blockTag: string,
  ): Promise<string>;

  getCode(address: string): Promise<string>;

  getBlockByNumber(
    tag: string,
  ): Promise<{ number: string; hash: string; timestamp: string } | null>;

  getBlockNumber(): Promise<string>;

  // Optional; when absent the capability that needs it fails closed.
  getChainId?(): Promise<string>;
  getCodeAt?(address: string, blockTag: string): Promise<string>;
  getTransactionCount?(address: string, blockTag: string): Promise<string>;
  getBalance?(address: string, blockTag: string): Promise<string>;
  estimateGas?(call: unknown, blockTag: string): Promise<string>;
}
```

Requirements:

- Back every method with an allowlisted read. Never add a write method.
- Pin reads to the block tag the pipeline passes; do not silently use `latest`.
- Throw on failure. Do not return a placeholder that looks like valid data; a
  malformed or empty value is treated as unavailable, not as zero.

If you cannot provide a transport, call `verifySenderFromEnvelope` instead. It
answers a smaller question honestly, offline.

---

## 4. Legacy sponsor-readiness probe

```js
import { runPreflight } from 'raksa/preflight';

const readiness = await runPreflight(request, { rpc });
// Best outcome is INCONCLUSIVE (SPONSOR_READY_UNVERIFIED).
```

This probe does not see a signature, estimate gas, or simulate the target, so it
cannot approve. Prefer `runUnifiedPreflight` for a decision.

---

## 5. Local signing and assembly (separate from preflight)

`raksa/native-sponsored` exposes `signAndAssemble`, `computeSenderSignature`,
`computePayerAuthorization`, and the recovery helpers. These are local,
explicit operations for constructing a signed envelope from a caller-supplied
signer.

They are **not** part of a preflight. `runUnifiedPreflight` never signs anything.
If you use them, you own key handling, and you must treat the resulting envelope
as sensitive.

---

## 6. Secure submission boundary

```js
import { submitVerifiedEnvelope } from 'raksa/pharos-0x53';

const submission = await submitVerifiedEnvelope({
  envelope,
  policy,
  chainId: 688689n,
  // transport: ... // not shipped by this build
});
```

Without an injected transport the result is `SUBMISSION_DISABLED`. This build
performs no broadcast and no submission. Supplying a transport is a separate,
explicitly authorized integration decision, not something a preflight does.

---

## 7. Run the local dashboard

The dashboard is built and started from the repository, not from a published
package specifier:

```bash
npm run build
node dist/web/server.js
# prints: Listening on http://127.0.0.1:4173
```

The dashboard binds to loopback only. A non-loopback bind is refused unless
`RAKSA_ALLOW_REMOTE=1` is set.

Two evaluation paths exist, and they are deliberately separate:

| Path | Endpoint | Network I/O |
|---|---|---|
| Offline (default) | `POST /api/preflight` | **none** — the route has no transport at all |
| Live (opt-in) | `POST /api/preflight/live` | read-only reads against one pinned block |

The live path is enabled by `RAKSA_LIVE_PREFLIGHT=1`, or by `livePreflight: true`
when embedding `createRaksaServer`. When it is disabled the route answers 404 with
the same body as an unknown path and constructs no transport object, so a probe
cannot tell the feature exists. It runs the same authoritative engine the CLI
uses (`runUnifiedPreflight`) and returns the engine's own `outcome` / `reasonCode`
/ twelve named checks — it is not coerced into the offline display vocabulary.

The live path can read but never write: its transport's method allowlist contains
reads only. `src/web/live.test.ts` asserts that against the methods the route
*actually issued*, not against this paragraph.

---

## 8. Immutability

Verified results and evidence are deeply sealed at runtime. Attempting to mutate
a returned nested object throws (or fails silently in non-strict code) rather
than changing the decision record. Do not copy a decision by mutating it; derive
a new value instead.

---

## 9. Reading fee metrics: `averageFee: bigint | 'UNKNOWN'`

**This is a type change.** Before R19.2 the sponsor-intelligence surfaces
declared an average fee as a plain `bigint`:

| Surface | Type before | Type now |
| --- | --- | --- |
| `IntelligenceMetric.averageFee` | `bigint` | `bigint \| 'UNKNOWN'` |
| `SponsorMonitor.getAverageFee()` | `bigint` | `bigint \| 'UNKNOWN'` |
| `IntelligenceSystem.getGlobalMetrics().averageFeePerTransaction` | `bigint` | `bigint \| 'UNKNOWN'` |

The old type could only be satisfied by inventing a number. When no transaction
had been recorded there was no fee history to average, and the implementation
returned `0n` — a **claim that fees were zero**, which is a different statement
from "no observation exists". `0n` is now reserved for a genuine observed zero,
and an absent observation reports the string `'UNKNOWN'`.

### Narrowing on `'UNKNOWN'`

`'UNKNOWN'` is a string literal in the union, so an equality check narrows the
value to `bigint` in the other branch — no cast and no runtime assertion:

```ts
import type { IntelligenceMetric } from 'raksa';

function describeAverageFee(averageFee: IntelligenceMetric['averageFee']): string {
  if (averageFee === 'UNKNOWN') {
    return 'no fee observations recorded';
  }
  // TypeScript now knows `averageFee` is `bigint`.
  return `${averageFee.toString()} wei/tx`;
}
```

`typeof averageFee === 'bigint'` is equally valid and also narrows:

```ts
if (typeof averageFee === 'bigint') {
  // bigint branch
} else {
  // 'UNKNOWN' branch
}
```

### Safe arithmetic after narrowing

Arithmetic is only safe in the `bigint` branch. Doing it before the check is a
compile error against the union under `strict`, and in plain JavaScript it fails
at runtime — `'UNKNOWN' * 2n` throws a `TypeError` ("Cannot mix BigInt and other
types"), while `2n + 'UNKNOWN'` silently concatenates to `'2UNKNOWN'`. Neither
is a fee:

```ts
const metric = monitor.generateMetric();

// WRONG — does not compile against the union, and throws at runtime in
// plain JavaScript: 'UNKNOWN' * 2n is a TypeError.
// const doubled = metric.averageFee * 2n;

// RIGHT — narrow first, then compute.
const doubled = metric.averageFee === 'UNKNOWN' ? null : metric.averageFee * 2n;

// A budget projection that has no data yet is `null`, not `0n`:
const projectedCost =
  metric.averageFee === 'UNKNOWN' ? null : metric.averageFee * 10n;
```

### Handling unavailable fee observations

Treat `'UNKNOWN'` as *missing data*, not as a failure and not as zero. The
distinction matters wherever a fee feeds a decision:

```ts
const averageFee = monitor.getAverageFee();

if (averageFee === 'UNKNOWN') {
  // No transactions have been recorded for this sponsor.
  // Do NOT: substitute 0n, skip the check silently, or treat it as "free".
  // DO: report the observation as unavailable and let the caller decide.
  console.log('Average fee: unavailable (no observations)');
} else {
  console.log(`Average fee: ${averageFee.toString()} wei/tx`);
}
```

The same rule applies to `SponsorMonitor.estimateRemainingBudget()`, which also
returns `bigint | 'UNKNOWN'`: `'UNKNOWN'` means no initial budget was supplied,
while `0n` means the budget is known and exhausted (or the spend exceeded it).
And `SponsorMonitor.isRunningLow()` answers `false` when no burn rate can be
derived — that is "no projection", not "the sponsor is healthy".

`IntelligenceSystem.generateReport()` already follows this rule: with an empty
system it prints `Average Fee: UNKNOWN`, never `0 wei/tx`.

### Why zero is not equivalent to unknown

- **`0n` is an observation.** A transaction whose fee was genuinely zero (or an
  average that computes to zero) supports the statement "the average fee is
  zero". A consumer may act on that.
- **`'UNKNOWN'` is the absence of an observation.** It supports no statement
  about fees at all. Mapping it to `0n` fabricates evidence: a dashboard would
  render `0`, a threshold check would pass, a report would print `0 wei/tx`.
- **The two are not interchangeable in either direction.** Collapsing `'UNKNOWN'`
  to `0n` hides missing data; collapsing an observed `0n` to `'UNKNOWN'` discards
  a real measurement. Keep them distinct at the type level and in your handling.

### Migration checklist

- Search for `.averageFee` and `.averageFeePerTransaction` in your code.
- Replace unconditional `.toString()` / arithmetic with a narrowing check.
- Replace any `?? 0n` fallback with explicit `'UNKNOWN'` handling — a `?? 0n`
  fallback reintroduces exactly the fabrication this change removed.
- If you exhaustively switch on the union, add an exhaustive check (a
  `never`-typed default branch) so a future member fails compilation.

---

## Error handling

`runUnifiedPreflight` does not throw for chain/input conditions; it returns a
typed result. Still wrap it in `try/catch` for genuinely unexpected programmer
errors, and treat a caught exception as `INCONCLUSIVE`, never as approval.

```js
let result;
try {
  result = await runUnifiedPreflight(input);
} catch (error) {
  // A thrown error is not a verdict. Do not retry as if it were a decline,
  // and do not proceed as if it were an approval.
  console.error('preflight could not run', error);
  return; // inconclusive
}
```
