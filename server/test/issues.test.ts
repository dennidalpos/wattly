// Da completare: livelli, storico delle bollette, doppioni, «Ignora avviso» e permessi dell'agente. Dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_issues_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { clientIssues, contractIssues, issueKind, mapIssues, supplyIssues } = await import('../../shared/src/issues.js');
const { acceptIssue, issueGroups } = await import('../src/services/clients/issues.js');

const NOW = '2026-12-01T00:00:00.000Z';
function add(table: string, row: Record<string, string | number | null>): number {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
  const full = { ...row };
  for (const c of cols) if (!(c.name in full) && c.notnull && c.dflt_value == null && !c.pk) full[c.name] = c.type === 'INTEGER' ? 1 : c.name.endsWith('_at') ? NOW : `${table}-${Math.random()}`;
  const keys = Object.keys(full);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
}
const user = (id: number, all: boolean) => ({ id, role: all ? 'admin' : 'agent', permissions: all ? ['clients.all'] : [] }) as unknown as Parameters<typeof issueGroups>[0];
const ids: Record<string, number> = {};

before(async () => {
  const { initDatabase } = await import('../src/db/init.js');
  await initDatabase();
  ids.anna = add('users', { full_name: 'Anna', username: 'anna-prova' });
  ids.bruno = add('users', { full_name: 'Bruno', username: 'bruno-prova' });
  const client = (row: Record<string, string | number | null>) => add('clients', { client_type: 'PRIVATE', ...row });
  ids.uno = client({ display_name: 'UNO', assigned_agent_id: ids.anna, partita_iva: '123', email: 'uno@example.com' });
  ids.due = client({ display_name: 'DUE', assigned_agent_id: ids.bruno, cellulare: '3331234567' });
  add('supply_points', { client_id: ids.uno, commodity: 'LUCE', code: 'IT001E12345678', indirizzo_uguale_principale: 1 });
  add('supply_points', { client_id: ids.due, commodity: 'LUCE', code: 'it001e12345678', indirizzo_uguale_principale: 1 });
});
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('livelli: errori da correggere, contatti da completare, IBAN e documento facoltativi', () => {
  const list = clientIssues({ id: 7, clientType: 'PRIVATE', cognome: 'A', nome: 'B', codiceFiscale: 'SBAGLIATO', residenzaVia: 'V', residenzaComune: 'M', email: 'non-valida' });
  assert.deepEqual(list.map((i) => [i.code, i.level]), [['cfErrato', 'correggere'], ['emailErrata', 'correggere'], ['documento', 'facoltativi'], ['iban', 'facoltativi']]);
  assert.deepEqual(clientIssues({ id: 7, clientType: 'PRIVATE', cognome: 'A', nome: 'B', codiceFiscale: 'RSSMRA80A01H501U' }).filter((i) => i.level === 'completare').map((i) => i.code), ['contatto', 'indirizzo']);
});
test('dati validi che si contraddicono: segnalati, non bloccati', async () => {
  const { provincesOfComune } = await import('../../shared/src/comuni-belfiore.js');
  const of = (c: object) => clientIssues({ id: 7, clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIO', ...c }, provincesOfComune).map((i) => i.code);
  const wrong = of({ codiceFiscale: 'RSSMRA80A01F205X', birthDate: '1990-05-05', residenzaComune: 'VERONA', residenzaProv: 'PA', docRilascio: '2026-01-01', docScadenza: '2020-01-01' });
  for (const code of ['cfDiverso', 'comuneProvincia', 'dateDocumento']) assert.ok(wrong.includes(code as never), code);
  const right = of({ codiceFiscale: 'RSSMRA80A01F205X', birthDate: '1980-01-01', sesso: 'M', residenzaComune: 'Verona', residenzaProv: 'VR', docRilascio: '2020-01-01', docScadenza: '2030-01-01' });
  for (const code of ['cfDiverso', 'comuneProvincia', 'dateDocumento']) assert.ok(!right.includes(code as never), code);
  // Un comune fuori elenco (soppresso, estero, frazione) non si giudica
  assert.ok(!of({ residenzaComune: 'FRAZIONE INVENTATA', residenzaProv: 'PA' }).includes('comuneProvincia' as never));
});
test('luogo di nascita: si segnala solo ciò che il codice fiscale smentisce davvero', async () => {
  const { findComuneByBelfiore, provincesOfComune } = await import('../../shared/src/comuni-belfiore.js');
  const { cfCheckDigit } = await import('../../shared/src/validators.js');
  const of = (belf: string, birthPlace: string, birthProv: string) => {
    const cf = `RSSMRA70A01${belf}`;
    const row = { id: 7, clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIO', codiceFiscale: cf + cfCheckDigit(cf), birthPlace, birthProv };
    return clientIssues(row, provincesOfComune, { today: '2026-12-30', belfioreLookup: findComuneByBelfiore }).filter((i) => ['cfDiverso', 'belfioreNonTrovato', 'cfErrato'].includes(i.code));
  };
  // Monza era in provincia di Milano, la città estera non è nel codice, i nomi si scrivono anche in breve
  for (const [b, place, prov] of [['F704', 'Monza', 'MI'], ['F704', 'Monza', 'MB'], ['Z129', 'Bucarest', 'EE'], ['H223', 'Reggio Emilia', 'RE'], ['H501', 'Roma (RM)', 'RM']]) assert.deepEqual(of(b, place, prov), [], `${place} ${prov}`);
  for (const [b, place, prov] of [['F205', 'Verona', 'VR'], ['F205', 'Milano', 'RM'], ['Z129', 'Roma', 'RM']]) assert.deepEqual(of(b, place, prov).map((i) => i.code), ['cfDiverso'], `${place} ${prov}`);
  // Corteolona, comune soppresso: il codice è giusto, si fa solo controllare
  const gone = of('D067', 'Corteolona', 'PV');
  assert.deepEqual(gone.map((i) => [i.code, i.level, issueKind(i.code)]), [['belfioreNonTrovato', 'facoltativi', 'verificare']]);
});
test('consenso privacy: segnalato solo se spuntato e senza un allegato firmato', () => {
  const find = (clientId: number) => issueGroups(user(ids.anna, true), null, clientId).find((g) => g.code === 'consensoSenzaModulo');
  const attach = (category: string) => add('media_files', { client_id: ids.due, category, original_name: 'a.pdf', stored_path: `${category}.pdf`, mime_type: 'application/pdf' });
  sqlite.prepare('UPDATE clients SET consenso_privacy = (id = ?)').run(ids.due);
  assert.equal(find(ids.uno), undefined, 'non spuntato');
  assert.equal(find(ids.due)?.level, 'completare');
  attach('MODULO_UNIVERSALE_PDF');
  assert.ok(find(ids.due), 'la scheda raccolta dati può non essere firmata');
  for (const category of ['PDA_FIRMATA', 'PRIVACY_FIRMATA']) {
    const id = attach(category);
    assert.equal(find(ids.due), undefined, category);
    sqlite.prepare('DELETE FROM media_files WHERE id = ?').run(id);
  }
  assert.equal(acceptIssue(user(ids.anna, true), null, ids.due, 'consensoSenzaModulo', true), 1);
  assert.equal(find(ids.due)?.accepted, true);
  assert.equal((sqlite.prepare('SELECT consenso_privacy AS c FROM clients WHERE id = ?').get(ids.due) as { c: number }).c, 1, 'il consenso salvato non cambia');
});
test('ogni voce dice se è un campo errato, un campo vuoto o un allegato', () => {
  const kinds = (c: object) => Object.fromEntries(clientIssues({ id: 7, clientType: 'PRIVATE', nome: 'B', ...c }).map((i) => [i.code, issueKind(i.code)]));
  const k = kinds({ codiceFiscale: 'SBAGLIATO', consensoPrivacy: 1, signedForm: 0, idCopy: 0, hasActiveContract: 1 });
  assert.deepEqual([k.cfErrato, k.cognome, k.documento, k.consensoSenzaModulo, k.copiaDocumento], ['errato', 'mancante', 'mancante', 'allegato', 'allegato']);
  assert.deepEqual(['clienteDoppio', 'praticaScaduta', 'indirizzoSoloVia'].map((c) => issueKind(c as never)), ['verificare', 'verificare', 'verificare']);
});
test('copia del documento e contratto firmato: da completare con una pratica in corso, tolti dall\'allegato giusto', () => {
  const cid = add('clients', { client_type: 'PRIVATE', display_name: 'TRE', assigned_agent_id: ids.anna, consenso_privacy: 0 });
  const contract = (status: string, operation = 'SWITCH') => add('contracts', { client_id: cid, supplier_name: 'ALFA', commodity: 'LUCE', operation_type: operation, status });
  const [signed, draft] = [contract('IN_LAVORAZIONE'), contract('BOZZA')];
  contract('KO'); contract('ATTIVO', 'STORICO_BOLLETTA');
  const attach = (category: string, contractId: number | null = null) => add('media_files', { client_id: cid, contract_id: contractId, category, original_name: 'a.pdf', stored_path: `${category}-${contractId}.pdf`, mime_type: 'application/pdf' });
  const find = (code: string) => issueGroups(user(ids.anna, true), null, cid).find((g) => g.code === code);
  assert.deepEqual([find('contrattoFirmato')?.refs, find('contrattoFirmato')?.level], [[signed], 'completare'], 'non in bozza, KO o storico');
  assert.equal(find('copiaDocumento')?.level, 'completare');
  attach('PDA_FIRMATA', draft); attach('TESSERA_SANITARIA');
  assert.ok(find('contrattoFirmato') && find('copiaDocumento'), 'file di un\'altra pratica e tessera sanitaria non bastano');
  attach('PDA_FIRMATA', signed); attach('CI_FRONTE_RETRO');
  assert.deepEqual([find('contrattoFirmato'), find('copiaDocumento')], [undefined, undefined]);
  for (const t of ['media_files', 'contracts']) sqlite.prepare(`DELETE FROM ${t} WHERE client_id = ?`).run(cid);
  sqlite.prepare('DELETE FROM clients WHERE id = ?').run(cid);
});
test('pratiche: lo storico delle bollette e le pratiche finite non chiedono mandato né firma', () => {
  assert.deepEqual(contractIssues({ id: 1, operationType: 'STORICO_BOLLETTA', status: 'ATTIVO', expiryDate: '2027-01-01' }, '2026-12-23'), []);
  assert.deepEqual(contractIssues({ id: 1, operationType: 'SWITCH', status: 'KO' }, '2026-12-23'), []);
  assert.deepEqual(contractIssues({ id: 1, operationType: 'STORICO_BOLLETTA', status: 'ATTIVO', expiryDate: '2026-12-01' }, '2026-12-23').map((i) => i.code), ['praticaScaduta']);
  assert.deepEqual(contractIssues({ id: 1, operationType: 'SWITCH', status: 'ATTIVO', commodity: 'DUAL', offerName: 'X' }, '2026-12-23').map((i) => [i.code, i.level]), [['mandato', 'completare'], ['dataFirma', 'facoltativi']]);
});
test('utenza: codice sbagliato, e l\'indirizzo mancante della scheda non si ripete', () => {
  assert.deepEqual(supplyIssues({ id: 3, commodity: 'GAS', code: '12' }, {}, true).map((i) => i.code), ['codiceUtenzaErrato', 'fornitoreAttuale', 'consumo']);
  assert.ok(supplyIssues({ id: 3, commodity: 'GAS' }, {}, false).some((i) => i.code === 'indirizzoFornitura'));
  const badCap = (cap: string, followsMain: boolean) => supplyIssues({ id: 3, commodity: 'GAS', cap }, {}, followsMain).filter((i) => i.code === 'capFornituraErrato').map((i) => i.detail);
  assert.deepEqual([badCap('4610', false), badCap('46100', false), badCap('', false), badCap('4610', true)], [['4610'], [], [], []]);
});
test('ogni agente vede i suoi clienti; il doppio di un altro agente resta senza nome', () => {
  const admin = issueGroups(user(ids.anna, true), null);
  assert.equal(admin.find((g) => g.clientId === ids.uno && g.code === 'utenzaDoppia')?.other?.name, 'DUE');
  const anna = issueGroups(user(ids.anna, false), null);
  assert.deepEqual([...new Set(anna.map((g) => g.clientId))], [ids.uno]);
  assert.deepEqual(anna.find((g) => g.code === 'utenzaDoppia')?.other, { id: null, name: null });
  assert.deepEqual(issueGroups(user(ids.anna, false), null, ids.due), []);
});
test('cliente doppio: l\'id della scheda di un altro agente non esce, chi vede tutto lo riceve', () => {
  const set = (code: string | null) => sqlite.prepare('UPDATE clients SET codice_fiscale = ? WHERE id IN (?, ?)').run(code, ids.uno, ids.due);
  set('RSSMRA80A01H501U');
  const twin = (all: boolean) => issueGroups(user(ids.anna, all), null).find((g) => g.clientId === ids.uno && g.code === 'clienteDoppio')!;
  assert.deepEqual([twin(false).refs, twin(false).other], [[], { id: null, name: null }]);
  assert.deepEqual([twin(true).refs, twin(true).other], [[ids.due], { id: ids.due, name: 'DUE' }]);
  // "Va bene così" continua a distinguere la scheda
  assert.equal(acceptIssue(user(ids.anna, false), null, ids.uno, 'clienteDoppio', true), 1);
  assert.equal(twin(false).accepted, true);
  assert.equal(acceptIssue(user(ids.anna, false), null, ids.uno, 'clienteDoppio', false), 1);
  set(null);
});
test('ignora avviso: vale per quel valore, un nuovo errore torna a vedersi', () => {
  const anna = user(ids.anna, false);
  const wrong = () => issueGroups(anna, null, ids.uno).filter((g) => g.code === 'pivaErrata').map((g) => [g.details[0], g.accepted]);
  assert.deepEqual(wrong(), [['123', false]]);
  assert.equal(acceptIssue(anna, null, ids.uno, 'pivaErrata', true), 1);
  assert.deepEqual(wrong(), [['123', true]]);
  sqlite.prepare("UPDATE clients SET partita_iva = '456' WHERE id = ?").run(ids.uno);
  assert.deepEqual(wrong(), [['456', false]]);
  sqlite.prepare("UPDATE clients SET partita_iva = '123' WHERE id = ?").run(ids.uno);
  assert.equal(acceptIssue(anna, null, ids.uno, 'pivaErrata', false), 1);
  assert.deepEqual(wrong(), [['123', false]]);
});

test('indirizzi sulla mappa: si segnala solo ciò che è stato cercato e non trovato con esattezza', () => {
  assert.deepEqual(mapIssues(1, 'A', 'civico'), []);
  assert.deepEqual([mapIssues(1, 'A', 'via')[0].level, mapIssues(1, 'A', 'comune')[0].level, mapIssues(1, 'A', null)[0].code], ['facoltativi', 'completare', 'indirizzoNonTrovato']);
  const anna = user(ids.anna, false);
  const onMap = () => issueGroups(anna, null, ids.uno).filter((g) => g.addresses).map((g) => [g.code, g.addresses]);
  sqlite.prepare("UPDATE clients SET residenza_via = 'VIA PROVA', residenza_civ = '7', residenza_comune = 'MANTOVA', residenza_prov = 'MN' WHERE id = ?").run(ids.uno);
  assert.deepEqual(onMap(), [], 'mai cercato');
  const put = sqlite.prepare("INSERT OR REPLACE INTO address_positions (address_key, lat, lon, precision, source, updated_at) VALUES ('VIA PROVA 7|MANTOVA|MN', ?, ?, ?, ?, ?)");
  put.run(null, null, null, 'servizio', NOW);
  assert.deepEqual(onMap(), [['indirizzoNonTrovato', ['VIA PROVA 7, MANTOVA (MN)']]]);
  put.run(45, 10, 'via', 'servizio', NOW);
  assert.deepEqual(onMap(), [['indirizzoSoloVia', ['VIA PROVA 7, MANTOVA (MN)']]]);
  put.run(45, 10, 'civico', 'manuale', NOW);
  assert.deepEqual(onMap(), []);
});

test('bolletta fornitura: conta anche la bolletta caricata sul cliente dello stesso tipo senza fornitura collegata', () => {
  const cid = add('clients', { client_type: 'PRIVATE', display_name: 'DUAL BILL', assigned_agent_id: ids.anna, consenso_privacy: 0 });
  const luceId = add('supply_points', { client_id: cid, commodity: 'LUCE', code: 'IT001E98765432', indirizzo_uguale_principale: 1 });
  const gasId = add('supply_points', { client_id: cid, commodity: 'GAS', code: '12345678901234', indirizzo_uguale_principale: 1 });
  const missingBills = () => issueGroups(user(ids.anna, true), null, cid).find((g) => g.code === 'bollettaFornitura')?.refs.slice().sort((a, b) => a - b) ?? [];
  const attach = (category: string, supplyPointId: number | null) => add('media_files', {
    client_id: cid, supply_point_id: supplyPointId, category, original_name: `${category}-${supplyPointId ?? 'c'}.pdf`, stored_path: `${category}-${supplyPointId ?? 'c'}.pdf`, mime_type: 'application/pdf'
  });

  assert.deepEqual(missingBills(), [luceId, gasId].sort((a, b) => a - b), 'senza bollette mancano entrambe');
  const clientLuce = attach('BOLLETTA_LUCE', null);
  assert.deepEqual(missingBills(), [gasId], 'bolletta luce del cliente copre solo luce');
  const clientGas = attach('BOLLETTA_GAS', null);
  assert.deepEqual(missingBills(), [], 'bollette luce e gas del cliente coprono entrambe');
  sqlite.prepare('DELETE FROM media_files WHERE id IN (?, ?)').run(clientLuce, clientGas);
  assert.deepEqual(missingBills(), [luceId, gasId].sort((a, b) => a - b));
  attach('BOLLETTA_LUCE', luceId);
  assert.deepEqual(missingBills(), [gasId], 'bolletta collegata alla fornitura luce copre solo luce');

  sqlite.prepare('DELETE FROM media_files WHERE client_id = ?').run(cid);
  sqlite.prepare('DELETE FROM supply_points WHERE client_id = ?').run(cid);
  sqlite.prepare('DELETE FROM clients WHERE id = ?').run(cid);
});
