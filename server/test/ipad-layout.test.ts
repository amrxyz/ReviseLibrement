/**
 * Mise en page du panneau du PDF d'origine (CM, TD) sur iPad en paysage : la page doit rester visible et utilisable à gauche.
 * Deux gardes : les bornes de largeur du panneau, et les règles CSS qui s'appliquent à chaque largeur de fenêtre
 * (un évaluateur minimal des @media lit les feuilles de style, sans navigateur).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { PAGE_MIN, PANEL_GAP, PANEL_MIN, clampPanelWidth, defaultPanelWidth, maxPanelWidth, pageRoom } from '../../web/src/panelWidth.ts';

/** Largeurs de fenêtre en CSS px : iPad (mini, 9,7", Air, Pro 11", Pro 12,9") en paysage, puis en portrait. */
const IPAD_LANDSCAPE = [1024, 1080, 1133, 1180, 1194, 1210, 1280, 1366];
const IPAD_PORTRAIT = [744, 768, 810, 820, 834, 834, 1024];

describe('largeur du panneau du PDF', () => {
  it('à chaque largeur d’iPad en paysage, la page garde au moins 480 px, par défaut comme au maximum', () => {
    for (const w of IPAD_LANDSCAPE) {
      assert.ok(pageRoom(w, defaultPanelWidth(w)) >= PAGE_MIN, `${w} px : largeur par défaut`);
      assert.ok(pageRoom(w, maxPanelWidth(w)) >= PAGE_MIN, `${w} px : largeur maximale`);
    }
  });

  it('on ne peut jamais l’étirer au point de recouvrir la page, ni la rétrécir sous le minimum lisible', () => {
    for (const w of IPAD_LANDSCAPE) {
      assert.equal(clampPanelWidth(10_000, w), maxPanelWidth(w));
      assert.equal(clampPanelWidth(0, w), PANEL_MIN);
      assert.ok(pageRoom(w, clampPanelWidth(10_000, w)) >= PAGE_MIN, `${w} px`);
    }
  });

  it('le minimum du panneau tient dans chaque largeur d’iPad en paysage', () => {
    for (const w of IPAD_LANDSCAPE) assert.ok(PANEL_MIN + PANEL_GAP + PAGE_MIN <= w, `${w} px`);
  });

  it('une largeur retenue sur un grand écran est ramenée dans les bornes sur une tablette', () => {
    assert.equal(clampPanelWidth(900, 1180), 1180 - PAGE_MIN - PANEL_GAP);
    assert.equal(clampPanelWidth(900, 1366), 1366 - PAGE_MIN - PANEL_GAP);
  });

  it('sur grand écran (≥ 1400 px) la page garde 560 px au moins, comme avant', () => {
    assert.equal(maxPanelWidth(1920), 1920 - PAGE_MIN - PANEL_GAP);
    assert.ok(pageRoom(1400, maxPanelWidth(1400)) >= PAGE_MIN);
  });
});

/* ───────── feuilles de style ───────── */

const css = (name: string) => readFileSync(new URL(`../../web/src/styles/${name}`, import.meta.url), 'utf8');
const SHELL = css('shell.css');
const norm = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');

interface Block { query: string; body: string }

/** Les blocs @media de premier niveau d'une feuille, et le reste (hors @media). */
function split(source: string): { media: Block[]; base: string } {
  const s = norm(source);
  const media: Block[] = [];
  let base = '';
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf('@media', i);
    if (at < 0) { base += s.slice(i); break; }
    base += s.slice(i, at);
    const open = s.indexOf('{', at);
    let depth = 1;
    let j = open + 1;
    while (j < s.length && depth > 0) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
    media.push({ query: s.slice(at + 6, open).trim(), body: s.slice(open + 1, j - 1) });
    i = j;
  }
  return { media, base };
}

/** Une condition min-width / max-width en px ; les autres conditions (préférences, pointeur) ne sont pas évaluées : le bloc est écarté. */
function applies(query: string, width: number): boolean {
  if (!/^\(?(min|max)-width/.test(query.trim())) return false;
  const parts = query.split(/\sand\s/);
  return parts.every((p) => {
    const m = /\((min|max)-width:\s*(\d+)px\)/.exec(p);
    if (!m) return false;
    return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
  });
}

/** Le CSS effectif à une largeur de fenêtre : le reste de la feuille, puis chaque @media applicable. */
function effective(width: number): string {
  const { media, base } = split(SHELL);
  return [base, ...media.filter((b) => applies(b.query, width)).map((b) => b.body)].join(' ');
}

const PUSH_PAGE = 'body.has-source-panel .page { width: auto; margin-left: auto; margin-right: var(--source-w); }';
const COVER_OVERFLOW = 'body.has-source-panel { overflow: hidden; }';
const COVER_DOCK = 'body.has-source-panel .dock, body.has-source-panel .identity { visibility: hidden; }';

describe('panneau du PDF : règles CSS par largeur de fenêtre', () => {
  it('dès 1000 px (iPad en paysage) le PDF pousse la page au lieu de la recouvrir', () => {
    for (const w of IPAD_LANDSCAPE) {
      const c = effective(w);
      assert.ok(c.includes(PUSH_PAGE), `${w} px : la page se serre à gauche`);
      assert.ok(c.includes('body.has-source-panel .dock { left: calc((100vw - var(--source-w)) / 2); }'), `${w} px : le dock se recentre`);
      assert.ok(c.includes('body.has-source-panel .panel--from-dock { left: calc((100vw - var(--source-w)) / 2);'), `${w} px : le menu « Plus » s’ouvre hors du PDF`);
    }
  });

  it('la page n’est jamais figée ni masquée sous le PDF en paysage : défilement et dock restent actifs', () => {
    for (const w of IPAD_LANDSCAPE) {
      const c = effective(w);
      assert.ok(!c.includes(COVER_OVERFLOW), `${w} px : le corps ne doit pas être figé (overflow: hidden)`);
      assert.ok(!c.includes(COVER_DOCK), `${w} px : le dock ne doit pas disparaître`);
    }
  });

  it('en portrait et sur téléphone (< 1000 px) le PDF recouvre l’écran, la page dessous est figée', () => {
    for (const w of IPAD_PORTRAIT.filter((x) => x < 1000)) {
      const c = effective(w);
      assert.ok(c.includes(COVER_OVERFLOW), `${w} px`);
      assert.ok(c.includes(COVER_DOCK), `${w} px`);
      assert.ok(!c.includes(PUSH_PAGE), `${w} px : pas de marge à droite sous le panneau plein écran`);
      assert.ok(c.includes('.source-panel { width: 100vw;'), `${w} px : panneau plein écran`);
    }
  });

  it('aucune règle de figeage du corps ni de masquage du dock hors d’un @media (elles ne doivent pas valoir à toute largeur)', () => {
    const { base } = split(SHELL);
    assert.ok(!base.includes(COVER_OVERFLOW));
    assert.ok(!base.includes(COVER_DOCK));
  });

  it('entre 1000 et 1399 px le dock passe en icônes et l’îlot d’identité s’efface (la zone libre est plus étroite que le dock)', () => {
    for (const w of [1024, 1180, 1366, 1399]) {
      const c = effective(w);
      assert.ok(c.includes('body.has-source-panel .dock__item .dock__label { position: absolute;'), `${w} px : libellés du dock réduits`);
      assert.ok(c.includes('body.has-source-panel .identity { visibility: hidden; }'), `${w} px : îlot d’identité masqué`);
    }
    for (const w of [1400, 1600]) {
      const c = effective(w);
      assert.ok(!c.includes('body.has-source-panel .dock__item .dock__label { position: absolute;'), `${w} px : place suffisante, libellés conservés`);
    }
  });

  it('entre 1000 et 1399 px les mises en page à deux colonnes passent à une colonne quand le PDF est ouvert', () => {
    for (const w of [1024, 1180, 1366]) {
      const c = effective(w);
      assert.ok(c.includes('body.has-source-panel .reader { grid-template-columns: minmax(0, 1fr); }'), `${w} px : fiche + sommaire`);
      assert.ok(c.includes('body.has-source-panel .split { grid-template-columns: minmax(0, 1fr); }'), `${w} px : colonnes doubles`);
    }
  });

  it('l’en-tête de la matière (onglets) prend sa disposition compacte tant que le PDF est ouvert, sur tablette en paysage', () => {
    const { media } = split(css('subjecthub.css'));
    for (const w of [1024, 1180, 1366]) {
      const bodies = media.filter((b) => applies(b.query, w)).map((b) => b.body).join(' ');
      assert.ok(bodies.includes('body.has-source-panel .shub__tabs { display: grid;'), `${w} px`);
      assert.ok(bodies.includes('body.has-source-panel .shub__row { flex-direction: column;'), `${w} px`);
    }
  });

  it('le panneau reste fixé à droite et ne laisse pas défiler la page derrière lui (overscroll contenu)', () => {
    const { base } = split(SHELL);
    const block = /\.source-panel \{[^}]*\}/.exec(base)?.[0] ?? '';
    assert.match(block, /position: fixed/);
    assert.match(block, /right: 0/);
    assert.match(block, /overscroll-behavior: contain/);
  });
});
