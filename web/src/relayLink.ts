/**
 * Ce que montre la carte de connexion « mon ordinateur » (components/RelayLink.tsx), des deux côtés : sur l'ordinateur qui sert, et sur
 * l'iPad ou l'iPhone qui s'en sert. Tout est calculé ici à partir de ce qu'on sait (le modèle est-il chargé ? le serveur voit-il l'ordinateur ?
 * combien d'appareils prennent des nouvelles ?) : même vocabulaire des deux côtés, façon Réglages iOS. Sans DOM : testable seul.
 */

/** `ok` : connecté · `wait` : en cours · `warn` : un souci qui peut passer seul · `off` : pas connecté. */
export type Tone = 'ok' | 'wait' | 'warn' | 'off';

export interface Side {
  tone: Tone;
  /** Sous le nom de l'appareil, en court : « Prêt », « Connexion… ». */
  label: string;
}

export interface LinkView {
  /** Le fil entre les deux appareils : plein (ok), animé (wait), coupé (off). */
  link: 'ok' | 'wait' | 'off';
  computer: Side;
  device: Side;
  /** Une phrase pour dire où l'on en est, lue par les lecteurs d'écran. */
  summary: string;
  /** Ce qu'il faut faire, si quelque chose reste à faire. */
  hint?: string;
}

/** Ce que le serveur dit (relayClient.ts), avec `checking` tant qu'il n'a pas encore répondu. */
export interface Status {
  phase: 'checking' | 'ok' | 'error';
  hostOnline: boolean;
  hostBusy: boolean;
  clients: number;
}

export const NO_STATUS: Status = { phase: 'checking', hostOnline: false, hostBusy: false, clients: 0 };

/**
 * Le délai avant la prochaine prise de nouvelles du relais (ms). Chaque prise de nouvelles est une requête pour le serveur, et le plan gratuit
 * de Cloudflare en compte 100 000 par jour pour tout le site : vite tant que ça se connecte ou que ça vacille, lentement une fois stable.
 * Un appareil léger doit rester sous le délai au bout duquel le serveur le dit déconnecté (CLIENT_ONLINE_MS, 30 s).
 */
export function statusPace(role: 'client' | 'host', s: Status, hosting = false): number {
  if (s.phase === 'error') return 5_000;
  if (role === 'client') return s.phase === 'ok' && s.hostOnline ? 12_000 : 4_000;
  // L'ordinateur qui sert attend d'être vu en ligne ; une fois connecté (ou quand il ne sert pas), un coup d'œil de temps en temps.
  return hosting && !(s.phase === 'ok' && s.hostOnline) ? 2_500 : 20_000;
}

const devices = (n: number): string => (n === 1 ? '1 appareil' : `${n} appareils`);

/** Vu depuis l'ordinateur qui peut servir les autres appareils. */
export function hostView(i: { hosting: boolean; modelReady: boolean; modelLoading: boolean; replaced?: boolean; handled?: number; status: Status }): LinkView {
  const { status } = i;
  const waiting = status.clients > 0;
  // Côté appareil : on voit s'il y en a un qui prend des nouvelles, que l'ordinateur serve ou non.
  const device: Side = waiting ? { tone: i.hosting ? 'ok' : 'wait', label: `${devices(status.clients)} ${status.clients === 1 ? 'connecté' : 'connectés'}` } : { tone: 'off', label: 'Aucun appareil' };

  if (i.replaced) {
    return { link: 'off', computer: { tone: 'warn', label: 'Remplacé' }, device, summary: 'Un autre onglet de ce compte sert tes appareils.', hint: 'Rallume l’interrupteur pour reprendre la main.' };
  }
  if (!i.hosting) {
    return {
      link: 'off',
      computer: { tone: 'off', label: 'Éteint' },
      device: waiting ? { tone: 'warn', label: `${devices(status.clients)} en attente` } : device,
      summary: waiting ? 'Un appareil attend ton ordinateur.' : 'Ton ordinateur ne sert pas tes autres appareils.',
      hint: waiting ? 'Allume l’interrupteur : ton iPad ou ton iPhone attend.' : 'Allume l’interrupteur pour servir ton iPad et ton iPhone.'
    };
  }
  if (!i.modelReady) {
    return {
      link: 'wait',
      computer: { tone: 'wait', label: i.modelLoading ? 'Chargement du modèle…' : 'Modèle à télécharger' },
      device: waiting ? { tone: 'wait', label: 'En attente' } : device,
      summary: 'Le modèle se prépare sur cet ordinateur.',
      hint: 'Laisse cet onglet ouvert.'
    };
  }
  if (status.phase === 'error') {
    return { link: 'wait', computer: { tone: 'warn', label: 'Reconnexion…' }, device, summary: 'Je ne joins plus le serveur : je réessaie.' };
  }
  if (status.phase === 'checking' || !status.hostOnline) {
    return { link: 'wait', computer: { tone: 'wait', label: 'Connexion…' }, device, summary: 'Je me connecte au serveur.' };
  }
  if (status.hostBusy) {
    return { link: 'ok', computer: { tone: 'ok', label: 'Répond' }, device: { tone: 'ok', label: 'Question en cours' }, summary: 'Je réponds à une question de ton appareil.' };
  }
  return waiting
    ? { link: 'ok', computer: { tone: 'ok', label: 'Prêt' }, device, summary: `Connecté : ${devices(status.clients)} sur ce compte.` }
    : { link: 'wait', computer: { tone: 'ok', label: 'Prêt' }, device, summary: 'Prêt : j’attends un appareil.', hint: 'Ouvre le site sur ton iPad ou ton iPhone, avec le même compte.' };
}

/** Vu depuis l'iPad ou l'iPhone qui cherche l'ordinateur. */
export function deviceView(i: { status: Status }): LinkView {
  const { status } = i;
  const self: Side = { tone: 'ok', label: 'En ligne' };
  if (status.phase === 'checking') return { link: 'wait', computer: { tone: 'wait', label: 'Recherche…' }, device: self, summary: 'Je cherche ton ordinateur.' };
  if (status.phase === 'error') return { link: 'wait', computer: { tone: 'warn', label: 'Reconnexion…' }, device: { tone: 'warn', label: 'Hors réseau ?' }, summary: 'Je ne joins plus le serveur : je réessaie.' };
  if (status.hostOnline) {
    return {
      link: 'ok',
      computer: { tone: 'ok', label: status.hostBusy ? 'Répond' : 'Connecté' },
      device: self,
      summary: 'Connecté à ton ordinateur : il fait tourner le modèle pour toi.'
    };
  }
  return {
    link: 'off',
    computer: { tone: 'off', label: 'Introuvable' },
    device: self,
    summary: 'Ton ordinateur n’est pas connecté.',
    hint: 'Sur ton ordinateur : ouvre le site, puis allume « Servir mon iPad et mon iPhone ».'
  };
}
