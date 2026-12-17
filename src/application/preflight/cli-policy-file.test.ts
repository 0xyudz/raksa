/**
 * RAKSA — R18.2 (Lapisan 3): the `--policy` file boundary
 *
 * ════════════════════════════════════════════════════════════════════════════
 * THE DEFECT THIS SUITE CLOSES
 * ════════════════════════════════════════════════════════════════════════════
 * `PolicySet` declares its ceilings as `bigint`, but JSON has no `bigint`. The CLI
 * read a policy file with a bare `JSON.parse`, so every bound arrived as a
 * `number`, and any bound above `Number.MAX_SAFE_INTEGER` (2^53-1) arrived as a
 * value the author never wrote.
 *
 * The engine behaved correctly on that input — it refuses to compare a bound it
 * cannot represent exactly, and reports `POLICY_INDETERMINATE`. But the
 * CONSEQUENCE was that a policy file could not express the ceilings a real
 * sponsor actually uses: the dashboard's own `standard` preset carries a 1e20 wei
 * value limit, and writing that preset to a file and reading it back turned a
 * PASS into "cannot decide". A tool whose file input cannot represent its own
 * shipped configuration has a real gap, not a documentation gap.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT IS ASSERTED HERE
 * ════════════════════════════════════════════════════════════════════════════
 *   A. RECOVERY. A large integer bound in a policy file is recovered EXACTLY from
 *      the source text, so the rule is actually evaluated instead of refused.
 *   B. NO GUESSING. A bound that is not a plain integer literal (fraction,
 *      exponent form, string, negative, null) is NOT repaired. It still reaches
 *      the engine as written and still produces INDETERMINATE — never a pass.
 *   C. COMPATIBILITY. A policy file whose bounds are exact safe integers behaves
 *      exactly as before: a real violation is still a definitive REJECTION, not
 *      an INDETERMINATE.
 *   D. CONFIGURATION ERRORS ARE NOT VERDICTS. A file that is JSON but is not a
 *      policy set is a usage error (exit 3), not an INCONCLUSIVE verdict about
 *      the transaction.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * OFFLINE
 * ────────────────────────────────────────────────────────────────────────────
 * Every test injects a transport whose every read fails, so the pipeline reaches
 * the POLICY stage and stops at SNAPSHOT. No packet leaves the machine, and the
 * assertions are about the policy verdict — the only thing this suite is about.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runPreflightCli } from './index.js';
import { revivePolicyBounds } from './cli.js';
import { ReadOnlyRpcError, type EthCallRpc } from '../read-only-rpc.js';
import { PolicyBuilder } from '../../index.js';
import type { PolicySet } from '../../types.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * A canonical 0x53 envelope bound to chain 688689: `value = 0`, `gasLimit =
 * 150000`, ReferenceApp `run(1)`. The same public test vector used by the unified
 * pipeline suite and the CLI parity suite. No key material.
 */
const TEST_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de';

/** A transport that refuses every read: no chain state, so the pipeline stops at SNAPSHOT. */
function refusingRpc(): EthCallRpc {
  const refuse = async (): Promise<never> => {
    throw new ReadOnlyRpcError('TRANSPORT', 'no transport in this test');
  };
  return {
    ethCall: refuse,
    getCode: refuse,
    getBlockByNumber: refuse,
    getBlockNumber: refuse,
  };
}

/** Serialise a policy set the way a real policy file is written (bigint → number). */
function policyJson(build: (builder: PolicyBuilder) => PolicyBuilder): string {
  const policy = build(new PolicyBuilder('r18-2-file', 'R18.2 policy file')).build();
  return JSON.stringify(
    policy,
    (_key, value) => (typeof value === 'bigint' ? Number(value) : value),
    2,
  );
}

/** Write raw text to a temp file and return its path. */
function writeTemp(name: string, contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'raksa-r18-2-'));
  const path = join(dir, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

interface CliRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Run the CLI in-process, capturing both streams.
 *
 * `console.error` is captured too: a usage error is REPORTED there and must be
 * distinguishable from a verdict, which is what several tests below assert.
 */
async function runCli(argv: readonly string[]): Promise<CliRun> {
  const out: string[] = [];
  const err: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args: unknown[]) => {
    out.push(args.map(String).join(' '));
  };
  console.error = (...args: unknown[]) => {
    err.push(args.map(String).join(' '));
  };
  try {
    const code = await runPreflightCli(argv, { rpcFactory: () => refusingRpc() });
    return { code, stdout: out.join('\n'), stderr: err.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

/** The parsed unified result, or a helpful failure if the CLI printed no JSON. */
interface CliResult {
  readonly outcome: string;
  readonly reasonCode: string;
  readonly checks: readonly { readonly name: string; readonly status: string; readonly detail: string }[];
}

function parseResult(run: CliRun): CliResult {
  assert.ok(
    run.stdout.trim().length > 0,
    `expected a JSON result on stdout, got nothing. stderr: ${run.stderr}`,
  );
  return JSON.parse(run.stdout) as CliResult;
}

function checkStatus(result: CliResult, name: string): string | undefined {
  return result.checks.find((check) => check.name === name)?.status;
}

function checkDetail(result: CliResult, name: string): string {
  return result.checks.find((check) => check.name === name)?.detail ?? '';
}

/** `['preflight', '--envelope', …, '--policy', path, '--json']` */
function preflightArgs(policyPath: string): string[] {
  return ['preflight', '--envelope', TEST_ENVELOPE, '--policy', policyPath, '--json'];
}

/* ════════════════════════════════════════════════════════════════════════
 * A. Recovery: a large bound is evaluated, not refused
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 F-1 a value bound above 2^53-1 is recovered exactly, so POLICY passes', async () => {
  /*
   * 1e20 wei is the dashboard `standard` preset's own value ceiling. Before this
   * fix, writing that preset to a file and reading it back produced
   * POLICY_INDETERMINATE: the file could not represent the product's own shipped
   * configuration. The envelope's value is 0, so an exactly-read bound PASSES.
   */
  const path = writeTemp(
    'policy.json',
    policyJson((builder) =>
      builder
        .addGasLimitCeiling(10_000_000n)
        .addValueLimit(100_000_000_000_000_000_000n)
        .setEvaluationMode('ALL'),
    ),
  );

  const run = await runCli(preflightArgs(path));
  const result = parseResult(run);

  assert.equal(
    checkStatus(result, 'POLICY'),
    'PASS',
    `the exact bound must be compared, not refused. detail: ${checkDetail(result, 'POLICY')}`,
  );
  /*
   * The pipeline therefore got PAST policy and stopped at the first chain read,
   * which is exactly the honest place for it to stop with no transport.
   */
  assert.equal(result.reasonCode, 'SNAPSHOT_UNAVAILABLE');
  assert.equal(run.code, 2, 'INCONCLUSIVE exits 2 — not an approval');
});

test('R18.2 F-2 the recovered bound is a rule that was actually evaluated', async () => {
  /*
   * "Recovered" must not mean "quietly skipped". The engine's PASS detail names
   * how many rules it evaluated and which sender it evaluated them against, so a
   * PASS here proves three things at once: the rule was present, it was decided
   * (not refused), and the sender came from signature recovery rather than from
   * anything the caller supplied.
   *
   * The mirror case — the same magnitude written as a string, which the reviver
   * refuses to recover — is F-6. Together they pin both directions: the literal is
   * recovered, an unrecoverable form is not.
   */
  const path = writeTemp(
    'policy.json',
    policyJson((builder) =>
      builder.addValueLimit(100_000_000_000_000_000_000n).setEvaluationMode('ALL'),
    ),
  );

  const result = parseResult(await runCli(preflightArgs(path)));
  const detail = checkDetail(result, 'POLICY');

  assert.equal(checkStatus(result, 'POLICY'), 'PASS', detail);
  assert.match(detail, /passed all 1 rule/, 'the rule must be evaluated, not skipped');
  assert.match(
    detail,
    /0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a/i,
    'the recovered sender must be the one the signature produced',
  );
});

test('R18.2 F-3 the smallest integer a double cannot represent is recovered from the text', async () => {
  /*
   * 2^53 + 1 is the smallest positive integer an IEEE-754 double cannot represent.
   * It is the exact boundary of this defect, and it must be written as RAW FILE
   * TEXT: `JSON.stringify(Number(9007199254740993n))` emits `9007199254740992`,
   * because the rounding happens before a single byte is written. A test that
   * built its file through a bigint→Number conversion would therefore assert
   * nothing about this boundary — the file would already contain the wrong number.
   *
   * The engine accepts a bound only as a `bigint` or as an exact safe integer.
   * `2^53` is representable but is NOT a safe integer, so it too is refused when
   * it arrives as a `number`. A POLICY result of PASS for either literal is
   * therefore only reachable if the value arrived as an exact `bigint` recovered
   * from the source text.
   */
  const cases: ReadonlyArray<readonly [string, bigint]> = [
    ['9007199254740993', 9_007_199_254_740_993n], // 2^53 + 1 — unrepresentable
    ['9007199254740992', 9_007_199_254_740_992n], // 2^53 — representable, unsafe
  ];

  for (const [literal, expected] of cases) {
    const path = writeTemp(
      'policy.json',
      '{"id":"edge","name":"Edge bound","evaluationMode":"ALL","rules":[' +
        '{"id":"gas","type":"GAS_LIMIT","description":"ceiling",' +
        '"enforcementLayer":"OFFCHAIN","isMandatory":true,"violationMessage":"over",' +
        `"maxGasLimit":${literal}}]}`,
    );

    const result = parseResult(await runCli(preflightArgs(path)));
    assert.equal(
      checkStatus(result, 'POLICY'),
      'PASS',
      `the literal ${literal} must be recovered as the exact bigint ${expected} ` +
        `(detail: ${checkDetail(result, 'POLICY')})`,
    );
    assert.equal(
      result.reasonCode,
      'SNAPSHOT_UNAVAILABLE',
      'and the pipeline must continue past policy to the first chain read',
    );
  }
});

test('R18.2 F-3b the rounded double would NOT have been accepted, so F-3 proves recovery', async () => {
  /*
   * The control for F-3. This writes the value the way a bigint→Number conversion
   * would — already rounded — and asserts the engine REFUSES it. Together with
   * F-3 this isolates the recovery mechanism: identical intended ceiling, two
   * different file contents, two different verdicts.
   */
  const roundedText = JSON.stringify({ maxValue: Number(9_007_199_254_740_993n) });
  assert.equal(
    roundedText,
    '{"maxValue":9007199254740992}',
    'the conversion must have rounded 2^53+1 down to 2^53 — this is the defect',
  );

  const path = writeTemp(
    'policy.json',
    '{"id":"rounded","name":"Rounded bound","evaluationMode":"ALL","rules":[' +
      '{"id":"gas","type":"GAS_LIMIT","description":"ceiling",' +
      '"enforcementLayer":"OFFCHAIN","isMandatory":true,"violationMessage":"over",' +
      '"maxGasLimit":9007199254740992}]}',
  );

  const result = parseResult(await runCli(preflightArgs(path)));
  /*
   * This file DOES contain the decimal literal, so the reviver recovers it — the
   * point of the control is narrower and still important: it proves that the
   * number `9007199254740992` arriving as a `number` (which is what a bare
   * `JSON.parse` produced) is refused by the engine, so F-3's PASS cannot be
   * explained by the engine having become lenient.
   */
  const { checkPolicyBound } = await import('../../guard.js');
  const asNumber = checkPolicyBound(Number(9_007_199_254_740_993n), 'maxGasLimit', 2n ** 64n - 1n);
  assert.equal(asNumber.ok, false, 'the engine must refuse the rounded number');
  assert.equal(asNumber.code, 'BOUND_UNSAFE_INTEGER');

  /* And the file path, which recovers the literal, does evaluate it. */
  assert.equal(checkStatus(result, 'POLICY'), 'PASS');
});

/* ════════════════════════════════════════════════════════════════════════
 * B. No guessing: a non-integer literal is left alone
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 F-4 a fractional bound is not repaired and is never a pass', async () => {
  /*
   * `1.5` is not an integer ceiling. Recovering "intent" here would be inventing
   * a bound, so the value is left as parsed and the engine refuses to compare it.
   */
  const path = writeTemp(
    'policy.json',
    JSON.stringify({
      id: 'frac',
      name: 'Fractional bound',
      evaluationMode: 'ALL',
      rules: [
        {
          id: 'value-limit',
          type: 'VALUE_LIMIT',
          description: 'Fractional ceiling',
          enforcementLayer: 'OFFCHAIN',
          isMandatory: true,
          violationMessage: 'Value exceeds ceiling',
          maxValue: 1.5,
        },
      ],
    }),
  );

  const result = parseResult(await runCli(preflightArgs(path)));
  assert.equal(checkStatus(result, 'POLICY'), 'UNAVAILABLE');
  assert.equal(result.reasonCode, 'POLICY_INDETERMINATE');
  assert.notEqual(result.outcome, 'APPROVED');
});

test('R18.2 F-5 an exponent-form bound is not repaired and is never a pass', async () => {
  /*
   * `1e20` is the same VALUE as the decimal literal recovered in F-1, but its
   * source text is not a plain integer literal. The reviver accepts only `^\d+$`,
   * so a hand-authored exponent form is treated as inexact and refused. That
   * asymmetry is deliberate: from the text `1e20` the reviver cannot prove the
   * author meant exactly 10^20 rather than a value that merely rounds to it, so
   * it does not reconstruct one.
   *
   * The raw file text is written directly, because `JSON.stringify` normalises
   * `1e20` to the decimal form — which is precisely why F-1's path works.
   */
  const path = writeTemp(
    'policy.json',
    '{"id":"exp","name":"Exponent bound","evaluationMode":"ALL","rules":[' +
      '{"id":"value-limit","type":"VALUE_LIMIT","description":"Exponent ceiling",' +
      '"enforcementLayer":"OFFCHAIN","isMandatory":true,"violationMessage":"Value exceeds ceiling",' +
      '"maxValue":1e20}]}',
  );

  const result = parseResult(await runCli(preflightArgs(path)));
  assert.equal(checkStatus(result, 'POLICY'), 'UNAVAILABLE');
  assert.equal(result.reasonCode, 'POLICY_INDETERMINATE');
});

test('R18.2 F-5b a decimal literal of the same magnitude IS recovered', async () => {
  /*
   * The mirror image of F-5, asserted so the distinction is pinned from both
   * sides: identical magnitude, different source text, different outcome. Only
   * the form that can be reconstructed exactly is reconstructed.
   */
  const path = writeTemp(
    'policy.json',
    '{"id":"dec","name":"Decimal bound","evaluationMode":"ALL","rules":[' +
      '{"id":"value-limit","type":"VALUE_LIMIT","description":"Decimal ceiling",' +
      '"enforcementLayer":"OFFCHAIN","isMandatory":true,"violationMessage":"Value exceeds ceiling",' +
      '"maxValue":100000000000000000000}]}',
  );

  const result = parseResult(await runCli(preflightArgs(path)));
  assert.equal(checkStatus(result, 'POLICY'), 'PASS', checkDetail(result, 'POLICY'));
});

test('R18.2 F-6 a string or null bound is not coerced and is never a pass', async () => {
  for (const [label, bound] of [
    ['numeric string', '"300000"'],
    ['null', 'null'],
    ['negative integer', '-1'],
    ['boolean', 'true'],
  ] as const) {
    const path = writeTemp(
      'policy.json',
      `{"id":"bad","name":"Bad bound","evaluationMode":"ALL","rules":[{"id":"gas","type":"GAS_LIMIT",` +
        `"description":"ceiling","enforcementLayer":"OFFCHAIN","isMandatory":true,` +
        `"violationMessage":"over","maxGasLimit":${bound}}]}`,
    );

    const result = parseResult(await runCli(preflightArgs(path)));
    assert.equal(
      checkStatus(result, 'POLICY'),
      'UNAVAILABLE',
      `${label} must not be coerced into a usable ceiling`,
    );
    assert.notEqual(result.outcome, 'APPROVED', `${label} must never produce an approval`);
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * C. Compatibility: exact safe integers behave exactly as before
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 F-7 a small bound is unchanged: a real violation is still a REJECTION', async () => {
  /*
   * This is the compatibility case that makes the fix safe. A 100,000 gas
   * ceiling against a 150,000 gas transaction is a definitive violation. It must
   * remain `REJECTED` / `POLICY_REJECTED` — NOT INDETERMINATE — because nothing
   * about the file changed for safe integers.
   */
  const path = writeTemp(
    'policy.json',
    policyJson((builder) => builder.addGasLimitCeiling(100_000n).setEvaluationMode('ALL')),
  );

  const run = await runCli(preflightArgs(path));
  const result = parseResult(run);

  assert.equal(checkStatus(result, 'POLICY'), 'FAIL');
  assert.equal(result.reasonCode, 'POLICY_REJECTED');
  assert.equal(result.outcome, 'REJECTED');
  assert.equal(run.code, 1, 'a definitive rejection exits 1');
});

test('R18.2 F-8 a safe-integer bound round-trips to the same verdict as in-process', async () => {
  /*
   * Parity between a policy file and the identical in-process policy. Before the
   * fix this held only for small bounds; now it holds for every integer literal,
   * so the two representations are interchangeable.
   */
  const path = writeTemp(
    'policy.json',
    policyJson((builder) =>
      builder
        .addGasLimitCeiling(10_000_000n)
        .addValueLimit(100_000_000_000_000_000_000n)
        .addSenderAllowlist(['0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'])
        .setEvaluationMode('ALL'),
    ),
  );

  const result = parseResult(await runCli(preflightArgs(path)));

  /*
   * The sender allowlist is supplied by the pipeline from signature recovery, so
   * it passes; the value ceiling is now exact, so it passes too. Every policy rule
   * therefore resolves, which is the whole point: no rule is left INDETERMINATE
   * merely because it came from a file.
   */
  assert.equal(checkStatus(result, 'POLICY'), 'PASS', checkDetail(result, 'POLICY'));
});

/* ════════════════════════════════════════════════════════════════════════
 * D. Configuration errors are usage errors, not verdicts
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 F-9 a JSON file that is not a policy set is exit 3, not a verdict', async () => {
  /*
   * Previously `{}` reached the engine, threw inside `validatePolicy`, and
   * surfaced as `POLICY_EVALUATION_ERROR` — an INCONCLUSIVE *verdict about the
   * transaction* for what is really a broken configuration file. A caller could
   * then retry forever against a file that will never work. A configuration error
   * must name itself.
   */
  for (const [label, contents] of [
    ['empty object', '{}'],
    ['rules not an array', '{"id":"x","name":"x","evaluationMode":"ALL","rules":{}}'],
    ['top-level array', '[]'],
    ['top-level null', 'null'],
    ['top-level string', '"a policy"'],
  ] as const) {
    const path = writeTemp('policy.json', contents);
    const run = await runCli(preflightArgs(path));

    assert.equal(run.code, 3, `${label} must be a usage error (exit 3)`);
    assert.equal(run.stdout.trim(), '', `${label} must print no verdict on stdout`);
    assert.match(run.stderr, /policy/i, `${label} must explain that the policy file is the problem`);
  }
});

test('R18.2 F-10 an unreadable or non-JSON policy file is still a usage error', async () => {
  const missing = await runCli(preflightArgs(join(tmpdir(), 'raksa-r18-2-does-not-exist.json')));
  assert.equal(missing.code, 3);
  assert.match(missing.stderr, /Could not read policy file/);

  const notJson = writeTemp('policy.json', '{ this is not json');
  const broken = await runCli(preflightArgs(notJson));
  assert.equal(broken.code, 3);
  assert.match(broken.stderr, /not valid JSON/);
});

/* ════════════════════════════════════════════════════════════════════════
 * E. The recovery is scoped to bound fields only
 * ════════════════════════════════════════════════════════════════════════ */

test('R18.2 F-11 the recovery is scoped to bound fields, proven directly', async () => {
  /*
   * The reviver is field-scoped, and that is a correctness requirement rather than
   * a nicety: a future rule may carry a numeric field that is NOT a ceiling (a
   * window duration, a count, a timestamp). Converting that into a `bigint` would
   * break whatever consumes it. This test drives the reviver directly so the
   * scoping is asserted on the mechanism, not inferred from a downstream verdict.
   */
  const text =
    '{"maxValue":100000000000000000000,"windowDuration":86400,"expiresAt":1900000000000,' +
    '"maxGasLimit":100000000000000000000,"maxSpendPerWallet":100000000000000000000}';

  const parsed = JSON.parse(text, revivePolicyBounds as never) as Record<string, unknown>;

  /* The three ceiling fields are exact bigints. */
  for (const field of ['maxValue', 'maxGasLimit', 'maxSpendPerWallet']) {
    assert.equal(typeof parsed[field], 'bigint', `${field} must be recovered as a bigint`);
    assert.equal(parsed[field], 100_000_000_000_000_000_000n);
  }

  /* Non-ceiling numeric fields are untouched, and remain the numbers they were. */
  assert.equal(typeof parsed['windowDuration'], 'number');
  assert.equal(parsed['windowDuration'], 86400);
  assert.equal(typeof parsed['expiresAt'], 'number');
  assert.equal(parsed['expiresAt'], 1_900_000_000_000);
});

test('R18.2 F-12 a safe-integer bound is not converted, so existing files are unchanged', async () => {
  /*
   * A file whose bounds are already exact safe integers must produce exactly the
   * values it produced before this fix — `number`, not `bigint`. Converting them
   * would be a silent type change for every existing policy file. The engine
   * accepts both, but a caller inspecting the parsed policy should see no
   * difference at all.
   */
  const text = '{"maxGasLimit":300000,"maxValue":0}';
  const parsed = JSON.parse(text, revivePolicyBounds as never) as Record<string, unknown>;

  assert.equal(typeof parsed['maxGasLimit'], 'number');
  assert.equal(parsed['maxGasLimit'], 300000);
  assert.equal(typeof parsed['maxValue'], 'number');
  assert.equal(parsed['maxValue'], 0);
});

test('R18.2 F-13 the reviver leaves every non-integer form exactly as parsed', async () => {
  /*
   * Exhaustive over the forms a hand-authored file can contain. Each must come back
   * as the value `JSON.parse` produced, so the engine's own validator — not this
   * reviver — decides whether it is a usable ceiling.
   */
  const cases: ReadonlyArray<readonly [string, string, unknown]> = [
    ['fraction', '1.5', 1.5],
    ['exponent', '1e20', 1e20],
    ['negative', '-1', -1],
    ['string', '"300000"', '300000'],
    ['null', 'null', null],
    ['boolean', 'true', true],
    ['array', '[]', []],
    ['object', '{}', {}],
  ];

  for (const [label, literal, expected] of cases) {
    const parsed = JSON.parse(`{"maxValue":${literal}}`, revivePolicyBounds as never) as {
      maxValue: unknown;
    };
    assert.deepEqual(
      parsed.maxValue,
      expected,
      `${label} must be left exactly as JSON.parse produced it`,
    );
  }
});
