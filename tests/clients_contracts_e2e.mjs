// Clienti e pratiche dopo le modifiche: nome in elenco, scadenze, date in cronologia, utenza e commodity.
// Cartella dati temporanea: nessun dato reale. Uso:  node tests/clients_contracts_e2e.mjs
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

  // Oggi: le scadute si contano tutte, anche oltre le 60 in elenco
  for (let i = 0; i < 65; i++) await contract({ supplyPointId: pod, commodity: 'LUCE', status: 'ATTIVO', activationDate: '2025-01-01', durationMonths: 12 });
  const t = (await A.call('GET', '/api/dashboard/today')).body;
  check(t.expiredCount === 65 && t.expiringCount >= 65, 'forniture scadute contate tutte', `${t.expiredCount}/${t.expiringCount}`);
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'CLIENTI E PRATICHE E2E: TUTTO OK' : 'CLIENTI E PRATICHE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
