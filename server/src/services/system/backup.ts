/**
 * Backup automatico completo con numerazione per retention (Formato 2):
 * Nella cartella di backup (Impostazioni → Dati → Copie di sicurezza; predefinita `app/backup`, meglio un disco esterno o di rete):
 *   backup_01_AAAA-MM-GG_HHMMSS/   copia più recente, con struttura pulita identica a `data/`:
 *     wattly.db                     copia coerente del database (VACUUM INTO)
 *     .secret.key                   chiave che decifra le password salvate
 *     uploads|modulistica|templates|portale|moduli|https/
 *     backup.json                   metadati dello slot (formato, numero, data, conteggi)
 *   backup_02_... .. backup_NN_...  copie precedenti fino al limite impostato (`backupKeep`).
 *   I file invariati rispetto allo slot precedente usano hardlink NTFS (con fallback a copia) per non duplicare spazio su disco.
 *   privato/<data>/                 cartelle private dell'installazione (codice e note fuori da Git), se presenti
 *   ultimo_backup.json              esito dell'ultima esecuzione
 * Retrocompatibilità: `listSnapshots()` e il ripristino leggono anche le vecchie copie Formato 1 (`db/wattly_*.db`, `chiave/`, `file/`).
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
  filesLinked?: number;
  filesChecked: number;
  removedSnapshots: number;
  durationMs: number;
  error?: string;
  trigger: string;
  slot?: number;
  format?: 2 | 1;
  backupFolder?: string;
}

export interface SnapshotInfo {
  name: string;
  bytes: number;
  totalBytes: number;
  slot: number | null;
  format: 2 | 1;
  createdAt: string;
}

export function backupDir(): string {
  const d = getSettings().backupDir.trim();
  if (d) return path.resolve(d);
  // Cartella dati diversa da quella standard (prove, seconda installazione): le copie le stanno accanto,
  // così non finiscono mai nella cartella backup del gestionale vero.
  const standardData = path.join(APP_ROOT, 'data');
  return path.resolve(DATA_DIR) === path.resolve(standardData) ? path.join(APP_ROOT, 'backup') : `${path.resolve(DATA_DIR)}_backup`;
}

/** Nome delle copie automatiche Formato 1 (solo retrocompatibilità). */
const SNAPSHOT_RE = /^wattly_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})\.db$/;
/** Cartelle numerate per retention (Formato 2): `backup_01_2026-12-30_130000`. */
export const SLOT_RE = /^backup_(\d{2,3})_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})$/;
const STAGING_PREFIX = '_backup_in_corso_';
/** File che Wattly riscrive a ogni avvio accanto ai moduli: esclusi dalle copie. */
const REWRITTEN_MODULE_RE = /^(package\.json|node_modules[\\/]wattly)([\\/]|$)/i;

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

export function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Giorno locale (AAAA-MM-GG) dal nome di uno slot o di uno snapshot. */
function dayOfName(file: string): string {
  const base = path.basename(file);
  const slot = SLOT_RE.exec(base);
  if (slot) return `${slot[2]}-${slot[3]}-${slot[4]}`;
  const snap = SNAPSHOT_RE.exec(base);
  if (snap) return `${snap[1]}-${snap[2]}-${snap[3]}`;
  return '';
}

function dateIsoFromStamp(y: string, mo: string, d: string, h: string, mi: string, s: string): string {
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).toISOString();
}

function sameFile(s: string, d: string): boolean {
  const ss = fs.statSync(s);
  try { const ds = fs.statSync(d); return ds.size === ss.size && Math.abs(ds.mtimeMs - ss.mtimeMs) < 2000; } catch { return false; /* manca */ }
}

/**
 * Lo stesso file o cartella, anche se il percorso è scritto in un altro modo: maiuscole, nomi brevi, collegamenti, dischi di rete.
 * Nel dubbio sì: qui serve a non eliminarlo.
 */
function sameOnDisk(a: string, b: string): boolean {
  const real = (p: string) => (process.platform === 'win32' ? fs.realpathSync.native(p).toLowerCase() : fs.realpathSync.native(p));
  try { return real(a) === real(b); } catch { return true; }
}

interface Copied { copied: number; linked: number; checked: number; failed: string[] }

/** Copia speculare incrementale (per `privato/`): copia solo se il file manca o dimensione/data sono diverse. */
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

/**
 * Copia una cartella dentro un nuovo slot Formato 2:
 * se lo slot precedente ha già lo stesso file (stessa dimensione e data), usa un hardlink NTFS per non duplicare spazio;
 * altrimenti (o se il disco non supporta gli hardlink) copia il file.
 */
function mirrorIntoSlot(src: string, dst: string, prev: string | null, acc: Copied, skip?: (rel: string) => boolean, rel = ''): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const { name, s: found, error } of entriesOf(src)) {
    const childRel = rel ? path.join(rel, name) : name;
    if (skip?.(childRel)) continue;
    const s = path.join(src, name);
    const d = path.join(dst, name);
    const p = prev ? path.join(prev, name) : null;
    if (found?.isDirectory()) {
      mirrorIntoSlot(s, d, p && fs.existsSync(p) ? p : null, acc, skip, childRel);
      continue;
    }
    if (found && !found.isFile()) continue;
    acc.checked++;
    try {
      if (error) throw error;
      if (p && fs.existsSync(p) && sameFile(s, p)) {
        try {
          fs.linkSync(p, d);
          acc.linked++;
          continue;
        } catch { /* fallback a copia su filesystem senza hardlink */ }
      }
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

function cleanupStaging(dir: string) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith(STAGING_PREFIX)) fs.rmSync(path.join(dir, f), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  } catch { /* cartella non ancora leggibile */ }
}

interface SlotEntry { name: string; slot: number; stampPart: string; createdAt: string }

function readSlots(dir: string): SlotEntry[] {
  if (!fs.existsSync(dir)) return [];
  return entriesOf(dir).flatMap(({ name, s }) => {
    if (!s?.isDirectory()) return [];
    const m = SLOT_RE.exec(name);
    if (!m) return [];
    const stampPart = `${m[2]}-${m[3]}-${m[4]}_${m[5]}${m[6]}${m[7]}`;
    return [{ name, slot: Number(m[1]), stampPart, createdAt: dateIsoFromStamp(m[2], m[3], m[4], m[5], m[6], m[7]) }];
  }).sort((a, b) => a.slot - b.slot || b.stampPart.localeCompare(a.stampPart));
}

function updateSlotMeta(slotDir: string, slot: number): void {
  const metaFile = path.join(slotDir, 'backup.json');
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Record<string, unknown>;
    meta.slot = slot;
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2));
  } catch { /* metadati opzionali */ }
}

function folderBytes(dir: string): number {
  let total = 0;
  try {
    for (const { name, s } of entriesOf(dir)) {
      if (!s) continue;
      if (s.isDirectory()) total += folderBytes(path.join(dir, name));
      else if (s.isFile()) total += s.size;
    }
  } catch { /* illeggibile */ }
  return total;
}

function slotName(slot: number, stampPart: string, keep: number): string {
  const width = Math.max(2, String(keep).length);
  return `backup_${String(slot).padStart(width, '0')}_${stampPart}`;
}

export function runBackup(trigger = 'manuale'): BackupResult {
  const t0 = Date.now();
  const dir = backupDir();
  const nowStamp = stamp();
  const result: BackupResult = {
    at: new Date().toISOString(),
    ok: false,
    dir,
    filesCopied: 0,
    filesLinked: 0,
    filesChecked: 0,
    removedSnapshots: 0,
    durationMs: 0,
    trigger,
    format: 2
  };
  if (running) return { ...result, error: 'Backup già in corso' };
  running = true;
  const staging = path.join(dir, `${STAGING_PREFIX}${nowStamp}`);
  try {
    const problem = backupDirProblem(dir);
    if (problem) throw new Error(problem);
    fs.mkdirSync(dir, { recursive: true });
    cleanupStaging(dir);
    fs.mkdirSync(staging, { recursive: true });

    const existingSlots = readSlots(dir);
    const prevSlotDir = existingSlots[0] ? path.join(dir, existingSlots[0].name) : null;

    // 1. Database pulito (`wattly.db`) dentro lo slot
    const dbFile = path.join(staging, 'wattly.db');
    snapshotDatabase(dbFile);
    result.dbBytes = fs.statSync(dbFile).size;

    // 2. Chiave di cifratura nella stessa posizione di data/
    const key = path.join(DATA_DIR, '.secret.key');
    if (fs.existsSync(key)) fs.copyFileSync(key, path.join(staging, '.secret.key'));

    // 3. Alberatura pulita identica a data/ con hardlink NTFS per file invariati
    const acc: Copied = { copied: 0, linked: 0, checked: 0, failed: [] };
    for (const [src, name] of [
      [UPLOADS_DIR, 'uploads'],
      [MODULISTICA_DIR, 'modulistica'],
      [TEMPLATES_DIR, 'templates'],
      [PORTAL_FILES_DIR, 'portale'],
      [path.join(DATA_DIR, 'https'), 'https']
    ] as const) {
      mirrorIntoSlot(src, path.join(staging, name), prevSlotDir ? path.join(prevSlotDir, name) : null, acc);
    }
    mirrorIntoSlot(
      MODULES_DIR,
      path.join(staging, 'moduli'),
      prevSlotDir ? path.join(prevSlotDir, 'moduli') : null,
      acc,
      (rel) => REWRITTEN_MODULE_RE.test(rel)
    );
    backupPrivateFolders(dir, acc);
    result.filesCopied = acc.copied;
    result.filesLinked = acc.linked;
    result.filesChecked = acc.checked;

    const clients = Number((sqlite.prepare('SELECT COUNT(*) as n FROM clients').get() as { n: number }).n);
    const contracts = Number((sqlite.prepare('SELECT COUNT(*) as n FROM contracts').get() as { n: number }).n);
    fs.writeFileSync(path.join(staging, 'backup.json'), JSON.stringify({
      format: 2,
      slot: 1,
      createdAt: result.at,
      trigger,
      dbBytes: result.dbBytes,
      filesCopied: acc.copied,
      filesLinked: acc.linked,
      filesChecked: acc.checked,
      clients,
      contracts
    }, null, 2));

    // 4. Promozione atomica dello slot e rinumerazione retention (01 = più recente)
    const keep = Math.max(1, getSettings().backupKeep);
    const prev = lastBackup();
    const replaceNewest = Boolean(
      trigger === 'automatico' && prev && !prev.ok && prev.trigger === trigger
      && existingSlots[0] && dayOfName(existingSlots[0].name) === nowStamp.slice(0, 10)
      && !(restoring && sameOnDisk(restoring, path.join(dir, existingSlots[0].name)))
    );

    const toKeep = replaceNewest ? existingSlots.slice(1) : existingSlots;
    if (replaceNewest && existingSlots[0]) {
      fs.rmSync(path.join(dir, existingSlots[0].name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }

    // Sposta gli slot esistenti dal fondo verso il basso (k -> k+1): lo slot in ripristino non viene mai eliminato, ma può essere rinumerato evitando duplicati
    const retained: SlotEntry[] = [];
    for (const entry of toKeep) {
      const oldPath = path.join(dir, entry.name);
      const protectedSlot = Boolean(restoring && sameOnDisk(restoring, oldPath));
      if (retained.length + 2 <= keep || protectedSlot) {
        retained.push(entry);
      } else {
        fs.rmSync(oldPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        result.removedSnapshots++;
      }
    }
    const widthBase = Math.max(keep, retained.length + 1);
    for (let i = retained.length - 1; i >= 0; i--) {
      const entry = retained[i];
      const nextSlot = i + 2;
      const oldPath = path.join(dir, entry.name);
      const nextName = slotName(nextSlot, entry.stampPart, widthBase);
      const nextPath = path.join(dir, nextName);
      if (oldPath !== nextPath) {
        fs.renameSync(oldPath, nextPath);
        updateSlotMeta(nextPath, nextSlot);
      }
    }

    const finalName = slotName(1, nowStamp, keep);
    const finalDir = path.join(dir, finalName);
    fs.renameSync(staging, finalDir);
    result.slot = 1;
    result.backupFolder = finalName;
    result.dbFile = path.join(finalDir, 'wattly.db');

    if (acc.failed.length) throw new Error(`Database copiato, ma ${acc.failed.length} file non si leggono: ${acc.failed.slice(0, 5).join(', ')}`);
    result.ok = true;
  } catch (e) {
    result.error = (e as Error).message;
    console.error('[Backup]', result.error);
    try { if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* si ripulisce al prossimo backup */ }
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
  if (result.ok) console.log(`[Backup] completato in ${dir}\\${result.backupFolder} (${result.filesCopied} copiati, ${result.filesLinked ?? 0} collegati, ${Math.round(result.durationMs / 1000)}s)`);
  return result;
}

export function lastBackup(): BackupResult | null {
  const r = sqlite.prepare("SELECT value FROM app_settings WHERE key = '_lastBackup'").get() as { value: string } | undefined;
  try { return r ? (JSON.parse(r.value) as BackupResult) : null; } catch { return null; }
}

/** Restituisce gli slot Formato 2 (`backup_01_*` .. `backup_NN_*`) più eventuali vecchie copie Formato 1 (`db/wattly_*.db`). */
export function listSnapshots(): SnapshotInfo[] {
  const dir = backupDir();
  const slots: SnapshotInfo[] = readSlots(dir).flatMap((s) => {
    const slotDir = path.join(dir, s.name);
    const dbFile = path.join(slotDir, 'wattly.db');
    if (!fs.existsSync(dbFile)) return [];
    const bytes = fs.statSync(dbFile).size;
    return [{
      name: s.name,
      bytes,
      totalBytes: folderBytes(slotDir),
      slot: s.slot,
      format: 2 as const,
      createdAt: s.createdAt
    }];
  });

  const legacyDir = path.join(dir, 'db');
  const legacy: SnapshotInfo[] = fs.existsSync(legacyDir)
    ? fs.readdirSync(legacyDir)
        .filter((f) => SNAPSHOT_RE.test(f))
        .sort()
        .reverse()
        .map((name) => {
          const m = SNAPSHOT_RE.exec(name)!;
          const bytes = fs.statSync(path.join(legacyDir, name)).size;
          return {
            name,
            bytes,
            totalBytes: bytes,
            slot: null,
            format: 1 as const,
            createdAt: dateIsoFromStamp(m[1], m[2], m[3], m[4], m[5], m[6])
          };
        })
    : [];

  return [...slots, ...legacy];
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
