// Local login with mandatory password change, agents, direct mandates and agencies, manual contracts,
// portfolio isolation between agents. Runs without private modules: the portal connector is absent.
// Temporary data folder, made-up data. Usage: node tests/auth_mandates_e2e.mjs
import fs from 'node:fs';
import { checker, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_auth_');
const srv = startServer(DATA, 3420);
const c = checker();
const { check } = c;

try {
  await srv.ready();
  const A = session(srv.base, 'AuthTest/1.0');

  // Local login + mandatory password change
  check((await A.call('POST', '/api/auth/login', { login: 'admin', password: 'wrong' })).status === 401, 'wrong password rejected');
  const l = await A.call('POST', '/api/auth/login', { login: 'admin', password: 'admin' });
  check(l.status === 200 && l.body.user.mustChangePassword === true, 'first login: password change required');
  check((await A.call('GET', '/api/dashboard/today')).status === 403, 'API blocked until the password is changed');
  check((await A.call('POST', '/api/auth/change-password', { currentPassword: 'admin', newPassword: 'NuovaPass2027' })).status === 200, 'password changed');
  check((await A.call('GET', '/api/dashboard/today')).status === 200, 'API available after the change');

  // Agent with a temporary password
  const u = await A.call('POST', '/api/users', { username: 'mario', fullName: 'Mario Agente', role: 'agent', password: 'Provvisoria1' });
  check(u.status === 201 && u.body.user.mustChangePassword === true, 'agent created with temporary password', JSON.stringify(u.body));

  // No portal connector in the public project
  const portals = await A.call('GET', '/api/portal');
  check(portals.status === 200 && portals.body.connector === false, 'no portal connector installed');

  const M = session(srv.base, 'AuthTest/1.0');
  await M.login('mario', 'Provvisoria1', 'MarioPass2027');
  check((await M.call('PUT', '/api/portal/1/account', { username: 'x', password: 'y' })).status !== 200, 'portal account cannot be linked without a connector');

  // Supplier and direct mandate entered by the agent
  const sup = await M.call('POST', '/api/suppliers', { name: 'Fornitore Diretto Test' });
  check(sup.status === 201, 'supplier created', JSON.stringify(sup.body));
  check((await M.call('POST', '/api/suppliers', { name: 'fornitore diretto test' })).body.existing === true, 'duplicate supplier recognised');
  const dir = await M.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: sup.body.supplier.id, agentCode: 'D-01' });
  check(dir.status === 201 && dir.body.mandate.label === 'Diretto Fornitore Diretto Test', 'direct mandate', JSON.stringify(dir.body));
  let r = await M.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: sup.body.supplier.id });
  check(r.status === 409 && r.body.field === 'supplierId', 'duplicate mandate rejected, error on the supplier', JSON.stringify(r.body));

  // Agency entered by the agent (no portal)
  // Rules page: the mandate state comes from the registered mandates and their dates
  const mandateOf = async (who, id) => (await who.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === id).mandate;
  const dirId = dir.body.mandate.id;
  check((await mandateOf(M, sup.body.supplier.id))?.status === 'ATTIVO', 'supplier with a registered mandate: active');
  await M.call('PUT', `/api/mandates/${dirId}`, { endDate: '2020-01-31' });
  check((await mandateOf(M, sup.body.supplier.id))?.status === 'SCADUTO', 'mandate past its end date: expired');
  await M.call('PUT', `/api/mandates/${dirId}`, { endDate: '', status: 'SOSPESO' });
  check((await mandateOf(M, sup.body.supplier.id))?.status === 'SOSPESO', 'suspended mandate');
  await M.call('PUT', `/api/mandates/${dirId}`, { status: 'ATTIVO' });
  const noMandate = await M.call('POST', '/api/suppliers', { name: 'Fornitore Senza Mandato' });
  check((await mandateOf(M, noMandate.body.supplier.id)) === null, 'supplier without mandates');

  const ag = await M.call('POST', '/api/mandates/agencies', { name: 'Terzista Prova', supplierIds: [sup.body.supplier.id] });
  check(ag.status === 201 && ag.body.agency.suppliers.length === 1, 'agency with its suppliers', JSON.stringify(ag.body));
  const agMandate = await M.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: ag.body.agency.id });
  check(agMandate.status === 201, 'agency mandate');

  // Editing cannot create duplicates: agency names, active mandates with the same agency
  const ag2 = await M.call('POST', '/api/mandates/agencies', { name: 'Terzista Due' });
  check(ag2.status === 201, 'second agency', JSON.stringify(ag2.body));
  r = await M.call('PUT', `/api/mandates/agencies/${ag2.body.agency.id}`, { name: ' terzista prova ' });
  check(r.status === 409 && r.body.field === 'name', 'agency renamed to an existing name: rejected on the name', JSON.stringify(r.body));
  r = await M.call('PUT', `/api/mandates/agencies/${ag2.body.agency.id}`, { name: 'TERZISTA DUE', referente: 'Anna' });
  check(r.status === 200 && r.body.agency.name === 'TERZISTA DUE', 'agency saved with its own name', JSON.stringify(r.body));
  const ag2Mandate = await M.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: ag2.body.agency.id });
  check(ag2Mandate.status === 201, 'mandate with the second agency');
  r = await M.call('PUT', `/api/mandates/${ag2Mandate.body.mandate.id}`, { agencyId: ag.body.agency.id });
  check(r.status === 409 && r.body.field === 'agencyId', 'mandate moved to an agency already in use: rejected on the agency', JSON.stringify(r.body));
  r = await M.call('PUT', `/api/mandates/${ag2Mandate.body.mandate.id}`, { notes: 'Nota' });
  check(r.status === 200, 'mandate saved without changing its agency', JSON.stringify(r.body));
  check((await M.call('PUT', `/api/mandates/${ag2Mandate.body.mandate.id}`, { status: 'CESSATO', agencyId: ag.body.agency.id })).status === 200, 'ended mandate may share the agency');
  r = await M.call('PUT', `/api/mandates/${ag2Mandate.body.mandate.id}`, { status: 'ATTIVO' });
  check(r.status === 409 && r.body.field === 'agencyId', 'ended duplicate cannot be reactivated', JSON.stringify(r.body));

  // Manual contract on the direct mandate
  const cl = await M.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'ROSSI MARIO', cognome: 'Rossi', nome: 'Mario', codiceFiscale: 'RSSMRA80A01F205X' });
  check(cl.status === 201, 'client created', JSON.stringify(cl.body));
  const ct = await M.call('POST', '/api/contracts', { clientId: cl.body.client.id, supplierId: sup.body.supplier.id, commodity: 'LUCE', mandateId: dir.body.mandate.id });
  check(ct.status === 201 && ct.body.contract.mandateChannel === 'Diretto Fornitore Diretto Test', 'contract on the mandate', JSON.stringify(ct.body));
  check((await M.call('DELETE', `/api/mandates/${dir.body.mandate.id}`)).status === 409, 'mandate with contracts cannot be deleted');
  check((await M.call('PUT', `/api/mandates/${dir.body.mandate.id}`, { status: 'CESSATO' })).status === 200, 'mandate ended');
  check((await M.call('GET', '/api/mandates?active=1')).body.mandates.length === 1, 'ended mandate not among the active ones');

  // Bulk link: contract moved to the agency mandate and back
  let bulk = await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: agMandate.body.mandate.id });
  check(bulk.status === 200 && bulk.body.updated === 1, 'bulk link', JSON.stringify(bulk.body));
  bulk = await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: null });
  check(bulk.body.updated === 1 && (await M.call('GET', '/api/contracts?mandateId=none')).body.contracts.length === 1, 'bulk unlink');
  check((await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [], mandateId: agMandate.body.mandate.id })).status === 400, 'empty list rejected');

  // Isolation: another agent sees nothing of Mario's
  await A.call('POST', '/api/users', { username: 'luigi', fullName: 'Luigi', role: 'agent', password: 'Provvisoria2' });
  const L = session(srv.base, 'AuthTest/1.0');
  await L.login('luigi', 'Provvisoria2', 'LuigiPass2027');
  check((await L.call('GET', '/api/clients')).body.clients.length === 0, 'other agent: no clients');
  check((await L.call('GET', '/api/mandates')).body.mandates.length === 0, 'other agent: no mandates');
  const shared = (await L.call('GET', '/api/mandates/agencies')).body.agencies.find((a) => a.name === 'Terzista Prova');
  check(shared && shared.canEdit === false, 'agencies shared but read-only for others');
  check((await L.call('PUT', `/api/mandates/agencies/${shared.id}`, { name: 'Rinominata' })).status === 403, 'agency of another agent not editable');
  check((await L.call('PUT', `/api/mandates/${dir.body.mandate.id}`, { status: 'ATTIVO' })).status === 404, 'mandate of another agent not visible');
  const own = await L.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: shared.id, userId: 1 });
  check(own.status === 201 && own.body.mandate.userId !== 1, 'an agent cannot create mandates for others');
  check((await L.call('POST', '/api/contracts', { clientId: cl.body.client.id, supplierName: 'X', mandateId: own.body.mandate.id })).status === 404, 'client of another agent');
  bulk = await L.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: own.body.mandate.id });
  check(bulk.body.updated === 0 && bulk.body.skippedNotFound === 1, 'contracts of another agent untouched', JSON.stringify(bulk.body));

  if (c.ok) console.log('AUTH E2E: TUTTO OK');
  else process.exitCode = 1;
} catch (e) {
  console.error('AUTH E2E: ERROR', e);
  process.exitCode = 1;
} finally {
  srv.stop();
  setTimeout(() => { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* in use */ } process.exit(process.exitCode || 0); }, 1500);
}
