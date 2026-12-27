// Aggiorna stati da file: lo stesso file caricato due volte, qualunque righe abbia, la seconda volta non cambia niente;
// tra righe che si contendono una pratica non decide l'ordine del file.
// Uso (da app/server): npm run test:unit
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { AuthUser } from '../src/middleware/auth.js';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_unit_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { importStatuses } = await import('../src/services/contracts/status-import.js');

const user = { id: 1, fullName: 'Prova', permissions: ['clients.all'] } as unknown as AuthUser;
const FIELDS = ['code', 'pod', 'status', 'signDate', 'commission', 'outcome', 'activationDate', 'supplier'];
const STATES = { ko: 'KO', lavoro: 'QUALITY_CALL_OTP', pagata: 'PAGATO', chiusa: 'CHIUSO', attiva: 'ATTIVO' };
const P = (i: number) => `IT001E9000000${i}`;

interface Deal { code?: string; pod?: string; sign?: string; status?: string; ko?: string; months?: number; expiry?: string; supplier?: string }
/** Una riga: codice, POD, stato, data firma, provvigione, esito, attivazione, fornitore. */
type Line = string[];

/** Dati nuovi con le sole pratiche indicate, tutte dello stesso cliente. */
function start(deals: Deal[]): void {
  sqlite.exec(`DELETE FROM timeline_events; DELETE FROM contracts; DELETE FROM supply_points; DELETE FROM clients; DELETE FROM status_import_mappings;
    INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (1, 1, 'PRIVATE', 'PROVA', 'x', 'x')`);
  deals.forEach((d, i) => {
    let supply: number | null = null;
    if (d.pod) {
      sqlite.prepare("INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) SELECT 1, 'LUCE', ?, 'x', 'x' WHERE NOT EXISTS (SELECT 1 FROM supply_points WHERE code = ?)").run(d.pod, d.pod);
      supply = Number(sqlite.prepare('SELECT id FROM supply_points WHERE code = ?').get(d.pod)!.id);
    }
    sqlite.prepare(`INSERT INTO contracts (id, client_id, supply_point_id, assigned_agent_id, supplier_name, commodity, status, mandate_id, crm_contract_code, sign_date, ko_reason, portal_ko_reason, duration_months, expiry_date, created_at, updated_at)
        VALUES (?, 1, ?, 1, ?, 'LUCE', ?, 60, ?, ?, ?, ?, ?, ?, 'x', 'x')`)
      .run(i + 1, supply, d.supplier ?? 'Alfa', d.status ?? 'IN_LAVORAZIONE', d.code ?? null, d.sign ?? null, d.ko ?? null, d.ko ?? null, d.months ?? null, d.expiry ?? null);
  });
}
const load = (lines: Line[]) => importStatuses(
  { sheet: 'CSV', sheets: [], headers: FIELDS, rows: lines.map((l) => FIELDS.map((_f, i) => l[i] ?? '')), rowNumbers: lines.map((_l, i) => i + 2) },
  { affiliation: 'a:50', mapping: Object.fromEntries(FIELDS.map((f, i) => [f, i])), states: STATES, dryRun: false, user, fileName: 'f.csv' });
/** Le pratiche come le legge chi le confronta tra due inizi diversi: senza l'ora e il numero della fornitura. */
const contracts = () => JSON.stringify(sqlite.prepare('SELECT * FROM contracts ORDER BY id').all().map((c) => ({ ...c, updated_at: '', file_updated_at: '', supply_point_id: 0 })));
const stored = () => JSON.stringify([sqlite.prepare('SELECT * FROM contracts ORDER BY id').all(), sqlite.prepare('SELECT * FROM timeline_events ORDER BY id').all()]);

/** Due caricamenti su dati nuovi: null se il secondo non cambia niente, altrimenti cosa è successo. */
function twice(deals: Deal[], lines: Line[]): string | null {
  start(deals);
  const first = load(lines);
  const saved = stored();
  const second = load(lines);
  return second.updated === 0 && stored() === saved ? null : JSON.stringify({ deals, lines, first: first.outcomes, second: second.outcomes });
}

before(async () => {
  await initDatabase();
  sqlite.exec('PRAGMA synchronous = OFF');
  sqlite.exec(`INSERT INTO agencies (id, name, created_at, updated_at) VALUES (50, 'Agenzia', 'x', 'x');
    INSERT INTO agent_mandates (id, user_id, kind, agency_id, created_at, updated_at) VALUES (60, 1, 'AGENZIA', 50, 'x', 'x')`);
});
after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('stati da file: due volte lo stesso file', () => {
  const old = { pod: P(1), sign: '2024-01-10' };
  const recent = { pod: P(1), sign: '2026-06-01' };
  const cases: Array<[string, Deal[], Line[]]> = [
    ['riga di una pratica finita, con una nuova sulla stessa fornitura', [{ ...old, status: 'SCADUTO' }, recent], [['', P(1), 'KO', '10/01/2024', '33']]],
    ['riga che chiude la pratica vecchia', [old, recent], [['', P(1), 'Chiusa', '10/01/2024']]],
    ['riga che chiude la pratica vecchia, con un\'altra senza data', [old, recent], [['', P(1), 'Chiusa', '10/01/2024'], ['', P(1), 'KO']]],
    ['righe uguali in tutto tranne lo stato', [{ pod: P(1) }], [['', P(1), 'KO'], ['', P(1), 'Lavoro']]],
    ['motivo KO già scritto', [{ code: 'K', status: 'KO', ko: 'KO – POD errato' }], [['K', '', 'KO']]],
    ['codice della pratica su altre forniture', [{ code: 'C', pod: P(1) }], [['C', P(2), 'KO'], ['C', P(3), 'Lavoro']]],
    ['riga senza codice prima di quella con il codice', [recent], [['', P(1), 'KO', '20/05/2026'], ['N', P(1), 'Lavoro', '01/06/2026']]],
    ['pratica con il codice di un\'altra riga', [{ code: 'C', pod: P(1) }], [['', P(1), 'KO'], ['C', P(1), 'Lavoro']]],
    ['codice senza fornitura, nel file su due', [{ code: 'C' }], [['C', P(1), 'KO'], ['C', P(2), 'Lavoro']]],
    ['stesso codice senza POD, prima della riga che lo porta', [{ pod: P(1) }], [['N', '', 'KO'], ['N', P(1), 'Lavoro']]],
    ['stesso codice due volte, vale la data', [recent], [['N', P(1), 'KO', '01/12/2025'], ['N', P(1), 'Lavoro', '01/06/2026']]],
    ['una riga chiude una pratica e l\'altra resta incerta', [{ code: 'A', pod: P(1) }, { pod: P(1) }], [['', P(1), 'KO'], ['A', '', 'Chiusa']]],
    ['due codici, una sola riga con la data', [recent, { pod: P(1) }], [['Y', P(1), 'KO'], ['X', P(1), 'Lavoro', '01/06/2026']]],
    ['stesso codice per due pratiche della stessa fornitura', [{ pod: P(1) }, { pod: P(1), sign: '2026-04-20' }], [['N', P(1), 'Pagata', '20/06/2026'], ['N', P(1), '', '20/04/2026'], ['A', P(1), 'KO', '01/06/2026']]],
    ['attivazione con scadenza calcolata', [{ pod: P(1), months: 12 }], [['', P(1), 'Attiva', '', '5', 'ok', '01/02/2026']]]
  ];
  for (const [name, deals, lines] of cases) test(name, () => assert.equal(twice(deals, lines), null));

  test('righe e pratiche a caso', () => {
    let seed = Number(process.env.STATI_SEME) || 194;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const one = <T>(list: T[]): T => list[rnd(list.length)];
    const DAYS = ['', '', '2024-01-10', '2026-04-20', '2026-06-01', '2026-06-01', '2026-06-20'];
    for (let i = 0; i < (Number(process.env.STATI_PROVE) || 600); i++) {
      const deals = Array.from({ length: 1 + rnd(4) }, (): Deal => {
        const status = one(['IN_LAVORAZIONE', 'IN_LAVORAZIONE', 'KO', 'PAGATO', 'ATTIVO', 'SCADUTO', 'CHIUSO']);
        return { code: one(['', '', 'A', 'B']), pod: one(['', P(1), P(1), P(1), P(2)]), sign: one(DAYS) || undefined, status, ko: status === 'KO' ? 'KO – vecchio' : undefined, months: one([0, 12]), expiry: one(['', '', '2026-12-31']) || undefined, supplier: one(['Alfa', 'Alfa', 'Alfa', 'Beta']) };
      });
      const lines = Array.from({ length: 1 + rnd(4) }, (): Line => [one(['', '', 'A', 'B', 'N']), one(['', P(1), P(1), P(1), P(2), P(3)]), one(['', 'KO', 'Lavoro', 'Pagata', 'Chiusa', 'Attiva']),
        one(DAYS).split('-').reverse().join('/'), one(['', '10', '20']), one(['', 'nota']), one(['', '01/05/2026', '01/02/2027']), one(['', '', 'Alfa', 'Beta'])]);
      assert.equal(twice(deals, lines), null);
      // Righe con lo stesso codice sono la stessa pratica e vale la prima; altrimenti al contrario il risultato è uguale
      const codes = lines.map((l) => l[0]).filter(Boolean);
      if (new Set(codes).size < codes.length) continue;
      const after = contracts();
      start(deals);
      load([...lines].reverse());
      assert.equal(contracts(), after, JSON.stringify({ deals, lines }));
    }
  });
});
