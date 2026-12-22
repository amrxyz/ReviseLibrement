import { Fragment } from 'react';
import { Mi } from '../components/Markdown';
import { Link, Navigate, Outlet, useLocation, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import type { PaperSummary, SpaceExercise, SpaceFile, SpacePdf, SpaceResponse, SpaceRevision, SubjectDetail } from '../api';
import { useErrors, useLabs, usePapers, useSubject, useSubjects, useSubjectSpace } from '../hooks';
import { pct, subjStyle } from '../lib';
import { Icon, type IconName } from '../components/Icon';
import { AskAi } from '../components/AskAi';
import { SubjectTabs, useActiveTab, useRouteSubjectId, useTabCounts } from '../components/SubjectBar';
import { useSourcePanel } from '../components/SourcePanel';
import { CorrectionBadge, Empty, ErrorNote, ExamChip, HorsDsBadge, Notice, Ruler, Spinner } from '../components/ui';
import { TrainingPage } from './Training';
import { PaperCard } from './Exams';

/**
 * L'espace d'une matière : tout ce qui concerne un enseignement se trouve ici, rangé comme on le cherche.
 *
 *   Aperçu · CM (le cours du prof et sa fiche résumé) · TD (le sujet du prof et ses exercices)
 *   · Annales · Exos supp (exercices en plus rattachés au TD, QCM, examens blancs)
 *
 * Les pages de contenu (une fiche, un exercice, un sujet d'examen) gardent leur adresse d'origine mais s'affichent
 * sous une barre compacte qui rappelle dans quelle matière on se trouve et permet de passer d'un onglet à l'autre.
 */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const fmt = (n: number) => (Math.round(n * 100) / 100).toString().replace('.', ',');

/** Ce que contient chaque onglet, pour les pastilles et l'aperçu. */
function useSpaceFigures(subjectId: string | undefined, space: SpaceResponse | undefined) {
  const papers = usePapers();
  const mine = (papers.data ?? []).filter((p) => p.subjectId === subjectId);
  const blancs = mine.filter((p) => p.kind !== 'annale');
  const annales = mine.filter((p) => p.kind === 'annale');
  const extras = (space?.extras ?? []).reduce((n, g) => n + g.exercises.length, 0);
  return { blancs, annales, extras };
}

/* ───────────── L'enveloppe de la matière : un seul en-tête, qui ne bouge jamais ───────────── */

/**
 * Tout ce qui touche à une matière — ses onglets comme les pages de contenu (fiche, exercice, sujet, QCM) — s'affiche
 * dans cette enveloppe : le fil d'Ariane, le titre, la maîtrise et les onglets restent exactement au même endroit,
 * seul le contenu dessous change. Sans matière reconnue (QCM chronométré non filtré, par exemple), la page s'affiche telle quelle.
 */
export function SubjectShell() {
  const subjectId = useRouteSubjectId();
  const q = useSubject(subjectId);
  const counts = useTabCounts(subjectId);
  const active = useActiveTab(subjectId);
  const here = useLocation().pathname;
  // Matière introuvable (hors connexion sans téléchargement, serveur en panne) : les onglets ont besoin de ses données, on l'explique
  // au lieu de laisser un écran blanc. Les pages de contenu (fiche, exercice…) se lisent sans l'enveloppe.
  if (subjectId && q.error && here.startsWith('/matieres/')) {
    if ((q.error as { status?: number }).status === 404) {
      return <div className="page page--narrow"><ErrorNote error={q.error} /></div>;
    }
    return (
      <div className="page page--narrow">
        <Notice tone="amber" icon="cloudOff" title="Cette matière n'est pas disponible pour l'instant">
          Le serveur est injoignable et elle n'a pas été téléchargée sur cet appareil. <Link to="/hors-ligne">Choisir les matières à télécharger</Link> (avec une connexion), ou réessaie plus tard.
        </Notice>
      </div>
    );
  }
  if (!subjectId || q.error) return <Outlet />;
  if (q.isLoading || !q.data) return <div className="page"><Spinner /></div>;
  const { subject: s, stats, exam } = q.data;

  return (
    <div className="page subj shub" style={subjStyle(s.color)}>
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link to="/matieres">Matières</Link><Icon name="chevronRight" /><Link to={`/matieres/${s.id}`}>{s.short}</Link>
      </nav>
      <header className="shub__head">
        <div className="shub__id">
          <h1><span className="title-swatch" aria-hidden />{s.name}</h1>
          <p className="meta-line">
            <span>coef. <span className="mono">{s.coef}</span></span>
            {s.threshold !== null && <span>note seuil <span className="mono">{s.threshold}/20</span></span>}
            <ExamChip exam={exam} control={s.control} />
          </p>
        </div>
        {stats.counts.chapters > 0 && (
          <div className="shub__mastery" aria-label={`Maîtrise globale ${pct(stats.readiness)}`} title={stats.masteryBasis === 'examens' ? 'La part des exercices d’examen de l’onglet Réviser que tu as validés' : 'La part des exercices de TD et de TP du prof que tu as validés'}>
            <span className="shub__mastery-n mono">{pct(stats.readiness)}</span>
            <span className="shub__mastery-l">maîtrise globale</span>
            <Ruler value={stats.readiness} label="Maîtrise globale" />
            {stats.tdTotal !== undefined && (
              <span className="shub__mastery-d">{stats.tdTotal > 0 ? `${stats.tdDone} sur ${stats.tdTotal} exercices ${stats.masteryBasis === 'examens' ? 'd’examen' : 'de devoir'} validés` : 'Pas encore de devoir validé'}</span>
            )}
          </div>
        )}
      </header>
      <div className="shub__row">
        <SubjectTabs subjectId={s.id} active={active} counts={counts} />
        <AskAi subjectId={s.id} />
      </div>
      <Outlet context={q.data} />
    </div>
  );
}

/* ───────────── Onglet : Aperçu ───────────── */

/** L'accès au « Spécial examen », pour les matières qui en ont un. */
function SpecialExamCard({ subjectId, count }: { subjectId: string; count: number }) {
  if (!count) return null;
  return (
    <Link to={`/special-examen/${subjectId}`} className="shub__next">
      <span className="shub__next-icon"><Icon name="clock" /></span>
      <span className="shub__next-text">
        <span className="shub__next-kicker">Avant le DS</span>
        <strong>Spécial examen</strong>
        <span className="muted">Les sujets des années passées : exercices pas à pas et {count} questions éclair sur les formules</span>
      </span>
      <Icon name="arrowRight" />
    </Link>
  );
}

export function SubjectOverview() {
  const data = useOutletContext<SubjectDetail>();
  const { subject: s, stats, chapters, sources } = data;
  const space = useSubjectSpace(s.id);
  const { blancs, annales, extras } = useSpaceFigures(s.id, space.data);
  const labs = useLabs();
  const errors = useErrors();
  const myLabs = (labs.data ?? []).filter((l) => l.subject === s.id);
  const myErrors = (errors.data ?? []).filter((e) => e.subjectId === s.id);
  const cours = chapters.filter((c) => c.kind === 'cours');
  const nextChapter = cours.find((c) => c.status !== 'done') ?? chapters.find((c) => c.status !== 'done');
  const hasContent = chapters.length > 0;

  const cm = space.data?.cm ?? [];
  const td = space.data?.td ?? [];
  // Comme la maîtrise : la fiche finale de révision n'est pas un TD.
  const graded = td.filter((t) => t.label !== 'Fiche finale');
  const tdExos = graded.reduce((n, t) => n + t.exercises.length, 0);
  const tdDone = graded.reduce((n, t) => n + t.done, 0);
  const cmDone = cm.filter((c) => c.state === 'done').length;
  const exams = examExercises(space.data?.revision ?? []);
  const examsDone = exams.filter((x) => x.done).length;
  const bestBlanc = blancs.reduce<number | null>((m, p) => (p.best !== null && (m === null || p.best > m) ? p.best : m), null);
  const qcm = space.data?.qcm.reduce((n, q) => n + q.total, 0) ?? 0;

  /** La seule chose à faire maintenant : ce qui revient, sinon la prochaine fiche, sinon un examen. */
  const next: { label: string; hint: string; to: string; icon: IconName } | null =
    stats.due > 0
      ? { label: `Refaire ${plural(stats.due, 'exercice')}`, hint: 'Ils reviennent aujourd’hui : c’est ce qui fixe le mieux.', to: `/matieres/${s.id}/exos?etat=refaire`, icon: 'refresh' }
      : nextChapter
        ? { label: `${nextChapter.status === 'reading' ? 'Reprendre' : 'Commencer'} : ${nextChapter.label} — ${nextChapter.title}`, hint: nextChapter.abstract && !nextChapter.abstract.includes('$') ? nextChapter.abstract : 'La prochaine fiche à lire.', to: `/chapitres/${nextChapter.id}`, icon: 'book' }
        : blancs.length > 0
          ? { label: 'Passer un examen blanc', hint: 'Tout est vu : teste-toi dans les conditions de l’examen.', to: `/matieres/${s.id}/exos`, icon: 'exam' }
          : null;

  return (
    <>
      {!hasContent && (
        <Notice tone="amber" title="Pas encore de fiche pour cette matière">
          {annales.length > 0
            ? 'Les annales sont disponibles dans l’onglet Annales ; les fiches de cours arriveront avec les supports.'
            : sources.length > 0
              ? `${plural(sources.length, 'support')} PDF ${sources.length > 1 ? 'sont reçus' : 'est reçu'} : tu peux les ouvrir dans l’onglet CM ou TD. Les fiches et exercices arrivent ensuite.`
              : s.hasSourceDir
                ? 'Le dossier de la matière existe mais ne contient aucun PDF exploitable.'
                : 'Aucun support n’a été déposé pour cette matière. Dès qu’un cours arrive, il apparaîtra ici.'}
        </Notice>
      )}

      <SpecialExamCard subjectId={s.id} count={data.express ?? 0} />

      {next && (
        <Link to={next.to} className="shub__next">
          <span className="shub__next-icon"><Icon name={next.icon} /></span>
          <span className="shub__next-text">
            <span className="shub__next-kicker">À faire maintenant</span>
            <strong>{next.label}</strong>
            <span className="muted">{next.hint}</span>
          </span>
          <Icon name="arrowRight" />
        </Link>
      )}

      <div className="shub__pillars">
        <Pillar
          to={`/matieres/${s.id}/cm`}
          icon="book"
          title="Cours"
          lines={cm.length ? [plural(cm.length, 'cours', 'cours'), `${cmDone} sur ${cm.length} terminés`, 'Fiche résumé de chaque chapitre'] : ['Cours et supports PDF']}
          value={cm.length ? cmDone / cm.length : null}
        />
        <Pillar
          to={`/matieres/${s.id}/td`}
          icon="exercise"
          title="TD"
          lines={td.length ? [plural(td.length, 'TD ou TP', 'TD et TP'), `${tdDone} sur ${tdExos} exercices faits`] : ['Sujets des TD et TP']}
          value={tdExos ? tdDone / tdExos : null}
        />
        <Pillar
          to={`/matieres/${s.id}/annales`}
          icon="exam"
          title="Annales"
          lines={annales.length ? [plural(annales.length, 'sujet'), 'Avec leur correction'] : ['Pas encore d’annale']}
          value={null}
        />
        <Pillar
          to={`/matieres/${s.id}/exos`}
          icon="lightbulb"
          title="Exos supp"
          lines={extras + qcm + blancs.length > 0
            ? [plural(extras, 'exercice') + ' en plus', `${qcm} QCM`, bestBlanc !== null ? `meilleure note ${fmt(bestBlanc)}/20` : plural(blancs.length, 'examen blanc', 'examens blancs')]
            : ['Pas encore d’exercice en plus']}
          value={bestBlanc !== null ? bestBlanc / 20 : null}
        />
        {!!space.data?.revision?.length && (
          <Pillar
            to={`/matieres/${s.id}/reviser`}
            icon="flag"
            title="Réviser"
            lines={[plural(space.data.revision.length, 'notion'), `${examsDone} sur ${exams.length} exercices d’examen validés`, 'Méthode, fiche PDF, vidéos']}
            value={exams.length ? examsDone / exams.length : null}
          />
        )}
      </div>

      {s.topics.length > 0 && (
        <section className="sheet" aria-labelledby="programme">
          <div className="sheet__head">
            <h2 id="programme">Au programme</h2>
            <span className="muted">{s.topics.filter((t) => chapters.some((c) => c.title === t)).length} sur {s.topics.length} chapitres écrits</span>
          </div>
          <ul>
            {s.topics.map((t) => {
              const ch = chapters.find((c) => c.title === t);
              return <li key={t}>{ch ? <Link to={`/chapitres/${ch.id}`}>{t}</Link> : <span className="faint">{t} — à écrire</span>}</li>;
            })}
          </ul>
        </section>
      )}

      {(myErrors.length > 0 || myLabs.length > 0) && (
        <section className="sheet" aria-labelledby="plus">
          <div className="sheet__head"><h2 id="plus">Pour aller plus loin</h2></div>
          <ul className="shub__extras">
            {myErrors.length > 0 && (
              <li><Link to={`/quiz?subject=${s.id}&n=15`} className="shub__extra"><Icon name="errors" /><span><strong>{plural(myErrors.length, 'erreur')} à reprendre</strong><span className="muted">QCM et exercices ratés, pas encore rattrapés</span></span></Link></li>
            )}
            {myLabs.map((l) => (
              <li key={l.id}><Link to={`/labos/${l.id}`} className="shub__extra"><Icon name="flask" /><span><strong>{l.title}</strong><span className="muted">Labo interactif · {l.concept}</span></span></Link></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Pillar({ to, icon, title, lines, value }: { to: string; icon: IconName; title: string; lines: string[]; value: number | null }) {
  return (
    <Link to={to} className="shub__pillar">
      <span className="shub__pillar-head"><Icon name={icon} /><strong>{title}</strong><Icon name="arrowRight" /></span>
      <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <Ruler value={value} label={`Avancement ${title}`} />
    </Link>
  );
}

/* ───────────── Pièces communes : bouton PDF, état, liste de fichiers ───────────── */

const STATE: Record<'done' | 'doing' | 'todo', { label: string; cls: string }> = {
  done: { label: 'Terminé', cls: 'space-state--done' },
  doing: { label: 'En cours', cls: 'space-state--doing' },
  todo: { label: 'À faire', cls: 'space-state--todo' }
};

function StateChip({ state }: { state: 'done' | 'doing' | 'todo' }) {
  return <span className={`space-state ${STATE[state].cls}`}>{state === 'done' && <Icon name="check" />}{STATE[state].label}</span>;
}

/** Ouvre le PDF d'origine dans le panneau latéral, à la page voulue. */
function PdfButton({ subject, pdf, label, primary }: { subject: SubjectDetail['subject']; pdf: SpacePdf; label: string; primary?: boolean }) {
  const { open } = useSourcePanel();
  return (
    <button type="button" className={`btn btn--sm${primary ? ' btn--primary' : ''}`} onClick={() => open(subject.id, subject.code, { file: pdf.file, page: pdf.page })} title={`Ouvrir ${pdf.file}`}>
      <Icon name="file" /> {label}
    </button>
  );
}

const KIND: Record<SpaceFile['kind'], { label: string; icon: IconName }> = {
  cours: { label: 'Cours', icon: 'book' },
  td: { label: 'TD', icon: 'exercise' },
  tp: { label: 'TP', icon: 'flask' },
  annale: { label: 'Annale', icon: 'exam' },
  guide: { label: 'Guide', icon: 'lightbulb' },
  corrige: { label: 'Corrigé', icon: 'check' },
  autre: { label: 'Support', icon: 'file' }
};

/** Les PDF que personne ne montre ailleurs : rien ne se perd, tout reste à un clic. */
function FileList({ subject, title, files }: { subject: SubjectDetail['subject']; title: string; files: SpaceFile[] }) {
  const { open } = useSourcePanel();
  if (files.length === 0) return null;
  return (
    <section className="supports__group" aria-label={title}>
      <header className="supports__ghead">
        <h2>{title}</h2>
        <span className="muted"><span className="mono">{files.length}</span> fichier{files.length > 1 ? 's' : ''}</span>
      </header>
      <ul className="supports__list">
        {files.map((f) => {
          const k = KIND[f.kind];
          return (
            <li key={f.path}>
              <button type="button" className={`src-row src-row--${f.kind}`} onClick={() => open(subject.id, subject.code, { file: f.path, page: 1 })} title={`Ouvrir ${f.path}`}>
                <span className="src-row__icon"><Icon name={k.icon} /></span>
                <span className="src-row__main">
                  <span className="src-row__title">{f.title}</span>
                  <span className="src-row__meta"><span className="src-row__kind">{k.label}</span><span>{plural(f.pages, 'page')}</span></span>
                </span>
                <span className="src-row__open">Ouvrir <Icon name="arrowRight" /></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SpaceLoading({ q }: { q: { isLoading: boolean; error: unknown; data?: unknown } }) {
  if (q.isLoading) return <Spinner />;
  return <ErrorNote error={q.error} />;
}

/* ───────────── Onglet : CM ───────────── */

export function SubjectCm() {
  const { subject: s } = useOutletContext<SubjectDetail>();
  const q = useSubjectSpace(s.id);
  if (!q.data) return <SpaceLoading q={q} />;
  const { cm, files } = q.data;
  const loose = [...files.cm];
  if (cm.length === 0 && loose.length === 0) {
    return <Empty title="Pas encore de cours pour cette matière">Dès qu’un cours est déposé, il apparaît ici avec sa fiche résumé.</Empty>;
  }
  return (
    <div className="space">
      {cm.map((c) => (
        <article key={c.id} className="space-card" data-state={c.state}>
          <header className="space-card__head">
            <span className="space-card__tag mono">{c.label}</span>
            <h2>{c.title}</h2>
            {c.chapters.every((ch) => ch.horsDs) && <HorsDsBadge />}
            <StateChip state={c.state} />
          </header>
          {c.pdfs.length > 0 && (
            <div className="space-card__actions">
              {c.pdfs.map((p, i) => <PdfButton key={p.file} subject={s} pdf={p} primary={i === 0} label={c.pdfs.length > 1 ? p.title : 'Ouvrir le cours'} />)}
            </div>
          )}
          <ul className="space-rows">
            {c.chapters.map((ch) => (
              <li key={ch.id}>
                <Link to={`/chapitres/${ch.id}`} className="space-row">
                  <span className={`space-row__mark${ch.read ? ' is-done' : ''}`}>{ch.read && <Icon name="check" />}</span>
                  <span className="space-row__main">
                    <strong>{c.chapters.length > 1 ? ch.title : 'Fiche résumé'}</strong>
                    <small>{c.chapters.length > 1 ? 'Fiche résumé · ' : `${ch.title} · `}{ch.minutes} min{ch.formulas > 0 ? ` · ${plural(ch.formulas, 'formule')}` : ''}</small>
                  </span>
                  <Icon name="arrowRight" />
                </Link>
              </li>
            ))}
          </ul>
        </article>
      ))}
      <FileList subject={s} title={cm.length ? 'Autres supports' : 'Supports du cours'} files={loose} />
    </div>
  );
}

/* ───────────── Onglet : TD ───────────── */

function ExoRow({ x, tag, pdfSubject }: { x: SpaceExercise; tag?: string; pdfSubject?: SubjectDetail['subject'] }) {
  const { open } = useSourcePanel();
  const pdf = pdfSubject && x.pdf ? x.pdf : null;
  const link = (
    <Link to={`/exercices/${x.id}`} className="space-row">
      <span className={`space-row__mark${x.done ? ' is-done' : ''}`}>{x.done && <Icon name="check" />}</span>
      <span className="space-row__main">
        <strong><Mi>{x.title}</Mi></strong>
        <small>{x.minutes} min · {'●'.repeat(x.difficulty)}{tag ? ` · ${tag}` : ''}</small>
        {x.horsProgramme && <small className="space-row__out"><b>Hors CM :</b> {x.horsProgramme}</small>}
      </span>
      {tag && x.horsDs && <HorsDsBadge />}
      {x.teacherSolution && <span className="badge badge--ok" title="Corrigé fourni par l’enseignant">corrigé prof</span>}
      {x.hasHelp && <span className="badge badge--kind" title="Où est le cours ? disponible">aide cours</span>}
    </Link>
  );
  if (!pdf) return <li>{link}</li>;
  return (
    <li className="space-row-wrap">
      {link}
      <button
        type="button"
        className="btn btn--sm space-row__pdf"
        onClick={() => open(pdfSubject!.id, pdfSubject!.code, { file: pdf.file, page: pdf.page })}
        title={`Ouvrir le PDF à droite (${pdf.title}, p. ${pdf.page})`}
        aria-label={`Ouvrir le PDF de ${x.title} (page ${pdf.page})`}
      >
        <Icon name="file" />
        <span>PDF <span className="faint mono">p.{pdf.page}</span></span>
      </button>
    </li>
  );
}

export function SubjectTd() {
  const { subject: s } = useOutletContext<SubjectDetail>();
  const q = useSubjectSpace(s.id);
  if (!q.data) return <SpaceLoading q={q} />;
  const { td, files } = q.data;
  if (td.length === 0 && files.td.length === 0) {
    return <Empty title="Pas encore de TD pour cette matière">Les sujets de TD et de TP apparaissent ici, avec leurs exercices.</Empty>;
  }
  const firstOpen = td.find((t) => t.state !== 'done')?.id;
  return (
    <div className="space">
      {td.map((t, i) => (
        <Fragment key={t.id}>
        {t.chapter && t.chapter !== td[i - 1]?.chapter && <h2 className="space-chapter">{t.chapter}</h2>}
        <article className="space-card" data-state={t.state}>
          <header className="space-card__head">
            <span className="space-card__tag mono">{t.label}</span>
            <h2>{t.title}</h2>
            {t.horsDs && <HorsDsBadge />}
            {t.exercises.length > 0 ? <span className="space-card__count mono">{t.done}/{t.exercises.length}</span> : <StateChip state={t.state} />}
          </header>
          <div className="space-card__actions">
            {t.pdfs.map((p, i) => <PdfButton key={p.file} subject={s} pdf={p} primary={i === 0} label={t.pdfs.length > 1 ? p.title : `Sujet du ${t.kind === 'tp' ? 'TP' : 'TD'}`} />)}
            {(t.corrections ?? []).map((p, i, all) => <PdfButton key={p.file} subject={s} pdf={p} label={all.length > 1 ? `Corrigé du prof : ${p.title}` : 'Corrigé du prof (PDF)'} />)}
            <Link to={`/chapitres/${t.id}`} className="btn btn--sm"><Icon name="book" /> Fiche du {t.kind === 'tp' ? 'TP' : 'TD'}</Link>
          </div>
          {t.exercises.length > 0 && (
            <details className="space-fold" open={t.id === firstOpen}>
              <summary>{plural(t.exercises.length, 'exercice')} {t.label === 'Fiche finale' ? 'pour s’entraîner' : 'du prof'}<Icon name="chevronDown" /></summary>
              <ul className="space-rows">{t.exercises.map((x) => <ExoRow key={x.id} x={x} />)}</ul>
            </details>
          )}
        </article>
        </Fragment>
      ))}
      <FileList subject={s} title={td.length ? 'Autres sujets' : 'Sujets de TD et TP'} files={files.td} />
    </div>
  );
}

/* ───────────── Onglet : Réviser ───────────── */

/** Les exercices d'examen de toutes les notions, chacun une fois (comme dans le pourcentage de la matière). */
function examExercises(list: SpaceRevision[]): SpaceExercise[] {
  return [...new Map(list.flatMap((r) => r.exams ?? []).map((x) => [x.id, x])).values()];
}

/**
 * « Réviser » : une carte par notion qui retombe aux examens, avec sa fiche PDF, sa méthode et, comme dans l'onglet TD,
 * la liste cochée des exercices d'examen qui l'interrogent. Ce sont eux qui font le pourcentage de la matière.
 */
export function SubjectRevision() {
  const { subject: s } = useOutletContext<SubjectDetail>();
  const q = useSubjectSpace(s.id);
  if (!q.data) return <SpaceLoading q={q} />;
  const list = q.data.revision ?? [];
  if (list.length === 0) return <Empty title="Pas encore de fiche de révision">Les notions qui reviennent aux examens arrivent ici avec leur méthode et leurs exercices.</Empty>;
  const all = examExercises(list);
  const firstOpen = list.find((r) => r.exams?.some((x) => !x.done))?.id;
  return (
    <div className="space">
      <p className="muted space-intro">
        Une carte par notion qui retombe aux DS, avec <strong>la fiche PDF</strong>, <strong>la méthode</strong> et <strong>les exercices d’examen qui l’interrogent</strong>.
        Ton pourcentage ne compte que ces exercices : <strong>{all.filter((x) => x.done).length} sur {all.length} validés</strong>.
        Pour en valider un, fais-le, ouvre la solution puis note-toi « Réussi ». Rangé sous deux notions, il ne compte qu’une fois.
      </p>
      {list.map((r, i) => {
        const exams = r.exams ?? [];
        const support = r.support ?? [];
        const done = exams.filter((x) => x.done).length;
        const state = exams.length > 0 && done === exams.length ? 'done' : exams.some((x) => x.attempts > 0) ? 'doing' : 'todo';
        return (
          <article key={r.id} className="space-card" data-state={state}>
            <header className="space-card__head">
              <span className="space-card__tag mono">{i + 1}</span>
              <h2>{r.title}</h2>
              {exams.length > 0 && <span className="space-card__count mono" title="Exercices d’examen validés">{done}/{exams.length}</span>}
            </header>
            {r.abstract && <p className="muted space-card__abstract">{r.abstract}</p>}
            <div className="space-card__actions">
              <Link to={`/chapitres/${r.id}`} className="btn btn--sm btn--primary"><Icon name="book" /> Méthode et exemple</Link>
              {r.pdf && <PdfButton subject={s} pdf={r.pdf} label="Fiche PDF" />}
              {r.videos > 0 && <span className="space-state">{plural(r.videos, 'vidéo')}</span>}
            </div>
            {exams.length > 0 && (
              <details className="space-fold" open={r.id === firstOpen}>
                <summary>{plural(exams.length, 'exercice')} d’examen<Icon name="chevronDown" /></summary>
                <ul className="space-rows">{exams.map((x) => <ExoRow key={x.id} x={x} pdfSubject={s} />)}</ul>
              </details>
            )}
            {support.length > 0 && (
              <details className="space-fold">
                <summary>{plural(support.length, 'exercice')} du TD pour s’entraîner (hors pourcentage)<Icon name="chevronDown" /></summary>
                <ul className="space-rows">{support.map((x) => <ExoRow key={x.id} x={x} pdfSubject={s} />)}</ul>
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}

/* ───────────── Onglet : Annales ───────────── */

export function SubjectAnnales() {
  const { subject: s, express } = useOutletContext<SubjectDetail>();
  const papers = usePapers();
  const space = useSubjectSpace(s.id);
  const { open } = useSourcePanel();
  if (papers.isLoading) return <Spinner />;
  if (papers.error || !papers.data) return <ErrorNote error={papers.error} />;
  const annales = papers.data.filter((p) => p.subjectId === s.id && p.kind === 'annale');
  const byYear = [...new Map(annales.map((p) => [p.annale!.year, [] as PaperSummary[]])).entries()].sort((a, b) => b[0] - a[0]);
  for (const [y, list] of byYear) list.push(...annales.filter((p) => p.annale!.year === y).sort((a, b) => a.annale!.session.localeCompare(b.annale!.session) || (a.annale!.track ?? '').localeCompare(b.annale!.track ?? '')));
  const loose = space.data?.files.annale ?? [];

  if (annales.length === 0 && loose.length === 0) {
    return <Empty title="Pas encore d’annale pour cette matière">Dès qu’un sujet d’une année passée est ajouté, il apparaît ici, classé par année.</Empty>;
  }
  // Fiche de synthèse « exos types » tirée des annales, si la matière en a une.
  const synth = space.data?.cm.find((c) => c.label === 'Annales')?.chapters[0];
  return (
    <div className="space">
      <SpecialExamCard subjectId={s.id} count={express ?? 0} />
      {synth && (
        <Notice tone="green" icon="exam" title="Les exos types qui tombent le plus"
          action={<Link to={`/chapitres/${synth.id}`} className="btn btn--sm btn--primary">Ouvrir la fiche <Icon name="arrowRight" /></Link>}>
          Toutes les annales analysées : les exercices qui reviennent, classés par fréquence, avec la méthode express de chacun.
        </Notice>
      )}
      {annales.length > 0 && (
        <section className="sheet" aria-labelledby="annales">
          <div className="sheet__head">
            <h2 id="annales">Annales</h2>
            <span className="muted">Les vrais sujets des années passées, retranscrits, avec leur correction. Le PDF d’origine reste à un clic.</span>
          </div>
          {byYear.map(([year, list]) => (
            <div key={year} className="annales__year">
              <h3 className="annales__yearlabel mono">{year}</h3>
              <ul className="annales__list">
                {list.map((p) => (
                  <li key={p.id} className="annale-row">
                    <Link to={`/examens/${p.id}`} className="annale-row__main">
                      <span className={`annale-row__session annale-row__session--${p.annale!.session}`}>{p.annale!.session === 'examen' ? 'Examen' : 'Rattrapage'}</span>
                      <strong className="annale-row__title">{p.title.replace(/^Annale\s*[—-]\s*/, '')}</strong>
                      <span className="faint mono">{fmt(p.points)} pt · {p.minutes} min</span>
                      {p.best !== null && <span className="annale-row__best mono">{p.best.toFixed(1).replace('.', ',')}/20</span>}
                    </Link>
                    <span className="annale-row__side">
                      {p.annale!.track && <span className="badge badge--kind">{p.annale!.track}</span>}
                      <CorrectionBadge correction={p.annale!.correction} />
                      <button className="btn btn--quiet btn--sm" onClick={() => open(s.id, s.code, { file: p.annale!.file, page: 1 })} title="Ouvrir le PDF du sujet d’origine">
                        <Icon name="file" /> Sujet d’origine
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
      <FileList subject={s} title={annales.length ? 'Autres sujets (PDF seul)' : 'Sujets des années passées'} files={loose} />
    </div>
  );
}

/* ───────────── Onglet : Exos supp ───────────── */

export function SubjectExtras() {
  const { subject: s, stats } = useOutletContext<SubjectDetail>();
  const q = useSubjectSpace(s.id);
  const papers = usePapers();
  const subjects = useSubjects();
  const errors = useErrors();
  const [search] = useSearchParams();
  if (!q.data) return <SpaceLoading q={q} />;
  const { extras, qcm } = q.data;
  const blancs = (papers.data ?? []).filter((p) => p.subjectId === s.id && p.kind !== 'annale');
  const myErrors = (errors.data ?? []).filter((e) => e.subjectId === s.id).length;
  const totalQcm = qcm.reduce((n, x) => n + x.total, 0);
  const nothing = extras.length === 0 && totalQcm === 0 && blancs.length === 0;
  if (nothing && stats.counts.exercises === 0) {
    return <Empty title="Pas encore d’exercice en plus">Les exercices supplémentaires, les QCM et les examens blancs arrivent avec les fiches.</Empty>;
  }
  return (
    <div className="space">
      {(totalQcm > 0 || myErrors > 0) && (
        <div className="shub__quick">
          {totalQcm > 0 && (
            <Link to={`/quiz?subject=${s.id}`} className="shub__quick-card">
              <Icon name="check" /><span><strong>QCM libres</strong><span className="muted">{plural(totalQcm, 'question')}, corrigées au fur et à mesure</span></span>
            </Link>
          )}
          {myErrors > 0 && (
            <Link to={`/quiz?subject=${s.id}&n=15`} className="shub__quick-card">
              <Icon name="errors" /><span><strong>Reprendre mes erreurs</strong><span className="muted">{myErrors} à rattraper</span></span>
            </Link>
          )}
        </div>
      )}

      {extras.length > 0 && (
        <section className="sheet" aria-labelledby="exos-supp">
          <div className="sheet__head">
            <h2 id="exos-supp">Exercices en plus</h2>
            <span className="muted">Pour s’entraîner davantage, rangés selon le TD qu’ils préparent.</span>
          </div>
          {extras.map((g, i) => (
            <details key={g.td?.id ?? 'autres'} className="space-group" open={i === 0}>
              <summary className="space-group__title">
                <span>{g.td ? <>Pour le {g.td.label}<span className="muted"> · {g.td.title}</span></> : 'Autres exercices'}</span>
                <span className="space-group__n mono">{g.exercises.filter((x) => x.done).length}/{g.exercises.length}</span>
                <Icon name="chevronDown" />
              </summary>
              <ul className="space-rows">{g.exercises.map((x) => <ExoRow key={x.id} x={x} tag={`après le ${x.from}`} />)}</ul>
              {g.td && <Link to={`/matieres/${s.id}/td`} className="space-group__link">Voir le {g.td.label} <Icon name="arrowRight" /></Link>}
            </details>
          ))}
        </section>
      )}

      {qcm.length > 0 && (
        <section className="sheet" aria-labelledby="qcm">
          <div className="sheet__head"><h2 id="qcm">QCM</h2><span className="muted">Un QCM par chapitre.</span></div>
          <ul className="space-rows">
            {qcm.map((x) => (
              <li key={x.chapterId}>
                <Link to={`/quiz?subject=${s.id}&chapter=${x.chapterId}`} className="space-row">
                  <span className={`space-row__mark${x.total > 0 && x.correct === x.total ? ' is-done' : ''}`}>{x.total > 0 && x.correct === x.total && <Icon name="check" />}</span>
                  <span className="space-row__main"><strong>{x.label} · <Mi>{x.title}</Mi></strong><small>{x.answered > 0 ? `${x.correct} réussies sur ${x.total}` : plural(x.total, 'question')}</small></span>
                  {x.horsDs && <HorsDsBadge />}
                  <Icon name="arrowRight" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(blancs.length > 0 || totalQcm >= 3) && (
        <section className="sheet" aria-labelledby="blancs">
          <div className="sheet__head">
            <h2 id="blancs">Examens blancs</h2>
            <span className="muted">Sujets complets au format de l’examen, chronométrés, avec corrigé et barème.</span>
          </div>
          {blancs.length > 0 && (
            <ul className="paper-grid">
              {blancs.map((p) => <PaperCard key={p.id} p={p} s={subjects.data?.find((x) => x.id === s.id)} />)}
            </ul>
          )}
          {totalQcm >= 3 && (
            <div className="shub__quick">
              <Link to={`/examens/qcm?subject=${s.id}`} className="shub__quick-card"><Icon name="clock" /><span><strong>QCM chronométré</strong><span className="muted">Une série tirée dans tout le programme, corrigée d’un bloc · durée au choix</span></span></Link>
            </div>
          )}
        </section>
      )}

      {stats.counts.exercises > 0 && (
        <details className="space-fold space-fold--all" open={search.has('etat')}>
          <summary>Tous les exercices de la matière<Icon name="chevronDown" /></summary>
          <TrainingPage subjectId={s.id} />
        </details>
      )}
    </div>
  );
}

/* ───────────── Anciennes adresses : on renvoie vers l'espace de la matière ───────────── */

/** `/fiches`, `/entrainement`, `/examens` n'existent plus comme rubriques : chacune vit dans l'espace de la matière. */
export function LegacyRedirect({ tab }: { tab: 'cm' | 'exos' | 'annales' }) {
  const [search] = useSearchParams();
  const subject = search.get('subject');
  if (!subject) return <Navigate to="/matieres" replace />;
  const rest = new URLSearchParams(search);
  rest.delete('subject');
  const qs = rest.toString();
  return <Navigate to={`/matieres/${subject}/${tab}${qs ? `?${qs}` : ''}`} replace />;
}

/** Les adresses d'onglets d'avant (`/fiches`, `/exercices`, `/examens`, `/supports`, `/parcours`) mènent à leur nouvelle place. */
export function OldTabRedirect({ tab }: { tab: 'cm' | 'td' | 'annales' | 'exos' | '' }) {
  const { subjectId } = useParams();
  const [search] = useSearchParams();
  const qs = search.toString();
  return <Navigate to={`/matieres/${subjectId}${tab ? `/${tab}` : ''}${qs ? `?${qs}` : ''}`} replace />;
}
