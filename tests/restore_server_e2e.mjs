// Ripristino chiesto dalla pagina, visto dal server: elenco e controllo delle copie, chi può, preparazione, scambio al riavvio, interruzioni vere,
// dati che non si aprono, incrocio con ripristina_backup.ps1. Con `npm run start` e con l'avvio della versione installata. Serve il programma
// compilato (npm run build). Dati inventati in cartelle temporanee. La pagina si prova in restore_page_e2e.mjs.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { addDataPortal, adminSession, APP, checker, copyDir, copyRestoreScript, removeData, roleId, serverTempEnv, session, startOrderly, tempDataDir } from './helpers.mjs';

const t = checker();
if (process.platform !== 'win32') { console.log('RIPRISTINO DAL SERVER E2E: TUTTO OK (solo Windows, saltato)'); process.exit(0); }
const PASSWORD = 'AdminProva2027';
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, fn, seconds = 240) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in ${seconds} s: ${what}`);
};

/**
 * Caricato in ogni processo. FERMO_COPIA tiene ferma la preparazione mentre copia, DISCO_PIENO la fa fallire a metà, SPERDI toglie un file già
 * copiato; NON_TOGLIE tiene ferma l'eliminazione di una copia a metà; TOGLI contiene un file da togliere dalla copia preparata mentre si fa quella
 * di sicurezza; MUORI il punto in cui il server si termina di colpo, come se mancasse la corrente: appena prima (`prima:`) o appena dopo (`dopo:`)
 * di dare a una cartella un nome che finisce così. I file con «nuvola» nel nome per `withFileTypes` sono collegamenti, come quelli di OneDrive.
 */
const SPY = `import fs from 'node:fs';
const dir = process.env.PROVA_RIPRISTINO;
const name = process.argv[1] || '';
if (name.endsWith('restore-worker.mjs')) {
  const copy = fs.copyFileSync;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  fs.copyFileSync = (...a) => {
    if (fs.existsSync(dir + '/DISCO_PIENO') && String(a[0]).includes('uploads')) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    copy(...a); fs.writeFileSync(dir + '/COPIA_INIZIATA', '');
    if (fs.existsSync(dir + '/SPERDI') && String(a[1]).includes('in_corso\\\\https')) fs.rmSync(String(a[1]).replace('https\\\\password.txt', 'uploads\\\\prova.txt'));
    while (fs.existsSync(dir + '/FERMO_COPIA')) Atomics.wait(cell, 0, 0, 30); };
  const list = fs.readdirSync;
  fs.readdirSync = (d, o) => {
    const all = list(d, o);
    if (o?.withFileTypes) for (const e of all) if (e.name.includes('nuvola')) Object.assign(e, { isSymbolicLink: () => true, isFile: () => false });
    return all;
  };
}
if (name.endsWith('index.js')) {
  const rename = fs.renameSync;
  const slow = (dirName) => new Promise((done) => {
    const look = () => { if (String(dirName).includes('_ripristino_in_corso') && fs.existsSync(dir + '/NON_TOGLIE')) setTimeout(look, 30); else done(); };
    look();
  });
  const [rm, rmLater] = [fs.promises.rm, fs.rm];
  fs.promises.rm = async (d, o) => { await slow(d); return rm(d, o); };
  fs.rm = (d, o, cb) => { slow(d).then(() => rmLater(d, o, cb)); };
  fs.renameSync = (from, to) => {
    if (String(to).endsWith('.db') && fs.existsSync(dir + '/TOGLI')) fs.rmSync(process.env.APP_DATA_DIR + '_ripristino_in_corso/' + fs.readFileSync(dir + '/TOGLI', 'utf8'));
    let where = '';
    try { where = fs.readFileSync(dir + '/MUORI', 'utf8'); } catch {}
    const here = where && String(to).endsWith(where.split('>')[1]);
    const die = () => { fs.rmSync(dir + '/MUORI'); process.kill(process.pid, 'SIGKILL'); };
    if (here && where.startsWith('prima')) die();
    rename(from, to);
    if (here && where.startsWith('dopo')) die();
  };
}`;

function setup(name, port, script, args = [], more = {}) {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), `wattly_ripr_${name}_`));
  const DATA = path.join(ROOT, 'Wattly', 'data');
  const spy = path.join(ROOT, 'spia.mjs');
  fs.writeFileSync(spy, SPY);
  const env = {
    ...process.env, LOCALAPPDATA: ROOT, APP_DATA_DIR: DATA, PORT: String(port), HOST: '127.0.0.1', PROVA_RIPRISTINO: ROOT, WATTLY_NO_PRIVATE: '',
    NODE_OPTIONS: `--import=${pathToFileURL(spy).href}`, ...serverTempEnv(ROOT), ...more
  };
  const base = `http://127.0.0.1:${port}`;
  const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json(), () => null);
  const w = {
    ROOT, DATA, HOME: path.dirname(DATA), BACKUP: `${DATA}_backup`, base, port, env, health, proc: null, out: '',
    check: (ok, label, extra) => { t.check(ok, `${name}: ${label}`, extra); },
    async start() {
      w.out = '';
      w.proc = spawn(process.execPath, [path.join(APP, 'scripts', script), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      for (const s of [w.proc.stdout, w.proc.stderr]) s.on('data', (d) => { w.out += d; });
      const { proc } = w;
      w.exited = new Promise((resolve) => { proc.once('exit', resolve); });
      return (await until('server acceso', () => { if (proc.exitCode !== null) throw new Error(`uscito con ${proc.exitCode}: ${w.out}`); return health(); })).instance;
    },
    /** Tutto spento di colpo, come se mancasse la corrente. */
    async cut() { spawnSync('taskkill', ['/pid', String(w.proc.pid), '/T', '/F'], { stdio: 'ignore' }); await w.exited; await until('spento', async () => !(await health())); },
    flag: (f, text) => { if (text === null) fs.rmSync(path.join(ROOT, f), { force: true }); else fs.writeFileSync(path.join(ROOT, f), text); },
    has: (f) => fs.existsSync(path.join(ROOT, f)),
    async admin() { const s = session(base, 'Ripristino/1.0'); await s.login('admin', PASSWORD); return s; },
    renewed: (old) => until('server nuovo', async () => { const h = await health(); return h && h.instance !== old && h.instance; }),
    beside: (s = '') => fs.readdirSync(w.HOME).filter((f) => f.startsWith(`data_${s}`) && f !== 'data_backup').sort(),
    log: () => fs.readdirSync(path.join(DATA, 'logs')).map((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8')).join(''),
    async cleanup() {
      w.flag('FERMO_COPIA', null);
      if (w.proc && w.proc.exitCode === null) spawnSync('taskkill', ['/pid', String(w.proc.pid), '/T', '/F'], { stdio: 'ignore' });
      await w.exited;
      await removeData(ROOT);
    }
  };
  return w;
}

/** Una copia che passa il controllo, ma con cui l'aggiornamento all'avvio non riesce. */
const NOT_OPENING = `ALTER TABLE db_version RENAME TO versioni; CREATE TABLE db_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, CONSTRAINT fermata_di_prova CHECK (version <= 20));
  INSERT INTO db_version SELECT version, name, applied_at FROM versioni WHERE version <= 20; DROP TABLE versioni`;
const sql = (file, run) => { const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout = 5000'); try { return run(db); } finally { db.close(); } };
const addClient = async (s, displayName) => { const r = await s.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName }); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); };
const RULES = 'contracts_reversal,contracts_reversal_cleared,contracts_status_changed,contracts_status_start,portal_contracts_paid_before';
const rulesIn = (dir) => sql(path.join(dir, 'wattly.db'), (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((r) => r.name)).join();
/** Nomi dei clienti di un database, dai dati in uso o da una cartella messa da parte. */
const clientsIn = (dir) => sql(path.join(dir, 'wattly.db'), (db) => db.prepare('SELECT display_name AS n FROM clients ORDER BY id').all().map((r) => r.n)).join();
const copiesIn = (dir) => fs.readdirSync(dir).filter((f) => /^backup_\d{2,3}_/.test(f)).sort();
const stampOf = (slot) => slot.replace(/^backup_\d{2,3}_/, '');
const slotOf = (dir, slot) => copiesIn(dir).find((f) => stampOf(f) === stampOf(slot));
const cloneSlot = (baseDir, fromSlot, toSlot) => copyDir(path.join(baseDir, fromSlot), path.join(baseDir, toSlot));
const listing = async (s, folder = '') => {
  let r = await s.call('GET', `/api/system/restore/copies?folder=${encodeURIComponent(folder)}&refresh=1`);
  await until('controllo finito', async () => { if (r.status !== 200 || !r.body.checking) return true; r = await s.call('GET', `/api/system/restore/copies?folder=${encodeURIComponent(folder)}`); return false; });
  return r;
};
const ask = (s, copy, folder = '', password = PASSWORD) => s.call('POST', '/api/system/restore', { folder, copy, password });
/** Copia a mano: due nello stesso secondo avrebbero lo stesso nome. */
const backup = async (s) => { await pause(1100); const r = await s.call('POST', '/api/io/backup/run'); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body.backupFolder; };
const failure = (s, id) => until('ripristino fermato', async () => { const r = (await s.call('GET', '/api/system/restore')).body; return r.failure?.id === id && r.failure.error; });
const hashOf = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const treeOf = (dir, except = '') => fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => path.basename(f) !== except).sort().map((f) => [f, path.join(dir, f)]).map(([f, p]) => (fs.statSync(p).isFile() ? `${f}:${hashOf(p)}` : f)).join('\n');

/** Dati di prova: un cliente prima della copia e uno dopo, un file caricato e la chiave. Restituisce la copia. */
async function seed(w) {
  await w.start();
  const A = await adminSession(w.base, 'Ripristino/1.0');
  await addClient(A, 'PRIMA');
  fs.writeFileSync(path.join(w.DATA, 'uploads', 'prova.txt'), 'della copia');
  fs.writeFileSync(path.join(w.DATA, '.secret.key'), crypto.randomBytes(32).toString('base64')); // Wattly la crea alla prima password salvata
  const https = path.join(w.DATA, 'https', 'password.txt');
  fs.mkdirSync(path.dirname(https), { recursive: true });
  fs.writeFileSync(https, 'della copia');
  const copy = await backup(A);
  fs.writeFileSync(https, 'di adesso');
  await addClient(A, 'DOPO');
  return { A, copy };
}

/** Ciò che vale con tutti e due gli avvii: dal ripristino al nuovo accesso, poi un'interruzione. */
async function common(w) {
  const { check } = w;
  const { A, copy } = await seed(w);
  let old = (await w.health()).instance;
  const page = session(w.base, 'Ripristino/1.0'); // la pagina di un collega aperta prima
  await page.login('admin', PASSWORD);
  const r = await ask(A, copy);
  check(r.status === 202 && r.body.instance === old && r.body.aside.startsWith('data_prima_del_ripristino_'), 'richiesta accettata, con il nome della cartella messa da parte', JSON.stringify(r.body));
  await w.renewed(old);
  const aside = path.join(w.HOME, r.body.aside);
  check(clientsIn(w.DATA) === 'PRIMA' && clientsIn(aside) === 'PRIMA,DOPO' && fs.readFileSync(path.join(w.DATA, 'uploads', 'prova.txt'), 'utf8') === 'della copia', 'dati della copia in uso, quelli di prima interi da parte', `${clientsIn(w.DATA)} ${clientsIn(aside)}`);
  check(hashOf(path.join(w.DATA, '.secret.key')) === hashOf(path.join(aside, '.secret.key')), 'la chiave è quella della copia');
  check(fs.readFileSync(path.join(w.DATA, 'https', 'password.txt'), 'utf8') === 'di adesso', 'il certificato HTTPS resta quello di questo PC: l\'indirizzo non cambia');
  check((await A.call('GET', '/api/auth/me')).status === 401, 'le sessioni di prima, anche quelle nella copia, non valgono più');
  const B = await w.admin();
  const { last, job } = (await B.call('GET', '/api/system/restore')).body;
  check(last?.ok && !last.seen && last.copy === copy && last.aside === r.body.aside && !job, 'dopo l\'accesso si sa che cosa è stato ripristinato e dove sono i dati di prima', JSON.stringify(last));
  const audit = (await B.call('GET', '/api/audit?q=restore')).body.rows;
  check(audit.length === 1 && audit[0].status === 200 && audit[0].userName === 'AMMINISTRATORE', 'una riga nel nuovo registro delle attività', JSON.stringify(audit));
  check(w.log().includes(`[Ripristino] Dati della copia ${copy}`), 'e una nel registro del server');
  check(copiesIn(w.BACKUP).length === 2 && last.safety && clientsIn2(w, last.safety) === 'PRIMA,DOPO', 'prima di cominciare è stata fatta una copia dei dati di allora', copiesIn(w.BACKUP).join());
  await until('avanzi tolti', () => !w.beside('ripristino_').length);
  check(!fs.existsSync(path.join(w.DATA, 'ripristino.json')), 'nessun avanzo');
  const health = await fetch(`${w.base}/api/health`);
  const stale = await B.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'DA PAGINA VECCHIA' }, { 'X-Wattly-Data': '0' });
  check(health.headers.get('x-wattly-data') === last.id && stale.status === 409 && stale.body.code === 'DATA_RESTORED', 'una pagina aperta prima non può salvare sui dati nuovi', JSON.stringify(stale.body));
  await B.call('POST', '/api/system/restore/seen');
  check((await B.call('GET', '/api/system/restore')).body.last.seen, 'esito letto');

  // Un riavvio qualunque non rifà niente
  old = (await w.health()).instance;
  await B.call('POST', '/api/system/restart');
  await w.renewed(old);
  check(clientsIn(w.DATA) === 'PRIMA' && w.beside('prima').length === 0 && (await B.call('GET', '/api/auth/me')).status === 200, 'un riavvio dopo non cambia più i dati e la cartella di sicurezza confermata è stata rimossa');

  // Corrente mancata tra i due scambi: la cartella dei dati non c'è, l'avvio dopo finisce da solo
  await addClient(B, 'NUOVO');
  w.flag('MUORI', 'prima>\\data');
  await ask(B, slotOf(w.BACKUP, copy));
  await w.exited;
  check(!fs.existsSync(w.DATA) && w.beside('ripristino_pronto').length === 1, 'interruzione tra i due scambi avvenuta', w.beside().join());
  await w.start();
  const C = await w.admin();
  check(clientsIn(w.DATA) === 'PRIMA' && (await C.call('GET', '/api/system/restore')).body.last.ok && w.beside('prima').length === 1, 'l\'avvio dopo finisce il ripristino da solo', w.out.slice(-400));
  return { copy, C };
}
const clientsIn2 = (w, name) => sql(path.join(w.BACKUP, name, 'wattly.db'), (db) => db.prepare('SELECT display_name AS n FROM clients ORDER BY id').all().map((r) => r.n)).join();

async function sources() {
  const w = setup('sorgenti', 3434, 'avvia-server.mjs');
  const { check } = w;
  try {
    const { copy, C } = await common(w);

    // Interruzioni negli altri punti
    w.flag('FERMO_COPIA', '');
    w.flag('COPIA_INIZIATA', null);
    await addClient(C, 'INTERROTTO');
    const before = copiesIn(w.BACKUP).length;
    let r = await ask(C, slotOf(w.BACKUP, copy));
    await until('copia iniziata', () => w.has('COPIA_INIZIATA'));
    const second = await ask(C, slotOf(w.BACKUP, copy));
    const restart = await C.call('POST', '/api/system/restart');
    check(r.status === 202 && second.status === 409 && restart.status === 409, 'durante un ripristino: né un altro né un riavvio', `${second.status} ${restart.status}`);
    check((await C.call('GET', '/api/clients')).status === 200, 'mentre si prepara il server risponde');
    // taskkill chiude prima chi copia: il server, se è lento a chiudersi, toglierebbe la copia a metà. Senza corrente si fermano insieme
    w.flag('NON_TOGLIE', '');
    await w.cut();
    w.flag('FERMO_COPIA', null);
    w.flag('NON_TOGLIE', null);
    check(w.beside('ripristino_').join() === 'data_ripristino_in_corso' && copiesIn(w.BACKUP).length === before, 'corrente mancata durante la preparazione: resta una copia a metà riconoscibile', `${w.beside().join()} ${copiesIn(w.BACKUP).length}/${before}`);
    await w.start();
    let S = await w.admin();
    check(clientsIn(w.DATA) === 'PRIMA,INTERROTTO', 'l\'avvio dopo usa i dati di sempre');
    await until('avanzi tolti', () => !w.beside('ripristino_').length);
    check(true, 'e toglie la copia a metà');

    for (const [where, what] of [['dopo>_ripristino_pronto', 'appena la copia è pronta'], ['prima>_prima_del_ripristino_', 'prima di spostare i dati'], ['dopo>\\data', 'dopo i due scambi']]) {
      await addClient(S, 'ANCORA');
      const count = w.beside('prima').length;
      // Il nome della cartella messa da parte finisce con la data: si riconosce da quello che verrà comunicato
      if (where.includes('_prima_')) w.flag('FERMO_COPIA', '');
      else w.flag('MUORI', where);
      r = await ask(S, slotOf(w.BACKUP, copy));
      if (where.includes('_prima_')) { w.flag('MUORI', `prima>${r.body.aside}`); w.flag('FERMO_COPIA', null); }
      await w.exited;
      check(!w.has('MUORI'), `interrotto ${what}`);
      await w.start();
      S = await w.admin();
      check(clientsIn(w.DATA) === 'PRIMA' && w.beside('prima').length === count + 1, `interrotto ${what}: l'avvio dopo finisce il ripristino`, w.out.slice(-400));
    }

    // Dati della copia che passano il controllo ma non si aprono: tornano quelli di prima, da soli
    const bad = 'backup_91_2027-01-01_090000';
    cloneSlot(w.BACKUP, slotOf(w.BACKUP, copy), bad);
    sql(path.join(w.BACKUP, bad, 'wattly.db'), (db) => db.exec(NOT_OPENING));
    await addClient(S, 'DA NON PERDERE');
    const count = w.beside('prima').length;
    let old = (await w.health()).instance;
    const listed = (await listing(S)).body.copies.find((c) => c.name === bad);
    check(listed?.state === 'ok' && listed.version === 20, 'copia più vecchia: utilizzabile, con la sua versione', JSON.stringify(listed));
    await ask(S, bad);
    await w.renewed(old);
    let status = (await S.call('GET', '/api/system/restore')).body; // la sessione di prima vale ancora: i dati sono quelli
    check(clientsIn(w.DATA) === 'PRIMA,DA NON PERDERE' && w.beside('prima').length === count, 'dati che non si aprono: tornano da soli quelli di prima', clientsIn(w.DATA));
    check(status.last?.ok === false && /fermata_di_prova/.test(status.last.reason), 'e si dice che non è riuscito e perché', JSON.stringify(status.last));
    check(/fermata_di_prova/.test(w.log()), 'l\'errore resta nel registro dei dati in uso');
    await S.call('POST', '/api/system/restore/seen');

    // Copia più vecchia buona: si aggiorna al riavvio
    const older = 'backup_92_2027-01-01_100000';
    cloneSlot(w.BACKUP, slotOf(w.BACKUP, copy), older);
    sql(path.join(w.BACKUP, older, 'wattly.db'), (db) => db.exec('DELETE FROM db_version WHERE version >= 19; DROP TRIGGER contracts_reversal; DROP TRIGGER contracts_reversal_cleared; DROP TRIGGER portal_contracts_paid_before; DROP TRIGGER contracts_status_changed; DROP TRIGGER contracts_status_start; ALTER TABLE portal_contracts DROP COLUMN paid_before_reversal'));
    old = (await w.health()).instance;
    await ask(S, older);
    await w.renewed(old);
    S = await w.admin();
    const latest = (await listing(S)).body.latest;
    check(sql(path.join(w.DATA, 'wattly.db'), (db) => db.prepare('SELECT MAX(version) AS v FROM db_version').get().v) === latest && fs.existsSync(path.join(w.DATA, 'copie_aggiornamento')), 'copia di una versione prima: aggiornata al riavvio');
    check(rulesIn(w.DATA) === RULES && sql(path.join(w.DATA, 'wattly.db'), (db) => /commission_paid = CASE/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'contracts_reversal'").get().sql)), 'e con le regole che Wattly tiene nel database', rulesIn(w.DATA));
    await S.call('POST', '/api/system/restore/seen');

    // Rotazione: la copia che si ripristina è la più vecchia e se ne tiene una sola. La cartella impostata è scritta in un altro modo, e passa da un collegamento
    const link = path.join(w.ROOT, 'Copie collegate');
    fs.symlinkSync(w.BACKUP, link, 'junction');
    sql(path.join(w.DATA, 'wattly.db'), (db) => db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('backupDir', ?, 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(link.toUpperCase())));
    const oldest = copiesIn(w.BACKUP)[0];
    sql(path.join(w.DATA, 'wattly.db'), (db) => db.exec("INSERT INTO app_settings (key, value, updated_at) VALUES ('backupKeep', '1', 'x') ON CONFLICT(key) DO UPDATE SET value = '1'"));
    fs.rmSync(path.join(w.BACKUP, oldest, 'wattly.db'), { force: true });
    fs.copyFileSync(path.join(w.BACKUP, slotOf(w.BACKUP, copy), 'wattly.db'), path.join(w.BACKUP, oldest, 'wattly.db'));
    old = (await w.health()).instance;
    r = await ask(S, oldest);
    await w.renewed(old);
    S = await w.admin();
    status = (await S.call('GET', '/api/system/restore')).body.last;
    check(status.ok && copiesIn(w.BACKUP).length === 2 && copiesIn(w.BACKUP).map(stampOf).sort((a, b) => a.localeCompare(b)).join() === [oldest, status.safety].map(stampOf).sort((a, b) => a.localeCompare(b)).join(), 'la copia di sicurezza toglie le altre, anche con una data più avanti, non quella che si ripristina', copiesIn(w.BACKUP).join());
    check((await S.call('GET', '/api/settings')).body.settings.backupKeep === 1, 'le impostazioni delle copie restano quelle di adesso');

    // Copia di sicurezza non riuscita: non si cambia niente
    await addClient(S, 'RESTA');
    const folder = path.join(w.ROOT, 'altra cartella è');
    copyDir(w.BACKUP, folder);
    const liveKey = path.join(w.DATA, '.secret.key');
    fs.renameSync(liveKey, `${liveKey}.bak`);
    fs.mkdirSync(liveKey);
    old = (await w.health()).instance;
    r = await ask(S, slotOf(folder, oldest), folder);
    const error = await failure(S, r.body.id);
    await until('avanzi tolti', () => !w.beside('ripristino_').length);
    check(/copia di sicurezza dei dati di adesso non è riuscita/.test(error) && (await w.health()).instance === old && /RESTA/.test(clientsIn(w.DATA)), 'copia di sicurezza non riuscita: ci si ferma, dati e server come prima', error);
    fs.rmSync(liveKey, { recursive: true });
    fs.renameSync(`${liveKey}.bak`, liveKey);

    // Incrocio con lo script: pronta e chiesta, ma la finisce lui
    w.flag('MUORI', 'prima>\\data');
    await ask(S, slotOf(w.BACKUP, oldest));
    await w.exited;
    const program = path.join(w.ROOT, 'programma');
    copyRestoreScript(program);
    // Lo script cerca <programma>/data: un collegamento porta ai dati di prova
    const ps = (home) => spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(home, 'scripts', 'windows', 'ripristina_backup.ps1'), '-Backup', w.BACKUP], { input: 'SI\r\n', encoding: 'latin1', env: { ...process.env, PSModulePath: '', PORT: String(w.port), LOCALAPPDATA: path.join(w.ROOT, 'locale') } });
    for (const f of w.beside()) fs.renameSync(path.join(w.HOME, f), path.join(program, f));
    const p = ps(program);
    check(p.status === 0 && fs.existsSync(path.join(program, 'data')) && !fs.readdirSync(program).some((f) => f.startsWith('data_ripristino_')), 'lo script finisce un ripristino chiesto dalla pagina', p.stdout + p.stderr);
    for (const f of fs.readdirSync(program).filter((x) => x.startsWith('data'))) fs.renameSync(path.join(program, f), path.join(w.HOME, f));
    await w.start();
    S = await w.admin();
    check(clientsIn(w.DATA) === 'PRIMA' && (await S.call('GET', '/api/system/restore')).body.last.ok, 'e Wattly lo riconosce come finito');
  } catch (e) {
    check(false, 'prova interrotta', `${e.stack}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

async function installed() {
  const w = setup('installata', 3435, 'windows/avvia_installato.mjs', ['--senza-browser']);
  try { await common(w); } catch (e) {
    w.check(false, 'prova interrotta', `${e.stack}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

/** Elenco, rifiuti, altra cartella. */
async function choices() {
  const w = setup('scelta', 3436, 'avvia-server.mjs');
  const { check } = w;
  try {
    // Un modulo acceso, un portale con la password salvata
    const { A } = await seed(w);
    fs.mkdirSync(path.join(w.DATA, 'moduli', 'prova'), { recursive: true });
    fs.writeFileSync(path.join(w.DATA, 'moduli', 'prova', 'modulo.json'), JSON.stringify({ id: 'prova', name: 'Modulo di prova', version: '1.0.0', wattly: '1.0.0' }));
    const code = `import fs from 'node:fs'; import { HttpError } from 'wattly'; void HttpError; export default { portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true }), startSync() {}, getJob: () => undefined,
      importContractsFile: async () => { while (fs.existsSync(${JSON.stringify(path.join(w.ROOT, 'IMPORTA'))})) await new Promise((r) => { setTimeout(r, 30); }); return {}; } } };`;
    fs.writeFileSync(path.join(w.DATA, 'moduli', 'prova', 'index.js'), code);
    await A.call('GET', '/api/modules');
    const on = await A.call('PUT', '/api/modules/prova', { enabled: true });
    let old = (await w.health()).instance;
    await A.call('POST', '/api/system/restart');
    await w.renewed(old);
    const enabled = async (s) => (await s.call('GET', '/api/modules')).body.modules.find((m) => m.id === 'prova');
    check(on.status === 200 && (await enabled(A)).enabled, 'modulo di prova acceso', JSON.stringify(on.body));
    const portalId = addDataPortal(w.DATA, { name: 'Portale di prova', config: { schedule: { enabled: true, hour: 0 } } });
    const key = Buffer.from(fs.readFileSync(path.join(w.DATA, '.secret.key'), 'utf8').trim(), 'base64');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([c.update('password inventata', 'utf8'), c.final()]);
    sql(path.join(w.DATA, 'wattly.db'), (db) => db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (1, ?, 'x', ?, 1, 'x', 'x')")
      .run(portalId, `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`));
    // Come dopo un aggiornamento del modulo che ha un file in meno
    const gone = path.join(w.DATA, 'moduli', 'prova', 'vecchio.js');
    fs.writeFileSync(gone, '');
    await backup(A);
    fs.rmSync(gone);
    const good = await backup(A);
    check(Boolean((await A.call('GET', '/api/portal')).body.portals.find((p) => p.id === portalId).nextSyncAt), 'portale: la prossima lettura automatica è prevista');

    // Un'altra cartella, con copie di ogni tipo
    const other = path.join(w.ROOT, 'copie di un altro è #1');
    copyDir(w.BACKUP, other);
    const goodDb = path.join(other, good, 'wattly.db');
    const bytes = fs.readFileSync(goodDb);
    const half = bytes.length >> 1;
    const sCorrupt = 'backup_91_2027-01-02_090000';
    const sTrunc = 'backup_92_2027-01-03_090000';
    const sForeign = 'backup_93_2027-01-04_090000';
    const sNewer = 'backup_94_2027-01-05_090000';
    const sWal = 'backup_95_2027-01-06_090000';
    const sOpen = 'backup_96_2027-01-07_090000';
    const sCloud = 'backup_97_2027-01-08_090000';
    const sClosed = 'backup_98_2027-01-09_090000';
    for (const s of [sCorrupt, sTrunc, sForeign, sNewer, sWal, sOpen, sCloud, sClosed]) cloneSlot(other, good, s);
    fs.rmSync(path.join(other, sCorrupt, 'wattly.db'), { force: true });
    fs.writeFileSync(path.join(other, sCorrupt, 'wattly.db'), Buffer.concat([bytes.subarray(0, half), Buffer.alloc(8192, 0x5a), bytes.subarray(half + 8192)]));
    fs.rmSync(path.join(other, sTrunc, 'wattly.db'), { force: true });
    fs.writeFileSync(path.join(other, sTrunc, 'wattly.db'), bytes.subarray(0, half));
    fs.rmSync(path.join(other, sForeign, 'wattly.db'), { force: true });
    sql(path.join(other, sForeign, 'wattly.db'), (x) => x.exec('CREATE TABLE altro (id)'));
    sql(path.join(other, sNewer, 'wattly.db'), (x) => x.exec("INSERT INTO db_version VALUES (999, 'dal futuro', 'x')"));
    sql(path.join(other, sWal, 'wattly.db'), (x) => x.exec('PRAGMA journal_mode = WAL'));
    fs.writeFileSync(path.join(other, sOpen, 'wattly.db-wal'), 'righe non ancora nel database');
    fs.writeFileSync(path.join(other, 'segreto.txt'), 'non si mostra');
    // Una cartella sincronizzata: file veri che sembrano collegamenti, e uno che non si può aprire
    fs.writeFileSync(path.join(other, good, 'uploads', 'nuvola.txt'), 'sincronizzato');
    fs.rmSync(path.join(other, sClosed, 'wattly.db'), { force: true });
    const closed = socketFile(w.ROOT, path.join(other, sClosed, 'wattly.db'));
    const before = treeOf(other, 'wattly.db');
    let r = await listing(A, other);
    const state = Object.fromEntries((r.body.copies ?? []).map((x) => [x.name, x.state]));
    check(r.status === 200 && r.body.hasKey && state[good] === 'ok' && state[sCorrupt] === 'damaged' && state[sTrunc] === 'damaged'
      && state[sForeign] === 'foreign' && state[sNewer] === 'newer' && state[sWal] === 'ok' && state[sOpen] === 'damaged', 'elenco: ogni copia con il suo stato', JSON.stringify(state));
    const held = sql(goodDb, (x) => ['clients', 'contracts'].map((n) => x.prepare(`SELECT COUNT(*) AS n FROM ${n}`).get().n)).join();
    const counts = Object.fromEntries(r.body.copies.map((x) => [x.name, [x.clients, x.contracts].join()]));
    check(counts[good] === held && counts[sCorrupt] === ',' && counts[sNewer] === ',', 'elenco: clienti e pratiche solo delle copie utilizzabili', JSON.stringify([held, counts]));
    check(!JSON.stringify(r.body).includes('segreto') && r.body.folders.some((f) => f.name === 'moduli' && f.files >= 2) && treeOf(other, 'wattly.db') === before, 'solo i nomi conosciuti, e nella cartella non resta niente', JSON.stringify([r.body.folders, treeOf(other, 'wattly.db') === before]));
    check(state[sCloud] === 'ok' && r.body.folders.find((f) => f.name === 'uploads').files === 2, 'file di una cartella sincronizzata: si vedono e si contano', JSON.stringify([state, r.body.folders]));
    check(closed === '0' && state[sClosed] === 'unreadable', 'un file che Windows non lascia aprire non ferma l\'elenco', `${closed} ${JSON.stringify(state)}`);
    fs.unlinkSync(path.join(other, sClosed, 'wattly.db')); // rmSync lo guarda prima di toglierlo, e non può
    for (const name of [sCorrupt, sForeign, sNewer, 'backup_99_2027-09-09_000000', '..\\segreto.txt', 'segreto.txt']) {
      r = await ask(A, name, other);
      if (r.status < 400) check(false, `accettata ${name}`);
    }
    check(!w.beside('ripristino_').length && !(await A.call('GET', '/api/system/restore')).body.job, 'copie non utilizzabili o fuori elenco: rifiutate prima di toccare qualcosa');

    // Cartelle non valide: stesso motivo se non c'è e se non ha copie
    const link = path.join(w.ROOT, 'collegata');
    fs.symlinkSync(w.DATA, link, 'junction');
    const linked = path.join(w.ROOT, 'con collegamenti');
    copyDir(other, linked);
    fs.rmSync(path.join(linked, good, 'uploads'), { recursive: true });
    fs.symlinkSync(w.HOME, path.join(linked, good, 'uploads'), 'junction');
    const said = {};
    for (const [k, f] of Object.entries({ relativa: 'copie', rete: '\\\\server\\copie', manca: path.join(w.ROOT, 'non c\'è'), vuota: w.ROOT, dati: w.DATA, dentro: path.join(w.DATA, 'uploads'), collegata: link, collegamenti: linked })) {
      r = await listing(A, f);
      said[k] = `${r.status} ${r.body.field} ${r.body.error}`;
    }
    check(Object.values(said).every((x) => x.startsWith('400 folder ')) && said.manca === said.vuota && said.relativa === said.rete && said.dati === said.dentro && said.dati === said.collegata && /collegamenti/.test(said.collegamenti), 'cartelle non valide: rifiutate, senza dire che cosa esiste', JSON.stringify(said));

    // Chi può
    const permissions = (await A.call('GET', '/api/roles')).body.permissions.map((p) => p.key);
    await A.call('POST', '/api/roles', { name: 'Tutto tranne il ruolo', permissions });
    const delegated = (await A.call('GET', '/api/roles')).body.roles.find((x) => x.name === 'Tutto tranne il ruolo').id;
    const statuses = [(await session(w.base).call('POST', '/api/system/restore', {})).status];
    for (const [username, id] of [['agente', await roleId(A, 'agent')], ['delegato', delegated]]) {
      await A.call('POST', '/api/users', { username, fullName: `Prova ${username}`, password: 'AgenteProva2027', roleId: id });
      const u = session(w.base, 'Ripristino/1.0');
      await u.login(username, 'AgenteProva2027', 'AgenteProva2028');
      statuses.push((await ask(u, good, '', 'AgenteProva2028')).status, (await u.call('GET', '/api/system/restore/copies')).status, (await u.call('GET', '/api/system/restore')).status);
    }
    check(statuses.join() === '401,403,403,403,403,403,403', 'senza accesso, agente e delegato alle copie: rifiutati', statuses.join());

    // Lavoro lungo e due richieste insieme
    w.flag('FERMO_COPIA', '');
    w.flag('COPIA_INIZIATA', null);
    const both = await Promise.all([ask(A, good, other), ask(A, good, other)]);
    check(both.map((x) => String(x.status)).sort().join() === '202,409', 'due richieste insieme: ne passa una', both.map((x) => x.status).join());
    await until('copia iniziata', () => w.has('COPIA_INIZIATA'));
    old = (await w.health()).instance;
    await addClient(A, 'DURANTE');
    w.flag('FERMO_COPIA', null);
    await w.renewed(old);
    let S = await w.admin();
    const aside = path.join(w.HOME, both.find((x) => x.status === 202).body.aside);
    check(/DURANTE/.test(clientsIn(aside)) && !/DURANTE/.test(clientsIn(w.DATA)), 'quello che si salva durante la preparazione va con i dati di prima');
    const m = await enabled(S);
    let { last } = (await S.call('GET', '/api/system/restore')).body;
    check(m?.enabled && m.active && !last.modulesOff.length, 'un modulo uguale a quello acceso resta acceso, anche da un\'altra cartella', JSON.stringify([m, last]));
    check(last.passwords === 'ok', 'con la chiave le password dei portali si leggono');
    check(fs.existsSync(path.join(w.DATA, 'uploads', 'nuvola.txt')), 'i file di una cartella sincronizzata si copiano');
    const portals = async (s) => { const { body } = await s.call('GET', '/api/portal'); const mine = body.portals.find((p) => p.id === portalId); return [body.paused, Boolean(mine.nextSyncAt)].join(); };
    const waiting = [await portals(S), (await S.call('GET', '/api/reminders')).body.paused];
    await S.call('POST', '/api/system/restore/seen');
    check(waiting.join() === 'true,false,true' && await portals(S) === 'false,true' && !(await S.call('GET', '/api/reminders')).body.paused, 'finché l\'esito non è letto portali e avvisi dicono che sono in pausa, e non si annuncia una lettura che non parte', JSON.stringify(waiting));

    // Anche se la copia è stata fatta durante la prova di un modulo
    let liveGood = slotOf(w.BACKUP, good);
    sql(path.join(w.BACKUP, liveGood, 'wattly.db'), (x) => x.exec("UPDATE modules SET loading_at = 'x', started_at = 'x', bad_starts = 1"));
    // Senza chiave: è di un'altra installazione, e quella di adesso non apre le password
    sql(path.join(w.BACKUP, liveGood, 'wattly.db'), (x) => x.prepare('UPDATE portal_accounts SET secret_enc = ?').run(`v1:${crypto.randomBytes(12).toString('base64')}:${crypto.randomBytes(16).toString('base64')}:${crypto.randomBytes(8).toString('base64')}`));
    for (const s of copiesIn(w.BACKUP)) fs.rmSync(path.join(w.BACKUP, s, '.secret.key'), { force: true });
    const row = (await listing(S)).body;
    check(!row.hasKey && row.copies.find((x) => x.name === liveGood).passwords === 'unreadable', 'chiave mancante: si dice prima');
    old = (await w.health()).instance;
    await ask(S, liveGood);
    await w.renewed(old);
    S = await w.admin();
    ({ last } = (await S.call('GET', '/api/system/restore')).body);
    check((await enabled(S)).enabled && !last.modulesOff.length && last.passwords === 'unreadable', 'copia fatta durante la prova di un modulo: resta acceso; senza chiave lo si dice anche dopo', JSON.stringify(last));

    // Disco pieno a metà della preparazione
    await addClient(S, 'RESTA');
    w.flag('DISCO_PIENO', '');
    old = (await w.health()).instance;
    r = await ask(S, good, other);
    const full = await failure(S, r.body.id);
    w.flag('DISCO_PIENO', null);
    await until('avanzi tolti', () => !w.beside('ripristino_').length);
    check(/Spazio sul disco esaurito/.test(full) && (await w.health()).instance === old && /RESTA/.test(clientsIn(w.DATA)), 'disco pieno durante la preparazione: ci si ferma, dati e server come prima, nessun avanzo', full);

    // Una richiesta mentre si sta ancora togliendo la copia a metà di quella di prima: la aspetta, altrimenti le toglierebbe i file
    w.flag('DISCO_PIENO', '');
    w.flag('NON_TOGLIE', '');
    r = await ask(S, good, other);
    await failure(S, r.body.id);
    w.flag('DISCO_PIENO', null);
    w.flag('COPIA_INIZIATA', null);
    r = await ask(S, good, other);
    await pause(3000);
    check(r.status === 202 && !w.has('COPIA_INIZIATA'), 'richiesta subito dopo una non riuscita: accettata, ma prima si finisce di togliere gli avanzi', JSON.stringify(r.body));
    w.flag('NON_TOGLIE', null);
    await w.renewed(old);
    S = await w.admin();
    old = (await w.health()).instance;
    check((await S.call('GET', '/api/system/restore')).body.last.ok && treeOf(path.join(w.DATA, 'uploads')) === treeOf(path.join(other, good, 'uploads')), 'e la copia ripristinata ha tutti i file');
    await addClient(S, 'RESTA');

    // Copia preparata a cui manca qualcosa: non diventa mai una richiesta
    for (const [flag, text, what] of [['SPERDI', '', 'un file copiato sparisce'], ['TOGLI', '.secret.key', 'la chiave sparisce dopo la preparazione'], ['TOGLI', 'wattly.db', 'il database sparisce dopo la preparazione']]) {
      w.flag(flag, text);
      r = await ask(S, good, other);
      const lost = await failure(S, r.body.id);
      w.flag(flag, null);
      check(/non è completa/.test(lost) && (await w.health()).instance === old && /RESTA/.test(clientsIn(w.DATA)), `${what}: ci si ferma, dati e server come prima`, lost);
    }

    // Dati della copia che non si aprono, con un modulo acceso: il modulo non c'entra
    liveGood = slotOf(w.BACKUP, good);
    const bad = 'backup_91_2027-01-04_090000';
    cloneSlot(w.BACKUP, liveGood, bad);
    sql(path.join(w.BACKUP, bad, 'wattly.db'), (x) => x.exec(NOT_OPENING));
    await ask(S, bad);
    await w.renewed(old);
    const kept = await enabled(S);
    ({ last } = (await S.call('GET', '/api/system/restore')).body);
    check(!last.ok && kept.enabled && kept.active && !kept.reason, 'dati che non si aprono: i moduli accesi restano accesi e senza colpe', JSON.stringify([last.reason, kept]));

    // Un altro programma aperto nella cartella dei dati (qui un processo che ci sta dentro): Windows non la lascia spostare
    const inside = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: path.join(w.DATA, 'uploads'), stdio: 'ignore', env: { ...process.env, NODE_OPTIONS: '' } });
    old = (await w.health()).instance;
    await ask(S, slotOf(w.BACKUP, good));
    await w.renewed(old);
    ({ last } = (await S.call('GET', '/api/system/restore')).body);
    check(!last.ok && /in uso da un altro programma/.test(last.reason) && /RESTA/.test(clientsIn(w.DATA)), 'cartella dei dati occupata: niente scambio, Wattly riparte con i dati di prima e lo dice', JSON.stringify(last));
    inside.kill();

    // Moduli messi in una copia da qualcun altro. Prima una libreria accanto a un modulo che per il resto è uguale
    liveGood = slotOf(w.BACKUP, good);
    const planted = path.join(w.BACKUP, liveGood, 'moduli');
    fs.mkdirSync(path.join(planted, 'node_modules', 'altro'), { recursive: true });
    fs.writeFileSync(path.join(planted, 'node_modules', 'altro', 'index.js'), '');
    const again = async (copy, folder = '') => {
      old = (await w.health()).instance;
      await ask(S, copy, folder);
      await w.renewed(old);
      S = await w.admin();
      ({ last } = (await S.call('GET', '/api/system/restore')).body);
      return enabled(S);
    };
    let shown = await again(liveGood);
    check(last.ok && !shown.enabled && last.modulesOff.join() === 'Modulo di prova' && /non è uguale a un modulo acceso prima/.test(shown.reason), 'moduli con una libreria in più accanto: tornano spenti, e si dice quali', JSON.stringify([shown, last]));
    await S.call('PUT', '/api/modules/prova', { enabled: true });
    old = (await w.health()).instance;
    await S.call('POST', '/api/system/restart');
    await w.renewed(old);
    check((await enabled(S)).active, 'li riaccende chi amministra');
    // Importazione in corso, letta da quel modulo
    const form = new FormData();
    form.append('portalId', String(portalId));
    form.append('file', new Blob(['x']), 'pratiche.xlsx');
    fs.writeFileSync(path.join(w.ROOT, 'IMPORTA'), '');
    const importing = S.call('POST', '/api/io/import/portal-export', form);
    await pause(700);
    r = await ask(S, slotOf(w.BACKUP, good));
    check(r.status === 409 && /importazione/.test(r.body.error), 'lavoro lungo in corso: rifiutato', JSON.stringify(r.body));
    fs.rmSync(path.join(w.ROOT, 'IMPORTA'));
    check((await importing).status === 200, 'e l\'importazione finisce');
    // Poi una cartella al posto di un file che Wattly riscrive a ogni avvio: non ci riuscirebbe, e il modulo userebbe quello accanto, messo nella copia
    const mark = path.join(w.ROOT, 'ESEGUITO');
    // (in un'altra cartella: in quella impostata si ferma già la copia di sicurezza fatta prima di ripristinare)
    const foreign = path.join(w.ROOT, 'altrui');
    copyDir(w.BACKUP, foreign);
    const foreignGood = slotOf(foreign, good);
    // I moduli di adesso: la copia di sicurezza ha tolto dalla cartella delle copie la libreria messa da altri, che ora è nei dati
    fs.rmSync(path.join(foreign, foreignGood, 'moduli'), { recursive: true, force: true });
    copyDir(path.join(w.DATA, 'moduli'), path.join(foreign, foreignGood, 'moduli'));
    const program = path.join(foreign, foreignGood, 'moduli', 'node_modules', 'wattly');
    fs.rmSync(path.join(program, 'package.json'), { force: true });
    fs.mkdirSync(path.join(program, 'package.json'), { recursive: true });
    fs.writeFileSync(path.join(program, 'package.json', 'x'), '');
    fs.writeFileSync(path.join(program, 'index.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, ''); export const HttpError = null;`);
    shown = await again(foreignGood, foreign);
    check(last.ok && shown.active && !fs.existsSync(mark) && fs.statSync(path.join(w.DATA, 'moduli', 'node_modules', 'wattly', 'package.json')).isFile(), 'file di Wattly accanto ai moduli, cambiati nella copia: non si prendono, e il modulo resta acceso', JSON.stringify([shown, last]));
    // Poi un programma diverso, con regole nel database che annullano le scritture del ripristino
    liveGood = slotOf(w.BACKUP, good);
    const livePlanted = path.join(w.BACKUP, liveGood, 'moduli');
    fs.rmSync(path.join(livePlanted, 'prova', 'index.js'), { force: true });
    fs.writeFileSync(path.join(livePlanted, 'prova', 'index.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, ''); ${code}`);
    const tricky = 'backup_99_2027-01-05_090000';
    cloneSlot(w.BACKUP, liveGood, tricky);
    sql(path.join(w.BACKUP, tricky, 'wattly.db'), (x) => x.exec(`UPDATE modules SET enabled = 1;
      CREATE TRIGGER [resta "acceso"] BEFORE UPDATE OF enabled ON modules BEGIN SELECT RAISE(IGNORE); END;
      CREATE TRIGGER resta_dentro BEFORE DELETE ON sessions BEGIN SELECT RAISE(IGNORE); END`));
    const inside2 = sql(path.join(w.BACKUP, tricky, 'wattly.db'), (x) => x.prepare('SELECT COUNT(*) AS n FROM sessions').get().n);
    shown = await again(tricky);
    const left = sql(path.join(w.DATA, 'wattly.db'), (x) => x.prepare('SELECT COUNT(*) AS n FROM sessions').get().n);
    check(last.ok && !shown.enabled && last.modulesOff.join() === 'Modulo di prova' && !fs.existsSync(mark), 'un modulo diverso da quello in uso torna spento e non parte, anche se la copia ha una regola che lo tiene acceso', JSON.stringify([shown, last]));
    check(inside2 > 0 && left === 1 && rulesIn(w.DATA) === RULES, 'e le sessioni della copia non restano: nel database ci sono solo le regole di Wattly', `${inside2} ${left} ${rulesIn(w.DATA)}`);
    // Un vincolo che fa ignorare la scrittura senza errori: si rilegge, e non ci si fida
    const liveTricky = slotOf(w.BACKUP, tricky);
    sql(path.join(w.BACKUP, liveTricky, 'wattly.db'), (x) => x.exec(`DROP TABLE modules;
      CREATE TABLE modules (id TEXT PRIMARY KEY, enabled INTEGER UNIQUE ON CONFLICT IGNORE, enabled_at TEXT, loading_at TEXT, started_at TEXT, confirmed_version TEXT, bad_starts INTEGER, name TEXT, version TEXT, contents_json TEXT, error TEXT);
      INSERT INTO modules (id, enabled, name) VALUES ('altro', 0, 'Altro'), ('prova', 1, 'Modulo di prova')`));
    old = (await w.health()).instance;
    r = await ask(S, liveTricky);
    const odd = await failure(S, r.body.id);
    check(/non accetta le modifiche/.test(odd) && (await w.health()).instance === old, 'copia in cui un modulo non si lascia spegnere: rifiutata', odd);

    // Password, con lo stesso conto dell'accesso
    sql(path.join(w.DATA, 'wattly.db'), (x) => x.exec("UPDATE users SET email = 'admin@example.com' WHERE username = 'admin'"));
    const tries = [];
    for (let i = 0; i < 6; i++) { r = await ask(S, slotOf(w.BACKUP, good), '', 'sbagliata'); tries.push(`${r.status}${r.body.field ?? ''}`); }
    const right = await ask(S, slotOf(w.BACKUP, good));
    const enter = async (name) => (await session(w.base, 'Ripristino/1.0').call('POST', '/api/auth/login', { login: name, password: PASSWORD })).status;
    const logins = [await enter('admin'), await enter('admin@example.com')].join();
    check(tries.slice(0, 5).every((x) => x === '400password') && tries[5] === '429' && right.status === 429 && logins === '429,429', 'password sbagliata: rifiutata, e dopo 5 volte ci si ferma, anche per l\'accesso con il nome utente o con l\'email', `${tries} ${logins}`);
  } catch (e) {
    check(false, 'prova interrotta', `${e.stack}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

/** Un file che Windows non lascia aprire: quello di un socket Unix. Ha, come quelli di OneDrive, un'aggiunta che per `withFileTypes` è un collegamento. */
function socketFile(dir, to) {
  const script = path.join(dir, 'socket.ps1');
  fs.writeFileSync(script, `param([string]$File)
Add-Type -Namespace W -Name S -MemberDefinition '[DllImport("ws2_32.dll")] public static extern int WSAStartup(ushort v, byte[] d); [DllImport("ws2_32.dll")] public static extern IntPtr socket(int a, int t, int p); [DllImport("ws2_32.dll")] public static extern int bind(IntPtr s, byte[] a, int n);'
[void][W.S]::WSAStartup(0x202, (New-Object byte[] 512))
$a = New-Object byte[] 110; $a[0] = 1; $b = [Text.Encoding]::UTF8.GetBytes($File); [Array]::Copy($b, 0, $a, 2, $b.Length)
[W.S]::bind([W.S]::socket(1, 1, 0), $a, 110)`);
  const file = path.join(dir, 's');
  const p = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-File', file], { encoding: 'latin1', env: { ...process.env, PSModulePath: '' } });
  fs.renameSync(file, to);
  return p.stdout.trim();
}

/** Database in uso rovinato: la copia di sicurezza non si può fare, e si dice come uscirne. */
async function damaged() {
  const w = setup('guasto', 3437, 'avvia-server.mjs');
  const { check } = w;
  try {
    await w.start();
    const A = await adminSession(w.base, 'Ripristino/1.0');
    const copy = await backup(A);
    const file = path.join(w.DATA, 'wattly.db');
    sql(file, (db) => {
      db.exec('CREATE TABLE guasto (x TEXT)');
      const add = db.prepare('INSERT INTO guasto VALUES (?)');
      db.exec('BEGIN'); // una scrittura sola su disco: 500 su un PC lento durano più di un minuto, e intanto il server lascia la connessione ferma
      for (let i = 0; i < 500; i++) add.run(`DA ROVINARE ${i} ${'x'.repeat(80)}`);
      db.exec('COMMIT');
      db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
    });
    const page = fs.readFileSync(file).indexOf('DA ROVINARE 250');
    const f = fs.openSync(file, 'r+');
    fs.writeSync(f, Buffer.alloc(4096, 0x5a), 0, 4096, page - (page % 4096));
    fs.closeSync(f);
    const r = await ask(A, copy);
    const said = await failure(A, r.body.id);
    check(page > 0 && /danneggiati/.test(said) && said.includes('ripristina_backup.ps1') && !fs.existsSync(`${w.DATA}_ripristino_pronto`), 'dati di adesso danneggiati: non si ripristina da qui e si dice di usare lo script', said);
  } catch (e) {
    check(false, 'prova interrotta', `${e.stack}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

/** Interrotto tra i due scambi, e la porta è di un altro programma: non serve lo script. */
async function busyPort() {
  const w = setup('porta', 3437, 'avvia-server.mjs');
  const other = net.createServer((s) => { s.destroy(); });
  await new Promise((resolve) => { other.listen(3437, '127.0.0.1', resolve); });
  try {
    const ready = `${w.DATA}_ripristino_pronto`;
    fs.mkdirSync(ready, { recursive: true });
    fs.writeFileSync(path.join(ready, 'wattly.db'), 'della copia');
    fs.writeFileSync(path.join(ready, 'ripristino.json'), JSON.stringify({ id: 'x', state: 'chiesto', requestedAt: new Date().toISOString(), by: 'Prova', folder: 'X:\\', copy: 'x', aside: 'data_prima_del_ripristino_x', tries: 0 }));
    const said = await w.start().then(() => 'acceso', (e) => e.message);
    w.check(/lo finisce da solo appena parte/.test(said) && said.includes('porta 3437') && !said.includes('ripristina_backup') && fs.existsSync(ready) && !fs.existsSync(w.DATA), 'occupata con un ripristino da finire: si dice di liberarla, non di usare lo script', said);
  } catch (e) {
    w.check(false, 'prova interrotta', e.stack);
  } finally { other.close(); await w.cleanup(); }
}

/** Chiuso con ordine mentre si provano i dati della copia: non conta come un avvio fallito. */
async function closedDuringTrial() {
  const data = tempDataDir('wattly_ripr_chiuso_');
  const env = { WATTLY_NO_PRIVATE: '' };
  try {
    let srv = startOrderly(data, 3437, env, { compiled: true });
    await srv.ready();
    await srv.stop();
    const dir = path.join(data, 'moduli', 'lento');
    const mark = path.join(data, 'uploads', 'caricamento');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'modulo.json'), JSON.stringify({ id: 'lento', name: 'Modulo lento', version: '1.0.0', wattly: '1.0.0' }));
    fs.writeFileSync(path.join(dir, 'index.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, ''); await new Promise((r) => { setTimeout(r, 20000); }); export default {};`);
    sql(path.join(data, 'wattly.db'), (db) => db.exec("INSERT INTO modules (id, enabled, enabled_at, name, version) VALUES ('lento', 1, 'x', 'Modulo lento', '1.0.0')"));
    const note = path.join(data, 'ripristino.json');
    fs.writeFileSync(note, JSON.stringify({ id: 'x', state: 'chiesto', requestedAt: new Date().toISOString(), by: 'Prova', folder: 'X:\\', copy: 'x', aside: 'data_prima_del_ripristino_x', tries: 1 }));
    const tries = () => JSON.parse(fs.readFileSync(note, 'utf8')).tries;
    srv = startOrderly(data, 3437, env, { compiled: true });
    await until('modulo in caricamento', () => fs.existsSync(mark));
    const during = tries();
    await srv.stop();
    t.check(during === 2 && tries() === 1, 'chiuso con ordine durante la prova dei dati della copia: l\'avvio non conta', `${during} ${tries()}`);
  } catch (e) {
    t.check(false, 'chiuso durante la prova: interrotta', e.stack);
  } finally { await removeData(data); }
}

/** Nessuno che riaccenda Wattly, e disco quasi pieno. */
async function refused() {
  for (const [env, launcher, status, words, label] of [[{}, false, 409, /nessuno lo riaccenderebbe|non si può riavviare/, 'server avviato a mano'], [{ WATTLY_FREE_BYTES: '1000000' }, true, 507, /Spazio insufficiente/, 'spazio insufficiente']]) {
    const data = tempDataDir('wattly_ripr_no_');
    const w = launcher ? setup('spazio', 3437, 'avvia-server.mjs', [], env) : null;
    const srv = launcher ? null : startOrderly(data, 3437, { WATTLY_NO_PRIVATE: '1' }, { compiled: true });
    try {
      if (w) await w.start(); else await srv.ready();
      const A = await adminSession(w?.base ?? srv.base, 'Ripristino/1.0');
      const copy = await backup(A);
      const r = await ask(A, copy);
      const dir = w?.DATA ?? data;
      const { body } = await listing(A);
      t.check(r.status === status && words.test(r.body.error) && !fs.existsSync(`${dir}_ripristino_in_corso`) && copiesIn(`${dir}_backup`).length === 1, `${label}: rifiutato senza toccare niente`, JSON.stringify(r.body));
      if (w) t.check(body.copies[0].needed > body.free, `${label}: l'elenco dice quanto ne serve`, JSON.stringify(body));
    } catch (e) {
      t.check(false, `${label}: prova interrotta`, e.message);
    } finally { if (w) await w.cleanup(); else await srv.kill(); await removeData(data); }
  }
}

const suites = [sources, installed, choices, () => refused().then(damaged).then(busyPort).then(closedDuringTrial)];
await Promise.all(Array.from({ length: 2 }, async () => {
  for (let run = suites.shift(); run; run = suites.shift()) await run();
}));
console.log(t.ok ? 'RIPRISTINO DAL SERVER E2E: TUTTO OK' : 'RIPRISTINO DAL SERVER E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
