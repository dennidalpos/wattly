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
const { agencyNameFor } = await import('../src/services/suppliers/affiliations.js');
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

test('the PDA of a contract carries the agency and the agent code of its mandate', () => {
  sqlite.prepare("DELETE FROM agent_mandates").run();
  const nube = supplier('prova-nube');
  const [tre, quattro] = [agency('Agenzia Tre', nube), agency('Agenzia Quattro', nube)];
  const code = (mandateId: number, text: string) => insert('INSERT INTO mandate_codes (mandate_id, code, created_at) VALUES (?, ?, ?)', mandateId, text, now);
  const [m3, m4] = [mandate({ agency: tre }), mandate({ agency: quattro })];
  code(m3, 'C3');
  code(m4, 'C4');
  const client = insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (1, 'PRIVATE', 'PROVA', ?, ?)", now, now);
  const contract = (mandateId: number | null, clientId = client) => insert("INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, commodity, mandate_id, created_at, updated_at) VALUES (?, 1, ?, 'x', 'LUCE', ?, ?, ?)", clientId, nube, mandateId, now, now);
  const printed = (o: object = {}, user: object = { id: 1, fullName: 'Agente' }) => {
    const d = buildPdaData(loadPdaContext(client), { clientId: client, template: { supplierSlug: 'prova-nube' } as never, ...o }, user as never);
    return `${d.agenzia}|${d.agenteCodice}`;
  };
  assert.match(printed(), /^\|/, 'two agencies: name to be written in the review');
  const [c3, c4, none] = [contract(m3), contract(m4), contract(null)];
  assert.deepEqual([printed({ contractId: c3 }), printed({ contractId: c4 })], ['AGENZIA TRE|C3', 'AGENZIA QUATTRO|C4']);
  assert.match(printed({ contractId: none }), /^\|/, 'contract without a mandate');
  assert.equal(printed({ contractId: c3, affiliation: `a:${quattro}` }), 'AGENZIA QUATTRO|C4', 'the choice on the page comes first');
  assert.throws(() => printed({ affiliation: 'diretti' }), /non disponibile/);
  assert.throws(() => printed({ affiliation: `a:${tre}` }, { id: 99, fullName: 'Altro', permissions: ['clients.all'] }), /non disponibile/, 'mandates of another agent');
  const elsewhere = insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (1, 'PRIVATE', 'ALTRO', ?, ?)", now, now);
  assert.throws(() => printed({ contractId: contract(m3, elsewhere) }), /non appartenente/);
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO' WHERE id = ?").run(m3);
  assert.equal(printed(), 'AGENZIA QUATTRO|C4', 'only one left');
  assert.equal(printed({ contractId: c3 }), 'AGENZIA TRE|C3', 'an old contract keeps its mandate, even if ended');
  assert.equal(printed({ contractId: c3, affiliation: `a:${tre}` }), 'AGENZIA TRE|C3', 'its ended affiliation can be chosen for that contract');
  assert.throws(() => printed({ contractId: c4, affiliation: `a:${tre}` }), /non disponibile/, 'but not for another one');
  // The code may be in another active mandate with the same agency; a dedicated one comes before a general one
  const again = mandate({ agency: tre });
  assert.equal(printed({ contractId: c3 }), 'AGENZIA TRE|C3');
  code(again, 'C3BIS');
  assert.equal(printed({ contractId: c3 }), 'AGENZIA TRE|C3BIS', 'an active mandate before the ended one');
  sqlite.prepare("UPDATE agent_mandates SET status = 'ATTIVO' WHERE id = ?").run(m3);
  sqlite.prepare('DELETE FROM mandate_codes WHERE mandate_id = ?').run(m3);
  assert.equal(printed({ affiliation: `a:${tre}` }), 'AGENZIA TRE|C3BIS', 'code only on the second mandate');
  code(m3, 'C3');
  assert.equal(printed({ affiliation: `a:${tre}` }), 'AGENZIA TRE|C3');
  insert('INSERT INTO mandate_codes (mandate_id, supplier_id, code, created_at) VALUES (?, ?, ?, ?)', again, nube, 'DEDICATO', now);
  assert.equal(printed({ affiliation: `a:${tre}` }), 'AGENZIA TRE|DEDICATO');
  // Mandates that say nothing about this contract: direct with another supplier, or of another agent
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO' WHERE agency_id = ?").run(tre);
  const direct = mandate({ supplier: supplier('prova-altro') });
  code(direct, 'ALTRO1');
  assert.equal(printed({ contractId: contract(direct) }), 'AGENZIA QUATTRO|C4');
  const colleague = insert("INSERT INTO users (username, password_hash, full_name, created_at) VALUES ('collega', 'x', 'Collega', ?)", now);
  const theirs = insert("INSERT INTO agent_mandates (user_id, kind, agency_id, status, created_at, updated_at) VALUES (?, 'AGENZIA', ?, 'ATTIVO', ?, ?)", colleague, tre, now, now);
  assert.equal(printed({ contractId: contract(theirs) }), 'AGENZIA QUATTRO|C4');
});
