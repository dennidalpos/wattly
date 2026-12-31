// Lavori lunghi sul server: continuano cambiando pagina, ricaricando e chiudendo la finestra; ognuno vede solo i propri.
// Solo dati inventati e cartella temporanea. Uso: node tests/jobs_e2e.mjs
import http from 'node:http';
import { openBrowser } from './browser.mjs';
import { adminSession, checker, fakeBillImages, removeData, roleId, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const PASSWORD = 'AdminProva2027';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pause = 0, asked = 0, broken = false, hold = false;
const waiters = [];
const releaseMaps = () => { hold = false; while (waiters.length) waiters.shift()(); };
const maps = http.createServer((_req, res) => {
  const n = ++asked;
  const reply = () => {
    setTimeout(() => {
      if (broken) { res.statusCode = 503; res.end(); return; }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify([{ lat: '45.15', lon: '10.79', address: { house_number: '1', 'ISO3166-2-lvl6': 'IT-MN' } }]));
    }, pause);
  };
  if (hold && n >= 2) waiters.push(reply);
  else reply();
});
await new Promise((ok) => maps.listen(3471, '127.0.0.1', ok));
const DATA = tempDataDir('wattly_jobs_');
const srv = startServer(DATA, 3470, { WATTLY_GEOCODER_URL: 'http://127.0.0.1:3471/search' });
const c = checker();
const { check } = c;
let browser;
try {
  await srv.ready();
  const A = await adminSession(srv.base);
  await A.call('POST', '/api/users', { username: 'altro', password: 'Provvisoria1', fullName: 'ALTRO AGENTE', roleId: await roleId(A, 'agent') });
  const B = session(srv.base);
  await B.login('altro', 'Provvisoria1', PASSWORD);
  const { client } = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'ANNA' })).body;
  const N = 12;
  for (let i = 1; i <= N; i++) await A.call('POST', '/api/supply-points', { clientId: client.id, commodity: 'LUCE', via: `VIA INVENTATA ${'ABCDEFGHILMN'[i - 1]}`, civico: '1', cap: '46100', comune: 'MANTOVA', provincia: 'MN' });
  const toSearch = async () => (await A.call('GET', '/api/map/supplies')).body.places.filter((p) => p.state === 'da_cercare').length;
  check(await toSearch() === N, 'indirizzi inventati pronti', String(await toSearch()));

  const start = (who, body) => fetch(`${srv.base}/api/map/update`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Wattly-Job': '1', Cookie: who.cookie, 'User-Agent': 'E2E/1.0' } });
  const jobs = async (who = A) => (await who.call('GET', '/api/jobs')).body.jobs;
  const until = async (fn, what, ms = 20_000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(60)) if (await fn()) return true; throw new Error(`mai: ${what}`); };

  // ---- Di chi è, stop, uno per volta ----
  pause = 200;
  const first = await start(A, { mode: 'quick' });
  const { job } = await first.json();
  check(first.status === 202 && job.status === 'running' && job.canStop, 'la richiesta torna subito con il lavoro', JSON.stringify(job));
  check((await jobs(B)).length === 0 && (await B.call('GET', `/api/jobs/${job.id}`)).status === 404 && (await B.call('POST', `/api/jobs/${job.id}/stop`)).status === 404 && (await B.call('GET', `/api/jobs/${job.id}/file`)).status === 404 && (await B.call('DELETE', `/api/jobs/${job.id}`)).status === 404, 'un altro utente non lo vede, non lo ferma e non lo toglie');
  check((await start(A, { mode: 'quick' })).status === 409, 'una ricerca per volta');
  check((await A.call('DELETE', `/api/jobs/${job.id}`)).status === 409, 'un lavoro in corso non si toglie');
  await until(async () => (await jobs())[0].done >= 2, 'due indirizzi cercati');
  await A.call('POST', `/api/jobs/${job.id}/stop`);
  await until(async () => (await jobs())[0].status === 'stopped', 'fermato');
  const n = asked, left = await toSearch();
  await sleep(500);
  check(asked === n && left > 0 && left < N, 'fermato: non cerca più, e ciò che ha trovato resta', `${left} di ${N}`);
  await A.call('DELETE', `/api/jobs/${job.id}`);
  check((await jobs()).length === 0, 'tolto dall\'elenco');
  check((await (await fetch(`${srv.base}/api/jobs`)).json()).error, 'senza accesso: rifiutato');

  // ---- Servizio che non risponde ----
  broken = true; pause = 0;
  await start(A, { mode: 'quick' });
  await until(async () => (await jobs())[0].status === 'error', 'errore');
  const failed = (await jobs())[0];
  check(failed.error.startsWith('OpenStreetMap non risponde') && !failed.summary, 'servizio fermo: il lavoro finisce con il motivo', failed.error);
  await A.call('DELETE', `/api/jobs/${failed.id}`);
  broken = false;

  // ---- Dalla pagina: cambio pagina, ricaricamento, chiusura ----
  browser = await openBrowser();
  const signIn = async (options = { width: 1920, height: 1080 }) => { const p = await browser.newPage(options); await p.signIn(srv.base, 'admin', PASSWORD); return p; };
  let p = await signIn();
  await p.goto(`${srv.base}/clienti/mappa`);
  asked = 0;
  hold = true;
  pause = 100;
  await p.click('button', 'Aggiornamento completo');
  await p.until("!!document.querySelector('dialog[open]')", 'conferma');
  await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.includes('Ricontrolla tutto')).click()");
  await p.until("!!document.querySelector('main progress')", 'avanzamento nella pagina');
  await p.click('link', 'Pratiche');
  await p.until("location.pathname.startsWith('/pratiche') && !!__t.button('Lavori in corso: 1')", 'indicatore da un\'altra pagina');
  await p.settled();
  await p.goto(`${srv.base}/`);
  await p.until("!!__t.button('Lavori in corso: 1')", 'indicatore dopo il ricaricamento');
  await p.click('button', 'Lavori in corso: 1');
  await p.see('Ricerca degli indirizzi');
  if (process.env.SCREENSHOTS) await p.screenshot(`${process.env.SCREENSHOTS}/lavori.png`);
  check(!(await p.eval('__t.lowContrast()')).length, 'elenco dei lavori leggibile', (await p.eval('__t.lowContrast()')).join('; '));
  await p.cmd('Page.navigate', { url: 'about:blank' }); // come chiudere la finestra: della pagina non resta niente
  const atClose = (await jobs())[0];
  check(atClose.status === 'running', 'finestra chiusa a metà lavoro', JSON.stringify(atClose));
  releaseMaps();
  pause = 0;
  await until(async () => (await jobs())[0].status === 'ok', 'finito senza finestra', 30_000);
  check((await jobs())[0].summary.found === N && await toSearch() === 0, 'finito da solo: trovati tutti', JSON.stringify((await jobs())[0].summary));
  p = await signIn();
  await p.click('button', 'Lavori finiti');
  await p.see(`Trovati: ${N}`);
  await p.click('button', 'Togli dall\'elenco: Ricerca degli indirizzi');
  await p.until("!__t.button('Lavori finiti')", 'indicatore sparito');
  check(true, 'riaprendo si legge l\'esito, poi si toglie');

  // ---- Documento letto mentre si è altrove ----
  const images = await fakeBillImages();
  const form = new FormData();
  form.append('category', 'BOLLETTA_LUCE');
  form.append('file', new Blob([images.png], { type: 'image/png' }), 'bolletta-inventata.png');
  const read = await fetch(`${srv.base}/api/extraction/analyze`, { method: 'POST', body: form, headers: { 'X-Wattly-Job': '1', Cookie: A.cookie, 'User-Agent': 'E2E/1.0' } });
  check(read.status === 202, 'lettura avviata');
  await until(async () => (await jobs())[0].status === 'ok', 'documento letto', 90_000);
  await p.goto(`${srv.base}/`);
  await p.click('button', 'Lavori finiti');
  await p.click('link', 'Apri');
  await p.until("location.pathname === '/clienti/nuovo-da-documento' && !location.search && __t.text().includes('Documento letto') && __t.text().includes('bolletta-inventata.png')", 'lettura ripresa', 15_000);
  await until(async () => (await jobs()).length === 0, 'lavoro consumato');
  check(true, 'il documento e i dati letti tornano nella pagina, e il lavoro sparisce');
  check(p.errors.length === 0, 'nessun errore JavaScript', p.errors[0]);

  // ---- Telefono: l'indicatore non allarga la barra ----
  asked = 0;
  hold = true;
  pause = 100;
  await start(A, { mode: 'full' });
  const m = await signIn({ width: 375, height: 760, mobile: true });
  await m.until("!!__t.button('Lavori in corso: 1')", 'indicatore su telefono');
  const wide = await m.eval('document.documentElement.scrollWidth - innerWidth');
  check(wide <= 0, 'telefono: niente esce di lato', String(wide));
  releaseMaps();
  pause = 0;

  // ---- Registro attività: un lavoro, una riga con l'esito ----
  const log = (await A.call('GET', '/api/audit?limit=200')).body;
  const rows = log.rows.filter((x) => x.path === '/api/map/update');
  check(rows.some((x) => x.status === 200) && rows.some((x) => x.status === 502) && !rows.some((x) => x.status === 202), 'registro attività: c\'è l\'esito, non la partenza', JSON.stringify(rows.slice(0, 5)));
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  releaseMaps();
  await browser?.close();
  srv.stop();
  maps.close();
  await removeData(DATA);
}
console.log(c.ok ? 'LAVORI E2E: TUTTO OK' : 'LAVORI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
