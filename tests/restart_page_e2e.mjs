// «Riavvia Wattly» nella pagina: conferma, avviso a tutto schermo e ricarica con il server nuovo; un collega con una scheda non salvata
// non perde niente. Serve il programma compilato (npm run build). I processi si provano in restart_e2e.mjs.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openBrowser } from './browser.mjs';
import { adminSession, APP, checker, removeData, roleId, serverTempEnv, session, tempDataDir } from './helpers.mjs';

const t = checker();
const { check } = t;
const PORT = 3429;
const base = `http://127.0.0.1:${PORT}`;
const data = tempDataDir('wattly_riavvio_pagina_');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const hold = path.join(data, 'FERMO');
// Finché c'è il file, il server nuovo non parte: si ha il tempo di guardare le pagine
const spy = path.join(data, 'spia.mjs');
fs.writeFileSync(spy, `import fs from 'node:fs';
if (process.argv[1]?.endsWith('index.js')) while (fs.existsSync(${JSON.stringify(hold)})) await new Promise((r) => { setTimeout(r, 30); });`);
const proc = spawn(process.execPath, [path.join(APP, 'scripts', 'avvia-server.mjs')], {
  env: { ...process.env, APP_DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', WATTLY_NO_PRIVATE: '1', NODE_OPTIONS: `--import=${pathToFileURL(spy).href}`, ...serverTempEnv(data) },
  stdio: ['ignore', 'pipe', 'pipe']
});
let out = '';
for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { out += d; });
const instance = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }).then(async (r) => (await r.json()).instance, () => null);
const until = async (what, fn) => {
  for (const end = Date.now() + 120_000; Date.now() < end; await pause(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in 120 s: ${what}\n${out.slice(-1500)}`);
};
const SLOW = 120_000;
const NOTICE = "(document.querySelector('dialog[open][role=\"alertdialog\"]')?.innerText || '')";
const STRIP = 'quello che hai scritto resta qui';

let browser;
try {
  await until('server acceso', instance);
  const A = await adminSession(base, 'Riavvio/1.0');
  await A.call('POST', '/api/users', { username: 'agente', fullName: 'PROVA AGENTE', password: 'AgenteProva2027', roleId: await roleId(A, 'agent') });
  const G = session(base, 'Riavvio/1.0');
  await G.login('agente', 'AgenteProva2027', 'AgenteProva2028');
  const client = (await G.call('POST', '/api/clients', { clientType: 'PRIVATE', nome: 'Ada', cognome: 'Collaudo', cellulare: '3331234567' })).body;
  const id = client.client?.id ?? client.id;

  browser = await openBrowser();
  const admin = await browser.newPage();
  await admin.signIn(base, 'admin', 'AdminProva2027');
  const agent = await browser.newPage();
  await agent.signIn(base, 'agente', 'AgenteProva2028');

  await agent.goto(`${base}/impostazioni/informazioni`);
  await agent.see('Codice sorgente su GitHub');
  check(!(await agent.eval("!!__t.button('Riavvia Wattly')")), 'un agente non vede il pulsante');

  // Il collega sta scrivendo
  await agent.goto(`${base}/clienti/${id}`);
  await agent.fill('Cellulare', '3337654321');
  await agent.eval('window.stessaPagina = true');
  // Con dati mancanti chiede conferma, ma non due volte per gli stessi
  const save = async () => {
    await agent.click('button', 'Salva');
    await pause(500);
    if (await agent.eval("!!__t.button('Salva comunque')")) await agent.click('button', 'Salva comunque');
  };
  const written = () => agent.eval("(window.stessaPagina === true) + ' ' + __t.field('Cellulare')?.value");

  // Annulla non riavvia; su telefono il pulsante e l'avviso stanno nello schermo
  await admin.size(390, 800);
  await admin.goto(`${base}/impostazioni/informazioni`);
  const old = await instance();
  await admin.eval('window.stessaPagina = true');
  await admin.click('button', 'Riavvia Wattly');
  await admin.see('perdono la connessione per qualche secondo');
  await admin.click('button', 'Annulla');
  await pause(1500);
  check(await instance() === old, 'con Annulla non si riavvia');

  // Riavvio, con il server nuovo tenuto fermo
  fs.writeFileSync(hold, '');
  await admin.click('button', 'Riavvia Wattly');
  await admin.click('button', 'Riavvia');
  await admin.until(`${NOTICE}.includes('Wattly si sta riavviando')`, 'avviso di riavvio', SLOW);
  const [w, h, sideways] = await admin.eval("(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return [r.width / innerWidth, r.height / innerHeight, document.documentElement.scrollWidth > innerWidth]; })()");
  check(w > 0.98 && h > 0.98 && !sideways, 'avviso a tutto schermo a 390 px', JSON.stringify([w, h, sideways]));
  await admin.press('Escape');
  await until('server spento', async () => !(await instance()));
  await pause(2500);
  check(await admin.eval(`window.stessaPagina === true && ${NOTICE}.includes('Wattly si sta riavviando')`), 'l\'avviso resta, anche con Esc, e la pagina non si ricarica finché non c\'è il server nuovo');

  // Il collega salva mentre il server è spento
  await save();
  await agent.see('Riprova tra qualche secondo');
  await agent.see(STRIP);
  check(await written() === 'true 3337654321', 'collega: il salvataggio non riesce, lo si dice e quello che ha scritto resta', await written());
  check(!(await agent.eval("__t.text().includes('Failed to fetch')")), 'collega: nessun messaggio tecnico');

  // Passato il tempo si dice che cosa fare; l'orologio della pagina va avanti da solo
  await admin.eval('(() => { const real = Date.now; Date.now = () => real() + 130000; })()');
  await admin.until(`${NOTICE}.includes('non è ancora ripartito') && ${NOTICE}.includes('Vai al PC')`, 'che cosa fare se non riparte', SLOW);
  check(await admin.eval('window.stessaPagina'), 'passato il tempo massimo: che cosa fare, e la pagina aspetta ancora');

  fs.rmSync(hold);
  await admin.until("window.stessaPagina === undefined && __t.text().includes('Codice sorgente su GitHub')", 'pagina ricaricata', SLOW);
  const now = await instance();
  check(now && now !== old && await admin.eval(`!document.querySelector('dialog[open]') && !!__t.button('Riavvia Wattly')`), 'arrivato il server nuovo la pagina si ricarica, senza rientrare');

  await agent.until(`!__t.text().includes(${JSON.stringify(STRIP)})`, 'avviso del collega sparito', SLOW);
  check(await written() === 'true 3337654321', 'collega: la pagina non si ricarica e il testo è ancora lì', await written());
  await save();
  await until('scheda salvata', async () => JSON.stringify((await G.call('GET', `/api/clients/${id}`)).body).includes('3337654321'));
  check(true, 'collega: ora salva, con la sessione di prima');

  // Di nuovo senza fermare niente: il caso di tutti i giorni
  await admin.eval('window.stessaPagina = true');
  await admin.click('button', 'Riavvia Wattly');
  await admin.click('button', 'Riavvia');
  await admin.until("window.stessaPagina === undefined && __t.text().includes('Codice sorgente su GitHub')", 'seconda ricarica', SLOW);
  check(await instance() !== now, 'riavvio di tutti i giorni: server nuovo e pagina ricaricata');

  // Rifiuto: il motivo, e la pagina resta com'è
  const answer = (status, body) => admin.eval(`window.vero ??= window.fetch; window.fetch = (u, o) => (String(u).endsWith('/system/restart') ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status}, headers: { 'Content-Type': 'application/json' } })) : window.vero(u, o)); true`);
  await answer(409, { error: 'Lavoro in corso di prova' });
  await admin.click('button', 'Riavvia Wattly');
  await admin.click('button', 'Riavvia');
  await admin.see('Lavoro in corso di prova');
  check(await admin.eval("!document.querySelector('dialog[open]')"), 'riavvio rifiutato: si legge il motivo, nessun avviso a tutto schermo');

  // Accettato, ma risponde ancora il server che si sta chiudendo: non basta che risponda qualcuno
  await admin.eval('window.stessaPagina = true');
  await answer(200, { instance: await instance() });
  await admin.click('button', 'Riavvia Wattly');
  await admin.click('button', 'Riavvia');
  await admin.see('Wattly si sta riavviando');
  await pause(3000);
  check(await admin.eval(`window.stessaPagina === true && ${NOTICE} !== ''`), 'risponde ancora il server di prima: la pagina aspetta quello nuovo');
  check(admin.errors.length === 0 && agent.errors.length === 0, 'nessun errore JavaScript', JSON.stringify([admin.errors, agent.errors]));
} catch (e) {
  check(false, 'prova interrotta', e.message);
} finally {
  await browser?.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else proc.kill();
  await removeData(data);
}
console.log(t.ok ? 'PAGINA RIAVVIO E2E: TUTTO OK' : 'PAGINA RIAVVIO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
