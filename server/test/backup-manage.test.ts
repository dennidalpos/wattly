import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const TEST_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_bak_mgr_data_'));
const TEST_BACKUP = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_bak_mgr_dir_'));
process.env.APP_DATA_DIR = TEST_DATA;

const { initDatabase } = await import('../src/db/init.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { deleteBackupCopy, holdForRestore, listSnapshots, runBackup } = await import('../src/services/system/backup.js');
const { listServerDirectories } = await import('../src/services/system/folder-picker.js');
const { UPLOADS_DIR, sqlite } = await import('../src/db/connection.js');

before(async () => {
  await initDatabase();
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, 'prova.txt'), 'contenuto invariato hardlink');
  saveSettings({ backupDir: TEST_BACKUP, backupKeep: 10 });
});

after(() => {
  holdForRestore(null);
  sqlite.close();
  fs.rmSync(TEST_DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.rmSync(TEST_BACKUP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('gestione ed eliminazione backup', () => {
  it('elimina uno slot Formato 2 preservando gli hardlink adiacenti e rinumera gli slot propri', () => {
    const r1 = runBackup('test-1');
    const r2 = runBackup('test-2');
    const r3 = runBackup('test-3');
    assert.equal(r1.ok && r2.ok && r3.ok, true);

    const before = listSnapshots().filter((s) => s.format === 2);
    assert.equal(before.length, 3);
    assert.deepEqual(before.map((s) => s.slot), [1, 2, 3]);

    // Rimuove la copia più recente (#01)
    const deleted = deleteBackupCopy(TEST_BACKUP, before[0].name);
    assert.equal(deleted.format, 2);
    assert.equal(deleted.renumbered, 2);

    const afterList = listSnapshots().filter((s) => s.format === 2);
    assert.equal(afterList.length, 2);
    assert.deepEqual(afterList.map((s) => s.slot), [1, 2]);

    // Il file condiviso via hardlink resta integro nelle copie superstiti
    const keptFile = path.join(TEST_BACKUP, afterList[0].name, 'uploads', 'prova.txt');
    assert.equal(fs.readFileSync(keptFile, 'utf8'), 'contenuto invariato hardlink');
  });

  it('elimina anche le vecchie copie Formato 1 in db/', () => {
    const legacyDir = path.join(TEST_BACKUP, 'db');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyName = 'wattly_2025-01-01_100000.db';
    fs.writeFileSync(path.join(legacyDir, legacyName), 'fake-legacy');
    const res = deleteBackupCopy(TEST_BACKUP, legacyName);
    assert.equal(res.format, 1);
    assert.equal(fs.existsSync(path.join(legacyDir, legacyName)), false);
  });

  it('blocca nomi non validi, path traversal, DATA_DIR e cartelle non-backup', () => {
    assert.throws(() => deleteBackupCopy(TEST_BACKUP, '../fuori.db'));
    assert.throws(() => deleteBackupCopy(TEST_BACKUP, 'cartella_a_caso'));
    assert.throws(() => deleteBackupCopy(TEST_DATA, 'backup_01_2026-01-01_000000'));
    fs.mkdirSync(path.join(TEST_BACKUP, 'backup_99_2026-01-01_000000'), { recursive: true });
    // Senza wattly.db deve essere rifiutata
    assert.throws(() => deleteBackupCopy(TEST_BACKUP, 'backup_99_2026-01-01_000000'));
    fs.rmSync(path.join(TEST_BACKUP, 'backup_99_2026-01-01_000000'), { recursive: true, force: true });
  });

  it('rifiuta eliminazione mentre è attivo holdForRestore', () => {
    const current = listSnapshots().filter((s) => s.format === 2)[0];
    holdForRestore(path.join(TEST_BACKUP, current.name));
    try {
      assert.throws(() => deleteBackupCopy(TEST_BACKUP, current.name), /ripristino/i);
    } finally {
      holdForRestore(null);
    }
  });

  it('listServerDirectories elenca sottocartelle reali senza esporre file', () => {
    const sub = path.join(TEST_BACKUP, 'sottocartella_prova');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(TEST_BACKUP, 'segreto.txt'), 'non deve comparire');
    const listing = listServerDirectories(TEST_BACKUP);
    assert.ok(listing.dirs.some((d) => d.name === 'sottocartella_prova'));
    assert.ok(!listing.dirs.some((d) => d.name === 'segreto.txt'));
    const roots = listServerDirectories('');
    assert.ok(roots.drives.length > 0);
  });
});
