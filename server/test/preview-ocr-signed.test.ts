import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { PDFCheckBox, PDFDocument, PDFTextField } from 'pdf-lib';
import { isPendingSignatureMedia, PENDING_CATEGORY_FOR_SIGNED, SIGNED_CATEGORY_FOR } from '../../shared/src/media-naming.js';
import type { PdaTemplate } from '../src/pda/pda-types.js';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_preview_ocr_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { fillPdaTemplate } = await import('../src/pda/pda-engine.js');
const { applyPdfEdits, autoPrefillGenericPdf, mergeMediaToSinglePdf } = await import('../src/services/documents/pdf-ops.js');
const { extractQuickCopyFields } = await import('../src/services/documents/win-ocr.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('extractQuickCopyFields estrae CF, POD, PDR, IBAN, P.IVA, Email, Tel, N° Doc e Date', () => {
  const sample = [
    'CF: RSSMRA80A01H501U',
    'P.IVA 01234567890',
    'POD IT001E12345678',
    'PDR: 12345678901234',
    'IBAN IT60X0542811101000000123456',
    'Email mario.rossi@example.com',
    'Tel 333 1234567',
    'Documento CA12345AB rilasciato il 10/02/2020 scade il 10/02/2030'
  ].join('\n');
  const chips = extractQuickCopyFields(sample);
  const byLabel = new Map(chips.map((c) => [c.label, c.value]));
  assert.equal(byLabel.get('CF'), 'RSSMRA80A01H501U');
  assert.equal(byLabel.get('P.IVA'), '01234567890');
  assert.equal(byLabel.get('POD'), 'IT001E12345678');
  assert.equal(byLabel.get('PDR'), '12345678901234');
  assert.equal(byLabel.get('IBAN'), 'IT60X0542811101000000123456');
  assert.equal(byLabel.get('Email'), 'mario.rossi@example.com');
  assert.equal(byLabel.get('Tel'), '3331234567');
  assert.equal(byLabel.get('N° Doc'), 'CA12345AB');
  assert.ok(chips.some((c) => c.label === 'Data' && c.value === '10/02/2020'));
  assert.ok(chips.some((c) => c.label === 'Data' && c.value === '10/02/2030'));
});

test('extractQuickCopyFields: POD con la quindicesima lettera e di Areti', () => {
  const pods = extractQuickCopyFields('POD IT001E12345678A\nPOD IT 002E 1234567B\nPOD IT001E87654321').filter((c) => c.label === 'POD').map((c) => c.value);
  assert.deepEqual(pods, ['IT001E12345678A', 'IT002E1234567B', 'IT001E87654321']);
});

test('applyPdfEdits supporta annotazione cover con sfondo bianco opaco', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([400, 600]);
  const bytes = await doc.save();
  const out = await applyPdfEdits(bytes, {
    annotations: [
      { pageIndex: 0, xPct: 0.1, yPct: 0.2, wPct: 0.35, hPct: 0.04, text: 'TESTO NUOVO', kind: 'cover', fontSize: 10 },
      { pageIndex: 0, xPct: 0.5, yPct: 0.5, text: 'X', kind: 'check', fontSize: 12 }
    ]
  });
  assert.ok(out.length > bytes.length);
  const reloaded = await PDFDocument.load(out);
  assert.equal(reloaded.getPageCount(), 1);
});

test('mergeMediaToSinglePdf applica rotazione pagina 90° e filtro pagine', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 500]);
  doc.addPage([300, 500]);
  const fp = path.join(DATA, 'due.pdf');
  fs.writeFileSync(fp, await doc.save());

  const merged = await mergeMediaToSinglePdf([
    { absPath: fp, mimeType: 'application/pdf', originalName: 'due.pdf', pages: [1], rotations: { 1: 90 } }
  ]);
  assert.equal(merged.pageCount, 1);
  const out = await PDFDocument.load(merged.bytes);
  assert.equal(out.getPage(0).getRotation().angle, 90);
});

test('fillPdaTemplate con editableOverlay crea widget AcroForm editabili per campi overlay', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const bytes = await doc.save();

  const tpl: PdaTemplate = {
    id: 'test-overlay',
    supplierSlug: 'test',
    supplierLabel: 'Test',
    label: 'Test Overlay',
    segment: 'privati',
    commodities: ['LUCE'],
    mode: 'overlay',
    file: 'test.pdf',
    sourceFileName: 'test.pdf',
    previewPages: [1],
    fields: [
      { kind: 'text', page: 1, x: 50, y: 700, maxWidth: 200, size: 9, value: 'nomeCognome' },
      { kind: 'mark', page: 1, x: 50, y: 650, size: 9, when: 'bollettaWeb' }
    ]
  };
  const res = await fillPdaTemplate(tpl, bytes, { nomeCognome: 'MARIO ROSSI', bollettaWeb: true }, { editableOverlay: true });
  const loaded = await PDFDocument.load(res.bytes);
  const fields = loaded.getForm().getFields();
  assert.ok(fields.some((f) => f instanceof PDFTextField && f.getText() === 'MARIO ROSSI'));
  assert.ok(fields.some((f) => f instanceof PDFCheckBox && f.isChecked()));
});

test('autoPrefillGenericPdf compila checkbox, radio group e date documento', async () => {
  const now = new Date().toISOString();
  const r = sqlite.prepare("INSERT INTO users (username, email, password_hash, full_name, role, created_at) VALUES (?, ?, 'x', 'Agente Test', 'agent', ?)")
    .run(`test_ocr_${Date.now()}`, 'ag_test@example.com', now);
  const userId = Number(r.lastInsertRowid);
  const cRes = sqlite.prepare(`INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, doc_numero, doc_emesso_da, doc_rilascio, doc_scadenza, bolletta_modalita, consenso_marketing, created_at, updated_at)
    VALUES (?, 'PRIVATE', 'ROSSI MARIO', 'ROSSI', 'MARIO', 'CA12345AB', 'COMUNE ROMA', '2020-02-10', '2030-02-10', 'WEB', 1, ?, ?)`)
    .run(userId, now, now);
  const clientId = Number(cRes.lastInsertRowid);

  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const form = doc.getForm();
  const fNum = form.createTextField('numero_doc');
  fNum.addToPage(page, { x: 20, y: 700, width: 120, height: 18 });
  const fRil = form.createTextField('data_rilascio');
  fRil.addToPage(page, { x: 20, y: 670, width: 120, height: 18 });
  const fScad = form.createTextField('data_scadenza_doc');
  fScad.addToPage(page, { x: 20, y: 640, width: 120, height: 18 });
  const chkMkt = form.createCheckBox('consenso_marketing');
  chkMkt.addToPage(page, { x: 20, y: 610, width: 14, height: 14 });
  const rgInvio = form.createRadioGroup('modalita_invio_fattura');
  rgInvio.addOptionToPage('Digitale', page, { x: 20, y: 580, width: 14, height: 14 });
  rgInvio.addOptionToPage('Posta', page, { x: 80, y: 580, width: 14, height: 14 });
  const rawBytes = await doc.save();

  const pre = await autoPrefillGenericPdf(rawBytes, clientId);
  assert.ok(pre.filledCount >= 5);
  const out = await PDFDocument.load(pre.bytes);
  const outForm = out.getForm();
  assert.equal(outForm.getTextField('numero_doc').getText(), 'CA12345AB');
  assert.equal(outForm.getTextField('data_rilascio').getText(), '10/02/2020');
  assert.equal(outForm.getTextField('data_scadenza_doc').getText(), '10/02/2030');
  assert.equal(outForm.getCheckBox('consenso_marketing').isChecked(), true);
  assert.equal(outForm.getRadioGroup('modalita_invio_fattura').getSelected(), 'Digitale');
});

test('isPendingSignatureMedia e mappe categorie firmate', () => {
  assert.equal(isPendingSignatureMedia({ category: 'PDA_PRECOMPILATA' }), true);
  assert.equal(isPendingSignatureMedia({ category: 'CTE_PRECOMPILATA' }), true);
  assert.equal(isPendingSignatureMedia({ category: 'MODULO_UNIVERSALE_PDF', originalName: 'SCHEDA_RACCOLTA_DATI.pdf' }), true);
  assert.equal(isPendingSignatureMedia({ category: 'MODULO_UNIVERSALE_PDF', originalName: 'SCHEDA_FIRMATA.pdf' }), false);
  assert.equal(isPendingSignatureMedia({ category: 'PDA_FIRMATA' }), false);
  assert.equal(SIGNED_CATEGORY_FOR.PDA_PRECOMPILATA, 'PDA_FIRMATA');
  assert.equal(SIGNED_CATEGORY_FOR.CTE_PRECOMPILATA, 'CTE_FIRMATA');
  assert.deepEqual(PENDING_CATEGORY_FOR_SIGNED.PDA_FIRMATA, ['PDA_PRECOMPILATA']);
});
