# Changelog

All notable changes to RAKSA are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
(added for readers' convenience; RAKSA is not a released package and no
versioning promise is made). Versions are `0.1.0` until the project owner
decides on a release and a license.

## [Unreleased] - documentation: console screenshots and final submission docs

Documentation-only follow-up to the submission documentation commit. No source,
API, SDK, cryptographic, wallet or evidence change.

### Added

- **`docs/screenshots/`** - three local captures of the console running from
  this checkout on a loopback-only server (`http://127.0.0.1:4173`, live
  preflight disabled): `dashboard.png`, `preflight-check.png`,
  `transaction-studio.png`. They are documentation aids, not chain evidence and
  not a hosted deployment.
- **`README.md` §2** - a "Console screenshots (local capture)" subsection with
  the three images and a caption stating the captures are local, loopback-only,
  and that the wallet shown is a read-only browser-extension connection.

### Changed

- **Counts reconciled after the three files were added:** tracked files
  `162 -> 165`, `npm pack --dry-run` `430 -> 433` entries, packed `docs/`
  `5 -> 8` files. Updated in `SUBMISSION_PROOF.md` and `REVIEWER_GUIDE.md`; the
  historical R20.1 figures in `REVIEWER_GUIDE.md` are kept and labelled
  historical.

## [Unreleased] — R20.1 (remove the remaining non-deployed markdown and the test suites)

The owner approved removing the six banner-labelled root historical guides and
all 56 `src/**/*.test.ts` suites, so the public repository carries only the
documents the submission needs and the code the product ships. No protocol, CLI,
web or evidence behaviour changed; `BUILD_INFO.revision` stays `R18.3` and the
`exports` map is unchanged.

### Removed

- **Six root historical guides** (58.9 KB, 1,126 lines) — `EXECUTION_GUIDE.md`,
  `QUICK_START.md`, `ORGANIZER_UNBLOCKING_CHECKLIST.md`,
  `GAP_ANALYSIS_RESOLUTION.md`, `FINAL_SUMMARY.md`, `PHASE_2A_SUMMARY.md`. They
  were banner-labelled historical records, never served by the web console and
  read by no surviving document. `EXECUTION_GUIDE.md` was also the only one of
  the six listed in `package.json` `files`. Content remains in git history.
- **56 test suites** — every `src/**/*.test.ts` (1.62 MB). These were already
  absent from the npm tarball (`files` negated `!dist/**/*.test.*`) and were
  never served by the web console, so nothing deployed changed.

### Changed

- **`package.json`** — `EXECUTION_GUIDE.md` dropped from `files`; the frozen
  `test` script removed because it named eleven `dist/*.test.js` entry points
  that no longer exist. The `!dist/**/*.test.*` negation is kept as a guard in
  case a suite is added again. `exports`, `license` (`UNLICENSED`), `main`,
  `types` and every other script are unchanged.
- **`README.md`** — the two dangling links (`EXECUTION_GUIDE.md`,
  `ORGANIZER_UNBLOCKING_CHECKLIST.md`) now point at `docs/SDK_USAGE.md` §5–§6 and
  `SUBMISSION_PROOF.md` §"Boundary 2".
- **`docs/README.md`** — the historical-records section now records both
  removals (R20.0 trees, R20.1 root guides) instead of listing files that are
  gone.
- **`SUBMISSION_PROOF.md`** — the Challenge 01 blocker now cites the tracked
  `evidence/kit-v0.20.0/missing-evidence-and-costs.json` rather than the removed
  checklist. Every evidence figure, transaction hash and boundary statement is
  unchanged.
- **`public/app.js`** — one console table cell cited `FINAL_SUMMARY.md`; it now
  cites `evidence/final/`, which is where those three hashes are tracked.
- **`.github/workflows/ci.yml`** — the `npm test` step removed with the suites;
  the workflow still runs `npm ci`, `npm run lint`, `npm run build`, the
  recorded-examples check and `npm pack --dry-run`.
- **`REVIEWER_GUIDE.md`** — §1 is build-only, §6 records the 430-entry pack, §7
  drops the regression-suite row, and §9 is the R20.1 gate with an explicit
  "no `npm test` row" note. The withdrawn broadcast-boundary assertions
  (`CLOSE-1…5`, `BCAST-1…4`, `SMOKE-1`) are recorded as no longer
  machine-checked.
- **`CONTRIBUTING.md`** — new §"There is no test suite in this revision"; the
  test-registration instructions are now conditional on a suite being restored.
- **`public/docs-content.js`** — the web Documentation articles dropped every
  `npm test` command, the `index.test.ts` layout line, the test-suite summary
  wording and the "regression tests" certification line.
- **Comment-only edits** — `docs/SDK_USAGE.md`, `src/web/config.ts`,
  `scripts/build-recorded-examples.mjs`, `src/application/preflight/index.ts`
  and `src/application/pharos-0x53/r12-3a-reference.ts` cited deleted test files
  or frozen-script reasoning; each now states the code-level fact instead. No
  executable line changed in any of them.

### Provenance note

Earlier entries in this changelog name files that R20.0 and R20.1 removed. Those
entries are kept verbatim as the record of what was true at the time; they are
not rewritten. Outside this changelog, the only surviving mention of a specific
deleted test file is in `REVIEWER_GUIDE.md` §9, which names
`src/distribution-boundary.test.ts` precisely to record that its assertions are
no longer machine-checked. Every other mention is a glob or a withdrawal notice.

### Consequences, stated plainly

`npm test` no longer exists, so the previously published counts — 1,678 tests
across 56 files — are **withdrawn** and no longer asserted anywhere in this
repository. `dist/` now emits 388 files instead of 612. Verification for this
revision is therefore `tsc --noEmit`, `tsc`, the two runnable examples, the
recorded-examples reproducibility check, the consumer install and import smoke
(45/18/29/52/34 = 178 exports), and `npm pack --dry-run`.

## [Unreleased] — R20.0 (public tree trimmed to deployed content)

The owner approved removing the historical planning trees and the demo script
from the public repository, so the deployed tree carries only current
documentation and the code the web console actually serves. No protocol, CLI,
runtime or evidence behaviour changed; `BUILD_INFO.revision` stays `R18.3`.

### Removed

- **`docs/discovery/` (6), `docs/phase-1/` (6), `docs/phase-2/` (5),
  `docs/phase-2c/` (25)** — 42 historical planning and audit documents. They were
  never served by the web console: `src/web/static-assets.ts` confines static
  serving to `public/`, and the Documentation feature reads
  `public/docs-content.js`, which holds 15 hand-authored HTML articles and never
  reads a `.md` file. Content remains in git history.
- **`DEMO_SCRIPT.md`** — the short narrative walkthrough added in R19.4, and its
  references in `README.md`, `REVIEWER_GUIDE.md`, `SUBMISSION_PROOF.md` and
  `docs/README.md`.

### Changed

- **`src/guard-r15-1-docs-readiness.test.ts`** — the readiness-language
  invariant is unchanged and still enforced on every surviving markdown file
  (DOC-1, DOC-5, DOC-8). The per-file banner pins that named retired documents
  were replaced: DOC-3 now pins that the four retired trees stay removed, and
  DOC-4 pins that every surviving document keeps a leading title. No assertion
  was deleted to make the suite pass.
- **`docs/README.md`** — the documentation map lists only current references;
  the disposition section records the approved removal.
- **`SUBMISSION_PROOF.md`** — the artifact table and the reproduction pointer no
  longer cite `DEMO_SCRIPT.md`. Every evidence figure, transaction hash and
  boundary statement is unchanged.

## [Unreleased] — R19.4 (final submission readiness and release-candidate gate)

Documentation and evidence-audit hardening. No protocol, CLI, web, runtime or
evidence behaviour changed; `BUILD_INFO.revision` stays `R18.3` because the
capability set did not change. No test was weakened, no invariant was relaxed,
no on-chain evidence file was touched, and the frozen `test` script and `exports`
map are unchanged.

### Added

- **`REVIEWER_GUIDE.md`** — a reviewer reproduction guide that uses tracked
  public files only (no `reports/`, no `.env`, no key, no broadcast): clean
  install, lint, build and test; the two offline examples; the read-only CLI
  preflight of the recorded `run(1)` vector; read-only receipt re-verification
  with the expected `feeBearer` table for all four transactions; the tracked
  boundary-verification scripts; package install and import smoke with the
  expected 45/18/29/52/34 export counts; and a table of what each step does and
  does not prove.
- **`DEMO_SCRIPT.md`** — a short narrative walkthrough: the problem, how the
  unified preflight decides, the distinction between preflight approval, live
  sponsor acceptance, inclusion and payment, how fee attribution is derived, and
  what the evidence does not prove. *(Removed again in R20.0; the walkthrough
  content lives on in `REVIEWER_GUIDE.md` §"What each step proves".)*
- **`SUBMISSION_PROOF.md` §"Reproduction Commands" §3b** — documents the tracked
  boundary-verification scripts (`scripts/step2-verify.mjs`,
  `scripts/step2-settlement.mjs`), which previously no tracked document
  referenced, and states that `step2-before`/`step2-after` rewrite tracked
  evidence if re-run.

### Fixed

- **The recorded `run(1)` vector was not distinguished from the on-chain
  wallet-A transaction.** `evidence/step2/run1-signed.json` hashes to
  `0x2147fd9e…` (nonce 2) and was never broadcast; the on-chain wallet-A
  transaction is a different envelope, `0x43109054…` (nonce 1, block
  34,421,069). By contrast `evidence/step2/run0-signed.json` hashes to
  `0x7b30dce5…`, which *is* the envelope later broadcast as Challenge 02.
  `SUBMISSION_PROOF.md` §"Reproduction Commands" now says so explicitly.
- **The ReferenceApp address in `SUBMISSION_PROOF.md` was not in canonical
  EIP-55 form** (one letter in the checksum segment was uppercase where the
  checksum requires lowercase). It is corrected to
  `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`; a strict EIP-55 validator
  rejected the previous spelling. Same address, no behavioural effect. One
  mixed-case variant remains in a test constant
  (`src/application/preflight/capabilities/simulation.test.ts`) and is left
  unchanged — same address, no behavioural effect.
- **Stale counts in `SUBMISSION_PROOF.md`** — tracked-file counts brought to
  `267` (the count after this revision's two new documents), and the
  ReferenceApp-address file census corrected from 34 to **54** tracked files
  (matched case-insensitively, which is the only meaningful measure since
  lowercase and checksum forms are both valid encodings).
- **A mislabelled byte-length figure in two historical documents.**
  `FINAL_SUMMARY.md` and `ORGANIZER_UNBLOCKING_CHECKLIST.md` reported the
  ChallengeSponsor bytecode as "12,968 bytes" and the ReferenceApp as "440
  bytes". Those figures are the character length of the `0x`-prefixed hex
  string, not a byte count: 6,483 bytes × 2 + 2 = 12,968 and 219 × 2 + 2 = 440.
  The deployed code is 6,483 and 219 bytes respectively, as recorded in
  `evidence/kit-v0.20.0/preflight.json` (`codeBytes`) and
  `evidence/final/api-evidence.json`. Corrected to bytes; the historical banners
  and the rest of both documents are unchanged.
- **`ORGANIZER_UNBLOCKING_CHECKLIST.md` test count** — 1,663 → 1,678.
- **`scripts/step2-verify.mjs` printed one balance as raw hex** while the line
  above it printed decimal (`eth_getBalance` returns a quantity string). Both
  now print decimal. Display only; no logic changed. The same one-line fix was
  applied to `scripts/step2-settlement.mjs`.

### Changed

- **`README.md`, `docs/README.md`, `SECURITY.md`** — document map and revision
  references updated for R19.4. No status claim changed; the "Production
  readiness | ❌ not claimed" row and every negative statement are preserved.
- **Release-candidate gate re-run (R19.4), all pass** — `npm ci` (16 packages, 0
  vulnerabilities), `npm run lint`, `npm run build` (612 emitted files,
  byte-identical to R19.3), `npm test` (1,678/1,678 across 56 files),
  `npm pack --dry-run` (473 entries, no `src/`/`reports/`/`.env`/`node_modules`,
  0 middleware/pharos-client/`*.test.*`), extracted-tarball import smoke
  (45/18/29/52/34), dependency closure (0 unresolved relative imports, 0 missing
  transitive dependencies), broadcast-boundary tests (10/10), secret scan (0
  findings), clean working tree.

## [Unreleased] — R19.3 (package closure and SDK compatibility hardening)

Distribution and documentation hardening. No protocol, CLI, web, runtime or
evidence behaviour changed; `BUILD_INFO.revision` stays `R18.3` because the
capability set did not change. The only code edit outside tests is a module
header comment.

### Fixed

- **A published JavaScript file contained an unresolved relative import.**
  `dist/application/middleware.js` was in the npm tarball and imported
  `./pharos-client.js`, which R19.2 excluded — a dangling import in the shipped
  package. `middleware.ts` has no production importer (its only consumers are
  four test suites) and is unreachable from every `exports`-map entry point, so
  it is now excluded with `!dist/application/middleware.*` rather than
  reintroducing the write-capable `pharos-client`.
- **Compiled test artefacts are no longer published.** `!dist/**/*.test.*`
  removes the 220 `*.test.*` files from the tarball (55 `.test.js` suites plus
  their declarations and maps). They are repository-only; five of them were the
  other files that transitively reached the excluded client. The frozen `test`
  script still runs them from the repository — `package.json`'s `test` script
  and `exports` map are untouched.

### Added

- **`src/distribution-boundary.test.ts` extended** (7 → 17 tests) — `CLOSE-1`
  asserts no packed `dist` `.js`/`.d.ts` file has an unresolved relative import
  (covers `from`, bare `import`, dynamic `import()` and triple-slash forms);
  `CLOSE-2` asserts no packed module has a missing transitive dependency;
  `CLOSE-3`/`CLOSE-4` assert no `middleware` or `*.test.*` artefact is packed;
  `CLOSE-5` re-derives from `src/` that no production module imports the
  middleware. `BCAST-1`…`BCAST-4` pin the broadcast-transport boundary: no
  read-only entry point (`raksa`, `unified.js`, `service.js`, `pharos-0x53`,
  `submission.js`, `native-sponsored`, `challenge-wallets`, `read-only-rpc`,
  the dashboard server) reaches `rpc-submission-transport.js`; the CLI is the
  one route and constructs the transport only after the `--broadcast` gate
  returns; no read-only closure names a chain-write method; the submission
  boundary never constructs a transport. `SMOKE-1` copies the pack listing into
  a temporary `node_modules/raksa` and imports all five published specifiers
  for real (45 / 18 / 29 / 52 / 34 exports).
- **`src/intelligence.test.ts` extended** (18 → 23 tests) — `FEE-1`…`FEE-5` pin
  the `averageFee: bigint | 'UNKNOWN'` migration: the emitted declaration, the
  narrowing pattern with safe arithmetic afterwards, exhaustive coverage, an
  observed `0n` staying distinct from `'UNKNOWN'`, no shipped doc or example
  restating the old `bigint` type, and the substance of the new SDK guide
  section.
- **`docs/SDK_USAGE.md` §9 "Reading fee metrics"** — documents the
  `averageFee: bigint | 'UNKNOWN'` type change with TypeScript examples for
  narrowing on `'UNKNOWN'`, safe arithmetic after narrowing, handling an
  unavailable observation, and why `0n` is not equivalent to `'UNKNOWN'`, plus a
  migration checklist.

### Changed

- **`package.json` `files`** — two new negations,
  `!dist/application/middleware.*` and `!dist/**/*.test.*`. `npm pack --dry-run`
  now lists **473 entries** (was 697: 4 middleware artefacts and 220 test
  artefacts removed). The published package is closed: 0 unresolved relative
  imports and 0 missing transitive dependencies across every packed module. The
  exports map, the `test` script, the license declaration and the 45/18/29/52/34
  export counts are unchanged.
- **`src/application/pharos-0x53/transports/rpc-submission-transport.ts` header**
  — the claim that the transport "is not reachable through `raksa/preflight`"
  was inaccurate: `raksa/preflight` also exports the CLI, which imports the
  transport. The comment now states the real boundary — the CLI constructs it
  in `submit` only after the `--broadcast` gate, and no read-only command or
  pipeline reaches it. Comment only; no behaviour change.
- **Documentation** — `README.md` and `public/docs-content.js` describe the
  middleware and test exclusions, the closed dependency graph and the
  `averageFee` type change.
- **Test counts** — 1,678 tests across 56 files, 0 unreachable (was 1,663 / 56).

## [Unreleased] — R19.2 (public API safety and legacy isolation)

API-safety hardening. No protocol, CLI, web or evidence behaviour changed;
`BUILD_INFO.revision` stays `R18.3` because the capability set did not change.

### Fixed

- **`SponsorMonitor.isRunningLow()` treated an observed `0n` balance as "no
  observation"** — the guard was `if (!balance) return false`, and `0n` is falsy
  in JavaScript. A sponsor whose balance had been observed as zero could never
  raise a low-balance alert. The guard now compares against `undefined`, so `0n`
  is evaluated like any other observation. Without a recorded activity history
  there is still no burn rate to project, and the answer is `false` rather than a
  fabricated estimate.
- **`SponsorMonitor.estimateRemainingBudget(0n)` reported `UNKNOWN`** — the guard
  was `if (!initialBudget) return 'UNKNOWN'`. An explicitly supplied budget of
  `0n` is a real observation (an exhausted or never-funded budget) and now
  computes to `0n`. A missing budget is still `UNKNOWN`.
- **`IntelligenceMetric.averageFee` and
  `IntelligenceSystem.getGlobalMetrics().averageFeePerTransaction` fabricated
  `0n` for an empty fee history** — `generateMetric()` mapped `'UNKNOWN'` to
  `0n`, and `getGlobalMetrics()` did the same when no transaction had been
  recorded. `0n` is a claim that fees were zero; an empty history supports no
  claim. Both now report `'UNKNOWN'`, and `generateReport()` prints
  `Average Fee: UNKNOWN` instead of `0 wei/tx`. **This widens a public type from
  `bigint` to `bigint | 'UNKNOWN'`** — the one intentional public-type change in
  this revision, made because the old type could only be satisfied by inventing a
  value.
- **`BudgetAlert.alertType` declared two alerts that could never be generated** —
  `HIGH_BURN_RATE` and `APPROACHING_LIMIT` were in the union, but no code path
  ever emitted them, so a consumer switching on the type would wait forever. The
  union is now `'LOW_BALANCE'` only — exactly what `AlertManager.checkSponsors`
  can produce. `AlertManager.thresholds` retains the two unused tuning values,
  with a comment that no alert type consumes them.

### Deprecated (not removed)

- **The Phase 2A codec in `src/transaction-builder.ts` is declared
  non-canonical** — its encoder concatenates hex fields with no RLP framing, its
  decoder ignores the payload and returns a placeholder, and its hash is
  `keccak256(encodePacked(...))`, not `keccak256(TX_TYPE ‖ rlp(14 fields))`. The
  module header now says so and names the authoritative replacements
  (`raksa/pharos-0x53`, `raksa/native-sponsored`). Every entry point carries
  `@deprecated`, which survives into the emitted `.d.ts`; the root barrel labels
  the group and marks `createSponsoredTransactionBuilder` deprecated.
  **The codec was not repaired, and no export was removed** — removing a public
  export would be a breaking change requiring explicit owner approval. The
  exports keep their names, kinds and behaviour.

### Added

- **`src/intelligence.test.ts`** (18 tests) — zero / positive / missing balance,
  zero / missing / positive / overspent budget, empty and non-empty fee history,
  report text, alert generation, and alert-type consistency.
- **`src/legacy-codec-isolation.test.ts`** (14 tests) — `@deprecated` in source
  and in the emitted declarations, no authoritative module importing the legacy
  codec, the legacy decoder returning placeholders for a real receipt-verified
  envelope, the legacy encoder's output refused by the authoritative verifier,
  and the legacy exports still callable.
- **`src/config-drift.test.ts`** (13 tests) — compares the sponsor addresses in
  `network.ts`, `SPONSOR_ROLES`, `CHALLENGE_CONTRACTS`, the `target-scoped`
  preset, `receipt-summary.ts` and the recorded evidence by value, proves a
  one-sided edit is reported as drift, and pins the read-surface selectors and
  `WILLPAY_SELECTOR` against the ABI they are derived from.
- **`src/distribution-boundary.test.ts`** (7 tests) — inspects the real
  `npm pack --dry-run --json` listing and asserts the write-capable
  `pharos-client` is absent, every `exports`-map target is present, the license
  declaration is unchanged, and the excluded module leaves no dangling import
  reachable from a published entry point.

### Changed

- **`dist/application/pharos-client.*` is no longer distributed** — the module
  contains `sendSponsoredTransaction` (`eth_sendRawTransaction`), `eth_feeHistory`
  and `eth_getTransaction`, none of which is in `READ_ONLY_METHODS`. It had one
  production importer (`middleware.ts`), itself unreachable from every
  `exports`-map entry point, but it was being shipped in the tarball. A `files`
  negation now excludes it. `npm pack --dry-run` lists 697 entries; the same tree
  without the negation would list 705 (8 `pharos-client` artefacts excluded, 16
  added by the four new suites). The module still compiles and its own suite
  still runs from the repository — `package.json` and its `test` script are
  untouched.
- **Documentation** — `README.md` and `docs/SDK_USAGE.md` no longer present
  `createSponsoredTransactionBuilder` as a supported import, the legacy codec is
  labelled non-canonical in both, and the `vaultStatus(address)` prose label in
  `docs/PHAROS_ATLANTIC.md` and `public/docs-content.js` is corrected to
  `vaultStatus()` (the zero-argument form the ABI and the read code use; the
  selector `0x24a8166e` was already correct).
- **Test counts** — 1,663 tests across 56 files, 0 unreachable (was 1,611 / 52).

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
the corresponding `src/**` modules. The `docs/phase-2c/` specifications that
those headers cite were removed from the deployed tree in R20.0 and remain
readable in git history.
