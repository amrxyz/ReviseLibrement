// Essai de bout en bout contre un Worker lancé (wrangler dev ou déployé) :
//   node scripts/smoke-worker.mjs http://127.0.0.1:8787 <INVITE_CODE> [--pdf "dossier/fichier.pdf"]
// Crée un compte jetable, lit du contenu, répond à une question, vérifie l'isolation et la protection des PDF.
const [base, invite] = process.argv.slice(2);
const pdf = process.argv.includes('--pdf') ? process.argv[process.argv.indexOf('--pdf') + 1] : null;
if (!base) { console.error('usage : smoke-worker.mjs <url> <code d\'invitation> [--pdf sujet/fichier.pdf]'); process.exit(2); }

// Sur une base vide, le premier compte créé devient administrateur : on n'exécute donc cet essai que sur une instance locale.
if (!process.argv.includes('--allow-remote') && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error('Refusé : cet essai crée un compte (le premier compte d’une base vide est administrateur). Utilise une instance locale (wrangler dev).');
  process.exit(2);
}

let cookie = '';
let failures = 0;
const check = (name, ok, extra = '') => { console.log(ok ? '✓' : '✗', name, ok ? '' : extra); if (!ok) failures++; };
async function api(path, { method = 'GET', body, jar = true, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(jar && cookie ? { cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  return res;
}

const stamp = Date.now();
const username = `smoke${stamp}`.slice(0, 24);

check('santé', (await api('/api/health')).status === 200);
check('API protégée sans session', (await api('/api/subjects', { jar: false })).status === 401);
check('PDF refusé sans session', (await api('/api/sources/matiere/x.pdf', { jar: false })).status === 401);

const reg = await api('/api/auth/register', { method: 'POST', body: { username, password: 'Zq9!vTrp4Wm2xLe', inviteCode: invite } });
const regBody = await reg.json().catch(() => ({}));
check('inscription', reg.status === 201 || reg.status === 200, `HTTP ${reg.status}`);
check('code de récupération remis', /^([A-Z0-9]{4}-){4}[A-Z0-9]{4}$/.test(regBody.recoveryCode ?? ''));
const me = await (await api('/api/auth/me')).json();
check('session ouverte (cookie)', me.user?.username === username, JSON.stringify(me));

const subjects = await (await api('/api/subjects')).json();
check('matières chargées', subjects.subjects?.length >= 1, `${subjects.subjects?.length}`);
const sub = subjects.subjects.find((s) => s.stats.counts.chapters > 0) ?? subjects.subjects[0];
const detail = await (await api(`/api/subjects/${sub.id}`)).json();
check('chapitres de la matière', detail.chapters?.length > 0);
const ch = await (await api(`/api/chapters/${detail.chapters[0].id}`)).json();
check('chapitre complet', ch.chapter?.sections?.length > 0);
// Un mot du titre du chapitre lu : la recherche vaut pour n'importe quel contenu.
const word = String(ch.chapter.title).split(/[^\p{L}]+/u).sort((a, b) => b.length - a.length)[0];
const search = await (await api(`/api/search?q=${encodeURIComponent(word)}`)).json();
check('recherche plein texte', search.results?.length > 0);

const quiz = await (await api(`/api/quiz/session?subject=${sub.id}`)).json();
const question = quiz.questions?.[0];
const rev = await api('/api/quiz/answer', { method: 'POST', body: { questionId: question?.id, response: 0 } });
check('réponse à une question (écriture en base)', rev.status === 200, `HTTP ${rev.status} ${await rev.text()}`);
const plan = await api('/api/plan');
check('plan du jour', plan.status === 200);
check('classement', (await api('/api/leaderboard')).status === 200);

const prog = await api(`/api/chapters/${ch.chapter.id}/progress`, { method: 'PUT', body: { status: 'done' } });
check('progression de chapitre', prog.status === 200);

if (pdf) {
  const [, ...rest] = pdf.split('/');
  const sid = process.argv.includes('--subject') ? process.argv[process.argv.indexOf('--subject') + 1] : subjects.subjects[0].id;
  const url = `/api/sources/${sid}/${rest.join('/')}`;
  const r = await api(url);
  check('PDF servi', r.status === 200 && r.headers.get('content-type') === 'application/pdf', `HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  check('PDF valide (%PDF)', String.fromCharCode(...buf.slice(0, 4)) === '%PDF', `${buf.length} octets`);
  const part = await api(url, { headers: { range: 'bytes=0-99' } });
  check('PDF par morceaux (206)', part.status === 206 && (await part.arrayBuffer()).byteLength === 100, `HTTP ${part.status}`);
}
check('traversée de dossier refusée', (await api(`/api/sources/${sub.id}/..%2f..%2fsecret.pdf`)).status === 404);

const out = await api('/api/auth/logout', { method: 'POST' });
check('déconnexion', out.status === 200);
check('session fermée', (await api('/api/subjects')).status === 401);
const back = await api('/api/auth/login', { method: 'POST', body: { username, password: 'Zq9!vTrp4Wm2xLe' } });
check('reconnexion (hash du mot de passe relu)', back.status === 200, `HTTP ${back.status} ${await back.text()}`);
const bad = await api('/api/auth/login', { method: 'POST', body: { username, password: 'mauvais-mot-de-passe' }, jar: false });
check('mauvais mot de passe refusé', bad.status === 401);

// Suppression du compte jetable : prouve aussi les suppressions en cascade (clés étrangères du Durable Object).
const del = await api('/api/auth/me/delete', { method: 'POST', body: { password: 'Zq9!vTrp4Wm2xLe' } });
console.log(del.status === 200 ? '· compte jetable supprimé' : `· suppression du compte: HTTP ${del.status} (${await del.text()})`);

console.log(failures ? `\n${failures} échec(s)` : '\nTout passe.');
process.exit(failures ? 1 : 0);
