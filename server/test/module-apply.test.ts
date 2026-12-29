// Che cosa entra di un file importato e che cosa resta fuori: fornitori propri, agenzie che mancano, portali di altri, password, righe e pratiche.
// Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_applica_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyContent } = await import('../src/services/modules/module-apply.js');
const { agentKey, readContent } = await import('../src/services/modules/module-content.js');
const { decryptSecret, encryptSecret } = await import('../src/services/system/secrets.js');
type Groups = Partial<Record<'regole' | 'documenti' | 'impostazioni' | 'pratiche' | 'accesso', object>>;

const DAY = '2026-01-10T08:00:00.000Z';
const REF = { n: 1, adapter: 'tipo-uno' };
const AGENT = { name: 'Anna Prova', email: 'anna@example.com' };
type Value = string | number | null;
/** Riga con i soli campi detti e, per quelli obbligatori che mancano, un valore qualunque. */
function add(table: string, known: Record<string, Value>): number {
  const cols = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>)
    .filter((c) => c.name in known || (c.notnull && c.dflt_value === null && !c.pk)).map((c): [string, Value] => [c.name, c.name in known ? known[c.name] : /INT|REAL/.test(c.type) ? 1 : c.name.endsWith('_at') ? DAY : 'prova']);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${cols.map(([n]) => n).join()}) VALUES (${cols.map(() => '?').join()})`).run(...cols.map(([, v]) => v)).lastInsertRowid);
}
const rows = (query: string) => sqlite.prepare(query).all().map((r) => Object.values(r));
function apply(groups: Groups, keep: 'mine' | 'file' = 'mine', agents = new Map([[agentKey(AGENT), agent]])) {
  const file = { manifest: { id: 'uno', name: 'Modulo uno', version: '1.0.0', wattly: '1.0.0', description: '' }, hashes: new Map<string, string>(), bytes: new Map<string, number>(), groups: new Map(Object.entries(groups)) as never };
  return applyContent('Modulo uno', file, readContent(file), { groups: Object.keys(groups) as never, keep, agents }, admin, { place: () => 'x', drop: () => {} }, new Map());
}
const left = (o: ReturnType<typeof apply>) => o.left.map((x) => [x.why, x.n, ...x.names]);
const RULES = { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 };
const supplier = (slug: string, name: string, more: object = {}) => ({ slug, name, category: 'x', priority_rank: 5, is_active_mandate: 1, notes: null, rules: RULES, module: null, agencies: [], zones: [], ...more });
const settings = (more: object = {}) => ({ portals: [{ portal: REF, name: 'Portale Uno', base_url: 'https://uno.example.com', active: 1, config: {}, schedule: { enabled: false, hour: 7 }, agencies: [], ...more }], plans: [] });
const line = (key: string, more: object = {}) => ({ portal: REF, agent: AGENT, line_key: key, contract_code: key, tipologia: 'Luce', pod_pdr: 'IT001E12345678', first_seen_at: DAY, last_seen_at: DAY, ...more });

let admin = 0;
let agent = 0;
before(async () => {
  await initDatabase();
  admin = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  const role = (sqlite.prepare("SELECT id FROM roles WHERE slug = 'agent'").get() as { id: number }).id;
  agent = add('users', { username: 'anna', email: AGENT.email, role_id: role, full_name: 'Anna Prova' });
});
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
beforeEach(() => { sqlite.exec('DELETE FROM contracts; DELETE FROM clients; DELETE FROM agencies; DELETE FROM portals; DELETE FROM suppliers; DELETE FROM removed_suppliers; DELETE FROM modulistica_items'); });

test('fornitori: quelli propri, di un altro modulo o eliminati restano com\'erano, senza doppioni', () => {
  add('suppliers', { slug: 'mio', name: 'Mio', rules_json: '{}' });
  add('suppliers', { slug: 'altro', name: 'Altro', rules_json: '{}', module_id: 'due' });
  add('suppliers', { slug: 'stesso-nome', name: 'NOME UGUALE', rules_json: '{}' });
  add('removed_suppliers', { slug: 'tolto' });
  const o = apply({ regole: { suppliers: [supplier('mio', 'Mio'), supplier('altro', 'Altro'), supplier('nuovo-codice', 'Nome uguale'), supplier('tolto', 'Tolto'), supplier('nuovo', 'Nuovo')] } }, 'file');
  assert.deepEqual(rows('SELECT slug, module_id, rules_json = \'{}\' FROM suppliers ORDER BY slug'), [['altro', 'due', 1], ['mio', null, 1], ['nuovo', 'uno', 0], ['stesso-nome', null, 1]]);
  assert.deepEqual(left(o), [['ownSuppliers', 3, 'Mio', 'Altro', 'Nome uguale'], ['removedSuppliers', 1, 'Tolto']]);
});

test('agenzia che qui non c\'è, o con un nome che hanno in due: regole, zone e abbinamenti restano fuori; nessuna agenzia nuova', () => {
  for (const name of ['Doppia', 'doppia', 'Una']) add('agencies', { name });
  const zone = { direct: 0, rule_kind: 'comuni', comune_display: 'Comune', servizio_ee: null, servizio_gas: null };
  const o = apply({
    regole: { suppliers: [supplier('nuovo', 'Nuovo', { agencies: ['Manca', 'Doppia', 'UNA'].map((agency) => ({ agency, direct: 0, rules: { maxAgeYears: 70 } })), zones: ['Manca', 'Una'].map((agency) => ({ ...zone, agency })) })] },
    impostazioni: settings({ agencies: ['Una', 'Manca'] })
  });
  assert.deepEqual(rows('SELECT a.name FROM affiliation_supplier_rules r JOIN agencies a ON a.id = r.agency_id'), [['Una']]);
  assert.deepEqual(rows('SELECT a.name FROM territorial_rules z JOIN agencies a ON a.id = z.agency_id'), [['Una']]);
  assert.deepEqual(rows('SELECT a.name, p.name AS portal FROM agencies a LEFT JOIN portals p ON p.id = a.portal_id ORDER BY a.id'), [['Doppia', null], ['doppia', null], ['Una', 'Portale Uno']]);
  assert.deepEqual(left(o), [['agencies', 4, 'Manca', 'Doppia']]);
});

test('portale di un altro modulo e agenzia di un altro portale: non si toccano', () => {
  add('portals', { slug: 'p', name: 'Portale Uno', base_url: 'https://uno.example.com', adapter: 'tipo-uno', module_id: 'due' });
  const before_ = rows('SELECT * FROM portals');
  assert.deepEqual(left(apply({ impostazioni: settings(), pratiche: { rows: [line('a')] } }, 'file')), [['otherModule', 1, 'Portale Uno']]);
  assert.deepEqual([rows('SELECT * FROM portals'), rows('SELECT * FROM portal_contracts')], [before_, []]);
  sqlite.exec('DELETE FROM portals');
  const other = add('portals', { slug: 'q', name: 'Altro', base_url: 'https://q.example.com', adapter: 'tipo-due' });
  add('agencies', { name: 'Una', portal_id: other });
  assert.deepEqual(left(apply({ impostazioni: settings({ agencies: ['Una'] }) }, 'file')), [['agencyTaken', 1, 'Una']]);
  assert.deepEqual(rows('SELECT portal_id FROM agencies'), [[other]]);
});

test('password del portale: solo per lo stesso sito; se il sito qui cambia, quelle salvate si tolgono', () => {
  const portal = add('portals', { slug: 'p', name: 'Portale Uno', base_url: 'https://mio.example.com', adapter: 'tipo-uno', config_json: '{}' });
  const accesso = { accounts: [{ portal: REF, site: 'https://uno.example.com', username: 'dal-file', auto_sync: 1, password: 'dal-file' }] };
  assert.deepEqual(left(apply({ accesso })), [['site', 1, 'Portale Uno']]);
  assert.deepEqual(rows('SELECT user_id, username, secret_enc, auto_sync FROM portal_accounts'), [[admin, 'dal-file', null, 0]]);

  sqlite.prepare('UPDATE portal_accounts SET username = ?, secret_enc = ?').run('mio', encryptSecret('mia'));
  add('portal_accounts', { user_id: agent, portal_id: portal, username: 'collega', secret_enc: encryptSecret('sua') });
  apply({ accesso }, 'file');
  assert.equal(rows('SELECT username FROM portal_accounts ORDER BY id')[0][0], 'mio');

  const o = apply({ impostazioni: settings(), accesso }, 'file');
  assert.deepEqual(left(o), [['passwords', 2, 'Portale Uno']]);
  const [mine, theirs] = rows('SELECT username, secret_enc FROM portal_accounts ORDER BY id');
  assert.deepEqual([mine[0], decryptSecret(mine[1] as string), ...theirs], ['dal-file', 'dal-file', 'collega', null]);
});

test('righe: pratica con lo stesso codice e la stessa fornitura, dei propri clienti, non di un altro portale; mai due righe sulla stessa', () => {
  const other = add('portals', { slug: 'q', name: 'Altro', base_url: 'https://q.example.com', adapter: 'tipo-due' });
  const [mine, others] = [agent, admin].map((id) => add('clients', { assigned_agent_id: id }));
  const contract = (code: string, commodity: string, client = mine) => add('contracts', { client_id: client, assigned_agent_id: agent, supplier_id: null, commodity, crm_contract_code: code });
  const [ok, dual, taken] = [contract('ok', 'LUCE'), contract('dual', 'DUAL'), contract('di-altri', 'LUCE')];
  contract('gas', 'GAS');
  contract('collega', 'LUCE', others);
  add('portal_contracts', { portal_id: other, user_id: agent, line_key: 'z', contract_id: taken, client_id: mine });
  const gas = { tipologia: 'Gas', pod_pdr: '00881234567890' };
  const o = apply({ pratiche: { rows: [line('ok'), line('ok-2', { contract_code: 'ok' }), line('dual'), line('dual-gas', { contract_code: 'dual', ...gas }), line('dual-luce', { contract_code: 'dual' }), line('gas'), line('collega'), line('di-altri'),
    line('manca'), line('senza', { contract_code: null }), line('altro-servizio', { contract_code: 'ok', tipologia: 'Fibra' })] } });
  assert.deepEqual(rows(`SELECT line_key, contract_id, client_id FROM portal_contracts WHERE portal_id <> ${other} AND (contract_id IS NOT NULL OR client_id IS NOT NULL) ORDER BY id`), [['ok', ok, mine], ['dual', dual, mine], ['dual-gas', dual, mine]]);
  assert.deepEqual(left(o), [['unlinked', 8]]);
  assert.deepEqual(rows('SELECT COUNT(*) FROM contracts'), [[5]]);
});

test('agente non abbinato: le sue righe restano fuori; pratica eliminata a mano: la riga non se ne cerca un\'altra', () => {
  assert.deepEqual(left(apply({ pratiche: { rows: [line('a'), line('b')] } }, 'mine', new Map())), [['agents', 2, 'Anna Prova']]);
  assert.deepEqual(rows('SELECT * FROM portal_contracts'), []);
  const portal = (rows('SELECT id FROM portals')[0] as number[])[0];
  const client = add('clients', { assigned_agent_id: agent });
  add('contracts', { client_id: client, assigned_agent_id: agent, supplier_id: null, commodity: 'LUCE', crm_contract_code: 'a' });
  add('portal_contracts', { portal_id: portal, user_id: agent, line_key: 'a', client_id: client, contract_code: 'a' });
  apply({ pratiche: { rows: [line('a', { stato: 'OK' })] } }, 'file');
  assert.deepEqual(rows('SELECT contract_id, client_id, stato FROM portal_contracts'), [[null, client, 'OK']]);
});

test('documenti: tipo non accettato e codice già di un altro portale restano fuori', () => {
  const other = add('portals', { slug: 'q', name: 'Altro', base_url: 'https://q.example.com', adapter: 'tipo-due' });
  add('modulistica_items', { portal_id: other, remote_file_id: 'r1', file_name: 'suo.pdf' });
  const doc = { portal: REF, supplier_label: 'x', supplier_slug: null, folder_path: '', category: 'CTE', size_kb: 1, offer_status: 'x', synced_at: DAY };
  const file = { manifest: { id: 'uno', name: 'Modulo uno', version: '1.0.0', wattly: '1.0.0', description: '' }, hashes: new Map([['file/000001', 'x']]), bytes: new Map([['file/000001', 1]]),
    groups: new Map([['documenti', { documents: [{ ...doc, file_name: 'programma.exe', file: 'file/000001' }, { ...doc, file_name: 'b.pdf', remote_file_id: 'r1' }, { ...doc, file_name: 'c.pdf', file: 'file/000001' }] }]]) as never };
  const placed: string[] = [];
  const o = applyContent('Modulo uno', file, readContent(file), { groups: ['documenti'], keep: 'file', agents: new Map() }, admin, { place: (e, base, name) => { placed.push(`${base} ${e} ${name}`); return 'x/c.pdf'; }, drop: () => {} }, new Map());
  assert.deepEqual([placed, left(o)], [['modulistica file/000001 c.pdf'], [['fileType', 1, 'programma.exe'], ['otherPortal', 1, 'b.pdf']]]);
  assert.deepEqual(rows('SELECT file_name FROM modulistica_items ORDER BY id'), [['suo.pdf'], ['c.pdf']]);
});

test('una chiave __proto__ nei dati non cambia nessun oggetto', () => {
  const rules = JSON.parse(JSON.stringify(RULES).replace('{', '{"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}},')) as object;
  apply({ regole: { suppliers: [supplier('nuovo', 'Nuovo', { rules })] } });
  assert.equal(({} as { admin?: boolean }).admin, undefined);
  assert.ok(!/proto|constructor|admin"/.test(String(rows('SELECT rules_json FROM suppliers')[0][0])));
});
