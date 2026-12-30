// Eliminazioni (utenti, portali, fornitori, note), documenti di mandati e fornitori, modifica dei fornitori, controlli dei campi e VIES.
// Cartella dati temporanea e VIES finto su questo PC: nessuna partita IVA esce. Uso: node tests/records_e2e.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { addPortalModule, adminSession, checker, localDay, MODULES_ON, removeData, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const vies = { asked: [], reply: { valid: true, name: 'ALFA PROVA SRL', address: 'VIA ROMA 1 \n37121 VERONA VR' } };
const viesServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => { vies.asked.push(JSON.parse(body)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(vies.reply)); });
});
await new Promise((ok) => viesServer.listen(0, '127.0.0.1', ok));

const DATA = tempDataDir('wattly_archivi_');
const ENV = { ...MODULES_ON, WATTLY_VIES_URL: `http://127.0.0.1:${viesServer.address().port}/` };
const site = { name: 'Portale Password', baseUrl: 'https://vecchio.example.com', config: { loginPath: '/login' } };
const pid = addPortalModule(DATA, site);
let srv = startServer(DATA, 3424, ENV);
const c = checker();
const { check } = c;
const query = (sql, ...params) => { const db = new DatabaseSync(path.join(DATA, 'wattly.db'), { readOnly: true }); try { return db.prepare(sql).all(...params); } finally { db.close(); } };

try {
  await srv.ready();
  let A = await adminSession(srv.base, 'Archivi/1.0');
  const agent = async (username) => {
    const id = (await A.call('POST', '/api/users', { profileUnlocked: true, username, fullName: `Agente ${username}`, password: 'Provvisoria1' })).body.user?.id;
    const s = session(srv.base); await s.login(username, 'Provvisoria1', 'AgenteProva2027');
    return Object.assign(s, { id: id ?? query('SELECT id FROM users WHERE username = ?', username)[0].id });
  };
  const [U1, U2] = [await agent('uno'), await agent('due')];
  const refused = async (what, call, field, status = 400) => { const r = await call; check(r.status === status && r.body.field === field, `rifiutato: ${what}`, `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`); };

  // Un elenco esportato dalla pagina: testo e numeri come scritti, una formula resta testo, dati malformati rifiutati
  const list = { name: 'Elenco: [prova]/1', format: 'csv', columns: ['Nome', 'Importo'], rows: [['=1+1', 12.5], ['Rossi; "M"', null]] };
  const csv = await fetch(`${srv.base}/api/io/export/table`, { method: 'POST', headers: { ...U1.headers?.(), 'Content-Type': 'application/json' }, body: JSON.stringify(list) });
  check(csv.status === 401, 'esporta elenco: serve l\'accesso', csv.status);
  const sent = await U1.call('POST', '/api/io/export/table', list);
  check(sent.status === 200 && String(sent.body?.text ?? sent.body).includes('"\'=1+1";"12,5"'), 'esporta elenco: la formula resta testo, l\'importo ha la virgola', JSON.stringify(sent.body).slice(0, 200));
  for (const bad of [{ ...list, rows: [['una sola']] }, { ...list, columns: [] }, { ...list, rows: [[{ a: 1 }, 1]] }]) check((await U1.call('POST', '/api/io/export/table', bad)).status === 400, 'esporta elenco: dati malformati rifiutati');

  // Controlli dell'anagrafica: solo su ciò che è nuovo o cambiato
  const cl = (await U1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIO' })).body.client;
  check(cl.consensoPrivacy === false || cl.consensoPrivacy === 0, 'privacy: il consenso non si presume', cl.consensoPrivacy);
  const put = (b) => U1.call('PUT', `/api/clients/${cl.id}`, b);
  await refused('email', put({ email: 'non-una-email' }), 'email');
  await refused('telefono', put({ cellulare: 'abc' }), 'cellulare');
  await refused('CAP', put({ residenzaCap: '12' }), 'residenzaCap');
  await refused('provincia che non c\'è', put({ residenzaProv: 'ZZ' }), 'residenzaProv');
  await refused('data che non c\'è', put({ birthDate: '2026-02-31' }), 'birthDate');
  await refused('nascita nel futuro', put({ birthDate: localDay(5) }), 'birthDate');
  await refused('documento scaduto prima del rilascio', put({ docRilascio: '2026-01-01', docScadenza: '2020-01-01' }), 'docScadenza');
  await refused('SDI', put({ sdi: 'abc' }), 'sdi');
  await refused('tipo di cliente', put({ clientType: 'PIPPO' }), 'clientType');
  const w = new DatabaseSync(path.join(DATA, 'wattly.db'));
  w.exec('PRAGMA busy_timeout = 5000;');
  w.prepare('UPDATE clients SET email = ? WHERE id = ?').run('vecchia-errata', cl.id);
  w.close();
  check((await put({ email: 'vecchia-errata', notes: 'x' })).status === 200, 'valore vecchio non toccato: la scheda si salva lo stesso');
  const estero = await put({ residenzaComune: 'LUGANO', residenzaProv: 'EE', residenzaCap: '6900', email: 'mario@example.com' });
  check(estero.status === 200, 'residenza all\'estero: CAP non italiano ammesso', JSON.stringify(estero.body).slice(0, 160));

  // Controlli della pratica
  const alfa = (await A.call('POST', '/api/suppliers', { name: 'Alfa Prova', partitaIva: 'IT12345678903', email: 'Info@Example.com' })).body.supplier;
  const contract = (b) => U1.call('POST', '/api/contracts', { clientId: cl.id, supplierId: alfa.id, commodity: 'LUCE', ...b });
  await refused('scadenza prima dell\'attivazione', contract({ activationDate: '2026-06-01', expiryDate: '2020-01-01' }), 'expiryDate');
  await refused('stato inventato', contract({ status: 'PIPPO' }), 'status');
  await refused('data scritta a parole', contract({ activationDate: 'domani' }), 'activationDate');
  await refused('durata negativa', contract({ durationMonths: -5 }), 'durationMonths');
  const k = (await contract({ status: 'BOZZA' })).body.contract;
  check(k.supplierName === 'Alfa Prova', 'nome del fornitore preso dall\'elenco', k.supplierName);

  // Fornitore: recapiti, nome nuovo anche nelle pratiche, regole
  const sup = async (id) => (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === id);
  check((await sup(alfa.id)).partitaIva === '12345678903' && (await sup(alfa.id)).email === 'info@example.com', 'fornitore: recapiti in forma standard');
  await refused('P.IVA del fornitore', A.call('PUT', `/api/suppliers/${alfa.id}`, { partitaIva: '123' }), 'partitaIva');
  check((await U1.call('PUT', `/api/suppliers/${alfa.id}`, { name: 'X' })).status === 403, 'fornitore: l\'agente non lo modifica');
  await A.call('PUT', `/api/suppliers/${alfa.id}`, { name: 'Alfa Nuova', rules: { excludedRegions: ['SICILIA'], maxAgeYears: 80, excludedCaps: [' 90100 ', ''] } });
  const renamed = await sup(alfa.id);
  check(renamed.name === 'Alfa Nuova' && renamed.rules.name === 'Alfa Nuova' && renamed.rules.maxAgeYears === 80 && renamed.rules.excludedCaps.join() === '90100' && renamed.rules.allowedProfiles.length > 0 && !JSON.stringify(renamed.rules).includes('ancora da completare'), 'fornitore: nome e regole modificati, le altre regole restano', JSON.stringify(renamed.rules));
  check((await U1.call('GET', `/api/clients/${cl.id}`)).body.contracts[0].supplierName === 'Alfa Nuova', 'fornitore: nome nuovo nelle pratiche');
  await refused('regola con un valore che non c\'è', A.call('PUT', `/api/suppliers/${alfa.id}`, { rules: { excludedRegions: ['ATLANTIDE'] } }), 'excludedRegions');
  check((await A.call('DELETE', `/api/suppliers/${alfa.id}`)).status === 409, 'fornitore con pratiche: non si elimina');

  // Documenti: permessi, file, scadenza in Oggi e nello Scadenzario
  const agency = (await U1.call('POST', '/api/mandates/agencies', { name: 'Agenzia Prova', partitaIva: '12345678903' })).body.agency;
  await refused('P.IVA dell\'agenzia', U1.call('PUT', `/api/mandates/agencies/${agency.id}`, { partitaIva: '123' }), 'partitaIva');
  const mandate = (await U1.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, endDate: localDay(20) })).body.mandate;
  const send = (who, owner, id, name = 'lettera.pdf', extra = {}) => {
    const f = new FormData();
    for (const [key, v] of Object.entries(extra)) f.append(key, v);
    f.append('files', new Blob(['%PDF-1.4 prova']), name);
    return who.call('POST', `/api/record-files?owner=${owner}&ownerId=${id}`, f);
  };
  const up = await send(U1, 'mandate', mandate.id, 'lettera.pdf', { expiryDate: localDay(10), category: 'LETTERA_INCARICO' });
  check(up.status === 201, 'documento del mandato caricato', JSON.stringify(up.body));
  const fileId = up.body.ids[0];
  check((await send(U2, 'mandate', mandate.id)).status === 404 && (await U2.call('GET', `/api/record-files/${fileId}/view`)).status === 404, 'mandato di un altro agente: né caricare né leggere');
  check((await send(U1, 'supplier', alfa.id)).status === 403 && (await send(A, 'supplier', alfa.id)).status === 201 && (await U1.call('GET', `/api/record-files?owner=supplier&ownerId=${alfa.id}`)).body.files.length === 1, 'documenti del fornitore: li leggono tutti, li carica chi gestisce i fornitori');
  check((await send(U1, 'mandate', mandate.id, 'pagina.html')).status === 400, 'formato non ammesso');
  await refused('scadenza del documento', send(U1, 'mandate', mandate.id, 'x.pdf', { expiryDate: 'domani' }), 'expiryDate');
  const stored = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length : 0);
  check(stored(path.join(DATA, 'uploads', 'mandati')) === 1, 'caricamenti rifiutati: nessun file rimasto');
  const view = await U1.call('GET', `/api/record-files/${fileId}/view`);
  check(view.status === 200 && view.headers.get('content-type') === 'application/pdf', 'documento aperto');
  const today = (await U1.call('GET', '/api/dashboard/today')).body;
  const plan = (await U1.call('GET', '/api/contracts?onlySchedule=1')).body;
  check(today.mandates.length === 1 && today.recordFiles.length === 1 && plan.mandates.length === 1 && plan.recordFiles[0].name === 'lettera.pdf', 'mandato e documento in scadenza: in Oggi e nello Scadenzario', JSON.stringify([today.mandates, today.recordFiles]));
  check((await U2.call('GET', '/api/dashboard/today')).body.mandates.length === 0, 'gli altri agenti non li vedono');
  await refused('scadenza cambiata con una data sbagliata', U1.call('PATCH', `/api/record-files/${fileId}`, { category: 'ALTRO', expiryDate: 'domani' }), 'expiryDate');
  check(query('SELECT category FROM record_files WHERE id = ?', fileId)[0].category === 'LETTERA_INCARICO', 'documento: con una data sbagliata non cambia nemmeno il tipo');
  await U1.call('PATCH', `/api/record-files/${fileId}`, { expiryDate: localDay(300) });
  check((await U1.call('GET', '/api/dashboard/today')).body.recordFiles.length === 0, 'scadenza spostata: non è più in Oggi');
  check((await U1.call('DELETE', `/api/record-files/${fileId}`)).status === 200 && stored(path.join(DATA, 'uploads', 'mandati')) === 0 && stored(path.join(DATA, 'uploads', '_eliminati')) === 1, 'documento eliminato: file messo da parte');

  // Chi segue tutto vede anche i documenti di agenzie e fornitori senza mandato, con il loro nome
  const lone = { agency: (await A.call('POST', '/api/mandates/agencies', { name: 'Agenzia Senza Mandato' })).body.agency, supplier: (await A.call('POST', '/api/suppliers', { name: 'Fornitore Senza Mandato' })).body.supplier };
  const loneFiles = [];
  for (const [kind, x] of Object.entries(lone)) loneFiles.push(...(await send(A, kind, x.id, `${kind}.pdf`, { expiryDate: localDay(5) })).body.ids);
  const owners = async (who, url) => (await who.call('GET', url)).body.recordFiles.map((f) => f.owner).sort().join();
  const seenBy = [await owners(A, '/api/dashboard/today'), await owners(A, '/api/contracts?onlySchedule=1')];
  check(seenBy.every((x) => x.includes('Agenzia Senza Mandato') && x.includes('Fornitore Senza Mandato')), 'documenti in scadenza di agenzie e fornitori senza mandato, con il nome', JSON.stringify(seenBy));
  check(!(await owners(U2, '/api/dashboard/today')).includes('Senza Mandato'), 'l\'agente che non li segue non li vede');
  for (const id of loneFiles) await A.call('DELETE', `/api/record-files/${id}`);
  await A.call('DELETE', `/api/suppliers/${lone.supplier.id}`);

  // Unione: pratiche e documenti passano, il doppione non torna
  const doppio = (await A.call('POST', '/api/suppliers', { name: 'Alfa Doppio' })).body.supplier;
  await send(A, 'supplier', doppio.id, 'listino.pdf');
  check((await A.call('POST', `/api/suppliers/${doppio.id}/merge-into/${alfa.id}`)).status === 200 && (await A.call('GET', `/api/record-files?owner=supplier&ownerId=${alfa.id}`)).body.files.length === 2, 'unione: i documenti passano al fornitore che resta');
  const solo = (await A.call('POST', '/api/suppliers', { name: 'Da Eliminare' })).body.supplier;
  // `canDelete` dice in anticipo ciò che DELETE accetta, e solo a chi gestisce i fornitori
  const deletable = async (who) => (await who.call('GET', '/api/suppliers')).body.suppliers.filter((s) => s.canDelete).map((s) => s.id);
  const [byAdmin, byAgent] = [await deletable(A), await deletable(U1)];
  check(byAdmin.includes(solo.id) && !byAdmin.includes(alfa.id) && (await A.call('DELETE', `/api/suppliers/${alfa.id}`)).status === 409 && byAgent.length === 0, 'fornitori eliminabili: non quelli in uso, nessuno per un agente', JSON.stringify([byAdmin, byAgent]));
  await send(A, 'supplier', solo.id, 'listino.pdf');
  check((await A.call('DELETE', `/api/suppliers/${solo.id}`)).status === 200 && !(await sup(solo.id)) && query('SELECT 1 FROM record_files WHERE supplier_id = ?', solo.id).length === 0, 'fornitore senza pratiche eliminato con i suoi documenti');
  // Fornitore usato solo da un livello provvigionale di un mandato: non si elimina finché il livello c'è (#291)
  const soloLiv = (await A.call('POST', '/api/suppliers', { name: 'Con Solo Livello' })).body.supplier;
  const livMandate = (await U1.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: lone.agency.id, levels: [{ supplierId: soloLiv.id, level: 'L1' }] })).body.mandate;
  const delLiv = await A.call('DELETE', `/api/suppliers/${soloLiv.id}`);
  check(!(await deletable(A)).includes(soloLiv.id) && delLiv.status === 409 && delLiv.body.code === 'FORNITORE_IN_USO' && query('SELECT 1 FROM mandate_levels WHERE supplier_id = ?', soloLiv.id).length === 1, 'fornitore con solo un livello del mandato: non si elimina e il livello resta', `${delLiv.status} ${JSON.stringify(delLiv.body)}`);
  await U1.call('PUT', `/api/mandates/${livMandate.id}`, { levels: [] });
  check((await deletable(A)).includes(soloLiv.id) && (await A.call('DELETE', `/api/suppliers/${soloLiv.id}`)).status === 200, 'tolto il livello del mandato, il fornitore si elimina');
  await U1.call('DELETE', `/api/mandates/${livMandate.id}`);

  // Utente e portale
  check((await A.call('DELETE', `/api/users/${U1.id}`)).status === 409, 'utente con clienti: non si elimina');
  check((await U1.call('DELETE', `/api/users/${U2.id}`)).status === 403, 'l\'agente non elimina utenti');
  const own = (await U2.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: alfa.id })).body.mandate;
  await send(U2, 'mandate', own.id);
  check((await A.call('DELETE', `/api/users/${U2.id}`)).status === 200 && (await U2.call('GET', '/api/auth/me')).status === 401 && stored(path.join(DATA, 'uploads', 'mandati')) === 0, 'utente senza clienti eliminato: accesso chiuso, documenti messi da parte');
  const me = query("SELECT id FROM users WHERE username = 'admin'")[0].id;
  check((await A.call('DELETE', `/api/users/${me}`)).status === 400, 'non ci si elimina da soli');
  check((await A.call('PUT', '/api/portal/admin/portals/999999', { name: 'Inesistente', baseUrl: 'https://crm.example.com' })).status === 404, 'portale inesistente: 404');
  // Portale su un altro sito: le password salvate si cancellano, l'accesso resta
  const setSecret = () => {
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, created_at, updated_at) VALUES (?, ?, 'agente', 'v1:prova', '2026-12-24', '2026-12-24') ON CONFLICT(user_id, portal_id) DO UPDATE SET secret_enc = 'v1:prova', last_error = NULL").run(U1.id, pid);
    db.close();
  };
  const access = () => query('SELECT username, secret_enc, last_error FROM portal_accounts WHERE portal_id = ?', pid)[0];
  setSecret();
  const same = await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...site, name: 'Portale Rinominato', baseUrl: 'https://VECCHIO.example.com/crm/' });
  check(same.status === 200 && same.body.passwordsRemoved === 0 && access().secret_enc === 'v1:prova', 'portale: stesso sito, le password restano', JSON.stringify(same.body));
  const other = await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...site, baseUrl: 'https://nuovo.example.com' });
  check(other.body.passwordsRemoved === 1 && access().secret_enc === null && access().username === 'agente' && access().last_error.includes('riscrivi la password'), 'portale: altro sito, password cancellate e agente avvisato', JSON.stringify([other.body, access()]));
  const mine = (await U1.call('GET', '/api/portal')).body.portals.find((p) => p.id === pid)?.account;
  check(mine?.hasSavedPassword === false && (await U1.call('POST', `/api/portal/${pid}/sync`, {})).body.code === 'PASSWORD_REQUIRED', 'portale: senza password nessun aggiornamento');
  setSecret();
  const elsewhere = await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...site, baseUrl: 'https://nuovo.example.com', config: { loginPath: 'https://altrove.example.com/login' } });
  check(elsewhere.body.passwordsRemoved === 1 && access().secret_enc === null, 'portale: pagina di accesso su un altro sito, password cancellate', JSON.stringify(elsewhere.body));
  // Senza le pagine nella richiesta restano quelle salvate, con l'orario; mandate, le sostituiscono tutte
  const kept = { loginPath: 'https://altrove.example.com/login', plansPage: '/piani-miei', documentSections: [] };
  const plain = { name: site.name, baseUrl: 'https://nuovo.example.com' };
  await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...plain, config: kept, schedule: { enabled: false, hour: 21 } });
  const config = () => JSON.parse(query('SELECT config_json FROM portals WHERE id = ?', pid)[0].config_json);
  setSecret();
  const bare = await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...plain, name: 'Portale Senza Pagine' });
  check(bare.status === 200 && bare.body.passwordsRemoved === 0 && access().secret_enc === 'v1:prova' && isDeepStrictEqual(config(), { ...kept, schedule: { enabled: false, hour: 21 } }), 'portale salvato senza le pagine: restano pagine, orario e password', JSON.stringify([bare.body, config()]));
  await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...plain, schedule: { enabled: true, hour: 7 } });
  check(isDeepStrictEqual(config(), { ...kept, schedule: { enabled: true, hour: 7 } }), 'portale: orario nuovo senza le pagine, restano', JSON.stringify(config()));
  const emptied = await A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...plain, config: {} });
  check(emptied.body.passwordsRemoved === 1 && isDeepStrictEqual(config(), { schedule: { enabled: true, hour: 7 } }), 'portale: pagine mandate vuote, sostituiscono quelle salvate', JSON.stringify([emptied.body, config()]));
  // Senza `active` il portale resta acceso o spento com'era
  const active = (id) => query('SELECT active FROM portals WHERE id = ?', id)[0].active;
  const save = (more) => A.call('PUT', `/api/portal/admin/portals/${pid}`, { ...plain, ...more });
  await save({ active: false });
  const off = await save({});
  check(off.status === 200 && active(pid) === 0, 'portale spento salvato senza `active`: resta spento', JSON.stringify([off.body, active(pid)]));
  await save({ active: true });
  await save({});
  check(active(pid) === 1, 'portale acceso salvato senza `active`: resta acceso');
  // I portali li porta il modulo: a mano non se ne aggiungono e non se ne tolgono
  const byHand = [await A.call('POST', '/api/portal/admin/portals', { name: 'Portale Nuovo', baseUrl: 'https://altro.example.com' }), await A.call('DELETE', `/api/portal/admin/portals/${pid}`)].map((r) => r.status);
  check(byHand.join() === '404,404' && query('SELECT id FROM portals').map((p) => p.id).join() === String(pid) && access().username === 'agente', 'portale: non si crea e non si elimina a mano, l\'accesso resta', byHand.join());
  await U1.call('DELETE', `/api/portal/${pid}/account`);

  // VIES: solo numeri validi, solo il numero; senza risposta non si dice che manca
  const ask = (vatNumber) => U1.call('POST', '/api/utils/vies', { vatNumber });
  const found = await ask('IT 12345678903');
  check(found.body.found === true && found.body.address === 'VIA ROMA 1 37121 VERONA VR' && JSON.stringify(vies.asked) === '[{"countryCode":"IT","vatNumber":"12345678903"}]', 'VIES: risposta letta, spedito il solo numero', JSON.stringify([found.body, vies.asked]));
  check((await ask('123')).status === 400 && vies.asked.length === 1, 'VIES: un numero sbagliato non parte');
  vies.reply = { valid: false, name: '---', address: '---' };
  check((await ask('12345678903')).body.found === false, 'VIES: numero non presente');
  vies.reply = { actionSucceed: false, errorWrappers: [{ error: 'MS_MAX_CONCURRENT_REQ' }] };
  check((await ask('12345678903')).status === 502 && vies.asked.length === 4, 'VIES occupato: un secondo tentativo, poi lo si dice');

  // Riavvio: ciò che è stato tolto non ricompare
  srv.stop();
  await new Promise((r) => setTimeout(r, 1000));
  srv = startServer(DATA, 3424, ENV);
  await srv.ready();
  A = session(srv.base, 'Archivi/1.0');
  await A.call('POST', '/api/auth/login', { login: 'admin', password: 'AdminProva2027' });
  const names = query('SELECT name FROM suppliers').map((s) => s.name);
  check(query('SELECT 1 FROM portals').length === 1 && !names.includes('Alfa Doppio') && !names.includes('Da Eliminare'), 'dopo il riavvio i fornitori tolti non tornano e il portale resta uno', names.join());
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv.stop();
  viesServer.close();
  await removeData(DATA);
}
console.log(c.ok ? 'ARCHIVI E2E: TUTTO OK' : 'ARCHIVI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
