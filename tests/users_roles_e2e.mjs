// Utenti, ruoli e permessi (Fase 32): schede utente con campi separati, ruoli personalizzati e permessi, codici agente
// per mandato (nessuno, uno o più), trasferimento con mandati, completamento delle schede dai documenti (livello esteso).
// Cartella dati temporanea, dati inventati. Uso (da app/): node tests/users_roles_e2e.mjs
import { adminSession, checker, fakeBillPdf, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_ruoli_');
const srv = startServer(DATA, 3415);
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
  check(r.status === 201 && rossi.fullName === 'Mario Rossi' && rossi.codiceFiscale === 'RSSMRA80A01F205X' && rossi.indirizzoProv === 'MN', 'utente creato, nome calcolato e dati in forma standard', JSON.stringify(rossi && { n: rossi.fullName, cf: rossi.codiceFiscale }));
  check(rossi.agentCodes.length === 0 && rossi.mandates === 0, 'nessun codice agente: ammesso');
  r = await A.call('PATCH', `/api/users/${rossi.id}`, { cognome: 'Rossini' });
  check(r.body.user.fullName === 'Mario Rossini', 'cambio cognome aggiorna il nome mostrato');
  // senza roleId il ruolo è Agente; il vecchio campo `role` non assegna permessi
  r = await A.call('POST', '/api/users', { username: 'senzaruolo', fullName: 'Utente Senza Ruolo', role: 'admin', password: 'Provvisoria1' });
  check(r.status === 201 && r.body.user.roleName === 'Agente', 'senza roleId si crea un agente, il campo role è ignorato', r.body.user?.roleName);

  // Codici agente: nessuno, uno per mandato, più per fornitore
  const G = session(srv.base, UA);
  await G.login('mrossi', 'Provvisoria1', 'AgenteProva2028');
  const s1 = (await G.call('POST', '/api/suppliers', { name: 'Fornitore Uno' })).body.supplier;
  const s2 = (await G.call('POST', '/api/suppliers', { name: 'Fornitore Due' })).body.supplier;
  const agency = (await A.call('POST', '/api/mandates/agencies', { name: 'Agenzia Prova', supplierIds: [s1.id, s2.id] })).body.agency;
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
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'RUOLI E2E: TUTTO OK' : 'RUOLI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
