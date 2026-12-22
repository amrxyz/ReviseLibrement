import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { api, type ExerciseFull, type SourceRef } from '../api';
import { useChapter, useSubjects } from '../hooks';
import { noNewNumbers } from '../answerGuard';
import { subjStyle } from '../lib';
import { BUDGETS, canRunLocalModel, clearCrash, crashedLastTime, deviceReport, forgetModel, generate, isAppleMobile, isModelCached, isModelLoaded, lastStep, loadModel, markAsked, markBusy, markFirstWord, modelName, noteStep, modelSize, speedLine, wasBusy, type DeviceReport } from '../localModel';
import { useAgent } from '../agent/AgentProvider';
import { useCurrentChapter } from '../agent/pageContext';
import { LessonWalk, type LessonData } from './LessonWalk';
import { parseIntent } from '../agent/intents.ts';
import { finishAnswer, formatAnswer } from '../answerFormat';
import { followUps, pageIdeas } from '../suggest';
import { askRelay } from '../relayClient';
import { deviceView, hostView, statusPace } from '../relayLink';
import { useRelayStatus } from '../useRelayStatus';
import { LinkIcon, linkDot, RelayLink } from './RelayLink';
import { startHost, type HostState } from '../relayHost';
import { generateRemote, getRemote, normalizeRemote, setRemote, takePairing, testRemote, BRIDGE_URL, providerLabel, type Remote } from '../remoteModel';
import { type ProviderKind } from '../remoteProvider';
import { BridgeAgents } from './BridgeAgents';
import { canListen, canSpeak, listen, listenMessage, setAppleVoice, Speaker, type Listener } from '../speech';
import { GuideWalk, type StepFocus } from './GuideWalk';
import { AgentOrb } from '../agent/AgentOrb';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { SourceChip, useSourcePanel } from './SourcePanel';

/**
 * L'assistante vocale : un bouton micro sur toutes les pages. On appuie, on pose sa question à voix haute, et une prof
 * répond à voix haute, d'après le contenu du site (fiches, exercices, QCM de toutes les matières) et la page où l'on se trouve.
 * Le navigateur transcrit la voix, lit la réponse, et fait tourner le modèle (LFM3-1.7B, localModel.ts) ;
 * le serveur ne fait que retrouver les extraits du cours (routes/assistant.ts).
 */

interface Source { kind: 'section' | 'exercise' | 'question'; id: string; chapterId: string; subjectId: string; title: string; chapter: string; src?: SourceRef }
interface Msg { role: 'user' | 'assistant'; content: string; sources?: Source[]; /** Question posée par l'agent lui-même (explication automatique de la leçon) : elle n'apparaît pas dans la conversation. */ hidden?: boolean; /** La limite de longueur a coupé la réponse : on propose « Continuer ». */ cut?: boolean; /** Le genre de consigne de cette réponse (indice, solution, cours…). */ mode?: string; /** Les questions proposées pour continuer (suggest.ts). */ follow?: string[]; /** La vitesse de cette réponse sur cet appareil (localModel.ts, compteur de vitesse). */ speed?: string }
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
interface Prepared { system: string; messages: { role: 'user' | 'assistant'; content: string }[]; sources: Source[]; mode: keyof typeof BUDGETS }
type Brain = { state: 'unknown' | 'absent' | 'crashed' | 'loading' | 'ready'; fraction: number; label: string };
interface Where { chapterId?: string; exerciseId?: string; subjectId?: string; label?: string }

const VOICE_KEY = 'revise.assistantVoice';
const NO_GPU = "Ce navigateur ne peut pas faire tourner mon modèle (il faut WebGPU). Essaie Chrome ou Edge sur ordinateur, ou Safari à jour sur iPhone et iPad.";

/** Ce que la page affichée désigne : l'assistante le sait sans qu'on le lui dise. */
function whereOf(pathname: string): Where {
  const p = pathname.split('/').filter(Boolean);
  if (!p[1]) return {};
  if (p[0] === 'exercices') return { exerciseId: p[1], label: 'cet exercice' };
  if (p[0] === 'chapitres') return { chapterId: p[1], label: 'cette fiche' };
  if (p[0] === 'matieres') return { subjectId: p[1], label: 'cette matière' };
  return {};
}

const EXAMPLES: Record<'exercise' | 'chapter' | 'any', string[]> = {
  exercise: ['Je bloque, par où commencer ?', 'Quelle méthode utiliser ici ?', 'Explique-moi le cours dont j’ai besoin'],
  chapter: ['Explique-moi cette fiche simplement', 'Quels sont les pièges à éviter ?', 'Donne-moi un exemple'],
  any: ['Fais-moi visiter l’application', 'Explique-moi le théorème de Pythagore', 'Comment accorder un participe passé ?', 'C’est quoi la loi d’Ohm ?']
};

const HOST_KEY = 'revise.assistantHost';
function readHostPreference(): boolean {
  try {
    return window.localStorage.getItem(HOST_KEY) === 'on';
  } catch {
    return false;
  }
}
function writeHostPreference(on: boolean): void {
  try {
    window.localStorage.setItem(HOST_KEY, on ? 'on' : 'off');
  } catch {
    /* préférence non retenue : elle vaut pour cette visite */
  }
}

function readVoicePreference(): boolean {
  try {
    return window.localStorage.getItem(VOICE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function VoiceAssistant() {
  const { pathname } = useLocation();
  const subjects = useSubjects();
  const pageChapter = useCurrentChapter();
  const where = useMemo(() => {
    const w = whereOf(pathname);
    return pageChapter && !w.chapterId && !w.exerciseId ? { ...w, chapterId: pageChapter, label: 'cette fiche' } : w;
  }, [pathname, pageChapter]);
  // La marche à suivre de l'exercice ouvert (guide pas à pas) : la même donnée que la page de l'exercice, partagée par le cache.
  const exercise = useQuery({ queryKey: ['exercise', where.exerciseId], enabled: !!where.exerciseId, queryFn: () => api.get<ExerciseFull>(`/exercises/${where.exerciseId}`), staleTime: 60_000 });
  const guide = exercise.data?.exercise.guide ?? [];
  // La leçon guidée d'une fiche de cours : la fiche et les QCM qui portent sur chacune de ses sections.
  const chapter = useChapter(where.chapterId);
  const lesson = useQuery({ queryKey: ['lesson', where.chapterId], enabled: !!where.chapterId, queryFn: () => api.get<LessonData>(`/chapters/${where.chapterId}/lesson`), staleTime: 5 * 60_000 });
  const [lessonSignal, setLessonSignal] = useState(0);

  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [live, setLive] = useState('');
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const [voiceOn, setVoiceOn] = useState(readVoicePreference);
  const [brain, setBrain] = useState<Brain>({ state: isModelLoaded() ? 'ready' : 'unknown', fraction: 0, label: '' });
  const supported = canRunLocalModel();
  // La page s'est fermée en pleine réponse la dernière fois : on garde la dernière étape pour l'afficher.
  const [interruptedAt] = useState(() => (wasBusy() ? lastStep() || 'inconnue' : ''));
  const [device, setDevice] = useState<DeviceReport | null>(null);
  // « Mon ordinateur » : le modèle tourne sur le PC de l'étudiant (remoteModel.ts), rien n'est chargé sur cet appareil.
  const [remote, setRemoteState] = useState<Remote | null>(getRemote);
  const [showRemote, setShowRemote] = useState(false);
  const [remoteInput, setRemoteInput] = useState(() => getRemote()?.url ?? '');
  const [remoteMsg, setRemoteMsg] = useState('');
  const [remoteBusy, setRemoteBusy] = useState(false);
  // Le fournisseur : « agent » = Claude Code / Antigravity (Gemini, Claude) sur ce PC via le pont (`npm run bridge`), « serveur » = une adresse HTTPS.
  const [remoteKind, setRemoteKind] = useState<ProviderKind>(() => getRemote()?.kind ?? 'agent');
  const [remoteToken, setRemoteToken] = useState(() => getRemote()?.token ?? '');
  const [remoteConsent, setRemoteConsent] = useState(() => getRemote()?.consent === true);
  const [remoteModelId, setRemoteModelId] = useState(() => getRemote()?.model ?? '');
  const [bridgeModels, setBridgeModels] = useState<{ id: string; name: string; free?: boolean }[]>([]);
  // Relais « mon ordinateur » : un onglet du site ouvert sur le PC du même compte fait tourner le modèle pour cet appareil (relayHost.ts).
  // Où vit l'assistante : ancrée sur le côté (écran large) ou en bulle ; et ses actions dans l'application (agent/).
  const agent = useAgent();
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1000px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1000px)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // Le PDF d'origine occupe déjà la colonne de droite : tant qu'il est ouvert, l'assistante redevient une bulle (ancrée, elle se mélangeait à lui).
  const sourceOpen = useSourcePanel().opened !== null;
  const docked = agent.layout === 'dock' && wide && !sourceOpen;
  const [hosting, setHosting] = useState(readHostPreference);
  const [hostState, setHostState] = useState<HostState>({ serving: false, handled: 0 });
  const [hostNote, setHostNote] = useState('');
  const canHost = supported && !isAppleMobile();
  /** Un appareil qui ne peut pas faire tourner le modèle lui-même (iPad, iPhone, navigateur sans WebGPU) : il s'en remet à l'ordinateur du compte. */
  const lightDevice = isAppleMobile() || !supported;
  // Des deux côtés, on prend des nouvelles du relais : l'appareil léger sait si l'ordinateur est là, l'ordinateur sait si un appareil l'attend.
  const deviceStatus = useRelayStatus('client', open && !remote && lightDevice && !hosting, (s) => statusPace('client', s));
  const hostStatus = useRelayStatus('host', open && canHost, (s) => statusPace('host', s, hosting));
  // La fenêtre de connexion (bouton de l'en-tête) se ferme d'un clic à côté ou d'Échap.
  const [linkOpen, setLinkOpen] = useState(false);
  const linkBox = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!linkOpen) return;
    const away = (e: MouseEvent | TouchEvent) => {
      if (linkBox.current && !linkBox.current.contains(e.target as Node)) setLinkOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLinkOpen(false);
      }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('touchstart', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('touchstart', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [linkOpen]);
  const viaPc = !remote && deviceStatus.hostOnline && !hosting && lightDevice;
  /** Le modèle ne tourne pas sur cet appareil : ni chargement, ni mémoire prise, et la voix est permise partout. */
  const offDevice = !!remote || viaPc;
  useEffect(() => {
    if (!hosting || !canHost || brain.state !== 'ready') return;
    return startHost((st) => {
      setHostState(st);
      if (st.replaced) {
        writeHostPreference(false);
        setHosting(false);
        setHostNote('Un autre onglet de ce compte sert maintenant tes appareils : je m’arrête ici.');
      }
    });
  }, [hosting, canHost, brain.state]);
  useEffect(() => {
    if (open && supported && !device) void deviceReport().then(setDevice);
  }, [open, supported, device]);

  // `npm run bridge` ouvre le site avec le jeton du pont dans le lien (après le #) : on le range ici, on efface le lien, et on ouvre le réglage de l'agent.
  useEffect(() => {
    const token = takePairing();
    if (!token) return;
    setRemoteToken(token);
    setRemoteKind('agent');
    setRemoteInput((v) => v || BRIDGE_URL);
    setShowRemote(true);
    setOpen(true);
  }, []);

  const speaker = useMemo(() => new Speaker(), []);
  // La voix est coupée sur iPhone et iPad parce qu'elle prend de la mémoire à côté du modèle ; sans modèle sur l'appareil, elle revient.
  setAppleVoice(offDevice);
  const canTalk = canSpeak();
  const listener = useRef<Listener | null>(null);
  const abort = useRef<AbortController | null>(null);
  const history = useRef<Msg[]>([]);
  const voiceRef = useRef(voiceOn);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  history.current = messages;
  voiceRef.current = voiceOn;

  useEffect(() => {
    speaker.onStart = () => {
      noteStep('voix : début de la lecture');
      setPhase((p) => (p === 'thinking' || p === 'speaking' ? 'speaking' : p));
    };
    speaker.onIdle = () => {
      noteStep('voix : fin de la lecture');
      markBusy(false);
      setPhase((p) => (p === 'speaking' || p === 'thinking' ? 'idle' : p));
    };
  }, [speaker]);

  const stopAll = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    listener.current?.abort();
    listener.current = null;
    speaker.stop();
  }, [speaker]);

  useEffect(() => () => stopAll(), [stopAll]);

  // La conversation suit la réponse qui s'écrit.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [messages, live]);

  /** Charge le modèle si besoin (une fois par visite) et suit le téléchargement dans le panneau. */
  const wake = useCallback(async () => {
    if (isModelLoaded()) return;
    if (!canRunLocalModel()) throw new Error(NO_GPU);
    setBrain({ state: 'loading', fraction: 0, label: 'Préparation' });
    try {
      await loadModel((p) => setBrain({ state: 'loading', fraction: p.fraction, label: p.label }));
    } catch (e) {
      console.error('[assistante]', e);
      setBrain({ state: 'absent', fraction: 0, label: '' });
      throw new Error(e instanceof Error && /out of memory|allocat|array buffer/i.test(e.message) ? "Cet appareil n'a pas assez de mémoire pour mon modèle. Essaie sur un ordinateur." : `Je n'arrive pas à me réveiller : ${e instanceof Error ? e.message : 'erreur inconnue'}`);
    }
    setBrain({ state: 'ready', fraction: 1, label: '' });
  }, []);

  /** Déjà téléchargé lors d'une visite précédente : on le réveille dès l'ouverture, sans rien redemander. */
  useEffect(() => {
    const serving = hosting && canHost;
    if (!(open || serving) || (offDevice && !serving) || brain.state !== 'unknown') return;
    if (!canRunLocalModel()) return void setBrain({ state: 'absent', fraction: 0, label: '' });
    // Le dernier chargement a fait fermer l'application : on ne le relance pas tout seul.
    if (crashedLastTime()) return void setBrain({ state: 'crashed', fraction: 0, label: '' });
    void isModelCached().then((cached) => {
      if (!cached) setBrain({ state: 'absent', fraction: 0, label: '' });
      else wake().catch((e) => setError(e instanceof Error ? e.message : 'Erreur.'));
    });
  }, [open, offDevice, hosting, canHost, brain.state, wake]);

  const ask = useCallback(
    async (question: string, focus?: StepFocus | { section: string }, opts?: { quiet?: boolean }) => {
      const q = question.trim();
      if (!q) return;
      // Une demande d'action (« ouvre le planning », « surligne les formules ») est exécutée par l'agent, sans le modèle (agent/intents.ts).
      const intent = focus ? null : parseIntent(q, { pathname, subjects: (subjects.data ?? []).map((x) => ({ id: x.id, name: x.name, code: x.code })) });
      if (intent) {
        stopAll();
        setError('');
        setLive('');
        setTyped('');
        const base: Msg[] = [...history.current, { role: 'user', content: q }];
        setMessages([...base, { role: 'assistant', content: intent.reply, sources: [] }]);
        const say = voiceRef.current && canSpeak();
        if (say) {
          setPhase('speaking');
          speaker.begin();
          speaker.feed(intent.reply);
          speaker.finish();
        } else setPhase('idle');
        const notes = await agent.run(intent.actions);
        if (notes.length) setMessages((all) => all.map((m, i) => (i === all.length - 1 ? { ...m, content: `${intent.reply}\n\n${notes.join(' ')}` } : m)));
        // Écran étroit : le panneau recouvre la page ; après une navigation on le replie pour qu'on voie où l'on est arrivé.
        if (!wide && intent.actions.some((a) => a.type === 'navigate' || a.type === 'highlight' || a.type === 'pointTo' || a.type === 'startTour')) setOpen(false);
        return;
      }
      if (!offDevice && !isModelLoaded() && (brain.state === 'absent' || brain.state === 'crashed')) {
        setError(supported ? 'Télécharge d’abord mon modèle avec le bouton ci-dessus.' : NO_GPU);
        return;
      }
      stopAll();
      setError('');
      setLive('');
      setTyped('');
      const next: Msg[] = [...history.current, { role: 'user', content: q, ...(opts?.quiet ? { hidden: true } : {}) }];
      setMessages([...next, { role: 'assistant', content: '', sources: [] }]);
      setPhase('thinking');
      markBusy(true);
      noteStep('question posée');
      markAsked();
      const ctrl = new AbortController();
      abort.current = ctrl;
      const speak = voiceRef.current && canSpeak();
      if (speak) speaker.begin();
      try {
        const patch = (fn: (m: Msg) => Msg) => setMessages((all) => all.map((m, i) => (i === all.length - 1 ? fn(m) : m)));
        let stream: AsyncIterable<string>;
        if (viaPc) {
          // Le serveur prépare la consigne et la fait traiter par l'ordinateur du compte, puis renvoie la réponse au fil de l'eau.
          noteStep('relais : question envoyée à l’ordinateur');
          stream = (async function* () {
            const body = { messages: next.slice(-8).map(({ role, content }) => ({ role, content })), context: { chapterId: where.chapterId, exerciseId: where.exerciseId, subjectId: where.subjectId, focus } };
            for await (const ev of askRelay(body, ctrl.signal)) {
              if (ev.type === 'sources') patch((m) => ({ ...m, sources: ev.sources }));
              else if (ev.type === 'delta') yield ev.text;
              else if (ev.type === 'error') throw new Error(ev.message);
            }
          })();
        } else {
          // Le serveur retrouve les extraits du cours pendant que le modèle se réveille.
          const [prep] = await Promise.all([
            api.post<Prepared>('/assistant/prepare', {
              messages: next.slice(-8).map(({ role, content }) => ({ role, content })),
              context: { chapterId: where.chapterId, exerciseId: where.exerciseId, subjectId: where.subjectId, focus }
            }),
            remote ? Promise.resolve() : wake()
          ]);
          if (ctrl.signal.aborted) return;
          noteStep('extraits du cours reçus');
          patch((m) => ({ ...m, sources: prep.sources, mode: prep.mode }));
          // En mode indice, la solution n'est pas dans la consigne : un chiffre qui n'y figure pas est un calcul du modèle (voir answerGuard.ts).
          const guard = prep.mode === 'hint' || prep.mode === 'step' ? noNewNumbers([prep.system, ...prep.messages.map((m) => m.content)].join(' ')) : undefined;
          stream = remote ? generateRemote(remote, prep.system, prep.messages, BUDGETS[prep.mode], ctrl.signal, guard) : generate(prep.system, prep.messages, BUDGETS[prep.mode], ctrl.signal, guard);
        }
        for await (const text of stream) {
          markFirstWord();
          patch((m) => ({ ...m, content: m.content + text }));
          if (speak) speaker.feed(text);
        }
        if (ctrl.signal.aborted) return;
        // La limite de longueur a pu couper la réponse : on revient à une fin propre et on propose « Continuer ».
        patch((m) => {
          const end = finishAnswer(m.content);
          const content = end.cut ? end.text : m.content;
          // Des questions pour continuer, d'après ce que la réponse contient et tout ce qui a été abordé depuis le début.
          const topics = [...history.current.flatMap((x) => (x.role === 'assistant' ? (x.sources ?? []).map((s) => s.title) : [])), ...(m.sources ?? []).map((s) => s.title)];
          const follow = followUps({ mode: m.mode, answer: content, asked: next.filter((x) => x.role === 'user').map((x) => x.content), topics, page: where.exerciseId ? 'exercise' : where.chapterId ? 'chapter' : 'other' });
          // Seul le modèle de cet appareil a un compteur : avec « Mon ordinateur » ou le relais, la ligne est vide.
          const speed = remote || viaPc ? '' : speedLine();
          return { ...m, content, ...(end.cut ? { cut: true } : {}), ...(speed ? { speed } : {}), follow };
        });
        noteStep('réponse écrite en entier');
        if (speak) speaker.finish();
        else {
          markBusy(false);
          setPhase('idle');
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        speaker.stop();
        markBusy(false);
        setMessages((all) => (all.length && !all[all.length - 1]!.content ? all.slice(0, -1) : all));
        setError(e instanceof Error ? e.message : "L'assistante ne répond pas pour l'instant.");
        setPhase('idle');
      }
    },
    [speaker, stopAll, where, wake, brain.state, supported, remote, viaPc, offDevice, agent, pathname, subjects.data, wide]
  );

  const startListening = useCallback(() => {
    speaker.stop();
    speaker.unlock();
    setError('');
    setLive('');
    if (!canListen()) {
      setError(listenMessage.unsupported);
      input.current?.focus();
      return;
    }
    const l = listen(setLive, (text, err) => {
      listener.current = null;
      setLive('');
      if (text) void ask(text);
      else {
        setPhase('idle');
        setError(listenMessage[err ?? 'silence']);
      }
    });
    if (!l) {
      setError(listenMessage.other);
      return;
    }
    listener.current = l;
    setPhase('listening');
  }, [ask, speaker, brain.state, supported, offDevice]);

  /** Le bouton principal : parler, envoyer, annuler ou couper la voix, selon ce que fait l'assistante. */
  const onMic = () => {
    if (phase === 'listening') listener.current?.stop();
    else if (phase === 'thinking') {
      stopAll();
      setMessages((all) => (all.length && !all[all.length - 1]!.content ? all.slice(0, -1) : all));
      setPhase('idle');
    } else startListening();
  };

  const toggle = () => {
    if (open) {
      stopAll();
      setPhase('idle');
      setOpen(false);
    } else {
      setOpen(true);
      // La première fois, le modèle n'est peut-être pas encore là : on laisse d'abord le panneau l'expliquer.
      if (isModelLoaded()) startListening();
    }
  };

  // Ancrée, l'assistante réserve sa colonne : la page se serre (agent.css).
  useEffect(() => {
    document.body.classList.toggle('has-agent-dock', open && docked);
    return () => document.body.classList.remove('has-agent-dock');
  }, [open, docked]);

  const close = useCallback(() => {
    stopAll();
    setPhase('idle');
    setOpen(false);
  }, [stopAll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  // « Apprends-moi ce cours » (commande de l'agent) : on ouvre le panneau et la leçon démarre.
  useEffect(() => {
    const onLesson = () => {
      setOpen(true);
      setLessonSignal((n) => n + 1);
    };
    window.addEventListener('agent:lesson', onLesson);
    return () => window.removeEventListener('agent:lesson', onLesson);
  }, []);

  // Le bouton « Oui » d'un conseil de l'agent (agent/AdviceHost.tsx) : on ouvre le panneau et on pose la question, avec l'étape en cours.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; focus?: StepFocus }>).detail;
      setOpen(true);
      void ask(d.text, d.focus);
    };
    window.addEventListener('agent:ask', onAsk);
    return () => window.removeEventListener('agent:ask', onAsk);
  }, [ask]);

  // L'assistante est ouverte : les conseils qui attendaient n'ont plus lieu d'être.
  useEffect(() => {
    document.body.classList.toggle('va-open', open);
    if (open) window.dispatchEvent(new Event('agent:opened'));
    return () => document.body.classList.remove('va-open');
  }, [open]);

  useEffect(() => {
    const onClose = () => close();
    window.addEventListener('agent:close', onClose);
    return () => window.removeEventListener('agent:close', onClose);
  }, [close]);

  const setVoice = (on: boolean) => {
    setVoiceOn(on);
    try {
      window.localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
    } catch {
      /* préférence non retenue : elle vaut pour cette visite */
    }
    if (!on) {
      speaker.stop();
      setPhase((p) => (p === 'speaking' ? 'idle' : p));
    }
  };

  const reread = (text: string) => {
    if (!canTalk) return;
    stopAll();
    speaker.unlock();
    setPhase('speaking');
    speaker.begin();
    speaker.feed(text);
    speaker.finish();
  };

  const toggleHost = (on: boolean) => {
    writeHostPreference(on);
    setHosting(on);
    setHostNote('');
    setHostState({ serving: false, handled: 0 });
    if (on && !isModelLoaded() && brain.state !== 'loading') {
      void isModelCached().then((cached) => {
        if (cached) wake().catch((e) => setError(e instanceof Error ? e.message : 'Erreur.'));
        else setBrain({ state: 'absent', fraction: 0, label: '' });
      });
    }
  };

  const saveRemote = async (e: FormEvent) => {
    e.preventDefault();
    const agent = remoteKind === 'agent';
    const url = normalizeRemote(agent ? remoteInput.trim() || BRIDGE_URL : remoteInput);
    if (!url) {
      setRemoteMsg('Adresse invalide : elle doit commencer par https:// (par exemple https://mon-pc.xxxx.ts.net).');
      return;
    }
    if (agent && !remoteConsent) {
      setRemoteMsg('Coche d’abord la case : sans ton accord, rien n’est envoyé au fournisseur.');
      return;
    }
    if (agent && !remoteToken.trim()) {
      setRemoteMsg('Lance `npm run bridge` sur ton PC : il ouvre ce site déjà relié (ou colle son jeton dans « Adresse et jeton du pont »).');
      return;
    }
    setRemoteBusy(true);
    setRemoteMsg('');
    const result = await testRemote(url, agent ? remoteToken.trim() : undefined);
    setRemoteBusy(false);
    if (!result.ok) {
      setRemoteMsg(result.message);
      return;
    }
    if (agent) {
      setBridgeModels(result.models);
      if (!result.models.length) {
        setRemoteMsg('Le pont répond, mais aucun agent n’est utilisable : installe-en un ou connecte-le avec les boutons ci-dessus.');
        return;
      }
    }
    const model = agent ? (result.models.some((m) => m.id === remoteModelId) ? remoteModelId : (result.models.find((m) => m.id === 'claude:sonnet') ?? result.models[0]!).id) : result.model;
    const next: Remote = { url, model, kind: remoteKind, ...(agent ? { token: remoteToken.trim(), consent: true } : {}) };
    setRemote(next);
    setRemoteState(next);
    setRemoteInput(url);
    setRemoteModelId(model);
    setRemoteMsg(agent ? `Connecté : c’est maintenant ${providerLabel(next, Object.fromEntries(result.models.map((m) => [m.id, m.name])))} qui me fait parler.` : `Connecté à ton ordinateur (modèle : ${result.model}).`);
    setError('');
    setShowRemote(false);
  };

  const disableRemote = () => {
    setRemote(null);
    setRemoteState(null);
    setRemoteConsent(false);
    setRemoteMsg('');
    setShowRemote(false);
    setBrain({ state: isModelLoaded() ? 'ready' : 'unknown', fraction: 0, label: '' });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    speaker.unlock();
    void ask(typed);
  };

  /** La couleur de la matière dont parle la réponse (celle de sa première source) : les étapes d'une méthode la prennent. */
  const subjectStyle = (subjectId?: string) => {
    const color = subjectId ? subjects.data?.find((s) => s.id === subjectId)?.color : undefined;
    return color ? subjStyle(color) : undefined;
  };

  const codeOf = (subjectId: string) => subjects.data?.find((s) => s.id === subjectId)?.code ?? subjectId.toUpperCase().slice(0, 3);

  /** La connexion entre l'ordinateur et les autres appareils du compte : sur iPad ou iPhone, où en est la recherche de l'ordinateur ; sur ordinateur, l'interrupteur et les appareils qui attendent. */
  const link =
    lightDevice && !remote
      ? { view: deviceView({ status: deviceStatus }), title: 'Mon ordinateur', names: { computer: 'Ton ordinateur', device: 'Cet appareil' }, about: 'Ton ordinateur fait tourner le modèle pour toi. La connexion passe par internet, via le site : pas besoin d’être sur le même Wi‑Fi.', toggle: undefined }
      : canHost
        ? {
            view: hostView({ hosting, modelReady: brain.state === 'ready', modelLoading: brain.state === 'loading', replaced: !hosting && !!hostState.replaced, status: hostStatus }),
            title: 'Servir mes appareils',
            names: { computer: 'Cet ordinateur', device: 'iPad · iPhone' },
            about: 'Cet ordinateur fait tourner le modèle pour tes autres appareils (même compte) : laisse cet onglet ouvert. La connexion passe par internet, via le site : pas besoin d’être sur le même Wi‑Fi.',
            toggle: { on: hosting, onChange: toggleHost }
          }
        : null;
  const examples = where.exerciseId ? EXAMPLES.exercise : where.chapterId ? EXAMPLES.chapter : EXAMPLES.any;
  const micLabel = { idle: 'Parler', listening: 'J’écoute… appuie pour envoyer', thinking: 'Je réfléchis… appuie pour annuler', speaking: 'Je te réponds… appuie pour parler' }[phase];

  return (
    <>
      <button type="button" className={`va-fab va-fab--${phase}${open ? ' is-open' : ''}`} onClick={toggle} aria-label={open ? "Fermer l'assistante vocale" : "Parler à l'assistante vocale"} aria-expanded={open}>
        {open ? <Icon name="x" /> : <AgentOrb state={phase} size={34} />}
      </button>
      {!open && phase !== 'idle' && <span className="va-fab__state" role="status">{{ listening: 'Je t’écoute…', thinking: 'Je réfléchis…', speaking: 'Je te réponds…' }[phase]}</span>}

      {open && (
        <section className={`va-panel${docked ? ' va-panel--dock' : ''}`} role="dialog" aria-label="Assistante vocale">
          <header className="va-head">
            <span className={`va-head__orb va-head__orb--${phase}`}><AgentOrb state={phase} size={34} /></span>
            <div className="va-head__title">
              <strong>Ta prof</strong>
              <span className="muted">{where.label ? `Je vois ${where.label}` : 'Pose-moi une question sur tes cours'}</span>
            </div>
            {/* La connexion à l'ordinateur : un bouton, une fenêtre qui s'ouvre dessous seulement quand on la demande */}
            {link && (
              <div className="va-link" ref={linkBox}>
                <button type="button" className="btn btn--quiet btn--sm va-linkbtn" onClick={() => setLinkOpen((v) => !v)} aria-expanded={linkOpen} aria-label={`Connexion à ton ordinateur : ${link.view.summary}`} title="Connexion à ton ordinateur">
                  <LinkIcon />
                  <i className={`va-linkbtn__dot va-linkbtn__dot--${linkDot(link.view)}`} aria-hidden="true" />
                </button>
                {linkOpen && (
                  <div className="va-link__pop" role="dialog" aria-label="Connexion à ton ordinateur">
                    <RelayLink view={link.view} title={link.title} names={link.names} about={link.about} toggle={link.toggle} />
                    {hostNote && <p className="muted va-brain__detail">{hostNote}</p>}
                  </div>
                )}
              </div>
            )}
            {wide && !sourceOpen && (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => agent.setLayout(docked ? 'float' : 'dock')} aria-pressed={docked} title={docked ? 'Détacher en bulle flottante' : 'Ancrer sur le côté de la page'} aria-label={docked ? 'Détacher en bulle flottante' : 'Ancrer sur le côté de la page'}>
                <Icon name="panel" />
              </button>
            )}
            {canTalk && (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => setVoice(!voiceOn)} aria-pressed={voiceOn} title={voiceOn ? 'Couper la voix' : 'Activer la voix'}>
                <Icon name={voiceOn ? 'volume' : 'volumeOff'} />
              </button>
            )}
            {messages.length > 0 && (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => { stopAll(); setMessages([]); setPhase('idle'); setError(''); }}>
                Nouvelle
              </button>
            )}
            <button type="button" className="btn btn--quiet btn--sm" onClick={close} aria-label="Fermer">
              <Icon name="x" />
            </button>
          </header>

          <div className="va-log" ref={log} aria-live="polite">
            {showRemote && (
              <form className="va-brain va-remote" onSubmit={saveRemote}>
                <p>
                  <strong>Qui me fait parler ?</strong> Par défaut, mon modèle tourne sur cet appareil. Tu peux le remplacer par un agent plus puissant : il reçoit les mêmes extraits de cours, ta page et ton exercice.
                </p>
                <div className="va-remote__tabs" role="radiogroup" aria-label="Fournisseur">
                  <label><input type="radio" name="provider" checked={remoteKind === 'agent'} onChange={() => { setRemoteKind('agent'); setRemoteMsg(''); }} /> Un agent de mon PC (Claude, Gemini, opencode…)</label>
                  <label><input type="radio" name="provider" checked={remoteKind === 'server'} onChange={() => { setRemoteKind('server'); setRemoteMsg(''); }} /> Un serveur par adresse</label>
                </div>
                {remoteKind === 'agent' ? (
                  <>
                    <BridgeAgents url={normalizeRemote(remoteInput.trim() || BRIDGE_URL) ?? BRIDGE_URL} token={remoteToken} modelId={remoteModelId} onModel={setRemoteModelId} onModels={setBridgeModels} />
                    <details className="va-remote__help">
                      <summary>Adresse et jeton du pont</summary>
                      <input value={remoteInput} onChange={(e) => setRemoteInput(e.target.value)} placeholder={BRIDGE_URL} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Adresse du pont" />
                      <input type="password" value={remoteToken} onChange={(e) => setRemoteToken(e.target.value)} placeholder="Jeton affiché par le pont" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Jeton du pont" />
                    </details>
                    <label className="va-remote__consent">
                      <input type="checkbox" checked={remoteConsent} onChange={(e) => setRemoteConsent(e.target.checked)} />
                      <span>J’accepte que mes questions et les extraits de cours soient envoyés à l’agent choisi et à son fournisseur (Anthropic, Google, OpenAI ou les modèles d’opencode). Sans cette case, rien ne part.</span>
                    </label>
                  </>
                ) : (
                  <>
                    <p>Colle ici l’adresse HTTPS d’un serveur de modèle sur <strong>ton ordinateur</strong> : rien n’est utilisé sur cet appareil, et ton PC peut faire tourner un modèle plus gros.</p>
                    <input value={remoteInput} onChange={(e) => setRemoteInput(e.target.value)} placeholder="https://mon-pc.xxxx.ts.net" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Adresse de mon ordinateur" />
                  </>
                )}
                <div className="va-brain__actions">
                  <button type="submit" className="btn btn--sm" disabled={remoteBusy || (remoteKind === 'server' && !remoteInput.trim()) || (remoteKind === 'agent' && !remoteModelId)}>
                    {remoteBusy ? 'Test en cours…' : remoteKind === 'agent' ? 'Activer cet agent' : 'Tester et enregistrer'}
                  </button>
                  {remote && (
                    <button type="button" className="btn btn--quiet btn--sm" onClick={disableRemote}>
                      Revenir au modèle de l’appareil
                    </button>
                  )}
                </div>
                {remoteMsg && <p className="muted va-brain__detail" role="status">{remoteMsg}</p>}
                <details className="va-remote__help">
                  <summary>{remoteKind === 'agent' ? 'Comment ça marche ?' : 'Comment préparer mon ordinateur ?'}</summary>
                  {remoteKind === 'agent' ? (
                    <ol>
                      <li>Dans le dossier du projet, sur ton PC : <code>npm run bridge</code>. Il ouvre ce site déjà relié à lui (adresse <code>{BRIDGE_URL}</code>, jeton dans le lien) : garde ce terminal ouvert.</li>
                      <li>Ici apparaissent tes agents : <strong>Installer</strong> en télécharge un, <strong>Me connecter</strong> ouvre son terminal de connexion. Aucune clé d’API n’est enregistrée.</li>
                      <li>Le pont n’écoute que sur ce PC, refuse toute autre page web et lance les agents sans aucun outil.</li>
                    </ol>
                  ) : (
                    <ol>
                      <li>Installe Tailscale sur ton ordinateur et sur cet appareil, avec le même compte (et active HTTPS dans la console Tailscale).</li>
                      <li>Sur l’ordinateur, lance un serveur de modèle, par exemple <code>llama-server -m modele.gguf --port 8090 --jinja</code>.</li>
                      <li>Puis <code>tailscale serve --bg 8090</code> : la commande affiche l’adresse https://….ts.net à coller ici.</li>
                    </ol>
                  )}
                </details>
              </form>
            )}
            {interruptedAt && messages.length === 0 && (
              <p className="va-brain" role="status">
                La dernière fois, l’application s’est fermée pendant ma réponse. Dernière étape atteinte : <strong>{interruptedAt}</strong>
              </p>
            )}
            {!offDevice && !supported && <p className="va-brain" role="status">{NO_GPU}</p>}
            {!offDevice && supported && brain.state === 'absent' && (
              <div className="va-brain" role="status">
                <p>
                  Pour t’expliquer tes cours, je tourne <strong>sur ton appareil</strong> : rien n’est envoyé à un service d’IA. Je dois d’abord télécharger mon modèle
                  ({modelName()}, {modelSize()}, une seule fois : mieux vaut le Wi-Fi).
                </p>
                {isAppleMobile() && <p className="muted">Sur iPhone et iPad, j’utilise une version plus légère de mon modèle. Si l’application se ferme pendant le chargement, mieux vaut m’utiliser sur un ordinateur.</p>}
                {device && !device.ok && <p className="va-error">{device.problem} Je ne télécharge rien sur cet appareil.</p>}
                <button type="button" className="btn btn--sm" disabled={!device || !device.ok} onClick={() => { speaker.unlock(); wake().catch((e) => setError(e instanceof Error ? e.message : 'Erreur.')); }}>
                  Télécharger et démarrer
                </button>
                {(isAppleMobile() || !supported) && <p className="muted">Le plus simple : ouvre ce site sur ton ordinateur, avec le même compte, et active « Servir mon iPad et mon iPhone » : j’utiliserai son modèle, sans rien télécharger ici.</p>}
                <button type="button" className="btn btn--quiet btn--sm" onClick={() => setShowRemote(true)}>Utiliser mon ordinateur par son adresse</button>
                {device && <p className="muted va-brain__detail">{device.detail}</p>}
              </div>
            )}
            {!offDevice && supported && brain.state === 'crashed' && (
              <div className="va-brain" role="status">
                <p>
                  La dernière fois, le chargement de mon modèle a fait fermer l’application : cet appareil manque sans doute de mémoire. Je ne le relance pas tout seul.
                </p>
                <p className="muted va-brain__detail">
                  Dernière étape atteinte : {lastStep() || 'inconnue'}
                  {device ? ` — ${device.detail}` : ''}
                </p>
                <div className="va-brain__actions">
                  <button type="button" className="btn btn--sm" onClick={() => { clearCrash(); setBrain({ state: 'unknown', fraction: 0, label: '' }); }}>
                    Réessayer
                  </button>
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => { void forgetModel().then(() => setBrain({ state: 'absent', fraction: 0, label: '' })); }}>
                    Supprimer le modèle ({modelSize()})
                  </button>
                </div>
              </div>
            )}
            {!offDevice && brain.state === 'loading' && (
              <div className="va-brain" role="status">
                <p>Je me réveille… {brain.label.toLowerCase()}{brain.fraction > 0 && brain.fraction < 1 ? ` ${Math.round(brain.fraction * 100)} %` : ''}</p>
                <progress value={brain.fraction || undefined} max={1} />
              </div>
            )}
            {chapter.data && where.chapterId && (
              <LessonWalk chapter={chapter.data.chapter} lesson={lesson.data} busy={phase === 'thinking' || phase === 'speaking'} startSignal={lessonSignal} autoExplain={offDevice || brain.state === 'ready' || isModelLoaded()} onExplain={(sectionId, q, auto) => void ask(q, { section: sectionId }, { quiet: !!auto })} />
            )}
            {guide.length > 0 && where.exerciseId && (
              <GuideWalk guide={guide} exerciseId={where.exerciseId} subjectId={exercise.data?.exercise.subjectId} code={subjects.data?.find((s) => s.id === exercise.data?.exercise.subjectId)?.code} busy={phase === 'thinking' || phase === 'speaking'} onExplain={(f) => void ask(f.reveal ? 'Explique-moi ce point de contrôle' : 'Explique-moi cette étape', f)} />
            )}
            {messages.length === 0 && (
              <div className="va-empty">
                <p>Appuie sur le micro et pose ta question à voix haute. Je m’appuie sur tes fiches, tes exercices et tes QCM.</p>
                <div className="va-examples">
                  {examples.map((x) => (
                    <button key={x} type="button" className="va-example" onClick={() => { speaker.unlock(); void ask(x); }}>{x}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) =>
              m.role === 'user' ? (
                m.hidden ? null : <p key={i} className="va-msg va-msg--user">{m.content}</p>
              ) : (
                <div key={i} className="va-msg va-msg--bot subj" style={subjectStyle(m.sources?.[0]?.subjectId)}>
                  {m.content ? <Markdown>{formatAnswer(m.content)}</Markdown> : <span className="va-dots" aria-label="Je réfléchis"><i /><i /><i /></span>}
                  {m.content && phase !== 'thinking' && canTalk && i === messages.length - 1 && (
                    <button type="button" className="va-reread" onClick={() => reread(m.content)}><Icon name="volume" /> Réécouter</button>
                  )}
                  {m.cut && phase === 'idle' && i === messages.length - 1 && (
                    <button type="button" className="btn btn--quiet btn--sm va-continue" onClick={() => void ask('Continue, s’il te plaît.')}>Continuer la réponse</button>
                  )}
                  {m.speed && <p className="va-speed muted" title="Vitesse du modèle sur cet appareil">⚡ {m.speed}</p>}
                  {!!m.sources?.length && m.content && (
                    <div className="va-sources">
                      {m.sources.map((s) => (
                        <span key={s.id} className="va-source">
                          <Link to={s.kind === 'exercise' ? `/exercices/${s.id}` : `/chapitres/${s.chapterId}`} onClick={() => { if (window.matchMedia('(max-width: 999px)').matches) close(); }} title={s.chapter}>
                            {s.title}
                          </Link>
                          {s.src && <SourceChip subjectId={s.subjectId} code={codeOf(s.subjectId)} src={s.src} />}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.content && phase === 'idle' && i === messages.length - 1 && !messages[i - 1]?.hidden && (
                    <div className="va-follow">
                      <span className="va-follow__label">Pour continuer</span>
                      {(m.follow?.length ? m.follow : pageIdeas(where.exerciseId ? 'exercise' : where.chapterId ? 'chapter' : 'other', messages.filter((x) => x.role === 'user').map((x) => x.content))).map((x) => (
                        <button key={x} type="button" className="va-example" onClick={() => { speaker.unlock(); void ask(x); }}>{x}</button>
                      ))}
                    </div>
                  )}
                </div>
              )
            )}
            {live && <p className="va-msg va-msg--user va-msg--live">{live}…</p>}
            {error && <p className="va-error" role="alert">{error}</p>}
          </div>

          <footer className="va-foot">
            <button type="button" className={`va-mic va-mic--${phase}`} onClick={onMic}>
              <span className="va-mic__icon"><Icon name={phase === 'thinking' ? 'x' : phase === 'listening' ? 'send' : 'mic'} /></span>
              <span>{micLabel}</span>
            </button>
            {/* Fournisseur : le modèle de l'appareil par défaut, ou un agent (Claude, Gemini) via le pont du PC, ou un serveur par adresse. */}
            <button type="button" className="btn btn--quiet btn--sm va-remote__toggle" onClick={() => setShowRemote((v) => !v)} aria-expanded={showRemote}>
              {remote ? `Je réfléchis avec ${providerLabel(remote, Object.fromEntries(bridgeModels.map((m) => [m.id, m.name])))} · Changer` : 'Choisir qui me fait parler (Claude, Gemini, opencode…)'}
            </button>
            <form className="va-type" onSubmit={onSubmit}>
              <input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="ou écris ta question…" aria-label="Écrire une question" maxLength={600} />
              <button type="submit" className="btn btn--quiet btn--sm" disabled={!typed.trim() || phase === 'thinking'} aria-label="Envoyer">
                <Icon name="arrowRight" />
              </button>
            </form>
          </footer>
        </section>
      )}
    </>
  );
}
