/**
 * HTTP route dispatch for the RAKSA web server.
 *
 * Disabled live-only routes fall through to the generic API 404, so callers
 * cannot distinguish a disabled feature from an unknown path.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  handleConfig,
  handleEvidence,
  handleHealth,
} from './discovery-endpoints.js';
import { methodNotAllowed, sendJson } from './http.js';
import { type LivePreflightContext } from './live-context.js';
import {
  handleDraftPreflight,
  handleLivePreflight,
  handlePreflight,
} from './preflight-endpoints.js';
import { handleReceipt } from './receipt-endpoint.js';
import { serveStatic } from './static-assets.js';

export async function route(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  const method = req.method ?? 'GET';

  let pathname: string;
  let requestUrl: URL | null = null;
  try {
    requestUrl = new URL(req.url ?? '/', 'http://localhost');
    pathname = requestUrl.pathname;
  } catch {
    sendJson(res, 400, { error: 'BAD_REQUEST', message: 'The request URL could not be parsed.' });
    return;
  }

  if (pathname === '/api/health') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleHealth(res);
  }

  if (pathname === '/api/config') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleConfig(res, live);
  }

  if (pathname === '/api/evidence') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleEvidence(res, live);
  }

  if (pathname === '/api/preflight') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handlePreflight(req, res);
  }

  if (live.enabled && pathname === '/api/preflight/live') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handleLivePreflight(req, res, live);
  }

  if (pathname === '/api/preflight/draft') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return handleDraftPreflight(req, res, live);
  }

  if (live.enabled && pathname === '/api/receipt') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return handleReceipt(res, live, requestUrl ? requestUrl.searchParams.get('hash') : null);
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return methodNotAllowed(res, 'GET');
  }
  return serveStatic(res, pathname);
}
