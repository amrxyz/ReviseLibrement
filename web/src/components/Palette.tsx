import { useEffect, useMemo, useRef, useState } from 'react';
import { useFocusTrap } from '../focus';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, type SearchHit } from '../api';
import { useSubjects } from '../hooks';
import { splitHitTitle, subjStyle } from '../lib';
import { Icon, type IconName } from './Icon';

/** Ouvre la palette depuis n'importe quel écran (bouton « Rechercher », test clavier…). */
export const openPalette = () => window.dispatchEvent(new Event('rv:palette'));

interface Action { label: string; hint?: string; to: string; icon: IconName; words: string }
type Row =
  | { kind: 'action'; action: Action }
  | { kind: 'hit'; hit: SearchHit; to: string };

const ACTIONS: Action[] = [
  { label: 'Mon planning de la semaine', hint: 'caser mes créneaux de révision', to: '/planning', icon: 'calendar', words: 'planning semaine calendrier agenda creneau seance revision aujourd hui' },
  { label: 'Calculateur de moyenne', hint: 'quelle note viser pour ma moyenne générale', to: '/moyenne', icon: 'calculator', words: 'moyenne calculateur calcul note viser objectif coefficients coef generale validation' },
  { label: 'Carnet d’erreurs', hint: 'ce que j’ai raté et pas rattrapé', to: '/erreurs', icon: 'errors', words: 'erreurs raté carnet reprise' },
  { label: 'Toutes les matières', hint: 'coefficients, échéances, maîtrise', to: '/matieres', icon: 'subjects', words: 'matieres modules coefficients m3c' },
  { label: 'Réglages', hint: 'rythme de travail, apparence', to: '/reglages', icon: 'settings', words: 'reglages parametres theme apparence temps' },
  { label: 'À propos du contenu', hint: 'qui a écrit quoi, ce qui est vérifié', to: '/a-propos', icon: 'sparkle', words: 'a propos ia verifie source methode' }
];

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const LABEL = { section: 'Fiche', exercise: 'Exercice' } as const;

export function Palette() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const nav = useNavigate();
  const subjects = useSubjects();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef, open, false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape' && open) {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onAsk = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('rv:palette', onAsk);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('rv:palette', onAsk);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setText('');
    setQ('');
    setCursor(0);
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(text.trim()), 160);
    return () => window.clearTimeout(t);
  }, [text]);

  const search = useQuery({
    queryKey: ['palette', q],
    enabled: open && q.length >= 2,
    staleTime: 60_000,
    queryFn: async () => (await api.get<{ results: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`)).results
  });

  const rows = useMemo<Row[]>(() => {
    const words = norm(q);
    // Pour chaque matière : un raccourci vers chacun des onglets de son espace.
    const perSubject: Action[] = (subjects.data ?? []).filter((s) => s.mine).flatMap((s) => [
      { label: `${s.short} — Cours`, hint: 'le cours et sa fiche résumé', to: `/matieres/${s.id}/cm`, icon: 'book' as IconName, words: `${norm(s.name)} cm cours fiche resume formules apprendre` },
      { label: `${s.short} — Devoirs`, hint: 'sujets de TD et TP, exercices', to: `/matieres/${s.id}/td`, icon: 'exercise' as IconName, words: `${norm(s.name)} td tp exercices travaux diriges` },
      { label: `${s.short} — Annales`, hint: 'sujets des années passées et corrections', to: `/matieres/${s.id}/annales`, icon: 'exam' as IconName, words: `${norm(s.name)} annales examen partiel sujet corrige rattrapage` },
      { label: `${s.short} — Exos supp`, hint: 'exercices en plus, QCM, examens blancs', to: `/matieres/${s.id}/exos`, icon: 'lightbulb' as IconName, words: `${norm(s.name)} exos supp exercices entrainement qcm examen blanc ds` }
    ]);
    const all = [...ACTIONS, ...perSubject];
    const actions = q.length === 0
      ? ACTIONS
      : all.filter((a) => norm(a.label).includes(words) || a.words.includes(words)).slice(0, 8);
    const hits = (search.data ?? []).slice(0, 12);
    return [...actions.map((action) => ({ kind: 'action' as const, action })), ...hits.map((hit) => ({ kind: 'hit' as const, hit, to: hitTo(hit) }))];
  }, [q, search.data, subjects.data]);

  useEffect(() => setCursor(0), [q]);

  if (!open) return null;

  const go = (row: Row) => {
    setOpen(false);
    nav(row.kind === 'action' ? row.action.to : row.to);
  };

  return (
    <div className="palette" onClick={() => setOpen(false)}>
      <div ref={boxRef} className="palette__box" role="dialog" aria-modal="true" aria-label="Rechercher" onClick={(e) => e.stopPropagation()}>
        <div className="palette__field">
          <Icon name="search" />
          <input
            ref={inputRef}
            className="palette__input"
            value={text}
            placeholder="Une notion, un chapitre, une action…"
            aria-label="Rechercher"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, rows.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
              else if (e.key === 'Enter' && rows[cursor]) { e.preventDefault(); go(rows[cursor]!); }
            }}
          />
          <kbd>Échap</kbd>
        </div>

        <div className="palette__results">
          {q.length === 0 && <p className="palette__hint">Tape au moins deux lettres, ou choisis une action.</p>}
          {q.length >= 2 && search.isFetching && <p className="palette__hint">Recherche…</p>}
          {q.length >= 2 && !search.isFetching && rows.length === 0 && (
            <p className="palette__hint">Rien trouvé pour « {q} ». Cherche un mot du cours, pas une phrase.</p>
          )}
          {rows.map((row, i) => {
            const on = i === cursor;
            if (row.kind === 'action') {
              return (
                <button
                  key={`a-${row.action.to}`}
                  className={`palette__row palette__row--action${on ? ' palette__row--on' : ''}`}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => go(row)}
                >
                  <Icon name={row.action.icon} />
                  <span className="palette__main">
                    <strong>{row.action.label}</strong>
                    {row.action.hint && <span>{row.action.hint}</span>}
                  </span>
                  <Icon name="arrowRight" />
                </button>
              );
            }
            const subj = subjects.data?.find((s) => s.id === row.hit.subjectId);
            const { title, context } = splitHitTitle(row.hit.title);
            return (
              <button
                key={`h-${row.hit.type}-${row.hit.id}`}
                className={`palette__row subj${on ? ' palette__row--on' : ''}`}
                style={subj ? subjStyle(subj.color) : undefined}
                onMouseEnter={() => setCursor(i)}
                onClick={() => go(row)}
              >
                <Icon name={row.hit.type === 'exercise' ? 'exercise' : 'book'} />
                <span className="palette__main">
                  <strong>{title}{context && <span className="hit-context"> — {context}</span>}</strong>
                  <span>{subj ? `${subj.code} · ` : ''}{LABEL[row.hit.type]} · {row.hit.snippet}</span>
                </span>
                <Icon name="arrowRight" />
              </button>
            );
          })}
        </div>

        <div className="palette__foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> choisir</span>
          <span><kbd>Entrée</kbd> ouvrir</span>
          <span><kbd>⌘</kbd> <kbd>K</kbd> n’importe où</span>
        </div>
      </div>
    </div>
  );
}

function hitTo(hit: SearchHit): string {
  if (hit.type === 'exercise') return `/exercices/${hit.id}`;
  const anchor = hit.id.includes('#') ? `#${hit.id.split('#')[1]}` : '';
  return `/chapitres/${hit.chapterId}${anchor}`;
}
