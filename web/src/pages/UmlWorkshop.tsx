import { useMemo, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import type { SubjectDetail, UmlNotionFull, UmlPatternSummary } from '../api';
import { useUmlSpace } from '../hooks';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { Tasks } from '../components/Tasks';
import { EdgeSample, Uml } from '../components/Uml';
import { ScoreLine, useUmlProgress } from '../components/UmlKit';
import { AiBadge, Empty, ErrorNote, Spinner } from '../components/ui';
import type { EdgeKind } from '../uml';
import { flashDeck, KIND_NAME, readEdge, type FlashFace } from '../umlPractice';

/**
 * L'atelier UML d'une matière (onglet « Atelier UML ») : tout ce qu'il faut savoir par cœur sur le diagramme de classes
 * (les six relations, les classes abstraites, les interfaces…), chaque notion avec ses exercices, une révision éclair
 * tirée au hasard, un bac à sable, et les design patterns à reproduire (pages/UmlPattern.tsx).
 */

const FAMILIES = [
  { id: 'creation', label: 'Patterns de création' },
  { id: 'structure', label: 'Patterns de structure' },
  { id: 'comportement', label: 'Patterns de comportement' }
] as const;
const GROUPS = [
  { id: 'classes', label: 'Les classes', hint: 'Compartiments, visibilité, statique, classe abstraite, interface.' },
  { id: 'relations', label: 'Les relations', hint: 'Ce que dit chaque trait, et son code Java.' },
  { id: 'choisir', label: 'Choisir la bonne', hint: 'Les confusions qui coûtent des points.' }
] as const;
const MODES = ['comprendre', 'completer', 'erreurs', 'code', 'construire'];

/** Le mémo des relations : le trait, la phrase qui le lit, le code Java, l'endroit du cours où on le voit. */
const MEMO: { kind: EdgeKind; say: string; java: string; where: string }[] = [
  { kind: 'extends', say: '« est un » — B est la classe mère', java: 'class A extends B', where: 'ConcreteDecorator → Decorator' },
  { kind: 'implements', say: '« réalise » — B est une interface', java: 'class A implements B', where: 'RealProvider ⇢ Provider (TD2)' },
  { kind: 'association', say: '« connaît » — un attribut de type B', java: 'private B b;', where: 'Proxy → RealSubject' },
  { kind: 'aggregation', say: '« a des » — les B vivent sans A', java: 'private B b; reçu : A(B b) { this.b = b; }', where: 'Decorator ◇ Component' },
  { kind: 'composition', say: '« est fait de » — les B meurent avec A', java: 'private B b = new B();', where: 'Maze ◆ Room (TD4)' },
  { kind: 'dependency', say: '« utilise » — paramètre, variable locale, new', java: 'void m(B b) · return new B();', where: 'ConcreteCreator ⇢ ConcreteProduct' }
];

export function UmlWorkshopPage() {
  const { subject: s } = useOutletContext<SubjectDetail>();
  const q = useUmlSpace(s.id);
  const { progress } = useUmlProgress();
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { patterns, notions } = q.data;
  if (!patterns.length) return <Empty title="Pas d’atelier UML pour cette matière">Il n’existe que pour les matières qui ont des diagrammes de référence.</Empty>;
  const doneOf = (p: UmlPatternSummary) => {
    const keys = p.diagrams.flatMap((d) => MODES.map((m) => `${p.id}/${d.id}/${m}`));
    const scores = keys.map((k) => progress[k] ?? 0);
    return scores.reduce((a, b) => a + b, 0) / Math.max(1, keys.length);
  };

  return (
    <div className="umlw">
      <section className="sheet umlw__intro" aria-labelledby="umlw-memo">
        <div className="sheet__head">
          <h2 id="umlw-memo">Les 6 relations à connaître par cœur</h2>
          <AiBadge title="Notions de UML rédigées par l’IA : aucun cours UML du prof n’a été déposé ; les exemples sont inventés.">Rédigé par IA</AiBadge>
        </div>
        <div className="umlw__memo" role="table" aria-label="Mémo des relations">
          <div className="umlw__memo-row umlw__memo-row--head" role="row">
            <span role="columnheader">Trait</span><span role="columnheader">Relation</span><span role="columnheader">Se lit</span><span role="columnheader">En Java</span><span role="columnheader">Dans le cours</span>
          </div>
          {MEMO.map((m) => (
            <div key={m.kind} className="umlw__memo-row" role="row">
              <span role="cell"><EdgeSample kind={m.kind} width={70} /></span>
              <strong role="cell">{KIND_NAME[m.kind]}</strong>
              <span role="cell">{m.say}</span>
              <code role="cell" className="umlw__memo-java">{m.java}</code>
              <span role="cell" className="mono umlw__memo-where">{m.where}</span>
            </div>
          ))}
        </div>
        <p className="muted umlw__memo-foot">Tout se lit de la classe de départ vers la classe d’arrivée ; pour l’agrégation et la composition, la classe de départ est le tout (côté losange).</p>
      </section>

      <div className="umlw__grid">
        <section className="sheet" aria-labelledby="umlw-notions">
          <div className="sheet__head"><h2 id="umlw-notions">Les notions clés</h2><span className="muted">Chacune avec son dessin, son code Java, quand l’utiliser, ses pièges et ses exercices.</span></div>
          {GROUPS.map((g) => {
            const list = notions.filter((n) => n.group === g.id);
            if (!list.length) return null;
            return (
              <div key={g.id} className="umlw__group">
                <h3>{g.label} <span className="muted">· {g.hint}</span></h3>
                <ul className="space-rows">
                  {list.map((n) => (
                    <li key={n.id}>
                      <Link to={`/matieres/${s.id}/uml/notions/${n.id}`} className="space-row">
                        <span className={`space-row__mark${(progress[`notion/${n.id}`] ?? 0) >= 0.999 ? ' is-done' : ''}`}>{(progress[`notion/${n.id}`] ?? 0) >= 0.999 && <Icon name="check" />}</span>
                        <span className="space-row__main"><strong>{n.title}</strong><small>{n.short}{n.tasks.length ? ` · ${n.tasks.length} exercice${n.tasks.length > 1 ? 's' : ''}` : ''}</small></span>
                        <Icon name="arrowRight" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>

        <Flash />
      </div>

      <section className="sheet" aria-labelledby="umlw-patterns">
        <div className="sheet__head">
          <h2 id="umlw-patterns">Reproduire chaque pattern</h2>
          <span className="muted">Pour chaque pattern, ses diagrammes de référence (structure du CM, exemple du cours, TD) à refaire de cinq façons.</span>
        </div>
        {FAMILIES.map((f) => {
          const list = patterns.filter((p) => p.family === f.id);
          if (!list.length) return null;
          return (
            <div key={f.id} className="umlw__family">
              <h3>{f.label}</h3>
              <ul className="umlw__patterns">
                {list.map((p) => {
                  const v = doneOf(p);
                  return (
                    <li key={p.id}>
                      <Link to={`/matieres/${s.id}/uml/${p.id}`} className="umlw__pattern">
                        <span className="umlw__pattern-head"><strong>{p.name}</strong><span className="mono faint">{p.en}</span></span>
                        <span className="umlw__pattern-intent">{p.intent}</span>
                        <span className="umlw__pattern-foot">
                          <span className="muted">{p.diagrams.length} diagramme{p.diagrams.length > 1 ? 's' : ''}</span>
                          <span className="umlw__pattern-bar" aria-label={`Avancement ${Math.round(v * 100)} %`}><span style={{ width: `${Math.round(v * 100)}%` }} /></span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>

      <Sandbox />
    </div>
  );
}

/* ───────────── Révision éclair ───────────── */

function Face({ f }: { f: FlashFace }) {
  if (f.kind === 'sample') return <EdgeSample kind={f.edge} width={90} />;
  if (f.kind === 'code') return <pre className="umlw__code"><code>{f.code}</code></pre>;
  return <span>{f.text}</span>;
}

function Flash() {
  const [round, setRound] = useState(() => Date.now() % 100000);
  const deck = useMemo(() => flashDeck(`flash${round}`, 10), [round]);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [good, setGood] = useState(0);
  const { record } = useUmlProgress();
  const card = deck[i];
  const restart = () => { setRound((r) => r + 1); setI(0); setPicked(null); setGood(0); };
  const choose = (j: number) => {
    if (picked !== null || !card) return;
    setPicked(j);
    if (j === card.answer) setGood((g) => g + 1);
  };
  const next = () => {
    if (i + 1 >= deck.length) record('flash', (good) / deck.length);
    setI((x) => x + 1);
    setPicked(null);
  };
  return (
    <section className="sheet umlw__flash" aria-labelledby="umlw-flash">
      <div className="sheet__head"><h2 id="umlw-flash">Révision éclair</h2><span className="muted">10 questions tirées au hasard : traits, notation, Java, situations.</span></div>
      {!card ? (
        <div className="umlw__flash-end">
          <ScoreLine score={good / deck.length} label={`${good} / ${deck.length}`} />
          <button type="button" className="btn btn--primary btn--sm" onClick={restart}><Icon name="refresh" /> Nouvelle série</button>
        </div>
      ) : (
        <div className="umlw__card" aria-live="polite">
          <p className="umlw__card-no mono">{i + 1} / {deck.length}</p>
          <p className="umlw__card-q">{card.prompt}</p>
          {card.show && <div className="umlw__card-show"><Face f={card.show} /></div>}
          <div className={`umlw__choices${card.choices[0]!.kind === 'sample' ? ' umlw__choices--samples' : ''}`}>
            {card.choices.map((c, j) => (
              <button key={j} type="button" disabled={picked !== null}
                className={`umlw__choice${picked !== null && j === card.answer ? ' is-right' : ''}${picked === j && j !== card.answer ? ' is-wrong' : ''}`}
                onClick={() => choose(j)}>
                <Face f={c} />
              </button>
            ))}
          </div>
          {picked !== null && (
            <div className={`umlp__fb ${picked === card.answer ? 'is-ok' : 'is-err'}`}>
              <p className="umlp__fb-head"><Icon name={picked === card.answer ? 'check' : 'x'} /> {picked === card.answer ? 'Exact' : 'Non'}</p>
              <Markdown>{card.explain}</Markdown>
              <button type="button" className="btn btn--primary btn--sm" onClick={next}>{i + 1 >= deck.length ? 'Voir le score' : 'Suivante'} <Icon name="arrowRight" /></button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ───────────── Bac à sable ───────────── */

const SANDBOX = `interface Beverage { +getPrice(): double }
class Coffee { +getPrice(): double }
abstract class CondimentDecorator { #decorated: Beverage }
class Milk
Coffee ..|> Beverage
CondimentDecorator ..|> Beverage
CondimentDecorator o-- Beverage : decorated
Milk --|> CondimentDecorator`;

function Sandbox() {
  const [src, setSrc] = useState(SANDBOX);
  return (
    <section className="sheet umlw__sandbox" aria-labelledby="umlw-sandbox">
      <div className="sheet__head"><h2 id="umlw-sandbox">Bac à sable</h2><span className="muted">Écris un diagramme, il se dessine. Pour essayer une notation sans risque.</span></div>
      <div className="umlw__sandbox-grid">
        <div>
          <textarea className="umlw__editor mono" value={src} onChange={(e) => setSrc(e.target.value)} spellCheck={false} aria-label="Diagramme en texte" rows={12} />
          <details className="umlw__syntax">
            <summary>La syntaxe<Icon name="chevronDown" /></summary>
            <ul>
              <li><code>class A</code>, <code>abstract class A</code>, <code>interface A</code> ; membres entre accolades, séparés par « ; » : <code>{'class A { -x: int ; +static get(): A }'}</code></li>
              <li><code>static</code> souligne, <code>abstract</code> met en italique : <code>+abstract draw()</code></li>
              {(['extends', 'implements', 'association', 'aggregation', 'composition', 'dependency'] as EdgeKind[]).map((k) => (
                <li key={k}><code>A {({ extends: '--|>', implements: '..|>', association: '-->', aggregation: 'o--', composition: '*--', dependency: '..>' } as const)[k]} B</code> : {readEdge({ from: 'A', to: 'B', kind: k })}</li>
              ))}
              <li>Rôle et multiplicités : <code>A "1" --&gt; "0..*" B : items</code></li>
            </ul>
          </details>
        </div>
        <Uml source={src} />
      </div>
    </section>
  );
}

/* ───────────── Une notion ───────────── */

export function UmlNotionPage() {
  const { subject: s } = useOutletContext<SubjectDetail>();
  const { notionId } = useParams();
  const q = useUmlSpace(s.id);
  const { record } = useUmlProgress();
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { notions, patterns } = q.data;
  const i = notions.findIndex((n) => n.id === notionId);
  const n: UmlNotionFull | undefined = notions[i];
  if (!n) return <Empty title="Notion introuvable"><Link to={`/matieres/${s.id}/uml`}>Retour à l’atelier</Link></Empty>;
  const prev = notions[i - 1];
  const next = notions[i + 1];
  return (
    <article className="umln">
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link to={`/matieres/${s.id}/uml`}>Atelier UML</Link><Icon name="chevronRight" /><span>{GROUPS.find((g) => g.id === n.group)?.label}</span>
      </nav>
      <header className="umln__head">
        <h2>{n.title}</h2>
        <p className="umln__short">{n.short}</p>
        <AiBadge title="Rédigé par l’IA à partir des usages courants.">Rédigé par IA</AiBadge>
      </header>
      <div className="umln__body block block--notion"><Markdown>{n.body}</Markdown></div>
      {n.java && (
        <section className="umln__part">
          <h3>En Java</h3>
          <Markdown>{'```java\n' + n.java.trim() + '\n```'}</Markdown>
        </section>
      )}
      {n.when && (
        <section className="umln__part">
          <h3>Quand l’utiliser</h3>
          <Markdown>{n.when}</Markdown>
        </section>
      )}
      {n.pitfalls.length > 0 && (
        <section className="umln__part block block--piege">
          <h3>Pièges</h3>
          <ul>{n.pitfalls.map((p, j) => <li key={j}><Markdown>{p}</Markdown></li>)}</ul>
        </section>
      )}
      {n.patterns.length > 0 && (
        <section className="umln__part">
          <h3>Dans les patterns du cours</h3>
          <ul className="umln__in">
            {n.patterns.map((x) => {
              const p = patterns.find((y) => y.id === x.pattern);
              return <li key={x.pattern + x.where}><Link to={`/matieres/${s.id}/uml/${x.pattern}`}>{p?.name ?? x.pattern}</Link> — {x.where}</li>;
            })}
          </ul>
        </section>
      )}
      {n.tasks.length > 0 && (
        <section className="umln__part">
          <h3>S’entraîner</h3>
          <Tasks key={n.id} tasks={n.tasks} keyPrefix={`uml-${n.id}`} onChange={(sum) => { if (sum.checked === sum.total && sum.score !== null) record(`notion/${n.id}`, sum.score); }} />
        </section>
      )}
      <nav className="umln__nav">
        {prev ? <Link className="btn btn--sm btn--quiet" to={`/matieres/${s.id}/uml/notions/${prev.id}`}><Icon name="chevronLeft" /> {prev.title}</Link> : <span />}
        {next ? <Link className="btn btn--sm" to={`/matieres/${s.id}/uml/notions/${next.id}`}>{next.title} <Icon name="arrowRight" /></Link> : <Link className="btn btn--sm" to={`/matieres/${s.id}/uml`}>Retour à l’atelier <Icon name="arrowRight" /></Link>}
      </nav>
    </article>
  );
}
