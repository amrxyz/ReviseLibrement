import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, type PaperSummary } from '../api';
import { usePapers, useSubjectSpace } from '../hooks';
import { Icon } from './Icon';
import { useActiveTab, type SubjectTab } from './SubjectBar';

/**
 * « Demander à une IA » : disponible sur toutes les pages d'une matière (CM, TD, annales, exos supp).
 * Le bouton prépare un document — consignes, contenu de la page choisie, ta question — qu'il copie, puis il ouvre l'assistant
 * de ton choix dans un nouvel onglet : il n'y a plus qu'à coller. Rien n'est envoyé depuis le site à ta place.
 */

interface Doc { title: string; markdown: string; chars: number }
interface Option { value: string; label: string }
interface Group { label: string; options: Option[] }

const ASSISTANTS = [
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/new' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com/app' }
] as const;

/** Ce que la page affichée désigne : une fiche, un exercice ou un sujet. */
function currentTarget(pathname: string): string | null {
  const p = pathname.split('/').filter(Boolean);
  if (!p[1]) return null;
  if (p[0] === 'chapitres') return `chapter:${p[1]}`;
  if (p[0] === 'exercices') return `exercise:${p[1]}`;
  if (p[0] === 'examens' && p[1] !== 'qcm') return `paper:${p[1]}`;
  return null;
}

const paperLabel = (p: PaperSummary): string =>
  p.kind === 'annale' && p.annale
    ? `${p.annale.year} · ${p.annale.session === 'examen' ? 'Examen' : 'Rattrapage'}${p.annale.track ? ` (${p.annale.track})` : ''}`
    : p.title;

export function AskAi({ subjectId }: { subjectId: string }) {
  const { pathname } = useLocation();
  const active = useActiveTab(subjectId);
  const space = useSubjectSpace(subjectId);
  const papers = usePapers();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [question, setQuestion] = useState('');
  const [withSolution, setWithSolution] = useState(false);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');

  /** Tout ce qu'on peut demander, rangé comme les onglets ; le groupe de l'onglet affiché passe en premier. */
  const groups = useMemo<Group[]>(() => {
    const s = space.data;
    const mine = (papers.data ?? []).filter((p) => p.subjectId === subjectId);
    const byTab: Record<Exclude<SubjectTab, 'apercu' | 'uml'>, Group> = {
      // Un CM entier (toutes ses fiches), puis chacune de ses fiches quand il y en a plusieurs.
      cm: {
        label: 'CM',
        options: (s?.cm ?? []).flatMap((c) => [
          { value: `cm:${c.chapters[0]!.id}`, label: `${c.label} entier — ${c.title}${c.chapters.length > 1 ? ` (${c.chapters.length} fiches)` : ''}` },
          ...(c.chapters.length > 1 ? c.chapters.map((ch) => ({ value: `chapter:${ch.id}`, label: `${c.label} · fiche : ${ch.title}` })) : [])
        ])
      },
      // Un TD entier (sa fiche et tous ses exercices), puis chaque exercice.
      td: {
        label: 'TD',
        options: (s?.td ?? []).flatMap((t) => [
          { value: `td:${t.id}`, label: `${t.label} entier — ${t.title}${t.exercises.length ? ` (${t.exercises.length} exercice${t.exercises.length > 1 ? 's' : ''})` : ''}` },
          ...t.exercises.map((x) => ({ value: `exercise:${x.id}`, label: `${t.label} · ${x.title}` }))
        ])
      },
      revision: { label: 'Réviser', options: (s?.revision ?? []).map((r) => ({ value: `chapter:${r.id}`, label: `Réviser · ${r.title}` })) },
      annales: { label: 'Annales', options: mine.filter((p) => p.kind === 'annale').sort((a, b) => b.annale!.year - a.annale!.year).map((p) => ({ value: `paper:${p.id}`, label: paperLabel(p) })) },
      exos: {
        label: 'Exos supp',
        options: [
          ...(s?.extras ?? []).flatMap((g) => g.exercises.map((x) => ({ value: `exercise:${x.id}`, label: `${g.td ? `${g.td.label} · ` : ''}${x.title}` }))),
          ...mine.filter((p) => p.kind !== 'annale').map((p) => ({ value: `paper:${p.id}`, label: `Examen blanc · ${p.title}` }))
        ]
      }
    };
    const order = (['cm', 'td', 'annales', 'exos', 'revision'] as const).slice().sort((a, b) => Number(b === active) - Number(a === active));
    return order.map((k) => byTab[k]).filter((g) => g.options.length > 0);
  }, [space.data, papers.data, subjectId, active]);

  /** La page affichée, ramenée à l'option qui la couvre : la fiche d'un TD est « le TD entier », celle d'un CM d'une seule fiche « le CM entier ». */
  const here = useMemo(() => {
    const raw = currentTarget(pathname);
    const all = groups.flatMap((g) => g.options.map((o) => o.value));
    if (!raw || all.includes(raw)) return raw;
    const id = raw.split(':')[1]!;
    if (raw.startsWith('chapter:')) {
      const cm = space.data?.cm.find((c) => c.chapters.some((ch) => ch.id === id));
      if (cm && all.includes(`cm:${cm.chapters[0]!.id}`)) return `cm:${cm.chapters[0]!.id}`;
      if (all.includes(`td:${id}`)) return `td:${id}`;
    }
    return raw;
  }, [pathname, groups, space.data]);
  const known = groups.some((g) => g.options.some((o) => o.value === here));
  const first = groups[0]?.options[0]?.value ?? '';

  /** À l'ouverture : la page qu'on regarde, sinon le premier élément de l'onglet affiché. */
  useEffect(() => {
    if (!open) return;
    setTarget(here ?? first);
    setFlash('');
  }, [open, here, first]);

  /* Le document est préparé d'avance : au clic, la copie et l'ouverture de l'assistant partent aussitôt (les navigateurs
     n'autorisent l'ouverture d'un onglet que dans le geste de l'utilisateur). */
  useEffect(() => {
    if (!open || !target) return;
    const [kind, id] = target.split(':') as [string, string];
    let alive = true;
    setDoc(null);
    setError('');
    api.get<Doc>(`/ai/ask?kind=${kind}&id=${encodeURIComponent(id)}&solution=${withSolution ? 1 : 0}`)
      .then((d) => { if (alive) setDoc(d); })
      .catch(() => { if (alive) setError('Impossible de préparer ce contenu. Réessaie dans un instant.'); });
    return () => { alive = false; };
  }, [open, target, withSolution]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const text = doc ? `${doc.markdown}\n---\n\n${question.trim() ? `## Ma question\n\n${question.trim()}\n` : 'Pose-moi la première question pour commencer.\n'}` : '';

  const go = (assistant: (typeof ASSISTANTS)[number] | null) => {
    if (!doc) return;
    void navigator.clipboard.writeText(text).then(
      () => setFlash(assistant ? `Copié. Colle-le dans ${assistant.label} (Ctrl+V ou ⌘V).` : `Copié (${Math.round(text.length / 100) / 10} k signes). Colle-le dans l’assistant de ton choix.`),
      () => setFlash('Copie refusée par le navigateur : autorise le presse-papiers puis réessaie.')
    );
    if (assistant) window.open(assistant.url, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
      <button type="button" className="btn ask-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Icon name="sparkle" />Demander à une IA
      </button>
      <dialog
        ref={dialog}
        className="ask"
        aria-labelledby="ask-title"
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === dialog.current) setOpen(false); }}
      >
        <form method="dialog" className="ask__box" onSubmit={(e) => e.preventDefault()}>
          <header className="ask__head">
            <h2 id="ask-title"><Icon name="sparkle" />Demander à une IA</h2>
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setOpen(false)} aria-label="Fermer"><Icon name="x" /></button>
          </header>
          <p className="muted ask__lede">Je prépare le contenu avec les consignes : tu n’as plus qu’à le coller dans l’assistant que tu préfères.</p>

          <label className="ask__label" htmlFor="ask-target">Sur quoi veux-tu de l’aide ?</label>
          <select id="ask-target" className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
            {!known && here && <option value={here}>Cette page</option>}
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            ))}
          </select>

          <label className="ask__label" htmlFor="ask-question">Ta question <span className="faint">(facultatif)</span></label>
          <textarea
            id="ask-question" className="textarea" rows={3} maxLength={2000} value={question} onChange={(e) => setQuestion(e.target.value)}
            placeholder="Je ne comprends pas l’étape 2… / Explique-moi la méthode… / Vérifie mon raisonnement : …"
          />

          <label className="ask__check">
            <input type="checkbox" checked={withSolution} onChange={(e) => setWithSolution(e.target.checked)} />
            <span>Joindre le corrigé <span className="faint">— sinon l’IA te guide sans donner la solution</span></span>
          </label>

          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="ask__actions">
            {ASSISTANTS.map((a, i) => (
              <button key={a.id} type="button" className={`btn${i === 0 ? ' btn--primary' : ''}`} disabled={!doc} onClick={() => go(a)}>
                Ouvrir {a.label}
              </button>
            ))}
            <button type="button" className="btn btn--quiet" disabled={!doc} onClick={() => go(null)}><Icon name="copy" />Copier seulement</button>
          </div>
          <p className="ask__status faint" role="status">
            {flash || (doc ? `${doc.title} · ${Math.round(text.length / 100) / 10} k signes prêts à coller.` : error ? '' : 'Préparation…')}
          </p>
        </form>
      </dialog>
    </>
  );
}
