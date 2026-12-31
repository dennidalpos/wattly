import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, DATA_CHANGED_EVENT, sessionLocked } from '../api/client';
import { isWatched, JOBS_EVENT, type JobInfo } from '../api/jobs';
import { useToast } from '../components/ui';
import { tr } from '../i18n';

export const JOB_NAMES: Record<JobInfo['kind'], string> = {
  'map-update': tr('Ricerca degli indirizzi'),
  'module-open': tr('Controllo del modulo'),
  'module-import': tr('Importazione del modulo'),
  'module-export': tr('Esportazione del modulo'),
  'module-remove': tr('Eliminazione del modulo'),
  'profile-open': tr('Controllo del profilo'),
  'profile-import': tr('Ripristino del profilo'),
  'profile-export': tr('Esportazione del profilo'),
  'table-import': tr('Importazione dei clienti'),
  'status-import': tr('Aggiornamento degli stati'),
  'portal-file': tr('Lettura del file del portale'),
  'supplier-catalog': tr('Elenco ufficiale dei venditori'),
  'supplier-offers': tr('Offerte attive dei venditori'),
  'document-read': tr('Lettura del documento')
};

interface JobsCtx { jobs: JobInfo[]; reload: () => void; /** Cambia quando finisce un lavoro: le pagine rileggono i dati */ lastFinishedAt: string }
const Ctx = createContext<JobsCtx>({ jobs: [], reload: () => {}, lastFinishedAt: '' });

/** Lavori lunghi dell'utente, anche avviati da un'altra finestra o prima di ricaricare la pagina. */
export function JobsProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [lastFinishedAt, setLast] = useState('');
  const running = useRef(new Set<string>());
  const tell = useRef(toast);
  tell.current = toast;

  const reload = useCallback(() => {
    if (sessionLocked()) return; // altrimenti si accumulano in attesa della password
    api<{ jobs: JobInfo[] }>('/api/jobs').then(({ jobs: list }) => {
      const over = list.filter((j) => j.status !== 'running' && running.current.has(j.id));
      const vanished = [...running.current].some((id) => !list.some((j) => j.id === id));
      running.current = new Set(list.filter((j) => j.status === 'running').map((j) => j.id));
      setJobs(list);
      if (over.length || vanished) {
        setLast(new Date().toISOString());
        window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
      }
      for (const j of over) {
        if (isWatched(j.id)) continue;
        const name = [JOB_NAMES[j.kind], j.about].filter(Boolean).join(' · ');
        if (j.status === 'ok') tell.current.success(tr('{{name}}: finito.', { name }));
        else if (j.status === 'error') tell.current.error(`${name}: ${j.error}`);
      }
    }).catch(() => { /* server spento: lo dice già l'avviso in alto */ });
  }, []);

  const busy = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    reload();
    const timer = setInterval(reload, busy ? 1500 : 60_000);
    const onVisible = () => { if (!document.hidden) reload(); };
    const onJobs = (e: Event) => {
      const started = (e as CustomEvent<JobInfo | undefined>).detail;
      if (started) { running.current.add(started.id); setJobs((list) => [...list.filter((j) => j.id !== started.id), started]); }
      reload();
    };
    window.addEventListener(JOBS_EVENT, onJobs);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); window.removeEventListener(JOBS_EVENT, onJobs); document.removeEventListener('visibilitychange', onVisible); };
  }, [reload, busy]);

  const value = useMemo(() => ({ jobs, reload, lastFinishedAt }), [jobs, reload, lastFinishedAt]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useJobs = (): JobsCtx => useContext(Ctx);
