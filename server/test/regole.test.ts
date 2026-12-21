// Test unitari delle regole (audit 19/12/2026): validazioni, date, lettura bollette, riconoscimento nomi.
// Uso (da app/server): npm run test:unit
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

// Database temporaneo: alcuni moduli aprono il DB al caricamento
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_unit_'));
process.env.APP_DATA_DIR = DATA;

const v = await import('../../shared/src/validators.js');
const { analyzeText } = await import('../src/services/doc-extract.js');
const { sqlite } = await import('../src/db/connection.js');
const { safeFileType, contentDisposition } = await import('../src/middleware/security.js');

after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('luogo di nascita dal codice fiscale', () => {
  test('Stati esteri', async () => {
    const { STATI_ESTERI } = await import('../../shared/src/stati-esteri.js');
    const { findComuneByBelfiore, findStatoEsteroByName } = await import('../../shared/src/comuni-belfiore.js');
    const names = Object.values(STATI_ESTERI);
    assert.ok(names.length >= 250, `elenco completo (${names.length})`);
    assert.equal(new Set(names).size, names.length, 'nessun nome ripetuto');
    assert.ok(Object.keys(STATI_ESTERI).every((k) => /^Z\d{3}$/.test(k)));
    assert.deepEqual(findComuneByBelfiore('Z330'), { belf: 'Z330', prov: 'EE', nome: 'MAROCCO' });
    assert.equal(findComuneByBelfiore('Z232')?.nome, 'MALDIVE');
    assert.equal(findComuneByBelfiore('Z907')?.nome, 'SUD SUDAN');
    assert.equal(findStatoEsteroByName('namibia')?.belf, 'Z300');
  });
});

describe('validazioni', () => {
  test('codice fiscale', () => {
    assert.equal(v.validateCF('RSSMRA80A01H501U').ok, true);
    assert.equal(v.validateCF('rssmra80a01h501u').ok, true, 'minuscole accettate');
    assert.equal(v.validateCF('RSSMRA80A01H501X').ok, false, 'carattere di controllo errato');
    assert.equal(v.validateCF('').empty, true);
  });
  test('partita IVA', () => {
    assert.equal(v.validatePIVA('12345678903').ok, true);
    assert.equal(v.validatePIVA('12345678901').ok, false);
  });
  test('IBAN', () => {
    assert.equal(v.validateIBAN('IT60X0542811101000000123456').ok, true);
    assert.equal(v.validateIBAN('IT60 X054 2811 1010 0000 0123 456').ok, true, 'spazi ammessi');
    assert.equal(v.validateIBAN('IT61X0542811101000000123456').ok, false);
  });
  test('POD e PDR', () => {
    assert.equal(v.validatePOD('IT001E12345678'), true);
    assert.equal(v.validatePOD('IT001X12345678'), false);
    assert.equal(v.validatePDR('00881234567890'), true);
    assert.equal(v.validatePDR('123'), false);
  });
  test('CAP, provincia, email', () => {
    assert.equal(v.validateCAP('46100'), true);
    assert.equal(v.validateCAP('4610'), false);
    assert.equal(v.validateProv('MN'), true);
    assert.equal(v.validateEmail('a@example.com'), true);
    assert.equal(v.validateEmail('a@b'), false);
  });
});

describe('date', () => {
  test('lettura date in più formati', () => {
    assert.equal(v.parseDateFlexible('15/12/2026')?.iso, '2026-12-15');
    assert.equal(v.parseDateFlexible('2026-12-15')?.iso, '2026-12-15');
    assert.equal(v.parseDateFlexible('non una data'), null);
  });
  test('scadenza a mesi', () => {
    assert.equal(v.addMonthsIso('2026-03-15', 12), '2027-03-15');
    assert.equal(v.addMonthsIso('2026-03-15', 24), '2028-03-15');
  });
  test('età', () => {
    assert.equal(v.calcAgeYears('1980-01-01', new Date('2026-12-19')), 46);
  });
});

describe('lettura bollette', () => {
  const text = [
    'FATTURA - BOLLETTA DI ENERGIA ELETTRICA E GAS',
    'Intestatario: MARIO ROSSI',
    'Codice fiscale: RSSMRA80A01H501U',
    'Codice POD: IT001E12345678',
    'Codice PDR: 00881234567890',
    'Consumo annuo: 2.400 kWh'
  ].join('\n') + '\n' + 'Testo di riempimento della bolletta. '.repeat(10);
  const a = analyzeText(text, { displayName: 'MARIO ROSSI', clientType: 'PRIVATE' });
  test('riconosce bolletta e codici', () => {
    assert.equal(a.docKind, 'BOLLETTA');
    assert.deepEqual(a.codes.map((c) => c.code).sort(), ['00881234567890', 'IT001E12345678']);
    assert.equal(a.codes.find((c) => c.code.startsWith('IT'))?.commodity, 'LUCE');
  });
  test('propone il codice fiscale con alta affidabilità se corrisponde al nome', () => {
    const cf = a.candidates.find((c) => c.field === 'codiceFiscale');
    assert.equal(cf?.value, 'RSSMRA80A01H501U');
    assert.ok((cf?.confidence ?? 0) >= 90);
  });
  test('testo troppo corto = scansione', () => {
    assert.equal(analyzeText('poco testo').isScan, true);
  });
});

describe('database', () => {
  test('base nuova: schema descritto = schema reale, versione registrata', async () => {
    const { initDatabase } = await import('../src/db/init.js');
    const { ensureAuditTable } = await import('../src/middleware/security.js');
    const { checkSchema, currentVersion } = await import('../src/db/versions.js');
    await initDatabase();
    ensureAuditTable();
    assert.deepEqual(checkSchema(), []);
    assert.ok(currentVersion() >= 1);
  });
});

describe('file serviti', () => {
  test('tipo dal nome del file', () => {
    assert.deepEqual(safeFileType('bolletta.PDF'), { type: 'application/pdf', inline: true });
    assert.equal(safeFileType('pagina.html').inline, false);
    assert.equal(safeFileType('pagina.html').type, 'application/octet-stream');
    assert.equal(safeFileType('foto.svg').inline, false);
  });
  test('nome file nelle intestazioni', () => {
    const h = contentDisposition('attachment', 'Bolletta "è".pdf');
    assert.ok(h.startsWith('attachment; filename="Bolletta ___.pdf"'));
    assert.ok(h.includes("filename*=UTF-8''Bolletta%20%22%C3%A8%22.pdf"));
  });
});

describe('fonti delle regole dei fornitori', () => {
  test('documento collegato e avviso quando ne arriva uno più recente', async () => {
    const { initDatabase } = await import('../src/db/init.js');
    const { sqlite } = await import('../src/db/connection.js');
    const { ruleSourcesInfo } = await import('../src/services/supplier-info.js');
    await initDatabase();
    const add = (file: string, category: string, date: string) => Number(sqlite
      .prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, updated_date, synced_at) VALUES ('Alfa', 'alfa', '', ?, ?, ?, ?)")
      .run(file, category, date, date).lastInsertRowid);
    const rules = { sources: [{ file: 'Vademecum Alfa.pdf', docDate: '2026-03-01', readAt: '2026-04-10' }] };
    const id = add('Vademecum Alfa.pdf', 'VADEMECUM', '2026-03-01');
    add('CTE Alfa.pdf', 'CTE', '2026-06-01');
    assert.deepEqual(ruleSourcesInfo('alfa', rules), { items: [{ ...rules.sources[0], documentId: id }], newer: null }, 'una CTE nuova non cambia le regole');
    const id2 = add('Vademecum Alfa 2.pdf', 'VADEMECUM', '2026-05-02');
    assert.deepEqual(ruleSourcesInfo('alfa', rules).newer, { documentId: id2, file: 'Vademecum Alfa 2.pdf', date: '2026-05-02' });
    assert.deepEqual(ruleSourcesInfo('alfa', {}), { items: [], newer: null }, 'senza fonte registrata');
  });
  test('stato del mandato in base alle date', async () => {
    const { mandateStatusOn } = await import('../src/services/supplier-info.js');
    const on = (status: string, startDate: string | null, endDate: string | null) => mandateStatusOn({ status, startDate, endDate }, '2026-12-21');
    assert.equal(on('ATTIVO', null, null), 'ATTIVO');
    assert.equal(on('ATTIVO', '2026-12-21', '2026-12-21'), 'ATTIVO');
    assert.equal(on('ATTIVO', null, '2026-12-20'), 'SCADUTO');
    assert.equal(on('ATTIVO', '2027-01-01', null), 'NON_INIZIATO');
    assert.equal(on('CESSATO', null, null), 'CESSATO');
  });
});

describe('regole dei fornitori: casi particolari luce e gas', async () => {
  const { evaluateSupplierRules } = await import('../../shared/src/supplier-rules-engine.js');
  type Input = Parameters<typeof evaluateSupplierRules>[0];
  const check = (rules: Partial<Input['supplierRules']>, business: boolean, commodity: 'LUCE' | 'GAS' | 'DUAL') => evaluateSupplierRules({
    supplierSlug: 'alfa',
    supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['PRIVATE', 'BUSINESS'], allowedOperations: ['SWITCH'], ...rules },
    client: { clientType: business ? 'BUSINESS' : 'PRIVATE', partitaIva: business ? '12345678903' : null },
    supplyPoint: { commodity: commodity === 'GAS' ? 'GAS' : 'LUCE', tipologiaCliente: business ? 'dom_res' : 'bta' },
    contract: { commodity, operationType: 'SWITCH' }
  });
  const note = (notes: string[], business: boolean, commodity: 'LUCE' | 'GAS' | 'DUAL') =>
    check({ borderlineNotes: notes }, business, commodity).warnings.find((w) => w.code.startsWith('BORDERLINE'))?.detail;
  const notes = ['Luce CF: L1', 'Luce P.IVA: L2', 'Gas CF: G1', 'Gas P.IVA: G2'];

  test('la nota segue la fornitura del contratto', () => {
    assert.equal(note(notes, false, 'LUCE'), 'Luce CF: L1');
    assert.equal(note(notes, false, 'GAS'), 'Gas CF: G1');
    assert.equal(note(notes, true, 'GAS'), 'Gas P.IVA: G2');
    assert.equal(note(notes, true, 'DUAL'), 'Luce P.IVA: L2 Gas P.IVA: G2');
  });
  test('nota generale per tutti; una nota solo luce non vale per il gas', () => {
    assert.equal(note(['CF: generale'], false, 'GAS'), 'CF: generale');
    assert.equal(note(['CF: generale', 'Gas CF: G1'], false, 'GAS'), 'Gas CF: G1');
    assert.match(note(['Luce CF: L1'], false, 'GAS') || '', /^Verifica/);
  });
  test('voltura: blocco in media tensione, avviso da azienda a privato', () => {
    const codes = (clientType: 'PRIVATE' | 'BUSINESS', operationType: 'VOLTURA' | 'SWITCH', tensione: string | null, on = true) => {
      const r = evaluateSupplierRules({
        supplierSlug: 'alfa',
        supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['PRIVATE', 'BUSINESS'], allowedOperations: ['SWITCH', 'VOLTURA'], blockVolturaMediumVoltage: on, blockVolturaBusinessToPrivate: on },
        client: { clientType }, supplyPoint: { commodity: 'LUCE', tensione }, contract: { commodity: 'LUCE', operationType }
      });
      return [r.blockers.some((b) => b.code === 'VOLTURA_MT_BLOCKED'), r.warnings.some((w) => w.code === 'VOLTURA_BUSINESS_TO_PRIVATE')];
    };
    assert.deepEqual(codes('BUSINESS', 'VOLTURA', 'MT'), [true, false]);
    assert.deepEqual(codes('PRIVATE', 'VOLTURA', null), [false, true]);
    assert.deepEqual(codes('PRIVATE', 'SWITCH', 'MT'), [false, false], 'solo per le volture');
    assert.deepEqual(codes('PRIVATE', 'VOLTURA', 'MT', false), [false, false], 'solo se la regola è attiva');
  });
  test('blocco P.IVA + uso domestico: per tutti o solo per una fornitura', () => {
    const blocked = (rule: boolean | 'LUCE' | 'GAS' | undefined, c: 'LUCE' | 'GAS' | 'DUAL') =>
      check({ blockVatNumberDomesticUse: rule }, true, c).blockers.some((b) => b.code === 'BORDERLINE_PIVA_DOMESTICO_BLOCKED');
    assert.deepEqual([blocked(true, 'LUCE'), blocked(true, 'GAS')], [true, true]);
    assert.deepEqual([blocked('LUCE', 'LUCE'), blocked('LUCE', 'GAS'), blocked('LUCE', 'DUAL')], [true, false, true]);
    assert.equal(blocked(undefined, 'LUCE'), false);
  });
});
