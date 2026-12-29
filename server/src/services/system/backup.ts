/**
 * Backup automatico completo (audit 19/12/2026).
 * Nella cartella di backup (Impostazioni → Dati → Copie di sicurezza; predefinita `app/backup`, meglio un disco esterno o di rete):
 *   db/wattly_<data_ora>.db   copie coerenti del database (VACUUM INTO), le più vecchie oltre il numero impostato vengono tolte
 *   chiave/.secret.key            chiave che decifra le password del portale salvate
 *   file/uploads|modulistica|templates|portale|moduli|https   copia speculare dei file: si copiano solo quelli nuovi o cambiati
 *   privato/<data>/               cartelle private dell'installazione (codice e note fuori da Git), se ci sono: una copia
 *                                 datata solo nei giorni in cui sono cambiate, così resta anche la versione precedente
 *   ultimo_backup.json            esito dell'ultima esecuzione
 * La rotazione toglie solo le copie automatiche: un file .db messo a mano nella cartella `db` non si conta e non si tocca.
 * I file eliminati nel gestionale restano nella copia (prudenza): si possono togliere a mano. Solo nelle cartelle dei moduli si toglie ciò che
 * nel modulo installato non c'è più: con un file in più la copia non sarebbe uguale, e dopo un ripristino il modulo tornerebbe spento.
 */
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, DATA_DIR, MODULES_DIR, MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite, TEMPLATES_DIR, UPLOADS_DIR } from '../../db/connection.js';
import { entriesOf } from '../files/entries.js';
import { getSettings } from './settings.js';

export interface BackupResult {
  at: string;
  ok: boolean;
  dir: string;
  dbFile?: string;
  dbBytes?: number;
  filesCopied: number;
  filesChecked: number;
  removedSnapshots: number;
  durationMs: number;
  error?: string;
  trigger: string;
}

export function backupDir(): string {
  const d = getSettings().backupDir.trim();
  if (d) return path.resolve(d);
  // Cartella dati diversa da quella standard (prove, seconda installazione): le copie le stanno accanto,
  // così non finiscono mai nella cartella backup del gestionale vero.
  const standardData = path.join(APP_ROOT, 'data');
  return path.resolve(DATA_DIR) === path.resolve(standardData) ? path.join(APP_ROOT, 'backup') : `${path.resolve(DATA_DIR)}_backup`;
}

/** Nome delle copie automatiche del database: le altre nella stessa cartella sono dell'utente. */
const SNAPSHOT_RE = /^wattly_\d{4}-\d{2}-\d{2}_\d{6}\.db$/;

/** Copia ancora da finire: prende il nome definitivo solo se riesce, quindi non conta mai come copia. */
const PARTIAL = '.parziale';
const PARTIAL_RE = /^wattly_.+\.db\.parziale(-journal)?$/;

/** Cartelle private dell'installazione, escluse da Git: senza questa copia un guasto del disco le perderebbe. */
const PRIVATE_FOLDERS = ['server/src/private', 'tests/private', 'docs/private', 'documentazione'];

/** Le cartelle private seguono solo i dati veri, non una seconda installazione o una prova (che possono indicarle con WATTLY_PRIVATE_ROOT). */
function privateRoot(): string | null {
  if (process.env.WATTLY_PRIVATE_ROOT) return path.resolve(process.env.WATTLY_PRIVATE_ROOT);
  return path.resolve(DATA_DIR) === path.resolve(APP_ROOT, 'data') ? APP_ROOT : null;
}

/** Motivo per cui una cartella non va bene per le copie, o null. */
export function backupDirProblem(dir: string): string | null {
  if (!path.isAbsolute(dir)) return 'Cartella di backup: serve il percorso completo, disco compreso (es. D:\\CopieGestionale)';
  // path.relative segue le regole del sistema: su Windows maiuscole e minuscole non contano
  const rel = path.relative(path.resolve(DATA_DIR), path.resolve(dir));
  const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  return inside ? 'La cartella di backup non può stare dentro la cartella dei dati' : null;
}

let running = false;

/** Copia che si sta ripristinando: nessuna rotazione la toglie, e la copia giornaliera aspetta. */
let restoring: string | null = null;
export const holdForRestore = (copy: string | null): void => { restoring = copy; };

/**
 * La chiave di un'altra installazione nella stessa cartella (PC cambiato, dati ripristinati da altrove) decifra le password delle copie di prima:
 * si mette accanto con la data, invece di sostituirla. Nomi letti anche da restore-worker.mjs.
 */
function copyKey(key: string, dir: string) {
  const target = path.join(dir, '.secret.key');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(target) && !fs.readFileSync(target).equals(fs.readFileSync(key))) fs.renameSync(target, path.join(dir, `.secret_${stamp()}.key`));
  fs.copyFileSync(key, target);
}

export function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Giorno locale di una copia del database, dal suo nome (wattly_AAAA-MM-GG). */
const snapshotDay = (file: string) => path.basename(file).slice(0, 17);

function sameFile(s: string, d: string): boolean {
  const ss = fs.statSync(s);
  try { const ds = fs.statSync(d); return ds.size === ss.size && Math.abs(ds.mtimeMs - ss.mtimeMs) < 2000; } catch { return false; /* manca */ }
}

/**
 * Lo stesso file, anche se il percorso è scritto in un altro modo: maiuscole, nomi brevi, collegamenti, dischi di rete. Nel dubbio sì: qui
 * serve a non eliminarlo.
 */
function sameOnDisk(a: string, b: string): boolean {
  const real = (p: string) => (process.platform === 'win32' ? fs.realpathSync.native(p).toLowerCase() : fs.realpathSync.native(p));
  try { return real(a) === real(b); } catch { return true; }
}

interface Copied { copied: number; checked: number; failed: string[] }

/** Copia speculare incrementale: copia solo se il file manca o dimensione/data sono diverse. Un file che non si legge non ferma gli altri. */
function mirror(src: string, dst: string, acc: Copied) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const { name, s: found, error } of entriesOf(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (found?.isDirectory()) { mirror(s, d, acc); continue; }
    if (found && !found.isFile()) continue; // collegamenti: porterebbero altrove
    acc.checked++;
    try {
      if (error) throw error;
      if (sameFile(s, d)) continue;
      const ss = fs.statSync(s);
      fs.copyFileSync(s, d);
      fs.utimesSync(d, ss.atime, ss.mtime);
      acc.copied++;
    } catch (err) {
      console.error('[Backup]', (err as Error).message);
      acc.failed.push(name);
    }
  }
}

/** File e cartelle di un modulo: percorso → è una cartella. Si ferma se c'è un collegamento o qualcosa che non si può guardare. */
export function moduleTree(dir: string, rel = '', out = new Map<string, boolean>()): Map<string, boolean> {
  for (const { name, s, error } of entriesOf(path.join(dir, rel))) {
    const f = path.join(rel, name);
    if (error) throw error;
    if (s.isSymbolicLink()) throw new Error(`${f} è un collegamento`);
    out.set(f, s.isDirectory());
    if (s.isDirectory()) moduleTree(dir, f, out);
  }
  return out;
}

/**
 * Toglie dalla copia di un modulo ciò che in quello installato non c'è più. Prima di copiare: un file può essere diventato una cartella, o aver
 * cambiato maiuscole. Se il modulo non si legge tutto, contenuto dei file nuovi compreso, non si toglie niente.
 */
function dropGone(src: string, dst: string): void {
  if (!fs.lstatSync(dst, { throwIfNoEntry: false })?.isDirectory()) return;
  let now: Map<string, boolean>;
  try {
    now = moduleTree(src);
    for (const [f, folder] of now) if (!folder && !sameFile(path.join(src, f), path.join(dst, f))) fs.readFileSync(path.join(src, f));
  } catch (e) { console.error('[Backup]', (e as Error).message); return; }
  if (!now.size) return;
  const clean = (rel: string) => {
    for (const { name, s } of entriesOf(path.join(dst, rel))) {
      const f = path.join(rel, name);
      if (!s || s.isSymbolicLink()) continue;
      if (now.get(f) !== s.isDirectory()) fs.rmSync(path.join(dst, f), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      else if (s.isDirectory()) clean(f);
    }
  };
  clean('');
}

/** I moduli, e le librerie accanto a loro (`node_modules`). Una cartella tolta dall'installazione resta nella copia, come gli altri file. */
function mirrorModules(src: string, dst: string, acc: Copied): void {
  if (fs.existsSync(src)) {
    for (const { name, s } of entriesOf(src)) {
      if (!s?.isDirectory()) continue;
      try { dropGone(path.join(src, name), path.join(dst, name)); } catch (e) {
        console.error('[Backup]', (e as Error).message);
        acc.failed.push(name);
      }
    }
  }
  mirror(src, dst, acc);
}

/** I file di una cartella, anche quelli che non si possono guardare: a dirlo è `mirror`, che come qui non segue i collegamenti. */
const filesOf = (dir: string, rel: string): string[] => entriesOf(path.join(dir, rel)).flatMap(({ name, s }) => {
  const f = path.join(rel, name);
  if (s?.isDirectory()) return filesOf(dir, f);
  return !s || s.isFile() ? [f] : [];
});

/** Copia datata delle cartelle private, solo se qualcosa è cambiato rispetto all'ultima. */
function backupPrivateFolders(dir: string, acc: Copied) {
  const root = privateRoot();
  if (!root) return;
  const folders = PRIVATE_FOLDERS.filter((f) => fs.existsSync(path.join(root, f)));
  if (!folders.length) return;
  const base = path.join(dir, 'privato');
  const last = fs.existsSync(base) ? fs.readdirSync(base).filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort().at(-1) : undefined;
  const files = folders.flatMap((f) => filesOf(root, path.normalize(f)));
  const same = (f: string) => { try { return sameFile(path.join(root, f), path.join(base, last!, f)); } catch { return false; } };
  if (last && files.every(same)) {
    acc.checked += files.length;
    return;
  }
  for (const f of folders) mirror(path.join(root, f), path.join(base, stamp().slice(0, 10), f), acc);
}

/** Copia coerente del solo database (anche per lo scaricamento manuale). */
export function snapshotDatabase(target: string) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  removePartials(dir); // rimaste da un processo chiuso a metà copia
  const partial = target + PARTIAL;
  try {
    sqlite.exec(`VACUUM INTO '${partial.replace(/'/g, "''")}'`);
    fs.renameSync(partial, target);
  } catch (e) {
    removePartials(dir);
    throw e;
  }
}

function removePartials(dir: string) {
  try {
    for (const f of fs.readdirSync(dir)) if (PARTIAL_RE.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  } catch (e) {
    console.error('[Backup]', (e as Error).message); // in uso o cartella non leggibile: si riprova alla copia successiva
  }
}

export function runBackup(trigger = 'manuale'): BackupResult {
  const t0 = Date.now();
  const dir = backupDir();
  const result: BackupResult = { at: new Date().toISOString(), ok: false, dir, filesCopied: 0, filesChecked: 0, removedSnapshots: 0, durationMs: 0, trigger };
  if (running) return { ...result, error: 'Backup già in corso' };
  running = true;
  try {
    const problem = backupDirProblem(dir);
    if (problem) throw new Error(problem);
    // 1. Database
    const dbFile = path.join(dir, 'db', `wattly_${stamp()}.db`);
    snapshotDatabase(dbFile);
    result.dbFile = dbFile;
    result.dbBytes = fs.statSync(dbFile).size;
    // I tentativi automatici ripetuti dopo un errore lasciano una sola copia del database al giorno: non devono scalzare quelle dei giorni prima
    const prev = lastBackup();
    if (trigger === 'automatico' && prev && !prev.ok && prev.trigger === trigger && prev.dbFile && prev.dbFile !== dbFile && path.dirname(prev.dbFile) === path.dirname(dbFile) && snapshotDay(prev.dbFile) === snapshotDay(dbFile)) {
      fs.rmSync(prev.dbFile, { force: true });
    }

    // 2. Chiave di cifratura
    const key = path.join(DATA_DIR, '.secret.key');
    if (fs.existsSync(key)) copyKey(key, path.join(dir, 'chiave'));

    // 3. File (copia incrementale)
    const acc: Copied = { copied: 0, checked: 0, failed: [] };
    for (const [src, name] of [[UPLOADS_DIR, 'uploads'], [MODULISTICA_DIR, 'modulistica'], [TEMPLATES_DIR, 'templates'], [PORTAL_FILES_DIR, 'portale'], [path.join(DATA_DIR, 'https'), 'https']] as const) {
      mirror(src, path.join(dir, 'file', name), acc);
    }
    mirrorModules(MODULES_DIR, path.join(dir, 'file', 'moduli'), acc);
    backupPrivateFolders(dir, acc);
    result.filesCopied = acc.copied;
    result.filesChecked = acc.checked;

    // 4. Rotazione delle copie del database
    const keep = Math.max(1, getSettings().backupKeep);
    // Quella appena fatta conta e resta sempre, anche se altre hanno una data più avanti (orologio sbagliato per un giorno, copie di un altro PC)
    const others = fs.readdirSync(path.join(dir, 'db')).filter((f) => SNAPSHOT_RE.test(f) && f !== path.basename(dbFile)).sort();
    for (const old of others.slice(0, Math.max(0, others.length - (keep - 1)))) {
      if (restoring && sameOnDisk(restoring, path.join(dir, 'db', old))) continue;
      fs.unlinkSync(path.join(dir, 'db', old));
      result.removedSnapshots++;
    }
    if (acc.failed.length) throw new Error(`Database copiato, ma ${acc.failed.length} file non si leggono: ${acc.failed.slice(0, 5).join(', ')}`);
    result.ok = true;
  } catch (e) {
    result.error = (e as Error).message;
    console.error('[Backup]', result.error);
  } finally {
    running = false;
    result.durationMs = Date.now() - t0;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'ultimo_backup.json'), JSON.stringify(result, null, 2));
    } catch { /* cartella non scrivibile: l'esito resta nel DB */ }
    sqlite
      .prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_lastBackup', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(JSON.stringify(result), result.at);
  }
  if (result.ok) console.log(`[Backup] completato in ${dir} (${result.filesCopied} file nuovi, ${Math.round(result.durationMs / 1000)}s)`);
  return result;
}

export function lastBackup(): BackupResult | null {
  const r = sqlite.prepare("SELECT value FROM app_settings WHERE key = '_lastBackup'").get() as { value: string } | undefined;
  try { return r ? (JSON.parse(r.value) as BackupResult) : null; } catch { return null; }
}

export function listSnapshots(): Array<{ name: string; bytes: number }> {
  const d = path.join(backupDir(), 'db');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => SNAPSHOT_RE.test(f)).sort().reverse().map((name) => ({ name, bytes: fs.statSync(path.join(d, name)).size }));
}

/**
 * Pianificazione: ogni giorno dopo l'ora impostata, se l'ultimo backup riuscito è di un giorno precedente.
 * Se il PC era spento all'ora prevista, il backup parte appena il server è acceso.
 */
let started = false;
export function startBackupScheduler() {
  if (started) return;
  started = true;
  const tick = () => {
    try {
      const s = getSettings();
      if (!s.backupEnabled || restoring) return;
      const now = new Date();
      if (now.getHours() < s.backupHour) return;
      const todayAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), s.backupHour).toISOString();
      const last = lastBackup();
      const lastOkAt = last?.ok ? last.at : null;
      // Dopo un errore si riprova al giro successivo, al massimo una volta l'ora
      if (last && !last.ok && Date.now() - Date.parse(last.at) < 3600_000) return;
      if (!lastOkAt || lastOkAt < todayAt) runBackup('automatico');
    } catch (e) {
      console.error('[Backup]', (e as Error).message);
    }
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 10 * 60_000).unref();
}
