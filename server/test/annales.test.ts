import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Paper } from '../src/content/schema.ts';

const question = (refs: unknown[] = [{ chapter: 'nsi.creation' }]) => ({ id: 'q1', points: 2, prompt: 'Une question ?', answer: 'Une réponse.', refs });
const base = { id: 'nsi.annale-2021-examen', subject: 'nsi', title: 'Annale 2021', minutes: 90, summary: 'Le sujet de décembre 2021.', parts: [{ title: 'Partie 1', questions: [question()] }] };
const annale = { year: 2021, session: 'examen', file: 'Annales/Examen-2021.pdf', correction: 'ia' };

describe('annales : schéma', () => {
  it('accepte une annale complète, notée sur autre chose que 20', () => {
    const r = Paper.safeParse({ ...base, kind: 'annale', annale });
    assert.equal(r.success, true);
    assert.equal(r.success && r.data.annale?.session, 'examen');
  });

  it('exige le bloc « annale » pour kind: annale, et le refuse pour un sujet blanc', () => {
    assert.equal(Paper.safeParse({ ...base, kind: 'annale' }).success, false);
    assert.equal(Paper.safeParse({ ...base, kind: 'blanc', annale }).success, false);
  });

  it('un sujet blanc garde l’exigence d’un renvoi vers le cours, une annale non (matière sans fiches)', () => {
    const noRefs = { ...base, parts: [{ title: 'Partie 1', questions: [question([])] }] };
    assert.equal(Paper.safeParse({ ...noRefs, kind: 'blanc' }).success, false);
    assert.equal(Paper.safeParse({ ...noRefs, kind: 'annale', annale }).success, true);
  });

  it('refuse une année ou une session hors norme', () => {
    assert.equal(Paper.safeParse({ ...base, kind: 'annale', annale: { ...annale, year: 1999 } }).success, false);
    assert.equal(Paper.safeParse({ ...base, kind: 'annale', annale: { ...annale, session: 'partiel' } }).success, false);
  });

  it('par défaut, un sujet est un sujet blanc', () => {
    const r = Paper.safeParse(base);
    assert.equal(r.success && r.data.kind, 'blanc');
  });
});

describe('annales : « où est le cours ? »', () => {
  const base = { id: 'svt.annale-2021-examen', subject: 'svt', title: 'Annale', minutes: 90, summary: 'Le sujet de décembre 2021.', kind: 'annale', annale: { year: 2021, session: 'examen', file: 'a.pdf', correction: 'ia' } };
  const question = (needs: unknown[]) => ({ id: 'p1-q1', points: 1, prompt: 'Une question ?', answer: 'Une réponse.', needs });
  const paper = (needs: unknown[]) => Paper.safeParse({ ...base, parts: [{ title: 'Partie 1', questions: [question(needs)] }] });

  it('accepte une section de fiche ou une page de PDF', () => {
    assert.equal(paper([{ chapter: 'svt.jeux', section: 'graphes-alternes' }]).success, true);
    assert.equal(paper([{ file: 'cours.pdf', page: 12, to: 14, title: 'Forêts aléatoires', course: 'CM5 — Méthodes ensemblistes' }]).success, true);
  });

  it('refuse une page nulle ou un renvoi incomplet', () => {
    assert.equal(paper([]).success, true, 'sans « needs », le sujet reste valide');
    assert.equal(paper([{ file: 'cours.pdf', page: 0, title: 'Forêts', course: 'CM5 — Cours' }]).success, false);
    assert.equal(paper([{ file: 'cours.pdf', page: 3 }]).success, false);
    assert.equal(paper([{ chapter: 'svt.jeux' }]).success, false);
  });
});
