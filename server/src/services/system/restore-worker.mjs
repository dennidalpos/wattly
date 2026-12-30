/**
 * Lavoro pesante dei ripristini, in un processo a parte avviato da restore.ts: controllare database grandi e copiare i file non ferma il
 * server, un database rovinato non lo fa cadere, e alla chiusura di Wattly non c'è da aspettarlo. Riceve un messaggio con il lavoro:
 *   look     che cosa c'è in una cartella delle copie, e se ogni copia è utilizzabile
 *   prepare  copia completa in <dati>_ripristino_in_corso, scritta su disco davvero e ricontata. Il nome _pronto glielo dà il server, alla fine
 * Supporta sia le nuove cartelle numerate per retention (Formato 2: `backup_01_AAAA-MM-GG_HHMMSS/`) sia le vecchie copie Formato 1 (`db/` + `chiave/` + `file/`).
 * Lo usa anche scripts/windows/ripristina_backup.ps1, che i file li copia da sé: `node restore-worker.mjs script <cartella copiata> <dati di
 * adesso> <cartella chiave>` prepara il database con le stesse regole e scrive l'esito in una riga (vedi in fondo).
 * JavaScript puro: gira con `node` anche quando il server parte dai sorgenti.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TRIGGERS } from '../../db/triggers.mjs';

const WINDOWS = process.platform === 'win32';
/** Cartelle di file dentro lo slot (Formato 2) o dentro `file/` (Formato 1). `https` resta quella di questo PC. */
const FOLDERS = ['uploads', 'modulistica', 'templates', 'portale', 'moduli'];
const COPY_RE = /^wattly_.+\.db$/i;
const DATED_RE = /^wattly_(\d{4})-(\d\d)-(\d\d)_(\d\d)(\d\d)(\d\d)\.db$/;
const SLOT_RE = /^backup_(\d{2,3})_(\d{4})-(\d\d)-(\d\d)_(\d\d)(\d\d)(\d\d)$/;
const KEY_RE = /^\.secret(_\d{4}-\d\d-\d\d_\d{6})?\.key$/;
const TABLES = ['users', 'clients', 'contracts', 'suppliers', 'app_settings'];

/** Motivo previsto, con un codice che restore.ts traduce per l'utente. */
class Refused extends Error {}

const send = (message) => new Promise((resolve) => { process.send(message, undefined, undefined, () => { resolve(); }); });
const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
/**
 * Voci di una cartella con il loro tipo vero. `withFileTypes` chiama collegamento anche un file normale di una cartella sincronizzata
 * (OneDrive e simili), che per Windows ha un'aggiunta dello stesso genere. `error` al posto di `s` se una voce non si può guardare.
 */
const entries = (dir) => fs.readdirSync(dir).flatMap((name) => {
  try { const s = stat(path.join(dir, name)); return s ? [{ name, s }] : []; } catch (error) { return [{ name, error }]; }
});
const realFolder = (p) => Boolean(stat(p)?.isDirectory()); // un collegamento non è una cartella per lstat
const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
const localPath = (p) => (WINDOWS ? /^[a-z]:[\\/]/i.test(p) : path.isAbsolute(p));

// ---- Controllo di una copia ----

/** Aperto come immutabile: altrimenti SQLite creerebbe -wal e -shm accanto a una copia in modalità WAL. */
function openCopy(file) {
  const url = file.startsWith('\\\\') ? '//' : WINDOWS ? '///' : '//';
  return new DatabaseSync(`file:${url}${encodeURI(file.replaceAll('\\', '/')).replace(/[?#]/g, encodeURIComponent)}?immutable=1`, { readOnly: true });
}

/** Intestazione e dimensione: una copia tronca si riconosce senza leggerla tutta. Come in ripristina_backup.ps1. */
function wholeFile(file) {
  const b = Buffer.alloc(100);
  const f = fs.openSync(file, 'r');
  let size;
  try { if (fs.readSync(f, b, 0, 100, 0) !== 100) return false; size = fs.fstatSync(f).size; } finally { fs.closeSync(f); }
  if (b.toString('latin1', 0, 16) !== 'SQLite format 3\0') return false;
  const page = b.readUInt16BE(16) === 1 ? 65536 : b.readUInt16BE(16);
  return b.readUInt32BE(24) !== b.readUInt32BE(92) || size >= page * b.readUInt32BE(28);
}

const decrypts = (payload, key) => {
  const [v, iv, tag, enc] = String(payload).split(':');
  if (v !== 'v1' || !iv || !tag || !enc) return false;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    d.update(Buffer.from(enc, 'base64'));
    d.final();
    return true;
  } catch { return false; }
};

/** Password cifrate nel database (portali e casella di posta). */
function secretsOf(db, tables) {
  const out = tables.includes('portal_accounts') ? db.prepare('SELECT secret_enc AS s FROM portal_accounts WHERE secret_enc IS NOT NULL').all().map((r) => r.s) : [];
  const mail = db.prepare("SELECT value FROM app_settings WHERE key = '_mail'").get();
  try { const { secret } = JSON.parse(mail?.value ?? '{}'); if (secret) out.push(secret); } catch { /* impostazione illeggibile: niente da decifrare */ }
  return out;
}

/** Chiavi tra cui cercare quella della copia: opzionale chiave dello slot, poi `chiave/`, poi quella dei dati attuali. */
function keysOf(folder, data, slotDir = null) {
  const out = [];
  if (slotDir) {
    const slotKey = path.join(slotDir, '.secret.key');
    if (stat(slotKey)?.isFile()) out.push({ file: slotKey, own: true, key: Buffer.from(fs.readFileSync(slotKey, 'utf8').trim(), 'base64') });
  }
  const dir = path.join(folder, 'chiave');
  const files = realFolder(dir) ? fs.readdirSync(dir).filter((f) => KEY_RE.test(f)).sort((a, b) => a.length - b.length || b.localeCompare(a)).map((f) => path.join(dir, f)) : [];
  for (const f of files) {
    if (stat(f)?.isFile()) out.push({ file: f, own: true, key: Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64') });
  }
  const currentKey = path.join(data, '.secret.key');
  if (stat(currentKey)?.isFile()) out.push({ file: currentKey, own: false, key: Buffer.from(fs.readFileSync(currentKey, 'utf8').trim(), 'base64') });
  return out.filter((k) => k.key.length === 32);
}

/** La chiave che apre le password della copia: `file` da copiare (null se non serve o non c'è) e se le password si leggeranno. */
function chooseKey(secrets, keys) {
  if (process.env.APP_SECRET) {
    const key = crypto.createHash('sha256').update(process.env.APP_SECRET).digest();
    return { file: null, passwords: !secrets.length ? 'none' : secrets.some((s) => decrypts(s, key)) ? 'ok' : 'unreadable' };
  }
  const right = keys.find((k) => secrets.some((s) => decrypts(s, k.key)));
  return { file: (right ?? keys.find((k) => k.own))?.file ?? null, passwords: !secrets.length ? 'none' : right ? 'ok' : 'unreadable' };
}

/** ok, damaged, foreign, newer, unreadable; la versione del database quando si legge; di una copia utilizzabile anche quanti clienti e pratiche ha. */
function checkCopy(file, latest, keys) {
  let db;
  try {
    if (!wholeFile(file)) return { state: 'damaged', version: null, passwords: 'none' };
    // Con un -wal accanto una parte dei dati è lì: da sola la copia è più vecchia di quello che dice
    if ((stat(`${file}-wal`)?.size ?? 0) > 0) return { state: 'damaged', version: null, passwords: 'none' };
    db = openCopy(file);
    db.exec('PRAGMA trusted_schema = OFF');
    const tables = db.prepare('SELECT name FROM sqlite_master').all().map((r) => r.name);
    const ours = TABLES.every((t) => tables.includes(t));
    const version = ours && tables.includes('db_version') ? Number(db.prepare('SELECT MAX(version) AS v FROM db_version').get().v ?? 0) : null;
    if (version !== null && version > latest) return { state: 'newer', version, passwords: 'none' };
    // I valori fuori dai vincoli non sono danni: il gestionale li apre comunque
    const damage = db.prepare('PRAGMA integrity_check(100000)').all().map((r) => r.integrity_check)
      .filter((m) => m !== 'ok' && !/^(\S+ value in|CHECK constraint failed in) /.test(m));
    if (damage.length) return { state: 'damaged', version, passwords: 'none' };
    if (!ours) return { state: 'foreign', version: null, passwords: 'none' };
    const count = (table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
    return { state: 'ok', version, passwords: chooseKey(secretsOf(db, tables), keys).passwords, clients: count('clients'), contracts: count('contracts') };
  } catch (e) {
    // File occupato (5) o non apribile (14), o errore del disco: non dice nulla sulla copia
    const state = !e.errcode || [5, 10, 14].includes(e.errcode & 255) ? 'unreadable' : 'damaged';
    return { state, version: null, passwords: 'none' };
  } finally { db?.close(); }
}

// ---- Cartella delle copie ----

/** File di una cartella con la loro dimensione, sottocartelle comprese. I collegamenti porterebbero altrove: con uno solo la cartella non si usa. */
function* filesIn(dir, rel = '') {
  for (const { name, s, error } of entries(path.join(dir, rel))) {
    const f = path.join(rel, name);
    if (error) throw error;
    if (s.isSymbolicLink()) throw new Refused('links');
    if (s.isDirectory()) yield* filesIn(dir, f);
    else if (s.isFile()) yield { f, bytes: s.size };
  }
}

function foldersInBase(base) {
  if (stat(base)?.isSymbolicLink()) throw new Refused('links');
  return FOLDERS.flatMap((name) => {
    const dir = path.join(base, name);
    const s = stat(dir);
    if (s?.isSymbolicLink()) throw new Refused('links');
    return s?.isDirectory() ? [{ name, dir, files: [...filesIn(dir)] }] : [];
  });
}

const sourceFolders = (folder) => foldersInBase(path.join(folder, 'file'));

const hasSlotDirs = (folder) => entries(folder).some(({ name, s }) => s?.isDirectory() && SLOT_RE.test(name) && entries(path.join(folder, name)).some((e) => e.name === 'wattly.db' && (!e.s || e.s.isFile())));

/** Percorso vero della cartella, dopo aver controllato che si possa usare. `typed`: scritta a mano, non quella impostata. */
function openFolder({ dir, typed, data }) {
  if (typed && !localPath(dir)) throw new Refused('path');
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const folder = real(dir);
  // Stesso motivo se non c'è, se non si può aprire o se non ha copie: non si dice quali cartelle esistono
  if (!folder || (typed && !localPath(folder))) throw new Refused('none');
  const home = real(data) ?? data;
  const [near, name] = [path.dirname(home), path.basename(home)];
  const first = path.relative(near, folder).split(path.sep)[0].toLowerCase();
  if (isInside(folder, home) || [`${name}_ripristino_`, `${name}_prima_del_ripristino_`].some((s) => first.startsWith(s.toLowerCase()))) throw new Refused('inside');
  if (!realFolder(path.join(folder, 'db')) && !hasSlotDirs(folder)) throw new Refused('none');
  return folder;
}

function listCopies(folder) {
  const slots = entries(folder).flatMap(({ name, s }) => {
    if (!s?.isDirectory()) return [];
    const m = SLOT_RE.exec(name);
    if (!m) return [];
    const slotDir = path.join(folder, name);
    const dbPath = path.join(slotDir, 'wattly.db');
    const dbEntry = entries(slotDir).find((e) => e.name === 'wattly.db');
    if (!dbEntry || (dbEntry.s && !dbEntry.s.isFile())) return [];
    const ds = dbEntry.s ?? { size: 0, mtimeMs: 0 };
    const [, slotStr, y, mo, d, h, mi, sec] = m;
    const rawFolders = foldersInBase(slotDir);
    const folderSummary = rawFolders.map(({ name: fn, files }) => ({ name: fn, files: files.length, bytes: files.reduce((n, x) => n + x.bytes, 0) }));
    const totalBytes = ds.size + folderSummary.reduce((n, x) => n + x.bytes, 0);
    let made = {};
    try { made = JSON.parse(fs.readFileSync(path.join(slotDir, 'backup.json'), 'utf8')) ?? {}; } catch { /* manca o non si legge: non si sa di quale PC è */ }
    return [{
      name,
      owner: made.owner,
      computer: made.computer,
      slot: Number(slotStr),
      format: 2,
      slotDir,
      dbPath,
      bytes: ds.size,
      totalBytes,
      changed: ds.mtimeMs,
      hasKey: Boolean(stat(path.join(slotDir, '.secret.key'))?.isFile()),
      folders: folderSummary,
      at: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec)).toISOString()
    }];
  });

  const dbDir = path.join(folder, 'db');
  const legacy = realFolder(dbDir)
    ? entries(dbDir).filter(({ name, s }) => (!s || s.isFile()) && COPY_RE.test(name)).map(({ name, s = { size: 0, mtimeMs: 0, mtime: new Date(0) } }) => {
        const d = DATED_RE.exec(name)?.slice(1).map(Number);
        return {
          name,
          slot: null,
          format: 1,
          slotDir: null,
          dbPath: path.join(dbDir, name),
          bytes: s.size,
          totalBytes: s.size,
          changed: s.mtimeMs,
          hasKey: false,
          folders: [],
          at: (d ? new Date(d[0], d[1] - 1, d[2], d[3], d[4], d[5]) : s.mtime).toISOString()
        };
      })
    : [];

  return [...slots, ...legacy].sort((a, b) => {
    if (a.format !== b.format) return b.format - a.format;
    if (a.format === 2 && a.slot !== b.slot) return a.slot - b.slot;
    return b.at.localeCompare(a.at) || b.name.localeCompare(a.name);
  });
}

async function look(job) {
  const folder = openFolder(job);
  const copies = listCopies(folder).filter((c) => !job.only || c.name === job.only);
  if (!copies.length) throw new Refused(job.only ? 'gone' : 'none');
  const legacyKeys = keysOf(folder, job.data);
  const legacyFolders = sourceFolders(folder).map(({ name, files }) => ({ name, files: files.length, bytes: files.reduce((n, x) => n + x.bytes, 0) }));
  const publicCopies = copies.map(({ slotDir: _sd, dbPath: _dp, changed: _ch, ...rest }) => ({
    ...rest,
    folders: rest.format === 2 ? rest.folders : legacyFolders,
    hasKey: rest.format === 2 ? rest.hasKey : legacyKeys.some((k) => k.own)
  }));
  const firstSlot = copies.find((c) => c.format === 2);
  const summaryFolders = firstSlot ? firstSlot.folders : legacyFolders;
  await send({
    folder: {
      path: folder,
      hasKey: legacyKeys.some((k) => k.own) || copies.some((c) => c.format === 2 && c.hasKey),
      folders: summaryFolders,
      copies: publicCopies
    }
  });
  for (const c of copies) {
    const keys = c.format === 2 ? keysOf(folder, job.data, c.slotDir) : legacyKeys;
    // L'esito vale finché non cambiano il file e le chiavi con cui si provano le password
    const lock = crypto.createHash('sha256').update(Buffer.concat(keys.map((k) => k.key))).digest('hex');
    const seen = [folder, c.name, c.bytes, c.changed, lock].join('|');
    await send({ copy: { name: c.name, seen, ...(job.known[seen] ?? checkCopy(c.dbPath, job.latest, keys)) } });
  }
}

// ---- Preparazione ----

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Copia un file e aspetta che sia sul disco davvero: se manca la corrente, una copia pronta deve essere intera. */
async function copyFile(from, to) {
  const s = fs.statSync(from);
  for (let i = 1; ; i++) {
    try { fs.copyFileSync(from, to); break; } catch (e) {
      if (i >= 10 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      await pause(500);
    }
  }
  fs.chmodSync(to, 0o666); // uno di sola lettura non si potrebbe scrivere su disco né togliere
  fs.utimesSync(to, s.atime, s.mtime); // la prossima copia di sicurezza riconosce i file già salvati dalla data
  const f = fs.openSync(to, 'r+');
  try { fs.fsyncSync(f); } finally { fs.closeSync(f); }
}

/** File uguali, nome per nome e byte per byte. Una cartella che manca, o con collegamenti, non è uguale a niente. */
function sameFiles(a, b, which = () => true) {
  try {
    const list = (dir) => [...filesIn(dir)].filter((x) => which(x.f)).sort((x, y) => (x.f < y.f ? -1 : 1));
    const [mine, theirs] = [list(a), list(b)];
    return mine.length === theirs.length && mine.every((x, i) => x.f === theirs[i].f && x.bytes === theirs[i].bytes
      && fs.readFileSync(path.join(a, x.f)).equals(fs.readFileSync(path.join(b, x.f))));
  } catch { return false; }
}
/** I file che Wattly riscrive a ogni avvio accanto ai moduli (plugins/loader.ts), e tutto ciò che sta al loro posto: dalla copia non si prende. */
const REWRITTEN = /^(package\.json|node_modules[\\/]wattly)([\\/]|$)/i;
/** Ciò che tutti i moduli possono usare: file sciolti e librerie accanto a loro. */
const shared = (f) => !REWRITTEN.test(f) && (!f.includes(path.sep) || f.toLowerCase().startsWith(`node_modules${path.sep}`));
/**
 * I moduli sono programmi, e una copia può averla preparata chiunque scriva nella sua cartella: resta acceso solo quello acceso anche adesso,
 * con gli stessi file di quello in uso.
 */
function trusted(copied, current, on) {
  if (!on.length || !sameFiles(copied, current, shared)) return [];
  return on.filter((id) => path.basename(id) === id && sameFiles(path.join(copied, id), path.join(current, id)));
}

const TURNED_OFF = 'Spento dal ripristino: non è uguale a un modulo acceso prima. Riaccendilo solo se sai da dove arriva';

/** Il database copiato, pronto per questa installazione. Restituisce i moduli spenti. */
function adapt(file, { id, keep }) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = OFF; PRAGMA trusted_schema = OFF; BEGIN');
    const kind = (name) => db.prepare("SELECT type FROM sqlite_master WHERE name = ? COLLATE NOCASE AND type IN ('table', 'view')").get(name)?.type;
    // Prima di scrivere: una regola messa nella copia potrebbe annullare ciò che segue. Restano solo quelle di Wattly, scritte da Wattly;
    // in un database più vecchio le mette l'aggiornamento, all'avvio
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
    const versions = kind('db_version') ? db.prepare('SELECT version FROM db_version').all().map((r) => Number(r.version)) : [];
    for (const t of TRIGGERS) if (versions.includes(t.since)) db.exec(t.sql);
    if ([kind('sessions'), kind('modules')].includes('view')) throw new Refused('odd');
    // Chi era collegato il giorno della copia non rientra senza password
    if (kind('sessions')) db.exec('DELETE FROM sessions');
    let modulesOff = [];
    if (kind('modules')) {
      // Una copia fatta mentre i moduli erano in prova sembrerebbe un avvio finito male, e ne verrebbe spento uno (plugins/start-guard.ts)
      db.exec('UPDATE modules SET loading_at = NULL, started_at = NULL, bad_starts = 0');
      const off = db.prepare('SELECT id, name FROM modules WHERE enabled IS NOT 0 ORDER BY name').all().filter((m) => !keep.includes(m.id));
      const turnOff = db.prepare('UPDATE modules SET enabled = 0, confirmed_version = NULL, error = ? WHERE id = ?');
      for (const m of off) turnOff.run(TURNED_OFF, m.id);
      modulesOff = off.map((m) => m.name ?? m.id);
    }
    db.exec("DELETE FROM app_settings WHERE key = '_lastRestore'");
    db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_dataId', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id, new Date().toISOString());
    db.exec('COMMIT');
    // Riletto: anche un vincolo della tabella può far ignorare una scrittura senza errori
    const left = kind('sessions') ? db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n : 0;
    const on = kind('modules') ? db.prepare('SELECT id, loading_at AS l, started_at AS s FROM modules WHERE enabled IS NOT 0 OR loading_at IS NOT NULL OR started_at IS NOT NULL').all() : [];
    if (left || on.some((m) => m.l !== null || m.s !== null || !keep.includes(m.id))) throw new Refused('odd');
    return modulesOff;
  } finally { db.close(); }
}

async function prepare(job) {
  const folder = openFolder(job);
  const target = `${job.data}_ripristino_in_corso`;
  const ready = `${job.data}_ripristino_pronto`;
  // Avanzi, anche dello script. _pronto prima perde il nome: un'eliminazione interrotta non deve sembrare una copia completa
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  if (fs.existsSync(ready)) { fs.renameSync(ready, target); fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'ripristino.json'), JSON.stringify(job.note)); // riconosce la cartella come nostra, se ci si ferma

  const found = listCopies(folder).find((c) => c.name === job.copy);
  if (!found) throw new Refused('gone');
  const rawFolders = found.format === 2 ? foldersInBase(found.slotDir) : sourceFolders(folder);
  const folders = rawFolders.map((x) => (x.name === 'moduli' ? { ...x, files: x.files.filter(({ f }) => !REWRITTEN.test(f)) } : x));
  const https = path.join(job.data, 'https');
  if (realFolder(https)) folders.push({ name: 'https', dir: https, files: [...filesIn(https)] });
  const total = found.bytes + folders.reduce((n, x) => n + x.files.reduce((m, y) => m + y.bytes, 0), 0);

  const source = found.dbPath;
  const file = path.join(target, 'wattly.db');
  if ((stat(`${source}-wal`)?.size ?? 0) > 0) throw new Refused('damaged');
  await copyFile(source, file);
  let copied = found.bytes;
  let told = 0;
  await send({ progress: { copied, total } });
  // Si controlla ciò che si userà davvero, non solo l'originale
  const keys = keysOf(folder, job.data, found.slotDir);
  const { state } = checkCopy(file, job.latest, keys);
  if (state !== 'ok') throw new Refused(state);
  const db = openCopy(file);
  let choice;
  try { choice = chooseKey(secretsOf(db, db.prepare('SELECT name FROM sqlite_master').all().map((r) => r.name)), keys); } finally { db.close(); }
  if (choice.file) await copyFile(choice.file, path.join(target, '.secret.key'));
  for (const { name, dir, files } of folders) {
    fs.mkdirSync(path.join(target, name), { recursive: true });
    for (const { f, bytes } of files) {
      const to = path.join(target, name, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      await copyFile(path.join(dir, f), to);
      copied += bytes;
      if (Date.now() - told > 500) { told = Date.now(); await send({ progress: { copied, total } }); }
    }
  }
  const keep = trusted(path.join(target, 'moduli'), path.join(job.data, 'moduli'), job.modulesOn);
  const modulesOff = adapt(file, { id: job.note.id, keep });
  const f = fs.openSync(file, 'r+');
  try { fs.fsyncSync(f); } finally { fs.closeSync(f); }
  // Ricontata: ogni file c'è, della dimensione giusta, e niente di più. Database e chiave li ricontrolla anche il server prima di chiedere lo scambio
  const size = (name) => stat(path.join(target, name))?.size ?? 0;
  const sizes = { db: size('wattly.db'), key: size('.secret.key') };
  const whole = sizes.db > 0 && (!choice.file || sizes.key > 0) && folders.every(({ name, files }) => {
    const there = new Map([...filesIn(path.join(target, name))].map((x) => [x.f, x.bytes]));
    return there.size === files.length && files.every((x) => there.get(x.f) === x.bytes);
  });
  if (!whole) throw new Refused('incomplete');
  await send({ prepared: { modulesOff, passwords: choice.passwords, sizes } });
}

// ---- Per ripristina_backup.ps1 ----

/** Moduli accesi nei dati di adesso, che non si toccano. Nessuno se il database manca o non si legge: allora tornano tutti spenti. */
function modulesOnIn(data, work) {
  const file = path.join(data, 'wattly.db');
  const copy = path.join(work, 'dati_di_adesso.db');
  try {
    if (!stat(file)?.isFile() || stat(`${file}-journal`)?.size) return [];
    // Wattly chiuso di colpo: le ultime scelte sono ancora nel file -wal, e per leggerle si apre una copia
    const pending = Boolean(stat(`${file}-wal`)?.size);
    if (pending) for (const end of ['', '-wal']) fs.copyFileSync(file + end, copy + end);
    const db = pending ? new DatabaseSync(copy) : openCopy(file);
    try { return db.prepare('SELECT id FROM modules WHERE enabled = 1').all().map((m) => m.id); } finally { db.close(); }
  } catch { return []; } finally { for (const end of ['', '-wal', '-shm']) fs.rmSync(copy + end, { force: true }); }
}

/**
 * Mette accanto alla copia la chiave che ne apre le password, se non è quella già copiata dallo script. `dir` è la cartella `chiave` delle copie.
 * Dice se le password si leggeranno, e il nome della chiave quando non è la solita. Un database che non si lascia leggere qui tiene la chiave che ha.
 */
function rightKey(file, target, dir, data) {
  let db;
  try {
    db = openCopy(file);
    const secrets = secretsOf(db, db.prepare('SELECT name FROM sqlite_master').all().map((r) => r.name));
    const { file: key, passwords } = chooseKey(secrets, keysOf(path.dirname(dir), data, target));
    if (passwords !== 'ok' || !key) return { passwords, key: null };
    const mine = path.join(target, '.secret.key');
    if (stat(mine)?.isFile() && fs.readFileSync(mine).equals(fs.readFileSync(key))) return { passwords, key: null };
    if (stat(mine)) fs.chmodSync(mine, 0o666); // può essere di sola lettura
    fs.copyFileSync(key, mine);
    return { passwords, key: key === path.join(data, '.secret.key') ? 'attuale' : path.basename(key) };
  } catch { return { passwords: 'none', key: null }; } finally { db?.close(); }
}

/** Ciò che la pagina fa con `prepare`, dopo che lo script ha copiato database e file. */
function finishScript(target, data, keys) {
  const modules = path.join(target, 'moduli');
  for (const f of ['package.json', path.join('node_modules', 'wattly')]) fs.rmSync(path.join(modules, f), { recursive: true, force: true }); // REWRITTEN
  const keep = trusted(modules, path.join(data, 'moduli'), modulesOnIn(data, target));
  const file = path.join(target, 'wattly.db');
  fs.chmodSync(file, 0o666); // una copia di sola lettura non si potrebbe scrivere
  const chosen = rightKey(file, target, keys, data);
  return { modulesOff: adapt(file, { id: crypto.randomUUID(), keep }), ...chosen };
}

if (process.argv[2] === 'script') {
  let said;
  try { said = finishScript(process.argv[3], process.argv[4], process.argv[5]); } catch (e) {
    said = { error: e instanceof Refused ? 'questa copia non accetta le modifiche che servono per ripristinarla: sceglierne un\'altra' : e.message };
  }
  // Solo caratteri semplici: PowerShell 5.1 leggerebbe male gli accenti
  console.log(JSON.stringify(said).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
}

process.once('message', (job) => {
  void (job.type === 'prepare' ? prepare(job) : look(job))
    .then(() => send({ end: true }), (e) => send({ refused: e instanceof Refused ? e.message : null, error: e.message, code: e.code ?? null }))
    .then(() => process.exit(0));
});
// Il server è uscito: non c'è più nessuno ad aspettare
process.once('disconnect', () => process.exit(0));
