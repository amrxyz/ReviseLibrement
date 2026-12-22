/**
 * La visite guidée de l'application : une suite d'étapes, chacune avec la page où l'on se trouve, l'élément à encadrer et ce qu'on y fait.
 * Les éléments se retrouvent par sélecteur (le premier visible gagne) ; si aucun n'est visible (téléphone, menu replié), l'étape
 * s'affiche au centre sans projecteur. Sans DOM : testable seul.
 */

import SITE from '../site.json' with { type: 'json' };

export interface TourStep {
  id: string;
  /** Page à afficher pour cette étape (on y navigue si l'on n'y est pas). */
  path?: string;
  /** Éléments à encadrer, par ordre de préférence. */
  targets: string[];
  title: string;
  text: string;
}

/** Exemples réels du contenu, pour que la visite montre de vrais écrans (site.json, tenu à jour par scripts/plateforme.mjs). */
const { matiere, fiche, exercice } = SITE.visite;
const SUBJECT = matiere ? `/matieres/${matiere}` : '/matieres';
const CHAPTER = fiche ? `/chapitres/${fiche}` : undefined;
const EXERCISE = exercice ? `/exercices/${exercice}` : undefined;

export const TOUR: TourStep[] = [
  {
    id: 'welcome',
    path: '/',
    targets: [],
    title: 'Visite de l’application',
    text: 'Je te montre chaque endroit en une douzaine d’étapes, avec de vrais écrans. Tu peux quitter à tout moment (Échap) et reprendre en me disant « refais la visite ».'
  },
  {
    id: 'releve',
    path: '/',
    targets: ['.dock a[href="/"]'],
    title: 'Le Relevé : ton tableau de bord',
    text: 'C’est la page d’accueil. Elle te montre ta maîtrise par matière, ce qui est à réviser aujourd’hui et ta régularité.'
  },
  {
    id: 'today',
    path: '/',
    targets: ['section[aria-labelledby="today-title"]', '.page h1'],
    title: 'Aujourd’hui',
    text: 'Ici, le plan du jour : les révisions à faire, calculées d’après ce que tu maîtrises le moins et la proximité des devoirs surveillés.'
  },
  {
    id: 'subjects',
    path: '/matieres',
    targets: ['.dock a[href="/matieres"]'],
    title: 'Les matières',
    text: 'Toutes tes matières sont ici. Chacune a ses cours, ses devoirs, ses annales et des exercices supplémentaires.'
  },
  {
    id: 'subject-tabs',
    path: SUBJECT,
    targets: ['.shub__tabs'],
    title: 'Dans une matière',
    text: 'Aperçu, cours, devoirs, annales, exercices supplémentaires : un onglet par type de support. Les chiffres disent combien il y en a.'
  },
  {
    id: 'course-toc',
    path: CHAPTER,
    targets: ['.reader__toc'],
    title: 'Un cours, section par section',
    text: 'Chaque cours est découpé en sections. Le sommaire à gauche te fait sauter de l’une à l’autre ; plus bas, la liste des formules et ce qu’il faut savoir faire.'
  },
  {
    id: 'course-source',
    path: CHAPTER,
    targets: ['.code-ref'],
    title: 'D’où vient le texte',
    text: 'Chaque passage dit qui l’a écrit. Les ressources reprises d’ailleurs sont créditées en bas de la fiche, avec leur licence.'
  },
  {
    id: 'exercise-tasks',
    path: EXERCISE,
    targets: ['.exo__tasks-title', '.exo__head'],
    title: 'Des exercices qui se corrigent',
    text: 'Les questions interactives (QCM, trous, puzzles, associations) se corrigent toutes seules, avec une explication après chaque réponse.'
  },
  {
    id: 'exercise-guide',
    path: EXERCISE,
    targets: ['.guide', '.aids'],
    title: 'La marche à suivre',
    text: 'Pour certains exercices, une marche à suivre dit exactement quoi faire, étape par étape. Coche les étapes ; le point de contrôle te dit ce que tu dois trouver. Moi, je peux te guider une étape à la fois.'
  },
  {
    id: 'planning',
    path: '/planning',
    targets: ['.dock a[href="/planning"]'],
    title: 'Le planning',
    text: 'Tes créneaux de révision de la semaine, avec le temps conseillé par matière jusqu’aux examens.'
  },
  {
    id: 'planning-add',
    path: '/planning',
    targets: ['button.btn--primary.btn--lg', '.page__head'],
    title: 'Ajouter un créneau',
    text: 'Choisis une matière, un jour, une heure : le créneau apparaît dans la semaine, et tu le coches quand c’est fait.'
  },
  {
    id: 'ranking',
    path: '/classement',
    targets: ['.dock a[href="/classement"]'],
    title: 'Le classement',
    text: 'Les heures faites et la régularité des élèves, pour te situer et te motiver. Tu peux ne pas y figurer dans les réglages.'
  },
  {
    id: 'more',
    path: '/classement',
    targets: ['.dock button[aria-haspopup="dialog"]'],
    title: 'Et dans « Plus »',
    text: 'La recherche dans tous les cours, les labos interactifs, le carnet d’erreurs, le mode hors connexion, la connexion à une IA, et les réglages.'
  },
  {
    id: 'agent',
    path: '/classement',
    targets: ['.va-panel', '.va-fab'],
    title: 'Et moi',
    text: 'Je réponds à tes questions de cours, je te guide dans un exercice, et je peux agir dans l’application : « ouvre le planning », « surligne les formules », « où est le classement ? ». Tu peux me ranger sur le côté ou en bulle.'
  },
  {
    id: 'link',
    path: '/classement',
    targets: ['.va-linkbtn', '.va-panel', '.va-fab'],
    title: 'Ton iPad et ton iPhone',
    text: 'Ils ne peuvent pas me faire tourner seuls : ils passent par ton ordinateur, avec le même compte. Sur l’ordinateur, le bouton « connexion » en haut de mon panneau a un interrupteur pour les servir, et un point de couleur qui dit où en est la connexion (internet suffit, pas besoin du même Wi‑Fi).'
  },
  {
    id: 'end',
    path: '/',
    targets: [],
    title: 'C’est tout !',
    text: 'Pose-moi une question quand tu veux, ou dis « refais la visite ». Bonnes révisions.'
  }
];
