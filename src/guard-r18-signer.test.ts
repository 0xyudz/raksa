/**
 * RAKSA — R18.0: signer and submission-transport guard tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS SUITE PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * R18.0 added the two halves of the flow that previously had no production
 * implementation:
 *
 *   `application/challenge-wallets/signer.ts`
 *       private key (from an env view) -> real signature -> canonical 0x53 bytes
 *
 *   `application/pharos-0x53/transports/rpc-submission-transport.ts`
 *       canonical bytes -> exactly one `eth_sendRawTransaction`
 *
 * These are the two most security-sensitive additions in the project, so the
 * assertions here are deliberately adversarial rather than illustrative:
 *
 *   1. NO KEY MATERIAL ESCAPES. Every returned object is serialised and scanned
 *      for the key's hex body. A single leak fails the suite. The key is also
 *      absent from error messages for every failure mode.
 *   2. SIGNING IS LOCAL. The signer module issues no request: no `fetch`, no
 *      RPC, no filesystem. Proven behaviourally with a counting global `fetch`.
 *   3. THE TRANSPORT ISSUES EXACTLY ONE WRITE METHOD. Proven by capturing the
 *      request body: `method` must be `eth_sendRawTransaction` and `params` must
 *      be exactly the payload — never a second call, never a different method.
 *   4. AMBIGUITY IS DISTINGUISHED FROM REFUSAL. A JSON-RPC error is a definite
 *      refusal (`outcomeUnknown: false`); a socket failure after send is
 *      ambiguous (`outcomeUnknown: true`) and is NOT retried.
 *   5. SIGNING AND BROADCASTING REMAIN SEPARATE. The signer module exposes no
 *      submission function, and the transport exposes no signing function.
 *
 * OFFLINE: every network interaction uses an injected `fetch`. No real key is
 * used — the suite generates ephemeral keys with `generatePrivateKey()`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import {
  ChallengeWalletSignerError,
  roleSignerFromEnv,
  signChallengeTransaction,
} from './application/challenge-wallets/signer.js';
import { RpcSubmissionTransport } from './application/pharos-0x53/transports/rpc-submission-transport.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/*
 * The suite runs from `dist/`, so `src/` is a sibling of the compiled output's
 * parent. Resolving it explicitly keeps the structural assertions reading the
 * TypeScript source rather than the emitted JavaScript.
 */
const SRC_ROOT = resolve(HERE, '..', 'src');

/* ── Fixtures ──────────────────────────────────────────────────────────── */

const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;
const RUN_1_DATA = ('0xa444f5e9' + (1n).toString(16).padStart(64, '0')) as `0x${string}`;
const EMPTY = '0x' as `0x${string}`;

const KEY_VAR = 'CHALLENGE_WALLET_A_PRIVATE_KEY';
const ADDR_VAR = 'CHALLENGE_WALLET_A_ADDRESS';

/** A fresh ephemeral key per call, so no fixture key is ever reused here. */
function envWithKey(): { env: Record<string, string>; key: string; address: string } {
  const key = generatePrivateKey();
  return {
    env: { [KEY_VAR]: key },
    key,
    address: privateKeyToAccount(key).address.toLowerCase(),
  };
}

function unsignedTransaction(): Parameters<typeof signChallengeTransaction>[0]['transaction'] {
  return {
    chainId: 688689n,
    nonce: 1n,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 10_000_000_000n,
    gasLimit: 150_000n,
    to: REFERENCE_APP,
    value: 0n,
    data: RUN_1_DATA,
    accessList: [],
    payer: CHALLENGE,
    payerData: EMPTY,
  };
}

/** The key's hex body without `0x`, which is what a leak would contain. */
function keyBody(key: string): string {
  return key.slice(2).toLowerCase();
}

/* ════════════════════════════════════════════════════════════════════════
 * 1. NO KEY MATERIAL ESCAPES
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 S-1 a signed result contains no key material anywhere', async () => {
  const { env, key, address } = envWithKey();

  const result = await signChallengeTransaction({
    env,
    role: 'A',
    transaction: unsignedTransaction(),
    payerKind: 'contract',
  });

  /*
   * The key must not appear in ANY serialisation of the result: the whole
   * object, the nested transaction, or the JSON form. This is the assertion the
   * module's security contract depends on.
   */
  const serialised = JSON.stringify(result, (_key, value) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  assert.equal(
    serialised.toLowerCase().includes(keyBody(key)),
    false,
    'the private key must never appear in the serialised signed result',
  );

  /* Nor may any prefix long enough to be useful appear. */
  const body = keyBody(key);
  for (const length of [16, 32, 48]) {
    assert.equal(
      serialised.toLowerCase().includes(body.slice(0, length)),
      false,
      `a ${length}-character key prefix must not appear in the result`,
    );
  }

  /* The public facts ARE present and correct. */
  assert.equal(result.sender.toLowerCase(), address);
  assert.equal(result.payer.toLowerCase(), CHALLENGE);
  assert.equal(result.verified, true);
  assert.equal(result.broadcast, false, 'signing must never claim broadcast');
  assert.ok(result.serialized.startsWith('0x53'), 'envelope carries type 0x53');
  assert.match(result.transactionHash, /^0x[0-9a-fA-F]{64}$/);
});

test('R18 S-2 the signer object exposes only address and sign', async () => {
  const { env, key } = envWithKey();
  const roleSigner = roleSignerFromEnv(env, 'A');

  assert.deepEqual(
    Object.keys(roleSigner).sort(),
    ['address', 'envVar', 'role', 'signer'],
    'the role signer surface must be exactly these four members',
  );
  assert.deepEqual(
    Object.keys(roleSigner.signer).sort(),
    ['address', 'sign'],
    'the DigestSigner must expose only address and sign — no key accessor',
  );

  /* The signer object itself must not carry the key in a serialisable field. */
  const serialised = JSON.stringify(roleSigner).toLowerCase();
  assert.equal(serialised.includes(keyBody(key)), false, 'no key in the signer object');

  /* And no property value anywhere on the signer equals the key. */
  for (const value of Object.values(roleSigner.signer as unknown as Record<string, unknown>)) {
    assert.notEqual(
      typeof value === 'string' ? value.toLowerCase() : value,
      key.toLowerCase(),
      'no signer property may hold the key',
    );
  }
});

test('R18 S-3 no failure mode leaks key material', async () => {
  /*
   * Each case supplies a MALFORMED key. A careless implementation would echo the
   * value in the error; this asserts none does. The malformed values are
   * synthetic, not real keys.
   */
  const badKeys = [
    '0xdeadbeef', // wrong length
    '0x' + '0'.repeat(64), // zero scalar
    '0x' + 'f'.repeat(64), // >= group order n
    'not-hex-at-all',
  ];

  for (const badKey of badKeys) {
    await assert.rejects(
      async () => {
        await signChallengeTransaction({
          env: { [KEY_VAR]: badKey },
          role: 'A',
          transaction: unsignedTransaction(),
          payerKind: 'contract',
        });
      },
      (error: unknown) => {
        assert.ok(error instanceof ChallengeWalletSignerError, 'a typed signer error');
        const message = String((error as Error).message).toLowerCase();
        const body = badKey.slice(2).toLowerCase();
        if (body.length >= 8) {
          assert.equal(
            message.includes(body),
            false,
            'an error message must never contain the supplied key value',
          );
        }
        /* It names the env var instead, which is diagnostic without being secret. */
        assert.ok(
          message.includes(KEY_VAR.toLowerCase()) || message.includes('challenge_wallet'),
          'the error should name the env var, not the value',
        );
        return true;
      },
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 2. SIGNING IS LOCAL AND OFFLINE
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 S-4 signing issues no network request at all', async () => {
  /*
   * Replace the global fetch with a counter for the duration of the call. A
   * signer that quietly reached the network would be a critical defect; this
   * proves it does not, behaviourally rather than by reading the source.
   */
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error('signing must not perform I/O');
  }) as typeof fetch;

  try {
    const { env } = envWithKey();
    await signChallengeTransaction({
      env,
      role: 'A',
      transaction: unsignedTransaction(),
      payerKind: 'contract',
    });
  } finally {
    globalThis.fetch = original;
  }

  assert.equal(calls, 0, 'signing must issue zero network requests');
});

test('R18 S-5 the signer module contains no I/O or submission primitive', () => {
  /*
   * Structural backstop to S-4. Comments are stripped so that this file's own
   * prose about `eth_sendRawTransaction` cannot create a false positive, and so
   * that a real executable occurrence cannot hide behind prose.
   */
  const code = stripComments(
    readFileSync(resolve(SRC_ROOT, 'application/challenge-wallets/signer.ts'), 'utf8'),
  );

  for (const forbidden of [
    'fetch(',
    'XMLHttpRequest',
    'http.request',
    'https.request',
    'WebSocket',
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'RpcSubmissionTransport',
    'willPay(',
  ]) {
    assert.equal(code.includes(forbidden), false, `signer.ts must not contain '${forbidden}'`);
  }

  /* And it must not touch the process environment directly. */
  assert.equal(code.includes('process.env'), false, 'the env must be injected, not read globally');
});

test('R18 S-6 the signer exposes no submission function', async () => {
  const module = (await import('./application/challenge-wallets/signer.js')) as unknown as Record<
    string,
    unknown
  >;

  for (const name of Object.keys(module)) {
    assert.equal(
      /^(submit|broadcast|send)/i.test(name),
      false,
      `signer.ts must not export a submission capability (found ${name})`,
    );
  }
});

/* ════════════════════════════════════════════════════════════════════════
 * 3. THE TRANSPORT ISSUES EXACTLY ONE WRITE
 * ════════════════════════════════════════════════════════════════════════ */

interface CapturedRequest {
  readonly url: string;
  readonly method: string;
  readonly params: readonly unknown[];
  readonly id: unknown;
}

/** A transport whose `fetch` records the request and returns a canned reply. */
function transportWith(
  reply: (body: { method: string; params: unknown[] }) => { status?: number; json: unknown },
): { transport: RpcSubmissionTransport; captured: CapturedRequest[] } {
  const captured: CapturedRequest[] = [];

  const fetchImpl = (async (url: string, init: RequestInit) => {
    const parsed = JSON.parse(String(init.body)) as {
      method: string;
      params: unknown[];
      id: unknown;
    };
    captured.push({ url, method: parsed.method, params: parsed.params, id: parsed.id });

    const { status = 200, json } = reply(parsed);
    return new Response(JSON.stringify(json), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  return {
    transport: new RpcSubmissionTransport({
      rpcUrl: 'https://atlantic.example.invalid',
      fetchImpl,
    }),
    captured,
  };
}

const HASH = '0x' + 'ab'.repeat(32);

test('R18 T-1 the transport issues exactly one eth_sendRawTransaction', async () => {
  const { transport, captured } = transportWith(() => ({ json: { jsonrpc: '2.0', id: 1, result: HASH } }));

  const outcome = await transport.submit({
    attestation: {} as never,
    payloadHex: '0x53c0',
  });

  assert.equal(captured.length, 1, 'exactly one request must be issued');
  assert.equal(captured[0]!.method, 'eth_sendRawTransaction');
  assert.deepEqual(captured[0]!.params, ['0x53c0'], 'params must be exactly the payload');
  assert.equal(outcome.accepted, true);
  assert.equal((outcome as { transactionHash?: string }).transactionHash, HASH);
  assert.equal((outcome as { outcomeUnknown?: boolean }).outcomeUnknown, false);
});

test('R18 T-2 a JSON-RPC error is a DEFINITE refusal, not an ambiguous outcome', async () => {
  const { transport, captured } = transportWith(() => ({
    json: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'insufficient sponsor quota' } },
  }));

  const outcome = await transport.submit({ attestation: {} as never, payloadHex: '0x53c0' });

  assert.equal(captured.length, 1);
  assert.equal(outcome.accepted, false);
  assert.equal(
    (outcome as { outcomeUnknown?: boolean }).outcomeUnknown,
    false,
    'the node parsed and declined: that is final, not ambiguous',
  );
  assert.match(String(outcome.detail), /insufficient sponsor quota/);
});

test('R18 T-3 a transport error after send is ambiguous and is NOT retried', async () => {
  let calls = 0;
  const transport = new RpcSubmissionTransport({
    rpcUrl: 'https://atlantic.example.invalid',
    fetchImpl: (async () => {
      calls += 1;
      throw new Error('socket hang up');
    }) as unknown as typeof fetch,
  });

  const outcome = await transport.submit({ attestation: {} as never, payloadHex: '0x53c0' });

  assert.equal(calls, 1, 'an ambiguous failure must never be retried automatically');
  assert.equal(outcome.accepted, false);
  assert.equal(
    (outcome as { outcomeUnknown?: boolean }).outcomeUnknown,
    true,
    'the request may have been accepted, so the outcome must be reported as unknown',
  );
});

test('R18 T-4 a malformed payload is refused before any request is issued', async () => {
  const { transport, captured } = transportWith(() => ({ json: { result: HASH } }));

  const outcome = await transport.submit({ attestation: {} as never, payloadHex: 'not-hex' });

  assert.equal(captured.length, 0, 'nothing may be sent for a malformed payload');
  assert.equal(outcome.accepted, false);
  assert.equal((outcome as { outcomeUnknown?: boolean }).outcomeUnknown, false);
});

test('R18 T-5 a response with no valid transaction hash is not accepted', async () => {
  const { transport } = transportWith(() => ({ json: { jsonrpc: '2.0', id: 1, result: '0xdead' } }));

  const outcome = await transport.submit({ attestation: {} as never, payloadHex: '0x53c0' });

  assert.equal(outcome.accepted, false);
  assert.equal((outcome as { outcomeUnknown?: boolean }).outcomeUnknown, true);
});

test('R18 T-6 the transport validates its endpoint and refuses a non-http scheme', () => {
  for (const rpcUrl of ['', 'not-a-url', 'file:///etc/passwd', 'ftp://example.invalid']) {
    assert.throws(
      () => new RpcSubmissionTransport({ rpcUrl }),
      /RpcSubmissionTransport/,
      `${rpcUrl} must be refused`,
    );
  }

  /* A well-formed https endpoint is accepted. */
  assert.ok(new RpcSubmissionTransport({ rpcUrl: 'https://atlantic.example.invalid' }));
});

/* ════════════════════════════════════════════════════════════════════════
 * 4. THE TWO HALVES STAY SEPARATE
 * ════════════════════════════════════════════════════════════════════════ */

test('R18 B-1 the transport exposes exactly one action and no signing surface', () => {
  const transport = new RpcSubmissionTransport({ rpcUrl: 'https://atlantic.example.invalid' });

  /*
   * `endpoint` is a public, non-secret GETTER that returns the configured URL.
   * It is an accessor, not an action: it cannot express a write. The assertion
   * below therefore pins the ACTION surface to exactly `submit`, and separately
   * proves `endpoint` is read-only.
   */
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(transport)).filter(
    (name) => name !== 'constructor',
  );
  assert.deepEqual(
    methods.sort(),
    ['endpoint', 'submit'],
    'the transport must expose submit() plus a read-only endpoint accessor',
  );

  const descriptor = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(transport) as object,
    'endpoint',
  );
  assert.equal(typeof descriptor?.get, 'function', 'endpoint must be a getter');
  assert.equal(descriptor?.set, undefined, 'endpoint must not be writable');

  for (const name of Object.keys(transport)) {
    assert.equal(/sign|key|account/i.test(name), false, `transport must not expose ${name}`);
  }
});

test('R18 B-2 the signer produces bytes the transport can carry, and nothing more', async () => {
  /*
   * End-to-end composition WITHOUT broadcasting: sign, then hand the payload to a
   * transport whose fetch is a recorder. This proves the two halves fit together
   * while keeping the test fully offline.
   */
  const { env } = envWithKey();
  const signed = await signChallengeTransaction({
    env,
    role: 'A',
    transaction: unsignedTransaction(),
    payerKind: 'contract',
  });

  const { transport, captured } = transportWith(() => ({
    json: { jsonrpc: '2.0', id: 1, result: HASH },
  }));

  const outcome = await transport.submit({
    attestation: {} as never,
    payloadHex: signed.serialized,
  });

  assert.equal(outcome.accepted, true);
  assert.deepEqual(captured[0]!.params, [signed.serialized], 'the signed bytes are what is sent');
});

/* ── Helpers ───────────────────────────────────────────────────────────── */

/** Strip block and line comments so prose cannot create a false positive. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}
