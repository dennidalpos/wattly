import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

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
