import { API } from './config.js';

const X = globalThis.browser || globalThis.chrome;
const status = document.getElementById('status');
document.getElementById('site').href = `${API}/docs`;

async function allowed() {
  try {
    await X.userScripts.getScripts();
    return true;
  } catch {
    return false;
  }
}

async function check() {
  const ok = await allowed();
  status.className = ok ? 'ok' : 'no';
  status.textContent = ok ? 'User scripts are allowed. Features you keep will run.' : 'One switch left: this browser has not yet allowed this extension to run the features you approve.';
  const firefox = typeof globalThis.browser !== 'undefined' && !!X.permissions && X.runtime.getURL('').startsWith('moz-extension:');
  document.getElementById('chrome').hidden = ok || firefox;
  document.getElementById('firefox').hidden = ok || !firefox;
  if (ok) X.runtime.sendMessage({ fa: 'ui', op: 'sync' }).catch(() => {});
}

document.getElementById('allow').addEventListener('click', async () => {
  await X.permissions.request({ permissions: ['userScripts'] }).catch(() => {});
  check();
});

check();
