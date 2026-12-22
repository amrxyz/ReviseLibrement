/**
 * La voix de l'assistant, avec ce que tous les navigateurs savent faire sans rien installer :
 * la reconnaissance vocale (« je te parle ») et la synthèse vocale (« elle me répond »).
 */

import { isAppleMobile } from './localModel';
import { speakable, takeSentences } from './speechText';

export { speakable, takeSentences };

/* ───────────────────────── synthèse vocale ───────────────────────── */

/**
 * Pas de voix de synthèse sur iPhone et iPad : elle charge une voix de plusieurs centaines de Mo à côté du modèle, et la mémoire
 * manque (la page se fermait après la réponse). La réponse reste écrite ; le micro, lui, sert toujours à poser la question.
 */
let appleVoice = false;
/** Sur iPhone et iPad, la voix n'est permise que lorsque le modèle ne tourne pas sur l'appareil (voir remoteModel.ts). */
export const setAppleVoice = (allowed: boolean): void => {
  appleVoice = allowed;
};
export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && (appleVoice || !isAppleMobile());

let cachedVoice: SpeechSynthesisVoice | null = null;
/** La meilleure voix française disponible : fr-FR d'abord, voix « naturelles » ou réseau avant les voix de base. */
export function frenchVoice(): SpeechSynthesisVoice | null {
  if (!canSpeak()) return null;
  const voices = window.speechSynthesis.getVoices().filter((v) => /^fr/i.test(v.lang));
  if (!voices.length) return cachedVoice;
  const score = (v: SpeechSynthesisVoice) =>
    (/^fr[-_]FR$/i.test(v.lang) ? 4 : 0) + (/natural|neural|enhanced|premium|online|google|siri/i.test(v.name) ? 3 : 0) + (v.localService ? 0 : 1);
  cachedVoice = [...voices].sort((a, b) => score(b) - score(a))[0] ?? null;
  return cachedVoice;
}

/**
 * Lit des phrases les unes après les autres. `feed` reçoit le texte au fil de l'eau, `finish` annonce qu'il n'y en aura plus ;
 * `onIdle` se déclenche quand tout est dit.
 */
export class Speaker {
  private buffer = '';
  private pending = 0;
  private finished = true;
  private generation = 0;
  rate = 1;
  onStart: () => void = () => {};
  onIdle: () => void = () => {};

  /** À appeler dans un geste de l'utilisateur : iOS refuse de parler tant qu'aucun son n'a été lancé par un clic. */
  unlock(): void {
    if (!canSpeak()) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    window.speechSynthesis.speak(u);
  }

  begin(): void {
    this.stop();
    this.finished = false;
  }

  feed(chunk: string): void {
    if (!canSpeak()) return;
    this.buffer += chunk;
    const { sentences, rest } = takeSentences(this.buffer);
    this.buffer = rest;
    for (const s of sentences) this.say(s);
  }

  finish(): void {
    this.finished = true;
    if (this.buffer.trim()) this.say(this.buffer);
    this.buffer = '';
    this.settle();
  }

  stop(): void {
    this.generation++;
    this.buffer = '';
    this.pending = 0;
    this.finished = true;
    if (canSpeak()) window.speechSynthesis.cancel();
  }

  get busy(): boolean {
    return this.pending > 0;
  }

  private say(raw: string): void {
    const text = speakable(raw);
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    u.rate = this.rate;
    const v = frenchVoice();
    if (v) u.voice = v;
    const gen = this.generation;
    this.pending++;
    u.onstart = () => gen === this.generation && this.onStart();
    const done = () => {
      if (gen !== this.generation) return;
      this.pending = Math.max(0, this.pending - 1);
      this.settle();
    };
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  }

  private settle(): void {
    if (this.finished && this.pending === 0) this.onIdle();
  }
}

/* ───────────────────────── reconnaissance vocale ───────────────────────── */

interface RecognitionResultLike { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEventLike { resultIndex: number; results: ArrayLike<RecognitionResultLike> }
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const canListen = (): boolean => recognitionCtor() !== null;

export type ListenError = 'denied' | 'silence' | 'network' | 'unsupported' | 'other';

export interface Listener {
  stop(): void;
  abort(): void;
}

/** Les raisons d'échec, en mots que l'étudiant comprend. */
export const listenMessage: Record<ListenError, string> = {
  denied: "Le micro est bloqué. Autorise-le dans ton navigateur (icône à gauche de l'adresse), ou écris ta question.",
  silence: "Je n'ai rien entendu. Appuie sur le micro et parle.",
  network: "La reconnaissance vocale n'a pas pu joindre son service. Vérifie ta connexion, ou écris ta question.",
  unsupported: "Ce navigateur ne sait pas écouter. Écris ta question : je te répondrai quand même à voix haute.",
  other: "Je n'ai pas réussi à t'entendre. Réessaie, ou écris ta question."
};

/**
 * Écoute une question. `onText` reçoit la transcription au fil de l'eau ; `onDone` est appelé une fois, avec le texte final
 * (vide si rien n'a été compris) et, le cas échéant, la raison de l'échec.
 */
export function listen(onText: (text: string) => void, onDone: (text: string, error?: ListenError) => void): Listener | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = 'fr-FR';
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let text = '';
  let failure: ListenError | undefined;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    onDone(text.trim(), text.trim() ? undefined : failure ?? 'silence');
  };
  rec.onresult = (e) => {
    let out = '';
    for (let i = 0; i < e.results.length; i++) out += e.results[i]![0].transcript;
    text = out;
    onText(out);
  };
  rec.onerror = (e) => {
    failure = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'denied' : e.error === 'no-speech' || e.error === 'aborted' ? 'silence' : e.error === 'network' ? 'network' : 'other';
  };
  rec.onend = finish;
  try {
    rec.start();
  } catch {
    return null;
  }
  return { stop: () => rec.stop(), abort: () => { done = true; rec.abort(); } };
}
