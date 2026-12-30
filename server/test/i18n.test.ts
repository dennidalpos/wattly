// Traduzioni: ogni testo dell'interfaccia ha l'inglese, i segnaposto coincidono, i messaggi del server si traducono.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';
import { responseLanguage } from '../src/middleware/language.js';
import { messageSources, messageToEnglish } from '../../shared/src/messages-en.js';
import { MEDIA_CATEGORIES } from '../../shared/src/media-naming.js';
import { computePdfValidationState } from '../../shared/src/validators.js';
import { HOLE, readLiteral } from './source-text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = path.join(ROOT, 'web', 'src');
const en = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n', 'en.json'), 'utf8')) as Record<string, string>;
const placeholders = (s: string) => (s.match(/\{\{\w+\}\}/g) || []).sort().join();

function sources(dir: string, ext = /\.tsx?$/): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === 'private' ? [] : e.isDirectory() ? sources(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []);
}

/** Messaggi di errore e di avviso scritti nel codice del server e nelle regole condivise (moduli privati esclusi). */
function serverMessages(): Array<{ where: string; text: string }> {
  const out: Array<{ where: string; text: string }> = [];
  const starts = /(?:new HttpError\(\s*\d+\s*,|(?<=[{,]\s*)(error|message|detail|reason|warnings?)\s*:)\s*(?=['"`])/g;
  for (const file of [...sources(path.join(ROOT, 'server', 'src'), /\.(ts|mjs)$/), ...sources(path.join(ROOT, 'shared', 'src'))]) {
    if (file.endsWith('messages-en.ts')) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(starts)) {
      const { text } = readLiteral(src, m.index + m[0].length);
      // `reason: 'mod97'` è un codice per il programma, non un testo da leggere
      if (m[1] === 'reason' && /^[a-z0-9_]+$/.test(text)) continue;
      if (/[a-zàèéìòù]{3}/i.test(text.replaceAll(HOLE, ''))) out.push({ where: `${path.basename(file)}:${src.slice(0, m.index).split('\n').length}`, text });
    }
  }
  return out;
}

/** Un messaggio ha l'inglese se si traduce così com'è o, con parti variabili, se ricalca un testo in elenco. */
function hasEnglish(text: string): boolean {
  if (!text.includes(HOLE)) return messageToEnglish(text) !== text;
  const sample = text.replaceAll(HOLE, '7');
  if (messageToEnglish(sample) !== sample) return true;
  const shape = new RegExp(`^${text.split(HOLE).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*?')}$`);
  return messageSources().some((source) => shape.test(source.replace(/\{\d\}/g, '7')));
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
  // I nomi dei tipi di allegato arrivano a tr() da un elenco condiviso
  for (const c of MEDIA_CATEGORIES) if (!(c.label in en)) missing.push(`media-naming.ts: ${c.label}`);
  assert.ok(found > 1000, `testi trovati: ${found}`);
  assert.deepEqual(missing, []);
});

test('i segnaposto di originale e traduzione coincidono', () => {
  const wrong = Object.entries(en).filter(([k, v]) => placeholders(k) !== placeholders(v)).map(([k]) => k);
  assert.deepEqual(wrong, []);
});

test('POD errato: il messaggio cita i due formati ammessi, in italiano e in inglese', () => {
  const [issue] = computePdfValidationState('privati', { luce_pod: 'IT001X12345678' }).issues;
  assert.match(issue.message, /8 cifre.*IT002E \+ 7 cifre \+ una lettera/);
  assert.match(messageToEnglish(issue.message), /8 digits.*IT002E \+ 7 digits \+ a letter/);
});

test('modulo PDF: nomi dei campi e messaggi dei controlli hanno l\'inglese', () => {
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'src', 'validators.ts'), 'utf8');
  const checks = [...src.matchAll(/^\s+check\('\w+', '((?:[^'\\]|\\.)*)'.*, '((?:[^'\\]|\\.)*)'\);$/gm)];
  assert.ok(checks.length > 50, `controlli trovati: ${checks.length}`);
  const missing = checks.flatMap((m) => [m[1], m[2]]).filter((t) => !['IBAN', 'Email'].includes(t) && messageToEnglish(t) === t);
  assert.deepEqual([...new Set(missing)], []);
});

test('messaggi del server: fissi, con parti variabili, annidati, sconosciuti', () => {
  assert.equal(messageToEnglish('Cliente non trovato'), 'Client not found');
  assert.equal(messageToEnglish('Troppi tentativi falliti: riprova tra 5 minuti'), 'Too many failed attempts: try again in 5 minutes');
  assert.equal(
    messageToEnglish('Il POD IT001E12345678 è già nella scheda «ROSSI MARIO». È una voltura o un subentro?'),
    'The POD IT001E12345678 is already in the record “ROSSI MARIO”. Is it a change of holder or a takeover?'
  );
  assert.equal(messageToEnglish('nuova scheda · LUCE IT001E12345678'), 'new record · LUCE IT001E12345678');
  assert.equal(messageToEnglish('Il file non contiene il foglio «Luce 2026»'), 'The file has no sheet named “Luce 2026”');
  assert.equal(
    messageToEnglish('stesso nome della scheda creata alla riga 12: controllare che non sia un doppione'),
    'same name as the record created from row 12: check that it is not a duplicate'
  );
  assert.equal(
    messageToEnglish('nome con le stesse parole della scheda creata alla riga 12: controllare che non sia un doppione'),
    'name with the same words as the record created from row 12: check that it is not a duplicate'
  );
  assert.equal(
    messageToEnglish('Il foglio ha 5001 righe di dati: il massimo è 5000 per volta, dividerlo in più file'),
    'The sheet has 5001 data rows: the maximum is 5000 at a time, split it into several files'
  );
  assert.equal(
    messageToEnglish('Testo troppo lungo per lo spazio sul modulo, stampato molto piccolo: "OFFERTA PROVA + LUCE". Abbreviarlo o controllare la pagina'),
    'Text too long for the space on the form, printed very small: "OFFERTA PROVA + LUCE". Shorten it or check the page'
  );
  assert.equal(messageToEnglish('ROSSI MARIO'), 'ROSSI MARIO');
  assert.equal(messageToEnglish('constructor'), 'constructor');
});

test('ogni messaggio del server ha l\'inglese in shared/src/messages-en.ts', () => {
  const all = serverMessages();
  assert.ok(all.length > 200, `messaggi trovati: ${all.length}`);
  assert.deepEqual(all.filter((m) => !hasEnglish(m.text)).map((m) => `${m.where}: ${m.text.replaceAll(HOLE, '${…}')}`), []);
});

test('il controllo dei messaggi riconosce quelli senza inglese', () => {
  assert.equal(hasEnglish('Cliente non trovato'), true);
  assert.equal(hasEnglish(`Il POD ${HOLE} è già tra le forniture di questa scheda.`), true);
  assert.equal(hasEnglish(`${HOLE} ${HOLE} è già tra le forniture di questa scheda.`), true);
  assert.equal(hasEnglish('Messaggio di prova senza traduzione'), false);
  assert.equal(hasEnglish(`Messaggio di prova ${HOLE} senza traduzione`), false);
  assert.equal(readLiteral("x = `A ${b ? `c ${d}` : 'e}'} f` + 1", 4).text, `A ${HOLE} f`);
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
