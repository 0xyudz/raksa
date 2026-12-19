/*
 * RAKSA — static documentation content
 * ---------------------------------------------------------------------------
 * This file is part of the web console's static assets. It contains no user
 * input and is never fetched from a remote origin. Every entry below documents
 * behavior that exists in this build: the SDK exports, the CLI commands, the
 * five HTTP endpoints and the shipped configuration. It does not invent a
 * registry, a support channel, or a hosted service.
 *
 * Each entry: { slug, title, group, summary, body }
 * `body` is trusted static HTML authored here. Dynamic pages read the
 * `RAKSA_DOCS` global for navigation, rendering, table of contents and
 * client-side search.
 */
globalThis.RAKSA_DOCS = Object.freeze([
  /* ══════════════════════════════════════════════════════════════════════
   * GETTING STARTED
   * ══════════════════════════════════════════════════════════════════════ */
  {
    slug: 'introduction',
    title: 'Introduction & architecture',
    group: 'Getting started',
    summary:
      'What RAKSA is, what a preflight decision means, and how the SDK, CLI and web console fit together.',
    body: `
<p>RAKSA is a <strong>preflight verification and policy-enforcement tool</strong> for Pharos Atlantic sponsored transactions (transaction type <code>0x53</code>, chain ID <code>688689</code>). It answers one question from the signed bytes alone:</p>
<div class="notice notice-info"><div><strong>Would this exact signed transaction be sponsored, according to the envelope bytes, one pinned chain snapshot, and a fixed policy?</strong></div></div>
<p>Package identity: <code>raksa@0.1.0</code> — license status not yet determined by the project owner (see the <code>LICENSE</code> file; no license is granted by this documentation). The build contains an SDK, a command-line interface, and this local web console. None of the preflight paths sign, submit, broadcast, or spend anything.</p>

<h2 id="what-preflight-means">What a preflight decision means</h2>
<p>Every evaluation produces one of three outcomes, with no fourth outcome and no partial approval:</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Outcome</th><th>Meaning</th><th>What a caller should do</th></tr></thead>
<tbody>
<tr><td><code>APPROVED</code></td><td>Every mandatory check ran and passed against one consistent pinned snapshot (<code>ALL_CHECKS_PASSED</code>).</td><td>May proceed to a separate, explicitly authorized submission workflow outside RAKSA's preflight paths. Approval is still not inclusion.</td></tr>
<tr><td><code>REJECTED</code></td><td>A mandatory condition was verified to fail for these exact bytes.</td><td>Do not retry unchanged. Change the input or abandon.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td>A mandatory condition could not be evaluated: missing, unsupported, unavailable, or unverifiable.</td><td>Retry later, supply the missing capability, or stop. Never treat this as a refusal, and never promote it to an approval.</td></tr>
</tbody></table></div>
<p>An approval is a verdict about one pinned block. State can change before any external submission, and an approved envelope can still revert on chain.</p>

<h2 id="architecture">Architecture</h2>
<p>The SDK owns every decision; the web layer is a transport-only HTTP surface plus static assets that render what the SDK returned.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Layer</th><th>Location</th><th>Responsibility</th></tr></thead>
<tbody>
<tr><td><code>raksa</code></td><td><code>src/index.ts</code> and root modules</td><td>Builders, policy engine, guard helpers, protocol types, intelligence helpers.</td></tr>
<tr><td><code>raksa/preflight</code></td><td><code>src/application/preflight/</code></td><td>The authoritative unified preflight pipeline (<code>runUnifiedPreflight</code>), the legacy sponsor-readiness probe, and the CLI.</td></tr>
<tr><td><code>raksa/pharos-0x53</code></td><td><code>src/application/pharos-0x53/</code></td><td>Inbound <code>0x53</code> adapter: envelope decoding, 14-field decode, canonical round-trip, digests, sender recovery, and the secure submission boundary.</td></tr>
<tr><td><code>raksa/native-sponsored</code></td><td><code>src/application/native-sponsored-transaction/</code></td><td>Protocol types, static validation, envelope serialization, digests, recovery, local signing and assembly.</td></tr>
<tr><td><code>raksa/challenge-wallets</code></td><td><code>src/application/challenge-wallets/</code></td><td>Deterministic challenge-wallet derivation utilities.</td></tr>
<tr><td>Web console</td><td><code>src/web/</code> + <code>public/</code></td><td>Five HTTP endpoints, request validation, static single-page application. No verdict-producing logic.</td></tr>
</tbody></table></div>

<h2 id="trust-boundaries">Trust boundaries</h2>
<ul>
<li><strong>Envelope bytes.</strong> Sender identity, transaction hash and payer come from decoding and recovering the signed bytes, never from a caller-supplied field.</li>
<li><strong>Read-only transport.</strong> Chain reads happen only through an injected read-only RPC transport with an explicit read-method allowlist. Live preflight is opt-in; the SDK's unified pipeline does not ship a transport.</li>
<li><strong>Caller input.</strong> The HTTP boundary accepts only an envelope plus server-owned identifiers (<code>policyPresetId</code>, <code>chainProfileId</code>, and <code>sponsorRole</code> on the live endpoint). Sender, hash, verdict, policy objects and chain IDs are refused by name.</li>
<li><strong>Browser.</strong> No private keys and no key input: the wallet connection is read-only (account, chain ID and balance reads only), and there is no signing and no broadcasting. Preflight and draft results are returned to the caller and never persisted.</li>
</ul>

<h2 id="product-surfaces">Product surfaces</h2>
<ul>
<li><a href="#/dashboard">Dashboard</a> — local process health, build and SDK facts, configured network, and recorded evidence read from the API.</li>
<li><a href="#/preflight">Preflight Check</a> — Simple Mode builds an unsigned native-transfer draft from a read-only wallet connection; Developer Mode evaluates a signed envelope offline, or live when the operator opted in, and exports the actual result.</li>
<li><a href="#/studio">Transaction Studio</a> — inspect the recorded <code>run(1)</code> and <code>run(0)</code> ReferenceApp examples and hand them to Preflight Check.</li>
<li><a href="#/analytics">Analytics</a> — point-in-time recorded evidence; no fabricated charts, counters or trends.</li>
<li><a href="#/deployments">Deployments</a> — build/package facts and integration guidance; no registry or deployment service exists.</li>
<li><a href="#/settings">Settings</a> — read-only view of server-owned configuration.</li>
<li><a href="#/docs">Documentation</a> — this guide, searchable with <kbd>Ctrl</kbd>+<kbd>K</kbd>.</li>
</ul>
<p>HTTP endpoints: <code>GET /api/health</code>, <code>GET /api/config</code>, <code>GET /api/evidence</code>, <code>POST /api/preflight</code>, the opt-in <code>POST /api/preflight/live</code>, <code>POST /api/preflight/draft</code> (Simple Mode unsigned-draft assessment — its result cannot express an approval), and the opt-in <code>GET /api/receipt</code> (Receipt Inspector). CLI commands: <code>preflight</code>, <code>sign</code>, <code>submit</code>, <code>receipt</code>.</p>

<h2 id="stateless-by-design">Stateless by design</h2>
<p>RAKSA persists no preflight history, counters, or time series. Every evaluation is returned to the caller and forgotten. The Analytics page therefore shows only recorded evidence that already exists in repository evidence files, clearly separated into offline/live preflight decisions and externally executed on-chain transactions.</p>
<p><a href="#/docs/quick-start">Next: Quick start</a></p>
`,
  },

  {
    slug: 'quick-start',
    title: 'Quick start',
    group: 'Getting started',
    summary: 'Build the package, run the test suite, start the local console, and evaluate your first signed envelope.',
    body: `
<h2 id="requirements">Requirements</h2>
<ul>
<li>Node.js 20 or newer (the suite is exercised on Node 24).</li>
<li>Dependencies declared in <code>package.json</code>: <code>viem ^2.0.0</code> at runtime; <code>typescript ^5.3.0</code> and <code>@types/node ^20.0.0</code> for development.</li>
<li>The console is a local, single-user tool. It binds to loopback and has no authentication.</li>
</ul>

<h2 id="build-and-test">Build, lint and test</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm install        # install declared dependencies from the lockfile
npm run build      # tsc -> dist/
npm run lint       # tsc --noEmit
npm test           # node --test suite
</code></pre></div>
<p><code>npm run build</code> compiles <code>src/</code> into <code>dist/</code>. The web server runs from <code>dist/web/server.js</code>; static assets are served directly from <code>public/</code>.</p>

<h2 id="run-console">Run the console</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm run build
node dist/web/server.js
</code></pre></div>
<p>Open <code>http://127.0.0.1:4173</code>. Defaults:</p>
<ul>
<li>Bind host: <code>127.0.0.1</code> (loopback only).</li>
<li>Port: <code>4173</code>, overridable with <code>RAKSA_PORT</code>.</li>
<li>Live preflight: <strong>disabled</strong> until the operator starts the process with <code>RAKSA_LIVE_PREFLIGHT=1</code>.</li>
</ul>
<div class="code-block"><div class="code-head"><span>bash — enable opt-in live preflight</span></div><pre><code>RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js
</code></pre></div>
<div class="code-block"><div class="code-head"><span>powershell — same, on Windows</span></div><pre><code>$env:RAKSA_LIVE_PREFLIGHT = "1"
node dist/web/server.js
</code></pre></div>
<p>Confirm the running build at any time with <code>GET /api/health</code> and <code>GET /api/config</code>. The health check reports the local Node process only; <code>networkObserved</code> is always <code>false</code>.</p>

<h2 id="first-preflight">Your first preflight</h2>
<ol>
<li>Open <a href="#/preflight">Preflight Check</a>.</li>
<li>Select the <code>standard</code> policy preset and the <code>atlantic</code> chain profile.</li>
<li>Paste a signed <code>0x53</code> envelope, or press <strong>Load run(1) example</strong> to use the recorded example envelope.</li>
<li>Keep mode on <strong>Offline</strong> and run the preflight. Offline mode performs no network I/O and returns the SDK display state, verification evidence and policy evidence.</li>
<li>If the server was started with <code>RAKSA_LIVE_PREFLIGHT=1</code>, switch to <strong>Live (read-only chain read)</strong> and run again. The request includes <code>sponsorRole: "challenge"</code>, the only role whose read path is implemented.</li>
<li>Inspect the ordered checks, observations, guarantees and raw JSON. Use <strong>Export JSON</strong> to save the request metadata and the exact API response from your browser.</li>
</ol>
<p>The same offline request from a shell:</p>
<div class="code-block"><div class="code-head"><span>bash — offline preflight</span></div><pre><code>curl -sS -X POST http://127.0.0.1:4173/api/preflight \\
  -H 'Content-Type: application/json' \\
  -d '{"envelope":"0x&lt;hex&gt;","policyPresetId":"standard","chainProfileId":"atlantic"}'
</code></pre></div>
<p>Accepted members are exactly <code>envelope</code>, <code>policyPresetId</code> and <code>chainProfileId</code>. The live endpoint adds <code>sponsorRole</code>. Sending any other member (for example <code>sender</code>, <code>verdict</code>, or <code>transactionHash</code>) is refused with <code>400 REFUSED_MEMBER</code>.</p>

<h2 id="first-cli">CLI at a glance</h2>
<p>The CLI is invoked from the built output — <code>package.json</code> does not declare a global binary:</p>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code># Live, read-only decision against chain state (requires a PolicySet JSON file)
node dist/application/preflight/cli.js preflight --envelope 0x&lt;hex&gt; --policy &lt;policy.json&gt;

# Offline signing with a challenge wallet key from the process environment (never broadcasts)
node dist/application/preflight/cli.js sign --role A --to 0x&lt;address&gt; --data 0x&lt;hex&gt; --gas-limit &lt;n&gt; --max-fee-per-gas &lt;wei&gt;

# Broadcast already-signed bytes — requires the explicit --broadcast flag; never signs
node dist/application/preflight/cli.js submit --payload 0x&lt;hex&gt; --broadcast

# Read-only receipt lookup for an already-included transaction
node dist/application/preflight/cli.js receipt --tx-hash 0x&lt;hash&gt;
</code></pre></div>
<p>See <a href="#/docs/cli-usage">CLI usage</a> for every option, exit code and guard.</p>

<h2 id="examples">Runnable offline examples</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm run build
node examples/basic-preflight/index.mjs
node examples/custom-policy/index.mjs
</code></pre></div>
<p><code>examples/basic-preflight</code> verifies an envelope offline and shows the pipeline returning <code>INCONCLUSIVE</code> (<code>SNAPSHOT_UNAVAILABLE</code>) when no chain transport is supplied. <code>examples/custom-policy</code> shows a policy rejection decided locally with zero RPC calls.</p>

<h2 id="next-steps">Next steps</h2>
<ul>
<li><a href="#/docs/preflight-workflow">Preflight workflow</a> — the ordered 12-check pipeline and how the outcome is decided.</li>
<li><a href="#/docs/offline-vs-live">Offline vs live preflight</a> — what each endpoint can and cannot verify.</li>
<li><a href="#/docs/api-reference">API reference</a> — every endpoint and response shape.</li>
</ul>
`,
  },

  {
    slug: 'installation',
    title: 'Installation & setup',
    group: 'Getting started',
    summary: 'Package layout, exports map, environment variables and repository structure for raksa@0.1.0.',
    body: `
<h2 id="package">Package identity</h2>
<dl class="kv">
<dt>Name / version</dt><dd><code>raksa@0.1.0</code></dd>
<dt>License</dt><dd>See the <code>LICENSE</code> file — license status not yet determined by the project owner (no license is granted by this documentation)</dd>
<dt>Module system</dt><dd>ESM (<code>"type": "module"</code>), compiled by TypeScript to <code>dist/</code></dd>
<dt>Entry points</dt><dd><code>dist/index.js</code> with types at <code>dist/index.d.ts</code>; subpaths declared in the <code>exports</code> map</dd>
<dt>Runtime dependency</dt><dd><code>viem ^2.0.0</code></dd>
</dl>
<p>This build is consumed from the repository or its compiled output. Documentation here does not claim a public package-registry publication.</p>

<h2 id="setup">Local setup</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm install
npm run build
npm run lint
npm test
</code></pre></div>
<p><code>npm run clean</code> removes <code>dist/</code> using <code>rm -rf</code> (POSIX shells). <code>npm run dev</code> runs <code>tsc --watch</code>.</p>

<h2 id="exports">Exports map</h2>
<p>The <code>exports</code> map is the supported SDK surface. Deep imports outside the map are refused by design.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Specifier</th><th>Types</th><th>Contents</th></tr></thead>
<tbody>
<tr><td><code>raksa</code></td><td><code>dist/index.d.ts</code></td><td>Builders, policy engine, guard helpers, intelligence, protocol types (45 named exports in the root barrel).</td></tr>
<tr><td><code>raksa/preflight</code></td><td><code>dist/application/preflight/index.d.ts</code></td><td>Authoritative unified preflight pipeline, legacy readiness probe, and CLI entry points.</td></tr>
<tr><td><code>raksa/pharos-0x53</code></td><td><code>dist/application/pharos-0x53/index.d.ts</code></td><td>RLP envelope decode, 14-field decode, canonical round-trip, hashing, sender recovery, secure submission boundary.</td></tr>
<tr><td><code>raksa/native-sponsored</code></td><td><code>dist/application/native-sponsored-transaction/index.d.ts</code></td><td>Protocol types, static validation, serialization, digests, recovery, local signing/assembly.</td></tr>
<tr><td><code>raksa/challenge-wallets</code></td><td><code>dist/application/challenge-wallets/index.d.ts</code></td><td>Deterministic challenge-wallet derivation utilities.</td></tr>
<tr><td><code>raksa/package.json</code></td><td>—</td><td>Package metadata.</td></tr>
</tbody></table></div>

<div class="notice notice-warn"><div><strong>Deprecated: the Phase 2A codec in the root barrel.</strong> <code>raksa</code> still exports <code>SponsoredTransactionBuilder</code>, <code>encodeSignedSponsoredTransaction</code>, <code>decodeSponsoredTransaction</code>, <code>calculateSponsoredTransactionHash</code>, <code>validateSponsoredTransaction</code> and <code>createSponsoredTransactionBuilder</code>. They are <strong>not canonical</strong>: the encoder concatenates hex fields with no RLP framing, the decoder ignores the payload and returns a placeholder, and the hash is not <code>keccak256(TX_TYPE ‖ rlp(14 fields))</code>. They are kept only so existing imports keep compiling, and they are not repaired. Build and encode with <code>raksa/native-sponsored</code>; decode, verify, hash and recover a sender with <code>raksa/pharos-0x53</code>.</div></div>
<p>The write-capable RPC client <code>dist/application/pharos-client.*</code> is not distributed: it is excluded from the npm tarball by a <code>files</code> negation, together with <code>dist/application/middleware.*</code> (its only production importer) and all compiled <code>*.test.*</code> artefacts. They remain in the repository so the test suite can run; only distribution is narrowed. The only write-capable module in the published package is the explicit <code>RpcSubmissionTransport</code>: no read-only entry point reaches it, and the CLI constructs it only after the <code>--broadcast</code> gate.</p>
<p><strong>Type change: <code>averageFee</code> is <code>bigint | 'UNKNOWN'</code>.</strong> <code>IntelligenceMetric.averageFee</code>, <code>SponsorMonitor.getAverageFee()</code> and <code>IntelligenceSystem.getGlobalMetrics().averageFeePerTransaction</code> report <code>'UNKNOWN'</code> when no fee observation exists; <code>0n</code> is reserved for an observed zero. Narrow on <code>'UNKNOWN'</code> before doing arithmetic.</p>

<h2 id="environment">Environment variables</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Variable</th><th>Used by</th><th>Effect</th></tr></thead>
<tbody>
<tr><td><code>RAKSA_PORT</code></td><td>Web server</td><td>Listening port. Default <code>4173</code>; an invalid value falls back to <code>4173</code>.</td></tr>
<tr><td><code>RAKSA_LIVE_PREFLIGHT</code></td><td>Web server</td><td>Exact value <code>1</code> enables read-only chain reads: <code>POST /api/preflight/live</code>, the live checks in <code>POST /api/preflight/draft</code> (node chain ID, balance, <code>eth_estimateGas</code>), and <code>GET /api/receipt</code>. Any other value or absence leaves the two routes absent (404) and the draft's live checks <code>UNAVAILABLE</code>.</td></tr>
<tr><td><code>RAKSA_ALLOW_REMOTE</code></td><td>Programmatic server start</td><td>Exact value <code>1</code> permits a non-loopback bind host passed to <code>startRaksaServer(port, host)</code>. Not recommended; the build has no authentication.</td></tr>
<tr><td><code>PHAROS_RPC_URL</code></td><td>CLI preflight/RPC helpers</td><td>Optional RPC endpoint override in CLI code that reads it; the web server's live transport uses the configured Atlantic endpoint. CLI commands also accept <code>--rpc-url</code>.</td></tr>
</tbody></table></div>

<h2 id="secrets">Secrets and .env</h2>
<div class="notice notice-warn"><div><strong>Key material is never part of the web application.</strong> The repository's <code>.env</code> holds local challenge wallet material used by separate CLI signing workflows. It is git-ignored, is never served by the web server (static files are resolved only inside <code>public/</code>), and must never be copied into frontend code, documentation, logs, screenshots, or commits. This guide does not reproduce its contents.</div></div>
<p>The web API has no key-loading path. <code>sign</code> reads challenge wallet material from the process environment; <code>submit</code> never signs; preflight endpoints never sign or broadcast.</p>

<h2 id="layout">Repository layout</h2>
<div class="code-block"><div class="code-head"><span>text</span></div><pre><code>src/
  index.ts                    root SDK barrel
  index.test.ts               test entry that side-loads the remaining suites
  transaction-builder.ts      legacy Phase 2A codec (NON-CANONICAL, deprecated)
  policy.ts, guard.ts, lens.ts, intelligence.ts, types.ts, network.ts
  application/
    preflight/                unified.ts (authoritative pipeline), cli.ts, legacy probe
    pharos-0x53/              inbound 0x53 adapter and secure submission boundary
    native-sponsored-transaction/  protocol, encoding, signing, recovery
    challenge-sponsor-reader.ts    read-only sponsor state reads
    read-only-rpc.ts          read-method allowlist and read-only transport
  web/                        HTTP server, config, validation, evidence, server tests
public/                       static console (index.html, styles.css, app.js, docs-content.js, recorded-examples.js)
examples/                     runnable offline examples
evidence/                     recorded signed envelopes and preflight outputs
docs/                         developer documentation sources
reports/                      audit and phase working documents (git-ignored)
</code></pre></div>

<h2 id="verifying">Verify the installation</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm run build
node dist/web/server.js
# in another shell:
curl -sS http://127.0.0.1:4173/api/health
</code></pre></div>
<p>A healthy local process answers <code>{"status":"ok","service":"raksa-web","scope":"local-process-only","networkObserved":false,"sdkLoaded":true,...}</code> with an <code>uptimeSeconds</code> value. It says nothing about Pharos Atlantic network health.</p>
`,
  },

  /* ══════════════════════════════════════════════════════════════════════
   * GUIDES
   * ══════════════════════════════════════════════════════════════════════ */
  {
    slug: 'sdk-usage',
    title: 'SDK usage',
    group: 'Guides',
    summary: 'Verify an envelope offline, run the authoritative preflight, author PolicySets, and branch on outcomes.',
    body: `
<p>The SDK is the source of every verdict. The HTTP API and the CLI both delegate to it; neither re-implements a check.</p>

<h2 id="verify-envelope">Verify an envelope offline</h2>
<p>Sender recovery needs no network. Identity comes from the signature, never from a caller-supplied address.</p>
<div class="code-block"><div class="code-head"><span>js</span></div><pre><code>import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';

const verification = await verifySenderFromEnvelope(signedEnvelopeHex);

if (verification.status !== 'VERIFIED') {
  // INVALID or INDETERMINATE: do not proceed.
  console.error(verification.status, verification.code, verification.reason);
} else {
  console.log('sender', verification.sender);
  console.log('hash  ', verification.transactionHash);
}
</code></pre></div>

<h2 id="authoritative-preflight">Run the authoritative preflight</h2>
<p><code>runUnifiedPreflight</code> from <code>raksa/preflight</code> is the only entry point that can produce <code>APPROVED</code>. It requires a read-only transport that the caller supplies; the package ships none for the SDK call. Without a transport the pipeline returns <code>INCONCLUSIVE</code> with reasonCode <code>SNAPSHOT_UNAVAILABLE</code>.</p>
<div class="code-block"><div class="code-head"><span>js</span></div><pre><code>import { runUnifiedPreflight } from 'raksa/preflight';

const result = await runUnifiedPreflight({
  envelope: signedEnvelopeHex,
  policy,              // a PolicySet, see below
  chainId: 688689n,    // the chain you believe you are talking to
  rpc,                 // your read-only transport implementing EthCallRpc
  sponsorRole: 'challenge',
});

switch (result.outcome) {
  case 'APPROVED':
    // Every mandatory check ran and passed against one pinned snapshot.
    // Approval is still not inclusion: nothing was signed or broadcast.
    break;
  case 'REJECTED':
    // Definitive: read result.reasonCode and the failing check.
    break;
  case 'INCONCLUSIVE':
    // Could not decide. Retry later or supply the missing capability.
    // Do NOT treat this as a refusal and do NOT promote it to approval.
    break;
}
</code></pre></div>

<h2 id="policies">Authoring a PolicySet</h2>
<p>A <code>PolicySet</code> has an <code>id</code>, <code>name</code>, <code>evaluationMode</code> (<code>'ALL'</code> or <code>'ANY'</code>) and a list of rules. A rule carries an <code>id</code>, <code>description</code>, <code>enforcementLayer</code> (<code>'ONCHAIN'</code> or <code>'OFFCHAIN'</code>), <code>isMandatory</code>, <code>type</code>, and the type-specific value below. Rules are mandatory by default in the shipped presets; an advisory rule does not block approval.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Rule type</th><th>Value fields</th><th>Checks</th></tr></thead>
<tbody>
<tr><td><code>GAS_LIMIT</code></td><td><code>maxGasLimit</code> (bigint)</td><td>Transaction gas limit does not exceed the ceiling.</td></tr>
<tr><td><code>VALUE_LIMIT</code></td><td><code>maxValue</code> (bigint, wei)</td><td>Transaction value does not exceed the ceiling.</td></tr>
<tr><td><code>TARGET_ALLOWLIST</code></td><td><code>allowedTargets</code> (address array)</td><td>Callee <code>to</code> is allowlisted. Undecidable for contract creation (no target).</td></tr>
<tr><td><code>SENDER_ALLOWLIST</code></td><td><code>allowedSenders</code> (address array)</td><td>Recovered sender is allowlisted. The policy engine receives the sender verified from the envelope.</td></tr>
<tr><td><code>FUNCTION_SELECTOR</code></td><td><code>allowedSelectors</code> (hex array)</td><td>Calldata selector is allowlisted.</td></tr>
<tr><td><code>QUOTA</code></td><td><code>maxSpendPerWallet</code> (bigint, wei), optional <code>windowDuration</code> (seconds)</td><td>Per-wallet spend ceiling.</td></tr>
<tr><td><code>AUTHORIZATION</code></td><td><code>requireSignature</code> (boolean), optional <code>nonceBased</code> (boolean)</td><td>Authorization requirement.</td></tr>
</tbody></table></div>
<div class="code-block"><div class="code-head"><span>js — minimal PolicySet</span></div><pre><code>const policy = {
  id: 'example-policy',
  name: 'Example: cap gas at 21,000',
  evaluationMode: 'ALL',
  rules: [
    {
      id: 'gas-ceiling',
      description: 'Only plain-transfer gas budgets are sponsored',
      enforcementLayer: 'ONCHAIN',
      isMandatory: true,
      type: 'GAS_LIMIT',
      maxGasLimit: 21000n,
      violationMessage: 'Gas limit exceeds 21,000.',
    },
  ],
};
</code></pre></div>
<p>An indeterminate mandatory rule makes the policy <code>POLICY_INDETERMINATE</code> (conclusive <code>false</code>, passed <code>false</code>), never approved. The shipped web presets are described in <a href="#/docs/policy-presets">Policy presets</a>.</p>

<h2 id="reading-results">Reading a result</h2>
<ul>
<li>Branch on <code>outcome</code> first and <code>reasonCode</code> second. Neither is free text.</li>
<li><code>checks</code> is ordered and never reordered. A check that was never reached is absent — there is no synthetic <code>SKIPPED</code> entry.</li>
<li><code>PAYER_AUTHORIZATION</code> succeeds either as <code>PASS</code> (65-byte EOA authorization recovered to the named payer) or <code>DELEGATED</code> (contract payer, delegated to the sponsor's own preview check). Delegation is not a pass; it is satisfied only when <code>SPONSOR_PREVIEW</code> also passes.</li>
<li><code>SENDER_ACTIVATION</code> is non-mandatory and <code>UNAVAILABLE</code> in the current engine; it does not block approval.</li>
<li><code>guarantees</code> is always explicit: <code>signed:false</code>, <code>broadcast:false</code>, <code>willPayInvoked:false</code>, <code>guaranteesInclusion:false</code>, <code>stateMayChangeAfterPreflight:true</code>.</li>
</ul>

<h2 id="web-api">Using the web console API instead</h2>
<p>If your integration is written in a browser or another language, call the local HTTP API: <code>POST /api/preflight</code> for offline evaluation and, when enabled, <code>POST /api/preflight/live</code> for the read-only chain read. See <a href="#/docs/api-reference">API reference</a> and <a href="#/docs/integration-examples">Integration examples</a>.</p>

<h2 id="examples">Runnable examples</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm run build
node examples/basic-preflight/index.mjs
node examples/custom-policy/index.mjs
</code></pre></div>
<p><code>basic-preflight</code> proves that identity comes from bytes and that no transport means no approval. <code>custom-policy</code> proves that a policy violation is a definitive <code>REJECTED</code> decided locally with zero RPC calls.</p>
`,
  },

  {
    slug: 'cli-usage',
    title: 'CLI usage',
    group: 'Guides',
    summary: 'The four subcommands — preflight, sign, submit, receipt — their options, exit codes, and safety gates.',
    body: `
<p>The CLI is a thin argument parser and renderer around <code>runUnifiedPreflight</code> and the signer. It contains no decision logic.</p>
<p>Invocation (after <code>npm run build</code>):</p>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>node dist/application/preflight/cli.js &lt;command&gt; [options]
</code></pre></div>
<p><code>package.json</code> declares no <code>bin</code> entry, so there is no globally installed <code>raksa</code> command documented here. Use the built path above.</p>

<h2 id="commands">Commands</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Command</th><th>Network?</th><th>Can change state?</th><th>Purpose</th></tr></thead>
<tbody>
<tr><td><code>preflight</code></td><td>Yes — read-only chain reads</td><td>No</td><td>Verify a signed <code>0x53</code> envelope and decide <code>APPROVED</code> / <code>REJECTED</code> / <code>INCONCLUSIVE</code> using live chain state and a caller-supplied PolicySet file.</td></tr>
<tr><td><code>sign</code></td><td>No — offline</td><td>No broadcast</td><td>Sign a transaction with a challenge wallet key from the process environment and print the canonical <code>0x53</code> bytes.</td></tr>
<tr><td><code>submit</code></td><td>Yes — the only write path</td><td>Only with <code>--broadcast</code></td><td>Broadcast already-signed bytes. Never signs.</td></tr>
<tr><td><code>receipt</code></td><td>Yes — read-only</td><td>No</td><td>Look up the receipt of an already-included transaction.</td></tr>
</tbody></table></div>
<div class="notice notice-warn"><div><strong>Signing and broadcasting are separate, separately authorized actions.</strong> <code>preflight</code> and <code>sign</code> cannot sign-and-broadcast in one step, and <code>submit</code> cannot sign. Nothing in the web console or HTTP API invokes <code>sign</code> or <code>submit</code>.</div></div>

<h2 id="preflight">preflight</h2>
<p>Runs the authoritative unified pipeline against live chain state. Read-only: no signing, no broadcast.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Option</th><th>Required</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>--envelope &lt;hex&gt;</code></td><td>Yes</td><td>Signed <code>0x53</code> envelope.</td></tr>
<tr><td><code>--policy &lt;path&gt;</code></td><td>Yes</td><td>PolicySet JSON file. The verdict applies the caller's policy to the verified bytes. A missing or invalid file is a usage error (exit 3), not a decision.</td></tr>
<tr><td><code>--sponsor-role &lt;role&gt;</code></td><td>No</td><td><code>faucet</code> | <code>challenge</code> | <code>targeted</code>; default <code>challenge</code>.</td></tr>
<tr><td><code>--sponsor &lt;address&gt;</code></td><td>No</td><td>Explicit sponsor address, checked against the role. An address that does not match the role is refused (<code>SPONSOR_ROLE_INVALID</code>), never substituted.</td></tr>
<tr><td><code>--rpc-url &lt;url&gt;</code></td><td>No</td><td>Defaults to the configured Atlantic endpoint <code>https://atlantic.dplabs-internal.com</code>.</td></tr>
<tr><td><code>--safety-margin-bps &lt;n&gt;</code></td><td>No</td><td>Optional gas safety margin in basis points; default <code>2000</code> (20%, the documented sizing rule). Pass <code>0</code> to disable it explicitly.</td></tr>
<tr><td><code>--json</code></td><td>No</td><td>Emit machine-readable JSON.</td></tr>
</tbody></table></div>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>node dist/application/preflight/cli.js preflight \\
  --envelope 0x&lt;hex&gt; \\
  --policy ./policy.json \\
  --sponsor-role challenge \\
  --json
</code></pre></div>

<h2 id="sign">sign</h2>
<p>Offline. Produces canonical signed <code>0x53</code> bytes from transaction fields using a challenge wallet key read from the process environment. It issues no request and never broadcasts. Never pass key material as a command-line argument, and never expose challenge keys to a browser.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Option</th><th>Required</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>--role &lt;A|B|C&gt;</code></td><td>Yes</td><td>Which challenge wallet signs.</td></tr>
<tr><td><code>--to &lt;address&gt;</code></td><td>Yes</td><td>Callee.</td></tr>
<tr><td><code>--data &lt;hex&gt;</code></td><td>Yes</td><td>Call data.</td></tr>
<tr><td><code>--gas-limit &lt;n&gt;</code></td><td>Yes</td><td>Gas limit.</td></tr>
<tr><td><code>--max-fee-per-gas &lt;n&gt;</code></td><td>Yes</td><td>maxFeePerGas in wei.</td></tr>
<tr><td><code>--nonce &lt;n&gt;</code></td><td>No</td><td>Sender nonce; default <code>0</code>.</td></tr>
<tr><td><code>--value &lt;n&gt;</code></td><td>No</td><td>Call value in wei; default <code>0</code>.</td></tr>
<tr><td><code>--priority-fee &lt;n&gt;</code></td><td>No</td><td>maxPriorityFeePerGas in wei; default <code>0</code>.</td></tr>
<tr><td><code>--payer &lt;address&gt;</code></td><td>No</td><td>Sponsor contract address; defaults to the role's configured address.</td></tr>
<tr><td><code>--payer-kind &lt;contract|eoa&gt;</code></td><td>No</td><td>Default <code>contract</code>.</td></tr>
<tr><td><code>--json</code></td><td>No</td><td>Emit machine-readable JSON.</td></tr>
</tbody></table></div>

<h2 id="submit">submit</h2>
<p>The only write path in the project, gated by the subcommand name, the presence of already-signed bytes, and an explicit <code>--broadcast</code> flag.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Option</th><th>Required</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>--payload &lt;hex&gt;</code> or <code>--payload-file &lt;path&gt;</code></td><td>Yes (one of)</td><td>Already-signed <code>0x53</code> bytes.</td></tr>
<tr><td><code>--broadcast</code></td><td>Yes, to actually send</td><td>Explicit confirmation. Without it, <code>submit</code> prints what it would send, states that nothing was broadcast, and exits 0 having sent nothing.</td></tr>
<tr><td><code>--rpc-url &lt;url&gt;</code></td><td>No</td><td>Defaults to the configured Atlantic endpoint.</td></tr>
<tr><td><code>--json</code></td><td>No</td><td>Emit machine-readable JSON.</td></tr>
</tbody></table></div>
<div class="notice notice-warn"><div><strong>Do not run <code>submit --broadcast</code> unless you intend to broadcast a real transaction.</strong> It sends the supplied bytes to the RPC endpoint. The web console never invokes this command, and this documentation does not provide a signed payload to broadcast.</div></div>

<h2 id="receipt">receipt</h2>
<p>Read-only lookup of an already-included transaction. It cannot cause inclusion. A null receipt means the transaction is pending or was never sent — never "failed".</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Option</th><th>Required</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>--tx-hash &lt;hash&gt;</code></td><td>Yes</td><td>The transaction hash to look up.</td></tr>
<tr><td><code>--rpc-url &lt;url&gt;</code></td><td>No</td><td>Defaults to the configured Atlantic endpoint.</td></tr>
<tr><td><code>--json</code></td><td>No</td><td>Emit machine-readable JSON.</td></tr>
</tbody></table></div>

<h2 id="exit-codes">Exit codes</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Code</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>0</code></td><td><code>APPROVED</code> / success / submit refused for missing <code>--broadcast</code> (nothing sent).</td></tr>
<tr><td><code>1</code></td><td><code>REJECTED</code> — a definitive negative.</td></tr>
<tr><td><code>2</code></td><td><code>INCONCLUSIVE</code> — no reliable decision could be established.</td></tr>
<tr><td><code>3</code></td><td>Usage or configuration error; nothing was read or sent.</td></tr>
<tr><td><code>4</code></td><td>Submission refused or failed; never conflated with a decision.</td></tr>
</tbody></table></div>
<p><code>REJECTED</code> and <code>INCONCLUSIVE</code> have different codes on purpose: a policy "no" and an unavailable endpoint must not look identical to a script.</p>

<h2 id="json-output">Machine-readable output</h2>
<p>Pass <code>--json</code> to any subcommand to emit JSON instead of formatted text. Branch on the result fields (<code>outcome</code>, <code>reasonCode</code>, <code>checks</code>) or the process exit code.</p>

<h2 id="legacy-probe">Legacy readiness probe</h2>
<p>An older invocation style, <code>cli.js --sender &lt;address&gt; --to ... --data ...</code>, still exists for compatibility. It calls the demoted sponsor-readiness probe, describes an unsigned transaction with a caller-supplied sender, and can never return <code>APPROVED</code> (its best possible answer is <code>INCONCLUSIVE</code> / <code>SPONSOR_READY_UNVERIFIED</code>). Use the <code>preflight</code> subcommand for a real decision.</p>
`,
  },

  {
    slug: 'preflight-workflow',
    title: 'Preflight workflow',
    group: 'Guides',
    summary: 'Inputs, the ordered 12-check pipeline, statuses, the decision rule, and what a result does and does not guarantee.',
    body: `
<h2 id="inputs">Inputs</h2>
<ul>
<li><strong>The signed <code>0x53</code> envelope</strong> is the only primary input. Sender, transaction hash, payer and digest are derived from these bytes.</li>
<li><strong><code>policyPresetId</code></strong> selects one server-owned preset by identifier. A caller cannot supply a policy object in the web API.</li>
<li><strong><code>chainProfileId</code></strong> selects one server-owned chain profile by identifier. A caller cannot supply a chain ID.</li>
<li><strong><code>sponsorRole</code></strong> is required on the live endpoint and must be a role identifier (<code>faucet</code>, <code>challenge</code>, <code>targeted</code>) — never an address. Only <code>challenge</code> has a read path in this build.</li>
</ul>
<p>Members such as <code>sender</code>, <code>verifiedSender</code>, <code>transactionHash</code>, <code>hash</code>, <code>digest</code>, <code>verdict</code>, <code>approved</code>, <code>policy</code>, <code>chainId</code>, <code>transaction</code>, <code>payload</code>, <code>transport</code>, <code>hooks</code>, <code>evaluate</code> and <code>adapt</code> are refused with <code>400 REFUSED_MEMBER</code>. Any other unexpected member is refused with <code>UNKNOWN_MEMBER</code>.</p>

<h2 id="pipeline">The ordered 12-check pipeline (live)</h2>
<p><code>checks</code> is returned in execution order and never reordered. The pipeline stops at the check that decides the outcome, so an approval result contains all 12 entries while a refusal or inconclusive result may contain fewer.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>#</th><th>Check</th><th>Mandatory</th><th>What it verifies</th></tr></thead>
<tbody>
<tr><td>1</td><td><code>ENVELOPE_DECODE</code></td><td>Yes</td><td>RLP framing, transaction type <code>0x53</code>, 14-field decode, canonical encoding round-trip, well-formed signature scalars and structural validity.</td></tr>
<tr><td>2</td><td><code>SENDER_SIGNATURE</code></td><td>Yes</td><td>Recovers the sender from the signed bytes and verifies the sender signature. A recovered address is reported only when verification succeeded.</td></tr>
<tr><td>3</td><td><code>PAYER_AUTHORIZATION</code></td><td>Yes</td><td>Verifies that the named payer authorized these bytes. A 65-byte EOA signature that recovers to the payer is <code>PASS</code>; a contract payer (including empty <code>payerData</code>) is <code>DELEGATED</code> to the sponsor's own preview check; malformed authorization is not a pass.</td></tr>
<tr><td>4</td><td><code>POLICY</code></td><td>Yes</td><td>Evaluates the server-owned preset's rules against the verified transaction. Every mandatory rule must pass; an undecidable mandatory rule is indeterminate, never a pass.</td></tr>
<tr><td>5</td><td><code>CHAIN_IDENTITY</code></td><td>Yes</td><td>The envelope's chain ID matches the selected chain profile.</td></tr>
<tr><td>6</td><td><code>SPONSOR_ROLE</code></td><td>Yes</td><td>The requested role resolves to a sponsor address in the canonical role table and has a read path in this pipeline. A mismatched supplied sponsor address is a definitive refusal.</td></tr>
<tr><td>7</td><td><code>SNAPSHOT</code></td><td>Yes</td><td>Pins one consistent block (number, hash, atomic flag) so later reads describe the same state. Failure to pin yields <code>INCONCLUSIVE</code> / <code>SNAPSHOT_UNAVAILABLE</code>.</td></tr>
<tr><td>8</td><td><code>SPONSOR_STATE</code></td><td>Yes</td><td>Reads pause state, allowed target, allowed selector, per-transaction gas ceiling, vault status (locked balance and on-chain max gas price), sender grant flag and remaining per-sender budget. Paused, an over-cap fee or a definitive refusal is <code>REJECTED</code>; unreadable state is <code>INCONCLUSIVE</code>.</td></tr>
<tr><td>9</td><td><code>SENDER_ACTIVATION</code></td><td>No</td><td>Informational. The current engine always returns <code>UNAVAILABLE</code> here; it is non-mandatory and never blocks approval.</td></tr>
<tr><td>10</td><td><code>GAS</code></td><td>Yes</td><td>Estimates gas for the exact call at the pinned block and compares it with the requested gas limit plus the safety margin (default 2,000 bps = 20%). An estimate at or below the limit is <code>PASS</code>; a verified shortfall is <code>FAIL</code>; a reverted or unobtainable estimate is <code>UNAVAILABLE</code> / <code>GAS_UNVERIFIABLE</code>. An oversized limit is additionally flagged as a <em>RAKSA internal</em> gas-limit bloat warning (<code>gasLimitBloat</code>) that never changes the verdict and is not a Pharos protocol limit.</td></tr>
<tr><td>11</td><td><code>TARGET_SIMULATION</code></td><td>Yes</td><td>Simulates the exact signed call at the pinned block with <code>eth_call</code>. A revert is a definitive <code>SIMULATION_REVERTED</code> and the node's revert payload is decoded into an understandable reason (<code>Error(string)</code> message, <code>Panic(uint256)</code> code, or a known custom-error selector such as <code>ZeroInput()</code>); an unrecognised selector is reported as <code>UNRECOGNISED_CUSTOM_ERROR</code>, never guessed. A successful simulation records return data and does not prove inclusion, execution, or success.</td></tr>
<tr><td>12</td><td><code>SPONSOR_PREVIEW</code></td><td>Yes</td><td>Reads the sponsor's own view preview (<code>checkPayment</code>) at the pinned block. This is the authoritative per-call answer and satisfies a <code>DELEGATED</code> payer-authorization check. <code>willPay</code> is never called.</td></tr>
</tbody></table></div>

<h2 id="statuses">Check statuses</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Status</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>PASS</code></td><td>The check ran and the condition holds.</td></tr>
<tr><td><code>FAIL</code></td><td>The check ran and the condition is definitively violated.</td></tr>
<tr><td><code>UNAVAILABLE</code></td><td>The check could not be performed (unsupported, unreadable, transport failure, malformed response).</td></tr>
<tr><td><code>DELEGATED</code></td><td>The condition is enforced on-chain and is satisfied only when the named on-chain check also passes.</td></tr>
</tbody></table></div>
<p>A check that was never reached is simply absent from <code>checks</code>. There is no <code>SKIPPED</code> status, because a synthetic skip would imply a decision that was never attempted.</p>

<h2 id="decision-rule">How the outcome is decided</h2>
<ul>
<li><strong><code>APPROVED</code></strong> — every mandatory check ran and passed against one consistent snapshot. The only reason code is <code>ALL_CHECKS_PASSED</code>, and it is the only code that maps to approval. A <code>DELEGATED</code> payer check is satisfied only because <code>SPONSOR_PREVIEW</code> passed.</li>
<li><strong><code>REJECTED</code></strong> — a mandatory condition was verified to fail for these exact bytes (for example <code>POLICY_REJECTED</code>, <code>SPONSOR_DECLINED</code>, <code>SIMULATION_REVERTED</code>).</li>
<li><strong><code>INCONCLUSIVE</code></strong> — a mandatory condition could not be evaluated (for example <code>GAS_UNVERIFIABLE</code>, <code>SPONSOR_STATE_UNAVAILABLE</code>, <code>SNAPSHOT_UNAVAILABLE</code>). Eleven passing checks never offset one unavailable mandatory check.</li>
</ul>

<h2 id="in-console">The workflow in the console</h2>
<ol>
<li>Open <a href="#/preflight">Preflight Check</a>. Load the recorded <code>run(1)</code> or <code>run(0)</code> example, or paste your own envelope.</li>
<li>Choose a policy preset and chain profile from the options reported by <code>GET /api/config</code>.</li>
<li>Choose <strong>Offline</strong> (no network I/O) or <strong>Live</strong> (only selectable when the server reports live preflight enabled).</li>
<li>Run the evaluation. The console sends only the accepted request members and renders the returned result verbatim.</li>
<li>Inspect the decision banner, reason code, ordered checks, pinned-block observations (live) or verification/policy evidence (offline), and the guarantees table.</li>
<li>Copy the raw JSON or use <strong>Export JSON</strong> to save the request metadata, the envelope you submitted, and the exact response. The export happens entirely in the browser.</li>
</ol>

<h2 id="offline-result">What offline returns</h2>
<p>Offline evaluation has no chain transport, so it cannot produce the 12-check live result. <code>POST /api/preflight</code> returns a display-state evaluation with:</p>
<ul>
<li><code>displayState</code> — one of <code>VERIFIED</code>, <code>VERIFICATION_FAILED</code>, <code>INDETERMINATE</code>, <code>POLICY_APPROVED</code>, <code>POLICY_DENIED</code>, <code>POLICY_INDETERMINATE</code>, <code>INVALID_TRANSACTION</code>, <code>INTERNAL_ERROR</code>.</li>
<li><code>sdkOutcome</code> and <code>sdkReason</code> — the SDK's own outcome string and explanation, unmodified.</li>
<li><code>verification</code> — state plus sender, transaction hash, sender digest and decoded transaction fields only when verified; otherwise failure code, stage and reason.</li>
<li><code>policy</code> — state (<code>POLICY_APPROVED</code>, <code>POLICY_DENIED</code>, <code>POLICY_INDETERMINATE</code>, <code>NOT_EVALUATED</code>), passed/conclusive booleans, explanation, per-rule results, verdict source.</li>
<li><code>evaluatedRules</code>, <code>chainProfile</code>, <code>policyPreset</code>, <code>approved</code>, <code>submitted:false</code> and <code>interpretation</code>.</li>
</ul>
<p>Offline display states are not the live <code>APPROVED</code>/<code>REJECTED</code>/<code>INCONCLUSIVE</code> vocabulary; the console renders each vocabulary literally and never relabels one as the other.</p>

<h2 id="guarantees">Guarantees object</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Field</th><th>Value</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>senderSignatureVerified</code></td><td><code>true</code></td><td>A sender signature was verified from the bytes.</td></tr>
<tr><td><code>evidenceBoundToTransaction</code></td><td><code>true</code></td><td>Evidence is bound to the exact bytes evaluated.</td></tr>
<tr><td><code>signed</code></td><td><code>false</code></td><td>Preflight signed nothing.</td></tr>
<tr><td><code>broadcast</code></td><td><code>false</code></td><td>Preflight broadcast nothing.</td></tr>
<tr><td><code>willPayInvoked</code></td><td><code>false</code></td><td>The sponsor's <code>willPay</code> write function was never called.</td></tr>
<tr><td><code>guaranteesInclusion</code></td><td><code>false</code></td><td>Approval does not guarantee inclusion, execution, or success on chain.</td></tr>
<tr><td><code>stateMayChangeAfterPreflight</code></td><td><code>true</code></td><td>Chain and sponsor state can change before any external submission.</td></tr>
</tbody></table></div>

<h2 id="recorded-examples">Recorded example vectors</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Vector</th><th>Call</th><th>Recorded live preflight</th><th>Pinned block</th><th>Notes</th></tr></thead>
<tbody>
<tr><td><code>run(1)</code></td><td>ReferenceApp <code>0xa444f5e9</code> + 1</td><td><code>APPROVED</code> / <code>ALL_CHECKS_PASSED</code></td><td>34,435,842</td><td>12 checks reached; gas <code>SUFFICIENT</code> (estimate 29,022; requested 150,000); simulation <code>SUCCEEDED</code>; <code>broadcast:false</code>.</td></tr>
<tr><td><code>run(0)</code></td><td>ReferenceApp <code>0xa444f5e9</code> + 0</td><td><code>INCONCLUSIVE</code> / <code>GAS_UNVERIFIABLE</code></td><td>34,435,830</td><td>10 checks reached, stopped at <code>GAS</code> (<code>UNAVAILABLE</code>, failure kind <code>REVERT</code>). The same signed bytes were later broadcast externally as Challenge 02 and included at block 34,436,810 with receipt status <code>0x0</code> (reverted). That broadcast is separate from the recorded preflight.</td></tr>
</tbody></table></div>
<p>See <a href="#/studio">Transaction Studio</a> to copy the recorded envelopes and <a href="#/analytics">Analytics</a> for the recorded evidence and external broadcasts.</p>
`,
  },

  {
    slug: 'offline-vs-live',
    title: 'Offline vs live preflight',
    group: 'Guides',
    summary: 'How POST /api/preflight differs from the opt-in read-only POST /api/preflight/live, and how to enable live mode safely.',
    body: `
<h2 id="comparison">Side-by-side comparison</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th></th><th>Offline</th><th>Live</th></tr></thead>
<tbody>
<tr><td>Endpoint</td><td><code>POST /api/preflight</code></td><td><code>POST /api/preflight/live</code> (exists only when enabled)</td></tr>
<tr><td>Default state</td><td>Always available</td><td><strong>Disabled.</strong> Requires <code>RAKSA_LIVE_PREFLIGHT=1</code> at server start</td></tr>
<tr><td>Network I/O</td><td>None</td><td>Read-only RPC calls to the configured Atlantic endpoint</td></tr>
<tr><td>Request members</td><td><code>envelope</code>, <code>policyPresetId</code>, <code>chainProfileId</code></td><td>Same three plus required <code>sponsorRole</code></td></tr>
<tr><td>What runs</td><td>SDK verification from bytes and local policy evaluation</td><td>Authoritative unified pipeline: decode, signature, payer authorization, policy, chain identity, sponsor role, pinned snapshot, sponsor state reads, gas estimate, target simulation, sponsor preview</td></tr>
<tr><td>Result vocabulary</td><td><code>displayState</code> + <code>sdkOutcome</code>, <code>verification</code>, <code>policy</code>, <code>evaluatedRules</code>, <code>approved</code>, <code>submitted:false</code></td><td><code>outcome</code> (<code>APPROVED</code>/<code>REJECTED</code>/<code>INCONCLUSIVE</code>), <code>reasonCode</code>, ordered <code>checks</code>, <code>observations</code>, <code>guarantees</code>, <code>submitted:false</code></td></tr>
<tr><td>When disabled</td><td>—</td><td>Route answers <code>404 NOT_FOUND</code> with the same body as an unknown endpoint; no transport object is constructed</td></tr>
</tbody></table></div>

<h2 id="offline">Offline evaluation</h2>
<p>Offline preflight performs no network I/O. It is the right mode for local envelope sanity checks, sender recovery, policy experiments and CI-style checks where no RPC endpoint should be contacted. It cannot verify sponsor pause state, quotas, gas sufficiency, target simulation or the sponsor preview, and it does not return the 12-check list.</p>
<div class="notice notice-info"><div>An offline <code>POLICY_APPROVED</code> or <code>VERIFIED</code> display state is evidence about the bytes and the local policy only. It is not live chain eligibility.</div></div>

<h2 id="live">Live evaluation (read-only)</h2>
<p>Live preflight runs the same authoritative engine used by the CLI's <code>preflight</code> command and the SDK's <code>runUnifiedPreflight</code>. The only difference from the offline endpoint is that it is given a read-only RPC transport.</p>
<ul>
<li>The transport's method allowlist contains reads only. No key is loaded, nothing is signed, nothing is broadcast, and <code>willPay</code> is never called.</li>
<li>All state reads are bound to one pinned block; <code>snapshotAtomic</code>, <code>blockNumber</code>, <code>blockHash</code> and per-read <code>blockTag</code> record that context.</li>
<li>Only the <code>challenge</code> sponsor role has a read path in this build. Selecting <code>faucet</code> or <code>targeted</code> is accepted as a role identifier by validation but the pipeline answers <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code> (checks stop at <code>SPONSOR_ROLE</code>). The console only enables <code>challenge</code>.</li>
<li>Result <code>submitted</code> is always <code>false</code>.</li>
</ul>

<h2 id="observations">What the live result observes</h2>
<dl class="kv">
<dt><code>observations.blockNumber</code> / <code>blockHash</code> / <code>atomic</code></dt><dd>The pinned snapshot context. <code>observations</code> is <code>null</code> when the pipeline stopped before reading sponsor state.</dd>
<dt><code>observations.sponsor[]</code></dt><dd>Seven typed reads in pipeline order: <code>paused</code>, <code>allowedTarget</code>, <code>allowedSelector</code>, <code>maxGasLimitPerTx</code>, <code>vault</code> (locked wei, max gas price wei, pending exit, exit-ready block), <code>granted</code>, <code>remaining</code>. Each carries <code>state</code>, <code>value</code> (only when verified), <code>verified</code>, <code>blockTag</code>, <code>failureKind</code> and <code>explanation</code>.</dd>
<dt><code>observations.gas</code></dt><dd>Gas assessment: requested limit, estimate, required amount with margin, safety margin in bps, verdict, failure kind, explanation, plus the RAKSA-internal gas-limit bloat warning (<code>gasLimitBloat</code>: <code>NOT_ASSESSED</code> / <code>WITHIN_INTERNAL_THRESHOLD</code> / <code>BLOATED</code>, with <code>gasLimitMultipleBps</code>, <code>bloatThresholdBps</code> and <code>bloatThresholdProvenance: "RAKSA_INTERNAL_POLICY"</code>). The bloat warning never changes the gas verdict and is not a Pharos protocol limit.</dd>
<dt><code>observations.simulation</code></dt><dd>Target simulation assessment: verdict, transaction hash, block tag, return data, failure kind, explanation.</dd>
<dt><code>observations.activation</code></dt><dd>Recorded as status <code>UNKNOWN</code>, <code>authoritative:false</code>, <code>blocking:false</code> in the recorded vectors. Informational only.</dd>
<dt><code>observations.watermark</code></dt><dd>Vault watermark assessment: verdict, blocking, observed locked wei, threshold wei, block tag, explanation. Informational in the recorded vectors (<code>verdict:"UNKNOWN"</code>, <code>blocking:false</code>).</dd>
</dl>

<h2 id="enable-live">Enabling live preflight</h2>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>npm run build
RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js
</code></pre></div>
<div class="code-block"><div class="code-head"><span>powershell</span></div><pre><code>$env:RAKSA_LIVE_PREFLIGHT = "1"
node dist/web/server.js
</code></pre></div>
<p>Confirm at runtime with <code>GET /api/config</code>: <code>livePreflight.enabled</code> is <code>true</code> and <code>livePreflight.endpoint</code> is <code>"/api/preflight/live"</code>. When disabled, <code>enabled</code> is <code>false</code> and <code>endpoint</code> is <code>null</code>; the console disables the Live mode button based on that value.</p>
<div class="code-block"><div class="code-head"><span>bash — live request</span></div><pre><code>curl -sS -X POST http://127.0.0.1:4173/api/preflight/live \\
  -H 'Content-Type: application/json' \\
  -d '{"envelope":"0x&lt;hex&gt;","policyPresetId":"standard","chainProfileId":"atlantic","sponsorRole":"challenge"}'
</code></pre></div>
<p>Live RPC calls can take several seconds and can fail if the configured endpoint is unreachable. A transport failure is not a rejection: the pipeline returns <code>INCONCLUSIVE</code> with a reason such as <code>SNAPSHOT_UNAVAILABLE</code>, <code>SPONSOR_STATE_UNAVAILABLE</code> or <code>SPONSOR_PREVIEW_UNAVAILABLE</code>.</p>

<h2 id="which-mode">Which mode should I use?</h2>
<ul>
<li><strong>Offline</strong> — envelope well-formedness, sender recovery, policy design and any environment where no network request should happen.</li>
<li><strong>Live</strong> — the real preflight question: whether this exact envelope would be sponsored according to a pinned chain snapshot. Requires the operator to opt in and the RPC endpoint to be reachable.</li>
<li><strong>Neither mode</strong> submits, signs, or guarantees inclusion. Submission is a separate, explicitly authorized action outside these endpoints.</li>
</ul>
`,
  },

  {
    slug: 'integration-examples',
    title: 'Integration examples',
    group: 'Guides',
    summary: 'Call the local API from curl or Node, embed the SDK, and understand deployment constraints for this build.',
    body: `
<h2 id="http-offline">HTTP: offline preflight from Node</h2>
<div class="code-block"><div class="code-head"><span>js</span></div><pre><code>const envelope = process.env.RAKSA_ENVELOPE; // your signed 0x53 bytes

const response = await fetch('http://127.0.0.1:4173/api/preflight', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    envelope,
    policyPresetId: 'standard',
    chainProfileId: 'atlantic',
  }),
});

const body = await response.json();

if (!response.ok || body.ok !== true) {
  // Boundary/transport error: body.error and body.message are safe to display.
  throw new Error(body.message ?? 'RAKSA request failed');
}

const result = body.result;
if (result.displayState === 'POLICY_APPROVED' && result.approved === true) {
  console.log('Offline verification and policy passed:', result.verification.transactionHash);
} else {
  console.log('Offline display state:', result.displayState, result.sdkReason);
}
</code></pre></div>
<p>Keep requests limited to <code>envelope</code>, <code>policyPresetId</code> and <code>chainProfileId</code>. Adding a member such as <code>sender</code> or <code>verdict</code> is refused with <code>400 REFUSED_MEMBER</code>.</p>

<h2 id="http-live">HTTP: live preflight with curl</h2>
<p>Start the server with live preflight enabled first: <code>RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js</code>.</p>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>curl -sS -X POST http://127.0.0.1:4173/api/preflight/live \\
  -H 'Content-Type: application/json' \\
  -d '{"envelope":"0x&lt;hex&gt;","policyPresetId":"standard","chainProfileId":"atlantic","sponsorRole":"challenge"}'
</code></pre></div>
<p>A live response is HTTP 200 <code>{ ok: true, result }</code> even when the decision is <code>REJECTED</code> or <code>INCONCLUSIVE</code>. Branch on <code>result.outcome</code>:</p>
<div class="code-block"><div class="code-head"><span>js</span></div><pre><code>if (result.outcome === 'APPROVED' &amp;&amp; result.reasonCode === 'ALL_CHECKS_PASSED') {
  // One pinned snapshot passed every mandatory check.
  // This is not inclusion and not a submission. State may change.
} else if (result.outcome === 'REJECTED') {
  // Definitive refusal for these exact bytes. Do not retry unchanged.
} else {
  // INCONCLUSIVE: could not decide. Retry later or stop. Never treat as approval.
}
</code></pre></div>

<h2 id="sdk-embedding">Embedding the SDK directly</h2>
<p>If you do not need the HTTP surface, import the SDK from the package exports. Sender verification is offline:</p>
<div class="code-block"><div class="code-head"><span>js</span></div><pre><code>import { verifySenderFromEnvelope } from 'raksa/pharos-0x53';

const check = await verifySenderFromEnvelope(signedEnvelopeHex);
if (check.status === 'VERIFIED') {
  console.log(check.sender, check.transactionHash);
}
</code></pre></div>
<p>For a full live decision in-process, call <code>runUnifiedPreflight</code> from <code>raksa/preflight</code> with your own read-only <code>EthCallRpc</code> transport, a <code>PolicySet</code>, a <code>chainId</code> and a <code>sponsorRole</code>. See <a href="#/docs/sdk-usage">SDK usage</a>.</p>

<h2 id="browser-integration">Integrating with the web console</h2>
<ul>
<li>The console is a static single-page application served from the same origin as the API; all routes are hash routes (<code>#/dashboard</code>, <code>#/preflight</code>, <code>#/docs</code>, and so on) and survive refresh.</li>
<li>The server applies a strict Content-Security-Policy: <code>default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'</code>. Keep scripts, styles, and fonts self-hosted; there are no inline scripts, inline style attributes, or external font requests.</li>
<li>Static assets are served only from <code>public/</code> with path traversal refused. <code>GET /</code> serves <code>public/index.html</code>.</li>
<li>The browser never holds keys, never signs, never broadcasts, and exports JSON client-side with a Blob download. The Studio-to-Preflight handoff lives in page memory only; nothing is stored in localStorage or sessionStorage.</li>
</ul>

<h2 id="network-boundary">Network boundary and exposure</h2>
<p>The server binds <code>127.0.0.1</code> by default and refuses non-loopback bind hosts in <code>startRaksaServer(port, host)</code> unless the operator sets <code>RAKSA_ALLOW_REMOTE=1</code>. There is no authentication, user model, or TLS termination in this build. Do not expose it to untrusted networks. The only outbound network traffic the web console can cause is the read-only RPC traffic of an explicitly enabled live preflight request.</p>

<h2 id="deployment-reality">Deployment reality</h2>
<p>This build has no application registry, deployment service, scaling controller, or uptime monitor, and the shell offers no deploy actions. Deploying it means running the built Node process and serving <code>public/</code> through it. <code>GET /api/health</code> reports local process state only (<code>networkObserved:false</code>). For those reasons the <a href="#/deployments">Deployments</a> page is an integration-information center rather than a deployment console.</p>

<h2 id="limits-and-errors">Handling limits and errors</h2>
<ul>
<li>Request bodies are capped at 2 MiB (2,097,152 bytes). Larger bodies receive <code>413</code> with error <code>TOO_LARGE</code>.</li>
<li>Each client is limited to 600 requests per 60-second window (<code>429 RATE_LIMITED</code> with <code>Retry-After</code>); at most 64 requests are processed concurrently (<code>503 SERVER_BUSY</code> with <code>Retry-After</code>).</li>
<li>Validation failures return HTTP 400 with <code>{ ok:false, error, message }</code>; see <a href="#/docs/error-handling">Error handling</a>.</li>
<li>When live preflight is disabled, <code>POST /api/preflight/live</code> returns <code>404 NOT_FOUND</code>. Check <code>GET /api/config</code> (<code>livePreflight.enabled</code>) rather than probing the endpoint.</li>
</ul>
`,
  },

  /* ══════════════════════════════════════════════════════════════════════
   * REFERENCE
   * ══════════════════════════════════════════════════════════════════════ */
  {
    slug: 'policy-presets',
    title: 'Policy presets',
    group: 'Reference',
    summary: 'The four server-owned policy presets, their real configured rule values, and how each is meant to be exercised.',
    body: `
<h2 id="server-owned">Server-owned configuration</h2>
<p>Policy presets are fixed at build time in <code>src/web/config.ts</code>. The HTTP API accepts only a preset identifier (<code>policyPresetId</code>), never a policy object or rule value. A caller selects from a closed menu; it cannot invent a rule, widen a ceiling, or add itself to an allowlist. <code>GET /api/config</code> exposes each preset with its real rule values so the console can show exactly what the server will enforce.</p>
<p>Policy evaluation mode for all four presets is <code>ALL</code>: every mandatory rule must pass. All listed rules are mandatory.</p>

<h2 id="presets">The four presets</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Preset ID</th><th>Label</th><th>Rules (configured values)</th><th>Designed to show</th></tr></thead>
<tbody>
<tr>
<td><code>standard</code></td>
<td>Standard sponsorship</td>
<td><code>value-ceiling</code> — <code>VALUE_LIMIT</code> max 100 PHRS (100 × 10<sup>18</sup> wei)<br>No RAKSA gas ceiling: official Pharos documentation specifies no per-transaction protocol gas ceiling (see the evidence-classified gas policy in Settings). Live evaluations read the sponsor gas cap and check estimate sufficiency instead.</td>
<td>Value-ceiling policy with no invented gas ceiling. The value rule is decidable for any valid envelope, so this preset reaches the approval path on live preflight.</td>
</tr>
<tr>
<td><code>transfer-gas</code></td>
<td>Transfer-class gas ceiling</td>
<td><code>gas-ceiling-transfer</code> — <code>GAS_LIMIT</code> max 21,000 gas</td>
<td>A conclusive denial. The recorded <code>run(1)</code>/<code>run(0)</code> envelopes request 150,000 gas, so this preset produces <code>POLICY_REJECTED</code> (<code>POLICY_DENIED</code> offline).</td>
</tr>
<tr>
<td><code>target-scoped</code></td>
<td>Target-scoped (reference app)</td>
<td><code>target-allowlist</code> — <code>TARGET_ALLOWLIST</code> allowed targets: <code>0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983</code> (ReferenceApp)</td>
<td>Undecidable rules. A contract-creation envelope has no <code>to</code> address, so the rule is indeterminate and the policy result is <code>POLICY_INDETERMINATE</code>, never approved.</td>
</tr>
<tr>
<td><code>sender-scoped</code></td>
<td>Sender-scoped (example allowlist)</td>
<td><code>sender-allowlist</code> — <code>SENDER_ALLOWLIST</code> allowed senders: <code>0x000000000000000000000000000000000000dEaD</code></td>
<td>Sender provenance. The allowlist contains one deliberately unrelated address, so a valid envelope is denied and the failure message names the sender recovered from the envelope — an address the caller never supplied.</td>
</tr>
</tbody></table></div>

<h2 id="values">Rule values in exact units</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Preset</th><th>Rule ID</th><th>Type</th><th>Layer</th><th>Mandatory</th><th>Value</th></tr></thead>
<tbody>
<tr><td><code>standard</code></td><td><code>value-ceiling</code></td><td><code>VALUE_LIMIT</code></td><td><code>ONCHAIN</code></td><td>Yes</td><td><code>maxValue = 100000000000000000000</code> wei = 100 PHRS</td></tr>
<tr><td><code>transfer-gas</code></td><td><code>gas-ceiling-transfer</code></td><td><code>GAS_LIMIT</code></td><td><code>ONCHAIN</code></td><td>Yes</td><td><code>maxGasLimit = 21000</code></td></tr>
<tr><td><code>target-scoped</code></td><td><code>target-allowlist</code></td><td><code>TARGET_ALLOWLIST</code></td><td><code>OFFCHAIN</code></td><td>Yes</td><td><code>allowedTargets = ["0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983"]</code></td></tr>
<tr><td><code>sender-scoped</code></td><td><code>sender-allowlist</code></td><td><code>SENDER_ALLOWLIST</code></td><td><code>OFFCHAIN</code></td><td>Yes</td><td><code>allowedSenders = ["0x000000000000000000000000000000000000dEaD"]</code></td></tr>
</tbody></table></div>
<p>Wei amounts are decimal integers. The console converts wei to token units for display only (18 decimals) and always shows the raw value alongside.</p>

<h2 id="outcomes">Relating presets to policy states</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Policy state (offline evidence)</th><th>Meaning</th><th>Live pipeline consequence</th></tr></thead>
<tbody>
<tr><td><code>POLICY_APPROVED</code></td><td>Every mandatory rule decisively passed.</td><td><code>POLICY</code> check <code>PASS</code>; pipeline proceeds.</td></tr>
<tr><td><code>POLICY_DENIED</code></td><td>At least one mandatory rule decisively failed.</td><td><code>POLICY</code> check <code>FAIL</code>; outcome <code>REJECTED</code> / <code>POLICY_REJECTED</code>; pipeline stops.</td></tr>
<tr><td><code>POLICY_INDETERMINATE</code></td><td>A mandatory rule could not be decided for this transaction.</td><td><code>POLICY</code> check <code>UNAVAILABLE</code>; outcome <code>INCONCLUSIVE</code> / <code>POLICY_INDETERMINATE</code>; never promoted to approval.</td></tr>
<tr><td><code>NOT_EVALUATED</code></td><td>Policy evaluation was never reached (for example, verification failed first).</td><td>Policy check absent because the pipeline stopped earlier.</td></tr>
</tbody></table></div>
<div class="notice notice-info"><div><strong>INDETERMINATE is not approval.</strong> A rule that cannot be evaluated leaves <code>passed:false</code> and <code>conclusive:false</code>. The policy engine only marks a policy as passed when every mandatory rule conclusively passed.</div></div>

<h2 id="selecting">Selecting and inspecting presets</h2>
<ul>
<li>API: include <code>"policyPresetId":"standard"</code> (or another ID above) in <code>POST /api/preflight</code> or <code>POST /api/preflight/live</code>. An unknown ID is refused with <code>400 POLICY_PRESET_UNKNOWN</code>.</li>
<li>Configuration: <code>GET /api/config</code> returns <code>policyPresets[]</code> with <code>id</code>, <code>label</code>, <code>description</code>, <code>evaluationMode</code> and each rule's <code>ruleId</code>, <code>type</code>, <code>enforcementLayer</code>, <code>isMandatory</code>, <code>description</code> and configured value (<code>maxGasLimit</code>, <code>maxValue</code>, <code>allowedTargets</code>, <code>allowedSenders</code>, <code>allowedSelectors</code>, <code>maxSpendPerWallet</code>, <code>requireSignature</code>, <code>nonceBased</code>).</li>
<li>Console: <a href="#/settings">Settings</a> lists every preset and rule read-only; <a href="#/preflight">Preflight Check</a> loads its selector from the same endpoint.</li>
<li>SDK: callers embedding the SDK directly can construct custom <code>PolicySet</code> values — see <a href="#/docs/sdk-usage">SDK usage</a>. The web API deliberately does not accept caller-authored policies.</li>
</ul>
`,
  },

  {
    slug: 'chain-configuration',
    title: 'Chain configuration',
    group: 'Reference',
    summary: 'Pharos Atlantic facts, chain profiles, sponsor roles, PHRS vs PROS, and configured versus observed values.',
    body: `
<h2 id="atlantic">Pharos Atlantic Testnet</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Fact</th><th>Value</th></tr></thead>
<tbody>
<tr><td>Chain name</td><td>Pharos Atlantic Testnet</td></tr>
<tr><td>Chain ID</td><td><code>688689</code></td></tr>
<tr><td>Native gas token</td><td><code>PHRS</code></td></tr>
<tr><td>Sponsored transaction type</td><td><code>0x53</code></td></tr>
<tr><td>Configured RPC endpoint</td><td><code>https://atlantic.dplabs-internal.com</code></td></tr>
<tr><td>Configured explorer</td><td><code>https://atlantic.pharosscan.xyz</code></td></tr>
<tr><td>ReferenceApp (ChallengeSponsor allowed target)</td><td><code>0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983</code></td></tr>
<tr><td>ReferenceApp function</td><td><code>run(uint256)</code>, selector <code>0xa444f5e9</code></td></tr>
</tbody></table></div>

<h2 id="profiles">Chain profiles</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Profile ID</th><th>Label</th><th>Chain ID</th><th>Production baseline</th><th>Description</th></tr></thead>
<tbody>
<tr><td><code>atlantic</code></td><td>Pharos Atlantic Testnet</td><td><code>688689</code></td><td>Yes</td><td>The only profile that reflects real Pharos Atlantic sponsorship eligibility. Envelopes are bound to chain ID 688689.</td></tr>
<tr><td><code>local-test</code></td><td>Local test vector (chain 1337)</td><td><code>1337</code></td><td>No</td><td>Evaluation profile for the published specification fixture. A result under this profile is not evidence of Atlantic eligibility.</td></tr>
</tbody></table></div>
<p>The profile list is a binding list, not a network switcher: a caller cannot supply an arbitrary chain ID, and results are labelled with the profile used. An envelope whose chain ID does not match the selected profile fails <code>CHAIN_IDENTITY</code> (<code>REJECTED</code> / <code>CHAIN_MISMATCH</code> live) or is reported as <code>VERIFIED_WRONG_CHAIN</code> offline.</p>

<h2 id="sponsors">Sponsor roles</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Role</th><th>Configured address</th><th>Intended use</th><th>Live preflight support</th></tr></thead>
<tbody>
<tr><td><code>faucet</code></td><td><code>0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356</code></td><td>Step 1 warmup only.</td><td>No read path — <code>SPONSOR_ROLE_UNSUPPORTED</code> / <code>INCONCLUSIVE</code>.</td></tr>
<tr><td><code>challenge</code></td><td><code>0xfa219F1493D5ee63cEbC266327E40F0A299D431B</code></td><td>Step 2 quota exercises; per-sender budget; sponsors the ReferenceApp.</td><td>Yes — the only implemented read path.</td></tr>
<tr><td><code>targeted</code></td><td><code>0x78e4F60a08118F57b63f063bAC296cC38a4adA66</code></td><td>Step 3 participant apps.</td><td>No read path — <code>SPONSOR_ROLE_UNSUPPORTED</code> / <code>INCONCLUSIVE</code>.</td></tr>
</tbody></table></div>
<p><code>sponsorRole</code> is always a role identifier, never an address. The address is resolved server-side from the canonical role table. The CLI additionally accepts <code>--sponsor &lt;address&gt;</code> as a cross-check: an address that does not match the role is refused rather than substituted.</p>

<h2 id="tokens">Native gas token PHRS vs sponsor quota denomination PROS</h2>
<div class="notice notice-warn"><div><strong>PHRS and PROS are different units and must not be interchanged.</strong> <code>PHRS</code> is the native gas token of Pharos Atlantic. <code>PROS</code> is the denomination of the ChallengeSponsor per-sender quota budget.</div></div>
<div class="table-wrap"><table class="table">
<thead><tr><th>Unit</th><th>What it measures</th><th>Recorded point-in-time values</th></tr></thead>
<tbody>
<tr><td><code>PHRS</code> (native gas token)</td><td>Native value and sponsor vault balance.</td><td>Vault locked balance recorded at block 34,435,842: <code>409995033081000000000</code> wei = <code>409.995033081 PHRS</code>. On-chain max gas price: <code>20000000000</code> wei = 20 gwei. Pending exit: 0.</td></tr>
<tr><td><code>PROS</code> (sponsor quota denomination)</td><td>Per-sender ChallengeSponsor quota budget.</td><td>Recorded <code>run(1)</code> sender at block 34,435,842: <code>granted:true</code>, remaining <code>18500000000000000</code> wei = <code>0.0185 PROS</code>. After the externally executed Challenge 02 broadcast: remaining <code>17000000000000000</code> wei = <code>0.017 PROS</code>.</td></tr>
</tbody></table></div>
<p>These figures are recorded observations at specific blocks from repository evidence files, not values fetched while this page renders. They may have changed. A live preflight, when enabled, performs its own reads at a newly pinned block.</p>

<h2 id="configured-vs-observed">Configured vs observed</h2>
<ul>
<li><strong>Configured values</strong> come from <code>PHAROS_ATLANTIC_CONFIG</code> in <code>src/network.ts</code>. They are compile-time constants, not chain observations. <code>GET /api/config</code> reports them under <code>network</code>, including a <code>configuredValues[]</code> list of labels, values and notes that explicitly say when a value has not been verified live.</li>
<li><strong>Historical observations</strong> are frozen transcriptions of a separately authorized read-only capture on 2026-12-10 (19:31:23.597Z – 19:31:24.694Z) at pinned block <code>0x20c0ede</code> (34,344,670) against the Atlantic endpoint: <code>eth_getCode</code> of the ChallengeSponsor (6,483 bytes, includes selector <code>0xba6e0dc6</code>), and a read-only <code>checkPayment</code> preview (<code>eth_call</code>, selector <code>0xba6e0dc6</code>) called with <code>sender = address(0)</code> returning <code>remainingWei = 0</code>. Both had HTTP 200 and no JSON-RPC error. <code>GET /api/evidence</code> serves them with their provenance and limitations; it performs no RPC. The <code>address(0)</code> preview says nothing about any real sender's budget.</li>
<li><strong>Live preflight observations</strong> exist only in the response to a specific <code>POST /api/preflight/live</code> request, bound to its pinned block. They are never written into <code>/api/evidence</code>.</li>
<li><strong>External on-chain executions</strong> (R18.1 transactions A/B/C and Challenge 02) were signed and broadcast outside this build, after explicit owner authorization. They are repository records shown on <a href="#/analytics">Analytics</a>, not transactions performed by the application.</li>
</ul>

<h2 id="envelope">The 0x53 envelope: 14 fields</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>#</th><th>Field</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td>0</td><td><code>chainId</code></td><td>Chain the transaction is bound to.</td></tr>
<tr><td>1</td><td><code>nonce</code></td><td>Sender account nonce.</td></tr>
<tr><td>2</td><td><code>maxPriorityFeePerGas</code></td><td>Priority fee bound into the sender digest.</td></tr>
<tr><td>3</td><td><code>maxFeePerGas</code></td><td>Maximum total fee per gas.</td></tr>
<tr><td>4</td><td><code>gasLimit</code></td><td>Gas limit for the sponsored call.</td></tr>
<tr><td>5</td><td><code>to</code></td><td>Callee, or empty for a contract creation (deployment is unsupported by live preflight).</td></tr>
<tr><td>6</td><td><code>value</code></td><td>Native value transferred from the sender.</td></tr>
<tr><td>7</td><td><code>data</code></td><td>Call data.</td></tr>
<tr><td>8</td><td><code>accessList</code></td><td>Access list entries.</td></tr>
<tr><td>9</td><td><code>payer</code></td><td>Non-zero address funding gas from its vault.</td></tr>
<tr><td>10</td><td><code>payerData</code></td><td>65-byte EOA authorization, or contract-specific opaque bytes.</td></tr>
<tr><td>11</td><td><code>yParity</code></td><td>Sender signature parity (<code>0</code> or <code>1</code>).</td></tr>
<tr><td>12</td><td><code>r</code></td><td>Sender signature <code>r</code>.</td></tr>
<tr><td>13</td><td><code>s</code></td><td>Sender signature <code>s</code>.</td></tr>
</tbody></table></div>

<h2 id="read-surface">Read-only sponsor surface</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Function</th><th>Selector</th><th>Used for</th></tr></thead>
<tbody>
<tr><td><code>paused()</code></td><td><code>0x5c975abb</code></td><td>Definitive pause check.</td></tr>
<tr><td><code>allowedTarget()</code></td><td><code>0x73a8c682</code></td><td>Configured target.</td></tr>
<tr><td><code>allowedSelector()</code></td><td><code>0xe0615b01</code></td><td>Configured selector.</td></tr>
<tr><td><code>maxGasLimitPerTx()</code></td><td><code>0xac42f2d4</code></td><td>Per-transaction gas ceiling.</td></tr>
<tr><td><code>vaultStatus()</code></td><td><code>0x24a8166e</code></td><td>Locked balance and on-chain gas-price cap.</td></tr>
<tr><td><code>granted(address)</code></td><td><code>0x85aa6e09</code></td><td>Sender grant flag.</td></tr>
<tr><td><code>remainingBudgetWei(address)</code></td><td><code>0x41c354d9</code></td><td>Per-sender remaining budget.</td></tr>
<tr><td><code>checkPayment(...)</code></td><td><code>0xba6e0dc6</code></td><td>Preview of the sponsor's decision — the authoritative per-call answer.</td></tr>
<tr><td><code>willPay(...)</code></td><td><code>0x1e0cf379</code></td><td><strong>Never called</strong> by any preflight path. It reserves quota.</td></tr>
</tbody></table></div>
`,
  },

  {
    slug: 'statuses-and-reason-codes',
    title: 'Statuses & reason codes',
    group: 'Reference',
    summary: 'Every outcome, check status, reason code, offline display state and observation vocabulary used by RAKSA.',
    body: `
<h2 id="outcomes">Live outcomes</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Outcome</th><th>Definition</th></tr></thead>
<tbody>
<tr><td><code>APPROVED</code></td><td>Every mandatory check ran and passed against one consistent pinned snapshot. Only reason code: <code>ALL_CHECKS_PASSED</code>.</td></tr>
<tr><td><code>REJECTED</code></td><td>A mandatory condition was verified to fail for these exact bytes.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td>A mandatory condition could not be evaluated. Retry later, supply the missing capability, or stop — never treat as a refusal and never promote to approval.</td></tr>
</tbody></table></div>

<h2 id="check-statuses">Check statuses</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Status</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>PASS</code></td><td>The check ran and the condition holds.</td></tr>
<tr><td><code>FAIL</code></td><td>The check ran and the condition is definitively violated.</td></tr>
<tr><td><code>UNAVAILABLE</code></td><td>The check could not be performed (method absent, transport failure, malformed response, unsupported input).</td></tr>
<tr><td><code>DELEGATED</code></td><td>The condition is enforced on-chain and is admissible only when the named on-chain check is present and passed. In this pipeline, <code>PAYER_AUTHORIZATION</code> is <code>DELEGATED</code> for contract payers and is satisfied only by <code>SPONSOR_PREVIEW</code> passing.</td></tr>
</tbody></table></div>
<p>A check that was never reached is absent from <code>checks</code>. There is no <code>SKIPPED</code> status.</p>

<h2 id="reason-codes">Reason codes</h2>
<p>Branch on <code>outcome</code> first and <code>reasonCode</code> second. Each code maps to exactly one outcome:</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Outcome</th><th>Reason code</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>APPROVED</code></td><td><code>ALL_CHECKS_PASSED</code></td><td>Every mandatory check ran and passed against one pinned snapshot. The only code that produces approval.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>ENVELOPE_INVALID</code></td><td>The envelope is malformed, non-canonical, or structurally or cryptographically invalid.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>PAYER_AUTHORIZATION_FAILED</code></td><td>The payer signature recovered to a different address than the envelope named.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>POLICY_REJECTED</code></td><td>The verified transaction violates a mandatory policy rule.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>CHAIN_MISMATCH</code></td><td>The envelope's chain does not match the selected chain profile.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>SPONSOR_ROLE_INVALID</code></td><td>The supplied sponsor address does not match the requested role.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>SPONSOR_DECLINED</code></td><td>The sponsor's on-chain state definitively refuses this call (for example, paused).</td></tr>
<tr><td><code>REJECTED</code></td><td><code>SPONSOR_GAS_PRICE_CAP_EXCEEDED</code></td><td><code>maxFeePerGas</code> is above the sponsor vault's authoritative on-chain cap; the node would discard the transaction before inclusion.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>GAS_INSUFFICIENT</code></td><td>The gas limit or available margin is verified insufficient.</td></tr>
<tr><td><code>REJECTED</code></td><td><code>SIMULATION_REVERTED</code></td><td>Simulating the exact signed call at the pinned block reverted.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>ENVELOPE_INDETERMINATE</code></td><td>Decode or verification could not be attempted (unsupported type, internal throw).</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>PAYER_AUTHORIZATION_INDETERMINATE</code></td><td>Payer authorization could not be checked (malformed signature, library failure, or a 65-byte value that is not a valid signature and is therefore not delegation).</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>POLICY_INDETERMINATE</code></td><td>A mandatory rule could not be evaluated against the transaction (for example, a target rule against a deployment).</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>POLICY_EVALUATION_ERROR</code></td><td>The policy engine threw.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>SNAPSHOT_UNAVAILABLE</code></td><td>No single consistent block could be pinned, so no state was observed.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>CONTRACT_CREATION_UNSUPPORTED</code></td><td>The transaction is a deployment; there is no callee to estimate or simulate.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>SPONSOR_ROLE_UNSUPPORTED</code></td><td>The role exists but this pipeline has no read path for it (for example, <code>faucet</code> or <code>targeted</code>).</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>SPONSOR_STATE_UNAVAILABLE</code></td><td>Sponsor state or its gas-price cap could not be read.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>SPONSOR_PREVIEW_UNAVAILABLE</code></td><td>The <code>checkPayment</code> preview is absent, unreadable, or returns an unrecognised decision index.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>GAS_UNVERIFIABLE</code></td><td>A gas estimate could not be obtained or parsed.</td></tr>
<tr><td><code>INCONCLUSIVE</code></td><td><code>SIMULATION_UNVERIFIABLE</code></td><td>Simulation could not be performed (transport failure, missing method, timeout).</td></tr>
</tbody></table></div>

<h2 id="offline-vocabulary">Offline evaluation vocabulary</h2>
<p>The offline endpoint returns the SDK's display-state evaluation, not the live outcome words.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Kind</th><th>Values</th></tr></thead>
<tbody>
<tr><td><code>displayState</code></td><td><code>VERIFIED</code>, <code>VERIFICATION_FAILED</code>, <code>INDETERMINATE</code>, <code>POLICY_APPROVED</code>, <code>POLICY_DENIED</code>, <code>POLICY_INDETERMINATE</code>, <code>INVALID_TRANSACTION</code>, <code>INTERNAL_ERROR</code></td></tr>
<tr><td><code>verification.state</code></td><td><code>VERIFIED</code>, <code>VERIFICATION_FAILED</code>, <code>INDETERMINATE</code>, <code>NOT_ATTEMPTED</code>, <code>VERIFIED_WRONG_CHAIN</code>. Sender, hash and transaction fields are present only when <code>VERIFIED</code>.</td></tr>
<tr><td><code>policy.state</code></td><td><code>POLICY_APPROVED</code>, <code>POLICY_DENIED</code>, <code>POLICY_INDETERMINATE</code>, <code>NOT_EVALUATED</code></td></tr>
<tr><td><code>policy.ruleResults[].status</code></td><td><code>PASS</code>, <code>FAIL</code>, <code>INDETERMINATE</code></td></tr>
<tr><td><code>policy.verdictSource</code></td><td><code>SDK_RESULT</code>, <code>IMPLIED_BY_APPROVAL_GATE</code>, <code>NONE</code></td></tr>
<tr><td><code>approved</code></td><td>Boolean. True only when the SDK reported approval and bound it to the selected chain. <code>submitted</code> is always <code>false</code>.</td></tr>
</tbody></table></div>

<h2 id="observations">Live observation vocabulary</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Field</th><th>Values observed in recorded vectors / supported by the engine</th></tr></thead>
<tbody>
<tr><td><code>observations.sponsor[].state</code></td><td><code>VERIFIED_ZERO</code>, <code>VERIFIED_NON_ZERO</code>, <code>METHOD_UNAVAILABLE</code>, <code>UNSUPPORTED_RESPONSE</code>, <code>RPC_FAILURE</code>, <code>UNKNOWN</code>. Only <code>VERIFIED_*</code> states are verified; a non-verified state never becomes zero or a pass.</td></tr>
<tr><td><code>observations.gas.verdict</code></td><td>Recorded approval: <code>SUFFICIENT</code> (estimate 29,022 gas, requested 150,000, safety margin 0). Recorded run(0): <code>UNAVAILABLE</code> with <code>failureKind:"REVERT"</code> and null estimates.</td></tr>
<tr><td><code>observations.simulation.verdict</code></td><td>Recorded approval: <code>SUCCEEDED</code> with return data. <code>null</code> when the pipeline stopped before simulation.</td></tr>
<tr><td><code>observations.activation</code></td><td>Recorded as <code>status:"UNKNOWN"</code>, <code>authoritative:false</code>, <code>blocking:false</code>. The corresponding <code>SENDER_ACTIVATION</code> check is non-mandatory and <code>UNAVAILABLE</code>.</td></tr>
<tr><td><code>observations.watermark</code></td><td>Recorded as <code>verdict:"UNKNOWN"</code>, <code>blocking:false</code>. Informational; never fabricated as a surplus or threshold claim.</td></tr>
</tbody></table></div>

<h2 id="important-distinctions">Important distinctions</h2>
<ul>
<li><strong>A revert is not a decline.</strong> Sponsor views return an enum for policy outcomes; a revert indicates something outside policy logic (wrong address, pruned block, node limit). It is reported as <code>UNAVAILABLE</code>/<code>INCONCLUSIVE</code>, never <code>SPONSOR_DECLINED</code>.</li>
<li><strong>An unreadable value is not a pass.</strong> An unreadable cap, budget or preview never defaults to "fine".</li>
<li><strong>INDETERMINATE is not approval.</strong> Eleven passing checks do not offset one unavailable mandatory check.</li>
<li><strong>Node acceptance is not success.</strong> The recorded C vector and Challenge 02 were accepted by the node and reverted on chain; only a receipt shows the final status.</li>
</ul>

<h2 id="guarantees">Guarantees on every live result</h2>
<dl class="kv">
<dt><code>senderSignatureVerified</code></dt><dd><code>true</code> — a sender signature was verified.</dd>
<dt><code>evidenceBoundToTransaction</code></dt><dd><code>true</code> — evidence is bound to the exact bytes evaluated.</dd>
<dt><code>signed</code></dt><dd><code>false</code> — preflight signed nothing.</dd>
<dt><code>broadcast</code></dt><dd><code>false</code> — preflight broadcast nothing.</dd>
<dt><code>willPayInvoked</code></dt><dd><code>false</code> — <code>willPay</code> was never called.</dd>
<dt><code>guaranteesInclusion</code></dt><dd><code>false</code> — approval is not inclusion and not execution.</dd>
<dt><code>stateMayChangeAfterPreflight</code></dt><dd><code>true</code> — state can change before any external submission.</dd>
</dl>
`,
  },

  {
    slug: 'api-reference',
    title: 'API reference',
    group: 'Reference',
    summary: 'The five HTTP endpoints, their request and response shapes, limits, and static asset behavior.',
    body: `
<h2 id="server">Server basics</h2>
<ul>
<li>Base URL: <code>http://127.0.0.1:4173</code> (loopback). Port overridable with <code>RAKSA_PORT</code>.</li>
<li>JSON request and response bodies (<code>Content-Type: application/json; charset=utf-8</code>).</li>
<li>Security headers on responses: <code>Content-Security-Policy</code> (default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'), <code>X-Content-Type-Options: nosniff</code>, <code>X-Frame-Options: DENY</code>, <code>Referrer-Policy: no-referrer</code>.</li>
<li>Request body cap: 2 MiB (<code>2097152</code> bytes) → <code>413</code> <code>TOO_LARGE</code>.</li>
<li>Rate limit: 600 requests per 60 seconds per client → <code>429</code> <code>RATE_LIMITED</code> with <code>Retry-After</code>.</li>
<li>Concurrency: at most 64 in-flight requests → <code>503</code> <code>SERVER_BUSY</code> with <code>Retry-After</code>.</li>
<li>Access logs contain method, path, status, duration and client — never request bodies, query strings or envelopes.</li>
</ul>
<p>Error responses use <code>{ "ok": false, "error": "CODE", "message": "..." }</code> (generic routing errors may omit <code>ok</code>). Successful API responses use <code>{ "ok": true, "result": ... }</code> for evaluations, or the documented object for reads.</p>

<h2 id="get-health">GET /api/health</h2>
<p>Local application health. Reports the Node process only; it is not a statement about Pharos Atlantic, the sponsor or the chain.</p>
<div class="code-block"><div class="code-head"><span>json</span></div><pre><code>{
  "status": "ok",
  "service": "raksa-web",
  "uptimeSeconds": 123,
  "scope": "local-process-only",
  "networkObserved": false,
  "sdkLoaded": true
}
</code></pre></div>
<p><code>uptimeSeconds</code> is <code>process.uptime()</code> floored — local process time, never network uptime. <code>networkObserved</code> is always <code>false</code>.</p>

<h2 id="get-config">GET /api/config</h2>
<p>Server-owned configuration for selectors and read-only display. Performs no network I/O and reports no observed chain state.</p>
<div class="code-block"><div class="code-head"><span>json — abbreviated</span></div><pre><code>{
  "build": { "packageName": "raksa", "packageVersion": "0.1.0", "service": "raksa-web" },
  "chainProfiles": [
    { "id": "atlantic", "label": "Pharos Atlantic Testnet", "chainId": "688689",
      "description": "...", "isProductionBaseline": true },
    { "id": "local-test", "label": "Local test vector (chain 1337)", "chainId": "1337",
      "description": "...", "isProductionBaseline": false }
  ],
  "policyPresets": [
    { "id": "standard", "label": "Standard sponsorship", "description": "...",
      "evaluationMode": "ALL",
      "rules": [
        { "ruleId": "value-ceiling", "type": "VALUE_LIMIT", "enforcementLayer": "ONCHAIN",
          "isMandatory": true, "description": "...", "maxValue": "100000000000000000000" }
      ] }
  ],
  "sdk": { "submissionProtocol": "...", "transactionType": "0x53", "atlanticChainId": "688689" },
  "limits": { "maxRequestBodyBytes": 2097152 },
  "network": {
    "chainId": "688689", "chainName": "Pharos Atlantic Testnet",
    "nativeToken": "PHRS", "sponsorQuotaDenomination": "PROS",
    "rpcUrl": "https://atlantic.dplabs-internal.com",
    "explorerUrl": "https://atlantic.pharosscan.xyz",
    "sponsoredTransactionType": "0x53",
    "sponsorAddresses": { "faucet": "0x...", "challenge": "0x...", "targeted": "0x..." },
    "referenceApp": "0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983",
    "configuredValues": [ { "label": "Chain ID", "value": "688689", "note": "..." } ]
  },
  "livePreflight": {
    "enabled": false,
    "endpoint": null,
    "chainId": "688689",
    "rpcUrl": "https://atlantic.dplabs-internal.com",
    "readOnly": true,
    "supportedSponsorRoles": ["challenge"],
    "selectableSponsorRoles": ["faucet", "challenge", "targeted"]
  }
}
</code></pre></div>
<p>When live preflight is enabled, <code>enabled</code> is <code>true</code> and <code>endpoint</code> is <code>"/api/preflight/live"</code>. When disabled, <code>endpoint</code> is <code>null</code>.</p>

<h2 id="get-evidence">GET /api/evidence</h2>
<p>Static evidence surface. Assembled from a frozen historical capture and compile-time constants; serving it issues no RPC and performs no live network observation.</p>
<div class="code-block"><div class="code-head"><span>json — abbreviated</span></div><pre><code>{
  "rpcObservation": {
    "state": "NOT_OBSERVED_BY_THIS_BUILD",
    "explanation": "This payload contains no live network observation...",
    "liveChecksPerformedByThisBuild": 0
  },
  "historicalObservations": [
    {
      "id": "getcode-challenge-sponsor",
      "method": "eth_getCode",
      "description": "Deployed bytecode of the ChallengeSponsor contract.",
      "requestSummary": "eth_getCode(\"0xfa219F...\", \"0x20c0ede\")",
      "httpStatus": 200, "durationMs": 814, "jsonRpcError": null,
      "resultSummary": "6,483 bytes of deployed bytecode returned...",
      "resultVerbatim": null,
      "resultSourceFile": "reports/R12.4.2/evidence/eth_getCode_result.hex",
      "capturedAt": "2026-12-10T19:31:23.597Z",
      "pinnedBlockHex": "0x20c0ede", "limitation": "..."
    }
    /* second entry: checkPayment eth_call preview with sender = address(0) */
  ],
  "historicalProvenance": {
    "capturedAt": "2026-12-10T19:31:23.597Z",
    "captureWindowEnd": "2026-12-10T19:31:24.694Z",
    "endpoint": "https://atlantic.dplabs-internal.com",
    "pinnedBlockHex": "0x20c0ede", "pinnedBlockNumber": "34344670",
    "requestCount": 2, "phase": "R12.4.2 — read-only sponsor contract verification",
    "sourceFiles": ["..."], "authorization": "..."
  },
  "onChainExecutions": [],
  "onChainExplanation": "No transaction has been submitted, broadcast, sponsored, or executed by this build. ..."
}
</code></pre></div>
<p>The historical capture used <code>sender = address(0)</code>; its <code>remainingWei = 0</code> says nothing about any real account. Historical data is never refreshed and is not current status.</p>

<h2 id="post-preflight">POST /api/preflight — offline</h2>
<p>Runs SDK verification from the envelope and local policy evaluation. No network I/O. Always available.</p>
<div class="code-block"><div class="code-head"><span>request</span></div><pre><code>POST /api/preflight
Content-Type: application/json

{
  "envelope": "0x53...",
  "policyPresetId": "standard",
  "chainProfileId": "atlantic"
}
</code></pre></div>
<ul>
<li>Accepted members: exactly <code>envelope</code>, <code>policyPresetId</code>, <code>chainProfileId</code>. Anything else is refused (<code>REFUSED_MEMBER</code> for trust members, <code>UNKNOWN_MEMBER</code> otherwise).</li>
<li><code>envelope</code>: string, <code>0x</code>-prefixed, even-length hexadecimal, non-empty, at most 2,097,154 hex characters (<code>MAX_ENVELOPE_HEX_CHARS</code>).</li>
<li>Response 200: <code>{ "ok": true, "result": PreflightEvaluation }</code> with <code>displayState</code>, <code>sdkOutcome</code>, <code>sdkReason</code>, <code>verification</code>, <code>policy</code>, <code>evaluatedRules</code>, <code>chainProfile</code>, <code>policyPreset</code>, <code>approved</code>, <code>submitted: false</code>, <code>interpretation</code>.</li>
<li>An <code>INVALID_TRANSACTION</code> or policy denial is still HTTP 200 with <code>ok: true</code> — branch on the result fields. Only boundary/transport failures return 4xx/5xx.</li>
</ul>

<h2 id="post-preflight-live">POST /api/preflight/live — opt-in read-only</h2>
<p>Runs the authoritative unified pipeline with a read-only RPC transport. The route exists only when the server was started with <code>RAKSA_LIVE_PREFLIGHT=1</code>; otherwise it answers <code>404 NOT_FOUND</code> exactly like an unknown endpoint, and no transport is constructed.</p>
<div class="code-block"><div class="code-head"><span>request</span></div><pre><code>POST /api/preflight/live
Content-Type: application/json

{
  "envelope": "0x53...",
  "policyPresetId": "standard",
  "chainProfileId": "atlantic",
  "sponsorRole": "challenge"
}
</code></pre></div>
<ul>
<li>Accepted members: <code>envelope</code>, <code>policyPresetId</code>, <code>chainProfileId</code>, and required <code>sponsorRole</code> (<code>faucet</code> | <code>challenge</code> | <code>targeted</code>). <code>sponsorRole</code> is refused on the offline endpoint.</li>
<li>Only <code>challenge</code> has a read path; other valid role identifiers return <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code> with checks ending at <code>SPONSOR_ROLE</code>.</li>
<li>Response 200: <code>{ "ok": true, "result": LivePreflightEvaluation }</code> with <code>outcome</code>, <code>reasonCode</code>, <code>reason</code>, <code>checks[]</code> (<code>name</code>, <code>status</code>, <code>mandatory</code>, <code>detail</code>), <code>sender</code>, <code>payer</code>, <code>transactionHash</code>, <code>chainId</code>, <code>blockNumber</code>, <code>snapshotAtomic</code>, <code>approved</code>, <code>submitted: false</code>, <code>guarantees</code>, <code>chainProfile</code>, <code>policyPreset</code>, <code>sponsorRole</code>, <code>observations</code>, <code>interpretation</code>.</li>
<li><code>observations</code> is <code>null</code> if the pipeline stopped before reading sponsor state; otherwise it contains <code>blockNumber</code>, <code>blockHash</code>, <code>atomic</code>, <code>sponsor[7]</code>, <code>gas</code>, <code>simulation</code>, <code>activation</code>, <code>watermark</code>.</li>
<li>Transport/RPC failures are reported as <code>INCONCLUSIVE</code> outcomes inside a 200 response, never as approval.</li>
</ul>

<h2 id="post-preflight-draft">POST /api/preflight/draft — Simple Mode (unsigned draft)</h2>
<p>Assesses an unsigned native-transfer draft (<code>from</code>, <code>to</code>, <code>amountPhars</code>, <code>chainId</code> — the closed member list; trust members such as <code>verdict</code> or <code>envelope</code> are refused). A draft is not a signed envelope: the result carries <code>approved: false</code> and <code>signedEnvelopeVerified: false</code> as literals and classifies as <code>DRAFT_READY_FOR_WALLET_FLOW</code>, <code>DRAFT_NOT_READY</code>, or <code>DRAFT_UNVERIFIABLE</code>. Local checks (addresses, exact bigint amount parsing, the independent 100 PHRS value ceiling, network) always run; live reads (node chain ID, balance, <code>eth_estimateGas</code>) run only under the same opt-in as the live endpoint and are <code>UNAVAILABLE</code> otherwise. Sponsor eligibility, signed-envelope verification and execution simulation are <code>DELEGATED</code> — never <code>PASS</code>. Only the unified pipeline over a signed envelope in Developer Mode can produce <code>APPROVED</code>.</p>

<h2 id="get-receipt">GET /api/receipt — Receipt Inspector (opt-in read-only)</h2>
<p>Exists only when the server was started with <code>RAKSA_LIVE_PREFLIGHT=1</code>; otherwise the generic <code>404 NOT_FOUND</code>. Requires <code>?hash=0x…</code> (64 hex characters; otherwise <code>400 HASH_INVALID</code>). A missing receipt is a normal 200 with <code>found: false</code> (pending, dropped, or never sent — it proves nothing). A found receipt is classified into separate answers: execution (<code>SUCCEEDED</code>/<code>FAILED</code>), fee bearer, sponsor-payment evidence, and quota consumption (only when a ChallengeSponsor <code>QuotaReserved</code> log was decoded; otherwise explicitly unknown).</p>
<p><strong>The receipt <code>payer</code> field is not payment proof.</strong> On Pharos it echoes the payer the transaction declared, even when the sender actually paid: recorded tx C (<code>0xb3b00898…</code>, block 34,421,140) carries <code>payer = 0xfa219f…</code> while the sender's balance fell by exactly the gas fee and no quota log exists. So the inspector reads the sender's balance at <code>blockNumber − 1</code> and <code>blockNumber</code> (two <code>eth_getBalance</code> reads, no writes) and derives <code>feeBearer</code> from the delta: unchanged → <code>SPONSOR</code>; exactly <code>−(gasUsed × effectiveGasPrice)</code> → <code>SENDER</code>; anything else → <code>MIXED_OR_UNEXPLAINED</code>; unreadable → <code>UNVERIFIED</code> (an absent observation, never a zero delta). <code>sponsorPayment</code> is one of <code>SPONSOR_QUOTA_RESERVED</code>, <code>SPONSOR_PAYER_REPORTED_UNCONFIRMED</code>, <code>SENDER_PAID_NO_SPONSOR_EVIDENCE</code>, <code>CONFLICTING_EVIDENCE</code> or <code>UNVERIFIED</code>. A failed receipt alone never proves who paid for gas.</p>

<h2 id="http-status">HTTP status summary</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Status</th><th>When</th></tr></thead>
<tbody>
<tr><td><code>200</code></td><td>Successful read, static asset, or evaluation (including <code>REJECTED</code>/<code>INCONCLUSIVE</code> outcomes).</td></tr>
<tr><td><code>400</code></td><td>Invalid JSON (<code>INVALID_JSON</code>), validation failure (<code>REFUSED_MEMBER</code>, <code>ENVELOPE_*</code>, <code>POLICY_PRESET_*</code>, <code>CHAIN_PROFILE_*</code>, <code>SPONSOR_ROLE_*</code>, <code>BODY_*</code>, <code>UNKNOWN_MEMBER</code>), unreadable body (<code>READ_ERROR</code>).</td></tr>
<tr><td><code>404</code></td><td>Unknown API path; disabled live endpoint; unknown static resource.</td></tr>
<tr><td><code>405</code></td><td>Wrong method for a known route; includes an <code>Allow</code> header.</td></tr>
<tr><td><code>413</code></td><td>Body larger than 2 MiB (<code>TOO_LARGE</code>).</td></tr>
<tr><td><code>429</code></td><td>Rate limit exceeded (<code>RATE_LIMITED</code>) with <code>Retry-After</code>.</td></tr>
<tr><td><code>500</code></td><td>Unexpected internal error (<code>INTERNAL_ERROR</code>) — message is generic, no stack traces.</td></tr>
<tr><td><code>503</code></td><td>Concurrent request limit reached (<code>SERVER_BUSY</code>) with <code>Retry-After</code>.</td></tr>
</tbody></table></div>

<h2 id="static-assets">Static assets</h2>
<p><code>GET /</code> serves <code>public/index.html</code>. The console loads <code>/styles.css</code>, <code>/recorded-examples.js</code> (recorded example envelopes and external broadcast records), <code>/docs-content.js</code> (static documentation content) and <code>/app.js</code>. Files are served only from inside <code>public/</code>; path traversal is refused with 404/400, and unknown non-API paths return 404 JSON.</p>
`,
  },

  {
    slug: 'error-handling',
    title: 'Error handling',
    group: 'Reference',
    summary: 'HTTP error envelopes, every validation code, engine outcomes versus transport errors, and client guidance.',
    body: `
<h2 id="two-categories">Two different things: request errors vs decisions</h2>
<p>RAKSA separates <strong>request/transport errors</strong> (HTTP 4xx/5xx, <code>ok:false</code>) from <strong>preflight decisions</strong> (HTTP 200, <code>ok:true</code>). A <code>REJECTED</code> or <code>INCONCLUSIVE</code> live outcome, or an offline <code>INVALID_TRANSACTION</code> / <code>POLICY_DENIED</code>, is a successful evaluation and returns HTTP 200. Clients must check both the HTTP status and the body, then inspect the result vocabulary.</p>

<h2 id="error-envelope">HTTP error envelope</h2>
<div class="code-block"><div class="code-head"><span>json</span></div><pre><code>{ "ok": false, "error": "CODE", "message": "Human-readable, safe to display." }
</code></pre></div>
<p>Messages never echo the submitted envelope. Generic routing errors (404/405) use <code>{ "error": "NOT_FOUND" | "METHOD_NOT_ALLOWED", "message": "..." }</code>.</p>

<h2 id="validation-codes">Validation codes (HTTP 400)</h2>
<p>Returned with <code>ok:false</code> before any SDK code runs, any envelope is decoded, or any RPC request is considered:</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Code</th><th>Meaning</th></tr></thead>
<tbody>
<tr><td><code>INVALID_JSON</code></td><td>The request body is not valid JSON.</td></tr>
<tr><td><code>BODY_NOT_OBJECT</code> / <code>BODY_IS_ARRAY</code></td><td>The JSON body is not a plain object.</td></tr>
<tr><td><code>BODY_UNREADABLE</code></td><td>The body could not be read (defensive).</td></tr>
<tr><td><code>REFUSED_MEMBER</code></td><td>A forged trust member was supplied (<code>sender</code>, <code>verifiedSender</code>, <code>transactionHash</code>, <code>hash</code>, <code>digest</code>, <code>verdict</code>, <code>approved</code>, <code>policy</code>, <code>policyVerdict</code>, <code>policyResult</code>, <code>attestation</code>, <code>chainId</code>, <code>transaction</code>, <code>payload</code>, <code>transport</code>, <code>hooks</code>, <code>evaluate</code>, <code>adapt</code>).</td></tr>
<tr><td><code>UNKNOWN_MEMBER</code></td><td>Any other member not in the endpoint's closed allowed list.</td></tr>
<tr><td><code>ENVELOPE_NOT_STRING</code></td><td><code>envelope</code> is missing or not a string.</td></tr>
<tr><td><code>ENVELOPE_EMPTY</code></td><td>Empty string, or no bytes after <code>0x</code>.</td></tr>
<tr><td><code>ENVELOPE_TOO_LARGE</code></td><td>Longer than <code>MAX_ENVELOPE_HEX_CHARS</code> (2,097,154 characters).</td></tr>
<tr><td><code>ENVELOPE_NO_PREFIX</code></td><td>Does not start with <code>0x</code> (or <code>0X</code>).</td></tr>
<tr><td><code>ENVELOPE_ODD_LENGTH</code></td><td>Odd number of hex digits after the prefix (not whole bytes).</td></tr>
<tr><td><code>ENVELOPE_NOT_HEX</code></td><td>Contains non-hexadecimal characters.</td></tr>
<tr><td><code>POLICY_PRESET_MISSING</code> / <code>POLICY_PRESET_NOT_STRING</code> / <code>POLICY_PRESET_UNKNOWN</code></td><td><code>policyPresetId</code> absent, wrong type, or not one of the server-owned preset IDs (<code>standard</code>, <code>transfer-gas</code>, <code>target-scoped</code>, <code>sender-scoped</code>).</td></tr>
<tr><td><code>CHAIN_PROFILE_MISSING</code> / <code>CHAIN_PROFILE_NOT_STRING</code> / <code>CHAIN_PROFILE_UNKNOWN</code></td><td><code>chainProfileId</code> absent, wrong type, or not one of the server-owned profile IDs (<code>atlantic</code>, <code>local-test</code>).</td></tr>
<tr><td><code>SPONSOR_ROLE_MISSING</code> / <code>SPONSOR_ROLE_NOT_STRING</code> / <code>SPONSOR_ROLE_UNKNOWN</code></td><td>Live endpoint only: <code>sponsorRole</code> absent, not a string, or not one of <code>faucet</code>, <code>challenge</code>, <code>targeted</code>.</td></tr>
</tbody></table></div>

<h2 id="transport-errors">Transport / HTTP errors</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Status</th><th>Error code</th><th>Handling</th></tr></thead>
<tbody>
<tr><td><code>400</code></td><td><code>READ_ERROR</code></td><td>The request body was aborted or unreadable. Retry the request.</td></tr>
<tr><td><code>404</code></td><td><code>NOT_FOUND</code></td><td>Unknown API path, missing static file, or <code>/api/preflight/live</code> when live preflight is disabled. Check <code>GET /api/config</code> for capability instead of retrying blindly.</td></tr>
<tr><td><code>405</code></td><td><code>METHOD_NOT_ALLOWED</code></td><td>Wrong HTTP method; read the <code>Allow</code> header. API endpoints are <code>GET</code> for reads and <code>POST</code> for evaluations.</td></tr>
<tr><td><code>413</code></td><td><code>TOO_LARGE</code></td><td>Body exceeded 2 MiB. Reduce the envelope size or split the use case.</td></tr>
<tr><td><code>429</code></td><td><code>RATE_LIMITED</code></td><td>Wait at least <code>Retry-After</code> seconds before retrying.</td></tr>
<tr><td><code>500</code></td><td><code>INTERNAL_ERROR</code></td><td>Unexpected server error. The message is generic by design and contains no internals.</td></tr>
<tr><td><code>503</code></td><td><code>SERVER_BUSY</code></td><td>Concurrency limit reached. Retry after <code>Retry-After</code> seconds.</td></tr>
</tbody></table></div>

<h2 id="engine-errors">Engine outcomes are not exceptions</h2>
<p>Malformed envelopes that pass the hex boundary still evaluate normally (HTTP 200) and report their result honestly. For example, an envelope that is hex but not a canonical <code>0x53</code> transaction produces an offline display state such as <code>INVALID_TRANSACTION</code> or <code>VERIFICATION_FAILED</code>, and a live outcome of <code>REJECTED</code> / <code>ENVELOPE_INVALID</code> or <code>INCONCLUSIVE</code> / <code>ENVELOPE_INDETERMINATE</code> depending on the failure. Likewise, live RPC outages produce <code>INCONCLUSIVE</code> (<code>SNAPSHOT_UNAVAILABLE</code>, <code>SPONSOR_STATE_UNAVAILABLE</code>, <code>SPONSOR_PREVIEW_UNAVAILABLE</code>, <code>GAS_UNVERIFIABLE</code>, <code>SIMULATION_UNVERIFIABLE</code>) rather than HTTP errors.</p>
<div class="code-block"><div class="code-head"><span>js — client checklist</span></div><pre><code>const response = await fetch('/api/preflight/live', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ envelope, policyPresetId, chainProfileId, sponsorRole: 'challenge' }),
});
const body = await response.json();

if (!response.ok || body.ok !== true) {
  // HTTP/boundary error: show body.error and body.message.
  // 404 can mean live preflight is disabled; 429/503 include Retry-After.
  return;
}
const result = body.result;
// result.outcome is APPROVED, REJECTED, or INCONCLUSIVE.
// APPROVED requires reasonCode === 'ALL_CHECKS_PASSED'.
// REJECTED: do not retry unchanged. INCONCLUSIVE: retry later, never treat as approval.
</code></pre></div>

<h2 id="retry-semantics">Retry semantics</h2>
<ul>
<li><strong>REJECTED</strong> — definitive for these exact bytes and this policy/profile. Retrying unchanged is pointless; change the input or stop.</li>
<li><strong>INCONCLUSIVE</strong> — could not decide. It may be retried later, after fixing connectivity or supplying the missing capability. Never convert it to an approval or a refusal.</li>
<li><strong>429 / 503</strong> — honour <code>Retry-After</code>.</li>
<li><strong>INVALID_JSON / validation codes</strong> — fix the request; retrying unchanged will fail identically.</li>
</ul>

<h2 id="cli-exit-codes">CLI error behavior</h2>
<p>The CLI exits <code>0</code> for approved/success, <code>1</code> for <code>REJECTED</code>, <code>2</code> for <code>INCONCLUSIVE</code>, <code>3</code> for usage/configuration errors (nothing read or sent), and <code>4</code> for a refused or failed submission. Missing or invalid <code>--policy</code> files, unknown commands, and missing required flags are exit 3, never a decision. <code>submit</code> without <code>--broadcast</code> exits 0 and sends nothing.</p>

<h2 id="console-errors">How the console surfaces errors</h2>
<ul>
<li>Topbar API chip: <code>Local API · ok</code> when <code>/api/health</code> responds, <code>Local API unreachable</code> otherwise. It describes local API reachability only.</li>
<li>Dashboard, Analytics, Settings, Deployments and Preflight render per-resource error cards with the API code/message and a retry action; stale data is cleared rather than shown as current.</li>
<li>Preflight keeps your submitted envelope in the textarea after an error so you can correct it; the previous result is replaced by the new attempt.</li>
<li>Request timeouts: reads time out after 15 seconds; offline evaluation after 20 seconds; live evaluation after 60 seconds.</li>
</ul>
`,
  },

  /* ══════════════════════════════════════════════════════════════════════
   * OPERATIONS & SECURITY
   * ══════════════════════════════════════════════════════════════════════ */
  {
    slug: 'security-model',
    title: 'Security model & limitations',
    group: 'Operations',
    summary: 'Trust boundaries, read-only enforcement, browser constraints, invariants R13.1–R13.5, secrets, and honest limits.',
    body: `
<h2 id="principles">Principles</h2>
<ul>
<li><strong>Preflight is read-only.</strong> No preflight path loads a key, signs, submits, broadcasts, or calls <code>willPay</code>.</li>
<li><strong>Read-only wallet only.</strong> The web console connects to a wallet solely to read the account, chain ID and PHRS balance. It has no key input, no signing library, and no broadcast call, and it never requests a signature.</li>
<li><strong>Server-owned verdict inputs.</strong> The HTTP API accepts an envelope plus identifiers for server-owned policy presets, chain profiles, and (live only) sponsor roles. It never accepts a policy object, chain ID, sponsor address, sender, hash, or verdict. The Simple Mode draft endpoint accepts only <code>from</code>, <code>to</code>, <code>amountPhars</code> and <code>chainId</code> for an UNSIGNED draft; its result cannot express an approval.</li>
<li><strong>Closed request shapes.</strong> Unknown members are refused, not ignored; forged trust members are refused by name.</li>
<li><strong>Offline by default, live by explicit opt-in.</strong> Live chain reads exist only when the operator sets <code>RAKSA_LIVE_PREFLIGHT=1</code> before starting the server.</li>
<li><strong>Stateless.</strong> No persistence of envelopes, results, or history. Live results are returned only to the caller who requested them.</li>
</ul>

<h2 id="trust-boundaries">Trust boundaries</h2>
<ul>
<li><strong>Envelope bytes.</strong> Sender, transaction hash, digest and payer are derived by decoding and recovering the signed bytes. A recovered sender address is exposed only when verification state is <code>VERIFIED</code>.</li>
<li><strong>Read-only transport.</strong> The live pipeline receives a transport built around an explicit read-method allowlist. It has no write method; no key is loaded into the server; the configured endpoint is reached only after a validated live request arrives.</li>
<li><strong>Caller input.</strong> Validation runs before any SDK code or transport construction. Policy presets, chain profiles and sponsor roles are resolved server-side from frozen tables.</li>
<li><strong>Static assets.</strong> Files are resolved only inside <code>public/</code>; traversal outside it is refused. There is no directory listing and no source-map or <code>src/</code> serving.</li>
</ul>

<h2 id="sponsor-boundary">Sponsor interaction boundary</h2>
<p>The only contract calls a live preflight makes are read-only views: pause flag, allowed target, allowed selector, per-transaction gas limit, vault status, sender grant flag, remaining budget, and the <code>checkPayment</code> preview. Each read is interpreted into a typed observation; an unreadable value is never defaulted to zero or a pass. <code>willPay</code> — the function that reserves quota — is never called by any preflight path. Signing and broadcasting are separate CLI commands: <code>sign</code> never broadcasts; <code>submit</code> never signs and requires the explicit <code>--broadcast</code> flag; without that flag it sends nothing.</p>

<h2 id="browser">Browser constraints</h2>
<ul>
<li>Strict Content-Security-Policy: <code>default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'</code>, plus <code>X-Content-Type-Options: nosniff</code>, <code>X-Frame-Options: DENY</code> and <code>Referrer-Policy: no-referrer</code>. No inline scripts, inline style attributes, or remote fonts/resources are used.</li>
<li>All API data is inserted into the page with escaping; dynamic strings are never written as raw HTML.</li>
<li>The Studio-to-Preflight handoff is held in page memory only. Nothing is written to localStorage, sessionStorage, cookies, or IndexedDB.</li>
<li>JSON export is generated client-side as a Blob download. Copy buttons use the clipboard API with a local fallback.</li>
<li>The topbar chip reports local API reachability from <code>GET /api/health</code>; it is not a wallet or network indicator.</li>
</ul>

<h2 id="invariants">Invariants preserved from R13.1–R13.5</h2>
<ul>
<li><strong>Evidence integrity and immutability.</strong> Results and evidence are produced once by the SDK and passed through unmodified; the web layer does not re-derive or rewrite verdicts.</li>
<li><strong>Verified sender only when verified.</strong> A sender address is rendered only when the SDK verification state is <code>VERIFIED</code>; failure, wrong-chain and indeterminate states withhold it.</li>
<li><strong>Payer authorization semantics.</strong> A 65-byte EOA payer signature that recovers to the payer is <code>PASS</code>; a contract payer is <code>DELEGATED</code> to <code>SPONSOR_PREVIEW</code> and never shown as <code>PASS</code>; empty or malformed authorization never becomes delegation or a pass.</li>
<li><strong>Signed-transaction immutability.</strong> The envelope evaluated is the envelope verified; decoding performs canonical round-trip checks and trailing bytes or non-canonical scalars are refused.</li>
<li><strong>Parity.</strong> The CLI <code>preflight</code> subcommand and the console's live endpoint both delegate to <code>runUnifiedPreflight</code>; the web layer contains no decision logic (pinned by tests).</li>
</ul>

<h2 id="secrets">Secrets handling</h2>
<div class="notice notice-warn"><div><strong>Never read, print, copy, expose, or modify <code>.env</code> in frontend code, documentation, logs, screenshots, or commits.</strong> It is listed in <code>.gitignore</code> so it cannot be staged by accident. Challenge wallet keys are used only by the separate CLI <code>sign</code> command from the process environment. The web server never serves files outside <code>public/</code>, never logs request bodies, and has no API-key or secret configuration surface.</div></div>

<h2 id="evidence-provenance">Evidence provenance and honesty</h2>
<ul>
<li><code>GET /api/evidence</code> is static: it contains one historical capture from 2026-12-10 at block 34,344,670 and compile-time constants. It performs no RPC and its observation state is a constant (<code>NOT_OBSERVED_BY_THIS_BUILD</code>, <code>liveChecksPerformedByThisBuild: 0</code>).</li>
<li>The historical <code>checkPayment</code> call used <code>sender = address(0)</code>; its result says nothing about any real sender's budget.</li>
<li>The recorded example envelopes and their recorded preflight summaries come from repository evidence files (<code>evidence/step2/</code>). They are shown as recorded examples, not as live state.</li>
<li>Four external broadcasts are recorded in repository reports: R18.1 transactions A, B and C (three owner-authorized external broadcasts) and Challenge 02 (the recorded <code>run(0)</code> bytes, broadcast externally later). R17.2 recorded the pre-broadcast "zero transactions" state; R18.1 supersedes that statement with the three executed broadcasts. These transactions were executed outside this build; the application did not sign, broadcast, or monitor them. They are displayed separately from preflight decisions.</li>
<li>The "Policies &gt; 36" or unpublished guide figures are not used; only measured evidence values are shown. Organizer acceptance is not claimed.</li>
</ul>

<h2 id="limitations">Limitations of this build</h2>
<ul>
<li><strong>No persistence or analytics history.</strong> There are no counters, trends, transaction histories, or uptime records. Analytics shows recorded evidence only.</li>
<li><strong>No authentication or multitenancy.</strong> The server is a local, single-user tool bound to loopback. <code>RAKSA_ALLOW_REMOTE=1</code> permits a routable bind only for operators who accept the exposure; no auth layer exists.</li>
<li><strong>Live preflight is opt-in and limited.</strong> Only the <code>challenge</code> sponsor role has a read path; <code>faucet</code> and <code>targeted</code> are <code>INCONCLUSIVE</code> / <code>SPONSOR_ROLE_UNSUPPORTED</code>. The configured chain is Pharos Atlantic (688689); the <code>local-test</code> profile exists to exercise verification/policy and is not Atlantic eligibility.</li>
<li><strong>No inclusion guarantee.</strong> An <code>APPROVED</code> live preflight describes one pinned block. State may change, and a transaction can still revert after inclusion (as the recorded Challenge 02 did).</li>
<li><strong>No registry, deployment service, or monitoring.</strong> The Deployments page is an information center; <code>/api/health</code> is local-process health only.</li>
<li><strong>No browser signing or broadcasting.</strong> By design, not as a missing feature.</li>
<li><strong>Not a security certification.</strong> The repository contains regression tests for the invariants above; that is not an external audit or certification.</li>
</ul>
`,
  },

  {
    slug: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'Operations',
    summary: 'Common failure states — disabled live mode, validation refusals, inconclusive decisions, CLI exit codes — and what to check.',
    body: `
<h2 id="live-disabled">Live mode is unavailable or returns 404</h2>
<ul>
<li><strong>Symptom:</strong> the console's Live mode button is disabled, <code>GET /api/config</code> shows <code>livePreflight.enabled: false</code>, or <code>POST /api/preflight/live</code> answers <code>404 NOT_FOUND</code>.</li>
<li><strong>Cause:</strong> live preflight is opt-in and off by default. When disabled the route is absent, not merely refused.</li>
<li><strong>Fix:</strong> restart the server with the exact environment value <code>RAKSA_LIVE_PREFLIGHT=1</code>:
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>RAKSA_LIVE_PREFLIGHT=1 node dist/web/server.js
</code></pre></div>
On PowerShell: <code>$env:RAKSA_LIVE_PREFLIGHT = "1"</code> before <code>node dist/web/server.js</code>. The variable is read at process start.</li>
</ul>

<h2 id="port">Port already in use or need a different port</h2>
<p>Default port is <code>4173</code> on <code>127.0.0.1</code>. Choose another port with <code>RAKSA_PORT</code>:</p>
<div class="code-block"><div class="code-head"><span>bash</span></div><pre><code>RAKSA_PORT=4180 node dist/web/server.js
</code></pre></div>
<p>PowerShell: <code>$env:RAKSA_PORT = "4180"; node dist/web/server.js</code>. An invalid value falls back to 4173.</p>

<h2 id="validation-errors">400 errors from the preflight endpoints</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Error</th><th>What to do</th></tr></thead>
<tbody>
<tr><td><code>REFUSED_MEMBER</code></td><td>Remove the named trust member (for example <code>sender</code>, <code>verdict</code>, <code>policy</code>, <code>transactionHash</code>, <code>chainId</code>). Send only <code>envelope</code>, <code>policyPresetId</code>, <code>chainProfileId</code> (plus <code>sponsorRole</code> for live).</td></tr>
<tr><td><code>UNKNOWN_MEMBER</code></td><td>Remove the unsupported member. The message lists the endpoint's accepted members.</td></tr>
<tr><td><code>ENVELOPE_NO_PREFIX</code> / <code>ENVELOPE_ODD_LENGTH</code> / <code>ENVELOPE_NOT_HEX</code> / <code>ENVELOPE_EMPTY</code></td><td>Supply a <code>0x</code>-prefixed, even-length hexadecimal signed <code>0x53</code> envelope. Copying from Studio avoids transcription errors.</td></tr>
<tr><td><code>ENVELOPE_TOO_LARGE</code> / <code>413 TOO_LARGE</code></td><td>Envelope exceeds the 2 MiB request cap.</td></tr>
<tr><td><code>POLICY_PRESET_UNKNOWN</code> / <code>CHAIN_PROFILE_UNKNOWN</code></td><td>Read the valid IDs from <code>GET /api/config</code>; do not hard-code IDs from an older build.</td></tr>
<tr><td><code>SPONSOR_ROLE_MISSING</code> / <code>SPONSOR_ROLE_UNKNOWN</code></td><td>The live endpoint requires <code>sponsorRole</code>: <code>faucet</code>, <code>challenge</code>, or <code>targeted</code>. Use <code>challenge</code> for the implemented read path.</td></tr>
<tr><td><code>INVALID_JSON</code></td><td>Fix the request body syntax; check quotes and trailing commas.</td></tr>
</tbody></table></div>

<h2 id="inconclusive">Live result is INCONCLUSIVE</h2>
<p><code>INCONCLUSIVE</code> means a mandatory check could not be evaluated. It is not a refusal and must never be read as approval.</p>
<div class="table-wrap"><table class="table">
<thead><tr><th>Reason code</th><th>Likely cause / check</th></tr></thead>
<tbody>
<tr><td><code>GAS_UNVERIFIABLE</code></td><td>Gas estimation reverted or could not be read at the pinned block. The recorded <code>run(0)</code> example returns this because the call reverts as written. Check the transaction itself; retrying may not change the outcome.</td></tr>
<tr><td><code>SIMULATION_UNVERIFIABLE</code> / <code>SPONSOR_PREVIEW_UNAVAILABLE</code> / <code>SPONSOR_STATE_UNAVAILABLE</code> / <code>SPONSOR_STATE_UNAVAILABLE</code></td><td>RPC transport problem, missing method, rate limit, or malformed response. Check connectivity to the configured Atlantic endpoint and retry later. An unreadable sponsor cap or preview never passes.</td></tr>
<tr><td><code>SNAPSHOT_UNAVAILABLE</code></td><td>No single consistent block could be pinned. Retry later.</td></tr>
<tr><td><code>SPONSOR_ROLE_UNSUPPORTED</code></td><td>The role is valid but this pipeline has no read path for it. Use <code>sponsorRole: "challenge"</code>.</td></tr>
<tr><td><code>CONTRACT_CREATION_UNSUPPORTED</code></td><td>The envelope deploys a contract (<code>to</code> is empty); there is no callee to estimate or simulate.</td></tr>
<tr><td><code>POLICY_INDETERMINATE</code></td><td>A mandatory policy rule could not be decided for this transaction (for example, <code>target-scoped</code> against a contract creation). Choose a preset whose rules are decidable or fix the transaction.</td></tr>
</tbody></table></div>

<h2 id="rejected">Live result is REJECTED</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Reason code</th><th>What to check</th></tr></thead>
<tbody>
<tr><td><code>ENVELOPE_INVALID</code></td><td>The envelope bytes are malformed, non-canonical, or fail signature recovery. Re-create the signed envelope; do not patch bytes by hand.</td></tr>
<tr><td><code>POLICY_REJECTED</code></td><td>A mandatory rule fails. For example, <code>transfer-gas</code> caps gas at 21,000 while the recorded vectors request 150,000; <code>sender-scoped</code> rejects senders not on its allowlist. Read the <code>POLICY</code> check detail.</td></tr>
<tr><td><code>CHAIN_MISMATCH</code></td><td>The envelope's chain ID does not match the selected profile (Atlantic 688689 vs local-test 1337).</td></tr>
<tr><td><code>SPONSOR_DECLINED</code> / <code>SPONSOR_GAS_PRICE_CAP_EXCEEDED</code></td><td>Sponsor state at the pinned block refuses the call (for example, paused, or <code>maxFeePerGas</code> above the vault's on-chain cap).</td></tr>
<tr><td><code>GAS_INSUFFICIENT</code> / <code>SIMULATION_REVERTED</code></td><td>The requested gas limit does not cover the estimate, or the call reverts at the pinned block. Fix the transaction parameters or calldata.</td></tr>
</tbody></table></div>

<h2 id="offline-issues">Offline result is not POLICY_APPROVED</h2>
<div class="table-wrap"><table class="table">
<thead><tr><th>Display state / evidence</th><th>Meaning / action</th></tr></thead>
<tbody>
<tr><td><code>INVALID_TRANSACTION</code> or <code>verification.state = VERIFICATION_FAILED</code></td><td>The hex was accepted by the boundary but the SDK could not verify the envelope. Check that it is a signed <code>0x53</code> envelope for the selected chain.</td></tr>
<tr><td><code>verification.state = VERIFIED_WRONG_CHAIN</code></td><td>The signature is valid but bound to another chain ID. Select the matching profile; a <code>local-test</code> vector is not Atlantic eligibility.</td></tr>
<tr><td><code>POLICY_DENIED</code></td><td>A rule failed; read <code>policy.ruleResults[]</code> and the failing rule id/message. Example: <code>transfer-gas</code> on a 150,000-gas envelope.</td></tr>
<tr><td><code>POLICY_INDETERMINATE</code></td><td>A mandatory rule could not be decided. Not an approval.</td></tr>
<tr><td><code>INDETERMINATE</code> / <code>INTERNAL_ERROR</code></td><td>The SDK could not reach a decision. Do not treat as approval. Check the reported code/stage/reason.</td></tr>
</tbody></table></div>

<h2 id="ui-issues">Console UI issues</h2>
<ul>
<li><strong>Topbar API chip says "Local API unreachable":</strong> the browser could not reach <code>/api/health</code>. Confirm the Node process is running and you opened the right port (<code>http://127.0.0.1:&lt;port&gt;/</code>). Use the page's Retry/Refresh action after restoring it.</li>
<li><strong>Copy button reports failure:</strong> clipboard access may be blocked in some headless or permission-restricted contexts. Select the text in the code block and copy manually.</li>
<li><strong>Unknown page route:</strong> the console shows a "Page not found" page with links to all seven areas. Valid routes are <code>#/dashboard</code>, <code>#/preflight</code>, <code>#/studio</code>, <code>#/analytics</code>, <code>#/deployments</code>, <code>#/settings</code>, and <code>#/docs</code> (with <code>#/docs/&lt;slug&gt;</code>).</li>
<li><strong>Changes to server code not reflected:</strong> rebuild with <code>npm run build</code> and restart <code>node dist/web/server.js</code>. Static files in <code>public/</code> are read per request and served with <code>Cache-Control: no-store</code>.</li>
</ul>

<h2 id="wallet-issues">Read-only wallet issues (Simple Mode)</h2>
<ul>
<li><strong>"No wallet provider was found":</strong> no EIP-1193 provider is injected in this browser context. Install a compatible wallet extension and reload, or use Developer Mode with a signed envelope. Nothing was signed or sent.</li>
<li><strong>Connection was rejected in the wallet:</strong> the request was declined (EIP-1193 code <code>4001</code>). RAKSA only ever asks for the account, chain ID and balance — never a signature — so declining is always safe.</li>
<li><strong>Unsupported network:</strong> the wallet is on a chain other than Pharos Atlantic Testnet (688689). Switch the wallet's network and reconnect; Simple Mode blocks the draft locally rather than evaluating against the wrong chain.</li>
<li><strong>Network unknown:</strong> the wallet's <code>eth_chainId</code> read failed or returned an unreadable value, so the chain cannot be compared with the expected one. RAKSA does not assume a chain the wallet never reported, so the draft is blocked. Use <em>Refresh account</em> and check the wallet is unlocked, then check the draft again. This is distinct from a wrong network — nothing was compared.</li>
<li><strong>PHRS balance shows "unavailable":</strong> the wallet refused or failed the <code>eth_getBalance</code> read. This is a wallet-side read failure and does not block Developer Mode.</li>
<li><strong>Disconnect does not clear the extension's own permission:</strong> RAKSA calls <code>wallet_revokePermissions</code> where supported and always clears its local state; some wallets keep their own connection until revoked in the extension.</li>
<li><strong>Draft says <code>DRAFT_UNVERIFIABLE</code>:</strong> the server has live reads disabled, so node chain ID, balance and gas estimate are <code>UNAVAILABLE</code>. Restart with <code>RAKSA_LIVE_PREFLIGHT=1</code> to let the draft consult the chain. A draft is never an approval in either case.</li>
</ul>

<h2 id="cli-issues">CLI issues</h2>
<ul>
<li><strong>Exit code 3:</strong> usage or configuration error — missing required flag, unreadable/invalid <code>--policy</code> JSON, or unknown command. Nothing was read or sent.</li>
<li><strong><code>submit</code> printed "nothing was broadcast":</strong> <code>--broadcast</code> was not supplied. This is the safety gate working; re-run with <code>--broadcast</code> only if you truly intend to broadcast.</li>
<li><strong>Exit code 1 vs 2:</strong> 1 = <code>REJECTED</code> (definitive), 2 = <code>INCONCLUSIVE</code> (undecided). Branch on these differently.</li>
<li><strong><code>receipt</code> prints null:</strong> the transaction is pending or was never sent. A null receipt is not a failure.</li>
<li><strong><code>sign</code> cannot find challenge wallet material:</strong> <code>sign</code> reads keys from the process environment. Load your local environment before running it; never pass keys on the command line or expose them to the web console. This documentation does not reproduce <code>.env</code> contents.</li>
</ul>

<h2 id="still-stuck">Still stuck?</h2>
<p>Check the raw response: every evaluation endpoint returns the exact evidence object used by the console. The <a href="#/docs/api-reference">API reference</a> lists every field, and <a href="#/docs/statuses-and-reason-codes">Statuses &amp; reason codes</a> defines every value.</p>
`,
  },
]);
