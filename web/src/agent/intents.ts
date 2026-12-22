import { PLACES, SUBJECT_TABS, type Place } from './atlas.ts';
import { clickTarget } from './click.ts';
import { COURSE_QUESTION, lexiconWords, matchLexicon } from './lexicon.ts';

/**
 * Ce que l'étudiant demande à l'agent, compris par des règles (pas par le modèle) : un petit modèle local se trompe trop souvent pour
 * qu'on lui confie des actions dans l'application. Les règles couvrent les demandes courantes en français (« ouvre le planning »,
 * « surligne les formules », « où est le classement ? »). Ce que les règles ne reconnaissent pas part au modèle, qui répond en texte.
 * Sans DOM : testable seul.
 */

export type HighlightKind = 'formulas' | 'retenir' | 'pieges' | 'definitions' | 'exemples' | 'all';

export type Action =
  | { type: 'navigate'; to: string }
  | { type: 'back' }
  | { type: 'highlight'; what: HighlightKind }
  | { type: 'clearHighlight' }
  | { type: 'scroll'; to: 'top' | 'bottom' | { heading: string } }
  /** Montre du doigt un élément de l'application (un onglet du menu) ; si on ne le voit pas, on y va. */
  | { type: 'pointTo'; path: string }
  /** Clique sur le bouton ou le lien de la page qui porte cette étiquette (« la fiche du TD 0 »). */
  | { type: 'click'; label: string }
  | { type: 'closeSource' }
  | { type: 'closeAssistant' }
  | { type: 'layout'; mode: 'dock' | 'float' }
  /** La visite guidée de l'application (agent/tour.ts). */
  | { type: 'startTour' }
  /** La leçon guidée de la fiche de cours ouverte. */
  | { type: 'startLesson' };

export interface Intent { reply: string; actions: Action[] }
export interface IntentContext { subjects: { id: string; name: string; code?: string }[]; pathname: string }

export const fold = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const has = (t: string, ...words: string[]): boolean => words.some((w) => new RegExp(`(^| )${w}( |$)`).test(t));
const hasStem = (t: string, ...stems: string[]): boolean => stems.some((s) => new RegExp(`(^| )${s}`).test(t));

const HIGHLIGHT_WORDS: [HighlightKind, string[]][] = [
  ['formulas', ['formule', 'formules', 'equation', 'equations']],
  ['retenir', ['retenir', 'essentiel', 'a retenir']],
  ['pieges', ['piege', 'pieges', 'attention', 'erreurs classiques']],
  ['definitions', ['definition', 'definitions']],
  ['exemples', ['exemple', 'exemples']]
];

function highlightKind(t: string): HighlightKind | null {
  if (has(t, 'tout', 'tout ca', 'les encadres', 'encadres')) return 'all';
  for (const [kind, words] of HIGHLIGHT_WORDS) if (words.some((w) => new RegExp(`(^| )${w}( |$)`).test(t))) return kind;
  return null;
}

const KIND_LABEL: Record<HighlightKind, string> = {
  formulas: 'les formules',
  retenir: 'les points à retenir',
  pieges: 'les pièges',
  definitions: 'les définitions',
  exemples: 'les exemples',
  all: 'tous les encadrés et les formules'
};

/** Comment on désigne autrement certaines matières (leur nom officiel ne dit pas « physique-chimie »). */
const SUBJECT_ALIASES: Record<string, string[]> = { nsi1re: ['nsi'], physique4e: ['physique', 'physique chimie'] };

/** Combien de mots de la phrase désignent cette matière : son nom, ses abréviations, son code. 0 : elle n'est pas citée. */
function subjectHits(t: string, s: IntentContext['subjects'][number]): number {
  const words = fold(s.name).split(' ').filter((w) => w.length >= 5);
  // Un mot du nom, à une terminaison près (« philosophie », « statistique »). 6 lettres au moins : « theor » ne doit pas faire « théorème » = « théorie ».
  let n = words.filter((w) => hasStem(t, w.slice(0, Math.max(6, w.length - 2)))).length;
  // Les abréviations qu'on écrit vite : « stats », « philo », « géo » (5 lettres : « mode » n'est pas « modélisation »).
  const tokens = t.split(' ');
  if (!n) n = words.some((nw) => tokens.some((w) => (w.length >= 5 || w === 'stat') && nw.startsWith(w))) ? 1 : 0;
  if (/^[a-z0-9]{3,}$/.test(s.id) && has(t, s.id) && !words.includes(s.id)) n++;
  if (s.code && has(t, fold(s.code))) n++;
  for (const a of SUBJECT_ALIASES[s.id] ?? []) if (has(t, a)) n += 2;
  return n;
}

/** Les matières citées dans la phrase ; si plusieurs conviennent, celles qui sont citées le plus complètement (« langues vivantes » n'est pas « langues anciennes »). */
function subjectsIn(t: string, subjects: IntentContext['subjects']): IntentContext['subjects'] {
  const scored = subjects.map((s) => ({ s, n: subjectHits(t, s) })).filter((x) => x.n > 0);
  const top = Math.max(0, ...scored.map((x) => x.n));
  return scored.filter((x) => x.n === top).map((x) => x.s);
}

/** L'endroit de l'application désigné, avec le mot qui le désigne. */
function placeHit(t: string): { p: Place; k: string } | null {
  // Les expressions les plus longues d'abord : « carnet d'erreurs » avant « erreurs », « ds blanc » avant « ds ».
  const candidates = PLACES.flatMap((p) => p.keywords.map((k) => ({ p, k }))).sort((a, b) => b.k.length - a.k.length);
  return candidates.find(({ k }) => new RegExp(`(^| )${k}( |$)`).test(t)) ?? null;
}
const placeIn = (t: string): Place | null => placeHit(t)?.p ?? null;

export const HELP_TEXT =
  'Je peux t’emmener quelque part (« ouvre le planning », « va aux devoirs de maths »), te montrer où est un menu (« où est le classement ? »), ' +
  'surligner dans un cours (« surligne les formules », « montre les pièges »), chercher dans tes cours (« cherche Pythagore »), te placer sur le côté ou en bulle, et fermer des panneaux. ' +
  'Pour un exercice, « Me guider pas à pas » t’accompagne étape par étape. « Fais-moi visiter l’application » lance une visite guidée, et sur une fiche de cours « apprends-moi ce cours » te le fait section par section. Pour le reste, pose-moi ta question de cours.';

/** « Ouvrez », « montrez », « allez » : le vouvoiement ramené au tutoiement que les règles connaissent. */
const VOUS: Record<string, string> = {
  ouvrez: 'ouvre', montrez: 'montre', affichez: 'affiche', emmenez: 'emmene', amenez: 'amene', lancez: 'lance', surlignez: 'surligne', fermez: 'ferme',
  allez: 'va', retournez: 'retourne', cherchez: 'cherche', enlevez: 'enleve', effacez: 'efface', retirez: 'retire', mettez: 'mets', passez: 'passe'
};
const tutoie = (t: string): string => t.split(' ').map((w) => VOUS[w] ?? w).join(' ');

/**
 * Comprend une demande d'action. `null` : ce n'est pas une commande, la question va au modèle.
 * La phrase est d'abord lue telle qu'elle est écrite ; ce n'est que si elle ne dit rien de sûr qu'on en corrige les fautes de frappe
 * (sinon « visiteur » devenait « visiter » et « tout » devenait « tour »), et jamais pour une question de cours.
 */
export function parseIntent(text: string, ctx: IntentContext): Intent | null {
  const raw = tutoie(fold(text).replace(/\bsouligne(r|z)?\b/g, 'surligne'));
  if (!raw || raw.length > 140 || raw.split(' ').length > 16) return null;
  const search = searchIntent(text);
  if (search) return search;
  const first = interpret(raw, raw, ctx, false);
  const question = COURSE_QUESTION.test(raw);
  if (question) return first;
  const fixed = correctTypos(raw, vocabulary(ctx));
  if (first && fixed === raw) return first;
  const second = interpret(fixed, raw, ctx, true);
  // La lecture corrigée ne remplace la première que si elle va plus loin (« ouvre les cors de stats » : la matière, puis son onglet).
  return first && !(second && goesFurther(second, first)) ? first : second;
}

/** `a` fait la même chose que `b` et davantage : un onglet de plus, un surlignage de plus. */
function goesFurther(a: Intent, b: Intent): boolean {
  const x = a.actions[0];
  const y = b.actions[0];
  if (!x || !y) return false;
  if (x.type === 'navigate' && y.type === 'navigate') return x.to.startsWith(`${y.to}/`) || (a.actions.length > b.actions.length && x.to === y.to);
  return a.actions.length > b.actions.length && JSON.stringify(x) === JSON.stringify(y);
}

/** « Cherche la transformée de Fourier » : la recherche du site, déjà remplie. */
function searchIntent(text: string): Intent | null {
  const m = /^\s*(?:cherche|chercher|cherchez)(?:-moi| moi)?\s+(?:dans\s+(?:les cours|le site|l['’]\s?app(?:lication)?|tout)\s+)?(?:(?:le|la|les|l['’]|un|une|des|ce|cette|mon|ma|mes)\s*)?(.{2,60}?)\s*[?.!]*$/iu.exec(text);
  const term = m?.[1]?.trim();
  if (!term || COURSE_QUESTION.test(fold(term))) return null;
  return { reply: `Je cherche « ${term} » dans tes cours.`, actions: [{ type: 'navigate', to: `/recherche?q=${encodeURIComponent(term)}` }] };
}

/** `t` : la phrase (corrigée ou non) ; `raw` : telle qu'écrite ; `last` : dernière chance, on peut aussi tenter un clic ou dire qu'on n'a pas compris. */
function interpret(t: string, raw: string, ctx: IntentContext, last: boolean): Intent | null {
  // Aide sur ce que sait faire l'agent.
  if (/(que peux tu faire|qu est ce que tu sais faire|tes commandes|a quoi tu sers|comment t utiliser|aide moi a utiliser)/.test(t)) return { reply: HELP_TEXT, actions: [] };

  // Visite guidée de l'application : « visite » seul ou en ordre (« fais-moi visiter l'app »), pas « la visite d'un arbre ».
  if (/^(la |une )?(visite|visiter|visite guidee)( |$)/.test(t) || /(fais moi visiter|faire visiter|refais la visite|refaire la visite|lance la visite|commence la visite|propose moi une visite|visite guidee|visiter (l app|le site|l application))/.test(t) || /(tour (guide )?de l app|faire le tour (de l app|du site|de l application)|presente moi (l app|le site|l application)|explique moi (l app|le site|l application)|decouvrir (l app|le site|l application)|montre moi (l app|le site|l application|tout)|je suis perdu|comment (utiliser|on utilise|se servir de) (l app|le site|l application))/.test(t) || /^comment (ca marche|ca fonctionne|on s en sert)( ici| l app| le site| l application)?$/.test(t)) {
    return { reply: 'C’est parti pour la visite. Suivant avance, Échap quitte.', actions: [{ type: 'startTour' }] };
  }

  // Leçon guidée de la fiche ouverte (« explique-moi cette fiche » seul est une question : le modèle la résume).
  if (/(apprends moi (ce|le|cette) (cours|chapitre|fiche|lecon)|apprendre ce cours|apprendre cette fiche|fais moi (le |ce )?(cours|chapitre|lecon)|guide moi dans (ce|le) (cours|chapitre|fiche)|(cours|lecon|fiche) guide|explique moi (ce|le|cette) (cours|chapitre|fiche) (pas a pas|section par section|en entier|complet)$|on (fait|revoit|etudie) (ce|le) (cours|chapitre|fiche)|reviser (ce|le) cours avec toi|apprentissage guide)/.test(t)) {
    return { reply: 'On y va : je te fais ce cours section par section, avec les formules et quelques questions pour vérifier.', actions: [{ type: 'startLesson' }] };
  }

  // Une question de cours (« pourquoi on affiche… », « comment fonctionne la recherche… ») n'agit jamais, même avec des mots de commande.
  if (COURSE_QUESTION.test(t)) return null;

  // Disposition du panneau.
  if (/(mets toi|passe toi|place toi|range toi|reste|ancre toi|ancre|epingle)/.test(t) && /(cote|droite|panneau|lateral|ancre|epingle|colonne)/.test(t)) return { reply: 'Je me mets sur le côté.', actions: [{ type: 'layout', mode: 'dock' }] };
  if (/((^| )(passe|mets|met|repasse|remets|retourne|redeviens|deviens)( .*)? (flottant|flottante|bulle)|detache toi|(^| )en bulle( |$))/.test(t)) return { reply: 'Je repasse en bulle flottante.', actions: [{ type: 'layout', mode: 'float' }] };

  // Surlignage.
  if (/(enleve|efface|retire|supprime|arrete|annule|plus de).*(surlign|surbrill|mise en evidence|evidence)/.test(t) || /(surlignage|surbrillance).*(enleve|efface|retire|supprime|stop)/.test(t)) {
    return { reply: 'J’enlève le surlignage.', actions: [{ type: 'clearHighlight' }] };
  }
  const kind = highlightKind(t);
  // « Montre-moi les pièges » surligne ; « montre-moi un exemple de boucle » ou « la formule de Bayes » est une question de cours.
  const wantsHighlight = /(surligne|surligner|mets? en evidence|mettre en evidence|entoure|repere|fais ressortir|rends visible)/.test(t)
    || /(^| )montre( moi)? (tous |toutes )?(les|ces|la|le|ce|cette) [a-z]+( (de|dans) (cette |la |ce )?(page|fiche|cours|chapitre)| ici)?$/.test(t);
  const hl: Intent | null = wantsHighlight && kind ? { reply: `Je surligne ${KIND_LABEL[kind]}.`, actions: [{ type: 'highlight', what: kind }] } : null;
  // Un ordre se donne au début de la phrase : « pour aller de Paris à Bordeaux » au milieu d'une question de cours n'en est pas un.
  const head = t.split(' ').slice(0, 8).join(' ');
  const goes = /(^| )(ouvre|ouvrir|va|vas|aller|emmene|amene|lance|retourne)( |$)/.test(head);
  const nav = goes ? navigation(t, ctx) : null;
  // « Ouvre le cours de philosophie et surligne les formules » : on y va, puis on surligne.
  if (hl && nav && nav.actions.length) return { reply: `${nav.reply} Puis je surligne ${KIND_LABEL[kind!]}.`, actions: [...nav.actions, ...hl.actions] };
  if (hl) return hl;

  // Fermer.
  if (/(^| )(ferme|fermer|cache|masque)( .*)? (pdf|support|source|document)( |$)/.test(t)) return { reply: 'Je ferme le support.', actions: [{ type: 'closeSource' }] };
  if (/(^| )(ferme|fermer|range|cache)( .*)? (toi|assistant|assistante|prof|panneau|fenetre)( |$)/.test(t) || /^(a plus|laisse moi)( |$)/.test(t)) return { reply: 'Je me ferme. Appuie sur le micro quand tu as besoin de moi.', actions: [{ type: 'closeAssistant' }] };

  // Défilement.
  const section = /(?:va|vas|aller|emmene moi|amene moi|montre moi|descends)\s+(?:a|dans|vers|sur)\s+(?:la |le |l )?(?:section|partie|paragraphe|chapitre|titre)\s+(.{3,60})$/.exec(t);
  if (section) return { reply: `Je vais à la section « ${section[1]} ».`, actions: [{ type: 'scroll', to: { heading: section[1]! } }] };
  if (/(^| )(remonte|monte|va|retourne|reviens)( .*)? (haut|debut)( |$)/.test(head)) return { reply: 'Je remonte.', actions: [{ type: 'scroll', to: 'top' }] };
  if (/(^| )(descends|va|vas)( .*)? (bas|fin)( |$)/.test(head) || /^(en bas|tout en bas)$/.test(t)) return { reply: 'Je descends.', actions: [{ type: 'scroll', to: 'bottom' }] };

  // Retour.
  if (/^(retour|reviens|revenir|precedent)$/.test(t) || (t.split(' ').length <= 6 && /(page precedente?|reviens en arriere|revenir en arriere|retourne en arriere)/.test(t))) return { reply: 'Je reviens en arrière.', actions: [{ type: 'back' }] };

  // « Où est … ? » : on montre l'endroit du doigt.
  const where = /(^| )(ou est|ou se trouve|ou sont|ou trouver|ou je trouve|ou je peux trouver|ou peut on|ou puis je|ou on peut|ou je peux|c est ou)( |$)/.test(t);
  const place = placeIn(t);
  // « Où se truove le classement » : on laisse la lecture corrigée désigner l'endroit.
  if (where && !place && !last) return null;
  if (where && place) return { reply: `${place.label} : ${place.what} Je te le montre.`, actions: [{ type: 'pointTo', path: place.path }] };

  // Navigation.
  const nav2 = goes || /(^| )(je veux|je voudrais|j aimerais|direction|affiche|montre)( |$)/.test(t.split(' ').slice(0, 3).join(' ')) ? navigation(t, ctx) : null;

  // Les mots de la phrase, pondérés (agent/lexicon.ts). Les fautes y sont corrigées avec le vocabulaire du lexique seul : il déformerait les
  // phrases types ci-dessus (« trouve » deviendrait « trouver »). « Brancher chatgpt sur mes cours » ne doit pas finir sur la liste des matières.
  const lex = matchLexicon(t, ctx) ?? matchLexicon(correctTypos(t, lexiconWords()), ctx);
  const onlyList = nav2?.actions.length === 1 && nav2.actions[0]!.type === 'navigate' && nav2.actions[0]!.to === '/matieres';
  if (nav2 && !(onlyList && lex)) return nav2;
  if (lex) return lex;

  // « Ouvre … » ou « va … » dont on ne trouve pas la destination : c'est un ordre, pas une question de cours. On le dit, au lieu de laisser le
  // modèle répondre « j'ouvre… » sans rien ouvrir, avec des extraits sans rapport.
  // « Ouvre la fiche du TD 0 » : pas une page, mais un bouton de la page où l'on est (agent/click.ts).
  // Le nom du bouton est pris dans la phrase telle qu'écrite (la correction des fautes l'abîmerait : « guider » deviendrait « guide »).
  if (!last) return null;
  const target = clickTarget(raw) ?? clickTarget(t);
  if (target) return { reply: `Je cherche « ${target} » sur cette page.`, actions: [{ type: 'click', label: target }] };
  if (/^(va|vas|aller|emmene moi|amene moi)( (a|au|aux|en|dans|sur|vers|chez)( |$)|$)/.test(t)) {
    return { reply: 'Je n’ai pas trouvé où aller. Essaie par exemple « ouvre le planning », « va aux cours de maths » ou « ouvre le classement ».', actions: [] };
  }
  return null;
}

/** Aller vers une matière (et son onglet) ou vers un endroit de l'application. */
function navigation(t: string, ctx: IntentContext): Intent | null {
  let named = subjectsIn(t, ctx.subjects);
  // « Connecter une IA » est une page, pas la matière IA : si la matière n'est citée que par les mots de l'expression, c'est la page.
  const hit = placeHit(t);
  if (named.length && hit && hit.k.includes(' ') && !subjectsIn(t.replace(hit.k, ' '), ctx.subjects).length) named = [];
  // L'onglet, à une faute près (« anales ») : la phrase n'a pas encore été corrigée à ce stade.
  const words = t.split(' ');
  const tab = SUBJECT_TABS.find((x) => x.keywords.some((k) => new RegExp(`(^| )${k}( |$)`).test(t) || (!k.includes(' ') && k.length >= 6 && words.some((w) => w.length >= 5 && w[0] === k[0] && distance(w, k, w.length <= 7 ? 1 : 2) <= (w.length <= 7 ? 1 : 2)))));
  if (named.length > 1) return { reply: `Plusieurs matières correspondent : ${named.map((s) => s.name).join(', ')}. Dis-moi laquelle.`, actions: [] };
  if (named.length === 1) {
    const subject = named[0]!;
    const to = `/matieres/${subject.id}${tab ? `/${tab.path}` : ''}`;
    const de = /^[aeiouyéèêàâîôûh]/i.test(subject.name) ? 'd’' : 'de ';
    return { reply: `J’ouvre ${tab ? `${tab.label === 'Cours' ? 'les cours' : `les ${tab.label}`} ${de}` : ''}${subject.name}.`, actions: [{ type: 'navigate', to }] };
  }
  const place = placeIn(t);
  if (place) return { reply: `J’ouvre ${place.label}.`, actions: [{ type: 'navigate', to: place.path }] };
  return null;
}

/* ───────────── fautes de frappe : « ouvr le plannig », « surlign les formuls » ───────────── */

/** Distance d'édition (insertion, suppression, substitution, échange de deux lettres voisines), arrêtée au-delà de `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length;
  const n = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      low = Math.min(low, v);
    }
    if (low > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n]!;
}

/** Les mots que l'agent reconnaît (au moins 5 lettres : en dessous, une « faute » se confond trop avec un autre mot). */
const COMMAND_WORDS = [
  'ouvre', 'ouvrir', 'emmene', 'amene', 'affiche', 'montre', 'retourne', 'surligne', 'surligner', 'entoure', 'efface', 'enleve', 'retire',
  'supprime', 'ferme', 'fermer', 'visite', 'visiter', 'apprends', 'apprendre', 'cours', 'chapitre', 'fiche', 'lecon', 'formule', 'formules', 'piege', 'pieges',
  'definition', 'definitions', 'exemple', 'exemples', 'retenir', 'evidence', 'surlignage', 'precedent', 'reviens', 'section', 'panneau', 'flottant',
  'flottante', 'assistant', 'assistante', 'application', 'planning', 'classement', 'matieres', 'recherche', 'labos', 'erreurs', 'carnet', 'reglages',
  'explique', 'guide', 'annales', 'exercices', 'trouve', 'trouver', 'aller', 'telecharger', 'descends', 'remonte', 'voudrais', 'aimerais', 'arriere', 'revenir', 'philo', 'stats', 'techno', 'cyber', 'anglais', 'devops', 'lance', 'lancer', 'retour', 'support', 'document', 'epingle', 'detache', 'range', 'mets', 'tais', 'disparais', 'encadres', 'essentiel', 'equations', 'partie', 'paragraphe',
  // des mots courants de 4 lettres, à garder tels quels (« site » ne devient pas « situe »)
  'site', 'mode', 'page', 'aide', 'tour', 'bulle', 'cote'
];

function vocabulary(ctx: IntentContext): string[] {
  const words = new Set<string>(COMMAND_WORDS);
  for (const p of PLACES) for (const k of p.keywords) for (const w of k.split(' ')) if (w.length >= 5) words.add(w);
  for (const s of ctx.subjects) for (const w of fold(s.name).split(' ')) if (w.length >= 5) words.add(w);
  return [...words];
}

/** Des mots courants qui ressemblent à un mot de commande (« tout » / « tour », « mode » / « mode »…) : jamais corrigés. */
const COMMON = new Set(
  ('tout tous toute toutes toit tour tours vers dans pour avec sans plus mais chez sont suis fait faire dire voir veux peux vous nous elle elles leur leurs comme aussi autre autres ' +
    'quel quelle quels quelles quand donc alors bien trop tres rien encore avant apres depuis pendant puis ainsi cela ceci celui celle ceux sous entre vraiment ' +
    'texte partie liste suite debut haut bas ligne lignes point points etape etapes terme termes mots mot titre titres idee idees sens type types ' +
    'valeur valeurs variable fonction cherche trouve montre mettre mets passe reste pose prend donne dites donnez regarde regardez ' +
    'visiteur visitor visitors pattern patterns programme programmes lance lancer lances calcul calculs somme produit moyenne').split(' ')
);

/** Remplace chaque mot qui ressemble à UN SEUL mot connu (à une ou deux lettres près) par ce mot ; les autres restent tels quels. */
export function correctTypos(t: string, vocab: string[]): string {
  const known = new Set(vocab);
  return t
    .split(' ')
    .map((w) => {
      if (w.length < 4 || known.has(w) || COMMON.has(w)) return w;
      // Une faute de plus d'une lettre n'est corrigée qu'à partir de 8 lettres : « entière » ne devient pas « entoure ».
      const max = w.length <= 7 ? 1 : 2;
      let best: string | null = null;
      let bestD = max + 1;
      let bestGap = 99;
      let tie = false;
      for (const v of vocab) {
        if (v[0] !== w[0]) continue;
        const d = distance(w, v, max);
        if (d > max) continue;
        // à distance égale, le mot de longueur la plus proche : « formuls » est « formule » (et non « formules »)
        const gap = Math.abs(v.length - w.length);
        if (d < bestD || (d === bestD && gap < bestGap)) {
          best = v;
          bestD = d;
          bestGap = gap;
          tie = false;
        } else if (d === bestD && gap === bestGap && v !== best) tie = true;
      }
      return best && !tie ? best : w;
    })
    .join(' ');
}
