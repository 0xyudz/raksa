#!/usr/bin/env node
/**
 * RAKSA — generator for `public/recorded-examples.js`
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS (R15.1, Workstream D)
 * ─────────────────────────────────────────────────────────────────────────────
 * `public/recorded-examples.js` is a tracked asset served to the browser: two
 * recorded preflight vectors (`run1`, `run0`) and four recorded broadcasts. It
 * was produced once by hand and committed, with no generator in the repository.
 * That has two consequences:
 *
 *   1. The asset could not be REGENERATED, so nobody could verify that its
 *      numbers still matched the evidence files they claim to come from.
 *   2. The asset was UNTRACKED-IN-ORIGIN — a reviewer could not tell which of
 *      its fields were copied from evidence and which were written by hand.
 *
 * This script closes both. Every field that exists in a repository evidence
 * file is READ from that file; only the human-written prose (titles, purposes,
 * notes, labels) lives here, in one place, where it can be reviewed as prose.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT READS — tracked evidence only, never secrets
 * ─────────────────────────────────────────────────────────────────────────────
 *   evidence/step2/run1-signed.json                        (tracked)
 *   evidence/step2/run1-preflight.json                     (tracked)
 *   evidence/step2/run0-signed.json                        (tracked)
 *   evidence/step2/run0-preflight.json                     (tracked)
 *   evidence/final/onchain-transactions-verification.json   (tracked)
 *
 * It reads NO `.env`, NO environment variable, NO key file, and performs NO
 * network I/O. The two `-signed.json` files contain ALREADY-SIGNED transaction
 * bytes — public data — not private keys, and this script never signs anything.
 *
 * A final self-check refuses to emit output that contains a token shaped like
 * key material (`privateKey`, `secretKey`, `mnemonic`, ...). If a future edit
 * ever tried to copy a secret into the asset, generation would fail loudly
 * instead of publishing it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────────────────
 *   node scripts/build-recorded-examples.mjs            # rewrite the asset
 *   node scripts/build-recorded-examples.mjs --check    # verify, write nothing
 *
 * `--check` exits 0 when the tracked asset is byte-identical to a fresh
 * regeneration and 1 otherwise. `src/guard-r15-1-recorded-examples.test.ts`
 * runs it, so drift between the evidence and the shipped asset fails the build.
 *
 * The output is deterministic: UTF-8, LF line endings, one trailing newline,
 * two-space JSON indentation. Running it twice produces identical bytes.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const OUTPUT_PATH = resolve(REPO_ROOT, 'public/recorded-examples.js');

/* ════════════════════════════════════════════════════════════════════════
 * Authored prose
 *
 * ONLY text that exists nowhere in a machine-readable evidence file belongs
 * here. Everything numeric or hash-shaped is read from evidence below.
 * ════════════════════════════════════════════════════════════════════════ */

/** The two recorded preflight vectors, in the order they are published. */
const EXAMPLE_PROSE = [
  {
    id: 'run1',
    title: 'run(1) — approved preflight',
    call: 'run(1)',
    /* Checksummed form of the envelope's `to`. Pinned against the decoded
     * envelope by `guard-r15-1-recorded-examples.test.ts`. */
    target: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
    selector: '0xa444f5e9',
    purpose:
      'Calls run(1) on the ChallengeSponsor ReferenceApp. This is the recorded vector that ' +
      'reached APPROVED / ALL_CHECKS_PASSED in live preflight at block 34,435,842. ' +
      'Nothing was broadcast for this envelope.',
    note:
      'Recorded example. A live preflight approval is a verdict about one pinned block: ' +
      'submitted:false, no broadcast, and state may change before any external submission.',
  },
  {
    id: 'run0',
    title: 'run(0) — inconclusive preflight (gas unverifiable)',
    call: 'run(0)',
    target: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
    selector: '0xa444f5e9',
    purpose:
      'Calls run(0) on the ChallengeSponsor ReferenceApp. This is the recorded vector whose ' +
      'live preflight correctly returned INCONCLUSIVE / GAS_UNVERIFIABLE at block 34,435,830 ' +
      'because gas estimation reverted: the call does not execute as written.',
    note:
      'Recorded example. The same signed bytes were later broadcast externally, after ' +
      'explicit owner authorization, as Challenge 02 and were included at block 34,436,810 ' +
      'with receipt status 0x0 (reverted). That later broadcast is separate from the ' +
      'recorded preflight result.',
  },
];

/**
 * The four recorded broadcasts, keyed to the role recorded in
 * `evidence/final/onchain-transactions-verification.json`.
 *
 * `evidenceRole` selects the record; `id`, `label`, `role` and `note` are
 * authored. The distinction matters for the Challenge 02 row: the evidence keys
 * it as role `Challenge02` (its fixture name), while the transaction itself was
 * sent by challenge wallet **A**, which is the role the asset publishes.
 *
 * The hash, block number, receipt status and gas used are READ from the
 * evidence file, and `statusLabel` is derived from `status`.
 */
const BROADCAST_PROSE = [
  {
    evidenceRole: 'A',
    id: 'A',
    label: 'R18.1 A — funded role',
    role: 'A',
    note:
      'Sponsored by ChallengeSponsor; sender native balance unchanged. Executed externally ' +
      'after explicit authorization.',
  },
  {
    evidenceRole: 'B',
    id: 'B',
    label: 'R18.1 B — funded role',
    role: 'B',
    note:
      'Sponsored by ChallengeSponsor; sender native balance unchanged. Executed externally ' +
      'after explicit authorization.',
  },
  {
    evidenceRole: 'C',
    id: 'C',
    label: 'R18.1 C — zero quota role',
    role: 'C',
    note:
      'Preflight predicted REJECTED / SPONSOR_DECLINED. The node still accepted it; it was ' +
      'included and reverted, and C paid its own gas.',
  },
  {
    evidenceRole: 'Challenge02',
    id: 'challenge02',
    label: 'Challenge 02 — run(0) vector',
    role: 'A',
    note:
      'Same bytes as the recorded run(0) example. Preflight was INCONCLUSIVE / ' +
      'GAS_UNVERIFIABLE. Broadcast externally on explicit authorization; sponsor paid, ' +
      'sender paid nothing, and the per-sender budget moved from 0.0185 to 0.017 PROS.',
  },
];

/**
 * Receipt status to human label.
 *
 * Deliberately a closed map with no default: an unknown status is refused, not
 * guessed. `0x0` is NOT called "failed" — the transaction was included and
 * reverted, which is a real, paid outcome.
 */
const STATUS_LABELS = new Map([
  ['0x1', 'success'],
  ['0x0', 'included and reverted'],
]);

/**
 * The block comment at the top of the asset.
 *
 * Kept verbatim from the committed asset so regeneration is byte-for-byte and
 * the shipped file does not change. The machine-readable sources the broadcast
 * rows are actually read from are named in `BROADCAST_SOURCE` below; the two
 * prose reports this header cites are the human-readable record of the same
 * events.
 */
const HEADER = [
  '/*',
  ' * RAKSA — recorded example envelopes and recorded broadcasts.',
  ' *',
  ' * Generated from repository evidence files:',
  ' *   evidence/step2/run1-signed.json, run1-preflight.json',
  ' *   evidence/step2/run0-signed.json, run0-preflight.json',
  ' *   reports/R18.1/ONCHAIN_EVIDENCE.md, reports/STEP2/CHALLENGE_02_RESULT.md',
  ' *',
  ' * These are recorded test vectors and historical records. They are NOT live',
  ' * state, NOT proof of current chain conditions, and contain NO key material:',
  ' * signed envelopes are already-signed transaction bytes, not private keys.',
  ' */',
];

/** Where the broadcast rows are read from. Tracked, machine-readable. */
const BROADCAST_SOURCE = 'evidence/final/onchain-transactions-verification.json';

/* ════════════════════════════════════════════════════════════════════════
 * Reading evidence — fail closed
 * ════════════════════════════════════════════════════════════════════════ */

/** Read a tracked JSON evidence file, or throw with the path named. */
function readJson(relativePath) {
  const absolute = resolve(REPO_ROOT, relativePath);
  let text;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch (error) {
    throw new Error(
      `build-recorded-examples: cannot read ${relativePath} (${error.code ?? error.message})`,
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`build-recorded-examples: ${relativePath} is not valid JSON`);
  }
}

/**
 * Read a required field.
 *
 * No default and no coercion: a missing field is a hard failure, because a
 * silently emitted `undefined` would become `null` in JSON and the asset would
 * then assert something the evidence never said.
 */
function requireField(source, object, key, expectedType) {
  if (typeof object !== 'object' || object === null) {
    throw new Error(`build-recorded-examples: ${source} is not an object`);
  }
  const value = object[key];
  if (typeof value !== expectedType) {
    throw new Error(
      `build-recorded-examples: ${source}.${key} must be a ${expectedType}, got ${typeof value}`,
    );
  }
  return value;
}

/* ════════════════════════════════════════════════════════════════════════
 * Building the two arrays
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Project one recorded preflight result onto the fields the asset publishes.
 *
 * The projection is EXACT: `JSON.stringify` of the result equals the `recorded`
 * object in the committed asset, key for key and in the same order. Fields that
 * the asset deliberately drops (check `detail`, `code`, `delegatedTo`; sponsor
 * observation `explanation`, `blockTag`, `verified`, `failureKind`; the long
 * activation/watermark explanations) are dropped HERE, in one visible place.
 */
function projectRecorded(preflight, signed, source) {
  const evidence = requireField(source, preflight, 'evidence', 'object');
  const checks = requireField(source, preflight, 'checks', 'object');
  const observations = requireField(source, preflight, 'sponsorObservations', 'object');
  const guarantees = requireField(source, preflight, 'guarantees', 'object');
  const activation = requireField(`${source}.evidence`, evidence, 'activation', 'object');
  const watermark = requireField(`${source}.evidence`, evidence, 'watermark', 'object');

  return {
    outcome: requireField(source, preflight, 'outcome', 'string'),
    reasonCode: requireField(source, preflight, 'reasonCode', 'string'),
    reason: requireField(source, preflight, 'reason', 'string'),
    blockNumber: requireField(`${source}.evidence`, evidence, 'blockNumber', 'string'),
    blockTag: requireField(`${source}.evidence`, evidence, 'blockTag', 'string'),
    blockHash: requireField(`${source}.evidence`, evidence, 'blockHash', 'string'),
    snapshotAtomic: requireField(`${source}.evidence`, evidence, 'snapshotAtomic', 'boolean'),
    checks: checks.map((entry, index) => ({
      name: requireField(`${source}.checks[${index}]`, entry, 'name', 'string'),
      status: requireField(`${source}.checks[${index}]`, entry, 'status', 'string'),
      mandatory: requireField(`${source}.checks[${index}]`, entry, 'mandatory', 'boolean'),
    })),
    gas: evidence.gas,
    simulation: evidence.simulation,
    activation: {
      status: requireField(`${source}.evidence.activation`, activation, 'status', 'string'),
      authoritative: requireField(
        `${source}.evidence.activation`,
        activation,
        'authoritative',
        'boolean',
      ),
      blocking: requireField(`${source}.evidence.activation`, activation, 'blocking', 'boolean'),
    },
    watermark: {
      verdict: requireField(`${source}.evidence.watermark`, watermark, 'verdict', 'string'),
      blocking: requireField(`${source}.evidence.watermark`, watermark, 'blocking', 'boolean'),
    },
    sponsorObservations: observations.map((entry, index) => ({
      state: requireField(
        `${source}.sponsorObservations[${index}]`,
        entry,
        'state',
        'string',
      ),
      /* `value` is heterogeneous by design (boolean, string or object). */
      value: entry.value,
    })),
    guarantees,
    /*
     * The three fields below are CONSTANT for a preflight record and are stated
     * rather than read: the recorded result is a preflight, so nothing was
     * submitted and nothing was broadcast. They are restated here so the asset
     * carries the guarantee explicitly instead of relying on the reader to
     * infer it from the word "preflight".
     */
    submitted: false,
    transactionHash: requireField(`${source}.evidence`, evidence, 'transactionHash', 'string'),
    sender: requireField(`${source}.evidence`, evidence, 'sender', 'string'),
    payer: requireField(`${source}.evidence`, evidence, 'payer', 'string'),
    /* `role` lives in the signed record, not in the preflight result. */
    role: requireField(`${source} (signed)`, signed, 'role', 'string'),
    broadcast: false,
  };
}

/** Build the published example array. */
function buildExamples() {
  return EXAMPLE_PROSE.map((prose) => {
    const signedPath = `evidence/step2/${prose.id}-signed.json`;
    const preflightPath = `evidence/step2/${prose.id}-preflight.json`;
    const signed = readJson(signedPath);
    const preflight = readJson(preflightPath);

    return {
      id: prose.id,
      title: prose.title,
      call: prose.call,
      target: prose.target,
      selector: prose.selector,
      purpose: prose.purpose,
      note: prose.note,
      envelope: requireField(signedPath, signed, 'serialized', 'string'),
      byteLength: requireField(signedPath, signed, 'byteLength', 'number'),
      sender: requireField(signedPath, signed, 'sender', 'string'),
      payer: requireField(signedPath, signed, 'payer', 'string'),
      role: requireField(signedPath, signed, 'role', 'string'),
      transactionHash: requireField(signedPath, signed, 'transactionHash', 'string'),
      verified: requireField(signedPath, signed, 'verified', 'boolean'),
      broadcast: requireField(signedPath, signed, 'broadcast', 'boolean'),
      recorded: projectRecorded(preflight, signed, preflightPath),
      source: `${signedPath} + ${preflightPath}`,
    };
  });
}

/** Build the published broadcast array from the on-chain verification file. */
function buildBroadcasts() {
  const verification = readJson(BROADCAST_SOURCE);
  const transactions = requireField(BROADCAST_SOURCE, verification, 'transactions', 'object');

  return BROADCAST_PROSE.map((prose) => {
    const match = transactions.find((entry) => entry.role === prose.evidenceRole);
    if (match === undefined) {
      throw new Error(
        `build-recorded-examples: ${BROADCAST_SOURCE} has no transaction with role ` +
          `"${prose.evidenceRole}"`,
      );
    }
    const where = `${BROADCAST_SOURCE} (role ${prose.evidenceRole})`;
    const status = requireField(where, match, 'status', 'string');
    const statusLabel = STATUS_LABELS.get(status);
    if (statusLabel === undefined) {
      throw new Error(
        `build-recorded-examples: ${where} has receipt status "${status}", which this ` +
          'generator has no label for. Add it deliberately rather than guessing.',
      );
    }

    return {
      id: prose.id,
      label: prose.label,
      role: prose.role,
      transactionHash: requireField(where, match, 'hash', 'string'),
      blockNumber: requireField(where, match, 'blockNumber', 'string'),
      status,
      statusLabel,
      gasUsed: requireField(where, match, 'gasUsed', 'string'),
      note: prose.note,
    };
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * Rendering
 * ════════════════════════════════════════════════════════════════════════ */

/** Indent every line of a JSON block by two spaces. */
function indentBlock(text) {
  return text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
}

/**
 * Render one `globalThis.<NAME> = Object.freeze([...]);` assignment.
 *
 * The array is emitted as an object-per-line JSON block, indented by two
 * spaces, which is what the committed asset contains.
 */
function renderAssignment(name, entries) {
  const body = entries.map((entry) => indentBlock(JSON.stringify(entry, null, 2))).join(',\n');
  return `globalThis.${name} = Object.freeze([\n${body}\n]);`;
}

/**
 * The complete asset text.
 *
 * Deterministic: no timestamp, no environment value, no ordering that depends
 * on filesystem iteration. Two runs produce identical bytes.
 */
export function renderRecordedExamples() {
  const parts = [
    ...HEADER,
    renderAssignment('RAKSA_RECORDED_EXAMPLES', buildExamples()),
    renderAssignment('RAKSA_RECORDED_BROADCASTS', buildBroadcasts()),
  ];
  return `${parts.join('\n')}\n`;
}

/**
 * Refuse to emit anything that looks like key material.
 *
 * The asset legitimately contains 32-byte hashes and signed transaction bytes;
 * it must never contain a key, a seed, or a mnemonic. This is a last-line check
 * on the FINISHED text, so it also covers fields added later.
 */
const FORBIDDEN_TOKENS = [
  'privatekey',
  'private_key',
  'secretkey',
  'secret_key',
  'mnemonic',
  'seedphrase',
  'seed_phrase',
];

function assertNoKeyMaterial(text) {
  const lowered = text.toLowerCase();
  for (const token of FORBIDDEN_TOKENS) {
    if (lowered.includes(token)) {
      throw new Error(
        `build-recorded-examples: refusing to write an asset containing "${token}". ` +
          'The recorded examples must never carry key material.',
      );
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * Entry point
 * ════════════════════════════════════════════════════════════════════════ */

function main(argv) {
  const checkOnly = argv.includes('--check');

  let rendered;
  try {
    rendered = renderRecordedExamples();
    assertNoKeyMaterial(rendered);
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error));
    return 1;
  }

  if (checkOnly) {
    let existing;
    try {
      existing = readFileSync(OUTPUT_PATH, 'utf8');
    } catch (error) {
      console.error(
        `build-recorded-examples: cannot read public/recorded-examples.js ` +
          `(${error.code ?? error.message})`,
      );
      return 1;
    }
    if (existing === rendered) {
      console.log(
        `recorded-examples.js is up to date (${Buffer.byteLength(rendered, 'utf8')} bytes, ` +
          `${rendered.split('\n').length - 1} lines).`,
      );
      return 0;
    }
    const expectedLines = rendered.split('\n');
    const actualLines = existing.split('\n');
    const index = expectedLines.findIndex((line, i) => line !== actualLines[i]);
    console.error('build-recorded-examples: public/recorded-examples.js is STALE.');
    console.error(
      `  first difference at line ${index + 1}: ` +
        `expected ${JSON.stringify(expectedLines[index])}, ` +
        `found ${JSON.stringify(actualLines[index])}`,
    );
    console.error('  regenerate with: node scripts/build-recorded-examples.mjs');
    return 1;
  }

  writeFileSync(OUTPUT_PATH, rendered, 'utf8');
  console.log(
    `wrote public/recorded-examples.js (${Buffer.byteLength(rendered, 'utf8')} bytes, ` +
      `${rendered.split('\n').length - 1} lines)`,
  );
  return 0;
}

/*
 * Run only when invoked as a script, so importing this module in a test does
 * not rewrite a tracked file as a side effect.
 */
const invokedDirectly =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
