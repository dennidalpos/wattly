// Percorso del cliente: il prossimo passo dipende dalla situazione attuale. Dati inventati, nessun database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { clientJourney } from '../../shared/src/client-journey.js';

const TODAY = '2026-06-01';
const client = { clientType: 'PRIVATE', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3330000000' };
const sp = [{ id: 1, commodity: 'LUCE' }];
let id = 0;
const ct = (b: object) => ({ id: ++id, commodity: 'LUCE', supplyPointId: 1, signDate: '2025-06-01', ...b });
const run = (b: object) => clientJourney({ client, supplyPoints: sp, contracts: [], media: [], ...b }, TODAY);

test('nuova pratica: un passo alla volta', () => {
  assert.equal(run({ client: { clientType: 'PRIVATE' } }).next, 'dati');
  assert.equal(run({ supplyPoints: [] }).next, 'utenza');
  assert.equal(run({}).next, 'pda');
  const j = run({ media: [{ category: 'PDA_PRECOMPILATA', createdAt: '2026-05-30' }] });
  assert.deepEqual([j.situation, j.next], ['nuova', 'pratica']);
});

test('senza modelli PDA quel passo non si chiede', () => {
  const j = run({ pdaAvailable: false });
  assert.deepEqual([j.next, j.steps.pda], ['pratica', 'neutral']);
  assert.equal(run({ pdaAvailable: false, contracts: [ct({ status: 'ATTIVO', expiryDate: '2026-06-20' })] }).next, 'pratica');
});

test('documento scaduto e azienda senza P.IVA', () => {
  assert.equal(run({ client: { ...client, docScadenza: '2026-05-31' } }).missing, 'documento');
  assert.equal(run({ client: { ...client, docScadenza: TODAY } }).missing, null);
  assert.equal(run({ client: { clientType: 'BUSINESS', cellulare: '1' } }).missing, 'identita');
});

test('pratica in corso: firma, invio, attesa, attiva senza scadenza', () => {
  const of = (status: string, b = {}) => { const j = run({ contracts: [ct({ status, ...b })] }); return [j.situation, j.next]; };
  assert.deepEqual(of('BOZZA'), ['bozza', 'pratica']);
  assert.deepEqual(of('FIRMATO'), ['invio', 'esito']);
  assert.deepEqual(of('IN_LAVORAZIONE'), ['attesa', 'esito']);
  assert.deepEqual(of('ATTIVO'), ['scadenza', 'esito']);
  assert.deepEqual(of('ATTIVO', { isIndefinite: true }), ['ok', null]);
  assert.deepEqual(of('ATTIVO', { expiryDate: '2027-06-01' }), ['ok', null]);
});

test('rinnovo: conta solo la PDA nuova', () => {
  const c = ct({ status: 'ATTIVO', expiryDate: '2026-06-20' });
  const old = { category: 'PDA_FIRMATA', contractId: c.id, createdAt: '2026-05-20' };
  assert.deepEqual([run({ contracts: [c], media: [old] }).situation, run({ contracts: [c], media: [old] }).next], ['rinnovo', 'pda']);
  assert.equal(run({ contracts: [c], media: [{ category: 'PDA_FIRMATA', contractId: null, createdAt: '2025-06-02' }] }).next, 'pda');
  assert.equal(run({ contracts: [c], media: [{ category: 'PDA_PRECOMPILATA', contractId: null, createdAt: '2026-05-25' }] }).next, 'pratica');
});

test('la pratica più recente sulla stessa fornitura chiude la vecchia, un KO no', () => {
  const old = ct({ status: 'SCADUTO', expiryDate: '2026-05-01' });
  assert.equal(run({ contracts: [old, ct({ status: 'IN_LAVORAZIONE', signDate: '2026-05-10' })] }).situation, 'attesa');
  assert.equal(run({ contracts: [ct({ status: 'KO', signDate: '2025-01-01' }), ct({ status: 'ATTIVO', expiryDate: '2027-06-01' })] }).situation, 'ok');
  const j = run({ contracts: [old, ct({ status: 'KO', signDate: '2026-05-10' })] });
  assert.deepEqual([j.situation, j.others], ['ko', 1]);
  // Rinnovo inserito a mano senza data firma: vale dal giorno in cui è stato scritto. Un vecchio dato importato resta il più vecchio
  const undated = { signDate: null, createdAt: '2026-05-10T08:00:00.000Z' };
  assert.equal(run({ contracts: [old, ct({ status: 'BOZZA', sourceSection: 'MANUAL', ...undated })] }).situation, 'bozza');
  assert.equal(run({ contracts: [old, ct({ status: 'BOZZA', sourceSection: 'IMPORT', ...undated })] }).situation, 'rinnovo');
  // Un'altra utenza non chiude nulla
  assert.equal(run({ contracts: [old, ct({ status: 'ATTIVO', supplyPointId: 2, signDate: '2026-05-10', expiryDate: '2027-06-01' })] }).situation, 'rinnovo');
});
