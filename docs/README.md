# Documentation map

This page classifies the tracked documentation in a public checkout. RAKSA is a
local operator tool; see [`../README.md`](../README.md) for current status and
[`../SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) for the evidence record.

## Current reference (tracked)

| Document | Purpose |
| --- | --- |
| [`README.md`](../README.md) | Product overview, architecture, quickstart, Pharos compatibility, evidence, security and Track 2 mapping. Includes three local console screenshots under [`screenshots/`](screenshots/). |
| [`SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) | Boundary record, fee attribution, kit invariants, owner decisions, tracked evidence map and historical snapshot notes. |
| [`REVIEWER_GUIDE.md`](../REVIEWER_GUIDE.md) | Ordered, tracked-files-only reproduction guide: offline install, type-check and build, read-only CLI checks, package install and import, what each step proves. |
| [`SECURITY.md`](../SECURITY.md) | Threat model, enforced guarantees, limitations and reporting. |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Invariants and change workflow, including the note that no test suite exists in this revision. |
| [`CHANGELOG.md`](../CHANGELOG.md) | Revision history through R20.1, including the R20.0 and R20.1 removals. |
| [`LICENSE`](../LICENSE) | Placeholder: no license has been chosen (`UNLICENSED`). |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Layers, trust boundaries and pipeline structure. |
| [`PHAROS_ATLANTIC.md`](PHAROS_ATLANTIC.md) | Chain facts, sponsor roles, read surface and verification scope. |
| [`PREFLIGHT_DECISIONS.md`](PREFLIGHT_DECISIONS.md) | Outcomes, statuses, reason codes and decision semantics. |
| [`SDK_USAGE.md`](SDK_USAGE.md) | Supported imports and offline SDK recipes. |
| [`screenshots/`](screenshots/) | Three local console captures used by `README.md`: `dashboard.png`, `preflight-check.png`, `transaction-studio.png`. Loopback-only, live preflight disabled, no key material. |

## Historical records

Removed in R20.0 and R20.1 so the public repository carries only current
documentation:

- **R20.0** — the `docs/discovery/`, `docs/phase-1/`, `docs/phase-2/` and
  `docs/phase-2c/` planning trees (42 files).
- **R20.1** — the six banner-labelled root historical guides:
  `EXECUTION_GUIDE.md`, `QUICK_START.md`, `ORGANIZER_UNBLOCKING_CHECKLIST.md`,
  `GAP_ANALYSIS_RESOLUTION.md`, `FINAL_SUMMARY.md` and `PHASE_2A_SUMMARY.md`.

None of those files was served by the web console (`public/` is the only static
root) and none was read by any tracked document that remains. Their content is
still readable in git history, and `CHANGELOG.md` records both decisions.

## Local-only working notes (not tracked)

`reports/` is gitignored and absent from a public checkout. It holds the
author's phase reports, verification scripts and local captures. No tracked
document relies on a `reports/` file for an essential fact; where a historical
file still mentions one, the path is labelled as local/historical or superseded
by a tracked reference under `evidence/`, `docs/` or `SUBMISSION_PROOF.md`.

`.env` is local and must never be read, printed or committed.

## Disposition

The owner approved removal of the historical planning trees (R20.0) and the six
banner-labelled root historical guides (R20.1), so the public repository carries
only current documentation. `CHANGELOG.md`, `SUBMISSION_PROOF.md` and tracked
`evidence/` were preserved untouched.

Never remove or rewrite evidence artifacts automatically.
