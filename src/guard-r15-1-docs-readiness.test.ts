/**
 * RAKSA — R15.1 Workstream B/E: documentation readiness-claim regression tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * An audit of the tracked documentation found 28 places where a Phase 0 /
 * Phase 2C planning artefact stated a readiness claim as fact:
 *
 *   "Code is production-ready for the foundation layer."
 *   "Production-ready. Ready for mainnet."
 *   "Hackathon Score: HIGH (not a proof-of-concept; near production)"
 *   "| Phase 6 | All | Production ready |"
 *   "- [ ] Ready for mainnet deployment"
 *
 * None of those were true. The verified deployment profile is a LOCAL OPERATOR
 * TOOL: loopback-only, single operator, no authentication, no tenant isolation.
 * Hosted multi-user deployment is DEFERRED. Passing automated tests is not
 * production readiness.
 *
 * Correcting the prose once is not enough — the same sentence can be written
 * again by the next contributor. This suite is the regression barrier:
 *
 *   1. No tracked document may state an AFFIRMATIVE readiness claim. A negation
 *      ("not production-ready", "hosted deployment deferred") is fine and is
 *      the wording the corrected documents use.
 *   2. The eight corrected planning documents must carry the correction banner,
 *      so a reader who opens one directly is told what the file is.
 *   3. The claims that were removed must stay removed (a positive pin, so a
 *      revert of the correction fails loudly rather than passing quietly).
 *   4. The documents that legitimately state the NEGATIVE must keep saying it —
 *      this test must not "fix" `SECURITY.md` into silence.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned, so this file is side-loaded from
 * `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

/** Every tracked markdown document: root-level files plus the whole `docs/` tree. */
function listMarkdownFiles(): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(PACKAGE_ROOT, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      found.push(resolve(PACKAGE_ROOT, entry.name));
    }
  }

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) found.push(full);
    }
  };
  walk(resolve(PACKAGE_ROOT, 'docs'));

  return found.sort();
}

function relative(file: string): string {
  return file.slice(PACKAGE_ROOT.length + 1).replace(/\\/g, '/');
}

/**
 * The affirmative readiness vocabulary.
 *
 * Deliberately narrow: it matches a claim that something IS ready for
 * production / mainnet, not the word "production" on its own. `isProductionBaseline`
 * is a chain-profile field name and must not trip this.
 */
const AFFIRMATIVE = new RegExp(
  [
    'production[- ]ready',
    'production[- ]grade',
    'ready for production',
    'ready for mainnet',
    'mainnet[- ]ready',
    'near production',
    'launch[- ]ready',
    'battle[- ]tested',
    'shippable',
  ].join('|'),
  'gi',
);

/**
 * Markers that turn a match into a legitimate NEGATIVE or a question.
 *
 * A line is acceptable when it negates the claim, defers the capability, or
 * asks about it. This is the only allowlist; there is no per-file exemption.
 */
const NEGATED = new RegExp(
  [
    '\\bnot\\b',
    '\\bno\\b',
    '\\bnever\\b',
    '\\bcannot\\b',
    "\\bisn't\\b",
    '\\bdoes not\\b',
    '\\bdeferred\\b',
    'NOT MET',
    'NOT IMPLEMENTED',
    'OUTSTANDING',
    'not claimed',
    'not supported',
    'outside this scope',
    'false for this',
  ].join('|'),
  'i',
);

/** A heading or a quoted question is a prompt, not a claim. */
function isQuestion(line: string): boolean {
  return /\?\s*("|$)/.test(line.trim()) || /^#+\s*Q\d+:/.test(line.trim());
}

test('R15.1 DOC-1 no tracked document makes an affirmative readiness claim', () => {
  const offenders: string[] = [];

  for (const file of listMarkdownFiles()) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      AFFIRMATIVE.lastIndex = 0;
      if (!AFFIRMATIVE.test(line)) return;
      if (NEGATED.test(line)) return;
      if (isQuestion(line)) return;
      offenders.push(`${relative(file)}:${index + 1}: ${line.trim().slice(0, 160)}`);
    });
  }

  assert.deepEqual(
    offenders,
    [],
    'these lines state a readiness claim as fact; the verified profile is a local ' +
      'operator tool and hosted deployment is deferred',
  );
});

test('R15.1 DOC-2 the shipped documentation asset makes no readiness claim', () => {
  /*
   * `public/docs-content.js` is what a user actually reads in the console, so it
   * is held to the same rule as the markdown.
   */
  const lines = readFileSync(resolve(PACKAGE_ROOT, 'public/docs-content.js'), 'utf8').split('\n');
  const offenders: string[] = [];

  lines.forEach((line, index) => {
    AFFIRMATIVE.lastIndex = 0;
    if (!AFFIRMATIVE.test(line)) return;
    if (NEGATED.test(line)) return;
    offenders.push(`public/docs-content.js:${index + 1}: ${line.trim().slice(0, 160)}`);
  });

  assert.deepEqual(offenders, [], 'the shipped docs asset must not claim readiness');
});

/* ──────────────────────────────────────────────────────────────────────────
 * The corrected planning documents
 * ────────────────────────────────────────────────────────────────────────── */

const CORRECTED = [
  'docs/phase-2c/ARCHITECTURE_AUDIT.md',
  'docs/phase-2c/CLEAN_CODE_AUDIT.md',
  'docs/phase-2c/HACKATHON_ACCEPTANCE_PLAN.md',
  'docs/phase-2c/PHASE_2C_0_FINAL_REPORT.md',
  'docs/phase-2c/PHASE_2C_1_FINAL_REPORT.md',
  'docs/phase-2c/TYPE_ALIGNMENT_REPORT.md',
  'docs/discovery/EXECUTIVE_SUMMARY.md',
  'docs/discovery/IMPLEMENTATION_PLAN.md',
];

test('R15.1 DOC-3 every corrected planning document carries the correction banner', () => {
  for (const path of CORRECTED) {
    const text = readFileSync(resolve(PACKAGE_ROOT, path), 'utf8');
    assert.match(
      text,
      /readiness language corrected \(R15\.1\)/,
      `${path} must carry the R15.1 correction banner`,
    );
    assert.match(
      text,
      /local operator tool/,
      `${path} must name the verified deployment profile`,
    );
    assert.match(
      text,
      /Hosted multi-user deployment is \*\*DEFERRED\*\*/,
      `${path} must state that hosted deployment is deferred`,
    );
    assert.match(
      text,
      /Passing automated tests is not[\s\S]{0,40}evidence of production readiness/,
      `${path} must not equate automated tests with production readiness`,
    );
  }
});

test('R15.1 DOC-4 the banner sits directly under the title, before the body', () => {
  /*
   * A banner appended at the end of a file is not a correction: a reader sees
   * the claim first. It must appear within the first 20 lines.
   */
  for (const path of CORRECTED) {
    const head = readFileSync(resolve(PACKAGE_ROOT, path), 'utf8').split('\n').slice(0, 20);
    assert.ok(
      head.some((line) => /readiness language corrected \(R15\.1\)/.test(line)),
      `${path}: the correction banner must be near the top of the file`,
    );
    assert.ok(
      head[0].startsWith('# '),
      `${path}: the title must remain the first line`,
    );
  }
});

test('R15.1 DOC-5 the removed claims have not come back', () => {
  /*
   * Positive pins on the exact sentences that were corrected. A revert of the
   * correction fails here even if the replacement happens to satisfy DOC-1.
   */
  const removed: { readonly path: string; readonly sentence: string }[] = [
    {
      path: 'docs/phase-2c/ARCHITECTURE_AUDIT.md',
      sentence: 'Code is production-ready for the foundation layer.',
    },
    {
      path: 'docs/phase-2c/ARCHITECTURE_AUDIT.md',
      sentence: 'Objective: Pass hackathon test suite, production-ready',
    },
    {
      path: 'docs/phase-2c/CLEAN_CODE_AUDIT.md',
      sentence: 'Code is production-ready for foundation layer.',
    },
    {
      path: 'docs/phase-2c/HACKATHON_ACCEPTANCE_PLAN.md',
      sentence: 'Clean, tested, production-ready code',
    },
    {
      path: 'docs/phase-2c/HACKATHON_ACCEPTANCE_PLAN.md',
      sentence: 'near production)',
    },
    {
      path: 'docs/phase-2c/HACKATHON_ACCEPTANCE_PLAN.md',
      sentence: 'Production-ready. Ready for mainnet.',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_0_FINAL_REPORT.md',
      sentence: 'Phase 2A foundation layer is production-ready',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_0_FINAL_REPORT.md',
      sentence: 'No refactoring required; code is production-ready',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_0_FINAL_REPORT.md',
      sentence: '✅ **Code is production-ready**',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_0_FINAL_REPORT.md',
      sentence: 'Path to production clear',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_1_FINAL_REPORT.md',
      sentence: 'Production-ready for Phase 2C.2.',
    },
    {
      path: 'docs/phase-2c/PHASE_2C_1_FINAL_REPORT.md',
      sentence: 'Phase 2C.1 Status: ✅ PRODUCTION-READY',
    },
    {
      path: 'docs/phase-2c/TYPE_ALIGNMENT_REPORT.md',
      sentence: 'Phase 2C.1 is **production-ready** for Phase 2C.2',
    },
    {
      path: 'docs/discovery/EXECUTIVE_SUMMARY.md',
      sentence: '| Phase 6 | All | Production ready |',
    },
    {
      path: 'docs/discovery/EXECUTIVE_SUMMARY.md',
      sentence: 'Timeline: 12-16 weeks to production-ready',
    },
    {
      path: 'docs/discovery/EXECUTIVE_SUMMARY.md',
      sentence: 'Mainnet-ready: Week 16 (Phase 6)',
    },
    {
      path: 'docs/discovery/IMPLEMENTATION_PLAN.md',
      sentence: '- [ ] Ready for mainnet deployment\n',
    },
    {
      path: 'docs/discovery/IMPLEMENTATION_PLAN.md',
      sentence: '- [ ] Confirm: Ready for production?',
    },
  ];

  for (const { path, sentence } of removed) {
    const text = readFileSync(resolve(PACKAGE_ROOT, path), 'utf8');
    assert.equal(
      text.includes(sentence),
      false,
      `${path} must not carry the corrected claim ${JSON.stringify(sentence)}`,
    );
  }
});

test('R15.1 DOC-6 the legitimate negative statements are preserved', () => {
  /*
   * These files were ALREADY honest. A blanket search-and-replace would have
   * damaged them, so the correction must leave them saying what they say.
   */
  const preserved: { readonly path: string; readonly sentence: string }[] = [
    { path: 'README.md', sentence: '| Production readiness | ❌ not claimed |' },
    {
      path: 'SECURITY.md',
      sentence: 'It does not claim that the product is production-ready.',
    },
    {
      path: 'docs/PHAROS_ATLANTIC.md',
      sentence: 'would be false for this',
    },
    {
      path: 'docs/phase-2/PHASE_2A_IMPLEMENTATION_REPORT.md',
      sentence: 'simplified for testing (not production-ready)',
    },
    {
      path: 'docs/phase-2c/HACKATHON_ACCEPTANCE_PLAN.md',
      sentence: '❌ Mainnet deployment (testnet only)',
    },
  ];

  for (const { path, sentence } of preserved) {
    const text = readFileSync(resolve(PACKAGE_ROOT, path), 'utf8');
    assert.ok(
      text.includes(sentence),
      `${path} must keep its existing negative statement: ${JSON.stringify(sentence)}`,
    );
  }
});

test('R15.1 DOC-7 the README deployment row matches the verified profile', () => {
  const readme = readFileSync(resolve(PACKAGE_ROOT, 'README.md'), 'utf8');
  assert.match(
    readme,
    /Hosted \/ multi-user deployment \| ❌ not supported — local loopback operator console/,
    'the README must state that hosted multi-user deployment is not supported',
  );
  assert.match(
    readme,
    /\| Production readiness \| ❌ not claimed \|/,
    'the README must not claim production readiness',
  );
});

test('R15.1 DOC-8 corrected documents stay valid UTF-8 with LF endings', () => {
  /*
   * These files carry emoji and em-dashes. A careless edit that re-encoded them
   * as UTF-16 or CRLF would render the corrections as mojibake in a browser.
   *
   * Trailing newline is NOT asserted: three of these files already lacked one
   * before this task, and "fixing" that would be an unrelated content change
   * hidden inside a readiness-language correction.
   */
  for (const path of CORRECTED) {
    const bytes = readFileSync(resolve(PACKAGE_ROOT, path));
    assert.equal(
      bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
      false,
      `${path} must not start with a UTF-8 BOM`,
    );
    const text = bytes.toString('utf8');
    assert.equal(text.includes('\uFFFD'), false, `${path} must be valid UTF-8`);
    assert.equal(/\r\n/.test(text), false, `${path} must use LF line endings`);
  }
});
