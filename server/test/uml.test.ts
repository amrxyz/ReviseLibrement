import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { layoutUml, parseMember, parseUml } from '../../web/src/uml.ts';

const DECORATOR = `
interface Boisson { +cout(): int ; +description(): String }
abstract class DecorateurCondiment {
  #boisson: Boisson
  +cout(): int
}
class Expresso
class Moka <<décorateur>>
Expresso ..|> Boisson
DecorateurCondiment ..|> Boisson
DecorateurCondiment o-- Boisson
Moka --|> DecorateurCondiment
`;

describe('diagrammes UML', () => {
  it('lit les blocs, les membres, les stéréotypes et les relations', () => {
    const m = parseUml(DECORATOR);
    assert.equal(m.nodes.length, 4);
    const boisson = m.nodes.find((n) => n.id === 'Boisson')!;
    assert.equal(boisson.kind, 'interface');
    assert.deepEqual(boisson.members, ['+cout(): int', '+description(): String']);
    assert.deepEqual(m.nodes.find((n) => n.id === 'DecorateurCondiment')!.members, ['#boisson: Boisson', '+cout(): int']);
    assert.equal(m.nodes.find((n) => n.id === 'Moka')!.stereotype, 'décorateur');
    assert.deepEqual(m.edges.map((e) => e.kind), ['implements', 'implements', 'aggregation', 'extends']);
  });

  it('range les parents au-dessus des enfants', () => {
    const l = layoutUml(parseUml(DECORATOR));
    const y = (id: string) => l.boxes.find((b) => b.id === id)!.y;
    assert.ok(y('Boisson') < y('Expresso'));
    assert.ok(y('Boisson') < y('DecorateurCondiment'));
    assert.ok(y('DecorateurCondiment') < y('Moka'));
    assert.ok(l.width > 0 && l.height > 0);
    for (const e of l.edges) assert.ok(e.path.length >= 2);
  });

  it('place un client sous ce qui le fait vivre, sans lien de hiérarchie', () => {
    const l = layoutUml(parseUml('class Client\nclass Facade\nclass Camera\nClient --> Facade : utilise\nFacade --> Camera'));
    const y = (id: string) => l.boxes.find((b) => b.id === id)!.y;
    assert.ok(y('Client') < y('Facade') && y('Facade') < y('Camera'));
    assert.equal(l.edges[0]!.label, 'utilise');
  });

  it('refuse une ligne incompréhensible plutôt que de dessiner un schéma faux', () => {
    assert.throws(() => parseUml('class A\nA ==> B'), /non comprise/);
  });

  it('accepte les noms de classe accentués des sujets d’annales', () => {
    const m = parseUml('abstract class PersonnageArmé\nclass Nazgûl\nclass Pokémon <<Context>> { +peutAttaquer(): boolean }\nNazgûl --|> PersonnageArmé\nPokémon --> "0..1" Epée : arme');
    assert.deepEqual(m.nodes.map((n) => n.id), ['PersonnageArmé', 'Nazgûl', 'Pokémon', 'Epée']);
    assert.deepEqual(m.edges.map((e) => `${e.from} ${e.kind} ${e.to}`), ['Nazgûl extends PersonnageArmé', 'Pokémon association Epée']);
  });

  it('lit les multiplicités, entre guillemets ou en fin de libellé', () => {
    const m = parseUml(`class Ligne
class Produit
class Commande
Ligne "1" --> "0..*" Produit : produits
Commande o-- Ligne : lignes 1..*`);
    assert.deepEqual(m.edges[0], { from: 'Ligne', to: 'Produit', kind: 'association', label: 'produits', fromMult: '1', toMult: '0..*' });
    assert.equal(m.edges[1]!.label, 'lignes');
    assert.equal(m.edges[1]!.toMult, '1..*');
  });

  it('range les membres en attributs et opérations, avec static et abstract', () => {
    assert.deepEqual(parseMember('-static uniqueInstance: Singleton'), { text: '-uniqueInstance: Singleton', kind: 'attr', isStatic: true, isAbstract: false });
    assert.deepEqual(parseMember('+abstract draw(w: Window)'), { text: '+draw(w: Window)', kind: 'op', isStatic: false, isAbstract: true });
    assert.equal(parseMember('-Singleton()').kind, 'op');
    const l = layoutUml(parseUml('class Logger { -count: int ; +log(m: String) ; +static get(): Logger ; -name: String }'));
    const b = l.boxes[0]!;
    assert.deepEqual(b.attrs.map((a) => a.text), ['-count: int', '-name: String']);
    assert.deepEqual(b.ops.map((o) => o.text), ['+log(m: String)', '+get(): Logger']);
    assert.ok(b.attrH > 0 && b.opsH > 0 && b.h === b.headH + b.attrH + b.opsH);
  });

  it('trace des flèches orthogonales qui ne traversent aucune boîte', () => {
    const l = layoutUml(parseUml(`
interface Visitor { +visit(c: Character) }
abstract class Glyph { +abstract accept(v: Visitor) }
class Character
class Line
class SpellChecking
class Client
Character --|> Glyph
Line --|> Glyph
SpellChecking ..|> Visitor
Glyph ..> Visitor : accept
Client --> Glyph
Client --> Visitor
Line o-- Glyph : children 0..*
`));
    for (const e of l.edges) {
      for (let k = 0; k + 1 < e.path.length; k++) {
        const [x1, y1] = e.path[k]!, [x2, y2] = e.path[k + 1]!;
        assert.ok(x1 === x2 || y1 === y2, `segment oblique sur ${e.from} → ${e.to}`);
        for (let s = 1; s < 20; s++) {
          const x = x1 + ((x2 - x1) * s) / 20, y = y1 + ((y2 - y1) * s) / 20;
          for (const b of l.boxes) assert.ok(!(x > b.x + 0.5 && x < b.x + b.w - 0.5 && y > b.y + 0.5 && y < b.y + b.h - 0.5), `${e.from} → ${e.to} traverse ${b.id}`);
        }
      }
      // L'arrivée touche bien une boîte : le trait ne s'arrête pas dans le vide.
      const [ex, ey] = e.path[e.path.length - 1]!;
      assert.ok(l.boxes.some((b) => ex >= b.x - 0.5 && ex <= b.x + b.w + 0.5 && ey >= b.y - 0.5 && ey <= b.y + b.h + 0.5), `${e.from} → ${e.to} ne touche pas sa cible`);
    }
    assert.equal(l.edges.find((e) => e.label === 'children')!.toMult, '0..*');
  });
});
