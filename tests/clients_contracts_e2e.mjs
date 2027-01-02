// Clienti e pratiche dopo le modifiche: nome in elenco, scadenze, date in cronologia, utenza e commodity.
// Cartella dati temporanea: nessun dato reale. Uso:  node tests/clients_contracts_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addPortalModule, adminSession, checker, fakeBillPdf, localDay, MODULES_ON, removeData, requireServer, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const DATA = tempDataDir('wattly_pratiche_');
const portalId = addPortalModule(DATA, { name: 'Portale Ricerche' });
const srv = startServer(DATA, 3416, MODULES_ON);
const c = checker();
const { check } = c;
// La mezzanotte può passare durante la prova: vale un giorno tra quello prima dell'azione e quello del controllo
const isToday = (day, since) => day >= since && day <= localDay();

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

  // Consenso marketing: data, origine e fornitore, controllati; togliendo il consenso restano scritti
  const maker = async (name) => (await A.call('POST', '/api/suppliers', { name })).body.supplier.id;
  const [given, kept2] = [await maker('Consenso Doppio'), await maker('Consenso Tenuto')];
  const consent = { consensoMarketing: true, consensoMarketingData: '15/03/2026', consensoMarketingOrigine: 'VOCE_REGISTRATA', consensoMarketingFornitoreId: String(given) };
  const consentOf = async (id) => {
    const x = (await A.call('GET', `/api/clients/${id}`)).body.client;
    return [x.consensoMarketing, x.consensoMarketingData, x.consensoMarketingOrigine, x.consensoMarketingFornitoreId].join();
  };
  const agreed = await newClient({ clientType: 'PRIVATE', cognome: 'ACCONSENTE', nome: 'ADA', ...consent });
  check((await consentOf(agreed.id)) === `true,2026-03-15,VOCE_REGISTRATA,${given}`, 'consenso: data, origine e fornitore salvati alla creazione', await consentOf(agreed.id));
  for (const [field, value] of [['consensoMarketingData', '31/02/2026'], ['consensoMarketingData', localDay(2)], ['consensoMarketingOrigine', 'SENTITO_DIRE'], ['consensoMarketingFornitoreId', 999999], ['consensoMarketingFornitoreId', 'abc']]) {
    const r = await A.call('PUT', `/api/clients/${agreed.id}`, { [field]: value });
    check(r.status === 400 && r.body.field === field, `consenso: ${field} «${value}» rifiutato`, `${r.status} ${JSON.stringify(r.body)}`);
  }
  await A.call('PUT', `/api/clients/${agreed.id}`, { consensoMarketing: false });
  check((await consentOf(agreed.id)) === `false,2026-03-15,VOCE_REGISTRATA,${given}`, 'consenso tolto: data, origine e fornitore restano', await consentOf(agreed.id));
  const blocked = await A.call('DELETE', `/api/suppliers/${given}`);
  const supplierRow = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === given);
  check(blocked.status === 409 && supplierRow.canDelete === false, 'fornitore di un consenso: non si elimina', `${blocked.status} ${supplierRow.canDelete}`);
  await A.call('POST', `/api/suppliers/${given}/merge-into/${kept2}`);
  check((await consentOf(agreed.id)).endsWith(`,${kept2}`), 'fornitori uniti: il consenso passa a quello che resta', await consentOf(agreed.id));
  const row = (await A.call('GET', '/api/clients?q=acconsente')).body.clients[0];
  check(row.contactClientType === 'PRIVATE' && row.contactConsent === 0, 'elenco clienti: tipo e consenso per l\'avviso', JSON.stringify([row.contactClientType, row.contactConsent]));
  await A.call('PUT', `/api/clients/${agreed.id}`, { consensoMarketingData: '', consensoMarketingOrigine: '', consensoMarketingFornitoreId: null });
  check((await consentOf(agreed.id)) === 'false,,,' && (await A.call('DELETE', `/api/suppliers/${kept2}`)).status === 200, 'consenso svuotato: campi vuoti e fornitore eliminabile', await consentOf(agreed.id));
  await A.call('DELETE', `/api/clients/${agreed.id}`);

  const sp = async (commodity, code) => (await A.call('POST', '/api/supply-points', { clientId: p.id, commodity, code })).body.supplyPoint.id;
  const pod = await sp('LUCE', 'IT001E12345678');
  const pdr = await sp('GAS', '00881234567890');
  // Modifica di un'utenza: cambiano solo i campi mandati, con gli stessi controlli dell'inserimento
  const editSp = (id, x) => A.call('PUT', `/api/supply-points/${id}`, x);
  let u = (await editSp(pod, { via: ' VIA PO ', civico: '3', cap: '46100', comune: 'MANTOVA', provincia: 'mn', indirizzoUgualePrincipale: false, potenzaImpegnataKw: '4.5', consumoAnnuo: '3200', notes: 'x' })).body.supplyPoint;
  check(u.via === 'VIA PO' && u.provincia === 'MN' && u.potenzaImpegnataKw === 4.5 && u.consumoAnnuo === 3200 && !u.indirizzoUgualePrincipale, 'utenza modificata: indirizzo, potenza e consumo', JSON.stringify(u));
  u = (await editSp(pod, { consumoAnnuo: '', code: 'IT001E87654321' })).body.supplyPoint;
  check(u.consumoAnnuo === null && u.code === 'IT001E87654321' && u.via === 'VIA PO' && u.notes === 'X', 'utenza modificata: gli altri campi restano', JSON.stringify(u));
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
  const goneCte = await contract({ commodity: 'LUCE', cteModulisticaId: 999999 });
  check(goneCte.status === 400 && goneCte.body.field === 'cteModulisticaId', 'pratica con una CTE tolta nel frattempo: lo dice', JSON.stringify(goneCte.body));
  let k = (await contract({ supplyPointId: pod, commodity: 'LUCE', activationDate: '2026-01-31', durationMonths: 1 })).body.contract;
  check(k.expiryDate === '2026-02-28', 'scadenza a fine mese', k.expiryDate);
  check((await A.call('PUT', `/api/contracts/${k.id}`, { cteModulisticaId: 999999 })).status === 400, 'modifica con una CTE tolta nel frattempo: rifiutata');
  // Data firma lasciata vuota nel modulo: resta vuota, si vede in Da completare, elenco ed export la accettano
  let since = localDay();
  const unsigned = (await contract({ supplyPointId: pod, commodity: 'LUCE', offerName: 'Senza firma', signDate: '' })).body.contract;
  check(unsigned.signDate === null, 'data firma vuota: resta vuota', unsigned.signDate);
  check(isToday((await contract({ commodity: 'LUCE' })).body.contract.signDate, since), 'data firma non mandata: oggi');
  const noSign = (await A.call('GET', `/api/issues?clientId=${p.id}`)).body.issues.find((x) => x.code === 'dataFirma');
  check(noSign?.refs.length === 1 && noSign.refs[0] === unsigned.id, 'data firma vuota: in Da completare', JSON.stringify(noSign));
  const card = (await A.call('GET', `/api/clients/${p.id}`)).body;
  check(isToday(card.timeline.find((x) => x.contractId === unsigned.id)?.eventDate, since), 'data firma vuota: in cronologia il giorno di inserimento');
  check((await A.call('GET', '/api/contracts')).body.contracts.find((x) => x.id === unsigned.id)?.signDate === null, 'data firma vuota: in elenco');
  check((await A.call('GET', '/api/io/export/csv')).status === 200 && (await A.call('GET', '/api/io/export/xlsx')).status === 200, 'data firma vuota: export');
  const put = async (x) => (await A.call('PUT', `/api/contracts/${k.id}`, x));
  // Tipo di contatto ed esecuzione anticipata: proposti dalla scheda cliente, poi sono della pratica
  const terms = (x) => `${x.contactType}|${x.earlyExecution}`;
  const newTerms = async (x = {}) => terms((await contract({ commodity: 'LUCE', ...x })).body.contract);
  const proposals = [await newTerms()];
  for (const x of [{ modalitaContatto: 'APPUNTAMENTO' }, { modalitaContatto: 'CONTATTO_CLIENTE' }, { modalitaContatto: 'PORTA_A_PORTA', rinunciaRipensamento: true }]) {
    await A.call('PUT', `/api/clients/${p.id}`, x);
    proposals.push(await newTerms());
  }
  check(proposals.join() === 'null|null,null|null,VISITA_RICHIESTA|null,VISITA_NON_RICHIESTA|true', 'tipo di contatto ed esecuzione anticipata proposti dalla scheda cliente', proposals.join());
  const written = [await newTerms({ contactType: 'UFFICIO', earlyExecution: false }), await newTerms({ contactType: null, earlyExecution: null }), await newTerms({ contactType: '', earlyExecution: '' })];
  check(written.join() === 'UFFICIO|false,null|null,null|null', 'scritti nella pratica nuova: valgono quelli, anche vuoti', written.join());
  const steps = [terms(k)];
  for (const x of [{ contactType: 'A_DISTANZA', earlyExecution: true }, { notes: 'altro' }, { earlyExecution: '0' }, { contactType: '', earlyExecution: null }]) steps.push(terms((await put(x)).body.contract));
  check(steps.join() === 'null|null,A_DISTANZA|true,A_DISTANZA|true,A_DISTANZA|false,null|null', 'modificati nella pratica: gli altri salvataggi non li toccano', steps.join());
  for (const [bad, field] of [[{ contactType: 'APPUNTAMENTO' }, 'contactType'], [{ earlyExecution: 'forse' }, 'earlyExecution']]) {
    const [r, n] = [await put(bad), await contract({ commodity: 'LUCE', ...bad })];
    check(r.status === 400 && r.body.field === field && n.status === 400 && n.body.field === field, `${field} non previsto: rifiutato`, `${r.status} ${n.status}`);
  }
  await put({ contactType: 'VISITA_RICHIESTA', earlyExecution: true });
  const listed = (await A.call('GET', '/api/contracts')).body.contracts.find((x) => x.id === k.id);
  check(listed.contactType === 'VISITA_RICHIESTA' && Boolean(listed.earlyExecution), 'tipo di contatto ed esecuzione anticipata nell\'elenco', terms(listed));
  const { client: unchanged } = (await A.call('GET', `/api/clients/${p.id}`)).body;
  check(unchanged.modalitaContatto === 'PORTA_A_PORTA' && unchanged.rinunciaRipensamento === true, 'la scheda cliente resta com\'era', unchanged.modalitaContatto);
  // Consegna della Scheda sintetica e della copia del contratto: date facoltative, e nulla diventa «da sistemare»
  const toFix = async () => JSON.stringify((await A.call('GET', `/api/issues?clientId=${p.id}`)).body.issues);
  const delivered = (x) => `${x.summarySheetDate}|${x.contractCopyDate}`;
  const dates = [delivered((await contract({ commodity: 'LUCE', summarySheetDate: '10/02/2026', contractCopyDate: '' })).body.contract)];
  for (const x of [{ summarySheetDate: '2026-02-10', contractCopyDate: '2026-02-12' }, { notes: 'consegne' }, { summarySheetDate: '' }]) dates.push(delivered((await put(x)).body.contract));
  check(dates.join() === '2026-02-10|null,2026-02-10|2026-02-12,2026-02-10|2026-02-12,null|2026-02-12', 'date di consegna: salvate, facoltative, gli altri salvataggi non le toccano', dates.join());
  check((await A.call('GET', '/api/contracts')).body.contracts.find((x) => x.id === k.id).contractCopyDate === '2026-02-12', 'date di consegna nell\'elenco');
  for (const field of ['summarySheetDate', 'contractCopyDate']) {
    const [r, n] = [await put({ [field]: '31/02/2026' }), await contract({ commodity: 'LUCE', [field]: 'domani' })];
    check(r.status === 400 && r.body.field === field && n.status === 400 && n.body.field === field, `${field} non valida: rifiutata`, `${r.status} ${n.status}`);
  }
  // La pratica creata qui sopra ha i suoi punti da sistemare come ogni altra: il confronto è sulle date e sull'allegato
  const issuesWithDates = await toFix();
  await put({ summarySheetDate: '', contractCopyDate: '' });
  const sheet = new FormData();
  for (const [name, value] of [['clientId', String(p.id)], ['contractId', String(k.id)], ['category', 'SCHEDA_SINTETICA']]) sheet.append(name, value);
  sheet.append('files', new Blob(['%PDF-1.4 prova'], { type: 'application/pdf' }), 'sintetica.pdf');
  check(await toFix() === issuesWithDates, 'date di consegna: nessun punto da sistemare in più o in meno');
  const file = (await A.call('POST', '/api/media/upload', sheet)).body.files?.[0];
  check(file?.category === 'SCHEDA_SINTETICA' && file.contractId === k.id, 'Scheda sintetica allegata alla pratica', JSON.stringify(file));
  check(await toFix() === issuesWithDates, 'Scheda sintetica allegata: non vale come contratto firmato');
  const zip = (await A.call('GET', `/api/media/client/${p.id}/bundle.zip`)).body;
  check(zip.includes('SCHEDA_SINTETICA_sintetica.pdf'), 'Scheda sintetica nel fascicolo ZIP');
  // La modifica rapida rimanda anche la scadenza di prima
  k = (await put({ activationDate: '2026-03-01', durationMonths: 12, expiryDate: k.expiryDate })).body.contract;
  check(k.expiryDate === '2027-02-28', 'attivazione e durata corrette: la scadenza calcolata le segue', k.expiryDate);
  k = (await put({ expiryDate: '2027-06-30' })).body.contract;
  k = (await put({ durationMonths: 24, expiryDate: k.expiryDate })).body.contract;
  check(k.expiryDate === '2027-06-30', 'scadenza scritta a mano: resta', k.expiryDate);
  check((await put({ commodity: 'GAS' })).status === 400, 'cambio di commodity con l\'utenza sbagliata: rifiutato');
  since = localDay();
  await put({ status: 'KO', activationDate: k.activationDate });
  const timeline = (await A.call('GET', `/api/clients/${p.id}`)).body.timeline;
  check(isToday(timeline.find((t) => t.eventType === 'KO')?.eventDate, since), 'il KO in cronologia è di oggi, non della vecchia attivazione', timeline.find((t) => t.eventType === 'KO')?.eventDate);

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

  {
    // Sostituzione chiesta senza file: rifiutata, il documento di prima resta
    const listedMedia = async (id) => (await A.call('GET', `/api/clients/${id}`)).body.media;
    const before = (await listedMedia(q.id))[0];
    const empty = new FormData();
    empty.append('clientId', String(q.id));
    empty.append('replaceMediaId', String(before.id));
    const none = await A.call('POST', '/api/media/upload', empty);
    check(none.status === 400 && (await listedMedia(q.id)).some((m) => m.id === before.id), 'sostituzione senza file: rifiutata, il documento resta', `${none.status} ${JSON.stringify(none.body)}`);
    // Tipo di documento fuori elenco: rifiutato anche da unione, modifiche e firma, senza file in più sul disco
    const onDisk = () => fs.readdirSync(path.join(DATA, 'uploads', String(q.id))).length;
    const files = onDisk();
    const png = new FormData();
    png.append('clientId', String(q.id));
    png.append('files', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'foto.png');
    const image = (await A.call('POST', '/api/media/upload', png)).body.files[0];
    const merge = (extra) => A.call('POST', `/api/media/client/${q.id}/merge`, { items: [{ mediaId: image.id }], ...extra });
    const wrong = [await merge({ category: 'INVENTATA' }), await merge({ contractId: 999999 }), await A.call('POST', `/api/media/${image.id}/mark-signed`, { category: 'INVENTATA' }), await A.call('POST', `/api/media/${before.id}/save-edits`, { mode: 'copy', category: 'INVENTATA' })].map((r) => r.status);
    check(wrong.join() === '400,400,400,400' && onDisk() === files + 1, 'tipo o pratica sbagliati: rifiutati, nessun file senza riga', `${wrong} ${onDisk() - files}`);
    const joined = await merge({});
    check(joined.status === 201 && joined.body.file.category === 'ALTRO', 'unione senza tipo: salvata come Altro', JSON.stringify(joined.body).slice(0, 160));
    const upper = new FormData();
    upper.append('clientId', String(q.id));
    upper.append('category', 'ALTRO');
    upper.append('files', new Blob(['%PDF-1.4 prova'], { type: 'application/pdf' }), 'Modulo.PDF');
    const toSign = (await A.call('POST', '/api/media/upload', upper)).body.files[0];
    const signed = (await A.call('POST', `/api/media/${toSign.id}/mark-signed`, { category: 'CTE_FIRMATA' })).body;
    check(signed.file?.originalName === 'Modulo_firmata.pdf', 'copia firmata di un .PDF maiuscolo: il nome resta pulito', JSON.stringify(signed).slice(0, 200));
    for (const m of [toSign, signed.file]) if (m) await A.call('DELETE', `/api/media/${m.id}`);
    {
      // Database che rifiuta la riga: il file appena scritto non resta sul disco
      const pdfForm = new FormData();
      pdfForm.append('clientId', String(q.id));
      pdfForm.append('category', 'ALTRO');
      const { PDFDocument } = requireServer('pdf-lib');
      const blank = await PDFDocument.create();
      blank.addPage([300, 300]);
      pdfForm.append('files', new Blob([await blank.save()], { type: 'application/pdf' }), 'modulo.pdf');
      const doc = (await A.call('POST', '/api/media/upload', pdfForm)).body.files[0];
      const there = onDisk();
      const file = new DatabaseSync(path.join(DATA, 'wattly.db'));
      file.exec("PRAGMA busy_timeout = 5000; CREATE TRIGGER prova_i BEFORE INSERT ON media_files BEGIN SELECT RAISE(ABORT, 'prova'); END; CREATE TRIGGER prova_u BEFORE UPDATE ON media_files BEGIN SELECT RAISE(ABORT, 'prova'); END;");
      const replace = new FormData();
      replace.append('file', new Blob([await blank.save()], { type: 'application/pdf' }), 'firmato.pdf');
      const failed = [
        await A.call('POST', `/api/media/${doc.id}/save-edits`, { mode: 'copy' }), await A.call('POST', `/api/media/${doc.id}/save-edits`, { mode: 'overwrite' }),
        await A.call('POST', `/api/media/client/${q.id}/merge`, { items: [{ mediaId: doc.id }] }), await A.call('POST', `/api/media/${doc.id}/mark-signed`, { category: 'CTE_FIRMATA' }),
        await A.call('POST', `/api/media/${doc.id}/replace-signed`, replace)
      ].map((r) => r.status);
      file.exec('DROP TRIGGER prova_i; DROP TRIGGER prova_u;');
      file.close();
      check(failed.join() === '500,500,500,500,500' && onDisk() === there, 'riga rifiutata dal database: nessun file senza riga', `${failed} ${onDisk() - there}`);
      check((await A.call('GET', `/api/media/${doc.id}/view`)).status === 200, '  e il documento di prima si apre ancora');
      await A.call('DELETE', `/api/media/${doc.id}`);
    }
    await A.call('DELETE', `/api/media/${image.id}`);
    await A.call('DELETE', `/api/media/${joined.body.file?.id}`);
  }
  const uploads = path.join(DATA, 'uploads');
  check((await A.call('DELETE', `/api/clients/${b.id}`)).status === 200, 'cliente eliminato');
  check(!fs.existsSync(path.join(uploads, gone)) && fs.existsSync(path.join(uploads, '_eliminati', gone)), 'cliente eliminato: allegato messo da parte', gone);
  check(fs.existsSync(path.join(uploads, kept)), 'gli allegati degli altri clienti restano');

  // Allegato eliminato dalla scheda: solo da chi vede il cliente, esce dall'elenco e il file si mette da parte
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'estraneo', fullName: 'AGENTE ESTRANEO', password: 'Provvisoria1' });
  const outsider = session(srv.base, 'ClientsTest/1.0');
  await outsider.login('estraneo', 'Provvisoria1', 'AgenteProva2027');
  const mediaOf = async () => (await A.call('GET', `/api/clients/${q.id}`)).body.media;
  const doc = (await mediaOf()).find((m) => m.storedPath === kept);
  check((await outsider.call('DELETE', `/api/media/${doc.id}`)).status === 403 && fs.existsSync(path.join(uploads, kept)), 'allegato di un cliente altrui: eliminazione negata');
  check((await A.call('DELETE', `/api/media/${doc.id}`)).status === 200 && !(await mediaOf()).some((m) => m.id === doc.id), 'allegato eliminato: esce dalla scheda');
  check(!fs.existsSync(path.join(uploads, kept)) && fs.existsSync(path.join(uploads, '_eliminati', kept)), 'allegato eliminato: file messo da parte', kept);
  check((await A.call('DELETE', `/api/media/${doc.id}`)).status === 404, 'allegato già eliminato: 404');

  // Oggi: documenti in ordine di scadenza, non di telefono, e lo stesso giorno di Riepilogo
  for (const [cognome, cellulare, days] of [['Tardi', '3310000000', 20], ['Presto', '3990000000', 2]]) await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'Documento', cellulare, docScadenza: localDay(days) });
  const docs = (await A.call('GET', '/api/dashboard/today')).body.docs.map((d) => d.scadenza);
  check(docs.length >= 2 && docs.every((d, i) => i === 0 || docs[i - 1] <= d), 'documenti d\'identità in ordine di scadenza', docs.join(' '));

  // Oggi: le scadute si contano tutte, anche oltre le 60 in elenco
  // Un POD per pratica: sulla stessa fornitura l'ultima rinnoverebbe le altre
  for (let i = 0; i < 65; i++) await contract({ supplyPointId: await sp('LUCE', `IT001E700000${String(i).padStart(2, '0')}`), commodity: 'LUCE', status: 'ATTIVO', activationDate: '2025-01-01', durationMonths: 12 });
  const t = (await A.call('GET', '/api/dashboard/today')).body;
  check(t.expiredCount === 65 && t.expiringCount >= 65, 'forniture scadute contate tutte', `${t.expiredCount}/${t.expiringCount}`);

  // CTE ritirate o scadute: fuori dai conteggi di Riepilogo e Fornitori, come in Documenti e CTE
  const made = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE CTE' })).body;
  const sup = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === (made.supplier?.id ?? made.id));
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const cte = db.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, expiry_date, synced_at, removed_at) VALUES ('Prova', ?, 'CTE', ?, 'CTE', ?, ?, ?)");
  cte.run(sup.slug, 'presente.pdf', localDay(5), localDay(), null);
  cte.run(sup.slug, 'scaduta.pdf', '2020-01-01', localDay(), null);
  cte.run(sup.slug, 'tolta.pdf', localDay(5), localDay(), localDay());
  db.close();
  const bySup = (await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.slug === sup.slug).cte;
  check(bySup.expiring === 1 && bySup.total === 1, 'CTE ritirate o scadute non contate', JSON.stringify(bySup));

  // Verifica Regole: data della bolletta allegata letta dal PDF; se è vecchia avvisa, non blocca
  const dbr = new DatabaseSync(path.join(DATA, 'wattly.db'));
  dbr.exec('PRAGMA busy_timeout = 5000;');
  const setRules = (x) => dbr.prepare('UPDATE suppliers SET rules_json = json_patch(rules_json, ?) WHERE id = ?').run(JSON.stringify(x), sup.id);
  setRules({ maxBillAgeMonths: 4 });
  const h = await newClient({ clientType: 'PRIVATE', cognome: 'VIOLA', nome: 'ADA' });
  const hSp = async (commodity, code) => (await A.call('POST', '/api/supply-points', { clientId: h.id, commodity, code })).body.supplyPoint.id;
  const [hPod, hPod2, hPdr] = [await hSp('LUCE', 'IT001E10101011'), await hSp('LUCE', 'IT001E10101012'), await hSp('GAS', '00881000000001')];
  const itDate = (months) => localDay(-Math.round(months * 30.4375)).split('-').reverse().join('/');
  const [issuedOld, issuedNew] = [itDate(8), itDate(1)];
  const addBill = async (supplyPointId, commodity, issued, name = 'bolletta.pdf') => {
    const fd = new FormData();
    fd.append('clientId', String(h.id));
    fd.append('category', `BOLLETTA_${commodity}`);
    if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
    fd.append('files', new Blob([name.endsWith('.pdf') ? await fakeBillPdf({ issued }) : 'x']), name);
    check((await A.call('POST', '/api/media/upload', fd)).status === 201, `bolletta allegata: ${commodity} ${issued || 'senza data'}`);
  };
  const verify = async (supplyPointId, commodity = 'LUCE') => {
    const r = (await A.call('POST', '/api/contracts/validate-rules', { clientId: h.id, supplierId: sup.id, supplyPointId, commodity })).body.report;
    return { doc: r.requiredDocuments.find((d) => d.label.startsWith('Bolletta recente')), old: r.warnings.find((w) => w.code === 'BILL_OLD'), blocked: r.blockers.some((x) => /olletta/.test(x.title)) };
  };
  const show = (v) => JSON.stringify(v);
  let v = await verify(hPod);
  check(!v.doc.present && !v.old && v.doc.note === 'Consigliata', 'nessuna bolletta: niente da controllare', show(v));
  await addBill(hPod, 'LUCE', issuedOld);
  v = await verify(hPod);
  check(v.old?.title.includes(issuedOld) && !v.blocked && !v.doc.present, 'bolletta vecchia: avviso con la data, nessun blocco', show(v));
  check(!(await verify(hPod2)).old, 'la bolletta di un\'altra utenza non conta');
  await addBill(hPod, 'LUCE', issuedNew);
  v = await verify(hPod);
  check(v.doc.present && !v.old && v.doc.note.includes(issuedNew), 'bolletta recente: conta la più recente, con la data', show(v));
  await addBill(hPdr, 'GAS', issuedOld);
  check((await verify(null, 'DUAL')).old?.title.includes(issuedOld), 'luce e gas insieme: conta la bolletta più vecchia');
  await addBill(hPdr, 'GAS', '', 'foto.jpg');
  v = await verify(hPdr, 'GAS');
  check(!v.old && v.doc.present && /non si è potuta leggere/.test(v.doc.note), 'foto accanto a una vecchia: si chiede di guardarla a mano', show(v));
  setRules({ maxBillAgeMonths: null });
  check(!(await verify(hPod)).doc.note.includes('emessa'), 'fornitore senza limite: data non cercata');
  dbr.close();

  // Affiliazioni: lo stesso fornitore con due agenzie e regole diverse. Vale il mandato della pratica; senza, l'unica affiliazione dell'agente o le regole generali
  const X = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE CONTESO' })).body.supplier;
  const agencyOf = async (name) => (await A.call('POST', '/api/mandates/agencies', { name, supplierIds: [X.id] })).body.agency;
  const [uno, due, tre] = [await agencyOf('AGENZIA UNO'), await agencyOf('AGENZIA DUE'), await agencyOf('AGENZIA TRE')];
  const agentOf = async (username, ...agencies) => {
    await A.call('POST', '/api/users', { profileUnlocked: true, username, fullName: `Agente ${username}`, password: 'Provvisoria1' });
    const s = session(srv.base, 'ClientsTest/1.0');
    await s.login(username, 'Provvisoria1', 'AgenteProva2027');
    const mandates = [];
    for (const g of agencies) mandates.push((await s.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: g.id })).body.mandate.id);
    return { s, mandates };
  };
  const [both, other] = [await agentOf('doppio', uno, due), await agentOf('singolo', tre)];
  const general = (rules) => A.call('PUT', `/api/suppliers/${X.id}`, { rules });
  const special = (g, rules, who = A) => who.call('PUT', `/api/suppliers/${X.id}/affiliations/${encodeURIComponent(g.id ? `a:${g.id}` : g)}`, { rules });
  await general({ maxAgeYears: 60 });
  const old = (await both.s.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'ANZIANI', nome: 'UGO', birthDate: `${new Date().getFullYear() - 70}-01-01` })).body.client;
  const verifyFor = async (x = {}, who = both.s, clientId = old.id) => (await who.call('POST', '/api/contracts/validate-rules', { clientId, supplierId: X.id, ...x }));
  const outcome = ({ body }) => [body.report.blockers.some((x) => /anni/.test(`${x.title} ${x.detail}`)), body.rulesOf.name, body.report.info.some((x) => x.code === 'REGOLE_GENERALI')].join();
  // Il fornitore chiede come è stato contattato il cliente: vale anche il tipo di contatto della pratica
  await general({ maxAgeYears: 60, requireContactModeDeclaration: true });
  const declared = async (x) => (await verifyFor(x)).body.report.requiredDocuments.find((d) => /modalità contatto/.test(d.label))?.present;
  check(await declared() === false && await declared({ contactType: 'UFFICIO' }) === true, 'verifica delle regole: tipo di contatto della pratica');
  await general({ maxAgeYears: 60 });
  let res = await verifyFor();
  check(outcome(res) === 'true,,false' && !res.body.rulesOf.differs, 'nessuna affiliazione diversa: regole generali senza avvisi', outcome(res));
  const plainStatus = res.body.report.status;
  check((await special(uno, { maxAgeYears: null, requireColorId: false })).body.differences.maxAgeYears === null, 'differenza: voce vuota dove la generale ha un valore');
  res = await verifyFor();
  check(outcome(res) === 'true,,true' && res.body.report.status === plainStatus, 'senza mandato con due affiliazioni: regole generali con un avviso che non cambia l\'esito', outcome(res));
  const outcomes = [];
  for (const mandateId of both.mandates) outcomes.push(outcome(await verifyFor({ mandateId })));
  check(outcomes.join(' ') === 'false,AGENZIA UNO,false true,AGENZIA DUE,false', 'pratiche con i due mandati: ognuna con le sue regole', outcomes.join(' '));
  check(outcome(await verifyFor({ affiliation: `a:${uno.id}` })) === 'false,AGENZIA UNO,false', 'affiliazione scelta senza mandato');
  // Chi verifica il cliente di un altro: conta l'agente del cliente, con o senza mandato
  const third = (await other.s.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'TERZO', nome: 'LEO', birthDate: `${new Date().getFullYear() - 70}-01-01` })).body.client;
  const byAdmin = [await verifyFor({}, A, third.id), await verifyFor({ mandateId: both.mandates[0] }, A), await verifyFor({}, A)].map(outcome).join(' ');
  check(byAdmin === 'true,AGENZIA TRE,false false,AGENZIA UNO,false true,,true', 'verifica fatta dall\'amministratore: valgono i mandati dell\'agente del cliente', byAdmin);
  // L'avviso sulle regole generali non cambia un esito a posto
  const fine = await verifyFor({ clientOverride: { birthDate: '1980-01-01', codiceFiscale: 'RSSMRA80A01F205X', iban: 'IT60X0542811101000000123456', cellulare: '3331234567', email: 'cliente@example.com', docScadenza: localDay(400) } });
  check(fine.body.report.status === 'OK' && outcome(fine) === 'false,,true', 'cliente a posto: con l\'avviso resta OK', JSON.stringify(fine.body.report).slice(0, 400));
  // Permessi: solo le proprie affiliazioni e i propri mandati
  const seenBy = async (who) => (await who.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === X.id).affiliations.map((a) => a.name).join();
  const seen = [await seenBy(both.s), await seenBy(other.s), await seenBy(outsider), await seenBy(A)];
  check(seen.join(' | ') === 'AGENZIA UNO,AGENZIA DUE | AGENZIA TRE |  | AGENZIA DUE,AGENZIA TRE,AGENZIA UNO,Fornitori diretti', 'un agente legge solo le proprie affiliazioni', seen.join(' | '));
  check((await verifyFor({ affiliation: `a:${tre.id}` })).status === 403 && (await verifyFor({ mandateId: other.mandates[0] })).status === 400
    && (await both.s.call('GET', `/api/suppliers/territorial-check?supplierSlug=${X.slug}&affiliation=a:${tre.id}`)).status === 403, 'affiliazione o mandato di un altro agente: rifiutati');
  check((await special(uno, {}, both.s)).status === 403, 'le differenze le scrive solo chi gestisce i fornitori');
  const wrong = await special(uno, { maxAgeYears: 999 });
  check(wrong.status === 400 && wrong.body.field === 'maxAgeYears' && (await special('a:x', {})).status === 400 && (await special({ id: 99999 }, {})).status === 404, 'differenza non valida: rifiutata', JSON.stringify(wrong.body));
  // Una correzione generale arriva a chi su quella voce non è diverso
  await special(due, { maxAgeYears: 60, minBirthYearResidential: 1930 });
  const stored = async (name) => JSON.stringify((await A.call('GET', '/api/suppliers')).body.suppliers.find((s) => s.id === X.id).affiliations.find((a) => a.name === name)?.differences);
  check(await stored('AGENZIA DUE') === '{"minBirthYearResidential":1930}', 'differenza uguale alla regola generale: non salvata', await stored('AGENZIA DUE'));
  await general({ maxAgeYears: 80 });
  check(outcome(await verifyFor({ mandateId: both.mandates[1] })) === 'false,AGENZIA DUE,false' && await stored('AGENZIA UNO') === '{"maxAgeYears":null}', 'regola generale corretta: arriva a chi non è diverso', await stored('AGENZIA UNO'));
  // Una voce fissata resta anche quando la regola generale la raggiunge, e quando poi cambia di nuovo
  await special(uno, { maxAgeYears: 75 });
  await general({ maxAgeYears: 75 });
  check(await stored('AGENZIA UNO') === '{"maxAgeYears":75}', 'regola generale diventata uguale: la voce resta fissata', await stored('AGENZIA UNO'));
  await special(uno, { maxAgeYears: 75 });
  await general({ maxAgeYears: 60 });
  check(outcome(await verifyFor({ mandateId: both.mandates[0] })) === 'false,AGENZIA UNO,false', 'regola generale cambiata ancora: per l\'affiliazione vale la sua');
  await general({ maxAgeYears: 80 });
  await special(uno, {});
  check(await stored('AGENZIA UNO') === '{}', 'ritorno alle regole generali');
  // Due persone salvano le stesse regole: la seconda, partita da quelle vecchie, è rifiutata e non cambia niente
  const readRules = async () => { const s = (await A.call('GET', '/api/suppliers')).body.suppliers.find((x) => x.id === X.id); return { rules: s.rules, general: s.rulesVersion, uno: s.affiliations.find((a) => a.name === 'AGENZIA UNO').rulesVersion, due: s.affiliations.find((a) => a.name === 'AGENZIA DUE').rulesVersion }; };
  const saveOf = (key) => (rules, rulesVersion) => A.call('PUT', `/api/suppliers/${X.id}${key}`, { rules, rulesVersion });
  const [saveGeneral, saveUno] = [saveOf(''), saveOf(`/affiliations/a:${uno.id}`)];
  const refused = (r) => r.status === 409 && r.body.code === 'REGOLE_CAMBIATE' && r.body.field === 'rulesVersion';
  let read = await readRules();
  const first = await saveUno({ maxAgeYears: 70 }, read.uno);
  const second = await saveUno({ maxAgeYears: 71 }, read.uno);
  check(first.status === 200 && refused(second) && await stored('AGENZIA UNO') === '{"maxAgeYears":70}', 'regole di un\'affiliazione, prima senza differenze: il secondo salvataggio è rifiutato', JSON.stringify([first.body, second.body]));
  check((await readRules()).due === read.due, 'le regole di un\'altra affiliazione non sono cambiate per questo');
  read = await readRules();
  await saveUno({}, read.uno);
  check(refused(await saveUno({ maxAgeYears: 72 }, read.uno)) && await stored('AGENZIA UNO') === '{}', 'differenze tolte intanto da un altro: rifiutato');
  read = await readRules();
  await saveGeneral({ maxAgeYears: 81 }, read.general);
  const late = await saveGeneral({ maxAgeYears: 82 }, read.general);
  check(refused(late) && (await readRules()).rules.maxAgeYears === 81, 'regole generali: il secondo salvataggio è rifiutato', JSON.stringify(late.body));
  check(refused(await saveUno({ maxAgeYears: 72 }, read.uno)), 'affiliazione scritta sulle regole generali di prima: rifiutata');
  read = await readRules();
  const together = await Promise.all([83, 84, 85].map((maxAgeYears) => saveGeneral({ maxAgeYears }, read.general)));
  check(together.filter((r) => r.status === 200).length === 1 && together.filter(refused).length === 2, 'tre salvataggi nello stesso momento: ne passa uno solo', together.map((r) => r.status).join());
  read = await readRules();
  await A.call('PUT', `/api/suppliers/${X.id}`, { name: 'Fornitore Rinominato' });
  check((await saveGeneral({ maxAgeYears: 80 }, read.general)).status === 200, 'nome cambiato intanto: le regole si salvano');
  await A.call('PUT', `/api/suppliers/${X.id}`, { name: X.name });
  check((await general({ maxAgeYears: 80 }))?.status !== 409 && (await special(uno, {})).status === 200, 'senza la versione letta si salva come prima');
  // Unione ed eliminazione non lasciano differenze sospese
  const Y = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE CONTESO BIS' })).body.supplier;
  await A.call('PUT', `/api/suppliers/${Y.id}/affiliations/a:${uno.id}`, { rules: { maxAgeYears: 65 } });
  await A.call('PUT', `/api/suppliers/${Y.id}/affiliations/diretti`, { rules: { maxAgeYears: 80 } });
  await A.call('POST', `/api/suppliers/${Y.id}/merge-into/${X.id}`);
  const dba = new DatabaseSync(path.join(DATA, 'wattly.db'), { readOnly: true });
  const saved = () => dba.prepare('SELECT agency_id AS g, supplier_id AS s, rules_json AS r FROM affiliation_supplier_rules ORDER BY agency_id').all().map((x) => `${x.g}/${x.s} ${x.r}`).join(' ');
  check(saved() === `${uno.id}/${X.id} {"maxAgeYears":65} ${due.id}/${X.id} {"minBirthYearResidential":1930}`, 'fornitori uniti: passano solo le differenze vere', saved());
  const Z = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE BREVE' })).body.supplier;
  const four = await agencyOf('Agenzia Breve');
  await A.call('PUT', `/api/suppliers/${Z.id}/affiliations/a:${uno.id}`, { rules: { maxAgeYears: 65 } });
  await special(four, { maxAgeYears: 65 });
  const removed = [await A.call('DELETE', `/api/suppliers/${Z.id}`), await A.call('DELETE', `/api/mandates/agencies/${four.id}`)];
  check(removed.every((x) => x.status === 200) && saved().split(' ').length === 4, 'fornitore e agenzia eliminati: le loro differenze non restano', saved());
  dba.close();

  // Oggi: in scadenza con il preavviso scelto (120 giorni su una base nuova) si contano le sole pratiche attive e scadute
  const board = async () => (await A.call('GET', '/api/dashboard/today')).body;
  const before = await board();
  for (const days of [10, 45, 75]) {
    for (const status of ['ATTIVO', 'SCADUTO', 'IN_LAVORAZIONE', 'FIRMATO']) {
      check((await contract({ commodity: 'LUCE', status, expiryDate: localDay(days) })).status === 201, `pratica ${status} in scadenza tra ${days} giorni`);
    }
  }
  const later = await board();
  check(later.horizonDays === 120 && later.expiringCount - before.expiringCount === 6, 'Oggi: in scadenza entro il preavviso, le sole attive e scadute', `${later.horizonDays} ${later.expiringCount - before.expiringCount}`);

  // Ricerche: % _ e \ scritti dall'utente valgono come sé stessi
  const dbs = new DatabaseSync(path.join(DATA, 'wattly.db'));
  dbs.exec('PRAGMA busy_timeout = 5000;');
  for (const [cognome, supplierName] of [['QZ%KW', 'DITTA%NORD'], ['QZAKW', 'DITTAXNORD'], ['QZ\\KW', 'DITTA_SUD']]) {
    const x = await newClient({ clientType: 'PRIVATE', cognome, nome: 'JOLLY' });
    check((await A.call('POST', '/api/contracts', { clientId: x.id, supplierName, commodity: 'LUCE' })).status === 201, `pratica di prova: ${supplierName}`);
  }
  const me = dbs.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  // Le righe si vedono solo con un portale configurato: abbinato a un'agenzia e con un account
  dbs.prepare("INSERT INTO agencies (name, portal_id, created_at, updated_at) VALUES ('Agenzia Ricerche', ?, 'x', 'x')").run(portalId);
  dbs.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, created_at, updated_at) VALUES (?, ?, 'ricerche', 'x', 'x', 'x')").run(me, portalId);
  for (const [i, name] of ['RIGA_UNO', 'RIGAXUNO'].entries()) {
    dbs.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, '2026-01-01', '2026-01-01')").run(portalId, me, `q${i}`, name);
  }
  for (const [i, state] of ['Pagato - stornato', 'Stornato', 'Pagato', 'KO'].entries()) {
    dbs.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, stato, provvigione, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, 5, '2026-01-01', '2026-01-01')").run(portalId, me, `s${i}`, state);
  }
  for (const name of ['sconto 5%.pdf', 'sconto 5 euro.pdf']) {
    dbs.prepare("INSERT INTO modulistica_items (supplier_label, folder_path, file_name, category, synced_at) VALUES ('Prova', 'CTE', ?, 'CTE', '2026-01-01')").run(name);
  }
  dbs.close();
  const found = async (url, q, list, name) => (await A.call('GET', `${url}${encodeURIComponent(q)}`)).body[list].map((x) => x[name]).sort().join();
  for (const [what, url, list, name, cases] of [
    ['clienti', '/api/clients?q=', 'clients', 'displayName', [['qz%kw', 'QZ%KW JOLLY'], ['qz_kw', ''], ['qz\\kw', 'QZ\\KW JOLLY'], ['qzakw', 'QZAKW JOLLY']]],
    ['pratiche', '/api/contracts?q=', 'contracts', 'supplierName', [['ditta%nord', 'DITTA%NORD'], ['ditta_nord', ''], ['ditta_sud', 'DITTA_SUD'], ['dittax', 'DITTAXNORD']]],
    ['pratiche per fornitore', '/api/contracts?supplier=', 'contracts', 'supplierName', [['ditta%nord', 'DITTA%NORD'], ['ditta_nord', ''], ['taxno', 'DITTAXNORD']]],
    ['pratiche del portale', '/api/portal/contracts?q=', 'rows', 'cliente', [['riga_uno', 'RIGA_UNO'], ['riga%uno', ''], ['rigax', 'RIGAXUNO']]],
    ['modulistica', '/api/modulistica?q=', 'items', 'fileName', [['5%.', 'sconto 5%.pdf'], ['sconto_5', ''], ['euro', 'sconto 5 euro.pdf']]]
  ]) {
    const got = [];
    for (const [q, expected] of cases) { const r = await found(url, q, list, name); if (r !== expected) got.push(`${q} → ${r}`); }
    check(got.length === 0, `ricerca ${what}: % _ e \\ come testo`, got.join('; '));
  }
  const reversed = (await A.call('GET', '/api/portal/contracts?group=storno')).body;
  check(reversed.counts.storno === 2 && reversed.rows.length === 2, 'righe del portale: gruppo Storni', JSON.stringify(reversed.counts));
  const logged = async (q) => (await A.call('GET', `/api/audit?q=${encodeURIComponent(q)}`)).body.rows.length;
  const [byPath, byJolly, byPercent] = [await logged('api/clients'), await logged('api_clients'), await logged('api%clients')];
  check(byPath > 0 && byJolly === 0 && byPercent === 0, 'ricerca nel registro: % e _ come testo', `${byPath} ${byJolly} ${byPercent}`);

  // Elenco Clienti: prossima scadenza esclude le forniture già rinnovate e le ripristina se il rinnovo va KO (#412)
  const rc = await newClient({ clientType: 'PRIVATE', cognome: 'RINNOVATO', nome: 'ELENCO' });
  const rPod = (await A.call('POST', '/api/supply-points', { clientId: rc.id, commodity: 'LUCE', code: 'IT001E99990001' })).body.supplyPoint.id;
  const oldExpiry = localDay(20);
  await A.call('POST', '/api/contracts', { clientId: rc.id, supplyPointId: rPod, supplierName: 'FORNITORE R1', commodity: 'LUCE', status: 'ATTIVO', signDate: localDay(-200), activationDate: localDay(-180), expiryDate: oldExpiry });
  const nextExpiryOf = async () => (await A.call('GET', '/api/clients?q=RINNOVATO')).body.clients.find((x) => x.id === rc.id)?.nextExpiryDate ?? null;
  check((await nextExpiryOf()) === oldExpiry, 'elenco clienti: mostra prossima scadenza attiva');
  const ren = (await A.call('POST', '/api/contracts', { clientId: rc.id, supplyPointId: rPod, supplierName: 'FORNITORE R2', commodity: 'LUCE', status: 'FIRMATO', signDate: localDay(-5) })).body.contract;
  check((await nextExpiryOf()) === null, 'elenco clienti: fornitura rinnovata esclusa da prossima scadenza', await nextExpiryOf());
  await A.call('PUT', `/api/contracts/${ren.id}`, { status: 'KO' });
  check((await nextExpiryOf()) === oldExpiry, 'elenco clienti: rinnovo KO ripristina prossima scadenza', await nextExpiryOf());

  // Scrittura dei campi sui testi inseriti a mano; i testi del portale non modificati restano intatti (#403)
  const tcClient = await newClient({ clientType: 'PRIVATE', cognome: 'Testo', nome: 'Manuale' });
  const odd = await A.call('POST', `/api/clients/${tcClient.id}/timeline`, { title: 'Tipo inventato', eventType: 'INVENTATO' });
  check(odd.status === 400 && odd.body.field === 'eventType', 'cronologia: tipo di evento fuori elenco rifiutato', JSON.stringify(odd.body));
  const ev1 = (await A.call('POST', `/api/clients/${tcClient.id}/timeline`, { title: 'Nota iniziale', description: 'Dettaglio nota', supplierName: 'Fornitore Note', offerCte: 'Offerta nota', documentRef: 'DocRef-1' })).body.event;
  check(ev1.title === 'NOTA INIZIALE' && ev1.description === 'DETTAGLIO NOTA' && ev1.supplierName === 'FORNITORE NOTE' && ev1.offerCte === 'OFFERTA NOTA' && ev1.documentRef === 'DocRef-1', 'scrittura maiuscolo: cronologia manuale', JSON.stringify(ev1));
  const ct1 = (await A.call('POST', `/api/clients/${tcClient.id}/contacts`, { title: 'Chiamato cliente', description: 'Richiamare domani', outcome: 'NON_RISPONDE' })).body;
  const ct1Row = (await A.call('GET', `/api/clients/${tcClient.id}`)).body.timeline.find((e) => e.id === ct1.eventId);
  check(ct1Row.title === 'CHIAMATO CLIENTE' && ct1Row.description === 'RICHIAMARE DOMANI' && ct1Row.outcome === 'NON_RISPONDE', 'scrittura maiuscolo: contatto manuale, esito invariato', JSON.stringify(ct1Row));
  const kManual = (await A.call('POST', '/api/contracts', { clientId: tcClient.id, supplierName: 'Fornitore M', commodity: 'LUCE', offerName: 'Offerta Casa', partnerOutcome: 'Esito positivo', koReason: 'Firma mancante', penaltiesNotes: 'Penale 50 euro' })).body.contract;
  check(kManual.offerName === 'OFFERTA CASA' && kManual.partnerOutcome === 'ESITO POSITIVO' && kManual.koReason === 'FIRMA MANCANTE' && kManual.penaltiesNotes === 'PENALE 50 EURO', 'scrittura maiuscolo: pratica manuale', JSON.stringify(kManual));
  // Testo del portale inserito via SQL: modificare notes non lo altera
  const dbp = new DatabaseSync(path.join(DATA, 'wattly.db'));
  dbp.exec('PRAGMA busy_timeout = 5000;');
  const nowIso = new Date().toISOString();
  const portalKId = Number(dbp.prepare("INSERT INTO contracts (client_id, assigned_agent_id, supplier_name, commodity, offer_name, partner_outcome, ko_reason, portal_ko_reason, created_at, updated_at) VALUES (?, 1, 'FORNITORE P', 'LUCE', 'Offerta Portale Mix', 'Esito Portale', 'Motivo Portale', 'Motivo Portale', ?, ?)").run(tcClient.id, nowIso, nowIso).lastInsertRowid);
  dbp.close();
  const portalAfterNote = (await A.call('PUT', `/api/contracts/${portalKId}`, { notes: 'appunto agente' })).body.contract;
  check(portalAfterNote.offerName === 'Offerta Portale Mix' && portalAfterNote.partnerOutcome === 'Esito Portale' && portalAfterNote.koReason === 'Motivo Portale' && portalAfterNote.notes === 'APPUNTO AGENTE', 'pratica portale: modifica notes non altera i testi del portale', JSON.stringify(portalAfterNote));
  // Cambio impostazione a MINUSCOLO
  await A.call('PUT', '/api/settings', { textCase: 'MINUSCOLO' });
  const ev2 = (await A.call('PUT', `/api/clients/${tcClient.id}/timeline/${ev1.id}`, { title: 'Nota Aggiornata', description: 'Nuova Descrizione' })).body.event;
  check(ev2.title === 'nota aggiornata' && ev2.description === 'nuova descrizione', 'scrittura minuscolo: modifica cronologia manuale', JSON.stringify(ev2));
  const kManual2 = (await A.call('PUT', `/api/contracts/${kManual.id}`, { offerName: 'Nuova Offerta', partnerOutcome: 'In Attesa', koReason: 'Dato Errato', penaltiesNotes: 'Nessuna Penale' })).body.contract;
  check(kManual2.offerName === 'nuova offerta' && kManual2.partnerOutcome === 'in attesa' && kManual2.koReason === 'dato errato' && kManual2.penaltiesNotes === 'nessuna penale', 'scrittura minuscolo: modifica pratica manuale', JSON.stringify(kManual2));
  // Ripristino MAIUSCOLO
  await A.call('PUT', '/api/settings', { textCase: 'MAIUSCOLO' });
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'CLIENTI E PRATICHE E2E: TUTTO OK' : 'CLIENTI E PRATICHE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
