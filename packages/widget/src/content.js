/**
 * feature.agent: the builder panel, as a content script.
 *
 * A classic script with no imports, so an extension lists it under
 * content_scripts as is. The panel is a custom element with a closed shadow
 * root added to the page itself (no iframe); the page's styles cannot reach in
 * and the panel's cannot leak out. It never holds the account key: everything
 * goes through the extension's service worker (background.js).
 *
 * What leaves the page when someone asks for a feature: their request and an
 * outline of the page's structure (tags, ids, classes, short labels of buttons,
 * links and headings). Typed values and body text are never read.
 */
(() => {
  if (globalThis.__featureAgentWidget) return;
  const X = globalThis.browser || globalThis.chrome;
  if (!X || !X.runtime || !X.runtime.id || window.top !== window) return;
  globalThis.__featureAgentWidget = true;

  const send = (op, args) => Promise.resolve(X.runtime.sendMessage({ fa: 'ui', op, args })).then((r) => {
    if (!r || !r.ok) throw Object.assign(new Error((r && r.error) || 'feature.agent did not answer. Reload the extension and try again.'), { status: r && r.status });
    return r.value;
  });
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TAG = 'feature-agent-widget';

  /* -------------------------------------------------- page outline -- */
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO', 'PICTURE', 'HEAD', 'LINK', 'META', 'BR', 'WBR', TAG.toUpperCase()]);
  const KEEP = ['id', 'class', 'role', 'name', 'type', 'placeholder', 'aria-label', 'data-testid', 'for', 'href'];
  // Only these carry their words: they are labels, not the person's data.
  const LABELS = new Set(['BUTTON', 'A', 'LABEL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TH', 'SUMMARY', 'LEGEND', 'CAPTION', 'TITLE']);

  function describe(el) {
    const attrs = [];
    for (const k of KEEP) {
      let v = el.getAttribute(k);
      if (!v) continue;
      v = v.trim();
      if (k === 'class') v = v.split(/\s+/).slice(0, 4).join(' ');
      if (k === 'href') {
        try {
          v = new URL(v, location.href).pathname.slice(0, 60);
        } catch {
          continue;
        }
      }
      if (v) attrs.push(`${k}="${v.slice(0, 70).replace(/"/g, "'")}"`);
    }
    return `<${el.tagName.toLowerCase()}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
  }

  function outline(max = 15000) {
    const out = [];
    let size = 0;
    let nodes = 0;
    const walk = (el, depth) => {
      if (size > max || nodes > 3000 || SKIP.has(el.tagName) || el.hidden || el.getAttribute('aria-hidden') === 'true') return;
      nodes++;
      let line = `${'  '.repeat(Math.min(depth, 12))}${describe(el)}`;
      if (LABELS.has(el.tagName)) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (t) line += ` "${t.slice(0, 50)}${t.length > 50 ? '…' : ''}"`;
      }
      size += line.length + 1;
      out.push(line);
      if (el.tagName === 'svg' || el.tagName === 'SVG') return;
      // Long lists and tables repeat: three rows show the pattern.
      const kids = [...el.children];
      const same = kids.length > 6 && kids.every((k) => k.tagName === kids[0].tagName);
      for (const k of same ? kids.slice(0, 3) : kids) walk(k, depth + 1);
      if (same) {
        const more = `${'  '.repeat(Math.min(depth + 1, 12))}(${kids.length - 3} more <${kids[0].tagName.toLowerCase()}> like these)`;
        size += more.length + 1;
        out.push(more);
      }
    };
    if (document.body) walk(document.body, 0);
    return out.join('\n').slice(0, max);
  }

  function cssPath(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement && parts.length < 6; n = n.parentElement) {
      if (n.id && /^[A-Za-z][\w-]*$/.test(n.id)) {
        parts.unshift(`#${n.id}`);
        break;
      }
      let s = n.tagName.toLowerCase();
      const cls = [...n.classList].filter((c) => /^[A-Za-z][\w-]*$/.test(c)).slice(0, 2);
      if (cls.length) s += `.${cls.join('.')}`;
      const sibs = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (sibs.length > 1) s += `:nth-of-type(${sibs.indexOf(n) + 1})`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }

  /** The picked element's markup with its words and values taken out. */
  function skeleton(el) {
    const c = el.cloneNode(true);
    const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const t of texts) {
      const label = t.parentElement && LABELS.has(t.parentElement.tagName);
      t.nodeValue = label ? t.nodeValue.replace(/\s+/g, ' ').slice(0, 50) : t.nodeValue.trim() ? '…' : '';
    }
    for (const n of c.querySelectorAll('*')) {
      for (const a of [...n.attributes]) if (!KEEP.includes(a.name)) n.removeAttribute(a.name);
    }
    for (const a of [...c.attributes]) if (!KEEP.includes(a.name)) c.removeAttribute(a.name);
    return c.outerHTML.slice(0, 1500);
  }

  /* --------------------------------------------------------- panel -- */
  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.p{position:fixed;top:14px;right:14px;width:392px;max-width:calc(100vw - 28px);max-height:calc(100vh - 28px);overflow:auto;z-index:2147483647;
  background:#10161e;color:#e8edf3;border:1px solid #2a3644;border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.45);
  font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color-scheme:dark}
.h{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #212b37;position:sticky;top:0;background:#10161e;border-radius:16px 16px 0 0}
.h b{font-size:15px}.h b i{color:#ffb347;font-style:normal}
.h .host{color:#93a1b2;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.x{background:none;border:0;color:#93a1b2;font-size:20px;line-height:1;cursor:pointer;padding:2px 6px;border-radius:8px}
.x:hover{color:#fff;background:#1b2531}
.b{padding:12px 14px}
.q{color:#93a1b2;font-size:12px;margin:0 0 10px}
.q a,.f a,.note a{color:#ffb347}
textarea{width:100%;min-height:74px;resize:vertical;font:inherit;color:inherit;background:#0b0f14;border:1px solid #2a3644;border-radius:10px;padding:9px 11px}
textarea:focus{outline:2px solid #ffb34766;border-color:transparent}
.row{display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap}
button.btn{font:inherit;font-weight:600;border:1px solid #2a3644;background:#18212c;color:#e8edf3;padding:7px 12px;border-radius:9px;cursor:pointer}
button.btn:hover{border-color:#ffb347}
button.btn.go{background:#ffb347;color:#0b0f14;border-color:transparent}
button.btn.sm{padding:3px 9px;font-size:12px;font-weight:500}
button.btn:disabled{opacity:.5;cursor:not-allowed}
.grow{flex:1}
.chip{font-size:12px;background:#18212c;border:1px solid #2a3644;border-radius:999px;padding:2px 9px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.note{background:#18212c;border:1px solid #2a3644;border-radius:10px;padding:9px 11px;margin:0 0 10px;font-size:13px}
.note.warn{border-color:#ffd27c}.note.bad{border-color:#ff7a8a;color:#ffc2c9}
.card{border:1px solid #ffb347;border-radius:12px;padding:11px 12px;margin:0 0 12px;background:#141c26}
.card h3{margin:0 0 4px;font-size:16px}
.card p{margin:4px 0}
.card ul{margin:6px 0;padding-left:18px;color:#c6d0db;font-size:13px}
.mute{color:#93a1b2;font-size:12px}
details{margin:6px 0}summary{cursor:pointer;color:#93a1b2;font-size:13px}
pre{background:#0b0f14;border:1px solid #212b37;border-radius:8px;padding:8px;overflow:auto;max-height:240px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre;margin:6px 0}
h4{margin:14px 0 6px;font-size:12px;color:#93a1b2;text-transform:uppercase;letter-spacing:.08em}
.it{display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-top:1px solid #212b37}
.it .n{flex:1;min-width:0}.it .n b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.it .acts{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}
.sw{appearance:none;width:34px;height:20px;border-radius:999px;background:#2a3644;position:relative;cursor:pointer;flex:none;margin:2px 0 0;border:0}
.sw:after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#93a1b2;transition:left .15s}
.sw:checked{background:#2e7d5b}.sw:checked:after{left:16px;background:#fff}
.f{padding:10px 14px;border-top:1px solid #212b37;color:#93a1b2;font-size:12px;display:flex;gap:12px;flex-wrap:wrap}
.f button{background:none;border:0;color:#ffb347;font:inherit;cursor:pointer;padding:0}
.spin{display:inline-block;width:12px;height:12px;border:2px solid #ffb347;border-right-color:transparent;border-radius:50%;animation:s .8s linear infinite;vertical-align:-1px;margin-right:6px}
@keyframes s{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
`;

  let host = null;
  let root = null;
  let open = false;
  let st = null; // {account, quota, features, allowed, ...} from the service worker
  const ui = { draft: '', busy: null, error: '', notice: '', review: null, changing: null, selection: null, codeFor: null, code: null };

  function planLine() {
    if (!st) return '';
    const a = st.account;
    const q = st.quota;
    const plan = a.plan === 'trial' ? `Free trial, ${a.trial_days_left} day${a.trial_days_left === 1 ? '' : 's'} left` : a.plan === 'pro' ? `Pro, ${a.pro_days_left} day${a.pro_days_left === 1 ? '' : 's'} left` : 'Free plan';
    const more = a.plan === 'pro' ? '' : a.plan === 'trial' ? ' No card needed.' : ' <button data-act="open" data-next="/pricing#buy">Get more</button>';
    return `${esc(plan)} · ${q.left.builds} of ${q.limits.builds} features left today.${more}`;
  }

  function notesList(f) {
    const where = `<li>Runs on ${f.matches.map((m) => `<code>${esc(m.replace(/^https?:\/\//, ''))}</code>`).join(', ')}</li>`;
    return `<ul>${where}${(f.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
  }

  function reviewCard() {
    const f = ui.review;
    if (!f) return '';
    return `<div class="card"><h3>${esc(f.name)}</h3><p>${esc(f.summary)}</p>${notesList(f)}
<details><summary>Read the code (version ${f.version})</summary>${f.css ? `<pre>${esc(f.css)}</pre>` : ''}<pre>${esc(f.js)}</pre></details>
<div class="row"><button class="btn go" data-act="keep" data-id="${esc(f.id)}">${f.state === 'on' ? 'Update it' : 'Keep it on'}</button>
<button class="btn" data-act="try" data-id="${esc(f.id)}">Try it now</button>
<button class="btn" data-act="change" data-id="${esc(f.id)}">Change it</button>
<button class="btn" data-act="dismiss">${f.state === 'on' ? 'Close' : 'Not now'}</button></div>
<p class="mute">Nothing runs until you choose. It stays in your list, switched off, if you close this.</p></div>`;
  }

  function featureRow(f) {
    const code = ui.codeFor === f.id && ui.code ? `<details open><summary>Code (version ${ui.code.version})</summary>${ui.code.css ? `<pre>${esc(ui.code.css)}</pre>` : ''}<pre>${esc(ui.code.js)}</pre></details>` : '';
    return `<div class="it"><input class="sw" type="checkbox" role="switch" aria-label="${esc(f.name)} on this site" data-act="switch" data-id="${esc(f.id)}"${f.state === 'on' ? ' checked' : ''}>
<div class="n"><b>${esc(f.name)}</b><span class="mute">${esc(f.summary)}</span>
<div class="acts"><button class="btn sm" data-act="try" data-id="${esc(f.id)}">Try</button><button class="btn sm" data-act="change" data-id="${esc(f.id)}">Change</button><button class="btn sm" data-act="code" data-id="${esc(f.id)}">Code</button><button class="btn sm" data-act="share" data-id="${esc(f.id)}">${f.share_url ? 'Unshare' : 'Share'}</button><button class="btn sm" data-act="remove" data-id="${esc(f.id)}">Delete</button></div>
${f.share_url ? `<span class="mute">Shared at ${esc(f.share_url)}</span>` : ''}${code}</div></div>`;
  }

  function render() {
    if (!root) return;
    const focused = root.activeElement && root.activeElement.tagName === 'TEXTAREA';
    const changing = ui.changing && st && st.features.find((f) => f.id === ui.changing);
    const body = !st
      ? `<p class="q"><span class="spin"></span>Starting…</p>${ui.error ? `<div class="note bad">${esc(ui.error)}</div>` : ''}`
      : `${st.allowed ? '' : `<div class="note warn"><b>One switch to flip.</b> To run features, open this extension's details and turn on <b>Allow User Scripts</b>, then reload this page. You can build and read features before that. <button class="btn sm" data-act="settings">Open the extension's details</button></div>`}
<p class="q">${planLine()}</p>
${ui.notice ? `<div class="note">${ui.notice}</div>` : ''}
${ui.error ? `<div class="note bad">${esc(ui.error)}</div>` : ''}
${reviewCard()}
<label class="mute" for="fa-prompt">${changing ? `Change "${esc(changing.name)}": what should be different?` : 'What should this site do that it does not?'}</label>
<textarea id="fa-prompt" placeholder="${changing ? 'Make the button smaller and put it next to Search' : 'Add a button above the table that downloads the visible rows as CSV'}"${ui.busy ? ' disabled' : ''}>${esc(ui.draft)}</textarea>
${ui.selection ? `<div class="row"><span class="chip" title="${esc(ui.selection.selector)}">Pointing at: ${esc(ui.selection.selector)}</span><button class="btn sm" data-act="unpick">Clear</button></div>` : ''}
<div class="row"><button class="btn go" data-act="build"${ui.busy ? ' disabled' : ''}>${ui.busy ? `<span class="spin"></span>${esc(ui.busy)}` : changing ? 'Change it' : 'Build it'}</button>
<button class="btn" data-act="pick"${ui.busy ? ' disabled' : ''}>Point at something</button>
${changing ? '<button class="btn" data-act="cancelchange">Cancel</button>' : ''}</div>
<p class="mute" style="margin-top:8px">Sends your request and this page's structure (tags, ids, button and heading labels). Never what you typed or the page's text.</p>
${st.features.length ? `<h4>On ${esc(location.host)}</h4>${st.features.map(featureRow).join('')}` : ''}`;
    root.querySelector('.b').innerHTML = body;
    root.querySelector('.f').innerHTML = st
      ? `<button data-act="open" data-next="/app">Dashboard</button><button data-act="open" data-next="/pricing">Pricing</button>${st.account.coinpay || !st.signin ? '' : '<button data-act="signin">Sign in to sync devices</button>'}<a href="${esc(st.api)}/docs" target="_blank" rel="noopener" style="color:#93a1b2">Docs</a>`
      : '';
    if (focused) {
      const t = root.querySelector('textarea');
      if (t) {
        t.focus();
        t.setSelectionRange(t.value.length, t.value.length);
      }
    }
  }

  async function refresh() {
    try {
      st = await send('state', { origin: location.origin });
      ui.error = '';
    } catch (e) {
      ui.error = e.message;
    }
    render();
  }

  function mount() {
    if (host) return;
    host = document.createElement(TAG);
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><div class="p" role="dialog" aria-label="feature.agent"><div class="h"><b>feature<i>.agent</i></b><span class="host">${esc(location.host)}</span><button class="x" data-act="close" aria-label="Close">×</button></div><div class="b"></div><div class="f"></div></div>`;
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('input', (e) => {
      if (e.target.id === 'fa-prompt') ui.draft = e.target.value;
    });
    root.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the page's own shortcuts must not fire while typing here
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.id === 'fa-prompt') build();
      if (e.key === 'Escape') show(false);
    });
    for (const t of ['keyup', 'keypress']) root.addEventListener(t, (e) => e.stopPropagation());
    document.documentElement.appendChild(host);
  }

  function show(on) {
    open = on;
    if (on) {
      mount();
      host.style.display = '';
      render();
      refresh().then(() => {
        const t = root.querySelector('textarea');
        if (t) t.focus();
      });
    } else if (host) host.style.display = 'none';
  }

  /* -------------------------------------------------------- actions -- */
  const ranMessage = (r, name) => {
    if (!r) return '';
    if (r.ran) return `${esc(name)} is running on this page now.`;
    if (r.reason === 'reload') return `${esc(name)} is on. Reload this page to see it.`;
    return `${esc(name)} is saved. Turn on <b>Allow User Scripts</b> for this extension to run it.`;
  };

  async function build() {
    if (ui.busy) return;
    const prompt = ui.draft.trim();
    if (prompt.length < 4) {
      ui.error = 'Say what the feature should do.';
      return render();
    }
    ui.error = '';
    ui.notice = '';
    ui.busy = 'Reading the page';
    render();
    try {
      const { job } = await send('build', { prompt, url: location.href, title: document.title.slice(0, 120), page: outline(), selection: ui.selection, feature_id: ui.changing || undefined });
      for (;;) {
        await sleep(2500);
        const j = await send('job', { id: job });
        if (j.state === 'running') {
          if (j.step !== ui.busy) {
            ui.busy = j.step || 'Working';
            render();
          }
          continue;
        }
        if (j.state === 'failed') throw new Error(j.error || 'That did not work. Try again.');
        ui.review = j.result.feature;
        ui.draft = '';
        ui.changing = null;
        ui.selection = null;
        break;
      }
    } catch (e) {
      ui.error = e.message;
    }
    ui.busy = null;
    await refresh();
  }

  function pick() {
    host.style.display = 'none';
    const box = document.createElement('div');
    Object.assign(box.style, { position: 'fixed', zIndex: 2147483646, pointerEvents: 'none', border: '2px solid #ffb347', background: 'rgba(255,179,71,.14)', borderRadius: '4px', transition: 'all .05s' });
    document.documentElement.appendChild(box);
    let target = null;
    const move = (e) => {
      target = e.target;
      if (!target || target === host) return;
      const r = target.getBoundingClientRect();
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    const done = (el) => {
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key, true);
      box.remove();
      if (el) ui.selection = { selector: cssPath(el), html: skeleton(el) };
      host.style.display = '';
      render();
    };
    const click = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      done(target);
    };
    const key = (e) => {
      if (e.key === 'Escape') done(null);
    };
    document.addEventListener('mousemove', move, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
  }

  async function act(name, id, el) {
    const f = st && st.features.find((x) => x.id === id);
    if (name === 'close') return show(false);
    if (name === 'build') return build();
    if (name === 'pick') return pick();
    if (name === 'unpick') ui.selection = null;
    else if (name === 'dismiss') ui.review = null;
    else if (name === 'cancelchange') ui.changing = null;
    else if (name === 'change') {
      ui.changing = id;
      ui.review = null;
    } else if (name === 'settings') await send('settings');
    else if (name === 'open') await send('open', { next: el.dataset.next });
    else if (name === 'signin') {
      const r = await send('signin');
      ui.notice = `A tab opened to sign in. Confirm the code <b>${esc(r.user_code)}</b> there. What you built here comes with you.`;
    } else if (name === 'try') {
      const r = await send('try', { id });
      ui.notice = r.run.ran ? `${esc(r.feature.name)} is running on this page for a look. It is not kept on until you say so.` : ranMessage(r.run, r.feature.name);
    } else if (name === 'keep') {
      const r = await send('set', { id, state: 'on' });
      ui.review = null;
      ui.notice = ranMessage(r.run, r.feature.name);
    } else if (name === 'code') {
      if (ui.codeFor === id) ui.codeFor = null;
      else {
        ui.code = await send('feature', { id });
        ui.codeFor = id;
      }
    } else if (name === 'share') {
      const r = await send('share', { id, on: !(f && f.share_url) });
      ui.notice = r.share_url ? `Anyone with this link can install it: <a href="${esc(r.share_url)}" target="_blank" rel="noopener">${esc(r.share_url)}</a>` : 'It is no longer shared.';
    } else if (name === 'remove') {
      if (!confirm(`Delete "${f ? f.name : 'this feature'}" and the data it saved for you?`)) return undefined;
      await send('remove', { id });
      if (ui.review && ui.review.id === id) ui.review = null;
      ui.notice = 'Deleted. Reload the page to clear what it added.';
    }
    return refresh();
  }

  function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el || el.dataset.act === 'switch') return;
    ui.error = '';
    act(el.dataset.act, el.dataset.id, el).catch((err) => {
      ui.error = err.message;
      render();
    });
  }

  function onChange(e) {
    const el = e.target;
    if (el.dataset.act !== 'switch') return;
    ui.error = '';
    send('set', { id: el.dataset.id, state: el.checked ? 'on' : 'off' })
      .then((r) => {
        ui.notice = el.checked ? ranMessage(r.run, r.feature.name) : `${esc(r.feature.name)} is off. Reload the page to clear what it added.`;
        return refresh();
      })
      .catch((err) => {
        ui.error = err.message;
        el.checked = !el.checked;
        render();
      });
  }

  /* ------------------------------------------------------- wiring -- */
  X.runtime.onMessage.addListener((msg) => {
    if (msg && msg.fa === 'toggle') show(!open);
  });

  // On feature.agent's own site: let "Install this feature" buttons on shared pages work.
  send('config').then(({ api }) => {
    if (location.origin !== new URL(api).origin) return;
    document.documentElement.dataset.featureAgent = '1';
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-fa-install]');
      if (!b) return;
      send('install', { slug: b.dataset.faInstall }).then(
        (f) => document.dispatchEvent(new CustomEvent('feature-agent:installed', { detail: f.name })),
        (err) => document.dispatchEvent(new CustomEvent('feature-agent:error', { detail: err.message })),
      );
    });
  }).catch(() => {});
})();
