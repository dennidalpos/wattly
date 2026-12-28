// Copie del database: quella non riuscita non resta e non conta, quelle dei giorni prima non si toccano. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_copie_'));
process.env.APP_DATA_DIR = path.join(dir, 'data');
const { DB_PATH, sqlite, UPLOADS_DIR } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { listSnapshots, runBackup, snapshotDatabase } = await import('../src/services/system/backup.js');
const { saveSettings } = await import('../src/services/system/settings.js');
await initDatabase();
const backup = path.join(dir, 'copie');
const inDb = () => fs.readdirSync(path.join(backup, 'db')).sort();
saveSettings({ backupDir: backup, backupKeep: 2 });
mock.timers.enable({ apis: ['Date'] });
/** Copia automatica nel giorno (di maggio 2026) e all'ora indicati. */
const run = (day: number, hour: number) => { mock.timers.setTime(new Date(2026, 4, day, hour).getTime()); return runBackup('automatico'); };
beforeEach(() => fs.rmSync(backup, { recursive: true, force: true }));
after(() => { mock.timers.reset(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('copia del database non riuscita: non resta, non è in elenco e non scalza quelle buone', () => {
  assert.ok(run(1, 13).ok && run(2, 13).ok);
  const good = ['wattly_2026-05-01_130000.db', 'wattly_2026-05-02_130000.db'];
  assert.deepEqual(inDb(), good);
  // Un indice su una funzione che il server non conosce fa fallire VACUUM INTO a file già creato
  const other = new DatabaseSync(DB_PATH);
  other.function('prova', { deterministic: true }, (x) => x);
  other.exec('CREATE TABLE prova_copia (x); CREATE INDEX prova_copia_x ON prova_copia (prova(x))');
  try {
    const failed = run(3, 13);
    assert.ok(!failed.ok && /no such function/.test(failed.error ?? ''), failed.error);
    assert.equal(failed.dbFile, undefined);
    assert.deepEqual(inDb(), good);
    assert.deepEqual(listSnapshots().map((s) => s.name), good.toReversed());
    const manual = path.join(dir, 'wattly_backup_prova.db');
    assert.throws(() => snapshotDatabase(manual), /no such function/);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('wattly_backup_')), [], 'anche per lo scaricamento');
  } finally {
    other.exec('DROP TABLE prova_copia');
    other.close();
  }
  assert.ok(run(4, 13).ok);
  assert.deepEqual(inDb(), [good[1], 'wattly_2026-05-04_130000.db']);
});

test('copie con una data più avanti: quella appena fatta resta, e il numero di copie è quello impostato', () => {
  // Orologio del PC sbagliato per un giorno, o copie di un altro PC nella stessa cartella
  fs.mkdirSync(path.join(backup, 'db'), { recursive: true });
  for (const f of ['wattly_2031-01-01_130000.db', 'wattly_2031-01-02_130000.db']) fs.writeFileSync(path.join(backup, 'db', f), 'x');
  const made = ['wattly_2026-05-01_130000.db', 'wattly_2026-05-02_130000.db'];
  for (const [i, name] of made.entries()) {
    const r = run(i + 1, 13);
    assert.ok(r.ok && path.basename(r.dbFile!) === name && fs.existsSync(r.dbFile!), r.error);
    assert.deepEqual(inDb(), [name, 'wattly_2031-01-02_130000.db']);
  }
  saveSettings({ backupKeep: 1 });
  try {
    assert.ok(run(3, 13).ok);
    assert.deepEqual(inDb(), ['wattly_2026-05-03_130000.db'], 'con una copia sola è quella appena fatta');
  } finally { saveSettings({ backupKeep: 2 }); }
});

test('copia lasciata a metà da un processo chiuso: non conta e si toglie alla copia successiva', () => {
  fs.mkdirSync(path.join(backup, 'db'), { recursive: true });
  for (const f of ['wattly_2026-05-01_130000.db.parziale', 'wattly_2026-05-01_130000.db.parziale-journal', 'wattly_a_mano.db']) fs.writeFileSync(path.join(backup, 'db', f), 'x');
  assert.deepEqual(listSnapshots(), []);
  assert.ok(run(2, 13).ok);
  assert.deepEqual(inDb(), ['wattly_2026-05-02_130000.db', 'wattly_a_mano.db']);
});

test('tentativi dopo un errore: si sostituisce solo la copia dello stesso giorno', () => {
  // Al posto del file da copiare c'è una cartella: database copiato, esito non riuscito
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, 'bloccato.txt'), 'x');
  fs.mkdirSync(path.join(backup, 'file', 'uploads', 'bloccato.txt'), { recursive: true });
  saveSettings({ backupKeep: 14 });
  for (const [day, hour] of [[1, 13], [1, 14], [2, 13], [2, 14], [3, 13]]) {
    const r = run(day, hour);
    assert.ok(!r.ok && r.dbFile && /1 file non si leggono/.test(r.error ?? ''), r.error);
  }
  assert.deepEqual(inDb(), ['wattly_2026-05-01_140000.db', 'wattly_2026-05-02_140000.db', 'wattly_2026-05-03_130000.db']);
});
