/**
 * Backup automatico completo con numerazione per retention (Formato 2):
 * Nella cartella di backup (Impostazioni → Dati → Copie di sicurezza; predefinita `app/backup`, meglio un disco esterno o di rete):
 *   backup_01_AAAA-MM-GG_HHMMSS/   copia più recente, con struttura pulita identica a `data/`:
 *     wattly.db                     copia coerente del database (VACUUM INTO)
 *     .secret.key                   chiave che decifra le password salvate
 *     uploads|modulistica|templates|portale|moduli|https/
 *     backup.json                   metadati della copia (formato, data, conteggi)
 *   backup_02_... .. backup_NN_...  copie precedenti fino al limite impostato (`backupKeep`).
 *   Un file uguale a quello della copia precedente è un secondo nome dello stesso file (hardlink), per non occupare altro spazio; dove il disco
 *   non lo permette si copia. Mai un secondo nome dei file in uso, e nessuno scrive dentro una copia finita.
 *   _backup_in_corso_<...>          copia da finire, o da finire di togliere: non conta mai, e la copia successiva la elimina
 *   privato/<data>/                 cartelle private dell'installazione (codice e note fuori da Git), se presenti
 *   ultimo_backup.json              esito dell'ultima esecuzione
 * Più installazioni possono usare la stessa cartella: ognuna numera, conta e toglie solo le proprie copie (`owner` in backup.json).
 * Retrocompatibilità: `listSnapshots()` e il ripristino leggono anche le vecchie copie Formato 1 (`db/wattly_*.db`, `chiave/`, `file/`).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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
  /** Nome del PC, solo se la copia è di un'altra installazione. */
  otherPc?: string;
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
/** Questa installazione: il PC e la sua cartella dei dati. Non sta nei dati, che un ripristino porta anche su un altro PC. */
const OWNER = createHash('sha256').update(`${os.hostname()}|${path.resolve(DATA_DIR)}`.toLowerCase()).digest('hex').slice(0, 12);
/** Nome del PC di una copia di un'altra installazione. Le copie senza proprietario sono di prima: valgono come proprie. */
export const otherPcOf = (c: { owner?: unknown; computer?: unknown }): string | undefined => (typeof c.owner === 'string' && c.owner !== OWNER ? String(c.computer || '?') : undefined);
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

function dateIsoFromStamp(y: string, mo: string, d: string, h: string, mi: string, s: string): string {
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).toISOString();
}

function sameFile(s: string, d: string): boolean {
  const ss = fs.statSync(s);
  try { const ds = fs.statSync(d); return ds.size === ss.size && Math.abs(ds.mtimeMs - ss.mtimeMs) < 2000; } catch { return false; /* manca */ }
}
/**
 * Come `sameFile`, ma due secondi di differenza bastano a dire che il file è cambiato: qui una svista resterebbe in tutte le copie dopo.
 * Un disco che tiene solo i secondi interi va bene lo stesso.
 */
function unchanged(now: fs.Stats, saved: string): boolean {
  const s = fs.lstatSync(saved, { throwIfNoEntry: false });
  return Boolean(s?.isFile()) && s!.size === now.size && (Math.abs(s!.mtimeMs - now.mtimeMs) < 10 || s!.mtimeMs === Math.trunc(now.mtimeMs / 1000) * 1000);
}

/**
 * Lo stesso file o cartella, anche se il percorso è scritto in un altro modo: maiuscole, nomi brevi, collegamenti, dischi di rete.
 * Nel dubbio sì: qui serve a non eliminarlo.
 */
function sameOnDisk(a: string, b: string): boolean {
  const real = (p: string) => (process.platform === 'win32' ? fs.realpathSync.native(p).toLowerCase() : fs.realpathSync.native(p));
  try { return real(a) === real(b); } catch { return true; }
}

interface Copied { copied: number; linked: number; checked: number; bytes: number; failed: string[] }

/** Il disco delle copie non può ricevere altro: non è un file che non si legge, e la copia non si può finire. */
const targetFull = (e: unknown): boolean => ['ENOSPC', 'EDQUOT', 'EROFS'].includes((e as NodeJS.ErrnoException).code ?? '');
function noteFailure(e: unknown, name: string, acc: Copied): void {
  if (targetFull(e)) throw e;
  console.error('[Backup]', (e as Error).message);
  acc.failed.push(name);
}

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
      copyWithTime(s, d);
      acc.copied++;
    } catch (err) { noteFailure(err, name, acc); }
  }
}

/** Il file `from` della copia precedente anche in quella nuova: un secondo nome, o una copia dove il disco non lo permette. */
function carryOver(from: string, to: string): boolean {
  try { fs.linkSync(from, to); return true; } catch { /* disco senza nomi doppi, o troppi per un file solo */ }
  copyWithTime(from, to);
  return false;
}
function copyWithTime(from: string, to: string): void {
  const s = fs.statSync(from);
  fs.copyFileSync(from, to);
  fs.utimesSync(to, s.atime, s.mtime);
}

/**
 * Copia una cartella dentro una copia nuova; `prev` è la stessa cartella nella copia precedente. Di ciò che adesso non si legge si tiene quello
 * dell'ultima volta: altrimenti, passate le copie da conservare, di un file rovinato non ne resterebbe più nessuno buono.
 */
function mirrorIntoSlot(src: string, dst: string, prev: string | null, acc: Copied, skip?: (rel: string) => boolean, rel = ''): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  let found: ReturnType<typeof entriesOf>;
  try { found = entriesOf(src); } catch (e) {
    noteFailure(e, path.basename(src), acc);
    if (prev && prev !== src && fs.existsSync(prev)) mirrorIntoSlot(prev, dst, prev, acc);
    return;
  }
  for (const { name, s: stats, error } of found) {
    const childRel = rel ? path.join(rel, name) : name;
    if (skip?.(childRel)) continue;
    const from = path.join(src, name);
    const to = path.join(dst, name);
    const saved = prev && path.join(prev, name);
    if (stats?.isDirectory()) { mirrorIntoSlot(from, to, saved, acc, skip, childRel); continue; }
    if (stats && !stats.isFile()) continue; // collegamenti: porterebbero altrove
    acc.checked++;
    try {
      if (error) throw error;
      if (saved && unchanged(stats, saved)) { if (carryOver(saved, to)) acc.linked++; else acc.copied++; }
      else { copyWithTime(from, to); acc.copied++; }
      acc.bytes += stats.size;
    } catch (e) {
      noteFailure(e, name, acc);
      fs.rmSync(to, { force: true });
      if (saved && fs.lstatSync(saved, { throwIfNoEntry: false })?.isFile()) carryOver(saved, to);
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

/** Avanzi di copie da finire o da finire di togliere: quelli ancora in uso li elimina una copia dopo. */
function cleanupStaging(dir: string) {
  // Quelle con il segno di un'altra installazione possono essere in corso proprio adesso
  const others = new RegExp(`^${STAGING_PREFIX}(?!${OWNER}_)[0-9a-f]{12}_`);
  for (const f of fs.readdirSync(dir)) if (f.startsWith(STAGING_PREFIX) && !others.test(f)) removeFolder(path.join(dir, f));
}
function removeFolder(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (e) { console.error('[Backup] Cartella non ancora eliminata:', (e as Error).message); }
}

/** Toglie una copia. Prima perde il nome: un'eliminazione interrotta non deve lasciare in elenco una copia con metà dei file. */
function dropSlot(dir: string, name: string): boolean {
  const gone = path.join(dir, `${STAGING_PREFIX}${OWNER}_tolta_${name}`);
  try { fs.renameSync(path.join(dir, name), gone); } catch (e) { console.error('[Backup] Copia vecchia in uso, si toglie la prossima volta:', (e as Error).message); return false; }
  removeFolder(gone);
  return true;
}

/** Dà il nome definitivo alla copia finita: un antivirus tiene occupati per un attimo i file appena scritti. */
function settleName(from: string, to: string): void {
  for (let i = 1; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= 10 || !['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

interface SlotEntry { name: string; slot: number; stampPart: string; createdAt: string; totalBytes: number | null; otherPc?: string }

/** Copie numerate, prima le proprie e dalla più recente. Una cartella con quel nome ma senza database non è una copia: non si rinumera e non si toglie. */
function readSlots(dir: string): SlotEntry[] {
  if (!fs.existsSync(dir)) return [];
  return entriesOf(dir).flatMap(({ name, s }) => {
    if (!s?.isDirectory()) return [];
    const m = SLOT_RE.exec(name);
    if (!m || !fs.existsSync(path.join(dir, name, 'wattly.db'))) return [];
    const stampPart = `${m[2]}-${m[3]}-${m[4]}_${m[5]}${m[6]}${m[7]}`;
    return [{ name, slot: Number(m[1]), stampPart, createdAt: dateIsoFromStamp(m[2], m[3], m[4], m[5], m[6], m[7]), ...savedInfo(path.join(dir, name)) }];
  }).sort((a, b) => (a.otherPc ?? '').localeCompare(b.otherPc ?? '') || a.slot - b.slot || b.stampPart.localeCompare(a.stampPart));
}

function slotName(slot: number, stampPart: string, keep: number): string {
  const width = Math.max(2, String(keep).length);
  return `backup_${String(slot).padStart(width, '0')}_${stampPart}`;
}

/** Copia di sicurezza che il ripristino fa da sé, prima di scambiare i dati. */
export const BEFORE_RESTORE = 'prima di un ripristino';

export function runBackup(trigger = 'manuale'): BackupResult {
  const t0 = Date.now();
  const dir = backupDir();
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
  // Rinumerare le copie toglierebbe di sotto quella che si sta leggendo; quella di sicurezza arriva a lettura finita
  if (restoring && trigger !== BEFORE_RESTORE) return { ...result, error: 'È in corso un ripristino: la copia si può fare quando è finito' };
  running = true;
  const staging = path.join(dir, `${STAGING_PREFIX}${OWNER}_${stamp()}`);
  try {
    const problem = backupDirProblem(dir);
    if (problem) throw new Error(problem);
    fs.mkdirSync(dir, { recursive: true });
    cleanupStaging(dir);
    fs.mkdirSync(staging, { recursive: true });

    const allSlots = readSlots(dir);
    const existingSlots = allSlots.filter((e) => !e.otherPc);
    // Due copie nello stesso secondo: la data nel nome distingue una copia dall'altra anche quando cambiano i numeri
    const at = new Date();
    while (allSlots.some((e) => e.stampPart === stamp(at))) at.setSeconds(at.getSeconds() + 1);
    const nowStamp = stamp(at);
    const prevSlotDir = existingSlots[0] ? path.join(dir, existingSlots[0].name) : null;

    // 1. Database pulito (`wattly.db`) dentro lo slot
    const dbFile = path.join(staging, 'wattly.db');
    snapshotDatabase(dbFile);
    result.dbBytes = fs.statSync(dbFile).size;

    // 2. Chiave di cifratura nella stessa posizione di data/
    const key = path.join(DATA_DIR, '.secret.key');
    if (fs.existsSync(key)) fs.copyFileSync(key, path.join(staging, '.secret.key'));

    // 3. Alberatura pulita identica a data/
    const acc: Copied = { copied: 0, linked: 0, checked: 0, bytes: 0, failed: [] };
    for (const [src, name] of [
      [UPLOADS_DIR, 'uploads'],
      [MODULISTICA_DIR, 'modulistica'],
      [TEMPLATES_DIR, 'templates'],
      [PORTAL_FILES_DIR, 'portale'],
      [path.join(DATA_DIR, 'https'), 'https']
    ] as const) {
      mirrorIntoSlot(src, path.join(staging, name), prevSlotDir ? path.join(prevSlotDir, name) : null, acc,
        // Modello PDF che si sta scrivendo adesso (build-moduli-v3.mjs): tra un attimo cambia nome, e si rifà comunque all'avvio
        name === 'templates' ? (rel) => rel.endsWith('.pdf.tmp') : undefined);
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
      owner: OWNER,
      computer: os.hostname(),
      createdAt: result.at,
      trigger,
      dbBytes: result.dbBytes,
      totalBytes: result.dbBytes + acc.bytes,
      filesCopied: acc.copied,
      filesLinked: acc.linked,
      filesChecked: acc.checked,
      clients,
      contracts
    }, null, 2));

    // 4. La copia nuova diventa la 01 e le altre scalano. Si toglie per ultimo, quando quella nuova è già al suo posto: comunque ci si
    // fermi restano almeno le copie buone di prima. I numeri servono a chi guarda la cartella: uno non cambiato si sistema alla copia dopo
    const keep = Math.max(1, getSettings().backupKeep);
    const isHeld = (e: SlotEntry) => Boolean(restoring && sameOnDisk(restoring, path.join(dir, e.name)));
    // Un tentativo automatico dopo un errore sostituisce la copia incompleta che quello prima ha lasciato oggi, e solo quella
    const prev = lastBackup();
    const partial = trigger === 'automatico' && prev && !prev.ok && prev.trigger === trigger ? prev.backupFolder ?? '' : '';
    const replaced = existingSlots.find((e) => partial.endsWith(`_${e.stampPart}`) && e.stampPart.slice(0, 10) === nowStamp.slice(0, 10) && !isHeld(e));
    const retained: SlotEntry[] = [];
    const extra: SlotEntry[] = replaced ? [replaced] : [];
    for (const e of existingSlots) if (e !== replaced) (retained.length + 2 <= keep || isHeld(e) ? retained : extra).push(e);
    const width = Math.max(keep, retained.length + 1);
    for (let i = retained.length - 1; i >= 0; i--) {
      const [from, to] = [retained[i].name, slotName(i + 2, retained[i].stampPart, width)].map((n) => path.join(dir, n));
      if (from === to) continue;
      const held = isHeld(retained[i]);
      try { fs.renameSync(from, to); if (held) restoring = to; } catch (e) { console.error('[Backup] Copia vecchia in uso, tiene il numero che ha:', (e as Error).message); }
    }
    const finalName = slotName(1, nowStamp, width);
    const finalDir = path.join(dir, finalName);
    settleName(staging, finalDir);
    result.slot = 1;
    result.backupFolder = finalName;
    result.dbFile = path.join(finalDir, 'wattly.db');
    for (const e of extra) if (dropSlot(dir, e.name) && e !== replaced) result.removedSnapshots++;

    if (acc.failed.length) throw new Error(`Database copiato, ma ${acc.failed.length} file non si leggono: ${acc.failed.slice(0, 5).join(', ')}`);
    // Retention anche per le vecchie copie Formato 1 (`db/wattly_*.db`), solo dopo una copia Formato 2 riuscita
    const legacyDir = path.join(dir, 'db');
    if (fs.existsSync(legacyDir)) {
      const legacyFiles = fs.readdirSync(legacyDir).filter((f) => SNAPSHOT_RE.test(f)).sort().reverse();
      const allowedLegacy = Math.max(0, keep - readSlots(dir).filter((e) => !e.otherPc).length);
      for (const name of legacyFiles.slice(allowedLegacy)) {
        const legacyPath = path.join(legacyDir, name);
        if (restoring && (sameOnDisk(restoring, legacyPath) || path.basename(restoring) === name)) continue;
        try {
          fs.rmSync(legacyPath, { force: true });
          result.removedSnapshots++;
        } catch (e) { console.error('[Backup] Vecchia copia Formato 1 in uso, si toglie la prossima volta:', (e as Error).message); }
      }
    }
    result.ok = true;
  } catch (e) {
    result.error = (e as Error).message;
    console.error('[Backup]', result.error);
    removeFolder(staging);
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

/** Come si chiama adesso una copia: a ogni copia nuova le altre cambiano numero, la data resta. */
export function currentName(name: string): string {
  const day = SLOT_RE.test(name) && name.slice(name.indexOf('_', 7));
  return (day && readSlots(backupDir()).find((e) => e.name.endsWith(day))?.name) || name;
}

/** Di chi è e quanto pesa una copia, scritto quando è stata fatta: contarne i file ogni volta fermerebbe il server, con anni di allegati su un disco di rete. */
function savedInfo(slotDir: string): { totalBytes: number | null; otherPc?: string } {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(slotDir, 'backup.json'), 'utf8')) as { totalBytes?: number; owner?: string; computer?: string };
    return { totalBytes: Number(c.totalBytes) || null, otherPc: otherPcOf(c) };
  } catch { return { totalBytes: null }; }
}

/** Rinumerazione immediata delle sole copie Formato 2 di questa installazione (`01..NN`). Non tocca mai quelle di altri PC. */
function renumberOwnSlots(dir: string): number {
  const own = readSlots(dir).filter((e) => !e.otherPc);
  const width = Math.max(getSettings().backupKeep, own.length);
  let moved = 0;
  // Passaggio temporaneo se c'è un salto di nomi verso il basso (es. eliminato 01 -> 02 diventa 01)
  for (let i = 0; i < own.length; i++) {
    const desired = slotName(i + 1, own[i].stampPart, width);
    if (own[i].name === desired) continue;
    const from = path.join(dir, own[i].name);
    const to = path.join(dir, desired);
    if (fs.existsSync(to)) continue;
    try { fs.renameSync(from, to); moved++; } catch (e) { console.error('[Backup] Copia non rinumerata:', (e as Error).message); }
  }
  return moved;
}

/**
 * Elimina in sicurezza una singola copia di backup riconosciuta da Wattly (Formato 2 `backup_NN_*` o Formato 1 `db/wattly_*.db`).
 * Gli hardlink delle copie adiacenti restano intatti.
 */
export function deleteBackupCopy(rawDir: string, name: string): { format: 2 | 1; renumbered: number } {
  if (running) throw Object.assign(new Error('Backup già in corso: riprova quando è finito'), { status: 409 });
  if (restoring) throw Object.assign(new Error('È in corso un ripristino: impossibile eliminare copie adesso'), { status: 409 });
  if (!name || path.basename(name) !== name || name.includes('/') || name.includes('\\')) {
    throw Object.assign(new Error('Nome copia non valido'), { status: 400 });
  }
  const resolved = path.resolve(rawDir || backupDir());
  const problem = backupDirProblem(resolved);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  let dir: string;
  try { dir = fs.realpathSync.native(resolved); } catch {
    throw Object.assign(new Error('La cartella delle copie non esiste o non è accessibile'), { status: 404 });
  }

  if (SLOT_RE.test(name)) {
    const target = path.join(dir, name);
    const s = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!s) throw Object.assign(new Error('Questa copia non c\'è più'), { status: 404 });
    if (!s.isDirectory() || s.isSymbolicLink()) throw Object.assign(new Error('Voce non valida: non è una cartella di backup'), { status: 400 });
    const dbFile = path.join(target, 'wattly.db');
    const ds = fs.lstatSync(dbFile, { throwIfNoEntry: false });
    if (!ds || !ds.isFile() || ds.isSymbolicLink()) throw Object.assign(new Error('La cartella non contiene un database Wattly valido'), { status: 400 });
    if (!dropSlot(dir, name)) throw Object.assign(new Error('Copia in uso da un altro programma: riprova tra poco'), { status: 409 });
    const renumbered = renumberOwnSlots(dir);
    return { format: 2, renumbered };
  }

  if (/^wattly_.+\.db$/i.test(name)) {
    const legacyDir = path.join(dir, 'db');
    const ds = fs.lstatSync(legacyDir, { throwIfNoEntry: false });
    if (!ds || !ds.isDirectory() || ds.isSymbolicLink()) throw Object.assign(new Error('Questa copia non c\'è più'), { status: 404 });
    const target = path.join(legacyDir, name);
    const s = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!s) throw Object.assign(new Error('Questa copia non c\'è più'), { status: 404 });
    if (!s.isFile() || s.isSymbolicLink()) throw Object.assign(new Error('Voce non valida: non è un file di backup'), { status: 400 });
    fs.rmSync(target, { force: true });
    for (const side of ['-wal', '-shm', '-journal']) fs.rmSync(`${target}${side}`, { force: true });
    return { format: 1, renumbered: 0 };
  }

  throw Object.assign(new Error('Nome non riconosciuto come copia di Wattly'), { status: 400 });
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
      totalBytes: s.totalBytes ?? bytes,
      slot: s.slot,
      format: 2 as const,
      createdAt: s.createdAt,
      otherPc: s.otherPc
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
