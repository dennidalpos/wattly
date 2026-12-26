// PDA nata da una pratica: l'offerta è quella scritta sulla pratica, se è della fornitura e del fornitore del modulo.
// Cartella dati temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_pda_pratica_'));
process.env.APP_DATA_DIR = DATA;
process.env.WATTLY_NO_PRIVATE = '1';
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { buildPdaData, loadPdaContext } = await import('../src/pda/pda-data.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

const now = new Date().toISOString();
const insert = (sql: string, ...args: Array<string | number | null>) => Number(sqlite.prepare(sql).run(...args).lastInsertRowid);
const user = { id: 1, fullName: 'Agente Prova', permissions: [] } as unknown as Parameters<typeof buildPdaData>[2];
const [alfa, beta] = ['alfa', 'beta'].map((slug) => insert("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES (?, ?, '{}', ?)", slug, slug, now));
const newClient = () => insert("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (1, 'PRIVATE', 'PROVA', ?, ?)", now, now);
const client = newClient();
const point = (commodity: string, code: string) => insert('INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', client, commodity, code, now, now);
const [luce1, luce2, gas] = [point('LUCE', 'IT001E11111111'), point('LUCE', 'IT001E22222222'), point('GAS', '00881111111111')];
const contract = (supplierId: number, commodity: string, sp: number | null, offer: string | null, signDate: string, clientId = client) =>
  insert("INSERT INTO contracts (assigned_agent_id, client_id, supplier_id, supplier_name, commodity, supply_point_id, offer_name, sign_date, status, created_at, updated_at) VALUES (1, ?, ?, 'x', ?, ?, ?, ?, 'FIRMATO', ?, ?)",
    clientId, supplierId, commodity, sp, offer, signDate, now, now);
const old = contract(alfa, 'LUCE', luce2, 'Offerta non più in vendita', '2024-01-10');
contract(alfa, 'LUCE', luce2, 'Offerta nuova', '2026-01-10');
contract(alfa, 'GAS', gas, 'Gas recente', '2026-02-10');
const dual = contract(alfa, 'DUAL', luce1, 'Insieme', '2023-01-10');
const noOffer = contract(alfa, 'LUCE', luce2, null, '2023-05-10');
const other = contract(beta, 'LUCE', luce2, 'Di un altro fornitore', '2025-01-10');
const template = { supplierSlug: 'alfa' } as unknown as Parameters<typeof buildPdaData>[1]['template'];
const offers = (contractId: number | undefined, luceSpId = luce2) => {
  const d = buildPdaData(loadPdaContext(client), { clientId: client, template, contractId, luceSpId, gasSpId: gas }, user);
  return [d.offertaLuce, d.offertaGas].join(' | ');
};

test('offerta della pratica, anche vecchia; l\'altra fornitura resta come proposta di solito', () => {
  assert.equal(offers(undefined), 'OFFERTA NUOVA | GAS RECENTE');
  assert.equal(offers(old), 'OFFERTA NON PIÙ IN VENDITA | GAS RECENTE');
  assert.equal(offers(noOffer), ' | GAS RECENTE', 'pratica senza offerta: non si mette quella di un\'altra');
});

test('pratica dual: la sua offerta vale per luce e gas', () => assert.equal(offers(dual, luce1), 'INSIEME | INSIEME'));

test('fornitura cambiata nella pagina o fornitore diverso: l\'offerta della pratica non si usa', () => {
  assert.equal(offers(old, luce1), offers(undefined, luce1));
  assert.equal(offers(other), offers(undefined));
  const foreign = contract(alfa, 'LUCE', null, 'Altro cliente', '2026-01-01', newClient());
  assert.throws(() => offers(foreign), /non appartenente a questo cliente/);
});
