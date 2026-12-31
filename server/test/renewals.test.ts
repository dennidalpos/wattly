// Forniture già rinnovate: non si ricontattano più, con gli stessi numeri in Oggi, menu, Scadenze, Da completare e avvisi. Dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_rinnovi_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { createSession } = await import('../src/middleware/auth.js');
const { contractsRouter } = await import('../src/routes/contracts.js');
const { dashboardRouter } = await import('../src/routes/dashboard.js');
const { issueGroups } = await import('../src/services/clients/issues.js');
const { reminderPreview } = await import('../src/services/system/reminders.js');
const { renewedContracts } = await import('../../shared/src/renewals.js');
const { localDay } = await import('../../shared/src/local-day.js');

type Row = Record<string, any>;
const ct = (id: number, x: Row = {}): Row => ({ id, commodity: 'LUCE', status: 'ATTIVO', signDate: `2026-0${id}-01`, supplyPointId: null, ...x });
const sp = (commodity: string) => ({ commodity });

test('regola: dalla firma in poi, non da una bozza o da un KO', () => {
  const run = (status: string, x: Row = {}) => renewedContracts([ct(1), ct(2, { status, ...x })], [sp('LUCE')]);
  for (const status of ['FIRMATO', 'IN_LAVORAZIONE', 'QUALITY_CALL_OTP', 'ATTIVO', 'CHIUSO']) assert.deepEqual(run(status), [1], status);
  for (const status of ['BOZZA', 'KO']) assert.deepEqual(run(status), [], status);
  assert.deepEqual(run('FIRMATO', { signDate: null }), [], 'senza data firma');
  assert.deepEqual(run('FIRMATO', { signDate: null, sourceSection: 'MANUAL', createdAt: '2026-05-01T10:00:00.000Z' }), [1], 'a mano: vale il giorno di inserimento');
  assert.deepEqual(renewedContracts([ct(1, { status: 'SCADUTO' }), ct(2, { status: 'FIRMATO' })], [sp('LUCE')]), [1]);
});

test('regola: stessa fornitura per POD/PDR, altrimenti solo se di quel tipo ce n\'è una', () => {
  const pair = (a: Row, b: Row, points: Row[]) => renewedContracts([ct(1, a), ct(2, { status: 'FIRMATO', ...b })], points);
  assert.deepEqual(pair({ supplyPointId: 10 }, { supplyPointId: 10 }, [sp('LUCE'), sp('LUCE')]), [1]);
  assert.deepEqual(pair({ supplyPointId: 10 }, { supplyPointId: 11 }, [sp('LUCE'), sp('LUCE')]), []);
  assert.deepEqual(pair({ supplyPointId: 10 }, {}, [sp('LUCE'), sp('GAS')]), [1]);
  assert.deepEqual(pair({}, {}, [sp('LUCE'), sp('LUCE')]), []);
  assert.deepEqual(pair({}, { commodity: 'GAS' }, [sp('LUCE'), sp('GAS')]), []);
  // Nessuna utenza registrata: solo con una pratica in corso di quel tipo oltre alla nuova
  assert.deepEqual(pair({}, {}, []), [1]);
  assert.deepEqual(renewedContracts([ct(1, { signDate: null }), ct(2, { signDate: null }), ct(3, { status: 'FIRMATO' })], []), []);
  // Firmate lo stesso giorno senza POD/PDR: due forniture diverse; sullo stesso POD conta l'ultima inserita
  const day = { signDate: '2026-03-01' };
  for (const points of [[], [sp('LUCE')]]) assert.deepEqual(pair(day, day, points), []);
  assert.deepEqual(renewedContracts([ct(1, day), ct(2, day), ct(3, day)], []), []);
  assert.deepEqual(pair({ ...day, supplyPointId: 10 }, { ...day, supplyPointId: 10 }, [sp('LUCE')]), [1]);
  assert.deepEqual(pair({}, { commodity: 'DUAL' }, [sp('LUCE')]), [1]);
  assert.deepEqual(pair({ commodity: 'DUAL' }, { commodity: 'DUAL' }, [sp('LUCE'), sp('GAS')]), [1]);
  assert.deepEqual(pair({ commodity: 'DUAL' }, {}, [sp('LUCE'), sp('GAS')]), [], 'il gas resta da rinnovare');
  assert.deepEqual(pair({ commodity: 'DUAL', supplyPointId: 10 }, { supplyPointId: 10 }, [sp('LUCE'), sp('GAS')]), []);
  assert.deepEqual(pair({ commodity: 'DUAL' }, { commodity: 'DUAL' }, [sp('LUCE'), sp('GAS'), sp('GAS')]), []);
});

const NOW = '2026-01-01T00:00:00.000Z';
function add(table: string, row: Record<string, string | number | null>): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? NOW : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}

let base = '';
let token = '';
let server: ReturnType<ReturnType<typeof express>['listen']>;
const ids: Record<string, number> = {};

before(async () => {
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0 WHERE id = 1');
  token = await createSession(1, 'prova');
  const app = express().use('/api/contracts', contractsRouter).use('/api/dashboard', dashboardRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const other = add('users', { full_name: 'Altro', username: 'altro-prova' });
  const client = (name: string) => add('clients', { client_type: 'PRIVATE', display_name: name, assigned_agent_id: 1 });
  const point = (clientId: number, code: string) => add('supply_points', { client_id: clientId, commodity: 'LUCE', code });
  const contract = (clientId: number, days: number, x: Record<string, string | number | null> = {}) =>
    add('contracts', { client_id: clientId, assigned_agent_id: 1, supplier_name: 'Alfa', commodity: 'LUCE', status: 'ATTIVO', sign_date: '2025-01-01', expiry_date: localDay(days), ...x });
  const renew = (clientId: number, x: Record<string, string | number | null> = {}) => contract(clientId, 500, { status: 'FIRMATO', sign_date: '2026-01-01', ...x });

  // Rinnovate da un altro agente: una scaduta e una in scadenza
  const uno = client('UNO');
  ids.expired = contract(uno, -10, { supply_point_id: point(uno, 'IT001E00000001') });
  ids.renewal = renew(uno, { assigned_agent_id: other });
  const due = client('DUE');
  ids.soon = contract(due, 20);
  renew(due);
  // Due POD diversi: restano distinte
  const tre = client('TRE');
  ids.podA = contract(tre, -5, { supply_point_id: point(tre, 'IT001E00000002') });
  renew(tre, { supply_point_id: point(tre, 'IT001E00000003') });
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const get = async (url: string): Promise<any> => (await fetch(base + url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova' } })).json();
const sorted = (list: number[]) => [...list].sort((a, b) => a - b);

/** Le stesse pratiche da ricontattare in tutti i punti; `gone` = scadute, `soon` = ancora da scadere. */
async function agree(gone: number[], soon: number[]) {
  const all = sorted([...gone, ...soon]);
  const today = await get('/api/dashboard/today');
  assert.deepEqual(sorted(today.expiring.map((x: Row) => x.id)), all);
  assert.deepEqual([today.expiringCount, today.expiredCount], [all.length, gone.length]);
  assert.equal((await get('/api/dashboard/counts')).expiring, all.length);
  assert.deepEqual(sorted((await get('/api/contracts?onlyDue=1')).contracts.map((x: Row) => x.id)), all);
  const schedule = (await get('/api/contracts?onlySchedule=1')).contracts.filter((x: Row) => x.expiryDate <= today.expiring.at(-1).scadenza);
  assert.deepEqual(sorted(schedule.map((x: Row) => x.id)), all);
  const admin = { id: 1, role: 'admin', permissions: ['clients.all'] } as unknown as Parameters<typeof issueGroups>[0];
  assert.deepEqual(sorted(issueGroups(admin, null).filter((g) => g.code === 'praticaScaduta').flatMap((g) => g.refs)), sorted(gone));
  assert.equal(reminderPreview().reduce((n, a) => n + a.items, 0), soon.length);
}

test('rinnovate nascoste ovunque, l\'elenco normale le mostra; con il rinnovo KO tornano', async () => {
  await agree([ids.podA], []);
  assert.ok((await get('/api/contracts')).contracts.some((x: Row) => x.id === ids.expired && x.status === 'ATTIVO'));
  sqlite.prepare("UPDATE contracts SET status = 'KO' WHERE id = ?").run(ids.renewal);
  await agree([ids.podA, ids.expired], []);
  sqlite.prepare("UPDATE contracts SET status = 'BOZZA' WHERE id = ?").run(ids.renewal);
  await agree([ids.podA, ids.expired], []);
  sqlite.exec("UPDATE contracts SET status = 'KO' WHERE status = 'FIRMATO'");
  await agree([ids.podA, ids.expired], [ids.soon]);
});
