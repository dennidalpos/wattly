// Dati inseriti a mano controllati al salvataggio (19/12/2026): codice fiscale, P.IVA, IBAN, POD/PDR.
// Formati, doppioni bloccati (con la scheda esistente proposta), riservatezza tra agenti, voltura su conferma,
// schede storiche ancora modificabili. Cartella dati temporanea: il database reale non viene toccato.
// Uso (da app/):  node tests/identity_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { adminSession, checker, localDay, removeData, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const { computeCF } = await import('../shared/src/validators.ts');
const chk = checker();

const DATA = tempDataDir('identity_e2e_');
const srv = startServer(DATA, 3412);
try {
  await srv.ready();
  const admin = await adminSession(srv.base, 'IdentityE2E/1.0');
  const cf1 = computeCF('Rossi', 'Mario', 'M', '1980-01-01', 'F205');
  const cf2 = computeCF('Verdi', 'Giuseppe', 'M', '1980-01-01', 'H501');
  const cf3 = computeCF('Bianchi', 'Anna', 'F', '1975-05-10', 'L736');

  // Agenti
  for (const u of ['agente1', 'agente2']) {
    const r = await admin.call('POST', '/api/users', { username: u, password: 'AgenteProva2027', fullName: `Agente ${u}`, profileUnlocked: true });
    chk.check(r.status === 201 || r.status === 200, `crea ${u}`, r.status);
  }
  const ag1 = session(srv.base, 'IdentityE2E/1.0'); await ag1.login('agente1', 'AgenteProva2027', 'AgenteProva2028');
  const ag2 = session(srv.base, 'IdentityE2E/1.0'); await ag2.login('agente2', 'AgenteProva2027', 'AgenteProva2028');

  // 1. Normalizzazione e creazione
  let r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'Mario', codiceFiscale: ` ${cf1.toLowerCase().slice(0, 8)} ${cf1.toLowerCase().slice(8)} `, email: ' Mario.Rossi@Example.COM ' });
  chk.check(r.status === 201 && r.body.client.codiceFiscale === cf1 && r.body.client.email === 'MARIO.ROSSI@EXAMPLE.COM', 'CF e email in forma standard', JSON.stringify(r.body?.client?.codiceFiscale));
  const c1 = r.body.client.id;

  // 2. Formati non validi
  r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Errato', nome: 'Cf', codiceFiscale: cf2.slice(0, 15) + (cf2[15] === 'A' ? 'B' : 'A') });
  chk.check(r.status === 400 && /Codice fiscale non valido/.test(r.body.error), 'CF con cifra di controllo errata rifiutato', r.status);
  r = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Ditta Prova', partitaIva: '12345678901' });
  chk.check(r.status === 400 && /Partita IVA non valida/.test(r.body.error), 'P.IVA errata rifiutata', r.status);
  r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Iban', nome: 'Errato', iban: 'IT60X0542811101000000123457' });
  chk.check(r.status === 400 && /IBAN non valido/.test(r.body.error), 'IBAN errato rifiutato', r.status);

  // 3. Doppione dello stesso agente: bloccato con la scheda esistente
  r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'M.', codiceFiscale: cf1 });
  chk.check(r.status === 409 && r.body.code === 'CLIENTE_ESISTENTE' && r.body.duplicateClientId === c1, 'CF già presente: scheda esistente proposta', JSON.stringify(r.body));

  // 4. Doppione di un altro agente: bloccato senza mostrare il nome
  r = await ag2.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'Mario', codiceFiscale: cf1 });
  chk.check(r.status === 409 && r.body.code === 'CLIENTE_ALTRO_AGENTE' && !r.body.duplicateClientId && !/Rossi/i.test(r.body.error), 'CF di un altro agente: bloccato, nome non mostrato', JSON.stringify(r.body));
  r = await admin.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'Mario', codiceFiscale: cf1 });
  chk.check(r.status === 409 && r.body.duplicateClientId === c1, 'amministratore: scheda esistente proposta', r.status);

  // 5. P.IVA: stessa ditta non due volte, anche se scritta con IT e spazi; CF numerico = P.IVA esistente
  r = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Alfa Srl', partitaIva: 'IT 12345678903' });
  chk.check(r.status === 201 && r.body.client.partitaIva === '12345678903', 'P.IVA senza IT e spazi', r.body?.client?.partitaIva);
  r = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Alfa S.r.l.', partitaIva: '12345678903' });
  chk.check(r.status === 409 && r.body.code === 'CLIENTE_ESISTENTE', 'P.IVA già presente bloccata', r.status);
  r = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Alfa bis', codiceFiscale: '12345678903' });
  chk.check(r.status === 409, 'CF numerico uguale a una P.IVA esistente bloccato', r.status);

  // 6. Modifica: cambiare il CF in uno già usato è bloccato; salvare la scheda senza cambiarlo no
  r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Verdi', nome: 'Giuseppe', codiceFiscale: cf2 });
  const c2 = r.body.client.id;
  r = await ag1.call('PUT', `/api/clients/${c2}`, { codiceFiscale: cf1 });
  chk.check(r.status === 409 && r.body.duplicateClientId === c1, 'modifica verso CF già usato bloccata', r.status);
  r = await ag1.call('PUT', `/api/clients/${c2}`, { notes: 'nota' });
  chk.check(r.status === 200, 'salvataggio senza cambiare CF consentito', r.status);

  // 6b. Stessa persona: al massimo una scheda privata e una aziendale, dello stesso agente
  const azienda = { clientType: 'BUSINESS', ragioneSociale: 'Ditta Rossi Mario', codiceFiscale: cf1 };
  r = await ag2.call('POST', '/api/clients', azienda);
  chk.check(r.status === 409 && r.body.code === 'CLIENTE_ALTRO_AGENTE', 'scheda aziendale di una persona di un altro agente: bloccata', JSON.stringify(r.body));
  r = await ag1.call('POST', '/api/clients', azienda);
  chk.check(r.status === 201, 'scheda aziendale con il CF della scheda privata: ammessa', JSON.stringify(r.body));
  const c1b = r.body.client?.id;
  r = await ag1.call('POST', '/api/clients', { ...azienda, ragioneSociale: 'Ditta Rossi bis' });
  chk.check(r.status === 409 && r.body.duplicateClientId === c1b, 'seconda scheda aziendale: bloccata, proposta quella aziendale', JSON.stringify(r.body));
  r = await ag1.call('PUT', `/api/clients/${c1b}`, { clientType: 'PRIVATE' });
  chk.check(r.status === 409 && r.body.duplicateClientId === c1, 'cambio di tipo che crea un doppione: bloccato', r.status);
  r = await ag1.call('PUT', `/api/clients/${c1b}`, { codiceFiscale: cf1, notes: 'nota' });
  chk.check(r.status === 200, 'scheda aziendale modificabile', r.status);

  // 7. Schede storiche (doppioni e formati errati già nel DB): restano modificabili
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(`${DATA}/wattly.db`);
  raw.exec('PRAGMA busy_timeout = 5000;'); // il server può scrivere nello stesso momento
  const now = new Date().toISOString();
  const ins = raw.prepare("INSERT INTO clients (assigned_agent_id, client_type, display_name, codice_fiscale, created_at, updated_at) VALUES ((SELECT id FROM users WHERE username='agente1'), 'PRIVATE', ?, ?, ?, ?)");
  const h1 = Number(ins.run('STORICO UNO', cf3, now, now).lastInsertRowid);
  ins.run('STORICO DUE', cf3, now, now);
  const h3 = Number(ins.run('STORICO TRE', 'XXXX', now, now).lastInsertRowid);
  raw.close();
  r = await ag1.call('PUT', `/api/clients/${h1}`, { notes: 'aggiornata' });
  chk.check(r.status === 200, 'scheda storica doppia ancora modificabile', r.status);
  r = await ag1.call('PUT', `/api/clients/${h3}`, { notes: 'aggiornata' });
  chk.check(r.status === 200, 'scheda storica con CF errato ancora modificabile', r.status);
  r = await ag1.call('PUT', `/api/clients/${h3}`, { codiceFiscale: 'YYYY' });
  chk.check(r.status === 400, 'ma un CF nuovo errato no', r.status);

  // 8. POD/PDR
  r = await ag1.call('POST', '/api/supply-points', { clientId: c1, commodity: 'LUCE', code: 'it001e 12345678' });
  chk.check(r.status === 201 && r.body.supplyPoint.code === 'IT001E12345678', 'POD in forma standard', r.body?.supplyPoint?.code);
  const sp1 = r.body.supplyPoint.id;
  r = await ag1.call('POST', '/api/supply-points', { clientId: c1, commodity: 'LUCE', code: 'IT001X12345678' });
  chk.check(r.status === 400 && /POD non valido.*8 cifre.*IT002E \+ 7 cifre/.test(r.body.error), 'POD con formato errato rifiutato, con i due formati ammessi', r.status);
  r = await ag1.call('POST', '/api/supply-points', { clientId: c1, commodity: 'GAS', code: '1234' });
  chk.check(r.status === 400 && /PDR non valido/.test(r.body.error), 'PDR con formato errato rifiutato', r.status);
  r = await ag1.call('POST', '/api/supply-points', { clientId: c1, commodity: 'LUCE', code: 'IT001E12345678' });
  chk.check(r.status === 409 && !r.body.code, 'stesso POD due volte nella stessa scheda bloccato', JSON.stringify(r.body));
  r = await ag1.call('POST', '/api/supply-points', { clientId: c2, commodity: 'LUCE', code: 'IT001E12345678' });
  chk.check(r.status === 409 && r.body.code === 'UTENZA_ALTRA_SCHEDA' && r.body.otherClientId === c1, 'POD in altra scheda: chiede conferma', JSON.stringify(r.body));
  r = await ag1.call('POST', '/api/supply-points', { clientId: c2, commodity: 'LUCE', code: 'IT001E12345678', confermaVoltura: true });
  chk.check(r.status === 201, 'voltura confermata: utenza aggiunta', r.status);
  r = await ag1.call('GET', `/api/clients/${c2}`);
  chk.check((r.body.timeline || []).some((t) => /voltura\/subentro/.test(t.title)), 'voltura annotata in cronologia');
  r = await ag2.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Neri', nome: 'Luca' });
  const c4 = r.body.client.id;
  r = await ag2.call('POST', '/api/supply-points', { clientId: c4, commodity: 'LUCE', code: 'IT001E12345678' });
  chk.check(r.status === 409 && r.body.code === 'UTENZA_ALTRA_SCHEDA' && !r.body.otherClientId && !/Rossi|Verdi/i.test(r.body.error), 'POD di un altro agente: conferma senza nome', JSON.stringify(r.body));
  r = await ag1.call('PUT', `/api/supply-points/${sp1}`, { code: 'IT001E12345678', notes: 'x' });
  chk.check(r.status === 200, 'modifica utenza senza cambiare codice consentita', r.status);

  // 9. (Fase 22) Il campo che ha causato l'errore viene indicato, per mostrarlo vicino al campo
  r = await ag1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'Bis', codiceFiscale: cf1 });
  chk.check(r.body.field === 'codiceFiscale', 'doppione: campo codiceFiscale indicato', JSON.stringify(r.body));
  r = await ag2.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Rossi', nome: 'Ter', codiceFiscale: cf1 });
  chk.check(r.body.field === 'codiceFiscale' && r.body.code === 'CLIENTE_ALTRO_AGENTE', 'altro agente: campo indicato', JSON.stringify(r.body));

  // 10. (Fase 22) Scheda raccolta dati (PDF): POD/PDR controllati prima di salvare
  const pdfImport = (sess, extra = {}) => sess.call('POST', '/api/pdf-forms/import', { mode: 'privati', values: { cognome: 'Gialli', nome: 'Sara', luce_pod: 'IT001E12345678' }, checkboxes: {}, ...extra });
  const countGialli = async () => ((await ag2.call('GET', '/api/clients?q=GIALLI')).body.clients || []).length;
  r = await ag2.call('POST', '/api/pdf-forms/import', { mode: 'privati', values: { cognome: 'Gialli', nome: 'Sara', luce_pod: 'IT001X12345678' }, checkboxes: {} });
  chk.check(r.status === 400 && r.body.field === 'luce_pod', 'PDF con POD errato rifiutato (campo luce_pod)', JSON.stringify(r.body));
  r = await pdfImport(ag2);
  chk.check(r.status === 409 && r.body.code === 'UTENZA_ALTRA_SCHEDA' && !/Rossi|Verdi/i.test(r.body.error), 'PDF con POD di altra scheda: chiede conferma senza nome', JSON.stringify(r.body));
  chk.check((await countGialli()) === 0, 'nessuna scheda creata prima della conferma');
  r = await pdfImport(ag2, { confermaVoltura: true });
  chk.check(r.status === 201 && (r.body.supplyPoints || []).some((s) => s.code === 'IT001E12345678'), 'PDF con voltura confermata: scheda e utenza create', r.status);
  const gialli = r.body.client?.id;
  r = await ag2.call('GET', `/api/clients/${gialli}`);
  chk.check((r.body.timeline || []).some((t) => /voltura\/subentro/.test(t.title)), 'voltura da PDF annotata in cronologia');
  r = await pdfImport(ag2, { targetClientId: gialli });
  chk.check(r.status === 200, 'PDF reimportato sulla stessa scheda: il POD già suo non chiede conferma', r.status);

  // 11. (Fase 33) La revisione dei dati letti dai documenti importati è stata tolta
  r = await ag2.call('POST', '/api/extraction/apply', { ids: [1] });
  chk.check(r.status === 404, 'revisione dati dai documenti non più disponibile', r.status);

  // 12. (Fase 22) Oggi: primi passi su gestionale nuovo
  r = await ag2.call('GET', '/api/first-steps');
  chk.check(r.status === 200 && !r.body.admin && r.body.agents.length === 0 && r.body.agent.find((s) => s.key === 'mandato').state === 'daFare' && r.body.agent.find((s) => s.key === 'cliente').clientId > 0, 'primi passi dell\'agente, senza quelli dell\'amministratore', JSON.stringify(r.body));

  // 12b. Oggi: pratiche KO inserite a mano e scadenze, con gli stessi conteggi degli elenchi che si aprono
  const own = { clientId: gialli, supplierName: 'Fornitore Prova', commodity: 'LUCE' };
  await ag2.call('POST', '/api/contracts', { ...own, status: 'KO', koReason: 'Dati errati' });
  // La più recente è quella in scadenza: inserita dopo, l'altra la rinnoverebbe (stessa fornitura)
  await ag2.call('POST', '/api/contracts', { ...own, status: 'ATTIVO', expiryDate: localDay(400) });
  await ag2.call('POST', '/api/contracts', { ...own, status: 'ATTIVO', expiryDate: localDay(10) });
  r = await ag2.call('GET', '/api/dashboard/today');
  chk.check(r.body.koCount === 1 && r.body.ko[0]?.source === 'gestionale' && r.body.ko[0]?.esito === 'DATI ERRATI', 'Oggi: pratica KO inserita a mano', JSON.stringify(r.body.ko));
  const due = await ag2.call('GET', '/api/contracts?onlyDue=1');
  const schedule = (await ag2.call('GET', '/api/contracts?onlySchedule=1')).body;
  chk.check(schedule.contracts.length > 0 && schedule.contracts.every((x) => x.expiryDate && ['ATTIVO', 'SCADUTO'].includes(x.status)), 'Scadenzario: solo attive o scadute con una data', schedule.contracts.length);
  chk.check(typeof schedule.expiryWarningDays === 'number', 'Scadenzario: giorni di preavviso nella risposta');
  chk.check(r.body.expiringCount === 1 && due.body.contracts.length === 1, 'Oggi ed elenco: stesse scadenze', due.body.contracts?.length);

  const counts = (await ag2.call('GET', '/api/dashboard/counts')).body;
  chk.check(counts.ko === r.body.koCount && counts.expiring === r.body.expiringCount && counts.koOnPortal === false && r.body.koOnPortal === false, 'contatori del menu uguali a Oggi, KO da aprire in Contratti', JSON.stringify(counts));

  // 12c. Ricerca globale: parole in qualsiasi ordine, solo il proprio portafoglio, caratteri jolly come testo
  const search = async (who, q) => (await who.call('GET', `/api/search?q=${encodeURIComponent(q)}`)).body;
  let found = await search(ag2, 'sara gialli');
  chk.check(found.clients.length === 1 && found.clients[0].id === gialli && found.contracts.length === 3, 'ricerca: cliente per nome e le sue pratiche', JSON.stringify(found));
  found = await search(ag2, 'it001e12345678');
  chk.check(found.supplies.length === 1 && found.supplies[0].clientId === gialli, 'ricerca: utenza per POD, solo la propria', JSON.stringify(found.supplies));
  found = await search(ag1, 'gialli');
  chk.check(Object.values(found).every((x) => x.length === 0), 'ricerca: niente clienti di un altro agente', JSON.stringify(found));
  found = [await search(ag2, '%%'), await search(ag2, '__'), await search(ag2, 'g')];
  chk.check(found.every((x) => Object.values(x).every((y) => y.length === 0)), 'ricerca: % e _ cercati come testo, una lettera sola non basta');

  // 13. (D13) CTE e modulistica: fornitore dal catalogo, nessun elenco fisso
  await admin.call('POST', '/api/suppliers', { name: 'ALFA ENERGIA' });
  const cat = (await admin.call('GET', '/api/suppliers')).body.suppliers || [];
  const sup = cat[0];
  chk.check(Boolean(sup?.slug), 'catalogo fornitori disponibile', cat.length);
  if (sup) {
    const fd = new FormData();
    fd.append('supplierSlug', sup.slug);
    fd.append('supplierLabel', 'NOME SCRITTO A MANO');
    fd.append('category', 'CTE');
    fd.append('file', new Blob([Buffer.from('%PDF-1.4\n%prova\n')], { type: 'application/pdf' }), 'cte_prova.pdf');
    r = await admin.call('POST', '/api/modulistica/upload', fd);
    chk.check(r.status === 201, 'caricamento documento in modulistica', r.status);
    r = await admin.call('GET', `/api/modulistica?supplierSlug=${encodeURIComponent(sup.slug)}`);
    const doc = (r.body.items || []).find((it) => it.fileName === 'cte_prova.pdf');
    chk.check(doc?.supplierLabel === sup.name, 'nome del fornitore preso dal catalogo', doc?.supplierLabel);
    chk.check((r.body.suppliers || []).some((s) => s.slug === String(sup.slug).toLowerCase()), 'elenco fornitori dell\'archivio restituito', JSON.stringify(r.body.suppliers));

    // Formato non previsto, inviato senza passare dalla pagina: 400 con il motivo e nulla di salvato
    const saved = async () => JSON.stringify([fs.readdirSync(path.join(DATA, 'modulistica'), { recursive: true }).map(String).sort(), ...await Promise.all(['', '?storico=1'].map(async (q) => (await admin.call('GET', `/api/modulistica${q}`)).body.items.map((it) => it.fileName)))]);
    const savedBefore = await saved();
    chk.check(savedBefore.split('cte_prova.pdf').length === 3, 'modulo valido presente su disco e in archivio', savedBefore);
    for (const [name, shownExt] of [['modulo.EXE', '.exe'], ['modulo', 'senza estensione']]) {
      const form = new FormData();
      form.append('supplierSlug', sup.slug);
      form.append('category', 'CTE');
      form.append('file', new Blob(['prova']), name);
      r = await admin.call('POST', '/api/modulistica/upload', form);
      chk.check(r.status === 400 && r.body.error === `Formato documento non supportato: ${shownExt}`, `modulo, file ${shownExt}: 400 con il motivo`, `${r.status} ${JSON.stringify(r.body)}`);
    }
    const savedAfter = await saved();
    chk.check(savedAfter === savedBefore, 'formato non previsto: nessun modulo o file salvato', savedAfter);
  }

  // 9. Email e telefoni ripetuti: si avvisa, non si blocca; nessun segnale sui clienti di altri agenti (#241)
  const person = (who, cognome, more) => who.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'Prova', ...more });
  const warned = (res) => JSON.stringify(res.body.contactWarnings);
  r = await person(ag2, 'Segreto', { email: 'condivisa@example.com', cellulare: '0039 333 000 0000', telefonoFisso: '0376 700700' });
  const hidden = r.body.client;
  chk.check(r.status === 201 && warned(r) === '[]', 'recapiti nuovi: nessun avviso', warned(r));
  r = await person(ag1, 'Visibile', { cellulare: '+39 333-000.00.00' });
  const near = r.body.client;
  chk.check(r.status === 201 && warned(r) === '[]', 'numero di un altro agente: nessun segnale tra agenti diversi', warned(r));
  r = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Ditta Recapiti', emailAmm: ' Condivisa@Example.COM ', rappCellulare: '3330000000', telAziendale: '02 1234567 / 0376 700700' });
  const firmId = r.body.client?.id;
  const mine = `{"id":${near.id},"name":"VISIBILE PROVA"}`;
  const expected = `[{"field":"rappCellulare","clients":[${mine}],"others":false}]`;
  chk.check(r.status === 201 && warned(r) === expected, 'email e numeri confrontati solo tra i propri clienti', warned(r));
  const leaks = (res) => {
    const text = JSON.stringify(res.body);
    return ['SEGRETO', 'Agente agente2', `"id":${hidden.id}[,}]`].filter((x) => new RegExp(x, 'i').test(text));
  };
  chk.check(leaks(r).length === 0, 'nella risposta niente del cliente dell\'altro agente', leaks(r).join());
  r = await ag1.call('PUT', `/api/clients/${firmId}`, { notes: 'nota' });
  chk.check(r.status === 200 && warned(r) === expected && leaks(r).length === 0, 'in modifica lo stesso avviso', warned(r));
  r = await ag1.call('GET', `/api/clients/${firmId}`);
  chk.check(warned(r) === expected && leaks(r).length === 0, 'aprendo la scheda lo stesso avviso', warned(r));
  r = await admin.call('GET', `/api/clients/${near.id}`);
  chk.check(warned(r) === `[{"field":"cellulare","clients":[{"id":${firmId},"name":"DITTA RECAPITI"},{"id":${hidden.id},"name":"SEGRETO PROVA"}],"others":false}]`, 'chi vede tutti i clienti ha i nomi', warned(r));
  r = await person(ag1, 'Solo', { email: 'solo@example.com', cellulare: '+39 1234', telefonoFisso: '+39 1234' });
  chk.check(r.status === 201 && warned(r) === '[]', 'stessa scheda e numeri troppo corti: nessun avviso', warned(r));
  r = await ag1.call('PUT', `/api/clients/${r.body.client.id}`, { email: 'condivisa@example.com' });
  chk.check(r.status === 200 && r.body.client.email === 'CONDIVISA@EXAMPLE.COM' && r.body.contactWarnings?.[0]?.field === 'email' && r.body.contactWarnings?.[0]?.others === false, 'un recapito ripetuto non blocca il salvataggio', warned(r));
  // Condomini con lo stesso amministratore: nessun avviso reciproco; studio diverso o privato sì
  const cA = await ag1.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: 'Condominio Alfa', studioAmmNome: 'Studio Gamma', studioAmmPiva: '12345678903', emailAmm: 'amm@example.com', studioAmmContatti: 'PEC (pec.amm@example.com) tel: 0376 800800' });
  const cB = await ag1.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: 'Condominio Beta', studioAmmNome: 'Studio Gamma', studioAmmPiva: '12345678903', emailAmm: 'amm@example.com', studioAmmContatti: 'pec.amm@example.com, 0376800800' });
  chk.check(cA.status === 201 && cB.status === 201 && warned(cB) === '[]', 'condomini stesso amministratore: nessun avviso', warned(cB));
  const cC = await ag1.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: 'Condominio Delta', studioAmmNome: 'Studio Altro', emailAmm: 'amm@example.com' });
  chk.check(cC.status === 201 && cC.body.contactWarnings?.[0]?.field === 'emailAmm' && cC.body.contactWarnings[0].clients.length === 2, 'condominio studio diverso: avviso attivo', warned(cC));
  const refOp = await ag1.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Ditta Referente', referenteOperativo: 'Mario Rossi - 0376 800800 - amm@example.com' });
  chk.check(refOp.status === 201 && refOp.body.contactWarnings?.[0]?.field === 'referenteOperativo' && refOp.body.contactWarnings[0].clients.length === 3, 'referenteOperativo: email e telefono confrontati', warned(refOp));
} catch (e) {
  console.error(e);
  chk.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(chk.ok ? 'IDENTITA E2E: TUTTO OK' : 'IDENTITA E2E: ERRORI');
process.exitCode = chk.ok ? 0 : 1;
