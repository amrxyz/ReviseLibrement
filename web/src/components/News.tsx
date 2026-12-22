import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { NewsItem, SubjectSummary } from '../api';
import { useNews } from '../hooks';
import { longDate, subjStyle } from '../lib';
import { Icon } from './Icon';
import { Mi } from './Markdown';
import { HorsDsBadge } from './ui';

/**
 * « Nouveautés » du Relevé : ce qui vient d'arriver sur le site, mis en avant en haut de l'accueil, rangé par matière.
 * Le dernier jour d'ajout est déplié ; les précédents restent à un clic. Sans nouveauté récente, rien ne s'affiche.
 */
const KIND: Record<NewsItem['type'], string> = {
  pas: 'Pas à pas', express: 'QCM', annale: 'Annale', blanc: 'Blanc', corrige: 'Corrigé', cm: 'Cours', td: 'TD', tp: 'TP', complement: 'Ajout', labo: 'Labo', uml: 'UML'
};
/** Lignes montrées par matière avant « voir le reste ». */
const SHOWN = 4;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

function SubjectNews({ subject, items }: { subject: SubjectSummary; items: NewsItem[] }) {
  const [all, setAll] = useState(false);
  const rest = items.length - SHOWN;
  return (
    <li className="news__subject subj" style={subjStyle(subject.color)}>
      <h3 className="news__name">
        <span className="title-swatch" aria-hidden />
        <Link to={`/matieres/${subject.id}`}>{subject.short}</Link>
        <span className="news__count mono">{items.length}</span>
      </h3>
      <ul className="news__items">
        {(all ? items : items.slice(0, SHOWN)).map((x) => (
          <li key={x.id}>
            <Link to={x.to} className="news__item">
              <span className="news__kind">{KIND[x.type]}</span>
              <span className="news__text">
                <strong><Mi>{x.title}</Mi></strong>
                {x.detail && <small><Mi>{x.detail}</Mi></small>}
              </span>
              {x.horsDs && <HorsDsBadge />}
            </Link>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className="btn btn--quiet btn--sm news__more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Réduire' : `Voir ${plural(rest, 'autre')}`}
        </button>
      )}
    </li>
  );
}

function DayNews({ items, subjects }: { items: NewsItem[]; subjects: SubjectSummary[] }) {
  return (
    <ul className="news__grid">
      {subjects.map((s) => {
        const mine = items.filter((x) => x.subjectId === s.id);
        return mine.length ? <SubjectNews key={s.id} subject={s} items={mine} /> : null;
      })}
    </ul>
  );
}

export function NewsPanel({ subjects }: { subjects: SubjectSummary[] }) {
  const news = useNews();
  const [older, setOlder] = useState(false);
  const days = news.data?.days ?? [];
  const latest = days[0];
  if (!latest) return null;
  const when = (date: string): string => (date === news.data!.today ? `aujourd’hui, ${longDate(date)}` : longDate(date));
  const previous = days.slice(1);
  return (
    <section className="sheet news" aria-labelledby="news-title">
      <div className="sheet__head">
        <h2 id="news-title"><Icon name="sparkle" /> Nouveautés sur le site</h2>
        <span className="news__total">{plural(latest.items.length, 'ajout')}</span>
      </div>
      <p className="news__date muted">Ajouté {when(latest.date)}</p>
      <DayNews items={latest.items} subjects={subjects} />
      {previous.length > 0 && (
        <>
          <button type="button" className="btn btn--quiet btn--sm news__older" aria-expanded={older} onClick={() => setOlder(!older)}>
            <Icon name="chevronDown" />{older ? 'Masquer les ajouts précédents' : 'Voir les ajouts précédents'}
          </button>
          {older && previous.map((d) => (
            <div key={d.date}>
              <p className="news__date muted">Ajouté {when(d.date)}</p>
              <DayNews items={d.items} subjects={subjects} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}
