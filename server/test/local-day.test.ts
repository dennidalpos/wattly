// "Oggi" segue l'orologio del PC: poco dopo mezzanotte in Italia per toISOString è ancora ieri. Dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, mock, test } from 'node:test';

// Fuso fissato qui: i controlli di GitHub girano in UTC, dove il difetto non si vedrebbe
process.env.TZ = 'Europe/Rome';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_giorno_'));
process.env.APP_DATA_DIR = dir;
const { localDay, localDayOf } = await import('../../shared/src/local-day.js');
const { clientJourney } = await import('../../shared/src/client-journey.js');
const { sqlite } = await import('../src/db/connection.js');
const { computeOfferStatus } = await import('../src/services/documents/offer-status.js');
const { pickPlan } = await import('../src/services/contracts/mandate-plans.js');

const at = (iso: string) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: new Date(iso) }); };
/** Mezzanotte e mezza del 15: d'inverno un'ora avanti su UTC, d'estate due. */
const MIDNIGHT = [['2026-01-14T23:30:00.000Z', '2026-01-14', '2026-01-15'], ['2026-07-14T22:30:00.000Z', '2026-07-14', '2026-07-15']] as const;

afterEach(() => mock.timers.reset());
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('giorno locale: subito prima e subito dopo la mezzanotte, d\'inverno e d\'estate', () => {
  assert.equal(new Date('2026-07-14T22:30:00Z').getHours(), 0, 'il fuso di prova è attivo');
  for (const [now, yesterday, today] of MIDNIGHT) {
    at(now);
    assert.deepEqual([localDay(), localDay(-1), localDayOf(now)], [today, yesterday, today]);
  }
  assert.equal(localDay(0, new Date('2026-01-14T22:59:59Z')), '2026-01-14');
  assert.equal(localDay(0, new Date('2026-07-14T21:59:59Z')), '2026-07-14');
});

test('giorni di distanza: il cambio dell\'ora non ne salta e non ne ripete', () => {
  // 29 marzo di 23 ore, 25 ottobre di 25; alle 00:30 e alle 23:30
  for (const [now, from, to] of [['2026-03-28T23:30:00Z', '2026-03-28', '2026-03-30'], ['2026-03-29T21:30:00Z', '2026-03-28', '2026-03-30'],
    ['2026-10-24T22:30:00Z', '2026-10-24', '2026-10-26'], ['2026-10-25T22:30:00Z', '2026-10-24', '2026-10-26']]) {
    assert.deepEqual([localDay(-1, new Date(now)), localDay(1, new Date(now))], [from, to], now);
  }
  assert.equal(localDay(30, new Date('2026-12-14T23:30:00Z')), '2027-01-14');
});

test('valori salvati: una data senza ora e un valore non leggibile restano come sono', () => {
  assert.equal(localDayOf('2026-07-14'), '2026-07-14');
  assert.equal(localDayOf(''), '');
  assert.equal(localDayOf('non leggibile'), 'non leggib');
});

test('CTE: scaduta da ieri o in scadenza tra 30 giorni anche a cavallo del cambio dell\'ora', () => {
  at('2026-03-30T08:00:00Z');
  assert.equal(computeOfferStatus('2026-03-29'), 'SCADUTA');
  at('2026-10-10T08:00:00Z');
  assert.deepEqual([computeOfferStatus('2026-10-10'), computeOfferStatus('2026-11-09'), computeOfferStatus('2026-11-10')], ['IN_SCADENZA', 'IN_SCADENZA', 'VALIDA']);
});

test('piano provvigionale che parte oggi: vale da mezzanotte', () => {
  const plan = (id: number, validFrom: string | null, validTo: string | null) => ({ id, supplierId: 1, clientType: null, commodity: null, offerName: null, level: null, validFrom, validTo });
  for (const [now, yesterday, today] of MIDNIGHT) {
    at(now);
    const found = pickPlan([plan(1, null, yesterday), plan(2, today, null)] as never, { supplierId: 1, commodity: 'LUCE', offerName: null, clientType: 'PRIVATE', signDate: null }, null);
    assert.equal(found?.id, 2);
  }
});

test('percorso del cliente: la pratica senza firma vale dal giorno locale in cui è stata scritta', () => {
  const ct = { commodity: 'LUCE', supplyPointId: 1, sourceSection: 'MANUAL', operationType: 'SWITCH' };
  for (const [now, yesterday, today] of MIDNIGHT) {
    const contracts = [{ ...ct, id: 1, status: 'BOZZA', createdAt: now }, { ...ct, id: 2, status: 'ATTIVO', signDate: yesterday, expiryDate: today }];
    const j = clientJourney({ client: {}, supplyPoints: [{ id: 1 }], contracts, media: [] }, today);
    assert.equal(j.contract?.id, 1, 'la bozza di oggi chiude la pratica firmata ieri');
  }
});

test('nuova pratica e Oggi, con l\'orologio poco dopo mezzanotte', async (t) => {
  const { default: express } = await import('express');
  const { createSession } = await import('../src/middleware/auth.js');
  const { contractsRouter } = await import('../src/routes/contracts.js');
  const { dashboardRouter } = await import('../src/routes/dashboard.js');
  const { initDatabase } = await import('../src/db/init.js');
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0');
  const userId = Number(sqlite.prepare("SELECT id FROM users WHERE role = 'admin'").get()!.id);
  const app = express().use(express.json()).use('/contracts', contractsRouter).use('/dashboard', dashboardRouter);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise((ok) => { server.once('listening', ok); });
  for (const [now, yesterday, today] of MIDNIGHT) {
    at(now);
    sqlite.exec('DELETE FROM timeline_events; DELETE FROM contracts; DELETE FROM clients');
    const clientId = Number(sqlite.prepare("INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (?, 'PRIVATE', 'ROSSI MARIA', ?, ?)").run(userId, now, now).lastInsertRowid);
    const token = await createSession(userId, 'prova');
    const call = async (url: string, body?: object) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
        method: body ? 'POST' : 'GET', body: body && JSON.stringify({ clientId, supplierName: 'Fornitore Prova', ...body }),
        headers: { 'User-Agent': 'prova', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      });
      return await r.json() as Record<string, any>;
    };
    const { contract } = await call('/contracts', { commodity: 'LUCE' });
    assert.equal(contract.signDate, today, 'data firma non mandata: oggi');
    assert.equal(contract.createdAt, now, 'data e ora complete restano in UTC');
    const unsigned = (await call('/contracts', { commodity: 'LUCE', signDate: '' })).contract;
    assert.equal(sqlite.prepare('SELECT event_date AS d FROM timeline_events WHERE contract_id = ?').get(unsigned.id)!.d, today, 'cronologia');
    await call('/contracts', { commodity: 'GAS', status: 'ATTIVO', expiryDate: yesterday });
    // Luce e gas: due pratiche sulla stessa fornitura sarebbero un rinnovo
    await call('/contracts', { commodity: 'LUCE', status: 'ATTIVO', expiryDate: today });
    const board = await call('/dashboard/today');
    assert.deepEqual([board.today, board.expiredCount, board.expiringCount], [today, 1, 2], 'scaduta ieri, in scadenza oggi');
  }
});
