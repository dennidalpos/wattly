import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
const { placerOf, proposedAgents } = await import('../src/services/modules/module-import.js');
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

const doc = (file: string, stored: string, remote: string | null = null) => Number(sqlite.prepare(
  "INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, remote_file_id, synced_at) VALUES ('Alfa', 'alfa', '', ?, 'CTE', 1, ?, ?, ?)"
).run(file, stored, remote, DAY).lastInsertRowid);
const portal = (slug: string) => Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?, ?, 'https://uno.example.com', 'tipo-uno', '{}', 1, ?, ?)").run(slug, slug, DAY, DAY).lastInsertRowid);
const plan = (portalId: number, userId: number, gestore: string, pdf: string) => Number(sqlite.prepare('INSERT INTO commission_plans (portal_id, user_id, gestore, importo, pdf_path, synced_at) VALUES (?, ?, ?, 10, ?, ?)').run(portalId, userId, gestore, pdf, DAY).lastInsertRowid);
const pathsOf = (table: 'modulistica_items' | 'commission_plans') => (sqlite.prepare(`SELECT ${table === 'modulistica_items' ? 'local_path' : 'pdf_path'} AS p FROM ${table} ORDER BY id`).all() as Array<{ p: string }>).map((r) => r.p);
const put = (base: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), text); };
const contents = (base: string, table: 'modulistica_items' | 'commission_plans') => pathsOf(table).map((p) => { try { return fs.readFileSync(path.join(base, p), 'utf8'); } catch { return null; } });

test('riordino: un PDF usato da più righe resta di tutte, ed è di ogni agente nella sua cartella', () => {
  const id = portal('uno');
  put(PORTAL_FILES_DIR, `${IMPORT_DIR}/000001_piano.pdf`, 'piano');
  for (const [user, gestore] of [[anna, 'Alfa'], [anna, 'Alfa'], [anna, 'Beta'], [bruno, 'Alfa']] as const) plan(id, user, gestore, `${IMPORT_DIR}/000001_piano.pdf`);
  normalizeImportedFolders();
  assert.deepEqual(contents(PORTAL_FILES_DIR, 'commission_plans'), ['piano', 'piano', 'piano', 'piano']);
  assert.deepEqual(pathsOf('commission_plans').map((p) => p.split('/')[1]), [anna, anna, anna, bruno].map(String));
  assert.equal(fs.existsSync(path.join(PORTAL_FILES_DIR, IMPORT_DIR)), false);
});

test('righe rimaste senza PDF per il riordino di una versione di prima: lo ritrovano da quella dello stesso piano', () => {
  const id = portal('uno');
  put(PORTAL_FILES_DIR, `uno/${anna}/provvigioni/Provvigioni_alfa.pdf`, 'piano');
  plan(id, anna, 'Alfa', `uno/${anna}/provvigioni/Provvigioni_alfa.pdf`);
  plan(id, anna, 'Alfa', `${IMPORT_DIR}/000001_piano.pdf`);
  plan(id, bruno, 'Alfa', `${IMPORT_DIR}/000001_piano.pdf`);
  normalizeImportedFolders();
  assert.deepEqual(contents(PORTAL_FILES_DIR, 'commission_plans'), ['piano', 'piano', null]);
});

test('riordino: due documenti uguali non finiscono sullo stesso file, e un nome già preso non si sovrascrive', () => {
  put(MODULISTICA_DIR, 'alfa/cte.pdf', 'uguale');
  doc('cte.pdf', 'alfa/cte.pdf');
  put(MODULISTICA_DIR, `${IMPORT_DIR}/000001_cte.pdf`, 'uguale');
  doc('cte.pdf', `${IMPORT_DIR}/000001_cte.pdf`);
  put(MODULISTICA_DIR, `${IMPORT_DIR}/000002_cte.pdf`, 'diverso');
  doc('cte.pdf', `${IMPORT_DIR}/000002_cte.pdf`);
  normalizeImportedFolders();
  assert.deepEqual(contents(MODULISTICA_DIR, 'modulistica_items'), ['uguale', 'uguale', 'diverso']);
  assert.equal(new Set(pathsOf('modulistica_items')).size, 3, 'eliminarne uno non deve togliere il file dell\'altro');
});

test('riordino interrotto: finché la riga non dice il posto nuovo il file resta dov\'era, e la volta dopo si finisce', () => {
  put(MODULISTICA_DIR, `${IMPORT_DIR}/000001_cte.pdf`, 'cte');
  doc('cte.pdf', `${IMPORT_DIR}/000001_cte.pdf`);
  sqlite.exec("CREATE TRIGGER prova_ferma BEFORE UPDATE ON modulistica_items BEGIN SELECT RAISE(ABORT, 'disco pieno'); END");
  try { normalizeImportedFolders(); } finally { sqlite.exec('DROP TRIGGER prova_ferma'); }
  assert.deepEqual(contents(MODULISTICA_DIR, 'modulistica_items'), ['cte']);
  normalizeImportedFolders();
  assert.deepEqual([pathsOf('modulistica_items'), contents(MODULISTICA_DIR, 'modulistica_items')], [['alfa/cte.pdf'], ['cte']]);
  assert.deepEqual(fs.readdirSync(path.join(MODULISTICA_DIR, 'alfa')), ['cte.pdf']);
});

test('riordino: collegamenti e giunzioni non si seguono', () => {
  const outside = path.join(dir, 'fuori');
  put(outside, '000001_cte.pdf', 'di un altro');
  fs.symlinkSync(outside, path.join(MODULISTICA_DIR, IMPORT_DIR), 'junction');
  doc('cte.pdf', `${IMPORT_DIR}/000001_cte.pdf`);
  normalizeImportedFolders();
  assert.equal(fs.readFileSync(path.join(outside, '000001_cte.pdf'), 'utf8'), 'di un altro');
  assert.deepEqual(pathsOf('modulistica_items'), [`${IMPORT_DIR}/000001_cte.pdf`]);
  fs.unlinkSync(path.join(MODULISTICA_DIR, IMPORT_DIR));
});

test('importazione di un modulo: lo stesso PDF con importi nuovi resta sul disco, anche se il portale ne aveva scritto il percorso con le barre di Windows', () => {
  const id = portal('uno');
  const rel = `uno/${anna}/provvigioni/Provvigioni_alfa.pdf`;
  put(PORTAL_FILES_DIR, rel, 'pdf del piano');
  plan(id, anna, 'Alfa', rel.replaceAll('/', path.sep));
  const ref = { n: 1, adapter: 'tipo-uno' };
  const agent = { name: 'Anna Rossi', email: 'anna@example.com' };
  const code = 'c'.repeat(32);
  const session = path.join(dir, 'pacchetto');
  put(session, 'file/000001', 'pdf del piano');
  const hash = crypto.createHash('sha256').update('pdf del piano').digest('hex');
  const file = {
    manifest: { id: 'uno', name: 'Uno', version: '1.0.0', wattly: '1.0.0', description: '' }, hashes: new Map([['file/000001', hash]]), bytes: new Map([['file/000001', 13]]),
    groups: new Map([['impostazioni', {
      portals: [{ portal: ref, name: 'uno', base_url: 'https://uno.example.com', active: 1, config: {}, schedule: { enabled: false, hour: 7 }, agencies: [] }],
      plans: [{ portal: ref, agent, gestore: 'Alfa', importo: 25, synced_at: DAY, file: 'file/000001' }]
    }]]) as never
  };
  sqlite.prepare("UPDATE portals SET module_id = 'uno'").run();
  const note = { id: code, module: 'uno', moves: [] as Array<{ from: string; to: string }>, drop: [] as string[] };
  applyContent('Uno', file, readContent(file), { groups: ['impostazioni'], keep: 'file', agents: new Map([[agentKey(agent), anna]]) }, admin, placerOf({ code, dir: session }, note), new Map());
  assert.deepEqual((sqlite.prepare('SELECT importo FROM commission_plans').all() as Array<{ importo: number }>).map((r) => r.importo), [25]);
  assert.deepEqual([pathsOf('commission_plans'), note.drop, note.moves], [[rel], [], []]);
});

test('importazione di un modulo: un file sul disco già usato da un altro documento non si divide in due', () => {
  put(MODULISTICA_DIR, 'alfa/cte.pdf', 'uguale');
  doc('cte.pdf', 'alfa\\cte.pdf');
  const session = path.join(dir, 'pacchetto2');
  put(session, 'file/000001', 'uguale');
  const placer = placerOf({ code: 'd'.repeat(32), dir: session }, { id: '', module: '', moves: [], drop: [] });
  assert.equal(placer.place('file/000001', 'modulistica', 'cte.pdf', ['alfa']), 'alfa/cte_2.pdf');
  assert.equal(placer.place('file/000001', 'modulistica', 'cte.pdf', ['alfa']), 'alfa/cte_2.pdf');
});

test('agenti proposti: prima chi ha la stessa email, poi un nome che è di uno solo, qui e nel file', () => {
  const content = (agents: Array<{ name: string; email: string | null }>) => ({ pratiche: { rows: agents.map((agent) => ({ agent })) } }) as never;
  const proposed = (...agents: Array<{ name: string; email: string | null }>) => { const p = proposedAgents(content(agents)); return agents.map((a) => p.get(agentKey(a)) ?? null); };
  assert.deepEqual(proposed({ name: 'Anna Rossi', email: null }, { name: 'A. Rossi', email: 'ANNA@example.com' }), [null, anna], 'il nome non toglie il posto a chi ha la stessa email');
  assert.deepEqual(proposed({ name: 'bruno verdi', email: null }), [bruno]);
  assert.deepEqual(proposed({ name: 'Bruno Verdi', email: 'uno@example.com' }, { name: 'Bruno Verdi', email: 'due@example.com' }), [null, null], 'due omonimi nel file');
});

test('importTable, colonna Agente: nome utente uguale all\'email, omonimi, disattivati, e chi non può assegnare ad altri', () => {
  const role = (sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number }).id;
  const user = (username: string, email: string | null, name: string, active: number) => Number(sqlite.prepare('INSERT INTO users (username, email, password_hash, full_name, role, role_id, active, created_at) VALUES (?,?,?,?,?,?,?,?)').run(username, email, 'x', name, 'agent', role, active, DAY).lastInsertRowid);
  const carla = user('carla@example.com', 'carla@example.com', 'Carla Blu', 1);
  user('omonimo1', null, 'Dario Neri', 1);
  user('omonimo2', null, 'Dario Neri', 1);
  user('via', null, 'Elio Via', 0);
  const people = ['carla@example.com', 'Dario Neri', 'Elio Via'];
  const load = (canAssignAny: boolean) => {
    sqlite.exec('DELETE FROM clients');
    const summary = importTable({ sheet: 'F', sheets: ['F'], headers: ['Cliente', 'Agente'], rows: people.map((p, i) => [`Cliente ${'ABC'[i]}`, p]), rowNumbers: [2, 3, 4] },
      { mapping: { displayName: 0, agentName: 1 }, agentId: anna, canAssignAny, mergeExisting: true, dryRun: false, userId: anna, userName: 'Anna', fileName: 'prova.xlsx' });
    return [(sqlite.prepare('SELECT assigned_agent_id AS a FROM clients ORDER BY id').all() as Array<{ a: number }>).map((r) => r.a), summary.outcomes.map((o) => (o.warnings ?? []).filter((w) => w.startsWith('Agente')).length)];
  };
  assert.deepEqual(load(true), [[carla, anna, anna], [0, 1, 1]]);
  assert.deepEqual(load(false)[0], [anna, anna, anna]);
});
