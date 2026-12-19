/**
 * RAKSA — R19.2: configuration drift tests
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 * ─────────────────────────────────────────────────────────────────────────────
 * The same on-chain identity is declared in more than one module:
 *
 *   - `src/network.ts` — `PHAROS_ATLANTIC_CONFIG.sponsorAddresses`,
 *     `referenceApp`, `sponsorRegistry`
 *   - `src/application/sponsor-roles.ts` — `SPONSOR_ROLES`
 *   - `src/application/challenge-wallets/contracts.ts` — `CHALLENGE_CONTRACTS`
 *   - `src/web/config.ts` — the `target-scoped` preset `allowedTargets`
 *   - `src/application/receipt-summary.ts` — `CHALLENGE_SPONSOR_ADDRESS`
 *   - `src/web/evidence.ts` — the recorded `eth_getCode` request summary
 *
 * Nothing compared them. An edit to ONE copy would leave the rest pointing at
 * the old contract, and every test would still pass — a silent substitution of
 * the very address a preflight decision is made against.
 *
 * This suite compares them BY VALUE (case-insensitive), from both the runtime
 * exports and the source text, and pins the function selectors against the ABI
 * they are derived from. It does NOT rewrite any address to make itself pass:
 * the expected values are the addresses already declared in `src/network.ts`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REGISTRATION
 * ─────────────────────────────────────────────────────────────────────────────
 * `package.json` is integrity-pinned and its `test` script enumerates explicit
 * dist paths, so this file is side-loaded from `src/index.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFunctionSelector } from 'viem';

import { PHAROS_ATLANTIC_CONFIG } from './network.js';
import { SPONSOR_ROLES } from './application/sponsor-roles.js';
import { CHALLENGE_CONTRACTS } from './application/challenge-wallets/contracts.js';
import { POLICY_PRESETS } from './web/config.js';
import { CHALLENGE_SPONSOR_ADDRESS } from './application/receipt-summary.js';
import {
  CHALLENGE_SPONSOR_READ_ABI,
  PAYMENT_CONTEXT_COMPONENTS,
  WILLPAY_SELECTOR,
} from './application/sponsor-intelligence.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');

/* ──────────────────────────────────────────────────────────────────────────
 * Address helpers
 * ────────────────────────────────────────────────────────────────────────── */

/** Lowercase an address for value comparison. Case is not identity. */
function normalize(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * Compare two address declarations by value.
 *
 * Returns a description of the disagreement, or `null` when they agree. The
 * label names the two sources so a failure says which copy drifted.
 */
function addressDrift(
  left: { source: string; address: string },
  right: { source: string; address: string },
): string | null {
  const a = normalize(left.address);
  const b = normalize(right.address);
  if (a === b) return null;
  return `${left.source} says ${left.address} but ${right.source} says ${right.address}`;
}

/** Assert one address declaration pair agrees, with a drift-shaped message. */
function assertSameAddress(
  left: { source: string; address: string },
  right: { source: string; address: string },
): void {
  const drift = addressDrift(left, right);
  assert.equal(drift, null, drift ?? '');
}

/* ──────────────────────────────────────────────────────────────────────────
 * Source extraction
 *
 * The runtime imports prove the current values agree. Extraction proves the
 * SAME comparison would catch a one-sided edit to the file text, which is what
 * a future contributor would actually make.
 * ────────────────────────────────────────────────────────────────────────── */

const ADDRESS_RE = /0x[0-9a-fA-F]{40}/;

function readSource(relativePath: string): string {
  return readFileSync(resolve(PACKAGE_ROOT, relativePath), 'utf8');
}

/** Pull `key: '0x…'` out of a named block, e.g. `sponsorAddresses: { … }`. */
function addressInBlock(source: string, blockName: string, key: string): string {
  const blockStart = source.indexOf(`${blockName}: {`);
  assert.ok(blockStart >= 0, `${blockName} block not found`);
  const blockEnd = source.indexOf('}', blockStart);
  assert.ok(blockEnd > blockStart, `${blockName} block is unterminated`);
  const block = source.slice(blockStart, blockEnd);

  const match = block.match(new RegExp(`${key}:\\s*'(${ADDRESS_RE.source})'`));
  assert.ok(match, `${blockName}.${key} address not found`);
  return match![1];
}

/** Pull a single top-level `name: '0x…'` property assignment. */
function addressOfProperty(source: string, name: string): string {
  const match = source.match(
    new RegExp(`\\b${name}:\\s*'(${ADDRESS_RE.source})'`),
  );
  assert.ok(match, `${name} property not found`);
  return match![1];
}

/** Pull a single top-level `name = '0x…'` assignment. */
function addressOfAssignment(source: string, name: string): string {
  const match = source.match(
    new RegExp(`\\b${name}\\s*=\\s*'(${ADDRESS_RE.source})'`),
  );
  assert.ok(match, `${name} assignment not found`);
  return match![1];
}

/** `network.ts`: sponsor addresses, reference app, registry. */
function extractNetwork(source: string): {
  faucet: string;
  challenge: string;
  targeted: string;
  referenceApp: string;
  registryProxy: string;
  registryImplementation: string;
} {
  return {
    faucet: addressInBlock(source, 'sponsorAddresses', 'faucet'),
    challenge: addressInBlock(source, 'sponsorAddresses', 'challenge'),
    targeted: addressInBlock(source, 'sponsorAddresses', 'targeted'),
    referenceApp: addressOfProperty(source, 'referenceApp'),
    registryProxy: addressInBlock(source, 'sponsorRegistry', 'proxy'),
    registryImplementation: addressInBlock(source, 'sponsorRegistry', 'implementation'),
  };
}

/** `sponsor-roles.ts`: `role: 'x' … address: '0x…'` pairs. */
function extractSponsorRoles(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = new RegExp(
    `role:\\s*'(faucet|challenge|targeted)'\\s*as const,\\s*address:\\s*'(${ADDRESS_RE.source})'`,
    'g',
  );
  for (const match of source.matchAll(pattern)) {
    out[match[1]] = match[2];
  }
  assert.deepEqual(
    Object.keys(out).sort(),
    ['challenge', 'faucet', 'targeted'],
    'every sponsor role must declare an address in the expected shape',
  );
  return out;
}

/** `challenge-wallets/contracts.ts`: `name: 'X' … address: '0x…'` pairs. */
function extractChallengeContracts(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = new RegExp(
    `name:\\s*'(FaucetSponsor|ChallengeSponsor|TargetedSponsor|SponsorRegistry)'\\s*as const,\\s*address:\\s*'(${ADDRESS_RE.source})'`,
    'g',
  );
  for (const match of source.matchAll(pattern)) {
    out[match[1]] = match[2];
  }
  assert.deepEqual(
    Object.keys(out).sort(),
    ['ChallengeSponsor', 'FaucetSponsor', 'SponsorRegistry', 'TargetedSponsor'],
    'every challenge contract must declare an address in the expected shape',
  );
  return out;
}

/** `web/config.ts`: the `target-scoped` preset's `allowedTargets` array. */
function extractTargetScopedTargets(source: string): string[] {
  const start = source.indexOf("id: 'target-scoped'");
  assert.ok(start >= 0, 'the target-scoped preset must exist');
  const block = source.slice(start, source.indexOf('}) as PolicySet', start));

  const match = block.match(/allowedTargets:\s*Object\.freeze\(\[([^\]]*)\]\)/);
  assert.ok(match, 'the target-scoped preset must declare allowedTargets');
  return [...match![1].matchAll(new RegExp(ADDRESS_RE.source, 'g'))].map((m) => m[0]);
}

/* ──────────────────────────────────────────────────────────────────────────
 * Selector helpers
 * ────────────────────────────────────────────────────────────────────────── */

interface AbiParam {
  readonly name?: string;
  readonly type: string;
  readonly components?: readonly AbiParam[];
}

/** Render an ABI parameter as its canonical Solidity type string. */
function canonicalType(param: AbiParam): string {
  if (param.type.startsWith('tuple')) {
    const inner = (param.components ?? []).map(canonicalType).join(',');
    return `(${inner})${param.type.slice('tuple'.length)}`;
  }
  return param.type;
}

/** Render a function signature from an ABI entry. */
function signatureOf(entry: { name: string; inputs: readonly AbiParam[] }): string {
  return `${entry.name}(${entry.inputs.map(canonicalType).join(',')})`;
}

function selectorOf(entry: { name: string; inputs: readonly AbiParam[] }): string {
  return toFunctionSelector(signatureOf(entry));
}

/* ──────────────────────────────────────────────────────────────────────────
 * 1. Sponsor addresses agree across every declaration
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DRIFT-1 network.ts and SPONSOR_ROLES agree on all three sponsors', () => {
  const network = PHAROS_ATLANTIC_CONFIG.sponsorAddresses;

  for (const role of ['faucet', 'challenge', 'targeted'] as const) {
    const definition = SPONSOR_ROLES.find((entry) => entry.role === role);
    assert.ok(definition, `${role} must be present in SPONSOR_ROLES`);

    assertSameAddress(
      { source: 'network.ts sponsorAddresses.' + role, address: network[role] },
      { source: 'SPONSOR_ROLES[' + role + ']', address: definition!.address },
    );
  }
});

test('R19.2 DRIFT-2 network.ts and CHALLENGE_CONTRACTS agree on all four contracts', () => {
  const network = PHAROS_ATLANTIC_CONFIG;

  const pairs: Array<[string, string, string]> = [
    ['FaucetSponsor', 'network.ts sponsorAddresses.faucet', network.sponsorAddresses.faucet],
    ['ChallengeSponsor', 'network.ts sponsorAddresses.challenge', network.sponsorAddresses.challenge],
    ['TargetedSponsor', 'network.ts sponsorAddresses.targeted', network.sponsorAddresses.targeted],
    ['SponsorRegistry', 'network.ts sponsorRegistry.proxy', network.sponsorRegistry.proxy],
  ];

  for (const [name, source, address] of pairs) {
    const contract = CHALLENGE_CONTRACTS.find((entry) => entry.name === name);
    assert.ok(contract, `${name} must be present in CHALLENGE_CONTRACTS`);

    assertSameAddress(
      { source, address },
      { source: 'CHALLENGE_CONTRACTS[' + name + ']', address: contract!.address },
    );
  }
});

test('R19.2 DRIFT-3 the target-scoped preset allowlists the configured reference app', () => {
  const preset = POLICY_PRESETS.find((entry) => entry.id === 'target-scoped');
  assert.ok(preset, 'the target-scoped preset must exist');

  const rule = preset!.policy.rules.find((entry) => entry.type === 'TARGET_ALLOWLIST');
  assert.ok(rule, 'the target-scoped preset must contain a TARGET_ALLOWLIST rule');
  assert.equal(rule!.type, 'TARGET_ALLOWLIST');

  const allowed = (rule as { allowedTargets: readonly string[] }).allowedTargets;
  assert.equal(allowed.length, 1, 'the preset allowlists exactly one target');

  assertSameAddress(
    { source: 'network.ts referenceApp', address: PHAROS_ATLANTIC_CONFIG.referenceApp },
    { source: 'web/config.ts target-scoped allowedTargets[0]', address: allowed[0] },
  );
});

test('R19.2 DRIFT-4 receipt-summary and the recorded evidence name the same ChallengeSponsor', () => {
  assertSameAddress(
    { source: 'network.ts sponsorAddresses.challenge', address: PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge },
    { source: 'receipt-summary.ts CHALLENGE_SPONSOR_ADDRESS', address: CHALLENGE_SPONSOR_ADDRESS },
  );

  /*
   * `web/evidence.ts` is prose-shaped: the address sits inside an
   * `eth_getCode("0x…", …)` request summary. A typo there would not break a
   * type, so it is extracted and compared like the rest.
   */
  const evidence = readSource('src/web/evidence.ts');
  const match = evidence.match(/eth_getCode\("(0x[0-9a-fA-F]{40})"/);
  assert.ok(match, 'the recorded eth_getCode observation must name an address');

  assertSameAddress(
    { source: 'network.ts sponsorAddresses.challenge', address: PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge },
    { source: 'web/evidence.ts eth_getCode request', address: match![1] },
  );
});

test('R19.2 DRIFT-5 the registry proxy and implementation are distinct configured addresses', () => {
  const { proxy, implementation } = PHAROS_ATLANTIC_CONFIG.sponsorRegistry;

  assert.match(proxy, /^0x[0-9a-fA-F]{40}$/);
  assert.match(implementation, /^0x[0-9a-fA-F]{40}$/);
  assert.notEqual(
    normalize(proxy),
    normalize(implementation),
    'a proxy and its implementation cannot be the same account',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 2. Source text agrees with the runtime values
 *
 * Without this, the extraction helpers above could be reading the wrong
 * literal and still comparing "equal" to each other.
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DRIFT-6 every extracted address equals the value the module exports', () => {
  const networkSource = extractNetwork(readSource('src/network.ts'));
  assert.equal(normalize(networkSource.faucet), normalize(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.faucet));
  assert.equal(normalize(networkSource.challenge), normalize(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge));
  assert.equal(normalize(networkSource.targeted), normalize(PHAROS_ATLANTIC_CONFIG.sponsorAddresses.targeted));
  assert.equal(normalize(networkSource.referenceApp), normalize(PHAROS_ATLANTIC_CONFIG.referenceApp));
  assert.equal(normalize(networkSource.registryProxy), normalize(PHAROS_ATLANTIC_CONFIG.sponsorRegistry.proxy));
  assert.equal(
    normalize(networkSource.registryImplementation),
    normalize(PHAROS_ATLANTIC_CONFIG.sponsorRegistry.implementation),
  );

  const rolesSource = extractSponsorRoles(readSource('src/application/sponsor-roles.ts'));
  for (const definition of SPONSOR_ROLES) {
    assert.equal(
      normalize(rolesSource[definition.role]),
      normalize(definition.address),
      `SPONSOR_ROLES[${definition.role}] source extraction must match the export`,
    );
  }

  const contractsSource = extractChallengeContracts(
    readSource('src/application/challenge-wallets/contracts.ts'),
  );
  for (const contract of CHALLENGE_CONTRACTS) {
    assert.equal(
      normalize(contractsSource[contract.name]),
      normalize(contract.address),
      `CHALLENGE_CONTRACTS[${contract.name}] source extraction must match the export`,
    );
  }

  const preset = POLICY_PRESETS.find((entry) => entry.id === 'target-scoped');
  const rule = preset!.policy.rules.find((entry) => entry.type === 'TARGET_ALLOWLIST') as {
    allowedTargets: readonly string[];
  };
  const targetsSource = extractTargetScopedTargets(readSource('src/web/config.ts'));
  assert.deepEqual(
    targetsSource.map(normalize),
    rule.allowedTargets.map(normalize),
    'the target-scoped allowedTargets extraction must match the export',
  );

  const receiptSummary = readSource('src/application/receipt-summary.ts');
  assert.equal(
    normalize(addressOfAssignment(receiptSummary, 'CHALLENGE_SPONSOR_ADDRESS')),
    normalize(CHALLENGE_SPONSOR_ADDRESS),
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 3. A one-sided edit is detected
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DRIFT-7 editing one address source alone is reported as drift', () => {
  /*
   * The point of a drift test is that it FAILS on a one-sided edit. This
   * proves the comparison is load-bearing: take the real `network.ts` text,
   * change ONLY its challenge address, re-extract, and assert the same
   * `addressDrift` helper used above now reports a disagreement with
   * `SPONSOR_ROLES`.
   */
  const originalText = readSource('src/network.ts');
  const original = extractNetwork(originalText);
  const roles = extractSponsorRoles(readSource('src/application/sponsor-roles.ts'));

  assert.equal(
    addressDrift(
      { source: 'network.ts', address: original.challenge },
      { source: 'SPONSOR_ROLES', address: roles.challenge },
    ),
    null,
    'the baseline must agree before the probe means anything',
  );

  const replacement = '0x' + 'a'.repeat(40);
  assert.notEqual(
    normalize(replacement),
    normalize(original.challenge),
    'the probe address must differ from the real one',
  );

  const mutatedText = originalText.replace(original.challenge, replacement);
  assert.notEqual(mutatedText, originalText, 'the probe must actually edit the source text');

  const mutated = extractNetwork(mutatedText);
  assert.equal(
    normalize(mutated.challenge),
    normalize(replacement),
    'the probe must edit the challenge address, not another literal',
  );

  const drift = addressDrift(
    { source: 'network.ts', address: mutated.challenge },
    { source: 'SPONSOR_ROLES', address: roles.challenge },
  );
  assert.notEqual(drift, null, 'a one-sided edit must be reported');
  assert.match(drift!, /network\.ts/);
  assert.match(drift!, /SPONSOR_ROLES/);
});

test('R19.2 DRIFT-8 a one-sided edit to the target-scoped preset is reported as drift', () => {
  const originalText = readSource('src/web/config.ts');
  const originalTargets = extractTargetScopedTargets(originalText);

  assert.equal(
    addressDrift(
      { source: 'network.ts referenceApp', address: PHAROS_ATLANTIC_CONFIG.referenceApp },
      { source: 'target-scoped allowedTargets[0]', address: originalTargets[0] },
    ),
    null,
  );

  const mutatedText = originalText.replace(originalTargets[0], '0x' + 'b'.repeat(40));
  const mutatedTargets = extractTargetScopedTargets(mutatedText);

  const drift = addressDrift(
    { source: 'network.ts referenceApp', address: PHAROS_ATLANTIC_CONFIG.referenceApp },
    { source: 'target-scoped allowedTargets[0]', address: mutatedTargets[0] },
  );
  assert.notEqual(drift, null, 'a one-sided preset edit must be reported');
});

/* ──────────────────────────────────────────────────────────────────────────
 * 4. Selector drift: derived from the ABI, pinned to the contract surface
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DRIFT-9 every read-surface selector is the one the ABI derives', () => {
  /*
   * `unified.test.ts` already pins these against the ABI. This asserts the
   * same pins from the CONFIG side, so a change to `CHALLENGE_SPONSOR_READ_ABI`
   * or to `PAYMENT_CONTEXT_COMPONENTS` fails here even if the preflight suite
   * is edited at the same time.
   */
  const expected: Record<string, string> = {
    paused: '0x5c975abb',
    allowedTarget: '0x73a8c682',
    allowedSelector: '0xe0615b01',
    maxGasLimitPerTx: '0xac42f2d4',
    vaultStatus: '0x24a8166e',
    granted: '0x85aa6e09',
    remainingBudgetWei: '0x41c354d9',
    checkPayment: '0xba6e0dc6',
  };

  const abi = CHALLENGE_SPONSOR_READ_ABI as readonly {
    name: string;
    inputs: readonly AbiParam[];
  }[];

  const names = abi.map((entry) => entry.name).sort();
  assert.deepEqual(
    names,
    Object.keys(expected).sort(),
    'the read ABI and the pinned selector table must name the same functions',
  );

  for (const entry of abi) {
    assert.equal(
      selectorOf(entry),
      expected[entry.name],
      `${entry.name}(${entry.inputs.map(canonicalType).join(',')}) must hash to its pinned selector`,
    );
  }
});

test('R19.2 DRIFT-10 the PaymentContext tuple selector is derived, not copied', () => {
  /*
   * `WILLPAY_SELECTOR` is a literal in `sponsor-intelligence.ts`. Deriving it
   * from `PAYMENT_CONTEXT_COMPONENTS` proves the literal still matches the
   * tuple the adapter actually encodes.
   */
  const tuple = `(${PAYMENT_CONTEXT_COMPONENTS.map(canonicalType).join(',')})`;
  const derived = toFunctionSelector(`willPay(${tuple})`);

  assert.equal(derived, WILLPAY_SELECTOR);
  assert.equal(derived, '0x1e0cf379');
  assert.equal(toFunctionSelector(`checkPayment(${tuple})`), '0xba6e0dc6');
});

test('R19.2 DRIFT-11 the reference app run(uint256) selector is pinned', () => {
  /*
   * `run(uint256)` is the only call ChallengeSponsor is allowed to sponsor in
   * Step 2. Its selector appears as a literal in fixtures and recorded
   * evidence; deriving it here catches a renamed function before a fixture
   * silently keeps matching the old bytes.
   */
  assert.equal(toFunctionSelector('run(uint256)'), '0xa444f5e9');
});

test('R19.2 DRIFT-12 vaultStatus is the zero-argument view the ABI declares', () => {
  /*
   * `docs/PHAROS_ATLANTIC.md` and `public/docs-content.js` labelled this read
   * `vaultStatus(address)` while pairing it with `0x24a8166e`. That selector
   * is `vaultStatus()` — the zero-argument form the ABI and the read code both
   * use (`reads.ts`, `sponsor-intelligence.ts`). A one-argument
   * `vaultStatus(address)` would hash to a DIFFERENT selector, so the prose
   * label was wrong, not the selector.
   */
  const entry = (CHALLENGE_SPONSOR_READ_ABI as readonly {
    name: string;
    inputs: readonly AbiParam[];
  }[]).find((candidate) => candidate.name === 'vaultStatus');

  assert.ok(entry, 'vaultStatus must be in the read ABI');
  assert.equal(entry!.inputs.length, 0, 'vaultStatus takes no arguments');
  assert.equal(selectorOf(entry!), '0x24a8166e');

  assert.equal(toFunctionSelector('vaultStatus()'), '0x24a8166e');
  assert.notEqual(
    toFunctionSelector('vaultStatus(address)'),
    '0x24a8166e',
    'the one-argument form is a different function; the prose label was stale',
  );
});

/* ──────────────────────────────────────────────────────────────────────────
 * 5. Role tables agree on which contract plays which part
 * ────────────────────────────────────────────────────────────────────────── */

test('R19.2 DRIFT-13 SPONSOR_ROLES and CHALLENGE_CONTRACTS name the same contracts', () => {
  const byRole: Record<string, string> = {
    faucet: 'FaucetSponsor',
    challenge: 'ChallengeSponsor',
    targeted: 'TargetedSponsor',
  };

  for (const definition of SPONSOR_ROLES) {
    const expectedName = byRole[definition.role];
    assert.ok(expectedName, `${definition.role} must map to a challenge contract name`);
    assert.equal(definition.displayName, expectedName);

    const contract = CHALLENGE_CONTRACTS.find((entry) => entry.name === expectedName);
    assert.ok(contract, `${expectedName} must be in CHALLENGE_CONTRACTS`);
    assertSameAddress(
      { source: `SPONSOR_ROLES[${definition.role}]`, address: definition.address },
      { source: `CHALLENGE_CONTRACTS[${expectedName}]`, address: contract!.address },
    );
  }

  /*
   * `activeForChallenge` means "the Step 2 quota payer". Exactly one contract
   * may claim it, and it must be ChallengeSponsor — the role whose address the
   * receipt summary and the recorded evidence both name.
   */
  const active = CHALLENGE_CONTRACTS.filter((entry) => entry.activeForChallenge);
  assert.equal(active.length, 1);
  assert.equal(active[0].name, 'ChallengeSponsor');
  assertSameAddress(
    { source: 'CHALLENGE_CONTRACTS[ChallengeSponsor]', address: active[0].address },
    { source: 'network.ts sponsorAddresses.challenge', address: PHAROS_ATLANTIC_CONFIG.sponsorAddresses.challenge },
  );
});
