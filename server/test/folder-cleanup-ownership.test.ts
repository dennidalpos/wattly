import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_clean_own_'));
process.env.APP_DATA_DIR = dir;
const { MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { normalizeImportedFolders } = await import('../src/services/files/folder-cleanup.js');
const { applyContent } = await import('../src/services/modules/module-apply.js');
const { agentKey, readContent } = await import('../src/services/modules/module-content.js');
const { importTable } = await import('../src/services/clients/table-import.js');

const DAY = '2026-01-10T08:00:00.000Z';
const IMPORT_DIR = 'importati_e440883e0bc45eb7f48ec35fd99516fc';
let admin = 0;
let anna = 0;
let bruno = 0;

before(async () => {
  await initDatabase();
  admin = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  const role = (sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number }).id;
  anna = Number(sqlite.prepare('INSERT INTO users (username, email, password_hash, full_name, role, role_id, active, created_at) VALUES (?,?,?,?,?,?,1,?)')
    .run('anna', 'anna@example.com', 'x', 'Anna Rossi', 'agent', role, DAY).lastInsertRowid);
  bruno = Number(sqlite.prepare('INSERT INTO users (username, email, password_hash, full_name, role, role_id, active, created_at) VALUES (?,?,?,?,?,?,1,?)')
    .run('bruno', 'bruno@example.com', 'x', 'Bruno Verdi', 'agent', role, DAY).lastInsertRowid);
});

after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

beforeEach(() => {
  sqlite.exec('DELETE FROM contracts; DELETE FROM supply_points; DELETE FROM clients; DELETE FROM commission_plans; DELETE FROM modulistica_items; DELETE FROM portal_accounts; DELETE FROM portals;');
  for (const base of [MODULISTICA_DIR, PORTAL_FILES_DIR]) {
    if (fs.existsSync(base)) fs.rmSync(base, { recursive: true, force: true });
    fs.mkdirSync(base, { recursive: true });
  }
});

test('normalizeImportedFolders riordina modulistica e piani provvigionali in alberatura canonica e rimuove importati_*', () => {
  const portalId = Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('evergreen', 'Evergreen', 'https://ev.example.com', 'filament-report', '{}', 1, ?, ?)")
    .run(DAY, DAY).lastInsertRowid);

  const docOldDir = path.join(MODULISTICA_DIR, IMPORT_DIR);
  fs.mkdirSync(docOldDir, { recursive: true });
  fs.writeFileSync(path.join(docOldDir, '000001_cte_luce.pdf'), 'pdf-doc-content');
  const docId = Number(sqlite.prepare(
    "INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, remote_file_id, synced_at) VALUES ('Enel Energia', 'enel', 'CTE/Luce 2026', 'CTE Luce.pdf', 'CTE', 1, ?, 'r123', ?)"
  ).run(`${IMPORT_DIR}/000001_cte_luce.pdf`, DAY).lastInsertRowid);

  const planOldDir = path.join(PORTAL_FILES_DIR, IMPORT_DIR);
  fs.mkdirSync(planOldDir, { recursive: true });
  fs.writeFileSync(path.join(planOldDir, '000001_piano.pdf'), 'pdf-plan-content');
  const planId = Number(sqlite.prepare(
    "INSERT INTO commission_plans (portal_id, user_id, gestore, pdf_path, synced_at) VALUES (?, ?, 'Enel Energia', ?, ?)"
  ).run(portalId, anna, `${IMPORT_DIR}/000001_piano.pdf`, DAY).lastInsertRowid);

  const res = normalizeImportedFolders();
  assert.deepEqual(res, { docsMoved: 1, plansMoved: 1, dirsRemoved: 2 });

  const docPath = (sqlite.prepare('SELECT local_path FROM modulistica_items WHERE id = ?').get(docId) as { local_path: string }).local_path;
  assert.equal(docPath, 'enel/cte/luce-2026/r123_CTE_Luce.pdf');
  assert.equal(fs.readFileSync(path.join(MODULISTICA_DIR, ...docPath.split('/')), 'utf8'), 'pdf-doc-content');
  assert.equal(fs.existsSync(docOldDir), false);

  const planPath = (sqlite.prepare('SELECT pdf_path FROM commission_plans WHERE id = ?').get(planId) as { pdf_path: string }).pdf_path;
  assert.equal(planPath, `evergreen/${anna}/provvigioni/Provvigioni_enel-energia.pdf`);
  assert.equal(fs.readFileSync(path.join(PORTAL_FILES_DIR, ...planPath.split('/')), 'utf8'), 'pdf-plan-content');
  assert.equal(fs.existsSync(planOldDir), false);

  // Idempotenza
  assert.deepEqual(normalizeImportedFolders(), { docsMoved: 0, plansMoved: 0, dirsRemoved: 0 });
});

test('applyContent accesso: non assegna silenziosamente ad admin un accesso di un altro agente', () => {
  const ref = { n: 1, adapter: 'tipo-uno' };
  const file = {
    manifest: { id: 'uno', name: 'Uno', version: '1.0.0', wattly: '1.0.0', description: '' },
    hashes: new Map<string, string>(),
    bytes: new Map<string, number>(),
    groups: new Map([['accesso', {
      accounts: [
        { portal: ref, agent: { name: 'Anna Rossi', email: 'anna@example.com' }, site: 'https://uno.example.com', username: 'anna.p', auto_sync: 1, password: null },
        { portal: ref, agent: { name: 'Sconosciuto', email: 'missing@example.com' }, site: 'https://uno.example.com', username: 'ghost.p', auto_sync: 1, password: null }
      ]
    }]]) as never
  };
  const outcome = applyContent('Uno', file, readContent(file), {
    groups: ['accesso'],
    keep: 'mine',
    agents: new Map([[agentKey({ name: 'Anna Rossi', email: 'anna@example.com' }), anna]])
  }, admin, { place: () => 'x', drop: () => {} }, new Map());

  const accounts = (sqlite.prepare('SELECT user_id, username FROM portal_accounts ORDER BY id').all() as Array<{ user_id: number; username: string }>).map((r) => ({ ...r }));
  assert.deepEqual(accounts, [{ user_id: anna, username: 'anna.p' }]);
  assert.deepEqual(outcome.left, [{ why: 'agents', n: 1, names: ['Sconosciuto'] }]);
});

test('importTable: assegna le righe tramite colonna Agente mantenendo separati i portafogli', () => {
  const summary = importTable({
    sheet: 'Foglio1',
    sheets: ['Foglio1'],
    headers: ['Cliente', 'Codice Fiscale', 'Agente'],
    rows: [
      ['Mario Bianchi', 'BNCMRA80A01H501U', 'Anna Rossi'],
      ['Mario Bianchi', 'BNCMRA80A01H501U', 'bruno@example.com'],
      ['Lucia Neri', 'NRELCU85B41H501Z', 'Agente Inesistente']
    ],
    rowNumbers: [2, 3, 4]
  }, {
    mapping: { displayName: 0, codiceFiscale: 1, agentName: 2 },
    agentId: admin,
    canAssignAny: true,
    mergeExisting: true,
    dryRun: false,
    userId: admin,
    userName: 'Admin',
    fileName: 'prova.xlsx'
  });

  assert.equal(summary.newClients, 3);
  const clients = (sqlite.prepare('SELECT display_name, assigned_agent_id FROM clients ORDER BY id').all() as Array<{ display_name: string; assigned_agent_id: number }>).map((r) => ({ ...r }));
  assert.deepEqual(clients, [
    { display_name: 'Mario Bianchi', assigned_agent_id: anna },
    { display_name: 'Mario Bianchi', assigned_agent_id: bruno },
    { display_name: 'Lucia Neri', assigned_agent_id: admin }
  ]);
  assert.deepEqual(summary.outcomes[2].warnings, ['Agente «Agente Inesistente» non trovato: assegnato all\'agente predefinito']);
});
