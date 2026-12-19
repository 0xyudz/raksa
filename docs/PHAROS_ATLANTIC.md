# Pharos Atlantic: chain and protocol notes

This document records what RAKSA knows about Pharos Atlantic sponsored
transactions, and — just as importantly — what it has **not** verified.

> **Live verification status.** Read-only validation against Pharos Atlantic has
> been performed and recorded in `evidence/final/`,
> `evidence/kit-v0.20.0/` and [`SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md).
> Everything else below is derived from the
> repository's pinned protocol/adapter code and public configuration. That
> evidence covers specific recorded reads and transactions; it is not a general
> live-chain compatibility claim, and it is not a security audit. See
> [`SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) and
> [`docs/README.md`](README.md) for limits and document classification.

---

## Chain facts used by this build

| Fact | Value | Source |
| --- | --- | --- |
| Chain name | Pharos Atlantic Testnet | `network.ts` |
| Chain ID | `688689` | `network.ts` |
| Native token symbol | `PHRS` | `network.ts` |
| Sponsored transaction type | `0x53` | `network.ts`, `protocol.ts` |
| RPC URL (configured, unused by default) | `https://atlantic.dplabs-internal.com` | `network.ts` |
| Explorer (configured) | `https://atlantic.pharosscan.xyz` | `network.ts` |

The RPC URL is configuration, not evidence. The default web build injects no
transport and makes no request to it.

---

## The `0x53` envelope: 14 fields

Decoding requires exactly 14 RLP fields, in this order
(`FIELD_INDEX` in `pharos-0x53/types.ts`):

| Index | Field | Meaning |
| --- | --- | --- |
| 0 | `chainId` | Chain the transaction is bound to. |
| 1 | `nonce` | Sender account nonce. |
| 2 | `maxPriorityFeePerGas` | Priority fee bound into the sender digest. |
| 3 | `maxFeePerGas` | Maximum total fee per gas. |
| 4 | `gasLimit` | Gas limit for the sponsored call. |
| 5 | `to` | Callee, or empty for a contract creation (unsupported, see below). |
| 6 | `value` | Native value transferred from the sender. |
| 7 | `data` | Call data. |
| 8 | `accessList` | Access list entries. |
| 9 | `payer` | Non-zero address funding gas from its vault. |
| 10 | `payerData` | 65-byte EOA authorization, or contract-specific opaque bytes. |
| 11 | `yParity` | Sender signature parity (`0` or `1`). |
| 12 | `r` | Sender signature `r`. |
| 13 | `s` | Sender signature `s`. |

Identity is recovered from the sender signature over the canonical sender digest.
`payerData` is interpreted by the payer's account kind: exactly 65 bytes when the
payer is an EOA; opaque, contract-defined data when the payer has code.

### Payer authorization asymmetry

The payer digest deliberately binds only:

```
chainId, sender, nonce, maxFeePerGas, maxPriorityFeePerGas, gasLimit
```

It does **not** bind `to`, `value`, `data`, `accessList`, `payer`, or
`payerData`. That asymmetry is by design: the payer bounds the money, the sender
bounds the action, and a different call requires a fresh sender signature. RAKSA
does not treat this narrow binding as a broader authorization than it is.

---

## Sponsor roles

Sponsor selection is explicit and is never defaulted. Using the wrong role for a
transaction produces `INCONCLUSIVE`, not a guessed attempt.

| Role | Address | Intended use |
| --- | --- | --- |
| `faucet` | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` | Step 1 warmup only. |
| `challenge` | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` | Step 2 quota exercises; per-sender budget; sponsors the reference app. |
| `targeted` | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` | Step 3 participant apps. **No read path is implemented**, so it is `INCONCLUSIVE`. |

`ChallengeSponsor` is allowed to sponsor one target:

```
referenceApp = 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983
```

The sponsor-registry handles recorded in configuration are:

```
proxy          0x6971878d08a820dcd2ac83a879752788ade4f6c5
implementation 0x9a68e7edab08168e5f9cdd943d4290b1ad4af21a
```

Registry access was blocked during discovery and is not exercised by this build.

---

## Read-only sponsor surface

The pipeline reads only these `ChallengeSponsor` views, using selectors pinned in
`sponsor-intelligence.ts`:

| Function | Selector | Used for |
| --- | --- | --- |
| `paused()` | `0x5c975abb` | Definitive pause check. |
| `allowedTarget()` | `0x73a8c682` | Configured target. |
| `allowedSelector()` | `0xe0615b01` | Configured selector. |
| `maxGasLimitPerTx()` | `0xac42f2d4` | Per-transaction gas ceiling. |
| `vaultStatus(address)` | `0x24a8166e` | Locked balance and **on-chain gas-price cap**. |
| `granted(address)` | `0x85aa6e09` | Sender grant flag. |
| `remainingBudgetWei(address)` | `0x41c354d9` | Per-sender remaining budget. |
| `checkPayment(...)` | `0xba6e0dc6` | Preview of the sponsor's decision (the authoritative per-call answer). |
| `willPay(...)` | `0x1e0cf379` | **Never called.** It reserves quota. |

The gas-price cap in `vaultStatus` is authoritative and is compared against
`maxFeePerGas`. A transaction above it is rejected before inclusion, so RAKSA
reports `REJECTED` (`SPONSOR_GAS_PRICE_CAP_EXCEEDED`) rather than approving a
transaction the node would discard. An unreadable cap is `INCONCLUSIVE`.

---

## What is not authoritatively defined

RAKSA refuses to invent protocol facts. Two conditions have no authoritative
source in the pinned material:

1. **Sender activation.** No read method in the pinned sources answers "is this
   sender activated?". RAKSA reports a non-blocking `UNKNOWN` observation and
   names the missing capability. `ACTIVE`/`INACTIVE` are not claimed.
2. **Vault watermark.** No threshold is defined. RAKSA reports the observed
   locked balance and returns `UNKNOWN` rather than comparing against a made-up
   number. The authoritative per-call answer remains the sponsor's
   `checkPayment`.

Other deliberate limits:

- **Contract creation** (`to` empty) is refused as unsupported: there is no
  callee to estimate or simulate.
- **Simulation** uses `eth_call` only; `eth_simulateV1` and `debug_traceCall`
  are not used.
- **Gas safety margin** defaults to 2,000 bps (20%) — the documented sizing
  rule from the official starter kit (`ceil(eth_estimateGas * 1.20)`) and the
  Pharos Gas Model example. A caller may pass `safetyMarginBps`; it is clamped
  to `0..10_000` and echoed into evidence. Passing `0` disables the margin
  explicitly and the evidence says so. The threshold above which RAKSA warns
  about gas-limit bloat (2× the sizing target) is a **RAKSA internal policy**,
  not a Pharos limit; no official Pharos source specifies a maximum gas limit.

---

## Verification status

| Claim | Verified locally | Verified live |
| --- | --- | --- |
| Envelope decode / canonical round-trip | yes | no |
| Sender recovery | yes | no |
| Payer authorization (EOA and delegation) | yes | no |
| Sponsor read ABI selectors | yes (pinned) | **yes** — read against Atlantic (`evidence/final/`, `evidence/kit-v0.20.0/`) |
| Gas-price cap enforcement | yes | **yes** — sponsor state read live; cap compared locally |
| Simulation semantics | yes (via `eth_call`) | **yes** — recorded live `eth_call`/`eth_estimateGas` at pinned blocks |
| Real RPC behaviour | n/a (offline) | **yes** — read-only, at stated blocks ([`evidence/final/`](../evidence/final/)) |

Live verification here means: the recorded reads and the four recorded
transactions were checked against Atlantic, at the block heights named in the
evidence. It does not mean every code path has been exercised live, and it is
not a security audit. Any statement that RAKSA is "live-verified" or
"production-ready" would be false for this revision.
