import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { edgeKey, parseUml, toUmlSource } from '../../web/src/uml.ts';
import { flashDeck, gradeDiagram, gradeSpotting, javaFor, javaQuizzes, mutate, resolveKey, walkVisible, type Accept, type MemberMarks, type NodeFlag } from '../../web/src/umlPractice.ts';
import { loadCatalog } from '../src/content/catalog.ts';

const REF = parseUml(`
abstract class Component { +abstract Operation() }
class ConcreteComponent
abstract class Decorator
class ConcreteDecoratorA
ConcreteComponent --|> Component
Decorator --|> Component
Decorator o-- Component : component
ConcreteDecoratorA --|> Decorator
`);
const ACCEPT: Accept[] = [
  { node: 'Component', kinds: ['abstract', 'interface'], note: 'interface acceptée' },
  { edge: 'ConcreteComponent --|> Component', alt: ['ConcreteComponent ..|> Component'], note: 'réalisation acceptée' }
];
const clone = () => parseUml(toUmlSource(REF));

describe('correction d’un diagramme', () => {
  it('le diagramme du prof vaut 100 %', () => {
    const r = gradeDiagram(REF, clone(), ACCEPT);
    assert.equal(r.score, 1);
    assert.equal(r.perfect, true);
    assert.equal(r.findings.length, 0);
  });

  it('une variante acceptée compte juste, avec une remarque', () => {
    const s = clone();
    s.nodes.find((n) => n.id === 'Component')!.kind = 'interface';
    s.edges[0]!.kind = 'implements';
    const r = gradeDiagram(REF, s, ACCEPT);
    assert.equal(r.perfect, true);
    assert.equal(r.score, 1);
    assert.equal(r.findings.filter((f) => f.level === 'note').length, 2);
  });

  it('repère une relation à l’envers, une mauvaise nature et une classe en trop', () => {
    const s = clone();
    s.edges[1] = { from: 'Component', to: 'Decorator', kind: 'extends' };           // à l'envers
    s.edges[2] = { ...s.edges[2]!, kind: 'composition' };                            // losange plein au lieu de vide
    s.nodes.find((n) => n.id === 'Decorator')!.kind = 'class';                      // abstraite oubliée
    s.nodes.push({ id: 'Leaf', kind: 'class', members: [] });
    const r = gradeDiagram(REF, s, ACCEPT);
    const texts = r.findings.map((f) => f.text).join('\n');
    assert.match(texts, /À l’envers : Decorator hérite de Component/);
    assert.match(texts, /agrégation attendue, pas composition/);
    assert.match(texts, /« Decorator » doit être une classe abstraite/);
    assert.match(texts, /« Leaf » ne fait pas partie/);
    assert.equal(r.perfect, false);
    assert.ok(r.score > 0.4 && r.score < 0.9, `score ${r.score}`);
  });

  it('signale les manques', () => {
    const s = clone();
    s.edges.pop();
    s.nodes = s.nodes.filter((n) => n.id !== 'ConcreteDecoratorA');
    const r = gradeDiagram(REF, s, ACCEPT);
    assert.ok(r.findings.some((f) => /Il manque la classe « ConcreteDecoratorA »/.test(f.text)));
    assert.ok(r.findings.some((f) => /Il manque une relation : ConcreteDecoratorA hérite de Decorator/.test(f.text)));
  });
});

describe('diagramme à fautes', () => {
  it('fabrique des fautes réelles, jamais une variante acceptée, et les corrige', () => {
    for (let seed = 0; seed < 25; seed++) {
      const { model, mutations } = mutate(REF, ACCEPT, `s${seed}`, 3);
      assert.ok(mutations.length >= 2, `graine ${seed} : ${mutations.length} faute(s)`);
      // Le diagramme faussé n'est plus juste…
      assert.equal(gradeDiagram(REF, model, ACCEPT).perfect, false);
      // … et chaque faute est bien une faute (pas une variante tolérée).
      for (const m of mutations) {
        assert.notEqual(m.wrong, 'ConcreteComponent ..|> Component');
        assert.notEqual(m.wrong, 'Component : interface');
      }
      // Tout trouver et tout corriger vaut 100 %.
      const edges: Record<number, { kind: 'extends'; flip: boolean }> = {};
      const nodes: Record<string, NodeFlag[]> = {};
      for (const m of mutations) {
        if ('edge' in m.target) edges[m.target.edge] = m.fix as never;
        else if ('member' in m.target) (nodes[m.target.node] ??= []).push({ member: m.target.member, ...(m.fix as { member: MemberMarks }).member });
        else (nodes[m.target.node] ??= []).push({ kind: (m.fix as { nodeKind: 'abstract' }).nodeKind });
      }
      assert.equal(gradeSpotting(mutations, { edges, nodes }).score, 1);
    }
  });

  it('fausse aussi les membres d’un Singleton (constructeur public, static oublié)', () => {
    const one = parseUml('class Singleton { -static uniqueInstance: Singleton ; -Singleton() ; +static getInstance(): Singleton ; +log(msg: String) }');
    const seen = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const { model, mutations } = mutate(one, [], `m${seed}`, 2);
      assert.equal(mutations.length, 2);
      for (const m of mutations) seen.add(m.wrong);
      assert.equal(gradeDiagram(one, model).perfect, true, 'les membres ne sont pas notés par la correction du diagramme');
    }
    assert.ok(seen.has('+Singleton()'), [...seen].join(' | '));
    assert.ok(seen.has('-uniqueInstance: Singleton'));
    assert.ok(seen.has('+getInstance(): Singleton'));
  });

  it('une fausse alerte coûte', () => {
    const { mutations } = mutate(REF, ACCEPT, 'x', 2);
    const r = gradeSpotting(mutations, { edges: { 99: { kind: 'extends', flip: false } }, nodes: {} });
    assert.equal(r.falseAlarms, 1);
    assert.equal(r.score, 0);
  });
});

describe('UML ↔ Java', () => {
  it('traduit chaque relation', () => {
    assert.match(javaFor({ from: 'Milk', to: 'CondimentDecorator', kind: 'extends' }), /class Milk extends CondimentDecorator/);
    assert.match(javaFor({ from: 'RealProvider', to: 'Provider', kind: 'implements' }), /implements Provider/);
    assert.match(javaFor({ from: 'Decorator', to: 'Component', kind: 'aggregation', label: 'component' }), /Decorator\(Component component\)/);
    assert.match(javaFor({ from: 'Maison', to: 'Piece', kind: 'composition', toMult: '1..*' }), /List<Piece> piece = new ArrayList<>\(\)/);
    assert.match(javaFor({ from: 'Creator', to: 'Product', kind: 'dependency', label: 'crée' }), /return new Product\(\)/);
  });

  it('chaque question a une seule bonne réponse, et le même code à l’envers en piège', () => {
    for (const q of javaQuizzes(REF, 't')) {
      assert.equal(new Set(q.choices).size, q.choices.length);
      assert.equal(q.choices[q.answer], javaFor(q.edge, REF));
    }
  });
});

describe('construction guidée et clés', () => {
  it('révèle les classes des relations, et lit les clés avec ou sans rôle', () => {
    const v = walkVisible(REF, [{ add: ['Component'] }, { add: ['Decorator o-- Component : component'] }], 2);
    assert.deepEqual([...v.nodes].sort(), ['Component', 'Decorator']);
    assert.equal(v.edges.size, 1);
    assert.deepEqual(resolveKey(REF, 'Decorator o-- Component : component'), { edge: 2 });
    assert.deepEqual(resolveKey(REF, 'Decorator o-- Component'), { edge: 2 });
    assert.equal(resolveKey(REF, 'Decorator --> Component'), null);
    assert.equal(edgeKey(REF.edges[2]!), 'Decorator o-- Component');
  });

  it('la révision éclair donne des cartes jouables', () => {
    const deck = flashDeck('t', 20);
    assert.equal(deck.length, 20);
    for (const c of deck) {
      assert.ok(c.answer >= 0 && c.answer < c.choices.length, c.id);
      assert.equal(new Set(c.choices.map((x) => JSON.stringify(x))).size, c.choices.length, c.id);
    }
  });
});

