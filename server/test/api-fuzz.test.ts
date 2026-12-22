process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.TRUST_PROXY = 'true';

/**
 * L'API mise à l'épreuve : toutes ses routes avec des identifiants bidon, des paramètres piégés et des corps de requête cassés.
 * Aucune ne doit répondre par une erreur serveur (5xx) ni par du JSON invalide, et sans connexion seules les routes publiques répondent.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { catalog } = await import('../src/content/catalog.ts');
const app = buildApp();
const cat = catalog();

const base = { host: 'localhost', origin: 'http://localhost', 'x-forwarded-for': '10.0.0.1' };
const withTimeout = <T>(p: Promise<T>): Promise<T> => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('délai dépassé')), 4000))]);

async function call(method: string, path: string, o: { body?: string; cookie?: string } = {}) {
  const headers: Record<string, string> = { ...base };
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (o.cookie) headers.cookie = o.cookie;
  const res = await withTimeout(Promise.resolve(app.request(path, { method, headers, body: o.body })));
  return { status: res.status, text: await res.text(), type: res.headers.get('content-type') ?? '' };
}

const reg = await app.request('/api/auth/register', { method: 'POST', headers: { ...base, 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify({ username: 'fuzzer', password: 'correct-horse-staple', inviteCode: 'sesame' }) });
const cookie = reg.headers.getSetCookie().find((c) => c.startsWith('rv_session='))!.split(';')[0]!;

interface Route { method: string; path: string }
const seen = new Set<string>();
// La longue attente du poste relais ne répond qu'à l'expiration de son délai ; les routes qui détruisent le compte de l'essai sont écartées.
const skip = /relay\/host\/poll|\/auth\/(logout|me\/delete|me\/password)|\/admin\/(reset|purge|delete|content-health)/;
const routes: Route[] = (app as unknown as { routes: Route[] }).routes
  .filter((r) => r.method !== 'ALL' && r.path.startsWith('/api'))
  .filter((r) => !seen.has(r.method + r.path) && seen.add(r.method + r.path))
  .filter((r) => !skip.test(r.path));

const ids = { subject: [...cat.subjectById.keys()][0]!, chapter: cat.chapters[0]!.id, exercise: [...cat.exercises.keys()][0] ?? 'x', question: [...cat.questions.keys()][0] ?? 'x' };
function fill(path: string, value: string | null): string {
  return path.replace(/:([a-zA-Z]+)\??/g, (_, name: string) => {
    if (value !== null) return encodeURIComponent(value);
    if (/subject/i.test(name)) return ids.subject;
    if (/chapter/i.test(name)) return ids.chapter;
    if (/question/i.test(name)) return ids.question;
    return name === 'id' ? ids.exercise : 'x';
  });
}

const junk = ['', '0', '-1', 'null', '../../etc/passwd', '%00', "' OR 1=1 --", 'a'.repeat(2000), '🙂', '{}'];
const bodies = ['{}', '[]', 'null', '"x"', '42', '{"a":1}', '{"answer":null}', '{"selfGrade":"x"}', '{"selfGrade":99,"hintsUsed":-5}', '{"messages":"x"}', '{"messages":[{"role":"user","content":5}]}', '{"username":{},"password":[]}', '{"count":1e9}', '{"a":', 'zz'];

describe('API : requêtes piégées', () => {
  it('ne répond jamais par une erreur serveur ni par du JSON invalide', async () => {
    const problems: string[] = [];
    let n = 0;
    for (const r of routes) {
      const hasBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method);
      for (const v of [null, ...junk]) {
        const path = fill(r.path, v);
        const variants: (string | undefined)[] = hasBody ? bodies : [undefined];
        for (const body of variants) {
          const url = hasBody ? path : `${path}?q=${encodeURIComponent(v ?? 'a')}&subject=${encodeURIComponent(v ?? 'x')}&limit=${encodeURIComponent(v ?? '5')}&s=${encodeURIComponent(v ?? '0')}`;
          n++;
          try {
            const res = await call(r.method, url, { body, cookie });
            if (res.status >= 500) problems.push(`${res.status} ${r.method} ${url.slice(0, 80)} ${body ?? ''} → ${res.text.slice(0, 80)}`);
            else if (res.type.includes('json') && res.text) JSON.parse(res.text);
          } catch (e) {
            problems.push(`${r.method} ${url.slice(0, 80)} : ${(e as Error).message}`);
          }
        }
      }
    }
    assert.ok(n > 2000, `${n} requêtes`);
    assert.deepEqual(problems.slice(0, 10), []);
  });

  it('sans connexion, seules les routes publiques répondent', async () => {
    const open: string[] = [];
    for (const r of routes) {
      const res = await call(r.method, fill(r.path, null), { body: ['GET', 'HEAD'].includes(r.method) ? undefined : '{}' });
      if (res.status !== 401) open.push(`${res.status} ${r.method} ${r.path}`);
    }
    assert.deepEqual(open.sort(), ['200 GET /api/auth/config', '200 GET /api/health', '422 POST /api/auth/login', '422 POST /api/auth/recover', '422 POST /api/auth/register']);
  });
});
