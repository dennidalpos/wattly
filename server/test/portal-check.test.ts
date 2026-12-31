// Cambio di agente e righe del portale: ogni pratica conta una volta, le righe da controllare le decide l'utente. Dati inventati.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { readPortals } from './portal-module.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_check_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { affiliationFigures, commissionSummary, portalTotals, reversedContracts } = await import('../src/services/contracts/commissions.js');

type Values = Record<string, string | number | null>;
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`;
const ids: Record<string, number> = {};
let http: import('node:http').Server;

function add(table: string, row: Values): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? day(1) : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}
/** Pratica di un cliente dell'agente indicato. */
const contract = (agent: number, o: Values = {}) => {
  const client = add('clients', { display_name: 'CLIENTE PROVA', client_type: 'PRIVATE', assigned_agent_id: agent });
  return add('contracts', { client_id: client, assigned_agent_id: agent, supplier_name: 'ALFA', commodity: 'LUCE', status: 'PAGATO', crm_contract_code: 'VECCHIO-1', ...o });
};
/** Riga del portale letta il giorno `seen`. */
const line = (agent: number, amount: number, o: Values = {}, seen = 10) => add('portal_contracts', {
  user_id: agent, portal_id: ids.portal, gestore: 'ALFA', tipologia: 'Power', pod_pdr: 'IT001E00000001', stato: 'Pagato', provvigione: amount, first_seen_at: day(2), last_seen_at: day(seen), ...o
});
const paid = (agent: number | null) => commissionSummary(agent).paid;
const rowOf = (id: number) => ({ ...sqlite.prepare('SELECT contract_id, client_id, check_contract_id, checked_at FROM portal_contracts WHERE id = ?').get(id) }) as Values;
const answer = (who: string, id: number, same: unknown, shown: unknown = rowOf(id).check_contract_id) => call(who, `/portal/contracts/${id}/check`, { same, checkContractId: shown });
const call = async (who: string, url: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(http.address() as { port: number }).port}${url}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${who}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() as any };
};

before(async () => {
  const { initDatabase } = await import('../src/db/init.js');
  await initDatabase();
  readPortals('filament-report');
  const role = (slug: string) => Number(sqlite.prepare('SELECT id FROM roles WHERE slug = ?').get(slug)!.id);
  for (const [name, slug] of [['admin', 'admin'], ['prima', 'agent'], ['dopo', 'agent'], ['terzo', 'agent']]) {
    ids[name] = add('users', { full_name: name, username: `${name}-prova`, role_id: role(slug), role: slug, must_change_password: 0, active: 1 });
    sqlite.prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, '2999-01-01', 'x')").run(crypto.createHash('sha256').update(name).digest('hex'), ids[name]);
  }
  ids.portal = add('portals', { slug: 'uno', name: 'Portale Uno', adapter: 'filament-report' });
  add('agencies', { name: 'Agenzia Uno', portal_id: ids.portal });
  add('portal_accounts', { user_id: ids.admin, portal_id: ids.portal, username: 'admin-uno', secret_enc: 'x' });
  const express = (await import('express')).default;
  const { portalRouter } = await import('../src/routes/portal.js');
  const { HttpError } = await import('../src/middleware/auth.js');
  const { default: cookies } = await import('cookie-parser');
  http = express().use(cookies()).use(express.json()).use('/portal', portalRouter)
    .use((e: Error, _req: unknown, res: any, _next: unknown) => { res.status(e instanceof HttpError ? e.status : 500).json({ error: e.message }); }).listen(0, '127.0.0.1');
  await new Promise((r) => { http.once('listening', r); });
});
beforeEach(() => { sqlite.exec('DELETE FROM portal_contracts; DELETE FROM contracts; DELETE FROM clients'); });
after(() => { http.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('stessa pratica nei portali di due agenti: nel totale conta una volta, con la riga di chi segue il cliente', () => {
  const k = contract(ids.dopo);
  // Quella del vecchio agente è letta per ultima: vale lo stesso quella del nuovo
  line(ids.prima, 70, { contract_id: k }, 20);
  line(ids.dopo, 40, { contract_id: k }, 10);
  assert.equal(paid(null), 40);
  assert.deepEqual([paid(ids.prima), paid(ids.dopo)], [70, 40], 'ogni agente vede quanto gli paga il suo portale');
  assert.deepEqual([affiliationFigures(null).total.paid, affiliationFigures(ids.prima).total.paid], [{ amount: 40, rows: 1 }, { amount: 70, rows: 1 }]);
  assert.equal(portalTotals(null)[0].importo, 110, 'il confronto con il portale resta com\'è');
});

test('nessuna riga di chi segue oggi il cliente: conta quella letta per ultima', () => {
  const k = contract(ids.dopo);
  line(ids.prima, 70, { contract_id: k }, 10);
  line(ids.terzo, 55, { contract_id: k }, 12);
  assert.deepEqual([paid(null), paid(ids.dopo)], [55, 0]);
});

test('luce e gas dello stesso agente sulla stessa pratica contano tutte e due, quelle dell\'agente di prima no', () => {
  const k = contract(ids.dopo, { commodity: 'DUAL' });
  for (const [agent, luce, gas] of [[ids.prima, 100, 200], [ids.dopo, 30, 12]]) {
    line(agent, luce, { contract_id: k });
    line(agent, gas, { contract_id: k, tipologia: 'Gas', pod_pdr: '00000000000001' });
  }
  assert.deepEqual([paid(null), paid(ids.prima), paid(ids.dopo)], [42, 300, 42]);
});

test('righe passate con il portafoglio: quella con il codice di prima, già sparita, non si somma a quella nuova', () => {
  const k = contract(ids.dopo);
  line(ids.dopo, 70, { contract_id: k, contract_code: 'VECCHIO-1' }, 5);
  line(ids.dopo, 70, { contract_id: k, contract_code: 'NUOVO-1', first_seen_at: day(8) }, 10);
  assert.deepEqual([paid(null), paid(ids.dopo)], [70, 70]);
});

test('pratica aggiornata da file: vale contro la riga che conta, non contro quella dell\'agente di prima', () => {
  const k = contract(ids.dopo, { commission_paid: 45, file_updated_at: day(15) });
  line(ids.dopo, 40, { contract_id: k }, 10);
  assert.equal(paid(null), 45, 'una riga sola: come prima');
  line(ids.prima, 70, { contract_id: k }, 20);
  assert.deepEqual([paid(null), paid(ids.dopo), paid(ids.prima)], [45, 45, 70]);
  sqlite.prepare('UPDATE portal_contracts SET last_seen_at = ? WHERE user_id = ?').run(day(16), ids.dopo);
  assert.deepEqual([paid(null), paid(ids.dopo)], [40, 40], 'riletta dopo il file: torna la riga');
  sqlite.prepare("UPDATE contracts SET status = 'KO' WHERE id = ?").run(k);
  const { paid: left, reversed } = commissionSummary(null);
  assert.deepEqual([left, reversed], [0, 45], 'stornata: solo tra gli storni');
});

/** [pagato, in arrivo, stornato], uguali in Provvigioni, Riepilogo e Affiliazioni. */
const figures = (agent: number | null) => {
  const { paid: p, expected, reversed } = commissionSummary(agent);
  const t = affiliationFigures(agent).total;
  assert.deepEqual([t.paid.amount, t.toInvoice.amount + t.inProgress.amount, t.reversed.amount], [p, expected, reversed]);
  return [p, expected, reversed];
};
const set = (table: 'clients' | 'contracts' | 'portal_contracts', id: number, o: Values) => { sqlite.prepare(`UPDATE ${table} SET ${Object.keys(o).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(o), id); };
const clear = () => sqlite.exec('DELETE FROM portal_contracts; DELETE FROM contracts');

test('storno di una parte: conta solo la parte ripresa, il resto resta pagato', () => {
  // A mano o da file, senza righe del portale: [pagato, ripreso] -> [pagato, stornato]
  for (const [amount, back, want] of [[70, 30, [40, 0, 30]], [70, 70, [0, 0, 70]], [70, 90, [0, 0, 90]], [70, null, [0, 0, 70]], [0.3, 0.1, [0.2, 0, 0.1]]] as Array<[number, number | null, number[]]>) {
    const k = contract(ids.dopo, { commission_paid: amount });
    set('contracts', k, { status: 'KO', ...(back === null ? {} : { commission_reversed: back }) });
    assert.deepEqual([figures(null), figures(ids.dopo)], [want, want], `${amount} e ${back}`);
    const { paid: left, reversed } = reversedContracts(null).get(k)!;
    assert.deepEqual([left, reversed], [want[0], want[2]]);
    clear();
  }
  // Pagato mai scritto: valeva la provvigione attesa
  const planned = contract(ids.dopo, { commission_expected: 70 });
  set('contracts', planned, { status: 'KO', commission_reversed: 30 });
  assert.deepEqual(figures(null), [40, 0, 30]);
  // Dal portale: la riga stornata porta solo la parte ripresa
  for (const [linked, back, want] of [[true, -30, [40, 0, 30]], [true, null, [0, 0, 70]], [true, -90, [0, 0, 90]], [false, -30, [40, 0, 30]]] as Array<[boolean, number | null, number[]]>) {
    clear();
    const k = linked ? contract(ids.dopo, { commission_paid: 70 }) : null;
    const l = line(ids.dopo, 70, { contract_id: k });
    assert.deepEqual(figures(null), [70, 0, 0]);
    set('portal_contracts', l, { stato: 'Stornato', provvigione: back });
    if (k) set('contracts', k, { status: 'KO', ...(back === null ? {} : { commission_reversed: Math.abs(back) }) });
    assert.deepEqual([figures(null), figures(ids.dopo)], [want, want], `portale ${back}, ${linked}`);
  }
});

test('luce e gas con una fornitura stornata: ogni riga conta da sé, a pratica pagata, attiva o KO', () => {
  const gas = { tipologia: 'Gas', pod_pdr: '00000000000001' };
  for (const status of ['PAGATO', 'ATTIVO', 'KO']) {
    clear();
    const k = contract(ids.dopo, { commodity: 'DUAL', commission_paid: 70 });
    const [luce, metano] = [line(ids.dopo, 40, { contract_id: k }), line(ids.dopo, 30, { contract_id: k, ...gas })];
    set('portal_contracts', luce, { stato: 'Stornato', provvigione: -40 });
    // Come il modulo 1.0.3: segna sulla pratica l'importo dell'ultima riga letta
    set('contracts', k, { status, commission_reversed: 30, reversal_date: '2026-12-11' });
    assert.deepEqual([figures(null), figures(ids.dopo)], [[30, 0, 40], [30, 0, 40]], status);
    set('portal_contracts', metano, { stato: 'Stornato', provvigione: -30 });
    assert.deepEqual([figures(null), figures(ids.dopo)], [[0, 0, 70], [0, 0, 70]], `${status}, tutte e due`);
    set('portal_contracts', metano, { stato: 'Ko' });
    assert.deepEqual(figures(null), [0, 0, 40], `${status}, una stornata e una KO`);
    // Un importo corretto a mano sulla pratica chiusa resta
    set('contracts', k, { status: 'KO', commission_reversed: 25 });
    assert.equal(figures(null)[2], 25);
  }
});

test('pratica stornata al nuovo agente: chi l\'ha passata vede ancora quanto gli paga il suo portale', () => {
  const k = contract(ids.dopo, { commission_paid: 44 });
  line(ids.prima, 70, { contract_id: k });
  const l = line(ids.dopo, 44, { contract_id: k });
  set('portal_contracts', l, { stato: 'Stornato', provvigione: -44 });
  set('contracts', k, { status: 'KO', commission_reversed: 44 });
  assert.deepEqual([figures(null), figures(ids.dopo), figures(ids.prima)], [[0, 0, 44], [0, 0, 44], [70, 0, 0]]);
});

test('riga collegata a un cliente passato a un altro: nessun id a chi non lo vede', async () => {
  const k = contract(ids.dopo);
  const l = line(ids.dopo, 40, { check_contract_id: k, ragione_sociale: 'NOME DELLA RIGA' });
  assert.equal((await answer('dopo', l, true)).status, 200);
  set('clients', rowOf(l).client_id as number, { assigned_agent_id: ids.terzo });
  set('contracts', k, { assigned_agent_id: ids.terzo });
  const seen = async (who: string) => (await call(who, '/portal/contracts')).body.rows.map((r: any) => [r.cliente, r.clientId, r.contractId, r.checkContractId]);
  assert.deepEqual(await seen('dopo'), [['NOME DELLA RIGA', null, null, null]]);
  assert.deepEqual(await seen('admin'), [['NOME DELLA RIGA', rowOf(l).client_id, k, null]]);
});

test('riga da controllare: non conta finché la pratica indicata ha una cifra nello stesso elenco', () => {
  const k = contract(ids.dopo);
  const old = line(ids.prima, 70, { contract_id: k });
  line(ids.dopo, 40, { check_contract_id: k });
  assert.deepEqual([paid(null), paid(ids.prima), paid(ids.dopo)], [70, 70, 40]);
  // Pratica indicata senza righe e senza cifra propria: la riga è l'unico dato
  sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(old);
  assert.equal(paid(null), 40);
  sqlite.prepare('UPDATE contracts SET commission_paid = 65 WHERE id = ?').run(k);
  assert.deepEqual([paid(null), paid(ids.dopo)], [65, 65], 'pratica che conta da sé');
});

test('luce e gas con titolari diversi: per ogni fornitura la sua riga, anche se il portale ha corretto il POD/PDR', () => {
  const gas = { tipologia: 'Gas', pod_pdr: '00000000000001' };
  let k = contract(ids.dopo, { commodity: 'DUAL' });
  line(ids.dopo, 30, { contract_id: k });
  line(ids.admin, 12, { contract_id: k, ...gas });
  assert.deepEqual([paid(null), paid(ids.dopo), paid(ids.admin)], [42, 30, 12], 'il gas viene da un file caricato da chi vede tutto');
  // Dopo il passaggio nel nuovo portale c'è solo la luce, con il POD corretto: del vecchio agente resta il gas
  k = contract(ids.dopo, { commodity: 'DUAL' });
  line(ids.prima, 100, { contract_id: k }, 20);
  line(ids.prima, 200, { contract_id: k, ...gas }, 20);
  line(ids.dopo, 50, { contract_id: k, pod_pdr: 'IT001E00000099' });
  assert.deepEqual([paid(null) - 42, paid(ids.prima), paid(ids.dopo) - 30], [250, 300, 50]);
  // Una riga luce e gas insieme vale per tutta la pratica
  k = contract(ids.dopo, { commodity: 'DUAL' });
  line(ids.prima, 300, { contract_id: k, tipologia: 'Dual' });
  line(ids.dopo, 5, { contract_id: k });
  line(ids.dopo, 6, { contract_id: k, ...gas });
  assert.equal(paid(null) - 292, 11);
  // Pratica di sola luce: il POD corretto non fa una seconda fornitura
  k = contract(ids.dopo);
  line(ids.prima, 70, { contract_id: k });
  line(ids.dopo, 9, { contract_id: k, pod_pdr: 'IT001E00000098' });
  assert.equal(paid(null) - 303, 9);
});

test('luce e gas da controllare: una risposta sola non lascia fuori l\'altra fornitura', async () => {
  const gas = { tipologia: 'Gas', pod_pdr: '00000000000001' };
  const k = contract(ids.dopo, { commodity: 'DUAL' });
  line(ids.prima, 100, { contract_id: k });
  line(ids.prima, 200, { contract_id: k, ...gas });
  const luce = line(ids.dopo, 30, { check_contract_id: k });
  const other = line(ids.dopo, 12, { check_contract_id: k, ...gas });
  assert.deepEqual([paid(null), paid(ids.dopo)], [300, 42], 'nessuna risposta: valgono quelle della pratica');
  assert.equal((await answer('dopo', luce, true)).status, 200);
  assert.deepEqual([paid(null), paid(ids.prima), paid(ids.dopo)], [42, 300, 42]);
  assert.equal((await answer('dopo', other, true)).status, 200);
  assert.deepEqual([paid(null), paid(ids.prima), paid(ids.dopo)], [42, 300, 42]);
});

test('riga da controllare: conta se la pratica indicata è KO, stornata o senza importo', () => {
  const old = (o: Values, k: Values = {}) => { const id = contract(ids.dopo, k); line(ids.prima, 70, { contract_id: id, ...o }); line(ids.dopo, 40, { check_contract_id: id }); };
  const cases: Array<[string, Values, Values]> = [
    ['KO', { stato: 'KO' }, { status: 'KO' }], ['riga stornata', { stato: 'Pagato - stornato' }, {}], ['pratica stornata', {}, { status: 'KO', commission_reversed: 50 }],
    ['senza stato né importo', { stato: null, provvigione: null }, {}], ['in lavorazione senza importo', { stato: 'In lavorazione', provvigione: null }, { status: 'IN_LAVORAZIONE' }]
  ];
  for (const [name, row, k] of cases) {
    sqlite.exec('DELETE FROM portal_contracts; DELETE FROM contracts');
    old(row, k);
    assert.equal(paid(null), 40, name);
  }
  sqlite.exec('DELETE FROM portal_contracts; DELETE FROM contracts');
  old({ stato: 'In lavorazione' }, { status: 'IN_LAVORAZIONE' });
  assert.deepEqual([paid(null), commissionSummary(null).expected], [0, 70], 'importo in arrivo: è già la sua cifra');
});

test('uno storno non è mai una riga sostituita', () => {
  const k = contract(ids.dopo);
  line(ids.dopo, 55, { contract_id: k, stato: 'Pagato - stornato' }, 5);
  line(ids.dopo, 40, { contract_id: k, first_seen_at: day(8) }, 10);
  const { paid: left, reversed } = commissionSummary(null);
  assert.deepEqual([left, reversed], [40, 55]);
});

test('risposta da una pagina non aggiornata: vale solo per la pratica che mostrava', async () => {
  const [shown, now] = [contract(ids.dopo), contract(ids.dopo, { crm_contract_code: 'VECCHIO-2' })];
  const row = line(ids.dopo, 40, { check_contract_id: now });
  for (const same of [true, false]) for (const old of [shown, null, String(now)]) {
    const r = await answer('dopo', row, same, old);
    assert.deepEqual([r.status, r.body.error], [409, 'Questa riga non è più da controllare: aggiorna la pagina']);
  }
  assert.deepEqual(rowOf(row), { contract_id: null, client_id: null, check_contract_id: now, checked_at: null });
  assert.equal((await answer('dopo', row, true, now)).status, 200);
});

test('elenco: numero, filtro e pratica indicata, senza dire a un agente di un cliente che non è suo', async () => {
  const [mine, hidden] = [contract(ids.dopo), contract(ids.terzo, { crm_contract_code: 'SEGRETO-1' })];
  const row = line(ids.dopo, 40, { check_contract_id: mine });
  const other = line(ids.dopo, 41, { check_contract_id: hidden, pod_pdr: 'IT001E00000002' });
  line(ids.dopo, 42, { pod_pdr: 'IT001E00000003' });
  const seen = async (who: string) => {
    const { body } = await call(who, '/portal/contracts?group=controllo');
    return [body.counts.controllo, body.rows.map((r: any) => r.id).sort()];
  };
  assert.deepEqual(await seen('admin'), [2, [row, other]]);
  assert.deepEqual(await seen('dopo'), [1, [row]]);
  assert.deepEqual(await seen('prima'), [0, []]);
  const { body } = await call('dopo', '/portal/contracts');
  const shown = body.rows.find((r: any) => r.id === row);
  assert.deepEqual([shown.checkContractId, shown.checkCode, shown.checkClient, shown.checkAgent], [mine, 'VECCHIO-1', 'CLIENTE PROVA', 'DOPO']);
  assert.ok(!JSON.stringify(body).includes('SEGRETO') && body.rows.find((r: any) => r.id === other).checkContractId === null);
  // La risposta non distingue la pratica che non può vedere da una riga già decisa
  for (const same of [true, false]) assert.deepEqual([(await answer('dopo', other, same)).status, rowOf(other).check_contract_id], [409, hidden]);
});

test('risposte: «la stessa» collega, «un\'altra» lascia la riga libera; solo a chi è la riga o vede tutto, una volta', async () => {
  const k = contract(ids.dopo);
  const client = Number(sqlite.prepare('SELECT client_id as c FROM contracts WHERE id = ?').get(k)!.c);
  line(ids.prima, 70, { contract_id: k });
  const row = line(ids.dopo, 40, { check_contract_id: k, contract_code: 'NUOVO-1' });
  for (const who of ['prima', 'terzo']) assert.equal((await answer(who, row, true)).status, 404, who);
  assert.equal((await answer('nessuno', row, true)).status, 401);
  assert.equal((await answer('dopo', row, 'si')).status, 400);
  assert.deepEqual(rowOf(row), { contract_id: null, client_id: null, check_contract_id: k, checked_at: null }, 'niente è cambiato');
  assert.equal((await answer('dopo', row, true)).status, 200);
  const linked = rowOf(row);
  assert.deepEqual([linked.contract_id, linked.client_id, linked.check_contract_id, Boolean(linked.checked_at)], [k, client, null, true]);
  assert.equal(sqlite.prepare('SELECT crm_contract_code as c FROM contracts WHERE id = ?').get(k)!.c, 'VECCHIO-1', 'la pratica tiene il suo codice');
  assert.equal(paid(null), 40, 'collegata: vale la riga di chi segue il cliente');
  assert.equal((await answer('dopo', row, false)).status, 409, 'già decisa');
  const free = line(ids.dopo, 9, { check_contract_id: k, pod_pdr: 'IT001E00000009' });
  assert.equal((await answer('admin', free, false)).status, 200, 'chi vede tutto decide per ogni riga');
  const left = rowOf(free);
  assert.deepEqual([left.contract_id, left.client_id, left.check_contract_id, Boolean(left.checked_at)], [null, null, null, true]);
  assert.equal(paid(null), 49, 'un\'altra pratica: conta');
});

test('due righe dello stesso accesso, presenti insieme: la seconda non si collega alla stessa pratica; luce e gas sì', async () => {
  const [k, dual] = [contract(ids.dopo), contract(ids.dopo, { commodity: 'DUAL' })];
  const yes = async (id: number) => (await answer('dopo', id, true)).status;
  const [a, b] = [line(ids.dopo, 1, { check_contract_id: k }), line(ids.dopo, 2, { check_contract_id: k })];
  assert.deepEqual([await yes(a), await yes(b), rowOf(b).check_contract_id], [200, 409, k]);
  const [luce, gas] = [line(ids.dopo, 1, { check_contract_id: dual }), line(ids.dopo, 2, { check_contract_id: dual, tipologia: 'Gas' })];
  assert.deepEqual([await yes(luce), await yes(gas)], [200, 200]);
  // Pratica indicata eliminata: non c'è più niente da decidere
  const gone = contract(ids.dopo);
  const orphan = line(ids.dopo, 3, { check_contract_id: gone });
  sqlite.prepare('DELETE FROM contracts WHERE id = ?').run(gone);
  assert.deepEqual([rowOf(orphan).check_contract_id, await yes(orphan)], [null, 409]);
});
