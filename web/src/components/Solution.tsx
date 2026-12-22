import { memo, useMemo } from 'react';
import { parseSolution } from '../solutionFormat';
import { Markdown, Mi } from './Markdown';

/**
 * Un corrigé mis en page : une carte par étape (pastille numérotée reliée à la suivante, titre, phrases en liste, formules en bloc),
 * des encadrés « À retenir » et « Piège ». Le découpage est fait par `solutionFormat` ; le texte, lui, n'est jamais modifié.
 */
export const Solution = memo(function Solution({ children }: { children: string }) {
  const blocks = useMemo(() => parseSolution(children), [children]);
  return (
    <div className="sol">
      {blocks.map((b, i) => {
        if (b.kind === 'md') return <Markdown key={i} className="sol__md">{b.md}</Markdown>;
        if (b.kind === 'note') {
          return (
            <aside key={i} className={`callout callout--${b.tone}`}>
              <p className="callout__label">{b.tone === 'retenir' ? 'À retenir' : b.label}</p>
              <div className="callout__body"><Markdown>{b.md}</Markdown></div>
            </aside>
          );
        }
        return (
          <section key={i} className="sol-step" data-long={b.badge.length > 2 ? '' : undefined}>
            <span className="sol-step__badge" aria-hidden="true">{b.badge}</span>
            <div className="sol-step__card">
              {b.title && <h3 className="sol-step__title"><span className="sr-only">Étape {b.badge} : </span><Mi>{b.title}</Mi></h3>}
              {b.md && <Markdown className="sol-step__body">{b.md}</Markdown>}
            </div>
          </section>
        );
      })}
    </div>
  );
});
