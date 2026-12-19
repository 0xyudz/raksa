# Changelog

All notable changes to RAKSA are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
(added for readers' convenience; RAKSA is not a released package and no
versioning promise is made). Versions are `0.1.0` until the project owner
decides on a release and a license.

## [Unreleased] — R18.9 (public release-candidate audit and documentation hardening)

Repository publication review. No protocol, API, CLI, SDK or evidence behaviour
changed; `BUILD_INFO.revision` stays `R18.3`.

### Fixed

- **`.gitattributes` enforces LF checkout (`* text=auto eol=lf`)** — Windows
  checkouts previously converted tracked text to CRLF, breaking exact-byte
  documentation and recorded-example tests in a clean install. No test was
  modified.
- **Tracked documentation no longer points at gitignored `reports/` paths as a
  source of truth** — `README.md`, `SECURITY.md`, `CONTRIBUTING.md`,
  `docs/PHAROS_ATLANTIC.md`, `public/app.js` evidence labels and the header of
  `public/recorded-examples.js` (plus its generator) now cite tracked files
  under `evidence/`, `docs/` or `SUBMISSION_PROOF.md`. Historical documents keep
  local `reports/` paths only with an explicit historical banner.
- **Documentation classification and map** — added `docs/README.md`
  distinguishing current reference documents from retained historical records;
  unclassified discovery/phase archives received historical banners instead of
  deletion. Stale status, test-count and tracked-file figures were corrected in
  current reference documents, while historical counts remain labelled as
  historical snapshots.
- **Local design notes remain excluded** — `.gitignore` now names `DESIGN.md`
  explicitly; it stays untracked and is never committed.

## [Unreleased] — R18.4.2 (Analytics explorer links; UI + tests)

The Analytics page now links every recorded external broadcast to PharosScan
directly in the application, not only in Markdown. No transaction was signed,
broadcast or re-verified; no evidence file changed; `BUILD_INFO.revision` stays
`R18.3` because the capability set did not change.

### Added

- **`View on PharosScan ↗` links in the Analytics UI** — the "Recorded external
  broadcasts" table in `public/app.js` gained an **Explorer** column. Each of the
  four historical records (A, B, C, Challenge 02) renders a safe external anchor
  (`target="_blank"`, `rel="noopener noreferrer"`) labelled exactly
  `View on PharosScan ↗`.
- **Derived URLs, no second transaction list** — `explorerTxUrl()` builds
  `https://<configured explorer>/tx/<hash>` from the record's own
  `transactionHash` and `network.explorerUrl` as served by `GET /api/config`.
  `public/app.js` carries no explorer host and no hard-coded transaction list;
  the four hashes remain sourced solely from the generated
  `public/recorded-examples.js` asset.
- **Fail-closed link generation** — a missing, empty, short, non-hex or
  non-string hash yields no anchor; a non-https or malformed configured explorer
  also yields no anchor. Read-only preview decisions have no hash and therefore
  never receive a link.
- **`src/web/analytics-explorer-links.test.ts`** — 13 tests (`EX-1`…`EX-13`)
  covering URL derivation for all four records, exact hash preservation, Atlantic
  network selection plus a swapped-explorer proof of derivation, no link for
  preview-only or invalid records, safe link attributes, preserved table content,
  and layout safety for the 66-character hash. Registered by side effect in
  `src/index.test.ts` (the frozen `package.json` test script cannot name it).
- **Layout** — `.ext-link` keeps the button inside its cell (`max-width: 100%`);
  the hash keeps its existing `.break` cell and the table its scrollable
  `.table-wrap`, so nothing overflows at 390 px or 1440 px.

### Verified

- Real headless Chrome against `http://127.0.0.1:4173/#/analytics`: 4 anchors,
  each with the exact `https://atlantic.pharosscan.xyz/tx/<hash>` target, exact
  label, and `noopener noreferrer`; zero links in the recorded preflight-decision
  table; no horizontal document overflow at 390/768/1440 px.
- All four explorer URLs return HTTP 200 (PharosScan is still an SPA shell; route
  reachability is not treated as rendered-content verification).

## [Unreleased] — R18.4 (final submission readiness; documentation only)

No code, protocol, API or evidence changed in R18.4. `BUILD_INFO.revision`
stays `R18.3` because the capability set did not change.

### Added

- **PharosScan links on every transaction table** — `SUBMISSION_PROOF.md` now
  carries a dedicated `PharosScan` column on both transaction tables (A, B, C
  and Challenge 02), plus a table of full hashes and exact
  `https://atlantic.pharosscan.xyz/tx/<hash>` URLs. Links were also added to
  `README.md`, `FINAL_SUMMARY.md`, `EXECUTION_GUIDE.md`,
  `ORGANIZER_UNBLOCKING_CHECKLIST.md`, `QUICK_START.md` and
  `GAP_ANALYSIS_RESOLUTION.md`.
- **Honest explorer-verification statement** — all four `/tx/<hash>` routes
  return HTTP 200, but PharosScan is a client-rendered SPA returning the same
  22,171-byte shell for every hash and exposing no public API. Transaction facts
  are verified against the chain (receipt + two `eth_getBalance` reads per
  transaction), not against rendered HTML. A constructed URL is not treated as
  verification.
- **Submission evidence requirements reconciled** against the Step 2 guide's
  "What to submit" (verbatim) and the kit README's boundary rule (verbatim):
  two boundaries, at least one on-chain, the other a reproducible preflight
  decision, plus one successful B control that does not count as a boundary.
  The landing page's broader track wording is noted as non-authoritative.
- **Boundary roles stated explicitly** — Boundary 1 is the Challenge 02
  on-chain revert; Boundary 2 is the Challenge 01 read-only sponsor preview
  (no receipt, no hash, no explorer link); B is the control, not a boundary;
  A and C are supporting on-chain evidence.
- **Kit invariants `directChargedToSender` / `directBudgetUntouched`
  disclosed** — what each is intended to prove (a direct self-paid `0x02`
  `willPay` call charged to the sender and leaving quota untouched), what the
  existing evidence does and does not support, the exact missing transaction,
  and why the kit's `allPassed` conjunction cannot be reported true. They are
  starter-kit extras, not part of the official Track 2 minimum. No kit
  assertion was weakened.
- **Public artifact tracking table** — every essential submission artifact's
  path, tracked status and release-safety. `reports/` is gitignored and nothing
  a reviewer needs lives only there.
- **Reproduction instructions verified** — Node `>= 20.0.0`; offline build/test
  commands; the exact CLI `preflight` invocation with a recorded envelope
  (reproduced: exit 0, `APPROVED` / `ALL_CHECKS_PASSED`, 12 checks) with an
  explicit statement of what it proves and does not prove; read-only `receipt`
  re-verification; the RPC endpoint named; the kit workflow's private-credential
  limitation stated.
- **Owner-decision note for the license** — current `UNLICENSED` status, its
  practical consequences, the decision the owner must make, and that the
  submission can proceed as-is. No license was chosen.
- **Hosted deployment statement** — the supported operating model (local CLI,
  SDK, loopback dashboard) and the controls a hosted multi-user service would
  require. Hosted deployment stays deferred and unclaimed.
- **A3–A10 wallet scenario status** — every scenario recorded `NOT VERIFIED`
  against a real browser wallet, with the read-only method list
  (`eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_getBalance`,
  `wallet_revokePermissions`) and the note that mock-provider tests are not
  real-wallet evidence. Not required by the challenge.
- **ReferenceApp address discrepancy resolved** — a reporting typo only
  (`0x8C8b92385…` appeared nowhere; the official
  `0x8C8bd92385A2945b1C9Dc3E6E33b4b24E09c0983` appears in 62 tracked files). No
  configuration change, no historical evidence modified.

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
