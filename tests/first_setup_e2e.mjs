// Prima password dell'amministratore su un'installazione nuova: nessuna password conosciuta, si sceglie una volta sola e solo dal PC
// dove gira Wattly; ripristino di copie vecchie e nuove su un'installazione ancora da preparare. Gli indirizzi di altri PC sono provati
// in server/test/this-pc.test.ts. Dati inventati in una cartella temporanea.  Uso:  node tests/first_setup_e2e.mjs
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP, checker, removeData, session, startServer } from './helpers.mjs';

process.removeAllListeners('warning');
const PORT = 3445;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_prima_password_'));
const PROGRAM = path.join(ROOT, 'progetto'); // lo script di ripristino lavora sulla cartella data accanto
const DATA = path.join(PROGRAM, 'data');
const COPIES = path.join(ROOT, 'copie');
const c = checker();
const { check } = c;
const URL_SETUP = '/api/auth/setup';
const PASSWORD = 'SceltaQui2027';

/** Stesso formato del server (sale:scrypt). */
const hashOf = (p) => { const salt = crypto.randomBytes(16).toString('hex'); return `${salt}:${crypto.scryptSync(p, salt, 64).toString('hex')}`; };
const inDb = (file, fn) => { const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout = 5000;'); try { return fn(db); } finally { db.close(); } };
const DB = path.join(DATA, 'wattly.db');
const stored = () => inDb(DB, (db) => db.prepare("SELECT password_hash AS h FROM users WHERE username = 'admin'").get().h);

/** Richiesta con intestazioni scelte, anche quelle che un browser non lascia cambiare. `address` è l'indirizzo di questo PC a cui collegarsi. */
const ask = (method, url, body, headers = {}, address = '127.0.0.1') => new Promise((resolve, reject) => {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const r = http.request({ host: address, port: PORT, method, path: url, agent: false, headers: { ...(text ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {}), ...headers } }, (res) => {
    const out = [];
    res.on('data', (d) => out.push(d));
    res.on('end', () => { const t = Buffer.concat(out).toString('utf8'); let json = null; try { json = JSON.parse(t); } catch { /* non JSON */ } resolve({ status: res.statusCode, body: json, text: t, headers: res.headers }); });
  });
  r.on('error', reject);
  r.end(text);
});
const setup = (password, headers, address) => ask('POST', URL_SETUP, { password, confirm: password }, headers, address);
const info = async (headers, address) => (await ask('GET', '/api/auth/public-info', undefined, headers, address)).body;
const enter = async (password) => (await ask('POST', '/api/auth/login', { login: 'admin', password })).status;

let srv;
const start = async (env = {}) => { srv = startServer(DATA, PORT, { HOST: '::', ...env }); await srv.ready(); };
const stop = async () => { const gone = new Promise((r) => { srv.proc.once('exit', r); }); srv.stop(); await gone; };

try {
  fs.mkdirSync(DATA, { recursive: true });
  await start();

  // Nessuna password conosciuta
  const known = [];
  for (const p of ['admin', 'da-impostare', 'password', 'wattly']) known.push(await enter(p));
  check(known.join() === '401,401,401,401' && !stored().includes(':'), 'installazione nuova: nessuna password entra, nel database non ce n\'è una', known.join());
  const pendingInfo = await info();
  check(JSON.stringify(pendingInfo.setup) === '{"allowed":true}' && Object.keys(pendingInfo).sort().join() === 'logoVersion,mapsEnabled,orgName,orgSubtitle,setup', 'dati pubblici: dicono solo che manca la password e se qui si può scegliere', JSON.stringify(pendingInfo));
  check((await ask('GET', '/api/clients')).status === 401 && (await ask('GET', URL_SETUP)).status === 404, 'finché manca la password il resto è chiuso');

  // Questo PC con ogni suo indirizzo, anche da IPv6
  const cards = Object.values(os.networkInterfaces()).flatMap((l) => l ?? []);
  const mine = cards.map((a) => (/^fe80/i.test(a.address) ? `${a.address}%${a.scopeid}` : a.address));
  const notMine = [];
  for (const a of mine) {
    // Il nome del PC come lo scrive il browser: un indirizzo fe80 non si può scrivere
    const answer = await info({ Host: a.includes('%') ? `${os.hostname()}:${PORT}` : `${a.includes(':') ? `[${a}]` : a}:${PORT}` }, a).catch((e) => ({ setup: e.message }));
    if (!answer.setup?.allowed) notMine.push(`${a} ${JSON.stringify(answer.setup)}`);
  }
  check(mine.length > 1 && notMine.length === 0, 'da questo PC si può con ogni suo indirizzo', notMine.join('; '));

  // Da un altro sito, da un altro nome, attraverso un proxy
  const here = `127.0.0.1:${PORT}`;
  const REFUSED = {
    'X-Forwarded-For': { 'X-Forwarded-For': '127.0.0.1' }, 'X-Forwarded-For di un altro PC': { 'X-Forwarded-For': '192.0.2.7' }, 'X-Forwarded-Host': { 'X-Forwarded-Host': 'localhost' },
    Forwarded: { Forwarded: 'for=127.0.0.1' }, 'X-Real-IP': { 'X-Real-IP': '127.0.0.1' }, Via: { Via: '1.1 proxy' }, 'CF-Connecting-IP': { 'CF-Connecting-IP': '127.0.0.1' },
    'Host di un sito che punta qui': { Host: `sito.example.com:${PORT}` }, 'Host e Origin dello stesso sito che punta qui': { Host: `sito.example.com:${PORT}`, Origin: `http://sito.example.com:${PORT}` },
    'Host di un altro PC': { Host: `192.0.2.7:${PORT}` }, 'Host con utente': { Host: `x@${here}` },
    'Origin di un altro sito': { Origin: 'http://sito.example.com' }, 'Origin nulla': { Origin: 'null' }, 'Origin di un altro programma su questo PC': { Origin: 'http://127.0.0.1:5000' },
    'Origin con un altro protocollo': { Origin: `https://${here}` }, 'Sec-Fetch-Site di un altro sito': { 'Sec-Fetch-Site': 'cross-site' }
  };
  const passed = [];
  for (const [name, headers] of Object.entries(REFUSED)) {
    const r = await setup(PASSWORD, headers);
    if (r.status !== 403 || r.headers['set-cookie']) passed.push(`${name}: ${r.status}`);
    if ((await info(headers)).setup?.allowed) passed.push(`${name}: allowed`);
  }
  check(passed.length === 0 && !stored().includes(':'), `${Object.keys(REFUSED).length} richieste da altri siti, altri nomi e proxy: rifiutate`, passed.join('; '));
  const text = JSON.stringify({ password: PASSWORD, confirm: PASSWORD });
  const old = await new Promise((resolve, reject) => {
    const s = net.connect(PORT, '127.0.0.1', () => s.end(`POST ${URL_SETUP} HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\n\r\n${text}`));
    let t = ''; s.on('data', (d) => { t += d; }); s.on('end', () => resolve(t.split('\r\n')[0])); s.on('error', reject);
  });
  check(/ 403 /.test(old) && !stored().includes(':'), 'richiesta senza Host: rifiutata', old);
  const types = [];
  for (const [type, body] of [['text/plain', JSON.stringify({ password: PASSWORD, confirm: PASSWORD })], ['application/x-www-form-urlencoded', `password=${PASSWORD}&confirm=${PASSWORD}`], ['multipart/form-data; boundary=x', '--x--']]) types.push((await ask('POST', URL_SETUP, body, { 'Content-Type': type })).status);
  check(types.join() === '400,400,400' && !stored().includes(':'), 'solo JSON: un modulo di un\'altra pagina non lo può mandare', types.join());
  const preflight = await ask('OPTIONS', URL_SETUP, undefined, { Origin: 'http://sito.example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' });
  check(!Object.keys(preflight.headers).some((h) => h.startsWith('access-control-')), 'nessun permesso agli altri siti');

  // Password scritta male
  const wrong = [];
  for (const body of [{}, { password: 'corta', confirm: 'corta' }, { password: 'admin', confirm: 'admin' }, { password: 12345678, confirm: 12345678 }, { password: ['SceltaQui2027'], confirm: ['SceltaQui2027'] }, { password: PASSWORD }, { password: PASSWORD, confirm: 'SceltaQui2028' }]) {
    const r = await ask('POST', URL_SETUP, body);
    wrong.push(`${r.status} ${r.body.field}`);
  }
  check(wrong.join() === '400 password,400 password,400 password,400 password,400 password,400 confirm,400 confirm' && !stored().includes(':'), 'password corta o ripetizione diversa: rifiutate, e resta da scegliere', wrong.join());

  // Tentativi di accesso fatti prima (anche da altri): non bloccano chi sceglie la password
  for (let i = 0; i < 3; i++) await enter('tentativo');
  check(await enter('tentativo') === 429, 'troppi tentativi di accesso: bloccati anche senza una password');

  // Più richieste insieme, una dall'indirizzo di rete: ne vale una sola
  const lan = cards.find((a) => !a.internal && a.family === 'IPv4')?.address ?? '127.0.0.1';
  const tries = ['Contesa2027-a', 'Contesa2027-b', 'Contesa2027-c', 'Contesa2027-d'];
  const race = await Promise.all(tries.map((p, i) => setup(p, {}, i % 2 ? lan : '127.0.0.1')));
  const won = race.findIndex((r) => r.status === 200);
  check(race.filter((r) => r.status === 200).length === 1 && race.filter((r) => r.status === 404 && !r.headers['set-cookie']).length === 3, 'quattro richieste insieme: ne vale una sola', race.map((r) => r.status).join());
  const user = race[won].body.user;
  const cookie = race[won].headers['set-cookie'][0];
  check(user.username === 'admin' && user.mustChangePassword === false && /HttpOnly/.test(cookie) && /SameSite=Lax/.test(cookie) && (await ask('GET', '/api/clients', undefined, { Cookie: cookie.split(';')[0] })).status === 200, 'chi sceglie la password è già entrato', JSON.stringify(user));
  const doors = [];
  for (const p of [...tries, 'admin', 'da-impostare']) if (await enter(p) === 200) doors.push(p);
  check(doors.join() === tries[won], 'entra solo la password scelta', doors.join());

  // Da qui in poi l'indirizzo non esiste, per nessuno
  const missing = await ask('POST', '/api/auth/inesistente', { password: PASSWORD, confirm: PASSWORD });
  const later = [await setup(PASSWORD), await setup(PASSWORD, { 'X-Forwarded-For': '192.0.2.7' }), await ask('POST', URL_SETUP, {}), await ask('POST', URL_SETUP, 'x', { 'Content-Type': 'text/plain' })];
  check(missing.status === 404 && later.every((r) => r.status === 404 && r.text === missing.text), 'dopo la scelta l\'indirizzo risponde come uno che non esiste', later.map((r) => `${r.status} ${r.text}`).join('; '));
  check((await info()).setup === null, 'dati pubblici: niente più da preparare');

  // La password non resta scritta da nessuna parte; il registro delle attività dice solo che è stata scelta
  const audit = inDb(DB, (db) => db.prepare('SELECT * FROM audit_log WHERE path = ?').all(URL_SETUP));
  check(audit.some((r) => r.status === 200 && r.user_name === 'admin') && audit.some((r) => r.status === 403 && !r.user_name), 'registro: scelta riuscita e tentativi rifiutati');
  await stop();
  const files = fs.readdirSync(DATA, { recursive: true }).map((f) => path.join(DATA, f)).filter((f) => fs.statSync(f).isFile());
  const leaked = files.filter((f) => { const b = fs.readFileSync(f); return [...tries, PASSWORD].some((p) => b.includes(p)); });
  check(files.length > 1 && leaked.length === 0, 'la password in chiaro non è in nessun file, registro compreso', leaked.join());
  await start();
  check((await setup(PASSWORD)).status === 404 && await enter(tries[won]) === 200, 'dopo il riavvio la scelta resta fatta');
  await stop();

  // Copie: una della versione 1.3.2 ancora con la password pubblicata, una con una password propria, una fatta prima di scegliere la password
  fs.mkdirSync(path.join(COPIES, 'db'), { recursive: true });
  const copy = (name, hash, must) => {
    const file = path.join(COPIES, 'db', name);
    inDb(DB, (db) => db.exec(`VACUUM INTO '${file}'`));
    inDb(file, (db) => { db.prepare("UPDATE users SET password_hash = ?, must_change_password = ? WHERE username = 'admin'").run(hash, must); db.exec('DELETE FROM sessions'); });
    return name;
  };
  const published = copy('wattly_2026-01-10_130000.db', hashOf('admin'), 0);
  const own = copy('wattly_2026-02-10_130000.db', hashOf('SuaPassword2026'), 0);
  const fresh = path.join(ROOT, 'nuova.db');
  fs.renameSync(DATA, path.join(ROOT, 'data_usata'));
  fs.mkdirSync(DATA);
  await start();
  check((await info()).setup?.allowed === true, 'installazione nuova da preparare, prima del ripristino');
  await stop();
  inDb(DB, (db) => db.exec(`VACUUM INTO '${fresh}'`));
  const unprepared = 'wattly_2026-03-10_130000.db';
  fs.copyFileSync(fresh, path.join(COPIES, 'db', unprepared));

  fs.mkdirSync(path.join(PROGRAM, 'scripts', 'windows'), { recursive: true });
  const script = path.join(PROGRAM, 'scripts', 'windows', 'ripristina_backup.ps1');
  fs.copyFileSync(path.join(APP, 'scripts', 'windows', 'ripristina_backup.ps1'), script);
  const restore = (name) => {
    if (process.platform !== 'win32') { fs.rmSync(DATA, { recursive: true }); fs.mkdirSync(DATA); fs.copyFileSync(path.join(COPIES, 'db', name), DB); return true; }
    const env = { ...process.env, PORT: String(PORT) };
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PSMODULEPATH') delete env[k]; // quello di PowerShell 7 confonde la 5.1
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Backup', COPIES, '-Copia', name], { env, input: 'SI\r\n', encoding: 'latin1', timeout: 90_000, windowsHide: true });
    if (r.status !== 0) console.log(r.stdout, r.stderr);
    return r.status === 0;
  };

  check(restore(published), 'ripristino di una copia vecchia su un\'installazione da preparare');
  await start();
  const A = session(srv.base, 'PrimaPassword/1.0');
  const l = await A.call('POST', '/api/auth/login', { login: 'admin', password: 'admin' });
  check((await info()).setup === null && (await setup(PASSWORD)).status === 404 && l.status === 200 && l.body.user.mustChangePassword === true && (await A.call('GET', '/api/clients')).body.code === 'PASSWORD_CHANGE_REQUIRED', 'copia ancora con la password pubblicata: si entra solo per cambiarla, come sempre');
  check((await A.call('POST', '/api/auth/change-password', { currentPassword: 'admin', newPassword: PASSWORD })).status === 200 && (await A.call('GET', '/api/clients')).status === 200, 'copia ancora con la password pubblicata: dopo il cambio si lavora');
  await stop();

  // Da qui con il server che si fida di un proxy: la prima password non segue comunque l'indirizzo dichiarato
  check(restore(unprepared), 'ripristino di una copia fatta prima di scegliere la password');
  await start({ TRUST_PROXY: 'true' });
  const pretend = await setup(PASSWORD, { 'X-Forwarded-For': '127.0.0.1', 'X-Forwarded-Host': 'localhost' });
  check(pretend.status === 403 && (await info()).setup?.allowed === true && await enter(PASSWORD) === 401, 'torna da preparare, solo da questo PC anche con TRUST_PROXY', String(pretend.status));
  await stop();

  check(restore(own), 'ripristino di una copia con una password propria su un\'installazione da preparare');
  await start();
  check((await info()).setup === null && (await setup(PASSWORD)).status === 404 && await enter('SuaPassword2026') === 200 && await enter('admin') === 401, 'copia con una password propria: vale quella, niente da scegliere');
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv?.stop();
  await removeData(ROOT, DATA);
}
console.log(c.ok ? 'PRIMA PASSWORD E2E: TUTTO OK' : 'PRIMA PASSWORD E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
