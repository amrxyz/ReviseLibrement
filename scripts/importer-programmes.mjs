/**
 * npm run programmes
 * Récupère les programmes d'enseignement en vigueur (collège, lycée général et technologique) sur les données ouvertes
 * du ministère de l'Éducation nationale et les écrit dans web/public/programmes-officiels.json.
 * Licence des données : Licence Ouverte 2.0 (Etalab) — réutilisation libre en citant la source et la date.
 */
import { writeFileSync } from 'node:fs';

const PORTAL = 'https://data.education.gouv.fr';
// Les programmes, puis leurs compléments (attendus et repères annuels, utiles au collège).
const SETS = ['fr-en-programmes-enseignement-2nd-degre', 'fr-en-complements-programmes-second-degre'];

async function records(dataset) {
  const res = await fetch(`${PORTAL}/api/explore/v2.1/catalog/datasets/${dataset}/exports/json`);
  if (!res.ok) throw new Error(`${dataset} : réponse ${res.status}`);
  return res.json();
}

const clean = (v) => (v && v !== '-' ? String(v).trim() : '');
const year = new Date().getFullYear();
const wanted = (level) => /^(Collège|Cycle [34]|Sixième|Cinquième|Quatrième|Troisième|6e|5e|4e|3e|Seconde|Première|Terminale)/i.test(level)
  && !/CAP|professionnelle|sections internationales/i.test(level);

const items = [];
for (const set of SETS) {
  for (const r of await records(set)) {
    const raw = clean(r.niveau_d_enseignement);
    const level = raw.charAt(0).toUpperCase() + raw.slice(1);
    const url = clean(r.contenu_sur_le_site) || clean(r.contenu) || clean(r.lien_vers_le_texte_officiel);
    const repealed = Number(r.abroge_a_la_rentree) || 0;
    if (!wanted(level) || !url || r.voie === 'Professionnelle' || (repealed && repealed <= year)) continue;
    items.push({
      title: clean(r.descriptif),
      level,
      track: clean(r.voie),
      subject: clean(r.discipline),
      reference: clean(r.texte_officiel),
      since: clean(r.entre_en_vigueur_a_la_rentree).replace(/\.0$/, ''),
      url: url.replace(/^http:/, 'https:')
    });
  }
}
if (!items.length) throw new Error('aucun programme trouvé : le jeu de données a peut-être changé');
// Dans l'ordre de la scolarité.
const ORDER = ['Collège', 'Cycle 3', '6e', 'Cycle 4', '5e', '4e', '3e', 'Seconde', 'Première', 'Terminale'];
const rank = (level) => ORDER.findIndex((o) => level.startsWith(o));
items.sort((a, b) => rank(a.level) - rank(b.level) || a.level.localeCompare(b.level, 'fr') || a.subject.localeCompare(b.subject, 'fr') || a.title.localeCompare(b.title, 'fr'));

const out = {
  source: 'Programmes d’enseignement du second degré (ministère de l’Éducation nationale)',
  sourceUrl: `${PORTAL}/explore/dataset/${SETS[0]}/`,
  licence: 'Licence Ouverte 2.0 (Etalab)',
  fetchedAt: new Date().toISOString().slice(0, 10),
  items
};
writeFileSync(new URL('../web/public/programmes-officiels.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`${items.length} programmes écrits dans web/public/programmes-officiels.json`);
