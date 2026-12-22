/** Le ton des notifications : court, chaleureux, jamais culpabilisant. Plusieurs variantes pour ne pas lasser. */
import type { Notice } from './send.ts';

const pick = <T>(variants: T[], seed: number): T => variants[Math.abs(seed) % variants.length]!;
const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;

export function reminderNotice(date: string, streak: number, seed: number): Notice {
  const keep = streak > 0;
  const variants = keep
    ? [
        { title: `🔥 Ta série de ${plural(streak, 'jour', 'jours')} t’attend`, body: 'Cinq minutes suffisent pour la garder en vie.' },
        { title: `Ne casse pas ta série de ${plural(streak, 'jour', 'jours')}`, body: 'Un petit QCM, et c’est réglé pour aujourd’hui.' },
        { title: 'C’est l’heure de ta révision', body: `${plural(streak, 'jour', 'jours')} d’affilée : continue sur ta lancée.` }
      ]
    : [
        { title: 'C’est l’heure de réviser 📚', body: 'Cinq minutes suffisent pour s’y remettre. Un petit QCM ?' },
        { title: 'Un petit coup de révision ?', body: 'Ton plan du jour est prêt : quelques minutes et tu es dans le rythme.' },
        { title: 'Les DS approchent doucement', body: 'Une séance courte aujourd’hui vaut mieux qu’une longue plus tard.' }
      ];
  return { kind: 'reminder', dedupe: `reminder:${date}`, url: '/', ...pick(variants, seed) };
}

export function lastCallNotice(date: string, streak: number): Notice {
  return {
    kind: 'lastcall',
    dedupe: `lastcall:${date}`,
    title: '⏳ Dernière chance pour ta série',
    body: `Ta série de ${plural(streak, 'jour', 'jours')} se joue ce soir : une révision rapide et elle continue.`,
    url: '/'
  };
}

export function overtakenNotice(date: string, by: { userId: number; name: string }, rank: number): Notice {
  return {
    kind: 'rank',
    dedupe: `rank:${date}:${by.userId}`,
    title: `${by.name} vient de te dépasser`,
    body: `Tu passes ${rank === 1 ? '1er' : `${rank}e`} du classement. Une séance pour reprendre ta place ?`,
    url: '/classement'
  };
}

export function leadNotice(date: string): Notice {
  return { kind: 'rank', dedupe: `lead:${date}`, title: '🏆 Tu passes en tête du classement', body: 'Bien joué : tu es en première place. Garde le rythme !', url: '/classement' };
}

export function examNotice(subject: { id: string; name: string }, daysLeft: number, readiness: number | null): Notice {
  const when = daysLeft <= 0 ? 'C’est aujourd’hui' : daysLeft === 1 ? 'C’est demain' : `Dans ${daysLeft} jours`;
  const mastery = readiness === null ? '' : ` Ta maîtrise est à ${Math.round(readiness * 100)} %.`;
  return {
    kind: 'exam',
    dedupe: `exam:${subject.id}:${daysLeft}`,
    title: `DS ${subject.name} : ${when.toLowerCase()}`,
    body: daysLeft <= 0 ? `Bon courage !${mastery}` : `${when} pour le DS de ${subject.name}.${mastery} Une séance ciblée ?`,
    url: `/matieres/${subject.id}`
  };
}

export function streakNotice(days: number): Notice {
  return {
    kind: 'streak',
    dedupe: `streak:${days}`,
    title: `🔥 ${days} jours d’affilée !`,
    body: days >= 30 ? 'Un mois de régularité : c’est exactement ce qui fait réussir un DS.' : 'La régularité, c’est le secret : continue comme ça.',
    url: '/'
  };
}

export const testNotice = (stamp: number): Notice => ({
  kind: 'test',
  dedupe: `test:${stamp}`,
  title: 'Les notifications fonctionnent ✅',
  body: 'Tu recevras ici ton rappel de révision et les dépassements au classement.',
  url: '/reglages'
});
