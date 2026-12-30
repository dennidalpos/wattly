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
const { CATALOG_PAGE, catalogLinks, downloadCatalog, plainName, readCatalog, saveCatalog, searchCatalog } = await import('../src/services/suppliers/supplier-catalog.js');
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
