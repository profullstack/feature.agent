/**
 * What a generated feature is allowed to be, checked before anyone runs it.
 *
 * Errors stop the build (the model gets them back and tries again). Notes are
 * shown to the person in the review step: what the code reads and who it talks
 * to. This is a review aid, not a sandbox: the person still reads and approves.
 */
import vm from 'node:vm';

export const MAX_JS = 60_000;
export const MAX_CSS = 20_000;

const BANNED = [
  [/\beval\s*\(/, 'eval()'],
  [/\bnew\s+Function\s*\(/, 'new Function()'],
  [/\bimport\s*\(/, 'dynamic import()'],
  [/^\s*import\s[^(]/m, 'import statements'],
  [/\b(?:chrome|browser)\s*\.\s*(?:runtime|storage|tabs|scripting|cookies|webRequest|userScripts)\b/, 'extension APIs (use fa.* instead)'],
  [/document\s*\.\s*write(?:ln)?\s*\(/, 'document.write()'],
  [/<\s*script\b/i, '<script> tags'],
  [/\bset(?:Timeout|Interval)\s*\(\s*["'`]/, 'string timers'],
  [/\bon(?:click|load|error|submit|input|change|mouseover|keydown|keyup)\s*=\s*["'\\]/i, 'inline on* handlers (use addEventListener)'],
  [/\bnavigator\s*\.\s*serviceWorker\b/, 'service workers'],
];

const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Hostnames a piece of code names in absolute or protocol-relative URLs. */
export function hostsIn(code) {
  const out = new Set();
  for (const m of String(code).matchAll(/(?:https?:)?\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?::\d+)?/gi)) out.add(m[1].toLowerCase());
  return [...out];
}

export const cleanHosts = (list) => [...new Set((list || [])
  .map((h) => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, ''))
  .filter((h) => /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(h)))].slice(0, 6);

/**
 * @param {{js: string, css?: string, origin: string, hosts?: string[]}} f
 * @returns {{errors: string[], notes: string[]}}
 */
export function lint({ js, css = '', origin, hosts = [] }) {
  const errors = [];
  const notes = [];
  const code = String(js || '');
  if (!code.trim()) errors.push('there is no JavaScript');
  if (code.length > MAX_JS) errors.push(`the JavaScript is ${code.length} characters; keep it under ${MAX_JS}`);
  if (String(css).length > MAX_CSS) errors.push(`the CSS is ${String(css).length} characters; keep it under ${MAX_CSS}`);
  try {
    // Compile only, never run: the code is the body of an async function with `fa` in scope.
    new vm.Script(`(async function (fa) {\n${code}\n})`);
  } catch (e) {
    errors.push(`the JavaScript does not parse: ${String(e.message).slice(0, 160)}`);
  }
  for (const [re, what] of BANNED) if (re.test(code)) errors.push(`do not use ${what}`);
  // Mistakes small models make that parse fine and then quietly do nothing.
  if (/className\s*=\s*['"`][^'"`]*\s\.[\w-]/.test(code) || /classList\.add\(\s*['"`]\./.test(code)) {
    errors.push('a class name was written with a dot: className takes plain names like "btn", the dot belongs in CSS selectors only');
  }
  if (/![\w.$]+(?:\([^()]*\))?\s*={2,3}\s*['"`\w]/.test(code)) errors.push('"!x === y" negates x before comparing; write x !== y');
  if (/@import|expression\s*\(|javascript:/i.test(css)) errors.push('do not use @import, expression() or javascript: in CSS');

  const own = hostOf(origin);
  const allowed = new Set([own, ...hosts]);
  const site = own.split('.').slice(-2).join('.');
  const sameSite = (h) => h === own || h === site || h.endsWith(`.${site}`);
  for (const h of hostsIn(`${code}\n${css}`)) {
    if (allowed.has(h) || sameSite(h)) continue;
    if (/^(www\.)?w3\.org$/.test(h)) continue; // SVG / XML namespaces
    errors.push(`the code names ${h}, which is not this site and is not listed under HOSTS`);
  }
  if (hosts.length) notes.push(`Talks to: ${hosts.join(', ')} (without your cookies)`);
  if (/document\s*\.\s*cookie/.test(code)) notes.push("Reads this site's cookies");
  if (/\b(?:local|session)Storage\b/.test(code)) notes.push("Reads or writes this site's browser storage");
  if (/\bfetch\s*\(|XMLHttpRequest/.test(code.replace(/fa\s*\.\s*fetch\s*\(/g, ''))) notes.push('Calls this site with your signed-in session');
  if (/fa\s*\.\s*store\b/.test(code)) notes.push('Saves data for you on c0mpute');
  if (/fa\s*\.\s*shared\b/.test(code)) notes.push('Reads and writes data shared with everyone who installs it');
  if (/fa\s*\.\s*ai\s*\(/.test(code)) notes.push('Asks a language model (counts against your daily AI calls)');
  if (/type\s*=\s*["']?password|\.value\b/.test(code)) notes.push('Reads values typed into form fields');
  return { errors: [...new Set(errors)], notes };
}
