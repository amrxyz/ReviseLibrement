/** La mise en forme des corrigés : étapes en cartes, phrases en liste, encadrés — sans jamais rien perdre du texte ni des formules. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bulletize, flatten, parseSolution, promoteMath, splitBlocks, splitSentences } from '../../web/src/solutionFormat.ts';
import { catalog } from '../src/content/catalog.ts';

describe('splitSentences', () => {
  it('coupe aux fins de phrase et aux points-virgules, jamais dans une formule', () => {
    const t = "Intersection : $2m + \\dfrac{6\\,400}{m} = 250 \\iff m^2 - 125m + 3200 = 0$, discriminant $15\\,625 - 12\\,800 = 2\\,825$. En ces points la courbe **coupe** la droite de budget : l'individu peut atteindre une courbe plus haute ; il **ne maximise pas** son utilité. Optimum : $TMS = -\\dfrac12$, donc $s = \\dfrac m2$.";
    const p = splitSentences(t);
    assert.equal(p.length, 4);
    assert.ok(p[0]!.endsWith('2\\,825$.'));
    assert.ok(p[1]!.startsWith('En ces points') && p[1]!.endsWith('plus haute ;'));
    assert.ok(p[2]!.startsWith('il **ne maximise pas**'));
    assert.ok(p[3]!.startsWith('Optimum'));
    for (const piece of p) assert.equal((piece.match(/\$/g) ?? []).length % 2, 0, 'aucune formule coupée');
  });

  it('ne coupe pas après une abréviation, une initiale ou une décimale', () => {
    assert.equal(splitSentences('On a vu les cas usuels, etc. Puis la règle, cf. le cours.').length, 1);
    assert.equal(splitSentences('Voir M. Dupont pour le détail de la méthode employée ici.').length, 1);
    assert.equal(splitSentences('La valeur est 3.5 environ et la suite est donnée par la formule du cours qui suit.').length, 1);
  });

  it('un point-virgule ne coupe que si les deux morceaux sont assez longs', () => {
    assert.equal(splitSentences('Oui ; non ; peut-être.').length, 1);
    const long = 'On calcule la somme de tous les termes de la suite jusqu\'au rang cinq ; on en déduit alors la limite cherchée pour la suite complète.';
    assert.equal(splitSentences(long).length, 2);
  });
});

describe('bulletize', () => {
  it('laisse intacts les paragraphes courts, listes, tableaux, code et formules', () => {
    for (const b of ['Court.', '- un\n- deux', '1. un\n2. deux', '| a | b |\n|---|---|', '```c\nint x;\n```', '$$\nx = 1\n$$', '> [!retenir] Texte', '    indenté']) assert.equal(bulletize(b), b);
  });

  it('transforme un paragraphe dense en liste de phrases', () => {
    const p = 'Premier calcul complet de la quantité demandée à ce prix donné. Deuxième étape : on remplace dans la formule du cours. Troisième étape : on conclut sur la valeur obtenue.';
    const r = bulletize(p);
    assert.equal(r.split('\n').length, 3);
    assert.ok(r.split('\n').every((l) => l.startsWith('- ')));
  });

  it('deux phrases seulement : le paragraphe reste tel quel, sauf s’il est très long', () => {
    const court = 'Première phrase assez longue pour dépasser le seuil de la mise en liste automatique. Seconde phrase.';
    assert.equal(bulletize(court), court);
  });
});

describe('promoteMath', () => {
  it('sort une chaîne d’équivalences de sa phrase, sans toucher aux petites formules', () => {
    const p = 'Intersection : $2m + \\dfrac{6\\,400}{m} = 250 \\iff m^2 - 125m + 3200 = 0$, discriminant $15\\,625 = 2\\,825$ et le reste.';
    const r = promoteMath(p);
    assert.deepEqual(r, ['Intersection :', '$$\n2m + \\dfrac{6\\,400}{m} = 250 \\iff m^2 - 125m + 3200 = 0\n$$', 'discriminant $15\\,625 = 2\\,825$ et le reste.']);
    assert.deepEqual(promoteMath('Simple $a \\iff b$ ici.'), ['Simple $a \\iff b$ ici.']);
    assert.deepEqual(promoteMath('Pas de formule lourde : $x = 2$.'), ['Pas de formule lourde : $x = 2$.']);
  });

  it('laisse intacts listes, tableaux, code et formules déjà en bloc', () => {
    for (const b of ['- a $x \\iff y \\iff z \\iff w \\iff v \\iff u$', '| $x \\iff y \\iff z \\iff w \\iff v$ |', '$$\nx \\iff y\n$$']) assert.deepEqual(promoteMath(b), [b]);
  });
});

describe('parseSolution', () => {
  it('détecte les étapes numérotées, lettrées et leurs titres', () => {
    const b = parseSolution('**1. Les quatre segments.**\n\nTexte A.\n\n**a) Cas général** — texte B.\n\n**3.** Corps de l\'étape trois.');
    assert.deepEqual(b.map((x) => (x.kind === 'step' ? [x.badge, x.title] : x.kind)), [['1', 'Les quatre segments'], ['a', 'Cas général'], ['3', '']]);
    assert.equal((b[0] as { md: string }).md, 'Texte A.');
    assert.equal((b[1] as { md: string }).md, 'texte B.');
  });

  it('ne prend pas pour une étape un gras qui n’est pas un numéro', () => {
    const b = parseSolution('**2 000 octets** sont envoyés.\n\n**Conclusion.** Fini.\n\n**3.5 fois** plus.');
    assert.ok(b.every((x) => x.kind === 'md'));
  });

  it('les paragraphes « À retenir » et « Piège » deviennent des encadrés', () => {
    const b = parseSolution('**1.** Calcul.\n\n**À retenir :** la règle à garder en tête.\n\n**Piège.** Ne pas oublier le signe.');
    assert.deepEqual(b.map((x) => x.kind), ['step', 'note', 'note']);
    assert.deepEqual(b.filter((x) => x.kind === 'note').map((x) => (x as { tone: string }).tone), ['retenir', 'attention']);
    assert.equal((b[1] as { md: string }).md, 'la règle à garder en tête.');
  });

  it('un bloc de code ou une formule qui contient des lignes vides n’est pas coupé', () => {
    const md = '**1.** Voici :\n\n```text\nligne 1\n\nligne 3\n```\n\n$$\na = b\n\nc = d\n$$\n\n**2.** Suite.';
    const blocks = splitBlocks(md);
    assert.equal(blocks.length, 4);
    assert.ok(blocks[1]!.includes('ligne 3'));
    const p = parseSolution(md);
    assert.ok((p[0] as { md: string }).md.includes('ligne 1\n\nligne 3'));
  });
});

/** Les mots et les formules d'un texte, dans l'ordre : on doit les retrouver à l'identique après mise en forme. */
const tokens = (s: string) => {
  const code = s.match(/```[\s\S]*?```/g) ?? [];
  const prose = s.replace(/```[\s\S]*?```/g, ' ');
  const maths = prose.match(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g) ?? [];
  const words = prose.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // une formule sortie de sa phrase passe de $…$ à $$…$$ : c'est la même formule
  return { code: code.map((c) => c.replace(/\s+/g, '')), maths: maths.map((m) => m.replace(/\s+/g, '').replace(/^\$\$([\s\S]*)\$\$$/, '$$$1$$')), words };
};

