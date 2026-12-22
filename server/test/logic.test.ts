import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { grade, parseNumber } from '../src/grade.ts';
import { passwordProblem, hashPassword, verifyPassword } from '../src/auth/password.ts';
import { RateLimiter } from '../src/auth/rateLimit.ts';
import { applyReview, maxIntervalFor, scheduler, DAY_MS } from '../src/srs.ts';
import { normalizeForMatch, quoteFound } from '../src/sources/pdf.ts';
import { ficheLabel } from '../src/content/label.ts';
import type { Question } from '../src/content/schema.ts';

const base = { id: 'x.q', difficulty: 2 as const, origin: 'redige' as const, src: [{ file: 'a.pdf', page: 1 }], tags: [], prompt: 'p?', explanation: 'e' };

describe('correction des questions', () => {
  it('QCM à réponse unique', () => {
    const q: Question = { ...base, type: 'mcq', choices: ['a', 'b', 'c'], answer: 2 };
    assert.equal(grade(q, 2).correct, true);
    assert.equal(grade(q, 1).correct, false);
    assert.equal(grade(q, '2').correct, false, 'une chaîne n’est pas un indice');
    assert.equal(grade(q, null).correct, false);
  });

  it('réponses multiples : tout ou rien pour « correct », points partiels pour le score', () => {
    const q: Question = { ...base, type: 'multi', choices: ['a', 'b', 'c', 'd'], answers: [0, 2] };
    assert.equal(grade(q, [2, 0]).correct, true);
    assert.equal(grade(q, [0]).correct, false);
    assert.equal(grade(q, [0]).score, 0.5);
    assert.equal(grade(q, [0, 1]).score, 0, 'une mauvaise réponse annule le point obtenu');
    assert.equal(grade(q, [0, 0, 2]).correct, true, 'les doublons sont ignorés');
  });

  it('numérique : virgule décimale, tolérance relative par défaut de 1 %', () => {
    const q: Question = { ...base, type: 'numeric', answer: 2.5 };
    assert.equal(grade(q, '2,5').correct, true);
    assert.equal(grade(q, 2.51).correct, true);
    assert.equal(grade(q, 2.6).correct, false);
    assert.equal(grade(q, 'beaucoup').correct, false);
    const exact: Question = { ...base, type: 'numeric', answer: 10, tolerance: 0 };
    assert.equal(grade(exact, 10.05).correct, false);
    const zero: Question = { ...base, type: 'numeric', answer: 0 };
    assert.equal(grade(zero, 0).correct, true);
  });

  it('numérique : un entier se donne exactement, et l’unité tapée est acceptée', () => {
    const year: Question = { ...base, type: 'numeric', answer: 1792 };
    assert.equal(grade(year, '1792').correct, true);
    assert.equal(grade(year, '1793').correct, false);
    const length: Question = { ...base, type: 'numeric', answer: 5, unit: 'cm' };
    assert.equal(grade(length, '5 cm').correct, true);
    assert.equal(grade(length, '5CM').correct, true);
    assert.equal(grade(length, '5 m').correct, false);
  });

  it('texte à trous : insensible à la casse et aux accents', () => {
    const q: Question = { ...base, type: 'cloze', answers: ['Hessienne'] };
    assert.equal(grade(q, ' hessiênne ').correct, true);
    assert.equal(grade(q, 'gradient').correct, false);
    assert.equal(grade(q, '').correct, false);
  });

  it('vrai/faux', () => {
    const q: Question = { ...base, type: 'tf', answer: false };
    assert.equal(grade(q, false).correct, true);
    assert.equal(grade(q, 'false').correct, false);
  });

  it('parseNumber', () => {
    assert.equal(parseNumber('1 000,5'), 1000.5);
    assert.equal(parseNumber('−3'), -3);
    assert.equal(parseNumber('1e-3'), 0.001);
    assert.equal(parseNumber('12abc'), null);
  });
});

describe('répétition espacée', () => {
  it('une carte réussie revient plus tard à chaque réussite', () => {
    const f = scheduler(0.9, 365);
    let now = new Date('2026-10-14T10:00:00Z');
    let prev = null as ReturnType<typeof applyReview>['next'] | null;
    let last = 0;
    for (let i = 0; i < 4; i++) {
      const r = applyReview(prev, 3, f, now);
      const gap = r.next.due - now.getTime();
      assert.ok(gap > last, `l’intervalle doit croître (${gap} > ${last})`);
      last = gap;
      prev = r.next;
      now = new Date(r.next.due);
    }
  });

  it('un oubli (Again) ramène la carte à très court terme', () => {
    const f = scheduler(0.9, 365);
    const t0 = new Date('2026-10-14T10:00:00Z');
    const a = applyReview(null, 3, f, t0).next;
    const t1 = new Date(a.due);
    const lapse = applyReview(a, 1, f, t1).next;
    assert.ok(lapse.due - t1.getTime() < DAY_MS);
    assert.equal(lapse.lapses >= 1 || lapse.state !== 2, true);
  });

  it('plafonne l’intervalle avant la date du DS', () => {
    assert.equal(maxIntervalFor(null), 60);
    assert.equal(maxIntervalFor(10), 4);
    assert.equal(maxIntervalFor(0), 1);
    assert.equal(maxIntervalFor(1000), 180);
    const f = scheduler(0.9, maxIntervalFor(10));
    let now = new Date('2026-10-14T10:00:00Z');
    let prev = null as ReturnType<typeof applyReview>['next'] | null;
    for (let i = 0; i < 12; i++) {
      const r = applyReview(prev, 4, f, now, 4);
      assert.ok(r.next.scheduled_days <= 4, `intervalle ${r.next.scheduled_days} j > plafond`);
      assert.ok(r.next.due - now.getTime() <= 4 * DAY_MS, 'la date d’échéance respecte aussi le plafond');
      prev = r.next;
      now = new Date(r.next.due);
    }
  });
});

describe('mots de passe', () => {
  it('hache avec sel et vérifie', async () => {
    const h1 = await hashPassword('un-mot-de-passe-solide');
    const h2 = await hashPassword('un-mot-de-passe-solide');
    assert.notEqual(h1, h2, 'sel aléatoire');
    assert.ok(h1.startsWith('scrypt$'));
    assert.equal(await verifyPassword('un-mot-de-passe-solide', h1), true);
    assert.equal(await verifyPassword('un-mot-de-passe-solidE', h1), false);
    assert.equal(await verifyPassword('x', 'garbage'), false);
  });

  it('règles de robustesse', () => {
    assert.ok(passwordProblem('court', 'a@b.fr'));
    assert.ok(passwordProblem('azerty123', 'a@b.fr'));
    assert.ok(passwordProblem('jean-dupont-2026', 'jean.dupont@x.fr') === null, 'le nom complet n’est pas l’adresse');
    assert.ok(passwordProblem('xxxxxxxxxx', 'a@b.fr'));
    assert.ok(passwordProblem('jean-dupont-2026', 'dupont@x.fr'), 'contient la partie locale de l’e-mail');
    assert.equal(passwordProblem('phrase de passe longue', 'a@b.fr'), null);
  });
});

describe('limiteur', () => {
  it('bloque au-delà du seuil puis libère après la fenêtre', () => {
    const rl = new RateLimiter(3, 1000);
    for (let i = 0; i < 3; i++) rl.hit('k', 0);
    assert.ok(rl.retryAfter('k', 500) > 0);
    assert.equal(rl.retryAfter('k', 1500), 0);
    assert.equal(rl.retryAfter('autre', 0), 0);
  });
});

describe('correspondance des citations', () => {
  it('ignore casse, accents, ponctuation et coupures de ligne', () => {
    assert.equal(normalizeForMatch("Définition : Un  point\nadmissible—c’est…"), normalizeForMatch('definition un point admissible c est'));
  });
});

describe('étiquette des fiches', () => {
  it('prend le numéro dans le regroupement, puis dans le titre', () => {
    assert.equal(ficheLabel('CM2 — Conditions', 'cours', 5), 'CM2');
    assert.equal(ficheLabel('TP02', 'tp', 7), 'TP02');
    assert.equal(ficheLabel('TD', 'td', 5, 'TD1 — Fabriques'), 'TD1');
  });
  it("n'invente pas un numéro de séance à partir du rang du chapitre", () => {
    assert.equal(ficheLabel('TP Spring Boot', 'tp', 3, 'Spring Boot MVC — TP 1 à 4'), 'TP');
    assert.equal(ficheLabel('Évaluations', 'td', 3, 'Évaluation 1 — L’exposé'), 'TD');
    assert.equal(ficheLabel('Cours — Web JEE', 'cours', 2, 'JSP'), 'C2');
  });
});
