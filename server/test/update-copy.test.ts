// Aggiornamento del database: dati di una versione più nuova rifiutati, copia prima di ogni aggiornamento. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_aggiornamento_'));
process.env.APP_DATA_DIR = path.join(dir, 'data');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { StartupStop } = await import('../src/db/versions.js');
const COPIES = path.join(dir, 'data', 'copie_aggiornamento');
const copies = () => (fs.existsSync(COPIES) ? fs.readdirSync(COPIES).sort() : []);
await initDatabase();
const afterFirstStart = copies();
await initDatabase();
const afterSecondStart = copies();

type Db = Pick<DatabaseSync, 'prepare'>;
const versionOf = (db: Db) => Number(db.prepare('SELECT MAX(version) AS v FROM db_version').get()!.v);
const LATEST = versionOf(sqlite);
/** Ciò che un avvio cambia: versione, sessioni, tabella dello schema iniziale tolta da `goBack`. */
const state = (db: Db) => ({
  version: versionOf(db),
  sessions: db.prepare('SELECT token FROM sessions').all().map((r) => r.token),
  preferences: db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'user_preferences'").get()!.n
});
const readCopy = (name: string) => {
  const db = new DatabaseSync(path.join(COPIES, name), { readOnly: true });
  try { return { ...state(db), check: db.prepare('PRAGMA integrity_check').get()!.integrity_check }; } finally { db.close(); }
};
/** Riporta il database a una versione precedente, con una sessione e senza una tabella che l'avvio ricreerebbe. */
function goBack(version: number, token: string) {
  sqlite.exec(`DROP TABLE IF EXISTS user_preferences; DELETE FROM sessions; DELETE FROM db_version WHERE version > ${version}`);
  sqlite.prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) SELECT ?, id, '2999-01-01', 'x' FROM users LIMIT 1").run(token);
}
let day = 0;
/** Un avvio, ognuno in un giorno diverso di maggio 2026. */
const start = () => { mock.timers.setTime(new Date(2026, 4, ++day, 9).getTime()); return initDatabase(); };
const name = (d: number, version: number) => `wattly_2026-05-${String(d).padStart(2, '0')}_090000_v${version}.db`;

mock.timers.enable({ apis: ['Date'] });
beforeEach(() => { day = 0; fs.rmSync(COPIES, { recursive: true, force: true }); });
after(() => { mock.timers.reset(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('prima dell\'aggiornamento si salva il database com\'era; mai su una base nuova o già aggiornata', async () => {
  assert.deepEqual([afterFirstStart, afterSecondStart], [[], []]);
  goBack(11, 'uno');
  const before = state(sqlite);
  await start();
  assert.deepEqual(state(sqlite), { version: LATEST, sessions: [], preferences: 1 });
  assert.deepEqual(copies(), [name(1, 11)]);
  assert.deepEqual(readCopy(name(1, 11)), { ...before, check: 'ok' });
  await start();
  assert.deepEqual(copies(), [name(1, 11)], 'niente da aggiornare: nessuna copia');
});

test('restano le ultime 3 copie, gli altri file della cartella non si toccano', async () => {
  fs.mkdirSync(COPIES, { recursive: true });
  const others = ['nota.txt', 'wattly_2020-01-01_090000.db', 'wattly_2020-01-01_090000_v3.db.vecchia', 'wattly_mia_v3.db'];
  // Per data e non per versione: la 9 viene prima della 10
  const old = ['wattly_2026-04-01_090000_v9.db', 'wattly_2026-04-02_090000_v10.db', 'wattly_2026-04-03_090000_v2.db'];
  for (const f of [...others, ...old]) fs.writeFileSync(path.join(COPIES, f), f);
  goBack(11, 'due');
  await start();
  assert.deepEqual(copies(), [...others, old[1], old[2], name(1, 11)].sort());
});

test('orologio del PC indietro: la copia appena fatta resta', async () => {
  fs.mkdirSync(COPIES, { recursive: true });
  const later = ['wattly_2027-01-01_090000_v8.db', 'wattly_2027-01-02_090000_v9.db', 'wattly_2027-01-03_090000_v10.db'];
  for (const f of later) fs.writeFileSync(path.join(COPIES, f), f);
  goBack(11, 'orologio');
  await start();
  assert.deepEqual(copies(), [name(1, 11), later[1], later[2]]);
});

test('una copia vecchia che non si legge non ferma l\'aggiornamento', async () => {
  goBack(11, 'occupata');
  await start();
  goBack(11, 'occupata');
  const open = mock.method(fs, 'openSync', () => { throw new Error('file occupato'); });
  try { await start(); } finally { open.mock.restore(); }
  assert.equal(open.mock.callCount(), 1);
  assert.equal(versionOf(sqlite), LATEST);
  assert.deepEqual(copies(), [name(1, 11), name(2, 11)]);
});

test('primo avvio interrotto, ancora senza utenti: nessuna copia', async () => {
  const data = path.join(dir, 'interrotto');
  fs.mkdirSync(data);
  const db = new DatabaseSync(path.join(data, 'wattly.db'));
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  db.close();
  const { readDatabaseState } = await import('../src/db/versions.js');
  assert.deepEqual(readDatabaseState(path.join(data, 'wattly.db')), { version: 1, pending: false });
});

test('copia non riuscita: nessun aggiornamento e nessuna scrittura', async () => {
  goBack(11, 'tre');
  const before = state(sqlite);
  fs.writeFileSync(COPIES, 'al posto della cartella');
  await assert.rejects(start(), /la copia non è riuscita: .+ non ha modificato i dati/);
  assert.deepEqual(state(sqlite), before);
  fs.rmSync(COPIES);
  await start();
  assert.deepEqual(copies(), [name(2, 11)]);
});

test('aggiornamento che non riesce: si ferma, lo spiega e dati e schema restano com\'erano, anche avviando più volte', async () => {
  goBack(10, 'quattro');
  // La 11 riesce e la 12 no; anche lo schema e i ruoli aggiunti prima vanno annullati
  sqlite.exec(`DELETE FROM roles WHERE slug = 'backoffice';
    INSERT INTO suppliers (slug, name, category, rules_json, updated_at) VALUES ('prova-vecchia', 'Prova', 'MANDATE_ACTIVE', '{}', 'x');
    CREATE TRIGGER prova_ferma BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'fermata di prova'); END`);
  const everything = () => JSON.stringify([state(sqlite),
    sqlite.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all(),
    ...['db_version', 'roles', 'role_permissions', 'suppliers', 'users'].map((t) => sqlite.prepare(`SELECT * FROM ${t}`).all())]);
  const [before, whole] = [state(sqlite), everything()];
  const explains = (e: Error) => {
    assert.ok(e instanceof StartupStop, `non è uno StartupStop: ${e.message}`);
    assert.ok(e.message.startsWith(`L'aggiornamento dei dati dalla versione 10 alla ${LATEST} non è riuscito: fermata di prova. Wattly non parte e i dati sono com'erano prima.`), e.message);
    assert.ok(e.message.includes(COPIES) && e.message.includes('versione di prima') && e.message.includes('«Passare a una versione nuova con i propri dati»'), e.message);
    return true;
  };
  try {
    for (let i = 0; i < 5; i++) {
      await assert.rejects(start(), explains);
      assert.equal(everything(), whole, 'dati e schema come prima');
    }
    // Il database è sempre lo stesso: una copia sola
    assert.deepEqual(copies(), [name(1, 10)]);
  } finally {
    sqlite.exec('DROP TRIGGER prova_ferma');
  }
  await start();
  assert.equal(versionOf(sqlite), LATEST);
  assert.deepEqual(copies(), [name(1, 10), name(6, 10)]);
  assert.deepEqual(readCopy(name(1, 10)), { ...before, check: 'ok' });
  sqlite.exec("DELETE FROM suppliers WHERE slug = 'prova-vecchia'");
});

test('dati di una versione più nuova: non si parte e non si scrive nulla', async () => {
  goBack(11, 'cinque');
  sqlite.prepare("INSERT INTO db_version VALUES (?, 'Futura', 'x')").run(LATEST + 1);
  const before = state(sqlite);
  try {
    await assert.rejects(start(), new RegExp(`database è alla versione ${LATEST + 1}, questo programma arriva alla ${LATEST}\\.`));
    assert.deepEqual(state(sqlite), before);
    assert.deepEqual(copies(), []);
  } finally {
    sqlite.prepare('DELETE FROM db_version WHERE version > ?').run(LATEST);
  }
});
