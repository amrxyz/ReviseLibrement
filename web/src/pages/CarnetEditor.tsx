/** L'éditeur d'un carnet, en plein écran : la barre d'outils, les pages en miniatures et la zone d'écriture (carnets/engine.ts). */
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { writeArchive } from '../carnets/archive';
import { DEFAULT_SETTINGS, Engine, hasClipboard, type EngineState, type Settings, type Tool } from '../carnets/engine';
import { download, exportPdf, exportPng, importPdf, safeName } from '../carnets/files';
import { useCarnets, type Carnets } from '../carnets/open';
import { HIGHLIGHT_COLORS, PEN_COLORS, type Notebook, type PaperColor, type PaperKind, type ShapeKind } from '../carnets/types';
import { Dialog, Menu, Swatches, Thumb } from '../carnets/ui/common';
import { PageGrid } from '../carnets/ui/PageGrid';
import { instantPress, lockPageZoom } from '../carnets/ui/press';
import { SyncButton } from '../carnets/ui/SyncPanel';
import { Icon, type IconName } from '../components/Icon';
import { Spinner } from '../components/ui';
import { PaperChoice } from '../carnets/ui/PaperChoice';

const TOOLS: { id: Tool; icon: IconName; label: string; key: string }[] = [
  { id: 'pen', icon: 'pen', label: 'Stylo', key: 'p' },
  { id: 'highlighter', icon: 'highlighter', label: 'Surligneur', key: 'h' },
  { id: 'eraser', icon: 'eraser', label: 'Gomme', key: 'e' },
  { id: 'lasso', icon: 'lasso', label: 'Lasso (sélectionner)', key: 'l' },
  { id: 'shape', icon: 'shapes', label: 'Formes', key: 's' },
  { id: 'table', icon: 'table', label: 'Tableau', key: 'b' },
  { id: 'text', icon: 'type', label: 'Texte', key: 't' },
  { id: 'tape', icon: 'tape', label: 'Cache (pour s’interroger)', key: 'c' },
  { id: 'laser', icon: 'laser', label: 'Pointeur laser', key: 'r' },
  { id: 'hand', icon: 'hand', label: 'Déplacer la page', key: 'm' }
];

const SHAPES: { id: ShapeKind; icon: IconName; label: string }[] = [
  { id: 'line', icon: 'line', label: 'Ligne' },
  { id: 'arrow', icon: 'arrowShape', label: 'Flèche' },
  { id: 'rect', icon: 'rect', label: 'Rectangle' },
  { id: 'ellipse', icon: 'ellipse', label: 'Ellipse' },
  { id: 'triangle', icon: 'triangle', label: 'Triangle' }
];

const SETTINGS_KEY = 'rv-carnet-tools';
function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
    const out = { ...DEFAULT_SETTINGS } as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(raw)) {
      const d = out[k];
      if (d === undefined) continue;
      out[k] = typeof d === 'object' && d && typeof v === 'object' && v ? { ...d, ...v } : typeof v === typeof d ? v : d;
    }
    return out as unknown as Settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function CarnetEditorPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { carnets, error } = useCarnets(user?.id);
  if (error) return <div className="nb-center"><p>{error}</p><Link className="btn" to="/carnets">Retour</Link></div>;
  if (!carnets) return <div className="nb-center"><Spinner label="Ouverture du carnet…" /></div>;
  return <Editor key={id} carnets={carnets} id={id} />;
}

function Editor({ carnets, id }: { carnets: Carnets; id: string }) {
  const { store, media, sync } = carnets;
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const options = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [notebook, setNotebook] = useState<Notebook | null>(null);
  // Sur une tablette la feuille d'abord : la liste des pages ne s'ouvre seule que sur un grand écran à souris.
  const [panel, setPanel] = useState(() => window.innerWidth >= 1100 && !window.matchMedia('(pointer: coarse)').matches);
  /** Plein écran d'écriture : tous les îlots disparaissent. */
  const [focus, setFocus] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const layout = useRef<() => void>(() => undefined);
  const [dialog, setDialog] = useState<'paper' | 'rename' | 'keys' | 'pages' | null>(null);
  const [showOptions, setShowOptions] = useState(true);
  const [toolsBottom, setToolsBottom] = useState(() => readFlag(BAR_KEY));
  /** « Page supprimée — Annuler », quelques secondes. */
  const [removed, setRemoved] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [tapesOpen, setTapesOpen] = useState(false);
  const [params, setParams] = useSearchParams();

  // Boutons fiables au stylet et au doigt, et pincement réservé au carnet.
  useEffect(() => {
    const press = instantPress();
    const lock = lockPageZoom();
    return () => {
      press();
      lock();
    };
  }, []);

  useEffect(() => {
    if (!removed) return;
    const t = setTimeout(() => setRemoved(0), 6000);
    return () => clearTimeout(t);
  }, [removed]);

  useEffect(() => {
    const e = new Engine(host.current!, store, media, id, setState);
    engine.current = e;
    // La feuille occupe tout l'écran et les îlots flottent dessus : en haut et en bas du carnet, on laisse leur place.
    const box = stage.current!;
    const room = () => {
      const edge = box.getBoundingClientRect();
      let top = 12, bottom = 12;
      for (const el of box.parentElement!.parentElement!.querySelectorAll<HTMLElement>('.nb-island, .nb-options, .nb-corner')) {
        const r = el.getBoundingClientRect();
        if (!r.height) continue;
        if (r.top - edge.top < edge.height / 2) top = Math.max(top, r.bottom - edge.top + 10);
        else bottom = Math.max(bottom, edge.bottom - r.top + 10);
      }
      e.setInset(top, bottom);
    };
    room();
    const watch = new ResizeObserver(room);
    watch.observe(options.current!);
    watch.observe(box);
    layout.current = room;
    host.current!.focus({ preventScroll: true });
    return () => {
      watch.disconnect();
      e.destroy();
      engine.current = null;
    };
  }, [store, media, id]);

  useEffect(() => {
    layout.current();
  }, [focus, toolsBottom, state?.ready]);

  useEffect(() => {
    engine.current?.setSettings(settings);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* stockage indisponible */
    }
  }, [settings, state?.ready]);

  useEffect(() => {
    const load = () => void store.notebook(id).then((n) => setNotebook(n ?? null));
    load();
    return store.subscribe((e) => e.notebooks.has(id) && load());
  }, [store, id]);

  // Un résultat de recherche mène à une page précise.
  useEffect(() => {
    const page = Number(params.get('page'));
    if (!state?.ready || !page) return;
    engine.current?.goToPage(page - 1);
    setParams({}, { replace: true });
  }, [state?.ready, params, setParams]);

  const update = useCallback(<K extends keyof Settings>(key: K, patch: Settings[K] | Partial<Settings[K] & object>) => {
    setSettings((s) => ({ ...s, [key]: typeof s[key] === 'object' ? { ...(s[key] as object), ...(patch as object) } : patch }));
  }, []);
  const tool = useCallback((t: Tool) => {
    setShowOptions(true);
    setSettings((s) => ({ ...s, tool: t }));
  }, []);
  const removePages = (ids: string[]) => {
    void engine.current?.deletePages(ids).then(() => setRemoved(ids.length));
  };

  const paste = useCallback(() => {
    if (engine.current?.paste()) tool('lasso');
  }, [tool]);
  const addImage = useCallback(
    async (files: Iterable<File>) => {
      for (const f of files) if (f.type.startsWith('image/')) await engine.current?.insertImage(f);
      tool('lasso');
    },
    [tool]
  );

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable], .nb-dialog, .nb-menu');
    const onKey = (ev: KeyboardEvent) => {
      const e = engine.current;
      if (!e || typing(ev.target)) return;
      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();
      const done = () => ev.preventDefault();
      if (mod && key === 'z') {
        done();
        void (ev.shiftKey ? e.redo() : e.undo());
      } else if (mod && key === 'y') {
        done();
        void e.redo();
      } else if (mod && key === 'a') {
        done();
        tool('lasso');
        setTimeout(() => e.selectAll(), 0);
      } else if (mod && key === 'c' && e.hasSelection) {
        done();
        e.copy();
      } else if (mod && key === 'x' && e.hasSelection) {
        done();
        e.cut();
      } else if (mod && key === 'd' && e.hasSelection) {
        done();
        e.duplicate();
      } else if (mod && (key === '+' || key === '=')) {
        done();
        e.zoomAt(1.2);
      } else if (mod && key === '-') {
        done();
        e.zoomAt(1 / 1.2);
      } else if (mod && key === '0') {
        done();
        e.fitWidth();
      } else if (mod) return;
      else if (key === ' ') {
        if (ev.target instanceof HTMLButtonElement) return;
        done();
        e.setSpace(true);
      } else if (key === 'delete' || key === 'backspace') {
        done();
        e.remove();
      } else if (key === 'escape') e.clearSelection();
      else if (key.startsWith('arrow') && e.hasSelection) {
        done();
        const step = ev.shiftKey ? 10 : 2;
        e.nudge(key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0, key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0);
      } else if (key === 'pagedown' || key === 'arrowright') {
        done();
        e.stepPage(1);
      } else if (key === 'pageup' || key === 'arrowleft') {
        done();
        e.stepPage(-1);
      } else {
        const t = TOOLS.find((x) => x.key === key);
        if (t) {
          done();
          tool(t.id);
        }
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => ev.key === ' ' && engine.current?.setSpace(false);
    // Coller : une image ou du texte venus d'ailleurs, sinon ce qu'on a copié dans un carnet.
    const onPaste = (ev: ClipboardEvent) => {
      if (typing(ev.target)) return;
      const images = [...(ev.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      const text = ev.clipboardData?.getData('text/plain');
      ev.preventDefault();
      if (images.length) void addImage(images);
      else if (hasClipboard()) paste();
      else if (text) {
        engine.current?.insertText(text.slice(0, 5000));
        tool('lasso');
      }
    };
    const onHide = () => void engine.current?.flush();
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('paste', onPaste);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [tool, paste, addImage]);

  const pages = state?.pages ?? [];
  const index = state?.pageIndex ?? 0;
  const page = pages[index];
  const name = notebook?.name ?? 'Carnet';

  async function run(label: string, task: (progress: (d: number, t: number) => void) => Promise<void>) {
    setBusy(`${label}…`);
    try {
      await engine.current?.flush();
      await task((d, t) => setBusy(`${label}… ${d} / ${t}`));
    } catch (e) {
      console.error(e);
      window.alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function onDrop(ev: DragEvent) {
    ev.preventDefault();
    const files = [...ev.dataTransfer.files];
    const pdf = files.find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdf) void insertPdf(pdf);
    else void addImage(files);
  }
  const insertPdf = (file: File) =>
    run('Import du PDF', async (p) => {
      await importPdf(store, await file.arrayBuffer(), file.name, { into: { notebookId: id, after: index } }, p);
      await engine.current?.showNewPages();
    });
  const pickPdf = (ev: ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    ev.target.value = '';
    if (f) void insertPdf(f);
  };

  if (state?.missing) {
    return (
      <div className="nb-center">
        <p>Ce carnet n’existe plus sur cet appareil (ou il est dans la corbeille).</p>
        <Link className="btn btn--primary" to="/carnets">Retour aux carnets</Link>
      </div>
    );
  }

  const toolButton = (t: (typeof TOOLS)[number]) => (
    <button key={t.id} type="button" className="nb-tool" aria-pressed={settings.tool === t.id} title={`${t.label} (${t.key.toUpperCase()})`} aria-label={t.label} onClick={() => (settings.tool === t.id ? setShowOptions((v) => !v) : tool(t.id))}>
      <Icon name={t.icon} />
    </button>
  );

  return (
    <div className="nb" data-tools={toolsBottom ? 'bottom' : 'top'} data-focus={focus || undefined}>
      <header className="nb-bar">
        <div className="nb-island nb-bar__start">
          <Link to={notebook?.parentId ? `/carnets?dossier=${notebook.parentId}` : '/carnets'} className="nb-tool" aria-label="Retour aux carnets" title="Retour aux carnets"><Icon name="chevronLeft" /></Link>
          <button type="button" className="nb-title" onClick={() => setDialog('rename')} title="Renommer le carnet">{name}</button>
        </div>
        <div className="nb-island nb-tools" role="toolbar" aria-label="Outils">
          {TOOLS.map(toolButton)}
          <button type="button" className="nb-tool" title="Ajouter une image" aria-label="Ajouter une image" onClick={() => imageInput.current?.click()}><Icon name="image" /></button>
        </div>
        <div className="nb-island nb-bar__end">
          <button type="button" className="nb-tool" disabled={!state?.canUndo} onClick={() => void engine.current?.undo()} aria-label="Annuler" title="Annuler (Ctrl+Z, ou toucher à deux doigts)"><Icon name="undo" /></button>
          <button type="button" className="nb-tool" disabled={!state?.canRedo} onClick={() => void engine.current?.redo()} aria-label="Rétablir" title="Rétablir (Ctrl+Y, ou toucher à trois doigts)"><Icon name="redo" /></button>
          <button type="button" className="nb-tool" aria-pressed={panel} onClick={() => setPanel((v) => !v)} aria-label="Pages" title="Pages"><Icon name="pages" /></button>
          <SyncButton sync={sync} compact />
          <Menu
            label="Plus d'actions"
            icon="more"
            items={[
              { label: 'Écrire en plein écran', icon: 'fit', onClick: () => setFocus(true) },
              { label: 'Renommer le carnet', icon: 'pen', onClick: () => setDialog('rename') },
              'sep',
              { label: 'Ajouter une page après', icon: 'plus', onClick: () => void engine.current?.addPage(index) },
              { label: 'Modèles de feuilles…', icon: 'notebook', onClick: () => setDialog('paper') },
              { label: 'Marquer cette page', icon: 'bookmark', checked: !!page?.bookmarked, onClick: () => void engine.current?.updatePage(index, { bookmarked: !page?.bookmarked }) },
              { label: 'Dupliquer la page', icon: 'copy', onClick: () => void engine.current?.duplicatePage(index) },
              { label: 'Supprimer la page', icon: 'trash', danger: true, onClick: () => page && removePages([page.id]) },
              { label: 'Toutes les pages…', icon: 'pages', onClick: () => setDialog('pages') },
              'sep',
              { label: 'Coller', icon: 'paste', disabled: !hasClipboard(), onClick: paste },
              { label: 'Insérer un PDF après cette page', icon: 'upload', onClick: () => pdfInput.current?.click() },
              {
                label: 'Exporter le carnet en PDF',
                icon: 'file',
                onClick: () => void run('Export PDF', async (p) => download(await exportPdf(store, media, await store.pages(id), undefined, p), `${safeName(name)}.pdf`))
              },
              {
                label: 'Exporter la page en image',
                icon: 'image',
                onClick: () =>
                  void run('Export', async () => {
                    const c = await engine.current?.pageContent(index);
                    if (c) download(await exportPng(media, c.page, c.elements, c.revealed), `${safeName(name)}-page-${index + 1}.png`);
                  })
              },
              { label: 'Sauvegarder ce carnet (.carnets)', icon: 'download', onClick: () => void run('Sauvegarde', async () => download(await writeArchive(store, id), `${safeName(name)}.carnets`)) },
              'sep',
              {
                label: tapesOpen ? 'Recouvrir les réponses' : 'Découvrir toutes les réponses',
                icon: 'eye',
                onClick: () => {
                  engine.current?.toggleTapes(!tapesOpen);
                  setTapesOpen(!tapesOpen);
                }
              },
              { label: 'Dessiner au doigt', icon: 'hand', checked: settings.finger === 'draw' || (settings.finger === 'auto' && !state?.penSeen), onClick: () => update('finger', settings.finger === 'draw' || (settings.finger === 'auto' && !state?.penSeen) ? 'pan' : 'draw') },
              { label: 'Forme nette en maintenant le trait', icon: 'shapes', checked: settings.holdShape, onClick: () => update('holdShape', !settings.holdShape) },
              { label: 'Gribouiller pour effacer', icon: 'eraser', checked: settings.scribble, onClick: () => update('scribble', !settings.scribble) },
              ...(window.innerWidth >= 720
                ? [{ label: 'Outils en bas', icon: 'panel' as const, checked: toolsBottom, onClick: () => { writeFlag(BAR_KEY, !toolsBottom); setToolsBottom(!toolsBottom); } }]
                : []),
              ...(document.fullscreenEnabled ? [{ label: 'Plein écran', icon: 'fit' as const, onClick: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()) }] : []),
              { label: 'Raccourcis et gestes', icon: 'keyboard', onClick: () => setDialog('keys') }
            ]}
          />
        </div>
      </header>

      <div className="nb-main">
        {panel && state && (
          <aside className="nb-pages" aria-label="Pages du carnet">
            <ol>
              {pages.map((p, i) => (
                <li
                  key={p.id}
                  className={i === index ? 'nb-pageitem nb-pageitem--on' : 'nb-pageitem'}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/x-page', String(i))}
                  onDragOver={(e) => e.dataTransfer.types.includes('text/x-page') && e.preventDefault()}
                  onDrop={(e) => {
                    const from = e.dataTransfer.getData('text/x-page');
                    if (from) void engine.current?.movePage(Number(from), i);
                  }}
                >
                  <button
                    type="button"
                    className="nb-pageitem__open"
                    aria-label={`Page ${i + 1}`}
                    aria-current={i === index ? 'page' : undefined}
                    onClick={() => {
                      engine.current?.goToPage(i, true);
                      if (window.innerWidth < 720) setPanel(false);
                    }}
                  >
                    <Thumb store={store} media={media} page={p} version={state.versions[p.id]} />
                  </button>
                  <div className="nb-pageitem__foot">
                    <span>{p.bookmarked && <Icon name="bookmark" title="Marquée" />}{i + 1}</span>
                    <Menu
                      label={`Actions de la page ${i + 1}`}
                      icon="more"
                      items={[
                        { label: 'Monter', icon: 'chevronLeft', disabled: i === 0, onClick: () => void engine.current?.movePage(i, i - 1) },
                        { label: 'Descendre', icon: 'chevronRight', disabled: i === pages.length - 1, onClick: () => void engine.current?.movePage(i, i + 1) },
                        { label: 'Ajouter une page après', icon: 'plus', onClick: () => void engine.current?.addPage(i) },
                        { label: 'Dupliquer', icon: 'copy', onClick: () => void engine.current?.duplicatePage(i) },
                        { label: p.bookmarked ? 'Retirer la marque' : 'Marquer', icon: 'bookmark', onClick: () => void engine.current?.updatePage(i, { bookmarked: !p.bookmarked }) },
                        'sep',
                        { label: 'Supprimer', icon: 'trash', danger: true, onClick: () => removePages([p.id]) }
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn--sm" onClick={() => void engine.current?.addPage()}><Icon name="plus" /> Page</button>
          </aside>
        )}

        <div ref={stage} className="nb-stage" onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={onDrop}>
          <div ref={host} className="nb-host" tabIndex={0} data-tool={settings.tool} role="application" aria-label={`Zone d'écriture du carnet ${name}`} />
          {focus && (
            <button type="button" className="nb-island nb-focus" onClick={() => setFocus(false)} aria-label="Montrer les outils" title="Montrer les outils"><Icon name="pen" /></button>
          )}
          <div ref={options} className="nb-options" hidden={!showOptions || focus}><ToolOptions settings={settings} update={update} onPaste={paste} /></div>

          {state?.selection && (
            <div
              className="nb-selmenu"
              style={{ left: state.selection.x + state.selection.w / 2, top: state.selection.y > 120 ? state.selection.y - 56 : state.selection.y + state.selection.h + 14 }}
              role="toolbar"
              aria-label="Sélection"
            >
              <button type="button" className="nb-tool" onClick={() => engine.current?.copy()} aria-label="Copier" title="Copier"><Icon name="copy" /></button>
              <button type="button" className="nb-tool" onClick={() => engine.current?.cut()} aria-label="Couper" title="Couper"><Icon name="cut" /></button>
              <button type="button" className="nb-tool" onClick={() => engine.current?.duplicate()} aria-label="Dupliquer" title="Dupliquer"><Icon name="pages" /></button>
              <button type="button" className="nb-tool" onClick={() => engine.current?.toFront()} aria-label="Au premier plan" title="Au premier plan"><Icon name="front" /></button>
              {state.selection.table && (
                <Menu
                  label="Lignes et colonnes"
                  icon="table"
                  items={[
                    { label: 'Ajouter une ligne', icon: 'plus', onClick: () => engine.current?.tableResize(1, 0) },
                    { label: 'Ajouter une colonne', icon: 'plus', onClick: () => engine.current?.tableResize(0, 1) },
                    { label: 'Retirer une ligne', icon: 'minus', onClick: () => engine.current?.tableResize(-1, 0) },
                    { label: 'Retirer une colonne', icon: 'minus', onClick: () => engine.current?.tableResize(0, -1) },
                    'sep',
                    { label: 'En-tête', icon: 'table', onClick: () => engine.current?.tableHeader() }
                  ]}
                />
              )}
              {state.selection.text && <button type="button" className="nb-tool" onClick={() => engine.current?.editSelectedText()} aria-label="Modifier le texte" title="Modifier le texte"><Icon name="type" /></button>}
              {state.selection.recolorable && (
                <Menu
                  label="Couleur"
                  icon="highlighter"
                  items={PEN_COLORS.slice(0, 7).map((c, i) => ({ label: ['Encre', 'Bleu', 'Rouge', 'Vert', 'Violet', 'Orange', 'Canard'][i]!, onClick: () => engine.current?.recolor(c) }))}
                />
              )}
              <button type="button" className="nb-tool nb-tool--danger" onClick={() => engine.current?.remove()} aria-label="Supprimer" title="Supprimer"><Icon name="trash" /></button>
            </div>
          )}

          {state && (
            <div className="nb-corner">
              <button type="button" className="nb-tool" onClick={() => engine.current?.stepPage(-1)} disabled={index === 0} aria-label="Page précédente"><Icon name="chevronLeft" /></button>
              <button type="button" className="nb-corner__n" onClick={() => setDialog('pages')} aria-label="Toutes les pages" title="Toutes les pages"><span key={`${index}-${pages.length}`} className="nb-pop">{Math.min(index + 1, pages.length)} / {pages.length}</span></button>
              <button type="button" className="nb-tool" onClick={() => engine.current?.stepPage(1)} disabled={index >= pages.length - 1} aria-label="Page suivante"><Icon name="chevronRight" /></button>
              <span className="nb-corner__zoom">
                <button type="button" className="nb-tool nb-corner__step" onClick={() => engine.current?.zoomAt(1 / 1.25)} aria-label="Dézoomer"><Icon name="minus" /></button>
                <Menu
                  label="Zoom"
                  className="nb-corner__n"
                  items={[
                    { label: 'Ajuster à la largeur', icon: 'fit', onClick: () => engine.current?.fitWidth() },
                    { label: 'Page entière', icon: 'file', onClick: () => engine.current?.fitPage() },
                    'sep',
                    ...[0.75, 1, 1.5, 2, 3, 4].map((z) => ({ label: `${z * 100} %`, onClick: () => engine.current?.zoomTo(z) }))
                  ]}
                >
                  {Math.round(state.zoom * 100)} %
                </Menu>
                <button type="button" className="nb-tool nb-corner__step" onClick={() => engine.current?.zoomAt(1.25)} aria-label="Zoomer"><Icon name="plus" /></button>
              </span>
            </div>
          )}
          {!state?.ready && <div className="nb-center nb-center--over"><Spinner /></div>}
          {removed > 0 && !busy && !state?.error && dialog !== 'pages' && (
            <div className="nb-toast nb-toast--action" role="status">
              <span>{removed > 1 ? `${removed} pages supprimées` : 'Page supprimée'}</span>
              <button type="button" onClick={() => { void engine.current?.undo(); setRemoved(0); }}>Annuler</button>
            </div>
          )}
          {(busy || state?.error) && <div className={`nb-toast${state?.error ? ' nb-toast--error' : ''}`} role="status">{state?.error ?? busy}</div>}
        </div>
      </div>

      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void addImage(files);
        }}
      />
      <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden onChange={pickPdf} />

      {dialog === 'pages' && state && (
        <PageGrid
          store={store}
          media={media}
          pages={pages}
          versions={state.versions}
          current={index}
          canUndo={state.canUndo}
          onClose={() => setDialog(null)}
          onOpen={(i) => {
            setDialog(null);
            engine.current?.goToPage(i, true);
          }}
          onAdd={() => void engine.current?.addPage()}
          onDelete={(ids) => void engine.current?.deletePages(ids)}
          onDuplicate={(i) => void engine.current?.duplicatePage(i)}
          onMove={(from, to) => void engine.current?.movePage(from, to)}
          onMark={(i, bookmarked) => void engine.current?.updatePage(i, { bookmarked })}
          onUndo={() => void engine.current?.undo()}
        />
      )}
      {dialog === 'rename' && (
        <Dialog title="Renommer le carnet" onClose={() => setDialog(null)}>
          <form
            className="nb-form"
            onSubmit={(e) => {
              e.preventDefault();
              const value = String(new FormData(e.currentTarget).get('name') ?? '').trim();
              if (value) void store.updateNotebook(id, { name: value });
              setDialog(null);
            }}
          >
            <label className="nb-field">
              <span>Nom</span>
              <input className="input" name="name" defaultValue={name} maxLength={80} autoFocus />
            </label>
            <button type="submit" className="btn btn--primary">Enregistrer</button>
          </form>
        </Dialog>
      )}
      {dialog === 'paper' && page && (
        <PaperDialog
          paper={page.paper}
          paperColor={page.paperColor}
          onClose={() => setDialog(null)}
          landscape={page.w > page.h}
          onApply={async (paper, paperColor, to) => {
            setDialog(null);
            if (to === 'new') return void (await engine.current?.addPage(index, { paper, paperColor }));
            if (to === 'all') for (let i = 0; i < pages.length; i++) { if (!pages[i]!.pdf) await engine.current?.updatePage(i, { paper, paperColor }); }
            else await engine.current?.updatePage(index, { paper, paperColor });
            await store.updateNotebook(id, { paper, paperColor });
          }}
        />
      )}
      {dialog === 'keys' && (
        <Dialog title="Raccourcis et gestes" onClose={() => setDialog(null)} wide>
          <div className="nb-keys">
            <dl>
              {TOOLS.map((t) => <Key key={t.id} k={t.key.toUpperCase()}>{t.label}</Key>)}
            </dl>
            <dl>
              <Key k="Ctrl Z / Ctrl Y">Annuler, rétablir</Key>
              <Key k="Ctrl C X V D">Copier, couper, coller, dupliquer</Key>
              <Key k="Suppr">Effacer la sélection</Key>
              <Key k="Espace + glisser">Déplacer la page</Key>
              <Key k="Ctrl + molette">Zoomer</Key>
              <Key k="Ctrl 0">Ajuster à la largeur</Key>
              <Key k="← →">Page précédente, suivante</Key>
              <Key k="Deux doigts">Zoomer et faire défiler ; toucher bref : annuler</Key>
              <Key k="Double toucher">Au doigt : grossir à cet endroit, puis revenir à la largeur</Key>
              <Key k="Tirer vers le bas">Après la dernière page : en ajoute une nouvelle</Key>
              <Key k="Gribouiller">Sur un trait ou un texte : l’efface</Key>
              <Key k="Outil déjà choisi">Le retoucher cache ou montre ses réglages</Key>
              <Key k="Trois doigts">Toucher bref : rétablir</Key>
              <Key k="Maintenir">En fin de trait : ligne, rectangle, ellipse ou triangle net</Key>
              <Key k="Toucher un cache">Découvrir ou recouvrir la réponse</Key>
            </dl>
          </div>
        </Dialog>
      )}
    </div>
  );
}

const BAR_KEY = 'rv-carnet-tools-bottom';
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
}

function Key({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div>
      <dt><kbd>{k}</kbd></dt>
      <dd>{children}</dd>
    </div>
  );
}

function PaperDialog(props: { paper: PaperKind; paperColor: PaperColor; landscape: boolean; onClose(): void; onApply(p: PaperKind, c: PaperColor, to: 'new' | 'page' | 'all'): void }) {
  const [paper, setPaper] = useState(props.paper);
  const [color, setColor] = useState(props.paperColor);
  return (
    <Dialog title="Modèles de feuilles" onClose={props.onClose} wide>
      <div className="nb-form">
        <PaperChoice paper={paper} paperColor={color} landscape={props.landscape} onPaper={setPaper} onColor={setColor} />
        <div className="nb-dialog__foot">
          <button type="button" className="btn btn--primary" onClick={() => props.onApply(paper, color, 'new')}><Icon name="plus" /> Nouvelle page</button>
          <button type="button" className="btn" onClick={() => props.onApply(paper, color, 'page')}>Cette page</button>
          <button type="button" className="btn" onClick={() => props.onApply(paper, color, 'all')}>Toutes les pages</button>
        </div>
      </div>
    </Dialog>
  );
}

type Update = <K extends keyof Settings>(key: K, patch: Settings[K] | Partial<Settings[K] & object>) => void;

function Widths({ values, value, onChange }: { values: number[]; value: number; onChange(v: number): void }) {
  return (
    <div className="nb-widths" role="group" aria-label="Épaisseur">
      {values.map((v, i) => (
        <button key={v} type="button" className="nb-tool" aria-pressed={value === v} aria-label={`Épaisseur ${i + 1}`} title={`Épaisseur ${i + 1}`} onClick={() => onChange(v)}>
          <span style={{ width: 6 + i * 5, height: 6 + i * 5 }} />
        </button>
      ))}
    </div>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick(): void; children: ReactNode }) {
  return <button type="button" className="nb-chip" aria-pressed={on} onClick={onClick}>{children}</button>;
}

/** La deuxième barre : les réglages de l'outil en main. */
function ToolOptions({ settings, update, onPaste }: { settings: Settings; update: Update; onPaste(): void }) {
  const { tool, pen, highlighter, eraser, shape, text, tape } = settings;
  if (tool === 'pen') {
    return (
      <>
        <div className="segmented" role="group" aria-label="Plume">
          {([['ball', 'Bille'], ['fountain', 'Plume'], ['brush', 'Pinceau']] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={pen.style === v} onClick={() => update('pen', { style: v })}>{label}</button>
          ))}
        </div>
        <Widths values={[1.6, 3, 5.5, 9]} value={pen.width} onChange={(width) => update('pen', { width })} />
        <Swatches label="Couleur de l'encre" colors={PEN_COLORS} value={pen.color} onChange={(color) => update('pen', { color })} />
      </>
    );
  }
  if (tool === 'highlighter') {
    return (
      <>
        <Widths values={[14, 22, 34]} value={highlighter.width} onChange={(width) => update('highlighter', { width })} />
        <Swatches label="Couleur du surligneur" colors={HIGHLIGHT_COLORS} value={highlighter.color} onChange={(color) => update('highlighter', { color })} />
        <Toggle on={highlighter.straight} onClick={() => update('highlighter', { straight: !highlighter.straight })}>Trait droit</Toggle>
      </>
    );
  }
  if (tool === 'eraser') {
    return (
      <>
        <div className="segmented" role="group" aria-label="Mode de la gomme">
          <button type="button" aria-pressed={eraser.mode === 'stroke'} onClick={() => update('eraser', { mode: 'stroke' })}>Trait entier</button>
          <button type="button" aria-pressed={eraser.mode === 'precise'} onClick={() => update('eraser', { mode: 'precise' })}>Précise</button>
        </div>
        <Widths values={[6, 12, 26]} value={eraser.size} onChange={(size) => update('eraser', { size })} />
        <Toggle on={eraser.highlighterOnly} onClick={() => update('eraser', { highlighterOnly: !eraser.highlighterOnly })}>Surligneur seulement</Toggle>
      </>
    );
  }
  if (tool === 'shape') {
    return (
      <>
        <div className="nb-widths" role="group" aria-label="Forme">
          {SHAPES.map((s) => (
            <button key={s.id} type="button" className="nb-tool" aria-pressed={shape.kind === s.id} aria-label={s.label} title={s.label} onClick={() => update('shape', { kind: s.id })}><Icon name={s.icon} /></button>
          ))}
        </div>
        <Widths values={[1.6, 3, 5.5]} value={shape.width} onChange={(width) => update('shape', { width })} />
        <Swatches label="Couleur de la forme" colors={PEN_COLORS.slice(0, 6)} value={shape.color} onChange={(color) => update('shape', { color })} />
        <Toggle on={shape.fill} onClick={() => update('shape', { fill: !shape.fill })}>Remplie</Toggle>
      </>
    );
  }
  if (tool === 'table') {
    const { table } = settings;
    const step = (label: string, value: number, key: 'rows' | 'cols', max: number) => (
      <div className="nb-stepper" role="group" aria-label={label}>
        <button type="button" className="nb-tool" disabled={value <= 1} onClick={() => update('table', { [key]: value - 1 })} aria-label={`${label} : une de moins`}><Icon name="minus" /></button>
        <span>{value} {label.toLowerCase()}</span>
        <button type="button" className="nb-tool" disabled={value >= max} onClick={() => update('table', { [key]: value + 1 })} aria-label={`${label} : une de plus`}><Icon name="plus" /></button>
      </div>
    );
    return (
      <>
        {step('Lignes', table.rows, 'rows', 30)}
        {step('Colonnes', table.cols, 'cols', 12)}
        <Toggle on={table.header} onClick={() => update('table', { header: !table.header })}>En-tête</Toggle>
        <Swatches label="Couleur du tableau" colors={PEN_COLORS.slice(0, 6)} value={table.color} onChange={(color) => update('table', { color })} />
        <span className="nb-hint">Glisse pour tracer ; touche une case pour y taper.</span>
      </>
    );
  }
  if (tool === 'text') {
    return (
      <>
        <div className="segmented" role="group" aria-label="Taille du texte">
          {([[20, 'Petit'], [26, 'Normal'], [38, 'Titre']] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={text.size === v} onClick={() => update('text', { size: v })}>{label}</button>
          ))}
        </div>
        <Toggle on={text.bold} onClick={() => update('text', { bold: !text.bold })}>Gras</Toggle>
        <Swatches label="Couleur du texte" colors={PEN_COLORS.slice(0, 6)} value={text.color} onChange={(color) => update('text', { color })} />
      </>
    );
  }
  if (tool === 'tape') {
    return (
      <>
        <Swatches label="Couleur du cache" colors={['#f59e0b', '#38bdf8', '#f472b6', '#34d399', '#a78bfa']} value={tape.color} onChange={(color) => update('tape', { color })} />
        <span className="nb-hint">Glisse sur une réponse, puis touche le cache pour la découvrir.</span>
      </>
    );
  }
  if (tool === 'lasso') {
    return (
      <>
        <span className="nb-hint">Entoure ou touche un élément, puis déplace-le ou tire un coin.</span>
        {hasClipboard() && <button type="button" className="nb-chip" onClick={onPaste}><Icon name="paste" /> Coller</button>}
      </>
    );
  }
  return <span className="nb-hint">{tool === 'laser' ? 'La trace s’efface toute seule.' : 'Glisse pour faire défiler, pince pour zoomer.'}</span>;
}
