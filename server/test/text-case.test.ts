import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_maiuscole_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { changeTextCase, enforceTextCase, releaseTextCase, styled } = await import('../src/db/text-case.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });
const now = '2026-12-31T10:00:00.000Z';
const row = (sql: string, ...p: Array<string | number>) => ({ ...sqlite.prepare(sql).get(...p) }) as Record<string, unknown>;

test('anagrafiche: ogni scrittura diventa maiuscola, codici interni e accesso no', () => {
  const user = Number(sqlite.prepare("INSERT INTO users (username, email, password_hash, full_name, pec, created_at) VALUES ('prova', 'io@example.com', 'aBc', 'Ada Rossi', 'ada@example.com', ?)").run(now).lastInsertRowid);
  assert.deepEqual(row('SELECT username, email, password_hash, full_name, pec, role FROM users WHERE id = ?', user),
    { username: 'prova', email: 'io@example.com', password_hash: 'aBc', full_name: 'ADA ROSSI', pec: 'ADA@EXAMPLE.COM', role: 'agent' });
  const client = Number(sqlite.prepare("INSERT INTO clients (assigned_agent_id, display_name, cognome, email, tags, notes, created_at, updated_at) VALUES (?, 'Niccolò D''Aria', 'D''Aria', 'n@example.com', 'Privato', 'è a casa', ?, ?)").run(user, now, now).lastInsertRowid);
  assert.deepEqual(row('SELECT display_name, cognome, email, tags, notes, created_at FROM clients WHERE id = ?', client),
    { display_name: 'NICCOLÒ D\'ARIA', cognome: 'D\'ARIA', email: 'N@EXAMPLE.COM', tags: 'PRIVATO', notes: 'È A CASA', created_at: now });
  assert.equal(sqlite.prepare("UPDATE clients SET residenza_via = 'via Roma' WHERE id = ?").run(client).changes, 1);
  assert.equal(row('SELECT residenza_via AS v FROM clients WHERE id = ?', client).v, 'VIA ROMA');
  const supply = Number(sqlite.prepare("INSERT INTO supply_points (client_id, commodity, fornitore_attuale, tipologia_cliente, gas_usi_json, created_at, updated_at) VALUES (?, 'GAS', 'Beta Gas', 'dom_res', '{\"risc\":true}', ?, ?)").run(client, now, now).lastInsertRowid);
  assert.deepEqual(row('SELECT fornitore_attuale AS f, tipologia_cliente AS t, gas_usi_json AS g FROM supply_points WHERE id = ?', supply), { f: 'BETA GAS', t: 'dom_res', g: '{"risc":true}' });
  sqlite.prepare("INSERT INTO agencies (name, website, created_at, updated_at) VALUES ('Agenzia Nord', 'https://www.example.com/Area', ?, ?)").run(now, now);
  assert.deepEqual(row('SELECT name, website FROM agencies'), { name: 'AGENZIA NORD', website: 'https://www.example.com/Area' });
});

test('anagrafiche già scritte: corrette una volta sola, con le pratiche e le regole che ne ripetono il nome', () => {
  releaseTextCase();
  const user = Number(row("SELECT id FROM users WHERE username = 'prova'").id), client = Number(row('SELECT id FROM clients').id);
  const supplier = Number(sqlite.prepare("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES ('alfa', 'Alfa Energia', '{\"slug\":\"alfa\",\"name\":\"Alfa Energia\"}', ?)").run(now).lastInsertRowid);
  const mandate = Number(sqlite.prepare("INSERT INTO agent_mandates (user_id, kind, supplier_id, created_at, updated_at) VALUES (?, 'DIRETTO', ?, ?, ?)").run(user, supplier, now, now).lastInsertRowid);
  sqlite.prepare("INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, mandate_channel, commodity, offer_name, penalties_notes, created_at, updated_at) VALUES (?, ?, ?, 'Alfa Energia', ?, 'Diretto Alfa Energia', 'LUCE', 'Casa Web', 'Penale uscita', ?, ?)")
    .run(client, user, supplier, mandate, now, now);
  let copies = 0;
  assert.equal(enforceTextCase(() => { copies++; }), 2);
  assert.equal(enforceTextCase(() => { copies++; }), 0);
  assert.equal(copies, 1);
  assert.deepEqual(row('SELECT name, slug, rules_json AS r FROM suppliers WHERE id = ?', supplier), { name: 'ALFA ENERGIA', slug: 'alfa', r: '{"slug":"alfa","name":"ALFA ENERGIA"}' });
  assert.deepEqual(row('SELECT supplier_name AS s, mandate_channel AS m, offer_name AS o, penalties_notes AS p FROM contracts'), { s: 'ALFA ENERGIA', m: 'Diretto ALFA ENERGIA', o: 'Casa Web', p: 'PENALE USCITA' });
});

test('impostazione: minuscolo e scrittura naturale riscrivono i dati, i codici restano maiuscoli, poi si torna al maiuscolo', () => {
  const read = () => row('SELECT display_name AS d, residenza_via AS v, email AS e, notes AS n, codice_fiscale AS cf FROM clients');
  sqlite.prepare("UPDATE clients SET notes = 'chiamare dopo le 18. non il lunedì', codice_fiscale = 'rssmra80a01f205x'").run();
  const upper = read();
  changeTextCase('MINUSCOLO');
  assert.deepEqual(read(), { d: 'niccolò d\'aria', v: 'via roma', e: 'n@example.com', n: 'chiamare dopo le 18. non il lunedì', cf: 'RSSMRA80A01F205X' });
  assert.equal(row('SELECT penalties_notes AS p FROM contracts').p, 'penale uscita');
  changeTextCase('NATURALE');
  assert.deepEqual(read(), { d: 'Niccolò D\'Aria', v: 'Via Roma', e: 'n@example.com', n: 'Chiamare dopo le 18. Non il lunedì', cf: 'RSSMRA80A01F205X' });
  assert.deepEqual(row('SELECT supplier_name AS s, mandate_channel AS m, offer_name AS o, penalties_notes AS p FROM contracts'), { s: 'Alfa Energia', m: 'Diretto Alfa Energia', o: 'Casa Web', p: 'Penale uscita' });
  // Chi scrive già con le maiuscole giuste le ritrova
  sqlite.prepare("UPDATE clients SET notes = 'sentire Mario. ha la PEC'").run();
  assert.equal(read().n, 'Sentire Mario. Ha la PEC');
  assert.equal(styled('TESTO', styled('TESTO', 'UNA NOTA. DUE!')), 'Una nota. Due!');
  changeTextCase('MAIUSCOLO');
  assert.deepEqual(read(), { ...upper, n: 'SENTIRE MARIO. HA LA PEC' });
});
