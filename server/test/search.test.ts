/** Recherche : l'extrait est centré sur le mot trouvé, et le surlignage ignore accents et majuscules. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markParts } from '../../web/src/markParts.ts';

const { snippetAround } = await import('../src/routes/content.ts');

const LONG = 'Une ACL (Access Control List) est une liste de filtrage de paquets : elle dit au routeur, pour chaque paquet qui passe, s\'il faut le permettre (permit) ou le refuser (deny). '.repeat(3) + 'Le masque générique est un masque de sous-réseau inversé : les 1 deviennent des 0.';

describe('extrait d’un résultat', () => {
  it('montre le mot cherché dans son contexte, pas le début du texte', () => {
    const s = snippetAround(LONG, ['generique']);
    assert.match(s, /générique/);
    assert.ok(s.startsWith('… '), 'le début est coupé : points de suspension');
    assert.ok(s.length < 220);
  });

  it('coupe aux limites de mots, jamais au milieu', () => {
    const s = snippetAround(LONG, ['masque']).replace(/^… /, '').replace(/ …$/, '');
    for (const w of s.split(' ')) assert.ok(w.length < 20, `mot tronqué ? « ${w} »`);
    assert.doesNotMatch(s, /\s[a-zé]{1,2}\s…$/);
  });

  it('commence au début quand le mot y est, et ne coupe pas un texte court', () => {
    assert.ok(!snippetAround(LONG, ['acl']).startsWith('…'));
    assert.equal(snippetAround('Une phrase courte.', ['phrase']), 'Une phrase courte.');
    assert.equal(snippetAround('Texte sans le mot', ['absent']), 'Texte sans le mot');
  });

  it('nettoie le Markdown et le LaTeX', () => {
    assert.equal(snippetAround('**Gras** et $\\alpha x$ ici', ['gras']), 'Gras et x ici');
  });
});

describe('surlignage', () => {
  const hits = (text: string, q: string) => markParts(text, q).filter((p) => p.hit).map((p) => p.text);

  it('ignore accents et majuscules, dans les deux sens', () => {
    assert.deepEqual(hits('Le masque générique est un Masque inversé', 'masque generique'), ['masque', 'générique', 'Masque']);
    assert.deepEqual(hits('Sémaphore et semaphore', 'SÉMAPHORE'), ['Sémaphore', 'semaphore']);
  });

  it('recompose exactement le texte d’origine', () => {
    const text = 'À quoi sert une ACL — ACL standard (2 fois)';
    assert.equal(markParts(text, 'acl').map((p) => p.text).join(''), text);
    assert.equal(markParts(text, 'zzz').length, 1);
  });

  it('ignore les mots d’une seule lettre', () => {
    assert.deepEqual(hits('a b c ab', 'a b'), []);
  });
});
