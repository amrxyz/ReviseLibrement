/** La vérification d'un résultat tapé dans le guide pas à pas : les écritures usuelles, et jamais de faux « oui » sur un résultat faux. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareResult, numbers } from '../../web/src/guideCompare.ts';
import { catalog } from '../src/content/catalog.ts';

describe('compareResult : les écritures d’un même nombre', () => {
  const same: [string, string][] = [
    ['9,6', '$w^*=9{,}6$'], ['9.6', '$w^*=9{,}6$'], ['w = 9,6', '$w^*=9{,}6$'], ['9,60', '$w^*=9{,}6$'], ['9.60', '$w^*=9{,}6$'],
    ['1/2', '$\\dfrac{1}{2}$'], ['0,5', '$\\dfrac{1}{2}$'], ['0.5', '$\\frac12$'],
    ['2 000 000', '$2\\,000\\,000$'], ['2000000', '$2\\,000\\,000$'], ['1 370', '$\\lceil2\\,000\\,000/1460\\rceil = 1370$'], ['1370', 'plus de 1370 segments'],
    ['2·10^6', '$2\\cdot10^6$'], ['10⁷', '$10^7$'], ['3,0', '$3$'], ['3.00', '$3$'], ['-3', '$-3$'], ['−3', '$-3$'], ['x = -3', '$x=-3$'],
    ['50%', '$50\\%$'], ['12 et 13', '$12$'], ['x=3, y=4', '$x=3$ et $y=4$']
  ];
  for (const [answer, check] of same) it(`« ${answer} » vaut « ${check} »`, () => assert.equal(compareResult(answer, check), 'ok'));

  const different: [string, string][] = [
    ['9,5', '$w^*=9{,}6$'], ['96', '$w^*=9{,}6$'], ['', '$12$'], ['abc', '$12$'], ['dix', '$10$'], ['x=3', '$x=3$ et $y=4$'], ['3', '$-3$'], ['18,8', '$L^* \\approx 18{,}83$ millions'],
    ['0,33', '$\\dfrac{1}{3}$'], ['5-3', '$-3$'], ['2000', '$2\\,000\\,000$']
  ];
  for (const [answer, check] of different) it(`« ${answer} » ne vaut pas « ${check} »`, () => assert.equal(compareResult(answer, check), 'no'));

  it('donne le résultat d’un calcul sans exiger ses valeurs intermédiaires', () => {
    assert.equal(compareResult('64', '$8000\\times8 = 64$ kbit/s'), 'ok');
    assert.equal(compareResult('64 kbit/s', '$8000\\times8 = 64$ kbit/s'), 'ok');
    assert.equal(compareResult('1,527', '$1307\\times1460\\times8/10^7 \\approx1{,}527$ s'), 'ok');
  });

  it('ne se prononce pas quand le point de contrôle n’a pas de nombre', () => {
    assert.equal(compareResult('oui', 'Il renchérit le travail.'), 'unknown');
  });

  it('lit une fraction LaTeX, une espace fine et un signe moins typographique', () => {
    assert.deepEqual(numbers('$\\dfrac{3}{4}$'), ['3/4']);
    assert.deepEqual(numbers('$1\\,500$'), ['1500']);
    assert.deepEqual(numbers('−2,50'), ['2.5']);
  });
});

