// Local login with mandatory password change, agents, direct mandates and agencies, manual contracts,
// portfolio isolation between agents. Runs without modules: there is no portal connector.
// Temporary data folder, made-up data. Usage: node tests/auth_mandates_e2e.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addDataPortal, APP, checker, removeData, roleId, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_auth_');
let srv = startServer(DATA, 3420);
const c = checker();

/** Same format as the server (salt:scrypt). */
const hashOf = (p) => { const salt = crypto.randomBytes(16).toString('hex'); return `${salt}:${crypto.scryptSync(p, salt, 64).toString('hex')}`; };
const { check } = c;

try {
  await srv.ready();
  const A = session(srv.base, 'AuthTest/1.0');

  // An installation made with version 1.3.2 or earlier and never used: still on the published password
  // (a new one has none: tests/first_setup_e2e.mjs)
  const old = new DatabaseSync(path.join(DATA, 'wattly.db'));
  old.exec('PRAGMA busy_timeout = 5000;');
  old.prepare("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE username = 'admin'").run(hashOf('admin'));
  old.close();

  // Local login + mandatory password change
  check((await A.call('POST', '/api/auth/login', { login: 'admin', password: 'wrong' })).status === 401, 'wrong password rejected');
  const l = await A.call('POST', '/api/auth/login', { login: 'admin', password: 'admin' });
  check(l.status === 200 && l.body.user.mustChangePassword === true, 'first login: password change required');

  // Every API mounted by the server, called directly: only the account pages answer
  const mounted = [...fs.readFileSync(path.join(APP, 'server', 'src', 'server.ts'), 'utf8').matchAll(/app\.use\('(\/api\/[\w-]+)', \w+Router\)/g)].map((m) => m[1]).filter((p) => p !== '/api/auth');
  const blocked = async (who, label) => {
    const open = [];
    for (const p of [...mounted, '/api/dashboard/today', '/API/clients', '/api/clients/']) {
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        const r = await who.call(method, p, method === 'GET' ? undefined : {});
        if (r.status !== 403 || r.body.code !== 'PASSWORD_CHANGE_REQUIRED') open.push(`${method} ${p} ${r.status}`);
      }
    }
    check(mounted.length > 20 && open.length === 0, label, open.join(', '));
  };
  await blocked(A, `initial password: ${mounted.length} API groups refused`);
  check((await A.call('GET', '/api/auth/me')).body.user?.mustChangePassword === true, 'initial password: own account readable');
  const same = await A.call('POST', '/api/auth/change-password', { currentPassword: 'admin', newPassword: 'admin' });
  check(same.status === 400 && same.body.field === 'newPassword' && /iniziale/.test(same.body.error), 'the initial password cannot be chosen again', JSON.stringify(same.body));
  check((await A.call('POST', '/api/auth/logout')).status === 200 && (await A.call('GET', '/api/auth/me')).status === 401, 'initial password: sign-out allowed');
  await A.login('admin', 'admin');
  check((await A.call('POST', '/api/auth/change-password', { currentPassword: 'admin', newPassword: 'NuovaPass2027' })).status === 200, 'password changed');
  check((await A.call('GET', '/api/dashboard/today')).status === 200, 'API available after the change');

  // Existing installation still on the initial password, with a session already open: blocked from the next start.
  // Whoever already changed the password notices nothing.
  await A.call('POST', '/api/users', { username: 'cambiata', fullName: 'PASSWORD CAMBIATA', roleId: await roleId(A, 'admin'), password: 'Provvisoria1' });
  const K = session(srv.base, 'AuthTest/1.0');
  await K.login('cambiata', 'Provvisoria1', 'CambiataPass2027');
  const stopped = new Promise((r) => srv.proc.once('exit', r));
  srv.stop();
  await stopped;
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;'); // il server può scrivere nello stesso momento
  db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE username = 'admin'").run(hashOf('admin'));
  db.close();
  srv = startServer(DATA, 3420);
  await srv.ready();
  await blocked(A, 'existing installation: open session refused');
  const again = await session(srv.base, 'AltroPC/1.0').call('POST', '/api/auth/login', { login: 'admin', password: 'admin' });
  check(again.status === 200 && again.body.user.mustChangePassword === true, 'existing installation: change required at sign-in');
  check((await K.call('GET', '/api/auth/me')).body.user?.mustChangePassword === false && (await K.call('GET', '/api/dashboard/today')).status === 200, 'password already changed: session still open, nothing asked');
  check((await A.call('POST', '/api/auth/change-password', { currentPassword: 'admin', newPassword: 'NuovaPass2027' })).status === 200
    && (await A.call('GET', '/api/dashboard/today')).status === 200, 'existing installation: normal work after the change');

  // Agent with a temporary password
  const u = await A.call('POST', '/api/users', { username: 'mario', fullName: 'MARIO AGENTE', password: 'Provvisoria1', profileUnlocked: true });
  check(u.status === 201 && u.body.user.mustChangePassword === true, 'agent created with temporary password', JSON.stringify(u.body));

  // No module in the public project, so no portal
  const portals = await A.call('GET', '/api/portal');
  check(portals.status === 200 && portals.body.portals.length === 0, 'no portal without a module');

  const admin = '/api/portal/admin/portals';
  const listed = async () => (await A.call('GET', admin)).body.portals;
  check((await listed()).length === 0 && (await A.call('GET', '/api/mandates/agencies')).body.portals.length === 0, 'new database: no ready-made portal');
  // Portals come with their module: from here they are only edited, and their type never changes
  const crm = { name: 'CRM Prova', baseUrl: 'https://crm.example.com' };
  const linkId = addDataPortal(DATA, { name: 'Vecchio CRM', adapter: 'solo-link' });
  const dataId = addDataPortal(DATA, { name: 'Portale Dati', config: { plansPage: '/piani-miei' } });
  const gone = [await A.call('POST', admin, crm), await A.call('DELETE', `${admin}/${dataId}`), await A.call('DELETE', `${admin}/${linkId}`)].map((x) => x.status);
  check(gone.join() === '404,404,404' && (await listed()).length === 0, 'portals are neither added nor deleted by hand, and without their module they are not listed', gone.join());
  const hidden = [(await A.call('GET', '/api/portal')).body.portals, (await A.call('GET', '/api/mandates/agencies')).body.portals].map((x) => x.map((p) => p.id).join());
  const refused = [await A.call('PUT', `${admin}/${linkId}`, crm), await A.call('PUT', `/api/portal/${linkId}/account`, { username: 'x', password: 'y' }), await A.call('POST', '/api/mandates/agencies', { name: 'AGENZIA CRM', portalId: linkId })].map((x) => x.status);
  check(hidden.join('|') === '|' && refused.join() === '404,404,400', 'old link-only portal: not listed, not edited, not chosen for an agency', JSON.stringify([hidden, refused]));
  // How a portal in use is edited is in modules_e2e
  const unread = [await A.call('PUT', `${admin}/${dataId}`, crm), await A.call('PUT', `/api/portal/${dataId}/account`, { username: 'x', password: 'y' }), await A.call('POST', `/api/portal/${dataId}/sync`, {}), await A.call('POST', '/api/mandates/agencies', { name: 'AGENZIA DATI', portalId: dataId })];
  check(unread.every((x) => x.status === 409 && x.body.error.includes('Impostazioni → Moduli')), 'portal without its module: not edited, linked, updated or chosen for an agency', JSON.stringify(unread.map((x) => [x.status, x.body])));
  const raw = new DatabaseSync(path.join(DATA, 'wattly.db'));
  raw.exec('PRAGMA busy_timeout = 5000;');

  // Agency website: optional, a full http/https address; one already stored is not checked again
  const site = (website, id) => A.call(id ? 'PUT' : 'POST', `/api/mandates/agencies${id ? `/${id}` : ''}`, { ...(id ? {} : { name: 'Agenzia Sito' }), website });
  const badSites = [];
  for (const w of ['www.example.com', 'https://', 'javascript:alert(1)', 'ftp://example.com']) badSites.push(await site(w));
  check(badSites.every((x) => x.status === 400 && x.body.field === 'website'), 'agency website: refused when it is not a full address', JSON.stringify(badSites.map((x) => x.body)));
  const withSite = (await site(' https://crm.example.com/entra ')).body.agency;
  const siteNow = async () => (await A.call('GET', '/api/mandates/agencies')).body.agencies.find((a) => a.id === withSite.id).website;
  check(withSite.website === 'https://crm.example.com/entra' && await siteNow() === withSite.website, 'agency website stored', JSON.stringify(withSite));
  const untouched = await A.call('PUT', `/api/mandates/agencies/${withSite.id}`, { notes: 'Nota' });
  check(untouched.status === 200 && await siteNow() === withSite.website && (await site('www.example.com', withSite.id)).status === 400, 'agency saved without the website: it stays; a wrong one is refused');
  raw.prepare("UPDATE agencies SET website = 'vecchio sito' WHERE id = ?").run(withSite.id);
  check((await site('vecchio sito', withSite.id)).status === 200 && (await site('', withSite.id)).status === 200 && await siteNow() === null, 'website already stored: saved again as it is, or emptied');
  // An old link-only portal with downloaded rows keeps its agency, whose figures come from them: saving the agency does not detach it
  raw.prepare('UPDATE agencies SET portal_id = ? WHERE id = ?').run(linkId, withSite.id);
  const tied = await A.call('PUT', `/api/mandates/agencies/${withSite.id}`, { name: 'Agenzia Sito Due', portalId: linkId });
  check(tied.status === 200 && raw.prepare('SELECT portal_id AS p FROM agencies WHERE id = ?').get(withSite.id).p === linkId && tied.body.agency.portalId === null && tied.body.agency.portalName === null, 'agency of an old link-only portal: saved, still tied, portal not named', JSON.stringify(tied.body));
  raw.exec('DELETE FROM agencies; DELETE FROM portals');
  raw.close();

  const M = session(srv.base, 'AuthTest/1.0');
  await M.login('mario', 'Provvisoria1', 'MarioPass2027');

  // Supplier and direct mandate entered by the agent
  const sup = await M.call('POST', '/api/suppliers', { name: 'FORNITORE DIRETTO TEST' });
  check(sup.status === 201, 'supplier created', JSON.stringify(sup.body));
  check((await M.call('POST', '/api/suppliers', { name: 'FORNITORE DIRETTO TEST' })).body.existing === true, 'duplicate supplier recognised');
  const dir = await M.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: sup.body.supplier.id, codes: [{ code: 'D-01' }] });
  check(dir.status === 201 && dir.body.mandate.label === 'Diretto FORNITORE DIRETTO TEST', 'direct mandate', JSON.stringify(dir.body));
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
  const noMandate = await M.call('POST', '/api/suppliers', { name: 'FORNITORE SENZA MANDATO' });
  check((await mandateOf(M, noMandate.body.supplier.id)) === null, 'supplier without mandates');

  const ag = await M.call('POST', '/api/mandates/agencies', { name: 'TERZISTA PROVA', supplierIds: [sup.body.supplier.id] });
  check(ag.status === 201 && ag.body.agency.suppliers.length === 1, 'agency with its suppliers', JSON.stringify(ag.body));
  const agMandate = await M.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: ag.body.agency.id });
  check(agMandate.status === 201, 'agency mandate');

  // Editing cannot create duplicates: agency names, active mandates with the same agency
  const ag2 = await M.call('POST', '/api/mandates/agencies', { name: 'TERZISTA DUE' });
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
  check(ct.status === 201 && ct.body.contract.mandateChannel === 'Diretto FORNITORE DIRETTO TEST', 'contract on the mandate', JSON.stringify(ct.body));
  check((await M.call('DELETE', `/api/mandates/${dir.body.mandate.id}`)).status === 409, 'mandate with contracts cannot be deleted');
  check((await M.call('PUT', `/api/mandates/${dir.body.mandate.id}`, { status: 'CESSATO' })).status === 200, 'mandate ended');
  check((await M.call('GET', '/api/mandates?active=1')).body.mandates.length === 1, 'ended mandate not among the active ones');

  // Bulk link: contract moved to the agency mandate and back
  let bulk = await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: agMandate.body.mandate.id });
  check(bulk.status === 200 && bulk.body.updated === 1, 'bulk link', JSON.stringify(bulk.body));
  bulk = await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: null });
  check(bulk.body.updated === 1 && (await M.call('GET', '/api/contracts?mandateId=none')).body.contracts.length === 1, 'bulk unlink');
  const label = async () => (await M.call('GET', '/api/contracts?mandateId=none')).body.contracts[0]?.mandateChannel;
  check(await label() === 'Senza mandato', 'unlinked: the old mandate name is gone', String(await label()));
  await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: agMandate.body.mandate.id });
  const unlinked = await M.call('PUT', `/api/contracts/${ct.body.contract.id}`, { mandateId: null });
  check(unlinked.status === 200 && unlinked.body.contract.mandateChannel === 'Senza mandato', 'unlinked from the contract: same', JSON.stringify(unlinked.body).slice(0, 200));
  check((await M.call('POST', '/api/contracts/bulk-mandate', { contractIds: [], mandateId: agMandate.body.mandate.id })).status === 400, 'empty list rejected');

  // Isolation: another agent sees nothing of Mario's
  await A.call('POST', '/api/users', { username: 'luigi', fullName: 'Luigi', password: 'Provvisoria2', profileUnlocked: true });
  const L = session(srv.base, 'AuthTest/1.0');
  await L.login('luigi', 'Provvisoria2', 'LuigiPass2027');
  check((await L.call('GET', '/api/clients')).body.clients.length === 0, 'other agent: no clients');
  check((await L.call('GET', '/api/mandates')).body.mandates.length === 0, 'other agent: no mandates');
  const shared = (await L.call('GET', '/api/mandates/agencies')).body.agencies.find((a) => a.name === 'TERZISTA PROVA');
  check(shared && shared.canEdit === false, 'agencies shared but read-only for others');
  check((await L.call('PUT', `/api/mandates/agencies/${shared.id}`, { name: 'Rinominata' })).status === 403, 'agency of another agent not editable');
  check((await L.call('PUT', `/api/mandates/${dir.body.mandate.id}`, { status: 'ATTIVO' })).status === 404, 'mandate of another agent not visible');
  const own = await L.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: shared.id, userId: 1 });
  check(own.status === 201 && own.body.mandate.userId !== 1, 'an agent cannot create mandates for others');
  check((await L.call('POST', '/api/contracts', { clientId: cl.body.client.id, supplierName: 'X', mandateId: own.body.mandate.id })).status === 404, 'client of another agent');
  bulk = await L.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ct.body.contract.id], mandateId: own.body.mandate.id });
  check(bulk.body.updated === 0 && bulk.body.skippedNotFound === 1, 'contracts of another agent untouched', JSON.stringify(bulk.body));

  // Mandates to choose from: those of the client's agent for whoever sees all clients, only the fields needed to choose
  const { role } = (await A.call('POST', '/api/roles', { name: 'Vede tutti', permissions: ['clients.all'] })).body;
  await A.call('POST', '/api/users', { username: 'vede', fullName: 'VEDE TUTTI', password: 'Provvisoria3', roleId: role.id });
  const V = session(srv.base, 'AuthTest/1.0');
  await V.login('vede', 'Provvisoria3', 'VedePass2027');
  const marioId = u.body.user.id;
  await M.call('PUT', `/api/mandates/${agMandate.body.mandate.id}`, { notes: 'Nota riservata', codes: [{ code: 'SEGRETO-1' }], levels: [{ level: '9,9' }] });
  const choices = async (who, q = '') => (await who.call('GET', `/api/mandates/choices${q}`)).body.mandates;
  const seen = await choices(V, `?active=1&userId=${marioId}`);
  check(seen.length === 1 && seen[0].id === agMandate.body.mandate.id && Object.keys(seen[0]).sort().join() === 'anySupplier,id,label,status,suppliers,userId,userName' && !/riservata|SEGRETO|9,9/.test(JSON.stringify(seen)),
    'whoever sees all clients: the agent\'s mandates with only what is needed to choose one', JSON.stringify(seen));
  check((await V.call('GET', `/api/mandates?userId=${marioId}`)).body.mandates.length === 0, 'whoever sees all clients: the full list is still only their own');
  const forLuigi = [await choices(L), await choices(L, `?userId=${marioId}`), await choices(L, '?userId=1&active=1')];
  check(forLuigi.every((x) => x.length === 1 && x[0].id === own.body.mandate.id), 'agent without clients.all: only their own mandates, whoever is asked for', JSON.stringify(forLuigi));

  if (c.ok) console.log('AUTH E2E: TUTTO OK');
  else process.exitCode = 1;
} catch (e) {
  console.error('AUTH E2E: ERROR', e);
  process.exitCode = 1;
} finally {
  srv.stop();
  await removeData(DATA);
}
