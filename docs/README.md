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
| [`DEMO_SCRIPT.md`](../DEMO_SCRIPT.md) | Short narrative walkthrough of the problem, the preflight decision, and what the evidence does and does not prove. |
| [`SECURITY.md`](../SECURITY.md) | Threat model, enforced guarantees, limitations and reporting. |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Invariants, test registration and change workflow. |
| [`CHANGELOG.md`](../CHANGELOG.md) | Revision history through R19.4. |
| [`LICENSE`](../LICENSE) | Placeholder: no license has been chosen (`UNLICENSED`). |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Layers, trust boundaries and pipeline structure. |
| [`PHAROS_ATLANTIC.md`](PHAROS_ATLANTIC.md) | Chain facts, sponsor roles, read surface and verification scope. |
| [`PREFLIGHT_DECISIONS.md`](PREFLIGHT_DECISIONS.md) | Outcomes, statuses, reason codes and decision semantics. |
| [`SDK_USAGE.md`](SDK_USAGE.md) | Supported imports and offline SDK recipes. |

## Historical records (tracked for provenance, not current status)

These files are kept so the project's audit trail remains inspectable. They are
not current documentation and are not rewritten into current specifications;
where a stale claim could mislead, a dated banner or correction note was added.
None has been deleted.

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
- Design and analysis archives:
  - `docs/discovery/` (6 files) — Phase 0 discovery findings.
  - `docs/phase-1/` (6 files) — Phase 1 feasibility, forensics and protocol
    analysis.
  - `docs/phase-2/` (5 files) — Phase 2A/2B design and reports.
  - `docs/phase-2c/` (25 files) — Phase 2C planning, audits and recovery
    reports.

## Local-only working notes (not tracked)

`reports/` is gitignored and absent from a public checkout. It holds the
author's phase reports, verification scripts and local captures. No tracked
document relies on a `reports/` file for an essential fact; where a historical
file still mentions one, the path is labelled as local/historical or superseded
by a tracked reference under `evidence/`, `docs/` or `SUBMISSION_PROOF.md`.

`.env` is local and must never be read, printed or committed.

## Disposition proposal (owner decision required)

No historical document has been removed. The proposed disposition, which
requires the owner's explicit approval before any action, is:

- Keep the current reference and historical files as they are for this release
  candidate; the banners make their status clear.
- If the owner later wants a smaller public documentation tree, archive or
  remove the `docs/discovery/`, `docs/phase-1/`, `docs/phase-2/` and
  `docs/phase-2c/` historical trees together, after preserving `CHANGELOG.md`,
  `SUBMISSION_PROOF.md` and tracked `evidence/`.
- Never remove or rewrite evidence artifacts automatically.
