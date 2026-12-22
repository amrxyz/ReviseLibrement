/** Mise en forme des réponses du modèle : délimiteurs LaTeX, blocs de formule, encadrés. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { endsCleanly, finishAnswer, formatAnswer, inOpenBlock, splitSteps } from '../../web/src/answerFormat.ts';

describe('réponses du modèle : formules', () => {
  it('convertit les délimiteurs LaTeX \\( \\) et \\[ \\]', () => {
    assert.equal(formatAnswer('On a \\(x^2\\) ici.'), 'On a $x^2$ ici.');
    assert.match(formatAnswer('Soit \\[a+b\\] fini'), /\n\$\$a\+b\$\$\n/);
  });

  it('garde un bloc $$ ouvert et fermé sur plusieurs lignes sans y insérer de ligne vide', () => {
    const out = formatAnswer('Idée.\n$$\na = b\n$$\nSuite.');
    assert.equal(out, 'Idée.\n\n$$\na = b\n$$\n\nSuite.');
  });

  it('sépare une formule seule du texte qui la précède et la suit', () => {
    assert.equal(formatAnswer('Voici :\n$$x = 1$$\nFin.'), 'Voici :\n\n$$x = 1$$\n\nFin.');
  });
});

describe('réponses du modèle : méthode en étapes', () => {
  it('remet sur leurs lignes un encadré et des étapes collés dans un paragraphe', () => {
    const raw = 'La méthode : retourne cet attribut. > **Méthode en étapes** 1. Rendre le constructeur privé. 2. Déclarer une variable statique. 3. Implémenter getInstance().';
    const out = formatAnswer(raw);
    assert.match(out, /\n\n> \[!methode\]\n>\n> 1\. Rendre le constructeur privé\.\n> 2\. Déclarer une variable statique\.\n> 3\. Implémenter getInstance\(\)\.$/);
  });

  it("transforme n'importe quel encadré intitulé « Méthode » en encadré méthode", () => {
    assert.match(formatAnswer('> [!astuce] Méthode en étapes\n> 1. A\n> 2. B'), /^> \[!methode\]\n> 1\. A/);
    assert.match(formatAnswer('> **Marche à suivre** :\n> 1. A\n> 2. B'), /^> \[!methode\]\n> 1\. A/);
    // un titre qui n'est pas l'intitulé de la méthode est gardé
    assert.match(formatAnswer('> [!methode] Pour un Singleton\n> 1. A\n> 2. B'), /^> \[!methode\] Pour un Singleton/);
  });

  it('rend identiques toutes les façons dont un petit modèle écrit une méthode', () => {
    const want = '> [!methode]\n> 1. Rendre le constructeur `private`.\n> 2. Autre.';
    const forms = [
      '> [!methode] **Méthode** >\n> 1. Rendre le constructeur `private`. >\n> 2. Autre. >',
      '[!methode] **Méthode** >\n1. Rendre le constructeur `private`. >\n2. Autre. >',
      '> [!methode] **Méthode**\n> > 1. Rendre le constructeur `private`.\n> > 2. Autre.',
      '> **[!methode] Méthode** >\n\n1. Rendre le constructeur `private`. >\n2. Autre. >',
      '- [!methode] Méthode\n\n1. Rendre le constructeur `private`.\n2. Autre.'
    ];
    for (const f of forms) assert.equal(formatAnswer(`Texte.\n\n${f}`).replace('Texte.\n\n', '').replace(/\n>\n/, '\n'), want, f);
  });

  it("ne laisse jamais un « > » en fin de ligne, ni l'étiquette brute à l'écran", () => {
    const out = formatAnswer('Intro.\n\n[!astuce] Un conseil >\nA lire. >');
    assert.ok(!/>\s*$/m.test(out.replace(/^>\s?/gm, '')), out);
    assert.ok(out.startsWith('Intro.\n\n> [!astuce]'));
  });

  it('met chaque étape sur sa ligne, dans un encadré ou non', () => {
    assert.equal(formatAnswer('Voici : 1. Lire. 2. Calculer. 3. Conclure.'), 'Voici :\n\n1. Lire.\n2. Calculer.\n3. Conclure.');
    assert.equal(formatAnswer('> [!methode] M\n> 1. Lire. 2. Calculer.'), '> [!methode] M\n> 1. Lire.\n> 2. Calculer.');
  });

  it('ne casse ni une phrase avec un nombre décimal, ni un bloc de code', () => {
    assert.equal(formatAnswer('Le résultat vaut 2. 5 est suivant.'), 'Le résultat vaut 2. 5 est suivant.');
    const code = '```java\n// 1. a 2. b\nint x;\n```';
    assert.equal(formatAnswer(code), code);
    assert.equal(splitSteps('un seul 1. pas'), null);
    assert.equal(splitSteps('1. a 3. c'), null);
  });

  it('laisse une inégalité dans une phrase', () => {
    assert.equal(formatAnswer('Si x. > 0 alors ok.'), 'Si x. > 0 alors ok.');
    assert.equal(formatAnswer('On a f(x) > 0 donc ok.'), 'On a f(x) > 0 donc ok.');
  });
});

describe('réponses du modèle : fin propre', () => {
  const FENCE = '```';

  it('reconnaît une réponse terminée, un bloc de code ou une formule ouverts', () => {
    assert.equal(endsCleanly('Une phrase finie.'), true);
    assert.equal(endsCleanly(`Voici :\n${FENCE}java\nclass A {}\n${FENCE}`), true);
    assert.equal(endsCleanly(`Voici :\n${FENCE}java\nclass Ligne {...`), false);
    assert.equal(inOpenBlock(`${FENCE}java\nint x;`), true);
    assert.equal(endsCleanly('On pose $$x = 1'), false);
    assert.equal(endsCleanly('Une phrase coupée au milieu de la'), false);
  });

  it('ne coupe pas une réponse finie', () => {
    assert.deepEqual(finishAnswer('Tout est dit.'), { text: 'Tout est dit.', cut: false });
  });

  it('revient à la dernière fin de phrase quand la réponse est coupée en plein mot', () => {
    const r = finishAnswer('Le principe est simple. Chaque classe a une seule responsabilité. Elle ne doit pas gér');
    assert.equal(r.text, 'Le principe est simple. Chaque classe a une seule responsabilité.');
    assert.equal(r.cut, true);
  });

  it('referme un bloc de code coupé, sans perdre la moitié de la réponse', () => {
    const raw = `Proposer plutôt :\n${FENCE}java\nclass Ligne {`;
    const r = finishAnswer(raw);
    assert.equal(r.cut, true);
    assert.equal(inOpenBlock(r.text), false);
    assert.ok(r.text.includes('class Ligne {'));
  });

  it('revient avant un bloc de code coupé quand il y a une bonne phrase juste avant', () => {
    const raw = `Voici l'idée en deux phrases. C'est simple, vraiment.\n\nExemple :\n${FENCE}java\nclass A {`;
    const r = finishAnswer(raw);
    assert.equal(r.cut, true);
    assert.equal(inOpenBlock(r.text), false);
  });
});
