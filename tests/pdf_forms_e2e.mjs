// Scheda raccolta dati (modulo PDF universale): andata e ritorno completo, per privati e aziende.
// valori del modulo → import (crea cliente e utenze) → precompilazione → PDF compilato → rilettura del PDF → aggiornamento.
// Cartella dati temporanea con i soli modelli PDF: nessun dato reale. Uso (da app/): node tests/pdf_forms_e2e.mjs [file.json]
// Con un file come argomento salva tutte le risposte: utile per confrontare il comportamento prima e dopo una modifica.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { adminSession, APP, checker, removeData, requireServer, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const { computeCF } = await import('../shared/src/validators.ts');
const { getDocument } = await import(pathToFileURL(requireServer.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);

const dumpFile = process.argv[2];
const DATA = tempDataDir('wattly_pdfforms_', { withTemplates: true });
let srv = startServer(DATA, 3413);
const c = checker();
const { check } = c;
const dump = {};

const privati = {
  values: {
    cognome: 'ROSSI', nome: 'MARIO', codice_fiscale: computeCF('Rossi', 'Mario', 'M', '1980-01-01', 'F205'),
    nascita_gg: '01', nascita_mm: '01', nascita_aaaa: '1980', luogo_nascita: 'MILANO', prov_nascita: 'MI',
    email: 'mario@example.test', cellulare: '3331234567', telefono_fisso: '0376123456',
    num_documento: 'CA12345AB', emesso_da: 'COMUNE', rilascio_gg: '05', rilascio_mm: '03', rilascio_aaaa: '2022', scadenza_gg: '01', scadenza_mm: '01', scadenza_aaaa: '2032',
    residenza_via: 'VIA ROMA', residenza_civ: '10', residenza_cap: '46100', residenza_comune: 'MANTOVA', residenza_prov: 'MN',
    iban: 'IT60X0542811101000000123456', cittadinanza: 'ITALIANA', note: 'Nota di prova',
    fornitura_via: 'VIA VERDI', fornitura_civ: '2', fornitura_scala_int: 'A/3', fornitura_cap: '37100', fornitura_comune: 'VERONA', fornitura_prov: 'VR',
    catasto_foglio: '12', catasto_particella: '345', catasto_subalterno: '6',
    luce_pod: 'IT001E12345678', luce_fornitore_uscente: 'FORNITORE A', luce_potenza_imp: '3', luce_pot_disp: '3.3', luce_consumo_annuo: '2700', luce_spesa_annua: '650', luce_distributore: 'DISTRIBUTORE A',
    gas_pdr: '00881234567890', gas_fornitore_uscente: 'FORNITORE B', gas_consumo_annuo: '900', gas_spesa_annua: '880', gas_lettura: '1234', gas_matricola: 'MAT123', gas_distributore: 'DISTRIBUTORE B', gas_remi: '34567800', gas_profilo_prelievo: 'C1A1'
  },
  checkboxes: {
    fornitura_luce: true, fornitura_gas: true, sesso_m: true, doc_ci: true, pag_sdd: true, bolletta_web: true, cc_stesso_cliente: true, contatto_appuntamento: true,
    consenso_privacy: true, consenso_marketing: true, titolo_affitto: true, luce_dom_res: true, luce_bt_230: true, luce_monofase: true, luce_mercato_libero: true,
    gas_dom_res: true, gas_mercato_vuln: true, gas_uso_risc: true, gas_uso_cottura: true
  }
};
const business = {
  values: {
    ragione_sociale: 'PROVA SRL', partita_iva: '12345678903', cf_azienda: '12345678903', codice_ateco: '47.11', codice_sdi: 'ABC1234', pec_aziendale: 'prova@pec.test',
    email_amm: 'amm@example.test', tel_aziendale: '0376654321', referente_operativo: 'ANNA BIANCHI', visura_gg: '10', visura_mm: '06', visura_aaaa: '2026', rea_number: 'MN-123456',
    rapp_cognome: 'BIANCHI', rapp_nome: 'ANNA', rapp_cf: computeCF('Bianchi', 'Anna', 'F', '1975-05-10', 'L736'), rapp_cellulare: '3337654321',
    rapp_nascita_gg: '10', rapp_nascita_mm: '05', rapp_nascita_aaaa: '1975', rapp_luogo_nascita: 'VENEZIA', rapp_prov_nascita: 'VE', rapp_num_doc: 'AA1234567', rapp_emesso_da: 'QUESTURA',
    rapp_res_via: 'VIA DEI MILLE', rapp_res_civ: '12/B', rapp_res_cap: '30121', rapp_res_comune: 'VENEZIA', rapp_res_prov: 'VE',
    sede_legale_via: 'VIA MILANO', sede_legale_civ: '5', sede_legale_cap: '46100', sede_legale_comune: 'MANTOVA', sede_legale_prov: 'MN', iban_aziendale: 'IT60X0542811101000000123456',
    sede_forn_via: 'VIA PO', sede_forn_civ: '7', sede_forn_cap: '37100', sede_forn_comune: 'VERONA', sede_forn_prov: 'VR', catasto_fg: '1', catasto_part: '2', catasto_sub: '3',
    luce_pod: 'IT001E87654321', luce_fornitore_uscente: 'FORNITORE A', luce_pot_imp: '10', luce_pot_disp: '11', luce_consumo_annuo: '15000', luce_spesa_annua: '4200',
    gas_pdr: '00889876543210', gas_fornitore_uscente: 'FORNITORE B', gas_consumo_annuo: '5000', gas_matricola: 'MAT999', gas_classe_calibro: 'G6', gas_distributore_remi: 'DISTRIBUTORE B / 34567800', gas_lettura: '55', gas_profilo_prelievo: 'T2E1'
  },
  checkboxes: {
    fornitura_luce: true, fornitura_gas: true, fg_srl_spa: true, accise_si: true, iva_agevolata: true, timbro_disponibile: true, qual_legale_rapp: true, rapp_sesso_f: true, rapp_doc_passaporto: true,
    pag_sdd: true, bolletta_solo_sdi: true, cc_azienda_societa: true, contatto_cliente: true, consenso_privacy: true, titolo_locazione: true,
    luce_utenza_bta: true, luce_bt_400: true, luce_trifase: true, luce_mercato_stg: true, gas_utenza_comm: true, gas_uso_proc: true
  }
};

/** Campi inviati che non tornano uguali (confronto per testo). */
const diff = (sent, got) => Object.entries(sent).filter(([k, v]) => String(got[k] ?? '').toUpperCase() !== String(v).toUpperCase()).map(([k, v]) => `${k}: ${v} → ${got[k]}`);

try {
  await srv.ready();
  const A = await adminSession(srv.base, 'PdfForms/1.0');

  for (const [mode, data] of Object.entries({ privati, business })) {
    const d = (dump[mode] = {});
    const imp = await A.call('POST', '/api/pdf-forms/import', { mode, ...data });
    check(imp.status === 201 && imp.body.created && imp.body.supplyPoints.length === 2, `${mode}: import crea cliente e due utenze`, JSON.stringify(imp.body).slice(0, 200));
    d.import = imp.body;
    const id = imp.body.client.id;

    const pre = (await A.call('GET', `/api/pdf-forms/prefill/${id}?supplierName=Fornitore&offerName=Offerta`)).body;
    d.prefill = pre;
    check(pre.mode === mode, `${mode}: tipo di modulo riconosciuto`);
    const dv = diff(data.values, pre.values);
    check(dv.length === 0, `${mode}: precompilazione uguale ai valori importati`, dv.join('; '));
    const dc = diff(data.checkboxes, pre.checkboxes);
    check(dc.length === 0, `${mode}: caselle uguali a quelle importate`, dc.join('; '));
    check(pre.values.fornitore_destinazione === 'Fornitore' && pre.values.offerta_tariffa === 'Offerta', `${mode}: fornitore e offerta nella precompilazione`);

    const gen = await A.call('POST', '/api/pdf-forms/generate', { mode, values: pre.values, checkboxes: pre.checkboxes, saveToClientId: id, attachToClient: true });
    check(gen.status === 200 && Buffer.isBuffer(gen.body) && gen.body.subarray(0, 5).toString() === '%PDF-', `${mode}: PDF compilato`, gen.status);
    const detail = (await A.call('GET', `/api/clients/${id}`)).body;
    d.detail = detail;
    check(detail.media.some((m) => m.category === 'MODULO_UNIVERSALE_PDF') && detail.supplyPoints.length === 2, `${mode}: PDF allegato, nessuna utenza doppia`);

    const fd = new FormData();
    fd.append('file', new Blob([gen.body], { type: 'application/pdf' }), 'modulo.pdf');
    const par = await A.call('POST', '/api/pdf-forms/parse', fd);
    d.parse = par.body;
    check(par.status === 200 && par.body.mode === mode, `${mode}: PDF riletto`, par.status);
    const dp = diff(data.values, par.body.values || {});
    check(dp.length === 0, `${mode}: valori riletti dal PDF uguali`, dp.join('; '));
    check((par.body.matchedClients || []).some((m) => m.id === id), `${mode}: cliente già presente riconosciuto`);

    const upd = await A.call('POST', '/api/pdf-forms/import', { mode, values: { ...data.values, note: 'Nota aggiornata' }, checkboxes: data.checkboxes, targetClientId: id });
    d.update = upd.body;
    check(upd.status === 200 && !upd.body.created && upd.body.client.notes === 'NOTA AGGIORNATA' && upd.body.supplyPoints.length === 2, `${mode}: aggiornamento della scheda esistente`, JSON.stringify(upd.body).slice(0, 200));

    const blank = await A.call('GET', `/api/pdf-forms/templates/${mode}/blank`);
    check(blank.status === 200, `${mode}: modulo vuoto scaricabile`);
  }

  // Un modulo stampato prima della riga di residenza del rappresentante non ha quei campi: la residenza in scheda resta
  const company = dump.business.import.client;
  const oldValues = Object.fromEntries(Object.entries(business.values).filter(([k]) => !k.startsWith('rapp_res_')));
  const fromOld = (await A.call('POST', '/api/pdf-forms/import', { mode: 'business', values: oldValues, checkboxes: business.checkboxes, targetClientId: company.id })).body.client;
  const home = (x) => [x.rappResVia, x.rappResCiv, x.rappResCap, x.rappResComune, x.rappResProv].join('|');
  check(home(company) === 'VIA DEI MILLE|12/B|30121|VENEZIA|VE' && home(fromOld) === home(company), 'residenza del rappresentante: salvata, e tenuta con un modulo di prima', `${home(company)} → ${home(fromOld)}`);

  // Un modulo senza una casella (di prima, o dati parziali) non toglie quello che la scheda ha; la casella presente e vuota sì
  const flags = {
    privati: { consensoMarketing: 'consenso_marketing', consensoProfilazione: 'consenso_profilazione', rinunciaRipensamento: 'rinuncia_ripensamento', consensoPrivacy: 'consenso_privacy', fatturazioneDiversa: 'fatturazione_diversa', tesseraSanitariaFlag: 'tessera_sanitaria_si', vulnerabileFlag: 'vulnerabile_si', bonusSocialeFlag: 'bonus_sociale_si', delegatoFlag: 'delegato_si' },
    business: { acciseAgevolate: 'accise_si', referenteInVisura: 'referente_in_visura', timbroDisponibile: 'timbro_disponibile', condominioConAmm: 'condominio_con_amm' }
  };
  for (const [mode, map] of Object.entries(flags)) {
    const { id } = dump[mode].import.client;
    const again = async (checkboxes) => (await A.call('POST', '/api/pdf-forms/import', { mode, values: mode === 'privati' ? privati.values : business.values, checkboxes, targetClientId: id, esecuzioneDalModulo: true })).body.client;
    const read = (x) => [...Object.keys(map).map((k) => `${k}=${Boolean(x[k])}`), ...(mode === 'business' ? [x.regimeIva] : [])].join();
    const all = (v) => Object.fromEntries([...Object.values(map), ...(mode === 'business' ? ['iva_agevolata'] : [])].map((k) => [k, v]));
    const set = read(await again(all(true)));
    const missing = read(await again({}));
    check(missing === set && !set.includes('=false'), `${mode}: caselle che il modulo non ha, la scheda resta`, `${set} → ${missing}`);
    const off = read(await again(all(false)));
    check(!off.includes('=true') && !off.includes('AGEVOLATA'), `${mode}: caselle presenti e vuote, si tolgono`, off);
    // Come prima, per le prove che seguono
    await again(mode === 'privati' ? privati.checkboxes : business.checkboxes);
  }

  // Il modulo di una pratica torna su un cliente che ha già i suoi valori: restano, salvo scelta di quelli del modulo
  const owner = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'VILLA', nome: 'SARA', modalitaContatto: 'APPUNTAMENTO' })).body.client;
  const give = async (checkboxes, extra = {}) => { const x = (await A.call('POST', '/api/pdf-forms/import', { mode: 'privati', values: {}, checkboxes, targetClientId: owner.id, ...extra })).body.client; return `${x.modalitaContatto} ${x.rinunciaRipensamento}`; };
  const door = { contatto_porta: true, rinuncia_ripensamento: true };
  const picked = [await give(door), await give(door, { contattoDalModulo: true }), await give(door, { esecuzioneDalModulo: true }), await give({ contatto_cliente: true, rinuncia_ripensamento: false })];
  check(picked.join(' / ') === 'APPUNTAMENTO false / PORTA_A_PORTA false / PORTA_A_PORTA true / PORTA_A_PORTA true', 'import su un cliente: tipo di contatto ed esecuzione anticipata restano, salvo scelta', picked.join(' / '));
  const blankOwner = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'VILLA', nome: 'UGO' })).body.client;
  const first = (await A.call('POST', '/api/pdf-forms/import', { mode: 'privati', values: {}, checkboxes: door, targetClientId: blankOwner.id })).body.client;
  check(first.modalitaContatto === 'PORTA_A_PORTA' && !first.rinunciaRipensamento, 'cliente senza tipo di contatto: si prende quello del modulo', `${first.modalitaContatto} ${first.rinunciaRipensamento}`);

  // Importare il file PDF stesso, senza valori: si leggono dal PDF
  const gen2 = await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: { cognome: 'VERDI', nome: 'CARLA' }, checkboxes: { sesso_f: true } });
  const fd2 = new FormData();
  fd2.append('file', new Blob([gen2.body], { type: 'application/pdf' }), 'verdi.pdf');
  const viaFile = await A.call('POST', '/api/pdf-forms/import', fd2);
  check(viaFile.status === 201 && viaFile.body.client.displayName === 'VERDI CARLA' && viaFile.body.client.sesso === 'F', 'import diretto del file PDF', JSON.stringify(viaFile.body).slice(0, 200));
  dump.viaFile = viaFile.body;

  // Audit 21/12/2026: salvare la scheda dal modulo non deve rovinare dati già presenti
  const save = (id, mode, values, checkboxes = {}, extra = {}) => A.call('POST', '/api/pdf-forms/generate', { mode, values, checkboxes, saveToClientId: id, ...extra });
  const detailOf = async (id) => (await A.call('GET', `/api/clients/${id}`)).body;
  const supply = (d, commodity) => d.supplyPoints.filter((s) => s.commodity === commodity);
  const place = (s) => [s.via, s.civico, s.cap, s.comune].map((x) => x || '').join('|');
  const cid = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'NERI', nome: 'LUCIA', residenzaVia: 'VIA ROMA', residenzaCiv: '10', residenzaCap: '46100', residenzaComune: 'MANTOVA', residenzaProv: 'MN' })).body.client.id;
  await A.call('POST', '/api/supply-points', { clientId: cid, commodity: 'LUCE', code: 'IT001E11112222', indirizzoUgualePrincipale: true, mercatoAttuale: 'STG' });
  await A.call('POST', '/api/supply-points', { clientId: cid, commodity: 'GAS', code: '00881111222233', indirizzoUgualePrincipale: false, via: 'VIA PO', civico: '7', cap: '20100', comune: 'MILANO', provincia: 'MI', mercatoAttuale: 'TUTELA' });
  let pf = (await A.call('GET', `/api/pdf-forms/prefill/${cid}`)).body;
  check(pf.checkboxes.fornitura_uguale_res && pf.values.fornitura_via === 'VIA ROMA', 'fornitura uguale alla residenza nella precompilazione');
  const special = 'Dall’ufficio – “prova” 5 € $& $1 (x)';
  const g1 = await save(cid, 'privati', { ...pf.values, luce_consumo_annuo: '3.200', luce_spesa_annua: '1.234,50', luce_potenza_imp: '4,5', note: special }, pf.checkboxes);
  let det = await detailOf(cid);
  let [L, G1] = [supply(det, 'LUCE'), supply(det, 'GAS')];
  check(place(G1[0]) === 'VIA PO|7|20100|MILANO', 'il gas a un altro indirizzo resta al suo posto', place(G1[0]));
  check(L[0].indirizzoUgualePrincipale && !L[0].via, 'uguale alla residenza: indirizzo non copiato sull\'utenza', place(L[0]));
  check(L[0].consumoAnnuo === 3200 && L[0].spesaAnnua === 1234.5 && L[0].potenzaImpegnataKw === 4.5, 'numeri scritti all\'italiana', [L[0].consumoAnnuo, L[0].spesaAnnua, L[0].potenzaImpegnataKw]);
  check(L[0].mercatoAttuale === 'STG' && G1[0].mercatoAttuale === 'TUTELA', 'mercato STG e tutela non cambiano da soli', `${L[0].mercatoAttuale} ${G1[0].mercatoAttuale}`);
  const fd3 = new FormData();
  fd3.append('file', new Blob([g1.body], { type: 'application/pdf' }), 'note.pdf');
  const back = (await A.call('POST', '/api/pdf-forms/parse', fd3)).body;
  check(back.values.note === special, 'caratteri tipografici e $ nel PDF', back.values.note);
  // Gli stessi testi letti da un lettore PDF, che non usa Windows-1252; l'accento scritto come segno a parte diventa una lettera
  const typed = { note: special, cognome: 'D’AMICO', nome: 'ŽELJKO', luogo_nascita: 'FORLI\u0300' };
  const shownPdf = await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: typed, checkboxes: {} });
  const reader = getDocument({ data: new Uint8Array(shownPdf.body), verbosity: 0 });
  const fields = await (await reader.promise).getFieldObjects();
  await reader.destroy();
  const wrongText = diff({ ...typed, luogo_nascita: 'FORLÌ' }, Object.fromEntries([...fields].map(([k, [x]]) => [k, x.value])));
  check(wrongText.length === 0, 'un lettore PDF mostra i testi come sono stati scritti', wrongText.join('; '));
  await A.call('PUT', `/api/clients/${cid}`, { residenzaVia: 'VIA NUOVA' });
  pf = (await A.call('GET', `/api/pdf-forms/prefill/${cid}`)).body;
  check(pf.values.fornitura_via === 'VIA NUOVA', 'la fornitura segue la residenza cambiata', pf.values.fornitura_via);

  await save(cid, 'privati', { ...pf.values, luce_pod: 'IT001E33334444', fornitura_via: 'VIA GARDA', fornitura_civ: '3', fornitura_cap: '37100', fornitura_comune: 'VERONA', fornitura_prov: 'VR' }, { ...pf.checkboxes, fornitura_uguale_res: false });
  det = await detailOf(cid);
  L = supply(det, 'LUCE');
  check(L.length === 2 && L[0].code === 'IT001E11112222' && !L[0].via && L[1].code === 'IT001E33334444' && place(L[1]) === 'VIA GARDA|3|37100|VERONA', 'un POD diverso è un\'utenza in più, quella di prima resta', L.map((s) => `${s.code} ${place(s)}`).join(' / '));

  const rev = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'GALLI', nome: 'ANNA', displayName: 'ANNA GALLI' })).body.client;
  const pr = (await A.call('GET', `/api/pdf-forms/prefill/${rev.id}`)).body;
  await save(rev.id, 'privati', pr.values, pr.checkboxes);
  const same = (await detailOf(rev.id)).client;
  check(same.displayName === 'ANNA GALLI' && !same.ccIntestatarioNome, 'salvare senza modifiche non cambia il nome in elenco', `${same.displayName} ${same.ccIntestatarioNome}`);

  // Modulo aperto da una pratica: tipo di contatto ed esecuzione anticipata sono i suoi, e la scheda cliente tiene i propri
  const deal = async (x) => (await A.call('POST', '/api/contracts', { clientId: rev.id, supplierName: 'FORNITORE A', commodity: 'LUCE', ...x })).body.contract.id;
  await A.call('PUT', `/api/clients/${rev.id}`, { modalitaContatto: 'APPUNTAMENTO', rinunciaRipensamento: false });
  const sheet = async (id) => (await A.call('GET', `/api/pdf-forms/prefill/${rev.id}${id ? `?contractId=${id}` : ''}`)).body;
  const ticked = ({ checkboxes: b }) => ['contatto_appuntamento', 'contatto_porta', 'contatto_cliente', 'rinuncia_ripensamento'].filter((x) => b[x]).join();
  const deals = [null, await deal({ contactType: 'VISITA_NON_RICHIESTA', earlyExecution: true }), await deal({ contactType: 'VISITA_RICHIESTA', earlyExecution: false }), await deal({ contactType: 'UFFICIO', earlyExecution: true }), await deal({ contactType: null, earlyExecution: null })];
  const boxes = [];
  for (const id of deals) boxes.push(ticked(await sheet(id)));
  check(boxes.join(' / ') === 'contatto_appuntamento / contatto_porta,rinuncia_ripensamento / contatto_cliente / rinuncia_ripensamento / contatto_appuntamento', 'modulo di una pratica: le sue caselle, o quelle del cliente se mancano', boxes.join(' / '));
  // Pratica nata prima che il cliente lo chiedesse: vale il sì arrivato dopo sulla scheda; un «no» scritto nella pratica resta
  const [unsaid, refused] = [await deal({}), await deal({ earlyExecution: false })];
  const asked = async () => `${ticked(await sheet(unsaid))} / ${ticked(await sheet(refused))}`;
  const askedBefore = await asked();
  await A.call('PUT', `/api/clients/${rev.id}`, { rinunciaRipensamento: true });
  const askedAfter = await asked();
  await A.call('PUT', `/api/clients/${rev.id}`, { rinunciaRipensamento: false });
  check(askedBefore === 'contatto_appuntamento / contatto_appuntamento' && askedAfter === 'contatto_appuntamento,rinuncia_ripensamento / contatto_appuntamento', 'esecuzione anticipata chiesta dopo la pratica: il modulo la riporta, salvo un no nella pratica', `${askedBefore} → ${askedAfter}`);
  const ownChoices = async () => { const { client } = await detailOf(rev.id); return `${client.modalitaContatto} ${client.rinunciaRipensamento}`; };
  const doorSheet = await sheet(deals[1]);
  await save(rev.id, 'privati', doorSheet.values, doorSheet.checkboxes, { contractId: deals[1] });
  const choices = [await ownChoices()];
  // Casella sbagliata, poi corretta: la scheda cliente non cambia né prima né dopo
  for (const x of [{ contatto_porta: false, contatto_cliente: true, rinuncia_ripensamento: false }, {}]) {
    await save(rev.id, 'privati', doorSheet.values, { ...doorSheet.checkboxes, ...x }, { contractId: deals[1] });
    choices.push(await ownChoices());
  }
  check(choices.every((x) => x === 'APPUNTAMENTO false'), 'salvare il modulo di una pratica: la scheda cliente tiene i suoi valori', choices.join(' / '));
  // Anche generando il PDF senza pratica: tipo di contatto ed esecuzione anticipata restano, salvo scelta esplicita
  await save(rev.id, 'privati', doorSheet.values, doorSheet.checkboxes);
  const genPicked = [await ownChoices()];
  await save(rev.id, 'privati', doorSheet.values, doorSheet.checkboxes, { contattoDalModulo: true });
  genPicked.push(await ownChoices());
  await save(rev.id, 'privati', doorSheet.values, doorSheet.checkboxes, { esecuzioneDalModulo: true });
  genPicked.push(await ownChoices());
  await save(rev.id, 'privati', doorSheet.values, { ...doorSheet.checkboxes, contatto_porta: false, contatto_cliente: true, rinuncia_ripensamento: false });
  genPicked.push(await ownChoices());
  check(genPicked.join(' / ') === 'APPUNTAMENTO false / PORTA_A_PORTA false / PORTA_A_PORTA true / PORTA_A_PORTA true', 'generazione PDF senza pratica: tipo di contatto ed esecuzione anticipata restano, salvo scelta', genPicked.join(' / '));
  const blankGen = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'GALLI', nome: 'IVO' })).body.client;
  await save(blankGen.id, 'privati', {}, door);
  const blankAfter1 = (await detailOf(blankGen.id)).client;
  check(blankAfter1.modalitaContatto === 'PORTA_A_PORTA' && !blankAfter1.rinunciaRipensamento, 'generazione PDF su cliente senza tipo di contatto: prende solo il tipo di contatto', `${blankAfter1.modalitaContatto} ${blankAfter1.rinunciaRipensamento}`);
  await save(blankGen.id, 'privati', {}, door, { esecuzioneDalModulo: true });
  const blankAfter2 = (await detailOf(blankGen.id)).client;
  check(blankAfter2.rinunciaRipensamento === true, 'generazione PDF con esecuzioneDalModulo: aggiorna esecuzione anticipata', String(blankAfter2.rinunciaRipensamento));
  const foreign = await A.call('GET', `/api/pdf-forms/prefill/${cid}?contractId=${deals[1]}`);
  check(foreign.status === 400, 'modulo con la pratica di un altro cliente: rifiutato', foreign.status);

  const wrong = await save(cid, 'business', { ragione_sociale: 'ALTRA SRL' });
  check(wrong.status === 400 && /cliente privato/.test(wrong.body.error), 'modulo aziende su un cliente privato: rifiutato', JSON.stringify(wrong.body).slice(0, 160));
  check((await A.call('POST', '/api/pdf-forms/import', { mode: 'business', values: { ragione_sociale: 'ALTRA SRL' }, checkboxes: {}, targetClientId: cid })).status === 400, 'anche dall\'import');
  const before = (await detailOf(cid));
  const only = await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: { cognome: 'ALTRO' }, checkboxes: {}, attachToClient: true, attachClientId: cid });
  const after = await detailOf(cid);
  check(only.status === 200 && after.media.length === before.media.length + 1 && after.client.cognome === 'NERI', 'copia tra gli allegati senza aggiornare la scheda');

  // PDF che non si può fare (manca il modello): nessun salvataggio nella scheda né nelle forniture
  const template = path.join(DATA, 'templates', 'modulo-privati-luce-gas-v3.pdf');
  const state = async () => { const d = await detailOf(cid); return JSON.stringify([d.client.notes, d.supplyPoints.map((s) => s.code), d.media.length, d.timeline.length]); };
  const kept = await state();
  fs.renameSync(template, `${template}.via`);
  const noPdf = await save(cid, 'privati', { ...pf.values, note: 'Da non salvare', luce_pod: 'IT001E99990000' }, pf.checkboxes, { attachToClient: true });
  fs.renameSync(`${template}.via`, template);
  check(noPdf.status === 404 && (await state()) === kept, 'PDF non fatto: la scheda resta com\'era', `${noPdf.status} ${kept} → ${await state()}`);

  // Parti compresse di un PDF caricato: fino a 64 MB in tutto si leggono, oltre si ignorano (pochi KB non diventano gigabyte)
  const pdfOf = (...parts) => Buffer.concat([Buffer.from('%PDF-1.7\n'), ...parts, Buffer.from('%%EOF\n')]);
  const field = (name, value) => `<< /FT /Tx /T (${name}) /V (${value}) >>`;
  const deflated = (id, body) => zlib.deflateSync(Buffer.from(`${id} 0 ${body}`));
  const part = (stm, id, data) => Buffer.concat([Buffer.from(`${stm} 0 obj\n<< /Type /ObjStm /N 1 /First ${`${id} 0 `.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream\nendobj\n')]);
  const compressed = (padding) => pdfOf(part(1, 900, deflated(900, field('cognome', 'COMPRESSO') + ' '.repeat(padding))));
  const readBack = async (bytes) => {
    const f = new FormData();
    f.append('file', new Blob([bytes], { type: 'application/pdf' }), 'compresso.pdf');
    return A.call('POST', '/api/pdf-forms/parse', f);
  };
  const [small, huge] = [await readBack(compressed(1000)), await readBack(compressed(65 * 1024 * 1024))];
  check(small.body.values?.cognome === 'COMPRESSO' && huge.status === 200 && huge.body.values?.cognome === undefined, 'parte compressa oltre 64 MB: non si espande', `${JSON.stringify(small.body.values)} ${huge.status} ${JSON.stringify(huge.body.values)}`);
  const big = (stm, name) => part(stm, 900 + stm, deflated(900 + stm, field(name, 'COMPRESSO') + ' '.repeat(40 * 1024 * 1024)));
  const two = (await readBack(pdfOf(big(1, 'cognome'), big(2, 'nome')))).body.values;
  check(two?.cognome === 'COMPRESSO' && two.nome === undefined, 'il limite di 64 MB vale per tutte le parti insieme', JSON.stringify(two));
  // Modulo salvato più volte: vale l'ultimo salvataggio, che il campo sia in una parte compressa o no
  const saved1 = part(1, 900, deflated(900, field('cognome', 'PRIMA')));
  const resaved = [[saved1, part(2, 900, deflated(900, field('cognome', 'DOPO')))], [Buffer.from(`900 0 obj\n${field('cognome', 'PRIMA')}\nendobj\n`), part(2, 900, deflated(900, field('cognome', 'DOPO')))], [saved1, Buffer.from(`900 0 obj\n${field('cognome', 'DOPO')}\nendobj\n`)]];
  const latest = [];
  for (const parts of resaved) latest.push((await readBack(pdfOf(...parts))).body.values?.cognome);
  check(latest.join() === 'DOPO,DOPO,DOPO', 'PDF salvato due volte: si legge l\'ultimo valore', latest.join());
  // Dati compressi che finiscono con il byte dell'a capo: non è l'a capo prima di "endstream"
  const endsWithCr = Array.from({ length: 256 }, (_, n) => deflated(900, field('cognome', `VALORE ${'A'.repeat(n)}`))).find((d) => d.at(-1) === 13);
  const cr = (await readBack(pdfOf(part(1, 900, endsWithCr)))).body.values;
  check(/^VALORE A*$/.test(cr?.cognome || ''), 'parte compressa che finisce con un a capo: letta', JSON.stringify(cr));
  // Apostrofo e virgolette come li scrive Acrobat
  const acrobat = (await readBack(pdfOf(Buffer.from(`900 0 obj\n${field('cognome', 'D\\220AMICO \\215X \\217Y')}\nendobj\n`)))).body.values;
  check(acrobat?.cognome === 'D’AMICO “X ‘Y', 'apostrofo e virgolette salvati da Acrobat', JSON.stringify(acrobat));

  // Uso del gas senza casella nel modulo (tecnologico per le aziende, processo per i privati): salvare senza modifiche lo tiene
  for (const [mode, client, use] of [['business', { clientType: 'BUSINESS', ragioneSociale: 'USI GAS SRL' }, 'tec'], ['privati', { clientType: 'PRIVATE', cognome: 'USI', nome: 'GAS' }, 'proc']]) {
    const gasClient = (await A.call('POST', '/api/clients', client)).body.client.id;
    await A.call('POST', '/api/supply-points', { clientId: gasClient, commodity: 'GAS', code: mode === 'privati' ? '00881111000001' : '00881111000002', gasUsi: { risc: true, [use]: true } });
    const uses = async () => Object.entries(JSON.parse(supply(await detailOf(gasClient), 'GAS')[0].gasUsiJson || '{}')).filter(([, v]) => v).map(([k]) => k).sort().join();
    const had = await uses();
    const form = (await A.call('GET', `/api/pdf-forms/prefill/${gasClient}`)).body;
    await save(gasClient, mode, form.values, form.checkboxes);
    check(had.split(',').length === 2 && (await uses()) === had, `${mode}: salvare senza modifiche tiene gli usi del gas`, `${had} → ${await uses()}`);
  }

  // Il modulo condomini ha i campi di quello aziende: distributore, REMI e mercato si leggono allo stesso modo
  {
    const condo = (await A.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: 'CONDOMINIO MODULO' })).body.client.id;
    const form = (await A.call('GET', `/api/pdf-forms/prefill/${condo}`)).body;
    await save(condo, 'condomini', { ...form.values, luce_pod: 'IT001E55557777', gas_pdr: '00881111000003', gas_distributore_remi: 'DISTRIBUTORE C / 34567800' }, { ...form.checkboxes, fornitura_luce: true, fornitura_gas: true, luce_mercato_stg: true });
    const d = await detailOf(condo);
    const [light, gas] = [supply(d, 'LUCE')[0], supply(d, 'GAS')[0]];
    check(light?.mercatoAttuale === 'STG' && gas?.distributore === 'DISTRIBUTORE C' && gas.gasRemi === '34567800', 'modulo condomini: distributore, REMI e mercato letti', JSON.stringify([light?.mercatoAttuale, gas?.distributore, gas?.gasRemi]));
  }

  // Tipo della fornitura luce di un'azienda: il modulo ha solo BTA e Condominio, salvare senza modifiche tiene quello che c'è
  const firm = (await A.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'TIPO LUCE SRL' })).body.client.id;
  const lightId = (await A.call('POST', '/api/supply-points', { clientId: firm, commodity: 'LUCE', code: 'IT001E55556666' })).body.supplyPoint.id;
  const useOf = async () => supply(await detailOf(firm), 'LUCE')[0].tipologiaCliente || '';
  for (const [use, bta, cond] of [['', false, false], ['comm', true, false], ['ind', true, false], ['non_res', true, false], ['bta', true, false], ['condominio', false, true]]) {
    await A.call('PUT', `/api/supply-points/${lightId}`, { tipologiaCliente: use });
    const had = await useOf();
    const form = (await A.call('GET', `/api/pdf-forms/prefill/${firm}`)).body;
    const boxes = [form.checkboxes.luce_utenza_bta, form.checkboxes.luce_utenza_cond].map(Boolean);
    await save(firm, 'business', form.values, form.checkboxes);
    check(had === use && boxes.join() === [bta, cond].join() && (await useOf()) === use, `tipo luce «${use || 'vuoto'}»: salvare senza modifiche lo tiene`, `${had} ${boxes} → ${await useOf()}`);
  }
  await A.call('PUT', `/api/supply-points/${lightId}`, { tipologiaCliente: '' });
  const chosen = [];
  for (const box of ['luce_utenza_bta', 'luce_utenza_cond']) {
    const form = (await A.call('GET', `/api/pdf-forms/prefill/${firm}`)).body;
    await save(firm, 'business', form.values, { ...form.checkboxes, luce_utenza_bta: false, luce_utenza_cond: false, [box]: true });
    chosen.push(await useOf());
  }
  check(chosen.join() === 'bta,condominio', 'tipo luce scelto nel modulo: si salva', chosen.join());

  // «Nominativo simile»: % e _ scritti nel modulo valgono come sé stessi
  for (const cognome of ['SIMILE_UNO', 'SIMILEXUNO']) await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome, nome: 'PROVA' });
  const similar = async (cognome) => {
    const made = await A.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: { cognome, nome: 'PROVA' }, checkboxes: {} });
    return (await readBack(made.body)).body.matchedClients.map((m) => m.displayName).sort().join();
  };
  const [literal, percent] = [await similar('SIMILE_UNO'), await similar('SIM%UNO')];
  check(literal === 'SIMILE_UNO PROVA' && percent === '', 'nominativo simile: _ e % come testo', `${literal} / ${percent}`);

  // Permessi
  check((await session(srv.base, 'PdfForms/1.0').call('GET', '/api/pdf-forms/prefill/1')).status === 401, 'senza login: 401');
  await A.call('POST', '/api/users', { profileUnlocked: true, username: 'agentepdf', fullName: 'AGENTE PDF', password: 'Provvisoria1' });
  const G = session(srv.base, 'PdfForms/1.0');
  await G.login('agentepdf', 'Provvisoria1', 'AgentePdf2027');
  check((await G.call('GET', '/api/pdf-forms/prefill/1')).status === 404, 'altro agente: precompilazione negata');
  check((await G.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: {}, checkboxes: {}, saveToClientId: 1 })).status === 403, 'altro agente: salvataggio negato');
  check((await G.call('POST', '/api/pdf-forms/generate', { mode: 'privati', values: {}, checkboxes: {}, attachToClient: true, attachClientId: 1 })).status === 403, 'altro agente: allegato negato');
  check((await G.call('PUT', '/api/pdf-forms/templates/settings', {})).status === 403, 'agente: intestazione dei modelli non modificabile');

  // Un modello di una versione precedente si rigenera all'avvio con l'intestazione salvata; uno aggiornato non si tocca
  const files = ['privati', 'business'].map((m) => path.join(DATA, 'templates', `modulo-${m}-luce-gas-v3.pdf`));
  const marks = () => files.map((f) => fs.readFileSync(f).toString('latin1', 0, 256).match(/%WattlyForm (\w+)/)?.[1] || '');
  const saved = await A.call('PUT', '/api/pdf-forms/templates/settings', { agencyName: 'AGENZIA PROVA <B> & C.', subtitle: 'SOTTOTITOLO PROVA', versionLabel: '9.7', defaultFooterNote: 'Nota di prova.' });
  const good = marks();
  check(saved.status === 200 && good[0] && good[0] === good[1], 'i modelli portano il segno della versione', good.join(' '));
  const headerOf = async (f) => {
    const { extractPdfText } = await import('../server/src/services/documents/pdf-text.ts');
    return (await extractPdfText(new Uint8Array(fs.readFileSync(f)))).text;
  };
  const restart = async () => { srv.stop(); await new Promise((r) => setTimeout(r, 500)); srv = startServer(DATA, 3413); await srv.ready(); };
  const times = () => files.map((f) => fs.statSync(f).mtimeMs).join('|');
  const t0 = times();
  await restart();
  await A.call('GET', '/api/pdf-forms/templates/privati/blank');
  check(times() === t0, 'riavvio: i modelli aggiornati non si rigenerano');
  // Modelli vecchi, con un campo in meno: quello privati ha il segno di una versione precedente, quello aziende è di prima dei segni
  const outdated = [() => `%WattlyForm ${'0'.repeat(16)}`, (x) => '%'.padEnd(x.length, '-')];
  files.forEach((f, i) => fs.writeFileSync(f, Buffer.from(fs.readFileSync(f).toString('latin1').replace(/%WattlyForm \w+/, outdated[i]).replace('(rapp_res_via)', '(rapp_res_old)'), 'latin1')));
  check(marks().join() === `${'0'.repeat(16)},`, 'modelli vecchi preparati', marks().join(' '));
  await restart();
  const fresh = await A.call('GET', '/api/pdf-forms/templates/business/blank');
  check(fresh.status === 200 && fresh.body.includes('(rapp_res_via)') && marks().join() === good.join(), 'riavvio: il modello vecchio è sostituito', marks().join(' '));
  // Gli script del modulo stanno compressi: dopo l'aggiornamento entrambi hanno la regola di oggi per l'anno di nascita letto dal codice fiscale
  const scripts = (f) => {
    const pdf = fs.readFileSync(f);
    return [...pdf.toString('latin1').matchAll(/stream\r?\n/g)].map((m) => {
      const from = m.index + m[0].length;
      try { return zlib.inflateSync(pdf.subarray(from, pdf.indexOf('endstream', from))).toString('latin1'); } catch { return ''; }
    }).join('');
  };
  check(files.every((f) => scripts(f).includes('new Date(2018 + yy')), 'il modello rifatto ha la regola attuale per l\'anno di nascita');
  check((await Promise.all(files.map(headerOf))).every((t) => t.includes('AGENZIA PROVA <B> & C.') && t.includes('9.7')), 'l\'intestazione salvata resta');
  const cli = spawnSync(process.execPath, ['server/src/pdf/build-moduli-v3.mjs'], { cwd: APP, env: { ...process.env, APP_DATA_DIR: DATA }, encoding: 'utf8' });
  check(cli.status === 0 && (await headerOf(files[0])).includes('AGENZIA PROVA'), 'npm run build-pdf tiene l\'intestazione', cli.stderr.slice(0, 200));
  // Wattly aperto da un collegamento, su un'installazione nuova: Windows aggiunge questa variabile, con cui Edge si rilancia
  const newData = `${DATA}_tmp/nuova`;
  fs.mkdirSync(path.join(newData, 'templates'), { recursive: true });
  const shortcut = spawnSync(process.execPath, ['server/src/pdf/build-moduli-v3.mjs'], { cwd: APP, env: { ...process.env, APP_DATA_DIR: newData, __COMPAT_LAYER: 'DetectorsAppHealth' }, encoding: 'utf8' });
  check(shortcut.status === 0 && fs.readdirSync(path.join(newData, 'templates')).length === 3, 'modelli creati anche con Wattly aperto da un collegamento di Windows', shortcut.stderr.slice(0, 300));
  // Il nome dell'agenzia non è ancora scritto: in cima resta la versione, senza un nome qualsiasi né un punto a vuoto
  const plain = await Promise.all(['privati', 'condomini', 'business'].map((m) => headerOf(path.join(newData, 'templates', `modulo-${m}-luce-gas-v3.pdf`))));
  check(plain.every((t) => /VERSIONE 3\.0(?!\s*·)/.test(t) && t.includes('SCHEDA UNIVERSALE') && !/WATTLY|undefined/.test(t)), 'installazione nuova: intestazione sensata anche senza il nome dell\'agenzia', plain[0].slice(0, 200));
  // Giro completo per il nuovo modello Condomini (blank, prefill, generate, parse, import)
  const condBlank = await A.call('GET', '/api/pdf-forms/templates/condomini/blank');
  check(condBlank.status === 200 && Buffer.isBuffer(condBlank.body) && condBlank.body.subarray(0, 5).toString() === '%PDF-', 'condomini: scarico modello vuoto');
  const condCreated = await A.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: 'CONDOMINIO PROVA E2E', cfAzienda: '93012340209', studioAmmNome: 'STUDIO TEST', numUnitaImmobiliari: 12, condominioConAmm: true, residenzaVia: 'Via Roma', residenzaCiv: '5', residenzaCap: '46100', residenzaComune: 'Mantova', residenzaProv: 'MN' });
  const condId = condCreated.body.client.id;
  const condPre = await A.call('GET', `/api/pdf-forms/prefill/${condId}`);
  check(condPre.status === 200 && condPre.body.mode === 'condomini' && condPre.body.values.studio_amm_nome === 'STUDIO TEST', 'condomini: precompilazione', condPre.body.mode);
  const condGen = await A.call('POST', '/api/pdf-forms/generate', { mode: 'condomini', values: condPre.body.values, checkboxes: condPre.body.checkboxes, saveToClientId: condId });
  check(condGen.status === 200 && condGen.body.subarray(0, 5).toString() === '%PDF-', 'condomini: generazione PDF');
  const condForm = new FormData();
  condForm.append('file', new Blob([condGen.body], { type: 'application/pdf' }), 'condominio.pdf');
  const condParsed = await A.call('POST', '/api/pdf-forms/parse', condForm);
  check(condParsed.status === 200 && condParsed.body.mode === 'condomini' && condParsed.body.values.cf_azienda === '93012340209', 'condomini: lettura e riconoscimento modulo', condParsed.body.mode);
  check((await A.call('POST', '/api/pdf-forms/import', { mode: 'condomini', values: { ...condPre.body.values, num_unita: '16' }, checkboxes: condPre.body.checkboxes, targetClientId: condId })).status === 200, 'condomini: import su scheda esistente');
  check((await detailOf(condId)).client.numUnitaImmobiliari === 16, 'condomini: aggiornamento numero unità');
  // Una scrittura che non riesce a metà (qui la ferma un trigger): cliente, forniture, allegato, cronologia e file restano com'erano
  {
    const raw = new DatabaseSync(path.join(DATA, 'wattly.db'));
    raw.exec('PRAGMA busy_timeout = 5000;');
    const uploads = path.join(DATA, 'uploads');
    const state = () => JSON.stringify([
      ...['clients', 'supply_points', 'media_files', 'timeline_events'].map((t) => raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all()),
      fs.readdirSync(uploads, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort()
    ]);
    const id = dump.privati.import.client.id;
    const form = { mode: 'privati', values: { ...privati.values, note: 'Nota a metà', luce_consumo_annuo: '3100', gas_consumo_annuo: '950' }, checkboxes: privati.checkboxes };
    const fresh = { ...form, values: { ...form.values, cognome: 'VERDI', codice_fiscale: computeCF('Verdi', 'Mario', 'M', '1980-01-01', 'F205'), luce_pod: 'IT001E55667788', gas_pdr: '00885566778899' } };
    const withFile = (payload) => {
      const f = new FormData();
      f.append('file', new Blob([condGen.body], { type: 'application/pdf' }), 'scheda.pdf');
      f.append('payload', JSON.stringify(payload));
      return f;
    };
    const attempts = {
      'generazione con aggiornamento e allegato': () => A.call('POST', '/api/pdf-forms/generate', { ...form, saveToClientId: id, attachToClient: true }),
      'import su scheda esistente': () => A.call('POST', '/api/pdf-forms/import', withFile({ ...form, targetClientId: id })),
      'import di un cliente nuovo': () => A.call('POST', '/api/pdf-forms/import', withFile(fresh))
    };
    const stops = {
      'fornitura gas': "BEFORE UPDATE ON supply_points WHEN NEW.commodity = 'GAS'",
      'fornitura gas nuova': "BEFORE INSERT ON supply_points WHEN NEW.commodity = 'GAS'",
      allegato: 'BEFORE INSERT ON media_files',
      cronologia: 'BEFORE INSERT ON timeline_events'
    };
    for (const [what, attempt] of Object.entries(attempts)) {
      for (const [where, when] of Object.entries(stops)) {
        // Un cliente nuovo aggiunge la fornitura, una scheda esistente la aggiorna
        if (where === (attempt === attempts['import di un cliente nuovo'] ? 'fornitura gas' : 'fornitura gas nuova')) continue;
        const before = state();
        raw.exec(`CREATE TRIGGER prova_errore ${when} BEGIN SELECT RAISE(ABORT, 'errore di prova'); END`);
        const r = await attempt();
        raw.exec('DROP TRIGGER prova_errore');
        check(r.status === 500 && state() === before, `${what}, errore su ${where}: non resta niente a metà`, r.status);
      }
    }
    const before = state();
    for (const [what, attempt] of Object.entries(attempts)) {
      const r = await attempt();
      check(r.status === 200 || r.status === 201, `${what}: senza errori si salva`, JSON.stringify(r.body).slice(0, 200));
    }
    check(state() !== before && (await detailOf(id)).client.notes === 'NOTA A METÀ', 'dopo un errore la scheda si salva di nuovo');
    raw.close();
  }
  // Ripristino interrotto: creare la cartella dati farebbe credere persi i dati
  const half = `${DATA}_tmp/ripristino`;
  fs.mkdirSync(path.join(half, 'data_ripristino_pronto'), { recursive: true });
  const halted = spawnSync(process.execPath, ['server/src/pdf/build-moduli-v3.mjs'], { cwd: APP, env: { ...process.env, APP_DATA_DIR: path.join(half, 'data') }, encoding: 'utf8' });
  check(halted.status === 1 && fs.readdirSync(half).join() === 'data_ripristino_pronto', 'npm run build-pdf dopo un ripristino interrotto: si ferma e non crea la cartella dati', halted.stderr.slice(0, 200));
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA);
}
if (dumpFile) {
  // Orari e nomi dei file cambiano a ogni prova: tolti, così due risultati si confrontano direttamente
  const text = JSON.stringify(dump, null, 1).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'ORA').replace(/_\d{13}|\d{13}_/g, '_N_');
  fs.writeFileSync(dumpFile, text);
}
console.log(c.ok ? 'MODULO PDF E2E: TUTTO OK' : 'MODULO PDF E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
