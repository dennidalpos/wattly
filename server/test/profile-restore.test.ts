// Profilo di un utente (.wattly-profilo): che cosa torna, che cosa non deve mescolarsi, ripetizioni, errori a metà e file scritti da altri.
// Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, beforeEach, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_profilo_'));
const dir = path.join(root, 'data');
process.env.APP_DATA_DIR = dir;
const { PORTAL_FILES_DIR, sqlite, UPLOADS_DIR } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { decryptSecret, encryptSecret } = await import('../src/services/system/secrets.js');
const { exportProfile } = await import('../src/services/system/profile-file.js');
const { confirmProfileRestore, openProfile, receiveProfile } = await import('../src/services/system/profile-restore.js');
const { writeModuleFile } = await import('../src/services/modules/module-file.js');
const { contractIssues, issueKey, issueKeyParts, supplyIssues } = await import('../../shared/src/issues.js');
const { ZipReader } = await import('../src/services/modules/zip-reader.js');

type Value = string | number | null;
type Choices = Parameters<typeof confirmProfileRestore>[2];
type Json = Record<string, any>;
const DAY = '2026-01-10T08:00:00.000Z';
const signal = new AbortController().signal;
const rows = (sql: string, ...p: Value[]) => sqlite.prepare(sql).all(...p) as Json[];
const one = (sql: string, ...p: Value[]) => Object.values(rows(sql, ...p)[0] ?? { x: undefined })[0];
function add(table: string, values: Record<string, Value>): number {
  const cols = rows(`PRAGMA table_info(${table})`).filter((c) => c.name in values || (c.notnull && c.dflt_value === null && !c.pk));
  return Number(sqlite.prepare(`INSERT INTO ${table} (${cols.map((c) => c.name).join()}) VALUES (${cols.map(() => '?').join()})`)
    .run(...cols.map((c): Value => (c.name in values ? values[c.name] : c.name.endsWith('_at') ? DAY : /INT|REAL/.test(c.type) ? 1 : 'prova'))).lastInsertRowid);
}
const put = (base: string, rel: string, content: string) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), content); };
/** Tutti i file sotto `uploads` e `portale`, con il loro contenuto. */
const disk = () => [UPLOADS_DIR, PORTAL_FILES_DIR].flatMap((base) => (fs.existsSync(base) ? fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => [path.relative(base, path.join(e.parentPath, e.name)).replaceAll(path.sep, '/'), fs.readFileSync(path.join(e.parentPath, e.name), 'utf8')]) : [])).sort((a, b) => a[0].localeCompare(b[0]));

let admin = 0;
let anna = 0;
let bruno = 0;
let alfa = 0;
let uno = 0;
const user = (username: string, name: string, role = 'agent') => add('users', { username, email: `${username}@example.com`, full_name: name, role: role === 'admin' ? 'admin' : 'agent', role_id: Number(one('SELECT id FROM roles WHERE slug = ?', role)), own_clients: 1, active: 1, notes: `nota su ${name}` });
const portal = (slug: string, adapter = 'tipo-uno') => add('portals', { slug, name: slug, adapter, base_url: `https://${slug}.example.com`, config_json: '{}', active: 1 });
const count = (id = anna) => ({
  clients: one('SELECT COUNT(*) FROM clients WHERE assigned_agent_id = ?', id), supplies: one('SELECT COUNT(*) FROM supply_points s JOIN clients c ON c.id = s.client_id WHERE c.assigned_agent_id = ?', id),
  contracts: one('SELECT COUNT(*) FROM contracts WHERE assigned_agent_id = ?', id), mandates: one('SELECT COUNT(*) FROM agent_mandates WHERE user_id = ?', id),
  mandatePlans: one('SELECT COUNT(*) FROM mandate_plans p JOIN agent_mandates m ON m.id = p.mandate_id WHERE m.user_id = ?', id), documents: one('SELECT COUNT(*) FROM record_files f JOIN agent_mandates m ON m.id = f.mandate_id WHERE m.user_id = ?', id),
  media: one('SELECT COUNT(*) FROM media_files f JOIN clients c ON c.id = f.client_id WHERE c.assigned_agent_id = ?', id), events: one('SELECT COUNT(*) FROM timeline_events e JOIN clients c ON c.id = e.client_id WHERE c.assigned_agent_id = ?', id),
  lines: one('SELECT COUNT(*) FROM portal_contracts WHERE user_id = ?', id), plans: one('SELECT COUNT(*) FROM commission_plans WHERE user_id = ?', id)
});
const FULL = { clients: 4, supplies: 2, contracts: 3, mandates: 2, mandatePlans: 1, documents: 1, media: 1, events: 1, lines: 2, plans: 2 };

/** Un'agente con tutto: due mandati dello stesso fornitore, due clienti con lo stesso codice fiscale, dati senza codici, righe e piani del portale. */
function fill(owner: number): void {
  const old = add('agent_mandates', { user_id: owner, kind: 'DIRETTO', supplier_id: alfa, agency_id: null, start_date: '2020-01-01', end_date: '2023-01-01', status: 'CESSATO', agent_code: 'V1' });
  const now = add('agent_mandates', { user_id: owner, kind: 'DIRETTO', supplier_id: alfa, agency_id: null, start_date: '2024-01-01', status: 'ATTIVO', agent_code: 'V2' });
  add('mandate_plans', { mandate_id: now, supplier_id: alfa, client_type: null, commodity: 'LUCE', offer_name: 'Casa', amount: 50, level: null, valid_from: null });
  put(UPLOADS_DIR, `mandati/${old}/lettera.pdf`, 'lettera');
  add('record_files', { mandate_id: old, agency_id: null, supplier_id: null, original_name: 'lettera.pdf', stored_path: `mandati/${old}/lettera.pdf`, size_bytes: 7, uploaded_by_user_id: owner, expiry_date: null });
  const client = (name: string, more: Record<string, Value> = {}) => add('clients', { assigned_agent_id: owner, client_type: 'PRIVATE', display_name: name, ...more });
  const contract = (clientId: number, supplier: string, more: Record<string, Value> = {}) => add('contracts', { client_id: clientId, assigned_agent_id: owner, supplier_id: alfa, supplier_name: supplier, commodity: 'LUCE', supply_point_id: null, mandate_id: now, status: 'ATTIVO', ...more });
  const rossi = client('ROSSI ANNA', { codice_fiscale: 'RSSNNA80A41H501X' });
  client('ROSSI ANNA MARIA', { codice_fiscale: 'RSSNNA80A41H501X' });
  const supply = add('supply_points', { client_id: rossi, commodity: 'LUCE', code: 'IT001E00000001' });
  const k1 = contract(rossi, 'DI ROSSI', { crm_contract_code: 'R1', supply_point_id: supply, expiry_date: '2025-01-01' });
  put(UPLOADS_DIR, `${rossi}/pda.pdf`, 'pda di Rossi');
  add('media_files', { client_id: rossi, contract_id: k1, supply_point_id: null, original_name: 'pda.pdf', stored_path: `${rossi}/pda.pdf`, size_bytes: 12, uploaded_by_user_id: owner, issue_date: null, expiry_date: null });
  add('timeline_events', { client_id: rossi, contract_id: k1, supply_point_id: null, event_date: '2026-01-01', title: 'Firma', created_by_user_id: owner });
  // Senza codice fiscale, senza POD, senza codice pratica: niente per riconoscerli se non quando sono stati creati
  const verdi = client('VERDI DA COMPLETARE');
  add('supply_points', { client_id: verdi, commodity: 'GAS', code: null });
  const k2 = contract(verdi, 'DI VERDI', { expiry_date: '2025-02-02' });
  const neri = client('NERI SRL', { client_type: 'BUSINESS', partita_iva: '00000000000' });
  contract(neri, 'Di Neri');
  add('accepted_issues', { client_id: verdi, issue_key: `praticaScaduta:${k2}:2025-02-02`, user_id: owner });
  const line = (key: string, clientId: number, contractId: number | null, check: number | null = null) => add('portal_contracts', { portal_id: uno, user_id: owner, line_key: key, client_id: clientId, contract_id: contractId, check_contract_id: check });
  line('riga-rossi', rossi, k1);
  line('riga-verdi', verdi, null, k2);
  put(PORTAL_FILES_DIR, `uno/${owner}/provvigioni/piano.pdf`, 'piano');
  for (const offer of ['Casa', 'Ufficio']) add('commission_plans', { portal_id: uno, user_id: owner, gestore: 'Alfa', offerta: offer, importo: 10, pdf_path: `uno/${owner}/provvigioni/piano.pdf` });
  add('portal_accounts', { portal_id: uno, user_id: owner, username: 'codice-anna', secret_enc: encryptSecret('segreta'), auto_sync: 1, portal_display_name: null, last_error: null });
  add('user_preferences', { user_id: owner, pref_key: 'colonne', value_json: '["a"]' });
}
function clear(): void {
  for (const t of ['earnings_entries', 'agencies', 'accepted_issues', 'portal_contracts', 'portal_accounts', 'commission_plans', 'clients', 'record_files', 'agent_mandates', 'user_preferences', 'portals']) sqlite.exec(`DELETE FROM ${t}`);
  sqlite.prepare('DELETE FROM users WHERE id <> ?').run(admin);
  for (const base of [UPLOADS_DIR, PORTAL_FILES_DIR]) for (const f of fs.existsSync(base) ? fs.readdirSync(base) : []) fs.rmSync(path.join(base, f), { recursive: true, force: true });
}

before(async () => {
  await initDatabase();
  saveSettings({ backupDir: path.join(root, 'copie'), backupKeep: 2 });
  admin = Number(one('SELECT id FROM users'));
  alfa = add('suppliers', { slug: 'alfa', name: 'Alfa', rules_json: '{}', module_id: null });
});
after(() => { sqlite.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
beforeEach(() => {
  clear();
  anna = user('anna', 'Anna Prova');
  bruno = user('bruno', 'Bruno Prova');
  uno = portal('uno');
  fill(anna);
});

async function exported(id: number, opts: Partial<Parameters<typeof exportProfile>[1]> = {}): Promise<Buffer> {
  const out = await exportProfile(id, { includePortalPassword: false, filePassword: '', adminView: true, ...opts }, signal);
  try { return fs.readFileSync(out.path); } finally { await out.remove(); }
}
async function open(file: Buffer, password = '') {
  const { code } = await receiveProfile(admin, Readable.from([file]), file.length, signal);
  return openProfile(admin, code, password, signal);
}
async function restore(file: Buffer, choices: Partial<Choices> = {}, password = '') {
  const p = await open(file, password);
  return confirmProfileRestore(admin, p.code, { mode: 'existing', targetUserId: anna, strategy: 'merge', ...choices }, () => {});
}
const CREATE: Partial<Choices> = { mode: 'create', newUsername: 'nuova', newPassword: 'Provvisoria-1' };
/** Lo stesso file, con i dati cambiati da `change`: impronte ed elenco tornano, come in un file scritto apposta. */
async function forged(file: Buffer, change: (p: Json) => void): Promise<Buffer> {
  const [from, to] = ['da.zip', `a-${Math.random()}.zip`].map((n) => path.join(root, n));
  fs.writeFileSync(from, file);
  const zip = await ZipReader.open(from);
  try {
    const data = JSON.parse((await zip.buffer(zip.entries.get('profile.json')!, 1e8)).toString('utf8'));
    change(data);
    await writeModuleFile(to, '', { wattly: '1.0.0', module: { id: 'x', name: 'x', version: '1.0.0' } }, signal, async (w) => {
      await w.text('profile.json', JSON.stringify(data));
      for (const e of zip.entries.values()) if (e.name.startsWith('file/')) { const f = path.join(root, 'pezzo'); fs.writeFileSync(f, await zip.buffer(e, 1e8)); await w.file(e.name, f, e.name); }
      return {};
    });
  } finally { await zip.close(); }
  return fs.readFileSync(to);
}
/** Di chi è la pratica a cui porta ogni riga del portale, e l'avviso accettato. */
const links = (id: number) => ({
  lines: rows('SELECT pc.line_key AS l, k.supplier_name AS linked, h.supplier_name AS checked, c.display_name AS client FROM portal_contracts pc LEFT JOIN contracts k ON k.id = pc.contract_id LEFT JOIN contracts h ON h.id = pc.check_contract_id LEFT JOIN clients c ON c.id = pc.client_id WHERE pc.user_id = ? ORDER BY l', id).map((r) => Object.values(r)),
  accepted: rows("SELECT k.supplier_name AS s FROM accepted_issues a JOIN clients c ON c.id = a.client_id JOIN contracts k ON a.issue_key = 'praticaScaduta:' || k.id || ':' || k.expiry_date AND k.client_id = c.id WHERE c.assigned_agent_id = ?", id).map((r) => r.s)
});
const LINKS = { lines: [['riga-rossi', 'DI ROSSI', null, 'ROSSI ANNA'], ['riga-verdi', null, 'DI VERDI', 'VERDI DA COMPLETARE']], accepted: ['DI VERDI'] };

test('su un utente nuovo torna tutto, e ogni riga ritrova la pratica del suo cliente', async () => {
  const file = await exported(anna);
  // Un altro PC: altri id, altre schede
  clear();
  uno = portal('uno');
  bruno = user('bruno', 'Bruno Prova');
  add('clients', { assigned_agent_id: bruno, client_type: 'PRIVATE', display_name: 'DI BRUNO' });
  const r = await restore(file, CREATE);
  assert.equal(r.createdUser, true);
  assert.deepEqual(count(r.targetUserId), FULL);
  assert.deepEqual(links(r.targetUserId), LINKS);
  assert.equal(count(bruno).clients, 1);
  assert.deepEqual(disk().map(([, content]) => content).sort(), ['lettera', 'pda di Rossi', 'piano'], 'ogni file una volta');
  for (const [p, base] of [['SELECT stored_path FROM media_files', UPLOADS_DIR], ['SELECT stored_path FROM record_files', UPLOADS_DIR], ['SELECT pdf_path FROM commission_plans', PORTAL_FILES_DIR]]) {
    for (const x of rows(p)) assert.ok(fs.existsSync(path.join(base, String(Object.values(x)[0]))));
  }
});

test('le etichette dei clienti tornano con il profilo', async () => {
  sqlite.prepare("UPDATE clients SET tags = 'CASA, PERÒ' WHERE assigned_agent_id = ?").run(anna);
  const file = await exported(anna);
  clear();
  anna = user('anna', 'Anna Prova');
  await restore(file);
  assert.ok(Number(count().clients) > 0);
  assert.equal(one("SELECT COUNT(*) FROM clients WHERE assigned_agent_id = ? AND tags = 'CASA, PERÒ'", anna), count().clients);
});

test('unire due volte lo stesso profilo non fa doppioni e non cambia ciò che c\'è', async () => {
  const file = await exported(anna);
  sqlite.exec("UPDATE mandate_plans SET amount = 70; UPDATE portal_accounts SET username = 'codice-nuovo'; UPDATE user_preferences SET value_json = '[\"b\"]'; UPDATE commission_plans SET importo = 20, offerta = offerta || ' 2026'");
  const files = disk();
  for (let i = 0; i < 2; i++) {
    const r = await restore(file);
    assert.deepEqual(Object.values(r.restored).filter(Boolean), []);
    assert.deepEqual([count(), links(anna), disk()], [FULL, LINKS, files]);
  }
  assert.deepEqual([one('SELECT amount FROM mandate_plans'), one('SELECT username FROM portal_accounts'), one('SELECT value_json FROM user_preferences'), one('SELECT SUM(importo) FROM commission_plans')], [70, 'codice-nuovo', '["b"]', 40]);
});

test('unire rimette ciò che manca, anche dentro un cliente e un mandato che ci sono', async () => {
  const file = await exported(anna);
  sqlite.exec("DELETE FROM record_files; DELETE FROM timeline_events; DELETE FROM media_files; DELETE FROM contracts WHERE supplier_name = 'DI VERDI'; DELETE FROM agent_mandates WHERE status = 'CESSATO'; DELETE FROM clients WHERE display_name = 'ROSSI ANNA MARIA'; DELETE FROM portal_contracts; DELETE FROM accepted_issues");
  await restore(file);
  assert.deepEqual([count(), links(anna)], [FULL, LINKS]);
  assert.deepEqual(rows('SELECT status FROM agent_mandates ORDER BY status').map((r) => r.status), ['ATTIVO', 'CESSATO']);
});

test('sostituire: via i dati e i file di prima di quella persona, quelli degli altri restano', async () => {
  const file = await exported(anna);
  put(UPLOADS_DIR, '999/di-bruno.pdf', 'di Bruno');
  const other = add('clients', { assigned_agent_id: bruno, client_type: 'PRIVATE', display_name: 'DI BRUNO' });
  add('media_files', { client_id: other, contract_id: null, supply_point_id: null, original_name: 'di-bruno.pdf', stored_path: '999/di-bruno.pdf', uploaded_by_user_id: bruno });
  add('clients', { assigned_agent_id: anna, client_type: 'PRIVATE', display_name: 'NON NEL FILE' });
  await restore(file, { strategy: 'replace' });
  assert.deepEqual([count(), links(anna), count(bruno).clients, count(bruno).media], [FULL, LINKS, 1, 1]);
  const here = disk().filter(([p]) => !p.startsWith('_eliminati/')).map(([, content]) => content).sort();
  assert.deepEqual(here, ['di Bruno', 'lettera', 'pda di Rossi', 'piano'], 'nessun file di prima resta tra quelli in uso');
});

test('un errore a metà: database e file come prima', async () => {
  const file = await forged(await exported(anna), (p) => { delete p.commissionPlans[1].data.synced_at; });
  sqlite.exec('DELETE FROM media_files; DELETE FROM record_files; DELETE FROM commission_plans');
  const [files, had] = [disk(), count()];
  await assert.rejects(restore(file), (e: Error & { status?: number }) => e.status === 400);
  assert.deepEqual([disk(), count()], [files, had]);
  await assert.rejects(restore(file, { strategy: 'replace' }), (e: Error & { status?: number }) => e.status === 400);
  assert.deepEqual([disk(), count()], [files, had]);
});

test('un file non dà permessi: mai un Amministratore nuovo, e il profilo di un agente non si propone per un Amministratore', async () => {
  const file = await forged(await exported(anna), (p) => { p.user.roleSlug = 'admin'; p.user.roleName = 'Agente'; });
  const r = await restore(file, CREATE);
  assert.deepEqual([one('SELECT role FROM users WHERE id = ?', r.targetUserId), one('SELECT r.slug FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?', r.targetUserId)], ['agent', 'agent']);
  assert.ok(r.warnings.some((w) => w.includes('ruolo')));
  const mine = String(one('SELECT username FROM users WHERE id = ?', admin));
  const p = await open(await forged(await exported(anna), (x) => { x.user.username = mine; x.user.email = null; x.user.full_name = 'Nessuno'; }));
  assert.deepEqual([p.matchedUserId, p.defaultMode], [null, 'create']);
});

test('file scritti da altri: riferimenti e colonne che non sono dati non passano, forme sbagliate si rifiutano', async () => {
  const good = await exported(anna);
  const other = add('clients', { assigned_agent_id: bruno, client_type: 'PRIVATE', display_name: 'DI BRUNO' });
  const theirs = add('contracts', { client_id: other, assigned_agent_id: bruno, supplier_id: null, supply_point_id: null, mandate_id: null, commodity: 'LUCE' });
  const r = await restore(await forged(good, (p) => {
    p.clients[0].data.id = 7777;
    p.clients[0].data.assigned_agent_id = bruno;
    p.clients[0].data['display_name) VALUES (1); --'] = 'x';
    p.portalContracts[0].data.check_contract_id = theirs;
    p.commissionPlans[0].data.pdf_path = '../wattly.db';
  }), CREATE);
  assert.deepEqual([count(r.targetUserId).clients, count(bruno).clients, one('SELECT COUNT(*) FROM clients WHERE id = 7777'), one('SELECT COUNT(*) FROM portal_contracts WHERE check_contract_id = ?', theirs), one("SELECT COUNT(*) FROM commission_plans WHERE pdf_path LIKE '..%'")], [4, 1, 0, 0, 0]);
  const wrong: Array<[string, (p: Json) => void]> = [
    ['manca un elenco', (p) => { delete p.clients[0].contracts; }], ['un oggetto al posto di un testo', (p) => { p.clients[0].data.display_name = { a: 1 }; }], ['preferenza che non si legge', (p) => { p.preferences[0].valueJson = '{'; }],
    ['file che non c\'è', (p) => { p.clients[0].media[0].file = 'file/000099'; }], ['percorso', (p) => { p.clients[0].media[0].file = '../../wattly.db'; }], ['senza utente', (p) => { delete p.user; }], ['versione più nuova', (p) => { p.dbVersion = 9999; }]
  ];
  for (const [what, change] of wrong) await assert.rejects(open(await forged(good, change)), (e: Error & { status?: number }) => e.status === 400, what);
});

test('due portali dello stesso tipo: righe, piani e accessi non finiscono su quello sbagliato', async () => {
  const file = await exported(anna);
  clear();
  portal('due');
  portal('tre');
  const r = await restore(file, CREATE);
  assert.deepEqual([count(r.targetUserId).lines, count(r.targetUserId).plans, one('SELECT COUNT(*) FROM portal_accounts')], [0, 0, 0]);
  assert.equal(r.warnings.filter((w) => w.startsWith('Portale')).length, 1);
});

test('password: del file sbagliata si riprova, dei portali solo sullo stesso sito; le note dell\'Amministratore non escono per un agente', async () => {
  const file = await exported(anna, { includePortalPassword: true, filePassword: 'Finestra-Verde-88 ', adminView: false });
  for (const secret of ['segreta', 'ROSSI', 'nota su']) assert.equal(file.includes(secret), false);
  const { code, locked } = await receiveProfile(admin, Readable.from([file]), file.length, signal);
  assert.equal(locked, true);
  await assert.rejects(openProfile(admin, code, 'Finestra-Verde-88', signal), (e: Error & { details?: Json }) => e.details?.field === 'filePassword');
  await openProfile(admin, code, 'Finestra-Verde-88 ', signal);
  await assert.rejects(confirmProfileRestore(anna, code, { mode: 'existing', targetUserId: anna, strategy: 'merge' }, () => {}), (e: Error & { status?: number }) => e.status === 410);
  const r = await confirmProfileRestore(admin, code, { ...CREATE, strategy: 'merge' } as Choices, () => {});
  const secretOf = (id: number) => decryptSecret(one('SELECT secret_enc FROM portal_accounts WHERE user_id = ?', id) as string | null);
  assert.deepEqual([secretOf(r.targetUserId), one('SELECT notes FROM users WHERE id = ?', r.targetUserId)], ['segreta', null]);
  sqlite.exec("UPDATE portals SET base_url = 'https://altro.example.com'");
  const r2 = await restore(file, { ...CREATE, newUsername: 'nuova2' }, 'Finestra-Verde-88 ');
  assert.equal(secretOf(r2.targetUserId), null);
});

test('un nome utente che è l\'email di un altro non si può usare', async () => {
  sqlite.prepare("UPDATE users SET email = 'nuova' WHERE id = ?").run(bruno);
  await assert.rejects(restore(await exported(anna), CREATE), (e: Error & { status?: number }) => e.status === 409);
});

test('avvisi accettati: dalla chiave si sa se parlano della fornitura o della pratica', () => {
  const found = [...supplyIssues({ id: 5, commodity: 'LUCE', code: 'x', cap: 'x', comune: 'Roma', provincia: 'MI' }, {}, false, () => ['RM']), ...supplyIssues({ id: 5, commodity: 'GAS', cap: '20121', provincia: 'RM', gasRemi: 'x', gasProfiloPrelievo: 'x' }, {}, false), ...supplyIssues({ id: 5 }, {}, false), ...contractIssues({ id: 5, status: 'ATTIVO', expiryDate: '2020-01-01', signedForm: false }, '2026-01-01')];
  assert.ok(found.length > 10);
  for (const i of found) assert.deepEqual(issueKeyParts(issueKey(i)), { code: i.code, ref: 5, detail: i.detail, area: i.area });
});

test('file di profilo di una versione precedente: senza dbVersion/ref, con colonne nuove mancanti e colonne vecchie rimosse', async () => {
  const current = await exported(anna);
  const older = await forged(current, (p) => {
    delete p.dbVersion;
    p.clients = p.clients.map((c: Json) => ({
      ...c,
      data: { ...Object.fromEntries(Object.entries(c.data).filter(([k]) => k !== 'notes')), old_removed_col: 'vecchio' },
      supplyPoints: c.supplyPoints.map((s: Json) => ({ ...s, data: { ...s.data, legacy_meter_note: 'vecchio' } })),
      contracts: c.contracts.map((k: Json) => ({ ...k, data: { ...Object.fromEntries(Object.entries(k.data).filter(([key]) => key !== 'notes')), legacy_flag: 1 } })),
      acceptedIssues: c.acceptedIssues.map((a: Json) => ({ issueKey: a.issueKey, acceptedAt: a.acceptedAt }))
    }));
    p.user = { ...p.user, legacy_user_col: 'obsoleto' };
  });
  clear();
  portal('uno');
  // 1) Creazione di un utente nuovo da archivio di versione precedente
  const created = await restore(older, CREATE);
  assert.equal(created.createdUser, true);
  assert.deepEqual(count(created.targetUserId), FULL);
  assert.deepEqual(links(created.targetUserId), {
    lines: [['riga-rossi', 'DI ROSSI', null, 'ROSSI ANNA'], ['riga-verdi', null, 'DI VERDI', 'VERDI DA COMPLETARE']],
    accepted: ['DI VERDI']
  });
  // 2) Merge ripetuto sullo stesso utente: nessun duplicato
  const merged = await restore(older, { mode: 'existing', targetUserId: created.targetUserId, strategy: 'merge' });
  assert.equal(merged.restored.clients, 0);
  assert.equal(merged.restored.contracts, 0);
  assert.equal(merged.restored.supplyPoints, 0);
  assert.deepEqual(count(created.targetUserId), FULL);
  // 3) Archivio con dbVersion precedente esplicita (es. v26) si apre e si ripristina
  const v26 = await forged(current, (p) => { p.dbVersion = 26; });
  const r26 = await restore(v26, { ...CREATE, newUsername: 'vecchia26' });
  assert.deepEqual(count(r26.targetUserId), FULL);
});

/** I richiami di Rossi, con il contatto e la pratica a cui portano. */
test('le pratiche tornano con il giorno in cui erano entrate nel loro stato; da un file di prima si riparte dalla firma o dalla creazione', async () => {
  sqlite.exec("UPDATE contracts SET status_changed_at = '2026-02-03'; UPDATE contracts SET sign_date = '2025-12-01' WHERE supplier_name = 'DI ROSSI'");
  const since = (id: number) => rows('SELECT supplier_name AS s, status_changed_at AS d FROM contracts WHERE assigned_agent_id = ? ORDER BY id', id).map((r) => r.d);
  const file = await exported(anna);
  assert.deepEqual(since((await restore(file, CREATE)).targetUserId), ['2026-02-03', '2026-02-03', '2026-02-03']);
  const old = await forged(file, (p) => { for (const c of p.clients) for (const k of c.contracts) delete k.data.status_changed_at; });
  assert.deepEqual(since((await restore(old, { ...CREATE, newUsername: 'vecchia' })).targetUserId), ['2025-12-01', '2026-01-10', '2026-01-10']);
  // Unire a ciò che c'è non sposta la data
  sqlite.prepare("UPDATE contracts SET status_changed_at = '2026-03-04' WHERE assigned_agent_id = ?").run(anna);
  await restore(file);
  assert.deepEqual(since(anna), ['2026-03-04', '2026-03-04', '2026-03-04']);
});

const callbacksOf = (id: number) => rows(`SELECT r.due_date AS due, r.done_at IS NULL AS open, k.supplier_name AS contract, e.outcome, e.event_type AS type FROM callbacks r JOIN clients c ON c.id = r.client_id
  LEFT JOIN contracts k ON k.id = r.contract_id LEFT JOIN timeline_events e ON e.id = r.event_id WHERE c.assigned_agent_id = ? ORDER BY r.due_date`, id).map((r) => Object.values(r));
/** Un contatto con esito e un richiamo aperto per Rossi, più uno già fatto. */
function withCallbacks(): number {
  const rossi = Number(one("SELECT id FROM clients WHERE display_name = 'ROSSI ANNA'"));
  const k1 = Number(one("SELECT id FROM contracts WHERE supplier_name = 'DI ROSSI'"));
  const contact = add('timeline_events', { client_id: rossi, contract_id: k1, supply_point_id: null, event_date: '2026-02-01', event_type: 'CONTATTO', title: 'Telefonata', outcome: 'INTERESSATO', created_by_user_id: anna, created_at: '2026-02-01T09:00:00.000Z' });
  add('callbacks', { client_id: rossi, contract_id: null, event_id: null, due_date: '2026-02-01', created_by: anna, created_at: '2026-01-20T09:00:00.000Z', done_at: '2026-02-01T09:00:00.000Z', done_by: anna });
  add('callbacks', { client_id: rossi, contract_id: k1, event_id: contact, due_date: '2026-03-01', created_by: anna, created_at: '2026-02-01T09:00:00.000Z' });
  return rossi;
}
const CALLBACKS = [['2026-02-01', 0, null, null, null], ['2026-03-01', 1, 'DI ROSSI', 'INTERESSATO', 'CONTATTO']];

test('esiti e richiami: su un utente nuovo ritrovano contatto e pratica, unire due volte non li ripete', async () => {
  withCallbacks();
  const file = await exported(anna);
  for (let i = 0; i < 2; i++) await restore(file);
  assert.deepEqual(callbacksOf(anna), CALLBACKS);
  // Fatto dopo l'esportazione: il file non lo riapre
  sqlite.exec("UPDATE callbacks SET done_at = '2026-03-01T10:00:00.000Z'");
  await restore(file);
  assert.deepEqual(callbacksOf(anna).map((r) => r[1]), [0, 0]);
  clear();
  uno = portal('uno');
  assert.deepEqual(callbacksOf((await restore(file, CREATE)).targetUserId), CALLBACKS);
});

test('compensi registrati: la proposta da cui vengono resta la stessa, con i numeri di questo archivio', async () => {
  const [old, now] = rows('SELECT id FROM agent_mandates WHERE user_id = ? ORDER BY id', anna).map((r) => Number(r.id));
  const agency = add('agencies', { name: 'Agenzia Prova', portal_id: null });
  const earning = (owner: number, mandate: number | null, key: string, amount: number) => add('earnings_entries', { user_id: owner, mandate_id: mandate, principal_name: 'Alfa', source_key: key, net_amount: amount, collection_date: null, doc_number: null });
  // Il mandato scritto sul compenso si può cambiare: la chiave parla sempre di quello della proposta
  earning(anna, now, `m:${old}:2026-01`, 10);
  earning(anna, null, `o:p:${uno}:2026-02`, 20);
  earning(anna, null, `o:a:${agency}:2026-03`, 30);
  earning(anna, null, 'o:diretto:2026-04', 40);
  const file = await exported(anna);
  const keys = (id: number) => rows('SELECT source_key AS k, net_amount AS n FROM earnings_entries WHERE user_id = ? ORDER BY n', id).map((r) => `${r.k} ${r.n}`);
  // Un altro archivio: il portale e l'agenzia hanno altri numeri, e quelli di prima sono di altri
  const other = async (content: Buffer, username: string) => {
    const made = await restore(content, { ...CREATE, newUsername: username });
    return { id: made.targetUserId, mandates: rows('SELECT id FROM agent_mandates WHERE user_id = ? ORDER BY id', made.targetUserId).map((r) => Number(r.id)) };
  };
  sqlite.prepare("UPDATE portals SET slug = 'altro' WHERE id = ?").run(uno);
  sqlite.prepare("UPDATE agencies SET name = 'Altra' WHERE id = ?").run(agency);
  const [portalHere, agencyHere] = [portal('uno'), add('agencies', { name: 'Agenzia Prova', portal_id: null })];
  const first = await other(file, 'nuova');
  assert.deepEqual(keys(first.id), [`m:${first.mandates[0]}:2026-01 10`, `o:p:${portalHere}:2026-02 20`, `o:a:${agencyHere}:2026-03 30`, 'o:diretto:2026-04 40']);
  assert.equal((await restore(file, { targetUserId: first.id })).restored.earningsEntries, 0);
  // Chi riceve ha già un compenso con una chiave uguale a quella del file, ma di un suo mandato: è un altro
  const mine = add('agent_mandates', { user_id: bruno, kind: 'DIRETTO', supplier_id: alfa, agency_id: null, start_date: '2019-01-01', status: 'ATTIVO', agent_code: 'B' });
  const clash = await forged(file, (p) => { p.earningsEntries = p.earningsEntries.slice(0, 1); p.earningsEntries[0].data.source_key = `m:${mine}:2026-01`; });
  earning(bruno, mine, `m:${mine}:2026-01`, 99);
  assert.equal((await restore(clash, { targetUserId: bruno })).restored.earningsEntries, 1);
  // File di una versione precedente: il mandato si prende dal compenso, del portale e dell'agenzia non si sa
  const before = await other(await forged(file, (p) => { for (const e of p.earningsEntries) delete e.source; }), 'vecchia');
  assert.deepEqual(keys(before.id), [`m:${before.mandates[1]}:2026-01 10`, 'null 20', 'null 30', 'o:diretto:2026-04 40']);
});

test('unire un cliente che ha già un richiamo aperto: resta quello, l\'altro si tiene come fatto', async () => {
  const rossi = withCallbacks();
  const file = await exported(anna);
  sqlite.exec('DELETE FROM callbacks');
  add('callbacks', { client_id: rossi, contract_id: null, event_id: null, due_date: '2026-04-01', created_by: anna, created_at: '2026-02-20T09:00:00.000Z' });
  await restore(file);
  assert.deepEqual(callbacksOf(anna).map((r) => r.slice(0, 2)), [['2026-02-01', 0], ['2026-03-01', 0], ['2026-04-01', 1]]);
});

test('richiami: un file di prima non ne ha, un esito sconosciuto non entra', async () => {
  withCallbacks();
  const file = await exported(anna);
  sqlite.exec('DELETE FROM callbacks; DELETE FROM timeline_events');
  await restore(await forged(file, (p) => { for (const c of p.clients) { delete c.callbacks; for (const e of c.timelineEvents) if (e.outcome) e.outcome = 'ALTRO'; } }));
  assert.deepEqual([callbacksOf(anna), one("SELECT outcome FROM timeline_events WHERE event_type = 'CONTATTO'")], [[], null]);
});
