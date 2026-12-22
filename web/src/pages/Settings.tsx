import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, applyTheme } from '../auth';
import { api, ApiError, type Settings } from '../api';
import { Icon } from '../components/Icon';
import { Notice } from '../components/ui';
import { RecoveryCode } from '../components/RecoveryCode';
import { NotificationsSettings } from '../components/NotificationsSettings';
import { adviceEnabled, setAdviceEnabled } from '../agent/advice';

type Flash = { tone: 'green' | 'red'; text: string } | null;

export function SettingsPage() {
  const { user, settings, refresh, logout } = useAuth();
  const [flash, setFlash] = useState<Record<string, Flash>>({});
  const set = (k: string, f: Flash) => setFlash((x) => ({ ...x, [k]: f }));
  /** Nouveau code de récupération, montré une seule fois. */
  const [newCode, setNewCode] = useState<string | null>(null);
  const [advice, setAdvice] = useState(adviceEnabled);
  if (!user || !settings) return null;

  async function saveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const displayName = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    try {
      await api.patch('/auth/me', { displayName });
      await refresh();
      set('profile', { tone: 'green', text: 'Nom affiché enregistré.' });
    } catch (err) {
      set('profile', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  async function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      dailyMinutes: Number(f.get('daily')),
      newPerDay: settings!.new_per_day,
      desiredRetention: Number(f.get('retention')) / 100,
      theme: String(f.get('theme')) as Settings['theme']
    };
    try {
      await api.put('/auth/me/settings', body);
      applyTheme(body.theme);
      await refresh();
      set('settings', { tone: 'green', text: 'Réglages enregistrés. Le plan est recalculé.' });
    } catch (err) {
      set('settings', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (String(f.get('next')) !== String(f.get('again'))) {
      set('pw', { tone: 'red', text: 'Les deux nouveaux mots de passe ne sont pas identiques.' });
      return;
    }
    try {
      await api.post('/auth/me/password', { current: String(f.get('current')), next: String(f.get('next')) });
      form.reset();
      set('pw', { tone: 'green', text: 'Mot de passe changé. Tes autres appareils sont déconnectés.' });
    } catch (err) {
      set('pw', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  async function regenerateCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (user!.hasRecoveryCode && !window.confirm('Générer un nouveau code ? L’ancien cessera immédiatement de fonctionner.')) return;
    try {
      const r = await api.post<{ recoveryCode: string }>('/auth/me/recovery-code', { password: String(new FormData(form).get('password')) });
      form.reset();
      setNewCode(r.recoveryCode);
      set('code', null);
      await refresh();
    } catch (err) {
      set('code', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  /** Classement : on y figure par défaut, on en sort d'un clic, et le choix est enregistré côté serveur. */
  async function toggleLeaderboard(optOut: boolean) {
    try {
      await api.put('/auth/me/leaderboard', { optOut });
      await refresh();
      set('board', { tone: 'green', text: optOut ? 'Tu ne figures plus au classement.' : 'Tu figures de nouveau au classement.' });
    } catch (err) {
      set('board', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  async function deleteAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!window.confirm('Supprimer définitivement ton compte et toute ta progression ?')) return;
    try {
      await api.post('/auth/me/delete', { password: String(new FormData(e.currentTarget).get('password')) });
      await logout();
    } catch (err) {
      set('del', { tone: 'red', text: err instanceof ApiError ? err.message : 'Échec.' });
    }
  }

  return (
    <div className="page page--narrow">
      <header className="page__head"><div><h1>Réglages</h1><p className="page__lede">Connecté en tant que <strong>{user.username}</strong></p></div></header>

      <section className="sheet" aria-labelledby="s-prof">
        <div className="sheet__head"><h2 id="s-prof">Profil</h2></div>
        <form className="form-grid" onSubmit={saveProfile}>
          <div className="field"><label htmlFor="login-name">Pseudo de connexion</label><input id="login-name" className="input" value={user.username} readOnly aria-readonly="true" /><span className="hint">C’est avec lui que tu te connectes ; il ne change pas.</span></div>
          <div className="field"><label htmlFor="name">Nom affiché</label><input id="name" name="name" className="input" defaultValue={user.displayName} maxLength={60} required /><span className="hint">Ce que voient les autres dans le classement.</span></div>
          <div className="form-grid__actions"><button className="btn">Enregistrer</button>{flash.profile && <Notice tone={flash.profile.tone}>{flash.profile.text}</Notice>}</div>
        </form>
      </section>

      <section className="sheet" aria-labelledby="s-pw">
        <div className="sheet__head"><h2 id="s-pw">Changer mon mot de passe</h2></div>
        <form className="form-grid" onSubmit={changePassword}>
          <div className="field"><label htmlFor="cur">Mot de passe actuel</label><input id="cur" name="current" type="password" className="input" autoComplete="current-password" required /></div>
          <div className="field"><label htmlFor="nxt">Nouveau mot de passe</label><input id="nxt" name="next" type="password" className="input" autoComplete="new-password" minLength={8} required /><span className="hint">8 caractères minimum. Une phrase de passe longue vaut mieux qu’un mot compliqué.</span></div>
          <div className="field"><label htmlFor="again">Confirme le nouveau mot de passe</label><input id="again" name="again" type="password" className="input" autoComplete="new-password" minLength={8} required /></div>
          <div className="form-grid__actions"><button className="btn btn--primary">Changer le mot de passe</button>{flash.pw && <Notice tone={flash.pw.tone}>{flash.pw.text}</Notice>}</div>
        </form>
      </section>

      <section className="sheet" aria-labelledby="s-code">
        <div className="sheet__head"><h2 id="s-code">Code de récupération</h2></div>
        {newCode ? (
          <RecoveryCode code={newCode} username={user.username} doneLabel="Terminé" onDone={() => { setNewCode(null); set('code', { tone: 'green', text: 'Nouveau code enregistré. L’ancien ne fonctionne plus.' }); }} />
        ) : (
          <form className="form-grid" onSubmit={regenerateCode}>
            <p className="muted">
              <Icon name="lock" /> Sans adresse e-mail, ce code est le seul moyen de rouvrir ton compte si tu oublies ton mot de passe (« Mot de passe oublié ? » sur la page de connexion).
              {user.hasRecoveryCode ? ' Tu en as un ; il n’est plus affichable. Si tu l’as perdu, génères-en un nouveau.' : ' Ton compte n’en a pas encore : génère-le maintenant et garde-le précieusement.'}
            </p>
            <div className="field"><label htmlFor="rc-pw">Confirme avec ton mot de passe</label><input id="rc-pw" name="password" type="password" className="input" autoComplete="current-password" required /></div>
            <div className="form-grid__actions"><button className="btn">{user.hasRecoveryCode ? 'Générer un nouveau code' : 'Générer mon code de récupération'}</button>{flash.code && <Notice tone={flash.code.tone}>{flash.code.text}</Notice>}</div>
          </form>
        )}
      </section>

      <section className="sheet" aria-labelledby="s-work">
        <div className="sheet__head"><h2 id="s-work">Rythme de travail</h2></div>
        <form className="form-grid" onSubmit={saveSettings}>
          <div className="field"><label htmlFor="daily">Temps de révision par jour (min)</label><input id="daily" name="daily" type="number" min={10} max={600} step={5} className="input num" defaultValue={settings.daily_minutes} required /><span className="hint">Réparti entre les matières selon leur coefficient, tes points faibles et la date des DS.</span></div>
          <div className="field"><label htmlFor="retention">Rétention visée (%)</label><input id="retention" name="retention" type="number" min={75} max={97} className="input num" defaultValue={Math.round(settings.desired_retention * 100)} required /><span className="hint">90 % : un exercice revient quand tu as encore 9 chances sur 10 de le réussir. Plus haut = des retours plus fréquents.</span></div>
          <div className="field"><label htmlFor="theme">Apparence</label>
            <select id="theme" name="theme" className="select" defaultValue={settings.theme}>
              <option value="auto">Suivre le système</option>
              <option value="light">Papier millimétré (clair)</option>
              <option value="dark">Noir profond (sombre)</option>
            </select>
          </div>
          <div className="form-grid__actions"><button className="btn btn--primary">Enregistrer</button>{flash.settings && <Notice tone={flash.settings.tone}>{flash.settings.text}</Notice>}</div>
        </form>
      </section>

      <section className="sheet" aria-labelledby="s-agent">
        <div className="sheet__head"><h2 id="s-agent">Conseils de l’agent</h2></div>
        <div className="form-grid">
          <label className="switch-row">
            <input type="checkbox" checked={advice} onChange={(e) => { setAdvice(e.target.checked); setAdviceEnabled(e.target.checked); }} />
            <span>Laisser l’agent me conseiller de lui-même</span>
          </label>
          <span className="hint">Quand tu bloques sur une étape, enchaînes les erreurs, ouvres une fiche pour la première fois ou approches d’un examen, il le fait savoir : la lumière fait le tour de l’écran et une bulle te propose son aide. Jamais pendant un QCM, et au plus un conseil toutes les 20 minutes.</span>
        </div>
      </section>

      <section className="sheet" aria-labelledby="s-offline">
        <div className="sheet__head"><h2 id="s-offline">Hors connexion</h2></div>
        <p className="muted">Télécharge tout le site ou seulement certaines matières (fiches, exercices, examens, PDF) pour les lire sans réseau.</p>
        <div className="row-actions"><Link className="btn" to="/hors-ligne"><Icon name="download" /> Choisir les matières à télécharger</Link></div>
      </section>

      <NotificationsSettings />

      <section className="sheet" aria-labelledby="s-board">
        <div className="sheet__head"><h2 id="s-board">Classement</h2><span className="muted">Visible par tous les étudiants du site</span></div>
        <div className="form-grid">
          <p className="muted">
            <Icon name="users" /> Le <Link to="/classement">classement</Link> compare le travail abattu, la régularité et la maîtrise mesurée.
            Ton nom affiché et ton score y apparaissent, jamais ta progression détaillée.
          </p>
          <div className="form-grid__actions">
            <button type="button" className="btn" onClick={() => void toggleLeaderboard(settings.leaderboard_opt_out !== 1)}>
              <Icon name={settings.leaderboard_opt_out === 1 ? 'check' : 'x'} />
              {settings.leaderboard_opt_out === 1 ? 'Rejoindre le classement' : 'Me retirer du classement'}
            </button>
            <span className="hint">{settings.leaderboard_opt_out === 1
              ? user?.role === 'admin'
                ? 'Tu es actuellement hors classement : tu n’apparais pas, mais en tant qu’administrateur tu vois quand même la liste.'
                : 'Tu es actuellement hors classement : tu n’apparais pas, et tu ne vois pas les autres.'
              : user?.role === 'admin'
                ? 'Retire-toi à tout moment : les autres ne te verront plus, mais tu garderas l’accès à la liste.'
                : 'Retire-toi à tout moment : ton retrait masque aussi la liste pour toi.'}</span>
            {flash.board && <Notice tone={flash.board.tone}>{flash.board.text}</Notice>}
          </div>
        </div>
      </section>

      <section className="sheet sheet--danger" aria-labelledby="s-del">
        <div className="sheet__head"><h2 id="s-del">Supprimer mon compte</h2></div>
        <form className="form-grid" onSubmit={deleteAccount}>
          <p className="muted"><Icon name="errors" /> Efface ton compte et toute ta progression (planning, exercices, erreurs, examens blancs). Les contenus communs ne sont pas touchés. Action définitive.</p>
          <div className="field"><label htmlFor="dp">Confirme avec ton mot de passe</label><input id="dp" name="password" type="password" className="input" autoComplete="current-password" required /></div>
          <div className="form-grid__actions"><button className="btn btn--danger">Supprimer définitivement</button>{flash.del && <Notice tone={flash.del.tone}>{flash.del.text}</Notice>}</div>
        </form>
      </section>
    </div>
  );
}
