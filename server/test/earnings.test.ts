// Unit tests for #230: migration, collection_date fiscal year/quarter, proposals, statements diff (#226),
// ExcelJS workbook 4 sheets & exact totals, and backward-compatible profile schema.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_earnings_test_'));
process.env.APP_DATA_DIR = path.join(root, 'data');

const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { checkSchema, currentVersion } = await import('../src/db/versions.js');
const { payloadSchema } = await import('../src/services/system/profile-file.js');
const {
  buildEarningsWorkbook,
  createEarningsEntry,
  enasarcoThresholds,
  listEarnings,
  listStatementsComparison,
  quarterOfDate,
  upsertStatement
} = await import('../src/services/contracts/earnings.js');

const NOW = '2026-03-01T10:00:00.000Z';
let agentId = 0;
let mandateId = 0;
let supplierId = 0;
let clientId = 0;

before(async () => {
  await initDatabase();
  const roleId = (sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number }).id;
  agentId = Number(
    sqlite.prepare(
      `INSERT INTO users (username, email, password_hash, full_name, role, role_id, active, own_clients, agent_figure, vat_number, codice_fiscale, enasarco, created_at)
       VALUES ('mario.test', 'mario.test@example.com', 'hash', 'Mario Test', 'agent', ?, 1, 1, 'AGENTE', '12345678903', 'RSSMRA80A01F205X', 'EN-999', ?)`
    ).run(roleId, NOW).lastInsertRowid
  );
  supplierId = Number(
    sqlite.prepare(
      `INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, updated_at)
       VALUES ('alfa-energia', 'Alfa Energia', 'MANDATE_AVAILABLE', 1, 1, '{}', ?)`
    ).run(NOW).lastInsertRowid
  );
  mandateId = Number(
    sqlite.prepare(
      `INSERT INTO agent_mandates (user_id, kind, supplier_id, status, start_date, created_at, updated_at)
       VALUES (?, 'DIRETTO', ?, 'ATTIVO', '2026-01-01', ?, ?)`
    ).run(agentId, supplierId, NOW, NOW).lastInsertRowid
  );
  clientId = Number(
    sqlite.prepare(
      `INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at)
       VALUES (?, 'PRIVATE', 'CLIENTE PROVA UNO', ?, ?)`
    ).run(agentId, NOW, NOW).lastInsertRowid
  );
});

after(() => {
  sqlite.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('migration v31 creates earnings_entries and commission_statements aligned with schema.ts', () => {
  assert.ok(currentVersion() >= 31);
  const issues = checkSchema();
  assert.deepEqual(issues, []);
});

test('quarterOfDate resolves T1..T4 correctly', () => {
  assert.equal(quarterOfDate('2026-01-01'), 1);
  assert.equal(quarterOfDate('2026-03-31'), 1);
  assert.equal(quarterOfDate('2026-04-01'), 2);
  assert.equal(quarterOfDate('2026-07-15'), 3);
  assert.equal(quarterOfDate('2026-12-31'), 4);
  assert.equal(quarterOfDate(null), null);
});

test('collection_date decides fiscal year and quarter; null collection_date stays uncollected', () => {
  // Issued in Dec 2025, collected in Jan 2026 -> must be counted in 2026 T1, NOT 2025
  createEarningsEntry(agentId, {
    mandateId,
    principalName: 'Alfa Energia',
    docType: 'FATTURA',
    docNumber: 'FT-2025-99',
    docDate: '2025-12-20',
    collectionDate: '2026-01-10',
    taxableAmount: 100.10,
    vatAmount: 22.02,
    withholdingAmount: 11.51,
    enasarcoAmount: 8.51,
    netAmount: 102.10,
    status: 'INCASSATA'
  });
  createEarningsEntry(agentId, {
    mandateId,
    principalName: 'Alfa Energia',
    docType: 'FATTURA',
    docNumber: 'FT-2026-02',
    docDate: '2026-04-05',
    collectionDate: '2026-04-20',
    taxableAmount: 200.20,
    vatAmount: 44.04,
    withholdingAmount: 23.02,
    enasarcoAmount: 17.02,
    netAmount: 204.20,
    status: 'INCASSATA'
  });
  // Uncollected entry -> excluded from 2026 totals, present in uncollectedEntries and missingChecklist
  createEarningsEntry(agentId, {
    mandateId,
    principalName: 'Alfa Energia',
    docType: 'FATTURA',
    docNumber: 'FT-2026-UNPAID',
    docDate: '2026-05-01',
    collectionDate: null,
    taxableAmount: 500,
    netAmount: 500,
    status: 'EMESSA'
  });

  const y2025 = listEarnings(agentId, 2025);
  assert.equal(y2025.entries.length, 0);
  assert.equal(y2025.totals.netAmount, 0);

  const y2026 = listEarnings(agentId, 2026);
  assert.equal(y2026.entries.length, 2);
  assert.equal(y2026.uncollectedEntries.length, 1);
  assert.equal(y2026.totals.taxableAmount, 300.30);
  assert.equal(y2026.totals.netAmount, 306.30);
  assert.equal(y2026.byQuarter[0].quarter, 1);
  assert.equal(y2026.byQuarter[0].netAmount, 102.10);
  assert.equal(y2026.byQuarter[1].quarter, 2);
  assert.equal(y2026.byQuarter[1].netAmount, 204.20);
  assert.ok(y2026.missingChecklist.some((m) => m.category === 'NON_INCASSATO'));
});

test('proposals come from paid commissions (with reversals) and exclude recorded source_key', () => {
  sqlite.prepare(
    `INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, commodity, status, sign_date, payment_date, commission_expected, commission_paid, created_at, updated_at)
     VALUES (?, ?, ?, 'Alfa Energia', ?, 'LUCE', 'PAGATO', '2026-02-01', '2026-02-15', 120, 120, ?, ?)`
  ).run(clientId, agentId, supplierId, mandateId, NOW, NOW);
  sqlite.prepare(
    `INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, commodity, status, sign_date, payment_date, reversal_date, commission_expected, commission_paid, commission_reversed, created_at, updated_at)
     VALUES (?, ?, ?, 'Alfa Energia', ?, 'GAS', 'KO', '2026-02-03', '2026-02-10', '2026-02-20', 50, 50, 50, ?, ?)`
  ).run(clientId, agentId, supplierId, mandateId, NOW, NOW);

  const beforeConfirm = listEarnings(agentId, 2026);
  const feb = beforeConfirm.proposals.find((p) => p.month === 2 && p.mandateId === mandateId);
  assert.ok(feb, 'expected February proposal from paid commission');
  assert.equal(feb.paidAmount, 120);
  assert.equal(feb.reversalsAmount, 50);
  assert.equal(feb.netAmount, 70);

  createEarningsEntry(agentId, {
    mandateId,
    principalName: feb.principalName,
    sourceKey: feb.sourceKey,
    collectionDate: '2026-02-28',
    taxableAmount: feb.taxableAmount,
    reversalsAmount: feb.reversalsAmount,
    netAmount: feb.netAmount,
    status: 'INCASSATA'
  });

  const afterConfirm = listEarnings(agentId, 2026);
  assert.equal(afterConfirm.proposals.some((p) => p.sourceKey === feb.sourceKey), false);
});

test('quarterly statement comparison (#226) returns exact difference and explaining contracts', () => {
  upsertStatement(agentId, {
    mandateId,
    year: 2026,
    quarter: 1,
    statementAmount: 55,
    statementDate: '2026-04-15',
    notes: 'Differenza da verificare'
  });
  const cmp = listStatementsComparison(agentId, 2026);
  const q1 = cmp.rows.find((r) => r.mandateId === mandateId && r.quarter === 1);
  assert.ok(q1);
  assert.equal(q1.paidAmount, 120);
  assert.equal(q1.reversedAmount, 50);
  assert.equal(q1.expectedAmount, 70);
  assert.equal(q1.statement?.statementAmount, 55);
  assert.equal(q1.difference, -15);
  assert.equal(q1.hasDiff, true);
  assert.equal(q1.explainingContracts.length, 2);
  assert.equal(q1.explainingContracts[0].reason, 'Storno');
  assert.equal(q1.explainingContracts[0].clientName, 'CLIENTE PROVA UNO');
});

test('accountant Excel has 4 sheets and totals row matches exact sum of collected rows', async () => {
  const buf = await buildEarningsWorkbook(agentId, 2026);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  assert.deepEqual(
    wb.worksheets.map((w) => w.name),
    ['Riepilogo e dati fiscali', 'Registro compensi', 'Estratti conto trimestrali', 'Elementi mancanti']
  );

  const reg = wb.getWorksheet('Registro compensi')!;
  let rowTaxableCents = 0;
  let rowNetCents = 0;
  let totalRow: ExcelJS.Row | null = null;
  reg.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    if (row.getCell(2).value === 'TOTALE') {
      totalRow = row;
      return;
    }
    if (!totalRow && typeof row.getCell(1).value === 'number') {
      rowTaxableCents += Math.round(Number(row.getCell(10).value) * 100);
      rowNetCents += Math.round(Number(row.getCell(16).value) * 100);
    }
  });
  assert.ok(totalRow, 'expected TOTALE row in Registro compensi');
  assert.equal(Number((totalRow as ExcelJS.Row).getCell(10).value), rowTaxableCents / 100);
  assert.equal(Number((totalRow as ExcelJS.Row).getCell(16).value), rowNetCents / 100);
});

test('Enasarco: un anno senza valori usa gli ultimi, e dice di quale anno sono', async () => {
  assert.equal(enasarcoThresholds(2026).year, 2026);
  assert.equal(enasarcoThresholds(2031).year, 2026);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildEarningsWorkbook(agentId, 2031) as unknown as ExcelJS.Buffer);
  const text = JSON.stringify(wb.getWorksheet('Riepilogo e dati fiscali')!.getSheetValues());
  assert.match(text, /Enasarco 2026 \(quelli del 2031 non sono ancora in Wattly\): Plurimandatario max € 30\.478 \/ min € 515 — Monomandatario max € 45\.717 \/ min € 1\.026 /);
});

test('estratti conto: le righe meno gli storni danno l\'atteso, le KO si leggono a parte', () => {
  const contract = (status: string, amount: number) => sqlite.prepare(
    `INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, commodity, status, commission_expected, sign_date, created_at, updated_at)
     VALUES (?, ?, ?, 'Alfa Energia', ?, 'LUCE', ?, ?, '2023-02-01', ?, ?)`).run(clientId, agentId, supplierId, mandateId, status, amount, NOW, NOW);
  contract('INSERITO', 40);
  contract('KO', 25);
  const q = listStatementsComparison(agentId, 2023).rows.find((r) => r.quarter === 1)!;
  assert.equal(q.koAmount, 25);
  assert.equal(q.explainingContracts.reduce((n, c) => n + c.expectedAmount - c.reversedAmount, 0), q.expectedAmount);
  assert.equal(q.explainingContracts.reduce((n, c) => n + c.koAmount, 0), 25);
});

test('una proposta già registrata non si registra due volte', () => {
  const input = { principalName: 'Alfa Energia', taxableAmount: 10, sourceKey: 'o:prova:2025-01' };
  createEarningsEntry(agentId, input);
  assert.throws(() => createEarningsEntry(agentId, input), (e: Error & { status?: number }) => e.status === 409 && /già stata registrata/.test(e.message));
});

test('Excel: nel riepilogo il netto torna anche con altre trattenute', async () => {
  createEarningsEntry(agentId, { principalName: 'Mandante Trattenute', collectionDate: '2024-02-10', taxableAmount: 100, otherDeductions: 30 });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildEarningsWorkbook(agentId, 2024) as unknown as ExcelJS.Buffer);
  const sheet = wb.getWorksheet('Riepilogo e dati fiscali')!;
  const rows = sheet.getSheetValues().filter(Array.isArray) as unknown[][];
  const header = rows.filter((r) => r.includes('Netto (€)') && r.includes('Imponibile (€)'));
  assert.equal(header.length, 2, 'per trimestre e per mandante');
  for (const [label, h] of [['Totale anno', header[0]], ['Mandante Trattenute', header[1]]] as const) {
    const row = rows.find((r) => r[1] === label)!;
    const at = (name: string) => Number(row[h.indexOf(name)]);
    assert.equal(at('Altre trattenute (€)'), 30, label);
    assert.equal(at('Imponibile (€)') + at('IVA (€)') - at('Ritenuta (€)') - at('Enasarco (€)') - at('Altre trattenute (€)') - at('Storni (€)'), at('Netto (€)'), label);
  }
});

test('profile payload schema stays compatible with older exports lacking earnings fields', () => {
  const oldPayload = {
    format: 1,
    createdAt: NOW,
    user: { roleSlug: 'agent', roleName: 'Agente', username: 'old' },
    preferences: [],
    mandates: [],
    clients: [],
    portalAccounts: [],
    portalContracts: [],
    commissionPlans: []
  };
  const parsed = payloadSchema.safeParse(oldPayload);
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.deepEqual(parsed.data.earningsEntries, []);
    assert.deepEqual(parsed.data.commissionStatements, []);
  }
});
