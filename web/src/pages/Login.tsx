import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError, type SignupConfig } from '../api';
import { Notice } from '../components/ui';
import { RecoveryCode } from '../components/RecoveryCode';
import { NotificationPrompt } from '../components/NotificationPrompt';
import { pushState, type PushState } from '../push';
import { useAuth } from '../auth';
import { Icon } from '../components/Icon';
import SITE from '../site.json';

type Mode = 'login' | 'register' | 'recover';

export function Login() {
  const { user, login, register, recover, loading } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [mode, setMode] = useState<Mode>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  /** Code de récupération à montrer avant d'entrer : « wait » le temps que le serveur réponde (évite la redirection trop rapide). */
  const [reveal, setReveal] = useState<'wait' | { code: string; username: string } | null>(null);
  /** Après le code de récupération : proposer d'activer les notifications (si l'appareil le permet). */
  const [offer, setOffer] = useState<PushState | null>(null);
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: () => api.get<SignupConfig>('/auth/config') });

  /* L'accès est réservé : l'inscription libre est fermée, sauf quand aucun compte n'existe encore (le premier administre). */
  const canRegister = !!cfg.data && (cfg.data.signupMode !== 'closed' || cfg.data.bootstrap);
  useEffect(() => {
    // Pas pendant la remise du code : le tout premier compte « ferme » l'inscription, l'écran ne doit pas changer sous les yeux.
    if (cfg.data && !canRegister && mode === 'register' && reveal === null) setMode('login');
  }, [cfg.data, canRegister, mode, reveal]);

  if (!loading && user && reveal === null) return <Navigate to={from} replace />;

  function go(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const username = String(f.get('username') ?? '').trim();
    const password = String(f.get('password') ?? '');
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(username, password);
        nav(from, { replace: true });
      } else if (mode === 'register') {
        setReveal('wait');
        const code = await register({ username, password, inviteCode: String(f.get('invite') ?? '').trim() || undefined });
        setReveal({ code, username });
      } else {
        const confirm = String(f.get('confirm') ?? '');
        if (password !== confirm) throw new ApiError(422, 'mismatch', 'Les deux mots de passe ne sont pas identiques.');
        setReveal('wait');
        const code = await recover({ username, recoveryCode: String(f.get('recoveryCode') ?? ''), password });
        setReveal({ code, username });
      }
    } catch (err) {
      setReveal(null);
      setError(err instanceof ApiError ? err.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  }

  const head = (
    <header className="auth__head">
      <svg viewBox="0 0 64 40" className="auth__mark" aria-hidden>
        <path d="M4 3v33h56" fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 12c10 0 12 21 22 21s13-12 26-12" fill="none" stroke="var(--blue)" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M50 4v30" stroke="var(--red)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <h1>{SITE.nom}</h1>
      <p className="muted">{SITE.accroche}</p>
    </header>
  );

  if (reveal && reveal !== 'wait') {
    const enter = () => nav(from, { replace: true });
    // Compte créé uniquement : la question des notifications se pose une fois le code gardé.
    const askNotifications = async () => {
      const state = mode === 'register' ? await pushState().catch(() => null) : null;
      if (state === 'off' || state === 'needs-install') setOffer(state);
      else enter();
    };
    return (
      <div className="auth">
        <div className="auth__sheet sheet">
          {head}
          {offer ? (
            <>
              <h2>Une dernière chose</h2>
              <NotificationPrompt state={offer} onDone={enter} laterLabel="Plus tard, entrer sur le site" />
            </>
          ) : (
            <>
              <h2>{mode === 'recover' ? 'Mot de passe changé' : 'Compte créé'} : garde ton code</h2>
              <RecoveryCode code={reveal.code} username={reveal.username} doneLabel={mode === 'register' ? 'Continuer' : 'Entrer sur le site'} onDone={() => void askNotifications()} />
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="auth">
      <div className="auth__sheet sheet">
        {head}

        {mode !== 'recover' && canRegister ? (
          <div className="segmented" role="tablist" aria-label="Accès">
            <button role="tab" aria-selected={mode === 'login'} onClick={() => go('login')}>Se connecter</button>
            <button role="tab" aria-selected={mode === 'register'} onClick={() => go('register')}>Créer un compte</button>
          </div>
        ) : mode !== 'recover' && cfg.data?.signupMode === 'closed' ? (
          <Notice tone="blue" title="Accès réservé">
            L’inscription libre est fermée : ton compte est créé par l’administrateur. Demande-lui ton pseudo et ton mot de passe provisoire, puis change-le dans Réglages.
          </Notice>
        ) : null}

        {mode === 'recover' && (
          <>
            <button type="button" className="btn btn--quiet btn--sm auth__back" onClick={() => go('login')}><Icon name="chevronLeft" />Retour à la connexion</button>
            <Notice tone="blue" title="Mot de passe oublié">
              Entre ton pseudo, le code de récupération reçu à l’inscription et ton nouveau mot de passe. Un nouveau code te sera alors remis.
            </Notice>
          </>
        )}

        <form onSubmit={submit} className="auth__form" noValidate={false}>
          <div className="field">
            <label htmlFor="username">Pseudo</label>
            <input
              id="username" name="username" className="input" autoComplete="username" required autoFocus
              minLength={mode === 'register' ? 3 : undefined} maxLength={mode === 'register' ? 24 : 160}
              pattern={mode === 'register' ? '[A-Za-z0-9][A-Za-z0-9._\\-]*' : undefined}
              autoCapitalize="none" spellCheck={false}
            />
            {mode === 'register' && <span className="hint">3 à 24 caractères : lettres, chiffres, point, tiret. Visible dans le classement. Aucune adresse e-mail demandée.</span>}
          </div>
          {mode === 'recover' && (
            <div className="field">
              <label htmlFor="recoveryCode">Code de récupération</label>
              <input id="recoveryCode" name="recoveryCode" className="input mono" autoComplete="off" required placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" spellCheck={false} />
            </div>
          )}
          <div className="field">
            <label htmlFor="password">{mode === 'recover' ? 'Nouveau mot de passe' : 'Mot de passe'}</label>
            <div className="input-group">
              <input id="password" name="password" type={showPw ? 'text' : 'password'} className="input" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? undefined : 8} />
              {/* onMouseDown : le champ garde le focus (sur téléphone, sinon le clavier se ferme, la page se redimensionne et le clic est perdu) */}
              <button type="button" className="btn btn--quiet btn--sm input-group__btn" onMouseDown={(e) => e.preventDefault()} onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={showPw}>
                <Icon name={showPw ? 'lock' : 'eye'} />
              </button>
            </div>
            {mode !== 'login' && <span className="hint">8 caractères minimum. Une phrase de passe longue vaut mieux qu’un mot compliqué.</span>}
          </div>
          {mode === 'recover' && (
            <div className="field">
              <label htmlFor="confirm">Confirme le nouveau mot de passe</label>
              <input id="confirm" name="confirm" type={showPw ? 'text' : 'password'} className="input" autoComplete="new-password" required minLength={8} />
            </div>
          )}
          {mode === 'register' && cfg.data?.inviteRequired && (
            <div className="field">
              <label htmlFor="invite">Code d’invitation</label>
              <input id="invite" name="invite" className="input" autoComplete="off" required />
              <span className="hint">Demande-le à la personne qui héberge la plateforme.</span>
            </div>
          )}
          {error && <p className="form-error" role="alert"><Icon name="errors" /> {error}</p>}
          <button className="btn btn--primary btn--lg" disabled={busy}>
            {busy ? 'Un instant…' : mode === 'login' ? 'Se connecter' : mode === 'register' ? 'Créer mon compte' : 'Changer mon mot de passe'}
          </button>
        </form>

        {mode === 'login' && (
          <p className="auth__links"><button type="button" onClick={() => go('recover')}>Mot de passe oublié ?</button></p>
        )}

        <footer className="auth__foot faint">
          Ta progression, tes erreurs et ton plan sont personnels. Seuls le contenu des cours, les dates des contrôles et le classement sont partagés.
        </footer>
      </div>
    </div>
  );
}
