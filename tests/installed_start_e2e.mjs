// Avvio della versione installata (scripts/windows/avvia_installato.mjs) sul programma compilato: dati in %LOCALAPPDATA%\Wattly\data,
// un solo server alla volta, chiusura ordinata. L'installatore vero si prova nel workflow di rilascio (installer/prova_installatore.ps1).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { adminSession, APP, checker, removeData, serverTempEnv } from './helpers.mjs';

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

let srv;
try {
  t.check(run('--chiudi').status === 0, 'chiusura a gestionale spento: niente da fare');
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
  t.check(B === null, 'password iniziale non più valida dopo il riavvio');
  t.check((await close(srv)).ok && (await srv.exited) === 0, 'seconda chiusura');

  // Avvio dai sorgenti (avvia_app.bat): Ctrl+C e la X della finestra chiudono allo stesso modo. Il segnale si simula dentro
  // il processo: su Windows un altro programma non può mandarlo, `kill` lo terminerebbe di colpo.
  const data = path.join(ROOT, 'sorgenti');
  const signals = "data:text/javascript,process.on('message',(s)=>process.emit(s))";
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
  // Con una richiesta lasciata a metà si aspetterebbero 10 secondi: Windows ne concede circa 5
  await launchSource();
  const half = net.connect(PORT, '127.0.0.1');
  half.on('error', () => undefined);
  await new Promise((resolve) => { half.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n', resolve); });
  await new Promise((r) => { setTimeout(r, 300); });
  const t0 = Date.now();
  srv.proc.send('SIGHUP');
  t.check(await closed() && Date.now() - t0 < 4000, 'avvio dai sorgenti: la X della finestra chiude il database in tempo', `${Date.now() - t0} ms`);
  half.destroy();
} catch (e) {
  t.check(false, 'prova interrotta', e.message);
} finally {
  if (srv && srv.proc.exitCode === null) spawnSync('taskkill', ['/pid', String(srv.proc.pid), '/T', '/F'], { stdio: 'ignore' });
  await removeData(ROOT);
}
console.log(t.ok ? 'AVVIO INSTALLATO E2E: TUTTO OK' : 'AVVIO INSTALLATO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
