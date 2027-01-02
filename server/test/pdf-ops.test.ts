import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { degrees, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { unrotatePointPct } from '../../shared/src/pdf-rotation.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_pdf_ops_'));
process.env.APP_DATA_DIR = dir;
const { MODULISTICA_DIR, UPLOADS_DIR, sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyPdfEdits, autoPrefillGenericPdf, copyModulisticaToClientMedia, mergeMediaToSinglePdf } = await import('../src/services/documents/pdf-ops.js');

const DAY = '2026-12-30T12:00:00.000Z';
let userId = 0;
let clientId = 0;

before(async () => {
  await initDatabase();
  userId = (sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
  clientId = Number(sqlite.prepare(
    `INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, codice_fiscale, email, cellulare, residenza_via, residenza_civ, residenza_cap, residenza_comune, residenza_prov, created_at, updated_at)
     VALUES (?, 'PRIVATE', 'ROSSI MARIO', 'ROSSI', 'MARIO', 'RSSMRA80A01F205X', 'mario@example.com', '3331234567', 'Via Roma', '1', '20100', 'Milano', 'MI', ?, ?)`
  ).run(userId, DAY, DAY).lastInsertRowid);
  sqlite.prepare(
    `INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?, 'LUCE', 'IT001E12345678', ?, ?)`
  ).run(clientId, DAY, DAY);
});

after(() => {
  sqlite.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function makeFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Modulo di prova', { x: 40, y: 780, size: 14, font });
  const form = doc.getForm();
  const nome = form.createTextField('nome');
  nome.addToPage(page, { x: 40, y: 720, width: 200, height: 20 });
  const cf = form.createTextField('codice_fiscale');
  cf.addToPage(page, { x: 40, y: 690, width: 200, height: 20 });
  const pod = form.createTextField('pod');
  pod.addToPage(page, { x: 40, y: 660, width: 200, height: 20 });
  const agree = form.createCheckBox('accetta');
  agree.addToPage(page, { x: 40, y: 620, width: 16, height: 16 });
  return doc.save();
}

async function makeMultiPagePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Pagina ${i}`, { x: 50, y: 750, size: 16, font });
  }
  return doc.save();
}

// PNG 1x1 valido
const ONE_PX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

test('applyPdfEdits aggiorna campi AcroForm e annotazioni libere', async () => {
  const base = await makeFormPdf();
  const edited = await applyPdfEdits(base, {
    fields: { nome: 'MARIO', accetta: true },
    annotations: [{ pageIndex: 0, xPct: 0.2, yPct: 0.5, text: 'Nota libera', kind: 'text' }, { pageIndex: 0, xPct: 0.5, yPct: 0.5, text: 'X', kind: 'check' }]
  });
  const doc = await PDFDocument.load(edited);
  const form = doc.getForm();
  assert.equal(form.getTextField('nome').getText(), 'MARIO');
  assert.equal(form.getCheckBox('accetta').isChecked(), true);
});

test('autoPrefillGenericPdf compila euristica CTE con dati cliente e POD', async () => {
  const base = await makeFormPdf();
  const { bytes, filledCount } = await autoPrefillGenericPdf(base, clientId);
  assert.ok(filledCount >= 3, `attesi >= 3 campi compilati, ottenuti ${filledCount}`);
  const form = (await PDFDocument.load(bytes)).getForm();
  assert.equal(form.getTextField('nome').getText(), 'MARIO');
  assert.equal(form.getTextField('codice_fiscale').getText(), 'RSSMRA80A01F205X');
  assert.equal(form.getTextField('pod').getText(), 'IT001E12345678');
});

test('mergeMediaToSinglePdf: un PDF a cui si tolgono tutte le pagine resta fuori', async () => {
  const sheet = async (name: string, pages: number) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage([300, 400]);
    const absPath = path.join(dir, name);
    fs.writeFileSync(absPath, await doc.save());
    return { absPath, mimeType: 'application/pdf', originalName: name };
  };
  const [kept, excluded] = [await sheet('tenuto.pdf', 1), await sheet('escluso.pdf', 3)];
  assert.equal((await mergeMediaToSinglePdf([kept, { ...excluded, pages: [] }])).pageCount, 1);
  assert.equal((await mergeMediaToSinglePdf([kept, excluded])).pageCount, 4, 'senza elenco: tutte le pagine');
  await assert.rejects(mergeMediaToSinglePdf([{ ...excluded, pages: [] }]), /Nessuna pagina selezionata/);
});

test('mergeMediaToSinglePdf unisce PDF + PNG riordinando e rimuovendo pagine', async () => {
  const tmpPdfA = path.join(dir, 'a.pdf');
  const tmpPdfB = path.join(dir, 'b.pdf');
  const tmpPng = path.join(dir, 'img.png');
  fs.writeFileSync(tmpPdfA, await makeMultiPagePdf(3));
  fs.writeFileSync(tmpPdfB, await makeMultiPagePdf(2));
  fs.writeFileSync(tmpPng, ONE_PX_PNG);

  const { bytes, pageCount } = await mergeMediaToSinglePdf([
    { absPath: tmpPdfA, mimeType: 'application/pdf', originalName: 'a.pdf', pages: [0, 2] }, // rimuove pag. 2
    { absPath: tmpPng, mimeType: 'image/png', originalName: 'img.png' },
    { absPath: tmpPdfB, mimeType: 'application/pdf', originalName: 'b.pdf', pages: [1] } // solo pag. 2
  ]);
  assert.equal(pageCount, 4);
  const merged = await PDFDocument.load(bytes);
  assert.equal(merged.getPageCount(), 4);
});

test('autoPrefillGenericPdf: «telefono_cliente» prende il telefono, non il nome', async () => {
  const want: Record<string, string | undefined> = {
    cliente: 'ROSSI MARIO', nome_cognome_cliente: 'ROSSI MARIO', nome_cognome: 'ROSSI MARIO', cognome_cliente: 'ROSSI', nome_cliente: 'MARIO', email_cliente: 'MARIO@EXAMPLE.COM',
    telefono_cliente: '3331234567', comune_intestatario: 'MILANO', cap: '20100', recapito: undefined, cittadinanza: undefined
  };
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  Object.keys(want).forEach((name, i) => doc.getForm().createTextField(name).addToPage(page, { x: 40, y: 40 + i * 30, width: 200, height: 20 }));
  const form = (await PDFDocument.load((await autoPrefillGenericPdf(await doc.save(), clientId)).bytes)).getForm();
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((name) => [name, form.getTextField(name).getText()])), want);
});

test('PDF protetto: unione e modifiche rifiutate con il motivo, la precompilazione lo lascia com\'è', async () => {
  const doc = await PDFDocument.load(await makeFormPdf());
  doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: 'Standard', V: 1, R: 2, P: -44 });
  const locked = await doc.save({ useObjectStreams: false });
  const file = path.join(dir, 'protetto.pdf');
  fs.writeFileSync(file, locked);
  const refused = (re: RegExp) => (e: Error & { status?: number }) => e.status === 400 && re.test(e.message);
  await assert.rejects(mergeMediaToSinglePdf([{ absPath: file, mimeType: 'application/pdf', originalName: 'protetto.pdf' }]), refused(/«protetto\.pdf» è protetto/));
  await assert.rejects(applyPdfEdits(locked, { fields: { nome: 'X' } }), refused(/è protetto/));
  await assert.rejects(applyPdfEdits(new Uint8Array([1, 2, 3]), {}), refused(/non si legge/));
  const same = await autoPrefillGenericPdf(locked, clientId);
  assert.equal(same.filledCount, 0);
  assert.equal(same.bytes, locked);
});

test('copyModulisticaToClientMedia conserva copia storica immutabile anche se la modulistica cambia o sparisce', async () => {
  const srcRel = 'fornitore-test/CTE/Offerta_Test.pdf';
  const srcAbs = path.join(MODULISTICA_DIR, ...srcRel.split('/'));
  fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
  const cteBytes = await makeFormPdf();
  fs.writeFileSync(srcAbs, cteBytes);

  const modId = Number(sqlite.prepare(
    "INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, synced_at) VALUES ('Fornitore Test', 'fornitore-test', 'CTE', 'Offerta_Test.pdf', 'CTE', 1, ?, ?)"
  ).run(srcRel, DAY).lastInsertRowid);
  const contractId = Number(sqlite.prepare(
    "INSERT INTO contracts (client_id, assigned_agent_id, supplier_name, commodity, status, created_at, updated_at) VALUES (?, ?, 'Fornitore Test', 'LUCE', 'BOZZA', ?, ?)"
  ).run(clientId, userId, DAY, DAY).lastInsertRowid);

  const copied = await copyModulisticaToClientMedia({
    modulisticaItemId: modId,
    clientId,
    contractId,
    userId,
    autoPrefill: true
  });
  assert.ok(copied.mediaId > 0);
  assert.ok(copied.filledCount >= 3);

  // Simula rimozione/sovrascrittura del file sorgente in modulistica dopo un sync
  fs.rmSync(srcAbs, { force: true });
  sqlite.prepare('UPDATE modulistica_items SET removed_at = ? WHERE id = ?').run(DAY, modId);

  const mediaRow = sqlite.prepare('SELECT category, contract_id, stored_path FROM media_files WHERE id = ?').get(copied.mediaId) as { category: string; contract_id: number; stored_path: string };
  assert.equal(mediaRow.category, 'CTE_PRECOMPILATA');
  assert.equal(mediaRow.contract_id, contractId);
  const snapshotAbs = path.join(UPLOADS_DIR, mediaRow.stored_path);
  assert.equal(fs.existsSync(snapshotAbs), true, 'la copia storica sulla pratica resta integra');
});

test('caratteri che il PDF non sa scrivere: il resto si salva, gli a capo restano', async () => {
  const doc = await PDFDocument.create();
  const field = doc.getForm().createTextField('note');
  field.enableMultiline();
  field.addToPage(doc.addPage([595, 842]), { x: 40, y: 600, width: 300, height: 100 });
  const edited = await applyPdfEdits(await doc.save(), {
    fields: { note: 'Kovačić 😀\nseconda riga' },
    annotations: [{ pageIndex: 0, xPct: 0.2, yPct: 0.5, text: 'Čapek ✅', kind: 'text' }, { pageIndex: 0, xPct: 0.2, yPct: 0.6, text: 'Łódź', kind: 'cover', wPct: 0.3 }]
  });
  const lines = (await PDFDocument.load(edited)).getForm().getTextField('note').getText()!.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Kova/);
  assert.equal(lines[1], 'seconda riga');
});

/** Precompila un modulo fatto solo di questi campi. */
async function prefilled(client: number, want: Record<string, string | undefined>, supplyPointId?: number) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  Object.keys(want).forEach((name, i) => doc.getForm().createTextField(name).addToPage(page, { x: 40, y: 20 + i * 28, width: 200, height: 20 }));
  const form = (await PDFDocument.load((await autoPrefillGenericPdf(await doc.save(), client, supplyPointId)).bytes)).getForm();
  return Object.fromEntries(Object.keys(want).map((name) => [name, form.getTextField(name).getText()]));
}

test('autoPrefillGenericPdf: nascita, fornitura e rappresentante non prendono i dati di un altro campo', async () => {
  const person = Number(sqlite.prepare(
    `INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, birth_date, birth_place, birth_prov, residenza_via, residenza_civ, residenza_cap, residenza_comune, residenza_prov, created_at, updated_at)
     VALUES (?, 'PRIVATE', 'VERDI ANNA', 'VERDI', 'ANNA', '1980-02-01', 'VERONA', 'VR', 'VIA ROMA', '1', '20100', 'MILANO', 'MI', ?, ?)`
  ).run(userId, DAY, DAY).lastInsertRowid);
  const supply = Number(sqlite.prepare(
    `INSERT INTO supply_points (client_id, commodity, code, indirizzo_uguale_principale, via, civico, cap, comune, provincia, created_at, updated_at) VALUES (?, 'LUCE', 'IT001E11112222', 0, 'VIA PO', '7', '46100', 'MANTOVA', 'MN', ?, ?)`
  ).run(person, DAY, DAY).lastInsertRowid);
  const wantPerson = {
    comune_nascita: 'VERONA', provincia_nascita: 'VR', data_nascita: '01/02/1980', comune_residenza: 'MILANO', provincia: 'MI',
    indirizzo_fornitura: 'VIA PO 7', cap_fornitura: '46100', comune_fornitura: 'MANTOVA', provincia_fornitura: 'MN', specifica_offerta: undefined, provvigione: undefined
  };
  assert.deepEqual(await prefilled(person, wantPerson, supply), wantPerson);
  const firm = Number(sqlite.prepare(
    `INSERT INTO clients (assigned_agent_id, client_type, display_name, ragione_sociale, partita_iva, cf_azienda, rapp_cf, rapp_birth_place, created_at, updated_at)
     VALUES (?, 'BUSINESS', 'PROVA SRL', 'PROVA SRL', '12345678903', '12345678903', 'RSSMRA80A01F205X', 'VENEZIA', ?, ?)`
  ).run(userId, DAY, DAY).lastInsertRowid);
  const wantFirm = { cf_rappresentante: 'RSSMRA80A01F205X', codice_fiscale: '12345678903', luogo_nascita: 'VENEZIA' };
  assert.deepEqual(await prefilled(firm, wantFirm), wantFirm);
});

test('mergeMediaToSinglePdf: foto girata dal telefono raddrizzata, PNG chiamato .jpg accettato', async () => {
  const canvas = createCanvas(200, 100);
  canvas.getContext('2d').fillRect(0, 0, 100, 100);
  const jpeg = canvas.toBuffer('image/jpeg');
  // EXIF con il solo verso: 6 = da girare di 90 gradi in senso orario
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const file = (name: string, bytes: Buffer) => { fs.writeFileSync(path.join(dir, name), bytes); return { absPath: path.join(dir, name), mimeType: 'image/jpeg', originalName: name }; };
  const sizes = [];
  for (const item of [file('dritta.jpg', jpeg), file('girata.jpg', Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]))]) {
    const images = (await PDFDocument.load((await mergeMediaToSinglePdf([item])).bytes)).context.enumerateIndirectObjects()
      .map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && String(o.dict.get(PDFName.of('Subtype'))) === '/Image');
    sizes.push(images.map((o) => [String(o.dict.get(PDFName.of('Width'))), String(o.dict.get(PDFName.of('Height')))].join('x')).join());
  }
  assert.deepEqual(sizes, ['200x100', '100x200']);
  assert.equal((await mergeMediaToSinglePdf([file('finta.jpg', ONE_PX_PNG)])).pageCount, 1);
});

test('annotazioni su pagina girata: il riquadro e il testo finiscono dove e come si vedevano', async () => {
  // Foglio 300x600: il verso della pagina (scansioni) e quello della vista si sommano
  for (const [pageTurn, viewTurn] of [[0, 0], [90, 0], [0, 90], [0, 180], [270, 180], [90, 270]]) {
    const doc = await PDFDocument.create();
    doc.addPage([300, 600]).setRotation(degrees(pageTurn));
    const turn = (pageTurn + viewTurn) % 360;
    const [w, h] = turn % 180 === 0 ? [300, 600] : [600, 300];
    // In alto a sinistra a un quarto della pagina, come si vede; le posizioni si salvano rispetto alla vista dritta
    const seen = unrotatePointPct(0.25, 0.25, viewTurn);
    const edited = await applyPdfEdits(await doc.save(), { annotations: [{ pageIndex: 0, ...seen, wPct: 0.5, hPct: 0.1, rotation: viewTurn, text: 'PROVA', kind: 'cover' }] });
    const page = await (await pdfjs.getDocument({ data: new Uint8Array(edited), verbosity: 0 }).promise).getPage(1);
    const view = page.getViewport({ scale: 1, rotation: turn });
    const item = (await page.getTextContent()).items.find((i) => 'str' in i && i.str === 'PROVA') as { transform: number[] };
    const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
    const m = pdfjs.Util.transform(view.transform, item.transform);
    const label = `pagina ${pageTurn}, vista ${viewTurn}: ${x} ${y}`;
    assert.ok(Math.abs(x - (w * 0.25 + 2)) < 0.01 && y > h * 0.25 && y < h * 0.35, label);
    assert.ok(m[0] > 0 && Math.abs(m[1]) < 0.01, `testo dritto, ${label}`);
  }
});
