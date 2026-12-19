/**
 * HTTP request/response helpers for the RAKSA web server.
 *
 * Security headers apply to every response. Request bodies are read with a
 * hard size cap so a large or slow body cannot force unbounded buffering.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import { MAX_REQUEST_BODY_BYTES } from './config.js';

/**
 * Headers applied to every response. The CSP forbids external origins, which
 * prevents submitted envelope data from being sent to a third party.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; " +
    "script-src 'self'; " +
    "style-src 'self'; " +
    "img-src 'self' data:; " +
    "font-src 'self'; " +
    "connect-src 'self'; " +
    "form-action 'none'; " +
    "base-uri 'none'; " +
    "frame-ancestors 'none'",
});

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

export function methodNotAllowed(res: ServerResponse, allowed: string): void {
  res.writeHead(405, { 'Allow': allowed, ...SECURITY_HEADERS });
  const body = Buffer.from(
    JSON.stringify({ error: 'METHOD_NOT_ALLOWED', message: `Use ${allowed}.` }),
    'utf8',
  );
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', body.byteLength);
  res.end(body);
}

type BodyRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: 'TOO_LARGE' | 'READ_ERROR'; readonly message: string };

/**
 * Read the request body, enforcing the byte cap on the running total. On
 * overflow the socket is left intact so the caller's 413 response can be sent
 * before the connection is closed.
 */
function readBody(req: IncomingMessage): Promise<BodyRead> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (result: BodyRead): void => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > MAX_REQUEST_BODY_BYTES) {
        chunks.length = 0;
        finish({
          ok: false,
          code: 'TOO_LARGE',
          message: `The request body exceeds the maximum accepted size of ${MAX_REQUEST_BODY_BYTES} bytes.`,
        });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      finish({ ok: true, text: Buffer.concat(chunks).toString('utf8') });
    });

    req.on('error', () => {
      finish({ ok: false, code: 'READ_ERROR', message: 'The request body could not be read.' });
    });

    req.on('aborted', () => {
      finish({ ok: false, code: 'READ_ERROR', message: 'The request was aborted.' });
    });
  });
}

export type JsonBodyOutcome =
  | { readonly ok: true; readonly parsed: unknown }
  | { readonly ok: false };

/**
 * Read a size-capped body and parse it as JSON. Sends 413 for oversize bodies,
 * 400 for read errors or invalid JSON, and closes the connection after an
 * oversize response so remaining bytes are discarded.
 */
export async function readJsonRequestBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<JsonBodyOutcome> {
  const body = await readBody(req);
  if (!body.ok) {
    const status = body.code === 'TOO_LARGE' ? 413 : 400;
    if (body.code === 'TOO_LARGE') {
      res.setHeader('Connection', 'close');
    }
    sendJson(res, status, {
      ok: false,
      error: body.code,
      message: body.message,
    });
    if (body.code === 'TOO_LARGE') {
      res.on('finish', () => req.destroy());
    }
    return { ok: false };
  }

  try {
    return { ok: true, parsed: JSON.parse(body.text) as unknown };
  } catch {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_JSON',
      message: 'The request body is not valid JSON.',
    });
    return { ok: false };
  }
}
