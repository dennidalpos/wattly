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
const { dueAccounts, nextRun, scheduleOf } = await import('../src/services/portals/portal-schedule.js');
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
  const due = (d: Date) => dueAccounts(d).map((a) => a.portalId);
  assert.deepEqual(due(at(9, 13)), []);
  assert.deepEqual(due(at(9, 20)), [evening]);
  assert.deepEqual(due(at(10, 7)), [morning, evening]);
});
