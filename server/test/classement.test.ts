process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/parcours';
process.env.SESSION_DAYS = '30';

/* Classement : un point gagné reste acquis. */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { before, describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { migrate, run } = await import('../src/db.ts');
const { bestStreakOf, select } = await import('../src/leaderboard.ts');
const { computeStats } = await import('../src/progress.ts');
const { catalog } = await import('../src/content/catalog.ts');
const { masteryExercises, tdExercises } = await import('../src/content/td.ts');
const app = buildApp();

const DAY = 86_400_000;
let cookie = '';
let userId = 0;

async function call(method: string, path: string, json?: unknown): Promise<{ status: number; json: any; cookie: string | null }> {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost' };
  if (json !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const me = (now = Date.now()) => select('all', userId, now).rows.find((r) => r.userId === userId)!;

const yesterday = (): string => {
  const d = new Date(Date.now() - DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function createSlot(startMin: number, minutes = 60): Promise<number> {
  const r = await call('POST', '/api/planning/slots', { subjectId: 'par', day: yesterday(), startMin, minutes });
  assert.equal(r.status, 201);
  return r.json.slot.id as number;
}
const patch = async (id: number, change: object): Promise<void> => {
  assert.equal((await call('PATCH', `/api/planning/slots/${id}`, change)).status, 200);
};
const remove = async (id: number): Promise<void> => {
  assert.equal((await call('POST', `/api/planning/slots/${id}/delete`)).status, 200);
};

describe('classement : un point gagné reste acquis', () => {
  before(async () => {
    const r = await call('POST', '/api/auth/register', { username: 'zoe', password: 'correct-horse-staple', displayName: 'Zoé' });
    assert.equal(r.status, 201);
    cookie = r.cookie!;
    userId = r.json.user.id;
  });

  it('garde les heures faites quand le créneau est décoché puis supprimé', async () => {
    const id = await createSlot(600);
    await patch(id, { done: true });
    const earned = me();
    assert.equal(earned.sessionMinutes, 60);
    assert.equal(earned.activeDays, 1);

    await patch(id, { done: false });
    assert.equal(me().score, earned.score, 'décocher ne retire rien');
    await remove(id);
    assert.equal(me().score, earned.score, 'supprimer ne retire rien');
    assert.equal(me().sessionMinutes, 60);
    assert.equal(me().activeDays, 1);
  });

  it('ne compte pas deux fois la même heure', async () => {
    const id = await createSlot(600);
    await patch(id, { done: true });
    assert.equal(me().sessionMinutes, 60, 'recréer le créneau supprimé ne rapporte rien de plus');
    await remove(id);
  });

  it('déplace les heures d’un créneau fait sans les doubler ni les perdre', async () => {
    const id = await createSlot(840);
    await patch(id, { done: true });
    assert.equal(me().sessionMinutes, 120);

    await patch(id, { startMin: 960 });
    assert.equal(me().sessionMinutes, 120, 'corriger l’heure ne double pas');
    await patch(id, { minutes: 30 });
    assert.equal(me().sessionMinutes, 120, 'raccourcir ne retire rien');
    await patch(id, { minutes: 60 });
    await patch(id, { startMin: 600 });
    assert.equal(me().sessionMinutes, 120, 'revenir sur une heure déjà acquise ne fait rien perdre');
    await patch(id, { minutes: 90 });
    assert.equal(me().sessionMinutes, 150, 'une demi-heure de plus compte');
    await remove(id);
    assert.equal(me().sessionMinutes, 150);
  });

  const attempt = async (id: string, selfGrade: number): Promise<void> => {
    assert.equal((await call('POST', `/api/exercises/${id}/attempt`, { selfGrade })).status, 200);
  };
  const stat = () => computeStats(userId).subjects.get('par')!;

  it('mesure la maîtrise sur les seuls exercices de TD validés', async () => {
    assert.deepEqual([stat().tdDone, stat().tdTotal, stat().readiness], [0, 2, 0]);
    // Ni un QCM de cours ni un exercice en plus ne font monter la maîtrise.
    assert.equal((await call('POST', '/api/quiz/answer', { questionId: 'par.cm1.q1', response: true })).status, 200);
    await attempt('par.td1.ent1', 3);
    assert.equal(stat().readiness, 0);
    assert.ok(stat().memory! > 0, 'la mémoire, qui guide le plan du jour, les compte');

    await attempt('par.td1.ex1', 1);
    assert.equal(stat().readiness, 0, '« en partie » ne valide pas');
    await attempt('par.td1.ex1', 2);
    assert.equal(stat().readiness, 0.5);
    assert.equal(computeStats(userId, new Date(Date.now() + 300 * DAY)).subjects.get('par')!.readiness, 0.5, 'un TD validé le reste avec le temps');
  });

  it('écarte la fiche finale et les cours', () => {
    const td = catalog().chapterById.get('par.td1')!;
    assert.deepEqual(tdExercises(td).map((x) => x.id), ['par.td1.ex1', 'par.td1.ex2']);
    assert.deepEqual(tdExercises({ ...td, part: 'Fiche finale', title: 'Révision' }), []);
    assert.deepEqual(tdExercises({ ...td, kind: 'cours' }), []);
  });

  it('ne compte que les exercices d’examen quand des fiches « Réviser » en listent, chacun une fois', () => {
    const td = catalog().chapterById.get('par.td1')!;
    const fiche = { ...td, id: 'par.rev', kind: 'cours' as const, exercises: [], examExercises: ['par.td1.ent1'] };
    const got = masteryExercises([td, fiche, { ...fiche, id: 'par.rev2' }]);
    assert.deepEqual([got.basis, got.exercises.map((x) => x.id)], ['examens', ['par.td1.ent1']]);
    assert.equal(masteryExercises([td]).basis, 'td');
  });

  it('garde la meilleure maîtrise quand un TD est ensuite raté', async () => {
    const fresh = me();
    assert.equal(fresh.points.mastery, 150, 'la moitié des TD validée : la moitié des 300 points');
    await attempt('par.td1.ex1', 0);
    assert.equal(stat().readiness, 0);
    const after = me();
    assert.equal(after.points.mastery, 150, 'un échec ne retire pas les points acquis');
    assert.ok(after.score > fresh.score, 'et chaque exercice travaillé ajoute les siens');
  });

  it('garde, au changement de calcul, la maîtrise acquise à l’ancienne', () => {
    run('DELETE FROM score_marks');
    run("DELETE FROM kv WHERE k = 'mastery_kept'");
    assert.equal(stat().readiness, 0);
    const old = stat().memory!;
    assert.ok(old > 0);
    assert.ok(Math.abs(me().mastery! - old) < 0.01);
    assert.ok(Math.abs(me(Date.now() + 100 * DAY).mastery! - old) < 0.01);
  });

  it('reprend l’ancienne maîtrise sans les exercices ajoutés entre-temps', () => {
    run('DELETE FROM score_marks');
    run("DELETE FROM kv WHERE k = 'mastery_kept'");
    const all = stat().memory!;
    // « par.td1.ex2 » vient d'arriver : il ne doit pas diluer la mémoire calculée à l'ancienne.
    const cat = catalog();
    cat.added = new Map([['exo:par.td1.ex2', '2026-11-27']]);
    try {
      assert.ok(me().mastery! > all);
    } finally {
      cat.added = null;
    }
  });

  it('garde la maîtrise acquise sur les TD quand une matière passe aux exercices d’examen', async () => {
    await attempt('par.td1.ex1', 2);
    run('DELETE FROM score_marks');
    run("DELETE FROM kv WHERE k = 'mastery_td_kept'");
    const td = catalog().chapterById.get('par.td1')!;
    td.examExercises = ['par.td1.ex2'];
    try {
      assert.equal(stat().readiness, 0);
      assert.equal(me().mastery, 0.5);
    } finally {
      td.examExercises = [];
      await attempt('par.td1.ex1', 0);
    }
  });

  it('paie la meilleure série, même interrompue depuis longtemps', () => {
    const before = me();
    for (const ago of [30, 29, 28, 27]) {
      run(
        'INSERT INTO exercise_attempts (user_id, exercise_id, subject_id, chapter_id, hints_used, self_grade, seconds, created_at) VALUES (?,?,?,?,0,2,NULL,?)',
        userId, 'par.td1.ex1', 'par', 'par.td1', new Date().setHours(12, 0, 0, 0) - ago * DAY
      );
    }
    const now = me();
    assert.equal(now.bestStreak, 4);
    assert.ok(now.score > before.score);
    assert.equal(me(Date.now() + 60 * DAY).score, now.score, 'deux mois sans réviser : le score ne bouge pas');
  });

  it('laisse la fenêtre de 7 jours ne compter que la période', () => {
    const week = select('week', userId, Date.now() + 60 * DAY).rows[0]!;
    assert.equal(week.sessionMinutes, 0);
    assert.equal(week.questions, 0);
    assert.equal(week.activeDays, 0);
    assert.equal(week.bestStreak, 4);
  });

  it('trouve la plus longue suite de jours, changement d’heure compris', () => {
    assert.equal(bestStreakOf(new Set()), 0);
    assert.equal(bestStreakOf(new Set(['2026-04-02', '2026-03-29', '2026-03-28', '2026-03-30'])), 3);
    assert.equal(bestStreakOf(new Set(['2026-12-31', '2027-01-01'])), 2);
  });
});

describe('migration du classement', () => {
  it('reprend les créneaux déjà faits avant la mise à jour', () => {
    const d = new DatabaseSync(':memory:');
    let version = 0;
    let last = 9; // d’abord la base telle qu’elle était
    const backend = {
      exec: (sql: string) => d.exec(sql),
      get: () => undefined,
      all: () => [],
      run: () => ({ changes: 0, lastId: 0 }),
      tx: <T>(fn: () => T): T => {
        if (version >= last) throw new Error('stop');
        return fn();
      },
      version: () => version,
      setVersion: (v: number) => void (version = v)
    };
    assert.throws(() => migrate(backend), /stop/);
    d.exec("INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (1, 'u', 'U', 'x', 0)");
    d.exec(`INSERT INTO study_slots (id, user_id, subject_id, day, start_min, minutes, done, created_at, updated_at) VALUES
      (1, 1, 'demo', '2026-10-01', 360, 90, 1, 0, 0), (2, 1, 'demo', '2026-10-01', 1380, 60, 1, 0, 0), (3, 1, 'demo', '2026-10-02', 600, 60, 0, 0, 0)`);
    last = Infinity;
    migrate(backend);
    const rows = d.prepare('SELECT day, COUNT(*) * 15 AS minutes, MIN(quarter) AS first, MAX(quarter) AS last FROM study_credits GROUP BY day').all();
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ day: '2026-10-01', minutes: 150, first: 24, last: 95 }]);
  });
});
