// Avvio della versione installata (scripts/windows/avvia_installato.mjs) sul programma compilato: dati in %LOCALAPPDATA%\Wattly\data,
// un solo server alla volta, chiusura ordinata. L'installatore vero si prova nel workflow di rilascio (installer/prova_installatore.ps1).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, APP, checker, closingTimes, diskClosing, readLogs, removeData, serverTempEnv, walSize } from './helpers.mjs';
import { portBusy, portBusyText } from '../scripts/tieni-acceso.mjs';

const t = checker();
if (process.platform !== 'win32') { console.log('AVVIO INSTALLATO E2E: TUTTO OK (solo Windows, saltato)'); process.exit(0); }
const PORT = 3418;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_installato_'));
const DATA = path.join(ROOT, 'Wattly', 'data');
const SCRIPT = path.join(APP, 'scripts', 'windows', 'avvia_installato.mjs');
const env = { ...process.env, LOCALAPPDATA: ROOT, PORT: String(PORT), HOST: '127.0.0.1', APP_DATA_DIR: path.join(ROOT, 'altrove'), ...serverTempEnv(ROOT) };
const base = `http://127.0.0.1:${PORT}`;
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 120_000 });
function launch() {
  const proc = spawn(process.execPath, [SCRIPT, '--senza-browser'], { env, stdio: 'ignore' });
  const exited = new Promise((resolve) => { proc.once('exit', resolve); });
  return { proc, exited };
}
/** Chiude da fuori: esito e secondi passati tra l'uscita del server e la fine del comando (l'installatore lo aspetta). */
async function close(server) {
  let left = 0;
  server.exited.then(() => { left = Date.now(); });
  const proc = spawn(process.execPath, [SCRIPT, '--chiudi'], { env, stdio: 'ignore' });
  const code = await new Promise((resolve) => { proc.once('exit', resolve); });
  return { ok: code === 0 && left > 0, late: (Date.now() - left) / 1000 };
}
async function ready() {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* attesa */ } await new Promise((r) => { setTimeout(r, 500); }); }
  throw new Error('server non avviato');
}
/** Richiesta lasciata a metà: il server la aspetta prima di chiudersi. */
async function halfRequest() {
  const s = net.connect(PORT, '127.0.0.1');
  s.on('error', () => undefined);
  await new Promise((resolve) => { s.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n', resolve); });
  await new Promise((r) => { setTimeout(r, 300); });
  return s;
}

let srv;
try {
  t.check(run('--chiudi').status === 0, 'chiusura a gestionale spento: niente da fare');
  // Un processo di una pagina ancora acceso tiene occupato Wattly.exe: qui lo fa un node con quel nome, per tre secondi
  const PROGRAM = path.join(ROOT, 'programma');
  for (const f of ['tieni-acceso.mjs', path.join('windows', 'avvia_installato.mjs')]) fs.cpSync(path.join(APP, 'scripts', f), path.join(PROGRAM, 'scripts', f));
  const windowExe = path.join(PROGRAM, 'electron', 'Wattly.exe');
  fs.cpSync(process.execPath, windowExe);
  const lingering = spawn(windowExe, ['-e', "console.log('acceso'); setTimeout(() => {}, 3000)"], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((resolve) => { lingering.stdout.once('data', resolve); });
  const waited = spawnSync(process.execPath, [path.join(PROGRAM, 'scripts', 'windows', 'avvia_installato.mjs'), '--chiudi'], { env, encoding: 'utf8', timeout: 60_000 });
  let writable = true;
  try { fs.closeSync(fs.openSync(windowExe, 'r+')); } catch { writable = false; }
  t.check(waited.status === 0 && writable, 'chiusura: finisce quando Wattly.exe si può sostituire', `${waited.status} ${waited.stdout}`);
  // Ripristino interrotto (manca data, accanto c'è la copia): avviando si creerebbe un archivio vuoto
  for (const left of ['data_ripristino_pronto', 'data_ripristino_in_corso']) {
    fs.mkdirSync(path.join(ROOT, 'Wattly', left), { recursive: true });
    const r = spawnSync(process.execPath, [SCRIPT, '--senza-browser'], { env, encoding: 'utf8', timeout: 8_000 });
    t.check(r.status === 1 && r.stderr.includes('ripristina_backup.ps1') && !/registro|in the log/.test(r.stderr) && !fs.existsSync(DATA), `${left} senza data: non parte, lo dice e non crea nulla`, `${r.status} ${r.stderr}`);
    fs.rmSync(path.join(ROOT, 'Wattly'), { recursive: true });
  }
  // Porta occupata dove il server ascolterà: con HOST=::1 non è 127.0.0.1. Un PC senza IPv6 non ha niente da provare
  const other = net.createServer((s) => { s.destroy(); });
  const v6 = await new Promise((resolve) => { other.once('error', () => resolve(false)); other.listen(PORT, '::1', () => resolve(true)); });
  if (v6) {
    const r = spawnSync(process.execPath, [SCRIPT, '--senza-browser'], { env: { ...env, HOST: '::1' }, encoding: 'utf8', timeout: 60_000 });
    t.check(r.status === 1 && r.stderr.includes(portBusyText(PORT)) && !fs.existsSync(DATA), 'HOST=::1 e porta occupata: lo dice prima di avviare il server', `${r.status} ${r.stderr}`);
    t.check(await portBusy(PORT, '::1') && await portBusy(PORT, 'localhost') && !(await portBusy(PORT, '127.0.0.1')) && !(await portBusy(PORT, undefined)) && !(await portBusy(PORT, '::')),
      'occupata solo ::1: conta per HOST=::1 e localhost, non per gli altri');
    await new Promise((resolve) => { other.close(resolve); });
    fs.rmSync(path.join(ROOT, 'Wattly'), { recursive: true, force: true });
  } else console.log('OK   porta su ::1 non provata: questo PC non ha IPv6');
  srv = launch();
  await ready();
  t.check(fs.existsSync(path.join(DATA, 'wattly.db')) && !fs.existsSync(path.join(ROOT, 'altrove')), 'dati in %LOCALAPPDATA%\\Wattly\\data');
  const A = await adminSession(base);
  const c = await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'PROVA INSTALLATO' });
  t.check(c.status === 201 || c.status === 200, 'cliente di prova creato', c.status);
  t.check(run('--senza-browser').status === 0 && srv.proc.exitCode === null, 'secondo avvio: resta un solo server');
  const first = await close(srv);
  t.check(first.ok && first.late < 10, 'chiusura chiesta da fuori: il comando finisce insieme al server', `${first.late}s`);
  t.check((await srv.exited) === 0, 'il server esce senza errori');
  t.check(!fs.existsSync(path.join(DATA, 'wattly.db-wal')), 'database chiuso (nessun file -wal)');
  const log = fs.readdirSync(path.join(DATA, 'logs')).map((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8')).join('');
  t.check(log.includes('[Wattly] Chiuso'), 'chiusura scritta nel registro');
  srv = launch();
  await ready();
  const B = await adminSession(base).catch(() => null);
  t.check(B === null, 'la prima password non si sceglie di nuovo dopo il riavvio');
  t.check((await close(srv)).ok && (await srv.exited) === 0, 'seconda chiusura');

  // Aggiornamento di dati già in uso: prima si salva una copia; se non si può, o se i dati sono di una versione più nuova, non si parte
  const DB = path.join(DATA, 'wattly.db');
  const COPIES = path.join(DATA, 'copie_aggiornamento');
  const inDb = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db); } finally { db.close(); } };
  const state = (file) => inDb(file, (db) => JSON.stringify([db.prepare('SELECT MAX(version) AS v FROM db_version').get().v, db.prepare('SELECT token FROM sessions').all(), db.prepare('SELECT * FROM clients').all()]));
  t.check(!fs.existsSync(COPIES), 'installazione nuova: nessuna copia prima dell\'aggiornamento');
  const latest = JSON.parse(state(DB))[0];
  inDb(DB, (db) => db.exec("DELETE FROM db_version WHERE version > 11; DELETE FROM sessions; INSERT INTO sessions (token, user_id, expires_at, created_at) SELECT 'inventata', id, '2999-01-01', 'x' FROM users"));
  const before = state(DB);
  fs.writeFileSync(COPIES, 'al posto della cartella');
  let refused = run('--senza-browser');
  // Il motivo esce due volte: scritto dal server e, prima di «Wattly non è partito» (in inglese se Windows non è in italiano), nel testo della finestra
  const inWindow = (text) => refused.stderr.split(text).length === 3 && refused.stderr.lastIndexOf(text) < refused.stderr.search(/Wattly (non è partito|did not start)/);
  t.check(refused.status === 1 && inWindow('la copia non è riuscita') && state(DB) === before, 'copia non riuscita: non parte, lo dice e non aggiorna', `${refused.status} ${refused.stderr}`);
  fs.rmSync(COPIES);
  srv = launch();
  await ready();
  await close(srv);
  await srv.exited;
  const saved = fs.existsSync(COPIES) ? fs.readdirSync(COPIES) : [];
  t.check(saved.length === 1 && /^wattly_.+_v11\.db$/.test(saved[0]) && state(path.join(COPIES, saved[0])) === before && JSON.parse(state(DB))[0] === latest, 'aggiornamento: copia dei dati di prima, poi database aggiornato', saved.join());
  inDb(DB, (db) => db.exec("INSERT INTO db_version VALUES (999, 'Futura', 'x')"));
  const newer = fs.readFileSync(DB);
  refused = run('--senza-browser');
  t.check(refused.status === 1 && inWindow('database è alla versione 999') && refused.stderr.includes(COPIES) && fs.readFileSync(DB).equals(newer) && !fs.existsSync(`${DB}-wal`), 'dati di una versione più nuova: non parte, lo dice e non li tocca', `${refused.status} ${refused.stderr}`);
  // Come nel README: la copia al posto del database, a gestionale chiuso
  fs.renameSync(DB, path.join(ROOT, 'wattly_nuovo.db'));
  fs.copyFileSync(path.join(COPIES, saved[0]), DB);
  srv = launch();
  await ready();
  await close(srv);
  await srv.exited;
  t.check(JSON.stringify(JSON.parse(state(DB))[2]) === JSON.stringify(JSON.parse(before)[2]), 'copia rimessa al suo posto: si apre con gli stessi clienti');

  // Una richiesta lasciata a metà tiene aperta la chiusura: la seconda non deve interromperla
  const closedLines = () => fs.readdirSync(path.join(DATA, 'logs')).map((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8')).join('').split('[Wattly] Chiuso').length;
  srv = launch();
  await ready();
  const linesBefore = closedLines();
  const pending = await halfRequest();
  const closing = close(srv);
  await new Promise((r) => { setTimeout(r, 1500); });
  t.check(srv.proc.exitCode === null, 'chiusura in corso con una richiesta a metà');
  const again = run('--chiudi');
  t.check(again.status === 0 && (await closing).ok && (await srv.exited) === 0, 'chiusura chiesta due volte: i comandi finiscono con il server');
  t.check(closedLines() === linesBefore + 1 && !fs.existsSync(path.join(DATA, 'wattly.db-wal')), 'chiusura chiesta due volte: arriva in fondo');
  pending.destroy();

  // Chiusura chiesta appena si apre il canale, prima che il server risponda
  const early = spawn(process.execPath, [SCRIPT, '--senza-browser'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  srv = { proc: early, exited: new Promise((resolve) => { early.once('exit', resolve); }) };
  await new Promise((resolve) => { early.stdout.once('data', resolve); });
  t.check((await close(srv)).ok && (await srv.exited) === 0, 'chiusura chiesta durante l\'avvio');

  // Avvio dai sorgenti (avvia_app.bat): Ctrl+C e la X della finestra chiudono allo stesso modo. Il segnale si simula dentro
  // il processo: su Windows un altro programma non può mandarlo, `kill` lo terminerebbe di colpo. Se nessuno lo ascolta il
  // processo finisce, come farebbe Windows.
  const data = path.join(ROOT, 'sorgenti');
  const signals = "data:text/javascript,process.on('message',(s)=>{if(!process.emit(s))process.exit(3)})";
  const launchSource = async () => {
    const proc = spawn(process.execPath, ['--import', signals, 'dist/server/src/index.js'], {
      cwd: path.join(APP, 'server'), env: { ...env, APP_DATA_DIR: data }, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    srv = { proc, exited: new Promise((resolve) => { proc.once('exit', resolve); }) };
    await ready();
  };
  const closed = async () => (await srv.exited) === 0 && !fs.existsSync(path.join(data, 'wattly.db-wal'));
  await launchSource();
  srv.proc.send('SIGINT');
  t.check(await closed(), 'avvio dai sorgenti: Ctrl+C chiude il database');
  await launchSource();
  const slow = await halfRequest();
  srv.proc.send('SIGINT');
  await new Promise((r) => { setTimeout(r, 300); });
  srv.proc.send('SIGINT');
  t.check(await closed(), 'avvio dai sorgenti: un secondo Ctrl+C non interrompe la chiusura', String(srv.proc.exitCode));
  slow.destroy();
  // Con una richiesta lasciata a metà si aspetterebbero 10 secondi: Windows ne concede circa 5
  await launchSource();
  const half = await halfRequest();
  // Se la chiusura tarda si guarda dove è andato il tempo. Le attese decise dal programma hanno un massimo, e superarlo è sempre un difetto:
  // richieste e modelli PDF 2 s (più mezzo di tolleranza), il resto tra le due righe del registro mezzo. Chiudere il database è scrivere
  // sul disco: su GitHub ha preso 1219 ms (2026-12-28) e 4553 (2026-12-29). Oltre 1 s, se la chiusura intera arriva a 4 s, vicino ai 5 di Windows,
  // si misura lo stesso lavoro sullo stesso disco: è un difetto se il server ci mette più di 1 s oltre quello, altrimenti è lento il disco.
  // Con un WAL quasi vuoto non c'è niente da scrivere, e il tempo non è del programma: se un altro (un antivirus) tiene aperto il file, SQLite
  // riprova a eliminarlo per circa 1,4 s (provato il 2026-12-30). Il disco lento rallenta anche le righe del registro, contate in «altro».
  // Se i passi stanno nei massimi e il totale supera 4 s, il tempo è fuori dal programma (consegna del segnale, uscita del
  // processo: un PC lento), e la prova lo dice senza fallire. Il ritardo di un timer qui nella prova dice quanto il PC era carico.
  const seen = readLogs(data).length;
  const wal = walSize(data);
  let timerLate = 0;
  let tick = Date.now();
  const timer = setInterval(() => { timerLate = Math.max(timerLate, Date.now() - tick - 100); tick = Date.now(); }, 100);
  let exitAt = 0;
  void srv.exited.then(() => { exitAt = Date.now(); });
  const t0 = Date.now();
  srv.proc.send('SIGHUP');
  const done = await closed();
  clearInterval(timer);
  const total = exitAt - t0;
  const lines = readLogs(data).slice(seen);
  const times = closingTimes(lines);
  const label = 'avvio dai sorgenti: la X della finestra chiude il database in tempo';
  if (!done || !times) t.check(false, label, `${total} ms, uscita ${srv.proc.exitCode}, registro: ${lines.trim() || 'vuoto'}`);
  else {
    const { from, to, requests, templates, database, other } = times;
    const disk = database > 1000 && total >= 4000 ? diskClosing(ROOT, wal) : null;
    const defects = [
      requests + templates > 2500 && 'attesa di richieste e modelli PDF oltre 2 s',
      disk !== null && wal > 1_000_000 && database - disk > 1000 && 'chiusura del database oltre 1 s in più del disco',
      other > 500 + (disk ?? 0) && 'tempo perso nel programma fuori dai tre passi'
    ].filter(Boolean);
    const detail = `${total} ms (consegna del segnale ${from - t0}, ${times.steps}, uscita ${exitAt - to}; ritardo massimo di un timer ${timerLate}${disk === null ? '' : `; lo stesso lavoro sul disco, senza il server: ${disk}, WAL di ${wal} byte`})`;
    const verdict = defects.length ? `DIFETTO: ${defects.join(', ')}. ` : disk !== null ? 'DISCO LENTO, o file del database tenuto aperto da un altro programma. ' : total >= 4000 ? 'PC lento: i passi del programma sono nei loro massimi. ' : database > 1000 ? 'PC lento: database chiuso in più di 1 s, ma in tempo. ' : '';
    t.check(defects.length === 0, label, verdict + detail);
    if (total >= 5000) console.log(`AVVISO: chiusura in ${total} ms: dopo circa 5 secondi Windows avrebbe terminato il processo.`);
  }
  half.destroy();
} catch (e) {
  t.check(false, 'prova interrotta', e.message);
} finally {
  if (srv && srv.proc.exitCode === null) spawnSync('taskkill', ['/pid', String(srv.proc.pid), '/T', '/F'], { stdio: 'ignore' });
  await removeData(ROOT);
}
console.log(t.ok ? 'AVVIO INSTALLATO E2E: TUTTO OK' : 'AVVIO INSTALLATO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
