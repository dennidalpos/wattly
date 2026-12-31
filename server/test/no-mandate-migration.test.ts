// Versione 32 (#270, #292): le pratiche senza mandato lo dicono anche nel database e la colonna mai usata sparisce
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_v32_'));
process.env.APP_DATA_DIR = path.join(root, 'data');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyVersionedMigrations, checkSchema, currentVersion } = await import('../src/db/versions.js');
after(() => { sqlite.close(); fs.rmSync(root, { recursive: true, force: true }); });

test('dalla versione 31: cambia solo chi non ha un mandato, e il resto della pratica resta', async () => {
  await initDatabase();
  const at = '2026-03-01T10:00:00.000Z';
  const cols = () => (sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name);
  assert.ok(!cols().includes('legacy_file_ref'), 'un database nuovo non ha la colonna');
  sqlite.exec("ALTER TABLE contracts ADD COLUMN legacy_file_ref TEXT; DELETE FROM db_version WHERE version = 32; PRAGMA foreign_keys = OFF;");
  const add = sqlite.prepare("INSERT INTO contracts (client_id, assigned_agent_id, supplier_name, mandate_id, mandate_channel, commodity, notes, created_at, updated_at) VALUES (1, 1, 'Fornitore', ?, ?, 'LUCE', 'nota', ?, ?)");
  for (const [mandate, channel] of [[null, 'Portale mandante'], [9, 'Portale mandante'], [null, 'Portale'], [null, 'Importazione']] as const) add.run(mandate, channel, at, at);
  applyVersionedMigrations();
  const rows = sqlite.prepare('SELECT mandate_channel AS c, notes, updated_at AS u FROM contracts ORDER BY id').all() as Array<{ c: string; notes: string; u: string }>;
  assert.deepEqual(rows.map((r) => r.c), ['Senza mandato', 'Portale mandante', 'Portale', 'Importazione']);
  assert.ok(rows.every((r) => r.notes === 'NOTA' && r.u === at));
  assert.ok(!cols().includes('legacy_file_ref'));
  assert.ok(currentVersion() >= 32);
  assert.deepEqual(checkSchema(), []);
});
