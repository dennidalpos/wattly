// Compilazione dei moduli PDF: caselle a pettine. Modulo vuoto e dati inventati, nessun database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fillPdaTemplate } from '../src/pda/pda-engine.js';
import type { PdaTemplate } from '../src/pda/pda-types.js';

const X = 50;
const PITCH = 11;
const CELLS = 10;
const template = {
  mode: 'overlay',
  fields: [{ kind: 'text', page: 1, x: X, y: 100, cellPitch: PITCH, combCells: CELLS, size: 8.5, value: 'codice' }]
} as unknown as PdaTemplate;

async function written(codice: string, model = template): Promise<{ text: string; count: number; right: number; warnings: string[] }> {
  const blank = await PDFDocument.create();
  blank.addPage([300, 200]);
  const { bytes, warnings } = await fillPdaTemplate(model, await blank.save(), { codice });
  const page = await (await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise).getPage(1);
  const items = ((await page.getTextContent()).items as Array<{ str: string; width: number; transform: number[] }>).filter((i) => i.str.trim());
  return { text: items.map((i) => i.str).join('').replace(/\s/g, ''), count: items.length, right: Math.max(...items.map((i) => i.transform[4] + i.width)), warnings };
}

test('pettine: una lettera per casella se ci stanno tutte', async () => {
  const w = await written('ABCDE12345');
  assert.equal(w.text, 'ABCDE12345');
  assert.ok(w.right > X + PITCH * (CELLS - 1) && w.right <= X + PITCH * CELLS, String(w.right));
});

test('pettine: un testo più lungo resta intero dentro lo spazio delle caselle', async () => {
  const w = await written('ABCDE12345FGHIJ67890XYZ');
  assert.equal(w.text, 'ABCDE12345FGHIJ67890XYZ');
  assert.ok(w.right <= X + PITCH * CELLS + 0.5, String(w.right));
});

test('dimensione minima: sotto quella leggibile il testo resta intero e la revisione lo segnala', async () => {
  const model = { mode: 'overlay', fields: [{ kind: 'text', page: 1, x: X, y: 100, maxWidth: 100, size: 8, minSize: 6, value: 'codice' }] } as unknown as PdaTemplate;
  assert.deepEqual((await written('OFFERTA CORTA', model)).warnings, []);
  const lungo = await written('OFFERTA PROVA DAL NOME LUNGO', model);
  assert.equal(lungo.text, 'OFFERTAPROVADALNOMELUNGO');
  assert.equal(lungo.warnings.length, 1);
  assert.match(lungo.warnings[0], /OFFERTA PROVA DAL NOME LUNGO/);
});

test('dimensione minima: un testo diviso su più righe è segnalato una volta sola, intero', async () => {
  const riga = (y: number, value: (d: Record<string, unknown>) => string) => ({ kind: 'text', page: 1, x: X, y, maxWidth: 100, size: 8, minSize: 6, warnText: 'codice', value });
  const nome = 'PRIMA RIGA DAL NOME MOLTO LUNGO / SECONDA RIGA DAL NOME MOLTO LUNGO';
  const model = { mode: 'overlay', fields: [riga(100, (d) => String(d.codice).split(' / ')[0]), riga(80, (d) => String(d.codice).split(' / ')[1])] } as unknown as PdaTemplate;
  const { count, warnings } = await written(nome, model);
  assert.equal(count, 2);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes(`"${nome}"`), warnings[0]);
});

test('campo del modulo: un testo che non ci sta nemmeno al minimo è segnalato', async () => {
  const blank = await PDFDocument.create();
  blank.getForm().createTextField('nome').addToPage(blank.addPage([300, 200]), { x: X, y: 100, width: 60, height: 14 });
  const file = await blank.save();
  const model = { mode: 'acroform', fields: [{ kind: 'acroText', name: 'nome', value: 'codice', fit: true }] } as unknown as PdaTemplate;
  assert.deepEqual((await fillPdaTemplate(model, file, { codice: 'CORTO' })).warnings, []);
  const { warnings } = await fillPdaTemplate(model, file, { codice: 'RAGIONE SOCIALE DAL NOME DAVVERO MOLTO LUNGO SRL' });
  assert.equal(warnings.length, 1, warnings.join());
  assert.match(warnings[0], /stampato molto piccolo: "RAGIONE SOCIALE/);
});
