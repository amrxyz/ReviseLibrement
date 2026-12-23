/**
 * Identifiants et horloge logique.
 *
 * `crypto.randomUUID` et `crypto.subtle` n'existent qu'en contexte sécurisé (https ou localhost) : un iPad qui ouvre le site local
 * par son adresse IP (http://192.168.…) ne les a pas. `crypto.getRandomValues`, lui, est disponible partout.
 */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

/**
 * Horloge logique hybride : « millisecondes . compteur . appareil », comparable comme du texte.
 * Elle avance au moins comme l'horloge de l'appareil, et toujours plus loin que tout ce qu'on a reçu : une modification faite
 * après une synchronisation l'emporte même si l'autre appareil avait l'heure en avance.
 */
export class Clock {
  private ms = 0;
  private n = 0;
  readonly device: string;
  private now: () => number;

  constructor(device: string, now: () => number = Date.now) {
    this.device = device;
    this.now = now;
  }

  next(): string {
    const t = this.now();
    if (t > this.ms) {
      this.ms = t;
      this.n = 0;
    } else this.n++;
    return this.format(this.ms, this.n);
  }

  /** Tient compte d'un horodatage vu ailleurs : les suivants seront plus grands. */
  observe(stamp: string): void {
    const [a, b] = stamp.split('.');
    const ms = parseInt(a ?? '', 36);
    const n = parseInt(b ?? '', 36);
    if (!Number.isFinite(ms) || !Number.isFinite(n)) return;
    if (ms > this.ms || (ms === this.ms && n > this.n)) {
      this.ms = ms;
      this.n = n;
    }
  }

  /** L'horodatage le plus récent connu, sans en créer un. */
  peek(): string {
    return this.format(this.ms, this.n);
  }

  private format(ms: number, n: number): string {
    return `${ms.toString(36).padStart(9, '0')}.${n.toString(36).padStart(4, '0')}.${this.device}`;
  }
}
