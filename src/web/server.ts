/**
 * RAKSA web server: HTTP server lifecycle, operational limits, and entry point.
 *
 * This module owns transport concerns: concurrency and rate limits, access
 * logging, timeouts, bind policy, and graceful shutdown. Routing and API
 * handlers live in sibling modules; envelope evaluation is delegated to the
 * authoritative SDK/pipeline.
 */

import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BIND_HOST,
  MAX_CONCURRENT_REQUESTS,
  WEB_HEADERS_TIMEOUT_MS,
  WEB_KEEP_ALIVE_TIMEOUT_MS,
  WEB_RATE_LIMIT_MAX_REQUESTS,
  WEB_RATE_LIMIT_WINDOW_MS,
  WEB_REQUEST_TIMEOUT_MS,
  WEB_SHUTDOWN_GRACE_MS,
  allowsLivePreflight,
  allowsRemoteBind,
  isLoopbackHost,
  resolvePort,
} from './config.js';
import { sendJson } from './http.js';
import {
  createAtlanticReadOnlyRpc,
  type LivePreflightContext,
} from './live-context.js';
import { route } from './routes.js';
import {
  clientKey,
  logAccess,
  takeToken,
  type RateBucket,
} from './transport-ops.js';
import type { EthCallRpc } from '../application/read-only-rpc.js';

export type { LivePreflightContext } from './live-context.js';

/**
 * Optional overrides for operational limits and live mode.
 *
 * Defaults come from `config.ts`. Lowering limits can only refuse more
 * requests; it cannot change an evaluation verdict.
 */
export interface RaksaServerOptions {
  readonly maxConcurrentRequests?: number;
  readonly rateLimitMaxRequests?: number;
  readonly rateLimitWindowMs?: number;

  /**
   * Enable `POST /api/preflight/live`. Defaults to `allowsLivePreflight()`
   * (`RAKSA_LIVE_PREFLIGHT=1`). An explicit `false` overrides the environment.
   */
  readonly livePreflight?: boolean;

  /**
   * Build the read-only transport for one live evaluation. Injectable for
   * tests; `EthCallRpc` exposes no write method.
   */
  readonly liveRpcFactory?: () => EthCallRpc;
}

export function createRaksaServer(options: RaksaServerOptions = {}): Server {
  const maxConcurrent = options.maxConcurrentRequests ?? MAX_CONCURRENT_REQUESTS;
  const rateMax = options.rateLimitMaxRequests ?? WEB_RATE_LIMIT_MAX_REQUESTS;
  const rateWindowMs = options.rateLimitWindowMs ?? WEB_RATE_LIMIT_WINDOW_MS;

  const liveEnabled = options.livePreflight ?? allowsLivePreflight();
  const live: LivePreflightContext = Object.freeze({
    enabled: liveEnabled,
    createRpc: options.liveRpcFactory ?? createAtlanticReadOnlyRpc,
  });

  /* Per-instance throttle state. */
  const buckets = new Map<string, RateBucket>();
  let inFlight = 0;

  const server = createServer((req, res) => {
    const startedAt = process.hrtime.bigint();
    const method = req.method ?? 'GET';
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const client = clientKey(req);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logAccess({ method, path, status: res.statusCode, durationMs, client });
    });

    /* Bound concurrent requests before rate limiting to cap memory pressure. */
    if (inFlight >= maxConcurrent) {
      res.setHeader('Retry-After', '1');
      res.setHeader('Connection', 'close');
      sendJson(res, 503, {
        ok: false,
        error: 'SERVER_BUSY',
        message: 'The server is handling its maximum number of concurrent requests. Retry shortly.',
      });
      res.on('finish', () => req.destroy());
      return;
    }

    const rate = takeToken(buckets, client, Date.now(), rateMax, rateWindowMs);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      res.setHeader('Connection', 'close');
      sendJson(res, 429, {
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Too many requests from this client. Retry after the indicated delay.',
      });
      res.on('finish', () => req.destroy());
      return;
    }

    inFlight += 1;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      inFlight -= 1;
    };
    res.on('close', release);

    route(req, res, live).catch((error: unknown) => {
      if (process.env['NODE_ENV'] !== 'production') {
        const name = error instanceof Error ? error.name : 'UnknownError';
        process.stderr.write(`[raksa] unhandled request error: ${name}\n`);
      }
      if (!res.headersSent) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL_ERROR',
          message: 'RAKSA could not complete the request. No internal detail is exposed.',
        });
      } else {
        res.end();
      }
    });
  });

  server.requestTimeout = WEB_REQUEST_TIMEOUT_MS;
  server.headersTimeout = WEB_HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = WEB_KEEP_ALIVE_TIMEOUT_MS;

  return server;
}

/** Start the server and resolve with the bound port. */
export function startRaksaServer(
  port: number = resolvePort(),
  host: string = BIND_HOST,
): Promise<{ server: Server; port: number; host: string }> {
  if (!isLoopbackHost(host) && !allowsRemoteBind()) {
    return Promise.reject(
      new Error(
        `Refusing to bind to non-loopback host "${host}". ` +
          'This build is a local preflight tool; set RAKSA_ALLOW_REMOTE=1 only if you ' +
          'understand the exposure.',
      ),
    );
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const server = createRaksaServer();
    server.once('error', rejectPromise);
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort =
        typeof address === 'object' && address !== null ? address.port : port;
      resolvePromise({ server, port: boundPort, host });
    });
  });
}

/**
 * Stop accepting connections, let in-flight work finish within the grace
 * period, then close remaining connections. Calling stop twice is safe.
 */
export async function stopRaksaServer(
  server: Server,
  graceMs: number = WEB_SHUTDOWN_GRACE_MS,
): Promise<void> {
  if (!server.listening) return;

  await new Promise<void>((resolveStop) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const done = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolveStop();
    };

    timer = setTimeout(() => {
      server.closeAllConnections();
      done();
    }, graceMs);
    timer.unref();

    server.close(() => done());
    server.closeIdleConnections();
  });
}

/* Direct execution: `node dist/web/server.js` */

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  startRaksaServer()
    .then(({ server, port, host }) => {
      process.stdout.write(
        `\n  RAKSA — local preflight console\n` +
          `  ─────────────────────────────────────────────\n` +
          `  Listening on http://${host}:${port}\n` +
          `  Bound to ${isLoopbackHost(host) ? 'loopback' : 'a ROUTABLE interface (RAKSA_ALLOW_REMOTE=1)'}.\n` +
          `  Read-only wallet only; no signing, no broadcast: every chain read is read-only.\n` +
          `  Live preflight is ${allowsLivePreflight() ? 'ENABLED' : 'disabled (set RAKSA_LIVE_PREFLIGHT=1)'}.\n\n`,
      );

      const shutdown = (signal: NodeJS.Signals): void => {
        process.stdout.write(
          `[raksa] ${signal} received; shutting down within ${WEB_SHUTDOWN_GRACE_MS} ms\n`,
        );
        stopRaksaServer(server).then(
          () => {
            process.exitCode = 0;
          },
          () => {
            process.exitCode = 1;
          },
        );
      };

      process.once('SIGINT', () => shutdown('SIGINT'));
      process.once('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[raksa] failed to start: ${message}\n`);
      process.exitCode = 1;
    });
}
