// Di chi sono i dati mostrati a chi può vedere quelli di tutti (#342): entrando i propri, poi dal selettore in alto un agente o tutti.
// Il server (intestazione X-Wattly-Agent) e la pagina. Dati inventati. Prima va compilata l'interfaccia (npm run build). Uso: node tests/agent_view_e2e.mjs
import { openBrowser } from './browser.mjs';
import { adminSession, checker, removeData, requireServer, roleId, session, startServer, tempDataDir } from './helpers.mjs';

const PASSWORD = 'AdminProva2027';
const UA = 'VistaAgente/1.0';
const DATA = tempDataDir('wattly_vista_');
const srv = startServer(DATA, 3471);
const c = checker();
const { check } = c;
let browser;

try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const newUser = async (username, fullName, role) => ok(await A.call('POST', '/api/users', { username, password: 'Provvisoria1', fullName, roleId: await roleId(A, role), profileUnlocked: true }), username).user.id;
  const me = ok(await A.call('GET', '/api/auth/me'), 'io').user.id;
  const anna = await newUser('anna', 'ANNA PROVA', 'agent');
  const back = await newUser('ufficio', 'Ufficio Prova', 'backoffice');
  const as = (view) => ({ 'X-Wattly-Agent': String(view) });
  const supplier = ok(await A.call('POST', '/api/suppliers', { name: 'FORNITORE PROVA' }), 'fornitore').supplier;
  const add = async (cognome, assignedAgentId, headers) => ok(await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'PROVA', ...(assignedAgentId ? { assignedAgentId } : {}) }, headers), cognome).client;
  const contract = async (client) => ok(await A.call('POST', '/api/contracts', { clientId: client.id, supplierId: supplier.id, supplierName: supplier.name, commodity: 'LUCE', status: 'KO' }), 'pratica');
  const own = await add('DELCAPO', me);
  const hers = await add('DIANNA', anna);
  await contract(own); await contract(hers);
  ok(await A.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: supplier.id, userId: anna, status: 'ATTIVO' }), 'mandato');

  const names = async (s, view) => ok(await s.call('GET', '/api/clients', undefined, view === undefined ? {} : as(view)), 'clienti').clients.map((x) => x.displayName.split(' ').find((w) => w.startsWith('D'))).sort().join();
  check(await names(A, me) === 'DELCAPO' && await names(A, anna) === 'DIANNA' && await names(A, 'all') === 'DELCAPO,DIANNA', 'clienti: i propri, quelli dell\'agente o tutti');
  const read = async (url, view) => ok(await A.call('GET', url, undefined, as(view)), url);
  const count = { pratiche: async (v) => (await read('/api/contracts', v)).contracts.length, ricerca: async (v) => (await read('/api/search?q=prova', v)).clients.length, menu: async (v) => (await read('/api/dashboard/counts', v)).ko,
    fornitori: async (v) => (await read('/api/suppliers', v)).suppliers.find((s) => s.id === supplier.id)?.stats?.total ?? null };
  for (const [what, n] of Object.entries(count)) {
    const seen = [await n(me), await n(anna), await n('all')];
    check(seen.join() === '1,1,2' || (what === 'fornitori' && seen.every((x) => x === null)), `${what}: seguono la scelta`, seen.join());
  }
  const mandates = async (v) => (await read('/api/mandates', v)).mandates.length;
  check([await mandates(me), await mandates(anna), await mandates('all')].join() === '0,1,1', 'mandati: seguono la scelta');
  const csv = String((await A.call('GET', '/api/io/export/csv', undefined, as(anna))).body);
  check(csv.includes('DIANNA') && !csv.includes('DELCAPO'), 'esportazione: solo l\'agente scelto');
  check((await A.call('GET', `/api/clients/${hers.id}`, undefined, as(me))).status === 200, 'la scheda di un collega si apre comunque: il permesso resta');
  check((await A.call('GET', '/api/clients', undefined, as('1 OR 1=1'))).status === 400, 'scelta non valida: rifiutata');

  // Scrivere: il cliente nuovo va all'agente scelto, la firma resta di chi scrive
  const made = await add('DINUOVO', null, as(anna));
  const card = ok(await A.call('GET', `/api/clients/${made.id}`), 'scheda');
  check(made.assignedAgentId === anna && JSON.stringify(card).includes('Cliente creato da ') && !JSON.stringify(card).includes('Cliente creato da Anna'), 'cliente nuovo: è dell\'agente scelto, creato da chi è entrato');
  check((await add('DIMIO', null, as(me))).assignedAgentId === me && (await add('DITUTTI', null, as('all'))).assignedAgentId === me, 'cliente nuovo con i propri dati o con tutti: resta a chi lo crea');

  // Chi non ha il permesso non guadagna niente
  const N = session(srv.base, UA);
  await N.login('anna', 'Provvisoria1', PASSWORD);
  check(await names(N, me) === 'DIANNA,DINUOVO' && await names(N, 'all') === 'DIANNA,DINUOVO', 'un agente vede solo i suoi, qualunque cosa chieda');
  const B = session(srv.base, UA);
  await B.login('ufficio', 'Provvisoria1', PASSWORD);
  check(await names(B, back) === '' && await names(B, anna) === 'DIANNA,DINUOVO', 'backoffice: stessa regola');
  const earnings = await B.call('GET', '/api/earnings', undefined, as(anna));
  check(earnings.status === 403, 'compensi di un agente: solo per chi gestisce gli utenti', String(earnings.status));
  check(ok(await A.call('GET', '/api/earnings', undefined, as(anna)), 'compensi').userId === anna, 'compensi: l\'amministratore vede quelli dell\'agente scelto');

  // Etichette: suggerimenti, elenco, azione in blocco ed esportazione seguono chi può vedere il cliente
  ok(await A.call('PUT', `/api/clients/${own.id}`, { tags: 'SOLO CAPO' }), 'etichetta del capo');
  ok(await A.call('PUT', `/api/clients/${hers.id}`, { tags: 'SOLO ANNA, solo anna' }), 'etichetta di Anna');
  const labels = async (s, view) => ok(await s.call('GET', '/api/clients/tags', undefined, view === undefined ? {} : as(view)), 'etichette').tags.map((t) => t.label).join();
  check(await labels(A, me) === 'SOLO CAPO' && await labels(A, anna) === 'SOLO ANNA' && await labels(A, 'all') === 'SOLO ANNA,SOLO CAPO', 'etichette suggerite: seguono la scelta');
  const listed = ok(await A.call('GET', '/api/clients', undefined, as(anna)), 'elenco').clients;
  check(listed.filter((x) => x.tags).map((x) => x.tags).join('|') === 'SOLO ANNA', 'elenco: etichette senza doppioni e solo dell\'agente scelto');
  check(await labels(N, me) === 'SOLO ANNA' && await labels(N, 'all') === 'SOLO ANNA', 'un agente riceve solo le etichette dei suoi clienti');
  const refused = await N.call('POST', '/api/clients/bulk-tags', { clientIds: [hers.id, own.id], tag: 'IN BLOCCO', action: 'add' });
  check(refused.status === 404 && await labels(A, 'all') === 'SOLO ANNA,SOLO CAPO', 'etichette in blocco: un cliente di altri rifiuta tutta la richiesta', String(refused.status));
  const added = ok(await N.call('POST', '/api/clients/bulk-tags', { clientIds: [hers.id], tag: 'in blocco', action: 'add' }), 'aggiunta');
  check(added.updated === 1 && await labels(A, anna) === 'IN BLOCCO,SOLO ANNA', 'etichette in blocco: aggiunta ai propri clienti');
  const long = await N.call('PUT', `/api/clients/${hers.id}`, { tags: 'x'.repeat(41) });
  check(long.status === 400, 'etichetta troppo lunga: rifiutata', String(long.status));

  const book = new (requireServer('exceljs').Workbook)();
  await book.xlsx.load((await A.call('GET', '/api/io/export/xlsx', undefined, as(anna))).body);
  const sheet = JSON.stringify(book.getWorksheet('Anagrafica Clienti').getSheetValues());
  check(sheet.includes('"Etichette"') && sheet.includes('SOLO ANNA') && !sheet.includes('SOLO CAPO'), 'esportazione: colonna Etichette, solo dell\'agente scelto');

  // La pagina
  browser = await openBrowser();
  const p = await browser.newPage({ width: 1920, height: 1080 });
  await p.signIn(srv.base, 'admin', PASSWORD);
  await p.goto(`${srv.base}/clienti`);
  const text = "document.querySelector('main').innerText";
  const shows = (yes, no) => p.until(`${text}.includes('${yes}') && !${text}.includes('${no}')`, `${yes} senza ${no}`);
  await shows('DELCAPO', 'DIANNA');
  check(await p.eval("!!__t.button('Dati mostrati: Solo i miei')"), 'pagina: entrando si vedono solo i propri dati');
  const pick = async (from, to) => { await p.click('button', `Dati mostrati: ${from}`); await p.click('button', to); };
  await pick('Solo i miei', 'ANNA PROVA');
  await shows('DIANNA', 'DELCAPO');
  check(await p.eval(`${text}.includes('Stai vedendo i dati di ANNA PROVA')`), 'pagina: con un agente scelto un avviso dice di chi sono i dati');
  await p.goto(`${srv.base}/pratiche`);
  await shows('DIANNA', 'DELCAPO');
  check(true, 'pagina: la scelta resta cambiando pagina e ricaricando');
  check((await p.eval('__t.lowContrast()')).length === 0, 'pagina: avviso leggibile');
  await p.click('button', 'Torna ai miei dati');
  await shows('DELCAPO', 'DIANNA');
  await pick('Solo i miei', 'Tutti gli agenti');
  await p.until(`${text}.includes('DELCAPO') && ${text}.includes('DIANNA')`, 'tutti');
  check(!(await p.eval(`${text}.includes('Stai vedendo i dati di')`)), 'pagina: con tutti gli agenti nessun avviso');
  await p.click('button', 'Utente: ');
  await p.click('button', 'Esci');
  await p.until("!!__t.field('Password')", 'uscita');
  await p.fill('Password', PASSWORD);
  await p.press('Enter');
  await p.until("!!__t.button('Dati mostrati: Solo i miei')", 'di nuovo i propri');
  check(true, 'pagina: rientrando si riparte dai propri dati');
  const q = await browser.newPage({ width: 390, height: 780, mobile: true });
  await q.signIn(srv.base, 'anna', PASSWORD);
  check(!(await q.eval("!!__t.button('Dati mostrati: ')")), 'pagina: un agente non ha il selettore');
  const r = await browser.newPage({ width: 390, height: 780, mobile: true });
  await r.signIn(srv.base, 'admin', PASSWORD);
  check(await r.eval("!!__t.button('Dati mostrati: ') && document.documentElement.scrollWidth <= 390"), 'telefono: il selettore c\'è e la barra sta nello schermo', String(await r.eval('document.documentElement.scrollWidth')));
  check(p.errors.length + q.errors.length + r.errors.length === 0, 'pagina: nessun errore', [...p.errors, ...q.errors, ...r.errors].join(' | '));
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'VISTA PER AGENTE E2E: TUTTO OK' : 'VISTA PER AGENTE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
