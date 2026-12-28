import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, AUTOMATICS_RESUMED_EVENT } from '../api/client';
import { tr } from '../i18n';

export interface SyncJobInfo {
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
  /** Si apre solo nel browser: il gestionale non vi accede */
  linkOnly: boolean;
  /** Un modulo acceso lo legge: senza, i dati già letti restano ma non si aggiornano */
  moduleOn: boolean;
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
  lastRun: null | { status: string; started_at: string; finished_at: string | null; summary: SyncJobInfo['result'] | null };
}

/** Esito dell'ultimo aggiornamento di un accesso. */
export const syncResultText = (status: string | null): string =>
  status === 'ok' ? tr('Aggiornato') : status === 'partial' ? tr('Aggiornato con avvisi') : status ? tr('Aggiornamento non riuscito') : tr('Mai aggiornato');

export interface PortalReader { adapter: string; name: string }

interface PortalCtx {
  portals: PortalInfo[];
  /** Portali che il gestionale sa leggere (non quelli di solo collegamento) */
  readable: PortalInfo[];
  /** Tipi di portale letti dai moduli accesi */
  readers: PortalReader[];
  /** Letture automatiche ferme dopo un ripristino, finché un amministratore non ne legge l'esito */
  paused: boolean;
  /** Il primo elenco è arrivato */
  loaded: boolean;
  running: boolean;
  reload: () => Promise<void>;
  sync: (portalId: number, opts?: { password?: string; steps?: string[]; forceDocuments?: boolean }) => Promise<void>;
  lastFinishedAt: string | null; // cambia quando una sincronizzazione termina: le pagine possono ricaricare i dati
}

const Ctx = createContext<PortalCtx>({
  portals: [],
  readable: [],
  readers: [],
  paused: false,
  loaded: false,
  running: false,
  reload: async () => {},
  sync: async () => {},
  lastFinishedAt: null
});

export function PortalProvider({ children }: { children: React.ReactNode }) {
  const [portals, setPortals] = useState<PortalInfo[]>([]);
  const [readers, setReaders] = useState<PortalReader[]>([]);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [lastFinishedAt, setLastFinishedAt] = useState<string | null>(null);
  const wasRunning = useRef(false);

  const reload = useCallback(async () => {
    try {
      const r = await api<{ portals: PortalInfo[]; readers: PortalReader[]; paused: boolean }>('/api/portal');
      setPortals(r.portals);
      setReaders(r.readers);
      setPaused(r.paused);
      setLoaded(true);
      const isRunning = r.portals.some((p) => p.job?.status === 'running');
      if (wasRunning.current && !isRunning) setLastFinishedAt(new Date().toISOString());
      wasRunning.current = isRunning;
    } catch { /* offline */ }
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
    <Ctx.Provider value={{ portals, readable: portals.filter((p) => !p.linkOnly), readers, loaded, running, paused, reload, sync, lastFinishedAt }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePortal() {
  return useContext(Ctx);
}

// Formati spostati in lib/format.ts (lotto v11): riesportati per le pagine che li importano da qui
export { fmtDate, fmtDateTime, fmtEuro } from '../lib/format';
