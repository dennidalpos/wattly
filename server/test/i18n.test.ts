// Traduzioni: ogni testo dell'interfaccia ha l'inglese, i segnaposto coincidono, i messaggi del server si traducono.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';
import { responseLanguage } from '../src/middleware/language.js';
import { messageToEnglish } from '../../shared/src/messages-en.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'src');
const en = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n', 'en.json'), 'utf8')) as Record<string, string>;
const placeholders = (s: string) => (s.match(/\{\{\w+\}\}/g) || []).sort().join();

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
}

test('ogni testo passato a tr() è nel dizionario inglese', () => {
  const missing: string[] = [];
  let found = 0;
  for (const file of sources(WEB)) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)) {
      found++;
      const key = m[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
      if (!(key in en)) missing.push(`${path.basename(file)}: ${key}`);
    }
  }
  assert.ok(found > 1000, `testi trovati: ${found}`);
  assert.deepEqual(missing, []);
});

test('i segnaposto di originale e traduzione coincidono', () => {
  const wrong = Object.entries(en).filter(([k, v]) => placeholders(k) !== placeholders(v)).map(([k]) => k);
  assert.deepEqual(wrong, []);
});

test('messaggi del server: fissi, con parti variabili, annidati, sconosciuti', () => {
  assert.equal(messageToEnglish('Cliente non trovato'), 'Client not found');
  assert.equal(messageToEnglish('Troppi tentativi falliti: riprova tra 5 minuti'), 'Too many failed attempts: try again in 5 minutes');
  assert.equal(
    messageToEnglish('Il POD IT001E12345678 è già nella scheda «ROSSI MARIO». È una voltura o un subentro?'),
    'The POD IT001E12345678 is already in the record “ROSSI MARIO”. Is it a change of holder or a takeover?'
  );
  assert.equal(messageToEnglish('nuova scheda · LUCE IT001E12345678'), 'new record · LUCE IT001E12345678');
  assert.equal(messageToEnglish('ROSSI MARIO'), 'ROSSI MARIO');
  assert.equal(messageToEnglish('constructor'), 'constructor');
});

test('la risposta si traduce solo su richiesta e senza toccare i dati salvati', () => {
  const send = (lang: string | undefined, body: unknown) => {
    let sent: unknown;
    const res = { json: (b: unknown) => { sent = b; return res; } } as unknown as Response;
    responseLanguage({ get: () => lang } as unknown as Request, res, () => {});
    res.json(body);
    return sent;
  };
  const body = { error: 'Cliente non trovato', name: 'Amministratore', notes: 'Cliente', rows: [{ label: 'Cellulare', n: 1, empty: null }] };
  assert.deepEqual(send(undefined, body), body);
  assert.deepEqual(send('en', body), { error: 'Client not found', name: 'Amministratore', notes: 'Cliente', rows: [{ label: 'Mobile', n: 1, empty: null }] });
});
