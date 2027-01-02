// Ripristino da una copia (scripts/windows/ripristina_backup.ps1) con PowerShell 5.1 e, se c'è, PowerShell 7: lo script vero, copiato in
// programmi finti con dati inventati. Le interruzioni sono vere: il processo si chiude da solo in un punto preciso, come se mancasse la corrente.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP, checker, copyDir, copyRestoreScript, removeData } from './helpers.mjs';

const t = checker();
if (process.platform !== 'win32') { console.log('RIPRISTINO E2E: TUTTO OK (solo Windows, saltato)'); process.exit(0); }
const PORT = 3421; // libera: sulla 3000 può esserci il gestionale vero
const BUSY = 3422;
// Percorso lungo: su GitHub la cartella temporanea ha il nome corto (RUNNER~1), lo script vede quello lungo e il nome del canale non coinciderebbe
const ROOT = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_ripristino_')));
const SYSTEM = path.join(process.env.SystemRoot, 'System32');
const PS51 = path.join(SYSTEM, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const shells = [['5.1', PS51]];
const ps7 = spawnSync('where.exe', ['pwsh.exe'], { encoding: 'utf8' }).stdout?.split(/\r?\n/)[0];
if (ps7) shells.push(['7', ps7]);
const OLD = 'wattly_2027-01-10_130000.db';
const NEW = 'wattly_2027-01-11_130000.db';
const DAMAGED = /danneggiata o incompleta/;

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return null; } };
/** Percorsi e contenuti di una cartella: dice se qualcosa è cambiato. */
const state = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort()
  .map((f) => [f, path.join(dir, f)]).map(([f, p]) => (fs.statSync(p).isFile() ? `${f}:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}` : f)).join('\n') : 'manca');

// Database inventati con le tabelle vere; `mark` dice da quale copia vengono i dati
const SCHEMA = fs.readFileSync(path.join(APP, 'server', 'src', 'db', 'schema-sql.ts'), 'utf8').match(/`([\s\S]+)`/)[1];
function database(file, mark, { schema = SCHEMA, wal = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(`${file}.tmp`);
  if (wal) db.exec('PRAGMA journal_mode = WAL');
  db.exec(`${schema}; CREATE TABLE prova (id INTEGER PRIMARY KEY, testo TEXT); CREATE INDEX prova_testo ON prova(testo);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO prova SELECT i, '${mark} riga inventata ' || i FROM n`);
  if (!wal) db.exec(`VACUUM INTO '${file}'`); // come il backup automatico
  db.close();
  if (wal) fs.renameSync(`${file}.tmp`, file); else fs.rmSync(`${file}.tmp`);
}
const sql = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db); } finally { db.close(); } };
const rowsOf = (file, text) => sql(file, (db) => db.prepare(text).all().map((r) => Object.values(r).join(':')).join());
/** Aggiunge a un database ciò che c'è dalla versione 19: moduli (id e se è acceso), e qualcuno collegato. */
const withModules = (file, modules, enabled = 'INTEGER NOT NULL') => sql(file, (db) => {
  db.exec(`PRAGMA foreign_keys = OFF; CREATE TABLE modules (id TEXT PRIMARY KEY, enabled ${enabled}, enabled_at TEXT, loading_at TEXT, started_at TEXT, confirmed_version TEXT, bad_starts INTEGER, name TEXT, version TEXT, error TEXT);
    CREATE TABLE db_version (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT); INSERT INTO db_version VALUES (19, 'x', 'x');
    INSERT INTO users (id, full_name, email, password_hash, role, created_at) VALUES (1, 'Prova', 'prova@example.com', 'x', 'admin', 'x');
    INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES ('di allora', 1, '2099-01-01', 'x')`);
  for (const [id, on] of Object.entries(modules)) db.prepare('INSERT INTO modules (id, enabled, name, version) VALUES (?, ?, ?, 1)').run(id, on, `Modulo ${id}`);
});
/** Mette in un database una password della posta cifrata con `key`, come fa Wattly (services/system/secrets.ts). */
const withSecret = (file, key) => sql(file, (db) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update('password inventata', 'utf8'), c.final()]);
  db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_mail', ?, 'x')").run(JSON.stringify({ secret: `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}` }));
});
const ON = "SELECT id || ' ' || enabled FROM modules ORDER BY id";
function mark(dir) {
  const file = path.join(dir, 'wattly.db');
  if (!fs.existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare('SELECT testo FROM prova WHERE id = 1').get().testo.split(' ')[0]; } catch { return 'illeggibile'; } finally { db.close(); }
}
const GOOD = path.join(ROOT, 'buone');
for (const name of ['attuale', 'vecchia', 'nuova']) database(path.join(GOOD, `${name}.db`), name);
database(path.join(GOOD, 'wal.db'), 'wal', { wal: true });
database(path.join(GOOD, 'altro.db'), 'altro', { schema: 'SELECT 1' });
const good = (name) => path.join(GOOD, `${name}.db`);
const bytes = fs.readFileSync(good('nuova'));
const BAD = {
  pagine: Buffer.concat([bytes.subarray(0, bytes.length >> 1), Buffer.alloc(8192, 0x5a), bytes.subarray((bytes.length >> 1) + 8192)]),
  troncata: bytes.subarray(0, bytes.length >> 1),
  intestazione: Buffer.concat([Buffer.alloc(100), bytes.subarray(100)])
};
const PROGRAM = path.join(ROOT, 'Programs', 'Wattly'); // versione installata, con il suo Node
fs.mkdirSync(path.join(PROGRAM, 'node'), { recursive: true });
fs.copyFileSync(process.execPath, path.join(PROGRAM, 'node', 'node.exe'));
copyRestoreScript(PROGRAM, { installed: true });

let count = 0;
/** Programma, dati attuali e copie (una vecchia e una nuova, buone) in cartelle proprie, con spazi e accenti nei nomi. */
function setup([version, exe], { installed = false } = {}) {
  const base = path.join(ROOT, `prova ${++count} è`);
  const app = installed ? PROGRAM : path.join(base, 'progetto');
  const home = installed ? path.join(base, 'Wattly') : app;
  const s = { version, exe, base, home, installed, data: path.join(home, 'data'), backup: path.join(base, 'copie'), script: path.join(app, 'scripts', 'windows', 'ripristina_backup.ps1') };
  if (!installed) copyRestoreScript(app);
  fs.mkdirSync(s.data, { recursive: true });
  fs.copyFileSync(good('attuale'), path.join(s.data, 'wattly.db'));
  write(path.join(s.data, '.secret.key'), 'chiave attuale');
  write(path.join(s.data, 'uploads', 'attuale.txt'), 'attuale');
  s.db = path.join(s.backup, 'db');
  fs.mkdirSync(s.db, { recursive: true });
  fs.copyFileSync(good('vecchia'), path.join(s.db, OLD));
  fs.copyFileSync(good('nuova'), path.join(s.db, NEW));
  write(path.join(s.backup, 'chiave', '.secret.key'), 'chiave copiata');
  write(path.join(s.backup, 'file', 'uploads', '1', 'documento.txt'), 'documento copiato');
  write(path.join(s.backup, 'file', 'moduli', 'prova', 'modulo.json'), 'modulo copiato');
  write(path.join(s.backup, 'file', 'https', 'password.txt'), 'inventata');
  fs.chmodSync(path.join(s.backup, 'file', 'https', 'password.txt'), 0o444); // un file di sola lettura non ferma il ripristino
  s.before = state(s.data);
  return s;
}
const beside = (s, prefix) => fs.readdirSync(s.home).filter((f) => f.startsWith(prefix));
const aside = (s) => beside(s, 'data_prima_del_ripristino_');
const leftovers = (s) => beside(s, 'data_ripristino_');
const unchanged = (s) => state(s.data) === s.before && !aside(s).length && !leftovers(s).length;
/** Dati della copia `name` al loro posto, quelli di prima intatti accanto. */
const restored = (s, name) => mark(s.data) === name && read(s.data, '.secret.key') === 'chiave copiata' && read(s.data, 'uploads', '1', 'documento.txt') === 'documento copiato'
  && read(s.data, 'moduli', 'prova', 'modulo.json') === 'modulo copiato' && read(s.data, 'https', 'password.txt') === 'inventata' && !fs.existsSync(path.join(s.data, 'uploads', 'attuale.txt'))
  && aside(s).length === 1 && state(path.join(s.home, aside(s)[0])) === s.before && !leftovers(s).length;

/** Esegue lo script. `before`: comandi PowerShell eseguiti prima, nello stesso processo (sostituiscono un comando per interromperlo o osservarlo). */
function run(s, args = [], { answer = 'SI', port = PORT, node = true, before = '', data = '' } = {}) {
  const env = { ...process.env, LOCALAPPDATA: s.installed ? s.base : path.join(s.base, 'locale'), TEMP: ROOT, TMP: ROOT, POWERSHELL_TELEMETRY_OPTOUT: '1', POWERSHELL_UPDATECHECK: 'Off' };
  // PSModulePath di PowerShell 7 farebbe caricare i suoi moduli alla 5.1
  for (const k of Object.keys(env)) if (['PSMODULEPATH', 'PORT', 'PATH', 'APP_DATA_DIR'].includes(k.toUpperCase())) delete env[k];
  env.PATH = [...(node && !s.installed ? [path.dirname(process.execPath)] : []), SYSTEM].join(path.delimiter);
  if (port) env.PORT = String(port);
  if (data) env.APP_DATA_DIR = data;
  const quote = (x) => (x.startsWith('-') ? x : `'${x.replaceAll("'", "''")}'`);
  const all = ['-Backup', s.backup, ...args];
  const command = before ? ['-Command', `${before}\n& ${quote(s.script)} ${all.map(quote).join(' ')}; exit $LASTEXITCODE`] : ['-File', s.script, ...all];
  return new Promise((resolve) => {
    const proc = spawn(s.exe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...command], { env, windowsHide: true, timeout: 90_000 });
    const out = [];
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', (d) => out.push(d));
    proc.stdin.on('error', () => undefined); // chiuso prima di leggere la risposta
    proc.stdin.end(`${answer}\r\n`);
    proc.on('error', (e) => { out.push(Buffer.from(e.message)); });
    proc.on('close', (code) => { resolve({ code, out: Buffer.concat(out).toString('latin1') }); });
  });
}
const DIE = '[Diagnostics.Process]::GetCurrentProcess().Kill(); Start-Sleep 30';
const YES = "function global:Read-Host { 'SI' }\n";
/** Il processo si chiude appena prima del comando `name` se la condizione (sui suoi argomenti $a) è vera. */
const dieBefore = (name, condition) => `${YES}function global:${name} { $a = $args; if (${condition}) { ${DIE} }; Microsoft.PowerShell.Management\\${name} @args }\n`;
const psPath = (p) => `'${p.replaceAll("'", "''")}'`;
const dieInGap = (s) => dieBefore('Rename-Item', `-not (Test-Path ${psPath(s.data)})`);

const scenarios = {
  async 'ripristino normale'(sh, check) {
    const s = setup(sh);
    const copies = state(s.backup);
    const r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'database, chiave e file ripristinati, dati di prima conservati', r);
    check(state(s.backup) === copies, 'cartella delle copie non toccata', r);
    check(!/controllate solo/.test(r.out), 'controllo completo eseguito', r);
    check(!/password salvate/.test(r.out), 'nessuna password salvata: nessun avviso sulle chiavi', r);
  },
  async 'copie numerate'(sh, check) {
    // Due con lo stesso numero: la più vecchia era in uso mentre si rinumeravano. Accanto ci sono ancora le copie del formato di prima
    const [newest, busy, older] = ['backup_01_2027-01-13_130000', 'backup_01_2027-01-12_130000', 'backup_02_2027-01-11_130000'];
    const numbered = () => {
      const s = setup(sh);
      for (const [slot, name] of [[newest, 'nuova'], [busy, 'vecchia'], [older, 'wal']]) {
        const dir = path.join(s.backup, slot);
        copyDir(path.join(s.backup, 'file'), dir);
        fs.copyFileSync(path.join(s.backup, 'chiave', '.secret.key'), path.join(dir, '.secret.key'));
        fs.copyFileSync(good(name), path.join(dir, 'wattly.db'));
      }
      write(path.join(s.backup, 'chiave', '.secret.key'), 'chiave di un altro formato');
      write(path.join(s.backup, 'backup_01_2027-01-14_130000', 'foto.txt'), 'non è una copia');
      return s;
    };
    let s = numbered();
    const copies = state(s.backup);
    let r = await run(s);
    check(r.code === 0 && restored(s, 'nuova') && state(s.backup) === copies, 'senza scegliere: la numero 01 più recente, con la sua chiave e i suoi file', r);
    s = numbered();
    fs.writeFileSync(path.join(s.backup, newest, 'wattly.db'), BAD.pagine);
    r = await run(s);
    check(r.code === 0 && restored(s, 'vecchia') && r.out.includes(newest), 'danneggiata: si passa a quella prima, e lo si dice', r);
    s = numbered();
    r = await run(s, ['-Copia', older]);
    check(r.code === 0 && restored(s, 'wal'), 'quella indicata con -Copia', r);
  },
  async 'più chiavi nella cartella delle copie'(sh, check) {
    const [last, first, now, lost] = Array.from({ length: 4 }, () => crypto.randomBytes(32));
    const OTHER = '.secret_2027-01-10_090000.key';
    for (const [key, used, says, what] of [
      [last, last, null, 'aperta da .secret.key: si usa quella'],
      [first, first, OTHER, 'aperta da un\'altra: si usa quella, e lo si dice'],
      [now, now, 'dei dati di prima', 'aperta solo dalla chiave dei dati di adesso: resta quella'],
      [lost, last, 'riscriverle', 'aperta da nessuna: resta .secret.key, e si dice di riscrivere le password']
    ]) {
      const s = setup(sh);
      withSecret(path.join(s.db, NEW), key);
      fs.writeFileSync(path.join(s.data, '.secret.key'), now.toString('base64'));
      fs.writeFileSync(path.join(s.backup, 'chiave', '.secret.key'), last.toString('base64'));
      fs.writeFileSync(path.join(s.backup, 'chiave', OTHER), first.toString('base64'));
      fs.chmodSync(path.join(s.backup, 'chiave', '.secret.key'), 0o444);
      const r = await run(s);
      const quiet = says !== null || !/password salvate/.test(r.out);
      check(r.code === 0 && mark(s.data) === 'nuova' && read(s.data, '.secret.key') === used.toString('base64') && quiet && (!says || r.out.includes(says)), `copia ${what}`, r);
    }
  },
  async 'versione installata'(sh, check) {
    const s = setup(sh, { installed: true });
    fs.writeFileSync(path.join(s.db, NEW), BAD.pagine);
    const r = await run(s);
    check(r.code === 0 && restored(s, 'vecchia') && r.out.includes(NEW), 'dati in %LOCALAPPDATA%, controllo con il Node incluso', r);
  },
  async 'copie danneggiate'(sh, check) {
    for (const [kind, content] of Object.entries(BAD)) {
      const s = setup(sh);
      fs.writeFileSync(path.join(s.db, NEW), content);
      let r = await run(s, ['-Copia', NEW]);
      check(r.code === 1 && DAMAGED.test(r.out) && unchanged(s), `${kind}: rifiutata con -Copia, dati non toccati`, r);
      r = await run(s);
      check(r.code === 0 && r.out.includes(NEW) && restored(s, 'vecchia'), `${kind}: si passa alla copia precedente`, r);
    }
  },
  async 'copia con una parte dei dati nel file -wal'(sh, check) {
    const s = setup(sh);
    const copy = path.join(s.db, NEW);
    const live = path.join(s.base, 'acceso.db');
    fs.copyFileSync(copy, live);
    sql(live, (d) => {
      d.exec("PRAGMA journal_mode = WAL; UPDATE prova SET testo = 'ultima riga inventata' WHERE id = 1");
      for (const end of ['', '-wal']) fs.copyFileSync(live + end, copy + end);
    });
    const copies = state(s.backup);
    let r = await run(s, ['-Copia', NEW]);
    check(r.code === 1 && DAMAGED.test(r.out) && unchanged(s), 'rifiutata come dalla pagina: da sola sarebbe più vecchia di quello che dice', r);
    r = await run(s);
    check(r.code === 0 && restored(s, 'vecchia') && state(s.backup) === copies, 'si passa alla copia precedente', r);
  },
  async 'dai sorgenti con APP_DATA_DIR'(sh, check) {
    const s = setup(sh);
    const other = path.join(s.home, 'archivio di prova');
    fs.renameSync(s.data, other);
    write(path.join(s.data, 'altro.txt'), 'dati da non toccare');
    const kept = state(s.data);
    const before = state(other);
    let r = await run(s, [], { data: `${other}${path.sep}`, before: dieInGap({ data: other }) });
    check(!fs.existsSync(other) && state(s.data) === kept, 'interrotto a metà dello scambio', r);
    r = await run(s, [], { data: other });
    const moved = beside(s, 'archivio di prova_prima_del_ripristino_');
    check(r.code === 0 && mark(other) === 'nuova' && moved.length === 1 && state(path.join(s.home, moved[0])) === before && state(s.data) === kept, 'ripristina e riprende quella cartella, non data', r);
  },
  async 'nessuna copia buona'(sh, check) {
    const s = setup(sh);
    for (const f of [OLD, NEW]) fs.writeFileSync(path.join(s.db, f), BAD.pagine);
    const r = await run(s);
    check(r.code === 1 && unchanged(s), 'si ferma, dati non toccati', r);
  },
  async 'altro database'(sh, check) {
    const s = setup(sh);
    fs.copyFileSync(good('altro'), path.join(s.db, 'wattly_altro.db'));
    const r = await run(s, ['-Copia', 'wattly_altro.db']);
    check(r.code === 1 && /un database di Wattly/.test(r.out) && unchanged(s), 'non di Wattly: rifiutato, dati non toccati', r);
  },
  async 'elenco e copia in modalità WAL'(sh, check) {
    const s = setup(sh);
    fs.writeFileSync(path.join(s.db, OLD), BAD.pagine);
    fs.copyFileSync(good('altro'), path.join(s.db, 'wattly_altro.db'));
    fs.copyFileSync(good('wal'), path.join(s.db, 'wattly_wal #1.db'));
    const copies = state(s.backup);
    let r = await run(s, ['-Elenco'], { port: BUSY });
    const line = (name) => r.out.split(/\r?\n/).find((l) => l.startsWith(name)) || '';
    check(r.code === 0 && / utilizzabile/.test(line(NEW)) && DAMAGED.test(line(OLD)) && /un database di Wattly/.test(line('wattly_altro.db')), 'dice quali copie sono utilizzabili, anche a gestionale acceso', r);
    check(/ utilizzabile/.test(line('wattly_wal')) && state(s.backup) === copies && unchanged(s), 'copia WAL controllata senza lasciare file accanto', r);
    r = await run(s, ['-Copia', 'wattly_wal #1.db']);
    check(r.code === 0 && restored(s, 'wal') && state(s.backup) === copies, 'copia WAL ripristinata', r);
  },
  async 'accessi, moduli e regole della copia'(sh, check) {
    const s = setup(sh);
    const [db, copy] = [path.join(s.data, 'wattly.db'), path.join(s.db, NEW)];
    // Wattly chiuso di colpo: che «uguale» è acceso e «spento» no è scritto solo nel file -wal
    withModules(db, { diverso: 1, spento: 1, uguale: 0 });
    const live = path.join(s.base, 'acceso.db');
    fs.copyFileSync(db, live);
    sql(live, (d) => {
      d.exec("PRAGMA journal_mode = WAL; UPDATE modules SET enabled = 1 WHERE id = 'uguale'; UPDATE modules SET enabled = 0 WHERE id = 'spento'");
      for (const end of ['', '-wal']) fs.copyFileSync(live + end, db + end);
    });
    withModules(copy, { diverso: 1, spento: 1, uguale: 1 });
    sql(copy, (d) => d.exec(`CREATE TRIGGER [resta "acceso"] BEFORE UPDATE OF enabled ON modules BEGIN SELECT RAISE(IGNORE); END;
      CREATE TRIGGER resta_dentro BEFORE DELETE ON sessions BEGIN SELECT RAISE(IGNORE); END`));
    for (const id of ['diverso', 'spento', 'uguale']) for (const root of [s.data, path.join(s.backup, 'file')]) write(path.join(root, 'moduli', id, 'index.js'), id === 'diverso' && root !== s.data ? 'di qualcun altro' : 'uguale');
    write(path.join(s.backup, 'file', 'moduli', 'node_modules', 'wattly', 'index.js'), 'al posto di quello di Wattly');
    s.before = state(s.data);
    const r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'ripristinata, dati di prima intatti', r);
    check(rowsOf(db, 'SELECT token FROM sessions') === '', 'chi era collegato il giorno della copia non rientra senza password', r);
    check(rowsOf(db, ON) === 'diverso 0,spento 0,uguale 1' && /Modulo diverso, Modulo spento/.test(r.out), 'resta acceso solo il modulo acceso adesso e con gli stessi file, e si dice quali sono spenti', { ...r, out: `${rowsOf(db, ON)} ${r.out}` });
    check(rowsOf(db, "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name") === 'contracts_reversal,contracts_reversal_cleared', 'nel database restano solo le regole di Wattly', r);
    check(!fs.existsSync(path.join(s.data, 'moduli', 'node_modules', 'wattly')), 'i file di Wattly accanto ai moduli non si prendono dalla copia', r);
  },
  async 'moduli della copia senza i dati di adesso'(sh, check) {
    const s = setup(sh);
    withModules(path.join(s.db, NEW), { prova: 1 });
    fs.rmSync(s.data, { recursive: true });
    const r = await run(s);
    check(r.code === 0 && mark(s.data) === 'nuova' && rowsOf(path.join(s.data, 'wattly.db'), ON) === 'prova 0' && /Modulo prova/.test(r.out), 'nessuno è di fiducia: tornano spenti, e lo si dice', r);
  },
  async 'copia che non si lascia preparare'(sh, check) {
    const s = setup(sh);
    withModules(path.join(s.db, NEW), { altro: 0, prova: 1 }, 'INTEGER UNIQUE ON CONFLICT IGNORE');
    const r = await run(s);
    check(r.code === 1 && /non accetta le modifiche/.test(r.out) && unchanged(s), 'un modulo non si lascia spegnere: rifiutata, dati non toccati', r);
  },
  async 'senza Node'(sh, check) {
    const s = setup(sh);
    fs.writeFileSync(path.join(s.db, NEW), BAD.troncata);
    const list = await run(s, ['-Elenco'], { node: false });
    check(/da verificare/.test(list.out) && DAMAGED.test(list.out), 'elenco: controllo rapido, dichiarato', list);
    const r = await run(s, [], { node: false });
    check(r.code === 1 && /serve Node\.js/.test(r.out) && unchanged(s), 'accessi e moduli della copia non si possono controllare: ci si ferma prima di toccare i dati', r);
    fs.rmSync(path.join(path.dirname(s.script), '..', '..', 'server'), { recursive: true });
    const partial = await run(s);
    check(partial.code === 1 && /reinstallare Wattly/.test(partial.out) && unchanged(s), 'mancano i file del programma: lo stesso', partial);
  },
  async 'richieste non valide'(sh, check) {
    const s = setup(sh);
    let r = await run(s, [], { answer: 'no' });
    check(r.code === 0 && /Annullato/.test(r.out) && unchanged(s), 'risposta diversa da SI: annullato', r);
    r = await run(s, ['-Copia', 'wattly_manca.db']);
    check(r.code === 1 && /non trovata/.test(r.out) && unchanged(s), 'copia inesistente: rifiutata', r);
    fs.rmSync(s.db, { recursive: true });
    r = await run(s);
    check(r.code === 1 && /Cartella non valida/.test(r.out) && unchanged(s), 'cartella delle copie non valida: rifiutata', r);
  },
  async 'gestionale acceso'(sh, check) {
    const s = setup(sh);
    let r = await run(s, [], { port: BUSY });
    check(r.code === 1 && r.out.includes(`porta ${BUSY}`) && unchanged(s), 'porta occupata: si ferma, dati non toccati', r);
    // Senza PORT conta la 3000: qui la risposta di Windows è finta, il gestionale vero non c'entra
    r = await run(s, [], { port: 0, before: `${YES}function global:Get-NetTCPConnection { param($LocalPort, $State) if ($LocalPort -eq 3000) { 'acceso' } }\n` });
    check(r.code === 1 && r.out.includes('porta 3000') && unchanged(s), 'senza PORT si controlla la porta 3000', r);
  },
  async 'gestionale che si riavvia, con la porta libera'(sh, check) {
    // Stesso canale di scripts/tieni-acceso.mjs: vive anche quando il server non risponde
    const open = (s) => new Promise((resolve, reject) => {
      const pipe = net.createServer((c) => { c.on('error', () => undefined); c.destroy(); });
      pipe.once('error', reject);
      pipe.listen(`\\\\.\\pipe\\wattly-${crypto.createHash('sha256').update(s.data.toLowerCase()).digest('hex').slice(0, 24)}`, () => resolve(pipe));
    });
    const s = setup(sh);
    let pipe = await open(s);
    let r = await run(s);
    check(r.code === 1 && /si sta avviando o riavviando/.test(r.out) && unchanged(s), 'si ferma, dati non toccati', r);
    await new Promise((ok) => { pipe.close(ok); });
    // Acceso mentre si copia: ci si accorge prima dello scambio
    const flag = path.join(s.base, 'acceso');
    const wait = `${YES}function global:Copy-Item { Microsoft.PowerShell.Management\\Copy-Item @args; if ("$args" -like '*uploads*') { Set-Content ${psPath(flag)} 'x'; Start-Sleep 5 } }\n`;
    const running = run(s, [], { before: wait });
    for (const end = Date.now() + 80_000; !fs.existsSync(flag) && Date.now() < end;) await new Promise((ok) => { setTimeout(ok, 50); });
    pipe = await open(s);
    r = await running;
    check(r.code === 1 && /si sta avviando o riavviando/.test(r.out) && state(s.data) === s.before && !aside(s).length, 'acceso durante la copia: niente scambio', r);
    await new Promise((ok) => { pipe.close(ok); });
    r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'spento: si ripristina', r);
  },
  async 'interrotto durante la copia'(sh, check) {
    const s = setup(sh);
    await run(s, [], { before: dieBefore('Copy-Item', "\"$a\" -like '*uploads*'") });
    check(state(s.data) === s.before && leftovers(s).join() === 'data_ripristino_in_corso', 'dati non toccati, copia a metà riconoscibile');
    const r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'rilanciato: si rifà da capo', r);
  },
  async 'interrotto durante la copia, senza dati attuali'(sh, check) {
    const s = setup(sh);
    fs.rmSync(s.data, { recursive: true });
    await run(s, [], { before: dieBefore('Copy-Item', "\"$a\" -like '*uploads*'") });
    const r = await run(s, [], { answer: 'no' });
    check(!fs.existsSync(s.data) && leftovers(s).join() === 'data_ripristino_in_corso', 'una copia a metà non diventa mai data', r);
  },
  async 'interrotto prima di spostare i dati'(sh, check) {
    const s = setup(sh);
    await run(s, [], { before: dieBefore('Rename-Item', "\"$($a[1])\" -like 'data_prima*'") });
    check(state(s.data) === s.before && !aside(s).length && leftovers(s).length === 1, 'dati ancora al loro posto');
    // Interrotto di nuovo mentre toglie i resti: ciò che rimane non deve sembrare una copia completa
    await run(s, [], { before: dieBefore('Remove-Item', '$true') });
    check(state(s.data) === s.before && leftovers(s).join() === 'data_ripristino_in_corso', 'i resti perdono il nome di copia completa prima di essere tolti');
    const r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'rilanciato: si rifà da capo', r);
  },
  async 'interrotto tra i due scambi finali'(sh, check) {
    const s = setup(sh);
    await run(s, [], { before: dieInGap(s) });
    check(!fs.existsSync(s.data) && aside(s).length === 1, 'interruzione avvenuta: data manca');
    let r = await run(s, [], { port: BUSY });
    check(r.code === 1 && !fs.existsSync(s.data), 'con il gestionale acceso non si recupera nulla', r);
    fs.renameSync(s.backup, `${s.backup}_scollegate`); // disco delle copie scollegato: il recupero non ne ha bisogno
    r = await run(s, [], { answer: '' });
    check(r.code === 0 && /portato a termine/.test(r.out) && restored(s, 'nuova'), 'rilanciato: finisce da solo, dati di prima conservati', r);
  },
  async 'versione installata, interrotta tra i due scambi finali'(sh, check) {
    const s = setup(sh, { installed: true });
    await run(s, [], { before: dieInGap(s) });
    const missing = !fs.existsSync(s.data);
    const r = await run(s, [], { answer: '' });
    check(missing && r.code === 0 && restored(s, 'nuova'), 'rilanciato: finisce da solo', r);
  },
  async 'copia pronta rovinata dopo l\'interruzione'(sh, check) {
    const s = setup(sh);
    await run(s, [], { before: dieInGap(s) });
    const ready = leftovers(s)[0];
    fs.writeFileSync(path.join(s.home, ready, 'wattly.db'), BAD.pagine);
    let r = await run(s, [], { answer: 'no' });
    check(state(s.data) === s.before && !aside(s).length, 'tornano i dati di prima', r);
    r = await run(s);
    check(r.code === 0 && restored(s, 'nuova'), 'e il ripristino si può rifare', r);
  },
  async 'interrotto dalla versione precedente dello script'(sh, check) {
    // Lo script di prima lasciava la copia, completa o no, con il nome di quella a metà
    const s = setup(sh);
    fs.renameSync(s.data, path.join(s.home, 'data_prima_del_ripristino_2027-01-12_090000'));
    fs.mkdirSync(path.join(s.home, 'data_ripristino_in_corso'));
    fs.copyFileSync(good('nuova'), path.join(s.home, 'data_ripristino_in_corso', 'wattly.db'));
    const r = await run(s, [], { answer: 'no' });
    check(state(s.data) === s.before && !aside(s).length, 'tornano i dati di prima', r);
  },
  async 'errore nello scambio finale'(sh, check) {
    const s = setup(sh);
    const r = await run(s, [], { before: `${YES}function global:Rename-Item { if ($args[1] -eq 'data' -and "$($args[0])" -notlike '*data_prima*') { throw 'errore di prova' }; Microsoft.PowerShell.Management\\Rename-Item @args }\n` });
    check(r.code === 1 && unchanged(s), 'tornano i dati di prima, senza resti', r);
  }
};

const busy = net.createServer((c) => c.destroy());
try {
  await new Promise((resolve, reject) => { busy.once('error', reject); busy.listen(BUSY, '127.0.0.1', resolve); });
  const queue = shells.flatMap((sh) => Object.entries(scenarios).map(([name, fn]) => ({ sh, name, fn })));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      const { sh, name, fn } = q;
      const check = (ok, label, r) => { t.check(ok, `[${sh[0]}] ${name}: ${label}`, ok || !r ? '' : `\n     codice ${r.code}: ${r.out.trim()}`); };
      try { await fn(sh, check); } catch (e) { check(false, `prova interrotta (${e.message})`); }
    }
  }));
} catch (e) {
  t.check(false, 'prova interrotta', e.message);
} finally {
  busy.close();
  await removeData(ROOT);
}
console.log(t.ok ? 'RIPRISTINO E2E: TUTTO OK' : 'RIPRISTINO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
