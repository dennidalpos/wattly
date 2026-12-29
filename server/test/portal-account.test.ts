// Account del portale: se l'indirizzo cambia sito mentre la password viene verificata, non si salva nulla.
// Il connettore è finto (quelli veri stanno nei moduli): nessuna richiesta esce. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { messageToEnglish } from '../../shared/src/messages-en.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_account_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { createSession } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/security.js');
const { activeModules } = await import('../src/plugins/index.js');
const { portalRouter } = await import('../src/routes/portal.js');

let tried = 0;
/** Cosa succede al portale mentre il connettore prova la password. */
let during = () => {};
activeModules.push({ id: 'prova', name: 'Prova', version: '1.0.0', plugin: { portal: {
  adapter: 'finto',
  testLogin: async () => { tried++; during(); return { ok: true }; },
  startSync: () => { throw new Error('non usato'); },
  getJob: () => undefined
} } });

const app = express();
app.use(cookieParser(), express.json());
app.use('/api/portal', portalRouter);
app.use(errorHandler);
let server: ReturnType<typeof app.listen>;
let token = '';
let portalId = 0;

before(async () => {
  await initDatabase();
  sqlite.exec('UPDATE users SET must_change_password = 0');
  const { id } = sqlite.prepare('SELECT id FROM users LIMIT 1').get() as { id: number };
  token = await createSession(id, 'prova');
  // Il portale lo registra l'avvio, dal modulo: che non dice l'indirizzo
  portalId = (sqlite.prepare("SELECT id FROM portals WHERE adapter = 'finto'").get() as { id: number }).id;
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
});
after(() => { server.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const send = (method: string, what: string, body: unknown) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/portal/${portalId}/${what}`, {
  method,
  headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'prova', 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});
const connect = (password: string) => send('PUT', 'account', { username: 'agente', password });
const saved = () => sqlite.prepare('SELECT secret_enc FROM portal_accounts WHERE portal_id = ?').get(portalId) as { secret_enc: string } | undefined;

test('indirizzo da inserire: accesso e aggiornamento si fermano e dicono dove si scrive', async () => {
  sqlite.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, created_at, updated_at) VALUES (1, ?, 'agente', '2026-01-01', '2026-01-01')").run(portalId);
  for (const r of [await connect('PasswordDiProva1'), await send('POST', 'sync', { password: 'PasswordDiProva1' })]) {
    assert.equal(r.status, 409);
    const { error } = (await r.json()) as { error: string };
    assert.match(error, /da inserire.*Impostazioni → Moduli/);
    assert.match(messageToEnglish(error), /still has to be entered.*Settings → Modules/);
  }
  assert.equal(tried, 0, 'la password non esce');
  sqlite.exec('DELETE FROM portal_accounts');
  sqlite.prepare("UPDATE portals SET base_url = 'https://vecchio.example.com' WHERE id = ?").run(portalId);
});

test('indirizzo cambiato durante la verifica: 409 e la password non si salva', async () => {
  during = () => { sqlite.prepare("UPDATE portals SET base_url = 'https://nuovo.example.com' WHERE id = ?").run(portalId); };
  const refused = await connect('PasswordDiProva1');
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /indirizzo del portale è cambiato/);
  assert.equal(saved(), undefined);
  // Con l'indirizzo fermo si collega
  during = () => {};
  assert.equal((await connect('PasswordDiProva1')).status, 200);
  assert.ok(saved()?.secret_enc);
});
