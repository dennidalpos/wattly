// "Nuovo cliente da bolletta": lettura di una bolletta, avviso di cliente già presente, creazione della scheda con
// la bolletta allegata all'utenza. Fase 33: il caricamento di un allegato non crea più proposte da rivedere.
// Bolletta generata al volo e cartella dati temporanea: nessun dato reale. Uso (da app/): node tests/new_client_from_bill_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, fakeBillImages, fakeBillPdf, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_nuovo_da_bolletta_');
const srv = startServer(DATA, 3296);
const c = checker();
const { check } = c;
const UA = 'NewFromBillTest/1.0';
try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'), { readOnly: true });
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
  const results = await Promise.all([read(images.png, 'foto.png'), read(images.turnedJpeg, 'girata.jpg'), read(images.scanPdf, 'scansione.pdf')]);
  for (const [i, label] of ['foto', 'foto girata', 'PDF scansionato'].entries()) {
    const r = results[i];
    const byKind = Object.fromEntries((r.suggestion?.supplyPoints || []).map((s) => [s.commodity, s]));
    check(!r.isScan && r.analysis.ocr && byKind.LUCE?.code === 'IT001E12345678' && byKind.GAS?.code === '00881234567890' && byKind.LUCE.fields.tensione === 'BT_230' && r.suggestion.client.codiceFiscale === 'RSSMRA80A01F205X',
      `lettura da ${label}: POD, PDR, codice fiscale e tensione`, JSON.stringify(r.suggestion || r).slice(0, 300));
    check(Object.values(r.suggestion?.confidence || { x: 100 }).every((n) => n <= 70), `lettura da ${label}: dati segnalati come da verificare`);
  }
  const broken = await read(Buffer.from('non è una foto'), 'rotta.png');
  check(broken.isScan === true && !broken.suggestion, 'foto non leggibile: si compila a mano', JSON.stringify(broken).slice(0, 160));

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
