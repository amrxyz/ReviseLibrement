import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { LeaderRow, LeaderWindow } from '../api';
import { useLeaderboard } from '../hooks';
import { hoursLabel, pct } from '../lib';
import { Icon } from '../components/Icon';
import { Empty, ErrorNote, Notice, Spinner } from '../components/ui';

/**
 * Classement : une compétition amicale entre les étudiants qui ont accès au site.
 * Le barème vient du serveur (`weights`) : l'écran ne peut donc pas diverger du calcul.
 */

const WINDOWS: { value: LeaderWindow; label: string }[] = [
  { value: 'all', label: 'Depuis le début' },
  { value: 'week', label: 'Cette semaine' },
  { value: 'month', label: '30 jours' }
];

/** « 1ᵉʳ », « 2ᵉ »… le rang se lit, il ne se devine pas à la couleur. */
const ordinal = (n: number): string => (n === 1 ? '1ᵉʳ' : `${n}ᵉ`);

const fr = (n: number): string => n.toLocaleString('fr-FR');

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

export function LeaderboardPage() {
  const [range, setRange] = useState<LeaderWindow>('all');
  const q = useLeaderboard(range);

  if (q.isLoading) return <div className="page"><Spinner /></div>;
  if (q.error || !q.data) return <div className="page"><ErrorNote error={q.error} /></div>;

  const board = q.data;
  const w = board.weights;
  const period = board.days === null ? 'depuis le premier jour' : `sur les ${board.days} derniers jours`;
  const meInRows = board.rows.some((r) => r.isMe);
  /** La liste est visible sauf pour un étudiant retiré du classement (l'administrateur, lui, la voit toujours). */
  const shown = !board.optedOut || board.adminView;
  const updated = new Date(board.updatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1>Classement</h1>
          <p className="page__lede">
            {board.days === null
              ? 'Travail abattu depuis le premier jour, régularité et maîtrise. Un point gagné reste acquis. Le barème est en bas de page.'
              : `Volume et jours actifs des ${board.days} derniers jours seulement : ce total peut redescendre. Ton score complet, qui ne baisse jamais, est sous « Depuis le début ».`}
          </p>
        </div>
      </header>

      <div className="classement__bar">
        <div className="segmented" role="group" aria-label="Période du classement">
          {WINDOWS.map((opt) => (
            <button key={opt.value} type="button" aria-pressed={board.window === opt.value} onClick={() => setRange(opt.value)}>
              {opt.label}
            </button>
          ))}
        </div>
        <p className="classement__count faint">
          {board.participants > 0 ? plural(board.participants, 'participant') : 'aucun participant'} · relevé à <span className="mono">{updated}</span>
        </p>
      </div>

      {board.optedOut && (
        <Notice
          tone="amber"
          title="Tu es hors classement"
          action={<Link className="btn btn--sm" to="/reglages">Réglages</Link>}
        >
          {board.adminView
            ? 'Tu as choisi de ne pas y figurer : les autres ne te voient pas. En tant qu’administrateur, tu vois quand même le classement. Ce choix se change à tout moment, depuis les réglages.'
            : 'Tu as choisi de ne pas y figurer : les autres ne te voient pas, et tu ne vois pas les autres. Ce choix se change à tout moment, depuis les réglages.'}
        </Notice>
      )}

      {shown && board.participants === 0 && (
        <section className="sheet" aria-labelledby="vide-title">
          <div className="sheet__head">
            <h2 id="vide-title">Aucun point sur la période</h2>
            <span className="muted">{period}</span>
          </div>
          <Empty title="Personne n’a encore révisé sur cette période">
            Une heure de révision cochée dans le planning, une question de QCM répondue ou un exercice terminé comptent immédiatement.
            Élargis la période pour retrouver les semaines passées.
          </Empty>
        </section>
      )}

      {shown && board.participants > 0 && (
        <>
          {board.participants === 1 && !board.optedOut && (
            <Notice tone="blue" title="Tu es seul dans la course pour l’instant">
              Un classement à un seul nom n’a rien d’une compétition : il prend son sens dès que d’autres comptes
              révisent. Ils apparaîtront ici automatiquement.
            </Notice>
          )}

          <section className="sheet" aria-labelledby="podium-title">
            <div className="sheet__head">
              <h2 id="podium-title">Podium</h2>
              <span className="muted">{period}</span>
            </div>
            <ol className="podium">
              {board.rows.slice(0, 3).map((r) => <PodiumCard key={r.userId} row={r} />)}
            </ol>
          </section>

          {board.me && !meInRows && (
            <section className="sheet" aria-labelledby="moi-title">
              <div className="sheet__head">
                <h2 id="moi-title">Ta position</h2>
                <span className="muted">{ordinal(board.me.rank)} sur {fr(board.participants)}</span>
              </div>
              <div className="me-card">
                <span className="me-card__pos mono">{ordinal(board.me.rank)}</span>
                <div className="me-card__body">
                  <span className="rank__name">{board.me.name}<span className="rank__tag">toi</span></span>
                  <Stats row={board.me} />
                </div>
                <span className="rank__score">
                  <span className="rank__points mono">{fr(board.me.score)}</span>
                  <span className="faint mono">{board.me.points.volume} + {board.me.points.regularity} + {board.me.points.mastery}</span>
                </span>
              </div>
            </section>
          )}

          <section className="sheet" aria-labelledby="tous-title">
            <div className="sheet__head">
              <h2 id="tous-title">Tous les participants</h2>
              <span className="muted">{plural(board.participants, 'étudiant')} classé{board.participants > 1 ? 's' : ''}</span>
            </div>
            <ol className="rank-list">
              {board.rows.map((r) => <RankRow key={r.userId} row={r} />)}
            </ol>
            {board.participants > board.rows.length && (
              <p className="sheet__foot muted">
                Seuls les vingt premiers sont affichés ici. Les points s’ajoutent au fil des séances : le classement est
                recalculé à chaque affichage.
              </p>
            )}
          </section>
        </>
      )}

      <section className="sheet" aria-labelledby="bareme-title">
        <div className="sheet__head">
          <h2 id="bareme-title">Comment le score est calculé</h2>
          <span className="muted">barème public, aucun coefficient caché</span>
        </div>
        <ul className="bareme">
          <li><span className="bareme__pts mono">{fr(w.sessionHour)}</span> par heure de révision cochée « faite » dans le planning</li>
          <li><span className="bareme__pts mono">{fr(w.question)}</span> par question de QCM répondue</li>
          <li><span className="bareme__pts mono">{fr(w.exercise)}</span> par exercice travaillé</li>
          <li><span className="bareme__pts mono">{fr(w.activeDay)}</span> par jour d’activité sur la période</li>
          <li><span className="bareme__pts mono">{fr(w.streakDay)}</span> par jour de ta meilleure série, plafonnée à dix jours</li>
          <li><span className="bareme__pts mono">{fr(w.masteryMax)}</span> × ta meilleure maîtrise moyenne atteinte (part des exercices validés)</li>
        </ul>
        <p className="sheet__foot muted">
          <Icon name="shield" /> Un point gagné reste acquis : décocher ou supprimer un créneau déjà fait, manquer un jour
          ou laisser la mémoire s’estomper ne retire rien au score « Depuis le début ».
        </p>
        <p className="sheet__foot muted">
          <Icon name="info" /> La journée d’étude commence à <span className="mono">4 h</span> : réviser à 1 h du matin
          compte pour la veille. Seuls les participants apparaissent ici, et chacun peut se retirer quand il veut
          depuis les <Link to="/reglages">réglages</Link>.
        </p>
      </section>
    </div>
  );
}

/** Les chiffres qui expliquent le score : ils restent lisibles même sans le détail des points. */
function Stats({ row }: { row: LeaderRow }) {
  return (
    <span className="rank__strip">
      <span><Icon name="calendar" />{hoursLabel(row.sessionMinutes)} planifiées faites</span>
      <span><Icon name="check" />{plural(row.questions, 'question')}{row.accuracy !== null && ` · ${pct(row.accuracy)} de réussite`}</span>
      <span><Icon name="exercise" />{plural(row.exercises, 'exercice')}</span>
      <span><Icon name="plan" />{plural(row.activeDays, 'jour')} actif{row.activeDays > 1 ? 's' : ''}</span>
      <span><Icon name="flag" />meilleure série {plural(row.bestStreak, 'jour')}</span>
      <span><Icon name="shield" />meilleure maîtrise {pct(row.mastery)}</span>
    </span>
  );
}

function RankRow({ row }: { row: LeaderRow }) {
  return (
    <li className={`rank${row.isMe ? ' rank--me' : ''}`}>
      <span className="rank__pos mono">{row.rank}</span>
      <span className="rank__face" aria-hidden>{row.initials || '?'}</span>
      <div className="rank__who">
        <span className="rank__name">
          {row.name}
          {row.isMe && <span className="rank__tag">toi</span>}
        </span>
        <Stats row={row} />
      </div>
      <span className="rank__score">
        <span className="rank__points mono">{fr(row.score)}</span>
        <span className="faint mono">{row.points.volume} + {row.points.regularity} + {row.points.mastery}</span>
      </span>
    </li>
  );
}

function PodiumCard({ row }: { row: LeaderRow }) {
  return (
    <li className={`podium__card${row.rank <= 3 ? ` podium__card--${row.rank}` : ''}`}>
      <span className="podium__place">{ordinal(row.rank)} place</span>
      <span className="podium__face" aria-hidden>{row.initials || '?'}</span>
      <span className="podium__name">
        {row.name}
        {row.isMe && <span className="rank__tag">toi</span>}
      </span>
      <span className="podium__score mono">{fr(row.score)}<span className="faint"> pts</span></span>
      <dl className="podium__parts">
        <div><dt>Volume</dt><dd className="mono">{row.points.volume}</dd></div>
        <div><dt>Régularité</dt><dd className="mono">{row.points.regularity}</dd></div>
        <div><dt>Maîtrise</dt><dd className="mono">{row.points.mastery}</dd></div>
      </dl>
    </li>
  );
}
