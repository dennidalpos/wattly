// Elenco ufficiale dei venditori: solo indirizzi di ARERA, file finti letti senza rete, riconoscimento dei fornitori già presenti.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_catalog_'));
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
await initDatabase();
const { checkSchema, currentVersion, LATEST_VERSION } = await import('../src/db/versions.js');
const { applyModuleRules } = await import('../src/services/suppliers/module-rules.js');
const {
  acknowledgeDivergence,
  applyAuthoritativeData,
  CATALOG_PAGE,
  catalogLinks,
  computeCatalogDivergences,
  downloadCatalog,
  getCatalogScheduleSettings,
  importFromCatalog,
  isCatalogAutoUpdateDue,
  plainName,
  readCatalog,
  saveCatalog,
  saveCatalogScheduleSettings,
  searchCatalog,
  unacknowledgeDivergence
} = await import('../src/services/suppliers/supplier-catalog.js');
const { saveSettings } = await import('../src/services/system/settings.js');
after(() => { sqlite.close(); fs.rmSync(process.env.APP_DATA_DIR!, { recursive: true, force: true }); });

const NAME = (kind: string) => `export-${kind}-vend29_12_2026_09_30_02`;
/** Zip con un solo file, come quello pubblicato. */
function zip(name: string, data: Buffer): Buffer {
  const [n, packed] = [Buffer.from(name), zlib.deflateRawSync(data)];
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
  const head = Buffer.alloc(46); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(8, 10); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(data.length, 24); head.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + n.length + packed.length, 16);
  return Buffer.concat([local, n, packed, head, n, end]);
}
async function sheet(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['RAGIONE SOCIALE', 'PARTITA IVA', 'ID_SOGGETTO', 'INDIRIZZO', 'SITO WEB', 'CONTATTI CLIENTE']);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
// Partite IVA inventate con la cifra di controllo giusta: una scritta come numero perde lo zero davanti
const ROWS = [['ALFA PROVA S.P.A.', 1234567897, 1, 'Via Finta 1', { text: 'https://alfa.example.com', hyperlink: 'https://alfa.example.com' }, 'telefono: 000'], [1.5, '12345678903', 2], ['SENZA CODICE', 'abc', 3]];

test('dalla pagina si prendono solo i due file, sempre all\'indirizzo di ARERA', () => {
  const at = (f: string) => `href="${f}"`;
  const good = `/fileadmin/ricercaoperatori/${NAME('gas')}.zip`;
  assert.deepEqual(catalogLinks([at(good), at(`https://www.arera.it/fileadmin/ricercaoperatori/${NAME('mercato')}.zip`), at('/fileadmin/ricercaoperatori/operatori-export-29_12_2026_09_00_09.zip')].join('\n')),
    [`https://www.arera.it${good}`, `https://www.arera.it/fileadmin/ricercaoperatori/${NAME('mercato')}.zip`]);
  for (const bad of [`https://example.com${good}`, `//example.com${good}`, `https://www.arera.it.example.com${good}`, `https://www.arera.it@example.com${good}`, `http://www.arera.it${good}`, `/fileadmin/ricercaoperatori/../${NAME('gas')}.zip`, `${good}?u=x`]) assert.deepEqual(catalogLinks(at(bad)), [], bad);
});

test('si legge il foglio dentro lo zip: partita IVA con lo zero, nome numerico, righe senza partita IVA valida fuori', async () => {
  const data = await sheet(ROWS);
  const read = await readCatalog(`${NAME('gas')}.zip`, zip(`${NAME('gas')}.xlsx`, data));
  assert.deepEqual([read.commodity, read.date, read.rows.map((r) => [r.vat, r.name, r.site])], ['GAS', '2026-12-29', [['01234567897', 'ALFA PROVA S.P.A.', 'https://alfa.example.com'], ['12345678903', '1.5', null]]]);
  assert.equal((await readCatalog(`${NAME('mercato')}.xlsx`, data)).commodity, 'POWER');
  for (const [name, bytes] of [['elenco.xlsx', data], [`${NAME('gas')}.zip`, Buffer.from('non uno zip')], [`${NAME('gas')}.zip`, zip('x.txt', data)], [`${NAME('gas')}.xlsx`, await sheet([])]] as Array<[string, Buffer]>) await assert.rejects(readCatalog(name, bytes), /non riconosciuto/, name);
});

test('scaricato: rimandi rifiutati, un errore lascia l\'elenco che c\'era; i fornitori presenti si riconoscono', async () => {
  const data = await sheet(ROWS);
  const page = ['gas', 'mercato'].map((k) => `<a href="/fileadmin/ricercaoperatori/${NAME(k)}.zip">`).join('');
  const asked: Array<[string, unknown]> = [];
  await downloadCatalog(async (url, init) => { asked.push([url, init.redirect]); return new Response(url === CATALOG_PAGE ? page : new Uint8Array(zip(url.split('/').pop()!.replace('.zip', '.xlsx'), data))); });
  assert.ok(asked.length === 3 && asked.every(([u, r]) => u.startsWith('https://www.arera.it/') && r === 'error'));
  const add = sqlite.prepare("INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, partita_iva, updated_at) VALUES (?, ?, 'MANDATE_AVAILABLE', 99, 1, '{}', ?, 'x')");
  add.run('alfa', 'Alfa Prova', null);
  const one = () => searchCatalog('alfa').results[0];
  assert.deepEqual([one().power, one().gas, one().supplier?.slug, one().supplier?.sure], [true, true, 'alfa', false], 'stesso nome: da confermare');
  sqlite.prepare("UPDATE suppliers SET partita_iva = '01234567897', name = 'Tutto diverso' WHERE slug = 'alfa'").run();
  assert.equal(one().supplier?.sure, true, 'stessa partita IVA');
  assert.equal(searchCatalog('').total, 2);
  await assert.rejects(downloadCatalog(async () => new Response('vuota')), /ARERA non risponde/);
  assert.equal(searchCatalog('').total, 2);
  saveCatalog([{ commodity: 'GAS', file: 'x', date: null, rows: [] }]);
  assert.equal(one().gas, false, 'il file nuovo sostituisce solo quello dello stesso tipo');
  assert.equal(plainName('Società Àlfa   S.r.l.'), 'alfa');
});

/** Genera una P.IVA italiana sintetica con cifra di controllo valida (mai dati reali). */
function validFakeVat(index: number): string {
  const base = String(2000000000 + index).padStart(10, '0');
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const d = Number(base[i]);
    if (i % 2 === 0) sum += d;
    else { const x = d * 2; sum += x > 9 ? x - 9 : x; }
  }
  return base + String((10 - (sum % 10)) % 10);
}

test('schema allineato, paginazione completa 50/100/200 e filtri', () => {
  assert.equal(currentVersion(), LATEST_VERSION);
  assert.deepEqual(checkSchema(), []);
  sqlite.exec('DELETE FROM supplier_catalog; DELETE FROM supplier_catalog_runs; DELETE FROM suppliers;');

  const powerRows = Array.from({ length: 125 }, (_, i) => ({
    vat: validFakeVat(i + 1),
    name: `VENDITORE PROVA ${String(i + 1).padStart(3, '0')} S.R.L.`,
    address: `Via Test ${i + 1}`,
    site: `https://venditore-${i + 1}.example.com`,
    contacts: `800 000 ${String(i + 1).padStart(3, '0')}`
  }));
  const gasRows = powerRows.slice(0, 40).map((r) => ({ ...r }));
  saveCatalog([
    { commodity: 'POWER', file: 'export-mercato-vend01_12_2026_09_00_00.xlsx', date: '2026-12-01', rows: powerRows },
    { commodity: 'GAS', file: 'export-gas-vend01_12_2026_09_00_00.xlsx', date: '2026-12-01', rows: gasRows }
  ], { trigger: 'MANUAL' });

  const p1 = searchCatalog({ page: 1, pageSize: 50 });
  assert.equal(p1.total, 125);
  assert.equal(p1.results.length, 50);
  assert.equal(p1.totalPages, 3);
  assert.deepEqual([p1.counts.all, p1.counts.power, p1.counts.gas, p1.counts.dual], [125, 125, 40, 40]);

  const p3 = searchCatalog({ page: 3, pageSize: 50 });
  assert.equal(p3.results.length, 25);

  const p100 = searchCatalog({ page: 2, pageSize: 100 });
  assert.equal(p100.results.length, 25);
  assert.equal(p100.totalPages, 2);

  const p200 = searchCatalog({ page: 1, pageSize: 200 });
  assert.equal(p200.results.length, 125);
  assert.equal(p200.totalPages, 1);

  assert.equal(searchCatalog({ commodity: 'DUAL', pageSize: 50 }).total, 40);
  assert.equal(searchCatalog({ commodity: 'GAS', pageSize: 50 }).total, 40);

  // Import in blocco: campi completi + skip duplicati + stato attivo/non trattato
  const res = importFromCatalog([powerRows[0].vat, powerRows[1].vat, powerRows[0].vat], { id: 1, fullName: 'Admin Prova' }, { isActive: true });
  assert.equal(res.created.length, 2);
  assert.equal(res.skipped.length, 0);
  const resDup = importFromCatalog([powerRows[0].vat], { id: 1, fullName: 'Admin Prova' });
  assert.equal(resDup.created.length, 0);
  assert.equal(resDup.skipped.length, 1);

  const saved = sqlite.prepare('SELECT legal_name AS legalName, website, address, customer_contacts AS contacts, commodities, is_active AS isActive, module_id AS moduleId FROM suppliers WHERE partita_iva = ?').get(powerRows[0].vat) as Record<string, unknown>;
  assert.equal(saved.legalName, powerRows[0].name);
  assert.equal(saved.website, powerRows[0].site);
  assert.equal(saved.address, powerRows[0].address.toUpperCase());
  assert.equal(saved.contacts, powerRows[0].contacts);
  assert.equal(saved.commodities, 'DUAL');
  assert.equal(saved.isActive, 1);
  assert.equal(saved.moduleId, null);
  assert.equal(computeCatalogDivergences({ supplierId: res.created[0].id, includeAcknowledged: false }).openCount, 0, 'nessun falso DATA_DIFF per il trigger maiuscolo');

  // Aggiornamento incrementale rileva nuovi venditori
  const extra = { vat: validFakeVat(999), name: 'NUOVO VENDITORE S.P.A.', address: 'Via Nuova 1', site: 'https://nuovo.example.com', contacts: null };
  const run2 = saveCatalog([{ commodity: 'POWER', file: 'export-mercato-vend02_12_2026_09_00_00.xlsx', date: '2026-12-02', rows: [...powerRows, extra] }], { trigger: 'AUTO' });
  assert.equal(run2.addedVats, 1);
  assert.equal(searchCatalog({ status: 'NEW' }).total, 1);
  assert.equal(searchCatalog({ status: 'ADDED' }).total, 2);
});

test('scheduler opt-in (default OFF) e divergenze con acknowledge/riapertura e matching modulo per P.IVA', () => {
  sqlite.exec('DELETE FROM supplier_catalog_acks; DELETE FROM supplier_module_rules; DELETE FROM supplier_catalog; DELETE FROM supplier_catalog_runs; DELETE FROM suppliers;');
  assert.equal(getCatalogScheduleSettings().autoUpdate, 'OFF');
  assert.equal(isCatalogAutoUpdateDue(new Date('2030-01-01T00:00:00Z')), false);
  saveCatalogScheduleSettings('WEEKLY');
  saveSettings({ catalogLastAutoCheck: new Date('2026-12-01T00:00:00Z').toISOString() });
  assert.equal(isCatalogAutoUpdateDue(new Date('2026-12-05T00:00:00Z')), false);
  assert.equal(isCatalogAutoUpdateDue(new Date('2026-12-09T00:00:00Z')), true);
  saveCatalogScheduleSettings('OFF');

  const vatDual = validFakeVat(501);
  const vatPowerOnly = validFakeVat(502);
  const vatMissing = validFakeVat(503);
  saveCatalog([
    { commodity: 'POWER', file: 'export-mercato-vend10_12_2026_09_00_00.xlsx', date: '2026-12-10', rows: [
      { vat: vatDual, name: 'BETA ENERGIA S.P.A.', address: 'Via Roma 10', site: 'https://beta.example.com', contacts: '800 111 222' },
      { vat: vatPowerOnly, name: 'SOLO LUCE S.R.L.', address: 'Via Po 2', site: 'https://sololuce.example.com', contacts: null }
    ] },
    { commodity: 'GAS', file: 'export-gas-vend10_12_2026_09_00_00.xlsx', date: '2026-12-10', rows: [
      { vat: vatDual, name: 'BETA ENERGIA S.P.A.', address: 'Via Roma 10', site: 'https://beta.example.com', contacts: '800 111 222' }
    ] }
  ]);

  // 1) Importato da ARERA come fornitore di Livello 2 -> modulo si aggancia per P.IVA senza prendere ownership
  const [beta] = importFromCatalog([vatDual], { id: 1, fullName: 'Admin' }).created;
  sqlite.prepare("INSERT INTO modules (id, name, version, enabled) VALUES ('mod-test', 'Modulo Test', '1.0.0', 1) ON CONFLICT(id) DO NOTHING").run();
  applyModuleRules([{
    id: 'mod-test',
    name: 'Modulo Test',
    version: '1.0.0',
    plugin: {
      suppliers: [{
        slug: 'beta-diverso-slug',
        name: 'Beta Modulo',
        partitaIva: vatDual,
        rules: { allowedCommodities: ['LUCE', 'GAS'], allowedProfiles: ['RESIDENZIALE'], allowedOperations: ['SWITCH'], allowedPaymentMethods: ['SDD'], maxAgeYears: null, minGasConsumptionSmc: null, minPowerConsumptionKwh: null, maxDocAgeMonths: null, acceptsNonEuCitizens: true, acceptsPoa: false, acceptsThirdPartyIban: true, qcChannel: 'SMS', qcNumbers: [], borderlineNotes: [], sources: [] } as any
      }]
    }
  } as any]);

  const betaRow = sqlite.prepare('SELECT module_id AS moduleId, legal_name AS legalName FROM suppliers WHERE id = ?').get(beta.id) as { moduleId: string | null; legalName: string };
  assert.equal(betaRow.moduleId, null, 'il fornitore utente/ARERA non passa di proprietà al modulo');
  assert.equal(betaRow.legalName, 'BETA ENERGIA S.P.A.');
  const modRulesBefore = sqlite.prepare('SELECT rules_json AS j FROM supplier_module_rules WHERE supplier_id = ? AND module_id = ?').get(beta.id, 'mod-test') as { j: string };
  assert.ok(modRulesBefore, 'le regole del modulo si agganciano al fornitore tramite P.IVA');

  // 2) Fornitore solo luce con regola che dichiara GAS -> COMMODITY_MISMATCH
  const [soloLuce] = importFromCatalog([vatPowerOnly], { id: 1, fullName: 'Admin' }).created;
  sqlite.prepare('INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, updated_at) VALUES (?, ?, ?, ?)').run(
    soloLuce.id, 'mod-test', JSON.stringify({ allowedCommodities: ['LUCE', 'GAS'] }), '2026-12-10'
  );
  // 3) Fornitore senza P.IVA ma nome univoco -> UNLINKED_VAT
  sqlite.prepare("INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, is_active, updated_at) VALUES ('beta-nolink', 'Beta Energia', 'MANDATE_AVAILABLE', 99, 1, '{}', 1, 'x')").run();
  // 4) Fornitore con P.IVA non più in ARERA -> MISSING_IN_CATALOG
  sqlite.prepare("INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, partita_iva, is_active, updated_at) VALUES ('sparito', 'Sparito Srl', 'MANDATE_AVAILABLE', 99, 1, '{}', ?, 1, 'x')").run(vatMissing);

  const d1 = computeCatalogDivergences({ includeAcknowledged: true });
  assert.ok(d1.divergences.some((d) => d.supplierId === soloLuce.id && d.kind === 'COMMODITY_MISMATCH'));
  assert.ok(d1.divergences.some((d) => d.supplierSlug === 'beta-nolink' && d.kind === 'UNLINKED_VAT' && d.suggestedVat === vatDual));
  assert.ok(d1.divergences.some((d) => d.supplierSlug === 'sparito' && d.kind === 'MISSING_IN_CATALOG'));

  // La P.IVA trovata dal nome è già di un altro fornitore: non si scrive due volte
  const noLink = d1.divergences.find((d) => d.supplierSlug === 'beta-nolink')!.supplierId;
  assert.throws(() => applyAuthoritativeData(noLink, 'UNLINKED_VAT'), (e: Error & { status?: number }) => e.status === 409 && /già del fornitore/.test(e.message));
  assert.equal((sqlite.prepare('SELECT partita_iva AS v FROM suppliers WHERE id = ?').get(noLink) as { v: string | null }).v, null);

  // Acknowledge spegne l'avviso con la stessa impronta
  const userId = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined)?.id ?? 1;
  sqlite.prepare("INSERT OR IGNORE INTO users (id, username, full_name, password_hash, role_id, active, created_at) VALUES (1, 'admin-test', 'Admin Test', 'x', 1, 1, 'x')").run();
  const commDiv = d1.divergences.find((d) => d.supplierId === soloLuce.id && d.kind === 'COMMODITY_MISMATCH')!;
  acknowledgeDivergence(soloLuce.id, 'COMMODITY_MISMATCH', commDiv.fingerprint, userId, 'Verificato');
  const dAfterAck = computeCatalogDivergences({ includeAcknowledged: false });
  assert.ok(!dAfterAck.divergences.some((d) => d.supplierId === soloLuce.id && d.kind === 'COMMODITY_MISMATCH'));

  // Cambiando il dato autorevole (nuovo sito), DATA_DIFF appare e Applica aggiorna solo Livello 2 lasciando intatto il modulo
  saveCatalog([{ commodity: 'POWER', file: 'export-mercato-vend11_12_2026_09_00_00.xlsx', date: '2026-12-11', rows: [
    { vat: vatDual, name: 'BETA ENERGIA S.P.A.', address: 'Via Roma 10', site: 'https://beta-nuovo.example.com', contacts: '800 111 222' },
    { vat: vatPowerOnly, name: 'SOLO LUCE S.R.L.', address: 'Via Po 2', site: 'https://sololuce.example.com', contacts: null }
  ] }]);
  const betaDiv = computeCatalogDivergences({ supplierId: beta.id, includeAcknowledged: false }).divergences.find((d) => d.kind === 'DATA_DIFF')!;
  assert.ok(betaDiv && betaDiv.diffs.some((x) => x.field === 'website' && x.authoritative === 'https://beta-nuovo.example.com'));
  applyAuthoritativeData(beta.id, 'DATA_DIFF');
  const betaUpdated = sqlite.prepare('SELECT website FROM suppliers WHERE id = ?').get(beta.id) as { website: string };
  assert.equal(betaUpdated.website, 'https://beta-nuovo.example.com');
  const modRulesAfter = sqlite.prepare('SELECT rules_json AS j FROM supplier_module_rules WHERE supplier_id = ? AND module_id = ?').get(beta.id, 'mod-test') as { j: string };
  assert.equal(modRulesAfter.j, modRulesBefore.j, 'applyAuthoritativeData non tocca le regole del modulo');

  // Riattivazione manuale dell'avviso spento
  unacknowledgeDivergence(soloLuce.id, 'COMMODITY_MISMATCH');
  assert.ok(computeCatalogDivergences({ includeAcknowledged: false }).divergences.some((d) => d.supplierId === soloLuce.id && d.kind === 'COMMODITY_MISMATCH'));
});
