/** Toutes les pages d'un coup d'œil : aller à une page, en supprimer, dupliquer, déplacer ou marquer une ou plusieurs. */
import { useState } from 'react';
import { Icon } from '../../components/Icon';
import type { Media } from '../media';
import type { CarnetStore } from '../store';
import type { Page } from '../types';
import { Dialog, Thumb } from './common';

interface Props {
  store: CarnetStore;
  media: Media;
  pages: Page[];
  versions: Record<string, number>;
  current: number;
  canUndo: boolean;
  onClose(): void;
  onOpen(index: number): void;
  onAdd(): void;
  onDelete(ids: string[]): void;
  onDuplicate(index: number): void;
  onMove(from: number, to: number): void;
  onMark(index: number, marked: boolean): void;
  onUndo(): void;
}

export function PageGrid(props: Props) {
  const { pages, current } = props;
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [removed, setRemoved] = useState(0);

  const chosen = pages.map((p, i) => ({ p, i })).filter((x) => picked.has(x.p.id));
  const one = chosen.length === 1 ? chosen[0]! : null;

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const remove = (ids: string[]) => {
    props.onDelete(ids);
    setRemoved(ids.length);
    setPicked(new Set());
  };

  return (
    <Dialog title={`Pages (${pages.length})`} onClose={props.onClose} wide>
      <div className="nb-row nb-grid-tools">
        <button type="button" className="nb-chip" aria-pressed={picking} onClick={() => { setPicking(!picking); setPicked(new Set()); }}>
          <Icon name="check" /> {picking ? 'Terminer' : 'Sélectionner'}
        </button>
        {picking && (
          <button type="button" className="nb-chip" onClick={() => setPicked(new Set(picked.size === pages.length ? [] : pages.map((p) => p.id)))}>
            {picked.size === pages.length ? 'Tout désélectionner' : 'Tout sélectionner'}
          </button>
        )}
        {!picking && <button type="button" className="nb-chip" onClick={props.onAdd}><Icon name="plus" /> Ajouter une page</button>}
      </div>

      <ol className="nb-pagegrid">
        {pages.map((p, i) => (
          <li key={p.id} className={`nb-pagecell${i === current && !picking ? ' nb-pagecell--on' : ''}${picked.has(p.id) ? ' nb-pagecell--picked' : ''}`}>
            <button type="button" className="nb-pagecell__open" aria-label={`Page ${i + 1}`} aria-pressed={picking ? picked.has(p.id) : undefined} onClick={() => (picking ? toggle(p.id) : props.onOpen(i))}>
              <Thumb store={props.store} media={props.media} page={p} version={props.versions[p.id]} />
              {picked.has(p.id) && <span className="nb-pagecell__tick"><Icon name="check" /></span>}
            </button>
            <div className="nb-pagecell__foot">
              <span>{p.bookmarked && <Icon name="bookmark" title="Marquée" />}{i + 1}</span>
              {!picking && (
                <button type="button" className="nb-tool nb-tool--danger" aria-label={`Supprimer la page ${i + 1}`} title="Supprimer" onClick={() => remove([p.id])}>
                  <Icon name="trash" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>

      {picking && (
        <div className="nb-gridbar" role="toolbar" aria-label="Pages sélectionnées">
          <button type="button" className="btn btn--sm" disabled={!one || one.i === 0} onClick={() => one && props.onMove(one.i, one.i - 1)}><Icon name="chevronLeft" /> Avant</button>
          <button type="button" className="btn btn--sm" disabled={!one || one.i === pages.length - 1} onClick={() => one && props.onMove(one.i, one.i + 1)}>Après <Icon name="chevronRight" /></button>
          <button type="button" className="btn btn--sm" disabled={!one} onClick={() => one && props.onDuplicate(one.i)}><Icon name="copy" /> Dupliquer</button>
          <button type="button" className="btn btn--sm" disabled={!one} onClick={() => one && props.onMark(one.i, !one.p.bookmarked)}><Icon name="bookmark" /> {one?.p.bookmarked ? 'Démarquer' : 'Marquer'}</button>
          <button type="button" className="btn btn--sm nb-gridbar__delete" disabled={!chosen.length} onClick={() => remove(chosen.map((x) => x.p.id))}><Icon name="trash" /> Supprimer{chosen.length > 1 ? ` (${chosen.length})` : ''}</button>
        </div>
      )}
      {removed > 0 && props.canUndo && (
        <div className="nb-gridbar nb-gridbar--note" role="status">
          <span>{removed > 1 ? `${removed} pages supprimées` : 'Page supprimée'}</span>
          <button type="button" className="btn btn--sm" onClick={() => { props.onUndo(); setRemoved(0); }}><Icon name="undo" /> Annuler</button>
        </div>
      )}
    </Dialog>
  );
}
