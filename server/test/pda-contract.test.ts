// PDA nata da una pratica: l'offerta è quella scritta sulla pratica, se è della fornitura e del fornitore del modulo.
// Cartella dati temporanea, dati inventati.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_pda_pratica_'));
process.env.APP_DATA_DIR = DATA;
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

test('voce di provvigione del portale: non è un\'offerta e non si stampa; un\'offerta scritta a mano sì', () => {
  const owner = newClient();
  const sp = insert("INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?, 'LUCE', 'IT001E33333333', ?, ?)", owner, now, now);
  const id = contract(alfa, 'LUCE', sp, 'Alfa Consumer Power Switch (Domiciliazione)', '2026-03-10', owner);
  const portal = insert("INSERT INTO portals (slug, name, base_url, created_at, updated_at) VALUES ('prova', 'Prova', 'x', ?, ?)", now, now);
  insert("INSERT INTO portal_contracts (portal_id, user_id, line_key, gestore, profilo, tipologia, offerta, contract_id, first_seen_at, last_seen_at) VALUES (?, 1, 'r1', 'Alfa', 'Consumer', 'Power', 'Alfa Consumer Power Switch (Domiciliazione)', ?, ?, ?)", portal, id, now, now);
  const offer = () => buildPdaData(loadPdaContext(owner), { clientId: owner, template, contractId: id }, user).offertaLuce;
  assert.equal(offer(), '');
  sqlite.prepare("UPDATE contracts SET offer_name = 'Casa Sicura' WHERE id = ?").run(id);
  assert.equal(offer(), 'CASA SICURA');
});

test('pratica dual: la sua offerta vale per luce e gas', () => assert.equal(offers(dual, luce1), 'INSIEME | INSIEME'));

test('fornitura cambiata nella pagina o fornitore diverso: l\'offerta della pratica non si usa', () => {
  assert.equal(offers(old, luce1), offers(undefined, luce1));
  assert.equal(offers(other), offers(undefined));
  const foreign = contract(alfa, 'LUCE', null, 'Altro cliente', '2026-01-01', newClient());
  assert.throws(() => offers(foreign), /non appartenente a questo cliente/);
});

test('esecuzione anticipata: quella della pratica stampata, altrimenti quella del cliente', () => {
  const early = (contractId?: number) => buildPdaData(loadPdaContext(client), { clientId: client, template, contractId }, user).rinunciaRipensamento;
  const set = (ofClient: number, ofContract: number | null) => {
    sqlite.prepare('UPDATE clients SET rinuncia_ripensamento = ? WHERE id = ?').run(ofClient, client);
    sqlite.prepare('UPDATE contracts SET early_execution = ? WHERE id IN (?, ?)').run(ofContract, old, other);
  };
  set(0, 1);
  assert.deepEqual([early(), early(old), early(other)], [false, true, false], 'senza pratica, o di un altro fornitore: il cliente');
  set(1, 0);
  assert.deepEqual([early(), early(old)], [true, false]);
  set(1, null);
  assert.equal(early(old), true, 'non indicata sulla pratica');
});

test('esecuzione anticipata chiesta dopo aver creato la pratica: PDA e scheda la riportano, salvo un no scritto nella pratica', async () => {
  const { default: express } = await import('express');
  const { default: cookies } = await import('cookie-parser');
  const { contractsRouter } = await import('../src/routes/contracts.js');
  const { buildPrefill } = await import('../src/pdf/scheda-prefill.js');
  const { db } = await import('../src/db/connection.js');
  const schema = await import('../src/db/schema.js');
  sqlite.exec('UPDATE users SET must_change_password = 0 WHERE id = 1');
  insert("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, 1, '2999-01-01', 'x')", crypto.createHash('sha256').update('prova').digest('hex'));
  const http = express().use(cookies()).use(express.json()).use(contractsRouter).listen(0, '127.0.0.1');
  await new Promise((r) => { http.once('listening', r); });
  try {
    const own = newClient();
    const create = async (x: object) => {
      const r = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer prova' }, body: JSON.stringify({ clientId: own, supplierId: alfa, commodity: 'LUCE', ...x })
      });
      assert.equal(r.status, 201);
      return ((await r.json()) as { contract: { id: number } }).contract.id;
    };
    const [unsaid, refused] = [await create({}), await create({ earlyExecution: false })];
    const printed = async () => {
      const [[card], deals] = [(await db.select().from(schema.clients)).filter((c) => c.id === own), await db.select().from(schema.contracts)];
      return [unsaid, refused].map((id) => [
        buildPdaData(loadPdaContext(own), { clientId: own, template, contractId: id }, user).rinunciaRipensamento,
        buildPrefill(card, undefined, undefined, { agente: '', supplierName: '', offerName: '', contract: deals.find((d) => d.id === id) }).checkboxes.rinuncia_ripensamento
      ]);
    };
    assert.deepEqual(await printed(), [[false, false], [false, false]]);
    sqlite.prepare('UPDATE clients SET rinuncia_ripensamento = 1 WHERE id = ?').run(own);
    assert.deepEqual(await printed(), [[true, true], [false, false]]);
  } finally { http.close(); http.closeAllConnections(); }
});
