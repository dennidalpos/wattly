// Piani provvigionali inseriti a mano per i mandati senza portale (D5): controlli, scelta della riga più precisa,
// provvigione attesa delle pratiche nuove, applicazione alle pratiche senza importo, totali, permessi.
// Cartella dati temporanea, dati inventati. Uso (da app/): node tests/commission_plans_e2e.mjs
import path from 'node:path';
import { addDataPortal, adminSession, checker, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_piani_');
const srv = startServer(DATA, 3414);
const c = checker();
const { check } = c;

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'PianiTest/1.0');
  const agents = [];
  for (const u of ['piani1', 'piani2']) {
    await A.call('POST', '/api/users', { username: u, password: 'AgenteProva2027', fullName: `Agente ${u}` });
    const s = session(srv.base, 'PianiTest/1.0');
    await s.login(u, 'AgenteProva2027', 'AgenteProva2028');
    agents.push(s);
  }
  const [G1, G2] = agents;
  const supplier = async (name) => (await G1.call('POST', '/api/suppliers', { name })).body.supplier;
  const alfa = await supplier('Fornitore Alfa');
  const beta = await supplier('Fornitore Beta');
  const alfaBis = await supplier('Fornitore Alfa Bis');

  // Mandati: diretto, agenzia senza portale, agenzia con portale
  const direct = (await G1.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: alfa.id })).body.mandate;
  const agency = (await A.call('POST', '/api/mandates/agencies', { name: 'Agenzia Senza Portale' })).body.agency;
  const viaAgency = (await G1.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id })).body.mandate;
  const portalId = addDataPortal(DATA, { name: 'Portale Dati', active: 0 });
  const withPortal = (await A.call('POST', '/api/mandates/agencies', { name: 'Agenzia Con Portale', portalId })).body.agency;
  const portalMandate = (await G1.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: withPortal.id })).body.mandate;

  const add = (body, who = G1) => who.call('POST', '/api/commission-plans', { mandateId: direct.id, supplierId: alfa.id, ...body });

  // Controlli in inserimento
  let r = await add({ amount: '' });
  check(r.status === 400 && r.body.field === 'amount', 'importo obbligatorio', r.status);
  r = await add({ amount: '-5' });
  check(r.status === 400 && r.body.field === 'amount', 'importo negativo rifiutato');
  r = await add({ amount: 50, supplierId: beta.id });
  check(r.status === 400 && r.body.field === 'supplierId', 'fornitore fuori dal mandato diretto rifiutato');
  r = await add({ amount: 50, validFrom: '2026-13-01' });
  check(r.status === 400 && r.body.field === 'validFrom', 'data inesistente rifiutata');
  r = await add({ amount: 50, validFrom: '2026-05-01', validTo: '2026-01-01' });
  check(r.status === 400 && r.body.field === 'validTo', 'fine prima dell\'inizio rifiutata');
  r = await G1.call('POST', '/api/commission-plans', { amount: 50, supplierId: alfa.id });
  check(r.status === 400 && r.body.field === 'mandateId', 'mandato obbligatorio');
  r = await add({ amount: 50, mandateId: portalMandate.id });
  check(r.status === 409, 'mandato con portale: piano a mano rifiutato', r.status);

  // Portale "solo collegamento": indirizzo da aprire nel browser, nessun accesso salvato, piani e stati a mano
  const crm = { name: 'CRM di prova', baseUrl: 'https://crm.example.com', adapter: 'solo-link' };
  check((await A.call('POST', '/api/portal/admin/portals', { ...crm, baseUrl: 'javascript:alert(1)' })).status === 400, 'indirizzo che non è http(s) rifiutato');
  check((await G1.call('POST', '/api/portal/admin/portals', crm)).status === 403, 'un agente non registra portali');
  r = await A.call('POST', '/api/portal/admin/portals', crm);
  check(r.status < 300, 'portale solo collegamento registrato', r.status);
  const link = (await G1.call('GET', '/api/portal')).body.portals.find((p) => p.name === crm.name);
  check(Boolean(link?.linkOnly), 'segnato come solo collegamento');
  r = await G1.call('PUT', `/api/portal/${link.id}/account`, { username: 'prova', password: 'prova' });
  check(r.status === 409, 'solo collegamento: nessuna credenziale accettata', r.status);
  const viaCrm = (await A.call('POST', '/api/mandates/agencies', { name: 'Agenzia Con CRM', portalId: link.id })).body.agency;
  const crmMandate = (await G2.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: viaCrm.id })).body.mandate;
  r = await add({ amount: 20, mandateId: crmMandate.id }, G2);
  check(r.status === 201, 'solo collegamento: piano a mano ammesso', r.status);
  await G2.call('DELETE', `/api/commission-plans/${r.body.plan?.id}`);

  // Piano: generale in due periodi, aziende, offerta precisa
  r = await add({ amount: '40,50', validTo: '2026-06-30' });
  check(r.status === 201 && r.body.plan.amount === 40.5, 'importo con la virgola', r.body.plan?.amount);
  const general = r.body.plan;
  check((await add({ amount: 45 })).status === 409, 'stessi criteri con periodo sovrapposto rifiutati');
  check((await add({ amount: 60, validFrom: '2026-07-01' })).status === 201, 'stessi criteri dal giorno dopo ammessi');
  check((await add({ amount: 90, clientType: 'BUSINESS' })).status === 201, 'importo per le aziende');
  check((await add({ amount: '1.120,00', offerName: 'Offerta  Top', commodity: 'LUCE' })).body.plan.amount === 1120, 'importo con migliaia e offerta');
  r = await G1.call('POST', '/api/commission-plans', { mandateId: viaAgency.id, supplierId: beta.id, amount: 30 });
  check(r.status === 201, 'agenzia senza elenco fornitori: ammessi tutti');

  // Modifica: i propri criteri non sono una sovrapposizione
  r = await G1.call('PUT', `/api/commission-plans/${general.id}`, { amount: '1.250' });
  check(r.body.plan?.amount === 1250, 'punto delle migliaia senza virgola', r.body.plan?.amount);
  r = await G1.call('PUT', `/api/commission-plans/${general.id}`, { amount: 41 });
  check(r.status === 200 && r.body.plan.amount === 41 && r.body.plan.validTo === '2026-06-30', 'modifica dell\'importo', r.status);
  r = await G1.call('PUT', `/api/commission-plans/${general.id}`, { validTo: '' });
  check(r.status === 409, 'modifica che crea sovrapposizione rifiutata');

  // Permessi
  check((await G2.call('GET', '/api/commission-plans')).body.plans.length === 0, 'un agente non vede i piani degli altri');
  check((await G2.call('PUT', `/api/commission-plans/${general.id}`, { amount: 1 })).status === 404, 'modifica del piano altrui negata');
  check((await G2.call('DELETE', `/api/commission-plans/${general.id}`)).status === 404, 'eliminazione del piano altrui negata');
  check((await add({ amount: 1 }, G2)).status === 404, 'inserimento nel mandato altrui negato');
  check((await G2.call('POST', '/api/commission-plans/apply', { mandateId: direct.id })).status === 404, 'applicazione sul mandato altrui negata');
  r = await A.call('GET', '/api/commission-plans');
  check(r.body.plans.length === 5 && r.body.mandates.every((m) => m.id !== portalMandate.id), 'amministratore: tutti i piani, senza mandati con portale', r.body.plans.length);

  // Pratiche nuove: provvigione attesa dal piano
  const client = async (b) => (await G1.call('POST', '/api/clients', b)).body.client;
  const priv = await client({ clientType: 'PRIVATE', cognome: 'Prova', nome: 'Anna' });
  const biz = await client({ clientType: 'BUSINESS', ragioneSociale: 'Ditta Prova' });
  const contract = (b) => G1.call('POST', '/api/contracts', { clientId: priv.id, supplierId: alfa.id, mandateId: direct.id, commodity: 'LUCE', signDate: '2026-03-01', commissionExpected: '', ...b });
  const expected = async (b, value, label) => { const x = await contract(b); check(x.status === 201 && x.body.contract.commissionExpected === value, label, x.body.contract?.commissionExpected); return x.body.contract; };
  const c1 = await expected({}, 41, 'privato, primo periodo');
  await expected({ signDate: '2026-07-01' }, 60, 'privato, secondo periodo');
  const undated = await expected({ signDate: '' }, 60, 'senza data firma: piano valido oggi');
  check(undated.signDate === null, 'senza data firma: la data resta vuota', undated.signDate);
  await G1.call('DELETE', `/api/contracts/${undated.id}`); // fuori dai totali controllati dopo
  await expected({ clientId: biz.id }, 90, 'azienda: riga per tipo cliente');
  await expected({ clientId: biz.id, offerName: 'offerta top' }, 1120, 'offerta precisa prima del tipo cliente');
  await expected({ offerName: 'Offerta Top', commodity: 'GAS' }, 41, 'offerta per la luce non vale per il gas');
  await expected({ commissionExpected: 12.5 }, 12.5, 'importo scritto a mano rispettato');
  await expected({ commissionExpected: 0 }, 0, 'zero scritto a mano rispettato');
  await expected({ supplierId: beta.id }, null, 'fornitore senza piano: nessun importo');
  const noMandate = await expected({ mandateId: null }, null, 'senza mandato: nessun importo');
  r = await G1.call('GET', `/api/commission-plans/match?clientId=${biz.id}&mandateId=${direct.id}&supplierId=${alfa.id}&commodity=GAS&signDate=2026-03-01`);
  check(r.body.plan?.amount === 90, 'importo proposto nel modulo', r.body.plan?.amount);
  check((await G2.call('GET', `/api/commission-plans/match?clientId=${biz.id}&mandateId=${direct.id}&supplierId=${alfa.id}`)).status === 404, 'proposta su cliente altrui negata');

  // Applicazione alle pratiche senza importo
  await G1.call('POST', '/api/contracts/bulk-mandate', { contractIds: [noMandate.id], mandateId: direct.id });
  const ko = (await contract({ mandateId: null, status: 'KO' })).body.contract;
  await G1.call('POST', '/api/contracts/bulk-mandate', { contractIds: [ko.id], mandateId: direct.id });
  r = await G1.call('POST', '/api/commission-plans/apply', { mandateId: direct.id, preview: true });
  check(r.body.missing === 2 && r.body.matched === 1 && r.body.total === 41, 'anteprima: una pratica corrisponde, KO esclusa', JSON.stringify(r.body));
  const list = async () => (await G1.call('GET', '/api/contracts')).body.contracts;
  check((await list()).find((x) => x.id === noMandate.id).commissionExpected === null, "l'anteprima non scrive");
  await G1.call('POST', '/api/commission-plans/apply', { preview: false });
  let rows = await list();
  check(rows.find((x) => x.id === noMandate.id).commissionExpected === 41, 'importo scritto sulla pratica');
  check(rows.find((x) => x.id === c1.id).commissionExpected === 41 && rows.find((x) => x.id === ko.id).commissionExpected === null, 'altre pratiche e KO non toccate');
  r = await G1.call('POST', '/api/commission-plans/apply', { preview: false });
  check(r.body.matched === 0, 'seconda applicazione senza effetti');

  // Totali in Provvigioni: attese 41+60+90+1120+41+12,5+0+41, poi una pagata
  const com = async (who) => (await who.call('GET', '/api/portal/commissions?year=2026')).body;
  let t = await com(G1);
  check(t.totals.inLavorazione === 1405.5 && t.totals.pagate === 0, 'attese nei totali', t.totals.inLavorazione);
  await G1.call('PUT', `/api/contracts/${c1.id}`, { status: 'PAGATO', commissionPaid: 38, paymentDate: '2026-04-10' });
  t = await com(G1);
  check(t.totals.pagate === 38 && t.totals.pagateAnno === 38 && t.totals.inLavorazione === 1364.5, 'pagata con il suo importo', JSON.stringify(t.totals));
  check(t.byMonth.length === 1 && t.byMonth[0].mese === '2026-04' && t.byMonth[0].importo === 38, 'pagamento nel mese');
  check(t.bySupplier.find((s) => s.gestore === alfa.name)?.pagate === 38, 'riga per mandante');
  check((await com(G2)).totals.inLavorazione === 0, 'un altro agente non vede gli importi');
  await contract({ mandateId: portalMandate.id, commissionExpected: 500 });
  // Nessun modulo acceso legge questo portale: la pratica senza riga conta
  check((await com(G1)).totals.inLavorazione === 1864.5, 'mandato con un portale che nessuno legge: conta la pratica');

  // Righe del portale scritte direttamente nel database di prova (il connettore sta in un modulo)
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const ownerId = db.prepare('SELECT assigned_agent_id as id FROM contracts WHERE id = ?').get(c1.id).id;
  const addLine = db.prepare(`INSERT INTO portal_contracts (portal_id, user_id, line_key, source_page, gestore, tipologia, stato, provvigione, data_contratto, data_pagamento, contract_id, first_seen_at, last_seen_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'2026-05-01','2026-05-01')`);
  const linked = (await contract({ mandateId: portalMandate.id, commissionExpected: 80, commissionPaid: 70, status: 'PAGATO' })).body.contract;
  [
    ['report', 'Power', 'Pagato', 70, '2026-01-10', '2026-03-01', linked.id],
    ['report', 'Pay', 'Pagato', 6, '2026-01-10', '2026-03-01', null],
    ['report', 'Gas', 'Da Fatturare', 50, '2026-02-10', null, null],
    ['report', 'Gas', 'In Lavorazione', null, '2026-04-10', null, null],
    ['report', 'Gas', 'Ko', null, '2026-05-10', null, null],
    ['archivio', 'Power', 'Pagato', 30, '2025-10-10', '2025-12-01', null]
  ].forEach(([page, type, state, amount, date, paidOn, ct], i) => addLine.run(portalId, ownerId, `riga-${i}`, `/${page}`, 'ALFA PORTALE', type, state, amount, date, paidOn, ct));
  db.close();
  t = await com(G1);
  const p = t.portals[0];
  check(t.portals.length === 1 && p.importo === 126 && p.contratti === 4 && p.energiaImporto === 120 && p.luce === 1 && p.gas === 2 && p.ridImporto === 6 && p.rid === 1, 'totali come sul portale: senza KO e senza archivio', JSON.stringify(p));
  check(p.archivioImporto === 30 && p.archivio === 1 && p.altro === 0 && p.dal === '2026-01-10' && p.al === '2026-04-10', 'archivio a parte e periodo dei contratti');
  check((await com(G2)).portals.length === 0, 'un altro agente non vede i totali del portale');
  const more = new DatabaseSync(path.join(DATA, 'wattly.db'));
  more.exec('PRAGMA busy_timeout = 5000');
  const extra = more.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, gestore, tipologia, stato, provvigione, first_seen_at, last_seen_at) VALUES (?,?,?,'ALFA PORTALE',?,'Pagato',?,'2026-05-01','2026-05-01')");
  [['Ibrido', 7], ['RID', 2], ['Luce/RID', 3]].forEach(([type, amount], i) => extra.run(portalId, ownerId, `parola-${i}`, type, amount));
  const words = (await com(G1)).portals[0];
  check(words.rid === 3 && words.ridImporto === 11 && words.altro === 1 && words.altroImporto === 7, 'RID come parola intera: «Ibrido» resta tra le altre', JSON.stringify(words));
  more.exec("DELETE FROM portal_contracts WHERE line_key LIKE 'parola-%'");
  more.close();
  const dash = (await G1.call('GET', '/api/dashboard')).body;
  check(dash.kpis.commissionPaid === t.totals.pagate && t.totals.pagate === 144, 'Riepilogo: pagate uguali a Importi, RID e archivio compresi', `${dash.kpis.commissionPaid} ${t.totals.pagate}`);
  check(dash.kpis.commissionExpected === t.totals.daFatturare + t.totals.inLavorazione && dash.kpis.commissionExpected === 1914.5, 'Riepilogo: in arrivo senza pagate e KO', dash.kpis.commissionExpected);
  const linkedName = (await list()).find((x) => x.id === linked.id).supplierName;
  const supSum = dash.bySupplier.reduce((n, s) => n + s.provvigioni, 0);
  check(supSum === 144 && dash.bySupplier.find((s) => s.supplier_name === linkedName)?.provvigioni >= 106, 'Riepilogo: importi per fornitore con il nome del catalogo', JSON.stringify(dash.bySupplier.map((s) => [s.supplier_name, s.provvigioni])));

  // Pratiche senza mandato: contano solo con un importo scritto a mano, e non se sono già una riga del portale
  await contract({ mandateId: null });
  let same = await com(G1);
  check(JSON.stringify([same.totals, same.bySupplier, same.byMonth]) === JSON.stringify([t.totals, t.bySupplier, t.byMonth]), 'senza mandato e senza importo: niente da contare');
  const loose = (await contract({ mandateId: null, commissionExpected: 25 })).body.contract;
  same = await com(G1);
  check(same.totals.inLavorazione === t.totals.inLavorazione + 25, 'senza mandato con importo: attesa contata', same.totals.inLavorazione);
  await G1.call('PUT', `/api/contracts/${loose.id}`, { status: 'PAGATO', commissionPaid: 20, paymentDate: '2026-05-10' });
  same = await com(G1);
  let sum = (await G1.call('GET', '/api/dashboard')).body.kpis;
  check(same.totals.pagate === 164 && same.totals.inLavorazione === t.totals.inLavorazione, 'senza mandato: pagata con il suo importo', JSON.stringify(same.totals));
  check(sum.commissionPaid === 164 && sum.commissionExpected === same.totals.daFatturare + same.totals.inLavorazione, 'senza mandato: Riepilogo uguale a Importi', `${sum.commissionPaid} ${sum.commissionExpected}`);
  // Chiusa o superata: l'attesa mai pagata non è più in arrivo, il pagato resta
  const over = (await contract({ mandateId: null, commissionExpected: 25 })).body.contract;
  for (const status of ['CHIUSO', 'SUPERATO']) {
    await G1.call('PUT', `/api/contracts/${over.id}`, { status });
    const x = (await com(G1)).totals;
    check(x.inLavorazione === same.totals.inLavorazione && x.pagate === 164, `pratica ${status}: attesa non contata`, JSON.stringify(x));
  }
  await G1.call('PUT', `/api/contracts/${over.id}`, { status: 'SUPERATO', commissionPaid: 9 });
  check((await com(G1)).totals.pagate === 173, 'pratica superata ma pagata: contata');
  await G1.call('PUT', `/api/contracts/${over.id}`, { status: 'KO', commissionPaid: '' });
  const db2 = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db2.exec('PRAGMA busy_timeout = 5000');
  db2.prepare("UPDATE portal_contracts SET contract_id = ? WHERE line_key = 'riga-5'").run(loose.id);
  db2.close();
  same = await com(G1);
  sum = (await G1.call('GET', '/api/dashboard')).body.kpis;
  check(same.totals.pagate === 144 && sum.commissionPaid === 144, 'senza mandato ma collegata al portale: non si conta due volte', same.totals.pagate);

  // Unione di fornitori: anche il nome del mandato diretto scritto nelle pratiche
  const oldName = await supplier('Fornitore Vecchio'), newName = await supplier('Fornitore Nuovo');
  const oldDirect = (await G1.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: oldName.id })).body.mandate;
  const mergedClient = (await G1.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Unione', nome: 'Prova' })).body.client;
  const mergedDeal = (await G1.call('POST', '/api/contracts', { clientId: mergedClient.id, supplierId: oldName.id, commodity: 'LUCE', mandateId: oldDirect.id })).body.contract;
  await A.call('POST', `/api/suppliers/${oldName.id}/merge-into/${newName.id}`);
  const channel = (await G1.call('GET', '/api/contracts')).body.contracts.find((x) => x.id === mergedDeal.id)?.mandateChannel;
  check(channel === 'Diretto Fornitore Nuovo', 'unione fornitori: canale delle pratiche aggiornato', channel);
  await G1.call('DELETE', `/api/contracts/${mergedDeal.id}`);

  // Unione di due fornitori: il piano segue il fornitore che resta
  await G1.call('POST', '/api/commission-plans', { mandateId: viaAgency.id, supplierId: alfaBis.id, amount: 33 });
  r = await A.call('POST', `/api/suppliers/${alfaBis.id}/merge-into/${alfa.id}`);
  check(r.status === 200 && r.body.counts.pianiProvvigionali === 1, 'unione fornitori: piano spostato', JSON.stringify(r.body.counts));

  // Livelli (#58): importi per livello, livello per fornitore nel mandato, dal giorno indicato
  const three = (await A.call('POST', '/api/suppliers', { name: 'Fornitore Livelli' })).body.supplier;
  const lvMandate = async (who, levels) => (await who.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: three.id, levels }));
  r = await lvMandate(G1, [{ level: 'Livello 4.50', validFrom: '2026-01-01' }, { level: '5', validFrom: '2026-06-01' }]);
  const lm = r.body.mandate;
  check(r.status === 201 && lm.levels.map((l) => l.level).join('|') === '5|4,5', 'livelli del mandato, «Livello 4.50» uguale a 4,5', JSON.stringify(lm?.levels));
  const lv = (b, who = G1, mandateId = lm.id) => who.call('POST', '/api/commission-plans', { mandateId, supplierId: three.id, ...b });
  check((await lv({ amount: 10, level: '4,5' })).status === 201 && (await lv({ amount: 20, level: '5' })).status === 201, 'stessi criteri con livelli diversi ammessi');
  check((await lv({ amount: 11, level: 'liv. 4.5' })).status === 409, 'stesso livello scritto in un altro modo: sovrapposizione rifiutata');
  const lvc = (signDate) => expected({ supplierId: three.id, mandateId: lm.id, signDate }, signDate < '2026-06-01' ? 10 : 20, `pratica del ${signDate}: importo del livello di quel giorno`);
  const oldContract = await lvc('2026-05-31');
  await lvc('2026-06-01');
  await expected({ supplierId: three.id, mandateId: lm.id, signDate: '2025-12-31' }, null, 'prima del primo livello: nessun importo');
  const match = async (signDate) => (await G1.call('GET', `/api/commission-plans/match?clientId=${priv.id}&mandateId=${lm.id}&supplierId=${three.id}&signDate=${signDate}`)).body;
  check((await match('2025-12-31')).levelMissing === true && (await match('2026-07-01')).levelMissing === false, 'livello mancante segnalato');
  await lv({ amount: 7 });
  await expected({ supplierId: three.id, mandateId: lm.id, signDate: '2025-12-31' }, 7, 'riga senza livello: vale per tutti');
  await expected({ supplierId: three.id, mandateId: lm.id, signDate: '2026-07-01' }, 20, 'il livello giusto vince sulla riga per tutti');
  // Cambio di livello: le pratiche già inserite restano com'erano
  r = await G1.call('PUT', `/api/mandates/${lm.id}`, { levels: [{ level: '5' }] });
  check(r.status === 200 && (await list()).find((x) => x.id === oldContract.id).commissionExpected === 10, 'cambio di livello: pratiche già inserite invariate');
  // Errori: nulla resta a metà
  r = await G1.call('PUT', `/api/mandates/${lm.id}`, { notes: 'non deve restare', levels: [{ level: '5' }, { level: '7' }] });
  const kept = (await G1.call('GET', '/api/mandates')).body.mandates.find((m) => m.id === lm.id);
  check(r.status === 400 && r.body.field === 'levels' && kept.notes === null && kept.levels.length === 1, 'due livelli dallo stesso giorno rifiutati, mandato intatto', JSON.stringify(r.body));
  check((await G1.call('PUT', `/api/mandates/${lm.id}`, { levels: [{ level: '5', supplierId: beta.id }] })).status === 400, 'livello di un fornitore fuori dal mandato rifiutato');
  check((await G1.call('PUT', `/api/mandates/${lm.id}`, { startDate: '2026-05-01', endDate: '2026-04-01' })).body.field === 'endDate', 'fine del mandato prima dell\'inizio rifiutata');
  check((await G1.call('PUT', `/api/mandates/${lm.id}`, { startDate: '2026-02-31' })).status === 400, 'data inesistente nel mandato rifiutata');
  // Livello per tutto il mandato e per un solo fornitore
  r = await G1.call('PUT', `/api/mandates/${viaAgency.id}`, { levels: [{ level: '3' }, { level: '5', supplierId: three.id }] });
  await lv({ amount: 3, level: '3' }, G1, viaAgency.id);
  await lv({ amount: 5, level: '5' }, G1, viaAgency.id);
  await G1.call('POST', '/api/commission-plans', { mandateId: viaAgency.id, supplierId: beta.id, amount: 103, level: '3', clientType: 'PRIVATE' });
  await expected({ supplierId: three.id, mandateId: viaAgency.id }, 5, 'livello del fornitore prima di quello del mandato');
  await expected({ supplierId: beta.id, mandateId: viaAgency.id }, 103, 'livello del mandato per gli altri fornitori');

  // Copia del piano da un altro mandato
  const copy = (from, to, who = G1) => who.call('POST', '/api/commission-plans/copy', { fromMandateId: from, toMandateId: to });
  const g2m = (await lvMandate(G2, [])).body.mandate;
  check((await copy(lm.id, g2m.id)).status === 404 && (await copy(lm.id, g2m.id, G2)).status === 404, 'copia tra mandati di agenti diversi negata agli agenti');
  check((await copy(lm.id, portalMandate.id)).status === 409 && (await copy(lm.id, lm.id)).status === 400, 'copia verso un portale o sullo stesso mandato rifiutata');
  r = await copy(lm.id, g2m.id, A);
  check(r.status === 200 && r.body.copied === 3 && r.body.existing === 0, 'amministratore: piano copiato con i livelli', JSON.stringify(r.body));
  r = await copy(lm.id, g2m.id, A);
  check(r.body.copied === 0 && r.body.existing === 3, 'seconda copia: niente doppioni', JSON.stringify(r.body));
  r = await copy(lm.id, direct.id);
  check(r.body.copied === 0 && r.body.otherSuppliers === 3, 'fornitori fuori dal mandato di arrivo saltati', JSON.stringify(r.body));

  // Unione di fornitori: codici e livelli passano al fornitore che resta
  const four = (await A.call('POST', '/api/suppliers', { name: 'Fornitore Doppio' })).body.supplier;
  await G2.call('PUT', `/api/mandates/${crmMandate.id}`, { codes: [{ code: 'D-1', supplierId: four.id }], levels: [{ level: '9', supplierId: four.id }] });
  await A.call('POST', `/api/suppliers/${four.id}/merge-into/${beta.id}`);
  const afterMerge = (await G2.call('GET', '/api/mandates')).body.mandates.find((m) => m.id === crmMandate.id);
  check(afterMerge.codes[0]?.supplierId === beta.id && afterMerge.levels[0]?.supplierId === beta.id, 'unione fornitori: codice e livello seguono', JSON.stringify([afterMerge.codes, afterMerge.levels]));
  await G1.call('PUT', `/api/mandates/${viaAgency.id}`, { levels: [] });
  for (const x of (await list()).filter((x) => x.mandateId === viaAgency.id)) await A.call('DELETE', `/api/contracts/${x.id}`);
  for (const p of (await G1.call('GET', '/api/commission-plans')).body.plans.filter((p) => p.mandateId === viaAgency.id && p.level)) await G1.call('DELETE', `/api/commission-plans/${p.id}`);

  // Eliminazioni
  check((await G1.call('DELETE', `/api/commission-plans/${general.id}`)).status === 200, 'importo eliminato');
  check((await list()).find((x) => x.id === noMandate.id).commissionExpected === 41, 'le pratiche tengono il loro importo');
  r = await G1.call('GET', '/api/mandates');
  check(r.body.mandates.find((m) => m.id === viaAgency.id).plans === 2, 'numero di importi nel mandato');
  check((await G1.call('DELETE', `/api/mandates/${viaAgency.id}`)).status === 200, 'mandato senza pratiche eliminato');
  const left = (await A.call('GET', '/api/commission-plans')).body.plans;
  check(left.length > 0 && left.every((p) => p.mandateId !== viaAgency.id), 'eliminato anche il suo piano');
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'PIANI PROVVIGIONALI E2E: TUTTO OK' : 'PIANI PROVVIGIONALI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
