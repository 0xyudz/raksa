/*
 * RAKSA — web console application
 * ============================================================================
 * A dependency-free, same-origin single-page application served by the local
 * RAKSA web server (node dist/web/server.js). It is plain browser JavaScript:
 * no build step, no framework, no third-party script.
 *
 * What this file does:
 *   - hash routing for the seven product areas, documentation articles and a
 *     visible not-found page for unknown routes
 *   - reads GET /api/health, /api/config and /api/evidence
 *   - posts to POST /api/preflight (offline) and, only when the server reports
 *     it enabled, POST /api/preflight/live (read-only chain read)
 *   - renders engine results verbatim, labelled recorded evidence, and the
 *     static documentation with client-side search
 *   - client-side JSON export / clipboard copy, and an in-memory Studio ->
 *     Preflight Check handoff
 *
 * What this file deliberately does NOT do:
 *   - no wallet connection, no key handling, no signing, no broadcasting
 *   - no preflight, policy, verdict or validation logic of its own; the SDK and
 *     the server decide and this page presents the returned evidence
 *   - no hard-coded runtime data: values come from the API responses, from the
 *     generated recorded-evidence assets, or are visibly static page copy
 *   - no persistence: nothing is written to localStorage, sessionStorage,
 *     cookies or IndexedDB; results live in memory only
 *   - no inline event handlers and no inline style attributes (strict CSP)
 */
(() => {
  'use strict';

  /* ══════════════════════════════════════════════════════════════════════
   * 1. Static data and UI vocabulary
   * ══════════════════════════════════════════════════════════════════════ */

  const DOCS = Array.isArray(globalThis.RAKSA_DOCS) ? globalThis.RAKSA_DOCS : [];
  const EXAMPLES = Array.isArray(globalThis.RAKSA_RECORDED_EXAMPLES)
    ? globalThis.RAKSA_RECORDED_EXAMPLES
    : [];
  const BROADCASTS = Array.isArray(globalThis.RAKSA_RECORDED_BROADCASTS)
    ? globalThis.RAKSA_RECORDED_BROADCASTS
    : [];

  const ROUTES = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      href: '#/dashboard',
      blurb: 'Overview of this build, its network profile and labelled recorded evidence.',
    },
    {
      id: 'preflight',
      label: 'Preflight Check',
      href: '#/preflight',
      blurb: 'Check one signed 0x53 envelope offline or (when enabled) with a read-only chain read.',
    },
    {
      id: 'studio',
      label: 'Transaction Studio',
      href: '#/studio',
      blurb: 'Advanced view of the two verified recorded examples. Not required before Preflight Check.',
    },
    {
      id: 'analytics',
      label: 'Analytics',
      href: '#/analytics',
      blurb: 'Recorded preflight and broadcast evidence, and why usage metrics are Unavailable.',
    },
    {
      id: 'deployments',
      label: 'Deployments',
      href: '#/deployments',
      blurb: 'Build facts, chain profile and how to call this local tool.',
    },
    {
      id: 'settings',
      label: 'Settings',
      href: '#/settings',
      blurb: 'Read-only view of server-owned chain profiles, policy presets and limits.',
    },
    {
      id: 'docs',
      label: 'Documentation',
      href: '#/docs/introduction',
      blurb: 'Static reference documents covering SDK, CLI, API, policy and security.',
    },
  ];
  const ROUTE_BY_ID = Object.fromEntries(ROUTES.map((r) => [r.id, r]));

  const TIMEOUTS = { get: 15000, offline: 20000, live: 60000 };

  /* Labels for the ordered sponsor reads, by pipeline position. Values and
   * states are always rendered from the API response; these strings only name
   * the slots the pipeline fills in a fixed order. */
  const SPONSOR_SLOT_LABELS = [
    'paused',
    'allowedTarget',
    'allowedSelector',
    'maxGasLimitPerTx',
    'vault',
    'granted',
    'remaining',
  ];

  /* Offline displayState values are the SDK's own closed set. `tone` selects a
   * presentation colour only; the state string itself is always shown as
   * returned. */
  const DISPLAY_STATE_META = {
    VERIFIED: { tone: 'state', headline: 'Envelope verified; policy not evaluated' },
    VERIFICATION_FAILED: { tone: 'rejected', headline: 'Verification failed' },
    VERIFIED_WRONG_CHAIN: { tone: 'rejected', headline: 'Envelope verified for a different chain' },
    INDETERMINATE: { tone: 'inconclusive', headline: 'Indeterminate' },
    POLICY_APPROVED: { tone: 'approved', headline: 'Policy approved' },
    POLICY_DENIED: { tone: 'rejected', headline: 'Policy denied' },
    POLICY_INDETERMINATE: { tone: 'inconclusive', headline: 'Policy indeterminate — not an approval' },
    INVALID_TRANSACTION: { tone: 'rejected', headline: 'Invalid transaction envelope' },
    INTERNAL_ERROR: { tone: 'rejected', headline: 'Internal error' },
  };

  /* Live outcomes are the unified engine's own closed set. */
  const OUTCOME_META = {
    APPROVED: { tone: 'approved', headline: 'Preflight approved — nothing was signed or broadcast' },
    REJECTED: { tone: 'rejected', headline: 'Preflight rejected — conclusive no for this policy and block' },
    INCONCLUSIVE: { tone: 'inconclusive', headline: 'Preflight inconclusive — not an approval and not a denial' },
  };

  const GUARANTEE_LABELS = {
    senderSignatureVerified: 'Sender signature verified',
    evidenceBoundToTransaction: 'Evidence bound to transaction',
    signed: 'Signed by RAKSA',
    broadcast: 'Broadcast by RAKSA',
    willPayInvoked: 'Sponsor payment call invoked',
    guaranteesInclusion: 'Guarantees inclusion',
    stateMayChangeAfterPreflight: 'State may change after preflight',
  };

  /* ══════════════════════════════════════════════════════════════════════
   * 2. Session state (memory only)
   * ══════════════════════════════════════════════════════════════════════ */

  const state = {
    route: null,
    renderSeq: 0,
    resources: {
      health: { data: null, error: null, at: 0, promise: null, seq: 0 },
      config: { data: null, error: null, at: 0, promise: null, seq: 0 },
      evidence: { data: null, error: null, at: 0, promise: null, seq: 0 },
    },
    preflight: {
      envelope: '',
      exampleId: null,
      source: null,
      presetId: 'standard',
      chainId: 'atlantic',
      mode: 'offline',
      sponsorRole: 'challenge',
      loading: false,
      result: null,
      error: null,
      notice: null,
      fieldError: '',
      dirty: false,
      abort: null,
    },
    pendingAnchor: null,
    sidebarOpen: false,
    search: {
      open: false,
      query: '',
      results: [],
      selected: 0,
      opener: null,
      overview: [],
    },
  };

  /* ══════════════════════════════════════════════════════════════════════
   * 3. Small pure helpers
   * ══════════════════════════════════════════════════════════════════════ */

  const $ = (id) => document.getElementById(id);

  /* The recorded run(0) evidence file contains a legacy cp437/UTF-8 artefact
   * in its prose reason string. Normalise only those bytes for display; every
   * other character is left untouched. */
  function cleanText(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\u0393\u00c7\u00f6/g, '\u2014')
      .replace(/\u0393\u00c7\u00f4/g, '\u2013');
  }

  function esc(value) {
    return cleanText(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isObj(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function dash(value) {
    return value === null || value === undefined || value === '' ? '\u2014' : String(value);
  }

  function groupDigits(value) {
    if (value === null || value === undefined || value === '') return '\u2014';
    const s = String(value);
    if (!/^-?\d+$/.test(s)) return s;
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fmtInt(value) {
    return esc(groupDigits(value));
  }

  function boolText(value) {
    if (value === true) return 'true';
    if (value === false) return 'false';
    return '\u2014';
  }

  function boolChip(value) {
    if (value === true) return '<span class="chip chip-info"><span class="mono">true</span></span>';
    if (value === false) return '<span class="chip chip-neutral"><span class="mono">false</span></span>';
    return '<span class="chip chip-neutral">\u2014</span>';
  }

  /* Convert an unsigned decimal integer string of wei into a decimal string of
   * whole units using BigInt, trimming trailing fraction zeros. Pure display
   * arithmetic; never used for validation or policy logic. */
  function weiToDecimal(wei, decimals) {
    try {
      const s = String(wei);
      if (!/^\d+$/.test(s)) return null;
      const value = BigInt(s);
      const base = 10n ** BigInt(decimals);
      const whole = value / base;
      const frac = (value % base).toString().padStart(decimals, '0').replace(/0+$/, '');
      return frac ? `${whole}.${frac}` : whole.toString();
    } catch {
      return null;
    }
  }

  function weiAmountHtml(wei, denomination) {
    if (wei === null || wei === undefined || wei === '') return '\u2014';
    const raw = String(wei);
    const dec = weiToDecimal(raw, 18);
    if (dec === null) return `<span class="mono">${esc(raw)}</span>`;
    return (
      `<span class="mono">${esc(groupDigits(raw))} wei</span>` +
      `<br /><span class="muted xsmall">= ${esc(dec)} ${esc(denomination)}</span>`
    );
  }

  function gweiFromWei(wei) {
    const dec = weiToDecimal(String(wei), 9);
    return dec === null ? null : dec;
  }

  function bytesText(n) {
    if (n === null || n === undefined || n === '') return '\u2014';
    const num = Number(n);
    if (!Number.isFinite(num) || num < 0) return esc(String(n));
    let extra = '';
    if (num >= 1024 * 1024 && num % (1024 * 1024) === 0) extra = ` (${num / (1024 * 1024)} MiB)`;
    else if (num >= 1024 && num % 1024 === 0) extra = ` (${num / 1024} KiB)`;
    return `${esc(groupDigits(num))} bytes${esc(extra)}`;
  }

  function durationText(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || s < 0) return '\u2014';
    const total = Math.floor(s);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    if (h > 0) return `${h}h ${m}m ${sec}s`;
    if (m > 0) return `${m}m ${sec}s`;
    return `${sec}s`;
  }

  function shortTime(iso) {
    if (!iso) return '\u2014';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  }

  function nowIso() {
    return new Date().toISOString();
  }

  /* Safe key/value table builder. Values are HTML produced by callers. */
  function kvHtml(rows, options = {}) {
    const cls = options.oneCol ? 'kv kv-1col' : 'kv';
    const body = rows
      .map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`)
      .join('');
    return `<dl class="${cls}">${body}</dl>`;
  }

  function factHtml(label, valueHtml, note) {
    return (
      `<div class="fact"><span class="fact-label">${esc(label)}</span>` +
      `<span class="fact-value">${valueHtml}</span>` +
      (note ? `<span class="fact-note">${esc(note)}</span>` : '') +
      '</div>'
    );
  }

  function codeBlockHtml(label, text, options = {}) {
    const wrap = options.wrap === false ? '' : ' code-wrap';
    const copy = options.copy === false ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-action="copy-code">Copy</button>';
    return (
      `<div class="code-block${wrap}">` +
      `<div class="code-head"><span>${esc(label)}</span>${copy}</div>` +
      `<pre><code>${esc(text)}</code></pre></div>`
    );
  }

  function rawJsonDetails(title, value) {
    return (
      `<details class="card card-tight mt">` +
      `<summary class="small muted">${esc(title)}</summary>` +
      `<div class="code-block json-block mt-sm"><div class="code-head"><span>application/json</span></div>` +
      `<pre><code>${esc(JSON.stringify(value, null, 2))}</code></pre></div></details>`
    );
  }

  /* Collapsible container for secondary detail: keeps the default view short
   * while leaving every fact one click away. `sub` is optional helper text. */
  function detailsCardHtml(title, bodyHtml, options = {}) {
    const open = options.open === true ? ' open' : '';
    const cls = options.className ? ` ${options.className}` : '';
    const sub = options.sub ? `<span class="details-sub">${options.sub}</span>` : '';
    return (
      `<details class="card card-tight details-card${cls}"${open}>` +
      `<summary class="details-summary">` +
      `<svg class="details-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" /></svg>` +
      `<span class="details-title">${esc(title)}</span>${sub}` +
      '</summary>' +
      `<div class="details-body">${bodyHtml}</div>` +
      '</details>'
    );
  }

  /* Small stroke icons (styled by the stylesheet). */
  const ICONS = {
    inbox:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 13.5 6.5 5h11L20 13.5v5.5H4v-5.5Z"/><path d="M4 13.5h5l1 2.5h4l1-2.5h5"/></svg>',
    shield:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 20 6v5.5c0 4.8-3.2 8.1-8 9.7-4.8-1.6-8-4.9-8-9.7V6l8-3Z"/><path d="M12 8v5M12 16h.01"/></svg>',
    search:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    lock:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/></svg>',
    doc:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 3.5h8l4 4V20.5H6V3.5Z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0-2.3 6.1"/><path d="M20 5v6h-6"/></svg>',
    copy:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  };

  function emptyStateHtml(title, bodyHtml, icon) {
    return (
      `<div class="empty-state"><div class="empty-icon">${icon || ICONS.inbox}</div>` +
      `<h3>${esc(title)}</h3><p>${bodyHtml}</p></div>`
    );
  }

  function noticeHtml(tone, bodyHtml) {
    const cls =
      tone === 'good' ? 'notice notice-good' : tone === 'warn' ? 'notice notice-warn' : tone === 'error' ? 'notice notice-error' : 'notice notice-info';
    return `<div class="${cls}"><div>${bodyHtml}</div></div>`;
  }

  function skeletonHtml(label) {
    return (
      '<div class="page-header"><span class="eyebrow">RAKSA</span>' +
      `<h1>${esc(label)}</h1>` +
      '<p class="lede">Loading from the local RAKSA API&hellip;</p></div>' +
      '<div class="skeleton-stack" aria-hidden="true">' +
      '<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div></div>' +
      `<div class="loading-row" role="status"><span class="spinner" aria-hidden="true"></span><span>Reading local API resources&hellip;</span></div>`
    );
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 4. API client and resource cache
   * ══════════════════════════════════════════════════════════════════════ */

  class ApiError extends Error {
    constructor(kind, status, code, message) {
      super(message);
      this.name = 'ApiError';
      this.kind = kind; /* network | timeout | aborted | http | parse */
      this.status = status;
      this.code = code;
    }
  }

  async function apiRequest(method, path, options = {}) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs || TIMEOUTS.get);
    const external = options.signal;
    const onExternalAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const headers = { Accept: 'application/json' };
      const init = { method, headers, signal: controller.signal, cache: 'no-store', credentials: 'same-origin' };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(options.body);
      }
      let response;
      try {
        response = await fetch(path, init);
      } catch (err) {
        if (external && external.aborted) {
          throw new ApiError('aborted', 0, 'ABORTED', 'Request cancelled in the browser.');
        }
        if (timedOut) {
          throw new ApiError(
            'timeout',
            0,
            'TIMEOUT',
            `The request did not finish within ${Math.round((options.timeoutMs || TIMEOUTS.get) / 1000)} seconds, so it was aborted in the browser.`,
          );
        }
        throw new ApiError(
          'network',
          0,
          'NETWORK',
          'Could not reach the local RAKSA API. Check that the server process (node dist/web/server.js) is still running and reachable at this address.',
        );
      }
      let text = '';
      try {
        text = await response.text();
      } catch (err) {
        throw new ApiError('network', response.status, 'READ_ERROR', 'The response body could not be read in the browser.');
      }
      let json = null;
      let parsed = false;
      if (text) {
        try {
          json = JSON.parse(text);
          parsed = true;
        } catch (err) {
          parsed = false;
        }
      }
      if (!response.ok) {
        const hasErrorEnvelope = json && typeof json === 'object' && !Array.isArray(json);
        const code = hasErrorEnvelope && typeof json.error === 'string' ? json.error : `HTTP_${response.status}`;
        const message =
          hasErrorEnvelope && typeof json.message === 'string'
            ? json.message
            : text
              ? text.slice(0, 400)
              : response.statusText || 'The server refused the request.';
        throw new ApiError('http', response.status, code, message);
      }
      if (!parsed) {
        throw new ApiError(
          'parse',
          response.status,
          'INVALID_RESPONSE',
          'The local API answered, but the body was not valid JSON, so no result can be shown.',
        );
      }
      return { json, text, status: response.status };
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    }
  }

  /* Fetch a GET resource once (or force it), with in-flight de-duplication and
   * a sequence guard so a slow earlier response can never overwrite a newer
   * one. The returned promise always resolves with the resource record. */
  function ensureResource(name, path, options = {}) {
    const resource = state.resources[name];
    const maxAge = options.maxAge === undefined ? Infinity : options.maxAge;
    const force = options.force === true;
    if (resource.promise && !force) return resource.promise;
    if (!force && resource.data && !resource.error && Date.now() - resource.at < maxAge) {
      return Promise.resolve(resource);
    }
    const mySeq = ++resource.seq;
    const promise = apiRequest('GET', path, { timeoutMs: TIMEOUTS.get })
      .then(({ json }) => {
        if (mySeq !== resource.seq) return resource;
        resource.data = json;
        resource.error = null;
        resource.at = Date.now();
        return resource;
      })
      .catch((err) => {
        if (mySeq !== resource.seq) return resource;
        if (err && err.kind === 'aborted') return resource;
        resource.error = err;
        resource.data = null;
        resource.at = 0;
        return resource;
      })
      .finally(() => {
        if (mySeq === resource.seq) resource.promise = null;
        if (name === 'health') updateHealthChip();
        if (name === 'config') updateNetworkChip();
      });
    resource.promise = promise;
    if (name === 'health') updateHealthChip();
    if (name === 'config') updateNetworkChip();
    return promise;
  }

  function ensureHealth(force) {
    return ensureResource('health', '/api/health', { force: force === true, maxAge: 8000 });
  }

  function ensureConfig(force) {
    return ensureResource('config', '/api/config', { force: force === true });
  }

  function ensureEvidence(force) {
    return ensureResource('evidence', '/api/evidence', { force: force === true });
  }

  function configData() {
    const data = state.resources.config.data;
    return data && typeof data === 'object' ? data : null;
  }

  function updateHealthChip() {
    const el = $('api-status');
    if (!el) return;
    const resource = state.resources.health;
    if (resource.promise && !resource.data) {
      el.className = 'chip chip-neutral';
      el.textContent = 'Checking local API\u2026';
      el.title = 'Checking GET /api/health on the local server process.';
      return;
    }
    if (resource.error) {
      el.className = 'chip chip-bad';
      el.textContent = 'Local API unreachable';
      el.title = `GET /api/health failed: ${resource.error.code || 'error'} — ${resource.error.message}`;
      return;
    }
    if (resource.data) {
      const h = resource.data;
      el.className = h.status === 'ok' ? 'chip chip-good' : 'chip chip-warn';
      el.textContent = `Local API \u00b7 ${cleanText(h.status || 'unknown')}`;
      el.title =
        `Local server process only. scope: ${cleanText(h.scope || '\u2014')}; ` +
        `networkObserved: ${boolText(h.networkObserved)}; sdkLoaded: ${boolText(h.sdkLoaded)}; ` +
        `uptimeSeconds: ${cleanText(h.uptimeSeconds)} (${durationText(h.uptimeSeconds)}). Not a chain health check.`;
      return;
    }
    el.className = 'chip chip-neutral';
    el.textContent = 'Local API not checked';
    el.title = 'GET /api/health has not been requested yet.';
  }

  function updateNetworkChip() {
    const el = $('network-chip');
    const cfg = configData();
    const resource = state.resources.config;
    if (el) {
      if (cfg && cfg.network) {
        el.className = 'chip chip-info';
        el.textContent = `${cleanText(cfg.network.chainName)} \u00b7 ${cleanText(cfg.network.chainId)}`;
        el.title = 'Configured network profile from GET /api/config. A configured value, not a live chain observation.';
      } else if (resource.error) {
        el.className = 'chip chip-bad';
        el.textContent = 'Network config unavailable';
        el.title = `GET /api/config failed: ${resource.error.code || 'error'} — ${resource.error.message}`;
      } else if (resource.promise) {
        el.className = 'chip chip-neutral';
        el.textContent = 'Loading network\u2026';
        el.title = 'Waiting for GET /api/config.';
      }
    }
    const versionEl = document.querySelector('.sidebar-version');
    if (versionEl && cfg && cfg.build && cfg.network) {
      versionEl.textContent = `${cleanText(cfg.build.packageName)}@${cleanText(cfg.build.packageVersion)} \u00b7 ${cleanText(cfg.network.chainName)}`;
    }
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 5. Badges, clipboard, downloads, toast
   * ══════════════════════════════════════════════════════════════════════ */

  function checkStatusBadge(status) {
    const s = status === null || status === undefined ? '' : String(status);
    let cls = 'status-other';
    if (s === 'PASS') cls = 'status-pass';
    else if (s === 'FAIL') cls = 'status-fail';
    else if (s === 'UNAVAILABLE') cls = 'status-unavailable';
    else if (s === 'DELEGATED') cls = 'status-delegated';
    else if (s === 'INDETERMINATE') cls = 'status-unavailable';
    return `<span class="badge ${cls}">${esc(s || '\u2014')}</span>`;
  }

  function outcomeBadge(outcome) {
    const o = outcome === null || outcome === undefined ? '' : String(outcome);
    const meta = OUTCOME_META[o];
    const cls = meta ? meta.tone : 'state';
    return `<span class="badge outcome-${cls}">${esc(o || '\u2014')}</span>`;
  }

  function displayStateBadge(displayState) {
    const s = displayState === null || displayState === undefined ? '' : String(displayState);
    const meta = DISPLAY_STATE_META[s];
    const tone = meta ? meta.tone : 'state';
    return `<span class="badge outcome-${tone === 'state' ? 'state' : tone}">${esc(s || '\u2014')}</span>`;
  }

  function toneClassForTone(tone) {
    if (tone === 'approved' || tone === 'good') return 'chip-good';
    if (tone === 'rejected' || tone === 'bad' || tone === 'error') return 'chip-bad';
    if (tone === 'inconclusive' || tone === 'warn') return 'chip-warn';
    if (tone === 'violet') return 'chip-violet';
    if (tone === 'info') return 'chip-info';
    return 'chip-neutral';
  }

  function chip(text, tone, title) {
    const cls = toneClassForTone(tone);
    return `<span class="chip ${cls}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
  }

  function codeChip(text) {
    return `<span class="chip chip-neutral"><span class="mono">${esc(text)}</span></span>`;
  }

  function verdictChip(verdict) {
    const v = verdict === null || verdict === undefined ? '' : String(verdict);
    let tone = 'neutral';
    if (['SUFFICIENT', 'SUCCEEDED', 'APPROVED', 'VERIFIED_NON_ZERO', 'VERIFIED_ZERO', 'PASS'].includes(v)) tone = 'good';
    else if (['INSUFFICIENT', 'REVERTED', 'REVERT', 'FAIL', 'REJECTED', 'SPONSOR_DECLINED'].includes(v)) tone = 'bad';
    else if (['UNKNOWN', 'UNAVAILABLE', 'UNVERIFIABLE', 'INDETERMINATE', 'REVERT', 'RPC_FAILURE'].includes(v)) tone = 'warn';
    return v ? `<span class="chip ${toneClassForTone(tone)}"><span class="mono">${esc(v)}</span></span>` : '\u2014';
  }

  function toast(message, tone) {
    const region = $('toast-region');
    if (!region) return;
    const el = document.createElement('div');
    el.className = 'toast' + (tone === 'good' ? ' is-good' : tone === 'error' ? ' is-error' : '');
    el.textContent = cleanText(message);
    region.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  async function copyText(text) {
    const str = String(text === null || text === undefined ? '' : text);
    /* Preferred path: async clipboard API in a secure context. */
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch (err) {
      /* fall through to the selection fallback */
    }
    try {
      const helper = document.createElement('textarea');
      helper.className = 'clip-helper';
      helper.value = str;
      helper.setAttribute('readonly', '');
      helper.setAttribute('aria-hidden', 'true');
      helper.tabIndex = -1;
      document.body.appendChild(helper);
      helper.focus();
      helper.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(helper);
      return ok === true;
    } catch (err) {
      return false;
    }
  }

  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 6. Config-driven presentation helpers
   * ══════════════════════════════════════════════════════════════════════ */

  function nativeToken() {
    const cfg = configData();
    return cfg && cfg.network && cfg.network.nativeToken ? String(cfg.network.nativeToken) : 'native token';
  }

  function quotaDenomination() {
    const cfg = configData();
    return cfg && cfg.network && cfg.network.sponsorQuotaDenomination
      ? String(cfg.network.sponsorQuotaDenomination)
      : 'quota units';
  }

  function findPreset(id) {
    const cfg = configData();
    if (!cfg || !Array.isArray(cfg.policyPresets)) return null;
    return cfg.policyPresets.find((p) => p && p.id === id) || null;
  }

  function findProfile(id) {
    const cfg = configData();
    if (!cfg || !Array.isArray(cfg.chainProfiles)) return null;
    return cfg.chainProfiles.find((p) => p && p.id === id) || null;
  }

  /* Render the actual configured value of a policy rule as returned by
   * GET /api/config. Every value is escaped; unknown extra fields are shown
   * verbatim rather than hidden. */
  function ruleValueHtml(rule) {
    if (!isObj(rule)) return '\u2014';
    switch (rule.type) {
      case 'GAS_LIMIT':
        return `<span class="mono">${fmtInt(rule.maxGasLimit)}</span> <span class="muted">gas</span>`;
      case 'VALUE_LIMIT': {
        const dec = weiToDecimal(rule.maxValue, 18);
        return `<span class="mono">${fmtInt(rule.maxValue)}</span> <span class="muted">wei</span>` +
          (dec === null ? '' : `<br /><span class="muted xsmall">= ${esc(dec)} ${esc(nativeToken())}</span>`);
      }
      case 'TARGET_ALLOWLIST': {
        const list = Array.isArray(rule.allowedTargets) ? rule.allowedTargets : [];
        return list.length ? list.map((a) => `<span class="mono break">${esc(a)}</span>`).join('<br />') : '\u2014';
      }
      case 'SENDER_ALLOWLIST': {
        const list = Array.isArray(rule.allowedSenders) ? rule.allowedSenders : [];
        return list.length ? list.map((a) => `<span class="mono break">${esc(a)}</span>`).join('<br />') : '\u2014';
      }
      case 'FUNCTION_SELECTOR': {
        const list = Array.isArray(rule.allowedSelectors) ? rule.allowedSelectors : [];
        return list.length ? list.map((a) => `<span class="mono break">${esc(a)}</span>`).join('<br />') : '\u2014';
      }
      case 'QUOTA': {
        const parts = [];
        if (rule.maxSpendPerWallet !== undefined) {
          parts.push(`maxSpendPerWallet: ${weiAmountHtml(rule.maxSpendPerWallet, quotaDenomination())}`);
        }
        if (rule.windowDuration !== undefined) parts.push(`windowDuration: ${esc(rule.windowDuration === null ? '\u2014' : rule.windowDuration)}`);
        return parts.length ? parts.join('<br />') : '\u2014';
      }
      case 'AUTHORIZATION':
        return `requireSignature: <span class="mono">${esc(boolText(rule.requireSignature))}</span> \u00b7 nonceBased: <span class="mono">${esc(boolText(rule.nonceBased))}</span>`;
      default: {
        const known = new Set(['ruleId', 'type', 'enforcementLayer', 'isMandatory', 'description']);
        const extraKeys = Object.keys(rule).filter((k) => !known.has(k));
        if (!extraKeys.length) return '\u2014';
        return extraKeys
          .map((k) => `${esc(k)}: <span class="mono">${esc(typeof rule[k] === 'object' ? JSON.stringify(rule[k]) : String(rule[k]))}</span>`)
          .join('<br />');
      }
    }
  }

  function rulesTableHtml(rules, options = {}) {
    const list = Array.isArray(rules) ? rules : [];
    if (!list.length) return '<p class="small muted">No rules were returned for this policy preset.</p>';
    const showValue = options.showValue !== false;
    const rows = list
      .map((rule) => {
        const mandatory = rule.isMandatory === true;
        return (
          '<tr>' +
          `<td><span class="mono">${esc(rule.ruleId)}</span></td>` +
          `<td><span class="mono">${esc(rule.type)}</span></td>` +
          `<td>${esc(rule.enforcementLayer)}</td>` +
          `<td>${mandatory ? '<span class="chip chip-info">mandatory</span>' : '<span class="chip chip-neutral">optional</span>'}</td>` +
          (showValue ? `<td>${ruleValueHtml(rule)}</td>` : '') +
          `<td>${esc(rule.description)}</td>` +
          '</tr>'
        );
      })
      .join('');
    const head =
      '<tr><th>Rule ID</th><th>Type</th><th>Layer</th><th>Enforcement</th>' +
      (showValue ? '<th>Configured value</th>' : '') +
      '<th>Description</th></tr>';
    return `<div class="table-wrap"><table class="table table-compact"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
  }

  function presetSummaryHtml(preset, profile) {
    const parts = [];
    if (preset) {
      parts.push(
        `<div class="stack-sm">` +
          `<div class="row">${codeChip(preset.id)} ${chip(preset.label, 'info')} ${codeChip('evaluationMode: ' + preset.evaluationMode)}</div>` +
          `<p class="small muted">${esc(preset.description)}</p>` +
          rulesTableHtml(preset.rules) +
        '</div>',
      );
    }
    if (profile) {
      parts.push(
        `<div class="stack-sm mt-sm">` +
          `<div class="row">${codeChip('chainProfile: ' + profile.id)} ${chip(profile.label, 'info')} ` +
          `${codeChip('chainId: ' + profile.chainId)} ` +
          (profile.isProductionBaseline ? chip('production baseline', 'good') : chip('non-production test profile', 'warn')) +
          '</div>' +
          `<p class="small muted">${esc(profile.description)}</p>` +
        '</div>',
      );
    }
    if (!parts.length) return '<p class="small muted">No configuration is available to describe the current selection.</p>';
    return parts.join('');
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 7. Router, shell and global actions
   * ══════════════════════════════════════════════════════════════════════ */

  function parseRoute() {
    const raw = window.location.hash || '';
    if (!raw || raw === '#' || raw === '#/') {
      return { id: 'dashboard', canonical: '#/dashboard', blank: true };
    }
    if (!raw.startsWith('#/')) {
      return { id: 'notfound', raw };
    }
    const path = raw.slice(2);
    const segments = path.split('/');
    while (segments.length && segments[segments.length - 1] === '') segments.pop();
    const head = segments[0] || '';
    if (!ROUTE_BY_ID[head]) return { id: 'notfound', raw, path };
    if (head === 'docs') {
      let slug = 'introduction';
      if (segments.length > 1) {
        const rawSlug = segments.slice(1).join('/');
        try {
          slug = decodeURIComponent(rawSlug);
        } catch (err) {
          slug = rawSlug;
        }
      }
      return { id: 'docs', slug: slug || 'introduction', raw };
    }
    if (segments.length > 1) return { id: 'notfound', raw, path };
    return { id: head, raw };
  }

  function setActiveNav(routeId) {
    document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
      const active = link.getAttribute('data-route') === routeId;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function setTopbar(title, documentTitle) {
    const el = $('topbar-title');
    if (el) el.textContent = title;
    if (documentTitle) document.title = documentTitle;
  }

  function closeSidebar() {
    const sidebar = $('sidebar');
    const backdrop = $('sidebar-backdrop');
    const menuBtn = $('menu-btn');
    if (sidebar) sidebar.classList.remove('is-open');
    if (backdrop) backdrop.hidden = true;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    state.sidebarOpen = false;
  }

  function toggleSidebar() {
    const sidebar = $('sidebar');
    const backdrop = $('sidebar-backdrop');
    const menuBtn = $('menu-btn');
    if (!sidebar) return;
    const open = !sidebar.classList.contains('is-open');
    sidebar.classList.toggle('is-open', open);
    if (backdrop) backdrop.hidden = !open;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', String(open));
    state.sidebarOpen = open;
  }

  function scrollToTop() {
    window.scrollTo(0, 0);
  }

  async function refreshCurrentRoute() {
    const beforeSeq = state.renderSeq;
    await Promise.all([ensureHealth(true), ensureConfig(true), ensureEvidence(true)]);
    if (state.renderSeq !== beforeSeq) return;
    handleRoute();
  }

  function handleRoute() {
    let route = parseRoute();
    if (route.blank) {
      try {
        window.history.replaceState(null, '', '#/dashboard');
      } catch (err) {
        /* keep going with the parsed dashboard route */
      }
      route = parseRoute();
    }
    state.route = route;
    closeSidebar();
    const token = ++state.renderSeq;
    if (route.id === 'notfound') {
      setActiveNav(null);
      setTopbar('Not found', 'RAKSA \u2014 Page not found');
      renderNotFound(token, route);
      return;
    }
    const meta = ROUTE_BY_ID[route.id];
    setActiveNav(route.id);
    setTopbar(meta ? meta.label : 'Documentation', `RAKSA \u2014 ${meta ? meta.label : 'Documentation'}`);
    switch (route.id) {
      case 'dashboard':
        renderDashboard(token, route);
        break;
      case 'preflight':
        renderPreflight(token, route);
        break;
      case 'studio':
        renderStudio(token, route);
        break;
      case 'analytics':
        renderAnalytics(token, route);
        break;
      case 'deployments':
        renderDeployments(token, route);
        break;
      case 'settings':
        renderSettings(token, route);
        break;
      case 'docs':
        renderDocs(token, route);
        break;
      default:
        renderNotFound(token, route);
    }
  }

  function renderNotFound(token, route) {
    if (token !== state.renderSeq) return;
    const raw = route.raw || window.location.hash || '(empty hash)';
    const items = ROUTES.map(
      (r) =>
        `<li><a href="${r.href}"><strong>${esc(r.label)}</strong></a> <span class="muted">\u2014 ${esc(r.blurb)}</span></li>`,
    ).join('');
    $('view').innerHTML =
      '<div class="page-header">' +
      '<span class="eyebrow">Not found</span>' +
      '<h1>Page not found</h1>' +
      '<p class="lede">The route <code>' +
      esc(raw) +
      '</code> does not match any RAKSA view in this build. Nothing was requested from the API for it. Choose one of the seven product areas below, or open Documentation and press <kbd>Ctrl</kbd>+<kbd>K</kbd> to search.</p>' +
      '</div>' +
      '<div class="card"><div class="card-head"><h2>Available views</h2><span class="section-sub">Hash routing &middot; refresh-safe</span></div>' +
      `<ul class="list-clean">${items}</ul></div>`;
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 8. Shared recorded-evidence renderers (labelled historical data)
   * ══════════════════════════════════════════════════════════════════════ */

  function checksSummaryChips(checks) {
    const list = Array.isArray(checks) ? checks : [];
    const order = ['PASS', 'FAIL', 'DELEGATED', 'UNAVAILABLE', 'INDETERMINATE'];
    const counts = {};
    for (const c of list) {
      const key = c && c.status ? String(c.status) : 'OTHER';
      counts[key] = (counts[key] || 0) + 1;
    }
    const keys = order.filter((k) => counts[k]).concat(Object.keys(counts).filter((k) => !order.includes(k)));
    return keys.map((k) => `<span class="chip chip-neutral"><span class="mono">${esc(k)}</span>&nbsp;${counts[k]}</span>`).join(' ');
  }

  function gweiLineHtml(wei) {
    if (wei === null || wei === undefined || wei === '') return '\u2014';
    const gwei = gweiFromWei(wei);
    return (
      `<span class="mono">${esc(groupDigits(String(wei)))} wei</span>` +
      (gwei === null ? '' : `<br /><span class="muted xsmall">= ${esc(gwei)} gwei</span>`)
    );
  }

  function sponsorValueHtml(value, label) {
    if (value === null || value === undefined) return '\u2014';
    if (label === 'remaining') return weiAmountHtml(value, quotaDenomination());
    if (label === 'vault' && isObj(value)) {
      const known = new Set(['lockedWei', 'maxGasPriceWei', 'pendingExitWei', 'exitReadyBlock']);
      const rows = [];
      if ('lockedWei' in value) rows.push(['lockedWei', weiAmountHtml(value.lockedWei, nativeToken())]);
      if ('maxGasPriceWei' in value) rows.push(['maxGasPriceWei', gweiLineHtml(value.maxGasPriceWei)]);
      if ('pendingExitWei' in value) rows.push(['pendingExitWei', weiAmountHtml(value.pendingExitWei, nativeToken())]);
      if ('exitReadyBlock' in value) rows.push(['exitReadyBlock', fmtInt(value.exitReadyBlock)]);
      for (const key of Object.keys(value)) {
        if (!known.has(key)) rows.push([key, esc(typeof value[key] === 'object' ? JSON.stringify(value[key]) : String(value[key]))]);
      }
      return rows
        .map(([key, valueHtml]) => `<div><span class="mono muted xsmall">${esc(key)}</span>: ${valueHtml}</div>`)
        .join('');
    }
    if (typeof value === 'boolean') return `<span class="mono">${boolText(value)}</span>`;
    if (label === 'maxGasLimitPerTx') {
      return `<span class="mono">${fmtInt(value)}</span> <span class="muted xsmall">gas</span>`;
    }
    if (typeof value === 'object') return `<span class="mono break">${esc(JSON.stringify(value))}</span>`;
    const text = String(value);
    if (/^0x[0-9a-fA-F]+$/.test(text)) return `<span class="mono break">${esc(text)}</span>`;
    if (/^\d+$/.test(text)) return `<span class="mono">${esc(groupDigits(text))}</span>`;
    return esc(text);
  }

  /* Renders an ordered sponsor observation list from either a recorded
   * run (state + value) or a live result (state + value + verified + ...).
   * Labels are positional; everything else comes from the observation. */
  function sponsorObservationsTableHtml(observations) {
    const list = Array.isArray(observations) ? observations : [];
    if (!list.length) return '<p class="small muted">No sponsor observations were returned.</p>';
    const hasLive = list.some((o) => o && (Object.prototype.hasOwnProperty.call(o, 'verified') || Object.prototype.hasOwnProperty.call(o, 'blockTag')));
    const rows = list
      .map((obs, index) => {
        const o = isObj(obs) ? obs : {};
        const label = SPONSOR_SLOT_LABELS[index] || `slot ${index + 1}`;
        const state = o.state === null || o.state === undefined ? '' : String(o.state);
        const stateTone = state.startsWith('VERIFIED')
          ? o.verified === false
            ? 'warn'
            : 'good'
          : 'warn';
        const stateCell =
          `<span class="chip ${toneClassForTone(stateTone)}"><span class="mono">${esc(state || '\u2014')}</span></span>` +
          (o.failureKind ? `<div class="xsmall muted mt-sm">failureKind: <span class="mono">${esc(o.failureKind)}</span></div>` : '');
        const cells = [
          `<td class="mono">${String(index + 1).padStart(2, '0')}</td>`,
          `<td><span class="mono">${esc(label)}</span></td>`,
          `<td>${stateCell}</td>`,
        ];
        if (hasLive) {
          cells.push(`<td><span class="mono">${esc(boolText(o.verified))}</span></td>`);
          cells.push(`<td>${o.blockTag ? `<span class="mono">${esc(o.blockTag)}</span>` : '\u2014'}</td>`);
        }
        cells.push(`<td>${sponsorValueHtml(o.value, label)}</td>`);
        if (hasLive) cells.push(`<td>${esc(o.explanation || '\u2014')}</td>`);
        return `<tr>${cells.join('')}</tr>`;
      })
      .join('');
    const head =
      '<tr><th>#</th><th>Slot</th><th>State</th>' +
      (hasLive ? '<th>Verified</th><th>Block tag</th>' : '') +
      '<th>Value</th>' +
      (hasLive ? '<th>Explanation</th>' : '') +
      '</tr>';
    return `<div class="table-wrap"><table class="table table-compact"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
  }

  function recordedExamplesTableHtml() {
    if (!EXAMPLES.length) {
      return noticeHtml('warn', 'The generated recorded-examples asset is not loaded in this build, so no recorded examples can be shown.');
    }
    const rows = EXAMPLES.map((ex) => {
      const rec = isObj(ex.recorded) ? ex.recorded : {};
      return (
        '<tr>' +
        `<td><strong>${esc(ex.title)}</strong><div class="xsmall muted mono">${esc(ex.call)} \u00b7 <a href="#/studio">open in Studio</a></div></td>` +
        `<td>${outcomeBadge(rec.outcome)}</td>` +
        `<td><span class="mono">${esc(rec.reasonCode || '\u2014')}</span><div class="xsmall muted">block ${fmtInt(rec.blockNumber)}</div></td>` +
        `<td>${fmtInt(rec.checks ? rec.checks.length : null)} checks reached<div class="xsmall muted">${checksSummaryChips(rec.checks)}</div></td>` +
        `<td><span class="mono">${esc(boolText(rec.broadcast))}</span><div class="xsmall muted">submitted: <span class="mono">${esc(boolText(rec.submitted))}</span></div></td>` +
        '</tr>'
      );
    }).join('');
    return (
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Recorded example</th><th>Recorded outcome</th><th>Reason code</th><th>Checks</th><th>Broadcast by RAKSA</th>' +
      `</tr></thead><tbody>${rows}</tbody></table></div>`
    );
  }

  function broadcastsTableHtml() {
    if (!BROADCASTS.length) {
      return noticeHtml('warn', 'The generated recorded-broadcast asset is not loaded in this build, so no external broadcast records can be shown.');
    }
    const rows = BROADCASTS.map((b) => {
      const tone = b.status === '0x1' ? 'good' : b.status === '0x0' ? 'bad' : 'neutral';
      return (
        '<tr>' +
        `<td><strong>${esc(b.label)}</strong><div class="xsmall muted">role ${esc(b.role)}</div></td>` +
        `<td><span class="chip ${toneClassForTone(tone)}">${esc(b.statusLabel)}</span><div class="xsmall muted">status <span class="mono">${esc(b.status)}</span></div></td>` +
        `<td class="mono">${fmtInt(b.blockNumber)}</td>` +
        `<td class="mono">${fmtInt(b.gasUsed)}</td>` +
        `<td><span class="mono break">${esc(b.transactionHash)}</span></td>` +
        `<td>${esc(b.note)}</td>` +
        '</tr>'
      );
    }).join('');
    return (
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Recorded broadcast</th><th>Receipt status</th><th>Block</th><th>Gas used</th><th>Transaction hash</th><th>Recorded note</th>' +
      `</tr></thead><tbody>${rows}</tbody></table></div>`
    );
  }

  function resourceErrorHtml(label, error) {
    const prefix = error && error.status ? `HTTP ${error.status} \u00b7 ` : '';
    const code = (error && error.code) || 'ERROR';
    const message = (error && error.message) || 'The request failed without a message.';
    return noticeHtml(
      'error',
      `<strong>${esc(label)}</strong> could not be read. <span class="mono">${esc(prefix + code)}</span> \u2014 ${esc(message)} ` +
        '<button class="btn btn-sm" type="button" data-action="retry">Retry</button>',
    );
  }

  function evidencePanelHtml(evResource) {
    if (evResource.error) return resourceErrorHtml('GET /api/evidence', evResource.error);
    const ev = evResource.data;
    if (!isObj(ev)) return noticeHtml('warn', 'GET /api/evidence returned no payload.');
    const parts = [];
    const rpc = isObj(ev.rpcObservation) ? ev.rpcObservation : {};
    parts.push(
      kvHtml([
        ['RPC observation state', `<span class="badge outcome-state"><span class="mono">${esc(rpc.state === undefined ? '\u2014' : rpc.state)}</span></span>`],
        ['Live checks performed by this build', fmtInt(rpc.liveChecksPerformedByThisBuild)],
        ['Explanation', esc(rpc.explanation === undefined ? '\u2014' : rpc.explanation)],
      ]),
    );
    const prov = isObj(ev.historicalProvenance) ? ev.historicalProvenance : null;
    if (prov) {
      const files = Array.isArray(prov.sourceFiles) ? prov.sourceFiles : [];
      parts.push(
        '<h3 class="mt">Historical capture provenance</h3>' +
          kvHtml([
            ['Captured at', `${esc(shortTime(prov.capturedAt))}${prov.capturedAtLocal ? `<br /><span class="xsmall muted">${esc(prov.capturedAtLocal)}</span>` : ''}`],
            ['Capture window end', esc(prov.captureWindowEnd ? shortTime(prov.captureWindowEnd) : '\u2014')],
            ['Pinned block', prov.pinnedBlockNumber || prov.pinnedBlockHex
              ? `${fmtInt(prov.pinnedBlockNumber)} ${prov.pinnedBlockHex ? `<span class="mono">(${esc(prov.pinnedBlockHex)})</span>` : ''}`
              : '\u2014'],
            ['Endpoint', `<span class="mono break">${esc(dash(prov.endpoint))}</span>`],
            ['Request count', fmtInt(prov.requestCount)],
            ['Phase', esc(dash(prov.phase))],
            ['Authorization', esc(dash(prov.authorization))],
            ['Source files', files.length ? files.map((f) => `<span class="mono break xsmall">${esc(f)}</span>`).join('<br />') : '\u2014'],
          ]),
      );
    }
    const hist = Array.isArray(ev.historicalObservations) ? ev.historicalObservations : [];
    if (hist.length) {
      parts.push(
        `<h3 class="mt">Historical read-only RPC observations (${hist.length})</h3>` +
          '<div class="stack">' +
          hist
            .map((entry) => {
              const e = isObj(entry) ? entry : {};
              return (
                '<div class="card card-tight">' +
                `<div class="card-head"><div><h3>${esc(dash(e.method))} \u00b7 ${esc(dash(e.description))}</h3>` +
                `<div class="xsmall muted mono">${esc(dash(e.id))}</div></div>` +
                `<div class="row">${chip(`HTTP ${e.httpStatus === undefined ? '\u2014' : e.httpStatus}`, 'neutral')}${chip(`${e.durationMs === undefined ? '\u2014' : e.durationMs} ms`, 'neutral')}${e.jsonRpcError ? chip('jsonRpcError present', 'bad') : chip('jsonRpcError: null', 'neutral')}</div></div>` +
                kvHtml(
                  [
                    ['Request', `<span class="mono break">${esc(dash(e.requestSummary))}</span>`],
                    ['Result summary', esc(dash(e.resultSummary))],
                    ['Limitation', esc(dash(e.limitation))],
                    ['Captured at', esc(shortTime(e.capturedAt))],
                    ['Pinned block', `${fmtInt(e.pinnedBlockNumber)} ${e.pinnedBlockHex ? `<span class="mono">(${esc(e.pinnedBlockHex)})</span>` : ''}`],
                    ['Source file', `<span class="mono break">${esc(dash(e.resultSourceFile))}</span>`],
                  ],
                  { oneCol: true },
                ) +
                (e.resultVerbatim
                  ? `<details class="mt-sm"><summary class="small muted">Verbatim result bytes</summary><div class="code-block code-wrap mt-sm"><div class="code-head"><span>resultVerbatim</span></div><pre><code>${esc(e.resultVerbatim)}</code></pre></div></details>`
                  : '') +
                '</div>'
              );
            })
            .join('') +
          '</div>',
      );
    } else {
      parts.push('<p class="small muted mt">No historical observations are listed in this payload.</p>');
    }
    const onChain = Array.isArray(ev.onChainExecutions) ? ev.onChainExecutions : [];
    if (onChain.length === 0) {
      parts.push(
        '<div class="mt">' +
          noticeHtml(
            'info',
            `<strong>On-chain executions by this build: 0.</strong> ${esc(ev.onChainExplanation || 'No transaction has been submitted or broadcast by this build.')}`,
          ) +
          '</div>',
      );
    } else {
      parts.push('<h3 class="mt">On-chain executions returned</h3>' + rawJsonDetails('onChainExecutions', onChain));
    }
    return parts.join('');
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 9. Dashboard
   * ══════════════════════════════════════════════════════════════════════ */

  function buildFactGrid(cfg, liveEnabled) {
    const build = cfg && isObj(cfg.build) ? cfg.build : null;
    const sdk = cfg && isObj(cfg.sdk) ? cfg.sdk : null;
    const limits = cfg && isObj(cfg.limits) ? cfg.limits : null;
    const facts = [];
    if (build) {
      facts.push(factHtml('Package', `<span class="mono">${esc(build.packageName)}@${esc(build.packageVersion)}</span>`, 'Package identity reported by the server'));
      facts.push(factHtml('Service', `<span class="mono">${esc(build.service)}</span>`));
    }
    if (sdk) {
      facts.push(factHtml('Submission protocol', `<span class="mono break">${esc(sdk.submissionProtocol)}</span>`));
      facts.push(factHtml('Transaction type', `<span class="mono">${esc(sdk.transactionType)}</span>`));
      facts.push(factHtml('SDK Atlantic chain ID', `<span class="mono">${esc(sdk.atlanticChainId)}</span>`));
    }
    if (limits && limits.maxRequestBodyBytes !== undefined) {
      facts.push(factHtml('Request body limit', esc(bytesText(limits.maxRequestBodyBytes)), 'Server-enforced maximum JSON body size'));
    }
    if (cfg && isObj(cfg.livePreflight)) {
      facts.push(
        factHtml(
          'Live preflight',
          liveEnabled ? chip('Enabled (read-only)', 'good') : chip('Disabled (opt-in)', 'warn'),
          'Operator environment flag, read at server startup',
        ),
      );
    }
    return facts.length ? `<div class="fact-grid">${facts.join('')}</div>` : '<p class="small muted">No build facts were returned.</p>';
  }

  async function renderDashboard(token, route) {
    $('view').innerHTML = skeletonHtml('Dashboard');
    await Promise.all([ensureHealth(), ensureConfig(), ensureEvidence()]);
    if (token !== state.renderSeq) return;

    const cfgR = state.resources.config;
    const healthR = state.resources.health;
    const evR = state.resources.evidence;
    const cfg = cfgR.data && isObj(cfgR.data) ? cfgR.data : null;
    const net = cfg && isObj(cfg.network) ? cfg.network : null;
    const sdk = cfg && isObj(cfg.sdk) ? cfg.sdk : null;
    const live = cfg && isObj(cfg.livePreflight) ? cfg.livePreflight : null;
    const liveEnabled = !!(live && live.enabled === true && typeof live.endpoint === 'string' && live.endpoint.length > 0);
    const txType = sdk && sdk.transactionType ? String(sdk.transactionType) : net && net.sponsoredTransactionType ? String(net.sponsoredTransactionType) : '0x53';
    const nativeSym = net && net.nativeToken ? String(net.nativeToken) : 'the native gas token';
    const quotaSym = net && net.sponsorQuotaDenomination ? String(net.sponsorQuotaDenomination) : 'the sponsor quota denomination';
    const out = [];

    out.push(
      '<div class="page-header">' +
        '<div class="page-header-row">' +
        '<div><span class="eyebrow">Overview</span><h1>Dashboard</h1></div>' +
        '<div class="page-actions">' +
        `<button class="btn btn-sm btn-ghost" type="button" data-action="refresh" title="Re-read GET /api/health, /api/config and /api/evidence from the local server">${ICONS.refresh}<span>Refresh</span></button>` +
        '</div></div>' +
        '</div>',
    );

    out.push(
      '<section class="hero-panel">' +
        '<div>' +
        `<h2>Check a sponsored transaction before it is sent</h2>` +
        `<p>RAKSA answers one question from the signed bytes of a ${esc(txType)} envelope: would this exact transaction be sponsored under a fixed policy at one pinned snapshot? Read-only &mdash; no wallet, no signing, no broadcast.</p>` +
        '</div>' +
        '<div class="page-actions">' +
        `<a class="btn btn-primary btn-lg" href="#/preflight">${ICONS.arrow}<span>Start Preflight</span></a>` +
        '</div>' +
        '</section>',
    );

    /* System summary — the few facts worth seeing before acting. */
    const statusFacts = [];
    if (net) {
      statusFacts.push(factHtml('Network', `${esc(dash(net.chainName))} <span class="muted xsmall">chain ${esc(dash(net.chainId))}</span>`, 'Configured profile, not a live chain read'));
    } else {
      statusFacts.push(factHtml('Network', chip('Config unavailable', 'warn')));
    }
    if (healthR.error) {
      statusFacts.push(factHtml('Local API', chip('Unreachable', 'bad'), (healthR.error && healthR.error.code) || 'error'));
    } else if (healthR.data) {
      const h = healthR.data;
      statusFacts.push(
        factHtml(
          'Local API',
          `<span class="chip ${h.status === 'ok' ? 'chip-good' : 'chip-warn'}">${esc(dash(h.status))}</span>`,
          `Local process only · uptime ${durationText(h.uptimeSeconds)}`,
        ),
      );
    } else {
      statusFacts.push(factHtml('Local API', chip('Checking', 'neutral')));
    }
    if (cfg) {
      statusFacts.push(
        factHtml(
          'Live preflight',
          liveEnabled ? chip('Enabled (read-only)', 'good') : chip('Disabled', 'warn'),
          liveEnabled ? 'Read-only chain read, pinned to one block' : 'Opt in with RAKSA_LIVE_PREFLIGHT=1',
        ),
      );
      statusFacts.push(factHtml('Policy presets', `<span class="mono">${esc(String(Array.isArray(cfg.policyPresets) ? cfg.policyPresets.length : 0))}</span>`, 'Server-owned, shown in Settings'));
    }
    if (statusFacts.length) {
      out.push(
        '<section class="section"><div class="section-head"><h2>System status</h2>' +
          '<span class="section-sub">Local API and configuration &middot; no chain read on render</span></div>' +
          `<div class="card"><div class="fact-grid">${statusFacts.join('')}</div>` +
          '<div class="mt">' +
          noticeHtml(
            'info',
            '<strong>Read-only by design.</strong> This page performs no chain read and shows no invented metrics. Local API health covers the Node process only; network values are configuration.',
          ) +
          '</div></div></section>',
      );
    } else {
      out.push('<section class="section">' + resourceErrorHtml('GET /api/config', cfgR.error) + '</section>');
    }

    /* Recent recorded evidence — the two short tables, historical only. */
    out.push(
      '<section class="section"><div class="section-head"><h2>Recent recorded evidence</h2>' +
        `<span class="section-sub">${EXAMPLES.length} recorded preflight result${EXAMPLES.length === 1 ? '' : 's'} &middot; ${BROADCASTS.length} recorded external broadcast${BROADCASTS.length === 1 ? '' : 's'}</span></div>` +
        '<div class="card">' +
        recordedExamplesTableHtml() +
        '<div class="mt">' +
        broadcastsTableHtml() +
        '</div>' +
        '<div class="mt">' +
        noticeHtml(
          'warn',
          '<strong>Recorded, not live.</strong> These are historical results from repository evidence, not a usage counter, not an approval rate and not current chain state. The external broadcasts were signed and sent outside RAKSA. Run <a href="#/preflight">Preflight Check</a> for a fresh evaluation.',
        ) +
        '</div></div></section>',
    );

    /* Everything else is one click away. */
    const details = [];

    const buildBody =
      (cfg ? buildFactGrid(cfg, liveEnabled) : resourceErrorHtml('GET /api/config', cfgR.error)) +
      (net
        ? '<div class="mt">' +
          kvHtml([
            ['Chain name', esc(dash(net.chainName))],
            ['Chain ID', `<span class="mono">${esc(dash(net.chainId))}</span>`],
            ['Sponsored transaction type', `<span class="mono">${esc(dash(net.sponsoredTransactionType))}</span>`],
            ['Native gas token', `<span class="mono">${esc(dash(net.nativeToken))}</span>`],
            ['Sponsor quota denomination', `<span class="mono">${esc(dash(net.sponsorQuotaDenomination))}</span>`],
            ['Reference app', `<span class="mono break">${esc(dash(net.referenceApp))}</span>`],
            ['RPC endpoint', `<span class="mono break">${esc(dash(net.rpcUrl))}</span>`],
            ['Explorer', `<span class="mono break">${esc(dash(net.explorerUrl))}</span>`],
            ['Faucet sponsor', `<span class="mono break">${esc(dash(isObj(net.sponsorAddresses) ? net.sponsorAddresses.faucet : null))}</span>`],
            ['Challenge sponsor', `<span class="mono break">${esc(dash(isObj(net.sponsorAddresses) ? net.sponsorAddresses.challenge : null))}</span>`],
            ['Targeted sponsor', `<span class="mono break">${esc(dash(isObj(net.sponsorAddresses) ? net.sponsorAddresses.targeted : null))}</span>`],
          ]) +
          '<div class="mt">' +
          noticeHtml(
            'info',
            `<strong>${esc(nativeSym)} is not ${esc(quotaSym)}.</strong> ${esc(nativeSym)} pays gas; ${esc(quotaSym)} denominates the ChallengeSponsor per-sender quota. These are configured values, never live chain observations.`,
          ) +
          '</div></div>'
        : '') +
      '<div class="mt">' +
      kvHtml([
        ['Process uptime', healthR.data ? esc(durationText(healthR.data.uptimeSeconds)) : '—'],
        ['Scope', healthR.data ? codeChip(dash(healthR.data.scope)) : '—'],
        ['Network observed', healthR.data ? boolChip(healthR.data.networkObserved) : '—'],
        ['SDK loaded', healthR.data ? boolChip(healthR.data.sdkLoaded) : '—'],
      ]) +
      '</div>' +
      (healthR.error ? '<div class="mt">' + resourceErrorHtml('GET /api/health', healthR.error) + '</div>' : '');
    details.push(detailsCardHtml('Build, network and local API details', buildBody, { sub: 'GET /api/config &middot; GET /api/health' }));

    if (live) {
      const supported = Array.isArray(live.supportedSponsorRoles) ? live.supportedSponsorRoles : [];
      const selectable = Array.isArray(live.selectableSponsorRoles) ? live.selectableSponsorRoles : [];
      const liveBody =
        '<div class="fact-grid">' +
        factHtml('Live preflight', liveEnabled ? chip('Enabled', 'good') : chip('Disabled (404 when absent)', 'warn'), 'Set RAKSA_LIVE_PREFLIGHT=1 before server start') +
        factHtml('Endpoint', liveEnabled ? `<span class="mono">${esc(live.endpoint)}</span>` : '— (absent while disabled)') +
        factHtml('Target chain ID', `<span class="mono">${esc(dash(live.chainId))}</span>`) +
        factHtml('Read-only', boolChip(live.readOnly)) +
        factHtml('RPC endpoint', `<span class="mono break xsmall">${esc(dash(live.rpcUrl))}</span>`) +
        factHtml('Supported sponsor roles', supported.length ? supported.map((r) => codeChip(r)).join(' ') : '—') +
        factHtml('Selectable sponsor roles', selectable.length ? selectable.map((r) => codeChip(r)).join(' ') : '—') +
        '</div>' +
        '<div class="mt">' +
        (liveEnabled
          ? noticeHtml(
              'info',
              '<strong>Enabled and read-only.</strong> A live preflight reads sponsor state at one pinned block and returns the unified engine decision. It never signs, broadcasts or submits; <code>submitted</code> is always <code>false</code>. Roles without a live read path answer <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code>.',
            )
          : noticeHtml(
              'warn',
              '<strong>Live preflight is disabled.</strong> <code>POST /api/preflight/live</code> returns <code>404 NOT_FOUND</code> without <code>RAKSA_LIVE_PREFLIGHT=1</code>. Offline <code>POST /api/preflight</code> stays available with zero network I/O.',
            )) +
        '</div>';
      details.push(detailsCardHtml('Live preflight capability', liveBody, { sub: 'read-only, operator opt-in' }));
    }

    details.push(detailsCardHtml('Static evidence payload', evidencePanelHtml(evR), { sub: 'GET /api/evidence &middot; historical capture' }));

    /* Not available */
    const onChainCount =
      evR.data && Array.isArray(evR.data.onChainExecutions) ? evR.data.onChainExecutions.length : null;
    details.push(
      detailsCardHtml(
        'Not available from this build',
        '<div class="fact-grid">' +
          factHtml('Total preflights run', chip('Unavailable', 'warn'), 'No results or counters are stored. Every evaluation is returned to the caller and discarded.') +
          factHtml('Approval rate / trends', chip('Unavailable', 'warn'), 'No history exists to aggregate, so no percentage or chart is shown.') +
          factHtml('Average gas used', chip('Unavailable', 'warn'), 'Gas estimates appear only inside one live preflight result at its pinned block.') +
          factHtml('Live block height on render', chip('Unavailable', 'warn'), 'Rendering this page performs no chain read; live block numbers come only from a live preflight you run.') +
          factHtml('Sponsor quota on render', chip('Unavailable', 'warn'), 'Quota is observed only inside a live preflight sponsor preview at one pinned block.') +
          factHtml('Recent activity log', chip('Unavailable', 'warn'), 'No event log, database or analytics endpoint exists.') +
          factHtml(
            'Transactions submitted by this build',
            onChainCount === null ? chip('Unavailable', 'warn') : `<span class="mono">${esc(String(onChainCount))}</span>`,
            'The web build has no signing, submit or broadcast path; GET /api/evidence lists no on-chain executions by RAKSA.',
          ) +
          '</div>',
        { sub: 'explicit Unavailable instead of invented metrics' },
      ),
    );

    out.push(`<section class="section stack">${details.join('')}</section>`);

    out.push(
      '<section class="section"><div class="card card-tight"><div class="row row-between">' +
        '<div><strong>Need the details?</strong><div class="small muted">Analytics explains the stateless data boundary. Settings lists every configured value. Documentation covers the SDK, CLI and API.</div></div>' +
        '<div class="page-actions">' +
        '<a class="btn btn-sm btn-ghost" href="#/analytics">Analytics</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/deployments">Deployments</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/settings">Settings</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/introduction">Documentation</a>' +
        '</div></div></div></section>',
    );

    $('view').innerHTML = out.join('');
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 10. Preflight Check — form, request flow, export
   * ══════════════════════════════════════════════════════════════════════ */

  function pfLiveContext() {
    const cfg = configData();
    return cfg && isObj(cfg.livePreflight) ? cfg.livePreflight : null;
  }

  function pfLiveEnabled() {
    const live = pfLiveContext();
    return !!(live && live.enabled === true && typeof live.endpoint === 'string' && live.endpoint.length > 0);
  }

  function normalizePreflightSelection() {
    const pf = state.preflight;
    const cfg = configData();
    if (!cfg) return;
    const presets = Array.isArray(cfg.policyPresets) ? cfg.policyPresets : [];
    if (presets.length && !presets.some((p) => p && p.id === pf.presetId)) pf.presetId = presets[0].id;
    const profiles = Array.isArray(cfg.chainProfiles) ? cfg.chainProfiles : [];
    if (profiles.length && !profiles.some((p) => p && p.id === pf.chainId)) pf.chainId = profiles[0].id;
    const live = cfg.livePreflight && isObj(cfg.livePreflight) ? cfg.livePreflight : null;
    const selectable = live && Array.isArray(live.selectableSponsorRoles) ? live.selectableSponsorRoles : [];
    if (selectable.length && !selectable.includes(pf.sponsorRole)) {
      pf.sponsorRole = selectable.includes('challenge') ? 'challenge' : selectable[0];
    }
    if (pf.mode === 'live' && !pfLiveEnabled()) pf.mode = 'offline';
  }

  function pfSourceNoteHtml() {
    const pf = state.preflight;
    if (!pf.envelope) return '';
    if (pf.source === 'example' && pf.exampleId) {
      const ex = EXAMPLES.find((e) => e && e.id === pf.exampleId);
      if (ex) {
        return noticeHtml(
          'info',
          `<strong>Recorded example loaded: ${esc(ex.title)}.</strong> <span class="muted">${esc(ex.note)}</span> <a href="#/studio">Open in Transaction Studio</a>`,
        );
      }
    }
    return '<p class="xsmall muted">Pasted envelope. The browser performs no format checks &mdash; the server validates and the SDK evaluates.</p>';
  }

  function pfSelectionInfoHtml() {
    const pf = state.preflight;
    const preset = findPreset(pf.presetId);
    const profile = findProfile(pf.chainId);
    if (!preset && !profile) {
      return '<p class="small muted">Policy presets and chain profiles are unavailable because configuration could not be read.</p>';
    }
    return `<div class="notice notice-info"><div>${presetSummaryHtml(preset, profile)}</div></div>`;
  }

  function pfModeHelpHtml() {
    const pf = state.preflight;
    const live = pfLiveContext();
    const liveEnabled = pfLiveEnabled();
    if (pf.mode === 'live' && liveEnabled) {
      return `Read-only chain read through <code>${esc(live.endpoint)}</code>, pinned to one block per request. Nothing is signed or broadcast.`;
    }
    return liveEnabled
      ? 'Offline posts to <code>POST /api/preflight</code> with <strong>zero network I/O</strong>.'
      : 'Offline posts to <code>POST /api/preflight</code> with <strong>zero network I/O</strong>. Live mode is disabled on this server (<code>RAKSA_LIVE_PREFLIGHT=1</code> not set).';
  }
  function pfRoleHelpHtml() {
    const pf = state.preflight;
    const live = pfLiveContext();
    const supported = live && Array.isArray(live.supportedSponsorRoles) ? live.supportedSponsorRoles : [];
    if (!live) return '';
    if (supported.includes(pf.sponsorRole)) {
      return `Role <code>${esc(pf.sponsorRole)}</code> has a live read path and is sent as <code>sponsorRole</code>.`;
    }
    return `Role <code>${esc(pf.sponsorRole)}</code> is selectable but has no live read path in this build; the engine answers <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code>.`;
  }

  function pfRequestPreviewHtml() {
    const pf = state.preflight;
    if (!configData()) {
      return '<p class="small muted">Request preview is unavailable until <code>GET /api/config</code> succeeds.</p>';
    }
    const live = pf.mode === 'live';
    const endpoint = live ? '/api/preflight/live' : '/api/preflight';
    const shape = {
      envelope: pf.envelope ? `<envelope: ${pf.envelope.length} characters>` : '<empty>',
      policyPresetId: pf.presetId,
      chainProfileId: pf.chainId,
    };
    if (live) shape.sponsorRole = pf.sponsorRole;
    return (
      '<div class="row">' +
      chip(`POST ${endpoint}`, 'info') +
      chip(live ? 'live · read-only chain read' : 'offline · zero network I/O', live ? 'info' : 'neutral') +
      chip(`browser timeout ${live ? TIMEOUTS.live / 1000 : TIMEOUTS.offline / 1000}s`, 'neutral') +
      '</div>' +
      '<div class="mt-sm">' +
      codeBlockHtml('request body shape (envelope abbreviated)', JSON.stringify(shape, null, 2), { copy: false }) +
      '</div>' +
      '<p class="xsmall muted mt-sm">The envelope is sent verbatim to the local server. The browser checks only that the field is not empty; format, hex, size, policy and verdict logic all live on the server.</p>'
    );
  }

  function pfStatusText() {
    const pf = state.preflight;
    if (pf.loading) return `Waiting for the local API (${pf.mode === 'live' ? 'live' : 'offline'})…`;
    return '';
  }

  function preflightFormHtml() {
    const pf = state.preflight;
    const cfg = configData();
    const presets = cfg && Array.isArray(cfg.policyPresets) ? cfg.policyPresets : [];
    const profiles = cfg && Array.isArray(cfg.chainProfiles) ? cfg.chainProfiles : [];
    const live = pfLiveContext();
    const liveEnabled = pfLiveEnabled();
    const selectable = live && Array.isArray(live.selectableSponsorRoles) ? live.selectableSponsorRoles : [];
    const supported = live && Array.isArray(live.supportedSponsorRoles) ? live.supportedSponsorRoles : [];
    const presetOptions = presets
      .map((p) => `<option value="${esc(p.id)}"${p.id === pf.presetId ? ' selected' : ''}>${esc(p.label)} \u2014 ${esc(p.id)}</option>`)
      .join('');
    const profileOptions = profiles
      .map(
        (p) =>
          `<option value="${esc(p.id)}"${p.id === pf.chainId ? ' selected' : ''}>${esc(p.label)} \u2014 chain ${esc(p.chainId)}${p.isProductionBaseline ? ' (production baseline)' : ''}</option>`,
      )
      .join('');
    const roleOptions = selectable
      .map(
        (r) =>
          `<option value="${esc(r)}"${r === pf.sponsorRole ? ' selected' : ''}>${esc(r)}${supported.includes(r) ? ' \u2014 live read path supported' : ' \u2014 no live read path'}</option>`,
      )
      .join('');
    return (
      '<div class="card card-emphasis pf-card">' +
        '<div class="card-head"><div><h2>Signed transaction envelope</h2>' +
        `<div class="card-note">One input: the signed ${esc((cfg && cfg.sdk && cfg.sdk.transactionType) || '0x53')} envelope. Target, calldata, value, gas, fees, chain ID, nonce, sender and payer all live inside its bytes.</div></div>` +
        '<div class="row">' +
        chip(pf.mode === 'live' ? 'Live \u00b7 read-only' : 'Offline \u00b7 no network I/O', pf.mode === 'live' ? 'info' : 'neutral') +
        '</div></div>' +
        '<div class="field mt">' +
        '<label class="field-label pf-label" for="pf-envelope"><span>Signed envelope (hex)</span><span class="optional" id="pf-envelope-meta"></span></label>' +
        '<textarea class="textarea pf-textarea" id="pf-envelope" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="0x&hellip; paste the signed 0x53 transaction envelope (hex, starting with 0x)"></textarea>' +
        '<div class="field-help">Expected format: one hex string starting with <code>0x</code> &mdash; the already-signed transaction, not a private key or an unsigned transaction.</div>' +
        '<div class="row mt-sm">' +
        '<button class="btn btn-sm" type="button" id="pf-load-run1">Load run(1) example</button>' +
        '<button class="btn btn-sm" type="button" id="pf-load-run0">Load run(0) example</button>' +
        '<button class="btn btn-sm btn-ghost" type="button" id="pf-clear">Clear</button>' +
        '<span class="xsmall muted">Recorded examples are already-signed test vectors; they contain no key material.</span>' +
        '</div>' +
        '<div class="field-error" id="pf-envelope-error" hidden></div>' +
        '<div id="pf-source-note" class="mt-sm"></div>' +
        '</div>' +
        '<div class="page-actions mt pf-actions">' +
        '<button class="btn btn-primary btn-lg" type="submit" id="pf-submit">Check Transaction</button>' +
        '<button class="btn" type="button" id="pf-cancel" hidden>Cancel request</button>' +
        '<span class="small muted" id="pf-form-status" role="status"></span>' +
        '</div>' +
        '<p class="xsmall muted mt-sm">The browser never builds, signs, simulates in-app or broadcasts. It posts the envelope to the local RAKSA API; the authoritative engine decides; this page renders the returned fields verbatim.</p>' +
        detailsCardHtml(
          'Policy & chain configuration',
          '<div class="form-grid">' +
            '<div class="field"><label class="field-label" for="pf-preset">Policy preset</label>' +
            `<select class="select" id="pf-preset"${presets.length ? '' : ' disabled'}>${presetOptions || '<option value="">No presets available</option>'}</select>` +
            '<div class="field-help">Server-owned preset from <code>GET /api/config</code>. Its actual rule values are shown below.</div></div>' +
            '<div class="field"><label class="field-label" for="pf-chain">Chain profile</label>' +
            `<select class="select" id="pf-chain"${profiles.length ? '' : ' disabled'}>${profileOptions || '<option value="">No profiles available</option>'}</select>` +
            '<div class="field-help">Sent as <code>chainProfileId</code>. Only <code>atlantic</code> is the production baseline.</div></div>' +
            '</div>' +
            '<div id="pf-selection-info" class="mt"></div>' +
            '<div class="form-grid mt">' +
            '<div class="field">' +
            '<span class="field-label" id="pf-mode-label">Evaluation mode</span>' +
            '<div class="segmented" role="group" aria-labelledby="pf-mode-label">' +
            `<button class="segmented-btn${pf.mode === 'offline' ? ' is-active' : ''}" type="button" data-pf-mode="offline" aria-pressed="${pf.mode === 'offline'}">Offline</button>` +
            `<button class="segmented-btn${pf.mode === 'live' ? ' is-active' : ''}" type="button" data-pf-mode="live" aria-pressed="${pf.mode === 'live'}"${liveEnabled ? '' : ' disabled title="Requires RAKSA_LIVE_PREFLIGHT=1 on the server"'}>Live (read-only chain read)</button>` +
            '</div>' +
            '<div class="field-help" id="pf-mode-help"></div>' +
            '</div>' +
            `<div class="field" id="pf-role-field"${pf.mode === 'live' ? '' : ' hidden'}>` +
            '<label class="field-label" for="pf-role">Sponsor role <span class="optional">live request only</span></label>' +
            `<select class="select" id="pf-role"${liveEnabled ? '' : ' disabled'}>${roleOptions || '<option value="">No selectable roles reported</option>'}</select>` +
            '<div class="field-help" id="pf-role-help"></div>' +
            '</div>' +
            '</div>',
          { sub: '<span id="pf-config-summary"></span>', className: 'pf-config-details' },
        ) +
        '</div>'
    );
  }

  function syncPreflightForm() {
    const pf = state.preflight;
    const ta = $('pf-envelope');
    if (!ta) return;
    if (ta.value !== pf.envelope) ta.value = pf.envelope;
    normalizePreflightSelection();
    const meta = $('pf-envelope-meta');
    if (meta) meta.textContent = pf.envelope.length ? `${pf.envelope.length} characters` : 'empty';
    const note = $('pf-source-note');
    if (note) note.innerHTML = pfSourceNoteHtml();
    const info = $('pf-selection-info');
    if (info) info.innerHTML = pfSelectionInfoHtml();
    const preview = $('pf-request-preview');
    if (preview) preview.innerHTML = pfRequestPreviewHtml();
    const presetSel = $('pf-preset');
    if (presetSel && presetSel.value !== pf.presetId) presetSel.value = pf.presetId;
    const chainSel = $('pf-chain');
    if (chainSel && chainSel.value !== pf.chainId) chainSel.value = pf.chainId;
    const roleSel = $('pf-role');
    if (roleSel) {
      if (roleSel.value !== pf.sponsorRole) roleSel.value = pf.sponsorRole;
      roleSel.disabled = !pfLiveEnabled() || pf.mode !== 'live';
    }
    const roleField = $('pf-role-field');
    if (roleField) roleField.hidden = pf.mode !== 'live';
    const liveEnabled = pfLiveEnabled();
    document.querySelectorAll('[data-pf-mode]').forEach((btn) => {
      const active = btn.getAttribute('data-pf-mode') === pf.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      if (btn.getAttribute('data-pf-mode') === 'live') btn.disabled = !liveEnabled;
    });
    const modeHelp = $('pf-mode-help');
    if (modeHelp) modeHelp.innerHTML = pfModeHelpHtml();
    const roleHelp = $('pf-role-help');
    if (roleHelp) roleHelp.innerHTML = pfRoleHelpHtml();
    const submit = $('pf-submit');
    if (submit) {
      submit.disabled = pf.loading || !configData();
      submit.innerHTML = pf.loading
        ? '<span class="spin" aria-hidden="true"></span><span>Checking&hellip;</span>'
        : 'Check Transaction';
    }
    const configSummary = $('pf-config-summary');
    if (configSummary) {
      const preset = findPreset(pf.presetId);
      const profile = findProfile(pf.chainId);
      const parts = [];
      if (preset) parts.push(`${esc(preset.label)}`);
      if (profile) parts.push(`${esc(profile.label)}`);
      parts.push(pf.mode === 'live' ? 'live &middot; read-only' : 'offline');
      configSummary.innerHTML = parts.join(' &middot; ');
    }
    const cancel = $('pf-cancel');
    if (cancel) {
      cancel.hidden = !pf.loading;
      cancel.disabled = !pf.loading;
    }
    const status = $('pf-form-status');
    if (status) status.textContent = pfStatusText();
    const errEl = $('pf-envelope-error');
    if (errEl) {
      errEl.hidden = !pf.fieldError;
      errEl.textContent = pf.fieldError || '';
    }
    const stale = $('pf-stale');
    if (stale) stale.hidden = !(pf.result && pf.dirty);
  }

  function bindPreflightEvents() {
    const pf = state.preflight;
    const form = $('pf-form');
    const ta = $('pf-envelope');
    if (!form || !ta) return;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitPreflight();
    });

    ta.addEventListener('input', () => {
      pf.envelope = ta.value;
      pf.fieldError = '';
      if (pf.exampleId) {
        pf.exampleId = null;
        pf.source = 'paste';
      } else if (pf.envelope && !pf.source) {
        pf.source = 'paste';
      } else if (!pf.envelope) {
        pf.source = null;
      }
      if (pf.result) pf.dirty = true;
      syncPreflightForm();
    });

    const loadExample = (id) => {
      const ex = EXAMPLES.find((e) => e && e.id === id);
      if (!ex) {
        toast('The recorded examples asset is not loaded in this build.', 'error');
        return;
      }
      pf.envelope = ex.envelope;
      pf.exampleId = ex.id;
      pf.source = 'example';
      pf.fieldError = '';
      pf.error = null;
      pf.notice = null;
      if (pf.result) pf.dirty = true;
      syncPreflightForm();
      toast(`Loaded recorded example ${ex.call} (${ex.envelope.length} characters).`, 'good');
    };
    const run1 = $('pf-load-run1');
    if (run1) run1.addEventListener('click', () => loadExample('run1'));
    const run0 = $('pf-load-run0');
    if (run0) run0.addEventListener('click', () => loadExample('run0'));
    const clearBtn = $('pf-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        pf.envelope = '';
        pf.exampleId = null;
        pf.source = null;
        pf.fieldError = '';
        pf.error = null;
        pf.notice = null;
        if (pf.result) pf.dirty = true;
        syncPreflightForm();
        ta.focus();
      });
    }

    const presetSel = $('pf-preset');
    if (presetSel) {
      presetSel.addEventListener('change', () => {
        pf.presetId = presetSel.value;
        if (pf.result) pf.dirty = true;
        syncPreflightForm();
      });
    }
    const chainSel = $('pf-chain');
    if (chainSel) {
      chainSel.addEventListener('change', () => {
        pf.chainId = chainSel.value;
        if (pf.result) pf.dirty = true;
        syncPreflightForm();
      });
    }
    const roleSel = $('pf-role');
    if (roleSel) {
      roleSel.addEventListener('change', () => {
        pf.sponsorRole = roleSel.value;
        if (pf.result) pf.dirty = true;
        syncPreflightForm();
      });
    }
    document.querySelectorAll('[data-pf-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const mode = btn.getAttribute('data-pf-mode');
        if (mode !== 'offline' && mode !== 'live') return;
        if (mode === 'live' && !pfLiveEnabled()) return;
        if (pf.mode === mode) return;
        pf.mode = mode;
        if (pf.result) pf.dirty = true;
        pf.error = null;
        pf.notice = null;
        syncPreflightForm();
        renderPreflightResultRegion();
      });
    });
    const cancelBtn = $('pf-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', cancelPreflight);
  }

  async function renderPreflight(token, route) {
    $('view').innerHTML = skeletonHtml('Preflight Check');
    await Promise.all([ensureHealth(), ensureConfig()]);
    if (token !== state.renderSeq) return;
    normalizePreflightSelection();
    const cfg = configData();
    const configNotice = cfg ? '' : resourceErrorHtml('GET /api/config', state.resources.config.error);
    const txType = (cfg && cfg.sdk && cfg.sdk.transactionType) || '0x53';
    $('view').innerHTML =
      '<div class="page-header">' +
      '<div class="page-header-row"><div><span class="eyebrow">Evaluate</span><h1>Preflight Check</h1></div>' +
      '<div class="page-actions"><a class="btn btn-sm btn-ghost" href="#/docs/preflight-workflow">Preflight workflow docs</a></div></div>' +
      `<p class="lede">Paste one signed ${esc(txType)} envelope and check whether it would be sponsored under the selected policy. Read-only: nothing is signed, submitted or broadcast.</p>` +
      '</div>' +
      configNotice +
      `<form id="pf-form" novalidate>${preflightFormHtml()}</form>` +
      '<section class="section">' +
      '<div class="section-head"><h2 id="pf-result-title">Evaluation result</h2><span class="section-sub">Returned by the local API &middot; kept in memory only &middot; never stored</span></div>' +
      '<div id="pf-stale" class="notice notice-warn" hidden><div><strong>Inputs changed since this result.</strong> The result below is still for the earlier request shown in its metadata; run preflight again to evaluate the current inputs.</div></div>' +
      '<div id="pf-result-region" class="mt-sm"></div>' +
      '</section>' +
      '<section class="section">' +
      '<details class="card card-tight details-card">' +
      '<summary class="details-summary">' +
      '<svg class="details-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" /></svg>' +
      '<span class="details-title">Request preview</span>' +
      '<span class="details-sub">POST body shape and timeouts</span>' +
      '</summary>' +
      '<div class="details-body" id="pf-request-preview"></div>' +
      '</details>' +
      '</section>';
    bindPreflightEvents();
    syncPreflightForm();
    renderPreflightResultRegion();
    scrollToTop();
  }

  async function submitPreflight() {
    const pf = state.preflight;
    if (pf.loading) return;
    if (!configData()) {
      toast('Configuration is unavailable. Restart the local server and retry.', 'error');
      return;
    }
    const ta = $('pf-envelope');
    if (ta) pf.envelope = ta.value;
    if (!pf.envelope.trim()) {
      pf.fieldError = 'Paste a signed envelope or load a recorded example before running preflight.';
      syncPreflightForm();
      if (ta) ta.focus();
      return;
    }
    normalizePreflightSelection();
    const modeAtStart = pf.mode === 'live' && pfLiveEnabled() ? 'live' : 'offline';
    const isLive = modeAtStart === 'live';
    const endpoint = isLive ? '/api/preflight/live' : '/api/preflight';
    const body = { envelope: pf.envelope, policyPresetId: pf.presetId, chainProfileId: pf.chainId };
    if (isLive) body.sponsorRole = pf.sponsorRole;
    const preset = findPreset(pf.presetId);
    const profile = findProfile(pf.chainId);
    const request = {
      method: 'POST',
      endpoint,
      body,
      mode: modeAtStart,
      presetLabel: preset ? preset.label : null,
      chainLabel: profile ? profile.label : null,
      chainIsBaseline: profile ? profile.isProductionBaseline === true : null,
    };
    const controller = new AbortController();
    pf.loading = true;
    pf.fieldError = '';
    pf.error = null;
    pf.notice = null;
    pf.result = null;
    pf.dirty = false;
    pf.abort = controller;
    syncPreflightForm();
    renderPreflightResultRegion();
    try {
      const { json, text, status } = await apiRequest('POST', endpoint, {
        body,
        timeoutMs: isLive ? TIMEOUTS.live : TIMEOUTS.offline,
        signal: controller.signal,
      });
      if (pf.abort !== controller) return;
      pf.loading = false;
      pf.abort = null;
      pf.result = { request, response: json, rawText: text, status, mode: modeAtStart, receivedAt: nowIso() };
      ensureHealth(false);
    } catch (err) {
      if (pf.abort !== controller) return;
      pf.loading = false;
      pf.abort = null;
      if (err && err.kind === 'aborted') {
        pf.notice = {
          tone: 'warn',
          html: '<strong>Request cancelled in the browser.</strong> The connection was aborted client-side; no preflight result was returned or recorded.',
        };
      } else {
        pf.error = {
          kind: (err && err.kind) || 'error',
          status: (err && err.status) || 0,
          code: (err && err.code) || 'ERROR',
          message: (err && err.message) || 'The request failed without a message.',
          request,
        };
      }
    }
    syncPreflightForm();
    renderPreflightResultRegion();
  }

  function cancelPreflight() {
    const pf = state.preflight;
    if (pf.abort) {
      try {
        pf.abort.abort();
      } catch (err) {
        /* nothing else to abort */
      }
    }
  }

  function exportPreflightPayload() {
    const pf = state.preflight;
    if (!pf.result) return null;
    return {
      exportFormat: 'raksa-preflight-export/1',
      exportedAt: nowIso(),
      request: {
        method: 'POST',
        endpoint: pf.result.request.endpoint,
        body: pf.result.request.body,
      },
      response: pf.result.response,
    };
  }

  function exportPreflightJson() {
    const payload = exportPreflightPayload();
    if (!payload) return;
    const mode = (state.preflight.result && state.preflight.result.mode) || 'preflight';
    const stamp = nowIso().replace(/[:.]/g, '-');
    downloadJson(`raksa-preflight-${mode}-${stamp}.json`, payload);
    toast('Exported the request metadata and the exact API response as a JSON file (client-side).', 'good');
  }

  async function copyPreflightResponse() {
    const pf = state.preflight;
    if (!pf.result) return;
    const ok = await copyText(JSON.stringify(pf.result.response, null, 2));
    if (ok) toast('Copied the exact API response JSON to the clipboard.', 'good');
    else toast('Clipboard copy failed in this browser. Use Export JSON instead.', 'error');
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 11. Preflight Check — result renderers
   * ══════════════════════════════════════════════════════════════════════ */

  function preflightErrorHtml(error, request) {
    const kind = (error && error.kind) || 'error';
    const status = (error && error.status) || 0;
    const code = (error && error.code) || 'ERROR';
    const message = (error && error.message) || 'The request failed without a message.';
    const req = request || (error && error.request) || null;
    const endpoint = req && req.endpoint ? req.endpoint : '/api/preflight';
    const isLive = req && req.mode === 'live';
    const prefix = status ? `HTTP ${status} · ` : '';
    let title = 'No preflight verdict was returned';
    let hint;
    if (kind === 'timeout') {
      title = 'The request timed out in the browser';
      hint = `The browser aborted the request after ${Math.round((isLive ? TIMEOUTS.live : TIMEOUTS.offline) / 1000)} seconds. No result reached this page. The server may still be finishing the evaluation, or the configured RPC endpoint may be slow. Nothing was signed, submitted or broadcast.`;
    } else if (kind === 'network') {
      title = 'The local RAKSA API could not be reached';
      hint = 'Confirm the local server process is still running in a terminal (node dist/web/server.js) and that this page is served from the same address and port. No request reached the preflight engine.';
    } else if (status === 404 && isLive) {
      title = 'Live preflight is not enabled on this server';
      hint = 'POST /api/preflight/live only exists when the server process was started with RAKSA_LIVE_PREFLIGHT=1. Restart the server with that flag to opt in to the read-only live path, or switch to Offline mode. No live chain read was performed.';
    } else if (status === 400) {
      title = 'The server rejected the request as invalid';
      hint = `The request was refused before any verdict (${code}). Check that the envelope is one complete signed 0x53 hex string with no extra text, and that the selected policy preset and chain profile exist on the server. The message below is the server's own explanation. No policy or verification result exists for it.`;
    } else if (status === 413) {
      title = 'The request body exceeded the server limit';
      hint = 'The server refused the request because its JSON body is larger than limits.maxRequestBodyBytes (see Settings). Shorten the envelope or parameter values and retry.';
    } else if (status === 429 || status === 503) {
      title = 'The server is temporarily busy or unavailable';
      hint = 'The local server refused to take the request right now. Wait briefly and retry. No result was produced.';
    } else if (status >= 500) {
      title = 'The server returned an internal error';
      hint = 'The server failed while handling the request. The message below is the error it returned; no preflight verdict was produced.';
    } else if (kind === 'parse') {
      title = 'The server response could not be read as JSON';
      hint = 'The HTTP response was not JSON, so this page cannot show a verdict. Check the server terminal output.';
    } else if (kind === 'http') {
      hint = `The server refused the request with ${code}. The message below is its own explanation. No preflight verdict was produced.`;
    } else {
      hint = 'The request failed before a result was returned. No preflight verdict was produced.';
    }
    return (
      '<div class="card card-warn" id="pf-error" role="alert">' +
      `<div class="card-head"><div><h2>${esc(title)}</h2>` +
      '<div class="card-note">This is a request failure, not an evaluation. It is never an approval, a rejection or an inconclusive verdict.</div></div>' +
      chip(prefix + code, 'bad') +
      '</div>' +
      kvHtml([
        ['Endpoint', `<span class="mono">POST ${esc(endpoint)}</span>`],
        ['Failure kind', `<span class="mono">${esc(kind)}</span>${status ? ` · <span class="mono">HTTP ${esc(String(status))}</span>` : ''}`],
        ['Error code', `<span class="mono">${esc(code)}</span>`],
        ['Server message', esc(message)],
        ['Request mode', esc(isLive ? 'Live (read-only chain read)' : 'Offline (zero network I/O)')],
      ]) +
      `<p class="small muted mt">${esc(hint)}</p>` +
      '<div class="page-actions mt">' +
      '<button class="btn btn-sm btn-primary" type="button" data-action="pf-retry">Retry preflight</button>' +
      '<a class="btn btn-sm btn-ghost" href="#/settings">Check server configuration</a>' +
      '</div>' +
      '</div>'
    );
  }

  function preflightResultRegionHtml() {
    const pf = state.preflight;
    if (pf.loading) {
      const live = pf.mode === 'live';
      return (
        '<div class="card card-tight">' +
        '<div class="loading-row" role="status"><span class="spinner" aria-hidden="true"></span>' +
        `<span><strong>${live ? 'Running live preflight…' : 'Checking transaction…'}</strong> ` +
        `${live ? `POST ${esc((pfLiveContext() && pfLiveContext().endpoint) || '/api/preflight/live')} — read-only chain read pinned to one block; this can take several seconds.` : 'POST /api/preflight — local verification and policy evaluation with zero network I/O.'} ` +
        'Nothing is signed or broadcast.</span></div>' +
        `<p class="xsmall muted mt-sm">Waiting on the local server. Cancel with Cancel request; a cancelled request returns no verdict. ${live ? `Browser timeout: ${TIMEOUTS.live / 1000} seconds.` : `Browser timeout: ${TIMEOUTS.offline / 1000} seconds.`}</p>` +
        '</div>'
      );
    }
    if (pf.error) return preflightErrorHtml(pf.error, pf.error.request);
    if (pf.notice) return noticeHtml(pf.notice.tone, pf.notice.html);
    if (pf.result) return preflightResultHtml(pf.result);
    return emptyStateHtml(
      'No result yet',
      "Paste a signed 0x53 envelope above, or load the recorded <code>run(1)</code> example, then press <strong>Check Transaction</strong>. The engine's response appears here verbatim. Nothing is stored between page loads.",
      ICONS.shield,
    );
  }

  function renderPreflightResultRegion() {
    const region = $('pf-result-region');
    if (!region) return;
    region.innerHTML = preflightResultRegionHtml();
    const stale = $('pf-stale');
    const pf = state.preflight;
    if (stale) stale.hidden = !(pf.result && pf.dirty);
  }

  function preflightResultHtml(record) {
    if (!isObj(record)) return noticeHtml('warn', 'No preflight result is available.');
    return record.mode === 'live' ? liveResultHtml(record) : offlineResultHtml(record);
  }

  function resultActionsHtml(record) {
    const when = record.receivedAt ? shortTime(record.receivedAt) : '—';
    const modeLabel = record.mode === 'live' ? 'live' : 'offline';
    return (
      '<div class="page-actions">' +
      '<button class="btn btn-sm btn-primary" type="button" data-action="pf-export">Export JSON</button>' +
      '<button class="btn btn-sm" type="button" data-action="pf-copy">Copy response</button>' +
      `<span class="xsmall muted">Received ${esc(when)} · ${esc(modeLabel)} · in memory only</span>` +
      '</div>'
    );
  }

  function offlineVerificationHtml(verification) {
    const v = isObj(verification) ? verification : {};
    const rows = [['State', v.state !== undefined ? displayStateBadge(v.state) : '—']];
    if (v.sender !== undefined) rows.push(['Recovered sender', `<span class="mono break">${esc(dash(v.sender))}</span>`]);
    if (v.transactionHash !== undefined) rows.push(['Transaction hash', `<span class="mono break">${esc(dash(v.transactionHash))}</span>`]);
    if (v.senderDigest !== undefined) rows.push(['Sender digest', `<span class="mono break">${esc(dash(v.senderDigest))}</span>`]);
    if (v.reason !== undefined) rows.push(['Failure reason', esc(dash(v.reason))]);
    if (v.stage !== undefined) rows.push(['Failure stage', `<span class="mono">${esc(dash(v.stage))}</span>`]);
    if (v.code !== undefined) rows.push(['Failure code', `<span class="mono">${esc(dash(v.code))}</span>`]);
    const known = new Set(['state', 'sender', 'transactionHash', 'senderDigest', 'reason', 'stage', 'code', 'transaction']);
    for (const key of Object.keys(v)) {
      if (known.has(key)) continue;
      const val = v[key];
      rows.push([key, val === null || val === undefined ? '—' : `<span class="mono break">${esc(typeof val === 'object' ? JSON.stringify(val) : String(val))}</span>`]);
    }
    let html = kvHtml(rows, { oneCol: true });
    const tx = v.transaction;
    if (isObj(tx)) {
      const nativeSym = nativeToken();
      const txRows = [];
      if (tx.chainId !== undefined) txRows.push(['chainId', `<span class="mono">${esc(dash(tx.chainId))}</span>`]);
      if (tx.nonce !== undefined) txRows.push(['nonce', `<span class="mono">${esc(dash(tx.nonce))}</span>`]);
      if (tx.maxPriorityFeePerGas !== undefined) {
        txRows.push([
          'maxPriorityFeePerGas',
          weiAmountHtml(tx.maxPriorityFeePerGas, nativeSym) +
            (tx.maxPriorityFeePerGas === null ? '' : ` <span class="muted xsmall">(${esc(gweiFromWei(tx.maxPriorityFeePerGas) || '—')} gwei)</span>`),
        ]);
      }
      if (tx.maxFeePerGas !== undefined) {
        txRows.push([
          'maxFeePerGas',
          weiAmountHtml(tx.maxFeePerGas, nativeSym) +
            (tx.maxFeePerGas === null ? '' : ` <span class="muted xsmall">(${esc(gweiFromWei(tx.maxFeePerGas) || '—')} gwei)</span>`),
        ]);
      }
      if (tx.gasLimit !== undefined) txRows.push(['gasLimit', `<span class="mono">${fmtInt(tx.gasLimit)}</span> <span class="muted xsmall">gas</span>`]);
      if ('to' in tx) {
        txRows.push(['to', tx.to === null ? '<span class="mono">null</span> <span class="muted xsmall">— contract creation</span>' : `<span class="mono break">${esc(dash(tx.to))}</span>`]);
      }
      if (tx.value !== undefined) txRows.push(['value', weiAmountHtml(tx.value, nativeSym)]);
      if (tx.dataByteLength !== undefined) txRows.push(['dataByteLength', fmtInt(tx.dataByteLength)]);
      if (tx.accessListLength !== undefined) txRows.push(['accessListLength', fmtInt(tx.accessListLength)]);
      if (tx.payer !== undefined) txRows.push(['payer', `<span class="mono break">${esc(dash(tx.payer))}</span>`]);
      if (tx.payerDataByteLength !== undefined) txRows.push(['payerDataByteLength', fmtInt(tx.payerDataByteLength)]);
      if (tx.transactionType !== undefined) txRows.push(['transactionType', `<span class="mono">${esc(dash(tx.transactionType))}</span>`]);
      const knownTx = new Set(['chainId', 'nonce', 'maxPriorityFeePerGas', 'maxFeePerGas', 'gasLimit', 'to', 'value', 'dataByteLength', 'accessListLength', 'payer', 'payerDataByteLength', 'transactionType']);
      for (const key of Object.keys(tx)) {
        if (knownTx.has(key)) continue;
        const val = tx[key];
        txRows.push([key, val === null || val === undefined ? '—' : `<span class="mono break">${esc(typeof val === 'object' ? JSON.stringify(val) : String(val))}</span>`]);
      }
      html += '<h3 class="mt">Decoded transaction (verification.transaction)</h3>' + kvHtml(txRows);
    } else {
      html += `<p class="small muted mt-sm">No decoded transaction was returned (verification.transaction is ${esc(tx === null ? 'null' : 'absent')}). Nothing about the envelope's fields is shown.</p>`;
    }
    return html;
  }

  function offlinePolicyHtml(policy) {
    const p = isObj(policy) ? policy : {};
    const notEvaluated = p.state === 'NOT_EVALUATED';
    const verdictSource = p.verdictSource === undefined ? null : String(p.verdictSource);
    let sourceHtml = verdictSource ? `<span class="mono">${esc(verdictSource)}</span>` : '—';
    if (verdictSource === 'IMPLIED_BY_APPROVAL_GATE') {
      sourceHtml += `<div class="xsmall muted">The policy gate did not emit a verdict of its own; the approval is implied by the engine's overall approval gate.</div>`;
    } else if (verdictSource === 'SDK_RESULT') {
      sourceHtml += '<div class="xsmall muted">Returned by the SDK policy evaluation.</div>';
    } else if (verdictSource === 'NONE') {
      sourceHtml += '<div class="xsmall muted">No policy verdict was produced.</div>';
    }
    const rows = [
      ['State', p.state !== undefined ? displayStateBadge(p.state) : '—'],
      ['Passed', boolChip(p.passed)],
      ['Conclusive', boolChip(p.conclusive)],
      ['Verdict source', sourceHtml],
    ];
    if (p.explanation !== undefined) rows.push(['Explanation', esc(dash(p.explanation))]);
    const blocking = Array.isArray(p.blockingRuleIds) ? p.blockingRuleIds : [];
    rows.push(['Blocking rule IDs', blocking.length ? blocking.map((id) => codeChip(id)).join(' ') : '<span class="muted">none returned</span>']);
    const indeterminate = Array.isArray(p.mandatoryIndeterminateRuleIds) ? p.mandatoryIndeterminateRuleIds : [];
    rows.push(['Mandatory indeterminate rule IDs', indeterminate.length ? indeterminate.map((id) => codeChip(id)).join(' ') : '<span class="muted">none returned</span>']);
    if (p.verdictNote !== undefined) rows.push(['Verdict note', esc(dash(p.verdictNote))]);
    const known = new Set(['state', 'passed', 'conclusive', 'explanation', 'ruleResults', 'blockingRuleIds', 'mandatoryIndeterminateRuleIds', 'verdictSource', 'verdictNote']);
    for (const key of Object.keys(p)) {
      if (known.has(key)) continue;
      const val = p[key];
      if (Array.isArray(val) && val.length === 0) continue;
      rows.push([key, val === null || val === undefined ? '—' : `<span class="mono break">${esc(typeof val === 'object' ? JSON.stringify(val) : String(val))}</span>`]);
    }
    let html = '';
    if (notEvaluated) {
      html +=
        noticeHtml(
          'warn',
          '<strong>Policy was not evaluated.</strong> The envelope did not pass verification, so no rule set was applied. <code>NOT_EVALUATED</code> is not an approval and not a policy denial — no policy verdict exists for this request.',
        ) + '<div class="mt"></div>';
    }
    html += kvHtml(rows);
    const ruleResults = Array.isArray(p.ruleResults) ? p.ruleResults : [];
    if (ruleResults.length) {
      const rowsHtml = ruleResults
        .map((rr) => {
          const r = isObj(rr) ? rr : {};
          return (
            '<tr>' +
            `<td><span class="mono">${esc(dash(r.ruleId))}</span></td>` +
            `<td><span class="mono">${esc(dash(r.ruleType))}</span></td>` +
            `<td>${checkStatusBadge(r.status)}</td>` +
            `<td>${r.enforcement ? `<span class="mono">${esc(r.enforcement)}</span>` : '—'}</td>` +
            `<td>${r.passed === undefined ? '—' : boolChip(r.passed)}</td>` +
            `<td>${esc(dash(r.message))}</td>` +
            '</tr>'
          );
        })
        .join('');
      html +=
        '<h3 class="mt">Rule results (policy.ruleResults)</h3>' +
        '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Rule ID</th><th>Type</th><th>Status</th><th>Enforcement</th><th>Passed</th><th>Message</th></tr></thead>' +
        `<tbody>${rowsHtml}</tbody></table></div>`;
    }
    return html;
  }

  function offlineEvaluatedRulesHtml(evaluatedRules, preset) {
    const list = Array.isArray(evaluatedRules) ? evaluatedRules : [];
    if (!list.length) return '';
    const configured = {};
    if (preset && Array.isArray(preset.rules)) {
      for (const r of preset.rules) if (r && r.ruleId) configured[r.ruleId] = r;
    }
    const rows = list
      .map((er) => {
        const r = isObj(er) ? er : {};
        const conf = configured[r.ruleId];
        const enforcement =
          r.isMandatory === true
            ? '<span class="chip chip-info">mandatory</span>'
            : r.isMandatory === false
              ? '<span class="chip chip-neutral">optional</span>'
              : '—';
        return (
          '<tr>' +
          `<td><span class="mono">${esc(dash(r.ruleId))}</span></td>` +
          `<td><span class="mono">${esc(dash(r.type))}</span></td>` +
          `<td>${r.enforcementLayer ? `<span class="mono">${esc(r.enforcementLayer)}</span>` : '—'}</td>` +
          `<td>${enforcement}</td>` +
          `<td>${conf ? ruleValueHtml(conf) : '<span class="muted">not returned by this endpoint</span>'}</td>` +
          `<td>${esc(dash(r.description))}</td>` +
          '</tr>'
        );
      })
      .join('');
    return (
      '<h3 class="mt">Evaluated rules</h3>' +
      '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Rule ID</th><th>Type</th><th>Layer</th><th>Enforcement</th><th>Configured value (from GET /api/config)</th><th>Description</th></tr></thead>' +
      `<tbody>${rows}</tbody></table></div>` +
      '<p class="xsmall muted">The response lists the rules the engine evaluated; the configured values shown beside them come from the selected policy preset in <code>GET /api/config</code>. If configuration is unavailable the cell says so instead of guessing.</p>'
    );
  }

  /* Compact, always-visible summary of an offline result: the identifiers a
   * reader needs to interpret the verdict. Full detail stays in the
   * expandable sections below it. */
  function offlineKeyFactsHtml(env) {
    const v = isObj(env.verification) ? env.verification : {};
    const p = isObj(env.policy) ? env.policy : {};
    const rows = [['Verification state', v.state !== undefined ? displayStateBadge(v.state) : '—']];
    if (v.sender !== undefined) rows.push(['Recovered sender', `<span class="mono break">${esc(dash(v.sender))}</span>`]);
    if (v.transactionHash !== undefined) rows.push(['Transaction hash', `<span class="mono break">${esc(dash(v.transactionHash))}</span>`]);
    if (v.code !== undefined) rows.push(['Failure code', `<span class="mono">${esc(dash(v.code))}</span>`]);
    rows.push(['Policy state', p.state !== undefined ? displayStateBadge(p.state) : '—']);
    const ruleResults = Array.isArray(p.ruleResults) ? p.ruleResults : [];
    if (ruleResults.length) {
      rows.push([
        'Rules evaluated',
        `<span class="mono">${ruleResults.length}</span> ${ruleResults.map((rr) => checkStatusBadge(rr && rr.status)).join(' ')}`,
      ]);
    }
    const blocking = Array.isArray(p.blockingRuleIds) ? p.blockingRuleIds : [];
    if (blocking.length) rows.push(['Blocking rule IDs', blocking.map((id) => codeChip(id)).join(' ')]);
    const indeterminate = Array.isArray(p.mandatoryIndeterminateRuleIds) ? p.mandatoryIndeterminateRuleIds : [];
    if (indeterminate.length) rows.push(['Mandatory indeterminate rule IDs', indeterminate.map((id) => codeChip(id)).join(' ')]);
    return kvHtml(rows);
  }

  function offlineResultHtml(record) {
    const env = isObj(record.response) && isObj(record.response.result) ? record.response.result : null;
    if (!env) {
      return (
        noticeHtml('warn', 'The server answered but the response body did not contain a <code>result</code> object, so no verdict can be shown.') +
        rawJsonDetails('Raw API response', record.response)
      );
    }
    const ds = env.displayState === undefined ? '' : String(env.displayState);
    const meta = DISPLAY_STATE_META[ds] || { tone: 'state', headline: 'Returned display state' };
    const req = isObj(record.request) ? record.request : {};
    const preset = isObj(env.policyPreset) ? env.policyPreset : findPreset(req.presetId);
    const profile = isObj(env.chainProfile) ? env.chainProfile : findProfile(req.chainId);
    const approved = env.approved === true;
    const nonProd = !!(profile && profile.isProductionBaseline === false);
    const chips = [
      chip('Offline · zero network I/O', 'neutral'),
      chip(`approved: ${boolText(env.approved)}`, approved ? 'good' : 'neutral', 'Returned by the offline SDK evaluation'),
      chip(`submitted: ${boolText(env.submitted)}`, 'neutral', 'An offline preflight never submits'),
    ];
    if (preset) chips.push(chip(`policy preset ${dash(preset.id)} · ${dash(preset.label)}`, 'info'));
    if (req.presetId && (!preset || preset.id !== req.presetId)) chips.push(chip(`requested preset ${req.presetId}`, 'warn'));
    if (profile) {
      chips.push(chip(`chain profile ${dash(profile.id)} · chain ${dash(profile.chainId)}`, nonProd ? 'warn' : 'info'));
      if (nonProd) chips.push(chip('non-production test profile', 'warn', 'A result on this profile says nothing about Pharos Atlantic eligibility'));
    }
    const out = [];
    out.push(
      `<div class="result-banner outcome-${meta.tone}" id="pf-result">` +
        displayStateBadge(ds || '—').replace('class="badge', 'class="badge outcome-badge') +
        '<div class="result-banner-main">' +
        `<h2>${esc(meta.headline)}</h2>` +
        (ds === 'POLICY_INDETERMINATE' ? '<p class="small muted">POLICY_INDETERMINATE is neither an approval nor a denial.</p>' : '') +
        `<div class="result-reason">${esc(dash(env.interpretation))}</div>` +
        `<div class="result-meta">${chips.join('')}</div>` +
        '<div class="mt-sm">' + resultActionsHtml(record) + '</div>' +
        '</div>' +
        '</div>',
    );
    if (nonProd) {
      const net = configData() && configData().network ? configData().network : null;
      out.push(
        '<div class="mt">' +
          noticeHtml(
            'warn',
            `<strong>Non-production test profile (${esc(dash(profile.id))} · chain ${esc(dash(profile.chainId))}).</strong> This evaluation used a test chain profile. It exercises the verification and policy pipeline only and is <strong>not evidence of ${esc((net && net.chainName) || 'Pharos Atlantic')} eligibility</strong>.`,
          ) +
          '</div>',
      );
    }
    out.push(
      '<div class="card card-tight mt" id="pf-key-facts">' +
        '<div class="card-head"><h3>Key facts</h3><span class="section-sub">from the returned response</span></div>' +
        offlineKeyFactsHtml(env) +
        '</div>',
    );
    const detailCards = [];
    detailCards.push(
      detailsCardHtml(
        'Envelope verification',
        offlineVerificationHtml(env.verification),
        { sub: 'verification' },
      ),
    );
    detailCards.push(
      detailsCardHtml('Policy evaluation', offlinePolicyHtml(env.policy), { sub: 'policy' }),
    );
    const evalHtml = offlineEvaluatedRulesHtml(env.evaluatedRules, preset);
    if (evalHtml) detailCards.push(detailsCardHtml('Evaluated rules', evalHtml, { sub: 'evaluatedRules' }));
    detailCards.push(
      detailsCardHtml(
        'SDK outcome',
        kvHtml([
          ['sdkOutcome', `<span class="mono">${esc(dash(env.sdkOutcome))}</span>`],
          ['sdkReason', esc(dash(env.sdkReason))],
        ]) +
          (env.sdkOutcome === 'SUBMISSION_DISABLED'
            ? '<p class="small muted mt-sm"><code>SUBMISSION_DISABLED</code> means this build injects no transport: nothing was signed, submitted, broadcast or executed, even when policy approved.</p>'
            : ''),
        { sub: 'returned by POST /api/preflight' },
      ),
    );
    out.push(`<div class="stack mt">${detailCards.join('')}</div>`);
    out.push(
      '<div class="mt">' +
        rawJsonDetails(`Raw API response (exact JSON returned by POST ${req.endpoint || '/api/preflight'})`, record.response) +
        '</div>',
    );
    return out.join('');
  }

  function liveGuaranteesHtml(guarantees) {
    const g = isObj(guarantees) ? guarantees : {};
    const keys = Object.keys(g);
    const known = Object.keys(GUARANTEE_LABELS);
    const ordered = known.filter((k) => keys.includes(k)).concat(keys.filter((k) => !known.includes(k)));
    if (!ordered.length) return '<p class="small muted">The response did not include a guarantees object.</p>';
    const facts = ordered.map((key) =>
      factHtml(
        GUARANTEE_LABELS[key] || key,
        boolChip(g[key]),
        key === 'guaranteesInclusion'
          ? 'This build never promises inclusion in a block.'
          : key === 'signed' || key === 'broadcast' || key === 'willPayInvoked'
            ? 'Returned verbatim inside result.guarantees.'
            : undefined,
      ),
    );
    return (
      `<div class="fact-grid">${facts.join('')}</div>` +
      '<p class="xsmall muted mt-sm">These booleans are returned by the engine inside <code>result.guarantees</code>. They are the engine\'s own statement that this preflight did not sign, broadcast or invoke the sponsor payment call, and that inclusion is not guaranteed.</p>'
    );
  }

  function liveIdentifiersHtml(res) {
    const halted = (label) =>
      res[label] === null || res[label] === undefined
        ? '— <span class="xsmall muted">null — not produced before the pipeline halted</span>'
        : '';
    const rows = [
      ['outcome', outcomeBadge(res.outcome)],
      ['reasonCode', `<span class="mono">${esc(dash(res.reasonCode))}</span>`],
      ['sender', res.sender === null || res.sender === undefined ? halted('sender') : `<span class="mono break">${esc(res.sender)}</span>`],
      ['payer', res.payer === null || res.payer === undefined ? halted('payer') : `<span class="mono break">${esc(res.payer)}</span>`],
      ['transactionHash', res.transactionHash === null || res.transactionHash === undefined ? halted('transactionHash') : `<span class="mono break">${esc(res.transactionHash)}</span>`],
      ['chainId', res.chainId === null || res.chainId === undefined ? halted('chainId') : `<span class="mono">${esc(res.chainId)}</span>`],
      ['blockNumber', res.blockNumber === null || res.blockNumber === undefined ? halted('blockNumber') : `<span class="mono">${fmtInt(res.blockNumber)}</span>`],
      ['snapshotAtomic', boolChip(res.snapshotAtomic)],
      ['approved', boolChip(res.approved)],
      ['submitted', boolChip(res.submitted)],
      ['sponsorRole', res.sponsorRole === null || res.sponsorRole === undefined ? '—' : `<span class="mono">${esc(res.sponsorRole)}</span>`],
    ];
    if (isObj(res.policyPreset)) {
      rows.push(['policyPreset', `<span class="mono">${esc(dash(res.policyPreset.id))}</span> · ${esc(dash(res.policyPreset.label))}`]);
    }
    if (isObj(res.chainProfile)) {
      const cp = res.chainProfile;
      rows.push([
        'chainProfile',
        `<span class="mono">${esc(dash(cp.id))}</span> · ${esc(dash(cp.label))} · <span class="mono">chain ${esc(dash(cp.chainId))}</span> ` +
          (cp.isProductionBaseline === true ? '<span class="chip chip-good">production baseline</span>' : '<span class="chip chip-warn">non-production test profile</span>'),
      ]);
    }
    const known = new Set(['outcome', 'reasonCode', 'reason', 'checks', 'sender', 'payer', 'transactionHash', 'chainId', 'blockNumber', 'snapshotAtomic', 'approved', 'submitted', 'guarantees', 'chainProfile', 'policyPreset', 'sponsorRole', 'observations', 'interpretation']);
    for (const key of Object.keys(res)) {
      if (known.has(key)) continue;
      const val = res[key];
      rows.push([key, val === null || val === undefined ? '—' : `<span class="mono break">${esc(typeof val === 'object' ? JSON.stringify(val) : String(val))}</span>`]);
    }
    return kvHtml(rows);
  }

  function liveCheckRowHtml(check, index) {
    const c = isObj(check) ? check : {};
    const pass = c.status === 'PASS';
    const enforcement =
      c.mandatory === true
        ? '<span class="chip chip-info">mandatory</span>'
        : c.mandatory === false
          ? '<span class="chip chip-neutral">optional</span>'
          : '';
    return (
      `<details class="check-row"${pass ? '' : ' open'}>` +
      '<summary>' +
      `<span class="check-index">${String(index + 1).padStart(2, '0')}</span>` +
      `<span class="check-name">${esc(dash(c.name))}</span>` +
      enforcement +
      checkStatusBadge(c.status) +
      '<svg class="check-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" /></svg>' +
      '</summary>' +
      `<div class="check-detail">${esc(dash(c.detail))}</div>` +
      '</details>'
    );
  }

  function liveChecksHtml(checks) {
    const list = Array.isArray(checks) ? checks : [];
    if (!list.length) return '<p class="small muted">No checks were returned.</p>';
    return (
      `<div class="row"><span class="small muted">${list.length} check${list.length === 1 ? '' : 's'} reached, in pipeline order</span>${checksSummaryChips(list)}</div>` +
      `<div class="check-list mt-sm">${list.map((c, i) => liveCheckRowHtml(c, i)).join('')}</div>` +
      '<p class="xsmall muted mt-sm">Non-PASS checks are expanded by default. Statuses are the engine\'s own values: <span class="mono">PASS</span>, <span class="mono">FAIL</span>, <span class="mono">DELEGATED</span> (payer authorization handed to the sponsor preview) and <span class="mono">UNAVAILABLE</span> (not decidable from this build, e.g. sender activation). <span class="mono">DELEGATED</span> is not a failure; <span class="mono">UNAVAILABLE</span> is not a pass.</p>'
    );
  }

  function nullNote(text) {
    return `<span class="muted">— <span class="xsmall">${esc(text)}</span></span>`;
  }

  function liveObservationCardHtml(title, badgeHtml, rows, missingText) {
    return (
      '<div class="card card-tight mt">' +
      `<div class="card-head"><h3>${esc(title)}</h3>${badgeHtml || ''}</div>` +
      (rows ? kvHtml(rows) : noticeHtml('warn', esc(missingText || 'Not returned (null).')) ) +
      '</div>'
    );
  }

  function liveObservationsHtml(obs) {
    if (!isObj(obs)) {
      return noticeHtml(
        'warn',
        '<strong>No snapshot observations were returned.</strong> <code>observations</code> is <code>null</code>: the pipeline halted before reading chain state at a pinned block, so no sponsor state, gas estimate, simulation, activation status or watermark exists for this result. This is not an approval and not a denial.',
      );
    }
    const out = [];
    out.push(
      kvHtml([
        ['Observed blockNumber', obs.blockNumber === undefined || obs.blockNumber === null ? '—' : `<span class="mono">${fmtInt(obs.blockNumber)}</span>`],
        ['Observed blockHash', obs.blockHash ? `<span class="mono break">${esc(obs.blockHash)}</span>` : '—'],
        ['Atomic snapshot', boolChip(obs.atomic)],
      ]),
    );
    const sponsor = Array.isArray(obs.sponsor) ? obs.sponsor : [];
    out.push(
      `<h3 class="mt">Sponsor state observations (${sponsor.length} ordered reads, pinned to the snapshot block)</h3>` +
        sponsorObservationsTableHtml(sponsor) +
        '<p class="xsmall muted mt-sm">Each read is an <code>eth_call</code> against the pinned block tag. <span class="mono">VERIFIED_*</span> states are decoded answers at that block; <span class="mono">UNAVAILABLE</span> or failed reads are reported as such and never treated as zero, false or true.</p>',
    );

    const gas = isObj(obs.gas) ? obs.gas : null;
    const gasRows = gas
      ? [
          ['requestedGasLimit', gas.requestedGasLimit === null || gas.requestedGasLimit === undefined ? '—' : `<span class="mono">${fmtInt(gas.requestedGasLimit)}</span> <span class="muted xsmall">gas</span>`],
          ['estimatedGas', gas.estimatedGas === null || gas.estimatedGas === undefined ? nullNote('null — the node did not return an estimate') : `<span class="mono">${fmtInt(gas.estimatedGas)}</span> <span class="muted xsmall">gas</span>`],
          ['requiredGasWithMargin', gas.requiredGasWithMargin === null || gas.requiredGasWithMargin === undefined ? nullNote('null — no requirement can be computed without an estimate') : `<span class="mono">${fmtInt(gas.requiredGasWithMargin)}</span> <span class="muted xsmall">gas</span>`],
          ['safetyMarginBps', gas.safetyMarginBps === undefined || gas.safetyMarginBps === null ? '—' : `<span class="mono">${esc(String(gas.safetyMarginBps))}</span>`],
          ['failureKind', gas.failureKind === null || gas.failureKind === undefined ? nullNote('null — no failure kind') : `<span class="mono">${esc(String(gas.failureKind))}</span>`],
          ['explanation', esc(dash(gas.explanation))],
        ]
      : null;
    out.push(liveObservationCardHtml('Gas estimate', gas ? verdictChip(gas.verdict) : '', gasRows, 'observations.gas is null: no gas observation was returned for this preflight.'));

    const sim = isObj(obs.simulation) ? obs.simulation : null;
    const simRows = sim
      ? [
          ['verdict', verdictChip(sim.verdict)],
          ['transactionHash', sim.transactionHash ? `<span class="mono break">${esc(sim.transactionHash)}</span>` : '—'],
          ['blockTag', sim.blockTag ? `<span class="mono">${esc(sim.blockTag)}</span>` : '—'],
          ['returnData', sim.returnData === null || sim.returnData === undefined ? nullNote('null — no return data (call reverted or was not executed)') : `<span class="mono break">${esc(String(sim.returnData))}</span>`],
          ['failureKind', sim.failureKind === null || sim.failureKind === undefined ? nullNote('null — no failure kind') : `<span class="mono">${esc(String(sim.failureKind))}</span>`],
          ['explanation', esc(dash(sim.explanation))],
        ]
      : null;
    out.push(
      liveObservationCardHtml(
        'Target call simulation',
        sim ? verdictChip(sim.verdict) : '',
        simRows,
        'observations.simulation is null: the pipeline did not reach target simulation, or the node returned no simulation. No target-call result exists for this preflight.',
      ),
    );

    const act = isObj(obs.activation) ? obs.activation : null;
    const actRows = act
      ? [
          ['status', displayStateBadge(act.status)],
          ['authoritative', boolChip(act.authoritative)],
          ['blocking', boolChip(act.blocking)],
          ['blockTag', act.blockTag ? `<span class="mono">${esc(act.blockTag)}</span>` : '—'],
          ['explanation', esc(dash(act.explanation))],
        ]
      : null;
    out.push(liveObservationCardHtml('Sender activation', act ? displayStateBadge(act.status) : '', actRows, 'observations.activation is null: not returned.'));

    const wm = isObj(obs.watermark) ? obs.watermark : null;
    const wmRows = wm
      ? [
          ['verdict', verdictChip(wm.verdict)],
          ['blocking', boolChip(wm.blocking)],
          ['observedLockedWei', wm.observedLockedWei === null || wm.observedLockedWei === undefined ? nullNote('null — not returned') : weiAmountHtml(wm.observedLockedWei, nativeToken())],
          ['thresholdWei', wm.thresholdWei === null || wm.thresholdWei === undefined ? nullNote('null — no threshold is defined, so no comparison is made') : weiAmountHtml(wm.thresholdWei, nativeToken())],
          ['blockTag', wm.blockTag ? `<span class="mono">${esc(wm.blockTag)}</span>` : '—'],
          ['explanation', esc(dash(wm.explanation))],
        ]
      : null;
    out.push(liveObservationCardHtml('Sponsor watermark', wm ? verdictChip(wm.verdict) : '', wmRows, 'observations.watermark is null: not returned.'));

    return out.join('');
  }

  function liveResultHtml(record) {
    const res = isObj(record.response) && isObj(record.response.result) ? record.response.result : null;
    if (!res) {
      return (
        noticeHtml('warn', 'The server answered but the response body did not contain a <code>result</code> object, so no preflight outcome can be shown.') +
        rawJsonDetails('Raw API response', record.response)
      );
    }
    const outcome = res.outcome === undefined ? '' : String(res.outcome);
    const meta = OUTCOME_META[outcome] || { tone: 'state', headline: 'Returned preflight outcome' };
    const guarantees = isObj(res.guarantees) ? res.guarantees : {};
    const profile = isObj(res.chainProfile) ? res.chainProfile : null;
    const preset = isObj(res.policyPreset) ? res.policyPreset : null;
    const nonProd = !!(profile && profile.isProductionBaseline === false);
    const chips = [
      chip('Live · read-only', 'info'),
      chip(`submitted: ${boolText(res.submitted)}`, 'neutral', 'Returned by result.submitted — a read-only preflight never submits'),
      chip(`signed: ${boolText(guarantees.signed)}`, 'neutral', 'Returned in result.guarantees'),
      chip(`broadcast: ${boolText(guarantees.broadcast)}`, 'neutral', 'Returned in result.guarantees'),
    ];
    chips.push(
      res.blockNumber === null || res.blockNumber === undefined
        ? chip('pinned block: none (not reached)', 'warn')
        : chip(`pinned block ${fmtInt(res.blockNumber)}`, 'neutral', 'Every chain read in this result is pinned to this block'),
    );
    if (res.chainId !== null && res.chainId !== undefined) chips.push(chip(`chainId ${res.chainId}`, 'neutral'));
    if (res.sponsorRole !== null && res.sponsorRole !== undefined) chips.push(chip(`sponsorRole ${res.sponsorRole}`, 'neutral'));
    if (preset) chips.push(chip(`policy preset ${dash(preset.id)} · ${dash(preset.label)}`, 'info'));
    if (profile) {
      chips.push(chip(`chain profile ${dash(profile.id)} · chain ${dash(profile.chainId)}`, nonProd ? 'warn' : 'info'));
      if (nonProd) chips.push(chip('non-production test profile', 'warn'));
    }
    const out = [];
    out.push(
      `<div class="result-banner outcome-${meta.tone}" id="pf-result">` +
        outcomeBadge(outcome || '—').replace('class="badge', 'class="badge outcome-badge') +
        '<div class="result-banner-main">' +
        `<h2>${esc(meta.headline)}</h2>` +
        '<div class="row">' +
        `<span class="chip chip-neutral"><span class="mono">${esc(dash(res.reasonCode))}</span></span>` +
        (outcome === 'INCONCLUSIVE'
          ? '<span class="small muted">Not an approval and not a denial: the evidence at this block was insufficient to decide.</span>'
          : outcome === 'REJECTED'
            ? '<span class="small muted">Conclusive no for this configured policy at this pinned block.</span>'
            : outcome === 'APPROVED'
              ? '<span class="small muted">Every mandatory check passed at one pinned block. Nothing was signed, broadcast or included; state may change before any submission.</span>'
              : '') +
        '</div>' +
        `<div class="result-reason">${esc(dash(res.reason))}</div>` +
        `<div class="result-meta">${chips.join('')}</div>` +
        `<div class="mt-sm">${resultActionsHtml(record)}</div>` +
        '</div>' +
        '</div>',
    );
    if (res.interpretation !== undefined && res.interpretation !== null) {
      out.push(`<div class="card card-tight mt"><div class="card-head"><h3>Engine interpretation</h3></div><p class="small">${esc(res.interpretation)}</p></div>`);
    }
    if (nonProd) {
      out.push(
        '<div class="mt">' +
          noticeHtml(
            'warn',
            `<strong>Non-production test profile (${esc(dash(profile.id))} · chain ${esc(dash(profile.chainId))}).</strong> A live read against a test profile is not evidence of production Pharos Atlantic sponsorship eligibility.`,
          ) +
          '</div>',
      );
    }
    out.push(
      '<div class="card mt">' +
        '<div class="card-head"><h2>Ordered checks</h2><span class="section-sub">result.checks &middot; expanded unless PASS</span></div>' +
        liveChecksHtml(res.checks) +
        '</div>',
    );
    const liveDetails = [];
    liveDetails.push(
      detailsCardHtml('Preflight guarantees', liveGuaranteesHtml(res.guarantees), { sub: 'result.guarantees' }),
    );
    liveDetails.push(
      detailsCardHtml(
        'Outcome identifiers',
        liveIdentifiersHtml(res),
        { sub: 'null values are shown as not produced, never filled in' },
      ),
    );
    liveDetails.push(
      detailsCardHtml(
        'Snapshot observations',
        liveObservationsHtml(res.observations),
        { sub: 'result.observations &middot; point-in-time reads at the pinned block' },
      ),
    );
    out.push(`<div class="stack mt">${liveDetails.join('')}</div>`);
    out.push(
      '<div class="mt">' +
        rawJsonDetails(`Raw API response (exact JSON returned by POST ${(record.request && record.request.endpoint) || '/api/preflight/live'})`, record.response) +
        '</div>',
    );
    return out.join('');
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 12. Transaction Studio
   * ══════════════════════════════════════════════════════════════════════ */

  function matchingBroadcasts(ex) {
    const hash = ex && ex.transactionHash ? String(ex.transactionHash).toLowerCase() : '';
    if (!hash) return [];
    return BROADCASTS.filter((b) => b && typeof b.transactionHash === 'string' && b.transactionHash.toLowerCase() === hash);
  }

  function exampleCardHtml(ex) {
    const rec = isObj(ex.recorded) ? ex.recorded : {};
    const checks = Array.isArray(rec.checks) ? rec.checks : [];
    const gas = isObj(rec.gas) ? rec.gas : null;
    const obs = Array.isArray(rec.sponsorObservations) ? rec.sponsorObservations : [];
    const matches = matchingBroadcasts(ex);
    const metaItems = [
      ['Call', `<span class="mono">${esc(dash(ex.call))}</span>`],
      ['Target', `<span class="mono break">${esc(dash(ex.target))}</span>`],
      ['Selector', `<span class="mono">${esc(dash(ex.selector))}</span>`],
      ['Envelope size', ex.byteLength !== undefined ? `${esc(String(ex.byteLength))} bytes <span class="muted">· ${esc(String(ex.envelope.length))} hex characters</span>` : '—'],
      ['Sender', `<span class="mono break">${esc(dash(ex.sender))}</span>`],
      ['Payer', `<span class="mono break">${esc(dash(ex.payer))}</span>`],
      ['Recorded role', ex.role ? `<span class="mono">${esc(ex.role)}</span>` : '—'],
      ['Transaction hash', `<span class="mono break">${esc(dash(ex.transactionHash))}</span>`],
      ['Signed &amp; verified', boolChip(ex.verified)],
      ['Broadcast by RAKSA', boolChip(ex.broadcast)],
    ];
    const metaHtml = metaItems
      .map(([label, value]) => `<div class="fact"><span class="fact-label">${label}</span><span class="fact-value">${value}</span></div>`)
      .join('');
    let broadcastHtml;
    if (matches.length) {
      broadcastHtml = matches
        .map((b) => {
          const tone = b.status === '0x1' ? 'good' : b.status === '0x0' ? 'warn' : 'info';
          return noticeHtml(
            tone,
            `<strong>Recorded external broadcast after this preflight: ${esc(b.label)}.</strong> ` +
              `Receipt status <span class="mono">${esc(b.status)}</span> (${esc(b.statusLabel)}) in block <span class="mono">${fmtInt(b.blockNumber)}</span>, gas used <span class="mono">${fmtInt(b.gasUsed)}</span>, transaction <span class="mono break">${esc(b.transactionHash)}</span>. ${esc(b.note)} This transaction was executed externally, not by RAKSA; the preflight above is a separate decision record kept under its own block.`,
          );
        })
        .join('');
    } else {
      broadcastHtml = `<p class="xsmall muted">No recorded external broadcast in this repository matches this envelope's transaction hash.</p>`;
    }
    return (
      `<article class="card example-card" id="example-${esc(ex.id)}">` +
      '<div class="card-head">' +
      `<div><h2>${esc(ex.title)}</h2><div class="card-note">Recorded example &middot; source: <span class="mono">${esc(dash(ex.source))}</span></div></div>` +
      outcomeBadge(rec.outcome) +
      '</div>' +
      `<p class="example-purpose">${esc(ex.purpose)}</p>` +
      `<p class="small muted">${esc(ex.note)}</p>` +
      `<div class="example-meta">${metaHtml}</div>` +
      '<div class="card card-tight">' +
      '<div class="card-head"><h3>Recorded live-preflight result</h3>' +
      `<span class="row">${outcomeBadge(rec.outcome)}<span class="chip chip-neutral"><span class="mono">${esc(dash(rec.reasonCode))}</span></span></span></div>` +
      kvHtml([
        ['Reason', esc(dash(rec.reason))],
        ['Recorded block', rec.blockNumber !== undefined && rec.blockNumber !== null ? `<span class="mono">${fmtInt(rec.blockNumber)}</span>${rec.blockTag ? ` <span class="muted xsmall">(tag ${esc(rec.blockTag)})</span>` : ''}` : '—'],
        ['Snapshot atomic', boolChip(rec.snapshotAtomic)],
        ['Checks reached', checks.length ? `${checks.length} checks ${checksSummaryChips(checks)}` : '0'],
        ['Gas observation', gas ? `${verdictChip(gas.verdict)} <span class="xsmall muted">requested ${fmtInt(gas.requestedGasLimit)} · estimated ${gas.estimatedGas === null || gas.estimatedGas === undefined ? 'null' : fmtInt(gas.estimatedGas)}${gas.failureKind ? ` · failureKind ${esc(gas.failureKind)}` : ''}</span>` : '—'],
        ['Simulation', isObj(rec.simulation) ? verdictChip(rec.simulation.verdict) : '<span class="mono">null</span> <span class="xsmall muted">— not reached</span>'],
        ['Sponsor observations', obs.length ? `${obs.length} ordered reads at the recorded block` : '0'],
        ['submitted / broadcast', `${boolChip(rec.submitted)} ${boolChip(rec.broadcast)}`],
      ]) +
      '<p class="xsmall muted mt-sm">Historical record shown verbatim from the repository evidence. Recorded outcomes describe one earlier block and are not current chain state. <a href="#/analytics">See Analytics for the point-in-time sponsor snapshot and decision/execution separation.</a></p>' +
      '</div>' +
      `<div>${broadcastHtml}</div>` +
      '<div class="page-actions">' +
      `<button class="btn btn-primary" type="button" data-example-use="${esc(ex.id)}">Use in Preflight Check</button>` +
      `<button class="btn" type="button" data-example-copy="${esc(ex.id)}">Copy envelope</button>` +
      '<span class="xsmall muted">Fills the signed-envelope field; does not run preflight.</span>' +
      '</div>' +
      rawJsonDetails('Raw recorded example JSON', ex) +
      '</article>'
    );
  }

  async function renderStudio(token) {
    $('view').innerHTML = skeletonHtml('Transaction Studio');
    await Promise.all([ensureConfig(), ensureHealth()]);
    if (token !== state.renderSeq) return;
    const cfg = configData();
    const cfgR = state.resources.config;
    const net = cfg && isObj(cfg.network) ? cfg.network : null;
    const sdk = cfg && isObj(cfg.sdk) ? cfg.sdk : null;
    const ex0 = EXAMPLES[0] || {};
    const target = net && net.referenceApp ? String(net.referenceApp) : ex0.target || null;
    const selector = ex0.selector ? String(ex0.selector) : null;
    const envelopeChars = ex0.envelope ? String(ex0.envelope.length) : null;
    const byteSizes = Array.from(new Set(EXAMPLES.map((e) => e && e.byteLength).filter((n) => n !== undefined && n !== null)));
    const txType = (sdk && sdk.transactionType) || (net && net.sponsoredTransactionType) || null;
    const out = [];
    out.push(
      '<div class="page-header">' +
        '<div class="page-header-row"><div><span class="eyebrow">Advanced &middot; reference examples</span><h1>Transaction Studio</h1></div>' +
        '<div class="page-actions">' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/integration-examples">Integration examples docs</a>' +
        '</div></div>' +
        '<p class="lede">An advanced view of the two verified ReferenceApp test vectors: inspect the recorded evidence, copy a signed envelope, or hand one to Preflight Check. Not required &mdash; you can paste any signed envelope straight into <a href="#/preflight">Preflight Check</a>.</p>' +
        '</div>',
    );
    if (!cfg) out.push(resourceErrorHtml('GET /api/config', cfgR.error));
    out.push(
      '<div class="card card-emphasis">' +
        '<div class="card-head"><div><h2>Only verified call: <span class="mono">run(uint256)</span></h2>' +
        '<div class="card-note">No other function or target is verified in this repository. Both recorded examples call <span class="mono">run(uint256)</span> on the ChallengeSponsor ReferenceApp.</div></div>' +
        (selector ? `<span class="row">${codeChip(selector)}${chip('run(uint256)', 'info')}</span>` : '') +
        '</div>' +
        '<div class="fact-grid">' +
        factHtml('ReferenceApp target', target ? `<span class="mono break">${esc(target)}</span>` : '—', 'Configured allowed target from GET /api/config') +
        factHtml('Function selector', selector ? `<span class="mono">${esc(selector)}</span>` : '—', 'First 4 bytes of keccak256("run(uint256)")') +
        factHtml('Signed envelope size', byteSizes.length ? `${esc(byteSizes.map(String).join(' / '))} bytes${envelopeChars ? ` · ${esc(envelopeChars)} hex chars` : ''}` : '—', '0x53 envelope, hex encoded with 0x prefix') +
        factHtml('Transaction type', txType ? `<span class="mono">${esc(txType)}</span>` : '—', 'Sponsored transaction type from server configuration') +
        factHtml('Verified examples loaded', String(EXAMPLES.length), 'Generated from evidence/step2 by the repository script') +
        '</div>' +
        '<p class="xsmall muted mt">Studio never builds, signs, simulates or broadcasts; the signed envelope is the only preflight input.</p>' +
        '</div>',
    );
    out.push(
      '<section class="section">' +
        '<div class="section-head"><h2>Recorded examples</h2><span class="section-sub">' +
        `${EXAMPLES.length} generated from repository evidence &middot; historical, not live state</span></div>`,
    );
    if (!EXAMPLES.length) {
      out.push(emptyStateHtml('No recorded examples loaded', 'The generated <code>recorded-examples.js</code> asset did not load in this browser, so Studio has nothing to show.', ICONS.inbox));
    } else {
      out.push(`<div class="grid grid-2">${EXAMPLES.map((ex) => exampleCardHtml(ex)).join('')}</div>`);
    }
    out.push('</section>');

    out.push(
      '<section class="section stack">' +
        detailsCardHtml(
          'What Studio will not do',
          '<ul class="list-clean stack-sm">' +
            '<li>Build a transaction, encode calldata, or edit a call, gas, fee, nonce or chain field. There is no in-app transaction builder.</li>' +
            '<li>Connect a wallet, request keys, sign, simulate, submit or broadcast anything. Nothing on this page sends a transaction.</li>' +
            '<li>Offer DEX, swap, liquidity, token-transfer or arbitrary-contract templates. No deployed pool or other contract is verified in this repository.</li>' +
            '<li>Turn a recorded outcome into a promise about the future. <span class="mono">run(1)</span> was approved at one earlier block; <span class="mono">run(0)</span> stopped at gas because its target call reverts and remains <span class="mono">INCONCLUSIVE</span>.</li>' +
            '</ul>',
        ) +
        detailsCardHtml(
          'From an example to a fresh verdict',
          '<ol class="steps">' +
            '<li><div><strong>Use the signed bytes</strong><span>Use in Preflight Check fills the envelope field in memory, or copy the envelope. You can also load either example directly from the Preflight Check form.</span></div></li>' +
            '<li><div><strong>Choose mode, preset and chain profile</strong><span>Offline performs verification and policy evaluation with zero network I/O. Live (only when the operator enabled it) performs a read-only chain read pinned to one block.</span></div></li>' +
            '<li><div><strong>Check the transaction and read the engine result</strong><span>Offline returns a display state such as <span class="mono">POLICY_APPROVED</span>; live returns <span class="mono">APPROVED</span>, <span class="mono">REJECTED</span> or <span class="mono">INCONCLUSIVE</span>. Neither signs, submits or broadcasts.</span></div></li>' +
            '<li><div><strong>Export the exact response</strong><span>Download the request metadata and exact API response as JSON, or copy it to the clipboard, entirely client-side.</span></div></li>' +
            '</ol>' +
            '<div class="page-actions mt">' +
            '<a class="btn btn-sm btn-ghost" href="#/docs/sdk-usage">SDK usage</a>' +
            '<a class="btn btn-sm btn-ghost" href="#/docs/preflight-workflow">Preflight workflow</a>' +
            '<a class="btn btn-sm btn-ghost" href="#/docs/offline-vs-live">Offline vs live</a>' +
            '</div>',
        ) +
        '</section>',
    );
    $('view').innerHTML = out.join('');
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 13. Analytics — statelessness, recorded evidence, vocabulary
   * ══════════════════════════════════════════════════════════════════════ */

  async function renderAnalytics(token) {
    $('view').innerHTML = skeletonHtml('Analytics');
    await Promise.all([ensureConfig(), ensureEvidence()]);
    if (token !== state.renderSeq) return;
    const cfg = configData();
    const out = [];
    const details = [];
    out.push(
      '<div class="page-header">' +
        '<div class="page-header-row"><div><span class="eyebrow">Evidence</span><h1>Analytics</h1></div>' +
        '<div class="page-actions">' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/offline-vs-live">Offline vs live docs</a>' +
        '</div></div>' +
        `<p class="lede">Recorded evidence from this repository: ${EXAMPLES.length} preflight decisions and ${BROADCASTS.length} external broadcasts. RAKSA is stateless, so usage counters, rates and charts are Unavailable rather than invented.</p>` +
        '</div>',
    );

    out.push(
      '<section class="section"><div class="section-head"><h2>At a glance</h2><span class="section-sub">Recorded evidence only &middot; not usage telemetry</span></div>' +
        '<div class="card">' +
        '<div class="fact-grid">' +
        factHtml('Recorded preflight decisions', `<span class="mono">${EXAMPLES.length}</span>`, 'Fixed evidence sample, not a usage count') +
        factHtml('Recorded external broadcasts', `<span class="mono">${BROADCASTS.length}</span>`, 'Executed outside RAKSA by the owner') +
        factHtml('Total preflights run', chip('Unavailable', 'warn'), 'No result is stored, so nothing can be counted') +
        factHtml('Approval / rejection rate', chip('Unavailable', 'warn'), 'No history exists to aggregate') +
        factHtml('Time-series trends', chip('Unavailable', 'warn'), 'No time series is recorded') +
        factHtml('Unique users / wallets', chip('Unavailable', 'warn'), 'No accounts, sessions or cookies exist') +
        '</div>' +
        '<p class="small muted mt">Each preflight is evaluated and returned to the caller, then discarded &mdash; no database, log or browser storage is written. With no history there is nothing to count, average or plot, so no counter, percentage, trend or chart is shown. <a href="#/docs/offline-vs-live">Offline vs live preflight</a></p>' +
        '</div></section>',
    );

    details.push(
      detailsCardHtml(
        'Why usage metrics are Unavailable',
        '<p class="small">RAKSA is a stateless, single-user local tool. Each <code>POST /api/preflight</code> or <code>POST /api/preflight/live</code> request is evaluated and returned to the caller; the server writes no database, log of results, cookie or analytics store, and this page writes nothing to browser storage. The tables below are labelled historical records read from generated repository evidence, not live telemetry.</p>',
        { sub: 'stateless by design' },
      ),
    );

    out.push(
      '<section class="section"><div class="section-head"><h2>Recorded preflight decisions</h2>' +
        `<span class="section-sub">${EXAMPLES.length} historical result${EXAMPLES.length === 1 ? '' : 's'} &middot; not a usage count</span></div>` +
        '<div class="card">' +
        recordedExamplesTableHtml() +
        '<p class="xsmall muted mt-sm">Each row is one recorded preflight decision from repository evidence at its own pinned block. Two rows are a fixed evidence sample, not an approval rate. Open <a href="#/studio">Transaction Studio</a> for the full records or <a href="#/preflight">Preflight Check</a> to evaluate the same signed bytes now.</p>' +
        '</div></section>',
    );

    out.push(
      '<section class="section"><div class="section-head"><h2>Recorded external broadcasts</h2>' +
        `<span class="section-sub">${BROADCASTS.length} on-chain execution record${BROADCASTS.length === 1 ? '' : 's'} &middot; executed outside RAKSA</span></div>` +
        '<div class="card">' +
        broadcastsTableHtml() +
        '<p class="xsmall muted mt-sm"><strong>Decisions are not executions.</strong> A preflight decision is what the engine answered about one signed envelope at one pinned block; RAKSA never signs, submits or broadcasts. These receipts were signed and sent externally by the owner and are kept as separate records with separate block numbers.</p>' +
        '</div></section>',
    );

    details.push(
      detailsCardHtml(
        'Evidence record reconciliation (R17.2 vs R18.1 vs STEP2)',
        '<div class="table-wrap"><table class="table"><thead><tr><th>Record set</th><th>What it recorded</th><th>Execution records it contains</th><th>How it relates to the others</th></tr></thead><tbody>' +
        '<tr>' +
        '<td><strong>R17.2</strong><div class="xsmall muted">reports/R17.2/ONCHAIN_EVIDENCE.md</div></td>' +
        '<td><span class="mono">ON-CHAIN EVIDENCE MISSING</span> &mdash; no transaction executed. Transactions signed: 0, broadcast: 0, quota spent: 0. Reason recorded: wallet-reuse authorization (R17.2 instruction #7) not established at that time.</td>' +
        '<td class="muted">None. Read-only state observations only.</td>' +
        '<td>An earlier point-in-time status. Nothing had been signed or broadcast when it was written, so it is not contradicted by later execution records.</td>' +
        '</tr>' +
        '<tr>' +
        '<td><strong>R18.1</strong><div class="xsmall muted">reports/R18.1/ONCHAIN_EVIDENCE.md</div></td>' +
        '<td>Three <span class="mono">0x53</span> sponsored transactions signed, preflighted, broadcast and confirmed by receipt after the owner explicitly authorized reuse of wallets A/B/C and selected &ldquo;broadcast A, B, and C&rdquo;.</td>' +
        '<td>A <span class="mono">0x4310&hellip;c61d</span> block 34,421,069 <span class="mono">0x1</span> &middot; B <span class="mono">0xb9df&hellip;b24d</span> block 34,421,113 <span class="mono">0x1</span> &middot; C <span class="mono">0xb3b0&hellip;7f35</span> block 34,421,140 <span class="mono">0x0</span></td>' +
        '<td>Supersedes the zero-transaction state for these three broadcasts. Same hashes also appear in <code>FINAL_SUMMARY.md</code> and in the generated recorded-broadcast asset this page reads.</td>' +
        '</tr>' +
        '<tr>' +
        '<td><strong>STEP2</strong><div class="xsmall muted">reports/STEP2/CHALLENGE_02_RESULT.md</div></td>' +
        '<td>Challenge 02: the recorded <span class="mono">run(0)</span> signed bytes were broadcast externally on explicit authorization and included with receipt status <span class="mono">0x0</span> (reverted). The sponsor paid; the sender paid nothing.</td>' +
        '<td><span class="mono">0x7b30&hellip;221c</span> block 34,436,810 <span class="mono">0x0</span> &middot; gas used 34,233</td>' +
        '<td>Executed later still, at a higher block than A/B/C. Its preflight decision (<span class="mono">INCONCLUSIVE</span> / <span class="mono">GAS_UNVERIFIABLE</span> at block 34,435,830) is kept as a separate decision record and is not rewritten by the receipt.</td>' +
        '</tr>' +
        '</tbody></table></div>' +
          '<div class="mt">' +
          noticeHtml(
            'info',
            '<strong>Why these records look contradictory, and why they are not.</strong> R17.2 (and R18.0, which carried the same blocked state) describe a moment when no wallet-reuse authorization existed, so no transaction was signed or broadcast. R18.1 records the later, explicitly authorized broadcasts of A, B and C, and STEP2 Challenge 02 was executed later still. The records are chronological rather than conflicting: no transaction hash, block number or receipt status in one record disagrees with another, and none of the earlier records has been altered.',
          ) +
          '</div>',
        { sub: 'existing records only &middot; chronological, not conflicting' },
      ),
    );

    out.push(
      '<section class="section"><div class="section-head"><h2>Decision record vs execution record</h2><span class="section-sub">Two different kinds of evidence</span></div>' +
        '<div class="grid grid-2">' +
        '<div class="card"><div class="card-head"><h2>Preflight decision</h2><span class="chip chip-info">off-chain</span></div>' +
        kvHtml([
          ['Question answered', 'Would this exact signed envelope be sponsored under the configured policy at one pinned block?'],
          ['Outcome vocabulary', '<span class="mono">APPROVED</span> / <span class="mono">REJECTED</span> / <span class="mono">INCONCLUSIVE</span> (live); offline SDK display states such as <span class="mono">POLICY_APPROVED</span>.'],
          ['What it proves', 'The engine\'s verdict from the returned evidence: verification, policy rules, sponsor reads and preview at that block.'],
          ['What it never does', 'Sign, submit, broadcast or guarantee inclusion. <span class="mono">submitted: false</span>, <span class="mono">signed: false</span>, <span class="mono">broadcast: false</span>.'],
          ['Recorded examples', 'run(1): <span class="mono">APPROVED</span> / <span class="mono">ALL_CHECKS_PASSED</span> at block 34,435,842. run(0): <span class="mono">INCONCLUSIVE</span> / <span class="mono">GAS_UNVERIFIABLE</span> at block 34,435,830.'],
        ], { oneCol: true }) +
        '</div>' +
        '<div class="card"><div class="card-head"><h2>On-chain execution</h2><span class="chip chip-violet">external</span></div>' +
        kvHtml([
          ['Question answered', 'What happened when a transaction was actually included in a block?'],
          ['Recorded fields', 'Receipt status <span class="mono">0x1</span> (success) or <span class="mono">0x0</span> (included and reverted), block number, gas used, transaction hash.'],
          ['What it proves', 'Only what the recorded receipt says about that one transaction at that block; gas used is receipt data, not a preflight estimate.'],
          ['Who broadcast', 'The owner, externally, after explicit authorization. Never the RAKSA web build.'],
          ['Recorded examples', `A, B and C in blocks 34,421,069 / 34,421,113 / 34,421,140; plus Challenge 02 (run(0) bytes) included and reverted at block 34,436,810, where the sponsor paid and the sender paid nothing.`],
        ], { oneCol: true }) +
        '</div>' +
        '</div>' +
        '<div class="card card-tight mt">' +
        noticeHtml(
          'info',
          '<strong>The recorded run(0) pair is the clearest illustration.</strong> The run(0) preflight decision was <span class="mono">INCONCLUSIVE</span> / <span class="mono">GAS_UNVERIFIABLE</span> at block 34,435,830 because gas estimation reverted. The same signed bytes were later broadcast externally as Challenge 02 and included with receipt status <span class="mono">0x0</span> at block 34,436,810, gas used 34,233. The preflight never claimed the transaction would succeed, and the execution record does not rewrite the preflight decision. The per-sender sponsor budget moved from 0.0185 PROS to 0.017 PROS across that external broadcast.',
        ) +
        '</div></section>',
    );

    out.push(
      '<section class="section"><div class="section-head"><h2>Decision record vs execution record</h2><span class="section-sub">Two different kinds of evidence</span></div>' +
        '<div class="grid grid-2">' +
        '<div class="card"><div class="card-head"><h2>Preflight decision</h2><span class="chip chip-info">off-chain</span></div>' +
        kvHtml([
          ['Question answered', 'Would this exact signed envelope be sponsored under the configured policy at one pinned block?'],
          ['Outcome vocabulary', '<span class="mono">APPROVED</span> / <span class="mono">REJECTED</span> / <span class="mono">INCONCLUSIVE</span> (live); offline SDK display states such as <span class="mono">POLICY_APPROVED</span>.'],
          ['What it proves', 'The engine\'s verdict from the returned evidence: verification, policy rules, sponsor reads and preview at that block.'],
          ['What it never does', 'Sign, submit, broadcast or guarantee inclusion. <span class="mono">submitted: false</span>, <span class="mono">signed: false</span>, <span class="mono">broadcast: false</span>.'],
          ['Recorded examples', 'run(1): <span class="mono">APPROVED</span> / <span class="mono">ALL_CHECKS_PASSED</span> at block 34,435,842. run(0): <span class="mono">INCONCLUSIVE</span> / <span class="mono">GAS_UNVERIFIABLE</span> at block 34,435,830.'],
        ], { oneCol: true }) +
        '</div>' +
        '<div class="card"><div class="card-head"><h2>On-chain execution</h2><span class="chip chip-violet">external</span></div>' +
        kvHtml([
          ['Question answered', 'What happened when a transaction was actually included in a block?'],
          ['Recorded fields', 'Receipt status <span class="mono">0x1</span> (success) or <span class="mono">0x0</span> (included and reverted), block number, gas used, transaction hash.'],
          ['What it proves', 'Only what the recorded receipt says about that one transaction at that block; gas used is receipt data, not a preflight estimate.'],
          ['Who broadcast', 'The owner, externally, after explicit authorization. Never the RAKSA web build.'],
          ['Recorded examples', `A, B and C in blocks 34,421,069 / 34,421,113 / 34,421,140; plus Challenge 02 (run(0) bytes) included and reverted at block 34,436,810, where the sponsor paid and the sender paid nothing.`],
        ], { oneCol: true }) +
        '</div>' +
        '</div>' +
        '<div class="card card-tight mt">' +
        noticeHtml(
          'info',
          '<strong>The recorded run(0) pair is the clearest illustration.</strong> The run(0) preflight decision was <span class="mono">INCONCLUSIVE</span> / <span class="mono">GAS_UNVERIFIABLE</span> at block 34,435,830 because gas estimation reverted. The same signed bytes were later broadcast externally as Challenge 02 and included with receipt status <span class="mono">0x0</span> at block 34,436,810, gas used 34,233. The preflight never claimed the transaction would succeed, and the execution record does not rewrite the preflight decision. The per-sender sponsor budget moved from 0.0185 PROS to 0.017 PROS across that external broadcast.',
        ) +
        '</div></section>',
    );

      const run1 = EXAMPLES.find((e) => e && e.id === 'run1');
    const run0 = EXAMPLES.find((e) => e && e.id === 'run0');
    const snapshotHtml = (ex, options = {}) => {
      if (!ex || !isObj(ex.recorded)) {
        return noticeHtml('warn', 'The recorded example payload is not loaded in this build, so its snapshot cannot be shown.');
      }
      const r = ex.recorded;
      const obs = Array.isArray(r.sponsorObservations) ? r.sponsorObservations : [];
      const act = isObj(r.activation) ? r.activation : null;
      const wm = isObj(r.watermark) ? r.watermark : null;
      return (
        kvHtml([
          ['Recorded blockNumber', r.blockNumber !== undefined && r.blockNumber !== null ? `<span class="mono">${fmtInt(r.blockNumber)}</span>` : '—'],
          ['Block tag used for reads', r.blockTag ? `<span class="mono">${esc(r.blockTag)}</span>` : '—'],
          ['Block hash', r.blockHash ? `<span class="mono break">${esc(r.blockHash)}</span>` : '—'],
          ['Snapshot atomic', boolChip(r.snapshotAtomic)],
        ]) +
        `<h3 class="mt">Ordered sponsor observations (${obs.length} reads)</h3>` +
        sponsorObservationsTableHtml(obs) +
        (act || wm
          ? '<div class="row mt">' +
            (act ? chip(`activation.status: ${dash(act.status)}`, 'warn', 'Sender activation cannot be authoritatively read by this build') : '') +
            (act && act.authoritative !== undefined ? chip(`activation.authoritative: ${boolText(act.authoritative)}`, 'neutral') : '') +
            (wm ? chip(`watermark.verdict: ${dash(wm.verdict)}`, 'warn', 'No sponsor watermark threshold is defined in the authoritative sources') : '') +
            (wm && wm.blocking !== undefined ? chip(`watermark.blocking: ${boolText(wm.blocking)}`, 'neutral') : '') +
            '</div>'
          : '') +
        (options.note ? `<div class="mt">${noticeHtml('info', options.note)}</div>` : '')
      );
    };

    out.push(
      '<section class="section"><div class="section-head"><h2>Point-in-time sponsor observations</h2>' +
        '<span class="section-sub">Recorded snapshots at pinned blocks &middot; not current chain state</span></div>' +
        '<div class="card">' +
        '<p class="small muted">Each recorded run captured an ordered set of seven sponsor-state reads at one block. These are point-in-time observations only: no RPC call is made when this page renders, and nothing here is the sponsor\'s present paused flag, allowlist, vault balance or remaining budget.</p>' +
        '<div class="table-wrap mt"><table class="table table-compact"><thead><tr><th>Recorded run</th><th>Snapshot block</th><th>Block tag</th><th>Ordered sponsor reads</th><th>Outcome at that block</th></tr></thead><tbody>' +
        EXAMPLES.map((ex) => {
          const r = isObj(ex.recorded) ? ex.recorded : {};
          const count = Array.isArray(r.sponsorObservations) ? r.sponsorObservations.length : 0;
          return (
            '<tr>' +
            `<td><strong>${esc(dash(ex.call))}</strong><div class="xsmall muted">${esc(ex.id)}</div></td>` +
            `<td class="mono">${fmtInt(r.blockNumber)}</td>` +
            `<td class="mono">${esc(dash(r.blockTag))}</td>` +
            `<td>${count} reads ${checksSummaryChips(r.checks || [])}</td>` +
            `<td>${outcomeBadge(r.outcome)} <span class="mono xsmall">${esc(dash(r.reasonCode))}</span></td>` +
            '</tr>'
          );
        }).join('') +
        '</tbody></table></div>' +
        '</div>' +
        '<div class="stack mt">' +
        detailsCardHtml(
          `run(1) snapshot at block ${fmtInt(run1 && run1.recorded ? run1.recorded.blockNumber : null)}`,
          snapshotHtml(run1) +
            '<p class="xsmall muted mt-sm"><strong>Units:</strong> <code>remaining</code> is denominated in the sponsor quota denomination from configuration (PROS at the time of recording); <code>vault.lockedWei</code> and <code>pendingExitWei</code> are in wei of the chain\'s native gas token PHRS; <code>maxGasPriceWei</code> is shown in wei and gwei; <code>maxGasLimitPerTx</code> is in gas units. <strong>PHRS and PROS are different units</strong> and are never added or compared here.</p>' +
            '<div class="mt">' +
            noticeHtml(
              'warn',
              '<strong>What changed afterwards.</strong> These reads were recorded at block 34,435,842. The recorded run(0) snapshot at block 34,435,830 shows the same remaining budget of 18,500,000,000,000,000 wei (0.0185 PROS). After the external Challenge 02 broadcast (transaction <span class="mono break">0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c</span>, included and reverted at block 34,436,810, sponsor paid), the recorded per-sender remaining budget moved from 0.0185 PROS to 0.017 PROS. The vault locked balance recorded in these snapshots is 409,995,033,081,000,000,000 wei (409.995033081 PHRS), with maxGasPriceWei 20 gwei. All of these are historical observations at their pinned blocks, not a live reading of the sponsor now.',
            ) +
            '</div>',
          { sub: run1 && run1.recorded && run1.recorded.blockTag ? `blockTag ${esc(String(run1.recorded.blockTag))}` : 'recorded' },
        ) +
        (run0
          ? detailsCardHtml(
              `run(0) snapshot at block ${fmtInt(run0.recorded ? run0.recorded.blockNumber : null)}`,
              snapshotHtml(run0),
              { sub: run0.recorded && run0.recorded.blockTag ? `blockTag ${esc(String(run0.recorded.blockTag))}` : 'recorded' },
            )
          : '') +
        '</div></section>',
    );

    const offlineStates = [
      ['VERIFIED', 'Envelope decoded and sender signature verified; policy not evaluated in this display state.'],
      ['POLICY_APPROVED', 'Envelope verified and every rule in the selected policy preset passed. Offline only: no network I/O, no signing, no submission.'],
      ['POLICY_DENIED', 'Envelope verified but at least one policy rule conclusively refused it.'],
      ['POLICY_INDETERMINATE', 'Policy evaluation could not reach a conclusive decision — neither an approval nor a denial.'],
      ['VERIFICATION_FAILED', 'Envelope failed verification; no sender, transaction hash or policy verdict is returned.'],
      ['VERIFIED_WRONG_CHAIN', 'Envelope verified for a different chain than the selected chain profile (for example the local-test profile).'],
      ['INDETERMINATE', 'Evaluation could not reach a decision.'],
      ['INVALID_TRANSACTION', 'Input was not a valid transaction envelope.'],
      ['INTERNAL_ERROR', 'The engine failed internally; no verdict exists.'],
    ];
    details.push(
      detailsCardHtml(
        'Outcome and reason-code vocabulary',
        '<h3>Live preflight outcomes</h3>' +
          '<div class="table-wrap mt-sm"><table class="table table-compact"><thead><tr><th>Outcome</th><th>Meaning</th><th>Recorded / returned example</th></tr></thead><tbody>' +
          '<tr><td>' + outcomeBadge('APPROVED') + '</td><td>Every mandatory check passed at one pinned block. Nothing was signed or broadcast, and inclusion is not guaranteed.</td><td><span class="mono">ALL_CHECKS_PASSED</span> — recorded run(1) at block 34,435,842</td></tr>' +
          '<tr><td>' + outcomeBadge('REJECTED') + '</td><td>Conclusive no for the configured policy at that pinned block. Not a statement that the transaction is invalid on chain.</td><td><span class="mono">POLICY_REJECTED</span> — e.g. live preflight with the <span class="mono">transfer-gas</span> preset</td></tr>' +
          '<tr><td>' + outcomeBadge('INCONCLUSIVE') + '</td><td>Not an approval and not a denial: the evidence at this block was insufficient to decide.</td><td><span class="mono">GAS_UNVERIFIABLE</span> — recorded run(0) at block 34,435,830; <span class="mono">SPONSOR_ROLE_UNSUPPORTED</span> for a selectable role with no live read path</td></tr>' +
          '</tbody></table></div>' +
          '<h3 class="mt">Offline SDK display states</h3>' +
          '<div class="table-wrap mt-sm"><table class="table table-compact"><thead><tr><th>displayState</th><th>Meaning</th></tr></thead><tbody>' +
          offlineStates.map(([s, m]) => `<tr><td>${displayStateBadge(s)}</td><td>${esc(m)}</td></tr>`).join('') +
          '</tbody></table></div>' +
          '<p class="xsmall muted mt-sm">An offline policy approval is returned with <span class="mono">sdkOutcome: SUBMISSION_DISABLED</span> and <span class="mono">submitted: false</span>: this build injects no transport, so approval is a local verdict only. Per-check statuses use <span class="mono">PASS</span>, <span class="mono">FAIL</span>, <span class="mono">DELEGATED</span>, <span class="mono">UNAVAILABLE</span> and <span class="mono">INDETERMINATE</span>; <span class="mono">DELEGATED</span> (payer authorization handed to the sponsor preview) is not a failure, and <span class="mono">UNAVAILABLE</span> (for example sender activation) is not a pass. The complete closed sets and decision rule are documented in <a href="#/docs/statuses-and-reason-codes">Statuses &amp; reason codes</a> and <a href="#/docs/preflight-workflow">Preflight workflow</a>.</p>',
        { sub: "only the engine's actual values &middot; full reference in Documentation" },
      ),
    );

    details.push(
      detailsCardHtml(
        'Reading these numbers honestly',
        '<ul class="list-clean stack-sm">' +
          '<li><strong>Fixed evidence sample, not statistics.</strong> Two recorded preflight decisions and four recorded external broadcasts cannot support rates, averages or trends, so none are computed or drawn.</li>' +
          '<li><strong>Pinned blocks, not the present.</strong> Each value is labelled with the block at which it was observed. Chain state — sponsor paused flag, allowlists, vault, per-sender budget — may differ now.</li>' +
          '<li><strong>Preflight is not inclusion.</strong> An <span class="mono">APPROVED</span> outcome at block N says every mandatory check passed at block N; it does not promise that a later transaction is mined, succeeds or is sponsored.</li>' +
          '<li><strong>Gas figures have two sources.</strong> A preflight estimate (for example 29,022 gas for run(1)) is a node estimate at one block, not a guarantee. A receipt\'s gas used (for example 34,233 for Challenge 02) is recorded execution data.</li>' +
          '<li><strong>Unknowns stay unknown.</strong> Sender activation and sponsor watermark were <span class="mono">UNKNOWN</span> in the recorded snapshots; no threshold was defined, so no comparison is shown.</li>' +
          '<li><strong>Live results shown elsewhere are not analytics.</strong> A live preflight you run in Preflight Check is returned to your browser only, held in memory, and never added to this page.</li>' +
          '</ul>',
        { sub: 'limitations and reading rules' },
      ),
    );

    out.push(`<section class="section stack">${details.join('')}</section>`);

    out.push(
      '<section class="section"><div class="card card-tight"><div class="row row-between">' +
        '<div><strong>Related reference</strong><div class="small muted">The full vocabulary, statuses and security boundary are documented in Documentation.</div></div>' +
        '<div class="page-actions">' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/offline-vs-live">Offline vs live preflight</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/statuses-and-reason-codes">Statuses &amp; reason codes</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/security-model">Security model</a>' +
        '</div>' +
        '</div></div></section>',
    );

    $('view').innerHTML = out.join('');
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 14. Deployments — build facts, chain profile, integration guidance
   * ══════════════════════════════════════════════════════════════════════ */

  async function renderDeployments(token) {
    $('view').innerHTML = skeletonHtml('Deployments');
    await Promise.all([ensureConfig(), ensureHealth()]);
    if (token !== state.renderSeq) return;
    const cfg = configData();
    const cfgR = state.resources.config;
    const healthR = state.resources.health;
    const out = [];
    out.push(
      '<div class="page-header">' +
        '<div class="page-header-row"><div><span class="eyebrow">Build &amp; integration</span><h1>Deployments</h1></div>' +
        '<div class="page-actions">' +
        '<button class="btn btn-sm" type="button" data-action="refresh">Refresh from server</button>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/installation">Installation docs</a>' +
        '</div></div>' +
        '<p class="lede">Build facts reported by the running server, the configured chain profile, and how to call this local tool. There is no application registry, deployment pipeline or uptime service in this build.</p>' +
        '</div>',
    );

    const buildDetails = [];
    out.push(
      '<section class="section"><div class="section-head"><h2>This running build</h2>' +
        '<span class="section-sub">GET /api/config and GET /api/health &middot; local process facts</span></div>' +
        '<div class="card">',
    );
    if (!cfg) {
      out.push(resourceErrorHtml('GET /api/config', cfgR.error));
    } else {
      const build = isObj(cfg.build) ? cfg.build : {};
      const sdk = isObj(cfg.sdk) ? cfg.sdk : {};
      const limits = isObj(cfg.limits) ? cfg.limits : {};
      const live = isObj(cfg.livePreflight) ? cfg.livePreflight : null;
      const liveEnabled = !!(live && live.enabled === true && typeof live.endpoint === 'string' && live.endpoint.length > 0);
      const supported = live && Array.isArray(live.supportedSponsorRoles) ? live.supportedSponsorRoles : [];
      const selectable = live && Array.isArray(live.selectableSponsorRoles) ? live.selectableSponsorRoles : [];
      out.push(
        '<div class="fact-grid">' +
          factHtml('Package', `<span class="mono">${esc(dash(build.packageName))}@${esc(dash(build.packageVersion))}</span>`, 'build.packageName + build.packageVersion') +
          factHtml('Service', `<span class="mono">${esc(dash(build.service))}</span>`, 'HTTP service serving this page') +
          factHtml('Transaction type', `<span class="mono">${esc(dash(sdk.transactionType))}</span>`, 'Sponsored transaction type') +
          factHtml('Live preflight', liveEnabled ? chip('Enabled · read-only', 'good') : chip('Disabled · opt-in via RAKSA_LIVE_PREFLIGHT=1', 'warn'), liveEnabled ? `Endpoint ${live.endpoint}` : 'POST /api/preflight/live is absent (404) while disabled') +
          factHtml('Request body limit', esc(bytesText(limits.maxRequestBodyBytes)), 'limits.maxRequestBodyBytes - larger bodies are refused with 413') +
          factHtml('SDK Atlantic chain ID', `<span class="mono">${esc(dash(sdk.atlanticChainId))}</span>`, 'sdk.atlanticChainId') +
        '</div>',
      );
      buildDetails.push(
        detailsCardHtml(
          'Submission protocol and live sponsor roles',
          '<div class="fact-grid">' +
            factHtml('Submission protocol', `<span class="mono break">${esc(dash(sdk.submissionProtocol))}</span>`, 'sdk.submissionProtocol') +
            factHtml('Supported sponsor roles (live)', supported.length ? supported.map((r) => codeChip(r)).join(' ') : '—', 'Roles with a live read path') +
            factHtml('Selectable sponsor roles', selectable.length ? selectable.map((r) => codeChip(r)).join(' ') : '—', 'Roles the live request accepts in sponsorRole') +
            '</div>',
          { sub: 'GET /api/config' },
        ),
      );
      if (healthR.error) {
        out.push('<div class="mt">' + resourceErrorHtml('GET /api/health', healthR.error) + '</div>');
      } else if (isObj(healthR.data)) {
        const h = healthR.data;
        buildDetails.push(
          detailsCardHtml(
            'Local API health',
            kvHtml([
              ['Process status', `<span class="chip ${h.status === 'ok' ? 'chip-good' : 'chip-warn'}">${esc(dash(h.status))}</span> <span class="muted xsmall">service ${esc(dash(h.service))}</span>`],
              ['Process uptime', `${esc(durationText(h.uptimeSeconds))} <span class="muted xsmall">uptimeSeconds: ${esc(dash(h.uptimeSeconds))} — local Node process time since start, not deployment or network uptime</span>`],
              ['Scope', `${codeChip(dash(h.scope))} <span class="muted xsmall">networkObserved: ${esc(boolText(h.networkObserved))} · sdkLoaded: ${esc(boolText(h.sdkLoaded))} — a statement about this process only</span>`],
            ]),
            { sub: 'GET /api/health &middot; local process only' },
          ),
        );
      }
    }
    if (buildDetails.length) out.push(`<div class="stack mt">${buildDetails.join('')}</div>`);
    out.push('</div></section>');

    out.push(
      '<section class="section"><div class="section-head"><h2>Configured chain profile</h2>' +
        '<span class="section-sub">Repository configuration &middot; not a network observation</span></div>',
    );
    if (!cfg) {
      out.push('<p class="small muted">Chain profile configuration is unavailable until GET /api/config succeeds.</p>');
    } else {
      const net = isObj(cfg.network) ? cfg.network : null;
      const profiles = Array.isArray(cfg.chainProfiles) ? cfg.chainProfiles : [];
      if (net) {
        const sponsors = isObj(net.sponsorAddresses) ? net.sponsorAddresses : {};
        out.push(
          '<div class="card">' +
            '<div class="fact-grid">' +
            factHtml('Chain name', esc(dash(net.chainName))) +
            factHtml('Chain ID', `<span class="mono">${esc(dash(net.chainId))}</span>`) +
            factHtml('Sponsored transaction type', `<span class="mono">${esc(dash(net.sponsoredTransactionType))}</span>`) +
            factHtml('Native gas token', `<span class="mono">${esc(dash(net.nativeToken))}</span>`, 'Gas on this chain is paid in PHRS') +
            factHtml('Sponsor quota denomination', `<span class="mono">${esc(dash(net.sponsorQuotaDenomination))}</span>`, 'ChallengeSponsor per-sender quota is accounted in PROS — a different unit from PHRS') +
            factHtml('ReferenceApp target', `<span class="mono break">${esc(dash(net.referenceApp))}</span>`) +
            '</div>' +
            '<div class="mt">' +
            detailsCardHtml(
              'Configured endpoints and sponsor addresses',
              kvHtml([
                ['Configured RPC endpoint', `<span class="mono break">${esc(dash(net.rpcUrl))}</span> <span class="muted xsmall">— contacted only by an opted-in live preflight, never on render</span>`],
                ['Configured explorer URL', `<span class="mono break">${esc(dash(net.explorerUrl))}</span> <span class="muted xsmall">— shown as text; never contacted by this console</span>`],
                ['Faucet sponsor address', `<span class="mono break">${esc(dash(sponsors.faucet))}</span>`],
                ['Challenge sponsor address', `<span class="mono break">${esc(dash(sponsors.challenge))}</span>`],
                ['Targeted sponsor address', `<span class="mono break">${esc(dash(sponsors.targeted))}</span>`],
              ]),
              { sub: 'repository configuration' },
            ) +
            '</div></div>',
        );
      } else {
        out.push('<p class="small muted">GET /api/config returned no network object.</p>');
      }
      out.push(
        '<div class="card mt"><div class="card-head"><h2>Chain profiles</h2><span class="section-sub">Selectable as <code>chainProfileId</code></span></div>' +
          (profiles.length
            ? '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Profile ID</th><th>Label</th><th>Chain ID</th><th>Role</th><th>Description</th></tr></thead><tbody>' +
              profiles
                .map(
                  (p) =>
                    '<tr>' +
                    `<td><span class="mono">${esc(dash(p.id))}</span></td>` +
                    `<td>${esc(dash(p.label))}</td>` +
                    `<td><span class="mono">${esc(dash(p.chainId))}</span></td>` +
                    `<td>${p.isProductionBaseline === true ? '<span class="chip chip-good">production baseline</span>' : '<span class="chip chip-warn">non-production test profile</span>'}</td>` +
                    `<td>${esc(dash(p.description))}</td>` +
                    '</tr>'
                )
                .join('') +
              '</tbody></table></div>'
            : '<p class="small muted">No chain profiles were returned.</p>') +
          '<p class="xsmall muted mt-sm">Only the <code>atlantic</code> profile reflects real Pharos Atlantic sponsorship eligibility. A result on <code>local-test</code> (chain 1337) exercises the pipeline only and is never evidence of eligibility on Pharos Atlantic.</p>' +
          '</div>',
      );
    }
    out.push('</section>');

    out.push(
      '<section class="section"><div class="section-head"><h2>Integration guidance</h2>' +
        '<span class="section-sub">How to run and call this build locally</span></div>' +
        '<div class="card"><div class="card-head"><h2>Call the preflight endpoints</h2><span class="section-sub">Copy the command; replace <code>0x&lt;hex&gt;</code> with a signed envelope</span></div>' +
        codeBlockHtml('bash', "curl -sS -X POST http://127.0.0.1:4173/api/preflight \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"envelope\":\"0x<hex>\",\"policyPresetId\":\"standard\",\"chainProfileId\":\"atlantic\"}'") +
        codeBlockHtml('bash', "curl -sS -X POST http://127.0.0.1:4173/api/preflight/live \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"envelope\":\"0x<hex>\",\"policyPresetId\":\"standard\",\"chainProfileId\":\"atlantic\",\"sponsorRole\":\"challenge\"}'") +
        '<p class="small muted mt">Offline evaluates the SDK policy preset locally. Live accepts <code>sponsorRole</code> and performs read-only chain reads; with <code>faucet</code> or <code>targeted</code> it answers honestly with <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code> because only <code>challenge</code> has a live read path. Neither endpoint signs, submits or broadcasts, and <code>result.submitted</code> is always <code>false</code>.</p>' +
        '</div>' +
        '<div class="card mt"><div class="card-head"><h2>Security boundary</h2><span class="chip chip-info">visible by design</span></div>' +
        '<ul class="list-clean stack-sm">' +
        '<li><strong>Local, single-user, no authentication.</strong> Do not expose the port to untrusted networks or put it behind an unauthenticated reverse proxy.</li>' +
        '<li><strong>Strict browser CSP.</strong> Scripts and styles come only from this origin; there are no inline scripts, inline handlers or inline style attributes, and no third-party requests.</li>' +
        '<li><strong>No keys in the browser.</strong> The console never reads wallet keys, never signs, never builds transactions and never broadcasts. <code>willPay</code> is never called from the web build.</li>' +
        '<li><strong>Live is opt-in and read-only.</strong> The operator enables it at process start; every live result is pinned to one block and marked <code>submitted: false</code>.</li>' +
        '</ul>' +
        '<div class="page-actions mt-sm"><a class="btn btn-sm btn-ghost" href="#/docs/security-model">Security model docs</a></div>' +
        '</div>' +
        '<div class="stack mt">' +
        detailsCardHtml(
          'Build and start',
          codeBlockHtml('bash', 'npm run build\nnode dist/web/server.js') +
            '<p class="small mt">Serves the console and the API on <code>http://127.0.0.1:4173</code> (loopback). Set <code>RAKSA_PORT</code> to change the port. Live preflight stays disabled — and <code>POST /api/preflight/live</code> returns 404 — unless the process is started with <code>RAKSA_LIVE_PREFLIGHT=1</code>:</p>' +
            codeBlockHtml('bash', 'RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js') +
            '<p class="xsmall muted mt-sm">Loopback binding is the default. Binding a routable interface is refused unless <code>RAKSA_ALLOW_REMOTE=1</code> is set; that is not recommended because the server has no authentication.</p>',
          { sub: 'local only' },
        ) +
        detailsCardHtml(
          'HTTP endpoints',
          '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Method &amp; path</th><th>Purpose</th></tr></thead><tbody>' +
            '<tr><td class="mono">GET /api/health</td><td>Local Node process status only; <code>scope: local-process-only</code>, <code>networkObserved: false</code>.</td></tr>' +
            '<tr><td class="mono">GET /api/config</td><td>Server-owned build facts, chain profiles, policy presets, limits and live-preflight capability.</td></tr>' +
            '<tr><td class="mono">GET /api/evidence</td><td>Static historical capture evidence; lists no on-chain executions by RAKSA.</td></tr>' +
            '<tr><td class="mono">POST /api/preflight</td><td>Offline verification and policy evaluation. Zero network I/O.</td></tr>' +
            '<tr><td class="mono">POST /api/preflight/live</td><td>Opt-in read-only chain read pinned to one block. 404 unless <code>RAKSA_LIVE_PREFLIGHT=1</code>.</td></tr>' +
            '</tbody></table></div>' +
            '<p class="xsmall muted mt-sm">Evaluation responses use <code>{ "ok": true, "result": … }</code>; errors use <code>{ "ok": false, "error": "CODE", "message": "…" }</code>. Documented limits: request body up to 2 MiB (413), 600 requests per 60 seconds (429) and 64 in-flight requests (503). Requests carrying members such as <code>sender</code> or <code>verdict</code> are refused with 400 <code>REFUSED_MEMBER</code>.</p>',
          { sub: 'five routes' },
        ) +
        detailsCardHtml(
          'SDK and CLI',
          '<p class="small">Import the SDK from the package exports (<code>raksa</code>, <code>raksa/preflight</code>, <code>raksa/pharos-0x53</code> and other declared subpaths; 45 named exports in the root barrel) for in-process verification and preflight with your own read-only transport or policy files.</p>' +
            '<p class="small">The built CLI is a separate Node entry point: <code>node dist/application/preflight/cli.js &lt;command&gt;</code> with commands <code>preflight</code>, <code>sign</code>, <code>submit</code> and <code>receipt</code>. <code>submit</code> broadcasts only when <code>--broadcast</code> is explicitly passed; without it nothing is sent. Neither the web console nor the HTTP API invokes <code>sign</code> or <code>submit</code>.</p>' +
            '<div class="page-actions">' +
            '<a class="btn btn-sm" href="#/docs/sdk-usage">SDK usage docs</a>' +
            '<a class="btn btn-sm" href="#/docs/cli-usage">CLI usage docs</a>' +
            '<a class="btn btn-sm btn-ghost" href="#/docs/integration-examples">Integration examples</a>' +
            '</div>',
          { sub: 'in-process and CLI usage' },
        ) +
        '</div></section>',
    );

    out.push(
      '<section class="section stack">' +
        detailsCardHtml(
          'Not available in this build',
          '<div class="fact-grid">' +
            factHtml('Application registry', chip('Unavailable', 'warn'), 'No registry of apps, contracts or deployments exists in this repository.') +
            factHtml('Deployment history', chip('Unavailable', 'warn'), 'No deployment events are recorded or shown.') +
            factHtml('Uptime monitoring / SLA', chip('Unavailable', 'warn'), 'The health endpoint reports local Node process time only; there is no monitoring or alerting.') +
            factHtml('Version registry', chip('Unavailable', 'warn'), 'The only version shown is this server build\'s own package version from GET /api/config.') +
            factHtml('Hosted / remote endpoint', chip('Unavailable', 'warn'), 'A local tool bound to loopback by default; no hosted service is documented or assumed.') +
            factHtml('Deploy, rollback or restart controls', chip('Unavailable', 'warn'), 'The console cannot deploy, stop or restart the server; manage the Node process from its terminal.') +
            '</div>',
          { sub: 'explicit Unavailable instead of invented deployment data' },
        ) +
        '</section>',
    );

    out.push(
      '<section class="section"><div class="card card-tight"><div class="row row-between">' +
        '<div><strong>Keep reading</strong><div class="small muted">Package layout, environment variables, API details and the security model are documented in full.</div></div>' +
        '<div class="page-actions">' +
        '<a class="btn btn-sm" href="#/docs/quick-start">Quick start</a>' +
        '<a class="btn btn-sm" href="#/docs/installation">Installation &amp; setup</a>' +
        '<a class="btn btn-sm" href="#/docs/api-reference">API reference</a>' +
        '<a class="btn btn-sm" href="#/docs/chain-configuration">Chain configuration</a>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/security-model">Security model</a>' +
        '</div>' +
        '</div></div></section>',
    );

    $('view').innerHTML = out.join('');
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 15. Settings — read-only configuration viewer
   * ══════════════════════════════════════════════════════════════════════ */

  async function renderSettings(token) {
    $('view').innerHTML = skeletonHtml('Settings');
    await Promise.all([ensureConfig(), ensureEvidence()]);
    if (token !== state.renderSeq) return;
    const cfg = configData();
    const cfgR = state.resources.config;
    const out = [];
    out.push(
      '<div class="page-header">' +
        '<div class="page-header-row"><div><span class="eyebrow">Reference</span><h1>Settings</h1></div>' +
        '<div class="page-actions">' +
        '<button class="btn btn-sm" type="button" data-action="refresh">Refresh from server</button>' +
        '<a class="btn btn-sm btn-ghost" href="#/docs/chain-configuration">Chain configuration docs</a>' +
        '</div></div>' +
        '<p class="lede">Read-only view of the configuration owned by the RAKSA server and repository: chain profile, policy presets and ChallengeSponsor limits. There are no editable fields and no Save, Reset or Test Connection controls.</p>' +
        '</div>',
    );
    out.push(
      '<div class="mt">' +
        noticeHtml(
          'info',
          '<strong>Read-only by design.</strong> Values come from <code>GET /api/config</code> (server configuration, no network I/O) or are explicitly labelled as recorded evidence. Changing configuration means editing the repository configuration and restarting the local server. This build has no settings API, no API keys, no login and no in-app connection test.',
        ) +
        '</div>',
    );
    if (!cfg) {
      out.push('<div class="mt">' + resourceErrorHtml('GET /api/config', cfgR.error) + '</div>');
      $('view').innerHTML = out.join('');
      scrollToTop();
      return;
    }
    const net = isObj(cfg.network) ? cfg.network : null;
    const sdk = isObj(cfg.sdk) ? cfg.sdk : null;
    const live = isObj(cfg.livePreflight) ? cfg.livePreflight : null;
    const limits = isObj(cfg.limits) ? cfg.limits : {};
    const nativeSym = net && net.nativeToken ? String(net.nativeToken) : 'PHRS';
    const quotaSym = net && net.sponsorQuotaDenomination ? String(net.sponsorQuotaDenomination) : 'PROS';

    /* Network & tokens */
    const settingsDetails = [];
    out.push(
      '<section class="section"><div class="section-head"><h2>Network &amp; tokens</h2>' +
        '<span class="section-sub">Configured chain profile &middot; no network I/O on render</span></div>',
    );
    if (!net) {
      out.push('<p class="small muted">No network object was returned by GET /api/config.</p>');
    } else {
      const sponsors = isObj(net.sponsorAddresses) ? net.sponsorAddresses : {};
      out.push(
        '<div class="card">' +
          '<div class="fact-grid">' +
          factHtml('Chain name', esc(dash(net.chainName))) +
          factHtml('Chain ID', `<span class="mono">${esc(dash(net.chainId))}</span>`) +
          factHtml('Sponsored transaction type', `<span class="mono">${esc(dash(net.sponsoredTransactionType))}</span>` + (sdk && sdk.submissionProtocol ? `<div class="xsmall muted mono break">${esc(sdk.submissionProtocol)}</div>` : '')) +
          factHtml('Native gas token', `<span class="mono">${esc(dash(net.nativeToken))}</span>`, 'Unit of gas on this chain') +
          factHtml('Sponsor quota denomination', `<span class="mono">${esc(dash(net.sponsorQuotaDenomination))}</span>`, 'Unit of the ChallengeSponsor per-sender quota') +
          factHtml('ReferenceApp', `<span class="mono break">${esc(dash(net.referenceApp))}</span>`) +
          '</div>' +
          '<div class="mt">' +
          noticeHtml(
            'warn',
            `<strong>${esc(nativeSym)} is not ${esc(quotaSym)}.</strong> <code>${esc(nativeSym)}</code> is the chain's native gas token — gas prices, value and vault balances are denominated in it. <code>${esc(quotaSym)}</code> is the denomination of the ChallengeSponsor per-sender sponsor quota. They are different units; this console never adds, converts or compares one against the other.`,
          ) +
          '</div>' +
          '</div>',
      );
      settingsDetails.push(
        detailsCardHtml(
          'RPC, explorer and sponsor addresses',
          kvHtml([
            ['RPC URL', `<span class="mono break">${esc(dash(net.rpcUrl))}</span> <span class="muted xsmall">— configured; contacted only by an opted-in live preflight</span>`],
            ['Explorer URL', `<span class="mono break">${esc(dash(net.explorerUrl))}</span> <span class="muted xsmall">— configured; never contacted by this console</span>`],
            ['Faucet sponsor', `<span class="mono break">${esc(dash(sponsors.faucet))}</span>`],
            ['Challenge sponsor', `<span class="mono break">${esc(dash(sponsors.challenge))}</span>`],
            ['Targeted sponsor', `<span class="mono break">${esc(dash(sponsors.targeted))}</span>`],
          ]),
          { sub: 'network.sponsorAddresses' },
        ),
      );
      const configured = Array.isArray(net.configuredValues) ? net.configuredValues : [];
      settingsDetails.push(
        detailsCardHtml(
          'Configured values',
          configured.length
            ? '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Label</th><th>Value</th><th>Note</th></tr></thead><tbody>' +
              configured
                .map(
                  (row) =>
                    '<tr>' +
                    `<td>${esc(dash(row.label))}</td>` +
                    `<td><span class="mono break">${esc(dash(row.value))}</span></td>` +
                    `<td>${esc(dash(row.note))}</td>` +
                    '</tr>'
                )
                .join('') +
              '</tbody></table></div>'
            : '<p class="small muted">No configuredValues were returned.</p>',
          { sub: 'network.configuredValues from GET /api/config' },
        ),
      );
    }
    const profiles = Array.isArray(cfg.chainProfiles) ? cfg.chainProfiles : [];
    settingsDetails.push(
      detailsCardHtml(
        'Chain profiles',
        (profiles.length
          ? '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>ID</th><th>Label</th><th>Chain ID</th><th>Baseline</th><th>Description</th></tr></thead><tbody>' +
            profiles
              .map(
                (p) =>
                  '<tr>' +
                  `<td><span class="mono">${esc(dash(p.id))}</span></td>` +
                  `<td>${esc(dash(p.label))}</td>` +
                  `<td><span class="mono">${esc(dash(p.chainId))}</span></td>` +
                  `<td>${p.isProductionBaseline === true ? '<span class="chip chip-good">production baseline</span>' : '<span class="chip chip-warn">non-production test profile</span>'}</td>` +
                  `<td>${esc(dash(p.description))}</td>` +
                  '</tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="small muted">No chain profiles were returned.</p>') +
          '<p class="xsmall muted mt-sm">Only the <code>atlantic</code> profile reflects real Pharos Atlantic sponsorship eligibility. <code>local-test</code> (chain 1337) exercises the pipeline only.</p>',
        { sub: 'selectable as chainProfileId' },
      ),
    );
    if (settingsDetails.length) out.push(`<div class="stack mt">${settingsDetails.join('')}</div>`);
    out.push('</section>');

    /* Policy presets */
    const presets = Array.isArray(cfg.policyPresets) ? cfg.policyPresets : [];
    out.push(
      '<section class="section"><div class="section-head"><h2>Policy presets</h2>' +
        `<span class="section-sub">${presets.length} server-owned preset${presets.length === 1 ? '' : 's'} with actual configured rule values</span></div>`,
    );
    if (!presets.length) {
      out.push('<p class="small muted">No policy presets were returned by GET /api/config.</p>');
    } else {
      out.push(
        '<div class="stack">' +
          presets
            .map((preset) => {
              const rules = Array.isArray(preset.rules) ? preset.rules : [];
              return (
                '<div class="card">' +
                '<div class="card-head"><div><h2>' + esc(dash(preset.label)) + ' <span class="mono muted small">' + esc(dash(preset.id)) + '</span></h2>' +
                '<div class="card-note">' + esc(dash(preset.description)) + '</div></div>' +
                '<div class="row">' + codeChip('policyPresetId: ' + dash(preset.id)) + chip('evaluationMode: ' + dash(preset.evaluationMode), 'info') + chip(rules.length + (rules.length === 1 ? ' rule' : ' rules'), 'neutral') + '</div></div>' +
                detailsCardHtml('Rule values', rulesTableHtml(rules), { sub: `${rules.length} configured rule${rules.length === 1 ? '' : 's'}` }) +
                '</div>'
              );
            })
            .join('') +
          '</div>',
      );
    }
    out.push('</section>');

    /* Live preflight configuration */
    out.push(
      '<section class="section"><div class="section-head"><h2>Live preflight configuration</h2>' +
        '<span class="section-sub">livePreflight from GET /api/config &middot; operator opt-in, read-only</span></div>',
    );
    if (!live) {
      out.push('<p class="small muted">No livePreflight object was returned.</p>');
    } else {
      const enabled = live.enabled === true && typeof live.endpoint === 'string' && live.endpoint.length > 0;
      const supported = Array.isArray(live.supportedSponsorRoles) ? live.supportedSponsorRoles : [];
      const selectable = Array.isArray(live.selectableSponsorRoles) ? live.selectableSponsorRoles : [];
      out.push(
        '<div class="card">' +
          '<div class="fact-grid">' +
          factHtml('Enabled', enabled ? chip('Enabled', 'good') : chip('Disabled', 'warn'), 'Set RAKSA_LIVE_PREFLIGHT=1 before starting the server') +
          factHtml('Read-only', boolChip(live.readOnly)) +
          factHtml('Endpoint', live.endpoint ? `<span class="mono">${esc(live.endpoint)}</span>` : '— (absent while disabled)', enabled ? 'POST endpoint for the read-only live preflight' : 'POST /api/preflight/live answers 404 while disabled') +
          factHtml('Target chain ID', `<span class="mono">${esc(dash(live.chainId))}</span>`) +
          '</div>' +
          '<div class="mt">' +
          (enabled
            ? noticeHtml(
                'info',
                '<strong>Live preflight is enabled and read-only.</strong> It performs chain reads at one pinned block and returns <code>APPROVED</code>, <code>REJECTED</code> or <code>INCONCLUSIVE</code>. It never signs, submits or broadcasts; <code>submitted</code> is always <code>false</code>. Only <code>challenge</code> has a live read path in this build; <code>faucet</code> and <code>targeted</code> are selectable but answered with <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code>.',
              )
            : noticeHtml(
                'warn',
                '<strong>Live preflight is disabled.</strong> <code>POST /api/preflight/live</code> returns 404 until the server process is started with <code>RAKSA_LIVE_PREFLIGHT=1</code>. Offline <code>POST /api/preflight</code> remains available with zero network I/O.',
              )) +
          '</div>' +
          '<div class="mt">' +
          detailsCardHtml(
            'Sponsor roles and RPC endpoint',
            '<div class="fact-grid">' +
              factHtml('Supported sponsor roles', supported.length ? supported.map((r) => codeChip(r)).join(' ') : '—', 'Roles with a live read path') +
              factHtml('Selectable sponsor roles', selectable.length ? selectable.map((r) => codeChip(r)).join(' ') : '—', 'Accepted in sponsorRole; unsupported ones return INCONCLUSIVE / SPONSOR_ROLE_UNSUPPORTED') +
              '</div>' +
              '<div class="mt">' +
              kvHtml([['RPC URL used by live preflight', `<span class="mono break">${esc(dash(live.rpcUrl))}</span>`]]) +
              '</div>',
            { sub: 'livePreflight from GET /api/config' },
          ) +
          '</div></div>',
      );
    }
    out.push('</section>');

    /* Recorded ChallengeSponsor configuration and limits */
    const run1 = EXAMPLES.find((e) => e && e.id === 'run1');
    const rec1 = run1 && isObj(run1.recorded) ? run1.recorded : null;
    const obs1 = rec1 && Array.isArray(rec1.sponsorObservations) ? rec1.sponsorObservations : [];
    const slotValue = (index) => (obs1[index] && obs1[index].value !== undefined ? obs1[index].value : null);
    const paused = slotValue(0);
    const allowedTarget = slotValue(1);
    const allowedSelector = slotValue(2);
    const maxGasLimitPerTx = slotValue(3);
    const vault = slotValue(4);
    const granted = slotValue(5);
    const remaining = slotValue(6);
    out.push(
      '<section class="section"><div class="section-head"><h2>ChallengeSponsor configuration &amp; limits</h2>' +
        '<span class="section-sub">Recorded evidence at pinned blocks &middot; historical, not current sponsor state</span></div>' +
        '<div class="card">' +
        '<div class="fact-grid">' +
        factHtml('paused (recorded)', boolChip(paused), 'Read at the recorded run(1) snapshot block') +
        factHtml('granted (recorded)', boolChip(granted), 'Sponsor grant flag read at the recorded snapshot block') +
        factHtml('maxGasLimitPerTx (recorded)', maxGasLimitPerTx === null ? '—' : `<span class="mono">${fmtInt(maxGasLimitPerTx)}</span> <span class="muted xsmall">gas</span>`, 'Upper bound on gas limit per sponsored transaction') +
        factHtml('maxGasPriceWei (recorded vault field)', isObj(vault) && vault.maxGasPriceWei !== undefined ? gweiLineHtml(vault.maxGasPriceWei) : '—', 'Recorded sponsor vault field') +
        factHtml('allowedSelector (recorded)', allowedSelector === null ? '—' : `<span class="mono">${esc(String(allowedSelector))}</span>`, 'run(uint256) selector on the ReferenceApp') +
        factHtml('allowedTarget (recorded)', allowedTarget === null ? '—' : `<span class="mono break">${esc(String(allowedTarget))}</span>`, 'ChallengeSponsor ReferenceApp') +
        factHtml('Vault lockedWei (recorded)', isObj(vault) && vault.lockedWei !== undefined ? weiAmountHtml(vault.lockedWei, nativeSym) : '—', 'Sponsor vault balance recorded in the run(1) snapshot') +
        factHtml('Per-sender remaining at recorded block', remaining === null ? '—' : weiAmountHtml(remaining, quotaSym), rec1 && rec1.blockNumber ? `Recorded at block ${fmtInt(rec1.blockNumber)}` : 'Recorded run(1) snapshot') +
        factHtml('Per-sender remaining after Challenge 02', weiAmountHtml('17000000000000000', quotaSym), 'Recorded after the external broadcast at block 34,436,810') +
        '</div>' +
        '<div class="mt">' +
        noticeHtml(
          'warn',
          '<strong>Recorded, not live.</strong> These limits come from the recorded run(1) snapshot and the recorded external broadcast evidence, not from a chain read performed while rendering this page. They are not presented as the sponsor\'s present configuration. The only current sponsor reading this build performs is the read-only preview inside a live preflight you explicitly run. Notice that the per-sender quota is denominated in <code>' + esc(quotaSym) + '</code>, while the vault lock is in the native gas token <code>' + esc(nativeSym) + '</code> — different units.',
        ) +
        '</div>' +
        (isObj(vault)
          ? '<div class="mt">' +
            detailsCardHtml(
              'Vault exit state (recorded)',
              kvHtml([
                ['pendingExitWei (recorded)', vault.pendingExitWei !== undefined ? weiAmountHtml(vault.pendingExitWei, nativeSym) : '—'],
                ['exitReadyBlock (recorded)', vault.exitReadyBlock !== undefined ? fmtInt(vault.exitReadyBlock) : '—'],
              ]),
              { sub: 'run(1) snapshot' },
            ) +
            '</div>'
          : '') +
        '</div></section>',
    );

    /* API access & limits */
    out.push(
      '<section class="section"><div class="section-head"><h2>API access &amp; limits</h2>' +
        '<span class="section-sub">Local single-user server &middot; no keys, no login</span></div>' +
        '<div class="card">' +
        '<div class="fact-grid">' +
        factHtml('Authentication', chip('None', 'warn'), 'Loopback-bound local tool for a single operator; do not expose it to untrusted networks') +
        factHtml('API keys / tokens', chip('Unavailable', 'warn'), 'This build has no API key or token mechanism, so none can be shown or created') +
        factHtml('Max request body', esc(bytesText(limits.maxRequestBodyBytes)), 'limits.maxRequestBodyBytes from GET /api/config; larger requests get 413') +
        factHtml('HTTP endpoints', '5', 'GET /api/health, GET /api/config, GET /api/evidence, POST /api/preflight, POST /api/preflight/live') +
        factHtml('Rate limit (documented)', '<span class="mono">600</span> requests / 60 s', 'API reference: exceeding it returns 429 RATE_LIMITED with Retry-After') +
        factHtml('Concurrency (documented)', '<span class="mono">64</span> in-flight requests', 'API reference: excess returns 503 SERVER_BUSY with Retry-After') +
        '</div>' +
        '<div class="mt">' +
        detailsCardHtml(
          'What each endpoint does',
          kvHtml([
            ['GET /api/health', 'Local Node process only — <code>scope: local-process-only</code>, <code>networkObserved: false</code>'],
            ['GET /api/config', 'Server-owned configuration; no network I/O, no observed chain state'],
            ['GET /api/evidence', 'Static historical capture evidence; <code>onChainExecutions: []</code>'],
            ['POST /api/preflight', 'Offline verification and policy evaluation; zero network I/O'],
            ['POST /api/preflight/live', live && live.enabled === true ? 'Enabled, read-only, pinned to one block' : 'Disabled in this server process — opt in with <code>RAKSA_LIVE_PREFLIGHT=1</code>'],
          ]),
          { sub: 'five routes' },
        ) +
        '</div>' +
        '<div class="page-actions mt"><a class="btn btn-sm btn-ghost" href="#/docs/api-reference">API reference</a><a class="btn btn-sm btn-ghost" href="#/docs/policy-presets">Policy presets</a></div>' +
        '</div></section>',
    );

    /* Deliberately unavailable */
    out.push(
      '<section class="section stack">' +
        detailsCardHtml(
          'Not available in Settings',
          '<div class="fact-grid">' +
            factHtml('Editable settings', chip('Unavailable by design', 'warn'), 'Configuration is owned by the server/repository; there is no settings write API.') +
            factHtml('Save / Reset controls', chip('Not provided', 'warn'), 'Nothing on this page can change server state, so no Save or Reset button exists.') +
            factHtml('Test Connection', chip('Not provided', 'warn'), 'There is no in-app RPC connection test; only a live preflight you explicitly run contacts the RPC endpoint, read-only.') +
            factHtml('Notifications / alerts', chip('Unavailable', 'warn'), 'No notification preferences, webhooks, email or alert channels exist in this build.') +
            factHtml('Configuration history / audit log', chip('Unavailable', 'warn'), 'Configuration changes are not versioned or logged by this tool.') +
            factHtml('API keys / login / users', chip('Unavailable', 'warn'), 'No accounts, roles, sessions or API keys exist.') +
            '</div>' +
            '<p class="xsmall muted mt-sm">To change configuration, edit the repository configuration and restart the local server process. See <a href="#/docs/chain-configuration">Chain configuration</a> and <a href="#/docs/installation">Installation &amp; setup</a>.</p>',
          { sub: 'no editable fields, no Save, Reset or Test Connection controls' },
        ) +
        '</section>',
    );

    $('view').innerHTML = out.join('');
    scrollToTop();
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 16. Documentation
   * ══════════════════════════════════════════════════════════════════════ */

  const DOC_GROUP_ORDER = ['Getting started', 'Guides', 'Reference', 'Operations'];

  function docGroups() {
    const map = new Map();
    for (const d of DOCS) {
      const g = d && d.group ? String(d.group) : 'Documentation';
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(d);
    }
    const names = DOC_GROUP_ORDER.filter((g) => map.has(g)).concat(Array.from(map.keys()).filter((g) => !DOC_GROUP_ORDER.includes(g)));
    return names.map((name) => ({ name, docs: map.get(name) }));
  }

  function docHref(slug) {
    return `#/docs/${encodeURIComponent(String(slug))}`;
  }

  function docsNavHtml(activeSlug) {
    return docGroups()
      .map(
        (g) =>
          '<div class="docs-nav-group">' +
          `<div class="docs-nav-title">${esc(g.name)}</div>` +
          g.docs
            .map((d) => `<a class="docs-nav-link${d.slug === activeSlug ? ' is-active' : ''}" href="${docHref(d.slug)}"${d.slug === activeSlug ? ' aria-current="page"' : ''}>${esc(d.title)}</a>`)
            .join('') +
          '</div>',
      )
      .join('');
  }

  function docsSelectHtml(activeSlug) {
    const opts = docGroups()
      .map(
        (g) =>
          `<optgroup label="${esc(g.name)}">` +
          g.docs.map((d) => `<option value="${esc(d.slug)}"${d.slug === activeSlug ? ' selected' : ''}>${esc(d.title)}</option>`).join('') +
          '</optgroup>',
      )
      .join('');
    return (
      '<div class="docs-mobile-nav">' +
      '<label class="small muted" for="docs-mobile-select">Documentation</label>' +
      `<select class="select" id="docs-mobile-select" aria-label="Choose a documentation article">${opts}</select>` +
      '</div>'
    );
  }

  function docBodyHtml(slug) {
    const doc = DOCS.find((d) => d && d.slug === slug);
    return doc && typeof doc.body === 'string' ? doc.body : '';
  }

  /* Build a table of contents from the article's own h2/h3 headings. */
  function docsTocHtml(articleEl, slug) {
    const headings = Array.from(articleEl.querySelectorAll('h2[id], h3[id]'));
    if (!headings.length) return '';
    const links = headings
      .map((h) => {
        const id = h.getAttribute('id');
        const text = h.textContent || id;
        return `<a href="${docHref(slug)}" data-toc-anchor="${esc(id)}" class="${h.tagName === 'H3' ? 'toc-h3' : ''}">${esc(text)}</a>`;
      })
      .join('');
    return '<div class="docs-toc-title">On this page</div>' + links;
  }

  /* Add a client-side Copy button to every code block inside a rendered doc. */
  function enhanceDocCodeBlocks(articleEl) {
    articleEl.querySelectorAll('.code-block').forEach((block) => {
      if (block.querySelector('[data-action="copy-code"]')) return;
      let head = block.querySelector('.code-head');
      if (!head) {
        head = document.createElement('div');
        head.className = 'code-head';
        const label = document.createElement('span');
        label.textContent = 'code';
        head.appendChild(label);
        block.insertBefore(head, block.firstChild);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-sm';
      btn.setAttribute('data-action', 'copy-code');
      btn.textContent = 'Copy';
      head.appendChild(btn);
    });
  }

  function scrollToDocAnchor(anchorId) {
    if (!anchorId) return false;
    let el = null;
    try {
      el = document.getElementById(anchorId);
    } catch (err) {
      el = null;
    }
    if (!el) return false;
    try {
      el.scrollIntoView({ behavior: 'auto', block: 'start' });
    } catch (err) {
      el.scrollIntoView();
    }
    return true;
  }

  function renderDocsNotFound(slug) {
    const groups = docGroups();
    const allLinks = groups
      .map(
        (g) =>
          `<div class="docs-nav-group"><div class="docs-nav-title">${esc(g.name)}</div>` +
          g.docs.map((d) => `<a class="docs-nav-link" href="${docHref(d.slug)}">${esc(d.title)}</a>`).join('') +
          '</div>',
      )
      .join('');
    const tocLinks = DOCS.map((d) => `<a href="${docHref(d.slug)}">${esc(d.title)}</a>`).join('');
    const groupsHtml = groups
      .map(
        (g) =>
          `<h2>${esc(g.name)}</h2><ul>` +
          g.docs.map((d) => `<li><a href="${docHref(d.slug)}"><strong>${esc(d.title)}</strong></a> — ${esc(d.summary)}</li>`).join('') +
          '</ul>',
      )
      .join('');
    return (
      docsSelectHtml('') +
      '<div class="docs-layout">' +
      `<nav class="docs-nav" aria-label="Documentation">${allLinks}</nav>` +
      '<article class="docs-article">' +
      '<div class="doc-kicker">Documentation</div>' +
      '<h1>Document not found</h1>' +
      `<p class="lede">No documentation article with the slug <code>${esc(slug)}</code> exists in this build. It was not requested from the API. Choose one of the ${DOCS.length} static articles below.</p>` +
      `<div class="doc-body">${groupsHtml}</div>` +
      '<div class="doc-next"><span></span><a class="btn btn-sm btn-primary" href="#/docs/introduction">Start with Introduction &amp; architecture</a></div>' +
      '</article>' +
      `<aside class="docs-toc" aria-label="All documents"><div class="docs-toc-title">All documents</div>${tocLinks}</aside>` +
      '</div>'
    );
  }

  async function renderDocs(token, route) {
    const slug = route && route.slug ? String(route.slug) : 'introduction';
    if (!DOCS.length) {
      $('view').innerHTML =
        '<div class="page-header"><span class="eyebrow">Documentation</span><h1>Documentation unavailable</h1></div>' +
        noticeHtml('warn', 'The static documentation asset (<code>docs-content.js</code>) did not load in this browser, so no articles can be shown. Check that the local server is serving <code>/docs-content.js</code> next to this page.');
      scrollToTop();
      return;
    }
    const idx = DOCS.findIndex((d) => d && d.slug === slug);
    if (idx === -1) {
      $('view').innerHTML = renderDocsNotFound(slug);
      document.title = 'RAKSA — Document not found';
      setTopbar('Documentation', 'RAKSA — Document not found');
      const sel = $('docs-mobile-select');
      if (sel) sel.addEventListener('change', () => { window.location.hash = docHref(sel.value); });
      scrollToTop();
      return;
    }
    const doc = DOCS[idx];
    const prev = idx > 0 ? DOCS[idx - 1] : null;
    const next = idx < DOCS.length - 1 ? DOCS[idx + 1] : null;
    $('view').innerHTML =
      '<div class="page-header">' +
      '<div class="page-header-row"><div><span class="eyebrow">Reference</span><h1>Documentation</h1></div>' +
      '<div class="page-actions">' +
      `<button class="btn btn-sm" type="button" id="docs-open-search">${ICONS.search}<span>Search docs</span><kbd>Ctrl</kbd><kbd>K</kbd></button>` +
      '<a class="btn btn-sm btn-ghost" href="#/preflight">Preflight Check</a>' +
      '</div></div>' +
      `<p class="lede">${DOCS.length} static articles bundled with this build &mdash; SDK, CLI, preflight pipeline, API, policy, chain configuration, security and troubleshooting. No API request is made to render an article.</p>` +
      '</div>' +
      docsSelectHtml(slug) +
      '<div class="docs-layout">' +
      `<nav class="docs-nav" aria-label="Documentation">${docsNavHtml(slug)}</nav>` +
      `<article class="docs-article" id="docs-article">` +
      `<div class="doc-kicker">${esc(doc.group)} &middot; Article ${idx + 1} of ${DOCS.length}</div>` +
      `<h1>${esc(doc.title)}</h1>` +
      `<p class="lede">${esc(doc.summary)}</p>` +
      `<div class="row mt-sm">${chip('raksa@0.1.0', 'info', 'Package version documented in this build')}${chip('Static · bundled offline', 'neutral')}${codeChip(doc.slug)}</div>` +
      '<hr class="hr-soft" />' +
      `<div class="doc-body" id="doc-body">${doc.body}</div>` +
      '<div class="doc-next">' +
      (prev ? `<a class="btn btn-sm" href="${docHref(prev.slug)}">&larr; ${esc(prev.title)}</a>` : '<span></span>') +
      (next ? `<a class="btn btn-sm btn-primary" href="${docHref(next.slug)}">${esc(next.title)} &rarr;</a>` : '<a class="btn btn-sm" href="#/docs/introduction">Back to first article &rarr;</a>') +
      '</div>' +
      '</article>' +
      '<aside class="docs-toc" id="docs-toc" aria-label="On this page"></aside>' +
      '</div>';
    const article = $('docs-article');
    const toc = $('docs-toc');
    if (article) {
      enhanceDocCodeBlocks(article);
      if (toc) toc.innerHTML = docsTocHtml(article, slug);
    }
    document.title = `RAKSA — ${doc.title}`;
    setTopbar('Documentation', `RAKSA — ${doc.title}`);
    const sel = $('docs-mobile-select');
    if (sel) sel.addEventListener('change', () => { window.location.hash = docHref(sel.value); });
    const pending = state.pendingAnchor;
    if (pending && pending.slug === slug && pending.id) {
      state.pendingAnchor = null;
      /* Wait one frame so the freshly rendered article has layout before scrolling. */
      window.requestAnimationFrame(() => {
        const ok = scrollToDocAnchor(pending.id);
        if (!ok) scrollToTop();
      });
    } else {
      state.pendingAnchor = null;
      scrollToTop();
    }
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 17. Documentation search (client-side, docs only)
   * ══════════════════════════════════════════════════════════════════════ */

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normSpace(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function buildSearchIndex() {
    const entries = [];
    let order = 0;
    for (const doc of DOCS) {
      if (!doc) continue;
      const title = doc.title || doc.slug;
      const group = doc.group || '';
      /* Overview row: the document itself, with its summary. */
      entries.push({
        slug: doc.slug,
        docTitle: title,
        group,
        section: '',
        anchorId: null,
        text: normSpace(doc.summary || ''),
        overview: true,
        order: order++,
      });
      /* Body sections keyed by h2/h3 headings. */
      let root = null;
      try {
        const tpl = document.createElement('template');
        tpl.innerHTML = doc.body || '';
        root = tpl.content;
      } catch (err) {
        root = null;
      }
      if (!root) continue;
      let current = null;
      const flush = () => {
        if (current && current.parts.length) {
          const text = normSpace(current.parts.join(' '));
          if (text) {
            entries.push({
              slug: doc.slug,
              docTitle: title,
              group,
              section: current.section,
              anchorId: current.anchorId,
              text,
              overview: false,
              order: order++,
            });
          }
        }
        current = null;
      };
      for (const node of Array.from(root.children)) {
        const tag = node.tagName;
        if (tag === 'H2' || tag === 'H3') {
          flush();
          current = {
            section: normSpace(node.textContent),
            anchorId: node.getAttribute('id') || null,
            parts: [],
          };
        } else {
          if (!current) current = { section: '', anchorId: null, parts: [] };
          const text = normSpace(node.textContent);
          if (text) current.parts.push(text);
        }
      }
      flush();
    }
    return entries;
  }

  function highlightText(text, tokens) {
    const raw = String(text === null || text === undefined ? '' : text);
    if (!tokens || !tokens.length) return esc(raw);
    const re = new RegExp('(' + tokens.map(escapeRegExp).join('|') + ')', 'gi');
    return raw
      .split(re)
      .map((part, index) => (index % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)))
      .join('');
  }

  function makeSnippet(text, tokens) {
    const raw = String(text || '');
    const lower = raw.toLowerCase();
    let at = -1;
    for (const tok of tokens) {
      const i = lower.indexOf(tok);
      if (i !== -1 && (at === -1 || i < at)) at = i;
    }
    const start = at > 60 ? at - 60 : 0;
    const slice = raw.slice(start, start + 190);
    return (start > 0 ? '…' : '') + slice + (start + 190 < raw.length ? '…' : '');
  }

  function computeSearchResults(query) {
    const rawQuery = String(query === null || query === undefined ? '' : query);
    const q = rawQuery.trim().toLowerCase();
    const index = state.search.index && state.search.index.length ? state.search.index : (state.search.index = buildSearchIndex());
    if (!q) {
      return index.filter((e) => e.overview).sort((a, b) => a.order - b.order);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const entry of index) {
      const titleLower = entry.docTitle.toLowerCase();
      const sectionLower = (entry.section || '').toLowerCase();
      const groupLower = entry.group.toLowerCase();
      const textLower = entry.text.toLowerCase();
      const haystack = `${titleLower} ${sectionLower} ${groupLower} ${textLower}`;
      let ok = true;
      for (const tok of tokens) {
        if (!haystack.includes(tok)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      let score = 0;
      if (entry.overview && titleLower.includes(q)) score += 80;
      for (const tok of tokens) {
        if (titleLower.includes(tok)) score += 14;
        if (sectionLower.includes(tok)) score += (entry.overview ? 4 : 12);
        if (groupLower.includes(tok)) score += 3;
        if (textLower.includes(tok)) score += 2;
      }
      if (!entry.overview) score += 1;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.order - b.entry.order);
    return scored.map((s) => s.entry);
  }

  function searchTokens() {
    const q = state.search.query.trim().toLowerCase();
    return q ? q.split(/\s+/).filter(Boolean) : [];
  }

  function renderSearchResults() {
    const resultsEl = $('search-results');
    const input = $('search-input');
    if (!resultsEl) return;
    const results = computeSearchResults(state.search.query);
    state.search.results = results;
    if (state.search.selected >= results.length) state.search.selected = results.length ? results.length - 1 : 0;
    if (state.search.selected < 0) state.search.selected = 0;
    const tokens = searchTokens();
    const q = state.search.query.trim();
    if (!results.length) {
      resultsEl.innerHTML =
        `<div class="search-empty">No documentation article matches <strong>“${esc(q)}”</strong>.<br />Try fewer words, or search for terms such as <code>preflight</code>, <code>policy</code>, <code>CLI</code>, <code>reason codes</code> or <code>security</code>. Search covers the ${DOCS.length} Documentation pages in this build only — it never queries the API or chain.</div>`;
      if (input) input.removeAttribute('aria-activedescendant');
      return;
    }
    resultsEl.innerHTML = results
      .map((item, index) => {
        const selected = index === state.search.selected;
        const titleHtml = highlightText(item.docTitle, tokens);
        const sectionLabel = item.section || item.group;
        const subLine = item.overview
          ? `${item.group} · /docs/${item.slug}`
          : `${item.docTitle} · ${item.group}`;
        const snippet = makeSnippet(item.text, tokens);
        return (
          `<button type="button" class="search-result${selected ? ' is-selected' : ''}" role="option" id="search-opt-${index}" aria-selected="${selected}" data-search-index="${index}" tabindex="-1">` +
          '<span class="search-result-top">' +
          `<span class="search-result-title">${titleHtml}</span>` +
          `<span class="search-result-section">${esc(sectionLabel)}</span>` +
          '</span>' +
          `<span class="xsmall muted">${esc(subLine)}</span>` +
          `<span class="search-result-snippet">${highlightText(snippet, tokens)}</span>` +
          '</button>'
        );
      })
      .join('');
    if (input) {
      const active = resultsEl.querySelector('.is-selected');
      input.setAttribute('aria-activedescendant', `search-opt-${state.search.selected}`);
      if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
    }
  }

  function openSearch(opener) {
    const dialog = $('search-dialog');
    const input = $('search-input');
    if (!dialog) return;
    state.search.open = true;
    state.search.opener = opener || document.activeElement;
    state.search.query = '';
    state.search.selected = 0;
    if (input) input.value = '';
    dialog.hidden = false;
    document.body.classList.add('modal-open');
    renderSearchResults();
    if (input) {
      input.focus();
      try {
        input.select();
      } catch (err) {
        /* focus alone is enough */
      }
    }
  }

  function closeSearch(restoreFocus) {
    const dialog = $('search-dialog');
    if (!dialog || !state.search.open) return;
    dialog.hidden = true;
    document.body.classList.remove('modal-open');
    state.search.open = false;
    const opener = state.search.opener;
    state.search.opener = null;
    if (restoreFocus !== false && opener && typeof opener.focus === 'function' && document.contains(opener)) {
      try {
        opener.focus();
      } catch (err) {
        /* ignore */
      }
    }
  }

  function moveSearchSelection(delta) {
    const results = state.search.results || [];
    if (!results.length) return;
    const next = (state.search.selected + delta + results.length) % results.length;
    state.search.selected = next;
    const resultsEl = $('search-results');
    if (!resultsEl) return;
    resultsEl.querySelectorAll('.search-result').forEach((el) => {
      const idx = Number(el.getAttribute('data-search-index'));
      const on = idx === next;
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-selected', String(on));
    });
    const input = $('search-input');
    if (input) input.setAttribute('aria-activedescendant', `search-opt-${next}`);
    const active = resultsEl.querySelector('.search-result.is-selected');
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
  }

  function openSearchResult(index) {
    const item = (state.search.results || [])[index];
    if (!item) return;
    closeSearch(false);
    state.pendingAnchor = item.anchorId ? { slug: item.slug, id: item.anchorId } : null;
    const target = docHref(item.slug);
    if (window.location.hash === target) {
      handleRoute();
    } else {
      window.location.hash = target;
    }
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 18. Global event delegation and startup
   * ══════════════════════════════════════════════════════════════════════ */

  function useRecordedExample(id, copyOnly) {
    const ex = EXAMPLES.find((e) => e && e.id === id);
    if (!ex) {
      toast('The recorded examples asset is not loaded in this build.', 'error');
      return;
    }
    if (copyOnly) {
      copyText(ex.envelope).then((ok) => {
        if (ok) toast(`Copied the ${ex.call} signed envelope (${ex.envelope.length} characters).`, 'good');
        else toast('Clipboard copy failed in this browser. Select the envelope text and copy it manually.', 'error');
      });
      return;
    }
    const pf = state.preflight;
    pf.envelope = ex.envelope;
    pf.exampleId = ex.id;
    pf.source = 'example';
    pf.fieldError = '';
    pf.error = null;
    pf.notice = null;
    if (pf.result) pf.dirty = true;
    if (window.location.hash === '#/preflight') {
      handleRoute();
    } else {
      window.location.hash = '#/preflight';
    }
    toast(`Loaded recorded example ${ex.call}. It is filled in but not run.`, 'good');
  }

  function bindViewDelegation() {
    const view = $('view');
    if (!view) return;
    view.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const copyCodeBtn = target.closest('[data-action="copy-code"]');
      if (copyCodeBtn) {
        const block = copyCodeBtn.closest('.code-block');
        const code = block ? block.querySelector('pre code') : null;
        const text = code ? code.textContent || '' : '';
        if (!text) {
          toast('No code text was found in this block.', 'error');
          return;
        }
        copyText(text).then((ok) => {
          if (ok) toast('Copied code to the clipboard.', 'good');
          else toast('Clipboard copy failed in this browser.', 'error');
        });
        return;
      }

      const actionBtn = target.closest('[data-action]');
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-action');
        if (action === 'refresh' || action === 'retry') {
          refreshCurrentRoute();
          return;
        }
        if (action === 'pf-export') {
          exportPreflightJson();
          return;
        }
        if (action === 'pf-copy') {
          copyPreflightResponse();
          return;
        }
        if (action === 'pf-retry') {
          submitPreflight();
          return;
        }
      }

      const useBtn = target.closest('[data-example-use]');
      if (useBtn) {
        useRecordedExample(useBtn.getAttribute('data-example-use'), false);
        return;
      }
      const copyExBtn = target.closest('[data-example-copy]');
      if (copyExBtn) {
        useRecordedExample(copyExBtn.getAttribute('data-example-copy'), true);
        return;
      }

      const tocLink = target.closest('[data-toc-anchor]');
      if (tocLink) {
        event.preventDefault();
        scrollToDocAnchor(tocLink.getAttribute('data-toc-anchor'));
        return;
      }

      const docsSearch = target.closest('#docs-open-search');
      if (docsSearch) {
        openSearch(docsSearch);
        return;
      }

      const link = target.closest('a[href^="#/"]');
      if (link) {
        const href = link.getAttribute('href');
        if (href && href === window.location.hash) {
          event.preventDefault();
          handleRoute();
        }
      }
    });
  }

  function bindSearchEvents() {
    const openBtn = $('open-search');
    if (openBtn) openBtn.addEventListener('click', () => openSearch(openBtn));

    const closeBtn = $('search-close');
    if (closeBtn) closeBtn.addEventListener('click', () => closeSearch());

    const dialog = $('search-dialog');
    if (dialog) {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) closeSearch();
      });
    }

    const input = $('search-input');
    if (input) {
      input.addEventListener('input', () => {
        state.search.query = input.value;
        state.search.selected = 0;
        renderSearchResults();
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          moveSearchSelection(1);
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          moveSearchSelection(-1);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          openSearchResult(state.search.selected);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        }
      });
    }

    const results = $('search-results');
    if (results) {
      results.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('.search-result[data-search-index]') : null;
        if (!target) return;
        const index = Number(target.getAttribute('data-search-index'));
        if (Number.isFinite(index)) openSearchResult(index);
      });
      results.addEventListener('mouseover', (event) => {
        const target = event.target instanceof Element ? event.target.closest('.search-result[data-search-index]') : null;
        if (!target) return;
        const index = Number(target.getAttribute('data-search-index'));
        if (!Number.isFinite(index) || index === state.search.selected) return;
        state.search.selected = index;
        results.querySelectorAll('.search-result').forEach((node) => {
          const on = Number(node.getAttribute('data-search-index')) === index;
          node.classList.toggle('is-selected', on);
          node.setAttribute('aria-selected', String(on));
        });
        if (input) input.setAttribute('aria-activedescendant', `search-opt-${index}`);
      });
    }
  }

  function bindShellEvents() {
    const menuBtn = $('menu-btn');
    if (menuBtn) menuBtn.addEventListener('click', toggleSidebar);

    const backdrop = $('sidebar-backdrop');
    if (backdrop) backdrop.addEventListener('click', closeSidebar);

    document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
      link.addEventListener('click', () => closeSidebar());
    });

    const skip = document.querySelector('.skip-link');
    if (skip) {
      skip.addEventListener('click', (event) => {
        event.preventDefault();
        const view = $('view');
        if (!view) return;
        view.focus();
        try {
          view.scrollIntoView({ behavior: 'auto', block: 'start' });
        } catch (err) {
          view.scrollIntoView();
        }
      });
    }

    document.addEventListener('keydown', (event) => {
      const key = event.key || '';
      if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'k') {
        event.preventDefault();
        if (state.search.open) closeSearch();
        else openSearch($('open-search'));
        return;
      }
      if (key === 'Escape') {
        if (state.search.open) {
          event.preventDefault();
          closeSearch();
        } else if (state.sidebarOpen) {
          closeSidebar();
        }
      }
    });

    window.addEventListener('hashchange', handleRoute);
  }

  function bootstrap() {
    bindShellEvents();
    bindViewDelegation();
    bindSearchEvents();
    updateHealthChip();
    updateNetworkChip();
    ensureHealth();
    ensureConfig();
    handleRoute();
  }

  bootstrap();

  /*__CHUNK_END__*/
})();

