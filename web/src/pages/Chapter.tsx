import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { setCurrentChapter } from '../agent/pageContext';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ChapterFull, type Section } from '../api';
import { useChapter, useSubjects } from '../hooks';
import { originLabel, subjStyle } from '../lib';
import { Icon, type IconName } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { SourceChip } from '../components/SourcePanel';
import { Empty, ErrorNote, Notice, OriginBadge, Spinner, TrustBadge } from '../components/ui';
import { ReportButton } from '../components/ReportButton';
import { Videos } from '../components/Videos';

const KIND: Record<Section['kind'], { label: string; icon: IconName }> = {
  notion: { label: 'Notion', icon: 'book' },
  methode: { label: 'Méthode', icon: 'check' },
  piege: { label: 'Piège', icon: 'errors' },
  formule: { label: 'Formule', icon: 'plot' },
  exemple: { label: 'Exemple', icon: 'lightbulb' }
};

const KIND_LABEL: Record<'cours' | 'td' | 'tp', string> = {
  cours: 'Fiche de cours',
  td: 'Fiche de TD',
  tp: 'Fiche de TP'
};

export function ChapterPage() {
  const { id } = useParams();
  const q = useChapter(id);
  // L'agent (leçon guidée) a besoin de savoir quelle fiche est sous les yeux.
  useEffect(() => {
    setCurrentChapter(id ?? null);
    return () => setCurrentChapter(null);
  }, [id]);
  const subjects = useSubjects();
  const qc = useQueryClient();

  const progress = useMutation({
    mutationFn: (status: 'todo' | 'reading' | 'done') => api.put(`/chapters/${id}/progress`, { status }),
    onSuccess: () => {
      for (const k of ['chapter', 'subject', 'subjects', 'plan', 'path', 'space']) void qc.invalidateQueries({ queryKey: [k] });
    }
  });

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [id]);

  /* Un lien « fiche#section » (depuis la page Labos, par exemple) ouvre la fiche sur le bon bloc. */
  const loaded = !!q.data;
  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (!loaded || !hash) return;
    const t = window.setTimeout(() => document.getElementById(hash)?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [loaded, id]);

  if (q.isLoading) return <div className="page page--reader"><Spinner /></div>;
  if (q.error || !q.data) return <div className="page page--reader"><ErrorNote error={q.error} /></div>;
  const { chapter: ch, status } = q.data;
  const subject = subjects.data?.find((s) => s.id === ch.subject);
  if (!subject) return <div className="page page--reader"><Spinner /></div>;

  return (
    <div className="page page--reader subj" style={subjStyle(subject.color)}>
      <header className="page__head">
        <div>
          {/* Les TD et TP s'ouvrent comme une fiche ; un CM garde sa page de cours habituelle. */}
          {ch.kind !== 'cours' && (
            <p className="fiche-kind">
              <span className="fiche-kind__code mono">{ch.label}</span>
              <span className="fiche-kind__what"><Icon name="exercise" />{KIND_LABEL[ch.kind]}</span>
              {ch.part && <span className="fiche-kind__part">{ch.part}</span>}
            </p>
          )}
          <h1><span className="title-swatch" aria-hidden />{ch.title}</h1>
          <p className="page__lede">{ch.kind !== 'cours' && ch.abstract ? <Mi>{ch.abstract}</Mi> : ch.part}</p>
          <p className="faint ai-note"><Icon name="sparkle" /> Chaque bloc dit qui l’a écrit. <Link to="/a-propos">Comment le lire</Link></p>
        </div>
        <div className="page__actions">
          {ch.questionCount > 0 && <Link className="btn" to={`/quiz?subject=${subject.id}&chapter=${ch.id}`}><Icon name="check" />QCM</Link>}
          <button className={`btn${status === 'done' ? ' btn--done' : ''}`} onClick={() => progress.mutate(status === 'done' ? 'todo' : 'done')} aria-pressed={status === 'done'}>
            <Icon name="check" />{status === 'done' ? 'Chapitre vu' : 'Marquer comme vu'}
          </button>
        </div>
      </header>

      {ch.horsDs && <Notice tone="amber" title="Hors programme du DS">{ch.horsDs}</Notice>}

      {/* Une fiche sans texte (un sujet de TD, par exemple) montre directement ses exercices. */}
      {!ch.sections.length && !ch.videos.length && ch.exercises.length > 0
        ? <Exercises chapter={ch} />
        : <Fiche chapter={ch} subjectId={subject.id} code={subject.code} />}
      {/* Sous le texte, les exercices de la fiche. Fiche d'exo type tirée des annales : ce sont les vrais exercices,
          à faire avec le sujet d'origine à côté. */}
      {(ch.sections.length > 0 || ch.videos.length > 0) && ch.exercises.length > 0 && (
        <section className="annale-exos" aria-labelledby="annale-exos">
          {ch.label === 'Annales' ? (
            <>
              <h2 id="annale-exos"><Icon name="exam" /> Les {ch.exercises.length} exercices des annales</h2>
              <p className="muted">Chacun s’ouvre avec le sujet d’origine en PDF sur le côté ; le corrigé reste caché tant que tu ne le demandes pas.</p>
            </>
          ) : (
            <h2 id="annale-exos"><Icon name="exercise" /> Pour t’entraîner</h2>
          )}
          <Exercises chapter={ch} />
        </section>
      )}
    </div>
  );
}

const TOC_STORE = 'rv_toc_open';

/** Le sommaire est-il déplié ? Choix retenu sur cet appareil ; replié, il ne laisse qu'un bouton et la fiche prend la largeur. */
function useTocOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(TOC_STORE) !== '0'; } catch { return true; }
  });
  const set = (v: boolean): void => {
    setOpen(v);
    try { localStorage.setItem(TOC_STORE, v ? '1' : '0'); } catch { /* sans stockage, le choix ne dure que sur cette page */ }
  };
  return [open, set];
}

function Fiche({ chapter: ch, subjectId, code }: { chapter: ChapterFull['chapter']; subjectId: string; code: string }) {
  const [tocOpen, setTocOpen] = useTocOpen();
  if (!ch.sections.length && !ch.videos.length) return <Empty title="Pas de fiche pour ce chapitre">Rien à lire ici pour l’instant.</Empty>;
  return (
    <div className="reader" data-toc={tocOpen ? 'open' : 'closed'}>
      {!tocOpen ? (
        <aside className="reader__toc reader__toc--closed" aria-label="Sommaire">
          <button type="button" className="reader__toc-toggle" onClick={() => setTocOpen(true)} aria-expanded={false} aria-label="Afficher le sommaire" title="Afficher le sommaire">
            <Icon name="plan" />
          </button>
        </aside>
      ) : (
      <aside className="reader__toc" aria-label="Sommaire">
        <div className="reader__toc-head">
          <strong className="reader__toc-title">Dans ce chapitre</strong>
          <button type="button" className="reader__toc-toggle" onClick={() => setTocOpen(false)} aria-expanded aria-label="Replier le sommaire sur le côté" title="Replier le sommaire pour gagner de la place">
            <Icon name="chevronLeft" />
          </button>
        </div>
        <ol>
          {ch.sections.map((s) => (
            <li key={s.id} data-kind={s.kind}>
              <a href={`#${s.id}`}><Mi>{s.title}</Mi></a>
              {/```lab/.test(s.body) && <span className="toc-lab" title="Contient un labo interactif"><Icon name="flask" /></span>}
            </li>
          ))}
        </ol>
        {ch.kind !== 'cours' && ch.formulas.length > 0 && (
          <>
            <strong className="reader__toc-title">Formules</strong>
            <ul className="reader__objectives">{ch.formulas.map((f) => <li key={f.id}><a href={`#${f.id}`}><Mi>{f.title}</Mi></a></li>)}</ul>
          </>
        )}
        {ch.objectives.length > 0 && (
          <>
            <strong className="reader__toc-title">À savoir faire</strong>
            <ul className="reader__objectives">{ch.objectives.map((o, i) => <li key={i}><Markdown className="md--toc">{o}</Markdown></li>)}</ul>
          </>
        )}
      </aside>
      )}
      <div className="reader__body">
        {ch.kind !== 'cours' && <Recap chapter={ch} code={code} />}
        {ch.sections.map((s) => {
          const k = KIND[s.kind];
          return (
            <article key={s.id} id={s.id} className={`block block--${s.kind}`}>
              <header className="block__head">
                <span className="block__kind"><Icon name={k.icon} />{k.label}</span>
                <h2><Mi>{s.title}</Mi></h2>
              </header>
              <Markdown>{s.body}</Markdown>
              <footer className="block__foot">
                <OriginBadge origin={s.origin} />
                {s.src.map((r, i) => <SourceChip key={i} subjectId={subjectId} code={code} src={r} origin={originLabel[s.origin]} />)}
                <ReportButton itemType="section" itemId={`${ch.id}#${s.id}`} />
              </footer>
            </article>
          );
        })}
        {ch.videos.length > 0 && <Videos videos={ch.videos} />}
        <footer className="faint">
          <p>Contenu de cette fiche : {ch.licence}.</p>
          {ch.credits.length > 0 && (
            <ul>
              {ch.credits.map((c) => (
                <li key={c.url}><a href={c.url} target="_blank" rel="noreferrer">{c.title}</a>, {c.author} ({c.licence})</li>
              ))}
            </ul>
          )}
        </footer>
      </div>
    </div>
  );
}

/**
 * L'espace « fiche de TD / de TP » : ce qu'il faut savoir par cœur, en tête de lecture.
 *
 * Rien n'est recopié : les points clés, les formules, les méthodes et les pièges sont
 * repris tels quels des sections de la fiche — la fiche reste la source unique, le récap
 * ne fait que rassembler ce qu'on doit pouvoir réciter. Deux boutons le rendent portable :
 * le récap seul en Markdown, ou la fiche entière (QCM et exercices compris) pour une IA.
 */
function Recap({ chapter: ch, code }: { chapter: ChapterFull['chapter']; code: string }) {
  const [flash, setFlash] = useState('');
  const methodes = ch.sections.filter((s) => s.kind === 'methode');
  const pieges = ch.sections.filter((s) => s.kind === 'piege');
  if (!ch.objectives.length && !ch.formulas.length && !methodes.length && !pieges.length) return null;

  const announce = (text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash((cur) => (cur === text ? '' : cur)), 6000);
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      announce(`Copié : ${what} (${Math.round(text.length / 100) / 10} k signes).`);
    } catch {
      announce('Copie refusée par le navigateur : sélectionne le texte à la main.');
    }
  };

  /** Le récap seul, en Markdown : de quoi le coller dans un message, un carnet ou une IA. */
  const recapMarkdown = (): string => {
    const parts = [`# Récap — ${code} ${ch.label} · ${ch.title}`, ''];
    if (ch.objectives.length) parts.push('## Points clés à maîtriser', '', ...ch.objectives.map((o, i) => `${i + 1}. ${o}`), '');
    const add = (title: string, list: Section[]) => {
      if (list.length) parts.push(`## ${title}`, '', ...list.flatMap((s) => [`**${s.title}**`, '', s.body.trim(), '']));
    };
    add('Formules à connaître par cœur', ch.sections.filter((s) => s.kind === 'formule'));
    add('Méthodes', methodes);
    add('Pièges', pieges);
    return parts.join('\n');
  };

  /** La fiche entière telle que la voit un assistant : même texte que l'export /api/ai/pack. */
  const copyFiche = async () => {
    try {
      const res = await fetch(`/api/ai/pack?scope=chapter&include=tout&id=${encodeURIComponent(ch.id)}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      await copy(await res.text(), 'Fiche complète');
    } catch {
      announce('Copie impossible : passe par la page « Connecter une IA ».');
    }
  };

  return (
    <div className="recap">
      <div className="recap__head">
        <h2 className="recap__title"><Icon name="check" />{ch.kind === 'tp' ? 'Fiche de TP' : 'Fiche de TD'} — à connaître par cœur</h2>
        <div className="recap__actions">
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => void copy(recapMarkdown(), 'Récap')}><Icon name="file" />Copier le récap</button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => void copyFiche()}><Icon name="sparkle" />Donner la fiche à une IA</button>
        </div>
        {flash && <p className="recap__flash" role="status">{flash}</p>}
      </div>

      {ch.objectives.length > 0 && (
        <section className="keys" aria-labelledby="keys-title">
          <h2 id="keys-title" className="keys__title"><Icon name="check" />Points clés à maîtriser</h2>
          <ul className="keys__list">
            {ch.objectives.map((o, i) => (
              <li key={i}><span className="keys__n mono" aria-hidden>{i + 1}</span><Markdown>{o}</Markdown></li>
            ))}
          </ul>
        </section>
      )}

      {ch.formulas.length > 0 && (
        <section className="formulas" aria-labelledby="formulas-title">
          <h2 id="formulas-title" className="formulas__title"><Icon name="plot" />Formules à connaître par cœur</h2>
          <ul className="formulas__list">
            {ch.formulas.map((f) => (
              <li key={f.id}>
                <a className="formulas__name" href={`#${f.id}`}><Icon name="chevronRight" /><Mi>{f.title}</Mi></a>
                {/* Le serveur a déjà réduit le corps à la formule elle-même (voir /api/chapters/:id). */}
                <div className="formulas__body"><Markdown>{f.body}</Markdown></div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(methodes.length > 0 || pieges.length > 0) && (
        <section className="recap__facts" aria-labelledby="facts-title">
          <h2 id="facts-title" className="recap__facts-title"><Icon name="lightbulb" />Méthodes et pièges</h2>
          <div className="recap__cols">
            <RecapColumn title="Méthodes à appliquer" icon="check" list={methodes} tone="methode" />
            <RecapColumn title="Pièges à éviter" icon="errors" list={pieges} tone="piege" />
          </div>
        </section>
      )}
    </div>
  );
}

/** Une colonne de récap : le titre de la section, sa première phrase, et le lien vers le détail. */
function RecapColumn({ title, icon, list, tone }: { title: string; icon: IconName; list: Section[]; tone: 'methode' | 'piege' }) {
  if (!list.length) return null;
  return (
    <div className={`recap__col recap__col--${tone}`}>
      <h3 className="recap__col-title"><Icon name={icon} />{title}</h3>
      <ul className="recap__col-list">
        {list.map((s) => (
          <li key={s.id}>
            <a className="recap__col-link" href={`#${s.id}`}><Mi>{s.title}</Mi></a>
            <div className="recap__col-body"><Markdown>{firstBlock(s.body)}</Markdown></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Le premier bloc d'un corps de section : pour une formule, c'est la formule elle-même. */
const firstBlock = (body: string): string => {
  const blocks = body.trim().split(/\n\s*\n/);
  const first = (blocks[0] ?? body).trim();
  // « Trois confusions classiques : » annonce la suite : on garde le bloc qui la contient.
  return first.endsWith(':') && blocks[1] ? `${first}\n\n${blocks[1].trim()}` : first;
};

function Exercises({ chapter: ch }: { chapter: ChapterFull['chapter'] }) {
  if (!ch.exercises.length) return <Empty title="Pas d’exercice pour ce chapitre" />;
  const GRADE = ['Pas su', 'Difficile', 'Bien', 'Facile'];
  return (
    <ul className="exo-list sheet">
      {ch.exercises.map((x) => (
        <li key={x.id}>
          <Link to={`/exercices/${x.id}`} className="exo-row">
            <span className="exo-row__title"><strong><Mi>{x.title}</Mi></strong></span>
            <span className="faint mono">{x.minutes} min</span>
            <span className="difficulty" title={`Difficulté ${x.difficulty} sur 3`} aria-label={`Difficulté ${x.difficulty} sur 3`}>
              {[1, 2, 3].map((n) => <i key={n} className={n <= x.difficulty ? 'on' : ''} />)}
            </span>
            <TrustBadge trust={x.trust} />
            <span className="exo-row__last">{x.lastGrade === null ? <span className="faint">jamais fait</span> : <span className={`grade grade--${x.lastGrade}`}>{GRADE[x.lastGrade]}</span>}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
