import type { Question } from './content/schema.ts';
import { normalizeForMatch } from './sources/match.ts';

export interface GradeResult {
  correct: boolean;
  /** 0..1 — les réponses multiples donnent des points partiels. */
  score: number;
  /** Réponse attendue, au format du front (indice, liste d'indices, booléen, nombre, texte). */
  expected: unknown;
}

const WRONG: Omit<GradeResult, 'expected'> = { correct: false, score: 0 };

export function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s/g, '').replace(',', '.').replace(/[−–]/g, '-');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function grade(q: Question, response: unknown): GradeResult {
  switch (q.type) {
    case 'mcq': {
      const ok = typeof response === 'number' && response === q.answer;
      return { correct: ok, score: ok ? 1 : 0, expected: q.answer };
    }
    case 'multi': {
      const want = new Set(q.answers);
      const got = Array.isArray(response) ? [...new Set(response.filter((x): x is number => Number.isInteger(x)))] : [];
      const hits = got.filter((x) => want.has(x)).length;
      const wrongs = got.length - hits;
      const exact = hits === want.size && wrongs === 0;
      return { correct: exact, score: exact ? 1 : Math.max(0, (hits - wrongs) / want.size), expected: [...want].sort((a, b) => a - b) };
    }
    case 'tf': {
      const ok = typeof response === 'boolean' && response === q.answer;
      return { correct: ok, score: ok ? 1 : 0, expected: q.answer };
    }
    case 'numeric': {
      // « 5 cm » vaut « 5 » quand la question demande des cm.
      const unit = q.unit?.replace(/\s/g, '').toLowerCase();
      const typed = typeof response === 'string' ? response.replace(/\s/g, '') : response;
      const x = parseNumber(unit && typeof typed === 'string' && typed.toLowerCase().endsWith(unit) ? typed.slice(0, -unit.length) : typed);
      if (x === null) return { ...WRONG, expected: q.answer };
      const abs = q.tolerance ?? 0;
      // Sans tolérance écrite : un entier (année, effectif…) se donne exactement, un décimal à 1 % près (arrondi).
      const rel = q.relTolerance ?? (q.tolerance === undefined && !Number.isInteger(q.answer) ? 0.01 : 0);
      const tol = Math.max(abs, rel * Math.abs(q.answer), 1e-9);
      const ok = Math.abs(x - q.answer) <= tol;
      return { correct: ok, score: ok ? 1 : 0, expected: q.answer };
    }
    case 'cloze': {
      if (typeof response !== 'string') return { ...WRONG, expected: q.answers[0] };
      const r = normalizeForMatch(response);
      const ok = r.length > 0 && q.answers.some((a) => normalizeForMatch(a) === r);
      return { correct: ok, score: ok ? 1 : 0, expected: q.answers[0] };
    }
  }
}

/** Question sans réponse ni explication : ce qui part au navigateur avant que l'étudiant réponde. */
export function publicQuestion(q: Question & { chapterId: string; subjectId: string }) {
  const base = { id: q.id, type: q.type, prompt: q.prompt, difficulty: q.difficulty, tags: q.tags, chapterId: q.chapterId, subjectId: q.subjectId };
  switch (q.type) {
    case 'mcq':
      return { ...base, choices: q.choices };
    case 'multi':
      return { ...base, choices: q.choices, pick: q.answers.length };
    case 'numeric':
      return { ...base, unit: q.unit };
    default:
      return base;
  }
}
