// «Ripristina una copia» nella pagina: dall'elenco al nuovo accesso, su computer e su telefono, con l'esito finché non lo si legge; un collega con
// la pagina aperta viene avvisato. Serve il programma compilato (npm run build). Interruzioni e rifiuti si provano in restore_server_e2e.mjs.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from './browser.mjs';
import { addDataPortal, adminSession, APP, checker, copyDir, removeData, roleId, serverTempEnv, session, tempDataDir } from './helpers.mjs';

const t = checker();
const { check } = t;
const PORT = 3438;
const base = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'AdminProva2027';
const data = tempDataDir('wattly_ripristino_pagina_');
const other = `${data}_altre`;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const proc = spawn(process.execPath, [path.join(APP, 'scripts', 'avvia-server.mjs')], {
  env: { ...process.env, APP_DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', WATTLY_NO_PRIVATE: '', ...serverTempEnv(data) }, stdio: ['ignore', 'pipe', 'pipe']
});
let out = '';
for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { out += d; });
const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
const until = async (what, fn) => {
  for (const end = Date.now() + 120_000; Date.now() < end; await pause(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in 120 s: ${what}\n${out.slice(-1500)}`);
};
const SLOW = 120_000;
const LOGIN = "!!document.querySelector('input[type=\"password\"]') && !document.querySelector('dialog[open]')";
const DIALOG = "(document.querySelector('dialog[open]')?.innerText || '')";
/** Niente testo sotto i 12 px, niente che esca di lato. */
const FITS = "(() => { const box = document.querySelector('dialog[open]') || document.body; const small = [...box.querySelectorAll('*')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).length; return [small, document.documentElement.scrollWidth <= innerWidth, box.scrollWidth <= box.clientWidth + 1].join(); })()";

let browser;
try {
  await until('server acceso', health);
  const A = await adminSession(base, 'Ripristino/1.0');
  const client = (name) => A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: name });
  await A.call('POST', '/api/users', { username: 'agente', fullName: 'Prova Agente', password: 'AgenteProva2027', roleId: await roleId(A, 'agent') });
  await session(base, 'Ripristino/1.0').login('agente', 'AgenteProva2027', 'AgenteProva2028');
  const permissions = (await A.call('GET', '/api/roles')).body.permissions.map((p) => p.key);
  await A.call('POST', '/api/users', { username: 'delegato', fullName: 'Prova Delegato', password: 'AgenteProva2027', roleId: (await A.call('POST', '/api/roles', { name: 'Tutto tranne il ruolo', permissions })).body.role.id });
  await session(base, 'Ripristino/1.0').login('delegato', 'AgenteProva2027', 'AgenteProva2028');
  await client('CLIENTE DELLA COPIA');
  // Avvisi email accesi, e un portale letto da un modulo: dopo il ripristino stanno fermi, e le loro pagine lo dicono
  const module = path.join(data, 'moduli', 'lettore');
  fs.mkdirSync(module, { recursive: true });
  fs.writeFileSync(path.join(module, 'modulo.json'), JSON.stringify({ id: 'lettore', name: 'Lettore di prova', version: '1.0.0', wattly: '1.0.0' }));
  fs.writeFileSync(path.join(module, 'index.js'), "export default { portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true }), startSync() {}, getJob: () => undefined } };");
  await A.call('PUT', '/api/modules/lettore', { enabled: true });
  const portal = addDataPortal(data, { name: 'Portale di prova', config: { schedule: { enabled: true, hour: 23 } } });
  const live = new DatabaseSync(path.join(data, 'wattly.db'));
  live.exec('PRAGMA busy_timeout = 5000');
  live.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (1, ?, 'x', 'v1:x', 1, 'x', 'x')").run(portal);
  live.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_mail', ?, 'x')").run(JSON.stringify({ enabled: true, hour: 23, host: '127.0.0.1', port: 1, from: 'prova@example.com' }));
  live.close();
  const first = (await fetch(`${base}/api/health`).then((r) => r.json())).instance;
  await A.call('POST', '/api/system/restart');
  await until('riavvio con il modulo', () => fetch(`${base}/api/health`).then((r) => r.json()).then((h) => h.instance !== first, () => false));
  await pause(1100);
  await A.call('POST', '/api/io/backup/run');
  await client('CLIENTE ARRIVATO DOPO');
  const copy = fs.readdirSync(`${data}_backup`).find((f) => /^backup_\d{2,3}_/.test(f));
  const damagedSlot = path.join(`${data}_backup`, 'backup_91_2027-01-01_090000');
  fs.mkdirSync(damagedSlot, { recursive: true });
  fs.writeFileSync(path.join(damagedSlot, 'wattly.db'), fs.readFileSync(path.join(`${data}_backup`, copy, 'wattly.db')).subarray(0, 50_000));

  browser = await openBrowser();
  const admin = await browser.newPage();
  await admin.signIn(base, 'admin', PASSWORD);
  const agent = await browser.newPage();
  await agent.signIn(base, 'agente', 'AgenteProva2028');
  await agent.goto(`${base}/clienti`);
  await agent.eval('window.stessaPagina = true');

  // La cartella delle copie la cambia solo il ruolo Amministratore; il resto della pagina si salva
  const FOLDER = "__t.field('Cartella di destinazione')";
  const delegate = await browser.newPage();
  await delegate.signIn(base, 'delegato', 'AgenteProva2028');
  await delegate.goto(`${base}/impostazioni/dati#copie`);
  await delegate.see('La cambia solo un Amministratore');
  await delegate.fill('Copie di sicurezza da tenere', '15');
  await delegate.click('button', 'Salva');
  await delegate.see('Impostazioni salvate');
  check(await delegate.eval(`${FOLDER}.readOnly`) && (await A.call('GET', '/api/settings')).body.settings.backupKeep === 15, 'chi non è Amministratore vede la cartella senza cambiarla, e salva le altre impostazioni');

  await admin.goto(`${base}/impostazioni/dati#copie`);
  await admin.see('Ripristina una copia');
  check(!(await admin.eval(`${FOLDER}.readOnly`)), 'l\'Amministratore la cambia');
  await admin.click('button', 'Cerca le copie');
  await admin.see('Danneggiata o incompleta');
  await admin.until("__t.text().includes('Utilizzabile')", 'copia controllata', SLOW);
  check(await admin.eval("[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Ripristina…').length") === 1, 'elenco: solo la copia buona si può ripristinare');
  check(await admin.eval("__t.text().includes('Clienti: 1 · Pratiche: 0') && !__t.text().includes('Vuota:')"), 'elenco: quanti clienti e pratiche ha la copia');
  check(await admin.eval("[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Sfoglia…').length") === 2, 'pulsante Sfoglia… presente su destinazione e ricerca');
  await admin.click('button', 'Pulisci danneggiate (1)');
  await admin.until(`${DIALOG}.includes('Eliminare questa copia di backup')`, 'conferma eliminazione danneggiata');
  await admin.click('button', 'Elimina copia');
  await admin.until("!__t.text().includes('Danneggiata o incompleta')", 'copia danneggiata rimossa');
  check(!fs.existsSync(damagedSlot) && fs.existsSync(path.join(`${data}_backup`, copy)), 'copia danneggiata eliminata sul disco, copia buona intatta');

  await admin.click('button', 'Ripristina la copia del');
  await admin.until(`${DIALOG}.includes('Ripristina questa copia')`, 'conferma');
  const said = await admin.eval(DIALOG);
  const facts = ['tornano come nella copia', 'inserito o modificato dopo', 'non sarà più in Wattly', 'registro delle attività', 'nella copia ha gli stessi file', 'data_prima_del_ripristino_'.replace('data', path.basename(data)), 'devono entrare di nuovo', 'gli ultimi salvati', 'Spazio necessario', 'restano quelli di adesso'];
  check(facts.every((f) => said.includes(f)), 'la conferma dice che cosa succede', facts.filter((f) => !said.includes(f)).join());
  await admin.fill('La tua password', 'sbagliata');
  await admin.click('button', 'Ripristina questa copia');
  await admin.see('Password errata');
  check(await admin.eval(`${DIALOG}.includes('Ripristina questa copia')`), 'password sbagliata: si resta nella conferma');
  await admin.click('button', 'Annulla');
  await admin.until("!document.querySelector('dialog[open]')", 'conferma chiusa');

  // La copia di un'installazione ancora vuota è spesso la più recente: si dice nell'elenco e prima di confermare
  const bare = path.join(`${data}_tmp`, 'vuota');
  fs.mkdirSync(path.join(bare, 'db'), { recursive: true });
  fs.copyFileSync(path.join(`${data}_backup`, copy, 'wattly.db'), path.join(bare, 'db', 'wattly_2027-01-02_090000.db'));
  const none = new DatabaseSync(path.join(bare, 'db', 'wattly_2027-01-02_090000.db'));
  none.exec('PRAGMA foreign_keys = OFF; DELETE FROM clients');
  none.close();
  await admin.fill('Cartella in cui cercare', bare);
  await admin.click('button', 'Cerca le copie');
  await admin.until("__t.text().includes('Vuota: nessun cliente e nessuna pratica')", 'copia vuota riconosciuta', SLOW);
  await admin.click('button', 'Ripristina la copia del');
  await admin.until(`${DIALOG}.includes('Ripristina questa copia')`, 'conferma');
  check(await admin.eval(`${DIALOG}.includes('Questa copia è vuota')`), 'copia vuota: la conferma avvisa', await admin.eval(DIALOG));
  await admin.click('button', 'Annulla');
  await admin.until("!document.querySelector('dialog[open]')", 'conferma chiusa');
  await admin.fill('Cartella in cui cercare', '');
  await admin.click('button', 'Cerca le copie');
  await admin.until("__t.text().includes('Clienti: 1 · Pratiche: 0')", 'di nuovo la cartella impostata', SLOW);

  // Due richieste perse (rete che va e viene) mentre si prepara, e la copia di sicurezza non riesce: non è un riavvio, e si dice perché
  const liveKey = path.join(data, '.secret.key');
  fs.mkdirSync(liveKey);
  const patch = (answer) => admin.eval(`(() => { const real = window.fetch; window.__perse = 0; window.fetch = (url, o) => (String(url).endsWith('/api/system/restore') && (o?.method ?? 'GET') === 'GET' ? (${answer})(() => real(url, o)) : real(url, o)); })()`);
  const start = async () => {
    await admin.click('button', 'Ripristina la copia del');
    await admin.fill('La tua password', PASSWORD);
    await admin.click('button', 'Ripristina questa copia');
  };
  await patch("(go) => (window.__perse++ < 2 ? Promise.reject(new TypeError('Failed to fetch')) : go())");
  await start();
  await admin.until(`${DIALOG}.includes('Ripristino non riuscito')`, 'esito dopo due richieste perse', SLOW);
  check(await admin.eval(`window.__perse > 2 && ${DIALOG}.includes('copia di sicurezza dei dati di adesso non è riuscita')`), 'una richiesta persa non è un riavvio: si continua a seguire, e si dice perché non è riuscito', await admin.eval(DIALOG));
  await admin.click('button', 'Chiudi');
  await admin.see('Ripristino non riuscito il');
  // L'accesso finisce mentre si prepara: la pagina si ricarica. Qui la sessione vale ancora, quindi non si deve rientrare
  await patch("() => Promise.resolve(new Response('{\"error\":\"Non autenticato\"}', { status: 401, headers: { 'Content-Type': 'application/json' } }))");
  await start();
  await admin.until('window.__perse === undefined', 'pagina ricaricata', SLOW);
  // Se la preparazione non è ancora finita la pagina ricaricata la riprende
  await admin.until("__t.text().includes('copia di sicurezza dei dati di adesso non è riuscita')", 'esito dopo aver ricaricato', SLOW);
  await admin.reload();
  await admin.see('Ripristino non riuscito il');
  check(await admin.eval("__t.text().includes('copia di sicurezza dei dati di adesso non è riuscita') && !document.querySelector('dialog[open]')"), 'accesso finito durante la preparazione: si ricarica, e l\'ultimo non riuscito resta scritto nella sezione');
  fs.rmSync(liveKey, { recursive: true });
  await admin.click('button', 'Cerca le copie');
  await admin.until("__t.text().includes('Utilizzabile')", 'copia controllata', SLOW);

  // Dalla conferma al nuovo accesso
  await admin.click('button', 'Ripristina la copia del');
  await admin.fill('La tua password', PASSWORD);
  await admin.click('button', 'Ripristina questa copia');
  await admin.until(`${DIALOG}.includes('Ripristino in corso')`, 'avanzamento');
  check((await admin.eval(DIALOG)).includes('Non spegnere il PC'), 'mentre si prepara si vede a che punto è');
  await admin.until(LOGIN, 'pagina di accesso', SLOW);
  check(true, 'finito, la pagina si ricarica e chiede di entrare');
  await admin.signIn(base, 'admin', PASSWORD);
  await admin.see('Copia ripristinata il');
  const notice = await admin.eval("[...document.querySelectorAll('[role=\"status\"]')].map((e) => e.innerText).join('\\n')");
  check(notice.includes(copy) && notice.includes(`${path.basename(data)}_prima_del_ripristino_`), 'dopo l\'accesso: quale copia, e dove sono i dati di prima', notice);
  const { body: now } = await (async () => { const s = session(base, 'Ripristino/1.0'); await s.login('admin', PASSWORD); return s.call('GET', '/api/system/restore'); })();
  check(now.last.safety && fs.existsSync(path.join(`${data}_backup`, now.last.safety, 'wattly.db')) && notice.includes(now.last.safety) && notice.includes('registro delle attività'), 'e come tornare indietro, con il nome della copia fatta appena prima', `${now.last.safety} ${notice}`);
  await admin.goto(`${base}/portali/accessi`);
  await admin.see('Letture automatiche dei portali in pausa dopo un ripristino');
  check(await admin.eval("/Prossimo automatico: in pausa dopo un ripristino/.test(__t.text())"), 'pagina dei portali: la prossima lettura è in pausa, e si dice chi la fa ripartire');
  await admin.goto(`${base}/impostazioni/moduli`);
  await admin.see('Letture automatiche dei portali in pausa dopo un ripristino');
  await admin.goto(`${base}/clienti`);
  await admin.see('CLIENTE DELLA COPIA');
  check(!(await admin.eval("__t.text().includes('CLIENTE ARRIVATO DOPO')")), 'i clienti sono quelli della copia');

  // Il collega
  await agent.eval("fetch('/api/clients').then(() => true)");
  await agent.eval("window.dispatchEvent(new Event('wattly:server-lost'))");
  await agent.see('sono stati ripristinati da una copia');
  check(await agent.eval('window.stessaPagina === true'), 'un collega con la pagina aperta viene avvisato, senza perdere quello che scriveva');
  await agent.click('button', 'Ricarica');
  await agent.until(LOGIN, 'accesso del collega', SLOW);
  await agent.signIn(base, 'agente', 'AgenteProva2028');
  await agent.goto(`${base}/clienti`);
  check(!(await agent.eval("__t.text().includes('Copia ripristinata il')")), 'e l\'esito lo vede solo chi amministra');
  await agent.goto(`${base}/impostazioni/dati#copie`);
  await pause(1000);
  check(!(await agent.eval("__t.text().includes('Ripristina una copia')")), 'un agente non vede il ripristino');

  await admin.goto(`${base}/impostazioni/azienda#avvisi`);
  await admin.see('Avvisi automatici in pausa dopo un ripristino');
  await admin.click('button', 'Ho letto');
  await admin.until("!__t.text().includes('Copia ripristinata il') && !__t.text().includes('in pausa dopo un ripristino')", 'esito letto, e gli avvisi non sono più in pausa');
  check(!fs.existsSync(path.join(path.dirname(data), now.last.aside)), 'cartella di sicurezza rimossa automaticamente al clic su «Ho letto»', now.last.aside);
  await admin.goto(`${base}/clienti`);
  await admin.reload();
  await admin.see('CLIENTE DELLA COPIA');
  check(!(await admin.eval("__t.text().includes('Copia ripristinata il')")), 'letto l\'esito, non ricompare');

  // Telefono: un'altra cartella, con una copia che non si apre
  copyDir(`${data}_backup`, other);
  const copyStamp = copy.replace(/^backup_\d{2,3}_/, '');
  const otherCopy = fs.readdirSync(other).find((f) => /^backup_\d{2,3}_/.test(f) && f.endsWith(copyStamp));
  for (const f of fs.readdirSync(other)) if (/^backup_\d{2,3}_/.test(f) && f !== otherCopy) fs.rmSync(path.join(other, f), { recursive: true, force: true });
  const bad = new DatabaseSync(path.join(other, otherCopy, 'wattly.db'));
  bad.exec(`ALTER TABLE db_version RENAME TO versioni; CREATE TABLE db_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, CONSTRAINT fermata_di_prova CHECK (version <= 20));
    INSERT INTO db_version SELECT version, name, applied_at FROM versioni WHERE version <= 20; DROP TABLE versioni`);
  bad.close();
  await admin.size(390, 800);
  await admin.goto(`${base}/impostazioni/dati#copie`);
  await admin.fill('Cartella in cui cercare', 'copie');
  await admin.click('button', 'Cerca le copie');
  await admin.see('Scrivi il percorso completo');
  await admin.fill('Cartella in cui cercare', other);
  await admin.click('button', 'Cerca le copie');
  await admin.until("__t.text().includes('verrà aggiornata a questa versione')", 'copia più vecchia', SLOW);
  check(await admin.eval(FITS) === '0,true,true', 'a 390 px l\'elenco sta nello schermo', await admin.eval(FITS));
  await admin.click('button', 'Ripristina la copia del');
  await admin.until(`${DIALOG}.includes('gli altri tornano spenti')`, 'avviso sui moduli');
  check(await admin.eval(FITS) === '0,true,true', 'a 390 px la conferma sta nello schermo', await admin.eval(FITS));
  await admin.fill('La tua password', PASSWORD);
  await admin.click('button', 'Ripristina questa copia');
  await admin.until("__t.text().includes('Ripristino non riuscito: i dati sono quelli di prima') && !document.querySelector('dialog[open]')", 'esito negativo', SLOW);
  check(await admin.eval("__t.text().includes('Motivo: CHECK constraint failed: fermata_di_prova')"), 'copia che non si apre: tornano i dati di prima e si dice perché, senza dover rientrare');
  check(await admin.eval(FITS) === '0,true,true', 'a 390 px l\'esito sta nello schermo', await admin.eval(FITS));
  await admin.goto(`${base}/clienti`);
  await admin.see('CLIENTE DELLA COPIA');
  check([admin, agent, delegate].every((p) => p.errors.length === 0), 'nessun errore JavaScript', JSON.stringify([admin.errors, agent.errors, delegate.errors]));
} catch (e) {
  check(false, 'prova interrotta', `${e.message}\n${out.slice(-1500)}`);
} finally {
  await browser?.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else proc.kill();
  await pause(500);
  await removeData(data, other, ...fs.readdirSync(path.dirname(data)).filter((f) => f.startsWith(`${path.basename(data)}_`)).map((f) => path.join(path.dirname(data), f)));
}
console.log(t.ok ? 'PAGINA RIPRISTINO E2E: TUTTO OK' : 'PAGINA RIPRISTINO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
