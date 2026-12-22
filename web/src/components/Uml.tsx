import { useId, useMemo } from 'react';
import { layoutUml, parseUml, type Box, type EdgeKind, type LaidEdge, type Layout, type Member, type UmlModel } from '../uml';

/**
 * Diagramme de classes dessiné en SVG à partir du texte d'un bloc ```uml (voir web/src/uml.ts pour la syntaxe).
 * Les couleurs suivent le thème : interface en violet, classe abstraite en ambre, classe en bleu.
 * Sous le schéma, une légende ne décrit que ce qui y figure : chaque sorte de flèche, chaque sorte de boîte, les symboles des membres.
 *
 * Pour les exercices (pages/UmlPattern.tsx), le diagramme peut venir d'un modèle déjà lu (`model`) et porter des marques
 * (`decor`) : élément juste ou faux, nouveau, relation « à trous » dont on cache la nature, pastille numérotée, classe dont
 * on cache la nature ; `onNode` / `onEdge` rendent les classes et les flèches cliquables.
 */

const dash = (k: EdgeKind) => (k === 'implements' || k === 'dependency' ? '6 4' : undefined);

/** Ce que chaque flèche veut dire, dans l'ordre où on les apprend. */
export const MEANING: Record<EdgeKind, { name: string; text: string }> = {
  extends: { name: 'Héritage', text: '« est un » : la classe de départ hérite de celle que pointe la flèche (la classe mère).' },
  implements: { name: 'Réalisation', text: 'la classe de départ implémente l’interface pointée.' },
  association: { name: 'Association', text: 'la classe de départ garde une référence (attribut) vers l’autre et peut l’appeler ; on lit dans le sens de la flèche.' },
  aggregation: { name: 'Agrégation', text: '« a un » : le losange est du côté du tout ; les parties peuvent exister sans lui.' },
  composition: { name: 'Composition', text: 'le losange plein est du côté du tout ; les parties naissent et disparaissent avec lui.' },
  dependency: { name: 'Dépendance', text: 'usage passager (paramètre, variable locale, création d’objet) : la classe de départ a besoin de l’autre.' }
};
const KIND_ORDER: EdgeKind[] = ['extends', 'implements', 'association', 'aggregation', 'composition', 'dependency'];

export type UmlMark = 'ok' | 'err' | 'focus' | 'new';
export interface UmlDecor {
  nodes?: Record<string, UmlMark | 'unknown' | undefined>;
  edges?: Record<number, { mark?: UmlMark; badge?: string; blank?: boolean } | undefined>;
}

export function Uml({ source, model, decor, legend = true, onNode, onEdge, label }: {
  source?: string;
  model?: UmlModel;
  decor?: UmlDecor;
  legend?: boolean;
  onNode?: (id: string) => void;
  onEdge?: (index: number) => void;
  /** Texte lu par les lecteurs d'écran à la place de la liste des classes. */
  label?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const result = useMemo((): { layout: Layout } | { error: string } => {
    try {
      const m = model ?? parseUml(source ?? '');
      if (!m.nodes.length) return { error: 'Diagramme vide.' };
      return { layout: layoutUml(m) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [source, model]);
  if ('error' in result) return model ? <p className="uml__empty muted">{result.error === 'Diagramme vide.' ? 'Le diagramme est vide pour l’instant.' : result.error}</p> : <pre className="uml__error">{result.error}</pre>;
  const { layout: l } = result;

  const m = (name: string) => `${uid}-${name}`;
  const arrow = (k: EdgeKind) => (k === 'extends' || k === 'implements' ? `url(#${m('tri')})` : k === 'association' || k === 'dependency' ? `url(#${m('open')})` : undefined);
  const diamond = (k: EdgeKind) => (k === 'aggregation' ? `url(#${m('dia-empty')})` : k === 'composition' ? `url(#${m('dia-full')})` : undefined);

  const shownEdges = l.edges.filter((_, i) => !decor?.edges?.[i]?.blank);
  const kinds = KIND_ORDER.filter((k) => shownEdges.some((e) => e.kind === k));
  const boxKinds = (['class', 'abstract', 'interface'] as const).filter((k) => l.boxes.some((b) => b.node.kind === k && decor?.nodes?.[b.id] !== 'unknown'));
  const members = l.boxes.flatMap((b) => [...b.attrs, ...b.ops]);
  const hasStatic = members.some((x) => x.isStatic);
  const hasAbstractMember = members.some((x) => x.isAbstract);
  const hasMult = l.edges.some((e) => e.fromMult || e.toMult);
  const BOX_LABEL = { class: 'classe', abstract: 'classe abstraite (nom en italique)', interface: 'interface' } as const;

  return (
    <figure className={`uml${l.width > 600 ? ' uml--wide' : ''}${onNode || onEdge ? ' uml--interactive' : ''}`}>
      <div className="uml__scroll">
        <svg viewBox={`0 0 ${l.width} ${l.height}`} style={{ width: '100%', maxWidth: l.width, minWidth: Math.min(l.width, Math.max(560, l.width * 0.78)) }} role="img" aria-label={label ?? `Diagramme UML : ${l.boxes.map((b) => b.id).join(', ')}`}>
          <defs>
            <marker id={m('tri')} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L11 6 L1 11 Z" className="uml__mark uml__mark--hollow" /></marker>
            <marker id={m('open')} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L11 6 L1 11" className="uml__mark uml__mark--line" /></marker>
            <marker id={m('dia-empty')} viewBox="0 0 16 12" refX="1" refY="6" markerWidth="18" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 6 L8 1 L15 6 L8 11 Z" className="uml__mark uml__mark--hollow" /></marker>
            <marker id={m('dia-full')} viewBox="0 0 16 12" refX="1" refY="6" markerWidth="18" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 6 L8 1 L15 6 L8 11 Z" className="uml__mark uml__mark--full" /></marker>
          </defs>
          {l.edges.map((e, i) => {
            const d = decor?.edges?.[i];
            const pts = e.path.map((p) => p.join(',')).join(' ');
            return (
              <g key={i} className={`uml__link${d?.mark ? ` uml__link--${d.mark}` : ''}${d?.blank ? ' uml__link--blank' : ''}`}>
                <polyline points={pts} className="uml__edge" strokeDasharray={d?.blank ? '2 5' : dash(e.kind)} markerEnd={d?.blank ? undefined : arrow(e.kind)} markerStart={d?.blank ? undefined : diamond(e.kind)} strokeLinejoin="round" />
                {e.label && e.labelAt && <text x={e.labelAt.x} y={e.labelAt.y} textAnchor={e.labelAt.anchor} className="uml__label">{e.label}</text>}
                {!d?.blank && e.fromMult && e.fromMultAt && <text x={e.fromMultAt.x} y={e.fromMultAt.y} textAnchor={e.fromMultAt.anchor} className="uml__mult">{e.fromMult}</text>}
                {!d?.blank && e.toMult && e.toMultAt && <text x={e.toMultAt.x} y={e.toMultAt.y} textAnchor={e.toMultAt.anchor} className="uml__mult">{e.toMult}</text>}
                {onEdge && (
                  <polyline points={pts} className="uml__hit" onClick={() => onEdge(i)} role="button" tabIndex={0} aria-label={`Relation entre ${e.from} et ${e.to}`}
                    onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onEdge(i); } }} />
                )}
                {d?.badge && <Badge e={e} text={d.badge} />}
              </g>
            );
          })}
          {l.boxes.map((b) => <BoxView key={b.id} b={b} mark={decor?.nodes?.[b.id]} onClick={onNode} />)}
        </svg>
      </div>

      {legend && (
        <figcaption className="uml__legend" aria-label="Légende du diagramme">
          <strong className="uml__legend-title">Légende</strong>
          <ul className="uml__legend-list">
            {kinds.map((k) => (
              <li key={k}>
                <EdgeSample kind={k} />
                <span><strong>{MEANING[k].name}</strong> — {MEANING[k].text}</span>
              </li>
            ))}
          </ul>
          <ul className="uml__legend-boxes">
            {boxKinds.map((k) => (
              <li key={k}>
                <svg viewBox="0 0 22 16" width="22" height="16" aria-hidden className={`uml__box uml__box--${k}`}>
                  <rect x="1" y="1" width="20" height="14" rx="3" className="uml__rect" />
                  <rect x="1" y="1" width="20" height="6" rx="3" className="uml__head" />
                </svg>
                <span>{BOX_LABEL[k]}</span>
              </li>
            ))}
          </ul>
          <p className="uml__legend-notes">
            {members.length > 0 && <span><code>+</code> public · <code>−</code> privé · <code>#</code> protégé</span>}
            {hasStatic && <span><u>souligné</u> = statique</span>}
            {hasAbstractMember && <span><i>italique</i> = méthode abstraite</span>}
            {hasMult && <span><code>1</code>, <code>0..1</code>, <code>*</code> = nombre d’objets reliés (multiplicité)</span>}
            {l.edges.some((e) => e.label) && <span>texte sur une flèche = nom du rôle ou de la relation</span>}
            {l.boxes.some((b) => b.node.stereotype) && <span>« … » = rôle dans le patron (stéréotype)</span>}
          </p>
        </figcaption>
      )}
    </figure>
  );
}

/** Une flèche seule, dessinée comme dans les diagrammes : sert aux légendes, aux boutons de choix et au mémo. */
export function EdgeSample({ kind, width = 60 }: { kind: EdgeKind; width?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const m = (name: string) => `${uid}-${name}`;
  const end = kind === 'extends' || kind === 'implements' ? `url(#${m('tri')})` : kind === 'association' || kind === 'dependency' ? `url(#${m('open')})` : undefined;
  const start = kind === 'aggregation' ? `url(#${m('de')})` : kind === 'composition' ? `url(#${m('df')})` : undefined;
  return (
    <svg className="uml__legend-sample" viewBox={`0 0 ${width} 18`} width={width} height="18" aria-hidden>
      <defs>
        <marker id={m('tri')} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L11 6 L1 11 Z" className="uml__mark uml__mark--hollow" /></marker>
        <marker id={m('open')} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L11 6 L1 11" className="uml__mark uml__mark--line" /></marker>
        <marker id={m('de')} viewBox="0 0 16 12" refX="1" refY="6" markerWidth="18" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 6 L8 1 L15 6 L8 11 Z" className="uml__mark uml__mark--hollow" /></marker>
        <marker id={m('df')} viewBox="0 0 16 12" refX="1" refY="6" markerWidth="18" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 6 L8 1 L15 6 L8 11 Z" className="uml__mark uml__mark--full" /></marker>
      </defs>
      <line x1="4" y1="9" x2={width - 4} y2="9" className="uml__edge" strokeDasharray={dash(kind)} markerEnd={end} markerStart={start} />
    </svg>
  );
}

/** Pastille numérotée posée au milieu du plus long segment d'une relation. */
function Badge({ e, text }: { e: LaidEdge; text: string }) {
  let best = { x: e.path[0]![0], y: e.path[0]![1], len: -1 };
  for (let k = 0; k + 1 < e.path.length; k++) {
    const [x1, y1] = e.path[k]!, [x2, y2] = e.path[k + 1]!;
    const len = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    if (len > best.len) best = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, len };
  }
  const r = text.length > 1 ? 12 : 10;
  return (
    <g className="uml__badge" aria-hidden>
      <circle cx={best.x} cy={best.y} r={r} />
      <text x={best.x} y={best.y + 4} textAnchor="middle">{text}</text>
    </g>
  );
}

function MemberText({ x, y, mem, italicAbstract }: { x: number; y: number; mem: Member; italicAbstract: boolean }) {
  const cls = `uml__member${mem.isStatic ? ' uml__member--static' : ''}${mem.isAbstract && italicAbstract ? ' uml__member--abstract' : ''}`;
  return <text x={x} y={y} className={cls}>{mem.text}</text>;
}

function BoxView({ b, mark, onClick }: { b: Box; mark?: UmlMark | 'unknown'; onClick?: (id: string) => void }) {
  const R = 8;
  const hasMembers = b.attrH + b.opsH > 0;
  const headPath = `M${b.x} ${b.y + b.headH} V${b.y + R} Q${b.x} ${b.y} ${b.x + R} ${b.y} H${b.x + b.w - R} Q${b.x + b.w} ${b.y} ${b.x + b.w} ${b.y + R} V${b.y + b.headH} Z`;
  const attrTop = b.y + b.headH;
  const opsTop = attrTop + b.attrH;
  const unknown = mark === 'unknown';
  // Nature cachée : la page passe la classe comme « class » (pas de «interface») ; ici, plus d'italique et une pastille « ? ».
  const head = b.head;
  return (
    <g className={`uml__box uml__box--${unknown ? 'unknown' : b.node.kind}${mark && !unknown ? ` uml__box--${mark}` : ''}`}
      {...(onClick ? { onClick: () => onClick(b.id), role: 'button', tabIndex: 0, 'aria-label': `Classe ${b.id}`, onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onClick(b.id); } } } : {})}>
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={R} className="uml__rect" />
      {hasMembers ? <path d={headPath} className="uml__head" /> : <rect x={b.x} y={b.y} width={b.w} height={b.headH} rx={R} className="uml__head" />}
      {head.map((t, i) => {
        const isTitle = i === head.length - 1;
        return (
          <text key={i} x={b.x + b.w / 2} y={b.y + 17 + i * 18} textAnchor="middle" className={isTitle ? `uml__title${b.node.kind === 'abstract' && !unknown ? ' uml__title--abstract' : ''}` : 'uml__stereo'}>{t}</text>
        );
      })}
      {hasMembers && <line x1={b.x} y1={attrTop} x2={b.x + b.w} y2={attrTop} className="uml__sep" />}
      {b.attrH > 0 && b.opsH > 0 && <line x1={b.x} y1={opsTop} x2={b.x + b.w} y2={opsTop} className="uml__sep" />}
      {b.attrs.map((a, i) => <MemberText key={`a${i}`} x={b.x + 10} y={attrTop + 17 + i * 18} mem={a} italicAbstract />)}
      {b.ops.map((o, i) => <MemberText key={`o${i}`} x={b.x + 10} y={opsTop + 17 + i * 18} mem={o} italicAbstract={!unknown} />)}
      {unknown && <g className="uml__badge uml__badge--node" aria-hidden><circle cx={b.x + b.w} cy={b.y} r={10} /><text x={b.x + b.w} y={b.y + 4} textAnchor="middle">?</text></g>}
    </g>
  );
}
