/**
 * HTTP transport operational controls: structured access logging and a
 * per-client fixed-window rate limiter.
 *
 * Access-log records exclude request bodies, query strings, and envelopes.
 * The limiter is intended to stop runaway clients, not to enforce billing
 * quotas, and its state is bounded.
 */

import type { IncomingMessage } from 'node:http';

export interface AccessLogFields {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly durationMs: number;
  readonly client: string;
}

/** Emit one structured JSON access-log line. */
export function logAccess(fields: AccessLogFields): void {
  process.stdout.write(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      event: 'http_request',
      method: fields.method,
      path: fields.path,
      status: fields.status,
      durationMs: Math.round(fields.durationMs * 10) / 10,
      client: fields.client,
    }) + '\n',
  );
}

/** Stable client key for throttling; strips the IPv4-mapped IPv6 prefix. */
export function clientKey(req: IncomingMessage): string {
  const address = req.socket.remoteAddress ?? 'unknown';
  return address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
}

export interface RateBucket {
  windowStart: number;
  count: number;
}

export interface RateDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

/**
 * Fixed-window token counter per client. A fixed window can permit a burst at
 * a boundary, which is acceptable for runaway-loop protection.
 */
export function takeToken(
  buckets: Map<string, RateBucket>,
  key: string,
  now: number,
  maxRequests: number,
  windowMs: number,
): RateDecision {
  const bucket = buckets.get(key);

  if (bucket === undefined || now - bucket.windowStart >= windowMs) {
    if (buckets.size > 10_000) buckets.clear();
    buckets.set(key, { windowStart: now, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (bucket.count >= maxRequests) {
    const remainingMs = bucket.windowStart + windowMs - now;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
  }

  bucket.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}
