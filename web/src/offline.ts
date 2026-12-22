/**
 * Paquet hors connexion : une copie, rangée sur l'appareil, des fiches, exercices, examens et PDF des matières choisies.
 *
 * - Les réponses de l'API (JSON) et les PDF sont rangés dans le cache `offline-pack-v1` (Cache Storage), sous leur adresse.
 * - `api.ts` et le service worker (sw.template.js) y piochent **seulement quand le réseau manque** : en ligne, rien ne change.
 * - Lecture seule : la progression ne s'enregistre pas hors ligne.
 * - Le paquet appartient à un compte (`owner`) : il est effacé à la déconnexion et si un autre compte se connecte,
 *   car les PDF des enseignants ne doivent pas rester sur un appareil que l'étudiant ne possède plus.
 *
 * Le nom du cache ne commence pas par « revise- » : le service worker supprime les anciens caches de ce nom à chaque mise à jour.
 */
export const PACK = 'offline-pack-v1';
const KEY = 'rv-offline';

export interface PackEntry {
  /** Date du téléchargement (ISO). */
  at: string;
  bytes: number;
  files: number;
  /** Les PDF d'origine font-ils partie de ce téléchargement ? */
  pdf: boolean;
  urls: string[];
}
export interface Manifest {
  owner: number | null;
  subjects: Record<string, PackEntry>;
  /** Listes communes (matières, entraînement, examens, labos…), partagées par toutes les matières. */
  shared: string[];
}
export interface PackProgress {
  done: number;
  total: number;
  bytes: number;
  label: string;
}

export const packSupported = (): boolean => typeof caches !== 'undefined' && typeof localStorage !== 'undefined';

const empty = (): Manifest => ({ owner: null, subjects: {}, shared: [] });

export function readManifest(): Manifest {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty(), ...(JSON.parse(raw) as Manifest) } : empty();
  } catch {
    return empty();
  }
}
function writeManifest(m: Manifest): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* stockage plein ou indisponible : le paquet reste utilisable, seule la liste n'est pas retenue */
  }
}

export const packBytes = (m: Manifest = readManifest()): number => Object.values(m.subjects).reduce((n, s) => n + s.bytes, 0);
export const hasPack = (): boolean => Object.keys(readManifest().subjects).length > 0;

/** La réponse JSON gardée pour cette adresse d'API (ex. « /subjects/optim »), ou null. */
export async function fromPack<T>(apiPath: string): Promise<T | null> {
  if (!packSupported() || !hasPack()) return null;
  try {
    const hit = await (await caches.open(PACK)).match(`/api${apiPath}`);
    return hit ? ((await hit.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Espace occupé et espace restant sur l'appareil, si le navigateur sait le dire. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e?.quota ? { usage: e.usage ?? 0, quota: e.quota } : null;
  } catch {
    return null;
  }
}

/** Efface tout le paquet (déconnexion, changement de compte, bouton « Tout supprimer »). */
export async function clearPack(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(PACK);
    localStorage.removeItem(KEY);
  } catch {
    /* rien à effacer */
  }
}

/** Un autre compte vient de se connecter : le paquet du précédent n'a plus lieu d'être ici. */
export async function adoptOwner(userId: number): Promise<void> {
  const m = readManifest();
  if (m.owner !== null && m.owner !== userId) await clearPack();
}

/** « Relevé » compris : la dernière photo de ta progression s'affiche hors connexion (elle ne bouge pas tant que tu n'es pas reconnecté). */
const SHARED = ['/api/subjects', '/api/training', '/api/papers', '/api/fiches', '/api/labs', '/api/exams', '/api/overview', '/api/plan', '/api/projection'];

interface SubjectDetailLite { chapters: { id: string }[]; sources: { path: string; duplicateOf?: string | null }[] }
interface TrainingLite { items: { id: string; subjectId: string }[] }
interface PapersLite { papers: { id: string; subjectId: string }[] }

export class PackError extends Error {}

/** Télécharge les matières demandées (et, au choix, leurs PDF). Peut être interrompu par `signal`. */
export async function downloadSubjects(
  ids: string[],
  opts: { pdf: boolean; userId: number },
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!packSupported()) throw new PackError("Ce navigateur ne permet pas le téléchargement hors connexion.");
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* demande facultative */
  }
  const cache = await caches.open(PACK);
  const manifest = readManifest();
  manifest.owner = opts.userId;

  const getJson = async <T,>(url: string): Promise<T> => {
    const res = await fetch(url, { credentials: 'same-origin', signal });
    if (!res.ok) throw new PackError(`Téléchargement impossible (${res.status}) : ${url}`);
    await cache.put(url, res.clone());
    return (await res.json()) as T;
  };

  // 1. Ce qu'il faut savoir avant de compter : les listes communes, puis le détail de chaque matière.
  onProgress({ done: 0, total: 0, bytes: 0, label: 'Préparation…' });
  const training = await getJson<TrainingLite>('/api/training');
  const papers = await getJson<PapersLite>('/api/papers');
  const plans = new Map<string, string[]>();
  for (const id of ids) {
    const d = await getJson<SubjectDetailLite>(`/api/subjects/${id}`);
    const urls = [
      `/api/subjects/${id}/path`,
      `/api/subjects/${id}/space`,
      ...d.chapters.map((c) => `/api/chapters/${c.id}`),
      ...training.items.filter((i) => i.subjectId === id).map((i) => `/api/exercises/${i.id}`),
      ...papers.papers.filter((p) => p.subjectId === id).map((p) => `/api/papers/${p.id}`)
    ];
    if (opts.pdf) {
      const seen = new Set<string>();
      for (const s of d.sources) {
        if (s.duplicateOf || seen.has(s.path)) continue;
        seen.add(s.path);
        urls.push(`/api/sources/${id}/${s.path.split('/').map(encodeURIComponent).join('/')}`);
      }
    }
    plans.set(id, urls);
  }
  const sharedRest = SHARED.filter((u) => u !== '/api/training' && u !== '/api/papers');
  const total = [...plans.values()].reduce((n, u) => n + u.length, 0) + sharedRest.length;

  // 2. Le téléchargement lui-même, quatre fichiers à la fois.
  let done = 0;
  let bytes = 0;
  const failed: string[] = [];
  const grab = async (url: string): Promise<number> => {
    if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
    const res = await fetch(url, { credentials: 'same-origin', signal });
    if (!res.ok) {
      failed.push(url);
      return 0;
    }
    const declared = Number(res.headers.get('content-length'));
    const copy = res.clone();
    await cache.put(url, res);
    return declared > 0 ? declared : (await copy.blob()).size;
  };

  const run = async (label: string, urls: string[]): Promise<number> => {
    let sum = 0;
    let next = 0;
    const worker = async () => {
      while (next < urls.length) {
        const url = urls[next++]!;
        try {
          const n = await grab(url);
          sum += n;
          bytes += n;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') throw e;
          if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new PackError("L'appareil n'a plus assez de place : choisis moins de matières ou décoche les PDF.");
          failed.push(url);
        }
        onProgress({ done: ++done, total, bytes, label });
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    return sum;
  };

  try {
    const sharedBytes = await run('Listes communes', sharedRest);
    manifest.shared = SHARED;
    const names = new Map<string, string>();
    try {
      const list = await getJson<{ subjects: { id: string; short: string }[] }>('/api/subjects');
      for (const s of list.subjects) names.set(s.id, s.short);
    } catch {
      /* les noms ne servent qu'à l'affichage de la progression */
    }
    let first = true;
    for (const [id, urls] of plans) {
      const n = await run(names.get(id) ?? id, urls);
      manifest.subjects[id] = {
        at: new Date().toISOString(),
        bytes: n + (first ? sharedBytes : 0),
        files: urls.length,
        pdf: opts.pdf,
        urls: [`/api/subjects/${id}`, ...urls]
      };
      first = false;
      writeManifest(manifest);
    }
  } finally {
    writeManifest(manifest);
  }
  if (failed.length > 0) throw new PackError(`${failed.length} fichier(s) n'ont pas pu être téléchargés (le reste est disponible hors connexion).`);
}

/** Supprime la copie d'une matière. Les listes communes restent tant qu'une autre matière est téléchargée. */
export async function removeSubject(id: string): Promise<void> {
  const m = readManifest();
  const entry = m.subjects[id];
  if (!entry) return;
  try {
    const cache = await caches.open(PACK);
    await Promise.all(entry.urls.map((u) => cache.delete(u)));
  } catch {
    /* cache déjà vidé */
  }
  delete m.subjects[id];
  if (Object.keys(m.subjects).length === 0) await clearPack();
  else writeManifest(m);
}
