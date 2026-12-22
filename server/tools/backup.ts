/**
 * npm run db:backup [chemin]
 *
 * Copie à chaud de la base SQLite (progression, comptes, sessions). `VACUUM INTO` écrit un
 * fichier **cohérent** même serveur en marche et même journal WAL actif, contrairement à une
 * copie de `revise.db` à la main, qui peut emporter un état incomplet.
 *
 * Par défaut : `data/backups/revise-AAAAMMJJ-HHMM.db`. À copier ensuite hors de la machine
 * (ou à laisser dans un volume sauvegardé par l'hébergeur).
 */
import { mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config } from '../src/config.ts';
import { db } from '../src/db.ts';

if (process.env.DB_FILE === ':memory:') {
  console.error('DB_FILE=:memory: : il n’y a rien à sauvegarder.');
  process.exit(1);
}

const stamp = `${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}`;
const target = resolve(process.argv[2] ?? resolve(config.dbFile, '..', 'backups', `revise-${stamp}.db`));

mkdirSync(dirname(target), { recursive: true });
try {
  // VACUUM INTO n'accepte pas de paramètre lié : le chemin est échappé à la main.
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} catch (e) {
  console.error(`Sauvegarde impossible : ${(e as Error).message}`);
  process.exit(1);
}
const { size } = statSync(target);
console.log(`Sauvegarde écrite : ${target} (${(size / 1024 / 1024).toFixed(2)} Mo)`);
console.log('Restauration : arrêter le serveur, remplacer la base par ce fichier, redémarrer.');
