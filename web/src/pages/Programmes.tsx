import { useEffect, useMemo, useState } from 'react';
import { Spinner } from '../components/ui';

/** Données produites par scripts/importer-programmes.mjs (Licence Ouverte 2.0). */
interface Programme { title: string; level: string; track: string; subject: string; reference: string; since: string; url: string }
interface File { source: string; sourceUrl: string; licence: string; fetchedAt: string; items: Programme[] }

export function ProgrammesPage() {
  const [data, setData] = useState<File | null>(null);
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState('');

  useEffect(() => {
    fetch('/programmes-officiels.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: File) => setData(d))
      .catch(() => setFailed(true));
  }, []);

  const levels = useMemo(() => [...new Set(data?.items.map((i) => i.level) ?? [])], [data]);
  const current = level || (levels.includes('3e') ? '3e' : levels[0]) || '';

  if (failed) return <div className="page"><p>Liste indisponible. L’administrateur peut la générer avec <code>npm run programmes</code>.</p></div>;
  if (!data) return <div className="page"><Spinner /></div>;

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <div>
          <h1>Programmes officiels</h1>
          <p className="page__lede">Les textes publiés par le ministère, classe par classe.</p>
        </div>
      </header>
      <div className="field">
        <label htmlFor="niveau">Classe ou cycle</label>
        <select id="niveau" className="input" value={current} onChange={(e) => setLevel(e.target.value)}>
          {levels.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>
      <section className="sheet" aria-label={current}>
        <ul>
          {data.items.filter((i) => i.level === current).map((i) => (
            <li key={`${i.url}-${i.title}`}>
              <a href={i.url} target="_blank" rel="noreferrer">{i.title}</a>
              <span className="faint"> {[i.subject, i.since && `depuis la rentrée ${i.since}`, i.reference].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      </section>
      <p className="faint">
        Source : <a href={data.sourceUrl} target="_blank" rel="noreferrer">{data.source}</a>, {data.licence}, relevé le {data.fetchedAt}. Le Bulletin officiel fait foi.
      </p>
    </div>
  );
}
