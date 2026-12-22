import { PLACES, SUBJECT_TABS } from './atlas.ts';
import type { Action, HighlightKind } from './intents.ts';

/**
 * La traduction d'une étiquette d'action (« ouvrir:planning », « surligner:formulas »…) en actions de l'application. Sert à la compréhension
 * par synonymes (agent/lexicon.ts). Une étiquette inconnue ne fait rien. Sans DOM : testable seul.
 */

const KINDS: HighlightKind[] = ['formulas', 'retenir', 'pieges', 'definitions', 'exemples', 'all'];

/** Traduit une étiquette en actions. `subjects` : les identifiants de matières qui existent. */
export function labelToActions(label: string, subjects: string[]): Action[] {
  const [name = '', arg = ''] = label.split(':').map((x) => x.trim().toLowerCase());
  switch (name) {
    case 'ouvrir': {
      const place = PLACES.find((p) => p.id === arg);
      return place ? [{ type: 'navigate', to: place.path }] : [];
    }
    case 'matiere': {
      const [id = '', tab = ''] = arg.split('/').map((x) => x.trim());
      if (!subjects.includes(id)) return [];
      const known = SUBJECT_TABS.find((t) => t.path === tab);
      return [{ type: 'navigate', to: `/matieres/${id}${known ? `/${known.path}` : ''}` }];
    }
    case 'surligner':
      return KINDS.includes(arg as HighlightKind) ? [{ type: 'highlight', what: arg as HighlightKind }] : [];
    case 'visite':
      return [{ type: 'startTour' }];
    case 'lecon':
      return [{ type: 'startLesson' }];
    case 'fermer':
      return [{ type: 'closeAssistant' }];
    case 'cote':
      return [{ type: 'layout', mode: 'dock' }];
    case 'bulle':
      return [{ type: 'layout', mode: 'float' }];
    case 'retour':
      return [{ type: 'back' }];
    default:
      return [];
  }
}
