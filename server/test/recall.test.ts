/** Le rappel de cours d'une étape : la bonne section, le bon passage (la formule) surligné. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalog, type Catalog } from '../src/content/catalog.ts';
import { recallFor, splitBlocks } from '../src/content/recall.ts';

const sec = (id: string, title: string, body: string) => ({ id, title, kind: 'notion', body, origin: 'cours', src: [{ file: 'cm.pdf', page: 3 }] });
const fake = {
  chapterById: new Map([
    ['c1', { id: 'c1', part: 'cm', kind: 'cours', order: 1, title: 'Le gradient', subject: 's', sections: [
      sec('descente', 'Descente de gradient', "On met à jour le point à chaque itération.\n\n$$x_{k+1} = x_k - \\alpha \\nabla f(x_k)$$\n\n> [!attention] Le pas\n> Un pas trop grand fait diverger."),
      sec('convexe', 'Fonctions convexes', "Une fonction est convexe si sa hessienne est positive.\n\n$$\\nabla^2 f \\succeq 0$$")
    ] }]
  ])
} as unknown as Catalog;

describe('splitBlocks', () => {
  it('garde une formule multi-lignes, un encadré et un bloc de code entiers', () => {
    const b = splitBlocks('Texte.\n\n$$\na = b\n\n+ c\n$$\n\n> [!retenir] A\n> suite\n\n```java\nint x;\n\nint y;\n```\n\nFin.');
    assert.equal(b.length, 5);
    assert.ok(b[1]!.includes('+ c'));
    assert.ok(b[2]!.startsWith('> [!retenir]') && b[2]!.includes('suite'));
    assert.ok(b[3]!.includes('int y;'));
  });
  it('sépare un paragraphe de l’encadré qui le suit sans ligne vide', () => {
    assert.equal(splitBlocks('Texte\n> [!astuce] B\n> corps').length, 2);
  });
});

describe('recallFor', () => {
  it('choisit la section de l’étape et surligne la formule demandée', () => {
    const r = recallFor({ step: 'Écris la mise à jour de la descente de gradient', check: undefined as never, needs: [], chapterId: 'c1' } as never, fake);
    assert.equal(r?.sectionId, 'descente');
    // La phrase qui annonce la formule et la formule elle-même.
    assert.equal(r?.blocks.filter((b) => b.hit).length, 2);
    assert.ok(r?.blocks.some((b) => b.hit && b.md.includes('x_{k+1}')));
  });
  it('préfère les sections désignées par l’exercice', () => {
    const r = recallFor({ step: 'Vérifie que la hessienne est positive', needs: [{ chapterId: 'c1', sectionId: 'convexe' }], chapterId: 'c1' }, fake);
    assert.equal(r?.sectionId, 'convexe');
    assert.ok(r?.blocks.some((b) => b.hit && b.md.includes('hessienne')));
  });
  it('ne montre rien quand l’étape ne ressemble à aucun passage et que l’exercice ne désigne rien', () => {
    assert.equal(recallFor({ step: 'Lis attentivement le texte du sujet', needs: [], chapterId: 'c1' }, fake), null);
  });
  it('affiche la section désignée sans surlignage quand aucun passage ne ressemble à l’étape', () => {
    const r = recallFor({ step: 'Lis attentivement le texte du sujet', needs: [{ chapterId: 'c1', sectionId: 'descente' }], chapterId: 'c1' }, fake);
    assert.equal(r?.sectionId, 'descente');
    assert.ok(r!.blocks.every((b) => !b.hit));
  });
  it('ignore une section qui n’existe plus', () => {
    assert.equal(recallFor({ step: 'gradient', needs: [{ chapterId: 'c1', sectionId: 'disparue' }], chapterId: 'c1' }, fake), null);
  });
});
