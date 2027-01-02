// Eliminazione di un modulo con i suoi dati: chi non può, modulo acceso o ancora in funzione, indirizzi strani, copia di sicurezza che non riesce,
// server chiuso di colpo in ogni punto, che cosa resta, la nuova importazione che riporta tutto, e la pagina. Dopo ogni rifiuto database e cartelle
// sono quelli di prima. Dati inventati: si elimina solo in cartelle temporanee create qui. Nessuna richiesta verso l'esterno.
// La pagina si prova su web/dist: prima va compilata (npm run build).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openBrowser } from './browser.mjs';
import { addPortalModule, adminSession, checker, MODULES_ON, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';
import { at, changed, differs, moduleData, noTemp, same, sql, state } from './module-data.mjs';

const c = checker();
const { check } = c;
const PORT = 3453;
const PASSWORD = 'AdminProva2027';
const FILE_PASSWORD = 'Finestra-Verde-88';
const UA = 'Elimina/1.0';
const now = '2026-02-01T08:00:00.000Z';
/** L'indirizzo parte com'è scritto: `fetch` toglierebbe «..». */
const rawStatus = (method, url, cookie) => new Promise((resolve, reject) => {
  const body = method === 'DELETE' ? JSON.stringify({ check: 'x', password: PASSWORD }) : '';
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers: { Cookie: cookie, 'User-Agent': UA, 'Content-Type': 'application/json', 'Content-Length': body.length } }, (res) => { res.resume(); res.on('end', () => { resolve(res.statusCode); }); });
  r.on('error', reject);
  r.end(body);
});
const CODE = `const rules = { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 };
export default { suppliers: [{ slug: 'alfa-inventata', name: 'Alfa Inventata', rules }, { slug: 'beta-inventata', name: 'Beta Inventata', rules }],
  portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };`;

const DIR = tempDataDir('wattly_elimina_');
let srv;
const start = async (env = {}) => { srv = startOrderly(DIR, PORT, { ...MODULES_ON, ...env }); await srv.ready(); };
const signedIn = async () => { const s = session(srv.base, UA); await s.login('admin', PASSWORD); return s; };
const MODULE = '/api/modules/lettore';
const summary = (who) => who.call('GET', `${MODULE}/removal`);
const remove = (who, seen, password = PASSWORD) => who.call('DELETE', MODULE, { check: seen, password });
const stateNow = () => state(DIR);
const listed = async (who) => (await who.call('GET', '/api/modules')).body.modules.find((m) => m.id === 'lettore');

try {
  // ==== Un modulo con ogni tipo di dato ====
  const portal = addPortalModule(DIR, { name: 'Portale Inventato', config: { contractPages: ['/pagina-pratiche'] } });
  fs.writeFileSync(at(DIR, 'moduli', 'lettore', 'index.js'), CODE);
  // Un altro modulo, spento, con un modello il cui nome contiene quello di un fornitore che se ne va
  fs.mkdirSync(at(DIR, 'moduli', 'zeta'), { recursive: true });
  fs.writeFileSync(at(DIR, 'moduli', 'zeta', 'modulo.json'), fs.readFileSync(at(DIR, 'moduli', 'lettore', 'modulo.json'), 'utf8').replaceAll('"lettore"', '"zeta"'));
  fs.writeFileSync(at(DIR, 'moduli', 'zeta', 'index.js'), "export default { pdaTemplates: [{ file: 'alfa-inventata-altrui.pdf' }] };");
  fs.mkdirSync(at(DIR, 'templates', 'pda'), { recursive: true });
  for (const f of ['alfa-inventata-sua.pdf', 'alfa-inventata-altrui.pdf']) fs.writeFileSync(at(DIR, 'templates', 'pda', f), f);
  await start();
  let A = await adminSession(srv.base, UA);
  const manager = (await A.call('POST', '/api/roles', { name: 'Impostazioni sole', permissions: ['settings.manage'] })).body.role.id;
  const people = [['anna', await roleId(A, 'agent')], ['ufficio', await roleId(A, 'backoffice')], ['gestore', manager]];
  for (const [name, role] of people) await A.call('POST', '/api/users', { username: name, password: 'Provvisoria1', nome: name, cognome: 'Prova', email: `${name}@example.com`, roleId: role });
  await A.call('PUT', `/api/portal/${portal}/account`, { username: 'utente-mio', password: 'parola-del-portale', savePassword: true, autoSync: true });
  for (const [f, text] of [['modulistica/prova/a.pdf', 'documento-a'], ['modulistica/prova/b.pdf', 'documento-b'], ['modulistica/prova/beta.pdf', 'documento-beta'], ['portale/piano.pdf', 'piano'], ['uploads/fornitori/visura.pdf', 'visura']]) {
    fs.mkdirSync(path.dirname(at(DIR, f)), { recursive: true });
    fs.writeFileSync(at(DIR, f), text);
  }
  // C'è già: un tentativo interrotto può lasciarla vuota, e non è una differenza
  fs.mkdirSync(at(DIR, 'uploads', '_eliminati', 'fornitori'), { recursive: true });
  sql(DIR, (d) => {
    const id = (q, v) => d.prepare(q).get(v).id;
    const add = (table, known) => {
      const cols = d.prepare(`PRAGMA table_info(${table})`).all().filter((x) => x.name in known || (x.notnull && x.dflt_value === null && !x.pk)).map((x) => [x.name, x.name in known ? known[x.name] : /INT|REAL/.test(x.type) ? 1 : x.name.endsWith('_at') ? now : 'PROVA']);
      return Number(d.prepare(`INSERT INTO ${table} (${cols.map(([n]) => n).join()}) VALUES (${cols.map(() => '?').join()})`).run(...cols.map(([, v]) => v)).lastInsertRowid);
    };
    const anna = id('SELECT id FROM users WHERE username = ?', 'anna');
    const [alfa, beta] = ['alfa-inventata', 'beta-inventata'].map((s) => id('SELECT id FROM suppliers WHERE slug = ?', s));
    const agency = add('agencies', { name: 'AGENZIA INVENTATA', portal_id: portal });
    const client = add('clients', { assigned_agent_id: anna });
    const contract = add('contracts', { client_id: client, assigned_agent_id: anna, supplier_id: beta, commodity: 'LUCE', crm_contract_code: 'COD-777' });
    add('agent_mandates', { user_id: anna, supplier_id: null, agency_id: agency });
    for (const [s, slug] of [[alfa, 'alfa-inventata'], [beta, 'beta-inventata']]) {
      add('affiliation_supplier_rules', { agency_id: agency, supplier_id: s, rules_json: '{"maxAgeYears":70}' });
      add('territorial_rules', { supplier_slug: slug, rule_kind: 'comuni', comune_display: `Comune ${slug}`, provincia: 'MN' });
    }
    add('modulistica_items', { supplier_label: 'Alfa Inventata', supplier_slug: 'alfa-inventata', folder_path: 'x', file_name: 'Condizioni.pdf', category: 'CTE', is_local: 1, local_path: 'prova/a.pdf', portal_id: portal });
    add('modulistica_items', { supplier_label: 'Alfa Inventata', supplier_slug: 'alfa-inventata', folder_path: 'x', file_name: 'Listino.pdf', category: 'CTE', is_local: 1, local_path: 'prova/b.pdf', portal_id: null });
    add('modulistica_items', { supplier_label: 'Beta Inventata', supplier_slug: 'beta-inventata', folder_path: 'x', file_name: 'Beta.pdf', category: 'CTE', is_local: 1, local_path: 'prova/beta.pdf', portal_id: null });
    add('commission_plans', { portal_id: portal, user_id: anna, gestore: 'Alfa Inventata', offerta: 'Offerta 1', importo: 12.5, pdf_path: 'piano.pdf' });
    const line = { portal_id: portal, user_id: anna, tipologia: 'Luce', stato: 'OK', data_pagamento: '2026-01-31', first_seen_at: now, check_contract_id: null };
    add('portal_contracts', { ...line, line_key: 'r1', contract_code: 'COD-777', provvigione: 30, contract_id: contract, client_id: client });
    add('portal_contracts', { ...line, line_key: 'r2', contract_code: 'COD-778', provvigione: 40, contract_id: null, client_id: null });
    add('record_files', { supplier_id: alfa, stored_path: 'fornitori/visura.pdf' });
  });

  // ==== Acceso, poi spento ma ancora in funzione ====
  const off = async () => A.call('PUT', MODULE, { enabled: false });
  const on = await summary(A);
  check(on.status === 409 && on.body.error.includes('acceso') && (await remove(A, 'x')).status === 409 && (await listed(A)).removable === false, 'modulo acceso: rifiutato, e la pagina non lo propone', JSON.stringify(on.body));
  await off();
  const running = await summary(A);
  check(running.status === 409 && running.body.error.includes('riavvia') && (await remove(A, 'x')).status === 409 && (await listed(A)).removable === false, 'spento ma ancora in funzione: prima si riavvia', JSON.stringify(running.body));
  await srv.stop();
  await start();
  A = await signedIn();
  check((await listed(A)).removable === true, 'dopo il riavvio si può eliminare');

  // ==== Riepilogo ====
  const full = stateNow();
  const seen = await summary(A);
  check(seen.status === 200 && same(seen.body.counts, { accounts: 1, rows: 2, plans: 1, documents: 3, agencyRules: 1, zones: 1, suppliers: 1, portals: 1 }) && same(seen.body.kept, ['BETA INVENTATA']), 'riepilogo: quantità giuste, il fornitore usato resta', JSON.stringify(seen.body));
  check(!same(seen.body.totals.before, seen.body.totals.after) && !changed(full, stateNow()) && noTemp(DIR), 'riepilogo: totali prima e dopo, e niente è cambiato', JSON.stringify([seen.body.totals, changed(full, stateNow())]));

  // ==== Rifiuti ====
  const denied = [];
  for (const [name] of people) {
    const s = session(srv.base, `Elimina-${name}`);
    await s.login(name, 'Provvisoria1', `Definitiva-${name}-1`);
    denied.push((await summary(s)).status, (await remove(s, seen.body.check, `Definitiva-${name}-1`)).status);
  }
  const quiet = stateNow();
  check(same(denied, [403, 403, 403, 403, 403, 403]), 'agente, backoffice e un ruolo con «Impostazioni»: 403', denied.join());
  const json = { 'Content-Type': 'application/json', 'User-Agent': UA };
  const foreign = await fetch(`${srv.base}${MODULE}`, { method: 'DELETE', headers: { ...json, Cookie: A.cookie, Origin: 'https://altro.example.com' }, body: JSON.stringify({ check: seen.body.check, password: PASSWORD }) });
  const unknown = await fetch(`${srv.base}${MODULE}`, { method: 'DELETE', headers: json, body: '{}' });
  check(foreign.status === 403 && unknown.status === 401, 'da un altro sito e senza accesso: rifiutato', `${foreign.status} ${unknown.status}`);
  const wrong = await remove(A, seen.body.check, 'sbagliata');
  const old = await remove(A, 'impronta-vecchia');
  check(wrong.status === 400 && wrong.body.field === 'password' && old.status === 409 && old.body.code === 'RIEPILOGO_CAMBIATO' && (await A.call('DELETE', MODULE, {})).status === 400, 'password sbagliata, riepilogo vecchio, dati mancanti: rifiutati', JSON.stringify([wrong.body, old.body]));
  const strange = [];
  for (const id of ['..', '%2e%2e', '..%2fmodulistica', '..%5cuploads', 'lettore%2f..', 'lettore%5c..%5c..%5cuploads', 'LETTORE', 'lettore%20', 'lettore.', 'altro', 'C%3a', '%00', '__proto__', 'x'.repeat(300)]) {
    // Con fetch «..» sparirebbe prima di partire
    for (const [method, tail] of [['DELETE', ''], ['GET', '/removal']]) strange.push([id, await rawStatus(method, `/api/modules/${id}${tail}`, A.cookie)]);
  }
  check(strange.every(([, s]) => s === 404 || s === 400), 'indirizzi strani: nessuno vale', JSON.stringify(strange.filter(([, s]) => s !== 404 && s !== 400)));
  const backupDir = `${DIR}_backup`;
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.writeFileSync(backupDir, 'un file al posto della cartella');
  const noBackup = await remove(A, seen.body.check);
  fs.rmSync(backupDir);
  check(noBackup.status === 500 && noBackup.body.error.includes('non si elimina niente'), 'copia di sicurezza non riuscita: non si elimina', JSON.stringify(noBackup.body));

  // Un file che sta arrivando: le due cose non vanno insieme
  let finish;
  const slow = fetch(`${srv.base}/api/modules/import`, { method: 'POST', duplex: 'half', headers: { 'Content-Type': 'application/octet-stream', 'User-Agent': UA, Cookie: A.cookie }, body: new ReadableStream({ start(s) { s.enqueue(Buffer.from('non sono un modulo')); finish = () => s.close(); } }) });
  for (let i = 0; i < 100 && noTemp(DIR); i++) await new Promise((r) => { setTimeout(r, 50); });
  const busy = await remove(A, seen.body.check);
  finish();
  await slow;
  check(busy.status === 409 && busy.body.error.includes('importazione'), 'durante un\'importazione: rifiutato', JSON.stringify(busy.body));
  check(!changed(quiet, stateNow()) && noTemp(DIR), 'dopo i rifiuti database e cartelle sono quelli di prima', changed(quiet, stateNow()));

  // ==== Esportazione, poi server chiuso di colpo in ogni punto ====
  const exported = await A.call('POST', `${MODULE}/export`, { groups: ['regole', 'documenti', 'impostazioni', 'pratiche', 'accesso'], filePassword: FILE_PASSWORD, filePasswordAgain: FILE_PASSWORD, password: PASSWORD });
  check(exported.status === 200, 'esportato da spento', JSON.stringify(exported.status));
  const source = moduleData(DIR, 'admin');
  const others = () => sql(DIR, (d) => ['clients', 'contracts', 'agent_mandates', 'users'].map((t) => d.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r, last_login_at: 0, updated_at: 0 }))));
  const were = others();
  const gone = () => sql(DIR, (d) => ['portals', 'portal_accounts', 'portal_contracts', 'commission_plans', 'portal_sync_runs', 'record_files', 'removed_suppliers', 'supplier_module_rules'].filter((t) => d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n > 0));
  // Spostamenti: tre file, l'allegato del fornitore, la cartella
  for (const point of ['nota', 'spostamento 1', 'spostamento 3', 'spostamento 4', 'spostamento 5', 'prima del commit', 'dopo il commit']) {
    await srv.stop();
    await start({ WATTLY_MODULE_STOP: point });
    A = await signedIn();
    const was = stateNow();
    const s = await summary(A);
    const answer = await remove(A, s.body.check).then((r) => `${r.status} ${JSON.stringify(r.body)}`, () => 'chiuso');
    await Promise.race([srv.exited, new Promise((r) => { setTimeout(r, 5000); })]);
    await start();
    A = await signedIn();
    const done = point === 'dopo il commit';
    const ok = done ? !fs.existsSync(at(DIR, 'moduli', 'lettore')) && !gone().length : !changed(was, stateNow());
    check(answer === 'chiuso' && noTemp(DIR) && ok, `chiuso di colpo, «${point}»: al riavvio ${done ? 'l\'eliminazione è completa' : 'è tutto come prima'}`, JSON.stringify([answer, done ? gone() : changed(was, stateNow())]));
  }

  // ==== Che cosa resta ====
  const files = (d) => fs.readdirSync(at(DIR, d), { recursive: true }).map(String).filter((f) => f.endsWith('.pdf')).map((f) => f.replaceAll('\\', '/')).sort();
  check(same(others(), were), 'clienti, pratiche, mandati e utenti: identici');
  const rest = sql(DIR, (d) => [d.prepare('SELECT slug, module_id FROM suppliers').all(), d.prepare('SELECT supplier_slug AS s FROM territorial_rules').all(), d.prepare('SELECT file_name AS f FROM modulistica_items').all(), d.prepare("SELECT name, portal_id FROM agencies WHERE name = 'AGENZIA INVENTATA'").all()]);
  check(same(rest, [[{ slug: 'beta-inventata', module_id: null }], [{ s: 'beta-inventata' }, { s: 'beta-inventata' }], [{ f: 'Beta.pdf' }], [{ name: 'AGENZIA INVENTATA', portal_id: null }]]), 'il fornitore usato è dell\'utente, con le zone di ognuna delle due agenzie e il documento; l\'agenzia resta', JSON.stringify(rest));
  check(files('templates/pda').filter((f) => f.includes('alfa-inventata')).join() === 'alfa-inventata-altrui.pdf', 'modelli PDA: tolto il suo, tenuto quello di un altro modulo spento', JSON.stringify(files('templates/pda')));
  fs.rmSync(at(DIR, 'moduli', 'zeta'), { recursive: true });
  check(same([files('modulistica'), files('portale'), files('uploads')], [['prova/beta.pdf'], [], ['_eliminati/fornitori/visura.pdf']]), 'file: tolti i suoi, tenuti gli altri', JSON.stringify([files('modulistica'), files('portale'), files('uploads')]));
  check(!(await listed(A)) && (await summary(A)).status === 404 && (await remove(A, 'x')).status === 404, 'il modulo non si vede più, eliminarlo di nuovo: non trovato');

  // ==== Importato di nuovo ====
  const importAgain = async () => {
    const up = await (await fetch(`${srv.base}/api/modules/import`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'User-Agent': UA, Cookie: A.cookie }, body: exported.body })).json();
    const o = await A.call('POST', '/api/modules/import/open', { code: up.code, filePassword: FILE_PASSWORD });
    const p = await A.call('POST', '/api/modules/import/preview', { code: up.code, choices: { ...o.body.choices, keep: 'file' } });
    return A.call('POST', '/api/modules/import/confirm', { code: up.code, choices: p.body.choices, check: p.body.check, password: PASSWORD });
  };
  const again = await importAgain();
  check(again.status === 200, 'lo stesso file si importa di nuovo', JSON.stringify(again.body.error));
  await A.call('PUT', MODULE, { enabled: true });
  await srv.stop();
  await start();
  A = await signedIn();
  const back = moduleData(DIR, 'admin');
  check(!differs(source, back), 'eliminato, importato e acceso: fornitori, regole, zone, portale, CTE, piani, righe e accesso di prima', differs(source, back));

  // ==== Pagina ====
  const browser = await openBrowser();
  try {
    for (const [width, height, mobile] of [[1920, 1080, false], [375, 760, true]]) {
      await off();
      await srv.stop();
      await start();
      const page = await browser.newPage({ width, height, mobile });
      const looks = async (what) => {
        const wide = await page.eval("[document.documentElement.scrollWidth - innerWidth, Math.max(...[...document.querySelectorAll('dialog[open] *')].map((e) => e.scrollWidth - e.clientWidth && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr-only') ? e.scrollWidth - e.clientWidth : 0), 0)]");
        const contrast = await page.eval('__t.lowContrast()');
        check(wide[0] <= 0 && wide[1] <= 1 && !contrast.length, `${width} px, ${what}: niente esce di lato, testi leggibili`, JSON.stringify([wide, contrast]));
        if (process.env.SCREENSHOTS) await page.screenshot(path.join(process.env.SCREENSHOTS, `elimina-${width}-${what}.png`));
      };
      await page.signIn(srv.base, 'admin', PASSWORD);
      await page.goto(`${srv.base}/impostazioni/moduli`);
      await page.see('Lettore di prova');
      await looks('elenco');
      await page.click('css', 'button[aria-label="Elimina Lettore di prova"]');
      await page.see('Che cosa si elimina');
      await page.see('Beta Inventata');
      await page.see('Cambiano i totali delle provvigioni');
      const rows = await page.eval("[...document.querySelectorAll('dialog[open] [data-count]')].map((x) => x.textContent).join(' | ')");
      check(rows.includes('Pratiche lette dal portale: 2') && !/undefined|: 0/.test(rows), `${width} px: quantità per tipo`, rows);
      await looks('riepilogo');
      await page.click('css', '#module-remove-form button');
      await page.until("document.querySelectorAll('dialog[open]').length === 2", 'pannello di esportazione aperto sopra');
      await page.eval("[...document.querySelectorAll('dialog[open]')].at(-1).querySelector('button').click()");
      await page.until("document.querySelectorAll('dialog[open]').length === 1", 'pannello di esportazione chiuso');
      await page.fill('La tua password di Wattly', 'sbagliata');
      await page.click('css', 'button[form=module-remove-form]');
      await page.until("!!document.querySelector('#module-remove-form [aria-invalid=true]')", 'errore sotto la password');
      check(fs.existsSync(at(DIR, 'moduli', 'lettore')), `${width} px: con la password sbagliata il modulo resta`);
      // I dati cambiano mentre si guarda: il riepilogo si ricarica
      sql(DIR, (d) => { d.exec("DELETE FROM portal_contracts WHERE line_key = 'r2'"); });
      await page.fill('La tua password di Wattly', PASSWORD);
      await page.click('css', 'button[form=module-remove-form]');
      await page.see('I dati sono cambiati dopo il riepilogo');
      await page.see('Pratiche lette dal portale: 1');
      await looks('cambiato');
      await page.click('css', 'button[form=module-remove-form]');
      await page.see('eliminato.');
      await page.until("!document.querySelector('dialog[open]') && !document.querySelector('button[aria-label=\"Elimina Lettore di prova\"]')", 'modulo sparito dall\'elenco');
      check(!fs.existsSync(at(DIR, 'moduli', 'lettore')), `${width} px: eliminato dalla pagina`);
      await looks('fine');
      await page.goto(`${srv.base}/impostazioni/dati#registro`);
      await page.see('Fornitori: 1');
      await looks('registro');
      // «Password sbagliata» e «riepilogo cambiato» sono risposte volute, non errori della pagina
      const errors = page.errors.filter((e) => !/40[09]/.test(e));
      check(!errors.length, `${width} px: nessun errore nella pagina`, errors.join('; '));
      A = await signedIn();
      if (!mobile) { const r = await importAgain(); check(r.status === 200, 'importato di nuovo per la seconda larghezza', JSON.stringify(r.body.error)); await A.call('PUT', MODULE, { enabled: true }); await srv.stop(); await start(); A = await signedIn(); }
    }
  } finally { await browser.close(); }

  const log = sql(DIR, (d) => d.prepare("SELECT method, path, status, user_name AS who FROM audit_log WHERE method = 'DELETE' ORDER BY id").all().map((x) => ({ ...x })));
  const good = log.filter((x) => x.status === 200);
  // Due documenti: l'allegato del fornitore non si esporta, quindi non era tornato
  check(good.length === 2 && good.every((x) => x.who && x.path === `${MODULE}?versione=1.0.0&eliminati=accounts:1,rows:1,plans:1,documents:2,agencyRules:1,zones:1,suppliers:1,portals:1`), 'registro attività: chi, modulo, versione e quantità', JSON.stringify(log.slice(-6)));
  check(noTemp(DIR), 'alla fine nessun file provvisorio');
} catch (e) { console.error('ERR ', e); c.fail(); } finally {
  await srv?.stop();
  await removeData(DIR);
}
console.log(c.ok ? 'ELIMINAZIONE DEL MODULO E2E: TUTTO OK' : 'ELIMINAZIONE DEL MODULO E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
