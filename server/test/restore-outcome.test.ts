// Dopo un ripristino chiesto dalla pagina: esito, impostazioni di questo PC, riga nel registro, avvisi e letture fermi finché l'esito non è letto.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, mock, test } from 'node:test';
import type { PortalConnector } from '../src/plugins/types.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_esito_'));
const DATA = path.join(ROOT, 'data');
process.env.APP_DATA_DIR = DATA;
fs.mkdirSync(DATA);
const seed = new DatabaseSync(path.join(DATA, 'wattly.db')); // un ripristino senza database non si prova nemmeno
seed.exec('PRAGMA user_version = 1');
seed.close();
const { settleRestore, writeNote } = await import('../src/db/restore-exchange.js');
writeNote(DATA, {
  id: 'uno', state: 'chiesto', requestedAt: new Date().toISOString(), by: 'Prova Capo', folder: 'X:\\copie', copy: 'wattly_x.db', aside: 'data_prima_del_ripristino_x', tries: 0,
  keep: { backupDir: JSON.stringify('X:\\copie di adesso'), backupHour: null, orgName: 'non riguarda questo PC' }, modulesOff: ['Modulo di prova'], passwords: 'ok'
});
await settleRestore(DATA);
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { ensureAuditTable } = await import('../src/middleware/security.js');
const { getSettings, saveSettings } = await import('../src/services/system/settings.js');
const { automaticsPaused, automaticsWaiting, lastRestore, markRestoreSeen, recordRestore } = await import('../src/services/system/restore-outcome.js');
const { startReminderScheduler } = await import('../src/services/system/reminders.js');
const { startPortalScheduler } = await import('../src/services/portals/portal-scheduler.js');
const { activeModules } = await import('../src/plugins/index.js');
await initDatabase();
ensureAuditTable();
after(() => { sqlite.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const value = (key: string) => (sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

test('impostazioni delle copie come prima del ripristino, esito e una riga nel registro anche ripetendo l\'avvio', () => {
  saveSettings({ backupHour: 7, orgName: 'Della copia' });
  recordRestore();
  recordRestore();
  assert.equal(getSettings().backupDir, 'X:\\copie di adesso');
  assert.equal(value('backupHour'), undefined, 'non era impostata: vale il valore predefinito');
  assert.equal(getSettings().orgName, 'Della copia');
  const last = lastRestore();
  assert.deepEqual([last?.ok, last?.seen, last?.aside, last?.modulesOff], [true, false, 'data_prima_del_ripristino_x', ['Modulo di prova']]);
  assert.deepEqual(sqlite.prepare("SELECT user_name, method, status FROM audit_log WHERE path = '/api/system/restore'").all().map((r) => Object.values(r)), [['Prova Capo', 'POST', 200]]);
});

test('impostazione della posta vuota o illeggibile: l\'esito si legge lo stesso', () => {
  for (const v of ['null', '{', '[]', '"x"']) {
    sqlite.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_mail', ?, 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v);
    assert.equal(automaticsWaiting(), false, v);
  }
  sqlite.prepare("DELETE FROM app_settings WHERE key = '_mail'").run();
});

test('avvisi email e letture automatiche partono solo dopo che l\'esito è stato letto', async () => {
  const now = new Date().toISOString();
  sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('p', 'P', 'https://p.example', 'finto', '{\"schedule\":{\"enabled\":true,\"hour\":0}}', 1, ?, ?)").run(now, now);
  sqlite.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) SELECT u.id, p.id, 'x', 'v1:x', 1, ?, ? FROM users u, portals p WHERE p.slug = 'p' LIMIT 1").run(now, now);
  sqlite.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('_mail', ?, ?)").run(JSON.stringify({ enabled: true, hour: 0, host: '127.0.0.1', port: 1, from: 'prova@example.com' }), now);
  let reads = 0;
  const portal = { adapter: 'finto', startSync: () => { reads++; return { status: 'ok' }; }, getJob: () => undefined } as unknown as PortalConnector;
  activeModules.push({ plugin: { portal } } as unknown as (typeof activeModules)[number]);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const pass = async (ms: number) => { mock.timers.tick(ms); await new Promise((r) => { setImmediate(r); }); };
  try {
    startReminderScheduler();
    startPortalScheduler();
    await pass(95_000);
    await pass(11 * 60_000);
    assert.deepEqual([automaticsPaused(), automaticsWaiting(), reads, value('_lastReminders')], [true, true, 0, undefined]);
    markRestoreSeen();
    await pass(11 * 60_000);
    for (let i = 0; i < 50 && !value('_lastReminders'); i++) await new Promise((r) => { setImmediate(r); });
    assert.equal(automaticsPaused(), false);
    assert.equal(reads, 1);
    assert.ok(value('_lastReminders'));
  } finally { mock.timers.reset(); }
});
