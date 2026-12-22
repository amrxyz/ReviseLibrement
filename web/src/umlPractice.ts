/**
 * Pratique des diagrammes de classes : corriger un diagramme construit par l'étudiant contre celui du prof, fabriquer un
 * diagramme « avec des erreurs à trouver », traduire une relation en Java. Fonctions pures, sans React : testées par
 * server/test/uml-practice.test.ts, utilisées par pages/UmlPattern.tsx et pages/UmlWorkshop.tsx.
 */
import { seededShuffle } from './taskGrade.ts';
import { edgeKey, parseMember, parseUml, type EdgeKind, type NodeKind, type UmlEdge, type UmlModel, type UmlNode } from './uml.ts';

export type Accept =
  | { edge: string; alt: string[]; note: string }
  | { node: string; kinds: NodeKind[]; note: string };

export const EDGE_KINDS: EdgeKind[] = ['extends', 'implements', 'association', 'aggregation', 'composition', 'dependency'];
export const NODE_KINDS: NodeKind[] = ['class', 'abstract', 'interface'];

export const KIND_NAME: Record<EdgeKind, string> = {
  extends: 'héritage', implements: 'réalisation', association: 'association',
  aggregation: 'agrégation', composition: 'composition', dependency: 'dépendance'
};
export const NODE_KIND_NAME: Record<NodeKind, string> = { class: 'classe', abstract: 'classe abstraite', interface: 'interface' };

/** « A hérite de B » : la phrase qui se lit dans le sens de la relation. */
export function readEdge(e: Pick<UmlEdge, 'from' | 'to' | 'kind'>): string {
  const { from: a, to: b } = e;
  switch (e.kind) {
    case 'extends': return `${a} hérite de ${b}`;
    case 'implements': return `${a} réalise (implémente) ${b}`;
    case 'association': return `${a} connaît ${b} (un attribut de ${a} référence ${b})`;
    case 'aggregation': return `${a} agrège des ${b} (losange vide côté ${a})`;
    case 'composition': return `${a} est composé de ${b} (losange plein côté ${a})`;
    case 'dependency': return `${a} utilise ou crée ${b}, sans le garder en attribut`;
  }
}

/** Une relation qui n'a pas de sens : aucune. Toutes se lisent de `from` vers `to` (le losange est du côté de `from`). */
export const reversed = (e: UmlEdge): UmlEdge => ({ ...e, from: e.to, to: e.from, fromMult: e.toMult, toMult: e.fromMult });

/* ───────────── Correction d'un diagramme ───────────── */

export interface Finding {
  level: 'error' | 'note';
  text: string;
  /** L'élément de la référence concerné (nom de classe ou clé de relation) : sert à afficher son « pourquoi ». */
  key?: string;
  /** L'élément de l'étudiant concerné. */
  node?: string;
  edge?: number;
}
export interface GradeResult {
  /** Entre 0 et 1. */
  score: number;
  findings: Finding[];
  /** État de chaque élément de l'étudiant, pour le colorer sur son diagramme. */
  nodes: Record<string, 'ok' | 'err'>;
  edges: Record<number, 'ok' | 'err'>;
  /** Tout est juste (aux variantes acceptées près). */
  perfect: boolean;
}

/** Une clé de contenu sans son rôle éventuel (« A o-- B : rôle » → « A o-- B »), espaces normalisés. */
export const normKey = (k: string): string => k.replace(/\s*:.*$/, '').replace(/\s+/g, ' ').trim();

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Conseil ciblé quand l'étudiant a confondu deux natures de relation. */
function confusionHint(want: EdgeKind, got: EdgeKind, target: UmlNode | undefined): string {
  const pair = new Set([want, got]);
  if (pair.has('extends') && pair.has('implements')) {
    return target?.kind === 'interface'
      ? `${target.id} est une interface : on la réalise (trait pointillé, triangle creux).`
      : `${target?.id ?? 'La cible'} est une classe : on en hérite (trait plein, triangle creux).`;
  }
  if (pair.has('aggregation') && pair.has('composition')) {
    return want === 'composition'
      ? 'Les parties naissent et meurent avec le tout (créées par lui) : composition, losange plein.'
      : 'Les parties existent sans le tout (reçues de l’extérieur, partagées) : agrégation, losange vide.';
  }
  if (pair.has('association') && pair.has('dependency')) {
    return want === 'association'
      ? 'La classe garde une référence en attribut : association (trait plein).'
      : 'Simple usage passager (paramètre, variable locale, création) : dépendance (pointillés).';
  }
  if (pair.has('association') && pair.has('aggregation')) {
    return want === 'aggregation'
      ? 'Le prof dessine ici un losange vide : l’objet référencé fait partie de celui qui le contient (relation « tout / partie »).'
      : 'Il n’y a pas de relation « tout / partie » ici : une simple association (flèche ouverte) suffit.';
  }
  if (want === 'extends' || want === 'implements') return 'Une relation « est un » se dessine avec un triangle creux vers le parent.';
  return '';
}

/**
 * Compare le diagramme de l'étudiant à la référence. Les classes se comparent par leur nom et leur nature, les relations par
 * leurs extrémités, leur nature et leur sens ; une variante listée dans `accept` compte juste, avec une remarque.
 * Crédit partiel : une classe de la mauvaise nature, ou une relation de la bonne paire mais du mauvais type ou à l'envers, vaut ½.
 */
export function gradeDiagram(ref: UmlModel, student: UmlModel, accept: Accept[] = []): GradeResult {
  const findings: Finding[] = [];
  const nodes: GradeResult['nodes'] = {};
  const edges: GradeResult['edges'] = {};
  let credit = 0;
  let total = 0;

  const refNode = new Map(ref.nodes.map((n) => [n.id, n]));
  const stuNode = new Map(student.nodes.map((n) => [n.id, n]));

  for (const n of ref.nodes) {
    total += 1;
    const s = stuNode.get(n.id);
    if (!s) {
      findings.push({ level: 'error', text: `Il manque ${NODE_KIND_NAME[n.kind] === 'interface' ? 'l’interface' : 'la classe'} « ${n.id} ».`, key: n.id });
      continue;
    }
    if (s.kind === n.kind) { credit += 1; nodes[n.id] = 'ok'; continue; }
    const alt = accept.find((a): a is Extract<Accept, { node: string }> => 'node' in a && a.node === n.id && a.kinds.includes(s.kind));
    if (alt) {
      credit += 1; nodes[n.id] = 'ok';
      findings.push({ level: 'note', text: `« ${n.id} » en ${NODE_KIND_NAME[s.kind]} : accepté. ${alt.note}`, key: n.id, node: n.id });
      continue;
    }
    credit += 0.5; nodes[n.id] = 'err';
    findings.push({ level: 'error', text: `« ${n.id} » doit être ${n.kind === 'interface' ? 'une interface' : n.kind === 'abstract' ? 'une classe abstraite (nom en italique)' : 'une classe concrète'}, pas ${s.kind === 'interface' ? 'une interface' : s.kind === 'abstract' ? 'une classe abstraite' : 'une classe concrète'}.`, key: n.id, node: n.id });
  }
  for (const s of student.nodes) {
    if (refNode.has(s.id)) continue;
    total += 1; nodes[s.id] = 'err';
    findings.push({ level: 'error', text: `« ${s.id} » ne fait pas partie de ce diagramme.`, node: s.id });
  }

  // Relations : d'abord les correspondances exactes (ou acceptées), puis celles de la bonne paire, enfin les manques et les excès.
  const refLeft = ref.edges.map((e, i) => ({ e, i }));
  const stuLeft = student.edges.map((e, i) => ({ e, i }));
  const altsOf = (e: UmlEdge): { edges: UmlEdge[]; note: string } | null => {
    const a = accept.find((x): x is Extract<Accept, { edge: string }> => 'edge' in x && normKey(x.edge) === edgeKey(e));
    return a ? { edges: a.alt.flatMap((l) => parseUml(l).edges), note: a.note } : null;
  };
  const same = (a: UmlEdge, b: UmlEdge) => a.from === b.from && a.to === b.to && a.kind === b.kind;
  total += ref.edges.length;

  for (let r = refLeft.length - 1; r >= 0; r--) {
    const { e } = refLeft[r]!;
    let k = stuLeft.findIndex((s) => same(s.e, e));
    let note: string | null = null;
    if (k < 0) {
      const alts = altsOf(e);
      if (alts) {
        k = stuLeft.findIndex((s) => alts.edges.some((a) => same(s.e, a)));
        if (k >= 0) note = alts.note;
      }
    }
    if (k < 0) continue;
    const s = stuLeft[k]!;
    credit += 1; edges[s.i] = 'ok';
    if (note) findings.push({ level: 'note', text: `${edgeKey(s.e)} : accepté. ${note}`, key: edgeKey(e), edge: s.i });
    refLeft.splice(r, 1);
    stuLeft.splice(k, 1);
  }

  for (let r = refLeft.length - 1; r >= 0; r--) {
    const { e } = refLeft[r]!;
    const pk = pairKey(e.from, e.to);
    const candidates = stuLeft.filter((s) => pairKey(s.e.from, s.e.to) === pk);
    if (!candidates.length) continue;
    const s = candidates.find((c) => c.e.from === e.from) ?? candidates[0]!;
    const flipped = s.e.from !== e.from;
    const kindOk = s.e.kind === e.kind;
    credit += kindOk || !flipped ? 0.5 : 0.25;
    edges[s.i] = 'err';
    const parts: string[] = [];
    if (!kindOk) parts.push(`${KIND_NAME[e.kind]} attendue, pas ${KIND_NAME[s.e.kind]}.`);
    if (flipped) parts.push(`À l’envers : ${readEdge(e)}.`);
    const hint = kindOk ? '' : confusionHint(e.kind, s.e.kind, refNode.get(e.to));
    findings.push({ level: 'error', text: `Entre « ${e.from} » et « ${e.to} » : ${parts.join(' ')}${hint ? ` ${hint}` : ''}`, key: edgeKey(e), edge: s.i });
    refLeft.splice(r, 1);
    stuLeft.splice(stuLeft.indexOf(s), 1);
  }

  for (const { e } of refLeft) {
    findings.push({ level: 'error', text: `Il manque une relation : ${readEdge(e)} (${KIND_NAME[e.kind]}).`, key: edgeKey(e) });
  }
  for (const s of stuLeft) {
    total += 1; edges[s.i] = 'err';
    findings.push({ level: 'error', text: `Relation en trop : ${edgeKey(s.e)} (${KIND_NAME[s.e.kind]}).`, edge: s.i });
  }

  const errors = findings.filter((f) => f.level === 'error').length;
  return { score: total ? credit / total : 1, findings, nodes, edges, perfect: errors === 0 };
}

/* ───────────── « Repère les erreurs » : un diagramme presque juste ───────────── */

/** Les marques d'un membre : visibilité (« + », « - », « # », « ~ » ou rien), statique (souligné), abstrait (italique). */
export interface MemberMarks { vis: string; isStatic: boolean; isAbstract: boolean }

/** Un membre écrit comme dans le langage UML, découpé en marques et en texte nu (« uniqueInstance: Singleton »). */
export function memberParts(raw: string): MemberMarks & { text: string } {
  const m = parseMember(raw);
  const vis = /^[-+#~]/.test(m.text) ? m.text[0]! : '';
  return { vis, isStatic: m.isStatic, isAbstract: m.isAbstract, text: vis ? m.text.slice(1) : m.text };
}
export const memberRaw = (text: string, k: MemberMarks): string => `${k.vis}${k.isStatic ? 'static ' : ''}${k.isAbstract ? 'abstract ' : ''}${text}`;
export const sameMarks = (a: MemberMarks, b: MemberMarks): boolean => a.vis === b.vis && a.isStatic === b.isStatic && a.isAbstract === b.isAbstract;

export interface Mutation {
  /** Ce qui a été changé : une relation (son indice), la nature d'une classe, ou un membre d'une classe (son indice). */
  target: { edge: number } | { node: string } | { node: string; member: number };
  /** La version juste de l'élément. */
  right: string;
  /** La version fausse affichée. */
  wrong: string;
  /** Ce qu'il fallait voir. */
  explain: string;
  /** Pour corriger : la bonne nature (et le sens) d'une relation, la bonne nature d'une classe, les bonnes marques d'un membre. */
  fix: { kind: EdgeKind; flip: boolean } | { nodeKind: NodeKind } | { member: MemberMarks };
}

/** Ce que l'étudiant signale sur une classe : sa nature, ou un de ses membres (avec les marques qu'il propose). */
export type NodeFlag = { kind: NodeKind } | ({ member: number } & MemberMarks);

/** Confusions plausibles : ce qu'un étudiant met à la place de chaque relation. */
const SWAPS: Record<EdgeKind, EdgeKind[]> = {
  extends: ['implements', 'association'],
  implements: ['extends', 'dependency'],
  association: ['dependency', 'aggregation'],
  aggregation: ['composition', 'association'],
  composition: ['aggregation'],
  dependency: ['association']
};

export const VIS_NAME: Record<string, string> = { '+': 'public', '-': 'privé', '#': 'protégé', '~': 'paquetage', '': 'sans visibilité' };

/**
 * Le diagramme de référence avec `count` fautes typiques (nature d'une relation, sens inversé, nature d'une classe, membre
 * mal marqué : constructeur public, « static » ou « abstract » oublié), toujours sur des éléments différents et jamais une
 * variante acceptée. Même graine = mêmes fautes.
 */
export function mutate(ref: UmlModel, accept: Accept[], seed: string, count = 3): { model: UmlModel; mutations: Mutation[] } {
  const model: UmlModel = { nodes: ref.nodes.map((n) => ({ ...n, members: [...n.members] })), edges: ref.edges.map((e) => ({ ...e })) };
  const tolerated = new Set<string>();
  for (const a of accept) {
    if ('edge' in a) for (const l of a.alt) for (const e of parseUml(l).edges) tolerated.add(edgeKey(e));
    else for (const k of a.kinds) tolerated.add(`${a.node}:${k}`);
  }
  const exists = (e: UmlEdge) => model.edges.some((x) => x.from === e.from && x.to === e.to && x.kind === e.kind);
  const nodeKind = new Map(ref.nodes.map((n) => [n.id, n.kind]));

  type Cand = () => Mutation | null;
  const cands: Cand[] = [];
  ref.edges.forEach((orig, i) => {
    for (const k of SWAPS[orig.kind]) {
      cands.push(() => {
        const bad: UmlEdge = { ...orig, kind: k };
        // « B hérite d'une interface » n'est pas une faute si B est une interface ; on ne propose que des confusions franches.
        if (k === 'implements' && nodeKind.get(orig.to) !== 'interface' && nodeKind.get(orig.from) === 'interface') return null;
        if (tolerated.has(edgeKey(bad)) || exists(bad)) return null;
        model.edges[i] = bad;
        return {
          target: { edge: i }, right: edgeKey(orig), wrong: edgeKey(bad), fix: { kind: orig.kind, flip: false },
          explain: `${KIND_NAME[k]} dessinée au lieu d’une ${KIND_NAME[orig.kind]} : ${readEdge(orig)}. ${confusionHint(orig.kind, k, ref.nodes.find((n) => n.id === orig.to))}`.trim()
        };
      });
    }
    if (orig.from !== orig.to) {
      cands.push(() => {
        const bad = reversed(orig);
        if (tolerated.has(edgeKey(bad)) || exists(bad)) return null;
        model.edges[i] = bad;
        return { target: { edge: i }, right: edgeKey(orig), wrong: edgeKey(bad), fix: { kind: orig.kind, flip: true }, explain: `Sens inversé : ${readEdge(orig)}, pas l’inverse.` };
      });
    }
  });
  ref.nodes.forEach((n, j) => {
    const wrongKinds: NodeKind[] = n.kind === 'class' ? ['interface'] : n.kind === 'abstract' ? ['class', 'interface'] : ['class'];
    for (const k of wrongKinds) {
      cands.push(() => {
        if (tolerated.has(`${n.id}:${k}`)) return null;
        // Une classe concrète qui n'a ni parent ni enfant changée en interface serait une devinette : on vise les hiérarchies.
        const inHier = ref.edges.some((e) => (e.kind === 'extends' || e.kind === 'implements') && (e.from === n.id || e.to === n.id));
        if (!inHier) return null;
        model.nodes[j] = { ...model.nodes[j]!, kind: k };
        const say = (x: NodeKind) => (x === 'interface' ? 'une interface' : x === 'abstract' ? 'une classe abstraite' : 'une classe concrète');
        return {
          target: { node: n.id }, right: `${n.id} : ${NODE_KIND_NAME[n.kind]}`, wrong: `${n.id} : ${NODE_KIND_NAME[k]}`, fix: { nodeKind: n.kind },
          explain: `« ${n.id} » est ${say(n.kind)}, pas ${say(k)}.`
        };
      });
    }
    n.members.forEach((raw, i) => {
      const p = memberParts(raw);
      const set = (bad: MemberMarks, explain: string): Cand => () => {
        model.nodes[j] = { ...model.nodes[j]!, members: model.nodes[j]!.members.map((x, k) => (k === i ? memberRaw(p.text, bad) : x)) };
        return { target: { node: n.id, member: i }, right: memberRaw(p.text, p), wrong: memberRaw(p.text, bad), fix: { member: { vis: p.vis, isStatic: p.isStatic, isAbstract: p.isAbstract } }, explain };
      };
      const ctor = p.text.startsWith(`${n.id}(`);
      if (ctor && (p.vis === '-' || p.vis === '#')) cands.push(set({ ...p, vis: '+' }, `Le constructeur de « ${n.id} » est ${VIS_NAME[p.vis]} : sinon n’importe quel client pourrait faire new ${n.id}().`));
      if (p.isStatic) cands.push(set({ ...p, isStatic: false }, `« ${p.text} » est statique (souligné) : il appartient à la classe elle-même, pas à chaque objet.`));
      if (p.isAbstract) cands.push(set({ ...p, isAbstract: false }, `« ${p.text} » est abstraite (italique) : ${n.id} la déclare sans la définir, les sous-classes la redéfinissent.`));
    });
  });

  // Une faute par élément ; une classe dont la nature est faussée ne porte ni relation ni membre faussé en plus : chaque faute se voit seule.
  const occupies = (m: Mutation): string[] => {
    if ('edge' in m.target) { const e = ref.edges[m.target.edge]!; return [`r:${m.target.edge}`, `near:${e.from}`, `near:${e.to}`]; }
    if ('member' in m.target) return [`m:${m.target.node}:${m.target.member}`, `mem:${m.target.node}`];
    return [`kind:${m.target.node}`];
  };
  const forbids = (m: Mutation): string[] => {
    if ('edge' in m.target) { const e = ref.edges[m.target.edge]!; return [`r:${m.target.edge}`, `kind:${e.from}`, `kind:${e.to}`]; }
    if ('member' in m.target) return [`m:${m.target.node}:${m.target.member}`, `kind:${m.target.node}`];
    return [`kind:${m.target.node}`, `near:${m.target.node}`, `mem:${m.target.node}`];
  };
  const mutations: Mutation[] = [];
  const taken = new Set<string>();
  for (const c of seededShuffle(cands, seed)) {
    if (mutations.length >= count) break;
    const before = JSON.stringify(model);
    const m = c();
    if (!m) continue;
    if (forbids(m).some((k) => taken.has(k))) { const saved = JSON.parse(before) as UmlModel; model.nodes = saved.nodes; model.edges = saved.edges; continue; }
    for (const k of occupies(m)) taken.add(k);
    mutations.push(m);
  }
  return { model, mutations };
}

/** Correction de « repère les erreurs » : chaque faute trouvée et bien corrigée vaut 1, trouvée sans la bonne correction ½, chaque fausse alerte −½. */
export function gradeSpotting(
  mutations: Mutation[],
  flags: { edges: Record<number, { kind: EdgeKind; flip: boolean }>; nodes: Record<string, NodeFlag[]> }
): { score: number; found: boolean[]; fixed: boolean[]; falseAlarms: number } {
  const found: boolean[] = [];
  const fixed: boolean[] = [];
  let credit = 0;
  const matched = new Set<string>();
  for (const m of mutations) {
    let f = false, x = false;
    if ('edge' in m.target) {
      const g = flags.edges[m.target.edge];
      const fx = m.fix as { kind: EdgeKind; flip: boolean };
      f = !!g; x = !!g && g.kind === fx.kind && g.flip === fx.flip;
      if (g) matched.add(`e${m.target.edge}`);
    } else if ('member' in m.target) {
      const idx = m.target.member;
      const list = flags.nodes[m.target.node] ?? [];
      const k = list.findIndex((g) => 'member' in g && g.member === idx);
      f = k >= 0; x = f && sameMarks(list[k] as MemberMarks, (m.fix as { member: MemberMarks }).member);
      if (f) matched.add(`n${m.target.node}#${k}`);
    } else {
      const list = flags.nodes[m.target.node] ?? [];
      const k = list.findIndex((g) => 'kind' in g);
      f = k >= 0; x = f && (list[k] as { kind: NodeKind }).kind === (m.fix as { nodeKind: NodeKind }).nodeKind;
      if (f) matched.add(`n${m.target.node}#${k}`);
    }
    found.push(f); fixed.push(x);
    credit += x ? 1 : f ? 0.5 : 0;
  }
  const falseAlarms = Object.keys(flags.edges).filter((k) => !matched.has(`e${k}`)).length
    + Object.entries(flags.nodes).reduce((n, [id, list]) => n + list.filter((_, k) => !matched.has(`n${id}#${k}`)).length, 0);
  return { score: Math.max(0, (credit - falseAlarms * 0.5) / Math.max(1, mutations.length)), found, fixed, falseAlarms };
}

/* ───────────── UML ↔ Java ───────────── */

const field = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const many = (m?: string) => !!m && /\*|\.\.[2-9n]/.test(m);

/**
 * Le code Java qui correspond à une relation : c'est ce qu'on écrit quand on passe du diagramme au code, et ce qu'on doit
 * reconnaître quand on dessine le diagramme d'un code. `ref` donne la nature des classes (interface ou non).
 */
export function javaFor(e: UmlEdge, ref?: UmlModel): string {
  const kindOf = (id: string) => ref?.nodes.find((n) => n.id === id)?.kind ?? 'class';
  const head = (id: string) => (kindOf(id) === 'interface' ? `interface ${id}` : `${kindOf(id) === 'abstract' ? 'abstract class' : 'class'} ${id}`);
  const name = e.label && /^[a-z]\w*$/.test(e.label) ? e.label : field(e.to);
  const type = many(e.toMult) ? `List<${e.to}>` : e.to;
  switch (e.kind) {
    case 'extends': return `${head(e.from)} extends ${e.to} { … }`;
    case 'implements': return `${head(e.from)} implements ${e.to} { … }`;
    case 'association': return `${head(e.from)} {\n    private ${type} ${name};\n}`;
    case 'aggregation': return many(e.toMult)
      ? `${head(e.from)} {\n    private List<${e.to}> ${name} = new ArrayList<>();\n    void add(${e.to} x) { ${name}.add(x); }   // reçus de l'extérieur\n}`
      : `${head(e.from)} {\n    private ${e.to} ${name};\n    ${e.from}(${e.to} ${name}) { this.${name} = ${name}; }   // reçu de l'extérieur\n}`;
    case 'composition': return `${head(e.from)} {\n    private ${type} ${name} = new ${many(e.toMult) ? 'ArrayList<>' : e.to}();   // créé et détenu par ${e.from}\n}`;
    case 'dependency': return /cr[ée]e|create/i.test(e.label ?? '')
      ? `${head(e.from)} {\n    ${e.to} make() { return new ${e.to}(); }   // aucun attribut de type ${e.to}\n}`
      : `${head(e.from)} {\n    void run(${e.to} x) { … }   // ${e.to} en paramètre, pas en attribut\n}`;
  }
}

export interface JavaQuiz { edge: UmlEdge; key: string; choices: string[]; answer: number }

/** Pour chaque relation d'un diagramme : le bon code Java parmi quatre (les trois autres sont les traductions d'autres relations). */
export function javaQuizzes(ref: UmlModel, seed: string): JavaQuiz[] {
  return ref.edges.map((e, i) => {
    const right = javaFor(e, ref);
    const others = seededShuffle(EDGE_KINDS.filter((k) => k !== e.kind), `${seed}:${i}`)
      .map((k) => javaFor({ ...e, kind: k }, ref))
      .filter((c) => c !== right);
    // Le même code à l'envers est la confusion la plus fréquente : on la propose toujours quand elle diffère.
    const flipped = e.from !== e.to ? javaFor(reversed(e), ref) : null;
    const wrong = [...new Set([...(flipped && flipped !== right ? [flipped] : []), ...others])].slice(0, 3);
    const choices = seededShuffle([right, ...wrong], `${seed}#${i}`);
    return { edge: e, key: edgeKey(e), choices, answer: choices.indexOf(right) };
  });
}

/* ───────────── Construction guidée ───────────── */

/** Ce qui est visible après les `upto` premières étapes : classes et relations révélées (une relation fait apparaître ses deux classes). */
export function walkVisible(ref: UmlModel, steps: { add: string[] }[], upto: number): { nodes: Set<string>; edges: Set<number> } {
  const nodes = new Set<string>();
  const edges = new Set<number>();
  const keys = ref.edges.map(edgeKey);
  for (const s of steps.slice(0, upto)) {
    for (const a of s.add) {
      const k = keys.indexOf(normKey(a));
      if (k >= 0) { edges.add(k); nodes.add(ref.edges[k]!.from); nodes.add(ref.edges[k]!.to); } else nodes.add(a.trim());
    }
  }
  return { nodes, edges };
}

/** Le sous-diagramme formé des classes et relations données. */
export function subModel(ref: UmlModel, nodes: Set<string>, edges: Set<number>): UmlModel {
  return { nodes: ref.nodes.filter((n) => nodes.has(n.id)), edges: ref.edges.filter((_, i) => edges.has(i)) };
}

/** Les éléments d'un diagramme que désignent les clés d'un contenu (classe ou relation) ; null si la clé ne désigne rien. */
export function resolveKey(ref: UmlModel, key: string): { node: string } | { edge: number } | null {
  const k = normKey(key);
  if (ref.nodes.some((n) => n.id === k)) return { node: k };
  const i = ref.edges.findIndex((e) => edgeKey(e) === k);
  return i >= 0 ? { edge: i } : null;
}

/* ───────────── Révision éclair : les relations et la notation, par cœur ───────────── */

/** Ce qu'on montre : un dessin de relation, un texte ou un bout de code. */
export type FlashFace = { kind: 'sample'; edge: EdgeKind } | { kind: 'text'; text: string } | { kind: 'code'; code: string };
export interface FlashCard { id: string; prompt: string; show?: FlashFace; choices: FlashFace[]; answer: number; explain: string }

/** Situations sans ambiguïté, et la relation qu'elles demandent. */
export const SCENARIOS: { text: string; kind: EdgeKind; why: string }[] = [
  { text: 'Un Chat est un Animal : il reprend ses attributs et ses méthodes.', kind: 'extends', why: '« est un » entre deux classes : héritage.' },
  { text: 'MotifScrollBar spécialise la classe abstraite ScrollBar.', kind: 'extends', why: 'Une classe qui en spécialise une autre (même abstraite) : héritage, trait plein.' },
  { text: 'La classe TriParNom fournit le code de la méthode compare() de l’interface Comparator.', kind: 'implements', why: 'Une classe qui implémente une interface : réalisation, trait pointillé.' },
  { text: 'RealProvider implements Provider (Provider est une interface).', kind: 'implements', why: '`implements` : réalisation.' },
  { text: 'Un Client garde en attribut la Banque où il a son compte ; aucun ne fait partie de l’autre.', kind: 'association', why: 'Une référence durable (attribut) sans relation tout / partie : association.' },
  { text: 'Un Étudiant connaît son Tuteur (attribut tuteur) et peut l’appeler.', kind: 'association', why: 'Attribut vers un objet indépendant : association.' },
  { text: 'Une Équipe regroupe des Joueurs ; si l’équipe est dissoute, les joueurs existent toujours.', kind: 'aggregation', why: 'Tout / partie, mais les parties survivent au tout : agrégation (losange vide côté Équipe).' },
  { text: 'Un décorateur reçoit dans son constructeur le composant qu’il enveloppe et le garde en attribut.', kind: 'aggregation', why: 'L’objet contenu vient de l’extérieur et vit sans lui : agrégation (c’est ce que dessine le prof).' },
  { text: 'Une Playlist contient des Morceaux, qu’on retrouve aussi dans d’autres playlists.', kind: 'aggregation', why: 'Parties partagées entre plusieurs touts : agrégation.' },
  { text: 'Une Maison est faite de Pièces : une pièce n’existe pas sans sa maison et disparaît avec elle.', kind: 'composition', why: 'Les parties naissent et meurent avec le tout : composition (losange plein côté Maison).' },
  { text: 'Une Commande crée elle-même ses LignesDeCommande (new dans son constructeur) et ne les partage avec personne.', kind: 'composition', why: 'Le tout crée et possède seul ses parties : composition.' },
  { text: 'La méthode imprimer(Document d) d’une Imprimante reçoit le document en paramètre, sans le garder.', kind: 'dependency', why: 'Usage passager (paramètre), pas d’attribut : dépendance (pointillés, flèche ouverte).' },
  { text: 'Une fabrique crée des produits avec new et les renvoie, sans garder de référence vers eux.', kind: 'dependency', why: '« crée » sans garder : dépendance (c’est le pointillé ConcreteCreator ⇢ ConcreteProduct du CM).' },
  { text: 'Une méthode utilise une variable locale de type Scanner, le temps d’une lecture.', kind: 'dependency', why: 'Variable locale : dépendance.' }
];

/** Notation des classes et des membres. */
const NOTATION: { q: string; a: string; wrong: string[]; why: string }[] = [
  { q: 'Comment reconnaît-on une classe abstraite ?', a: 'Son nom est en italique', wrong: ['Son nom est souligné', 'Son cadre est en pointillés', 'Elle a le symbole #'], why: 'Nom en italique (ou {abstract}) ; une opération abstraite est aussi en italique.' },
  { q: 'Comment note-t-on un attribut ou une opération statique ?', a: 'Souligné', wrong: ['En italique', 'Précédé de #', 'Entre « »'], why: 'Statique (de classe) = souligné, comme `uniqueInstance` et `getInstance()` du Singleton.' },
  { q: 'Comment signale-t-on une interface ?', a: 'Le stéréotype «interface» au-dessus du nom', wrong: ['Le nom souligné', 'Un losange vide', 'Le symbole ~ devant le nom'], why: '«interface» au-dessus du nom ; ses opérations sont abstraites.' },
  { q: 'Que veut dire le symbole « − » devant un attribut ?', a: 'Privé', wrong: ['Protégé', 'Public', 'Statique'], why: '+ public, − privé, # protégé, ~ paquetage.' },
  { q: 'Que veut dire le symbole « # » devant un attribut ?', a: 'Protégé', wrong: ['Privé', 'Statique', 'Paquetage'], why: '# protégé : visible dans les sous-classes (comme `protected Glyph decorated`).' },
  { q: 'Que veut dire « 0..* » au bout d’une association ?', a: 'Zéro, un ou plusieurs objets', wrong: ['Au moins un objet', 'Exactement zéro objet', 'Un objet facultatif'], why: '0..* (ou *) = un nombre quelconque ; 1..* = au moins un ; 0..1 = facultatif.' },
  { q: 'Dans une agrégation, de quel côté est le losange ?', a: 'Du côté du tout (le conteneur)', wrong: ['Du côté de la partie', 'Au milieu du trait', 'Du côté de la classe mère'], why: 'Le losange touche le tout : `Decorator ◇— Component` = le décorateur contient un composant.' },
  { q: 'Dans un héritage, où pointe le triangle ?', a: 'Vers la classe mère', wrong: ['Vers la classe fille', 'Vers le client', 'Vers la classe la plus utilisée'], why: 'Le trait part de l’enfant et le triangle creux touche le parent.' },
  { q: 'Quelle relation dessine-t-on en pointillés avec un triangle creux ?', a: 'La réalisation d’une interface', wrong: ['L’héritage', 'La dépendance', 'L’agrégation'], why: 'Pointillés + triangle creux = réalisation (implements).' },
  { q: 'Quelle relation dessine-t-on en pointillés avec une flèche ouverte ?', a: 'La dépendance', wrong: ['La réalisation', 'L’association', 'La composition'], why: 'Pointillés + flèche ouverte = dépendance (usage passager).' }
];

const JAVA_PAIRS: [string, string][] = [['Voiture', 'Moteur'], ['Commande', 'Ligne'], ['Equipe', 'Joueur'], ['Imprimante', 'Document'], ['Rapport', 'Section'], ['Client', 'Banque']];

/** Un paquet de `n` cartes tirées au hasard (reproductible avec la même graine) parmi cinq familles de questions. */
export function flashDeck(seed: string, n = 10): FlashCard[] {
  const cards: FlashCard[] = [];
  const pick = <T>(xs: readonly T[], s: string): T => seededShuffle(xs, s)[0]!;
  const others = (k: EdgeKind, s: string, count = 3) => seededShuffle(EDGE_KINDS.filter((x) => x !== k), s).slice(0, count);
  for (let i = 0; cards.length < n; i++) {
    const s = `${seed}:${i}`;
    const type = i % 5;
    if (type === 0) {
      const k = pick(EDGE_KINDS, s);
      const choices = seededShuffle([k, ...others(k, s)], `${s}c`);
      cards.push({ id: `sym-${s}`, prompt: 'Quelle relation représente ce trait ?', show: { kind: 'sample', edge: k }, choices: choices.map((c) => ({ kind: 'text', text: KIND_NAME[c] })), answer: choices.indexOf(k), explain: `${KIND_NAME[k]} : ${readEdge({ from: 'A', to: 'B', kind: k })}.` });
    } else if (type === 1) {
      const k = pick(EDGE_KINDS, s);
      const choices = seededShuffle([k, ...others(k, s)], `${s}c`);
      cards.push({ id: `name-${s}`, prompt: `Quel trait dessine une ${KIND_NAME[k]} ?`, choices: choices.map((c) => ({ kind: 'sample', edge: c })), answer: choices.indexOf(k), explain: `${KIND_NAME[k]} : ${readEdge({ from: 'A', to: 'B', kind: k })}.` });
    } else if (type === 2) {
      const k = pick(EDGE_KINDS, s);
      const [a, b] = pick(JAVA_PAIRS, `${s}p`);
      const e: UmlEdge = { from: a, to: b, kind: k };
      const ref: UmlModel = { nodes: [{ id: a, kind: 'class', members: [] }, { id: b, kind: k === 'implements' ? 'interface' : 'class', members: [] }], edges: [e] };
      const choices = seededShuffle([k, ...others(k, s)], `${s}c`);
      cards.push({ id: `java-${s}`, prompt: 'Quelle relation ce code Java dessine-t-il ?', show: { kind: 'code', code: javaFor(e, ref) }, choices: choices.map((c) => ({ kind: 'text', text: KIND_NAME[c] })), answer: choices.indexOf(k), explain: `${readEdge(e)}.` });
    } else if (type === 3) {
      const sc = pick(SCENARIOS, s);
      const choices = seededShuffle([sc.kind, ...others(sc.kind, s)], `${s}c`);
      cards.push({ id: `sc-${s}`, prompt: sc.text, choices: choices.map((c) => ({ kind: 'text', text: KIND_NAME[c] })), answer: choices.indexOf(sc.kind), explain: sc.why });
    } else {
      const no = pick(NOTATION, s);
      const choices = seededShuffle([no.a, ...no.wrong], `${s}c`);
      cards.push({ id: `not-${s}`, prompt: no.q, choices: choices.map((t) => ({ kind: 'text', text: t })), answer: choices.indexOf(no.a), explain: no.why });
    }
  }
  return seededShuffle(cards, `${seed}#deck`);
}
