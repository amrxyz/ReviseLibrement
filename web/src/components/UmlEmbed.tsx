import { Link } from 'react-router-dom';
import { useUmlPattern } from '../hooks';
import { Icon } from './Icon';
import { Uml } from './Uml';

/**
 * Ce qu'une fiche insère de l'atelier UML (content/uml/pattern-*.yaml), par un bloc de code :
 *
 *     ```umlref                 le diagramme de référence lui-même, celui que corrige l'atelier
 *     decorator/structure
 *     ```
 *     ```umlpattern             la carte « s'entraîner sur ce diagramme »
 *     decorator
 *     ```
 *
 * La fiche et l'atelier montrent ainsi exactement le même diagramme : il n'est écrit qu'une fois.
 */
export function UmlRef({ spec }: { spec: string }) {
  const [id, diagram] = spec.split('/');
  const q = useUmlPattern(id);
  const d = q.data?.pattern.diagrams.find((x) => x.id === diagram);
  if (q.isLoading) return <div className="uml uml--loading" aria-busy="true" />;
  if (!d) return <pre className="uml__error">Diagramme introuvable : {spec}</pre>;
  return <Uml source={d.uml} />;
}

const MODES = ['Comprendre pas à pas', 'Compléter', 'Repérer les erreurs', 'Code ↔ UML', 'Construire de zéro'];

export function UmlPatternCard({ id }: { id: string }) {
  const q = useUmlPattern(id);
  const p = q.data?.pattern;
  if (!p) return null;
  return (
    <aside className="umle">
      <span className="umle__icon" aria-hidden><Icon name="diagram" /></span>
      <div className="umle__text">
        <strong>S’entraîner à dessiner le {p.name}</strong>
        <span className="muted">{p.diagrams.length} diagramme{p.diagrams.length > 1 ? 's' : ''} de référence ({[...new Set(p.diagrams.map((d) => ({ fiche: 'fiche de révision', exercice: 'exercice de la fiche', structure: 'structure du CM', cours: 'exemple du cours', td: 'TD' })[d.view]))].join(', ')}), corrigés élément par élément.</span>
        <ol className="umle__modes">{MODES.map((m) => <li key={m}>{m}</li>)}</ol>
      </div>
      <Link className="btn btn--primary btn--sm" to={`/matieres/${p.subject}/uml/${p.id}`}>Ouvrir l’atelier <Icon name="arrowRight" /></Link>
    </aside>
  );
}
