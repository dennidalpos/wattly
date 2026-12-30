import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_bk_prof_'));
const dataDir = path.join(root, 'data');
const bkDir = path.join(root, 'backups');
process.env.APP_DATA_DIR = dataDir;

const { MODULES_DIR, MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite, UPLOADS_DIR } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { listSnapshots, runBackup } = await import('../src/services/system/backup.js');
const { exportProfile } = await import('../src/services/system/profile-file.js');
const { confirmProfileRestore, openProfile, receiveProfile } = await import('../src/services/system/profile-restore.js');

const DAY = '2026-01-10T08:00:00.000Z';
let adminId = 0;
let annaId = 0;
let portalId = 0;

before(async () => {
  await initDatabase();
  saveSettings({ backupDir: bkDir, backupKeep: 2 });
  adminId = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  const agentRole = (sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number }).id;
  annaId = Number(sqlite.prepare(
    'INSERT INTO users (username, email, password_hash, full_name, role, role_id, active, own_clients, created_at) VALUES (?,?,?,?,?,?,1,1,?)'
  ).run('anna.agent', 'anna@example.com', 'hash', 'Anna Agente', 'agent', agentRole, DAY).lastInsertRowid);
  portalId = Number(sqlite.prepare(
    "INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('evergreen', 'Evergreen', 'https://ev.example.com', 'filament-report', '{}', 1, ?, ?)"
  ).run(DAY, DAY).lastInsertRowid);

  // Crea file di prova + cartelle sporche che NON devono finire nel backup
  fs.mkdirSync(path.join(UPLOADS_DIR, '1'), { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, '1', 'doc.pdf'), 'doc-content-1');
  fs.mkdirSync(path.join(MODULISTICA_DIR, 'enel'), { recursive: true });
  fs.writeFileSync(path.join(MODULISTICA_DIR, 'enel', 'cte.pdf'), 'cte-content-1');
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'logs', 'app.log'), 'should-not-be-backed-up');
  fs.mkdirSync(path.join(dataDir, 'provvisori'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'provvisori', 'tmp.bin'), 'should-not-be-backed-up');
  fs.mkdirSync(path.join(MODULES_DIR, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(MODULES_DIR, 'demo', 'index.js'), 'export default {};');
  fs.writeFileSync(path.join(MODULES_DIR, 'package.json'), '{"type":"module"}');
});

after(() => {
  sqlite.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('backup numerato per retention: struttura pulita, hardlink NTFS e rotazione backupKeep=2', async () => {
  const r1 = runBackup('manuale');
  assert.equal(r1.ok, true, r1.error);
  assert.equal(r1.format, 2);
  assert.equal(r1.slot, 1);
  assert.match(r1.backupFolder!, /^backup_01_\d{4}-\d{2}-\d{2}_\d{6}$/);

  const slot1Dir = path.join(bkDir, r1.backupFolder!);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'wattly.db')), true);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'backup.json')), true);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'uploads', '1', 'doc.pdf')), true);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'modulistica', 'enel', 'cte.pdf')), true);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'moduli', 'demo', 'index.js')), true);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'moduli', 'package.json')), false);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'logs')), false);
  assert.equal(fs.existsSync(path.join(slot1Dir, 'provvisori')), false);

  // Attende 1.1s così il timestamp cambia per il secondo backup
  await new Promise((r) => setTimeout(r, 1100));
  const r2 = runBackup('manuale');
  assert.equal(r2.ok, true, r2.error);
  assert.ok((r2.filesLinked ?? 0) >= 2, `Attesi hardlink NTFS per i file invariati, trovati: ${r2.filesLinked}`);

  const snaps2 = listSnapshots().filter((s) => s.format === 2);
  assert.equal(snaps2.length, 2);
  assert.equal(snaps2[0].slot, 1);
  assert.equal(snaps2[1].slot, 2);

  // Terzo backup con backupKeep=2 deve eliminare lo slot 3
  await new Promise((r) => setTimeout(r, 1100));
  const r3 = runBackup('manuale');
  assert.equal(r3.ok, true, r3.error);
  assert.equal(r3.removedSnapshots, 1);
  const snaps3 = listSnapshots().filter((s) => s.format === 2);
  assert.equal(snaps3.length, 2);
  assert.deepEqual(snaps3.map((s) => s.slot), [1, 2]);
});

test('profilo .wattly-profilo: esporta da agente e ripristina da admin preservando il proprietario (mai ad admin)', async () => {
  // Popola dati di Anna
  const clientId = Number(sqlite.prepare(
    "INSERT INTO clients (assigned_agent_id, client_type, display_name, codice_fiscale, created_at, updated_at, consenso_privacy) VALUES (?,?,?,?,?,?,0)"
  ).run(annaId, 'PRIVATE', 'Cliente Di Anna', 'NNAPLA80A01H501X', DAY, DAY).lastInsertRowid);
  const spId = Number(sqlite.prepare(
    "INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?,?,?,?,?)"
  ).run(clientId, 'LUCE', 'IT001E12345678', DAY, DAY).lastInsertRowid);
  const mandateId = Number(sqlite.prepare(
    "INSERT INTO agent_mandates (user_id, kind, status, agent_code, created_at, updated_at) VALUES (?, 'AGENZIA', 'ATTIVO', 'AG-ANNA', ?, ?)"
  ).run(annaId, DAY, DAY).lastInsertRowid);
  sqlite.prepare(
    "INSERT INTO contracts (client_id, supply_point_id, assigned_agent_id, supplier_name, mandate_id, commodity, operation_type, status, crm_contract_code, created_at, updated_at) VALUES (?,?,?,?,?, 'LUCE', 'SWITCH', 'ATTIVO', 'CRM-ANNA-1', ?, ?)"
  ).run(clientId, spId, annaId, 'Enel Energia', mandateId, DAY, DAY);

  // Allegato cliente
  const mediaDir = path.join(UPLOADS_DIR, String(clientId));
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, 'contratto_anna.pdf'), 'anna-contract-bytes');
  sqlite.prepare(
    "INSERT INTO media_files (client_id, category, original_name, stored_path, mime_type, size_bytes, created_at) VALUES (?,?,?,?,?,?,?)"
  ).run(clientId, 'PDA_FIRMATA', 'contratto_anna.pdf', `${clientId}/contratto_anna.pdf`, 'application/pdf', 19, DAY);

  // Piano provvigionale con PDF
  const planDir = path.join(PORTAL_FILES_DIR, 'evergreen', String(annaId), 'provvigioni');
  fs.mkdirSync(planDir, { recursive: true });
  fs.writeFileSync(path.join(planDir, 'Provvigioni_enel.pdf'), 'anna-plan-pdf');
  sqlite.prepare(
    "INSERT INTO commission_plans (portal_id, user_id, gestore, pdf_path, synced_at) VALUES (?, ?, 'Enel', ?, ?)"
  ).run(portalId, annaId, `evergreen/${annaId}/provvigioni/Provvigioni_enel.pdf`, DAY);

  // Preferenza utente
  sqlite.prepare("INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'ui.theme', '\"dark\"', ?)")
    .run(annaId, DAY);

  // Esporta profilo di Anna
  const ac = new AbortController();
  const exported = await exportProfile(annaId, { includePortalPassword: false, filePassword: '' }, ac.signal);
  assert.equal(exported.counts.clients, 1);
  assert.equal(exported.counts.contracts, 1);
  assert.equal(exported.counts.mediaFiles, 1);
  assert.equal(exported.counts.commissionPlans, 1);

  const archiveBytes = fs.readFileSync(exported.path);
  await exported.remove();

  // Simula rimozione completa di Anna (nuovo PC con solo Admin)
  sqlite.prepare('DELETE FROM contracts WHERE assigned_agent_id = ?').run(annaId);
  sqlite.prepare('DELETE FROM clients WHERE assigned_agent_id = ?').run(annaId);
  sqlite.prepare('DELETE FROM agent_mandates WHERE user_id = ?').run(annaId);
  sqlite.prepare('DELETE FROM commission_plans WHERE user_id = ?').run(annaId);
  sqlite.prepare('DELETE FROM users WHERE id = ?').run(annaId);
  fs.rmSync(mediaDir, { recursive: true, force: true });
  fs.rmSync(planDir, { recursive: true, force: true });

  // Admin apre l'archivio: defaultMode DEVE essere 'create' (mai admin!)
  const { Readable } = await import('node:stream');
  const rec = await receiveProfile(adminId, Readable.from(archiveBytes), archiveBytes.length, ac.signal);
  const preview = await openProfile(adminId, rec.code, '', ac.signal);
  assert.equal(preview.matchedUserId, null);
  assert.equal(preview.defaultMode, 'create');
  assert.equal(preview.originalUser.username, 'anna.agent');

  // Admin conferma creando l'utente originale
  const res = await confirmProfileRestore(adminId, rec.code, {
    mode: 'create',
    newUsername: 'anna.agent',
    newPassword: 'NuovaPassword123',
    strategy: 'merge'
  }, () => {});

  assert.equal(res.createdUser, true);
  assert.notEqual(res.targetUserId, adminId);

  // Tutti i dati appartengono al nuovo utente Anna, NON ad admin!
  const adminClients = Number((sqlite.prepare('SELECT COUNT(*) as n FROM clients WHERE assigned_agent_id = ?').get(adminId) as { n: number }).n);
  const annaClients = Number((sqlite.prepare('SELECT COUNT(*) as n FROM clients WHERE assigned_agent_id = ?').get(res.targetUserId) as { n: number }).n);
  assert.equal(adminClients, 0);
  assert.equal(annaClients, 1);

  // File ripristinati nell'alberatura canonica pulita
  const restoredMedia = sqlite.prepare('SELECT stored_path FROM media_files').get() as { stored_path: string };
  assert.ok(fs.existsSync(path.join(UPLOADS_DIR, ...restoredMedia.stored_path.split('/'))));
  assert.equal(restoredMedia.stored_path.startsWith('importati_'), false);

  const restoredPlan = sqlite.prepare('SELECT pdf_path FROM commission_plans WHERE user_id = ?').get(res.targetUserId) as { pdf_path: string };
  assert.ok(restoredPlan.pdf_path.startsWith(`evergreen/${res.targetUserId}/provvigioni/`));
  assert.ok(fs.existsSync(path.join(PORTAL_FILES_DIR, ...restoredPlan.pdf_path.split('/'))));
});
