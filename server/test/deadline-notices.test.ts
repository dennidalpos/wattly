// Preavviso delle scadenze: 120 giorni sulle basi nuove, quelle in uso tengono il loro; email a 120, 60 e 30 senza invio in massa. Posta finta, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';
import nodemailer from 'nodemailer';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_scadenze_'));
process.env.APP_DATA_DIR = path.join(dir, 'data');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { getSettings, saveSettings } = await import('../src/services/system/settings.js');
const { saveMailSettings, sendReminders } = await import('../src/services/system/reminders.js');
const { localDay } = await import('../../shared/src/local-day.js');

/** Testi dei messaggi "inviati": nessuna posta esce. */
const sent: string[] = [];
mock.method(nodemailer, 'createTransport', () => ({ sendMail: async (m: { text: string }) => { sent.push(m.text); }, close: () => undefined }));
mock.timers.enable({ apis: ['Date'], now: new Date(2026, 4, 1, 9).getTime() });
after(() => { mock.timers.reset(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const saved = () => sqlite.prepare("SELECT value FROM app_settings WHERE key = 'expiryWarningDays'").get()?.value;
/** Come una base della versione prima, o una sua copia ripristinata: al riavvio si aggiorna. */
const updateAgain = async () => { sqlite.exec('DELETE FROM db_version WHERE version >= 21'); await initDatabase(); };
const client = (id: number, name: string, docScadenza: string | null = null) => sqlite.prepare(
  "INSERT INTO clients (id, assigned_agent_id, client_type, display_name, doc_scadenza, created_at, updated_at) VALUES (?, 1, 'PRIVATE', ?, ?, 'x', 'x')"
).run(id, name, docScadenza);
const contract = (id: number, name: string, days: number) => {
  client(id, name);
  sqlite.prepare("INSERT INTO contracts (id, client_id, assigned_agent_id, supplier_name, commodity, status, expiry_date, created_at, updated_at) VALUES (?, ?, 1, 'Alfa', 'LUCE', 'ATTIVO', ?, 'x', 'x')")
    .run(id, id, localDay(days));
};
/** Un invio: il testo mandato, oppure vuoto se non c'era niente di nuovo. */
const send = async () => { sent.length = 0; const run = await sendReminders(); assert.equal(run.error, undefined); return sent.join('\n'); };

test('base nuova: 120 giorni, senza scrivere niente', async () => {
  await initDatabase();
  assert.equal(getSettings().expiryWarningDays, 120);
  assert.equal(saved(), undefined);
});

test('base in uso senza valore salvato: resta 60, scritto', async () => {
  await updateAgain();
  assert.equal(saved(), '60');
  assert.equal(getSettings().expiryWarningDays, 60);
});

test('valore proprio: resta quello', async () => {
  saveSettings({ expiryWarningDays: 45 });
  await updateAgain();
  assert.equal(getSettings().expiryWarningDays, 45);
});

test('email: dopo l\'aggiornamento niente invio in massa, poi 120, 60 e 30 una volta ciascuno', async () => {
  sqlite.exec("UPDATE users SET email = 'agente@example.com' WHERE id = 1; DELETE FROM deadline_notices");
  contract(1, 'GIA DENTRO', 90);
  contract(2, 'VICINO', 45);
  client(3, 'DOCUMENTO', localDay(80));
  sqlite.prepare("INSERT INTO agent_mandates (id, user_id, kind, end_date, created_at, updated_at) VALUES (1, 1, 'DIRETTO', ?, 'x', 'x')").run(localDay(100));
  sqlite.prepare("INSERT INTO record_files (mandate_id, original_name, stored_path, mime_type, expiry_date, created_at) VALUES (1, 'lettera.pdf', 'x', 'application/pdf', ?, 'x')").run(localDay(110));
  await updateAgain();
  saveMailSettings({ enabled: true, hour: 0, host: 'posta.example.com', port: 25, security: 'none', user: '', from: 'avvisi@example.com', appUrl: '' });

  const first = await send();
  assert.match(first, /VICINO/);
  assert.doesNotMatch(first, /GIA DENTRO|DOCUMENTO|mandato|lettera|Entro 120/i);

  contract(4, 'NUOVO', 100);
  const at120 = await send();
  assert.match(at120, /Entro 120 giorni:\n.*NUOVO/);
  assert.doesNotMatch(at120, /VICINO|GIA DENTRO/);
  assert.equal(await send(), '');

  const day = (n: number) => mock.timers.setTime(new Date(2026, 4, 1 + n, 9).getTime());
  day(45); // NUOVO a 55 giorni, GIA DENTRO a 45
  const at60 = await send();
  assert.match(at60, /Entro 60 giorni:\n(- .*\n)*- .*NUOVO/);
  assert.match(at60, /GIA DENTRO/);
  assert.equal(await send(), '');

  day(75); // NUOVO a 25 giorni
  assert.match(await send(), /Entro 30 giorni:\n(- .*\n)*- .*NUOVO/);
  assert.equal(await send(), '');
  day(80);
  assert.doesNotMatch(await send(), /NUOVO/);
});
