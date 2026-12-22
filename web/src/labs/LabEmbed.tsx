import { Component, Suspense, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { useLabs, useSubjects } from '../hooks';
import { hueOf } from '../lib';
import { labComponent } from './registry';

/** Un labo plante ? On le dit dans son cadre, sans emporter la fiche avec lui. */
class LabBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return <p className="lab-status lab-tone--red"><Icon name="errors" />Ce labo a rencontré une erreur. Recharge la page ; si elle revient, signale-la depuis la fiche.</p>;
    return this.props.children;
  }
}

/**
 * Un labo inséré dans une fiche (bloc « lab » du Markdown) ou ouvert seul (page Labos).
 * Le cadre affiche ce que dit le catalogue ; la scène vient du composant, chargé à la demande.
 */
export function LabEmbed({ id, standalone }: { id: string; standalone?: boolean }) {
  const labs = useLabs();
  const subjects = useSubjects();
  const info = labs.data?.find((l) => l.id === id);
  const subject = subjects.data?.find((s) => s.id === info?.subject);
  const Lab = labComponent(id);
  const style = subject ? ({ ['--h' as string]: hueOf(subject.color) } as CSSProperties) : undefined;

  return (
    <section className={`lab subj${standalone ? ' lab--standalone' : ''}`} style={style} aria-label={info ? `Labo : ${info.title}` : 'Labo interactif'}>
      <header className="lab__head">
        <span className="lab__badge" aria-hidden><Icon name="flask" /></span>
        <div className="lab__titles">
          <h3 className="lab__title">{info?.title ?? 'Labo interactif'}</h3>
          {info && <p className="lab__concept">{info.concept}</p>}
        </div>
        {!standalone && info && (
          <Link className="lab__open btn btn--quiet btn--sm" to={`/labos/${id}`}><Icon name="external" />Plein écran</Link>
        )}
      </header>
      {info && <p className="lab__summary">{info.summary}</p>}
      {Lab ? (
        <LabBoundary>
          <Suspense fallback={<div className="lab-loading" aria-busy="true">Préparation du labo…</div>}>
            <Lab />
          </Suspense>
        </LabBoundary>
      ) : (
        <p className="lab-status lab-tone--amber"><Icon name="errors" />Labo « {id} » introuvable.</p>
      )}
    </section>
  );
}
