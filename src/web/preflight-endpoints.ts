/**
 * Preflight HTTP endpoints:
 *   POST /api/preflight          — policy-only evaluation of a signed envelope
 *   POST /api/preflight/live     — same pipeline with read-only chain reads
 *   POST /api/preflight/draft    — assessment of an unsigned native transfer
 *
 * Evaluation is delegated to the authoritative SDK/pipeline. Draft assessment
 * cannot produce `APPROVED`; the live path only reads chain state and never
 * signs or broadcasts.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  readJsonRequestBody,
  sendJson,
} from './http.js';
import { type LivePreflightContext } from './live-context.js';
import {
  validateDraftRequest,
  validateLivePreflightRequest,
  validatePreflightRequest,
} from './validation.js';
import { evaluateEnvelope, evaluateEnvelopeLive } from './sdk.js';
import { gatherDraftFacts } from '../application/preflight/read-only-reads.js';
import {
  assessNativeTransferDraft,
  type DraftChainFacts,
} from '../application/native-transfer-draft.js';

/** `POST /api/preflight` — validate then evaluate through the authoritative SDK. */
export async function handlePreflight(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validatePreflightRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  const evaluation = await evaluateEnvelope({
    envelope: validated.value.envelope,
    chainProfile: validated.value.chainProfile,
    policyPreset: validated.value.policyPreset,
  });

  sendJson(res, 200, { ok: true, result: evaluation });
}

/**
 * `POST /api/preflight/live` — evaluate with read-only chain state. When live
 * mode is disabled the route behaves as unknown (404) and no transport is
 * constructed.
 */
export async function handleLivePreflight(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  if (!live.enabled) {
    sendJson(res, 404, { error: 'NOT_FOUND', message: 'No such API endpoint.' });
    return;
  }

  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validateLivePreflightRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  const rpc = live.createRpc();
  const evaluation = await evaluateEnvelopeLive({
    envelope: validated.value.envelope,
    chainProfile: validated.value.chainProfile,
    policyPreset: validated.value.policyPreset,
    sponsorRole: validated.value.sponsorRole,
    rpc,
  });

  sendJson(res, 200, { ok: true, result: evaluation });
}

/**
 * `POST /api/preflight/draft` — assess an unsigned native-transfer draft.
 * Local checks always run; chain reads are performed only when live mode is
 * enabled, and unavailable reads are reported as UNAVAILABLE.
 */
export async function handleDraftPreflight(
  req: IncomingMessage,
  res: ServerResponse,
  live: LivePreflightContext,
): Promise<void> {
  const body = await readJsonRequestBody(req, res);
  if (!body.ok) return;

  const validated = validateDraftRequest(body.parsed);
  if (!validated.ok) {
    sendJson(res, 400, {
      ok: false,
      error: validated.code,
      message: validated.message,
    });
    return;
  }

  const input = validated.value;
  let facts: DraftChainFacts;
  if (live.enabled) {
    const rpc = live.createRpc();
    facts = await gatherDraftFacts(rpc, input);
  } else {
    facts = {
      liveAvailable: false,
      observedChainId: null,
      balanceWei: null,
      balanceFailure: null,
      estimateGas: null,
      estimateFailure: null,
      blockTag: null,
    };
  }

  const assessment = assessNativeTransferDraft(
    {
      from: input.from,
      to: input.to,
      amountPhars: input.amountPhars,
      chainId: input.chainId,
    },
    facts,
  );

  sendJson(res, 200, { ok: true, result: assessment });
}
