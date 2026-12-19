# Architecture

This document describes how RAKSA is layered, where the trust boundaries are, and
how one preflight decision flows through the authoritative pipeline.

The governing rule is simple: **a decision is produced only from verified bytes,
evaluated against one pinned block, by a pipeline whose every mandatory check
either passed or forced `INCONCLUSIVE`.**

---

## Layers

```
┌──────────────────────────────────────────────────────────────────────┐
│ Surfaces                                                             │
│   • SDK barrel            raksa / raksa/preflight / …                │
│   • Legacy CLI            runPreflightCli                            │
│   • Local web dashboard   src/web (loopback; opt-in live reads)       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Authoritative pipeline      src/application/preflight/unified.ts     │
│   runUnifiedPreflight — the ONLY producer of APPROVED                │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Capabilities                                                         │
│   • gas            src/application/preflight/capabilities/gas.ts      │
│   • simulation     …/capabilities/simulation.ts                      │
│   • activation     …/capabilities/activation.ts                       │
│   • sponsor state  …/capabilities/sponsor-state.ts                    │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Protocol / adapter                                                   │
│   • pharos-0x53        decode, canonical round-trip, hash, recovery  │
│   • native-sponsored   RLP, enumer, digests, signing, recovery       │
│   • read-only-rpc      one allowlist, bounded transport              │
│   • challenge-sponsor-reader   read-only sponsor views               │
└──────────────────────────────────────────────────────────────────────┘
```

The web layer sits beside the SDK as a transport-only surface. It contains no
verification, policy, or verdict logic; it delegates to `sdk.ts` and
`validation.ts`.

---

## Trust boundaries

### 1. Envelope bytes

A signed `0x53` transaction is attacker-controlled. It is processed in this
order, and a failure at any step is definitive:

1. bounded RLP decode (depth and item-count limits),
2. 14-field structural validation,
3. canonical re-encode and re-hash, requiring the digest to round-trip,
4. sender signature recovery over the canonical sender digest.

No API accepts a `sender`, `payer`, `verified`, or `approved` field. Identity
can only come from the bytes.

### 2. Read-only transport

The caller injects an `EthCallRpc`. The pipeline never ships one. Every read is
pinned to a single block, and response shapes are validated at the boundary. An
unreadable, malformed, reverted, or inconsistent answer makes the corresponding
mandatory check `UNAVAILABLE`, which forces `INCONCLUSIVE`.

`READ_ONLY_METHODS` in `read-only-rpc.ts` is the single authoritative allowlist:

```
eth_chainId
eth_blockNumber
eth_getBlockByNumber
eth_getCode
eth_call
eth_getTransactionCount
eth_getBalance
eth_estimateGas
eth_getTransactionReceipt
```

No write method exists in the allowlist. `willPay` is not a read and is never
called.

### 3. Caller input

The pipeline is written to survive untyped callers: a hostile getter or a
missing field produces a typed decision rather than a propagated exception that
a caller could mishandle. Policies and sponsor roles are supplied by the caller
and recorded in the result; the pipeline does not silently default them.

---

## The authoritative pipeline

`runUnifiedPreflight` executes a fixed sequence. A check is **absent** from the
result when the pipeline stopped before reaching it; absence is meaningful and is
never replaced with a synthetic "skipped" entry.

### Approval path (12 checks, in order)

| # | Check | Mandatory | What it establishes |
| --- | --- | --- | --- |
| 1 | `ENVELOPE_DECODE` | yes | RLP, 14-field structure, canonical round-trip, hash. |
| 2 | `SENDER_SIGNATURE` | yes | The sender signature recovers over the canonical digest. |
| 3 | `PAYER_AUTHORIZATION` | yes | The payer authorized these bytes, or the check is delegated to a verified on-chain check. |
| 4 | `POLICY` | yes | The verified transaction satisfies the supplied policy. |
| 5 | `CHAIN_IDENTITY` | yes | The envelope's chain matches the caller's `chainId`. |
| 6 | `SPONSOR_ROLE` | yes | The requested role is explicit and the sponsor address matches it. |
| 7 | `SNAPSHOT` | yes | Exactly one block was pinned and reused for every read. |
| 8 | `SPONSOR_STATE` | yes | Not paused, target/selector/limit configuration, gas-price cap, sender budget, watermark observation. |
| 9 | `SENDER_ACTIVATION` | no | Reported as typed `UNKNOWN`; no authoritative activation method exists. |
| 10 | `GAS` | yes | Gas estimate plus the safety margin (`safetyMarginBps`, default 2,000 bps from the documented sizing rule; a caller may override it). An oversized limit is also flagged as a RAKSA-internal bloat warning without changing the verdict. |
| 11 | `TARGET_SIMULATION` | yes | `eth_call` against the decoded callee at the pinned block. A revert is reported with a decoded reason (`Error(string)`, `Panic(uint256)`, or a known custom-error selector); a success is not proof of inclusion or success. |
| 12 | `SPONSOR_PREVIEW` | yes | The sponsor's `checkPayment` preview returns a recognised approval. |

Only after all mandatory checks pass does the pipeline return `APPROVED` with
reason `ALL_CHECKS_PASSED`.

### Early refusals

- Contract creation (`to === null`) is refused as
  `CONTRACT_CREATION_UNSUPPORTED` rather than estimating or simulating against a
  substituted address.
- A fee above the sponsor's on-chain gas-price cap is `REJECTED` as
  `SPONSOR_GAS_PRICE_CAP_EXCEEDED` before gas work begins.
- A reverting target call is `REJECTED`; an unavailable simulation is
  `INCONCLUSIVE`.

The complete decision table is in
[`PREFLIGHT_DECISIONS.md`](PREFLIGHT_DECISIONS.md).

---

## Why there is a legacy `runPreflight`, and why it cannot approve

`src/application/preflight/service.ts` predates the unified pipeline. It operates
on a caller-described request (`sender`, `to`, `data`, …), not on signed bytes,
and it neither estimates gas nor simulates the target. It therefore cannot
establish the mandatory conditions an approval requires.

Its reason code `SPONSOR_READY_UNVERIFIED` maps to `INCONCLUSIVE`. The
`APPROVED` value remains in its type for backward compatibility but no path in
this pipeline emits it: the only positive branch returns `INCONCLUSIVE` /
`SPONSOR_READY_UNVERIFIED`. R20.1 removed the automated test suite, so this is a
code-level property, not a currently machine-checked assertion.

New decision logic belongs in `unified.ts`, never in `service.ts`.

---

## Single sources of truth

| Concern | Source |
| --- | --- |
| Permitted RPC methods | `READ_ONLY_METHODS` (`read-only-rpc.ts`) |
| 0x53 field order and types | `protocol.ts` / decoder |
| Canonical hashing | `transaction-hash.ts` / adapter round-trip |
| Sender and payer digests | `digests.ts` |
| Sponsor roles and addresses | `sponsor-roles.ts` |
| ChallengeSponsor read ABI | `sponsor-intelligence.ts` |
| Decision outcomes | `UNIFIED_REASON_OUTCOME` (`unified.ts`) |
| Web bind and limits | `src/web/config.ts` |

Duplicating any of these is a defect: two copies drift, and drift in a security
boundary is a vulnerability.

---

## Immutability and sealing

Verified transactions, submission evidence, and the signed-transaction results
are deeply sealed at runtime (R13.2–R13.5). `Object.freeze` is shallow, so the
sealing walks nested structures and refuses to seal anything it does not
understand. Caller input is detached rather than frozen in place, so a caller's
own object does not become unexpectedly immutable.

---

## What is deliberately absent

- No transport is bundled with the server, so the default posture is no live RPC.
  The live path is opt-in and must be handed a transport (or a factory) explicitly.
- No wallet integration in any preflight path beyond the console's read-only
  EIP-1193 reader (account, chain ID, balance) and no key handling anywhere in
  the server or the browser.
- No broadcast, submission, or deploy path reachable from a preflight. Signing and
  broadcasting exist only as separate CLI commands (`sign`, `submit`) that cannot
  be reached from evaluation.
- No invented activation rule, watermark threshold, or gas margin. The 2,000 bps
  default margin is the documented kit sizing rule, and the gas-limit bloat
  warning threshold is labelled `RAKSA_INTERNAL_POLICY` — it is a RAKSA policy,
  never presented as a Pharos protocol constant.
- No FaucetSponsor or TargetedSponsor read path; those roles are `INCONCLUSIVE`.
- No multi-chain support: the chain profile list is a binding list, not a network
  list.
- No persisted preflight history: no evaluation is written to disk.
