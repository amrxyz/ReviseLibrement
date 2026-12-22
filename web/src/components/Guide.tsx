import { useCallback, useEffect, useState } from 'react';
import type { GuideQuestion } from '../api';
import { Icon } from './Icon';
import { Markdown, Mi } from './Markdown';

/**
 * La marche à suivre d'un exercice : pour chaque question, exactement ce qu'il faut faire, dans l'ordre. On coche les étapes au fur et à
 * mesure (retenu sur cet appareil) ; le « point de contrôle » d'une étape dit ce qu'on doit trouver, pour savoir qu'on est sur la bonne voie
 * sans lire le corrigé. Cachée tant qu'on ne l'ouvre pas.
 */

const store = (id: string) => `rv_guide_${id}`;
const load = (id: string): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(store(id)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
};

export function Guide({ guide, exerciseId }: { guide: GuideQuestion[]; exerciseId: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Set<string>>(() => load(exerciseId));
  const [checks, setChecks] = useState<Set<string>>(new Set());
  useEffect(() => {
    setDone(load(exerciseId));
    setChecks(new Set());
  }, [exerciseId]);

  const toggleDone = useCallback(
    (key: string) =>
      setDone((s) => {
        const n = new Set(s);
        if (n.has(key)) n.delete(key);
        else n.add(key);
        try {
          localStorage.setItem(store(exerciseId), JSON.stringify([...n]));
        } catch {
          /* sans stockage, les cases ne durent que sur cette page */
        }
        return n;
      }),
    [exerciseId]
  );
  const toggleCheck = (key: string) => setChecks((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const total = guide.reduce((a, q) => a + q.steps.length, 0);
  const ticked = guide.reduce((a, q, qi) => a + q.steps.filter((_, si) => done.has(`${qi}.${si}`)).length, 0);

  return (
    <section className="guide" aria-label="Marche à suivre">
      <button type="button" className="guide__bar" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="guide__title"><Icon name="check" /> Marche à suivre, question par question</span>
        <span className="guide__count mono">{ticked}/{total} étapes</span>
        <span className="guide__state">{open ? 'masquer' : 'afficher'}</span>
      </button>
      {open && (
        <div className="guide__body">
          <p className="muted guide__intro">Chaque étape dit ce qu'il faut faire. Coche-la quand c'est fait ; le point de contrôle te dit ce que tu dois trouver.</p>
          {guide.map((q, qi) => (
            <div key={qi} className="guide-q">
              <h3 className="guide-q__title"><span className="guide-q__n mono">Question {q.q}</span> <Mi>{q.title}</Mi></h3>
              <ol className="guide-steps">
                {q.steps.map((s, si) => {
                  const key = `${qi}.${si}`;
                  return (
                    <li key={key} className={`guide-step${done.has(key) ? ' is-done' : ''}`}>
                      <label className="guide-step__main">
                        <input type="checkbox" checked={done.has(key)} onChange={() => toggleDone(key)} />
                        <span className="guide-step__do"><Markdown>{s.do}</Markdown></span>
                      </label>
                      {s.check && (
                        <div className="guide-step__check">
                          <button type="button" className="btn btn--quiet btn--sm" onClick={() => toggleCheck(key)} aria-expanded={checks.has(key)}>
                            {checks.has(key) ? 'Masquer le point de contrôle' : 'Point de contrôle'}
                          </button>
                          {checks.has(key) && <div className="guide-step__expect"><Markdown>{s.check}</Markdown></div>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
