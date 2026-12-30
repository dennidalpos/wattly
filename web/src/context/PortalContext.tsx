import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, AUTOMATICS_RESUMED_EVENT, sessionLocked } from '../api/client';
import { tr } from '../i18n';

interface SyncJobInfo {
  status: 'running' | 'ok' | 'partial' | 'error';
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  currentStep: string;
  log: string[];
  result: {
    pratiche?: { rows: number; statusChanges: number; createdContracts: number; createdClients: number; updatedContracts: number; changes: Array<{ cliente: string; gestore: string | null; da: string | null; a: string | null }> };
    provvigioni?: { gestori: number; righe: number; pdf: number };
    modulistica?: { files?: number; downloaded?: number; removed?: number; skipped?: string };
    errors: string[];
  };
}

export interface PortalInfo {
  id: number;
  slug: string;
  name: string;
  baseUrl: string;
  /** Regola automatica del portale, uguale per tutti gli agenti */
  schedule: { enabled: boolean; hour: number };
  /** Prossimo giro automatico con l'accesso dell'utente; null se non è previsto */
  nextSyncAt: string | null;
  account: null | {
    username: string;
    hasSavedPassword: boolean;
    autoSync: boolean;
    displayName: string | null;
    lastLoginAt: string | null;
    lastSyncAt: string | null;
    lastSyncStatus: string | null;
    lastError: string | null;
  };
  job: SyncJobInfo | null;
  lastRun: null | { status: string; started_at: string; finished_at: string | null; summary: SyncJobInfo['result'] | null; log?: string[] };
}

/** Esito dell'ultimo aggiornamento di un accesso. */
export const syncResultText = (status: string | null): string =>
  status === 'ok' ? tr('Aggiornato') : status === 'partial' ? tr('Aggiornato con avvisi') : status ? tr('Aggiornamento non riuscito') : tr('Mai aggiornato');

interface PortalCtx {
  /** Solo i portali di un modulo in funzione: gli altri il server non li manda */
  portals: PortalInfo[];
  /** L'interruttore delle pagine: senza un portale in funzione la parola «portale» non compare da nessuna parte (tranne Moduli) */
  hasPortals: boolean;
  /** La prima risposta è arrivata, o non arriverà: prima non si sa ancora se `hasPortals` è vero */
  loaded: boolean;
  /** Letture automatiche ferme dopo un ripristino, finché un amministratore non ne legge l'esito */
  paused: boolean;
  running: boolean;
  reload: () => Promise<void>;
  sync: (portalId: number, opts?: { password?: string; steps?: string[]; forceDocuments?: boolean }) => Promise<void>;
  lastFinishedAt: string | null; // cambia quando una sincronizzazione termina: le pagine possono ricaricare i dati
}

const Ctx = createContext<PortalCtx>({
  portals: [],
  hasPortals: false,
  loaded: false,
  paused: false,
  running: false,
  reload: async () => {},
  sync: async () => {},
  lastFinishedAt: null
});

export function PortalProvider({ children }: { children: React.ReactNode }) {
  const [portals, setPortals] = useState<PortalInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [lastFinishedAt, setLastFinishedAt] = useState<string | null>(null);
  const wasRunning = useRef(false);

  const reload = useCallback(async () => {
    if (sessionLocked()) return;
    try {
      const r = await api<{ portals: PortalInfo[]; paused: boolean }>('/api/portal');
      setPortals(r.portals);
      setPaused(r.paused);
      const isRunning = r.portals.some((p) => p.job?.status === 'running');
      if (wasRunning.current && !isRunning) setLastFinishedAt(new Date().toISOString());
      wasRunning.current = isRunning;
    } catch { /* offline */ } finally { setLoaded(true); }
  }, []);

  const running = portals.some((p) => p.job?.status === 'running');

  useEffect(() => {
    void reload();
    const t = setInterval(reload, running ? 2500 : 60000);
    const onResumed = () => void reload();
    window.addEventListener(AUTOMATICS_RESUMED_EVENT, onResumed);
    return () => { clearInterval(t); window.removeEventListener(AUTOMATICS_RESUMED_EVENT, onResumed); };
  }, [reload, running]);

  const sync = async (portalId: number, opts: { password?: string; steps?: string[]; forceDocuments?: boolean } = {}) => {
    await api(`/api/portal/${portalId}/sync`, { method: 'POST', body: JSON.stringify(opts) });
    wasRunning.current = true;
    await reload();
  };

  return (
    <Ctx.Provider value={{ portals, hasPortals: portals.length > 0, loaded, running, paused, reload, sync, lastFinishedAt }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePortal() {
  return useContext(Ctx);
}

// Formati spostati in lib/format.ts (lotto v11): riesportati per le pagine che li importano da qui
export { fmtDate, fmtDateTime, fmtEuro } from '../lib/format';
