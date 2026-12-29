// Documenti superati: ritirati dal portale, CTE scadute e PDA preparate su un documento che è cambiato. Rotte vere, modulo e dati inventati, cartella temporanea.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { PDFDocument } from 'pdf-lib';
import { localDay } from '../../shared/src/local-day.js';
import { messageToEnglish } from '../../shared/src/messages-en.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_superati_'));
process.env.APP_DATA_DIR = dir;
delete process.env.WATTLY_NO_PRIVATE;
const { MODULES_DIR, MODULISTICA_DIR, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { activeModules } = await import('../src/plugins/index.js');
const { setModuleEnabled } = await import('../src/plugins/loader.js');
const { createSession } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/security.js');
const { SCHEMA_SQL } = await import('../src/db/schema-sql.js');
const { applyVersionedMigrations } = await import('../src/db/versions.js');
const { ensureRoles } = await import('../src/services/system/permissions.js');

const NOW = new Date().toISOString();
const WITHDRAWN = '2026-05-02T12:00:00.000Z';
let server: import('node:http').Server;
let token = '';
let client = 0;
let portal = 0;
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova', ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
  });
  const text = await r.text();
  return { status: r.status, body: (() => { try { return JSON.parse(text); } catch { return text; } })() as any };
};
interface Doc { name: string; category?: string; expiry?: string | null; removed?: string | null; slug?: string; from?: number | null; content?: string | Buffer | Uint8Array }
function add(d: Doc): number {
  const stored = d.content === undefined ? null : `${sqlite.prepare('SELECT COUNT(*) + 1 AS n FROM modulistica_items').get()!.n}_${d.name}`;
  if (stored) fs.writeFileSync(path.join(MODULISTICA_DIR, stored), d.content!);
  return Number(sqlite.prepare(`INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, updated_date, expiry_date, removed_at, portal_id, is_local, local_path)
    VALUES (?, ?, '', ?, ?, ?, '2026-04-01', ?, ?, ?, ?, ?)`).run(d.slug ?? 'alfa', d.slug ?? 'alfa', d.name, d.category ?? 'CTE', NOW, d.expiry ?? null, d.removed ?? null, d.from === undefined ? portal : d.from, stored ? 1 : 0, stored).lastInsertRowid);
}
const clear = () => sqlite.exec('DELETE FROM modulistica_items');
const names = async (query = '') => ((await call('GET', `/modulistica?${query}`)).body.items as Array<{ fileName: string }>).map((it) => it.fileName).sort();

before(async () => {
  const folder = path.join(MODULES_DIR, 'prova');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'modulo.json'), JSON.stringify({ id: 'prova', name: 'Modulo Prova', version: '1.0.0', wattly: '1.0.0' }));
  const pda = (id: string, sourceFileName: string) => `{ id: '${id}', supplierSlug: 'alfa', supplierLabel: 'Alfa Prova', label: 'Alfa Prova – ${id}', segment: 'privati', commodities: ['LUCE'], mode: 'overlay', file: '${id}.pdf', sourceFileName: '${sourceFileName}', previewPages: [1], fields: [] }`;
  fs.writeFileSync(path.join(folder, 'index.js'), `export default {
    suppliers: [{ slug: 'alfa', name: 'Alfa Prova', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'] } }],
    pdaTemplates: [${pda('semplice', 'PDA ALFA.pdf')}, ${pda('datata', 'Plico_20261028.pdf')}],
    portal: { adapter: 'finto', site: { name: 'Portale Prova', url: 'https://portale.example.com' }, testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => ({}), getJob: () => undefined } };`);
  applyVersionedMigrations(() => { sqlite.exec(SCHEMA_SQL); ensureRoles(); });
  setModuleEnabled('prova', true);
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0');
  const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
  token = await createSession(user, 'prova');
  portal = Number(sqlite.prepare("SELECT id FROM portals WHERE adapter = 'finto'").get()!.id);
  client = Number(sqlite.prepare("INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, created_at, updated_at) VALUES (?, 'PRIVATE', 'PROVA CLIENTE', 'PROVA', 'CLIENTE', ?, ?)").run(user, NOW, NOW).lastInsertRowid);
  const routes = {
    modulistica: (await import('../src/routes/modulistica.js')).modulisticaRouter, dashboard: (await import('../src/routes/dashboard.js')).dashboardRouter,
    suppliers: (await import('../src/routes/suppliers.js')).suppliersRouter, pda: (await import('../src/routes/pda.js')).pdaRouter, clients: (await import('../src/routes/clients.js')).clientsRouter
  };
  const app = express();
  app.use(cookieParser(), express.json());
  for (const [name, router] of Object.entries(routes)) app.use(`/api/${name}`, router);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('una CTE vale fino al giorno della scadenza; le altre categorie non scadono; i ritirati e gli scaduti sono solo nello Storico', async () => {
  add({ name: 'ieri.pdf', expiry: localDay(-1) });
  add({ name: 'oggi.pdf', expiry: localDay() });
  add({ name: 'domani.pdf', expiry: localDay(1) });
  add({ name: 'senza data.pdf' });
  add({ name: 'delega vecchia.pdf', category: 'MODULISTICA', expiry: localDay(-10) });
  add({ name: 'a mano scaduta.pdf', expiry: localDay(-3), from: null });
  const gone = add({ name: 'ritirata.pdf', removed: WITHDRAWN, category: 'PDA', content: '%PDF-ritirata' });
  add({ name: 'tutti e due.pdf', removed: WITHDRAWN, expiry: localDay(-40) });

  assert.deepEqual(await names(), ['delega vecchia.pdf', 'domani.pdf', 'oggi.pdf', 'senza data.pdf']);
  assert.deepEqual(await names('storico=1'), ['a mano scaduta.pdf', 'ieri.pdf', 'ritirata.pdf', 'tutti e due.pdf']);
  assert.deepEqual(await names('storico=1&reason=RITIRATO'), ['ritirata.pdf', 'tutti e due.pdf']);
  assert.deepEqual(await names('storico=1&reason=SCADUTA&q=scaduta'), ['a mano scaduta.pdf']);
  const { items, counts } = (await call('GET', '/modulistica?storico=1&category=CTE')).body;
  assert.deepEqual(counts, { available: 4, history: 4 }, 'i conteggi delle due viste non seguono i filtri');
  const why = Object.fromEntries(items.map((it: any) => [it.fileName, [it.removedDate, it.expired]]));
  assert.deepEqual(why, { 'ieri.pdf': [null, true], 'a mano scaduta.pdf': [null, true], 'tutti e due.pdf': ['2026-05-02', true] });

  // I conteggi delle altre pagine contano solo ciò che si può usare; le scadenze vicine si vedono ancora
  assert.equal((await call('GET', '/dashboard/today')).body.cteExpiring, 2);
  assert.deepEqual((await call('GET', '/dashboard')).body.cte, { expiring: 2, valid: 0, total: 2 });
  assert.deepEqual((await call('GET', '/suppliers')).body.suppliers.find((s: any) => s.slug === 'alfa').cte, { expiring: 2, total: 2 });

  // Un documento storico si apre ancora, e chi li gestisce può eliminarlo
  assert.deepEqual([(await call('GET', `/modulistica/${gone}/view`)).body, (await call('GET', `/modulistica/${gone}/download`)).status], ['%PDF-ritirata', 200]);
  sqlite.prepare('UPDATE modulistica_items SET removed_at = NULL WHERE id = ?').run(gone);
  assert.ok((await names()).includes('ritirata.pdf'), 'ripubblicato: torna disponibile');
  assert.equal((await call('DELETE', `/modulistica/${items[0].id}`)).status, 200);
});

test('una CTE caricata a mano già scaduta va nello Storico', async () => {
  clear();
  const form = new FormData();
  for (const [k, v] of Object.entries({ supplierSlug: 'alfa', category: 'CTE', expiryDate: localDay(-1) })) form.append(k, v);
  form.append('file', new Blob(['prova']), 'vecchia.csv');
  assert.equal((await call('POST', '/modulistica/upload', form)).status, 201);
  assert.deepEqual([await names(), await names('storico=1')], [[], ['vecchia.csv']]);
});

test('modulo spento: i suoi documenti non sono nemmeno nello Storico', async () => {
  clear();
  const id = add({ name: 'ritirata.pdf', removed: WITHDRAWN, content: 'x' });
  add({ name: 'generale.pdf', expiry: localDay(-1), slug: 'fuori-catalogo', from: null });
  const on = activeModules.splice(0);
  try {
    assert.deepEqual(await names('storico=1'), ['generale.pdf']);
    assert.deepEqual((await call('GET', '/modulistica')).body.counts, { available: 0, history: 1 });
    assert.equal((await call('GET', `/modulistica/${id}/view`)).status, 409);
  } finally { activeModules.push(...on); }
  assert.deepEqual(await names('storico=1'), ['generale.pdf', 'ritirata.pdf']);
});

test('PDA: superata non si compila e dice perché e che cosa fare; torna da sola quando il documento corrisponde', async () => {
  clear();
  const blank = await PDFDocument.create();
  blank.addPage([595, 842]);
  const original = Buffer.from(await blank.save());
  blank.addPage([595, 842]);
  const changed = Buffer.from(await blank.save());
  for (const id of ['semplice', 'datata']) fs.writeFileSync(path.join(dir, 'templates', 'pda', `${id}.pdf`), original);
  const check = async (id: string, status: string, what: string) => {
    const t = (await call('GET', '/pda/templates')).body.templates.find((x: any) => x.id === id);
    const superseded = ['AGGIORNATA', 'NUOVA_VERSIONE', 'NON_PUBBLICATA'].includes(status);
    assert.deepEqual([t.version.status, t.version.superseded], [status, superseded], what);
    for (const save of [false, true]) {
      const files = () => Number(sqlite.prepare('SELECT COUNT(*) AS n FROM media_files').get()!.n);
      const before = files();
      const r = await call('POST', '/pda/fill', { clientId: client, templateId: id, save });
      assert.equal(r.status, superseded ? 409 : 200, `${what}: ${JSON.stringify(r.body).slice(0, 200)}`);
      if (!superseded) continue;
      assert.match(r.body.error, new RegExp(`^PDA «Alfa Prova – ${id}» non disponibile\\. .*torna disponibile`), what);
      assert.doesNotMatch(messageToEnglish(r.body.error), /fornitore|disponibile/, `${what}: inglese`);
      assert.equal(files(), before, `${what}: nessun allegato`);
    }
  };
  await check('semplice', 'NON_VERIFICABILE', 'archivio vuoto');
  const own = add({ name: 'PDA ALFA.pdf', category: 'PDA', content: original });
  await check('semplice', 'OK', 'stesso file');
  const file = path.join(MODULISTICA_DIR, String(sqlite.prepare('SELECT local_path FROM modulistica_items WHERE id = ?').get(own)!.local_path));
  fs.writeFileSync(file, changed);
  await check('semplice', 'AGGIORNATA', 'cambiato con lo stesso nome');
  add({ name: 'PDA ALFA.pdf', category: 'PDA', content: original });
  await check('semplice', 'OK', 'pubblicato due volte: una delle copie corrisponde');
  sqlite.exec(`UPDATE modulistica_items SET removed_at = '${WITHDRAWN}'`);
  await check('semplice', 'NON_PUBBLICATA', 'ritirato');
  fs.writeFileSync(file, original);
  sqlite.prepare('UPDATE modulistica_items SET removed_at = NULL WHERE id = ?').run(own);
  await check('semplice', 'OK', 'ripubblicato');

  add({ name: 'Plico_20261028.pdf', category: 'PDA', content: original });
  add({ name: 'Plico_20250110.pdf', category: 'PDA', content: changed });
  await check('datata', 'OK', 'un\'edizione più vecchia ancora pubblicata non conta');
  const newer = add({ name: 'Plico_15-01-2027.pdf', category: 'PDA', content: changed });
  await check('datata', 'NUOVA_VERSIONE', 'edizione più nuova, con la data scritta in un altro modo');
  assert.equal((await call('GET', `/clients/${client}`)).body.pdaAvailable, true, 'ce n\'è ancora una che si può compilare');
  sqlite.prepare('DELETE FROM modulistica_items WHERE id = ?').run(own);
  sqlite.exec("DELETE FROM modulistica_items WHERE file_name = 'PDA ALFA.pdf'");
  add({ name: 'PDA ALFA.pdf', category: 'PDA', removed: WITHDRAWN });
  assert.equal((await call('GET', `/clients/${client}`)).body.pdaAvailable, false, 'tutte superate: nella scheda del cliente il passo non c\'è');
  sqlite.prepare('DELETE FROM modulistica_items WHERE id = ?').run(newer);
  await check('datata', 'OK', 'tolta l\'edizione nuova torna da sola');
});
