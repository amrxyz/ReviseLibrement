/**
 * Les questions que l'assistante propose pour continuer, d'après tout ce qui a été dit : ce que la réponse contient (formule, méthode, code),
 * les notions déjà abordées (les sources des réponses d'avant), le type de question (indice, solution, cours) et la page ouverte.
 * Rien n'est généré par le modèle : c'est instantané et toujours pertinent. Sans DOM : testable seul.
 */

export interface FollowUpInput {
  /** Le genre de consigne de la dernière réponse (`hint`, `solution`, `course`, `step`, `section`), s'il est connu. */
  mode?: string;
  /** La dernière réponse. */
  answer: string;
  /** Toutes les questions déjà posées : on ne les repropose pas. */
  asked: string[];
  /** Les notions abordées depuis le début (titres des sources), de la plus ancienne à la plus récente. */
  topics: string[];
  /** La page ouverte. */
  page: 'exercise' | 'chapter' | 'other';
}

const fold = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Un titre de source lisible dans une question : sans Markdown, sans numéro de partie, pas trop long. */
function short(title: string): string | null {
  const t = title.replace(/[*_`$]/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 48) return null;
  return t;
}

const BY_MODE: Record<string, string[]> = {
  hint: ['Donne-moi un indice de plus', 'Montre-moi la méthode en étapes', 'Donne-moi la solution'],
  step: ['Donne-moi un indice de plus', 'Pourquoi fait-on cette étape ?', 'Montre-moi la méthode en étapes'],
  solution: ['Refais-le avec d’autres valeurs', 'Quelles erreurs éviter ici ?', 'Pose-moi une question pour vérifier'],
  section: ['Explique plus simplement', 'Donne-moi un exemple', 'Pose-moi une question pour vérifier'],
  course: ['Donne-moi un exemple', 'Explique plus simplement', 'Quels sont les pièges à éviter ?', 'Pose-moi une question pour vérifier']
};

/** Jusqu'à `max` questions pour continuer, dans l'ordre : ce que la réponse montre, le lien avec ce qu'on a vu, puis le type de question. */
export function followUps(i: FollowUpInput, max = 4): string[] {
  const asked = new Set(i.asked.map(fold));
  const out: string[] = [];
  const add = (q: string | null | undefined) => {
    if (q && out.length < max && !asked.has(fold(q)) && !out.some((o) => fold(o) === fold(q))) out.push(q);
  };

  // Ce que la réponse contient.
  if (/\$\$|\$[^$\n]+\$/.test(i.answer)) add('Explique cette formule terme par terme');
  if (/\[!methode\]|^\s*>?\s*1\. /m.test(i.answer)) add('Applique cette méthode sur un exemple chiffré');
  if (/```/.test(i.answer)) add('Explique ce code ligne par ligne');

  // Ce qu'on a vu avant : le lien entre les deux dernières notions abordées, puis un résumé quand ça s'accumule.
  const topics = i.topics.map(short).filter((t): t is string => !!t);
  const uniq = topics.filter((t, k) => topics.indexOf(t) === k);
  if (uniq.length >= 2) add(`Fais le lien entre « ${uniq[uniq.length - 2]} » et « ${uniq[uniq.length - 1]} »`);
  if (i.asked.length >= 3) add('Résume ce qu’on vient de voir');

  // Le type de question.
  for (const q of BY_MODE[i.mode ?? 'course'] ?? BY_MODE.course!) add(q);

  // La page ouverte.
  if (i.page === 'chapter') {
    add('Surligne les formules de cette fiche');
    add('Apprends-moi ce cours');
  }
  return out;
}

/** Les questions proposées sur la page, quand il n'y a rien à prolonger (après une action, ou avant la première question). */
export function pageIdeas(page: FollowUpInput['page'], asked: string[]): string[] {
  const all: Record<FollowUpInput['page'], string[]> = {
    exercise: ['Je bloque, par où commencer ?', 'Quelle méthode utiliser ici ?', 'Explique-moi le cours dont j’ai besoin'],
    chapter: ['Explique-moi cette fiche simplement', 'Quels sont les pièges à éviter ?', 'Donne-moi un exemple', 'Surligne les formules de cette fiche'],
    other: ['Fais-moi visiter l’application', 'Où est le classement ?', 'Que peux-tu faire ?']
  };
  const seen = new Set(asked.map(fold));
  return all[page].filter((q) => !seen.has(fold(q)));
}
