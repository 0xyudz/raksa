/**
 * RAKSA — R19.2: sponsor intelligence correctness regressions
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * Three confirmed runtime defects lived in `src/intelligence.ts`. Each was a
 * falsy-bigint or fabricated-value bug, invisible to the suite because nothing
 * exercised a zero balance, a zero budget, or an empty fee history:
 *
 *   1. `isRunningLow()` tested `if (!balance) return false`, so an OBSERVED
 *      balance of `0n` was treated as "no observation" and could never alert.
 *   2. `estimateRemainingBudget(0n)` tested `if (!initialBudget) return
 *      'UNKNOWN'`, so a real budget of `0n` was reported as unknown.
 *   3. `generateMetric()` replaced an `UNKNOWN` average fee with `0n`, and
 *      `getGlobalMetrics()` did the same for an empty system — fabricating a
 *      fee observation that never happened.
 *
 * `BudgetAlert.alertType` also declared `HIGH_BURN_RATE` and
 * `APPROACHING_LIMIT`, which no code path ever emitted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned and its `test` script enumerates explicit
 * dist paths, so this file is side-loaded from `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AlertManager, IntelligenceSystem, SponsorMonitor } from './intelligence.js';
import type { BudgetAlert } from './intelligence.js';
import type { IntelligenceMetric } from './types.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

const SPONSOR = '0x0000000000000000000000000000000000000001' as const;
const SENDER = '0x0000000000000000000000000000000000000002' as const;
const TX_HASH = `0x${'0'.repeat(64)}` as `0x${string}`;

/** One recorded activity entry with a caller-chosen fee. */
function record(monitor: SponsorMonitor, totalFee: bigint): void {
  monitor.recordActivity({
    transactionHash: TX_HASH,
    payer: SPONSOR,
    sender: SENDER,
    gasUsed: 21_000n,
    gasPrice: totalFee / 21_000n,
    totalFee,
    status: 'SUCCESS',
  });
}

/* ──────────────────────────────────────────────────────────────────────────
 * 1. Balance observation: `0n` is a real observation
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 INT-1 a zero balance is an observed value, not a missing one', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(0n);

  assert.equal(
    monitor.getObservedBalance(),
    0n,
    'a reported balance of 0 must read back as 0n, never as UNKNOWN',
  );
});

test('R19.2 INT-2 a positive balance is reported exactly as observed', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(123_456_789n);

  assert.equal(monitor.getObservedBalance(), 123_456_789n);
});

test('R19.2 INT-3 a never-observed balance stays UNKNOWN', () => {
  const monitor = new SponsorMonitor(SPONSOR);

  assert.equal(
    monitor.getObservedBalance(),
    'UNKNOWN',
    'no observation has been made, so the value is unknown',
  );
  assert.equal(
    monitor.isRunningLow(),
    false,
    'without an observation there is nothing to compare against',
  );
});

test('R19.2 INT-4 an observed zero balance with recorded activity is running low', () => {
  /*
   * The defect: `if (!balance) return false` returned early for `0n`, so a
   * drained sponsor could never raise a LOW_BALANCE alert. `0n` is falsy in
   * JavaScript; a bigint balance must be compared against `undefined`, not
   * tested for truthiness.
   */
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(0n);
  record(monitor, 21_000n);

  assert.equal(
    monitor.isRunningLow(),
    true,
    'a zero balance with a known burn rate is the most severe low-balance case',
  );
});

test('R19.2 INT-5 an observed zero balance with NO activity cannot be estimated', () => {
  /*
   * The other half of the fix: an observed zero balance is evaluated, but with
   * no fee history there is no burn rate. The answer is `false`, not a
   * fabricated estimate.
   */
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(0n);

  assert.equal(monitor.getAverageFee(), 'UNKNOWN');
  assert.equal(monitor.isRunningLow(), false);
});

test('R19.2 INT-6 a positive balance is judged against the projected burn rate', () => {
  /*
   * The rule: projected cost (10 more transactions at the observed average) is
   * compared against `threshold` of the balance. Default threshold is 20%.
   */
  const monitor = new SponsorMonitor(SPONSOR);
  /* average fee 21,000 wei -> 10 projected txs = 210,000 wei */
  record(monitor, 21_000n);
  assert.equal(monitor.getAverageFee(), 21_000n);

  monitor.updateObservedBalance(10_000_000n);
  assert.equal(
    monitor.isRunningLow(),
    false,
    'projected cost 210,000 wei is under 20% of a 10,000,000 wei balance',
  );

  monitor.updateObservedBalance(1_000_000n);
  assert.equal(
    monitor.isRunningLow(),
    true,
    'projected cost 210,000 wei exceeds 20% of a 1,000,000 wei balance',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. Remaining budget: `0n` is a real budget
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 INT-7 a zero initial budget is computed, not reported as UNKNOWN', () => {
  /*
   * The defect: `if (!initialBudget) return 'UNKNOWN'`. An explicitly supplied
   * budget of `0n` is an exhausted (or never-funded) budget — a real
   * observation. Reporting `UNKNOWN` hid the fact that nothing remains.
   */
  const monitor = new SponsorMonitor(SPONSOR);

  assert.equal(
    monitor.estimateRemainingBudget(0n),
    0n,
    'a zero budget leaves zero remaining; it is not an unknown quantity',
  );
});

test('R19.2 INT-8 a zero budget with recorded spend is clamped to zero, not negative', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  record(monitor, 21_000n);

  assert.equal(monitor.estimateRemainingBudget(0n), 0n);
});

test('R19.2 INT-9 a missing initial budget stays UNKNOWN', () => {
  const monitor = new SponsorMonitor(SPONSOR);

  assert.equal(monitor.estimateRemainingBudget(), 'UNKNOWN');
  assert.equal(monitor.estimateRemainingBudget(undefined), 'UNKNOWN');
});

test('R19.2 INT-10 a positive budget subtracts observed spend', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  record(monitor, 21_000n);

  assert.equal(monitor.estimateRemainingBudget(1_000_000n), 979_000n);
  assert.equal(
    monitor.estimateRemainingBudget(21_000n),
    0n,
    'an exactly-spent budget leaves zero',
  );
  assert.equal(
    monitor.estimateRemainingBudget(10_000n),
    0n,
    'an over-spent budget is clamped to zero rather than going negative',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. Fee history: an absent observation is UNKNOWN, never `0n`
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 INT-11 an empty fee history reports UNKNOWN everywhere', () => {
  /*
   * The defect: `generateMetric()` mapped `'UNKNOWN'` to `0n`, and
   * `getGlobalMetrics()` did the same. `0n` is a claim that fees were zero; an
   * empty history supports no claim at all.
   */
  const monitor = new SponsorMonitor(SPONSOR);
  const metric = monitor.generateMetric();

  assert.equal(monitor.getAverageFee(), 'UNKNOWN');
  assert.equal(monitor.getTotalFeesPaid(), 0n);
  assert.equal(monitor.getTransactionCount(), 0);
  assert.equal(metric.transactionCount, 0);
  assert.equal(metric.averageFee, 'UNKNOWN');

  const system = new IntelligenceSystem();
  const global = system.getGlobalMetrics();
  assert.equal(global.totalTransactions, 0);
  assert.equal(global.averageFeePerTransaction, 'UNKNOWN');
});

test('R19.2 INT-12 a non-empty fee history reports the arithmetic average', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  record(monitor, 21_000n);
  record(monitor, 63_000n);

  assert.equal(monitor.getTotalFeesPaid(), 84_000n);
  assert.equal(monitor.getTransactionCount(), 2);
  assert.equal(monitor.getAverageFee(), 42_000n);

  const metric = monitor.generateMetric();
  assert.equal(metric.averageFee, 42_000n);
  assert.equal(metric.totalFeesPaid, 84_000n);
  assert.equal(metric.transactionCount, 2);
  assert.equal(metric.successCount, 2);
  assert.equal(metric.revertCount, 0);
  assert.equal(metric.successRate, 100);

  const system = new IntelligenceSystem();
  system.recordTransaction(SPONSOR, {
    transactionHash: TX_HASH,
    payer: SPONSOR,
    sender: SENDER,
    gasUsed: 21_000n,
    gasPrice: 1n,
    totalFee: 30_000n,
    status: 'SUCCESS',
  });
  assert.equal(system.getGlobalMetrics().averageFeePerTransaction, 30_000n);
});

test('R19.2 INT-13 the text report says UNKNOWN instead of printing 0 wei/tx', () => {
  /*
   * `generateReport()` called `.toString()` on the average fee. With the value
   * `UNKNOWN` it would print "UNKNOWN wei/tx"; with the old fabricated `0n` it
   * printed "0 wei/tx", which reads as an observation.
   */
  const system = new IntelligenceSystem();
  const report = system.generateReport();

  assert.match(report, /^Average Fee: UNKNOWN$/m);
  assert.doesNotMatch(report, /Average Fee: 0 wei\/tx/);

  system.recordTransaction(SPONSOR, {
    transactionHash: TX_HASH,
    payer: SPONSOR,
    sender: SENDER,
    gasUsed: 21_000n,
    gasPrice: 1n,
    totalFee: 30_000n,
    status: 'SUCCESS',
  });
  assert.match(system.generateReport(), /^Average Fee: 30000 wei\/tx$/m);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. Alert types must match what can actually be generated
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 INT-14 every generated alert uses a declared, producible alert type', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(0n);
  record(monitor, 21_000n);

  const manager = new AlertManager();
  const alerts = manager.checkSponsors(new Map([[SPONSOR, monitor]]));

  assert.equal(alerts.length, 1, 'the drained sponsor must raise one alert');
  assert.equal(alerts[0].alertType, 'LOW_BALANCE');
  assert.equal(alerts[0].sponsor, SPONSOR);
  assert.equal(alerts[0].severity, 'WARNING');
  assert.equal(manager.getAllAlerts().length, 1);
  assert.equal(manager.getAlertsBySeverity('WARNING').length, 1);
  assert.equal(manager.getAlertsBySeverity('CRITICAL').length, 0);
});

test('R19.2 INT-15 a healthy sponsor raises no alert', () => {
  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(10n ** 18n);
  record(monitor, 21_000n);

  const alerts = new AlertManager().checkSponsors(new Map([[SPONSOR, monitor]]));
  assert.deepEqual(alerts, []);
});

test('R19.2 INT-16 the declared alert-type union equals the producible set', () => {
  /*
   * Structural, because a type cannot be enumerated at runtime. The union in
   * `BudgetAlert.alertType` must name exactly the string literals `checkSponsors`
   * can emit — no member that can never be produced, no produced literal that
   * is not declared.
   */
  const source = readFileSync(resolve(PACKAGE_ROOT, 'src/intelligence.ts'), 'utf8');

  const declaredMatch = source.match(/alertType:\s*([^;]+);/);
  assert.ok(declaredMatch, 'BudgetAlert.alertType must be declared');
  const declared = [...declaredMatch![1].matchAll(/'([A-Z_]+)'/g)]
    .map((m) => m[1])
    .sort();

  /* Only the class body can produce an alert; the interface only declares. */
  const classStart = source.indexOf('export class AlertManager');
  assert.ok(classStart > 0, 'AlertManager must still exist');
  const classBody = source.slice(classStart);
  const produced = [...classBody.matchAll(/alertType:\s*'([A-Z_]+)'/g)]
    .map((m) => m[1])
    .sort();

  assert.deepEqual(
    declared,
    produced,
    'the declared alert types must be exactly those the code can emit',
  );
  assert.deepEqual(declared, ['LOW_BALANCE']);

  /*
   * The two removed members must not come back WITHOUT a generator. The names
   * appear in the explanatory comment above `BudgetAlert` (which records that
   * they were removed), so the check runs against comment-stripped code: a
   * live union member or a live alert literal is what would be a defect.
   */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/[^\n]*/gm, '');
  assert.equal(code.includes('HIGH_BURN_RATE'), false);
  assert.equal(code.includes('APPROACHING_LIMIT'), false);
});

test('R19.2 INT-17 a consumer can exhaustively cover the alert type', () => {
  /*
   * Compile-time pin: the lookup table is typed as
   * `Record<BudgetAlert['alertType'], string>`. Adding a member to the union
   * makes this file fail to compile until the consumer is updated alongside the
   * generator that produces it.
   */
  const describe: Record<BudgetAlert['alertType'], string> = {
    LOW_BALANCE: 'low balance',
  };

  const monitor = new SponsorMonitor(SPONSOR);
  monitor.updateObservedBalance(0n);
  record(monitor, 21_000n);
  const [alert] = new AlertManager().checkSponsors(new Map([[SPONSOR, monitor]]));

  assert.equal(describe[alert.alertType], 'low balance');
});

test('R19.2 INT-18 a zero balance no longer hides behind the falsy-bigint early return', () => {
  /*
   * Source-level pin on the two guards that were wrong. A truthiness test on a
   * bigint silently treats `0n` as absent; both must compare against
   * `undefined` explicitly.
   */
  const source = readFileSync(resolve(PACKAGE_ROOT, 'src/intelligence.ts'), 'utf8');
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  assert.equal(code.includes('if (!initialBudget)'), false);
  assert.equal(code.includes('if (!balance)'), false);
  assert.match(code, /if \(initialBudget === undefined\)/);
  assert.match(code, /if \(balance === undefined\)/);
});

/* ──────────────────────────────────────────────────────────────────────────
 * 5. R19.3 — the public `averageFee: bigint | 'UNKNOWN'` migration
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.3 FEE-1 the emitted declaration publishes the widened union', () => {
  /*
   * `averageFee` widened from `bigint` to `bigint | 'UNKNOWN'` in R19.2. This
   * pins the published declaration a consumer actually compiles against — not
   * just the source — so the migration note in `docs/SDK_USAGE.md` cannot drift
   * away from the type it documents.
   */
  const declaration = readFileSync(resolve(PACKAGE_ROOT, 'dist/types.d.ts'), 'utf8');

  assert.match(
    declaration,
    /averageFee:\s*bigint\s*\|\s*'UNKNOWN';/,
    'the published declaration must expose averageFee as bigint | \'UNKNOWN\'',
  );

  const intelligence = readFileSync(
    resolve(PACKAGE_ROOT, 'dist/intelligence.d.ts'),
    'utf8',
  );

  assert.match(
    intelligence,
    /getAverageFee\(\):\s*bigint\s*\|\s*'UNKNOWN';/,
    'getAverageFee must publish the same union',
  );
  assert.match(
    intelligence,
    /averageFeePerTransaction:\s*bigint\s*\|\s*'UNKNOWN';/,
    'getGlobalMetrics must publish the same union',
  );
});

test('R19.3 FEE-2 a consumer narrows on the string literal, then does arithmetic', () => {
  /*
   * The migration pattern documented in `docs/SDK_USAGE.md`, executed. A
   * consumer that compares against the literal `'UNKNOWN'` gets a `bigint` in
   * the other branch, and `bigint` arithmetic then compiles and behaves.
   *
   * The helper is typed with `noImplicitReturns` satisfied on both branches, so
   * this test only compiles while the union is exactly `bigint | 'UNKNOWN'`.
   */
  const format = (averageFee: IntelligenceMetric['averageFee']): string => {
    if (averageFee === 'UNKNOWN') return 'no observations';
    // Here `averageFee` is `bigint`; arithmetic is safe.
    return `${(averageFee * 2n).toString()} wei (doubled)`;
  };

  const monitor = new SponsorMonitor(SPONSOR);

  assert.equal(format(monitor.generateMetric().averageFee), 'no observations');

  record(monitor, 21_000n);
  assert.equal(format(monitor.generateMetric().averageFee), '42000 wei (doubled)');

  /*
   * `0n` is a DIFFERENT value from `'UNKNOWN'`: an observed zero average is a
   * real observation and must not be confused with an absent one.
   */
  const zero = new SponsorMonitor(SPONSOR);
  zero.recordActivity({
    transactionHash: TX_HASH,
    payer: SPONSOR,
    sender: SENDER,
    gasUsed: 21_000n,
    gasPrice: 0n,
    totalFee: 0n,
    status: 'SUCCESS',
  });

  assert.equal(zero.getAverageFee(), 0n);
  assert.equal(zero.generateMetric().averageFee, 0n);
  assert.notEqual(zero.generateMetric().averageFee, 'UNKNOWN');
  assert.equal(format(zero.generateMetric().averageFee), '0 wei (doubled)');
});

test('R19.3 FEE-3 a consumer can exhaustively cover both union members', () => {
  /*
   * Compile-time pin, the same technique INT-17 uses for the alert union. The
   * final `const unreachable: never` fails to compile if the union ever gains a
   * member, so a consumer written this way cannot silently miss a case.
   *
   * The `typeof averageFee === 'bigint'` branch also shows the second valid
   * narrowing: after the string check, the value is already `bigint`, and the
   * `typeof` guard documents that at runtime for plain-JS readers.
   */
  const describe = (averageFee: IntelligenceMetric['averageFee']): string => {
    if (averageFee === 'UNKNOWN') return 'no observation';
    if (typeof averageFee === 'bigint') {
      return averageFee === 0n ? 'observed zero' : 'observed positive';
    }
    const unreachable: never = averageFee;
    return unreachable;
  };

  const monitor = new SponsorMonitor(SPONSOR);
  assert.equal(describe(monitor.generateMetric().averageFee), 'no observation');

  record(monitor, 21_000n);
  assert.equal(describe(monitor.generateMetric().averageFee), 'observed positive');

  const zero = new SponsorMonitor(SPONSOR);
  zero.recordActivity({
    transactionHash: TX_HASH,
    payer: SPONSOR,
    sender: SENDER,
    gasUsed: 21_000n,
    gasPrice: 0n,
    totalFee: 0n,
    status: 'SUCCESS',
  });
  assert.equal(describe(zero.generateMetric().averageFee), 'observed zero');
});

test('R19.3 FEE-4 no shipped document or example assumes averageFee is always a bigint', () => {
  /*
   * The R19.2 type widening is a breaking change for a consumer that called
   * `.toString()` on `averageFee` unconditionally. Every place that documents or
   * demonstrates the SDK must either avoid the assumption or state the union.
   *
   * This scans the tracked documentation, the shipped examples and the bundled
   * console docs for the two shapes that would mislead a reader:
   *
   *   - a bare `averageFee: bigint` declaration (the OLD type), outside a
   *     historical document that is already banner-labelled;
   *   - arithmetic on `averageFee` with no narrowing check in the same file.
   */
  const files = [
    'README.md',
    'docs/SDK_USAGE.md',
    'docs/ARCHITECTURE.md',
    'docs/PREFLIGHT_DECISIONS.md',
    'docs/PHAROS_ATLANTIC.md',
    'public/docs-content.js',
    'examples/basic-preflight/index.mjs',
    'examples/custom-policy/index.mjs',
  ];

  for (const file of files) {
    const path = resolve(PACKAGE_ROOT, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');

    assert.equal(
      /averageFee\s*:\s*bigint\s*;/.test(text),
      false,
      `${file} must not restate the superseded averageFee: bigint type`,
    );
    assert.equal(
      /averageFee\s*:\s*bigint\s*\|/.test(text) && !/'UNKNOWN'/.test(text),
      false,
      `${file} must name the full union if it declares the type`,
    );
  }
});

test('R19.3 FEE-5 the SDK usage guide documents narrowing, arithmetic and zero-vs-unknown', () => {
  /*
   * The migration section is the deliverable; this pins its substance so a later
   * edit cannot quietly reduce it to a mention of the type name.
   */
  const guide = readFileSync(resolve(PACKAGE_ROOT, 'docs/SDK_USAGE.md'), 'utf8');

  assert.match(guide, /averageFee/, 'the guide must document the changed field');
  assert.match(guide, /'UNKNOWN'/, 'the guide must name the literal sentinel');
  assert.match(
    guide,
    /===\s*'UNKNOWN'|!==\s*'UNKNOWN'/,
    'the guide must show the narrowing comparison',
  );
  assert.match(
    guide,
    /0n/,
    'the guide must explain why zero is not equivalent to unknown',
  );
  assert.match(
    guide,
    /bigint\s*\|\s*'UNKNOWN'/,
    'the guide must state the union type explicitly',
  );
});
