/**
 * Ciò che importare (module-import.ts) ed eliminare un modulo (module-remove.ts) hanno in comune: righe del database e file cambiano insieme.
 * Tutto o niente, anche se Wattly si chiude a metà:
 *  1. in una transazione sola si scrivono le righe; poi `stato.json` dice quali cartelle e file si spostano (sullo stesso disco, quindi ognuno in un
 *     colpo), si spostano, e nella stessa transazione si scrive il codice dell'operazione. Ciò che va eliminato si sposta nella cartella provvisoria;
 *  2. il COMMIT decide. Con quel codice nel database l'operazione è fatta e `settle` finisce gli spostamenti; senza, li rimette com'erano.
 * `settle` è lo stesso subito dopo, riuscita o no, e al prossimo avvio, prima di caricare i moduli. La cartella provvisoria si toglie sempre.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, inTransaction, sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { reportFailure } from '../../plugins/loader.js';
import { commissionSummary } from '../contracts/commissions.js';
import { entriesOf } from '../files/entries.js';

/** Cartella provvisoria, dentro quella dei dati: una cartella per operazione, con il suo codice. */
const TEMP = 'importazione';
const DIR = path.join(DATA_DIR, TEMP);
const NOTE = path.join(DIR, 'stato.json');
/** Nel database: il codice dell'ultima operazione confermata. Non si toglie: se la corrente manca subito dopo, `stato.json` potrebbe ricomparire. */
const MARK = '_moduleChange';

/** Percorso, dalla cartella dei dati, di qualcosa nella cartella provvisoria di un'operazione. */
export const tempPath = (code: string, ...parts: string[]): string => path.join(TEMP, code, ...parts);

/** Percorsi dentro la cartella dei dati. */
export interface Note { id: string; module: string; moves: Array<{ from: string; to: string }>; /** File sostituiti */ drop: string[] }
const inData = (p: string) => path.join(DATA_DIR, p);
export const exists = (p: string): boolean => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/** Un antivirus può tenere aperta per un attimo una cartella appena scritta. */
function move(from: string, to: string): void {
  for (let i = 1; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= 15 || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/** `WATTLY_MODULE_STOP`: solo per le prove, chiude il programma di colpo a quel punto. */
function step(name: string): void { if (process.env.WATTLY_MODULE_STOP === name) process.kill(process.pid, 'SIGKILL'); }

function writeNote(note: Note): void {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const f = fs.openSync(`${NOTE}.tmp`, 'w', 0o600);
  try { fs.writeFileSync(f, JSON.stringify(note)); fs.fsyncSync(f); } finally { fs.closeSync(f); }
  fs.renameSync(`${NOTE}.tmp`, NOTE);
}

/** Finisce o annulla l'ultima operazione. Ripeterla non fa danni: ogni spostamento guarda che cosa c'è già. */
function settle(): void {
  if (!exists(NOTE)) return;
  const mark = (sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(MARK) as { value: string } | undefined)?.value;
  const note = JSON.parse(fs.readFileSync(NOTE, 'utf8')) as Note;
  const moves = note.moves.map(({ from, to }) => ({ from: inData(from), to: inData(to) }));
  if (mark === note.id) {
    // Se il programma nuovo è già al suo posto, quella che c'è non è più la cartella di prima
    const placed = (p: string) => moves.some((m) => m.to === p && !exists(m.from));
    for (const { from, to } of moves) {
      if (exists(from) && !exists(to) && !placed(from)) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        move(from, to);
      }
    }
    for (const f of note.drop) try { fs.rmSync(inData(f), { force: true }); } catch (e) { console.error('[Moduli] File sostituito non eliminato:', (e as Error).message); }
  } else {
    for (const { from, to } of moves.reverse()) {
      if (!exists(from) && exists(to)) {
        fs.mkdirSync(path.dirname(from), { recursive: true });
        move(to, from);
      }
    }
  }
  // Prima questo, poi il resto: senza la cartella di prima le regole qui sopra direbbero altro
  fs.rmSync(NOTE);
}

/** Vero se restano spostamenti da finire o annullare: servono anche i file provvisori, che non si tolgono fino al prossimo avvio. */
export const unsettled = (): boolean => exists(NOTE);

/** Prima di cominciare un'altra operazione. */
export function settleBefore(): void {
  try { settle(); } catch (e) {
    console.error('[Moduli]', e);
    throw new HttpError(409, 'L\'ultima operazione su un modulo si è interrotta e va ancora sistemata: riavvia Wattly, poi riprova');
  }
}

/** All'avvio, prima di caricare i moduli. Se una cartella non si può rimettere a posto il suo modulo non si carica, e si riprova al prossimo avvio. */
export async function settleAtStart(): Promise<void> {
  try { settle(); } catch (e) {
    console.error('[Moduli] Operazione interrotta, non ancora sistemata:', e);
    try {
      reportFailure((JSON.parse(fs.readFileSync(NOTE, 'utf8')) as Note).module, 'L\'ultima operazione su questo modulo si è interrotta e i suoi file non si riescono a rimettere a posto: chiudi i programmi che li usano e riavvia Wattly');
    } catch (e2) { console.error('[Moduli]', (e2 as Error).message); }
    return;
  }
  await removeTemp();
}

/** Una cartella eliminata può contenere collegamenti, o esserlo: si toglie il collegamento, mai ciò a cui porta. */
function dropLinks(dir: string): void {
  for (const { name, s, error } of entriesOf(dir)) {
    if (error) throw error;
    const at = path.join(dir, name);
    if (s.isSymbolicLink()) fs.unlinkSync(at); else if (s.isDirectory()) dropLinks(at);
  }
}
/** Toglie la cartella provvisoria di un'operazione; senza codice, tutte. */
export async function removeTemp(code = ''): Promise<void> {
  const dir = path.join(DIR, code);
  try {
    if (!exists(dir)) return;
    if (!fs.lstatSync(dir).isSymbolicLink()) dropLinks(dir);
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (e) { console.error('[Moduli] File provvisori non eliminati:', (e as Error).message); }
}

/** `write` scrive le righe e può aggiungere spostamenti alla nota. Tutto di seguito, senza lasciare spazio ad altre richieste. */
export function changeTogether(note: Note, write: () => void): void {
  // Una nota da finire non si sovrascrive
  settleBefore();
  try {
    inTransaction(() => {
      write();
      writeNote(note);
      step('nota');
      for (const [i, m] of note.moves.entries()) {
        fs.mkdirSync(path.dirname(inData(m.to)), { recursive: true });
        move(inData(m.from), inData(m.to));
        step(`spostamento ${i + 1}`);
      }
      sqlite.prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(MARK, note.id, new Date().toISOString());
      step('prima del commit');
    });
    step('dopo il commit');
  } catch (e) {
    try { settle(); } catch (e2) {
      console.error('[Moduli] Operazione non annullata del tutto:', e2);
      throw new HttpError(500, 'L\'operazione si è interrotta e i file del modulo non si riescono a rimettere a posto: riavvia Wattly, che lo farà prima di ripartire');
    }
    if (['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) {
      console.error('[Moduli]', e);
      throw new HttpError(409, 'I file del modulo sono in uso e non si riescono a spostare. Non è cambiato niente: riavvia Wattly e riprova');
    }
    throw e;
  }
  // Da qui è fatta: se resta qualcosa da finire lo finisce il prossimo avvio
  try { settle(); } catch (e) { console.error('[Moduli] Operazione riuscita, da finire al prossimo avvio:', e); }
}

interface Totals { paid: number; expected: number; reversed: number }
/** Provvigioni di tutti, prima e dopo */
export interface BothTotals { before: Totals; after: Totals }
const totals = (): Totals => { const { paid, expected, reversed } = commissionSummary(null); return { paid, expected, reversed }; };

/** Prova a scrivere e annulla: quantità e totali sono quelli che si avrebbero davvero. */
export function tryOut<T>(write: () => T): { result: T; totals: BothTotals } {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const before = totals();
    const result = write();
    return { result, totals: { before, after: totals() } };
  } finally { sqlite.exec('ROLLBACK'); }
}
