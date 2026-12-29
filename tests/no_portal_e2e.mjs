// Installazione con i dati di un portale e il suo modulo tolto: in Oggi nessun invito a collegarsi, e nessuna pagina nomina un portale.
// Con il modulo acceso si riempiono i dati passando dal programma, così ci sono anche i testi che scrive da solo (registro, note, cronologia);
// poi il modulo sparisce e si aprono tutte le pagine come Amministratore, Agente e Backoffice. Dati inventati, nessuna richiesta verso l'esterno.
// Le pagine vengono da web/dist: prima va compilato (npm run build).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from './browser.mjs';
import { addPortalModule, adminSession, APP, checker, localDay, MODULES_ON, PAGES, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const PORT = 3447;
const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_modulo_tolto_');
const c = checker();
const { check } = c;
const sql = (run) => { const db = new DatabaseSync(path.join(DATA, 'wattly.db')); db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); try { return run(db); } finally { db.close(); } };
const USERS = ['admin', 'agente', 'ufficio'];
/** Moduli è la pagina che lo può nominare: dice che cosa porta un modulo. */
const WITHOUT = PAGES.filter((p) => p !== '/impostazioni/moduli');
/** Tutto ciò che la pagina scrive, anche nei menu chiusi, nei suggerimenti e nei campi: le frasi con la parola. */
const WORDS = `(() => {
  const found = new Set();
  const keep = (text) => { for (const m of String(text || '').replace(/\\s+/g, ' ').matchAll(/.{0,50}portal[ei].{0,30}/gi)) found.add(m[0].trim()); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement.closest('script, style')) keep(walk.currentNode.textContent);
  for (const e of document.querySelectorAll('*')) for (const a of ['title', 'aria-label', 'placeholder', 'alt']) keep(e.getAttribute(a));
  for (const e of document.querySelectorAll('input, textarea')) keep(e.value);
  keep(document.title);
  return [...found];
})()`;
const INVITE = "/Collega il tuo account|Collega il portale/.test(__t.text())";

const portal = addPortalModule(DATA, { name: 'Portale Nascosto', config: { schedule: { enabled: true, hour: 6 } } });
let srv = startOrderly(DATA, PORT, MODULES_ON);
let browser;
try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  browser = await openBrowser();
  const A = await adminSession(srv.base, 'SenzaPortale/1.0');
  const user = async (username, role) => {
    const { id } = (await A.call('POST', '/api/users', { username, password: 'Provvisoria1', fullName: `Prova ${username}`, roleId: await roleId(A, role) })).body.user;
    const s = session(srv.base, 'SenzaPortale/1.0');
    await s.login(username, 'Provvisoria1', PASSWORD);
    return { s, id };
  };
  const { s: G, id: agent } = await user('agente', 'agent');
  await user('ufficio', 'backoffice');
  const made = async (who, url, body) => { const r = await who.call('POST', url, body); if (r.status >= 300) throw new Error(`${url}: ${r.status} ${JSON.stringify(r.body)}`); return Object.values(r.body)[0]; };

  const supplier = await made(A, '/api/suppliers', { name: 'Alfa Prova' });
  const agency = await made(A, '/api/mandates/agencies', { name: 'Agenzia Prova', portalId: portal, supplierIds: [supplier.id] });
  // L'accesso salvato di uno solo: agli altri Oggi chiedeva di collegare il proprio. L'agenzia c'è già: senza, prenderebbe il nome del portale
  check((await A.call('PUT', `/api/portal/${portal}/account`, { username: 'prova', password: 'PasswordDiProva1' })).status === 200, 'accesso al portale salvato');
  const mandate = await made(G, '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, codes: [{ code: 'A1' }] });
  await made(G, '/api/mandates', { kind: 'DIRETTO', supplierId: supplier.id });
  const client = await made(G, '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'UNO', cellulare: '3331112222' });
  const sale = (more) => made(G, '/api/contracts', { clientId: client.id, supplierId: supplier.id, commodity: 'LUCE', status: 'KO', ...more });
  const [linked] = [await sale({ mandateId: mandate.id }), await sale({ mandateId: mandate.id, status: 'ATTIVO', expiryDate: localDay(20) }), await sale({})];
  await A.call('PUT', `/api/portal/admin/portals/${portal}`, { name: 'Portale Nascosto', baseUrl: 'https://portale.example.com', schedule: { enabled: true, hour: 7 } });
  sql((db) => {
    const now = new Date().toISOString();
    const row = db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, data_contratto, ragione_sociale, gestore, tipologia, stato, provvigione, data_pagamento, contract_id, client_id, first_seen_at, last_seen_at, status_changed_at, previous_stato)
      VALUES (?, ?, ?, ?, ?, 'PROVA UNO', 'Alfa Prova', 'Luce', ?, ?, ?, ?, ?, ?, ?, ?, 'In lavorazione')`);
    [['KO', 12, null, linked.id], ['KO', 5, null, null], ['Pagato', 40, localDay(), null], ['Stornato', 8, localDay(), null], ['Stato mai visto', 3, null, null]]
      .forEach(([state, amount, paid, ct], i) => row.run(portal, agent, `riga-${i}`, `PRV-${i}`, localDay(), state, amount, paid, ct, ct ? client.id : null, now, now, now));
    db.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, tipologia, offerta, importo, synced_at) VALUES (?, ?, 'Alfa Prova', 'Luce', 'Offerta letta', 50, ?)").run(portal, agent, now);
    db.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, expiry_date, portal_id) VALUES ('Alfa Prova', ?, 'CTE', 'cte letta.pdf', 'CTE', ?, ?, ?)").run(supplier.slug, now, localDay(5), portal);
    // Cronologia come la scrive un modulo mentre legge
    const event = db.prepare("INSERT INTO timeline_events (client_id, contract_id, event_date, event_type, title, created_at) VALUES (?, ?, ?, 'CONTRATTO', ?, ?)");
    for (const title of ['Portale: In lavorazione → KO', 'Pratica dal portale: Alfa Prova']) event.run(client.id, linked.id, localDay(), title, now);
  });
  const pages = [...WITHOUT, ...['', '/utenze', '/pratiche', '/cronologia', '/allegati'].map((t) => `/clienti/${client.id}${t}`),
    ...[`a:${agency.id}`, 'diretti', 'none'].flatMap((k) => ['', '/regole', '/documenti', '/provvigioni', '/accesso'].map((t) => `/affiliazioni/${k}${t}`))];
  const pageOf = async (name, size) => { const p = await browser.newPage(size); await p.signIn(srv.base, name, PASSWORD); await p.goto(`${srv.base}/`); return p; };

  const invited = [];
  for (const name of ['agente', 'ufficio']) if (await (await pageOf(name)).eval(INVITE)) invited.push(name);
  check(invited.length === 0, 'modulo acceso: Oggi non invita a collegarsi, lo fa I miei accessi', invited.join());
  const on = await pageOf('agente');
  await on.goto(`${srv.base}/pratiche/portale`);
  check(await on.eval("location.pathname") === '/pratiche/portale' && (await on.eval(WORDS)).length > 0, 'modulo acceso: Stato sul portale c\'è');
  await on.goto(`${srv.base}/mandati/accessi`);
  check(await on.eval("location.pathname === '/mandati/accessi' && __t.text().includes('Portale Nascosto') && !!document.querySelector('main input[type=password]')"), 'modulo acceso: l\'account si collega da I miei accessi');
  const totals = async (s) => { const { totals: t, byMonth } = (await s.call('GET', '/api/portal/commissions')).body; return JSON.stringify([t, byMonth]); };
  const before = await totals(G);

  // Il modulo sparisce, con tutti i dati del portale ancora salvati
  await srv.stop();
  fs.rmSync(path.join(DATA, 'moduli', 'lettore'), { recursive: true });
  srv = startOrderly(DATA, PORT, MODULES_ON);
  await srv.ready();
  await G.login('agente', PASSWORD);
  check(await totals(G) === before, 'modulo assente: totali delle provvigioni uguali', `${before} ${await totals(G)}`);
  check(sql((db) => db.prepare('SELECT (SELECT COUNT(*) FROM portals) + (SELECT COUNT(*) FROM portal_accounts) + (SELECT COUNT(*) FROM portal_contracts) AS n').get().n) === 7, 'modulo assente: portale, accesso e righe restano salvati');
  await Promise.all(USERS.map(async (name) => {
    // Un agente dal telefono: le pagine senza le parti del portale stanno nello schermo
    const p = await pageOf(name, name === 'agente' ? { width: 375, height: 780, mobile: true } : undefined);
    check(!(await p.eval(INVITE)), `${name}: in Oggi nessun invito a collegare un account`, await p.eval("__t.text().match(/Collega il (tuo account|portale).{0,60}/)?.[0]"));
    const bad = [];
    for (const url of pages) {
      p.errors.length = 0;
      await p.goto(srv.base + url);
      // Le sezioni chiuse del menu e della pagina scrivono le loro voci solo aperte
      await p.eval("document.querySelectorAll('.app-sidebar nav button[aria-expanded=false], main button[aria-expanded=false]:not([aria-haspopup])').forEach((b) => b.click()); document.querySelectorAll('details').forEach((d) => { d.open = true; }); true");
      await p.settled();
      const words = await p.eval(WORDS);
      const over = await p.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
      if (words.length || p.errors.length || over > 1) bad.push(`${url}: ${[...words, ...p.errors, ...(over > 1 ? [`più larga di ${over} px`] : [])].join(' | ')}`);
    }
    check(bad.length === 0, `${name}: ${pages.length} pagine senza errori e senza la parola «portale»`, bad.join('\n     '));
    // Ricerca generale, menu in alto e l'indirizzo di prima
    await p.goto(`${srv.base}/pratiche/portale`);
    check(await p.eval('location.pathname') !== '/pratiche/portale', `${name}: l'indirizzo di Stato sul portale porta altrove`);
    await p.press('k', { ctrl: true });
    await p.until("!!document.querySelector('dialog[open] input')", 'ricerca aperta');
    const empty = await p.eval(WORDS);
    await p.eval("document.querySelector('dialog[open] input').focus(); true");
    await p.cmd('Input.insertText', { text: 'stato sul' });
    await p.settled();
    const all = await p.eval(WORDS);
    check([...empty, ...all].length === 0, `${name}: la ricerca non lo propone`, [...empty, ...all].join(' | '));
  }));
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  await srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'SENZA PORTALE E2E: TUTTO OK' : 'SENZA PORTALE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
