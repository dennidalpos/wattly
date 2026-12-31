// Pratiche dal portale: solo portali con modulo acceso, agenzia abbinata e account collegato; colonna e filtri per agenzia e stato; totali provvigioni invariati.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';
import { localDay } from '../../shared/src/local-day.js';
import { readPortals } from './portal-module.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_portal_status_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { portalRouter } = await import('../src/routes/portal.js');
const { toHandle } = await import('../src/routes/dashboard.js');
const { commissionSummary, commissionsBySource, portalTotals, uncountedContracts } = await import('../src/services/contracts/commissions.js');

const ids: Record<string, number> = {};
const NOW = '2026-12-01T00:00:00.000Z';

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
  readPortals('filament-report');
  const adminRole = Number((sqlite.prepare("SELECT id FROM roles WHERE slug = 'admin'").get() as { id: number }).id);
  ids.admin = add('users', { full_name: 'Admin Prova', username: 'admin-stato', role_id: adminRole, must_change_password: 0, active: 1 });
  add('sessions', { token: crypto.createHash('sha256').update('tok-admin').digest('hex'), user_id: ids.admin, expires_at: '2999-01-01', created_at: NOW });

  ids.pAlfa = add('portals', { slug: 'alfa', name: 'Portale Alfa', adapter: 'filament-report' });
  ids.pBeta = add('portals', { slug: 'beta', name: 'Portale Beta', adapter: 'filament-report' });
  ids.pNoAgency = add('portals', { slug: 'no-agency', name: 'Portale Senza Agenzia', adapter: 'filament-report' });
  ids.pNoAccount = add('portals', { slug: 'no-account', name: 'Portale Senza Account', adapter: 'filament-report' });

  ids.agAlfa = add('agencies', { name: 'AGENZIA ALFA', portal_id: ids.pAlfa });
  ids.agBeta = add('agencies', { name: 'AGENZIA BETA', portal_id: ids.pBeta });
  ids.agNoAccount = add('agencies', { name: 'Agenzia Senza Account', portal_id: ids.pNoAccount });

  add('portal_accounts', { user_id: ids.admin, portal_id: ids.pAlfa, username: 'u-alfa', secret_enc: 'x' });
  add('portal_accounts', { user_id: ids.admin, portal_id: ids.pBeta, username: 'u-beta', secret_enc: 'x' });
  add('portal_accounts', { user_id: ids.admin, portal_id: ids.pNoAgency, username: 'u-no-agency', secret_enc: 'x' });

  const today = localDay();
  const row = (portal: number, key: string, stato: string, provvigione: number) =>
    add('portal_contracts', { user_id: ids.admin, portal_id: portal, line_key: key, contract_id: null, stato, tipologia: 'Luce', gestore: 'GESTORE PROVA', provvigione, data_contratto: today });

  row(ids.pAlfa, 'a1', 'Pagato', 100);
  row(ids.pAlfa, 'a2', 'KO Tecnico', 0);
  row(ids.pBeta, 'b1', 'In Lavorazione', 50);
  row(ids.pNoAgency, 'na1', 'Pagato', 200);
  row(ids.pNoAgency, 'na2', 'KO', 0);
  row(ids.pNoAccount, 'nac1', 'Da Fatturare', 75);
});

after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Pratiche dal portale: solo portali configurati, avviso notSetUp, filtri agenzia e stato, provvigioni invariate', async () => {
  const http = express().use('/portal', portalRouter).listen(0, '127.0.0.1');
  try {
    await new Promise((r) => { http.once('listening', r); });
    const get = async (q = '') => (await fetch(`http://127.0.0.1:${(http.address() as { port: number }).port}/portal/contracts${q}`, {
      headers: { Authorization: 'Bearer tok-admin' }
    })).json() as Promise<any>;

    const all = await get();
    assert.deepEqual(all.rows.map((r: any) => r.contractCode || r.stato).sort(), ['In Lavorazione', 'KO Tecnico', 'Pagato']);
    assert.deepEqual(all.rows.map((r: any) => r.agenzia).sort(), ['AGENZIA ALFA', 'AGENZIA ALFA', 'AGENZIA BETA']);
    assert.deepEqual(all.agencies, [{ id: ids.agAlfa, name: 'AGENZIA ALFA' }, { id: ids.agBeta, name: 'AGENZIA BETA' }]);
    assert.deepEqual(all.states, ['In Lavorazione', 'KO Tecnico', 'Pagato']);
    assert.deepEqual(all.notSetUp, [
      { portal: 'Portale Senza Account', agency: 1, account: 0, rows: 1 },
      { portal: 'Portale Senza Agenzia', agency: 0, account: 1, rows: 2 }
    ]);

    const byAlfa = await get(`?agency=${ids.agAlfa}`);
    assert.equal(byAlfa.rows.length, 2);
    assert.deepEqual(byAlfa.states, ['KO Tecnico', 'Pagato']);
    assert.ok(byAlfa.rows.every((r: any) => r.agenzia === 'AGENZIA ALFA'));

    const byState = await get(`?agency=${ids.agAlfa}&state=${encodeURIComponent('KO Tecnico')}`);
    assert.equal(byState.rows.length, 1);
    assert.equal(byState.rows[0].stato, 'KO Tecnico');

    // Anche Oggi lascia fuori le righe KO di portali non configurati
    const today = toHandle({ id: ids.admin, role: 'admin', permissions: ['clients.all'] } as never, null);
    assert.equal(today.ko.filter((k: any) => k.source === 'portale').length, 1);

    // Le provvigioni comprendono ancora tutte le righe dei portali non configurati
    const totals = portalTotals(null);
    assert.equal(totals.reduce((s, t) => s + t.importo, 0), 425);
    const sum = commissionSummary(null);
    assert.deepEqual([sum.paid, sum.expected], [300, 125]);
  } finally {
    http.close();
  }
});

// Le righe comprendono le KO, che non portano importi
test('Provvigioni per origine: ogni portale a parte, e fuori dai totali le pratiche a mano che il portale non ha ancora', () => {
  assert.deepEqual(commissionsBySource(null).map((r) => [r.portal, r.rows, r.paid, r.toInvoice, r.inProgress]), [
    ['Portale Alfa', 2, 100, 0, 0],
    ['Portale Beta', 1, 0, 0, 50],
    ['Portale Senza Account', 1, 0, 75, 0],
    ['Portale Senza Agenzia', 2, 200, 0, 0]
  ]);
  assert.deepEqual(uncountedContracts(null), []);
  const client = add('clients', { display_name: 'CLIENTE PROVA', assigned_agent_id: ids.admin });
  const mandate = add('agent_mandates', { user_id: ids.admin, agency_id: ids.agAlfa });
  const contract = (row: Record<string, string | number | null>) => add('contracts', { client_id: client, assigned_agent_id: ids.admin, supplier_name: 'Fornitore Prova', ...row });
  const waiting = contract({ mandate_id: mandate, status: 'ATTIVO', commission_expected: 40 });
  contract({ mandate_id: mandate, status: 'BOZZA', commission_expected: 30 });
  contract({ mandate_id: null, status: 'ATTIVO', commission_expected: 25 });
  assert.deepEqual(uncountedContracts(null).map((c) => [c.id, c.portal, c.amount]), [[waiting, 'Portale Alfa', 40]]);
  // La pratica senza mandato conta tra quelle inserite in Wattly, l'altra no
  const own = commissionsBySource(null).filter((r) => !r.fromPortal);
  assert.equal(own.reduce((sum, r) => sum + r.toInvoice + r.inProgress, 0), 25);
});
