import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { addTags, formatTags, hasTag, parseTags, removeTag, TAG_MAX_LENGTH, tagsError, TAGS_MAX } from '../../shared/src/client-tags.js';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_etichette_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { enforceTextCase } = await import('../src/db/text-case.js');
const { bulkTag, readClientTags, usedTags } = await import('../src/services/clients/tags.js');
const { moveClient } = await import('../src/services/clients/portfolio.js');
const { importTable } = await import('../src/services/clients/table-import.js');
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });
type User = Parameters<typeof usedTags>[0];

const now = '2026-12-31T10:00:00.000Z';
let anna: User, bruno: User, boss: User;
const user = (name: string, permissions: string[] = []) => {
  const id = Number(sqlite.prepare("INSERT INTO users (username, email, password_hash, full_name, created_at) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@example.com`, name, now).lastInsertRowid);
  return { id, fullName: name, permissions } as unknown as User;
};
const client = (owner: User, name: string, tags: string | null) =>
  Number(sqlite.prepare('INSERT INTO clients (assigned_agent_id, display_name, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(owner.id, name, tags, now, now).lastInsertRowid);
const tagsOf = (id: number) => (sqlite.prepare('SELECT tags FROM clients WHERE id = ?').get(id) as { tags: string | null }).tags;

before(async () => {
  await initDatabase();
  enforceTextCase();
  anna = user('anna-etichette');
  bruno = user('bruno-etichette');
  boss = user('capo-etichette', ['clients.all']);
});

test('lettura e scrittura: separatori, spazi, doppioni anche accentati, limiti', () => {
  assert.deepEqual(parseTags('  Casa ;Più   sole, casa\nPIÙ SOLE,, '), ['Casa', 'Più sole']);
  assert.equal(formatTags([' ']), null);
  assert.deepEqual(addTags('Casa', 'CASA; Ufficio'), ['Casa', 'Ufficio']);
  assert.deepEqual(removeTag('Città, Casa', 'CITTÀ'), ['Casa']);
  assert.equal(hasTag('PROVA', 'PRO'), false);
  assert.equal(hasTag('ÈLITE', 'èlite'), true);
  assert.equal(tagsError(['x'.repeat(TAG_MAX_LENGTH)]), null);
  assert.match(tagsError(['x'.repeat(TAG_MAX_LENGTH + 1)])!, /troppo lunga/);
  assert.match(tagsError(Array.from({ length: TAGS_MAX + 1 }, (_, i) => String(i)))!, /Troppe etichette/);
  assert.equal(readClientTags(''), null);
  assert.equal(readClientTags(['a', 'A', 'b']), 'a, b');
  assert.throws(() => readClientTags('x'.repeat(41)), { status: 400 });
});

test('suggerimenti e azione in blocco: solo i clienti che si vedono, tutto o niente', async () => {
  const a1 = client(anna, 'Uno', 'però, Casa');
  const a2 = client(anna, 'Due', null);
  const b1 = client(bruno, 'Tre', 'Segreta');
  assert.equal(tagsOf(a1), 'PERÒ, CASA', 'il testo segue l\'impostazione, accenti compresi');
  assert.deepEqual(usedTags(anna), [{ label: 'CASA', count: 1 }, { label: 'PERÒ', count: 1 }]);
  assert.deepEqual(usedTags(boss).map((t) => t.label), ['CASA', 'PERÒ', 'SEGRETA']);

  await assert.rejects(bulkTag(anna, { clientIds: [a2, b1], tag: 'Nuova', action: 'add' }), { status: 404 });
  assert.equal(tagsOf(a2), null);
  assert.deepEqual(await bulkTag(anna, { clientIds: [a1, a2], tag: 'Però', action: 'add' }), { updated: 1, unchanged: 1 });
  assert.equal(tagsOf(a2), 'PERÒ');
  assert.deepEqual(await bulkTag(anna, { clientIds: [a1, a2], tag: 'casa', action: 'remove' }), { updated: 1, unchanged: 1 });
  assert.equal(tagsOf(a1), 'PERÒ');
  assert.deepEqual(await bulkTag(anna, { clientIds: [a1, a2], tag: 'PERÒ', action: 'remove' }), { updated: 2, unchanged: 0 });
  assert.equal(tagsOf(a1), null);
  await assert.rejects(bulkTag(anna, { clientIds: [a1], tag: 'a, b', action: 'add' }), { status: 400 });

  // Un cliente già pieno annulla anche le modifiche agli altri
  const full = client(anna, 'Pieno', Array.from({ length: TAGS_MAX }, (_, i) => `e${i}`).join(', '));
  await assert.rejects(bulkTag(anna, { clientIds: [a1, full], tag: 'Altra', action: 'add' }), { status: 400 });
  assert.equal(tagsOf(a1), null);

  // Passando di agente le etichette vanno con il cliente
  moveClient(b1, anna.id, boss.id);
  assert.equal(tagsOf(b1), 'SEGRETA');
  assert.ok(usedTags(anna).some((t) => t.label === 'SEGRETA'));
  assert.deepEqual(usedTags(bruno), []);
});

test('importazione: le etichette entrano nelle schede nuove, quelle non valide vanno nelle note', () => {
  const long = 'L'.repeat(TAG_MAX_LENGTH + 1);
  const table = { sheet: 'CSV', sheets: [], headers: ['Nome', 'Etichette'], rows: [['Cliente Importato', `Casa; casa, Ufficio; ${long}`]], rowNumbers: [2] };
  importTable(table, { mapping: { displayName: 0, clientTags: 1 }, agentId: anna.id, mergeExisting: true, dryRun: false, userId: anna.id, userName: 'Anna', fileName: 'e.csv' });
  const read = () => ({ ...sqlite.prepare("SELECT tags, notes FROM clients WHERE display_name = 'CLIENTE IMPORTATO'").get() }) as { tags: string; notes: string };
  assert.equal(read().tags, 'CASA, UFFICIO');
  assert.ok(read().notes.includes(long));
  // Scheda già presente: l'importazione non ne cambia i campi, etichette comprese
  importTable({ ...table, rows: [['Cliente Importato', 'Altro']] }, { mapping: { displayName: 0, clientTags: 1 }, agentId: anna.id, mergeExisting: true, dryRun: false, userId: anna.id, userName: 'Anna', fileName: 'e.csv' });
  assert.equal(read().tags, 'CASA, UFFICIO');
});
