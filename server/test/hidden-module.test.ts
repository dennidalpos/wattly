// Modulo spento, con i suoi dati salvati: che cosa sparisce, che cosa si rifiuta e che cosa resta. Rotte vere, modulo e dati inventati, cartella temporanea.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { localDay } from '../../shared/src/local-day.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_nascosto_'));
process.env.APP_DATA_DIR = dir;
delete process.env.WATTLY_NO_PRIVATE;
const { MODULES_DIR, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { activeModules } = await import('../src/plugins/index.js');
const { setModuleEnabled } = await import('../src/plugins/loader.js');
const { createSession } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/security.js');
const { SCHEMA_SQL } = await import('../src/db/schema-sql.js');
const { applyVersionedMigrations } = await import('../src/db/versions.js');
const { ensureRoles } = await import('../src/services/system/permissions.js');
const { importTable } = await import('../src/services/clients/table-import.js');

const NOW = '2026-12-01T00:00:00.000Z';
const ids: Record<string, number> = {};
let server: import('node:http').Server;
let token = '';
const insert = (query: string, ...values: Array<string | number | null>) => Number(sqlite.prepare(query).run(...values).lastInsertRowid);
const one = (query: string, ...values: Array<string | number>) => ({ ...sqlite.prepare(query).get(...values) }) as Record<string, unknown>;
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  return { status: r.status, body: (() => { try { return JSON.parse(text); } catch { return text; } })() as any };
};
/** Esegue con il modulo spento, poi lo riaccende. */
async function off(work: () => Promise<void>): Promise<void> {
  const on = activeModules.splice(0);
  try { await work(); } finally { activeModules.push(...on); }
}
/** Rifiutata, con il nome del modulo, dove si accende. */
function refused(r: { status: number; body: { error?: string } }, what: string): void {
  assert.equal(r.status, 409, `${what}: ${JSON.stringify(r.body)}`);
  assert.match(r.body.error ?? '', /«Modulo Prova»/, what);
  assert.match(r.body.error ?? '', /Impostazioni → Moduli/, what);
}

before(async () => {
  const folder = path.join(MODULES_DIR, 'prova');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'modulo.json'), JSON.stringify({ id: 'prova', name: 'Modulo Prova', version: '1.0.0', wattly: '1.0.0' }));
  fs.writeFileSync(path.join(folder, 'index.js'), `export default {
    suppliers: [{ slug: 'alfa', name: 'ALFA PROVA', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'] } }, { slug: 'beta', name: 'Beta Prova', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'] } }],
    portal: { adapter: 'finto', site: { name: 'Portale Prova', url: 'https://portale.example.com' }, testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => ({}), getJob: () => undefined } };`);
  applyVersionedMigrations(() => { sqlite.exec(SCHEMA_SQL); ensureRoles(); });
  setModuleEnabled('prova', true);
  await initDatabase();
  assert.deepEqual(activeModules.map((m) => m.id), ['prova']);
  sqlite.exec('UPDATE users SET must_change_password = 0');
  ids.user = Number(one('SELECT id FROM users LIMIT 1').id);
  token = await createSession(ids.user, 'prova');
  ids.portal = Number(one("SELECT id FROM portals WHERE adapter = 'finto'").id);
  [ids.alfa, ids.beta] = ['alfa', 'beta'].map((slug) => Number(one('SELECT id FROM suppliers WHERE slug = ?', slug).id));
  ids.hand = insert("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES ('mano', 'A Mano', '{}', ?)", NOW);
  ids.client = insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, created_at, updated_at) VALUES (?, 'PRIVATE', 'PROVA CLIENTE', 'PROVA', 'CLIENTE', ?, ?)", ids.user, NOW, NOW);
  ids.document = insert("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, portal_id) VALUES ('ALFA PROVA', 'alfa', '', 'cte alfa.pdf', 'CTE', ?, NULL)", NOW);
  ids.portalDocument = insert("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, portal_id) VALUES ('A Mano', 'mano', '', 'cte portale.pdf', 'CTE', ?, ?)", NOW, ids.portal);
  const routes = {
    portal: (await import('../src/routes/portal.js')).portalRouter, suppliers: (await import('../src/routes/suppliers.js')).suppliersRouter,
    mandates: (await import('../src/routes/mandates.js')).mandatesRouter, contracts: (await import('../src/routes/contracts.js')).contractsRouter,
    modulistica: (await import('../src/routes/modulistica.js')).modulisticaRouter, dashboard: (await import('../src/routes/dashboard.js')).dashboardRouter,
    'first-steps': (await import('../src/routes/first-steps.js')).firstStepsRouter
  };
  const app = express();
  app.use(cookieParser(), express.json());
  for (const [name, router] of Object.entries(routes)) app.use(`/api/${name}`, router);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('portale: non è in nessun elenco e non si usa; il proprio accesso si scollega lo stesso', async () => {
  assert.equal((await call('PUT', `/portal/${ids.portal}/account`, { username: 'agente', password: 'PasswordDiProva1' })).status, 200);
  assert.deepEqual((await call('GET', '/portal')).body.portals.map((p: { id: number }) => p.id), [ids.portal]);
  await off(async () => {
    assert.deepEqual((await call('GET', '/portal')).body.portals, []);
    assert.deepEqual((await call('GET', '/portal/admin/portals')).body.portals, []);
    refused(await call('PUT', `/portal/${ids.portal}/account`, { username: 'altro', password: 'PasswordDiProva1' }), 'collegare');
    refused(await call('PATCH', `/portal/${ids.portal}/account`, { autoSync: false }), 'cambiare l\'accesso');
    refused(await call('POST', `/portal/${ids.portal}/sync`, {}), 'aggiornare');
    refused(await call('PUT', `/portal/admin/portals/${ids.portal}`, { name: 'Cambiato', baseUrl: 'https://altro.example.com' }), 'modificare il portale');
    assert.equal(one('SELECT username FROM portal_accounts').username, 'agente');
    assert.equal(one('SELECT name FROM portals WHERE id = ?', ids.portal).name, 'Portale Prova');
    const steps = (await call('GET', '/first-steps')).body;
    assert.ok(steps.admin.length > 0 && !steps.admin.some((x: { key: string }) => x.key === 'portale'), 'niente passo del portale');
    assert.equal((await call('DELETE', `/portal/${ids.portal}/account`)).status, 200);
    assert.equal(one('SELECT COUNT(*) as n FROM portal_accounts').n, 0);
  });
});

test('fornitore: non si vede, non si cambia, non si rifà con lo stesso nome; riacceso è com\'era', async () => {
  const list = async () => (await call('GET', '/suppliers')).body.suppliers as Array<{ id: number; name: string }>;
  const before = await list();
  const saved = one('SELECT * FROM suppliers WHERE id = ?', ids.alfa);
  await off(async () => {
    assert.deepEqual((await list()).map((s) => s.id), [ids.hand]);
    refused(await call('PUT', `/suppliers/${ids.alfa}`, { name: 'Cambiato' }), 'modificare');
    refused(await call('DELETE', `/suppliers/${ids.alfa}`), 'eliminare');
    refused(await call('POST', `/suppliers/${ids.alfa}/merge-into/${ids.hand}`), 'unire');
    refused(await call('POST', `/suppliers/${ids.hand}/merge-into/${ids.alfa}`), 'unire a uno nascosto');
    refused(await call('PUT', `/suppliers/${ids.alfa}/affiliations/diretti`, {}), 'regole di un\'affiliazione');
    refused(await call('DELETE', '/suppliers/logo/alfa'), 'logo');
    for (const name of ['ALFA PROVA', '  alfa prova ']) refused(await call('POST', '/suppliers', { name }), `rifare «${name}»`);
    refused(await call('PUT', `/suppliers/${ids.hand}`, { name: 'ALFA PROVA' }), 'dare il suo nome a un altro');
  });
  assert.deepEqual(one('SELECT * FROM suppliers WHERE id = ?', ids.alfa), saved);
  assert.deepEqual(await list(), before);
});

test('mandati, agenzie e pratiche che lo usano già: si vedono con il suo nome, si salvano e non perdono niente', async () => {
  const made = await call('POST', '/mandates', { kind: 'DIRETTO', supplierId: ids.alfa, codes: [{ code: 'A1' }] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const direct = made.body.mandate.id as number;
  const agency = (await call('POST', '/mandates/agencies', { name: 'Agenzia Prova', portalId: ids.portal, supplierIds: [ids.alfa, ids.beta, ids.hand] })).body.agency.id as number;
  const agencyMandate = (await call('POST', '/mandates', { kind: 'AGENZIA', agencyId: agency, codes: [{ code: 'B1', supplierId: ids.alfa }] })).body.mandate.id as number;
  const contract = (await call('POST', '/contracts', { clientId: ids.client, supplierId: ids.alfa, mandateId: direct, commodity: 'LUCE', status: 'FIRMATO' })).body.contract.id as number;
  const suppliersOf = () => (sqlite.prepare('SELECT supplier_id as id FROM agency_suppliers WHERE agency_id = ? ORDER BY supplier_id').all(agency) as Array<{ id: number }>).map((r) => r.id);
  const kept = suppliersOf();
  const mandateOf = async (id: number) => (await call('GET', '/mandates')).body.mandates.find((m: { id: number }) => m.id === id);
  const agencyOf = async () => (await call('GET', '/mandates/agencies')).body.agencies.find((a: { id: number }) => a.id === agency);
  assert.equal((await mandateOf(agencyMandate)).portalSync, true);

  await off(async () => {
    const shown = await mandateOf(direct);
    assert.deepEqual([shown.supplierName, shown.suppliers, shown.anySupplier], ['ALFA PROVA', [], false]);
    assert.equal((await call('PUT', `/mandates/${direct}`, { ...shown, notes: 'corretto' })).status, 200, 'si salva senza cambiare fornitore');
    refused(await call('POST', '/mandates', { kind: 'DIRETTO', supplierId: ids.beta }), 'mandato nuovo');
    refused(await call('PUT', `/mandates/${direct}`, { ...shown, supplierId: ids.beta }), 'mandato passato a un fornitore nascosto');

    const via = await mandateOf(agencyMandate);
    assert.deepEqual([via.portalId, via.portalName, via.portalSync, via.portalLinked], [null, null, false, false], 'vale come senza portale');
    assert.deepEqual(via.codes.map((c: { supplierName: string; code: string }) => [c.supplierName, c.code]), [['ALFA PROVA', 'B1']]);
    assert.equal((await call('PUT', `/mandates/${agencyMandate}`, { ...via, notes: 'corretto' })).status, 200, 'il codice già scritto si salva di nuovo');
    refused(await call('PUT', `/mandates/${agencyMandate}`, { ...via, codes: [{ code: 'B2', supplierId: ids.beta }] }), 'codice nuovo per un fornitore nascosto');

    const a = await agencyOf();
    assert.deepEqual([a.portalId, a.portalName, a.suppliers.map((s: { id: number }) => s.id), a.anySupplier], [null, null, [ids.hand], false]);
    assert.equal((await call('PUT', `/mandates/agencies/${agency}`, { ...a, notes: 'CORRETTA', portalId: null, supplierIds: [ids.hand] })).status, 200);
    assert.deepEqual(suppliersOf(), kept, 'i fornitori nascosti restano dell\'agenzia');
    assert.equal(one('SELECT portal_id FROM agencies WHERE id = ?', agency).portal_id, ids.portal, 'e così il suo portale');
    refused(await call('POST', '/mandates/agencies', { name: 'Agenzia Nuova', portalId: ids.portal, supplierIds: [] }), 'agenzia nuova con il portale nascosto');
    // Rifiutata per un fornitore: non resta un'agenzia a metà, né un nome cambiato
    refused(await call('POST', '/mandates/agencies', { name: 'Agenzia Metà', supplierIds: [ids.hand, ids.beta] }), 'agenzia nuova con un fornitore nascosto');
    assert.equal(one("SELECT COUNT(*) as n FROM agencies WHERE name LIKE 'AGENZIA MET%'").n, 0);
    const plain = (await call('POST', '/mandates/agencies', { name: 'Agenzia Intera', supplierIds: [ids.hand] })).body.agency.id as number;
    refused(await call('PUT', `/mandates/agencies/${plain}`, { name: 'Agenzia Cambiata', supplierIds: [ids.beta] }), 'fornitore nascosto aggiunto a un\'agenzia');
    assert.equal(one('SELECT name FROM agencies WHERE id = ?', plain).name, 'AGENZIA INTERA');
    assert.equal((await call('DELETE', `/mandates/agencies/${plain}`)).status, 200);

    const row = (await call('GET', '/contracts')).body.contracts.find((c: { id: number }) => c.id === contract);
    assert.equal(row.supplierName, 'ALFA PROVA');
    assert.equal((await call('PUT', `/contracts/${contract}`, { supplierId: ids.alfa, notes: 'CORRETTA' })).status, 200);
    refused(await call('PUT', `/contracts/${contract}`, { supplierId: ids.beta }), 'pratica passata a un fornitore nascosto');
    refused(await call('POST', '/contracts', { clientId: ids.client, supplierId: ids.alfa, commodity: 'LUCE' }), 'pratica nuova');
  });

  assert.equal((await mandateOf(agencyMandate)).portalSync, true);
  const back = await agencyOf();
  assert.deepEqual([back.portalId, back.portalName, back.notes, back.suppliers.length], [ids.portal, 'Portale Prova', 'CORRETTA', 3]);
});

test('documenti: fuori da elenchi e conteggi, e non si aprono dal loro indirizzo', async () => {
  const names = async () => (await call('GET', '/modulistica')).body.items.map((d: { fileName: string }) => d.fileName).sort();
  assert.deepEqual(await names(), ['cte alfa.pdf', 'cte portale.pdf']);
  await off(async () => {
    assert.deepEqual(await names(), []);
    for (const id of [ids.document, ids.portalDocument]) {
      refused(await call('GET', `/modulistica/${id}/download`), 'scaricare');
      refused(await call('GET', `/modulistica/${id}/view`), 'aprire');
      refused(await call('DELETE', `/modulistica/${id}`), 'eliminare');
    }
  });
  assert.deepEqual(await names(), ['cte alfa.pdf', 'cte portale.pdf']);
});

test('Oggi: le righe lette dal portale senza una pratica spariscono da elenchi e conteggi', async () => {
  const agency = insert("INSERT INTO agencies (name, portal_id, active, created_at, updated_at) VALUES ('Agenzia Prova', ?, 1, ?, ?)", ids.portal, NOW, NOW);
  const account = insert("INSERT INTO portal_accounts (portal_id, user_id, username, secret_enc, created_at, updated_at) VALUES (?, ?, 'prova', 'x', ?, ?)", ids.portal, ids.user, NOW, NOW);
  try {
    insert("INSERT INTO portal_contracts (portal_id, user_id, line_key, stato, gestore, tipologia, ragione_sociale, data_contratto, first_seen_at, last_seen_at) VALUES (?, ?, 'ko', 'KO', 'ALFA', 'Luce', 'ROSSI', ?, ?, ?)", ids.portal, ids.user, localDay(), NOW, NOW);
    insert("INSERT INTO portal_contracts (portal_id, user_id, line_key, stato, previous_stato, status_changed_at, gestore, tipologia, ragione_sociale, data_contratto, first_seen_at, last_seen_at) VALUES (?, ?, 'aperta', 'In lavorazione', 'Inserito', ?, 'ALFA', 'Luce', 'BIANCHI', ?, ?, ?)", ids.portal, ids.user, new Date().toISOString(), localDay(), NOW, NOW);
    const read = async () => {
      const t = (await call('GET', '/dashboard/today')).body;
      return [t.ko.length, t.koCount, t.openOnPortal, t.changes.length, (await call('GET', '/dashboard/counts')).body.ko];
    };
    assert.deepEqual(await read(), [1, 1, 1, 1, 1]);
    await off(async () => { assert.deepEqual(await read(), [0, 0, 0, 0, 0]); });
    assert.deepEqual(await read(), [1, 1, 1, 1, 1]);
  } finally {
    sqlite.prepare('DELETE FROM portal_accounts WHERE id = ?').run(account);
    sqlite.prepare('DELETE FROM agencies WHERE id = ?').run(agency);
  }
});

test('importazione: la pratica resta del fornitore nascosto e lo dice; lo stesso file due volte non fa doppioni', async () => {
  const headers = ['Cognome', 'Nome', 'Codice fiscale', 'POD', 'Fornitore', 'Data firma'];
  const table = { sheet: '', sheets: [], headers, rows: [['VERDI', 'LUCA', 'VRDLCU80A01F205W', 'IT001E12345678', 'ALFA PROVA', '01/02/2026']], rowNumbers: [2] };
  const mapping = { cognome: 0, nome: 1, codiceFiscale: 2, spCode: 3, ctSupplier: 4, ctSignDate: 5 };
  const suppliers = one('SELECT COUNT(*) as n FROM suppliers').n;
  await off(async () => {
    const load = () => importTable(table, { mapping, agentId: ids.user, mergeExisting: true, dryRun: false, userId: ids.user, userName: 'Prova', fileName: 'prova.csv' });
    const first = load();
    assert.equal(first.contracts, 1);
    assert.match(first.outcomes[0].warnings?.join(' ') ?? '', /«ALFA PROVA» è del modulo «Modulo Prova»/);
    assert.equal(load().contracts, 0, 'già in archivio');
  });
  const rows = sqlite.prepare("SELECT supplier_id as id FROM contracts WHERE supplier_name LIKE 'ALFA PROVA' AND client_id <> ?").all(ids.client) as Array<{ id: number }>;
  assert.deepEqual(rows.map((r) => r.id), [ids.alfa]);
  assert.equal(one('SELECT COUNT(*) as n FROM suppliers').n, suppliers);
});
