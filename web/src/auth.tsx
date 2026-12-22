import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Settings, type User } from './api';
import { markWelcomeTour } from './agent/welcome';
import { adoptOwner, clearPack, hasPack } from './offline';

interface Me { user: User; settings: Settings }

/** Dernier compte connu, pour ouvrir l'application sans attendre le réseau. */
const ME_KEY = 'rv-me';
function rememberMe(me: Me | null): void {
  try {
    if (me) localStorage.setItem(ME_KEY, JSON.stringify(me));
    else localStorage.removeItem(ME_KEY);
  } catch {
    /* stockage indisponible */
  }
}
function rememberedMe(): Me | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

interface AuthValue {
  user: User | null;
  settings: Settings | null;
  loading: boolean;
  login(username: string, password: string): Promise<void>;
  /** Crée le compte et renvoie le code de récupération, à montrer une seule fois. */
  register(input: { username: string; password: string; inviteCode?: string }): Promise<string>;
  /** Mot de passe oublié : pseudo + code de récupération + nouveau mot de passe. Renvoie le nouveau code de récupération. */
  recover(input: { username: string; recoveryCode: string; password: string }): Promise<string>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
  else root.removeAttribute('data-theme');
  // La barre d'état du téléphone suit le thème choisi (en « automatique », celui du système).
  const dark = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f5fb');
  try {
    localStorage.setItem('rv-theme', theme);
  } catch {
    /* stockage indisponible : le thème reste valable pour la session */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const me = await api.get<Me>('/auth/me');
        rememberMe(me);
        void adoptOwner(me.user.id);
        return me;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          rememberMe(null);
          return null;
        }
        // Sans réseau, on garde la session connue : le serveur revérifiera au retour de la connexion.
        if (e instanceof ApiError && e.status === 0) return rememberedMe();
        // Serveur en panne ou surchargé (5xx, 429) : le cookie est peut-être parfaitement valide, on ne renvoie pas
        // l'étudiant sur la page de connexion pour une erreur passagère. Le prochain /auth/me tranchera.
        if (e instanceof ApiError && (e.status >= 500 || e.status === 429)) {
          const kept = rememberedMe();
          if (kept || hasPack()) return kept;
        }
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: false
  });

  useEffect(() => {
    if (q.data?.settings) applyTheme(q.data.settings.theme);
  }, [q.data?.settings.theme]);

  // Les cartes et leur révision hors ligne ont disparu : on efface ce qu'elles avaient laissé sur l'appareil.
  useEffect(() => {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith('rv-pack:') || k.startsWith('rv-pending:')) localStorage.removeItem(k);
    } catch {
      /* stockage indisponible : rien à nettoyer */
    }
  }, []);

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, [qc]);

  const value = useMemo<AuthValue>(() => {
    /**
     * On vide le cache des données de l'ancien utilisateur, mais PAS la requête « me » : `qc.clear()` la détache
     * de l'observateur déjà monté, qui ne voit alors jamais l'utilisateur connecté (la page de connexion restait affichée).
     */
    const resetCache = (me: Me | null) => {
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
      rememberMe(me);
      if (me) void adoptOwner(me.user.id);
      qc.setQueryData(['me'], me);
    };
    return {
      user: q.data?.user ?? null,
      settings: q.data?.settings ?? null,
      loading: q.isLoading,
      async login(username, password) {
        await api.post('/auth/login', { username, password });
        resetCache(await api.get<Me>('/auth/me'));
      },
      async register(input) {
        const r = await api.post<{ recoveryCode: string }>('/auth/register', input);
        const me = await api.get<Me>('/auth/me');
        // Un nouveau compte : l'agent lui fera visiter l'application à son arrivée (agent/welcome.ts).
        markWelcomeTour(me.user.id);
        resetCache(me);
        return r.recoveryCode;
      },
      async recover(input) {
        const r = await api.post<{ recoveryCode: string }>('/auth/recover', input);
        resetCache(await api.get<Me>('/auth/me'));
        return r.recoveryCode;
      },
      async logout() {
        await api.post('/auth/logout');
        // Les PDF des enseignants ne restent pas sur l'appareil après la déconnexion.
        await clearPack();
        resetCache(null);
      },
      refresh
    };
  },
    [q.data, q.isLoading, qc, refresh]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth hors AuthProvider');
  return v;
}
