// "Nuovo cliente da bolletta": lettura di una bolletta, avviso di cliente già presente, creazione della scheda con
// la bolletta allegata all'utenza. Fase 33: il caricamento di un allegato non crea più proposte da rivedere.
// Bolletta generata al volo e cartella dati temporanea: nessun dato reale. Uso (da app/): node tests/new_client_from_bill_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, fakeBillImages, fakeBillPdf, removeData, session, startServer, tempDataDir, requireServer } from './helpers.mjs';
import { fakeHeic } from './heic.mjs';

const DATA = tempDataDir('wattly_nuovo_da_bolletta_');
const srv = startServer(DATA, 3296);
const c = checker();
const { check } = c;
const UA = 'NewFromBillTest/1.0';
try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'), { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000;'); // il server può scrivere nello stesso momento
  const bill = await fakeBillPdf();

  // Un cliente già presente con lo stesso POD: deve essere segnalato
  const ex = await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'ROSSI MARIO', cognome: 'Rossi', nome: 'Mario' });
  await A.call('POST', '/api/supply-points', { clientId: ex.body.client.id, commodity: 'LUCE', code: 'IT001E12345678' });

  // 1. Lettura assistita
  const fd = new FormData();
  fd.append('file', new Blob([bill], { type: 'application/pdf' }), 'bolletta.pdf');
  const an = (await A.call('POST', '/api/extraction/analyze', fd)).body;
  const codes = an.suggestion?.supplyPoints?.map((s) => s.code) || [];
  check(an.isScan === false && codes.includes('IT001E12345678'), 'lettura: POD letto', JSON.stringify(codes));
  const [luce, gas] = ['LUCE', 'GAS'].map((x) => an.suggestion?.supplyPoints?.find((s) => s.commodity === x)?.fields || {});
  check(luce.tensione === 'BT_230' && luce.fasi === 'MONOFASE' && luce.opzioneTariffaria === 'MONORARIA' && gas.codiceUso === 'C3', 'lettura: tensione, opzione oraria e uso del gas', JSON.stringify({ luce, gas }));
  check(an.duplicates.length > 0, 'lettura: cliente esistente segnalato', an.duplicates[0]?.reason);

  // Foto e scansioni: stessi dati, letti dall'immagine e segnalati come da verificare
  const images = await fakeBillImages();
  const read = async (buf, name) => {
    const form = new FormData();
    form.append('file', new Blob([buf]), name);
    return (await A.call('POST', '/api/extraction/analyze', form)).body;
  };
  const { createCanvas, loadImage } = requireServer('@napi-rs/canvas');
  const page = createCanvas(1248, 1760).getContext('2d');
  page.fillStyle = '#ffffff';
  page.fillRect(0, 0, 1248, 1760);
  page.drawImage(await loadImage(images.png), 0, 0);
  const pixels = page.getImageData(0, 0, 1248, 1760).data;
  const heic = fakeHeic({ width: 1248, height: 1760, gray: (x, y) => pixels[(y * 1248 + x) * 4] });
  const results = await Promise.all([read(images.png, 'foto.png'), read(images.turnedJpeg, 'girata.jpg'), read(images.scanPdf, 'scansione.pdf'), read(heic, 'iphone.heic')]);
  for (const [i, label] of ['foto', 'foto girata', 'PDF scansionato', 'foto HEIC'].entries()) {
    const r = results[i];
    const byKind = Object.fromEntries((r.suggestion?.supplyPoints || []).map((s) => [s.commodity, s]));
    check(!r.isScan && r.analysis.ocr && byKind.LUCE?.code === 'IT001E12345678' && byKind.GAS?.code === '00881234567890' && byKind.LUCE.fields.tensione === 'BT_230' && r.suggestion.client.codiceFiscale === 'RSSMRA80A01F205X',
      `lettura da ${label}: POD, PDR, codice fiscale e tensione`, JSON.stringify(r.suggestion || r).slice(0, 300));
    check(Object.values(r.suggestion?.confidence || { x: 100 }).every((n) => n <= 70), `lettura da ${label}: dati segnalati come da verificare`);
  }
  const broken = await read(Buffer.from('non è una foto'), 'rotta.png');
  check(broken.isScan === true && !broken.suggestion, 'foto non leggibile: si compila a mano', JSON.stringify(broken).slice(0, 160));

  // Foto HEIC appena scelta: anteprima JPEG, senza salvare nulla
  // Al primo avvio il server prepara i modelli PDF in <dati>/templates: questa risposta arriva quando ha finito, così non compaiono durante il confronto
  await A.call('GET', '/api/pdf-forms/templates/privati/blank');
  const files = () => fs.readdirSync(DATA, { recursive: true }).filter((f) => !/^wattly\.db(-\w+)?$|^logs[\\/]/.test(f));
  const rows = () => db.prepare('SELECT COUNT(*) as n FROM media_files').get().n;
  const [filesBefore, rowsBefore] = [files(), rows()];
  const show = (buf, name, who = A) => {
    const form = new FormData();
    form.append('file', new Blob([buf]), name);
    return who.call('POST', '/api/extraction/preview', form);
  };
  const shown = await show(heic, 'Bolletta Rossi.HEIC');
  check(shown.status === 200 && shown.headers.get('content-type') === 'image/jpeg' && shown.headers.get('x-content-type-options') === 'nosniff' && shown.headers.get('cache-control') === 'private, no-store',
    'anteprima HEIC: JPEG, mai tenuto in memoria dal browser', shown.status);
  const drawn = await loadImage(shown.body);
  check(drawn.width === 1248 && drawn.height === 1760, 'anteprima HEIC: foto intera', `${drawn.width}x${drawn.height}`);
  for (const [label, buf, name, status] of [
    ['danneggiata', heic.subarray(0, 300), 'rotta.heic', 422], ['PNG con nome HEIC', images.png, 'finta.heic', 422], ['troppi pixel', fakeHeic({ declared: [20000, 20000] }), 'enorme.heic', 413],
    ['oltre 25 MB', Buffer.alloc(25 * 1024 * 1024 + 1), 'pesante.heic', 413], ['PNG', images.png, 'foto.png', 415], ['PDF', bill, 'bolletta.pdf', 415]
  ]) {
    const r = await show(buf, name);
    check(r.status === status && !!r.body.error, `anteprima HEIC, ${label}: ${status}`, JSON.stringify(r.body).slice(0, 160));
  }
  check((await A.call('POST', '/api/extraction/preview', new FormData())).status === 400, 'anteprima HEIC senza file: 400');
  check((await show(heic, 'foto.heic', session(srv.base, UA))).status === 401, 'anteprima HEIC senza accesso: 401');
  const filesAfter = files();
  const changed = [...filesAfter.filter((f) => !filesBefore.includes(f)).map((f) => `+${f}`), ...filesBefore.filter((f) => !filesAfter.includes(f)).map((f) => `-${f}`)];
  check(changed.length === 0 && rows() === rowsBefore, 'anteprima HEIC: nessun file e nessun allegato salvato', changed.join(' '));

  // Avanzamento e lettura annullata: chi se ne va non fa aspettare gli altri
  const start = (readId, buf, name, signal) => {
    const form = new FormData();
    form.append('readId', readId);
    form.append('file', new Blob([buf]), name);
    return fetch(`${srv.base}/api/extraction/analyze`, { method: 'POST', body: form, headers: { 'User-Agent': UA, Cookie: A.cookie }, signal });
  };
  const progressOf = async (id, who = A) => (await who.call('GET', `/api/extraction/progress/${id}`)).body.progress;
  const until = async (fn, ms = 20_000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 30)); } return false; };
  const leave = new AbortController();
  const firstRead = start('lettura-1', images.scanPdf, 'uno.pdf', leave.signal).catch((e) => e.name);
  check(await until(async () => (await progressOf('lettura-1'))?.page === 1), 'avanzamento: pagina in lettura', JSON.stringify(await progressOf('lettura-1')));
  const secondRead = start('lettura-2', images.png, 'due.png');
  check(await until(async () => (await progressOf('lettura-2'))?.ahead === 1), 'avanzamento: un documento prima', JSON.stringify(await progressOf('lettura-2')));
  leave.abort();
  check((await firstRead) === 'AbortError' && await until(async () => (await progressOf('lettura-1')) === null), 'lettura annullata quando si lascia la pagina');
  const second = await (await secondRead).json();
  check(second.isScan === false && (await progressOf('lettura-2')) === null, 'il documento dopo si legge comunque');

  // 2. Nuova scheda dalla bolletta
  const fd2 = new FormData();
  fd2.append('file', new Blob([bill], { type: 'application/pdf' }), 'bolletta.pdf');
  fd2.append('data', JSON.stringify({ client: { clientType: 'PRIVATE', cognome: 'ZZTEST', nome: 'BOLLETTA', email: 'test.bolletta@example.test' }, supplyPoints: [{ commodity: 'LUCE', code: 'IT999E99999999', comune: 'Mantova', provincia: 'mn', tensione: 'BT_230', fasi: 'MONOFASE', opzioneTariffaria: 'QUALSIASI', codiceUso: 'abc' }] }));
  const cr = await A.call('POST', '/api/extraction/create-client', fd2);
  const clientId = cr.body.clientId;
  check(cr.status === 201 && clientId && cr.body.mediaId, 'scheda creata', JSON.stringify(cr.body));
  const sp = db.prepare('SELECT * FROM supply_points WHERE client_id = ?').all(clientId);
  check(sp.length === 1 && sp[0].provincia === 'MN', 'utenza creata (provincia normalizzata)');
  check(sp[0].tensione === 'BT_230' && sp[0].fasi === 'MONOFASE' && sp[0].opzione_tariffaria === null && sp[0].codice_uso === 'ABC', 'dati tecnici salvati, valori sconosciuti scartati');
  const m = db.prepare('SELECT supply_point_id FROM media_files WHERE id = ?').get(cr.body.mediaId);
  check(m?.supply_point_id === sp[0].id, 'bolletta allegata all\'utenza');

  // Numeri scritti all'italiana, utenza senza codice tenuta, dati sbagliati rifiutati senza lasciare schede o file
  const create = (supplyPoints, client = {}) => {
    const form = new FormData();
    form.append('file', new Blob([bill], { type: 'application/pdf' }), 'bolletta.pdf');
    form.append('data', JSON.stringify({ client: { clientType: 'PRIVATE', cognome: 'ZZTEST', nome: 'NUMERI', ...client }, supplyPoints }));
    return A.call('POST', '/api/extraction/create-client', form);
  };
  const nr = await create([{ commodity: 'LUCE', code: '', potenzaImpegnataKw: '3,5', consumoAnnuo: '2.700' }, { commodity: 'GAS', code: '00881234567899', consumoAnnuo: '1.250,5' }]);
  const nsp = db.prepare('SELECT code, potenza_impegnata_kw as kw, consumo_annuo as c, indirizzo_uguale_principale as same FROM supply_points WHERE client_id = ? ORDER BY id').all(nr.body.clientId ?? 0);
  check(nr.status === 201 && nsp[0]?.kw === 3.5 && nsp[0].c === 2700 && nsp[0].code === null && nsp[0].same === 1 && nsp[1].c === 1250.5, 'virgola e migliaia salvate giuste, utenza senza POD tenuta', JSON.stringify(nsp));
  const before = db.prepare('SELECT COUNT(*) as n FROM clients').get().n;
  const badCap = await create([{ commodity: 'LUCE', code: '', cap: '4610' }]);
  const badNum = await create([{ commodity: 'LUCE', code: '', consumoAnnuo: 'tanto' }]);
  check(badCap.status === 400 && String(badCap.body.error).startsWith('Fornitura 1: CAP') && badNum.status === 400 && db.prepare('SELECT COUNT(*) as n FROM clients').get().n === before, 'CAP e numero non validi: errore e nessuna scheda', JSON.stringify([badCap.body, badNum.body]));

  // Formato non previsto, inviato senza passare dalla pagina: 400 con il motivo e nulla di salvato
  const saved = () => JSON.stringify([files().map(String).sort(), ...['clients', 'supply_points', 'media_files'].map((t) => db.prepare(`SELECT COUNT(*) as n FROM ${t}`).get().n)]);
  const savedBefore = saved();
  for (const route of ['analyze', 'create-client']) {
    for (const [name, shownExt] of [['bolletta.TXT', '.txt'], ['bolletta', 'senza estensione']]) {
      const form = new FormData();
      form.append('data', JSON.stringify({ client: { clientType: 'PRIVATE', cognome: 'ZZTEST', nome: 'FORMATO' }, supplyPoints: [{ commodity: 'LUCE', code: '' }] }));
      form.append('file', new Blob([bill]), name);
      const r = await A.call('POST', `/api/extraction/${route}`, form);
      check(r.status === 400 && r.body.error === `Formato non supportato: ${shownExt}`, `${route}, file ${shownExt}: 400 con il motivo`, `${r.status} ${JSON.stringify(r.body)}`);
    }
  }
  check(saved() === savedBefore, 'formato non previsto: nessuna scheda, utenza o file salvato');

  // 3. Permessi
  check((await session(srv.base, UA).call('POST', '/api/extraction/analyze', new FormData())).status === 401, 'senza login: 401');
  db.close();
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'NUOVO DA BOLLETTA E2E: TUTTO OK' : 'NUOVO DA BOLLETTA E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
