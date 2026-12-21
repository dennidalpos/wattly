// Clienti e pratiche dopo le modifiche: nome in elenco, scadenze, date in cronologia, utenza e commodity.
// Cartella dati temporanea: nessun dato reale. Uso:  node tests/clients_contracts_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, removeData, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const DATA = tempDataDir('wattly_pratiche_');
const srv = startServer(DATA, 3416);
const c = checker();
const { check } = c;
const today = new Date().toISOString().slice(0, 10);

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'Pratiche/1.0');
  const newClient = async (b) => (await A.call('POST', '/api/clients', b)).body.client;
  // Come l'Anagrafica: rimanda tutta la scheda, compreso il nome in elenco di prima
  const edit = async (client, b) => (await A.call('PUT', `/api/clients/${client.id}`, { ...client, ...b })).body.client;

  let p = await newClient({ clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIA' });
  p = await edit(p, { cognome: 'BIANCHI' });
  check(p.displayName === 'BIANCHI MARIA', 'cognome cambiato: cambia il nome in elenco', p.displayName);
  p = await edit(p, { notes: 'x', displayName: 'BIANCHI MARIA (FIGLIA)' });
  p = await edit(p, { notes: 'y' });
  check(p.displayName === 'BIANCHI MARIA (FIGLIA)', 'nome in elenco scritto apposta: resta', p.displayName);
  let q = await newClient({ clientType: 'PRIVATE', cognome: 'VERDI', nome: 'LUCA', displayName: 'LUCA VERDI' });
  q = await edit(q, { nome: 'LUCIO' });
  check(q.displayName === 'LUCIO VERDI', 'nome prima del cognome: stesso ordine', q.displayName);
  let b = await newClient({ clientType: 'BUSINESS', ragioneSociale: 'ALFA SRL' });
  b = await edit(b, { ragioneSociale: 'ALFA SPA' });
  check(b.displayName === 'ALFA SPA', 'ragione sociale cambiata', b.displayName);

  const sp = async (commodity, code) => (await A.call('POST', '/api/supply-points', { clientId: p.id, commodity, code })).body.supplyPoint.id;
  const pod = await sp('LUCE', 'IT001E12345678');
  const pdr = await sp('GAS', '00881234567890');
  // Modifica di un'utenza: cambiano solo i campi mandati, con gli stessi controlli dell'inserimento
  const editSp = (id, x) => A.call('PUT', `/api/supply-points/${id}`, x);
  let u = (await editSp(pod, { via: ' VIA PO ', civico: '3', cap: '46100', comune: 'MANTOVA', provincia: 'mn', indirizzoUgualePrincipale: false, potenzaImpegnataKw: '4.5', consumoAnnuo: '3200', notes: 'x' })).body.supplyPoint;
  check(u.via === 'VIA PO' && u.provincia === 'MN' && u.potenzaImpegnataKw === 4.5 && u.consumoAnnuo === 3200 && !u.indirizzoUgualePrincipale, 'utenza modificata: indirizzo, potenza e consumo', JSON.stringify(u));
  u = (await editSp(pod, { consumoAnnuo: '', code: 'IT001E87654321' })).body.supplyPoint;
  check(u.consumoAnnuo === null && u.code === 'IT001E87654321' && u.via === 'VIA PO' && u.notes === 'x', 'utenza modificata: gli altri campi restano', JSON.stringify(u));
  for (const [bad, field] of [[{ code: 'IT001X1' }, 'code'], [{ cap: '46' }, 'cap'], [{ provincia: 'M1' }, 'provincia'], [{ consumoAnnuo: 'tanti' }, 'consumoAnnuo'], [{ potenzaImpegnataKw: -3 }, 'potenzaImpegnataKw'], [{ gasProfiloPrelievo: 'Z9' }, 'gasProfiloPrelievo'], [{ commodity: 'GAS' }, 'commodity']]) {
    const r = await editSp(pod, bad);
    check(r.status === 400 && r.body.field === field, `utenza modificata: ${field} sbagliato rifiutato`, `${r.status} ${JSON.stringify(r.body)}`);
  }
  await A.call('POST', '/api/supply-points', { clientId: q.id, commodity: 'LUCE', code: 'IT001E55556666' });
  check((await editSp(pod, { code: 'IT001E55556666' })).body.code === 'UTENZA_ALTRA_SCHEDA', 'codice di un\'altra scheda: chiede conferma');
  check((await editSp(pod, { code: 'IT001E55556666', confermaVoltura: true })).status === 200, 'codice di un\'altra scheda: ammesso con la conferma');
  const contract = (x) => A.call('POST', '/api/contracts', { clientId: p.id, supplierName: 'FORNITORE A', ...x });
  check((await contract({ supplyPointId: pdr, commodity: 'LUCE' })).status === 400, 'pratica luce su un PDR: rifiutata');
  check((await contract({ supplyPointId: pdr, commodity: 'DUAL' })).status === 201, 'pratica dual su un PDR: ammessa');
  let k = (await contract({ supplyPointId: pod, commodity: 'LUCE', activationDate: '2026-01-31', durationMonths: 1 })).body.contract;
  check(k.expiryDate === '2026-02-28', 'scadenza a fine mese', k.expiryDate);
  const put = async (x) => (await A.call('PUT', `/api/contracts/${k.id}`, x));
  // La modifica rapida rimanda anche la scadenza di prima
  k = (await put({ activationDate: '2026-03-01', durationMonths: 12, expiryDate: k.expiryDate })).body.contract;
  check(k.expiryDate === '2027-02-28', 'attivazione e durata corrette: la scadenza calcolata le segue', k.expiryDate);
  k = (await put({ expiryDate: '2027-06-30' })).body.contract;
  k = (await put({ durationMonths: 24, expiryDate: k.expiryDate })).body.contract;
  check(k.expiryDate === '2027-06-30', 'scadenza scritta a mano: resta', k.expiryDate);
  check((await put({ commodity: 'GAS' })).status === 400, 'cambio di commodity con l\'utenza sbagliata: rifiutato');
  await put({ status: 'KO', activationDate: k.activationDate });
  const timeline = (await A.call('GET', `/api/clients/${p.id}`)).body.timeline;
  check(timeline.find((t) => t.eventType === 'KO')?.eventDate === today, 'il KO in cronologia è di oggi, non della vecchia attivazione', timeline.find((t) => t.eventType === 'KO')?.eventDate);

  // Usi del gas dal pannello dell'utenza
  const uses = async (gasUsi) => JSON.parse((await editSp(pdr, { gasUsi })).body.supplyPoint.gasUsiJson || 'null');
  check(JSON.stringify(await uses({ cottura: true, altro: true })) === JSON.stringify({ risc: false, cottura: true, acqua: false, tec: false, proc: false }), 'usi del gas salvati, voci sconosciute ignorate');
  await editSp(pdr, { notes: 'x' });
  check((await A.call('GET', `/api/clients/${p.id}`)).body.supplyPoints.find((s) => s.id === pdr).gasUsiJson.includes('"cottura":true'), 'usi del gas: una modifica di altro non li tocca');
  check((await uses({ risc: false })) === null, 'usi del gas tolti tutti: campo vuoto');

  // Cliente eliminato: i suoi allegati passano nella cartella degli eliminati, quelli degli altri restano
  const attach = async (clientId) => {
    const fd = new FormData();
    fd.append('clientId', String(clientId));
    fd.append('files', new Blob(['%PDF-1.4 prova'], { type: 'application/pdf' }), 'prova.pdf');
    return (await A.call('POST', '/api/media/upload', fd)).body.files[0].storedPath;
  };
  const [gone, kept] = [await attach(b.id), await attach(q.id)];
  const uploads = path.join(DATA, 'uploads');
  check((await A.call('DELETE', `/api/clients/${b.id}`)).status === 200, 'cliente eliminato');
  check(!fs.existsSync(path.join(uploads, gone)) && fs.existsSync(path.join(uploads, '_eliminati', gone)), 'cliente eliminato: allegato messo da parte', gone);
  check(fs.existsSync(path.join(uploads, kept)), 'gli allegati degli altri clienti restano');

  // Oggi: le scadute si contano tutte, anche oltre le 60 in elenco
  for (let i = 0; i < 65; i++) await contract({ supplyPointId: pod, commodity: 'LUCE', status: 'ATTIVO', activationDate: '2025-01-01', durationMonths: 12 });
  const t = (await A.call('GET', '/api/dashboard/today')).body;
  check(t.expiredCount === 65 && t.expiringCount >= 65, 'forniture scadute contate tutte', `${t.expiredCount}/${t.expiringCount}`);

  // CTE tolte dall'archivio: fuori dai conteggi di Riepilogo e Regole mandanti, come in CTE e modulistica
  const made = (await A.call('POST', '/api/suppliers', { name: 'Fornitore CTE' })).body;
  const sup = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === (made.supplier?.id ?? made.id));
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const cte = db.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, expiry_date, synced_at, removed_at) VALUES ('Prova', ?, 'CTE', ?, 'CTE', '2020-01-01', ?, ?)");
  cte.run(sup.slug, 'presente.pdf', today, null);
  cte.run(sup.slug, 'tolta.pdf', today, today);
  db.close();
  const totals = (await A.call('GET', '/api/dashboard')).body.cte;
  const bySup = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.slug === sup.slug).cte;
  check(totals.expired === 1 && bySup.expired === 1, 'CTE tolte non contate', `${JSON.stringify(totals)} ${JSON.stringify(bySup)}`);
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'CLIENTI E PRATICHE E2E: TUTTO OK' : 'CLIENTI E PRATICHE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
