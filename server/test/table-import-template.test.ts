// Modello Excel scaricabile per l'importazione clienti: intestazioni, abbinamento automatico e scelta del foglio Dati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import ExcelJS from 'exceljs';
import type { Response } from 'express';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_unit_'));
process.env.APP_DATA_DIR = DATA;

const { sqlite } = await import('../src/db/connection.js');
const { buildImportTemplateSheets, IMPORT_FIELDS, parseTable, suggestMapping } = await import('../src/services/clients/table-import.js');
const { sendXlsx } = await import('../src/services/system/table-export.js');

after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function renderSheets(sheets: ReturnType<typeof buildImportTemplateSheets>): Promise<{ headers: Record<string, string>; buf: Buffer }> {
  const headers: Record<string, string> = {};
  let buf = Buffer.alloc(0);
  const res = {
    setHeader: (k: string, v: string) => { headers[k] = v; },
    send: (b: Buffer) => { buf = b; }
  } as unknown as Response;
  await sendXlsx(res, 'modello_import_clienti.xlsx', sheets);
  return { headers, buf };
}

test('suggestMapping abbina tutte le etichette di IMPORT_FIELDS senza collisioni', () => {
  const headers = IMPORT_FIELDS.map((f) => f.label);
  const mapping = suggestMapping(headers, []);
  const mappedIndices = Object.values(mapping);

  assert.equal(Object.keys(mapping).length, IMPORT_FIELDS.length);
  assert.equal(new Set(mappedIndices).size, IMPORT_FIELDS.length, 'nessuna colonna riutilizzata');
  IMPORT_FIELDS.forEach((f, idx) => {
    assert.equal(mapping[f.key], idx, `campo ${f.key} ("${f.label}") non abbinato alla sua colonna`);
  });
});

test('buildImportTemplateSheets + sendXlsx produce i 3 fogli Dati, Istruzioni ed Esempi', async () => {
  const { headers, buf } = await renderSheets(buildImportTemplateSheets());
  assert.match(headers['Content-Disposition'] || '', /modello_import_clienti\.xlsx/);
  assert.equal(headers['Content-Type'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Dati', 'Istruzioni', 'Esempi']);

  const dati = wb.getWorksheet('Dati')!;
  const datiHeaders = (dati.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(String);
  assert.deepEqual(datiHeaders, IMPORT_FIELDS.map((f) => f.label));
  assert.equal(dati.actualRowCount, 1, 'Dati parte vuoto (solo intestazioni)');

  const instructions = wb.getWorksheet('Istruzioni')!;
  assert.equal(instructions.actualRowCount, IMPORT_FIELDS.length + 1, 'una riga di istruzioni per ogni campo');

  const examples = wb.getWorksheet('Esempi')!;
  const exampleHeaders = (examples.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(String);
  assert.deepEqual(exampleHeaders, datiHeaders);
  assert.ok(examples.actualRowCount >= 3 && examples.actualRowCount <= 4, '2-3 righe di esempio');
});

test('parseTable preferisce il foglio Dati quando contiene righe di dati', async () => {
  const wb = new ExcelJS.Workbook();
  // Fogli in ordine invertito per verificare che vinca il nome «Dati», non la posizione
  wb.addWorksheet('Istruzioni').addRows([['Colonna', 'Nota'], ['Nome', 'Testo']]);
  wb.addWorksheet('Esempi').addRows([['Nome completo / Ragione sociale'], ['ESEMPIO PROVA']]);
  wb.addWorksheet('Dati').addRows([['Nome completo / Ragione sociale'], ['CLIENTE REALE PROVA']]);

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsed = await parseTable(buf, 'modello.xlsx');
  assert.equal(parsed.sheet, 'Dati');
  assert.deepEqual(parsed.rows, [['CLIENTE REALE PROVA']]);
});

test('parseTable mantiene il comportamento precedente quando Dati ha solo intestazioni o manca', async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Dati').addRow(IMPORT_FIELDS.map((f) => f.label));
  wb.addWorksheet('Istruzioni').addRows([['Colonna', 'Nota'], ['Nome', 'Testo']]);
  wb.addWorksheet('Esempi').addRows([['Nome completo / Ragione sociale'], ['ESEMPIO PROVA']]);

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsed = await parseTable(buf, 'modello.xlsx');
  assert.equal(parsed.sheet, 'Istruzioni');
});
