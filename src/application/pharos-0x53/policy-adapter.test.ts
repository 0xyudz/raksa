/**
 * RAKSA — R12.3b: Native transaction → legacy policy view adapter — test suite
 *
 * Read-only and offline. No network, no keys, no signing, no chain state.
 *
 * ── WHAT IS BEING PROVEN ────────────────────────────────────────────────
 * That `toLegacyPolicyView` is a deterministic, field-explicit, loss-accounted
 * projection, and that it is STRUCTURALLY INCAPABLE of laundering a
 * caller-supplied address into a verified identity.
 *
 * ── ORACLE DISCIPLINE ───────────────────────────────────────────────────
 * Expected values here are of three kinds, and no others:
 *   (a) the value literally present on the input object (identity mapping), or
 *   (b) the value published in the official specification's test vector
 *       (PharosNetwork/pharos-proposal@64682a4, §Test Cases), or
 *   (c) a LOGICAL CONSEQUENCE of the adapter's documented contract, stated in
 *       the test itself.
 *
 * No expected value is derived from the adapter's own output.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────
 * `package.json` is frozen and its `test` script enumerates explicit paths, so
 * this suite is not picked up by `npm test`. Run it directly:
 *
 *     npx tsc && node --test dist/application/pharos-0x53/policy-adapter.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import type { NativeSponsoredTransaction } from '../native-sponsored-transaction/protocol.js';
import { decodeNativeSponsoredTransaction } from './index.js';
import * as adapterModule from './policy-adapter.js';
import {
  LEGACY_PROJECTION_LIMITATIONS,
  MAPPED_LEGACY_FIELDS,
  PolicyAdapterError,
  UNMAPPED_LEGACY_FIELDS,
  toLegacyPolicyView,
} from './policy-adapter.js';
import { validatePolicy } from '../../guard.js';
import type { PolicySet, SponsoredTransaction } from '../../types.js';

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures
 *
 * Two structs: one with a target (a call), one without (contract creation).
 * They are plain object literals rather than encoder output, because this
 * suite tests MAPPING, not encoding — encoding is R12.2/R12.3a's subject and
 * was cross-validated there.
 * ════════════════════════════════════════════════════════════════════════ */

/** A call: `to` present. */
const CALL_TX: NativeSponsoredTransaction = {
  chainId: 688689n,
  nonce: 7n,
  maxPriorityFeePerGas: 1_000_000_000n,
  maxFeePerGas: 2_000_000_000n,
  gasLimit: 21000n,
  to: '0x1563915e194d8cfba1943570603f7606a3115508',
  value: 12345n,
  data: '0xa9059cbb',
  accessList: [],
  payer: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
  payerData: '0x',
  senderSignature: {
    yParity: 1,
    r: `0x${'11'.repeat(32)}`,
    s: `0x${'22'.repeat(32)}`,
  },
};

/** Contract creation: `to` is an explicit `null`. */
const CREATION_TX: NativeSponsoredTransaction = {
  ...CALL_TX,
  to: null,
};

/**
 * The official specification vector, decoded by the cross-validated R12.2
 * decoder. Used to prove the adapter consumes a REAL protocol object, not only
 * hand-built fixtures.
 *
 * Source: PharosNetwork/pharos-proposal@64682a4, proposals/sponsored_transaction.md
 *         §Test Cases -> `signed_transaction`.
 */
const SPEC_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508' +
  'b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d4011' +
  '6344bea784813e3edc06c12297b69c28bb517609c3da324f00' +
  '01' +
  'a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' +
  'a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

/** Build a structurally-valid native tx with one field overridden. */
function withField(overrides: Partial<Record<string, unknown>>): NativeSponsoredTransaction {
  return { ...CALL_TX, ...overrides } as unknown as NativeSponsoredTransaction;
}

/* ════════════════════════════════════════════════════════════════════════
 * M — every supported field mapping
 * ════════════════════════════════════════════════════════════════════════ */

test('M-1 all nine mapped legacy fields are populated with the documented values', () => {
  const view = toLegacyPolicyView(CALL_TX);

  assert.equal(view.type, 0x53, 'type is the native TX_TYPE constant');
  assert.equal(view.chainId, 688689, 'chainId maps to a number');
  assert.equal(view.nonce, 7, 'nonce maps to a number');
  assert.equal(view.gasPrice, 2_000_000_000n, 'gasPrice <- maxFeePerGas');
  assert.equal(view.gasLimit, 21000n, 'gasLimit is an identity map');
  assert.equal(view.value, 12345n, 'value is an identity map');
  assert.equal(view.data, '0xa9059cbb', 'data is an identity map');
  assert.equal(view.payer, CALL_TX.payer, 'payer is an identity map');
  assert.equal(view.to, CALL_TX.to, 'to is an identity map when present');
});

test('M-2 the output key set is exactly the documented mapped set', () => {
  const view = toLegacyPolicyView(CALL_TX);
  assert.deepEqual(Object.keys(view).sort(), [...MAPPED_LEGACY_FIELDS].sort());
});

test('M-3 gasPrice is projected from maxFeePerGas, never from the priority fee', () => {
  // The two native fees are deliberately different, so the projection is
  // observable: if gasPrice were taken from maxPriorityFeePerGas, this fails.
  const view = toLegacyPolicyView(CALL_TX);
  assert.equal(view.gasPrice, CALL_TX.maxFeePerGas);
  assert.notEqual(view.gasPrice, CALL_TX.maxPriorityFeePerGas);
});

test('M-4 type is the literal 0x53, matching the native model constant', () => {
  assert.equal(toLegacyPolicyView(CREATION_TX).type, 0x53);
});

test('M-5 the adapter consumes the real decoded SPEC vector', () => {
  const tx = decodeNativeSponsoredTransaction(SPEC_SIGNED_TRANSACTION);
  const view = toLegacyPolicyView(tx);

  // Expected values are the SPEC's published §Test Cases fields.
  assert.equal(view.type, 0x53);
  assert.equal(view.chainId, 1337);
  assert.equal(view.nonce, 0);
  assert.equal(view.gasPrice, 10n, 'SPEC max_fee_per_gas = 10');
  assert.equal(view.gasLimit, 50000n, 'SPEC gas_limit = 50000');
  assert.equal(view.value, 0n, 'SPEC value = 0');
  assert.equal(view.data, '0x6000', 'SPEC data = 0x6000');
  assert.equal(view.payer, '0x1563915e194d8cfba1943570603f7606a3115508');
  assert.equal('to' in view, false, 'SPEC to = 0x means contract creation');
});

/* ════════════════════════════════════════════════════════════════════════
 * N — numeric boundary preservation
 * ════════════════════════════════════════════════════════════════════════ */

test('N-1 chainId and nonce at Number.MAX_SAFE_INTEGER are preserved exactly', () => {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const view = toLegacyPolicyView(withField({ chainId: max, nonce: max }));
  assert.equal(view.chainId, Number.MAX_SAFE_INTEGER);
  assert.equal(view.nonce, Number.MAX_SAFE_INTEGER);
  assert.equal(BigInt(view.chainId), max, 'round-trips back to the same bigint');
  assert.equal(BigInt(view.nonce), max, 'round-trips back to the same bigint');
});

test('N-2 chainId above 2^53-1 is refused, never silently rounded', () => {
  const unsafe = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
  assert.throws(
    () => toLegacyPolicyView(withField({ chainId: unsafe })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'INTEGER_NOT_SAFE',
  );
});

test('N-3 nonce above 2^53-1 is refused, never silently rounded', () => {
  const unsafe = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
  assert.throws(
    () => toLegacyPolicyView(withField({ nonce: unsafe })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'INTEGER_NOT_SAFE',
  );
});

test('N-4 a full uint64 maximum is refused rather than truncated', () => {
  // 2^64 - 1 is a legal uint64 and would be badly rounded by Number().
  const uint64Max = 2n ** 64n - 1n;
  assert.throws(
    () => toLegacyPolicyView(withField({ chainId: uint64Max })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'INTEGER_NOT_SAFE',
  );
});

test('N-5 a negative chainId is refused, not coerced', () => {
  assert.throws(
    () => toLegacyPolicyView(withField({ chainId: -1n })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'NEGATIVE_INTEGER',
  );
});

test('N-6 a negative nonce is refused, not coerced', () => {
  assert.throws(
    () => toLegacyPolicyView(withField({ nonce: -1n })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'NEGATIVE_INTEGER',
  );
});

test('N-7 bigint fields keep full precision (no Number conversion)', () => {
  // uint256-scale values must survive untouched: they are bigint end to end.
  const huge = 2n ** 256n - 1n;
  const view = toLegacyPolicyView(
    withField({ value: huge, gasLimit: huge, maxFeePerGas: huge }),
  );
  assert.equal(view.value, huge);
  assert.equal(view.gasLimit, huge);
  assert.equal(view.gasPrice, huge);
  assert.equal(typeof view.value, 'bigint');
  assert.equal(typeof view.gasLimit, 'bigint');
  assert.equal(typeof view.gasPrice, 'bigint');
});

test('N-8 zero values are preserved as zero, not replaced by a default', () => {
  const view = toLegacyPolicyView(withField({ nonce: 0n, value: 0n, gasLimit: 0n }));
  assert.equal(view.nonce, 0);
  assert.equal(view.value, 0n);
  assert.equal(view.gasLimit, 0n);
});

/* ════════════════════════════════════════════════════════════════════════
 * A — address preservation
 * ════════════════════════════════════════════════════════════════════════ */

test('A-1 a lower-case address is passed through verbatim (no re-checksumming)', () => {
  const lower = '0x1563915e194d8cfba1943570603f7606a3115508';
  const view = toLegacyPolicyView(withField({ to: lower, payer: lower }));
  assert.equal(view.to, lower, 'to must not be re-cased');
  assert.equal(view.payer, lower, 'payer must not be re-cased');
});

test('A-2 a mixed-case (checksummed) address is passed through verbatim', () => {
  const checksummed = '0x1563915E194D8CfBA1943570603F7606A3115508';
  const view = toLegacyPolicyView(withField({ to: checksummed, payer: checksummed }));
  assert.equal(view.to, checksummed);
  assert.equal(view.payer, checksummed);
});

test('A-3 the payer address is byte-identical to the input', () => {
  const view = toLegacyPolicyView(CALL_TX);
  assert.equal(view.payer, CALL_TX.payer);
  assert.equal(view.payer.length, 42);
});

test('A-4 a non-hex payer is refused rather than mapped', () => {
  assert.throws(
    () => toLegacyPolicyView(withField({ payer: 'not-an-address' })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * Z — null versus absent distinctions
 * ════════════════════════════════════════════════════════════════════════ */

test('Z-1 native to === null yields an ABSENT to key, not undefined-as-value', () => {
  const view = toLegacyPolicyView(CREATION_TX);
  assert.equal('to' in view, false, 'the key must be absent, not present-and-undefined');
  assert.equal(view.to, undefined);
});

test('Z-2 a present target yields a PRESENT to key', () => {
  const view = toLegacyPolicyView(CALL_TX);
  assert.equal('to' in view, true);
  assert.equal(view.to, CALL_TX.to);
});

test('Z-3 absent and null are distinguishable through key presence', () => {
  // This is the whole point of the null -> absent projection: a consumer can
  // tell "contract creation" from "a target exists" without a sentinel value.
  const creation = toLegacyPolicyView(CREATION_TX);
  const call = toLegacyPolicyView(CALL_TX);
  assert.notEqual('to' in creation, 'to' in call);
});

test('Z-4 native to === undefined is REFUSED (intent must be explicit)', () => {
  // The native model documents that undefined is rejected because the intent
  // must be explicit. Mapping it would substitute an intent.
  const missing = { ...CALL_TX } as Record<string, unknown>;
  delete missing.to;
  assert.throws(
    () => toLegacyPolicyView(missing as unknown as NativeSponsoredTransaction),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * U — unsupported fields and deliberate omissions
 * ════════════════════════════════════════════════════════════════════════ */

test('U-1 v, r and s are never populated', () => {
  const view = toLegacyPolicyView(CALL_TX);
  for (const field of UNMAPPED_LEGACY_FIELDS) {
    assert.equal(field in view, false, `${field} must not be present on the view`);
  }
});

test('U-2 the signature fields are omitted even though their TS types are compatible', () => {
  // r and s are Hex on both models — type compatibility is exactly the trap.
  // The adapter must refuse the temptation structurally.
  const view = toLegacyPolicyView(CALL_TX);
  assert.equal('r' in view, false);
  assert.equal('s' in view, false);
  assert.equal('v' in view, false);
});

test('U-3 accessList and payerData are not copied onto the legacy view', () => {
  const tx = withField({
    accessList: [
      { address: '0x1563915e194d8cfba1943570603f7606a3115508', storageKeys: [`0x${'33'.repeat(32)}`] },
    ],
    payerData: `0x${'44'.repeat(65)}`,
  });
  const view = toLegacyPolicyView(tx) as Record<string, unknown>;
  assert.equal('accessList' in view, false);
  assert.equal('payerData' in view, false);
});

test('U-4 maxFeePerGas and maxPriorityFeePerGas are not invented as legacy fields', () => {
  const view = toLegacyPolicyView(CALL_TX) as Record<string, unknown>;
  assert.equal('maxFeePerGas' in view, false);
  assert.equal('maxPriorityFeePerGas' in view, false);
});

test('U-5 the limitation record covers every non-identity mapping', () => {
  const nativeFields = LEGACY_PROJECTION_LIMITATIONS.map((entry) => entry.nativeField);
  for (const field of [
    'maxPriorityFeePerGas',
    'accessList',
    'payerData',
    'maxFeePerGas',
    'senderSignature.yParity',
    'senderSignature.r',
    'senderSignature.s',
    'to',
    'chainId',
    'nonce',
  ]) {
    assert.ok(nativeFields.includes(field), `${field} must be documented in the limitation record`);
  }
});

test('U-6 every limitation entry carries a non-empty reason', () => {
  for (const entry of LEGACY_PROJECTION_LIMITATIONS) {
    assert.ok(entry.reason.length > 20, `${entry.nativeField} needs a real explanation`);
    assert.ok(['DROPPED', 'PROJECTED', 'OMITTED'].includes(entry.kind));
  }
});

test('U-7 the limitation record is frozen and cannot be edited at runtime', () => {
  assert.equal(Object.isFrozen(LEGACY_PROJECTION_LIMITATIONS), true);
  assert.equal(Object.isFrozen(MAPPED_LEGACY_FIELDS), true);
  assert.equal(Object.isFrozen(UNMAPPED_LEGACY_FIELDS), true);
});

/* ════════════════════════════════════════════════════════════════════════
 * F — no fabrication, no silent defaults
 * ════════════════════════════════════════════════════════════════════════ */

test('F-1 no field is defaulted when its input is missing', () => {
  // Every required field must be present or the mapping refuses. There is no
  // "fall back to zero" behaviour to test against, so this asserts the refusal.
  for (const field of ['chainId', 'nonce', 'maxFeePerGas', 'gasLimit', 'value', 'data', 'payer']) {
    const broken = { ...CALL_TX } as Record<string, unknown>;
    delete broken[field];
    assert.throws(
      () => toLegacyPolicyView(broken as unknown as NativeSponsoredTransaction),
      (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
      `omitting ${field} must be refused, not defaulted`,
    );
  }
});

test('F-2 a wrong runtime type is refused, not coerced', () => {
  assert.throws(
    () => toLegacyPolicyView(withField({ gasLimit: 21000 })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
  );
  assert.throws(
    () => toLegacyPolicyView(withField({ data: 123 })),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
  );
});

test('F-3 the output contains no extra keys beyond the mapped set', () => {
  const view = toLegacyPolicyView(CREATION_TX) as Record<string, unknown>;
  const mapped = new Set<string>(MAPPED_LEGACY_FIELDS);
  for (const key of Object.keys(view)) {
    assert.ok(mapped.has(key), `unexpected key ${key} on the legacy view`);
  }
});

test('F-4 an unknown extra input property is not carried into the output', () => {
  const tx = withField({ sender: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef', junk: 42 });
  const view = toLegacyPolicyView(tx) as Record<string, unknown>;
  assert.equal('sender' in view, false);
  assert.equal('junk' in view, false);
});

/* ════════════════════════════════════════════════════════════════════════
 * D — determinism and purity
 * ════════════════════════════════════════════════════════════════════════ */

test('D-1 repeated mapping of the same input is deep-equal', () => {
  assert.deepEqual(toLegacyPolicyView(CALL_TX), toLegacyPolicyView(CALL_TX));
  assert.deepEqual(toLegacyPolicyView(CREATION_TX), toLegacyPolicyView(CREATION_TX));
});

test('D-2 the input object is not mutated', () => {
  const snapshot = JSON.parse(
    JSON.stringify(CALL_TX, (_key, value) => (typeof value === 'bigint' ? `${value}n` : value)),
  );
  toLegacyPolicyView(CALL_TX);
  const after = JSON.parse(
    JSON.stringify(CALL_TX, (_key, value) => (typeof value === 'bigint' ? `${value}n` : value)),
  );
  assert.deepEqual(after, snapshot);
});

test('D-3 each call returns a fresh object (no shared mutable state)', () => {
  const first = toLegacyPolicyView(CALL_TX);
  const second = toLegacyPolicyView(CALL_TX);
  assert.notEqual(first, second, 'two calls must not return the same reference');
});

test('D-4 mutating the returned view does not affect the next result', () => {
  const first = toLegacyPolicyView(CALL_TX);
  first.gasLimit = 0n;
  const second = toLegacyPolicyView(CALL_TX);
  assert.equal(second.gasLimit, CALL_TX.gasLimit);
});

/* ════════════════════════════════════════════════════════════════════════
 * L — legacy transaction incompatibility
 * ════════════════════════════════════════════════════════════════════════ */

test('L-1 a legacy SponsoredTransaction cannot be mapped as if it were native', () => {
  // The legacy shape has gasPrice/v but no maxFeePerGas, payerData or
  // senderSignature. Feeding it in must be a refusal, not a half-filled view.
  const legacy: SponsoredTransaction = {
    type: 0x53,
    chainId: 688689,
    nonce: 7,
    gasPrice: 2_000_000_000n,
    gasLimit: 21000n,
    to: '0x1563915e194d8cfba1943570603f7606a3115508',
    value: 12345n,
    data: '0xa9059cbb',
    payer: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
    v: 27,
    r: `0x${'11'.repeat(32)}`,
    s: `0x${'22'.repeat(32)}`,
  };

  assert.throws(
    () => toLegacyPolicyView(legacy as unknown as NativeSponsoredTransaction),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
  );
});

test('L-2 a legacy transaction is never upgraded by inventing native fields', () => {
  // Same shape, but with the native fee field added. It still must not map,
  // because `chainId` is a `number` on the legacy model and `senderSignature`
  // is absent. The adapter refuses rather than synthesising the remainder,
  // which is the property under test: it does not "fill in" the difference
  // between the two models.
  const partialLegacy = {
    type: 0x53,
    chainId: 688689,
    nonce: 7,
    maxFeePerGas: 2_000_000_000n,
    gasLimit: 21000n,
    value: 12345n,
    data: '0xa9059cbb',
    payer: '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a',
    v: 27,
    r: `0x${'11'.repeat(32)}`,
    s: `0x${'22'.repeat(32)}`,
  };

  assert.throws(
    () => toLegacyPolicyView(partialLegacy as unknown as NativeSponsoredTransaction),
    (error: unknown) => error instanceof PolicyAdapterError && error.code === 'MALFORMED_INPUT',
    'a legacy-shaped object must be refused, not partially mapped',
  );
});

test('L-3 legacy v/r/s are never carried over even when every mapped field is valid', () => {
  // Start from a genuinely native struct (so mapping succeeds) but attach the
  // legacy signature fields. The output must contain none of them: the adapter
  // builds its result field-by-field and never spreads the input.
  const withLegacySignature = {
    ...CALL_TX,
    v: 27,
    r: `0x${'11'.repeat(32)}`,
    s: `0x${'22'.repeat(32)}`,
  } as unknown as NativeSponsoredTransaction;

  const view = toLegacyPolicyView(withLegacySignature) as Record<string, unknown>;
  assert.equal('v' in view, false);
  assert.equal('r' in view, false);
  assert.equal('s' in view, false);
});

/* ════════════════════════════════════════════════════════════════════════
 * S — sender trust invariant
 *
 * The security core of this revision. The adapter must be structurally unable
 * to produce a verified identity.
 * ════════════════════════════════════════════════════════════════════════ */

test('S-1 a caller-injected sender never appears on the legacy view', () => {
  const attacker = '0x000000000000000000000000000000000000dEaD';
  const tampered = withField({ sender: attacker, from: attacker, verifiedSender: attacker });
  const view = toLegacyPolicyView(tampered) as Record<string, unknown>;

  assert.equal('sender' in view, false);
  assert.equal('from' in view, false);
  assert.equal('verifiedSender' in view, false);
});

test('S-2 the adapter output alone cannot satisfy SENDER_ALLOWLIST', () => {
  // The decisive test: a mapping alone must leave the rule INDETERMINATE.
  // If the adapter ever exposed a sender, this would flip to PASS/FAIL.
  const attacker = '0x000000000000000000000000000000000000dEaD';
  const tampered = withField({ sender: attacker, verifiedSender: attacker });
  const view = toLegacyPolicyView(tampered);

  const policySet: PolicySet = {
    id: 'p-sender',
    name: 'sender allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-sender',
        type: 'SENDER_ALLOWLIST',
        description: 'only the attacker may send',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'sender not allowed',
        allowedSenders: [attacker],
      },
    ],
  };

  const result = validatePolicy(view, policySet);
  const rule = result.ruleResults[0];
  assert.equal(rule.status, 'INDETERMINATE', 'mapping alone must never yield a sender verdict');
  assert.equal(result.conclusive, false, 'an unevaluated mandatory rule is never conclusive');
  assert.equal(result.passed, false, 'an unevaluated rule is never a pass');
});

test('S-3 the adapter takes exactly one parameter (no sender argument exists)', () => {
  assert.equal(toLegacyPolicyView.length, 1, 'a sender parameter would show up as extra arity');
});

test('S-4 no exported function is sender-related', () => {
  // Enumerate the module's real runtime exports. Anything whose name suggests
  // it accepts, marks, or returns a verified identity would appear here.
  const exportedFunctions = Object.entries(adapterModule)
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name);

  assert.deepEqual(
    exportedFunctions.sort(),
    ['PolicyAdapterError', 'toLegacyPolicyView'],
    'the adapter exports exactly one mapping function and one error class',
  );

  for (const name of Object.keys(adapterModule)) {
    assert.equal(
      /sender|verified|verify|recover|identity/i.test(name),
      false,
      `export ${name} suggests sender handling; the adapter must expose none`,
    );
  }
});

test('S-5 the adapter calls no signature-recovery routine', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = resolve(here, '../../../src/application/pharos-0x53/policy-adapter.ts');
  const source = readFileSync(sourcePath, 'utf8');
  const code = stripComments(source);

  for (const forbidden of [
    'recoverSender',
    'recoverPayer',
    'verifySenderFromEnvelope',
    'verifySenderFromTransaction',
    'computeSenderDigest',
    'computePayerDigest',
    'ecrecover',
    'secp256k1',
  ]) {
    assert.equal(
      code.includes(forbidden),
      false,
      `adapter code must not reference ${forbidden}`,
    );
  }
});

test('S-6 the adapter imports no recovery, digest, validation or encoding module', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = resolve(here, '../../../src/application/pharos-0x53/policy-adapter.ts');
  const source = readFileSync(sourcePath, 'utf8');

  const specifiers = [...source.matchAll(/from\s*'([^']+)'/g)]
    .map((match) => match[1])
    .filter((value): value is string => typeof value === 'string');

  for (const specifier of specifiers) {
    for (const forbidden of [
      'recovery.js',
      'digests.js',
      'validation.js',
      'signing.js',
      'transaction-encoder.js',
      'transaction-hash.js',
      'rlp-decoder.js',
      'sender-recovery.js',
      'guard.js',
      'middleware.js',
      'sponsor-service.js',
      'viem',
    ]) {
      assert.equal(
        specifier.includes(forbidden),
        false,
        `adapter must not import ${forbidden} (found ${specifier})`,
      );
    }
  }
});

test('S-7 the word verifiedSender appears nowhere in the adapter code', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = resolve(here, '../../../src/application/pharos-0x53/policy-adapter.ts');
  const source = readFileSync(sourcePath, 'utf8');
  const code = stripComments(source);

  assert.equal(
    code.includes('verifiedSender'),
    false,
    'the adapter must not name or construct a verified sender',
  );
});

test('S-8 the adapter does not import the guard or any production submission path', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = resolve(here, '../../../src/application/pharos-0x53/policy-adapter.ts');
  const source = readFileSync(sourcePath, 'utf8');

  for (const forbidden of ['guard.js', 'middleware.js', 'sponsor-service.js', 'pharos-client.js']) {
    assert.equal(
      source.includes(forbidden),
      false,
      `adapter must not import ${forbidden}`,
    );
  }
});

test('S-9 passing an explicit verifiedSender into the policy engine is what changes the verdict', () => {
  // Proves the trust boundary is exactly where it should be: the MAPPING never
  // supplies an identity, and only the separately-passed option does. This
  // documents that R12.3b does not and cannot make SENDER_ALLOWLIST operational.
  const allowed = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a';
  const view = toLegacyPolicyView(CALL_TX);

  const policySet: PolicySet = {
    id: 'p-sender-2',
    name: 'sender allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-sender-2',
        type: 'SENDER_ALLOWLIST',
        description: 'allow the verified sender',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'sender not allowed',
        allowedSenders: [allowed],
      },
    ],
  };

  const withoutOption = validatePolicy(view, policySet);
  const withOption = validatePolicy(view, policySet, { verifiedSender: allowed });

  assert.equal(withoutOption.ruleResults[0].status, 'INDETERMINATE');
  assert.equal(withOption.ruleResults[0].status, 'PASS');
  // The difference is entirely attributable to the caller-supplied option, which
  // this adapter neither produces nor is able to produce.
});

/* ════════════════════════════════════════════════════════════════════════
 * T — mapped fields actually drive policy rules (semantics preserved)
 *
 * These are not end-to-end verification (that is R12.3c). They confirm the
 * mapped values reach the rules with their intended meaning intact.
 * ════════════════════════════════════════════════════════════════════════ */

test('T-1 TARGET_ALLOWLIST passes for the mapped target', () => {
  const view = toLegacyPolicyView(CALL_TX);
  const policySet: PolicySet = {
    id: 'p-target',
    name: 'target allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-target',
        type: 'TARGET_ALLOWLIST',
        description: 'allow the target',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'target not allowed',
        allowedTargets: [CALL_TX.to as `0x${string}`],
      },
    ],
  };
  assert.equal(validatePolicy(view, policySet).ruleResults[0].status, 'PASS');
});

test('T-2 TARGET_ALLOWLIST is INDETERMINATE for contract creation (no fabricated target)', () => {
  const view = toLegacyPolicyView(CREATION_TX);
  const policySet: PolicySet = {
    id: 'p-target-2',
    name: 'target allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-target-2',
        type: 'TARGET_ALLOWLIST',
        description: 'allow some target',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'target not allowed',
        allowedTargets: ['0x1563915e194d8cfba1943570603f7606a3115508'],
      },
    ],
  };
  const rule = validatePolicy(view, policySet).ruleResults[0];
  assert.equal(rule.status, 'INDETERMINATE', 'a creation tx has no target to compare');
});

test('T-3 GAS_LIMIT fails when the mapped gas limit exceeds the ceiling', () => {
  const view = toLegacyPolicyView(CALL_TX);
  const policySet: PolicySet = {
    id: 'p-gas',
    name: 'gas ceiling',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-gas',
        type: 'GAS_LIMIT',
        description: 'gas ceiling',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'gas too high',
        maxGasLimit: 20000n,
      },
    ],
  };
  const rule = validatePolicy(view, policySet).ruleResults[0];
  assert.equal(rule.status, 'FAIL');
  assert.equal(rule.passed, false);
});

test('T-4 VALUE_LIMIT passes when the mapped value is within the ceiling', () => {
  const view = toLegacyPolicyView(CALL_TX);
  const policySet: PolicySet = {
    id: 'p-value',
    name: 'value ceiling',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-value',
        type: 'VALUE_LIMIT',
        description: 'value ceiling',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'value too high',
        maxValue: 12345n,
      },
    ],
  };
  assert.equal(validatePolicy(view, policySet).ruleResults[0].status, 'PASS');
});

test('T-5 FUNCTION_SELECTOR reads the mapped calldata selector', () => {
  const view = toLegacyPolicyView(CALL_TX);
  const policySet: PolicySet = {
    id: 'p-selector',
    name: 'selector allowlist',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'r-selector',
        type: 'FUNCTION_SELECTOR',
        description: 'selector allowlist',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'selector not allowed',
        allowedSelectors: ['0xa9059cbb'],
      },
    ],
  };
  assert.equal(validatePolicy(view, policySet).ruleResults[0].status, 'PASS');
});

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Strip block and line comments so source-level assertions test CODE, not
 * prose. The adapter's documentation deliberately names the things it does not
 * do, so scanning raw source would produce false positives.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/\s.*$/gm, '');
}
