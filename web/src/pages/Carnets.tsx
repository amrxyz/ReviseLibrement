/**
 * La bibliothèque des carnets : dossiers, couvertures, import, sauvegarde, corbeille. Tout est lu et écrit sur l'appareil
 * (IndexedDB) ; le site n'y ajoute que les PDF de cours qu'on choisit d'y importer, dans ce sens-là seulement.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { readArchive, writeArchive } from '../carnets/archive';
import { canShare, download, exportPdf, importPdf, safeName, share } from '../carnets/files';
import { useCarnets, type Carnets } from '../carnets/open';
import { COVER_COLORS, type Notebook, type Page, type PaperColor, type PaperKind, type Element } from '../carnets/types';
import { Dialog, Menu, Thumb, type MenuItem } from '../carnets/ui/common';
import { CoverArt, COVERS } from '../carnets/ui/CoverArt';
import { PaperChoice } from '../carnets/ui/PaperChoice';
import { SyncButton } from '../carnets/ui/SyncPanel';
import { Icon } from '../components/Icon';
import { Empty, Notice, Spinner } from '../components/ui';

interface Data { notebooks: Notebook[]; pages: Map<string, Page[]>; touched: Record<string, number> }

function useLibrary(c: Carnets | null): Data | null {
  const [data, setData] = useState<Data | null>(null);
  useEffect(() => {
    if (!c) return;
    let alive = true;
    let timer = 0;
    const load = async () => {
      const [notebooks, all] = await Promise.all([c.store.notebooks(), c.store.allPages()]);
      const pages = new Map<string, Page[]>();
      for (const p of all.sort((a, b) => a.order - b.order)) (pages.get(p.notebookId) ?? pages.set(p.notebookId, []).get(p.notebookId)!).push(p);
      if (alive) setData({ notebooks, pages, touched: { ...c.store.touched() } });
    };
    void load();
    const off = c.store.subscribe(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 150);
    });
    return () => {
      alive = false;
      off();
      clearTimeout(timer);
    };
  }, [c]);
  return data;
}

const day = (t: number) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} Go` : `${Math.max(0.1, n / 1e6).toFixed(n > 1e7 ? 0 : 1)} Mo`);

type Modal =
  | { kind: 'new'; parentId?: string }
  | { kind: 'folder'; parentId?: string }
  | { kind: 'cover'; nb: Notebook }
  | { kind: 'rename'; nb: Notebook }
  | { kind: 'move'; nb: Notebook }
  | { kind: 'course' }
  | null;

export function CarnetsPage() {
  const { user } = useAuth();
  const { carnets, error } = useCarnets(user?.id);
  const data = useLibrary(carnets);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [modal, setModal] = useState<Modal>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>(() => (localStorage.getItem('rv-carnets-sort') === 'name' ? 'name' : 'recent'));
  const [busy, setBusy] = useState<{ label: string; done: number; total: number } | null>(null);
  const [flash, setFlash] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const [space, setSpace] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null);
  const [lastBackup, setLastBackup] = useState<number | null>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const folderId = params.get('dossier');
  const trash = params.get('corbeille') === '1';

  useEffect(() => {
    if (!carnets) return;
    void carnets.store.meta<number>('lastBackup').then((t) => setLastBackup(t ?? null));
    void (async () => {
      try {
        const e = await navigator.storage?.estimate?.();
        if (e?.quota) setSpace({ usage: e.usage ?? 0, quota: e.quota, persisted: (await navigator.storage.persisted?.()) ?? false });
      } catch {
        /* le navigateur ne le dit pas */
      }
    })();
  }, [carnets, data]);

  const byId = useMemo(() => new Map((data?.notebooks ?? []).map((n) => [n.id, n])), [data]);
  const folder = folderId ? byId.get(folderId) : undefined;
  const recency = useCallback((n: Notebook) => data?.touched[n.id] ?? n.createdAt, [data]);

  /** Dans la corbeille, directement ou par un dossier qui y est. */
  const inTrash = useCallback(
    (n: Notebook): boolean => {
      for (let cur: Notebook | undefined = n, i = 0; cur && i < 20; cur = cur.parentId ? byId.get(cur.parentId) : undefined, i++) if (cur.trashedAt) return true;
      return false;
    },
    [byId]
  );

  const shown = useMemo(() => {
    const all = data?.notebooks ?? [];
    const list = trash
      ? all.filter((n) => n.trashedAt)
      : query
        ? all.filter((n) => !inTrash(n) && n.name.toLocaleLowerCase('fr').includes(query.toLocaleLowerCase('fr')))
        : // Un carnet dont le dossier a disparu remonte à la racine plutôt que de devenir introuvable.
          all.filter((n) => !inTrash(n) && (folderId ? n.parentId === folderId : !n.parentId || !byId.has(n.parentId)));
    return list.sort(
      (a, b) => Number(b.type === 'folder') - Number(a.type === 'folder') || Number(!!b.favorite) - Number(!!a.favorite) || (sort === 'name' ? a.name.localeCompare(b.name, 'fr') : recency(b) - recency(a))
    );
  }, [data, trash, query, folderId, sort, byId, inTrash, recency]);

  /* La recherche dans le contenu : texte tapé et texte des PDF importés (l'écriture à la main n'est pas lue). */
  const [found, setFound] = useState<{ nb: Notebook; page: number; extract: string }[]>([]);
  useEffect(() => {
    const q = query.trim().toLocaleLowerCase('fr');
    if (!carnets || !data || q.length < 2) {
      setFound([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      const texts = new Map<string, string>();
      for (const e of await carnets.store.backend.getAll<Element>('elements')) {
        const text = e.deleted ? '' : e.type === 'text' ? e.text : e.type === 'table' ? (e.cells ?? []).filter(Boolean).join(' ') : '';
        if (text) texts.set(e.pageId, `${texts.get(e.pageId) ?? ''} ${text}`);
      }
      const out: typeof found = [];
      for (const [id, pages] of data.pages) {
        const nb = byId.get(id);
        if (!nb || inTrash(nb)) continue;
        pages.forEach((p, i) => {
          const text = `${texts.get(p.id) ?? ''} ${p.pdfText ?? ''}`;
          const at = text.toLocaleLowerCase('fr').indexOf(q);
          if (at >= 0 && out.length < 40) out.push({ nb, page: i, extract: text.slice(Math.max(0, at - 40), at + q.length + 60).trim() });
        });
      }
      if (alive) setFound(out);
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, carnets, data, byId, inTrash]);

  if (error) return <div className="page page--narrow"><Notice tone="red" title="Carnets indisponibles">{error}</Notice></div>;
  if (!carnets || !data) return <div className="page"><Spinner label="Ouverture des carnets…" /></div>;
  const { store, media } = carnets;

  async function run(label: string, task: (progress: (done: number, total: number) => void) => Promise<string | void>) {
    setFlash(null);
    setBusy({ label, done: 0, total: 0 });
    try {
      const text = await task((done, total) => setBusy({ label, done, total }));
      if (text) setFlash({ tone: 'green', text });
    } catch (e) {
      console.error(e);
      const full = (e as Error).name === 'QuotaExceededError';
      setFlash({ tone: 'red', text: full ? 'Il n’y a plus assez de place sur cet appareil.' : (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const parentId = folder && !trash ? folder.id : null;
  const moveTo = (id: string, to: string | null) => {
    const nb = byId.get(id);
    const target = to ? byId.get(to) : undefined;
    // Jamais un dossier dans lui-même (ni dans un de ses sous-dossiers).
    if (!nb || (nb.parentId ?? null) === to || (target && isInside(target, id, byId))) return;
    void store.updateNotebook(id, { parentId: to });
  };
  /** Glisser une carte sur un dossier (ou sur le fil d'Ariane) la range dedans. */
  const dropOn = (to: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('text/x-notebook')) return;
      e.preventDefault();
      e.stopPropagation();
    },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData('text/x-notebook');
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      moveTo(id, to);
    }
  });

  async function takeFiles(files: File[]) {
    for (const file of files) {
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        await run(`Import de ${file.name}`, async (p) => {
          await importPdf(store, await file.arrayBuffer(), file.name.replace(/\.pdf$/i, ''), { parentId }, p);
          return `« ${file.name} » est prêt à annoter.`;
        });
      } else if (/\.carnets$/i.test(file.name)) {
        await run('Restauration', async () => {
          const r = await readArchive(store, await file.arrayBuffer());
          const back = r.added + r.restored;
          return `Restauré : ${[back ? `${back} carnet(s) ou dossier(s) revenu(s)` : '', r.copied ? `${r.copied} déjà présent(s), ajouté(s) en copie` : ''].filter(Boolean).join(' ; ') || 'rien à ajouter'}.`;
        });
      } else setFlash({ tone: 'red', text: `« ${file.name} » : seuls les PDF et les sauvegardes .carnets sont acceptés ici (les images s'ajoutent depuis une page).` });
    }
  }
  function pick(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    void takeFiles(files);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    void takeFiles([...e.dataTransfer.files]);
  }

  async function backup(only?: Notebook, viaShare?: boolean) {
    await run('Sauvegarde', async () => {
      const blob = await writeArchive(store, only?.id);
      const name = `${only ? safeName(only.name) : 'carnets'}-${new Date().toLocaleDateString('sv-SE')}.carnets`;
      if (viaShare) await share(blob, name);
      else download(blob, name);
      if (!only) {
        await store.setMeta('lastBackup', Date.now());
        setLastBackup(Date.now());
      }
      return `Sauvegarde créée (${size(blob.size)}) : ${name}`;
    });
  }

  function menuFor(nb: Notebook): (MenuItem | 'sep')[] {
    if (trash) {
      return [
        { label: 'Restaurer', icon: 'refresh', onClick: () => void store.updateNotebook(nb.id, { trashedAt: null, parentId: nb.parentId && byId.get(nb.parentId) && !inTrash(byId.get(nb.parentId)!) ? nb.parentId : null }) },
        {
          label: 'Supprimer pour de bon',
          icon: 'trash',
          danger: true,
          onClick: () => {
            if (window.confirm(`Supprimer définitivement « ${nb.name} » ? Les notes seront perdues, sur les appareils synchronisés aussi.`)) void store.deleteForever(nb.id);
          }
        }
      ];
    }
    const items: (MenuItem | 'sep')[] = [
      ...(nb.type === 'folder'
        ? [
            { label: 'Nouveau carnet dedans', icon: 'plus' as const, onClick: () => setModal({ kind: 'new' as const, parentId: nb.id }) },
            { label: 'Nouveau sous-dossier', icon: 'folder' as const, onClick: () => setModal({ kind: 'folder' as const, parentId: nb.id }) }
          ]
        : [{ label: 'Couverture…', icon: 'notebook' as const, onClick: () => setModal({ kind: 'cover' as const, nb }) }]),
      { label: nb.type === 'folder' ? 'Renommer, couleur' : 'Renommer', icon: 'pen', onClick: () => setModal({ kind: 'rename', nb }) },
      { label: 'Déplacer…', icon: 'folder', onClick: () => setModal({ kind: 'move', nb }) },
      { label: nb.favorite ? 'Retirer des favoris' : 'Mettre en favori', icon: 'star', onClick: () => void store.updateNotebook(nb.id, { favorite: !nb.favorite }) }
    ];
    if (nb.type === 'notebook') {
      items.push(
        { label: 'Dupliquer', icon: 'copy', onClick: () => void run('Copie', async () => void (await store.duplicateNotebook(nb.id, `${nb.name} (copie)`))) },
        'sep',
        {
          label: 'Exporter en PDF',
          icon: 'file',
          onClick: () =>
            void run('Export PDF', async (p) => {
              const blob = await exportPdf(store, media, await store.pages(nb.id), undefined, p);
              download(blob, `${safeName(nb.name)}.pdf`);
              return 'PDF créé.';
            })
        }
      );
    }
    items.push({ label: 'Sauvegarder (.carnets)', icon: 'download', onClick: () => void backup(nb) }, 'sep', { label: 'Mettre à la corbeille', icon: 'trash', danger: true, onClick: () => void store.updateNotebook(nb.id, { trashedAt: Date.now() }) });
    return items;
  }

  const trail: Notebook[] = [];
  for (let cur = folder, i = 0; cur && i < 20; cur = cur.parentId ? byId.get(cur.parentId) : undefined, i++) trail.unshift(cur);
  const trashCount = data.notebooks.filter((n) => n.trashedAt).length;
  const children = (nb: Notebook) => data.notebooks.filter((n) => n.parentId === nb.id && !n.trashedAt);
  const inside = (nb: Notebook) => {
    const list = children(nb);
    const folders = list.filter((n) => n.type === 'folder').length, books = list.length - folders;
    return [folders ? `${folders} dossier${folders > 1 ? 's' : ''}` : '', books ? `${books} carnet${books > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ') || 'vide';
  };
  const cover = (nb: Notebook, width: number) => {
    const first = data.pages.get(nb.id)?.[0];
    if (nb.cover && nb.cover !== 'page') return <CoverArt style={nb.cover} color={nb.color} />;
    return first ? <Thumb store={store} media={media} page={first} version={data.touched[nb.id]} width={width} /> : null;
  };
  /** Les dossiers rangés comme ils le sont, avec leur profondeur, pour « Déplacer ». */
  const tree = (parent: string | null, depth: number): { folder: Notebook; depth: number }[] =>
    depth > 8
      ? []
      : data.notebooks
          .filter((f) => f.type === 'folder' && !inTrash(f) && (parent ? f.parentId === parent : !f.parentId || !byId.has(f.parentId)))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
          .flatMap((f) => [{ folder: f, depth }, ...tree(f.id, depth + 1)]);

  return (
    <div
      className={`page nb-library${drag ? ' nb-library--drop' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrag(false)}
      onDrop={drop}
    >
      {(trail.length > 0 || trash) && (
        <nav className="crumbs" aria-label="Fil d'Ariane">
          <Link to="/carnets" {...dropOn(null)}>Carnets</Link>
          {trash ? (
            <span>› Corbeille</span>
          ) : (
            trail.map((f) => (
              <span key={f.id}>
                › <Link to={`/carnets?dossier=${f.id}`} {...dropOn(f.id)}>{f.name}</Link>
              </span>
            ))
          )}
        </nav>
      )}
      <header className="page__head">
        <div>
          <h1>{trash ? 'Corbeille' : folder ? folder.name : 'Carnets'}</h1>
          <p className="page__lede">{trash ? 'Les carnets jetés restent ici tant que tu ne les supprimes pas pour de bon.' : 'Tes notes manuscrites, gardées sur cet appareil et synchronisées directement avec les tiens. Rien n’est envoyé au site.'}</p>
        </div>
        {!trash && (
          <div className="page__actions">
            <button type="button" className="btn btn--primary" onClick={() => setModal({ kind: 'new' })}><Icon name="plus" /> Nouveau carnet</button>
            <button type="button" className="btn" onClick={() => setModal({ kind: 'folder' })}><Icon name="folder" /> {folder ? 'Sous-dossier' : 'Dossier'}</button>
            <Menu
              label="Importer et sauvegarder"
              className="btn"
              items={[
                { label: 'Importer un PDF à annoter', icon: 'upload', onClick: () => pdfInput.current?.click() },
                { label: 'Annoter un support de cours', icon: 'book', onClick: () => setModal({ kind: 'course' }) },
                'sep',
                { label: 'Restaurer une sauvegarde', icon: 'refresh', onClick: () => backupInput.current?.click() },
                { label: 'Sauvegarder tous les carnets', icon: 'download', onClick: () => void backup() },
                ...(canShare(new Blob(['x'], { type: 'application/x-carnets' }), 'carnets.carnets') ? [{ label: 'Envoyer la sauvegarde (AirDrop, Bluetooth…)', icon: 'share' as const, onClick: () => void backup(undefined, true) }] : [])
              ]}
            >
              <Icon name="upload" /> Importer
            </Menu>
            <SyncButton sync={carnets.sync} />
          </div>
        )}
        {trash && trashCount > 0 && (
          <div className="page__actions">
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                if (window.confirm(`Supprimer définitivement les ${trashCount} élément(s) de la corbeille ?`)) void run('Suppression', async () => {
                  for (const n of data.notebooks.filter((x) => x.trashedAt)) await store.deleteForever(n.id);
                });
              }}
            >
              Vider la corbeille
            </button>
          </div>
        )}
      </header>

      <input ref={pdfInput} type="file" accept="application/pdf,.pdf" multiple hidden onChange={pick} />
      <input ref={backupInput} type="file" accept=".carnets,application/x-carnets" hidden onChange={pick} />

      {!window.isSecureContext && (
        <Notice tone="amber" title="Adresse en http">
          Sur cette adresse, le navigateur peut effacer les notes s’il manque de place et le site ne s’ouvre pas sans réseau. Sauvegarde régulièrement (menu « Importer »). En https, ce n’est plus le cas.
        </Notice>
      )}
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {busy && (
        <div className="notice notice--blue" role="status">
          <Icon name="clock" />
          <div className="notice__body">
            <strong>{busy.label}…</strong>
            {busy.total > 0 && <progress className="nb-progress" value={busy.done} max={busy.total} />}
          </div>
        </div>
      )}

      {!trash && data.notebooks.length > 0 && (
        <div className="nb-filters">
          <label className="nb-search">
            <Icon name="search" />
            <input type="search" placeholder="Chercher un carnet ou un mot tapé" aria-label="Chercher dans les carnets" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="segmented" role="group" aria-label="Tri">
            {(['recent', 'name'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={sort === k}
                onClick={() => {
                  setSort(k);
                  localStorage.setItem('rv-carnets-sort', k);
                }}
              >
                {k === 'recent' ? 'Récents' : 'Nom'}
              </button>
            ))}
          </div>
        </div>
      )}

      {shown.length ? (
        <ul className="nb-grid">
          {shown.map((nb) => {
            const pages = data.pages.get(nb.id)?.length ?? 0;
            const to = nb.type === 'folder' ? `/carnets?dossier=${nb.id}` : `/carnets/${nb.id}`;
            return (
              <li
                key={nb.id}
                className={`nb-card nb-card--${nb.type}`}
                style={{ ['--cover' as string]: nb.color }}
                draggable={!trash}
                onDragStart={(e) => e.dataTransfer.setData('text/x-notebook', nb.id)}
                {...(nb.type === 'folder' && !trash ? dropOn(nb.id) : {})}
              >
                <Link to={trash ? '#' : to} className="nb-card__open" draggable={false} onClick={(e) => trash && e.preventDefault()} aria-label={nb.name}>
                  <span className={`nb-card__cover${nb.type === 'notebook' && nb.cover && nb.cover !== 'page' ? ' nb-card__cover--art' : ''}`}>
                    {nb.type === 'folder' ? (
                      <span className="nb-folder">
                        <span className="nb-folder__peek">
                          {children(nb).filter((n) => n.type === 'notebook').slice(0, 3).map((n) => (
                            <span key={n.id} style={{ ['--cover' as string]: n.color }}>{cover(n, 70)}</span>
                          ))}
                        </span>
                        <span className="nb-folder__front"><Icon name="folder" /></span>
                      </span>
                    ) : (
                      cover(nb, 170)
                    )}
                  </span>
                </Link>
                <div className="nb-card__foot">
                  <div className="nb-card__text">
                    <strong>{nb.favorite && <Icon name="star" title="Favori" />}{nb.name}</strong>
                    <span>
                      {nb.type === 'folder' ? inside(nb) : `${pages} page${pages > 1 ? 's' : ''}`} · {day(recency(nb))}
                    </span>
                  </div>
                  <Menu label={`Actions : ${nb.name}`} icon="more" items={menuFor(nb)} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : query ? (
        !found.length && <Empty title="Aucun résultat">Aucun carnet ni texte tapé ne contient « {query} ».</Empty>
      ) : (
        <div className="sheet nb-empty">
          <Empty
            title={trash ? 'La corbeille est vide' : folder ? 'Ce dossier est vide' : 'Ton premier carnet'}
            action={
              trash ? (
                <Link className="btn" to="/carnets">Retour aux carnets</Link>
              ) : (
                <>
                  <button type="button" className="btn btn--primary" onClick={() => setModal({ kind: 'new' })}><Icon name="plus" /> Nouveau carnet</button>{' '}
                  <button type="button" className="btn" onClick={() => pdfInput.current?.click()}><Icon name="upload" /> Importer un PDF</button>
                </>
              )
            }
          >
            {trash ? undefined : 'Écris au stylet, au doigt ou à la souris : stylo, surligneur, formes, texte, images, PDF à annoter.'}
          </Empty>
        </div>
      )}

      {query && found.length > 0 && (
        <section className="sheet">
          <div className="sheet__head"><h2>Dans le contenu</h2></div>
          <ul className="nb-results">
            {found.map((r, i) => (
              <li key={i}>
                <Link to={`/carnets/${r.nb.id}?page=${r.page + 1}`}>
                  <strong>{r.nb.name}, page {r.page + 1}</strong>
                  <span>{r.extract}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!trash && !folder && (
        <footer className="nb-foot">
          <Link to="/carnets?corbeille=1" className="btn btn--quiet btn--sm"><Icon name="trash" /> Corbeille{trashCount ? ` (${trashCount})` : ''}</Link>
          <span>
            {space && `${size(space.usage)} occupés sur cet appareil${space.persisted ? ', protégés contre l’effacement automatique' : ''}. `}
            {lastBackup ? `Dernière sauvegarde complète : ${day(lastBackup)}.` : data.notebooks.length ? 'Pas encore de sauvegarde en fichier.' : ''}
          </span>
        </footer>
      )}
      {drag && <div className="nb-drop" aria-hidden>Dépose ici des PDF ou une sauvegarde .carnets</div>}

      {modal?.kind === 'new' && (
        <NewNotebook
          onClose={() => setModal(null)}
          onCreate={async (input) => {
            setModal(null);
            const nb = await store.createNotebook({ ...input, parentId: modal.parentId ?? parentId });
            navigate(`/carnets/${nb.id}`);
          }}
        />
      )}
      {modal?.kind === 'folder' && (
        <NameDialog
          title="Nouveau dossier"
          initial=""
          color={COVER_COLORS[1]!}
          action="Créer"
          onClose={() => setModal(null)}
          onDone={async (name, color) => {
            const into = modal.parentId ?? parentId;
            setModal(null);
            await store.createNotebook({ name, color, type: 'folder', parentId: into });
            setParams(into ? { dossier: into } : {});
          }}
        />
      )}
      {modal?.kind === 'rename' && (
        <NameDialog
          title="Renommer"
          initial={modal.nb.name}
          color={modal.nb.color}
          action="Enregistrer"
          onClose={() => setModal(null)}
          onDone={async (name, color) => {
            setModal(null);
            await store.updateNotebook(modal.nb.id, { name, color });
          }}
        />
      )}
      {modal?.kind === 'cover' && (
        <CoverDialog
          nb={modal.nb}
          onClose={() => setModal(null)}
          onDone={async (style, color) => {
            setModal(null);
            await store.updateNotebook(modal.nb.id, { cover: style, color });
          }}
        />
      )}
      {modal?.kind === 'move' && (
        <Dialog title={`Déplacer « ${modal.nb.name} »`} onClose={() => setModal(null)}>
          <ul className="nb-choices">
            {[null, ...tree(null, 1)].map((row) => {
              const f = row?.folder;
              if (f && isInside(f, modal.nb.id, byId)) return null;
              return (
                <li key={f?.id ?? 'root'}>
                  <button
                    type="button"
                    style={{ paddingLeft: 10 + (row?.depth ?? 0) * 20 }}
                    disabled={(modal.nb.parentId ?? null) === (f?.id ?? null)}
                    onClick={() => {
                      moveTo(modal.nb.id, f?.id ?? null);
                      setModal(null);
                    }}
                  >
                    <Icon name={f ? 'folder' : 'notebook'} /> <span>{f?.name ?? 'Racine des carnets'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialog>
      )}
      {modal?.kind === 'course' && (
        <CoursePicker
          onClose={() => setModal(null)}
          onPick={(subject, path, name) => {
            setModal(null);
            void run(`Import de ${name}`, async (p) => {
              const res = await fetch(`/api/sources/${subject}/${path.split('/').map(encodeURIComponent).join('/')}`, { credentials: 'same-origin' });
              if (!res.ok) throw new Error('Ce support n’a pas pu être téléchargé.');
              const id = await importPdf(store, await res.arrayBuffer(), name, { parentId }, p);
              navigate(`/carnets/${id}`);
            });
          }}
        />
      )}
    </div>
  );
}

/** `folder` est-il `id` ou rangé dedans ? (On ne déplace pas un dossier dans lui-même.) */
function isInside(folder: Notebook, id: string, byId: Map<string, Notebook>): boolean {
  for (let cur: Notebook | undefined = folder, i = 0; cur && i < 20; cur = cur.parentId ? byId.get(cur.parentId) : undefined, i++) if (cur.id === id) return true;
  return false;
}

function CoverColors({ value, onChange }: { value: string; onChange(c: string): void }) {
  return (
    <div className="nb-swatches" role="group" aria-label="Couleur">
      {COVER_COLORS.map((c, i) => (
        <button key={c} type="button" className="nb-swatch" style={{ background: c }} aria-pressed={value === c} aria-label={`Couleur ${i + 1}`} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

function CoverPicker({ cover, color, onCover, onColor }: { cover: string; color: string; onCover(v: string): void; onColor(c: string): void }) {
  return (
    <>
      <div className="nb-field">
        <span>Couleur</span>
        <CoverColors value={color} onChange={onColor} />
      </div>
      <div className="nb-field">
        <span>Couverture</span>
        <div className="nb-covers" role="group" aria-label="Couverture">
          {[...COVERS, { id: 'page', label: 'Première page' }].map((c) => (
            <button key={c.id} type="button" aria-pressed={cover === c.id} onClick={() => onCover(c.id)}>
              <span className="nb-covers__art">{c.id === 'page' ? <Icon name="file" /> : <CoverArt style={c.id} color={color} />}</span>
              {c.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function CoverDialog({ nb, onClose, onDone }: { nb: Notebook; onClose(): void; onDone(cover: string, color: string): void }) {
  const [cover, setCover] = useState(nb.cover ?? 'page');
  const [color, setColor] = useState(nb.color);
  return (
    <Dialog title="Couverture" onClose={onClose} wide>
      <div className="nb-form">
        <CoverPicker cover={cover} color={color} onCover={setCover} onColor={setColor} />
        <button type="button" className="btn btn--primary" onClick={() => onDone(cover, color)}>Enregistrer</button>
      </div>
    </Dialog>
  );
}

function NameDialog({ title, initial, color, action, onClose, onDone }: { title: string; initial: string; color?: string; action: string; onClose(): void; onDone(name: string, color: string): void }) {
  const [name, setName] = useState(initial);
  const [shade, setShade] = useState(color ?? COVER_COLORS[0]!);
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="nb-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onDone(name.trim(), shade);
        }}
      >
        <label className="nb-field">
          <span>Nom</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        </label>
        {color && (
          <div className="nb-field">
            <span>Couleur</span>
            <CoverColors value={shade} onChange={setShade} />
          </div>
        )}
        <button type="submit" className="btn btn--primary" disabled={!name.trim()}>{action}</button>
      </form>
    </Dialog>
  );
}

interface NewInput { name: string; color: string; cover: string; paper: PaperKind; paperColor: PaperColor; landscape: boolean }

function NewNotebook({ onClose, onCreate }: { onClose(): void; onCreate(v: NewInput): void }) {
  const [v, setV] = useState<NewInput>({ name: '', color: COVER_COLORS[0]!, cover: 'reliure', paper: 'ruled', paperColor: 'white', landscape: false });
  const set = (patch: Partial<NewInput>) => setV((x) => ({ ...x, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCreate(v);
  };
  return (
    <Dialog title="Nouveau carnet" onClose={onClose} wide>
      <form className="nb-form" onSubmit={submit}>
        <label className="nb-field">
          <span>Nom</span>
          <input className="input" value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} placeholder="Réseaux, cours 3" autoFocus />
        </label>
        <CoverPicker cover={v.cover} color={v.color} onCover={(cover) => set({ cover })} onColor={(color) => set({ color })} />
        <div className="nb-field">
          <span>Format</span>
          <div className="segmented" role="group" aria-label="Format">
            <button type="button" aria-pressed={!v.landscape} onClick={() => set({ landscape: false })}>Portrait</button>
            <button type="button" aria-pressed={v.landscape} onClick={() => set({ landscape: true })}>Paysage</button>
          </div>
        </div>
        <PaperChoice paper={v.paper} paperColor={v.paperColor} landscape={v.landscape} onPaper={(paper) => set({ paper })} onColor={(paperColor) => set({ paperColor })} />
        <div className="nb-dialog__foot">
          <button type="submit" className="btn btn--primary">Créer le carnet</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Un PDF de cours du site, copié sur l'appareil pour écrire dessus. */
function CoursePicker({ onClose, onPick }: { onClose(): void; onPick(subject: string, path: string, name: string): void }) {
  const [subjects, setSubjects] = useState<{ id: string; name: string }[] | null>(null);
  const [subject, setSubject] = useState('');
  const [files, setFiles] = useState<{ path: string; pages: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ subjects: { id: string; name: string }[] }>('/subjects').then((r) => setSubjects(r.subjects), (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!subject) return;
    setFiles(null);
    api.get<{ sources: { path: string; pages: number }[] }>(`/subjects/${subject}`).then((r) => setFiles(r.sources), (e: Error) => setError(e.message));
  }, [subject]);
  return (
    <Dialog title="Annoter un support de cours" onClose={onClose} wide>
      {error && <p className="nb-warn">{error}</p>}
      <label className="nb-field">
        <span>Matière</span>
        <select className="input" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!subjects}>
          <option value="">{subjects ? 'Choisir…' : 'Chargement…'}</option>
          {subjects?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {subject && !files && !error && <Spinner />}
      {files && !files.length && <p className="nb-hint">Aucun PDF pour cette matière. Pour annoter le tien, utilise « Importer un PDF à annoter ».</p>}
      <ul className="nb-choices">
        {files?.map((f) => (
          <li key={f.path}>
            <button type="button" onClick={() => onPick(subject, f.path, f.path.split('/').pop()!.replace(/\.pdf$/i, ''))}>
              <Icon name="file" />
              <span>{f.path.replace(/\.pdf$/i, '')}</span>
              <small>{f.pages} p.</small>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
