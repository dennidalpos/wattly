// Primi passi: il completamento è salvato sul server (preparazione per tutti, prima pratica per utente) e ricomincia solo a dati svuotati.
// Cartella dati temporanea: nessun dato reale. Uso:  node tests/first_steps_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, removeData, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const DATA = tempDataDir('wattly_primi_passi_');
// Un gestionale nuovo parte senza moduli e senza fornitori
const srv = startServer(DATA, 3423);
const c = checker();
const { check } = c;
const open = (steps) => (steps || []).filter((s) => s.state === 'daFare').map((s) => s.key).join();

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'PrimiPassi/1.0');
  const steps = async (who) => (await who.call('GET', '/api/first-steps')).body;
  const ok = (r, label) => { check(r.status < 300, label, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const hide = (who) => who.call('PUT', '/api/preferences/primiPassi.nascosti', { value: true });

  let f = await steps(A);
  check(!f.adminCompleted && !f.hidden && open(f.admin) === 'agente,organizzazione,fornitori', 'gestionale nuovo: preparazione da fare, prima l\'agente', JSON.stringify(f));
  check(f.admin.map((s) => `${s.key}:${s.state}`).join().endsWith('fornitori:daFare,agenzie:facoltativo,modulo:facoltativo,copie:facoltativo'), 'copie facoltative, nessun passo del portale senza un modulo', JSON.stringify(f.admin));

  // «Lavoro da solo», o il primo agente, prima dei fornitori
  ok(await A.call('PUT', '/api/settings', { worksAlone: true }), 'lavoro da solo');
  check(open((await steps(A)).admin) === 'organizzazione,fornitori', 'chi lavora da solo ha il passo dell\'agente fatto');
  ok(await A.call('PUT', '/api/settings', { worksAlone: false }), 'ci saranno agenti');
  const none = (await A.call('GET', '/api/suppliers')).body.suppliers.length;
  for (const username of ['agente1', 'agente2']) ok(await A.call('POST', '/api/users', { profileUnlocked: true, username, fullName: username, password: 'Provvisoria1' }), username);
  check(none === 0 && open((await steps(A)).admin) === 'organizzazione,fornitori', 'agenti creati con il catalogo dei fornitori vuoto');

  // Il passo degli agenti guarda chi segue clienti propri, non il ruolo: un agente diventato Amministratore conta ancora
  const users = (await A.call('GET', '/api/users')).body.users, idOf = (u) => users.find((x) => x.username === u).id;
  const roleId = (await A.call('GET', '/api/roles')).body.roles.find((r) => r.slug === 'admin').id;
  const agentStep = async () => (await steps(A)).admin.find((s) => s.key === 'agente').state;
  ok(await A.call('PATCH', `/api/users/${idOf('agente2')}`, { active: false }), 'agente2 disattivato');
  let promoted = ok(await A.call('PATCH', `/api/users/${idOf('agente1')}`, { roleId }), 'agente1 Amministratore').user;
  f = await steps(A);
  check(promoted.ownClients && await agentStep() === 'fatto' && f.agents.map((a) => a.username).join() === 'agente1', 'agente diventato Amministratore: il passo resta fatto e lo si segue ancora', JSON.stringify(f.agents));
  ok(await A.call('PATCH', `/api/users/${idOf('agente1')}`, { ownClients: false }), 'non segue clienti');
  check(await agentStep() === 'daFare', 'nessuno segue clienti propri: il passo è da fare');
  promoted = ok(await A.call('PATCH', `/api/users/${idOf('agente1')}`, { roleId: users.find((x) => x.username === 'agente1').roleId }), 'di nuovo Agente').user;
  check(promoted.ownClients, 'chi torna Agente segue di nuovo clienti propri');
  ok(await A.call('PATCH', `/api/users/${idOf('agente2')}`, { active: true }), 'agente2 riattivato');

  // Preparazione: vale per tutta l'installazione
  const supplier = ok(await A.call('POST', '/api/suppliers', { name: 'FORNITORE PROVA' }), 'fornitore').supplier;
  ok(await A.call('PUT', '/api/settings', { agencyName: 'AGENZIA PROVA' }), 'nome dell\'azienda');
  f = await steps(A);
  check(f.adminCompleted && !open(f.admin) && f.admin.at(-1).state === 'facoltativo', 'preparazione completata, anche senza scegliere la cartella delle copie', JSON.stringify(f.admin));
  ok(await A.call('PUT', '/api/settings', { agencyName: '' }), 'nome dell\'azienda tolto');
  f = await steps(A);
  check(f.adminCompleted && open(f.admin) === 'organizzazione', 'manca di nuovo un dato: la preparazione resta completata', JSON.stringify(f.admin));
  ok(await A.call('PUT', '/api/settings', { agencyName: 'AGENZIA PROVA' }), 'nome dell\'azienda rimesso');

  // La cartella delle copie la sceglie solo l'Amministratore: a chi ha soltanto il permesso delle impostazioni quel passo non si propone
  const manager = ok(await A.call('POST', '/api/roles', { name: 'Impostazioni', permissions: ['settings.manage'] }), 'ruolo con le impostazioni').role;
  ok(await A.call('POST', '/api/users', { profileUnlocked: true, username: 'gestore', fullName: 'PROVA GESTORE', password: 'Provvisoria1', roleId: manager.id }), 'gestore');
  const M = session(srv.base, 'PrimiPassi/1.0');
  await M.login('gestore', 'Provvisoria1', 'GestoreProva2027');
  f = await steps(M);
  check(f.admin.length > 0 && !f.admin.some((s) => s.key === 'copie') && f.adminCompleted, 'chi non può scegliere la cartella non ha quel passo da fare', JSON.stringify(f.admin));

  // Prima pratica: vale per la persona
  const one = session(srv.base, 'PrimiPassi/1.0'), two = session(srv.base, 'PrimiPassi/1.0');
  await one.login('agente1', 'Provvisoria1', 'AgenteProva2027');
  await two.login('agente2', 'Provvisoria1', 'AgenteProva2027');
  check(!(await steps(one)).agentCompleted, 'agente nuovo: passi da fare');
  ok(await one.call('PATCH', '/api/users/me', { nome: 'Anna', cognome: 'Prova', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234567', email: 'anna@example.com' }), 'dati dell\'agente');
  const mandate = ok(await one.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: supplier.id, codes: [{ code: 'P-01' }] }), 'mandato').mandate;
  const client = ok(await one.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIO', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234567', residenzaVia: 'VIA ROMA', residenzaCiv: '1', residenzaCap: '46100', residenzaComune: 'MANTOVA', residenzaProv: 'MN' }), 'cliente').client;
  const sp = ok(await one.call('POST', '/api/supply-points', { clientId: client.id, commodity: 'LUCE', code: 'IT001E12345678' }), 'fornitura').supplyPoint;
  const contract = ok(await one.call('POST', '/api/contracts', { clientId: client.id, supplierId: supplier.id, supplierName: supplier.name, commodity: 'LUCE', supplyPointId: sp.id, mandateId: mandate.id, status: 'ATTIVO' }), 'pratica').contract;
  f = await steps(one);
  check(f.agentCompleted && !open(f.agent), 'prima pratica: passi completati', JSON.stringify(f.agent));
  ok(await one.call('PUT', `/api/mandates/${mandate.id}`, { endDate: '2020-01-31' }), 'mandato scaduto');
  const elsewhere = session(srv.base, 'AltroPC/1.0');
  await elsewhere.login('agente1', 'AgenteProva2027');
  f = await steps(elsewhere);
  check(f.agentCompleted && open(f.agent) === 'mandato', 'mandato scaduto, da un altro PC: restano completati', JSON.stringify(f.agent));
  check(!(await steps(two)).agentCompleted, 'l\'altro agente ha ancora i suoi');

  // Senza deroga (#341): il passo «I miei dati» resta da fare finché mancano i dati d'identità, che farebbero rifiutare la prima pratica
  const third = ok(await A.call('POST', '/api/users', { username: 'agente3', fullName: 'agente3', password: 'Provvisoria1' }), 'agente3').user;
  const three = session(srv.base, 'PrimiPassi/1.0');
  await three.login('agente3', 'Provvisoria1', 'AgenteProva2027');
  ok(await three.call('PATCH', '/api/users/me', { nome: 'Luca', cognome: 'Prova', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234568', email: 'luca@example.com' }), 'dati senza inquadramento');
  const data = async () => (await steps(three)).agent.find((s) => s.key === 'dati');
  let d = await data();
  check(d.state === 'daFare' && d.missing.join() === 'inquadramento', 'manca l\'inquadramento: il passo dei dati resta da fare', JSON.stringify(d));
  const own = ok(await three.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'VERDI', nome: 'ANNA', cellulare: '3337654321' }), 'cliente di agente3').client;
  check((await three.call('POST', '/api/contracts', { clientId: own.id, supplierId: supplier.id, supplierName: supplier.name, commodity: 'LUCE' })).status === 403, 'la pratica sarebbe rifiutata');
  ok(await three.call('PATCH', '/api/users/me', { agentFigure: 'PROCACCIATORE' }), 'inquadramento scelto');
  d = await data();
  check(d.state === 'fatto', 'dati d\'identità completi: il passo è fatto anche senza gli altri dati della figura', JSON.stringify(d));
  ok(await three.call('PATCH', '/api/users/me', { codiceFiscale: '', vatNumber: '12345678903' }), 'solo partita IVA');
  d = await data();
  check(d.state === 'daFare' && d.missing.join() === 'datiInquadramento', 'solo partita IVA: il codice fiscale manca ancora', JSON.stringify(d));
  ok(await A.call('PATCH', `/api/users/${third.id}`, { profileUnlocked: true }), 'deroga');
  d = await data();
  check(d.state === 'fatto', 'con la deroga il passo è fatto', JSON.stringify(d));

  // «Nascondi» vale per l'utente, da ogni browser
  await hide(one); await hide(A);
  check((await steps(elsewhere)).hidden && !(await steps(two)).hidden, 'nascosti per l\'utente da ogni browser, non per gli altri');

  // Persona senza mandati e senza clienti: ricomincia
  ok(await one.call('DELETE', `/api/contracts/${contract.id}`), 'pratica tolta');
  ok(await one.call('DELETE', `/api/clients/${client.id}`), 'cliente tolto');
  check((await steps(one)).agentCompleted, 'c\'è ancora il mandato: restano completati');
  ok(await one.call('DELETE', `/api/mandates/${mandate.id}`), 'mandato tolto');
  f = await steps(one);
  check(!f.agentCompleted && !f.hidden && /mandato,cliente/.test(open(f.agent)), 'senza mandati e clienti i passi tornano, anche se nascosti', JSON.stringify(f));

  // Gestionale senza fornitori e senza nome dell'organizzazione: ricomincia
  ok(await A.call('PUT', '/api/settings', { agencyName: '' }), 'nome dell\'organizzazione tolto');
  f = await steps(A);
  check(f.adminCompleted && f.hidden, 'ci sono ancora fornitori: resta completata');
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF; DELETE FROM suppliers;');
  db.close();
  f = await steps(A);
  check(!f.adminCompleted && !f.hidden && /organizzazione/.test(open(f.admin)), 'gestionale svuotato: la preparazione torna', JSON.stringify(f));
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'PRIMI PASSI E2E: TUTTO OK' : 'PRIMI PASSI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
