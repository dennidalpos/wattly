import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_shared_contacts_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { contactWarnings } = await import('../src/services/clients/shared-contacts.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

const now = '2026-12-31T10:00:00.000Z';
const makeUser = (u: string, role: string) => Number(
  sqlite.prepare("INSERT INTO users (username, email, password_hash, full_name, role, created_at) VALUES (?, ?, 'x', ?, ?, ?)").run(u, `${u}@example.com`, u, role, now).lastInsertRowid
);
const agent1Id = makeUser('ag1', 'agent');
const agent2Id = makeUser('ag2', 'agent');
const adminId = makeUser('adm', 'admin');
const asUser = (id: number, role: string, permissions: string[] = []) => ({ id, username: '', fullName: '', email: null, role, permissions });
const ag1 = asUser(agent1Id, 'agent');
const admin = asUser(adminId, 'admin', ['clients.all']);

function addClient(agentId: number, displayName: string, cols: Record<string, string | null> = {}) {
  const keys = ['assigned_agent_id', 'display_name', 'created_at', 'updated_at', ...Object.keys(cols)];
  const vals = [agentId, displayName, now, now, ...Object.values(cols)];
  return Number(sqlite.prepare(`INSERT INTO clients (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...vals).lastInsertRowid);
}

test('privacy tra agenti: nessun segnale sui clienti di altri agenti', () => {
  addClient(agent2Id, 'ALTRO AGENTE', { email: 'segreto@example.com', cellulare: '3331234567' });
  const mine = addClient(agent1Id, 'MIO CLIENTE', { email: 'segreto@example.com', cellulare: '+39 333 1234567' });
  assert.deepEqual(contactWarnings(mine, ag1), []);
  const seenAdmin = contactWarnings(mine, admin);
  assert.equal(seenAdmin.length, 2);
  assert.ok(seenAdmin.every((w) => w.others === false && w.clients.some((c) => c.name === 'ALTRO AGENTE')));
});

test('condomini: stesso studio per P.IVA o nome non si segnala, studio diverso o vuoto sì', () => {
  const c1 = addClient(agent1Id, 'CONDO 1', { client_type: 'CONDOMINIUM', studio_amm_nome: 'Studio Rossi', studio_amm_piva: '12345678903', email_amm: 'studio@example.com', pec: 'studio-pec@example.com' });
  const c2 = addClient(agent1Id, 'CONDO 2', { client_type: 'CONDOMINIUM', studio_amm_nome: 'Studio  Rossi Srl', studio_amm_piva: '12345678903', email_amm: 'studio@example.com', pec: 'studio-pec@example.com' });
  const c3 = addClient(agent1Id, 'CONDO 3', { client_type: 'CONDOMINIUM', studio_amm_nome: 'Studio Rossi', studio_amm_piva: null, email_amm: 'studio@example.com' });
  const c4 = addClient(agent1Id, 'CONDO 4', { client_type: 'CONDOMINIUM', studio_amm_nome: 'Studio Verdi', studio_amm_piva: '99999999999', email_amm: 'studio@example.com' });
  const c5 = addClient(agent1Id, 'CONDO 5', { client_type: 'CONDOMINIUM', studio_amm_nome: null, studio_amm_piva: null, email_amm: 'studio@example.com' });
  assert.deepEqual(contactWarnings(c1, ag1).map((w) => ({ f: w.field, names: w.clients.map((c) => c.name) })), [
    { f: 'emailAmm', names: ['CONDO 4', 'CONDO 5'] }
  ]);
  assert.deepEqual(contactWarnings(c2, ag1).map((w) => ({ f: w.field, names: w.clients.map((c) => c.name) })), [
    { f: 'emailAmm', names: ['CONDO 3', 'CONDO 4', 'CONDO 5'] }
  ]);
  assert.ok(contactWarnings(c3, ag1)[0].clients.some((c) => c.name === 'CONDO 4'));
  assert.ok(!contactWarnings(c3, ag1)[0].clients.some((c) => c.name === 'CONDO 1'));
  assert.ok(contactWarnings(c5, ag1)[0].clients.some((c) => c.name === 'CONDO 1'));
  assert.ok(contactWarnings(c4, ag1)[0].clients.some((c) => c.name === 'CONDO 1'));
});

test('campi a testo libero studioAmmContatti e referenteOperativo estraggono email e numeri', () => {
  const b1 = addClient(agent1Id, 'DITTA FREE 1', { studio_amm_contatti: 'mail: (amm.libero@example.com), tel: +39 0376-900900' });
  const b2 = addClient(agent1Id, 'DITTA FREE 2', { referente_operativo: 'Mario Verdi - 0376 900900 - amm.libero@example.com' });
  const w1 = contactWarnings(b1, ag1);
  const w2 = contactWarnings(b2, ag1);
  assert.deepEqual(w1, [{ field: 'studioAmmContatti', clients: [{ id: b2, name: 'DITTA FREE 2' }], others: false }]);
  assert.deepEqual(w2, [{ field: 'referenteOperativo', clients: [{ id: b1, name: 'DITTA FREE 1' }], others: false }]);
});
