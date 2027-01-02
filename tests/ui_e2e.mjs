// Interfaccia provata in un browser vero (Edge o Chrome senza finestra): tutte le pagine si aprono senza errori,
// moduli salvati con Invio e con un clic, errori sotto il campo, menu, ricerca, filtri, allegati, contrasto dei colori
// nei tre temi, telefono, permessi.
// Serve l'interfaccia compilata (npm run build). Cartella dati temporanea, dati inventati.
// Uso (dalla cartella del progetto): node tests/ui_e2e.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createDemoData } from '../scripts/dati-demo.mjs';
import { openBrowser } from './browser.mjs';
import { addDataPortal, addPortalModule, adminSession, APP, checker, fakeBillImages, fakeBillPdf, localDay, MODULES_ON, PAGES, PARTS, PORTAL_WORDS, removeData, requireServer, roleId, session, startOrderly, startServer, tempDataDir } from './helpers.mjs';
import { fakeHeic } from './heic.mjs';

const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_ui_');
/** Con SOLO_GRUPPI la prova si divide in più processi insieme: a ognuno la sua porta. */
const PORTA = Number(process.env.UI_PORTA) || 3430;
// Servizio di mappe finto: conosce le vie di Mantova, delle altre città solo il comune
const askedMap = [];
const mapServer = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  askedMap.push(req.url);
  // Ricerca dalle schede: una via con il civico e una senza
  if (/CERCATA/i.test(req.url)) {
    const place = (village, postcode, house_number) => ({ lat: '45.2', lon: '10.7', address: { road: 'Via Cercata', village, postcode, house_number, 'ISO3166-2-lvl6': 'IT-MN' } });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify([place('Goito', '46044', '7'), place('Suzzara', '46029')]));
    return;
  }
  // Stesso indirizzo, stesso punto: un secondo giro non deve spostare i segni
  const spot = Array.from(q.get('street') || q.get('q') || '', (x) => x.charCodeAt(0)).reduce((n, x) => (n * 31 + x) % 97, 7) / 1000;
  const inMantova = (q.get('city') || '').toUpperCase() === 'MANTOVA';
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(q.get('street') && !inMantova ? [] : [{ lat: String(inMantova ? 45.15 + spot : 45.4), lon: inMantova ? '10.79' : '10.99', address: q.get('street') ? { house_number: /\d+/.exec(q.get('street'))?.[0] } : {} }]));
});
await new Promise((ok) => mapServer.listen(PORTA + 1, '127.0.0.1', ok));
/** Portale di un modulo finto, a cui appartengono le righe inventate. */
const PORTAL = addPortalModule(DATA, { name: 'Portale Dati' });
const srv = startServer(DATA, PORTA, { ...MODULES_ON, WATTLY_GEOCODER_URL: `http://127.0.0.1:${PORTA + 1}/search` });
const c = checker();
const { check } = c;
let browser;

/** Righe inventate come se le avesse scaricate un collegamento (i portali veri stanno nei moduli privati): le pagine si provano piene. */
function portalData(clients) {
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const portal = PORTAL;
  const user = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const now = new Date().toISOString();
  const row = db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, data_contratto, ragione_sociale, cf_piva, gestore, profilo, tipologia,
    offerta, pod_pdr, stato, note, provvigione, data_pagamento, client_id, first_seen_at, last_seen_at, status_changed_at, previous_stato) VALUES (${Array(21).fill('?').join(', ')})`);
  const states = ['In lavorazione', 'KO', 'Da fatturare', 'Pagato'];
  // Una transazione sola: riga per riga ogni scrittura aspetta il disco e ferma la prova, con le sue connessioni aperte
  db.exec('BEGIN');
  db.prepare("INSERT INTO agencies (name, portal_id, active, created_at, updated_at) VALUES ('AGENZIA PORTALE Dati', ?, 1, ?, ?)").run(portal, now, now);
  db.prepare("INSERT INTO portal_accounts (portal_id, user_id, username, secret_enc, created_at, updated_at) VALUES (?, ?, 'admin-portale', 'x', ?, ?)").run(portal, user, now, now);
  for (let i = 0; i < 60; i++) {
    const cl = clients[i % clients.length];
    const state = states[i % 4];
    row.run(portal, user, `riga-${i}`, `PRT-${1000 + i}`, `2026-${String(1 + (i % 12)).padStart(2, '0')}-15`, cl.displayName, null, `Mandante ${i % 2 ? 'Uno' : 'Due'}`, 'Residenziale',
      i % 3 ? 'Luce' : 'Gas', 'Offerta di prova con un nome piuttosto lungo', `IT001E${String(50000000 + i)}`, state, state === 'KO' ? 'Documento non leggibile, da rimandare' : null,
      state === 'KO' ? null : 1234.5 + i, state === 'Pagato' ? '2026-12-01' : null, i % 5 ? cl.id : null, now, now, state === 'KO' ? now : null, state === 'KO' ? 'In lavorazione' : null);
  }
  const plan = db.prepare('INSERT INTO commission_plans (portal_id, user_id, gestore, profilo, tipologia, offerta, livello, importo, importo_text, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 12; i++) plan.run(portal, user, `Mandante ${i % 2 ? 'Uno' : 'Due'}`, i % 4 < 2 ? 'Residenziale' : 'Business', 'Luce', `Offerta ${i + 1}`, 'Base', i % 5 ? 40 + i : null, i % 5 ? null : 'da concordare', now);
  db.exec('COMMIT');
  db.close();
}

/** Apre le pagine e segnala errori JavaScript, pagina di errore, dati non caricati, indirizzo cambiato, scorrimento orizzontale. */
async function tour(page, pages, label) {
  const bad = [];
  for (const url of pages) {
    page.errors.length = 0;
    await page.goto(srv.base + url);
    const s = await page.eval(`({
      path: location.pathname,
      title: !!document.querySelector('h1, h2'),
      broken: __t.text().includes('Questa pagina non si è caricata') || __t.text().includes('This page did not load'),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth
    })`);
    const why = [
      page.errors.length && `errori: ${page.errors[0].slice(0, 200)}`, s.broken && 'pagina di errore', !s.title && 'senza titolo',
      s.path !== url.split(/[?#]/)[0] && `porta a ${s.path}`, s.wide > 1 && `più larga di ${s.wide} px`
    ].filter(Boolean);
    if (why.length) bad.push(`${url} (${why.join(', ')})`);
  }
  check(bad.length === 0, `${label}: ${pages.length} pagine senza errori`, bad.join('; '));
}

/** Contrasto dei testi nelle pagine con più colori, con il tema già scelto. */
async function contrast(page, pages, label) {
  const bad = [];
  for (const url of pages) {
    await page.goto(srv.base + url);
    // Le transizioni di colore dopo il caricamento darebbero valori intermedi
    await page.eval('Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))).then(() => true)');
    for (const b of await page.eval('__t.lowContrast()')) bad.push(`${url} ${b}`);
  }
  check(bad.length === 0, `contrasto dei testi, tema ${label}: ${pages.length} pagine`, bad.slice(0, 12).join('\n     '));
}

/**
 * Richieste della pagina sotto controllo: `__fail` e `__hold` si confrontano con "METODO indirizzo". Le prime non riescono; delle seconde
 * il server risponde subito, ma la pagina riceve la risposta solo con `__release(i)` (senza numero: tutte). `__asked` le elenca tutte.
 */
const CONTROL = `(() => {
  const real = window.fetch;
  window.__held = [];
  window.__asked = [];
  window.__release = async (i) => { for (const go of i === undefined ? window.__held.splice(0) : window.__held.splice(i, 1)) go(); };
  window.fetch = async (url, o) => {
    const what = (o?.method || 'GET') + ' ' + String(url?.url || url);
    window.__asked.push(what);
    if (window.__fail?.test(what)) return new Response('{"error":"Errore di prova"}', { status: 500, headers: { 'Content-Type': 'application/json' } });
    const r = await real(url, o);
    if (window.__hold?.test(what)) await new Promise((go) => { window.__held.push(go); });
    return r;
  };
})()`;
async function controlledPage(user, size) {
  const p = await browser.newPage(size);
  await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
  await p.signIn(srv.base, user, PASSWORD);
  return p;
}

/** Numero delle KO accanto a Pratiche e a Portali nel menu laterale, che deve essere lo stesso della linguetta: Elenco e Pratiche dal portale. */
async function menuCounts(p) {
  const ko = '[title^="Pratiche KO"]';
  const seen = [];
  for (const url of ['/pratiche', '/portali/pratiche']) {
    await p.goto(srv.base + url);
    await p.until(`!!document.querySelector('.app-sidebar ${ko}')`, 'numero KO nel menu');
    seen.push(await p.eval(`(() => {
      const [menu, tab] = ['.app-sidebar', '.app-topbar [role=navigation]'].map((x) => document.querySelector(x + ' a[href="${url}"] ${ko}')?.title || '-');
      return menu === tab ? menu : 'menu: ' + menu + ', linguetta: ' + tab;
    })()`));
  }
  return seen.join();
}

// Gruppi aperti insieme: uno per processore. Tutti in una volta, con 4 processori (GitHub), le pagine superano i 15 secondi di attesa.
// GRUPPI_INSIEME=4 riproduce qui il ritmo di GitHub.
/** Apre le parti chiuse di una pratica (provvigioni, consegne, penali), come farebbe chi le deve compilare. */
const openParts = (p) => p.eval("document.querySelectorAll('dialog[open] details').forEach((d) => { d.open = true; }); true");
const TOGETHER = Math.max(1, Number(process.env.GRUPPI_INSIEME) || Math.min(6, os.cpus().length));
let running = 0;
const queue = [];

/** Mentre si corregge una prova: SOLO_GRUPPI='Colori|Forniture' esegue solo quei gruppi. L'esito lo dice, per non scambiarlo per la prova intera. */
const ONLY = process.env.SOLO_GRUPPI ? new RegExp(`^(?:${process.env.SOLO_GRUPPI})$`) : null;
/** Divisione deterministica in più processi su CI (UI_SHARD=1/2, UI_SHARD=2/2). Ogni processo ha il proprio database temporaneo. */
const SHARD = (() => {
  const m = /^(\d+)\/(\d+)$/.exec(process.env.UI_SHARD || '');
  if (!m) return null;
  const idx = Number(m[1]) - 1;
  const total = Number(m[2]);
  if (total < 2 || idx < 0 || idx >= total) throw new Error(`UI_SHARD non valido: ${process.env.UI_SHARD}`);
  return { idx, total };
})();
const seenNames = new Map();
function shardOf(key, total) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % total;
}
/** Ogni gruppo ha la sua pagina con cookie propri: ne girano alcuni insieme e un errore in uno non ferma gli altri. */
async function group(name, run) {
  if (ONLY && !ONLY.test(name)) return;
  const occ = (seenNames.get(name) ?? 0) + 1;
  seenNames.set(name, occ);
  if (SHARD && shardOf(`${name}#${occ}`, SHARD.total) !== SHARD.idx) return;
  // Chi finisce passa il posto al primo in coda, senza liberarlo
  if (running < TOGETHER) running++;
  else await new Promise((go) => { queue.push(go); });
  try { await run(); } catch (e) { check(false, `${name}: interrotto`, e.message); } finally {
    const next = queue.shift();
    if (next) next(); else running--;
  }
}

try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  const A = await adminSession(srv.base, 'UiTest/1.0');
  const { clients, suppliers } = await createDemoData(A);
  portalData(clients);
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'agente', password: 'AgenteProva2027', fullName: 'AGENTE PROVA' });
  // Utente a parte per le preferenze, così i gruppi non si cambiano menu e filtri a vicenda
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'aspetto', password: 'AgenteProva2027', fullName: 'ASPETTO PROVA', roleId: await roleId(A, 'admin') });
  await session(srv.base, 'UiTest/1.0').login('aspetto', 'AgenteProva2027', PASSWORD);
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'colori', password: 'AgenteProva2027', fullName: 'COLORI PROVA', roleId: await roleId(A, 'admin') });
  await session(srv.base, 'UiTest/1.0').login('colori', 'AgenteProva2027', PASSWORD);
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'imprevisti', password: 'AgenteProva2027', fullName: 'IMPREVISTI PROVA', roleId: await roleId(A, 'admin') });
  const X = session(srv.base, 'UiTest/1.0');
  await X.login('imprevisti', 'AgenteProva2027', PASSWORD);
  // Il mandato scelto vale per tutte le pagine di un utente: chi lo cambia ne usa uno suo
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'modifiche', password: 'AgenteProva2027', fullName: 'MODIFICHE PROVA', roleId: await roleId(A, 'admin') });
  const M = session(srv.base, 'UiTest/1.0');
  await M.login('modifiche', 'AgenteProva2027', PASSWORD);
  // Vende lo stesso fornitore con due agenzie
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'affiliato', password: 'AgenteProva2027', fullName: 'AFFILIATO PROVA', roleId: await roleId(A, 'admin') });
  const F = session(srv.base, 'UiTest/1.0');
  await F.login('affiliato', 'AgenteProva2027', PASSWORD);
  // Agente con una sola pratica KO, arrivata dal portale: il totale delle righe del portale non cambia
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'soloportale', password: 'AgenteProva2027', fullName: 'PORTALE SOLO' });
  await session(srv.base, 'UiTest/1.0').login('soloportale', 'AgenteProva2027', PASSWORD);
  const owner = new DatabaseSync(path.join(DATA, 'wattly.db'));
  owner.exec('PRAGMA busy_timeout = 5000;');
  owner.exec("UPDATE portal_contracts SET user_id = (SELECT id FROM users WHERE username = 'soloportale') WHERE line_key = 'riga-1'");
  owner.close();
  // Agente per la prova con più di 30 KO: le sue righe si aggiungono alla fine, per non cambiare i numeri degli altri gruppi
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'tanteko', password: 'AgenteProva2027', fullName: 'TANTE PRATICHE' });
  const K = session(srv.base, 'UiTest/1.0');
  await K.login('tanteko', 'AgenteProva2027', PASSWORD);
  // Gestisce gli utenti senza essere Amministratore
  const { role: managers } = (await A.call('POST', '/api/roles', { name: 'Gestore utenti', permissions: ['users.manage'] })).body;
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'gestore', password: 'AgenteProva2027', fullName: 'GESTORE PROVA', roleId: managers.id });
  await session(srv.base, 'UiTest/1.0').login('gestore', 'AgenteProva2027', PASSWORD);
  browser = await openBrowser();
  // Chi può vedere i dati di tutti entra vedendo i propri (agent_view_e2e.mjs): qui si guardano sempre quelli di tutti
  const plain = { ...browser };
  browser.newPage = async (...size) => {
    const page = await plain.newPage(...size);
    const own = { ...page };
    page.signIn = async (...who) => {
      await own.signIn(...who);
      if (!(await page.eval("!!(__t.button('Dati mostrati: ') || __t.button('Data shown: '))"))) return;
      await page.eval("fetch('/api/auth/me').then((r) => r.json()).then((r) => { sessionStorage.setItem('wattly.agentView', JSON.stringify({ user: r.user.id, id: 0, name: '' })); return true; })");
      await page.reload();
      await page.settled();
    };
    return page;
  };
  const contracts = async () => (await A.call('GET', '/api/contracts')).body.contracts;

  const allPages = [...PAGES, ...PARTS, ...['', '/utenze', '/pratiche', '/cronologia', '/allegati'].map((t) => `/clienti/${clients[0].id}${t}`)];

  /** Pagina con risposte finte per copie, profili, registro e PDA; `T` chiama il server con lo stesso utente. */
  const fakedPage = async (username) => {
    const pdf = (await fakeBillPdf({ name: 'PROVA' })).toString('base64');
    const made = async (url, body) => { const r = await T.call('POST', url, body); check(r.status < 300, `ultime: ${url}`, JSON.stringify(r.body).slice(0, 200)); return r.body; };
    await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: `${username} PROVA`.toUpperCase(), roleId: await roleId(A, 'admin') });
    const T = session(srv.base, 'UiTest/1.0');
    await T.login(username, 'AgenteProva2027', PASSWORD);
    const p = await browser.newPage();
    await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const real = window.fetch;
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      const job = (id, kind, more) => ({ job: { id, kind, about: '', status: 'ok', canStop: false, done: 0, total: 0, startedAt: '2027-01-01T00:00:00Z', finishedAt: null, error: null, summary: null, resume: null, hasFile: false, ...more } });
      window.__bodies = {};
      window.fetch = async (url, o) => {
        const u = String(url?.url || url);
        const method = o?.method || 'GET';
        const told = (name) => { window.__bodies[name] = JSON.parse(o.body); };
        if (u.includes('/api/system/restore/copies?')) return json({ aside: 'x', folder: new URL(u, location.href).searchParams.get('folder') || 'PREDEFINITA', hasKey: true, checking: false, latest: 1, free: 1e12, folders: [], copies: ['copia-01', 'copia-02'].map((name) => ({ name, at: '2027-01-01T10:00:00Z', bytes: 1e6, state: 'ok', version: 1, passwords: 'ok', needed: 1, clients: 1, contracts: 1 })) });
        if (u.endsWith('/restore/copies/delete')) { told('delete'); return json({ deleted: ['copia-01'], failed: [] }); }
        if (u.includes('/api/audit?')) return json({ rows: [{ id: 1, at: '2027-01-01T10:00:00Z', userId: 1, userName: 'FILTRO ' + new URL(u, location.href).searchParams.get('from'), method: 'POST', path: '/api/clients', status: 200, ip: null }], retention: { months: 12, before: '2026-01-01', min: 6, max: 24 } });
        if (u.endsWith('/templates/settings') && method === 'PUT') return json({ ok: true });
        if (u.endsWith('/api/pda/templates')) return json({ templates: [{ id: 'prova', supplierSlug: 'prova', supplierLabel: 'Prova', label: 'Prova', segment: 'privati', commodities: ['LUCE'], mode: 'overlay', notes: [], sourceFileName: 'prova.pdf', available: true }] });
        if (u.endsWith('/api/pda/data')) return json({ data: { isBusiness: false, cognome: 'DATI DI ' + JSON.parse(o.body).clientId }, labels: [{ key: 'cognome', label: 'Cognome', group: 'Intestatario' }] });
        if (u.endsWith('/api/pda/fill')) {
          if (!JSON.parse(o.body).save) return new Response(Uint8Array.from(atob('${pdf}'), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename=\\"PDA.pdf\\"; filename*=UTF-8''PDA%20Citt%C3%A0.pdf" } });
          told('fill');
          return json({ fileName: 'PDA.pdf', filled: 1, warnings: [], missingFields: [] });
        }
        if (sessionStorage.getItem('prova') === 'profilo') {
          if (u.endsWith('/profiles/import')) return json({ code: 'c1', locked: false });
          if (u.endsWith('/profiles/import/open')) return json(job('finto-1', 'profile-open'));
          if (u.endsWith('/profiles/import/confirm')) return json(job('finto-2', 'profile-import', { status: 'running' }));
          if (u.endsWith('/api/jobs/finto-1')) return json(job('finto-1', 'profile-open', { result: { code: 'c1', originalUser: { username: 'vecchio', email: null, fullName: 'PROFILO VECCHIO', roleName: 'Agente' }, newRole: 'Agente', createdAt: '2027-01-01T10:00:00Z', counts: { clients: 1, supplyPoints: 1, contracts: 1, mediaFiles: 0, mandates: 0, mandateFiles: 0 }, matchedUserId: null, defaultMode: 'create', users: [] }, failure: null }));
          if (u.endsWith('/api/jobs/finto-2')) return json(job('finto-2', 'profile-import', { status: 'running' }));
        }
        return real(url, o);
      };
    })()` });
    await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
    await p.signIn(srv.base, username, PASSWORD);
    return { p, T, made };
  };

  await Promise.all([
    // Giro delle pagine diviso in due metà per formato, che si aprono insieme
    ...[['computer', { width: 1920, height: 1080 }], ['telefono', { width: 390, height: 780, mobile: true }]].flatMap(([label, size]) => [0, 1].map((half) => group(`Pagine ${label}`, async () => {
      const p = await browser.newPage(size);
      await p.signIn(srv.base, 'admin', PASSWORD);
      await tour(p, allPages.filter((_, i) => i % 2 === half), label);
    }))),

    group('Telefono', async () => {
      const p = await browser.newPage({ width: 390, height: 780, mobile: true });
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/pratiche`);
      check(await p.eval("!document.querySelector('main table') && document.querySelectorAll('main [role=listitem]').length > 5"), 'telefono: le righe diventano schede');
      await p.click('button', 'Apri menu');
      await p.click('link', 'Clienti');
      await p.until("location.pathname === '/clienti' && document.querySelector('.app-sidebar').getBoundingClientRect().right <= 0", 'menu chiuso dopo la scelta');
      check(true, 'telefono: menu aperto, pagina scelta, menu chiuso');
    }),

    group('Accesso e permessi', async () => {
      const p = await browser.newPage();
      // Sfondo della pagina di accesso: si accende attorno al puntatore, resta fermo con «riduci movimento».
      // Si indica sempre la preferenza: su Windows Server (GitHub) le animazioni sono spente
      const motion = (value) => p.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      await motion('no-preference');
      await p.goto(srv.base);
      const lightSum = "(() => { const c = document.querySelector('canvas'); const k = c.width / c.clientWidth; const d = c.getContext('2d').getImageData(40 * k, 40 * k, 240 * k, 240 * k).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s; })()";
      const light = () => p.eval(lightSum);
      // La rete si disegna al primo fotogramma, che dopo il caricamento può non essere ancora arrivato: prima di allora la tela è vuota
      const drawn = () => p.until(lightSum, 'rete disegnata sulla pagina di accesso');
      const dim = await drawn();
      // I punti della rete oscillano piano anche senza puntatore: i cerchi di un fotogramma, letti due volte
      await p.eval(`(() => {
        const c = CanvasRenderingContext2D.prototype;
        const { clearRect, arc, createRadialGradient } = c;
        const spot = Path2D.prototype.arc;
        let now = { dots: [], bolts: 0 };
        window.__grid = { last: now, bolts: 0 };
        c.clearRect = function (...a) { window.__grid.last = now; window.__grid.bolts = Math.max(window.__grid.bolts, now.bolts); now = { dots: [], bolts: 0 }; return clearRect.apply(this, a); };
        c.arc = function (...a) { now.dots.push([a[0], a[1]]); return arc.apply(this, a); };
        Path2D.prototype.arc = function (...a) { now.dots.push([a[0], a[1]]); return spot.apply(this, a); };
        // Bagliore d'arrivo dei fulmini di un clic, il più grande dopo quello del puntatore
        c.createRadialGradient = function (...a) { if (a[5] > 30 && a[5] < 40) now.bolts++; return createRadialGradient.apply(this, a); };
      })()`);
      const dots = async () => { await p.until('window.__grid.last.dots.length > 20', 'punti della rete disegnati'); return p.eval('window.__grid.last.dots'); };
      const from = await dots();
      let shift = 0;
      for (const end = Date.now() + 10000; shift < 2 && Date.now() < end;) {
        await new Promise((r) => { setTimeout(r, 200); });
        shift = Math.max(...(await dots()).map(([x, y], i) => Math.hypot(x - from[i][0], y - from[i][1])));
      }
      check(shift >= 2 && shift < 26, 'accesso: i punti della rete si muovono leggermente da soli', shift.toFixed(1));
      await p.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 160, y: 160 });
      let bright = 0;
      for (const end = Date.now() + 10000; bright <= dim * 1.5 && Date.now() < end;) {
        await new Promise((r) => { setTimeout(r, 200); });
        bright = await light();
      }
      check(dim > 0 && bright > dim * 1.5, 'accesso: la rete si accende attorno al puntatore', `${dim} → ${bright}`);
      for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, x: 160, y: 160, button: 'left', clickCount: 1 });
      await p.until('window.__grid.bolts > 0', 'fulmini del clic');
      await new Promise((r) => { setTimeout(r, 600); });
      const bolts = await p.eval('window.__grid.bolts');
      check(bolts <= 2, 'accesso: un clic lancia al massimo due fulmini', bolts);
      // Sempre scura come lo sfondo, con l'ultimo colore principale usato in questo browser
      await p.eval("localStorage.setItem('ui.boot', JSON.stringify({ 'data-theme': 'light', 'data-accent': 'violet', 'data-text': 'xl' }))");
      await motion('reduce');
      await p.reload();
      check(await p.eval("(({ theme, accent, text }) => theme === 'dark' && accent === 'violet' && !text)(document.documentElement.dataset)"), 'accesso: pagina scura con il colore principale ricordato');
      const faint = await p.eval('__t.lowContrast()');
      check(faint.length === 0, 'accesso: contrasto dei testi', faint.join('\n     '));
      const fixed = await drawn();
      await p.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 170, y: 170 });
      await new Promise((r) => { setTimeout(r, 400); });
      const later = await light();
      check(fixed > 0 && later === fixed, 'accesso: con «riduci movimento» la rete resta ferma', `${fixed} → ${later}`);
      await p.cmd('Emulation.setEmulatedMedia', { features: [] });
      await p.fill('Utente o email', 'agente');
      await p.fill('Password', 'sbagliata');
      await p.click('button', 'Accedi');
      await p.until("!!document.querySelector('form [role=alert]')", 'errore di accesso');
      check(true, 'password sbagliata: errore nella pagina di accesso');
      await p.fill('Password', 'AgenteProva2027');
      await p.press('Enter');
      await p.see('Scegli una password personale');
      await p.fill('Password attuale', 'AgenteProva2027');
      await p.fill('Nuova password', 'AgenteProva2028');
      await p.fill('Ripeti nuova password', 'diversa');
      await p.press('Enter');
      await p.see('Le due password nuove non coincidono');
      await p.fill('Ripeti nuova password', 'AgenteProva2028');
      await p.press('Enter');
      await p.until("!!document.querySelector('.app-sidebar nav')", 'accesso dopo il cambio password');
      check(true, 'primo accesso: cambio password obbligatorio');
      await p.until("document.documentElement.dataset.theme === 'light' && document.documentElement.dataset.accent === 'sky'", 'aspetto dell\'utente dopo la pagina di accesso scura');
      await p.settled();
      // Password tornata provvisoria a pagina aperta: alla prima richiesta rifiutata compare il cambio password
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      const must = db.prepare("UPDATE users SET must_change_password = ? WHERE username = 'agente'");
      must.run(1);
      await p.click('link', 'Clienti');
      await p.see('Scegli una password personale');
      check(await p.eval("!document.querySelector('.app-sidebar') && document.body.innerText.includes('Esci')"), 'pagina già aperta: resta solo il cambio password o l\'uscita');
      must.run(0);
      db.close();
      await p.goto(srv.base);
      await p.settled();
      await p.click('link', 'Impostazioni');
      await p.until("location.pathname === '/impostazioni/profilo' && !!__t.button('Preferenze')", 'sezione Impostazioni aperta');
      check(await p.eval("!document.querySelector('a[href=\"/impostazioni/utenti\"], a[href=\"/impostazioni/azienda\"], a[href=\"/impostazioni/moduli\"], a[href=\"/impostazioni/dati\"]') && !!__t.button('Preferenze')"), 'agente: niente voci di amministrazione né Dati');
      await p.goto(`${srv.base}/clienti`);
      await p.see('Ancora nessun cliente');
      check(true, 'agente nuovo: elenco vuoto spiegato');
    }),

    group('Gestore utenti', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'gestore', PASSWORD);
      await p.goto(`${srv.base}/impostazioni/utenti#ruoli`);
      await p.see('solo un Amministratore li crea');
      const [boxes, open] = await p.eval("[document.querySelectorAll('#ruoli input[type=checkbox]').length, document.querySelectorAll('#ruoli input:not(:disabled)').length]");
      check(boxes > 0 && open === 0 && !(await p.eval("!!__t.button('Crea ruolo') || !!__t.button('Salva permessi') || !!document.querySelector('main [aria-label^=\"Elimina il ruolo\"]')")), 'gestore: ruoli in sola lettura', `${boxes} caselle, ${open} attive`);
      await p.goto(`${srv.base}/impostazioni/utenti`);
      const row = (name) => p.eval(`(() => { const r = [...document.querySelectorAll('main tbody tr')].find((x) => x.innerText.includes('${name}')); return [r.querySelectorAll('button').length, r.querySelector('select').disabled, [...r.querySelectorAll('option')].map((o) => o.textContent).join()].join(' | '); })()`);
      const [boss, agent] = [await row('ASPETTO PROVA'), await row('TANTE PRATICHE')];
      check(boss === '0 | true | Amministratore,Agente,Gestore utenti' && agent === '3 | false | Agente,Gestore utenti', 'gestore: nessuna azione su un amministratore, solo i ruoli che può dare', `${boss} — ${agent}`);
      // Le voci di «Altre azioni» sono in pagina solo a menu aperto
      const actions = async (name) => {
        const row = `[...document.querySelectorAll('main tbody tr')].find((x) => x.innerText.includes('${name}'))`;
        await p.eval(`${row}.querySelector('button[popovertarget]').click()`);
        await p.until(`${row}.querySelectorAll('[popover] button').length > 0`, 'menu aperto');
        const items = await p.eval(`[...${row}.querySelectorAll('[popover] button')].map((b) => b.textContent).join()`);
        await p.eval(`${row}.querySelector('[popover]').hidePopover()`);
        return items;
      };
      const [other, self] = [await actions('TANTE PRATICHE'), await p.eval("[...document.querySelectorAll('main tbody tr')].find((x) => x.innerText.includes('GESTORE PROVA')).querySelectorAll('button[popovertarget]').length")];
      check(other === 'Disattiva,Elimina' && self === 0, 'gestore: niente nuova password per un agente di cui non vede i clienti, e per sé solo la scheda', `${other} — ${self}`);
      check(await p.eval("!!__t.link('Utenti') && !!__t.button('Ruoli e permessi') && !__t.button('Passaggio clienti')"), 'gestore: Passaggio clienti non si vede');
      await p.goto(`${srv.base}/impostazioni/utenti#passaggio`);
      check(await p.eval("__t.text().includes('La parte di pagina chiesta non c') && !__t.text().includes('Passaggio clienti') && !__t.text().includes('Trasferisci tutto il portafoglio')"), 'gestore: Passaggio clienti non si apre nemmeno dall\'indirizzo', await p.eval("document.querySelector('main').innerText.slice(0, 200)"));
      check(p.errors.length === 0, 'gestore: nessun errore JavaScript', p.errors[0]);
    }),

    group('Backoffice', async () => {
      const add = async (username, fullName, role) => {
        const { user } = (await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName, roleId: await roleId(A, role) })).body;
        const s = session(srv.base, 'UiTest/1.0');
        await s.login(username, 'AgenteProva2027', PASSWORD);
        return Object.assign(s, { id: user.id });
      };
      await add('sportello', 'Sportello Prova', 'backoffice');
      const [gives, takes] = [await add('cedente', 'CEDENTE PROVA', 'agent'), await add('ricevente', 'RICEVENTE PROVA', 'agent')];
      const { client } = (await gives.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PASSAMANO', nome: 'PROVA' })).body;
      const p = await browser.newPage();
      await p.signIn(srv.base, 'sportello', PASSWORD);
      await p.goto(`${srv.base}/impostazioni/profilo`);
      // La linguetta Utenti contiene anche il passaggio dei clienti: chi può solo quello la apre lì e non vede altro
      await p.click('link', 'Utenti');
      await p.see('Trasferisci tutto il portafoglio');
      check(await p.eval("location.pathname === '/impostazioni/utenti' && !__t.button('Elenco degli utenti') && !__t.button('Ruoli e permessi')"), 'backoffice: tra le impostazioni c\'è Passaggio clienti, non l\'elenco degli utenti');
      await p.until(`[...(__t.field('Da')?.options || [])].some((o) => o.value === '${gives.id}')`, 'Passaggio clienti aperto');
      const asks = async () => {
        for (const [label, id] of [['Da', gives.id], ['A', takes.id]]) await p.eval(`__t.choose(document.querySelector('main select[aria-label="${label}"]'), '${id}')`);
        await p.click('button', 'Trasferisci');
        await p.until("!!document.querySelector('dialog[open]')", 'conferma del passaggio');
        return p.eval("document.querySelector('dialog[open]').innerText");
      };
      const plain = await asks();
      await p.click('button', 'Annulla');
      await p.eval("document.querySelector('main form input[type=checkbox]').click()");
      const withMandates = await asks();
      check(!plain.includes('password') && withMandates.includes('Nome utente e password del portale non passano: RICEVENTE PROVA dovrà accedere con i suoi'), 'passaggio con i mandati: la conferma avvisa della password del portale', withMandates);
      // Rifiuto perché il portale si sta aggiornando (simulato: l'aggiornamento vero è nei moduli privati, il server è provato in portfolio-portal.test.ts)
      const busy = 'Il portale «Portale Prova» si sta aggiornando per CEDENTE PROVA: riprova quando l\'aggiornamento è finito. Non è stato spostato niente.';
      await p.eval(`(() => { const real = window.fetch; window.fetch = (url, o) => (String(url).includes('/transfer-portfolio')
        ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify({ error: busy }))}, { status: 409, headers: { 'Content-Type': 'application/json' } }))
        : real(url, o)); })()`);
      await p.click('button', 'Conferma');
      await p.see(busy);
      const kept = await p.eval(`[...['Da', 'A'].map((l) => document.querySelector('main select[aria-label="' + l + '"]').value), document.querySelector('main form input[type=checkbox]').checked, __t.field('Da').selectedOptions[0].textContent, __t.text().includes('Trasferiti')].join()`);
      check(kept === `${gives.id},${takes.id},true,CEDENTE PROVA (1),false`, 'passaggio rifiutato: il motivo si legge, le scelte restano e niente risulta spostato', kept);
      // Scheda già aperta mentre il cliente passa a un altro: salvandola non torna indietro
      await p.goto(`${srv.base}/clienti/${client.id}`);
      await p.see('Agente titolare: CEDENTE PROVA');
      check(await p.eval("![...document.querySelectorAll('main select')].some((s) => [...s.options].some((o) => o.textContent.includes('CEDENTE PROVA')))"), 'scheda cliente: l\'agente si legge soltanto');
      await A.call('PATCH', `/api/clients/${client.id}/assign`, { assignedAgentId: takes.id });
      await p.fill('Nome', 'PROVATO');
      await p.click('button', 'Salva');
      await p.click('button', 'Salva comunque');
      await p.see('Anagrafica salvata.');
      const now = (await A.call('GET', `/api/clients/${client.id}`)).body.client;
      check(now.nome === 'PROVATO' && now.assignedAgentId === takes.id, 'scheda cliente: salvata, il cliente resta al nuovo agente', `${now.nome} ${now.assignedAgentId}`);
      check(p.errors.length === 0, 'backoffice: nessun errore JavaScript', p.errors[0]);
    }),

    group('Moduli', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      // Cliente nuovo: errore sotto il campo, poi salvato con Invio
      await p.goto(`${srv.base}/clienti`);
      await p.click('button', 'Nuovo cliente');
      check(await p.eval("__t.field('Cognome').placeholder.startsWith('Es. ')"), 'cliente nuovo: esempio nel campo vuoto');
      await p.fill('Cognome', 'Collaudo');
      await p.fill('Nome', 'Ada');
      await p.fill('Cellulare', '3331234567');
      await p.fill('Codice fiscale', 'RSSMRA80A01F205A');
      await p.press('Enter');
      await p.until("__t.field('Codice fiscale')?.getAttribute('aria-invalid') === 'true'", 'errore sotto il codice fiscale');
      check(true, 'cliente nuovo: codice fiscale sbagliato segnalato sotto il campo');
      await p.fill('Codice fiscale', '');
      await p.press('Enter');
      // Dato mancante: si può tornare indietro o andare avanti
      await p.see('Mancano alcuni dati');
      check(await p.eval("[...document.querySelectorAll('dialog[role=alertdialog] li')].map((x) => x.textContent).join() === 'Codice fiscale'"), 'cliente nuovo: elenco di ciò che manca');
      await p.click('button', 'Torna a completare');
      check(await p.eval("__t.field('Cognome')?.value === 'COLLAUDO'"), 'cliente nuovo: tornando a completare i dati restano');
      await p.press('Enter');
      await p.click('button', 'Salva comunque');
      await p.until("/^\\/clienti\\/\\d+$/.test(location.pathname)", 'scheda aperta');
      const id = await p.eval("Number(location.pathname.split('/').pop())");
      const saved = async () => (await A.call('GET', `/api/clients/${id}`)).body.client;
      check((await saved()).cognome === 'COLLAUDO', 'cliente nuovo: salvato con Invio');
      // Scheda cliente: modifica, uscita con conferma, salvataggio
      await p.settled();
      await p.fill('Cellulare', '3337654321');
      await p.click('link', 'Oggi');
      await p.see('Modifiche non salvate');
      await p.click('button', 'Annulla');
      check(await p.eval(`location.pathname === '/clienti/${id}' && __t.field('Cellulare').value === '3337654321'`), 'uscita annullata: la modifica resta');
      await p.click('button', 'Salva');
      await p.click('button', 'Salva comunque');
      // La barra con Salva c'è solo con modifiche da salvare: sparisce quando ha finito
      await p.until("!__t.button('Salva')", 'scheda salvata');
      check((await saved()).cellulare === '3337654321', 'scheda cliente: salvata con i dati mancanti confermati');
      check(await p.eval("__t.field('Tipo').value === ''"), 'scheda cliente: tipo di documento vuoto finché non si sceglie');
      await p.fill('Cellulare', '3337654322');
      await p.click('button', 'Salva');
      await p.until("!__t.button('Salva')", 'scheda salvata di nuovo');
      check((await saved()).cellulare === '3337654322', 'scheda cliente: stessi dati mancanti, la domanda non si ripete');
      // Scheda cliente: solo linguette sulla stessa pagina (niente stepper separato)
      check(await p.eval("[...document.querySelectorAll('.app-topbar [aria-label=\"Scheda cliente\"] button')].map((x) => x.textContent.trim().replace(/\\s*\\(\\d+\\)$/, '')).join() === 'Anagrafica,Forniture,Pratiche,Tutti gli allegati,Note e cronologia'"), 'linguette della scheda: navigazione unica sulla stessa pagina');
      check(await p.eval("!document.querySelector('main nav[aria-label=\"Passi della pratica\"]')"), 'scheda cliente: stepper rimosso');
      // Pratica nuova: fornitore da scegliere, stato già in bozza
      await p.goto(`${srv.base}/clienti/${id}/pratiche`);
      await p.click('button', 'Nuova pratica');
      check(await p.eval("__t.field('Fornitore').value === '' && __t.field('Stato').value === 'BOZZA'"), 'pratica nuova: fornitore da scegliere, stato bozza');
      await p.click('button', 'Crea pratica');
      check((await contracts()).every((x) => x.clientId !== id), 'pratica nuova: senza fornitore non si salva');
      await p.choose('Fornitore', String(suppliers[0].id));
      await p.click('button', 'Crea pratica');
      await p.see('Mancano alcuni dati');
      await p.click('button', 'Salva comunque');
      await p.see('Pratica creata.');
      const draft = (await contracts()).find((x) => x.clientId === id);
      check(draft?.status === 'BOZZA' && draft.supplierName === suppliers[0].name, 'pratica nuova: dati mancanti confermati, salvata come bozza', JSON.stringify(draft));
      // Senza alcun nome: scheda da completare, segnalata nei passi
      await p.goto(`${srv.base}/clienti`);
      await p.click('button', 'Nuovo cliente');
      await p.click('button', 'Crea e apri la scheda');
      await p.click('button', 'Salva comunque');
      await p.until(`/^\\/clienti\\/\\d+$/.test(location.pathname) && location.pathname !== '/clienti/${id}'`, 'scheda senza nome aperta');
      await p.see('CLIENTE DA COMPLETARE');
      await p.see('Da completare');
      const blank = await p.eval("Number(location.pathname.split('/').pop())");
      const named = (await A.call('PUT', `/api/clients/${blank}`, { cognome: 'Trovato', nome: 'Dopo' })).body.client;
      check(named.displayName === 'TROVATO DOPO', 'scheda senza nome: il nome scritto dopo sostituisce quello provvisorio', named.displayName);
      await A.call('DELETE', `/api/clients/${blank}`);
      // Modifica rapida di una pratica da Scadenze
      await p.goto(`${srv.base}/pratiche/scadenze`);
      const first = await p.eval("document.querySelector('main tbody a').textContent");
      await p.click('button', 'Modifica');
      await p.until("!!__t.field('Stato')", 'pannello di modifica');
      await openParts(p);
      await p.fill('Provvigione attesa €', '1234.5');
      await p.fill('Note', 'Nota di collaudo');
      await p.click('button', 'Salva');
      await p.until("!document.querySelector('dialog[open]')", 'pannello di modifica chiuso');
      await p.see('Pratica aggiornata.');
      const row = (await contracts()).find((x) => x.notes === 'NOTA DI COLLAUDO');
      check(row?.commissionExpected === 1234.5 && row.clientName === first, 'modifica rapida: importo e note salvati sulla pratica giusta', `${first} ${row?.clientName}`);
      await p.goto(`${srv.base}/pratiche`);
      check(await p.eval("__t.text().includes('1.234,50 €')"), 'importi da 1.000 a 9.999 con il punto delle migliaia');
      // Chiusura con Esc di un pannello modificato: chiede conferma
      await p.click('button', 'Modifica');
      await p.fill('Note', 'Da non salvare');
      await p.press('Escape');
      await p.see('Chiudendo il pannello le modifiche vanno perse.');
      await p.click('button', 'Chiudi senza salvare');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      check(!(await contracts()).some((x) => x.notes === 'Da non salvare'), 'pannello chiuso con Esc: niente salvato');
      check(p.errors.length === 0, 'moduli: nessun errore JavaScript', p.errors[0]);
    }),

    group('Registro compensi', async () => {
      const entry = async () => (await A.call('GET', '/api/earnings?year=2026')).body.entries.find((e) => e.principalName === 'MANDANTE DI PROVA');
      const closed = (what) => p.until("!document.querySelector('dialog[open]')", what);
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/provvigioni/compensi`);
      await p.click('button', 'Nuovo compenso');
      await p.fill('Mandante / Preponente', 'MANDANTE DI PROVA');
      await p.eval("(() => { const e = __t.field('Data incasso'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '2026-05-10'); e.dispatchEvent(new Event('input', { bubbles: true })); })()");
      await p.fill('Imponibile (€)', 'mille');
      await p.click('button', 'Salva');
      await p.see('Importo non valido: mille');
      check(!(await entry()), 'compenso con un importo illeggibile: non si salva');
      await p.fill('Imponibile (€)', '1.250,50');
      await p.fill('IVA (€)', '1.000');
      check(await p.eval("__t.field('Netto (€)').value === '2250.5'"), 'compenso: il netto proposto legge le migliaia', await p.eval("__t.field('Netto (€)').value"));
      await p.click('button', 'Salva');
      await closed('compenso salvato');
      const made = await entry();
      check(made?.taxableAmount === 1250.5 && made.vatAmount === 1000 && made.netAmount === 2250.5, 'compenso: importi salvati come scritti', JSON.stringify(made));

      await p.goto(`${srv.base}/provvigioni/compensi`);
      await p.choose('Anno fiscale', '2026');
      await p.see('MANDANTE DI PROVA');
      await p.click('css', 'button[aria-label="Modifica"]');
      // L'allegato dice con quali dati è stata aperta la pagina, come ogni altro salvataggio, e da solo non è una modifica da salvare
      await p.eval("(() => { const real = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/attachment')) window.__sent = new Headers(o.headers).get('X-Wattly-Data') ?? 'manca'; return real(u, o); }; })()");
      const file = path.join(DATA, 'allegato_compenso.pdf');
      fs.writeFileSync(file, '%PDF-1.4 prova');
      await p.upload('dialog[open] input[type=file]', [file]);
      await p.see('Allegato caricato');
      check(await p.eval("window.__sent === '0'"), 'allegato del compenso: dice con quali dati è stata aperta la pagina', await p.eval('window.__sent'));
      await p.press('Escape');
      await closed('pannello chiuso senza domande');
      await p.click('css', 'button[aria-label="Modifica"]');
      await p.fill('Note', 'Da non salvare');
      await p.press('Escape');
      await p.see('Chiudendo il pannello le modifiche vanno perse.');
      await p.click('button', 'Chiudi senza salvare');
      await closed('pannello modificato chiuso');

      await p.click('css', 'button[aria-label="Elimina"]');
      await p.see('Eliminare questo compenso?');
      await p.press('Escape');
      await closed('eliminazione annullata');
      check(Boolean(await entry()), 'compenso: senza conferma non si elimina');
      await p.click('css', 'button[aria-label="Elimina"]');
      await p.see('Eliminare questo compenso?');
      await p.click('css', 'dialog[role=alertdialog] button:last-of-type');
      await p.see('Voce eliminata');
      check(!(await entry()), 'compenso: eliminato dopo la conferma');
      check(p.errors.length === 0, 'registro compensi: nessun errore JavaScript', p.errors[0]);
    }),

    group('Ricerca e contatori', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      const badge = (path) => p.eval(`document.querySelector('.app-topbar [role=navigation] a[href="${path}"] [title]')?.title`);
      // Gli altri gruppi intanto creano e cambiano pratiche: il confronto vale solo se i numeri del server sono gli stessi prima e dopo la lettura
      const counted = async () => { const { contactCount, koCount } = (await A.call('GET', '/api/dashboard/today')).body; return `Forniture da ricontattare: ${contactCount},Pratiche KO: ${koCount}`; };
      let today = '', inMenu = '', shown = [];
      for (let i = 0, still = false; i < 15 && !still; i++) {
        today = await counted();
        await p.goto(`${srv.base}/pratiche`);
        await p.until("document.querySelectorAll('.app-sidebar nav > div > div > a[href=\"/pratiche\"] [title]').length === 2 && !!document.querySelector('.app-topbar [role=navigation] a[href=\"/pratiche/scadenze\"] [title]')", 'contatori nel menu e nelle linguette');
        inMenu = await p.eval("[...document.querySelectorAll('.app-sidebar nav > div > div > a[href=\"/pratiche\"] [title]')].map((x) => x.title).sort().join()");
        shown = [await badge('/pratiche/scadenze'), await badge('/pratiche')];
        still = today === await counted();
      }
      check(shown.join() === inMenu, 'menu: la voce Pratiche porta i numeri delle sue linguette', `${inMenu} | ${shown.join()}`);
      check(shown.join() === today, 'menu: contatori uguali a Oggi', `${shown.join()} | ${today}`);
      // Ctrl+K, parole in ordine inverso, Invio sul primo risultato
      const target = clients.find((x) => x.clientType === 'PRIVATE');
      await p.press('k', { ctrl: true });
      await p.fill('Cerca nel gestionale', `${target.nome} ${target.cognome}`);
      await p.until(`document.querySelector('dialog [role=option]')?.textContent.includes(${JSON.stringify(target.displayName)})`, 'cliente trovato');
      await p.press('Enter');
      await p.until(`location.pathname === '/clienti/${target.id}' && !document.querySelector('dialog[open]')`, 'scheda aperta dalla ricerca');
      check(true, 'ricerca con Ctrl+K: cliente aperto con Invio');
      // Dalla scheda di un cliente alla pratica di un altro: si apre la pratica giusta
      const other = (await contracts()).find((x) => x.clientId !== target.id && x.clientType === 'BUSINESS');
      await p.settled();
      await p.click('button', 'Cerca');
      await p.fill('Cerca nel gestionale', other.clientName);
      await p.until("document.querySelectorAll('dialog [role=group]').length >= 2", 'pratiche trovate');
      await p.eval(`[...document.querySelectorAll('dialog [role=group]')].find((g) => g.getAttribute('aria-label') === 'Pratiche').querySelector('[role=option]').click()`);
      await p.until(`location.pathname === '/clienti/${other.clientId}/pratiche' && document.querySelector('dialog[open]')?.textContent.includes(${JSON.stringify(other.clientName)})`, 'pratica aperta');
      check(true, 'ricerca: da un cliente alla pratica di un altro');
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      // Pagine, anche una parte di una pagina, e nessun risultato
      await p.press('k', { ctrl: true });
      for (const [text, page, at] of [['raccolta dati', 'Scheda raccolta dati', '/pratiche/moduli?modulo=scheda'], ['piani portale', 'Piani dal portale', '/provvigioni/piani#portale']]) {
        await p.fill('Cerca nel gestionale', text);
        await p.until(`document.querySelector('dialog [role=option]')?.textContent.startsWith('${page}')`, `${page} trovata`);
        await p.eval("document.querySelector('dialog [role=option]').click()");
        await p.until(`location.pathname + location.search + location.hash === '${at}' && !document.querySelector('dialog[open]')`, `${page} aperta`);
        await p.settled();
        await p.press('k', { ctrl: true });
      }
      await p.fill('Cerca nel gestionale', 'registro attività');
      await p.until("document.querySelector('dialog [role=option]')?.textContent.startsWith('Registro attività')", 'pagina trovata');
      await p.fill('Cerca nel gestionale', 'zzz niente');
      await p.see('Nessun risultato per «zzz niente».');
      check(p.errors.length === 0, 'ricerca: pagine del gestionale e loro parti, nessun risultato spiegato', p.errors[0]);
    }),

    group('Dati del portale', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/portali/pratiche`);
      const rows = () => p.eval("document.querySelectorAll('main tbody tr td:nth-child(3) .font-semibold').length");
      await p.until("document.querySelectorAll('main tbody tr td:nth-child(3) .font-semibold').length === 50", 'prime 50 righe del portale');
      // Altri gruppi aggiungono intanto righe loro, anche KO: la ricerca sul codice lascia solo quelle di portalData
      await p.fill('Cerca pratiche', 'PRT-');
      await p.click('button', 'KO');
      await p.until("document.querySelectorAll('main tbody tr td:nth-child(3) .font-semibold').length === 15", 'solo le KO');
      check(await p.eval("__t.text().includes('prima: In lavorazione')"), 'pratiche del portale: elenco, filtro KO e stato precedente', await rows());
      await p.goto(`${srv.base}/provvigioni/piani`);
      const mandante = `document.querySelector('select[aria-label="Fornitore"]')`;
      await p.until(`!!${mandante}`, 'mandanti dei piani');
      await p.eval(`__t.choose(${mandante}, 'Mandante Uno')`);
      await p.see('Offerta 2');
      check(await p.eval("!__t.text().includes('Offerta 1 ')") && p.errors.length === 0, 'piani dal portale: offerte del mandante scelto', p.errors[0]);
      // Scelte ricordate di un mandante non più mostrato: si aprono tutti i fornitori con tutte le offerte
      // (uscendo dalla pagina si salvano le scelte in attesa: le si cambia dopo)
      await p.goto(`${srv.base}/provvigioni`);
      await p.eval(`Promise.all([['gestore', 'Mandante Sparito'], ['profilo', 'Profilo Sparito']].map(([k, value]) =>
        fetch('/api/preferences/filter.commissions.' + k, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }) })))`);
      await p.goto(`${srv.base}/provvigioni/piani`);
      await p.until(`${mandante}?.value === ''`, 'tutti i fornitori al posto di quello sparito');
      check(await p.eval(`document.querySelector('select[aria-label="Profilo"]').value === '' && __t.text().includes('Offerta 2') && __t.text().includes('Offerta 3')`), 'piani dal portale: mandante e profilo ricordati ma spariti non svuotano la tabella');
      // Tabelle interne: le colonne scelte restano dopo il ricaricamento
      await p.goto(`${srv.base}/provvigioni`);
      const volumes = "[...document.querySelectorAll('main table')].find((x) => x.caption?.textContent === 'Per agenzia, mandato e fornitore')";
      const heads = () => p.eval(`[...${volumes}.querySelectorAll('th')].map((x) => x.textContent.trim()).join('|')`);
      const before = await heads();
      await p.click('button', 'Colonne');
      await p.eval("document.getElementById('col-ko').click()");
      await p.until(`![...${volumes}.querySelectorAll('th')].some((x) => x.textContent.trim() === 'KO')`, 'colonna tolta');
      await p.settled();
      await p.goto(`${srv.base}/provvigioni`);
      const after = await heads();
      check(before.includes('KO') && !after.includes('KO') && after.includes('Pagate'), 'Riepilogo: colonne scelte ricordate', `${before} → ${after}`);
    }),

    group('Piani e azioni degli elenchi', async () => {
      {
        // «Esporta questa vista»: tutte le righe filtrate, con le colonne che si vedono, come sono scritte
        const p = await browser.newPage();
        await p.signIn(srv.base, 'colori', PASSWORD);
        for (const [url, minimum] of [['/clienti', 2], ['/pratiche', 2], ['/fornitori/mandati', 1]]) {
          await p.goto(`${srv.base}${url}`);
          await p.see('Esporta questa vista');
          await p.settled();
          await p.eval("window.__sent = null; if (!window.__fetch) { window.__fetch = window.fetch; window.fetch = async (u, o) => { const r = await window.__fetch(u, o); if (String(u).includes('/export/table')) window.__sent = { ...JSON.parse(o.body), status: r.status, type: r.headers.get('content-type') }; return r; }; } true");
          await p.click('button', 'Esporta questa vista');
          await p.click('button', 'Excel, righe e colonne che vedi');
          await p.until('window.__sent', `${url}: file esportato`);
          const got = await p.eval(`(() => {
            const heads = [...document.querySelectorAll('main table:not([hidden]) thead th')].map((x) => x.innerText.trim()).filter(Boolean);
            const first = [...document.querySelectorAll('main table:not([hidden]) tbody tr')][0].innerText.replace(/\\s+/g, ' ');
            return { ok: __sent.status === 200 && __sent.type.includes('spreadsheet'), columns: __sent.columns.every((x) => heads.includes(x)) && __sent.columns.length > 2, rows: __sent.rows.length, shown: document.querySelectorAll('main table:not([hidden]) tbody tr').length, name: first.includes(String(__sent.rows[0].find((x) => typeof x === 'string' && x.length > 3)).split(' ')[0]), left: !document.querySelector('main table[hidden]') };
          })()`);
          check(got.ok && got.columns && got.rows >= got.shown && got.rows >= minimum && got.name && got.left, `${url}: «Esporta questa vista» scarica righe e colonne che si vedono`, JSON.stringify(got));
        }
      }
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'capoazioni', password: 'AgenteProva2027', fullName: 'CAPO AZIONI', roleId: await roleId(A, 'admin') });
      for (const [username, role] of [['agenteazioni', 'agent'], ['ufficioazioni', 'backoffice']]) await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: username, roleId: await roleId(A, role) });
      for (const username of ['capoazioni', 'agenteazioni', 'ufficioazioni']) {
        await session(srv.base, 'UiTest/1.0').login(username, 'AgenteProva2027', PASSWORD);
        const bad = [];
        for (const [width, mobile] of [[1920, false], [375, true]]) {
          const p = await controlledPage(username, { width, height: 780, mobile });
          const head = "[...document.querySelector('.app-topbar > div:last-child > div:last-child').querySelectorAll('a, button')].filter((x) => x.checkVisibility() && !x.closest('[popover]')).map((x) => x.getAttribute('aria-label') || x.textContent.trim()).join()";
          const wide = "Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('.app-topbar > div:last-child > div:last-child a, .app-topbar > div:last-child > div:last-child button, main button, main a')].filter((x) => x.checkVisibility() && x.closest('.contents')).map((x) => x.getBoundingClientRect().right)) - innerWidth > 1";
          for (const [url, label, to, wanted] of [
            ['/clienti', 'Importa', '/clienti/importa', mobile ? 'Altre azioni,Scheda PDF,Da bolletta,Nuovo cliente' : 'Importa,Esporta tutto,Scheda PDF,Da bolletta,Nuovo cliente'],
            ['/pratiche', 'Aggiorna da file', '/pratiche/aggiorna-da-file', mobile ? 'Altre azioni,Nuova pratica' : 'Aggiorna da file,Esporta tutto,Nuova pratica']
          ]) {
            await p.goto(srv.base + url);
            const shown = await p.eval(head);
            if (shown !== wanted) bad.push(`${url} a ${width} px: ${shown}`);
            if (await p.eval(wide)) bad.push(`${url} a ${width} px: scorre di lato`);
            const folded = shown.startsWith('Altre azioni');
            await p.click('button', folded ? 'Altre azioni' : 'Esporta tutto');
            await p.until("!!__t.button('Tutto l\\'archivio in Excel') && !!__t.button('Tutto l\\'archivio in CSV')", 'formati da scaricare');
            if (await p.eval("(() => { const r = document.querySelector('.app-topbar [popover]:popover-open, main [popover]:popover-open').getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1; })()")) bad.push(`${url} a ${width} px: menu fuori dallo schermo`);
            if (!folded) await p.press('Escape');
            await p.click('link', label);
            await p.until(`location.pathname + location.hash === '${to}'`, `${label}: pagina aperta`);
            await p.settled();
            if (await p.eval("/Pagina non trovata|Non puoi aprire/.test(__t.text())")) bad.push(`${to}: non si apre`);
          }
          // Pratiche dal portale ha «Aggiorna da file» che riporta indietro lì
          await p.goto(`${srv.base}/portali/pratiche`);
          if (await p.eval("!!__t.link('Aggiorna da file')")) {
            await p.click('link', 'Aggiorna da file');
            await p.until("location.pathname === '/pratiche/aggiorna-da-file' && location.search === '?da=portale'", 'Aggiorna da file da Pratiche dal portale');
            // La pagina si carica a parte: su un PC lento può sembrare ferma prima che il link sia arrivato
            if (!(await p.until("!!__t.link('Torna a Pratiche dal portale')", 'link di ritorno').catch(() => false))) bad.push(`/portali/pratiche a ${width} px: manca il link di ritorno`);
          }
          // Piani: una pagina sola, divisa per origine
          await p.goto(`${srv.base}/provvigioni/piani`);
          const titles = () => p.eval("[...document.querySelectorAll('main h2')].map((x) => x.textContent).join()");
          if (await titles() !== 'Piani scritti a mano,Piani dal portale') bad.push(`Piani a ${width} px: ${await titles()}`);
          if (await p.eval(wide)) bad.push(`Piani a ${width} px: scorre di lato`);
          if (p.errors.length) bad.push(p.errors[0]);
        }
        check(bad.length === 0, `${username}: Importa, Aggiorna da file ed Esporta dagli elenchi e i piani per origine, su PC e a 375 px`, bad.join('; '));
      }
      // Una parte che non si carica non nasconde l'altra
      const p = await controlledPage('capoazioni');
      const seen = async (fail) => {
        await p.goto(`${srv.base}/provvigioni`);
        await p.eval(`window.__fail = ${fail}; true`);
        await p.click('link', 'Piani');
        await p.until("document.querySelectorAll('main h2').length === 2 && !!__t.button('Riprova')", 'una parte in errore');
        await p.settled();
        const parts = await p.eval("[...document.querySelectorAll('main h2')].map((h) => h.textContent + ': ' + (h.closest('section').textContent.includes('Errore di prova') ? 'errore' : 'letta')).join()");
        await p.eval('window.__fail = null; true');
        await p.click('button', 'Riprova');
        await p.until("!__t.text().includes('Errore di prova')", 'caricata con Riprova');
        return parts;
      };
      const failed = [await seen('/commission-plans/'), await seen('/portal.commissions/')];
      check(failed.join(' | ') === 'Piani scritti a mano: errore,Piani dal portale: letta | Piani scritti a mano: letta,Piani dal portale: errore', 'Piani: una parte che non si carica lo dice e lascia in uso l\'altra', failed.join(' | '));
      // Dallo spazio di un'agenzia si arriva alla parte del portale, in vista anche se quella sopra è lunga
      await p.size(1280, 420);
      await p.goto(`${srv.base}/provvigioni/piani#portale`);
      await p.see('Offerta');
      const top = await p.eval("(() => { const r = [...document.querySelectorAll('main h2')].find((h) => h.textContent === 'Piani dal portale').getBoundingClientRect(); return [Math.round(r.top), r.top >= 0 && r.bottom <= innerHeight].join(); })()");
      check(top.endsWith('true'), 'Piani: il collegamento alla parte del portale la porta in vista', top);
      check(p.errors.length === 0, 'Piani: nessun errore JavaScript', p.errors[0]);
    }),

    group('Allegati', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      const bill = path.join(DATA, 'Bolletta perché è di prova.pdf');
      fs.writeFileSync(bill, await fakeBillPdf({ name: 'ADA ALLEGATI', cf: '', pod: 'IT001E99887766', pdr: '00889988776655' }));
      const id = clients[2].id;
      await p.goto(`${srv.base}/clienti/${id}/allegati`);
      await p.choose('Tipo di documento', 'BOLLETTA_LUCE');
      await p.fill('Testo aggiuntivo nel nome file (facoltativo)', 'perché è di prova');
      await p.upload('main input[type=file][accept*=xlsx]', [bill]);
      await p.until("[...document.querySelectorAll('main tbody')].some((b) => b.textContent.includes('BOLLETTA_LUCE - perché è di prova.pdf'))", 'allegato in elenco');
      const { media } = (await A.call('GET', `/api/clients/${id}`)).body;
      check(media.some((m) => m.originalName === 'BOLLETTA_LUCE - perché è di prova.pdf'), 'allegato caricato, nome standard con accenti intatto');
      await p.click('button', 'Anteprima BOLLETTA_LUCE');
      const type = await p.eval("fetch(document.querySelector('dialog [data-pdf-src]').getAttribute('data-pdf-src')).then((r) => r.status + ' ' + r.headers.get('content-type'))");
      check(type === '200 application/pdf', 'anteprima PDF: finestra aperta e file servito', type);
      await p.press('Escape');
      // Foto HEIC: al posto dell'immagine che il browser non disegna, quella convertita; se è danneggiata, il motivo.
      // Attese lunghe: su un PC lento la conversione aspetta il suo turno
      const [photo, broken] = [path.join(DATA, 'Foto di prova.heic'), path.join(DATA, 'Rotta di prova.heic')];
      fs.writeFileSync(photo, fakeHeic());
      fs.writeFileSync(broken, 'non una foto vera');
      await p.choose('Tipo di documento', 'ALTRO');
      await p.fill('Testo aggiuntivo nel nome file (facoltativo)', 'HEIC di prova');
      await p.upload('main input[type=file][accept*=xlsx]', [photo, broken]);
      await p.until("__t.text().includes('ALTRO - HEIC di prova (1).heic') && __t.text().includes('ALTRO - HEIC di prova (2).heic')", 'foto HEIC in elenco');
      await p.click('button', 'Anteprima ALTRO - HEIC di prova (1).heic');
      await p.until("document.querySelector('dialog img')?.naturalWidth === 160", 'foto HEIC disegnata', 90000);
      check(true, 'foto HEIC: anteprima disegnata nella finestra');
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'anteprima chiusa');
      await p.click('button', 'Anteprima ALTRO - HEIC di prova (2).heic');
      await p.until("document.querySelector('dialog [role=alert]')?.textContent.includes('danneggiata')", 'spiegazione della foto danneggiata', 90000);
      check(!(await p.eval("!!document.querySelector('dialog img')")), 'foto HEIC danneggiata: spiegazione, niente immagine rotta');
      await p.press('Escape');
      await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
      await p.upload('main input[type=file]', [bill]);
      await p.until("[...document.querySelectorAll('main input')].some((e) => e.value === 'IT001E99887766')", 'POD letto dalla bolletta', 60000);
      check(await p.eval("__t.field('Tipo di documento').value") === 'BOLLETTA_LUCE', 'nuovo cliente da bolletta: il tipo di documento lo propone la lettura');
      check(p.errors.length === 0, 'nuovo cliente da bolletta: POD letto e proposto', p.errors[0]);
      // Carta d'identità di un cliente che c'è già: allegata alla sua scheda con nome standard
      const holder = clients.filter((x) => x.clientType === 'PRIVATE' && x.codiceFiscale).at(-1);
      const { PDFDocument, StandardFonts } = requireServer('pdf-lib');
      const card = await PDFDocument.create();
      const page = card.addPage([595, 842]);
      const font = await card.embedFont(StandardFonts.Helvetica);
      ["REPUBBLICA ITALIANA - CARTA D'IDENTITA", `Codice fiscale: ${holder.codiceFiscale}`, 'Numero CA12345AB', 'Scadenza 01/01/2032'].forEach((line, i) => page.drawText(line, { x: 40, y: 800 - i * 22, size: 11, font }));
      const identity = path.join(DATA, 'identita-di-prova.pdf');
      fs.writeFileSync(identity, await card.save());
      await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
      await p.upload('main input[type=file]', [identity]);
      await p.until("!!__t.button('Allega il documento a questa scheda')", 'carta d\'identità di un cliente presente', 60000);
      await p.fill('Testo aggiuntivo nel nome file (facoltativo)', 'Fronte retro 2026');
      await p.click('button', 'Allega il documento a questa scheda');
      await p.see('Documento allegato alla scheda esistente.');
      const attached = (await A.call('GET', `/api/clients/${holder.id}`)).body.media.find((m) => m.originalName === 'CARTA_IDENTITA - Fronte retro 2026.pdf');
      check(attached?.category === 'CI_FRONTE_RETRO', 'carta d\'identità allegata: classificata e rinominata standard', attached?.category);
      // Cliente nuovo dalla carta d'identità, con la fornitura scritta a mano: resta un documento d'identità
      const fresh = await PDFDocument.create();
      const sheet = fresh.addPage([595, 842]);
      const plain = await fresh.embedFont(StandardFonts.Helvetica);
      ["REPUBBLICA ITALIANA - CARTA D'IDENTITA", 'Numero CA99887CD', 'Scadenza 01/01/2032'].forEach((line, i) => sheet.drawText(line, { x: 40, y: 800 - i * 22, size: 11, font: plain }));
      const newCard = path.join(DATA, 'identita-nuova.pdf');
      fs.writeFileSync(newCard, await fresh.save());
      await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
      await p.upload('main input[type=file]', [newCard]);
      await p.until("!!__t.field('Fornitura 1: codice')", 'modulo del nuovo cliente', 60000);
      await p.fill('Cognome', 'Documentato');
      await p.fill('Fornitura 1: codice', 'IT001E55554444');
      await p.click('button', 'Crea cliente e archivia il documento');
      await p.click('button', 'Salva comunque');
      await p.until("/^\\/clienti\\/\\d+$/.test(location.pathname)", 'scheda creata');
      const newId = Number(await p.eval("location.pathname.split('/')[2]"));
      const filed = (await A.call('GET', `/api/clients/${newId}`)).body.media[0];
      check(filed?.category === 'CI_FRONTE_RETRO' && filed?.originalName === 'CARTA_IDENTITA.pdf' && !filed.supplyPointId, 'cliente nuovo da carta d\'identità: archiviata standard tra i documenti d\'identità', `${filed?.category} ${filed?.originalName} ${filed?.supplyPointId}`);
      await A.call('DELETE', `/api/clients/${newId}`);
    }),

    group('Documenti: PDF unico e copri', async () => {
      const { PDFDocument, StandardFonts } = requireServer('pdf-lib');
      const { getDocument } = await import(pathToFileURL(requireServer.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
      const id = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'FASCICOLO', nome: 'PROVA' })).body.client.id;
      const attach = async (name, pages) => {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        for (let i = 1; i <= pages; i++) doc.addPage([595, 842]).drawText(`${name} pagina ${i}`, { x: 40, y: 800, size: 12, font });
        const bytes = Buffer.from(await doc.save());
        const form = new FormData();
        form.append('clientId', String(id));
        form.append('files', new Blob([bytes], { type: 'application/pdf' }), `${name}.pdf`);
        const r = await A.call('POST', '/api/media/upload', form);
        return { bytes, name: `${name}.pdf`, status: r.status };
      };
      const [one, two] = [await attach('primo', 1), await attach('secondo', 2)];
      const media = async () => (await A.call('GET', `/api/clients/${id}`)).body.media;
      const saved = async (name) => {
        const m = (await media()).find((x) => x.originalName === name);
        return m && (await A.call('GET', `/api/media/${m.id}/view`)).body;
      };
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      // Un fuso in cui oggi non è il giorno di Greenwich: il nome deve portare la data del PC di chi lavora, non quella UTC
      const zone = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Etc/GMT+12';
      await p.cmd('Emulation.setTimezoneOverride', { timezoneId: zone });
      await p.goto(`${srv.base}/clienti/${id}/allegati`);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
      await p.click('button', 'Crea PDF unico');
      await p.click('field', one.name);
      await p.click('field', two.name);
      const rotate = `document.querySelectorAll('dialog[open] [aria-label="Ruota pagina 90°"]')`;
      await p.until(`${rotate}.length === 2`, 'pagine del secondo allegato');
      await p.eval(`${rotate}[1].click()`);
      await p.click('button', 'Salva nella scheda cliente');
      await p.see('PDF unico salvato nella scheda cliente (3 pagine).');
      const name = `Fascicolo_${day}.pdf`;
      const merged = await saved(name);
      check(Boolean(merged), 'PDF unico: salvato nella scheda con la data locale nel nome', (await media()).map((m) => m.originalName).join());
      const angles = merged ? (await PDFDocument.load(merged)).getPages().map((x) => x.getRotation().angle).join() : '';
      check(angles === '0,0,90', 'PDF unico: tre pagine, ruotata solo quella scelta', angles);

      // Copri e riscrivi, salvato come copia: l'originale resta com'era
      await p.click('button', `Anteprima ${one.name}`);
      await p.until("!!document.querySelector('dialog[open] [data-pdf-page] canvas')?.width", 'pagina disegnata');
      await p.click('button', 'Copri e riscrivi');
      await p.click('css', 'dialog[open] [data-pdf-page]');
      await p.until("document.activeElement?.placeholder === 'Testo sostitutivo…'", 'riquadro per riscrivere');
      await p.cmd('Input.insertText', { text: 'RISCRITTO DI PROVA' });
      await p.click('button', 'Salva come copia');
      await p.see('Copia modificata salvata negli allegati.');
      const words = async (bytes) => {
        if (!bytes) return '';
        const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
        const { items } = await (await (await task.promise).getPage(1)).getTextContent();
        await task.destroy();
        return items.map((i) => i.str).join(' ');
      };
      const copy = await words(await saved('primo_modificato.pdf'));
      check(copy.includes('RISCRITTO DI PROVA'), 'Copri e riscrivi: la copia contiene il testo scritto', copy);
      const original = await saved(one.name);
      check(one.status === 201 && original?.equals(one.bytes), 'Copri e riscrivi: l\'originale è identico byte per byte', `${one.status} ${original?.length} ${one.bytes.length}`);
      // Con la vista girata il riquadro resta orizzontale come lo si vede, e nella copia finisce in quel verso
      await p.goto(`${srv.base}/clienti/${id}/allegati`);
      await p.click('button', `Anteprima ${two.name}`);
      await p.until("!!document.querySelector('dialog[open] [data-pdf-page] canvas')?.width", 'pagina disegnata');
      await p.click('button', 'Ruota 90°');
      await p.until("(() => { const c = document.querySelector('dialog[open] [data-pdf-page] canvas'); return c.clientWidth > c.clientHeight; })()", 'pagina girata');
      await p.click('button', 'Copri e riscrivi');
      await p.click('css', 'dialog[open] [data-pdf-page]');
      await p.until("document.activeElement?.placeholder === 'Testo sostitutivo…'", 'riquadro nella vista girata');
      await p.cmd('Input.insertText', { text: 'GIRATO DI PROVA' });
      const box = "(() => { const r = document.querySelector('dialog[open] [data-ann-box]').getBoundingClientRect(); return r.width > r.height; })()";
      const flat = await p.eval(box);
      await p.click('button', 'Ruota 90°');
      await p.until(`!${box}`, 'riquadro girato con la pagina');
      await p.click('button', 'Salva come copia');
      await p.see('Copia modificata salvata negli allegati.');
      const turnedTask = getDocument({ data: new Uint8Array(await saved('secondo_modificato.pdf')), verbosity: 0 });
      const written = (await (await (await turnedTask.promise).getPage(1)).getTextContent()).items.find((i) => i.str === 'GIRATO DI PROVA');
      await turnedTask.destroy();
      check(flat && Math.abs(written?.transform[0]) < 0.01 && written.transform[1] > 0, 'Copri e riscrivi con la vista girata: nella copia il testo ha il verso in cui si vedeva', JSON.stringify(written?.transform));
      check(p.errors.length === 0, 'PDF unico e copri: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/clients/${id}`);
    }),

    group('Documenti: leggi e affianca', async () => {
      const { PDFDocument, StandardFonts } = requireServer('pdf-lib');
      const id = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'LETTURA', nome: 'PROVA' })).body.client.id;
      // Testo nativo nel PDF: la lettura non dipende dall'OCR di Windows
      const doc = await PDFDocument.create();
      const sheet = doc.addPage([595, 842]);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      ['Documento di prova con testo leggibile', 'Codice POD: IT001E12345678', 'IBAN IT60X0542811101000000123456'].forEach((line, i) => sheet.drawText(line, { x: 40, y: 800 - i * 22, size: 11, font }));
      const form = new FormData();
      form.append('clientId', String(id));
      form.append('category', 'CI_FRONTE_RETRO');
      form.append('files', new Blob([await doc.save()], { type: 'application/pdf' }), 'lettura-di-prova.pdf');
      await A.call('POST', '/api/media/upload', form);
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/clienti/${id}`);
      await p.click('button', 'Anteprima lettura-di-prova.pdf');
      await p.click('button', 'Leggi testo');
      await p.until("document.querySelector('aside textarea')?.value.includes('Documento di prova con testo leggibile')", 'testo letto');
      await p.eval("window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; true");
      await p.click('button', 'POD:');
      await p.until('window.__copied !== null', 'dato copiato');
      const chips = await p.eval("[...document.querySelectorAll('aside button[title^=\"Copia \"]')].map((b) => b.textContent).filter((t) => /^(POD|IBAN):/.test(t)).sort().join()");
      const copied = await p.eval('window.__copied');
      check(chips === 'IBAN:IT60X0542811101000000123456,POD:IT001E12345678' && copied === 'IT001E12345678', 'Leggi testo: testo mostrato e dati da copiare con un clic', `${chips} | ${copied}`);
      // Affiancata: accanto si scrive e si salva senza chiudere l'anteprima, perché la pagina le lascia il posto
      const wide = await p.eval("document.querySelector('main').getBoundingClientRect().right");
      await p.click('button', 'Affianca');
      await p.until("!document.querySelector('dialog[open]') && !!document.querySelector('[role=complementary][aria-label^=\"Anteprima affiancata\"]')", 'anteprima affiancata');
      await p.click('field', 'Rilasciato da');
      check(await p.eval("document.activeElement === __t.field('Rilasciato da')"), 'Affianca: il campo sotto si raggiunge con il mouse');
      await p.cmd('Input.insertText', { text: 'comune di prova' });
      const [record, panel] = await p.eval("['main', '[role=complementary]'].map((s) => document.querySelector(s).getBoundingClientRect()).map((b, i) => Math.round(i ? b.left : b.right))");
      check(record <= panel, 'Affianca: il riquadro non copre la scheda', `${record} ${panel}`);
      // Portatile: la scheda è stretta, le colonne diminuiscono e nei campi si legge ancora
      await p.size(1366, 768);
      const narrow = await p.eval("Math.min(...['Numero', 'Rilasciato da', 'Cellulare', 'Comune di nascita'].map((n) => Math.round(__t.field(n).getBoundingClientRect().width)))");
      check(narrow >= 150, 'Affianca a 1366 px: i campi della scheda restano larghi', narrow);
      await p.click('css', 'main form button[type=submit]');
      await p.click('button', 'Salva comunque');
      let written = '';
      for (const end = Date.now() + 10000; Date.now() < end && !written; await new Promise((r) => setTimeout(r, 100))) written = (await A.call('GET', `/api/clients/${id}`)).body.client.docEmessoDa || '';
      check(written.toLowerCase() === 'comune di prova' && await p.eval("!!document.querySelector('[role=complementary] aside textarea')"), 'Affianca: la scheda si salva con l\'anteprima aperta', written);
      await p.size(1920, 1080);
      await p.click('button', 'Centra');
      await p.until(`document.querySelector('main').getBoundingClientRect().right === ${wide}`, 'pagina larga come prima');
      // Telefono: il testo letto sta sotto il documento
      await p.size(390, 780, 1, true);
      await p.goto(`${srv.base}/clienti/${id}`);
      await p.click('button', 'Anteprima lettura-di-prova.pdf');
      await p.click('button', 'Leggi testo');
      await p.until("document.querySelector('aside textarea')?.value.includes('IT001E12345678')", 'testo letto sul telefono');
      const box = await p.eval("(() => { const [d, t] = ['dialog[open] [data-pdf-src]', 'dialog[open] aside'].map((s) => document.querySelector(s).getBoundingClientRect()); return [Math.round(d.bottom), Math.round(t.top), Math.round(d.width), Math.round(t.width), Math.round(t.height)]; })()");
      check(box[1] >= box[0] - 1 && Math.abs(box[3] - box[2]) <= 2 && box[4] > 100, 'Leggi testo a 390 px: il testo sta sotto il documento, largo quanto lui', box.join());
      check(p.errors.length === 0, 'leggi e affianca: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/clients/${id}`);
    }),

    group('Finestre su portatile e telefono', async () => {
      const id = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'FINESTRE', nome: 'PROVA' })).body.client.id;
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      // Di ogni campo e pulsante, portato in vista come fa chi scorre: dentro lo schermo, non coperto e largo abbastanza da leggerci
      const faults = `(() => {
        const box = [...document.querySelectorAll('dialog[open]')].pop();
        const bad = [];
        const say = (e, why) => bad.push((e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.tagName).trim().slice(0, 40) + ': ' + why);
        for (const e of [document.documentElement, box, ...box.querySelectorAll('*')]) {
          if (e.scrollWidth > e.clientWidth + 1 && (e === document.documentElement || /auto|scroll/.test(getComputedStyle(e).overflowX))) say(e, 'scorre di lato di ' + (e.scrollWidth - e.clientWidth) + ' px');
        }
        const parts = [...box.querySelectorAll('input, select, textarea, button, a[href], label:has(input[type=file])')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length && !e.closest('.sr-only'));
        for (const e of parts) {
          e.scrollIntoView({ block: 'center' });
          const r = e.getBoundingClientRect();
          if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) say(e, 'fuori dallo schermo ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
          for (const x of [r.left + 4, r.left + r.width / 2, r.right - 4]) {
            const top = document.elementFromPoint(x, r.top + r.height / 2);
            if (top !== e && !e.contains(top) && !top?.contains(e)) { say(e, 'coperto da ' + (top?.textContent || top?.tagName || 'niente').trim().slice(0, 30)); break; }
          }
          if (e.matches('input:not([type=checkbox], [type=radio]), select, textarea') && r.width < 120) say(e, 'largo ' + Math.round(r.width) + ' px');
          if (e.matches('button, label') && e.scrollWidth > e.clientWidth + 1) say(e, 'testo tagliato');
          // Un'etichetta più alta di quella accanto spinge giù il suo campo: due campi della stessa riga restano allineati
          const pair = e.closest('.grid')?.querySelectorAll('input, select');
          if (pair?.length === 2 && pair[0] === e && pair[1].getBoundingClientRect().left > r.right && Math.abs(pair[1].getBoundingClientRect().top - r.top) > 2) say(e, 'non allineato con il campo accanto');
        }
        return parts.length < 4 ? ['solo ' + parts.length + ' comandi'] : bad;
      })()`;
      const windows = [
        ['carica documento del cliente', `/clienti/${id}`, 'Carica'],
        ['carica documento o CTE', '/offerte', 'Carica documento o CTE'],
        ['registra compenso', '/provvigioni/compensi', 'Nuovo compenso'],
        ['crea fornitura', `/clienti/${id}/utenze`, 'Aggiungi fornitura']
      ];
      for (const [width, height, mobile] of [[1366, 768, false], [390, 780, true]]) {
        await p.size(width, height, 1, mobile);
        for (const [what, url, open] of windows) {
          await p.goto(srv.base + url);
          await p.click('button', open);
          await p.until("!!document.querySelector('dialog[open]')", `finestra: ${what}`);
          await p.settled();
          const bad = await p.eval(faults);
          check(bad.length === 0, `${what} a ${width} px: campi e pulsanti interi, raggiungibili, senza scorrere di lato`, bad.join('; '));
        }
      }
      // «Wattly risponde di nuovo.» arriva mentre si usa una finestra: su telefono sta in alto, dove c'è anche il pulsante che la chiude (#448)
      const q = await controlledPage('admin', { width: 390, height: 780, mobile: true });
      for (const [what, url, open] of windows) {
        await q.goto(srv.base + url);
        await q.click('button', open);
        await q.until("!!document.querySelector('dialog[open]')", `finestra: ${what}`);
        await q.settled();
        await q.eval("window.__fail = /api.health/; window.dispatchEvent(new Event('wattly:server-lost')); true");
        await q.see('Wattly non risponde');
        await q.eval('window.__fail = null; true');
        const over = await q.until(`(() => {
          const note = document.querySelector('dialog[open] [role=status] button[aria-label="Chiudi notifica"]')?.parentElement;
          if (!note) return '';
          const x = [...document.querySelectorAll('dialog[open] button')].find((b) => b.getAttribute('aria-label') === 'Chiudi').getBoundingClientRect();
          const t = note.getBoundingClientRect();
          const points = [[x.left + 3, x.top + 3], [x.left + x.width / 2, x.top + x.height / 2], [x.right - 3, x.bottom - 3]];
          const covered = points.filter(([a, b]) => document.elementFromPoint(a, b)?.closest('[aria-label="Chiudi notifica"]')).length;
          return [covered, t.top < x.bottom && t.bottom > x.top, t.top >= 0 && t.bottom <= innerHeight].join();
        })()`, 'notifica nella finestra');
        check(over === '0,false,true', `${what} a 390 px: la notifica non copre «Chiudi»`, over);
      }
      check(q.errors.length === 0, 'notifica nelle finestre: nessun errore JavaScript', q.errors[0]);
      check(p.errors.length === 0, 'finestre su portatile e telefono: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/clients/${id}`);
    }),

    group('Fornitori: rapporto ed elenco ufficiale', async () => {
      const { user } = (await A.call('POST', '/api/users', { profileUnlocked: true, username: 'rapporto', password: 'AgenteProva2027', fullName: 'RAPPORTO PROVA', roleId: await roleId(A, 'admin') })).body;
      await session(srv.base, 'UiTest/1.0').login('rapporto', 'AgenteProva2027', PASSWORD);
      const { supplier } = (await A.call('POST', '/api/suppliers', { name: 'ZETA RAPPORTO PROVA' })).body;
      const p = await browser.newPage();
      await p.signIn(srv.base, 'rapporto', PASSWORD);
      await p.goto(`${srv.base}/fornitori?supplier=${supplier.slug}`);
      // Portatile con un documento affiancato (FilePreview scrive --dock-w): il fornitore scelto sopra, l'elenco sotto, tutto leggibile
      await p.size(1366, 768);
      const columns = "(() => { const [list, one] = [__t.field('Filtra fornitore...'), __t.button('Configura rapporto')].map((e) => e.getBoundingClientRect()); return [Math.round(list.width), list.top > one.bottom ? 'sotto' : 'accanto'].join(' '); })()";
      await p.eval("document.documentElement.style.setProperty('--dock-w', '628px'); true");
      const docked = await p.eval(columns);
      await p.eval("document.documentElement.style.removeProperty('--dock-w'); true");
      const whole = await p.eval(columns);
      check(parseInt(docked, 10) >= 150 && docked.endsWith('sotto') && whole.endsWith('accanto'), 'Fornitori a 1366 px: elenco leggibile anche con un documento affiancato', `${docked} | ${whole}`);
      await p.size(1920, 1080);
      await p.click('button', 'Configura rapporto');
      await p.click('button', 'Aggiungi codice');
      await p.fill('Codice 1', 'ZR-PROVA-1');
      await p.click('button', 'Salva mandato');
      await p.see('Mandato salvato.');
      const made = (await A.call('GET', '/api/mandates')).body.mandates.filter((m) => m.userId === user.id);
      const seen = made.map((m) => [m.kind, m.supplierId, m.codes.map((x) => x.code).join()].join(' ')).join('; ');
      check(seen === `DIRETTO ${supplier.id} ZR-PROVA-1`, 'Configura rapporto: mandato diretto salvato per quel fornitore', seen);
      for (const m of made) await A.call('DELETE', `/api/mandates/${m.id}`);
      await A.call('DELETE', `/api/suppliers/${supplier.id}`);

      // Elenco ufficiale: con un periodo scelto il server controllerebbe ARERA dopo 2 minuti dall'avvio e poi ogni ora.
      // Un controllo segnato come appena fatto lo rimanda di almeno 7 giorni: nessuno scarico durante la prova
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('catalogLastAutoCheck', ?, ?)").run(JSON.stringify(new Date().toISOString()), new Date().toISOString());
      db.close();
      const settings = async () => (await A.call('GET', '/api/supplier-catalog/settings')).body;
      const label = 'Aggiornamento automatico';
      try {
        await p.goto(`${srv.base}/fornitori?tab=ufficiale`);
        for (const [choice, message] of [['WEEKLY', 'impostato ogni 7 giorni'], ['MONTHLY', 'impostato ogni 30 giorni'], ['OFF', 'automatico spento']]) {
          await p.choose(label, choice);
          await p.see(message);
          await p.reload();
          // Prima che l'elenco arrivi la scelta mostra «Spento»: si aspetta la risposta
          await p.until(`performance.getEntriesByType('resource').some((e) => e.name.includes('/api/supplier-catalog?') && e.responseEnd) && __t.field('${label}')?.value === '${choice}'`, `scelta ${choice} dopo il ricarico`);
          const { autoUpdate, lastRun } = await settings();
          check(autoUpdate === choice && !lastRun, `elenco ufficiale, aggiornamento ${choice}: resta dopo il ricarico, senza scarichi`, `${autoUpdate} ${JSON.stringify(lastRun)}`);
        }
      } finally {
        await A.call('PUT', '/api/supplier-catalog/settings', { autoUpdate: 'OFF' });
      }
      check(p.errors.length === 0, 'fornitori, rapporto ed elenco: nessun errore JavaScript', p.errors[0]);
    }),

    group('Avvisi nascosti', async () => {
      // Con i soli dati d'identità l'agente lavora e ha l'avviso del profilo da completare
      await A.call('POST', '/api/users', { username: 'avvisato', password: 'Provvisoria1', nome: 'Mario', cognome: 'Avvisato', codiceFiscale: 'RSSMRA80A01F205X', agentFigure: 'AGENTE', roleId: await roleId(A, 'agent') });
      const G = session(srv.base, 'UiTest/1.0');
      await G.login('avvisato', 'Provvisoria1', PASSWORD);
      const codes = (await G.call('GET', '/api/users/me/status')).body.warnings.map((w) => w.code);
      const hidden = async () => (await G.call('GET', '/api/preferences')).body.preferences['ui.dismissedAgentWarnings'] || [];
      const p = await browser.newPage();
      await p.signIn(srv.base, 'avvisato', PASSWORD);
      const notices = "document.querySelectorAll('main [aria-label=\"Nascondi avviso\"]').length";
      await p.until(`${notices} === ${codes.length}`, 'avvisi in Oggi');
      for (let left = codes.length; left > 0; left--) {
        await p.click('button', 'Nascondi avviso');
        await p.until(`${notices} === ${left - 1}`, 'avviso nascosto');
      }
      let stored = [];
      for (const end = Date.now() + 10000; Date.now() < end && stored.length < codes.length; await new Promise((r) => setTimeout(r, 100))) stored = await hidden();
      check(codes.includes('PROFILE_INCOMPLETE') && [...stored].sort((a, b) => a.localeCompare(b)).join() === [...codes].sort((a, b) => a.localeCompare(b)).join(), 'Nascondi: la scelta è salvata sul server', `${codes} | ${stored}`);
      await p.goto(`${srv.base}/impostazioni/profilo`);
      await p.see(codes.length === 1 ? 'Hai 1 avviso nascosto nel gestionale.' : `Hai ${codes.length} avvisi nascosti nel gestionale.`);
      check(await p.eval(notices) === 0, 'avvisi nascosti anche in un\'altra pagina');
      await p.goto(`${srv.base}/`);
      await p.reload();
      check(await p.eval(notices) === 0, 'avvisi nascosti anche dopo il ricarico');
      await p.goto(`${srv.base}/impostazioni/profilo`);
      await p.click('button', 'Ripristina tutti gli avvisi');
      await p.until(`${notices} === ${codes.length}`, 'avvisi tornati');
      await p.goto(`${srv.base}/`);
      check(await p.eval(notices) === codes.length, 'Ripristina tutti gli avvisi: tornano anche in Oggi');
      check(p.errors.length === 0, 'avvisi nascosti: nessun errore JavaScript', p.errors[0]);
    }),

    group('Copia dati cliente', async () => {
      const id = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'COPIATO', nome: 'PROVA', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3335550101', email: 'copiato@example.com', residenzaVia: 'Via Roma', residenzaCiv: '10', residenzaComune: 'Mantova', iban: 'IT60X0542811101000000123456' })).body.client.id;
      await A.call('POST', '/api/supply-points', { clientId: id, commodity: 'LUCE', code: 'IT001E31313131' });
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/clienti/${id}`);
      await p.eval('window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; true');
      await p.click('button', 'Copia dati per il portale');
      await p.until('window.__copied !== null', 'dati copiati');
      const text = await p.eval('window.__copied');
      const missing = ['COPIATO PROVA', 'RSSMRA80A01F205X', '3335550101', 'copiato@example.com', 'IT60X0542811101000000123456', 'IT001E31313131', 'MANTOVA'].filter((x) => !text.toUpperCase().includes(x.toUpperCase()));
      check(missing.length === 0, 'Copia dati per il portale: il testo copiato ha i dati del cliente', `mancano ${missing.join()} in: ${text}`);
      check(p.errors.length === 0, 'copia dati: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/clients/${id}`);
    }),

    group('Documento non riconosciuto', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      const { PDFDocument, StandardFonts } = requireServer('pdf-lib');
      // Testo che si legge ma che non è né una bolletta né una carta d'identità
      const letter = async (name, lines) => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([595, 842]);
        const font = await doc.embedFont(StandardFonts.Helvetica);
        lines.forEach((line, i) => page.drawText(line, { x: 40, y: 800 - i * 22, size: 11, font }));
        const file = path.join(DATA, name);
        fs.writeFileSync(file, await doc.save());
        return file;
      };
      const words = Array.from({ length: 6 }, (_, i) => `Appunti di prova, riga ${i + 1}: promemoria senza alcun valore.`);
      const note = await letter('appunti-di-prova.pdf', words);
      const unread = path.join(DATA, 'foto-illeggibile.jpg');
      fs.writeFileSync(unread, 'non una foto vera');
      let proposed = '';
      const open = async (file, category = 'ALTRO', label = '') => {
        await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
        await p.upload('main input[type=file]', [file]);
        await p.until("!!__t.field('Fornitura 1: codice') && !!__t.field('Tipo di documento')", 'modulo del nuovo cliente', 60000);
        if (!proposed) proposed = await p.eval("'tipo: ' + __t.field('Tipo di documento').value");
        if (category) await p.choose('Tipo di documento', category);
        if (label) await p.fill('Testo aggiuntivo nel nome file (facoltativo)', label);
      };
      const named = async (q) => (await A.call('GET', `/api/clients?q=${q}`)).body.clients;
      const create = async () => {
        await p.click('button', 'Crea cliente e archivia il documento');
        await p.click('button', 'Salva comunque');
        await p.until("/^\\/clienti\\/\\d+$/.test(location.pathname)", 'scheda creata');
        const id = Number(await p.eval("location.pathname.split('/')[2]"));
        const { media, supplyPoints } = (await A.call('GET', `/api/clients/${id}`)).body;
        await A.call('DELETE', `/api/clients/${id}`);
        return { media: media[0], supplyPoints };
      };

      await open(note, 'ALTRO');
      check(proposed === 'tipo: ', 'documento non riconosciuto: il tipo resta da scegliere', proposed);
      // Modulo pieno: al telefono e al computer niente scorrimento di lato; al telefono i campi dell'anagrafica restano larghi abbastanza
      for (const type of ['BUSINESS', 'PRIVATE']) {
        await p.choose('Tipo cliente', type);
        const seen = [];
        for (const width of [390, 768, 1024, 1280, 1440, 1920]) {
          await p.size(width, 800, 1, width === 390);
          seen.push(await p.eval(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done({
            width: ${width}, over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            narrowest: Math.round(Math.min(...[...__t.field('Codice fiscale').closest('.grid').children].map((e) => e.getBoundingClientRect().width))),
            code: Math.round(__t.field('Fornitura 1: codice').getBoundingClientRect().width)
          }))))`));
        }
        const who = type === 'PRIVATE' ? 'privato' : 'azienda';
        check(seen.every((x) => x.over <= 0), `nuovo cliente da documento, ${who}: nessuno scorrimento di lato a 375, 768, 1024, 1280, 1440 e 1920 px`, JSON.stringify(seen));
        check(seen[0].narrowest >= 120, `nuovo cliente da documento, ${who}: al telefono i campi dell'anagrafica sono larghi almeno 120 px`, String(seen[0].narrowest));
        check(seen[0].code >= 200, `nuovo cliente da documento, ${who}: al telefono il codice POD o PDR ha una riga intera`, String(seen[0].code));
      }
      await p.size(1920, 1080);
      await p.fill('Cognome', 'Nonriconosciuto');
      await p.fill('Fornitura 1: codice', 'IT001E55556666');
      await p.choose('Tipo di documento', '');
      await p.click('button', 'Crea cliente e archivia il documento');
      await p.until("!!document.querySelector('dialog[open]') || __t.text().includes('Scegli il tipo di documento')", 'risposta al salvataggio');
      const stopped = await p.eval("!document.querySelector('dialog[open]') && __t.field('Tipo di documento')?.getAttribute('aria-invalid') === 'true'");
      check(stopped && !(await named('nonriconosciuto')).length, 'senza classificazione non si salva: errore sul menu a tendina, nessun cliente');
      await p.choose('Tipo di documento', 'ALTRO');
      const other = await create();
      check(other.media?.category === 'ALTRO' && other.media?.originalName === 'ALTRO.pdf', 'scelta «Altro»: archiviato standard in Altro', `${other.media?.category} ${other.media?.originalName}`);

      // Foto che non si legge: scelta «BOLLETTA_GAS» con la sola fornitura gas va tra le bollette del gas
      await open(unread, 'BOLLETTA_GAS');
      await p.choose('Fornitura 1: luce o gas', 'GAS');
      await p.fill('Fornitura 1: codice', '00889988776600');
      const gas = await create();
      check(gas.media?.category === 'BOLLETTA_GAS' && gas.media.supplyPointId === gas.supplyPoints[0].id, 'scelta «Bolletta gas» con il solo gas: collegata alla fornitura', `${gas.media?.category} ${gas.media?.supplyPointId}`);
      await open(unread, 'TESSERA_SANITARIA');
      await p.fill('Fornitura 1: codice', 'IT001E55557777');
      const health = await create();
      check(health.media?.category === 'TESSERA_SANITARIA' && !health.media.supplyPointId, 'tessera sanitaria: del cliente, non della fornitura', `${health.media?.category} ${health.media?.supplyPointId}`);

      // Allegato a un cliente che c'è già: classificazione scelta prima dell'importazione
      const holder = clients.filter((x) => x.clientType === 'PRIVATE' && x.codiceFiscale).at(-2);
      const known = await letter('appunti-di-un-cliente.pdf', [...words, `Codice fiscale: ${holder.codiceFiscale}`]);
      const attached = async () => (await A.call('GET', `/api/clients/${holder.id}`)).body.media.find((m) => m.originalName === 'PATENTE - Guida prova.pdf');
      await open(known, 'PATENTE', 'Guida prova');
      await p.choose('Tipo di documento', '');
      await p.click('button', 'Allega il documento a questa scheda');
      await p.see('Scegli il tipo di documento');
      await p.settled();
      check(!(await attached()), 'allegare senza classificazione: non si allega nulla');
      await p.choose('Tipo di documento', 'PATENTE');
      await p.click('button', 'Allega il documento a questa scheda');
      await p.see('Documento allegato alla scheda esistente.');
      const licence = await attached();
      check(licence?.category === 'PATENTE' && licence?.originalName === 'PATENTE - Guida prova.pdf', 'allegato a una scheda con tipo scelto e nome standard', `${licence?.category} ${licence?.originalName}`);
      if (licence) await A.call('DELETE', `/api/media/${licence.id}`);
      check(p.errors.length === 0, 'documento non riconosciuto: nessun errore JavaScript', p.errors[0]);
    }),

    group('Importazione da Excel', async () => {
      const ExcelJS = requireServer('exceljs');
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('Primo').addRows([['Cliente'], ['FOGLIO PRIMO']]);
      wb.addWorksheet('Secondo').addRows([['Note', 'Cliente', 'P.IVA'], ['x', 'OMONIMA PROVA', '00743110157'], ['', 'OMONIMA PROVA', '']]);
      const xlsx = path.join(DATA, 'fogli.xlsx');
      await wb.xlsx.writeFile(xlsx);
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/clienti/importa`);
      await p.upload('main input[type=file]', [xlsx]);
      await p.see('Foglio «Primo»');
      check(await p.eval("__t.field('Nome completo / Ragione sociale').value === '0'"), 'importazione: foglio predefinito, colonne abbinate');
      await p.choose('Foglio da importare', 'Secondo');
      await p.see('Foglio «Secondo»');
      check(await p.eval("__t.field('Nome completo / Ragione sociale').value === '1' && __t.field('Partita IVA').value === '2'"), 'importazione: altro foglio, colonne abbinate di nuovo');
      await p.click('button', '1. Simula importazione');
      await p.see('Attenzione: stesso nome della scheda creata alla riga 2');
      check(p.errors.length === 0, 'importazione: avviso di omonimia nella simulazione, nessun errore JavaScript', p.errors[0]);
      // Primo foglio oltre il limite: si vede il motivo e se ne importa un altro (#85)
      const wbLong = new ExcelJS.Workbook();
      wbLong.addWorksheet('Archivio').addRows([['Cliente'], ...Array.from({ length: 5001 }, (_, i) => [`Cliente ${i}`])]);
      wbLong.addWorksheet('Pochi').addRows([['Note', 'Cliente'], ['x', 'FOGLIO SCELTO']]);
      const xlsxLong = path.join(DATA, 'fogli-lungo.xlsx');
      await wbLong.xlsx.writeFile(xlsxLong);
      await p.upload('main input[type=file]', [xlsxLong]);
      await p.see('Il foglio ha 5001 righe di dati');
      await p.see('Il foglio «Archivio» non si può importare');
      check(await p.eval("__t.field('Foglio da importare').value === 'Archivio' && !__t.button('1. Simula importazione')"), 'importazione: primo foglio troppo lungo, motivo e scelta del foglio');
      await p.choose('Foglio da importare', 'Pochi');
      await p.see('Foglio «Pochi»');
      check(await p.eval("!document.querySelector('main [role=alert]') && __t.field('Nome completo / Ragione sociale').value === '1'"), 'importazione: scelto un altro foglio, errore sparito e colonne abbinate');
      await p.click('button', '1. Simula importazione');
      await p.see('Simulazione (nulla è stato salvato): 1 righe');
      await p.click('button', '2. Importa');
      await p.see('Importare i dati?');
      await p.click('button', 'Importa');
      await p.see('Importazione completata: 1 righe');
      check(p.errors.length === 0, 'importazione: foglio scelto importato, nessun errore JavaScript', p.errors[0]);
      // Mentre simula o importa non si cambia niente: la risposta varrebbe per altre scelte
      await p.eval(`(() => {
        const real = window.fetch;
        window.fetch = async (url, o) => {
          if (String(url?.url || url).endsWith('/api/io/import/table')) await new Promise((go) => { window.__answer = go; });
          return real(url, o);
        };
      })()`);
      const still = "[...document.querySelectorAll('main select, main input[type=file], main input[type=checkbox]')].every((e) => e.disabled)";
      const answer = () => p.eval('(() => { window.__answer(); window.__answer = null; })()');
      await p.click('button', '1. Simula importazione');
      await p.until('!!window.__answer', 'simulazione in corso');
      check(await p.eval(still), 'importazione: durante la simulazione file, foglio, colonne, portafoglio e mandato sono fermi');
      await answer();
      await p.until("!__t.button('2. Importa').disabled", 'simulazione finita');
      check(await p.eval("!document.querySelector('main input[type=file]').disabled"), 'importazione: finita la simulazione si può scegliere un altro file');
      await p.click('button', '2. Importa');
      await p.see('Importare i dati?');
      await p.click('button', 'Importa');
      await p.until('!!window.__answer', 'importazione in corso');
      check(await p.eval(still), 'importazione: durante l\'importazione le scelte sono ferme');
      await answer();
      await p.see('Importazione completata: 1 righe');
      check(p.errors.length === 0, 'importazione: scelte ferme e poi di nuovo attive, nessun errore JavaScript', p.errors[0]);
    }),
    group('Stati da file', async () => {
      // Un agente suo, con i soli fornitori diretti: gli altri gruppi non cambiano le sue pratiche
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'statifile', password: 'AgenteProva2027', fullName: 'STATI PROVA' });
      const S = session(srv.base, 'UiTest/1.0');
      await S.login('statifile', 'AgenteProva2027', PASSWORD);
      const { mandate } = (await S.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: suppliers[0].id })).body;
      const { client } = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'STATI', nome: 'PROVA' })).body;
      const deal = async (code, status) => (await S.call('POST', '/api/contracts', { clientId: client.id, supplierId: suppliers[0].id, mandateId: mandate.id, commodity: 'LUCE', status, crmContractCode: code })).body.contract.id;
      const [open, active] = [await deal('UI-1', 'IN_LAVORAZIONE'), await deal('UI-2', 'ATTIVO')];
      const now = async (id) => (await S.call('GET', `/api/clients/${client.id}`)).body.contracts.find((x) => x.id === id);
      const file = path.join(DATA, 'stati.csv');
      fs.writeFileSync(file, 'Codice pratica;Stato;Provvigione;Avanzamento\r\nUI-1;Liquidata;45,50;uno\r\nUI-2;Liquidata;;due\r\nUI-9;KO;;tre');
      const p = await browser.newPage();
      await p.signIn(srv.base, 'statifile', PASSWORD);
      await p.goto(`${srv.base}/pratiche`);
      await p.click('link', 'Aggiorna da file');
      await p.until("location.pathname === '/pratiche/aggiorna-da-file' && __t.field('Agenzia o fornitori diretti da cui viene il file')?.value === 'diretti'", 'affiliazione unica già scelta');
      check(await p.eval("!!__t.link('Torna a Pratiche') && /quando il modulo non c'è o non funziona|per aggiornare gli stati e i dati/.test(document.body.textContent || '')"), 'stati da file: titolo, spiegazione e ritorno alle pratiche');
      await p.upload('main input[type=file]', [file]);
      await p.see('Stati ancora da scegliere: 1');
      check(await p.eval("__t.field('Codice pratica / contratto').value === '0' && __t.field('Stato').value === '1' && __t.field('«KO» (1 righe)').value === 'KO' && __t.field('«Liquidata» (2 righe)').value === '' && __t.button('1. Simula').disabled"),
        'stati da file: colonne e stati proposti, senza tutti gli stati non si va avanti');
      // Un'altra colonna dello stato porta altri stati da abbinare
      await p.choose('Stato', '3');
      await p.see('Stati ancora da scegliere: 3');
      await p.choose('Stato', '1');
      await p.see('Stati ancora da scegliere: 1');
      await p.choose('«Liquidata» (2 righe)', 'PAGATO');
      await p.click('button', '1. Simula');
      await p.see('Simulazione (nulla è stato salvato): 3 righe · 1 pratiche aggiornate · 1 cambi di stato · 1 già a posto · 1 righe non applicate');
      const text = await p.eval("document.querySelector('main [role=status]').innerText.replace(/\\s+/g, ' ')");
      check(text.includes('Stato: In lavorazione → Pagato · Provvigione pagata: — → 45,50 €') && text.includes('resta Attivo, nel file è Pagato') && text.includes('riga 4: — · UI-9 nessuna pratica corrispondente'),
        'stati da file: la simulazione dice cosa cambia, cosa resta e cosa non si applica', text);
      check((await now(open)).status === 'IN_LAVORAZIONE', 'stati da file: la simulazione non salva');
      for (const [width, mobile] of [[390, true], [1024, false], [1920, false]]) {
        await p.size(width, 800, 1, mobile);
        const wide = await p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
        check(wide <= 1, `stati da file: nessuno scorrimento di lato a ${width} px`, String(wide));
      }
      await p.size(1920, 1080);
      await p.click('button', '2. Aggiorna le pratiche');
      await p.see('Aggiornare le pratiche?');
      await p.click('button', 'Aggiorna');
      await p.see('Aggiornamento completato: 3 righe · 1 pratiche aggiornate');
      const saved = await now(open);
      check(saved.status === 'PAGATO' && saved.commissionPaid === 45.5 && (await now(active)).status === 'ATTIVO', 'stati da file: pratica aggiornata', JSON.stringify(saved));
      // La volta dopo colonne e stati sono già scelti
      await p.upload('main input[type=file]', [file]);
      await p.until("__t.field('«Liquidata» (2 righe)')?.value === 'PAGATO' && !__t.button('1. Simula').disabled", 'stati ricordati');
      check(p.errors.length === 0, 'stati da file: scelte ricordate, nessun errore JavaScript', p.errors[0]);
      // Affiliazione letta da un modulo acceso: si carica il file e basta, come prima
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch;
        const json = (x) => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
        // Il server risponde con un lavoro, e la pagina ne aspetta l'esito
        const job = { id: 'finto', kind: 'portal-file', about: '', status: 'ok', done: 0, total: 0, result: { rows: 7, updatedContracts: 5, createdContracts: 1, statusChanges: 2, toCheck: 3 } };
        window.fetch = async (url, o) => {
          const at = String(url?.url || url);
          if (at.endsWith('/api/io/import/status') && o?.method === 'POST') await new Promise((r) => { window.__answer = r; });
          else if (at.endsWith('/api/io/import/status')) return json({ affiliations: [{ key: 'a:77', name: 'Agenzia Modulo', portalId: 77 }, { key: 'diretti', name: 'Fornitori diretti', portalId: null }] });
          if (at.endsWith('/api/io/import/portal-export')) { window.__portal = o.body.get('portalId'); return json({ job: { ...job, status: 'running' } }); }
          if (at.endsWith('/api/jobs/finto')) return json({ job });
          return real(url, o);
        };
      })()` });
      await p.goto(`${srv.base}/pratiche/aggiorna-da-file`);
      await p.until("!!__t.field('Agenzia o fornitori diretti da cui viene il file')", 'scelta dell\'affiliazione');
      check(await p.eval("!document.querySelector('main input[type=file]')"), 'stati da file: con più affiliazioni prima si sceglie');
      await p.choose('Agenzia o fornitori diretti da cui viene il file', 'a:77');
      await p.until("!!document.querySelector('main input[type=file]')", 'caricamento del file');
      await p.upload('main input[type=file]', [file]);
      await p.see('Import completato: 7 righe · 5 pratiche aggiornate · 1 nuove · 2 cambi di stato.');
      check(await p.eval("!!__t.link('Pratiche dal portale') && __t.text().includes('Da controllare: 3.') && [...document.querySelectorAll('main a')].some((x) => x.getAttribute('href') === '/portali/pratiche?gruppo=controllo')"), 'file letto dal modulo: righe da controllare, con il collegamento');
      check(await p.eval('window.__portal') === '77', 'stati da file: con il modulo acceso legge lui, come prima');
      // Mentre simula non si cambia niente: la risposta varrebbe per altre scelte
      await p.choose('Agenzia o fornitori diretti da cui viene il file', 'diretti');
      await p.until("!document.querySelector('main [role=status]')", 'altra affiliazione');
      await p.upload('main input[type=file]', [file]);
      await p.until("__t.field('«Liquidata» (2 righe)')?.value === 'PAGATO' && !__t.button('1. Simula').disabled", 'colonne lette');
      await p.choose('«Liquidata» (2 righe)', 'DA_FATTURARE');
      await p.click('button', '1. Simula');
      await p.until('!!window.__answer', 'simulazione in corso');
      check(await p.eval("[...document.querySelectorAll('main select, main input[type=file]')].every((e) => e.disabled) && __t.button('2. Aggiorna le pratiche').disabled"), 'stati da file: durante la simulazione file, colonne, stati e affiliazione sono fermi');
      await p.eval('window.__answer()');
      await p.until("!__t.button('2. Aggiorna le pratiche').disabled", 'simulazione finita');
      // Scelte cambiate a mano e non ancora usate: prima di cambiare affiliazione si chiede
      await p.choose('Agenzia o fornitori diretti da cui viene il file', 'a:77');
      await p.see('Modifiche non salvate');
      await p.click('button', 'Annulla');
      await p.until("!document.querySelector('dialog[open]')", 'domanda chiusa');
      check(await p.eval("__t.field('Agenzia o fornitori diretti da cui viene il file').value === 'diretti' && __t.field('«Liquidata» (2 righe)').value === 'DA_FATTURARE'"), 'stati da file: annullando restano affiliazione e scelte');
      await p.choose('Agenzia o fornitori diretti da cui viene il file', 'a:77');
      await p.click('button', 'Esci senza salvare');
      await p.until("!__t.field('Stato') && __t.field('Agenzia o fornitori diretti da cui viene il file').value === 'a:77'", 'affiliazione cambiata');
      check(true, 'stati da file: confermando si cambia affiliazione');
      // La pratica pagata diventa KO: in Provvigioni è uno storno, con importo e data, e si corregge dalla pratica
      await S.call('PUT', `/api/contracts/${open}`, { status: 'KO' });
      for (const [width, mobile] of [[390, true], [1920, false]]) {
        await p.size(width, 800, 1, mobile);
        await p.goto(`${srv.base}/provvigioni`);
        await p.see('Storni');
        check(await p.eval("/45,50\\s€\\s*Storni/.test(__t.text()) && __t.text().includes('STATI PROVA') && document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1"),
          `storni: cifra ed elenco in Provvigioni a ${width} px`, await p.eval('__t.text().slice(0, 600)'));
      }
      await p.goto(`${srv.base}/pratiche?status=KO`);
      await p.see('stornata');
      await p.click('button', 'Modifica');
      await p.until("!!document.querySelector('dialog[open] details')", 'pannello di modifica');
      await openParts(p);
      await p.until("__t.field('Provvigione stornata €')?.value === '45.5' && /^\\d{4}-\\d\\d-\\d\\d$/.test(__t.field('Data storno')?.value)", 'storni: importo e data nella modifica della pratica');
      // Ripresa solo una parte: l'elenco dice quanto è stornato e quanto resta pagato
      await S.call('PUT', `/api/contracts/${open}`, { commissionReversed: 30 });
      await p.goto(`${srv.base}/pratiche?status=KO`);
      await p.see('stornata');
      check(await p.eval("/30,00\\s€\\s*stornata\\s*15,50\\s€ pagata/.test(__t.text())"), 'storni: di una parte, in elenco anche il resto pagato', await p.eval('__t.text().slice(0, 900)'));
      check(p.errors.length === 0, 'storni: in elenco e nella modifica della pratica', p.errors[0]);
    }),
    group('Scheda raccolta dati', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      const [one, two] = clients.filter((x) => x.clientType === 'PRIVATE').slice(3, 5);
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda&clientId=${one.id}`);
      const value = (label) => p.eval(`__t.field(${JSON.stringify(label)})?.value`);
      // Per nome si troverebbe la casella "Cliente vulnerabile"
      const list = `document.querySelector('select[aria-label="Cliente"]')`;
      const chosen = () => p.eval(`${list}.value`);
      check((await value('Cognome')) === one.cognome, 'modulo: dati del cliente caricati', await value('Cognome'));
      // La notifica "Dati caricati" può stare sopra il pulsante in fondo: il clic deve arrivargli lo stesso
      // Su un PC lento la prima notifica può essere già sparita: si ricarica il cliente e si misura appena la si vede
      for (const x of [two, one]) await p.eval(`__t.choose(${list}, '${x.id}')`);
      const toast = await p.until("(() => { const b = document.querySelector('[role=status] button'); if (!b) return ''; const t = b.parentElement.getBoundingClientRect(); return document.elementFromPoint(t.x + t.width / 2, t.y + t.height / 2)?.closest('[role=status]') ? 'blocca' : 'libera'; })()", 'notifica dei dati caricati');
      check(toast === 'libera', 'notifica: non blocca i pulsanti che copre');
      await p.settled();
      // Fornitura uguale alla residenza: segue la residenza scritta nel modulo, poi si può cambiare
      const same = 'Fornitura allo stesso indirizzo di residenza';
      if (!(await p.eval(`__t.field('${same}').checked`))) await p.eval(`__t.field('${same}').click()`);
      await p.fill('Indirizzo di residenza', 'VIA DI PROVA');
      check((await value('Indirizzo di fornitura')) === 'VIA DI PROVA' && await p.eval("__t.field('Indirizzo di fornitura').disabled"), 'modulo: fornitura uguale alla residenza', await value('Indirizzo di fornitura'));
      await p.eval("__t.field('F').click()");
      await p.eval("__t.field('M').click()");
      check(await p.eval("__t.field('M').checked && !__t.field('F').checked"), 'modulo: M e F si escludono');
      // Consensi marketing e profilazione visibili e modificabili sulla pagina (#263)
      for (const cLabel of ['Consenso marketing', 'Consenso profilazione']) {
        const beforeC = await p.eval(`__t.field(${JSON.stringify(cLabel)})?.checked`);
        await p.eval(`__t.field(${JSON.stringify(cLabel)})?.click()`);
        const afterC = await p.eval(`__t.field(${JSON.stringify(cLabel)})?.checked`);
        await p.eval(`__t.field(${JSON.stringify(cLabel)})?.click()`);
        check(typeof beforeC === 'boolean' && afterC === !beforeC, `modulo: casella ${cLabel} presente e modificabile`);
      }
      // Tutti i tipi di contatto del PDF, uno alla volta, e l'esecuzione anticipata
      const terms = () => p.eval("['Appuntamento', 'Porta a porta', 'Contatto cliente', 'Richiesta di esecuzione anticipata'].map((x) => __t.field(x) ? Number(__t.field(x).checked) : '-').join('')");
      const early = "__t.field('Richiesta di esecuzione anticipata')";
      if (await p.eval(`${early}?.checked`)) await p.eval(`${early}.click()`);
      const boxes = [];
      for (const x of ['Appuntamento', 'Contatto cliente', 'Richiesta di esecuzione anticipata', 'Porta a porta']) {
        await p.eval(`(() => { const el = __t.field('${x}'); if (el && !el.checked) el.click(); })()`);
        boxes.push(await terms());
      }
      check(boxes.join() === '1000,0010,0011,0101', 'modulo: i tre tipi di contatto si escludono, l\'esecuzione anticipata a parte', boxes.join());
      // PDF di un'altra persona: il cliente scelto prima non resta selezionato
      const pdf = path.join(DATA, 'scheda-altra-persona.pdf');
      fs.writeFileSync(pdf, (await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: { cognome: 'SCONOSCIUTI', nome: 'ZENO' }, checkboxes: { sesso_m: true } })).body);
      await p.upload('main input[type=file]', [pdf]);
      await p.until("__t.field('Cognome')?.value === 'SCONOSCIUTI'", 'PDF letto', 60000);
      check((await chosen()) === '' && !(await p.eval("!!__t.button('Aggiorna il cliente scelto')")), 'modulo: con il PDF di un altro il cliente di prima non resta scelto', await chosen());
      // Modulo con tipo di contatto ed esecuzione anticipata diversi dalla scheda: si vedono tutti e due, e senza scelta la scheda resta
      const kept = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'TIENE', nome: 'PROVA', modalitaContatto: 'APPUNTAMENTO' })).body.client;
      const own = async () => { const { client } = (await A.call('GET', `/api/clients/${kept.id}`)).body; return `${client.modalitaContatto} ${client.rinunciaRipensamento}`; };
      const sheet = path.join(DATA, 'scheda-porta.pdf');
      fs.writeFileSync(sheet, (await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: { cognome: 'TIENE', nome: 'PROVA' }, checkboxes: { contatto_porta: true, rinuncia_ripensamento: true } })).body);
      const radios = "[...document.querySelectorAll('main input[type=radio]')].map((r) => r.parentElement.textContent + (r.checked ? '*' : '')).join(' | ')";
      const load = async () => {
        await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
        await p.until("!!document.querySelector('main input[type=file]')", 'pagina del modulo');
        await p.upload('main input[type=file]', [sheet]);
        await p.until(`${radios}.length > 0`, 'scelta tra modulo e scheda', 60000);
      };
      const update = async () => {
        await p.click('button', 'Aggiorna il cliente scelto');
        await p.click('button', 'Salva comunque');
        await p.see('aggiornate dal PDF');
      };
      await load();
      const shown = await p.eval(radios);
      check(shown === 'Tieni la scheda: Appuntamento* | Usa il modulo: Porta a porta | Tieni la scheda: No* | Usa il modulo: Sì', 'modulo diverso dalla scheda: si vedono i due valori, con quello della scheda scelto', shown);
      await update();
      check((await own()) === 'APPUNTAMENTO false', 'senza una scelta la scheda resta com\'era', await own());
      await load();
      await p.eval("[...document.querySelectorAll('main input[type=radio]')].filter((r) => r.parentElement.textContent.startsWith('Usa il modulo')).forEach((r) => r.click())");
      await update();
      check((await own()) === 'PORTA_A_PORTA true', 'scelti i valori del modulo: passano sulla scheda', await own());
      await p.until(`${radios} === ''`, 'niente più differenze');
      // Due clienti scelti di fila: restano i dati dell'ultimo
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
      await p.until(`[...(${list}?.options || [])].some((o) => o.value === '${two.id}')`, 'elenco clienti');
      await p.eval(`__t.choose(${list}, '${one.id}')`);
      await p.eval(`__t.choose(${list}, '${two.id}')`);
      await p.settled();
      check((await value('Cognome')) === two.cognome && (await chosen()) === String(two.id), 'modulo: due clienti di fila, dati dell\'ultimo', await value('Cognome'));
      // Dalla pagina Clienti: menu Scheda PDF (moduli vuoti e importazione PDF compilato verso il modulo)
      const countTiene = async () => (await A.call('GET', '/api/clients')).body.clients.filter((c) => /TIENE/.test(c.displayName || '')).length;
      const tieneBefore = await countTiene();
      await p.size(390, 780);
      await p.goto(`${srv.base}/clienti`);
      await p.see('Scheda PDF');
      await p.settled();
      await p.click('button', 'Scheda PDF');
      await p.until("!!__t.button('Scarica vuota — Privati') && !!__t.button('Scarica vuota — Condomini') && !!__t.button('Scarica vuota — Aziende / P.IVA') && !!__t.button('Importa scheda compilata')", 'voci menu Scheda PDF');
      const mobileFit = await p.eval("(() => { const pop = document.querySelector('.app-topbar [popover]:popover-open, main [popover]:popover-open').getBoundingClientRect(); return { pageOk: document.documentElement.scrollWidth <= innerWidth + 1, popOk: pop.left >= 0 && pop.right <= innerWidth + 1 }; })()");
      check(mobileFit.pageOk && mobileFit.popOk, 'clienti a 390 px: menu Scheda PDF senza scorrimento laterale', JSON.stringify(mobileFit));
      await p.press('Escape');
      await p.size(1920, 1080);
      await p.eval("window.__pdfDl = []; if (!window.__pdfFetch) { window.__pdfFetch = window.fetch; window.fetch = async (u, o) => { const r = await window.__pdfFetch(u, o); if (String(u).includes('/api/pdf-forms/templates/')) window.__pdfDl.push({ url: String(u), status: r.status, type: r.headers.get('content-type') || '' }); return r; }; } true");
      for (const [label, kind] of [['Scarica vuota — Privati', 'privati'], ['Scarica vuota — Condomini', 'condomini'], ['Scarica vuota — Aziende / P.IVA', 'business']]) {
        await p.click('button', 'Scheda PDF');
        await p.click('button', label);
        await p.until(`window.__pdfDl.some((x) => x.url.includes('/templates/${kind}/blank'))`, `scarico modulo vuoto ${kind}`);
      }
      const dls = await p.eval('window.__pdfDl');
      check(dls.length === 3 && dls.every((x) => x.status === 200 && x.type.includes('application/pdf')), 'clienti: scarico moduli vuoti Privati, Condomini e Aziende', JSON.stringify(dls));
      await p.upload('.app-topbar input[type=file][accept*=pdf], main input[type=file][accept*=pdf]', [sheet]);
      await p.until("location.pathname === '/pratiche/moduli' && location.search.includes('modulo=scheda') && __t.field('Cognome')?.value === 'TIENE'", 'scheda aperta con i dati del PDF', 60000);
      const dupShown = await p.eval("__t.text().includes('Clienti che potrebbero essere già in archivio:') && __t.text().includes('TIENE')");
      const stateCleared = await p.eval('!history.state?.usr?.importPdfFile');
      const tieneAfter = await countTiene();
      check(dupShown && stateCleared && tieneAfter === tieneBefore, 'clienti: import scheda PDF apre il modulo con avviso doppione, state pulito e senza creare subito il cliente', JSON.stringify({ dupShown, stateCleared, tieneBefore, tieneAfter }));
      check(p.errors.length === 0, 'modulo: nessun errore JavaScript', p.errors[0]);
    }),

    group('Forniture', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      const cl = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'UTENZE', nome: 'PROVA', residenzaVia: 'VIA ROMA', residenzaCiv: '1', residenzaCap: '46100', residenzaComune: 'MANTOVA', residenzaProv: 'MN' })).body.client;
      const supplies = async () => (await A.call('GET', `/api/clients/${cl.id}`)).body.supplyPoints;
      const same = 'Fornitura allo stesso indirizzo di residenza';
      const closed = () => p.until("!document.querySelector('#supply-form')", 'pannello chiuso');
      await p.goto(`${srv.base}/clienti/${cl.id}/utenze`);
      await p.click('button', 'Aggiungi fornitura');
      check(await p.eval(`__t.field('${same}').checked && !__t.field('Civico')?.closest('#supply-form')`), 'utenza nuova: indirizzo della residenza già scelto');
      await p.eval(`__t.field('${same}').click()`);
      await p.fill('Codice POD / PDR', 'IT001E99998888');
      const inForm = (label, value) => p.eval(`(() => { const l = [...document.querySelectorAll('#supply-form label')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); const el = document.getElementById(l.htmlFor); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await inForm('Via', 'VIA PO');
      await inForm('Civico', '12');
      await inForm('Comune fornitura', 'GOITO');
      await p.click('button', 'Salva fornitura');
      await p.see('Mancano alcuni dati');
      await p.click('button', 'Salva comunque');
      await closed();
      let [s] = await supplies();
      check(s.via === 'VIA PO' && s.civico === '12' && s.comune === 'GOITO' && !s.indirizzoUgualePrincipale, 'utenza nuova: via e civico salvati', JSON.stringify(s));
      await p.see('VIA PO 12, GOITO');
      await p.see('Dati per le PDA non indicati');
      await p.click('button', 'Modifica la fornitura IT001E99998888');
      check(await p.eval(`!__t.field('${same}').checked && !!document.querySelector('#supply-form')`), 'modifica: il pannello mostra i dati salvati');
      await inForm('Potenza impegnata (kW)', '4.5');
      await inForm('Consumo annuo (kWh)', '3200');
      await inForm('Fornitore attuale', 'Prova Energia');
      await inForm('CAP', '46');
      await p.click('button', 'Salva fornitura');
      await p.see('CAP non valido: sono 5 cifre.');
      check((await supplies())[0].potenzaImpegnataKw === null, 'modifica: con un errore non si salva nulla e il pannello resta aperto');
      await inForm('CAP', '46044');
      await p.click('button', 'Salva fornitura');
      await closed();
      [s] = await supplies();
      check(s.potenzaImpegnataKw === 4.5 && s.consumoAnnuo === 3200 && s.cap === '46044' && s.via === 'VIA PO' && s.tensione === 'BT_230', 'modifica: potenza, consumo e CAP salvati', JSON.stringify(s));
      await p.see('Potenza 4,5 kW');
      check(!(await p.eval("__t.text().includes('Dati per le PDA non indicati')")), 'riepilogo della fornitura: con la potenza non dice "non indicati"');
      await p.click('button', 'Modifica la fornitura IT001E99998888');
      await p.eval(`__t.field('${same}').click()`);
      await p.click('button', 'Salva fornitura');
      await closed();
      [s] = await supplies();
      check(s.indirizzoUgualePrincipale && !s.via && !s.comune && s.consumoAnnuo === 3200, 'modifica: di nuovo all\'indirizzo di residenza', JSON.stringify(s));
      await p.see('VIA ROMA 1, MANTOVA (MN)');
      await A.call('POST', '/api/supply-points', { clientId: cl.id, commodity: 'GAS', code: '00889999888877', fornitoreAttuale: 'PROVA GAS', consumoAnnuo: 900 });
      await p.goto(`${srv.base}/clienti/${cl.id}/utenze`);
      await p.click('button', 'Modifica la fornitura 00889999888877');
      await p.eval(`__t.field('Cottura').click()`);
      await p.click('button', 'Salva fornitura');
      await closed();
      check(JSON.parse((await supplies()).find((x) => x.commodity === 'GAS').gasUsiJson || '{}').cottura === true, 'modifica: usi del gas salvati');
      // Tipologia: la luce non propone i tipi del gas, ma uno già salvato resta visibile
      const uses = () => p.eval("[...__t.field('Tipologia / Uso').options].map((o) => o.value).join()");
      const useValue = () => p.eval("__t.field('Tipologia / Uso').value");
      const pick = (label, value) => p.eval(`__t.choose(__t.field('${label}'), '${value}')`);
      const light = (await supplies()).find((x) => x.commodity === 'LUCE');
      await p.click('button', 'Modifica la fornitura 00889999888877');
      const gasUses = await uses();
      await p.click('button', 'Annulla');
      await closed();
      await A.call('PUT', `/api/supply-points/${light.id}`, { tipologiaCliente: 'comm' });
      await p.goto(`${srv.base}/clienti/${cl.id}/utenze`);
      await p.click('button', 'Modifica la fornitura IT001E99998888');
      const [savedUse, savedUses] = [await useValue(), await uses()];
      await p.click('button', 'Annulla');
      await closed();
      await p.click('button', 'Aggiungi fornitura');
      const newUses = await uses();
      await pick('Fornitura', 'GAS');
      await pick('Tipologia / Uso', 'ind');
      const asGas = await useValue();
      await pick('Fornitura', 'LUCE');
      check(newUses === 'dom_res,non_res,pertinenza,bta,condominio' && gasUses.endsWith('comm,ind'), 'tipologia: i tipi del gas solo per il gas', `luce ${newUses} | gas ${gasUses}`);
      check(savedUse === 'comm' && savedUses === 'dom_res,non_res,pertinenza,bta,condominio,comm', 'tipologia: un tipo del gas già salvato sulla luce resta visibile', `${savedUse} | ${savedUses}`);
      check(asGas === 'ind' && (await useValue()) === '', 'tipologia: passando da gas a luce il tipo del gas si toglie', `${asGas} → ${await useValue()}`);
      check(p.errors.length === 0, 'utenze: nessun errore JavaScript', p.errors[0]);
    }),

    group('Eliminare e correggere', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'modifiche', PASSWORD);
      const id = (await M.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'CANCELLARE', nome: 'PROVA' })).body.client.id;
      await M.call('POST', '/api/contracts', { clientId: id, supplierId: suppliers[0].id, commodity: 'LUCE', operationType: 'SWITCH', status: 'BOZZA', signDate: localDay(-20), activationDate: localDay(-2) });
      await M.call('POST', `/api/clients/${id}/timeline`, { title: 'Nota sbagliata', eventDate: '2026-02-03' });
      const card = async () => (await M.call('GET', `/api/clients/${id}`)).body;
      // Campo rifiutato dentro "Altri dati": la sezione si apre e l'errore sta sotto il campo
      await p.goto(`${srv.base}/clienti/${id}`);
      check(await p.eval("!document.querySelector('main form details.group').open"), 'Altri dati: chiusi finché non servono');
      await p.eval("document.querySelector('main form details.group').open = true");
      // Senza @ lo rifiuta il browser, prima del server: la sezione si apre lo stesso
      await p.fill('PEC', 'senzachiocciola');
      await p.eval("document.querySelector('main form details.group').open = false");
      await p.click('button', 'Salva');
      await p.until("document.querySelector('main form details.group').open && document.activeElement === __t.field('PEC')", 'PEC senza @ in Altri dati: sezione aperta e cursore sul campo');
      check(true, 'PEC senza @ in Altri dati chiusi: la sezione si apre con il cursore sul campo');
      await p.fill('PEC', 'pec@sbagliata');
      await p.eval("document.querySelector('main form details.group').open = false");
      await p.click('button', 'Salva');
      if (await p.eval("!!__t.button('Salva comunque')")) await p.click('button', 'Salva comunque');
      await p.see('Email non valida: scrivila per intero');
      check(await p.eval("document.querySelector('main form details.group').open && document.activeElement === __t.field('PEC')"), 'errore in Altri dati: sezione aperta e cursore sul campo');
      await p.fill('PEC', '');
      await p.click('button', 'Annulla modifiche');
      // Codice fiscale di un'altra persona: avviso mentre si scrive
      await p.fill('Codice fiscale', 'RSSMRA80A01F205X');
      await p.see('Non corrisponde a: cognome, nome');
      await p.click('button', 'Annulla modifiche');
      // Consenso privacy: segnalato finché non si carica il modulo firmato accanto ai consensi
      await M.call('PUT', `/api/clients/${id}`, { consensoPrivacy: true });
      await p.goto(`${srv.base}/clienti/${id}`);
      const consent = "[...document.querySelectorAll('main details li')].some((x) => x.textContent.includes('Allegato mancante') && x.textContent.includes('Privacy firmata o contratto firmato'))";
      await p.until(consent, 'consenso senza modulo firmato in Da completare');
      const signed = path.join(DATA, 'privacy.pdf');
      fs.writeFileSync(signed, '%PDF-1.4 prova');
      await p.eval("[...document.querySelectorAll('main form h3')].find((h) => h.textContent === 'Consensi firmati').parentElement.querySelector('button').click()");
      await p.until("!!document.querySelector('dialog[open] input[type=file]')", 'finestra classificazione privacy');
      await p.upload('dialog[open] input[type=file]', [signed]);
      await p.click('button', 'Carica e archivia');
      await p.see('Allegato classificato e caricato.');
      await p.until(`!${consent}`, 'modulo caricato: segnalazione tolta');
      const after = await card();
      check(after.media.some((x) => x.category === 'PRIVACY_FIRMATA') && Boolean(after.client.consensoPrivacy), 'privacy firmata caricata accanto ai consensi: segnalazione tolta, consenso invariato');
      // Nota corretta ed eliminata
      await p.goto(`${srv.base}/clienti/${id}/cronologia`);
      await p.click('button', 'Modifica NOTA SBAGLIATA');
      await p.fill('Titolo *', 'Nota giusta');
      await p.click('button', 'Salva');
      await p.see('Nota aggiornata.');
      check((await card()).timeline.some((x) => x.title === 'NOTA GIUSTA' && x.eventDate === '2026-02-03'), 'nota corretta, stessa data');
      await p.click('button', 'Elimina NOTA GIUSTA');
      await p.click('button', 'Elimina');
      await p.see('Nota eliminata.');
      check(!(await card()).timeline.some((x) => x.title === 'NOTA GIUSTA'), 'nota eliminata');
      // Scheda raccolta dati della pratica: dice dove si cambia il tipo di contatto; senza pratica no
      const hint = "[...document.querySelectorAll('main p')].find((x) => x.textContent.includes('valgono per questo modulo'))";
      const hints = [];
      for (const q of ['', `&pratica=${(await card()).contracts[0].id}`]) {
        await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda&clientId=${id}${q}`);
        await p.until("__t.field('Cognome')?.value === 'CANCELLARE'", 'modulo del cliente');
        await p.settled();
        hints.push(await p.eval(`!!${hint}`));
      }
      check(hints.join() === 'false,true', 'modulo di una pratica: avviso sul tipo di contatto', hints.join());
      for (const [w, h, m] of [[390, 780, true], [1920, 1080, false]]) {
        await p.size(w, h, 1, m);
        await p.settled();
        const wide = await p.eval(`[document.documentElement.scrollWidth - innerWidth, ${hint}.getBoundingClientRect().right - innerWidth].filter((x) => x > 1).length`);
        check(wide === 0, `modulo di una pratica: avviso dentro la pagina a ${w} px`, wide);
      }
      // Riquadro dei documenti di una pratica: contratto firmato o Scheda sintetica, collegati subito; poi di nuovo il contratto
      const owner = (await M.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'DOCUMENTI', nome: 'PROVA' })).body.client.id;
      const deal = (await M.call('POST', '/api/contracts', { clientId: owner, supplierId: suppliers[0].id, commodity: 'LUCE', status: 'BOZZA' })).body.contract.id;
      const paper = path.join(DATA, 'sintetica-prova.pdf');
      fs.writeFileSync(paper, '%PDF-1.4\n%%EOF\n');
      await p.goto(`${srv.base}/clienti/${owner}/pratiche`);
      const uploadBtn = "document.querySelector('main button[aria-label=\"Carica: contratto firmato\"]')";
      await p.until(`!!${uploadBtn}`, 'pulsante carica documenti pratica');
      await p.eval(`${uploadBtn}.click()`);
      await p.until("!!document.querySelector('dialog[open] input[type=file]')", 'finestra classificazione pratica');
      const kind = "document.querySelector('dialog[open] select')";
      const offered = await p.eval(`[...${kind}.options].filter((o) => o.value).map((o) => o.textContent).join() + ' / ' + ${kind}.value + ' / ' + (${kind}.tabIndex >= 0)`);
      check(offered === 'Scheda sintetica,Contratto firmato,PDA da firmare,CTE da firmare,CTE firmata / PDA_FIRMATA / true', 'documenti della pratica: scelta tra contratto firmato, PDA, CTE e Scheda sintetica, da tastiera', offered);
      await p.eval(`__t.choose(${kind}, 'SCHEDA_SINTETICA')`);
      await p.upload('dialog[open] input[type=file]', [paper]);
      await p.click('button', 'Carica e archivia');
      await p.see('Allegato classificato e caricato.');
      const linked = (await M.call('GET', `/api/clients/${owner}`)).body.media.map((m) => `${m.category} ${m.contractId === deal}`).join();
      check(linked === 'SCHEDA_SINTETICA true', 'Scheda sintetica caricata dal riquadro della pratica, già collegata', linked);
      for (const [w, h, m] of [[390, 780, true], [1920, 1080, false]]) {
        await p.size(w, h, 1, m);
        await p.settled();
        const wide = await p.eval(`[document.documentElement.scrollWidth - innerWidth, ${uploadBtn}.getBoundingClientRect().right - innerWidth].filter((x) => x > 1).length`);
        check(wide === 0, `documenti della pratica: dentro la pagina a ${w} px`, wide);
      }
      // Pratica: offerta e motivo del KO dal pannello, poi eliminata
      await p.goto(`${srv.base}/clienti/${id}/pratiche`);
      await p.click('button', 'Modifica');
      // Anche l'elenco ha un filtro "Stato": si aspetta il pannello, altrimenti la scelta finisce lì
      await p.until("!!document.querySelector('dialog[open] #contract-quick-edit')", 'pannello di modifica');
      // Ripensamento: niente in bozza, da confermare senza tipo di contatto, poi 14 o 30 giorni
      const panel = "document.querySelector('dialog[open] #contract-quick-edit')";
      // Fine del termine di 14 o 30 giorni dalla firma (20 giorni fa): può spostarsi al giorno lavorativo successivo
      const { withdrawalPeriod } = await import(pathToFileURL(path.join(APP, 'server', 'dist', 'shared', 'src', 'withdrawal.js')).href);
      const ends = (contactType, signDate = localDay(-20)) => withdrawalPeriod({ clientType: 'PRIVATE', contactType, signDate, status: 'ATTIVO' }).lastDay.split('-').reverse().join('/');
      const note = () => p.eval(`[...${panel}.querySelectorAll('p')].map((x) => x.textContent).filter((x) => /ripens/i.test(x) && !/per i privati il ripensamento è di|non si applica il diritto di ripensamento/.test(x)).map((x) => x.replace(/\\s*Diritto di ripensamento \\(Cod\\. consumo art\\. 52\\)$/, '').trim()).filter(Boolean).join(' ')`);
      const sheet = await p.eval("[...document.querySelectorAll('.app-topbar a, main a')].find((x) => x.textContent.includes('Scheda raccolta dati'))?.getAttribute('href')");
      check(sheet === `/pratiche/moduli?modulo=scheda&clientId=${id}&pratica=${(await card()).contracts[0].id}`, 'pratica in bozza: la Scheda raccolta dati si apre con i suoi valori', sheet);
      const notes = [await note()];
      const early = 'L\'esecuzione anticipata non toglie il ripensamento: il diritto resta finché il contratto non è stato eseguito del tutto.';
      await p.choose('Richiesta di esecuzione anticipata', '1');
      check(await note() === early, 'pratica in bozza: l\'esecuzione anticipata non toglie il ripensamento', await note());
      await p.choose('Richiesta di esecuzione anticipata', '0');
      await p.choose('Stato', 'ATTIVO');
      notes.push(await note());
      await p.choose('Tipo di contatto', 'VISITA_RICHIESTA');
      check(await p.eval(`${panel}.textContent.includes('per i privati il ripensamento è di 14 giorni')`), 'pratica: spiegazione sotto il tipo di contatto scelto');
      notes.push(await note());
      await p.choose('Tipo di contatto', 'UFFICIO');
      notes.push(await note());
      await p.choose('Tipo di contatto', 'VISITA_NON_RICHIESTA');
      await p.choose('Richiesta di esecuzione anticipata', '1');
      notes.push(await note());
      const still = 'Il contratto è già attivo, ma il cliente può ancora ripensarci.';
      check(JSON.stringify(notes) === JSON.stringify(['', `Il cliente può ripensarci fino al ${ends(null)}, da confermare: manca il tipo di contatto ${still}`, `Periodo di ripensamento finito il ${ends('VISITA_RICHIESTA')}.`, '',
        `Il cliente può ripensarci fino al ${ends('VISITA_NON_RICHIESTA')} ${still} ${early}`]), 'pratica: fino a quando il cliente può ripensarci', JSON.stringify(notes));
      // Consegna della Scheda sintetica e della copia del contratto, con la riga che dice di chi è l'obbligo
      await openParts(p);
      for (const [label, value] of [['Scheda sintetica consegnata il', localDay(-5)], ['Copia del contratto consegnata il', localDay(-4)]]) {
        await p.eval(`(() => { const e = __t.field(${JSON.stringify(label)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      }
      check(await p.eval(`${panel}.textContent.includes('Wattly registra le date di consegna richieste per legge')`), 'pratica: riga sulla consegna dei documenti');
      for (const [w, h, m] of [[1920, 1080, false], [390, 780, true]]) {
        await p.size(w, h, 1, m);
        await p.settled();
        const wide = await p.eval(`[document.documentElement.scrollWidth - innerWidth, ...[...${panel}.querySelectorAll('select, input, p')].map((e) => e.getBoundingClientRect().right - innerWidth)].filter((x) => x > 1).length`);
        check(wide === 0, `pratica: campi e avviso del ripensamento dentro la pagina a ${w} px`, wide);
        const source = await p.eval(`[...${panel}.querySelectorAll('a')].filter((a) => a.getAttribute('href')?.startsWith('/impostazioni/informazioni#riferimenti/')).map((a) => [a.getAttribute('href'), a.target, a.getBoundingClientRect().right <= innerWidth].join()).join(';')`);
        check(source === '/impostazioni/informazioni#riferimenti/ripensamento,,true;/impostazioni/informazioni#riferimenti/scheda-sintetica,,true', `pratica: collegamenti alle fonti di ripensamento e Scheda sintetica a ${w} px`, source);
      }
      // La fonte non fa perdere le modifiche senza chiedere
      await p.click('link', 'Diritto di ripensamento (Cod. consumo art. 52)');
      await p.see('Modifiche non salvate');
      await p.click('button', 'Annulla');
      await p.until(`!!${panel} && location.pathname.endsWith('/pratiche')`, 'pannello rimasto aperto');
      await p.size(1920, 1080);
      await p.click('button', 'Salva');
      await p.until("!document.querySelector('dialog[open]')", 'pannello di modifica chiuso');
      await p.see('Pratica aggiornata.');
      const saved = (await card()).contracts[0];
      check(saved.contactType === 'VISITA_NON_RICHIESTA' && saved.earlyExecution === true, 'pratica: tipo di contatto ed esecuzione anticipata salvati', JSON.stringify([saved.contactType, saved.earlyExecution]));
      check(saved.summarySheetDate === localDay(-5) && saved.contractCopyDate === localDay(-4), 'pratica: date di consegna salvate', JSON.stringify([saved.summarySheetDate, saved.contractCopyDate]));
      await p.until(`document.querySelector('main table, main').textContent.includes('Il cliente può ripensarci fino al ${ends('VISITA_NON_RICHIESTA')}')`, 'termine anche nell\'elenco');
      // Scheda cliente cambiata senza ricaricare: la pratica nuova parte dai valori di adesso
      await p.click('button', 'Anagrafica');
      await p.eval("document.querySelector('main form details.group').open = true");
      await p.choose('Come è stato contattato', 'CONTATTO_CLIENTE');
      await p.eval("__t.field('Richiesta di esecuzione anticipata').click()");
      for (const [w, h, m] of [[390, 780, true], [1920, 1080, false]]) {
        await p.size(w, h, 1, m);
        await p.settled();
        const wide = await p.eval("[document.documentElement.scrollWidth - innerWidth, __t.field('Richiesta di esecuzione anticipata').closest('div').getBoundingClientRect().right - innerWidth].filter((x) => x > 1).length");
        check(wide === 0, `scheda cliente: esecuzione anticipata dentro la pagina a ${w} px`, wide);
      }
      await p.click('button', 'Salva');
      if (await p.eval("!!__t.button('Salva comunque')")) await p.click('button', 'Salva comunque');
      await p.settled();
      await p.click('button', 'Pratiche (1)');
      await p.click('button', 'Nuova pratica');
      await p.until("!!document.querySelector('dialog[open] #new-contract')", 'pratica nuova');
      const proposed = await p.eval("[__t.field('Tipo di contatto').value, __t.field('Richiesta di esecuzione anticipata').value].join()");
      await p.choose('Stato', 'FIRMATO');
      const newNote = await p.eval("document.querySelector('dialog[open] #new-contract').textContent");
      check(proposed === 'VISITA_RICHIESTA,1' && newNote.includes(`Il cliente può ripensarci fino al ${ends('VISITA_RICHIESTA', localDay())}`), 'pratica nuova: valori proposti dalla scheda cliente, con il termine', proposed);
      await p.size(1920, 1080);
      await p.click('button', 'Annulla');
      await p.click('button', 'Chiudi senza salvare');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      await p.size(1920, 1080);
      await p.click('button', 'Modifica');
      await p.until("!!document.querySelector('dialog[open] #contract-quick-edit')", 'pannello di modifica');
      await p.choose('Stato', 'KO');
      await p.fill('Motivo del KO', 'Dati errati');
      await p.fill('Nome dell\'offerta', 'Offerta corretta');
      await p.click('button', 'Salva');
      await p.until("!document.querySelector('dialog[open]')", 'pannello di modifica chiuso');
      await p.see('Pratica aggiornata.');
      const k = (await card()).contracts[0];
      check(k.koReason === 'DATI ERRATI' && k.offerName === 'OFFERTA CORRETTA' && k.supplierId === suppliers[0].id, 'pratica: offerta e motivo del KO modificati', JSON.stringify([k.koReason, k.offerName]));
      await p.click('button', 'Modifica');
      await p.until("!!document.querySelector('dialog[open] #contract-quick-edit')", 'pannello di modifica');
      await p.click('button', 'Elimina');
      await p.see('Eliminare la pratica?');
      await p.click('button', 'Elimina');
      await p.see('Pratica eliminata.');
      check((await card()).contracts.length === 0, 'pratica eliminata');
      // Cliente eliminato: torna all'elenco
      await p.click('button', 'Altre azioni');
      await p.click('button', 'Elimina cliente');
      await p.see('Con il cliente vengono eliminati');
      await p.click('button', 'Elimina cliente');
      await p.until("location.pathname === '/clienti'", 'elenco dei clienti');
      check((await M.call('GET', `/api/clients/${id}`)).status === 404, 'cliente eliminato');
      // Fornitore: nuovo, regole, eliminato
      await p.goto(`${srv.base}/fornitori`);
      await p.click('button', 'Nuovo fornitore');
      await p.fill('Nome del fornitore', 'FORNITORE DI PROVA');
      await p.click('button', 'Salva fornitore');
      await p.see('Fornitore salvato.');
      await p.until("!document.querySelector('dialog[open]') && location.search.includes('supplier=fornitore-di-prova')", 'scheda del fornitore creato aperta');
      await p.click('button', 'Modifica regole');
      await p.click('button', 'Annulla');
      await p.click('button', 'Modifica regole');
      await p.eval("[...document.querySelectorAll('dialog[open] details')].forEach((d) => { d.open = true; })");
      // Numero fuori limite in una sezione chiusa: la sezione si apre e il cursore va sul campo
      await p.fill('Età massima del cliente (anni)', '9999');
      await p.eval("(window.ageField = __t.field('Età massima del cliente (anni)')).closest('details').open = false");
      await p.click('button', 'Salva regole');
      await p.until("window.ageField.closest('details').open && document.activeElement === window.ageField", 'numero fuori limite: sezione aperta e cursore sul campo');
      await p.fill('Età massima del cliente (anni)', '75');
      await p.click('button', 'Salva regole');
      await p.see('Regole salvate.');
      await p.see('oltre 75 anni');
      const made = (await M.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.name === 'FORNITORE DI PROVA');
      check(made?.rules.maxAgeYears === 75 && made.rules.allowedProfiles.length > 0, 'regole del fornitore scritte dalla pagina', JSON.stringify(made?.rules));
      await p.click('button', 'Altre azioni');
      await p.click('button', 'Elimina fornitore');
      await p.click('button', 'Elimina');
      await p.see('Fornitore eliminato.');
      check(!(await M.call('GET', '/api/suppliers')).body.suppliers.some((s) => s.name === 'FORNITORE DI PROVA'), 'fornitore eliminato');
      check(p.errors.length === 0, 'eliminare e correggere: nessun errore JavaScript', p.errors[0]);
    }),

    group('Affiliazioni', async () => {
      const sold = (await F.call('POST', '/api/suppliers', { name: 'FORNITORE CONTESO' })).body.supplier;
      const agencies = [];
      for (const name of ['AGENZIA ROSSA', 'AGENZIA VERDE']) agencies.push((await F.call('POST', '/api/mandates/agencies', { name, supplierIds: [sold.id] })).body.agency);
      const mandates = [];
      for (const g of agencies) mandates.push((await F.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: g.id })).body.mandate);
      await F.call('PUT', `/api/suppliers/${sold.id}`, { rules: { maxAgeYears: 60, billingFrequency: 'Mensile' } });
      const old = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ANZIANA', nome: 'PROVA', birthDate: `${new Date().getFullYear() - 70}-01-01` })).body.client;
      const differences = async () => (await F.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === sold.id).affiliations.find((a) => a.name === 'AGENZIA ROSSA').differences;
      const openAll = () => p.eval("[...document.querySelectorAll('dialog[open] details')].forEach((d) => { d.open = true; })");
      const p = await controlledPage('affiliato');
      /** La scelta cambia mentre la verifica è in corso: il suo esito, arrivato dopo, non si mostra. */
      const outdated = async (label, hold, run, change, result) => {
        await p.eval(`window.__hold = ${hold}; true`);
        await run();
        await p.until('window.__held.length === 1', `${label}: verifica in corso`);
        await p.eval('window.__hold = null');
        await change();
        await p.eval('window.__release()');
        await p.settled();
        check(await p.eval(`!__t.text().includes(${JSON.stringify(result)})`), `${label}: esito di una scelta cambiata intanto, non mostrato`);
      };
      // Regole di una sola affiliazione: si parte da quelle generali, le voci diverse lo dicono
      await p.goto(`${srv.base}/fornitori?fornitore=${sold.id}`);
      const options = await p.eval("[...__t.field('Regole di').options].map((o) => o.text).join()");
      check(options === 'Fornitore (regole ufficiali),AGENZIA ROSSA,AGENZIA VERDE,AGENZIA PORTALE Dati,Fornitori diretti', 'regole: scelta tra il fornitore e le affiliazioni', options);
      const top = await p.eval("[__t.field('Regole di'), __t.button('Modifica regole'), document.querySelector('main dl'), __t.button('Modifica dati')].map((x) => x.getBoundingClientRect().top).every((y, i, all) => !i || y > all[i - 1])");
      check(top, 'fornitore: prima di chi sono le regole, poi le regole, poi i dati');
      const inList = () => p.eval("[...document.querySelectorAll('main button[class*=text-left]')].filter((x) => x.innerText.includes('prat.')).length");
      const everyone = await inList();
      // I filtri dell'elenco stanno chiusi: il pulsante li apre e dice quanti sono in uso
      const filters = () => p.eval("[document.querySelector('#supplier-filters').hidden, document.querySelector('[aria-controls=supplier-filters]').getAttribute('aria-expanded'), document.querySelector('[aria-controls=supplier-filters]').textContent.trim()].join()");
      const folded = await filters();
      await p.click('button', 'Filtri');
      const unfolded = await filters();
      await p.choose('Agenzia', `a:${agencies[0].id}`);
      check(folded === 'true,false,Filtri' && unfolded === 'false,true,Filtri' && await filters() === 'false,true,Filtri (1)', 'fornitori: filtri chiusi finché non servono, con il numero di quelli in uso', [folded, unfolded, await filters()].join(' | '));
      check(await inList() >= 1 && await inList() <= everyone && await p.eval("[...document.querySelectorAll('main button[class*=text-left]')].filter((x) => x.innerText.includes('prat.')).every((x) => x.innerText.includes('AGENZIA ROSSA') || x.innerText.includes('altre'))"), 'fornitori: filtro per agenzia, con le agenzie in ogni riga', String(await inList()));
      await p.choose('Agenzia', '');
      await p.choose('Regole di', `a:${agencies[0].id}`);
      await p.see('Nessuna differenza: valgono le regole del fornitore.');
      await p.click('button', 'Modifica regole');
      await p.see('regole di AGENZIA ROSSA');
      await openAll();
      check(await p.eval("__t.field('Età massima del cliente (anni)').value === '60' && !__t.text().includes('Diversa.')"), 'regole di un\'affiliazione: i campi partono dalle generali');
      await p.fill('Età massima del cliente (anni)', '75');
      await p.see('Diversa. Senza la modifica: 60');
      await p.fill('Frequenza di fatturazione', 'Bimestrale');
      await p.see('Diversa. Senza la modifica: Mensile');
      await p.click('button', 'Togli la modifica: Frequenza di fatturazione');
      await p.until("!__t.text().includes('Senza la modifica: Mensile') && __t.field('Frequenza di fatturazione').value === 'Mensile'", 'voce tornata alla regola generale');
      check(await p.eval("document.activeElement === __t.field('Frequenza di fatturazione')"), 'ritorno alla regola generale: il cursore resta sul campo');
      await p.click('button', 'Salva regole');
      await p.see('1 voce cambia rispetto alle regole del fornitore.');
      check(JSON.stringify(await differences()) === '{"maxAgeYears":75}', 'salvata solo la voce diversa', JSON.stringify(await differences()));
      check(await p.eval("[...document.querySelectorAll('main dd')].filter((d) => d.textContent.endsWith('a mano')).length === 1 && [...document.querySelectorAll('main dd')].some((d) => d.textContent.endsWith('dal fornitore'))"), 'regole: ogni riga dice da quale livello arriva');
      // La scelta resta nell'indirizzo: il collegamento apre le regole di quell'agenzia
      const link = await p.eval('location.pathname + location.search');
      check(link === `/fornitori?supplier=${sold.slug}&affiliazione=a%3A${agencies[0].id}`, 'regole di un\'agenzia: hanno il loro indirizzo', link);
      await p.goto(srv.base + link);
      check(await p.eval(`__t.field('Regole di').value === 'a:${agencies[0].id}' && __t.text().includes('oltre 75 anni')`), 'collegamento diretto: aperte le regole di quell\'agenzia');
      await p.choose('Regole di', '');
      await p.until("!__t.text().includes('rispetto alle regole del fornitore')", 'regole del fornitore');
      check(await p.eval("__t.text().includes('oltre 60 anni') && !__t.text().includes('oltre 75 anni')"), 'le regole generali non cambiano');
      // «Verifica regole» della scheda cliente apre la pratica nuova, dove sta la verifica, senza salvare nulla
      await p.goto(`${srv.base}/clienti/${old.id}/pratiche`);
      const contractsOf = async () => (await A.call('GET', `/api/clients/${old.id}`)).body.contracts.length;
      const before = await contractsOf();
      await p.click('button', 'Verifica regole');
      await p.until("!!document.querySelector('dialog[open]') && !!__t.field('Mandato')", 'pratica nuova dal pulsante della scheda');
      check(await p.eval("location.pathname.endsWith('/pratiche') && document.querySelector('dialog[open]').innerText.includes('Nuova pratica')") && await contractsOf() === before, 'scheda cliente: «Verifica regole» apre la pratica nuova senza salvarla');
      // Dalla pratica: vale il mandato scelto
      const verdict = async (mandate, text) => {
        await p.choose('Mandato', String(mandate?.id ?? ''));
        await p.until("!__t.text().includes('Regole di Agenzia') && !__t.text().includes('Regole del fornitore')", 'esito di prima tolto');
        await p.choose('Fornitore', String(sold.id));
        await p.click('button', 'Verifica regole');
        await p.see(text);
        return p.eval("/60 anni/.test(document.querySelector('dialog[open]').innerText)");
      };
      const blocked = [await verdict(mandates[0], 'Regole di AGENZIA ROSSA'), await verdict(mandates[1], 'Regole di AGENZIA VERDE'), await verdict(null, 'Regole del fornitore')];
      check(blocked.join() === 'false,true,true', 'verifica dalla pratica: regole del mandato scelto, senza mandato le generali', blocked.join());
      await p.choose('Mandato', String(mandates[0].id));
      await outdated('verifica dalla pratica', '/validate-rules/', () => p.click('button', 'Verifica regole'), () => p.choose('Mandato', String(mandates[1].id)), 'Regole di Agenzia');
      // Vede tutti i clienti ma non gestisce i mandati: sul cliente di un altro sceglie tra quelli del suo agente, non tra i propri
      const { role: viewer } = (await A.call('POST', '/api/roles', { name: 'Vede tutti', permissions: ['clients.all'] })).body;
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'vedetutti', password: 'AgenteProva2027', fullName: 'VEDE TUTTI', roleId: viewer.id });
      const V = session(srv.base, 'UiTest/1.0');
      await V.login('vedetutti', 'AgenteProva2027', PASSWORD);
      await V.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agencies[1].id });
      const v = await browser.newPage();
      await v.signIn(srv.base, 'vedetutti', PASSWORD);
      await v.goto(`${srv.base}/clienti/${old.id}/pratiche?nuova=1`);
      await v.until("!!__t.field('Mandato')", 'pratica nuova');
      await v.settled();
      const choices = "[...__t.field('Mandato').options].map((o) => o.text).join()";
      const offered = await v.eval(choices);
      check(offered === 'Nessun mandato,AGENZIA ROSSA,AGENZIA VERDE' && await v.eval("__t.field('Mandato').value === ''"), 'cliente di un altro agente: si sceglie tra i mandati del suo agente', offered);
      await v.choose('Fornitore', String(sold.id));
      await v.click('button', 'Verifica regole');
      await v.see('Regole del fornitore');
      // Anche correggendo la pratica dall'elenco e collegandone più di una
      const theirs = (await F.call('POST', '/api/contracts', { clientId: old.id, supplierId: sold.id, commodity: 'LUCE', status: 'BOZZA' })).body.contract;
      await v.goto(`${srv.base}/clienti/${old.id}/pratiche?pratica=${theirs.id}`);
      await v.until("__t.field('Mandato')?.options.length > 1", 'mandati della pratica');
      check(await v.eval(choices) === 'Nessun mandato,AGENZIA ROSSA,AGENZIA VERDE', 'pratica di un altro agente: mandati del suo agente', await v.eval(choices));
      await v.goto(`${srv.base}/pratiche`);
      await v.fill('Cerca pratiche', 'ANZIANA');
      await v.until("document.querySelectorAll('main tbody tr').length === 1 && !!__t.css('main tbody input[type=checkbox]')", 'pratica trovata');
      await v.click('css', 'main tbody input[type=checkbox]');
      await v.until("!!__t.field('Mandato a cui collegare')", 'collegamento in blocco');
      const bulk = await v.eval("[...__t.field('Mandato a cui collegare').options].map((o) => o.text).join('|')");
      check(bulk.includes('AFFILIATO PROVA · AGENZIA ROSSA|AFFILIATO PROVA · AGENZIA VERDE') && !(await v.eval("__t.text().includes('Nessun mandato attivo')")), 'collegamento in blocco: mandati di tutti gli agenti, con il nome', bulk);
      await F.call('DELETE', `/api/contracts/${theirs.id}`);
      // Zone servite, anche dal vecchio indirizzo con il cliente: solo le zone, e senza zone lo dice. La scelta c'è perché le regole cambiano
      await p.goto(`${srv.base}/pratiche/verifica?clientId=${old.id}`);
      await p.choose('Fornitore', String(sold.id));
      await p.see('Nessuna zona caricata per questo fornitore');
      check(await p.eval(`__t.text().includes('Zone servite') && !__t.field('Cliente') && !__t.field('Operazione') && !__t.field('Comune di fornitura') && !!__t.field('Agenzia o fornitori diretti') && !!__t.css('main a[href="/fornitori?supplier=${sold.slug}"]')`), 'zone servite senza zone: lo dice, porta al fornitore e non controlla un cliente');
      // Zone proprie: la fonte è quella dell'unica affiliazione con cui vende l'utente, anche se può sceglierne altre
      const zoned = (await F.call('POST', '/api/suppliers', { name: 'FORNITORE CON ZONE' })).body.supplier;
      const blue = (await F.call('POST', '/api/mandates/agencies', { name: 'AGENZIA BLU', supplierIds: [zoned.id] })).body.agency;
      await F.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: blue.id });
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      const zone = db.prepare("INSERT INTO territorial_rules (supplier_slug, rule_kind, comune_norm, agency_id, source_file, updated_at) VALUES (?, 'PROVA', 'MANTOVA', ?, ?, '2026-12-01T00:00:00.000Z')");
      zone.run(zoned.slug, null, 'generale.xlsx');
      zone.run(zoned.slug, blue.id, 'blu.xlsx');
      await p.goto(`${srv.base}/pratiche/verifica`);
      await p.until("!!__t.field('Comune di fornitura')", 'fornitore con zone già scelto');
      check(await p.eval(`__t.field('Fornitore').value === '${zoned.id}'`), 'zone servite: senza richiesta parte da un fornitore con zone');
      await p.goto(`${srv.base}/pratiche/verifica?supplier=${zoned.slug}`);
      const source = () => p.eval("[...document.querySelectorAll('main p')].find((x) => x.textContent.startsWith('Fonte:'))?.textContent.match(/\\w+\\.xlsx/g)?.join() || ''");
      const sources = [await source()];
      await p.click('button', 'Controlla');
      await p.see('Regole di AGENZIA BLU');
      sources.push(await source());
      await p.choose('Agenzia o fornitori diretti', 'diretti');
      sources.push(await source());
      check(sources.join(' ') === 'blu.xlsx blu.xlsx generale.xlsx', 'verifica: fonte delle zone usate davvero', sources.join(' '));
      await outdated('comune o REMI', '/territorial-check/', () => p.click('button', 'Controlla'), () => p.choose('Agenzia o fornitori diretti', `a:${blue.id}`), 'Regole di Fornitori diretti');
      // La regola generale diventa uguale: la voce resta fissata, finché non si torna alla generale. Una voce di una versione futura non rompe la pagina
      await F.call('PUT', `/api/suppliers/${sold.id}`, { rules: { maxAgeYears: 75 } });
      db.prepare('UPDATE affiliation_supplier_rules SET rules_json = ? WHERE agency_id = ?').run('{"maxAgeYears":75,"voceFutura":1}', agencies[0].id);
      db.close();
      await p.goto(`${srv.base}/fornitori?fornitore=${sold.id}`);
      await p.choose('Regole di', `a:${agencies[0].id}`);
      await p.see('Nessuna differenza: valgono le regole del fornitore.');
      check(await p.eval("![...document.querySelectorAll('main dd')].some((d) => d.textContent.endsWith('a mano'))"), 'voce fissata ma uguale alla generale: nessun segno nella pagina');
      await p.click('button', 'Modifica regole');
      await openAll();
      await p.see('Fissata per questa agenzia.');
      await p.fill('CAP esclusi', '46100');
      await p.see("Vale tutto l'elenco: ciò che si aggiunge a quello sotto non arriva qui.");
      await p.click('button', 'Salva regole');
      await p.see('1 voce cambia rispetto alle regole del fornitore.');
      const kept = await differences();
      check(kept.maxAgeYears === 75 && kept.excludedCaps?.join() === '46100', 'salvando altro, la voce fissata resta', JSON.stringify(kept));
      await p.click('button', 'Modifica regole');
      await openAll();
      await p.click('button', 'Togli la modifica: Età massima del cliente (anni)');
      await p.until("!__t.text().includes('Fissata per questa agenzia.')", 'voce non più fissata');
      await p.click('button', 'Salva regole');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      check(JSON.stringify(await differences()) === '{"excludedCaps":["46100"]}', 'tornata alla regola generale: la voce non è più fissata', JSON.stringify(await differences()));
      // Tutte le voci tornano generali
      await p.goto(`${srv.base}/fornitori?fornitore=${sold.id}`);
      await p.choose('Regole di', `a:${agencies[0].id}`);
      await p.click('button', 'Modifica regole');
      await p.click('button', 'Togli tutte le modifiche');
      await p.click('button', 'Salva regole');
      await p.see('Nessuna differenza: valgono le regole del fornitore.');
      check(JSON.stringify(await differences()) === '{}', 'tornate tutte le regole generali');
      await p.goto(`${srv.base}/pratiche/verifica?clientId=${old.id}`);
      await p.choose('Fornitore', String(sold.id));
      await p.settled();
      check(await p.eval("!__t.field('Agenzia o fornitori diretti')"), 'verifica: nessuna scelta se le regole sono uguali');
      check(p.errors.length === 0, 'affiliazioni: nessun errore JavaScript', p.errors[0]);
    }),

    group('Spazi delle affiliazioni', async () => {
      const own = async (username) => {
        const { user } = (await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: `Prova ${username}` })).body;
        const s = session(srv.base, 'UiTest/1.0');
        await s.login(username, 'AgenteProva2027', PASSWORD);
        return { s, id: user.id };
      };
      const { s: S, id: me } = await own('spazi');
      const { s: T, id: other } = await own('spazidue');
      const made = async (who, url, body) => { const r = await who.call('POST', url, body); if (r.status >= 300) throw new Error(`${url}: ${JSON.stringify(r.body)}`); return Object.values(r.body)[0]; };
      const [uno, due, tre] = [await made(A, '/api/suppliers', { name: 'SPAZIO UNO' }), await made(A, '/api/suppliers', { name: 'SPAZIO DUE' }), await made(A, '/api/suppliers', { name: 'SPAZIO TRE' })];
      const [portal, alone] = ['Portale Spazi', 'Portale Spaiato'].map((name) => addDataPortal(DATA, { name }));
      const nord = await made(A, '/api/mandates/agencies', { name: 'AGENZIA SPAZI DAL NOME DAVVERO MOLTO LUNGO PER LA VENDITA DI ENERGIA ELETTRICA E GAS NELLE PROVINCE DEL NORD', supplierIds: [uno.id], portalId: portal, email: 'spazi@example.com' });
      const sud = await made(A, '/api/mandates/agencies', { name: 'AGENZIA SPAZI SUD', supplierIds: [uno.id] });
      const empty = await made(A, '/api/mandates/agencies', { name: 'AGENZIA SPAZI VUOTA', supplierIds: [uno.id] });
      const mandate = {};
      for (const [k, body] of Object.entries({ nord: { kind: 'AGENZIA', agencyId: nord.id, notes: 'nota riservata' }, sud: { kind: 'AGENZIA', agencyId: sud.id }, due: { kind: 'DIRETTO', supplierId: due.id }, tre: { kind: 'DIRETTO', supplierId: tre.id } })) mandate[k] = (await made(S, '/api/mandates', body)).id;
      await made(T, '/api/mandates', { kind: 'AGENZIA', agencyId: nord.id, codes: [{ code: 'CODICE-ALTRUI' }] });
      await made(S, `/api/commission-plans`, { mandateId: mandate.tre, supplierId: tre.id, amount: 77.7, offerName: 'Offerta Spaziale' });
      const client = await made(S, '/api/clients', { clientType: 'PRIVATE', cognome: 'SPAZI', nome: 'PROVA' });
      const sale = (mandateId, supplier, status, commissionExpected, more = {}) => made(S, '/api/contracts', { clientId: client.id, supplierId: supplier.id, commodity: 'LUCE', mandateId, status, commissionExpected, ...more });
      const linked = await sale(mandate.nord, uno, 'PAGATO', 500);
      await sale(mandate.nord, uno, 'BOZZA', 40);
      await sale(mandate.sud, uno, 'PAGATO', 0.1, { commissionPaid: 0.1 });
      await sale(mandate.sud, uno, 'ATTIVO', 33.33);
      await sale(mandate.due, due, 'DA_FATTURARE', 0.2);
      await sale(mandate.tre, tre, 'PAGATO', 20.15);
      await sale(mandate.tre, tre, 'KO', 12.3);
      await sale(null, uno, 'ATTIVO', 0.7);
      // Senza mandato ma già letta dal portale: vale solo la riga del portale
      const read = await sale(null, uno, 'ATTIVO', 300);
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      const line = db.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, gestore, tipologia, stato, provvigione, contract_id, first_seen_at, last_seen_at) VALUES (?, ?, ?, 'SPAZIO UNO', 'Luce', ?, ?, ?, '2026-01-01', '2026-01-01')");
      [[portal, me, 'Pagato', 60.6, linked.id], [portal, me, 'KO', 9.9, null], [portal, me, 'In lavorazione', 0.2, read.id], [alone, me, 'Da fatturare', 5.05, null], [portal, other, 'Pagato', 1000, null]]
        .forEach(([id, who, ...rest], i) => line.run(id, who, `spazi-${i}`, ...rest));
      db.close();

      // I conti: ogni cifra divisa tra le voci dà il totale, uguale a Provvigioni e Riepilogo senza scelta e con ognuna
      const spaces = async (who, scope = 'all') => (await who.call('GET', '/api/mandates/affiliations', undefined, { 'X-Wattly-Scope': scope })).body;
      const { total, affiliations } = await spaces(S);
      const keys = affiliations.map((a) => a.key);
      check(keys.join() === [`a:${nord.id}`, `a:${sud.id}`, 'diretti', `p:${alone}`, 'none'].join(), 'affiliazioni di un agente: le sue agenzie, Fornitori diretti, portale senza agenzia, senza mandato', keys.join());
      const cents = (n) => Math.round(n * 100);
      const FIGURES = ['paid', 'toInvoice', 'inProgress', 'ko'];
      const sums = FIGURES.every((f) => cents(total[f].amount) === affiliations.reduce((n, a) => n + cents(a.figures[f].amount), 0) && total[f].rows === affiliations.reduce((n, a) => n + a.figures[f].rows, 0));
      check(sums && total.contracts === 9 && affiliations.reduce((n, a) => n + a.figures.contracts, 0) === 9, 'affiliazioni: le parti danno il totale', JSON.stringify(total));
      check(FIGURES.map((f) => cents(total[f].amount)).join() === '8085,525,3423,2220', 'affiliazioni: importi attesi, senza bozze e senza contare due volte le pratiche lette dal portale', JSON.stringify(total));
      const wrong = [];
      for (const [key, f] of [['all', total], ...affiliations.map((a) => [a.key, a.figures]), [`d:${due.id}`, affiliations.find((a) => a.key === 'diretti').figures]]) {
        const head = { 'X-Wattly-Scope': key };
        const { totals: t } = (await S.call('GET', '/api/portal/commissions', undefined, head)).body;
        const { total: k } = (await S.call('GET', '/api/dashboard', undefined, head)).body;
        const list = (await S.call('GET', '/api/contracts', undefined, head)).body.contracts;
        const a = [t.pagate, t.daFatturare, t.inLavorazione, t.perseKo, k.paid.amount, k.toInvoice.amount + k.inProgress.amount].map(cents).concat(list.length).join();
        const b = [...FIGURES.map((x) => cents(f[x].amount)), cents(f.paid.amount), cents(f.toInvoice.amount) + cents(f.inProgress.amount), f.contracts].join();
        if (a !== b) wrong.push(`${key}: ${a} invece di ${b}`);
      }
      check(wrong.length === 0, 'affiliazioni: stesse cifre di Provvigioni, Riepilogo e Contratti, anche con la chiave di prima (d:)', wrong.join('; '));
      check(JSON.stringify(await spaces(S, 'diretti')) === JSON.stringify({ total, affiliations }), 'affiliazioni: la scelta in alto non cambia le cifre');
      const all = await spaces(A);
      const empties = all.affiliations.find((a) => a.key === `a:${empty.id}`);
      check(empties?.figures.contracts === 0 && empties.figures.paid.amount === 0 && cents(all.affiliations.find((a) => a.key === `a:${nord.id}`).figures.paid.amount) === 106060, 'affiliazioni: chi segue tutti vede ogni agente e le agenzie ancora vuote');

      // La pagina e gli spazi
      await A.call('PUT', `/api/suppliers/${tre.id}`, { rules: { maxAgeYears: 60 } });
      await A.call('PUT', `/api/suppliers/${tre.id}/affiliations/diretti`, { rules: { maxAgeYears: 75 } });
      const p = await browser.newPage();
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = window.fetch; window.__asked = []; window.fetch = (url, o) => { window.__asked.push([String(url?.url || url), o?.headers?.['X-Wattly-Scope'] || '']); return real(url, o); }; })()` });
      await p.signIn(srv.base, 'spazi', PASSWORD);
      await p.goto(`${srv.base}/fornitori/agenzie`);
      await p.see('Totale di tutte le agenzie');
      // L'elenco è di tutti: anche le agenzie con cui questo agente non ha niente, con le cifre a zero
      const listed = await p.eval("[...document.querySelectorAll('main tbody tr')].map((r) => r.innerText.replace(/\\s+/g, ' ').replace(/^ ?\\d+ /, ''))");
      const others = ['Fornitori diretti Tutti i mandati diretti', 'Portale Spaiato Portale senza agenzia', 'Senza mandato Pratiche da collegare a un mandato'];
      check([nord.name, sud.name, empty.name, ...others].every((x) => listed.filter((r) => r.startsWith(x)).length === 1) && listed.find((r) => r.startsWith(empty.name)).includes('0,00') && await p.eval("__t.text().includes('80,85')"),
        'pagina Agenzie: un solo elenco con le cifre, i fornitori diretti, le altre provenienze con la loro spiegazione e il totale', JSON.stringify(listed));
      await p.click('link', 'Fornitori diretti');
      await p.until("location.pathname === '/fornitori/agenzie/diretti/accesso'", 'spazio aperto');
      check(await p.eval("!__t.button('Modifica dati') && !__t.text().includes(\"Dati dell'agenzia\")"), 'fornitori diretti: nessun dato di un\'agenzia da modificare');
      await p.click('link', 'Provvigioni e piani');
      await p.see('Offerta Spaziale');
      check(await p.eval("__t.text().includes('SPAZIO DUE') && __t.text().includes('SPAZIO TRE') && !__t.text().includes('SPAZIO UNO')"), 'spazio: solo i fornitori di quella affiliazione');
      // Con un'altra scelta in alto le richieste valgono per lo spazio e la scelta salvata non cambia
      await S.call('PUT', '/api/preferences/scope', { value: `a:${sud.id}` });
      await p.goto(`${srv.base}/fornitori/agenzie/diretti/provvigioni`);
      await p.see('vale per le altre pagine, non per questa agenzia');
      const asked = async (part) => p.eval(`window.__asked.filter(([u]) => u.includes(${JSON.stringify(part)})).map(([, k]) => k).join()`);
      check(/^diretti(,diretti)*$/.test(await asked('/api/portal/commissions')) && await p.eval("__t.text().includes('Offerta Spaziale')"), 'spazio: le richieste usano la sua affiliazione', await asked('/api/portal/commissions'));
      await p.click('link', 'Fornitori e regole');
      await p.see('Regola del fornitore: 60');
      await p.click('link', 'Apri le regole di SPAZIO TRE');
      await p.until("__t.field('Regole di')?.value === 'diretti'", 'regole aperte su quella affiliazione');
      check(await p.eval("location.pathname === '/fornitori' && document.querySelector('main button[aria-current=true]')?.textContent.includes('SPAZIO TRE') && __t.text().includes('oltre 75 anni') && !__t.text().includes('oltre 60 anni')"), 'spazio: il collegamento apre le regole del fornitore per quella affiliazione');
      await p.goto(`${srv.base}/fornitori/agenzie/diretti/documenti`);
      check(/^diretti(,diretti)*$/.test(await asked('/api/modulistica')) && await p.eval("__t.text().includes('Nessun documento')"), 'spazio: documenti della sua affiliazione', await asked('/api/modulistica'));
      const saved = (await S.call('GET', '/api/preferences')).body;
      check(JSON.stringify(saved).includes(`"scope":"a:${sud.id}"`), 'spazio: la scelta salvata non cambia', JSON.stringify(saved).slice(0, 300));
      await p.goto(`${srv.base}/fornitori/agenzie/a:${nord.id}/accesso`);
      check(await p.eval("__t.text().includes('SPAZI@EXAMPLE.COM') && __t.text().includes('Portale Spazi') && !__t.text().includes('CODICE-ALTRUI') && !__t.text().includes('PROVA SPAZIDUE')"), 'spazio: contatti e portale, niente degli altri agenti');
      await p.goto(`${srv.base}/fornitori/agenzie/none`);
      check(await p.eval("!!__t.link('Collega le pratiche') && !document.querySelector('.app-topbar [role=navigation], main [role=navigation]')"), 'senza mandato: collegamento per assegnarle, nessuna scheda');
      // In alto è scelta l'agenzia Sud: il collegamento passa a "Senza mandato", altrimenti l'elenco sarebbe vuoto
      await p.click('link', 'Collega le pratiche');
      await p.until("location.pathname === '/pratiche' && __t.text().includes('Vedi solo: Senza mandato') && /spazi prova|prova spazi/i.test(__t.text())", 'senza mandato: il collegamento mostra le pratiche da collegare');
      // La pagina salva la scelta poco dopo: si rimette quella di prima solo quando è arrivata
      for (let n = 0; n < 50 && !JSON.stringify((await S.call('GET', '/api/preferences')).body).includes('"scope":"none"'); n++) await new Promise((r) => { setTimeout(r, 100); });
      await S.call('PUT', '/api/preferences/scope', { value: `a:${sud.id}` });
      await p.goto(`${srv.base}/fornitori/agenzie/p:${alone}`);
      check(await p.eval("__t.text().includes('Lo abbina l') && !__t.link('Vai alle agenzie')"), 'portale senza agenzia: chi non può abbinarlo sa a chi rivolgersi');
      // Un'agenzia senza un suo mandato: i dati, che sono di tutti, e niente altro
      await p.goto(`${srv.base}/fornitori/agenzie/a:${empty.id}/regole`);
      check(await p.eval("document.querySelector('h1').textContent === 'AGENZIA SPAZI VUOTA' && __t.text().includes('SPAZIO UNO') && __t.text().includes('Nessun mandato e nessuna pratica') && !__t.button('Modifica dati') && !__t.button('Elimina agenzia') && !document.querySelector('.app-topbar [role=navigation], main [role=navigation]') && !__t.text().includes(\"Documenti dell'agenzia\")"), 'agenzia senza un proprio mandato: solo i dati, da leggere');
      for (const key of ['a:999999', 'boh', '%25']) {
        await p.goto(`${srv.base}/fornitori/agenzie/${key}/regole`);
        check(await p.eval("__t.text().includes('Agenzia non trovata') && !!__t.link('Tutte le agenzie')"), `spazio non visibile (${key}): messaggio e via d'uscita`);
      }
      // Riepilogo: sempre tutte le affiliazioni, come i totali; una scelta salvata prima (d:) vale Fornitori diretti
      const block = "[...document.querySelectorAll('main section')].find((x) => x.textContent.includes('Per agenzia, mandato e fornitore'))";
      const shown = () => p.eval(`[...${block}.querySelectorAll('tbody a')].map((a) => a.textContent).join('|')`);
      await p.goto(`${srv.base}/provvigioni`);
      check((await shown()).split('|').length === 5, 'Riepilogo: con una scelta, tutte le righe come i totali', await shown());
      await S.call('PUT', '/api/preferences/scope', { value: `d:${due.id}` });
      await p.goto(`${srv.base}/provvigioni`);
      check(await p.eval("!!__t.button('Mandato mostrato: Fornitori diretti')"), 'selettore: una scelta salvata prima vale Fornitori diretti', await shown());
      await S.call('PUT', '/api/preferences/scope', { value: '' });
      await p.goto(`${srv.base}/provvigioni`);
      check((await shown()).split('|').length === 5, 'Riepilogo: una riga per affiliazione', await shown());
      // Agenzia → mandato → fornitore: i mandati in vista, i fornitori aprendoli
      const parts = () => p.eval(`[...${block}.querySelectorAll('tbody tr')].map((r) => r.cells[1].innerText.split('\\n')[0].trim() + ' ' + r.cells[3].innerText.split('\\n')[0].replace(/\\s/g, ' '))`);
      const closed = await parts();
      check(closed.includes('Mandato di PROVA SPAZI 0,10 €') && closed.includes('Diretto SPAZIO TRE 20,15 €') && !closed.includes('SPAZIO UNO 0,10 €'), 'Riepilogo: i mandati sotto la loro agenzia', closed.join('; '));
      await p.click('button', 'Apri tutto');
      const opened = await parts();
      check(opened.includes('SPAZIO UNO 0,10 €') && opened.length > closed.length && await p.eval("!!__t.button('Chiudi tutto')"), 'Riepilogo: i fornitori dentro i mandati', opened.join('; '));
      await p.click('button', 'Chiudi tutto');
      check((await parts()).length === 5, 'Riepilogo: chiuse, restano le agenzie');
      // Importi: con una scelta in alto il totale resta quello di tutti, e la pagina lo dice
      await S.call('PUT', '/api/preferences/scope', { value: `a:${sud.id}` });
      await p.goto(`${srv.base}/provvigioni`);
      const everything = `${total.paid.amount.toLocaleString('it-IT', { minimumFractionDigits: 2 })} €`;
      check(await p.eval(`__t.text().includes(${JSON.stringify(everything)}) && __t.text().includes('qui il totale è sempre di tutte le agenzie')`), 'Importi: sempre il totale di tutti i mandati', everything);
      await S.call('PUT', '/api/preferences/scope', { value: '' });
      // Piani: agenzia e mandato valgono per tutte e due le parti
      const plan = new DatabaseSync(path.join(DATA, 'wattly.db'));
      plan.exec('PRAGMA busy_timeout = 5000;');
      plan.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, importo, synced_at) VALUES (?, ?, 'SPAZIO UNO', 'Offerta dal Nord', 50, '2026-01-01')").run(portal, me);
      plan.close();
      await p.goto(`${srv.base}/provvigioni/piani`);
      const plans = () => p.eval("['Offerta Spaziale', 'Offerta dal Nord'].filter((x) => __t.text().includes(x)).join()");
      await p.see('Offerta Spaziale');
      const both = await plans();
      await p.choose('Agenzia', `a:${nord.id}`);
      await p.settled();
      const north = [await plans(), await p.eval("[...document.querySelectorAll('select[aria-label=Mandato] option')].length")];
      await p.choose('Agenzia', 'diretti');
      await p.choose('Mandato', String(mandate.tre));
      await p.settled();
      check([both, ...north, await plans()].join(' | ') === 'Offerta Spaziale,Offerta dal Nord | Offerta dal Nord | 2 | Offerta Spaziale', 'Piani: agenzia e mandato filtrano i piani a mano e quelli del portale', [both, ...north, await plans()].join(' | '));
      await p.choose('Agenzia', '');
      const wide = [];
      for (const [w, h] of [[375, 780], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]]) {
        await p.size(w, h, 1, w === 375);
        for (const url of ['', `/a:${empty.id}`, ...['provvigioni', 'regole', 'documenti', 'accesso'].map((t) => `/a:${nord.id}/${t}`), '/diretti/provvigioni', '/none', `/p:${alone}`]) {
          await p.goto(`${srv.base}/fornitori/agenzie${url}`);
          const over = await p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
          if (over > 1) wide.push(`${w} ${url}: ${over}`);
        }
      }
      check(wide.length === 0, 'affiliazioni: nessuno scorrimento di lato a 375, 768, 1024, 1280, 1440 e 1920', wide.join('; '));
      // Scheda Documenti: un file caricato a mano per un fornitore dell'agenzia si apre in anteprima. Poi si toglie, gli altri gruppi non lo vedono più
      const sheet = new FormData();
      for (const [k, v] of Object.entries({ supplierSlug: uno.slug, category: 'ALTRO' })) sheet.append(k, v);
      sheet.append('file', new Blob([await fakeBillPdf({ name: 'SPAZIO PROVA' })], { type: 'application/pdf' }), 'Scheda dello spazio.pdf');
      const uploaded = await A.call('POST', '/api/modulistica/upload', sheet);
      check(uploaded.status === 201, 'spazio: documento di prova caricato', JSON.stringify(uploaded.body));
      await p.goto(`${srv.base}/fornitori/agenzie/a:${nord.id}/documenti`);
      await p.click('button', 'Apri Scheda dello spazio');
      await p.until("!!document.querySelector('dialog[open] [data-pdf-src]')", 'anteprima aperta nello spazio');
      const served = await p.eval("fetch(document.querySelector('dialog [data-pdf-src]').getAttribute('data-pdf-src')).then((r) => r.status + ' ' + r.headers.get('content-type') + ' ' + r.headers.get('content-disposition').split(';')[0])");
      check(served === '200 application/pdf inline', 'spazio: anteprima del documento dalla scheda Documenti', served);
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'anteprima chiusa');
      check((await A.call('DELETE', `/api/modulistica/${uploaded.body.id}`)).status === 200, 'spazio: documento di prova tolto');
      check(p.errors.length === 0, 'affiliazioni: nessun errore JavaScript', p.errors[0]);
    }),

    group('Livelli e lettura', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'aspetto', PASSWORD);
      const row = (name) => `[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(name)}))`;
      // Livello nel mandato diretto
      await p.goto(`${srv.base}/fornitori/mandati`);
      await p.eval(`${row('Mandato diretto')}.querySelector('button').click()`);
      await p.click('button', 'Aggiungi livello');
      await p.fill('Livello 1', '4.5');
      await p.until("__t.field('Livello 1')?.value === '4.5'", 'livello scritto nel campo');
      await p.click('button', 'Salva mandato');
      await p.see('Mandato salvato.');
      // Altri gruppi creano intanto mandati diretti loro: si cerca quello appena cambiato, non il primo
      const directs = (await A.call('GET', '/api/mandates')).body.mandates.filter((m) => m.kind === 'DIRETTO');
      const direct = directs.find((m) => m.levels[0]?.level === '4,5');
      check(Boolean(direct), 'livello scritto nel mandato', JSON.stringify(directs.map((m) => m.levels)));
      // Importo per quel livello, poi copia in un altro mandato dello stesso fornitore
      await p.goto(`${srv.base}/provvigioni/piani`);
      await p.click('button', 'Nuovo importo');
      await p.choose('Mandato', String(direct.id));
      await p.fill('Importo per pratica €', '77');
      await p.fill('Livello', '4,5');
      await p.press('Enter');
      await p.see('Importo aggiunto al piano.');
      // L'avviso arriva prima della tabella riletta dal server
      await p.settled();
      check(await p.eval(`!!${row('4,5')}`), 'livello nella tabella dei piani');
      const twin = (await A.call('POST', '/api/mandates', { userId: (await A.call('GET', '/api/users')).body.users.find((u) => u.username === 'colori').id, kind: 'DIRETTO', supplierId: direct.supplierId })).body.mandate;
      await p.reload();
      await p.click('button', 'Copia da un altro mandato');
      await p.choose('Copia da', String(direct.id));
      await p.choose('Nel mandato', String(twin.id));
      await p.click('button', 'Copia gli importi');
      await p.see('Importi copiati: 1');
      check(true, 'piano copiato in un altro mandato');
      await A.call('DELETE', `/api/mandates/${twin.id}`);
      // Lettura di una scansione: a che punto è; un altro file scelto nel frattempo la sostituisce
      const images = await fakeBillImages();
      const [scan, pdf] = [path.join(DATA, 'scansione.pdf'), path.join(DATA, 'con-testo.pdf')];
      const { PDFDocument } = requireServer('pdf-lib');
      const three = await PDFDocument.create();
      const src = await PDFDocument.load(images.scanPdf);
      for (let i = 0; i < 3; i++) three.addPage((await three.copyPages(src, [0]))[0]);
      fs.writeFileSync(scan, await three.save());
      fs.writeFileSync(pdf, await fakeBillPdf({ name: 'ANNA VERDI', cf: 'VRDNNA85A41F205X' }));
      await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
      await p.upload('main input[type=file]', [scan]);
      await p.until("/Lettura della pagina \\d di 3/.test(__t.text())", 'pagina in lettura', 60000);
      check(true, 'lettura di una scansione: pagina X di 3');
      await p.upload('main input[type=file]', [pdf]);
      // Su un PC carico il motore di lettura impiega più dei 15 s di attesa normali
      await p.until("__t.text().includes('Documento letto')", 'documento letto', 60000);
      check(await p.eval("[...document.querySelectorAll('main input')].some((i) => /VERDI/i.test(i.value))"), 'altro file scelto durante la lettura: compaiono i suoi dati');
      // Foto HEIC: si vede la copia convertita; se non si converte la lettura va avanti e c'è una spiegazione
      const seen = path.join(DATA, 'vista.heic');
      fs.writeFileSync(seen, fakeHeic());
      await p.upload('main input[type=file]', [seen]);
      await p.until("document.querySelector('main img[alt=\"Anteprima documento\"]')?.naturalWidth === 160", 'foto HEIC disegnata', 90000);
      check(true, 'nuovo cliente da bolletta: foto HEIC appena scelta visibile');
      const heic = path.join(DATA, 'foto.heic');
      fs.writeFileSync(heic, Buffer.from('non una foto vera'));
      await p.upload('main input[type=file]', [heic]);
      await p.until("__t.text().includes('La foto HEIC non si può mostrare') && __t.text().includes('Il testo non si legge')", 'spiegazione al posto dell\'anteprima', 60000);
      check(!(await p.eval("!!document.querySelector('main img[alt=\"Anteprima documento\"]')")), 'foto HEIC non convertibile: spiegazione, lettura conclusa, niente immagine rotta');
      check(p.errors.length === 0, 'livelli e lettura: nessun errore JavaScript', p.errors[0]);
    }),

    group('Colori', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'colori', PASSWORD);
      const pages = ['/', '/clienti', '/pratiche/scadenze', '/pratiche', '/provvigioni', '/provvigioni', '/provvigioni/piani', '/pratiche/moduli', '/pratiche/moduli?modulo=scheda', '/fornitori/mandati', '/fornitori', '/impostazioni/profilo#preferenze', '/impostazioni/dati#registro', `/clienti/${clients[0].id}`, `/clienti/${clients[0].id}/pratiche`];
      for (const [theme, label] of [['light', 'chiaro'], ['dark', 'scuro'], ['contrast', 'alto contrasto']]) {
        await p.eval(`fetch('/api/preferences/ui.theme', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: '${theme}' }) }).then((r) => r.status)`);
        await p.goto(srv.base);
        await p.until(`document.documentElement.dataset.theme === '${theme}'`, `tema ${label}`);
        await contrast(p, pages, label);
      }
      // Ogni colore con ogni tema: si cambiano gli attributi di <html>, senza ricaricare
      const accents = await p.eval("[...document.styleSheets].flatMap((x) => [...x.cssRules]).map((r) => /^(?:html|:root)?\\[data-accent=[\"']?(\\w+)/.exec(r.selectorText || '')?.[1]).filter(Boolean)");
      const names = [...new Set(['sky', ...accents])];
      check(names.length === 5, 'colori principali trovati nel foglio di stile', names.join());
      for (const url of ['/', '/clienti', '/impostazioni/profilo#preferenze']) {
        await p.goto(srv.base + url);
        const faint = await p.eval(`(async () => {
          const still = new CSSStyleSheet();
          still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important; }');
          document.adoptedStyleSheets = [still];
          const bad = new Map();
          for (const theme of ['light', 'dark', 'contrast'])
            for (const accent of ${JSON.stringify(names)}) {
              Object.assign(document.documentElement.dataset, { theme, accent });
              await new Promise((ok) => setTimeout(ok));
              for (const b of __t.lowContrast()) { const at = bad.get(b) ?? []; at.push([theme, accent].join('/')); bad.set(b, at); }
            }
          return [...bad].map(([b, at]) => b + ' in ' + at.length + ': ' + at.slice(0, 4).join(', '));
        })()`);
        check(faint.length === 0, `contrasto dei testi in ${url}: ogni colore e tema`, faint.slice(0, 40).join('\n     '));
      }
    }),

    group('Selezione delle righe', async () => {
      const p = await browser.newPage({ width: 1920, height: 1080 });
      await p.signIn(srv.base, 'aspetto', PASSWORD);
      const made = [];
      for (const nome of ['UNO', 'DUE', 'TRE']) made.push((await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SCELTARIGHE', nome, email: `${nome.toLowerCase()}@example.com` })).body.client);
      await p.goto(`${srv.base}/clienti?q=SCELTARIGHE`);
      const boxes = "[...document.querySelectorAll('main tbody input[type=checkbox]')]";
      const bar = `document.querySelector('[role=region][aria-label="Righe selezionate"]')`;
      if (!(await p.eval(`${boxes}.length === 3`))) { await p.eval("(() => { const i = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'SCELTARIGHE'); i.dispatchEvent(new Event('input', { bubbles: true })); })()"); }
      await p.until(`${boxes}.length === 3`, 'tre clienti trovati');
      check(!(await p.eval(`!!${bar}`)), 'selezione: senza righe scelte niente barra');
      await p.eval(`${boxes}[0].click()`);
      await p.until(`${bar}?.innerText.includes('1 riga selezionata')`, 'una riga scelta');
      await p.eval("document.querySelector('main thead input[type=checkbox]').click()");
      await p.until(`${bar}?.innerText.includes('3 righe selezionate')`, 'tutte scelte');
      check(await p.eval(`['Esporta selezionati', 'Copia recapiti', 'Elimina'].every((t) => ${bar}.innerText.includes(t))`), 'selezione: esportazione e azioni in blocco nella barra');
      await p.click('button', 'Annulla selezione');
      await p.until(`!${bar} && ${boxes}.every((b) => !b.checked)`, 'selezione tolta');
      // Eliminazione in blocco: solo le righe scelte, dopo una sola conferma
      const rowOf = (nome) => `[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes('${nome}'))`;
      for (const nome of ['UNO', 'DUE']) await p.eval(`${rowOf(`SCELTARIGHE ${nome}`)}.querySelector('input[type=checkbox]').click()`);
      await p.until(`${bar}?.innerText.includes('2 righe selezionate')`, 'due righe scelte');
      await p.eval(`[...${bar}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Elimina').click()`);
      await p.until("!!document.querySelector('dialog[open]')", 'conferma');
      const still = () => Promise.all(made.map(async (x) => (await A.call('GET', `/api/clients/${x.id}`)).status));
      check((await still()).every((x) => x === 200), 'eliminazione in blocco: prima della conferma non cambia nulla');
      await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => /^(Elimina|Sposta)/.test(b.textContent.trim())).click()");
      await p.until(`${boxes}.length === 1 && !${bar}`, 'resta una riga');
      check(await p.eval(`!!${rowOf('SCELTARIGHE TRE')}`), 'eliminazione in blocco: tolte solo le righe scelte');
      // Telefono: una casella in ogni scheda e quella per tutte
      await p.size(390, 800, 1, true);
      await p.until("document.querySelectorAll('main [role=listitem] input[type=checkbox]').length === 1 && __t.text().includes('Seleziona tutte (1)')", 'caselle nelle schede');
      await p.eval("document.querySelector('main [role=listitem] input[type=checkbox]').click()");
      await p.until(`${bar}?.innerText.includes('1 riga selezionata')`, 'scheda scelta');
      check(await p.eval('document.documentElement.scrollWidth <= innerWidth'), 'telefono: la barra della selezione non allarga la pagina');
      // «Ignora avviso» in blocco: le voci del cliente scelto passano tra le accettate, poi tornano
      await p.size(1920, 1080);
      await p.goto(`${srv.base}/clienti/da-sistemare`);
      const issues = async () => (await A.call('GET', `/api/issues?clientId=${made[2].id}`)).body.issues;
      const mine = "[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes('SCELTARIGHE TRE'))";
      const before = await issues();
      await p.until(`!!${mine}`, 'cliente da sistemare');
      await p.eval(`${mine}.querySelector('input[type=checkbox]').click()`);
      await p.until(`!!${bar}`, 'barra della selezione');
      await p.eval(`[...${bar}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Ignora avviso').click()`);
      await p.until(`!${bar}`, 'selezione conclusa');
      const after = await issues();
      check(before.every((i) => !i.accepted) && after.some((i) => i.accepted), '«Ignora avviso» in blocco: voci accettate', JSON.stringify(after.map((i) => [i.code, i.accepted])));
      check(p.errors.length === 0, 'selezione: nessun errore JavaScript', p.errors[0]);
    }),

    group('Azioni in blocco', async () => {
      const B = session(srv.base, 'UiTest/1.0');
      await B.login('admin', PASSWORD);
      const p = await browser.newPage({ width: 1920, height: 1080 });
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
      await p.signIn(srv.base, 'admin', PASSWORD);
      const bar = `document.querySelector('[role=region][aria-label="Righe selezionate"]')`;
      const pick = async (text) => {
        const row = `[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes('${text}'))`;
        await p.until(`!!${row}`, `riga ${text}`);
        await p.eval(`${row}.querySelector('input[type=checkbox]').click()`);
      };
      const press = (name) => p.eval(`[...${bar}.querySelectorAll('button')].find((b) => b.textContent.trim() === '${name}').click()`);
      const confirm = async () => {
        await p.until("!!document.querySelector('dialog[open]')", 'conferma');
        const label = await p.eval("(() => { const d = document.querySelector('dialog[open]'); const b = d.querySelector('button[data-autofocus]') || [...d.querySelectorAll('button')].filter((x) => !x.closest('[aria-live]')).at(-1); return b?.textContent.trim() || ''; })()");
        check(Boolean(label), 'conferma: pulsante trovato');
        await p.click('button', label);
        await p.until("!document.querySelector('dialog[open]')", 'conferma chiusa');
      };
      const client = (await B.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'BLOCCO', nome: 'PROVA' })).body.client;
      // Scadenze: collega solo le pratiche scelte
      const { mandate } = (await B.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: suppliers[0].id })).body;
      const deals = [];
      for (const code of ['BLOCCO-1', 'BLOCCO-2', 'BLOCCO-3']) {
        deals.push((await B.call('POST', '/api/contracts', { clientId: client.id, supplierId: suppliers[0].id, commodity: 'LUCE', status: 'ATTIVO', crmContractCode: code, signDate: localDay(-300), activationDate: localDay(-280), expiryDate: localDay(20 + deals.length) })).body.contract.id);
      }
      const linked = async () => { const all = (await B.call('GET', '/api/contracts?onlySchedule=1')).body.contracts; return deals.map((id) => all.find((x) => x.id === id).mandateId ?? null); };
      const start = await linked();
      await p.goto(`${srv.base}/pratiche/scadenze`);
      await p.until("document.querySelectorAll('main tbody input[type=checkbox]').length > 2", 'scadenze');
      await p.fill('Cerca', 'BLOCCO').catch(() => {});
      const chooseTwo = () => p.eval("[...document.querySelectorAll('main tbody tr')].filter((r) => r.textContent.includes('BLOCCO PROVA')).slice(0, 2).forEach((r) => r.querySelector('input[type=checkbox]').click())");
      await p.until("[...document.querySelectorAll('main tbody tr')].filter((r) => r.textContent.includes('BLOCCO PROVA')).length === 3", 'tre pratiche in scadenza');
      await chooseTwo();
      await p.until(`${bar}?.innerText.includes('2 righe selezionate') && !!${bar}.querySelector('option[value="${mandate.id}"]')`, 'due pratiche scelte');
      await p.choose('Mandato a cui collegare', String(mandate.id));
      await press('Collega al mandato');
      await confirm();
      await p.until(`!${bar}`, 'collegamento concluso');
      const after = await linked();
      check(after.filter((m) => m === mandate.id).length === 2 + start.filter((m) => m === mandate.id).length, 'scadenze in blocco: collegate solo le due scelte', JSON.stringify([start, after]));
      // Scollega subito dopo (con la notifica di successo ancora visibile dentro la pagina)
      await chooseTwo();
      await p.until(`${bar}?.innerText.includes('2 righe selezionate')`, 'scadenze: due pratiche riscelte');
      await press('Scollega');
      await confirm();
      await p.until(`!${bar}`, 'scollegamento concluso');
      const unlinked = await linked();
      check(JSON.stringify(unlinked) === JSON.stringify(start), 'scadenze in blocco: scollegate solo le due scelte', JSON.stringify([start, unlinked]));
      // La selezione si svuota quando il filtro nasconde le righe scelte
      await chooseTwo();
      await p.until(`${bar}?.innerText.includes('2 righe selezionate')`, 'scadenze: due scelte prima del filtro');
      await p.fill('Cerca scadenze', 'NESSUNA-CORRISPONDENZA-ZZZ');
      await p.until(`!${bar}`, 'selezione svuotata dal filtro');
      // Eliminazioni con un errore a metà: si toglie il resto e il messaggio dice quale file è rimasto
      const partial = async (label, names, failing, there) => {
        await p.eval(`window.__fail = new RegExp('DELETE .*/${failing}$'); true`);
        for (const n of names) await pick(n);
        await p.until(`${bar}?.innerText.includes('2 righe selezionate')`, `${label}: due scelti`);
        await press('Elimina');
        await confirm();
        await p.until(`!${bar} && __t.text().includes('Errore di prova')`, `${label}: esito`);
        const left = await there();
        check(left.includes(names[0]) && !left.includes(names[1]) && await p.eval(`__t.text().includes('${names[0]} (Errore di prova)')`), `${label}: un errore non ferma gli altri e viene detto`, JSON.stringify(left));
      };
      const files = ['blocco-uno.csv', 'blocco-due.csv'];
      const docs = [];
      for (const name of files) {
        const form = new FormData();
        for (const [k, v] of Object.entries({ supplierSlug: 'generale', supplierLabel: 'Generale', category: 'CTE' })) form.append(k, v);
        form.append('file', new Blob([name]), name);
        docs.push((await B.call('POST', '/api/modulistica/upload', form)).body.id);
      }
      await p.goto(`${srv.base}/offerte`);
      await p.fill('Cerca nei documenti', 'blocco-');
      await partial('documenti in blocco', files, docs[0], async () => JSON.stringify((await B.call('GET', '/api/modulistica')).body));
      await B.call('DELETE', `/api/modulistica/${docs[0]}`);
      // Allegati del cliente: eliminazione in blocco con un errore a metà (anche con la notifica precedente ancora aperta)
      const mediaNames = ['allegato-uno.pdf', 'allegato-due.pdf'];
      const mediaIds = [];
      for (const name of mediaNames) {
        const form = new FormData();
        form.append('clientId', String(client.id));
        form.append('category', 'ALTRO');
        form.append('files', new Blob(['%PDF-1.4 inventato']), name);
        const uploaded = (await B.call('POST', '/api/media/upload', form)).body;
        mediaIds.push((uploaded.files ?? uploaded.media ?? [uploaded])[0].id);
      }
      await p.goto(`${srv.base}/clienti/${client.id}/allegati`);
      await partial('allegati in blocco', mediaNames, mediaIds[0], async () => JSON.stringify((await B.call('GET', `/api/clients/${client.id}`)).body.media));
      await B.call('DELETE', `/api/media/${mediaIds[0]}`);
      // Etichette dei clienti: scheda (tastiera e suggerimenti), filtro esatto e azione in blocco
      const second = (await B.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ETICHETTE', nome: 'PROVA', tags: 'PROVA' })).body.client;
      const tagsOf = async (id) => (await B.call('GET', `/api/clients/${id}`)).body.client.tags;
      const chips = "[...document.querySelectorAll('main ul[aria-label=\"Etichette\"] button')].map((b) => b.textContent.trim()).join()";
      const saveCard = async () => {
        await p.click('button', 'Salva');
        // La scheda ha campi mancanti: la prima volta chiede conferma
        await p.until("!!document.querySelector('dialog[open]') || !__t.button('Salva')", 'salvataggio');
        if (await p.eval("!!document.querySelector('dialog[open]')")) await confirm();
        await p.until("!__t.button('Salva')", 'scheda salvata');
      };
      await p.goto(`${srv.base}/clienti/${client.id}`);
      await p.until("[...document.querySelectorAll('datalist option')].some((o) => o.value === 'PROVA')", 'etichetta già usata suggerita');
      await p.fill('Etichette', 'pro');
      await p.press('Enter');
      await p.fill('Etichette', 'condominio x,');
      await p.fill('Etichette', 'PRO');
      await p.press('Enter');
      await p.until(`${chips}.toUpperCase() === 'PRO,CONDOMINIO X'`, 'due etichette senza doppioni');
      await saveCard();
      check(await tagsOf(client.id) === 'PRO, CONDOMINIO X', 'etichette: salvate dalla scheda', await tagsOf(client.id));
      await p.click('button', 'Togli l\'etichetta CONDOMINIO X');
      await saveCard();
      check(await tagsOf(client.id) === 'PRO', 'etichette: tolta dalla scheda', await tagsOf(client.id));
      await p.size(390, 844, 1, true);
      check(await p.eval('document.documentElement.scrollWidth <= window.innerWidth'), 'etichette: la scheda sta in 390 px');
      await p.size(1920, 1080);
      await p.goto(`${srv.base}/clienti`);
      const names = "[...document.querySelectorAll('main tbody tr a[href^=\"/clienti/\"]')].map((a) => a.textContent.trim()).join()";
      await p.until(`!!document.querySelector('select[aria-label="Etichetta"] option[value="PRO"]')`, 'filtro etichette');
      await p.choose('Etichetta', 'PRO');
      await p.until(`${names} === 'BLOCCO PROVA'`, 'filtro esatto: PRO non prende PROVA');
      await p.choose('Etichetta', '');
      for (const bulk of [['Aggiungi etichetta', ['PRO', 'PROVA, PRO']], ['Togli etichetta', [null, 'PROVA']]]) {
        await p.until(`${names}.includes('ETICHETTE PROVA')`, 'elenco intero');
        await pick('BLOCCO PROVA');
        await pick('ETICHETTE PROVA');
        await p.fill('Etichetta per i clienti scelti', 'pro');
        await press(bulk[0]);
        await p.until(`!${bar}`, `${bulk[0]} in blocco`);
        const now = [await tagsOf(client.id), await tagsOf(second.id)];
        check(JSON.stringify(now) === JSON.stringify(bulk[1]), `etichette in blocco: ${bulk[0]}`, JSON.stringify(now));
      }
      // Copia recapiti ed Esporta selezionati (CSV): verifica del contenuto e assenza del cliente non selezionato (#380)
      await B.call('PUT', `/api/clients/${client.id}`, { cellulare: '3331110001', email: 'blocco@example.com' });
      await B.call('PUT', `/api/clients/${second.id}`, { cellulare: '3332220002', email: 'etichette@example.com' });
      const excluded = (await B.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ESCLUSO', nome: 'PROVA', cellulare: '3339990009', email: 'escluso@example.com' })).body.client;
      await p.goto(`${srv.base}/clienti`);
      await p.eval(`(() => {
        window.__copied = null;
        window.__exportedCsv = null;
        try {
          const clip = navigator.clipboard || {};
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { ...clip, writeText: async (t) => { window.__copied = String(t); } } });
        } catch {}
        const origExec = document.execCommand.bind(document);
        document.execCommand = (cmd, ...rest) => {
          if (cmd === 'copy') { window.__copied = String(document.activeElement?.value ?? ''); return true; }
          return origExec(cmd, ...rest);
        };
        const origUrl = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          if (blob instanceof Blob) blob.text().then((t) => { window.__exportedCsv = t; });
          return origUrl(blob);
        };
      })()`);
      await p.until(`${names}.includes('ESCLUSO PROVA')`, 'elenco clienti aggiornato con recapiti');
      await pick('BLOCCO PROVA');
      await pick('ETICHETTE PROVA');
      await p.until(`${bar}?.innerText.includes('2 righe selezionate')`, 'due clienti selezionati per copia ed export');
      await press('Copia recapiti');
      await p.see('Recapiti di 2 clienti copiati.');
      const copied = await p.until('window.__copied', 'testo copiato');
      check(
        copied.includes('BLOCCO PROVA') && copied.includes('3331110001') && copied.includes('BLOCCO@EXAMPLE.COM')
        && copied.includes('ETICHETTE PROVA') && copied.includes('3332220002') && copied.includes('ETICHETTE@EXAMPLE.COM')
        && !copied.includes('ESCLUSO PROVA') && !copied.includes('3339990009'),
        'copia recapiti in blocco: contiene solo i clienti selezionati',
        copied
      );
      await press('Esporta selezionati');
      await p.click('button', 'CSV, righe e colonne che vedi');
      const csv = await p.until('window.__exportedCsv', 'CSV esportato');
      check(
        csv.includes('Cliente')
        && csv.includes('BLOCCO PROVA') && csv.includes('ETICHETTE PROVA')
        && !csv.includes('ESCLUSO PROVA'),
        'esporta selezionati (CSV): contiene solo intestazione e clienti selezionati',
        csv
      );
      await B.call('DELETE', `/api/clients/${excluded.id}`);
      check(p.errors.length === 0, 'azioni in blocco: nessun errore JavaScript', p.errors[0]);
    }),

    group('Da completare', async () => {
      const p = await browser.newPage({ width: 1920, height: 1080 });
      // Utente suo: i filtri si ricordano, e altri gruppi aprono la stessa pagina
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'sanare', password: 'AgenteProva2027', fullName: 'SANARE PROVA', roleId: await roleId(A, 'admin') });
      await session(srv.base, 'UiTest/1.0').login('sanare', 'AgenteProva2027', PASSWORD);
      await p.signIn(srv.base, 'sanare', PASSWORD);
      const { client } = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SANARE', nome: 'PROVA', email: 'sanare@example.com' })).body;
      await A.call('POST', '/api/supply-points', { clientId: client.id, commodity: 'LUCE' });
      await p.goto(`${srv.base}/clienti/da-sistemare`);
      check(await p.eval("[...document.querySelectorAll('main section h2 button')].map((b) => b.getAttribute('aria-expanded')).join() === 'true,true,false'"), 'da sistemare: tre livelli, facoltativi chiusi');
      const rows = "[...document.querySelectorAll('main tbody tr')].filter((r) => r.textContent.includes('SANARE')).flatMap((r) => [...r.querySelectorAll('li a')].map((x) => x.textContent)).sort().join(',')";
      await p.fill('Cerca tra le cose da sistemare', 'sanare prova');
      const found = "[...document.querySelectorAll('main tbody tr li')]";
      await p.until(`${found}.length === 3`, 'ricerca');
      check(await p.eval(rows) === 'Codice POD / PDR,Codice fiscale,Indirizzo di residenza o della sede', 'da sistemare: cosa manca al cliente', await p.eval(rows));
      check(await p.eval("[...document.querySelectorAll('main tbody tr')].filter((r) => r.querySelector('li')).length") === 1, 'da sistemare: una riga per cliente');
      // Tipo di ogni voce, anche come filtro (il filtro si ricorda: si toglie subito)
      check(await p.eval(`${found}.every((x) => x.textContent.includes('Campo mancante'))`), 'da sistemare: ogni voce dice che manca un campo');
      await p.choose('Tipo', 'allegato');
      await p.until(`${found}.length === 0`, 'filtro sugli allegati');
      // Con i dati del documento scritti la copia diventa necessaria
      check((await A.call('PUT', `/api/clients/${client.id}`, { docNumero: 'CA12345AA' })).status === 200, 'da sistemare: dati del documento scritti');
      await p.reload();
      await p.fill('Cerca tra le cose da sistemare', 'sanare prova');
      await p.until(`${found}.length === 1 && ${found}[0].textContent.includes('Allegato mancante') && ${found}[0].textContent.includes('Copia del documento')`, 'allegato mancante');
      await A.call('PUT', `/api/clients/${client.id}`, { docNumero: '' });
      await p.reload();
      await p.fill('Cerca tra le cose da sistemare', 'sanare prova');
      await p.choose('Tipo', '');
      await p.until(`${found}.length === 3`, 'filtro tolto');
      await p.eval("[...document.querySelectorAll('main tbody li')].find((r) => r.textContent.includes('Codice fiscale')).querySelector('button').click()");
      await p.until(`${found}.length === 2`, 'riga accettata tolta');
      await p.goto(`${srv.base}/clienti/${client.id}`);
      await p.until("document.querySelector('main details summary')?.textContent.includes('Da completare: 2')", 'avviso nella scheda');
      await p.eval("document.querySelector('main details summary').click()");
      check(await p.eval("[...document.querySelectorAll('main details li a')].map((a) => a.getAttribute('href')).join()") === `/clienti/${client.id},/clienti/${client.id}/utenze`, 'da sistemare: l\'avviso porta alla linguetta giusta');
      const mine = (await A.call('GET', `/api/issues?clientId=${client.id}`)).body.issues;
      check(mine.find((g) => g.code === 'codiceFiscale').accepted === true, 'da sistemare: accettato e salvato');
      check((await A.call('POST', '/api/issues/accept', { clientId: 999999, code: 'iban' })).status === 404, 'da sistemare: cliente inesistente');
      check(p.errors.length === 0, 'da sistemare: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/clients/${client.id}`);
    }),

    group('Mappa', async () => {
      const p = await browser.newPage({ width: 1920, height: 1080 });
      await p.signIn(srv.base, 'colori', PASSWORD);
      // Gli altri gruppi aggiungono forniture: contano solo gli indirizzi presenti prima e dopo l'apertura, che la pagina ha di sicuro
      const listed = async () => (await A.call('GET', '/api/map/supplies')).body.places;
      const before = new Set((await listed()).map((x) => x.key));
      await p.goto(`${srv.base}/clienti/mappa`);
      const places = (await listed()).filter((x) => before.has(x.key));
      const now = async () => (await listed()).filter((x) => places.some((y) => y.key === x.key));
      check(places.length > 0 && askedMap.length === 0, 'mappa: aprendo la pagina non parte nessuna richiesta', String(askedMap.length));
      await p.click('button', 'Aggiornamento veloce');
      await p.until("document.querySelector('dialog[open]')?.textContent.includes('OpenStreetMap')", 'conferma');
      check(askedMap.length === 0, 'mappa: prima della conferma non parte nulla');
      await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.includes('Cerca gli indirizzi')).click()");
      await p.until("!document.querySelector('main progress') && !__t.text().includes('non sono ancora stati cercati') && document.querySelectorAll('.leaflet-container .map-dot').length > 1", 'indirizzi sulla mappa', 60000);
      check(await p.eval("document.querySelectorAll('.leaflet-container .map-dot-comune').length") > 0 && await p.eval("document.querySelectorAll('.leaflet-container .map-dot-civico').length") > 0, 'mappa: civico e solo comune hanno segni diversi');
      check(await p.eval("(() => { const many = [...document.querySelectorAll('.leaflet-container .map-dot-many')]; return many.length > 0 && many.every((x) => Number(x.textContent) > 1); })()"), 'mappa: il segno dice quanti indirizzi contiene');
      check(askedMap.every((u) => !/PRT|IT001E|cognome|SRL/i.test(decodeURIComponent(u))), 'mappa: escono solo gli indirizzi', askedMap[0]);
      check(await p.eval("document.querySelectorAll('.leaflet-container .map-dot-privati').length") > 0 && await p.eval("document.querySelectorAll('.leaflet-container .map-dot-aziende, .leaflet-container .map-dot-misti').length") > 0, 'mappa: privati e aziende hanno colori diversi');
      check(await p.eval("(() => { const b = document.querySelector('.leaflet-container').getBoundingClientRect(); return [...document.querySelectorAll('.leaflet-marker-icon')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom; }); })()"), 'mappa: si apre con tutti i punti in vista');
      const searched = await now();
      const quick = askedMap.length;
      check(searched.some((x) => x.precision === 'civico') && searched.every((x) => !x.quick), 'mappa: dopo l\'aggiornamento veloce non resta nulla da cercare', searched.filter((x) => x.quick).map((x) => x.address).join('; '));
      // Riquadro aperto mentre arrivano gli altri indirizzi: deve restare quello
      await p.eval("document.querySelector('.leaflet-marker-icon').click()");
      await p.until("!!document.querySelector('.leaflet-popup a.map-client')", 'riquadro con i clienti');
      await p.eval("document.querySelector('.leaflet-popup').dataset.prova = '1'");
      await p.click('button', 'Aggiornamento completo');
      await p.until("!!document.querySelector('dialog[open]')", 'conferma del completo');
      await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.includes('Ricontrolla tutto')).click()");
      // Con il servizio finto può finire prima che la barra si veda: contano gli indirizzi richiesti
      for (const end = Date.now() + 60000; askedMap.length < quick + places.length && Date.now() < end;) await new Promise((r) => setTimeout(r, 60));
      await p.until("!document.querySelector('main progress')", 'aggiornamento completo finito', 60000);
      check(askedMap.length >= quick + places.length, 'mappa: il completo ricontrolla tutti gli indirizzi', `${quick} ${askedMap.length}`);
      // Un riquadro chiuso resta nella pagina finché sfuma
      await new Promise((r) => setTimeout(r, 600));
      check(await p.eval("document.querySelector('.leaflet-popup')?.dataset.prova === '1' && !!document.querySelector('.leaflet-popup a.map-client')"), 'mappa: il riquadro resta aperto mentre arrivano gli indirizzi');
      const n = askedMap.length;
      await p.eval("document.querySelector('.leaflet-popup a.map-client').click()");
      await p.until("/^\\/clienti\\/\\d+\\/utenze$/.test(location.pathname)", 'scheda aperta dalla mappa');
      await p.goto(`${srv.base}/clienti`);
      await p.eval("document.querySelector('main tbody button[aria-label^=\"Mostra sulla mappa\"]').click()");
      await p.until("!!document.querySelector('dialog[open] .map-dot')", 'mappa di un indirizzo');
      check(askedMap.length === n, 'mappa: un indirizzo già cercato non si richiede');
      // Punto spostato con la tastiera e confermato
      const near = await p.eval("document.querySelector('dialog[open] h2').textContent");
      await p.click('button', 'Sposta il segno');
      await p.until("!!document.querySelector('dialog[open] .leaflet-marker-draggable')", 'segno da spostare');
      await p.eval("document.querySelector('dialog[open] .leaflet-marker-icon').focus()");
      for (let i = 0; i < 5; i++) await p.press('ArrowDown');
      await p.click('button', 'Conferma il punto');
      await p.see('Punto messo a mano');
      const byHand = (await A.call('GET', '/api/map/supplies')).body.places.find((x) => x.source === 'manuale');
      check(byHand?.address === near && byHand.precision === 'civico', 'mappa: punto a mano salvato', JSON.stringify(byHand));
      check((await A.call('POST', '/api/map/locate', { address: near, refresh: true })).body.position.lat === byHand.lat && askedMap.length === n, 'mappa: una nuova ricerca non cambia il punto a mano');
      check((await A.call('PUT', '/api/map/position', { address: 'VIA DI NESSUNO 1, MANTOVA (MN)', lat: 45, lon: 10 })).status === 404, 'mappa: si spostano solo gli indirizzi delle proprie forniture');
      await p.click('button', 'Torna al punto di OpenStreetMap');
      await p.until("!document.querySelector('dialog[open]').textContent.includes('Punto messo a mano')", 'punto del servizio');
      check(!(await A.call('GET', '/api/map/supplies')).body.places.some((x) => x.source === 'manuale'), 'mappa: tornato al punto del servizio');
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'finestra chiusa');
      await p.goto(`${srv.base}/clienti/da-sistemare`);
      check(await p.eval("document.querySelector('main').textContent.includes('Indirizzo di fornitura non trovato sulla mappa') && !!document.querySelector('main button[aria-label^=\"Mostra sulla mappa\"]')"), 'da sistemare: indirizzi non trovati, con la mappa accanto');
      check(p.errors.length === 0, 'mappa: nessun errore JavaScript', p.errors[0]);
    }).then(() => group('Ricerca indirizzo', async () => {
      // Dopo la mappa, non insieme: usano lo stesso servizio finto e ognuna conta le richieste
      const p = await browser.newPage();
      await p.signIn(srv.base, 'colori', PASSWORD);
      const cl = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'INDIRIZZO', nome: 'PROVA', residenzaVia: 'VIA CONOSCIUTA', residenzaCiv: '3', residenzaCap: '46100', residenzaComune: 'MANTOVA', residenzaProv: 'MN' })).body.client;
      const asked = () => askedMap.filter((u) => /CERCATA/i.test(u)).length;
      const options = "[...document.querySelectorAll('[role=option]')].map((o) => o.textContent)";
      const value = (label) => p.eval(`__t.field(${JSON.stringify(label)}).value`);
      await p.goto(`${srv.base}/clienti/${cl.id}/anagrafica`);
      await p.fill('Via di residenza', 'VIA CERCATA');
      await new Promise((r) => setTimeout(r, 700));
      check(asked() === 0, 'indirizzo: scrivendo non parte nessuna richiesta esterna');
      await p.fill('Civico', '7');
      await p.eval("__t.field('Via di residenza').focus()");
      await p.press('Enter');
      await p.until(`${options}.length === 2`, 'proposte');
      check(asked() === 1 && /Civico esatto/.test((await p.eval(options))[0]) && /Solo la via/.test((await p.eval(options))[1]), 'indirizzo: Invio cerca una volta e dice quanto è preciso', JSON.stringify(await p.eval(options)));
      await p.press('ArrowDown');
      await p.press('Enter');
      await p.see('Trovato sulla mappa al civico esatto');
      const got = [await value('Via di residenza'), await value('Civico'), await value('CAP'), await p.eval("document.querySelector('main input[aria-label=Comune]').value"), await value('Provincia')];
      check(got.join('|') === 'VIA CERCATA|7|46044|GOITO|MN', 'indirizzo: la scelta compila tutti i campi', got.join('|'));
      await p.fill('Via di residenza', 'VIA CONOSC');
      await p.until(`${options}.some((o) => o.includes('VIA CONOSCIUTA 3'))`, 'indirizzi già presenti');
      check(asked() === 1, 'indirizzo: quelli già presenti si propongono senza richieste esterne');
      await p.press('Escape');
      await p.until("!document.querySelector('[role=option]')", 'elenco chiuso');
      // Non trovato: si scrive a mano
      await p.eval("(() => { const e = document.querySelector('main input[aria-label=Comune]'); e.focus(); e.select(); })()");
      await p.cmd('Input.insertText', { text: 'VERONA' });
      await p.press('Escape');
      await p.fill('Via di residenza', 'VIA INESISTENTE');
      await p.click('button', "Cerca l'indirizzo su OpenStreetMap");
      await p.see('Indirizzo non trovato: puoi scriverlo a mano');
      check(await value('Via di residenza') === 'VIA INESISTENTE', 'indirizzo: non trovato, resta quello scritto a mano');
      check(p.errors.length === 0, 'indirizzo: nessun errore JavaScript', p.errors[0]);
      // Risposta lenta: il pulsante spento perde il focus ma la ricerca continua; passando a un altro campo invece non serve più
      const q = await controlledPage('colori');
      await q.goto(`${srv.base}/clienti/${cl.id}/anagrafica`);
      const slowSearch = async () => {
        await q.eval('window.__hold = /map.suggest/');
        await q.fill('Via di residenza', 'VIA CERCATA');
        await q.click('button', "Cerca l'indirizzo su OpenStreetMap");
        await q.until('window.__held.length === 1', 'ricerca in attesa della risposta');
      };
      await slowSearch();
      check(await q.eval("document.activeElement === document.body"), 'indirizzo: durante la ricerca il pulsante spento non ha più il focus');
      await q.eval('window.__release()');
      await q.until(`${options}.length === 2`, 'proposte dopo una risposta lenta');
      check(await q.eval("document.activeElement === __t.field('Via di residenza')"), 'indirizzo: risposta lenta, le proposte compaiono con il cursore nella via');
      await q.press('Escape');
      await slowSearch();
      await q.fill('Civico', '5');
      const ready = await q.eval(`!__t.button("Cerca l'indirizzo su OpenStreetMap").disabled`);
      await q.eval('window.__release()');
      await q.settled();
      await q.cmd('Input.insertText', { text: '8' });
      const typed = await q.eval("[__t.field('Via di residenza').value, __t.field('Civico').value].join()");
      check(ready && typed === 'VIA CERCATA,58' && (await q.eval(options)).length === 0, 'indirizzo: la risposta lenta non porta via il cursore da un altro campo', typed);
      await q.eval('window.__hold = /map.saved/');
      await q.fill('Via di residenza', 'VIA CONOSC');
      await q.until('window.__held.length === 1', 'indirizzi già presenti in attesa');
      await q.press('Tab');
      await q.until("document.activeElement !== __t.field('Via di residenza')", 'campo lasciato con Tab');
      await q.eval('window.__release()');
      await q.settled();
      check((await q.eval(options)).length === 0, 'indirizzo: lasciato il campo, i suggerimenti in ritardo non aprono l\'elenco');
      check(q.errors.length === 0, 'indirizzo lento: nessun errore JavaScript', q.errors[0]);
    })),

    group('Link con filtri', async () => {
      const alert = async (p, text) => {
        await p.click('button', 'Avvisi');
        const link = `[...document.querySelectorAll('.app-topbar [popover]:popover-open a')].find((a) => a.textContent.includes('${text}'))`;
        await p.until(`!!${link}`, `avviso ${text}`);
        await p.eval(`${link}.click()`);
        await p.until("!document.querySelector('.app-topbar [popover]:popover-open')", 'avvisi chiusi');
        await p.settled();
      };
      // Solo KO del portale: avviso e Oggi portano al portale, dove la riga c'è
      const a = await browser.newPage();
      await a.signIn(srv.base, 'soloportale', PASSWORD);
      check(await a.eval("[...document.querySelectorAll('main a')].filter((x) => /Pratiche KO da gestire|Vedi tutte/.test(x.textContent)).map((x) => x.getAttribute('href')).join() === '/portali/pratiche?gruppo=gestire,/portali/pratiche?gruppo=gestire'"), 'KO solo dal portale: Oggi porta al portale');
      check(await menuCounts(a) === '-,Pratiche KO: 1', 'KO solo dal portale: il numero sta su Pratiche dal portale, non su Elenco', await menuCounts(a));
      await alert(a, 'Pratiche KO');
      const portal = () => a.eval("location.pathname + location.search + ' ' + document.querySelectorAll('main tbody tr td:nth-child(3) .font-semibold').length + ' ' + __t.button('KO da gestire')?.getAttribute('aria-pressed')");
      // La pagina si carica a parte: su un PC lento può sembrare ferma prima che le righe siano arrivate
      await a.until("document.querySelector('main tbody tr td:nth-child(3) .font-semibold')", 'righe del portale').catch(() => undefined);
      check(await portal() === '/portali/pratiche?gruppo=gestire 1 true', 'KO solo dal portale: l\'avviso apre l\'elenco con la riga', await portal());
      await a.goto(`${srv.base}/portali/pratiche`);
      await a.click('button', 'Tutte');
      await a.settled();
      await alert(a, 'Pratiche KO');
      check(await portal() === '/portali/pratiche?gruppo=gestire 1 true', 'avviso premuto stando già in Pratiche dal portale: gruppo KO da gestire', await portal());

      // Anche KO inserite in Wattly: Contratti, con i soli filtri del link, anche se la pagina è già aperta
      const p = await browser.newPage();
      await p.signIn(srv.base, 'imprevisti', PASSWORD);
      const status = () => p.eval("location.search + ' ' + document.querySelector('main select[aria-label=\"Stato\"]').value + ' ' + __t.css('main input[type=search]')?.value");
      await p.goto(`${srv.base}/pratiche`);
      await p.eval("__t.choose(document.querySelector('main select[aria-label=\"Stato\"]'), 'ATTIVO')");
      await p.settled();
      check((await status()).startsWith(' ATTIVO'), 'filtro scelto a mano', await status());
      await alert(p, 'Pratiche KO');
      check((await status()).startsWith('?status=KO KO'), 'avviso premuto stando già in Contratti: elenco delle KO', await status());
      const savedStatus = "fetch('/api/preferences').then((r) => r.json()).then((r) => r.preferences['filter.contracts.status'] === 'ATTIVO')";
      check(await p.until(savedStatus, 'filtro salvato'), 'il link non cambia il filtro salvato');
      await p.eval("__t.choose(document.querySelector('main select[aria-label=\"Stato\"]'), 'PAGATO')");
      await p.settled();
      check((await status()).startsWith('?status=KO PAGATO'), 'dopo il link i filtri si cambiano a mano', await status());
      await alert(p, 'Pratiche KO');
      check((await status()).startsWith('?status=KO KO'), 'stesso avviso una seconda volta: di nuovo le KO', await status());
      // Scadenze: il link toglie anche fornitore scelto e ricerca; cambiare periodo dalla pagina non li tocca
      const due = () => p.eval("[location.search, document.querySelector('main select[aria-label=\"Fornitura\"]').value, __t.field('Cerca scadenze').value].join()");
      await p.goto(`${srv.base}/pratiche/scadenze`);
      await p.eval("__t.choose(document.querySelector('main select[aria-label=\"Fornitura\"]'), 'GAS')");
      await p.fill('Cerca scadenze', 'zzz');
      await p.click('button', 'Entro 90 giorni');
      await p.settled();
      check(await due() === '?filter=90,GAS,zzz', 'scadenze: cambiare periodo lascia gli altri filtri', await due());
      await alert(p, 'Forniture da ricontattare');
      check(await due() === '?filter=contact,,', 'scadenze: l\'avviso mostra tutto ciò che promette', await due());
      await p.eval("__t.choose(document.querySelector('main select[aria-label=\"Fornitura\"]'), 'LUCE')");
      await p.settled();
      await alert(p, 'Forniture da ricontattare');
      check(await due() === '?filter=contact,,', 'scadenze: stesso avviso una seconda volta', await due());
      check(a.errors.length === 0 && p.errors.length === 0, 'link con filtri: nessun errore JavaScript', a.errors[0] || p.errors[0]);
    }),

    group('Risposte in ritardo ed errori in vista', async () => {
      const own = async (username, role) => {
        const { body } = await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: `Prova ${username}`, roleId: await roleId(A, role) });
        const s = session(srv.base, 'UiTest/1.0');
        await s.login(username, 'AgenteProva2027', PASSWORD);
        return { s, id: body.user.id };
      };
      const { s: R, id: me } = await own('ritardi', 'admin');
      const made = [];
      for (const cognome of ['LENTISSIMA', 'PRONTISSIMA']) {
        const { client } = (await R.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'PROVA', birthPlace: 'Mantova' })).body;
        await R.call('POST', '/api/contracts', { clientId: client.id, supplierId: suppliers[0].id, commodity: 'LUCE', status: 'BOZZA' });
        made.push(client);
      }
      const p = await controlledPage('ritardi');
      /** La prima richiesta resta ferma e la seconda risponde; poi arriva la prima: in pagina resta quello che vale per la seconda. */
      const late = async (label, hold, first, second, shown) => {
        await p.eval(`window.__hold = ${hold}; window.__asked.length = 0; true`);
        await first();
        try { await p.until('window.__held.length === 1', `${label}: prima richiesta in attesa`); } catch (e) {
          // Vista una volta, mai ripetuta (#237): testo perso, richiesta mai partita o server lento si distinguono da qui
          const facts = await p.eval(`JSON.stringify({ campi: [...document.querySelectorAll('main input')].map((x) => (x.getAttribute('aria-label') || x.labels?.[0]?.textContent || x.name) + '=' + x.value),
            ferme: window.__held.length, attesa: String(window.__hold), partita: window.__asked.some((x) => window.__hold?.test(x)), richieste: window.__asked.slice(-15) })`);
          throw new Error(`${e.message}\n     ${facts}`, { cause: e });
        }
        await p.eval('window.__hold = null');
        await second();
        await p.until(shown, `${label}: seconda risposta in vista`);
        await p.eval('window.__release()');
        await p.settled();
        check(await p.eval(shown), `${label}: la risposta in ritardo non copre quella più nuova`);
      };
      const rows = "(document.querySelector('main tbody')?.textContent || '')";
      const only = `${rows}.includes('PRONTISSIMA') && !${rows}.includes('LENTISSIMA')`;
      for (const [label, url, api, field] of [['clienti', '/clienti', 'clients', 'Cerca clienti'], ['pratiche', '/pratiche', 'contracts', 'Cerca pratiche']]) {
        await p.goto(srv.base + url);
        await late(label, `/api.${api}.q=lentissima/`, () => p.fill(field, 'lentissima'), () => p.fill(field, 'prontissima'), only);
      }
      await p.goto(`${srv.base}/portali/pratiche`);
      await late('stato sul portale', '/portal.contracts.group=ko/', () => p.click('button', 'KO'), () => p.click('button', 'Pagate'),
        `${rows}.includes('Pagato') && !${rows}.includes('Documento non leggibile')`);
      await p.click('button', 'Tutte');
      // La pagina delle PDA c'è solo con un modulo del fornitore: basta che l'elenco ne nomini uno
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = window.fetch; window.fetch = (url, o) => String(url?.url || url).endsWith('/api/pda/templates')
        ? Promise.resolve(new Response(JSON.stringify({ templates: [{ id: 'prova', supplierSlug: 'prova', supplierLabel: 'Prova', label: 'Prova', segment: 'privati', commodities: ['LUCE'], mode: 'overlay', notes: [], sourceFileName: 'prova.pdf', available: true }] }), { headers: { 'Content-Type': 'application/json' } }))
        : real(url, o); })()` });
      await p.goto(`${srv.base}/pratiche/moduli`);
      const hits = "[...document.querySelectorAll('main button')].map((x) => x.textContent).join()";
      await late('PDA', '/api.clients.q=lentissima/', () => p.fill('Cerca clienti', 'lentissima'), () => p.fill('Cerca clienti', 'prontissima'),
        `${hits}.includes('PRONTISSIMA') && !${hits}.includes('LENTISSIMA')`);
      // Importazione: cambiando portafoglio restano i mandati dell'ultimo scelto
      const agents = [];
      for (const [i, username] of ['portafoglio1', 'portafoglio2'].entries()) {
        const { id } = await own(username, 'agent');
        await A.call('POST', '/api/mandates', { userId: id, kind: 'DIRETTO', supplierId: suppliers[i].id });
        agents.push({ id, label: `Diretto ${suppliers[i].name}` });
      }
      const csv = path.join(DATA, 'portafogli.csv');
      fs.writeFileSync(csv, 'Cliente\nRIGA DI PROVA\n');
      await p.goto(`${srv.base}/clienti/importa`);
      await p.upload('main input[type=file]', [csv]);
      await p.until(`[...(__t.field('Portafoglio di')?.options || [])].some((o) => o.value === '${agents[1].id}')`, 'elenco dei portafogli');
      const offered = "[...__t.field('Mandato delle pratiche').options].map((o) => o.textContent).join()";
      await late('importazione', `/api.mandates.choices.userId=${agents[0].id}$/`, () => p.choose('Portafoglio di', String(agents[0].id)), () => p.choose('Portafoglio di', String(agents[1].id)),
        `${offered}.includes(${JSON.stringify(agents[1].label)}) && !${offered}.includes(${JSON.stringify(agents[0].label)})`);

      // Codice fiscale: se la ricerca del comune non riesce lo si dice
      for (const [label, url] of [['scheda cliente', `/clienti/${made[0].id}`], ['scheda raccolta dati', '/pratiche/moduli?modulo=scheda']]) {
        for (const button of ['Ricava i dati di nascita', 'Calcola']) {
          await p.goto(srv.base + url);
          await p.eval('window.__fail = /comuni/; true');
          if (button === 'Calcola' && url === '/pratiche/moduli?modulo=scheda') {
            await p.fill('Comune di nascita', 'Mantova');
          } else await p.fill('Codice fiscale', 'RSSMRA80A01F205X');
          await p.click('button', button);
          try {
            await p.see('Errore di prova');
            check(true, `${label}, «${button}»: errore in vista`);
          } catch (e) { check(false, `${label}, «${button}»: errore in vista`, e.message); }
        }
      }
      // Accessi ai portali: casella e Scollega non riusciti si vedono
      const portal = addDataPortal(DATA, { name: 'Portale Errori', baseUrl: 'https://errori.example.com' });
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (?, ?, 'prova', 'x', 1, '2026-01-01', '2026-01-01')").run(me, portal);
      db.close();
      const card = "[...document.querySelectorAll('main section')].find((s) => s.textContent.includes('Portale Errori') && s.querySelector('input[type=checkbox]'))";
      const told = `!!${card} && [...${card}.querySelectorAll('[role=alert], [role=status]')].some((e) => e.textContent.includes('Errore di prova'))`;
      const access = async (fail, act, label) => {
        await p.goto(`${srv.base}/portali/accessi`);
        await p.until(`!!${card}`, 'portale collegato');
        await p.eval(`window.__fail = ${fail}; true`);
        await act();
        try {
          await p.until(told, `${label}: errore in vista`);
          check(await p.eval(`${card}.querySelector('input[type=checkbox]').checked`), `Accessi ai portali, ${label} non riuscito: lo si dice e nulla cambia`);
        } catch (e) { check(false, `Accessi ai portali, ${label} non riuscito`, e.message); }
      };
      await access('/^PATCH .api.portal/', () => p.eval(`${card}.querySelector('input[type=checkbox]').click()`), 'aggiornamento automatico');
      await access('/^DELETE .api.portal/', async () => {
        await p.eval(`[...${card}.querySelectorAll('button')].find((b) => b.textContent.includes('Scollega')).click()`);
        await p.click('button', 'Conferma');
      }, 'Scollega');
      check(p.errors.length === 0, 'ritardi ed errori: nessun errore JavaScript', p.errors[0]);
      const raw = new DatabaseSync(path.join(DATA, 'wattly.db'));
      raw.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
      raw.prepare('DELETE FROM portals WHERE id = ?').run(portal);
      raw.close();
      for (const c of made) await R.call('DELETE', `/api/clients/${c.id}`);
    }),

    group('Componenti: risposte di prima ed esiti', async () => {
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'componenti', password: 'AgenteProva2027', fullName: 'COMPONENTI PROVA', roleId: await roleId(A, 'admin') });
      const S = session(srv.base, 'UiTest/1.0');
      await S.login('componenti', 'AgenteProva2027', PASSWORD);
      const { client } = (await S.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'RISERVATA PROVA SRL', partitaIva: '12345678903' })).body;
      const ids = {};
      const bill = await fakeBillPdf({ name: 'PROVA' });
      const png = (await fakeBillImages({ name: 'PROVA' })).png;
      for (const [name, data, type] of [['uno.png', png, 'image/png'], ['due.png', png, 'image/png'], ['Sconto 50%.pdf', bill, 'application/pdf']]) {
        const form = new FormData();
        form.append('clientId', String(client.id));
        form.append('category', 'ALTRO');
        form.append('files', new Blob([data], { type }), name);
        const r = await S.call('POST', '/api/media/upload', form);
        check(r.status < 300, `componenti: allegato ${name}`, String(r.status));
      }
      for (const m of (await S.call('GET', `/api/clients/${client.id}`)).body.media) ids[m.originalName] = m.id;
      const p = await browser.newPage();
      // Risposte finte: di chi sono si legge nella risposta. Sotto i comandi di CONTROL, che le trattengono
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch;
        const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
        window.fetch = async (url, o) => {
          const u = String(url?.url || url);
          if (u.endsWith('/api/utils/vies')) return json({ found: true, name: 'DITTA ' + JSON.parse(o.body).vatNumber, address: null });
          const ocr = /media\\/(\\d+)\\/ocr$/.exec(u);
          if (ocr) return json({ text: 'TESTO ' + ocr[1], page: 1, totalPages: 1, words: [], chips: [], engine: 'pdf-text' });
          const cte = /cte-options(?:\\?supplierId=(\\d+))?$/.exec(u);
          if (cte) return json({ options: [{ id: 1, fileName: 'CTE-' + (cte[1] || 'tutte') + '.pdf', folderPath: '', supplierLabel: 'F', expiryDate: '2027-03-09', sourceLabel: 'Archivio', hasLocalFile: true }] });
          if (u.endsWith('/api/map/suggest')) return json({ suggestions: [{ via: 'VIA SPERDUTA', civico: '1', cap: '46100', comune: 'MANTOVA', provincia: 'MN', precision: 'comune' }] });
          return real(url, o);
        };
      })()` });
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
      await p.signIn(srv.base, 'componenti', PASSWORD);

      // VIES: il numero cambia mentre si aspetta
      await p.goto(`${srv.base}/clienti/${client.id}/anagrafica`);
      await p.eval('window.__hold = /utils.vies/; true');
      await p.click('button', 'Verifica sul VIES');
      await p.until('window.__held.length === 1', 'VIES in attesa');
      await p.fill('Partita IVA', '00743110157');
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(!(await p.eval("__t.text().includes('DITTA 12345678903')")), 'VIES: la risposta del numero di prima non compare accanto a quello nuovo');
      check(await p.eval("!!__t.button('Verifica sul VIES') && !__t.button('Verifica sul VIES').disabled"), 'VIES: il numero nuovo si può verificare subito');
      await p.click('button', 'Verifica sul VIES');
      await p.see('DITTA 00743110157');

      // Dalla mappa arriva solo il comune: non si dice che l'indirizzo era già in Wattly
      const via = "document.querySelector('main [role=combobox]')";
      await p.eval(`(() => { const e = ${via}; e.scrollIntoView({ block: 'center' }); e.focus(); })()`);
      await p.cmd('Input.insertText', { text: 'VIA SPERDUTA' });
      await p.click('button', "Cerca l'indirizzo su OpenStreetMap");
      await p.until("!!document.querySelector('[role=option]')", 'indirizzo proposto');
      await p.press('ArrowDown');
      await p.press('Enter');
      await p.until(`${via}.value === 'VIA SPERDUTA' && /Trovato solo il comune|già presente in Wattly/.test(document.querySelector('main').innerText)`, 'esito della scelta');
      check(await p.eval("document.querySelector('main').innerText.includes('Trovato solo il comune')"), 'indirizzo trovato solo al comune: lo si dice');

      // Testo letto: passando a un altro allegato non resta quello di prima
      await p.goto(`${srv.base}/clienti/${client.id}/allegati`);
      await p.eval('window.__hold = /media.\\d+.ocr/; true');
      await p.click('button', 'Anteprima uno.png');
      await p.click('button', 'Leggi testo');
      await p.until('window.__held.length === 1', 'lettura in attesa');
      const next = await p.eval("!__t.button('Allegato successivo').disabled");
      await p.click('button', next ? 'Allegato successivo' : 'Allegato precedente');
      await p.until("!document.querySelector('dialog[open]').textContent.includes('uno.png')", 'altro allegato');
      check(await p.until("!__t.button('Leggi testo').disabled", 'pulsante pronto', 3000).catch(() => false), 'testo letto: il nuovo allegato si può leggere subito');
      await p.eval('window.__hold = null; true');
      await p.click('button', 'Leggi testo');
      const read = "document.querySelector('dialog[open] aside textarea')?.value";
      await p.until(`!!${read}`, 'testo letto');
      await p.eval('window.__release()');
      await p.settled();
      check(await p.eval(`${read} && ${read} !== 'TESTO ${ids['uno.png']}'`), 'testo letto: quello dell\'allegato di prima non finisce su questo', await p.eval(read));

      // PDF: salvataggio non riuscito, e download di un nome con «%»
      await p.goto(`${srv.base}/clienti/${client.id}/allegati`);
      await p.eval(`(() => { const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__saved = this.download; else click.call(this); }; return true; })()`);
      await p.click('button', 'Anteprima Sconto 50%.pdf');
      await p.until("!!document.querySelector('dialog[open] canvas')", 'PDF disegnato');
      await p.click('button', 'Salva');
      await p.until("window.__saved || document.querySelector('dialog[open]').textContent.includes('non scaricato')", 'esito del download');
      check(await p.eval("window.__saved === 'Sconto 50%.pdf'"), 'download: un nome con «%» si scarica', String(await p.eval('window.__saved')));
      await p.click('button', 'Spunta');
      const at = await p.eval("(() => { const r = document.querySelector('dialog[open] canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 120 }; })()");
      for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await p.eval('window.__fail = /save-edits/; true');
      await p.click('button', 'Salva modifiche*');
      try {
        await p.until("document.querySelector('dialog[open]').textContent.includes('PDF non salvato: Errore di prova')", 'errore in vista', 5000);
        check(await p.eval("!!__t.button('Salva modifiche*')"), 'PDF non salvato: lo si dice e le modifiche restano');
      } catch (e) { check(false, 'PDF non salvato: lo si dice e le modifiche restano', e.message); }
      p.errors.length = 0;
      await p.eval('window.__fail = null; true');

      // CTE: fornitore cambiato due volte, scadenza scritta come nel resto dell'app
      await p.goto(`${srv.base}/clienti/${client.id}/allegati`);
      await p.click('button', 'Allega CTE');
      const offers = "[...__t.field('Offerta CTE disponibile').options].map((o) => o.textContent).join()";
      await p.until(`${offers}.includes('CTE-tutte.pdf')`, 'CTE di tutti');
      check(await p.eval(`${offers}.includes('scad. 09/03/2027')`), 'CTE: scadenza in formato italiano', await p.eval(offers));
      await p.eval(`window.__hold = /supplierId=${suppliers[0].id}$/; true`);
      await p.choose('Fornitore', String(suppliers[0].id));
      await p.until('window.__held.length === 1', 'CTE in attesa');
      await p.choose('Fornitore', String(suppliers[1].id));
      await p.until(`${offers}.includes('CTE-${suppliers[1].id}.pdf')`, 'CTE del secondo');
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(await p.eval(`${offers}.includes('CTE-${suppliers[1].id}.pdf')`), 'CTE: la risposta del fornitore di prima non copre quella nuova', await p.eval(offers));

      // Preferenza cambiata prima che arrivino quelle salvate
      await S.call('PUT', '/api/preferences/filter.componenti', { value: 'x' });
      await p.goto(`${srv.base}/impostazioni/profilo`);
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__hold = /^GET .api.preferences$/;' });
      await p.cmd('Page.reload');
      await p.until("window.__held?.length === 1 && [...document.querySelectorAll('fieldset')].some((x) => x.textContent.includes('Righe alternate'))", 'preferenze in attesa', 30000);
      const rows = await p.eval("(() => { const f = [...document.querySelectorAll('fieldset')].find((x) => x.textContent.includes('Righe alternate')); const b = [...f.querySelectorAll('button')].find((x) => x.getAttribute('aria-pressed') === 'false'); b.click(); return b.textContent; })()");
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(await p.eval(`[...document.querySelectorAll('fieldset')].find((x) => x.textContent.includes('Righe alternate')).querySelector('[aria-pressed=true]').textContent`) === rows, 'preferenze: quella appena cambiata resta quando arrivano le altre');

      // Dati di un altro agente: negli accessi ai portali, che sono di chi è entrato, l'avviso non c'è
      await p.eval(`fetch('/api/auth/me').then((r) => r.json()).then((r) => { sessionStorage.setItem('wattly.agentView', JSON.stringify({ user: r.user.id, id: ${(await A.call('GET', '/api/auth/me')).body.user.id}, name: 'ALTRO' })); return true; })`);
      const told = "!!document.querySelector('main')?.innerText.includes('Stai vedendo i dati di')";
      await p.goto(`${srv.base}/clienti`);
      check(await p.eval(told), 'dati di un altro: avviso in Clienti');
      await p.goto(`${srv.base}/portali/accessi`);
      check(!(await p.eval(told)), 'dati di un altro: nessun avviso negli accessi ai portali, che sono i propri');

      // Segnalazione dalla scheda di un cliente: né il nome né ciò che si è cercato finiscono nell'oggetto
      await p.goto(`${srv.base}/clienti/${client.id}/anagrafica`);
      await p.click('button', 'Utente: ');
      await p.click('button', 'Segnala problema / Screenshot');
      await p.until("!!__t.field('Oggetto email')", 'bozza');
      check(!(await p.eval("document.querySelector('dialog[open]').innerHTML.includes('RISERVATA') || __t.field('Oggetto email').value.includes('RISERVATA')")), 'segnalazione: il nome del cliente non è nell\'oggetto', await p.eval("__t.field('Oggetto email').value"));
      check(p.errors.length === 0, 'componenti: nessun errore JavaScript', p.errors[0]);
      await S.call('DELETE', `/api/clients/${client.id}`);
    }),

    group('Clienti, mandati e fornitori: scelte e risposte di prima', async () => {
      const made = async (url, body) => { const r = await S.call('POST', url, body); check(r.status < 300, `scelte: ${url}`, JSON.stringify(r.body).slice(0, 200)); return r.body; };
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'scelte', password: 'AgenteProva2027', fullName: 'SCELTE PROVA', roleId: await roleId(A, 'admin') });
      const S = session(srv.base, 'UiTest/1.0');
      await S.login('scelte', 'AgenteProva2027', PASSWORD);
      const [uno, due] = [(await made('/api/suppliers', { name: 'SCELTE UNO' })).supplier, (await made('/api/suppliers', { name: 'SCELTE DUE' })).supplier];
      const [nord, sud] = [(await made('/api/mandates/agencies', { name: 'AGENZIA SCELTE NORD', supplierIds: [uno.id] })).agency, (await made('/api/mandates/agencies', { name: 'AGENZIA SCELTE SUD', supplierIds: [due.id] })).agency];
      const { client } = await made('/api/clients', { clientType: 'PRIVATE', cognome: 'SCELTE', nome: 'MARIO', sesso: 'M', birthDate: '1980-01-15', birthPlace: 'MANTOVA', birthProv: 'MN' });
      const { supplyPoint } = await made('/api/supply-points', { clientId: client.id, commodity: 'LUCE', code: 'IT001E12345678' });
      const form = new FormData();
      form.append('clientId', String(client.id));
      form.append('category', 'ALTRO');
      form.append('files', new Blob([(await fakeBillImages({ name: 'PROVA' })).png], { type: 'image/png' }), 'scelte.png');
      await made('/api/media/upload', form);
      const p = await browser.newPage();
      const seller = (n) => ({ vat: `0000000000${n}`, name: `VENDITORE ${n}`, address: null, site: null, contacts: null, power: true, gas: false, isNew: false, supplier: null, offers: null });
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch;
        const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
        const sellers = ${JSON.stringify([1, 2, 3].map(seller))};
        window.fetch = async (url, o) => {
          const u = String(url?.url || url);
          const method = o?.method || 'GET';
          if (u.includes('/cte-options')) return json({ options: [{ id: 901, fileName: 'CTE-UNO.pdf', folderPath: '', supplierLabel: 'F', expiryDate: null, sourceLabel: 'Archivio', hasLocalFile: true }] });
          if (u.endsWith('/api/contracts') && method === 'POST') return json({ error: 'Profilo da completare', code: 'AGENT_PROFILE_INCOMPLETE', link: '/impostazioni/profilo' }, 403);
          const div = /divergences\\?supplierId=(\\d+)/.exec(u);
          if (div) return json({ divergences: [{ supplierId: Number(div[1]), kind: 'DATA_DIFF', severity: 'LOW', title: 'DIVERGENZA DI ' + div[1], detail: '', fingerprint: 'x', affectedLayers: [], diffs: [], acknowledged: false }] });
          if (u.endsWith('/api/supplier-catalog/import')) return json({ created: [{ slug: 'x', name: 'X' }], skipped: [] });
          if (u.includes('/api/supplier-catalog?')) {
            const page = Number(new URL(u, location.href).searchParams.get('page'));
            return json({ files: [{ commodity: 'POWER', file: 'f', date: null, loadedAt: '2027-01-01', rows: 3 }], results: page === 1 ? sellers.slice(0, 2) : sellers.slice(2), total: 60, page, pageSize: 50, totalPages: 2, counts: { all: 60, power: 60, gas: 0, dual: 0, added: 0, notAdded: 60, newCount: 0, withOffers: 0 }, offers: null, autoUpdate: 'OFF', lastRun: null });
          }
          if (u.endsWith('/api/suppliers') && method === 'GET' && window.__diverging !== undefined) {
            const body = await (await real(url, o)).json();
            return json({ ...body, openDivergencesTotal: window.__diverging, suppliers: body.suppliers.map((s) => ({ ...s, openDivergencesCount: s.id === ${uno.id} ? window.__diverging : 0 })) });
          }
          if (u.endsWith('/api/portal') && window.name === 'portale') return json({ paused: false, portals: [{ id: 77, slug: 'prova', name: 'PORTALE SCELTE', baseUrl: 'https://portale.example.com', schedule: { enabled: true, hour: 6 }, nextSyncAt: null, account: { username: 'prova', hasSavedPassword: true, autoSync: true, displayName: null, lastLoginAt: null, lastSyncAt: null, lastSyncStatus: 'ok', lastError: null }, job: null, lastRun: null }] });
          if (u.endsWith('/api/io/import/status')) return json({ affiliations: [{ key: 'a:77', name: 'Agenzia Modulo', portalId: 77 }] });
          return real(url, o);
        };
      })()` });
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
      await p.signIn(srv.base, 'scelte', PASSWORD);

      // Codice fiscale: un comune scelto e poi annullato non conta più
      await p.goto(`${srv.base}/clienti/${client.id}/anagrafica`);
      await p.eval("__t.field('Comune di nascita').focus(); true");
      await p.fill('Comune di nascita', 'ROMA');
      await p.until("[...document.querySelectorAll('[role=option]')].some((o) => o.textContent.startsWith('ROMA'))", 'comuni proposti');
      await p.press('ArrowDown');
      await p.press('Enter');
      await p.until("__t.field('Prov. nascita').value === 'RM'", 'comune scelto');
      await p.click('button', 'Annulla modifiche');
      await p.until("__t.field('Comune di nascita').value === 'MANTOVA'", 'comune di prima');
      await p.click('button', 'Calcola');
      await p.until("__t.field('Codice fiscale').value.length === 16", 'codice calcolato');
      check(await p.eval("__t.field('Codice fiscale').value.slice(11, 15) === 'E897'"), 'codice fiscale: dopo «Annulla modifiche» si calcola con il comune in vista', await p.eval("__t.field('Codice fiscale').value"));
      await p.click('button', 'Annulla modifiche');

      // Campo rifiutato dal server: annullando sparisce anche l'errore
      await p.fill('Prov. nascita', 'ZZ');
      await p.click('button', 'Salva');
      await p.click('button', 'Salva comunque');
      await p.see('Provincia inesistente');
      await p.click('button', 'Annulla modifiche');
      await p.settled();
      check(!(await p.eval("document.querySelector('main form').innerText.includes('Provincia inesistente')")), 'anagrafica: «Annulla modifiche» toglie anche l\'errore del campo');

      // Ciò che si scrive mentre si salva resta
      await p.fill('Prov. nascita', 'MN');
      await p.fill('Note', 'PRIMA');
      await p.eval(`window.__hold = /^PUT .*clients/; true`);
      await p.click('button', 'Salva');
      await p.until('window.__held.length === 1', 'salvataggio in attesa');
      await p.fill('Note', 'PRIMA E DOPO');
      await p.eval('window.__hold = null; window.__release()');
      await p.see('Anagrafica salvata.');
      check(await p.eval("__t.field('Note').value === 'PRIMA E DOPO' && !!__t.button('Annulla modifiche')"), 'anagrafica: ciò che si scrive durante il salvataggio resta, da salvare', await p.eval("__t.field('Note').value"));
      await p.eval("__t.button('Annulla modifiche')?.click(); true");

      // Allegato: dalla fornitura alla pratica, e due riletture che si accavallano
      const { contract } = await made('/api/contracts', { clientId: client.id, supplierId: uno.id, supplierName: uno.name, commodity: 'LUCE', operationType: 'SWITCH', priceType: 'FIX', status: 'BOZZA' });
      await p.goto(`${srv.base}/clienti/${client.id}/allegati`);
      const linked = (v) => p.until(`__t.field('Collega scelte.png')?.value === '${v}'`, `collegato a ${v}`, 4000).then(() => true, () => false);
      await p.choose('Collega scelte.png', `sp:${supplyPoint.id}`);
      check(await linked(`sp:${supplyPoint.id}`), 'allegato: collegato alla fornitura');
      await p.choose('Collega scelte.png', `ct:${contract.id}`);
      check(await linked(`ct:${contract.id}`), 'allegato: dalla fornitura passa alla pratica scelta', await p.eval("__t.field('Collega scelte.png').value"));
      await p.eval(`window.__hold = /^GET .api.clients.${client.id}$/; true`);
      await p.choose('Collega scelte.png', `sp:${supplyPoint.id}`);
      await p.until('window.__held.length === 1', 'prima rilettura in attesa');
      await p.eval('window.__hold = null; true');
      await p.eval(`(() => { const e = __t.field('Collega scelte.png'); e.value = ''; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await linked('');
      await p.eval('window.__release()');
      await p.settled();
      check(await linked(''), 'scheda cliente: una rilettura lenta non riporta i dati di prima', await p.eval("__t.field('Collega scelte.png').value"));

      // Pratica nuova: cambiando fornitore con il mandato la CTE dell'altro non resta; il blocco del profilo non riappare
      const { mandate } = await made('/api/mandates', { kind: 'DIRETTO', supplierId: due.id, status: 'ATTIVO' });
      const { mandate: other } = await made('/api/mandates', { kind: 'AGENZIA', agencyId: nord.id, status: 'ATTIVO' });
      await p.goto(`${srv.base}/clienti/${client.id}/pratiche`);
      await p.click('button', 'Nuova pratica');
      await p.until("!!document.querySelector('dialog[open]')", 'pannello aperto');
      await p.choose('Fornitore', String(uno.id));
      await p.until("[...__t.field('Documento dell\\'offerta (CTE)').options].some((o) => o.value === '901')", 'CTE proposte');
      await p.choose("Documento dell'offerta (CTE)", '901');
      await p.choose('Mandato', String(mandate.id));
      await p.until(`__t.field('Fornitore').value === '${due.id}'`, 'fornitore del mandato');
      check(await p.eval("__t.field('Documento dell\\'offerta (CTE)').value === ''"), 'pratica nuova: la CTE del fornitore di prima non resta');
      await p.click('button', 'Crea pratica');
      await p.see('Completa il profilo');
      await p.press('Escape');
      await p.click('button', 'Chiudi senza salvare');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      await p.click('button', 'Nuova pratica');
      await p.until("!!document.querySelector('dialog[open]')", 'pannello riaperto');
      check(!(await p.eval("document.querySelector('dialog[open]').textContent.includes('Completa il profilo')")), 'pratica nuova: riaperta, il blocco di prima non c\'è');

      // File scelti da tastiera, e lo stesso file scelto due volte
      const bill = path.join(DATA, 'scelte.pdf');
      fs.writeFileSync(bill, '%PDF-1.4 prova');
      for (const [url, fail] of [['/clienti/nuovo-da-documento', 'extraction'], ['/pratiche/aggiorna-da-file', 'portal-export']]) {
        await p.goto(srv.base + url);
        await p.until("!!document.querySelector('main label input[type=file]')", 'campo del file');
        check(await p.eval("(() => { const e = document.querySelector('main label input[type=file]'); e.focus(); return document.activeElement === e; })()"), `${url}: il file si sceglie anche da tastiera`);
        await p.eval(`window.__fail = /${fail}/; true`);
        await p.upload('main label input[type=file]', [bill]);
        await p.see('Errore di prova');
        check(await p.eval("document.querySelector('main label input[type=file]').value === ''"), `${url}: dopo un errore si può scegliere di nuovo lo stesso file`);
        p.errors.length = 0;
      }

      // Mandato: un codice legato a un fornitore che la nuova agenzia non ha si vede com'è
      await p.goto(`${srv.base}/fornitori/mandati`);
      await p.click('button', `Modifica ${other.label}`);
      await p.click('button', 'Aggiungi codice');
      await p.choose('Fornitore del codice 1', String(uno.id));
      await p.choose('Agenzia', String(sud.id));
      check(await p.eval("__t.field('Fornitore del codice 1').selectedOptions[0]?.textContent === 'SCELTE UNO'"), 'mandato: il fornitore del codice resta scritto cambiando agenzia', await p.eval("__t.field('Fornitore del codice 1').selectedOptions[0]?.textContent"));

      // Divergenze: quelle del fornitore di prima non finiscono sotto un altro; risolta l'ultima, l'elenco torna intero
      await p.goto(`${srv.base}/fornitori?supplier=${due.slug}`);
      await p.see(`DIVERGENZA DI ${due.id}`);
      await p.eval(`window.__diverging = 1; window.__hold = /supplierId=${uno.id}&/; true`);
      await p.click('button', 'Segna non trattato');
      await p.click('button', 'Divergenze con elenco ufficiale (1)');
      await p.click('css', 'main button[aria-current], main .divide-y button.flex-1');
      await p.until('window.__held.length >= 1', 'divergenze del primo in attesa');
      check(!(await p.eval(`document.querySelector('main').innerText.includes('DIVERGENZA DI ${due.id}')`)), 'divergenze: cambiando fornitore quelle di prima spariscono subito');
      await p.eval('window.__diverging = 0; window.__hold = null; window.__release()');
      await p.click('button', 'Segna non trattato');
      await p.until("!__t.text().includes('Mostrando solo divergenze')", 'filtro delle divergenze tolto');
      await p.settled();
      check(!(await p.eval("document.querySelector('main').innerText.includes('Nessun fornitore con questi filtri')")), 'divergenze: sistemata l\'ultima, l\'elenco dei fornitori non resta vuoto');

      // Elenco ufficiale: aggiungerne uno non toglie le altre spunte; la pagina cambiata intanto resta quella scelta
      await p.goto(`${srv.base}/fornitori?tab=ufficiale`);
      await p.see('VENDITORE 2');
      await p.click('css', 'input[aria-label="Seleziona VENDITORE 1"]');
      await p.eval('window.__hold = /catalog.import/; true');
      await p.click('button', 'Aggiungi VENDITORE 2');
      await p.until('window.__held.length === 1', 'aggiunta in attesa');
      await p.click('button', 'Successiva');
      await p.see('VENDITORE 3');
      await p.eval('window.__hold = null; window.__release()');
      await p.see('aggiunto ai fornitori');
      await p.settled();
      check(await p.eval("__t.text().includes('VENDITORE 3') && !__t.text().includes('VENDITORE 1')"), 'elenco ufficiale: dopo un\'aggiunta resta la pagina scelta');
      check(await p.eval("__t.text().includes('1 selezionato')"), 'elenco ufficiale: aggiungerne uno lascia spuntati gli altri');

      // Compensi: l'anno scelto per ultimo; un estratto conto salvato non cambia mandato o trimestre
      for (const [y, amount] of [[2024, 24], [2025, 25]]) await made('/api/earnings', { principalName: 'SCELTE', docType: 'FATTURA', status: 'INCASSATA', collectionDate: `${y}-05-10`, taxableAmount: amount, netAmount: amount });
      await S.call('PUT', '/api/earnings/statements', { mandateId: mandate.id, year: 2025, quarter: 2, statementAmount: '10' });
      await p.goto(`${srv.base}/provvigioni/compensi`);
      await p.until("[...(__t.field('Anno fiscale')?.options || [])].some((o) => o.value === '2024')", 'anni');
      await p.eval('window.__hold = /earnings.year=2024/; true');
      await p.choose('Anno fiscale', '2024');
      await p.until('window.__held.length === 1', '2024 in attesa');
      await p.choose('Anno fiscale', '2025');
      await p.see('Imponibile 2025');
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(await p.eval("__t.text().includes('Imponibile 2025') && !__t.text().includes('Imponibile 2024')"), 'compensi: la risposta dell\'anno di prima non copre quello scelto');
      await p.goto(`${srv.base}/provvigioni/compensi`);
      await p.until("[...(__t.field('Anno fiscale')?.options || [])].some((o) => o.value === '2025')", 'anni');
      await p.choose('Anno fiscale', '2025');
      await p.click('button', 'Modifica estratto');
      check(await p.eval("__t.field('Trimestre').disabled && __t.field('Mandato').disabled"), 'estratto conto salvato: mandato e trimestre non si cambiano, ne nascerebbe un secondo');

      // Accesso al portale: annullando le caselle tornano com'erano
      await p.eval("window.name = 'portale'; true");
      await p.goto(`${srv.base}/portali/accessi`);
      await p.click('button', 'Cambia credenziali');
      const auto = "[...document.querySelectorAll('main label')].find((l) => l.textContent.includes('Aggiorna da solo')).querySelector('input')";
      await p.eval(`${auto}.click(); true`);
      await p.click('button', 'Annulla');
      check(await p.eval(`${auto}.checked`), 'accesso al portale: annullando, l\'aggiornamento automatico risulta com\'è salvato');
      await p.eval("window.name = ''; true");
      check(p.errors.length === 0, 'scelte: nessun errore JavaScript', p.errors[0]);
      await A.call('PATCH', `/api/suppliers/bulk-active`, { ids: [uno.id, due.id], isActive: false });
    }),

    group('Impostazioni: scelte e risposte di prima', async () => {
      const { p, T, made } = await fakedPage('ultime');

      // Copie di sicurezza: due cartelle con copie dallo stesso nome
      await p.goto(`${srv.base}/impostazioni/dati#copie`);
      await p.click('button', 'Cerca le copie');
      await p.see('PREDEFINITA');
      const pick = "document.querySelector('input[aria-label=\"Seleziona copia copia-01\"]')";
      await p.eval(`${pick}.click(); true`);
      await p.see('1 copia selezionata');
      await p.fill('Cartella in cui cercare', 'D:/ALTRA');
      await p.click('button', 'Cerca le copie');
      await p.see('Cartella: D:/ALTRA');
      check(!(await p.eval(`${pick}.checked`)), 'copie: la selezione non passa a un\'altra cartella');
      await p.eval('window.__hold = /restore.copies.folder=D%3A%2FTERZA/; true');
      await p.fill('Cartella in cui cercare', 'D:/TERZA');
      await p.click('button', 'Cerca le copie');
      await p.until('window.__held.length === 1', 'terza cartella in attesa');
      await p.click('button', 'Elimina la copia copia-01');
      await p.click('button', 'Elimina copia');
      await p.until('!!window.__bodies.delete', 'eliminazione chiesta');
      check(await p.eval("window.__bodies.delete.folder === 'D:/ALTRA'"), 'copie: si elimina nella cartella che si vede, non in quella ancora in arrivo', await p.eval('window.__bodies.delete.folder'));
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();

      // Profilo da file: un file sbagliato si dice, un ripristino partito non si annulla
      const broken = path.join(DATA, 'rotto.wattly-profilo');
      fs.writeFileSync(broken, 'non è un profilo');
      await p.goto(`${srv.base}/impostazioni/dati#copie`);
      await p.until("!!document.querySelector('input[accept=\".wattly-profilo\"]')", 'scelta del profilo');
      await p.upload('input[accept=".wattly-profilo"]', [broken]);
      await p.until("window.__asked.some((x) => x.endsWith('/profiles/import'))", 'file inviato');
      await p.settled();
      check(await p.eval("[...document.querySelectorAll('main [role=alert]')].some((x) => x.textContent.trim().length > 5)"), 'profilo da file: un file che non va bene lo dice');
      await p.eval("sessionStorage.setItem('prova', 'profilo'); true");
      await p.goto(`${srv.base}/impostazioni/dati#copie`);
      await p.until("!!document.querySelector('input[accept=\".wattly-profilo\"]')", 'scelta del profilo');
      await p.upload('input[accept=".wattly-profilo"]', [broken]);
      await p.see('PROFILO VECCHIO');
      const cancel = "[...document.querySelectorAll('main button')].some((b) => b.textContent === 'Annulla' && b.checkVisibility())";
      check(await p.eval(cancel), 'profilo da file: prima del ripristino si può annullare');
      await p.fill('Password provvisoria', 'AgenteProva2027');
      await p.eval("[...document.querySelectorAll('main form')].find((f) => f.textContent.includes('Ripristina profilo')).querySelector('input[autocomplete=current-password]').focus(); true");
      await p.cmd('Input.insertText', { text: PASSWORD });
      await p.click('button', 'Ripristina profilo');
      await p.until("window.__asked.some((x) => x.endsWith('/profiles/import/confirm'))", 'ripristino partito');
      check(!(await p.eval(cancel)), 'profilo da file: un ripristino partito non offre «Annulla»');
      await p.eval("sessionStorage.removeItem('prova'); true");

      // Registro attività: vale l'ultimo filtro scelto
      await p.goto(`${srv.base}/impostazioni/dati#registro`);
      await p.see('FILTRO null');
      const since = (day) => p.eval(`(() => { const e = __t.field('Dal'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${day}'); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await p.eval('window.__hold = /audit.from=2025/; true');
      await since('2025-01-01');
      await p.until('window.__held.length === 1', '2025 in attesa');
      await since('2026-01-01');
      await p.see('FILTRO 2026-01-01');
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(await p.eval("__t.text().includes('FILTRO 2026-01-01')"), 'registro: la risposta del filtro di prima non copre quello scelto');

      // Ciò che si scrive mentre si salva resta, e risulta da salvare
      await p.goto(`${srv.base}/impostazioni/profilo#account`);
      await p.until("!!__t.field('Cellulare')", 'profilo');
      await p.fill('Cellulare', '3331112222');
      await p.eval('window.__hold = /PATCH .*users.me/; true');
      await p.click('button', 'Salva i miei dati');
      await p.until('window.__held.length === 1', 'profilo in salvataggio');
      await p.fill('Cellulare', '3339998888');
      await p.eval('window.__hold = null; window.__release()');
      await p.see('I tuoi dati sono salvati');
      await p.settled();
      check(await p.eval("__t.field('Cellulare').value.replace(/\\D/g, '').endsWith('3339998888') && !__t.button('Salva i miei dati').disabled"), 'profilo: ciò che si scrive durante il salvataggio resta, da salvare', await p.eval("__t.field('Cellulare').value"));

      await p.goto(`${srv.base}/impostazioni/azienda#pdf`);
      await p.until("!!__t.field('Versione')", 'modelli PDF');
      await p.fill('Versione', 'PRIMA');
      await p.eval('window.__hold = /PUT .*templates.settings/; true');
      await p.click('button', 'Salva e rigenera i tre PDF');
      await p.until('window.__held.length === 1', 'modelli in salvataggio');
      await p.fill('Versione', 'DOPO');
      await p.eval('window.__hold = null; window.__release()');
      await p.see('Modelli PDF rigenerati');
      await p.eval("document.querySelector('.app-sidebar a[href=\"/clienti\"]').click(); true");
      await p.settled();
      check(await p.eval("!!document.querySelector('dialog[role=alertdialog]')"), 'modelli PDF: ciò che si scrive durante il salvataggio risulta da salvare');
      if (await p.eval("!!document.querySelector('dialog[role=alertdialog]')")) await p.click('button', 'Annulla');

      // Ruoli: salvandone uno restano le spunte messe intanto su un altro
      const roles = [(await made('/api/roles', { name: 'ULTIME A', permissions: [] })), (await made('/api/roles', { name: 'ULTIME B', permissions: [] }))];
      await p.goto(`${srv.base}/impostazioni/utenti#ruoli`);
      await p.see('ULTIME B');
      const role = (name) => `[...document.querySelectorAll('main h3')].find((x) => x.textContent.startsWith('${name}')).closest('.rounded-lg')`;
      await p.eval(`${role('ULTIME A')}.querySelector('input[type=checkbox]').click(); window.__hold = /PUT .*roles/; true`);
      await p.eval(`[...${role('ULTIME A')}.querySelectorAll('button')].find((b) => b.textContent === 'Salva permessi').click(); true`);
      await p.until('window.__held.length === 1', 'ruolo in salvataggio');
      await p.eval(`${role('ULTIME B')}.querySelector('input[type=checkbox]').click(); window.__hold = null; window.__release()`);
      await p.see('Permessi del ruolo');
      await p.settled();
      check(await p.eval(`${role('ULTIME B')}.querySelector('input[type=checkbox]').checked`), 'ruoli: salvandone uno restano le spunte messe sull\'altro');
      for (const r of (await T.call('GET', '/api/roles')).body.roles.filter((x) => x.name.startsWith('ULTIME '))) await T.call('DELETE', `/api/roles/${r.id}`);
      check(roles.length === 2, 'ruoli di prova creati');
      check(p.errors.length === 0, 'ultime: nessun errore JavaScript', p.errors[0]);
    }),

    group('Moduli da compilare: scelte e risposte di prima', async () => {
      const { p, made } = await fakedPage('moduli');
      const person = (cognome, nome) => ({ clientType: 'PRIVATE', cognome, nome, sesso: 'M', birthDate: '1980-01-15', birthPlace: 'MANTOVA', birthProv: 'MN' });
      const one = (await made('/api/clients', person('ULTIMEUNO', 'MARIO'))).client;
      const two = (await made('/api/clients', person('ULTIMEDUE', 'LUCA'))).client;

      // PDA: l'anteprima affiancata salva per il cliente con cui è stata fatta
      await p.size(1440, 900);
      await p.goto(`${srv.base}/pratiche/moduli?clientId=${one.id}`);
      await p.until(`__t.field('Cognome')?.value === 'DATI DI ${one.id}'`, 'dati della PDA');
      await p.click('button', 'Anteprima');
      await p.until("!!document.querySelector('dialog[open]')", 'anteprima o dati mancanti');
      if (await p.eval("!!__t.button('Genera comunque')")) await p.click('button', 'Genera comunque');
      await p.until("!!__t.button('Affianca')", 'anteprima', 30000);
      check(await p.eval("document.body.textContent.includes('PDA Città.pdf')"), 'PDA: il nome del file ha gli accenti');
      await p.until("!!document.querySelector('dialog[open] canvas')", 'PDF disegnato');
      await p.click('button', 'Affianca');
      await p.until("!!document.querySelector('[role=complementary] canvas') && !!__t.button('Centra')", 'PDF affiancato');
      await p.fill('Cerca clienti', 'ULTIMEDUE');
      await p.click('button', 'ULTIMEDUE');
      await p.until(`__t.field('Cognome')?.value === 'DATI DI ${two.id}'`, 'altro cliente');
      await p.click('button', 'Spunta');
      const spot = await p.eval("(() => { const r = document.querySelector('[role=complementary] canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 120 }; })()");
      for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 });
      await p.click('button', 'Salva modifiche*');
      await p.until('!!window.__bodies.fill', 'PDA salvata');
      check(await p.eval(`window.__bodies.fill.clientId === ${one.id}`), 'PDA: l\'anteprima si salva per il suo cliente, non per quello scelto dopo', await p.eval('window.__bodies.fill.clientId'));

      // Scheda raccolta dati
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
      await p.until("document.querySelector('main select[aria-label=\"Cliente\"]')?.options.length > 1", 'clienti');
      await p.eval("__t.field('Comune di nascita').focus(); true");
      await p.fill('Comune di nascita', 'ROMA');
      await p.until("[...document.querySelectorAll('[role=option]')].some((o) => o.textContent.startsWith('ROMA'))", 'comuni proposti');
      await p.press('ArrowDown');
      await p.press('Enter');
      await p.until("__t.field('Prov. di nascita').value === 'RM'", 'comune scelto');
      await p.eval(`__t.choose(document.querySelector('main select[aria-label="Cliente"]'), '${one.id}')`);
      // Il comune scritto a mano va perso: lo chiede
      await p.until("!!document.querySelector('dialog[role=alertdialog]')", 'domanda');
      await p.click('css', 'dialog[role=alertdialog] button:last-of-type');
      await p.until("__t.field('Comune di nascita')?.value === 'MANTOVA'", 'cliente caricato');
      await p.click('button', 'Calcola');
      await p.see('Codice fiscale calcolato');
      check(await p.eval("__t.field('Codice fiscale').value.slice(11, 15) === 'E897'"), 'scheda raccolta dati: il codice fiscale usa il comune in vista', await p.eval("__t.field('Codice fiscale').value"));
      await p.click('button', 'Aziende / P.IVA');
      const box = (text) => `[...document.querySelectorAll('main label')].find((l) => l.textContent.trim() === '${text}').querySelector('input')`;
      await p.eval(`${box('Società')}.click(); true`);
      await p.eval(`${box('Intestatario C/C diverso')}.click(); true`);
      await p.settled();
      check(await p.eval(`${box('Intestatario C/C diverso')}.checked && !${box('Società')}.checked`), 'scheda raccolta dati: l\'intestatario del conto è uno solo');
      for (const [name, url, open] of [['scheda raccolta dati', '/pratiche/moduli?modulo=scheda'], ['documenti e CTE', '/offerte', 'Carica documento o CTE']]) {
        await p.goto(srv.base + url);
        if (open) await p.click('button', open);
        await p.until("!!document.querySelector('input[type=file]')", name);
        check(await p.eval("(() => { const i = document.querySelector('input[type=file]'); i.focus(); return document.activeElement === i; })()"), `${name}: il file si sceglie anche da tastiera`);
      }
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
      await p.until("!!document.querySelector('input[type=file]')", 'scheda');
      const broken = path.join(DATA, 'rotto.pdf');
      fs.writeFileSync(broken, await fakeBillPdf({ name: 'PROVA' }));
      await p.upload('main input[type=file]', [broken]);
      await p.see('Sostituisci (rotto.pdf)');
      check(await p.eval("document.querySelector('main input[type=file]').value === ''"), 'scheda raccolta dati: si può scegliere di nuovo lo stesso file');
      check(p.errors.length === 0, 'moduli: nessun errore JavaScript', p.errors[0]);
    }),

    group('Modifiche da non perdere', async () => {
      const { p, T, made } = await fakedPage('perdere');
      const { client } = await made('/api/clients', { clientType: 'PRIVATE', cognome: 'PERDERE', nome: 'MARIO' });
      for (const name of ['primo.pdf', 'secondo.pdf']) {
        const form = new FormData();
        form.append('clientId', String(client.id));
        form.append('category', 'ALTRO');
        form.append('files', new Blob([await fakeBillPdf({ name: 'PROVA' })], { type: 'application/pdf' }), name);
        check((await T.call('POST', '/api/media/upload', form)).status < 300, `da non perdere: allegato ${name}`);
      }
      const asked = "!!document.querySelector('dialog[role=alertdialog]')";
      const annotate = async (where) => {
        await p.until(`!!document.querySelector('${where} canvas')`, 'PDF disegnato', 30000);
        await p.settled();
        await p.click('button', 'Spunta');
        const spot = await p.eval(`(() => { const r = document.querySelector('${where} canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 120 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 });
        await p.until("!!__t.button('Salva modifiche*')", 'PDF modificato');
      };
      /** Fa una cosa che perderebbe le modifiche: deve comparire la domanda, e «Annulla» lascia tutto com'era. */
      const asks = async (what, act, kept) => {
        await act();
        const seen = await p.until(asked, 'domanda', 3000).catch(() => false);
        check(seen, `${what}: chiede prima di perdere le modifiche`);
        if (!seen) return;
        await p.eval("[...document.querySelectorAll('dialog[role=alertdialog] button')].find((b) => b.textContent.trim() === 'Annulla').click(); true");
        await p.until(`!(${asked})`, 'domanda chiusa');
        check(await p.eval(kept), `${what}: con «Annulla» le modifiche restano`);
      };
      const files = `${srv.base}/clienti/${client.id}/allegati`;
      const edited = "!!__t.button('Salva modifiche*')";

      // PDF aperto al centro: chiudere, cambiare allegato, affiancare
      await p.size(1440, 900);
      const open = async () => { await p.goto(files); await p.click('button', 'Anteprima primo.pdf'); await annotate('dialog[open]'); };
      await open();
      await asks('PDF, Esc', () => p.press('Escape'), edited);
      await open();
      const go = await p.eval("!__t.button('Allegato successivo').disabled") ? 'Allegato successivo' : 'Allegato precedente';
      await asks('PDF, altro allegato', () => p.click('button', go), edited);
      await open();
      await asks('PDF, Affianca', () => p.click('button', 'Affianca'), edited);
      await open();
      await p.press('Escape');
      if (await p.until(asked, 'domanda', 3000).catch(() => false)) await p.click('css', 'dialog[role=alertdialog] button:last-of-type');
      await p.until("!document.querySelector('dialog[open]')", 'anteprima chiusa');
      await p.click('button', 'Anteprima secondo.pdf');
      await p.until("!!document.querySelector('dialog[open] canvas')", 'secondo PDF');
      await p.press('Escape');
      check(await p.until("!document.querySelector('dialog[open]')", 'chiusa', 3000).catch(() => false), 'PDF non modificato: si chiude senza domande');

      // Affiancata: un altro allegato dall'elenco; Esc chiude prima la finestra aperta sopra la pagina
      await p.goto(files);
      await p.click('button', 'Anteprima primo.pdf');
      await p.until("!!document.querySelector('dialog[open] canvas')", 'PDF');
      await p.click('button', 'Affianca');
      const docked = "!!document.querySelector('[role=complementary] canvas')";
      await p.until(docked, 'PDF affiancato');
      await p.click('button', 'Elimina secondo.pdf');
      await p.until(asked, 'domanda di eliminazione');
      await p.press('Escape');
      await p.until(`!(${asked})`, 'domanda chiusa');
      await p.settled();
      check(await p.eval(docked), 'Esc su una finestra aperta sopra la pagina non chiude l\'anteprima affiancata');
      if (!(await p.eval(docked))) { await p.click('button', 'Anteprima primo.pdf'); await p.click('button', 'Affianca'); }
      await annotate('[role=complementary]');
      await asks('PDF affiancato, altro allegato dall\'elenco', () => p.click('button', 'Anteprima secondo.pdf'), edited);

      // Telefono: accanto non c'è posto
      await p.size(390, 780, 1, true);
      await p.goto(files);
      await p.click('button', 'Anteprima primo.pdf');
      await p.until("!!document.querySelector('dialog[open] canvas')", 'PDF sul telefono', 30000);
      check(await p.eval("!__t.button('Affianca')"), 'telefono: niente «Affianca»');
      await p.size(1440, 900);

      // Cronologia
      const { event } = await made(`/api/clients/${client.id}/timeline`, { title: 'NOTA SALVATA', eventDate: localDay() });
      check(Boolean(event), 'cronologia: nota di prova');
      await p.goto(`${srv.base}/clienti/${client.id}/cronologia`);
      await p.click('button', 'Modifica NOTA SALVATA');
      await p.fill('Descrizione', 'Testo lungo');
      await asks('nota, Annulla', () => p.eval("[...document.querySelectorAll('main form button')].find((b) => b.textContent.trim() === 'Annulla').click(); true"), "__t.field('Descrizione').value === 'Testo lungo'");

      // Cliente nuovo da un documento: un altro file
      const bill = path.join(DATA, 'perdere.pdf');
      fs.writeFileSync(bill, await fakeBillPdf({ name: 'PROVA' }));
      await p.goto(`${srv.base}/clienti/nuovo-da-documento`);
      await p.upload('main input[type=file]', [bill]);
      await p.until("!!__t.field('Cognome')", 'dati letti', 60000);
      await p.settled();
      await p.fill('Cognome', 'CORRETTO');
      await asks('cliente da documento, altro file', () => p.upload('main input[type=file]', [bill]), "__t.field('Cognome').value === 'CORRETTO'");

      // Scheda raccolta dati: un cliente sopra i dati scritti a mano; un file che non è un PDF
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
      const who = "document.querySelector('main select[aria-label=\"Cliente\"]')";
      await p.until(`${who}?.options.length > 1`, 'clienti');
      await p.fill('Cognome', 'SCRITTO');
      await asks('scheda raccolta dati, cliente', () => p.eval(`__t.choose(${who}, '${client.id}'); true`), `__t.field('Cognome').value === 'SCRITTO' && ${who}.value === ''`);
      const broken = path.join(DATA, 'non-pdf.pdf');
      fs.writeFileSync(broken, 'non è un PDF');
      await p.upload('main input[type=file]', [broken]);
      check(await p.until("__t.text().includes('è rovinato o non è un PDF')", 'errore', 5000).catch(() => false), 'scheda raccolta dati: un file che non è un PDF lo dice');

      // PDF unico: salvato ma non scaricato
      await p.goto(files);
      await p.click('button', 'Crea PDF unico');
      await p.click('field', 'primo.pdf');
      await p.until(`!!document.querySelector('dialog[open] [aria-label="Ruota pagina 90°"]')`, 'pagine da unire', 30000);
      await p.settled();
      await p.eval('window.__fail = /media.\\d+.download/; true');
      await p.click('button', 'Salva ed esporta');
      await p.see('PDF unico salvato');
      await p.settled();
      check(await p.eval("document.body.innerText.includes('Errore di prova')"), 'PDF unico: se non si scarica lo dice');
      check(p.errors.length === 0, 'da non perdere: nessun errore JavaScript', p.errors[0]);
    }),

    group('Salvataggi, attese e parole', async () => {
      const { p, T, made } = await fakedPage('silenzio');
      const { supplier } = await made('/api/suppliers', { name: 'SILENZIO UNO' });
      const { mandate } = await made('/api/mandates', { kind: 'DIRETTO', supplierId: supplier.id, status: 'ATTIVO' });
      const year = Number(localDay().slice(0, 4));

      // Estratto conto: il secondo per lo stesso trimestre chiede prima di sostituire
      const statement = async () => (await T.call('GET', `/api/earnings/statements?year=${year}`)).body.rows.find((r) => r.mandateId === mandate.id && r.quarter === 1)?.statement?.statementAmount;
      await made('/api/earnings', { principalName: 'SILENZIO', docType: 'FATTURA', status: 'INCASSATA', collectionDate: localDay(), taxableAmount: 10, netAmount: 10 });
      check((await T.call('PUT', '/api/earnings/statements', { mandateId: mandate.id, year, quarter: 1, statementAmount: '100' })).status < 300, 'estratto conto di prova');
      await p.goto(`${srv.base}/provvigioni/compensi`);
      check(await p.eval("/1 voce(?!\\w)/.test(document.querySelector('main').innerText)"), 'compensi: una voce sola al singolare');
      await p.click('button', 'Inserisci estratto conto');
      await p.until("!!__t.field('Importo estratto conto (€)')", 'pannello');
      await p.eval(`__t.choose(__t.field('Mandato'), '${mandate.id}'); __t.choose(__t.field('Trimestre'), '1'); true`);
      await p.fill('Importo estratto conto (€)', '55');
      await p.click('button', 'Salva');
      const replaces = await p.until("!!__t.button('Sostituisci')", 'domanda', 3000).catch(() => false);
      check(replaces && await statement() === 100, 'estratto conto: chiede prima di sostituire quello registrato', await statement());
      if (replaces) { await p.click('button', 'Sostituisci'); await p.settled(); check(await statement() === 55, 'estratto conto: con la conferma si sostituisce', await statement()); }

      // Agenzia: il fornitore scritto senza «Aggiungi»
      await p.goto(`${srv.base}/fornitori/agenzie`);
      await p.click('button', 'Nuova agenzia');
      await p.fill("Ragione sociale dell'agenzia", 'AGENZIA SILENZIO');
      await p.fill('Altro fornitore…', 'SILENZIO SCRITTO');
      await p.click('button', 'Salva agenzia');
      await p.see('Agenzia salvata.');
      const written = (await T.call('GET', '/api/suppliers')).body.suppliers.find((x) => x.name === 'SILENZIO SCRITTO');
      const agency = JSON.stringify((await T.call('GET', '/api/mandates/agencies')).body.agencies.find((x) => x.name === 'AGENZIA SILENZIO'));
      check(Boolean(written) && agency.includes('SILENZIO SCRITTO'), 'agenzia: il fornitore scritto e non aggiunto si salva con lei', agency);

      // Documento del mandato: una scadenza scritta a metà non toglie quella salvata
      const doc = new FormData();
      doc.append('category', 'ALTRO');
      doc.append('expiryDate', '2030-05-20');
      doc.append('files', new Blob([await fakeBillPdf({ name: 'PROVA' })], { type: 'application/pdf' }), 'lettera.pdf');
      check((await T.call('POST', `/api/record-files?owner=mandate&ownerId=${mandate.id}`, doc)).status < 300, 'documento del mandato di prova');
      const expiry = async () => JSON.stringify((await T.call('GET', `/api/record-files?owner=mandate&ownerId=${mandate.id}`)).body).match(/"expiryDate":("[^"]*"|null)/)?.[1];
      await p.goto(`${srv.base}/fornitori/mandati`);
      const docs = "[...document.querySelectorAll('main [aria-label^=\"Documenti di\"]')].find((b) => b.getAttribute('aria-label').includes('SILENZIO UNO'))";
      await p.until(`!!${docs}`, 'mandato');
      await p.eval(`${docs}.click(); true`);
      await p.until("__t.field('Scade il')?.value === '2030-05-20'", 'scadenza salvata');
      await p.eval("__t.field('Scade il').focus(); true");
      await p.press('Delete');
      check(await p.eval("__t.field('Scade il').validity.badInput"), 'scadenza scritta a metà (preparazione)');
      await p.eval("__t.field('Scade il').blur(); true");
      await p.settled();
      check(await expiry() === '"2030-05-20"' && await p.eval("__t.field('Scade il').value === '2030-05-20'"), 'scadenza scritta a metà: resta quella salvata', await expiry());

      // Cartelle: vale l'ultima aperta. Si finge un altro PC, o si aprirebbe la finestra di Windows
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const now = window.fetch; window.fetch = async (url, o) => {
        const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
        if (String(url?.url || url).endsWith('/folders/capabilities')) return json({ nativePicker: false, platform: '' });
        const at = String(url?.url || url).split('/folders/browse?path=')[1];
        if (at === undefined) return now(url, o);
        const where = decodeURIComponent(at);
        if (where === 'X:/LENTA') await new Promise((go) => { window.__slow = go; });
        return json({ path: where || 'X:/', parent: null, drives: ['X:/LENTA', 'X:/VELOCE'], dirs: [] });
      }; })()` });
      await p.goto(`${srv.base}/impostazioni/dati#copie`);
      await p.settled();
      await p.click('button', 'Sfoglia…');
      await p.click('button', 'X:/LENTA');
      await p.until('!!window.__slow', 'cartella lenta in attesa');
      await p.click('button', 'X:/VELOCE');
      const path1 = "document.querySelector('dialog[open] .font-mono')?.textContent";
      await p.until(`${path1} === 'X:/VELOCE'`, 'cartella veloce');
      await p.eval('window.__slow(); true');
      await p.settled();
      check(await p.eval(`${path1} === 'X:/VELOCE'`), 'scelta della cartella: la risposta di prima non copre l\'ultima', await p.eval(path1));

      // Mappa: un aggiornamento non riuscito la lascia in vista
      check((await A.call('GET', '/api/settings')).body.settings?.mapsEnabled !== false, 'mappa accesa');
      await p.goto(`${srv.base}/clienti/mappa`);
      const head = "document.querySelector('main')?.innerText.includes('Civico esatto')";
      await p.until(head, 'mappa');
      await p.eval("window.__fail = /map.supplies/; window.dispatchEvent(new CustomEvent('wattly:jobs', { detail: { id: 'finto', kind: 'map', status: 'running' } })); true");
      await p.until("window.__asked.filter((x) => x.includes('/map/supplies')).length > 1", 'mappa riletta');
      await p.settled();
      check(await p.eval(head) && await p.eval("__t.text().includes('Mappa non aggiornata')"), 'mappa: se non si aggiorna resta in vista e lo dice');
      await p.eval('window.__fail = null; true');
      if (await p.eval("!!__t.button('Riprova')")) await p.click('button', 'Riprova');
      await p.settled();
      check(await p.eval("!__t.text().includes('Mappa non aggiornata')"), 'mappa: «Riprova» toglie l\'avviso');

      // Consumo con il punto delle migliaia
      const { client } = await made('/api/clients', { clientType: 'PRIVATE', cognome: 'SILENZIO', nome: 'MARIO' });
      await made('/api/supply-points', { clientId: client.id, commodity: 'LUCE', code: 'IT001E55443322', consumoAnnuo: 12400 });
      await p.goto(`${srv.base}/clienti/${client.id}/utenze`);
      await p.until("/Consumo:/.test(document.querySelector('main').innerText)", 'fornitura');
      const use = await p.eval("document.querySelector('main').innerText.match(/Consumo:.*/)[0]");
      check(use.includes('12.400'), 'fornitura: consumo con il punto delle migliaia', use);

      // Una scelta fatta un attimo prima di uscire si salva
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await p.until("!!__t.button('Ripristina aspetto')", 'aspetto');
      await p.eval("[...document.querySelectorAll('.app-topbar button')].find((b) => (b.getAttribute('aria-label') || '').startsWith('Utente: ')).click(); true");
      await p.until("[...document.querySelectorAll('[popover]:popover-open button')].some((b) => b.textContent.trim() === 'Esci')", 'menu utente');
      await p.eval("[...document.querySelectorAll('main section:first-of-type button')].find((b) => (b.getAttribute('aria-label') || b.textContent.trim()) === 'Compatta').click(); [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Esci').click(); true");
      await p.until("!!document.querySelector('input[type=password]')", 'accesso');
      const density = (await T.call('GET', '/api/preferences')).body.preferences['ui.density'];
      check(density === 'compact', 'preferenze: la scelta fatta prima di uscire si salva', density);
      check(p.errors.length === 0, 'silenzio: nessun errore JavaScript', p.errors[0]);
    }),

    group('Recapiti, cronologia, utenti', async () => {
      // Un agente suo, così gli elenchi hanno solo questi clienti, e un amministratore per la tabella degli utenti
      const make = async (username, role) => {
        const { user } = (await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: `Prova ${username}`, roleId: await roleId(A, role) })).body;
        const s = session(srv.base, 'UiTest/1.0');
        await s.login(username, 'AgenteProva2027', PASSWORD);
        return { s, id: user.id };
      };
      const { s: F, id: agentId } = await make('fissi', 'agent');
      await make('tabella', 'admin');
      const home = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'CASALINGO', nome: 'PIERO', telefonoFisso: '0376 111222 / 0376 333444', docScadenza: localDay(1) })).body.client;
      const firm = (await F.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'DITTA SENZA CELLULARE', telAziendale: '02 5556667', telefonoFisso: '02 9999999' })).body.client;
      const made = (await F.call('POST', '/api/contracts', { clientId: home.id, supplierId: suppliers[0].id, commodity: 'LUCE', status: 'ATTIVO', signDate: localDay(-700), activationDate: localDay(-690), expiryDate: localDay(10) })).status;
      check(made < 300, 'recapiti: pratica in scadenza di prova', String(made));

      const p = await controlledPage('fissi');
      /** Nella riga (o scheda) del cliente: numero scritto, Chiama sul fisso, WhatsApp spento e nessuna icona di Telegram. */
      const landline = async (where, name, tel, shown) => {
        const found = await p.until(`(() => {
          const call = document.querySelector('main a[aria-label="Chiama: ${name}"]');
          if (!call) return null;
          const bar = call.closest('[role=group]');
          return [call.getAttribute('href'), bar.querySelector('[aria-label^="WhatsApp"]').getAttribute('aria-disabled'), !!bar.querySelector('[aria-label^="Telegram"]')].join();
        })()`, `${where}: Chiama per ${name}`, 5000).catch((e) => e.message);
        check(found === `${tel},true,false`, `${where}: senza cellulare Chiama usa il fisso, WhatsApp spento, Telegram non tra le icone`, found);
        if (shown) check(await p.eval(`[...document.querySelectorAll('main a[href="${tel}"]')].some((a) => a.textContent === '${shown}')`), `${where}: il numero fisso è scritto`);
      };
      for (const [where, url, shown] of [['elenco clienti', '/clienti', true], ['scadenzario', '/pratiche/scadenze'], ['oggi', '/'], ['scheda cliente', `/clienti/${home.id}`, true]]) {
        await p.goto(srv.base + url);
        await landline(where, 'CASALINGO PIERO', 'tel:0376111222', shown && '0376 111222');
      }
      await p.goto(`${srv.base}/clienti`);
      await landline('elenco clienti, azienda', 'DITTA SENZA CELLULARE', 'tel:025556667', '02 5556667');

      // Le due ricerche trovano anche fisso, telefono aziendale e cellulare del rappresentante
      const rep = (await F.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'DITTA CON RAPPRESENTANTE', rappCellulare: '340 1112223' })).body.client;
      for (const [q, c] of [['0376 333444', home], ['5556667', firm], ['9999999', firm], ['340 1112223', rep],
        // Sulle sole cifre: scritto attaccato, spezzato, con i segni o con il prefisso italiano
        ['0376333444', home], ['(0376) 33-34.44', home], ['+39 0376 333444', home], ['00390376333444', home], ['025556667', firm], ['3401112223', rep], ['34 01 11 22 23', rep]]) {
        const ids = [];
        for (const url of ['/api/clients?q=', '/api/search?q=']) ids.push((await F.call('GET', url + encodeURIComponent(q))).body.clients.map((x) => x.id).join());
        check(ids.every((x) => x === String(c.id)), `ricerca per telefono «${q}»: elenco e ricerca generale trovano il cliente`, ids.join(' / '));
      }
      const both = async (q) => Promise.all(['/api/clients?q=', '/api/search?q='].map(async (url) => (await F.call('GET', url + encodeURIComponent(q))).body.clients.map((x) => x.id).join()));
      const named = (await F.call('GET', `/api/search?q=${encodeURIComponent('rappresentante +39 340 111 2223')}`)).body.clients.map((x) => x.id).join();
      check(named === String(rep.id), 'ricerca generale per nome e numero scritto attaccato o con il prefisso', named);
      // Poche cifre si cercano solo come sono scritte, e un nome sbagliato non basta il numero
      const none = [...await both('34011'), ...await both('33.34'), (await F.call('GET', `/api/search?q=${encodeURIComponent('casalingo 3401112223')}`)).body.clients.map((x) => x.id).join()];
      check(none.every((x) => x === ''), 'ricerca per telefono: meno di 6 cifre non si normalizzano, con il nome di un altro niente', JSON.stringify(none));
      // «Copia dati»: TEL solo con un fisso, CELL solo per i cellulari
      const copied = async (c) => {
        await p.goto(`${srv.base}/clienti/${c.id}`);
        await p.eval('window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; true');
        await p.click('button', 'Copia dati');
        return (await p.until('window.__copied', 'dati copiati')).split('\n').filter((l) => /^(CELL|TEL):/.test(l)).join(' ');
      };
      for (const [c, want] of [
        [home, 'CELL:  | EMAIL:  | PEC:  TEL: 0376 111222 / 0376 333444'],
        [firm, 'CELL:  | EMAIL:  | PEC:  TEL: 02 5556667'],
        [rep, 'CELL: 340 1112223 | EMAIL:  | PEC: ']
      ]) {
        const got = await copied(c);
        check(got === want, `Copia dati di ${c.displayName}: telefoni`, got);
      }

      // Nota dopo la telefonata: chiudendo si chiede solo se è scritta
      const mobile = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'CHIAMATO', nome: 'PAOLO', cellulare: '333 7654321', consensoMarketing: true })).body.client;
      await p.goto(`${srv.base}/clienti/${mobile.id}`);
      await p.eval("document.addEventListener('click', (e) => { if (e.target.closest('a[href^=\"tel:\"]')) e.preventDefault(); }, true)");
      const closed = "!document.querySelector('dialog[open]')";
      const asks = "!!document.querySelector('dialog[role=alertdialog]')";
      const call = async () => { await p.click('link', 'Chiama: '); await p.until("!!__t.field('Nota (facoltativa)')", 'nota della telefonata'); };
      await call();
      await p.press('Escape');
      await p.until(`${closed} || ${asks}`, 'chiusura');
      check(await p.eval(closed), 'telefonata senza nota: si chiude senza domande');
      for (const [label, leave] of [['Esc', () => p.press('Escape')], ['Non registrare', () => p.click('button', 'Non registrare')], ['X', () => p.click('button', 'Chiudi')]]) {
        await call();
        await p.fill('Nota (facoltativa)', 'Richiama giovedì');
        await leave();
        await p.until(`${closed} || ${asks}`, 'chiusura o domanda');
        const asked = await p.eval(asks);
        check(asked, `nota della telefonata, ${label}: prima di perderla si chiede`);
        if (!asked) continue;
        await p.click('button', 'Annulla');
        await p.until(`!${asks}`, 'domanda chiusa');
        check(await p.eval("__t.field('Nota (facoltativa)').value === 'Richiama giovedì'"), `nota della telefonata, ${label}: annullando resta scritta`);
        await p.press('Escape');
        await p.until(asks, 'domanda');
        await p.click('button', 'Chiudi senza salvare');
        await p.until(closed, 'pannello chiuso');
      }

      // Solo cellulare: Telegram non è più tra le icone, si sceglie nella finestra aperta da WhatsApp
      await p.goto(`${srv.base}/clienti/${mobile.id}`);
      check(await p.eval("document.querySelector('main [aria-label^=\"WhatsApp: \"]').title === 'WhatsApp o Telegram' && !document.querySelector('main [aria-label^=\"Telegram\"]')"), 'solo cellulare: l\'icona di WhatsApp dice che c\'è anche Telegram');
      await p.click('button', 'WhatsApp: ');
      await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto');
      await p.click('button', 'Telegram');
      check(await p.eval("__t.link('Apri Telegram')?.getAttribute('href').startsWith('https://t.me/+393337654321')"), 'solo cellulare: Telegram si sceglie nella finestra e si apre con il suo numero');
      await p.press('Escape');
      await p.until(closed, 'finestra chiusa');

      // Consumatore senza consenso marketing: avviso prima di chiamare o di proporre, poi tutto come prima
      const noConsent = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SENZA', nome: 'CONSENSO', cellulare: '333 2020201', email: 'senza@example.com' })).body.client;
      const yes = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ACCONSENTE', nome: 'ADA', cellulare: '333 2020202', consensoMarketing: true })).body.client;
      const company = (await F.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'DITTA AVVISI', rappCellulare: '333 2020203' })).body.client;
      const warned = "!!document.querySelector('dialog[open]')?.textContent.includes('non ha il consenso marketing')";
      const note = "!!__t.field('Nota (facoltativa)')";
      const shut = "!document.querySelector('dialog[open]')";
      const open = async (c) => {
        await p.goto(`${srv.base}/clienti/${c.id}`);
        // Le telefonate e i messaggi non partono davvero: si annota se il programma li avrebbe aperti
        await p.eval(`window.__opened = []; window.addEventListener('click', (e) => { const a = e.target.closest('a[href^="tel:"], a[target=_blank]'); if (!a) return; if (!e.defaultPrevented) window.__opened.push(a.getAttribute('href')); e.preventDefault(); }); true`);
      };
      const opened = () => p.eval('window.__opened.join()');
      const fits = () => p.eval("document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1 && (() => { const d = document.querySelector('dialog[open]'); return !d || d.scrollWidth - d.clientWidth <= 1; })()");
      const step = async (what, run) => { try { await run(); } catch (e) { check(false, what, e.message); await p.goto(`${srv.base}/clienti`); } };
      for (const width of [390, 1920]) {
        await p.size(width, width === 390 ? 780 : 850, 1, width === 390);
        await step(`avviso a ${width} px, Chiama`, async () => {
          await open(noConsent);
          await p.click('link', 'Chiama: ');
          await p.until(warned, 'avviso', 4000);
          check((await opened()) === '' && !(await p.eval(note)) && await fits(), `avviso a ${width} px: Chiama lo mostra senza avviare la telefonata`, await opened());
          await p.click('button', 'Torna indietro');
          await p.until(shut, 'finestra chiusa');
          check((await opened()) === '', `avviso a ${width} px: tornando indietro non si chiama`);
          await p.click('link', 'Chiama: ');
          await p.until(warned, 'avviso', 4000);
          await p.click('link', 'Continua e chiama');
          await p.until(note, 'nota della telefonata');
          check((await opened()) === 'tel:3332020201' && !(await p.eval(warned)), `avviso a ${width} px: continuando si chiama e si annota come prima`, await opened());
          await p.press('Escape');
          await p.until(shut, 'finestra chiusa');
        });
        await step(`avviso a ${width} px, numero scritto`, async () => {
          await open(noConsent);
          await p.eval("document.querySelector('main a[href=\"tel:3332020201\"]:not([aria-label])').click()");
          await p.until(warned, 'avviso', 4000);
          await p.click('link', 'Continua e chiama');
          await p.until(shut, 'finestra chiusa');
          check((await opened()) === 'tel:3332020201', `avviso a ${width} px: anche dal numero scritto; poi si chiama senza altro`, await opened());
        });
        await step(`avviso a ${width} px, messaggi`, async () => {
          await open(noConsent);
          await p.click('button', 'WhatsApp: ');
          await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto');
          for (const kind of ['Proposta', 'Memo scadenza']) {
            await p.click('button', kind);
            await p.click('button', 'Apri WhatsApp');
            await p.until(warned, 'avviso', 4000);
            check((await opened()) === '' && await fits(), `avviso a ${width} px: ${kind} per WhatsApp lo mostra prima di aprire`, await opened());
            await p.click('button', 'Torna indietro');
            await p.until(`!(${warned}) && !!__t.field('Testo del messaggio')`, 'di nuovo il messaggio');
          }
          await p.click('button', 'Telegram');
          await p.click('button', 'Apri Telegram');
          check(await p.eval(warned), `avviso a ${width} px: anche per Telegram`);
          await p.click('button', 'Mail');
          check(!(await p.eval(warned)) && await p.eval("!!__t.link('Apri Mail')"), `avviso a ${width} px: nessuno per l'email`);
          await p.click('button', 'WhatsApp');
          for (const kind of ['Documenti mancanti', 'Testo libero']) {
            await p.click('button', kind);
            check(await p.eval("!!__t.link('Apri WhatsApp')"), `avviso a ${width} px: nessuno per «${kind}»`);
          }
          await p.click('button', 'Proposta');
          await p.click('button', 'Apri WhatsApp');
          await p.click('link', 'Continua e apri WhatsApp');
          await p.until(note, 'messaggio aperto');
          check((await opened()).startsWith('https://wa.me/393332020201?text='), `avviso a ${width} px: continuando il messaggio si apre come prima`, await opened());
        });
        for (const [who, c] of [['con consenso', yes], ['azienda', company]]) {
          await step(`avviso a ${width} px, ${who}`, async () => {
            await open(c);
            await p.click('link', 'Chiama: ');
            await p.until(note, 'nota della telefonata');
            const called = !(await p.eval(warned)) && (await opened()).startsWith('tel:');
            await p.press('Escape');
            await p.until(shut, 'finestra chiusa');
            await p.click('button', 'WhatsApp: ');
            await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto');
            check(called && await p.eval("!!__t.link('Apri WhatsApp')"), `avviso a ${width} px: nessuno per ${who}`);
          });
        }
        await step(`scheda del consenso a ${width} px`, async () => {
          await open(yes);
          const missing = "__t.text().includes('Mancano data o origine del consenso')";
          check(await p.eval(missing) && !(await p.eval("__t.text().includes('Scheda incompleta')")) && await fits(), `consenso a ${width} px: la scheda dice che mancano data e origine`);
          await p.eval(`(() => { const e = __t.field('Data del consenso'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '2026-03-15'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
          await p.choose('Origine del consenso', 'FIRMATO_SU_MODULO');
          check(!(await p.eval(missing)), `consenso a ${width} px: con data e origine l'avviso sparisce`);
          await p.eval("__t.field('Consenso marketing').click()");
          check(await p.eval("__t.text().includes('non è più dato') && __t.field('Data del consenso').value === '2026-03-15'"), `consenso a ${width} px: togliendolo i dati restano in vista, detti non validi`);
          await p.eval("__t.field('Consenso marketing').click()");
          check(await p.eval("__t.text().includes('Sono i dati del consenso di prima')"), `consenso a ${width} px: rimettendolo si chiede di controllarli`);
        });
        await step(`avviso a ${width} px, elenco clienti`, async () => {
          await p.goto(`${srv.base}/clienti`);
          await p.click('link', 'Chiama: SENZA CONSENSO');
          await p.until(warned, 'avviso', 4000);
          check(true, `avviso a ${width} px: anche dall'elenco clienti`);
          await p.click('button', 'Torna indietro');
          await p.until(shut, 'finestra chiusa');
        });
      }
      for (const c of [noConsent, yes, company]) await F.call('DELETE', `/api/clients/${c.id}`);

      // Cronologia: tutti i tipi che il programma scrive e una riga quando non c'è nulla da mostrare
      await p.goto(`${srv.base}/clienti/${firm.id}/cronologia`);
      const types = await p.eval("[...__t.field('Tipo di evento').options].map((o) => o.value).filter(Boolean).sort().join()");
      check(types === 'AGGIORNAMENTO_PORTALE,ATTIVAZIONE,CONTATTO,KO,NOTA,PAGAMENTO,PDF_GENERATO,PDF_IMPORTATO,SUBENTRO,SWITCH_FIRMATO,VOLTURA', 'cronologia: nel filtro tutti i tipi di evento', types);
      const says = (text) => p.until(`__t.text().includes('${text}')`, text, 4000).then(() => true, () => false);
      await p.choose('Tipo di evento', 'NOTA');
      await p.choose('Tipo di evento', 'PDF_GENERATO');
      check(await says('Nessun evento con questi filtri'), 'cronologia: nessun evento con i filtri scelti, detto');
      for (const e of (await F.call('GET', `/api/clients/${firm.id}`)).body.timeline) await F.call('DELETE', `/api/clients/${firm.id}/timeline/${e.id}`);
      await p.goto(`${srv.base}/clienti/${firm.id}/cronologia`);
      check(await says('Ancora nessun evento in cronologia'), 'cronologia vuota: detto');

      // La notifica di errore non copre il Salva della scheda, a nessuna larghezza
      for (const width of [390, 1024, 1280, 1440, 1920]) {
        await p.size(width, width === 390 ? 780 : 850, 1, width === 390);
        await p.goto(`${srv.base}/clienti/${home.id}`);
        await p.eval('window.__fail = /^PUT .api.clients/; true');
        await p.fill('Note', `prova ${width}`);
        await p.click('button', 'Salva');
        await p.click('button', 'Salva comunque');
        await p.until("!!document.querySelector('[role=alert] button[aria-label=\"Chiudi notifica\"]')", 'notifica di errore');
        const free = `(() => {
          const save = [...document.querySelectorAll('main form button[type=submit]')].find((x) => x.textContent.includes('Salva'));
          const s = save.getBoundingClientRect();
          const t = document.querySelector('[role=alert] button[aria-label="Chiudi notifica"]').parentElement.getBoundingClientRect();
          const apart = t.right <= s.left || t.left >= s.right || t.bottom <= s.top || t.top >= s.bottom;
          return apart && save.contains(document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2)) && t.top >= 0 && t.bottom <= innerHeight;
        })()`;
        await p.settled();
        check(await p.eval(free), `notifica di errore a ${width} px: Salva resta libero`);
        await p.eval("document.querySelector('[data-toast-above], main form').closest('form').scrollIntoView({ block: 'end' })");
        await p.settled();
        check(await p.eval(free), `notifica di errore a ${width} px, in fondo alla scheda: Salva resta libero`);
      }
      check(p.errors.length === 0, 'recapiti e cronologia: nessun errore JavaScript', p.errors[0]);

      // Utenti: tutti i pulsanti in vista senza scorrere di lato
      const t = await browser.newPage();
      await t.signIn(srv.base, 'tabella', PASSWORD);
      for (const width of [1280, 1440, 1920]) {
        await t.size(width, 850);
        await t.goto(`${srv.base}/impostazioni/utenti`);
        await t.until("document.querySelectorAll('main tbody tr').length > 3", 'elenco utenti');
        const cut = await t.eval(`(() => {
          let box = document.querySelector('main table').parentElement;
          while (getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
          const edge = box.getBoundingClientRect().right;
          return [...box.querySelectorAll('tbody button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > edge + 1).length + ' | ' + (box.scrollWidth - box.clientWidth);
        })()`);
        check(cut === '0 | 0', `utenti a ${width} px: pulsanti tutti in vista senza scorrere`, cut);
      }
      // Con dati lunghi ma possibili la pagina sta comunque nello schermo: nessuno scorrimento di lato, azioni in vista, testo intero
      const longRole = (await A.call('POST', '/api/roles', { name: 'Responsabile commerciale dell\'area Lombardia orientale', permissions: [] })).body.role;
      const longName = 'Utente Di Prova Con Un Nome Molto Lungo Per La Tabella Degli Utenti'.toUpperCase();
      const longMail = 'indirizzo.di.prova.molto.lungo.per.la.tabella.degli.utenti@example.com';
      const long = (await A.call('POST', '/api/users', { profileUnlocked: true, username: 'utente.di_prova_con_nome_lungo_0001', password: 'AgenteProva2027', fullName: longName, email: longMail, codiceFiscale: 'RSSMRA80A01F205X', roleId: longRole.id })).body.user;
      const longMandate = (await A.call('POST', '/api/mandates', { userId: long.id, kind: 'DIRETTO', supplierId: suppliers[0].id, codes: [{ code: 'AGENZIA-MANTOVA-000000123456789012' }] })).status;
      check(Boolean(long) && longMandate < 300, 'utenti: utente con dati lunghi di prova', String(longMandate));
      const openLong = async (width) => {
        await t.size(width, 850, 1, width === 390);
        await t.goto(`${srv.base}/impostazioni/utenti`);
        await t.until(`__t.text().includes(${JSON.stringify(longName)})`, 'utente con dati lunghi');
      };
      /** Pulsanti e menu a tendina fuori vista, scorrimento del riquadro, scorrimento della pagina. */
      const outside = () => t.eval(`(() => {
          const table = document.querySelector('main table');
          let box = table?.parentElement;
          while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
          const hidden = [...document.querySelectorAll('main button, main select')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || (box && box.contains(b) && r.right > box.getBoundingClientRect().right + 1)); }).length;
          return [hidden, box ? box.scrollWidth - box.clientWidth : 0, document.documentElement.scrollWidth - innerWidth].join();
        })()`);
      for (const width of [390, 1024, 1280, 1440, 1920]) {
        await openLong(width);
        const out = await outside();
        check(out === '0,0,0', `utenti a ${width} px con dati lunghi: nessuno scorrimento di lato e comandi in vista`, out);
        const full = await t.eval(`(() => { const s = document.querySelector('main select[aria-label="Ruolo di ${longName}"]'); return s?.title === ${JSON.stringify(longRole.name)} && __t.text().includes(${JSON.stringify(longMail)}); })()`);
        check(full, `utenti a ${width} px con dati lunghi: email intera e ruolo per intero nel suggerimento`);
      }
      // Con la colonna «Portale», nascosta all'inizio, accesa a 1024 px: la pagina non scorre di lato e i comandi si raggiungono
      const accounts = new DatabaseSync(path.join(DATA, 'wattly.db'));
      accounts.exec('PRAGMA busy_timeout = 5000;');
      accounts.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, last_sync_at, created_at, updated_at) VALUES (?, (SELECT MIN(id) FROM portals), 'accesso.di.prova', '2026-01-10T08:00:00.000Z', '2026-01-10T08:00:00.000Z', '2026-01-10T08:00:00.000Z')").run(long.id);
      await openLong(1024);
      await t.click('button', 'Colonne');
      await t.eval("document.getElementById('col-portal').click()");
      await t.until("__t.text().includes('collegato ·')", 'colonna Portale accesa');
      await t.click('button', 'Colonne');
      await t.settled();
      // La tabella può scorrere nel suo riquadro: i comandi delle righe restano fissi a destra, cliccabili senza scorrere
      const withPortal = await t.eval(`(() => {
        const buttons = [...document.querySelectorAll('main tbody tr td:last-child button')].filter((b) => b.getClientRects().length);
        const blocked = buttons.filter((b) => { b.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = b.getBoundingClientRect(); return r.right > innerWidth || !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
        let box = document.querySelector('main table').parentElement;
        const still = box.scrollLeft === 0;
        return [buttons.length > 6, blocked.length, still, document.documentElement.scrollWidth - innerWidth].join();
      })()`);
      check(withPortal === 'true,0,true,0', 'utenti a 1024 px con la colonna Portale: la pagina non scorre di lato e i pulsanti delle righe si raggiungono', withPortal);
      accounts.prepare('DELETE FROM portal_accounts WHERE user_id = ?').run(long.id);
      accounts.close();
      await t.click('button', 'Altre azioni per PROVA FISSI');
      await t.until("!!__t.button('Disattiva')", 'menu aperto');
      check(await t.eval("['Reset password', 'Disattiva', 'Elimina'].every((x) => !!__t.button(x))"), 'utenti: password, disattiva ed elimina in «Altre azioni»');

      // Fornitori senza elenco del mandato: se il catalogo non si carica lo si dice
      const { agency } = (await A.call('POST', '/api/mandates/agencies', { name: 'AGENZIA SENZA ELENCO', supplierIds: [] })).body;
      const { mandate } = (await A.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, userId: agentId })).body;
      const m = await controlledPage('fissi');
      await m.cmd('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__fail = /^GET .api.suppliers([?]|$)/' });
      await m.goto(`${srv.base}/provvigioni/piani`);
      const alert = "[...document.querySelectorAll('main [role=alert]')].some((e) => e.textContent.includes('Errore di prova'))";
      const told = await m.until(alert, 'errore del catalogo', 5000).then(() => true, () => false);
      check(told, 'piani dei mandati: elenco fornitori non caricato, detto');
      if (told) {
        await m.eval('window.__fail = null');
        await m.click('button', 'Riprova');
        await m.until(`!(${alert})`, 'errore sparito');
        await m.click('button', 'Nuovo importo');
        await m.until("(__t.field('Fornitore')?.options.length || 0) > 1", 'fornitori nel modulo', 5000);
        check(true, 'piani dei mandati: Riprova carica i fornitori');
      }

      // Recapiti scritti anche su altre schede: avviso solo tra i propri clienti, nessun segnale sui clienti altrui (#241)
      const twin = (await F.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'GEMELLO', nome: 'UGO', cellulare: '+39 333 7654321', pec: 'comune-pec@example.com' })).body.client;
      const stranger = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ALTRUI', nome: 'IDA', telefonoFisso: '333.765.4321', pec: 'ripetuta@example.com' })).body.client;
      const notes = "[...document.querySelectorAll('main form [role=status]')].map((e) => e.textContent).filter((t) => t.includes('usato anche')).join(' | ')";
      const wanted = '333 7654321 è usato anche da: GEMELLO UGO.';
      for (const width of [390, 1920]) {
        await p.size(width, width === 390 ? 780 : 850, 1, width === 390);
        await p.goto(`${srv.base}/clienti/${mobile.id}`);
        const got = await p.until(notes, 'avviso dei recapiti', 5000).catch((e) => e.message);
        const wide = await p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
        check(got === wanted && wide <= 1 && !(await p.eval("__t.text().includes('ALTRUI')")), `recapito ripetuto a ${width} px: avviso sotto il campo, nessun segnale altrui`, `${got} (${wide})`);
      }
      await p.fill('Cellulare', '333 1010101');
      check((await p.eval(notes)) === '', 'recapito ripetuto: cambiando il campo l\'avviso sparisce');
      await p.eval("document.querySelector('main form details.group').open = true");
      await p.fill('PEC', 'ripetuta@example.com');
      await p.click('button', 'Salva');
      await p.click('button', 'Salva comunque');
      await p.settled();
      check((await p.eval(notes)) === '', 'recapito di un altro agente: nessun avviso dopo il salvataggio', await p.eval(notes));
      await p.fill('PEC', 'comune-pec@example.com');
      await p.click('button', 'Salva');
      const after = await p.until(notes, 'avviso dopo il salvataggio', 5000).catch((e) => e.message);
      check(after === 'COMUNE-PEC@EXAMPLE.COM è usato anche da: GEMELLO UGO.', 'recapito ripetuto di un proprio cliente: detto dopo il salvataggio', after);
      await p.goto(`${srv.base}/clienti/${mobile.id}`);
      check(await p.until("document.querySelector('main form details.group')?.open && __t.text().includes('COMUNE-PEC@EXAMPLE.COM è usato')", 'Altri dati aperti', 5000).then(() => true, () => false), 'recapito ripetuto in «Altri dati»: riaprendo la scheda si vede senza aprirli');
      await A.call('DELETE', `/api/clients/${stranger.id}`);
      await F.call('DELETE', `/api/clients/${twin.id}`);

      await A.call('DELETE', `/api/mandates/${mandate.id}`);
      for (const c of [home, firm, mobile]) await F.call('DELETE', `/api/clients/${c.id}`);
    }),

    group('Aggiornamenti non riusciti', async () => {
      const p = await controlledPage('imprevisti');
      const fail = (re) => p.eval(`window.__fail = ${re}; true`);
      const notSaved = "/non creata|non salvata|non eliminata/.test(__t.text())";
      const saved = 'Le modifiche sono salvate, ma la scheda non si è aggiornata';
      const cl = (await X.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'RICARICA', nome: 'PROVA', residenzaVia: 'VIA ROMA', residenzaCiv: '1', residenzaCap: '46100', residenzaComune: 'MANTOVA', residenzaProv: 'MN' })).body.client;
      const card = async () => (await X.call('GET', `/api/clients/${cl.id}`)).body;
      // Una alla volta, da una pagina riaperta: gli avvisi di errore restano finché non si chiudono
      const open = async (tab) => { await p.goto(`${srv.base}/clienti/${cl.id}/${tab}`); await fail(`/^GET .api.clients.${cl.id}$/`); };
      const outcome = async (done, label) => {
        await p.see(done);
        await p.see(saved);
        check(!(await p.eval(notSaved)) && p.errors.length === 0, `${label}: salvata, si dice solo che la scheda non si è aggiornata`, p.errors[0]);
      };
      await open('pratiche');
      await p.click('button', 'Nuova pratica');
      await p.choose('Fornitore', String(suppliers[0].id));
      await p.click('button', 'Crea pratica');
      await p.click('button', 'Salva comunque');
      await outcome('Pratica creata.', 'pratica nuova');
      await open('pratiche');
      await p.click('button', 'Modifica');
      await p.fill('Note', 'Nota dopo');
      await p.click('button', 'Salva');
      await outcome('Pratica aggiornata.', 'pratica modificata');
      check((await card()).contracts.length === 1 && (await card()).contracts[0].notes === 'NOTA DOPO', 'pratica: creata una volta sola e modificata');
      await open('utenze');
      await p.click('button', 'Aggiungi fornitura');
      await p.fill('Codice POD / PDR', 'IT001E77778888');
      await p.click('button', 'Salva fornitura');
      await p.click('button', 'Salva comunque');
      await outcome('Fornitura aggiunta.', 'fornitura nuova');
      await open('utenze');
      await p.click('button', 'Elimina la fornitura IT001E77778888');
      await p.click('button', 'Elimina');
      await outcome('Fornitura eliminata.', 'fornitura eliminata');
      check((await card()).supplyPoints.length === 0, 'fornitura: aggiunta ed eliminata davvero');

      // Download: dalla pagina e dalla finestra di anteprima
      const doc = new FormData();
      doc.append('clientId', String(cl.id));
      doc.append('category', 'ALTRO');
      doc.append('files', new Blob([await fakeBillPdf({ name: 'PROVA' })], { type: 'application/pdf' }), 'scarico.pdf');
      check((await X.call('POST', '/api/media/upload', doc)).status < 300, 'download: allegato di prova');
      await p.goto(`${srv.base}/clienti/${cl.id}/allegati`);
      await fail('/download|export/');
      await p.click('button', 'Anteprima scarico.pdf');
      await p.until("!!document.querySelector('dialog[open]')", 'anteprima aperta');
      await p.click('button', 'Salva');
      await p.until("document.querySelector('dialog[open]')?.textContent.includes('«scarico.pdf» non scaricato: Errore di prova')", 'errore del download nell\'anteprima');
      await p.goto(`${srv.base}/pratiche`);
      await fail('/export/');
      await p.click('button', 'Esporta');
      await p.click('button', 'Tutto l\'archivio in CSV');
      await p.see('«wattly_scadenze.csv» non scaricato: Errore di prova');
      check(p.errors.length === 0, 'download non riusciti: lo dice una notifica', p.errors[0]);

      // Da completare: risposte in ordine inverso e aggiornamento non riuscito
      await p.goto(`${srv.base}/clienti/da-sistemare`);
      await p.fill('Cerca tra le cose da sistemare', 'ricarica prova');
      const lines = "[...document.querySelectorAll('main tbody tr li')].map((x) => x.querySelector('a').textContent)";
      const accept = () => p.eval("document.querySelector('main tbody tr li button').click()");
      await p.until(`${lines}.length > 0 && [...document.querySelectorAll('main tbody tr')].every((r) => !r.querySelector('li') || r.textContent.includes('RICARICA'))`, 'problemi del cliente');
      const [first, second, ...others] = await p.eval(lines);
      await p.eval('window.__hold = /^GET .api.issues$/; true');
      await accept();
      await p.until('window.__held.length === 1', 'primo aggiornamento in attesa');
      await p.eval("[...document.querySelectorAll('main tbody tr li button')][1].click()");
      await p.until('window.__held.length === 2', 'secondo aggiornamento in attesa');
      await p.eval('window.__release(1)');
      await p.until(`${lines}.length === ${others.length}`, 'righe accettate tolte');
      await p.eval('window.__hold = null; window.__release()');
      await p.settled();
      check(others.length > 0 && (await p.eval(lines)).join() === others.join(), 'da sistemare: una risposta vecchia non rimette le righe accettate', `${first}, ${second}; ${await p.eval(lines)}`);
      await fail('/^GET .api.issues$/');
      await accept();
      await p.see('Elenco non aggiornato: Errore di prova');
      check((await p.eval(lines)).join() === others.join(), 'da sistemare: aggiornamento non riuscito, l\'elenco resta');

      // Utenti: la password provvisoria resta anche se l'elenco non si ricarica
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'smemorato', password: 'AgenteProva2027', fullName: 'UGO SMEMORATO' });
      await p.goto(`${srv.base}/impostazioni/utenti`);
      await fail('/^GET .api.users$/');
      await p.click('button', 'Altre azioni per UGO SMEMORATO');
      await p.click('button', 'Reset password');
      await p.click('button', 'Conferma');
      const both = (text) => `[...document.querySelectorAll('main [role=alert]')].some((e) => e.textContent.includes('Errore di prova')) && [...document.querySelectorAll('main [role=status]')].some((e) => /${text}/.test(e.textContent))`;
      await p.until(both('Nuova password provvisoria per smemorato: .{10} '), 'password generata ed errore insieme');
      await p.click('button', 'Nuovo utente');
      await p.fill('Nome utente (per l\'accesso) *', 'consegnato');
      await p.fill('Password provvisoria *', 'Provvisoria2027');
      await p.fill('Cognome', 'Consegnato');
      await p.click('button', 'Crea utente');
      await p.until(both('Provvisoria2027'), 'utente creato ed errore insieme');
      await fail('null');
      await p.eval("[...document.querySelectorAll('#elenco button')].find((b) => b.textContent.trim() === 'Riprova').click(); true");
      await p.until("!document.querySelector('#elenco [role=alert]') && __t.text().includes('consegnato')", 'elenco ricaricato');
      check(await p.eval("__t.text().includes('Provvisoria2027')") && p.errors.length === 0, 'utenti: la password provvisoria resta in vista con l\'errore e dopo Riprova', p.errors[0]);
      await X.call('DELETE', `/api/clients/${cl.id}`);
    }),

    group('Modifiche non salvate', async () => {
      const cl = (await M.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'MESSAGGI', nome: 'PROVA', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234567' })).body.client;
      const p = await controlledPage('modifiche');
      await p.goto(`${srv.base}/clienti/${cl.id}`);
      const text = () => p.eval("__t.field('Testo del messaggio')?.value");
      const closed = "!document.querySelector('dialog[open]')";
      const asks = "!!document.querySelector('dialog[role=alertdialog]')";
      const write = async () => { await p.click('button', 'WhatsApp: '); await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto'); };
      // «Copia testo» vale come inviato; gli appunti sono finti, quelli veri il browser senza finestra può negarli
      await M.call('PUT', `/api/clients/${cl.id}`, { ...cl, email: 'messaggi@example.com' });
      await p.goto(`${srv.base}/clienti/${cl.id}`);
      const clipboard = (works) => p.eval(`window.__copied = []; navigator.clipboard.writeText = async (t) => { ${works ? 'window.__copied.push(t)' : "throw new Error('negato')"}; }; document.execCommand = () => false; true`);
      // Esc va premuto dopo che la pagina ha registrato il testo: un disegno e due giri della coda usata da React
      const painted = () => p.eval('new Promise((go) => { const c = new MessageChannel(); let n = 2; c.port1.onmessage = () => { if (--n) c.port2.postMessage(0); else go(); }; requestAnimationFrame(() => c.port2.postMessage(0)); })');
      const copyMessage = async (value, works = true) => {
        await clipboard(works);
        await p.fill('Testo del messaggio', value);
        await p.click('button', 'Copia testo');
        await p.see(works ? 'Testo copiato.' : 'Copia non riuscita');
        await painted();
      };
      const leave = async () => {
        await p.press('Escape');
        await p.until(asks, 'domanda alla chiusura');
        await p.click('button', 'Chiudi senza salvare');
        await p.until(closed, 'pannello chiuso dopo la conferma');
      };
      /** Esc chiude senza domande. Su un PC lento può arrivare prima che la pagina abbia registrato la copia: allora si riprova una volta. */
      const closesQuietly = async () => {
        for (let again = true; ; again = false) {
          await p.press('Escape');
          await p.until(`${closed} || ${asks}`, 'pannello chiuso o domanda');
          if (await p.eval(closed)) return true;
          await p.click('button', 'Annulla');
          await p.until(`!${asks}`, 'domanda chiusa');
          if (!again) return false;
        }
      };
      await write();
      const proposed = await text();
      await copyMessage('Da copiare');
      check(await closesQuietly() && (await p.eval('window.__copied.join()')) === 'Da copiare', 'messaggio copiato: si chiude senza domande');
      await write();
      await copyMessage('Copiato una volta');
      await p.fill('Testo del messaggio', 'Cambiato dopo la copia');
      await painted();
      await p.press('Escape');
      await p.until(`${closed} || ${asks}`, 'pannello chiuso o domanda');
      check(await p.eval(asks), 'messaggio cambiato dopo la copia: chiudendo chiede');
      await p.click('button', 'Annulla');
      await p.until(`!${asks}`, 'domanda chiusa');
      await leave();
      await write();
      check(await text() === proposed, 'chiuso senza salvare: riaprendo torna il testo di partenza', await text());
      await copyMessage('Copia negata', false);
      await p.press('Escape');
      await p.until(`${closed} || ${asks}`, 'pannello chiuso o domanda');
      check(await p.eval(asks), 'copia non riuscita: chiudendo chiede ancora');
      await p.click('button', 'Annulla');
      await p.until(`!${asks}`, 'domanda chiusa');
      await leave();
      // Senza navigator.clipboard (http da un altro PC) si copia con il metodo classico, anche con il pannello aperto
      await write();
      await p.eval(`navigator.clipboard.writeText = async () => { throw new Error('negato'); }; window.__got = window.__done = null;
        document.execCommand = (...x) => (window.__done = Document.prototype.execCommand.apply(document, x));
        document.addEventListener('copy', () => { const a = document.activeElement; window.__got = a?.value !== undefined ? a.value.slice(a.selectionStart, a.selectionEnd) : String(getSelection()); }); true`);
      await p.fill('Testo del messaggio', 'Copiato senza appunti moderni');
      await painted();
      await p.click('button', 'Copia testo');
      await p.until('window.__done !== null', 'esito della copia');
      check(await p.eval('window.__got') === 'Copiato senza appunti moderni', 'copia con il metodo classico: il testo va davvero negli appunti', await p.eval('window.__got'));
      // Il browser senza finestra può negare anche questa copia: allora il messaggio non è copiato e la domanda è giusta
      const done = await p.eval('window.__done');
      const quiet = await closesQuietly();
      check(quiet === done, 'copia con il metodo classico: chiudendo chiede solo se la copia non è riuscita', `copia ${done}, chiuso ${quiet}`);
      if (!quiet) await leave();
      // Anche l'oggetto della mail è testo scritto a mano
      await p.click('button', 'Mail: ');
      await p.until("!!__t.field('Testo del messaggio')?.value", 'mail proposta');
      await p.fill('Oggetto', 'Oggetto riscritto');
      await painted();
      await leave();
      check(true, 'oggetto della mail riscritto: chiudendo chiede');

      // Esc nello stesso istante dell'ultima lettera: scrittura e tasto nella stessa operazione, senza lasciare tempo alla pagina
      const typeAndEsc = (label, value) => p.eval(`(() => { const e = __t.field(${JSON.stringify(label)});
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${JSON.stringify(value)});
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; })()`);
      for (const [button, label, what] of [['WhatsApp: ', 'Testo del messaggio', 'testo del messaggio'], ['Mail: ', 'Oggetto', 'oggetto della mail']]) {
        await p.click('button', button);
        await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto');
        await typeAndEsc(label, 'Ultima lettera');
        await p.until(`${closed} || ${asks}`, 'pannello chiuso o domanda');
        const asked = await p.eval(asks);
        check(asked, `${what}, Esc subito dopo l'ultima lettera: chiude solo dopo aver chiesto`);
        if (asked) {
          await p.click('button', 'Annulla');
          await p.until(`!${asks}`, 'domanda chiusa');
          await leave();
        }
      }
      // Tornando al testo proposto non c'è più niente da perdere
      await write();
      const back = await text();
      await p.fill('Testo del messaggio', 'Di passaggio');
      await typeAndEsc('Testo del messaggio', back);
      await p.until(`${closed} || ${asks}`, 'pannello chiuso o domanda');
      const silent = await p.eval(closed);
      check(silent, 'testo riportato a quello proposto: Esc chiude senza domande');
      if (!silent) {
        await p.click('button', 'Annulla');
        await p.until(`!${asks}`, 'domanda chiusa');
        await leave();
      }

      await write();
      await p.click('button', 'Memo scadenza');
      await p.press('Escape');
      await p.until(closed, 'pannello chiuso senza domande');
      check(true, 'messaggio non modificato: testo di partenza cambiato e pannello chiuso senza domande');
      await write();
      await p.fill('Testo del messaggio', 'Riscritto a mano');
      await painted();
      await p.press('Escape');
      await p.until(asks, 'domanda alla chiusura');
      await p.click('button', 'Annulla');
      await p.until(`!${asks}`, 'domanda chiusa');
      check(await text() === 'Riscritto a mano', 'messaggio riscritto: Esc chiede, Annulla lo tiene');
      for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, x: 60, y: 400, button: 'left', clickCount: 1 });
      await p.until(asks, 'domanda al clic fuori');
      await p.click('button', 'Annulla');
      await p.until(`!${asks}`, 'domanda chiusa');
      await p.click('button', 'Documenti mancanti');
      await p.see('Sostituire il messaggio?');
      await p.click('button', 'Annulla');
      await p.until(`!${asks}`, 'domanda chiusa');
      check(await text() === 'Riscritto a mano', 'messaggio riscritto: un altro testo di partenza chiede prima');
      await p.click('button', 'Documenti mancanti');
      await p.click('button', 'Sostituisci');
      await p.until("__t.field('Testo del messaggio')?.value.includes('ultima bolletta')", 'testo sostituito');
      await p.fill('Testo del messaggio', 'Da mandare');
      await painted();
      await p.eval("document.addEventListener('click', (e) => { if (e.target.closest('a[target=_blank]')) e.preventDefault(); }, true)");
      await p.click('link', 'Apri WhatsApp');
      await p.until("!!__t.button('Non registrare')", 'messaggio aperto');
      await painted();
      await p.press('Escape');
      await p.until(closed, 'pannello chiuso dopo l\'apertura del messaggio');
      check(true, 'messaggio aperto in WhatsApp: chiudendo non chiede più nulla');

      // Mandato scelto che non esiste più: la pagina riparte solo quando non ci sono modifiche da salvare
      const [gone] = (await M.call('GET', '/api/mandates/scope')).body.choices.filter((x) => x.kind !== 'nessuno');
      await M.call('PUT', '/api/preferences/scope', { value: gone.key });
      await p.goto(`${srv.base}/clienti/${cl.id}`);
      const label = `Mandato mostrato: ${gone.name}`;
      check(await p.eval(`!!__t.button(${JSON.stringify(label)})`), 'mandato scelto mostrato nella barra', gone.name);
      await p.fill('Cellulare', '3339998877');
      await painted();
      await p.eval(`(() => {
        const next = window.fetch; window.__scopes = []; window.__answers = 0;
        window.fetch = async (url, o) => {
          window.__scopes.push(o?.headers?.['X-Wattly-Scope'] || '');
          const r = await next(url, o);
          if (!/mandates.scope$/.test(String(url))) return r;
          const { choices } = await r.json();
          window.__answers++;
          return new Response(JSON.stringify({ choices: choices.filter((c) => c.key !== '${gone.key}') }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        window.dispatchEvent(new Event('focus'));
      })()`);
      await p.until('window.__answers > 0', 'scelte rilette');
      await p.settled();
      check(await p.eval("__t.field('Cellulare').value") === '3339998877', 'mandato sparito: le modifiche non salvate restano', await p.eval("__t.field('Cellulare').value"));
      await p.eval('window.__scopes.length = 0');
      await p.click('button', 'Salva');
      // Dati mancanti (indirizzo): si salva lo stesso
      await p.click('button', 'Salva comunque');
      await p.until(`!__t.button(${JSON.stringify(label)})`, 'di nuovo tutti i mandati dopo il salvataggio');
      await p.settled();
      const scopes = await p.eval('window.__scopes');
      check((await M.call('GET', `/api/clients/${cl.id}`)).body.client.cellulare === '3339998877' && scopes[0] === gone.key && scopes.at(-1) === '', 'mandato sparito: salvato con la scelta di prima, poi tutti i mandati', scopes.join());
      check(p.errors.length === 0, 'modifiche non salvate: nessun errore JavaScript', p.errors[0]);
      await M.call('DELETE', `/api/clients/${cl.id}`);
    }),

    group('Download', async () => {
      // Ogni pulsante che scarica: con il server a posto il file arriva, con un errore lo dice
      const cl = (await X.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SCARICHI', nome: 'PROVA', cellulare: '3331234567', consensoMarketing: true })).body.client;
      for (const [category, name] of [['CI_FRONTE_RETRO', 'documento-scarico.pdf'], ['ALTRO', 'altro-scarico.pdf']]) {
        const doc = new FormData();
        doc.append('clientId', String(cl.id));
        doc.append('category', category);
        doc.append('files', new Blob([await fakeBillPdf({ name: 'PROVA' })], { type: 'application/pdf' }), name);
        check((await X.call('POST', '/api/media/upload', doc)).status < 300, `download: allegato ${name}`);
      }
      // Un documento in Modulistica citato come fonte delle regole di un fornitore
      const module = new FormData();
      for (const [k, v] of Object.entries({ supplierSlug: 'fonte-scarico', supplierLabel: 'FONTE SCARICO', category: 'MODULI' })) module.append(k, v);
      module.append('file', new Blob(['prova']), 'fonte-scarico.csv');
      check((await A.call('POST', '/api/modulistica/upload', module)).status < 300, 'download: documento in Modulistica');
      await A.call('POST', '/api/suppliers', { name: 'FONTE SCARICO' });
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      db.prepare("UPDATE suppliers SET slug = 'fonte-scarico', rules_json = ? WHERE name = 'FONTE SCARICO'").run(JSON.stringify({ maxBillAgeMonths: 3, sources: [{ file: 'fonte-scarico.csv', docDate: '2026-12-01', readAt: '2026-12-01' }] }));
      db.close();

      const p = await controlledPage('imprevisti');
      // I file non si salvano davvero: se ne annota il nome
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `window.__saved = [];
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) window.__saved.push(this.download); else click.call(this); };` });
      const open = (url) => async () => { await p.goto(srv.base + url); };
      const press = (name) => () => p.click('button', name);
      const card = `/clienti/${cl.id}`;
      const contact = async () => {
        await open(card)();
        await p.click('button', 'WhatsApp: ');
        await p.until("!!__t.field('Testo del messaggio')?.value", 'messaggio proposto');
        await p.eval("[...document.querySelectorAll('dialog label')].find((l) => l.textContent.includes('altro-scarico.pdf')).querySelector('input').click()");
        await p.eval("document.addEventListener('click', (e) => { if (e.target.closest('a[target=_blank]')) e.preventDefault(); }, true)");
      };
      const preview = async () => { await open(`${card}/allegati`)(); await p.click('button', 'Anteprima altro-scarico.pdf'); await p.until("!!document.querySelector('dialog[open]')", 'anteprima aperta'); };
      const moduleRow = () => p.eval("[...[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes('fonte-scarico.csv')).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Scarica').click()");
      const exportMenu = async (url = '/pratiche') => { await open(url)(); await p.click('button', 'Esporta'); };
      const rules = async () => { await open('/fornitori')(); await p.click('button', 'FONTE SCARICO'); await p.click('button', 'fonte-scarico.csv'); await p.until("!!document.querySelector('dialog[open]')", 'anteprima fonte aperta'); };
      const downloads = [
        ['riquadro allegati', open(card), press('Scarica documento-scarico.pdf'), 'documento-scarico.pdf'],
        ['riga degli allegati', open(`${card}/allegati`), press('Scarica altro-scarico.pdf'), 'altro-scarico.pdf'],
        ['fascicolo ZIP', open(`${card}/allegati`), press('Scarica tutto (ZIP)'), `Fascicolo_${cl.id}.zip`],
        ['anteprima', preview, press('Salva'), 'altro-scarico.pdf'],
        ['file del messaggio', contact, () => p.click('link', 'Apri WhatsApp'), 'altro-scarico.pdf'],
        ['pratiche in Excel', () => exportMenu(), press('Tutto l\'archivio in Excel'), 'wattly_export.xlsx'],
        ['clienti in Excel', () => exportMenu('/clienti'), press('Tutto l\'archivio in Excel'), 'wattly_export.xlsx'],
        ['clienti in CSV', () => exportMenu('/clienti'), press('Tutto l\'archivio in CSV'), 'wattly_scadenze.csv'],
        ['pratiche in CSV', () => exportMenu(), press('Tutto l\'archivio in CSV'), 'wattly_scadenze.csv'],
        ['documento in Modulistica', open('/offerte'), moduleRow, 'fonte-scarico.csv'],
        ['fonte delle regole', rules, press('Salva'), 'fonte-scarico.csv'],
        ['PDF vuoto nei modelli', open('/impostazioni/azienda#modelli'), press('Scarica PDF vuoto (Privati)'), 'modulo-privati-vuoto-v3.pdf'],
        ['PDF vuoto nella scheda dati', open('/pratiche/moduli?modulo=scheda'), press('Scarica PDF vuoto (Privati)'), 'modulo-privati-vuoto-v3.pdf'],
        ['database', open('/impostazioni/dati#copie'), press('Scarica il database su questo PC'), 'wattly.db']
      ];
      for (const [label, show, go, name] of downloads) {
        try {
          await show();
          await go();
          // I PDF vuoti si preparano all'avvio del server: con il PC carico possono volerci più di 30 secondi
          await p.until("window.__saved.length > 0 || __t.text().includes('non scaricato')", 'file scaricato', 120000);
          const ok = await p.eval("window.__saved.length === 1 && !__t.text().includes('non scaricato')");
          await show();
          await p.eval('window.__saved = []; window.__fail = /download|export|bundle|blank|backup.db/; true');
          await go();
          await p.see(`«${name}» non scaricato: Errore di prova`);
          check(ok && (await p.eval('window.__saved.length')) === 0, `download, ${label}: file salvato, errore detto`);
        } catch (e) { check(false, `download, ${label}`, e.message); }
      }
      await p.goto(`${srv.base}/pratiche`);
      const small = await p.eval("[...document.querySelectorAll('main tbody a, main tbody button')].filter((x) => x.checkVisibility()).map((x) => [x.getAttribute('aria-label') || x.textContent, x.getBoundingClientRect().height]).filter(([, h]) => h < 23.5)");
      check(small.length === 0, 'contratti: nomi, puntina e pulsanti delle righe alti almeno 24 px', JSON.stringify(small.slice(0, 3)));
      // La casella è di 13 px: conta dove un clic la spunta davvero (la casella o la sua etichetta), su un'area di 24 px
      const tiny = await p.eval(`[...document.querySelectorAll('main thead input[type=checkbox], main tbody input[type=checkbox]')].slice(0, 4).filter((x) => {
        const r = x.getBoundingClientRect(), y = r.y + r.height / 2;
        return [r.x - 6.75, r.right + 3.75].some((px) => [y - 11.75, y + 11.75].some((py) => { const e = document.elementFromPoint(px, py); return e !== x && e?.closest('label')?.control !== x; }));
      }).map((x) => x.getAttribute('aria-label'))`);
      check(tiny.length === 0, 'contratti: caselle di selezione con un’area da cliccare di almeno 24 px', JSON.stringify(tiny));
      const beside = await p.eval("(() => { const r = document.querySelector('main tbody input[type=checkbox]').getBoundingClientRect(); return { x: r.x - 4, y: r.y + r.height / 2 }; })()");
      for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, ...beside, button: 'left', clickCount: 1 });
      const picked = await p.eval("({ on: document.querySelector('main tbody input[type=checkbox]').checked, path: location.pathname, open: !!document.querySelector('dialog[open]') })");
      check(picked.on && picked.path === '/pratiche' && !picked.open, 'contratti: un clic accanto alla casella seleziona la riga senza aprirla', JSON.stringify(picked));
      check(p.errors.length === 0, 'download: nessun errore JavaScript', p.errors[0]);
      await X.call('DELETE', `/api/clients/${cl.id}`);
    }),

    group('Rilettura della scheda', async () => {
      const cl = (await X.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'RILETTURA', nome: 'PROVA', cellulare: '3331234567' })).body.client;
      await X.call('POST', '/api/supply-points', { clientId: cl.id, commodity: 'LUCE', code: 'IT001E66665555' });
      const card = async () => (await X.call('GET', `/api/clients/${cl.id}`)).body;
      const p = await controlledPage('imprevisti');
      const bill = path.join(DATA, 'allegato-rilettura.pdf');
      fs.writeFileSync(bill, await fakeBillPdf({ name: 'PROVA' }));
      // Le tre cose salvate dalle linguette, con un cellulare cambiato e non salvato in Anagrafica
      const note = async (title) => {
        await p.click('button', 'Note e cronologia');
        await p.fill('Titolo *', title);
        await p.click('button', 'Aggiungi alla cronologia');
        await p.see('Nota registrata in cronologia.');
      };
      const attach = async () => {
        await p.click('button', 'Tutti gli allegati');
        await p.until("!!document.querySelector('main label input[type=file]')", 'linguetta allegati');
        await p.choose('Tipo di documento', 'BOLLETTA_LUCE');
        await p.fill('Testo aggiuntivo nel nome file (facoltativo)', 'allegato-rilettura');
        await p.upload('main label input[type=file][accept*=xlsx]', [bill]);
      };
      const pda = async (option) => {
        await p.click('button', 'Forniture (');
        await p.click('button', 'Dati per le PDA');
        await p.choose('Opzione tariffaria', option);
        await p.click('button', 'Salva');
      };
      const phone = async () => { await p.click('button', 'Anagrafica'); await p.until("!!__t.field('Cellulare')", 'linguetta Anagrafica'); return p.eval("__t.field('Cellulare').value"); };
      await p.goto(`${srv.base}/clienti/${cl.id}`);
      await p.fill('Cellulare', '3339998877');
      await note('Nota riletta');
      await p.until("__t.text().includes('NOTA RILETTA')", 'nota in cronologia');
      await attach();
      await p.until("__t.text().includes('Tutti gli allegati (1)') && __t.text().includes('allegato-rilettura.pdf')", 'allegato in elenco e contato');
      await pda('BIORARIA');
      await p.until("__t.text().includes('Opzione bioraria')", 'dati PDA aggiornati');
      check(true, 'scheda cliente: dopo nota, allegato e dati PDA si vedono i dati nuovi');
      check(await phone() === '3339998877' && (await card()).client.cellulare === '3331234567', 'scheda cliente: la modifica non salvata in Anagrafica resta, e resta non salvata', await phone());
      // Salvataggi riusciti ma scheda non riletta: si dice solo questo, senza far ripetere
      const stale = 'Le modifiche sono salvate, ma la scheda non si è aggiornata';
      const failing = async (label, act) => {
        await p.goto(`${srv.base}/clienti/${cl.id}`);
        await p.eval(`window.__fail = /^GET .api.clients.${cl.id}$/; true`);
        try {
          await act();
          await p.see(stale);
          check(!(await p.eval("/non registrata|non caricato|non salvat[ao]:/.test(__t.text())")), `${label}: salvata, si dice solo che la scheda non si è aggiornata`);
        } catch (e) { check(false, `${label}: avviso di scheda non aggiornata`, e.message); }
      };
      await failing('nota', () => note('Seconda nota'));
      await failing('allegato', attach);
      await failing('dati PDA', () => pda('MONORARIA'));
      const after = await card();
      check(after.timeline.filter((e) => e.title === 'SECONDA NOTA').length === 1 && after.media.length === 2 && after.supplyPoints[0].opzioneTariffaria === 'MONORARIA', 'scheda non riletta: nota, allegato e dati PDA salvati davvero', `${after.media.length} ${after.supplyPoints[0].opzioneTariffaria}`);
      check(p.errors.length === 0, 'rilettura della scheda: nessun errore JavaScript', p.errors[0]);

      // Allegati eliminati accanto ai dati: la conferma dice a cosa sono collegati
      const add = async (name, category, extra = {}) => {
        const f = new FormData();
        for (const [k, v] of Object.entries({ clientId: cl.id, category, ...extra })) f.append(k, String(v));
        f.append('files', new Blob(['%PDF-1.4 prova'], { type: 'application/pdf' }), name);
        check((await X.call('POST', '/api/media/upload', f)).status === 201, `allegato di prova: ${name}`);
      };
      const signed = (await X.call('POST', '/api/contracts', { clientId: cl.id, supplierName: suppliers[0].name, commodity: 'LUCE', status: 'ATTIVO', signDate: '2026-03-01' })).body.contract;
      const [sp] = after.supplyPoints;
      await add('documento-prova.pdf', 'CI_FRONTE_RETRO');
      await add('bolletta-prova.pdf', 'BOLLETTA_LUCE', { supplyPointId: sp.id });
      await add('firmato-prova.pdf', 'PDA_FIRMATA', { contractId: signed.id });
      for (const [tab, name, link] of [['anagrafica', 'documento-prova.pdf', ''], ['utenze', 'bolletta-prova.pdf', sp.code], ['pratiche', 'firmato-prova.pdf', suppliers[0].name]]) {
        await p.goto(`${srv.base}/clienti/${cl.id}/${tab}`);
        await p.click('button', `Elimina ${name}`);
        await p.until("!!document.querySelector('dialog[open]')", 'conferma aperta');
        const asked = await p.eval("document.querySelector('dialog[open]').textContent");
        check(asked.includes(name) && (link ? asked.includes('È collegato a:') && asked.includes(link) : !asked.includes('È collegato a:')), `${name}: la conferma dice a cosa è collegato`, asked);
        await p.click('button', 'Annulla');
        await p.until("!document.querySelector('dialog[open]')", 'conferma chiusa');
        check((await card()).media.some((m) => m.originalName === name), `${name}: Annulla non elimina`);
        await p.click('button', `Elimina ${name}`);
        await p.until("!!document.querySelector('dialog[open]')", 'conferma aperta di nuovo');
        await p.click('button', 'Elimina');
        await p.see('Allegato eliminato.');
        await p.until(`!__t.text().includes('${name}') && !document.querySelector('[aria-label="Elimina ${name}"]')`, 'allegato fuori dall\'elenco');
        check(!(await card()).media.some((m) => m.originalName === name), `${name}: eliminato dalla scheda`);
      }
      check(p.errors.length === 0, 'allegati eliminati: nessun errore JavaScript', p.errors[0]);
      await X.call('DELETE', `/api/clients/${cl.id}`);
    }),

    group('Primi passi', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'colori', PASSWORD);
      await p.goto(`${srv.base}/primi-passi`);
      await p.see('Preparare Wattly');
      await p.see('A che punto sono gli agenti');
      // L'elenco ufficiale si apre dai primi passi e non si scarica da solo
      await p.goto(`${srv.base}/fornitori?elenco=1`);
      await p.see('Elenco non ancora scaricato');
      check(await p.eval("!!__t.button('Scarica da ARERA') && performance.getEntriesByType('resource').every((r) => new URL(r.name).origin === location.origin)"), 'elenco ufficiale: niente scaricato senza premere il pulsante');
      await p.goto(`${srv.base}/primi-passi`);
      await p.see('A che punto sono gli agenti');
      // A 390 px con almeno un agente i testi sr-only della tabella non devono allargare la pagina (#293)
      await p.size(390, 800, 1, true);
      await p.settled();
      const firstStepsOverflow = await p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
      check(firstStepsOverflow <= 1, 'primi passi a 390 px: tabella agenti non allarga la pagina', `${firstStepsOverflow} px`);
      await p.size(1920, 1080, 1, false);
      // Dall'utente nuovo alla scheda da consegnare
      await p.goto(`${srv.base}/impostazioni/utenti`);
      await p.click('button', 'Nuovo utente');
      await p.fill('Nome utente (per l\'accesso) *', 'nuovoagente');
      await p.fill('Password provvisoria *', 'Provvisoria2027');
      await p.fill('Nome', 'Nuovo');
      await p.fill('Cognome', 'Arrivato');
      await p.click('button', 'Crea utente');
      await p.see('Utente creato: cosa consegnargli');
      check(await p.eval("['nuovoagente', 'Provvisoria2027', 'Primi passi'].every((x) => document.querySelector('main').textContent.includes(x))"), 'primi passi: creato l\'agente si vede cosa consegnargli');
      const arrived = session(srv.base, 'UiTest/1.0');
      await arrived.login('nuovoagente', 'Provvisoria2027', PASSWORD);
      const q = await browser.newPage();
      await q.signIn(srv.base, 'nuovoagente', PASSWORD);
      await q.see('0 di ');
      await q.click('link', 'Completa i miei dati');
      await q.fill('Codice fiscale', 'RSSMRA80A01F205');
      await q.click('button', 'Salva i miei dati');
      await q.see('Codice fiscale non valido');
      await q.fill('Codice fiscale', 'RSSMRA80A01F205X');
      await q.fill('Cellulare', '3331234567');
      await q.fill('Email', 'nuovo@example.com');
      await q.click('button', 'Salva i miei dati');
      await q.see('I tuoi dati sono salvati');
      await q.goto(`${srv.base}/primi-passi`);
      const texts = "[...document.querySelectorAll('main section ol > li')].map((x) => x.textContent)";
      check((await q.eval(texts))[0].includes('Manca: Inquadramento'), 'primi passi: senza inquadramento i propri dati restano da completare', (await q.eval(texts))[0]);
      const figure = await arrived.call('PATCH', '/api/users/me', { agentFigure: 'DIPENDENTE', birthDate: '1980-01-01', birthPlace: 'MILANO', birthProv: 'MI', indirizzoVia: 'VIA ROMA', indirizzoCiv: '1', indirizzoCap: '46100', indirizzoComune: 'MANTOVA', indirizzoProv: 'MN', workMethods: ['VISITA_RICHIESTA', 'UFFICIO'] });
      check(figure.status === 200 && figure.body.missingFields?.length === 0, 'primi passi: profilo completo', JSON.stringify(figure.body.missingFields ?? figure.body));
      await q.goto(`${srv.base}/primi-passi`);
      check(/I miei dati · fatto/.test((await q.eval(texts))[0]) && !(await q.eval("document.querySelector('main').textContent")).includes('Preparare Wattly'), 'primi passi: i propri dati validi chiudono il passo; l\'agente non vede quelli dell\'amministratore', JSON.stringify(await q.eval(texts)));
      // «Nascondi» è salvato sul server: senza la memoria del browser resta
      const guide = "!!document.querySelector('#primi-passi')";
      await q.goto(`${srv.base}/`);
      check(await q.eval(guide), 'primi passi: su un utente nuovo si vedono');
      const steps = "document.querySelectorAll('#primi-passi-elenco li').length";
      const before = await q.eval(steps);
      await q.click('button', before ? 'Chiudi i passi' : 'Mostra i passi');
      await q.until(`(${steps} > 0) !== ${before > 0}`, 'elenco dei passi aperto o chiuso');
      if (before) await q.see('Prossimo:');
      check(true, 'primi passi: in Oggi una riga con il prossimo, da aprire per vederli tutti');
      await q.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await q.size(1920, 1080, 1, false);
      const side = "[...document.querySelectorAll('.app-topbar [role=navigation], main nav, main [role=navigation]')].filter((n) => n.checkVisibility()).map((n) => [...n.querySelectorAll('a')].map((a) => a.innerText.trim()).join())";
      const wideNav = await q.eval(side);
      await q.size(1024, 768, 1, false);
      const tabsNav = await q.eval(side);
      check(wideNav.join(' | ') === 'Profilo,Informazioni' && tabsNav.join() === wideNav.join(), 'impostazioni: le stesse linguette su ogni schermo, solo le pagine permesse', JSON.stringify([wideNav, tabsNav]));
      await q.goto(`${srv.base}/`);
      await q.click('button', 'Nascondi');
      await q.until(`!${guide}`, 'guida nascosta');
      await q.eval('localStorage.clear()');
      await q.goto(`${srv.base}/`);
      check(!(await q.eval(guide)), 'primi passi: nascosti dal server, anche da un altro browser');
      check(p.errors.length === 0 && q.errors.length === 0, 'primi passi: nessun errore JavaScript', p.errors[0] || q.errors[0]);
    }),

    group('Prima password', async () => {
      const dir = tempDataDir('wattly_prima_');
      const fresh = startServer(dir, 3446);
      try {
        await fresh.ready();
        const FITS = 'document.documentElement.scrollWidth <= window.innerWidth';
        const pending = async () => (await session(fresh.base).call('GET', '/api/auth/public-info')).body.setup;
        // Chi arriva da un altro PC, qui attraverso un proxy, o da un nome che non è di questo PC trova solo dove andare
        const far = await browser.newPage();
        await far.cmd('Network.setExtraHTTPHeaders', { headers: { 'X-Forwarded-For': '192.0.2.7' } });
        const places = [];
        for (const [address, w, h] of [[fresh.base, 1920, 1080], [fresh.base, 390, 780], ['http://sito.localhost:3446', 1920, 1080]]) {
          if (address !== fresh.base) await far.cmd('Network.setExtraHTTPHeaders', { headers: {} });
          await far.size(w, h);
          await far.goto(address);
          await far.see('Wattly è ancora da preparare');
          places.push(await far.eval(`${FITS} && !document.querySelector('input') && !__t.button('Accedi') && document.body.innerText.includes('http://localhost:3446')`));
        }
        const asked = await far.eval("fetch('/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'DaFuori2027', confirm: 'DaFuori2027' }) }).then((r) => r.status)");
        check(places.every(Boolean) && asked === 403, 'prima password: da un altro PC, a 1920 e 390 px, e da un sito che punta qui si legge solo dove sceglierla; il server rifiuta', `${places} ${asked}`);
        // Un altro sito aperto nel browser di questo PC: la risposta non si legge, ma la richiesta potrebbe arrivare lo stesso
        await far.goto(srv.base);
        for (const type of ['text/plain', 'application/json']) await far.eval(`fetch('${fresh.base}/api/auth/setup', { method: 'POST', mode: '${type === 'text/plain' ? 'no-cors' : 'cors'}', headers: { 'Content-Type': '${type}' }, body: JSON.stringify({ password: 'DaFuori2027', confirm: 'DaFuori2027' }) }).catch(() => 0).then(() => 0)`);
        check((await pending())?.allowed === true, 'prima password: un altro sito aperto su questo PC non la può scegliere');

        const p = await browser.newPage({ width: 390, height: 780 }), late = await browser.newPage();
        for (const x of [p, late]) {
          await x.goto(fresh.base);
          await x.see('Scegli la password dell\'amministratore');
        }
        check(await p.eval(`${FITS} && __t.field('Nome utente').value === 'admin' && __t.field('Nome utente').readOnly && !__t.button('Accedi')`) && await late.eval(FITS), 'prima password: al posto dell\'accesso, con il nome utente, a 390 e 1280 px');
        const PASS = 'Password (min. 8 caratteri)', AGAIN = 'Ripeti la password';
        await p.fill(PASS, 'corta');
        await p.fill(AGAIN, 'corta');
        await p.click('button', 'Salva ed entra');
        await p.see('La nuova password deve avere almeno 8 caratteri');
        await p.fill(PASS, PASSWORD);
        await p.fill(AGAIN, `${PASSWORD}x`);
        await p.click('button', 'Salva ed entra');
        await p.see('Le due password nuove non coincidono');
        check((await pending())?.allowed === true, 'prima password: ripetizione diversa, non si salva');
        await p.fill(AGAIN, PASSWORD);
        await p.press('Enter');
        await p.see('Preparare Wattly');
        const first = "document.querySelector('main section ol > li')";
        check(await p.eval(`location.pathname === '/primi-passi' && ${FITS} && ${first}.innerText.includes('Primo agente') && !!__t.button('Lavoro da solo') && ${first}.contains(__t.link('Crea l\\'agente'))`), 'prima password: si entra subito, sul primo agente o «Lavoro da solo»', await p.eval(`${first}.innerText`));
        await late.fill(PASS, 'DaFuori2027');
        await late.fill(AGAIN, 'DaFuori2027');
        await late.click('button', 'Salva ed entra');
        await late.see('La password è già stata scelta');
        await late.reload();
        check(await late.eval("!!__t.button('Accedi') && !__t.button('Salva ed entra')"), 'prima password: una seconda finestra non la cambia e poi trova l\'accesso');

        // Il primo agente, senza ancora nessun fornitore
        await p.click('link', 'Crea l\'agente');
        await p.until("!!document.querySelector('dialog[open] #user-form')", 'pannello del nuovo utente già aperto');
        await p.fill('Nome utente (per l\'accesso) *', 'primoagente');
        await p.fill('Nome', 'Primo');
        await p.fill('Cognome', 'Agente');
        await p.click('button', 'Crea utente');
        await p.see('Utente creato: cosa consegnargli');
        const E = session(fresh.base, 'UiTest/1.0');
        await E.login('admin', PASSWORD);
        const made = (await E.call('GET', '/api/users')).body.users.find((u) => u.username === 'primoagente');
        const suppliers = (await E.call('GET', '/api/suppliers')).body.suppliers.length;
        check(made?.role === 'agent' && suppliers === 0 && await p.eval("location.search === ''"), 'primo agente creato senza fornitori', JSON.stringify([made?.role, suppliers]));
        // Chi lavora da solo lo dice anche da Oggi
        await E.call('DELETE', `/api/users/${made.id}`);
        await p.goto(`${fresh.base}/`);
        await p.click('button', 'Lavoro da solo');
        await p.see('Primo agente · fatto');
        check((await E.call('GET', '/api/settings')).body.settings?.worksAlone === true, '«Lavoro da solo» si sceglie anche da Oggi');
        const errors = [p, late, far].flatMap((x) => x.errors).filter((e) => !/40[34]/.test(e));
        check(errors.length === 0, 'prima password: nessun errore JavaScript', errors[0]);
      } finally {
        fresh.stop();
        await removeData(dir);
      }
    }),

    group('Da una base vuota', async () => {
      const dir = tempDataDir('wattly_vuota_');
      const empty = startServer(dir, 3432);
      try {
        await empty.ready();
        const E = await adminSession(empty.base, 'UiTest/1.0');
        const p = await browser.newPage();
        await p.signIn(empty.base, 'admin', PASSWORD);
        // Testi, valori e suggerimenti di ogni pannello aperto: nessuno è di un portale preciso
        const OWN = ['/report-contratti-agenti', '/archivio-contratti', '/piani-provvigionali', '/modulistica', 'Portale mandante'];
        const found = [];
        const look = async (where) => {
          const all = await p.eval("[document.querySelector('main'), ...document.querySelectorAll('dialog[open]')].map((x) => [x.innerText, ...[...x.querySelectorAll('input,textarea,select')].map((e) => `${e.value} ${e.placeholder || ''}`)].join(' ')).join(' ')");
          found.push(...OWN.filter((x) => all.toLowerCase().includes(x.toLowerCase())).map((x) => `${where}: ${x}`));
          if (await p.eval("[...document.querySelectorAll('dialog[open] input')].some((e) => e.value === 'energia')")) found.push(`${where}: energia`);
        };
        const steps = () => p.eval("[...document.querySelectorAll('main nav a, main ol a')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')");
        const closed = () => p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');

        // Pagina per pagina: nessun nome, indirizzo o cartella già scritto nei campi, e la parola «portale» solo in Moduli
        const typed = "[...document.querySelectorAll('main input:not([type=checkbox], [type=radio], [type=hidden], [type=file]), main textarea')].map((e) => e.value.trim()).filter(Boolean)";
        const [values, words] = [{}, []];
        for (const url of [...PAGES, ...PARTS.filter((x) => !x.includes('#'))]) {
          await p.goto(empty.base + url);
          await p.eval("document.querySelectorAll('main button[aria-expanded=false]:not([aria-haspopup])').forEach((b) => b.click()); document.querySelectorAll('details').forEach((d) => { d.open = true; }); true");
          await p.settled();
          const written = await p.eval(typed);
          if (written.length) values[url] = written;
          if (url !== '/impostazioni/moduli') words.push(...(await p.eval(PORTAL_WORDS)).map((x) => `${url}: ${x}`));
        }
        const standard = {
          '/impostazioni/azienda': ['120', '3', '2', '15', 'SCHEDA UNIVERSALE RACCOLTA DATI LUCE & GAS', '1.0', 'Modulo universale di raccolta dati per le forniture di luce e gas.', '465'],
          '/impostazioni/dati': ['14']
        };
        check(isDeepStrictEqual(values, standard), 'base vuota: nei campi solo i testi della scheda PDF e i numeri delle impostazioni', JSON.stringify(values));
        check(words.length === 0, 'base vuota: nessuna pagina nomina un portale', words.join(' | '));
        await p.goto(`${empty.base}/provvigioni/piani#portale`);
        const plans = await p.eval("[...document.querySelectorAll('main h2')].map((x) => x.textContent).join()");
        check(plans === 'Piani scritti a mano', 'Piani senza un modulo con un portale: solo quelli scritti a mano', plans);
        await p.goto(`${empty.base}/`);
        await p.see('0 di 3 fatti');
        const guide = await p.eval("document.querySelector('#primi-passi-elenco').innerText.replace(/\\s+/g, ' ')");
        check(/Primo agente .*Nome dell'azienda .*Fornitori .*Agenzie e mandati · facoltativo.*Modulo dell'agenzia · facoltativo.*Copie di sicurezza · facoltativo/.test(guide) && await p.eval("document.title === 'Wattly' && !document.querySelector('.app-sidebar').innerText.includes('plurimandataria')"), 'base vuota: i passi necessari, poi le copie facoltative; in alto solo «Wattly»', guide);
        await p.goto(`${empty.base}/impostazioni/dati#copie`);
        await p.see('Cartella da scegliere');
        // Dopo le 13, un minuto dopo l'avvio, parte da sola anche quella automatica: si conta solo quella chiesta qui
        const copies = () => { const bk = `${dir}_backup`; return fs.existsSync(bk) ? fs.readdirSync(bk).filter((f) => /^backup_\d{2,3}_/.test(f)).length : 0; };
        const already = copies();
        await p.click('button', 'Esegui copia ora');
        await p.see('Copia completata');
        check(copies() > already, 'base vuota: senza una cartella scelta la pagina lo dice e la copia si fa accanto ai dati');

        await p.goto(`${empty.base}/pratiche/aggiorna-da-file`);
        await p.see('Ancora nessuna agenzia');
        check(await p.eval("!!__t.link('Vai ai mandati') && !document.querySelector('main input[type=file]')"), 'installazione vuota: per gli stati da file si parte dai mandati');
        await p.goto(`${empty.base}/`);
        await p.click('link', 'Fornitori e agenzie');
        await p.see('Nessun fornitore inserito.');
        check(await p.eval('location.pathname') === '/fornitori' && (await steps()).includes('Da inserire'), 'base vuota: Fornitori e agenzie si apre dai fornitori, da inserire', await steps());
        await p.click('button', 'Nuovo fornitore');
        await p.fill('Nome del fornitore', 'DIRETTO PROVA');
        await p.fill('Referente', 'Rita Prova');
        await p.fill('Email', 'rita@example.com');
        await look('nuovo fornitore');
        await p.click('button', 'Salva fornitore');
        await closed();
        await p.see('RITA@EXAMPLE.COM');
        check((await steps()).includes('1 inserito'), 'base vuota: fornitore inserito, passo fatto', await steps());

        await p.goto(`${empty.base}/fornitori/agenzie`);
        await p.click('button', 'Nuova agenzia');
        await p.fill('Ragione sociale dell\'agenzia', 'AGENZIA PROVA');
        await p.fill('Altro fornitore…', 'OFFERTO PROVA');
        await p.click('button', 'Aggiungi');
        await p.until("[...document.querySelectorAll('dialog[open] label')].some((x) => x.textContent.includes('OFFERTO PROVA') && x.querySelector('input').checked)", 'fornitore dell\'agenzia');
        await look('nuova agenzia');
        await p.fill('Sito web', 'www.example.com');
        await p.click('button', 'Salva agenzia');
        await p.see('Sito web non valido');
        check(await p.eval("__t.field('Sito web').getAttribute('aria-invalid') === 'true' && !!document.querySelector('dialog[open]')"), 'agenzia: sito scritto male, errore sul campo');
        await p.fill('Sito web', 'https://crm.example.com/entra');
        await p.click('button', 'Salva agenzia');
        await closed();
        await p.see('1 inserita');
        const site = await p.eval("(() => { const a = __t.link('https://crm.example.com/entra'); return a && [a.getAttribute('href'), a.target, a.rel].join(' '); })()");
        check(site === 'https://crm.example.com/entra _blank noreferrer', 'agenzia: il sito si apre dall\'elenco in una nuova scheda', site);
        // La pagina dell'agenzia: dati, sito e documenti; chi può la modifica da lì. Si elimina solo senza mandati
        const agencyRow = "[...document.querySelectorAll('main tbody tr')].find((r) => r.innerText.includes('AGENZIA PROVA'))";
        check(await p.eval(`/OFFERTO PROVA/.test(${agencyRow}?.innerText) && /nessun mandato|0 mandati/i.test(${agencyRow}.innerText)`), 'agenzie: l\'elenco dice fornitori e mandati di ognuna', await p.eval(`${agencyRow}?.innerText`));
        await p.click('link', 'AGENZIA PROVA');
        await p.until("document.querySelector('h1')?.textContent === 'AGENZIA PROVA'", 'pagina dell\'agenzia');
        await p.click('button', 'Modifica dati');
        await p.fill('Referente', 'SARA PROVA');
        await p.fill('Note', 'Nota dell\'agenzia');
        await p.fill('Sito web', 'https://crm.example.com/nuovo');
        await p.click('button', 'Salva agenzia');
        await closed();
        await p.see('SARA PROVA');
        check(await p.eval("!!__t.link('https://crm.example.com/nuovo') && __t.text().includes(\"NOTA DELL'AGENZIA\") && !!__t.button('Elimina agenzia')"), 'agenzia: dati e sito si modificano dalla sua pagina');
        await E.call('POST', '/api/mandates/agencies', { name: 'AGENZIA DI TROPPO' });
        await p.goto(`${empty.base}/fornitori/agenzie`);
        await p.click('link', 'AGENZIA DI TROPPO');
        await p.click('button', 'Elimina agenzia');
        await p.until("!!document.querySelector('dialog[open]')", 'conferma');
        await p.click('button', 'Elimina');
        await p.until("location.pathname === '/fornitori/agenzie' && !__t.text().includes('Di Troppo')", 'elenco senza l\'agenzia eliminata');
        check((await E.call('GET', '/api/mandates/agencies')).body.agencies.map((a) => a.name).join() === 'AGENZIA PROVA', 'agenzia: eliminata dalla sua pagina, si torna all\'elenco');

        // Gli indirizzi di prima non ci sono più: chi li ha nei preferiti trova una pagina che lo dice, con la strada per Oggi
        const old = [];
        for (const url of ['/mandati/portali', '/mandati', '/affiliazioni', '/da-sanare', '/pratiche/contratti', '/strumenti/importa', '/clienti/1/boh', '/fornitori/regole']) {
          await p.goto(empty.base + url);
          if (!(await p.eval("__t.text().includes('Questo indirizzo non esiste') && __t.link('Vai a Oggi')?.getAttribute('href') === '/' && document.querySelector('h1')?.textContent === 'Pagina non trovata'")) || await p.eval('location.pathname') !== url) old.push(url);
        }
        check(old.length === 0, 'indirizzi di prima o sbagliati: pagina chiara con il collegamento a Oggi', old.join());
        await p.goto(`${empty.base}/impostazioni/moduli`);
        await p.see('Nessun modulo');
        await p.goto(`${empty.base}/fornitori`);
        check(!(await steps()).includes('Portali'), 'base vuota: niente scheda Portali', await steps());
        await p.goto(`${empty.base}/impostazioni/moduli`);
        await look('moduli');

        await p.goto(`${empty.base}/fornitori/mandati`);
        await p.click('button', 'Nuovo mandato');
        await p.click('button', 'Diretto');
        const direct = (await E.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.name === 'DIRETTO PROVA');
        await p.choose('Fornitore', String(direct.id));
        await look('nuovo mandato');
        await p.click('button', 'Salva mandato');
        await closed();
        const made = (await E.call('GET', '/api/mandates')).body.mandates;
        const agency = (await E.call('GET', '/api/mandates/agencies')).body.agencies[0];
        check(made.length === 1 && made[0].kind === 'DIRETTO' && agency.suppliers.map((s) => s.name).join() === 'OFFERTO PROVA', 'base vuota: fornitore diretto, agenzia con i suoi fornitori e mandato registrati dalle pagine', JSON.stringify([made, agency]));
        check(found.length === 0, 'base vuota: nessuna voce di un portale preciso lungo la strada', found.join('; '));

        // Un fornitore aggiunto da un'agenzia si modifica senza perdere ciò che ha
        await E.call('PUT', `/api/suppliers/${direct.id}`, { ...direct, notes: 'Nota da tenere' });
        await p.goto(`${empty.base}/fornitori`);
        const current = (name) => p.until(`document.querySelector('main button[aria-current=true]')?.innerText.includes('${name}')`, `fornitore aperto: ${name}`);
        /** Voci di «Altre azioni» del fornitore aperto. */
        const more = async (name) => {
          await p.click('button', name);
          await current(name);
          await p.click('button', 'Altre azioni');
          await p.until("!!document.querySelector('main [popover]:popover-open button')", 'menu aperto');
          const items = await p.eval("[...document.querySelectorAll('main [popover]:popover-open button')].map((b) => b.textContent.trim()).join('|')");
          await p.press('Escape');
          return items;
        };
        const actions = [await more('OFFERTO PROVA'), await more('DIRETTO PROVA')];
        check(actions.join(' ') === 'Unisci a un altro fornitore|Elimina fornitore Unisci a un altro fornitore', 'fornitori: Elimina solo dove si può', actions.join(' '));
        check(await p.eval("['RITA@EXAMPLE.COM', 'NOTA DA TENERE', 'Documenti', 'Mandato attivo'].every((x) => __t.text().includes(x)) && ['Modifica regole', 'Modifica dati', 'Carica logo', 'Carica'].every((x) => !!__t.button(x))"), 'fornitore, amministratore: recapiti, documenti e regole in una sola pagina, con tutti i comandi');
        await p.click('button', 'Modifica dati');
        await p.fill('Telefono', '3331234567');
        await p.click('button', 'Salva fornitore');
        await closed();
        const kept = (await E.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === direct.id);
        check(kept.telefono?.includes('3331234567') && kept.notes === 'NOTA DA TENERE' && kept.email === 'RITA@EXAMPLE.COM', 'fornitori: una modifica lascia il resto com\'è', JSON.stringify(kept));

        // Il fornitore scelto resta nell'indirizzo: ricaricando e tornando indietro si ritrova
        await p.reload();
        await current('DIRETTO PROVA');
        check(await p.eval("location.pathname + location.search") === '/fornitori?supplier=diretto-prova', 'fornitori: ognuno ha il suo indirizzo', await p.eval('location.href'));
        await p.click('css', 'main a[href^="/pratiche/verifica"]');
        await p.until("location.pathname === '/pratiche/verifica' && !!__t.field('Fornitore')", 'zone servite');
        check(await p.eval("location.search === '?supplier=diretto-prova' && __t.field('Fornitore').selectedOptions[0].textContent === 'DIRETTO PROVA'"), 'dal fornitore alle sue zone servite');
        await p.click('link', 'Leggi le regole del fornitore');
        await current('DIRETTO PROVA');
        await p.goto(`${empty.base}/fornitori?supplier=offerto-prova`);
        await current('OFFERTO PROVA');
        await p.click('button', 'DIRETTO PROVA');
        await current('DIRETTO PROVA');
        await p.click('link', 'Apri i mandati');
        await p.until("location.pathname === '/fornitori/mandati'", 'mandati');
        await p.eval('history.back()');
        await current('DIRETTO PROVA');
        check(await p.eval('location.search') === '?supplier=diretto-prova', 'fornitori: quello scelto si ritrova tornando indietro', await p.eval('location.href'));

        // Un agente aggiunge fornitori e legge tutto, ma non vede pulsanti che non può usare
        await E.call('POST', '/api/users', { profileUnlocked: true, username: 'agente', password: 'AgenteProva2027', fullName: 'AGENTE PROVA' });
        await session(empty.base, 'UiTest/1.0').login('agente', 'AgenteProva2027', PASSWORD);
        const q = await browser.newPage();
        await q.signIn(empty.base, 'agente', PASSWORD);
        await q.goto(`${empty.base}/fornitori?supplier=diretto-prova`);
        const commands = "[...document.querySelectorAll('main button')].map((x) => x.getAttribute('aria-label') || x.innerText.trim()).filter((x) => /^(Nuov|Modifica|Altre|Unisci|Elimina|Carica|Cambia|Prendi|Togli|Loghi)/.test(x)).join('|')";
        check(await q.eval(commands) === 'Nuovo fornitore' && await q.eval("['RITA@EXAMPLE.COM', 'NOTA DA TENERE', 'Documenti', 'Nessun mandato registrato'].every((x) => __t.text().includes(x)) && __t.text().includes('Nessuna regola registrata')"), 'fornitore, agente: legge recapiti, documenti e regole; può solo aggiungerne', await q.eval(commands));
        await q.goto(`${empty.base}/fornitori/agenzie`);
        check(await q.eval(commands) === 'Nuova agenzia', 'agenzie, agente: può solo aggiungerne', await q.eval(commands));
        await q.click('link', 'AGENZIA PROVA');
        await q.see('SARA PROVA');
        check(await q.eval(commands) === '' && await q.eval("!!__t.link('https://crm.example.com/nuovo') && !__t.text().includes(\"Documenti dell'agenzia\")"), 'agenzia di altri, agente: dati e sito da leggere, nessun comando', await q.eval(commands));

        // Sul telefono elenco e fornitore uno alla volta; niente scorre di lato, per tutti e due i ruoli
        for (const [who, page] of [['amministratore', p], ['agente', q]]) {
          await page.size(375, 780, 1, true);
          await page.goto(`${empty.base}/fornitori`);
          const list = await page.eval("[!!__t.field('Filtra fornitore...'), [...document.querySelectorAll('main a[href^=\"/pratiche/verifica\"]')].some((x) => x.offsetParent)].join()");
          await page.click('button', 'OFFERTO PROVA');
          await page.until("!!__t.link('Tutti i fornitori') && !__t.field('Filtra fornitore...')", 'fornitore aperto sul telefono');
          const top = await page.eval("document.querySelector('main a[href^=\"/pratiche/verifica\"]').getBoundingClientRect().top");
          const over = [];
          for (const url of ['/fornitori', '/fornitori?supplier=diretto-prova', '/fornitori/agenzie', `/fornitori/agenzie/a:${agency.id}`]) {
            await page.goto(empty.base + url);
            const extra = await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
            if (extra > 1) over.push(`${url}: ${extra}`);
          }
          await page.goto(`${empty.base}/fornitori?supplier=offerto-prova`);
          await page.click('link', 'Tutti i fornitori');
          await page.until("location.search === '' && !!__t.field('Filtra fornitore...') && ![...document.querySelectorAll('main a[href^=\"/pratiche/verifica\"]')].some((x) => x.offsetParent)", 'ritorno all\'elenco');
          check(list === 'true,false' && top > 40 && top < 400 && over.length === 0, `fornitori a 375 px, ${who}: prima l'elenco, poi il fornitore scelto, e ritorno`, JSON.stringify([list, top, over]));
          await page.size(1920, 1080);
        }

        // Dati diversi dall'elenco ARERA: sul telefono il testo tiene la larghezza e i pulsanti vanno sotto; il numero si legge anche nel tema scuro
        const db = new DatabaseSync(path.join(dir, 'wattly.db'));
        db.exec('PRAGMA busy_timeout = 5000;');
        db.prepare("INSERT INTO supplier_catalog (commodity, vat_number, name, address, site, contacts, source_file, source_date, loaded_at, source, first_seen_at) VALUES ('POWER', '01234567897', 'VENDITORE UFFICIALE S.R.L.', 'Via Prova 1 - Verona', 'https://ufficiale.example.com', '', 'prova.csv', '2026-12-31', '2026-12-31T10:00:00.000Z', 'ARERA', '2026-12-31T10:00:00.000Z')").run();
        db.close();
        const differs = await E.call('POST', '/api/suppliers', { name: 'Diverso Prova', partitaIva: '01234567897', legalName: 'ALTRO NOME SRL', website: 'https://diverso.example.com' });
        await p.size(390, 844, 1, true);
        await p.goto(`${empty.base}/fornitori?fornitore=${differs.body.supplier?.id}`);
        await p.see('Applica da ARERA');
        const card = await p.eval("(() => { const b = __t.button('Applica da ARERA'), row = b.parentElement.parentElement; return [Math.round(row.firstElementChild.getBoundingClientRect().width / row.getBoundingClientRect().width * 100), document.documentElement.scrollWidth - innerWidth <= 1]; })()");
        check(card[0] > 90 && card[1], 'divergenza ARERA a 390 px: testo a tutta larghezza, pulsanti sotto', card.join());
        const faint = [];
        for (const theme of ['light', 'dark', 'contrast']) {
          await p.eval(`document.documentElement.dataset.theme = '${theme}'; true`);
          await p.settled();
          faint.push(...(await p.eval('__t.lowContrast()')).map((x) => `${theme}: ${x}`));
        }
        check(faint.length === 0, 'divergenza ARERA: testi leggibili nei temi chiaro, scuro e alto contrasto', faint.join('; '));

        check(p.errors.length === 0 && q.errors.length === 0, 'da una base vuota: nessun errore JavaScript', p.errors[0] || q.errors[0]);
      } finally {
        empty.stop();
        await removeData(dir);
      }
    }),

    group('Mandati, regole e PDA di una pratica', async () => {
      const dir = tempDataDir('wattly_mandati_');
      const readId = addPortalModule(dir, { name: 'Portale Attivo' });
      const own = startServer(dir, 3433, MODULES_ON);
      try {
        await own.ready();
        const E = await adminSession(own.base, 'UiTest/1.0');
        const p = await browser.newPage();
        await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
        await p.signIn(own.base, 'admin', PASSWORD);
        const closed = () => p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
        const supplier = (await E.call('POST', '/api/suppliers', { name: 'FORNITORE PROVA' })).body.supplier;
        const longName = 'Agenzia dal nome davvero molto lungo per la vendita di energia elettrica e gas naturale nelle province del Nord'.toUpperCase();
        const agencies = [];
        for (const name of [longName, 'Agenzia Breve']) agencies.push((await E.call('POST', '/api/mandates/agencies', { name, supplierIds: [supplier.id] })).body.agency);
        const mandates = [];
        for (const g of agencies) mandates.push((await E.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: g.id })).body.mandate);

        // Fornitore aggiunto da un pannello: l'elenco non si rilegge, ma si vede già scelto e il resto del pannello non si perde
        const picked = "[...document.querySelectorAll('dialog[open] label')].some((x) => x.textContent.includes('AGGIUNTO UNO') && x.querySelector('input')?.checked)";
        await p.goto(`${own.base}/fornitori/agenzie`);
        await p.click('button', 'Nuova agenzia');
        await p.fill('Ragione sociale dell\'agenzia', 'AGENZIA INTERROTTA');
        await p.fill('Altro fornitore…', 'AGGIUNTO UNO');
        await p.eval('window.__fail = /^GET .api.suppliers$/; true');
        await p.click('button', 'Aggiungi');
        await p.until(picked, 'fornitore aggiunto e scelto nell\'agenzia');
        await p.settled();
        check(await p.eval(`${picked} && __t.field('Ragione sociale dell\\'agenzia').value === 'AGENZIA INTERROTTA' && __t.field('Altro fornitore…').value === ''`), 'agenzia: fornitore aggiunto già scelto anche se l\'elenco non si rilegge');
        await p.click('button', 'Salva agenzia');
        await closed();
        const saved = (await E.call('GET', '/api/mandates/agencies')).body.agencies.find((a) => a.name === 'AGENZIA INTERROTTA');
        check(saved?.suppliers.map((s) => s.name).join() === 'AGGIUNTO UNO', 'agenzia: salvata con il fornitore aggiunto', JSON.stringify(saved));
        await p.goto(`${own.base}/fornitori/mandati`);
        await p.click('button', 'Nuovo mandato');
        await p.click('button', 'Diretto');
        await p.fill('Note (provvigioni concordate, referente…)', 'Nota scritta prima');
        await p.click('button', '+ Nuovo');
        await p.fill('Nome del nuovo fornitore', 'AGGIUNTO DUE');
        await p.eval('window.__fail = /^GET .api.suppliers$/; true');
        await p.click('button', 'Aggiungi');
        await p.until("__t.field('Fornitore')?.selectedOptions?.[0].text === 'AGGIUNTO DUE'", 'fornitore aggiunto e scelto nel mandato');
        check(await p.eval("__t.field('Note (provvigioni concordate, referente…)').value === 'Nota scritta prima'"), 'mandato: fornitore aggiunto già scelto, il resto del pannello resta');
        await p.eval('window.__fail = null; true');
        await p.click('button', 'Salva mandato');
        await closed();

        // Due persone cambiano le stesse regole: la seconda lo sa, e la pagina mostra quelle di adesso
        const clash = async (key, url, theirs, seen) => {
          await p.goto(`${own.base}/fornitori?fornitore=${supplier.id}`);
          await p.choose('Regole di', key);
          await p.click('button', 'Modifica regole');
          await p.eval("[...document.querySelectorAll('dialog[open] details')].forEach((d) => { d.open = true; })");
          await p.fill('Età massima del cliente (anni)', '77');
          await E.call('PUT', url, { rules: { maxAgeYears: theirs } });
          await p.click('button', 'Salva regole');
          await p.see('Le tue modifiche non sono state salvate');
          await closed();
          await p.see(seen);
          check(await p.eval(`__t.field('Regole di').value === '${key}' && !__t.text().includes('oltre 77 anni') && !__t.text().includes('Regole salvate')`), `regole ${key || 'generali'}: salvate intanto da un altro, avviso e regole di adesso`);
          // Riscritte sulle regole di adesso si salvano
          await p.click('button', 'Modifica regole');
          await p.eval("[...document.querySelectorAll('dialog[open] details')].forEach((d) => { d.open = true; })");
          await p.fill('Età massima del cliente (anni)', '78');
          await p.click('button', 'Salva regole');
          await p.see('oltre 78 anni');
        };
        await clash('', `/api/suppliers/${supplier.id}`, 64, 'oltre 64 anni');
        await clash(`a:${agencies[1].id}`, `/api/suppliers/${supplier.id}/affiliations/a:${agencies[1].id}`, 65, 'oltre 65 anni');

        // Risposte cambiate in arrivo: con un modello di PDA (quelli veri stanno nei moduli privati)
        const answer = (test, change) => p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          const real = window.fetch;
          window.fetch = async (url, o) => {
            const r = await real(url, o);
            if (!${test}.test(String(url?.url || url))) return r;
            return new Response(JSON.stringify((${change})(await r.json())), { status: r.status, headers: { 'Content-Type': 'application/json' } });
          };
        })()` });
        // PDA aperta da una pratica: la sua fornitura è già scelta, l'affiliazione si legge per intero
        const model = (id, commodities) => ({ id, supplierSlug: supplier.slug, supplierLabel: 'FORNITORE PROVA', label: `Modulo ${id}`, segment: 'privati', commodities, mode: 'overlay', notes: [], sourceFileName: `${id}.pdf`, available: true });
        await answer('/\\/api\\/pda\\/templates$/', `() => (${JSON.stringify({ templates: [model('luce', ['LUCE']), model('gas', ['GAS']), model('dual', ['LUCE', 'GAS'])] })})`);
        await answer('/\\/api\\/pda\\/context\\//', `(x) => ({ ...x, affiliations: ${JSON.stringify({ [supplier.slug]: agencies.map((a) => ({ key: `a:${a.id}`, name: a.name })) })} })`);
        const client = (await E.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'DUE', nome: 'FORNITURE' })).body.client;
        const second = (await E.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ALTRA', nome: 'PERSONA' })).body.client;
        const points = [];
        for (const [commodity, code] of [['LUCE', 'IT001E11112222'], ['LUCE', 'IT001E33334444'], ['GAS', '00881111222233'], ['GAS', '00883333444455']]) points.push((await E.call('POST', '/api/supply-points', { clientId: client.id, commodity, code })).body.supplyPoint.id);
        const contractOf = async (x) => (await E.call('POST', '/api/contracts', { clientId: client.id, supplierId: supplier.id, mandateId: mandates[0].id, status: 'BOZZA', offerName: 'Offerta Prova', ...x })).body.contract.id;
        const power = await contractOf({ commodity: 'LUCE', supplyPointId: points[1] });
        const gas = await contractOf({ commodity: 'GAS', supplyPointId: points[3] });
        const dual = await contractOf({ commodity: 'DUAL', supplyPointId: points[1], mandateId: null });
        const shown = async (contract) => {
          await p.goto(`${own.base}/pratiche/moduli?clientId=${client.id}${contract ? `&pratica=${contract}` : ''}`);
          await p.until("!!document.querySelector('input[name=pda]:checked') && !!__t.field('Fornitura luce')", 'modulo proposto');
          return p.eval("[[...document.querySelectorAll('input[name=pda]')].findIndex((x) => x.checked), __t.field('Fornitura luce').value, __t.field('Fornitura gas').value].join()");
        };
        const proposed = [await shown(), await shown(dual), await shown(gas), await shown(power)];
        check(proposed.join(' ') === `0,auto,auto 2,${points[1]},auto 1,auto,${points[3]} 0,${points[1]},auto`, 'PDA di una pratica: modulo e fornitura sono i suoi', proposed.join(' '));
        await p.until("__t.field('POD')?.value === 'IT001E33334444'", 'POD della pratica');
        await p.choose('Fornitura luce', 'auto');
        await p.until("__t.field('POD')?.value === 'IT001E11112222'", 'fornitura cambiata a mano');
        check(await p.eval("__t.field('Fornitura luce').value === 'auto'"), 'PDA di una pratica: la fornitura si può cambiare');
        for (const width of [390, 1024, 1280, 1440, 1920]) {
          await p.size(width, 800);
          const [whole, wide] = await p.eval(`(() => {
            const line = [...document.querySelectorAll('main p span')].find((x) => x.textContent === ${JSON.stringify(`Della pratica: ${longName}`)});
            return [Boolean(line) && line.scrollWidth <= line.clientWidth + 1, document.documentElement.scrollWidth <= window.innerWidth];
          })()`);
          check(whole && wide, `PDA a ${width} px: l'affiliazione della pratica si legge per intero`, JSON.stringify([whole, wide]));
        }
        // Portatile con un documento affiancato (FilePreview scrive --dock-w): i riquadri si dispongono uno sotto l'altro e nei campi si legge ancora
        await p.size(1366, 768);
        const inPda = `(() => {
          const right = document.querySelector('main').getBoundingClientRect().right;
          const fields = [...document.querySelectorAll('main input:not([type=checkbox], [type=radio]), main select')].filter((e) => e.checkVisibility());
          const bad = fields.map((e) => {
            e.scrollIntoView({ block: 'center' });
            const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.right - 4, r.top + r.height / 2);
            const why = r.width < 300 ? Math.round(r.width) + ' px' : r.right > right || (top !== e && !e.contains(top) && !top?.contains(e)) ? 'coperto' : '';
            return why && (e.labels?.[0]?.textContent || e.getAttribute('aria-label')) + ': ' + why;
          }).filter(Boolean);
          return fields.length < 20 ? ['solo ' + fields.length + ' campi'] : bad;
        })()`;
        await p.eval("document.documentElement.style.setProperty('--dock-w', '628px'); true");
        const tight = await p.eval(inPda);
        await p.eval("document.documentElement.style.removeProperty('--dock-w'); true");
        check(tight.length === 0, 'Compila PDA a 1366 px con un documento affiancato: campi larghi e non coperti', tight.join('; '));
        // Anche questa richiesta dice con quali dati è stata aperta la pagina: dopo un ripristino il cliente può essere un altro
        await p.eval(`(() => { const real = window.fetch; window.fetch = async (url, o) => {
          if (!String(url).includes('/api/pda/fill')) return real(url, o);
          window.__sent = new Headers(o.headers).get('X-Wattly-Data') ?? 'manca';
          return new Response('{"error":"fermata di prova"}', { status: 400 });
        }; })()`);
        await p.click('button', 'Anteprima');
        await p.until("window.__sent || !!document.querySelector('dialog[open]')", 'anteprima chiesta');
        if (!(await p.eval('window.__sent'))) await p.click('button', 'Genera comunque');
        await p.until('window.__sent', 'richiesta del PDF');
        check(await p.eval("window.__sent === '0'"), 'PDA: la richiesta del PDF dice con quali dati è stata aperta la pagina', await p.eval('window.__sent'));

        // Una pratica vecchia di un cliente che ne ha molte: la proposta arriva lo stesso
        for (let i = 0; i < 31; i++) await contractOf({ commodity: 'LUCE' });
        const older = await shown(gas);
        check(older === `1,auto,${points[3]}`, 'PDA di una pratica con più di 30 pratiche dopo: modulo e fornitura sono i suoi', older);

        // Moduli da compilare: PDA e Scheda sono due viste dello stesso indirizzo, con lo stesso cliente e la stessa pratica
        const forms = "document.querySelector('main nav[aria-label=\"Quale modulo compilare\"]')";
        const at = () => p.eval(`[location.search, [...${forms}.querySelectorAll('a')].map((a) => (a.getAttribute('aria-current') ? '*' : '') + a.firstChild.textContent).join('/')].join(' ')`);
        const ask = "!!document.querySelector('dialog[role=alertdialog]')";
        const sheetReady = "!!document.querySelector('main select[aria-label=\"Cliente\"]') && __t.field('Cognome')?.value === 'DUE'";
        const pdaReady = "!!document.querySelector('input[name=pda]:checked') && __t.field('Cognome')?.value === 'DUE'";
        const refuse = async (what) => {
          await p.until(ask, `domanda: ${what}`);
          await p.click('button', 'Annulla');
          await p.until(`!(${ask})`, 'domanda chiusa');
        };
        for (const [width, mobile] of [[1920, false], [375, true]]) {
          await p.size(width, 800, 1, mobile);
          await p.goto(`${own.base}/pratiche/moduli?clientId=${client.id}&pratica=${power}`);
          await p.until(pdaReady, 'PDA dal suo indirizzo');
          const seen = [await at()];
          await p.click('link', 'Scheda raccolta dati');
          await p.until(sheetReady, 'Scheda con lo stesso cliente');
          await p.settled();
          seen.push(await at(), await p.eval("document.querySelector('main select[aria-label=\"Cliente\"]').value"), await p.eval("__t.text().includes('valgono per questo modulo')"));
          await p.goto(`${own.base}/pratiche/moduli?modulo=scheda&clientId=${client.id}&pratica=${power}`);
          await p.until(sheetReady, 'Scheda dal suo indirizzo');
          await p.settled();
          seen.push(await at());
          // Modifiche nella Scheda: cambiando modulo, dalla scelta in alto o con Indietro, si chiede prima
          await p.fill('Nome', 'CAMBIATO');
          await p.click('link', 'PDA precompilate');
          await refuse('dalla Scheda alla PDA');
          await p.eval('history.back(); true');
          await refuse('Indietro dalla Scheda');
          check(await p.eval("__t.field('Nome').value === 'CAMBIATO'"), `Moduli a ${width} px: rinunciando a cambiare le modifiche alla Scheda restano`);
          await p.click('link', 'PDA precompilate');
          await p.click('button', 'Esci senza salvare');
          await p.until(pdaReady, 'PDA con lo stesso cliente');
          await p.settled();
          seen.push(await at());
          check(seen.join(' | ') === [
            `?clientId=${client.id}&pratica=${power} *PDA precompilate/Scheda raccolta dati`, `?modulo=scheda&clientId=${client.id}&pratica=${power} PDA precompilate/*Scheda raccolta dati`, client.id, true,
            `?modulo=scheda&clientId=${client.id}&pratica=${power} PDA precompilate/*Scheda raccolta dati`, `?clientId=${client.id}&pratica=${power} *PDA precompilate/Scheda raccolta dati`
          ].join(' | '), `Moduli a ${width} px: ognuno si apre dal suo indirizzo e passando dall'uno all'altro cliente e pratica restano`, seen.join(' | '));
          // Correzioni scritte nella PDA: cambiando modulo o cliente si chiede prima
          await p.fill('Cellulare', '3330001122');
          await p.click('link', 'Scheda raccolta dati');
          await refuse('dalla PDA alla Scheda');
          await p.fill('Cerca clienti', 'ALTRA');
          await p.click('button', 'ALTRA');
          await refuse('altro cliente nella PDA');
          check(await p.eval(`__t.field('Cellulare').value === '3330001122' && location.search.includes('clientId=${client.id}&')`), `Moduli a ${width} px: rinunciando a cambiare le correzioni della PDA restano`);
          await p.fill('Cerca clienti', 'ALTRA');
          await p.click('button', 'ALTRA');
          await p.click('button', 'Esci senza salvare');
          await p.until("__t.field('Cognome')?.value === 'ALTRA'", 'PDA di un altro cliente');
          // Il cliente cambiato qui resta anche nell'altro modulo, senza la pratica del primo
          await p.click('link', 'Scheda raccolta dati');
          await p.until("!!document.querySelector('main select[aria-label=\"Cliente\"]') && __t.field('Cognome')?.value === 'ALTRA'", 'Scheda di un altro cliente');
          await p.settled();
          const moved = await at();
          // E un cliente scelto nella Scheda si ritrova nella PDA; Indietro torna alla Scheda con lui
          await p.eval(`__t.choose(document.querySelector('main select[aria-label="Cliente"]'), '${client.id}')`);
          await p.until(sheetReady, 'cliente cambiato nella Scheda');
          await p.settled();
          await p.click('link', 'PDA precompilate');
          await p.until(pdaReady, 'PDA del cliente scelto nella Scheda');
          await p.eval('history.back(); true');
          await p.until(sheetReady, 'Indietro: di nuovo la Scheda con il suo cliente');
          check(moved === `?modulo=scheda&clientId=${second.id} PDA precompilate/*Scheda raccolta dati` && await p.eval('location.search') === `?modulo=scheda&clientId=${client.id}`, `Moduli a ${width} px: il cliente cambiato in uno resta nell'altro, anche con Indietro`, moved);
          const wide = await p.eval(`(() => { const r = [...${forms}.querySelectorAll('a')].map((a) => a.getBoundingClientRect()); return [document.documentElement.scrollWidth - innerWidth, ...r.map((x) => x.right - innerWidth)].filter((x) => x > 1).length; })()`);
          check(wide === 0, `Moduli a ${width} px: la scelta sta nello schermo`, wide);
        }

        // Barra dei passi con gli stati più lunghi: si leggono per intero e la pagina non scorre di lato
        for (const m of (await E.call('GET', '/api/mandates')).body.mandates.filter((x) => x.kind === 'AGENZIA')) await E.call('PUT', `/api/mandates/${m.id}`, { status: 'SOSPESO' });
        const inactive = (await E.call('POST', '/api/mandates/agencies', { name: 'AGENZIA CON PORTALE', portalId: readId })).body.agency;
        await E.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: inactive.id });
        for (const a of (await E.call('GET', '/api/mandates/agencies')).body.agencies) await E.call('PUT', `/api/mandates/agencies/${a.id}`, { active: false });
        const bar = "document.querySelector('nav[aria-label=\"Passi da seguire\"]')";
        // Senza indirizzo il portale non si può collegare: il passo da fare è un altro. Senza il modulo quel passo non c'è
        const states = [
          ['(x) => x', 'Non servono: mandato diretto', '1 portale da collegare'],
          ["(x) => ({ ...x, portals: x.portals.map((p) => ({ ...p, baseUrl: 'https://' })) })", 'Da inserire', 'Indirizzo del portale da inserire'],
          ['(x) => ({ ...x, portals: [] })', 'Da inserire', '']
        ];
        for (const [change, agencyStep, status] of states) {
          await answer('/\\/api\\/portal$/', change);
          if (agencyStep === 'Da inserire') for (const m of (await E.call('GET', '/api/mandates')).body.mandates.filter((x) => x.kind === 'DIRETTO')) await E.call('PUT', `/api/mandates/${m.id}`, { status: 'SOSPESO' });
          for (const width of [390, 1024, 1280, 1440, 1920]) {
            await p.size(width, 800);
            await p.goto(`${own.base}/fornitori/mandati`);
            await p.until(`!!${bar}`, 'barra dei passi');
            const [cut, texts, wide] = await p.eval(`(() => {
              const all = [...${bar}.querySelectorAll('li a span span')].filter((x) => !x.className.includes('sr-only'));
              return [all.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent), all.map((x) => x.textContent).join('|'), document.documentElement.scrollWidth <= window.innerWidth];
            })()`);
            check(cut.length === 0 && wide && [agencyStep, status].every((x) => texts.includes(x)) && Boolean(status) === /portale/i.test(texts), `passi di Fornitori e agenzie a ${width} px, ${status || 'senza modulo'}: stati interi, senza scorrere di lato`, JSON.stringify([cut, texts, wide]));
          }
        }
        check(p.errors.length === 0, 'mandati, regole e PDA: nessun errore JavaScript', p.errors[0]);
      } finally {
        own.stop();
        await removeData(dir);
      }
    }),

    group('Moduli accesi e spenti', async () => {
      const dir = tempDataDir('wattly_ui_moduli_');
      const folder = path.join(dir, 'moduli', 'prova');
      fs.mkdirSync(folder, { recursive: true });
      fs.mkdirSync(path.join(dir, 'moduli', 'cartella-vuota'));
      fs.writeFileSync(path.join(folder, 'modulo.json'), JSON.stringify({ id: 'prova', name: 'Modulo Prova', version: '1.2.3', wattly: '1.0.0', description: 'Fatto per la prova.' }));
      fs.writeFileSync(path.join(folder, 'index.js'), "export default { suppliers: [{ slug: 'inventato', name: 'Inventato', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 } }, { slug: 'sparito', name: 'SPARITO PROVA', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'] } }], portal: { adapter: 'finto-prova', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };");
      const start = () => startOrderly(dir, 3443, { WATTLY_NO_PRIVATE: '' });
      let own = start();
      try {
        await own.ready();
        // Uno dei due fornitori del modulo c'era già, scritto a mano: resta di chi l'ha scritto anche a modulo spento
        await (await adminSession(own.base, 'UiTest/1.0')).call('POST', '/api/suppliers', { name: 'Inventato' });
        const p = await browser.newPage();
        await p.signIn(own.base, 'admin', PASSWORD);
        await p.size(390, 800);
        const row = (id) => `(document.querySelector('[data-module="${id}"]')?.innerText || '')`;
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.see('Fatto per la prova.');
        check(await p.eval(`${row('prova')}.includes('versione 1.2.3') && ${row('prova')}.includes('Spento') && ${row('cartella-vuota')}.includes('Manca il file modulo.json') && !document.querySelector('[data-module="cartella-vuota"] button') && document.documentElement.scrollWidth <= window.innerWidth`),
          'moduli a 390 px: elenco con versione, stato e motivo, senza scorrere di lato', await p.eval(`${row('prova')} + ${row('cartella-vuota')}`));
        await p.click('button', 'Accendi Modulo Prova');
        await p.see('può leggere e cambiare tutti i dati di Wattly');
        await p.click('button', 'Annulla');
        check(await p.eval(`!${row('prova')}.includes('prossimo avvio')`), 'moduli: con Annulla resta spento');
        await p.click('button', 'Accendi Modulo Prova');
        await p.click('button', 'Mi fido, accendi');
        await p.until(`${row('prova')}.includes('Si accende al prossimo avvio')`, 'modulo acceso dal prossimo avvio');
        await p.see('Riavvia Wattly per applicare le modifiche');
        // Due portali del suo tipo registrati con una versione di prima: uno a posto, uno senza indirizzo
        const config = { loginPath: '/entra', plansPage: '/piani-miei', documentSections: [], schedule: { enabled: true, hour: 6 } };
        const [full, bare] = [addDataPortal(dir, { name: 'Portale Letto', adapter: 'finto-prova', config }), addDataPortal(dir, { name: 'Portale Vuoto', adapter: 'finto-prova', baseUrl: 'https://' })];
        check(await p.eval("!document.querySelector('[data-portal]')"), 'moduli: finché il modulo è spento i suoi portali non si vedono');
        await own.stop();
        own = start();
        await own.ready();
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.until(`${row('prova')}.includes('Acceso') && ${row('prova')}.includes('Inventato')`, 'modulo acceso, con ciò che porta');
        check(await p.eval("!document.body.innerText.includes('Da riavviare')"), 'moduli: dopo il riavvio niente in sospeso');
        // I suoi portali, con le impostazioni nella scheda
        let M = session(own.base, 'UiTest/1.0');
        await M.login('admin', PASSWORD);
        await M.call('POST', '/api/mandates/agencies', { name: 'AGENZIA PORTALE' });
        const strip = (id) => `(document.querySelector('[data-module="prova"] [data-portal="${id}"]')?.innerText || '')`;
        const portalNow = async (id) => (await M.call('GET', '/api/portal/admin/portals')).body.portals.find((x) => x.id === id);
        const closed = () => p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
        const form = "document.querySelector('#portal-form')";
        const open = async (name) => {
          await p.goto(`${own.base}/impostazioni/moduli`);
          await p.click('button', `Modifica ${name}`);
          await p.until(`!!${form}`, 'pannello del portale');
          await p.eval(`${form}.querySelectorAll('details').forEach((d) => { d.open = true; })`);
        };
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.until(`${strip(full)} && ${strip(bare)}`, 'portali del modulo');
        const cards = [await p.eval(strip(full)), await p.eval(strip(bare))];
        check(cards[0].includes('https://portale.example.com') && cards[0].includes('Si aggiorna ogni giorno dalle 06:00') && cards[0].includes('0 agenti collegati') && !cards[0].includes('Indirizzo da inserire') && cards[1].includes('Indirizzo da inserire') && cards.every((x) => x.includes('Non ancora abbinato')),
          'portali nella scheda del modulo: tutti e due, con indirizzo, orario, accessi e quello da completare', JSON.stringify(cards));
        for (const width of [375, 1920]) {
          await p.size(width, 800);
          check(await p.eval('document.documentElement.scrollWidth <= window.innerWidth'), `portali nella scheda del modulo a ${width} px: la pagina non scorre di lato`);
        }
        await open('Portale Letto');
        const shown = await p.eval("['Pagine report pratiche (separate da virgola)', 'Pagina piani provvigionali', 'Pagina modulistica', 'Sezioni modulistica da scaricare'].map((l) => __t.field(l).value).join('|')");
        check(shown === '|/piani-miei||' && await p.eval(`__t.field('Tutte le sezioni della modulistica').checked && !${form}.querySelector('input[type=radio]')`), 'portale: si vedono solo i valori salvati, il tipo non si sceglie', shown);
        await p.click('button', 'Salva portale');
        await closed();
        const kept = await portalNow(full);
        check(kept.adapter === 'finto-prova' && isDeepStrictEqual(kept.config, config), 'portale: salvato senza toccarlo resta identico', JSON.stringify(kept));
        await open('Portale Letto');
        await p.fill('Pagina piani provvigionali', '');
        await p.fill('Pagine report pratiche (separate da virgola)', '/una, /due');
        await p.click('field', 'Tutte le sezioni della modulistica');
        await p.choose('dalle ore', '9');
        await p.click('field', 'AGENZIA PORTALE');
        await p.click('button', 'Salva portale');
        await closed();
        await p.until(`${strip(full)}.includes('Agenzie: AGENZIA PORTALE') && ${strip(full)}.includes('dalle 09:00')`, 'scheda aggiornata');
        const [changed, other] = [await portalNow(full), await portalNow(bare)];
        check(!('plansPage' in changed.config) && !('documentSections' in changed.config) && changed.config.contractPages.join() === '/una,/due' && changed.config.loginPath === '/entra' && changed.schedule.hour === 9 && other.schedule.hour === 6,
          'portale: un campo vuotato torna al valore del modulo, l\'ora cambia solo qui', JSON.stringify([changed, other]));
        // Senza indirizzo non ci si collega: Accessi ai portali lo dice e porta qui
        const access = "[...document.querySelectorAll('main section')].find((x) => x.querySelector('h2, h3')?.textContent.includes('Portale Vuoto'))";
        await p.goto(`${own.base}/portali/accessi`);
        await p.until(`!!${access}`, 'riquadro del portale senza indirizzo');
        check(await p.eval(`${access}.innerText.includes('ancora da inserire') && !${access}.querySelector('input') && !!${access}.querySelector('a[href="/impostazioni/moduli"]')`), 'accessi: portale senza indirizzo, si dice cosa manca', await p.eval(`${access}.innerText`));
        await open('Portale Vuoto');
        await p.click('button', 'Salva portale');
        await p.see('Indirizzo non valido');
        await p.fill('Indirizzo del portale', 'https://vuoto.example.com');
        await p.click('button', 'Salva portale');
        await closed();
        await p.until(`${strip(bare)}.includes('https://vuoto.example.com')`, 'indirizzo inserito');
        await p.goto(`${own.base}/portali/accessi`);
        await p.until(`!!${access}?.querySelector('input[type=password]')`, 'credenziali da scrivere');
        check(true, 'accessi: con l\'indirizzo si scrivono le credenziali');
        await p.size(390, 800);
        // Voce cambiata a mano e ritorno al valore del modulo
        await p.goto(`${own.base}/fornitori?supplier=inventato`);
        await p.see('Regole dal modulo «Modulo Prova»');
        await p.click('button', 'Modifica regole');
        await p.eval("document.querySelectorAll('#rules-form details').forEach((d) => { d.open = true; }); true");
        await p.fill('Età massima', '66');
        await p.click('button', 'Salva regole');
        await p.see('1 voce cambiata a mano');
        await p.eval("document.querySelector('[data-rules-origin] details').open = true; true");
        check(await p.eval("document.querySelector('[data-rules-origin]').innerText.includes('66') && document.querySelector('[data-rules-origin]').innerText.includes('80') && document.documentElement.scrollWidth <= window.innerWidth"), 'regole: la voce a mano si vede accanto al valore del modulo');
        await p.click('button', 'Usa il valore del modulo: Età massima');
        await p.until("!!document.querySelector('dialog[open]')", 'conferma del ritorno al modulo');
        await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Usa il valore del modulo').click()");
        await p.until("!document.querySelector('[data-rules-origin]')?.innerText.includes('66') && !document.body.innerText.includes('1 voce cambiata a mano')", 'voce tornata al valore del modulo');
        const listed = "[...document.querySelectorAll('main button')].some((b) => b.textContent.includes('SPARITO PROVA'))";
        check(await p.eval(listed), 'regole: ci sono i fornitori del modulo');
        // Spento: le regole di un fornitore scritto a mano restano, segnate; quello del modulo sparisce
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.click('button', 'Spegni Modulo Prova');
        await p.click('button', 'Spegni');
        await p.until(`${row('prova')}.includes('Si spegne al prossimo avvio')`, 'modulo spento dal prossimo avvio');
        await own.stop();
        own = start();
        await own.ready();
        await p.goto(`${own.base}/fornitori?supplier=inventato`);
        await p.see('ora spento: restano in vigore');
        await p.goto(`${own.base}/fornitori`);
        await p.see('Modulo spento');
        check(!(await p.eval(listed)), 'regole: spento il modulo, il suo fornitore non si vede');
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.until(`${row('prova')}.includes('Spento')`, 'modulo spento');
        M = session(own.base, 'UiTest/1.0');
        await M.login('admin', PASSWORD);
        const stored = new DatabaseSync(path.join(dir, 'wattly.db'), { readOnly: true });
        const { config_json: saved } = stored.prepare('SELECT config_json FROM portals WHERE id = ?').get(full);
        stored.close();
        check(await p.eval("!document.querySelector('[data-portal]')") && !(await portalNow(full)) && JSON.parse(saved).contractPages.length === 2, 'moduli: spento il modulo, i suoi portali non si vedono e restano');
        // Riacceso, ma la versione nuova non ha più quel fornitore: non è «spento»
        fs.writeFileSync(path.join(folder, 'index.js'), 'export default {};');
        await p.goto(`${own.base}/impostazioni/moduli`);
        await p.click('button', 'Accendi Modulo Prova');
        await p.click('button', 'Mi fido, accendi');
        await p.until(`${row('prova')}.includes('Si accende al prossimo avvio')`, 'modulo riacceso dal prossimo avvio');
        await own.stop();
        own = start();
        await own.ready();
        await p.goto(`${own.base}/fornitori?supplier=inventato`);
        await p.see('non ha più questo fornitore');
        await p.goto(`${own.base}/fornitori`);
        await p.see('Non più nel suo modulo');
        check(await p.eval("!document.body.innerText.includes('Modulo spento')"), 'regole: fornitore tolto dal modulo, scritto diverso da modulo spento');
        check(p.errors.length === 0, 'moduli: nessun errore JavaScript', p.errors[0]);
      } finally {
        await own.stop();
        await removeData(dir);
      }
    }),

    group('Loghi dal sito', async () => {
      const image = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h4v4H0z"/></svg>').toString('base64')}`;
      const slug = suppliers[1].slug;
      check((await A.call('PUT', `/api/suppliers/logo/${slug}`, { image, site: 'https://www.example.com' })).status === 200, 'logo dal sito salvato');
      const l = (await A.call('GET', '/api/suppliers/logos')).body.logos.find((x) => x.slug === slug);
      check(l?.origin === 'SITO' && l.source === 'https://www.example.com', 'logo: origine e sito ricordati', JSON.stringify(l));
      check((await A.call('PUT', '/api/suppliers/logo/mai-visto', { image })).status === 404, 'logo: fornitore sconosciuto rifiutato');
      check((await A.call('POST', '/api/suppliers/logo-from-site', { site: 'http://127.0.0.1:3431' })).status === 400, 'logo: la rete interna non si legge');
      const p = await browser.newPage();
      await p.signIn(srv.base, 'colori', PASSWORD);
      await p.goto(`${srv.base}/fornitori?supplier=${slug}`);
      await p.click('button', 'Prendi dal sito');
      await p.until("document.querySelector('dialog[open]')?.textContent.includes('Sito ufficiale')", 'pannello del sito');
      check(p.errors.length === 0, 'loghi dal sito: nessun errore JavaScript', p.errors[0]);
      await A.call('DELETE', `/api/suppliers/logo/${slug}`);
    }),

    group('Aspetto e menu a icone', async () => {
      const own = session(srv.base, 'UiTest/1.0');
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'icone', password: 'AgenteProva2027', fullName: 'ICONE PROVA', roleId: await roleId(A, 'admin') });
      await own.login('icone', 'AgenteProva2027', PASSWORD);
      const p = await browser.newPage({ width: 1920, height: 1080 });
      await p.signIn(srv.base, 'icone', PASSWORD);
      const root = 'document.documentElement.dataset';
      const pick = (text) => p.eval(`[...document.querySelectorAll('main section:first-of-type button')].find((b) => (b.getAttribute('aria-label') || b.textContent.trim()) === '${text}').click()`);
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await p.until("!!__t.button('Ripristina aspetto')", 'comandi di aspetto in Preferenze');
      const reset = "[...document.querySelectorAll('main button')].find((b) => b.textContent.includes('Ripristina aspetto'))";
      check(await p.eval(`${reset}.disabled`), 'aspetto: niente da ripristinare in partenza');
      await pick('Scuro'); await pick('Viola'); await pick('Grande'); await pick('Compatta');
      await p.until(`${root}.theme === 'dark' && ${root}.accent === 'violet' && ${root}.text === 'lg' && ${root}.density === 'compact'`, 'aspetto applicato subito');
      let saved = {};
      for (let i = 0; i < 20 && saved['ui.density'] !== 'compact'; i++) { await new Promise((ok) => setTimeout(ok, 200)); saved = (await own.call('GET', '/api/preferences')).body.preferences; }
      check(saved['ui.theme'] === 'dark' && saved['ui.accent'] === 'violet' && saved['ui.density'] === 'compact', 'aspetto: scelte salvate per l\'utente', JSON.stringify(saved));
      await pick('Ripristina aspetto');
      await p.until(`${root}.theme === 'light' && ${root}.accent === 'sky' && ${root}.text === 'md' && ${root}.density === 'normal'`, 'aspetto di partenza');
      check(true, 'aspetto: colori e disposizione cambiano subito e si ripristinano');
      // Scelte salvate di opzioni che non ci sono più: si apre con le più vicine, già alla prima pittura
      check(await p.eval("!['Carta', 'Grafite', 'OLED', 'Fucsia', 'Spigoli', 'Carattere', 'Barra laterale'].some((t) => document.querySelector('main section:first-of-type').innerText.includes(t))"), 'aspetto: opzioni tolte non più offerte');
      const old = { 'ui.theme': 'oled', 'ui.accent': 'fuchsia', 'ui.font': 'serif', 'ui.sidebar': 'dark', 'ui.corners': 'sharp' };
      for (const [key, value] of Object.entries(old)) await own.call('PUT', `/api/preferences/${key}`, { value });
      await p.eval("localStorage.setItem('ui.boot', JSON.stringify({ 'data-theme': 'dark', 'data-variant': 'oled', 'data-accent': 'fuchsia', 'data-font': 'serif', 'data-sidebar': 'dark', 'data-corners': 'sharp' }))");
      // Quando compare <body> ha girato solo theme-boot.js: è quello che si vede alla prima pittura
      const { identifier } = await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: "new MutationObserver((_, o) => { if (document.body) { window.__firstLook = { ...document.documentElement.dataset }; o.disconnect(); } }).observe(document, { childList: true, subtree: true });" });
      await p.reload();
      await p.until(`${root}.theme === 'dark' && ${root}.accent === 'violet' && !!__t.button('Ripristina aspetto')`, 'scelte di prima applicate');
      const first = await p.eval('window.__firstLook');
      check(first?.theme === 'dark' && first.accent === 'violet' && !first.variant && !first.font && !first.sidebar && !first.corners, 'scelte di prima: giuste già alla prima pittura', JSON.stringify(first));
      const now = await p.eval(`({ ...${root}, fontFamily: getComputedStyle(document.body).fontFamily, pressed: [...document.querySelectorAll('main section:first-of-type button[aria-pressed=true]')].map((b) => b.textContent.trim()) })`);
      check(now.theme === 'dark' && now.accent === 'violet' && !now.font && !now.sidebar && !now.fontFamily.includes('Georgia') && ['Scuro', 'Viola'].every((t) => now.pressed.includes(t)), 'scelte di prima: scuro, viola e carattere di partenza', JSON.stringify(now));
      await p.cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      await pick('Ripristina aspetto');
      await p.until(`${root}.theme === 'light' && ${root}.accent === 'sky' && ${reset}.disabled`, 'scelte di prima ripristinate');
      let left = old;
      for (let i = 0; i < 20 && Object.keys(old).some((k) => k in left); i++) { await new Promise((ok) => setTimeout(ok, 200)); left = (await own.call('GET', '/api/preferences')).body.preferences; }
      check(!Object.keys(old).some((k) => k in left), '«Ripristina aspetto» toglie anche le scelte di prima', JSON.stringify(left));
      // Da sole le chiavi delle opzioni tolte non fanno sembrare l'aspetto modificato
      await own.call('PUT', '/api/preferences/ui.font', { value: 'serif' });
      await p.reload();
      await p.until(`!!__t.button('Ripristina aspetto')`, 'preferenze ricaricate');
      await p.settled();
      check(await p.eval(`${reset}.disabled`), 'aspetto: una chiave di prima non conta come modifica');
      await own.call('DELETE', '/api/preferences/ui.font');
      check(p.errors.length === 0, 'scelte di prima: nessun errore JavaScript', p.errors[0]);
      await p.goto(srv.base);

      const width = "document.querySelector('.app-sidebar').offsetWidth";
      const before = await p.eval(width);
      await p.click('button', 'Riduci il menu a icone');
      await p.until(`${width} < 80`, 'menu ridotto');
      check(before > 200, 'menu a icone: più stretto', String(before));
      const icons = await p.eval("[...document.querySelectorAll('.app-sidebar nav a')].map((a) => { const b = a.getBoundingClientRect(); return { name: a.title, l: b.left, r: b.right, t: b.top, b: b.bottom, h: innerHeight }; })");
      check(icons.length >= 7 && icons.every((b) => b.name && b.l >= 0 && b.r <= 80 && b.t >= 0 && b.b <= b.h), 'menu a icone: ogni voce con il nome al passaggio, dentro lo schermo', JSON.stringify(icons));
      await p.click('link', 'Impostazioni');
      await p.until("location.pathname === '/impostazioni/profilo' && !document.querySelector('[popover]:popover-open')", 'pagina aperta dal menu a icone');
      await p.settled();
      check(await p.eval("document.querySelector('.app-sidebar nav [aria-current=page]')?.title === 'Impostazioni'"), 'menu a icone: sezione corrente segnata');
      await contrast(p, ['/', '/impostazioni/profilo#preferenze'], 'menu a icone');
      check(await p.eval(`${width} < 80`), 'menu a icone: resta dopo il ricaricamento');
      await p.click('button', 'Allarga il menu');
      await p.until(`${width} > 200`, 'menu intero');
      check(p.errors.length === 0, 'aspetto e menu: nessun errore JavaScript', p.errors[0]);
    }),

    group('Pagina iniziale', async () => {
      // Scelta su un altro PC: vale già al primo accesso da un browser senza copia delle preferenze
      const own = session(srv.base, 'UiTest/1.0');
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'avvio', password: 'AgenteProva2027', fullName: 'AVVIO PROVA', roleId: await roleId(A, 'admin') });
      await own.login('avvio', 'AgenteProva2027', PASSWORD);
      await own.call('PUT', '/api/preferences/ui.startPage', { value: '/pratiche' });
      const p = await browser.newPage();
      await p.signIn(srv.base, 'avvio', PASSWORD);
      await p.until("location.pathname === '/pratiche'", 'pagina iniziale scelta');
      check(true, 'pagina iniziale: vale anche al primo accesso da un altro browser');
      // Una pagina che non c'è più, o che il ruolo non fa vedere: si apre Oggi, senza un errore
      const agent = session(srv.base, 'UiTest/1.0');
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'avvioagente', password: 'AgenteProva2027', fullName: 'AVVIO AGENTE' });
      await agent.login('avvioagente', 'AgenteProva2027', PASSWORD);
      const starts = [];
      for (const value of ['/impostazioni/azienda', '/pratiche/contratti']) {
        await agent.call('PUT', '/api/preferences/ui.startPage', { value });
        const q = await browser.newPage();
        await q.signIn(srv.base, 'avvioagente', PASSWORD);
        await q.settled();
        starts.push(await q.eval("location.pathname + ' ' + document.querySelector('h1')?.textContent"));
      }
      check(starts.every((x) => x === '/ Oggi'), 'pagina iniziale non più visibile: si apre Oggi', starts.join());
      // Pratica creata dalla lettura di una bolletta vecchia: il tipo di operazione ha un nome, non il codice
      const old = (await A.call('POST', '/api/contracts', { clientId: clients[0].id, supplierName: 'Storico Prova', commodity: 'LUCE', operationType: 'STORICO_BOLLETTA', status: 'CHIUSO' })).body.contract;
      await p.goto(`${srv.base}/clienti/${clients[0].id}/pratiche`);
      check(await p.eval("__t.text().includes('Storico da bolletta') && !__t.text().includes('STORICO_BOLLETTA')"), 'operazione «Storico da bolletta»: nome leggibile');
      await A.call('DELETE', `/api/contracts/${old.id}`);
      check(p.errors.length === 0, 'pagina iniziale: nessun errore JavaScript', p.errors[0]);
    }),

    group('Caricamenti non riusciti', async () => {
      // Le richieste indicate in __fail non riescono: la pagina lo dice e «Riprova» la riporta a posto
      const p = await browser.newPage();
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch; window.__fail = /\\/api\\/(modulistica|clients)(\\?|$)/;
        window.fetch = (url, o) => (window.__fail?.test(String(url?.url || url))
          ? Promise.resolve(new Response('{"error":"Errore di prova"}', { status: 500, headers: { 'Content-Type': 'application/json' } }))
          : real(url, o));
      })()` });
      await p.signIn(srv.base, 'admin', PASSWORD);
      const failed = (text) => `[...document.querySelectorAll('main [role=alert]')].some((e) => e.textContent.includes('${text}') && e.textContent.includes('Errore di prova'))`;
      const noAlert = "!document.querySelector('main [role=alert]')";
      await p.goto(`${srv.base}/offerte`);
      await p.until(failed('Dati non caricati'), 'errore in Modulistica');
      await p.eval('window.__fail = null');
      await p.click('button', 'Riprova');
      await p.until(`${noAlert} && !!document.querySelector('main table')`, 'Modulistica caricata con Riprova');
      check(true, 'modulistica: errore di caricamento visibile, Riprova carica i documenti');
      // Eliminando un documento l'elenco si ricarica con i filtri scelti adesso, non con quelli dell'apertura
      const doc = new FormData();
      for (const [k, v] of Object.entries({ supplierSlug: 'generale', supplierLabel: 'Generale', category: 'CTE' })) doc.append(k, v);
      doc.append('file', new Blob(['prova']), 'da-eliminare.csv');
      const up = await A.call('POST', '/api/modulistica/upload', doc);
      check(up.status < 300, 'modulistica: documento di prova caricato', JSON.stringify(up.body));
      await p.choose('Categoria', 'CTE');
      await p.see('da-eliminare.csv');
      await p.eval("(() => { const f = window.fetch; window.__lists = []; window.fetch = (u, o) => { if (/modulistica\\?/.test(String(u))) window.__lists.push(String(u)); return f(u, o); }; })()");
      await p.click('button', 'Elimina da-eliminare.csv');
      await p.click('button', 'Conferma');
      await p.until('window.__lists.length > 0', 'elenco ricaricato dopo l\'eliminazione');
      const asked = await p.eval('window.__lists.at(-1)');
      check(asked.includes('category=CTE'), 'modulistica: dopo un\'eliminazione restano i filtri scelti', asked);
      // Documento locale: miniatura e nome aprono l'anteprima nella pagina
      const cte = new FormData();
      for (const [k, v] of Object.entries({ supplierSlug: 'generale', supplierLabel: 'Generale', category: 'CTE' })) cte.append(k, v);
      cte.append('file', new Blob([await fakeBillPdf({ name: 'CTE PROVA' })]), 'Offerta di prova è.pdf');
      await A.call('POST', '/api/modulistica/upload', cte);
      // Si cerca mentre si scrive, senza pulsante
      await p.fill('Cerca nei documenti', 'Offerta di prova');
      await p.until("document.querySelector('main tbody img')?.naturalWidth > 100", 'miniatura disegnata', 30000);
      await p.click('button', 'Apri Offerta di prova');
      const shown = await p.eval("fetch(document.querySelector('dialog [data-pdf-src]').getAttribute('data-pdf-src')).then((r) => r.status + ' ' + r.headers.get('content-type') + ' ' + r.headers.get('content-disposition').split(';')[0])");
      check(shown === '200 application/pdf inline', 'modulistica: miniatura e anteprima dalla copia locale', shown);
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'anteprima chiusa');
      await p.choose('Categoria', '');
      await p.eval('window.__fail = /modulistica/');
      await p.fill('Cerca nei documenti', 'Offerta');
      await p.until(failed('Dati non caricati'), 'errore nella ricerca');
      check(await p.eval("!document.querySelector('main table')"), 'modulistica: ricerca non riuscita, niente risultati di prima');
      await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda`);
      await p.until(failed('Elenco clienti non caricato'), 'errore nella scheda raccolta dati');
      await p.eval('window.__fail = null');
      await p.click('button', 'Riprova');
      await p.until(`${noAlert} && document.querySelectorAll('main select[aria-label="Cliente"] option').length > 1`, 'elenco clienti caricato con Riprova');
      check(true, 'scheda raccolta dati: errore dell\'elenco clienti visibile, Riprova lo carica');
      check(p.errors.length === 0, 'caricamenti non riusciti: nessun errore JavaScript', p.errors[0]);
    }),

    group('Barra e portali', async () => {
      // Due portali con l'accesso di un utente solo: uno riuscito, uno no
      const own = session(srv.base, 'UiTest/1.0');
      await A.call('POST', '/api/users', { profileUnlocked: true, username: 'portali', password: 'AgenteProva2027', fullName: 'PORTALI PROVA', roleId: await roleId(A, 'admin') });
      await own.login('portali', 'AgenteProva2027', PASSWORD);
      const me = (await own.call('GET', '/api/auth/me')).body.user.id;
      const add = (name, hour) => addDataPortal(DATA, { name, config: { schedule: { enabled: true, hour } } });
      const [alfa, beta, gamma] = [add('Portale Alfa', 6), add('Portale Beta', 21), add('Portale Gamma', 6)];
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      const link = db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, last_sync_at, last_sync_status, last_error, created_at, updated_at) VALUES (?, ?, 'prova', 'x', 1, ?, ?, ?, ?, ?)");
      const now = new Date().toISOString();
      link.run(me, alfa, now, 'ok', null, now, now);
      link.run(me, beta, now, 'error', 'Portale non raggiungibile', now, now);
      // Arrivato da un altro utente: senza nome utente e password
      link.run(me, gamma, now, 'ok', null, now, now);
      db.prepare("UPDATE portal_accounts SET username = '', secret_enc = NULL, auto_sync = 0 WHERE portal_id = ?").run(gamma);
      db.close();
      const p = await browser.newPage();
      // Le richieste di aggiornamento si annotano soltanto
      await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch; window.__syncs = [];
        window.fetch = async (url, o) => {
          const u = String(url?.url || url);
          if (/\\/api\\/portal\\/\\d+\\/sync$/.test(u)) { window.__syncs.push(u.match(/portal\\/(\\d+)/)[1]); window.__forced = JSON.parse(o.body).forceDocuments; return new Response('{"job":null}', { status: 202, headers: { 'Content-Type': 'application/json' } }); }
          return real(url, o);
        };
      })()` });
      await p.signIn(srv.base, 'portali', PASSWORD);
      check(await p.eval("!document.querySelector('.app-topbar').textContent.includes('Portale') && !!document.querySelector('.app-topbar [aria-keyshortcuts]') && !document.querySelector('.app-sidebar select')"), 'barra: ricerca al posto del portale, lingua fuori dal menu laterale');
      const today = (await own.call('GET', '/api/dashboard/today')).body;
      const lines = (today.contactCount ? 1 : 0) + (today.koCount ? 1 : 0) + (today.waitingCount ? 1 : 0) + 1;
      await p.click('button', `Avvisi: ${lines}`);
      await p.until("document.querySelector('.app-topbar [popover]:popover-open')?.textContent.includes('Portale Beta')", 'avvisi aperti');
      const alerts = await p.eval("document.querySelector('.app-topbar [popover]:popover-open').textContent");
      check(alerts.includes(String(today.koCount)) && alerts.includes('Ultimo aggiornamento non riuscito') && !alerts.includes('Portale Alfa'), 'avvisi: numeri di Oggi e solo il portale non riuscito', alerts);
      await p.press('Escape');
      await p.until("!document.querySelector('.app-topbar [popover]:popover-open')", 'avvisi chiusi con Esc');
      await p.click('button', 'Avvisi');
      await p.eval("[...document.querySelectorAll('.app-topbar [popover]:popover-open a')].find((a) => a.textContent.includes('Portale Beta')).click()");
      await p.until("location.pathname === '/portali/accessi' && !document.querySelector('[popover]:popover-open')", 'pagina degli accessi dagli avvisi');
      // L'indirizzo cambia prima che la pagina sia disegnata
      await p.until(`[${alfa}, ${beta}].every((id) => document.querySelector('[data-portal="' + id + '"]'))`, 'riquadri dei portali');
      const strip = (id) => p.eval(`document.querySelector('[data-portal="${id}"]')?.innerText.replace(/\\s+/g, ' ')`);
      const [a, b] = [await strip(alfa), await strip(beta)];
      check(a?.includes('Aggiornato') && b?.includes('Aggiornamento non riuscito') && [a, b].every((t) => t.includes('Prossimo automatico:') && t.includes('Aggiorna ora')), 'accessi: stato, prossimo giro e pulsante per ogni portale', `${a} | ${b}`);
      await p.click('button', 'Aggiorna ora Portale Beta');
      await p.until('window.__syncs.length > 0', 'aggiornamento richiesto');
      check(await p.eval('window.__syncs.join()') === String(beta) && await p.eval('window.__forced') === true, 'accessi: il pulsante aggiorna solo il suo portale, documenti compresi');
      const card = `document.querySelector('[data-portal="${gamma}"]').closest('section')`;
      const given = await p.eval(`${card}.innerText.replace(/\\s+/g, ' ')`);
      check(/Utente portale: da inserire Password: da inserire/.test(given) && !given.includes('Collegato'), 'accessi: collegamento arrivato da un altro utente, credenziali da inserire', given);
      await p.click('button', 'Aggiorna ora Portale Gamma');
      await p.until("document.querySelector('main input[autocomplete=\"off\"]:not([type=password])')?.value === ''", 'credenziali da scrivere');
      check(await p.eval('window.__syncs.join()') === String(beta), 'accessi: senza nome utente «Aggiorna ora» chiede le credenziali e non parte');
      // Aspetto e Segnala problema non sono più nella barra, e la prima riga resta alta 3,5rem
      for (const [w, h, phone] of [[1280, 800, false], [1920, 1080, false], [390, 780, true]]) {
        await p.size(w, h, 1, phone);
        const bar = await p.eval(`(() => {
          const row = document.querySelector('.app-topbar > div:first-child');
          const names = [...row.querySelectorAll('button')].filter((e) => e.checkVisibility() && !e.closest('[popover]')).map((e) => e.getAttribute('aria-label') || e.textContent.trim());
          return { names, height: row.getBoundingClientRect().height, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
        })()`);
        check(!bar.names.some((n) => /Aspetto|Segnala|Screenshot/.test(n)) && Math.abs(bar.height - 3.5 * bar.rem) < 0.5, `barra a ${w} px: senza Aspetto e Segnala problema, altezza invariata`, JSON.stringify(bar));
      }
      await p.size(1280, 900, 1, false);
      // Nuovo cliente dalla barra, anche stando già in Clienti
      await p.goto(`${srv.base}/clienti`);
      await p.click('button', 'Nuovo');
      await p.click('link', 'Cliente');
      await p.until("!!document.querySelector('dialog[open]')", 'cliente nuovo dalla barra');
      check(true, 'barra: Nuovo cliente');
      await p.press('Escape');
      // Telefono stretto: tutto nella barra e menu dentro lo schermo
      await p.size(375, 700, 1, true);
      await p.goto(srv.base);
      const fits = [];
      for (const menu of ['Nuovo', 'Avvisi', 'Utente: PORTALI PROVA']) {
        await p.click('button', menu);
        await p.until(`document.querySelector('.app-topbar [popover]:popover-open')?.getAttribute('aria-label').startsWith(${JSON.stringify(menu)})`, `menu ${menu} su telefono`);
        fits.push(await p.eval("(() => { const r = document.querySelector('.app-topbar [popover]:popover-open').getBoundingClientRect(); return { left: r.left, right: r.right, wide: document.documentElement.scrollWidth, bar: Math.max(...[...document.querySelectorAll('.app-topbar > *, .app-topbar > div > button')].map((e) => e.getBoundingClientRect().right)) }; })()"));
        await p.press('Escape');
      }
      check(fits.every((f) => f.left >= 0 && f.right <= 375 && f.wide <= 375 && f.bar <= 375), 'telefono da 375 px: barra e menu nello schermo', JSON.stringify(fits));
      // Tablet: si accorcia solo il testo della ricerca, i pulsanti restano tutti nello schermo
      const bars = [];
      for (const width of [768, 800, 900, 1023, 1024]) {
        await p.size(width, 1024, 1, false);
        bars.push(await p.eval(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const seen = [...document.querySelectorAll('.app-topbar > div:first-child button')].filter((e) => e.checkVisibility() && !e.closest('[popover]')).map((e) => e.getBoundingClientRect());
          done({ width: ${width}, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, n: seen.length, right: Math.round(Math.max(...seen.map((r) => r.right))), search: Math.round(seen[0].width) });
        })))`));
      }
      check(bars.every((b) => b.over <= 0 && b.right <= b.width && b.n === bars[0].n && b.n >= 5 && b.search >= 120), 'barra da 768 a 1024 px: ricerca e pulsanti nello schermo', JSON.stringify(bars));
      check(p.errors.length === 0, 'barra e portali: nessun errore JavaScript', p.errors[0]);
    }),

    // Su una sua installazione: ruoli e impostazioni cambiano senza toccare gli altri gruppi
    group('Impostazioni a riquadri', async () => {
      const dir = tempDataDir('wattly_riquadri_');
      const own = startServer(dir, 3454);
      try {
        await own.ready();
        const O = await adminSession(own.base, 'UiTest/1.0');
        const ALL = {
          profilo: ['account', 'preferenze'], azienda: ['organizzazione', 'modelli', 'avvisi'], utenti: ['elenco', 'ruoli', 'passaggio'],
          dati: ['copie', 'registro'], moduli: [], informazioni: ['crediti', 'riferimenti']
        };
        const EVERYONE = ['profilo#account', 'profilo#preferenze', 'informazioni#crediti', 'informazioni#riferimenti'];
        const everything = Object.entries(ALL).flatMap(([page, names]) => names.map((name) => `${page}#${name}`));
        const only = (permission) => ({ permission, sees: [] });
        const roles = {
          capo: { slug: 'admin', sees: everything, modules: true }, agente: { slug: 'agent', sees: [] }, ufficio: { slug: 'backoffice', sees: ['utenti#passaggio'] },
          impostazioni: { ...only('settings.manage'), sees: ['azienda#organizzazione', 'azienda#modelli', 'azienda#avvisi'], modules: true },
          utenti: { ...only('users.manage'), sees: ['utenti#elenco', 'utenti#ruoli'] }, passaggi: { ...only('clients.assign'), sees: ['utenti#passaggio'] },
          copie: { ...only('backup.manage'), sees: ['dati#copie'] }, registro: { ...only('audit.view'), sees: ['dati#registro'] }
        };
        for (const [username, { slug, permission }] of Object.entries(roles)) {
          const id = slug ? await roleId(O, slug) : (await O.call('POST', '/api/roles', { name: `Solo ${username}`, permissions: [permission] })).body.role.id;
          await O.call('POST', '/api/users', { profileUnlocked: true, username, password: 'AgenteProva2027', fullName: `Prova ${username}`, roleId: id });
          await session(own.base, 'UiTest/1.0').login(username, 'AgenteProva2027', PASSWORD);
        }

        const shown = "[...document.querySelectorAll('main section[id] > h2 > button')].map((b) => b.closest('section').id + (b.getAttribute('aria-expanded') === 'true' ? '+' : '')).join()";
        const inView = (id) => `(() => { const top = document.getElementById('${id}').getBoundingClientRect().top; return top >= -1 && top < innerHeight; })()`;
        const missing = "/Non puoi aprire questa pagina|Pagina non trovata/.test(__t.text())";
        // Ogni riquadro di ogni ruolo, dal suo collegamento, su PC e a 375 px
        for (const [username, { sees, modules }] of Object.entries(roles)) {
          const allowed = [...EVERYONE, ...sees];
          const bad = [];
          for (const [width, mobile] of [[1920, false], [375, true]]) {
            const p = await browser.newPage({ width, height: 780, mobile });
            await p.signIn(own.base, username, PASSWORD);
            for (const [page, names] of Object.entries(ALL)) {
              const mine = names.filter((name) => allowed.includes(`${page}#${name}`));
              await p.goto(`${own.base}/impostazioni/${page}`);
              const there = page === 'moduli' ? Boolean(modules) : mine.length > 0;
              if (await p.eval(missing) === there || await p.eval(`!!document.querySelector('.app-topbar [role=navigation] a[href="/impostazioni/${page}"]')`) !== there) bad.push(`${page} a ${width} px: ${there ? 'non c\'è' : 'c\'è'}`);
              const start = mine.map((name) => name + '+').join();
              if (await p.eval(shown) !== start) bad.push(`${page} a ${width} px: ${await p.eval(shown)} invece di ${start}`);
              for (const name of mine) {
                await p.goto(`${own.base}/impostazioni/${page}#${name}`);
                const now = await p.eval(`({ open: ${shown}, seen: ${inView(name)}, wide: document.documentElement.scrollWidth - innerWidth, empty: document.getElementById('${name}-contenuto').innerText.trim().length < 20, broken: /Questa pagina non si è caricata|non caricat/.test(document.getElementById('${name}').innerText) })`);
                if (now.open !== start || !now.seen || now.wide > 1 || now.empty || now.broken) bad.push(`${page}#${name} a ${width} px: ${JSON.stringify(now)}`);
              }
              // Chiesto dall'indirizzo, un riquadro non permesso non c'è e lo si dice
              const denied = there && names.find((name) => !mine.includes(name));
              if (denied) {
                await p.goto(`${own.base}/impostazioni/${page}#${denied}`);
                if (!(await p.eval(`__t.text().includes('La parte di pagina chiesta non c') && !document.getElementById('${denied}')`))) bad.push(`${page}#${denied} a ${width} px: non permesso, ma non lo dice`);
              }
            }
            if (p.errors.length) bad.push(`errori a ${width} px: ${p.errors[0]}`);
          }
          check(bad.length === 0, `impostazioni, ${username}: solo i suoi riquadri, ognuno aperto dal suo collegamento, su PC e a 375 px`, bad.join('\n     '));
        }

        // Tutti aperti insieme: nessun identificativo doppio, niente esce di lato
        const p = await browser.newPage({ width: 1920, height: 1080 });
        await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CONTROL });
        await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: "(() => { const real = window.fetch; window.__asked = []; window.fetch = (url, o) => { window.__asked.push((o?.method || 'GET') + ' ' + String(url?.url || url)); return real(url, o); }; })()" });
        await p.signIn(own.base, 'capo', PASSWORD);
        const messy = [];
        for (const page of Object.keys(ALL)) {
          await p.goto(`${own.base}/impostazioni/${page}`);
          await p.eval("document.querySelectorAll('main section[id] > h2 > button[aria-expanded=false]').forEach((b) => b.click()); true");
          await p.settled();
          for (const [w, h, m] of [[1920, 1080, false], [375, 780, true]]) {
            await p.size(w, h, 1, m);
            await p.settled();
            const now = await p.eval("(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return { twice: ids.filter((x, i) => ids.indexOf(x) !== i), wide: document.documentElement.scrollWidth - innerWidth, closed: document.querySelectorAll('main section[id] > h2 > button[aria-expanded=false]').length }; })()");
            if (now.twice.length || now.wide > 1 || now.closed) messy.push(`${page} a ${w} px: ${JSON.stringify(now)}`);
          }
          await p.size(1920, 1080);
        }
        check(messy.length === 0, 'impostazioni: con tutti i riquadri aperti niente esce di lato e nessun identificativo è doppio', messy.join('; '));

        // Un riquadro chiuso e riaperto ricorda l'ultimo aperto
        await p.goto(`${own.base}/impostazioni/dati#copie`);
        await p.until("!!document.querySelector('#registro-contenuto table')", 'registro caricato');
        await p.click('button', 'Registro attività');
        await p.until("document.getElementById('registro-contenuto').hidden", 'registro chiuso');
        await p.click('button', 'Registro attività');
        await p.until("!document.getElementById('registro-contenuto').hidden", 'registro riaperto');
        check(await p.eval("location.pathname + location.search + location.hash") === '/impostazioni/dati#registro', 'impostazioni: aperto a mano, l\'indirizzo lo ricorda');
        await p.reload();
        check((await p.eval(shown)).includes('registro+') && await p.eval(inView('registro')), 'impostazioni: ricaricando la pagina si torna allo stesso riquadro');

        // Uno in errore non nasconde gli altri
        await p.goto(`${own.base}/impostazioni/dati#copie`);
        await p.until("!!document.querySelector('#registro table')", 'registro caricato prima dell\'errore');
        await p.eval('window.__fail = /api.audit/; document.querySelector("#registro form").requestSubmit(); true');
        await p.until("document.getElementById('registro').innerText.includes('Errore di prova')", 'registro in errore');
        await p.until("!document.getElementById('copie-contenuto')?.hidden && !!document.querySelector('#copie h3')", 'copie aperto');
        check(await p.eval("!!document.querySelector('#copie h3') && document.getElementById('registro').innerText.includes('Errore di prova')"), 'impostazioni: un riquadro che non si carica non nasconde gli altri');
        await p.eval('window.__fail = null; true');
        await p.click('button', 'Riprova');
        await p.until("!!document.querySelector('#registro table')", 'registro riletto');

        // Due moduli modificati insieme
        const NAME = 'Nome agenzia / team', MAIL = 'Mittente';
        const value = (label) => p.eval(`__t.field('${label}')?.value`);
        const marked = "[...document.querySelectorAll('main section[id] > h2 > button')].filter((b) => b.innerText.includes('•')).map((b) => b.closest('section').id).join()";
        await p.goto(`${own.base}/impostazioni/azienda`);
        await p.fill(NAME, 'Agenzia Riquadri');
        await p.fill(MAIL, 'avvisi@example.com');
        check(await p.eval(marked) === 'organizzazione,avvisi', 'impostazioni: i riquadri con modifiche non salvate sono segnati', await p.eval(marked));
        for (const label of ['Organizzazione', 'Avvisi email', 'Organizzazione', 'Avvisi email']) await p.click('button', label);
        await p.settled();
        check(await value(NAME) === 'Agenzia Riquadri' && await value(MAIL) === 'avvisi@example.com', 'impostazioni: chiudere e riaprire i riquadri non perde quello che si è scritto');
        // Un'altra àncora della stessa pagina, dalla ricerca
        await p.press('k', { ctrl: true });
        await p.fill('Cerca nel gestionale', 'modelli pdf');
        await p.until("document.querySelector('dialog [role=option]')?.textContent.startsWith('Intestazione e modelli PDF')", 'riquadro trovato');
        await p.eval("document.querySelector('dialog [role=option]').click()");
        await p.until(`location.hash === '#modelli' && ${shown}.includes('modelli+') && !!__t.button('Salva e rigenera')`, 'riquadro aperto dalla ricerca');
        await p.settled();
        check(await p.eval(inView('modelli')) && await p.eval("!document.querySelector('dialog[open]')") && await value(NAME) === 'Agenzia Riquadri' && await value(MAIL) === 'avvisi@example.com', 'impostazioni: saltare a un altro riquadro non chiede e non perde niente');
        // Uscendo l'avviso vale per tutti
        await p.click('link', 'Clienti');
        await p.until("!!document.querySelector('dialog[open]')", 'domanda di uscita');
        const question = await p.eval("document.querySelector('dialog[open]').innerText");
        check(question.includes('Organizzazione') && question.includes('Avvisi email'), 'impostazioni: uscendo la domanda nomina tutti i riquadri modificati', question);
        await p.click('button', 'Annulla');
        // Salvarne uno lascia stare l'altro
        await p.eval("document.querySelector('#organizzazione form').requestSubmit()");
        await p.until(`${marked} === 'avvisi'`, 'Organizzazione salvata');
        await p.settled();
        check(await value(MAIL) === 'avvisi@example.com' && (await O.call('GET', '/api/settings')).body.settings.orgName === 'Agenzia Riquadri', 'impostazioni: salvare un modulo non fa perdere le modifiche dell\'altro');
        await p.eval("[...document.querySelectorAll('#avvisi form')][0].requestSubmit()");
        await p.until(`${marked} === ''`, 'Avvisi email salvati');
        check((await O.call('GET', '/api/reminders')).body.settings.from === 'avvisi@example.com', 'impostazioni: poi si salva anche l\'altro');

        // La copia chiesta mentre si cambiano le impostazioni delle copie non le perde
        await p.goto(`${own.base}/impostazioni/dati#copie`);
        await p.fill('Copie di sicurezza da tenere', '21');
        await p.click('button', 'Esegui copia ora');
        await p.see('Copia completata');
        await p.settled();
        check(await value('Copie di sicurezza da tenere') === '21' && await p.eval(marked) === 'copie', 'copie di sicurezza: «Esegui copia ora» non perde le impostazioni non salvate');

        // Utenti: quello che cambia in un riquadro si vede negli altri già aperti
        const added = (await O.call('POST', '/api/users', { profileUnlocked: true, username: 'lascia', password: 'AgenteProva2027', fullName: 'LASCIA PROVA', roleId: await roleId(O, 'agent') })).body.user;
        const L = session(own.base, 'UiTest/1.0');
        await L.login('lascia', 'AgenteProva2027', PASSWORD);
        await L.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ORFANO', nome: 'PROVA' });
        await p.goto(`${own.base}/impostazioni/utenti#passaggio`);
        await p.fill('Nome *', 'Ruolo Nuovo');
        await p.until(`${marked} === 'ruoli'`, 'ruolo ancora da creare segnato');
        await p.click('button', 'Crea ruolo');
        await p.until("[...document.querySelectorAll('#elenco select')].some((x) => [...x.options].some((o) => o.textContent === 'Ruolo Nuovo'))", 'ruolo nuovo nell\'elenco degli utenti');
        check(await p.eval(marked) === '', 'utenti: un ruolo creato si può dare subito dall\'elenco già aperto');
        await p.click('button', 'Altre azioni per LASCIA PROVA');
        await p.click('button', 'Disattiva');
        await p.click('link', 'Trasferisci i clienti');
        await p.until(`__t.field('Da')?.value === '${added.id}'`, 'agente già scelto');
        check(await p.eval("location.pathname + location.search + location.hash") === `/impostazioni/utenti?da=${added.id}#passaggio`, 'utenti: disattivato chi ha clienti, il collegamento porta al passaggio con l\'agente già scelto, anche se era già aperto');
        // Scrittura dei campi: tutto maiuscolo finché non si sceglie altro; salvando si riscrive anche ciò che c'è già
        const written = async (id) => { const x = (await O.call('GET', `/api/clients/${id}`)).body.client; return [x.cognome, x.notes, x.codiceFiscale].join(' | '); };
        const scritto = (await O.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'de luca', nome: 'anna', codiceFiscale: 'rssmra80a01f205x', cellulare: '3331112222', notes: 'prima frase. seconda frase' })).body.client.id;
        const cases = [await written(scritto)];
        for (const next of ['NATURALE', 'MINUSCOLO', 'MAIUSCOLO']) {
          await p.goto(`${own.base}/impostazioni/azienda#organizzazione`);
          await p.until("!!__t.field('Scrittura dei campi')", 'impostazione della scrittura');
          await p.choose('Scrittura dei campi', next);
          await p.click('button', 'Salva');
          await p.until(`document.documentElement.dataset.textCase === '${next}'`, `scrittura ${next}`);
          cases.push(await written(scritto));
        }
        check(cases.join(' / ') === 'DE LUCA | PRIMA FRASE. SECONDA FRASE | RSSMRA80A01F205X / De Luca | Prima frase. Seconda frase | RSSMRA80A01F205X / de luca | prima frase. seconda frase | RSSMRA80A01F205X / DE LUCA | PRIMA FRASE. SECONDA FRASE | RSSMRA80A01F205X',
          'scrittura dei campi: maiuscolo di partenza, naturale e minuscolo dalle impostazioni, codici sempre uguali', cases.join(' / '));
        check(p.errors.every((e) => /Errore di prova|500/.test(e)), 'impostazioni a riquadri: nessun errore JavaScript', p.errors.join('; '));
      } finally {
        own.stop();
        await removeData(dir);
      }
    }),

    group('Aspetto', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'aspetto', PASSWORD);
      // Menu: solo i titoli finché non ci si entra o non si aprono; Impostazioni in fondo; la pagina aperta è segnata una volta sola
      const topMenu = "[...document.querySelectorAll('.app-sidebar nav > div > div > a')].map((a) => a.getAttribute('href')).join()";
      const lists = "[document.querySelectorAll('.app-sidebar nav > div > ul').length, document.querySelectorAll('.app-sidebar nav > div > ul:not([hidden])').length].join()";
      check(await p.eval(topMenu) === '/,/clienti,/pratiche,/provvigioni,/offerte,/fornitori,/portali/pratiche,/impostazioni/profilo' && /^[1-9],0$/.test(await p.eval(lists)), 'menu: otto sezioni con un portale, voci collassate all\'inizio', `${await p.eval(topMenu)} ${await p.eval(lists)}`);
      check(await p.eval("(() => { const divs = [...document.querySelectorAll('.app-sidebar nav > div')]; return divs.at(-1).classList.contains('mt-auto') && divs.at(-1).querySelector('a')?.getAttribute('href') === '/impostazioni/profilo'; })()"), 'menu: Impostazioni in fondo, staccata dalle altre');
      const here = "[document.querySelector('.app-sidebar nav [aria-current=page]')?.innerText.split('\\n')[0].trim(), document.querySelector('.app-sidebar nav [aria-current=true]')?.innerText.split('\\n')[0].trim(), document.querySelector('h1')?.innerText.trim(), [...document.querySelectorAll('.app-topbar [role=navigation] [aria-current]'), ...document.querySelectorAll('main [role=navigation] [aria-current], main nav [aria-current], .app-topbar nav[aria-label=\"Percorso di navigazione\"] [aria-current]')].map((a) => a.innerText.split('\\n')[0].trim()).join('/')].join(' | ')";
      const places = [];
      for (const [url, expected] of [['/provvigioni', 'Riepilogo | Provvigioni | Provvigioni | Riepilogo'], ['/clienti/da-sistemare', 'Da completare | Clienti | Clienti | Da completare'], ['/impostazioni/azienda#modelli', 'Azienda | Impostazioni | Impostazioni | Azienda'], ['/pratiche/moduli', 'Moduli da compilare | Pratiche | Pratiche | Moduli da compilare']]) {
        await p.goto(srv.base + url);
        const now = await p.eval(here);
        if (now !== expected) places.push(`${url}: ${now}`);
      }
      check(places.length === 0, 'menu e linguette: la pagina aperta è segnata, il titolo è la sezione', places.join('; '));
      // Una sezione aperta a mano resta aperta anche dopo il ricaricamento; la preferenza le espande tutte
      const clients = (hidden) => `document.getElementById('menu-clienti')?.hidden === ${hidden}`;
      await p.click('button', 'Pagine di Clienti');
      await p.until(clients(false), 'sottovoci di Clienti aperte');
      await p.reload();
      check(await p.eval(clients(false)), 'menu: sezione aperta ricordata dopo il ricaricamento');
      await p.click('button', 'Pagine di Clienti');
      await p.until(clients(true), 'sottovoci di Clienti richiuse');
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await p.choose('Voci del menu laterale', 'espanse');
      await p.until("document.querySelectorAll('.app-sidebar nav > div > ul[hidden]').length === 0", 'voci espanse');
      await p.reload();
      check(/^([1-9]),\1$/.test(await p.eval(lists)), 'menu: espanse dalle Preferenze, anche dopo il ricaricamento', await p.eval(lists));
      await p.choose('Voci del menu laterale', 'collassate');
      await p.until(clients(true), 'voci di nuovo collassate');
      // Gli indirizzi di prima portano alla pagina che li ha sostituiti, con i loro filtri
      const landed = [];
      for (const [from, into] of [['/offerte/verifica?clientId=1', '/pratiche/verifica?clientId=1'], ['/offerte/moduli?modulo=scheda', '/pratiche/moduli?modulo=scheda'], ['/provvigioni/riepilogo', '/provvigioni']]) {
        await p.goto(srv.base + from);
        const at = await p.eval('location.pathname + location.search');
        if (at !== into) landed.push(`${from}: ${at}`);
      }
      check(landed.length === 0, 'indirizzi di prima: si arriva alla pagina nuova', landed.join('; '));
      await p.goto(`${srv.base}/provvigioni`);
      const amounts = await p.eval("fetch('/api/dashboard').then((r) => r.json()).then((d) => d.total.paid.amount.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' }))");
      check(await p.eval(`__t.text().includes(${JSON.stringify(amounts)}.replace(/\\s/g, ' '))`), 'Riepilogo: provvigioni nello stesso formato di Importi', amounts);
      // Filtri: tre in vista, gli altri nel pannello, etichetta da togliere
      await p.goto(`${srv.base}/pratiche`);
      const cut = await p.eval(`(() => { const b = document.querySelector('main tbody tr td:last-child button, main tbody tr td:last-child a'); const r = b.getBoundingClientRect(); return { right: Math.round(r.right), width: innerWidth, hit: b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })()`);
      check(cut.right <= cut.width && cut.hit, 'Contratti: comandi della riga visibili senza scorrere di lato', JSON.stringify(cut));
      const total = await p.eval("document.querySelectorAll('main tbody tr').length");
      check(await p.eval("document.querySelectorAll('main select').length") === 3, 'Contratti: tre filtri in vista');
      await p.click('button', 'Filtri');
      await p.choose('Tipo prezzo', 'VAR');
      await p.click('button', 'Mostra i risultati');
      await p.settled();
      const some = await p.eval("document.querySelectorAll('main tbody tr').length");
      check(some > 0 && some < total && await p.eval("!!__t.button('Tipo prezzo: Variabile')"), 'filtro dal pannello: elenco ridotto ed etichetta in vista', `${some} di ${total}`);
      await p.click('button', 'Tipo prezzo: Variabile');
      await p.until(`document.querySelectorAll('main tbody tr').length === ${total}`, 'filtro tolto');
      check(true, 'filtro tolto dalla sua etichetta');
      // Registro e mandati: scelte ricordate dopo il ricaricamento
      await p.goto(`${srv.base}/impostazioni/dati#registro`);
      await p.eval("document.querySelector('#registro input[type=checkbox]').click()");
      await p.reload();
      check(await p.eval("document.querySelector('#registro input[type=checkbox]').checked"), 'Registro: «solo errori» ricordato');
      check(await p.eval("!!__t.button('Colonne')"), 'Registro: colonne da scegliere');
      // Regole del fornitore: migliaia con il punto
      const rules = { slug: 'x', name: 'x', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['BUSINESS'], allowedOperations: ['SWITCH'], maxBusinessKwh: 2400 };
      await A.call('PUT', `/api/suppliers/${suppliers[0].id}`, { rules });
      await p.goto(`${srv.base}/fornitori`);
      const seen = await p.eval("__t.text().includes('2.400 kWh')");
      if (!seen) await p.click('button', suppliers[0].name);
      await p.see('2.400 kWh');
      check(true, 'Regole del fornitore: 2.400 kWh con il punto delle migliaia');
      // Logo del fornitore: caricato nella sua pagina, si vede anche in pratiche e moduli; tolto, tornano le iniziali
      const logoFile = path.join(DATA, 'logo-prova.svg');
      fs.writeFileSync(logoFile, '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#0a7"/></svg>');
      await p.goto(`${srv.base}/fornitori`);
      const current = () => p.eval("[...document.querySelectorAll('main button[aria-current=true]')].map((b) => b.textContent).join()");
      await p.eval("[...document.querySelectorAll('main button')].find((b) => b.textContent.includes('BETA GAS')).click()");
      await p.until("document.querySelector('main')?.textContent.includes('BETA GAS')", 'fornitore scelto');
      check((await current()).includes('BETA GAS') && await p.eval("document.querySelectorAll('main button[aria-current]').length === 1"), 'regole: il fornitore scelto è detto ai lettori di schermo', await current());
      await p.upload('main input[type=file][accept*=svg]', [logoFile]);
      await p.until("document.querySelectorAll('main img[src*=\"/api/suppliers/logo/\"]').length >= 2 && [...document.querySelectorAll('main img[src*=\"/api/suppliers/logo/\"]')].some((i) => i.naturalWidth === 80)", 'logo del fornitore');
      await p.click('button', 'Togli il logo');
      await p.until("!!document.querySelector('dialog[open]')", 'conferma');
      await p.click('button', 'Togli il logo');
      await p.until("!document.querySelector('main img[src*=\"/api/suppliers/logo/\"]')", 'logo tolto');
      check(true, 'regole: logo del fornitore caricato e tolto');
      fs.rmSync(logoFile, { force: true });
      // Tasti rapidi: testo pronto, file scaricati, nessun invio; poi la nota in cronologia solo su richiesta
      const person = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Contatti', nome: 'Carla', cellulare: '333 1234567' })).body.client;
      await p.goto(`${srv.base}/clienti/${person.id}`);
      check(await p.eval("__t.button('Mail: ').getAttribute('aria-disabled') === 'true' && __t.button('Mail: ').title.includes('email')"), 'contatti: senza email il tasto è spento e dice perché');
      check(await p.eval("__t.link('Chiama: ').getAttribute('href') === 'tel:3331234567'"), 'contatti: tasto Chiama');
      await p.click('button', 'WhatsApp: ');
      await p.click('button', 'Documenti mancanti');
      await p.until("__t.field('Testo del messaggio').value.includes('ultima bolletta')", 'testo dei documenti mancanti');
      await p.fill('Testo del messaggio', 'Buongiorno Carla & co');
      await p.eval("document.addEventListener('click', (e) => { const a = e.target.closest('a[target=_blank]'); if (a) { window.__opened = a.href; e.preventDefault(); } }, true)");
      await p.click('link', 'Apri WhatsApp');
      await p.until('!!window.__opened', 'WhatsApp aperto');
      const opened = await p.eval('window.__opened');
      check(opened === 'https://wa.me/393331234567?text=Buongiorno%20Carla%20%26%20co', 'contatti: WhatsApp con numero e testo', opened);
      const events = async () => (await A.call('GET', `/api/clients/${person.id}`)).body.timeline.filter((e) => e.title.startsWith('WHATSAPP'));
      check((await events()).length === 0, 'contatti: niente in cronologia senza conferma');
      await p.fill('Nota (facoltativa)', 'Richiamare lunedì');
      await p.click('button', 'Registra in cronologia');
      await p.until("!document.querySelector('dialog[open]')", 'nota registrata');
      check((await events())[0]?.description === 'RICHIAMARE LUNEDÌ' && (await events())[0]?.eventType === 'CONTATTO', 'contatti: nota registrata in cronologia', JSON.stringify(await events()));
      // Portali e mandati: la scelta filtra le pagine, si vede e si toglie; il server rifiuta una scelta scritta male
      // «Senza mandato» si può scegliere solo se c'è una pratica senza mandato
      const loose = (await A.call('POST', '/api/contracts', { clientId: person.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status: 'CHIUSO' })).body.contract;
      const offered = (await A.call('GET', '/api/mandates/scope')).body.choices;
      check(offered.length >= 2 && offered.some((x) => x.kind === 'nessuno'), 'selettore: almeno due provenienze nei dati di prova', JSON.stringify(offered));
      const listFor = async (scope) => (await A.call('GET', '/api/contracts', undefined, { 'X-Wattly-Scope': scope })).body.contracts.map((x) => x.id);
      // Gli altri gruppi creano e tolgono pratiche: contano solo quelle presenti prima e dopo
      const earlier = await listFor('all');
      const parts = [];
      for (const c of offered) parts.push(await listFor(c.key));
      const later = new Set(await listFor('all'));
      const stable = earlier.filter((id) => later.has(id));
      check(stable.includes(loose.id) && stable.every((id) => parts.flat().filter((x) => x === id).length === 1), 'selettore: ogni pratica sta in una voce sola', JSON.stringify(parts.map((x) => x.length)));
      check((await A.call('GET', '/api/contracts', undefined, { 'X-Wattly-Scope': "a:1' OR 1=1" })).status === 400, 'selettore: scelta non valida rifiutata');
      await p.goto(`${srv.base}/pratiche`);
      await p.click('button', 'Mandato mostrato: Tutti i mandati');
      await p.click('button', 'Senza mandato');
      await p.see('Vedi solo: Senza mandato');
      await p.goto(`${srv.base}/`);
      check(await p.eval("__t.text().includes('Vedi solo: Senza mandato')"), 'selettore: scelta ricordata tra le pagine');
      await p.goto(`${srv.base}/clienti`);
      check(!(await p.eval("__t.text().includes('Vedi solo:')")), 'selettore: i clienti restano tutti');
      await p.goto(`${srv.base}/pratiche`);
      await p.click('button', 'Mostra tutti');
      await p.until("!__t.text().includes('Vedi solo:')", 'di nuovo tutti');
      check(true, 'selettore: Mostra tutti');
      await A.call('DELETE', `/api/clients/${person.id}`);
      // Fornitore precaricato di un'installazione nuova: mandato da configurare finché non se ne registra uno
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      const preset = Number(db.prepare(`INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, updated_at)
        VALUES ('precaricato', 'Omega Precaricata', 'MANDATE_TO_CONFIGURE', 99, 0, ?, NULL, ?)`).run(JSON.stringify({ ...rules, slug: 'precaricato', name: 'Omega Precaricata' }), new Date().toISOString()).lastInsertRowid);
      db.close();
      await p.goto(`${srv.base}/fornitori`);
      await p.click('button', 'Omega Precaricata');
      await p.see('registra il mandato');
      check(await p.eval("__t.text().includes('Mandato da configurare')"), 'Regole del fornitore: mandato da configurare');
      await p.goto(`${srv.base}/fornitori/mandati`);
      check(await p.eval("/mandato da configurare: .*Omega Precaricata/.test(__t.text())"), 'Mandati: elenco dei fornitori da configurare');
      await p.goto(`${srv.base}/pratiche/verifica?supplier=precaricato`);
      check(await p.eval("[...document.querySelectorAll('main select')][0].selectedOptions[0].textContent === 'Omega Precaricata'"), 'Zone servite: fornitore da configurare selezionabile');
      const presetMandate = await A.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: preset });
      check(presetMandate.status === 201, 'mandato registrato per il fornitore precaricato', JSON.stringify(presetMandate.body));
      await p.goto(`${srv.base}/fornitori/mandati`);
      check(!(await p.eval("/mandato da configurare: .*Omega Precaricata/.test(__t.text())")), 'Mandati: con il mandato non è più da configurare');
      const listed = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === preset);
      check(listed.mandate?.status === 'ATTIVO' && listed.mandateToConfigure === false, 'fornitore precaricato con mandato attivo');
      await A.call('DELETE', `/api/mandates/${presetMandate.body.mandate?.id}`);
      // Tema scuro ricordato, crediti
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await p.click('button', 'Scuro');
      await p.until("document.documentElement.dataset.theme === 'dark'", 'tema scuro');
      await p.goto(`${srv.base}/impostazioni/informazioni`);
      check(await p.eval("document.documentElement.dataset.theme === 'dark'"), 'tema scuro ricordato');
      check(await p.eval("[...document.querySelectorAll('main tbody tr')].slice(0, 4).map((r) => r.cells[1].textContent.trim()).join()") === 'Electron,Node.js,OpenStreetMap,SQLite', 'crediti: prima la piattaforma');
      // Riferimenti: la voce chiesta nell'indirizzo, con i testi ufficiali che si aprono a parte
      for (const [w, h, m] of [[390, 780, true], [1920, 1080, false]]) {
        await p.size(w, h, 1, m);
        await p.goto(`${srv.base}/impostazioni/informazioni#riferimenti/preavviso-rinnovo`);
        await p.until("!!document.querySelector('#fonte-preavviso-rinnovo[aria-current]')", 'voce dei riferimenti');
        const page = await p.eval(`(() => {
          const links = [...document.querySelectorAll('main li[id^=fonte-] a')];
          const at = document.querySelector('#fonte-preavviso-rinnovo').getBoundingClientRect();
          return { all: links.length > 10 && links.every((a) => a.target === '_blank' && a.rel === 'noopener noreferrer' && a.href.startsWith('https://')),
            seen: at.top < innerHeight && at.bottom > 0, wide: document.documentElement.scrollWidth - innerWidth };
        })()`);
        check(page.all && page.seen && page.wide <= 1, `riferimenti: voce in vista e testi ufficiali in un'altra scheda a ${w} px`, JSON.stringify(page));
      }
      // La lingua inglese scelta con una versione di prima non conta più: l'interfaccia resta in italiano, senza selettore
      await p.eval("localStorage.setItem('wattly.lang', 'en')");
      await p.reload();
      await p.click('button', 'Utente: ASPETTO PROVA');
      await p.see('Esci');
      check(await p.eval("document.documentElement.lang === 'it' && !!__t.link('Clienti') && !document.querySelector('.app-topbar select')"), 'vecchia scelta dell\'inglese ignorata: italiano e nessun selettore di lingua');
      // Uscita: la pagina di accesso prende il colore principale dell'ultimo utente
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      await p.click('button', 'Viola');
      await p.until("document.documentElement.dataset.accent === 'violet'", 'colore principale viola');
      await p.click('button', 'Utente: ASPETTO PROVA');
      await p.click('button', 'Esci');
      await p.until("!!document.querySelector('canvas') && document.documentElement.dataset.theme === 'dark'", 'pagina di accesso dopo l\'uscita');
      check(await p.eval("document.documentElement.dataset.accent === 'violet'"), 'uscita: la pagina di accesso tiene il colore principale scelto');
      check(p.errors.length === 0, 'aspetto: nessun errore JavaScript', p.errors[0]);
    })
  ]);

  // Dopo tutti gli altri: più di 30 KO di un agente cambierebbero i numeri che gli altri gruppi confrontano
  await group('Oggi con tante KO', async () => {
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000;');
    const add = db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, gestore, tipologia, stato, first_seen_at, last_seen_at, status_changed_at)
      VALUES (${PORTAL}, (SELECT id FROM users WHERE username = 'tanteko'), ?, 'RIGA DI PROVA', 'Mandante Uno', 'Residenziale', 'KO', ?, ?, ?)`);
    const now = new Date().toISOString();
    db.exec('BEGIN');
    for (let i = 0; i < 31; i++) add.run(`tante-${i}`, now, now, now);
    db.exec('COMMIT');
    db.close();
    const p = await browser.newPage();
    await p.signIn(srv.base, 'tanteko', PASSWORD);
    const today = () => p.eval(`(() => {
      const links = [...document.querySelectorAll('main a')].filter((x) => /Pratiche KO da gestire|Vedi tutte/.test(x.textContent));
      return [links[0].textContent.match(/[0-9]+/)?.[0], ...links.map((x) => x.getAttribute('href'))].join();
    })()`);
    const portalLink = '/portali/pratiche?gruppo=gestire';
    check(await today() === `31,${portalLink},${portalLink}`, 'Oggi, 31 KO solo dal portale: numero giusto e portale', await today());
    check(await menuCounts(p) === '-,Pratiche KO: 31', 'menu, KO solo dal portale: numero sulla linguetta Pratiche dal portale', await menuCounts(p));
    // Una KO inserita in Wattly, oltre le 30 righe mostrate: conta per il link
    const own = (await K.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'TANTE', nome: 'PROVA' })).body.client;
    const made = await K.call('POST', '/api/contracts', { clientId: own.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status: 'KO' });
    check(made.status < 300, 'pratica KO inserita in Wattly', JSON.stringify(made.body));
    await p.goto(`${srv.base}/`);
    const contractsLink = '/pratiche?status=KO';
    check(await today() === `32,${contractsLink},${contractsLink}`, 'Oggi, 32 KO di cui una di Wattly: numero giusto e Contratti', await today());
    check(await menuCounts(p) === 'Pratiche KO: 32,-', 'menu, KO anche di Wattly: numero sulla linguetta Elenco', await menuCounts(p));
    check(p.errors.length === 0, 'Oggi con tante KO: nessun errore JavaScript', p.errors[0]);
  });

  // Righe del portale che dopo un cambio di agente possono essere una pratica già in archivio: le segna il modulo, qui sono scritte a mano
  await group('Righe del portale da controllare', async () => {
    await A.call('POST', '/api/users', { profileUnlocked: true, username: 'subentro', password: 'AgenteProva2027', fullName: 'AGENTE SUBENTRATO' });
    const N = session(srv.base, 'UiTest/1.0');
    await N.login('subentro', 'AgenteProva2027', PASSWORD);
    const client = (await N.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PASSATO', nome: 'DI MANO' })).body.client;
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    const deals = [];
    for (let i = 0; i < 3; i++) {
      const { id } = (await N.call('POST', '/api/contracts', { clientId: client.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status: 'IN_LAVORAZIONE' })).body.contract;
      db.prepare('UPDATE contracts SET crm_contract_code = ? WHERE id = ?').run(`VECCHIO-${i}`, id);
      db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, ragione_sociale, gestore, tipologia, stato, pod_pdr, provvigione, check_contract_id, first_seen_at, last_seen_at)
        VALUES (${PORTAL}, (SELECT id FROM users WHERE username = 'subentro'), ?, ?, 'PASSATO DI MANO', 'ALFA ENERGIA', 'Luce', 'Pagato', ?, 10, ?, '2026-12-01', '2026-12-01')`).run(`subentro-${i}`, `NUOVO-${i}`, `IT001E6000000${i}`, id);
      deals.push(id);
    }
    const saved = (i) => { const r = db.prepare('SELECT contract_id, check_contract_id, checked_at FROM portal_contracts WHERE line_key = ?').get(`subentro-${i}`); return [r.contract_id, r.check_contract_id, Boolean(r.checked_at)].join(); };
    const p = await browser.newPage({ width: 1920, height: 1080 });
    await p.signIn(srv.base, 'subentro', PASSWORD);
    await p.goto(`${srv.base}/portali/pratiche`);
    const box = (code) => `[...document.querySelectorAll('main tr, main [role=listitem]')].find((x) => x.textContent.includes('${code}'))`;
    const press = (code, text) => p.eval(`(() => { const b = [...${box(code)}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); b.click(); return true; })()`);
    await p.until("__t.text().includes('3 righe da controllare')", 'avviso con il numero');
    check(await p.eval(`(() => { const t = ${box('NUOVO-0')}; return t.textContent.includes('Da controllare') && t.textContent.includes('VECCHIO-0') && !!t.querySelector('a[href="/clienti/${client.id}/pratiche?pratica=${deals[0]}"]'); })()`), 'riga segnata, con la pratica indicata e il suo codice');
    await p.click('button', 'Da controllare');
    await p.until("document.querySelectorAll('main tbody tr').length === 3", 'filtro: solo le righe da controllare');
    await press('NUOVO-0', 'È la stessa pratica');
    await p.until("__t.text().includes('2 righe da controllare')", 'numero aggiornato dopo la risposta');
    check(saved(0) === `${deals[0]},,true`, '«È la stessa pratica»: riga collegata', saved(0));
    // Stessa pagina sul telefono
    const m = await browser.newPage({ width: 390, height: 780, mobile: true });
    await m.signIn(srv.base, 'subentro', PASSWORD);
    await m.goto(`${srv.base}/portali/pratiche?gruppo=controllo`);
    await m.until("document.querySelectorAll('main [role=listitem]').length === 2", 'telefono: due schede da controllare');
    check(await m.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), 'telefono: niente scorrimento orizzontale');
    await press('NUOVO-1', 'È un\'altra pratica');
    await p.until("__t.text().includes('1 riga da controllare')", 'numero dopo la seconda risposta');
    check(saved(1) === ',,true', '«È un\'altra pratica»: riga libera, non più da controllare', saved(1));
    // Una lettura ha indicato un'altra pratica con la pagina aperta: la risposta vale solo per quella mostrata, l'elenco si aggiorna
    db.prepare("UPDATE portal_contracts SET check_contract_id = ? WHERE line_key = 'subentro-2'").run(deals[1]);
    await press('NUOVO-2', 'È la stessa pratica');
    await p.until(`__t.text().includes('non è più da controllare') && ${box('NUOVO-2')}.textContent.includes('VECCHIO-1')`, 'pratica indicata cambiata: avviso e pratica nuova');
    check(saved(2) === `,${deals[1]},false`, 'pratica indicata cambiata: riga non collegata', saved(2));
    await p.eval("document.querySelectorAll('[role=alert] button, [role=status] button').forEach((b) => b.click())");
    // La stessa pratica nel portale di un altro agente: chi vede tutto la trova segnata, fuori dai numeri dei gruppi e dal loro elenco
    db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, ragione_sociale, gestore, tipologia, stato, pod_pdr, provvigione, contract_id, client_id, first_seen_at, last_seen_at)
      VALUES (${PORTAL}, (SELECT id FROM users WHERE username = 'tanteko'), 'passata-0', 'PASSATA-0', 'PASSATO DI MANO', 'ALFA ENERGIA', 'Luce', 'Pagato', 'IT001E60000000', 10, ?, ?, '2026-12-01', '2026-12-01')`).run(deals[0], client.id);
    const all = await browser.newPage({ width: 1920, height: 1080 });
    await all.signIn(srv.base, 'admin', PASSWORD);
    await all.goto(`${srv.base}/portali/pratiche`);
    const chip = (text) => all.eval(`Number([...document.querySelectorAll('main button[aria-pressed]')].find((b) => b.textContent.startsWith('${text}'))?.textContent.match(/[0-9]+/)?.[0] ?? -1)`);
    await all.until("__t.text().includes('Non contate')", 'gruppo delle righe non contate');
    const [leftOut, paidRows] = [await chip('Non contate'), await chip('Pagate')];
    await all.click('button', 'Non contate');
    await all.until(`document.querySelectorAll('main tbody tr').length === ${leftOut} && !!${box('PASSATA-0')}`, 'righe non contate: tante quante ne dice il numero');
    check(await all.eval(`${box('PASSATA-0')}.textContent.includes('Non contata') && ${box('PASSATA-0')}.textContent.includes('conta quella di AGENTE SUBENTRATO')`), 'riga non contata: etichetta e motivo', await all.eval(`${box('PASSATA-0')}.textContent`));
    await all.click('button', 'Pagate');
    await all.until(`document.querySelectorAll('main tbody tr').length === ${paidRows} && !!${box('NUOVO-0')}`, 'filtro per stato: tante righe quante ne dice il numero');
    check(await all.eval(`!${box('PASSATA-0')}`) && all.errors.length === 0, 'filtro per stato: senza le righe non contate', all.errors[0]);
    // Decisa altrove con la pagina aperta: si dice perché e l'elenco si aggiorna
    db.prepare("UPDATE portal_contracts SET check_contract_id = NULL, checked_at = 'x' WHERE line_key = 'subentro-2'").run();
    db.close();
    await press('NUOVO-2', 'È la stessa pratica');
    await p.until("__t.text().includes('non è più da controllare') && !__t.text().includes('riga da controllare')", 'riga già decisa: avviso ed elenco aggiornato');
    check(p.errors.length === 0 && m.errors.length === 0, 'righe da controllare: nessun errore JavaScript', p.errors[0] || m.errors[0]);
  });

  // Alla fine: aggiunge una riga che chi vede tutto conterebbe tra le KO
  await group('Storni solo sul portale', async () => {
    await A.call('POST', '/api/users', { profileUnlocked: true, username: 'storni', password: 'AgenteProva2027', fullName: 'AGENTE STORNI' });
    const S = session(srv.base, 'UiTest/1.0');
    await S.login('storni', 'AgenteProva2027', PASSWORD);
    const client = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'STORNATA', nome: 'PROVA' })).body.client;
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000;');
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, gestore, tipologia, stato, first_seen_at, last_seen_at, status_changed_at)
      VALUES (${PORTAL}, (SELECT id FROM users WHERE username = 'storni'), 'stornata-1', 'RIGA STORNATA', 'Mandante Uno', 'Residenziale', 'Storno', ?, ?, ?)`).run(now, now, now);
    db.close();
    const p = await browser.newPage({ width: 1920, height: 1080 });
    await p.signIn(srv.base, 'storni', PASSWORD);
    const koRow = "[...document.querySelectorAll('main section')].find((x) => x.querySelector('h2')?.textContent === 'Pratiche KO')?.textContent || ''";
    await p.until(`(${koRow}).includes('RIGA STORNATA')`, 'storno tra le pratiche KO di Oggi');
    check(await p.eval(`(${koRow}).includes('Storno · Mandante Uno')`), 'Oggi: lo storno è scritto, non solo colorato', await p.eval(koRow));
    check(await menuCounts(p) === '-,Pratiche KO: 1', 'menu: lo storno solo sul portale conta', await menuCounts(p));
    const shown = "document.querySelector('main tbody')?.textContent.includes('RIGA STORNATA')";
    // Aperta da Oggi la pagina ha tante righe quante ne dice il numero, storno compreso
    await p.goto(`${srv.base}/`);
    await p.eval("[...document.querySelectorAll('main a')].find((x) => x.textContent.includes('Pratiche KO da gestire')).click()");
    await p.until(`location.search === '?gruppo=gestire' && ${shown} && document.querySelectorAll('main tbody tr').length === 1`, 'da Oggi a Pratiche dal portale: lo storno contato è in elenco');
    check(await p.eval("__t.button('KO da gestire').textContent.match(/[0-9]+/)?.[0] === '1' && __t.text().includes('Solo KO e storni senza pratica') && !__t.text().includes('storno solo sul portale')"), 'da Oggi a Pratiche dal portale: stesso numero, e si dice quali sono');
    await p.goto(`${srv.base}/portali/pratiche?gruppo=ko`);
    await p.until("__t.text().includes('1 storno solo sul portale')", 'filtro KO del portale: avviso dello storno');
    await p.click('button', 'Vedi gli storni');
    await p.until(shown, 'filtro KO del portale: lo storno si raggiunge');
    // Con una KO di Wattly il numero porta in Contratti
    await S.call('POST', '/api/contracts', { clientId: client.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status: 'KO' });
    await p.goto(`${srv.base}/pratiche?status=KO`);
    await p.until("__t.text().includes('1 storno solo sul portale')", 'Contratti: avviso dello storno');
    await p.click('link', 'Vedi gli storni');
    await p.until(shown, 'Contratti: lo storno si raggiunge');
    check(p.errors.length === 0, 'storni: nessun errore JavaScript', p.errors[0]);
  });

  // Preavviso di 100 giorni: la scadenza tra 90 è vicina, anche per chi non apre le impostazioni
  await group('Preavviso delle scadenze', async () => {
    await A.call('POST', '/api/users', { profileUnlocked: true, username: 'preavviso', password: 'AgenteProva2027', fullName: 'AGENTE PREAVVISO' });
    const S = session(srv.base, 'UiTest/1.0');
    await S.login('preavviso', 'AgenteProva2027', PASSWORD);
    const client = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PREAVVISO', nome: 'LUNGO' })).body.client;
    const expiry = localDay(90);
    const made = await S.call('POST', '/api/contracts', { clientId: client.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status: 'ATTIVO', expiryDate: expiry });
    const p = await browser.newPage({ width: 1920, height: 1080 });
    await p.signIn(srv.base, 'preavviso', PASSWORD);
    const before = (await A.call('GET', '/api/settings')).body;
    const days = before.settings?.expiryWarningDays ?? before.expiryWarningDays;
    const set = await A.call('PUT', '/api/settings', { expiryWarningDays: 100 });
    check(made.status < 300 && set.status < 300, 'pratica in scadenza e preavviso di 100 giorni', JSON.stringify([made.body, set.body]));
    const amber = `!!document.querySelector('main span[title="${expiry}"] .text-amber-700')`;
    await S.call('PUT', '/api/preferences/filter.clients.expiry', { value: 'ce_soon' });
    for (const [url, label] of [['/clienti', 'Clienti'], [`/clienti/${client.id}/pratiche`, 'pratiche del cliente'], ['/pratiche', 'Tutte'], ['/pratiche/scadenze', 'Scadenze']]) {
      await p.goto(srv.base + url);
      await p.until(`!!document.querySelector('main tbody tr') || __t.text().includes('Nessun cliente con questa ricerca')`, `${label}: elenco`);
      check(await p.eval(amber), `${label}: scadenza tra 90 giorni in ambra con preavviso di 100`);
    }
    await p.goto(`${srv.base}/clienti`);
    await p.until("!!document.querySelector('main tbody tr') || __t.text().includes('Nessun cliente con questa ricerca')", 'Clienti: elenco filtrato');
    check(await p.eval("__t.text().includes('≤ 100gg') && !!document.querySelector('main tbody')?.textContent.includes('PREAVVISO LUNGO')"), 'Clienti: filtro delle scadenze ed etichetta seguono il preavviso');

    // Una telefonata da Scadenze con un richiamo: la fornitura esce da Da ricontattare, resta in Scadenze con la data, e torna in Oggi quel giorno
    const caller = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'RICHIAMO', nome: 'IDA', cellulare: '333 5554443', consensoMarketing: true })).body.client;
    await S.call('POST', '/api/contracts', { clientId: caller.id, supplierName: 'BETA GAS', commodity: 'GAS', operationType: 'SWITCH', status: 'ATTIVO', expiryDate: localDay(50) });
    const noDial = () => p.eval("document.addEventListener('click', (e) => { if (e.target.closest('a[href^=\"tel:\"]')) e.preventDefault(); }, true); true");
    const section = (title) => `[...document.querySelectorAll('main section')].find((s) => s.querySelector('h2')?.textContent.trim() === '${title}')`;
    const chips = () => p.eval("[...document.querySelectorAll('main [role=group][aria-label=\"Periodo di scadenza\"] button')].slice(0, 3).map((b) => b.textContent.trim().split(' ').at(-1)).join()");
    const fits = () => p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1');
    const callOn = (day) => p.eval(`(() => { const e = __t.field('Richiamare il (facoltativo)'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${day}'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const shut = "!document.querySelector('dialog[open]')";
    await p.goto(`${srv.base}/pratiche/scadenze?filter=contact`);
    await p.until("document.querySelectorAll('main tbody tr').length === 2", 'due da ricontattare');
    check(await chips() === '2,2,2', 'richiami: prima, tutte da ricontattare', await chips());
    await noDial();
    await p.click('link', 'Chiama: RICHIAMO');
    await p.until("!!__t.field('Fornitura (facoltativa)')?.value", 'fornitura già scelta');
    check(await p.eval("__t.field('Fornitura (facoltativa)').selectedOptions[0].textContent.includes('BETA GAS')"), 'richiami: da Scadenze la fornitura è già scelta');
    await p.click('button', 'Registra in cronologia');
    await p.see('Scegli com\'è andata la telefonata.');
    await p.click('button', 'Da richiamare');
    await p.fill('Nota (facoltativa)', 'Decide il marito');
    await callOn(localDay(7));
    await p.click('button', 'Registra in cronologia');
    await p.until(shut, 'contatto registrato');
    await p.until("document.querySelectorAll('main tbody tr').length === 1", 'una sola da ricontattare');
    check(await chips() === '2,1,2', 'richiami: esce da Da ricontattare e resta tra le scadenze', await chips());
    await p.click('button', 'Scadute o entro 100 giorni');
    const itDay = (d) => d.split('-').reverse().join('/');
    await p.until(`[...document.querySelectorAll('main tbody tr')].some((r) => r.textContent.includes('RICHIAMO IDA') && r.textContent.includes('Da richiamare') && r.textContent.includes('richiamo il ${itDay(localDay(7))}'))`, 'ultimo contatto e richiamo in Scadenze');
    check(await fits(), 'richiami: Scadenze sta nello schermo');
    await p.goto(`${srv.base}/`);
    await p.until(`!!${section('Da ricontattare')}`, 'Oggi');
    check(await p.eval(`!${section('Da ricontattare')}.textContent.includes('RICHIAMO IDA') && ${section('Da ricontattare')}.textContent.includes('1 fornitura rimandata a un richiamo') && !${section('Richiami')}.textContent.includes('RICHIAMO IDA')`), 'richiami: Oggi dice che una fornitura è rimandata e non la elenca');
    // Di nuovo al telefono, dalla scheda: il richiamo aperto si vede, e uno per oggi lo sostituisce
    await p.goto(`${srv.base}/clienti/${caller.id}/cronologia`);
    await p.see(`Da richiamare il ${itDay(localDay(7))}`);
    await noDial();
    await p.click('link', 'Chiama: RICHIAMO');
    await p.see(`Segna come fatto il richiamo del ${itDay(localDay(7))}`);
    check(await p.eval("!document.querySelector('dialog[open] input[type=checkbox]').checked"), 'richiami: uno futuro non è già segnato come fatto');
    await p.click('button', 'Interessato');
    await callOn(localDay());
    await p.see(`Sostituisce il richiamo del ${itDay(localDay(7))}.`);
    await p.click('button', 'Registra in cronologia');
    await p.until(shut, 'secondo contatto registrato');
    await p.see(`Da richiamare il ${itDay(localDay())}`);
    for (const [width, height] of [[390, 844], [1920, 1080]]) {
      await p.size(width, height, 1, width === 390);
      await p.goto(`${srv.base}/`);
      await p.until(`${section('Richiami')}?.textContent.includes('RICHIAMO IDA')`, 'richiamo di oggi');
      check(await fits() && await p.eval(`${section('Richiami')}.textContent.includes('Interessato') && ${section('Da ricontattare')}.textContent.includes('RICHIAMO IDA')`), `richiami a ${width} px: in Oggi con l'ultimo esito, e di nuovo tra quelli da ricontattare`);
    }
    await p.click('button', 'Fatto: RICHIAMO');
    await p.until(`!${section('Richiami')}.textContent.includes('RICHIAMO IDA')`, 'richiamo tolto da Oggi');
    check((await S.call('GET', `/api/clients/${caller.id}`)).body.callbacks.every((r) => r.doneAt), 'richiami: segnato come fatto');
    await A.call('PUT', '/api/settings', { expiryWarningDays: days });
    check(p.errors.length === 0, 'preavviso: nessun errore JavaScript', p.errors[0]);
  });

  // Dopo gli altri gruppi: le soglie valgono per tutti
  await group('Pratiche ferme', async () => {
    await A.call('POST', '/api/users', { profileUnlocked: true, username: 'ferme', password: 'AgenteProva2027', fullName: 'AGENTE FERME' });
    const S = session(srv.base, 'UiTest/1.0');
    await S.login('ferme', 'AgenteProva2027', PASSWORD);
    const make = async (cognome, status, days) => {
      const client = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'PROVA' })).body.client;
      return { client, contract: (await S.call('POST', '/api/contracts', { clientId: client.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status, signDate: localDay(-days) })).body.contract };
    };
    const draft = await make('BOZZAFERMA', 'BOZZA', 4);
    await make('CARICAFERMA', 'FIRMATO', 9);
    await make('LAVORAFERMA', 'IN_LAVORAZIONE', 10);
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, gestore, tipologia, stato, data_contratto, first_seen_at, last_seen_at)
      VALUES (${PORTAL}, (SELECT id FROM users WHERE username = 'ferme'), 'ferma-1', 'RIGA FERMA', 'Mandante Uno', 'Residenziale', 'In lavorazione', ?, ?, ?)`).run(localDay(-20), new Date().toISOString(), new Date().toISOString());
    db.close();
    const section = "[...document.querySelectorAll('main section')].find((s) => s.querySelector('h2')?.textContent.trim().startsWith('Pratiche ferme'))";
    const listed = (page) => page.eval(`[...${section}.querySelectorAll('a[href]')].map((a) => a.parentElement.innerText.replace(/\\s+/g, ' ').trim())`);
    const bell = async (page) => {
      await page.click('button', 'Avvisi');
      await page.until("!!document.querySelector('.app-topbar [popover]:popover-open')", 'avvisi aperti');
      const n = await page.eval("[...document.querySelectorAll('.app-topbar [popover]:popover-open a')].find((a) => a.textContent.includes('Pratiche ferme'))?.querySelector('strong')?.textContent ?? ''");
      await page.press('Escape');
      await page.until("!document.querySelector('.app-topbar [popover]:popover-open')", 'avvisi chiusi');
      return n;
    };
    const p = await browser.newPage({ width: 1920, height: 1080 });
    await p.signIn(srv.base, 'ferme', PASSWORD);
    for (const [width, height] of [[390, 844], [1920, 1080]]) {
      await p.size(width, height, 1, width === 390);
      await p.goto(`${srv.base}/`);
      await p.until(`${section}?.textContent.includes('BOZZAFERMA')`, 'pratiche ferme in Oggi');
      const lines = await listed(p);
      check(lines.length === 3 && /RIGA FERMA.*20 giorni/.test(lines[0]) && /CARICAFERMA.*9 giorni/.test(lines[1]) && /BOZZAFERMA.*4 giorni/.test(lines[2])
        && lines[0].includes('Sul portale: In lavorazione') && lines[1].includes('Firmata da caricare') && lines[2].includes('Bozza da firmare') && lines[2].includes('ALFA ENERGIA'), `pratiche ferme a ${width} px: cliente, fornitore, stato e giorni, dalla più vecchia`, lines.join(' | '));
      const cut = `[...${section}.querySelectorAll('a[href]')].some((a) => [...a.parentElement.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'))`;
      check(await p.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1 && !${cut}`), `pratiche ferme a ${width} px: nello schermo e senza testi tagliati`);
      check(await bell(p) === '3', `pratiche ferme a ${width} px: gli avvisi dicono lo stesso numero di Oggi`);
    }
    // I contatori sono arrivati (lo dicono gli avvisi) e accanto a Pratiche non c'è nessun numero
    const badges = await p.eval("[...document.querySelectorAll('.app-sidebar nav a[href^=\"/pratiche\"] [title]')].map((x) => x.title).join()");
    check(badges === '', 'pratiche ferme: i contatori del menu non le sommano', badges);
    await p.eval(`[...${section}.querySelectorAll('a[href]')].find((a) => a.textContent.includes('RIGA FERMA')).click()`);
    await p.until("location.pathname + location.search === '/portali/pratiche?gruppo=lavorazione' && !!document.querySelector('main tbody')?.textContent.includes('RIGA FERMA')", 'riga del portale aperta in Pratiche dal portale');
    await p.goto(`${srv.base}/`);
    await p.until(`${section}?.textContent.includes('BOZZAFERMA')`, 'pratiche ferme in Oggi');
    await p.eval(`[...${section}.querySelectorAll('a[href]')].find((a) => a.textContent.includes('BOZZAFERMA')).click()`);
    await p.until(`location.pathname === '/clienti/${draft.client.id}/pratiche' && !!document.querySelector('dialog[open]')`, 'pratica aperta');
    check(await p.eval("__t.field('Stato').value") === 'BOZZA', 'pratiche ferme: la riga apre la sua pratica');
    // Firmata: esce dall'elenco, il conto riparte da oggi
    await S.call('PUT', `/api/contracts/${draft.contract.id}`, { status: 'FIRMATO' });
    await p.goto(`${srv.base}/`);
    await p.until(`!!${section} && !${section}.textContent.includes('BOZZAFERMA')`, 'pratica firmata tolta da Oggi');
    check(await bell(p) === '2', 'pratiche ferme: cambiato lo stato, la pratica non è più ferma');

    // Soglie in Impostazioni → Azienda
    const a = await browser.newPage({ width: 1920, height: 1080 });
    await a.signIn(srv.base, 'admin', PASSWORD);
    await a.goto(`${srv.base}/impostazioni/azienda`);
    await a.until("__t.field('In lavorazione o in verifica')?.value === '15'", 'soglie di partenza');
    check(await a.eval("[__t.field('Bozza da firmare').value, __t.field('Firmata da caricare').value].join()") === '3,2', 'impostazioni: soglie di partenza delle pratiche ferme');
    const submit = () => a.eval("document.querySelector('#organizzazione form').requestSubmit()");
    await a.fill('In lavorazione o in verifica', '0');
    await a.eval("document.querySelector('#organizzazione form').noValidate = true");
    await submit();
    await a.see('Pratiche in lavorazione o in verifica: da 1 a 365 giorni');
    await a.fill('In lavorazione o in verifica', '10');
    await submit();
    await a.see('Impostazioni salvate.');
    await p.goto(`${srv.base}/`);
    await p.until(`${section}?.textContent.includes('LAVORAFERMA')`, 'soglia nuova in Oggi');
    check((await listed(p)).length === 3 && await bell(p) === '3', 'impostazioni: con la soglia a 10 giorni entra anche la pratica in lavorazione');
    await a.size(390, 844, 1, true);
    await a.goto(`${srv.base}/impostazioni/azienda`);
    await a.until("!!__t.field('In lavorazione o in verifica')", 'soglie sul telefono');
    check(await a.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1'), 'impostazioni a 390 px: le soglie stanno nello schermo');
    await A.call('PUT', '/api/settings', { waitingDraftDays: 3, waitingSignedDays: 2, waitingProcessDays: 15 });
    check(p.errors.length === 0 && a.errors.length === 0, 'pratiche ferme: nessun errore JavaScript', p.errors[0] ?? a.errors[0]);
  });
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  srv.stop();
  mapServer.close();
  await removeData(DATA);
}
console.log(ONLY ? `INTERFACCIA E2E: solo ${process.env.SOLO_GRUPPI}, ${c.ok ? 'nessun errore' : 'ERRORI'}` : c.ok ? 'INTERFACCIA E2E: TUTTO OK' : 'INTERFACCIA E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
