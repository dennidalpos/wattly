// Portali portati dai moduli all'avvio: nuovi, già presenti, di solo collegamento, modulo spento o guasto. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { ActiveModule } from '../src/plugins/index.js';
import type { PortalConnector } from '../src/plugins/types.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_portali_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { failureOf } = await import('../src/plugins/loader.js');
const { applyModulePortals } = await import('../src/services/portals/module-portals.js');

const DAY = '2026-01-10T08:00:00.000Z';
const SITE = { name: 'Portale Uno', url: 'https://uno.example.com/crm/' };
const module = (id: string, adapter: string, site?: PortalConnector['site']): ActiveModule => ({ id, name: `Modulo ${id}`, version: '1.0.0', plugin: { portal: {
  adapter, site, testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => { throw new Error('non usato'); }, getJob: () => undefined
} } });
const insert = (sql: string, ...args: Array<string | number | null>) => Number(sqlite.prepare(sql).run(...args).lastInsertRowid);
const portal = (slug: string, adapter: string, url = 'https://vecchio.example.com', config = '{}', active = 1) =>
  insert('INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', slug, `Nome ${slug}`, url, adapter, config, active, DAY, DAY);
const portals = () => sqlite.prepare('SELECT * FROM portals ORDER BY id').all().map((r) => ({ ...r }));
const summary = () => portals().map((p) => [p.slug, p.name, p.base_url, p.adapter, p.config_json, p.active, p.module_id]);
const others = () => JSON.stringify(['portal_accounts', 'portal_contracts', 'commission_plans', 'agencies'].map((t) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all()));

before(initDatabase);
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
beforeEach(() => { sqlite.exec('DELETE FROM agencies; DELETE FROM portals'); });

test('portale nuovo: nome e indirizzo del modulo, o da completare se non li dice; al riavvio niente cambia', () => {
  const modules = [module('uno', 'tipo-uno', SITE), module('due', 'tipo-due'), { id: 'senza', name: 'Senza portale', version: '1.0.0', plugin: {} }];
  applyModulePortals(modules);
  assert.deepEqual(summary(), [
    ['portale-uno', 'Portale Uno', 'https://uno.example.com/crm', 'tipo-uno', '{}', 1, 'uno'],
    ['modulo-due', 'Modulo due', 'https://', 'tipo-due', '{}', 1, 'due']
  ]);
  const first = portals();
  applyModulePortals(modules);
  assert.deepEqual(portals(), first);
});

test('lo slug resta unico, anche rispetto a un solo collegamento con lo stesso nome', () => {
  portal('portale-uno', 'solo-link');
  portal('portale-uno-2', 'altro-tipo');
  applyModulePortals([module('uno', 'tipo-uno', SITE), module('segni', 'tipo-segni', { name: '«»', url: 'https://segni.example.com' })]);
  assert.deepEqual(portals().map((p) => p.slug), ['portale-uno', 'portale-uno-2', 'portale-uno-3', 'tipo-segni']);
});

test('portali già presenti: adottati tutti, cambia solo il modulo', () => {
  const user = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  const one = portal('primo', 'tipo-uno', undefined, '{"schedule":{"enabled":true,"hour":21},"plansPage":"/miei"}');
  const two = portal('secondo', 'tipo-uno', 'https://altro.example.com', '{}', 0);
  for (const id of [one, two]) {
    insert("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, created_at, updated_at) VALUES (?, ?, 'agente', 'cifrata', 1, ?, ?)", user, id, DAY, DAY);
    insert('INSERT INTO portal_contracts (portal_id, user_id, line_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)', id, user, `riga-${id}`, DAY, DAY);
    insert("INSERT INTO commission_plans (portal_id, user_id, gestore, synced_at) VALUES (?, ?, 'Mandante Prova', ?)", id, user, DAY);
    insert('INSERT INTO agencies (name, portal_id, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)', `Agenzia ${id}`, id, DAY, DAY);
  }
  const [was, rows] = [portals(), others()];
  applyModulePortals([module('uno', 'tipo-uno', SITE)]);
  assert.deepEqual(portals(), was.map((p) => ({ ...p, module_id: 'uno' })));
  assert.equal(others(), rows);
  // Lo stesso portale letto da un modulo nuovo passa a lui
  applyModulePortals([module('nuovo', 'tipo-uno')]);
  assert.deepEqual(portals(), was.map((p) => ({ ...p, module_id: 'nuovo' })));
  assert.equal(others(), rows);
});

test('un indirizzo da completare prende quello del modulo; uno scritto resta', () => {
  portal('vuoto', 'tipo-uno', 'https://');
  portal('scritto', 'tipo-uno');
  applyModulePortals([module('uno', 'tipo-uno')]);
  assert.deepEqual(portals().map((p) => p.base_url), ['https://', 'https://vecchio.example.com']);
  applyModulePortals([module('uno', 'tipo-uno', SITE)]);
  assert.deepEqual(portals().map((p) => [p.name, p.base_url]), [['Nome vuoto', 'https://uno.example.com/crm'], ['Nome scritto', 'https://vecchio.example.com']]);
});

test('solo collegamento e portali di moduli spenti non si toccano', () => {
  portal('crm', 'solo-link');
  applyModulePortals([module('uno', 'tipo-uno', SITE), module('due', 'tipo-due')]);
  const was = portals();
  applyModulePortals([module('uno', 'tipo-uno', SITE)]);
  applyModulePortals([]);
  assert.deepEqual(portals(), was);
  assert.equal(was[0].module_id, null);
});

test('un portale che non si registra: il motivo resta sul modulo e gli altri vanno avanti', (t) => {
  t.mock.method(console, 'error', () => undefined);
  sqlite.exec("CREATE TRIGGER prova_errore BEFORE INSERT ON portals WHEN NEW.adapter = 'tipo-uno' BEGIN SELECT RAISE(ABORT, 'errore di prova'); END");
  try { applyModulePortals([module('uno', 'tipo-uno', SITE), module('due', 'tipo-due')]); } finally { sqlite.exec('DROP TRIGGER prova_errore'); }
  assert.deepEqual(portals().map((p) => p.module_id), ['due']);
  assert.match(failureOf('uno') ?? '', /Portale di questo modulo non registrato: .*errore di prova/);
  assert.equal(failureOf('due'), null);
});
