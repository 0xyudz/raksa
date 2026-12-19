/**
 * Static asset serving for the RAKSA web console.
 *
 * Resolved paths are confined to `public/` so URL input cannot read files
 * outside the static root.
 */

import { readFile, stat } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import { SECURITY_HEADERS, sendJson } from './http.js';

const PUBLIC_ROOT = resolve(fileURLToPath(new URL('../../public/', import.meta.url)));

const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
});

/**
 * Resolve a URL path to a file inside `public/`, or `null`.
 *
 * Traversal is prevented by resolving the candidate and requiring the result
 * to remain within `PUBLIC_ROOT`; `normalize` alone is not sufficient.
 */
function resolveStaticPath(urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) return null;

  const relative = decoded === '/' ? '/index.html' : decoded;
  const candidate = resolve(PUBLIC_ROOT, '.' + normalize(relative));

  if (candidate !== PUBLIC_ROOT && !candidate.startsWith(PUBLIC_ROOT + sep)) {
    return null;
  }
  return candidate;
}

export async function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
  const filePath = resolveStaticPath(urlPath);
  if (filePath === null) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }
  if (!info.isFile()) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found.' });
    return;
  }

  let body: Buffer;
  try {
    body = await readFile(filePath);
  } catch {
    sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'The file could not be read.' });
    return;
  }

  const type = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}
