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
  assert.equal(last({ signDate: '2026-12-21' }), '2027-01-04 14');
  assert.equal(last({ signDate: '2026-12-20', contactType: 'VISITA_NON_RICHIESTA' }), '2027-01-19 30');
  assert.equal(last({ signDate: '2027-02-15' }), '2027-03-01 14');
  assert.equal(last({ signDate: '2028-02-15' }), '2028-02-29 14', 'bisestile');
  assert.equal(last({ signDate: '2028-02-16' }), '2028-03-01 14', 'bisestile');
  assert.equal(last({ signDate: '2027-03-23' }), '2027-04-06 14', 'ora legale');
  assert.equal(last({ signDate: '2026-10-20' }), '2026-11-03 14', 'ora solare');
});

test('ultimo giorno di sabato, domenica o festivo: il termine passa al giorno lavorativo successivo', () => {
  for (const [signDate, lastDay, why] of [
    ['2026-11-14', '2026-11-30', 'sabato'],
    ['2026-11-15', '2026-11-30', 'domenica'],
    ['2026-11-16', '2026-11-30', 'lunedì lavorativo: resta'],
    ['2026-12-11', '2026-12-28', 'Natale di venerdì, poi Santo Stefano e domenica'],
    ['2027-03-15', '2027-03-30', 'lunedì dell\'Angelo, a cavallo dell\'ora legale'],
    ['2038-04-12', '2038-04-27', 'Pasqua il 25 aprile, poi lunedì dell\'Angelo'],
    ['2027-09-20', '2027-10-05', '4 ottobre festivo dal 2026'],
    ['2024-09-20', '2024-10-04', '4 ottobre prima del 2026: lavorativo'],
    ['2027-10-18', '2027-11-02', 'Ognissanti, a cavallo dell\'ora solare'],
    ['2027-04-16', '2027-04-30', 'fine mese lavorativa'],
    ['2027-04-17', '2027-05-03', 'fine mese: 1 maggio di sabato'],
    ['2027-12-17', '2027-12-31', 'fine anno lavorativa'],
    ['2027-12-18', '2028-01-03', 'fine anno: Capodanno di sabato']
  ]) assert.equal(last({ signDate }), `${lastDay} 14`, why);
  assert.equal(last({ signDate: '2026-12-02', contactType: 'VISITA_NON_RICHIESTA' }), '2027-01-04 30', 'vale anche per i 30 giorni');
});

test('ogni festivo nazionale sposta il termine', () => {
  // Nel 2027 cadono tutti da lunedì a venerdì tranne 1 maggio, 15 agosto, 25 e 26 dicembre; quelli si provano nel 2028 o nel 2025
  for (const holiday of ['2027-01-01', '2027-01-06', '2027-03-29', '2028-04-25', '2028-05-01', '2027-06-02', '2028-08-15', '2027-10-04', '2027-11-01', '2027-12-08', '2025-12-25', '2025-12-26']) {
    const [y, m, d] = holiday.split('-').map(Number);
    const signed = new Date(y, m - 1, d - 14);
    const signDate = [signed.getFullYear(), signed.getMonth() + 1, signed.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    assert.ok(last({ signDate })! > `${holiday} 14`, holiday);
    assert.notEqual(new Date(y, m - 1, d).getDay() % 6, 0, `${holiday}: deve essere un giorno feriale, o la prova non dice niente`);
  }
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
