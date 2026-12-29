import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, dataRestored, PASSWORD_CHANGE_EVENT, type UserInfo } from '../api/client';
import { tr } from '../i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };
/** Ruolo dell'utente, da mostrare. */
export const roleLabel = (user: UserInfo): string => user.roleName || ROLE_LABEL[user.role];

interface OrgInfo {
  /** Nome da mostrare: «Wattly» finché l'organizzazione non scrive il suo. */
  orgName: string;
  /** Il nome scritto dall'organizzazione, anche vuoto: è quello che firma i messaggi ai clienti. */
  ownName: string;
  orgSubtitle: string;
  /** Mappa degli indirizzi accesa in Impostazioni → Azienda */
  mapsEnabled: boolean;
  /** Indirizzo del logo dell'organizzazione (cambia quando cambia il logo), null senza logo. */
  logoUrl: string | null;
  /** Manca ancora la prima password dell'amministratore: `allowed` se da qui si può scegliere. Altrimenti null. */
  setup: { allowed: boolean } | null;
}

interface AuthCtx {
  user: UserInfo | null;
  org: OrgInfo;
  loading: boolean;
  login: (login: string, password: string) => Promise<void>;
  /** Entra con la sessione appena aperta dalla scelta della prima password. */
  enter: (user: UserInfo) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Rilegge nome e logo dell'organizzazione (dopo averli cambiati). */
  reloadOrg: () => Promise<void>;
}

const DEFAULT_ORG: OrgInfo = { orgName: 'Wattly', ownName: '', orgSubtitle: '', logoUrl: null, mapsEnabled: false, setup: null };

const AuthContext = createContext<AuthCtx>({
  user: null,
  org: DEFAULT_ORG,
  loading: true,
  login: async () => {},
  enter: () => {},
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
      const info = await api<{ orgName: string; orgSubtitle: string; logoVersion: string | null; mapsEnabled: boolean; setup: { allowed: boolean } | null }>('/api/auth/public-info');
      setOrg({
        orgName: info.orgName || DEFAULT_ORG.orgName,
        ownName: info.orgName,
        orgSubtitle: tr(info.orgSubtitle),
        mapsEnabled: info.mapsEnabled,
        setup: info.setup,
        logoUrl: info.logoVersion ? `/api/auth/org-logo?v=${encodeURIComponent(info.logoVersion)}` : null
      });
      document.title = info.orgName || DEFAULT_ORG.orgName;
      document.querySelector('link[rel="icon"]')?.setAttribute('href', info.logoVersion ? `/api/auth/org-logo?v=${encodeURIComponent(info.logoVersion)}` : '/favicon.svg');
    } catch { /* default */ }
  };

  const refresh = async () => {
    try {
      const data = await api<{ user: UserInfo }>('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    }
  };

  useEffect(() => {
    // Insieme: senza sapere se manca la prima password comparirebbe per un attimo la pagina di accesso
    void Promise.all([loadOrg(), refresh()]).then(() => setLoading(false));
    window.addEventListener(PASSWORD_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(PASSWORD_CHANGE_EVENT, refresh);
  }, []);

  const login = async (loginName: string, password: string) => {
    const data = await api<{ user: UserInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login: loginName, password })
    });
    // Pagina rimasta aperta durante un ripristino: riparte con i dati di adesso, altrimenti non potrebbe salvare
    if (dataRestored()) { window.location.reload(); return; }
    setUser(data.user);
  };

  const enter = (u: UserInfo) => { setUser(u); void loadOrg(); };

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, org, loading, login, enter, logout, refresh: async () => { await loadOrg(); await refresh(); }, reloadOrg: loadOrg }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
