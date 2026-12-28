// Riavvio chiesto dalle Impostazioni (scripts/tieni-acceso.mjs e /api/system/restart), dai sorgenti (npm run start) e con l'avvio della
// versione installata: server nuovo con gli stessi dati e la stessa sessione, chiusura che vince sempre, nessun server lasciato acceso.
// Serve il programma compilato (npm run build). La pagina si prova in restart_page_e2e.mjs.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { addDataPortal, adminSession, APP, checker, removeData, roleId, serverTempEnv, session, startOrderly, tempDataDir } from './helpers.mjs';

const t = checker();
if (process.platform !== 'win32') { console.log('RIAVVIO E2E: TUTTO OK (solo Windows, saltato)'); process.exit(0); }
const PASSWORD = 'AgenteProva2027';
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, fn, seconds = 120) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in ${seconds} s: ${what}`);
};

/**
 * Caricato in ogni processo prima del programma: segna i server che partono e, con un file, li ferma prima che facciano qualcosa
 * (il momento del riavvio in cui la porta è libera) o li fa uscire. A chi tiene acceso il server manda Ctrl+C e la X, che su Windows
 * un altro programma non può mandare. Ogni server tiene aperto un canale con il suo numero: il numero da solo non basta, Windows lo riusa
 * subito per altri processi.
 */
const SPY = `import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
const dir = process.env.PROVA_RIAVVIO;
if (process.argv[1]?.endsWith('index.js')) {
  const mark = net.createServer((s) => { s.destroy(); });
  await new Promise((r) => { mark.listen('\\\\\\\\.\\\\pipe\\\\' + path.basename(dir) + '-' + process.pid, r); });
  mark.unref();
  fs.appendFileSync(dir + '/processi.txt', process.pid + '\\n');
  if (fs.existsSync(dir + '/ESCI')) process.exit(75);
  while (fs.existsSync(dir + '/FERMO')) await new Promise((r) => { setTimeout(r, 30); });
} else if (process.send) {
  process.on('message', (s) => { if (typeof s === 'string') process.emit(s); });
  process.channel.unref();
}`;

/** Un modo di avviare Wattly: `script` tiene acceso il server. */
function setup(name, port, script, args = []) {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), `wattly_riavvio_${name}_`));
  const DATA = path.join(ROOT, 'Wattly', 'data');
  const spy = path.join(ROOT, 'spia.mjs');
  fs.writeFileSync(spy, SPY);
  const env = {
    ...process.env, LOCALAPPDATA: ROOT, APP_DATA_DIR: DATA, PORT: String(port), HOST: '127.0.0.1', PROVA_RIAVVIO: ROOT, WATTLY_NO_PRIVATE: '',
    NODE_OPTIONS: `--import=${pathToFileURL(spy).href}`, ...serverTempEnv(ROOT)
  };
  const base = `http://127.0.0.1:${port}`;
  const file = path.join(APP, 'scripts', script);
  const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json(), () => null);
  const pids = () => { try { return fs.readFileSync(path.join(ROOT, 'processi.txt'), 'utf8').trim().split('\n').map(Number); } catch { return []; } };
  const alive = (pid) => new Promise((resolve) => {
    const s = net.connect(`\\\\.\\pipe\\${path.basename(ROOT)}-${pid}`);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => { resolve(false); });
  });
  const living = async () => { const on = await Promise.all(pids().map(alive)); return pids().filter((_, i) => on[i]); };
  const flag = (f, on) => { if (on) fs.writeFileSync(path.join(ROOT, f), ''); else fs.rmSync(path.join(ROOT, f), { force: true }); };
  const w = {
    ROOT, DATA, base, port, env, health, pids, alive, living, flag, proc: null, exited: Promise.resolve(), out: '',
    check: (ok, label, extra) => { t.check(ok, `${name}: ${label}`, extra); },
    /** Avvia e aspetta che risponda. */
    async start() {
      w.launch();
      return (await until('server acceso', () => { if (w.proc.exitCode !== null) throw new Error(`uscito con ${w.proc.exitCode}: ${w.out}`); return health(); })).instance;
    },
    launch() {
      w.out = '';
      w.proc = spawn(process.execPath, [file, ...args], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      for (const s of [w.proc.stdout, w.proc.stderr]) s.on('data', (d) => { w.out += d; });
      w.exited = new Promise((resolve) => { w.proc.once('exit', (code) => { resolve(code); }); });
    },
    /** Un altro comando sugli stessi dati. */
    run(script2, ...more) {
      const p = spawn(process.execPath, [path.join(APP, 'scripts', script2), ...more], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
      return new Promise((resolve) => { p.once('close', (code) => { resolve({ code, out }); }); });
    },
    /** Il server nuovo dopo `old`. */
    renewed: (old) => until('server nuovo', async () => { const h = await health(); return h && h.instance !== old && h.instance; }),
    /** Riavvio fermo a metà: il server di prima è uscito, quello nuovo è partito ma non ha ancora fatto niente. */
    async halfway(admin) {
      const n = pids().length;
      const before = pids().at(-1);
      flag('FERMO', true);
      const r = await admin.call('POST', '/api/system/restart');
      if (r.status !== 200) throw new Error(`riavvio rifiutato: ${r.status} ${JSON.stringify(r.body)}`);
      await until('riavvio a metà', async () => pids().length === n + 1 && !(await alive(before)));
    },
    /** Uscito chi tiene acceso il server: codice, e nessun server rimasto o ripartito. */
    async stopped(count) {
      const code = await Promise.race([w.exited, new Promise((r) => { setTimeout(() => { r('ancora acceso'); }, 120_000).unref(); })]);
      await pause(1500);
      const left = { avviati: pids().length - count, accesi: await living(), risponde: Boolean(await health()) };
      return { code, clean: !left.avviati && !left.accesi.length && !left.risponde, ...left };
    },
    log: () => fs.readdirSync(path.join(DATA, 'logs')).map((f) => fs.readFileSync(path.join(DATA, 'logs', f), 'utf8')).join(''),
    async cleanup() {
      flag('FERMO', false);
      if (w.proc && w.proc.exitCode === null) spawnSync('taskkill', ['/pid', String(w.proc.pid), '/T', '/F'], { stdio: 'ignore' });
      for (const p of await living()) spawnSync('taskkill', ['/pid', String(p), '/T', '/F'], { stdio: 'ignore' });
      await removeData(ROOT);
    }
  };
  return w;
}

/** Richiesta lasciata a metà, finché non si manda il resto: il server la aspetta prima di chiudersi. */
async function halfRequest(w, head, rest = '') {
  const s = net.connect(w.port, '127.0.0.1');
  let got = '';
  s.on('error', () => undefined);
  s.on('data', (d) => { got += d; });
  const ended = new Promise((resolve) => { s.once('close', () => { resolve(got); }); });
  await new Promise((resolve) => { s.write(head, resolve); });
  await pause(300);
  return { finish: () => { s.write(rest); return ended; }, drop: () => { s.destroy(); } };
}
const HALF_LOGIN = 'POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 34\r\n\r\n{"login":"nessuno",';
const REST_LOGIN = '"password":"x"}';

/** Ciò che vale con tutti e due gli avvii. `closeIt` chiede la chiusura come si fa di solito; `second` è un secondo avvio. */
async function common(w, { closeIt, second }) {
  const { check } = w;
  // Uno che esce chiedendo il riavvio senza aver mai funzionato: non si riprova
  w.flag('ESCI', true);
  w.launch();
  let end = await w.stopped(1);
  check(end.code === 75 && end.clean, 'un server che non arriva a rispondere non si riaccende', JSON.stringify(end));
  w.flag('ESCI', false);

  let old = await w.start();
  const A = await adminSession(w.base, 'Riavvio/1.0');
  await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'PROVA RIAVVIO' });

  // Riavvio con una richiesta in corso: risposta subito, richiesta finita, processo nuovo, stessi dati, stessa sessione
  const half = await halfRequest(w, HALF_LOGIN, REST_LOGIN);
  const pid = w.pids().at(-1);
  const asked = await A.call('POST', '/api/system/restart');
  check(asked.status === 200 && asked.body.instance === old && await w.alive(pid), 'riavvio accettato: risponde prima di chiudersi', JSON.stringify(asked.body));
  await pause(500);
  const answer = await half.finish();
  check(answer.startsWith('HTTP/1.1 401 '), 'la richiesta in corso finisce', answer.slice(0, 60));
  let now = await w.renewed(old);
  check(w.pids().at(-1) !== pid && !(await w.alive(pid)) && w.proc.exitCode === null, 'il server è un processo nuovo, quello di prima è uscito');
  const me = await A.call('GET', '/api/auth/me');
  const found = await A.call('GET', '/api/clients');
  check(me.status === 200 && JSON.stringify(found.body).includes('PROVA RIAVVIO'), 'stessa sessione e stessi dati', me.status);
  const audit = (await A.call('GET', '/api/audit?q=restart')).body.rows;
  check(audit.length === 1 && audit[0].status === 200 && audit[0].userName === 'Amministratore', 'il riavvio è nel registro delle attività', JSON.stringify(audit));
  check(/Riavvio chiesto/.test(w.log()) && /Riavvio chiesto/.test(w.out) && /Wattly (riparte|is restarting)/.test(w.out), 'il riavvio è nel registro del server e nella finestra');

  // Ancora, subito dopo
  old = now;
  await A.call('POST', '/api/system/restart');
  now = await w.renewed(old);
  check((await A.call('GET', '/api/auth/me')).status === 200, 'due riavvii di seguito');

  // Un secondo avvio mentre il server riparte e la porta è libera
  let count = w.pids().length + 1;
  await w.halfway(A);
  await second(now);
  check(w.pids().length === count && w.proc.exitCode === null, 'secondo avvio a metà riavvio: resta un solo server', String(w.pids().length - count));

  // Chiusura chiesta mentre il server riparte
  count = w.pids().length + 1;
  await w.halfway(A);
  const closing = closeIt();
  await pause(1000);
  w.flag('FERMO', false);
  end = await w.stopped(count);
  const asker = await closing;
  check(end.code === 0 && end.clean && (asker?.code ?? 0) === 0, 'chiusura chiesta mentre riparte: si chiude e non resta niente', JSON.stringify([end, asker]));

  // Chiusura chiesta mentre il server di prima sta ancora finendo
  await w.start();
  count = w.pids().length;
  const pending = await halfRequest(w, HALF_LOGIN);
  await A.call('POST', '/api/system/restart');
  await pause(300);
  await closeIt();
  pending.drop();
  end = await w.stopped(count);
  check(end.code === 0 && end.clean, 'chiusura chiesta mentre si chiude per ripartire: non riparte', JSON.stringify(end));

  // Porta presa da un altro programma mentre il server riparte
  await w.start();
  count = w.pids().length + 1;
  await w.halfway(A);
  const other = net.createServer((s) => { s.destroy(); });
  await new Promise((resolve, reject) => { other.once('error', reject); other.listen(w.port, '127.0.0.1', resolve); });
  w.flag('FERMO', false);
  end = await w.stopped(count);
  await new Promise((resolve) => { other.close(resolve); });
  check(end.code === 1 && end.clean && /EADDRINUSE/.test(w.out), 'il server nuovo non riesce a partire: ci si ferma e lo si dice, una volta sola', `${JSON.stringify(end)} ${w.out.slice(-300)}`);
  const said = w.out;

  // Un'uscita che non è un riavvio
  await w.start();
  count = w.pids().length;
  process.kill(w.pids().at(-1));
  end = await w.stopped(count);
  check(end.code === 1 && end.clean, 'server terminato di colpo: non si riaccende', JSON.stringify(end));

  // Terminato chi tiene acceso il server
  await w.start();
  count = w.pids().length;
  w.proc.kill('SIGKILL');
  await until('server chiuso', async () => !(await w.living()).length, 60).catch(() => undefined);
  end = await w.stopped(count);
  check(end.clean, 'terminato chi lo tiene acceso: il server non resta acceso da solo');
  return said;
}

async function sources() {
  const w = setup('sorgenti', 3426, 'avvia-server.mjs');
  const { check } = w;
  try {
    await common(w, {
      closeIt: () => { w.proc.send('SIGHUP'); },
      second: async () => {
        const again = await w.run('avvia-server.mjs');
        check(again.code === 1 && /già acceso|already running/.test(again.out), 'secondo avvio a metà riavvio: dice che è già acceso', `${again.code} ${again.out}`);
        const build = await w.run('prima-di-compilare.mjs');
        check(build.code === 1 && build.out.includes('Wattly è già acceso'), 'a metà riavvio non si compila', `${build.code} ${build.out}`);
        w.flag('FERMO', false);
        await until('server acceso', w.health);
      }
    });
    // La X della finestra: una richiesta lasciata a metà si aspetta 2 secondi, non 10. Il tempo è quello scritto dal programma nel registro.
    // La richiesta finita in corsa, nel primo riavvio, dura almeno mezzo secondo
    const waits = [...w.log().matchAll(/\[Wattly\] Chiuso \(richieste (\d+) ms/g)].map((m) => Number(m[1]));
    check(Math.max(...waits) >= 500 && Math.max(...waits) < 6000, 'chiusura con la X durante un riavvio: non aspetta le richieste oltre il tempo che Windows concede', waits.join());
    await w.start();
    w.proc.send('SIGINT');
    const end = await w.stopped(w.pids().length);
    check(end.code === 0 && end.clean, 'Ctrl+C: chiusura ordinata', JSON.stringify(end));

    // Chi può e quando
    let now = await w.start();
    const A = session(w.base, 'Riavvio/1.0');
    await A.login('admin', 'AdminProva2027');
    const permissions = (await A.call('GET', '/api/roles')).body.permissions.map((p) => p.key);
    const role = await A.call('POST', '/api/roles', { name: 'Tutto tranne il ruolo', permissions });
    const delegated = role.body.role?.id ?? (await A.call('GET', '/api/roles')).body.roles.find((r) => r.name === 'Tutto tranne il ruolo').id;
    const statuses = [(await session(w.base).call('POST', '/api/system/restart')).status];
    for (const [username, id] of [['agente', await roleId(A, 'agent')], ['delegato', delegated]]) {
      await A.call('POST', '/api/users', { username, fullName: `Prova ${username}`, password: PASSWORD, roleId: id });
      const u = session(w.base, 'Riavvio/1.0');
      await u.login(username, PASSWORD, 'AgenteProva2028');
      statuses.push((await u.call('POST', '/api/system/restart')).status);
    }
    check(statuses.join() === '401,403,403' && permissions.length > 5 && (await w.health()).instance === now, 'senza accesso, agente e delegato con tutti i permessi: rifiutati, il server resta acceso', statuses.join());

    // Un modulo acceso dalle Impostazioni parte con il riavvio
    const dir = path.join(w.DATA, 'moduli', 'lettore');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'modulo.json'), JSON.stringify({ id: 'lettore', name: 'Lettore', version: '1.0.0', wattly: '1.0.0' }));
    fs.writeFileSync(path.join(dir, 'index.js'), `import fs from 'node:fs';
export default { portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true }), startSync() {}, getJob: () => (fs.existsSync(${JSON.stringify(path.join(w.ROOT, 'LEGGE'))}) ? { status: 'running', log: [], result: { errors: [] } } : undefined),
  importContractsFile: async () => { while (fs.existsSync(${JSON.stringify(path.join(w.ROOT, 'IMPORTA'))})) await new Promise((r) => { setTimeout(r, 30); }); return {}; } } };`);
    await A.call('PUT', '/api/modules/lettore', { enabled: true });
    await A.call('POST', '/api/system/restart');
    now = await w.renewed(now);
    const module = (await A.call('GET', '/api/modules')).body.modules[0];
    check(module.active && !module.reason, 'un modulo acceso funziona dopo il riavvio', JSON.stringify(module));
    await A.call('POST', '/api/system/restart');
    now = await w.renewed(now);
    check((await A.call('GET', '/api/modules')).body.modules[0].active, 'il riavvio poco dopo l\'accensione non dà la colpa al modulo');

    // Lavori lunghi: si rifiuta e si dice quale
    const portal = addDataPortal(w.DATA, { name: 'Portale Lento' });
    const db = new DatabaseSync(path.join(w.DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, auto_sync, created_at, updated_at) VALUES (1, ?, 'x', 0, 'x', 'x')").run(portal);
    db.close();
    w.flag('LEGGE', true);
    let refused = await A.call('POST', '/api/system/restart');
    check(refused.status === 409 && refused.body.error.includes('«Portale Lento»'), 'lettura di un portale in corso: rifiutato', JSON.stringify(refused.body));
    w.flag('LEGGE', false);
    const form = new FormData();
    form.append('portalId', String(portal));
    form.append('file', new Blob(['x']), 'pratiche.xlsx');
    w.flag('IMPORTA', true);
    const importing = A.call('POST', '/api/io/import/portal-export', form);
    await pause(700);
    refused = await A.call('POST', '/api/system/restart');
    check(refused.status === 409 && refused.body.error.includes('importazione'), 'importazione in corso: rifiutato', JSON.stringify(refused.body));
    const english = await A.call('POST', '/api/system/restart', undefined, { 'X-Wattly-Lang': 'en' });
    check(english.status === 409 && english.body.error.startsWith('An import'), 'il motivo arriva anche in inglese', JSON.stringify(english.body));

    // Da una pagina di un altro programma dello stesso PC: il cookie arriva lo stesso, e il browser dice da dove parte
    const from = async (headers, url = '/api/system/restart') => (await A.call('POST', url, undefined, headers)).status;
    const elsewhere = [{ 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site', Origin: w.base }, { 'Sec-Fetch-Site': 'none' }, { Origin: 'http://127.0.0.1:8080' }, { Origin: 'null' }];
    const others = [await from({ Origin: 'http://127.0.0.1:8080' }, '/api/system/restore/seen')];
    for (const h of elsewhere) others.push(await from(h));
    check(others.every((x) => x === 403), 'riavvio ed esito letto chiesti da un\'altra pagina: rifiutati', others.join());
    // 409 = arrivati fino all'importazione in corso
    const own = [await from({ Origin: w.base }, '/api/system/restore/seen')];
    for (const h of [{ 'Sec-Fetch-Site': 'same-origin', Origin: w.base }, { Origin: w.base }, { Origin: 'https://wattly.example.com', 'X-Forwarded-Host': 'wattly.example.com' }]) own.push(await from(h));
    check(own.join() === '200,409,409,409', 'dalla pagina di Wattly, anche senza HTTPS o dietro un proxy: accettati', own.join());
    w.flag('IMPORTA', false);
    check((await importing).status === 200, 'l\'importazione finisce');

    // Un file che sta ancora arrivando non è un lavoro da non interrompere
    const upload = await halfRequest(w, `POST /api/io/import/table HTTP/1.1\r\nHost: x\r\nUser-Agent: Riavvio/1.0\r\nCookie: ${A.cookie}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 5000\r\n\r\n--x\r\n`);
    check((await w.health()).instance === now, 'rifiutato: il server resta quello di prima');
    refused = await A.call('POST', '/api/system/restart');
    check(refused.status === 200, 'file da importare non ancora arrivato: il riavvio si può fare', JSON.stringify(refused.body));
    upload.drop();
    check(Boolean(await w.renewed(now)), 'finito il lavoro lungo il riavvio funziona');
  } catch (e) {
    check(false, 'prova interrotta', `${e.message}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

async function installed() {
  const w = setup('installato', 3427, 'windows/avvia_installato.mjs', ['--senza-browser']);
  const { check } = w;
  try {
    // Nome del canale e messaggio della 1.4.0 pubblicata: la chiude l'installatore della versione nuova, e viceversa
    const pipe = `\\\\.\\pipe\\wattly-${crypto.createHash('sha256').update(w.DATA.toLowerCase()).digest('hex').slice(0, 24)}`;
    let heard = '';
    const published = net.createServer((s) => { s.on('error', () => undefined); s.once('data', (d) => { heard = String(d); s.destroy(); published.close(); }); });
    await new Promise((resolve) => { published.listen(pipe, resolve); });
    const closed = await w.run('windows/avvia_installato.mjs', '--chiudi');
    check(closed.code === 0 && heard === 'chiudi\n', 'si chiude anche una 1.4.0 accesa', `${closed.code} ${heard}`);

    const said = await common(w, {
      closeIt: () => w.run('windows/avvia_installato.mjs', '--chiudi'),
      second: async (old) => {
        const again = w.run('windows/avvia_installato.mjs', '--senza-browser');
        await pause(1500);
        w.flag('FERMO', false);
        const r = await again;
        check(r.code === 0 && /già acceso|already running/.test(r.out) && await w.renewed(old), 'secondo avvio a metà riavvio: trova il primo e aspetta che risponda', `${r.code} ${r.out}`);
      }
    });
    check(/Wattly (non è partito|did not start)/.test(said), 'il server nuovo non riesce a partire: la finestra di errore è quella di sempre');

    // `--chiudi` finisce solo quando il server è uscito davvero
    await w.start();
    const pid = w.pids().at(-1);
    const half = await halfRequest(w, HALF_LOGIN);
    const close = w.run('windows/avvia_installato.mjs', '--chiudi');
    await pause(1500);
    const waiting = await w.alive(pid);
    half.drop();
    const r = await close;
    check(waiting && r.code === 0 && !(await w.alive(pid)), 'il comando di chiusura finisce quando il server è uscito', JSON.stringify(r));
  } catch (e) {
    check(false, 'prova interrotta', `${e.message}\n${w.out.slice(-1500)}`);
  } finally { await w.cleanup(); }
}

/** Nessuno che lo riaccenda: né avviato a mano, né con un canale verso un programma che non si è presentato. */
async function alone() {
  const data = tempDataDir('wattly_riavvio_solo_');
  const srv = startOrderly(data, 3428, { WATTLY_NO_PRIVATE: '1' }, { compiled: true });
  try {
    await srv.ready();
    const A = await adminSession(srv.base);
    const before = (await (await fetch(`${srv.base}/api/health`)).json()).instance;
    const r = await A.call('POST', '/api/system/restart');
    await pause(1000);
    const after = (await (await fetch(`${srv.base}/api/health`)).json()).instance;
    t.check(r.status === 409 && /nessuno lo riaccenderebbe/.test(r.body.error) && before && before === after, 'server avviato a mano: il riavvio è rifiutato e il server resta acceso', JSON.stringify(r.body));
  } catch (e) {
    t.check(false, 'server avviato a mano: prova interrotta', e.message);
  } finally { await srv.kill(); await removeData(data); }
}

/** Il node.exe del programma si rovina mentre Wattly è acceso (antivirus, disco): al riavvio non si può avviare niente, e va detto. */
async function damaged() {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_riavvio_rovinato_'));
  const node = path.join(ROOT, 'node.exe');
  const entry = path.join(ROOT, 'server.mjs');
  const keeper = path.join(ROOT, 'tiene.mjs');
  fs.copyFileSync(process.execPath, node);
  fs.writeFileSync(entry, "process.on('message', (m) => { if (m.wattly === 'restart') process.exit(75); }); process.send({ wattly: 'listening' });");
  fs.writeFileSync(keeper, `import fs from 'node:fs';
import { keepServerOn } from ${JSON.stringify(pathToFileURL(path.join(APP, 'scripts', 'tieni-acceso.mjs')).href)};
const server = await keepServerOn({ entry: ${JSON.stringify(entry)}, execPath: ${JSON.stringify(node)}, onListening: () => {
  fs.renameSync(${JSON.stringify(node)}, ${JSON.stringify(`${node}.prima`)});
  fs.writeFileSync(${JSON.stringify(node)}, 'rovinato');
  void server.restart();
} });
console.log(JSON.stringify(await server.finished));`);
  try {
    const p = spawn(process.execPath, [keeper], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    const limit = setTimeout(() => { p.kill(); }, 60_000);
    await new Promise((r) => { p.once('close', r); });
    clearTimeout(limit);
    t.check(/"code":1,"reason":"Windows (non riesce ad avviare|cannot start)/.test(out), 'node.exe rovinato prima di un riavvio: finisce e dice perché', out.slice(-400));
  } finally { await removeData(ROOT); }
}

await Promise.all([sources(), installed(), alone(), damaged()]);
console.log(t.ok ? 'RIAVVIO E2E: TUTTO OK' : 'RIAVVIO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
