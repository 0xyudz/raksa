# Preflight decisions

This is the reference for how `runUnifiedPreflight` decides, and what every
machine-readable code means.

A caller should branch on `outcome` first and `reasonCode` second. Neither is
free text.

---

## The three outcomes

| Outcome | Definition | Consumer action |
| --- | --- | --- |
| `APPROVED` | Every mandatory check ran and passed against one consistent block. | May proceed to a separate, explicitly authorized submission workflow. Approval is still not inclusion. |
| `REJECTED` | A mandatory condition was **verified to fail** for these exact bytes. | Do not retry unchanged. Change the input or abandon. |
| `INCONCLUSIVE` | A mandatory condition could not be evaluated: missing, unsupported, unavailable, or unverifiable. | Retry later, supply the missing capability, or stop. **Never treat as a refusal. Never promote to an approval.** |

There is no fourth outcome and no partial approval. Eleven passing checks do not
offset one unavailable mandatory check.

---

## Check statuses

Each `CheckResult` carries a `status`:

| Status | Meaning |
| --- | --- |
| `PASS` | The check ran and the condition holds. |
| `FAIL` | The check ran and the condition is definitively violated. |
| `UNAVAILABLE` | The check could not be performed (method absent, transport failure, malformed response, unsupported input). |
| `DELEGATED` | The condition is enforced on-chain, and the check names the on-chain check that must pass via `delegatedTo`. |

A `DELEGATED` result is admissible only when the named check is present **and**
`PASS`. A delegation to a check that did not run, or that failed, does not
approve.

A check that was never reached is simply **absent** from `checks`. There is no
`SKIPPED` status, because a synthetic skip would imply a decision that was never
attempted.

---

## Order of checks on the approval path

```
ENVELOPE_DECODE
SENDER_SIGNATURE
PAYER_AUTHORIZATION
POLICY
CHAIN_IDENTITY
SPONSOR_ROLE
SNAPSHOT
SPONSOR_STATE
SENDER_ACTIVATION     (non-blocking; always UNKNOWN today)
GAS
TARGET_SIMULATION
SPONSOR_PREVIEW
```

`checks` is never reordered. It ends at the check that decided the outcome, or at
`SPONSOR_PREVIEW` for an approval.

---

## Reason codes

### APPROVED

| Code | Meaning |
| --- | --- |
| `ALL_CHECKS_PASSED` | The only code that maps to `APPROVED`, and the only path that produces it. |

### REJECTED (a mandatory condition was verified to fail)

| Code | Meaning |
| --- | --- |
| `ENVELOPE_INVALID` | The envelope is malformed, non-canonical, structurally or cryptographically invalid. |
| `PAYER_AUTHORIZATION_FAILED` | The payer signature recovered to a different address than the envelope named. |
| `POLICY_REJECTED` | The verified transaction violates a mandatory policy rule. |
| `CHAIN_MISMATCH` | The envelope's chain does not match the caller's `chainId`. |
| `SPONSOR_ROLE_INVALID` | The supplied sponsor address does not match the requested role. |
| `SPONSOR_DECLINED` | The sponsor's on-chain state definitively refuses this call (for example, paused). |
| `SPONSOR_GAS_PRICE_CAP_EXCEEDED` | `maxFeePerGas` is above the sponsor vault's authoritative on-chain cap; the node would discard the transaction before inclusion. |
| `GAS_INSUFFICIENT` | The gas limit or available margin is verified insufficient. |
| `SIMULATION_REVERTED` | Simulating the exact signed call at the pinned block reverted. |

### INCONCLUSIVE (a mandatory condition could not be evaluated)

| Code | Meaning |
| --- | --- |
| `ENVELOPE_INDETERMINATE` | Decode or verification could not be attempted (unsupported type, internal throw). |
| `PAYER_AUTHORIZATION_INDETERMINATE` | The payer authorization could not be checked (malformed signature, library failure, or a 65-byte value that is not a valid signature and is therefore **not** delegation). |
| `POLICY_INDETERMINATE` | A mandatory rule could not be evaluated against the transaction (for example, a target rule against a deployment). |
| `POLICY_EVALUATION_ERROR` | The policy engine threw. |
| `SNAPSHOT_UNAVAILABLE` | No single consistent block could be pinned, so no state was observed. |
| `CONTRACT_CREATION_UNSUPPORTED` | The transaction is a deployment; there is no callee to estimate or simulate. |
| `SPONSOR_ROLE_UNSUPPORTED` | The role exists but this pipeline has no read path for it (for example, `targeted`). |
| `SPONSOR_STATE_UNAVAILABLE` | Sponsor state or its gas-price cap could not be read. |
| `SPONSOR_PREVIEW_UNAVAILABLE` | The `checkPayment` preview is absent, unreadable, or returns an unrecognised decision index. |
| `GAS_UNVERIFIABLE` | A gas estimate could not be obtained or parsed. |
| `SIMULATION_UNVERIFIABLE` | Simulation could not be performed (transport failure, missing method, timeout). |

---

## Important distinctions

### A revert is not a decline

The sponsor's views contain no `revert` for a policy outcome; they return an
enum. A revert therefore indicates something outside policy logic (wrong address,
pruned block, node limit). It is reported as `UNAVAILABLE`/`INCONCLUSIVE`, never
as `SPONSOR_DECLINED`.

### A target revert is reported with a decoded reason

When `TARGET_SIMULATION` reverts, the node's revert payload is decoded so the
operator can read *why*: an `Error(string)` message, a `Panic(uint256)` code
with its meaning, or a known custom-error selector (`ZeroInput()` `0xaf458c07`,
`NotOwner()` `0x30cd7471`, `NotOperator()` `0x7c214f04`, `ZeroAddress()`
`0xd92e233d`, `InvalidConfig()` `0x35be3ac8`, `TransferFailed()` `0x90b8ec18`).
An unrecognised selector is reported as `UNRECOGNISED_CUSTOM_ERROR` with the
selector, never guessed at; an empty payload is `NO_PAYLOAD`, never an invented
reason. This is a pre-send signal — it does not prove the transaction would
fail on chain, and a successful simulation does not prove it would succeed.

### An oversized gas limit is a warning, not a protocol limit

No official Pharos source specifies a maximum gas limit. RAKSA flags a requested
limit above 2× the documented sizing target (`ceil(estimate × 1.20)`) as
`BLOATED`, with `bloatThresholdProvenance: "RAKSA_INTERNAL_POLICY"`. The gas
check's verdict is unchanged — the flag exists so an operator can see the
over-reservation (`ChallengeSponsor` reserves `gasLimit × maxFeePerGas` upfront)
before broadcasting.

### An unreadable value is not a pass

An unreadable cap, budget, or preview never defaults to "fine". The legacy gas
cap lesson is encoded directly: the sponsor's gas-price cap is mandatory, and if
it cannot be read the outcome is `INCONCLUSIVE`. A transaction the node would
discard must never be approved.

### A 65-byte value is not automatically delegation

`payerData` of exactly 65 bytes with empty payer code is an EOA signature. If
those 65 bytes are not a valid signature, the result is
`PAYER_AUTHORIZATION_INDETERMINATE`, not a delegation and not an approval.

### Contract creation has no callee

Estimating or simulating a deployment against a substituted address would
evaluate a different call than the one signed. RAKSA refuses:
`CONTRACT_CREATION_UNSUPPORTED`, `INCONCLUSIVE`. With a policy that constrains
the target, the pipeline stops earlier at `POLICY`/`POLICY_INDETERMINATE`; both
paths are `INCONCLUSIVE` and never `APPROVED`.

---

## Guarantees attached to every result

```ts
{
  senderSignatureVerified: true,
  evidenceBoundToTransaction: true,
  signed: false,
  broadcast: false,
  willPayInvoked: false,
  guaranteesInclusion: false,
  stateMayChangeAfterPreflight: true,
}
```

These are stated explicitly so a consumer never has to infer them. They are
properties of the pipeline, not promises about the chain.

---

## The legacy probe

`runPreflight` (in `service.ts`) is retained for sponsor-readiness checks. It
operates on a caller-described request and never sees a signature, estimates gas,
or simulates the target. Its best outcome is `INCONCLUSIVE`, via
`SPONSOR_READY_UNVERIFIED`.

`SPONSOR_APPROVED` still exists in its reason-code type for backward
compatibility, but it is unreachable. Only `runUnifiedPreflight` can approve.
