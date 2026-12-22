/** Les questions proposées pour continuer : liées à la réponse et à tout ce qui a été abordé. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { followUps, pageIdeas } from '../../web/src/suggest.ts';
import { loadCatalog } from '../src/content/catalog.ts';
import { prepare } from '../src/ai/assistant.ts';

const base = { mode: 'course', answer: 'Une réponse simple.', asked: ['Explique le MTU'], topics: [] as string[], page: 'other' as const };

describe('suggestions pour continuer', () => {
  it('propose toujours quelques questions, jamais plus de quatre', () => {
    for (const mode of ['hint', 'step', 'solution', 'section', 'course', undefined]) {
      for (const page of ['exercise', 'chapter', 'other'] as const) {
        const r = followUps({ ...base, mode, page });
        assert.ok(r.length >= 2 && r.length <= 4, `${mode}/${page} : ${r.length}`);
      }
    }
  });

  it('colle à ce que la réponse contient : formule, méthode, code', () => {
    assert.ok(followUps({ ...base, answer: 'Voici :\n$$x = 1$$' }).includes('Explique cette formule terme par terme'));
    assert.ok(followUps({ ...base, answer: '> [!methode]\n> 1. A\n> 2. B' }).includes('Applique cette méthode sur un exemple chiffré'));
    assert.ok(followUps({ ...base, answer: 'Code :\n```java\nint x;\n```' }).includes('Explique ce code ligne par ligne'));
  });

  it('fait le lien avec ce qu’on a déjà vu', () => {
    const r = followUps({ ...base, topics: ['Singleton', 'Fabrique abstraite', 'Fabrique abstraite'] });
    assert.ok(r.includes('Fais le lien entre « Singleton » et « Fabrique abstraite »'), r.join(' | '));
    assert.ok(!followUps({ ...base, topics: ['Singleton'] }).some((q) => q.startsWith('Fais le lien')));
  });

  it('ne reproposes pas une question déjà posée, et propose un résumé après plusieurs échanges', () => {
    const r = followUps({ ...base, asked: ['Donne-moi un exemple', 'Explique plus simplement', 'Une autre'] });
    assert.ok(!r.includes('Donne-moi un exemple') && !r.includes('Explique plus simplement'));
    assert.ok(r.includes('Résume ce qu’on vient de voir'));
  });

  it('adapte les questions à un exercice (indice) et à une solution', () => {
    assert.ok(followUps({ ...base, mode: 'hint', page: 'exercise' }).includes('Donne-moi la solution'));
    assert.ok(followUps({ ...base, mode: 'solution', page: 'exercise' }).includes('Refais-le avec d’autres valeurs'));
  });

  it('ignore un titre de source trop long ou vide', () => {
    const r = followUps({ ...base, topics: ['A'.repeat(80), 'Singleton'] });
    assert.ok(!r.some((q) => q.startsWith('Fais le lien')));
  });

  it('sur une fiche, propose les actions de la page : surligner, leçon guidée', () => {
    const r = followUps({ ...base, page: 'chapter' }, 8);
    assert.ok(r.includes('Surligne les formules de cette fiche') && r.includes('Apprends-moi ce cours'));
  });

  it('propose des idées de page quand il n’y a rien à prolonger', () => {
    assert.ok(pageIdeas('exercise', []).length >= 3);
    assert.ok(!pageIdeas('chapter', ['Donne-moi un exemple']).includes('Donne-moi un exemple'));
    assert.ok(pageIdeas('other', []).length >= 2);
  });
});

describe('suggestions : les propositions s’exécutent', () => {
  const cat = loadCatalog();
  const ctx = { pathname: '/', subjects: [{ id: 'philo', name: 'Philosophie', code: 'PHI' }, { id: 'lca', name: 'Langues anciennes', code: 'LCA' }] };

  it('chaque proposition est comprise : soit une action, soit une question pour le modèle (jamais une commande déformée)', async () => {
    const { parseIntent } = await import('../../web/src/agent/intents.ts');
    const all = new Set<string>();
    for (const mode of ['hint', 'step', 'solution', 'section', 'course']) {
      for (const page of ['exercise', 'chapter', 'other'] as const) {
        for (const q of followUps({ ...base, mode, page, answer: '$$x$$ > [!methode] 1. a 2. b ```x```', asked: ['a', 'b', 'c'], topics: ['Planning de processus', 'Ordonnancement des classements'] }, 12)) all.add(q);
        for (const q of pageIdeas(page, [])) all.add(q);
      }
    }
    const actionQuestions = new Set(['Surligne les formules de cette fiche', 'Apprends-moi ce cours', 'Fais-moi visiter l’application', 'Où est le classement ?', 'Que peux-tu faire ?']);
    const bad: string[] = [];
    for (const q of all) {
      const intent = parseIntent(q, ctx);
      if (actionQuestions.has(q) ? !intent : intent) bad.push(`${q} → ${JSON.stringify(intent?.actions)}`);
    }
    assert.deepEqual(bad, []);
  });

});
