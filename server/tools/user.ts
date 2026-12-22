/**
 * Gestion des comptes en ligne de commande (pas d'e-mail de réinitialisation : c'est le code de récupération du compte,
 * ou à défaut l'administrateur, qui rouvre un compte).
 *   npm run user:create -- <pseudo> [student|admin]   crée un compte (mot de passe aléatoire et code de récupération affichés une fois)
 *   npm run user:reset  -- <pseudo>                   nouveau mot de passe aléatoire, déconnecte tous les appareils
 */
import { hashPassword, temporaryPassword as passphrase } from '../src/auth/password.ts';
import { generateRecoveryCode, hashRecoveryCode } from '../src/auth/recovery.ts';
import { destroyOtherSessions } from '../src/auth/session.ts';
import { one, run, tx } from '../src/db.ts';

const [cmd, nameArg, roleArg] = process.argv.slice(2);
const username = nameArg?.trim();

if (!cmd || !username) {
  console.log('usage : user:create <pseudo> [student|admin]  |  user:reset <pseudo>');
  process.exit(2);
}
const login = username.toLowerCase();

if (cmd === 'create') {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/.test(username)) {
    console.log(`pseudo invalide : ${username} (3 à 24 caractères : lettres, chiffres, point, tiret, tiret bas)`);
    process.exit(2);
  }
  if (one('SELECT 1 FROM users WHERE username = ?', login)) { console.log(`un compte existe déjà pour ${login}`); process.exit(1); }
  const role = roleArg === 'admin' ? 'admin' : 'student';
  const pw = passphrase();
  const recovery = generateRecoveryCode();
  const hash = await hashPassword(pw);
  tx(() => {
    const r = run('INSERT INTO users (username, display_name, password_hash, recovery_hash, role, created_at) VALUES (?,?,?,?,?,?)', login, username, hash, hashRecoveryCode(recovery), role, Date.now());
    run("INSERT INTO user_settings (user_id, theme) VALUES (?, 'light')", r.lastId);
  });
  console.log(`Compte créé : ${login} (${role})\nMot de passe : ${pw}\nCode de récupération : ${recovery}\nÀ conserver : le code ne sera plus affiché. Le mot de passe se change dans Réglages.`);
} else if (cmd === 'reset') {
  const u = one<{ id: number }>('SELECT id FROM users WHERE username = ?', login);
  if (!u) { console.log(`aucun compte pour ${login}`); process.exit(1); }
  const pw = passphrase();
  run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(pw), u.id);
  destroyOtherSessions(u.id, undefined);
  console.log(`Nouveau mot de passe pour ${login} : ${pw}\nTous ses appareils ont été déconnectés.`);
} else {
  console.log(`commande inconnue : ${cmd}`);
  process.exit(2);
}
