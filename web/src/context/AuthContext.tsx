import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, type UserInfo } from '../api/client';
import { tr } from '../i18n';


interface OrgInfo {
  orgName: string;
  orgSubtitle: string;
}

interface AuthCtx {
  user: UserInfo | null;
  org: OrgInfo;
  loading: boolean;
  login: (login: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const DEFAULT_ORG: OrgInfo = { orgName: 'Wattly', orgSubtitle: '' };

const AuthContext = createContext<AuthCtx>({
  user: null,
  org: DEFAULT_ORG,
  loading: true,
  login: async () => {},
  logout: async () => {},
  refresh: async () => {}
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [org, setOrg] = useState<OrgInfo>(DEFAULT_ORG);
  const [loading, setLoading] = useState(true);

  const loadOrg = async () => {
    try {
      const info = await api<OrgInfo>('/api/auth/public-info');
      setOrg({ ...info, orgSubtitle: tr(info.orgSubtitle) });
      document.title = info.orgName;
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
    loadOrg();
    refresh();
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
    <AuthContext.Provider value={{ user, org, loading, login, logout, refresh: async () => { await loadOrg(); await refresh(); } }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
