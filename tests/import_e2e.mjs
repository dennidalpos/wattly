// Import universale da CSV/Excel con colonne abbinabili, unione fornitori doppi.
// Cartella dati temporanea, dati inventati. Uso (da app/): node tests/import_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, removeData, requireServer, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const ExcelJS = requireServer('exceljs');
const DATA = tempDataDir('wattly_import_');
const srv = startServer(DATA, 3395);
const c = checker();
const { check } = c;

const csv = [
  'Nominativo;Codice Fiscale;P.IVA;Cellulare;Comune;Prov;POD/PDR;Fornitore;Stato;Data attivazione;Durata;Codice contratto',
  'ROSSI MARIO;RSSMRA80A01H501U;;3331112222;Roma;RM;IT001E11111111;ALFA ENERGIA;Attivo;01/02/2026;12;C-1',
  'ROSSI MARIO;RSSMRA80A01H501U;;3331112222;Roma;RM;00881111111111;Beta Luce;In lavorazione;;;C-2',
  'BIANCHI SRL;;12345678903;;Milano;MI;IT001E22222222;Fornitore Nuovo Spa;KO;;;C-3',
  ';;;;;;;;;;;',
  ';;;3339999999;;;;;;;;'
].join('\r\n');

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'ImportTest/1.0');
  // Catalogo fornitori di prova (il progetto parte con il catalogo vuoto)
  check((await A.call('POST', '/api/suppliers', { name: 'ALFA ENERGIA' })).status === 201, 'fornitore di prova nel catalogo');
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
  // Le esportazioni del gestionale si riconoscono da sole; una colonna di provvigioni non è la provincia
  const columnsOf = async (headers) => {
    const fd = new FormData();
    fd.append('file', new Blob([`${headers.join(';')}\r\n${headers.map(() => 'x').join(';')}`]), 'intestazioni.csv');
    const { mapping } = (await A.call('POST', '/api/io/import/table/columns', fd)).body;
    return Object.fromEntries(Object.entries(mapping).map(([k, i]) => [headers[i], k]));
  };
  const own = await columnsOf(['Scadenza', 'Stipula', 'Cliente', 'Profilo', 'Utenza', 'POD_PDR', 'Fornitore', 'Offerta', 'Tipo', 'Stato', 'Cod_CRM', 'Provvigione_Pagata', 'Note', 'Tipo_Contatto', 'Esecuzione_Anticipata', 'Tipo di contatto', 'Esecuzione anticipata', 'Scheda_Sintetica_Consegnata', 'Copia_Contratto_Consegnata', 'Scheda sintetica consegnata il', 'Copia del contratto consegnata il']);
  check(own.POD_PDR === 'spCode' && own.Utenza === 'spCommodity' && own.Stipula === 'ctSignDate' && own.Cod_CRM === 'ctCode' && !own.Provvigione_Pagata && !own.Tipo_Contatto && !own.Esecuzione_Anticipata && !own['Tipo di contatto'] && !own['Esecuzione anticipata'] && !['Scheda_Sintetica_Consegnata', 'Copia_Contratto_Consegnata', 'Scheda sintetica consegnata il', 'Copia del contratto consegnata il'].some((x) => own[x]), 'CSV esportato dal gestionale: colonne riconosciute', JSON.stringify(own));
  const ownXlsx = await columnsOf(['Scadenza CE', 'Cliente', 'POD / PDR', 'Consumo utenza', 'Durata (m)', 'Cod. CRM', 'Prov. residenza']);
  check(ownXlsx['POD / PDR'] === 'spCode' && ownXlsx['Consumo utenza'] === 'spConsumo' && ownXlsx['Durata (m)'] === 'ctDurationMonths' && ownXlsx['Cod. CRM'] === 'ctCode' && ownXlsx['Prov. residenza'] === 'residenzaProv', 'Excel esportato dal gestionale: colonne riconosciute', JSON.stringify(ownXlsx));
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
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'agenteimp', fullName: 'AGENTE IMPORT', password: 'Provvisoria1' });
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

  // Azienda importata: titolare nei campi del legale rappresentante, ragione sociale senza "(P.IVA)"
  const ownerRows = await importRows(['BAR PROVA DI VIOLA PIETRO (P.IVA);VLIPTR80A01F205Z;Azienda;;IT001E77777791'], false);
  const ownId = (await cardsOf('VLIPTR80A01F205Z'))[0]?.id;
  const oc = ownId ? (await A.call('GET', `/api/clients/${ownId}`)).body.client : {};
  const ownGot = [oc.rappCognome, oc.rappNome, oc.rappCf, oc.ragioneSociale].join('|');
  check(ownerRows.newClients === 1 && ownGot === 'VIOLA|PIETRO|VLIPTR80A01F205Z|BAR PROVA DI VIOLA PIETRO', 'azienda importata: legale rappresentante compilato', ownGot);

  // Telefono fisso: su una scheda aziendale è il telefono aziendale, su una privata il telefono fisso
  const phones = async () => {
    const text = ['Nominativo;Tipo cliente;P.IVA;Telefono fisso;POD/PDR', 'TELEFONI PROVA SRL;Azienda;98765432103;0376111222;IT001E77777792', 'TELEFONI ADA;Privato;;0376333444;IT001E77777793'].join('\r\n');
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([text], { type: 'text/csv' }), 'telefoni.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    fd.append('dryRun', 'false');
    await A.call('POST', '/api/io/import/table', fd);
    const list = (await A.call('GET', '/api/clients')).body.clients.filter((x) => String(x.displayName).startsWith('TELEFONI')).sort((x, y) => y.displayName.localeCompare(x.displayName));
    return Promise.all(list.map(async (x) => { const c = (await A.call('GET', `/api/clients/${x.id}`)).body.client; return [c.telAziendale, c.telefonoFisso]; }));
  };
  const phoneGot = JSON.stringify(await phones());
  check(phoneGot === '[["0376111222",null],[null,"0376333444"]]', 'telefono fisso importato nel campo che la scheda mostra', phoneGot);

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
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;ALFA ENERGIA;R-1',
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;ALFA ENERGIA;R-1',
    'GALLI ANNA;GLLNNA80A41H501A;;IT001E66666661;ALFA ENERGIA;R-2',
    `ROSSI MARIO;${cfp};;IT001E66666662;ALFA ENERGIA;R-3`,
    `ROSSI MARIO;${cfp};;IT001E66666662;ALFA ENERGIA;R-3`,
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

  // Codici mancanti o sbagliati: clienti diversi restano diversi; condominio; stessa pratica senza codice non ripetuta
  const oddCsv = ['Nominativo;Codice Fiscale;P.IVA;POD/PDR;Provincia;Consumo;Fornitore;Offerta;Stato;Data firma',
    'PRIMO CLIENTE;N.D.;-;N.D.;Catania;;ALFA ENERGIA;Base;In attivazione;01/02/2026',
    '',
    'SECONDO CLIENTE;N.D.;-;N.D.;Atlantide;;ALFA ENERGIA;Base;non attivo;31/02/2026',
    'TERZO CLIENTE;IN ARRIVO;;IT001E77777771;MN;2.700,5;;;;',
    'CONDOMINIO PROVA;;;;MN;;;;;'].join('\r\n');
  const oddImport = async () => {
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([oddCsv], { type: 'text/csv' }), 'strani.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    return (await A.call('POST', '/api/io/import/table', fd)).body;
  };
  const odd = await oddImport();
  check(odd.newClients === 4 && odd.contracts === 2 && odd.supplyPoints === 1, 'codici «N.D.»: quattro clienti distinti, nessuna utenza inventata', JSON.stringify(odd));
  check(odd.outcomes.map((x) => x.row).join() === '2,4,5,6', 'numeri di riga del file, comprese le righe vuote', odd.outcomes.map((x) => x.row).join());
  check(/Stato non valido nel file: non attivo/.test(odd.outcomes[1].detail) && /Data firma non valido nel file: 31\/02\/2026/.test(odd.outcomes[1].detail) && /Provincia non valido nel file: Atlantide/.test(odd.outcomes[1].detail), 'valori non riconosciuti detti nell\'esito', odd.outcomes[1].detail);
  const all4 = (await A.call('GET', '/api/clients')).body.clients;
  const full = async (name) => (await A.call('GET', `/api/clients/${all4.find((x) => x.displayName === name).id}`)).body;
  const [one, three, condo] = [await full('PRIMO CLIENTE'), await full('TERZO CLIENTE'), await full('CONDOMINIO PROVA')];
  check(one.client.residenzaProv === 'CT' && one.client.codiceFiscale === null && one.contracts[0].status === 'IN_LAVORAZIONE', 'provincia per esteso e stato «in attivazione»', `${one.client.residenzaProv} ${one.contracts[0].status}`);
  check(three.client.notes === 'CODICE FISCALE NON VALIDO NEL FILE: IN ARRIVO' && three.supplyPoints[0].consumoAnnuo === 2700.5, 'codice non valido nelle note, consumo con i decimali', JSON.stringify([three.client.notes, three.supplyPoints[0].consumoAnnuo]));
  check(condo.client.clientType === 'CONDOMINIUM', 'condominio riconosciuto dal nome', condo.client.clientType);
  const cfRow = ['Nominativo;Codice Fiscale;POD/PDR;Fornitore;Offerta;Data firma', `ROSSI MARIO;${cfp};IT001E88888881;ALFA ENERGIA;Base;01/02/2026`].join('\r\n');
  const once = async () => {
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([cfRow], { type: 'text/csv' }), 'senza.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    return (await A.call('POST', '/api/io/import/table', fd)).body;
  };
  check((await once()).contracts === 1 && (await once()).contracts === 0, 'pratica senza codice: importata una volta sola');

  // Reimportazione di pratiche salvate senza POD/PDR, luce e gas insieme, schede con il solo nome (#61)
  const importText = async (text, dryRun = false, extra = {}) => {
    const file = () => { const fd = new FormData(); fd.append('file', new Blob([text], { type: 'text/csv' }), 'righe.csv'); return fd; };
    const fd = file();
    fd.append('mapping', JSON.stringify((await A.call('POST', '/api/io/import/table/columns', file())).body.mapping));
    fd.append('dryRun', String(dryRun));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return (await A.call('POST', '/api/io/import/table', fd)).body;
  };
  const mk = async (b) => (await A.call('POST', '/api/clients', b)).body.client;
  const mkSp = async (b) => (await A.call('POST', '/api/supply-points', b)).body.supplyPoint;
  const mkCt = (b) => A.call('POST', '/api/contracts', { supplierName: 'ALFA ENERGIA', ...b });
  const noCode = await mk({ clientType: 'PRIVATE', cognome: 'BLU', nome: 'CARLA' });
  const spNoCode = await mkSp({ clientId: noCode.id, commodity: 'GAS' });
  await mkCt({ clientId: noCode.id, supplyPointId: spNoCode.id, commodity: 'GAS', offerName: 'Gas Casa', expiryDate: '2027-03-31' });
  await mkCt({ clientId: noCode.id, commodity: 'DUAL', offerName: 'Doppia', signDate: '2026-02-01' });
  const twin = 'IT001E99999991';
  const spL = await mkSp({ clientId: noCode.id, commodity: 'LUCE', code: twin });
  const dbw = new DatabaseSync(path.join(DATA, 'wattly.db'));
  dbw.exec('PRAGMA busy_timeout = 5000;'); // il server può scrivere nello stesso momento
  // Come nei dati arrivati da altri archivi: stesso codice su luce e gas, e un codice scritto male
  dbw.prepare("INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) SELECT client_id, 'GAS', code, created_at, updated_at FROM supply_points WHERE id = ?").run(spL.id);
  dbw.prepare("UPDATE supply_points SET id = id + 1000 WHERE id = ?").run(spL.id);
  const odd1 = dbw.prepare("INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?, 'LUCE', 'IT47C010305786', '', '')").run(noCode.id).lastInsertRowid;
  dbw.prepare("UPDATE contracts SET sign_date = NULL WHERE client_id = ? AND LOWER(offer_name) = 'gas casa'").run(noCode.id);
  dbw.close();
  await mkCt({ clientId: noCode.id, supplyPointId: spL.id + 1000, commodity: 'LUCE', offerName: 'Luce Casa', signDate: '2026-02-01' });
  await mkCt({ clientId: noCode.id, supplyPointId: Number(odd1), commodity: 'LUCE', offerName: 'Luce Male', signDate: '2026-02-01' });
  const back = ['Nominativo;Fornitura;POD/PDR;Fornitore;Offerta;Data firma;Data scadenza',
    'BLU CARLA;GAS;;ALFA ENERGIA;Gas Casa;;31/03/2027',
    'BLU CARLA;DUAL;;ALFA ENERGIA;Doppia;01/02/2026;',
    `BLU CARLA;LUCE;${twin};ALFA ENERGIA;Luce Casa;01/02/2026;`,
    'BLU CARLA;LUCE;IT47C010305786;ALFA ENERGIA;Luce Male;01/02/2026;'];
  const bk = await importText(back.join('\r\n'));
  check(bk.newClients === 0 && bk.contracts === 0 && bk.supplyPoints === 0, 'reimportazione senza codici: scheda, utenze e pratiche riconosciute', JSON.stringify(bk));
  check(bk.outcomes[0].action === 'esistente' && /riconosciuto dal nome/.test(bk.outcomes[0].detail), 'scheda con il solo nome: riconoscimento detto nell\'esito', bk.outcomes[0].detail);
  const other = await importText([back[0], 'BLU CARLA;GAS;;ALFA ENERGIA;Gas Casa;;30/04/2028', 'BLU CARLA;Luce e gas;;ALFA ENERGIA;Doppia;02/02/2026;'].join('\r\n'));
  check(other.newClients === 0 && other.contracts === 2, 'altra scadenza o altra firma: pratica nuova', JSON.stringify(other));
  const dualRow = (await A.call('GET', `/api/clients/${noCode.id}`)).body.contracts.find((x) => x.signDate === '2026-02-02');
  check(dualRow?.commodity === 'DUAL', '«Luce e gas» senza POD/PDR: pratica dual', dualRow?.commodity);
  check((await importText(back.join('\r\n'), true, { mergeExisting: 'false' })).skipped === 4, 'schede esistenti saltate anche se riconosciute dal nome');
  await mk({ clientType: 'PRIVATE', cognome: 'BLU', nome: 'CARLA' });
  check((await importText(back.slice(0, 2).join('\r\n'), true)).newClients === 1, 'due schede con lo stesso nome: nessuna scelta a caso');
  check((await importText('Nominativo;Codice Fiscale\r\nROSSI MARIO;', true)).newClients === 1, 'il nome non basta se la scheda ha il codice fiscale');

  // Riga con il solo nome che crea una scheda omonima: avviso nell'esito, mai un blocco (#73)
  const hom = ['Nominativo;Codice Fiscale;P.IVA;POD/PDR',
    'OMONIMO SRL;;00743110157;',
    'Omonimo  Srl;;;',
    'OMONIMO SRL;;;',
    'ROSSI MARIO;;;',
    'BLU CARLA;;;',
    'NOME MAI VISTO;;;',
    'ROSSI MARIO;;;IT001E12121212'];
  const homs = await importText(hom.join('\r\n'), true);
  const homi = await importText(hom.join('\r\n'));
  check(JSON.stringify(homs) === JSON.stringify(homi), 'omonimi: stesso esito in simulazione e importazione', JSON.stringify([homs, homi]));
  const warn = homi.outcomes.map((x) => (x.warnings || []).join());
  check(/^stesso nome .*creata alla riga 2:/.test(warn[1]) && homi.outcomes[1].action === 'nuovo', 'omonimo di una scheda creata prima nel file: avviso con la riga, scheda creata', JSON.stringify(homi.outcomes[1]));
  check(homi.outcomes[2].action === 'esistente' && !warn[2], 'stesso nome senza codici nel file: scheda riusata, nessun avviso', JSON.stringify(homi.outcomes[2]));
  check([3, 4].every((i) => /^stesso nome .*scheda già presente/.test(warn[i]) && homi.outcomes[i].action === 'nuovo'), 'omonimo di una scheda salvata, con codici o doppia: avviso, scheda creata', JSON.stringify(homi.outcomes.slice(3, 5)));
  check(!warn[0] && !warn[5] && !warn[6], 'nome nuovo o riga con un codice: nessun avviso', JSON.stringify(warn));
  check(homi.skipped === 0, 'omonimi: nessuna riga bloccata', homi.skipped);
  const single = (await importText('Nominativo\r\nNOME MAI VISTO')).outcomes[0];
  check(single.action === 'esistente' && !single.warnings, 'unica scheda omonima senza codici: riusata senza avviso', JSON.stringify(single));
  const late = (await importText(['Nominativo', ...Array.from({ length: 320 }, (_, i) => `Riga ${i}`), 'BLU CARLA'].join('\r\n'), true)).outcomes;
  check(late.length === 301 && late.at(-1).row === 322 && late.at(-1).warnings?.length === 1, 'avviso visibile anche oltre le prime 300 righe', late.length);
  // Isolamento: l'agente non viene a sapere degli omonimi negli altri portafogli
  const homG = async (who, extra = {}) => {
    const fd = new FormData();
    fd.append('file', new Blob(['Nominativo\r\nNOME MAI VISTO\r\nBIANCHI SRL'], { type: 'text/csv' }), 'agente.csv');
    fd.append('mapping', '{"displayName":0}');
    fd.append('dryRun', 'true');
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return (await who.call('POST', '/api/io/import/table', fd)).body.outcomes;
  };
  const gh = await homG(G, { agentId: '1' });
  check(gh[0].action === 'nuovo' && !gh[0].warnings, 'agente: nessun avviso per la scheda di un altro portafoglio', JSON.stringify(gh[0]));
  check(gh[1].warnings?.length === 1, 'agente: avviso per la scheda del proprio portafoglio', JSON.stringify(gh[1]));
  const gid = (await A.call('GET', '/api/users/assignable')).body.users.find((u) => u.fullName === 'AGENTE IMPORT').id;
  const ga = await homG(A, { agentId: String(gid) });
  check(!ga[0].warnings && ga[1].warnings?.length === 1, 'admin per conto dell\'agente: conta il portafoglio di destinazione', JSON.stringify(ga));

  // Stesse parole in un altro ordine: solo un avviso, la scheda della riga è quella di prima (#86)
  const saved = await mk({ clientType: 'PRIVATE', cognome: 'GIALLI', nome: 'PIERO' });
  // riga del file, esito atteso (uguale con e senza avviso), avviso atteso
  const inv = [
    ['PIERO GIALLI;', 'nuovo', /^nome con le stesse parole .*scheda già presente/],
    ['GIALLI PIERO;', 'esistente'],
    ['VIOLA ADA;', 'nuovo'],
    ['Ada  Viola;', 'nuovo', /^nome con le stesse parole .*creata alla riga 4:/],
    ['VIOLA ADA;', 'esistente'],
    ['Viola, Àda;', 'nuovo', /^nome con le stesse parole .*creata alla riga 4:/],
    ['VIOLA ADA ADA;', 'nuovo'],
    ['ADA MARIA VIOLA;', 'nuovo'],
    ['ADA VIOLANTE;', 'nuovo'],
    ['TURCHESE SERVIZI SRL;', 'nuovo'],
    ['TURCHESE SERVIZI SPA;', 'nuovo'],
    ['TURCHESE IMPIANTI SRL;', 'nuovo'],
    ['SERVIZI TURCHESE SRL;', 'nuovo', /^nome con le stesse parole .*creata alla riga 11:/],
    ['IMPIANTI TURCHESE SRL;IT001E13131313', 'nuovo']
  ];
  const invText = ['Nominativo;POD/PDR', ...inv.map((x) => x[0])].join('\r\n');
  const invs = await importText(invText, true);
  const invi = await importText(invText);
  check(JSON.stringify(invs) === JSON.stringify(invi), 'nomi invertiti: stesso esito in simulazione e importazione', JSON.stringify([invs, invi]));
  check(inv.every((x, i) => invi.outcomes[i].action === x[1]) && invi.newClients === 12 && invi.existingClients === 1 && invi.skipped === 0, 'nomi invertiti: schede create e riusate come senza avviso', JSON.stringify(invi));
  const invw = invi.outcomes.map((x) => x.warnings || []);
  check(inv.every((x, i) => !x[2] || (invw[i].length === 1 && x[2].test(invw[i][0]))), 'nomi invertiti: avviso con schede salvate e tra righe del file', JSON.stringify(invw));
  check(inv.every((x, i) => x[2] || !invw[i].length), 'nomi solo simili, di persone e aziende: nessun avviso', JSON.stringify(invw));
  check(/riconosciuto dal nome/.test(invi.outcomes[1].detail), 'nome scritto uguale: vale la scheda salvata, non quella invertita', invi.outcomes[1].detail);
  const gialli = (await A.call('GET', '/api/clients')).body.clients.filter((x) => /GIALLI/.test(x.displayName));
  check(gialli.length === 2 && gialli.some((x) => x.id === saved.id && x.displayName === 'GIALLI PIERO') && gialli.some((x) => x.displayName === 'PIERO GIALLI'), 'nomi invertiti: due schede separate, quella salvata non cambia', JSON.stringify(gialli.map((x) => x.displayName)));

  // File Excel con più fogli: scelta del foglio, predefinito il primo con dati (#73)
  const book = async (sheets) => {
    const w = new ExcelJS.Workbook();
    for (const [name, rows] of sheets) w.addWorksheet(name).addRows(rows);
    return w.xlsx.writeBuffer();
  };
  const many = await book([['Copertina', [['Elenco inventato']]], ['Luce', [['Cliente', 'POD'], ['FOGLIO UNO', 'IT001E13131313']]], ['Gas & più', [['Note', 'PDR', 'Ragione sociale'], ['x', '00881111111119', 'FOGLIO DUE'], ['y', '', 'FOGLIO TRE']]]]);
  const sheetCall = async (data, sheet, extra, name = 'fogli.xlsx') => {
    const fd = new FormData();
    fd.append('file', new Blob([data]), name);
    if (sheet) fd.append('sheet', sheet);
    for (const [k, v] of Object.entries(extra || {})) fd.append(k, v);
    return A.call('POST', `/api/io/import/table${extra ? '' : '/columns'}`, fd);
  };
  const s1 = (await sheetCall(many)).body;
  check(s1.sheet === 'Luce' && s1.sheets.join() === 'Luce,Gas & più' && s1.mapping.displayName === 0, 'più fogli: predefinito il primo con dati, elenco dei fogli con dati', JSON.stringify([s1.sheet, s1.sheets]));
  const s2 = (await sheetCall(many, 'Gas & più')).body;
  check(s2.sheet === 'Gas & più' && s2.rows === 2 && s2.mapping.displayName === 2 && s2.mapping.spCode === 1, 'altro foglio: colonne abbinate di nuovo', JSON.stringify([s2.sheet, s2.rows, s2.mapping]));
  const names = (r) => r.body.outcomes.map((x) => x.name).join();
  check(names(await sheetCall(many, '', { mapping: JSON.stringify(s1.mapping), dryRun: 'true' })) === 'FOGLIO UNO', 'senza foglio indicato si importa quello predefinito');
  check(names(await sheetCall(many, 'Gas & più', { mapping: JSON.stringify(s2.mapping), dryRun: 'false' })) === 'FOGLIO DUE,FOGLIO TRE', 'importato il foglio scelto');
  for (const extra of [undefined, { mapping: JSON.stringify(s1.mapping) }]) {
    const no = await sheetCall(many, 'Inesistente', extra);
    check(no.status === 400 && no.body.error === 'Il file non contiene il foglio «Inesistente»', `foglio inesistente: errore chiaro (${extra ? 'importazione' : 'colonne'})`, JSON.stringify(no.body));
  }
  check((await sheetCall(many, 'Copertina')).status === 400, 'foglio senza righe di dati: errore');
  check(cx.sheet === 'Clienti' && cx.sheets.length === 1 && cols.body.sheet === 'CSV' && cols.body.sheets.length === 0, 'un solo foglio o CSV: nessuna scelta', JSON.stringify([cx.sheets, cols.body.sheets]));

  const long = new FormData();
  long.append('file', new Blob([['Nominativo', ...Array.from({ length: 5001 }, (_, i) => `Cliente ${i}`)].join('\n')]), 'lungo.csv');
  const lr = await A.call('POST', '/api/io/import/table/columns', long);
  check(lr.status === 400 && String(lr.body.error).startsWith('Il file ha 5001 '), 'oltre 5000 righe: errore chiaro, niente righe perse in silenzio', lr.body.error);
  check(!('sheets' in lr.body), 'CSV oltre 5000 righe: nessun foglio da scegliere', JSON.stringify(lr.body));

  // Foglio predefinito che non si legge: motivo ed elenco dei fogli, un altro si importa (#85)
  const tooLong = await book([['Archivio', [['Cliente'], ...Array.from({ length: 5001 }, (_, i) => [`Cliente ${i}`])]], ['Pochi', [['Note', 'Cliente'], ['x', 'FOGLIO SCELTO']]]]);
  for (const extra of [undefined, { mapping: '{"displayName":0}', dryRun: 'false' }]) {
    const r = await sheetCall(tooLong, '', extra);
    check(r.status === 400 && String(r.body.error).startsWith('Il foglio ha 5001 ') && r.body.sheet === 'Archivio' && r.body.sheets?.join() === 'Archivio,Pochi', `primo foglio oltre 5000 righe: motivo ed elenco dei fogli (${extra ? 'importazione' : 'colonne'})`, JSON.stringify(r.body));
  }
  const few = (await sheetCall(tooLong, 'Pochi')).body;
  check(few.sheet === 'Pochi' && few.mapping?.displayName === 1 && names(await sheetCall(tooLong, 'Pochi', { mapping: JSON.stringify(few.mapping), dryRun: 'false' })) === 'FOGLIO SCELTO', 'primo foglio oltre 5000 righe: un altro foglio si importa', JSON.stringify([few.sheet, few.mapping]));
  const blank = (await sheetCall(await book([['Vuoto', [['Cliente'], [' '], [' ']]], ['Pieno', [['Cliente'], ['FOGLIO PIENO']]]]))).body;
  check(String(blank.error).startsWith('Il foglio non contiene righe di dati') && blank.sheets?.join() === 'Vuoto,Pieno', 'primo foglio con sole celle vuote: motivo ed elenco dei fogli', JSON.stringify(blank));
  const broken = await sheetCall(Buffer.from('non è un file Excel'));
  check(broken.status === 400 && /non leggibile/.test(broken.body.error) && !('sheets' in broken.body), 'file che non si apre: solo l\'errore', JSON.stringify(broken.body));

  // Esportazione CSV: importi con la virgola, formule rese innocue
  await A.call('POST', '/api/contracts', { clientId: bianchi.id, supplierId: (await A.call('GET', '/api/suppliers')).body.suppliers[0].id, commodity: 'LUCE', commissionPaid: 12.5, notes: '=1+1' });
  const csvOut = String((await A.call('GET', '/api/io/export/csv')).body);
  check(csvOut.includes('"12,5"') && csvOut.includes('"\'=1+1"'), 'CSV: 12,5 con la virgola e testo «=1+1» non eseguibile');

  // Tipo di contatto ed esecuzione anticipata della pratica in fondo a CSV e fogli Excel
  const termsOf = async (x) => A.call('POST', '/api/contracts', { clientId: bianchi.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', ...x });
  await termsOf({ notes: 'CONTATTO-SI', contactType: 'VISITA_NON_RICHIESTA', earlyExecution: true, summarySheetDate: '2026-03-02', contractCopyDate: '2026-03-04' });
  await termsOf({ notes: 'CONTATTO-NO', contactType: 'UFFICIO', earlyExecution: false, expiryDate: '2027-05-01' });
  const withTerms = String((await A.call('GET', '/api/io/export/csv')).body).replace('\uFEFF', '').split('\r\n');
  const tail = (note) => withTerms.find((l) => l.includes(note))?.split(';').slice(-4).join(';');
  check(withTerms[0].endsWith('"Note";"Tipo_Contatto";"Esecuzione_Anticipata";"Scheda_Sintetica_Consegnata";"Copia_Contratto_Consegnata"') && tail('CONTATTO-SI') === '"Visita non chiesta dal cliente";"Sì";"2026-03-02";"2026-03-04"' && tail('CONTATTO-NO') === '"In ufficio o negozio";"No";"";""', 'CSV: tipo di contatto, esecuzione anticipata e date di consegna in fondo', `${withTerms[0]} | ${tail('CONTATTO-SI')} | ${tail('CONTATTO-NO')}`);
  const bookOut = (await A.call('GET', '/api/io/export/xlsx')).body;
  const ends = [];
  for (const name of ['Scadenze Datate', 'Da Attivazione & Lavorazione']) ends.push((await sheetCall(bookOut, name)).body.headers?.slice(-4).join('|'));
  check(ends.every((x) => x === 'Tipo di contatto|Esecuzione anticipata|Scheda sintetica consegnata il|Copia del contratto consegnata il'), 'Excel: le stesse colonne in fondo ai due fogli delle pratiche', ends.join(' / '));

  // Tipo prezzo: ibrido e fisso/variabile diventano MISTA, un valore sconosciuto non si indovina (#74)
  const kinds = [['HYBRID', 'MISTA'], ['ibrido', 'MISTA'], ['FIX / VAR', 'MISTA'], ['VAR', 'VAR'], ['STG', 'STG'], ['', 'FIX'], ['A sorpresa', 'FIX']];
  const kindCsv = ['Nominativo;P.IVA;Fornitore;Tipo prezzo;Codice contratto', ...kinds.map(([v], i) => `PREZZI SRL;00743110157;ALFA ENERGIA;${v};TP-${i}`)].join('\r\n');
  const kindSim = await importText(kindCsv, true);
  const kindImp = await importText(kindCsv);
  check(kindImp.contracts === kinds.length && JSON.stringify(kindSim) === JSON.stringify(kindImp), 'tipo prezzo: stesso esito in simulazione e importazione', JSON.stringify(kindImp));
  const kindContracts = async (who = A) => (await who.call('GET', '/api/contracts')).body.contracts.filter((x) => (x.crmContractCode || '').startsWith('TP-')).sort((a, b) => a.crmContractCode.localeCompare(b.crmContractCode));
  const kc = await kindContracts();
  check(kc.map((x) => x.priceType).join() === kinds.map(([, p]) => p).join(), 'tipo prezzo importato', kc.map((x) => x.priceType).join());
  const kindNotes = 'Tipo prezzo non valido nel file: A sorpresa';
  check(kindImp.outcomes.filter((x) => /Tipo prezzo non valido/.test(x.detail)).length === 1 && kindImp.outcomes[6].detail.includes(kindNotes), 'tipo prezzo sconosciuto detto nell\'esito', kindImp.outcomes[6].detail);
  const kindClient = (await A.call('GET', `/api/clients/${kc[0].clientId}`)).body;
  check(kindClient.contracts.filter((x) => x.notes).length === 1 && kindClient.contracts.find((x) => x.crmContractCode === 'TP-6').notes === kindNotes.toUpperCase(), 'tipo prezzo sconosciuto tenuto nelle note della pratica');
  check((await A.call('GET', '/api/contracts?priceType=MISTA')).body.contracts.filter((x) => (x.crmContractCode || '').startsWith('TP-')).length === 3, 'filtro MISTA: trova le pratiche ibride');
  // Esportata e reimportata nel portafoglio dell'agente: stessi tipi prezzo
  const exported = String((await A.call('GET', '/api/io/export/csv')).body);
  await importText(exported, false, { agentId: String(gid) });
  const kg = await kindContracts(G);
  check(kg.map((x) => x.priceType).join() === kinds.map(([, p]) => p).join(), 'esportazione reimportata: tipi prezzo uguali', kg.map((x) => x.priceType).join());
  // Anche dal foglio Excel delle pratiche senza scadenza (#84)
  const undated = [['FIX', 'DA-0'], ['VAR', 'DA-1'], ['MISTA', 'DA-2']];
  await importText(['Nominativo;Fornitore;Tipo prezzo;Codice contratto', ...undated.map(([p, code]) => `SENZA SCADENZA SRL;ALFA ENERGIA;${p};${code}`)].join('\r\n'));
  const xlsxOut = (await A.call('GET', '/api/io/export/xlsx')).body;
  const undatedSheet = 'Da Attivazione & Lavorazione';
  const uc = (await sheetCall(xlsxOut, undatedSheet)).body;
  check(uc.headers?.[uc.mapping?.ctPriceType] === 'Tipo', 'foglio senza scadenza: colonna del tipo prezzo abbinata', JSON.stringify([uc.headers, uc.mapping]));
  await sheetCall(xlsxOut, undatedSheet, { mapping: JSON.stringify(uc.mapping), dryRun: 'false', agentId: String(gid) });
  const ug = (await G.call('GET', '/api/contracts')).body.contracts.filter((x) => (x.crmContractCode || '').startsWith('DA-')).map((x) => `${x.priceType} ${x.crmContractCode}`).sort();
  check(ug.join() === undated.map((x) => x.join(' ')).sort().join(), 'foglio senza scadenza reimportato: FIX, VAR e MISTA uguali', ug.join());
  // Le stesse regole quando la pratica si salva dall'app o da un altro programma
  const kNew = await A.call('POST', '/api/contracts', { clientId: bianchi.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', priceType: 'HYBRID' });
  check(kNew.status === 201 && kNew.body.contract.priceType === 'MISTA', 'pratica salvata: HYBRID diventa MISTA', JSON.stringify(kNew.body));
  const kPut = (priceType) => A.call('PUT', `/api/contracts/${kNew.body.contract?.id}`, { priceType });
  check((await kPut('VAR')).body.contract?.priceType === 'VAR' && (await kPut('FIX/VAR')).body.contract?.priceType === 'MISTA', 'pratica modificata: FIX/VAR diventa MISTA');
  check((await kPut('A sorpresa')).status === 400 && (await A.call('POST', '/api/contracts', { clientId: bianchi.id, supplierName: 'ALFA ENERGIA', priceType: 'A sorpresa' })).status === 400, 'tipo prezzo sconosciuto: errore chiaro, niente salvato');

  // Modello Excel scaricabile a 3 fogli: compilando «Dati» si importa senza abbinamento manuale
  const tplRes = await fetch(`${srv.base}/api/io/import/template`, { headers: { Cookie: A.cookie, 'User-Agent': 'ImportTest/1.0' } });
  check(tplRes.status === 200 && /modello_import_clienti\.xlsx/.test(tplRes.headers.get('content-disposition') || ''), 'modello Excel scaricabile', tplRes.status);
  const tplBuf = Buffer.from(await tplRes.arrayBuffer());
  const tplWb = new ExcelJS.Workbook();
  await tplWb.xlsx.load(tplBuf);
  check(tplWb.worksheets.map((w) => w.name).join(',') === 'Dati,Istruzioni,Esempi', 'modello: 3 fogli Dati, Istruzioni, Esempi', tplWb.worksheets.map((w) => w.name).join(','));
  const datiSheet = tplWb.getWorksheet('Dati');
  const datiHeaders = datiSheet.getRow(1).values.slice(1);
  const newRow = datiHeaders.map((h) => (
    h === 'Nome completo / Ragione sociale' ? 'VERDI CLARA PROVA' :
      h === 'Codice fiscale' ? 'VRDCLR90A41H501G' :
        h === 'Tipo cliente (privato/azienda)' ? 'privato' :
          h === 'Email' ? 'clara.verdi@example.com' :
            h === 'POD / PDR' ? 'IT001E99988877' :
              h === 'Luce o gas' ? 'luce' :
                h === 'Fornitore della pratica' ? 'ALFA ENERGIA' :
                  h === 'Tipo prezzo' ? 'FIX' :
                    h === 'Stato pratica' ? 'Attivo' :
                      h === 'Codice pratica / contratto' ? 'TPL-1' : ''
  ));
  datiSheet.addRow(newRow);
  const filledBuf = await tplWb.xlsx.writeBuffer();
  const tplColsFd = new FormData();
  tplColsFd.append('file', new Blob([filledBuf]), 'modello_compilato.xlsx');
  const tplCols = await A.call('POST', '/api/io/import/table/columns', tplColsFd);
  check(tplCols.status === 200 && tplCols.body.sheet === 'Dati' && tplCols.body.rows === 1, 'modello compilato: foglio Dati scelto in automatico', JSON.stringify({ s: tplCols.body.sheet, r: tplCols.body.rows }));
  check(Object.keys(tplCols.body.mapping || {}).length === tplCols.body.fields.length, 'modello compilato: tutte le colonne abbinate automaticamente');
  const tplImpFd = new FormData();
  tplImpFd.append('file', new Blob([filledBuf]), 'modello_compilato.xlsx');
  tplImpFd.append('mapping', JSON.stringify(tplCols.body.mapping));
  tplImpFd.append('dryRun', 'false');
  const tplImp = await A.call('POST', '/api/io/import/table', tplImpFd);
  check(tplImp.status === 200 && tplImp.body.newClients === 1 && tplImp.body.supplyPoints === 1 && tplImp.body.contracts === 1, 'modello compilato: cliente, fornitura e pratica importati', JSON.stringify({ ...tplImp.body, outcomes: undefined }));

  // Unione fornitori doppi
  const sups = (await A.call('GET', '/api/suppliers')).body.suppliers;
  const nuovo = sups.find((s) => s.name === 'Fornitore Nuovo Spa');
  const alfa = sups.find((s) => s.name === 'ALFA ENERGIA');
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
  check(bc.some((x) => x.supplierId === alfa.id && x.supplierName === 'ALFA ENERGIA'), 'pratica ora sul fornitore che resta');
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'IMPORT E2E: TUTTO OK' : 'IMPORT E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
