import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { choiceOrder, gradeChoice, gradeFill, gradeMatch, gradeOrder, meanScore, normalizeCode, seededShuffle, shuffledOrder } from '../../web/src/taskGrade.ts';
import { Task } from '../src/content/schema.ts';

type T<K extends string> = Extract<Task, { type: K }>;
const choice = Task.parse({ id: 'c', type: 'choice', prompt: 'Lesquelles ?', choices: ['a', 'b', 'c', 'd'], answers: [0, 2] }) as T<'choice'>;
const fill = Task.parse({
  id: 'f', type: 'fill', prompt: 'Complète', code: 'private static {{1}} instance;\npublic static {{2}} getInstance() { }',
  blanks: [{ answers: ['Logger'] }, { answers: ['synchronized Logger', 'Logger synchronized'], options: ['Logger', 'synchronized Logger'] }]
}) as T<'fill'>;
const order = Task.parse({ id: 'o', type: 'order', prompt: 'Ordre', items: ['a', 'b', 'c', 'd'] }) as T<'order'>;
const match = Task.parse({ id: 'm', type: 'match', prompt: 'Relie', pairs: [{ left: 'x', right: '1' }, { left: 'y', right: '2' }], distractors: ['3'] }) as T<'match'>;

describe('tâches interactives : correction', () => {
  it('QCM : crédit partiel, mauvaises réponses pénalisées, jamais négatif', () => {
    assert.equal(gradeChoice(choice, [0, 2]), 1);
    assert.equal(gradeChoice(choice, [0]), 0.5);
    assert.equal(gradeChoice(choice, [0, 1]), 0);
    assert.equal(gradeChoice(choice, [1, 3]), 0);
    assert.equal(gradeChoice(choice, []), 0);
  });

  it('code à trous : espaces ignorés, casse respectée', () => {
    assert.equal(gradeFill(fill, ['Logger', 'synchronized Logger']), 1);
    assert.equal(gradeFill(fill, ['  Logger ', 'synchronized   Logger']), 1);
    assert.equal(gradeFill(fill, ['logger', 'synchronized Logger']), 0.5);
    assert.equal(gradeFill(fill, ['', '']), 0);
    assert.equal(normalizeCode('new  Logger ( )'), 'newLogger()');
  });

  it('phrase à trous : majuscule et apostrophe du téléphone acceptées, pas dans du code', () => {
    const phrase = Task.parse({ id: 'p', type: 'fill', language: 'phrase', prompt: 'Complète', code: '{{1}} vient de {{2}}.', blanks: [{ answers: ['could'] }, { answers: ["l'eau"] }] }) as T<'fill'>;
    assert.equal(gradeFill(phrase, ['Could', 'l’eau']), 1);
    assert.equal(gradeFill(phrase, ['can', "l'air"]), 0);
    assert.equal(gradeFill(fill, ['LOGGER', 'synchronized Logger']), 0.5);
  });

  it('puzzle : chaque ligne bien placée compte', () => {
    assert.equal(gradeOrder(order, ['a', 'b', 'c', 'd']), 1);
    assert.equal(gradeOrder(order, ['a', 'b', 'd', 'c']), 0.5);
    assert.equal(gradeOrder(order, ['d', 'c', 'b', 'a']), 0);
  });

  it('associations : une paire juste vaut 1/n', () => {
    assert.equal(gradeMatch(match, ['1', '2']), 1);
    assert.equal(gradeMatch(match, ['1', '3']), 0.5);
    assert.equal(gradeMatch(match, [null, null]), 0);
    assert.equal(meanScore([1, 0.5, 0]), 0.5);
  });

  it('le mélange est reproductible et ne donne jamais la solution', () => {
    const items = ['a', 'b', 'c', 'd', 'e'];
    assert.deepEqual(seededShuffle(items, 'x'), seededShuffle(items, 'x'));
    for (const seed of ['p', 'q', 'r', 's', 't']) assert.notDeepEqual(shuffledOrder(items, seed), items);
    assert.deepEqual([...shuffledOrder(items, 'z')].sort(), items);
  });
});

describe('tâches interactives : validation du contenu', () => {
  it('refuse un QCM dont une réponse sort des choix', () => {
    assert.equal(Task.safeParse({ id: 'c', type: 'choice', prompt: 'Lesquelles ?', choices: ['a', 'b'], answers: [5] }).success, false);
  });
  it('refuse un code à trous dont les trous ne correspondent pas aux blancs décrits', () => {
    assert.equal(Task.safeParse({ id: 'f', type: 'fill', prompt: 'Complète', code: 'a {{1}} b {{3}}', blanks: [{ answers: ['x'] }, { answers: ['y'] }] }).success, false);
    assert.equal(Task.safeParse({ id: 'f', type: 'fill', prompt: 'Complète', code: 'a {{1}}', blanks: [{ answers: ['x'], options: ['y', 'z'] }] }).success, false, 'bonne réponse absente des options');
  });
  it('refuse un puzzle aux lignes en double et des associations ambiguës', () => {
    assert.equal(Task.safeParse({ id: 'o', type: 'order', prompt: 'Ordre', items: ['a', 'a'] }).success, false);
    assert.equal(Task.safeParse({ id: 'm', type: 'match', prompt: 'Relie', pairs: [{ left: 'x', right: '1' }, { left: 'y', right: '2' }], distractors: ['1'] }).success, false, 'un piège ne doit pas être une bonne réponse');
    assert.equal(Task.safeParse({ id: 'm', type: 'match', prompt: 'Classe', pairs: [{ left: 'x', right: 'A' }, { left: 'y', right: 'A' }] }).success, true, 'classer deux éléments dans la même catégorie est légitime');
  });
});

describe('ordre d’affichage des choix', () => {
  it('mélange de façon stable, garde tous les indices et laisse « aucune de ces réponses » à la fin', () => {
    const choices = ['juste', 'faux 1', 'faux 2', 'faux 3', 'Aucune de ces réponses'];
    const o = choiceOrder(choices, 'q1');
    assert.deepEqual(o, choiceOrder(choices, 'q1'));
    assert.deepEqual([...o].sort(), [0, 1, 2, 3, 4]);
    assert.equal(o[o.length - 1], 4);
  });

  it('ne laisse plus la bonne réponse écrite en premier toujours en tête', () => {
    let first = 0;
    for (let k = 0; k < 400; k++) if (choiceOrder(['a', 'b', 'c', 'd'], `t${k}`)[0] === 0) first++;
    assert.ok(first > 60 && first < 140, `réponse d'origine en tête ${first} fois sur 400`);
  });
});
