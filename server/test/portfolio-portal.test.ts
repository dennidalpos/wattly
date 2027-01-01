// Passaggio clienti con i mandati e portali: si rifiuta mentre il portale si aggiorna, e chi riceve accede con le sue credenziali.
// Il connettore è finto (quelli veri stanno nei moduli): nessuna richiesta esce. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { PortalSyncJob } from '../src/plugins/types.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_passaggio_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { createSession } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/security.js');
const { activeModules } = await import('../src/plugins/index.js');
const { portalRouter } = await import('../src/routes/portal.js');
const { usersRouter } = await import('../src/routes/users.js');
const { realignStatementOwners } = await import('../src/services/clients/portfolio.js');
const { createEarningsEntry, updateEarningsEntry } = await import('../src/services/contracts/earnings.js');
const { listMandates } = await import('../src/services/suppliers/mandates.js');

/** Aggiornamenti in corso, come `utente:portale`. */
const running = new Set<string>();
const started: string[] = [];
let jobError = false;
const job = (status: PortalSyncJob['status']): PortalSyncJob => ({ status, trigger: 'manuale', startedAt: '', finishedAt: null, currentStep: '', log: [], result: { errors: [] } });
activeModules.push({ id: 'prova', name: 'Prova', version: '1.0.0', plugin: { portal: {
  adapter: 'finto',
  testLogin: async () => ({ ok: true, code: 'OK' }),
  startSync: (userId, portalId) => { started.push(`${userId}:${portalId}`); return job('running'); },
  // Un aggiornamento finito resta in elenco, come nel connettore vero
  getJob: (userId, portalId) => { if (jobError) throw new Error('modulo rotto'); return job(running.has(`${userId}:${portalId}`) ? 'running' : 'ok'); }
} } });

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/users', usersRouter);
app.use('/api/portal', portalRouter);
app.use(errorHandler);
let server: ReturnType<typeof app.listen>;
let admin = 0;
let from = 0;
let to = 0;
let agency = 0;
let portal = 0;
const DAY = '2026-01-10T08:00:00.000Z';
const insert = (sql: string, ...args: Array<string | number>) => Number(sqlite.prepare(sql).run(...args).lastInsertRowid);
const link = (userId: number, username: string) => insert("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (?, ?, ?, 'cifrata', 1, ?, ?)", userId, portal, username, DAY, DAY);

before(async () => {
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0');
  admin = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  const { id: role } = sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number };
  const user = (name: string) => insert("INSERT INTO users (username, password_hash, must_change_password, full_name, role, role_id, active, created_at) VALUES (?, 'x', 0, ?, 'agent', ?, 1, ?)", name.toLowerCase(), `${name} Prova`, role, DAY);
  [from, to] = [user('Cede'), user('Riceve')];
  // Il portale lo registra l'avvio, dal modulo
  portal = (sqlite.prepare("SELECT id FROM portals WHERE adapter = 'finto'").get() as { id: number }).id;
  sqlite.prepare("UPDATE portals SET name = 'Portale Prova', base_url = 'https://portale.example.com' WHERE id = ?").run(portal);
  agency = insert("INSERT INTO agencies (name, portal_id, active, created_at, updated_at) VALUES ('Agenzia Prova', ?, 1, ?, ?)", portal, DAY, DAY);
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const TABLES = ['portal_accounts', 'portal_contracts', 'commission_plans', 'portal_sync_runs', 'agent_mandates', 'timeline_events', 'clients'];
beforeEach(() => {
  running.clear();
  started.length = 0;
  for (const t of TABLES) sqlite.exec(`DELETE FROM ${t}`);
  insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (?, 'PRIVATE', 'ROSSI MARIO', ?, ?)", from, DAY, DAY);
  insert("INSERT INTO agent_mandates (user_id, kind, agency_id, status, created_at, updated_at) VALUES (?, 'AGENZIA', ?, 'ATTIVO', ?, ?)", from, agency, DAY, DAY);
  link(from, 'agente.cede');
  insert("INSERT INTO portal_contracts (portal_id, user_id, line_key, first_seen_at, last_seen_at) VALUES (?, ?, 'riga-1', ?, ?)", portal, from, DAY, DAY);
  insert("INSERT INTO commission_plans (portal_id, user_id, gestore, synced_at) VALUES (?, ?, 'Mandante Prova', ?)", portal, from, DAY);
});

const everything = () => JSON.stringify(TABLES.map((t) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all()));
const call = async (userId: number, method: string, url: string, body: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
    method,
    headers: { Authorization: `Bearer ${await createSession(userId, 'prova')}`, 'User-Agent': 'prova', 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const handOver = (includeMandates: boolean) => call(admin, 'POST', `/api/users/${to}/transfer-portfolio`, { fromUserId: from, includeMandates });
const account = (userId: number) => sqlite.prepare('SELECT username, secret_enc, auto_sync FROM portal_accounts WHERE user_id = ? AND portal_id = ?').get(userId, portal) as Record<string, unknown> | undefined;

test('portale di chi cede in aggiornamento: 409 con il nome del portale e niente si sposta, poi il passaggio riesce', async () => {
  const untouched = everything();
  running.add(`${from}:${portal}`);
  const refused = await handOver(true);
  assert.equal(refused.status, 409);
  assert.match(String(refused.body.error), /«Portale Prova» si sta aggiornando per CEDE PROVA: riprova/);
  assert.equal(everything(), untouched);
  running.clear();
  const moved = await handOver(true);
  assert.deepEqual([moved.status, moved.body.clients, moved.body.mandates, moved.body.portalAccounts], [200, 1, 1, 1]);
});

test('accesso scollegato durante l\'aggiornamento: conta l\'aggiornamento, di chi cede e di chi riceve', async () => {
  running.add(`${to}:${portal}`);
  let untouched = everything();
  let refused = await handOver(true);
  assert.equal(refused.status, 409);
  assert.match(String(refused.body.error), /si sta aggiornando per RICEVE PROVA/);
  assert.equal(everything(), untouched);
  running.clear();
  running.add(`${from}:${portal}`);
  sqlite.exec('DELETE FROM portal_accounts');
  untouched = everything();
  refused = await handOver(true);
  assert.equal(refused.status, 409);
  assert.equal(everything(), untouched);
});

test('aggiornamenti che il passaggio non tocca: non lo fermano', async () => {
  // Chi riceve ha già il suo accesso: quello di chi cede resta dov'è
  link(to, 'agente.riceve');
  running.add(`${to}:${portal}`).add(`${admin}:${portal}`);
  const moved = await handOver(true);
  assert.deepEqual([moved.status, moved.body.portalAccounts], [200, 0]);
  assert.deepEqual([account(from)?.username, account(to)?.username], ['agente.cede', 'agente.riceve']);
});

test('stato dell\'aggiornamento non leggibile: il passaggio si rifiuta, il portale si modifica lo stesso', async () => {
  const untouched = everything();
  try {
    jobError = true;
    const refused = await handOver(true);
    assert.deepEqual([refused.status, everything()], [409, untouched]);
    assert.match(String(refused.body.error), /^Non si riesce a sapere se il portale «Portale Prova» si sta aggiornando/);
    const saved = await call(admin, 'PUT', `/api/portal/admin/portals/${portal}`, { name: 'Portale Prova', baseUrl: 'https://portale.example.com', adapter: 'finto-due' });
    assert.equal(saved.status, 200);
    assert.equal((sqlite.prepare('SELECT adapter FROM portals WHERE id = ?').get(portal) as { adapter: string }).adapter, 'finto', 'il tipo lo dà il modulo: non cambia');
  } finally { jobError = false; }
});

test('estratti conto trimestrali con il mandato che passa, compensi a chi li ha incassati', async () => {
  const mandate = (sqlite.prepare('SELECT id FROM agent_mandates WHERE user_id = ?').get(from) as { id: number }).id;
  insert('INSERT INTO commission_statements (user_id, mandate_id, year, quarter, statement_amount, created_at, updated_at) VALUES (?, ?, 2026, 1, 100, ?, ?)', from, mandate, DAY, DAY);
  const entry = createEarningsEntry(from, { principalName: 'Mandante Prova', mandateId: mandate, taxableAmount: 100, sourceKey: `m:${mandate}:2026-01` });
  try {
    assert.equal((await handOver(true)).status, 200);
    assert.deepEqual((sqlite.prepare('SELECT user_id FROM commission_statements').all() as Array<{ user_id: number }>).map((r) => r.user_id), [to]);
    assert.equal((sqlite.prepare('SELECT user_id FROM earnings_entries').get() as { user_id: number }).user_id, from);
    // Il mandato ora è di un altro: la voce già registrata si corregge lo stesso, una nuova non lo può usare
    assert.equal(updateEarningsEntry(entry.id, { notes: 'CORRETTA' }).notes, 'CORRETTA');
    assert.throws(() => createEarningsEntry(from, { principalName: 'Altro', mandateId: mandate, taxableAmount: 1 }));
    // Passaggi fatti prima di questa regola: li riallinea l'avvio
    sqlite.prepare('UPDATE commission_statements SET user_id = ?').run(from);
    assert.deepEqual([realignStatementOwners(), realignStatementOwners()], [1, 0]);
  } finally { sqlite.exec('DELETE FROM commission_statements; DELETE FROM earnings_entries'); }
});

test('senza i mandati: il collegamento non si muove e l\'aggiornamento non ferma il passaggio', async () => {
  running.add(`${from}:${portal}`);
  assert.equal((await handOver(false)).status, 200);
  assert.equal(account(from)?.username, 'agente.cede');
});

test('il nome letto dal portale per chi cede non resta a chi riceve, nemmeno se il portale non ne dà uno', async () => {
  sqlite.prepare('UPDATE portal_accounts SET portal_display_name = ? WHERE user_id = ?').run('CEDE PROVA', from);
  assert.equal((await handOver(true)).status, 200);
  const name = () => (sqlite.prepare('SELECT portal_display_name AS n FROM portal_accounts WHERE user_id = ?').get(to) as { n: string | null }).n;
  assert.equal(name(), null);
  assert.equal((await call(to, 'PUT', `/api/portal/${portal}/account`, { username: 'agente.riceve', password: 'PasswordDiProva1', savePassword: true, autoSync: false })).status, 200);
  assert.equal(name(), null);
});

test('chi riceve il collegamento lo trova da completare e accede con le sue credenziali', async () => {
  assert.equal((await handOver(true)).status, 200);
  assert.deepEqual({ ...account(to) }, { username: '', secret_enc: null, auto_sync: 0 });
  const linked = () => listMandates({ userId: to }).map((m) => m.portalLinked);
  assert.deepEqual(linked(), [false]);
  // Con la sola password non si parte: il nome utente è vuoto
  const refused = await call(to, 'POST', `/api/portal/${portal}/sync`, { password: 'PasswordDiProva1' });
  assert.deepEqual([refused.status, started], [400, []]);
  assert.match(String(refused.body.error), /Accedi prima al portale con le tue credenziali/);
  const own = await call(to, 'PUT', `/api/portal/${portal}/account`, { username: 'agente.riceve', password: 'PasswordDiProva1', savePassword: true, autoSync: true });
  assert.equal(own.status, 200);
  assert.deepEqual([account(to)?.username, account(to)?.auto_sync, linked()], ['agente.riceve', 1, [true]]);
  assert.equal((await call(to, 'POST', `/api/portal/${portal}/sync`, {})).status, 202);
  assert.deepEqual(started, [`${to}:${portal}`]);
});
