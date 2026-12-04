#!/usr/bin/env node
/**
 * The whole loop in a real browser: the packaged extension loaded into Chrome,
 * a pretend site with a signed-in session, a feature asked for in the panel,
 * reviewed, tried, kept, and still there (and still signed in) after a reload.
 *
 *   node scripts/build-extension.mjs --api http://127.0.0.1:18787 && node test/e2e/browser.mjs
 *
 * The model is stubbed, so this checks the product and not what a model writes.
 * Needs Chrome 138+ (CHROME_PATH, default /usr/bin/google-chrome).
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import puppeteer from 'puppeteer-core';
import { one, open } from '../../src/db.js';

const API_PORT = Number(process.env.E2E_API_PORT || 18787);
const SITE_PORT = Number(process.env.E2E_SITE_PORT || 18788);
const SHOT = process.env.SHOT_DIR || '';
process.env.SITE_URL = `http://127.0.0.1:${API_PORT}/`;
open(':memory:');
const { app } = await import('../../src/app.js');
const { setAi } = await import('../../src/ai.js');

const REPLY = `NAME: CSV export button
SUMMARY: Adds a Download CSV button to the orders toolbar and shows who is signed in.
PATHS: /orders*
HOSTS: none
\`\`\`css
.__FA__ { display: inline-flex; gap: 8px; align-items: center; margin-left: 12px; }
.__FA__ button { font: inherit; padding: 4px 10px; }
\`\`\`
\`\`\`js
const root = fa.root('span');
document.querySelector('#toolbar').appendChild(root);
const me = await (await fetch('/api/me')).json();
const who = document.createElement('span');
who.className = 'who';
who.textContent = 'Signed in as ' + me.name;
const b = document.createElement('button');
b.textContent = 'Download CSV';
b.addEventListener('click', async () => {
  const rows = [...document.querySelectorAll('#orders tr')].length;
  await fa.store.set('lastExport', { rows });
  b.textContent = 'Exported ' + rows + ' rows';
});
root.append(b, who);
\`\`\``;
let asked = null;
setAi(async (req) => {
  asked = req;
  return { text: REPLY, provider: 'stub', model: 'stub-1' };
});

// A pretend SaaS: /login sets a session cookie, /api/me only answers with it.
const site = createServer((req, res) => {
  const signedIn = /sid=ada/.test(req.headers.cookie || '');
  if (req.url === '/login') {
    res.writeHead(302, { 'set-cookie': 'sid=ada; Path=/; HttpOnly', location: '/orders' });
    return res.end();
  }
  if (req.url === '/api/me') {
    res.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(signedIn ? { name: 'Ada' } : { error: 'sign in' }));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'" });
  return res.end(`<!doctype html><html><head><title>Orders · Acme</title></head><body style="font:16px system-ui;margin:40px">
<h1>Orders</h1><div id="toolbar"><button id="refresh">Refresh</button></div>
<form><input name="q" placeholder="Search orders" value="top secret search"></form>
<table id="orders"><tr><th>Order</th><th>Customer</th></tr><tr><td>1001</td><td>private-customer@example.com</td></tr><tr><td>1002</td><td>someone-else@example.com</td></tr></table>
</body></html>`);
});

const apiServer = serve({ fetch: app.fetch, port: API_PORT, hostname: '127.0.0.1' });
await new Promise((r) => site.listen(SITE_PORT, '127.0.0.1', r));

const profile = fileURLToPath(new URL('../../.tmp-e2e-profile', import.meta.url));
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true, pipe: true, enableExtensions: true, userDataDir: profile,
  args: ['--no-sandbox', '--window-size=1280,900'],
  defaultViewport: { width: 1280, height: 900 },
});
const step = (s) => console.log(`  ✓ ${s}`);
let failed = null;
try {
  const extId = await browser.installExtension(fileURLToPath(new URL('../../dist/extension', import.meta.url)));
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extId), { timeout: 15_000 });
  const sw = await swTarget.worker();
  step(`extension loaded (${extId})`);

  // The person's one switch: Allow User Scripts (flipped here the way the extensions page does it).
  const ext = await browser.newPage();
  await ext.goto('chrome://extensions/');
  await ext.evaluate(async (id) => {
    await new Promise((r) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, userScriptsAccess: true }, r));
  }, extId);
  await ext.close();
  assert.equal(await sw.evaluate(async () => { try { await chrome.userScripts.getScripts(); return true; } catch { return false; } }), true);
  step('user scripts allowed');

  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/login`);
  await page.waitForSelector('#orders');
  const cdp = await page.createCDPSession();
  const shadow = async () => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (n) => (n.localName === 'feature-agent-widget' ? n : (n.children || []).map(find).find(Boolean));
    const host = find(root);
    return host?.shadowRoots?.[0]?.nodeId || null;
  };
  const q = async (sel) => {
    const rootId = await shadow();
    if (!rootId) return 0;
    return (await cdp.send('DOM.querySelector', { nodeId: rootId, selector: sel })).nodeId;
  };
  const html = async (sel) => {
    const id = await q(sel);
    return id ? (await cdp.send('DOM.getOuterHTML', { nodeId: id })).outerHTML : '';
  };
  const until = async (what, fn, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn().catch(() => null);
      if (v) return v;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  const click = async (sel) => {
    const id = await until(sel, () => q(sel));
    await cdp.send('DOM.scrollIntoViewIfNeeded', { nodeId: id });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId: id });
    await page.mouse.click((model.content[0] + model.content[4]) / 2, (model.content[1] + model.content[5]) / 2);
  };
  const toggle = () => sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.tabs.sendMessage(tab.id, { fa: 'toggle' });
  });

  await page.bringToFront();
  await toggle();
  const plan = await until('the plan line', async () => { const h = await html('.q'); return /Free trial/.test(h) ? h : null; });
  assert.match(plan, /Free trial, 30 days left · 25 of 25 features left today\. No card needed\./);
  assert.equal(await html('.note.warn'), '', 'no "allow user scripts" banner once allowed');
  step('panel opened in the page: free trial, 30 days, no card');

  await click('#fa-prompt');
  await page.keyboard.type('add a Download CSV button to the toolbar and show who is signed in');
  await click('[data-act="build"]');
  const card = await until('the review card', async () => { const h = await html('.card'); return /CSV export button/.test(h) ? h : null; });
  assert.match(card, /Runs on <code>127\.0\.0\.1\/orders\*<\/code>/);
  assert.match(card, /Calls this site with your signed-in session/);
  assert.match(card, /Saves data for you on c0mpute/);
  assert.ok(asked.user.includes('<table id="orders">'), 'the model saw the page structure');
  assert.ok(asked.user.includes('placeholder="Search orders"'));
  for (const secret of ['top secret search', 'private-customer@example.com', '1001']) assert.ok(!asked.user.includes(secret), `"${secret}" must not leave the page`);
  assert.equal(await page.$('[class^="fa-"]'), null, 'nothing runs before the person chooses');
  step('built and shown for review; typed values and table data never left the page');
  if (SHOT) await page.screenshot({ path: `${SHOT}/1-review.png` });

  await click('[data-act="try"]');
  await page.waitForSelector('#toolbar [class^="fa-"] button', { timeout: 10_000 });
  assert.equal(await page.$eval('#toolbar [class^="fa-"] .who', (e) => e.textContent), 'Signed in as Ada');
  step('tried on the page: it is in the toolbar and used the signed-in session (no iframe)');
  assert.equal(await page.$('iframe'), null);

  await click('[data-act="keep"]');
  await until('the kept notice', async () => /is running on this page now/.test(await html('.note')));
  assert.equal((await sw.evaluate(async () => (await chrome.userScripts.getScripts()).map((s) => s.id))).length, 1);
  if (SHOT) await page.screenshot({ path: `${SHOT}/2-kept.png` });
  step('kept on: registered with the browser');

  await page.reload();
  await page.waitForSelector('#toolbar [class^="fa-"] button', { timeout: 10_000 });
  assert.equal(await page.$$eval('#toolbar [class^="fa-"] button', (b) => b.length), 1, 'added once');
  await page.click('#toolbar [class^="fa-"] button');
  await page.waitForFunction(() => /Exported 3 rows/.test(document.querySelector('#toolbar [class^="fa-"] button').textContent), { timeout: 10_000 });
  assert.deepEqual(JSON.parse(one("SELECT v FROM kv WHERE scope='store' AND k='lastExport'").v), { rows: 3 });
  step('after a reload it loads by itself, and fa.store saved to the hosted backend');

  // A page cannot pose as a feature or reach the key.
  const leak = await page.evaluate(() => typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.sendMessage);
  assert.equal(leak, false, 'the page itself has no channel to the extension');

  await toggle(); // the reload closed the panel
  await click('.sw');
  await until('the off notice', async () => /is off/.test(await html('.note')));
  assert.equal((await sw.evaluate(async () => (await chrome.userScripts.getScripts()).length)), 0);
  await page.reload();
  await page.waitForSelector('#orders');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.$('[class^="fa-"]'), null);
  step('switched off: unregistered, and gone after a reload');
} catch (e) {
  failed = e;
} finally {
  await browser.close().catch(() => {});
  apiServer.close();
  site.close();
  rmSync(profile, { recursive: true, force: true });
}
if (failed) {
  console.error('\nE2E FAILED:', failed);
  process.exit(1);
}
console.log('\nbrowser e2e passed');
process.exit(0);
