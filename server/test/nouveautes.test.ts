process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/parcours';
process.env.SESSION_DAYS = '30';

/* La rubrique « Nouveautés » du Relevé et le journal des ajouts qui la nourrit. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { loadCatalog } = await import('../src/content/catalog.ts');
const { contentKeys, datesOf, recordNew } = await import('../src/content/journal.ts');
const { buildNews } = await import('../src/content/news.ts');
const { buildApp } = await import('../src/app.ts');

const base = loadCatalog();
const keys = contentKeys(base);
const withDates = (journal: { avant: string[]; ajouts: Record<string, string[]> }) => ({ ...base, added: datesOf(journal) });

describe('journal des ajouts', () => {
  it('désigne chaque contenu par une clé', () => {
    assert.ok(keys.includes('fiche:par.td1'));
    assert.ok(keys.includes('exo:par.td1.ex1'));
    assert.ok(keys.includes('partie:par.cm1#theoreme'));
    assert.equal(new Set(keys).size, keys.length);
  });

  it('ne date que ce qu’il ne connaît pas encore, une seule fois', () => {
    const journal = { avant: keys.filter((k) => !k.includes('td1')), ajouts: {} as Record<string, string[]> };
    const fresh = recordNew(journal, keys, '2026-11-27');
    assert.deepEqual(fresh.filter((k) => !k.includes('td1')), []);
    assert.ok(fresh.length > 0);
    assert.deepEqual(recordNew(journal, keys, '2026-11-28'), []);
    assert.deepEqual(Object.keys(journal.ajouts), ['2026-11-27']);
  });
});

describe('nouveautés', () => {
  it('sans journal, ou quand tout était déjà là, n’annonce rien', () => {
    assert.deepEqual(buildNews(base, '2026-11-27'), []);
    assert.deepEqual(buildNews(withDates({ avant: keys, ajouts: {} }), '2026-11-27'), []);
  });

  it('annonce une fiche nouvelle une seule fois, sans répéter ses exercices', () => {
    const isTd = (k: string) => k.includes('par.td1');
    const days = buildNews(withDates({ avant: keys.filter((k) => !isTd(k)), ajouts: { '2026-11-27': keys.filter(isTd) } }), '2026-11-27');
    assert.equal(days.length, 1);
    assert.equal(days[0]!.items.length, 1);
    const [item] = days[0]!.items;
    assert.equal(item!.type, 'td');
    assert.equal(item!.title, 'TD1 — Premiers exercices');
    assert.equal(item!.detail, '3 exercices');
    assert.equal(item!.to, '/chapitres/par.td1');
  });

  it('annonce un complément quand une fiche déjà en ligne gagne un exercice', () => {
    const late = 'exo:par.td1.ex2';
    const days = buildNews(withDates({ avant: keys.filter((k) => k !== late), ajouts: { '2026-11-20': [late] } }), '2026-11-27');
    assert.deepEqual(days.map((d) => d.date), ['2026-11-20']);
    assert.equal(days[0]!.items[0]!.type, 'complement');
    assert.equal(days[0]!.items[0]!.detail, '1 exercice en plus');
  });

  it('date d’aujourd’hui ce qui n’est pas encore au journal, et oublie ce qui a plus de trente jours', () => {
    const one = 'exo:par.td1.ex1';
    const two = 'exo:par.td1.ex2';
    const days = buildNews(withDates({ avant: keys.filter((k) => k !== one && k !== two), ajouts: { '2026-10-01': [two] } }), '2026-11-27');
    assert.deepEqual(days.map((d) => d.date), ['2026-11-27']);
  });

  it('exige une connexion', async () => {
    assert.equal((await buildApp().request('/api/news', { headers: { host: 'localhost' } })).status, 401);
  });
});
