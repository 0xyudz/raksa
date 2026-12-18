/**
 * RAKSA — R14.0 (C18): operational hardening regression tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS SUITE PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * The web transport bounds AVAILABILITY, not trust. These tests pin the controls
 * that stop one client from exhausting the process:
 *
 *   - a non-loopback bind is refused unless explicitly opted into,
 *   - transport-level timeouts are set to finite values,
 *   - exceeding the per-client rate limit returns 429 with `Retry-After`,
 *   - saturating the concurrency bound returns 503 with `Retry-After`,
 *   - the access log is one structured JSON line that never contains the body,
 *   - graceful shutdown releases the listener and is idempotent.
 *
 * A refusal (429/503) is never a verdict: it is a refusal to evaluate. That
 * distinction is asserted directly, because throttling that silently produced a
 * decision would be a fail-open.
 *
 * OFFLINE: loopback only, no RPC, no wallet, no signing, no broadcast.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  WEB_HEADERS_TIMEOUT_MS,
  WEB_KEEP_ALIVE_TIMEOUT_MS,
  WEB_REQUEST_TIMEOUT_MS,
  allowsRemoteBind,
  isLoopbackHost,
} from './config.js';
import {
  createRaksaServer,
  startRaksaServer,
  stopRaksaServer,
  type RaksaServerOptions,
} from './server.js';

/* ──────────────────────────────────────────────────────────────────────────
 * Helpers
 * ────────────────────────────────────────────────────────────────────────── */

async function listen(
  options: RaksaServerOptions = {},
): Promise<{ server: ReturnType<typeof createRaksaServer>; baseUrl: string; port: number }> {
  const server = createRaksaServer(options);
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}`, port };
}

/* ══════════════════════════════════════════════════════════════════════════
 * 1. Bind policy
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 O-1 only loopback binds are accepted without an explicit opt-in', async () => {
  for (const loopback of ['127.0.0.1', '::1', 'localhost']) {
    assert.equal(isLoopbackHost(loopback), true, `${loopback} must count as loopback`);
  }
  for (const remote of ['0.0.0.0', '192.168.1.5', '10.0.0.1', '::']) {
    assert.equal(isLoopbackHost(remote), false, `${remote} must not count as loopback`);
  }

  /* The environment opt-in is exact, not truthy-ish. */
  assert.equal(allowsRemoteBind({}), false);
  assert.equal(allowsRemoteBind({ RAKSA_ALLOW_REMOTE: '0' }), false);
  assert.equal(allowsRemoteBind({ RAKSA_ALLOW_REMOTE: 'true' }), false);
  assert.equal(allowsRemoteBind({ RAKSA_ALLOW_REMOTE: '1' }), true);

  /*
   * A routable host must be refused before a socket is opened. This is asserted
   * through the public entry point, not just the predicate.
   */
  await assert.rejects(
    () => startRaksaServer(0, '0.0.0.0'),
    /Refusing to bind to non-loopback host/,
  );
});

/* ══════════════════════════════════════════════════════════════════════════
 * 2. Transport timeouts
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 O-2 transport timeouts are finite and bounded', () => {
  const server = createRaksaServer();
  try {
    assert.equal(server.requestTimeout, WEB_REQUEST_TIMEOUT_MS);
    assert.equal(server.headersTimeout, WEB_HEADERS_TIMEOUT_MS);
    assert.equal(server.keepAliveTimeout, WEB_KEEP_ALIVE_TIMEOUT_MS);

    /* Node's default request budget is 300 s; this build must be far lower. */
    assert.ok(server.requestTimeout > 0 && server.requestTimeout < 300_000);
    assert.ok(server.headersTimeout > 0 && server.headersTimeout < 300_000);
  } finally {
    server.close();
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 3. Rate limiting
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 O-3 exceeding the rate limit returns 429 and never evaluates', async () => {
  const { server, baseUrl } = await listen({ rateLimitMaxRequests: 2 });
  try {
    /*
     * Health is the cheapest endpoint, but the limiter is transport-level and
     * applies to every path, so two successes exhaust the bucket.
     */
    const first = await fetch(`${baseUrl}/api/health`);
    const second = await fetch(`${baseUrl}/api/health`);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);

    const third = await fetch(`${baseUrl}/api/health`);
    assert.equal(third.status, 429);

    const retryAfter = third.headers.get('retry-after');
    assert.ok(retryAfter !== null, 'a 429 must tell the client when to retry');
    assert.ok(Number(retryAfter) >= 1, 'Retry-After must be a positive number of seconds');

    const body = (await third.json()) as { ok?: boolean; error?: string; result?: unknown };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'RATE_LIMITED');
    assert.equal(body.result, undefined, 'a throttled request must not carry a decision');

    /*
     * POST /api/preflight is also refused, and the payload is never decoded.
     * A throttled evaluation would be a denied service, not a verdict.
     */
    const preflight = await fetch(`${baseUrl}/api/preflight`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope: 'SENTINEL_RATE_LIMITED_BODY' }),
    });
    assert.equal(preflight.status, 429);
    const preflightBody = (await preflight.json()) as { result?: unknown };
    assert.equal(preflightBody.result, undefined);
  } finally {
    await stopRaksaServer(server);
  }
});

test('R14.0 O-4 a saturated server returns 503 rather than queueing', async () => {
  /*
   * A concurrency bound of zero is degenerate but deterministic: it exercises
   * the refusal branch without racing a slow handler. The point is the shape of
   * the refusal — 503 + Retry-After + no evaluation — not the number itself.
   */
  const { server, baseUrl } = await listen({ maxConcurrentRequests: 0 });
  try {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '1');

    const body = (await response.json()) as { ok?: boolean; error?: string; result?: unknown };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'SERVER_BUSY');
    assert.equal(body.result, undefined);
  } finally {
    await stopRaksaServer(server);
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 4. Structured logging
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 O-5 the access log is structured JSON and excludes the request body', async () => {
  const captured: string[] = [];
  const originalWrite = process.stdout.write;
  const sentinel = 'SENTINEL_BODY_MUST_NOT_BE_LOGGED';

  /* Capture and forward, so runner output is not swallowed. */
  process.stdout.write = function patchedWrite(
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ): boolean {
    captured.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return (originalWrite as (...args: unknown[]) => boolean).call(process.stdout, chunk, ...rest);
  } as typeof process.stdout.write;

  const { server, baseUrl } = await listen();
  try {
    const response = await fetch(`${baseUrl}/api/preflight`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope: sentinel }),
    });
    assert.equal(response.status, 400, 'an invalid envelope is refused at the boundary');

    /* Give the `finish` handler a turn to emit its line. */
    await new Promise((resolvePromise) => setImmediate(resolvePromise));
  } finally {
    process.stdout.write = originalWrite;
    await stopRaksaServer(server);
  }

  const records = captured
    .flatMap((chunk) => chunk.split('\n'))
    .filter((line) => line.startsWith('{'))
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((record): record is Record<string, unknown> => record !== null)
    .filter((record) => record['event'] === 'http_request');

  const preflightRecord = records.find((record) => record['path'] === '/api/preflight');
  assert.ok(preflightRecord !== undefined, 'the request must produce one structured record');

  assert.equal(preflightRecord['method'], 'POST');
  assert.equal(preflightRecord['status'], 400);
  assert.equal(typeof preflightRecord['durationMs'], 'number');
  assert.equal(typeof preflightRecord['client'], 'string');
  assert.equal(typeof preflightRecord['ts'], 'string');

  /* The body sentinel must appear nowhere in any emitted line. */
  for (const chunk of captured) {
    assert.equal(
      chunk.includes(sentinel),
      false,
      'a submitted envelope must never reach the access log',
    );
  }
  assert.equal('body' in preflightRecord, false, 'the log record has no body field');
  assert.equal('envelope' in preflightRecord, false, 'the log record has no envelope field');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 5. Graceful shutdown
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 O-6 graceful shutdown releases the listener and is idempotent', async () => {
  const { server } = await listen();
  assert.equal(server.listening, true);

  await stopRaksaServer(server);
  assert.equal(server.listening, false, 'the listener must be released');

  /* Calling stop again on a stopped server must resolve, not hang or throw. */
  await stopRaksaServer(server);
  assert.equal(server.listening, false);
});

test('R14.0 O-7 the startup banner describes the shipped wallet posture', () => {
  /*
   * The banner is the first thing an operator reads. It previously said
   * "No wallet" after the read-only wallet shipped — a claim the product no
   * longer makes. Pin the honest wording so it cannot drift again.
   */
  const source = readFileSync(resolve('src/web/server.ts'), 'utf8');
  assert.match(source, /Read-only wallet only; no signing, no broadcast/);
  assert.doesNotMatch(source, /No wallet, no signing, no broadcast/);
});
