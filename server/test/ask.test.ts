/** « Demander à une IA » : le document est construit pour ce qu'on a choisi, et le corrigé n'y est que sur demande. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/parcours';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { askDocument } = await import('../src/ai/ask.ts');
const { catalog } = await import('../src/content/catalog.ts');

describe('demander à une IA', () => {
  it('un CM entier : ses fiches, consignes en tête, sans exercices', () => {
    const d = askDocument('cm', 'par.cm1', false, catalog())!;
    assert.match(d.markdown, /^Tu es mon assistant de révision/);
    assert.match(d.markdown, /le CM1 entier « Notions de base »/);
    assert.match(d.markdown, /Le théorème/);
    assert.doesNotMatch(d.markdown, /Calculer \$1\+1\$/);
  });

  it('un TD entier : sa fiche, tous les exercices du prof, le cours demandé — mais pas les exercices en plus', () => {
    const d = askDocument('td', 'par.td1', false, catalog())!;
    assert.match(d.markdown, /Je n'ai pas joint le corrigé/);
    assert.match(d.markdown, /avec ses 2 exercices/);
    assert.match(d.markdown, /Calculer \$1\+1\$/);
    assert.match(d.markdown, /Calculer \$2\+2\$/);
    assert.doesNotMatch(d.markdown, /Calculer \$2\+3\$/, 'l’entraînement ajouté par le site n’est pas un exercice du TD');
    assert.match(d.markdown, /## Le cours qui s'y rapporte[\s\S]*On a \$a \+ b = b \+ a\$/);
    assert.doesNotMatch(d.markdown, /# Solution/);
    const withSol = askDocument('td', 'par.td1', true, catalog())!.markdown;
    assert.match(withSol, /Le corrigé est joint/);
    assert.match(withSol, /\$1\+1=2\$/);
    assert.match(withSol, /\$2\+2=4\$/);
  });

  it('une fiche de TD choisie comme « fiche » donne le TD entier, une fiche de cours reste une fiche', () => {
    assert.match(askDocument('chapter', 'par.td1', false, catalog())!.markdown, /le TD1 entier/);
    const fiche = askDocument('chapter', 'par.cm1', false, catalog())!;
    assert.match(fiche.markdown, /la fiche « CM1 — Notions de base »/);
    assert.doesNotMatch(fiche.markdown, /entier/);
  });

  it('un exercice : l\'énoncé et le cours qui s\'y rapporte, le corrigé seulement sur demande', () => {
    const d = askDocument('exercise', 'par.td1.ex1', false, catalog())!;
    assert.equal(d.title, 'Exercice 1');
    assert.match(d.markdown, /Où est le cours/);
    assert.match(d.markdown, /Le théorème/);
    assert.doesNotMatch(d.markdown, /# Solution/);
    assert.match(askDocument('exercise', 'par.td1.ex1', true, catalog())!.markdown, /# Solution[\s\S]*1\+1=2/);
  });

  it('un contenu inconnu donne rien, pas une erreur', () => {
    for (const k of ['cm', 'td', 'chapter', 'exercise', 'paper'] as const) assert.equal(askDocument(k, 'nope', false, catalog()), null, k);
  });
});
