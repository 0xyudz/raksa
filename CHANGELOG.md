# Changelog

All notable changes to RAKSA are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
(added for readers' convenience; RAKSA is not a released package and no
versioning promise is made). Versions are `0.1.0` until the project owner
decides on a release and a license.

## [Unreleased] — R18.3 (post-R18.2 hardening)

### Added

- **Fee attribution in the Receipt Inspector and CLI `receipt`** — the receipt
  `payer` field is now explicitly documented and treated as *not* payment proof.
  A new `FeeBearer` (`SPONSOR` | `SENDER` | `MIXED_OR_UNEXPLAINED` |
  `UNVERIFIED`) is derived from the sender's balance delta across the receipt's
  block (`eth_getBalance` at `blockNumber − 1` and `blockNumber`), and a new
  `SponsorPaymentEvidence` (`SPONSOR_QUOTA_RESERVED` |
  `SPONSOR_PAYER_REPORTED_UNCONFIRMED` | `SENDER_PAID_NO_SPONSOR_EVIDENCE` |
  `CONFLICTING_EVIDENCE` | `UNVERIFIED`) separates a decoded `QuotaReserved`
  log from a mere node-reported `payer`. `GET /api/receipt` and
  `raksa receipt --json` both report `feeBearer`, `feeBearerDetail`,
  `sponsorPayment`, `sponsorPaymentDetail`, `senderBalance` and
  `quotaReservations`.
- **Target revert reason decoding** — `TARGET_SIMULATION` now decodes the
  node's revert payload into a readable reason: `Error(string)` message,
  `Panic(uint256)` code, or a known custom-error selector (e.g. `ZeroInput()`,
  `0xaf458c07`, the Challenge 02 vector). An unrecognised selector is reported
  as `UNRECOGNISED_CUSTOM_ERROR`; an empty payload is `NO_PAYLOAD`. The reason
  is never guessed.
- **Gas-limit bloat warning** — a *RAKSA internal policy* warning
  (`GAS_LIMIT_BLOAT_THRESHOLD_BPS = 20_000`, i.e. 2× the documented sizing
  target `ceil(estimate × 1.20)`). It is reported in the `GAS` evidence as
  `gasLimitBloat` (`NOT_ASSESSED` | `WITHIN_INTERNAL_THRESHOLD` | `BLOATED`)
  with `gasLimitMultipleBps`, `bloatThresholdBps` and
  `bloatThresholdProvenance: "RAKSA_INTERNAL_POLICY"`. It never changes the gas
  verdict and is **not** a Pharos protocol limit — no official Pharos source
  specifies a maximum gas limit.
- **CI workflow** — `.github/workflows/ci.yml` runs `npm ci`, `npm run lint`,
  `npm run build` and `npm test` on Node 20 and Node 24, plus the
  recorded-examples reproducibility check and `npm pack --dry-run`. No secrets,
  no network, no signing.
- **Cross-platform `npm run clean`** — `scripts/clean.mjs` uses `fs.rmSync`
  instead of `rm -rf`, so `npm run clean` works on Windows as well as POSIX
  shells. It removes only `dist/`.

### Changed

- **Documentation drift fixed for the gas safety margin default** — docs said
  the default margin was `0`; the code defaults to `ESTIMATE_SAFETY_MARGIN_BPS`
  (`2,000` bps = 20%), the documented sizing rule from the official starter kit.
  `docs/ARCHITECTURE.md`, `docs/PHAROS_ATLANTIC.md`, `docs/SDK_USAGE.md`,
  `public/docs-content.js`, the CLI `--help` text and the
  `runUnifiedPreflight` JSDoc now all state the real default. Historical
  recorded evidence (`public/recorded-examples.js`, `evidence/final/`) is
  unchanged: it records what that run actually did.
- **README corrected** — test counts (1,598 tests / 51 files), build-info
  revision (`R18.2`) and `liveNetworkVerified` prose now match the code.
- **`package.json` metadata** — added `packageManager` and a `files` array so
  `npm pack` ships `dist/`, `public/`, `docs/`, `examples/`, `evidence/` and the
  root documentation (not `src/`, not `reports/`).
- **License contradiction resolved without choosing a license** —
  `package.json` and the root entry of `package-lock.json` declared
  `"license": "MIT"` while `LICENSE` correctly said no license had been chosen
  and no MIT text existed. Both now declare `"license": "UNLICENSED"`. The
  project owner must still choose the license and copyright holder; see
  `LICENSE`.

### Fixed

- CLI `receipt` brought to parity with the web Receipt Inspector: the same
  balance-delta fee attribution and the same `analysis` fields.
- `README.md` no longer claims the `npm test` script runs only a subset; it
  side-loads every suite.

## [R18.2] — 2026-12-18

- Dashboard live preflight (`POST /api/preflight/live`, opt-in via
  `RAKSA_LIVE_PREFLIGHT=1`), read-only transport, no write method reachable.
- `--policy` file boundary: integer bounds above 2^53−1 are recovered exactly
  from the JSON text rather than rounded through a double.
- Simple Mode unsigned-draft assessment (`POST /api/preflight/draft`); a draft
  can never express an approval.

## [R18.1] — 2026-12-17

- Wallets A, B and C executed on Pharos Atlantic: three `0x53` transactions
  broadcast and receipt-verified (A and B `status 0x1`, C declined by the
  sponsor and included-reverted `status 0x0`).
- Challenge 02 vector verified on chain: `ReferenceApp.run(0)` reverts with
  `ZeroInput()` (`0xaf458c07`).

## [R18.0] — 2026-12-17

- One authoritative evaluation engine: CLI, dashboard and SDK all delegate to
  `runUnifiedPreflight` (parity pinned by `parity-r18.test.ts`).
- CLI subcommands `preflight`, `sign`, `submit`, `receipt`.

## [R15.1] — 2026-12-18

- Chain id canonicalized, single version source (`package.json` →
  `RAKSA_VERSION`), reproducible `public/recorded-examples.js` generated from
  tracked evidence, and readiness-claim corrections in the documentation.

## [R14.0] — 2026-12-17

- Release-candidate hardening; unified preflight pipeline (`raksa/preflight`),
  three-outcome semantics (`APPROVED` / `REJECTED` / `INCONCLUSIVE`),
  gas policy with the documented 20% sizing margin.

## Earlier revisions

The `R7`–`R13` revision history (protocol decoding, RLP, digests, signing,
recovery, policy adapter, guard suites) is documented in the source headers of
the corresponding `src/**` modules and in `docs/phase-2c/`.
