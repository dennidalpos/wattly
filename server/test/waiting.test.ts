// Pratiche ferme prima dell'attivazione: regola, data dello stato scritta dal database, permessi, filtri, doppioni con il portale, soglie, Oggi e avvisi
// con lo stesso numero, aggiornamento dalla versione 34. Dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { activeModules } from '../src/plugins/index.js';
import { readPortals } from './portal-module.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_ferme_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyVersionedMigrations, checkSchema, currentVersion } = await import('../src/db/versions.js');
const { createSession, HttpError } = await import('../src/middleware/auth.js');
const { contractsRouter } = await import('../src/routes/contracts.js');
const { dashboardRouter } = await import('../src/routes/dashboard.js');
const { settingsRouter } = await import('../src/routes/settings.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { importTable } = await import('../src/services/clients/table-import.js');
const { stuckDays, waitingDays } = await import('../../shared/src/waiting-contracts.js');
const { localDay, localDayOf } = await import('../../shared/src/local-day.js');

type Row = Record<string, any>;
type Value = string | number | null;
const NOW = '2026-01-01T12:00:00.000Z';
function add(table: string, row: Record<string, Value>): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? NOW : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}
const rows = (sql: string, ...p: Value[]) => (sqlite.prepare(sql).all(...p) as Row[]).map((r) => ({ ...r }));
const since = (id: number) => rows('SELECT status_changed_at AS d FROM contracts WHERE id = ?', id)[0].d;

const DEFAULTS = { waitingDraftDays: 3, waitingSignedDays: 2, waitingProcessDays: 15 };
let base = '';
let server: ReturnType<ReturnType<typeof express>['listen']>;
let admin = '';
const agents: Array<{ id: number; token: string }> = [];
let agency = 0;
let portal = 0;
let mandate = 0;
let account = 0;
let client = 0;

before(async () => {
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0 WHERE id = 1');
  admin = await createSession(1, 'prova');
  const role = Number(rows("SELECT id FROM roles WHERE slug = 'agent'")[0].id);
  for (const name of ['uno', 'due']) {
    const id = add('users', { full_name: name, username: name, role: 'agent', role_id: role, active: 1, own_clients: 1, must_change_password: 0, profile_unlocked: 1 });
    agents.push({ id, token: await createSession(id, 'prova') });
  }
  readPortals('filament-report');
  portal = add('portals', { slug: 'fermo', name: 'Portale Fermo', adapter: 'filament-report', active: 1 });
  agency = add('agencies', { name: 'AGENZIA FERMA', portal_id: portal });
  mandate = add('agent_mandates', { user_id: agents[0].id, kind: 'AGENZIA', agency_id: agency, status: 'ATTIVO' });
  const app = express().use(express.json()).use('/api/contracts', contractsRouter).use('/api/dashboard', dashboardRouter).use('/api/settings', settingsRouter);
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }); });
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
beforeEach(() => {
  sqlite.exec('DELETE FROM portal_contracts; DELETE FROM clients; DELETE FROM portal_accounts');
  account = add('portal_accounts', { user_id: agents[0].id, portal_id: portal, username: 'x', secret_enc: 'x' });
  saveSettings(DEFAULTS);
  client = newClient('ROSSI');
});

function newClient(name: string, agent = agents[0].id) { return add('clients', { client_type: 'PRIVATE', display_name: name, assigned_agent_id: agent }); }
/** Una pratica nel suo stato da `days` giorni. */
const contract = (status: string, days: number, more: Record<string, Value> = {}) =>
  add('contracts', { client_id: client, assigned_agent_id: agents[0].id, supplier_name: 'ALFA', commodity: 'LUCE', status, status_changed_at: localDay(-days), ...more });
const line = (key: string, more: Record<string, Value> = {}) =>
  add('portal_contracts', { portal_id: portal, user_id: agents[0].id, line_key: key, ragione_sociale: key, gestore: 'ALFA', tipologia: 'Luce', stato: 'In lavorazione', data_contratto: localDay(-20), first_seen_at: `${localDay()}T10:00:00.000Z`, ...more });
async function call(token: string, url: string, method = 'GET', body?: Row, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova', 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}
/** Le righe di Oggi; il numero deve essere lo stesso degli avvisi. */
async function stuck(token = agents[0].token, scope = 'all'): Promise<Row[]> {
  const headers = { 'X-Wattly-Scope': scope };
  const today = (await call(token, '/api/dashboard/today', 'GET', undefined, headers)).body;
  const counts = (await call(token, '/api/dashboard/counts', 'GET', undefined, headers)).body;
  assert.equal(today.waitingCount, counts.waiting, 'Oggi e avvisi');
  assert.equal(today.waiting.length, Math.min(30, today.waitingCount));
  return today.waiting;
}
const brief = (list: Row[]) => list.map((r) => [r.source, r.id, r.giorni]);

test('regola: giorni di calendario, soglia compresa, solo gli stati prima dell\'attivazione', () => {
  assert.equal(waitingDays('2026-03-28', '2026-03-31'), 3, 'il cambio dell\'ora non toglie un giorno');
  const late = new Date(2026, 2, 28, 23, 30);
  assert.equal(waitingDays(late.toISOString(), '2026-03-29'), 1, 'un istante vale per il suo giorno sul PC');
  assert.deepEqual([waitingDays(null, '2026-03-31'), waitingDays('x', '2026-03-31')], [null, null]);
  const stuckAt = (status: string, day: string) => stuckDays(status, day, DEFAULTS, '2026-03-31');
  assert.deepEqual([stuckAt('BOZZA', '2026-03-29'), stuckAt('BOZZA', '2026-03-28')], [null, 3]);
  assert.deepEqual([stuckAt('FIRMATO', '2026-03-30'), stuckAt('FIRMATO', '2026-03-29')], [null, 2]);
  for (const s of ['IN_LAVORAZIONE', 'QUALITY_CALL_OTP']) assert.deepEqual([stuckAt(s, '2026-03-17'), stuckAt(s, '2026-03-16')], [null, 15]);
  for (const s of ['ATTIVO', 'DA_FATTURARE', 'PAGATO', 'KO', 'SCADUTO', 'SUPERATO', 'CHIUSO', 'toString']) assert.equal(stuckAt(s, '2020-01-01'), null, s);
  assert.equal(stuckAt('BOZZA', '2027-01-01'), null, 'una data futura non è ferma');
});

test('data dello stato: alla creazione la firma, se non è futura; poi solo un cambio vero la sposta', async () => {
  const make = (more: Record<string, Value>) => since(add('contracts', { client_id: client, assigned_agent_id: agents[0].id, supplier_name: 'ALFA', commodity: 'LUCE', status: 'FIRMATO', created_at: NOW, ...more }));
  assert.equal(make({ sign_date: '2025-06-01' }), '2025-06-01');
  assert.equal(make({ sign_date: localDay(5) }), localDayOf(NOW));
  assert.equal(make({ sign_date: null }), localDayOf(NOW));
  assert.equal(make({ sign_date: null, created_at: '2025-05-05' }), '2025-05-05');
  assert.equal(make({ sign_date: '', created_at: 'x' }), localDay());
  const late = new Date(2026, 0, 10, 0, 30).toISOString();
  assert.equal(make({ created_at: late }), '2026-01-10', 'il giorno del PC, non quello di Londra');
  assert.equal(make({ status_changed_at: '2024-01-01', sign_date: '2025-06-01' }), '2024-01-01', 'una data già scritta resta');

  const id = contract('BOZZA', 40);
  const r = sqlite.prepare("UPDATE contracts SET status = 'BOZZA', notes = 'nota', updated_at = 'x' WHERE id = ?").run(id);
  assert.deepEqual([since(id), Number(r.changes)], [localDay(-40), 1]);
  // Dalla pagina: salvare senza cambiare stato, poi cambiarlo
  const save = (body: Row) => call(agents[0].token, `/api/contracts/${id}`, 'PUT', body);
  assert.equal((await save({ status: 'BOZZA', notes: 'altra nota' })).status, 200);
  assert.equal(since(id), localDay(-40));
  assert.equal((await save({ status: 'FIRMATO' })).status, 200);
  assert.equal(since(id), localDay());
  const made = await call(agents[0].token, '/api/contracts', 'POST', { clientId: client, supplierName: 'ALFA', commodity: 'LUCE', status: 'FIRMATO', signDate: localDay(-9) });
  assert.equal(made.status, 201);
  assert.equal(since(made.body.contract.id), localDay(-9));
  // Le scritture del database non cambiano ciò che legge chi inserisce, e la scrittura dei campi resta
  const inserted = sqlite.prepare("INSERT INTO contracts (client_id, assigned_agent_id, supplier_name, commodity, status, created_at, updated_at) VALUES (?, ?, 'beta gas', 'GAS', 'BOZZA', ?, ?)").run(client, agents[0].id, NOW, NOW);
  assert.equal(Number(inserted.changes), 1);
  assert.deepEqual(rows('SELECT supplier_name AS s, status_changed_at AS d FROM contracts WHERE id = ?', Number(inserted.lastInsertRowid)), [{ s: 'BETA GAS', d: localDayOf(NOW) }]);
});

test('Oggi: cliente, fornitore, stato e giorni dalla più vecchia; escluse chiuse, sostituite, KO, attive e storico da bolletta', async () => {
  const pod = add('supply_points', { client_id: client, commodity: 'LUCE', code: 'IT001E00000001' });
  const draft = contract('BOZZA', 3, { supply_point_id: pod });
  const signed = contract('FIRMATO', 50);
  const working = contract('IN_LAVORAZIONE', 15);
  const check = contract('QUALITY_CALL_OTP', 16);
  contract('BOZZA', 2); contract('FIRMATO', 1); contract('IN_LAVORAZIONE', 14); contract('QUALITY_CALL_OTP', 14);
  for (const s of ['ATTIVO', 'KO', 'SUPERATO', 'CHIUSO', 'SCADUTO', 'PAGATO', 'DA_FATTURARE']) contract(s, 100);
  contract('FIRMATO', 100, { operation_type: 'STORICO_BOLLETTA' });
  const list = await stuck();
  assert.deepEqual(brief(list), [['gestionale', signed, 50], ['gestionale', check, 16], ['gestionale', working, 15], ['gestionale', draft, 3]]);
  const last = list.at(-1)!;
  assert.deepEqual([last.clientId, last.cliente, last.fornitore, last.tipo, last.podPdr, last.stato, last.origin], [client, 'ROSSI', 'ALFA', 'LUCE', 'IT001E00000001', 'BOZZA', 'none']);
  for (let i = 0; i < 30; i++) contract('BOZZA', 5);
  assert.equal((await stuck()).length, 30, 'le prime 30, con il totale intero');
  assert.equal((await call(agents[0].token, '/api/dashboard/counts')).body.waiting, 34);
});

test('ognuno vede le sue, l\'amministratore tutte; agenzia, mandato e agente scelti in alto filtrano', async () => {
  const mine = contract('BOZZA', 10, { mandate_id: mandate });
  const free = contract('BOZZA', 9);
  const other = contract('BOZZA', 8, { client_id: newClient('VERDI', agents[1].id), assigned_agent_id: agents[1].id });
  const row = line('SOLO PORTALE');
  const ids = async (token: string, scope?: string) => (await stuck(token, scope)).map((r) => `${r.source[0]}${r.id}`);
  assert.deepEqual(await ids(agents[0].token), [`p${row}`, `g${mine}`, `g${free}`]);
  assert.deepEqual(await ids(agents[1].token), [`g${other}`]);
  assert.deepEqual(await ids(admin), [`p${row}`, `g${mine}`, `g${free}`, `g${other}`]);
  assert.deepEqual(await ids(admin, `a:${agency}`), [`p${row}`, `g${mine}`]);
  assert.deepEqual(await ids(admin, 'none'), [`g${free}`, `g${other}`]);
  const seen = await call(admin, '/api/dashboard/today', 'GET', undefined, { 'X-Wattly-Agent': String(agents[1].id) });
  assert.deepEqual(seen.body.waiting.map((r: Row) => r.id), [other]);
});

test('portale: conta solo ciò che non è già una pratica, una volta sola', async () => {
  const own = contract('IN_LAVORAZIONE', 20);
  line('collegata', { contract_id: own, client_id: client });
  line('collegata ad attiva', { contract_id: contract('ATTIVO', 90) });
  line('collegata da poco', { contract_id: contract('IN_LAVORAZIONE', 1) });
  line('da controllare', { check_contract_id: contract('ATTIVO', 90) });
  // Il cliente è passato a un altro: la segue lui, con la sua pratica
  const moved = contract('IN_LAVORAZIONE', 30, { client_id: newClient('VERDI', agents[1].id), assigned_agent_id: agents[1].id });
  line('passata', { contract_id: moved }); line('passata, altro agente', { contract_id: moved, user_id: agents[1].id });
  const alone = line('sola', { data_contratto: localDay(-25), stato: 'In attesa di attivazione' });
  const again = line('nuovo invio', { check_contract_id: contract('KO', 90), data_contratto: localDay(-24) });
  line('cambiata da poco', { status_changed_at: new Date().toISOString() });
  line('recente', { data_contratto: localDay(-14) });
  for (const [i, stato] of ['KO', 'Storno', 'Pagato', 'Da fatturare', 'Attivo', 'In fornitura', 'Disattivata'].entries()) line(`stato ${i}`, { stato });
  line('domiciliazione', { tipologia: 'Pay' });
  assert.deepEqual(brief(await stuck()), [['portale', alone, 25], ['portale', again, 24], ['gestionale', own, 20]]);
  assert.deepEqual(brief(await stuck(admin)), [['gestionale', moved, 30], ['portale', alone, 25], ['portale', again, 24], ['gestionale', own, 20]]);
  assert.deepEqual((await stuck()).map((r) => r.cliente).slice(0, 2), ['sola', 'nuovo invio']);
  // Modulo spento, poi portale non più configurato: le sue righe spariscono, le pratiche restano
  const on = activeModules.splice(0);
  try { assert.deepEqual(brief(await stuck()), [['gestionale', own, 20]]); } finally { activeModules.push(...on); }
  sqlite.prepare('DELETE FROM portal_accounts WHERE id = ?').run(account);
  assert.deepEqual(brief(await stuck()), [['gestionale', own, 20]]);
});

test('le soglie si cambiano nelle impostazioni, da 1 a 365 giorni', async () => {
  const id = contract('BOZZA', 5);
  const row = line('sola');
  const put = (body: Row, token = admin) => call(token, '/api/settings', 'PUT', body);
  assert.deepEqual(brief(await stuck()), [['portale', row, 20], ['gestionale', id, 5]]);
  const { waitingDraftDays, waitingSignedDays, waitingProcessDays } = (await put({ waitingDraftDays: 6, waitingProcessDays: 21 })).body.settings;
  assert.deepEqual([waitingDraftDays, waitingSignedDays, waitingProcessDays], [6, 2, 21]);
  assert.deepEqual(await stuck(), []);
  for (const [field, value] of [['waitingDraftDays', 0], ['waitingSignedDays', 366], ['waitingProcessDays', 1.5]] as const) {
    const r = await put({ [field]: value });
    assert.deepEqual([r.status, r.body.field], [400, field]);
    assert.match(r.body.error, /da 1 a 365 giorni$/);
  }
  assert.equal((await put({ waitingDraftDays: 1 }, agents[0].token)).status, 403);
});

test('importazione da tabella: conta la data di firma scritta nel file, o il giorno dell\'importazione', () => {
  const table = { sheet: 'x', sheets: [], headers: ['Cognome', 'Nome', 'Fornitore', 'Firma', 'Stato'], rows: [['BIANCHI', 'ADA', 'ALFA', '01/06/2025', 'In lavorazione'], ['NERI', 'UGO', 'ALFA', '', 'In lavorazione']], rowNumbers: [2, 3] };
  const done = importTable(table, { mapping: { cognome: 0, nome: 1, ctSupplier: 2, ctSignDate: 3, ctStatus: 4 }, agentId: agents[0].id, mergeExisting: true, dryRun: false, userId: 1, userName: 'Prova', fileName: 'prova.csv' });
  assert.equal(done.contracts, 2);
  assert.deepEqual(rows('SELECT status AS s, status_changed_at AS d FROM contracts ORDER BY id').map((r) => [r.s, r.d]), [['IN_LAVORAZIONE', '2025-06-01'], ['IN_LAVORAZIONE', localDay()]]);
});

test('dalla versione 34 alla 35: le pratiche in archivio partono dalla firma o dalla creazione, e il resto non cambia', () => {
  const [signed, unsigned, future] = [contract('FIRMATO', 0, { sign_date: '2025-06-01' }), contract('ATTIVO', 0, { created_at: '2025-07-01T12:00:00.000Z' }), contract('BOZZA', 0, { sign_date: localDay(9) })];
  sqlite.exec('DROP TRIGGER contracts_status_start; DROP TRIGGER contracts_status_changed; ALTER TABLE contracts DROP COLUMN status_changed_at; DELETE FROM db_version WHERE version >= 35');
  assert.equal(currentVersion(), 34);
  const old = rows('SELECT * FROM contracts ORDER BY id');
  applyVersionedMigrations();
  assert.deepEqual(checkSchema(), []);
  assert.deepEqual([since(signed), since(unsigned), since(future)], ['2025-06-01', '2025-07-01', localDayOf(NOW)]);
  assert.deepEqual(rows('SELECT * FROM contracts ORDER BY id').map(({ status_changed_at: _d, ...r }) => r), old);
  sqlite.prepare("UPDATE contracts SET status = 'IN_LAVORAZIONE' WHERE id = ?").run(signed);
  assert.equal(since(signed), localDay(), 'da qui in poi la data si aggiorna da sé');
  // Applicarla di nuovo non riporta indietro le date
  sqlite.exec('DELETE FROM db_version WHERE version >= 35');
  applyVersionedMigrations();
  assert.equal(since(signed), localDay());
});
