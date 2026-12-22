import { Children, isValidElement, memo, type HTMLAttributes, type ReactElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { LabEmbed } from '../labs/LabEmbed';
import { UmlPatternCard, UmlRef } from './UmlEmbed';
import { CodeBlock } from './CodeBlock';
import { Uml } from './Uml';

/** Nœud mdast minimal (pas de dépendance à unist-util-visit pour si peu). */
interface MdNode { type: string; value?: string; children?: MdNode[]; data?: Record<string, unknown> }

/**
 * Surlignage ==texte== : une phrase ou un mot à ne pas rater, rendu en <mark>. Les blocs de code, les
 * formules et le code en ligne sont laissés intacts (« a == b » s'écrit dans du code, pas dans le texte).
 */
function remarkHighlight() {
  const SKIP = new Set(['code', 'inlineCode', 'math', 'inlineMath']);
  const walk = (node: MdNode): void => {
    if (!node.children || SKIP.has(node.type)) return;
    const out: MdNode[] = [];
    for (const child of node.children) {
      if (child.type !== 'text' || !child.value || !child.value.includes('==')) {
        walk(child);
        out.push(child);
        continue;
      }
      const re = /==([^=\n][^\n]*?)==/g;
      let last = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(child.value))) {
        if (m.index > last) out.push({ type: 'text', value: child.value.slice(last, m.index) });
        out.push({ type: 'highlight', data: { hName: 'mark' }, children: [{ type: 'text', value: m[1]! }] });
        last = m.index + m[0].length;
      }
      if (last < child.value.length) out.push({ type: 'text', value: child.value.slice(last) });
    }
    node.children = out;
  };
  return (tree: MdNode) => walk(tree);
}

const remarkPlugins = [remarkGfm, remarkMath, remarkHighlight];
const rehypePlugins = [
  [rehypeKatex, { strict: 'ignore', throwOnError: false }],
  [rehypeHighlight, { detect: false, ignoreMissing: true }]
] as never;

/**
 * Remet les délimiteurs « $$ » d'une ligne à leur place : remark-math ne reconnaît un bloc de
 * formule que si l'ouverture et la fermeture sont **seules sur leur ligne**.
 *
 * Or les fiches sont écrites avec les délimiteurs collés au calcul — « $$T = … » en tête, et
 * « … = T_c$$ » à la fin. Le début de la formule est alors pris pour du « meta » et KaTeX
 * affiche une erreur à la place du calcul. On sépare donc :
 *
 *   $$T = N \times T_c$$            $$                  $$T = N \times T_c
 *   devient                        T = N \times T_c      devient     T = N \times T_c
 *                                  $$                              $$
 */
function fixMathFence(line: string): string[] {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  // Un délimiteur n'est reconnu que s'il est au début de la ligne (3 espaces de marge au plus) :
  // une formule écrite sous une autre garde son alignement, qu'il faut donc abandonner.
  const fence = indent.length <= 3 ? indent : '';
  const body = line.slice(indent.length).trimEnd();
  const fences = (body.match(/\$\$/g) ?? []).length;
  if (fences === 0) return [line];
  // Formule complète sur une seule ligne : elle prend son propre paragraphe.
  if (fences === 2 && body.startsWith('$$') && body.endsWith('$$')) {
    const inner = body.slice(2, -2).trim();
    return inner ? [`${fence}$$`, `${indent}${inner}`, `${fence}$$`] : [line];
  }
  // « $$formule$$ suite de la phrase » : la formule prend son paragraphe, la suite reprend après.
  const lead = fences === 2 ? /^\$\$(.+?)\$\$\s*(\S.*)$/.exec(body) : null;
  if (lead) return [`${fence}$$`, `${indent}${lead[1]!.trim()}`, `${fence}$$`, `${indent}${lead[2]}`];
  // Ouverture collée au début du calcul.
  if (body.startsWith('$$')) return [`${fence}$$`, `${indent}${body.slice(2)}`];
  // Fermeture collée à la fin du calcul.
  if (fences === 1 && body.endsWith('$$')) return [`${indent}${body.slice(0, -2)}`, `${fence}$$`];
  return [line];
}

/**
 * Une formule seule sur sa ligne doit aussi former son propre paragraphe, sinon remark-math
 * la fond dans le texte voisin. On sépare par des lignes vides, quel que soit le soin de
 * l'auteur du contenu, puis on remet les délimiteurs d'aplomb ligne par ligne.
 */
export function normalizeMath(text: string): string {
  return text
    .replace(/([^\n])\n([ \t]*\$\$[^\n$]+\$\$[ \t]*)(?=\n|$)/g, '$1\n\n$2')
    .replace(/(^|\n)([ \t]*\$\$[^\n$]+\$\$[ \t]*)\n(?=[ \t]*\S)/g, '$1$2\n\n')
    .split('\n')
    .flatMap(fixMathFence)
    .join('\n');
}

/** Texte brut d'un nœud React (le contenu d'un bloc de code). */
const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n)
    : Array.isArray(n) ? n.map(textOf).join('')
      : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : '';

/** Un bloc de code de langue « lab » n'est pas du code : c'est un labo interactif, inséré à cet endroit de la fiche. */
function Pre({ children, node: _node, ...rest }: { children?: ReactNode; node?: unknown } & HTMLAttributes<HTMLPreElement>) {
  const code = Children.toArray(children).find((c): c is ReactElement<{ className?: string; children?: ReactNode }> => isValidElement(c)) ?? null;
  if (code && /\blanguage-lab\b/.test(code.props.className ?? '')) return <LabEmbed id={textOf(code.props.children).trim()} />;
  if (code && /\blanguage-uml\b/.test(code.props.className ?? '')) return <Uml source={textOf(code.props.children)} />;
  // « umlref decorator/structure » : un diagramme de référence de l'atelier UML ; « umlpattern decorator » : la carte pour s'y entraîner.
  if (code && /\blanguage-umlref\b/.test(code.props.className ?? '')) return <UmlRef spec={textOf(code.props.children).trim()} />;
  if (code && /\blanguage-umlpattern\b/.test(code.props.className ?? '')) return <UmlPatternCard id={textOf(code.props.children).trim()} />;
  const lang = /language-([\w+-]+)/.exec(code?.props.className ?? '')?.[1];
  if (code && lang) return <CodeBlock lang={lang} code={textOf(code.props.children)} preProps={rest}>{children}</CodeBlock>;
  return <pre {...rest}>{children}</pre>;
}

/**
 * Encadrés : une citation dont la première ligne est « [!formule] » (ou astuce, attention, retenir, exemple, definition)
 * devient un bloc de couleur avec son étiquette. Le texte qui suit « [!kind] » sur la même ligne sert de titre.
 *
 *     > [!formule] Équation de la droite
 *     > $y = ax + b$
 */
const CALLOUTS: Record<string, string> = {
  formule: 'Formule', retenir: 'À retenir', astuce: 'Astuce', attention: 'Attention', exemple: 'Exemple', definition: 'Définition', methode: 'Méthode'
};

function Blockquote({ children, node: _node }: { children?: ReactNode; node?: unknown }) {
  const kids = Children.toArray(children);
  const first = kids.find((k): k is ReactElement<{ children?: ReactNode }> => isValidElement(k));
  const inner = first ? Children.toArray(first.props.children) : [];
  const head = typeof inner[0] === 'string' ? /^\s*\[!(\w+)\][ \t]*([^\n]*)\n?/.exec(inner[0]) : null;
  const kind = head ? head[1]!.toLowerCase() : null;
  if (!head || !kind || !CALLOUTS[kind]) return <blockquote>{children}</blockquote>;
  const title = head[2]!.trim();
  const rest = [(inner[0] as string).slice(head[0].length), ...inner.slice(1)];
  const body = kids.map((k) => (k === first ? <p key="first">{rest}</p> : k));
  return (
    <aside className={`callout callout--${kind}`}>
      <p className="callout__label">{CALLOUTS[kind]}{title ? <span className="callout__title"> — {title}</span> : null}</p>
      <div className="callout__body">{body}</div>
    </aside>
  );
}
const components = { pre: Pre, blockquote: Blockquote };

/** Markdown du contenu pédagogique : formules KaTeX ($…$, $$…$$), tableaux, code coloré. Aucun HTML brut accepté. */
export const Markdown = memo(function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={`md${className ? ` ${className}` : ''}`}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {normalizeMath(children)}
      </ReactMarkdown>
    </div>
  );
});

/** Un paragraphe de Markdown rendu comme un simple morceau de phrase : le <p> disparaît. */
const runComponents = { p: ({ children }: { children?: ReactNode }) => <>{children}</>, pre: Pre };

/**
 * Du texte court qui peut contenir des formules ou du code (`$x^2$`, `` `fork()` ``) : titre d'exercice, titre de section,
 * bonne réponse d'un QCM, chapeau d'une fiche… Il se lit dans la phrase qui l'entoure, sans bloc, avec les formules mises en forme.
 * Sans cela, un titre comme « Meilleure approximation de $x^2$ » s'afficherait avec ses dollars.
 */
export const Mi = memo(function Mi({ children }: { children: string }) {
  return (
    <span className="md md--run">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={runComponents}>
        {children}
      </ReactMarkdown>
    </span>
  );
});
