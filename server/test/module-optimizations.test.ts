// Verifiche mirate delle ottimizzazioni ai moduli/plugin:
// - cache derivata di plugins/index.ts e invalidazione automatica su mutazione di activeModules;
// - deduplicazione in checkZones tra più moduli;
// - programVersion() coerente con server/package.json;
// - knownModules(prefetched) coerente con knownModules() senza argomenti;
// - module-apply batch multi-fornitore con deduplica anche sui fornitori appena inseriti.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_mod_opt_'));
process.env.APP_DATA_DIR = dir;
const { APP_ROOT, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { activeModules, billHints, checkZones, connectorOf, modulePatterns, pdaTemplates, readableAdapters } = await import('../src/plugins/index.js');
const { programVersion } = await import('../src/plugins/loader.js');
const { knownModules } = await import('../src/services/modules/module-remove.js');
const { applyContent } = await import('../src/services/modules/module-apply.js');
const { readContent } = await import('../src/services/modules/module-content.js');

const RULES = { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 };
let adminId = 0;

before(async () => {
  await initDatabase();
  adminId = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
});

after(() => {
  sqlite.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('programVersion restituisce la versione di server/package.json in modo stabile', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'server', 'package.json'), 'utf8')) as { version: string };
  assert.equal(programVersion(), pkg.version);
  assert.equal(programVersion(), pkg.version);
});

test('plugins/index cachizza le viste derivate e le invalida al cambio di activeModules', () => {
  const saved = activeModules.splice(0);
  try {
    const portalA = {
      adapter: 'opt-a',
      testLogin: async () => ({ ok: true as const, code: 'OK' as const }),
      startSync: () => { throw new Error('non usato'); },
      getJob: () => undefined
    };
    activeModules.push({
      id: 'opt-mod-a',
      name: 'Modulo Opt A',
      version: '1.0.0',
      plugin: {
        portal: portalA,
        supplierPatterns: [{ name: 'Alfa', re: /alfa/gi }],
        billHints: {
          distributors: [{ name: 'Dist A', re: /dist-a/i }],
          issuerTaxIds: new Set(['11111111111']),
          issuerEmailDomain: /alfa\.example/i
        },
        pdaTemplates: [{
          id: 'pda-a', supplierSlug: 'alfa', supplierLabel: 'Alfa', label: 'PDA A',
          segment: 'PRIVATE', mode: 'acroform', file: 'a.pdf', sourceFileName: 'a.pdf',
          commodities: ['LUCE'], previewPages: [1], fields: []
        }] as never
      }
    });

    const hints1 = billHints();
    const hints2 = billHints();
    assert.equal(hints1, hints2, 'billHints deve restituire lo stesso oggetto cachato finché activeModules non cambia');
    assert.equal(pdaTemplates(), pdaTemplates());
    assert.equal(modulePatterns(), modulePatterns());
    assert.equal(readableAdapters(), readableAdapters());
    assert.equal(connectorOf('opt-a'), portalA);
    assert.equal(connectorOf('inesistente'), undefined);
    assert.deepEqual(readableAdapters(), [{ adapter: 'opt-a', name: 'Modulo Opt A' }]);

    // Mutazione in-place: deve invalidare automaticamente la cache
    activeModules.push({
      id: 'opt-mod-b',
      name: 'Modulo Opt B',
      version: '1.0.0',
      plugin: {
        supplierPatterns: [{ name: 'Beta', re: /beta/gi }],
        billHints: {
          distributors: [{ name: 'Dist B', re: /dist-b/i }],
          issuerTaxIds: new Set(['22222222222']),
          issuerEmailDomain: /beta\.example/i
        }
      }
    });
    const hints3 = billHints();
    assert.notEqual(hints3, hints1);
    assert.equal(hints3.issuerTaxIds?.has('11111111111'), true);
    assert.equal(hints3.issuerTaxIds?.has('22222222222'), true);
    assert.equal(hints3.issuerEmailDomain?.test('info@alfa.example'), true);
    assert.equal(hints3.issuerEmailDomain?.test('info@beta.example'), true);
    assert.deepEqual(modulePatterns().map((p) => p.name), ['Alfa', 'Beta']);

    activeModules.pop();
    assert.deepEqual(modulePatterns().map((p) => p.name), ['Alfa']);
  } finally {
    activeModules.splice(0, activeModules.length, ...saved);
  }
});

test('checkZones deduplica messaggi e match identici provenienti da più moduli', () => {
  const saved = activeModules.splice(0);
  try {
    const sharedIssue = { severity: 'WARNING' as const, code: 'DUP_WARN', title: 'Avviso', detail: 'Dettaglio' };
    const sharedMatch = { comune_norm: 'ROMA', stato_zona: 'APERTA' };
    activeModules.push(
      {
        id: 'zone-1', name: 'Zona 1', version: '1.0.0',
        plugin: { territorial: { check: () => ({ status: 'WARNING', blockers: [], warnings: [sharedIssue], info: [], matches: [sharedMatch] }) } }
      },
      {
        id: 'zone-2', name: 'Zona 2', version: '1.0.0',
        plugin: { territorial: { check: () => ({ status: 'OK', blockers: [], warnings: [sharedIssue], info: [], matches: [sharedMatch] }) } }
      }
    );
    const res = checkZones({ supplierSlug: 'test' });
    assert.equal(res.status, 'WARNING');
    assert.equal(res.warnings.length, 1);
    assert.equal(res.matches.length, 1);
  } finally {
    activeModules.splice(0, activeModules.length, ...saved);
  }
});

test('knownModules con dati prefetched coincide con knownModules senza argomenti', () => {
  sqlite.prepare("INSERT OR IGNORE INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, module_id, updated_at) VALUES ('s-opt', 'Opt', 'x', 1, 1, '{}', 'mod-opt', '2026-01-01T00:00:00.000Z')").run();
  const base = knownModules();
  assert.equal(base.has('mod-opt'), true);
  const prefetched = knownModules({ scanned: [], rows: [], withData: ['mod-opt'] });
  assert.equal(prefetched.has('mod-opt'), true);
  assert.deepEqual([...knownModules({ withData: ['mod-opt'] })].sort(), [...base].sort());
});

test('applyContent gestisce batch multi-fornitore evitando duplicati sullo stesso nome appena inserito', () => {
  sqlite.exec('DELETE FROM suppliers');
  const file = {
    manifest: { id: 'batch-mod', name: 'Batch Mod', version: '1.0.0', wattly: '1.0.0', description: '' },
    hashes: new Map<string, string>(),
    bytes: new Map<string, number>(),
    groups: new Map([['regole', {
      suppliers: [
        { slug: 'alfa-opt', name: 'Fornitore Alfa', category: 'x', priority_rank: 1, is_active_mandate: 1, notes: null, rules: RULES, module: null, agencies: [], zones: [] },
        { slug: 'alfa-dup', name: 'fornitore alfa', category: 'x', priority_rank: 2, is_active_mandate: 1, notes: null, rules: RULES, module: null, agencies: [], zones: [] },
        { slug: 'beta-opt', name: 'Fornitore Beta', category: 'x', priority_rank: 3, is_active_mandate: 1, notes: null, rules: RULES, module: null, agencies: [], zones: [] }
      ]
    }]]) as never
  };
  const out = applyContent('Batch Mod', file, readContent(file), { groups: ['regole'], keep: 'file', agents: new Map() }, adminId, { place: () => 'x', drop: () => {} }, new Map());
  const slugs = (sqlite.prepare('SELECT slug FROM suppliers ORDER BY slug').all() as Array<{ slug: string }>).map((r) => r.slug);
  assert.deepEqual(slugs, ['alfa-opt', 'beta-opt']);
  assert.deepEqual(out.left, [{ why: 'ownSuppliers', n: 1, names: ['fornitore alfa'] }]);
});
