// Esito dei contatti e richiami: regole, permessi, passaggio di agente, numeri uguali in Oggi, menu e Scadenze, aggiornamento dalla versione 34. Dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_richiami_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyVersionedMigrations, checkSchema, currentVersion } = await import('../src/db/versions.js');
const { createSession, HttpError } = await import('../src/middleware/auth.js');
const { clientsRouter } = await import('../src/routes/clients.js');
const { contractsRouter } = await import('../src/routes/contracts.js');
const { dashboardRouter } = await import('../src/routes/dashboard.js');
const { reassignClient, transferPortfolio } = await import('../src/services/clients/portfolio.js');
const { isPutOff } = await import('../../shared/src/callbacks.js');
const { localDay } = await import('../../shared/src/local-day.js');

type Row = Record<string, any>;
type Value = string | number | null;
const NOW = '2026-01-01T00:00:00.000Z';
function add(table: string, row: Record<string, Value>): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? NOW : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}
const rows = (sql: string, ...p: Value[]) => (sqlite.prepare(sql).all(...p) as Row[]).map((r) => ({ ...r }));

let base = '';
let server: ReturnType<ReturnType<typeof express>['listen']>;
let admin = '';
const agents: Array<{ id: number; token: string }> = [];
let client = 0;
let soon = 0;
let expired = 0;
let far = 0;

before(async () => {
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0 WHERE id = 1');
  admin = await createSession(1, 'prova');
  const role = Number(rows("SELECT id FROM roles WHERE slug = 'agent'")[0].id);
  for (const name of ['uno', 'due']) {
    const id = add('users', { full_name: name, username: name, role: 'agent', role_id: role, active: 1, own_clients: 1, must_change_password: 0 });
    agents.push({ id, token: await createSession(id, 'prova') });
  }
  const app = express().use(express.json()).use('/api/clients', clientsRouter).use('/api/contracts', contractsRouter).use('/api/dashboard', dashboardRouter);
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }); });
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const newClient = (name: string, agent = agents[0].id) => add('clients', { client_type: 'PRIVATE', display_name: name, assigned_agent_id: agent });
const contract = (clientId: number, days: number, agent = agents[0].id) =>
  add('contracts', { client_id: clientId, assigned_agent_id: agent, supplier_name: 'ALFA', commodity: 'LUCE', status: 'ATTIVO', sign_date: '2025-01-01', expiry_date: localDay(days), supply_point_id: add('supply_points', { client_id: clientId, commodity: 'LUCE', code: `POD${Math.random()}` }) });
beforeEach(() => {
  sqlite.exec('DELETE FROM clients');
  client = newClient('ROSSI');
  soon = contract(client, 20);
  expired = contract(client, -5);
  far = contract(newClient('VERDI'), 30);
});

async function call(token: string, url: string, body?: Row, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova', 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}
const mine = () => agents[0].token;
const contact = (body: Row, token = mine(), id = client) => call(token, `/api/clients/${id}/contacts`, { title: 'Telefonata', ...body });
const today = async (token = mine(), headers = {}) => (await call(token, '/api/dashboard/today', undefined, headers)).body;
const callbacks = (id = client) => rows('SELECT due_date AS due, contract_id AS contract, done_at IS NULL AS open FROM callbacks WHERE client_id = ? ORDER BY id', id);
const ids = (list: Row[]) => list.map((x) => Number(x.id)).sort((a, b) => a - b);

/** Le forniture da ricontattare sono le stesse in Oggi, nel menu e in Scadenze; quelle entro il preavviso restano tutte in Scadenze. */
async function agree(toContact: number[], all = [soon, expired, far]) {
  const t = await today();
  assert.deepEqual([ids(t.expiring), t.contactCount, t.expiringCount], [ids(toContact.map((id) => ({ id }))), toContact.length, all.length]);
  assert.equal((await call(mine(), '/api/dashboard/counts')).body.expiring, toContact.length);
  assert.deepEqual(ids((await call(mine(), '/api/contracts?onlyDue=1')).body.contracts), ids(all.map((id) => ({ id }))));
  const schedule = (await call(mine(), '/api/contracts?onlySchedule=1')).body.contracts as Row[];
  assert.deepEqual(ids(schedule), ids(all.map((id) => ({ id }))));
  assert.deepEqual(ids(schedule.filter((c) => !isPutOff(c.expiryDate, c.callbackDate, localDay()))), ids(t.expiring), 'regola delle pagine e del server');
  return schedule;
}

test('regola: rimanda solo un richiamo dopo oggi, e mai dal giorno della scadenza', () => {
  const day = '2027-01-10';
  assert.equal(isPutOff('2027-02-01', '2027-01-11', day), true);
  assert.equal(isPutOff('2027-02-01', '2027-06-01', day), true);
  assert.equal(isPutOff('2027-02-01', day, day), false, 'il giorno del richiamo torna');
  assert.equal(isPutOff(day, '2027-06-01', day), false, 'il giorno della scadenza torna');
  assert.equal(isPutOff('2027-01-01', '2027-06-01', day), false, 'già scaduta');
  assert.equal(isPutOff('2027-02-01', null, day), false);
});

test('un richiamo futuro toglie il cliente da Da ricontattare, non le forniture scadute; Scadenze le tiene con la data', async () => {
  await agree([soon, expired, far]);
  assert.equal((await contact({ outcome: 'DA_RICHIAMARE', description: 'dopo le ferie', contractId: soon, callbackDate: localDay(10) })).status, 201);
  const schedule = await agree([expired, far]);
  const row = schedule.find((c) => c.id === soon)!;
  assert.deepEqual([row.lastContactDate, row.lastContactOutcome, row.callbackDate], [localDay(), 'DA_RICHIAMARE', localDay(10)]);
  assert.equal(schedule.find((c) => c.id === far)!.lastContactDate, null);
  assert.equal((await today()).callbacks.length, 0, 'non ancora da fare');
  // Un richiamo dopo la scadenza: dal giorno in cui scade la fornitura si vede
  await contact({ callbackDate: localDay(60) });
  await agree([expired, far]);
  sqlite.prepare('UPDATE contracts SET expiry_date = ? WHERE id = ?').run(localDay(), soon);
  await agree([soon, expired, far]);
});

test('richiami di oggi e arretrati in Oggi, con la fornitura e l\'ultimo contatto, finché non si segnano come fatti', async () => {
  await contact({ outcome: 'NON_RISPONDE', contractId: soon, callbackDate: localDay() });
  await contact({ outcome: 'INTERESSATO', description: 'vuole il gas' });
  const [r] = (await today()).callbacks;
  assert.deepEqual([r.cliente, r.dueDate, r.contractId, r.fornitore, r.outcome, r.note], ['ROSSI', localDay(), soon, 'ALFA', 'INTERESSATO', 'vuole il gas']);
  await agree([soon, expired, far]);
  sqlite.prepare('UPDATE callbacks SET due_date = ?').run(localDay(-3));
  assert.equal((await today()).callbacks[0].dueDate, localDay(-3));
  const done = () => call(mine(), `/api/clients/${client}/callbacks/${r.id}/done`, {});
  assert.equal((await done()).status, 200);
  assert.equal((await today()).callbacks.length, 0);
  const at = rows('SELECT done_at, done_by FROM callbacks')[0];
  assert.equal(at.done_by, agents[0].id);
  assert.equal((await done()).status, 200);
  assert.deepEqual(rows('SELECT done_at, done_by FROM callbacks')[0], at, 'due volte: resta la prima');
});

test('un solo richiamo aperto: uno nuovo lo sostituisce, senza data si chiude solo se richiesto', async () => {
  await contact({ callbackDate: localDay(3), contractId: soon });
  await contact({ outcome: 'NON_RISPONDE' });
  assert.deepEqual(callbacks(), [{ due: localDay(3), contract: soon, open: 1 }], 'un altro contatto non lo tocca');
  const second = (await contact({ callbackDate: localDay(8) })).body;
  assert.deepEqual(callbacks(), [{ due: localDay(3), contract: soon, open: 0 }, { due: localDay(8), contract: null, open: 1 }]);
  await contact({ outcome: 'NON_INTERESSATO', finishCallbackId: second.callbackId });
  assert.deepEqual(callbacks().map((r) => r.open), [0, 0]);
  await agree([soon, expired, far]);
  await contact({ callbackDate: localDay(8) });
  assert.throws(() => add('callbacks', { client_id: client, due_date: localDay(9) }), /UNIQUE/);
});

test('dati non validi: rifiutati senza lasciare niente', async () => {
  const other = contract(newClient('DI UN ALTRO'), 40);
  for (const [body, message] of [
    [{ callbackDate: localDay(-1) }, 'La data del richiamo non può essere nel passato'],
    [{ callbackDate: '2027-02-30' }, 'Data non valida: 2027-02-30'],
    [{ callbackDate: 'domani' }, 'Data non valida: domani'],
    [{ outcome: 'FORSE' }, 'Esito del contatto non valido'],
    [{ contractId: other }, 'Pratica non appartenente a questo cliente'],
    [{ finishCallbackId: 999999 }, 'Richiamo non trovato'],
    [{ title: ' ' }, 'Titolo evento obbligatorio']
  ] as Array<[Row, string]>) {
    const r = await contact(body);
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(body));
    assert.equal(r.body.error, message);
  }
  assert.deepEqual([callbacks(), rows('SELECT id FROM timeline_events')], [[], []]);
});

test('una nota non è un contatto; l\'ultimo contatto è quello con la data più recente', async () => {
  await contact({ outcome: 'INTERESSATO' });
  await call(mine(), `/api/clients/${client}/timeline`, { title: 'Nota', eventDate: localDay() });
  add('timeline_events', { client_id: client, event_type: 'CONTATTO', event_date: '2026-01-01', title: 'Vecchio', outcome: 'NON_RISPONDE' });
  const row = ((await call(mine(), '/api/contracts?onlySchedule=1')).body.contracts as Row[]).find((c) => c.id === soon)!;
  assert.deepEqual([row.lastContactDate, row.lastContactOutcome], [localDay(), 'INTERESSATO']);
});

test('ogni agente vede e segna solo i suoi; chi vede tutti li ha tutti, o quelli dell\'agente scelto', async () => {
  const theirs = newClient('BIANCHI', agents[1].id);
  contract(theirs, 15, agents[1].id);
  await contact({ callbackDate: localDay() });
  await contact({ callbackDate: localDay() }, agents[1].token, theirs);
  const names = async (token: string, headers = {}) => (await today(token, headers)).callbacks.map((r: Row) => r.cliente).sort();
  assert.deepEqual(await names(mine()), ['ROSSI']);
  assert.deepEqual(await names(agents[1].token), ['BIANCHI']);
  assert.deepEqual(await names(admin), ['BIANCHI', 'ROSSI']);
  assert.deepEqual(await names(admin, { 'X-Wattly-Agent': String(agents[1].id) }), ['BIANCHI']);
  const other = rows('SELECT id FROM callbacks WHERE client_id = ?', theirs)[0].id;
  assert.equal((await contact({ outcome: 'INTERESSATO' }, mine(), theirs)).status, 404);
  assert.equal((await call(mine(), `/api/clients/${theirs}/callbacks/${other}/done`, {})).status, 404);
  assert.equal((await call(mine(), `/api/clients/${client}/callbacks/${other}/done`, {})).status, 404, 'richiamo di un altro cliente');
  assert.equal(callbacks(theirs)[0].open, 1);
});

test('i richiami passano con il cliente, e si tolgono con lui; senza la pratica restano', async () => {
  await contact({ callbackDate: localDay(), contractId: soon });
  reassignClient(client, agents[1].id, 1);
  assert.deepEqual([(await today()).callbacks.length, (await today(agents[1].token)).callbacks.length], [0, 1]);
  transferPortfolio(agents[1].id, agents[0].id, 1);
  assert.deepEqual([(await today()).callbacks.length, (await today(agents[1].token)).callbacks.length], [1, 0]);
  sqlite.prepare('DELETE FROM contracts WHERE id = ?').run(soon);
  assert.deepEqual(callbacks(), [{ due: localDay(), contract: null, open: 1 }]);
  sqlite.prepare('DELETE FROM timeline_events WHERE client_id = ?').run(client);
  assert.equal((await today()).callbacks.length, 1);
  sqlite.prepare('DELETE FROM clients WHERE id = ?').run(client);
  assert.equal(rows('SELECT id FROM callbacks').length, 0);
});

test('dalla versione 34 alla 35: la cronologia resta com\'è e si aggiungono esito e richiami', () => {
  const event = add('timeline_events', { client_id: client, event_type: 'NOTA', event_date: '2026-01-01', title: 'Telefonata', description: 'prima' });
  sqlite.exec('DROP TABLE callbacks; ALTER TABLE timeline_events DROP COLUMN outcome; DELETE FROM db_version WHERE version >= 35');
  const before35 = rows('SELECT * FROM timeline_events');
  const contractsBefore = rows('SELECT * FROM contracts');
  assert.equal(currentVersion(), 34);
  applyVersionedMigrations();
  assert.ok(currentVersion() >= 35);
  assert.deepEqual(checkSchema(), []);
  assert.deepEqual(rows('SELECT * FROM timeline_events'), before35.map((r) => ({ ...r, outcome: null })));
  assert.deepEqual(rows('SELECT * FROM contracts').map((r) => r.id), contractsBefore.map((r) => r.id));
  const indexes = rows("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'callbacks'").map((r) => r.name);
  assert.ok(indexes.includes('idx_callbacks_open'));
  add('callbacks', { client_id: client, event_id: event, due_date: '2027-01-01' });
  assert.deepEqual(rows('PRAGMA foreign_key_check'), []);
  // Applicarla di nuovo non tocca niente
  const v = currentVersion();
  assert.equal(applyVersionedMigrations(), v);
  assert.equal(rows('SELECT id FROM callbacks').length, 1);
});
