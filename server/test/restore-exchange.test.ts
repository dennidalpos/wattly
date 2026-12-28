// Scambio delle cartelle di un ripristino chiesto dalla pagina: in qualsiasi punto si interrompa restano, o tornano, i dati di prima o quelli
// completi della copia. Le interruzioni sono vere: un processo che esce appena prima o appena dopo ogni operazione sul disco.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { forgetNote, NOTE_FILE, readNote, removeLeftovers, restoreToFinish, settleRestore, trialFailed, trialStopped, writeNote, type RestoreNote } from '../src/db/restore-exchange.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_scambio_'));
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); });

let count = 0;
let data = '';
const beside = (s: string) => `${data}_${s}`;
const ASIDE = 'data_prima_del_ripristino_2027-01-10_090000';
const old = () => path.join(path.dirname(data), ASIDE);
const fill = (dir: string, mark: string) => {
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'wattly.db'), mark);
  fs.writeFileSync(path.join(dir, 'uploads', 'uno.txt'), mark);
};
/** Quali dati ci sono in una cartella: `vecchi`, `nuovi`, `misti` o `manca`. */
const mark = (dir: string) => {
  if (!fs.existsSync(dir)) return 'manca';
  const [a, b] = ['wattly.db', 'uploads/uno.txt'].map((f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return 'manca'; } });
  return a === b ? a : 'misti';
};
const note = (more: Partial<RestoreNote> = {}): RestoreNote => ({
  id: 'prova', state: 'chiesto', requestedAt: new Date().toISOString(), by: 'Prova', folder: 'X:\\copie', copy: 'wattly_x.db', aside: ASIDE, tries: 0, ...more
});
function setup() {
  data = path.join(ROOT, `prova ${++count} è`, 'data');
  fill(data, 'vecchi');
}
const request = (more: Partial<RestoreNote> = {}) => { fill(beside('ripristino_pronto'), 'nuovi'); writeNote(beside('ripristino_pronto'), note(more)); };
/** I dati della copia al loro posto e in prova, quelli di prima da parte. */
const trial = (more: Partial<RestoreNote> = {}) => { fs.renameSync(data, old()); fill(data, 'nuovi'); writeNote(data, note({ tries: 1, ...more })); };
beforeEach(setup);

// Un avvio in un processo a parte che esce alla n-esima operazione sul disco: 0 = non esce
const driver = path.join(ROOT, 'avvio.mjs');
fs.writeFileSync(driver, `import fs from 'node:fs';
const [data, n, when] = [process.argv[2], Number(process.argv[3]), process.argv[4]];
let done = 0;
for (const [o, k] of [[fs, 'renameSync'], [fs, 'openSync'], [fs, 'fsyncSync'], [fs, 'mkdirSync'], [fs, 'appendFileSync'], [fs, 'rmSync'], [fs.promises, 'rm']]) {
  const real = o[k];
  o[k] = (...a) => {
    const mine = ++done; // un'operazione può farne altre
    if (mine === n && when === 'prima') process.exit(9);
    const r = real(...a);
    if (mine === n && when === 'dopo') process.exit(9);
    return r;
  };
}
const { settleRestore } = await import(${JSON.stringify(pathToFileURL(path.join(SERVER, 'src', 'db', 'restore-exchange.ts')).href)});
const s = await settleRestore(data);
console.log(JSON.stringify({ kind: s.kind, done }));`);
const start = (n: number, when: string) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', driver, data, String(n), when], { cwd: SERVER, encoding: 'utf8' });
  assert.ok(r.status === 0 || r.status === 9, r.stderr);
  return { cut: r.status === 9, ...(r.status === 0 ? JSON.parse(r.stdout) as { kind: string; done: number } : { kind: '', done: 0 }) };
};

test('richiesta: i dati di prima vanno da parte, quelli della copia al loro posto e in prova', async () => {
  request();
  const s = await settleRestore(data);
  assert.equal(s.kind, 'trial');
  assert.deepEqual([mark(data), mark(old()), mark(beside('ripristino_pronto')), readNote(data)?.tries], ['nuovi', 'vecchi', 'manca', 1]);
  forgetNote(data);
  assert.equal((await settleRestore(data)).kind, 'none', 'dopo la risposta del server non è più una prova');
});

test('interruzione in ogni punto dello scambio: l\'avvio dopo lo finisce', () => {
  request();
  const { done } = start(0, '');
  assert.ok(done >= 5, `operazioni: ${done}`);
  for (let n = 1; n <= done; n++) for (const when of ['prima', 'dopo']) {
    setup();
    request();
    assert.ok(start(n, when).cut, `non interrotto: ${when} ${n}`);
    // In ogni momento ci sono tutti e due, interi: nessuno dei due è stato toccato
    const all = [data, old(), beside('ripristino_pronto')].map(mark).filter((m) => m !== 'manca').sort();
    assert.deepEqual(all, ['nuovi', 'vecchi'], `${when} ${n}`);
    assert.equal(start(0, '').kind, 'trial', `${when} ${n}`);
    assert.deepEqual([mark(data), mark(old())], ['nuovi', 'vecchi'], `${when} ${n}`);
  }
});

test('interruzione in ogni punto del ritorno: l\'avvio dopo rimette i dati di prima', () => {
  const failed = () => {
    trial({ failed: 'errore di prova' });
    fs.mkdirSync(path.join(data, 'logs'));
    fs.writeFileSync(path.join(data, 'logs', 'server.log'), 'errore\n');
  };
  failed();
  const { done, kind } = start(0, '');
  assert.equal(kind, 'back');
  for (let n = 1; n <= done; n++) for (const when of ['prima', 'dopo']) {
    setup();
    failed();
    assert.ok(start(n, when).cut, `non interrotto: ${when} ${n}`);
    assert.equal(start(0, '').kind, 'back', `${when} ${n}`);
    assert.deepEqual([mark(data), mark(old()), readNote(data)?.reason], ['vecchi', 'manca', 'errore di prova'], `${when} ${n}`);
  }
});

test('dati della copia che non si aprono: tornano quelli di prima, con il motivo e il registro', async () => {
  request();
  await settleRestore(data);
  fs.mkdirSync(path.join(data, 'logs'));
  fs.writeFileSync(path.join(data, 'logs', 'server.log'), 'errore di prova\n');
  assert.equal(trialFailed(data, new Error('Aggiornamento non riuscito', { cause: new Error('riga doppia\nseconda riga') })), true);
  const s = await settleRestore(data);
  assert.ok(s.kind === 'back' && s.note.reason === 'riga doppia', JSON.stringify(s));
  assert.deepEqual([mark(data), mark(beside('ripristino_in_corso')), mark(old())], ['vecchi', 'nuovi', 'manca']);
  assert.match(fs.readFileSync(path.join(data, 'logs', 'server.log'), 'utf8'), /errore di prova/);
  forgetNote(data);
  await removeLeftovers(data);
  assert.equal(mark(beside('ripristino_in_corso')), 'manca');
  assert.equal((await settleRestore(data)).kind, 'none');
});

test('processo chiuso di colpo due volte mentre li apre: alla terza tornano quelli di prima', async () => {
  request();
  assert.equal((await settleRestore(data)).kind, 'trial');
  assert.equal((await settleRestore(data)).kind, 'trial');
  assert.equal((await settleRestore(data)).kind, 'back');
  assert.equal(mark(data), 'vecchi');
});

test('la porta occupata non dipende dai dati: la prova non conta', async () => {
  request();
  for (let i = 0; i < 4; i++) {
    assert.equal((await settleRestore(data)).kind, 'trial');
    assert.equal(trialFailed(data, Object.assign(new Error('occupata'), { code: 'EADDRINUSE', syscall: 'listen' })), false);
  }
  assert.equal(mark(data), 'nuovi');
});

test('dati usati dopo la richiesta: niente scambio, nemmeno agli avvii dopo', async () => {
  request({ requestedAt: new Date(Date.now() - 3_600_000).toISOString() });
  const s = await settleRestore(data);
  assert.ok(s.kind === 'back' && s.note.reason?.includes('da allora i dati sono stati usati'));
  forgetNote(data);
  assert.equal((await settleRestore(data)).kind, 'none');
  assert.deepEqual([mark(data), mark(old())], ['vecchi', 'manca']);
  await removeLeftovers(data);
  assert.equal(mark(beside('ripristino_pronto')), 'manca');
});

test('richiesta vecchia ma dati non toccati (PC rimasto spento): lo scambio si fa', async () => {
  request({ requestedAt: new Date(Date.now() - 3_600_000).toISOString() });
  const past = new Date(Date.now() - 3_600_000);
  fs.utimesSync(path.join(data, 'wattly.db'), past, past);
  assert.equal((await settleRestore(data)).kind, 'trial');
});

test('resti dello script: con i dati al loro posto non si toccano, senza dati Wattly non parte e lo dice', async () => {
  fill(beside('ripristino_pronto'), 'nuovi');
  fill(beside('ripristino_in_corso'), 'nuovi');
  assert.equal((await settleRestore(data)).kind, 'none');
  await removeLeftovers(data);
  assert.deepEqual([mark(data), mark(beside('ripristino_pronto')), mark(beside('ripristino_in_corso'))], ['vecchi', 'nuovi', 'nuovi']);
  fs.renameSync(data, old());
  const s = await settleRestore(data);
  assert.ok(s.kind === 'stop' && s.text.includes('ripristina_backup.ps1'));
  assert.equal(mark(data), 'manca');
});

test('preparazione interrotta: non diventa mai la cartella dei dati, e si toglie', async () => {
  fill(beside('ripristino_in_corso'), 'nuovi');
  writeNote(beside('ripristino_in_corso'), note({ state: 'preparazione' }));
  assert.equal((await settleRestore(data)).kind, 'none');
  await removeLeftovers(data);
  assert.deepEqual([mark(data), mark(beside('ripristino_in_corso'))], ['vecchi', 'manca']);
});

test('una richiesta ancora da fare non si toglie con gli avanzi', async () => {
  request();
  await removeLeftovers(data);
  assert.equal(mark(beside('ripristino_pronto')), 'nuovi');
});

test('cartella da mettere da parte già esistente: niente scambio', async () => {
  request();
  fill(old(), 'altro');
  assert.equal((await settleRestore(data)).kind, 'back');
  assert.deepEqual([mark(data), mark(old())], ['vecchi', 'altro']);
});

test('dati di prima spariti: quelli della copia restano dove sono e lo si dice', async () => {
  trial({ failed: 'errore di prova' });
  fs.rmSync(old(), { recursive: true });
  const s = await settleRestore(data);
  assert.ok(s.kind === 'stop' && s.text.includes(ASIDE));
  assert.equal(mark(data), 'nuovi');
});

// ---- Copia pronta senza database: partirebbe un archivio vuoto, dichiarato ripristinato ----

for (const [what, spoil] of [['manca', (f: string) => { fs.rmSync(f); }], ['è vuoto', (f: string) => { fs.writeFileSync(f, ''); }]] as const) {
  test(`copia pronta in cui il database ${what}: niente scambio`, async () => {
    request();
    spoil(path.join(beside('ripristino_pronto'), 'wattly.db'));
    const s = await settleRestore(data);
    assert.ok(s.kind === 'back' && s.note.reason?.includes('manca il database'), JSON.stringify(s));
    assert.deepEqual([mark(data), mark(old())], ['vecchi', 'manca']);
    forgetNote(data);
    assert.equal((await settleRestore(data)).kind, 'none');
  });

  test(`interrotto tra i due scambi, e il database della copia ${what}: tornano i dati di prima`, async () => {
    request();
    spoil(path.join(beside('ripristino_pronto'), 'wattly.db'));
    fs.renameSync(data, old());
    const s = await settleRestore(data);
    assert.ok(s.kind === 'back' && s.note.reason?.includes('manca il database'), JSON.stringify(s));
    assert.deepEqual([mark(data), mark(old())], ['vecchi', 'manca']);
  });

  test(`dati in prova in cui il database ${what}: tornano quelli di prima`, async () => {
    trial();
    spoil(path.join(data, 'wattly.db'));
    assert.equal((await settleRestore(data)).kind, 'back');
    assert.deepEqual([mark(data), mark(old())], ['vecchi', 'manca']);
  });
}

test('manca il database sia nella copia sia nei dati di prima: ci si ferma, senza spostare niente', async () => {
  trial({ failed: 'errore di prova' });
  fs.rmSync(path.join(old(), 'wattly.db'));
  assert.equal((await settleRestore(data)).kind, 'stop');
  assert.equal(mark(data), 'nuovi');
});

// ---- La richiesta non si può riscrivere: disco pieno. Qui una cartella al posto del file che si scrive prima ----

const block = (dir: string) => { fs.mkdirSync(path.join(dir, `${NOTE_FILE}.tmp`)); };

test('non si possono contare gli avvii: tornano subito i dati di prima', async () => {
  trial();
  block(data);
  const s = await settleRestore(data);
  assert.ok(s.kind === 'back' && s.note.reason?.startsWith('Non si riesce a scrivere'), JSON.stringify(s));
  assert.deepEqual([mark(data), mark(old())], ['vecchi', 'manca']);
});

test('non si può scrivere che i dati non si aprono: l\'avvio dopo rimette lo stesso quelli di prima', async () => {
  request();
  assert.equal((await settleRestore(data)).kind, 'trial');
  block(data);
  assert.equal(trialFailed(data, new Error('database or disk is full')), true);
  fs.rmdirSync(path.join(data, `${NOTE_FILE}.tmp`));
  assert.equal((await settleRestore(data)).kind, 'back', 'senza un altro tentativo');
  assert.equal(mark(data), 'vecchi');
});

test('chiusura ordinata prima che il server risponda: la prova non conta', async () => {
  request();
  for (let i = 0; i < 4; i++) {
    assert.equal((await settleRestore(data)).kind, 'trial', `avvio ${i + 1}`);
    trialStopped(data);
  }
  assert.equal(readNote(data)?.tries, 0);
  await settleRestore(data);
  trialFailed(data, new Error('errore di prova'));
  trialStopped(data);
  assert.equal(readNote(data)?.failed, 'errore di prova', 'un errore già scritto resta');
  setup();
  request();
  await settleRestore(data);
  forgetNote(data);
  trialStopped(data);
  assert.equal(readNote(data), null, 'dopo la risposta del server non torna una prova');
});

test('un ripristino da finire si riconosce, quello dello script no', () => {
  assert.equal(restoreToFinish(data), false);
  request();
  assert.equal(restoreToFinish(data), false, 'i dati ci sono');
  fs.renameSync(data, old());
  assert.equal(restoreToFinish(data), true);
  fs.rmSync(path.join(beside('ripristino_pronto'), NOTE_FILE));
  assert.equal(restoreToFinish(data), false);
});

/** Cartelle occupate da un altro programma: ogni spostamento per cui `busy` è vero non riesce. Le attese non si aspettano. */
async function withBusy<T>(busy: (from: string, to: string) => boolean, fn: () => Promise<T>): Promise<T> {
  const [rename, timeout] = [fs.renameSync, globalThis.setTimeout];
  fs.renameSync = (from, to) => { if (busy(String(from), String(to))) throw Object.assign(new Error('EPERM: in uso'), { code: 'EPERM' }); rename(from, to); };
  globalThis.setTimeout = ((f: () => void) => timeout(f, 0)) as typeof setTimeout;
  try { return await fn(); } finally { fs.renameSync = rename; globalThis.setTimeout = timeout; }
}

test('cartella dei dati occupata per poco: si riprova', async () => {
  request();
  let times = 3;
  const s = await withBusy((from) => from === data && times-- > 0, () => settleRestore(data));
  assert.deepEqual([s.kind, mark(data), mark(old())], ['trial', 'nuovi', 'vecchi']);
});

test('cartella dei dati sempre occupata: niente scambio, si dice perché e non si riprova da soli', async () => {
  request();
  const s = await withBusy((from) => from === data, () => settleRestore(data));
  assert.ok(s.kind === 'back' && s.note.reason?.includes('in uso da un altro programma'));
  assert.equal(mark(data), 'vecchi');
  forgetNote(data);
  assert.equal((await settleRestore(data)).kind, 'none');
});

test('copia pronta sempre occupata: i dati di prima tornano al loro posto', async () => {
  request();
  const s = await withBusy((from) => from === beside('ripristino_pronto'), () => settleRestore(data));
  assert.deepEqual([s.kind, mark(data), mark(old())], ['back', 'vecchi', 'manca']);
});

test('ritorno con una cartella occupata: ci si ferma, e l\'avvio dopo riprende', async () => {
  trial({ failed: 'errore di prova' });
  const s = await withBusy((from) => from === old(), () => settleRestore(data));
  assert.equal(s.kind, 'stop');
  assert.deepEqual([mark(data), mark(old())], ['manca', 'vecchi']);
  assert.equal((await settleRestore(data)).kind, 'back');
  assert.equal(mark(data), 'vecchi');
});

test('un file della richiesta illeggibile o che indica un\'altra cartella non conta', async () => {
  fill(beside('ripristino_pronto'), 'nuovi');
  for (const text of ['{', '{}', JSON.stringify(note({ aside: '..\\altrove' }))]) {
    fs.writeFileSync(path.join(beside('ripristino_pronto'), NOTE_FILE), text);
    assert.equal((await settleRestore(data)).kind, 'none', text);
  }
  assert.equal(mark(data), 'vecchi');
});
