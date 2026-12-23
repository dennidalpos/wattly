import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, PASSWORD_CHANGE_EVENT, type UserInfo } from '../api/client';
import { tr } from '../i18n';


interface OrgInfo {
  orgName: string;
  orgSubtitle: string;
  /** Mappa degli indirizzi accesa in Impostazioni → Organizzazione */
  mapsEnabled: boolean;
  /** Indirizzo del logo dell'organizzazione (cambia quando cambia il logo), null senza logo. */
  logoUrl: string | null;
}

interface AuthCtx {
  user: UserInfo | null;
  org: OrgInfo;
  loading: boolean;
  login: (login: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Rilegge nome e logo dell'organizzazione (dopo averli cambiati). */
  reloadOrg: () => Promise<void>;
}

const DEFAULT_ORG: OrgInfo = { orgName: 'Wattly', orgSubtitle: '', logoUrl: null, mapsEnabled: false };

const AuthContext = createContext<AuthCtx>({
  user: null,
  org: DEFAULT_ORG,
  loading: true,
  login: async () => {},
  logout: async () => {},
  refresh: async () => {},
  reloadOrg: async () => {}
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [org, setOrg] = useState<OrgInfo>(DEFAULT_ORG);
  const [loading, setLoading] = useState(true);

  const loadOrg = async () => {
    try {
      const info = await api<{ orgName: string; orgSubtitle: string; logoVersion: string | null; mapsEnabled: boolean }>('/api/auth/public-info');
      setOrg({
        orgName: info.orgName,
        orgSubtitle: tr(info.orgSubtitle),
        mapsEnabled: info.mapsEnabled,
        logoUrl: info.logoVersion ? `/api/auth/org-logo?v=${encodeURIComponent(info.logoVersion)}` : null
      });
      document.title = info.orgName;
      document.querySelector('link[rel="icon"]')?.setAttribute('href', info.logoVersion ? `/api/auth/org-logo?v=${encodeURIComponent(info.logoVersion)}` : '/favicon.svg');
    } catch { /* default */ }
  };

  const refresh = async () => {
    try {
      const data = await api<{ user: UserInfo }>('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrg();
    void refresh();
    window.addEventListener(PASSWORD_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(PASSWORD_CHANGE_EVENT, refresh);
  }, []);

  const login = async (loginName: string, password: string) => {
    const data = await api<{ user: UserInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login: loginName, password })
    });
    setUser(data.user);
  };

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, org, loading, login, logout, refresh: async () => { await loadOrg(); await refresh(); }, reloadOrg: loadOrg }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
