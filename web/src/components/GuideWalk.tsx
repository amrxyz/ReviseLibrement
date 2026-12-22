import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type GuideQuestion, type StepRecall } from '../api';
import { Icon } from './Icon';
import { Markdown, Mi } from './Markdown';
import { useSourcePanel } from './SourcePanel';
import { compareResult } from '../guideCompare';
import { emit } from '../agent/signals';

/**
 * Le guide pas à pas de l'assistante : elle présente la marche à suivre d'un exercice une étape à la fois (question après question),
 * l'étudiant dit « c'est fait », demande une explication de l'étape (le modèle l'explique, voir ai/assistant.ts), regarde le point de
 * contrôle, ou tape son résultat pour le comparer. La comparaison est mécanique (les nombres du point de contrôle) : le modèle n'a
 * pas à juger un résultat. Les cases cochées sont celles de la marche à suivre de la page de l'exercice (mêmes clés de stockage).
 */

export interface StepFocus { q: number; s: number; reveal?: boolean }

const store = (id: string) => `rv_guide_${id}`;
const load = (id: string): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(store(id)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
};
const save = (id: string, s: Set<string>) => {
  try {
    localStorage.setItem(store(id), JSON.stringify([...s]));
  } catch {
    /* sans stockage, la progression ne dure que sur cette page */
  }
};


const pageLabel = (p: { page: number; to?: number }) => (p.to && p.to !== p.page ? `pages ${p.page}–${p.to}` : `page ${p.page}`);

/** Le rappel de cours de l'étape : la section de la fiche qui sert à cette étape, avec la formule ou la règle utile surlignée. */
function StepRecallBox({ exerciseId, q, s, subjectId, code }: { exerciseId: string; q: number; s: number; subjectId?: string; code?: string }) {
  const { open } = useSourcePanel();
  const recall = useQuery({
    queryKey: ['recall', exerciseId, q, s],
    queryFn: () => api.get<{ recall: StepRecall | null }>(`/exercises/${exerciseId}/recall?q=${q}&s=${s}`),
    staleTime: 10 * 60_000
  });
  const hit = useRef<HTMLDivElement>(null);
  const r = recall.data?.recall;
  // Le passage utile est ramené dans la zone visible dès que le rappel s'affiche.
  useEffect(() => { hit.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [r]);

  if (recall.isPending) return <p className="gw__recall muted">Je cherche dans le cours…</p>;
  if (!r) return <p className="gw__recall muted">Je ne trouve pas de passage du cours précis pour cette étape.</p>;
  const first = r.pages[0];
  return (
    <div className="gw__recall" role="region" aria-label="Rappel de cours">
      <div className="gw__recall-head">
        <span className="mono">{r.label}</span>
        <b>{r.sectionTitle}</b>
        {first && subjectId && code && (
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => open(subjectId, code, { file: first.file, page: first.page })}>
            <Icon name="file" />{pageLabel(first)}
          </button>
        )}
        <Link className="btn btn--quiet btn--sm" to={`/chapitres/${r.chapterId}#${r.sectionId}`}>Fiche</Link>
      </div>
      <div className="gw__recall-body">
        {r.blocks.map((b, i) => (
          <div key={i} ref={b.hit ? hit : undefined} className={b.hit ? 'gw__hit' : undefined}>
            <Markdown>{b.md}</Markdown>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GuideWalk({ guide, exerciseId, busy, onExplain, subjectId, code }: { guide: GuideQuestion[]; exerciseId: string; busy: boolean; onExplain: (f: StepFocus) => void; subjectId?: string; code?: string }) {
  const [recallOn, setRecallOn] = useState(false);
  const [started, setStarted] = useState(false);
  const [done, setDone] = useState<Set<string>>(() => load(exerciseId));
  const [pos, setPos] = useState({ q: 0, s: 0 });
  const [shown, setShown] = useState(false);
  const [mine, setMine] = useState('');
  const [verdict, setVerdict] = useState<'ok' | 'no' | 'unknown' | null>(null);

  const flat = useMemo(() => guide.flatMap((q, qi) => q.steps.map((_, si) => ({ qi, si }))), [guide]);
  const firstUndone = (set: Set<string>) => flat.find((p) => !set.has(`${p.qi}.${p.si}`)) ?? null;

  useEffect(() => {
    const set = load(exerciseId);
    setDone(set);
    const next = firstUndone(set);
    setPos(next ? { q: next.qi, s: next.si } : { q: 0, s: 0 });
    setStarted(false);
    setShown(false);
    setVerdict(null);
    setMine('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exerciseId, guide]);

  const q = guide[pos.q];
  const step = q?.steps[pos.s];
  const finished = flat.length > 0 && flat.every((p) => done.has(`${p.qi}.${p.si}`));
  // L'agent sait où en est l'étudiant : s'il reste trop longtemps sur une étape, il propose son aide ; à la fin, il félicite.
  useEffect(() => {
    if (!started) return;
    if (finished) {
      if (subjectId) emit({ type: 'guideDone', exerciseId, subjectId });
      return;
    }
    emit({ type: 'step', exerciseId, q: pos.q, s: pos.s });
    return () => emit({ type: 'stepEnd' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, finished, exerciseId, pos.q, pos.s]);
  const ticked = flat.filter((p) => done.has(`${p.qi}.${p.si}`)).length;
  const index = flat.findIndex((p) => p.qi === pos.q && p.si === pos.s);

  const go = (i: number) => {
    const p = flat[Math.max(0, Math.min(flat.length - 1, i))];
    if (!p) return;
    setPos({ q: p.qi, s: p.si });
    setShown(false);
    setVerdict(null);
    setMine('');
  };
  const markDone = () => {
    const key = `${pos.q}.${pos.s}`;
    const set = new Set(done);
    set.add(key);
    setDone(set);
    save(exerciseId, set);
    const next = flat.slice(index + 1).find((p) => !set.has(`${p.qi}.${p.si}`));
    if (next) go(flat.findIndex((p) => p.qi === next.qi && p.si === next.si));
    else setShown(false);
  };
  const restart = () => {
    const set = new Set<string>();
    setDone(set);
    save(exerciseId, set);
    go(0);
  };
  const verify = () => {
    if (!step?.check || !mine.trim()) return;
    const v = compareResult(mine, step.check);
    setVerdict(v);
    if (v === 'unknown') setShown(true);
  };

  if (!guide.length) return null;
  if (!started) {
    return (
      <div className="gw gw--idle">
        <button type="button" className="btn btn--sm" onClick={() => setStarted(true)}>
          <Icon name="check" /> {ticked ? `Reprendre le guide pas à pas (${ticked}/${flat.length})` : 'Me guider pas à pas'}
        </button>
      </div>
    );
  }
  if (finished) {
    return (
      <div className="gw">
        <p className="gw__done"><strong>Exercice terminé.</strong> Tu as fait les {flat.length} étapes.</p>
        <div className="gw__actions">
          <button type="button" className="btn btn--quiet btn--sm" onClick={restart}>Recommencer le guide</button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setStarted(false)}>Fermer</button>
        </div>
      </div>
    );
  }
  if (!q || !step) return null;

  return (
    <div className="gw" role="region" aria-label="Guide pas à pas">
      <div className="gw__head">
        <span className="gw__q mono">Question {q.q === '—' ? '' : q.q}</span>
        <span className="gw__n mono">étape {index + 1}/{flat.length}</span>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => setStarted(false)} aria-label="Fermer le guide"><Icon name="x" /></button>
      </div>
      <p className="gw__title"><Mi>{q.title}</Mi></p>
      <div className="gw__step"><Markdown>{step.do}</Markdown></div>

      <div className="gw__actions">
        <button type="button" className="btn btn--sm" onClick={markDone}>C’est fait ✓</button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => onExplain({ q: pos.q, s: pos.s })}>Je ne comprends pas</button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={index <= 0} onClick={() => go(index - 1)}>← Précédente</button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={index >= flat.length - 1} onClick={() => go(index + 1)}>Passer →</button>
      </div>

      <button type="button" className="btn btn--quiet btn--sm" onClick={() => setRecallOn((v) => !v)} aria-expanded={recallOn}>
        <Icon name="book" /> {recallOn ? 'Masquer le rappel de cours' : 'Rappel de cours'}
      </button>
      {recallOn && <StepRecallBox key={`${pos.q}.${pos.s}`} exerciseId={exerciseId} q={pos.q} s={pos.s} subjectId={subjectId} code={code} />}

      {step.check && (
        <div className="gw__check">
          <div className="gw__verify">
            <input value={mine} onChange={(e) => { setMine(e.target.value); setVerdict(null); }} onKeyDown={(e) => e.key === 'Enter' && verify()} placeholder="Ce que j’ai trouvé…" aria-label="Mon résultat pour cette étape" maxLength={200} />
            <button type="button" className="btn btn--quiet btn--sm" disabled={!mine.trim()} onClick={verify}>Vérifier</button>
          </div>
          {verdict === 'ok' && <p className="gw__verdict gw__verdict--ok">Oui, c’est bien ce qu’il fallait trouver. Passe à la suite.</p>}
          {verdict === 'no' && <p className="gw__verdict gw__verdict--no">Pas tout à fait : il manque un résultat. Relis l’étape, ou demande-moi de l’expliquer.</p>}
          {verdict === 'unknown' && <p className="gw__verdict">Cette étape n’a pas de résultat chiffré que je peux comparer : regarde le point de contrôle ci-dessous.</p>}
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setShown((v) => !v)} aria-expanded={shown}>{shown ? 'Masquer le point de contrôle' : 'Point de contrôle'}</button>
          {shown && (
            <div className="gw__expect">
              <Markdown>{step.check}</Markdown>
              <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => onExplain({ q: pos.q, s: pos.s, reveal: true })}>Explique-moi pourquoi</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
