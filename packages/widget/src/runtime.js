/**
 * The wrapper every feature runs inside, and the `fa` object its code gets.
 *
 * One source for both ways a feature reaches a page: the extension (registered
 * through the browser's userScripts API, talking to the service worker) and the
 * standalone .user.js export (Tampermonkey / Violentmonkey, local storage only).
 * No imports: this file is used by the extension, the server and the CLI.
 */

export const RUNTIME_VERSION = 1;

/** How `call(op, args)` reaches the outside world, per transport. */
const TRANSPORT = {
  extension: `
const __rt = (globalThis.browser && globalThis.browser.runtime) || (globalThis.chrome && globalThis.chrome.runtime);
const call = (op, args) => Promise.resolve(__rt.sendMessage({ fa: 'rt', feature: F.id, op, args })).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || 'feature.agent did not answer');
  return r.value;
});`,
  userscript: `
const call = async (op, a) => {
  const [ns, verb] = op.split('.');
  if (ns === 'store') {
    const p = 'fa:';
    if (verb === 'get') { const v = GM_getValue(p + a.key); return v === undefined ? null : JSON.parse(v); }
    if (verb === 'set') { GM_setValue(p + a.key, JSON.stringify(a.value)); return true; }
    if (verb === 'delete') { GM_deleteValue(p + a.key); return true; }
    if (verb === 'list') return GM_listValues().filter((k) => k.startsWith(p)).map((k) => k.slice(p.length));
  }
  if (op === 'fetch') {
    return new Promise((resolve, reject) => {
      if (!F.hosts.includes(new URL(a.url).hostname)) return reject(new Error('fa.fetch: ' + new URL(a.url).hostname + ' is not one of this feature\\'s hosts'));
      GM_xmlhttpRequest({
        url: a.url, method: (a.init && a.init.method) || 'GET', headers: a.init && a.init.headers, data: a.init && a.init.body, anonymous: true,
        onload: (r) => resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, text: r.responseText }),
        onerror: () => reject(new Error('fa.fetch: the request failed')),
      });
    });
  }
  if (op === 'error') return null;
  throw new Error('fa.' + ns + ' needs the feature.agent extension (this is the standalone userscript export)');
};`,
};

/**
 * JavaScript source that runs one feature in a page.
 * @param {{id: string, root_id?: string, name: string, origin: string, hosts?: string[], js: string, css?: string}} f
 * @param {{transport?: 'extension'|'userscript', replace?: boolean}} [opts] replace: remove what an earlier run of this feature added, then run again (preview after a change)
 */
export function wrapFeature(f, { transport = 'extension', replace = false } = {}) {
  const F = { id: f.id, root: f.root_id || f.id, name: f.name, origin: f.origin, hosts: f.hosts || [], replace };
  return `(async () => {
"use strict";
const F = ${JSON.stringify(F)};
if (location.origin !== F.origin) return;
const cls = 'fa-' + F.root;
const g = globalThis;
g.__faRan = g.__faRan || {};
if (F.replace) document.querySelectorAll('.' + cls + ', style[data-fa="' + F.root + '"]').forEach((n) => n.remove());
else if (g.__faRan[F.root]) return;
g.__faRan[F.root] = true;
${TRANSPORT[transport] || TRANSPORT.extension}
const kv = (scope) => ({
  get: (key) => call(scope + '.get', { key: String(key) }),
  set: (key, value) => call(scope + '.set', { key: String(key), value }),
  delete: (key) => call(scope + '.delete', { key: String(key) }),
  list: () => call(scope + '.list', {}),
});
const fa = {
  id: F.id, name: F.name, className: cls,
  page: { get url() { return location.href; }, origin: location.origin, get title() { return document.title; } },
  root(tag) {
    let el = document.querySelector('.' + cls);
    if (!el) {
      el = document.createElement(tag || 'div');
      el.className = cls;
      (document.body || document.documentElement).appendChild(el);
    }
    return el;
  },
  store: kv('store'),
  shared: kv('shared'),
  ai: (prompt) => call('ai', { prompt: String(prompt) }),
  fetch: (url, init) => call('fetch', {
    url: String(url),
    init: init ? { method: init.method, headers: init.headers, body: typeof init.body === 'string' || init.body == null ? init.body : JSON.stringify(init.body) } : {},
  }).then((r) => ({ ok: r.ok, status: r.status, text: async () => r.text, json: async () => JSON.parse(r.text) })),
  toast(text, ms) {
    const t = document.createElement('div');
    t.className = cls;
    t.textContent = String(text);
    t.setAttribute('role', 'status');
    Object.assign(t.style, { position: 'fixed', left: '50%', bottom: '24px', transform: 'translateX(-50%)', zIndex: 2147483646, background: '#111', color: '#fff', padding: '10px 16px', borderRadius: '10px', font: '14px/1.4 system-ui, sans-serif', boxShadow: '0 6px 24px rgba(0,0,0,.3)', maxWidth: '80vw' });
    (document.body || document.documentElement).appendChild(t);
    setTimeout(() => t.remove(), ms || 3200);
  },
  onNavigate(fn) {
    let last = location.href;
    setInterval(() => {
      if (location.href === last) return;
      last = location.href;
      try { fn(last); } catch (e) { console.warn('[feature.agent] ' + F.name + ':', e); }
    }, 600);
  },
};
const css = ${JSON.stringify(f.css || '')};
if (css) {
  const s = document.createElement('style');
  s.dataset.fa = F.root;
  s.textContent = css;
  (document.head || document.documentElement).appendChild(s);
}
try {
  await (async function (fa) {
${f.js}
  })(fa);
} catch (e) {
  console.warn('[feature.agent] ' + F.name + ':', e);
  try { call('error', { message: String((e && e.message) || e).slice(0, 300) }).catch(() => {}); } catch (_) {}
}
})();`;
}

/** A feature as a standalone userscript for Tampermonkey / Violentmonkey. */
export function userscript(f, { site = 'https://feature.agent.pit.world/' } = {}) {
  const line = (k, v) => `// @${k.padEnd(12)} ${String(v).replace(/[\r\n]+/g, ' ')}`;
  const head = [
    '// ==UserScript==',
    line('name', f.name),
    line('namespace', site),
    line('version', `1.${f.version || 1}`),
    line('description', f.summary || f.name),
    ...(f.matches || []).map((m) => line('match', m)),
    ...['GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_listValues', 'GM_xmlhttpRequest'].map((x) => line('grant', x)),
    ...(f.hosts || []).map((h) => line('connect', h)),
    line('run-at', 'document-idle'),
    '// ==/UserScript==',
    `// Built with feature.agent (${site}). Standalone export: fa.store is local to this browser; fa.shared and fa.ai need the extension.`,
  ];
  return `${head.join('\n')}\n\n${wrapFeature(f, { transport: 'userscript' })}\n`;
}
