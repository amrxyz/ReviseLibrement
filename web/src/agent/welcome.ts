/**
 * La visite de bienvenue : à la toute première inscription, l'agent fait visiter l'application (agent/tour.ts), une seule fois.
 * L'inscription pose un drapeau au nom du nouveau compte ; l'application connectée le lit, l'efface et lance la visite. Un compte qui se
 * connecte plus tard, ou sur un autre appareil, n'a pas de drapeau : pas de visite imposée (« refais la visite » la relance à tout moment).
 * Sans DOM : le stockage est passé en paramètre, testable seul.
 */

export const WELCOME_KEY = 'revise.welcomeTour';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const local = (): Store | null => {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
};

/** Après une inscription réussie : la visite attend ce compte. */
export function markWelcomeTour(userId: number, store: Store | null = local()): void {
  try {
    store?.setItem(WELCOME_KEY, String(userId));
  } catch {
    /* stockage refusé (navigation privée) : pas de visite automatique, elle reste demandable */
  }
}

/** La visite attend-elle ce compte ? Le drapeau est effacé dès qu'on le lit : la visite ne se relance pas à chaque chargement. */
export function takeWelcomeTour(userId: number, store: Store | null = local()): boolean {
  try {
    if (!store) return false;
    const mine = store.getItem(WELCOME_KEY) === String(userId);
    if (mine) store.removeItem(WELCOME_KEY);
    return mine;
  } catch {
    return false;
  }
}
