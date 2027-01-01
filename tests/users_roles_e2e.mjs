// Utenti, ruoli e permessi (Fase 32): schede utente con campi separati, ruoli personalizzati e permessi, codici agente
// per mandato (nessuno, uno o più), trasferimento con mandati e senza le credenziali del portale, completamento delle schede dai documenti (livello esteso).
// Cartella dati temporanea, dati inventati. Uso (da app/): node tests/users_roles_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addPortalModule, adminSession, checker, fakeBillPdf, localDay, MODULES_ON, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_ruoli_');
const portalId = addPortalModule(DATA, { name: 'Portale Passaggio' });
const srv = startServer(DATA, 3415, MODULES_ON);
const c = checker();
const { check } = c;
const UA = 'RuoliTest/1.0';

try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const me = (await A.call('GET', '/api/auth/me')).body.user;
  check(me.roleName === 'Amministratore' && me.permissions.includes('users.manage') && me.permissions.length >= 9, 'admin: ruolo e tutti i permessi', me.permissions.length);

  // Ruoli di sistema
  let r = await A.call('GET', '/api/roles');
  const roles = r.body.roles;
  const role = (slug) => roles.find((x) => x.slug === slug);
  check(['admin', 'backoffice', 'agent'].every((s) => role(s)?.isSystem), 'tre ruoli di sistema');
  check(role('agent').permissions.length === 0 && role('backoffice').permissions.includes('clients.all'), 'permessi predefiniti');
  check(r.body.permissions.length >= 9, 'catalogo permessi');

  // Scheda utente con campi separati e controlli
  r = await A.call('POST', '/api/users', { username: 'mrossi', password: 'Provvisoria1', nome: 'Mario', cognome: 'Rossi', codiceFiscale: 'rssmra80a01f205x', vatNumber: 'IT 01234567890', roleId: role('agent').id });
  check(r.status === 400 && r.body.field === 'vatNumber', 'P.IVA non valida rifiutata con il campo', r.body.error);
  r = await A.call('POST', '/api/users', { username: 'mrossi', password: 'Provvisoria1', nome: 'Mario', cognome: 'Rossi', codiceFiscale: 'rssmra80a01f205x', indirizzoCap: '461', roleId: role('agent').id });
  check(r.status === 400 && r.body.field === 'indirizzoCap', 'CAP non valido rifiutato', r.body.error);
  r = await A.call('POST', '/api/users', {
    username: 'mrossi', password: 'Provvisoria1', nome: 'Mario', cognome: 'Rossi', codiceFiscale: 'rssmra80a01f205x',
    cellulare: '333 1234567', indirizzoVia: 'Via Roma', indirizzoCiv: '1', indirizzoCap: '46100', indirizzoComune: 'Mantova', indirizzoProv: 'mn', roleId: role('agent').id
  });
  const rossi = r.body.user;
  check(r.status === 201 && rossi.fullName === 'MARIO ROSSI' && rossi.codiceFiscale === 'RSSMRA80A01F205X' && rossi.indirizzoProv === 'MN', 'utente creato, nome calcolato e dati in forma standard', JSON.stringify(rossi && { n: rossi.fullName, cf: rossi.codiceFiscale }));
  check(rossi.agentCodes.length === 0 && rossi.mandates === 0, 'nessun codice agente: ammesso');
  r = await A.call('PATCH', `/api/users/${rossi.id}`, { cognome: 'Rossini' });
  check(r.body.user.fullName === 'MARIO ROSSINI', 'cambio cognome aggiorna il nome mostrato');
  // senza roleId il ruolo è Agente; il vecchio campo `role` non assegna permessi
  r = await A.call('POST', '/api/users', { username: 'senzaruolo', fullName: 'UTENTE SENZA RUOLO', role: 'admin', password: 'Provvisoria1' });
  check(r.status === 201 && r.body.user.roleName === 'Agente', 'senza roleId si crea un agente, il campo role è ignorato', r.body.user?.roleName);

  // Codici agente: nessuno, uno per mandato, più per fornitore
  const G = session(srv.base, UA);
  await G.login('mrossi', 'Provvisoria1', 'AgenteProva2028');
  const s1 = (await G.call('POST', '/api/suppliers', { name: 'FORNITORE UNO' })).body.supplier;
  const s2 = (await G.call('POST', '/api/suppliers', { name: 'FORNITORE DUE' })).body.supplier;
  const agency = (await A.call('POST', '/api/mandates/agencies', { name: 'AGENZIA PROVA', supplierIds: [s1.id, s2.id] })).body.agency;
  const noCode = (await G.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s1.id })).body.mandate;
  check(noCode.codes.length === 0 && noCode.agentCode === null, 'mandato senza codice');
  r = await G.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, codes: [{ code: 'AG-1' }, { code: 'U-77', supplierId: s1.id }, { code: 'D-88', supplierId: s2.id }] });
  const multi = r.body.mandate;
  check(r.status === 201 && multi.codes.length === 3, 'mandato con tre codici', JSON.stringify(multi?.codes));
  r = await G.call('PUT', `/api/mandates/${multi.id}`, { codes: [{ code: 'X', supplierId: 999999 }] });
  check(r.status === 400, 'codice per un fornitore fuori dal mandato rifiutato', r.status);
  r = await G.call('PUT', `/api/mandates/${noCode.id}`, { codes: [{ code: 'D-01' }] });
  check(r.body.mandate.codes.length === 1 && r.body.mandate.codes[0].code === 'D-01', 'codice aggiunto a un mandato che non ne aveva');
  r = await A.call('GET', `/api/users/${rossi.id}`);
  check(r.body.user.agentCodes.length === 4, 'la scheda utente elenca i codici dei mandati', r.body.user.agentCodes.length);

  // Permessi: agente senza permessi
  check((await G.call('GET', '/api/users')).status === 403, 'agente: elenco utenti negato');
  check((await G.call('GET', '/api/roles')).status === 403, 'agente: ruoli negati');
  check((await G.call('GET', '/api/audit')).status === 403, 'agente: registro negato');

  // Ruolo personalizzato: registro attività e gestione utenti, nessun accesso a tutti i clienti
  r = await A.call('POST', '/api/roles', { name: 'Revisore', description: 'Legge il registro', permissions: ['audit.view'] });
  const revisore = r.body.role;
  check(r.status === 201 && revisore.permissions.join() === 'audit.view', 'ruolo personalizzato creato');
  check((await A.call('POST', '/api/roles', { name: 'revisore' })).status === 409, 'nome ruolo doppio rifiutato');
  await A.call('PATCH', `/api/users/${rossi.id}`, { roleId: revisore.id });
  await G.login('mrossi', 'AgenteProva2028');
  const meG = (await G.call('GET', '/api/auth/me')).body.user;
  check(meG.roleName === 'Revisore' && meG.role === 'agent', 'nuovo ruolo dopo il nuovo accesso (profilo base agente)');
  check((await G.call('GET', '/api/audit')).status === 200, 'revisore: registro consentito');
  check((await G.call('GET', '/api/users')).status === 403, 'revisore: utenti ancora negati');
  r = await A.call('PUT', `/api/roles/${revisore.id}`, { permissions: ['audit.view', 'clients.all'] });
  check(r.body.role.permissions.includes('clients.all'), 'permesso aggiunto al ruolo');
  check((await A.call('GET', `/api/users/${rossi.id}`)).body.user.role === 'backoffice', 'profilo base riallineato (vede tutti)');
  check((await G.call('GET', '/api/users/assignable')).status === 200, 'permesso nuovo valido subito');
  check((await A.call('DELETE', `/api/roles/${revisore.id}`)).status === 409, 'ruolo in uso non eliminabile');
  check((await A.call('DELETE', `/api/roles/${role('agent').id}`)).status === 400, 'ruolo di sistema non eliminabile');
  check((await A.call('PUT', `/api/roles/${role('admin').id}`, { permissions: ['audit.view'] })).status === 400, 'Amministratore: permessi non riducibili');
  check((await A.call('PUT', `/api/roles/${role('admin').id}`, { permissions: [] })).status === 400, 'Amministratore: permessi non azzerabili');

  // Ultimo amministratore protetto; un secondo amministratore
  check((await A.call('PATCH', `/api/users/${me.id}`, { roleId: role('agent').id })).status === 400, 'non si toglie il ruolo Amministratore a sé stessi');
  r = await A.call('POST', '/api/users', { username: 'titolare', password: 'Provvisoria1', nome: 'Anna', cognome: 'Bianchi', roleId: role('admin').id });
  const titolare = r.body.user;
  check(titolare.role === 'admin' && titolare.roleName === 'Amministratore', 'secondo amministratore creato');

  // "Riassegnare clienti" senza "vedere tutti i clienti": il cliente va a chi è stato scelto, solo se è attivo
  await A.call('PUT', `/api/roles/${revisore.id}`, { permissions: ['audit.view', 'clients.assign'] });
  const given = (await G.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Ceduto', nome: 'Cliente' })).body.client;
  r = await G.call('PATCH', `/api/clients/${given.id}/assign`, { assignedAgentId: 999999 });
  check(r.status === 400, 'riassegnazione a un utente inesistente rifiutata', r.status);
  r = await G.call('PATCH', `/api/clients/${given.id}/assign`, { assignedAgentId: titolare.id });
  check(r.status === 200 && (await A.call('GET', `/api/clients/${given.id}`)).body.client.assignedAgentId === titolare.id, 'riassegnazione senza vedere tutti i clienti: arriva all\'agente scelto', r.status);
  await A.call('DELETE', `/api/clients/${given.id}`);
  await A.call('PUT', `/api/roles/${revisore.id}`, { permissions: ['audit.view', 'clients.all'] });

  // Trasferimento completo: clienti, pratiche, mandati e portale
  const cl = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'CLIENTE PROVA', cognome: 'Prova', nome: 'Cliente' })).body.client;
  const adminMandate = (await A.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s2.id, codes: [{ code: 'ADM-2' }] })).body.mandate;
  r = await A.call('POST', `/api/users/${titolare.id}/transfer-portfolio`, { fromUserId: me.id, includeMandates: true });
  check(r.status === 200 && r.body.clients === 1 && r.body.mandates === 1, 'trasferiti clienti e mandati', JSON.stringify(r.body));
  r = await A.call('GET', '/api/mandates');
  check(r.body.mandates.find((m) => m.id === adminMandate.id).userId === titolare.id, 'mandato ora del titolare');
  r = await A.call('GET', `/api/clients/${cl.id}`);
  check(r.body.client.assignedAgentId === titolare.id, 'cliente ora del titolare');
  check(Object.keys(r.body.agent).sort().join() === 'fullName,id', 'scheda cliente: dell\'agente solo nome e id, non l\'email', JSON.stringify(r.body.agent));

  // Mandato che il destinatario ha già: resta all'origine, la pratica passa al suo
  const twin = (await A.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s2.id })).body.mandate;
  const cl3 = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Doppio', nome: 'Mandato', assignedAgentId: me.id })).body.client;
  await A.call('POST', '/api/contracts', { clientId: cl3.id, supplierId: s2.id, commodity: 'LUCE', mandateId: twin.id });
  r = await A.call('POST', `/api/users/${titolare.id}/transfer-portfolio`, { fromUserId: me.id, includeMandates: true });
  check(r.body.mandates === 0 && r.body.clients === 1, 'trasferimento: nessun mandato doppio', JSON.stringify(r.body));
  check((await A.call('GET', `/api/clients/${cl3.id}`)).body.contracts[0].mandateId === adminMandate.id, 'trasferimento: pratica sul mandato che il destinatario aveva');
  await A.call('DELETE', `/api/mandates/${twin.id}`);

  // Cambio di agente: le pratiche passano al suo mandato equivalente, o restano senza
  const mk = async (who, x) => (await A.call('POST', '/api/mandates', { userId: who, ...x })).body.mandate;
  const [mineAg, mineDir] = [await mk(me.id, { kind: 'AGENZIA', agencyId: agency.id }), await mk(me.id, { kind: 'DIRETTO', supplierId: s1.id })];
  const hisAg = await mk(titolare.id, { kind: 'AGENZIA', agencyId: agency.id });
  const moved = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Passa', nome: 'Mano', assignedAgentId: me.id })).body.client;
  const pr = async (mandateId) => (await A.call('POST', '/api/contracts', { clientId: moved.id, supplierId: s1.id, commodity: 'LUCE', mandateId })).body.contract.id;
  const [viaAg, viaDir] = [await pr(mineAg.id), await pr(mineDir.id)];
  r = await A.call('PATCH', `/api/clients/${moved.id}/assign`, { assignedAgentId: titolare.id });
  const after = (await A.call('GET', `/api/clients/${moved.id}`)).body.contracts;
  check(r.status === 200 && after.find((x) => x.id === viaAg).mandateId === hisAg.id, 'cambio di agente: stesso mandato di agenzia del nuovo agente', JSON.stringify(after.map((x) => [x.id, x.mandateId])));
  check(after.find((x) => x.id === viaDir).mandateId === null, 'cambio di agente: senza un mandato equivalente resta da collegare');

  // Fase 33: allegati accanto ai dati (bolletta collegata all'utenza) e niente più revisione dei dati letti dai documenti
  const cl2 = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'ROSSI MARIO', cognome: 'Rossi', nome: 'Mario' })).body.client;
  r = await A.call('POST', '/api/supply-points', { clientId: cl2.id, commodity: 'LUCE' });
  check(r.status === 201 || r.status === 200, 'utenza luce senza codice', r.status);
  const sp2 = (await A.call('GET', `/api/clients/${cl2.id}`)).body.supplyPoints[0];
  const fd = new FormData();
  fd.append('clientId', String(cl2.id));
  fd.append('category', 'BOLLETTA_LUCE');
  fd.append('supplyPointId', String(sp2.id));
  fd.append('files', new Blob([await fakeBillPdf()], { type: 'application/pdf' }), 'bolletta.pdf');
  r = await A.call('POST', '/api/media/upload', fd);
  check(r.status === 201 && r.body.files[0].supplyPointId === sp2.id, 'bolletta caricata accanto all\'utenza', JSON.stringify(r.body));
  const mediaId = r.body.files[0].id;
  r = await A.call('PATCH', `/api/media/${mediaId}`, { supplyPointId: null });
  check(r.status === 200 && r.body.file.supplyPointId === null, 'allegato scollegato dall\'utenza', JSON.stringify(r.body));
  r = await A.call('PATCH', `/api/media/${mediaId}`, { supplyPointId: 999999 });
  check(r.status === 400, 'utenza di un altro cliente rifiutata', r.status);
  r = await A.call('GET', `/api/extraction/client/${cl2.id}`);
  check(r.status === 404, 'revisione dati dai documenti tolta', r.status);

  // «Non più di quanto si ha»: chi gestisce gli utenti senza essere Amministratore. Ogni rifiuto ha un utente o un ruolo suo,
  // così ognuno si prova da solo
  const PW = 'GestoreProva2028';
  const newRole = async (name, permissions) => (await A.call('POST', '/api/roles', { name, permissions })).body.role;
  const newUser = async (username, roleId) => (await A.call('POST', '/api/users', { username, fullName: `Utente ${username}`, roleId, password: 'Provvisoria1' })).body.user;
  const signedIn = async (username, roleId) => {
    const user = await newUser(username, roleId);
    const s = session(srv.base, UA);
    await s.login(username, 'Provvisoria1', PW);
    return Object.assign(s, { id: user.id });
  };
  const seen = (x) => [x.status, x.body?.field, x.body?.error].filter(Boolean).join(' ');
  const refused = (x, message, label, field) => check(x.status === 403 && message.test(x.body?.error) && x.body?.field === field, label, seen(x));
  const NOT_USER = /^Non puoi gestire questo utente/, NOT_ROLE = /^Non puoi assegnare questo ruolo/, NOT_ROLES = /^Solo un Amministratore può/;
  const exists = async (username) => (await A.call('GET', '/api/users')).body.users.some((u) => u.username === username);
  const userNow = async (id) => (await A.call('GET', `/api/users/${id}`)).body.user;
  const gestione = await newRole('Gestore utenti', ['users.manage']);
  const archivio = await newRole('Archivista', ['audit.view']);
  const U = await signedIn('gestore', gestione.id);

  for (const [who, roleId] of [['un amministratore', role('admin').id], ['chi ha un permesso in più', archivio.id]]) {
    const tries = [
      ['modificare', 'PATCH', { cellulare: '3330000000' }], ['cambiare la password di', 'PATCH', { newPassword: 'Rubata12345' }],
      ['cambiare il ruolo di', 'PATCH', { roleId: role('agent').id }], ['disattivare', 'PATCH', { active: false }], ['eliminare', 'DELETE']
    ];
    for (const [i, [what, method, body]] of tries.entries()) {
      const name = `bersaglio${roleId}-${i}`;
      const target = await newUser(name, roleId);
      refused(await U.call(method, `/api/users/${target.id}`, body), NOT_USER, `gestore: non può ${what} ${who}`);
      const now = await userNow(target.id);
      const enters = (await session(srv.base, UA).call('POST', '/api/auth/login', { login: name, password: 'Provvisoria1' })).status === 200;
      check(enters && now?.roleId === roleId && now.active && !now.cellulare, `  e l'utente resta com'era (${what} ${who})`);
    }
  }
  for (const [name, roleId] of [['Amministratore', role('admin').id], ['Backoffice', role('backoffice').id], ['Archivista', archivio.id]]) {
    refused(await U.call('POST', '/api/users', { username: `nuovo${roleId}`, fullName: 'UTENTE NUOVO', roleId, password: 'Provvisoria1' }), NOT_ROLE, `gestore: non crea un utente ${name}`, 'roleId');
    check(!(await exists(`nuovo${roleId}`)), `  e l'utente ${name} non c'è`);
    const target = await newUser(`promosso${roleId}`, role('agent').id);
    refused(await U.call('PATCH', `/api/users/${target.id}`, { roleId }), NOT_ROLE, `gestore: non dà a un agente il ruolo ${name}`, 'roleId');
    check((await userNow(target.id)).roleId === role('agent').id, `  e resta un agente (${name})`);
  }
  const mixed = await newUser('misto', role('agent').id);
  refused(await U.call('PATCH', `/api/users/${mixed.id}`, { cellulare: '3338889999', roleId: role('admin').id }), NOT_ROLE, 'gestore: dati ammessi insieme a un ruolo vietato', 'roleId');
  const mixedNow = await userNow(mixed.id);
  check(!mixedNow.cellulare && mixedNow.roleId === role('agent').id, '  e non si salva nemmeno il telefono');
  // Contano i permessi di adesso, non il nome del ruolo: anche il ruolo predefinito può averne di più
  await A.call('PUT', `/api/roles/${role('agent').id}`, { permissions: ['audit.view'] });
  refused(await U.call('POST', '/api/users', { username: 'predefinito', fullName: 'RUOLO PREDEFINITO', password: 'Provvisoria1' }), NOT_ROLE, 'gestore: senza roleId vale la stessa regola', 'roleId');
  check(!(await exists('predefinito')), '  e l\'utente non c\'è');
  await A.call('PUT', `/api/roles/${role('agent').id}`, { permissions: [] });

  // Quello che resta permesso: un agente dalla creazione all'eliminazione
  r = await U.call('POST', '/api/users', { username: 'seguito', fullName: 'AGENTE SEGUITO', password: 'Provvisoria1' });
  const own = r.body.user;
  check(r.status === 201 && own.roleName === 'Agente', 'gestore: crea un agente', seen(r));
  r = await U.call('PATCH', `/api/users/${own.id}`, { cellulare: '3331112222', roleId: role('agent').id });
  check(r.status === 200 && r.body.user.cellulare === '3331112222', 'gestore: modifica un agente', seen(r));
  // Con la password di un agente si vedono i suoi clienti: la cambia solo chi li vede già
  const enters = async (login, password) => (await session(srv.base, UA).call('POST', '/api/auth/login', { login, password })).status === 200;
  refused(await U.call('PATCH', `/api/users/${own.id}`, { newPassword: 'Provvisoria2', cellulare: '3339998888' }), /^Per dare una nuova password/, 'gestore: non cambia la password di un agente', 'newPassword');
  check(await enters('seguito', 'Provvisoria1') && !(await enters('seguito', 'Provvisoria2')) && (await userNow(own.id)).cellulare === '3331112222', '  e non si salva nemmeno il telefono');
  const tutti = await signedIn('gestoretutti', (await newRole('Gestore che vede tutti', ['users.manage', 'clients.all'])).id);
  for (const [who, s, password] of [['gestore che vede tutti i clienti', tutti, 'Provvisoria3'], ['amministratore', A, 'Provvisoria4']]) {
    r = await s.call('PATCH', `/api/users/${own.id}`, { newPassword: password });
    check(r.status === 200 && await enters('seguito', password), `${who}: cambia la password di un agente`, seen(r));
  }
  r = await U.call('PATCH', `/api/users/${own.id}`, { active: false });
  check(r.status === 200 && (await U.call('PATCH', `/api/users/${own.id}`, { active: true })).status === 200, 'gestore: disattiva e riattiva un agente', seen(r));
  r = await U.call('PATCH', `/api/users/${own.id}`, { roleId: gestione.id });
  check(r.status === 200 && r.body.user.roleId === gestione.id, 'gestore: dà un ruolo con i suoi stessi permessi', seen(r));
  r = await U.call('DELETE', `/api/users/${own.id}`);
  check(r.status === 200, 'gestore: elimina un utente con i suoi stessi permessi', seen(r));
  const bare = await newUser('senzaruolo2', role('admin').id);
  const file = new DatabaseSync(path.join(DATA, 'wattly.db'));
  file.exec('PRAGMA busy_timeout = 5000;');
  file.prepare('UPDATE users SET role_id = NULL WHERE id = ?').run(bare.id);
  file.close();
  r = await U.call('PATCH', `/api/users/${bare.id}`, { cellulare: '3334445555' });
  check(r.status === 200, 'gestore: un utente senza ruolo non ha permessi, si può gestire', seen(r));

  // Sé stessi: i propri dati sì, la password solo da Cambia password (chiede quella attuale), un ruolo più alto no
  const V = await signedIn('gestore2', gestione.id);
  for (const [who, s, id] of [['gestore', V, V.id], ['amministratore', A, (await A.call('GET', '/api/auth/me')).body.user.id]]) {
    r = await s.call('PATCH', `/api/users/${id}`, { newPassword: 'Provvisoria5' });
    check(r.status === 400 && r.body.field === 'newPassword' && /Cambia password/.test(r.body.error), `${who}: la propria password non si cambia senza quella attuale`, seen(r));
  }
  check(!(await enters('gestore2', 'Provvisoria5')) && (await A.call('GET', '/api/users')).status === 200, '  e resta quella di prima');
  check((await V.call('PATCH', `/api/users/${V.id}`, { cellulare: '3336667777', roleId: gestione.id })).status === 200, 'gestore: modifica la propria scheda');
  refused(await V.call('PATCH', `/api/users/${V.id}`, { roleId: role('admin').id }), NOT_ROLE, 'gestore: non promuove sé stesso', 'roleId');
  check((await userNow(V.id)).roleId === gestione.id, '  e il suo ruolo resta quello');

  // Ruoli: consultare sì, cambiare no
  r = await U.call('GET', '/api/roles');
  const offered = r.body.roles?.filter((x) => x.assignable).map((x) => x.name).sort().join();
  check(r.status === 200 && r.body.canEdit === false && offered === 'Agente,Gestore utenti', 'gestore: consulta i ruoli e sa quali può dare', offered);
  r = await A.call('GET', '/api/roles');
  check(r.body.canEdit === true && r.body.roles.every((x) => x.assignable), 'admin: può cambiare e dare tutti i ruoli');
  const unused = await newRole('Mai usato', []);
  refused(await U.call('POST', '/api/roles', { name: 'Ruolo del gestore', permissions: [] }), NOT_ROLES, 'gestore: non crea ruoli');
  refused(await U.call('PUT', `/api/roles/${unused.id}`, { name: 'Rinominato' }), NOT_ROLES, 'gestore: non modifica ruoli');
  refused(await U.call('DELETE', `/api/roles/${unused.id}`), NOT_ROLES, 'gestore: non elimina ruoli');
  refused(await U.call('PUT', `/api/roles/${gestione.id}`, { permissions: r.body.permissions.map((p) => p.key) }), NOT_ROLES, 'gestore: non aggiunge permessi al proprio ruolo');
  const kept = (await A.call('GET', '/api/roles')).body.roles;
  check(kept.find((x) => x.id === gestione.id).permissions.join() === 'users.manage' && kept.some((x) => x.name === 'Mai usato') && !kept.some((x) => x.name === 'Ruolo del gestore'), '  e i ruoli restano com\'erano');

  // Tutti i permessi senza essere Amministratore: il ruolo Amministratore resta fuori portata
  const W = await signedIn('vice', (await newRole('Vice', r.body.permissions.map((p) => p.key))).id);
  const boss = await newUser('capo', role('admin').id);
  refused(await W.call('PATCH', `/api/users/${boss.id}`, { newPassword: 'Rubata12345' }), NOT_USER, 'tutti i permessi: non gestisce un amministratore');
  refused(await W.call('POST', '/api/users', { username: 'nuovocapo', fullName: 'NUOVO CAPO', roleId: role('admin').id, password: 'Provvisoria1' }), NOT_ROLE, 'tutti i permessi: non crea un amministratore', 'roleId');
  check(!(await exists('nuovocapo')), '  e l\'amministratore non c\'è');
  refused(await W.call('POST', '/api/roles', { name: 'Ruolo del vice' }), NOT_ROLES, 'tutti i permessi: non crea ruoli');
  r = await W.call('POST', '/api/users', { username: 'ufficio', fullName: 'UFFICIO PROVA', roleId: role('backoffice').id, password: 'Provvisoria1' });
  check(r.status === 201, 'tutti i permessi: crea un utente Backoffice', seen(r));

  // Portafoglio: chi riassegna clienti senza vederli tutti cede solo il proprio
  const P = await signedIn('cedente', (await newRole('Cedente', ['clients.assign'])).id);
  const other = await signedIn('altro', role('agent').id);
  const clientOf = async (s, cognome) => (await s.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'Portafoglio' })).body.client.id;
  const ownerOf = async (id) => (await A.call('GET', `/api/clients/${id}`)).body.client.assignedAgentId;
  const [his, mine] = [await clientOf(other, 'Altrui'), await clientOf(P, 'Proprio')];
  const NOT_YOURS = /^Puoi trasferire solo il tuo portafoglio/;
  refused(await P.call('POST', `/api/users/${P.id}/transfer-portfolio`, { fromUserId: other.id, includeMandates: true }), NOT_YOURS, 'portafoglio: non prende quello di un altro');
  check(await ownerOf(his) === other.id, '  e il cliente resta all\'altro agente');
  refused(await P.call('POST', `/api/users/${titolare.id}/transfer-portfolio`, { fromUserId: other.id }), NOT_YOURS, 'portafoglio: non sposta quello di un altro a un terzo');
  check(await ownerOf(his) === other.id, '  e il cliente non passa al terzo');
  refused(await P.call('POST', `/api/users/${P.id}/transfer-portfolio`, { fromUserId: 999999 }), NOT_YOURS, 'portafoglio: stessa risposta per un utente inesistente');
  r = await P.call('POST', `/api/users/${other.id}/transfer-portfolio`, { fromUserId: P.id });
  check(r.status === 200 && await ownerOf(mine) === other.id, 'portafoglio: cede il proprio', seen(r));

  // Backoffice come prima: sposta il portafoglio di chiunque, non gestisce utenti e ruoli
  const B = await signedIn('sportello', role('backoffice').id);
  r = await B.call('POST', `/api/users/${titolare.id}/transfer-portfolio`, { fromUserId: other.id });
  check(r.status === 200 && await ownerOf(mine) === titolare.id, 'backoffice: trasferisce il portafoglio di un altro', seen(r));
  r = [await B.call('POST', '/api/users', { username: 'x-prova' }), await B.call('GET', '/api/roles'), await B.call('POST', '/api/roles', { name: 'Ruolo prova' })];
  check(r.every((x) => x.status === 403), 'backoffice: utenti e ruoli restano negati', r.map((x) => x.status).join());

  // Elenco utenti: i dati della scheda solo a chi gestisce gli utenti, agli altri nome, stato, ruolo e conteggi
  await A.call('PATCH', `/api/users/${other.id}`, { iban: 'IT60X0542811101000000123456', codiceFiscale: 'RSSMRA80A01F205X', notes: 'Nota riservata' });
  const listed = async (s) => (await s.call('GET', '/api/users')).body.users.find((u) => u.id === other.id);
  const SHORT = 'active,clients,contracts,fullName,id,mandates,portalAccounts,role';
  for (const [who, s] of [['backoffice', B], ['chi solo riassegna', P]]) {
    const keys = Object.keys(await listed(s)).sort((a, b) => a.localeCompare(b)).join();
    check(keys === SHORT, `elenco utenti, ${who}: niente IBAN, codice fiscale, indirizzo e note`, keys);
  }
  for (const [who, s] of [['gestore', U], ['amministratore', A]]) {
    const u = await listed(s);
    check(u.iban === 'IT60X0542811101000000123456' && u.codiceFiscale === 'RSSMRA80A01F205X' && u.notes === 'NOTA RISERVATA', `elenco utenti, ${who}: scheda completa`);
  }

  // Dalla scheda cliente l'agente si cambia solo con il permesso di riassegnare
  const watcher = await signedIn('osservatore', (await newRole('Osservatore', ['clients.all'])).id);
  const kept2 = await clientOf(other, 'Conteso');
  const cardOf = async () => (await A.call('GET', `/api/clients/${kept2}`)).body.client;
  r = await watcher.call('PUT', `/api/clients/${kept2}`, { notes: 'Non salvare', assignedAgentId: titolare.id });
  refused(r, /^Per cambiare l'agente del cliente/, 'scheda cliente: senza il permesso l\'agente non si cambia', 'assignedAgentId');
  let card = await cardOf();
  check(card.assignedAgentId === other.id && card.notes !== 'NON SALVARE', '  e della scheda non si salva niente');
  r = await watcher.call('PUT', `/api/clients/${kept2}`, { notes: 'Da salvare', assignedAgentId: other.id });
  card = await cardOf();
  check(r.status === 200 && card.assignedAgentId === other.id && card.notes === 'DA SALVARE', 'scheda cliente: con lo stesso agente si salva', seen(r));
  r = await B.call('PUT', `/api/clients/${kept2}`, { notes: 'Passato', assignedAgentId: titolare.id });
  card = await cardOf();
  check(r.status === 200 && card.assignedAgentId === titolare.id && card.notes === 'PASSATO', 'scheda cliente: chi può riassegnare cambia agente e dati insieme', seen(r));
  r = await watcher.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Nuovo', nome: 'Per Altri', assignedAgentId: other.id });
  check(r.status === 201 && r.body.client.assignedAgentId === other.id, 'cliente nuovo per un altro agente: non è una riassegnazione', seen(r));

  // Utente con clienti che non si elimina: a Passaggio clienti si manda solo chi lo può aprire
  const [mineToMove, asked] = [await A.call('DELETE', `/api/users/${other.id}`), await U.call('DELETE', `/api/users/${other.id}`)];
  check(mineToMove.status === 409 && /in Passaggio clienti/.test(mineToMove.body.error) && asked.status === 409 && /chiedi a chi può riassegnarli/.test(asked.body.error), 'eliminare un utente con clienti: ognuno legge cosa può fare', asked.body.error);

  // Passaggio con i mandati: il collegamento al portale passa, nome utente e password no
  const from = await newUser('cedeportale', role('agent').id), to = await signedIn('riceveportale', role('agent').id);
  const withDb = (fn) => { const d = new DatabaseSync(path.join(DATA, 'wattly.db')); d.exec('PRAGMA busy_timeout = 5000;'); try { return fn(d); } finally { d.close(); } };
  const day = '2026-01-10T08:00:00.000Z';
  withDb((d) => {
    d.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, last_sync_at, created_at, updated_at) VALUES (?, ?, 'agente.prova', 'segreto-cifrato', 1, ?, ?, ?)").run(from.id, portalId, day, day, day);
    d.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, first_seen_at, last_seen_at) VALUES (?, ?, 'passaggio-1', ?, ?)").run(portalId, from.id, day, day);
    d.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, synced_at) VALUES (?, ?, 'Mandante Prova', ?)").run(portalId, from.id, day);
  });
  r = await A.call('POST', `/api/users/${to.id}/transfer-portfolio`, { fromUserId: from.id, includeMandates: true });
  const moved2 = withDb((d) => ({
    account: { ...d.prepare('SELECT user_id, username, secret_enc, auto_sync, last_sync_at FROM portal_accounts WHERE portal_id = ?').get(portalId) },
    rows: ['portal_contracts', 'commission_plans'].map((t) => d.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE portal_id = ? AND user_id = ?`).get(portalId, to.id).n).join()
  }));
  check(r.body.portalAccounts === 1 && moved2.account.user_id === to.id && moved2.account.last_sync_at === day && moved2.rows === '1,1', 'passaggio con mandati: collegamento, righe e piani passano', JSON.stringify(moved2));
  check(moved2.account.username === '' && moved2.account.secret_enc === null && moved2.account.auto_sync === 0, 'passaggio con mandati: nome utente e password del portale non passano', JSON.stringify(moved2.account));
  const link = (await to.call('GET', '/api/portal')).body.portals?.find((x) => x.id === portalId)?.account;
  check(link?.hasSavedPassword === false && /arriva da un altro utente, senza password/.test(link.lastError), '  e chi lo riceve lo legge in Accessi ai portali', JSON.stringify(link));

  // Salvataggio di un ruolo non riuscito a metà: nome, permessi e profili restano tutti com'erano
  const half = (await newRole('Intero', ['clients.all', 'backup.manage'])).id;
  await signedIn('intero', half);
  const snapshot = async () => {
    const x = (await A.call('GET', '/api/roles')).body.roles;
    const users = (await A.call('GET', '/api/users')).body.users;
    return JSON.stringify([x.map((y) => [y.name, [...y.permissions].sort((a, b) => a.localeCompare(b))]), users.find((u) => u.username === 'intero').role]);
  };
  const sql = (text) => { const d = new DatabaseSync(path.join(DATA, 'wattly.db')); d.exec('PRAGMA busy_timeout = 5000;'); d.exec(text); d.close(); };
  // Cambio agente non riuscito: non si salvano nemmeno i dati della scheda
  sql("CREATE TRIGGER prova_passaggio BEFORE INSERT ON timeline_events WHEN NEW.title = 'Cambio assegnatario' BEGIN SELECT RAISE(ABORT, 'prova'); END");
  const before = JSON.stringify(await cardOf());
  r = await B.call('PUT', `/api/clients/${kept2}`, { notes: 'Salvato a metà', assignedAgentId: other.id });
  check(r.status === 500 && JSON.stringify(await cardOf()) === before, 'scheda cliente: se l\'agente non cambia non si salvano nemmeno i dati', `${r.status} ${(await cardOf()).notes}`);
  sql('DROP TRIGGER prova_passaggio');
  r = await B.call('PUT', `/api/clients/${kept2}`, { notes: 'Salvato intero', assignedAgentId: other.id });
  card = await cardOf();
  check(r.status === 200 && card.notes === 'SALVATO INTERO' && card.assignedAgentId === other.id, '  e tolto l\'errore si salva tutto', seen(r));

  const untouched = await snapshot();
  sql("CREATE TRIGGER prova_blocco BEFORE INSERT ON role_permissions WHEN NEW.permission = 'audit.view' BEGIN SELECT RAISE(ABORT, 'prova'); END");
  r = await A.call('PUT', `/api/roles/${half}`, { name: 'Cambiato a metà', permissions: ['users.manage', 'audit.view'] });
  check(r.status === 500 && await snapshot() === untouched, 'ruolo non salvato a metà: tutto come prima', r.status);
  r = await A.call('POST', '/api/roles', { name: 'Nato a metà', permissions: ['users.manage', 'audit.view'] });
  check(r.status === 500 && await snapshot() === untouched, 'ruolo nuovo non salvato a metà: non resta', r.status);
  sql('DROP TRIGGER prova_blocco');
  r = await A.call('PUT', `/api/roles/${half}`, { name: 'Cambiato intero', permissions: ['audit.view'] });
  check(r.status === 200 && r.body.role.name === 'Cambiato intero' && r.body.role.permissions.join() === 'audit.view', 'ruolo salvato tutto insieme', seen(r));

  // KO del portale: Oggi, il menu e Pratiche dal portale aperto da lì danno lo stesso numero
  const people = [];
  for (const username of ['ko.prima', 'ko.adesso']) {
    const { user } = (await A.call('POST', '/api/users', { username, password: 'Provvisoria1', fullName: `Prova ${username}`, roleId: role('agent').id, profileUnlocked: true })).body;
    const s = session(srv.base, UA);
    await s.login(username, 'Provvisoria1', 'AgenteKo2027');
    people.push({ id: user.id, s });
  }
  const [previous, agent] = people;
  const { client: koClient } = (await agent.s.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'KO', nome: 'PROVA' })).body;
  const deal = async (status) => (await agent.s.call('POST', '/api/contracts', { clientId: koClient.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', operationType: 'SWITCH', status })).body.contract.id;
  const [koDeal, openDeal] = [await deal('KO'), await deal('IN_LAVORAZIONE')];
  const now = new Date().toISOString();
  const row = (who, key, { stato = 'KO', signed = null, changed = null, contract = null, pod = null, first = '2026-01-01', last = now }) =>
    sql(`INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, ragione_sociale, gestore, tipologia, stato, data_contratto, status_changed_at, contract_id, pod_pdr, first_seen_at, last_seen_at)
      VALUES (${[portalId, who.id, `'${key}'`, `'${key}'`, "'RIGA DI PROVA'", "'ALFA ENERGIA'", "'Luce'", `'${stato}'`, signed && `'${signed}'`, changed && `'${changed}'`, contract, pod && `'${pod}'`, `'${first}'`, `'${last}'`].map((v) => v ?? 'NULL').join()})`);
  row(agent, 'firmata', { signed: localDay(-100) });
  row(agent, 'cambiata', { signed: '2025-01-01', changed: now });
  row(agent, 'vecchia', { signed: localDay(-121), changed: new Date(Date.now() - 8 * 86400000).toISOString() });
  row(agent, 'stornata', { stato: 'Storno', changed: now });
  row(agent, 'con-pratica', { changed: now, contract: koDeal, pod: 'IT001E00000001' });
  row(previous, 'di-prima', { changed: now, contract: koDeal, pod: 'IT001E00000001' });
  row(agent, 'codice-vecchio', { changed: now, contract: openDeal, pod: 'IT001E00000002', last: '2026-02-01' });
  row(agent, 'codice-nuovo', { stato: 'In lavorazione', contract: openDeal, pod: 'IT001E00000002', first: '2026-03-01' });
  const numbers = async (s) => {
    const [today, menu, page] = [(await s.call('GET', '/api/dashboard/today')).body, (await s.call('GET', '/api/dashboard/counts')).body, (await s.call('GET', '/api/portal/contracts?group=gestire')).body];
    const ofPortal = today.ko.filter((k) => k.source === 'portale');
    return { today: today.koCount, menu: menu.ko, onPortal: menu.koOnPortal, shown: ofPortal.length, page: page.rows.length, chip: page.counts.gestire, codes: page.rows.map((x) => x.contractCode).sort().join(), counts: page.counts };
  };
  // Senza agenzia né account il portale non è configurato: le sue righe non si contano da nessuna parte, e la pagina dice quante sono
  const unset = await numbers(agent.s), { notSetUp } = (await agent.s.call('GET', '/api/portal/contracts')).body;
  check([unset.today, unset.menu, unset.page, unset.chip].join() === '1,1,0,0' && notSetUp.length === 1 && notSetUp[0].rows === 7 && !notSetUp[0].agency, 'KO: portale non configurato, resta solo la pratica di Wattly e le righe fuori elenco sono dette', JSON.stringify({ unset, notSetUp }));
  sql(`INSERT INTO agencies (name, portal_id, created_at, updated_at) VALUES ('Agenzia Passaggio', ${portalId}, 'x', 'x')`);
  sql(`INSERT OR IGNORE INTO portal_accounts (user_id, portal_id, username, secret_enc, created_at, updated_at) VALUES (${agent.id}, ${portalId}, 'ko', 'x', 'x', 'x')`);
  const ofAgent = await numbers(agent.s);
  check([ofAgent.today, ofAgent.menu, ofAgent.page, ofAgent.chip].join() === '4,4,4,4' && ofAgent.onPortal && ofAgent.codes === 'cambiata,con-pratica,firmata,stornata', 'KO, agente: stesso numero in Oggi, nel menu e in Pratiche dal portale; fuori le vecchie e i codici sostituiti', JSON.stringify(ofAgent));
  const before4 = await numbers(previous.s);
  check([before4.today, before4.menu, before4.page, before4.chip].join() === '1,1,1,1', 'KO, agente di prima: la sua riga', JSON.stringify(before4));
  const everyone = await numbers(A);
  check(everyone.shown === 4 && everyone.page === 4 && everyone.chip === 4 && everyone.today === everyone.menu && everyone.codes === ofAgent.codes, 'KO, chi vede tutto: la pratica passata di mano conta una volta', JSON.stringify(everyone));
  const oneAgent = (await A.call('GET', `/api/portal/contracts?group=gestire&agentId=${agent.id}`)).body;
  const old = (await agent.s.call('GET', '/api/portal/contracts?group=ko')).body.rows.map((x) => x.contractCode);
  check(oneAgent.rows.length === 4 && oneAgent.counts.gestire === 4 && old.includes('vecchia') && !old.includes('stornata'), 'KO: per un solo agente le sue, e le vecchie restano nel gruppo KO', JSON.stringify([oneAgent.counts, old]));
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'RUOLI E2E: TUTTO OK' : 'RUOLI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
