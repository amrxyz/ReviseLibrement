import { labelToActions } from './labels.ts';
import { PLACES } from './atlas.ts';
import type { Intent, IntentContext } from './intents.ts';

/**
 * Comprendre une demande dite avec ses propres mots (« je veux passer en mode sombre », « où je note quand je révise ? ») quand les phrases
 * types n'ont rien reconnu. Chaque action a un lexique : des mots et des expressions pondérés, des plus sûrs (un nom de page) aux plus vagues.
 * On additionne ce que dit la phrase, et l'action gagne si son score est net. Une question de cours (« pourquoi… », « c'est quoi… ») n'est
 * jamais prise pour une commande. Un petit modèle de langage a été essayé à cette place : sur 27 phrases il en classait 9 correctement (il
 * répondait presque toujours « aucune action »), d'où ce choix, fiable et instantané. Sans DOM : testable seul.
 */

interface Entry { label: string; reply: string; phrases: [string, number][] }

const place = (id: string): string => PLACES.find((p) => p.id === id)?.label ?? id;

/** Les phrases sont déjà sans accent ni majuscule (voir fold dans intents.ts). Un mot seul compte aussi comme début de mot (« creneau » trouve « creneaux »). */
const LEXICON: Entry[] = [
  {
    label: 'ouvrir:settings',
    reply: `J’ouvre ${place('settings')}.`,
    phrases: [['reglages', 4], ['parametres', 4], ['mode sombre', 4], ['mode clair', 4], ['sombre', 3], ['apparence', 3], ['theme', 3], ['couleur du site', 3], ['mot de passe', 4], ['mdp', 3], ['mon compte', 3], ['compte', 2], ['pseudo', 2], ['profil', 2], ['objectif quotidien', 3], ['objectifs', 2], ['notification', 2], ['preferences', 3]]
  },
  {
    label: 'ouvrir:planning',
    reply: `J’ouvre ${place('planning')}.`,
    phrases: [['planning', 4], ['creneau', 4], ['emploi du temps', 4], ['calendrier', 3], ['agenda', 3], ['planifier', 3], ['programmer mes revisions', 3], ['organiser mes revisions', 3], ['quand reviser', 3], ['ma semaine', 2], ['semaine', 1], ['noter quand je revise', 3], ['horaires', 2]]
  },
  {
    label: 'ouvrir:ranking',
    reply: `J’ouvre ${place('ranking')}.`,
    phrases: [['classement', 4], ['leaderboard', 4], ['me situer', 3], ['me situe', 3], ['par rapport aux autres', 3], ['autres etudiants', 3], ['les autres', 1], ['mon rang', 3], ['comparer', 2], ['mes camarades', 2]]
  },
  {
    label: 'ouvrir:errors',
    reply: `J’ouvre ${place('errors')}.`,
    phrases: [['carnet', 4], ['mes erreurs', 4], ['erreurs', 2], ['rates', 3], ['ratee', 3], ['mes fautes', 3], ['ce que j ai rate', 4], ['echoue', 2], ['a retravailler', 3], ['mal reussi', 3]]
  },
  {
    label: 'ouvrir:offline',
    reply: `J’ouvre ${place('offline')}.`,
    phrases: [['hors connexion', 4], ['hors ligne', 4], ['sans internet', 4], ['sans connexion', 4], ['sans reseau', 4], ['offline', 4], ['telecharger les cours', 4], ['telecharger', 2], ['sans wifi', 3], ['dans le train', 2], ['mode avion', 3]]
  },
  {
    label: 'ouvrir:connect',
    reply: `J’ouvre ${place('connect')}.`,
    phrases: [['chatgpt', 4], ['claude', 4], ['gemini', 4], ['connecter une ia', 4], ['brancher une ia', 4], ['connecter ia', 4], ['serveur mcp', 4], ['mcp', 3], ['autre ia', 3]]
  },
  {
    label: 'ouvrir:search',
    reply: `J’ouvre ${place('search')}.`,
    phrases: [['recherche', 3], ['rechercher', 4], ['chercher', 3], ['retrouver un mot', 4], ['trouver un mot', 4], ['un mot dans', 3], ['dans tous les cours', 3], ['search', 3], ['barre de recherche', 4]]
  },
  {
    label: 'ouvrir:subjects',
    reply: `J’ouvre ${place('subjects')}.`,
    phrases: [['mes cours', 2], ['mes matieres', 4], ['matieres', 4], ['liste des cours', 4], ['tous les cours', 3], ['liste des matieres', 4], ['mes tds', 2]]
  },
  {
    label: 'ouvrir:mock',
    reply: `J’ouvre ${place('mock')}.`,
    phrases: [['examen blanc', 4], ['ds blanc', 4], ['qcm chronometre', 4], ['simulation d examen', 4], ['m entrainer sur un examen', 4], ['entrainer sur un ds', 4], ['conditions d examen', 3], ['examen en qcm', 3]]
  },
  {
    label: 'ouvrir:labs',
    reply: `J’ouvre ${place('labs')}.`,
    phrases: [['labos', 4], ['labo', 4], ['laboratoire', 4], ['simulations', 3], ['simulation interactive', 4], ['experimenter', 3], ['manipuler', 2], ['animation interactive', 3]]
  },
  {
    label: 'ouvrir:home',
    reply: `J’ouvre ${place('home')}.`,
    phrases: [['releve', 4], ['accueil', 4], ['tableau de bord', 4], ['ma progression', 3], ['ma maitrise', 3], ['ou j en suis', 3], ['mon niveau', 2], ['mes statistiques', 3], ['mes stats', 3]]
  },
  {
    label: 'ouvrir:about',
    reply: `J’ouvre ${place('about')}.`,
    phrases: [['a propos', 4], ['fiabilite', 4], ['d ou vient le contenu', 4], ['qui a ecrit', 3], ['sources du contenu', 4], ['contenu est fiable', 4]]
  },
  { label: 'surligner:formulas', reply: 'Je surligne les formules.', phrases: [['mets en couleur', 2], ['colorie', 2], ['fais ressortir', 2], ['mets en valeur', 2], ['formules', 2], ['formule', 1]] },
  { label: 'surligner:pieges', reply: 'Je surligne les pièges.', phrases: [['pieges', 3], ['piege', 3], ['erreurs classiques', 3], ['fais ressortir', 1], ['mets en couleur', 1]] },
  { label: 'surligner:definitions', reply: 'Je surligne les définitions.', phrases: [['definitions', 3], ['definition', 3], ['fais ressortir', 1], ['mets en couleur', 1]] },
  { label: 'surligner:retenir', reply: 'Je surligne les points à retenir.', phrases: [['a retenir', 3], ['l essentiel', 3], ['retenir', 3], ['fais ressortir', 1], ['mets en couleur', 1]] },
  { label: 'surligner:exemples', reply: 'Je surligne les exemples.', phrases: [['exemples', 3], ['exemple', 2], ['fais ressortir', 1], ['mets en couleur', 1]] },
  { label: 'visite', reply: 'C’est parti pour la visite. Suivant avance, Échap quitte.', phrases: [['presente moi le site', 4], ['presente moi l app', 4], ['presente moi l application', 4], ['presentation du site', 3], ['faire le tour', 3], ['decouvrir le site', 4], ['decouvrir l application', 4], ['je decouvre', 2], ['je decouvre le site', 4], ['je decouvre l application', 4], ['je decouvre l app', 4], ['premiere fois', 2], ['comment on s en sert', 3], ['tour du site', 4], ['je ne sais pas utiliser', 4], ['je ne comprends pas comment utiliser', 4]] },
  { label: 'lecon', reply: 'On y va : je te fais ce cours section par section, avec les formules et quelques questions pour vérifier.', phrases: [['cours etape par etape', 4], ['cours pas a pas', 4], ['fais moi le cours', 4], ['lecon guidee', 4], ['revoir ce cours avec toi', 4], ['etudier ce cours avec toi', 4], ['fais moi reviser ce cours', 4], ['apprendre ce chapitre', 4], ['guide moi dans ce chapitre', 4]] },
  { label: 'cote', reply: 'Je me mets sur le côté.', phrases: [['ranger a droite', 4], ['range toi a droite', 4], ['sur le cote', 3], ['a droite', 2], ['colonne', 2], ['panneau lateral', 4], ['barre laterale', 4], ['epingle', 3]] },
  { label: 'bulle', reply: 'Je repasse en bulle flottante.', phrases: [['bulle', 4], ['flottant', 4], ['flottante', 4], ['detache toi', 4], ['ne prends pas la place', 3], ['petite fenetre', 3]] },
  { label: 'fermer', reply: 'Je me ferme. Appuie sur le micro quand tu as besoin de moi.', phrases: [['laisse moi tranquille', 4], ['laisse moi', 2], ['tais toi', 4], ['disparais', 4], ['degage', 4], ['ca suffit', 3], ['merci c est bon', 3], ['je n ai plus besoin de toi', 4], ['range toi', 2]] },
  { label: 'retour', reply: 'Je reviens en arrière.', phrases: [['reviens ou j etais', 4], ['retour en arriere', 4], ['page d avant', 4], ['revenir en arriere', 4], ['reviens en arriere', 4], ['page precedente', 4], ['ecran precedent', 4]] }
];

/** Ces débuts de phrase posent une question sur un contenu, pas une commande : « pourquoi le planning de processus… ». */
export const COURSE_QUESTION = new RegExp(
  '^(' + [
    'pourquoi', 'c est quoi', 'qu est ce (que|qui|qu)', 'quest ce que', 'explique', 'reexplique', 'definis', 'demontre', 'prouve', 'calcule', 'resous', 'rappelle moi', 'detaille',
    'donne moi (un|une|la|le|l|des|les) ', 'fais moi (un|une) (exemple|resume|schema)', 'montre moi (comment (?!je )|pourquoi|que |la preuve|la demonstration|un |une )',
    'quelle est la difference', 'quelle difference', 'quel(le)?s? (est|sont) (le|la|les|l) ', 'que (vaut|valent|fait|font|veut dire|signifie|retourne|renvoie|se passe)', 'a quoi (sert|servent)', 'combien',
    'comment (calculer|resoudre|demontrer|prouver|fonctionne|fonctionnent|marche|marchent|fermer|retourner|lancer|ouvrir un|ouvrir une|installer|ecrire|faire (un|une|le|la|les)|implementer|utiliser (un|une|le|la|les))',
    '(peux|pourrais|pouvez) (tu|vous) (m |me )?(expliquer|rappeler|dire|donner|calculer|aider|corriger|resoudre|detailler|montrer comment)',
    'je (veux|voudrais|souhaite) (comprendre|savoir|apprendre)', 'est ce que (ma|mon|mes|le|la|les|un|une) (reponse|resultat|calcul|code|solution)'
  ].join('|') + ')'
);

/** Il faut qu'il y ait de quoi vouloir *faire* quelque chose : un verbe d'action ou un souhait, ou une question « où / comment ». */
const WANTS = /(veux|veu |(^| )voir( |$)|voudrais|aimerais|peux tu|peut on|pourrais tu|emmene|amene|ouvre|ouvrir|(^| )va |vas |aller|(^| )montre( |$)|(^| )affiche( |$)|trouver|trouve|retrouver|chang|passer (en|au|a|sur|dans)|(^| )mets( |$)|mettre (en|le|la|toi)|(^| )met |lance|active|desactive|ferme|(^| )fais |fais moi|presente|range|reviens|retourne|laisse|disparais|tais toi|degage|ca suffit|decouvr|ou (est|sont|je|on|puis je|peut on)|comment (je|on|puis je|faire pour|acceder|changer|activer|desactiver|trouver|telecharger|ajouter|voir|reviser|utiliser|brancher|connecter)|besoin|(^| )cherche( |$)|(^| )note( |$)|situe|fiable)/;

/** Surligner demande un geste (« mets en couleur », « fais ressortir ») : « la définition de la dérivée » seule n'est pas un ordre de surlignage. */
const HL_GESTURE = /(surlign|couleur|ressort|evidence|en valeur|colorie|entoure|marque|repere|visible)/;

export function matchLexicon(t: string, ctx: IntentContext): Intent | null {
  // Une phrase longue est une question ou un énoncé de cours, pas un ordre.
  if (COURSE_QUESTION.test(t) || !WANTS.test(t) || t.split(' ').length > 11) return null;
  const scored = LEXICON.map((e) => {
    let score = 0;
    if (e.label.startsWith('surligner') && !HL_GESTURE.test(t)) return { e, score };
    for (const [phrase, weight] of e.phrases) {
      const re = new RegExp(`(^| )${phrase}`);
      if (re.test(t)) score += weight;
    }
    return { e, score };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  const second = scored[1]!;
  // Un score net : au moins 3, et nettement devant le suivant.
  if (best.score < 3 || best.score < second.score * 1.5) return null;
  const actions = labelToActions(best.e.label, ctx.subjects.map((s) => s.id));
  return actions.length ? { reply: best.e.reply, actions } : null;
}

/** Les mots du lexique d'au moins cinq lettres, pour la correction des fautes (agent/intents.ts). */
export function lexiconWords(): string[] {
  const words = new Set<string>();
  for (const e of LEXICON) for (const [p] of e.phrases) for (const w of p.split(' ')) if (w.length >= 5) words.add(w);
  return [...words];
}
