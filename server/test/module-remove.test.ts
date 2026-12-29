// Che cosa si elimina con un modulo e che cosa resta: fornitori usati e no, file in comune o fuori posto, collegamenti, errori a metà.
// Cartella temporanea, dati inventati: si elimina solo lì dentro.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_elimina_'));
const dir = path.join(root, 'dati');
process.env.APP_DATA_DIR = dir;
const { DATA_DIR, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { activeModules } = await import('../src/plugins/index.js');
const { settleAtStart } = await import('../src/services/modules/module-change.js');
const { modulesWithData, previewRemoval, removeModule } = await import('../src/services/modules/module-remove.js');

type Value = string | number | null;
/** Riga con i soli campi detti e, per quelli obbligatori che mancano, un valore qualunque. */
function add(table: string, known: Record<string, Value>): number {
  const cols = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>)
    .filter((c) => c.name in known || (c.notnull && c.dflt_value === null && !c.pk)).map((c): [string, Value] => [c.name, c.name in known ? known[c.name] : /INT|REAL/.test(c.type) ? 1 : c.name.endsWith('_at') ? '2026-01-10T08:00:00.000Z' : 'prova']);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${cols.map(([n]) => n).join()}) VALUES (${cols.map(() => '?').join()})`).run(...cols.map(([, v]) => v)).lastInsertRowid);
}
const rows = (query: string) => sqlite.prepare(query).all().map((r) => Object.values(r));
const at = (...p: string[]) => path.join(dir, ...p);
const put = (file: string, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const remove = (id: string) => removeModule(id, previewRemoval(id).check, () => {});
const supplier = (slug: string, more: Record<string, Value> = {}) => add('suppliers', { slug, name: slug.toUpperCase(), rules_json: `{"slug":"${slug}","maxAgeYears":70}`, module_id: 'uno', ...more });
const portal = (more: Record<string, Value> = {}) => add('portals', { slug: `p${rows('SELECT COUNT(*) FROM portals')[0][0]}`, name: 'Portale Uno', base_url: 'https://uno.example.com', adapter: 'tipo-uno', module_id: 'uno', ...more });
const program = (id: string) => { put(at('moduli', id, 'modulo.json'), JSON.stringify({ id, name: `Modulo ${id}`, version: '1.0.0', wattly: '1.0.0' })); put(at('moduli', id, 'index.js'), 'export default {};'); };
const noTemp = () => !fs.existsSync(at('importazione')) || !fs.readdirSync(at('importazione')).length;

let user = 0;
before(async () => {
  assert.equal(DATA_DIR, dir);
  await initDatabase();
  user = Number(rows('SELECT id FROM users LIMIT 1')[0][0]);
});
after(() => { sqlite.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
beforeEach(() => {
  for (const t of ['contracts', 'clients', 'agent_mandates', 'agencies', 'portals', 'suppliers', 'removed_suppliers', 'modulistica_items', 'territorial_rules', 'modules', 'portal_sync_runs', 'supplier_logos']) sqlite.exec(`DELETE FROM ${t}`);
  for (const d of ['moduli', 'modulistica', 'portale', 'uploads']) { fs.rmSync(at(d), { recursive: true, force: true }); fs.mkdirSync(at(d)); }
  activeModules.length = 0;
});

test('un fornitore usato resta e diventa dell\'utente, con regole, zone e documenti; gli altri se ne vanno senza lasciare il segno di eliminati', async () => {
  program('uno');
  const client = add('clients', { assigned_agent_id: user });
  const agency = add('agencies', { name: 'Agenzia Prova' });
  const mandate = add('agent_mandates', { user_id: user, supplier_id: null, agency_id: agency });
  add('contracts', { client_id: client, assigned_agent_id: user, supplier_id: supplier('pratica') });
  add('agent_mandates', { user_id: user, supplier_id: supplier('mandato') });
  add('mandate_codes', { mandate_id: mandate, supplier_id: supplier('codice') });
  add('mandate_plans', { mandate_id: mandate, supplier_id: supplier('piano') });
  add('mandate_levels', { mandate_id: mandate, supplier_id: supplier('livello') });
  sqlite.prepare('UPDATE clients SET consenso_marketing_fornitore_id = ?').run(supplier('consenso'));
  const unused = supplier('nessuno');
  const ids = new Map(rows('SELECT slug, id FROM suppliers') as Array<[string, number]>);
  add('agency_suppliers', { agency_id: agency, supplier_id: unused });
  for (const slug of ['pratica', 'nessuno']) {
    add('territorial_rules', { supplier_slug: slug });
    add('affiliation_supplier_rules', { supplier_id: ids.get(slug)!, agency_id: null });
    add('supplier_module_rules', { supplier_id: ids.get(slug)!, module_id: 'uno', rules_json: '{}', hand_json: '{}' });
    add('modulistica_items', { supplier_slug: slug, file_name: `${slug}.pdf`, local_path: `a/${slug}.pdf` });
    add('supplier_logos', { slug, origin: 'MANUALE' });
    put(at('modulistica', 'a', `${slug}.pdf`));
  }
  put(at('uploads', 'fornitori', 'visura.pdf'), 'anagrafica');
  add('record_files', { supplier_id: unused, stored_path: 'fornitori/visura.pdf' });
  // Dell'utente, ma con le regole del modulo; di un altro modulo; inserito a mano
  add('supplier_module_rules', { supplier_id: supplier('mio', { module_id: null }), module_id: 'uno', rules_json: '{}', hand_json: '{}' });
  add('supplier_module_rules', { supplier_id: supplier('altrui', { module_id: 'due' }), module_id: 'due', rules_json: '{}', hand_json: '{}' });
  const rules = () => rows("SELECT slug, rules_json FROM suppliers WHERE slug <> 'nessuno' ORDER BY slug");
  const kept = rules();
  const others = () => ['clients', 'contracts', 'agencies', 'agent_mandates', 'mandate_codes', 'mandate_plans', 'mandate_levels'].map((t) => rows(`SELECT * FROM ${t}`));
  const were = others();

  const seen = previewRemoval('uno');
  assert.deepEqual([rows('SELECT COUNT(*) FROM suppliers')[0][0], fs.existsSync(at('moduli', 'uno'))], [9, true], 'il riepilogo non cambia niente');
  assert.deepEqual(seen.counts, { accounts: 0, rows: 0, plans: 0, documents: 2, agencyRules: 1, zones: 1, suppliers: 1, portals: 0 });
  assert.deepEqual(seen.kept, ['CODICE', 'CONSENSO', 'LIVELLO', 'MANDATO', 'PIANO', 'PRATICA']);
  await remove('uno');

  assert.deepEqual(rules(), kept);
  assert.deepEqual(others(), were);
  assert.deepEqual(rows('SELECT slug, module_id FROM suppliers WHERE module_id IS NOT NULL'), [['altrui', 'due']]);
  assert.deepEqual(rows('SELECT module_id FROM supplier_module_rules'), [['due']]);
  assert.deepEqual(['territorial_rules', 'modulistica_items'].map((t) => rows(`SELECT supplier_slug FROM ${t}`)), [[['pratica']], [['pratica']]]);
  assert.deepEqual([rows('SELECT supplier_id FROM affiliation_supplier_rules'), rows('SELECT slug FROM supplier_logos')], [[[ids.get('pratica')!]], [['pratica']]]);
  assert.deepEqual([rows('SELECT * FROM removed_suppliers'), rows('SELECT * FROM record_files'), modulesWithData()], [[], [], ['due']]);
  assert.deepEqual([fs.readdirSync(at('modulistica', 'a')), fs.readdirSync(at('moduli'))], [['pratica.pdf'], []]);
  assert.equal(fs.readFileSync(at('uploads', '_eliminati', 'fornitori', 'visura.pdf'), 'utf8'), 'anagrafica');
  assert.ok(noTemp());
});

test('portali con tutto ciò che è loro; l\'agenzia resta senza portale; un altro portale non si tocca', async () => {
  const [mine, other] = [portal(), portal({ module_id: 'due', adapter: 'tipo-due' })];
  for (const p of [mine, other]) {
    add('portal_accounts', { portal_id: p, user_id: user });
    add('portal_contracts', { portal_id: p, user_id: user, line_key: 'a', contract_id: null, client_id: null, check_contract_id: null });
    add('commission_plans', { portal_id: p, user_id: user });
    add('portal_sync_runs', { portal_id: p, user_id: user });
    add('modulistica_items', { portal_id: p, file_name: 'a.pdf' });
    add('agencies', { name: `Agenzia ${p}`, portal_id: p });
  }
  assert.deepEqual((await remove('uno')).counts, { accounts: 1, rows: 1, plans: 1, documents: 1, agencyRules: 0, zones: 0, suppliers: 0, portals: 1 });
  for (const t of ['portal_accounts', 'portal_contracts', 'commission_plans', 'portal_sync_runs', 'modulistica_items']) assert.deepEqual(rows(`SELECT portal_id FROM ${t}`), [[other]], t);
  assert.deepEqual(rows('SELECT portal_id FROM agencies ORDER BY id'), [[null], [other]]);
});

test('file: solo quelli veri dentro la loro cartella e che nessuna riga rimasta usa', async () => {
  const p = portal();
  const outside = path.join(root, 'fuori');
  put(path.join(outside, 'segreto.pdf'), 'fuori');
  put(at('.chiave-finta'), 'chiave');
  fs.symlinkSync(outside, at('modulistica', 'ponte'), 'junction');
  fs.mkdirSync(at('modulistica', 'cartella'));
  for (const f of ['suo.pdf', 'comune.pdf', 'cartella/dentro.pdf']) put(at('modulistica', f));
  put(at('portale', 'piano.pdf'));
  // Le ultime due righe sono dello stesso file
  for (const f of ['../.chiave-finta', path.join(outside, 'segreto.pdf'), 'ponte/segreto.pdf', 'cartella', 'manca.pdf', 'comune.pdf', 'suo.pdf', './suo.pdf']) add('modulistica_items', { portal_id: p, local_path: f });
  add('modulistica_items', { portal_id: null, supplier_slug: null, local_path: 'COMUNE.pdf' });
  add('commission_plans', { portal_id: p, user_id: user, pdf_path: 'piano.pdf' });
  await remove('uno');
  assert.deepEqual([fs.readdirSync(at('modulistica')).sort(), fs.readdirSync(at('portale'))], [['cartella', 'comune.pdf', 'ponte'], []]);
  assert.deepEqual([fs.readFileSync(path.join(outside, 'segreto.pdf'), 'utf8'), fs.readFileSync(at('.chiave-finta'), 'utf8'), fs.existsSync(at('modulistica', 'cartella', 'dentro.pdf'))], ['fuori', 'chiave', true]);
});

test('cartella del modulo che è una giunzione, o che ne contiene: si toglie il collegamento, non ciò a cui porta', async () => {
  const target = path.join(root, 'sorgenti');
  put(path.join(target, 'modulo.json'), JSON.stringify({ id: 'uno', name: 'Modulo uno', version: '1.0.0', wattly: '1.0.0' }));
  put(path.join(target, 'src', 'index.js'));
  fs.symlinkSync(target, at('moduli', 'uno'), 'junction');
  program('due');
  fs.symlinkSync(target, at('moduli', 'due', 'dentro'), 'junction');
  const whole = () => fs.readdirSync(target, { recursive: true }).map(String).sort();
  const were = whole();
  await remove('uno');
  assert.deepEqual([fs.readdirSync(at('moduli')), whole()], [['due'], were]);
  await remove('due');
  assert.deepEqual([fs.readdirSync(at('moduli')), whole(), noTemp()], [[], were, true]);
});

test('id strani o sconosciuti: non trovato, e accanto ai moduli non si tocca niente', () => {
  program('uno');
  program('node_modules');
  put(at('moduli', 'package.json'), '{}');
  // Non è un modulo, o è la copia di un altro: possono essere cose dell'utente
  put(at('moduli', 'appunti', 'nota.txt'));
  put(at('moduli', 'copia', 'modulo.json'), JSON.stringify({ id: 'uno', name: 'Modulo uno', version: '1.0.0', wattly: '1.0.0' }));
  for (const id of ['', '.', '..', '../modulistica', '..\\uploads', 'uno/..', 'UNO', 'uno ', 'uno.', 'node_modules', 'package.json', 'C:', 'nul', 'altro', 'appunti', 'copia', '__proto__', 'uno\n']) {
    assert.throws(() => previewRemoval(id), { status: 404 }, JSON.stringify(id));
  }
  assert.deepEqual(fs.readdirSync(at('moduli')).sort(), ['appunti', 'copia', 'node_modules', 'package.json', 'uno']);
});

test('acceso o ancora in funzione: rifiutato', async () => {
  program('uno');
  add('modules', { id: 'uno', enabled: 1 });
  await assert.rejects(removeModule('uno', 'x', () => {}), { status: 409, message: /acceso/ });
  sqlite.exec('UPDATE modules SET enabled = 0');
  activeModules.push({ id: 'uno', name: 'Modulo uno', version: '1.0.0', plugin: {} });
  await assert.rejects(removeModule('uno', 'x', () => {}), { status: 409, message: /resta in funzione/ });
  assert.ok(fs.existsSync(at('moduli', 'uno', 'index.js')));
});

test('riepilogo vecchio, password sbagliata, copia non riuscita: niente cambia', async () => {
  program('uno');
  const s = supplier('nessuno');
  const { check } = previewRemoval('uno');
  // Stesse quantità, ma un'altra riga
  sqlite.prepare('DELETE FROM suppliers WHERE id = ?').run(s);
  supplier('nessuno');
  let asked = 0;
  await assert.rejects(removeModule('uno', check, () => { asked++; }), { status: 409, details: { code: 'RIEPILOGO_CAMBIATO' } });
  assert.equal(asked, 0, 'la password non si chiede per un riepilogo vecchio');
  await assert.rejects(removeModule('uno', previewRemoval('uno').check, () => { throw new Error('sbagliata'); }), /sbagliata/);
  fs.rmSync(`${dir}_backup`, { recursive: true, force: true });
  fs.writeFileSync(`${dir}_backup`, 'un file al posto della cartella');
  await assert.rejects(remove('uno'), { status: 500, message: /non si elimina niente/ });
  fs.rmSync(`${dir}_backup`);
  assert.deepEqual([rows('SELECT slug, module_id FROM suppliers'), fs.existsSync(at('moduli', 'uno', 'index.js'))], [[['nessuno', 'uno']], true]);
});

test('cartella del modulo in uso: righe e file tornano com\'erano, poi si riprova', { skip: process.platform !== 'win32' && 'solo Windows blocca una cartella in uso' }, async () => {
  program('uno');
  const p = portal();
  add('modulistica_items', { portal_id: p, local_path: 'a.pdf' });
  put(at('modulistica', 'a.pdf'));
  const open = fs.openSync(at('moduli', 'uno', 'index.js'), 'r');
  try { await assert.rejects(remove('uno'), { status: 409, message: /in uso/ }); } finally { fs.closeSync(open); }
  assert.deepEqual([rows('SELECT COUNT(*) FROM modulistica_items'), rows('SELECT COUNT(*) FROM portals'), fs.existsSync(at('modulistica', 'a.pdf')), fs.existsSync(at('moduli', 'uno', 'index.js')), noTemp()], [[[1]], [[1]], true, true, true]);
  await remove('uno');
  assert.deepEqual([fs.readdirSync(at('modulistica')), fs.readdirSync(at('moduli'))], [[], []]);
});

test('senza la cartella si eliminano i dati; all\'avvio un collegamento rimasto tra i file provvisori non porta altrove', async () => {
  supplier('nessuno');
  assert.deepEqual(modulesWithData(), ['uno']);
  const seen = await remove('uno');
  assert.deepEqual([seen.folder, seen.counts.suppliers, modulesWithData()], [false, 1, []]);
  const target = path.join(root, 'intatta');
  put(path.join(target, 'a.txt'));
  fs.mkdirSync(at('importazione', 'x'), { recursive: true });
  fs.symlinkSync(target, at('importazione', 'x', 'modulo'), 'junction');
  await settleAtStart();
  assert.deepEqual([fs.existsSync(at('importazione')), fs.readdirSync(target)], [false, ['a.txt']]);
});
