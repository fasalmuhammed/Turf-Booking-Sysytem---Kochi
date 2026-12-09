import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, get, setApiToken, setUnauthorizedHandler } from '@/services/api';
import { loadServerUrl } from '@/services/config';
import { getItem, removeItem, setItem } from '@/services/storage';
import type { LoginResponse, Profile } from '@/types/api';

const TOKEN_KEY = 'claudex.session';

interface AuthState {
  /** true until the stored session has been checked */
  booting: boolean;
  token: string | null;
  profile: Profile | null;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: (opts?: { expired?: boolean }) => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** shown on the sign-in screen after the server ended the session */
  sessionNote: string | null;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sessionNote, setSessionNote] = useState<string | null>(null);

  const signOut = useCallback(async (opts: { expired?: boolean } = {}) => {
    const had = Boolean(token);
    // Short timeout: signing out must still work quickly when the server is unreachable.
    if (!opts.expired && had) await api('POST', '/auth/logout', undefined, { timeoutMs: 3000 }).catch(() => undefined);
    setApiToken(null);
    setToken(null);
    setProfile(null);
    setSessionNote(opts.expired ? 'Your session ended. Please sign in again.' : null);
    await removeItem(TOKEN_KEY);
  }, [token]);

  // restore the saved session on launch
  useEffect(() => {
    (async () => {
      await loadServerUrl();
      const saved = await getItem(TOKEN_KEY).catch(() => null);
      if (saved) {
        setApiToken(saved);
        try {
          const me = await get<Profile>('/me');
          setToken(saved);
          setProfile(me);
        } catch (err) {
          // offline: keep the session and let screens show the connection error
          if ((err as { status?: number }).status === 401) {
            setApiToken(null);
            await removeItem(TOKEN_KEY);
          } else setToken(saved);
        }
      }
      setBooting(false);
    })();
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOut({ expired: true }));
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  const signIn = useCallback(async (username: string, password: string) => {
    const res = await api<LoginResponse>('POST', '/auth/login', { username, password });
    setApiToken(res.token);
    await setItem(TOKEN_KEY, res.token);
    const { token: t, expiresAt: _e, ...p } = res;
    setSessionNote(null);
    setProfile(p);
    setToken(t);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    const me = await get<Profile>('/me').catch(() => null);
    if (me) setProfile(me);
  }, [token]);

  const value = useMemo(() => ({ booting, token, profile, signIn, signOut, refreshProfile, sessionNote }), [booting, token, profile, signIn, signOut, refreshProfile, sessionNote]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
