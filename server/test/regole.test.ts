// Test unitari delle regole (audit 19/12/2026): validazioni, date, lettura bollette, riconoscimento nomi.
// Uso (da app/server): npm run test:unit
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, describe, test } from 'node:test';

// Database temporaneo: alcuni moduli aprono il DB al caricamento
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_unit_'));
process.env.APP_DATA_DIR = DATA;

const v = await import('../../shared/src/validators.js');
const { analyzeText, fixOcrCodes, gasUseCategory } = await import('../src/services/documents/doc-extract.js');
const { sqlite } = await import('../src/db/connection.js');
const { safeFileType, contentDisposition } = await import('../src/middleware/security.js');

after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('titolare letto nella ragione sociale con il codice fiscale', () => {
  const cf = 'RSSMRA80A01F205X';
  const read = (name: string, code = cf) => { const o = v.ownerFromBusinessName(name, code); return o && `${o.cognome}|${o.nome}`; };
  for (const name of ['ROSSI MARIO', 'Mario Rossi (P.IVA)', 'BAR SPORT DI ROSSI MARIO', 'LA PROVA DI MARIO ROSSI']) assert.equal(read(name), 'ROSSI|MARIO', name);
  assert.equal(read('BAR SPORT'), null);
  assert.equal(read('BAR DI ROSSI MARIO E RUSSI MARA'), null, 'due letture possibili');
  assert.equal(read('ROSSI MARIO', 'RSSMRA80A01F205A'), null, 'codice fiscale errato');
  assert.deepEqual(['PROVA (P.IVA)', 'PROVA ( p iva )', 'PROVA SRL', '(P.IVA)'].map(v.cleanCompanyName), ['PROVA', 'PROVA', 'PROVA SRL', '(P.IVA)']);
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
  test('codice fiscale e persona', () => {
    const cf = 'RSSMRA80A01F205X';
    assert.deepEqual(v.cfMismatches(cf, { cognome: 'ROSSI', nome: 'MARIO', sesso: 'M', birthDate: '1980-01-01' }), []);
    assert.deepEqual(v.cfMismatches(cf, { cognome: 'BIANCHI', nome: 'ANNA', sesso: 'F', birthDate: '1990-05-05' }).sort(), ['cognome', 'nascita', 'nome', 'sesso']);
    assert.deepEqual(v.cfMismatches(cf, {}), [], 'dati mancanti: niente da confrontare');
  });
  test('telefoni, SDI, ATECO e province', () => {
    for (const ok of ['333 1234567', '+39 045 1234567', '3331234567 / 0451234567']) assert.ok(v.validatePhone(ok), ok);
    for (const bad of ['abc', '12', '333 1234567 / x']) assert.ok(!v.validatePhone(bad), bad);
    assert.deepEqual(['ABC1234', 'UFABCD', 'abc'].map(v.validateSDI), [true, true, false]);
    assert.deepEqual(['MN', 'ZZ'].map(v.validateProv), [true, false]);
  });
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
    assert.equal(v.validatePOD('IT002E1234567A'), true, 'Areti: 7 cifre e una lettera');
    assert.equal(v.validatePOD('it002e 1234567a'), true);
    assert.equal(v.validatePOD('IT002E12345678'), true);
    for (const bad of ['IT001E1234567A', 'IT002E123456A', 'IT002E1234567AB', 'IT002E123456AB']) assert.equal(v.validatePOD(bad), false, bad);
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

describe('anno di nascita dal codice fiscale', () => {
  // Nato `years` anni fa, spostato di `days` giorni
  const born = (years: number, days = 0) => {
    const now = new Date();
    const d = new Date(now.getFullYear() - years, now.getMonth(), now.getDate() + days);
    return { year: d.getFullYear(), cf: v.computeCF('Rossi', 'Maria', 'F', `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, 'H501') };
  };
  const cases = () => [[born(100), 0], [born(99, -40), 0], [born(18), 0], [born(30), 0], [born(18, 1), -100], [born(10), -100]] as const;

  test('chi sarebbe minorenne è nato un secolo prima', () => {
    for (const [c, shift] of cases()) assert.equal(v.validateCF(c.cf).yyyy, c.year + shift, c.cf);
  });
  test('anche nei moduli PDF', async () => {
    // @ts-expect-error ESM mjs module
    const { buildPdfValidationJs } = await import('../src/pdf/build-moduli-v3.mjs');
    const sandbox: { _isValidCF?: (cf: string) => { yyyy: number } } = {};
    vm.runInNewContext(buildPdfValidationJs(''), sandbox);
    for (const [c, shift] of cases()) assert.equal(sandbox._isValidCF!(c.cf).yyyy, c.year + shift, c.cf);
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
    assert.equal(v.addMonthsIso('2026-03-01', 12), '2027-02-28', 'dal primo del mese: fino alla vigilia');
    assert.equal(v.addMonthsIso('2026-01-31', 1), '2026-02-28', 'giorno inesistente: ultimo del mese');
    assert.equal(v.addMonthsIso('2026-08-31', 6), '2027-02-28');
    assert.equal(v.addMonthsIso('2024-02-29', 12), '2025-02-28');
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
  test('testo da un\'immagine: codici ripuliti, proposte sempre da verificare', () => {
    assert.equal(fixOcrCodes('POD: 1T001E12345678 e ITO01E1234S67B'), 'POD: IT001E12345678 e IT001E12345678');
    assert.equal(fixOcrCodes('IT 001 E 12345678 9'), 'IT001E12345678 9');
    assert.equal(fixOcrCodes('1TO02E1234S67A e IT002E1234567B'), 'IT002E1234567A e IT002E1234567B', 'Areti: la lettera finale resta');
    assert.equal(fixOcrCodes('IT001E1234567A'), 'IT001E1234567A', 'altri distributori: codice dubbio non toccato');
    assert.deepEqual(analyzeText(text.replace('IT001E12345678', 'IT002E1234567A'), {}).codes.map((c) => c.code).sort(), ['00881234567890', 'IT002E1234567A']);
    assert.equal(fixOcrCodes('IT001E123456789 ITALIA ENERGIA 12'), 'IT001E12345678 ITALIA ENERGIA 12');
    const year = (row: string) => analyzeText(`BOLLETTA\nPOD: IT001E12345678\nConsumo annuo (dal 01.03.2025 al 28.02.2026) F1 F2 F3 Tot. consumo\n${row}`, { ocr: true }).candidates.find((c) => c.field === 'consumoAnnuo')?.value;
    assert.equal(year('1.165 kWh 1.083 kWh 1.985 kWh 4.233 kWh'), '4233');
    assert.equal(year('1.165 kWh 1.083 kWh 1.985 kWh 4.733 kWh'), undefined);
    const use = (rows: string[]) => gasUseCategory(rows, rows.findIndex((r) => r.startsWith("Tipologia d'uso")), true);
    assert.equal(use(['Riscaldamento + uso cottura cibi e/', "Tipologia d'uso i i e", 'porog o produzione di acqua calda sanitaria']), 'C3');
    assert.equal(use(['Altro', "Tipologia d'uso i i e", 'porog o produzione di acqua calda sanitaria']), null);
    assert.equal(use(["Tipologia d'uso: Uso cottura cibi"]), 'C2');
    const a = analyzeText('BOLLETTA\nPOD: 1T001E12345678\nPotenza impegnata: 3 kW\nIndirizzo di fornitura: VIA ROMA 10 - 46100 MANTOVA (MN)', { ocr: true });
    assert.deepEqual(a.codes, [{ commodity: 'LUCE', code: 'IT001E12345678' }]);
    assert.ok(a.candidates.length > 3 && a.candidates.every((c) => c.confidence <= 70));
  });
  test('testo troppo corto = scansione', () => {
    assert.equal(analyzeText('poco testo').isScan, true);
  });
});

describe('data della bolletta', () => {
  const date = (...rows: string[]) => analyzeText(['BOLLETTA DI PROVA', 'POD: IT001E12345678', ...rows, 'Testo di prova '.repeat(20)].join('\n'), {}).docDate;
  test('data di emissione, anche sulla riga dopo o nel numero della fattura', () => {
    assert.equal(date('Data di emissione 15/02/2026'), '2026-02-15');
    assert.equal(date('n° 1234567 emessa il 19 gennaio 2026'), '2026-01-19');
    assert.equal(date('Data di emissione:', '12 gennaio 2026'), '2026-01-12');
    assert.equal(date('Bolletta sintetica riferita alla fattura elettronica n. 1234567 del 13/05/2026 valida ai fini fiscali'), '2026-05-13');
    assert.equal(date('Fattura: 100/MM/1234567 del 17/08/2026'), '2026-08-17');
  });
  test('la bolletta successiva, una data futura e un decreto non contano', () => {
    assert.equal(date('La prossima bolletta sarà', 'emessa il 18/01/2026. Le ricordiamo che la consegna'), null);
    assert.equal(date("L'emissione della prossima bolletta è prevista il 04.02.2026"), null);
    assert.equal(date('Data di emissione 15/02/2090'), null);
    assert.equal(date('Documento esente da bollo ai sensi del D.P.R. del 26.10.1972 n. 642'), null);
    assert.equal(date('La prossima bolletta sarà', 'emessa il 18/01/2026.', 'Bolletta N° 77 del 20/11/2025'), '2025-11-20');
  });
});

describe('consumo annuo in bolletta', () => {
  const consumo = (...rows: string[]) =>
    analyzeText(['BOLLETTA DI PROVA', 'POD: IT001E12345678', 'PDR: 00881234567890', ...rows, 'Testo di prova '.repeat(20)].join('\n'), {})
      .candidates.filter((x) => x.field === 'consumoAnnuo').map((x) => `${x.commodity} ${x.value}`);
  test('dall\'inizio della fornitura: solo se il periodo è di un anno', () => {
    assert.deepEqual(consumo('CONSUMO GAS CONSUMO ANNUO', '16 smc', '16 smc', 'Consumo da inizio fornitura dal 01/05/2026 al 31/05/2026: 16 smc'), []);
    assert.deepEqual(consumo('CONSUMO ELETTRICO CONSUMO ANNUO', '13 kWh', 'F1: 2,171 kWh', 'Consumo da inizio fornitura dal 01/04/2026 al 30/04/2026: 13,041', 'kWh'), []);
    assert.deepEqual(consumo('CONSUMO ELETTRICO CONSUMO ANNUO', '210 kWh', 'F1: 70 kWh', 'Consumo da inizio fornitura dal 01/04/2025 al 31/03/2026:', '2.607,4 kWh', 'F1 800 kWh'), ['LUCE 2607']);
    assert.deepEqual(consumo('Consumo annuo aggiornato: 675 kWh', 'Periodo: Consumo da inizio Fornitura'), []);
  });
  test('valore annuo normale letto, soglia di un\'offerta no', () => {
    assert.deepEqual(consumo('Consumo annuo aggiornato', '1.078,00 Smc'), ['GAS 1078']);
    assert.deepEqual(consumo('Consumo annuo aggiornato: 988,00 kWh - dal 01/09/2025 al 31/08/2026'), ['LUCE 988']);
    assert.deepEqual(consumo('- consumo annuo oltre 2.200 kWh.'), []);
  });
});

describe('dati tecnici in bolletta', () => {
  const letti = (field: string, ...rows: string[]) =>
    analyzeText(['BOLLETTA DI PROVA', 'POD: IT001E12345678', ...rows, 'PDR: 00881234567890', 'Testo di prova '.repeat(20)].join('\n'), {})
      .candidates.filter((x) => x.field === field).map((x) => `${x.commodity} ${x.value}`);
  test('tensione e fasi: solo se scritte per intero', () => {
    assert.deepEqual(letti('tensione', 'Tensione di alimentazione BT MONOFASE 220 V'), ['LUCE BT_230']);
    assert.deepEqual(letti('fasi', 'Tensione di alimentazione BT MONOFASE 220 V'), ['LUCE MONOFASE']);
    assert.deepEqual(letti('tensione', 'Tensione nominale di alimentazione: 380 Volt - BT'), ['LUCE BT_400']);
    assert.deepEqual(letti('tensione', 'Tensione di fornitura', '230 V - monofase'), ['LUCE BT_230']);
    assert.deepEqual(letti('tensione', 'Tensione: MT'), ['LUCE MT']);
    assert.deepEqual(letti('tensione', 'Tensione: BT', 'LETTURE 230'), []);
    assert.deepEqual(letti('tensione', 'tensione (BT);', 'connessi in bassa tensione (BT) e media tensione (MT);'), []);
  });
  test('opzione oraria: dall\'offerta luce, mai da quella del gas', () => {
    assert.deepEqual(letti('opzioneTariffaria', 'Tipologia di prezzo:', 'Monoraria'), ['LUCE MONORARIA']);
    assert.deepEqual(letti('opzioneTariffaria', 'Tariffa bioraria'), ['LUCE BIORARIA']);
    assert.deepEqual(letti('opzioneTariffaria', 'Tipologia prezzo', 'Offerta per fasce orarie di'), ['LUCE MULTIORARIA']);
    assert.deepEqual(letti('opzioneTariffaria', 'Tipologia di prezzo: offerta monoraria gas'), []);
    assert.deepEqual(letti('opzioneTariffaria', 'DISPACCIAMENTO LUG26 MONORARIA 0,011551'), []);
  });
  test('uso del gas: categoria standard, niente se la descrizione è tagliata o aperta', () => {
    const uso = (...rows: string[]) => letti('codiceUso', ...rows).join();
    assert.equal(uso("Tipologia d'uso", 'Riscaldamento + uso cottura cibi e/', 'o produzione di acqua calda sanitaria'), 'GAS C3');
    assert.equal(uso("Tipologia d'uso: Uso cottura cibi e/o produzione di acqua", 'calda sanitaria e riscaldamento'), 'GAS C3');
    assert.equal(uso("Tipologia d'uso: Cottura cibi e/o prod. acqua calda sanitaria", 'PCS: 0,03 GJ/Smc'), 'GAS C2');
    assert.equal(uso('Tipologia uso: Riscaldamento', 'Classe misuratore: G4'), 'GAS C1');
    assert.equal(uso("Tipologia d'uso Uso tecnologico + riscaldamento"), 'GAS T2');
    assert.equal(uso('Tipologia uso USO COTT. CIBI E/O PROD. DI ACQUA CALDA SANI', 'Data attivazione 01/01/2020'), '');
    assert.equal(uso('Tipologia di uso: Riscaldamento e/o uso cottura cibi e/o pro-', 'duzione di acqua calda sanitaria'), '');
    assert.equal(uso("Tipologia d'uso: Domestico Residente"), '');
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
    assert.deepEqual(sqlite.prepare('SELECT * FROM portals').all(), [], 'nessun portale già pronto');
    const { getSettings } = await import('../src/services/system/settings.js');
    const { orgName, orgSubtitle, agencyName, backupDir, orgLogo } = getSettings();
    assert.deepEqual([orgName, orgSubtitle, agencyName, backupDir, orgLogo], ['', '', '', '', ''], 'nessun nome e nessuna cartella già scritti');
    assert.equal(sqlite.prepare('SELECT agency_name AS name FROM pdf_template_settings').get()!.name, '');
  });
  test('base alla versione 1: l\'aggiornamento aggiunge la residenza del rappresentante e tiene i dati', async () => {
    // Da qui si rifanno gli aggiornamenti dei dati: nell'uso vero vengono prima dell'obbligo sulla scrittura dei campi
    (await import('../src/db/text-case.js')).releaseTextCase();
    const { applyVersionedMigrations, checkSchema, currentVersion } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const cols = ['via', 'civ', 'cap', 'comune', 'prov'].map((c) => `rapp_res_${c}`);
    for (const c of cols) sqlite.exec(`ALTER TABLE clients DROP COLUMN ${c}`);
    sqlite.exec('DELETE FROM db_version WHERE version >= 2');
    const before = sqlite.prepare('SELECT * FROM users ORDER BY id').all();
    assert.equal(checkSchema().length, cols.length);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.ok(currentVersion() >= 2);
    assert.deepEqual(sqlite.prepare('SELECT * FROM users ORDER BY id').all(), before);
  });
  test('base alla versione 4: arriva la tabella dei loghi', async () => {
    const { applyVersionedMigrations, checkSchema, currentVersion } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec('DROP TABLE supplier_logos; DROP TABLE accepted_issues; DROP TABLE address_positions; DELETE FROM db_version WHERE version >= 5');
    assert.equal(currentVersion(), 4);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
  });
  test('base alla versione 5: i loghi restano, uno per origine', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec(`DROP TABLE supplier_logos; DROP TABLE accepted_issues; DROP TABLE address_positions; DELETE FROM db_version WHERE version >= 6;
      CREATE TABLE supplier_logos (slug TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB, version TEXT NOT NULL, origin TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO supplier_logos VALUES ('uno', 'image/png', x'0102', 'v1', 'PORTALE', '2026-12-01'), ('due', 'image/png', NULL, 'v2', 'PORTALE', '2026-12-01')`);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(sqlite.prepare('SELECT slug, origin, version, data IS NULL AS vuoto FROM supplier_logos ORDER BY slug').all().map((r) => ({ ...r })), [
      { slug: 'due', origin: 'PORTALE', version: 'v2', vuoto: 1 }, { slug: 'uno', origin: 'PORTALE', version: 'v1', vuoto: 0 }]);
    sqlite.exec('DELETE FROM supplier_logos');
  });
  test('base alla versione 6: le posizioni restano, la precisione si conosce solo per il comune', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec(`DROP TABLE address_positions; DELETE FROM db_version WHERE version >= 7;
      CREATE TABLE address_positions (address_key TEXT PRIMARY KEY, lat REAL, lon REAL, approx INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
      INSERT INTO address_positions VALUES ('A', 45, 10, 0, 'x'), ('B', 45, 11, 1, 'x'), ('C', NULL, NULL, 1, 'x')`);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(sqlite.prepare('SELECT address_key AS k, lat, precision FROM address_positions ORDER BY 1').all().map((r) => ({ ...r })), [
      { k: 'A', lat: 45, precision: null }, { k: 'B', lat: 45, precision: 'comune' }, { k: 'C', lat: null, precision: null }]);
    sqlite.exec(`DELETE FROM address_positions; DELETE FROM db_version WHERE version >= 8;
      INSERT INTO address_positions (address_key, lat, lon, precision, updated_at) VALUES ('VIA X 345 7|Y|MN', 45, 10, 'via', 'x'), ('VIA X 55|Y|MN', 45, 10, 'via', 'x'), ('VIA X 6 A|Y|MN', 45, 10, 'civico', 'x'), ('VIA X 80E|Y|MN', 45, 10, 'via', 'x')`);
    applyVersionedMigrations();
    assert.deepEqual(sqlite.prepare('SELECT precision FROM address_positions ORDER BY address_key').all().map((r) => r.precision), [null, 'via', 'civico', null]);
  });
  test('base alla versione 8: le posizioni già trovate restano e risultano del servizio', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec(`ALTER TABLE address_positions DROP COLUMN source; DELETE FROM address_positions; DELETE FROM db_version WHERE version >= 9;
      INSERT INTO address_positions (address_key, lat, lon, precision, updated_at) VALUES ('A', 45, 10, 'civico', 'x'), ('B', NULL, NULL, NULL, 'x')`);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(sqlite.prepare('SELECT address_key AS k, lat, precision, source FROM address_positions ORDER BY 1').all().map((r) => ({ ...r })), [
      { k: 'A', lat: 45, precision: 'civico', source: 'servizio' }, { k: 'B', lat: null, precision: null, source: 'servizio' }]);
    sqlite.exec('DELETE FROM address_positions');
  });
  test('base alla versione 10: le categorie delle prime installazioni diventano quella di oggi, il resto non cambia', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const rows = () => sqlite.prepare("SELECT * FROM suppliers WHERE slug LIKE 'cat-%' ORDER BY slug").all().map((r) => ({ ...r }));
    sqlite.exec(`DELETE FROM db_version WHERE version >= 11;
      INSERT INTO suppliers (slug, name, category, rules_json, notes, updated_at) VALUES ('cat-a', 'A', 'MANDATE_ACTIVE', '{}', 'nota', 'x'),
        ('cat-b', 'B', 'HISTORIC_OUTGOING', '{}', NULL, 'x'), ('cat-c', 'C', 'MANDATE_TO_CONFIGURE', '{}', NULL, 'x'), ('cat-d', 'D', 'MANDATE_AVAILABLE', '{}', NULL, 'x')`);
    const before = rows();
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows(), before.map((r) => ({ ...r, category: r.slug === 'cat-c' ? 'MANDATE_TO_CONFIGURE' : 'MANDATE_AVAILABLE' })));
    sqlite.exec("DELETE FROM suppliers WHERE slug LIKE 'cat-%'");
  });
  test('base alla versione 11: le sessioni con il token in chiaro si tolgono, gli utenti restano', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const users = sqlite.prepare('SELECT * FROM users ORDER BY id').all();
    sqlite.exec(`DELETE FROM db_version WHERE version >= 12;
      INSERT INTO sessions (token, user_id, expires_at, created_at) SELECT 'token-in-chiaro', id, '2999-01-01', 'x' FROM users LIMIT 1`);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 0);
    assert.deepEqual(sqlite.prepare('SELECT * FROM users ORDER BY id').all(), users);
  });
  test('base alla versione 12: regole e zone restano quelle generali, senza cambiare un valore', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec(`DROP TABLE affiliation_supplier_rules; ALTER TABLE territorial_rules DROP COLUMN agency_id; ALTER TABLE territorial_rules DROP COLUMN direct;
      DELETE FROM db_version WHERE version >= 13;
      INSERT INTO suppliers (slug, name, rules_json, notes, updated_at) VALUES ('zona-a', 'A', '{"maxAgeYears":75}', 'nota', 'x');
      INSERT INTO territorial_rules (supplier_slug, rule_kind, comune_norm, servizio_ee, source_file, updated_at) VALUES ('zona-a', 'PROVA', 'MANTOVA', 1, 'zone.xlsx', 'x'), ('zona-a', 'PROVA', NULL, NULL, NULL, 'x')`);
    const rows = (t: string) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r }));
    const [suppliers, zones] = [rows('suppliers'), rows('territorial_rules')];
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.ok(sqlite.prepare('SELECT 1 FROM db_version WHERE version = 13').get());
    assert.deepEqual(rows('suppliers'), suppliers);
    assert.deepEqual(rows('territorial_rules'), zones.map((r) => ({ ...r, agency_id: null, direct: 0 })));
    assert.deepEqual(rows('affiliation_supplier_rules'), []);
    sqlite.exec("DELETE FROM territorial_rules WHERE supplier_slug = 'zona-a'; DELETE FROM suppliers WHERE slug = 'zona-a'");
  });
  test('base alla versione 13: il portale vuoto del primo avvio si toglie solo se identico e mai usato', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const FIRST = '2026-12-01T10:00:00.000Z';
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    const portals = () => sqlite.prepare('SELECT * FROM portals ORDER BY id').all().map((r) => ({ ...r }));
    /** Portale di una versione di prima con una modifica o una riga che lo usa: dice se dopo l'aggiornamento c'è ancora, identico. */
    const kept = (change = '') => {
      sqlite.exec('DELETE FROM db_version WHERE version >= 14');
      // Un altro portale, non toccato in nessun caso
      sqlite.exec(`INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('altro', 'Altro', 'https://', 'filament-report', '{}', 0, '${FIRST}', '${FIRST}')`);
      const id = Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('portale', 'Portale mandante', 'https://', 'filament-report', '{}', 0, ?, ?)").run(FIRST, FIRST).lastInsertRowid);
      if (change) sqlite.exec(change.replaceAll('$id', String(id)).replaceAll('$user', String(user)));
      const before = portals();
      applyVersionedMigrations();
      const after = portals();
      assert.deepEqual(after, before.filter((p) => p.id !== id || after.some((x) => x.id === id)), change);
      for (const t of ['portal_accounts', 'portal_contracts', 'commission_plans', 'portal_sync_runs', 'agencies', 'modulistica_items', 'portals']) sqlite.exec(`DELETE FROM ${t}`);
      return after.length === 2;
    };
    assert.equal(kept(), false, 'identico e mai usato');
    // La riga di un altro portale non lo tiene
    assert.equal(kept("INSERT INTO portal_sync_runs (portal_id, user_id, trigger_kind, status, started_at) VALUES ($id + 1000, $user, 'manuale', 'ok', 'x')"), false);
    for (const change of [
      "UPDATE portals SET slug = 'altro-nome' WHERE id = $id", "UPDATE portals SET name = 'CRM' WHERE id = $id", "UPDATE portals SET base_url = 'https://crm.example.com' WHERE id = $id",
      "UPDATE portals SET adapter = 'solo-link' WHERE id = $id", "UPDATE portals SET config_json = '{\"plansPage\":\"/piani\"}' WHERE id = $id", 'UPDATE portals SET active = 1 WHERE id = $id',
      "UPDATE portals SET updated_at = '2026-12-02' WHERE id = $id",
      "INSERT INTO portal_accounts (portal_id, user_id, username, created_at, updated_at) VALUES ($id, $user, 'prova', 'x', 'x')",
      "INSERT INTO agencies (portal_id, name, created_at, updated_at) VALUES ($id, 'Agenzia', 'x', 'x')",
      "INSERT INTO portal_contracts (portal_id, user_id, line_key, first_seen_at, last_seen_at) VALUES ($id, $user, 'riga', 'x', 'x')",
      "INSERT INTO commission_plans (portal_id, user_id, gestore, synced_at) VALUES ($id, $user, 'Mandante', 'x')",
      "INSERT INTO portal_sync_runs (portal_id, user_id, trigger_kind, status, started_at) VALUES ($id, $user, 'manuale', 'ok', 'x')",
      "INSERT INTO modulistica_items (portal_id, supplier_label, supplier_slug, folder_path, file_name, category, synced_at) VALUES ($id, 'X', 'x', '', 'x.pdf', 'ALTRO', 'x')"
    ]) assert.equal(kept(change), true, change);
    assert.deepEqual(checkSchema(), []);
  });
  test('base alla versione 14: il motivo KO del portale si riconosce, quello scritto a mano resta a mano', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`ALTER TABLE contracts DROP COLUMN portal_ko_reason; DELETE FROM db_version WHERE version >= 15;
      INSERT INTO portals (id, slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (900, 'ko', 'KO', 'https://x', 'filament-report', '{}', 0, 'x', 'y');
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (900, ${user}, 'PRIVATE', 'Prova', 'x', 'x')`);
    // [motivo, stato ed esito sulla pratica, riga del portale: stato, stato di prima, esito; è del portale]
    const cases: Array<[string | null, string | null, string | null, [string, string | null, string | null] | null, boolean]> = [
      ['Ko-Credito – Rifiutato', 'Ko-Credito', 'Rifiutato', ['Ko-Credito', null, 'Rifiutato'], true],
      ['Ko-Credito', 'Ko-Credito', null, ['Ko-Credito', null, null], true],
      ['Ko-Credito – Rifiutato', 'In Lavorazione', 'Rifiutato', ['In Lavorazione', 'Ko-Credito', null], true],
      ['Ko-Credito – Rifiutato, richiamare', 'Ko-Credito', 'Rifiutato', ['Ko-Credito', null, 'Rifiutato'], false],
      ['Manca la firma', 'Ko-Credito', 'Rifiutato', ['Ko-Credito', null, 'Rifiutato'], false],
      ['Manca la firma', null, null, null, false], [null, null, null, null, false], ['', 'Ko', null, ['Ko', null, null], false]
    ];
    cases.forEach(([reason, status, outcome, line], i) => {
      sqlite.prepare("INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, ko_reason, portal_status, partner_outcome, created_at, updated_at) VALUES (?, 900, ?, 'ALFA', 'LUCE', 'KO', ?, ?, ?, 'x', 'x')").run(900 + i, user, reason, status, outcome);
      if (line) sqlite.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_id, stato, previous_stato, esito_partner, first_seen_at, last_seen_at) VALUES (900, ?, ?, ?, ?, ?, ?, 'x', 'x')").run(user, `ko-${i}`, 900 + i, ...line);
    });
    const rows = (t: string) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r }));
    const [contracts, lines] = [rows('contracts'), rows('portal_contracts')];
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows('portal_contracts'), lines);
    assert.deepEqual(rows('contracts'), contracts.map((r) => ({ ...r, portal_ko_reason: cases[Number(r.id) - 900]?.[4] ? r.ko_reason : null })));
    sqlite.exec('DELETE FROM portal_contracts WHERE portal_id = 900; DELETE FROM contracts WHERE client_id = 900; DELETE FROM clients WHERE id = 900; DELETE FROM portals WHERE id = 900');
  });
  test('migrazione 16: tabelle dei moduli, regole e fornitori come prima', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    sqlite.exec(`DROP TABLE modules; DROP TABLE supplier_module_rules; DELETE FROM db_version WHERE version >= 16;
      INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, updated_at) VALUES ('sedici', 'Sedici', 'MANDATE_ACTIVE', 1, 1, '{"slug":"sedici","maxAgeYears":70}', 'Nota', 'x');`);
    const rows = () => sqlite.prepare('SELECT * FROM suppliers ORDER BY id').all().map((r) => ({ ...r }));
    const before = rows();
    assert.equal(checkSchema().length, 2);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows(), before);
    assert.equal(sqlite.prepare('SELECT COUNT(*) as c FROM supplier_module_rules').get()!.c, 0, 'l\'origine si scrive quando un modulo si accende');
    sqlite.prepare("INSERT INTO supplier_module_rules VALUES ((SELECT id FROM suppliers WHERE slug = 'sedici'), 'prova', '{}', 'x')").run();
    sqlite.exec("DELETE FROM suppliers WHERE slug = 'sedici'");
    assert.equal(sqlite.prepare('SELECT COUNT(*) as c FROM supplier_module_rules').get()!.c, 0, 'fornitore eliminato: via anche la sua origine');
  });
  test('migrazione 17: abbinamento dei file degli stati, pratiche e mandati come prima', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`DROP TABLE status_import_mappings; DELETE FROM db_version WHERE version >= 17;
      INSERT INTO agencies (id, name, created_at, updated_at) VALUES (917, 'Agenzia Diciassette', 'x', 'x');
      INSERT INTO agent_mandates (id, user_id, kind, agency_id, created_at, updated_at) VALUES (917, ${user}, 'AGENZIA', 917, 'x', 'x');
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (917, ${user}, 'PRIVATE', 'DICIASSETTE PROVA', 'x', 'x');
      INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, mandate_id, commission_expected, ko_reason, portal_ko_reason, created_at, updated_at)
        VALUES (917, 917, ${user}, 'ALFA', 'LUCE', 'KO', 917, 12.5, 'A mano', 'KO', 'x', 'x'), (918, 917, ${user}, 'ALFA', 'GAS', 'ATTIVO', NULL, NULL, NULL, NULL, 'x', 'x');`);
    const rows = () => ['agencies', 'agent_mandates', 'clients', 'contracts'].map((t) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r })));
    const before = rows();
    assert.deepEqual(checkSchema().map((i) => i.table), ['status_import_mappings']);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows(), before);
    const add = sqlite.prepare("INSERT INTO status_import_mappings (agency_id, columns_json, states_json, updated_at) VALUES (?, '{}', '{}', 'x')");
    add.run(null);
    add.run(917);
    assert.throws(() => add.run(null), /UNIQUE/, 'uno solo per i fornitori diretti');
    assert.throws(() => add.run(917), /UNIQUE/, 'uno solo per agenzia');
    sqlite.exec('DELETE FROM contracts WHERE client_id = 917; DELETE FROM clients WHERE id = 917; DELETE FROM agent_mandates WHERE id = 917; DELETE FROM agencies WHERE id = 917');
    assert.deepEqual(sqlite.prepare('SELECT agency_id as a FROM status_import_mappings').all().map((r) => r.a), [null], 'agenzia eliminata: via anche il suo abbinamento');
    sqlite.exec('DELETE FROM status_import_mappings');
  });
  test('migrazione 18: momento delle modifiche da file, vuoto sulle pratiche già in archivio', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`ALTER TABLE contracts DROP COLUMN file_updated_at; DELETE FROM db_version WHERE version >= 18;
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (918, ${user}, 'PRIVATE', 'DICIOTTO PROVA', 'x', 'x');
      INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, commission_expected, created_at, updated_at) VALUES (919, 918, ${user}, 'ALFA', 'LUCE', 'PAGATO', 12.5, 'x', 'x');`);
    const row = () => ({ ...sqlite.prepare('SELECT * FROM contracts WHERE id = 919').get() });
    const before = row();
    assert.deepEqual(checkSchema(), [{ table: 'contracts', column: 'file_updated_at', problem: 'COLONNA_MANCANTE' }]);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(row(), { ...before, file_updated_at: null });
    sqlite.exec('DELETE FROM contracts WHERE id = 919; DELETE FROM clients WHERE id = 918');
  });
  test('migrazione 19: storni vuoti sulle pratiche già KO; da lì in poi li segna il database, chiunque scriva', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`DROP TRIGGER IF EXISTS contracts_reversal; DROP TRIGGER IF EXISTS contracts_reversal_cleared;
      ALTER TABLE contracts DROP COLUMN commission_reversed; ALTER TABLE contracts DROP COLUMN reversal_date; DELETE FROM db_version WHERE version >= 19;
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (919, ${user}, 'PRIVATE', 'DICIANNOVE PROVA', 'x', 'x')`);
    const add = sqlite.prepare("INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, commission_paid, created_at, updated_at) VALUES (?, 919, ?, 'ALFA', 'LUCE', ?, ?, 'x', 'x')");
    add.run(920, user, 'KO', 40);
    add.run(921, user, 'PAGATO', -30);
    add.run(922, user, 'PAGATO', 50);
    add.run(923, user, 'PAGATO', null);
    add.run(924, user, 'ATTIVO', 60);
    add.run(925, user, 'BOZZA', 70);
    add.run(926, user, 'PAGATO', null);
    sqlite.exec('UPDATE contracts SET commission_expected = 35 WHERE id IN (926)');
    const rows = () => sqlite.prepare('SELECT * FROM contracts WHERE client_id = 919 ORDER BY id').all().map((r) => ({ ...r }));
    const before = rows();
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows(), before.map((r) => ({ ...r, commission_reversed: null, reversal_date: null })), 'quelle già KO restano vuote');
    const reversal = () => rows().map((r) => [r.id, r.commission_reversed, r.reversal_date]);
    const { localDay } = await import('../../shared/src/local-day.js');
    sqlite.exec("UPDATE contracts SET status = 'KO' WHERE client_id = 919");
    assert.deepEqual(reversal(), [[920, null, null], [921, null, null], [922, 50, localDay()], [923, null, null], [924, 60, localDay()], [925, null, null], [926, 35, localDay()]], 'tutte e sole quelle contate tra le pagate');
    sqlite.exec("UPDATE contracts SET status = 'PAGATO' WHERE id = 922");
    assert.deepEqual(reversal()[2], [922, null, null], 'tornata pagata: lo storno si toglie');
    sqlite.exec('DELETE FROM contracts WHERE client_id = 919; DELETE FROM clients WHERE id = 919');
  });
  test('migrazione 25: attese negative tolte solo se le conserva una riga stornata; quanto era pagato prima dello storno; regola nuova anche dopo quella vecchia', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    // @ts-expect-error ESM mjs module
    const { TRIGGERS } = await import('../src/db/triggers.mjs');
    const { sqlite } = await import('../src/db/connection.js');
    const { localDay } = await import('../../shared/src/local-day.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    // Com'era alla versione 24
    const triggers = () => sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((r) => ({ ...r }));
    const latest = triggers();
    sqlite.exec('DROP TRIGGER contracts_reversal; DROP TRIGGER portal_contracts_paid_before; ALTER TABLE portal_contracts DROP COLUMN paid_before_reversal; DELETE FROM db_version WHERE version >= 25');
    sqlite.exec(TRIGGERS[0].sql);
    sqlite.exec(`INSERT INTO portals (id, slug, name, base_url, adapter, created_at, updated_at) VALUES (925, 'venticinque', 'Portale Venticinque', 'https://venticinque.example.com', 'prova', 'x', 'x');
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (925, ${user}, 'PRIVATE', 'VENTICINQUE PROVA', 'x', 'x')`);
    const contract = sqlite.prepare("INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, commission_expected, commission_paid, created_at, updated_at) VALUES (?, 925, ?, 'ALFA', 'LUCE', ?, ?, ?, 'x', 'x')");
    const line = sqlite.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_id, stato, provvigione, first_seen_at, last_seen_at) VALUES (925, ?, ?, ?, ?, ?, 'x', 'x')");
    // Da una riga stornata; scritta a mano senza righe; con una riga stornata di un altro importo; con una riga non stornata; positiva
    for (const [id, expected, stato, amount] of [[950, -70, 'Stornato', -70], [951, -70, null, null], [952, -20, 'Stornato', -70], [953, -70, 'Ko', -70], [954, 70, 'Stornato', 70]] as Array<[number, number, string | null, number | null]>) {
      contract.run(id, user, 'KO', expected, null);
      if (stato) line.run(user, `r${id}`, id, stato, amount);
    }
    contract.run(955, user, 'PAGATO', 100, null);
    contract.run(956, user, 'PAGATO', 100, 70);
    contract.run(957, user, 'PAGATO', null, 70);
    line.run(user, 'r957', 957, 'Pagato', 70);
    const rows = () => sqlite.prepare('SELECT * FROM contracts WHERE client_id = 925 ORDER BY id').all().map((r) => ({ ...r }));
    const lines = () => sqlite.prepare('SELECT * FROM portal_contracts WHERE portal_id = 925 ORDER BY id').all().map((r) => ({ ...r }));
    const [before, saved] = [rows(), lines()];
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(triggers(), latest, 'le stesse regole di un database nuovo');
    assert.deepEqual(rows(), before.map((r) => (r.id === 950 ? { ...r, commission_expected: null } : r)));
    assert.deepEqual(lines(), saved.map((r) => ({ ...r, paid_before_reversal: null })), 'l\'importo resta sulla riga');
    // Il pagato non scritto si scrive quando la pratica diventa stornata; un importo detto da chi cambia lo stato resta
    sqlite.exec("UPDATE contracts SET status = 'KO', commission_reversed = 30 WHERE id = 955; UPDATE contracts SET status = 'KO' WHERE id IN (956, 957)");
    assert.deepEqual(rows().slice(5).map((r) => [r.id, r.commission_paid, r.commission_reversed, r.reversal_date]), [[955, 100, 30, localDay()], [956, 70, 70, localDay()], [957, 70, 70, localDay()]]);
    // Riga: pagata, stornata, corretta, stornata con altre parole, di nuovo pagata
    const paidBefore = (stato: string, amount: number) => { sqlite.prepare("UPDATE portal_contracts SET stato = ?, provvigione = ? WHERE line_key = 'r957'").run(stato, amount); return lines().at(-1)!.paid_before_reversal; };
    assert.deepEqual([paidBefore('Stornato', -30), paidBefore('Stornato', -50), paidBefore('Pagato - stornato', -50), paidBefore('Pagato', 70), paidBefore('Attivo', 70), paidBefore('Stornato', -70)], [70, 70, 70, null, null, null]);
    sqlite.exec('DELETE FROM portal_contracts WHERE portal_id = 925; DELETE FROM contracts WHERE client_id = 925; DELETE FROM clients WHERE id = 925; DELETE FROM portals WHERE id = 925');
  });
  test('migrazione 26: sito delle agenzie dai portali di solo collegamento, modulo di fornitori e portali, pagine iniziali; nessuna riga persa', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const { getSettings } = await import('../src/services/system/settings.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    const portalColumns = () => sqlite.prepare('PRAGMA table_info(portals)').all().map((r) => ({ ...r }));
    const fresh = portalColumns();
    // Come nelle versioni pubblicate: il tipo di portale di una sola agenzia già scritto come predefinito
    sqlite.exec(`ALTER TABLE portals ADD COLUMN adapter_old TEXT NOT NULL DEFAULT 'filament-report'; UPDATE portals SET adapter_old = adapter;
      ALTER TABLE portals DROP COLUMN adapter; ALTER TABLE portals RENAME COLUMN adapter_old TO adapter;
      INSERT INTO app_settings (key, value, updated_at) VALUES ('orgSubtitle', '"Agenzia plurimandataria"', 'x')`);
    sqlite.exec(`ALTER TABLE agencies DROP COLUMN website; ALTER TABLE suppliers DROP COLUMN module_id; ALTER TABLE portals DROP COLUMN module_id; ALTER TABLE users DROP COLUMN own_clients; DELETE FROM db_version WHERE version >= 26;
      INSERT INTO modules (id, enabled, enabled_at, name, version, contents_json) VALUES ('m-prova', 0, 'x', 'Modulo', '1.0.0', '{"portal":"letto-26"}');
      INSERT INTO portals (id, slug, name, base_url, adapter, created_at, updated_at) VALUES (926, 'crm-26', 'CRM', 'https://crm.example.com/area', 'solo-link', 'x', 'x'), (927, 'vuoto-26', 'Da completare', 'https://', 'solo-link', 'x', 'x'),
        (928, 'ex-26', 'Letto una volta', 'https://ex.example.com', 'solo-link', 'x', 'x'), (929, 'letto-26', 'Letto', 'https://letto.example.com', 'letto-26', 'x', 'x'), (930, 'altro-26', 'Di nessuno', 'https://altro.example.com', 'altro-26', 'x', 'x');
      INSERT INTO agencies (id, name, portal_id, created_at, updated_at) VALUES (926, 'Con sito', 926, 'x', 'x'), (927, 'Anche lei', 926, 'x', 'x'), (928, 'Indirizzo da completare', 927, 'x', 'x'),
        (929, 'Con righe lette', 928, 'x', 'x'), (930, 'Con portale', 929, 'x', 'x'), (931, 'Senza', NULL, 'x', 'x');
      INSERT INTO portal_contracts (portal_id, user_id, line_key, first_seen_at, last_seen_at) VALUES (928, ${user}, 'riga-26', 'x', 'x');
      INSERT INTO suppliers (id, slug, name, rules_json, updated_at) VALUES (926, 'del-modulo-26', 'DEL MODULO', '{}', 'x'), (927, 'a-mano-26', 'A MANO', '{}', 'x');
      INSERT INTO supplier_module_rules VALUES (926, 'm-prova', '{}', 'x');
      INSERT INTO users (id, username, password_hash, full_name, role, created_at) VALUES (926, 'uno-26', 'x', 'Uno', 'agent', 'x'), (927, 'due-26', 'x', 'Due', 'agent', 'x'), (928, 'tre-26', 'x', 'Tre', 'agent', 'x'), (929, 'capo-26', 'x', 'Capo', 'admin', 'x'), (930, 'ufficio-26', 'x', 'Ufficio', 'backoffice', 'x');
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (926, 'ui.startPage', '"/da-sanare"', 'x'), (927, 'ui.startPage', '"/pratiche/scadenze"', 'x'), (928, 'ui.startPage', '"/pratiche/contratti"', 'x'),
        (926, 'filter.prova', '"/da-sanare"', 'x');
      UPDATE agencies SET notes = 'Creata al collegamento del portale: completare ragione sociale e fornitori.' WHERE id = 930;
      UPDATE agencies SET notes = 'Creata al collegamento del portale: chiamare Mario' WHERE id = 931;
      INSERT INTO agent_mandates (id, user_id, kind, agency_id, status, notes, created_at, updated_at) VALUES (926, 926, 'AGENZIA', 930, 'ATTIVO', 'Creato al collegamento dell''account portale', 'x', 'x'), (927, 926, 'AGENZIA', 931, 'ATTIVO', 'Portale da chiedere', 'x', 'x'), (928, 929, 'AGENZIA', 931, 'ATTIVO', NULL, 'x', 'x');
      UPDATE roles SET description = 'Vede e gestisce solo i propri clienti, mandati e collegamenti al portale.' WHERE slug = 'agent'`);
    const tables = ['agencies', 'suppliers', 'portals', 'portal_contracts', 'supplier_module_rules', 'users', 'user_preferences', 'agent_mandates', 'roles'];
    const rows = () => new Map(tables.map((t) => [t, sqlite.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => ({ ...r }))]));
    const before = rows();
    assert.deepEqual(checkSchema().map((i) => `${i.table}.${i.column}`).sort(), ['agencies.website', 'portals.module_id', 'suppliers.module_id', 'users.own_clients']);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(portalColumns(), fresh, 'portali: stesse colonne di una base nuova');
    assert.equal(fresh.find((r) => r.name === 'adapter')!.dflt_value, "''", 'nessun tipo di portale già scritto');
    assert.equal(getSettings().orgSubtitle, 'Agenzia plurimandataria', 'il sottotitolo salvato resta');
    sqlite.exec("DELETE FROM app_settings WHERE key = 'orgSubtitle'");
    assert.equal(getSettings().orgSubtitle, '', 'mai salvato: non c\'è');
    const sites: Record<number, object> = { 926: { website: 'https://crm.example.com/area', portal_id: null }, 927: { website: 'https://crm.example.com/area', portal_id: null }, 928: { portal_id: null }, 929: { website: 'https://ex.example.com' } };
    const starts: Record<number, string> = { 926: '"/clienti/da-sistemare"', 928: '"/pratiche"' };
    const expected: Record<string, (r: Record<string, unknown>) => object> = {
      agencies: (r) => ({ ...r, website: null, ...sites[Number(r.id)], ...(r.id === 930 ? { notes: 'Creata al primo accesso: completare ragione sociale e fornitori.' } : {}) }),
      // I testi scritti dal programma perdono la parola «portale»; quelli delle persone restano come sono
      agent_mandates: (r) => (r.id === 926 ? { ...r, notes: 'Creato al primo accesso' } : r),
      roles: (r) => (r.slug === 'agent' ? { ...r, description: 'Vede e gestisce solo i propri clienti e mandati.' } : r),
      suppliers: (r) => ({ ...r, module_id: r.id === 926 ? 'm-prova' : null }),
      portals: (r) => ({ ...r, module_id: r.id === 929 ? 'm-prova' : null }),
      // Migrazione 27: segue clienti propri chi è Agente, e chi non lo è più ma ha un mandato o un cliente
      users: (r) => ({ ...r, own_clients: r.role === 'agent' || r.id === 929 ? 1 : 0 }),
      user_preferences: (r) => (r.pref_key === 'ui.startPage' && starts[Number(r.user_id)] ? { ...r, value_json: starts[Number(r.user_id)] } : r)
    };
    const after = rows();
    for (const t of tables) assert.deepEqual(after.get(t), before.get(t)!.map(expected[t] ?? ((r) => r)), t);
    sqlite.exec(`DELETE FROM portal_contracts WHERE portal_id = 928; DELETE FROM agent_mandates WHERE id IN (926, 927, 928); DELETE FROM agencies WHERE id BETWEEN 926 AND 931; DELETE FROM portals WHERE id BETWEEN 926 AND 930;
      DELETE FROM suppliers WHERE id IN (926, 927); DELETE FROM users WHERE id BETWEEN 926 AND 930; DELETE FROM modules WHERE id = 'm-prova'`);
  });
  test('migrazione 28: le regole del modulo lasciano il fornitore e vanno alle sue agenzie, con le voci cambiate a mano e le zone', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const { rulesLevel, zoneCondition } = await import('../src/services/suppliers/affiliations.js');
    sqlite.exec(`DROP TABLE supplier_module_rules; ALTER TABLE territorial_rules DROP COLUMN module_id; DELETE FROM db_version WHERE version >= 28;
      CREATE TABLE supplier_module_rules (supplier_id INTEGER PRIMARY KEY REFERENCES suppliers(id) ON DELETE CASCADE, module_id TEXT NOT NULL, rules_json TEXT NOT NULL, hand_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO portals (id, slug, name, base_url, adapter, module_id, created_at, updated_at) VALUES (928, 'p-28', 'Portale', 'https://p.example.com', 'p-28', 'con-portale', 'x', 'x');
      INSERT INTO agencies (id, name, portal_id, created_at, updated_at) VALUES (928, 'Con modulo', 928, 'x', 'x'), (929, 'Senza modulo', NULL, 'x', 'x');
      INSERT INTO suppliers (id, slug, name, rules_json, updated_at) VALUES
        (928, 'agenzia-28', 'A', '{"slug":"agenzia-28","name":"A","maxAgeYears":70,"maxBusinessKwh":3,"requireVisuraForBusiness":true,"sources":[]}', 'x'),
        (929, 'tutti-28', 'T', '{"slug":"tutti-28","name":"T","maxAgeYears":75}', 'x'), (930, 'mano-28', 'M', '{"slug":"mano-28","name":"M","maxAgeYears":60}', 'x');
      INSERT INTO supplier_module_rules VALUES (928, 'con-portale', '{"maxAgeYears":80,"maxBusinessKwh":3,"requireColorId":true,"sources":[]}', '{"maxAgeYears":70,"requireColorId":null,"requireVisuraForBusiness":true}', 'x'),
        (929, 'senza-portale', '{"maxAgeYears":80,"requireColorId":true}', '{"maxAgeYears":75,"requireColorId":null}', 'x');
      INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (928, 928, '{"requireVisuraForBusiness":null}', 'x'), (929, 928, '{"maxAgeYears":65}', 'x');
      INSERT INTO territorial_rules (supplier_slug, rule_kind, updated_at) VALUES ('agenzia-28', 'ZONA', 'x'), ('tutti-28', 'ZONA', 'x')`);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    const written = (id: number) => JSON.parse(String(sqlite.prepare('SELECT rules_json as r FROM suppliers WHERE id = ?').get(id)!.r));
    assert.deepEqual(written(928), { slug: 'agenzia-28', name: 'A' }, 'il livello del fornitore è vuoto, da compilare');
    assert.deepEqual(written(930), { slug: 'mano-28', name: 'M', maxAgeYears: 60 }, 'scritto a mano: resta com\'è');
    const seen = (id: number, key?: string) => { const r = rulesLevel(id, key).rules; return [r.maxAgeYears, r.maxBusinessKwh, r.requireColorId, r.requireVisuraForBusiness]; };
    assert.deepEqual(seen(928, 'a:928'), [70, 3, undefined, undefined], 'per la sua agenzia le stesse regole di prima, e la voce fissata per lei vince');
    assert.deepEqual(seen(928, 'a:929'), [65, undefined, undefined, undefined], 'le altre agenzie tengono solo le loro');
    assert.deepEqual(seen(928, 'diretti'), [undefined, undefined, undefined, undefined]);
    assert.deepEqual([seen(929), seen(929, 'a:929')], [[75, undefined, undefined, undefined], [75, undefined, undefined, undefined]], 'un modulo senza portale vale per tutti, come prima');
    const zones = (slug: string, key: string) => sqlite.prepare(`SELECT COUNT(*) as c FROM territorial_rules WHERE supplier_slug = ? AND rule_kind = 'ZONA' AND ${zoneCondition('ZONA', key)}`).get(slug)!.c;
    assert.deepEqual([zones('agenzia-28', 'a:928'), zones('agenzia-28', 'a:929'), zones('tutti-28', 'a:929')], [1, 0, 1]);
    sqlite.exec("DELETE FROM territorial_rules WHERE supplier_slug LIKE '%-28'; DELETE FROM suppliers WHERE id IN (928, 929, 930); DELETE FROM agencies WHERE id IN (928, 929); DELETE FROM portals WHERE id = 928");
  });
  test('prima agenzia collegata a un modulo (#338): le regole scritte a mano sul fornitore restano sull\'agenzia, la seconda eredita il modulo', async () => {
    const { sqlite } = await import('../src/db/connection.js');
    const { preserveSupplierOverridesForFirstAgency } = await import('../src/db/rule-levels.js');
    const { rulesLevel, saveDifferences } = await import('../src/services/suppliers/affiliations.js');
    const { defaultSupplierRules } = await import('../src/services/suppliers/mandates.js');
    sqlite.exec(`INSERT INTO portals (id, slug, name, base_url, adapter, module_id, created_at, updated_at) VALUES (938, 'p-338', 'Portale 338', 'https://p338.example.com', 'p-338', 'mod-338', 'x', 'x');
      INSERT INTO suppliers (id, slug, name, rules_json, updated_at) VALUES (938, 'sup-338', 'Sup 338', '{"slug":"sup-338","name":"Sup 338","maxAgeYears":70}', 'x');
      INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, updated_at) VALUES (938, 'mod-338', '{"maxAgeYears":80,"requireColorId":true}', 'x');
      INSERT INTO agencies (id, name, portal_id, created_at, updated_at) VALUES (938, 'Prima 338', 938, 'x', 'x');`);
    sqlite.prepare('INSERT INTO suppliers (id, slug, name, rules_json, updated_at) VALUES (940, ?, ?, ?, ?)').run('sup-338-vuoto', 'Vuoto 338', JSON.stringify(defaultSupplierRules('sup-338-vuoto', 'Vuoto 338')), 'x');
    sqlite.exec(`INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, updated_at) VALUES (940, 'mod-338', '{"allowedProfiles":["PRIVATE"],"maxAgeYears":80}', 'x')`);
    // Finché non viene preservata la voce manuale, il modulo vince sull'agenzia; con preserveSupplierOverridesForFirstAgency resta 70
    preserveSupplierOverridesForFirstAgency(938, 938);
    assert.deepEqual([rulesLevel(938, 'a:938').rules.maxAgeYears, rulesLevel(938, 'a:938').rules.requireColorId], [70, true]);
    // Un fornitore con sole regole segnaposto NON crea eccezioni finte sull'agenzia
    assert.deepEqual(rulesLevel(940, 'a:938').rules.allowedProfiles, ['PRIVATE']);
    assert.equal(sqlite.prepare('SELECT COUNT(*) as n FROM affiliation_supplier_rules WHERE supplier_id = 940').get()!.n, 0);
    // Il fornitore mantiene la propria regola manuale
    assert.equal(rulesLevel(938).rules.maxAgeYears, 70);
    // Rimuovendo l'eccezione dall'agenzia, torna a valere la regola del modulo (80)
    saveDifferences(938, 938, rulesLevel(938, 'a:938').base, {});
    assert.equal(rulesLevel(938, 'a:938').rules.maxAgeYears, 80);
    // Una seconda agenzia sullo stesso portale/modulo NON eredita il override scritto sul fornitore
    sqlite.exec("INSERT INTO agencies (id, name, portal_id, created_at, updated_at) VALUES (939, 'Seconda 338', 938, 'x', 'x')");
    preserveSupplierOverridesForFirstAgency(938, 939);
    assert.equal(rulesLevel(938, 'a:939').rules.maxAgeYears, 80);
    sqlite.exec("DELETE FROM affiliation_supplier_rules WHERE supplier_id IN (938, 940); DELETE FROM supplier_module_rules WHERE supplier_id IN (938, 940); DELETE FROM agencies WHERE id IN (938, 939); DELETE FROM portals WHERE id = 938; DELETE FROM suppliers WHERE id IN (938, 940)");
  });
  test('migrazione 20: righe del portale da controllare, nessuna tra quelle già lette', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`ALTER TABLE portal_contracts DROP COLUMN check_contract_id; ALTER TABLE portal_contracts DROP COLUMN checked_at; DROP INDEX idx_pc_contract; DELETE FROM db_version WHERE version >= 20;
      INSERT INTO portals (id, slug, name, base_url, adapter, created_at, updated_at) VALUES (920, 'venti', 'Portale Venti', 'https://venti.example.com', 'prova', 'x', 'x');
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (920, ${user}, 'PRIVATE', 'VENTI PROVA', 'x', 'x');
      INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, created_at, updated_at) VALUES (930, 920, ${user}, 'ALFA', 'LUCE', 'PAGATO', 'x', 'x');
      INSERT INTO portal_contracts (id, portal_id, user_id, line_key, contract_id, client_id, stato, first_seen_at, last_seen_at) VALUES (920, 920, ${user}, 'a', 930, 920, 'Pagato', 'x', 'x'), (921, 920, ${user}, 'b', NULL, NULL, 'KO', 'x', 'x');`);
    const rows = () => sqlite.prepare('SELECT * FROM portal_contracts WHERE portal_id = 920 ORDER BY id').all().map((r) => ({ ...r }));
    const before = rows();
    assert.deepEqual(checkSchema().map((i) => i.column), ['check_contract_id', 'checked_at']);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.ok(sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_pc_contract'").get(), 'indice sulla pratica');
    assert.deepEqual(rows(), before.map((r) => ({ ...r, check_contract_id: null, checked_at: null })));
    sqlite.exec('UPDATE portal_contracts SET check_contract_id = 930 WHERE id = 921; DELETE FROM contracts WHERE id = 930');
    assert.deepEqual(rows().map((r) => [r.contract_id, r.check_contract_id]), [[null, null], [null, null]], 'pratica eliminata: la riga non la indica più');
    sqlite.exec('DELETE FROM portals WHERE id = 920; DELETE FROM clients WHERE id = 920');
  });
  test('migrazione 22: tipo di contatto ed esecuzione anticipata dalla scheda cliente, che non cambia', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec('ALTER TABLE contracts DROP COLUMN contact_type; ALTER TABLE contracts DROP COLUMN early_execution; DELETE FROM db_version WHERE version >= 22');
    const modes: Array<[string | null, number]> = [['PORTA_A_PORTA', 1], ['CONTATTO_CLIENTE', 0], ['APPUNTAMENTO', 1], [null, 0]];
    for (const [i, [mode, early]] of modes.entries()) {
      sqlite.prepare("INSERT INTO clients (id, assigned_agent_id, client_type, display_name, modalita_contatto, rinuncia_ripensamento, created_at, updated_at) VALUES (?, ?, 'PRIVATE', 'VENTIDUE PROVA', ?, ?, 'x', 'x')").run(940 + i, user, mode, early);
      sqlite.prepare("INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, commission_paid, created_at, updated_at) VALUES (?, ?, ?, 'ALFA', 'LUCE', 'PAGATO', 12, 'x', 'x')").run(940 + i, 940 + i, user);
    }
    const rows = (table: string) => sqlite.prepare(`SELECT * FROM ${table} WHERE id BETWEEN 940 AND 943 ORDER BY id`).all().map((r) => ({ ...r }));
    const [clientsBefore, before] = [rows('clients'), rows('contracts')];
    assert.deepEqual(checkSchema().map((i) => i.column), ['contact_type', 'early_execution']);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    const expected = [['VISITA_NON_RICHIESTA', 1], ['VISITA_RICHIESTA', null], [null, 1], [null, null]]; // si copia solo il sì
    assert.deepEqual(rows('contracts'), before.map((r, i) => ({ ...r, contact_type: expected[i][0], early_execution: expected[i][1] })));
    assert.deepEqual(rows('clients'), clientsBefore);
    // Chi scrive le pratiche senza conoscere le colonne nuove (importazioni, portali) le lascia vuote
    sqlite.exec(`INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, created_at, updated_at) VALUES (944, 940, ${user}, 'ALFA', 'GAS', 'x', 'x')`);
    assert.deepEqual({ ...sqlite.prepare('SELECT contact_type, early_execution FROM contracts WHERE id = 944').get() }, { contact_type: null, early_execution: null });
    sqlite.exec('DELETE FROM contracts WHERE id BETWEEN 940 AND 944; DELETE FROM clients WHERE id BETWEEN 940 AND 943');
  });
  test('migrazione 23: date di consegna vuote, le pratiche restano com\'erano', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    sqlite.exec(`ALTER TABLE contracts DROP COLUMN summary_sheet_date; ALTER TABLE contracts DROP COLUMN contract_copy_date; DELETE FROM db_version WHERE version >= 23;
      INSERT INTO clients (id, assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (950, ${user}, 'PRIVATE', 'VENTITRE PROVA', 'x', 'x');
      INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, sign_date, created_at, updated_at) VALUES (950, 950, ${user}, 'ALFA', 'LUCE', 'PAGATO', '2025-02-01', 'x', 'x');`);
    const row = () => ({ ...sqlite.prepare('SELECT * FROM contracts WHERE id = 950').get() });
    const before = row();
    assert.deepEqual(checkSchema().map((i) => i.column), ['summary_sheet_date', 'contract_copy_date']);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(row(), { ...before, summary_sheet_date: null, contract_copy_date: null });
    sqlite.exec('DELETE FROM contracts WHERE id = 950; DELETE FROM clients WHERE id = 950');
  });
  test('migrazione 24: data, origine e fornitore del consenso marketing vuoti; il consenso dato prima resta', async () => {
    const { applyVersionedMigrations, checkSchema } = await import('../src/db/versions.js');
    const { sqlite } = await import('../src/db/connection.js');
    const user = Number(sqlite.prepare('SELECT id FROM users LIMIT 1').get()!.id);
    const columns = ['consenso_marketing_data', 'consenso_marketing_origine', 'consenso_marketing_fornitore_id'];
    sqlite.exec(`${columns.map((c) => `ALTER TABLE clients DROP COLUMN ${c};`).join(' ')} DELETE FROM db_version WHERE version = 24`);
    for (const [i, consent] of [1, 0].entries()) {
      sqlite.prepare("INSERT INTO clients (id, assigned_agent_id, client_type, display_name, consenso_marketing, created_at, updated_at) VALUES (?, ?, 'PRIVATE', 'VENTIQUATTRO PROVA', ?, 'x', 'x')").run(960 + i, user, consent);
    }
    const rows = () => sqlite.prepare('SELECT * FROM clients WHERE id IN (960, 961) ORDER BY id').all().map((r) => ({ ...r }));
    const before = rows();
    assert.deepEqual(checkSchema().map((i) => i.column), columns);
    applyVersionedMigrations();
    assert.deepEqual(checkSchema(), []);
    assert.deepEqual(rows(), before.map((r) => ({ ...r, consenso_marketing_data: null, consenso_marketing_origine: null, consenso_marketing_fornitore_id: null })));
    // Il fornitore eliminato per altra via non lascia un riferimento a vuoto
    sqlite.exec("INSERT INTO suppliers (id, slug, name, rules_json, updated_at) VALUES (960, 'prova-960', 'PROVA 960', '{}', 'x'); UPDATE clients SET consenso_marketing_fornitore_id = 960 WHERE id = 960; DELETE FROM suppliers WHERE id = 960");
    assert.equal(sqlite.prepare('SELECT consenso_marketing_fornitore_id AS s FROM clients WHERE id = 960').get()!.s, null);
    sqlite.exec('DELETE FROM clients WHERE id IN (960, 961)');
  });
  test('loghi: portale, poi sito, poi a mano; quello tolto dal portale non torna, l\'unione li conserva', async () => {
    const L = await import('../src/services/suppliers/supplier-logos.js');
    const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, n)]);
    assert.equal(L.saveSupplierLogo('alfa', Buffer.from('<html><script>1</script></html>'), 'MANUALE'), false, 'non è un\'immagine');
    assert.equal(L.saveSupplierLogo('alfa', Buffer.concat([png(1), Buffer.alloc(600 * 1024)]), 'MANUALE'), false, 'troppo grande');
    assert.equal(L.logoType(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
    assert.ok(L.wantsPortalLogo('alfa'));
    assert.ok(L.saveSupplierLogo('Alfa', png(1), 'PORTALE'));
    assert.equal(L.wantsPortalLogo('ALFA'), false);
    L.removeSupplierLogo('alfa');
    assert.equal(L.getSupplierLogo('alfa'), null);
    assert.equal(L.wantsPortalLogo('alfa'), false, 'tolto a mano: non si riscarica');
    assert.ok(L.saveSupplierLogo('alfa', png(2), 'MANUALE'));
    assert.equal(L.wantsPortalLogo('alfa'), false);
    assert.deepEqual(L.getSupplierLogo('alfa')?.data, png(2));
    assert.ok(L.saveSupplierLogo('alfa', png(3), 'SITO', 'https://www.example.com'));
    assert.deepEqual(L.getSupplierLogo('alfa')?.data, png(3), 'il sito viene prima di quello a mano');
    assert.ok(L.saveSupplierLogo('alfa', png(4), 'PORTALE'));
    assert.deepEqual(L.getSupplierLogo('alfa')?.data, png(4), 'il portale viene prima del sito');
    assert.deepEqual(L.listSupplierLogos().logos.map((l) => [l.slug, l.origin, l.hasOwn]), [['alfa', 'PORTALE', true]]);
    L.removeSupplierLogo('alfa');
    assert.deepEqual(L.getSupplierLogo('alfa')?.data, png(3));
    L.removeSupplierLogo('alfa');
    L.mergeSupplierLogos('alfa', 'beta');
    assert.deepEqual(L.getSupplierLogo('beta')?.data, png(2));
    assert.equal(L.getSupplierLogo('alfa'), null);
    L.removeSupplierLogo('beta');
    assert.ok(L.wantsPortalLogo('beta'), 'tolto il manuale: può tornare quello del portale');
  });
});

describe('indirizzo di fornitura', async () => {
  const { formatAddress, inheritedAddressFrom, sameAddress, supplyAddressParts } = await import('../src/services/clients/address.js');
  const home = { via: 'VIA ROMA', civico: '10', cap: '46100', comune: 'MANTOVA', provincia: 'MN' };
  const none = { via: null, civico: null, cap: null, comune: null, provincia: null };
  test('tutto dell\'utenza o tutto della residenza, mai un misto', () => {
    assert.equal(supplyAddressParts({ ...none, sameAsMain: 1 }, home), home);
    assert.equal(supplyAddressParts({ ...none, comune: 'mantova', sameAsMain: 1 }, home), home, 'stesso comune: residenza');
    assert.equal(formatAddress(supplyAddressParts({ ...none, cap: '37100', comune: 'VERONA', provincia: 'VR', sameAsMain: 1 }, home)), '37100 VERONA (VR)');
    assert.equal(formatAddress(supplyAddressParts({ ...none, via: 'VIA PO', comune: 'VERONA', sameAsMain: 1 }, home)), 'VIA PO, VERONA');
    assert.equal(formatAddress(supplyAddressParts({ ...none, sameAsMain: 0 }, home)), '');
  });
  test('origine: dell\'utenza, della residenza di un privato o della sede degli altri', () => {
    const row = { spSameAsMain: 1, clVia: 'VIA ROMA', clCiv: '10', clComune: 'MANTOVA' };
    assert.deepEqual(['PRIVATE', 'BUSINESS', 'CONDOMINIUM'].map((t) => inheritedAddressFrom(row, t)), ['residenza', 'sede', 'sede']);
    assert.equal(inheritedAddressFrom({ ...row, spComune: 'Mantova' }, 'PRIVATE'), 'residenza', 'solo lo stesso comune');
    for (const own of [{ spVia: 'VIA PO' }, { spComune: 'VERONA' }, { spSameAsMain: 0 }]) assert.equal(inheritedAddressFrom({ ...row, ...own }, 'PRIVATE'), null);
  });
  test('confronto senza badare a maiuscole e punteggiatura', () => {
    assert.ok(sameAddress(home, { ...home, via: 'Via  Roma,', comune: 'Mantova ' }));
    assert.ok(!sameAddress(home, { ...home, civico: '12' }));
  });
});

describe('Scheda raccolta dati', async () => {
  const { buildClientPayloadFromPdf, parseItalianNumber } = await import('../src/pdf/scheda-to-client.js');
  test('consenso marketing dato di nuovo: i dati di quello tolto non valgono come prova', () => {
    const details = { consensoMarketingData: '2025-01-10', consensoMarketingOrigine: 'VOCE_REGISTRATA', consensoMarketingFornitoreId: 1 };
    const sheet = (before: boolean, ticked: boolean) => {
      const existing = { displayName: 'PROVA', consensoMarketing: before, ...details } as unknown as NonNullable<Parameters<typeof buildClientPayloadFromPdf>[3]>;
      const saved = { ...existing, ...buildClientPayloadFromPdf('privati', {}, { consenso_marketing: ticked }, existing) };
      return [saved.consensoMarketing, saved.consensoMarketingData, saved.consensoMarketingOrigine, saved.consensoMarketingFornitoreId];
    };
    assert.deepEqual(sheet(false, true), [true, null, null, null]);
    assert.deepEqual(sheet(true, true), [true, ...Object.values(details)]);
    assert.deepEqual(sheet(true, false), [false, ...Object.values(details)]);
  });
  test('numeri scritti all\'italiana', () => {
    assert.equal(parseItalianNumber('3.200'), 3200);
    assert.equal(parseItalianNumber('1.234.567'), 1234567);
    assert.equal(parseItalianNumber('1.234,5'), 1234.5);
    assert.equal(parseItalianNumber('650,40'), 650.4);
    assert.equal(parseItalianNumber('650.4'), 650.4);
    assert.equal(parseItalianNumber('2700 kWh'), 2700);
    assert.equal(parseItalianNumber('€ 1.200,00'), 1200);
    assert.equal(parseItalianNumber('3.300', { decimalPoint: true }), 3.3, 'potenza in kW');
    assert.equal(parseItalianNumber('4,5', { decimalPoint: true }), 4.5);
    for (const s of ['', '  ', 'circa', '10/12', undefined]) assert.equal(parseItalianNumber(s), null);
  });
});

describe('PDA: compilazione del PDF', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const { fillPdaTemplate } = await import('../src/pda/pda-engine.js');
  const { natoInItalia, titoloUnico } = await import('../src/pda/templates/common.js');
  type Template = Parameters<typeof fillPdaTemplate>[0];

  test('scelte già segnate nel PDF vuoto, menu e testo che si riduce', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([400, 400]);
    const form = pdf.getForm();
    const radio = form.createRadioGroup('titolo');
    radio.addOptionToPage('Proprietario', page, { x: 10, y: 10, width: 10, height: 10 });
    radio.addOptionToPage('Inquilino', page, { x: 30, y: 10, width: 10, height: 10 });
    radio.select('Inquilino');
    const sesso = form.createDropdown('sesso');
    sesso.setOptions(['M', 'F']);
    sesso.select('F');
    sesso.addToPage(page, { x: 10, y: 40, width: 40, height: 14 });
    form.createTextField('stretto').addToPage(page, { x: 10, y: 80, width: 100, height: 14 });
    const template = {
      id: 'prova', mode: 'acroform', clearFields: ['titolo', 'sesso'],
      fields: [
        { kind: 'acroCheck', name: 'titolo', option: '0', when: 'proprietario' }, // pdf-lib numera le opzioni che crea
        { kind: 'acroText', name: 'sesso', value: 'sesso' },
        { kind: 'acroText', name: 'stretto', value: 'testo', fit: true }
      ]
    } as unknown as Template;
    const bytes = await pdf.save();
    const fill = async (data: Record<string, unknown>) => {
      const r = await fillPdaTemplate(template, bytes, data as never);
      return { r, form: (await PDFDocument.load(r.bytes)).getForm() };
    };
    const vuoto = await fill({});
    assert.equal(vuoto.form.getRadioGroup('titolo').getSelected(), undefined);
    assert.deepEqual(vuoto.form.getDropdown('sesso').getSelected(), []);
    const pieno = await fill({ proprietario: true, sesso: 'M', testo: 'CARTA DI IDENTITA CA12345XY MANTOVA' });
    assert.equal(pieno.form.getRadioGroup('titolo').getSelected(), 'Proprietario');
    assert.deepEqual(pieno.form.getDropdown('sesso').getSelected(), ['M']);
    const size = Number(/([\d.]+) Tf/.exec(pieno.form.getTextField('stretto').acroField.getDefaultAppearance() || '')?.[1]);
    assert.ok(size >= 5 && size < 9, `font ridotto (${size})`);
    assert.equal((await fill({ sesso: 'X' })).r.warnings.length, 1, 'opzione che non esiste: avviso');
  });

  test('titolo unico e nascita in Italia', () => {
    const titolo = (d: Record<string, unknown>) => titoloUnico(d as never);
    assert.equal(titolo({}), '');
    assert.equal(titolo({ haLuce: true, haGas: true, luceTitolo: 'AFFITTO', gasTitolo: 'AFFITTO' }), 'AFFITTO');
    assert.equal(titolo({ haLuce: true, haGas: true, luceTitolo: 'AFFITTO', gasTitolo: '' }), '');
    assert.equal(natoInItalia('RSSMRA80A01F205X'), true);
    assert.equal(natoInItalia('RSSMRA80A01Z404X'), false);
    assert.equal(natoInItalia(''), false);
  });
});

describe('PDA: dati e correzioni in revisione', async () => {
  const { applyOverrides, buildPdaData, legalForm } = await import('../src/pda/pda-data.js');
  const user = { id: 1, fullName: 'Agente Prova', role: 'agent' } as unknown as Parameters<typeof buildPdaData>[2];
  const person = { id: 1, client_type: 'PRIVATE', assigned_agent_id: 1, cognome: 'Rossi', nome: 'Mario', display_name: 'ROSSI MARIO', codice_fiscale: 'RSSMRA80A01F205X', residenza_via: 'Via Roma', residenza_civ: '10', residenza_cap: '46100', residenza_comune: 'Mantova', residenza_prov: 'MN', modalita_pagamento: 'SDD', doc_tipo: 'CI' };
  const luce = { id: 1, commodity: 'LUCE', code: 'IT001E12345678', indirizzo_uguale_principale: 1 };
  const gas = { id: 2, commodity: 'GAS', code: '00881234567890', indirizzo_uguale_principale: 0, via: 'Via Po', civico: '7', cap: '20100', comune: 'Milano', provincia: 'MI' };
  const build = (client: Record<string, unknown>, supplyPoints: Array<Record<string, unknown>> = [luce, gas], contracts: Array<Record<string, unknown>> = [], supplierSlug?: string) =>
    buildPdaData({ client, supplyPoints, contracts }, { clientId: 1, template: supplierSlug ? { supplierSlug } as never : undefined }, user);
  const IBAN = 'IT60X0542811101000000123456';

  test('nome corretto: segue ovunque, anche nell\'intestatario del conto', () => {
    const d = applyOverrides(build(person), { cognome: 'BIANCHI', cf: 'BNCMRA80A01F205D' });
    assert.deepEqual([d.nomeCognome, d.cognomeNome, d.intestatario, d.sepaNome, d.sepaCf], ['MARIO BIANCHI', 'BIANCHI MARIO', 'MARIO BIANCHI', 'MARIO BIANCHI', 'BNCMRA80A01F205D']);
    assert.equal(applyOverrides(build(person), { cognome: 'BIANCHI', sepaNome: 'ANNA VERDI' }).sepaNome, 'ANNA VERDI');
  });
  test('pagamento: l\'IBAN scritto in revisione attiva l\'addebito; senza IBAN non diventa bollettino', () => {
    const base = build(person);
    assert.deepEqual([base.pagamentoSdd, base.pagamentoBollettino], [false, false]);
    const typed = applyOverrides(base, { iban: IBAN });
    assert.deepEqual([typed.pagamentoSdd, typed.pagamentoBollettino, typed.ibanAbi], [true, false, '05428']);
    assert.equal(applyOverrides(base, { iban: IBAN, pagamentoSdd: false }).pagamentoSdd, false);
    const slip = applyOverrides(build({ ...person, iban: IBAN }), { pagamentoBollettino: true });
    assert.deepEqual([slip.pagamentoSdd, slip.pagamentoLabel], [false, 'BOLLETTINO']);
    assert.equal(applyOverrides(build({ ...person, modalita_pagamento: 'BOLLETTINO' }), { iban: IBAN }).pagamentoSdd, false);
  });
  test('indirizzo unico: tutto luce o tutto gas, anche dopo una correzione', () => {
    const d = applyOverrides(build(person), { luceVia: 'VIA NUOVA', luceCivico: '', luceComune: 'TORINO', luceCap: '10100', luceProv: 'TO' });
    assert.deepEqual([d.fornVia, d.fornCivico, d.fornCap, d.fornComune, d.fornProv], ['VIA NUOVA', '', '10100', 'TORINO', 'TO']);
    assert.equal(d.luceIndirizzoCompleto, 'VIA NUOVA - 10100 TORINO (TO)');
    const g = build(person, [gas]);
    assert.deepEqual([g.fornVia, g.fornCivico, g.fornComune], ['VIA PO', '7', 'MILANO']);
  });
  test('tipo di documento corretto a mano: cambia anche la casella', () => {
    const code = (docTipo: string) => applyOverrides(build(person), { docTipo }).docTipoCodice;
    assert.deepEqual([code('patente'), code("Carta d'identità"), code('CI'), code('Passaporto'), code('altro')], ['PATENTE', 'CI', 'CI', 'PASSAPORTO', '']);
  });
  test('azienda: contatti aggiornati in Anagrafica, forma giuridica leggibile, conto del titolare', () => {
    const company = { client_type: 'BUSINESS', assigned_agent_id: 1, ragione_sociale: 'Prova S.r.l.', display_name: 'PROVA S.R.L.', forma_giuridica: 'SRL_SPA', partita_iva: '12345678903', email: 'vecchia@example.com', email_amm: 'nuova@example.com', cellulare: '3330000000', rapp_cellulare: '3339999999', rapp_nome: 'Anna', rapp_cognome: 'Bianchi', rapp_cf: 'BNCNNA75E50L736X', cc_intestatario_tipo: 'DITTA_PF' };
    const d = build(company);
    assert.deepEqual([d.email, d.cellulare, d.formaGiuridica, d.sepaNome, d.sepaCf], ['NUOVA@EXAMPLE.COM', '3339999999', 'SRL', 'ANNA BIANCHI', 'BNCNNA75E50L736X']);
    assert.equal(applyOverrides(d, { cellulare: '3331112222' }).rappCellulare, '3331112222');
    assert.deepEqual(['ALFA SPA', 'ALFA', 'ALFA SRLS'].map((n) => legalForm('SRL_SPA', n)), ['SPA', 'SRL / SPA', 'SRLS']);
    assert.deepEqual([legalForm('SNC_SAS', 'ROSSI S.A.S.'), legalForm('DITTA_IND', ''), legalForm(null, 'X')], ['SAS', 'DITTA INDIVIDUALE', '']);
  });
  test('codice fiscale azienda: del titolare solo per le ditte individuali', () => {
    const cf = (o: Record<string, unknown>) => build({ client_type: 'BUSINESS', assigned_agent_id: 1, ragione_sociale: 'BAR DI ROSSI MARIO', partita_iva: '12345678903', codice_fiscale: 'RSSMRA80A01F205X', ...o }).cfAzienda;
    assert.equal(cf({}), 'RSSMRA80A01F205X');
    assert.equal(cf({ cf_azienda: '00743110157' }), '00743110157', 'vale quello scritto in scheda');
    assert.equal(cf({ codice_fiscale: null, rapp_cf: 'RSSMRA80A01F205X' }), '12345678903', 'il solo rappresentante non basta');
    for (const s of ['PROVA SRL', 'PROVA S.N.C. DI ROSSI MARIO', 'ROSSI S.S. SOC. AGRICOLA', 'PROVA S. R. L.']) assert.equal(cf({ ragione_sociale: s }), '12345678903', s);
    assert.equal(cf({ forma_giuridica: 'SNC_SAS' }), '12345678903');
    assert.equal(cf({ forma_giuridica: 'DITTA_IND' }), 'RSSMRA80A01F205X');
  });
  test('uso del gas: gli usi spuntati, altrimenti la categoria letta in bolletta', () => {
    const usi = (g: Record<string, unknown>, over?: Record<string, unknown>) => {
      const d = applyOverrides(build(person, [{ ...gas, ...g }]), over);
      return [d.gasUsoRisc, d.gasUsoCottAcqua, d.gasUsoCottura, d.gasUsoTec];
    };
    assert.deepEqual(usi({ codice_uso: 'C3' }), [true, true, false, false]);
    assert.deepEqual(usi({ codice_uso: 'C2' }), [false, true, false, false]);
    assert.deepEqual(usi({ codice_uso: 'C5' }), [false, false, false, false]);
    assert.deepEqual(usi({ codice_uso: 'C3', gas_usi_json: '{"cottura":true}' }), [false, true, true, false]);
    assert.deepEqual(usi({}, { gasCodiceUso: 'C1' }), [true, false, false, false]);
  });
  test('offerta proposta: un KO solo se non c\'è altro', () => {
    const ko = { supplier_slug: 'alfa', commodity: 'LUCE', status: 'KO', supply_point_id: 1, offer_name: 'Rifiutata' };
    const ok = { supplier_slug: 'alfa', commodity: 'LUCE', status: 'ATTIVO', supply_point_id: null, offer_name: 'Buona' };
    assert.equal(build(person, [luce], [ko, ok], 'alfa').offertaLuce, 'BUONA');
    assert.equal(build(person, [luce], [ko], 'alfa').offertaLuce, 'RIFIUTATA');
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
    const { ruleSourcesInfo } = await import('../src/services/suppliers/supplier-info.js');
    await initDatabase();
    const add = (file: string, category: string, date: string) => Number(sqlite
      .prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, updated_date, synced_at) VALUES ('Alfa', 'alfa', '', ?, ?, ?, ?)")
      .run(file, category, date, date).lastInsertRowid);
    const rules = { sources: [{ file: 'Vademecum Alfa.pdf', docDate: '2026-03-01', readAt: '2026-04-10' }] };
    const id = add('Vademecum Alfa.pdf', 'VADEMECUM', '2026-03-01');
    add('CTE Alfa.pdf', 'CTE', '2026-06-01');
    assert.deepEqual(ruleSourcesInfo('alfa', rules, []), { items: [{ ...rules.sources[0], documentId: id, removedDate: null }], newer: null, withdrawnZones: [] }, 'una CTE nuova non cambia le regole');
    const id2 = add('Vademecum Alfa 2.pdf', 'VADEMECUM', '2026-05-02');
    assert.deepEqual(ruleSourcesInfo('alfa', rules, []).newer, { documentId: id2, file: 'Vademecum Alfa 2.pdf', date: '2026-05-02' });
    assert.deepEqual(ruleSourcesInfo('alfa', {}, []), { items: [], newer: null, withdrawnZones: [] }, 'senza fonte registrata');
  });
  test('documento ritirato: la fonte si apre ancora, le tabelle delle zone restano e sono da ricontrollare', async () => {
    const { ruleSourcesInfo, territorialSources } = await import('../src/services/suppliers/supplier-info.js');
    const add = (file: string, removedAt: string | null, date = '2026-03-01') => Number(sqlite
      .prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, updated_date, synced_at, removed_at) VALUES ('Beta', 'beta', '', ?, 'VADEMECUM', ?, ?, ?)")
      .run(file, date, date, removedAt).lastInsertRowid);
    sqlite.prepare("INSERT INTO territorial_rules (supplier_slug, rule_kind, source_file, updated_at) VALUES ('beta', 'ZONE', 'Zone Beta.xlsx', '2026-04-10')").run();
    const zones = add('zone beta.xlsx', '2026-05-02T12:00:00.000Z');
    const source = add('Vademecum Beta.pdf', '2026-05-03T12:00:00.000Z');
    const rules = { sources: [{ file: 'Vademecum Beta.pdf', docDate: '2026-03-01', readAt: '2026-04-10' }] };
    const withdrawn = [{ documentId: zones, file: 'Zone Beta.xlsx', date: '2026-05-02' }];
    assert.deepEqual(ruleSourcesInfo('beta', rules, territorialSources()('beta')), { items: [{ ...rules.sources[0], documentId: source, removedDate: '2026-05-03' }], newer: null, withdrawnZones: withdrawn });
    assert.deepEqual(ruleSourcesInfo('beta', {}, territorialSources()('beta')).withdrawnZones, withdrawn, 'anche senza una fonte scritta nelle regole');
    assert.equal(territorialSources()('beta').length, 1, 'le tabelle valgono ancora');
    add('Zone Beta.xlsx', null, '2026-06-01');
    assert.deepEqual(ruleSourcesInfo('beta', rules, territorialSources()('beta')).withdrawnZones, [], 'ripubblicato: niente da ricontrollare');
    assert.equal(territorialSources()('beta')[0].date, '2026-06-01');
  });
  test('stato del mandato in base alle date', async () => {
    const { mandateStatusOn } = await import('../src/services/suppliers/supplier-info.js');
    const on = (status: string, startDate: string | null, endDate: string | null) => mandateStatusOn({ status, startDate, endDate }, '2026-12-21');
    assert.equal(on('ATTIVO', null, null), 'ATTIVO');
    assert.equal(on('ATTIVO', '2026-12-21', '2026-12-21'), 'ATTIVO');
    assert.equal(on('ATTIVO', null, '2026-12-20'), 'SCADUTO');
    assert.equal(on('ATTIVO', '2027-01-01', null), 'NON_INIZIATO');
    assert.equal(on('CESSATO', null, null), 'CESSATO');
  });
});

describe('moduli', () => {
  type Module = Parameters<typeof import('../src/services/suppliers/module-rules.js').applyModuleRules>[0][number];
  const module = (id: string, plugin: unknown): Module => ({ id, name: id, version: '1.0.0', plugin: plugin as Module['plugin'] });
  const rules = { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 };
  const turnedOn = (...ids: string[]) => { for (const id of ids) sqlite.prepare("INSERT INTO modules (id, enabled, enabled_at, name, version) VALUES (?, 1, 'x', ?, '1.0.0')").run(id, id); };
  const clean = () => sqlite.exec("DELETE FROM suppliers WHERE slug LIKE 'mod-%'; DELETE FROM modules");

  test('dati sbagliati di un modulo: gli altri si aggiornano, il motivo si vede', async () => {
    const { applyModuleRules } = await import('../src/services/suppliers/module-rules.js');
    const { failureOf } = await import('../src/plugins/loader.js');
    await (await import('../src/db/init.js')).initDatabase();
    turnedOn('rotto', 'sano');
    applyModuleRules([module('rotto', { suppliers: [{ slug: 'mod-a', name: 'A', rules }, { slug: 'mod-b', name: 'B', rules: { ...rules, sources: 1n } }] }), module('sano', { suppliers: [{ slug: 'mod-c', name: 'C', rules }] })]);
    assert.deepEqual(sqlite.prepare("SELECT slug FROM suppliers WHERE slug LIKE 'mod-%'").all().map((r) => r.slug), ['mod-c'], 'del modulo rotto niente a metà');
    assert.match(String(failureOf('rotto')), /^Fornitori e regole di questo modulo non aggiornati, restano quelli di prima: .*BigInt/);
    assert.equal(failureOf('sano'), null);
    clean();
  });

  test('regole mai scritte di un fornitore aggiunto a mano: prende quelle del modulo; con una voce toccata restano', async () => {
    const { applyModuleRules } = await import('../src/services/suppliers/module-rules.js');
    const { defaultSupplierRules } = await import('../src/services/suppliers/mandates.js');
    const { rulesLevel } = await import('../src/services/suppliers/affiliations.js');
    turnedOn('sano');
    const add = (slug: string, change: object) => sqlite.prepare("INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, updated_at) VALUES (?, 'Mio', 'MANDATE_ACTIVE', 99, 1, ?, 'Nota', 'x')")
      .run(slug, JSON.stringify({ ...defaultSupplierRules(slug, 'Mio'), ...change }));
    add('mod-vuoto', {});
    add('mod-toccato', { allowedProfiles: ['PRIVATE', 'BUSINESS'] });
    applyModuleRules([module('sano', { suppliers: ['mod-vuoto', 'mod-toccato'].map((slug) => ({ slug, name: 'X', rules })) })]);
    const level = (slug: string) => { const { id, rules: saved } = sqlite.prepare('SELECT id, rules_json as rules FROM suppliers WHERE slug = ?').get(slug) as { id: number; rules: string }; return { saved, now: rulesLevel(id).rules }; };
    assert.deepEqual(level('mod-vuoto').now, { ...rules, slug: 'mod-vuoto', name: 'Mio', priorityRank: 99, isActiveMandate: true });
    const touched = level('mod-toccato');
    assert.deepEqual([touched.now.allowedProfiles, touched.now.maxAgeYears], [['PRIVATE', 'BUSINESS'], 80], 'la voce scritta resta, le altre arrivano dal modulo');
    assert.ok(!('maxAgeYears' in JSON.parse(touched.saved)), 'sul fornitore resta scritto solo ciò che è a mano');
    clean();
  });

  test('di chi è un fornitore: del modulo se nuovo o del vecchio catalogo, dell\'utente se inserito a mano; passa a un altro modulo con le sue regole', async () => {
    const { applyModuleRules } = await import('../src/services/suppliers/module-rules.js');
    const { defaultSupplierRules } = await import('../src/services/suppliers/mandates.js');
    turnedOn('primo');
    turnedOn('secondo');
    const add = (slug: string, change: object) => sqlite.prepare("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES (?, 'X', ?, 'x')").run(slug, JSON.stringify({ ...defaultSupplierRules(slug, 'X'), ...change }));
    add('mod-catalogo', { sources: [{ file: 'Vademecum.pdf', docDate: '2026-01-01', readAt: '2026-01-01' }] });
    add('mod-mano', { maxAgeYears: 70 });
    add('mod-primo', {});
    add('mod-seme', {});
    // Il catalogo delle prime versioni dava una priorità, quello dopo una categoria: non sempre aveva i documenti delle regole
    sqlite.exec("UPDATE suppliers SET priority_rank = 10 WHERE slug = 'mod-primo'; UPDATE suppliers SET category = 'MANDATE_TO_CONFIGURE' WHERE slug = 'mod-seme'");
    const suppliers = ['mod-catalogo', 'mod-mano', 'mod-nuovo', 'mod-primo', 'mod-seme'].map((slug) => ({ slug, name: 'X', rules }));
    const owners = () => sqlite.prepare("SELECT s.module_id as m, (SELECT GROUP_CONCAT(module_id, ' ') FROM supplier_module_rules o WHERE o.supplier_id = s.id) as r FROM suppliers s WHERE slug LIKE 'mod-%' ORDER BY slug").all().map((x) => [x.m, x.r]);
    applyModuleRules([module('primo', { suppliers })]);
    assert.deepEqual(owners(), [['primo', 'primo'], [null, 'primo'], ['primo', 'primo'], ['primo', 'primo'], ['primo', 'primo']]);
    // Al secondo avvio le regole di quello inserito a mano hanno le parti del modulo: resta comunque dell'utente
    applyModuleRules([module('primo', { suppliers })]);
    assert.deepEqual(owners(), [['primo', 'primo'], [null, 'primo'], ['primo', 'primo'], ['primo', 'primo'], ['primo', 'primo']]);
    sqlite.exec("UPDATE modules SET enabled = 0 WHERE id = 'primo'");
    applyModuleRules([module('secondo', { suppliers })]);
    assert.deepEqual(owners(), [['secondo', 'primo secondo'], [null, 'primo secondo'], ['secondo', 'primo secondo'], ['secondo', 'primo secondo'], ['secondo', 'primo secondo']]);
    clean();
  });

  test('risultati delle zone fatti male: avviso, mai un errore o un via libera', async () => {
    const { activeModules, checkZones } = await import('../src/plugins/index.js');
    const ok = { status: 'OK', blockers: [], warnings: [], info: [], matches: [] };
    let answer: unknown;
    activeModules.push(module('zone', { territorial: { check: () => answer } }));
    try {
      for (answer of [undefined, null, 'OK', Promise.resolve(ok), { status: 'OK' }, { ...ok, status: 'BOH' }, { ...ok, warnings: null }, { ...ok, blockers: [null] }, { ...ok, blockers: [{ severity: 'BLOCKER', code: 'X' }] }, { ...ok, matches: [1n] }]) {
        const r = checkZones({ supplierSlug: 'alfa' });
        assert.deepEqual([r.status, r.warnings.map((w) => w.code)], ['WARNING', ['ZONE_NON_CONTROLLATE']]);
      }
      answer = ok;
      assert.deepEqual(checkZones({ supplierSlug: 'alfa' }), ok);
    } finally { activeModules.pop(); }
  });

  test('avvio finito male: si spegne un modulo per volta, prima quelli mai provati; un caso solo non basta per quelli già provati', async () => {
    const { settleLastStart } = await import('../src/plugins/start-guard.js');
    // [id, versione confermata, segno del caricamento, segno dell'avvio, avvii finiti male]
    const last = (...rows: Array<[string, string | null, boolean, boolean, number?]>) => {
      sqlite.exec('DELETE FROM modules');
      rows.forEach(([id, confirmed, loading, started, bad], i) => sqlite.prepare("INSERT INTO modules (id, enabled, enabled_at, name, version, confirmed_version, loading_at, started_at, bad_starts) VALUES (?, 1, ?, ?, '1.0.0', ?, ?, ?, ?)")
        .run(id, String(i), id, confirmed, loading ? 'x' : null, started ? 'x' : null, bad ?? 0));
    };
    const off = () => { settleLastStart(); return sqlite.prepare('SELECT id FROM modules WHERE enabled = 0').all().map((r) => r.id).join(); };
    const again = () => { sqlite.exec("UPDATE modules SET started_at = 'x' WHERE enabled = 1"); return off(); };
    last(['a', null, false, false], ['b', '1.0.0', false, false]);
    assert.equal(off(), '', 'avvio confermato o chiuso in ordine');
    last(['a', null, true, true], ['b', null, false, true]);
    assert.equal(off(), 'a', 'chi si stava caricando');
    last(['a', '0.9.0', false, true], ['b', null, false, true], ['c', '1.0.0', false, true]);
    assert.deepEqual([off(), again()], ['b', 'a,b'], 'i mai provati in questa versione, dall\'ultimo acceso');
    assert.deepEqual([again(), again()], ['a,b', 'a,b,c'], 'poi il provato, alla seconda volta di fila');
    last(['a', '1.0.0', false, true], ['b', '1.0.0', false, true]);
    assert.deepEqual([off(), again(), again()], ['', 'b', 'a,b'], 'già provati: la prima volta può essere mancata la corrente');
    clean();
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
  test('regioni escluse: tutte, non solo una', () => {
    const blocked = (provincia: string, excludedRegions: string[]) => evaluateSupplierRules({
      supplierSlug: 'alfa',
      supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], excludedRegions },
      client: { clientType: 'PRIVATE' }, supplyPoint: { commodity: 'LUCE', provincia }, contract: { commodity: 'LUCE', operationType: 'SWITCH' }
    }).blockers.some((b) => b.title.includes('non vendibile'));
    assert.deepEqual([blocked('PA', ['SICILIA']), blocked('NA', ['CAMPANIA']), blocked('VR', ['SICILIA']), blocked('PA', [])], [true, true, false, false]);
  });
  test('documento: vale fino al giorno della scadenza, anche quello di chi rappresenta un condominio', () => {
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const run = (client: Partial<Input['client']>, rules: Partial<Input['supplierRules']> = {}) => evaluateSupplierRules({
      supplierSlug: 'alfa',
      supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'], allowedOperations: ['SWITCH'], ...rules },
      client: { clientType: 'PRIVATE', ...client }, supplyPoint: null, contract: { commodity: 'LUCE', operationType: 'SWITCH' }
    });
    const expired = (c: Partial<Input['client']>) => run(c).blockers.some((b) => b.code === 'ID_EXPIRED');
    assert.deepEqual([expired({ docScadenza: day(-1) }), expired({ docScadenza: day(0) }), expired({ docScadenza: day(1) })], [true, false, false]);
    assert.equal(expired({ clientType: 'CONDOMINIUM', rappDocScadenza: day(-5) }), true);
    assert.equal(expired({ clientType: 'BUSINESS', rappDocScadenza: day(5), docScadenza: day(-5) }), false);
    assert.equal(run({ clientType: 'CONDOMINIUM', rappCellulare: '3331234567' }, { requireMobileForAll: true }).blockers.some((b) => b.code === 'MOBILE_REQUIRED'), false);
  });
  test('telefono fisso obbligatorio: vale anche il telefono aziendale', () => {
    const warned = (client: Partial<Input['client']>) => evaluateSupplierRules({
      supplierSlug: 'alfa',
      supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['BUSINESS'], allowedOperations: ['SWITCH'], requireLandlineAboveKwh: 1000 },
      client: { clientType: 'BUSINESS', partitaIva: '12345678903', ...client }, supplyPoint: { commodity: 'LUCE', consumoAnnuo: 2000 }, contract: { commodity: 'LUCE', operationType: 'SWITCH' }
    }).warnings.some((w) => w.code === 'LANDLINE_REQUIRED');
    assert.deepEqual([warned({}), warned({ telAziendale: '0376111222' }), warned({ telefonoFisso: '0376111222' })], [true, false, false]);
  });
  test('blocco P.IVA + uso domestico: per tutti o solo per una fornitura', () => {
    const blocked = (rule: boolean | 'LUCE' | 'GAS' | undefined, c: 'LUCE' | 'GAS' | 'DUAL') =>
      check({ blockVatNumberDomesticUse: rule }, true, c).blockers.some((b) => b.code === 'BORDERLINE_PIVA_DOMESTICO_BLOCKED');
    assert.deepEqual([blocked(true, 'LUCE'), blocked(true, 'GAS')], [true, true]);
    assert.deepEqual([blocked('LUCE', 'LUCE'), blocked('LUCE', 'GAS'), blocked('LUCE', 'DUAL')], [true, false, true]);
    assert.equal(blocked(undefined, 'LUCE'), false);
  });
});

describe('importazione da Excel e CSV: lettura dei valori', async () => {
  const t = await import('../src/services/clients/table-import.js');
  const ExcelJS = (await import('exceljs')).default;

  test('numeri e codici di Excel senza perdere decimali e zeri iniziali', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Dati');
    ws.addRow(['Nome', 'Consumo', 'PDR', 'Email']);
    ws.addRow([]);
    ws.addRow(['A', 2700.5, 881234567890, { text: { richText: [{ text: 'a@' }, { text: 'example.com' }] }, hyperlink: 'mailto:a@example.com' }]);
    const p = await t.parseTable(Buffer.from(await wb.xlsx.writeBuffer()), 'x.xlsx');
    assert.deepEqual(p.rowNumbers, [3], 'riga del foglio, comprese quelle vuote');
    assert.equal(t.toConsumption(p.rows[0][1]), 2700.5);
    assert.equal(t.readSupplyCode(p.rows[0][2]), '00881234567890');
    assert.equal(p.rows[0][3], 'a@example.com');
  });
  test('consumi', () => {
    const cases: Array<[string, number | null]> = [['2.700', 2700], ['2.700,5', 2700.5], ['2700,5', 2700.5], ['2700.5', 2700.5], ['1,234.5', 1234.5], ['2.700 kWh/anno', 2700], ['350 Smc', 350], ['3 MWh', null], ['0', null], ['circa', null]];
    for (const [text, n] of cases) assert.equal(t.toConsumption(text), n, text);
  });
  test('importi', () => {
    const cases: Array<[string, number | null]> = [['45,50', 45.5], ['45.50', 45.5], ['1.250', 1250], ['1.250,50', 1250.5], ['1,250.50', 1250.5], ['€ 45,00', 45], ['45,00 €', 45], ['EUR 12', 12], ['-12,30', -12.3], ['- 1.250,00 €', -1250],
      ['0', 0], ['45,300000000000004', 45.3], ['3331112222', null], ['12/2026', null], ['da definire', null]];
    for (const [text, n] of cases) assert.equal(t.toAmount(text), n, text);
  });
  test('province', () => {
    for (const [text, p] of [['ct', 'CT'], ['Catania', 'CT'], ['(NA)', 'NA'], ['Reggio Emilia', 'RE'], ['Forlì-Cesena', 'FC'], ["L'Aquila", 'AQ'], ['Atlantide', null]] as const) assert.equal(t.toProvince(text), p, text);
  });
  test('tipi prezzo', async () => {
    const { toPriceType } = await import('../src/services/contracts/price-type.js');
    const cases: Array<[string, string | null]> = [['FIX', 'FIX'], ['var', 'VAR'], ['MISTA', 'MISTA'], ['TUTELA', 'TUTELA'], ['STG', 'STG'],
      ['HYBRID', 'MISTA'], ['Ibrido', 'MISTA'], ['FIX / VAR', 'MISTA'], ['fix/var', 'MISTA'], ['VAR+FIX', 'MISTA'], ['FIX-VAR', 'MISTA'], ['Fisso e variabile', 'MISTA'], ['Ibrido (FIX/VAR)', 'MISTA'],
      ['Prezzo fisso', 'FIX'], ['Variabile (VAR)', 'VAR'], ['Maggior tutela', 'TUTELA'], ['Tutele graduali', 'STG'],
      ['', null], ['prezzo', null], ['Azienda', null], ['non fisso', null], ['FIX / TUTELA', null], ['constructor', null]];
    for (const [text, p] of cases) assert.equal(toPriceType(text), p, text);
  });
  test('colonna «Tipo»: tipo prezzo solo se i dati lo sono', () => {
    assert.equal(t.suggestMapping(['Cliente', 'Tipo'], [['A', 'boh'], ['B', 'FIX / VAR']]).ctPriceType, 1);
    assert.equal(t.suggestMapping(['Cliente', 'Tipo'], [['A', 'Azienda'], ['B', 'Privato']]).ctPriceType, undefined);
    assert.equal(t.suggestMapping(['Cliente', 'Tipo prezzo'], [['A', 'boh']]).ctPriceType, 1);
  });
  test('stati', () => {
    const cases: Array<[string, string | null]> = [['Attivo', 'ATTIVO'], ['In attivazione', 'IN_LAVORAZIONE'], ['Da attivare', 'IN_LAVORAZIONE'], ['Attesa di attivazione', 'IN_LAVORAZIONE'], ['Non attivo', null], ['Disattivato', 'CHIUSO'],
      ['Pagato', 'PAGATO'], ['Non pagato', 'IN_LAVORAZIONE'], ['Non ancora pagato', 'IN_LAVORAZIONE'], ['Attivo, non pagato', 'ATTIVO'], ['KO non pagato', 'KO'], ['Da fatturare', 'DA_FATTURARE'], ['Contratto KO', 'KO'], ['Superato', 'SUPERATO'], ['', 'FIRMATO'], ['boh', null]];
    for (const [text, s] of cases) assert.equal(t.toStatus(text), s, text);
  });
  test('stati: storni, recessi e periodo di ripensamento', () => {
    const cases: Array<[string, string | null]> = [['Stornato', 'KO'], ['Pagato - stornato', 'KO'], ['Da restituire', 'KO'], ['Ripensamento', 'KO'], ['Recesso cliente', 'KO'],
      ['Periodo di recesso', 'IN_LAVORAZIONE'], ['In attesa di ripensamento', 'IN_LAVORAZIONE'], ['Pagato - non stornato', null], ['Cessato', 'CHIUSO']];
    for (const [text, s] of cases) assert.equal(t.toStatus(text), s, text);
  });
  test('date', () => {
    for (const [text, d] of [['31/02/2026', null], ['2026-02-31', null], ['1-3-26', '2026-03-01'], ['01/03/2026 10:30', '2026-03-01'], ['2026-03-01T00:00:00', '2026-03-01'], ['46082,5', '2026-03-01'], ['marzo', null]] as const) assert.equal(t.toIsoDate(text), d, text);
  });
  test('codici fiscali e partite IVA', () => {
    assert.equal(t.readTaxCode('rss mra 80a01 h501u'), 'RSSMRA80A01H501U');
    for (const x of ['N.D.', '-', '0', 'IN ARRIVO']) assert.equal(t.readTaxCode(x), null, x);
    assert.equal(t.readVatNumber('IT 12345678903'), '12345678903');
    const short = '0' + '1234567' + '000';
    const full = [...Array(10).keys()].map((i) => short.slice(0, 10) + i).find((x) => v.validatePIVA(x).ok)!;
    assert.equal(t.readVatNumber(full.slice(1)), full, 'zero iniziale tolto da Excel');
  });
  test('fornitori del catalogo', () => {
    const list = ['Eni', 'Alfa Energia', 'Beta Luce', 'Beta Gas'].map((name) => ({ name }));
    for (const [text, name] of [['Eni', 'Eni'], ['Genial Energia', undefined], ['Alfa', 'Alfa Energia'], ['ALFA ENERGIA SPA', 'Alfa Energia'], ['Beta Gas srl', 'Beta Gas'], ['Beta', undefined], ['Energia', undefined]] as const) assert.equal(t.matchSupplier(list, text)?.name, name, text);
  });
});

describe('stati del portale', async () => {
  const P = await import('../../shared/src/portal-rows.js');
  const groups = (cases: Array<[string, string]>) => { for (const [state, group] of cases) assert.equal(P.portalGroup(state), group, state); };
  test('gli stati di sempre non cambiano gruppo', () => {
    groups([['Pagato', 'pagato'], ['In Lavorazione', 'lavorazione'], ['Da Fatturare', 'fatturare'], ['Ko', 'ko'], ['Ko-Credit Risk', 'ko'], ['Ko-Quality', 'ko'], ['Ko-Quality Call', 'ko'], ['Ko-Precheck', 'ko'],
      ['Non pagato', 'lavorazione'], ['Non ancora pagato', 'lavorazione'], ['Impagato', 'lavorazione'], ['KO non pagato', 'ko'], ['Da fatturare, non pagato', 'fatturare']]);
    assert.equal(P.portalGroup(null), null);
  });
  test('recesso, ripensamento, annullato, cessato e disdetto sono KO', () => {
    groups(['Ripensamento', 'Recesso cliente', 'Recesso nei termini di ripensamento', 'Annullato', 'Contratto annullato in periodo di ripensamento', 'Cessato', 'Cessata', 'Disdetta', 'Diritto di ripensamento esercitato', 'Pagato - annullato']
      .map((s) => [s, 'ko'] as [string, string]));
  });
  test('gli storni non sono pagati né in arrivo', () => {
    groups(['Stornato', 'Storno provvigione', 'Pagato - stornato', 'PAGATO_STORNATO', 'Da restituire', 'Provvigione in restituzione', 'Recesso - stornato', 'Non pagato - stornato'].map((s) => [s, 'storno'] as [string, string]));
    groups([['KO - stornato', 'storno'], ['Ko stornato', 'storno'], ['KO - non stornato', 'ko'], ['Annullamento', 'ko'], ['Annullamento cliente', 'ko'], ['Senza annullamento', 'lavorazione']]);
  });
  test('negazioni e periodo di ripensamento restano in corso', () => {
    groups([['Non stornato', 'lavorazione'], ['Non annullato', 'lavorazione'], ['Pagato - non stornato', 'pagato'], ['Senza recesso, da fatturare', 'fatturare'], ['In attesa di ripensamento', 'lavorazione'],
      ['Periodo di ripensamento', 'lavorazione'], ['Termine ripensamento', 'lavorazione'], ['Attesa decorrenza termini di recesso', 'lavorazione']]);
  });
  test('stati non riconosciuti', () => {
    for (const s of ['In Lavorazione', 'In attesa', 'Inserito', 'Inviato', 'Validato', 'In attivazione', 'Sospeso', 'Precheck', 'Switch in corso', 'Firmato', 'Caricato', 'Bozza', 'Nuovo', 'Completato', 'Approvato', 'Accettato',
      'Periodo di recesso', 'Non pagato', 'Pagato', 'Stornato', 'Ko', '']) assert.equal(P.isKnownPortalState(s), true, s);
    for (const s of ['Boh', 'Disattivato', 'Richiesta di cessazione', 'Liquidata', 'Invalido']) assert.equal(P.isKnownPortalState(s), false, s);
  });
  test('ai moduli lo storno arriva come KO', async () => {
    const api = await import('../src/plugins/api.js');
    assert.deepEqual(['Pagato - stornato', 'Pagato', 'In Lavorazione', null].map((s) => api.portalGroup(s)), ['ko', 'pagato', 'lavorazione', null]);
  });
});

describe('piani del portale', () => {
  test('voci nascoste dal connettore: fuori dalle pagine, sempre nel database', async () => {
    const { portalPlansOf } = await import('../src/services/portals/portal-plans.js');
    await (await import('../src/db/init.js')).initDatabase();
    const now = '2026-01-01T00:00:00.000Z';
    const user = Number(sqlite.prepare("INSERT INTO users (username, email, password_hash, full_name, role, created_at) VALUES ('piani', 'piani@example.com', 'x', 'Prova Piani', 'agent', ?)").run(now).lastInsertRowid);
    const portal = (slug: string) => Number(sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, created_at, updated_at) VALUES (?, ?, 'https://portale.example.com', 'prova', ?, ?)").run(slug, slug, now, now).lastInsertRowid);
    const [one, two] = [portal('prova-uno'), portal('prova-due')];
    const add = sqlite.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, tipologia, offerta, importo, pdf_path, synced_at) VALUES (?, ?, ?, ?, ?, 10, 'piano.pdf', ?)");
    for (const [p, g, tip, off] of [[one, 'Alfa', 'Da nascondere', 'A1'], [one, 'Alfa', 'Luce', 'A2'], [two, 'Alfa', 'Da nascondere', 'A3'], [one, 'Beta', null, 'B1'], [one, 'Gamma', 'Mai vista', 'G1']] as const) add.run(p, user, g, tip, off, now);
    const calls: string[] = [];
    const offers = (connector?: ReturnType<Parameters<typeof portalPlansOf>[1]>) => portalPlansOf(user, () => connector).map((r) => String(r.offerta)).sort().join('|');
    const hiddenPlans = (entries: Array<{ tipologia: string | null; offerta: string | null }>) => {
      calls.push(entries.map((e) => String(e.offerta)).sort().join('+'));
      return entries.map((e) => e.tipologia === 'Da nascondere');
    };
    assert.equal(offers({ hiddenPlans }), 'A2|B1|G1', 'vuote e sconosciute visibili');
    assert.deepEqual(calls.sort(), ['A1+A2', 'A3', 'B1', 'G1'], 'valutate per portale e gestore');
    assert.equal(offers(undefined), '', 'senza il modulo del portale non si vede niente, e niente si perde');
    assert.equal(offers({}), 'A1|A2|A3|B1|G1', 'connettore che non nasconde nulla');
    assert.equal(offers({ hiddenPlans: () => [] }), 'A1|A2|A3|B1|G1', 'risposta incompleta: la voce resta visibile');
    assert.equal(offers({ hiddenPlans: () => { throw new Error('modulo rotto'); } }), 'A1|A2|A3|B1|G1', 'errore del connettore: si vede tutto');
    assert.equal((sqlite.prepare("SELECT COUNT(*) as c FROM commission_plans WHERE user_id = ? AND pdf_path = 'piano.pdf'").get(user) as { c: number }).c, 5);
    const row = portalPlansOf(user, () => ({ hiddenPlans }))[0] as unknown as Record<string, unknown>;
    assert.equal(row.hasPdf, 1);
    assert.ok(!('portalId' in row));
  });
});
