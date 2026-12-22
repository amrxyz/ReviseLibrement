/** Le texte de l'assistante vocale : ce qu'on lit à voix haute et comment on le découpe en phrases. Sans DOM : testable seul. */

/* ───────────────────────── texte lu à voix haute ───────────────────────── */

const SPOKEN: [RegExp, string][] = [
  [/²/g, ' au carré'],
  [/³/g, ' au cube'],
  [/√/g, ' racine de '],
  [/≤/g, ' inférieur ou égal à '],
  [/≥/g, ' supérieur ou égal à '],
  [/≠/g, ' différent de '],
  [/≈/g, ' environ '],
  [/→/g, ' donne '],
  [/∇/g, ' nabla '],
  [/∞/g, " l'infini "],
  [/∈/g, ' appartient à '],
  [/×/g, ' fois '],
  [/÷/g, ' divisé par '],
  [/‖/g, ' '],
  [/°/g, ' degrés']
];

/**
 * Ce qu'on lit : le Markdown s'efface, les formules en LaTeX ($…$) restent à l'écran (la prof les a déjà dites en mots),
 * et les symboles courants se prononcent.
 */
export function speakable(text: string): string {
  let t = text
    .replace(/\[\[[^\]]*\]\]\s*/g, '') // étiquette d'action du modèle
    .replace(/\[!\w+\]\s*/g, '') // marqueur d'encadré (« > [!retenir] Titre »)
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_~>]+/g, '');
  for (const [re, said] of SPOKEN) t = t.replace(re, said);
  return t.replace(/\s+/g, ' ').trim();
}

/** Abréviations après lesquelles un point ne termine pas la phrase (« p. 12 », « cf. », « ex. »). */
const ABBREV = /(?:^|\s)(?:p|pp|cf|ex|fig|env|c-à-d|ie|eg)\.$/i;

/**
 * Coupe un texte qui arrive par morceaux en phrases complètes ; ce qui reste (phrase en cours) attend la suite.
 * On parle phrase par phrase : la voix démarre dès la première, sans attendre la fin de la rédaction.
 */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  const re = /([.!?…]+["»)]?)(\s+)|(\n+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buffer))) {
    const end = m.index + (m[1]?.length ?? 0);
    const piece = buffer.slice(start, end);
    if (m[1] && ABBREV.test(piece)) continue;
    // Un point dans un nombre (3.14) n'est pas suivi d'une espace : la règle ci-dessus l'ignore déjà.
    if (piece.trim()) sentences.push(piece.trim());
    start = m.index + m[0].length;
  }
  return { sentences, rest: buffer.slice(start) };
}
