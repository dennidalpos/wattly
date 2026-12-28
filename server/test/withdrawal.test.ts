// Ripensamento: giorni, ultimo giorno utile e casi in cui un termine non c'è. L'ora legale conta: si prova con il fuso italiano.
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.TZ = 'Europe/Rome';
const { canWithdraw, clientContactMode, contactTypeFromClient, withdrawalPeriod } = await import('../../shared/src/withdrawal.js');

const base = { clientType: 'PRIVATE', contactType: 'VISITA_RICHIESTA', signDate: '2026-11-10', status: 'FIRMATO', operationType: 'SWITCH' };
const last = (x: Partial<typeof base> | Record<string, unknown>) => { const p = withdrawalPeriod({ ...base, ...x }); return p && `${p.lastDay} ${p.days}${p.toConfirm ? ' da confermare' : ''}`; };

test('14 giorni con visita chiesta dal cliente o a distanza, 30 con visita non chiesta', () => {
  assert.equal(last({}), '2026-11-24 14');
  assert.equal(last({ contactType: 'A_DISTANZA' }), '2026-11-24 14');
  assert.equal(last({ contactType: 'VISITA_NON_RICHIESTA' }), '2026-12-10 30');
});

test('tipo di contatto mancante o sconosciuto: 30 giorni da confermare', () => {
  for (const contactType of [null, undefined, '', 'APPUNTAMENTO']) assert.equal(last({ contactType }), '2026-12-10 30 da confermare');
});

test('cambio di mese, di anno, anno bisestile e ora legale', () => {
  assert.equal(last({ signDate: '2026-12-20' }), '2027-01-03 14');
  assert.equal(last({ signDate: '2026-12-20', contactType: 'VISITA_NON_RICHIESTA' }), '2027-01-19 30');
  assert.equal(last({ signDate: '2027-02-15' }), '2027-03-01 14');
  assert.equal(last({ signDate: '2028-02-15' }), '2028-02-29 14', 'bisestile');
  assert.equal(last({ signDate: '2028-02-16' }), '2028-03-01 14', 'bisestile');
  assert.equal(last({ signDate: '2027-03-20' }), '2027-04-03 14', 'ora legale');
  assert.equal(last({ signDate: '2026-10-20' }), '2026-11-03 14', 'ora solare');
});

test('nessun termine: ufficio, aziende e condomini, senza data firma, bozza, KO, storico da bolletta', () => {
  for (const x of [{ contactType: 'UFFICIO' }, { clientType: 'BUSINESS' }, { clientType: 'CONDOMINIUM' }, { clientType: 'BUSINESS', contactType: null }, { signDate: null }, { signDate: '' },
    { status: 'BOZZA' }, { status: 'KO' }, { operationType: 'STORICO_BOLLETTA' }]) assert.equal(last(x), null, JSON.stringify(x));
  assert.equal(last({ status: 'ATTIVO' }), '2026-11-24 14', 'già attivo: il termine resta');
});

test('diritto di ripensamento: c\'è anche prima della firma, mai in ufficio, per aziende, KO e storico', () => {
  const can = (x: Record<string, unknown>) => canWithdraw({ ...base, ...x });
  assert.deepEqual([{}, { status: 'BOZZA' }, { signDate: null }, { contactType: null }].map(can), [true, true, true, true]);
  assert.deepEqual([{ contactType: 'UFFICIO' }, { clientType: 'BUSINESS' }, { clientType: 'CONDOMINIUM' }, { status: 'KO' }, { operationType: 'STORICO_BOLLETTA' }].map(can), [false, false, false, false, false]);
});

test('dalla scheda cliente alla pratica e ritorno', () => {
  assert.deepEqual(['PORTA_A_PORTA', 'CONTATTO_CLIENTE', 'APPUNTAMENTO', null, ''].map(contactTypeFromClient), ['VISITA_NON_RICHIESTA', 'VISITA_RICHIESTA', null, null, null]);
  assert.deepEqual(['VISITA_NON_RICHIESTA', 'VISITA_RICHIESTA', 'UFFICIO', 'A_DISTANZA', null].map(clientContactMode), ['PORTA_A_PORTA', 'CONTATTO_CLIENTE', null, null, null]);
});
