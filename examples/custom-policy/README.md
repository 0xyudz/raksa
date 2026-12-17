# Custom policy example

A runnable, offline demonstration of declarative policy construction and local
enforcement.

It builds two policies that each violate one mandatory rule:

- **Policy A** allowlists the right sender but the *wrong target*.
- **Policy B** allowlists the right target but the *wrong sender*.

Both must produce a definitive `REJECTED`, and both must do so **before any chain
read**. The example counts RPC calls and fails if the transport is touched.

## Run

From the repository root:

```bash
npm run build
node examples/custom-policy/index.mjs
```

## Expected output (shape)

```
Policy A — target not allowlisted
  outcome   : REJECTED
  reasonCode: POLICY_REJECTED
  POLICY    : FAIL | POLICY_REJECTED
  detail    : ...

Policy B — sender not allowlisted
  outcome   : REJECTED
  reasonCode: POLICY_REJECTED
  POLICY    : FAIL | POLICY_REJECTED
  detail    : ...

Chain reads performed: 0

Correct: both violations are definitive and decided locally.
```

## Why this matters

A policy violation is a **definitive** answer, not an inconclusive one, and it
does not require the network. That means a caller can reject unwanted
transactions cheaply and with certainty, without exposing a transport or spending
RPC quota.

Rules are mandatory by default. An advisory rule does not block approval; use
that only when you genuinely want a warning rather than enforcement.

## What this example does not do

- No live RPC, no signing, no broadcast, no wallet.
- No private key. The fixture is public test material.
