import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AdminUser, type ContentHealth, type InviteInfo, type Report, type Role } from '../api';
import { useAdminUsers, useSubjects } from '../hooks';
import { Icon } from '../components/Icon';
import { Empty, ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

const DURATIONS: { min: number; label: string }[] = [
  { min: 15, label: '15 minutes' }, { min: 60, label: '1 heure' }, { min: 360, label: '6 heures' },
  { min: 1440, label: '24 heures' }, { min: 10_080, label: '7 jours' }, { min: 43_200, label: '30 jours' }
];
const PEOPLE = [1, 2, 3, 5, 10, 20, 50, 100];

const durationLabel = (min: number): string => DURATIONS.find((d) => d.min === min)?.label ?? (min % 1440 === 0 ? `${min / 1440} jours` : min % 60 === 0 ? `${min / 60} heures` : `${min} minutes`);

/** Compte à rebours lisible : « 12:34 », « 3 h 05 » ou « 2 j 04 h ». */
function countdownLabel(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400), h = Math.floor((s % 86_400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d} j ${String(h).padStart(2, '0')} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Code d'invitation : l'administrateur règle la durée de validité et le nombre de personnes qui peuvent s'en servir.
 * Un nouveau code se crée tout seul quand le code en cours est épuisé ou périmé, avec les mêmes réglages.
 */
function InviteCard() {
  const qc = useQueryClient();
  const invite = useQuery({
    queryKey: ['admin-invite'],
    queryFn: () => api.get<InviteInfo>('/admin/invite'),
    refetchInterval: 5_000
  });
  const [ttl, setTtl] = useState<number | null>(null);
  const [people, setPeople] = useState<number | null>(null);
  const settings = invite.data?.settings;
  const ttlValue = ttl ?? settings?.ttlMinutes ?? 60;
  const peopleValue = people ?? settings?.maxUses ?? 1;
  const dirty = !!settings && (ttlValue !== settings.ttlMinutes || peopleValue !== settings.maxUses);
  const [flash, setFlash] = useState<string | null>(null);

  const done = (r: InviteInfo, message: string): void => {
    qc.setQueryData(['admin-invite'], r);
    setTtl(null);
    setPeople(null);
    setFlash(message);
    window.setTimeout(() => setFlash(null), 3500);
  };
  const rotate = useMutation({
    mutationFn: () => api.post<InviteInfo>('/admin/invite/rotate', { ttlMinutes: ttlValue, maxUses: peopleValue }),
    onSuccess: (r) => done(r, 'Nouveau code créé : l’ancien ne marche plus.')
  });
  const save = useMutation({
    mutationFn: () => api.put<InviteInfo>('/admin/invite/settings', { ttlMinutes: ttlValue, maxUses: peopleValue }),
    onSuccess: (r) => done(r, 'Réglages enregistrés pour les prochains codes.')
  });

  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = invite.data ? Math.max(0, invite.data.invite.expiresAt - now) : 0;
  // Le code a expiré entre deux relevés : on en demande tout de suite un nouveau.
  useEffect(() => {
    if (invite.data && left === 0 && !invite.isFetching) void invite.refetch();
  }, [invite, left]);

  const ttlOptions = settings && !DURATIONS.some((d) => d.min === ttlValue) ? [...DURATIONS, { min: ttlValue, label: durationLabel(ttlValue) }].sort((a, b) => a.min - b.min) : DURATIONS;
  const peopleOptions = PEOPLE.includes(peopleValue) ? PEOPLE : [...PEOPLE, peopleValue].sort((a, b) => a - b);
  const cur = invite.data?.invite;

  return (
    <section className="sheet" aria-labelledby="invite">
      <div className="sheet__head">
        <h2 id="invite">Code d’invitation</h2>
        {cur && <span className="muted mono">expire dans {countdownLabel(left)}</span>}
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Tu choisis combien de temps un code reste valable et combien de personnes peuvent s’en servir. Quand il est épuisé ou périmé,
        un nouveau est créé tout seul avec les mêmes réglages.
      </p>
      {invite.isLoading && <Spinner />}
      {invite.error && <ErrorNote error={invite.error} />}
      {invite.data && cur && (
        <>
          <div className="row-actions" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <strong className="mono" style={{ fontSize: '1.6rem', letterSpacing: '0.12em' }} aria-label="Code d’invitation en cours">{cur.code}</strong>
            <button
              className="btn btn--sm"
              onClick={() => {
                void navigator.clipboard?.writeText(cur.code).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? 'Copié' : 'Copier'}
            </button>
            <span className="badge badge--kind">{cur.uses} / {cur.maxUses} personne{cur.maxUses > 1 ? 's' : ''}</span>
          </div>

          <form className="form-grid invite__form" onSubmit={(e) => { e.preventDefault(); rotate.mutate(); }}>
            <div className="field">
              <label htmlFor="inv-ttl">Valable</label>
              <select id="inv-ttl" className="select" value={ttlValue} onChange={(e) => setTtl(Number(e.target.value))}>
                {ttlOptions.map((d) => <option key={d.min} value={d.min}>{d.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="inv-people">Nombre de personnes</label>
              <select id="inv-people" className="select" value={peopleValue} onChange={(e) => setPeople(Number(e.target.value))}>
                {peopleOptions.map((n) => <option key={n} value={n}>{n === 1 ? '1 personne' : `${n} personnes`}</option>)}
              </select>
            </div>
            <div className="form-grid__actions">
              <button className="btn btn--primary" disabled={rotate.isPending}><Icon name="refresh" />Renouveler maintenant</button>
              {dirty && <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Enregistrer sans renouveler</button>}
              {flash && <Notice tone="green">{flash}</Notice>}
              {(rotate.error || save.error) && <span className="form-error" role="alert">{((rotate.error ?? save.error) as Error).message}</span>}
            </div>
          </form>
          <p className="hint" style={{ marginTop: 0 }}>
            « Renouveler maintenant » invalide le code en cours (par exemple s’il a été transmis à la mauvaise personne) et applique ces réglages à celui-ci et aux suivants.
            Réglages en place : {durationLabel(invite.data.settings.ttlMinutes)}, {invite.data.settings.maxUses} personne{invite.data.settings.maxUses > 1 ? 's' : ''}.
          </p>

          {(ttlValue > 1440 || peopleValue > 10) && (
            <Notice tone="amber" title="Code durable ou très partagé">
              Plus un code reste valable longtemps et plus il circule, plus il a de chances d’être transmis à quelqu’un que tu ne connais pas.
              Renouvelle-le dès que les personnes prévues se sont inscrites.
            </Notice>
          )}

          {invite.data.recent.length > 0 && (
            <p className="faint" style={{ marginBottom: 0 }}>
              Derniers inscrits : {invite.data.recent.map((r) => `${r.usedBy ?? 'compte supprimé'} (${new Date(r.usedAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})`).join(' · ')}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function AdminPage() {
  const subjects = useSubjects();
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.get<ContentHealth>('/admin/content-health') });
  const reports = useQuery({ queryKey: ['reports'], queryFn: async () => (await api.get<{ reports: Report[] }>('/admin/reports')).reports });
  const qc = useQueryClient();
  const setStatus = useMutation({
    mutationFn: (v: { id: number; status: Report['status'] }) => api.patch(`/admin/reports/${v.id}`, { status: v.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reports'] })
  });

  /* Comptes : l'inscription libre est fermée, c'est ici que l'accès s'ouvre. */
  const users = useAdminUsers();
  const [handoff, setHandoff] = useState<{ username: string; password: string; recoveryCode?: string } | null>(null);
  const refreshUsers = () => void qc.invalidateQueries({ queryKey: ['admin-users'] });
  const createAccount = useMutation({
    mutationFn: (b: { username: string; role: Role }) => api.post<{ user: AdminUser; password: string; recoveryCode: string }>('/admin/users', b),
    onSuccess: (r) => {
      setHandoff({ username: r.user.username, password: r.password, recoveryCode: r.recoveryCode });
      refreshUsers();
    }
  });
  const resetPassword = useMutation({
    mutationFn: (v: { id: number; username: string }) => api.post<{ password: string }>(`/admin/users/${v.id}/password`),
    onSuccess: (r, v) => setHandoff({ username: v.username, password: r.password })
  });
  const changeRole = useMutation({
    mutationFn: (v: { id: number; role: Role }) => api.patch(`/admin/users/${v.id}`, { role: v.role }),
    onSuccess: refreshUsers
  });
  const removeAccount = useMutation({
    mutationFn: (id: number) => api.post(`/admin/users/${id}/delete`),
    onSuccess: refreshUsers
  });

  function submitAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    createAccount.mutate({
      username: String(f.get('username') ?? '').trim(),
      role: String(f.get('role')) === 'admin' ? 'admin' : 'student'
    });
    form.reset();
  }

  if (health.isLoading || reports.isLoading || subjects.isLoading || users.isLoading) return <div className="page"><Spinner /></div>;
  if (health.error || reports.error || users.error || !health.data || !reports.data || !subjects.data || !users.data) {
    return <div className="page"><ErrorNote error={health.error ?? reports.error ?? users.error} /></div>;
  }
  const h = health.data;
  const errors = h.findings.filter((f) => f.level === 'error');
  const warns = h.findings.filter((f) => f.level === 'warn');
  const open = reports.data.filter((r) => r.status === 'open');

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1>Administration</h1>
          <p className="page__lede">Fiabilité du contenu, signalements des étudiants, et dates des DS (page <Link to="/planning#ds">Planning</Link>).</p>
        </div>
      </header>

      <InviteCard />

      <section className="sheet" aria-labelledby="accounts">
        <div className="sheet__head">
          <h2 id="accounts">Comptes</h2>
          <span className="muted mono">{users.data.length} compte{users.data.length > 1 ? 's' : ''}</span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Le site est fermé à l’inscription libre : seules les personnes dont tu crées le compte peuvent entrer. Le mot de passe
          provisoire ne s’affiche qu’une fois — transmets-le par un canal sûr, et chacun le change dans ses réglages.
        </p>
        {handoff && (
          <Notice
            tone="green"
            title="Identifiants provisoires — à noter maintenant"
            action={<button className="btn btn--quiet btn--sm" onClick={() => setHandoff(null)}>J’ai noté</button>}
          >
            <span className="mono">{handoff.username}</span> · mot de passe <strong className="mono">{handoff.password}</strong>{handoff.recoveryCode && <> · code de récupération <strong className="mono">{handoff.recoveryCode}</strong></>}
          </Notice>
        )}
        <form className="form-grid" onSubmit={submitAccount}>
          <div className="field"><label htmlFor="new-username">Pseudo</label><input id="new-username" name="username" className="input" autoComplete="off" minLength={3} maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" required /></div>
          <div className="field">
            <label htmlFor="new-role">Rôle</label>
            <select id="new-role" name="role" className="select" defaultValue="student">
              <option value="student">Étudiant</option>
              <option value="admin">Administrateur</option>
            </select>
          </div>
          <div className="form-grid__actions">
            <button className="btn btn--primary" disabled={createAccount.isPending}><Icon name="plus" />Créer le compte</button>
            {createAccount.error && <span className="form-error" role="alert">{(createAccount.error as Error).message}</span>}
          </div>
        </form>
        <table className="sources">
          <thead>
            <tr><th>Compte</th><th>Rôle</th><th className="num">Activité</th><th>Dernière connexion</th><th /></tr>
          </thead>
          <tbody>
            {users.data.map((u) => (
              <tr key={u.id}>
                <td>
                  <strong>{u.displayName}</strong>{u.isMe && <span className="badge badge--kind">toi</span>}
                  <div className="faint mono">{u.username}</div>
                </td>
                <td>
                  <select
                    className="select"
                    value={u.role}
                    aria-label={`Rôle de ${u.displayName}`}
                    onChange={(e) => changeRole.mutate({ id: u.id, role: e.target.value === 'admin' ? 'admin' : 'student' })}
                  >
                    <option value="student">Étudiant</option>
                    <option value="admin">Administrateur</option>
                  </select>
                </td>
                <td className="num faint mono">{u.activity.reviews} rév. · {u.activity.questions} q. · {u.activity.exercises} exo</td>
                <td className="faint">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString('fr-FR') : 'jamais connecté'}</td>
                <td className="row-actions">
                  <button className="btn btn--sm btn--quiet" onClick={() => resetPassword.mutate({ id: u.id, username: u.username })}>Nouveau mot de passe</button>
                  {!u.isMe && (
                    <button
                      className="btn btn--sm btn--quiet"
                      onClick={() => { if (window.confirm(`Supprimer le compte de ${u.displayName} et toute sa progression ?`)) removeAccount.mutate(u.id); }}
                    >
                      Supprimer
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {(changeRole.error ?? removeAccount.error ?? resetPassword.error) && (
          <Notice tone="red">{((changeRole.error ?? removeAccount.error ?? resetPassword.error) as Error).message}</Notice>
        )}
      </section>

      <section className="sheet" aria-labelledby="h1">
        <div className="sheet__head"><h2 id="h1">Traçabilité du contenu</h2><span className="muted mono">{h.totals.chapters} chap. · {h.totals.questions} QCM · {h.totals.exercises} exos</span></div>
        {errors.length === 0 ? (
          <Notice tone="green" title="Toutes les sources et citations vérifiées">Chaque élément publié pointe vers une page réelle et ses citations figurent bien dans le PDF{warns.length ? ` (${warns.length} avertissement${warns.length > 1 ? 's' : ''})` : ''}.</Notice>
        ) : (
          <Notice tone="red" title={`${errors.length} problème${errors.length > 1 ? 's' : ''} de traçabilité`}>Voir la liste ci-dessous. Ces éléments ne devraient pas être publiés tant qu’ils ne sont pas corrigés.</Notice>
        )}
        {[...errors, ...warns].length > 0 && (
          <ul className="findings">
            {[...errors, ...warns].slice(0, 80).map((f, i) => (
              <li key={i} className={`finding finding--${f.level}`}><span className="badge badge--kind">{f.level === 'error' ? 'Erreur' : 'Avert.'}</span><span className="mono">{f.where}</span><span>{f.msg}</span></li>
            ))}
          </ul>
        )}
        {h.coverage.length > 0 && (
          <table className="sources">
            <thead><tr><th>Matière</th><th className="num">Éléments</th><th className="num">Sourcés</th><th className="num">Pages citées</th></tr></thead>
            <tbody>
              {h.coverage.map((c) => {
                const s = subjects.data!.find((x) => x.id === c.subject);
                return <tr key={c.subject}><td>{s ? <SubjectTag subject={s} to={`/matieres/${s.id}`} /> : c.subject}</td><td className="num mono">{c.items}</td><td className="num mono">{c.cited}</td><td className="num mono">{c.pagesCited} / {c.pagesTotal}</td></tr>;
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="sheet" aria-labelledby="h2">
        <div className="sheet__head"><h2 id="h2">Signalements</h2><span className="muted mono">{open.length} ouvert{open.length > 1 ? 's' : ''}</span></div>
        {reports.data.length === 0 ? (
          <Empty title="Aucun signalement">Les étudiants peuvent signaler une erreur sous chaque fiche, question ou solution.</Empty>
        ) : (
          <ul className="reports">
            {reports.data.map((r) => (
              <li key={r.id} className={`report-row report-row--${r.status}`}>
                <div>
                  <p className="mono faint">{r.itemType} · {r.itemId}</p>
                  <p>{r.message}</p>
                  <p className="faint">{r.author ?? 'compte supprimé'} · {new Date(r.createdAt).toLocaleDateString('fr-FR')}</p>
                </div>
                <div className="row-actions">
                  {r.status === 'open' ? (
                    <>
                      <button className="btn btn--sm" onClick={() => setStatus.mutate({ id: r.id, status: 'fixed' })}>Corrigé</button>
                      <button className="btn btn--sm btn--quiet" onClick={() => setStatus.mutate({ id: r.id, status: 'dismissed' })}>Écarter</button>
                    </>
                  ) : <span className="badge badge--kind">{r.status === 'fixed' ? 'Corrigé' : 'Écarté'}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
