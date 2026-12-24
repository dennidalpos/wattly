import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { localDay } from '../../shared/src/local-day.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_scope_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const S = await import('../src/services/clients/data-scope.js');
const { COMMISSION_ROWS, commissionFilter, commissionSummary, portalTotals } = await import('../src/services/contracts/commissions.js');
const { toHandle } = await import('../src/routes/dashboard.js');

const ids: Record<string, number> = {};
const NOW = '2026-12-01T00:00:00.000Z';
/** Riga con i soli campi indicati: quelli obbligatori mancanti prendono un valore neutro. */
function add(table: string, row: Record<string, string | number | null>): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? NOW : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}

before(async () => {
  const { initDatabase } = await import('../src/db/init.js');
  await initDatabase();
  sqlite.exec('PRAGMA foreign_keys = OFF');
  ids.anna = add('users', { full_name: 'Anna', username: 'anna-prova' });
  ids.bruno = add('users', { full_name: 'Bruno', username: 'bruno-prova' });
  for (const s of ['alfa', 'beta', 'gamma']) ids[s] = add('suppliers', { slug: s, name: s.toUpperCase(), rules_json: '{}' });
  ids.portal = add('portals', { slug: 'uno', name: 'Portale Uno', adapter: 'filament-report' });
  ids.loose = add('portals', { slug: 'due', name: 'Portale Due', adapter: 'filament-report' });
  ids.agency = add('agencies', { name: 'Agenzia Uno', portal_id: ids.portal });
  ids.noPortal = add('agencies', { name: 'Agenzia Due', portal_id: null });
  sqlite.prepare('INSERT INTO agency_suppliers (agency_id, supplier_id) VALUES (?, ?)').run(ids.agency, ids.alfa);
  const mandate = (user: number, agency: number | null, supplier: number | null) => add('agent_mandates', { user_id: user, kind: agency ? 'AGENZIA' : 'DIRETTO', agency_id: agency, supplier_id: supplier, status: 'ATTIVO' });
  const viaAgency = mandate(ids.anna, ids.agency, null);
  const viaSecond = mandate(ids.bruno, ids.noPortal, null);
  const direct = mandate(ids.anna, null, ids.beta);
  const client = add('clients', { display_name: 'Cliente', client_type: 'PRIVATE', assigned_agent_id: ids.anna });
  const contract = (user: number, m: number | null, paid: number) => add('contracts', { client_id: client, assigned_agent_id: user, mandate_id: m, supplier_name: 'ALFA', commodity: 'LUCE', status: 'PAGATO', commission_paid: paid });
  contract(ids.anna, viaAgency, 1);
  const linked = contract(ids.anna, direct, 2);
  contract(ids.bruno, viaSecond, 4);
  const loose = contract(ids.anna, null, 8);
  const row = (user: number, portal: number, c: number | null, amount: number) => add('portal_contracts', { user_id: user, portal_id: portal, contract_id: c, stato: 'Pagato', tipologia: 'Luce', gestore: 'ALFA', provvigione: amount });
  row(ids.anna, ids.portal, null, 16);
  row(ids.anna, ids.portal, linked, 32); // riga collegata a una pratica con mandato diretto: segue la pratica
  row(ids.bruno, ids.loose, null, 64);
  row(ids.anna, ids.portal, loose, 128); // pratica senza mandato: vale l'agenzia del portale
  const doc = (slug: string | null, portal: number | null) => add('modulistica_items', { supplier_slug: slug, supplier_label: slug || 'Generale', portal_id: portal, file_name: `${slug}-${portal}`, category: 'CTE', folder_path: '' });
  doc('alfa', ids.portal); doc('alfa', null); doc('beta', null); doc('gamma', null); doc(null, null);
});
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const user = (id: number, all: boolean) => ({ id, role: all ? 'admin' : 'agent', permissions: all ? ['clients.all'] : [] }) as never;
const count = (sql: string) => Number((sqlite.prepare(sql).get() as { n: number }).n);

test('voci: una per provenienza, con i soli dati dell\'agente', () => {
  assert.deepEqual(S.scopeChoices(user(1, true)).map((c) => c.key), [`a:${ids.noPortal}`, `a:${ids.agency}`, `d:${ids.beta}`, `p:${ids.loose}`, 'none']);
  assert.deepEqual(S.scopeChoices(user(ids.bruno, false)).map((c) => c.name), ['Agenzia Due', 'Portale Due']);
  assert.equal(S.scopeChoices(user(ids.anna, false))[0].portal, 'Portale Uno');
});

test('la somma delle voci è uguale a "Tutti": pratiche, righe di portale, provvigioni', () => {
  const keys = S.scopeChoices(user(1, true)).map((c) => c.key);
  const sum = (f: (k: string) => number) => keys.reduce((n, k) => n + f(k), 0);
  assert.equal(sum((k) => count(`SELECT COUNT(*) n FROM contracts c WHERE 1=1${S.contractFilter(k)}`)), 4);
  assert.equal(sum((k) => count(`SELECT COUNT(*) n FROM portal_contracts pc WHERE 1=1${S.portalRowFilter(k)}`)), 4);
  assert.equal(sum((k) => commissionSummary(null, k).paid), commissionSummary(null).paid);
  assert.equal(sum((k) => portalTotals(null, k).reduce((n, t) => n + t.importo, 0)), 240);
  assert.equal(commissionSummary(null, `d:${ids.beta}`).paid, 34 - 2, 'la pratica già tra le righe del portale non si conta due volte');
  assert.equal(count(`${COMMISSION_ROWS} SELECT COUNT(*) n FROM righe WHERE user_id = ${ids.bruno}${commissionFilter(`a:${ids.agency}`)}`), 0, 'la scelta si aggiunge ai permessi');
});

test('pratiche KO da gestire: la somma delle voci è uguale a "Tutti"', () => {
  const ko = (id: number, all: boolean, k: string | null) => toHandle(user(id, all), k).ko as unknown as Array<{ source: string; contractId: number | null }>;
  const today = localDay();
  const client = Number(sqlite.prepare('SELECT id FROM clients LIMIT 1').get()!.id);
  const contract = (m: number | null) => add('contracts', { client_id: client, assigned_agent_id: ids.anna, mandate_id: m, supplier_name: 'ALFA', commodity: 'LUCE', status: 'KO' });
  const linked = contract(null), own = contract(null);
  const row = add('portal_contracts', { user_id: ids.anna, portal_id: ids.portal, contract_id: linked, stato: 'KO', tipologia: 'Luce', gestore: 'ALFA', data_contratto: today });
  for (const [id, all] of [[1, true], [ids.anna, false]] as Array<[number, boolean]>) {
    const keys = S.scopeChoices(user(id, all)).map((c) => c.key);
    assert.equal(ko(id, all, null).length, 2);
    assert.equal(keys.reduce((n, k) => n + ko(id, all, k).length, 0), 2);
    assert.deepEqual(ko(id, all, 'none').map((k) => k.contractId), [own], 'quella già nella riga del portale non si ripete');
    assert.deepEqual(ko(id, all, `a:${ids.agency}`).map((k) => [k.source, k.contractId]), [['portale', linked]]);
  }
  assert.equal(ko(ids.bruno, false, null).length, 0, 'ogni agente vede le sue');
  sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(row);
  sqlite.prepare('DELETE FROM contracts WHERE id IN (?, ?)').run(linked, own);
});

test('moduli: quelli del portale scelto e quelli a mano dei suoi fornitori', () => {
  const files = (k: string) => (sqlite.prepare(`SELECT file_name f FROM modulistica_items WHERE 1=1${S.documentFilter(k)} ORDER BY id`).all() as Array<{ f: string }>).map((r) => r.f);
  assert.deepEqual(files(`a:${ids.agency}`), [`alfa-${ids.portal}`, 'alfa-null']);
  assert.deepEqual(files(`d:${ids.beta}`), ['beta-null']);
  assert.deepEqual(files(`p:${ids.loose}`), []);
  assert.deepEqual(files('none'), ['gamma-null', 'null-null']);
});

test('scelta non valida rifiutata: non arriva mai all\'SQL', () => {
  assert.equal(S.parseScope(undefined), null);
  assert.equal(S.parseScope('all'), null);
  assert.equal(S.parseScope('a:12'), 'a:12');
  for (const bad of ["a:1' OR 1=1", 'a:', 'x:1', 'a:0', 'none;']) assert.throws(() => S.parseScope(bad), /non valida/);
});
