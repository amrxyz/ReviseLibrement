import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { Icon } from '../components/Icon';
import { Notice, SubjectTag, Spinner } from '../components/ui';
import { useSubjects } from '../hooks';
import { clearPack, downloadSubjects, packBytes, packSupported, PackError, readManifest, removeSubject, storageEstimate, type Manifest, type PackProgress } from '../offline';

/** « 12,3 Mo », « 840 Ko » : tailles lisibles. */
export const fmtBytes = (n: number): string => {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace('.', ',')} Go`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace('.', ',')} Mo`;
  return `${Math.max(1, Math.round(n / 1e3))} Ko`;
};
const day = (iso: string): string => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Télécharger tout ou partie du site pour le lire sans connexion : choix des matières, avec ou sans les PDF d'origine. */
export function OfflinePage() {
  const { user } = useAuth();
  const subjects = useSubjects();
  const [manifest, setManifest] = useState<Manifest>(() => readManifest());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [withPdf, setWithPdf] = useState(true);
  const [progress, setProgress] = useState<PackProgress | null>(null);
  const [flash, setFlash] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const [space, setSpace] = useState<{ usage: number; quota: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = progress !== null;

  const refresh = useCallback(() => {
    setManifest(readManifest());
    void storageEstimate().then(setSpace);
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => () => abort.current?.abort(), []);

  const list = useMemo(() => (subjects.data ?? []).filter((s) => s.stats.counts.chapters > 0), [subjects.data]);
  const allPicked = list.length > 0 && list.every((s) => picked.has(s.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(list.map((s) => s.id)));

  async function start(ids: string[]) {
    if (!user || ids.length === 0 || busy) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setFlash(null);
    setProgress({ done: 0, total: 0, bytes: 0, label: 'Préparation…' });
    try {
      await downloadSubjects(ids, { pdf: withPdf, userId: user.id }, setProgress, ctl.signal);
      setFlash({ tone: 'green', text: ids.length > 1 ? 'Matières téléchargées : tu peux les lire sans connexion.' : 'Matière téléchargée : tu peux la lire sans connexion.' });
      setPicked(new Set());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') setFlash({ tone: 'amber', text: 'Téléchargement annulé. Ce qui était déjà reçu est conservé.' });
      else setFlash({ tone: e instanceof PackError ? 'amber' : 'red', text: e instanceof PackError ? e.message : 'Téléchargement impossible : vérifie ta connexion et réessaie.' });
    } finally {
      abort.current = null;
      setProgress(null);
      refresh();
    }
  }

  async function remove(id: string) {
    await removeSubject(id);
    refresh();
  }
  async function removeAll() {
    await clearPack();
    refresh();
    setFlash({ tone: 'green', text: 'Tous les téléchargements ont été supprimés de cet appareil.' });
  }

  if (!packSupported()) {
    return (
      <div className="page page--narrow">
        <Notice tone="amber" icon="cloudOff" title="Indisponible sur ce navigateur">Le stockage hors connexion n'est pas pris en charge ici. Essaie avec Chrome, Edge, Safari ou Firefox récents.</Notice>
      </div>
    );
  }

  const have = Object.keys(manifest.subjects);
  const total = packBytes(manifest);

  return (
    <div className="page page--narrow offline">
      <header className="page__head">
        <div>
          <h1>Hors connexion</h1>
          <p className="page__lede">Télécharge les matières dont tu as besoin : fiches, exercices corrigés, examens et PDF d'origine restent lisibles sans réseau, dans le train ou en salle sans Wi-Fi.</p>
        </div>
      </header>

      <Notice tone="blue" icon="info" title="Lecture seule">
        Sans connexion, tu lis le contenu téléchargé, mais ta progression, tes réponses et le classement ne s'enregistrent pas. Les téléchargements sont effacés quand tu te déconnectes.
      </Notice>

      {flash && <div className="offline__flash"><Notice tone={flash.tone} icon={flash.tone === 'green' ? 'check' : 'errors'}>{flash.text}</Notice></div>}

      <section className="sheet offline__sheet" aria-labelledby="off-choose">
        <div className="sheet__head"><h2 id="off-choose">Que veux-tu télécharger ?</h2></div>

        {subjects.isLoading ? <Spinner /> : (
          <>
            <div className="offline__bar">
              <label className="offline__check">
                <input type="checkbox" checked={allPicked} onChange={toggleAll} disabled={busy} />
                <span>Tout sélectionner</span>
              </label>
              <label className="offline__check">
                <input type="checkbox" checked={withPdf} onChange={(e) => setWithPdf(e.target.checked)} disabled={busy} />
                <span>Inclure les PDF d'origine <span className="faint">(plus lourd)</span></span>
              </label>
            </div>

            <ul className="offline__list">
              {list.map((s) => {
                const got = manifest.subjects[s.id];
                return (
                  <li key={s.id} className={`offline__row${picked.has(s.id) ? ' is-picked' : ''}`}>
                    <label className="offline__pick">
                      <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} disabled={busy} aria-label={`Télécharger ${s.name}`} />
                      <SubjectTag subject={s} />
                      <span className="offline__name">
                        <strong>{s.short}</strong>
                        <span className="faint">{s.stats.counts.chapters} fiches · {s.stats.counts.exercises} exercices</span>
                      </span>
                    </label>
                    <span className="offline__state">
                      {got ? (
                        <>
                          <span className="offline__ok"><Icon name="check" /> {fmtBytes(got.bytes)}{got.pdf ? ' + PDF' : ''}</span>
                          <span className="faint">{day(got.at)}</span>
                        </>
                      ) : <span className="faint">Pas téléchargée</span>}
                    </span>
                    {got && (
                      <button type="button" className="btn btn--quiet btn--sm" onClick={() => void remove(s.id)} disabled={busy} aria-label={`Supprimer le téléchargement de ${s.name}`}>
                        <Icon name="trash" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            {busy ? (
              <div className="offline__progress" role="status" aria-live="polite">
                <div className="offline__meter" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total || 1} aria-valuenow={progress.done}>
                  <div className="offline__meter-fill" style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 4}%` }} />
                </div>
                <p>
                  <strong>{progress.label}</strong> · {progress.done} / {progress.total || '…'} fichiers · {fmtBytes(progress.bytes)}
                </p>
                <button type="button" className="btn btn--sm" onClick={() => abort.current?.abort()}>Annuler</button>
              </div>
            ) : (
              <div className="offline__actions">
                <button type="button" className="btn btn--primary" disabled={picked.size === 0} onClick={() => void start([...picked])}>
                  <Icon name="download" /> Télécharger la sélection{picked.size > 0 ? ` (${picked.size})` : ''}
                </button>
                <button type="button" className="btn" onClick={() => void start(list.map((s) => s.id))} disabled={list.length === 0}>Tout télécharger</button>
              </div>
            )}
            {withPdf && !busy && <p className="faint offline__hint">Avec les PDF, un téléchargement complet peut dépasser 100 Mo : de préférence en Wi-Fi.</p>}
          </>
        )}
      </section>

      <section className="sheet offline__sheet" aria-labelledby="off-space">
        <div className="sheet__head"><h2 id="off-space">Sur cet appareil</h2></div>
        <p>
          {have.length === 0 ? 'Aucune matière téléchargée.' : <>{have.length} matière{have.length > 1 ? 's' : ''} téléchargée{have.length > 1 ? 's' : ''}, <strong>{fmtBytes(total)}</strong>.</>}
          {space && <span className="faint"> Espace utilisé par ce site : {fmtBytes(space.usage)} sur {fmtBytes(space.quota)} disponibles.</span>}
        </p>
        <div className="offline__actions">
          {have.length > 0 && <Link className="btn" to="/matieres">Ouvrir mes matières</Link>}
          {have.length > 0 && <button type="button" className="btn btn--quiet" onClick={() => void removeAll()} disabled={busy}><Icon name="trash" /> Tout supprimer</button>}
        </div>
      </section>
    </div>
  );
}
