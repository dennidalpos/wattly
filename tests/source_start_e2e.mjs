// Avvio dai sorgenti: preparazione (scripts/prepara-avvio.mjs) su un progetto finto con un npm finto, e server compilato con la porta occupata.
// Non installa e non compila nulla: l'npm finto annota i comandi e scrive i file che scriverebbe quello vero.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP, checker, removeData, serverTempEnv } from './helpers.mjs';

const t = checker();
const PORT = 3419;
/** Una seconda porta che nessun'altra prova usa: le prove girano insieme. */
const FREE_PORT = 3480;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_sorgenti_'));
const PROJECT = path.join(ROOT, 'progetto');
const BIN = path.join(ROOT, 'bin');
const CALLS = path.join(ROOT, 'comandi.txt');
const write = (rel, text) => {
  const p = path.join(PROJECT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const lock = (version) => JSON.stringify({ packages: { '': {}, 'node_modules/a': { version }, 'node_modules/altro-sistema': { version: '1.0.0', optional: true } } });
const listen = (host = '127.0.0.1') => new Promise((resolve, reject) => {
  const s = net.createServer((c) => c.destroy());
  s.once('error', reject);
  s.listen(PORT, host, () => resolve(s));
});

// Al posto di npm: stessi effetti su node_modules e dist. NPM_FINTO_ERRORE fa fallire il comando che lo contiene
fs.mkdirSync(BIN);
fs.writeFileSync(path.join(BIN, 'npm.mjs'), `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2).join(' ');
const part = args.startsWith('install') ? path.basename(process.cwd()) : args.split(' ')[1];
const name = (args.startsWith('install') ? 'installa ' : 'compila ') + part;
fs.appendFileSync(${JSON.stringify(CALLS)}, name + '\\n');
if (process.env.NPM_FINTO_ERRORE === name) process.exit(1);
const put = (dir, file) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, file), '{}'); };
if (args.startsWith('install')) { put('node_modules', '.package-lock.json'); fs.copyFileSync('package-lock.json', 'node_modules/.package-lock.json'); }
else { fs.rmSync(path.join(part, 'dist'), { recursive: true, force: true }); put(path.join(part, 'dist'), part === 'web' ? 'index.html' : 'build.json'); }
`);
fs.writeFileSync(path.join(BIN, 'npm.cmd'), `@"${process.execPath}" "%~dp0npm.mjs" %*\r\n`);
fs.writeFileSync(path.join(BIN, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${BIN}/npm.mjs" "$@"\n`, { mode: 0o755 });
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');

/** Esegue la preparazione: codice di uscita, testo e comandi chiesti a npm. */
function prepare(args = [], env = {}) {
  fs.writeFileSync(CALLS, '');
  const r = spawnSync(process.execPath, [path.join(PROJECT, 'scripts', 'prepara-avvio.mjs'), ...args], {
    env: { ...process.env, PORT: String(PORT), [pathKey]: `${BIN}${path.delimiter}${process.env[pathKey]}`, ...env }, encoding: 'utf8', timeout: 60_000
  });
  return { code: r.status, out: r.stdout + r.stderr, calls: fs.readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).join(', ') };
}
const ALL = 'installa server, installa web, compila web, compila server';

let busy;
try {
  fs.mkdirSync(path.join(PROJECT, 'scripts'), { recursive: true });
  for (const f of ['prepara-avvio.mjs', 'porta-libera.mjs', 'prima-di-compilare.mjs', 'tieni-acceso.mjs']) fs.copyFileSync(path.join(APP, 'scripts', f), path.join(PROJECT, 'scripts', f));
  write('package.json', '{"version":"1.0.0"}');
  for (const part of ['server', 'web']) { write(`${part}/package.json`, '{}'); write(`${part}/package-lock.json`, lock('1.0.0')); write(`${part}/src/a.ts`, 'uno'); }
  write('server/src/b.ts', 'due');
  write('shared/src/c.ts', 'tre');

  let r = prepare();
  t.check(r.code === 0 && r.calls === ALL, 'primo avvio: installa e compila tutto', r.calls);
  r = prepare();
  t.check(r.code === 0 && r.calls === '', 'niente di cambiato: nessun comando', r.calls);

  // File estratti da uno ZIP: contenuto nuovo con una data più vecchia della versione compilata
  const old = new Date('2020-01-01T00:00:00Z');
  const writeOld = (rel, text) => { write(rel, text); fs.utimesSync(path.join(PROJECT, rel), old, old); };
  writeOld('server/src/a.ts', 'uno nuovo');
  r = prepare();
  t.check(r.calls === 'compila server', 'sorgente del server cambiato con data vecchia: si ricompila il server', r.calls);
  writeOld('shared/src/c.ts', 'tre nuovo');
  r = prepare();
  t.check(r.calls === 'compila web, compila server', 'codice comune cambiato con data vecchia: si ricompilano entrambi', r.calls);
  writeOld('web/package-lock.json', lock('2.0.0'));
  r = prepare();
  t.check(r.calls === 'installa web, compila web', 'elenco dei componenti cambiato con data vecchia: si installa e si ricompila', r.calls);
  // Installazione fatta prima, senza i componenti facoltativi di altri sistemi: va bene com'è, anche senza rete
  write('server/node_modules/.package-lock.json', JSON.stringify({ packages: { 'node_modules/a': { version: '1.0.0' } } }));
  r = prepare();
  t.check(r.calls === '', 'componenti già nelle versioni richieste: non si installa', r.calls);
  fs.rmSync(path.join(PROJECT, 'server', 'node_modules', '.package-lock.json'));
  r = prepare();
  t.check(r.calls === 'installa server', 'installazione mancante o incompleta: si installa', r.calls);
  fs.rmSync(path.join(PROJECT, 'server', 'src', 'b.ts'));
  r = prepare();
  t.check(r.calls === 'compila server', 'sorgente eliminato: si ricompila', r.calls);
  const now = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(PROJECT, 'web', 'src', 'a.ts'), now, now);
  r = prepare();
  t.check(r.calls === '', 'data nuova ma stesso contenuto: nessun comando', r.calls);

  write('web/src/a.ts', 'non compila');
  r = prepare([], { NPM_FINTO_ERRORE: 'compila web' });
  t.check(r.code === 1 && r.calls === 'compila web', 'compilazione non riuscita: si ferma con errore', `${r.code} ${r.calls}`);
  write('web/src/a.ts', 'uno');
  r = prepare();
  t.check(r.code === 0 && r.calls === 'compila web', 'dopo un errore il passo si ripete, anche tornando ai sorgenti di prima', r.calls);
  // Come dopo `npm run build` a mano: la versione compilata non dice da quali sorgenti viene
  fs.writeFileSync(path.join(PROJECT, 'server', 'dist', 'build.json'), '{"builtAt":"2026-01-01"}');
  r = prepare();
  t.check(r.calls === 'compila server' && prepare().calls === '', 'versione compilata a mano: si ricompila una volta sola', r.calls);
  r = prepare(['--forza']);
  t.check(r.calls === 'compila web, compila server', '--forza ricompila tutto', r.calls);

  // Ripristino interrotto (manca data, accanto c'è la copia): avviando si creerebbe un archivio vuoto
  for (const left of ['data_ripristino_pronto', 'data_ripristino_in_corso']) {
    fs.mkdirSync(path.join(PROJECT, left));
    r = prepare(['--forza']);
    t.check(r.code === 1 && r.calls === '' && r.out.includes('ripristina_backup.ps1') && !fs.existsSync(path.join(PROJECT, 'data')), `${left} senza data: non prepara l'avvio e lo dice`, `${r.code} ${r.calls}`);
    // Chiesto dalla pagina: lo finisce il server
    fs.writeFileSync(path.join(PROJECT, left, 'ripristino.json'), '{}');
    r = prepare();
    t.check(r.code === 0, `${left} chiesto dalla pagina, senza data: si avvia`, r.out);
    fs.rmSync(path.join(PROJECT, left, 'ripristino.json'));
    fs.mkdirSync(path.join(PROJECT, 'data'));
    r = prepare();
    t.check(r.code === 0, `${left} con i dati al loro posto: si avvia`, r.out);
    for (const d of [left, 'data']) fs.rmdirSync(path.join(PROJECT, d));
    // Il server da solo (npm start, avvio automatico)
    const home = path.join(ROOT, `server_${left}`);
    fs.mkdirSync(path.join(home, left), { recursive: true });
    const direct = spawnSync(process.execPath, [path.join(APP, 'server', 'dist', 'server', 'src', 'index.js')], {
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', APP_DATA_DIR: path.join(home, 'data'), ...serverTempEnv(ROOT) }, encoding: 'utf8', timeout: 8_000
    });
    t.check(direct.status === 1 && direct.stderr.includes('ripristina_backup.ps1') && fs.readdirSync(home).join() === left, `${left} senza data: il server non parte e non crea nulla`, `${direct.status} ${fs.readdirSync(home)}`);
  }

  // Porta occupata: ci si ferma prima di installare o compilare
  busy = await listen();
  write('server/src/a.ts', 'aggiornato a gestionale acceso');
  write('server/package-lock.json', lock('3.0.0'));
  for (const args of [[], ['--forza']]) {
    r = prepare(args);
    t.check(r.code === 1 && r.calls === '' && r.out.includes(`La porta ${PORT} è già in uso`) && r.out.includes('Chiudere prima Wattly'),
      `porta occupata${args.length ? ' (--forza)' : ''}: non tocca nulla e lo dice`, `${r.code} ${r.calls}`);
  }

  // `npm run build` a mano (npm vero, package.json vero) su compilazioni finte: con la porta occupata non parte nulla
  const manual = path.join(ROOT, 'a-mano');
  fs.cpSync(path.join(PROJECT, 'scripts'), path.join(manual, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(APP, 'package.json'), path.join(manual, 'package.json'));
  for (const part of ['server', 'web']) {
    fs.mkdirSync(path.join(manual, part));
    fs.writeFileSync(path.join(manual, part, 'package.json'), JSON.stringify({ scripts: { build: `node -e "require('fs').writeFileSync('compilato','')"` } }));
  }
  const build = (script, port = PORT, env = {}) => {
    const b = spawnSync(`npm run ${script}`, { cwd: manual, shell: true, env: { ...process.env, PORT: String(port), ...env }, encoding: 'utf8', timeout: 60_000 });
    const done = ['web', 'server'].filter((part) => fs.existsSync(path.join(manual, part, 'compilato')));
    for (const part of done) fs.rmSync(path.join(manual, part, 'compilato'));
    return { code: b.status, out: b.stdout + b.stderr, done: done.join(', ') };
  };
  for (const script of ['build', 'build:web', 'build:server']) {
    const b = build(script);
    t.check(b.code !== 0 && b.done === '' && b.out.includes(`La porta ${PORT} è già in uso`) && b.out.includes('PORT=3001'),
      `porta occupata, npm run ${script}: non compila e dice come fare`, `${b.code} ${b.done}`);
  }
  // Wattly acceso da un'altra cartella: si indica un'altra porta
  const other = build('build', FREE_PORT);
  t.check(other.code === 0 && other.done === 'web, server', 'npm run build con un\'altra porta: compila tutto', `${other.code} ${other.done}`);

  // Server compilato: con la porta occupata esce con errore e non prepara il database
  const start = (name, args = []) => {
    const data = path.join(ROOT, name);
    const run = spawnSync(process.execPath, [...args, path.join(APP, 'server', 'dist', 'server', 'src', 'index.js')], {
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', APP_DATA_DIR: data, ...serverTempEnv(ROOT) }, encoding: 'utf8', timeout: 60_000
    });
    const logs = path.join(data, 'logs');
    const log = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('');
    const db = new DatabaseSync(path.join(data, 'wattly.db'));
    const tables = db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get().n;
    db.close();
    return { code: run.status, log, tables };
  };
  let s = start('occupata');
  t.check(s.code === 1 && /ERRORE Fatal startup error:.*EADDRINUSE/.test(s.log), 'server con la porta occupata: errore nel registro e codice 1', s.code);
  t.check(s.tables === 0, 'server con la porta occupata: database non toccato', `${s.tables} tabelle`);
  await new Promise((resolve) => { busy.close(resolve); });
  // Si prova l'indirizzo su cui il server ascolterà, non sempre 127.0.0.1. Un PC senza IPv6 non ha niente da provare
  busy = await listen('::1').catch(() => null);
  if (busy) {
    const [there, elsewhere] = [build('build', PORT, { HOST: '::1' }), build('build', PORT, { HOST: '127.0.0.1' })];
    t.check(there.code !== 0 && there.done === '' && there.out.includes(`La porta ${PORT} è già in uso`) && elsewhere.done === 'web, server', 'porta occupata solo su ::1: non si compila con HOST=::1, con 127.0.0.1 sì', JSON.stringify([there.code, there.done, elsewhere.done]));
    await new Promise((resolve) => { busy.close(resolve); });
  } else console.log('OK   porta su ::1 non provata: questo PC non ha IPv6');
  busy = null;
  // Porta persa dopo la prova iniziale, o vietata da Windows: l'errore arriva dal server vero
  const denied = `data:text/javascript,${encodeURIComponent(`import http from 'node:http';
http.Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EACCES: permission denied'), { code: 'EACCES' }))); return this; };`)}`;
  s = start('vietata', ['--import', denied]);
  t.check(s.code === 1 && /ERRORE Fatal startup error:.*EACCES/.test(s.log), 'server con la porta vietata: errore nel registro e codice 1', s.code);

  // Dati di una versione più nuova: il server lo dice ed esce, i file del database restano identici. Anche con un file -wal lasciato da una chiusura improvvisa
  const newer = (file, wal) => {
    const db = new DatabaseSync(file);
    if (wal) db.exec('PRAGMA journal_mode = WAL');
    db.exec("CREATE TABLE db_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL); INSERT INTO db_version VALUES (999, 'Futura', 'x')");
    return db;
  };
  for (const [name, wal] of [['nuova', false], ['nuova_wal', true]]) {
    const data = path.join(ROOT, name);
    fs.mkdirSync(data);
    const db = newer(path.join(ROOT, `${name}.db`), wal);
    for (const end of ['', '-wal']) if (fs.existsSync(path.join(ROOT, `${name}.db${end}`))) fs.copyFileSync(path.join(ROOT, `${name}.db${end}`), path.join(data, `wattly.db${end}`));
    db.close();
    const files = () => fs.readdirSync(data).filter((f) => /^wattly\.db(-wal)?$/.test(f)).map((f) => `${f} ${fs.readFileSync(path.join(data, f)).toString('base64')}`).join('\n');
    const before = files();
    const run = spawnSync(process.execPath, [path.join(APP, 'server', 'dist', 'server', 'src', 'index.js')], {
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', APP_DATA_DIR: data, ...serverTempEnv(ROOT) }, encoding: 'utf8', timeout: 20_000
    });
    const message = /database è alla versione 999, questo programma arriva alla \d+\. Wattly non parte e non ha modificato i dati/;
    const log = fs.readdirSync(path.join(data, 'logs')).map((f) => fs.readFileSync(path.join(data, 'logs', f), 'utf8')).join('');
    t.check(run.status === 1 && message.test(run.stderr) && !/\n\s+at /.test(run.stderr) && message.test(log), `dati di una versione più nuova${wal ? ' con un file -wal' : ''}: il server non parte e lo dice`, `${run.status} ${run.stderr}`);
    t.check(files() === before && before.includes('-wal') === wal && !fs.existsSync(path.join(data, 'copie_aggiornamento')), `dati di una versione più nuova${wal ? ' con un file -wal' : ''}: database identico`);
  }

  // Il browser si apre solo quando il server risponde: non a porta chiusa, né con la porta aperta e richiusa per prova
  const WAIT = path.join(APP, 'scripts', 'aspetta-server.mjs');
  const waiting = spawn(process.execPath, [WAIT, `http://127.0.0.1:${PORT}`, '30'], { stdio: 'ignore' });
  const waited = new Promise((resolve) => { waiting.once('exit', resolve); });
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  await pause(1_000);
  t.check(waiting.exitCode === null, 'server spento: il browser aspetta');
  busy = await listen();
  await pause(1_000);
  t.check(waiting.exitCode === null, 'porta aperta ma nessuna risposta: il browser aspetta');
  await new Promise((resolve) => { busy.close(resolve); });
  busy = http.createServer((q, res) => { res.statusCode = q.url === '/api/health' ? 200 : 404; res.end(); });
  await new Promise((resolve, reject) => { busy.once('error', reject); busy.listen(PORT, '127.0.0.1', resolve); });
  t.check(await waited === 0, 'il server risponde: si apre il browser', waiting.exitCode);
  await new Promise((resolve) => { busy.close(resolve); });
  busy = null;
  const never = spawnSync(process.execPath, [WAIT, `http://127.0.0.1:${PORT}`, '1'], { encoding: 'utf8', timeout: 20_000 });
  t.check(never.status === 1 && never.stderr.includes('non risponde'), 'il server non parte: il browser non si apre e lo si dice', never.status);

  // avvia_app.bat rilanciato mentre il primo aspetta ancora: il browser si apre una volta sola
  const launch = (env) => {
    const child = spawn(process.execPath, [WAIT, `http://127.0.0.1:${PORT}`, '30'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
    let said = '';
    child.stderr.on('data', (d) => { said += d; });
    return Object.assign(new Promise((resolve) => { child.once('close', (code) => resolve({ code, said })); }), { child });
  };
  const answer = async () => {
    busy = http.createServer((q, res) => { res.statusCode = q.url === '/api/health' ? 200 : 404; res.end(); });
    await new Promise((resolve, reject) => { busy.once('error', reject); busy.listen(PORT, '127.0.0.1', resolve); });
  };
  // Il turno è di chi lo ha scritto nel file: su un PC carico un'attesa può partire anche dopo più di un secondo
  const turn = path.join(os.tmpdir(), `wattly-attesa-127.0.0.1_${PORT}.txt`);
  const hasTurn = async ({ child }) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await pause(50)) {
      try { if (fs.readFileSync(turn, 'utf8').startsWith(`${child.pid}-`)) return; } catch { /* non ancora scritto */ }
    }
    throw new Error('un\'attesa non è partita in 20 s');
  };
  const first = launch();
  await hasTurn(first);
  const second = launch();
  await hasTurn(second);
  await answer();
  const both = await Promise.all([first, second]);
  t.check(both.map((x) => x.code).join() === '1,0' && !both[0].said, 'due attese insieme: si apre il browser una volta sola, l\'altra finisce in silenzio', JSON.stringify(both));
  await new Promise((resolve) => { busy.close(resolve); });
  // La finestra dell'ultimo avvio chiusa prima che il server risponda: uno di quelli sostituiti riprende il turno, uno solo
  const waiters = [];
  for (let i = 0; i < 3; i++) { waiters.push(launch()); await hasTurn(waiters[i]); }
  waiters[2].child.kill();
  await pause(1_000);
  await answer();
  const left = await Promise.all(waiters.slice(0, 2));
  t.check(left.map((x) => x.code).sort((a, b) => a - b).join() === '0,1' && !left.some((x) => x.said), 'ultimo avvio chiuso: il browser lo apre una delle attese rimaste, una sola', JSON.stringify(left));
  // Cartella dei temporanei che non si può scrivere: si aspetta come sempre
  const nowhere = path.join(ROOT, 'non-esiste');
  const alone = await launch({ TEMP: nowhere, TMP: nowhere, TMPDIR: nowhere });
  t.check(alone.code === 0, 'temporanei non scrivibili: il browser si apre lo stesso', JSON.stringify(alone));
  await new Promise((resolve) => { busy.close(resolve); });
  busy = null;
} catch (e) {
  t.check(false, 'prova interrotta', e.message);
} finally {
  busy?.close();
  await removeData(ROOT);
}
console.log(t.ok ? 'AVVIO SORGENTI E2E: TUTTO OK' : 'AVVIO SORGENTI E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
