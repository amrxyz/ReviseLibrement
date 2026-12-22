import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { UmlDiagramFull, UmlPatternFull } from '../api';
import { useUmlPattern } from '../hooks';
import { Icon, type IconName } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { useSourcePanel } from '../components/SourcePanel';
import { Uml, type UmlDecor, type UmlMark } from '../components/Uml';
import { KindPicker, KindSelect, NodeKindSelect, ScoreLine, useDraft, useUmlProgress } from '../components/UmlKit';
import { ErrorNote, Spinner } from '../components/ui';
import { edgeKey, parseUml, type EdgeKind, type NodeKind, type UmlEdge, type UmlModel, type UmlNode } from '../uml';
import {
  gradeDiagram, gradeSpotting, javaQuizzes, KIND_NAME, memberParts, mutate, NODE_KIND_NAME, normKey, readEdge, reversed, subModel, walkVisible,
  type Accept, type GradeResult, type Mutation, type NodeFlag
} from '../umlPractice';
import { seededShuffle } from '../taskGrade';

/**
 * S'entraîner sur le diagramme d'un design pattern, pas à pas et de plusieurs façons, toujours contre la référence tirée du
 * cours ou du corrigé du prof (content/uml/pattern-*.yaml) :
 *
 *   Comprendre (construction guidée) · Compléter (relations et natures cachées) · Repérer les erreurs (diagramme faussé)
 *   · Code ↔ UML (du code du prof au diagramme, et du diagramme au code) · Construire de zéro (éditeur corrigé élément par élément)
 *
 * Chaque pattern a plusieurs diagrammes (structure générale du CM, exemple du cours, TD) : chaque mode s'applique à chacun.
 * Les meilleurs scores restent sur l'appareil (components/UmlKit.tsx).
 */

type Mode = 'comprendre' | 'completer' | 'erreurs' | 'code' | 'construire';
const MODES: { id: Mode; label: string; short: string; icon: IconName; hint: string }[] = [
  { id: 'comprendre', label: 'Comprendre pas à pas', short: 'Comprendre', icon: 'lightbulb', hint: 'Le diagramme se construit élément par élément : avant chaque relation, tu choisis laquelle et dans quel sens.' },
  { id: 'completer', label: 'Compléter', short: 'Compléter', icon: 'plan', hint: 'Les relations et la nature des classes sont cachées : retrouve-les.' },
  { id: 'erreurs', label: 'Repérer les erreurs', short: 'Erreurs', icon: 'flag', hint: 'Ce diagramme contient des fautes typiques : trouve-les et corrige-les.' },
  { id: 'code', label: 'Code ↔ UML', short: 'Code', icon: 'copy', hint: 'Passe du code Java au diagramme, puis du diagramme au code.' },
  { id: 'construire', label: 'Construire de zéro', short: 'Construire', icon: 'diagram', hint: 'Pose les classes, trace les relations : chaque élément est corrigé.' }
];
const VIEW_LABEL: Record<UmlDiagramFull['view'], string> = { fiche: 'Fiche : base', exercice: 'Fiche : exercice', structure: 'Structure du CM', cours: 'Exemple du cours', td: 'TD (corrigé du prof)' };
/** Deux exercices de fiche pour un même pattern (la Procuration) : on les numérote. */
const viewLabel = (all: UmlDiagramFull[], x: UmlDiagramFull) => {
  const same = all.filter((y) => y.view === x.view);
  return x.view === 'exercice' && same.length > 1 ? `${VIEW_LABEL[x.view]} ${same.indexOf(x) + 1}` : VIEW_LABEL[x.view];
};
const FAMILY_LABEL = { creation: 'Création', structure: 'Structure', comportement: 'Comportement' } as const;

export function UmlPatternPage() {
  const { subjectId, patternId } = useParams();
  const q = useUmlPattern(patternId);
  const [search, setSearch] = useSearchParams();
  const { progress, record } = useUmlProgress();
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { pattern: p, family } = q.data;
  const d = p.diagrams.find((x) => x.id === search.get('d')) ?? p.diagrams[0]!;
  const mode = (MODES.find((m) => m.id === search.get('m'))?.id ?? 'comprendre') as Mode;
  const go = (next: { d?: string; m?: Mode }) => {
    const s = new URLSearchParams(search);
    if (next.d) s.set('d', next.d);
    if (next.m) s.set('m', next.m);
    setSearch(s, { replace: true });
  };
  const key = (m: Mode) => `${p.id}/${d.id}/${m}`;
  const idx = family.findIndex((f) => f.id === p.id);
  const nextPattern = family[idx + 1];

  return (
    <div className="umlp">
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link to={`/matieres/${subjectId}/uml`}>Atelier UML</Link><Icon name="chevronRight" /><span>{FAMILY_LABEL[p.family]}</span><Icon name="chevronRight" /><span>{p.name}</span>
      </nav>
      <header className="umlp__head">
        <div>
          <p className="umlp__kicker">Pattern de {FAMILY_LABEL[p.family].toLowerCase()} · {p.en}</p>
          <h2 className="umlp__title">{p.name}</h2>
          <p className="umlp__intent">{p.intent}</p>
        </div>
        <div className="umlp__head-actions">
          <Link className="btn btn--sm" to={`/chapitres/${p.chapter}${p.section ? `#${p.section}` : ''}`}><Icon name="book" /> La fiche</Link>
          {nextPattern && <Link className="btn btn--sm btn--quiet" to={`/matieres/${subjectId}/uml/${nextPattern.id}`}>{nextPattern.name} <Icon name="arrowRight" /></Link>}
        </div>
      </header>

      <details className="umlp__roles">
        <summary>Les participants ({p.roles.length})<Icon name="chevronDown" /></summary>
        <dl>{p.roles.map((r) => <div key={r.name}><dt className="mono">{r.name}</dt><dd>{r.does}</dd></div>)}</dl>
      </details>

      <div className="umlp__pick">
        <span className="umlp__pick-label">Diagramme</span>
        <div className="segmented umlp__diagrams" role="group" aria-label="Diagramme à travailler">
          {p.diagrams.map((x) => (
            <button key={x.id} type="button" aria-pressed={x.id === d.id} onClick={() => go({ d: x.id })} title={x.title}>
              {viewLabel(p.diagrams, x)}
            </button>
          ))}
        </div>
      </div>
      <DiagramSource p={p} d={d} />

      <nav className="umlp__modes" aria-label="Façon de s’entraîner">
        {MODES.map((m, i) => {
          const best = progress[key(m.id)];
          return (
            <button key={m.id} type="button" className="umlp__mode" aria-current={mode === m.id ? 'step' : undefined} onClick={() => go({ m: m.id })}>
              <span className="umlp__mode-n mono">{i + 1}</span>
              <span className="umlp__mode-text"><strong>{m.label}</strong><span className="umlp__mode-short">{m.short}</span></span>
              {best !== undefined && <span className={`umlp__mode-best mono${best >= 0.999 ? ' is-perfect' : ''}`}>{best >= 0.999 ? <Icon name="check" /> : `${Math.round(best * 100)} %`}</span>}
            </button>
          );
        })}
      </nav>
      <p className="umlp__hint muted">{MODES.find((m) => m.id === mode)!.hint}</p>

      <ModeView key={`${p.id}/${d.id}/${mode}`} p={p} d={d} mode={mode} onScore={(s) => record(key(mode), s)} />
    </div>
  );
}

function ModeView({ p, d, mode, onScore }: { p: UmlPatternFull; d: UmlDiagramFull; mode: Mode; onScore: (s: number) => void }) {
  const ref = useMemo(() => parseUml(d.uml), [d.uml]);
  switch (mode) {
    case 'comprendre': return <WalkMode d={d} ref0={ref} onScore={onScore} />;
    case 'completer': return <CompleteMode d={d} ref0={ref} onScore={onScore} />;
    case 'erreurs': return <SpotMode d={d} ref0={ref} onScore={onScore} />;
    case 'code': return <CodeMode p={p} d={d} ref0={ref} onScore={onScore} />;
    case 'construire': return <Builder storageKey={`${p.id}/${d.id}`} d={d} ref0={ref} onScore={onScore} />;
  }
}

/** D'où vient la référence : la diapo du CM ou le fichier du corrigé, et la façon dont le prof le dessine. */
function DiagramSource({ p, d }: { p: UmlPatternFull; d: UmlDiagramFull }) {
  const { open } = useSourcePanel();
  const src = d.src[0]!;
  const sheet = d.view === 'fiche' || d.view === 'exercice';
  return (
    <div className="umlp__source">
      <p>
        <strong>{d.title}</strong>
        <span className={`badge ${d.origin === 'corrige' ? 'badge--ok' : 'badge--kind'}`}>{sheet ? 'Fiche de révision' : d.origin === 'corrige' ? 'Corrigé du prof' : d.origin === 'cours' ? 'Cours du prof' : d.origin === 'td' ? 'Sujet du TD' : 'Rédigé par IA'}</span>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => open(p.subject, 'DP', { file: src.file, page: src.page })}>
          <Icon name="file" /> {src.file.replace(/^.*\//, '').replace(/\.pdf$/, '').replace(/_/g, ' ')}, p. {src.page}
        </button>
      </p>
      {d.teacherSource && <p className="umlp__teacher mono">{d.teacherSource}</p>}
      {d.notes && <details className="umlp__notes"><summary>{sheet ? 'Ce que dit la fiche' : 'Comment le prof le dessine'}<Icon name="chevronDown" /></summary><Markdown>{d.notes}</Markdown></details>}
    </div>
  );
}

/** « Pourquoi » de chaque élément désigné par une clé (classe ou relation), s'il existe. */
function Why({ d, k }: { d: UmlDiagramFull; k?: string }) {
  const text = k ? Object.entries(d.why).find(([w]) => normKey(w) === normKey(k))?.[1] : undefined;
  return text ? <div className="umlp__why"><Icon name="lightbulb" /><Markdown>{text}</Markdown></div> : null;
}

const whyKey = (_d: UmlDiagramFull, e: UmlEdge) => edgeKey(e);

/* ───────────── 1. Comprendre : la construction guidée ───────────── */

interface WalkAnswer { kind: EdgeKind; flip: boolean; ok: boolean }

function WalkMode({ d, ref0: ref, onScore }: { d: UmlDiagramFull; ref0: UmlModel; onScore: (s: number) => void }) {
  // Sans étapes écrites : toutes les classes d'abord, puis une relation par étape.
  const steps = useMemo(() => (d.walk.length ? d.walk : [
    { say: 'Les classes du diagramme.', add: ref.nodes.map((n) => n.id), ask: 'none' as const },
    ...ref.edges.map((e) => ({ say: `Relation entre ${e.from} et ${e.to}.`, add: [edgeKey(e)], ask: 'kind' as const }))
  ]), [d.walk, ref]);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<number, WalkAnswer>>({});
  const [pick, setPick] = useState<EdgeKind | null>(null);
  const [feedback, setFeedback] = useState<number | null>(null);

  const done = step >= steps.length;
  const prev = walkVisible(ref, steps, step);
  const cur = walkVisible(ref, steps, Math.min(step + 1, steps.length));
  const fresh = [...cur.edges].filter((i) => !prev.edges.has(i));
  const freshNodes = [...cur.nodes].filter((n) => !prev.nodes.has(n));
  const asking = !done && steps[step]!.ask === 'kind' ? fresh.filter((i) => !answers[i]) : [];
  const pending = feedback === null ? asking[0] : undefined;

  // Ce qu'on montre : tout ce qui est acquis, les classes de l'étape, et les relations déjà répondues.
  const shownEdges = new Set([...prev.edges, ...fresh.filter((i) => answers[i] || steps[step]?.ask === 'none' || (asking.length === 0 && feedback === null))]);
  const model = subModel(ref, cur.nodes, shownEdges);
  const index = new Map(ref.edges.map((e, i) => [e, i]));
  const decor: UmlDecor = { nodes: {}, edges: {} };
  for (const n of freshNodes) decor.nodes![n] = 'new';
  model.edges.forEach((e, j) => {
    const i = index.get(e)!;
    if (fresh.includes(i)) decor.edges![j] = { mark: answers[i] ? (answers[i]!.ok ? 'ok' : 'err') : 'new' };
  });
  const focusEdge = pending ?? feedback;
  if (focusEdge !== undefined && focusEdge !== null) { decor.nodes![ref.edges[focusEdge]!.from] = 'focus'; decor.nodes![ref.edges[focusEdge]!.to] = 'focus'; }

  const asked = Object.values(answers);
  const score = asked.length ? asked.reduce((s, a) => s + (a.ok ? 1 : 0), 0) / asked.length : 1;
  const answer = (i: number, kind: EdgeKind, flip: boolean) => {
    const e = ref.edges[i]!;
    const ok = kind === e.kind && !flip;
    setAnswers((a) => ({ ...a, [i]: { kind, flip, ok } }));
    setPick(null);
    setFeedback(i);
  };
  const next = () => {
    if (step + 1 >= steps.length) onScore(score);
    setStep((s) => s + 1);
  };
  const restart = () => { setStep(0); setAnswers({}); setPick(null); setFeedback(null); };

  return (
    <div className="umlp__work">
      <div className="umlp__stage">
        <Uml model={done ? ref : model} decor={done ? undefined : decor} legend={done} />
      </div>
      <aside className="umlp__panel" aria-live="polite">
        {done ? (
          <div className="umlp__card">
            <h3>Diagramme terminé</h3>
            {asked.length > 0 && <ScoreLine score={score} label={`${asked.filter((a) => a.ok).length} relation${asked.length > 1 ? 's' : ''} sur ${asked.length} trouvée${asked.length > 1 ? 's' : ''} du premier coup`} />}
            <p className="muted">Passe à « Compléter » pour vérifier que tu le retrouves sans aide, puis « Construire de zéro ».</p>
            <button type="button" className="btn btn--sm" onClick={restart}><Icon name="refresh" /> Recommencer</button>
          </div>
        ) : (
          <div className="umlp__card">
            <p className="umlp__stepno mono">Étape {step + 1} / {steps.length}</p>
            <Markdown>{steps[step]!.say}</Markdown>
            {pending !== undefined ? (
              <AskEdge e={ref.edges[pending]!} pick={pick} onPick={setPick} onAnswer={(flip) => answer(pending, pick!, flip)} />
            ) : feedback !== null ? (
              <EdgeFeedback d={d} e={ref.edges[feedback]!} a={answers[feedback]!} onNext={() => setFeedback(null)} />
            ) : (
              <>
                <ul className="umlp__whys">
                  {[...freshNodes.filter((n) => d.why[n]).map((n) => ({ k: n, t: d.why[n]! })), ...fresh.filter((i) => !answers[i]).map((i) => ({ k: edgeKey(ref.edges[i]!), t: Object.entries(d.why).find(([w]) => normKey(w) === edgeKey(ref.edges[i]!))?.[1] })).filter((x) => x.t)].map((x) => (
                    <li key={x.k}><code>{x.k}</code><Markdown>{x.t!}</Markdown></li>
                  ))}
                </ul>
                <button type="button" className="btn btn--primary btn--sm" onClick={next}>{step + 1 >= steps.length ? 'Terminer' : 'Étape suivante'} <Icon name="arrowRight" /></button>
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Question en deux temps : la nature de la relation (par son dessin), puis son sens. */
function AskEdge({ e, pick, onPick, onAnswer }: { e: UmlEdge; pick: EdgeKind | null; onPick: (k: EdgeKind) => void; onAnswer: (flip: boolean) => void }) {
  // Les deux sens, dans un ordre qui ne trahit pas la réponse (alphabétique).
  const [a, b] = [e.from, e.to].sort();
  const sides = [{ from: a!, to: b! }, { from: b!, to: a! }];
  return (
    <div className="umlp__ask">
      <p className="umlp__q">Quelle relation entre <strong className="mono">{a}</strong> et <strong className="mono">{b}</strong> ?</p>
      <KindPicker value={pick} onPick={onPick} />
      {pick && (
        <>
          <p className="umlp__q">Dans quel sens ?</p>
          <div className="umlp__dirs">
            {sides.map((s) => (
              <button key={s.from} type="button" className="btn btn--sm umlp__dir" onClick={() => onAnswer(s.from !== e.from)}>
                {readEdge({ ...s, kind: pick })}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EdgeFeedback({ d, e, a, onNext }: { d: UmlDiagramFull; e: UmlEdge; a: WalkAnswer; onNext: () => void }) {
  return (
    <div className={`umlp__fb ${a.ok ? 'is-ok' : 'is-err'}`}>
      <p className="umlp__fb-head"><Icon name={a.ok ? 'check' : 'x'} /> {a.ok ? 'Exact' : `Non : tu as choisi « ${readEdge({ from: a.flip ? e.to : e.from, to: a.flip ? e.from : e.to, kind: a.kind })} »`}</p>
      {!a.ok && <p>La bonne relation : <strong>{readEdge(e)}</strong> ({KIND_NAME[e.kind]}).</p>}
      <Why d={d} k={whyKey(d, e)} />
      <button type="button" className="btn btn--primary btn--sm" onClick={onNext}>Continuer <Icon name="arrowRight" /></button>
    </div>
  );
}

/* ───────────── 2. Compléter : relations, natures et membres cachés ───────────── */

interface MemberSlot { node: string; text: string; vis: string; isStatic: boolean; isAbstract: boolean }

/** Les membres d'une classe, sans leurs marques (visibilité, statique, abstrait) : c'est ce qu'il faut retrouver. */
function memberSlots(ref: UmlModel): MemberSlot[] {
  return ref.nodes.flatMap((n) => n.members.map((raw) => ({ node: n.id, ...memberParts(raw) })));
}

function CompleteMode({ d, ref0: ref, onScore }: { d: UmlDiagramFull; ref0: UmlModel; onScore: (s: number) => void }) {
  const slots = useMemo(() => memberSlots(ref), [ref]);
  const marked = slots.some((s) => s.vis || s.isStatic || s.isAbstract);
  const [edges, setEdges] = useState<Record<number, { kind?: EdgeKind; flip?: boolean }>>({});
  const [nodes, setNodes] = useState<Record<string, NodeKind>>({});
  const [members, setMembers] = useState<Record<number, { vis: string; isStatic: boolean; isAbstract: boolean }>>({});
  const [checked, setChecked] = useState(false);

  const edgeOk = (i: number) => edges[i]?.kind === ref.edges[i]!.kind && edges[i]?.flip === false;
  const nodeOk = (n: UmlNode) => nodes[n.id] === n.kind || accepts(d.accept, n.id, nodes[n.id]);
  const memberOk = (i: number) => {
    const s = slots[i]!, a = members[i] ?? { vis: '', isStatic: false, isAbstract: false };
    return a.vis === s.vis && a.isStatic === s.isStatic && a.isAbstract === s.isAbstract;
  };
  const total = ref.edges.length + ref.nodes.length + (marked ? slots.length : 0);
  const good = ref.edges.filter((_, i) => edgeOk(i)).length + ref.nodes.filter(nodeOk).length + (marked ? slots.filter((_, i) => memberOk(i)).length : 0);
  const filled = ref.edges.every((_, i) => edges[i]?.kind && edges[i]?.flip !== undefined) && ref.nodes.every((n) => nodes[n.id]);

  // Le diagramme affiché : natures cachées (tout en « classe »), membres sans marques, relations à trous numérotées.
  const shown: UmlModel = {
    nodes: ref.nodes.map((n) => ({
      ...n,
      kind: checked ? n.kind : 'class',
      members: checked || !marked ? n.members : slots.filter((s) => s.node === n.id).map((s) => s.text)
    })),
    edges: ref.edges
  };
  const decor: UmlDecor = { nodes: {}, edges: {} };
  ref.nodes.forEach((n) => { decor.nodes![n.id] = checked ? (nodeOk(n) ? 'ok' : 'err') : 'unknown'; });
  ref.edges.forEach((_, i) => { decor.edges![i] = { blank: !checked, badge: String(i + 1), mark: checked ? (edgeOk(i) ? 'ok' : 'err') : undefined }; });

  const check = () => { setChecked(true); onScore(total ? good / total : 1); };
  const reset = () => { setChecked(false); setEdges({}); setNodes({}); setMembers({}); };

  return (
    <div className="umlp__work">
      <div className="umlp__stage"><Uml model={shown} decor={decor} legend={checked} /></div>
      <aside className="umlp__panel">
        <div className="umlp__card">
          <h3>Les relations</h3>
          <ol className="umlp__rows">
            {ref.edges.map((e, i) => {
              const [a, b] = [e.from, e.to].sort();
              const ans = edges[i] ?? {};
              const fromA = ans.flip === undefined ? '' : (ans.flip ? e.to : e.from) === a ? 'ab' : 'ba';
              return (
                <li key={i} className={checked ? (edgeOk(i) ? 'is-ok' : 'is-err') : undefined}>
                  <span className="umlp__badge mono">{i + 1}</span>
                  <div className="umlp__row-main">
                    <span className="mono umlp__pair">{a} — {b}</span>
                    <div className="umlp__row-ctrl">
                      <KindSelect label={`Relation ${i + 1}`} value={ans.kind ?? ''} disabled={checked} onChange={(k) => setEdges((x) => ({ ...x, [i]: { ...x[i], kind: k } }))} />
                      <select className="umlk-select" aria-label={`Sens de la relation ${i + 1}`} value={fromA} disabled={checked || !ans.kind}
                        onChange={(ev) => { const from = ev.target.value === 'ab' ? a : b; setEdges((x) => ({ ...x, [i]: { ...x[i], flip: from !== e.from } })); }}>
                        <option value="" disabled>sens…</option>
                        <option value="ab">{ans.kind ? readEdge({ from: a!, to: b!, kind: ans.kind }) : `${a} → ${b}`}</option>
                        <option value="ba">{ans.kind ? readEdge({ from: b!, to: a!, kind: ans.kind }) : `${b} → ${a}`}</option>
                      </select>
                    </div>
                    {checked && !edgeOk(i) && <p className="umlp__fix">Réponse : {readEdge(e)} ({KIND_NAME[e.kind]}).</p>}
                    {checked && !edgeOk(i) && <Why d={d} k={whyKey(d, e)} />}
                  </div>
                </li>
              );
            })}
          </ol>
          <h3>La nature de chaque classe</h3>
          <ul className="umlp__rows">
            {ref.nodes.map((n) => (
              <li key={n.id} className={checked ? (nodeOk(n) ? 'is-ok' : 'is-err') : undefined}>
                <div className="umlp__row-main">
                  <span className="mono umlp__pair">{n.id}</span>
                  <NodeKindSelect label={`Nature de ${n.id}`} value={nodes[n.id] ?? ''} disabled={checked} onChange={(k) => setNodes((x) => ({ ...x, [n.id]: k }))} />
                  {checked && !nodeOk(n) && <p className="umlp__fix">Réponse : {NODE_KIND_NAME[n.kind]}.</p>}
                  {checked && !nodeOk(n) && <Why d={d} k={n.id} />}
                </div>
              </li>
            ))}
          </ul>
          {marked && (
            <>
              <h3>Les membres</h3>
              <p className="muted umlp__small">Visibilité (+ public, − privé, # protégé), <u>souligné</u> = statique, <i>italique</i> = abstrait.</p>
              <ul className="umlp__members">
                {slots.map((s, i) => {
                  const a = members[i] ?? { vis: '', isStatic: false, isAbstract: false };
                  const set = (v: Partial<typeof a>) => setMembers((x) => ({ ...x, [i]: { ...a, ...v } }));
                  return (
                    <li key={i} className={checked ? (memberOk(i) ? 'is-ok' : 'is-err') : undefined}>
                      <span className="umlp__member-name mono"><span className="faint">{s.node}.</span>{s.text}</span>
                      <span className="umlp__member-ctrl">
                        <select className="umlk-select umlk-select--sm" aria-label={`Visibilité de ${s.text}`} value={a.vis} disabled={checked} onChange={(ev) => set({ vis: ev.target.value })}>
                          <option value="">aucune</option><option value="+">+</option><option value="-">−</option><option value="#">#</option>
                        </select>
                        <label><input type="checkbox" checked={a.isStatic} disabled={checked} onChange={(ev) => set({ isStatic: ev.target.checked })} /> statique</label>
                        <label><input type="checkbox" checked={a.isAbstract} disabled={checked} onChange={(ev) => set({ isAbstract: ev.target.checked })} /> abstrait</label>
                      </span>
                      {checked && !memberOk(i) && <span className="umlp__fix">Réponse : {s.vis || 'pas de visibilité'}{s.isStatic ? ', statique' : ''}{s.isAbstract ? ', abstrait' : ''}.</span>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {checked ? (
            <>
              <ScoreLine score={total ? good / total : 1} />
              <button type="button" className="btn btn--sm" onClick={reset}><Icon name="refresh" /> Recommencer</button>
            </>
          ) : (
            <button type="button" className="btn btn--primary btn--sm" disabled={!filled} onClick={check}><Icon name="check" /> Vérifier</button>
          )}
        </div>
      </aside>
    </div>
  );
}

const accepts = (accept: Accept[], node: string, kind: NodeKind | undefined) =>
  !!kind && accept.some((a) => 'node' in a && a.node === node && a.kinds.includes(kind));

/* ───────────── 3. Repérer les erreurs ───────────── */

function SpotMode({ d, ref0: ref, onScore }: { d: UmlDiagramFull; ref0: UmlModel; onScore: (s: number) => void }) {
  const [round, setRound] = useState(0);
  const count = Math.max(2, Math.min(3, Math.floor((ref.edges.length + ref.nodes.length) / 3)));
  const { model, mutations } = useMemo(() => mutate(ref, d.accept as Accept[], `${d.id}#${round}`, count), [ref, d, round, count]);
  const [flagsE, setFlagsE] = useState<Record<number, { kind: EdgeKind; flip: boolean }>>({});
  const [flagsN, setFlagsN] = useState<Record<string, NodeFlag[]>>({});
  const [result, setResult] = useState<ReturnType<typeof gradeSpotting> | null>(null);
  const nodeOf = (id: string) => model.nodes.find((x) => x.id === id)!;
  const toggleEdge = (i: number) => {
    if (result) return;
    setFlagsE((f) => { const n = { ...f }; if (n[i]) delete n[i]; else n[i] = { kind: model.edges[i]!.kind, flip: false }; return n; });
  };
  // Cliquer une classe la signale (sa nature, ou un de ses membres si elle en a) ; recliquer la retire.
  const toggleNode = (id: string) => {
    if (result) return;
    setFlagsN((f) => { const n = { ...f }; if (n[id]) delete n[id]; else n[id] = [{ kind: nodeOf(id).kind }]; return n; });
  };
  const setFlag = (id: string, k: number, v: NodeFlag) => setFlagsN((f) => ({ ...f, [id]: f[id]!.map((x, j) => (j === k ? v : x)) }));
  const addFlag = (id: string) => setFlagsN((f) => ({ ...f, [id]: [...f[id]!, { kind: nodeOf(id).kind }] }));
  const dropFlag = (id: string, k: number) => setFlagsN((f) => { const list = f[id]!.filter((_, j) => j !== k); const n = { ...f }; if (list.length) n[id] = list; else delete n[id]; return n; });
  const check = () => { const r = gradeSpotting(mutations, { edges: flagsE, nodes: flagsN }); setResult(r); onScore(r.score); };
  const again = () => { setRound((r) => r + 1); setFlagsE({}); setFlagsN({}); setResult(null); };

  const decor: UmlDecor = { nodes: {}, edges: {} };
  const verdict = (pred: (m: Mutation) => boolean): UmlMark | undefined => {
    if (!result) return undefined;
    const i = mutations.findIndex(pred);
    return i < 0 ? undefined : result.fixed[i] ? 'ok' : 'err';
  };
  model.edges.forEach((_, i) => {
    decor.edges![i] = { badge: String(i + 1), mark: result ? verdict((m) => 'edge' in m.target && m.target.edge === i) ?? (flagsE[i] ? 'err' : undefined) : flagsE[i] ? 'focus' : undefined };
  });
  model.nodes.forEach((n) => {
    const all = mutations.map((m, i) => ({ m, i })).filter(({ m }) => !('edge' in m.target) && m.target.node === n.id);
    decor.nodes![n.id] = result
      ? (all.length ? (all.every(({ i }) => result.fixed[i]) ? 'ok' : 'err') : flagsN[n.id] ? 'err' : undefined)
      : flagsN[n.id] ? 'focus' : undefined;
  });

  return (
    <div className="umlp__work">
      <div className="umlp__stage">
        <p className="umlp__count muted">{mutations.length} fautes se cachent dans ce diagramme (relations, nature des classes, membres). Clique sur une flèche ou une classe pour la signaler.</p>
        <Uml model={model} decor={decor} onEdge={toggleEdge} onNode={toggleNode} legend />
      </div>
      <aside className="umlp__panel">
        <div className="umlp__card">
          <h3>Ce que tu signales</h3>
          {Object.keys(flagsE).length + Object.keys(flagsN).length === 0 && <p className="muted">Rien pour l’instant : clique sur ce qui te semble faux.</p>}
          <ul className="umlp__rows">
            {Object.entries(flagsE).map(([k, f]) => {
              const i = Number(k), e = model.edges[i]!;
              return (
                <li key={`e${i}`}>
                  <span className="umlp__badge mono">{i + 1}</span>
                  <div className="umlp__row-main">
                    <span className="mono umlp__pair">{edgeKey(e)}</span>
                    <span className="umlp__row-label">La bonne relation :</span>
                    <div className="umlp__row-ctrl">
                      <KindSelect label={`Correction de la relation ${i + 1}`} value={f.kind} disabled={!!result} onChange={(kind) => setFlagsE((x) => ({ ...x, [i]: { ...x[i]!, kind } }))} />
                      <label className="umlp__flip"><input type="checkbox" checked={f.flip} disabled={!!result} onChange={(ev) => setFlagsE((x) => ({ ...x, [i]: { ...x[i]!, flip: ev.target.checked } }))} /> inverser le sens</label>
                    </div>
                    <span className="muted umlp__small">→ {readEdge(f.flip ? reversed({ ...e, kind: f.kind }) : { ...e, kind: f.kind })}</span>
                  </div>
                  {!result && <button type="button" className="btn btn--quiet btn--sm" onClick={() => toggleEdge(i)} aria-label="Retirer"><Icon name="x" /></button>}
                </li>
              );
            })}
            {Object.entries(flagsN).flatMap(([id, list]) => list.map((f, k) => {
              const n = nodeOf(id);
              return (
                <li key={`n${id}#${k}`}>
                  <div className="umlp__row-main">
                    <span className="mono umlp__pair">{id}</span>
                    <span className="umlp__row-label">Ce qui est faux :</span>
                    <select className="umlk-select" aria-label={`Élément faux de ${id}`} disabled={!!result} value={'kind' in f ? 'kind' : String(f.member)}
                      onChange={(ev) => setFlag(id, k, ev.target.value === 'kind' ? { kind: n.kind } : { member: Number(ev.target.value), ...memberParts(n.members[Number(ev.target.value)]!) })}>
                      <option value="kind">la nature de la classe</option>
                      {n.members.map((raw, j) => <option key={j} value={j}>{memberParts(raw).text}</option>)}
                    </select>
                    {'kind' in f ? (
                      <NodeKindSelect label={`Nature de ${id}`} value={f.kind} disabled={!!result} onChange={(kind) => setFlag(id, k, { kind })} />
                    ) : (
                      <span className="umlp__member-ctrl">
                        <select className="umlk-select umlk-select--sm" aria-label="Visibilité correcte" value={f.vis} disabled={!!result} onChange={(ev) => setFlag(id, k, { ...f, vis: ev.target.value })}>
                          <option value="">aucune</option><option value="+">+ public</option><option value="-">− privé</option><option value="#"># protégé</option>
                        </select>
                        <label><input type="checkbox" checked={f.isStatic} disabled={!!result} onChange={(ev) => setFlag(id, k, { ...f, isStatic: ev.target.checked })} /> statique</label>
                        <label><input type="checkbox" checked={f.isAbstract} disabled={!!result} onChange={(ev) => setFlag(id, k, { ...f, isAbstract: ev.target.checked })} /> abstrait</label>
                      </span>
                    )}
                    {!result && k === list.length - 1 && n.members.length > 0 && <button type="button" className="btn btn--quiet btn--sm umlp__more" onClick={() => addFlag(id)}><Icon name="plus" /> une autre faute dans {id}</button>}
                  </div>
                  {!result && <button type="button" className="btn btn--quiet btn--sm" onClick={() => dropFlag(id, k)} aria-label="Retirer"><Icon name="x" /></button>}
                </li>
              );
            }))}
          </ul>
          {result ? (
            <>
              <ScoreLine score={result.score} />
              <h3>Les fautes</h3>
              <ol className="umlp__faults">
                {mutations.map((m, i) => <Fault key={i} d={d} m={m} found={result.found[i]!} fixed={result.fixed[i]!} />)}
              </ol>
              {result.falseAlarms > 0 && <p className="umlp__fix">{result.falseAlarms} élément{result.falseAlarms > 1 ? 's' : ''} signalé{result.falseAlarms > 1 ? 's' : ''} à tort (−½ chacun).</p>}
              <button type="button" className="btn btn--sm" onClick={again}><Icon name="refresh" /> Un autre diagramme faux</button>
            </>
          ) : (
            <button type="button" className="btn btn--primary btn--sm" onClick={check}><Icon name="check" /> Vérifier</button>
          )}
        </div>
      </aside>
    </div>
  );
}

function Fault({ d, m, found, fixed }: { d: UmlDiagramFull; m: Mutation; found: boolean; fixed: boolean }) {
  return (
    <li className={fixed ? 'is-ok' : 'is-err'}>
      <p><strong>{fixed ? 'Trouvée et corrigée' : found ? 'Trouvée, mais mal corrigée' : 'Pas trouvée'}</strong></p>
      <p className="mono umlp__small"><s>{m.wrong}</s> → {m.right}</p>
      <p>{m.explain}</p>
      <Why d={d} k={'edge' in m.target ? m.right : 'member' in m.target ? undefined : m.target.node} />
    </li>
  );
}

/* ───────────── 4. Code ↔ UML ───────────── */

function CodeMode({ p, d, ref0: ref, onScore }: { p: UmlPatternFull; d: UmlDiagramFull; ref0: UmlModel; onScore: (s: number) => void }) {
  const [part, setPart] = useState<'versUml' | 'versCode'>(d.code ? 'versUml' : 'versCode');
  const [codeScore, setCodeScore] = useState<number | null>(null);
  const [umlScore, setUmlScore] = useState<number | null>(null);
  const report = (a: number | null, b: number | null) => {
    const parts = [a, b].filter((x): x is number => x !== null);
    if (parts.length) onScore(parts.reduce((s, x) => s + x, 0) / (d.code ? 2 : 1));
  };
  return (
    <div className="umlp__code">
      <div className="segmented umlp__parts" role="group" aria-label="Sens de l’exercice">
        {d.code && <button type="button" aria-pressed={part === 'versUml'} onClick={() => setPart('versUml')}>Du code au diagramme</button>}
        <button type="button" aria-pressed={part === 'versCode'} onClick={() => setPart('versCode')}>Du diagramme au code</button>
      </div>
      {part === 'versUml' && d.code ? (
        <Builder storageKey={`${p.id}/${d.id}/code`} d={d} ref0={ref} code={d.code} onScore={(s) => { setUmlScore(s); report(codeScore, s); }} />
      ) : (
        <JavaQuiz d={d} ref0={ref} onScore={(s) => { setCodeScore(s); report(s, umlScore); }} />
      )}
    </div>
  );
}

function JavaQuiz({ d, ref0: ref, onScore }: { d: UmlDiagramFull; ref0: UmlModel; onScore: (s: number) => void }) {
  const quizzes = useMemo(() => javaQuizzes(ref, d.id), [ref, d.id]);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState(false);
  const good = quizzes.filter((q, i) => picks[i] === q.answer).length;
  const check = () => { setChecked(true); onScore(quizzes.length ? good / quizzes.length : 1); };
  return (
    <div className="umlp__quiz">
      <p className="muted">Pour chaque relation du diagramme, quel code Java l’écrit ? Les noms des attributs suivent les rôles du diagramme.</p>
      <ol className="umlp__qlist">
        {quizzes.map((q, i) => (
          <li key={q.key} className="umlp__qitem">
            <div className="umlp__qhead">
              <MiniEdge e={q.edge} ref0={ref} />
              <p className="mono umlp__small">{q.key}</p>
            </div>
            <div className="umlp__choices" role="radiogroup" aria-label={`Code de ${q.key}`}>
              {q.choices.map((c, j) => (
                <button key={j} type="button" role="radio" aria-checked={picks[i] === j} disabled={checked}
                  className={`umlp__choice${picks[i] === j ? ' is-on' : ''}${checked && j === q.answer ? ' is-right' : ''}${checked && picks[i] === j && j !== q.answer ? ' is-wrong' : ''}`}
                  onClick={() => setPicks((x) => ({ ...x, [i]: j }))}>
                  <pre><code>{c}</code></pre>
                </button>
              ))}
            </div>
            {checked && picks[i] !== q.answer && <Why d={d} k={whyKey(d, q.edge)} />}
          </li>
        ))}
      </ol>
      {checked ? (
        <>
          <ScoreLine score={quizzes.length ? good / quizzes.length : 1} />
          <button type="button" className="btn btn--sm" onClick={() => { setPicks({}); setChecked(false); }}><Icon name="refresh" /> Recommencer</button>
        </>
      ) : (
        <button type="button" className="btn btn--primary btn--sm" disabled={Object.keys(picks).length < quizzes.length} onClick={check}><Icon name="check" /> Vérifier</button>
      )}
    </div>
  );
}

/** Une relation seule, ses deux classes avec leur vraie nature. */
export function MiniEdge({ e, ref0 }: { e: UmlEdge; ref0?: UmlModel }) {
  const model = useMemo((): UmlModel => {
    const node = (id: string): UmlNode => ({ id, kind: ref0?.nodes.find((n) => n.id === id)?.kind ?? 'class', members: [] });
    return { nodes: e.from === e.to ? [node(e.from)] : [node(e.from), node(e.to)], edges: [e] };
  }, [e, ref0]);
  return <div className="umlp__mini"><Uml model={model} legend={false} /></div>;
}

/* ───────────── 5. Construire de zéro (et « du code au diagramme ») ───────────── */

interface Draft { nodes: UmlNode[]; edges: UmlEdge[] }

export function Builder({ storageKey, d, ref0: ref, code, onScore }: { storageKey: string; d: UmlDiagramFull; ref0: UmlModel; code?: string; onScore: (s: number) => void }) {
  const [draft, setDraft] = useDraft<Draft>(storageKey, () => ({ nodes: [], edges: [] }));
  const [form, setForm] = useState<{ from: string; kind: EdgeKind | ''; to: string; label: string }>({ from: '', kind: '', to: '', label: '' });
  const [result, setResult] = useState<GradeResult | null>(null);
  const [showRef, setShowRef] = useState(false);
  const palette = useMemo(() => seededShuffle([...ref.nodes.map((n) => n.id), ...d.distractors], storageKey), [ref, d.distractors, storageKey]);
  const placed = new Set(draft.nodes.map((n) => n.id));
  const update = (fn: (cur: Draft) => Draft) => { setDraft(fn); setResult(null); };

  const addNode = (id: string) => update((c) => ({ ...c, nodes: [...c.nodes, { id, kind: 'class', members: [] }] }));
  const removeNode = (id: string) => update((c) => ({ nodes: c.nodes.filter((n) => n.id !== id), edges: c.edges.filter((e) => e.from !== id && e.to !== id) }));
  const setKind = (id: string, kind: NodeKind) => update((c) => ({ ...c, nodes: c.nodes.map((n) => (n.id === id ? { ...n, kind } : n)) }));
  const canAdd = form.from && form.to && form.kind && !draft.edges.some((e) => e.from === form.from && e.to === form.to && e.kind === form.kind);
  const addEdge = () => {
    if (!canAdd) return;
    const label = form.label.trim();
    update((c) => ({ ...c, edges: [...c.edges, { from: form.from, to: form.to, kind: form.kind as EdgeKind, ...(label ? { label } : {}) }] }));
    setForm({ from: '', kind: '', to: '', label: '' });
  };
  const removeEdge = (i: number) => update((c) => ({ ...c, edges: c.edges.filter((_, j) => j !== i) }));
  // Clic sur une classe du schéma : elle devient le départ, puis l'arrivée de la relation en cours.
  const pickNode = (id: string) => setForm((f) => (!f.from || (f.from && f.to) ? { ...f, from: id, to: '' } : { ...f, to: id }));

  const check = () => { const r = gradeDiagram(ref, draft, d.accept as Accept[]); setResult(r); onScore(r.score); };
  const decor: UmlDecor | undefined = result
    ? { nodes: result.nodes, edges: Object.fromEntries(Object.entries(result.edges).map(([i, m]) => [i, { mark: m }])) }
    : { nodes: Object.fromEntries([form.from, form.to].filter(Boolean).map((id) => [id, 'focus' as const])) };

  return (
    <div className={`umlp__work${code ? ' umlp__work--code' : ''}`}>
      {code && (
        <div className="umlp__codepane">
          <p className="umlp__row-label">Le code{d.teacherSource ? ' du prof' : ''} à traduire</p>
          <Markdown>{'```java\n' + code.trim() + '\n```'}</Markdown>
        </div>
      )}
      <div className="umlp__stage">
        <Uml model={draft} decor={decor} onNode={pickNode} legend={draft.edges.length > 0} />
        {showRef && (
          <div className="umlp__ref">
            <p className="umlp__row-label">Le diagramme de référence</p>
            <Uml source={d.uml} />
          </div>
        )}
      </div>
      <aside className="umlp__panel">
        <div className="umlp__card">
          <h3>1. Les classes</h3>
          <p className="muted umlp__small">Clique sur un nom pour poser la classe. Attention : il y a des intrus.</p>
          <div className="umlp__palette">
            {palette.map((id) => (
              <button key={id} type="button" className="chip" disabled={placed.has(id)} onClick={() => addNode(id)}><Icon name="plus" /> {id}</button>
            ))}
          </div>
          {draft.nodes.length > 0 && (
            <ul className="umlp__rows">
              {draft.nodes.map((n) => (
                <li key={n.id} className={result?.nodes[n.id] ? `is-${result.nodes[n.id]}` : undefined}>
                  <div className="umlp__row-main umlp__row-main--inline">
                    <span className="mono umlp__pair">{n.id}</span>
                    <NodeKindSelect label={`Nature de ${n.id}`} value={n.kind} onChange={(k) => setKind(n.id, k)} />
                  </div>
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => removeNode(n.id)} aria-label={`Retirer ${n.id}`}><Icon name="trash" /></button>
                </li>
              ))}
            </ul>
          )}

          <h3>2. Les relations</h3>
          <p className="muted umlp__small">Choisis la classe de départ (côté losange pour une agrégation ou une composition), la relation, puis l’arrivée. Tu peux aussi cliquer deux classes sur le schéma.</p>
          <div className="umlp__edgeform">
            <select className="umlk-select" aria-label="Classe de départ" value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))}>
              <option value="">départ…</option>
              {draft.nodes.map((n) => <option key={n.id} value={n.id}>{n.id}</option>)}
            </select>
            <KindSelect label="Relation" value={form.kind} onChange={(k) => setForm((f) => ({ ...f, kind: k }))} />
            <select className="umlk-select" aria-label="Classe d’arrivée" value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))}>
              <option value="">arrivée…</option>
              {draft.nodes.map((n) => <option key={n.id} value={n.id}>{n.id}</option>)}
            </select>
            <input className="umlk-input" placeholder="rôle (facultatif)" aria-label="Rôle" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
            <button type="button" className="btn btn--sm" disabled={!canAdd} onClick={addEdge}><Icon name="plus" /> Ajouter</button>
          </div>
          {form.from && form.to && form.kind && <p className="muted umlp__small">→ {readEdge({ from: form.from, to: form.to, kind: form.kind })}</p>}
          {draft.edges.length > 0 && (
            <ul className="umlp__rows">
              {draft.edges.map((e, i) => (
                <li key={i} className={result?.edges[i] ? `is-${result.edges[i]}` : undefined}>
                  <div className="umlp__row-main"><span className="mono umlp__pair">{edgeKey(e)}{e.label ? ` : ${e.label}` : ''}</span></div>
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => removeEdge(i)} aria-label="Retirer la relation"><Icon name="trash" /></button>
                </li>
              ))}
            </ul>
          )}

          <div className="umlp__actions">
            <button type="button" className="btn btn--primary btn--sm" disabled={!draft.nodes.length} onClick={check}><Icon name="check" /> Vérifier</button>
            <button type="button" className="btn btn--sm btn--quiet" onClick={() => setShowRef((v) => !v)}><Icon name="eye" /> {showRef ? 'Cacher' : 'Voir'} la référence</button>
            {draft.nodes.length > 0 && <button type="button" className="btn btn--sm btn--quiet" onClick={() => update(() => ({ nodes: [], edges: [] }))}><Icon name="undo" /> Tout effacer</button>}
          </div>
          {result && <Findings d={d} r={result} />}
        </div>
      </aside>
    </div>
  );
}

function Findings({ d, r }: { d: UmlDiagramFull; r: GradeResult }): ReactNode {
  return (
    <div className="umlp__findings" aria-live="polite">
      <ScoreLine score={r.score} />
      {r.perfect && <p className="umlp__fb-head is-ok"><Icon name="check" /> Diagramme identique à la référence.</p>}
      <ul>
        {r.findings.map((f, i) => (
          <li key={i} className={f.level === 'error' ? 'is-err' : 'is-note'}>
            <p>{f.text}</p>
            {f.level === 'error' && f.key && <Why d={d} k={f.key} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
