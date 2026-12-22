import type { Tokenizer } from '@huggingface/tokenizers';
import type * as Ort from 'onnxruntime-web/webgpu';
import { endsCleanly, EXTRA, inOpenBlock } from './answerFormat';
import type { Guard } from './answerGuard';
import { pickToken } from './sampling';
import { takeSentences } from './speechText';

/**
 * Le modèle de l'assistante, LFM3-1.7B de Liquid AI, tourne dans le navigateur de l'étudiant (WebGPU) : rien n'est envoyé
 * à un service d'IA, aucune clé, aucun coût. Le serveur ne fait que retrouver les extraits du cours (routes/assistant.ts).
 *
 * Le modèle (≈ 1,4 Go, 4 bits) se télécharge une fois depuis Hugging Face puis reste dans le cache du navigateur.
 * La boucle de génération est écrite ici plutôt que confiée à Transformers.js : l'export ONNX de LFM3 attend une entrée
 * `logits_to_keep` que la version actuelle de Transformers.js ne sait pas fournir.
 */

/**
 * Deux modèles de la même famille, selon l'appareil : un ordinateur charge LFM3-1.7B (1,4 Go) ; un iPhone ou un iPad, où Safari ferme la page
 * dès que 1,4 Go se chargent (constaté le 28 oct. 2026), charge LFM2.5-1.2B-Instruct (760 Mo), le modèle des démos web de Liquid AI.
 */
interface Profile {
  id: string;
  name: string;
  base: string;
  graph: string;
  weights: string;
  /** Nom du fichier de poids tel que le graphe le désigne. */
  weightsName: string;
  /** Zones des poids lues DEUX fois par ONNX Runtime (embeddings liés) : leurs morceaux ne sont libérés qu'à la fin. */
  shared: readonly (readonly [number, number])[];
  /** Le plus gros bloc de poids : l'appareil doit pouvoir en faire un seul tampon. */
  biggest: number;
  /** Le gabarit de conversation de LFM3 ajoute un bloc de réflexion (ici vide) ; celui de LFM2.5 n'en a pas. */
  thinking: boolean;
  /** Jeton de fin de réponse (<|im_end|>). */
  stop: number;
  sizeLabel: string;
}

const LARGE: Profile = {
  id: 'lfm3-1.7b',
  name: 'LFM3-1.7B',
  base: 'https://huggingface.co/LiquidAI/LFM3-1.7B-ONNX/resolve/189271ef61b9e7fdd4a8b5b0891bcacad37700f8/',
  graph: 'onnx/model_q4f16.onnx',
  weights: 'onnx/model_q4f16.onnx_data',
  weightsName: 'model_q4f16.onnx_data',
  shared: [[1_120_786_432, 1_382_930_432]],
  biggest: 262_144_000,
  thinking: true,
  stop: 124900,
  sizeLabel: '1,4 Go'
};

const SMALL: Profile = {
  id: 'lfm2.5-1.2b',
  name: 'LFM2.5-1.2B',
  base: 'https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-ONNX/resolve/10f72e70abf67ac0fd7ebf15bc5854726891d864/',
  graph: 'onnx/model_q4f16.onnx',
  weights: 'onnx/model_q4f16.onnx_data',
  weightsName: 'model_q4f16.onnx_data',
  // Mesuré (325 lectures, aucune zone relue) : tous les morceaux sont libérés au fil du chargement.
  shared: [],
  biggest: 134_217_728,
  thinking: false,
  stop: 7,
  sizeLabel: '760 Mo'
};

const PROFILE_KEY = 'revise.assistantProfile';
/** Le modèle de cet appareil (on peut forcer `small` ou `large` dans le stockage de la page, pour les essais). */
export function activeProfile(): Profile {
  let forced: string | null = null;
  try {
    forced = window.localStorage.getItem(PROFILE_KEY);
  } catch {
    /* stockage indisponible */
  }
  if (forced === 'small') return SMALL;
  if (forced === 'large') return LARGE;
  return isAppleMobile() ? SMALL : LARGE;
}
/** Le cache de chaque modèle a son nom. Pas de préfixe « revise- » : le service worker supprime à chaque mise à jour les caches de ce nom. */
const cacheName = (): string => `model-${activeProfile().id}`;
export const modelSize = (): string => activeProfile().sizeLabel;
export const modelName = (): string => activeProfile().name;

/**
 * Un petit modèle dépasse la longueur demandée : on la fait respecter. Passé `soft` jetons, la réponse s'arrête à la fin de la phrase
 * en cours ; `hard` est la limite absolue. Un indice ou une réponse de cours : ≈ 110 mots ; l'explication d'une solution : ≈ 180 mots.
 */
export type Budget = { soft: number; hard: number };
export const BUDGETS: Record<'hint' | 'course' | 'solution' | 'step' | 'section', Budget> = {
  step: { soft: 110, hard: 190 },
  section: { soft: 230, hard: 330 },
  hint: { soft: 170, hard: 250 },
  course: { soft: 230, hard: 330 },
  solution: { soft: 280, hard: 380 }
};
/** Au-delà de 256 jetons d'un coup, WebGPU sature : le texte d'entrée est lu par morceaux. */
const PREFILL_CHUNK = 256;
/** Garde-fou : l'entrée (consigne + extraits + conversation) ne dépasse jamais ce nombre de jetons. */
const MAX_PROMPT_TOKENS = 6000;

export interface ChatTurn { role: 'user' | 'assistant'; content: string }
export interface LoadProgress { label: string; fraction: number }

/** WebGPU est indispensable : Chrome et Edge récents, Safari 26 (iPhone, iPad, Mac). Sinon l'assistante ne peut pas penser ici. */
export const canRunLocalModel = (): boolean => typeof navigator !== 'undefined' && 'gpu' in navigator;

/**
 * Fil d'Ariane du chargement : l'étape en cours est notée dans le stockage de la page. Si l'application se ferme sans prévenir
 * (mémoire), la visite suivante sait jusqu'où le chargement est allé (dernière étape affichée dans le panneau).
 */
const STEP_KEY = 'revise.assistantStep';
function trace(step: string): void {
  try {
    window.localStorage.setItem(STEP_KEY, `${new Date().toTimeString().slice(0, 8)} ${step}`);
  } catch {
    /* stockage indisponible */
  }
}
export const noteStep = trace;

/** « Une réponse est en cours » : si la page se ferme avant la fin (mémoire), la visite suivante le sait et affiche la dernière étape. */
const BUSY_KEY = 'revise.assistantBusy';
export function markBusy(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(BUSY_KEY, '1');
    else window.localStorage.removeItem(BUSY_KEY);
  } catch {
    /* stockage indisponible */
  }
}
export function wasBusy(): boolean {
  try {
    return window.localStorage.getItem(BUSY_KEY) !== null;
  } catch {
    return false;
  }
}

export function lastStep(): string {
  try {
    return window.localStorage.getItem(STEP_KEY) ?? '';
  } catch {
    return '';
  }
}

interface GpuAdapterLike {
  features: { has(name: string): boolean };
  limits: { maxBufferSize: number; maxStorageBufferBindingSize: number };
}
export interface DeviceReport { ok: boolean; problem?: string; detail: string }


/**
 * Ce que le navigateur sait faire avec ce modèle, vérifié AVANT de télécharger 1,4 Go : les calculs en demi-précision (shader-f16)
 * et la taille maximale d'un tampon. Sur un appareil qui ne les offre pas, le chargement échouerait ou fermerait l'application.
 */
export async function deviceReport(): Promise<DeviceReport> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<GpuAdapterLike | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!adapter) return { ok: false, problem: "Ce navigateur ne donne pas accès au calcul WebGPU de l'appareil.", detail: 'aucun adaptateur WebGPU' };
    const f16 = adapter.features.has('shader-f16');
    const { maxBufferSize, maxStorageBufferBindingSize } = adapter.limits;
    const mo = (n: number) => `${Math.round(n / 1048576)} Mo`;
    const detail = `WebGPU : calcul demi-précision ${f16 ? 'oui' : 'non'}, tampon max ${mo(maxBufferSize)}, liaison max ${mo(maxStorageBufferBindingSize)}`;
        if (!f16) return { ok: false, problem: "Ce navigateur ne sait pas faire les calculs en demi-précision dont mon modèle a besoin.", detail };
    if (maxBufferSize < activeProfile().biggest || maxStorageBufferBindingSize < activeProfile().biggest)
      return { ok: false, problem: `Ce navigateur limite la taille des blocs de calcul en dessous de ce que mon modèle demande (${Math.round(activeProfile().biggest / 1048576)} Mo).`, detail };
    return { ok: true, detail };
  } catch (e) {
    return { ok: false, problem: "Le test du calcul WebGPU a échoué.", detail: e instanceof Error ? e.message : 'erreur inconnue' };
  }
}

interface Engine {
  ort: typeof Ort;
  session: Ort.InferenceSession;
  tokenizer: Tokenizer;
  stop: number[];
  presentOf: Map<string, string>;
}

let engine: Promise<Engine> | null = null;
let loaded = false;
export const isModelLoaded = (): boolean => loaded;

// ─── téléchargement ─────────────────────────────────────────────────────────

/**
 * Le modèle n'existe jamais en un seul bloc de 1,4 Go : il vit en morceaux de 128 Mo. Le cache du navigateur refuse d'ailleurs une
 * entrée de plus de ≈ 700 Mo (« Unexpected internal error »), donc chaque morceau est une entrée (`?part=i`), et une entrée `?meta`
 * (taille, nombre de morceaux), écrite en dernier, sert de marque « complet ».
 */
const CHUNK = 128 * 1024 * 1024;

interface Parts { size: number; parts: (Uint8Array | null)[] }

async function readCached(cache: Cache, url: string): Promise<Parts | null> {
  const meta = await cache.match(`${url}?meta`);
  if (!meta) return null;
  const { size, parts: count } = (await meta.json()) as { size: number; parts: number };
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const part = await cache.match(`${url}?part=${i}`);
    if (!part) return null;
    const chunk = new Uint8Array(await part.arrayBuffer());
    parts.push(chunk);
    total += chunk.length;
  }
  return total === size ? { size, parts } : null;
}

/** Télécharge un fichier morceau par morceau, en rangeant chaque morceau dans le cache dès qu'il est complet (jamais de copie d'ensemble). */
async function download(url: string, cache: Cache | null, label: string, onProgress: (p: LoadProgress) => void): Promise<Parts> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Téléchargement impossible (${res.status}).`);
  const total = Number(res.headers.get('content-length')) || 0;
  const parts: Uint8Array[] = [];
  let cur = new Uint8Array(total ? Math.min(CHUNK, total) : CHUNK);
  let filled = 0;
  let got = 0;
  const flush = async (chunk: Uint8Array) => {
    parts.push(chunk);
    if (!cache) return;
    try {
      await cache.put(`${url}?part=${parts.length - 1}`, new Response(chunk as unknown as BodyInit));
    } catch {
      cache = null; // plus de place : le modèle sera retéléchargé la prochaine fois
    }
  };
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (let off = 0; off < value.length; ) {
      const n = Math.min(cur.length - filled, value.length - off);
      cur.set(value.subarray(off, off + n), filled);
      filled += n;
      off += n;
      if (filled === cur.length) {
        await flush(cur);
        const left = total ? total - got - off : CHUNK;
        cur = new Uint8Array(Math.max(1, Math.min(CHUNK, left || CHUNK)));
        filled = 0;
      }
    }
    got += value.length;
    onProgress({ label, fraction: total ? got / total : 0 });
    if (total && Math.floor((got * 10) / total) !== Math.floor(((got - value.length) * 10) / total)) trace(`téléchargement ${Math.floor((got * 100) / total)} %`);
  }
  trace('téléchargement terminé, écriture du cache');
  if (filled > 0) await flush(cur.subarray(0, filled));
  if (cache) await cache.put(`${url}?meta`, new Response(JSON.stringify({ size: got, parts: parts.length }))).catch(() => undefined);
  return { size: got, parts };
}

/** Un fichier du modèle, depuis le cache du navigateur s'il y est, sinon téléchargé (avec progression) puis gardé. */
async function fetchFile(path: string, label: string, onProgress: (p: LoadProgress) => void, url = activeProfile().base + path): Promise<Parts> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open(cacheName());
    const hit = await readCached(cache, url);
    if (hit) {
      onProgress({ label, fraction: 1 });
      return hit;
    }
  } catch {
    /* cache indisponible (navigation privée, stockage plein) : on télécharge sans le garder */
  }
  return download(url, cache, label, onProgress);
}

/**
 * ONNX Runtime lit les poids du modèle par morceaux (`subarray(début, fin)`) et les envoie à la carte graphique sans passer par sa propre
 * mémoire. On lui présente donc un faux « gros tableau » qui rend ces tranches et **libère chaque morceau de 128 Mo dès qu'il a été lu en
 * entier** : la mémoire occupée par les poids côté page diminue pendant que celle de la carte graphique augmente, au lieu de s'additionner
 * (1,4 Go + 1,4 Go suffisent à faire fermer l'application sur un iPad).
 */
/**
 * Les poids de l'entrée et de la sortie du modèle sont les mêmes (embeddings liés) : cette zone est lue DEUX fois, la première avant tout
 * le reste. Les morceaux qui la contiennent ne sont libérés qu'à la fin. Mesuré sur la révision épinglée ci-dessus : c'est la seule zone relue.
 */

function streamed(store: Parts, shared: Profile['shared']): Uint8Array {
  const seen = store.parts.map(() => 0);
  const stats = { reads: 0, straddles: 0, freed: 0 };
  const read = (begin: number, end: number): Uint8Array => {
    const first = Math.floor(begin / CHUNK);
    const last = Math.floor((end - 1) / CHUNK);
    stats.reads++;
    let out: Uint8Array;
    if (first === last) {
      const p = store.parts[first];
      if (!p) throw new Error('Morceau du modèle déjà libéré');
      out = p.subarray(begin - first * CHUNK, end - first * CHUNK);
    } else {
      stats.straddles++;
      out = new Uint8Array(end - begin);
      for (let i = first; i <= last; i++) {
        const p = store.parts[i];
        if (!p) throw new Error('Morceau du modèle déjà libéré');
        const from = Math.max(begin, i * CHUNK);
        const to = Math.min(end, i * CHUNK + p.length);
        out.set(p.subarray(from - i * CHUNK, to - i * CHUNK), from - begin);
      }
    }
    for (let i = first; i <= last; i++) {
      const p = store.parts[i];
      if (!p) continue;
      seen[i]! += Math.min(end, i * CHUNK + p.length) - Math.max(begin, i * CHUNK);
      const reread = shared.some(([from, to]) => i * CHUNK < to && i * CHUNK + p.length > from);
      if (!reread && seen[i]! >= p.length) {
        store.parts[i] = null;
        stats.freed++;
      }
    }
    return out;
  };
  console.debug('[assistante] poids du modèle', store.parts.length, 'morceaux', stats);
  return new Proxy(new Uint8Array(0), {
    get(target, prop) {
      if (prop === 'byteLength' || prop === 'length') return store.size;
      if (prop === 'subarray') return read;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

/** Le moteur WebAssembly d'ONNX Runtime (≈ 27 Mo) est livré en morceaux : un fichier unique dépasserait la limite de l'hébergeur. */
async function fetchRuntime(): Promise<{ mjs: string; wasm: Uint8Array }> {
  const manifest = (await (await fetch('/ort/manifest.json')).json()) as { mjs: string; parts: string[]; size: number };
  const wasm = new Uint8Array(manifest.size);
  let at = 0;
  for (const part of manifest.parts) {
    const res = await fetch(`/ort/${part}`);
    if (!res.ok) throw new Error('Le moteur de calcul est introuvable.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    wasm.set(bytes, at);
    at += bytes.length;
  }
  return { mjs: new URL(`/ort/${manifest.mjs}`, location.origin).href, wasm };
}

// ─── chargement ─────────────────────────────────────────────────────────────

async function build(onProgress: (p: LoadProgress) => void): Promise<Engine> {
  const profile = activeProfile();
  trace('démarrage');
  onProgress({ label: 'Préparation', fraction: 0 });
  const [ort, runtime] = await Promise.all([import('onnxruntime-web/webgpu'), fetchRuntime()]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { mjs: runtime.mjs };
  ort.env.wasm.wasmBinary = runtime.wasm;

  const [tokenizerJson, tokenizerConfig] = await Promise.all([
    fetch(profile.base + 'tokenizer.json').then((r) => r.json()),
    fetch(profile.base + 'tokenizer_config.json').then((r) => r.json())
  ]);
  trace('moteur de calcul et dictionnaire reçus');
  const { Tokenizer: Tok } = await import('@huggingface/tokenizers');
  const tokenizer = new Tok(tokenizerJson, tokenizerConfig);
  const graph = (await fetchFile(profile.graph, 'Modèle', onProgress)).parts[0]!;
  const weights = await fetchFile(profile.weights, 'Modèle', onProgress);

  trace('modèle reçu en mémoire, création de la session');
  onProgress({ label: 'Mise en route', fraction: 1 });
  // Les sorties restent sur la carte graphique : les états de cache (conv + attention) repartent tels quels au pas suivant.
  const session = await ort.InferenceSession.create(graph, {
    executionProviders: ['webgpu'],
    externalData: [{ path: profile.weightsName, data: streamed(weights, profile.shared) }],
    preferredOutputLocation: 'gpu-buffer'
  });
  weights.parts.fill(null);
  trace('session créée');
  const presentOf = new Map<string, string>();
  for (const name of session.inputNames) {
    if (name.startsWith('past_conv.')) presentOf.set(name, name.replace('past_conv.', 'present_conv.'));
    else if (name.startsWith('past_key_values.')) presentOf.set(name, name.replace('past_key_values.', 'present.'));
  }
  for (const out of presentOf.values()) if (!session.outputNames.includes(out)) throw new Error(`Sortie du modèle inattendue : ${out}`);

  trace('prêt');
  const stop = [...new Set([tokenizer.encode('<|im_end|>', { add_special_tokens: false }).ids[0]!, profile.stop])];
  loaded = true;
  return { ort, session, tokenizer, stop, presentOf };
}

/** Charge le modèle (une seule fois par visite). Les appels suivants rendent la même promesse. */
export function loadModel(onProgress: (p: LoadProgress) => void = () => {}): Promise<void> {
  if (!engine) {
    markLoading(true);
    engine = build(onProgress);
    engine.then(
      () => markLoading(false),
      () => {
        markLoading(false);
        engine = null;
      }
    );
  }
  return engine.then(() => undefined);
}

/**
 * Sur un appareil à la mémoire juste (iPad, iPhone), charger le modèle peut faire fermer l'application sans aucune erreur à attraper.
 * On note donc « chargement en cours » avant de commencer et on l'efface à la fin : si la marque est encore là à la visite suivante,
 * le dernier chargement a planté, et on ne le relance pas tout seul (sinon l'application se fermerait à chaque ouverture du panneau).
 */
const LOADING_KEY = 'revise.assistantLoading';
function markLoading(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(LOADING_KEY, String(Date.now()));
    else window.localStorage.removeItem(LOADING_KEY);
  } catch {
    /* stockage indisponible : pas de protection, c'est tout */
  }
}
export function crashedLastTime(): boolean {
  try {
    return window.localStorage.getItem(LOADING_KEY) !== null;
  } catch {
    return false;
  }
}
export const clearCrash = (): void => markLoading(false);

/** Supprime le modèle du cache du navigateur (1,4 Go) et la marque de plantage. */
export async function forgetModel(): Promise<void> {
  markLoading(false);
  try {
    await caches.delete(cacheName());
  } catch {
    /* rien à supprimer */
  }
}

/** iPhone ou iPad (y compris iPadOS, qui se présente comme un Mac) : mémoire de page limitée. */
export function isAppleMobile(): boolean {
  return typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
}

// ─── génération ─────────────────────────────────────────────────────────────

/** La consigne au format de LFM3 (ChatML), réflexion coupée : une explication à l'oral n'a pas à attendre un raisonnement caché. */
export function chatPrompt(system: string, messages: ChatTurn[], thinking = activeProfile().thinking): string {
  const think = thinking ? '<think></think>' : '';
  let out = '<|startoftext|>';
  if (system) out += `<|im_start|>system\n${system}<|im_end|>\n`;
  for (const m of messages) {
    out += m.role === 'user' ? `<|im_start|>user\n${m.content}<|im_end|>\n` : `<|im_start|>assistant\n${think}${m.content}<|im_end|>\n`;
  }
  return `${out}<|im_start|>assistant\n${think}`;
}

const i64 = (ort: typeof Ort, values: number[], dims: number[]): Ort.Tensor => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims);
/** Le masque d'attention (que des 1) : rempli d'un coup, sans fabriquer un grand entier par jeton de la conversation. */
const ones = (ort: typeof Ort, count: number): Ort.Tensor => new ort.Tensor('int64', new BigInt64Array(count).fill(1n), [1, count]);

// ─── compteur de vitesse ────────────────────────────────────────────────────

/** Ce que la dernière réponse a coûté : de quoi voir, sur chaque appareil, ce qui prend du temps (console du navigateur + ligne sous la réponse). */
export interface SpeedReport {
  model: string;
  /** Jetons de la consigne lus, et le temps que cela a pris. */
  promptTokens: number;
  prefillMs: number;
  /** Jetons écrits, et le temps d'écriture (du premier jeton à la fin). */
  tokens: number;
  decodeMs: number;
  /** Dans le temps d'écriture : attente de la carte graphique, choix du jeton, et le reste (affichage, voix, vérification). */
  gpuMs: number;
  pickMs: number;
  otherMs: number;
  /** Du clic sur « envoyer » au premier mot affiché (extraits du cours, réveil du modèle, lecture de la consigne, premier jeton). */
  firstWordMs: number | null;
}
const speed: { askedAt: number; firstWordMs: number | null; last: SpeedReport | null } = { askedAt: 0, firstWordMs: null, last: null };
/** À appeler quand la question part : le compteur du « premier mot » démarre. */
export function markAsked(): void {
  speed.askedAt = performance.now();
  speed.firstWordMs = null;
  speed.last = null;
}
/** À appeler au premier texte reçu de la réponse. */
export function markFirstWord(): void {
  if (speed.firstWordMs === null && speed.askedAt) speed.firstWordMs = performance.now() - speed.askedAt;
}
const sec = (ms: number): string => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0).replace('.', ',')} s`;
/** Une ligne lisible : « 31 jetons/s · premier mot en 2,4 s · consigne de 1 850 jetons lue en 1,9 s ». */
export function speedLine(): string {
  const r = speed.last;
  if (!r || r.tokens < 2) return '';
  const rate = r.tokens / (r.decodeMs / 1000);
  const parts = [`${Math.round(rate)} jetons/s`];
  if (speed.firstWordMs !== null) parts.push(`premier mot en ${sec(speed.firstWordMs)}`);
  parts.push(`consigne de ${r.promptTokens} jetons lue en ${sec(r.prefillMs)}`);
  return parts.join(' · ');
}
function reportSpeed(r: SpeedReport): void {
  speed.last = r;
  const ms = (v: number): string => `${v.toFixed(1)} ms`;
  const per = (v: number): string => ms(v / Math.max(1, r.tokens));
  console.info(
    `[assistante] vitesse (${r.model}) : ${(r.tokens / (r.decodeMs / 1000)).toFixed(1)} jetons/s` +
      (speed.firstWordMs !== null ? `, premier mot en ${sec(speed.firstWordMs)} après la question` : '') +
      ` — consigne ${r.promptTokens} jetons en ${sec(r.prefillMs)} (${Math.round(r.promptTokens / (r.prefillMs / 1000))} jetons/s)` +
      ` — par jeton écrit : carte graphique ${per(r.gpuMs)}, choix du jeton ${per(r.pickMs)}, reste ${per(r.otherMs)} (${r.tokens} jetons)`
  );
}

/** Écrit la réponse morceau par morceau. Annulable : le signal arrête la génération et libère la carte graphique. */
export async function* generate(system: string, messages: ChatTurn[], budget: Budget, signal?: AbortSignal, guard?: Guard): AsyncGenerator<string> {
  const { ort, session, tokenizer, stop, presentOf } = await (engine ?? Promise.reject(new Error("Le modèle n'est pas chargé.")));
  const prompt = tokenizer.encode(chatPrompt(system, messages), { add_special_tokens: false }).ids;
  if (prompt.length > MAX_PROMPT_TOKENS) throw new Error('La question et les extraits sont trop longs pour mon modèle : pose une question plus précise.');

  trace(`réponse : consigne de ${prompt.length} jetons`);
  let past: Record<string, Ort.Tensor> = {};
  for (const name of presentOf.keys()) {
    const dims = ((session.inputMetadata.find((m) => m.name === name) as unknown as { shape: readonly (number | string)[] }).shape).map((d) => (typeof d === 'number' ? d : /past/.test(d) ? 0 : 1));
    past[name] = new ort.Tensor('float16', new Uint16Array(dims.reduce((a, b) => a * b, 1)), dims);
  }
  const release = () => {
    for (const t of Object.values(past)) t.dispose();
    past = {};
  };

  let length = 0;
  const run = async (ids: number[]): Promise<ArrayBufferView> => {
    const out = await session.run({
      input_ids: i64(ort, ids, [1, ids.length]),
      attention_mask: ones(ort, length + ids.length),
      ...(session.inputNames.includes('position_ids') ? { position_ids: i64(ort, ids.map((_, i) => length + i), [1, ids.length]) } : {}),
      ...(session.inputNames.includes('logits_to_keep') ? { logits_to_keep: i64(ort, [1], [1]) } : {}),
      ...past
    });
    const next: Record<string, Ort.Tensor> = {};
    for (const [inName, outName] of presentOf) next[inName] = out[outName]!;
    for (const t of Object.values(past)) t.dispose();
    past = next;
    length += ids.length;
    const logits = out.logits!;
    const data = (await logits.getData()) as unknown as ArrayBufferView;
    logits.dispose();
    return data;
  };

  // Compteur de vitesse (voir SpeedReport) : lecture de la consigne, puis écriture jeton par jeton.
  const t0 = performance.now();
  let tDecode = 0;
  let gpuMs = 0;
  let pickMs = 0;
  let prefillMs = 0;
  const model = activeProfile().name;
  try {
    let logits: ArrayBufferView = new Float32Array(0);
    for (let i = 0; i < prompt.length; i += PREFILL_CHUNK) {
      if (signal?.aborted) return;
      logits = await run(prompt.slice(i, i + PREFILL_CHUNK));
    }
    tDecode = performance.now();
    prefillMs = tDecode - t0;
    trace('réponse : consigne lue, écriture');
    const seen = new Set(prompt);
    const generated: number[] = [];
    let said = '';
    // Avec un garde-fou, le texte n'est rendu que phrase par phrase, une fois la phrase vérifiée.
    let released = 0;
    let spoke = false;
    let blocked = false;
    let clean = '';
    const pass = function* (sentences: string[]): Generator<string> {
      for (const s of sentences) {
        if (!guard!.allows(s)) {
          blocked = true;
          return;
        }
        yield (spoke ? ' ' : '') + s;
        spoke = true;
      }
    };
    // La limite dure laisse finir un bloc de code ou une formule commencés (au plus EXTRA jetons de plus).
    for (let n = 0; (n < budget.hard || (n < budget.hard + EXTRA && inOpenBlock(clean))) && !signal?.aborted && !blocked; n++) {
      const tPick = performance.now();
      const id = pickToken(logits, seen);
      pickMs += performance.now() - tPick;
      if (stop.includes(id)) break;
      generated.push(id);
      seen.add(id);
      if (generated.length % 40 === 0) trace(`réponse : ${generated.length} jetons`);
      // Un caractère accentué ou un emoji peut tenir sur plusieurs jetons : on attend qu'il soit complet.
      const text = tokenizer.decode(generated, { skip_special_tokens: true });
      if (!text.endsWith('�')) {
        clean = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
        if (!guard) {
          if (clean.length > said.length) {
            yield clean.slice(said.length);
            said = clean;
          }
        } else {
          const { sentences, rest } = takeSentences(clean.slice(released));
          released = clean.length - rest.length;
          yield* pass(sentences);
        }
        if (n >= budget.soft && endsCleanly(clean)) break;
      }
      if (!blocked) {
        const tRun = performance.now();
        logits = await run([id]);
        gpuMs += performance.now() - tRun;
      }
    }
    if (guard && !signal?.aborted) {
      if (!blocked) yield* pass(takeSentences(`${clean.slice(released)}\n`).sentences);
      if (!spoke) yield guard.fallback;
    }
    if (tDecode) {
      const decodeMs = performance.now() - tDecode;
      if (generated.length >= 2 && !signal?.aborted)
        reportSpeed({ model, promptTokens: prompt.length, prefillMs, tokens: generated.length, decodeMs, gpuMs, pickMs, otherMs: Math.max(0, decodeMs - gpuMs - pickMs), firstWordMs: speed.firstWordMs });
    }
  } finally {
    release();
  }
}

/** Le modèle est-il déjà dans le cache du navigateur (téléchargé lors d'une visite précédente) ? */
export async function isModelCached(): Promise<boolean> {
  try {
    const profile = activeProfile();
    return !!(await (await caches.open(cacheName())).match(`${profile.base + profile.weights}?meta`));
  } catch {
    return false;
  }
}
