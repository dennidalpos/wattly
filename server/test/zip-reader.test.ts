// Lettore dei file dei moduli: archivi costruiti a mano, buoni e cattivi, e parametri della password. Cartella temporanea, niente rete.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { type Item, zipOf } from './zip-builder.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_zip_'));
// Prima di ogni file del server: anche uno solo importato in cima aprirebbe la cartella dati del progetto
process.env.APP_DATA_DIR = path.join(dir, 'dati');
// Quante volte si calcola la chiave: il tempo che ci mette dipende dal PC. Va sostituita prima che module-file.ts la prenda
let keys = 0;
const realScrypt = crypto.scrypt as (...args: unknown[]) => void;
crypto.scrypt = ((...args: unknown[]) => { keys++; realScrypt(...args); }) as typeof crypto.scrypt;
const { HttpError } = await import('../src/middleware/auth.js');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { ZipReader } = await import('../src/services/modules/zip-reader.js');
const { decryptFile, needsPassword, unpack } = await import('../src/services/modules/module-reader.js');
const { writeModuleFile } = await import('../src/services/modules/module-file.js');

const signal = new AbortController().signal;
let n = 0;
const file = (b: Buffer): string => { const f = path.join(dir, `prova-${++n}`); fs.writeFileSync(f, b); return f; };
const why = (code: string) => (e: unknown) => { assert.ok(e instanceof HttpError, String(e)); assert.equal(e.details?.code, code); return true; };
/** Apre e legge tutto, come fa chi scompatta. */
async function readAll(b: Buffer): Promise<Record<string, string>> {
  const zip = await ZipReader.open(file(b));
  try {
    const out: Record<string, string> = {};
    for (const e of zip.entries.values()) out[e.name] = (await zip.buffer(e, 100 * 1024 ** 2)).toString();
    return out;
  } finally { await zip.close(); }
}
const refused = (what: string, items: Item[], code: string, more?: Parameters<typeof zipOf>[1]) => test(`rifiutato: ${what}`, () => assert.rejects(readAll(zipOf(items, more)), why(code)));
const A: Item = { name: 'a.txt', data: 'contenuto di prova, contenuto di prova' };

before(initDatabase);
after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('si leggono voci compresse, non compresse, vuote, con accenti e con le misure in fondo', async () => {
  const items: Item[] = [A, { name: 'cartella/è.txt', data: 'due', stored: true }, { name: 'vuota', data: '', stored: true }, { name: 'dopo', data: 'x'.repeat(5000), late: true }];
  assert.deepEqual(await readAll(zipOf(items)), { 'a.txt': A.data, 'cartella/è.txt': 'due', vuota: '', dopo: 'x'.repeat(5000) });
});

for (const name of ['../fuori.txt', 'a/../../fuori.txt', '/assoluto.txt', 'C:/disco.txt', 'a:flusso', 'a\\b.txt', './a', 'a//b', 'a/', '..', 'con', 'NUL.txt', 'a/Com1.js', 'lpt¹', 'conin$', 'aux .txt', 'punto.', 'spazio ', 'a. /b', 'a\u0000b', 'a\nb', 'a?b', 'x'.repeat(201)]) refused(`nome ${JSON.stringify(name.slice(0, 20))}`, [{ ...A, name }], 'nome');
refused('nome non in UTF-8', [{ ...A, rawName: Buffer.from([0x61, 0xff, 0xfe]) }], 'nome');
refused('nome con accenti non dichiarati in UTF-8', [{ ...A, name: 'è', flags: 0 }], 'nome');
refused('due voci con lo stesso nome', [A, A], 'nome doppio');
refused('due nomi uguali salvo le maiuscole', [A, { ...A, name: 'A.TXT' }], 'nome doppio');
refused('due nomi uguali per il disco ma scritti in due modi', [{ ...A, name: 'è' }, { ...A, name: 'e\u0300' }], 'nome doppio');
refused('un file che è anche una cartella', [{ ...A, name: 'x' }, { ...A, name: 'X/y' }], 'nome doppio');
refused('collegamento simbolico', [{ ...A, attributes: 0xa1ff0000 }], 'tipo');
refused('cartella', [{ ...A, attributes: 0x41ed0010 }], 'tipo');
refused('dispositivo', [{ ...A, attributes: 0x21a40000 }], 'tipo');
refused('punto di rianalisi di Windows', [{ ...A, system: 0, attributes: 0x400 }], 'tipo');
refused('voce cifrata', [{ ...A, flags: 0x801 }], 'metodo');
refused('metodo di compressione sconosciuto', [{ ...A, method: 12 }], 'metodo');
refused('campi aggiunti nell\'indice (zip64)', [{ ...A, extra: Buffer.from([1, 0, 0, 0]) }], 'indice');
refused('misura dichiarata più piccola del vero', [{ ...A, bytes: 5 }], 'misura falsa');
refused('misura dichiarata più grande del vero', [{ ...A, bytes: 5000 }], 'misura falsa');
refused('controllo sbagliato', [{ ...A, crc: 1 }], 'controllo');
refused('dati compressi rovinati', [{ ...A, packed: Buffer.from([0xff, 0xff, 0xff, 0xff]) }], 'compressione');
refused('dati compressi interrotti', [{ ...A, packed: zlib.deflateRawSync(A.data).subarray(0, 10) }], 'compressione');
refused('byte nascosti dopo i dati compressi', [{ ...A, packed: Buffer.concat([zlib.deflateRawSync(A.data), Buffer.from('nascosto')]) }], 'misura falsa');
refused('nome diverso davanti ai dati', [{ ...A, localName: 'b.txt' }], 'intestazione');
refused('misure diverse davanti ai dati', [{ ...A, localCrc: 7 }], 'intestazione');
refused('misure diverse dietro ai dati', [{ ...A, late: true, tailCrc: 7 }], 'intestazione');
refused('due voci sugli stessi dati', [A, { ...A, name: 'b.txt', at: 0 }], 'indice');
refused('byte davanti alla prima voce', [A], 'indice', { before: Buffer.from('MZ') });
refused('byte tra le voci e l\'indice', [A], 'indice', { gap: Buffer.from('nascosto') });
refused('byte in fondo', [A], 'fine', { after: Buffer.from('x') });
refused('commento in fondo', [A], 'fine', { comment: 'ciao' });
refused('file diviso in più parti', [A], 'fine', { disk: 1 });
refused('conteggio delle voci sbagliato', [A], 'indice', { count: 2 });
refused('indice zip64', [A], 'indice', { count: 0xffff });
refused('nessuna voce', [], 'indice');

test('rifiutato: archivio gonfiato, prima di decomprimere e mentre si decomprime', async () => {
  const zeros = Buffer.alloc(40 * 1024 ** 2);
  await assert.rejects(readAll(zipOf([{ name: 'z', data: zeros }])), why('gonfiato'));
  // Se la misura dichiarata è piccola ci si ferma appena superata: non si arriva in fondo ai 40 MB
  const zip = await ZipReader.open(file(zipOf([{ name: 'z', data: zeros, bytes: 1000 }])));
  let seen = 0;
  try { await assert.rejects(async () => { for await (const p of zip.content(zip.entries.get('z')!)) seen += p.length; }, why('misura falsa')); } finally { await zip.close(); }
  assert.equal(seen, 0);
  const many = Array.from({ length: 70 }, (_, i): Item => ({ name: `f${i}`, data: 'x', packed: Buffer.alloc(200_000), bytes: 50 * 1024 ** 2 }));
  await assert.rejects(readAll(zipOf(many)), why('misura'));
});

test('rifiutato: file troncato in ogni punto, o che non è uno zip', async () => {
  const good = zipOf([A, { name: 'b', data: 'altro', late: true }]);
  for (let i = 0; i < good.length; i++) await assert.rejects(readAll(good.subarray(0, i)), HttpError, `troncato a ${i}`);
  for (const b of [Buffer.alloc(0), Buffer.from('testo qualunque'), crypto.randomBytes(500)]) await assert.rejects(needsPassword(file(b)), why('formato'));
});

test('la prova usa la sua cartella dati', async () => { assert.equal((await import('../src/db/connection.js')).DATA_DIR, path.join(dir, 'dati')); });

test('ogni byte cambiato si vede: il file si rifiuta, o il contenuto è lo stesso', async () => {
  const items = [A, { name: 'b', data: 'altro', late: true }];
  const good = zipOf(items);
  const content = await readAll(good);
  for (let i = 0; i < good.length; i++) {
    const b = Buffer.from(good);
    b[i] ^= 0x20;
    const read = await readAll(b).catch((e: unknown) => { assert.ok(e instanceof HttpError, `byte ${i}: ${String(e)}`); return null; });
    if (read) assert.deepEqual(Object.values(read), Object.values(content), `byte ${i}`);
  }
});

const MANIFEST = { id: 'prova', name: 'Prova', version: '1.0.0', wattly: '1.0.0' };
/** File scritto dall'esportazione vera, con in più le voci indicate. */
async function written(password: string, extra: Record<string, string> = {}, manifest: object = MANIFEST): Promise<string> {
  const target = path.join(dir, `scritto-${++n}`);
  await writeModuleFile(target, password, { wattly: '1.0.0', module: { id: 'prova', name: 'Prova', version: '1.0.0' } }, signal, async (w) => {
    for (const [name, text] of Object.entries({ 'programma/modulo.json': JSON.stringify(manifest), 'programma/index.js': 'export default {};', ...extra })) await w.text(name, text);
    return {};
  });
  return target;
}
const out = () => { const d = path.join(dir, `aperto-${++n}`); fs.mkdirSync(d); return d; };

test('andata e ritorno con l\'esportazione, senza e con la password', async () => {
  const plain = await written('', { 'programma/dati/è.txt': 'ciao', 'regole.json': '{"suppliers":[]}', 'file/000001': 'documento' });
  assert.equal(await needsPassword(plain), false);
  const d = out();
  const r = await unpack(plain, d, signal);
  assert.deepEqual([r.manifest.id, [...r.groups.keys()], fs.readFileSync(path.join(d, 'programma', 'dati', 'è.txt'), 'utf8'), fs.readFileSync(path.join(d, 'file', '000001'), 'utf8')], ['prova', ['regole'], 'ciao', 'documento']);

  const locked = await written('Finestra-Verde-88');
  assert.equal(await needsPassword(locked), true);
  const clear = path.join(dir, 'chiaro');
  await decryptFile(locked, clear, 'Finestra-Verde-88', signal);
  assert.equal((await unpack(clear, out(), signal)).manifest.name, 'Prova');
});

test('password sbagliata o un byte cambiato: rifiutati; parametri di scrypt fuori dai limiti: rifiutati senza calcolarli', async () => {
  const good = fs.readFileSync(await written('Finestra-Verde-88'));
  const open = async (b: Buffer, password = 'Finestra-Verde-88') => decryptFile(file(b), path.join(dir, `chiaro-${++n}`), password, signal);
  const field = (e: unknown) => e instanceof HttpError && e.details?.field === 'filePassword';
  await assert.rejects(open(good, 'Finestra-Verde-89'), field);
  for (const i of [20, 30, 45, good.length - 1]) { const b = Buffer.from(good); b[i] ^= 1; await assert.rejects(open(b), field); }
  const before = keys;
  assert.ok(before >= 6, 'ogni file scritto o aperto con la password calcola la chiave');
  for (const [i, v] of [[9, 30], [9, 18], [9, 1], [10, 200], [11, 100]]) {
    const b = Buffer.from(good);
    b[i] = v;
    await assert.rejects(open(b), why('scrypt'));
    assert.equal(keys, before, 'nessun calcolo');
  }
  await assert.rejects(open(good.subarray(0, 50)), why('troncato'));
});

test('elenco: voci in più, sconosciute o con un\'altra impronta, node_modules, modulo.json diverso o per un Wattly più nuovo', async () => {
  const open = async (f: string) => unpack(f, out(), signal);
  await assert.rejects(open(await written('', { 'altro.txt': 'x' })), why('voce sconosciuta'));
  await assert.rejects(open(await written('', { 'programma/Node_Modules/x/index.js': 'x' })), /node_modules/);
  await assert.rejects(open(await written('', {}, { ...MANIFEST, name: 'Un altro' })), why('elenco'));
  await assert.rejects(open(await written('', {}, { ...MANIFEST, wattly: '99.0.0' })), /Serve Wattly 99\.0\.0/);
  await assert.rejects(open(await written('', {}, { ...MANIFEST, id: '../x' })), /Questo modulo non si può importare/);
  await assert.rejects(open(await written('', { 'regole.json': '{' })), why('json'));

  const entry = (name: string, data: string) => ({ name, data });
  const base = [entry('programma/modulo.json', JSON.stringify(MANIFEST)), entry('programma/index.js', 'export default {};')];
  const listOf = (items: Item[], more: object = {}) => entry('elenco.json', JSON.stringify({ format: 1, module: { id: 'prova', name: 'Prova', version: '1.0.0' },
    files: items.map((i) => ({ name: i.name, bytes: Buffer.byteLength(i.data!), sha256: crypto.createHash('sha256').update(i.data!).digest('hex') })), ...more }));
  assert.equal((await open(file(zipOf([...base, listOf(base)])))).manifest.id, 'prova');
  await assert.rejects(open(file(zipOf([...base, entry('file/000001', 'x'), listOf(base)]))), why('elenco'));
  await assert.rejects(open(file(zipOf([...base, listOf([...base, entry('file/000001', 'x')])]))), why('elenco'));
  await assert.rejects(open(file(zipOf([...base, listOf([base[0], entry('programma/index.js', 'export default {}:')])]))), why('impronta'));
  await assert.rejects(open(file(zipOf([listOf(base), ...base]))), why('elenco'));
  await assert.rejects(open(file(zipOf([...base, listOf(base, { format: 2 })]))), /più nuova di Wattly/);
  await assert.rejects(open(file(zipOf([base[0], listOf([base[0]])]))), why('programma'));
});
