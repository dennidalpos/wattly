// Agency name printed on the PDAs: it comes from the agent's mandates, because one installation can hold several agencies.
// Temporary data folder, made-up data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_agenzia_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { agencyNameFor } = await import('../src/services/suppliers/mandates.js');
const { buildPdaData, loadPdaContext } = await import('../src/pda/pda-data.js');
const { saveSettings } = await import('../src/services/system/settings.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

const now = new Date().toISOString();
const insert = (sql: string, ...args: Array<string | number | null>) => Number(sqlite.prepare(sql).run(...args).lastInsertRowid);
const supplier = (slug: string) => insert("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES (?, ?, '{}', ?)", slug, slug, now);
const agency = (name: string, ...suppliers: number[]) => {
  const id = insert('INSERT INTO agencies (name, active, created_at, updated_at) VALUES (?, 1, ?, ?)', name, now, now);
  for (const s of suppliers) insert('INSERT INTO agency_suppliers (agency_id, supplier_id) VALUES (?, ?)', id, s);
  return id;
};
const mandate = (o: { agency?: number; supplier?: number; status?: string }) =>
  insert('INSERT INTO agent_mandates (user_id, kind, agency_id, supplier_id, status, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)',
    o.agency ? 'AGENZIA' : 'DIRETTO', o.agency ?? null, o.supplier ?? null, o.status ?? 'ATTIVO', now, now);

test('agency name on the PDAs', () => {
  const [luna, sole, terra, vento] = ['luna', 'sole', 'terra', 'vento'].map((s) => supplier(`prova-${s}`));
  const name = (s: string) => agencyNameFor(1, `prova-${s}`);
  assert.equal(name('luna'), null, 'no mandate');
  mandate({ agency: agency('Agenzia Uno', luna, terra) });
  mandate({ agency: agency('Agenzia Due', sole, terra) });
  assert.equal(name('luna'), 'Agenzia Uno');
  assert.equal(name('sole'), 'Agenzia Due');
  assert.equal(name('terra'), '', 'two agencies: to be written in the review');
  assert.equal(name('vento'), null, 'no agency for this supplier');
  mandate({ agency: agency('Agenzia Chiusa', vento), status: 'CESSATO' });
  assert.equal(name('vento'), null, 'an ended mandate does not count');
  mandate({ agency: agency('Agenzia Tutti') });
  assert.equal(name('vento'), 'Agenzia Tutti', 'an agency without a list counts for every supplier');
  assert.equal(name('luna'), 'Agenzia Uno', 'the agency that lists the supplier comes first');
  mandate({ supplier: luna });
  assert.equal(name('luna'), '', 'agency and direct mandate for the same supplier');
});

test('the name in Settings is used only without an agency', () => {
  saveSettings({ agencyName: 'Riserva Srl' });
  const client = insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (1, 'PRIVATE', 'PROVA', ?, ?)", now, now);
  const user = { id: 1, fullName: 'Agente' } as never;
  const printed = (slug: string) => buildPdaData(loadPdaContext(client), { clientId: client, template: { supplierSlug: slug } as never }, user).agenzia;
  assert.equal(printed('prova-sole'), 'AGENZIA DUE');
  assert.equal(printed('prova-terra'), '');
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO'").run();
  assert.equal(printed('prova-sole'), 'RISERVA SRL');
});
