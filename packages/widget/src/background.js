/**
 * feature.agent for a web extension's service worker (Manifest V3).
 *
 *   import { installFeatureAgent } from './feature-agent/background.js';
 *   installFeatureAgent();
 *
 * It owns the account key (kept in the extension's storage, never given to a
 * page), talks to the feature.agent API, registers the features a person keeps
 * through the browser's userScripts API, and answers the calls running features
 * make (fa.store, fa.shared, fa.ai, fa.fetch). The panel people see is
 * content.js; this file has no UI.
 *
 * Call installFeatureAgent() at the top level of the service worker so its
 * listeners are in place when the worker wakes.
 */
import { wrapFeature } from './runtime.js';

const X = globalThis.browser || globalThis.chrome;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} [options]
 * @param {string} [options.api]            feature.agent server (default https://feature.agent.pit.world)
 * @param {boolean} [options.openOnAction]  toolbar icon opens the panel (default true)
 * @param {string} [options.contentScript]  path of content.js inside the extension, used to open the panel on tabs that were open before install
 * @param {string} [options.label]          a name for this install's key, shown in the dashboard
 */
export function installFeatureAgent(options = {}) {
  const cfg = { api: 'https://feature.agent.pit.world', openOnAction: true, contentScript: 'feature-agent/content.js', label: 'extension', ...options };
  cfg.api = cfg.api.replace(/\/+$/, '');

  /* ------------------------------------------------------- account -- */
  const stored = async () => (await X.storage.local.get('featureAgent')).featureAgent || {};
  const store = async (patch) => X.storage.local.set({ featureAgent: { ...(await stored()), ...patch } });

  let signing = null;
  /** The account key; the first call makes a free account (trial, no card, no email). */
  async function key() {
    const s = await stored();
    if (s.key) return s.key;
    signing ||= fetch(`${cfg.api}/api/v1/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: cfg.label }) })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.key) throw new Error(j.error || 'could not start a feature.agent account');
        await store({ key: j.key });
        return j.key;
      })
      .finally(() => { signing = null; });
    return signing;
  }

  async function api(path, { method = 'GET', body, retry = true } = {}) {
    const k = await key();
    const r = await fetch(`${cfg.api}/api/v1${path}`, {
      method, headers: { authorization: `Bearer ${k}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401 && retry) {
      // The key was revoked: start over with a fresh account rather than leaving the widget dead.
      await store({ key: null });
      return api(path, { method, body, retry: false });
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `feature.agent answered ${r.status}`), { status: r.status });
    return j;
  }

  /* --------------------------------------------------- userScripts -- */
  /** False until the person flips the browser's "Allow User Scripts" switch for this extension. */
  async function scriptsAllowed() {
    try {
      await X.userScripts.getScripts();
      return true;
    } catch {
      return false;
    }
  }

  /** What the runtime handler needs to know about a feature, by id (kept across worker restarts). */
  const known = new Map();
  const remember = (f) => known.set(f.id, { id: f.id, origin: f.origin, hosts: f.hosts || [], name: f.name });
  async function meta(id) {
    if (known.has(id)) return known.get(id);
    const cache = (await stored()).known || {};
    if (cache[id]) {
      known.set(id, cache[id]);
      return cache[id];
    }
    remember(await api(`/features/${encodeURIComponent(id)}`));
    return known.get(id);
  }

  let syncing = null;
  /** Make the browser's registered scripts match the features that are on. */
  function sync() {
    syncing ||= (async () => {
      if (!(await scriptsAllowed())) return { ok: false, reason: 'user scripts are not allowed yet' };
      const { features } = await api('/features?state=on&code=1');
      try {
        await X.userScripts.configureWorld({ messaging: true });
      } catch { /* older browsers: fa.store and friends will report that feature.agent did not answer */ }
      const mine = (await X.userScripts.getScripts()).map((s) => s.id).filter((id) => id.startsWith('fa-'));
      if (mine.length) await X.userScripts.unregister({ ids: mine });
      let registered = 0;
      for (const f of features) {
        remember(f);
        try {
          await X.userScripts.register([{ id: `fa-${f.id}`, matches: f.matches, js: [{ code: wrapFeature(f) }], runAt: 'document_idle', world: 'USER_SCRIPT' }]);
          registered++;
        } catch (e) {
          console.warn('[feature.agent] could not register', f.name, e);
        }
      }
      await store({ known: Object.fromEntries(known), syncedAt: Date.now() });
      return { ok: true, registered };
    })().finally(() => { syncing = null; });
    return syncing;
  }

  /** Run a feature in a tab right now (after a build, a change, or turning it on). */
  async function runIn(tabId, f) {
    remember(f);
    if (!(await scriptsAllowed())) return { ran: false, reason: 'allow' };
    try {
      await X.userScripts.configureWorld({ messaging: true });
    } catch { /* see sync() */ }
    if (typeof X.userScripts.execute === 'function') {
      await X.userScripts.execute({ target: { tabId }, js: [{ code: wrapFeature(f, { replace: true }) }], world: 'USER_SCRIPT' });
      return { ran: true };
    }
    return { ran: false, reason: 'reload' }; // older browsers run registered scripts on the next load only
  }

  /* ------------------------------------------------- panel messages -- */
  const UI = {
    config: async () => ({ api: cfg.api }),
    async state({ origin }) {
      const [me, list, allowed] = await Promise.all([api('/me'), api(`/features?origin=${encodeURIComponent(origin)}`), scriptsAllowed()]);
      return { api: cfg.api, account: me.account, quota: me.quota, checkout: me.checkout, signin: me.coinpay_signin, features: list.features, allowed, extensionId: X.runtime.id };
    },
    build: (a) => api('/features/build', { method: 'POST', body: a }),
    job: ({ id }) => api(`/jobs/${encodeURIComponent(id)}`),
    feature: ({ id }) => api(`/features/${encodeURIComponent(id)}`),
    versions: ({ id }) => api(`/features/${encodeURIComponent(id)}/versions`),
    async rollback({ id, version }, tab) {
      const f = await api(`/features/${encodeURIComponent(id)}/rollback`, { method: 'POST', body: { version } });
      if (f.state === 'on') await sync();
      return { feature: f, run: f.state === 'on' && tab ? await runIn(tab.id, f) : null };
    },
    async try({ id }, tab) {
      const f = await api(`/features/${encodeURIComponent(id)}`);
      return { feature: f, run: await runIn(tab.id, f) };
    },
    async set({ id, state }, tab) {
      const f = await api(`/features/${encodeURIComponent(id)}`, { method: 'PATCH', body: { state } });
      const synced = await sync();
      return { feature: f, synced, run: state === 'on' && tab ? await runIn(tab.id, f) : null };
    },
    async remove({ id }) {
      const r = await api(`/features/${encodeURIComponent(id)}`, { method: 'DELETE' });
      known.delete(id);
      await sync();
      return r;
    },
    share: ({ id, on }) => api(`/features/${encodeURIComponent(id)}/share`, { method: 'POST', body: { on } }),
    install: ({ slug }) => api(`/shared/${encodeURIComponent(slug)}/install`, { method: 'POST' }),
    /** Open a page of the site already signed in as this install's account (one-time link, the key never enters a URL). */
    async open({ next }) {
      const { url } = await api('/auth/web-link', { method: 'POST', body: { next: next || '/app' } });
      await X.tabs.create({ url });
      return { opened: true };
    },
    async settings() {
      // The "Allow User Scripts" switch lives on the extension's details page.
      await X.tabs.create({ url: `chrome://extensions/?id=${X.runtime.id}` }).catch(() => X.runtime.openOptionsPage?.());
      return { opened: true };
    },
    /** Sign in with CoinPay to carry features across devices: device flow, approved in a tab. */
    async signin() {
      const d = await api('/auth/device', { method: 'POST', body: { label: cfg.label } });
      await X.tabs.create({ url: d.verification_uri_complete });
      (async () => {
        const until = Date.now() + d.expires_in * 1000;
        while (Date.now() < until) {
          await sleep((d.interval || 3) * 1000);
          const r = await fetch(`${cfg.api}/api/v1/auth/device/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: d.device_code }) });
          const j = await r.json().catch(() => ({}));
          if (j.key) {
            await store({ key: j.key });
            known.clear();
            await sync();
            return;
          }
          if (j.error && j.error !== 'authorization_pending' && j.error !== 'slow_down') return;
        }
      })().catch((e) => console.warn('[feature.agent] sign-in', e));
      return { user_code: d.user_code };
    },
    sync,
  };

  /* ----------------------------------------------- feature runtime -- */
  async function runtimeCall(msg, sender) {
    const f = await meta(String(msg.feature || ''));
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : '');
    if (!f || origin !== f.origin) throw new Error('this feature does not belong to this page');
    const { op, args = {} } = msg;
    if (op === 'fetch') {
      const u = new URL(String(args.url));
      if (!/^https?:$/.test(u.protocol) || !f.hosts.includes(u.hostname)) throw new Error(`fa.fetch: ${u.hostname} is not one of this feature's hosts`);
      const init = args.init || {};
      const r = await fetch(u, { method: init.method || 'GET', headers: init.headers, body: init.body, credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(20_000) });
      return { ok: r.ok, status: r.status, text: (await r.text()).slice(0, 2_000_000) };
    }
    const rt = (o, a) => api(`/features/${encodeURIComponent(f.id)}/rt`, { method: 'POST', body: { op: o, args: a } });
    if (op === 'ai') {
      const { job } = await rt('ai', args);
      for (let i = 0; i < 80; i++) {
        await sleep(2500);
        const j = await api(`/jobs/${job}`);
        if (j.state === 'done') return j.result.text;
        if (j.state === 'failed') throw new Error(j.error || 'the model did not answer');
      }
      throw new Error('the model took too long');
    }
    return (await rt(op, args)).value;
  }

  const answer = (promise, sendResponse) => {
    promise.then((value) => sendResponse({ ok: true, value }), (e) => sendResponse({ ok: false, error: String(e?.message || e), status: e?.status }));
    return true; // the answer comes later
  };

  X.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.fa !== 'ui' || sender.id !== X.runtime.id) return undefined;
    const fn = UI[msg.op];
    if (!fn) return answer(Promise.reject(new Error(`unknown operation ${msg.op}`)), sendResponse);
    return answer(Promise.resolve().then(() => fn(msg.args || {}, sender.tab)), sendResponse);
  });

  // Calls from running features arrive on their own channel, so a page (or another
  // extension's content script) can never pose as a feature.
  X.runtime.onUserScriptMessage?.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.fa !== 'rt') return undefined;
    return answer(runtimeCall(msg, sender), sendResponse);
  });

  /* ------------------------------------------------------ plumbing -- */
  async function toggle(tab) {
    if (!tab?.id) return;
    try {
      await X.tabs.sendMessage(tab.id, { fa: 'toggle' });
    } catch {
      // The tab was open before the extension was installed (or reloaded): put the panel in now.
      try {
        await X.scripting.executeScript({ target: { tabId: tab.id }, files: [cfg.contentScript] });
        await X.tabs.sendMessage(tab.id, { fa: 'toggle' });
      } catch (e) {
        console.warn('[feature.agent] cannot open here (browser pages and the extension store do not allow it)', e);
      }
    }
  }
  if (cfg.openOnAction) X.action?.onClicked.addListener(toggle);
  X.commands?.onCommand.addListener((command, tab) => {
    if (command === 'feature-agent-toggle') toggle(tab);
  });

  const quietSync = () => sync().catch((e) => console.warn('[feature.agent] sync', e));
  X.runtime.onInstalled.addListener(() => {
    X.alarms?.create('feature-agent-sync', { periodInMinutes: 30 });
    quietSync();
  });
  X.runtime.onStartup.addListener(quietSync);
  X.alarms?.onAlarm.addListener((a) => {
    if (a.name === 'feature-agent-sync') quietSync();
  });

  return { sync, toggle, api };
}
