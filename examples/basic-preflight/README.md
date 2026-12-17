# Basic preflight example

An offline, runnable demonstration of the two most important properties:

1. **Identity comes from the bytes.** `verifySenderFromEnvelope` recovers the
   sender from the signature without any network access.
2. **No transport means no approval.** The authoritative pipeline is given a
   transport that fails every read. It returns `INCONCLUSIVE`, not `APPROVED`.

That second point is the whole design: an unavailable mandatory check must never
be promoted to an approval.

## Run

From the repository root:

```bash
npm run build
node examples/basic-preflight/index.mjs
```

This uses the package's self-referencing exports (`raksa`, `raksa/preflight`,
`raksa/pharos-0x53`), so no separate install is needed inside this repository.
A downstream consumer would install the package and use the same specifiers.

## Expected output (shape)

```
1. Verifying the envelope offline...
   sender: 0x19e7...
   hash  : 0x...
   target: 0x8c8b...

2. Running the authoritative preflight without a transport...
   outcome   : INCONCLUSIVE
   reasonCode: SNAPSHOT_UNAVAILABLE
   - ENVELOPE_DECODE      PASS
   - SENDER_SIGNATURE     PASS
   - PAYER_AUTHORIZATION  PASS
   - POLICY               PASS
   - CHAIN_IDENTITY       PASS
   - SPONSOR_ROLE         PASS
   - SNAPSHOT             UNAVAILABLE

Correct: with no chain transport the pipeline cannot decide, so it is INCONCLUSIVE.
```

The exact hash and later checks depend on the fixed fixture and pipeline
revision, but the outcome must be `INCONCLUSIVE`, and the example exits non-zero
if it is ever `APPROVED`.

## What this example does not do

- It does not call a live RPC endpoint.
- It does not sign anything.
- It does not broadcast or submit anything.
- It does not use a private key. The fixture was generated offline from public
  test-only keys and controls no value.
