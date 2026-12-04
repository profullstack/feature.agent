/**
 * Building features.
 *
 * A build takes what the person asked for and the structure of the page they
 * are on, asks the model for one small script (plus styles), checks it
 * (src/lint.js), and stores it as a versioned feature. Nothing runs here: the
 * extension shows the result for review and only then registers it for the site.
 *
 * Builds are jobs (a model answers slower than the c0mpute gateway holds a
 * request). A build is counted against the day's allowance only when it works.
 */
import { all, one, run, tx } from './db.js';
import { check, count } from './accounts.js';
import { generate } from './ai.js';
import { cleanHosts, lint } from './lint.js';
import { safeFetch } from './net.js';
import { userscript } from '../packages/widget/src/runtime.js';
import { FaError, newId, now, parse, str } from './util.js';
import { SITE } from './version.js';

export const MAX_PROMPT = 2000;
export const MAX_PAGE = 16_000;
const PLACEHOLDER = /__FA__/g;

export const SYSTEM = `You write one small browser feature that is added to an existing website the person is looking at. Reply in exactly this format and nothing else:

NAME: <3 to 6 words>
SUMMARY: <one sentence: what the person will see and where>
PATHS: <comma-separated paths on this site where it runs, * is a wildcard, for example /* or /orders/*>
HOSTS: <other hostnames the code calls with fa.fetch, comma-separated, or none>
\`\`\`css
<styles; start every selector with .__FA__>
\`\`\`
\`\`\`js
<plain JavaScript>
\`\`\`

Rules for the JavaScript:
- It is the body of an async function that runs once after the page has loaded, on every matching page, with one variable in scope: fa. Top-level await works. No imports, no libraries, no frameworks, no eval, no <script> tags, no inline on* attributes (use addEventListener).
- Use the page structure below to decide where things go. Prefer stable selectors (ids, data attributes, roles, names, semantic tags) over generated class names. If the element you want is missing, fall back to a small floating button in a corner rather than doing nothing.
- Everything you add must sit inside an element with the class __FA__ (fa.root() gives you one), so your styles never touch the site's own elements. Never add the same thing twice.
- The site may be a single-page app: call fa.onNavigate(fn) to place things again after navigation.
- fetch() to this same site already carries the person's signed-in session, so the site's own API works. Never read or send cookies, passwords, tokens or typed form values anywhere else.
- Match the site's look: inherit fonts and colors, use currentColor, modest spacing. Keep it under 200 lines.

The fa object:
- fa.root(tag = 'div')  your container element (class __FA__), created once and appended to <body>; move it where you want it
- fa.store.get(key), fa.store.set(key, value), fa.store.delete(key), fa.store.list()  JSON values saved for this person, synced across their browsers (all return promises)
- fa.shared.get / set / delete / list  JSON values shared by everyone who installs this feature (comments, votes, counters)
- fa.ai(prompt)  promise of a short text answer from a language model; it can take up to a minute, so show a waiting state
- fa.fetch(url, {method, headers, body})  other sites listed under HOSTS only, sent without cookies; resolves to {ok, status, text(), json()}
- fa.toast(text)  a short message at the bottom of the page
- fa.onNavigate(fn)  fn(url) after the address changes
- fa.page  {url, origin, title}

Common mistakes to avoid:
- __FA__ is the class of your container only. Give the elements inside it plain class names (el.className = 'btn') and write CSS as .__FA__ .btn { }.
- fa.store values are JSON: save true or false, not the strings "true" or "false", and compare with === true.
- Read an attribute, then compare: el.getAttribute('aria-pressed') === 'true'. Never write !x === y.
- Check that an element exists before using it.

A complete example reply, for the request "add a button that hides the sidebar and remembers it":

NAME: Hide sidebar toggle
SUMMARY: Adds a Hide sidebar button at the top of the page that collapses the sidebar and remembers your choice.
PATHS: /*
HOSTS: none
\`\`\`css
.__FA__ { display: inline-block; margin: 0 8px; }
.__FA__ .btn { font: inherit; color: inherit; background: transparent; border: 1px solid currentColor; border-radius: 6px; padding: 2px 8px; cursor: pointer; }
\`\`\`
\`\`\`js
const root = fa.root('span');
const header = document.querySelector('header') || document.body;
header.prepend(root);
const btn = document.createElement('button');
btn.className = 'btn';
root.appendChild(btn);
let hidden = (await fa.store.get('hidden')) === true;
function apply() {
  const side = document.querySelector('aside, #sidebar, [role="complementary"]');
  if (side) side.style.display = hidden ? 'none' : '';
  btn.textContent = hidden ? 'Show sidebar' : 'Hide sidebar';
}
btn.addEventListener('click', async () => {
  hidden = !hidden;
  apply();
  await fa.store.set('hidden', hidden);
});
apply();
fa.onNavigate(apply);
\`\`\``;

/* ------------------------------------------------------------ pages -- */

const KEEP_ATTR = ['id', 'class', 'role', 'name', 'type', 'placeholder', 'aria-label', 'data-testid', 'for', 'href'];
const DROP = /<(script|style|noscript|svg|template|iframe|canvas|video|audio|picture|head)\b[^>]*>[\s\S]*?<\/\1>/gi;
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'track']);
const INLINE = new Set(['b', 'i', 'em', 'strong', 'span', 'u', 'small', 'sup', 'sub', 'font', 'abbr', 'code', 'mark', 'time', 'br', 'wbr']);

/**
 * A page as an indented outline of its elements: tags, the attributes that make
 * good selectors, and a few words of visible text. Input values are never kept.
 * (The extension makes the same outline from the live DOM; this one is for
 * builds started from the API, CLI or MCP with only a URL.)
 */
export function outlineHtml(html, max = MAX_PAGE) {
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(DROP, '');
  const body = (/<body\b[^>]*>([\s\S]*)/i.exec(src) || [null, src])[1];
  const out = [];
  let depth = 0;
  let size = 0;
  const push = (line) => {
    if (size > max) return;
    const s = `${'  '.repeat(Math.min(depth, 12))}${line}`;
    size += s.length + 1;
    out.push(s);
  };
  for (const m of body.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g)) {
    if (size > max) break;
    if (m[3] !== undefined) {
      const t = m[3].replace(/\s+/g, ' ').trim();
      if (t.length > 1) push(`"${t.slice(0, 60)}${t.length > 60 ? '…' : ''}"`);
      continue;
    }
    const tag = m[1].toLowerCase();
    if (m[0][1] === '/') {
      if (!INLINE.has(tag) && !VOID.has(tag)) depth = Math.max(0, depth - 1);
      continue;
    }
    if (INLINE.has(tag)) continue;
    const attrs = [];
    for (const a of m[2].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const k = a[1].toLowerCase();
      if (!KEEP_ATTR.includes(k)) continue;
      let v = (a[2] ?? a[3] ?? a[4] ?? '').trim();
      if (!v) continue;
      if (k === 'class') v = v.split(/\s+/).slice(0, 4).join(' ');
      if (k === 'href') v = v.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0].slice(0, 60);
      attrs.push(`${k}="${v.slice(0, 70)}"`);
    }
    push(`<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[2])) depth++;
  }
  return out.join('\n').slice(0, max);
}

async function fetchOutline(url) {
  const r = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 1_500_000 });
  if (!r.ok) throw new FaError(`could not read ${url} (HTTP ${r.status}); build from the extension on that page instead`);
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(r.text) || [])[1] || '';
  return { page: outlineHtml(r.text), title: title.replace(/\s+/g, ' ').trim().slice(0, 120) };
}

/* ------------------------------------------------------------ reply -- */

/** The model's reply as fields, or a list of what is wrong with it. */
export function parseReply(text) {
  const t = String(text || '');
  const field = (name) => ((new RegExp(`^\\s*\\**${name}\\**\\s*:\\s*(.+)$`, 'im').exec(t) || [])[1] || '').replace(/`/g, '').replace(/^\*+\s*/, '').trim();
  const block = (langs) => {
    const m = new RegExp('```(?:' + langs + ')[^\\n]*\\n([\\s\\S]*?)```', 'i').exec(t)
      // A reply cut off at the token limit has no closing fence: take what is there.
      || new RegExp('```(?:' + langs + ')[^\\n]*\\n([\\s\\S]*)$', 'i').exec(t);
    return m ? m[1].trim() : '';
  };
  const js = block('js|javascript');
  const errors = [];
  if (!js) errors.push('the reply had no ```js block');
  const list = (v) => (/^(none|n\/a|-)?$/i.test(v) ? [] : v.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean));
  return {
    errors,
    name: str(field('NAME'), 60),
    summary: str(field('SUMMARY'), 240),
    paths: list(field('PATHS')),
    hosts: cleanHosts(list(field('HOSTS'))),
    css: block('css'),
    js,
  };
}

/** Browser match patterns for a site and the model's path patterns (never wider than the site). */
export function matchesFor(origin, paths = []) {
  const u = new URL(origin);
  const base = `${u.protocol}//${u.hostname}`; // match patterns carry no port; the runtime checks location.origin
  const ok = paths.map((p) => String(p).trim()).filter((p) => /^\/[\w\-./*%~+@:]*$/.test(p)).slice(0, 6);
  return [...new Set((ok.length ? ok : ['/*']).map((p) => `${base}${p}`))];
}

export function originOf(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    throw new FaError('url must be the full address of the page, for example https://example.com/orders');
  }
  if (!/^https?:$/.test(u.protocol)) throw new FaError('only http and https pages');
  return { origin: u.origin, path: u.pathname };
}

/* ------------------------------------------------------------- rows -- */

const shareUrl = (slug) => (slug ? `${SITE}f/${slug}` : null);

export function featureView(r, { code = true } = {}) {
  if (!r) return null;
  const v = {
    id: r.id, root_id: r.root_id, name: r.name, summary: r.summary, origin: r.origin, url: r.url || r.origin, matches: parse(r.matches, []), hosts: parse(r.hosts, []),
    notes: parse(r.notes, []), state: r.state, version: r.version, prompt: r.prompt, provider: r.provider, model: r.model,
    share_url: shareUrl(r.share_slug), installs: r.installs, created_at: r.created_at, updated_at: r.updated_at,
  };
  if (code) Object.assign(v, { js: r.js, css: r.css });
  return v;
}

const own = (account, id) => {
  const r = one('SELECT * FROM features WHERE id=? AND account_id=?', String(id || ''), account.id);
  if (!r) throw new FaError('no such feature', 404);
  return r;
};

export function listFeatures(account, { origin, state, code = false } = {}) {
  let sql = 'SELECT * FROM features WHERE account_id=?';
  const args = [account.id];
  if (origin) {
    sql += ' AND origin=?';
    args.push(String(origin));
  }
  if (state) {
    sql += ' AND state=?';
    args.push(String(state));
  }
  return all(`${sql} ORDER BY updated_at DESC LIMIT 500`, ...args).map((r) => featureView(r, { code }));
}

export const getFeature = (account, id) => featureView(own(account, id));

function saveVersion(f) {
  run('INSERT OR REPLACE INTO feature_versions (feature_id, version, name, summary, js, css, hosts, matches, prompt, at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    f.id, f.version, f.name, f.summary, f.js, f.css, f.hosts, f.matches, f.prompt, now());
}

export function patchFeature(account, id, patch = {}) {
  const f = own(account, id);
  const next = { ...f };
  if (patch.state !== undefined) {
    if (!['on', 'off'].includes(patch.state)) throw new FaError('state is "on" or "off"');
    next.state = patch.state;
  }
  if (patch.name !== undefined) next.name = str(patch.name, 60) || f.name;
  const codeChanged = patch.js !== undefined || patch.css !== undefined || patch.hosts !== undefined || patch.paths !== undefined;
  if (codeChanged) {
    if (patch.js !== undefined) next.js = String(patch.js).replace(PLACEHOLDER, `fa-${f.root_id}`);
    if (patch.css !== undefined) next.css = String(patch.css).replace(PLACEHOLDER, `fa-${f.root_id}`);
    const hosts = patch.hosts !== undefined ? cleanHosts(patch.hosts) : parse(f.hosts, []);
    if (patch.paths !== undefined) next.matches = JSON.stringify(matchesFor(f.origin, patch.paths));
    const { errors, notes } = lint({ js: next.js, css: next.css, origin: f.origin, hosts });
    if (errors.length) throw new FaError(`that edit was not saved: ${errors.join('; ')}`);
    next.hosts = JSON.stringify(hosts);
    next.notes = JSON.stringify(notes);
    next.version = f.version + 1;
    next.prompt = 'edited by hand';
  }
  tx(() => {
    run('UPDATE features SET state=?, name=?, js=?, css=?, hosts=?, notes=?, matches=?, version=?, prompt=?, updated_at=? WHERE id=?',
      next.state, next.name, next.js, next.css, next.hosts, next.notes, next.matches, next.version, next.prompt, now(), f.id);
    if (codeChanged) saveVersion(next);
  });
  return getFeature(account, id);
}

export function deleteFeature(account, id) {
  const f = own(account, id);
  tx(() => {
    run('DELETE FROM features WHERE id=?', f.id);
    run('DELETE FROM feature_versions WHERE feature_id=?', f.id);
    run("DELETE FROM kv WHERE root_id=? AND scope='store' AND owner=?", f.root_id, account.id);
    // Shared data goes when the last copy of the feature does.
    if (!one('SELECT 1 AS x FROM features WHERE root_id=?', f.root_id)) run('DELETE FROM kv WHERE root_id=?', f.root_id);
  });
  return { deleted: f.id };
}

export function versions(account, id) {
  const f = own(account, id);
  return all('SELECT version, name, summary, prompt, at FROM feature_versions WHERE feature_id=? ORDER BY version DESC', f.id);
}

export function rollback(account, id, version) {
  const f = own(account, id);
  const v = one('SELECT * FROM feature_versions WHERE feature_id=? AND version=?', f.id, Number(version));
  if (!v) throw new FaError('no such version', 404);
  const hosts = parse(v.hosts, []);
  const { notes } = lint({ js: v.js, css: v.css, origin: f.origin, hosts });
  const next = { ...f, name: v.name, summary: v.summary, js: v.js, css: v.css, hosts: v.hosts, matches: v.matches, version: f.version + 1, prompt: `rolled back to version ${v.version}` };
  tx(() => {
    run('UPDATE features SET name=?, summary=?, js=?, css=?, hosts=?, matches=?, notes=?, version=?, prompt=?, updated_at=? WHERE id=?',
      next.name, next.summary, next.js, next.css, next.hosts, next.matches, JSON.stringify(notes), next.version, next.prompt, now(), f.id);
    saveVersion(next);
  });
  return getFeature(account, id);
}

/* ------------------------------------------------------------ share -- */

export function share(account, id, on = true) {
  const f = own(account, id);
  if (!on) run('UPDATE features SET share_slug=NULL WHERE id=?', f.id);
  else if (!f.share_slug) run('UPDATE features SET share_slug=? WHERE id=?', newId(10), f.id);
  return getFeature(account, id);
}

export function sharedBySlug(slug) {
  const r = one('SELECT * FROM features WHERE share_slug=?', String(slug || ''));
  if (!r) throw new FaError('that shared feature does not exist (or was unshared)', 404);
  const v = featureView(r);
  delete v.prompt;
  delete v.state;
  return v;
}

/** A copy of a shared feature in your account, off until you review it and turn it on. */
export function installShared(account, slug) {
  const src = one('SELECT * FROM features WHERE share_slug=?', String(slug || ''));
  if (!src) throw new FaError('that shared feature does not exist (or was unshared)', 404);
  const mine = one('SELECT id FROM features WHERE account_id=? AND root_id=?', account.id, src.root_id);
  if (mine) return getFeature(account, mine.id);
  const id = newId(12);
  const t = now();
  const row = { ...src, id, version: 1, prompt: `installed from ${shareUrl(src.share_slug)}` };
  tx(() => {
    run(`INSERT INTO features (id, account_id, root_id, name, summary, origin, url, matches, js, css, hosts, notes, state, version, prompt, provider, model, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',1,?,?,?,?,?)`,
    id, account.id, src.root_id, src.name, src.summary, src.origin, src.url, src.matches, src.js, src.css, src.hosts, src.notes, row.prompt, src.provider, src.model, t, t);
    saveVersion(row);
    run('UPDATE features SET installs = installs + 1 WHERE id=?', src.id);
  });
  return getFeature(account, id);
}

export const exportUserscript = (account, id) => userscript(getFeature(account, id), { site: SITE });

/* ------------------------------------------------------------- jobs -- */

function newJob(accountId, kind, step) {
  const id = newId(14);
  const t = now();
  run('INSERT INTO jobs (id, account_id, kind, step, created_at, updated_at) VALUES (?,?,?,?,?,?)', id, accountId, kind, step, t, t);
  return id;
}
const setStep = (id, step) => run('UPDATE jobs SET step=?, updated_at=? WHERE id=?', step, now(), id);
const finish = (id, result) => run("UPDATE jobs SET state='done', step='Done', result=?, updated_at=? WHERE id=?", JSON.stringify(result), now(), id);
const fail = (id, error) => run("UPDATE jobs SET state='failed', error=?, updated_at=? WHERE id=?", str(error, 600), now(), id);

export function getJob(account, id) {
  const j = one('SELECT * FROM jobs WHERE id=? AND account_id=?', String(id || ''), account.id);
  if (!j) throw new FaError('no such job', 404);
  return { id: j.id, kind: j.kind, state: j.state, step: j.step, result: parse(j.result, null), error: j.error, created_at: j.created_at, updated_at: j.updated_at };
}

/** Jobs die with the process (a deploy restarts it): say so instead of leaving them running forever. */
export function recoverJobs() {
  run("UPDATE jobs SET state='failed', error='the server restarted while this was running; please try again (it was not counted)', updated_at=? WHERE state='running'", now());
  run('DELETE FROM jobs WHERE created_at < ?', now() - 7 * 86_400_000);
}

export function runJob(account, kind, step, work) {
  const running = one("SELECT count(*) AS n FROM jobs WHERE account_id=? AND state='running'", account.id).n;
  if (running >= 3) throw new FaError('three things are already running for you; wait for one to finish', 429);
  const id = newJob(account.id, kind, step);
  Promise.resolve()
    .then(() => work(id))
    .then((result) => finish(id, result))
    .catch((e) => {
      if (!(e instanceof FaError)) console.error(`${kind} job ${id} failed:`, e);
      fail(id, e instanceof FaError ? e.message : 'the model did not produce a working answer this time; please try again (it was not counted)');
    });
  return { job: id, state: 'running', poll: `${SITE}api/v1/jobs/${id}` };
}

/* ------------------------------------------------------------ build -- */

function userPrompt({ origin, path, title, prompt, page, selection, existing }) {
  const parts = [`Site: ${origin}`, `Page: ${path}${title ? ` ("${title}")` : ''}`];
  if (existing) {
    parts.push(`\nThis feature already exists and the person wants it changed. Keep what works, reply with the complete new version.\nCurrent name: ${existing.name}\nCurrent paths: ${parse(existing.matches, []).map((m) => m.replace(/^https?:\/\/[^/]+/, '')).join(', ')}\nCurrent hosts: ${parse(existing.hosts, []).join(', ') || 'none'}\nCurrent CSS:\n${existing.css}\nCurrent JavaScript:\n${existing.js}\n\nChange request: ${prompt}`);
  } else parts.push(`\nFeature request: ${prompt}`);
  if (selection?.selector) parts.push(`\nThe person pointed at this element: ${str(selection.selector, 300)}\n${str(selection.html, 1500)}`);
  parts.push(`\nPage structure (trimmed; text shortened; typed values removed):\n${page || '(not available: use a floating button)'}`);
  return parts.join('\n');
}

/**
 * Start a build (or a change to an existing feature). Returns {job}; poll it.
 * body: {prompt, url, title?, page?, selection?, feature_id?}
 */
export function startBuild(account, body = {}) {
  const prompt = str(body.prompt, MAX_PROMPT);
  if (prompt.length < 4) throw new FaError('say what the feature should do (prompt)');
  const existing = body.feature_id ? own(account, body.feature_id) : null;
  const url = String(body.url || existing?.url || existing?.origin || '');
  const { origin, path } = originOf(url);
  if (existing && existing.origin !== origin) throw new FaError(`that feature belongs to ${existing.origin}`);
  check(account, 'builds');
  const input = {
    origin, path, prompt, title: str(body.title, 120),
    page: String(body.page || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, MAX_PAGE),
    selection: body.selection && typeof body.selection === 'object' ? body.selection : null,
    existing,
  };
  return runJob(account, 'build', 'Reading the page', (job) => build(job, account, input, url));
}

async function build(job, account, input, url) {
  if (!input.page) {
    try {
      const o = await fetchOutline(url);
      input.page = o.page;
      input.title ||= o.title;
    } catch (e) {
      if (!(e instanceof FaError)) console.error('outline fetch failed', url, String(e?.message || e).slice(0, 160));
    }
  }
  const base = userPrompt(input);
  const id = input.existing?.id || newId(12);
  const root = input.existing?.root_id || id;
  let problems = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    setStep(job, attempt === 1 ? 'Writing the feature' : `Fixing it (try ${attempt} of 3)`);
    const user = problems.length ? `${base}\n\nYour previous reply was rejected:\n- ${problems.join('\n- ')}\nReply again in the exact format with that fixed.` : base;
    const r = await generate({ system: SYSTEM, user, maxTokens: 4500 });
    const p = parseReply(r.text);
    if (p.errors.length) {
      problems = p.errors;
      continue;
    }
    const js = p.js.replace(PLACEHOLDER, `fa-${root}`);
    const css = p.css.replace(PLACEHOLDER, `fa-${root}`);
    setStep(job, 'Checking it');
    const { errors, notes } = lint({ js, css, origin: input.origin, hosts: p.hosts });
    if (errors.length) {
      problems = errors;
      continue;
    }
    const t = now();
    const row = {
      id, root_id: root, name: p.name || input.existing?.name || 'New feature', summary: p.summary, js, css,
      hosts: JSON.stringify(p.hosts), matches: JSON.stringify(matchesFor(input.origin, p.paths)), prompt: input.prompt,
      version: (input.existing?.version || 0) + 1,
    };
    tx(() => {
      if (input.existing) {
        run('UPDATE features SET name=?, summary=?, js=?, css=?, hosts=?, notes=?, matches=?, version=?, prompt=?, provider=?, model=?, updated_at=? WHERE id=?',
          row.name, row.summary, js, css, row.hosts, JSON.stringify(notes), row.matches, row.version, row.prompt, r.provider, r.model, t, id);
      } else {
        run(`INSERT INTO features (id, account_id, root_id, name, summary, origin, url, matches, js, css, hosts, notes, state, version, prompt, provider, model, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',1,?,?,?,?,?)`,
        id, account.id, root, row.name, row.summary, input.origin, `${input.origin}${input.path}`, row.matches, js, css, row.hosts, JSON.stringify(notes), row.prompt, r.provider, r.model, t, t);
      }
      saveVersion(row);
      count(account.id, 'builds');
    });
    return { feature: getFeature(account, id), provider: r.provider, model: r.model, attempts: attempt };
  }
  throw new FaError(`the model could not write a working version of that (${problems[0] || 'no usable reply'}). Try saying it another way; this try was not counted.`, 422);
}
