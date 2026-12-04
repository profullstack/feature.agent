/**
 * The backend a running feature gets, hosted here on c0mpute.
 *
 * fa.store   JSON values per person (follows them across browsers)
 * fa.shared  JSON values shared by everyone who installed the same feature
 *            (keyed by root_id, which every installed copy keeps)
 * fa.ai      a short model answer, as a job, counted against the daily AI calls
 *
 * A caller can only reach the data of a feature that is in their own account.
 */
import { all, one, run } from './db.js';
import { check, count } from './accounts.js';
import { generate } from './ai.js';
import { runJob } from './features.js';
import { FaError, now, parse, str } from './util.js';

export const MAX_VALUE = 64_000;
export const MAX_KEYS = { store: 500, shared: 5000 };

const AI_SYSTEM = 'You answer for a small feature inside a website. Be brief and direct. Plain text unless asked for another format. No preamble.';

function kv(scope, verb, f, account, args) {
  const owner = scope === 'store' ? account.id : '';
  const key = str(args?.key, 200);
  if (verb === 'list') return all('SELECT k FROM kv WHERE root_id=? AND scope=? AND owner=? ORDER BY k LIMIT ?', f.root_id, scope, owner, MAX_KEYS[scope]).map((r) => r.k);
  if (!key) throw new FaError('a key is needed');
  if (verb === 'get') return parse(one('SELECT v FROM kv WHERE root_id=? AND scope=? AND owner=? AND k=?', f.root_id, scope, owner, key)?.v, null);
  if (verb === 'delete') {
    run('DELETE FROM kv WHERE root_id=? AND scope=? AND owner=? AND k=?', f.root_id, scope, owner, key);
    return true;
  }
  if (verb === 'set') {
    const v = JSON.stringify(args.value ?? null);
    if (v.length > MAX_VALUE) throw new FaError(`a value can be ${MAX_VALUE} characters of JSON at most`, 413);
    const exists = one('SELECT 1 AS x FROM kv WHERE root_id=? AND scope=? AND owner=? AND k=?', f.root_id, scope, owner, key);
    if (!exists && one('SELECT count(*) AS n FROM kv WHERE root_id=? AND scope=? AND owner=?', f.root_id, scope, owner).n >= MAX_KEYS[scope]) {
      throw new FaError(`this feature already holds ${MAX_KEYS[scope]} ${scope} keys; delete some first`, 413);
    }
    run('INSERT INTO kv (root_id, scope, owner, k, v, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (root_id, scope, owner, k) DO UPDATE SET v=excluded.v, updated_at=excluded.updated_at',
      f.root_id, scope, owner, key, v, now());
    return true;
  }
  throw new FaError(`unknown operation ${scope}.${verb}`);
}

/** One runtime call from a feature. `ai` returns {job}; everything else returns the value. */
export function rt(account, featureId, op, args = {}) {
  const f = one('SELECT id, root_id, name FROM features WHERE id=? AND account_id=?', String(featureId || ''), account.id);
  if (!f) throw new FaError('no such feature', 404);
  const [ns, verb] = String(op || '').split('.');
  if (ns === 'store' || ns === 'shared') return { value: kv(ns, verb, f, account, args) };
  if (op === 'ai') {
    const prompt = str(args.prompt, 4000);
    if (!prompt) throw new FaError('fa.ai needs a prompt');
    check(account, 'ai');
    count(account.id, 'ai');
    return runJob(account, 'ai', 'Thinking', async () => {
      const r = await generate({ system: AI_SYSTEM, user: prompt, maxTokens: 700, temperature: 0.5 });
      return { text: r.text, provider: r.provider, model: r.model };
    });
  }
  if (op === 'error') {
    console.warn('feature error', f.id, str(args.message, 300));
    return { value: null };
  }
  throw new FaError(`unknown operation ${op}`);
}
