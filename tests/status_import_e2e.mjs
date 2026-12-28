// Aggiorna stati da file: qualsiasi Excel o CSV di un portale aggiorna le pratiche già presenti, con tutti i moduli spenti.
// Due file inventati con colonne e stati diversi, su un'agenzia e sui fornitori diretti.
// Cartella dati temporanea, dati inventati. Uso (dalla cartella del progetto): node tests/status_import_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { adminSession, checker, removeData, requireServer, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const ExcelJS = requireServer('exceljs');
const DATA = tempDataDir('wattly_stati_file_');
const srv = startServer(DATA, 3396, { WATTLY_NO_PRIVATE: '1' });
const c = checker();
const { check } = c;
const same = isDeepStrictEqual;

function sql(run) {
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  try { return run(db); } finally { db.close(); }
}
const contract = (id) => sql((db) => ({ ...db.prepare('SELECT * FROM contracts WHERE id = ?').get(id) }));
const eventsOf = (id) => sql((db) => db.prepare('SELECT * FROM timeline_events WHERE contract_id = ? ORDER BY id').all(id).map((r) => ({ ...r })));
/** Tutto ciò che un file potrebbe toccare. */
const TABLES = ['clients', 'supply_points', 'contracts', 'timeline_events', 'agent_mandates', 'agencies'];
const everything = (tables = [...TABLES, 'status_import_mappings']) => sql((db) => JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all())));

const csvFile = (lines, name = 'stati.csv') => [new Blob([lines.join('\r\n')], { type: 'text/csv' }), name];
async function xlsxFile(rows, name = 'stati.xlsx') {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Elenco').addRows(rows);
  return [new Blob([await wb.xlsx.writeBuffer()]), name];
}
const form = (file, fields) => { const fd = new FormData(); fd.append('file', ...file); for (const [k, v] of Object.entries(fields)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v)); return fd; };
const columns = (who, file, affiliation, extra = {}) => who.call('POST', '/api/io/import/status/columns', form(file, { affiliation, ...extra }));
const send = (who, file, affiliation, mapping, states, dryRun) => who.call('POST', '/api/io/import/status', form(file, { affiliation, mapping, states, dryRun: String(dryRun) }));
const counts = ({ rows, updated, statusChanges, kept, unchanged, skipped }) => ({ rows, updated, statusChanges, kept, unchanged, skipped });
const outcome = (r, row) => r.body.outcomes.find((o) => o.row === row);
/** Colonne e stati come li propone il programma. */
const proposed = (r) => [r.body.mapping, Object.fromEntries(r.body.states.map((s) => [s.key, s.status]))];

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'StatiTest/1.0');
  const none = await A.call('GET', '/api/io/import/status');
  check(none.status === 200 && none.body.affiliations.length === 0, 'installazione vuota: nessuna affiliazione da scegliere', JSON.stringify(none.body));

  const people = {};
  for (const username of ['uno', 'due']) {
    const { user } = (await A.call('POST', '/api/users', { username, password: 'AgenteProva2027', fullName: `Agente ${username}` })).body;
    const s = session(srv.base, 'StatiTest/1.0');
    await s.login(username, 'AgenteProva2027', 'AgenteProva2028');
    people[username] = { id: user.id, s };
  }
  const { uno, due } = people;
  const supplier = async (name) => (await A.call('POST', '/api/suppliers', { name })).body.supplier.id;
  const [alfa, beta] = [await supplier('Alfa Energia'), await supplier('Beta Luce')];
  const agency = async (name) => (await A.call('POST', '/api/mandates/agencies', { name })).body.agency.id;
  const [north, south] = [await agency('Agenzia Nord'), await agency('Agenzia Sud')];
  const mandate = async (who, body) => (await who.s.call('POST', '/api/mandates', body)).body.mandate.id;
  const viaNorth = await mandate(uno, { kind: 'AGENZIA', agencyId: north });
  const direct = await mandate(uno, { kind: 'DIRETTO', supplierId: alfa });
  const viaSouth = await mandate(uno, { kind: 'AGENZIA', agencyId: south });
  const otherNorth = await mandate(due, { kind: 'AGENZIA', agencyId: north });

  /** Cliente con una fornitura e una pratica, scritti nel database. */
  let n = 0;
  const deal = (o) => sql((db) => {
    n++;
    const agent = o.agent ?? uno.id;
    const pod = o.pod === undefined ? `IT001E${String(10000000 + n)}` : o.pod;
    const client = o.client ?? Number(db.prepare("INSERT INTO clients (assigned_agent_id, client_type, display_name, codice_fiscale, partita_iva, created_at, updated_at) VALUES (?, 'PRIVATE', ?, ?, ?, 'x', 'x')")
      .run(agent, o.name ?? `PROVA NUMERO${n}`, o.cf ?? null, o.piva ?? null).lastInsertRowid);
    const sp = pod ? Number(db.prepare("INSERT INTO supply_points (client_id, commodity, code, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x')").run(client, o.commodity ?? 'LUCE', pod).lastInsertRowid) : null;
    const values = { client_id: client, supply_point_id: sp, assigned_agent_id: agent, supplier_id: alfa, supplier_name: 'Alfa Energia', commodity: 'LUCE', status: 'IN_LAVORAZIONE', mandate_id: viaNorth, created_at: 'x', updated_at: 'x', ...o.set };
    const keys = Object.keys(values);
    const id = Number(db.prepare(`INSERT INTO contracts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(values)).lastInsertRowid);
    return { id, client, pod };
  });

  // ---- Affiliazioni e colonne --------------------------------------------------------------------------
  const mine = (await uno.s.call('GET', '/api/io/import/status')).body.affiliations;
  const others = (await due.s.call('GET', '/api/io/import/status')).body.affiliations;
  check(same(mine, [{ key: `a:${north}`, name: 'Agenzia Nord', portalId: null }, { key: `a:${south}`, name: 'Agenzia Sud', portalId: null }, { key: 'diretti', name: 'Fornitori diretti', portalId: null }])
    && same(others.map((x) => x.key), [`a:${north}`]), 'affiliazioni: ogni agente sceglie solo tra le sue', JSON.stringify([mine, others]));

  // File dell'agenzia: Excel, con codice, importi come numeri e una colonna che non serve
  const byCode = deal({ set: { crm_contract_code: 'ab 12' } });
  const byPod = deal({ set: { commission_expected: 40 } });
  const final = deal({ set: { crm_contract_code: 'F-1', status: 'ATTIVO', commission_expected: 30, activation_date: '2026-01-01', duration_months: 12, expiry_date: '2026-12-31' } });
  const byHand = deal({ set: { crm_contract_code: 'K-1', status: 'KO', ko_reason: 'Scritto a mano', portal_ko_reason: 'KO – Vecchio' } });
  const ko = deal({ set: { crm_contract_code: 'K-2' } });
  const blank = deal({ set: { crm_contract_code: 'V-1', partner_outcome: 'Resta', commission_expected: 12.5, payment_date: '2026-02-02', activation_date: '2026-03-03' } });
  const draft = deal({ set: { crm_contract_code: 'B-1', status: 'BOZZA' } });
  const noMandate = deal({ set: { crm_contract_code: 'N-1', mandate_id: null } });
  const elsewhere = deal({ set: { crm_contract_code: 'S-1', mandate_id: viaSouth } });
  const foreign = deal({ agent: due.id, name: 'CLIENTE SEGRETO', set: { crm_contract_code: 'X-1', mandate_id: otherNorth } });
  const holder = deal({ cf: 'RSSMRA80A01H501U', set: { crm_contract_code: 'T-1' } });
  const twins = deal({ pod: 'IT001E20000001', set: { sign_date: '2026-01-10' } });
  const twin2 = deal({ client: twins.client, pod: 'IT001E20000001', set: { sign_date: '2026-06-10' } });
  const HEAD = ['Codice pratica', 'POD/PDR', 'Cliente', 'Codice fiscale', 'Stato pratica', 'Esito partner', 'Provvigione', 'Data pagamento', 'Data attivazione', 'Città'];
  const ROWS = [
    ['AB12', '', 'Tizio', '', 'Liquidata', 'Tutto bene', 1234.5, new Date('2026-05-04T00:00:00Z'), '', 'Roma'], // 2
    ['Z-9', byPod.pod.toLowerCase(), '', '', 'Verifica interna', '', '55,30 €', '', '', ''], // 3
    ['F-1', '', '', '', 'Liquidata', '', '99.90', '', '15/02/2026', ''], // 4
    ['K-1', '', '', '', 'KO', 'Documento scaduto', '', '', '', ''], // 5
    ['K-2', '', '', '', 'KO', 'Documento scaduto', '', '', '', ''], // 6
    ['V-1', '', '', '', '', '', '', '', '-', ''], // 7
    ['B-1', '', '', '', 'Liquidata', '', '', '', '', ''], // 8
    ['N-1', '', '', '', 'KO', '', '', '', '', ''], // 9
    ['S-1', '', '', '', 'KO', '', '', '', '', ''], // 10
    ['X-1', foreign.pod, 'Riga altrui', '', 'KO', '', '', '', '', ''], // 11
    ['T-1', '', '', 'RSSMRA80A01F205X', 'KO', '', '', '', '', ''], // 12
    ['', 'IT001E20000001', '', '', 'KO', '', '', '', '', ''], // 13
    ['MAI-VISTA', '', 'Sconosciuto', '', 'KO', '', '', '', '', ''], // 14
    ['ab12', '', '', '', 'KO', '', '', '', '', ''], // 15: la stessa pratica della riga 2
    ['AB 12', '', '', '', 'Liquidata', '', '', '', '', ''], // 16: uguale a ciò che c'è già
    ['', '', 'Totale', '', '', '', 1389.8, '', '', ''] // 17
  ];
  const file = await xlsxFile([HEAD, ...ROWS], 'report nord.xlsx');
  const NORTH = `a:${north}`;
  const cols = await columns(uno.s, file, NORTH);
  const [mapping, states] = proposed(cols);
  check(same(mapping, { code: 0, pod: 1, taxCode: 3, status: 4, outcome: 5, activationDate: 8, paymentDate: 7, name: 2, commission: 6 }), 'colonne proposte dalle intestazioni', JSON.stringify(mapping));
  check(same(cols.body.states.map((s) => [s.text, s.rows, s.known, s.status]), [['Liquidata', 4, false, ''], ['Verifica interna', 1, false, ''], ['KO', 9, false, 'KO']]), 'stati del file: proposti se si capiscono, altrimenti da scegliere', JSON.stringify(cols.body.states));

  // ---- Rifiuti -----------------------------------------------------------------------------------------
  const start = everything();
  for (const dry of [true, false]) {
    const r = await send(uno.s, file, NORTH, mapping, states, dry);
    check(r.status === 400 && r.body.field === 'states' && r.body.error.endsWith(': Liquidata, Verifica interna'), `stato mai abbinato: ${dry ? 'simulazione' : 'aggiornamento'} rifiutato, con l'elenco`, JSON.stringify(r.body));
  }
  Object.assign(states, { liquidata: 'PAGATO', 'verifica interna': 'QUALITY_CALL_OTP' });
  const refused = [
    [await send(uno.s, file, NORTH, mapping, { ...states, ko: 'BOZZA' }, false), 400], [await send(uno.s, file, NORTH, mapping, { ...states, ko: 'INVENTATO' }, false), 400],
    [await send(uno.s, file, NORTH, { ...mapping, status: 99 }, states, false), 400], [await send(uno.s, file, NORTH, { ...mapping, inventato: 1 }, states, false), 400],
    [await send(uno.s, file, NORTH, { status: 4 }, states, false), 400], [await send(uno.s, file, NORTH, { code: 0, name: 2 }, {}, false), 400],
    [await send(uno.s, file, NORTH, 'null', states, false), 400], [await send(uno.s, file, 'p:1', mapping, states, false), 400], [await send(uno.s, file, 'a:999', mapping, states, false), 403],
    [await send(due.s, file, 'diretti', mapping, states, false), 403], [await columns(due.s, file, 'diretti'), 403], [await columns(uno.s, file, NORTH, { statusColumn: '99' }), 400]
  ];
  check(refused.every(([r, status]) => r.status === status), 'scelte non valide o affiliazione di altri: rifiutate', JSON.stringify(refused.map(([r]) => [r.status, r.body.error])));
  check(everything() === start, 'dopo i rifiuti non è cambiato niente');

  // ---- Simulazione e aggiornamento ---------------------------------------------------------------------
  const sim = await send(uno.s, file, NORTH, mapping, states, true);
  check(sim.status === 200 && everything() === start, 'simulazione: il database resta com\'era', JSON.stringify(sim.body.error));
  const done = await send(uno.s, file, NORTH, mapping, states, false);
  check(same(sim.body, done.body) && same(counts(done.body), { rows: 16, updated: 5, statusChanges: 3, kept: 2, unchanged: 3, skipped: 8 }), 'aggiornamento: stessi numeri della simulazione', JSON.stringify(counts(done.body)));

  let x = contract(byCode.id);
  check(x.status === 'PAGATO' && x.commission_paid === 1234.5 && x.commission_expected === null && x.payment_date === '2026-05-04' && x.partner_outcome === 'Tutto bene' && x.crm_contract_code === 'ab 12' && x.mandate_id === viaNorth,
    'per codice, senza badare a maiuscole e spazi: stato, esito, provvigione pagata e data', JSON.stringify(x));
  let e = eventsOf(byCode.id);
  check(e.length === 1 && e[0].event_type === 'PAGAMENTO' && e[0].title === 'Aggiornamento pratica: IN_LAVORAZIONE → PAGATO' && e[0].description === 'Aggiornata da Agente uno dal file "report nord.xlsx" (riga 2)' && e[0].created_by_user_id === uno.id, 'un evento in cronologia, con il file', JSON.stringify(e));
  x = contract(byPod.id);
  check(x.status === 'QUALITY_CALL_OTP' && x.crm_contract_code === 'Z-9' && x.commission_expected === 55.3 && x.commission_paid === null, 'per POD: codice aggiunto perché mancava, importo all\'italiana tra le attese', JSON.stringify(x));
  x = contract(final.id);
  check(x.status === 'ATTIVO' && x.commission_paid === 99.9 && x.commission_expected === 30 && x.activation_date === '2026-02-15' && x.expiry_date === '2027-02-15' && same(outcome(done, 4).kept, { from: 'ATTIVO', to: 'PAGATO' }),
    'pratica attiva: lo stato resta e si dice, importi e date si aggiornano', JSON.stringify([x, outcome(done, 4)]));
  x = contract(byHand.id);
  check(x.ko_reason === 'Scritto a mano' && x.partner_outcome === 'Documento scaduto', 'motivo KO scritto a mano: resta, quello del file va nell\'esito', JSON.stringify(x));
  x = contract(ko.id);
  check(x.status === 'KO' && x.ko_reason === 'KO – Documento scaduto' && x.portal_ko_reason === x.ko_reason, 'motivo KO del file scritto dove mancava', JSON.stringify(x));
  check(contract(blank.id).updated_at === 'x' && eventsOf(blank.id).length === 0 && contract(blank.id).payment_date === '2026-02-02', 'celle vuote: niente cancellato, niente scritto');
  check(contract(draft.id).status === 'BOZZA' && contract(draft.id).updated_at === 'x' && same(outcome(done, 8).kept, { from: 'BOZZA', to: 'PAGATO' }), 'bozza: lo stato resta e si dice');
  const why = (row) => outcome(done, row)?.reason || '';
  check(why(9).includes('senza mandato') && why(10).includes('altra affiliazione') && why(12).includes('codice fiscale') && why(13).includes('più pratiche possibili (2)') && why(14).startsWith('nessuna pratica') && why(15) === 'pratica già aggiornata dalla riga 2' && !outcome(done, 16) && why(17).startsWith('riga senza codice'),
    'righe non applicate: ognuna con il suo motivo', JSON.stringify(done.body.outcomes.filter((o) => o.action === 'saltata').map((o) => [o.row, o.reason])));
  check(why(11) === why(14) && !JSON.stringify(done.body).includes('SEGRETO') && outcome(done, 11).name === 'Riga altrui', 'pratica di un altro agente: come se non ci fosse', JSON.stringify(outcome(done, 11)));
  check([noMandate, elsewhere, foreign, holder, twins, twin2].every((d) => contract(d.id).updated_at === 'x' && eventsOf(d.id).length === 0), 'le loro pratiche non sono toccate');

  const before = everything(TABLES);
  const again = await send(uno.s, file, NORTH, mapping, states, false);
  check(same(counts(again.body), { rows: 16, updated: 0, statusChanges: 0, kept: 2, unchanged: 8, skipped: 8 }) && everything(TABLES) === before, 'stesso file una seconda volta: non cambia niente e la cronologia resta uguale', JSON.stringify(counts(again.body)));

  // ---- Abbinamento ricordato ---------------------------------------------------------------------------
  const HEAD2 = ['Stato pratica', 'Codice pratica', 'POD/PDR', 'Città', 'Provvigione', 'Note'];
  const later = csvFile([HEAD2.join(';'), 'LIQUIDATA;X-1;;Roma;10;', 'Sospesa;X-9;;;;'], 'altro.csv');
  const kept = await columns(due.s, later, NORTH);
  check(same(kept.body.mapping, { status: 0, code: 1, pod: 2, commission: 4 }) && same(kept.body.states.map((s) => [s.text, s.known, s.status]), [['LIQUIDATA', true, 'PAGATO'], ['Sospesa', false, 'IN_LAVORAZIONE']]),
    'un altro utente ritrova colonne e stati, anche in un altro ordine; quelli nuovi sono proposte', JSON.stringify(kept.body));
  const wasDirect = await columns(uno.s, later, 'diretti');
  check(wasDirect.body.states[0].known === false && wasDirect.body.states[0].status === '', 'l\'abbinamento vale solo per la sua affiliazione');
  // Una colonna lasciata senza campo non si ripropone; un'intestazione mai vista sì
  const oddFile = csvFile(['Esito partner;Codice pratica;Motivazione;Stato pratica', 'a;X-1;b;KO']);
  await send(due.s, oddFile, NORTH, { code: 1, status: 3 }, { ko: 'KO' }, true);
  check((await columns(due.s, oddFile, NORTH)).body.mapping.outcome === 0, 'la simulazione non ricorda niente');
  const oddDone = await send(due.s, oddFile, NORTH, { code: 1, status: 3 }, { ko: 'INVARIATO' }, false);
  const odd = (await columns(due.s, oddFile, NORTH)).body;
  const fresh = (await columns(due.s, csvFile(['Pratica n.;Numero contratto;Stato', 'x;X-1;KO']), NORTH)).body;
  check(oddDone.body.updated === 0 && odd.mapping.outcome === undefined && odd.states[0].status === 'INVARIATO' && same(fresh.mapping, { code: 1, status: 2 }), 'colonna lasciata fuori: non si ripropone; con altre intestazioni valgono le proposte', JSON.stringify([odd.mapping, odd.states, fresh.mapping]));
  check(contract(foreign.id).status === 'IN_LAVORAZIONE', '«non cambiare lo stato»: la pratica resta com\'è');

  // ---- Fornitori diretti: CSV con altre colonne e altri stati, senza codice ------------------------------
  const D = { mandate_id: direct };
  const light = deal({ name: 'DORO DORA', set: { ...D, commission_expected: 1 } });
  const gas = deal({ pod: '00881234567890', commodity: 'GAS', set: { ...D, commodity: 'GAS' } });
  const old = deal({ pod: 'IT001E30000001', set: { ...D, status: 'SCADUTO' } });
  const renewed = deal({ client: old.client, pod: 'IT001E30000001', set: D });
  const history = deal({ pod: 'IT001E30000002', set: { ...D, operation_type: 'STORICO_BOLLETTA' } });
  const wrongSupplier = deal({ pod: 'IT001E30000003', set: { ...D, supplier_id: beta, supplier_name: 'Beta Luce' } });
  const march = deal({ pod: 'IT001E30000004', set: { ...D, sign_date: '2026-03-01' } });
  const july = deal({ client: march.client, pod: 'IT001E30000004', set: { ...D, sign_date: '2026-07-01' } });
  const coded = deal({ pod: 'IT001E30000005', set: { ...D, crm_contract_code: 'GIA-1', status: 'PAGATO' } });
  const csv = csvFile(['Punto di fornitura;Venditore;Servizio;Avanzamento;Compenso;Stipula;Attivazione;Intestatario',
    `${light.pod};ALFA ENERGIA SPA;Luce;Andata a buon fine;1.250,50;;31/02/2026;Bianchi Piero`, // 2
    '881234567890;Alfa Energia;Gas;In attesa;€ -12,00;;;', // 3
    'IT001E30000001;Alfa Energia;Luce;In attesa;abc;;;', // 4
    'IT001E30000002;Alfa Energia;Luce;In attesa;;;;', // 5
    'IT001E30000003;Alfa Energia;Luce;In attesa;;;;', // 6
    'IT001E30000004;Alfa Energia;Luce;In attesa;7;20/07/2026;;', // 7
    `${light.pod};Alfa Energia;Pay;Andata a buon fine;5;;;`, // 8
    'IT001E30000005;Alfa Energia;Luce;;3;;;' // 9
  ], `${'nome lungo '.repeat(20)}.csv`);
  const dc = await columns(uno.s, csv, 'diretti');
  check(same(dc.body.mapping, { supplier: 1, pod: 0, commodity: 2, activationDate: 6, name: 7, signDate: 5, commission: 4 }) && dc.body.states.length === 0, 'secondo file: altre colonne, stato da indicare', JSON.stringify(dc.body.mapping));
  const ds = await columns(uno.s, csv, 'diretti', { statusColumn: '3' });
  check(same(ds.body.states.map((s) => [s.key, s.rows, s.status]), [['andata a buon fine', 2, ''], ['in attesa', 5, 'IN_LAVORAZIONE']]), 'scelta la colonna dello stato, arrivano i suoi stati', JSON.stringify(ds.body.states));
  const dm = { ...dc.body.mapping, status: 3 };
  const dstates = { 'andata a buon fine': 'DA_FATTURARE', 'in attesa': 'FIRMATO' };
  const dsim = await send(uno.s, csv, 'diretti', dm, dstates, true);
  const dd = await send(uno.s, csv, 'diretti', dm, dstates, false);
  check(same(dsim.body, dd.body) && same(counts(dd.body), { rows: 8, updated: 5, statusChanges: 4, kept: 0, unchanged: 0, skipped: 3 }), 'fornitori diretti: simulazione e aggiornamento uguali', JSON.stringify(dd.body));
  x = contract(light.id);
  check(x.status === 'DA_FATTURARE' && x.commission_expected === 1250.5 && x.activation_date === null && outcome(dd, 2).warnings.length === 2 && outcome(dd, 2).warnings.some((w) => w.includes('31/02/2026')) && outcome(dd, 2).warnings.some((w) => w.includes('Bianchi Piero')),
    'per POD: migliaia e decimali letti, data impossibile detta e non salvata, nome diverso segnalato', JSON.stringify(outcome(dd, 2)));
  check(eventsOf(light.id)[0].description.length < 200, 'nome del file accorciato in cronologia');
  check(contract(gas.id).status === 'FIRMATO' && contract(gas.id).commission_expected === -12, 'PDR senza gli zeri iniziali e importo negativo', JSON.stringify(outcome(dd, 3)));
  check(contract(renewed.id).status === 'FIRMATO' && contract(old.id).status === 'SCADUTO' && contract(renewed.id).commission_expected === null && outcome(dd, 4).warnings[0].includes('abc'), 'la pratica scaduta della stessa fornitura si lascia; importo illeggibile detto e non salvato');
  check([5, 6].every((r) => outcome(dd, r).reason.startsWith('nessuna pratica')) && contract(history.id).updated_at === 'x' && contract(wrongSupplier.id).updated_at === 'x', 'storico da bolletta e altro fornitore: non sono quelle pratiche');
  check(contract(july.id).status === 'FIRMATO' && contract(march.id).updated_at === 'x', 'due pratiche sulla stessa fornitura: sceglie la data firma');
  check(outcome(dd, 8).reason.includes('domiciliazione'), 'riga di sola domiciliazione: la sua provvigione non finisce sulla fornitura');
  check(contract(coded.id).commission_paid === 3 && contract(coded.id).status === 'PAGATO', 'senza stato nella riga, l\'importo di una pratica pagata è pagato');

  // ---- Righe che si contendono una pratica --------------------------------------------------------------
  // Un KO ricaricato: due codici sulla stessa fornitura, la pratica in Wattly non ha ancora il codice
  const redone = deal({ pod: 'IT001E40000001', set: { sign_date: '2026-09-01' } });
  const undated = deal({ pod: 'IT001E40000002' });
  // Una proposta con più forniture: stesso codice, in Wattly c'è solo quella della seconda riga
  const multi = deal({ pod: 'IT001E40000003', set: { crm_contract_code: 'P-1' } });
  const m2 = { code: 0, pod: 1, status: 2, signDate: 3 };
  const rivals = await send(uno.s, csvFile(['Codice;POD;Stato;Data firma', 'R-1;IT001E40000001;KO;01/03/2026', 'R-2;IT001E40000001;Verifica interna;02/09/2026',
    'U-1;IT001E40000002;KO;', 'U-2;IT001E40000002;Verifica interna;', 'P-1;IT001E40000004;KO;', 'P-1;IT001E40000003;Verifica interna;']), NORTH, m2, { ko: 'KO', 'verifica interna': 'QUALITY_CALL_OTP' }, false);
  check(contract(redone.id).crm_contract_code === 'R-2' && contract(redone.id).status === 'QUALITY_CALL_OTP', 'KO ricaricato: vale la riga con la data della pratica, non la prima', JSON.stringify(rivals.body.outcomes));
  check(contract(undated.id).updated_at === 'x' && [4, 5].every((r) => outcome(rivals, r).reason.startsWith('altre righe del file')), 'due codici sulla stessa fornitura senza date: nessuno dei due');
  check(contract(multi.id).status === 'QUALITY_CALL_OTP' && outcome(rivals, 6).reason.startsWith('nel file questo codice è su più POD/PDR'), 'stesso codice su più forniture: ogni riga cerca la sua');

  // Righe dubbie: si elencano e non cambiano niente, nemmeno al secondo caricamento
  const same2 = (o) => { const a = deal({ pod: o.pod, set: o.old }); return [a, deal({ client: a.client, pod: o.pod, set: o.recent })]; };
  const [oldEnded, newOpen] = same2({ pod: 'IT001E60000001', old: { sign_date: '2024-01-10', status: 'SCADUTO' }, recent: { sign_date: '2026-06-01' } });
  const [oldOpen, newOpen2] = same2({ pod: 'IT001E60000002', old: { sign_date: '2024-01-10' }, recent: { sign_date: '2026-06-01' } });
  const farDate = deal({ pod: 'IT001E60000003', set: { sign_date: '2026-06-01' } });
  const equalRows = deal({ pod: 'IT001E60000004' });
  const sameRows = deal({ pod: 'IT001E60000005' });
  const hasCode = deal({ pod: 'IT001E60000006', set: { crm_contract_code: 'D-6' } });
  const noPod = deal({ pod: null, set: { crm_contract_code: 'D-7' } });
  const otherPod = deal({ pod: 'IT001E60000008', set: { crm_contract_code: 'D-8' } });
  const koKept = deal({ set: { crm_contract_code: 'D-9', status: 'KO', ko_reason: 'KO – POD errato', portal_ko_reason: 'KO – POD errato' } });
  const doubtful = csvFile(['Codice;POD;Stato;Data firma;Provvigione',
    ';IT001E60000001;KO;10/01/2024;33', // 2
    ';IT001E60000002;Cessata;10/01/2024;', // 3
    ';IT001E60000003;KO;10/01/2026;', // 4
    ';IT001E60000004;KO;;', // 5
    ';IT001E60000004;Verifica interna;;', // 6
    ';IT001E60000005;KO;;7', // 7
    ';IT001E60000005;KO;;7', // 8
    ';IT001E60000006;KO;;', // 9
    'D-6;IT001E60000006;Verifica interna;;', // 10
    'D-7;IT001E60000071;KO;;', // 11
    'D-7;IT001E60000072;Verifica interna;;', // 12
    'D-8;IT001E60000081;KO;;', // 13
    'D-8;IT001E60000082;Verifica interna;;', // 14
    'D-9;;KO;;' // 15
  ]);
  const doubtStates = { ko: 'KO', cessata: 'CHIUSO', 'verifica interna': 'QUALITY_CALL_OTP' };
  const load = () => send(uno.s, doubtful, NORTH, { code: 0, pod: 1, status: 2, signDate: 3, commission: 4 }, doubtStates, false);
  const d1 = await load();
  const reason = (row) => outcome(d1, row)?.reason || '';
  const untouched = (...list) => list.every((d) => contract(d.id).updated_at === 'x' && eventsOf(d.id).length === 0);
  check(untouched(newOpen) && contract(oldEnded.id).status === 'SCADUTO' && contract(oldEnded.id).commission_expected === 33 && outcome(d1, 2).kept?.from === 'SCADUTO', 'riga con la data della pratica scaduta: vale per quella, non per la nuova', JSON.stringify(outcome(d1, 2)));
  check(untouched(newOpen2) && contract(oldOpen.id).status === 'CHIUSO', 'riga che chiude la pratica vecchia: la nuova non cambia');
  check(untouched(farDate) && reason(4).startsWith('la data firma è 10/01/2026, nella pratica 01/06/2026'), 'stessa fornitura ma date lontane: non è di certo la stessa pratica', reason(4));
  check(untouched(equalRows) && [5, 6].every((r) => reason(r).startsWith('altre righe del file')), 'due righe che non si distinguono: nessuna delle due', reason(5));
  check(contract(sameRows.id).status === 'KO' && contract(sameRows.id).commission_expected === 7 && !outcome(d1, 8), 'due righe che dicono la stessa cosa: si applica');
  check(contract(hasCode.id).status === 'QUALITY_CALL_OTP' && reason(9).startsWith('altre righe del file'), 'la riga con il codice della pratica vale più di quella senza', reason(9));
  check(untouched(noPod, otherPod) && [11, 12, 13, 14].every((r) => reason(r).startsWith('nel file questo codice è su più POD/PDR')), 'codice su più forniture, nessuna della pratica: nessuna riga', reason(11));
  check(untouched(koKept) && contract(koKept.id).ko_reason === 'KO – POD errato', 'KO senza esito nel file: il motivo già scritto non si accorcia', contract(koKept.id).ko_reason);
  const doubtBefore = everything(TABLES);
  const d2 = await load();
  check(d2.body.updated === 0 && everything(TABLES) === doubtBefore, 'righe dubbie caricate due volte: la seconda non cambia niente', JSON.stringify(d2.body.outcomes));

  // In Wattly la fornitura ha già una pratica con un altro codice: quella del file è un'altra
  const taken = deal({ pod: 'IT001E40000005', set: { crm_contract_code: 'C-VECCHIO' } });
  const other = await send(uno.s, csvFile(['Codice;POD;Stato', `C-NUOVO;${taken.pod};KO`]), NORTH, { code: 0, pod: 1, status: 2 }, { ko: 'KO' }, false);
  check(contract(taken.id).updated_at === 'x' && outcome(other, 2).reason.startsWith('nessuna pratica'), 'stessa fornitura ma altro codice: non è quella pratica', JSON.stringify(other.body.outcomes));

  // Riconosciute, ma con date che non tornano: si dice
  const odd1 = deal({ pod: 'IT001E50000001', set: { sign_date: '2026-01-05', expiry_date: '2026-06-30' } });
  const dates = await send(uno.s, csvFile(['POD;Data firma;Data attivazione;Provvigione', `${odd1.pod};01/02/2026;01/10/2026;8`]), NORTH, { pod: 0, signDate: 1, activationDate: 2, commission: 3 }, {}, false);
  const told = outcome(dates, 2).warnings;
  check(contract(odd1.id).activation_date === null && contract(odd1.id).commission_expected === 8 && told.some((w) => w.includes('01/10/2026 è dopo la scadenza')) && told.length === 1, 'attivazione dopo la scadenza non salvata, e si dice', JSON.stringify(told));

  // L'amministratore vede tutte le pratiche; eliminando l'agenzia sparisce anche il suo abbinamento
  const all = await send(A, csvFile(['Codice pratica;Provvigione', 'X-1;20']), NORTH, { code: 0, commission: 1 }, {}, false);
  check(all.body.updated === 1 && contract(foreign.id).commission_expected === 20, 'chi vede tutti i clienti aggiorna anche le pratiche degli agenti');
  const many = csvFile(['Codice pratica;Stato pratica', ...Array.from({ length: 101 }, (_, i) => `Q-${i};valore ${i}`)]);
  check((await columns(uno.s, many, NORTH)).body.tooManyStates && (await send(uno.s, many, NORTH, { code: 0, status: 1 }, {}, true)).body.field === 'status', 'troppi stati diversi: la colonna non è quella giusta');
  const rows = () => sql((db) => db.prepare('SELECT agency_id FROM status_import_mappings ORDER BY agency_id').all().map((r) => r.agency_id));
  const had = rows();
  sql((db) => db.prepare('DELETE FROM agencies WHERE id = ?').run(north));
  check(same(had, [null, north]) && same(rows(), [null]), 'un abbinamento per affiliazione, eliminato con l\'agenzia', JSON.stringify([had, rows()]));
  const en = await uno.s.call('POST', '/api/io/import/status/columns', form(csv, { affiliation: 'a:999' }), { 'X-Wattly-Lang': 'en' });
  check(en.body.error === 'Affiliation not available: choose one from the list', 'messaggi in inglese', en.body.error);

  // Storni: cifra a parte nei tre posti, da modifica a mano, da file e da chi scrive nel database da sé come i moduli
  const { user: third } = (await A.call('POST', '/api/users', { username: 'tre', password: 'AgenteProva2027', fullName: 'Agente tre' })).body;
  const T = session(srv.base, 'StatiTest/1.0');
  await T.login('tre', 'AgenteProva2027', 'AgenteProva2028');
  const east = await agency('Agenzia Est');
  const viaEast = await mandate({ s: T }, { kind: 'AGENZIA', agencyId: east });
  const paidDeal = (amount, pod) => deal({ agent: third.id, pod, set: { mandate_id: viaEast, status: 'PAGATO', commission_paid: amount, payment_date: '2026-03-01' } });
  const [manual, fromFile, bySql, stays] = [paidDeal(100, 'IT001E60000001'), paidDeal(50, 'IT001E60000002'), paidDeal(30, 'IT001E60000003'), paidDeal(11, 'IT001E60000004')];
  const euro = (n) => Math.round(Number(n) * 100) / 100;
  /** [pagato, stornato, perse per KO] in Provvigioni, Riepilogo e Affiliazioni. */
  const figures = async () => {
    const t = (await T.call('GET', '/api/portal/commissions')).body.totals;
    const k = (await T.call('GET', '/api/dashboard')).body.kpis;
    const f = (await T.call('GET', '/api/mandates/affiliations')).body.total;
    return [[t.pagate, t.storni, t.perseKo], [k.commissionPaid, k.commissionReversed], [f.paid?.amount, f.reversed?.amount, f.ko?.amount]].map((x) => x.map((n) => (n === undefined ? n : euro(n))));
  };
  const expected = (paid, reversed, ko = 0) => [[paid, reversed, ko], [paid, reversed], [paid, reversed, ko]];
  check(same(await figures(), expected(191, 0)), 'storni: all\'inizio tutto pagato', JSON.stringify(await figures()));
  const put = (id, body) => T.call('PUT', `/api/contracts/${id}`, body);
  const today = sql((db) => db.prepare("SELECT date('now', 'localtime') AS d").get().d);
  await put(manual.id, { status: 'KO' });
  check(same(await figures(), expected(91, 100)) && contract(manual.id).commission_reversed === 100 && contract(manual.id).reversal_date === today, 'storni: stato cambiato a mano', JSON.stringify([await figures(), contract(manual.id)]));
  const reversedFile = csvFile(['POD;Stato;Provvigione', `${fromFile.pod};Pagato - stornato;-50`]);
  const meaning = proposed(await columns(T, reversedFile, `a:${east}`))[1];
  const sent = await send(T, reversedFile, `a:${east}`, { pod: 0, status: 1, commission: 2 }, meaning, false);
  check(sent.body.updated === 1 && same(await figures(), expected(41, 150)), 'storni: da file, importo positivo', JSON.stringify([sent.body, await figures()]));
  const offered = await columns(T, csvFile(['POD;Stato', 'x;Disdetta', 'y;Cessato', 'z;Storno provvigione', 'w;Periodo di recesso']), `a:${east}`);
  check(same(offered.body.states.map((s) => s.status), ['KO', 'KO', 'KO', 'IN_LAVORAZIONE']), 'storni: significato proposto per gli stati del file', JSON.stringify(offered.body.states));
  // Come un modulo: riga del portale e stato della pratica scritti nel database
  sql((db) => {
    const portal = Number(db.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('storni', 'Portale Storni', 'https://example.com', 'solo-link', '{}', 1, 'x', 'x')").run().lastInsertRowid);
    const line = db.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_id, stato, tipologia, gestore, ragione_sociale, provvigione, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, 'Luce', 'Alfa Energia', 'CLIENTE PORTALE', ?, 'x', 'x')");
    for (const [key, c, state, amount] of [['s1', bySql.id, 'Pagato - stornato', -30], ['s2', null, 'Stornato', -7], ['s3', null, 'Recesso cliente', 5], ['s4', null, 'Stato misterioso', 3]]) line.run(portal, third.id, key, c, state, amount);
    db.prepare("UPDATE contracts SET status = 'KO', updated_at = 'y' WHERE id = ?").run(bySql.id);
  });
  check(same(await figures(), expected(11, 187, 5)) && contract(bySql.id).commission_reversed === 30, 'storni: scritti come da un modulo, ogni pratica contata una volta', JSON.stringify(await figures()));
  const page = (await T.call('GET', '/api/portal/commissions')).body;
  check(page.totals.inLavorazione === 3 && same(page.unknownStates, [{ stato: 'Stato misterioso', righe: 1 }]) && page.reversals.length === 4 && page.reversals.every((r) => r.importo > 0 && r.cliente),
    'storni: elenco con importi positivi, stato non riconosciuto segnalato e contato in lavorazione', JSON.stringify(page));
  check((await uno.s.call('GET', '/api/portal/commissions')).body.unknownStates.length === 0, 'stati non riconosciuti: ogni agente vede solo i suoi');
  const inPortal = (await T.call('GET', '/api/portal/contracts?group=storno')).body;
  check(inPortal.counts.storno === 2 && inPortal.rows.length === 2, 'righe del portale: gruppo Storni', JSON.stringify(inPortal.counts));
  const csvOut = await T.call('GET', '/api/io/export/csv');
  check(String(csvOut.body).includes('"Storno";"Data_Storno"') && String(csvOut.body).includes(`"100";"${today}"`), 'storni: nell\'esportazione', String(csvOut.body).slice(0, 400));
  await put(manual.id, { status: 'PAGATO' });
  check(same(await figures(), expected(111, 87, 5)) && contract(manual.id).commission_reversed === null && contract(manual.id).reversal_date === null, 'storni: tornata pagata, lo storno sparisce', JSON.stringify(await figures()));
  const reversalRefused = await put(manual.id, { commissionReversed: 10 });
  const noAmount = await put(stays.id, { status: 'KO', commissionPaid: 11, reversalDate: '2026-04-01', commissionReversed: '' });
  const words = await put(fromFile.id, { commissionReversed: 'tanti' });
  check(reversalRefused.status === 400 && reversalRefused.body.field === 'commissionReversed' && noAmount.status === 400 && noAmount.body.field === 'commissionReversed' && words.status === 400 && words.body.field === 'commissionReversed',
    'storni: importo e data controllati, con il campo', JSON.stringify([reversalRefused.body, noAmount.body, words.body]));
  await put(fromFile.id, { commissionReversed: -20, reversalDate: '10/04/2026' });
  check(contract(fromFile.id).commission_reversed === 20 && contract(fromFile.id).reversal_date === '2026-04-10' && same(await figures(), expected(141, 57, 5)), 'storni: corretti a mano, il resto è pagato', JSON.stringify([contract(fromFile.id), await figures()]));
  const listed = async (id) => (await T.call('GET', '/api/contracts')).body.contracts.find((k) => k.id === id);
  const both = await listed(fromFile.id);
  check(same([both.reversal?.reversed, both.reversal?.paid, both.commissionPaid], [20, 30, 50]) && (await listed(stays.id)).reversal === null, 'storni: in Contratti la parte ripresa e il resto', JSON.stringify(both));
  // Storno di una parte da file: conta l'importo del file, senza importo tutto il pagato
  const [part, whole] = [paidDeal(70, 'IT001E60000005'), paidDeal(9, 'IT001E60000006')];
  const partial = await send(T, csvFile(['POD;Stato;Provvigione', `${part.pod};Pagato - stornato;-30`, `${whole.pod};Pagato - stornato;`]), `a:${east}`, { pod: 0, status: 1, commission: 2 }, meaning, false);
  check(partial.body.updated === 2 && contract(part.id).commission_reversed === 30 && contract(part.id).reversal_date === today && contract(part.id).commission_paid === 70 && contract(whole.id).commission_reversed === 9
    && same(await figures(), expected(181, 96, 5)), 'storni: da file, solo la parte ripresa', JSON.stringify([partial.body, contract(part.id), await figures()]));
  const partCsv = String((await T.call('GET', '/api/io/export/csv')).body).split('\n').find((l) => l.includes(part.pod));
  check(/"70"/.test(partCsv) && partCsv.includes(`"30";"${today}"`), 'storni: nell\'esportazione pagato e parte ripresa', partCsv);
  sql((db) => db.prepare('DELETE FROM contracts WHERE id IN (?, ?)').run(part.id, whole.id));
  await put(fromFile.id, { commissionReversed: '' });
  check(contract(fromFile.id).commission_reversed === null && contract(fromFile.id).reversal_date === null && same(await figures(), expected(111, 37, 5)), 'storni: tolti a mano', JSON.stringify(await figures()));
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'STATI DA FILE E2E: TUTTO OK' : 'STATI DA FILE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
