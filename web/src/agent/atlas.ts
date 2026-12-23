/**
 * La carte de l'application : où se trouve chaque endroit, comment on le nomme, ce qu'on y fait. L'agent s'en sert pour répondre à « où est… ? »,
 * pour y emmener l'étudiant, et pour la visite guidée. Sans DOM : testable seul.
 */

export interface Place {
  id: string;
  label: string;
  /** Adresse dans l'application. */
  path: string;
  /** Mots (sans accent, en minuscules) par lesquels on le désigne. */
  keywords: string[];
  /** Ce qu'on y fait, en une phrase. */
  what: string;
}

export const PLACES: Place[] = [
  { id: 'home', label: 'Relevé', path: '/', keywords: ['releve', 'accueil', 'tableau de bord', 'page d accueil'], what: "Ton tableau de bord : les nouveautés du site, ta maîtrise par matière, ce qui est à réviser aujourd'hui et ta régularité." },
  { id: 'planning', label: 'Planning', path: '/planning', keywords: ['planning', 'emploi du temps', 'calendrier', 'creneaux', 'agenda'], what: 'Tes créneaux de révision de la semaine, avec le temps conseillé par matière jusqu’aux examens.' },
  { id: 'subjects', label: 'Matières', path: '/matieres', keywords: ['matieres', 'cours', 'mes cours', 'liste des matieres'], what: 'Toutes tes matières : pour chacune, les cours, les devoirs, les annales et des exercices supplémentaires.' },
  { id: 'notebooks', label: 'Carnets', path: '/carnets', keywords: ['carnets', 'mes carnets', 'mes notes', 'notes manuscrites', 'prise de notes', 'bloc notes'], what: 'Tes carnets manuscrits (stylet, doigt ou souris), gardés sur tes appareils et synchronisés directement entre eux, jamais sur le site.' },
  { id: 'ranking', label: 'Classement', path: '/classement', keywords: ['classement', 'leaderboard', 'ranking'], what: 'Le classement des étudiants (heures faites, régularité), pour te situer et te motiver.' },
  { id: 'search', label: 'Recherche', path: '/recherche', keywords: ['recherche', 'chercher', 'rechercher'], what: 'La recherche dans tous les cours, exercices et QCM de toutes les matières.' },
  { id: 'labs', label: 'Labos interactifs', path: '/labos', keywords: ['labos', 'labo', 'laboratoire', 'simulations', 'simulation'], what: 'Des simulations interactives pour manipuler les notions (algorithmes, réseaux…).' },
  { id: 'errors', label: 'Carnet d’erreurs', path: '/erreurs', keywords: ['carnet d erreurs', 'erreurs', 'mes erreurs', 'carnet'], what: 'Les exercices et QCM que tu as ratés, à retravailler jusqu’à ce qu’ils soient acquis.' },
  { id: 'mock', label: 'DS blanc (QCM)', path: '/examens/qcm', keywords: ['ds blanc', 'examen blanc', 'qcm blanc', 'ds'], what: 'Un devoir surveillé blanc en QCM, chronométré, pour t’entraîner dans les conditions du DS.' },
  { id: 'offline', label: 'Hors connexion', path: '/hors-ligne', keywords: ['hors connexion', 'hors ligne', 'telecharger', 'offline'], what: 'Télécharger les cours pour réviser sans réseau (tout, ou seulement certaines matières).' },
  { id: 'connect', label: 'Connecter une IA', path: '/ia', keywords: ['connecter une ia', 'chatgpt', 'claude', 'gemini', 'connecter ia'], what: 'Brancher ChatGPT, Claude ou Gemini sur le contenu de tes cours.' },
  { id: 'about', label: 'À propos du contenu', path: '/a-propos', keywords: ['a propos', 'fiabilite', 'sources du contenu'], what: 'D’où vient le contenu et son niveau de fiabilité (officiel, calculé, relu…).' },
  { id: 'settings', label: 'Réglages', path: '/reglages', keywords: ['reglages', 'parametres', 'reglage', 'theme', 'compte', 'objectif quotidien'], what: 'Le thème, tes objectifs quotidiens, ton compte et tes préférences.' }
];

/** Les onglets d'une matière. */
export const SUBJECT_TABS: { id: string; path: string; label: string; keywords: string[] }[] = [
  { id: 'cm', path: 'cm', label: 'Cours', keywords: ['cm', 'cours', 'fiches', 'fiche'] },
  { id: 'td', path: 'td', label: 'TD', keywords: ['td', 'travaux diriges', 'exercices de td'] },
  { id: 'annales', path: 'annales', label: 'Annales', keywords: ['annales', 'annale', 'examens', 'sujets d examen'] },
  { id: 'exos', path: 'exos', label: 'Exos supp', keywords: ['exos supp', 'exercices supplementaires', 'entrainement', 'exos'] },
  { id: 'revision', path: 'reviser', label: 'Réviser', keywords: ['reviser', 'revision', 'fiches pdf', 'fiche methode', 'methode par notion'] }
];
