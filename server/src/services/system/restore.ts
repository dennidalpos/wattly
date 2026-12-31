/**
 * Ripristino di una copia di sicurezza chiesto dalla pagina. A server acceso si prepara tutto accanto ai dati, senza toccarli:
 *   1. la copia scelta e i suoi file in <dati>_ripristino_in_corso (restore-worker.mjs, in un processo a parte);
 *   2. una copia di sicurezza completa dei dati di adesso, con la funzione di sempre;
 *   3. _in_corso diventa _pronto, con dentro la richiesta, e Wattly riparte. Lo scambio lo fa l'avvio (db/restore-exchange.ts).
 * Un errore prima del punto 3 lascia tutto com'era. La cartella delle copie si legge prima di scriverci la copia di sicurezza: se è quella
 * di un altro PC, questa ne sostituirebbe la chiave e i file con lo stesso nome.
 */
import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, DB_PATH, sqlite } from '../../db/connection.js';
import { moveFolder, removeCopy, writeNote, type RestoreNote } from '../../db/restore-exchange.js';
import { LATEST_VERSION } from '../../db/versions.js';
import { HttpError } from '../../middleware/auth.js';
import { backupDir, backupDirProblem, BEFORE_RESTORE, deleteBackupCopy, holdForRestore, otherPcOf, runBackup, SLOT_RE, stamp } from './backup.js';
import { canRestart, restartServer } from './launcher.js';
import { refuseDuringLongWork } from './long-work.js';
import { leftoversGone, settingsOfThisPc } from './restore-outcome.js';

export type CopyState = 'checking' | 'ok' | 'damaged' | 'foreign' | 'newer' | 'unreadable';
interface FolderCount { name: string; files: number; bytes: number }
interface Checked { state: CopyState; version: number | null; passwords: 'ok' | 'unreadable' | 'none'; clients?: number; contracts?: number }
interface CopyFile {
  name: string;
  bytes: number;
  at: string;
  owner?: string;
  computer?: string;
  slot?: number | null;
  format?: 2 | 1;
  hasKey?: boolean;
  folders?: FolderCount[];
  totalBytes?: number;
}
interface Folder { path: string; hasKey: boolean; folders: FolderCount[]; copies: CopyFile[] }
interface Prepared { modulesOff: string[]; passwords: Checked['passwords']; sizes: { db: number; key: number } }

const WORKER = fileURLToPath(new URL('./restore-worker.mjs', import.meta.url));
/** Oltre a ciò che si copia: registri, file di lavoro del database, un po' di respiro. */
const MARGIN = 100 * 1024 * 1024;

/** Perché una cartella o una copia non va bene. Dice lo stesso se la cartella non c'è, non si apre o non ha copie. */
function refusal(code: string): HttpError {
  switch (code) {
    case 'path': return new HttpError(400, 'Scrivi il percorso completo di una cartella di questo PC, disco compreso (es. D:\\CopieGestionale)', { field: 'folder' });
    case 'inside': return new HttpError(400, 'Questa cartella è tra quelle dei dati di Wattly: scegli quella delle copie', { field: 'folder' });
    case 'links': return new HttpError(400, 'Nella cartella delle copie ci sono collegamenti ad altre cartelle, che Wattly non segue: metti lì i file veri', { field: 'folder' });
    case 'gone': return new HttpError(404, 'Questa copia non c\'è più: aggiorna l\'elenco');
    case 'damaged': return new HttpError(409, 'Questa copia è danneggiata o incompleta: scegline un\'altra');
    case 'foreign': return new HttpError(409, 'Questo file non è un database di Wattly: scegli un\'altra copia');
    case 'newer': return new HttpError(409, 'Questa copia è di una versione più nuova di Wattly: aggiorna Wattly, poi ripristinala');
    case 'unreadable': return new HttpError(409, 'Questa copia non si legge: forse la sta usando un altro programma. Riprova tra poco');
    case 'incomplete': return new HttpError(409, 'La copia preparata non è completa: mancano dei file, o sono cambiati mentre si copiavano. Riprova');
    case 'odd': return new HttpError(409, 'Questa copia non accetta le modifiche che servono per ripristinarla: scegline un\'altra');
    default: return new HttpError(400, 'In questa cartella non ci sono copie di Wattly: indica quella che contiene le cartelle «backup_01_…» o «db»', { field: 'folder' });
  }
}

interface WorkMessage { folder?: Folder; copy?: Checked & { name: string; seen: string }; progress?: { copied: number; total: number }; prepared?: Prepared }

/** Avvia il processo a parte. `done` si rifiuta con un errore per l'utente. */
function work(job: Record<string, unknown>, onMessage: (m: WorkMessage) => void): { child: ChildProcess; done: Promise<void> } {
  // Senza le opzioni di questo processo, che possono servire solo ai sorgenti
  const child = fork(WORKER, [], { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  let errors = '';
  child.stderr?.on('data', (d) => { errors = `${errors}${String(d)}`.slice(-2000); });
  const done = new Promise<void>((resolve, reject) => {
    let ended = false;
    child.on('message', (m: WorkMessage & { end?: true; refused?: string | null; error?: string; code?: string | null }) => {
      if (m.end) { ended = true; resolve(); return; }
      if (m.error === undefined) { onMessage(m); return; }
      ended = true;
      if (m.refused) { reject(refusal(m.refused)); return; }
      console.error('[Ripristino]', m.error);
      reject(m.code === 'ENOSPC' ? new HttpError(507, 'Spazio sul disco esaurito: liberane e riprova') : new HttpError(500, `Un file non si legge o non si scrive: ${m.error}`));
    });
    child.once('error', reject);
    child.once('close', () => {
      if (ended) return;
      if (errors) console.error('[Ripristino]', errors);
      reject(new HttpError(500, 'Il controllo delle copie si è interrotto: riprova'));
    });
  });
  const { folder, ...rest } = job;
  child.send({ ...rest, dir: folder || backupDir(), typed: Boolean(folder), data: DATA_DIR, latest: LATEST_VERSION }, () => {});
  return { child, done };
}

// ---- Elenco ----

/** Esiti già trovati, con il nome che gli dà restore-worker.mjs: una copia si ricontrolla solo se è cambiata. */
const checked = new Map<string, Checked>();

interface Look { results: Map<string, Checked>; asked: string; folder: Folder | null; error: unknown; ended: boolean; child: ChildProcess; first: Promise<void> }
let look: Look | null = null;

function startLook(asked: string, only?: string): Look {
  let ready = () => {};
  const first = new Promise<void>((resolve) => { ready = resolve; });
  const results = new Map<string, Checked>();
  const { child, done } = work({ type: 'look', folder: asked, only, known: Object.fromEntries(checked) }, (m) => {
    if (m.folder) { l.folder = m.folder; ready(); }
    if (!m.copy || !l.folder) return;
    const { name, seen, ...result } = m.copy;
    if (checked.size > 2000) checked.clear();
    // Una copia occupata si ricontrolla: tra poco può essere libera
    if (result.state !== 'unreadable') checked.set(seen, result);
    results.set(name, result);
  });
  const l: Look = { asked, folder: null, error: null, ended: false, child, first, results };
  done.catch((e) => { l.error = e; }).finally(() => { l.ended = true; ready(); });
  return l;
}

/** Spazio libero sul disco di una cartella. `WATTLY_FREE_BYTES`: solo per le prove. */
function freeBytes(dir: string): number {
  if (process.env.WATTLY_FREE_BYTES) return Number(process.env.WATTLY_FREE_BYTES);
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
}
const sizeOf = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/** Spazio per la copia pronta, per la copia che Wattly fa prima di aggiornare un database vecchio, e per quella di sicurezza dei dati di adesso. */
function space(folder: Folder, copy: CopyFile, version: number | null): { needed: number; free: number } {
  const fileList = copy.format === 2 ? (copy.folders ?? []) : folder.folders;
  const files = fileList.reduce((n, f) => n + f.bytes, 0);
  const safety = sizeOf(DB_PATH) + sizeOf(`${DB_PATH}-wal`);
  return { needed: copy.bytes * (version === LATEST_VERSION ? 1 : 2) + files + safety + MARGIN, free: freeBytes(path.dirname(DATA_DIR)) };
}

const describe = (l: Look) => {
  const folder = l.folder!;
  return {
    // I dati di adesso finiranno in una cartella che comincia così, seguita da data e ora
    aside: `${path.basename(DATA_DIR)}_prima_del_ripristino_`,
    folder: folder.path, hasKey: folder.hasKey, folders: folder.folders, checking: !l.ended, latest: LATEST_VERSION,
    free: freeBytes(path.dirname(DATA_DIR)),
    copies: folder.copies.map((c) => {
      const r = l.results.get(c.name) ?? { state: l.ended ? 'unreadable' : 'checking', version: null, passwords: 'none' } as Checked;
      return {
        name: c.name,
        bytes: c.bytes,
        totalBytes: c.totalBytes ?? c.bytes,
        slot: c.slot ?? null,
        otherPc: otherPcOf(c),
        format: c.format ?? 1,
        hasKey: c.hasKey ?? folder.hasKey,
        folders: c.folders ?? folder.folders,
        at: c.at,
        ...r,
        needed: space(folder, c, r.version).needed
      };
    })
  };
};

/** Copie di una cartella (vuota = quella impostata). Risponde appena c'è l'elenco: lo stato di ognuna arriva chiedendo di nuovo. */
export async function listCopies(asked: string, refresh: boolean) {
  if (!look || look.asked !== asked || refresh) {
    look?.child.kill();
    look = startLook(asked);
  }
  const mine = look;
  await mine.first;
  if (mine.error && !mine.folder) { if (look === mine) look = null; throw mine.error; }
  return describe(mine);
}

/** Elimina una o più copie di backup dalla cartella indicata (o da quella configurata) e invalida la cache di controllo. */
export function deleteCopies(folder: string, copies: string[]): { deleted: string[]; failed: Array<{ name: string; error: string }>; renumbered: number } {
  if (restoreRunning()) throw new HttpError(409, 'È in corso un ripristino: impossibile eliminare copie adesso');
  refuseDuringLongWork();
  const targetDir = folder ? path.resolve(folder) : backupDir();
  if (folder && !path.isAbsolute(folder)) throw refusal('path');
  const problem = backupDirProblem(targetDir);
  if (problem) throw new HttpError(400, problem, { field: 'folder' });
  const dataName = path.basename(DATA_DIR).toLowerCase();
  const relTop = path.relative(path.dirname(DATA_DIR), targetDir).split(path.sep)[0].toLowerCase();
  if (relTop.startsWith(`${dataName}_ripristino_`) || relTop.startsWith(`${dataName}_prima_del_ripristino_`)) throw refusal('inside');

  const unique = [...new Set(copies.map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 100);
  if (!unique.length) throw new HttpError(400, 'Nessuna copia selezionata');

  const deleted: string[] = [];
  const failed: Array<{ name: string; error: string }> = [];
  let renumbered = 0;
  for (const name of unique) {
    try {
      const r = deleteBackupCopy(targetDir, name);
      deleted.push(name);
      renumbered += r.renumbered;
    } catch (e) {
      failed.push({ name, error: (e as Error).message });
    }
  }
  // Invalida la cache e interrompe l'eventuale controllo in corso così la prossima lettura riflette la cartella reale
  if (deleted.length > 0) {
    look?.child.kill();
    look = null;
    checked.clear();
  }
  return { deleted, failed, renumbered };
}

// ---- Ripristino ----

interface RestoreJob { id: string; copy: string; step: 'controllo' | 'copia' | 'salvataggio' | 'riavvio'; copied: number; total: number }
let job: RestoreJob | null = null;
/** L'ultimo non riuscito prima del riavvio, finché non se ne chiede un altro: chi aveva chiuso la pagina lo trova lì. */
let failure: { id: string; copy: string; at: string; error: string } | null = null;
/** Eliminazione di una copia preparata a metà: una preparazione nuova usa la stessa cartella, quindi la aspetta. */
let removing: Promise<void> = Promise.resolve();

const restoreRunning = (): boolean => job !== null;
export const restoreStatus = () => ({ job, failure });

/** Si ferma con un errore per l'utente se adesso Wattly non si può riavviare: vale per la pagina e per l'icona accanto all'orologio. */
export function refuseRestart(): void {
  if (restoreRunning()) throw new HttpError(409, 'È in corso un ripristino: Wattly riparte da solo quando ha finito');
  refuseDuringLongWork();
}

/**
 * Comincia un ripristino: si controlla tutto, poi si prepara dopo la risposta. Password, ruolo e riavvio possibile li guarda già chi chiama;
 * da lì a `job` non ci sono attese, quindi di due richieste insieme ne passa una.
 */
export async function startRestore(folder: string, copy: string, by: string): Promise<{ id: string; aside: string }> {
  if (job) throw new HttpError(409, 'È già in corso un ripristino');
  refuseDuringLongWork();
  const id = crypto.randomUUID();
  const current: RestoreJob = { id, copy, step: 'controllo', copied: 0, total: 0 };
  job = current;
  failure = null;
  try {
    const l = startLook(folder, copy);
    await l.first;
    while (!l.ended) await new Promise((r) => { setTimeout(r, 50); });
    if (l.error) throw l.error;
    const found = l.folder!;
    const file = found.copies[0];
    const { state, version } = l.results.get(copy) ?? { state: 'unreadable' as const, version: null };
    if (state !== 'ok') throw refusal(state);
    const { needed, free } = space(found, file, version);
    if (free < needed) throw new HttpError(507, `Spazio insufficiente sul disco: servono ${gigabytes(needed)} GB, ce ne sono ${gigabytes(free)}`);
    // Prima di copiare tutto: se il disco delle copie non c'è, quella di sicurezza non riuscirebbe
    try { fs.mkdirSync(backupDir(), { recursive: true }); } catch {
      throw new HttpError(409, 'La cartella impostata per le copie non è raggiungibile: prima di ripristinare Wattly deve salvarci i dati di adesso');
    }
    const note: RestoreNote = {
      id, state: 'preparazione', requestedAt: new Date().toISOString(), by, folder: found.path, copy, aside: `${path.basename(DATA_DIR)}_prima_del_ripristino_${stamp()}`, tries: 0
    };
    console.log(`[Ripristino] ${by} ripristina ${copy} da ${found.path}`);
    void prepare(current, note, folder).catch((e) => {
      const error = e instanceof HttpError ? e.message : `Ripristino non riuscito: ${(e as Error).message}`;
      console.error('[Ripristino] Non riuscito, i dati sono come prima:', error);
      failure = { id, copy, at: new Date().toISOString(), error };
      removing = removeCopy(half).catch((e2) => { console.error('[Ripristino] Avanzi non tolti:', (e2 as Error).message); });
    }).finally(() => { if (current.step !== 'riavvio') { holdForRestore(null); job = null; } });
    return { id, aside: note.aside };
  } catch (e) {
    job = null;
    throw e;
  }
}

const gigabytes = (n: number) => (n / 1024 ** 3).toFixed(1).replace('.', ',');
const half = `${DATA_DIR}_ripristino_in_corso`;

async function prepare(current: RestoreJob, note: RestoreNote, folder: string): Promise<void> {
  holdForRestore(SLOT_RE.test(note.copy) ? path.join(note.folder, note.copy) : path.join(note.folder, 'db', note.copy));
  current.step = 'copia';
  await Promise.all([leftoversGone(), removing]);
  let prepared: Prepared | null = null;
  const modulesOn = (sqlite.prepare('SELECT id FROM modules WHERE enabled = 1').all() as Array<{ id: string }>).map((m) => m.id);
  await work({ type: 'prepare', folder, copy: note.copy, note, modulesOn }, (m) => {
    if (m.progress) Object.assign(current, m.progress);
    if (m.prepared) prepared = m.prepared;
  }).done;

  current.step = 'salvataggio';
  // Occupa il server finché non ha finito: prima si lascia leggere alla pagina a che punto è
  await new Promise((r) => { setTimeout(r, 1200); });
  const saved = runBackup(BEFORE_RESTORE);
  if (!saved.ok && /malformed|not a database/i.test(saved.error ?? '')) {
    throw new HttpError(500, 'I dati di adesso sono danneggiati e non se ne può fare una copia di sicurezza, quindi da qui non si ripristina nulla. Chiudi Wattly e usa scripts\\windows\\ripristina_backup.ps1, che li mette da parte come sono: il README spiega come');
  }
  if (!saved.ok) throw new HttpError(500, `La copia di sicurezza dei dati di adesso non è riuscita, quindi non si ripristina nulla: ${saved.error}`);

  // Durante la preparazione gli altri hanno continuato a lavorare
  refuseDuringLongWork();
  if (!canRestart()) throw new HttpError(409, 'Wattly non si può più riavviare da qui');
  const { sizes, ...found } = prepared as Prepared | null ?? { sizes: null };
  if (!sizes?.db || sizeOf(path.join(half, 'wattly.db')) !== sizes.db || sizeOf(path.join(half, '.secret.key')) !== sizes.key) throw refusal('incomplete');
  writeNote(half, { ...note, ...found, state: 'chiesto', requestedAt: new Date().toISOString(), safety: saved.backupFolder ?? (saved.dbFile && path.basename(saved.dbFile)), keep: settingsOfThisPc() });
  await moveFolder(half, `${DATA_DIR}_ripristino_pronto`);
  // Da qui la richiesta vale: si chiude subito. Chi sta ancora salvando scrive nei dati di adesso, che vengono messi da parte
  current.step = 'riavvio';
  console.log(`[Ripristino] Copia pronta. I dati di adesso andranno in ${note.aside}`);
  restartServer();
}
