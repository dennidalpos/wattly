// Che cosa si vede con i moduli: accesi, spenti, guasti, con la cartella sparita. Moduli e dati inventati, cartella temporanea, caricamento vero.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_visibili_'));
process.env.APP_DATA_DIR = dir;
delete process.env.WATTLY_NO_PRIVATE;
const { MODULES_DIR, sqlite } = await import('../src/db/connection.js');
const { activeModules } = await import('../src/plugins/index.js');
const { failureOf, setModuleEnabled } = await import('../src/plugins/loader.js');
const { initDatabase } = await import('../src/db/init.js');
const { SCHEMA_SQL } = await import('../src/db/schema-sql.js');
const { applyVersionedMigrations } = await import('../src/db/versions.js');
const { ensureRoles } = await import('../src/services/system/permissions.js');
const { visibleDocument, visiblePortal, visibleSupplier } = await import('../src/services/modules/module-scope.js');

const NOW = '2026-12-01T00:00:00.000Z';
const RULES = '{ allowedProfiles: ["PRIVATE"], allowedOperations: ["SWITCH"] }';
function put(id: string, suppliers: string[], extra = ''): void {
  const folder = path.join(MODULES_DIR, id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'modulo.json'), JSON.stringify({ id, name: `Modulo ${id}`, version: '1.0.0', wattly: '1.0.0' }));
  fs.writeFileSync(path.join(folder, 'index.js'), `${extra}
export default { suppliers: [${suppliers.map((s) => `{ slug: '${s}', name: 'Fornitore ${s}', rules: ${RULES} }`).join(', ')}],
  portal: { adapter: 'finto-${id}', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => ({}), getJob: () => undefined } };`);
}
const supplier = (slug: string, moduleId: string | null) => {
  const id = Number(sqlite.prepare("INSERT INTO suppliers (slug, name, rules_json, module_id, updated_at) VALUES (?, ?, '{}', ?, ?)").run(slug, slug, moduleId, NOW).lastInsertRowid);
  if (moduleId) sqlite.prepare("INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, hand_json, updated_at) VALUES (?, ?, '{}', '{}', ?)").run(id, moduleId, NOW);
};
const portal = (adapter: string) => Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, created_at, updated_at) VALUES (?, ?, 'https://portale.example.com', ?, ?, ?)").run(adapter, adapter, adapter, NOW, NOW).lastInsertRowid);
const document = (name: string, slug: string | null, portalId: number | null) => {
  sqlite.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, portal_id) VALUES ('x', ?, '', ?, 'CTE', ?, ?)").run(slug, name, NOW, portalId);
};
const names = (query: string): string[] => (sqlite.prepare(query).all() as Array<{ n: string }>).map((r) => r.n);
const suppliers = () => names(`SELECT slug AS n FROM suppliers s WHERE ${visibleSupplier()} ORDER BY slug`);
const portals = () => names(`SELECT adapter AS n FROM portals p WHERE ${visiblePortal()} ORDER BY adapter`);
const documents = () => names(`SELECT file_name AS n FROM modulistica_items WHERE ${visibleDocument()} ORDER BY file_name`);

before(async () => {
  put('acceso', ['di-acceso', 'in-due']);
  put('guasto', ['di-guasto', 'in-due'], 'throw new Error("rotto");');
  put('spento', ['di-spento']);
  put('sparito', ['di-sparito']);
  // Le tabelle servono prima di accendere i moduli; quelli accesi si caricano con initDatabase, più sotto
  applyVersionedMigrations(() => { sqlite.exec(SCHEMA_SQL); ensureRoles(); });
  for (const id of ['acceso', 'guasto', 'sparito']) setModuleEnabled(id, true);
  fs.rmSync(path.join(MODULES_DIR, 'sparito'), { recursive: true });
  for (const id of ['guasto', 'spento', 'sparito']) supplier(`di-${id}`, id);
  supplier('in-due', 'guasto'); // le regole vengono dal guasto, ma lo porta anche quello acceso
  supplier('a-mano', null);
  const read = portal('finto-acceso');
  const off = ['finto-guasto', 'finto-spento', 'finto-sparito', 'solo-link'].map(portal);
  document('01 portale acceso', 'di-spento', read);
  off.forEach((id, i) => { document(`02 portale non letto ${i}`, 'a-mano', id); });
  document('03 a mano, fornitore acceso', 'DI-ACCESO', null);
  document('04 a mano, fornitore spento', 'Di-Spento', null);
  document('05 a mano, fornitore guasto', 'di-guasto', null);
  document('06 a mano, fornitore a mano', 'a-mano', null);
  document('07 a mano, fuori catalogo', 'mai-visto', null);
  document('08 a mano, senza fornitore', null, null);
  await initDatabase();
});
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('si vedono portali e fornitori dei moduli in funzione, e quelli inseriti a mano', () => {
  assert.deepEqual(activeModules.map((m) => m.id), ['acceso']);
  assert.deepEqual(portals(), ['finto-acceso']);
  assert.deepEqual(suppliers(), ['a-mano', 'di-acceso', 'in-due']);
});

test('un documento segue il suo portale o, se caricato a mano, il suo fornitore', () => {
  assert.deepEqual(documents(), ['01 portale acceso', '03 a mano, fornitore acceso', '06 a mano, fornitore a mano', '07 a mano, fuori catalogo', '08 a mano, senza fornitore']);
});

test('un modulo acceso ma guasto vale come spento e si sa perché', () => {
  assert.match(failureOf('guasto') ?? '', /rotto/);
  assert.match(failureOf('sparito') ?? '', /cartella/);
  assert.equal(failureOf('acceso'), null);
});

test('spento tutto resta solo ciò che è inserito a mano, riacceso torna tutto', () => {
  const on = activeModules.splice(0);
  assert.deepEqual([portals(), suppliers(), documents()], [[], ['a-mano'], ['06 a mano, fornitore a mano', '07 a mano, fuori catalogo', '08 a mano, senza fornitore']]);
  activeModules.push(...on);
  assert.deepEqual([portals(), suppliers().length, documents().length], [['finto-acceso'], 3, 5]);
});
