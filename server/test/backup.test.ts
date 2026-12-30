// Copie del database (Formato 2, cartelle numerate per retention): quella non riuscita non resta e non conta, quelle dei giorni prima non si toccano.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_copie_'));
process.env.APP_DATA_DIR = path.join(dir, 'data');
const { DB_PATH, MODULES_DIR, sqlite, UPLOADS_DIR } = await import('../src/db/connection.js');
const { removeAside, removeOldAsides } = await import('../src/db/restore-exchange.js');
const { initDatabase } = await import('../src/db/init.js');
const { listSnapshots, runBackup, SLOT_RE, snapshotDatabase } = await import('../src/services/system/backup.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { programVersion, scanModules } = await import('../src/plugins/loader.js');
await initDatabase();
const backup = path.join(dir, 'copie');
const slots = () => (fs.existsSync(backup) ? fs.readdirSync(backup).filter((f) => SLOT_RE.test(f)).sort() : []);
saveSettings({ backupDir: backup, backupKeep: 2 });
mock.timers.enable({ apis: ['Date'] });
/** Copia automatica nel giorno (di maggio 2026) e all'ora indicati. */
const run = (day: number, hour: number) => { mock.timers.setTime(new Date(2026, 4, day, hour).getTime()); return runBackup('automatico'); };
beforeEach(() => { for (const d of [backup, UPLOADS_DIR, MODULES_DIR]) fs.rmSync(d, { recursive: true, force: true }); });
const write = (d: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), text); }
};
/** File di una cartella con il loro contenuto, in ordine. */
const tree = (d: string) => (fs.readdirSync(d, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(d, f)).isFile()).map((f) => `${f.replaceAll('\\', '/')}=${fs.readFileSync(path.join(d, f), 'utf8')}`).sort();
const MANIFEST = (id: string) => JSON.stringify({ id, name: id, version: '1.0.0', wattly: programVersion() });
after(() => { mock.timers.reset(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('copia del database non riuscita: non resta, non è in elenco e non scalza quelle buone', () => {
  assert.ok(run(1, 13).ok && run(2, 13).ok);
  const good = ['backup_01_2026-05-02_130000', 'backup_02_2026-05-01_130000'];
  assert.deepEqual(slots(), good);
  // Un indice su una funzione che il server non conosce fa fallire VACUUM INTO a file già creato
  const other = new DatabaseSync(DB_PATH);
  other.function('prova', { deterministic: true }, (x) => x);
  other.exec('CREATE TABLE prova_copia (x); CREATE INDEX prova_copia_x ON prova_copia (prova(x))');
  try {
    const failed = run(3, 13);
    assert.ok(!failed.ok && /no such function/.test(failed.error ?? ''), failed.error);
    assert.equal(failed.dbFile, undefined);
    assert.deepEqual(slots(), good);
    assert.deepEqual(listSnapshots().map((s) => s.name), good);
    const manual = path.join(dir, 'wattly_backup_prova.db');
    assert.throws(() => snapshotDatabase(manual), /no such function/);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('wattly_backup_')), [], 'anche per lo scaricamento');
  } finally {
    other.exec('DROP TABLE prova_copia');
    other.close();
  }
  assert.ok(run(4, 13).ok);
  assert.deepEqual(slots(), ['backup_01_2026-05-04_130000', 'backup_02_2026-05-02_130000']);
});

test('copie con una data più avanti: quella appena fatta resta sempre slot 01, e il numero è quello impostato', () => {
  // Orologio del PC sbagliato per un giorno: uno slot già numerato con data futura slitta verso il basso
  fs.mkdirSync(path.join(backup, 'backup_01_2031-01-01_130000'), { recursive: true });
  fs.writeFileSync(path.join(backup, 'backup_01_2031-01-01_130000', 'wattly.db'), 'x');
  fs.mkdirSync(path.join(backup, 'backup_02_2031-01-02_130000'), { recursive: true });
  fs.writeFileSync(path.join(backup, 'backup_02_2031-01-02_130000', 'wattly.db'), 'x');
  const r1 = run(1, 13);
  assert.ok(r1.ok && r1.backupFolder === 'backup_01_2026-05-01_130000', r1.error);
  assert.deepEqual(slots(), ['backup_01_2026-05-01_130000', 'backup_02_2031-01-01_130000']);
  saveSettings({ backupKeep: 1 });
  try {
    const r2 = run(3, 13);
    assert.ok(r2.ok && r2.backupFolder === 'backup_01_2026-05-03_130000', r2.error);
    assert.deepEqual(slots(), ['backup_01_2026-05-03_130000'], 'con una copia sola è quella appena fatta');
  } finally { saveSettings({ backupKeep: 2 }); }
});

test('copia lasciata a metà da un processo chiuso: non conta e si toglie alla copia successiva', () => {
  fs.mkdirSync(path.join(backup, '_backup_in_corso_2026-05-01_130000'), { recursive: true });
  fs.writeFileSync(path.join(backup, '_backup_in_corso_2026-05-01_130000', 'wattly.db'), 'x');
  fs.mkdirSync(path.join(backup, 'db'), { recursive: true });
  for (const f of ['wattly_2026-05-01_130000.db.parziale', 'wattly_a_mano.db']) fs.writeFileSync(path.join(backup, 'db', f), 'x');
  assert.deepEqual(listSnapshots(), []);
  assert.ok(run(2, 13).ok);
  assert.deepEqual(slots(), ['backup_01_2026-05-02_130000']);
  assert.equal(fs.existsSync(path.join(backup, '_backup_in_corso_2026-05-01_130000')), false);
});

test('tentativi dopo un errore: si sostituisce solo la copia dello stesso giorno', () => {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const lockedFile = path.join(UPLOADS_DIR, 'bloccato.txt');
  fs.writeFileSync(lockedFile, 'x');
  const origCopy = fs.copyFileSync;
  const mockCopy = mock.method(fs, 'copyFileSync', ((s: string, d: string) => {
    if (String(s) === lockedFile) throw new Error('EBUSY: in uso');
    origCopy(s, d);
  }) as never);
  saveSettings({ backupKeep: 14 });
  try {
    for (const [day, hour] of [[1, 13], [1, 14], [2, 13], [2, 14], [3, 13]]) {
      const r = run(day, hour);
      assert.ok(!r.ok && r.dbFile && /1 file non si leggono/.test(r.error ?? ''), r.error);
    }
  } finally { mockCopy.mock.restore(); }
  assert.deepEqual(slots(), [
    'backup_01_2026-05-03_130000',
    'backup_02_2026-05-02_140000',
    'backup_03_2026-05-01_140000'
  ]);
});

test('cartelle sincronizzate: file veri che per Windows sembrano collegamenti si copiano, collegamenti e giunzioni no', () => {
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
    const slotDir = path.join(backup, r.backupFolder!);
    assert.deepEqual(tree(path.join(slotDir, 'uploads')), ['nuvola/nuvola.txt=sincronizzato']);
    assert.ok(fs.existsSync(path.join(slotDir, 'moduli', 'sincronizzato', 'nuvola', 'nuvola.js')) && !fs.existsSync(path.join(slotDir, 'moduli', 'collegato', 'giunzione')));
    assert.deepEqual(scanModules().map((m) => [m.folder, /è un collegamento/.test(m.problem ?? '') || m.problem]), [['collegato', true], ['collegato-sotto', true], ['sincronizzato', null]]);
  } finally { like.mock.restore(); }
});

test('moduli: ogni slot Formato 2 fotografa esattamente lo stato installato di quel momento', () => {
  const mod = path.join(MODULES_DIR, 'prova');
  write(mod, { 'modulo.json': MANIFEST('prova'), 'index.js': '1', 'vecchio.js': '1', 'Nome.js': '1', 'parti': 'un file', 'lib/a.js': '1', 'lib/b.js': '1' });
  write(MODULES_DIR, { 'tolto/modulo.json': MANIFEST('tolto'), 'node_modules/libreria/index.js': '1', 'node_modules/vecchia/index.js': '1' });
  write(UPLOADS_DIR, { '1/documento.txt': 'x', '1/eliminato.txt': 'x' });
  const r1 = run(1, 13);
  assert.ok(r1.ok, r1.error);
  for (const f of [path.join(UPLOADS_DIR, '1', 'eliminato.txt'), mod, path.join(MODULES_DIR, 'tolto'), path.join(MODULES_DIR, 'node_modules', 'vecchia')]) fs.rmSync(f, { recursive: true });
  write(mod, { 'modulo.json': MANIFEST('prova'), 'index.js': 'due', 'nome.js': '1', 'parti/a.js': 'ora una cartella', 'lib/b.js': '1' });
  const r2 = run(2, 13);
  assert.ok(r2.ok, r2.error);
  const slot1 = path.join(backup, r2.backupFolder!);
  const slot2 = path.join(backup, slots()[1]);
  assert.deepEqual(tree(path.join(slot1, 'moduli', 'prova')), tree(mod));
  assert.deepEqual(tree(path.join(slot1, 'moduli', 'node_modules')), ['libreria/index.js=1']);
  assert.ok(fs.existsSync(path.join(slot2, 'moduli', 'tolto', 'modulo.json')) && fs.existsSync(path.join(slot2, 'uploads', '1', 'eliminato.txt')), 'lo slot precedente conserva la fotografia del giorno prima');
  assert.equal(fs.existsSync(path.join(slot1, 'moduli', 'tolto')), false, 'il nuovo slot rispecchia lo stato pulito attuale');
});

test('cartella da scegliere: la copia automatica si fa lo stesso, accanto ai dati', () => {
  saveSettings({ backupDir: '' });
  const r = run(20, 13);
  assert.deepEqual([r.ok, r.dir], [true, path.join(dir, 'data_backup')], r.error);
  assert.deepEqual(listSnapshots().map((s) => s.name), [r.backupFolder]);
  saveSettings({ backupDir: backup });
});

test('cartelle di sicurezza ripristino: removeAside valida nomi/collegamenti e removeOldAsides pulisce oltre 7 giorni', async () => {
  const dataDir = path.join(dir, 'data');
  const oldName = 'data_prima_del_ripristino_2026-05-01_100000';
  const keepOldName = 'data_prima_del_ripristino_2026-05-02_100000';
  const recentName = 'data_prima_del_ripristino_2026-05-18_100000';
  const targetName = 'data_prima_del_ripristino_2026-05-19_100000';
  const linkName = 'data_prima_del_ripristino_2026-05-03_100000';
  const external = path.join(dir, 'esterno_non_toccare');
  write(path.join(dir, oldName), { 'a.txt': 'vecchia' });
  write(path.join(dir, keepOldName), { 'b.txt': 'da tenere' });
  write(path.join(dir, recentName), { 'c.txt': 'recente' });
  write(path.join(dir, targetName), { 'd.txt': 'confermata' });
  write(external, { 'e.txt': 'intatto' });
  fs.symlinkSync(external, path.join(dir, linkName), 'junction');

  assert.equal(await removeAside(dataDir, 'altro_nome'), false);
  assert.equal(await removeAside(dataDir, `../${targetName}`), false);
  assert.equal(await removeAside(dataDir, linkName), false);
  assert.equal(await removeAside(dataDir, targetName), true);
  assert.equal(fs.existsSync(path.join(dir, targetName)), false);
  assert.equal(fs.existsSync(external), true);

  mock.timers.setTime(new Date(2026, 4, 20, 12).getTime());
  const removed = await removeOldAsides(dataDir, 7, keepOldName);
  assert.deepEqual(removed, [oldName]);
  assert.equal(fs.existsSync(path.join(dir, oldName)), false);
  assert.equal(fs.existsSync(path.join(dir, keepOldName)), true);
  assert.equal(fs.existsSync(path.join(dir, recentName)), true);
  assert.equal(fs.existsSync(external), true);
  fs.unlinkSync(path.join(dir, linkName));
  for (const n of [keepOldName, recentName, 'esterno_non_toccare']) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
});
