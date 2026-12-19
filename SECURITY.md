# Security Policy

RAKSA is a local preflight tool for Pharos Atlantic sponsored transactions
(type `0x53`). This document states the threat model, the guarantees the code
enforces, and the limitations you must not mistake for guarantees.

It does not claim that the product is production-ready. Live read-only
validation against Pharos Atlantic has been performed and is recorded in
[`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md), [`evidence/final/`](evidence/final/)
and [`evidence/kit-v0.20.0/`](evidence/kit-v0.20.0/); that is not a security
audit. See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) §"Not claimed".

---

## Reporting a vulnerability

Please report security issues **privately** to the project owner through the
owner's established private channel. Do not open a public issue, and do not
include key material, seeds, or live credentials in any report.

If you are unsure whether something is a vulnerability, report it privately and
describe the behaviour you observed. Include the repository revision (currently
`R20.1`; `BUILD_INFO.revision` is `R18.3`), the exact input shape (redact
secrets), and whether any network access occurred.

---

## Threat model

RAKSA treats three things as untrusted:

1. **Envelope bytes.** A signed `0x53` transaction is attacker-controlled input.
   It is decoded with bounded RLP (depth/item limits), statically validated,
   canonically re-encoded, and re-hashed before any field is believed.
2. **RPC responses.** A read-only transport can return malformed, reverted, or
   forged data. Every decode is validated; an unreadable or inconsistent answer
   becomes `INCONCLUSIVE`, never a pass.
3. **Caller input.** The API never accepts a `sender`, `payer`, `verified`, or
   `approved` field. Identity is recovered from the signature. A plain-JS caller
   passing a hostile object (for example a throwing getter) receives a typed
   decision, not an exception that a caller might mishandle.

Policies and sponsor addresses are treated as configuration: the caller is
responsible for supplying the intended policy and role, and the pipeline records
which one it used.

---

## Enforced guarantees

These are properties of the code. R20.1 removed the automated test suite, so
none of them is currently machine-checked by a tracked test; they remain design
invariants enforced by the implementation, not test results.

- **Fail closed.** A missing, unsupported, unreadable, or unverifiable mandatory
  condition yields `INCONCLUSIVE`. It is never treated as a refusal and never
  promoted to an approval.
- **No partial success.** Eleven passing checks do not compensate for one
  unavailable mandatory check.
- **Signature-derived identity.** Sender identity comes only from ECDSA recovery
  over the canonical envelope digest.
- **Canonical round-trip.** A non-canonical encoding is rejected before
  recovery.
- **Single authoritative read allowlist.** `READ_ONLY_METHODS` is the one policy
  for permitted RPC methods. No write method is reachable.
- **No `willPay`.** The quota-reserving `willPay` call is never made by a
  preflight.
- **No signing during preflight.** `runUnifiedPreflight` produces guarantees
  `signed: false`, `broadcast: false`, `willPayInvoked: false`,
  `guaranteesInclusion: false`.
- **No body logging.** The web access log records method, path, status, duration,
  and client only. Envelope bytes are never logged.
- **Bounded inputs.** Request bodies are capped and read with a running limit;
  RLP depth and item counts are bounded; concurrency and per-client request rates
  are bounded.

---

## Deliberate limitations

These are known and documented rather than hidden:

- **Live validation is available but opt-in.** The live path
  (`POST /api/preflight/live`) is off unless `RAKSA_LIVE_PREFLIGHT=1`, and it
  issues only the 9 allowlisted read methods. `BUILD_INFO.liveNetworkVerified`
  is now `true` because the live path was exercised against the real Atlantic
  endpoint and four recorded `0x53` transactions were broadcast and
  receipt-verified: A and B were sponsored successes, C was declined and the
  sender paid, and Challenge 02 (Boundary 1) was included and reverted with the
  sponsor paying. See [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) and
  [`evidence/final/`](evidence/final/). That flag states verification, not
  safety.
- **Sender activation is `UNKNOWN`.** No authoritative activation method exists
  in the pinned sources. It is reported as a non-blocking `UNKNOWN`
  observation; it is not silently assumed active.
- **Vault watermark is `UNKNOWN`.** No authoritative threshold exists in the
  pinned sources. The observed locked balance is reported, but no invented
  threshold is applied. The authoritative per-call answer is the sponsor's
  `checkPayment` preview.
- **Gas safety margin defaults to 2,000 bps (20%).** It is the documented sizing
  rule from the official starter kit (`ceil(eth_estimateGas × 1.20)`). A caller
  may pass `safetyMarginBps` (clamped to `0..10_000` and echoed into evidence);
  passing `0` disables the margin explicitly.
- **Simulation uses `eth_call` only.** `eth_simulateV1` and `debug_traceCall` are
  deliberately not used.
- **Contract creation is unsupported.** A deployment has no callee to estimate
  or simulate; it is refused rather than approximated.
- **FaucetSponsor and TargetedSponsor are unsupported.** Requesting either role
  yields `INCONCLUSIVE` / `SPONSOR_ROLE_UNSUPPORTED`, not a fabricated read path.
- **Submission is not reachable from a preflight.** `submitVerifiedEnvelope` without
  an injected transport returns `SUBMISSION_DISABLED`; the SDK never constructs one.
  A real write transport exists only behind the separate CLI `submit` command,
  which requires an explicit `--broadcast` flag and cannot sign.

---

## Secrets and key material

- The repository must never contain private keys, seeds, or live credentials.
- The `.env` file is local and must not be committed, printed, or parsed by
  tooling. This build treats it as out of scope.
- Examples and fixtures use **public, test-only keys** that control no value.
  They are labelled as such where they appear.
- Preflight never needs a key. If a workflow asks you for one, it is not a
  preflight.

---

## Web application posture

The bundled dashboard (`src/web/`) is a local developer tool:

- It binds to loopback only. A non-loopback bind is refused unless the operator
  sets `RAKSA_ALLOW_REMOTE=1`.
- It bundles no transport. The offline path (`POST /api/preflight`) has no
  transport at all and performs zero network I/O.
- The live path (`POST /api/preflight/live`) is **opt-in** (`RAKSA_LIVE_PREFLIGHT=1`
  or `livePreflight: true` when embedding) and is handed a read-only transport.
  When it is disabled, the route answers 404 with the same body as an unknown path
  and constructs no transport. It can reach no write method.
- It enforces a request-body cap, a per-client rate limit, a concurrency bound,
  and transport timeouts.
- It sets restrictive security headers and a content-security policy that allows
  no external origins.
- Errors are returned as a generic `INTERNAL_ERROR`; no stack trace or envelope
  content is sent to the browser.
- Responses carry `Cache-Control: no-store`.

Exposing this server to a network is not supported by default and moves it out of
its stated threat model.
