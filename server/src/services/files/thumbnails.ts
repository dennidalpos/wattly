// Miniature dei documenti di CTE e modulistica: si creano alla prima richiesta e restano in data/miniature.
// La cartella si può cancellare (si ricrea da sola) e per questo non entra nelle copie di sicurezza.
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../../db/connection.js';

const DIR = path.join(DATA_DIR, 'miniature');
const SCRIPT = path.join(import.meta.dirname, 'thumb-worker.mjs');
const TIMEOUT_MS = 15_000;
/** Il processo si chiude da solo quando nessuno chiede miniature. */
const IDLE_MS = 30_000;
const EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.bmp']);

let child: ChildProcess | null = null;
let idle: NodeJS.Timeout | undefined;
let last: Promise<unknown> = Promise.resolve();
/** Richieste in corso per lo stesso file: la miniatura si crea una volta sola. */
const pending = new Map<string, Promise<string | null>>();

export const hasThumbnail = (fileName: string): boolean => EXTS.has(path.extname(fileName).toLowerCase());

function stop(p: ChildProcess) {
  if (child === p) child = null;
  p.kill('SIGKILL');
}

function draw(file: string, out: string): Promise<boolean> {
  clearTimeout(idle);
  // `execArgv`: con tsx (sviluppo) il processo non deve ereditare il caricatore di TypeScript
  child ??= fork(SCRIPT, { execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const p = child;
  p.unref();
  p.channel?.unref();
  return new Promise((resolve) => {
    const end = (ok: boolean) => {
      clearTimeout(timer);
      p.removeAllListeners();
      idle = setTimeout(() => stop(p), IDLE_MS);
      idle.unref();
      resolve(ok);
    };
    // Processo fermo o caduto su questo file: si butta, il prossimo file ne avvia uno nuovo
    const fail = () => { stop(p); end(false); };
    const timer = setTimeout(fail, TIMEOUT_MS);
    p.once('error', fail);
    p.once('exit', fail);
    p.once('message', (m: { ok: boolean }) => end(m.ok));
    p.send({ id: out, file, ext: path.extname(file).toLowerCase(), out });
  });
}

const prefix = (id: number) => `${id}_`;

/** Miniature di un documento eliminato o sostituito. */
export function dropThumbnails(id: number): void {
  if (!fs.existsSync(DIR)) return;
  for (const f of fs.readdirSync(DIR)) if (f.startsWith(prefix(id))) fs.rmSync(path.join(DIR, f), { force: true });
}

/** File WebP con la prima pagina del documento; null se il formato non ha miniatura o il file non si legge. */
export async function thumbnail(id: number, file: string): Promise<string | null> {
  if (!hasThumbnail(file)) return null;
  const st = await fs.promises.stat(file);
  // Peso e data nel nome: un documento aggiornato dal portale prende una miniatura nuova
  const out = path.join(DIR, `${prefix(id)}${st.size}_${Math.round(st.mtimeMs)}.webp`);
  if (fs.existsSync(out)) return out;
  const running = pending.get(out);
  if (running) return running;
  const job = last.then(async () => {
    fs.mkdirSync(DIR, { recursive: true });
    dropThumbnails(id);
    return (await draw(file, out)) ? out : null;
  }).finally(() => pending.delete(out));
  pending.set(out, job);
  last = job.catch(() => undefined);
  return job;
}
