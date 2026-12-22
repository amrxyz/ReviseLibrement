/**
 * Met en forme la réponse du modèle avant de l'afficher : un petit modèle écrit un Markdown approximatif (encadrés sans « > » sur
 * les lignes suivantes, formules entre \( \), titres, lignes collées). On le remet d'aplomb pour que les encadrés, les formules
 * et les paragraphes s'affichent aérés. Sans DOM : testable seul.
 */

/* ───────── Fin de réponse : ne jamais s'arrêter au milieu d'un bloc de code, d'une formule ou d'une phrase ───────── */

/** Jetons de plus accordés pour refermer un bloc de code ou une formule que la limite dure a surpris au milieu. */
export const EXTRA = 160;

/** Combien de bornes « ``` » et « $$ » sont ouvertes sans être refermées ? (impair : on est au milieu d'un bloc) */
const odd = (t: string, re: RegExp): boolean => ((t.match(re) ?? []).length & 1) === 1;

/** Le texte s'arrête-t-il au milieu d'un bloc de code ou d'une formule en bloc ? */
export function inOpenBlock(text: string): boolean {
  return odd(text, /```/g) || odd(text, /\$\$/g);
}

/** Le texte se termine-t-il proprement : fin de phrase (ou bloc refermé), sans bloc ouvert ? */
export function endsCleanly(text: string): boolean {
  const t = text.trimEnd();
  if (!t || inOpenBlock(t)) return false;
  return /[.!?…)»]["'*_]*$/.test(t) || /```$/.test(t) || /\$\$$/.test(t);
}

/**
 * Termine proprement une réponse que la limite de longueur a coupée : on revient à la dernière fin de phrase (si cela ne perd pas trop),
 * sinon on referme le bloc ouvert. `cut` : la réponse était incomplète, on propose « Continuer ».
 */
export function finishAnswer(raw: string): { text: string; cut: boolean } {
  const t = raw.trimEnd();
  if (!t || endsCleanly(t)) return { text: raw, cut: false };
  const ends = [...t.matchAll(/[.!?…](?=\s|$)|```(?=\s|$)|\$\$(?=\s|$)/g)].map((m) => m.index! + m[0].length);
  for (let i = ends.length - 1; i >= 0; i--) {
    const head = t.slice(0, ends[i]);
    if (head.length < t.length * 0.5) break;
    if (endsCleanly(head)) return { text: head, cut: true };
  }
  // Pas de bonne coupure : on garde tout et on referme ce qui reste ouvert.
  let closed = t;
  if (odd(closed, /```/g)) closed += '\n```';
  if (odd(closed, /\$\$/g)) closed += '\n$$';
  return { text: closed, cut: true };
}

export function formatAnswer(raw: string): string {
  let t = raw.replace(/\r/g, '');

  // Une étiquette d'action restée au début (voir agent/labels.ts) ne s'affiche jamais.
  t = t.replace(/^\s*\[\[[^\]]*\]\]\s*/, '');

  // Formules : \( … \) devient $ … $, \[ … \] devient $$ … $$.
  t = t.replace(/\\\[([\s\S]*?)\\\]/g, (_m, f: string) => `\n$$${f.trim()}$$\n`).replace(/\\\(([\s\S]*?)\\\)/g, (_m, f: string) => `$${f.trim()}$`);

  // Titres Markdown : le modèle n'en met pas dans une réponse courte, on les passe en gras.
  t = t.replace(/^#{1,6}\s+(.+)$/gm, '**$1**');

  // Un encadré collé à la fin d'une phrase (« … cet attribut. > Méthode en étapes 1. … ») repart sur sa propre ligne.
  t = t.replace(/([.!?:])[ \t]+>[ \t]+(?=\[!|\*\*|[A-ZÀ-ÝÉ])/g, '$1\n\n> ');

  const lines = t.split('\n');
  const out: string[] = [];
  let inCallout = false;
  /** Lignes du corps de l'encadré en cours (0 : on n'a que son titre). */
  let calloutBody = 0;
  let inMath = false;
  let inFence = false;
  for (const line of lines) {
    let raw = line.trimEnd();
    if (/^\s*```/.test(raw)) inFence = !inFence;
    else if (!inFence) {
      // Un « > » traîne en fin de ligne (« Rendre le constructeur private. > ») : un petit modèle ferme ses citations comme des balises.
      if (/[^>\s]/.test(raw.replace(/^[>\s]+/, ''))) raw = raw.replace(/\s+(?:>|&gt;)+\s*$/, '');
      // Un encadré annoncé sans « > » (« [!methode] Méthode », « - [!astuce] … », « **[!methode] Méthode** ») en est un quand même.
      raw = raw.replace(new RegExp(`^(?:>\\s*)*(?:[-*]\\s+)?(\\*\\*)?(\\[!(?:${KINDS})\\])([^\\n]*)$`, 'i'), (_m, bold: string | undefined, kind: string, rest: string) => `> ${kind}${bold ? rest.replace(/\*\*/, '') : rest}`);
      // Une méthode (« Méthode en étapes », « Marche à suivre ») est un encadré à elle, quelle que soit l'étiquette que le modèle a choisie.
      // Son intitulé est déjà l'étiquette de l'encadré : on ne le répète pas.
      raw = raw
        .replace(new RegExp(`^>\\s*\\[!\\w+\\][ \\t]*\\*{0,2}${METHOD}\\*{0,2}[ \\t]*:?[ \\t]*`, 'i'), '> [!methode] ')
        .replace(new RegExp(`^>\\s*(?!\\[!)\\*{0,2}${METHOD}\\*{0,2}[ \\t]*:?[ \\t]*`, 'i'), '> [!methode] ')
        .trimEnd();
    }
    if (inFence || /^\s*```/.test(raw)) {
      out.push(raw);
      continue;
    }
    if (/^>\s*\[!\w+\]/.test(raw)) {
      inCallout = true;
      calloutBody = 0;
      // un encadré commence un paragraphe
      if (out.length && out[out.length - 1] !== '') out.push('');
      // « > [!methode] Méthode en étapes 1. … 2. … » : le titre est ce qui précède « 1. », chaque étape va sur sa ligne
      const head = /^>\s*(\[!\w+\])[ \t]*(.*)$/.exec(raw)!;
      const steps = splitSteps(head[2]!);
      if (steps) {
        out.push(`> ${head[1]} ${/^\d/.test(steps[0]!) ? '' : steps.shift()}`.trimEnd());
        out.push('>');
        for (const s of steps) out.push(`> ${s}`);
      } else out.push(raw.replace(/^>\s*/, '> '));
      continue;
    }
    if (inCallout) {
      if (raw === '') {
        // une ligne vide juste après le titre ne ferme pas l'encadré : ses étapes suivent
        if (calloutBody === 0) continue;
        inCallout = false;
        out.push('');
        continue;
      }
      // ligne de suite d'un encadré, avec ou sans « > » (même doublé : « > > 1. … ») ; des étapes numérotées collées sur une ligne se séparent
      const body = raw.replace(/^(?:>\s*)+/, '');
      if (body === '') {
        out.push('>');
        continue;
      }
      calloutBody++;
      const steps = splitSteps(body);
      for (const s of steps ?? [body]) out.push(`> ${s}`);
      continue;
    }
    // une formule en bloc a son paragraphe à elle (sur une ligne, ou ouverte et fermée par « $$ » seuls sur leur ligne)
    const trimmed = raw.trim();
    if (inMath) {
      out.push(raw);
      if (trimmed === '$$') {
        inMath = false;
        out.push('');
      }
      continue;
    }
    if (/^\$\$.+\$\$$/.test(trimmed)) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(trimmed);
      out.push('');
      continue;
    }
    if (trimmed === '$$') {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push('$$');
      inMath = true;
      continue;
    }
    // des étapes numérotées collées dans un paragraphe (« 1. Rendre … 2. Déclarer … ») deviennent une liste
    const steps = splitSteps(raw);
    if (steps) {
      // la liste commence un paragraphe : une ligne vide avant la première étape
      for (const s of steps) {
        const last = out[out.length - 1];
        if (/^\d+\. /.test(s) && out.length && last !== '' && !/^\d+\. /.test(last ?? '')) out.push('');
        out.push(s);
      }
      continue;
    }
    out.push(raw);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Les mots qui ouvrent une méthode : « Méthode en étapes », « Étapes », « Démarche », « Marche à suivre ». */
const KINDS = 'formule|retenir|astuce|attention|exemple|definition|methode';
const METHOD ='(?:m[ée]thode(?: en [ée]tapes)?|[ée]tapes|d[ée]marche|marche [àa] suivre)';

/** Sépare « Titre 1. a 2. b 3. c » en lignes (« Titre », « 1. a », …). Il faut au moins deux numéros qui se suivent depuis 1. `null` sinon. */
export function splitSteps(s: string): string[] | null {
  const marks: number[] = [];
  const re = /(^|\s)(\d{1,2})\.\s+(?=\S)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) if (Number(m[2]) === marks.length + 1) marks.push(m.index + m[1]!.length);
  if (marks.length < 2) return null;
  const parts: string[] = [];
  const head = s.slice(0, marks[0]).trim();
  if (head) parts.push(head);
  marks.forEach((at, k) => parts.push(s.slice(at, marks[k + 1]).trim()));
  return parts;
}
