// Daily rule of each portal: own hour, catch-up after the server was off, manual updates. Temporary data folder, made-up data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_orari_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { getAccount, getPortal } = await import('../src/services/portals/portal-accounts.js');
const { dueAccounts, nextRun, nextRunFor, scheduleOf } = await import('../src/services/portals/portal-schedule.js');
const { saveSettings } = await import('../src/services/system/settings.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

const at = (day: number, hour: number, minute = 0) => new Date(2026, 4, day, hour, minute);
const next = (hour: number, last: Date | null, now: Date) => nextRun({ enabled: true, hour }, last?.toISOString() ?? null, now);

test('next automatic run', () => {
  assert.equal(nextRun({ enabled: false, hour: 6 }, null, at(10, 9)), null, 'rule off');
  assert.deepEqual(next(6, at(9, 6, 5), at(10, 5)), at(10, 6), 'before the hour: today');
  assert.deepEqual(next(6, at(9, 6, 5), at(10, 6)), at(10, 6), 'at the hour: now');
  assert.deepEqual(next(6, at(10, 6, 5), at(10, 9)), at(11, 6), 'done today: tomorrow');
  assert.deepEqual(next(6, at(10, 1), at(10, 7)), at(10, 7), 'a manual update before the hour does not skip it');
  assert.deepEqual(next(23, at(8, 23, 5), at(10, 8)), at(10, 8), 'server off at 23 yesterday: caught up at the next start');
  assert.deepEqual(next(23, at(9, 23, 5), at(10, 8)), at(10, 23), 'nothing missed: tonight');
  assert.deepEqual(next(6, null, at(10, 3)), at(10, 3), 'never updated: now');
});

test('rule of a portal, general values as the starting point', () => {
  assert.deepEqual(scheduleOf({ config_json: '{}' }), { enabled: true, hour: 6 });
  assert.deepEqual(scheduleOf({ config_json: '{"schedule":{"enabled":false,"hour":22}}' }), { enabled: false, hour: 22 });
  assert.deepEqual(scheduleOf({ config_json: '{"schedule":{"enabled":true,"hour":99}}' }), { enabled: true, hour: 6 });
  assert.deepEqual(scheduleOf({ config_json: 'rotto' }), { enabled: true, hour: 6 });
  saveSettings({ autoSyncEnabled: false, autoSyncHour: 4 });
  assert.deepEqual(scheduleOf({ config_json: '{}' }), { enabled: false, hour: 4 });
  assert.deepEqual(scheduleOf({ config_json: '{"schedule":{"enabled":true,"hour":9}}' }), { enabled: true, hour: 9 });
  saveSettings({ autoSyncEnabled: true, autoSyncHour: 6 });
});

test('accounts to update now: each portal at its own hour', () => {
  const now = new Date().toISOString();
  const user = (sqlite.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }).id;
  const portal = (slug: string, schedule: object, active = 1) => Number(sqlite
    .prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?, ?, 'https://portale.example.com', 'filament-report', ?, ?, ?, ?)")
    .run(slug, slug, JSON.stringify({ schedule }), active, now, now).lastInsertRowid);
  const link = (portalId: number, secret: string | null, auto = 1) => sqlite
    .prepare('INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, last_sync_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(user, portalId, 'prova', secret, auto, at(9, 12).toISOString(), now, now);
  const morning = portal('mattina', { enabled: true, hour: 6 });
  const evening = portal('sera', { enabled: true, hour: 20 });
  link(morning, 'x');
  link(evening, 'x');
  link(portal('spento', { enabled: false, hour: 6 }), 'x');
  link(portal('non-attivo', { enabled: true, hour: 6 }, 0), 'x');
  link(portal('senza-password', { enabled: true, hour: 6 }), null);
  link(portal('manuale', { enabled: true, hour: 6 }), 'x', 0);
  const noAddress = portal('senza-indirizzo', { enabled: true, hour: 6 });
  link(noAddress, 'x');
  sqlite.prepare("UPDATE portals SET base_url = 'https://' WHERE id = ?").run(noAddress);
  const due = (d: Date) => dueAccounts(d).map((a) => a.portalId);
  assert.deepEqual(due(at(9, 13)), []);
  assert.deepEqual(due(at(9, 20)), [evening]);
  assert.deepEqual(due(at(10, 7)), [morning, evening]);
  const nextOf = (id: number) => nextRunFor(getPortal(id)!, getAccount(user, id), at(10, 7));
  assert.deepEqual([nextOf(morning), nextOf(noAddress)], [at(10, 7), null], 'without an address there is no next update');
  assert.deepEqual(dueAccounts(at(10, 7), 'altro-tipo'), [], 'only the portals of the kind asked for');
});

test('each connector updates its own portals; one that fails is marked and not repeated', async () => {
  const { updateDue } = await import('../src/services/portals/portal-scheduler.js');
  const user = (sqlite.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }).id;
  sqlite.exec('DELETE FROM portal_accounts');
  const portal = (adapter: string) => {
    const id = Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?, ?, 'https://portale.example.com', ?, '{}', 1, 'x', 'x')").run(adapter, adapter, adapter).lastInsertRowid);
    sqlite.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (?, ?, 'prova', 'x', 1, 'x', 'x')").run(user, id);
    return id;
  };
  const [one, two] = [portal('tipo-uno'), portal('tipo-due')];
  const started: string[] = [];
  const connector = (adapter: string) => ({
    adapter,
    testLogin: async () => ({ ok: true, code: 'OK' as const }),
    getJob: () => undefined,
    startSync: (_user: number, portalId: number): never => { started.push(`${adapter}:${portalId}`); throw new Error('rotto'); }
  });
  await updateDue(connector('tipo-uno'));
  await updateDue(connector('tipo-uno'));
  assert.deepEqual(started, [`tipo-uno:${one}`]);
  const state = (id: number) => (sqlite.prepare('SELECT last_sync_status as s FROM portal_accounts WHERE portal_id = ?').get(id) as { s: string | null }).s;
  assert.deepEqual([state(one), state(two)], ['error', null]);
  await updateDue(connector('tipo-due'));
  assert.deepEqual(started, [`tipo-uno:${one}`, `tipo-due:${two}`]);

  // Two agents on one portal: the second is updated by hand, or turned off, while the first one is running
  const other = Number(sqlite.prepare("INSERT INTO users (username, password_hash, full_name, role, created_at) VALUES ('altro', 'x', 'Altro', 'agent', 'x')").run().lastInsertRowid);
  sqlite.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (?, ?, 'altro', 'x', 1, 'x', 'x')").run(other, one);
  const job = (status: 'running' | 'ok') => ({ status, trigger: 'automatica' as const, startedAt: '', finishedAt: null, currentStep: '', log: [], result: null });
  const done = (id: number) => sqlite.prepare("UPDATE portal_accounts SET last_sync_at = ?, last_sync_status = 'ok' WHERE user_id = ? AND portal_id = ?").run(new Date().toISOString(), id, one);
  const round = async (getJob: (id: number) => ReturnType<typeof job> | undefined, maxWait?: number) => {
    sqlite.exec('UPDATE portal_accounts SET last_sync_at = NULL, last_sync_status = NULL');
    const users: number[] = [];
    await updateDue({ ...connector('tipo-uno'), startSync: (id: number) => { users.push(id); return job('running'); }, getJob }, 1, maxWait);
    return users;
  };
  assert.deepEqual(await round((id) => { done(id); done(other); return job('ok'); }), [user], 'no longer due when its turn comes');
  // The job disappears at the end: that is the end
  assert.deepEqual(await round((id) => { done(id); return undefined; }), [user, other], 'a job no longer known has finished');
  // One that never ends does not stop the others, and waits for tomorrow
  assert.deepEqual(await round(() => job('running'), 20), [user, other]);
  assert.equal(state(one), 'error');
});
