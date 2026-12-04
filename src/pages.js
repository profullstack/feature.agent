import { footerHtml } from '@profullstack/footer';
import { LIMITS, PLANS, TRIAL_DAYS } from './accounts.js';
import { TOOL_NAMES } from './mcp.js';
import { esc } from './util.js';
import { ASSET_V, HOST, NAME, SITE, VERSION } from './version.js';

let pitFooter = { html: '', at: 0 };
/** The pit.world network footer (Moshpit names and *.pit.world only). Cached 1 h; never blocks a page. */
async function pitWorldFooter() {
  if (Date.now() - pitFooter.at < 3600_000) return pitFooter.html;
  try {
    const r = await fetch(`https://pit.world/snippets/footer.html?site=${encodeURIComponent(HOST)}`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) pitFooter = { html: await r.text(), at: Date.now() };
    else pitFooter.at = Date.now() - 3000_000;
  } catch {
    pitFooter.at = Date.now() - 3000_000;
  }
  return pitFooter.html;
}

let ringFooter = { html: '', at: 0 };
/** Site links + the Profullstack webring row (server-rendered so the ring verifier sees it). */
async function siteFooter() {
  if (Date.now() - ringFooter.at < 900_000 && ringFooter.html) return ringFooter.html;
  try {
    const html = await footerHtml({
      site: SITE, name: NAME, since: 2026,
      links: [
        { label: 'Pricing', href: '/pricing' },
        { label: 'Docs', href: '/docs' },
        { label: 'Security', href: '/security' },
        { label: 'MCP', href: '/docs#mcp' },
        { label: 'llms.txt', href: '/llms.txt' },
      ],
    });
    ringFooter = { html, at: Date.now() };
  } catch {
    ringFooter = { html: '<footer class="site"><p>feature.agent · <a href="/docs">Docs</a> · <a href="/llms.txt">llms.txt</a></p></footer>', at: Date.now() - 600_000 };
  }
  return ringFooter.html;
}

// Site footer, then the webring row (both from @profullstack/footer), then the pit.world footer last.
async function foot() {
  const [ring, pit] = await Promise.all([siteFooter(), pitWorldFooter()]);
  return `${ring}${pit}`;
}

const LOGO = '<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="7" fill="currentColor" opacity=".14"/><rect x="3" y="3" width="26" height="26" rx="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 9v14M9 16h14" stroke="#ffb347" stroke-width="3.2" stroke-linecap="round"/></svg>';

function head(title, desc, { canonical = '', noindex = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
${canonical !== null ? `<link rel="canonical" href="${SITE}${canonical}">` : ''}${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="${SITE}${canonical || ''}">
<meta name="theme-color" content="#0b0f14"><link rel="icon" href="/static/icon.svg" type="image/svg+xml"><link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/static/site.css?v=${ASSET_V}">
<script type="module" data-webmcp src="https://cdn.jsdelivr.net/npm/@profullstack/webmcp@0/src/embed.js" data-mcp="/mcp"></script></head>`;
}

function nav(active = '') {
  const a = (href, label) => `<a href="${href}"${active === href ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="top"><a class="brand" href="/">${LOGO}<span>feature<b>.agent</b></span></a>
<nav>${a('/#install', 'Install')}${a('/pricing', 'Pricing')}${a('/security', 'Security')}${a('/docs', 'Docs')}<a class="btn small primary" href="/app">Dashboard</a></nav></header>`;
}

const usd = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

function planCards() {
  const L = LIMITS();
  return `<div class="pack featured"><h3>Trial</h3><p class="price">$0</p><p><b>${TRIAL_DAYS()} days</b>, ${L.trial.builds} features a day</p><p class="mute">No credit card. No email. Starts with your first build.</p></div>
<div class="pack"><h3>Free</h3><p class="price">$0</p><p><b>${L.free.builds} features a day</b>, forever</p><p class="mute">Everything you built keeps running.</p></div>
${PLANS.map((p) => `<div class="pack"><h3>${esc(p.label)}</h3><p class="price">${usd(p.cents)}</p><p><b>${L.pro.builds} features a day</b></p><p class="mute">${esc(p.blurb)}. Paid with crypto through CoinPay. Nothing renews by itself.</p></div>`).join('')}`;
}

const STORE = 'https://tronbrowser.dev/store/extension.html?slug=featureagent';
const INSTALL = `<div class="card"><h3 style="margin-top:0">Using TronBrowser?</h3>
<p>Install it in one click from the TronBrowser Store, with automatic updates. Then open the extension's <b>Details</b> and switch on <b>Allow User Scripts</b>.</p>
<p><a class="btn primary" href="${STORE}">Get it from the TronBrowser Store</a></p></div>
<h3>Any other Chromium browser</h3>
<ol class="install">
<li><a class="btn" href="/feature-agent-extension.zip">Download the extension</a> and unzip it.</li>
<li>Open <code>chrome://extensions</code> (Chrome, Edge, Brave, Arc), switch on <b>Developer mode</b>, choose <b>Load unpacked</b> and pick the unzipped folder.</li>
<li>Open the extension's <b>Details</b> and switch on <b>Allow User Scripts</b>. That is the browser's own switch for extensions that run scripts you approve.</li>
<li>Go to any site, click the feature.agent icon and say what you want.</li>
</ol>
<p class="mute small">Firefox 136 or newer: load <code>manifest.json</code> from <code>about:debugging</code> and allow the user scripts permission when asked. It is also in the <a href="${STORE}">TronBrowser Store</a>.</p>`;

export async function homePage() {
  const L = LIMITS();
  const title = 'feature.agent: add features to any website by describing them';
  const desc = `An AI widget for web extensions. Describe a feature, review the code, and it runs inside the page with the login you already have, hosted on c0mpute. No iframes. Free for ${TRIAL_DAYS()} days, no credit card.`;
  return `${head(title, desc, { canonical: '' })}<body>${nav()}
<main>
<section class="hero">
  <p class="eyebrow">AI feature builder for any website</p>
  <h1>Add the feature.<br>Skip the roadmap.</h1>
  <p class="lede">Open the widget on any site, say what is missing, and feature.agent writes it, hosts it on c0mpute and runs it inside the page with the login you already have. No iframes. No waiting for the vendor.</p>
  <p><a class="btn primary big" href="#install">Get the extension</a> <a class="btn big" href="/docs#widget">Put it in your own extension</a></p>
  <p class="mute small">Free for ${TRIAL_DAYS()} days, ${L.trial.builds} features a day. No credit card, no email. Then ${L.free.builds} a day free, forever.</p>
</section>

<section class="demo card">
  <p class="you"><b>You, on your helpdesk:</b> add a button on every ticket that drafts a reply from the customer's last three messages</p>
  <p class="it"><b>feature.agent:</b> <i>Draft reply button</i>. Adds "Draft reply" beside Send on <code>/tickets/*</code>. Calls this site with your signed-in session. Asks a language model. <span class="pill">Try it</span> <span class="pill">Keep it on</span> <span class="pill">Change it</span></p>
</section>

<section class="steps">
  <div><span>1</span><h3>Describe</h3><p>Click the icon on the page you want to improve and write one or two sentences. Point at an element if it helps.</p></div>
  <div><span>2</span><h3>Review</h3><p>You get a name, a summary, the code, where it runs, what it reads and every other site it talks to. Nothing runs before you say so.</p></div>
  <div><span>3</span><h3>Run it</h3><p>Try it on the page in front of you. Keep it on and it loads every time you visit, as part of the page, signed in as you.</p></div>
  <div><span>4</span><h3>Change, undo, share</h3><p>Ask for changes in plain words. Every version is kept, so one click goes back. Share a link and a teammate installs the same feature.</p></div>
</section>

<section class="features">
  <h2>What you get</h2>
  <div class="grid">
    <article><h3>In the page, not beside it</h3><p>Features are real elements in the site's own page: a button in the toolbar, a column in the table, a panel in the sidebar. No iframe, no overlay app.</p></article>
    <article><h3>Your session, already there</h3><p>The feature runs where you are signed in, so it can call the site's own API as you. No API keys to paste, no OAuth app to register.</p></article>
    <article><h3>A backend included</h3><p>Each feature gets storage on c0mpute: values that follow you across browsers, values shared by everyone who installs it (comments, votes, counters), and a language model to call.</p></article>
    <article><h3>Checked before you see it</h3><p>Generated code is parsed and screened: no eval, no hidden scripts, and any other site it wants to reach must be declared and shown to you.</p></article>
    <article><h3>Versions and rollback</h3><p>Every build and every edit is a version. Roll back from the widget, the dashboard, the CLI or your agent.</p></article>
    <article><h3>Drop-in widget</h3><p>Building your own extension? The widget is two files and one line in your service worker. It brings the builder, the review step and the runtime.</p></article>
    <article><h3>API, MCP, CLI, TUI</h3><p>Every action is an API call, an MCP tool for your AI agent, and a <code>feature-agent</code> command with a terminal dashboard.</p></article>
    <article><h3>Take it with you</h3><p>Export any feature as a standalone userscript for Tampermonkey or Violentmonkey. Your features are yours.</p></article>
    <article><h3>Runs on c0mpute</h3><p>Open models on the c0mpute peer network write the code, with a hosted model as the fallback when the network is busy. The app and its data are replicated across c0mpute nodes.</p></article>
  </div>
</section>

<section id="install">
  <h2>Install</h2>
  ${INSTALL}
</section>

<section class="pricing-teaser">
  <h2>Free to start, cheap to keep</h2>
  <p class="lede">No credit card at any point. The trial needs nothing from you, and Pro is paid with crypto for a fixed number of days.</p>
  <div class="packs">${planCards()}</div>
  <p><a href="/pricing">How the limits work</a></p>
</section>

<section class="faq">
  <h2>Questions</h2>
  <details><summary>Do I need a credit card or an account?</summary><p>No. The extension makes a private account key on first use and the ${TRIAL_DAYS()}-day trial starts with your first build. Sign in with CoinPay later if you want the same features on another device.</p></details>
  <details><summary>What happens after the trial?</summary><p>You move to the free plan: ${L.free.builds} new features or changes a day. Everything you already built keeps running.</p></details>
  <details><summary>What does it send when I ask for a feature?</summary><p>Your request and the structure of the page: tags, ids, classes and short labels such as button text. Values typed into form fields are never included. The request goes to our server and on to the model that writes the code, which is usually a peer node on the c0mpute network, so do not build on a page whose labels themselves are confidential.</p></details>
  <details><summary>Is running generated code safe?</summary><p>The full account is in the <a href="/security">security report</a>. Treat it like any script you install: read the summary and the code before you turn it on. feature.agent screens the code, lists what it reads and who it talks to, limits it to the one site it was built for, and sends requests to other sites without your cookies. It is a review aid, not a sandbox.</p></details>
  <details><summary>Which browsers?</summary><p>Chrome, Edge, Brave and other Chromium browsers from version 120, and Firefox from 136. They need the browser's "Allow User Scripts" switch, which is how browsers let an extension run code you approved.</p></details>
  <details><summary>Will a site update break my feature?</summary><p>It can, if the site changes the part of the page the feature attaches to. Open the widget and say "it stopped showing up": the next build reads the new page.</p></details>
  <details><summary>Which AI writes the code?</summary><p>Open models served by the c0mpute peer network first. If c0mpute cannot answer in time, a hosted model takes over so you are not left waiting.</p></details>
</section>
</main>
${await foot()}</body></html>`;
}

export async function pricingPage({ checkout }) {
  const L = LIMITS();
  const desc = `feature.agent pricing: free for ${TRIAL_DAYS()} days with no credit card, then ${L.free.builds} features a day free, or Pro from ${usd(PLANS[0].cents)} paid with crypto.`;
  return `${head('Pricing · feature.agent', desc, { canonical: 'pricing' })}<body>${nav('/pricing')}<main>
<h1>Pricing</h1>
<p class="lede">No credit card required, ever. Start building now; decide later.</p>
<div class="packs">${planCards()}</div>
<div id="buy" class="card"${checkout ? '' : ' hidden'}>
  <h2>Get Pro</h2>
  <p>Pay with crypto through CoinPay. Days are added to your account as soon as the payment confirms; buying again adds to the end.</p>
  <p>${PLANS.map((p) => `<button class="btn primary" data-plan="${p.id}">${esc(p.label)} · ${usd(p.cents)}</button>`).join(' ')}</p>
  <p id="buymsg" class="mute small"></p>
</div>
${checkout ? '' : '<p class="card mute">Buying Pro opens shortly. Until then the trial and the free plan work in full.</p>'}
<h2>How the limits work</h2>
<table><thead><tr><th></th><th>Trial (${TRIAL_DAYS()} days)</th><th>Free</th><th>Pro</th></tr></thead><tbody>
<tr><td>Features built or changed per day</td><td>${L.trial.builds}</td><td>${L.free.builds}</td><td>${L.pro.builds}</td></tr>
<tr><td>AI calls your running features make per day</td><td>${L.trial.ai}</td><td>${L.free.ai}</td><td>${L.pro.ai}</td></tr>
<tr><td>Features kept running</td><td>all</td><td>all</td><td>all</td></tr>
<tr><td>Hosted storage, versions, sharing, export</td><td>yes</td><td>yes</td><td>yes</td></tr>
</tbody></table>
<ul>
<li>A build counts only when it produces a feature that passed its checks. Failed tries are free.</li>
<li>Days run on UTC. Limits reset at midnight UTC.</li>
<li>The trial starts with your first build and needs no email and no card.</li>
<li>Pro is a fixed number of days. Nothing renews by itself and there is nothing to cancel.</li>
</ul>
<script type="module">
const msg = document.getElementById('buymsg');
for (const b of document.querySelectorAll('[data-plan]')) b.addEventListener('click', async () => {
  msg.textContent = 'Opening checkout…';
  let r = await fetch('/api/v1/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan: b.dataset.plan }) });
  if (r.status === 401) { await fetch('/api/v1/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cookie: true, label: 'web' }) }); r = await fetch('/api/v1/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan: b.dataset.plan }) }); }
  const j = await r.json();
  if (j.url) location.href = j.url; else msg.textContent = j.error || 'That did not work.';
});
</script>
</main>${await foot()}</body></html>`;
}

export async function docsPage() {
  const desc = 'feature.agent docs: the drop-in widget for web extensions, the fa runtime API for features, the HTTP API, MCP server and CLI.';
  const ex = (s) => `<pre><code>${esc(s)}</code></pre>`;
  return `${head('Docs · feature.agent widget, API, MCP and CLI', desc, { canonical: 'docs' })}<body>${nav('/docs')}<main class="docs">
<h1>Docs</h1>
<p class="lede">The widget for extension authors, what a feature can do, and the same actions over HTTP, MCP and the terminal. Auth is one account key, <code>fa_…</code>, sent as <code>Authorization: Bearer</code>.</p>

<h2 id="widget">Put the widget in your own extension</h2>
<p>The widget is plain JavaScript with no build step. Copy three files into your extension (or install <code>@profullstack/feature-agent</code> and copy them from <code>node_modules</code>):</p>
<p><a href="/widget/content.js"><code>content.js</code></a> · <a href="/widget/background.js"><code>background.js</code></a> · <a href="/widget/runtime.js"><code>runtime.js</code></a></p>
${ex(`// manifest.json (Manifest V3)
{
  "permissions": ["userScripts", "storage", "activeTab", "scripting", "alarms"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background.js", "type": "module" },
  "content_scripts": [{ "matches": ["<all_urls>"], "js": ["feature-agent/content.js"], "run_at": "document_idle" }],
  "action": {}
}

// background.js (your service worker)
import { installFeatureAgent } from './feature-agent/background.js';
installFeatureAgent();              // options: { api: '${SITE.replace(/\/$/, '')}', openOnAction: true }`)}
<p>That is all: clicking your toolbar icon opens the builder on the current page, features people keep are registered through the browser's <code>userScripts</code> API, and the account key lives in the extension's own storage, never in a page. Set <code>openOnAction: false</code> and send <code>{fa: 'toggle'}</code> to a tab to open it from your own UI. Narrow <code>host_permissions</code> and the content script <code>matches</code> if your extension only covers some sites.</p>

<h2 id="fa">What a feature can do</h2>
<p>A feature is one script (plus styles) that runs after the page loads, on the paths it was built for, inside the site's own page. Its code gets one object:</p>
<table><tbody>
<tr><td><code>fa.root(tag)</code></td><td>the feature's own container element, created once</td></tr>
<tr><td><code>fa.store.get/set/delete/list</code></td><td>JSON values saved for this person on c0mpute, the same in every browser they use</td></tr>
<tr><td><code>fa.shared.get/set/delete/list</code></td><td>JSON values shared by everyone who installs the feature</td></tr>
<tr><td><code>fa.ai(prompt)</code></td><td>a short answer from a language model</td></tr>
<tr><td><code>fa.fetch(url, init)</code></td><td>another site, only the hosts the feature declared, sent without cookies</td></tr>
<tr><td><code>fetch('/api/…')</code></td><td>the site itself, with the person's signed-in session, as any script in the page</td></tr>
<tr><td><code>fa.toast(text)</code> · <code>fa.onNavigate(fn)</code> · <code>fa.page</code></td><td>a message, single-page-app navigation, the current address</td></tr>
</tbody></table>
<p>Limits: 60 KB of script, 500 stored keys per person and 5,000 shared keys per feature, 64 KB per value.</p>

<h2 id="keys">Get a key</h2>
${ex(`curl -s -X POST ${SITE}api/v1/signup -H 'content-type: application/json' -d '{"label":"my script"}'`)}
<p>The answer has <code>key</code>. It is a full account with the ${TRIAL_DAYS()}-day trial. No email, no card.</p>

<h2 id="build">Build a feature</h2>
${ex(`curl -s -X POST ${SITE}api/v1/features/build \\
  -H "authorization: Bearer $FA_KEY" -H 'content-type: application/json' \\
  -d '{"url":"https://news.ycombinator.com/","prompt":"add a button in the header that hides stories I have already opened"}'
# -> {"job":"…","state":"running"}   then:
curl -s ${SITE}api/v1/jobs/JOB_ID -H "authorization: Bearer $FA_KEY"`)}
<p>Poll the job every few seconds until <code>state</code> is <code>done</code> (the result has the feature) or <code>failed</code> (not counted). Send <code>page</code> with an outline of the page if you have the live DOM; without it the public page at <code>url</code> is read. Pass <code>feature_id</code> to change an existing feature.</p>

<h2 id="endpoints">Endpoints</h2>
<table><tbody>
<tr><td><code>POST /api/v1/signup</code></td><td>a new account key (trial)</td></tr>
<tr><td><code>GET /api/v1/me</code></td><td>plan, what is left today, keys</td></tr>
<tr><td><code>GET /api/v1/plans</code></td><td>limits and prices (no key needed)</td></tr>
<tr><td><code>POST /api/v1/features/build</code></td><td><code>{url, prompt, page?, selection?, feature_id?}</code> → job</td></tr>
<tr><td><code>GET /api/v1/jobs/:id</code></td><td>state, step, result</td></tr>
<tr><td><code>GET /api/v1/features?origin=&amp;state=&amp;code=1</code></td><td>your features</td></tr>
<tr><td><code>GET/PATCH/DELETE /api/v1/features/:id</code></td><td>PATCH <code>{state: "on"|"off"}</code>, or <code>{name, js, css, hosts, paths}</code> to edit by hand</td></tr>
<tr><td><code>GET /api/v1/features/:id/versions</code> · <code>POST …/rollback</code></td><td><code>{version}</code></td></tr>
<tr><td><code>POST /api/v1/features/:id/share</code></td><td><code>{on: true|false}</code> → <code>share_url</code></td></tr>
<tr><td><code>GET /api/v1/shared/:slug</code> · <code>POST …/install</code></td><td>read or copy a shared feature</td></tr>
<tr><td><code>GET /api/v1/features/:id/userscript</code></td><td>standalone <code>.user.js</code></td></tr>
<tr><td><code>POST /api/v1/features/:id/rt</code></td><td><code>{op, args}</code>: <code>store.get|set|delete|list</code>, <code>shared.*</code>, <code>ai</code> (→ job)</td></tr>
<tr><td><code>POST /api/v1/checkout</code></td><td><code>{"plan":"${PLANS.map((p) => p.id).join('|')}"}</code> → CoinPay checkout URL</td></tr>
</tbody></table>

<h2 id="mcp">MCP</h2>
<p>Streamable HTTP at <code>${SITE}mcp</code> with your key as the Bearer token. Tools: ${TOOL_NAMES.map((t) => `<code>${t}</code>`).join(' ')}.</p>
${ex(`claude mcp add --transport http feature-agent ${SITE}mcp --header "Authorization: Bearer $FA_KEY"`)}

<h2 id="cli">CLI and terminal dashboard</h2>
${ex(`curl -fsSL ${SITE}install.sh | sh
feature-agent                       # terminal dashboard (makes a free account on first use)
feature-agent build https://example.com/orders "add a CSV export button above the table" --on
feature-agent ls
feature-agent show <id> --code
feature-agent off <id>
feature-agent export <id>           # standalone userscript
feature-agent mcp                   # stdio MCP server for your agent`)}
<p class="mute">v${esc(VERSION)} · <a href="/llms.txt">llms.txt</a></p>
</main>${await foot()}</body></html>`;
}

export async function appPage({ oauth, checkout }) {
  return `${head('Dashboard · feature.agent', 'Your features.', { canonical: null, noindex: true })}<body class="app">${nav()}
<main id="view"><p class="mute">Loading…</p></main>
<div id="toast" role="status" aria-live="polite"></div>
<script>window.FA=${JSON.stringify({ oauth, checkout, plans: PLANS, site: SITE }).replace(/</g, '\\u003c')};</script>
<script type="module" src="/static/app.js?v=${ASSET_V}"></script>
</body></html>`;
}

export async function sharedPage(f) {
  if (!f) {
    return `${head('Not found · feature.agent', 'That shared feature does not exist.', { canonical: null, noindex: true })}<body>${nav()}<main class="narrow"><h1>Not here</h1><p>That shared feature does not exist, or its owner stopped sharing it.</p><p><a class="btn" href="/">What is feature.agent?</a></p></main>${await foot()}</body></html>`;
  }
  const slug = f.share_url.split('/').pop();
  const site = new URL(f.origin).host;
  return `${head(`${f.name} for ${site} · feature.agent`, f.summary || `A feature for ${site}, built with feature.agent.`, { canonical: `f/${slug}`, noindex: true })}<body>${nav()}<main class="docs">
<p class="eyebrow">A feature for ${esc(site)}</p>
<h1>${esc(f.name)}</h1>
<p class="lede">${esc(f.summary)}</p>
<p><button class="btn primary big" data-fa-install="${esc(slug)}">Install this feature</button> <span id="installmsg" class="mute small"></span></p>
<div class="card">
<p><b>Runs on:</b> ${f.matches.map((m) => `<code>${esc(m)}</code>`).join(' ')}</p>
${f.notes.length ? `<ul>${f.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p class="mute">It reads nothing but the page it is on and talks to no other site.</p>'}
<p class="mute small">Version ${f.version} · installed ${f.installs} time${f.installs === 1 ? '' : 's'}. It arrives switched off: read it, try it, then keep it on.</p>
</div>
<details class="card"><summary>Read the code</summary>${f.css ? `<h3>CSS</h3><pre><code>${esc(f.css)}</code></pre>` : ''}<h3>JavaScript</h3><pre><code>${esc(f.js)}</code></pre></details>
<script type="module">
const b = document.querySelector('[data-fa-install]'), msg = document.getElementById('installmsg');
b.addEventListener('click', () => {
  // The extension's content script handles the click on this site; without it, point at the install steps.
  if (!document.documentElement.dataset.featureAgent) { msg.innerHTML = 'You need the extension first: <a href="/#install">install it</a>, then come back to this page.'; }
});
document.addEventListener('feature-agent:installed', (e) => { msg.textContent = 'Installed. Open ' + ${JSON.stringify(site)} + ' and click the feature.agent icon to try it and turn it on.'; });
document.addEventListener('feature-agent:error', (e) => { msg.textContent = e.detail || 'That did not work.'; });
</script>
</main>${await foot()}</body></html>`;
}

/* ------------------------------------------------------ security -- */

/** The TronBrowser Store's scan of the published bundle (tron-ext-scanner-0.1.0, 0.1.0 bundle). Update on each store publish. */
const SCAN = {
  scanner: 'tron-ext-scanner-0.1.0', bundle: '0.1.0', date: '4 December 2026', label: 'suspicious',
  counts: { critical: 0, high: 1, medium: 1, low: 0 },
  findings: [
    { sev: 'high', rule: 'broad-host-access', what: 'Requests access to all sites', why: 'You choose which site to add a feature to, so the panel has to be able to open anywhere. A feature itself is registered for one site only.' },
    { sev: 'medium', rule: 'perm-scripting', what: 'Requests the "scripting" permission', why: 'Used once: to put the panel into a tab that was already open when you installed the extension.' },
  ],
};

const PERMS = [
  ['userScripts', 'Runs the features you approved. The browser keeps this behind its own "Allow User Scripts" switch, which you turn on yourself.'],
  ['<all_urls>', 'Lets the panel open on whichever site you pick. No page is read until you open the panel and press Build.'],
  ['storage', 'Keeps your account key inside the extension. It is never written into a page.'],
  ['activeTab', 'Acts on the tab you are looking at when you click the icon.'],
  ['scripting', 'Adds the panel to tabs that were open before you installed.'],
  ['alarms', 'Re-syncs your switched-on features every 30 minutes.'],
];

const CHECKS = [
  'It must parse as JavaScript', 'No eval()', 'No new Function()', 'No import statements or dynamic import()', 'No extension APIs (chrome.*, browser.*)',
  'No document.write()', 'No <script> tags', 'No string timers', 'No inline on* handlers', 'No service workers',
  'Every other host it names must be declared, and is shown to you', 'At most 60 KB of script and 20 KB of styles',
];

const HOLDS = [
  'Nothing runs until you press Try or Keep.',
  'A feature runs on the one site it was built for, on the paths shown in its review. The runtime checks the address again before running.',
  'Your account key stays in the extension. Pages, and features, never see it.',
  'A page cannot pose as a feature: features talk to the extension on a channel pages do not have.',
  'Requests a feature makes to other sites go without your cookies, and only to hosts it declared.',
  'What you type into forms and the text of the page are not read when you ask for a feature. Only structure and labels are sent.',
  'Every build is a version. One click goes back.',
  'Account keys are stored hashed on the server.',
];

const NOT_GUARANTEED = [
  'It is not a sandbox. A feature you switch on can read the page it runs on and call that site as you, like any script in the page. Read it first.',
  'A model wrote the code. It can be wrong, and the checks catch dangerous patterns, not bugs.',
  'Button, link and heading labels on the page go to the model, which is usually a peer node on the c0mpute network. Do not build on a page whose labels are themselves confidential.',
  'Shared data is readable and writable by everyone who installs the same feature.',
  'A shared feature is someone else\'s code. It arrives switched off; review it like any other.',
  'The store scan marks the extension "suspicious" because it asks for all sites. That finding is correct and is explained above.',
  'No outside firm has audited this yet.',
];

const SEV = { critical: '#ff5d73', high: '#ffb347', medium: '#ffd27c', low: '#5eead4' };

function flowSvg() {
  const box = (x, title, sub, hot) => `<g><rect x="${x}" y="46" width="168" height="92" rx="14" fill="${hot ? '#ffb347' : '#141b25'}" stroke="${hot ? '#ffb347' : '#5eead4'}" stroke-width="3"/>
<text x="${x + 84}" y="86" text-anchor="middle" font-size="17" font-weight="800" fill="${hot ? '#0b0f14' : '#e8edf3'}">${title}</text>
<text x="${x + 84}" y="110" text-anchor="middle" font-size="12" fill="${hot ? '#0b0f14' : '#93a1b2'}">${sub}</text></g>`;
  const arrow = (x, label) => `<g><path d="M${x} 92h44" stroke="#ffb347" stroke-width="4" stroke-linecap="round"/><path d="M${x + 36} 82l12 10-12 10" fill="none" stroke="#ffb347" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<text x="${x + 24}" y="168" text-anchor="middle" font-size="11.5" fill="#93a1b2">${label}</text></g>`;
  return `<svg class="flow" viewBox="0 0 1040 190" role="img" aria-label="Where your data goes: the page, the panel, the extension, feature.agent on c0mpute, then the model. Only your request and the page structure cross from the extension onward.">
<text x="8" y="24" font-size="13" font-weight="700" fill="#5eead4" letter-spacing="1.5">STAYS IN YOUR BROWSER</text>
<text x="640" y="24" font-size="13" font-weight="700" fill="#ffb347" letter-spacing="1.5">LEAVES YOUR BROWSER</text>
<path d="M620 8v176" stroke="#25303d" stroke-width="2" stroke-dasharray="6 6"/>
${box(8, 'The page', 'your site, your login')}${arrow(182, 'structure')}
${box(232, 'The panel', 'closed shadow root')}${arrow(406, 'messages')}
${box(456, 'Extension', 'holds your key', true)}${arrow(630, 'request + structure')}
${box(680, 'feature.agent', 'on c0mpute, checks code')}${arrow(854, 'request + structure')}
${box(864, 'The model', 'peer node or fallback')}
</svg>`;
}

export async function securityPage() {
  const total = Object.values(SCAN.counts).reduce((a, b) => a + b, 0) || 1;
  const desc = 'feature.agent security report: what the extension can touch, where your data goes, what is checked before code runs, the store scan findings, and what is not guaranteed.';
  const li = (items, cls) => `<ul class="marks ${cls}">${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  return `${head('Security report · feature.agent', desc, { canonical: 'security' })}<body>${nav('/security')}<main class="docs sec">
<p class="eyebrow">Security report · extension ${esc(SCAN.bundle)} · ${esc(SCAN.date)}</p>
<h1>What it can touch,<br>and what it cannot.</h1>
<p class="lede">feature.agent runs code a model wrote, inside sites where you are signed in. That deserves a straight account: what is checked, what is guaranteed, and where the guarantees stop.</p>

<div class="tiles">
  <div class="tile ok"><b>0</b><span>critical findings in the store scan</span></div>
  <div class="tile warn"><b>${SCAN.counts.high + SCAN.counts.medium}</b><span>disclosed findings, explained below</span></div>
  <div class="tile"><b>1</b><span>site per feature, never more</span></div>
  <div class="tile"><b>0</b><span>typed values or page text read</span></div>
  <div class="tile"><b>${CHECKS.length}</b><span>checks before you see any code</span></div>
</div>

<h2>Where your data goes</h2>
<div class="card flowwrap">${flowSvg()}</div>
<p class="mute small">Your request and the page's structure (tags, ids, classes, labels of buttons, links and headings) cross the dotted line. Your account key, what you typed, and the page's text do not.</p>

<h2 id="scan">Store scan</h2>
<div class="card">
  <p>Scanned by the TronBrowser Store (<code>${esc(SCAN.scanner)}</code>). Publishable: <b>yes</b>, no critical findings. The store's label for it is <b>${esc(SCAN.label)}</b>, because of the first finding below.</p>
  <div class="sevbar" role="img" aria-label="${Object.entries(SCAN.counts).map(([k, v]) => `${v} ${k}`).join(', ')}">${Object.entries(SCAN.counts).map(([k, v]) => `<i style="flex:${Math.max(v, 0.35)};background:${v ? SEV[k] : '#25303d'}" title="${v} ${k}"></i>`).join('')}</div>
  <p class="sevkey">${Object.entries(SCAN.counts).map(([k, v]) => `<span><i style="background:${SEV[k]}"></i>${v} ${k}</span>`).join('')}</p>
  ${SCAN.findings.map((f) => `<div class="finding"><span class="sev" style="background:${SEV[f.sev]}">${f.sev}</span><div><b>${esc(f.what)}</b> <code>${esc(f.rule)}</code><p>${esc(f.why)}</p></div></div>`).join('')}
</div>

<h2 id="permissions">What the extension asks the browser for</h2>
<div class="perms">${PERMS.map(([p, why]) => `<div class="perm"><code>${esc(p)}</code><p>${esc(why)}</p></div>`).join('')}</div>

<h2 id="checks">Checked before you see any code</h2>
<p>Every build, every change and every hand edit goes through these. A build that fails is sent back to the model and is never stored or counted.</p>
${li(CHECKS, 'yes cols')}

<h2 id="holds">What holds</h2>
${li(HOLDS, 'yes')}

<h2 id="limits">What is not guaranteed</h2>
${li(NOT_GUARANTEED, 'no')}

<h2 id="tested">How this is tested</h2>
<p>On every change, the packaged extension is loaded into a real Chrome against a pretend signed-in site with a filled-in search box and a table of customer emails. The test fails if any of that text reaches the model, if anything runs before approval, if the feature appears twice, or if it still runs after being switched off. The source, the checks and the test are public: <a href="https://github.com/profullstack/feature.agent">github.com/profullstack/feature.agent</a>.</p>

<h2 id="report">Found a problem?</h2>
<p>Write to <a href="mailto:hello@profullstack.com">hello@profullstack.com</a> with what you did and what happened. Reports about a shared feature should include its link.</p>
<p class="mute">v${esc(VERSION)} · <a href="/docs">Docs</a></p>
</main>${await foot()}</body></html>`;
}

export function llmsTxt() {
  const L = LIMITS();
  return `# feature.agent

> Add features to any existing website by describing them. An AI widget for web extensions writes a small script and styles, shows them for review, and runs them inside the page (no iframes) with the visitor's own signed-in session. Each feature gets a hosted backend on c0mpute: per-person storage, shared storage, and a language model. Free for ${TRIAL_DAYS()} days with no credit card and no email; then ${L.free.builds} builds a day free, or Pro paid with crypto via CoinPay.

- Site: ${SITE}
- Docs (widget, fa runtime, API, MCP, CLI): ${SITE}docs
- Security report: ${SITE}security
- MCP (streamable HTTP, Bearer fa_ key): ${SITE}mcp
- Free account key: POST ${SITE}api/v1/signup
- Build: POST ${SITE}api/v1/features/build {"url":"https://example.com/page","prompt":"..."} then poll GET /api/v1/jobs/:id
- Turn on: PATCH ${SITE}api/v1/features/:id {"state":"on"} (the person's extension then runs it on that site)
- Extension: ${SITE}feature-agent-extension.zip (TronBrowser Store: ${STORE})
- Widget files for your own extension: ${SITE}widget/content.js, ${SITE}widget/background.js, ${SITE}widget/runtime.js
- Pricing: ${SITE}pricing (trial ${L.trial.builds}/day for ${TRIAL_DAYS()} days, free ${L.free.builds}/day, ${PLANS.map((p) => `${p.label} ${usd(p.cents)}`).join(', ')}; ${L.pro.builds}/day on Pro)
`;
}
