/**
 * Diagrammes de classes UML : un petit langage texte, mis en page automatiquement (sans dépendance).
 * Pur calcul, sans React : testé par server/test/uml.test.ts, dessiné par components/Uml.tsx.
 *
 *     interface Boisson { +cout(): int ; +description(): String }
 *     abstract class DecorateurCondiment { #boisson: Boisson ; +abstract cout(): int }
 *     class Moka
 *     Moka --|> DecorateurCondiment        héritage (flèche creuse vers le parent)
 *     DecorateurCondiment ..|> Boisson     réalisation d'une interface (pointillés)
 *     DecorateurCondiment o-- Boisson      agrégation (losange vide côté « tout »)
 *     Commande *-- Ligne                   composition (losange plein)
 *     Client --> Facade : utilise          association (flèche ouverte), avec libellé facultatif
 *     Client ..> Logger                    dépendance (flèche ouverte en pointillés)
 *     Ligne "1" --> "0..*" Produit : lignes   multiplicités aux extrémités (ou `: lignes 0..*` en fin de libellé)
 *
 * Un bloc se déclare sur une ligne (`class Moka`) ou avec des accolades (membres séparés par « ; » ou par des lignes).
 * Les stéréotypes se notent `class Logger <<Singleton>>`.
 * Dans un membre, `static` le fait souligner et `abstract` le met en italique : `-static instance: Logger`, `+abstract draw()`.
 * Une opération est un membre qui contient « ( » ; les autres sont des attributs (deux compartiments, comme en UML).
 */

export type NodeKind = 'class' | 'interface' | 'abstract';
export type EdgeKind = 'extends' | 'implements' | 'association' | 'dependency' | 'aggregation' | 'composition';

export interface UmlNode { id: string; kind: NodeKind; stereotype?: string; members: string[] }
export interface UmlEdge { from: string; to: string; kind: EdgeKind; label?: string; fromMult?: string; toMult?: string }
export interface UmlModel { nodes: UmlNode[]; edges: UmlEdge[] }

const REL: [string, EdgeKind][] = [
  ['--|>', 'extends'], ['..|>', 'implements'], ['o--', 'aggregation'], ['*--', 'composition'], ['-->', 'association'], ['..>', 'dependency']
];

/** Un nom de classe, accents compris (« Pokémon », « PersonnageArmé ») : les sujets les écrivent ainsi. */
const LETTER = 'A-Za-zÀ-ÖØ-öø-ÿŒœ';
const ID = `[${LETTER}_][\\w${LETTER}<>,]*`;
const DECL_RE = new RegExp(`^(abstract\\s+class|class|interface)\\s+(${ID})\\s*(<<([^>]+)>>)?\\s*(\\{(.*))?$`);
const REL_RE = new RegExp(`^(${ID})\\s*(?:"([^"]*)"\\s*)?(--\\|>|\\.\\.\\|>|o--|\\*--|-->|\\.\\.>)\\s*(?:"([^"]*)"\\s*)?(${ID})\\s*(?::\\s*(.+))?$`);
const MULT_TAIL = /(?:^|\s)((?:\d+|\*)(?:\.\.(?:\d+|\*))?)$/;

export function parseUml(src: string): UmlModel {
  const nodes = new Map<string, UmlNode>();
  const edges: UmlEdge[] = [];
  const ensure = (id: string): UmlNode => {
    let n = nodes.get(id);
    if (!n) { n = { id, kind: 'class', members: [] }; nodes.set(id, n); }
    return n;
  };
  const lines = src.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const decl = DECL_RE.exec(line);
    if (decl) {
      const n = ensure(decl[2]!);
      n.kind = decl[1]!.startsWith('abstract') ? 'abstract' : decl[1] === 'interface' ? 'interface' : 'class';
      if (decl[4]) n.stereotype = decl[4].trim();
      if (decl[5]) {
        // Corps entre accolades : une ligne (`{ a ; b }`) ou plusieurs jusqu'à « } ».
        let body = decl[6] ?? '';
        while (!body.includes('}') && i + 1 < lines.length) body += `\n${lines[++i]!}`;
        body = body.slice(0, body.indexOf('}'));
        n.members.push(...body.split(/[;\n]/).map((m) => m.trim()).filter(Boolean));
      }
      continue;
    }
    const rel = REL_RE.exec(line);
    if (rel) {
      const kind = REL.find(([sym]) => sym === rel[3])![1];
      ensure(rel[1]!);
      ensure(rel[5]!);
      let label = rel[6]?.trim() ?? '';
      let toMult = rel[4]?.trim();
      const fromMult = rel[2]?.trim();
      // « : lignes 0..* » : la multiplicité en fin de libellé est celle du côté pointé.
      const tail = MULT_TAIL.exec(label);
      if (tail && !toMult) { toMult = tail[1]; label = label.slice(0, tail.index).trim(); }
      edges.push({ from: rel[1]!, to: rel[5]!, kind, ...(label ? { label } : {}), ...(fromMult ? { fromMult } : {}), ...(toMult ? { toMult } : {}) });
      continue;
    }
    throw new Error(`UML : ligne non comprise « ${line} »`);
  }
  return { nodes: [...nodes.values()], edges };
}

/** Symbole d'une relation dans le langage texte (`--|>`, `o--`…). */
export const SYMBOL: Record<EdgeKind, string> = Object.fromEntries(REL.map(([sym, kind]) => [kind, sym])) as Record<EdgeKind, string>;

/** Clé d'une relation, telle qu'on l'écrit dans le bloc UML : « Moka --|> DecorateurCondiment ». */
export const edgeKey = (e: Pick<UmlEdge, 'from' | 'to' | 'kind'>): string => `${e.from} ${SYMBOL[e.kind]} ${e.to}`;

/** Le texte UML d'un modèle (l'inverse de parseUml, à l'ordre près). */
export function toUmlSource(m: UmlModel): string {
  const head = (n: UmlNode) => `${n.kind === 'abstract' ? 'abstract class' : n.kind} ${n.id}${n.stereotype ? ` <<${n.stereotype}>>` : ''}`;
  const lines = m.nodes.map((n) => (n.members.length ? `${head(n)} { ${n.members.join(' ; ')} }` : head(n)));
  for (const e of m.edges) {
    const from = e.fromMult ? ` "${e.fromMult}"` : '';
    const to = e.toMult ? `"${e.toMult}" ` : '';
    lines.push(`${e.from}${from} ${SYMBOL[e.kind]} ${to}${e.to}${e.label ? ` : ${e.label}` : ''}`);
  }
  return lines.join('\n');
}

/* ───────────── Membres ───────────── */

export interface Member { text: string; kind: 'attr' | 'op'; isStatic: boolean; isAbstract: boolean }

/** `-static count: int` → texte « -count: int », souligné ; `+abstract draw()` → italique. */
export function parseMember(raw: string): Member {
  const m = /^([-+#~])?\s*((?:(?:static|abstract)\s+)*)(.*)$/.exec(raw.trim())!;
  const mods = m[2] ?? '';
  const rest = m[3] ?? '';
  return {
    text: `${m[1] ?? ''}${rest}`,
    kind: rest.includes('(') ? 'op' : 'attr',
    isStatic: /\bstatic\b/.test(mods),
    isAbstract: /\babstract\b/.test(mods)
  };
}

/* ───────────── Mise en page ───────────── */

export interface Box {
  id: string; x: number; y: number; w: number; h: number; node: UmlNode;
  /** Hauteur du compartiment du nom (stéréotypes compris), puis des attributs, puis des opérations. */
  headH: number; attrH: number; opsH: number;
  attrs: Member[]; ops: Member[];
  /** Lignes d'en-tête : stéréotypes puis nom. */
  head: string[];
}
export interface TextAt { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
export interface LaidEdge extends UmlEdge { path: [number, number][]; labelAt: TextAt | null; fromMultAt: TextAt | null; toMultAt: TextAt | null }
export interface Layout { boxes: Box[]; width: number; height: number; edges: LaidEdge[] }

const CHAR = 7.4;
const TITLE_CHAR = 8.4;
const LINE = 18;
const PAD = 10;
const GAP_X = 64;
const GAP_Y = 88;
const MARGIN = 56;
/** Pas de la grille de routage ; une flèche sort tout droit d'au moins STUB pixels avant de tourner. */
const S = 8;
const STUB = 18;
const INFLATE = 10;

const headOf = (n: UmlNode): string[] => [
  ...(n.kind === 'interface' ? ['«interface»'] : []),
  ...(n.stereotype ? [`«${n.stereotype}»`] : []),
  n.id
];

/** Niveaux (rangées) par plus long chemin ; `null` si les contraintes bouclent. */
function computeLevels(ids: string[], cons: [string, string][]): Map<string, number> | null {
  const level = new Map<string, number>(ids.map((id) => [id, 0]));
  for (let pass = 0; pass <= ids.length; pass++) {
    let moved = false;
    for (const [above, below] of cons) {
      const want = level.get(above)! + 1;
      if (level.get(below)! < want) { level.set(below, want); moved = true; }
    }
    if (!moved) return level;
  }
  return null;
}

class MinHeap {
  private f: number[] = [];
  private v: number[] = [];
  get size() { return this.f.length; }
  push(f: number, v: number) {
    const a = this.f, b = this.v;
    let i = a.length;
    a.push(f); b.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]! <= f) break;
      a[i] = a[p]!; b[i] = b[p]!; i = p;
    }
    a[i] = f; b[i] = v;
  }
  pop(): [number, number] {
    const a = this.f, b = this.v;
    const top: [number, number] = [a[0]!, b[0]!];
    const lf = a.pop()!, lv = b.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= a.length) break;
        if (c + 1 < a.length && a[c + 1]! < a[c]!) c++;
        if (a[c]! >= lf) break;
        a[i] = a[c]!; b[i] = b[c]!; i = c;
      }
      a[i] = lf; b[i] = lv;
    }
    return top;
  }
}

interface Port { px: number; py: number; ci: number; cj: number; dir: number }
const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // haut, droite, bas, gauche

export function layoutUml(m: UmlModel): Layout {
  const ids = m.nodes.map((n) => n.id);
  const hier = m.edges.filter((e) => e.kind === 'extends' || e.kind === 'implements');
  const inHier = new Set(hier.flatMap((e) => [e.from, e.to]));

  // Niveau = profondeur dans la hiérarchie : les parents (et interfaces) au-dessus.
  let cons: [string, string][] = hier.map((e) => [e.to, e.from]);
  let level = computeLevels(ids, cons) ?? new Map<string, number>(ids.map((id) => [id, 0]));
  // Une association / dépendance place sa cible sous sa source quand cela ne casse pas le schéma :
  // toujours si l'une des deux extrémités est hors hiérarchie (client → façade) ou s'il s'agit d'une dépendance, sinon seulement sans rangée en plus.
  for (const e of m.edges) {
    if (e.kind === 'extends' || e.kind === 'implements' || e.from === e.to) continue;
    const trial: [string, string][] = [...cons, [e.from, e.to]];
    const next = computeLevels(ids, trial);
    if (!next) continue;
    // Une dépendance (« crée », « utilise ») met le créé sous le créateur, même si cela ajoute une rangée : mieux vaut un schéma haut qu'un schéma large.
    const free = !inHier.has(e.to) || !inHier.has(e.from) || e.kind === 'dependency';
    if (free || Math.max(0, ...next.values()) <= Math.max(0, ...level.values())) { cons = trial; level = next; }
  }

  // Compartiments : nom, attributs, opérations.
  const dims = new Map<string, { w: number; h: number; headH: number; attrH: number; opsH: number; attrs: Member[]; ops: Member[]; head: string[] }>();
  for (const n of m.nodes) {
    const members = n.members.map(parseMember);
    const attrs = members.filter((x) => x.kind === 'attr');
    const ops = members.filter((x) => x.kind === 'op');
    const head = headOf(n);
    // Largeur multiple de 16 et abscisses sur la grille : les centres tombent sur un point de la grille, les traits droits restent droits.
    const w = Math.ceil(Math.max(
      96,
      ...head.map((l, i) => l.length * (i === head.length - 1 ? TITLE_CHAR : CHAR - 0.6) + 2 * PAD),
      ...members.map((x) => x.text.length * CHAR + 2 * PAD)
    ) / 16) * 16;
    const headH = head.length * LINE + PAD;
    const attrH = attrs.length ? attrs.length * LINE + PAD : 0;
    const opsH = ops.length ? ops.length * LINE + PAD : 0;
    dims.set(n.id, { w, h: headH + attrH + opsH, headH, attrH, opsH, attrs, ops, head });
  }

  const maxLevel = Math.max(0, ...level.values());
  const rows: UmlNode[][] = Array.from({ length: maxLevel + 1 }, () => []);
  for (const n of m.nodes) rows[level.get(n.id)!]!.push(n);

  // Ordre dans chaque rangée : barycentre des voisins, en alternant descente et remontée.
  const neighbours = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of m.edges) {
    if (e.from === e.to) continue;
    neighbours.get(e.from)!.push(e.to);
    neighbours.get(e.to)!.push(e.from);
  }
  const rel = new Map<string, number>(); // position relative (0..1) dans la rangée
  const refresh = () => rows.forEach((row) => row.forEach((n, i) => rel.set(n.id, (i + 0.5) / row.length)));
  refresh();
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? [...rows.keys()].slice(1) : [...rows.keys()].slice(0, -1).reverse();
    for (const r of order) {
      const key = (n: UmlNode): number => {
        const ps = neighbours.get(n.id)!.filter((o) => (down ? level.get(o)! < r : level.get(o)! > r)).map((o) => rel.get(o)!);
        return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : rel.get(n.id)!;
      };
      const keyed = rows[r]!.map((n) => [key(n), n] as const);
      keyed.sort((a, b) => a[0] - b[0]);
      rows[r] = keyed.map(([, n]) => n);
      refresh();
    }
  }

  // Retouche locale : on échange des voisins tant que cela réduit les croisements et l'écart des liens à l'intérieur d'une rangée.
  {
    const pos = new Map<string, number>();
    const near = m.edges.filter((e) => e.from !== e.to && Math.abs(level.get(e.from)! - level.get(e.to)!) <= 1);
    const cost = (): number => {
      rows.forEach((row) => row.forEach((n, i) => pos.set(n.id, i)));
      let c = 0;
      const between: UmlEdge[][] = rows.map(() => []);
      for (const e of near) {
        const a = level.get(e.from)!, b = level.get(e.to)!;
        if (a === b) c += 2 * Math.max(0, Math.abs(pos.get(e.from)! - pos.get(e.to)!) - 1);
        else between[Math.min(a, b)]!.push(e);
      }
      for (const group of between) {
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            const [p, q] = [group[i]!, group[j]!];
            const up = (e: UmlEdge) => pos.get(level.get(e.from)! < level.get(e.to)! ? e.from : e.to)!;
            const down = (e: UmlEdge) => pos.get(level.get(e.from)! < level.get(e.to)! ? e.to : e.from)!;
            if ((up(p) - up(q)) * (down(p) - down(q)) < 0) c += 3;
          }
        }
      }
      return c;
    };
    let best = cost();
    for (let pass = 0; pass < 12; pass++) {
      let improved = false;
      for (const row of rows) {
        for (let i = 0; i + 1 < row.length; i++) {
          [row[i], row[i + 1]] = [row[i + 1]!, row[i]!];
          const c = cost();
          if (c < best) { best = c; improved = true; } else [row[i], row[i + 1]] = [row[i + 1]!, row[i]!];
        }
      }
      if (!improved) break;
    }
  }

  // Abscisses : chaque rangée se cale sous / sur ses voisins, sans que deux boîtes se touchent.
  const cx = new Map<string, number>();
  for (const row of rows) {
    const total = row.reduce((s, n) => s + dims.get(n.id)!.w, 0) + GAP_X * Math.max(0, row.length - 1);
    let x = Math.round(-total / 2 / S) * S;
    for (const n of row) { const w = dims.get(n.id)!.w; cx.set(n.id, x + w / 2); x += w + GAP_X; }
  }
  const place = (row: UmlNode[], desired: number[]) => {
    const wd = row.map((n) => dims.get(n.id)!.w);
    const minD = (i: number) => (wd[i - 1]! + wd[i]!) / 2 + GAP_X;
    const a = desired.slice();
    for (let i = 1; i < a.length; i++) a[i] = Math.max(a[i]!, a[i - 1]! + minD(i));
    const b = desired.slice();
    for (let i = b.length - 2; i >= 0; i--) b[i] = Math.min(b[i]!, b[i + 1]! - minD(i + 1));
    row.forEach((n, i) => cx.set(n.id, Math.round((a[i]! + b[i]!) / 2 / S) * S));
  };
  for (let it = 0; it < 8; it++) {
    const down = it % 2 === 0;
    const order = down ? [...rows.keys()].slice(1) : [...rows.keys()].slice(0, -1).reverse();
    for (const r of order) {
      const row = rows[r]!;
      const desired = row.map((n) => {
        const ps = neighbours.get(n.id)!.filter((o) => (down ? level.get(o)! < r : level.get(o)! > r)).map((o) => cx.get(o)!);
        return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : cx.get(n.id)!;
      });
      place(row, desired);
    }
  }
  const left = Math.floor(Math.min(...m.nodes.map((n) => cx.get(n.id)! - dims.get(n.id)!.w / 2)) / S) * S;

  const boxes: Box[] = [];
  const rowTop: number[] = [];
  const rowBottom: number[] = [];
  let y = MARGIN;
  for (let r = 0; r <= maxLevel; r++) {
    const row = rows[r]!;
    const rowH = Math.ceil(Math.max(0, ...row.map((n) => dims.get(n.id)!.h)) / S) * S;
    rowTop[r] = y;
    rowBottom[r] = y + rowH;
    for (const n of row) {
      const d = dims.get(n.id)!;
      boxes.push({ id: n.id, x: cx.get(n.id)! - d.w / 2 - left + MARGIN, y, w: d.w, h: d.h, node: n, headH: d.headH, attrH: d.attrH, opsH: d.opsH, attrs: d.attrs, ops: d.ops, head: d.head });
    }
    y += rowH + GAP_Y;
  }
  const box = new Map(boxes.map((b) => [b.id, b]));
  const canvasW = Math.max(...boxes.map((b) => b.x + b.w)) + MARGIN;
  const canvasH = y - GAP_Y + MARGIN;

  /* ── Grille de routage : les cases occupées par une boîte (marge comprise) sont interdites. ── */
  const cols = Math.ceil(canvasW / S) + 2;
  const nrows = Math.ceil(canvasH / S) + 2;
  const blocked = new Uint8Array(cols * nrows);
  const usedH = new Uint8Array(cols * nrows);
  const usedV = new Uint8Array(cols * nrows);
  for (const b of boxes) {
    for (let j = Math.ceil((b.y - INFLATE) / S); j <= Math.floor((b.y + b.h + INFLATE) / S); j++) {
      for (let i = Math.ceil((b.x - INFLATE) / S); i <= Math.floor((b.x + b.w + INFLATE) / S); i++) blocked[j * cols + i] = 1;
    }
  }
  const mark = (path: [number, number][]) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const [x1, y1] = path[k]!, [x2, y2] = path[k + 1]!;
      const horizontal = y1 === y2;
      const n = Math.max(1, Math.round(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / S));
      for (let s = 0; s <= n; s++) {
        const i = Math.round((x1 + ((x2 - x1) * s) / n) / S), j = Math.round((y1 + ((y2 - y1) * s) / n) / S);
        if (i < 0 || j < 0 || i >= cols || j >= nrows) continue;
        const used = horizontal ? usedH : usedV;
        used[j * cols + i] = 2;
        // Les cases voisines (de part et d'autre du trait) comptent comme « tout près » : on garde ~16 px entre deux traits parallèles.
        for (const [di, dj] of horizontal ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]]) {
          const ni = i + di!, nj = j + dj!;
          if (ni >= 0 && nj >= 0 && ni < cols && nj < nrows && !used[nj * cols + ni]) used[nj * cols + ni] = 1;
        }
      }
    }
  };
  const compact = (pts: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && last[0] === p[0] && last[1] === p[1]) continue;
      const prev = out[out.length - 2];
      if (last && prev && ((prev[0] === last[0] && last[0] === p[0]) || (prev[1] === last[1] && last[1] === p[1]))) out[out.length - 1] = p;
      else out.push(p);
    }
    return out;
  };

  const portsOf = (b: Box): Port[] => {
    const ports: Port[] = [];
    const i0 = Math.ceil((b.x + 12) / S), i1 = Math.floor((b.x + b.w - 12) / S);
    const j0 = Math.ceil((b.y + 10) / S), j1 = Math.floor((b.y + b.h - 10) / S);
    for (let i = i0; i <= i1; i++) {
      ports.push({ px: i * S, py: b.y, ci: i, cj: Math.floor((b.y - STUB) / S), dir: 0 });
      ports.push({ px: i * S, py: b.y + b.h, ci: i, cj: Math.ceil((b.y + b.h + STUB) / S), dir: 2 });
    }
    for (let j = j0; j <= j1; j++) {
      ports.push({ px: b.x, py: j * S, ci: Math.floor((b.x - STUB) / S), cj: j, dir: 3 });
      ports.push({ px: b.x + b.w, py: j * S, ci: Math.ceil((b.x + b.w + STUB) / S), cj: j, dir: 1 });
    }
    return ports.filter((p) => p.ci >= 0 && p.cj >= 0 && p.ci < cols && p.cj < nrows && !blocked[p.cj * cols + p.ci]);
  };

  /** A* sur la grille : peu de virages, pas de traversée de boîte, on évite de longer ou de croiser les flèches déjà tracées. */
  const route = (a: Box, b: Box): [number, number][] | null => {
    const starts = portsOf(a), goals = portsOf(b);
    if (!starts.length || !goals.length) return null;
    const goalAt = new Map<number, Port>();
    for (const g of goals) goalAt.set(g.cj * cols + g.ci, g);
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (const g of goals) { gx0 = Math.min(gx0, g.ci); gx1 = Math.max(gx1, g.ci); gy0 = Math.min(gy0, g.cj); gy1 = Math.max(gy1, g.cj); }
    const h = (i: number, j: number) => Math.max(gx0 - i, 0, i - gx1) + Math.max(gy0 - j, 0, j - gy1);
    const N = cols * nrows * 4;
    const cost = new Float32Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const heap = new MinHeap();
    const startOf = new Map<number, Port>();
    const TURN = 3, OVERLAP = 7, NEAR = 2.5, CROSS = 10;
    // Côté préféré : face à face, au milieu du côté ; les autres restent possibles (contournement) mais coûtent.
    const facing = (p: Port, own: Box, other: Box): number => {
      // Les faces d'un arbre d'héritage (bas du parent, haut des enfants) sont réservées à ses triangles.
      const taken = (p.dir === 2 && busParents.has(own.id)) || (p.dir === 0 && busChildren.has(own.id)) ? 12 : 0;
      const below = other.y > own.y + own.h, above = other.y + other.h < own.y;
      const right = other.x > own.x + own.w, left = other.x + other.w < own.x;
      const want = below ? 2 : above ? 0 : right ? 1 : left ? 3 : -1;
      const off = p.dir % 2 === 0 ? Math.abs(p.px - (own.x + own.w / 2)) : Math.abs(p.py - (own.y + own.h / 2));
      const wrong = want < 0 ? 0 : p.dir === want ? 0 : p.dir === (want + 2) % 4 ? 5 : 2.5;
      return wrong + off * 0.03 + taken;
    };
    const used2cost = (u: number) => (u === 2 ? OVERLAP : u === 1 ? NEAR : 0);
    for (const s of starts) {
      const cell = s.cj * cols + s.ci;
      const st = cell * 4 + s.dir;
      const pen = used2cost((s.dir % 2 === 0 ? usedV : usedH)[cell]!) + facing(s, a, b);
      if (pen < cost[st]!) { cost[st] = pen; startOf.set(st, s); heap.push(pen + h(s.ci, s.cj), st); }
    }
    const closed = new Uint8Array(N);
    let guard = 0;
    while (heap.size && guard++ < 400000) {
      const [, node] = heap.pop();
      if (node >= N) {
        // Terminal : on a atteint la case d'arrivée d'une boîte cible.
        let st = node - N;
        const cells: [number, number][] = [];
        const end = goalAt.get(Math.floor(st / 4))!;
        for (;;) {
          const cell = Math.floor(st / 4);
          cells.push([(cell % cols) * S, Math.floor(cell / cols) * S]);
          const p = prev[st]!;
          if (p < 0) break;
          st = p;
        }
        cells.reverse();
        const start = startOf.get(st)!;
        return compact([[start.px, start.py], ...cells, [end.px, end.py]]);
      }
      if (closed[node]) continue;
      closed[node] = 1;
      const cell = Math.floor(node / 4), dir = node % 4;
      const i = cell % cols, j = Math.floor(cell / cols);
      const g0 = cost[node]!;
      const goal = goalAt.get(cell);
      if (goal) {
        // Arrivée : on tourne si besoin pour rentrer dans la boîte (dir opposée à la sortie du port).
        const inward = (goal.dir + 2) % 4;
        heap.push(g0 + (dir === inward ? 0 : TURN) + facing(goal, b, a), N + node);
      }
      for (let nd = 0; nd < 4; nd++) {
        if (nd === (dir + 2) % 4) continue;
        const ni = i + DIRS[nd]![0], nj = j + DIRS[nd]![1];
        if (ni < 0 || nj < 0 || ni >= cols || nj >= nrows) continue;
        const nc = nj * cols + ni;
        if (blocked[nc]) continue;
        const horizontal = nd % 2 === 1;
        const own = used2cost((horizontal ? usedH : usedV)[nc]!);
        const cross = (horizontal ? usedV : usedH)[nc] === 2 ? CROSS : 0;
        const g = g0 + 1 + (nd === dir ? 0 : TURN) + own + cross;
        const ns = nc * 4 + nd;
        if (g < cost[ns]!) { cost[ns] = g; prev[ns] = node; heap.push(g + h(ni, nj), ns); }
      }
    }
    return null;
  };

  const busParents = new Set(hier.filter((e) => level.get(e.from)! === level.get(e.to)! + 1).map((e) => e.to));
  const busChildren = new Set(hier.filter((e) => level.get(e.from)! === level.get(e.to)! + 1).map((e) => e.from));

  /* ── Héritage et réalisation : arbre à la UML, un « bus » horizontal entre deux rangées. ── */
  const routed = new Map<UmlEdge, [number, number][]>();
  const snap = (x: number, b: Box) => Math.min(b.x + b.w - 8, Math.max(b.x + 8, Math.round(x / S) * S));
  const busSlot = new Map<string, number>(); // « rangée|parent » → numéro de bus dans l'espace entre rangées
  {
    const adjacent = hier.filter((e) => level.get(e.from)! === level.get(e.to)! + 1);
    const byParent = new Map<string, UmlEdge[]>();
    for (const e of adjacent) byParent.set(e.to, [...(byParent.get(e.to) ?? []), e]);
    const parentsByRow = new Map<number, string[]>();
    for (const p of byParent.keys()) parentsByRow.set(level.get(p)!, [...(parentsByRow.get(level.get(p)!) ?? []), p]);
    for (const [r, ps] of parentsByRow) {
      ps.sort((p, q) => box.get(p)!.x - box.get(q)!.x);
      ps.forEach((p, i) => busSlot.set(`${r}|${p}`, i % 4));
    }
    // Un point d'arrivée par (parent, nature du lien) ; un point de départ par (enfant, parent).
    const parentKinds = new Map<string, EdgeKind[]>();
    for (const e of adjacent) {
      const ks = parentKinds.get(e.to) ?? [];
      if (!ks.includes(e.kind)) ks.push(e.kind);
      parentKinds.set(e.to, ks);
    }
    const byChild = new Map<string, UmlEdge[]>();
    for (const e of adjacent) byChild.set(e.from, [...(byChild.get(e.from) ?? []), e]);
    for (const [, list] of byChild) list.sort((p, q) => box.get(p.to)!.x - box.get(q.to)!.x);
    for (const e of adjacent) {
      const c = box.get(e.from)!, p = box.get(e.to)!;
      const ks = parentKinds.get(e.to)!;
      const pOff = (ks.indexOf(e.kind) - (ks.length - 1) / 2) * 24;
      const siblings = byChild.get(e.from)!;
      const cOff = (siblings.indexOf(e) - (siblings.length - 1) / 2) * 24;
      const px = snap(p.x + p.w / 2 + pOff, p);
      const cxp = snap(c.x + c.w / 2 + cOff, c);
      const r = level.get(e.to)!;
      const busY = Math.round((rowBottom[r]! + 30 + busSlot.get(`${r}|${e.to}`)! * 10) / S) * S;
      const path = compact([[cxp, c.y], [cxp, busY], [px, busY], [px, p.y + p.h]]);
      routed.set(e, path);
      mark(path);
    }
  }

  /* ── Les autres liens : A*, du plus court au plus long pour que les petits ne soient pas gênés. ── */
  const rest = m.edges.filter((e) => !routed.has(e));
  const span = (e: UmlEdge) => Math.hypot(box.get(e.from)!.x - box.get(e.to)!.x, box.get(e.from)!.y - box.get(e.to)!.y);
  for (const e of [...rest].sort((p, q) => span(p) - span(q))) {
    const a = box.get(e.from)!, b = box.get(e.to)!;
    let path: [number, number][] | null;
    if (e.from === e.to) {
      const xr = a.x + a.w, ya = a.y + 10, yb = a.y + Math.min(a.h - 10, 34);
      path = [[xr, ya], [xr + 34, ya], [xr + 34, yb], [xr, yb]];
    } else {
      path = route(a, b);
    }
    if (!path) {
      const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
      path = [[ax, ay], [bx, by]];
    }
    routed.set(e, path);
    mark(path);
  }

  /* ── Libellés et multiplicités. ── */
  const anchorNear = (p: [number, number], d: [number, number], arriving: boolean): TextAt => {
    // d = sens du trait au point p ; on pose le texte contre le trait, du côté dégagé.
    const [dx, dy] = d;
    const away = arriving ? [-dx, -dy] : [dx, dy]; // vers l'intérieur du trait
    if (Math.abs(dy) >= Math.abs(dx)) return { x: p[0] + 9, y: p[1] + (away[1]! > 0 ? 15 : -6), anchor: 'start' };
    return { x: p[0] + (away[0]! > 0 ? 6 : -6), y: p[1] - 6, anchor: away[0]! > 0 ? 'start' : 'end' };
  };
  const dirOf = (a: [number, number], b: [number, number]): [number, number] => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
  // Les multiplicités sont posées contre les extrémités ; les libellés cherchent un endroit dégagé sur le trait.
  type Rect = [number, number, number, number];
  const hit = (a: Rect, b: Rect) => a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
  const textRect = (t: TextAt, text: string): Rect => {
    const w = text.length * 6.2 + 6;
    const x0 = t.anchor === 'start' ? t.x : t.anchor === 'end' ? t.x - w : t.x - w / 2;
    return [x0 - 1, t.y - 11, x0 + w, t.y + 3];
  };
  const segRects: { e: UmlEdge; r: Rect }[] = [];
  for (const e of m.edges) {
    const path = routed.get(e)!;
    for (let k = 0; k + 1 < path.length; k++) {
      const [x1, y1] = path[k]!, [x2, y2] = path[k + 1]!;
      segRects.push({ e, r: [Math.min(x1, x2) - 1, Math.min(y1, y2) - 1, Math.max(x1, x2) + 1, Math.max(y1, y2) + 1] });
    }
  }
  const boxRects: Rect[] = boxes.map((b) => [b.x - 2, b.y - 2, b.x + b.w + 2, b.y + b.h + 2]);
  const taken: Rect[] = [];
  const crowd = (r: Rect, own: UmlEdge) =>
    boxRects.filter((b) => hit(r, b)).length * 20 + segRects.filter((s) => s.e !== own && hit(r, s.r)).length * 6 + taken.filter((t) => hit(r, t)).length * 20;

  const multAt = new Map<UmlEdge, { from: TextAt | null; to: TextAt | null }>();
  for (const e of m.edges) {
    const path = routed.get(e)!;
    const first = path[0]!, second = path[1]!, last = path[path.length - 1]!, beforeLast = path[path.length - 2]!;
    const from = e.fromMult ? anchorNear(first, dirOf(first, second), false) : null;
    const to = e.toMult ? anchorNear(last, dirOf(beforeLast, last), true) : null;
    if (from) taken.push(textRect(from, e.fromMult!));
    if (to) taken.push(textRect(to, e.toMult!));
    multAt.set(e, { from, to });
  }
  const labelFor = (e: UmlEdge): TextAt | null => {
    if (!e.label) return null;
    const path = routed.get(e)!;
    const w = e.label.length * 6.2 + 6;
    let best: { at: TextAt; score: number } | null = null;
    for (let k = 0; k + 1 < path.length; k++) {
      const p = path[k]!, q = path[k + 1]!;
      const len = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      for (const t of [0.5, 0.3, 0.7]) {
        const px = p[0] + (q[0] - p[0]) * t, py = p[1] + (q[1] - p[1]) * t;
        const options: TextAt[] = p[1] === q[1]
          ? [{ x: px, y: py - 6, anchor: 'middle' }, { x: px, y: py + 15, anchor: 'middle' }]
          : p[0] === q[0]
            ? [{ x: px + 8, y: py + 4, anchor: 'start' }, { x: px - 8, y: py + 4, anchor: 'end' }]
            : [{ x: px + 8, y: py - 6, anchor: 'start' }];
        for (const at of options) {
          const score = crowd(textRect(at, e.label), e) + (t === 0.5 ? 0 : 1.5) - len / 150 + (p[1] === q[1] && w > len ? (w - len) / 8 : 0);
          if (!best || score < best.score) best = { at, score };
        }
      }
    }
    if (best) taken.push(textRect(best.at, e.label));
    return best?.at ?? null;
  };
  const edges: LaidEdge[] = m.edges.map((e) => ({
    ...e,
    path: routed.get(e)!,
    labelAt: labelFor(e),
    fromMultAt: multAt.get(e)!.from,
    toMultAt: multAt.get(e)!.to
  }));

  // Cadre final : tout ce qui est dessiné, avec un peu d'air.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const b of boxes) { grow(b.x, b.y); grow(b.x + b.w, b.y + b.h); }
  for (const e of edges) {
    for (const [x, y] of e.path) grow(x, y);
    for (const t of [e.labelAt && { t: e.label!, at: e.labelAt }, e.fromMultAt && { t: e.fromMult!, at: e.fromMultAt }, e.toMultAt && { t: e.toMult!, at: e.toMultAt }]) {
      if (!t) continue;
      const w = t.t.length * 6.6;
      const x0 = t.at.anchor === 'start' ? t.at.x : t.at.anchor === 'end' ? t.at.x - w : t.at.x - w / 2;
      grow(x0, t.at.y - 12); grow(x0 + w, t.at.y + 4);
    }
  }
  const pad = 16;
  const dx = pad - minX, dy = pad - minY;
  for (const b of boxes) { b.x += dx; b.y += dy; }
  for (const e of edges) {
    e.path = e.path.map(([x, y]) => [x + dx, y + dy] as [number, number]);
    for (const t of [e.labelAt, e.fromMultAt, e.toMultAt]) if (t) { t.x += dx; t.y += dy; }
  }
  return { boxes, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad, edges };
}
