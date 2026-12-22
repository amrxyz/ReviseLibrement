process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SESSION_DAYS = '30';
process.env.TRUST_PROXY = 'true'; // chaque inscription d'essai vient d'une adresse différente (limite : 10 par heure et par IP)

import assert from 'node:assert/strict';
const { config } = await import('../src/config.ts');
import { before, describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { db, one } = await import('../src/db.ts');
const app = buildApp();

let ipCounter = 0;
interface Resp { status: number; json: any; cookie: string | null }

async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null; origin?: string } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', origin: opts.origin ?? 'http://localhost' };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  if (path === '/api/auth/register') headers['x-forwarded-for'] = `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const PW = 'correct-horse-staple';

/** Le code d'invitation en cours, tel que l'administrateur le voit (alice, une fois créée). */
async function nextInvite(): Promise<string> {
  return (await call('GET', '/api/admin/invite', { cookie: alice })).json.invite.code;
}
let alice = '';
let bob = '';

describe('comptes', () => {
  it('exige le code d’invitation', async () => {
    const r = await call('POST', '/api/auth/register', { json: { username: 'aaa', password: PW, displayName: 'Alice' } });
    assert.equal(r.status, 403);
  });

  it('crée le premier compte (admin) puis un étudiant', async () => {
    const a = await call('POST', '/api/auth/register', { json: { username: 'Alice', password: PW, displayName: 'Alice', inviteCode: 'sesame' } });
    assert.equal(a.status, 201);
    assert.equal(a.json.user.role, 'admin');
    assert.equal(a.json.user.username, 'alice');
    assert.ok(a.cookie);
    alice = a.cookie!;
    // Après le premier compte, 'sesame' ne vaut plus rien : il faut le code à usage unique de l'administrateur.
    const refused = await call('POST', '/api/auth/register', { json: { username: 'bob', password: PW, displayName: 'Bob', inviteCode: 'sesame' } });
    assert.equal(refused.status, 403);
    const b = await call('POST', '/api/auth/register', { json: { username: 'bob', password: PW, displayName: 'Bob', inviteCode: await nextInvite() } });
    assert.equal(b.json.user.role, 'student');
    bob = b.cookie!;
  });

  it('un code d’invitation ne sert qu’une fois, et change après usage', async () => {
    const code = await nextInvite();
    const first = await call('POST', '/api/auth/register', { json: { username: 'une', password: PW, displayName: 'Une', inviteCode: code } });
    assert.equal(first.status, 201);
    // Le suivant existe déjà, sans que personne n'ait rouvert la page d'administration.
    const waiting = one<{ n: number }>('SELECT COUNT(*) AS n FROM invite_codes WHERE used_at IS NULL AND expires_at > ?', Date.now());
    assert.equal(waiting?.n, 1, 'un nouveau code attend déjà');
    const again = await call('POST', '/api/auth/register', { json: { username: 'deux', password: PW, displayName: 'Deux', inviteCode: code } });
    assert.equal(again.status, 403);
    const next = await nextInvite();
    assert.notEqual(next, code);
    const sameCodeLowercase = await call('POST', '/api/auth/register', { json: { username: 'trois', password: PW, displayName: 'Trois', inviteCode: ` ${next.toLowerCase().replace('-', ' ')} ` } });
    assert.equal(sameCodeLowercase.status, 201, 'casse, espaces et tiret ne comptent pas');
  });

  it('un code périmé est refusé, et « nouveau code » invalide l’ancien', async () => {
    const old = await nextInvite();
    db.exec(`UPDATE invite_codes SET expires_at = ${Date.now() - 1000} WHERE used_at IS NULL`);
    const late = await call('POST', '/api/auth/register', { json: { username: 'tard', password: PW, displayName: 'Tard', inviteCode: old } });
    assert.equal(late.status, 403);
    const before = await nextInvite();
    const rotated = await call('POST', '/api/admin/invite/rotate', { cookie: alice, json: {} });
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.json.invite.code, before);
    const stale = await call('POST', '/api/auth/register', { json: { username: 'vieux', password: PW, displayName: 'Vieux', inviteCode: before } });
    assert.equal(stale.status, 403);
    const good = await call('POST', '/api/auth/register', { json: { username: 'neuf', password: PW, displayName: 'Neuf', inviteCode: rotated.json.invite.code } });
    assert.equal(good.status, 201);
  });

  it('réserve le code aux administrateurs, avec un code valable une heure', async () => {
    assert.equal((await call('GET', '/api/admin/invite')).status, 401);
    assert.equal((await call('GET', '/api/admin/invite', { cookie: bob })).status, 403);
    const r = await call('GET', '/api/admin/invite', { cookie: alice });
    assert.match(r.json.invite.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const ttl = r.json.invite.expiresAt - r.json.invite.createdAt;
    assert.equal(ttl, 3_600_000);
    assert.ok(r.json.recent.some((x: { usedBy: string }) => x.usedBy === 'bob'));
  });

  it('refuse un mot de passe faible et un pseudo déjà pris', async () => {
    const w = await call('POST', '/api/auth/register', { json: { username: 'ccc', password: 'azerty123', displayName: 'C', inviteCode: await nextInvite() } });
    assert.equal(w.status, 422);
    const d = await call('POST', '/api/auth/register', { json: { username: 'bob', password: PW, displayName: 'B2', inviteCode: await nextInvite() } });
    assert.equal(d.status, 409);
  });

  it('protège les routes et rejette les requêtes inter-sites', async () => {
    assert.equal((await call('GET', '/api/subjects')).status, 401);
    const r = await call('POST', '/api/auth/login', { json: { username: 'alice', password: PW }, origin: 'https://evil.example' });
    assert.equal(r.status, 403);
  });

  it('connecte, puis limite les tentatives échouées', async () => {
    const ok = await call('POST', '/api/auth/login', { json: { username: 'alice', password: PW } });
    assert.equal(ok.status, 200);
    for (let i = 0; i < 5; i++) {
      const r = await call('POST', '/api/auth/login', { json: { username: 'bob', password: 'mauvais-mot-de-passe' } });
      assert.equal(r.status, 401);
    }
    const blocked = await call('POST', '/api/auth/login', { json: { username: 'bob', password: PW } });
    assert.equal(blocked.status, 429);
  });

  it('ne révèle pas si un pseudo existe', async () => {
    const r = await call('POST', '/api/auth/login', { json: { username: 'inconnu', password: 'whatever-123' } });
    assert.equal(r.status, 401);
    assert.equal(r.json.message, 'Pseudo ou mot de passe incorrect.');
  });
});

describe('étude', () => {
  before(() => assert.ok(alice && bob));

  it('liste les matières avec leurs statistiques', async () => {
    const r = await call('GET', '/api/subjects', { cookie: alice });
    assert.equal(r.status, 200);
    const demo = r.json.subjects.find((s: any) => s.id === 'demo');
    assert.equal(demo.stats.counts.exercises, 2);
    assert.equal(demo.stats.counts.cards, undefined, 'plus de cartes de révision');
    assert.equal(demo.stats.readiness, null, 'la maîtrise ne compte que les TD : cette matière n’en a pas');
  });

  it('planifie un exercice avec FSRS et isole les utilisateurs', async () => {
    const before = await call('GET', '/api/training?subject=demo', { cookie: alice });
    assert.equal(before.status, 200);
    assert.equal(before.json.items.length, 2);
    const ent = before.json.items.find((x: any) => x.id === 'demo.chap1.ent1');
    assert.equal(ent.training, true, 'un exercice étiqueté « entrainement » est un exercice type');
    assert.equal(before.json.items.find((x: any) => x.id === 'demo.chap1.e1').training, false);

    const at = await call('POST', '/api/exercises/demo.chap1.e1/attempt', { cookie: alice, json: { selfGrade: 0, hintsUsed: 1 } });
    assert.equal(at.status, 200);
    assert.ok(at.json.due > Date.now(), 'l’exercice raté revient plus tard, pas tout de suite');
    const after = await call('GET', '/api/training?subject=demo', { cookie: alice });
    const e1 = after.json.items.find((x: any) => x.id === 'demo.chap1.e1');
    assert.equal(e1.lastGrade, 0);
    assert.equal(e1.attempts, 1);
    const bobView = await call('GET', '/api/training?subject=demo', { cookie: bob });
    assert.equal(bobView.json.items.find((x: any) => x.id === 'demo.chap1.e1').attempts, 0, 'la progression d’Alice ne doit pas affecter Bob');
  });

  it('les routes des anciennes cartes n’existent plus', async () => {
    assert.equal((await call('GET', '/api/queue?subject=demo', { cookie: alice })).status, 404);
    assert.equal((await call('POST', '/api/review', { cookie: alice, json: { itemId: 'demo.chap1.e1', rating: 3 } })).status, 404);
    assert.equal((await call('GET', '/api/offline/pack', { cookie: alice })).status, 404);
  });

  it('ne divulgue pas les réponses avant que l’étudiant réponde, puis corrige', async () => {
    const s = await call('GET', '/api/quiz/session?subject=demo&n=10', { cookie: alice });
    assert.equal(s.json.questions.length, 5);
    for (const q of s.json.questions) {
      assert.equal(q.answer, undefined);
      assert.equal(q.answers, undefined);
      assert.equal(q.explanation, undefined);
    }
    const good = await call('POST', '/api/quiz/answer', { cookie: alice, json: { questionId: 'demo.chap1.q1', response: 1 } });
    assert.equal(good.json.correct, true);
    const bad = await call('POST', '/api/quiz/answer', { cookie: alice, json: { questionId: 'demo.chap1.q2', response: '3' } });
    assert.equal(bad.json.correct, false);
    const comma = await call('POST', '/api/quiz/answer', { cookie: alice, json: { questionId: 'demo.chap1.q2', response: '2,5' } });
    assert.equal(comma.json.correct, true);
  });

  it('alimente le carnet d’erreurs', async () => {
    await call('POST', '/api/quiz/answer', { cookie: alice, json: { questionId: 'demo.chap1.q4', response: false } });
    const e = await call('GET', '/api/errors', { cookie: alice });
    assert.ok(e.json.errors.some((x: any) => x.id === 'demo.chap1.q4'));
    const eb = await call('GET', '/api/errors', { cookie: bob });
    assert.equal(eb.json.errors.length, 0);
  });

  it('corrige un DS blanc d’un bloc', async () => {
    const m = await call('POST', '/api/mock/start', { cookie: alice, json: { subjectId: 'demo', count: 5, minutes: 10 } });
    assert.equal(m.status, 201);
    const ids = m.json.questions.map((q: any) => q.id);
    const answers: Record<string, unknown> = { 'demo.chap1.q1': 1, 'demo.chap1.q4': true };
    const f = await call('POST', `/api/mock/${m.json.id}/finish`, { cookie: alice, json: { answers } });
    assert.equal(f.status, 200);
    assert.equal(f.json.max, ids.length);
    assert.equal(f.json.score, 2);
    const again = await call('POST', `/api/mock/${m.json.id}/finish`, { cookie: alice, json: { answers } });
    assert.equal(again.status, 409);
    const other = await call('POST', `/api/mock/${m.json.id}/finish`, { cookie: bob, json: { answers } });
    assert.equal(other.status, 404, 'le DS blanc d’Alice est invisible pour Bob');
  });

  it('enregistre une tentative d’exercice et la planifie', async () => {
    const r = await call('POST', '/api/exercises/demo.chap1.e1/attempt', { cookie: alice, json: { selfGrade: 2, hintsUsed: 1, seconds: 90 } });
    assert.equal(r.status, 200);
    const ch = await call('GET', '/api/chapters/demo.chap1', { cookie: alice });
    assert.equal(ch.json.chapter.exercises[0].lastGrade, 2);
  });

  it('plan : dates de DS réservées à l’administrateur', async () => {
    const body = { date: '2026-12-15', durationMin: 120, format: 'QCM + exercices', allowedDocs: null, notes: null };
    assert.equal((await call('PUT', '/api/exams/demo', { cookie: bob, json: body })).status, 403);
    assert.equal((await call('PUT', '/api/exams/demo', { cookie: alice, json: body })).status, 200);
    const plan = await call('GET', '/api/plan', { cookie: bob });
    const demo = plan.json.subjects.find((s: any) => s.subjectId === 'demo');
    assert.equal(demo.exam.date, '2026-12-15');
    assert.ok(plan.json.nextExam === null || plan.json.nextExam.subjectId === 'demo');
  });

  it('recherche plein texte sans accents', async () => {
    const r = await call('GET', '/api/search?q=hessienne', { cookie: alice });
    assert.ok(r.json.results.some((x: any) => x.id === 'demo.chap1#hessienne'));
  });

  it('interdit de sortir du dossier des sources', async () => {
    const r = await call('GET', '/api/sources/demo/..%2F..%2Fsecret.pdf', { cookie: alice });
    assert.equal(r.status, 404);
  });
});

describe('fichiers du site', () => {
  it('sert les .js et .css avec le bon type, quel que soit le dossier de lancement (npm start part de server/)', async () => {
    const { existsSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { config } = await import('../src/config.ts');
    if (!existsSync(join(config.webDist, 'index.html'))) return; // front non compilé : rien à vérifier
    const page = await app.request('/', { headers: { host: 'localhost' } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('<div id="root">'));
    for (const [pattern, type] of [[/\/assets\/[^"]+\.js/, 'javascript'], [/\/assets\/[^"]+\.css/, 'css']] as const) {
      const url = pattern.exec(readFileSync(join(config.webDist, 'index.html'), 'utf8'))?.[0];
      assert.ok(url, `aucun ${type} référencé dans index.html`);
      const res = await app.request(url!, { headers: { host: 'localhost' } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', new RegExp(type), `${url} servi avec le mauvais type`);
    }
  });
});

const DAY = 86_400_000;
const isoDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('planning de la semaine', () => {
  before(() => assert.ok(alice && bob));
  const yesterday = isoDay(Date.now() - DAY);
  const nextWeek = isoDay(Date.now() + 7 * DAY);

  it('renvoie la semaine (lundi → dimanche) et le compte à rebours des partiels', async () => {
    const r = await call('GET', `/api/planning?week=${yesterday}`, { cookie: alice });
    assert.equal(r.status, 200);
    assert.equal(r.json.days.length, 7);
    assert.equal(new Date(`${r.json.week}T12:00:00Z`).getUTCDay(), 1, 'la semaine commence un lundi');
    assert.equal(r.json.partiels.start, config.partielsStart);
    assert.ok(Array.isArray(r.json.targets));
  });

  it('ajoute, refuse les chevauchements, coche seulement un créneau commencé', async () => {
    const add = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'demo', day: yesterday, startMin: 600, minutes: 90, note: 'TD1' } });
    assert.equal(add.status, 201);
    const id = add.json.slot.id;
    const clash = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'demo', day: yesterday, startMin: 630, minutes: 60 } });
    assert.equal(clash.status, 409);
    const late = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'demo', day: yesterday, startMin: 1410, minutes: 60 } });
    assert.equal(late.status, 422, 'un créneau doit finir avant minuit');
    const unknown = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'nope', day: yesterday, startMin: 900, minutes: 60 } });
    assert.equal(unknown.status, 422);

    const done = await call('PATCH', `/api/planning/slots/${id}`, { cookie: alice, json: { done: true } });
    assert.equal(done.status, 200);
    assert.equal(done.json.slot.done, true);

    const future = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'demo', day: nextWeek, startMin: 600, minutes: 60 } });
    const tooSoon = await call('PATCH', `/api/planning/slots/${future.json.slot.id}`, { cookie: alice, json: { done: true } });
    assert.equal(tooSoon.status, 422, 'un créneau à venir ne se coche pas');

    assert.equal((await call('PATCH', `/api/planning/slots/${id}`, { cookie: bob, json: { done: false } })).status, 404, 'Bob ne voit pas les créneaux d’Alice');
    assert.equal((await call('POST', `/api/planning/slots/${future.json.slot.id}/delete`, { cookie: alice })).status, 200);
  });

  it('recopie une semaine sur la suivante, sans les cases cochées', async () => {
    const r = await call('POST', '/api/planning/copy-week', { cookie: alice, json: { from: yesterday, to: nextWeek } });
    assert.equal(r.status, 200);
    assert.equal(r.json.copied, 1);
    const w = await call('GET', `/api/planning?week=${nextWeek}`, { cookie: alice });
    assert.equal(w.json.slots.length, 1);
    assert.equal(w.json.slots[0].done, false);
    assert.equal(w.json.slots[0].note, 'TD1');
    const again = await call('POST', '/api/planning/copy-week', { cookie: alice, json: { from: yesterday, to: nextWeek } });
    assert.equal(again.json.skipped, 1, 'une seconde recopie ne crée pas de doublon');
  });
});

describe('examens blancs rédigés', () => {
  before(() => assert.ok(alice && bob));

  it('liste les sujets avec leur barème total', async () => {
    const r = await call('GET', '/api/papers?subject=demo', { cookie: bob });
    assert.equal(r.status, 200);
    assert.equal(r.json.papers.length, 1);
    assert.equal(r.json.papers[0].points, 20);
    assert.equal(r.json.papers[0].best, null);
  });

  it('donne le sujet avec corrigé, barème et renvois vers les fiches', async () => {
    const r = await call('GET', '/api/papers/demo.examen-1', { cookie: bob });
    const q2 = r.json.paper.parts[0].questions[1];
    assert.equal(q2.refs[0].chapter, 'demo.chap1');
    assert.match(q2.refs[0].title, /Hessienne/);
    assert.equal((await call('GET', '/api/papers/demo.inconnu', { cookie: bob })).status, 404);
  });

  it('note la copie d’après l’auto-correction, sans dépasser le barème', async () => {
    const st = await call('POST', '/api/papers/demo.examen-1/start', { cookie: bob, json: {} });
    assert.equal(st.status, 201);
    assert.equal(st.json.limitMin, 60);
    const fin = await call('POST', `/api/papers/attempts/${st.json.id}/finish`, { cookie: bob, json: { scores: { q1: 15, q2: 4 } } });
    assert.equal(fin.status, 200);
    assert.equal(fin.json.score, 16, 'q1 plafonnée à 12 points');
    assert.equal(fin.json.onTwenty, 16);
    assert.equal((await call('POST', `/api/papers/attempts/${st.json.id}/finish`, { cookie: bob, json: { scores: {} } })).status, 409);
    assert.equal((await call('POST', `/api/papers/attempts/${st.json.id}/finish`, { cookie: alice, json: { scores: {} } })).status, 404, 'une copie n’appartient qu’à son auteur');
    const list = await call('GET', '/api/papers', { cookie: bob });
    assert.equal(list.json.papers.find((p: any) => p.id === 'demo.examen-1').best, 16);
  });
});

describe('sécurité des comptes', () => {
  it('révoque les autres sessions au changement de mot de passe', async () => {
    const second = await call('POST', '/api/auth/login', { json: { username: 'alice', password: PW } });
    assert.equal((await call('GET', '/api/auth/me', { cookie: second.cookie })).status, 200);
    const ch = await call('POST', '/api/auth/me/password', { cookie: alice, json: { current: PW, next: 'another-long-passphrase' } });
    assert.equal(ch.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: second.cookie })).status, 401, 'l’autre appareil est déconnecté');
    assert.equal((await call('GET', '/api/auth/me', { cookie: alice })).status, 200, 'la session courante reste valide');
  });

  it('supprime un compte et ses données', async () => {
    const r = await call('POST', '/api/auth/me/delete', { cookie: bob, json: { password: PW } });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: bob })).status, 401);
  });

  it('déconnecte', async () => {
    const out = await call('POST', '/api/auth/logout', { cookie: alice });
    assert.equal(out.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: alice })).status, 401);
  });
});
