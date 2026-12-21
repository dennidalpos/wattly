// Import universale da CSV/Excel con colonne abbinabili, unione fornitori doppi.
// Cartella dati temporanea, dati inventati. Uso (da app/): node tests/import_e2e.mjs
import fs from 'node:fs';
import { adminSession, checker, requireServer, session, startServer, tempDataDir } from './helpers.mjs';

const ExcelJS = requireServer('exceljs');
const DATA = tempDataDir('wattly_import_');
const srv = startServer(DATA, 3395);
const c = checker();
const { check } = c;

const csv = [
  'Nominativo;Codice Fiscale;P.IVA;Cellulare;Comune;Prov;POD/PDR;Fornitore;Stato;Data attivazione;Durata;Codice contratto',
  'ROSSI MARIO;RSSMRA80A01H501U;;3331112222;Roma;RM;IT001E11111111;Alfa Energia;Attivo;01/02/2026;12;C-1',
  'ROSSI MARIO;RSSMRA80A01H501U;;3331112222;Roma;RM;00881111111111;Beta Luce;In lavorazione;;;C-2',
  'BIANCHI SRL;;12345678903;;Milano;MI;IT001E22222222;Fornitore Nuovo Spa;KO;;;C-3',
  ';;;;;;;;;;;',
  ';;;3339999999;;;;;;;;'
].join('\r\n');

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'ImportTest/1.0');
  // Catalogo fornitori di prova (il progetto parte con il catalogo vuoto)
  check((await A.call('POST', '/api/suppliers', { name: 'Alfa Energia' })).status === 201, 'fornitore di prova nel catalogo');
  const fdCols = () => { const fd = new FormData(); fd.append('file', new Blob([csv], { type: 'text/csv' }), 'elenco.csv'); return fd; };

  // Passo 1: colonne e abbinamento proposto
  const cols = await A.call('POST', '/api/io/import/table/columns', fdCols());
  check(cols.status === 200 && cols.body.headers.length === 12, 'colonne lette', cols.status);
  const m = cols.body.mapping || {};
  check(m.displayName === 0 && m.codiceFiscale === 1 && m.partitaIva === 2 && m.spCode === 6 && m.ctSupplier === 7, 'abbinamento automatico delle intestazioni', JSON.stringify(m));
  check(m.ctActivationDate === 9 && m.ctDurationMonths === 10 && m.ctCode === 11 && m.residenzaProv === 5, 'date, durata, codice e provincia riconosciuti');

  const send = (dryRun, extra = {}) => {
    const fd = fdCols();
    fd.append('mapping', JSON.stringify(m));
    fd.append('dryRun', String(dryRun));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return A.call('POST', '/api/io/import/table', fd);
  };

  // Simulazione: nessuna scrittura
  const sim = await send(true);
  check(sim.status === 200 && sim.body.newClients === 2 && sim.body.supplyPoints === 3 && sim.body.contracts === 3, 'simulazione: 2 clienti, 3 utenze, 3 pratiche', JSON.stringify({ ...sim.body, outcomes: undefined }));
  check(sim.body.skipped === 1, 'riga senza nome saltata (le righe vuote sono ignorate)');
  check((await A.call('GET', '/api/clients')).body.clients.length === 0, 'simulazione: niente salvato');

  // Importazione
  const imp = await send(false);
  check(imp.status === 200 && imp.body.newClients === 2, 'importazione eseguita');
  const list = (await A.call('GET', '/api/clients')).body.clients;
  check(list.length === 2, 'due schede create');
  const rossi = list.find((x) => x.displayName === 'ROSSI MARIO');
  const bianchi = list.find((x) => x.displayName === 'BIANCHI SRL');
  check(bianchi?.clientType === 'BUSINESS' && rossi?.clientType === 'PRIVATE', 'tipo cliente dedotto (P.IVA → azienda)');
  const det = (await A.call('GET', `/api/clients/${rossi.id}`)).body;
  check(det.supplyPoints.length === 2 && det.supplyPoints.some((s) => s.commodity === 'GAS'), 'stesso cliente su due righe: due utenze, PDR riconosciuto come gas');
  const ctAlfa = det.contracts.find((x) => x.crmContractCode === 'C-1');
  check(ctAlfa?.supplierId && ctAlfa.expiryDate === '2027-01-31' && ctAlfa.status === 'ATTIVO', 'pratica: fornitore del catalogo, scadenza calcolata, stato', JSON.stringify(ctAlfa && { s: ctAlfa.supplierId, e: ctAlfa.expiryDate, st: ctAlfa.status }));
  check(det.contracts.find((x) => x.crmContractCode === 'C-2')?.status === 'IN_LAVORAZIONE', 'stato "In lavorazione" riconosciuto');
  check(det.client.residenzaProv === 'RM' && det.client.cellulare === '3331112222', 'anagrafica importata');

  // Reimportazione dello stesso file: nessun doppione
  const again = await send(false);
  check(again.body.newClients === 0 && again.body.contracts === 0 && again.body.supplyPoints === 0, 'reimportazione: nessun doppione', JSON.stringify({ ...again.body, outcomes: undefined }));
  const skip = await send(true, { mergeExisting: 'false' });
  check(skip.body.skipped >= 3, 'clienti esistenti saltati se richiesto');

  // Excel con intestazioni diverse
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Clienti');
  ws.addRow(['Cognome', 'Nome', 'Email', 'Data scadenza', 'Fornitore']);
  ws.addRow(['VERDI', 'ANNA', 'anna@example.com', new Date(Date.UTC(2027, 5, 30)), 'Gamma Servizi']);
  const buf = await wb.xlsx.writeBuffer();
  const fdx = new FormData();
  fdx.append('file', new Blob([buf]), 'altro.xlsx');
  const cx = (await A.call('POST', '/api/io/import/table/columns', fdx)).body;
  check(cx.mapping.cognome === 0 && cx.mapping.nome === 1 && cx.mapping.ctExpiryDate === 3, 'Excel: intestazioni riconosciute', JSON.stringify(cx.mapping));
  const fdx2 = new FormData();
  fdx2.append('file', new Blob([buf]), 'altro.xlsx');
  fdx2.append('mapping', JSON.stringify(cx.mapping));
  const ix = (await A.call('POST', '/api/io/import/table', fdx2)).body;
  check(ix.newClients === 1 && ix.contracts === 1, 'Excel importato');
  const verdi = (await A.call('GET', '/api/clients')).body.clients.find((x) => x.displayName === 'VERDI ANNA');
  const vc = (await A.call('GET', `/api/clients/${verdi.id}`)).body.contracts[0];
  check(vc?.expiryDate === '2027-06-30', 'data Excel convertita', vc?.expiryDate);

  // Errori: file non supportato, abbinamento non valido
  const bad = new FormData();
  bad.append('file', new Blob(['x']), 'vecchio.xls');
  check((await A.call('POST', '/api/io/import/table/columns', bad)).status === 400, '.xls rifiutato con spiegazione');
  const fdBad = fdCols();
  fdBad.append('mapping', JSON.stringify({ email: 3 }));
  check((await A.call('POST', '/api/io/import/table', fdBad)).status === 400, 'senza colonna del nome: errore chiaro');

  // Agente: importa solo nel proprio portafoglio
  await A.call('POST', '/api/users', { username: 'agenteimp', fullName: 'Agente Import', role: 'agent', password: 'Provvisoria1' });
  const G = session(srv.base, 'ImportTest/1.0');
  await G.login('agenteimp', 'Provvisoria1', 'AgenteImp2027');
  const fdg = fdCols();
  fdg.append('mapping', JSON.stringify(m));
  fdg.append('agentId', '1');
  const gi = await G.call('POST', '/api/io/import/table', fdg);
  check(gi.status === 200 && gi.body.newClients === 2, 'agente: i clienti dell\'admin non contano come esistenti');
  check((await G.call('GET', '/api/clients')).body.clients.length === 2, 'agente: clienti nel proprio portafoglio');

  // Stessa persona: una scheda privata e una aziendale con lo stesso codice fiscale
  const cfp = 'RSSMRA80A01H501U';
  const importRows = async (rows, dryRun, extra = {}) => {
    const text = ['Nominativo;Codice Fiscale;Tipo cliente;P.IVA;POD/PDR', ...rows].join('\r\n');
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([text], { type: 'text/csv' }), 'tipi.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    fd.append('dryRun', String(dryRun));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return (await A.call('POST', '/api/io/import/table', fd)).body;
  };
  const cardsOf = async (cf) => (await A.call('GET', '/api/clients')).body.clients.filter((x) => x.codiceFiscale === cf && x.assignedAgentId === rossi.assignedAgentId);
  const podsOf = async (id) => (await A.call('GET', `/api/clients/${id}`)).body.supplyPoints.map((s) => s.code);
  const typed = [
    `ROSSI MARIO;${cfp};Azienda;;IT001E33333331`,
    `ROSSI MARIO;${cfp};Azienda;;IT001E33333332`,
    `ROSSI MARIO;${cfp};Privato;;IT001E33333333`,
    `ROSSI MARIO;${cfp};;;IT001E33333334`,
    `ROSSI MARIO;${cfp};Azienda;;IT001E11111111`
  ];
  const ts = await importRows(typed, true);
  check(ts.newClients === 1, 'simulazione: una sola scheda aziendale nuova', JSON.stringify(ts.outcomes));
  const ti = await importRows(typed, false);
  check(ti.newClients === 1, 'una sola scheda aziendale nuova', JSON.stringify(ti.outcomes));
  const cards = await cardsOf(cfp);
  const biz = cards.find((x) => x.clientType === 'BUSINESS');
  check(cards.length === 2 && biz, 'due schede: privata e aziendale', cards.length);
  check((await podsOf(biz?.id)).sort().join() === 'IT001E33333331,IT001E33333332', 'righe aziendali sulla scheda aziendale');
  const priv = await podsOf(rossi.id);
  check(['IT001E33333333', 'IT001E33333334'].every((x) => priv.includes(x)), 'righe private o senza tipo sulla scheda privata');
  check(priv.filter((x) => x === 'IT001E11111111').length === 1, 'POD già sulla scheda privata: la riga aziendale resta lì');
  check((await importRows(typed, false)).newClients === 0 && (await cardsOf(cfp)).length === 2, 'reimportazione: nessuna scheda in più');

  // Persona nuova con entrambe le schede nello stesso file: simulazione e importazione uguali
  const cfn = 'VRDGPP80A01H501W';
  const both = [`VERDI GIUSEPPE;${cfn};Azienda;;IT001E44444441`, `VERDI GIUSEPPE;${cfn};Privato;;IT001E44444442`, `VERDI GIUSEPPE;${cfn};Privato;;IT001E44444441`, `VERDI GIUSEPPE;${cfn};;;IT001E44444443`];
  const count = (x) => JSON.stringify([x.newClients, x.skipped, x.outcomes.map((o) => o.action)]);
  const solo = ['NERI LUCA;NRELCU80A01H501X;Azienda;;IT001E55555551', 'NERI LUCA;NRELCU80A01H501X;;;IT001E55555552'];
  const ss = await importRows(solo, true);
  const si = await importRows(solo, false);
  check(ss.newClients === 1 && si.newClients === 1, 'riga senza tipo di chi ha solo la scheda aziendale: nessuna scheda in più', JSON.stringify(si.outcomes));
  const bs = count(await importRows(both, true, { mergeExisting: 'false' }));
  const bi = count(await importRows(both, false, { mergeExisting: 'false' }));
  check(bs === bi && (await cardsOf(cfn)).length === 2, 'privata e aziendale nello stesso file: stesse schede in simulazione e importazione', `${bs} ${bi}`);

  // POD/PDR e codice contratto ripetuti nel file: la simulazione dà gli stessi numeri dell'importazione (#41)
  const repHead = 'Nominativo;Codice Fiscale;P.IVA;POD/PDR;Fornitore;Codice contratto';
  const repRows = [
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;Alfa Energia;R-1',
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;Alfa Energia;R-1',
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;Alfa Energia;R-2',
    `ROSSI MARIO;${cfp};;IT001E66666662;Alfa Energia;R-3`,
    `ROSSI MARIO;${cfp};;IT001E66666662;Alfa Energia;R-3`,
    'DITTA UNO;;;IT001E66666663;;',
    'DITTA UNO SRL;;;IT001E66666663;;'
  ];
  const repImport = async (dryRun) => {
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([[repHead, ...repRows].join('\r\n')], { type: 'text/csv' }), 'ripetuti.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    fd.append('dryRun', String(dryRun));
    return (await A.call('POST', '/api/io/import/table', fd)).body;
  };
  const before = (await A.call('GET', '/api/clients')).body.clients.length;
  const rs = await repImport(true);
  check((await A.call('GET', '/api/clients')).body.clients.length === before, 'codici ripetuti: la simulazione non salva nulla');
  const rr = await repImport(false);
  check(rs.newClients === 2 && rs.supplyPoints === 3 && rs.contracts === 3, 'codici ripetuti: simulazione con 2 clienti, 3 utenze, 3 pratiche', JSON.stringify(rs));
  check(JSON.stringify(rs) === JSON.stringify(rr), 'codici ripetuti: simulazione e importazione identiche', JSON.stringify(rr));

  // Unione fornitori doppi
  const sups = (await A.call('GET', '/api/suppliers')).body.suppliers;
  const nuovo = sups.find((s) => s.name === 'Fornitore Nuovo Spa');
  const alfa = sups.find((s) => s.name === 'Alfa Energia');
  check(!nuovo, 'fornitore sconosciuto: pratica col solo nome (nessun fornitore creato in automatico)');
  const dup = (await A.call('POST', '/api/suppliers', { name: 'Alfa' })).body.supplier;
  const ctDup = await A.call('POST', '/api/contracts', { clientId: bianchi.id, supplierId: dup.id, commodity: 'LUCE' });
  check(ctDup.status === 201 && JSON.stringify(ctDup.body).includes(`"supplierId":${dup.id}`), 'pratica sul doppione', ctDup.status);
  check((await G.call('POST', `/api/suppliers/${dup.id}/merge-into/${alfa.id}`)).status === 403, 'agente: unione fornitori negata');
  const mg = await A.call('POST', `/api/suppliers/${dup.id}/merge-into/${alfa.id}`);
  check(mg.status === 200 && mg.body.counts.pratiche >= 1, 'unione fornitori: pratiche spostate', JSON.stringify(mg.body.counts));
  const after = (await A.call('GET', '/api/suppliers')).body.suppliers;
  check(!after.some((s) => s.id === dup.id), 'doppione eliminato');
  const bc = (await A.call('GET', `/api/clients/${bianchi.id}`)).body.contracts;
  check(bc.some((x) => x.supplierId === alfa.id && x.supplierName === 'Alfa Energia'), 'pratica ora sul fornitore che resta');
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  setTimeout(() => { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* in uso */ } }, 1000);
}
console.log(c.ok ? 'IMPORT E2E: TUTTO OK' : 'IMPORT E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
