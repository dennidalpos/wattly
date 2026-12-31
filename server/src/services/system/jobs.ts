/**
 * Lavori lunghi che continuano sul server anche se la pagina cambia, si ricarica o si chiude. Stanno solo in memoria: valgono finché Wattly è
 * acceso. Ognuno vede, ferma e apre soltanto i propri. Una rotta li avvia con `work`: la pagina che manda `X-Wattly-Job: 1` riceve subito il
 * lavoro e ne chiede l'esito a /api/jobs; chi non la manda (uno script) aspetta la risposta come sempre, e se se ne va il lavoro si ferma.
 */
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { HttpError } from '../../middleware/auth.js';
import { auditJob, describeError } from '../../middleware/security.js';

export type JobKind =
  | 'map-update' | 'module-open' | 'module-import' | 'module-export' | 'module-remove' | 'profile-open' | 'profile-import' | 'profile-export'
  | 'table-import' | 'status-import' | 'portal-file' | 'supplier-catalog' | 'supplier-offers' | 'document-read';

export interface JobFile { name: string; /** Sul disco: si toglie quando è stato scaricato */ path?: string; /** In memoria */ data?: Buffer; type?: string; remove?(): Promise<void> }

export interface JobView {
  id: string;
  kind: JobKind;
  /** Di che cosa si occupa: nome del modulo o del file */
  about: string;
  status: 'running' | 'ok' | 'error' | 'stopped';
  /** Si può fermare, e non è già stato chiesto */
  canStop: boolean;
  done: number;
  total: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  /** Numeri dell'esito, per l'elenco */
  summary: Record<string, number> | null;
  /** Ciò che serve alla pagina per riprendere da qui */
  resume: Record<string, string> | null;
  hasFile: boolean;
}

interface Job extends Omit<JobView, 'canStop' | 'hasFile'> {
  userId: number;
  stoppable: boolean;
  holdsRestart: boolean;
  stop: AbortController;
  failure: { status: number; body: Record<string, unknown> } | null;
  result: unknown;
  file: JobFile | null;
  expires?: NodeJS.Timeout;
}

/** Quanto resta un lavoro finito che nessuno ha guardato: può contenere dati di clienti. */
const KEEP_MS = 60 * 60_000;
const MAX_FINISHED = 20;
const MAX_RUNNING = 10;
const jobs = new Map<string, Job>();

const view = (j: Job): JobView => ({
  id: j.id, kind: j.kind, about: j.about, status: j.status, canStop: j.status === 'running' && j.stoppable && !j.stop.signal.aborted, done: j.done, total: j.total,
  startedAt: j.startedAt, finishedAt: j.finishedAt, error: j.error, summary: j.summary, resume: j.resume, hasFile: Boolean(j.file)
});
const mine = (userId: number): Job[] => [...jobs.values()].filter((j) => j.userId === userId);

function forget(j: Job): void {
  clearTimeout(j.expires);
  jobs.delete(j.id);
  void j.file?.remove?.().catch((e: Error) => { console.error('[Lavori] File provvisorio non eliminato:', e.message); });
}

export function jobFor(userId: number, id: string): Job {
  const j = jobs.get(id);
  if (!j || j.userId !== userId) throw new HttpError(404, 'Questo lavoro non c\'è più: Wattly è stato riavviato, o è passato troppo tempo');
  return j;
}
export const listJobs = (userId: number): JobView[] => mine(userId).map(view);
export const runningJob = (userId: number, kind: JobKind): JobView | null => { const j = mine(userId).find((x) => x.kind === kind && x.status === 'running'); return j ? view(j) : null; };
export function jobOutcome(userId: number, id: string): JobView & { result: unknown; failure: Job['failure'] } {
  const j = jobFor(userId, id);
  return { ...view(j), result: j.result, failure: j.failure };
}
export function stopJob(userId: number, id: string): JobView {
  const j = jobFor(userId, id);
  if (j.status === 'running') {
    if (!j.stoppable) throw new HttpError(409, 'Questo lavoro non si può fermare a metà: aspetta che finisca');
    j.stop.abort();
  }
  return view(j);
}
export function dismissJob(userId: number, id: string): void {
  const j = jobFor(userId, id);
  if (j.status === 'running') throw new HttpError(409, 'Questo lavoro è ancora in corso');
  forget(j);
}
/** Vero se c'è un lavoro che scrive dati, da non interrompere con un riavvio. */
export const jobsHoldRestart = (): boolean => [...jobs.values()].some((j) => j.status === 'running' && j.holdsRestart);

export interface JobContext {
  signal: AbortSignal;
  progress(done: number, total: number): void;
  /** File da scaricare alla fine, o da ridare alla pagina che riprende */
  file(file: JobFile): void;
}
export interface JobOptions<T> {
  kind: JobKind;
  about?: string;
  stoppable?: boolean;
  /** Scrive dati: un riavvio e un ripristino aspettano */
  holdsRestart?: boolean;
  resume?: Record<string, string>;
  summary?(result: T): Record<string, number>;
}

function startJob<T>(req: Request, res: Response, options: JobOptions<T>, run: (c: JobContext) => Promise<T> | T): JobView {
  const userId = req.user!.id;
  if (mine(userId).filter((j) => j.status === 'running').length >= MAX_RUNNING) throw new HttpError(409, 'Ci sono già troppi lavori in corso: aspetta che ne finisca qualcuno');
  const job: Job = {
    id: crypto.randomUUID(), userId, kind: options.kind, about: (options.about ?? '').slice(0, 160), status: 'running', stoppable: options.stoppable ?? false, holdsRestart: options.holdsRestart ?? false,
    stop: new AbortController(), done: 0, total: 0, startedAt: new Date().toISOString(), finishedAt: null, error: null, failure: null, summary: null, resume: options.resume ?? null, result: null, file: null
  };
  jobs.set(job.id, job);
  // Nel registro delle attività va l'esito, non la partenza
  res.locals.audited = true;
  void (async () => {
    // Prima la risposta: un lavoro senza attese occuperebbe subito il server
    await new Promise((r) => { setImmediate(r); });
    let status = 200;
    try {
      const result = await run({ signal: job.stop.signal, progress: (done, total) => { job.done = done; job.total = total; }, file: (f) => { job.file = f; } });
      job.result = result;
      job.summary = options.summary?.(result) ?? null;
      job.status = 'ok';
    } catch (e) {
      const kept = job.file as JobFile | null;
      job.file = null;
      void kept?.remove?.();
      if (job.stop.signal.aborted) { job.status = 'stopped'; status = 409; } else {
        job.failure = describeError(e, `${req.method} ${req.originalUrl}`);
        job.error = String(job.failure.body.error);
        job.status = 'error';
        status = job.failure.status;
      }
    }
    job.finishedAt = new Date().toISOString();
    auditJob(req, res, status);
    job.expires = setTimeout(() => { forget(job); }, KEEP_MS).unref();
    const finished = mine(userId).filter((j) => j.status !== 'running').sort((a, b) => a.finishedAt!.localeCompare(b.finishedAt!));
    for (const old of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED))) forget(old);
  })();
  return view(job);
}

/** Fa un lavoro lungo e risponde. `reply` serve solo a chi aspetta la risposta e non vuole un JSON, per esempio un file. */
export async function work<T>(req: Request, res: Response, options: JobOptions<T>, run: (c: JobContext) => Promise<T> | T, reply?: (result: T, file: JobFile | null) => void): Promise<void> {
  if (req.get('X-Wattly-Job') === '1') { res.status(202).json({ job: startJob(req, res, options, run) }); return; }
  const left = new AbortController();
  res.once('close', () => { if (!res.writableFinished) left.abort(); });
  let file: JobFile | null = null;
  let result: T;
  try { result = await run({ signal: left.signal, progress: () => undefined, file: (f) => { file = f; } }); } catch (e) {
    if (left.signal.aborted) return; // pagina chiusa: nessuno a cui rispondere
    throw e;
  }
  if (left.signal.aborted) { await (file as JobFile | null)?.remove?.(); return; }
  if (reply) reply(result, file); else res.json(result);
}
