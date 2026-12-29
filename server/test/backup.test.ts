// Copie del database: quella non riuscita non resta e non conta, quelle dei giorni prima non si toccano. Cartella temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_copie_'));
process.env.APP_DATA_DIR = path.join(dir, 'data');
const { DB_PATH, MODULES_DIR, sqlite, UPLOADS_DIR } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { listSnapshots, runBackup, snapshotDatabase } = await import('../src/services/system/backup.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { programVersion, scanModules } = await import('../src/plugins/loader.js');
await initDatabase();
const backup = path.join(dir, 'copie');
const inDb = () => fs.readdirSync(path.join(backup, 'db')).sort();
saveSettings({ backupDir: backup, backupKeep: 2 });
mock.timers.enable({ apis: ['Date'] });
/** Copia automatica nel giorno (di maggio 2026) e all'ora indicati. */
const run = (day: number, hour: number) => { mock.timers.setTime(new Date(2026, 4, day, hour).getTime()); return runBackup('automatico'); };
beforeEach(() => { for (const d of [backup, UPLOADS_DIR, MODULES_DIR]) fs.rmSync(d, { recursive: true, force: true }); });
const write = (dir: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
};
/** File di una cartella con il loro contenuto, in ordine. */
const tree = (d: string) => (fs.readdirSync(d, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(d, f)).isFile()).map((f) => `${f.replaceAll('\\', '/')}=${fs.readFileSync(path.join(d, f), 'utf8')}`).sort();
const saved = (...p: string[]) => path.join(backup, 'file', ...p);
const MANIFEST = (id: string) => JSON.stringify({ id, name: id, version: '1.0.0', wattly: programVersion() });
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

test('cartelle sincronizzate: file veri che per Windows sembrano collegamenti si copiano, collegamenti e giunzioni no', () => {
  // Un OneDrive vero non si può provare: qui `withFileTypes` risponde come con i suoi file
  const real = fs.readdirSync;
  const like = mock.method(fs, 'readdirSync', ((d: string, o?: { withFileTypes?: boolean }) => {
    const all = (real as (d: string, o?: unknown) => unknown[])(d, o);
    if (o?.withFileTypes) for (const e of all as fs.Dirent[]) if (e.name.includes('nuvola')) Object.assign(e, { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false });
    return all;
  }) as never);
  try {
    const elsewhere = path.join(dir, 'altrove');
    write(elsewhere, { 'fuori.txt': 'x' });
    write(UPLOADS_DIR, { 'nuvola/nuvola.txt': 'sincronizzato' });
    fs.symlinkSync(elsewhere, path.join(UPLOADS_DIR, 'giunzione'), 'junction');
    for (const id of ['sincronizzato', 'collegato', 'collegato-sotto']) write(path.join(MODULES_DIR, id), { 'modulo.json': MANIFEST(id), 'index.js': '', 'nuvola/nuvola.js': '' });
    fs.symlinkSync(elsewhere, path.join(MODULES_DIR, 'collegato', 'giunzione'), 'junction');
    fs.symlinkSync(elsewhere, path.join(MODULES_DIR, 'collegato-sotto', 'nuvola', 'giunzione'), 'junction');
    const r = run(1, 13);
    assert.ok(r.ok, r.error);
    assert.deepEqual(tree(saved('uploads')), ['nuvola/nuvola.txt=sincronizzato']);
    assert.ok(fs.existsSync(saved('moduli', 'sincronizzato', 'nuvola', 'nuvola.js')) && !fs.existsSync(saved('moduli', 'collegato', 'giunzione')));
    assert.deepEqual(scanModules().map((m) => [m.folder, /è un collegamento/.test(m.problem ?? '') || m.problem]), [['collegato', true], ['collegato-sotto', true], ['sincronizzato', null]]);
  } finally { like.mock.restore(); }
});

test('moduli: la copia è uguale a quelli installati, senza i file tolti con un aggiornamento; le altre cartelle li conservano', () => {
  const module = path.join(MODULES_DIR, 'prova');
  write(module, { 'modulo.json': MANIFEST('prova'), 'index.js': '1', 'vecchio.js': '1', 'Nome.js': '1', 'parti': 'un file', 'lib/a.js': '1', 'lib/b.js': '1' });
  write(MODULES_DIR, { 'tolto/modulo.json': MANIFEST('tolto'), 'node_modules/libreria/index.js': '1', 'node_modules/vecchia/index.js': '1' });
  write(UPLOADS_DIR, { '1/documento.txt': 'x', '1/eliminato.txt': 'x' });
  assert.ok(run(1, 13).ok);
  for (const f of [path.join(UPLOADS_DIR, '1', 'eliminato.txt'), module, path.join(MODULES_DIR, 'tolto'), path.join(MODULES_DIR, 'node_modules', 'vecchia')]) fs.rmSync(f, { recursive: true });
  write(module, { 'modulo.json': MANIFEST('prova'), 'index.js': 'due', 'nome.js': '1', 'parti/a.js': 'ora una cartella', 'lib/b.js': '1' });
  const r = run(2, 13);
  assert.ok(r.ok, r.error);
  assert.deepEqual(tree(saved('moduli', 'prova')), tree(module));
  assert.deepEqual(tree(saved('moduli', 'node_modules')), ['libreria/index.js=1']);
  assert.ok(fs.existsSync(saved('moduli', 'tolto', 'modulo.json')) && fs.existsSync(saved('uploads', '1', 'eliminato.txt')), 'una cartella di modulo tolta e i documenti eliminati restano');

  // Un modulo che non si legge tutto: dalla sua copia non si toglie niente
  fs.rmSync(path.join(module, 'nome.js'));
  write(module, { 'index.js': 'nuovo e illeggibile' });
  const [read, copy] = [fs.readFileSync, fs.copyFileSync];
  const closed = (f: unknown) => { if (String(f) === path.join(module, 'index.js')) throw new Error('EBUSY: in uso da un altro programma'); };
  const mocks = [mock.method(fs, 'readFileSync', ((f: string, o: never) => { closed(f); return read(f, o); }) as never), mock.method(fs, 'copyFileSync', ((f: string, to: string) => { closed(f); copy(f, to); }) as never)];
  try {
    const failed = run(3, 13);
    assert.ok(!failed.ok && /1 file non si leggono: index\.js/.test(failed.error ?? ''), failed.error);
  } finally { for (const m of mocks) m.mock.restore(); }
  assert.ok(tree(saved('moduli', 'prova')).includes('nome.js=1') && tree(saved('moduli', 'prova')).includes('index.js=due'));
  assert.ok(run(4, 13).ok);
  assert.deepEqual(tree(saved('moduli', 'prova')), tree(module), 'letto tutto, la copia torna uguale');
});

test('cartella da scegliere: la copia automatica si fa lo stesso, accanto ai dati', () => {
  saveSettings({ backupDir: '' });
  const r = run(20, 13);
  assert.deepEqual([r.ok, r.dir], [true, path.join(dir, 'data_backup')], r.error);
  assert.deepEqual(listSnapshots().map((s) => s.name), [path.basename(r.dbFile!)]);
  saveSettings({ backupDir: backup });
});
