import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { clearLesson, focusElement, focusSection, type LessonElement } from '../agent/dom';
import { api, type AnswerResult, type ChapterFull, type PublicQuestion } from '../api';
import { emit } from '../agent/signals';
import { Icon } from './Icon';
import { Markdown, Mi } from './Markdown';
import { expectedText, isAnswered, QuestionView, type Response } from './Question';

/**
 * La leçon guidée : l'agent fait le cours section par section, à côté de la fiche. Pour chaque section : elle est mise en évidence dans la
 * page, puis ses formules et ses encadrés un par un (numérotés, avec « explique-moi »), puis une ou deux questions de vérification
 * (les QCM du chapitre qui portent sur elle, corrigés et enregistrés comme ceux du quiz). À la fin, un bilan : ce qui est acquis,
 * ce qu'il faut revoir, avec un saut direct vers la section concernée. La progression est retenue sur l'appareil.
 */

export interface LessonData { chapterId: string; sections: { id: string; questions: PublicQuestion[] }[] }
type Chapter = ChapterFull['chapter'];

const KIND_LABEL: Record<string, string> = { notion: 'Notion', methode: 'Méthode', piege: 'Piège', formule: 'Formule', exemple: 'Exemple' };

type Pos = { s: number; phase: 'read' | 'check' | 'done'; e: number; q: number };
interface Saved { s: number; results: Record<string, boolean> }

const store = (id: string) => `rv_lesson_${id}`;
const load = (id: string): Saved | null => {
  try {
    const v = JSON.parse(localStorage.getItem(store(id)) ?? 'null') as Saved | null;
    return v && typeof v.s === 'number' && v.results ? v : null;
  } catch {
    return null;
  }
};
const save = (id: string, v: Saved) => {
  try {
    localStorage.setItem(store(id), JSON.stringify(v));
  } catch {
    /* sans stockage, la progression ne dure que sur cette page */
  }
};

/** « 2 formules, 1 définition » : ce que contient une section, en une phrase. */
function summary(els: LessonElement[]): string {
  if (!els.length) return 'Pas de formule ni d’encadré : c’est une section à lire en entier.';
  const count = (f: (e: LessonElement) => boolean) => els.filter(f).length;
  const parts: [number, string, string][] = [
    [count((e) => e.kind === 'math' || e.kind === 'formule'), 'formule', 'formules'],
    [count((e) => e.kind === 'definition'), 'définition', 'définitions'],
    [count((e) => e.kind === 'retenir'), 'point à retenir', 'points à retenir'],
    [count((e) => e.kind === 'attention'), 'piège', 'pièges'],
    [count((e) => e.kind === 'exemple'), 'exemple', 'exemples'],
    [count((e) => e.kind === 'astuce'), 'astuce', 'astuces']
  ];
  return `Elle contient ${parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n > 1 ? many : one}`).join(', ')}. On les regarde un par un.`;
}

export function LessonWalk({
  chapter,
  lesson,
  busy,
  startSignal,
  autoExplain,
  onExplain
}: {
  chapter: Chapter;
  lesson: LessonData | undefined;
  busy: boolean;
  /** Incrémenté quand l'étudiant demande « apprends-moi ce cours » (commande ou bouton). */
  startSignal: number;
  /** Le modèle est prêt : l'agent explique de lui-même chaque section qu'il présente. */
  autoExplain: boolean;
  onExplain: (sectionId: string, question: string, auto?: boolean) => void;
}) {
  const navigate = useNavigate();
  const sections = chapter.sections;
  const [started, setStarted] = useState(false);
  const [pos, setPos] = useState<Pos>({ s: 0, phase: 'read', e: -1, q: 0 });
  const [elements, setElements] = useState<LessonElement[]>([]);
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [answer, setAnswer] = useState<Response>(null);
  const [verdict, setVerdict] = useState<AnswerResult | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const saved = useMemo(() => load(chapter.id), [chapter.id, started]);
  const section = sections[pos.s];
  const questions = lesson?.sections.find((x) => x.id === section?.id)?.questions ?? [];
  const question = pos.phase === 'check' ? questions[pos.q] : undefined;

  const begin = (s: number, keep: Record<string, boolean>) => {
    setResults(keep);
    setPos({ s, phase: 'read', e: -1, q: 0 });
    setAnswer(null);
    setVerdict(null);
    setStarted(true);
  };

  // « Apprends-moi ce cours » : on reprend là où l'on s'était arrêté, sinon on commence.
  useEffect(() => {
    if (startSignal === 0) return;
    const s = load(chapter.id);
    begin(s && s.s < sections.length ? s.s : 0, s?.results ?? {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal]);

  // Autre fiche ou fermeture : on rend la page telle qu'elle était.
  // À l'ouverture du panneau la leçon peut avoir déjà été demandée (un conseil de l'agent, « apprends-moi ce cours » panneau fermé) : seul un
  // changement de fiche l'arrête, pas le premier affichage.
  const shownChapter = useRef<string | null>(null);
  useEffect(() => {
    if (shownChapter.current !== null && shownChapter.current !== chapter.id) setStarted(false);
    shownChapter.current = chapter.id;
    clearLesson();
    return () => clearLesson();
  }, [chapter.id]);

  // La page suit : la section (puis l'élément) lue est mise en évidence.
  useEffect(() => {
    if (!started || pos.phase !== 'read' || !section) return;
    let cancelled = false;
    (async () => {
      let found: LessonElement[] | null = null;
      for (let i = 0; i < 10 && !found && !cancelled; i++) {
        found = focusSection(section.id);
        if (!found) await new Promise((r) => setTimeout(r, 200));
      }
      if (cancelled) return;
      setElements(found ?? []);
      if (pos.e >= 0) focusElement(section.id, pos.e);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, pos.s, pos.phase, pos.e, section?.id]);

  // L'agent explique chaque section dès qu'il la présente (une fois par section et par lecture), sauf si l'étudiant l'a coupé.
  const [auto, setAuto] = useState(() => {
    try {
      return localStorage.getItem('revise.lessonAuto') !== 'off';
    } catch {
      return true;
    }
  });
  const explained = useRef(new Set<string>());
  useEffect(() => {
    if (!started || pos.phase !== 'read' || pos.e !== -1 || !section || !auto || !autoExplain || busy) return;
    const key = `${chapter.id}#${section.id}`;
    if (explained.current.has(key)) return;
    explained.current.add(key);
    onExplain(section.id, 'Explique-moi cette section', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, pos.s, pos.phase, pos.e, auto, autoExplain, busy]);
  useEffect(() => {
    explained.current = new Set();
  }, [chapter.id, startSignal]);
  const toggleAuto = (on: boolean) => {
    setAuto(on);
    try {
      localStorage.setItem('revise.lessonAuto', on ? 'on' : 'off');
    } catch {
      /* préférence non retenue */
    }
  };

  const persist = (s: number, r: Record<string, boolean>) => save(chapter.id, { s, results: r });

  const goNextSection = (r: Record<string, boolean>) => {
    const next = pos.s + 1;
    persist(next, r);
    if (next >= sections.length) {
      clearLesson();
      setPos({ s: next, phase: 'done', e: -1, q: 0 });
    } else setPos({ s: next, phase: 'read', e: -1, q: 0 });
    setAnswer(null);
    setVerdict(null);
  };

  const nextRead = () => {
    if (pos.e + 1 < elements.length) setPos({ ...pos, e: pos.e + 1 });
    else if (questions.length) {
      clearLesson();
      setPos({ s: pos.s, phase: 'check', e: -1, q: 0 });
    } else goNextSection(results);
  };
  const prevRead = () => {
    if (pos.e >= 0) setPos({ ...pos, e: pos.e - 1 });
    else if (pos.s > 0) {
      const prev = pos.s - 1;
      setPos({ s: prev, phase: 'read', e: -1, q: 0 });
    }
  };

  const validate = async () => {
    if (!question || !isAnswered(question, answer)) return;
    setSending(true);
    setError('');
    try {
      const r = await api.post<AnswerResult>('/quiz/answer', { questionId: question.id, response: answer });
      setVerdict(r);
      emit({ type: 'answer', chapterId: chapter.id, correct: r.correct });
      const next = { ...results, [question.id]: r.correct };
      setResults(next);
      persist(pos.s, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Réponse non enregistrée.');
    } finally {
      setSending(false);
    }
  };
  const afterCheck = () => {
    setAnswer(null);
    setVerdict(null);
    if (pos.q + 1 < questions.length) setPos({ ...pos, q: pos.q + 1 });
    else goNextSection(results);
  };

  const stop = () => {
    clearLesson();
    setStarted(false);
  };

  // ── affichage ──
  if (!started) {
    const resume = saved && saved.s > 0 && saved.s < sections.length;
    return (
      <div className="gw gw--idle">
        <button type="button" className="btn btn--sm" onClick={() => begin(resume ? saved.s : 0, saved?.results ?? {})}>
          <Icon name="book" /> {resume ? `Reprendre le cours (section ${saved.s + 1}/${sections.length})` : 'Apprendre ce cours pas à pas'}
        </button>
      </div>
    );
  }

  const totalAnswered = Object.keys(results).length;
  const right = Object.values(results).filter(Boolean).length;

  if (pos.phase === 'done') {
    const weak = sections
      .map((s, i) => ({ s, i, wrong: (lesson?.sections.find((x) => x.id === s.id)?.questions ?? []).filter((q) => results[q.id] === false).length }))
      .filter((x) => x.wrong > 0);
    return (
      <div className="gw" role="region" aria-label="Bilan de la leçon">
        <p className="gw__title">Cours terminé : {chapter.title.length > 60 ? `${chapter.title.slice(0, 57)}…` : chapter.title}</p>
        <p className="gw__done">
          {totalAnswered ? <><strong>{right} réponse{right > 1 ? 's' : ''} juste{right > 1 ? 's' : ''} sur {totalAnswered}</strong>.</> : 'Tu as parcouru toutes les sections.'}{' '}
          {weak.length ? 'Voici ce qu’il vaut mieux revoir :' : 'Rien à revoir : tout est acquis pour l’instant. Les questions ratées reviendraient dans ton carnet d’erreurs.'}
        </p>
        {weak.length > 0 && (
          <div className="gw__actions">
            {weak.map((w) => (
              <button key={w.s.id} type="button" className="btn btn--quiet btn--sm" onClick={() => begin(w.i, results)}>Revoir : <Mi>{w.s.title}</Mi></button>
            ))}
          </div>
        )}
        <div className="gw__actions">
          <button type="button" className="btn btn--sm" onClick={() => navigate(`/quiz?chapter=${encodeURIComponent(chapter.id)}`)}>Une série de QCM sur ce chapitre</button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => { save(chapter.id, { s: 0, results: {} }); begin(0, {}); }}>Recommencer</button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={stop}>Fermer</button>
        </div>
      </div>
    );
  }

  if (!section) return null;
  const el = pos.e >= 0 ? elements[pos.e] : null;

  return (
    <div className="gw lw" role="region" aria-label="Leçon guidée">
      <div className="gw__head">
        <span className="gw__q mono">Section {pos.s + 1}/{sections.length}</span>
        <span className="gw__n mono">{pos.phase === 'check' ? `question ${pos.q + 1}/${questions.length}` : el ? `élément ${pos.e + 1}/${elements.length}` : KIND_LABEL[section.kind] ?? ''}</span>
        <button type="button" className="btn btn--quiet btn--sm" onClick={stop} aria-label="Quitter la leçon"><Icon name="x" /></button>
      </div>
      <p className="gw__title"><Mi>{section.title}</Mi></p>

      {pos.phase === 'read' && !el && (
        <>
          <p className="gw__step">{summary(elements)}</p>
          {autoExplain && (
            <label className="lw__auto">
              <input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} /> Expliquer chaque section automatiquement
            </label>
          )}
          <div className="gw__actions">
            <button type="button" className="btn btn--sm" onClick={nextRead}>{elements.length ? 'Voir le premier élément →' : questions.length ? 'Passer aux questions →' : 'Section suivante →'}</button>
            <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => onExplain(section.id, 'Explique-moi cette section')}>Explique-moi cette section</button>
            <button type="button" className="btn btn--quiet btn--sm" disabled={pos.s === 0} onClick={prevRead}>← Précédente</button>
          </div>
        </>
      )}

      {pos.phase === 'read' && el && (
        <>
          <p className="gw__step"><strong>{el.label}{el.title ? ` — ${el.title}` : ''}</strong>{el.kind === 'math' ? ' : regarde la formule numérotée dans la page.' : ' : lis l’encadré numéroté dans la page.'}</p>
          {el.tex && <div className="lw__tex"><Markdown>{`$$${el.tex}$$`}</Markdown></div>}
          <div className="gw__actions">
            <button type="button" className="btn btn--sm" onClick={nextRead}>{pos.e + 1 < elements.length ? 'Élément suivant →' : questions.length ? 'Passer aux questions →' : 'Section suivante →'}</button>
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              disabled={busy}
              onClick={() => onExplain(section.id, el.tex && el.kind !== 'definition' ? `Explique-moi simplement cette formule du cours : $${el.tex}$` : `Explique-moi cet encadré : ${el.label}${el.title ? ` — ${el.title}` : ''}`)}
            >
              Explique-moi
            </button>
            <button type="button" className="btn btn--quiet btn--sm" onClick={prevRead}>← Précédent</button>
          </div>
        </>
      )}

      {pos.phase === 'check' && question && (
        <div className="lw__check">
          <p className="gw__step">Vérifions ce que tu viens de lire.</p>
          <QuestionView q={question} value={answer} onChange={setAnswer} locked={!!verdict} expected={verdict?.expected} />
          {!verdict ? (
            <div className="gw__actions">
              <button type="button" className="btn btn--sm" disabled={!isAnswered(question, answer) || sending} onClick={() => void validate()}>Valider</button>
              <button type="button" className="btn btn--quiet btn--sm" onClick={afterCheck}>Passer</button>
            </div>
          ) : (
            <div className={`feedback feedback--${verdict.correct ? 'right' : verdict.score > 0 ? 'partial' : 'wrong'}`} role="status">
              <p className="feedback__verdict">
                <Icon name={verdict.correct ? 'check' : 'x'} />
                {verdict.correct ? 'Correct' : verdict.score > 0 ? 'Partiellement juste' : 'Incorrect'}
                {!verdict.correct && <span className="feedback__expected"> — réponse : <strong><Mi>{expectedText(question, verdict.expected)}</Mi></strong></span>}
              </p>
              <Markdown>{verdict.explanation}</Markdown>
              <div className="gw__actions">
                <button type="button" className="btn btn--sm" onClick={afterCheck}>{pos.q + 1 < questions.length ? 'Question suivante' : pos.s + 1 < sections.length ? 'Section suivante →' : 'Voir le bilan'}</button>
                {!verdict.correct && (
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => { setAnswer(null); setVerdict(null); setPos({ s: pos.s, phase: 'read', e: -1, q: 0 }); }}>Relire la section</button>
                )}
              </div>
            </div>
          )}
          {error && <p className="gw__verdict gw__verdict--no">{error}</p>}
        </div>
      )}
    </div>
  );
}
