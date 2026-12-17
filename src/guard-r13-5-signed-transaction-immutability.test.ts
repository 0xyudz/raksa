/**
 * RAKSA — R13.5: SignedTransactionResult Integrity, Input Detachment &
 * Recovery Immutability suite
 *
 * ── WHAT THIS SUITE EXISTS TO PROVE ─────────────────────────────────────
 * R13.1 bound same-composition evidence, R13.2 sealed `SubmissionEvidence`,
 * R13.3 sealed `VerifiedSender`, R13.4 sealed the payer-authorization results.
 * Two authoritative surfaces were left mutable because the modules owning them
 * were frozen:
 *
 *   `SignedTransactionResult`  (native-sponsored-transaction/signing.ts)
 *   `recoverBoth` result       (native-sponsored-transaction/recovery.ts)
 *
 * R13.5 authorizes narrowly scoped edits to exactly those two files. This suite
 * pins the resulting guarantees with RUNTIME mutation probes — never with
 * TypeScript `readonly`, which erases at compile time and protects nothing.
 *
 * ── THE ALIASING POINT (why detachment is not cosmetic) ─────────────────
 * `deepFreeze` freezes IN PLACE. If the returned transaction shared the
 * caller's `accessList` array, `accessList[i]` object, or `storageKeys` array,
 * sealing the result would freeze the CALLER's data — a side effect this module
 * must never cause. Detaching first is therefore mandatory, not stylistic, and
 * both properties are asserted here:
 *
 *   - the caller's input stays mutable (no surprise freeze), AND
 *   - the caller's input cannot reach the returned result.
 *
 * ── TEST KEY POLICY ─────────────────────────────────────────────────────
 * Two classes of key, kept strictly separate, following the established pattern
 * of `signing.test.ts` and `guard-r13-4-*.test.ts`:
 *
 *   1. PUBLIC FIXTURE keys — the Pharos proposal's own 0x11…11 / 0x22…22 test
 *      constants, published with the fixture. Public values, no funds.
 *   2. EPHEMERAL keys — `generatePrivateKey()` in memory, per test only.
 *
 * No private key is written to disk, printed, asserted on, or embedded in an
 * error message. No wallet is connected. Nothing is signed for broadcast, no
 * RPC is contacted, and no transaction leaves this process.
 *
 * ── INDEPENDENCE ────────────────────────────────────────────────────────
 * Expectations are the official chain-1337 fixture (an external oracle),
 * constants derived from the secp256k1 curve order, or structural facts about
 * the source. No case uses the function under test as its own oracle.
 *
 * ── SCOPE LIMIT (required statement) ────────────────────────────────────
 * These tests prove LOCAL runtime immutability, input detachment, and that
 * canonical encoding, digests and signature recovery are UNCHANGED. They do NOT
 * prove that Atlantic Testnet accepts type 0x53, that a sponsor is funded, or
 * that `willPay` would succeed. No broadcast occurs. Immutability is never
 * treated as proof of cryptographic validity.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fromRlp, keccak256 } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import {
  SECP256K1_HALF_N,
  SignatureRecoveryError,
  type DigestSigner,
  type EthAddress,
  type NativeSponsoredTransaction,
  type NativeSponsoredTransactionUnsigned,
  type RawBytes,
  type SignedTransactionResult,
  ContractPayerUnsupportedError,
  SigningError,
  assembleSignedTransaction,
  computePayerAuthorization,
  computePayerDigest,
  computeSenderDigest,
  computeSenderSignature,
  digestSignerFromAccount,
  recoverBoth,
  recoverPayer,
  recoverSender,
  serializeNativeSponsoredTransaction,
  signAndAssemble,
} from './application/native-sponsored-transaction/index.js';

import { ImmutabilityError, deepFreeze } from './application/pharos-0x53/immutability.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = resolve(HERE, '..', 'src');

/* ════════════════════════════════════════════════════════════════════════
 * Fixtures — the official Pharos chain-1337 fixture, verbatim
 * ════════════════════════════════════════════════════════════════════════ */

const OFFICIAL_SIGNED_TRANSACTION =
  '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb';

const OFFICIAL_PAYER_DATA =
  '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00';
const OFFICIAL_SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;
const OFFICIAL_PAYER = '0x1563915e194d8cfba1943570603f7606a3115508' as const;
const OFFICIAL_R = '0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0' as const;
const OFFICIAL_S = '0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb' as const;
const OFFICIAL_SENDER_DIGEST =
  '0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761' as const;
const OFFICIAL_PAYER_DIGEST =
  '0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143' as const;
const OFFICIAL_TRANSACTION_HASH =
  '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe' as const;

/**
 * PUBLIC FIXTURE KEYS — published with the Pharos proposal so the fixture is
 * reproducible. These are the literal repeated bytes 0x11…11 and 0x22…22.
 * They are public test constants, not secrets, and control no real account.
 */
const PUBLIC_FIXTURE_SENDER_KEY = `0x${'11'.repeat(32)}` as const;
const PUBLIC_FIXTURE_PAYER_KEY = `0x${'22'.repeat(32)}` as const;

/** The official unsigned payload (fields 0..10). */
function officialUnsigned(): NativeSponsoredTransactionUnsigned {
  return {
    chainId: 1337n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 10n,
    gasLimit: 50000n,
    to: null,
    value: 0n,
    data: '0x6000',
    accessList: [],
    payer: OFFICIAL_PAYER,
    payerData: OFFICIAL_PAYER_DATA,
  };
}

/** The official signed transaction, rebuilt field by field. */
function officialTransaction(): NativeSponsoredTransaction {
  return {
    ...officialUnsigned(),
    senderSignature: { yParity: 1, r: OFFICIAL_R, s: OFFICIAL_S },
  };
}

/* ────────────────────────────────────────────────────────────────────
 * Access-list fixture — the ONLY mutable nested structure in a transaction
 * ──────────────────────────────────────────────────────────────────── */

const ACCESS_ADDRESS = '0x2222222222222222222222222222222222222222' as const;
const ACCESS_ADDRESS_2 = '0x3333333333333333333333333333333333333333' as const;
const STORAGE_KEY = `0x${'ab'.repeat(32)}` as const;
const STORAGE_KEY_2 = `0x${'cd'.repeat(32)}` as const;
const ATTACKER_ADDRESS = '0x000000000000000000000000000000000000dEaD' as const;

/**
 * An unsigned payload carrying a NON-EMPTY access list.
 *
 * The access list is the interesting case: it is the only nested, mutable,
 * caller-owned structure inside a transaction, so it is where aliasing would
 * actually bite. `payerData` starts empty and is replaced by signing.
 */
function accessListPayload(payer: EthAddress): NativeSponsoredTransactionUnsigned {
  return {
    chainId: 688689n, // Pharos Atlantic chain id — a number, never a network call
    nonce: 7n,
    maxPriorityFeePerGas: 2n,
    maxFeePerGas: 30n,
    gasLimit: 21000n,
    to: '0x1111111111111111111111111111111111111111',
    value: 1000n,
    data: '0x',
    accessList: [
      { address: ACCESS_ADDRESS, storageKeys: [STORAGE_KEY] },
      { address: ACCESS_ADDRESS_2, storageKeys: [STORAGE_KEY_2, STORAGE_KEY] },
    ],
    payer,
    payerData: '0x',
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * Helpers
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Assert that a mutation attempt is refused.
 *
 * Accepts a thrown `TypeError` OR a silently ignored write, then proves the
 * observed value is unchanged. The guarantee under test is "the authoritative
 * result cannot be altered", not "the runtime throws a specific error". If a
 * future change made writes silently succeed, the `deepEqual` fails — so the
 * assertion cannot pass vacuously.
 */
function assertImmutable(
  label: string,
  attempt: () => void,
  read: () => unknown,
  expected: unknown,
): void {
  try {
    attempt();
  } catch (error) {
    assert.ok(
      error instanceof TypeError,
      `${label}: expected TypeError, received ${String(error)}`,
    );
  }
  assert.deepEqual(read(), expected, `${label}: the value must be unchanged after the attempt`);
}

/**
 * Walk a value and assert every reachable node is sealed.
 *
 * Classification is part of the assertion because the immutability walker fails
 * closed on anything outside its supported set — so if a change ever introduced
 * a `Uint8Array`, `Map`, or class instance into a result, this fails here rather
 * than leaving an unprotected node behind.
 */
function assertSealedGraph(value: unknown, path: string): void {
  if (value === null) return;

  const kind = typeof value;
  if (kind !== 'object') {
    assert.ok(
      kind === 'string' ||
        kind === 'number' ||
        kind === 'boolean' ||
        kind === 'bigint' ||
        kind === 'undefined' ||
        kind === 'symbol',
      `${path}: unsupported leaf type '${kind}'`,
    );
    return;
  }

  const node = value as object;
  assert.equal(Object.isFrozen(node), true, `${path}: must be frozen`);
  assert.equal(Object.isSealed(node), true, `${path}: must be sealed`);
  assert.equal(Object.isExtensible(node), false, `${path}: must not be extensible`);

  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index += 1) {
      assertSealedGraph(node[index], `${path}[${index}]`);
    }
    return;
  }

  const prototype = Object.getPrototypeOf(node);
  assert.ok(
    prototype === Object.prototype || prototype === null,
    `${path}: must be a plain object (found ${Object.prototype.toString.call(node)})`,
  );
  for (const key of Object.keys(node as Record<string, unknown>)) {
    assertSealedGraph((node as Record<string, unknown>)[key], `${path}.${key}`);
  }
}

/** Strip comments so structural assertions cannot be satisfied by prose. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Read a source file as comment-free code. */
function codeOf(relativePath: string): string {
  return stripComments(readFileSync(resolve(SRC_ROOT, relativePath), 'utf8'));
}

/** Count non-overlapping occurrences of a literal in a string. */
function count(haystack: string, needle: string): number {
  let total = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    total += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return total;
}

/**
 * Strip comments AND string/template literals, leaving only executable code.
 *
 * Needed for the capability checks: a forbidden identifier is only meaningful in
 * CODE. `signing.ts` legitimately MENTIONS `willPay(...)` inside an error message
 * explaining why the contract-payer path is unimplemented — that is prose, not a
 * call. Template substitutions `${...}` are preserved as code, so an expression
 * hidden inside a template is still inspected.
 */
function stripLiterals(source: string): string {
  let out = '';
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      out += ' ';
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (quote === '`' && source[index] === '$' && source[index + 1] === '{') {
          let depth = 1;
          index += 2;
          const expressionStart = index;
          while (index < source.length && depth > 0) {
            if (source[index] === '{') depth += 1;
            else if (source[index] === '}') depth -= 1;
            index += 1;
          }
          out += ` ${source.slice(expressionStart, index - 1)} `;
          continue;
        }
        if (source[index] === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

/** An ephemeral EOA signer. Generated in memory, used for one test, never printed. */
function ephemeralSigner(): DigestSigner {
  return digestSignerFromAccount(privateKeyToAccount(generatePrivateKey()));
}

/**
 * Wrap a signer so every `sign` call is recorded by digest.
 *
 * Used to prove R13.5 introduced NO additional signing operation: the count and
 * the digests must be exactly the two the documented algorithm requires.
 */
function recordingSigner(inner: DigestSigner, seen: string[]): DigestSigner {
  return {
    address: inner.address,
    async sign(parameters: { readonly hash: RawBytes }): Promise<RawBytes> {
      seen.push(parameters.hash);
      return inner.sign(parameters);
    },
  };
}

/** Sign the official payload with the published fixture keys. */
async function signOfficialFixture(): Promise<SignedTransactionResult> {
  return signAndAssemble({
    transaction: officialUnsigned(),
    senderSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_SENDER_KEY)),
    payerSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_PAYER_KEY)),
  });
}

/* ════════════════════════════════════════════════════════════════════════
 * A. SignedTransactionResult — outer object
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 A-1 the outer result is frozen, sealed, non-extensible and graph-sealed', async () => {
  const result = await signOfficialFixture();

  assert.equal(Object.isFrozen(result), true, 'the outer result must be frozen');
  assert.equal(Object.isSealed(result), true);
  assert.equal(Object.isExtensible(result), false);

  /* Every reachable node, not just the top one. */
  assertSealedGraph(result, 'signedTransactionResult');

  /* Exactly the three documented fields — no capability smuggled in. */
  assert.deepEqual(Object.keys(result).sort(), ['metadata', 'serialized', 'transaction']);
});

test('R13.5 A-2 the prototype of the outer result cannot be replaced', async () => {
  const result = await signOfficialFixture();
  const original = Object.getPrototypeOf(result);

  assert.throws(
    () => {
      Object.setPrototypeOf(result, { hijacked: true });
    },
    TypeError,
    'replacing the prototype of a frozen object must throw',
  );

  assert.equal(Object.getPrototypeOf(result), original, 'the prototype must be unchanged');
  assert.equal('hijacked' in result, false);
});

test('R13.5 A-3 protected fields cannot be assigned, deleted, redefined or added', async () => {
  const result = await signOfficialFixture();
  const serialized = result.serialized;
  const transaction = result.transaction;
  const metadata = result.metadata;

  /* Assign */
  for (const field of ['transaction', 'serialized', 'metadata'] as const) {
    assertImmutable(
      `assign ${field}`,
      () => {
        (result as unknown as Record<string, unknown>)[field] = {};
      },
      () => (result as unknown as Record<string, unknown>)[field],
      result[field],
    );
  }

  /* Delete */
  for (const field of ['transaction', 'serialized', 'metadata'] as const) {
    assertImmutable(
      `delete ${field}`,
      () => {
        delete (result as unknown as Record<string, unknown>)[field];
      },
      () => field in result,
      true,
    );
  }

  /* Redefine */
  for (const field of ['transaction', 'serialized', 'metadata'] as const) {
    assertImmutable(
      `redefine ${field}`,
      () => {
        Object.defineProperty(result, field, { value: {}, configurable: true, enumerable: true });
      },
      () => (result as unknown as Record<string, unknown>)[field],
      result[field],
    );
  }

  /* Add */
  assertImmutable(
    'add a new field',
    () => {
      (result as unknown as Record<string, unknown>).attacker = 'injected';
    },
    () => 'attacker' in result,
    false,
  );

  /* Identity survived every probe. */
  assert.equal(result.serialized, serialized);
  assert.equal(result.transaction, transaction);
  assert.equal(result.metadata, metadata);
});

/* ════════════════════════════════════════════════════════════════════════
 * B. Nested transaction, access list, storage keys
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 B-1 the transaction and its scalar fields cannot be replaced or mutated', async () => {
  const result = await signOfficialFixture();
  const transaction = result.transaction;

  assert.equal(Object.isFrozen(transaction), true);

  assertImmutable(
    'replace transaction',
    () => {
      (result as unknown as { transaction: unknown }).transaction = officialTransaction();
    },
    () => result.transaction,
    transaction,
  );

  for (const [field, attack] of [
    ['chainId', 1n],
    ['nonce', 999n],
    ['gasLimit', 1n],
    ['value', 999n],
    ['data', '0xdeadbeef'],
    ['payer', ATTACKER_ADDRESS],
  ] as const) {
    assertImmutable(
      `mutate transaction.${field}`,
      () => {
        (result.transaction as unknown as Record<string, unknown>)[field] = attack;
      },
      () => (result.transaction as unknown as Record<string, unknown>)[field],
      (transaction as unknown as Record<string, unknown>)[field],
    );
  }

  assertImmutable(
    'mutate transaction.to',
    () => {
      (result.transaction as unknown as { to: unknown }).to = ATTACKER_ADDRESS;
    },
    () => result.transaction.to,
    null,
  );
});

test('R13.5 B-2 the access list, its entries and its storage keys are sealed', async () => {
  const payer = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: ephemeralSigner(),
    payerSigner: payer,
  });

  /* Pre-condition: the fixture really carries a non-empty access list. */
  assert.equal(result.transaction.accessList.length, 2);
  const snapshot = [
    { address: ACCESS_ADDRESS, storageKeys: [STORAGE_KEY] },
    { address: ACCESS_ADDRESS_2, storageKeys: [STORAGE_KEY_2, STORAGE_KEY] },
  ];
  assert.deepEqual(result.transaction.accessList, snapshot);

  assert.equal(Object.isFrozen(result.transaction.accessList), true, 'accessList must be frozen');
  assert.equal(Object.isFrozen(result.transaction.accessList[0]), true, 'entry must be frozen');
  assert.equal(
    Object.isFrozen(result.transaction.accessList[0].storageKeys),
    true,
    'storageKeys must be frozen',
  );

  /* Push a new entry. */
  assertImmutable(
    'accessList.push',
    () => {
      (result.transaction.accessList as unknown as unknown[]).push({
        address: ATTACKER_ADDRESS,
        storageKeys: [],
      });
    },
    () => result.transaction.accessList.length,
    2,
  );

  /* Replace an entry. */
  assertImmutable(
    'accessList[0] = …',
    () => {
      (result.transaction.accessList as unknown as unknown[])[0] = {
        address: ATTACKER_ADDRESS,
        storageKeys: [],
      };
    },
    () => result.transaction.accessList,
    snapshot,
  );

  /* Change an entry's address. */
  assertImmutable(
    'accessList[0].address = …',
    () => {
      (result.transaction.accessList[0] as unknown as { address: string }).address =
        ATTACKER_ADDRESS;
    },
    () => result.transaction.accessList[0].address,
    ACCESS_ADDRESS,
  );

  /* Replace a storage key. */
  assertImmutable(
    'accessList[0].storageKeys[0] = …',
    () => {
      (result.transaction.accessList[0].storageKeys as unknown as string[])[0] = STORAGE_KEY_2;
    },
    () => result.transaction.accessList[0].storageKeys[0],
    STORAGE_KEY,
  );

  /* Push a storage key. */
  assertImmutable(
    'accessList[0].storageKeys.push',
    () => {
      (result.transaction.accessList[0].storageKeys as unknown as string[]).push(STORAGE_KEY_2);
    },
    () => result.transaction.accessList[0].storageKeys.length,
    1,
  );

  /* Replace the whole access list. */
  assertImmutable(
    'transaction.accessList = …',
    () => {
      (result.transaction as unknown as { accessList: unknown }).accessList = [];
    },
    () => result.transaction.accessList,
    snapshot,
  );
});

test('R13.5 B-3 signing does NOT freeze the caller input (detachment, not aliasing)', async () => {
  /*
   * This is the test that makes the aliasing fix load-bearing. `deepFreeze`
   * freezes in place, so a shared `accessList` would freeze the CALLER's array.
   * That is a side effect this module must never cause, and it would also mean
   * the returned result is not the module's own value.
   */
  const payer = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);

  await signAndAssemble({
    transaction: unsigned,
    senderSigner: ephemeralSigner(),
    payerSigner: payer,
  });

  assert.equal(Object.isFrozen(unsigned), false, 'the caller struct must stay usable');
  assert.equal(Object.isFrozen(unsigned.accessList), false, 'the caller accessList must stay usable');
  assert.equal(Object.isFrozen(unsigned.accessList[0]), false, 'the caller entry must stay usable');
  assert.equal(
    Object.isFrozen(unsigned.accessList[0].storageKeys),
    false,
    'the caller storageKeys must stay usable',
  );

  /* And the caller can still mutate its own data without any error. */
  assert.doesNotThrow(() => {
    (unsigned.accessList as unknown as unknown[]).push({
      address: ATTACKER_ADDRESS,
      storageKeys: [],
    });
  });
});

test('R13.5 B-4 mutating the caller input cannot change the returned result', async () => {
  const payer = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);

  const result = await signAndAssemble({
    transaction: unsigned,
    senderSigner: ephemeralSigner(),
    payerSigner: payer,
  });

  const before = {
    serialized: result.serialized,
    hash: keccak256(result.serialized),
    accessList: result.transaction.accessList,
    nonce: result.transaction.nonce,
    data: result.transaction.data,
    payer: result.transaction.payer,
  };

  /* The result must not be the caller's object. */
  assert.notEqual(result.transaction, unsigned, 'the returned transaction must be a fresh object');

  /* Rewrite the caller's struct in every way that would matter if it aliased. */
  (unsigned.accessList[0] as unknown as { address: string }).address = ATTACKER_ADDRESS;
  (unsigned.accessList[0].storageKeys as unknown as string[])[0] = STORAGE_KEY_2;
  (unsigned.accessList as unknown as unknown[]).push({
    address: ATTACKER_ADDRESS,
    storageKeys: [STORAGE_KEY_2],
  });
  (unsigned as unknown as { nonce: bigint }).nonce = 999n;
  (unsigned as unknown as { data: string }).data = '0xdeadbeef';
  (unsigned as unknown as { payer: string }).payer = ATTACKER_ADDRESS;

  assert.equal(result.serialized, before.serialized, 'serialized bytes must not follow the input');
  assert.equal(keccak256(result.serialized), before.hash, 'transaction hash must not follow the input');
  assert.equal(result.transaction.accessList, before.accessList, 'accessList identity must be stable');
  assert.deepEqual(
    result.transaction.accessList,
    [
      { address: ACCESS_ADDRESS, storageKeys: [STORAGE_KEY] },
      { address: ACCESS_ADDRESS_2, storageKeys: [STORAGE_KEY_2, STORAGE_KEY] },
    ],
    'accessList content must not follow the input',
  );
  assert.equal(result.transaction.nonce, before.nonce);
  assert.equal(result.transaction.data, before.data);
  assert.equal(result.transaction.payer, before.payer);
});

test('R13.5 B-5 assembleSignedTransaction detaches a caller-supplied senderSignature', async () => {
  /*
   * The SECOND construction site. Here `senderSignature` is caller-supplied, so
   * aliasing it would let the caller rewrite a returned result — and freezing
   * the result would freeze the caller's signature object.
   */
  const sender = ephemeralSigner();
  const payer = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);

  const payerData = await computePayerAuthorization(
    unsigned,
    sender.address.toLowerCase() as EthAddress,
    payer,
  );
  const withPayerData: NativeSponsoredTransactionUnsigned = { ...unsigned, payerData };
  const callerSignature = await computeSenderSignature(withPayerData, sender);

  const result = await assembleSignedTransaction({
    transaction: withPayerData,
    senderSignature: callerSignature,
    payerData,
    expectedSender: sender.address.toLowerCase() as EthAddress,
    expectedPayer: payer.address.toLowerCase() as EthAddress,
  });

  assert.notEqual(
    result.transaction.senderSignature,
    callerSignature,
    'the returned signature must be a fresh object, not the caller’s',
  );
  assert.equal(Object.isFrozen(callerSignature), false, 'the caller’s signature must stay usable');
  assert.equal(Object.isFrozen(withPayerData), false, 'the caller’s transaction must stay usable');

  const before = {
    serialized: result.serialized,
    hash: keccak256(result.serialized),
    r: result.transaction.senderSignature.r,
    s: result.transaction.senderSignature.s,
    yParity: result.transaction.senderSignature.yParity,
    accessList: result.transaction.accessList,
  };

  (callerSignature as unknown as { r: string }).r = `0x${'00'.repeat(32)}`;
  (callerSignature as unknown as { yParity: number }).yParity = 0;
  (withPayerData.accessList as unknown as unknown[]).push({
    address: ATTACKER_ADDRESS,
    storageKeys: [],
  });

  assert.equal(result.transaction.senderSignature.r, before.r, 'r must not follow the caller');
  assert.equal(result.transaction.senderSignature.s, before.s);
  assert.equal(result.transaction.senderSignature.yParity, before.yParity);
  assert.equal(result.transaction.accessList, before.accessList);
  assert.equal(result.transaction.accessList.length, 2);
  assert.equal(result.serialized, before.serialized);
  assert.equal(keccak256(result.serialized), before.hash);
});

/* ════════════════════════════════════════════════════════════════════════
 * C. Metadata
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 C-1 metadata and metadata.verified cannot be changed after return', async () => {
  const result = await signOfficialFixture();
  const metadata = result.metadata;

  assert.equal(Object.isFrozen(metadata), true, 'metadata must be frozen');
  assert.equal(metadata.verified, true);

  assertImmutable(
    'replace metadata',
    () => {
      (result as unknown as { metadata: unknown }).metadata = { verified: true };
    },
    () => result.metadata,
    metadata,
  );

  /* The headline R13.4 finding: a verified result must never become unverified. */
  assertImmutable(
    'metadata.verified = false',
    () => {
      (result.metadata as unknown as { verified: boolean }).verified = false;
    },
    () => result.metadata.verified,
    true,
  );

  /* Nor may it be redefined through a descriptor or an accessor. */
  assertImmutable(
    'redefine metadata.verified as false',
    () => {
      Object.defineProperty(result.metadata, 'verified', {
        value: false,
        configurable: true,
        enumerable: true,
      });
    },
    () => result.metadata.verified,
    true,
  );

  assertImmutable(
    'redefine metadata.verified as a getter',
    () => {
      Object.defineProperty(result.metadata, 'verified', {
        get: () => false,
        configurable: true,
        enumerable: true,
      });
    },
    () => result.metadata.verified,
    true,
  );

  /* The other metadata fields are equally load-bearing. */
  for (const [field, attack] of [
    ['sender', ATTACKER_ADDRESS],
    ['payer', ATTACKER_ADDRESS],
    ['byteLength', 1],
  ] as const) {
    assertImmutable(
      `mutate metadata.${field}`,
      () => {
        (result.metadata as unknown as Record<string, unknown>)[field] = attack;
      },
      () => (result.metadata as unknown as Record<string, unknown>)[field],
      (metadata as unknown as Record<string, unknown>)[field],
    );
  }

  assertImmutable(
    'add a metadata field',
    () => {
      (result.metadata as unknown as Record<string, unknown>).attacker = true;
    },
    () => 'attacker' in result.metadata,
    false,
  );
});

test('R13.5 C-2 a failed assembly cannot produce a verified result', async () => {
  /*
   * The seal protects a value that already exists. The complementary guarantee
   * is that no failure path RETURNS one: a mismatch throws, so there is no
   * object a caller could mark verified.
   */
  const sender = ephemeralSigner();
  const payer = ephemeralSigner();
  const stranger = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);

  const payerData = await computePayerAuthorization(
    unsigned,
    sender.address.toLowerCase() as EthAddress,
    payer,
  );
  const withPayerData: NativeSponsoredTransactionUnsigned = { ...unsigned, payerData };
  const senderSignature = await computeSenderSignature(withPayerData, sender);

  let produced: unknown;
  await assert.rejects(
    async () => {
      produced = await assembleSignedTransaction({
        transaction: withPayerData,
        senderSignature,
        payerData,
        expectedSender: stranger.address.toLowerCase() as EthAddress,
        expectedPayer: payer.address.toLowerCase() as EthAddress,
      });
    },
    (error: unknown) => error instanceof SigningError && error.code === 'SENDER_MISMATCH',
    'a sender mismatch must fail closed',
  );
  assert.equal(produced, undefined, 'a failed assembly must not yield any result object');
});

/* ════════════════════════════════════════════════════════════════════════
 * D. Sender signature
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 D-1 the sender signature object and its components are sealed', async () => {
  const result = await signOfficialFixture();
  const signature = result.transaction.senderSignature;

  assert.equal(Object.isFrozen(signature), true, 'senderSignature must be frozen');

  assertImmutable(
    'replace senderSignature',
    () => {
      (result.transaction as unknown as { senderSignature: unknown }).senderSignature = {
        yParity: 0,
        r: `0x${'00'.repeat(32)}`,
        s: `0x${'00'.repeat(32)}`,
      };
    },
    () => result.transaction.senderSignature,
    signature,
  );

  assertImmutable(
    'mutate senderSignature.r',
    () => {
      (result.transaction.senderSignature as unknown as { r: string }).r = `0x${'00'.repeat(32)}`;
    },
    () => result.transaction.senderSignature.r,
    OFFICIAL_R,
  );

  assertImmutable(
    'mutate senderSignature.s',
    () => {
      (result.transaction.senderSignature as unknown as { s: string }).s = `0x${'00'.repeat(32)}`;
    },
    () => result.transaction.senderSignature.s,
    OFFICIAL_S,
  );

  assertImmutable(
    'mutate senderSignature.yParity',
    () => {
      (result.transaction.senderSignature as unknown as { yParity: number }).yParity = 0;
    },
    () => result.transaction.senderSignature.yParity,
    1,
  );

  /* The canonical bytes still carry the same signature components. */
  const decoded = fromRlp(`0x${result.serialized.slice(4)}`, 'hex') as readonly string[];
  assert.equal(decoded[11], `0x0${result.transaction.senderSignature.yParity}`);
  assert.equal(BigInt(decoded[12]), BigInt(result.transaction.senderSignature.r));
  assert.equal(BigInt(decoded[13]), BigInt(result.transaction.senderSignature.s));
});

/* ════════════════════════════════════════════════════════════════════════
 * E. Serialization and cryptographic invariants
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 E-1 a sealed result still reproduces the official fixture byte-for-byte', async () => {
  /*
   * The strongest available oracle: the published chain-1337 envelope. Sealing
   * changes property ATTRIBUTES only, so the bytes must be identical — if
   * detachment ever reordered or dropped a field, this fails.
   */
  const result = await signOfficialFixture();

  assert.equal(result.serialized, OFFICIAL_SIGNED_TRANSACTION);
  assert.equal(keccak256(result.serialized), OFFICIAL_TRANSACTION_HASH);
  assert.equal(result.metadata.byteLength, (OFFICIAL_SIGNED_TRANSACTION.length - 2) / 2);
  assert.equal(result.metadata.sender, OFFICIAL_SENDER);
  assert.equal(result.metadata.payer, OFFICIAL_PAYER);
});

test('R13.5 E-2 the returned transaction re-serializes to the returned bytes', async () => {
  const result = await signOfficialFixture();

  assert.equal(
    serializeNativeSponsoredTransaction(result.transaction),
    result.serialized,
    'the sealed transaction must encode to the sealed bytes',
  );
});

test('R13.5 E-3 digests are unchanged by sealing and detachment', async () => {
  const result = await signOfficialFixture();

  assert.equal(computeSenderDigest(result.transaction), OFFICIAL_SENDER_DIGEST);
  assert.equal(
    computePayerDigest(result.transaction, OFFICIAL_SENDER),
    OFFICIAL_PAYER_DIGEST,
    'the payer digest must still bind the recovered sender',
  );
});

test('R13.5 E-4 signature recovery outputs are unchanged', async () => {
  const result = await signOfficialFixture();

  assert.equal(await recoverSender(result.transaction), OFFICIAL_SENDER);
  assert.equal(await recoverPayer(result.transaction, OFFICIAL_SENDER), OFFICIAL_PAYER);
});

test('R13.5 E-5 sealing introduces no additional signing operation', async () => {
  /*
   * R13.5 must not derive a new signature, identity, or digest "to make the
   * result immutable". The recorded digests pin both the COUNT and the ORDER of
   * the two operations the documented algorithm already required:
   *
   *   1. payer_digest  (needs only the known sender address)
   *   2. sender_digest (over the payload INCLUDING payerData)
   */
  const seen: string[] = [];
  const senderSigner = recordingSigner(
    digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_SENDER_KEY)),
    seen,
  );
  const payerSigner = recordingSigner(
    digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_PAYER_KEY)),
    seen,
  );

  await signAndAssemble({
    transaction: officialUnsigned(),
    senderSigner,
    payerSigner,
  });

  assert.deepEqual(
    seen,
    [OFFICIAL_PAYER_DIGEST, OFFICIAL_SENDER_DIGEST],
    'exactly two signing operations, in the documented order, over the documented digests',
  );
});

test('R13.5 E-6 the sealing helper performs no cryptographic operation', () => {
  /*
   * Structural, and deliberately narrow: the shared sealing path must be pure
   * container work. Any recovery, digest or signing call inside it would mean
   * immutability had been bought with new cryptography.
   */
  const code = codeOf('application/native-sponsored-transaction/signing.ts');
  const start = code.indexOf('function finalizeSignedTransactionResult');
  assert.ok(start >= 0, 'the shared sealing helper must exist');
  const end = code.indexOf('export async function signAndAssemble', start);
  assert.ok(end > start, 'the sealing helper must precede signAndAssemble');
  const body = code.slice(start, end);

  for (const forbidden of [
    'keccak256',
    'recoverAddress',
    'recoverSender',
    'recoverPayer',
    'signDigest(',
    'computeSenderDigest',
    'computePayerDigest',
  ]) {
    assert.equal(
      body.includes(forbidden),
      false,
      `the sealing helper must not perform '${forbidden}'`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * F. recoverBoth
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 F-1 the recoverBoth result is sealed and carries only the two identities', async () => {
  const both = await recoverBoth(officialTransaction());

  assert.equal(Object.isFrozen(both), true, 'the recoverBoth result must be frozen');
  assertSealedGraph(both, 'recoverBoth');
  assert.deepEqual(Object.keys(both).sort(), ['payer', 'sender']);

  /* Association is correct and NOT swapped — the two domains stay separate. */
  assert.equal(both.sender, OFFICIAL_SENDER);
  assert.equal(both.payer, OFFICIAL_PAYER);
  assert.notEqual(both.sender, both.payer);
});

test('R13.5 F-2 a previously returned recoverBoth result cannot be rewritten', async () => {
  const both = await recoverBoth(officialTransaction());

  assertImmutable(
    'mutate recoverBoth.sender',
    () => {
      (both as unknown as { sender: string }).sender = ATTACKER_ADDRESS;
    },
    () => both.sender,
    OFFICIAL_SENDER,
  );

  assertImmutable(
    'mutate recoverBoth.payer',
    () => {
      (both as unknown as { payer: string }).payer = ATTACKER_ADDRESS;
    },
    () => both.payer,
    OFFICIAL_PAYER,
  );

  assertImmutable(
    'add a recoverBoth field',
    () => {
      (both as unknown as Record<string, unknown>).verified = true;
    },
    () => 'verified' in both,
    false,
  );

  assertImmutable(
    'delete recoverBoth.sender',
    () => {
      delete (both as unknown as Record<string, unknown>).sender;
    },
    () => 'sender' in both,
    true,
  );
});

test('R13.5 F-3 no cross-envelope substitution between recoverBoth results', async () => {
  /*
   * Two independent envelopes must yield two independent, correctly bound
   * results. Neither result may pick up the other's identities.
   */
  const first = await recoverBoth(officialTransaction());

  const payer = ephemeralSigner();
  const sender = ephemeralSigner();
  const unsigned = accessListPayload(payer.address.toLowerCase() as EthAddress);
  const other = await signAndAssemble({
    transaction: unsigned,
    senderSigner: sender,
    payerSigner: payer,
  });
  const second = await recoverBoth(other.transaction);

  assert.equal(second.sender, sender.address.toLowerCase());
  assert.equal(second.payer, payer.address.toLowerCase());
  assert.notEqual(second.sender, first.sender);
  assert.notEqual(second.payer, first.payer);

  /* The first result is untouched by the second recovery. */
  assert.equal(first.sender, OFFICIAL_SENDER);
  assert.equal(first.payer, OFFICIAL_PAYER);
});

test('R13.5 F-4 a failed recovery stays a failure and yields no result', async () => {
  /*
   * `recoverBoth` returns EVIDENCE, not authorization — it compares nothing
   * against an expected address. It must therefore never manufacture a result
   * for a signature that fails the protocol rules.
   */
  const highS = `0x${(SECP256K1_HALF_N + 1n).toString(16).padStart(64, '0')}` as RawBytes;
  const malleated: NativeSponsoredTransaction = {
    ...officialTransaction(),
    senderSignature: { yParity: 1, r: OFFICIAL_R, s: highS },
  };

  let produced: unknown;
  await assert.rejects(
    async () => {
      produced = await recoverBoth(malleated);
    },
    (error: unknown) =>
      error instanceof SignatureRecoveryError && error.code === 'SENDER_SIGNATURE_INVALID',
    'a high-s signature must be rejected before any recovery',
  );
  assert.equal(produced, undefined, 'a failed recovery must not yield a result object');
});

test('R13.5 F-5 recoverBoth is documented as evidence, not authorization', () => {
  /*
   * The contract must be visible in the source, not only in a report: a future
   * reader has to be able to tell that this function does not verify a payer.
   * Structural assertion over comment-stripped code for the BEHAVIOUR (no
   * expected-address parameter, no comparison), plus a doc-comment check.
   */
  const raw = readFileSync(
    resolve(SRC_ROOT, 'application/native-sponsored-transaction/recovery.ts'),
    'utf8',
  );
  const start = raw.indexOf('export async function recoverBoth');
  assert.ok(start >= 0, 'recoverBoth must exist');
  const signatureLine = raw.slice(start, raw.indexOf('{', start));
  assert.equal(
    signatureLine.includes('expected'),
    false,
    'recoverBoth must not take an expected address — it is evidence, not authorization',
  );

  const body = stripComments(raw.slice(start, raw.indexOf('\n}', start)));
  assert.equal(
    body.includes('deepFreeze('),
    true,
    'the recoverBoth result must be sealed by the shared walker',
  );
  assert.equal(
    body.includes("'RECOVERY_FAILED'"),
    true,
    'a seal failure must surface as a typed recovery failure',
  );

  /* The doc comment must state the evidence/authorization distinction. */
  const docStart = raw.lastIndexOf('/**', start);
  const doc = raw.slice(docStart, start);
  assert.ok(
    /EVIDENCE/i.test(doc) || /not an authorization|not authoritative/i.test(doc),
    'the doc comment must state that recoverBoth returns evidence, not authorization',
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * G. Mechanism, coverage and regression
 * ════════════════════════════════════════════════════════════════════════ */

test('R13.5 G-1 the shared walker fails closed on unsupported structures', () => {
  /*
   * A seal that silently skipped an unsupported value would report a guarantee
   * it cannot make. Probed at the mechanism boundary, which is the layer both
   * seal sites delegate to.
   */
  const unsupported: readonly [string, unknown][] = [
    ['Map', new Map()],
    ['Set', new Set()],
    ['Uint8Array', new Uint8Array(4)],
    ['class instance', new (class Widget {})()],
    ['function', () => undefined],
  ];

  for (const [label, value] of unsupported) {
    assert.throws(
      () => deepFreeze(value, 'probe'),
      ImmutabilityError,
      `the walker must reject an unsupported ${label}`,
    );
  }
});

test('R13.5 G-2 both construction sites route through the one sealing helper', () => {
  /*
   * Objective A says "inspect and cover EVERY construction site. Do not fix only
   * one site." Two `SignedTransactionResult` literals used to exist. This pins
   * that neither can reappear unsealed.
   */
  const code = codeOf('application/native-sponsored-transaction/signing.ts');

  assert.equal(
    count(code, 'return finalizeSignedTransactionResult('),
    2,
    'both exported assembly functions must return through the shared sealing helper',
  );
  assert.equal(
    count(code, 'deepFreeze('),
    1,
    'signing.ts must seal in exactly one place',
  );
  assert.equal(
    code.includes('transaction: signed,'),
    false,
    'no bare transaction literal may be returned outside the sealing helper',
  );

  /* Both public entry points are covered. */
  for (const fn of ['export async function signAndAssemble', 'export async function assembleSignedTransaction']) {
    const start = code.indexOf(fn);
    assert.ok(start >= 0, `${fn} must exist`);
    const body = code.slice(start, start + 4000);
    assert.ok(
      body.includes('finalizeSignedTransactionResult('),
      `${fn} must seal its result`,
    );
  }
});

test('R13.5 G-3 both surfaces use the ONE shared immutability implementation', () => {
  /*
   * No duplicate walker, and no local `Object.freeze` shortcut that would leave
   * nested nodes mutable.
   */
  for (const file of [
    'application/native-sponsored-transaction/signing.ts',
    'application/native-sponsored-transaction/recovery.ts',
  ]) {
    const code = codeOf(file);
    assert.equal(
      /from '\.\.\/pharos-0x53\/immutability\.js'/.test(code),
      true,
      `${file} must import the shared walker`,
    );
    assert.equal(
      code.includes('export function deepFreeze'),
      false,
      `${file} must not define a second deepFreeze`,
    );
    assert.equal(
      code.includes('Object.freeze'),
      false,
      `${file} must not freeze locally — the shared walker owns that`,
    );
  }

  /* The mechanism must not become a published capability. */
  const recoveryCode = codeOf('application/native-sponsored-transaction/recovery.ts');
  assert.equal(
    count(recoveryCode, 'deepFreeze('),
    1,
    'recovery.ts must seal in exactly one place',
  );
});

test('R13.5 G-4 signing remains local-only: no network, no contract payer, no broadcast', async () => {
  /*
   * R13.5 adds no I/O. The module must stay free of network primitives, and the
   * contract-payer path must remain unimplemented and fail closed.
   *
   * The check runs against LITERAL-FREE code: `signing.ts` legitimately mentions
   * `willPay(...)` in an error message explaining why that path is unimplemented,
   * which is prose. Only executable occurrences would be a real capability.
   */
  const code = stripLiterals(codeOf('application/native-sponsored-transaction/signing.ts'));
  for (const forbidden of [
    'fetch(',
    'XMLHttpRequest',
    'http.request',
    'https.request',
    'WebSocket',
    'eth_sendRawTransaction',
    'willPay(',
  ]) {
    assert.equal(code.includes(forbidden), false, `signing.ts must not contain '${forbidden}'`);
  }

  /* Sanity: the stripping really did remove the prose mention. */
  assert.equal(
    stripLiterals('const x = "willPay(";').includes('willPay('),
    false,
    'the literal stripper must remove string content',
  );

  await assert.rejects(
    async () => {
      await signAndAssemble({
        transaction: officialUnsigned(),
        senderSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_SENDER_KEY)),
        payerSigner: digestSignerFromAccount(privateKeyToAccount(PUBLIC_FIXTURE_PAYER_KEY)),
        payerKind: 'contract' as unknown as 'eoa',
      });
    },
    (error: unknown) => error instanceof ContractPayerUnsupportedError,
    'the contract-payer path must remain unimplemented',
  );
});

test('R13.5 G-5 existing signing and recovery behaviour is unchanged', async () => {
  /*
   * Regression at the behavioural level: the public functions still accept the
   * same inputs and return the same values. R13.1–R13.4 suites cover the other
   * surfaces and are registered separately.
   */
  const result = await signOfficialFixture();
  assert.equal(result.metadata.verified, true);
  assert.equal(result.transaction.chainId, 1337n);
  assert.equal(result.transaction.to, null);
  assert.equal(result.transaction.payerData, OFFICIAL_PAYER_DATA);

  /* A frozen result is still consumable: reads work, iteration works, JSON works. */
  assert.equal(JSON.parse(JSON.stringify(result.metadata)).verified, true);
  assert.deepEqual(Object.entries(result).map(([key]) => key), [
    'transaction',
    'serialized',
    'metadata',
  ]);
});
