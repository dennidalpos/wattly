import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_val_v33_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { LATEST_VERSION } = await import('../src/db/versions.js');
const { checkClientIdentity, normalizeClientFields } = await import('../src/services/clients/client-identity.js');
const { clientIssues } = await import('../../shared/src/issues.js');
const { distributorsForCommodity, isKnownDistributor } = await import('../../shared/src/distributors.js');

let user: { id: number; username: string; fullName: string; role: 'admin'; roleId: number; permissions: string[]; active: boolean };

before(async () => {
  await initDatabase();
  const row = sqlite.prepare('SELECT id, username, full_name, role, role_id FROM users LIMIT 1').get() as Record<string, any>;
  user = { id: Number(row.id), username: row.username, fullName: row.full_name, role: 'admin', roleId: Number(row.role_id), permissions: ['*'], active: true };
});

after(() => {
  sqlite.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('schema v33 contiene tutti i nuovi campi clients, contracts e consenso_privacy DEFAULT 0', () => {
  assert.ok(LATEST_VERSION >= 33);
  const clientCols = sqlite.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string; dflt_value: string | null }>;
  const cNames = new Set(clientCols.map((c) => c.name));
  for (const col of [
    'cc_intestatario_relazione', 'cc_intestatario_via', 'cc_intestatario_civico', 'cc_intestatario_cap',
    'cc_intestatario_comune', 'cc_intestatario_prov', 'cc_intestatario_doc_tipo', 'cc_intestatario_doc_num',
    'cc_intestatario_doc_emesso_da', 'cc_intestatario_doc_scadenza'
  ]) assert.equal(cNames.has(col), true, `manca colonna clients.${col}`);

  const privCol = clientCols.find((c) => c.name === 'consenso_privacy');
  assert.equal(privCol?.dflt_value, '0');

  const ctCols = new Set((sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name));
  for (const col of ['cte_modulistica_id', 'has_penalties', 'penalties_notes']) {
    assert.equal(ctCols.has(col), true, `manca colonna contracts.${col}`);
  }
});

test('validazione CF privato stretta a 16 caratteri e CAP estero EE ammesso', () => {
  // Un privato non accetta 11 cifre come codice fiscale personale
  assert.throws(
    () => checkClientIdentity(normalizeClientFields({ clientType: 'PRIVATE', codiceFiscale: '00000000000' }), { user }),
    /16 caratteri/
  );
  // CAP estero valido se prov = EE
  assert.doesNotThrow(() => checkClientIdentity(normalizeClientFields({
    clientType: 'PRIVATE',
    codiceFiscale: 'RSSMRA80A01F205X',
    residenzaCap: 'SW1A',
    residenzaProv: 'EE',
    ccIntestatarioTipo: 'DIVERSO',
    ccIntestatarioCap: '75001',
    ccIntestatarioProv: 'EE'
  }), { user }));
});

test('deduplicazione rileva cf_azienda già presente', () => {
  const now = '2026-12-30T12:00:00.000Z';
  sqlite.prepare(
    "INSERT INTO clients (assigned_agent_id, client_type, display_name, ragione_sociale, cf_azienda, created_at, updated_at) VALUES (?, 'CONDOMINIUM', 'COND. VERDI', 'COND. VERDI', '01234567897', ?, ?)"
  ).run(user.id, now, now);
  assert.throws(
    () => checkClientIdentity(normalizeClientFields({ clientType: 'CONDOMINIUM', cfAzienda: '01234567897' }), { user }),
    /già nella scheda/
  );
});

test('clientIssues distingue CF persona fisica da CF aziendale e ignora CAP estero EE', () => {
  const issues = clientIssues({
    id: 99,
    clientType: 'PRIVATE',
    codiceFiscale: '01234567897', // 11 cifre non valide per privato
    residenzaCap: '1010',
    residenzaProv: 'EE',
    cellulare: '3331234567'
  });
  assert.ok(issues.some((i) => i.code === 'cfErrato'), '11 cifre su privato devono essere segnalate');
  assert.ok(!issues.some((i) => i.code === 'capErrato'), 'CAP estero con EE non è errore');
});

test('elenco distributori italiani luce e gas disponibile e verificabile', () => {
  assert.ok(distributorsForCommodity('LUCE').includes('e-distribuzione'));
  assert.ok(distributorsForCommodity('GAS').includes('Italgas Reti'));
  assert.equal(isKnownDistributor('2i Rete Gas', 'GAS'), true);
  assert.equal(isKnownDistributor('Distributore Locale Personalizzato', 'GAS'), false);
});
