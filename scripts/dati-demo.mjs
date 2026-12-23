// Dati inventati per provare il gestionale e per le schermate del README: clienti, utenze, pratiche, provvigioni, mandati.
// Le date partono da oggi, così scadenze e avvisi sono sempre attuali.
// Uso (dalla cartella del progetto, dopo `npm run build`):  npm run demo   → http://localhost:3100, dati in una cartella
// temporanea cancellata alla chiusura (Ctrl+C o chiusura della finestra). Porta diversa: PORT=3200 npm run demo
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminSession, startServer, tempDataDir } from '../tests/helpers.mjs';

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** Partita IVA con la cifra di controllo giusta. */
function vatNumber(n) {
  const d = String(n).padStart(10, '0');
  const sum = Array.from(d).reduce((s, c, i) => { const x = Number(c) * (i % 2 ? 2 : 1); return s + (x > 9 ? x - 9 : x); }, 0);
  return d + ((10 - (sum % 10)) % 10);
}

const PEOPLE = [
  ['Rinaldi', 'Simone', 'M'], ['Testa', 'Noemi', 'F'], ['Monti', 'Enrico', 'M'], ['Neri', 'Anna', 'F'], ['Barbieri', 'Laura', 'F'], ['Conti', 'Marco', 'M'],
  ['Galli', 'Paola', 'F'], ['Ferri', 'Luca', 'M'], ['Riva', 'Chiara', 'F'], ['Longo', 'Pietro', 'M'], ['Serra', 'Elena', 'F'], ['Villa', 'Davide', 'M'],
  ['Marini', 'Sara', 'F'], ['Costa', 'Andrea', 'M'], ['Fontana', 'Giulia', 'F'], ['Greco', 'Matteo', 'M']
];
const COMPANIES = ['Bar Centrale Demo', 'Panificio Esempio', 'Officina Prova', 'Studio Demo', 'Hotel Esempio', 'Fiori Prova', 'Gelateria Demo', 'Libreria Prova', 'Farmacia Esempio', 'Palestra Demo'];
const TOWNS = [['Verona', 'VR', '37121', 'L781'], ['Brescia', 'BS', '25121', 'B157'], ['Mantova', 'MN', '46100', 'E897']];
const SUPPLIERS = ['Alfa Energia', 'Beta Gas', 'Gamma Luce', 'Delta Servizi'];
const OFFERS = ['Casa Sicura 24', 'Variabile Web', 'Business Flex'];
/** Scadenze in giorni da oggi delle forniture attive, una per cliente. */
const EXPIRIES = [18, 9, 26, 41, 55, 73, 88, -35, -12, 120, 31, 14, 64, 95, 150, 200, 240, 300];

/** Crea i dati con le stesse chiamate dell'interfaccia. `admin` è una sessione amministratore (tests/helpers.mjs). */
export async function createDemoData(admin) {
  process.removeAllListeners('warning');
  const { computeCF } = await import('../shared/src/validators.ts');
  const must = async (method, url, body) => {
    const r = await admin.call(method, url, body);
    if (r.status >= 300) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  await must('PUT', '/api/settings', { orgName: 'Agenzia Demo Energia', orgSubtitle: 'Agenzia plurimandataria', backupEnabled: false });
  const suppliers = [];
  for (const name of SUPPLIERS) suppliers.push((await must('POST', '/api/suppliers', { name })).supplier);

  await must('POST', '/api/portal/admin/portals', { name: 'CRM Demo', baseUrl: 'https://crm.example.com', adapter: 'solo-link' });
  const portalId = (await must('GET', '/api/portal')).portals.find((p) => p.name === 'CRM Demo').id;
  const { agency } = await must('POST', '/api/mandates/agencies', {
    name: 'Agenzia Nord Demo', referente: 'Laura Prova', email: 'agenzia@example.com', portalId, supplierIds: suppliers.slice(0, 3).map((s) => s.id)
  });
  const viaAgency = (await must('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id })).mandate;
  const direct = (await must('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: suppliers[3].id })).mandate;

  const people = PEOPLE.map(([cognome, nome, sesso], i) => {
    const [comune, prov, cap, belfiore] = TOWNS[i % 3];
    const birth = `19${60 + i * 2}-0${(i % 9) + 1}-1${i % 9}`;
    return {
      clientType: 'PRIVATE', cognome, nome, codiceFiscale: computeCF(cognome, nome, sesso, birth, belfiore), cellulare: `333000${2000 + i}`, email: `cliente${i}@example.com`,
      docScadenza: day(i < 4 ? 12 + i * 6 : 400 + i * 30), residenzaVia: 'Via Roma', residenzaCiv: String(i + 1), residenzaCap: cap, residenzaComune: comune, residenzaProv: prov
    };
  });
  const companies = COMPANIES.map((ragioneSociale, i) => ({
    clientType: 'BUSINESS', ragioneSociale, partitaIva: vatNumber(2345600 + i), cellulare: `333000${1000 + i}`, email: `azienda${i}@example.com`
  }));

  const clients = [];
  for (const [i, body] of [...companies, ...people].entries()) {
    const { client } = await must('POST', '/api/clients', body);
    clients.push(client);
    const commodity = i % 3 === 1 ? 'GAS' : 'LUCE';
    const [comune, provincia, cap] = TOWNS[i % 3];
    const { supplyPoint } = await must('POST', '/api/supply-points', {
      clientId: client.id, commodity, code: commodity === 'GAS' ? String(881234560000 + i).padStart(14, '0') : `IT001E${76540000 + i}`,
      via: 'Via Roma', civico: String(i + 1), cap, comune, provincia, indirizzoUgualePrincipale: false, consumoAnnuo: commodity === 'GAS' ? 900 + i * 35 : 2100 + i * 90
    });
    const supplier = suppliers[i % 4];
    const base = {
      clientId: client.id, supplyPointId: supplyPoint.id, supplierId: supplier.id, mandateId: (i % 4 === 3 ? direct : viaAgency).id,
      commodity, offerName: OFFERS[i % 3], priceType: i % 5 === 4 ? 'VAR' : 'FIX', commissionExpected: 60 + i * 9
    };
    if (i < EXPIRIES.length) {
      await must('POST', '/api/contracts', { ...base, status: 'ATTIVO', signDate: day(EXPIRIES[i] - 760), activationDate: day(EXPIRIES[i] - 730), durationMonths: 24, expiryDate: day(EXPIRIES[i]) });
    } else {
      const recent = { ...base, signDate: day(-20 - i * 4) };
      if (i === 18) await must('POST', '/api/contracts', { ...recent, status: 'KO', koReason: 'IBAN errato', notes: 'IBAN errato' });
      else if (i < 24) await must('POST', '/api/contracts', { ...recent, status: 'PAGATO', commissionPaid: 180 + i * 14, paymentDate: day(-(i - 18) * 27) });
      else await must('POST', '/api/contracts', { ...recent, status: i % 2 ? 'DA_FATTURARE' : 'FIRMATO' });
    }
  }
  return { clients, suppliers };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.env.WATTLY_NO_PRIVATE = '1';
  const dir = tempDataDir('wattly_demo_');
  const srv = startServer(dir, Number(process.env.PORT) || 3100);
  const stop = () => {
    srv.stop();
    for (const d of [dir, `${dir}_backup`, `${dir}_tmp`]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    process.exit();
  };
  // Ctrl+C, chiusura della finestra (SIGHUP), Ctrl+Interr
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, stop);
  try {
    await srv.ready();
    await createDemoData(await adminSession(srv.base, 'Demo/1.0'));
    console.log(`Dati inventati pronti: ${srv.base}\nUtente admin, password AdminProva2027. Ctrl+C per chiudere e cancellare tutto.`);
    // Resta aperto finché non si chiude
    setInterval(() => {}, 60000);
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
    stop();
  }
}
