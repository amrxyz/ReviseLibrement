import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import type { Plan } from '../api';
import { useSubjects } from '../hooks';
import { useAgent } from './AgentProvider';
import {
  canShow, doneAdvice, examAdvice, firstChapterAdvice, loadMemory, markSeen, remember, saveMemory, streak, stuckAdvice, wrongStreakAdvice,
  STUCK_MS, WRONG_STREAK, type Advice, type AdviceMemory
} from './advice';
import { AgentOrb } from './AgentOrb';
import { Icon } from '../components/Icon';
import { useCurrentChapter } from './pageContext';
import { edge, onSignal } from './signals';

/** Un conseil reste affiché ce temps, puis s'efface de lui-même (compté comme « plus tard »). */
const SHOWN_MS = 30_000;
/** Une page où l'on ne dérange pas : un QCM ou un DS blanc en cours. */
const QUIET = /^\/(quiz|examens\/qcm|connexion)/;

const typing = (): boolean => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) && !el.closest('.va-type');
};

/**
 * L'agent qui conseille de lui-même : il écoute ce que font les pages (signals.ts), applique les règles de advice.ts, et montre un conseil à la fois,
 * dans une bulle au-dessus de son bouton, avec la lumière qui fait le tour de l'écran. « Oui » exécute ce qu'il propose.
 */
export function AdviceHost() {
  const agent = useAgent();
  const { pathname } = useLocation();
  const client = useQueryClient();
  const subjects = useSubjects();
  const chapter = useCurrentChapter();
  const [current, setCurrent] = useState<Advice | null>(null);
  const memory = useRef<AdviceMemory>(loadMemory());
  const wrong = useRef<Record<string, number>>({});
  const hide = useRef(0);
  const stuck = useRef(0);
  const live = useRef({ pathname, touring: agent.touring, subjects: subjects.data });
  live.current = { pathname, touring: agent.touring, subjects: subjects.data };

  const dismiss = useCallback(() => {
    window.clearTimeout(hide.current);
    setCurrent(null);
    delete document.body.dataset.agentAdvice;
  }, []);

  /** Montre le conseil si c'est le bon moment ; si l'étudiant est en train de taper, on réessaie un peu plus tard. */
  const propose = useCallback(
    (a: Advice, tries = 0) => {
      const now = Date.now();
      if (!canShow(memory.current, a, now)) return;
      // Deep Focus : pendant une séance de concentration, l'agent se tait (la pause est un bon moment, pas le travail).
      if (document.body.dataset.focus === 'work') return;
      if (QUIET.test(live.current.pathname) || live.current.touring || document.body.classList.contains('va-open')) return;
      if (typing()) {
        if (tries < 4) window.setTimeout(() => propose(a, tries + 1), 15_000);
        return;
      }
      if (document.body.dataset.agentAdvice) return;
      memory.current = remember(memory.current, a.id, now);
      saveMemory(memory.current);
      setCurrent(a);
      document.body.dataset.agentAdvice = a.tone;
      edge(a.tone);
      window.clearTimeout(hide.current);
      hide.current = window.setTimeout(dismiss, SHOWN_MS);
    },
    [dismiss]
  );

  // Ce que font les pages.
  useEffect(() => {
    const later = (a: Advice, ms: number) => window.setTimeout(() => propose(a), ms);
    const off = onSignal((s) => {
      if (s.type === 'step') {
        window.clearTimeout(stuck.current);
        stuck.current = later(stuckAdvice(s.exerciseId, { q: s.q, s: s.s }), STUCK_MS);
      } else if (s.type === 'stepEnd') {
        window.clearTimeout(stuck.current);
      } else if (s.type === 'guideDone' || (s.type === 'exerciseDone' && s.grade >= 2)) {
        window.clearTimeout(stuck.current);
        later(doneAdvice(s.exerciseId, s.subjectId, s.type === 'exerciseDone' && s.revision), 1500);
      } else if (s.type === 'answer') {
        wrong.current = streak(wrong.current, s.chapterId, s.correct);
        if ((wrong.current[s.chapterId] ?? 0) >= WRONG_STREAK) {
          wrong.current = streak(wrong.current, s.chapterId, true);
          later(wrongStreakAdvice(s.chapterId), 2500);
        }
      }
    });
    return () => {
      off();
      window.clearTimeout(stuck.current);
    };
  }, [propose]);

  // Une fiche vue pour la première fois (dix secondes dessus), puis plus jamais proposée.
  useEffect(() => {
    if (!chapter || memory.current.seen.includes(chapter)) return;
    const t = window.setTimeout(() => {
      if (memory.current.seen.includes(chapter)) return;
      propose(firstChapterAdvice(chapter));
      memory.current = markSeen(memory.current, chapter);
      saveMemory(memory.current);
    }, 10_000);
    return () => window.clearTimeout(t);
  }, [chapter, propose]);

  // Un examen dans la semaine : d'après le plan déjà chargé par le relevé (on ne demande rien de plus au serveur).
  useEffect(() => {
    const check = () => {
      const names = live.current.subjects ?? [];
      const a = examAdvice(client.getQueryData<Plan>(['plan']), (id) => names.find((s) => s.id === id)?.name ?? id);
      if (a) propose(a);
    };
    const first = window.setTimeout(check, 20_000);
    const every = window.setInterval(check, 90_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [client, propose]);

  // L'assistante s'ouvre, ou le réglage change : le conseil n'a plus lieu d'être.
  useEffect(() => {
    const onOpened = () => dismiss();
    const onSetting = () => {
      memory.current = { ...memory.current, enabled: loadMemory().enabled };
      if (!memory.current.enabled) dismiss();
    };
    window.addEventListener('agent:opened', onOpened);
    window.addEventListener('agent:advice-setting', onSetting);
    return () => {
      window.removeEventListener('agent:opened', onOpened);
      window.removeEventListener('agent:advice-setting', onSetting);
      delete document.body.dataset.agentAdvice;
    };
  }, [dismiss]);

  if (!current) return null;

  const accept = () => {
    const act = current.act;
    dismiss();
    if (act.type === 'ask') window.dispatchEvent(new CustomEvent('agent:ask', { detail: { text: act.text, focus: act.focus } }));
    else void agent.run(act.actions);
  };
  const disable = () => {
    memory.current = { ...memory.current, enabled: false };
    saveMemory(memory.current);
    dismiss();
  };

  const kind = { advice: 'Conseil', warn: 'Attention', good: 'Bravo' }[current.tone];
  return (
    <div className={`advice advice--${current.tone}`} role="status" aria-live="polite">
      <div className="advice__head">
        <span className="advice__orb"><AgentOrb state="advice" size={22} /></span>
        <span className="advice__kind"><span>{kind}</span><b>Ta prof</b></span>
        <button type="button" className="advice__x" onClick={dismiss} aria-label="Fermer"><Icon name="x" /></button>
      </div>
      <p className="advice__text">{current.text}</p>
      <div className="advice__actions">
        <button type="button" className="advice__yes" onClick={accept}>{current.yes}<Icon name="arrowRight" /></button>
        <button type="button" className="advice__later" onClick={dismiss}>Plus tard</button>
      </div>
      <button type="button" className="advice__off" onClick={disable}>Ne plus me conseiller</button>
      <span className="advice__timer" aria-hidden="true"><i /></span>
    </div>
  );
}
