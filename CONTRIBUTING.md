# Contributing to RAKSA

RAKSA is a correctness-first preflight tool. The most important rule is not style
or speed: **never let an uncertain answer look certain.**

---

## Non-negotiable invariants

A change must not introduce any of the following. A review should reject it
outright.

1. **No fail-open.** Missing, malformed, unsupported, or unreadable input yields
   `INCONCLUSIVE`, never `APPROVED`.
2. **No partial success.** Passing checks never compensate for an unavailable
   mandatory check.
3. **No fabricated success.** No hardcoded, mocked, or synthesized result may be
   presented as a real decision. Tests may use fakes; the product may not.
4. **No invented protocol facts.** Do not invent RPC methods, contract
   selectors, storage layouts, activation rules, watermark thresholds, gas
   margins, or payer requirements. If the authoritative source does not define
   it, fail closed and document the limitation.
5. **No identity from the caller.** Sender and payer identity must come from
   signatures over the exact bytes, never from an input field.
6. **No write paths in a preflight.** No `willPay`, no
   `eth_sendRawTransaction`, no broadcast, no deploy, no signing during preflight.
   The browser's wallet connection is read-only (account, chain ID and balance
   reads only) and never requests a signature or exposes key material.
7. **No test weakening.** Do not skip, delete, loosen, or rename a test to make a
   change pass. Add a regression test for every fixed defect.
8. **No dependency churn** without explicit project-owner approval.

---

## Build

```bash
npm install        # dependencies are already declared and pinned
npm run build      # tsc -> dist/
npm run lint       # tsc --noEmit
```

Dependencies must not be changed without explicit project-owner approval.

### There is no test suite in this revision

R20.1 removed all 56 `src/**/*.test.ts` suites together with the `test` script
in `package.json`, so `npm test` no longer exists. If you add behaviour, add
tests back with it: create `src/**/*.test.ts`, add a `test` script that names
the compiled entry points explicitly, and register any further suite by
side-effect import from a single aggregating file so it cannot be silently
skipped. The invariant below still applies to whatever suite exists.

### Full regression run

There is nothing to run on this tree. When a suite is restored, the exact
command and its measured counts belong in
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Reproduction Commands", and the
counts currently printed there are withdrawn rather than stale.

---

## Where logic belongs

- `src/application/preflight/unified.ts` is the **authoritative** pipeline. Only
  it may produce `APPROVED`. New mandatory checks go here.
- `src/application/preflight/service.ts` is the legacy R8 sponsor-readiness
  probe. It cannot see a signature, estimate gas, or simulate the target, so its
  best outcome is `INCONCLUSIVE`. Do not move unified logic into it.
- `src/application/read-only-rpc.ts` owns `READ_ONLY_METHODS`, the single
  allowlist of permitted RPC methods. Do not duplicate the list elsewhere.
- `src/application/challenge-sponsor-reader.ts` owns the read-only sponsor
  surface. A capability that needs an optional method must treat its absence as
  "unavailable" and fail closed.
- `src/web/` is transport only. It must contain no verification, policy, or
  verdict-formatting logic; it delegates to `sdk.ts` and `validation.ts`.

---

## Tests

No test suite is tracked in this revision (see §"There is no test suite in this
revision"). These rules apply to any suite you add back:

- Add a regression test for every fixed defect, named for the behaviour, with a
  comment explaining why the *specific* failure mattered.
- Add integration tests across the complete pipeline for new end-to-end paths.
- Keep a package-consumer test when adding or changing a public export, so the
  `exports` map is proven reachable from outside the source tree.
- Prefer deterministic fixtures. Do not count the same execution twice as
  "unique coverage".
- Fixtures must be generated offline from public test material. Never use a key
  that controls value, and never require network access to regenerate a fixture.

---

## Style

- ESM only (`"type": "module"`). No CommonJS `require()` in source.
- TypeScript `strict` is on; keep it clean under `tsc --noEmit`.
- Follow the surrounding module's structure and naming.
- Comments explain **why**, especially a security decision or a deliberate
  refusal. Do not restate what the code already says.
- Keep public exports curated. A deep import is not a supported API; the
  `exports` map is.
- If you add a root export, update the `exports` map and the pinned barrel
  surface test (if a suite exists) in the same change.

---

## Fixtures and secrets

- Never commit private keys, seeds, or live credentials.
- Never read, print, parse, or copy a local `.env`.
- Examples may use public test-only keys, clearly labelled, and must run offline.
- An example must not invent a live RPC endpoint or claim a live result. Prefer
  demonstrating the fail-closed path.

---

## Commits and review

There is no Git workflow enforced by tooling in this workspace. If you do use
version control, keep changes focused and describe the security property a change
preserves or restores. A change that makes a test pass by weakening the decision
model is not acceptable, regardless of how small the diff is.
