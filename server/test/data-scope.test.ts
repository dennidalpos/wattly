import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { localDay } from '../../shared/src/local-day.js';
import { activeModules } from '../src/plugins/index.js';
import { readPortals } from './portal-module.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_scope_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const S = await import('../src/services/clients/data-scope.js');
const { affiliationFigures, commissionFilter, commissionRows, commissionSummary, portalTotals } = await import('../src/services/contracts/commissions.js');
const { toHandle } = await import('../src/routes/dashboard.js');
const { portalPlansOf } = await import('../src/services/portals/portal-plans.js');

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
  readPortals('filament-report');
  sqlite.exec('PRAGMA foreign_keys = OFF');
  ids.anna = add('users', { full_name: 'Anna', username: 'anna-prova' });
  ids.bruno = add('users', { full_name: 'Bruno', username: 'bruno-prova' });
  for (const s of ['alfa', 'beta', 'gamma']) ids[s] = add('suppliers', { slug: s, name: s.toUpperCase(), rules_json: '{}' });
  ids.portal = add('portals', { slug: 'uno', name: 'Portale Uno', adapter: 'filament-report' });
  ids.loose = add('portals', { slug: 'due', name: 'Portale Due', adapter: 'filament-report' });
  ids.agency = add('agencies', { name: 'AGENZIA UNO', portal_id: ids.portal });
  ids.noPortal = add('agencies', { name: 'AGENZIA DUE', portal_id: null });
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
const manager = (id: number) => ({ id, role: 'agent', permissions: ['mandates.manage'] }) as never;
const count = (sql: string) => Number((sqlite.prepare(sql).get() as { n: number }).n);

test('voci: una per provenienza, con i soli dati dell\'agente', () => {
  assert.deepEqual(S.scopeChoices(user(1, true)).map((c) => c.key), [`a:${ids.noPortal}`, `a:${ids.agency}`, 'diretti', `p:${ids.loose}`, 'none']);
  assert.deepEqual(S.scopeChoices(user(ids.bruno, false)).map((c) => c.name), ['AGENZIA DUE', 'Portale Due']);
  assert.equal(S.scopeChoices(user(ids.anna, false))[0].portal, 'Portale Uno');
});

test('la somma delle voci è uguale a "Tutti": pratiche, righe di portale, provvigioni', () => {
  const keys = S.scopeChoices(user(1, true)).map((c) => c.key);
  const sum = (f: (k: string) => number) => keys.reduce((n, k) => n + f(k), 0);
  assert.equal(sum((k) => count(`SELECT COUNT(*) n FROM contracts c WHERE 1=1${S.contractFilter(k)}`)), 4);
  assert.equal(sum((k) => count(`SELECT COUNT(*) n FROM portal_contracts pc WHERE 1=1${S.portalRowFilter(k)}`)), 4);
  assert.equal(sum((k) => commissionSummary(null, k).paid), commissionSummary(null).paid);
  assert.equal(sum((k) => portalTotals(null, k).reduce((n, t) => n + t.importo, 0)), 240);
  assert.equal(commissionSummary(null, 'diretti').paid, 34 - 2, 'la pratica già tra le righe del portale non si conta due volte');
  assert.equal(count(`${commissionRows(ids.bruno)} SELECT COUNT(*) n FROM righe WHERE 1=1${commissionFilter(`a:${ids.agency}`)}`), 0, 'la scelta si aggiunge ai permessi');
});

test('modulo del portale spento: totali e provenienze uguali, senza il nome del portale', () => {
  const read = () => ({
    all: commissionSummary(null), figures: affiliationFigures(null).total,
    each: Object.fromEntries(S.scopeChoices(user(1, true)).map((c) => [c.key, commissionSummary(null, c.key).paid]))
  });
  // Un importo a mano su una pratica mai letta dal portale conta solo con il modulo spento (prove e2e dei moduli): qui si guardano le righe lette
  sqlite.exec("UPDATE contracts SET status = 'BOZZA' WHERE commission_paid = 1");
  const before = read();
  const on = activeModules.splice(0);
  try {
    assert.deepEqual(read(), before);
    const choices = S.scopeChoices(user(1, true));
    assert.deepEqual(choices.find((c) => c.key === `p:${ids.loose}`), { key: `p:${ids.loose}`, kind: 'letto', name: '', portal: null });
    assert.deepEqual(choices.find((c) => c.key === `a:${ids.agency}`), { key: `a:${ids.agency}`, kind: 'agenzia', name: 'AGENZIA UNO', portal: null });
    assert.deepEqual(portalTotals(null), []);
  } finally { activeModules.push(...on); }
  assert.deepEqual(read(), before);
  sqlite.exec("UPDATE contracts SET status = 'PAGATO' WHERE commission_paid = 1");
});

test('pratiche KO da gestire: la somma delle voci è uguale a "Tutti"', () => {
  const account = add('portal_accounts', { user_id: ids.anna, portal_id: ids.portal, username: 'anna-portal', secret_enc: 'x' });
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
  // Modulo spento: la riga del portale sparisce, le due pratiche KO contano con il loro stato; una riga senza pratica non conta
  add('portal_contracts', { user_id: ids.anna, portal_id: ids.portal, contract_id: null, stato: 'KO', tipologia: 'Luce', gestore: 'ALFA', data_contratto: today });
  assert.equal(ko(1, true, null).length, 3);
  const on = activeModules.splice(0);
  try { assert.deepEqual(new Set(ko(1, true, null).map((k) => `${k.source} ${k.contractId}`)), new Set([`gestionale ${linked}`, `gestionale ${own}`])); } finally { activeModules.push(...on); }
  sqlite.prepare("DELETE FROM portal_contracts WHERE stato = 'KO'").run();
  sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(row);
  sqlite.prepare('DELETE FROM portal_accounts WHERE id = ?').run(account);
  sqlite.prepare('DELETE FROM contracts WHERE id IN (?, ?)').run(linked, own);
});

test('Oggi dopo un cambio di agente: chi vede tutto conta la pratica una volta, con la riga di chi la segue; gli storni solo sul portale stanno tra le KO', async () => {
  const express = (await import('express')).default;
  const { dashboardRouter } = await import('../src/routes/dashboard.js');
  const role = (slug: string) => Number(sqlite.prepare('SELECT id FROM roles WHERE slug = ?').get(slug)!.id);
  const person = (slug: string, token: string) => {
    const id = add('users', { full_name: token, username: token, role_id: role(slug), must_change_password: 0, active: 1 });
    add('sessions', { token: crypto.createHash('sha256').update(token).digest('hex'), user_id: id, expires_at: '2999-01-01' });
    return id;
  };
  const boss = person('admin', 'capo-prova'), before = person('agent', 'prima-prova'), after = person('agent', 'dopo-prova');
  const portal = add('portals', { slug: 'cambio', name: 'Portale Cambio', adapter: 'filament-report' });
  const portalAgency = add('agencies', { name: 'Agenzia Cambio', portal_id: portal });
  const portalAccount = add('portal_accounts', { user_id: after, portal_id: portal, username: 'dopo-portal', secret_enc: 'x' });
  const client = add('clients', { display_name: 'Passato', client_type: 'PRIVATE', assigned_agent_id: after });
  const today = localDay();
  const made: number[] = [];
  const contract = (status: string) => { made.push(add('contracts', { client_id: client, assigned_agent_id: after, supplier_name: 'ALFA', commodity: 'LUCE', status })); return made.at(-1)!; };
  const row = (user: number, c: number | null, gestore: string, stato: string, more: Record<string, string> = {}) =>
    add('portal_contracts', { user_id: user, portal_id: portal, line_key: `cambio-${user}-${gestore}`, contract_id: c, stato, gestore, tipologia: 'Luce', data_contratto: today, ...more });
  const both = (c: number, name: string, old: string, now: string) => { row(before, c, `${name}-prima`, old); row(after, c, `${name}-dopo`, now); };
  both(contract('KO'), 'ko', 'KO', 'KO');
  both(contract('ATTIVO'), 'ripresa', 'KO', 'Pagato');
  both(contract('IN_LAVORAZIONE'), 'aperta', 'In lavorazione', 'In lavorazione');
  both(contract('KO'), 'nostra', 'KO', 'Pagato');
  row(before, contract('KO'), 'solo-prima', 'KO');
  row(before, null, 'senza-1', 'KO'); row(after, null, 'senza-2', 'KO');
  row(before, null, 'aperta-senza-1', 'In lavorazione'); row(after, null, 'aperta-senza-2', 'In lavorazione');
  row(after, null, 'storno', 'Storno', { status_changed_at: new Date().toISOString(), data_contratto: localDay(-400) });
  row(after, null, 'storno-vecchio', 'Storno', { status_changed_at: `${localDay(-30)}T10:00:00.000Z`, data_contratto: localDay(-400) });
  row(after, null, 'storno-pay', 'Storno', { tipologia: 'Pay' });
  row(after, contract('ATTIVO'), 'storno-con-pratica', 'Storno');
  // Lo stesso cambiamento nei due portali, e una riga KO con il codice di prima, già sparita quando è arrivata la nuova
  sqlite.prepare("UPDATE portal_contracts SET previous_stato = 'In lavorazione', status_changed_at = ? WHERE portal_id = ? AND gestore IN ('ko-prima', 'ko-dopo')").run(new Date().toISOString(), portal);
  const renewed = contract('IN_LAVORAZIONE');
  row(after, renewed, 'codice-vecchio', 'KO', { pod_pdr: 'IT001E00000077', first_seen_at: '2026-01-01', last_seen_at: '2026-01-05' });
  row(after, renewed, 'codice-nuovo', 'In lavorazione', { pod_pdr: 'IT001E00000077', first_seen_at: '2026-01-10', last_seen_at: '2026-01-20' });
  const http = express().use('/dashboard', dashboardRouter).use('/portal', (await import('../src/routes/portal.js')).portalRouter).listen(0, '127.0.0.1');
  try {
    await new Promise((r) => { http.once('listening', r); });
    const get = async (token: string, url: string, scope = 'all') => (await fetch(`http://127.0.0.1:${(http.address() as { port: number }).port}${url.startsWith('/portal') ? '' : '/dashboard'}${url}`, { headers: { Authorization: `Bearer ${token}`, 'X-Wattly-Scope': scope } })).json() as Promise<any>;
    const listed = (t: any) => t.ko.map((k: any) => (k.source === 'portale' ? k.gestore : `pratica ${made.indexOf(k.contractId)}`)).sort();

    const all = await get('capo-prova', '/today');
    assert.deepEqual(listed(all), ['ko-dopo', 'pratica 3', 'senza-1', 'senza-2', 'solo-prima', 'storno']);
    assert.equal(all.openOnPortal, 4, 'la pratica aperta nei due portali conta una volta, le righe senza pratica tutte');
    assert.deepEqual(all.changes.map((c: any) => c.gestore), ['ko-dopo'], 'lo stesso cambio di stato una volta sola');
    // Pratiche dal portale: tutte le righe, quelle che non contano segnate; i numeri sono quelli di Oggi e ogni filtro ne elenca altrettante
    const list = async (q = '', who = 'capo-prova', scope = 'all') => get(who, `/portal/contracts${q}`, scope);
    const page = await list();
    const marked = page.rows.filter((r: any) => r.notCounted).map((r: any) => [r.gestore, r.notCounted, r.countedAgent]).sort();
    assert.deepEqual(marked, [['aperta-prima', 'agente', 'DOPO-PROVA'], ['codice-vecchio', 'codice', null], ['ko-prima', 'agente', 'DOPO-PROVA'], ['nostra-prima', 'agente', 'DOPO-PROVA'], ['ripresa-prima', 'agente', 'DOPO-PROVA']]);
    assert.deepEqual([page.rows.length - page.counts.totale, page.counts.escluse], [5, 5]);
    assert.deepEqual([page.counts.lavorazione, page.counts.ko], [all.openOnPortal, all.ko.filter((k: any) => k.source === 'portale' && k.stato === 'KO').length]);
    for (const g of ['ko', 'storno', 'lavorazione', 'fatturare', 'pagato', 'controllo', 'escluse']) assert.equal((await list(`?group=${g}`)).rows.length, page.counts[g], g);
    assert.deepEqual((await list('?group=escluse')).rows.map((r: any) => r.gestore).sort(), marked.map((m: any) => m[0]));
    const counts = await get('capo-prova', '/counts');
    assert.deepEqual([counts.ko, counts.koReversals], [all.koCount, 1]);
    const keys = S.scopeChoices(user(boss, true)).map((c) => c.key);
    const sums = [0, 0];
    for (const k of keys) {
      const t = await get('capo-prova', '/today', k);
      sums[0] += t.koCount; sums[1] += t.openOnPortal;
    }
    assert.deepEqual(sums, [all.koCount, all.openOnPortal], 'la somma delle voci è uguale a "Tutti"');

    // Chi non vede tutti i clienti vede le sue righe, come prima
    const old = await get('prima-prova', '/today');
    assert.deepEqual(old.ko.filter((k: any) => k.source === 'portale').map((k: any) => k.gestore).sort(), ['ko-prima', 'nostra-prima', 'ripresa-prima', 'senza-1', 'solo-prima']);
    assert.equal(old.openOnPortal, 2);
    assert.deepEqual(old.changes.map((c: any) => c.gestore), ['ko-prima']);
    const mine = await list('', 'prima-prova');
    assert.deepEqual([mine.rows.length, mine.counts.totale, mine.counts.lavorazione, mine.counts.escluse, mine.rows.some((r: any) => r.notCounted)], [7, 7, 2, 0, false]);
  } finally {
    http.close();
    sqlite.prepare('DELETE FROM portal_contracts WHERE portal_id = ?').run(portal);
    for (const id of made) sqlite.prepare('DELETE FROM contracts WHERE id = ?').run(id);
    sqlite.prepare('DELETE FROM clients WHERE id = ?').run(client);
    for (const id of [boss, before, after]) { sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); sqlite.prepare('DELETE FROM users WHERE id = ?').run(id); }
    sqlite.prepare('DELETE FROM portal_accounts WHERE id = ?').run(portalAccount);
    sqlite.prepare('DELETE FROM agencies WHERE id = ?').run(portalAgency);
    sqlite.prepare('DELETE FROM portals WHERE id = ?').run(portal);
  }
});

test('moduli: quelli del portale scelto e quelli a mano dei suoi fornitori', () => {
  const files = (k: string, who = user(1, true)) => (sqlite.prepare(`SELECT file_name f FROM modulistica_items WHERE 1=1${S.documentFilter(k, who)} ORDER BY id`).all() as Array<{ f: string }>).map((r) => r.f);
  assert.deepEqual(files(`a:${ids.agency}`), [`alfa-${ids.portal}`, 'alfa-null']);
  assert.deepEqual(files('diretti'), ['beta-null']);
  assert.deepEqual(files(`p:${ids.loose}`), []);
  assert.deepEqual(files('none'), ['gamma-null', 'null-null']);
  // Per un agente contano i suoi mandati diretti: Bruno non ne ha
  assert.deepEqual(files('diretti', user(ids.anna, false)), ['beta-null']);
  assert.deepEqual(files('diretti', user(ids.bruno, false)), []);
  assert.deepEqual(files('none', user(ids.bruno, false)), ['beta-null', 'gamma-null', 'null-null']);
  // Chi gestisce i mandati di tutti vede quelli diretti di tutti, anche nei documenti
  assert.deepEqual(files('diretti', manager(ids.bruno)), ['beta-null']);
});

test('portale usato da due agenzie: ciò che non è collegato a una pratica va alla prima attiva, e la somma resta il totale', () => {
  const portal = add('portals', { slug: 'condiviso', name: 'Portale Condiviso', adapter: 'filament-report' });
  const [first, second] = ['Condivisa Uno', 'Condivisa Due'].map((name) => add('agencies', { name, portal_id: portal, active: 1 }));
  const client = Number(sqlite.prepare('SELECT id FROM clients LIMIT 1').get()!.id);
  const mandate = add('agent_mandates', { user_id: ids.bruno, kind: 'AGENZIA', agency_id: second, supplier_id: null, status: 'ATTIVO' });
  const contract = add('contracts', { client_id: client, assigned_agent_id: ids.bruno, mandate_id: mandate, supplier_name: 'ALFA', commodity: 'LUCE', status: 'PAGATO' });
  const row = (c: number | null, amount: number) => add('portal_contracts', { user_id: ids.bruno, portal_id: portal, contract_id: c, stato: 'Pagato', tipologia: 'Luce', gestore: 'ALFA', provvigione: amount });
  const rows = [row(null, 0.1), row(contract, 0.2)];
  const item = add('modulistica_items', { supplier_slug: 'alfa', supplier_label: 'alfa', portal_id: portal, file_name: 'condiviso', category: 'CTE', folder_path: '' });
  const plan = add('commission_plans', { user_id: ids.bruno, portal_id: portal, gestore: 'ALFA' });
  const active = (a: number, b: number) => { for (const [id, on] of [[first, a], [second, b]]) sqlite.prepare('UPDATE agencies SET active = ? WHERE id = ?').run(on, id); };
  const paid = (id: number) => Math.round(affiliationFigures(ids.bruno).of(`a:${id}`).paid.amount * 100);
  const documents = (id: number) => count(`SELECT COUNT(*) n FROM modulistica_items WHERE id = ${item}${S.documentFilter(`a:${id}`, user(1, true))}`);
  // [attiva la prima, attiva la seconda] → a chi va ciò che non è collegato
  for (const [a, b, owner] of [[1, 1, first], [0, 1, second], [1, 0, first], [0, 0, first]]) {
    active(a, b);
    assert.deepEqual([paid(first), paid(second)], owner === first ? [10, 20] : [0, 30], `attive ${a} ${b}`);
    assert.deepEqual([documents(first), documents(second)], owner === first ? [1, 0] : [0, 1], `documenti, attive ${a} ${b}`);
    assert.equal(portalPlansOf(ids.bruno, () => ({})).find((p) => p.id === plan)?.origin, `a:${owner}`, `piani, attive ${a} ${b}`);
    const { total, of } = affiliationFigures(ids.bruno);
    const keys = S.scopeChoices(user(ids.bruno, false)).map((c) => c.key);
    assert.equal(keys.reduce((n, k) => n + Math.round(of(k).paid.amount * 100), 0), Math.round(total.paid.amount * 100));
    assert.equal(keys.includes(`a:${first}`), owner === first, 'nel selettore solo chi ha qualcosa');
  }
  for (const id of rows) sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(id);
  sqlite.prepare('DELETE FROM commission_plans WHERE id = ?').run(plan);
  for (const [table, id] of [['contracts', contract], ['agent_mandates', mandate], ['modulistica_items', item], ['agencies', first], ['agencies', second], ['portals', portal]] as const) sqlite.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
});

test('totali per portale: ogni riga è arrotondata al centesimo prima di sommare, come nel resto delle provvigioni', () => {
  const portal = add('portals', { slug: 'decimali', name: 'Portale Decimali', adapter: 'filament-report' });
  const rows = [['Luce', 10.004, ''], ['Luce', 10.004, ''], ['Pay', 0.004, ''], ['Pay', 0.004, ''], ['Altro', 0.004, ''], ['Altro', 0.004, ''], ['Gas', 5.004, 'archivio'], ['Gas', 5.004, 'archivio']]
    .map(([tipologia, provvigione, source_page]) => add('portal_contracts', { user_id: ids.bruno, portal_id: portal, contract_id: null, stato: 'Pagato', tipologia, gestore: 'ALFA', provvigione, source_page }));
  const t = portalTotals(null).find((x) => x.portale === 'Portale Decimali')!;
  assert.deepEqual([t.importo, t.energiaImporto, t.ridImporto, t.altroImporto, t.archivioImporto], [20, 20, 0, 0, 10]);
  for (const id of rows) sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(id);
  sqlite.prepare('DELETE FROM portals WHERE id = ?').run(portal);
});

test('righe del portale: «Non pagato» è in lavorazione e una riga RID vale come Pay, in elenco, conteggi, Oggi e totali', async () => {
  const express = (await import('express')).default;
  const { portalRouter } = await import('../src/routes/portal.js');
  const { dashboardRouter } = await import('../src/routes/dashboard.js');
  const portal = add('portals', { slug: 'stati', name: 'Portale Stati', adapter: 'filament-report' });
  const portalAgency = add('agencies', { name: 'Agenzia Stati', portal_id: portal });
  const admin = add('users', { full_name: 'Carla', username: 'carla-prova', role_id: Number(sqlite.prepare("SELECT id FROM roles WHERE slug = 'admin'").get()!.id), must_change_password: 0, active: 1 });
  const portalAccount = add('portal_accounts', { user_id: admin, portal_id: portal, username: 'carla-portal', secret_enc: 'x' });
  sqlite.prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, '2999-01-01', 'x')").run(crypto.createHash('sha256').update('righe').digest('hex'), admin);
  const now = new Date().toISOString();
  const rows = [['Power', 'Pagato', 100], ['Power', 'Non pagato', 10], ['Gas', 'Non ancora pagato', 20], ['Luce', 'Impagato', 40], ['Gas', 'Da Fatturare', 5], ['Power', 'Ko-Credito', 7], ['Power Ibrido', 'In Lavorazione', 1],
    ['Pay', 'Pagato', 2], ['RID', 'Pagato', 3], ['Rid', 'Ko', 4], ['Casa-Rid', 'In Lavorazione', 6]]
    .map(([tipologia, stato, provvigione], i) => add('portal_contracts', { user_id: admin, portal_id: portal, line_key: `stati-${i}`, contract_id: null, stato, tipologia, gestore: 'STATI', provvigione, previous_stato: 'x', status_changed_at: now, data_contratto: now.slice(0, 10) }));
  const http = express().use('/portal', portalRouter).use('/dashboard', dashboardRouter).listen(0, '127.0.0.1');
  try {
    await new Promise((r) => { http.once('listening', r); });
    const get = async (url: string) => (await fetch(`http://127.0.0.1:${(http.address() as { port: number }).port}${url}`, { headers: { Authorization: 'Bearer righe', 'X-Wattly-Scope': `a:${portalAgency}` } })).json() as Promise<any>;
    const amounts = async (query: string) => (await get(`/portal/contracts?${query}`)).rows.map((r: { provvigione: number }) => r.provvigione).sort((a: number, b: number) => a - b);
    assert.deepEqual(await amounts('group=pagato'), [100]);
    assert.deepEqual(await amounts('group=lavorazione'), [1, 10, 20, 40]);
    assert.deepEqual([await amounts('group=ko'), await amounts('group=fatturare')], [[7], [5]]);
    assert.equal((await amounts('includePay=1')).length, rows.length);
    assert.deepEqual((await get('/portal/contracts')).counts, { ko: 1, storno: 0, fatturare: 1, pagato: 1, lavorazione: 4, gestire: 1, controllo: 0, escluse: 0, totale: 7 });
    const today = await get('/dashboard/today');
    assert.deepEqual([today.koCount, today.changes.length, today.openOnPortal], [1, 7, 4]);
    const { paid, expected } = commissionSummary(admin);
    assert.deepEqual([paid, expected], [105, 82], 'provvigioni: anche le domiciliazioni, ognuna nel suo gruppo');
    const t = portalTotals(admin)[0];
    assert.deepEqual([t.rid, t.ridImporto, t.luce, t.gas, t.altro], [3, 11, 4, 2, 0]);
  } finally {
    http.close();
    for (const id of rows) sqlite.prepare('DELETE FROM portal_contracts WHERE id = ?').run(id);
    sqlite.prepare('DELETE FROM portal_accounts WHERE id = ?').run(portalAccount);
    sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin);
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(admin);
    sqlite.prepare('DELETE FROM agencies WHERE id = ?').run(portalAgency);
    sqlite.prepare('DELETE FROM portals WHERE id = ?').run(portal);
  }
});

test('scelta non valida rifiutata: non arriva mai all\'SQL', () => {
  assert.equal(S.parseScope(undefined), null);
  assert.equal(S.parseScope('all'), null);
  assert.equal(S.parseScope('a:12'), 'a:12');
  assert.equal(S.parseScope('diretti'), 'diretti');
  assert.equal(S.parseScope('d:7'), 'diretti', 'scelta di prima, con una voce per ogni mandato diretto');
  for (const bad of ["a:1' OR 1=1", 'a:', 'x:1', 'a:0', 'd:0', "d:1' OR 1=1", 'none;', 'diretti;']) assert.throws(() => S.parseScope(bad), /non valida/);
});

test('pagina Affiliazioni: ogni cifra divisa per provenienza dà il totale, al centesimo, per chi vede tutto e per ogni agente', () => {
  const mandate = (u: number, supplier: number) => add('agent_mandates', { user_id: u, kind: 'DIRETTO', agency_id: null, supplier_id: supplier, status: 'ATTIVO' });
  const [second, viaAgency] = [mandate(ids.bruno, ids.gamma), Number(sqlite.prepare('SELECT id FROM agent_mandates WHERE agency_id = ?').get(ids.agency)!.id)];
  const client = Number(sqlite.prepare('SELECT id FROM clients LIMIT 1').get()!.id);
  const contract = (u: number, m: number | null, status: string, expected: number | null) => add('contracts', { client_id: client, assigned_agent_id: u, mandate_id: m, supplier_name: 'GAMMA', commodity: 'GAS', status, commission_expected: expected });
  // Centesimi che in decimali non tornano (0,1 + 0,2) e un importo con tre decimali
  for (const amount of [0.1, 0.2, 33.335, 1.005]) { contract(ids.bruno, second, 'DA_FATTURARE', amount); contract(ids.anna, null, 'ATTIVO', amount); contract(ids.bruno, null, 'KO', amount); }
  contract(ids.anna, viaAgency, 'BOZZA', 50);
  add('portal_contracts', { user_id: ids.bruno, portal_id: ids.loose, contract_id: null, stato: 'KO', tipologia: 'Luce', gestore: 'ALFA', provvigione: 0.7 });
  const idle = add('agencies', { name: 'Agenzia Nuova', portal_id: null });
  add('agencies', { name: 'Agenzia Spenta', portal_id: null, active: 0 });
  for (const who of [user(1, true), user(ids.anna, false), user(ids.bruno, false)]) {
    const { id, permissions } = who as { id: number; permissions: string[] };
    const agent = permissions.length ? null : id;
    const { total, of, mandates } = affiliationFigures(agent);
    const keys = S.affiliationChoices(who).map((c) => c.key);
    assert.equal(keys.includes(`a:${idle}`), agent === null, 'agenzia attiva senza pratiche: la vede chi segue tutti');
    for (const f of ['paid', 'toInvoice', 'inProgress', 'ko'] as const) {
      assert.equal(keys.reduce((n, k) => n + Math.round(of(k)[f].amount * 100), 0), Math.round(total[f].amount * 100), `${f} di ${id}`);
      assert.equal(keys.reduce((n, k) => n + of(k)[f].rows, 0), total[f].rows, `righe ${f} di ${id}`);
    }
    assert.equal(keys.reduce((n, k) => n + of(k).contracts, 0), total.contracts);
    // Riepilogo: ogni provenienza è la somma dei suoi mandati e ogni mandato dei suoi fornitori; un agente vede solo mandati suoi, della stessa provenienza
    for (const k of keys) {
      const cents = (list: Array<{ figures: ReturnType<typeof of> }>) => [list.reduce((n, x) => n + x.figures.contracts, 0), ...(['paid', 'toInvoice', 'inProgress', 'ko', 'reversed'] as const).flatMap((f) => [list.reduce((n, x) => n + Math.round(x.figures[f].amount * 100), 0), list.reduce((n, x) => n + x.figures[f].rows, 0)])];
      assert.deepEqual(cents(mandates(k)), cents([{ figures: of(k) }]), `mandati di ${k} per ${id}`);
      for (const m of mandates(k)) {
        assert.deepEqual(cents(m.suppliers), cents([m]), `fornitori del mandato ${m.id} per ${id}`);
        const row = m.id === null ? null : sqlite.prepare("SELECT user_id AS u, CASE WHEN agency_id IS NULL THEN 'diretti' ELSE 'a:' || agency_id END AS k FROM agent_mandates WHERE id = ?").get(m.id) as { u: number; k: string };
        if (row) assert.deepEqual([row.k, agent === null || row.u === agent], [k, true], `mandato ${m.id} per ${id}`);
      }
    }
    // Stesse cifre del Riepilogo, in totale e per ogni scelta
    for (const k of [null, ...keys]) {
      const f = k ? of(k) : total;
      const s = commissionSummary(agent, k);
      assert.deepEqual([f.paid.amount, f.toInvoice.amount + f.inProgress.amount].map((n) => n.toFixed(2)), [s.paid, s.expected].map((n) => n.toFixed(2)), `Riepilogo ${k} di ${id}`);
    }
  }
  assert.deepEqual(affiliationFigures(null).of('diretti').toInvoice, { amount: 34.64, rows: 4 });
  assert.deepEqual(affiliationFigures(null).of(`a:${idle}`), { contracts: 0, paid: { amount: 0, rows: 0 }, toInvoice: { amount: 0, rows: 0 }, inProgress: { amount: 0, rows: 0 }, ko: { amount: 0, rows: 0 }, reversed: { amount: 0, rows: 0, last: null } });
  assert.deepEqual(affiliationFigures(null).of(`a:${ids.agency}`).inProgress.rows, 0, 'le bozze non contano');
});

test('Riepilogo: una riga di portale senza pratica va al mandato dell\'agente verso quell\'agenzia, o tra quelle senza mandato', () => {
  const agency = add('agencies', { name: 'Agenzia Righe', portal_id: add('portals', { slug: 'righe', name: 'Portale Righe', adapter: 'filament-report' }) });
  const portal = Number(sqlite.prepare('SELECT portal_id AS p FROM agencies WHERE id = ?').get(agency)!.p);
  const [con, senza] = ['con', 'senza'].map((n) => add('users', { full_name: n, username: `righe-${n}` }));
  const old = add('agent_mandates', { user_id: con, kind: 'AGENZIA', agency_id: agency, supplier_id: null, status: 'CESSATO' });
  const now = add('agent_mandates', { user_id: con, kind: 'AGENZIA', agency_id: agency, supplier_id: null, status: 'ATTIVO' });
  for (const u of [con, senza]) add('portal_contracts', { user_id: u, portal_id: portal, contract_id: null, stato: 'Pagato', tipologia: 'Luce', gestore: 'Mai Visto', provvigione: 10 });
  const parts = affiliationFigures(null).mandates(`a:${agency}`).map((m) => [m.id, m.figures.paid.amount, m.suppliers.map((s) => s.name)]);
  assert.deepEqual(parts.sort((a, b) => Number(b[0]) - Number(a[0])), [[now, 10, ['Mai Visto']], [null, 10, ['Mai Visto']]]);
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO' WHERE id = ?").run(now);
  assert.equal(affiliationFigures(con).mandates(`a:${agency}`)[0].id, old, 'senza uno attivo vale il primo');
});

test('pagina Affiliazioni: un mandato sospeso ha il suo spazio, uno cessato senza pratiche no', () => {
  const carla = add('users', { full_name: 'Carla', username: 'carla-prova' });
  const m = add('agent_mandates', { user_id: carla, kind: 'DIRETTO', agency_id: null, supplier_id: ids.beta, status: 'SOSPESO' });
  const keys = (who = user(carla, false)) => S.affiliationChoices(who).map((c) => c.key);
  assert.deepEqual(keys(), ['diretti']);
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO' WHERE id = ?").run(m);
  assert.deepEqual(keys(), []);
  assert.ok(keys(manager(carla)).includes(`a:${ids.agency}`), 'chi gestisce i mandati vede tutte le agenzie attive');
  assert.equal(affiliationFigures(carla).total.contracts, 0, 'ma le cifre restano le sue');
});
