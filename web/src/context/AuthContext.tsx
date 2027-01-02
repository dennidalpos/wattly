import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api, dataRestored, LOCK_EVENT, PASSWORD_CHANGE_EVENT, sessionLocked, setSessionLocked, type UserInfo } from '../api/client';
import { finishBeforeLogout } from '../lib/before-logout';
import { tr } from '../i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };
/** Chiave locale per ricordare l'ultimo ID utente entrato in questo browser (mai la password). */
export const LAST_LOGIN_KEY = 'wattly.lastLogin';
/** Pagina iniziale scelta in Preferenze: si apre una volta per sessione del browser, entrando da "/". */
export const START_DONE_KEY = 'wattly.startPageDone';
/** Agente di cui si vedono i dati (`AgentViewContext`): a ogni accesso si riparte dai propri. */
export const AGENT_VIEW_KEY = 'wattly.agentView';
function forgetAgentView(): void { try { sessionStorage.removeItem(AGENT_VIEW_KEY); } catch { /* non disponibile */ } }

function rememberLastLogin(value: string): void {
  const clean = value.trim();
  if (!clean) return;
  try { localStorage.setItem(LAST_LOGIN_KEY, clean); } catch { /* memoria del browser non disponibile */ }
}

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
  /** Nome di chi ha la sessione bloccata per inattività, quando la pagina si apre già bloccata */
  lockedName: string;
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
  lockedName: '',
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
  const [lockedName, setLockedName] = useState('');
  const here = useRef(user);
  here.current = user;
  const [org, setOrg] = useState<OrgInfo>(DEFAULT_ORG);
  const [loading, setLoading] = useState(true);

  const loadOrg = async () => {
    try {
      const info = await api<{ orgName: string; orgSubtitle: string; logoVersion: string | null; mapsEnabled: boolean; textCase: string; setup: { allowed: boolean } | null }>('/api/auth/public-info');
      document.documentElement.dataset.textCase = info.textCase;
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
      const data = await api<{ user: UserInfo; locked?: boolean }>('/api/auth/me');
      setSessionLocked(Boolean(data.locked));
      if (data.locked) { setLockedName(data.user.fullName); return; }
      setUser(data.user);
      setLockedName('');
    } catch {
      setUser(null);
      setLockedName('');
      setSessionLocked(false);
    }
  };

  useEffect(() => {
    // Insieme: senza sapere se manca la prima password comparirebbe per un attimo la pagina di accesso
    void Promise.all([loadOrg(), refresh()]).then(() => setLoading(false));
    // Pagina aperta già bloccata: dopo lo sblocco, anche da un'altra finestra, si caricano utente e dati
    const onLock = () => { if (!sessionLocked() && !here.current) void refresh(); };
    window.addEventListener(PASSWORD_CHANGE_EVENT, refresh);
    window.addEventListener(LOCK_EVENT, onLock);
    return () => { window.removeEventListener(PASSWORD_CHANGE_EVENT, refresh); window.removeEventListener(LOCK_EVENT, onLock); };
  }, []);

  const login = async (loginName: string, password: string) => {
    const data = await api<{ user: UserInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login: loginName, password })
    });
    setSessionLocked(false);
    rememberLastLogin(data.user.username || loginName);
    forgetAgentView();
    // Pagina rimasta aperta durante un ripristino: riparte con i dati di adesso, altrimenti non potrebbe salvare
    if (dataRestored()) { window.location.reload(); return; }
    setUser(data.user);
  };

  const enter = (u: UserInfo) => {
    rememberLastLogin(u.username || u.email || '');
    forgetAgentView();
    setUser(u);
    void loadOrg();
  };

  const logout = async () => {
    await finishBeforeLogout();
    await api('/api/auth/logout', { method: 'POST' });
    try { sessionStorage.removeItem(START_DONE_KEY); } catch { /* non disponibile */ }
    forgetAgentView();
    setUser(null);
    setLockedName('');
    setSessionLocked(false);
  };

  return (
    <AuthContext.Provider value={{ user, lockedName, org, loading, login, enter, logout, refresh: async () => { await loadOrg(); await refresh(); }, reloadOrg: loadOrg }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
