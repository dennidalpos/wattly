import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, apiDownloadBlob, ApiError } from './client';
import { tr } from '../i18n';

/** Lavoro lungo che continua sul server anche se la pagina cambia o si chiude (server/src/services/system/jobs.ts). */
export interface JobInfo {
  id: string;
  kind: 'map-update' | 'module-open' | 'module-import' | 'module-export' | 'module-remove' | 'profile-open' | 'profile-import' | 'profile-export'
    | 'table-import' | 'status-import' | 'portal-file' | 'supplier-catalog' | 'supplier-offers' | 'document-read';
  about: string;
  status: 'running' | 'ok' | 'error' | 'stopped';
  canStop: boolean;
  done: number;
  total: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: Record<string, number> | null;
  resume: Record<string, string> | null;
  hasFile: boolean;
}
interface Outcome extends JobInfo { result: unknown; failure: { status: number; body: Record<string, unknown> } | null }

/** Evento della finestra: un lavoro è partito, si è fermato o è stato tolto; l'elenco in alto si rilegge. */
export const JOBS_EVENT = 'wattly:jobs';
/** Con `started` l'elenco mostra subito il lavoro appena partito, anche se finisce prima della prossima lettura. */
const changed = (started?: JobInfo) => { window.dispatchEvent(new CustomEvent(JOBS_EVENT, { detail: started })); };

/** Lavori di cui una pagina di questa finestra aspetta l'esito: lo mostra lei, e l'elenco in alto non lo ripete. */
const watched = new Map<string, number>();
export const isWatched = (id: string): boolean => watched.has(id);

const path = (id: string) => `/api/jobs/${encodeURIComponent(id)}`;
/** Indirizzo della pagina che riprende un lavoro: vedi `useResumedJob`. */
export const JOB_PARAM = 'lavoro';

export async function startJob(url: string, options: RequestInit): Promise<JobInfo> {
  const { job } = await api<{ job: JobInfo }>(url, { ...options, headers: { ...(options.headers as Record<string, string> | undefined), 'X-Wattly-Job': '1' } });
  changed(job);
  return job;
}
export async function stopJob(id: string): Promise<void> {
  try { await api(`${path(id)}/stop`, { method: 'POST' }); } finally { changed(); }
}
export async function dismissJob(id: string): Promise<void> {
  try { await api(path(id), { method: 'DELETE' }); } catch { /* già tolto */ }
  changed();
}
export const downloadJob = async (id: string): Promise<void> => { try { await apiDownloadBlob(`${path(id)}/file`); } finally { changed(); } };

/** Aspetta la fine; un lavoro fermato finisce con un `AbortError`, uno non riuscito con lo stesso errore della sua rotta. */
async function waitJob(id: string, live: () => boolean): Promise<Outcome> {
  for (let pause = 150, lost = 0; ; pause = Math.min(1000, pause * 1.5)) {
    await new Promise((r) => { setTimeout(r, pause); });
    if (!live()) return new Promise(() => undefined);
    let job: Outcome;
    try { ({ job } = await api<{ job: Outcome }>(path(id))); lost = 0; } catch (e) {
      // La rete può mancare per un momento: il lavoro sul server intanto continua
      if (e instanceof ApiError || ++lost > 5) throw e;
      continue;
    }
    if (job.status === 'running') continue;
    if (!live()) return new Promise(() => undefined);
    if (job.status === 'ok') return job;
    void dismissJob(id);
    if (job.status === 'stopped') throw new DOMException(tr('Fermato'), 'AbortError');
    const { error, ...data } = job.failure?.body ?? {};
    throw new ApiError(job.failure?.status ?? 500, String(error ?? job.error), data);
  }
}

export interface JobRunner {
  /** Avvia la richiesta come lavoro e ne aspetta il risultato. */
  run<T>(url: string, options: RequestInit): Promise<T>;
  /** Come `run`, per un file: lo scarica e restituisce il resto del risultato. */
  download<T>(url: string, options: RequestInit): Promise<T>;
  /** Aspetta un lavoro già avviato; con `keep` non lo toglie, perché serve ancora il suo file. */
  follow<T>(id: string, keep?: boolean): Promise<T>;
  /** Ferma il lavoro in corso. Lasciare la pagina invece non lo ferma. */
  stop(): void;
}

/**
 * Lavori avviati da un componente. Se il componente se ne va il lavoro continua, e la promessa non si conclude più: chi la aspettava non c'è,
 * e l'esito resta nell'elenco in alto.
 */
export function useJobRunner(): JobRunner {
  const mounted = useRef(true);
  const now = useRef<{ id: string; stopped: boolean } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useMemo(() => {
    const live = () => mounted.current;
    const wait = async (id: string, keep: boolean) => {
      watched.set(id, (watched.get(id) ?? 0) + 1);
      const release = () => { const n = (watched.get(id) ?? 1) - 1; if (n > 0) watched.set(id, n); else watched.delete(id); };
      // Lasciata la pagina, l'esito torna all'elenco in alto
      const gone = setInterval(() => { if (!live()) { clearInterval(gone); release(); changed(); } }, 300);
      try {
        const job = await waitJob(id, live);
        if (!keep && !job.hasFile) void dismissJob(id);
        return job;
      } finally { if (live()) { clearInterval(gone); release(); } }
    };
    const begin = async (url: string, options: RequestInit) => {
      const mine = { id: '', stopped: false };
      now.current = mine;
      const { id } = await startJob(url, options);
      mine.id = id;
      if (mine.stopped) await stopJob(id);
      return id;
    };
    return {
      run: async <T,>(url: string, options: RequestInit) => {
        const id = await begin(url, options);
        const job = await wait(id, false);
        if (job.hasFile) void dismissJob(id);
        return job.result as T;
      },
      download: async <T,>(url: string, options: RequestInit) => {
        const id = await begin(url, options);
        const job = await wait(id, true);
        await downloadJob(id);
        return job.result as T;
      },
      follow: async <T,>(id: string, keep = false) => {
        now.current = { id, stopped: false };
        return (await wait(id, keep)).result as T;
      },
      stop: () => {
        const mine = now.current;
        if (!mine || mine.stopped) return;
        mine.stopped = true;
        if (mine.id) void stopJob(mine.id).catch(() => undefined);
      }
    };
  }, []);
}

/** «Apri» nell'elenco in alto porta alla pagina del lavoro con `?lavoro=`: qui la pagina lo riceve, una volta sola. */
export function useResumedJob(kinds: Array<JobInfo['kind']>, open: (job: JobInfo) => void): void {
  const [params, setParams] = useSearchParams();
  const id = params.get(JOB_PARAM);
  const latest = useRef({ kinds, open });
  latest.current = { kinds, open };
  useEffect(() => {
    if (!id) return;
    let on = true;
    api<{ job: JobInfo }>(path(id)).then(({ job }) => {
      if (!on || !latest.current.kinds.includes(job.kind)) return;
      setParams((p) => { p.delete(JOB_PARAM); return p; }, { replace: true });
      latest.current.open(job);
    }).catch(() => { if (on) setParams((p) => { p.delete(JOB_PARAM); return p; }, { replace: true }); });
    return () => { on = false; };
  }, [id, setParams]);
}
