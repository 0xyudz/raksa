# Documentation map

This page classifies the tracked documentation in a public checkout. RAKSA is a
local operator tool; see [`../README.md`](../README.md) for current status and
[`../SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) for the evidence record.

## Current reference (tracked)

| Document | Purpose |
| --- | --- |
| [`README.md`](../README.md) | Entry point, operating model, status and reproduction commands. |
| [`SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) | Boundary record, fee attribution, kit invariants, owner decisions and tracked evidence map. |
| [`REVIEWER_GUIDE.md`](../REVIEWER_GUIDE.md) | Ordered, tracked-files-only reproduction guide: offline build/test, read-only CLI checks, package install and import, what each step proves. |
| [`SECURITY.md`](../SECURITY.md) | Threat model, enforced guarantees, limitations and reporting. |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Invariants, test registration and change workflow. |
| [`CHANGELOG.md`](../CHANGELOG.md) | Revision history through R20.0. |
| [`LICENSE`](../LICENSE) | Placeholder: no license has been chosen (`UNLICENSED`). |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Layers, trust boundaries and pipeline structure. |
| [`PHAROS_ATLANTIC.md`](PHAROS_ATLANTIC.md) | Chain facts, sponsor roles, read surface and verification scope. |
| [`PREFLIGHT_DECISIONS.md`](PREFLIGHT_DECISIONS.md) | Outcomes, statuses, reason codes and decision semantics. |
| [`SDK_USAGE.md`](SDK_USAGE.md) | Supported imports and offline SDK recipes. |

## Historical records (tracked for provenance, not current status)

These files are kept so the project's audit trail remains inspectable. They are
not current documentation and are not rewritten into current specifications;
where a stale claim could mislead, a dated banner or correction note was added.
The `docs/` planning trees were removed in R20.0; the root historical guides
remain.

- Root historical guides and summaries:
  - [`EXECUTION_GUIDE.md`](../EXECUTION_GUIDE.md) — historical CLI execution
    guide, updated with a banner to match the executed record.
  - [`QUICK_START.md`](../QUICK_START.md) — Indonesian historical quick start.
  - [`ORGANIZER_UNBLOCKING_CHECKLIST.md`](../ORGANIZER_UNBLOCKING_CHECKLIST.md)
    — historical organizer questions, both since resolved.
  - [`GAP_ANALYSIS_RESOLUTION.md`](../GAP_ANALYSIS_RESOLUTION.md) — historical
    R16.0/R17.2 gap log.
  - [`FINAL_SUMMARY.md`](../FINAL_SUMMARY.md) — historical R16.0 → R18.1
    delivery summary.
  - [`PHASE_2A_SUMMARY.md`](../PHASE_2A_SUMMARY.md) — historical Phase 2A
    completion summary.
- Design and analysis archives: removed in R20.0. The `docs/discovery/`,
  `docs/phase-1/`, `docs/phase-2/` and `docs/phase-2c/` trees were dropped from
  the deployed tree so the public repository carries only current documentation.
  Their content remains in git history; `CHANGELOG.md` records the decision.

## Local-only working notes (not tracked)

`reports/` is gitignored and absent from a public checkout. It holds the
author's phase reports, verification scripts and local captures. No tracked
document relies on a `reports/` file for an essential fact; where a historical
file still mentions one, the path is labelled as local/historical or superseded
by a tracked reference under `evidence/`, `docs/` or `SUBMISSION_PROOF.md`.

`.env` is local and must never be read, printed or committed.

## Disposition

The owner approved removal of the `docs/discovery/`, `docs/phase-1/`,
`docs/phase-2/` and `docs/phase-2c/` historical trees in R20.0, so the public
repository carries only current documentation. The root historical guides and
summaries listed above were kept: they are banner-labelled and referenced from
`README.md`. `CHANGELOG.md`, `SUBMISSION_PROOF.md` and tracked `evidence/` were
preserved untouched.

Never remove or rewrite evidence artifacts automatically.
