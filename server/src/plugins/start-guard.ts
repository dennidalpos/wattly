/**
 * A module that closes the program must not do it again at every start. Before the code of a module runs, `modules.started_at` is written;
 * it is removed when the start is confirmed (the server has been listening for two minutes and still answers) and on an orderly stop. What is
 * found at the next start is a start that ended badly:
 *  - `loading_at` too: it was loading that module, which is turned off;
 *  - otherwise one module at a time is turned off, the last turned on among those never confirmed in this version (`confirmed_version`);
 *  - all of them had been confirmed: the first time it can be a power cut and nothing changes, the second in a row the last turned on goes off.
 * When a module calls `process.exit`, at any time, the call stack names it and only that one is turned off.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inTransaction, MODULES_DIR, sqlite } from '../db/connection.js';

/** `WATTLY_MODULE_CONFIRM_MS`: only for the tests. */
const CONFIRM_MS = Number(process.env.WATTLY_MODULE_CONFIRM_MS) || 120_000;

const WHILE_LOADING = 'Spento da Wattly: il programma si è chiuso mentre lo caricava';
const CLOSED_IT = 'Spento da Wattly: ha chiuso il programma';
const SUSPECT = 'Spento da Wattly: il programma si è interrotto poco dopo l\'avvio e questo era l\'ultimo modulo acceso tra quelli in prova. Se la causa era un\'altra, puoi riaccenderlo';

/** Modules whose code has run in this process, also those then left out: a timer of theirs can still be there. */
const started = new Set<string>();
let loading: string | null = null;
/** Until the next start, whatever the page says. */
export const hasRun = (id: string): boolean => started.has(id);
let orderly = false;

export const turnOff = (id: string, reason: string): void => {
  sqlite.prepare('UPDATE modules SET loading_at = NULL, started_at = NULL, bad_starts = 0, confirmed_version = NULL, enabled = 0, error = ? WHERE id = ?').run(reason, id);
};
const clearMarks = (): void => { sqlite.exec('UPDATE modules SET loading_at = NULL, started_at = NULL WHERE loading_at IS NOT NULL OR started_at IS NOT NULL'); };

/** Before any module is loaded: looks at how the last start with modules ended. */
export function settleLastStart(): void {
  inTransaction(() => {
    const left = sqlite.prepare(`SELECT id, loading_at as loadingAt, bad_starts as badStarts, confirmed_version IS version as confirmed
      FROM modules WHERE enabled = 1 AND started_at IS NOT NULL ORDER BY enabled_at, id`).all() as unknown as Array<{ id: string; loadingAt: string | null; badStarts: number; confirmed: number }>;
    clearMarks();
    if (!left.length) return;
    const off = (id: string, reason: string) => { console.error(`[Moduli] ${id}: ${reason}`); turnOff(id, reason); };
    const during = left.find((m) => m.loadingAt);
    if (during) { off(during.id, WHILE_LOADING); return; }
    const untried = left.filter((m) => !m.confirmed);
    if (untried.length) { off(untried.at(-1)!.id, SUSPECT); return; }
    if (left.some((m) => m.badStarts > 0)) { off(left.at(-1)!.id, SUSPECT); return; }
    console.error('[Moduli] L\'ultimo avvio si è interrotto senza una chiusura ordinata: se succede ancora si spegne un modulo');
    for (const m of left) sqlite.prepare('UPDATE modules SET bad_starts = 1 WHERE id = ?').run(m.id);
  });
}

export function beforeCode(id: string, name: string, version: string): void {
  if (!started.size) process.on('exit', onExit);
  started.add(id);
  loading = id;
  const now = new Date().toISOString();
  sqlite.prepare('UPDATE modules SET loading_at = ?, started_at = ?, name = ?, version = ? WHERE id = ?').run(now, now, name, version, id);
}
export function afterCode(id: string): void {
  loading = null;
  sqlite.prepare('UPDATE modules SET loading_at = NULL WHERE id = ?').run(id);
}

/** From when the server is listening. A program that no longer answers never gets here. */
export function confirmStart(): void {
  if (!started.size) return;
  setTimeout(() => {
    if (!orderly) sqlite.exec('UPDATE modules SET confirmed_version = version, bad_starts = 0, loading_at = NULL, started_at = NULL WHERE started_at IS NOT NULL');
  }, CONFIRM_MS).unref();
}

/** The user, Windows or Wattly itself is closing the program, also while a module is loading: no module is to blame. */
export function orderlyStop(): void {
  if (orderly) return;
  orderly = true;
  if (started.size) clearMarks();
}

/** Module that is calling `process.exit`, from the files in the call stack. */
function callingModule(): string | undefined {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Infinity;
  const stack = decodeURI(String(new Error().stack)).toLowerCase();
  Error.stackTraceLimit = limit;
  const roots = [MODULES_DIR, fs.realpathSync(MODULES_DIR), fs.realpathSync.native(MODULES_DIR)].map((d) => decodeURI(pathToFileURL(d).href).toLowerCase());
  return [...started].find((id) => roots.some((r) => stack.includes(`${r}/${id}/`)));
}
function onExit(): void {
  if (orderly) return;
  try {
    const id = callingModule();
    if (!id) return; // resta il segno: decide il prossimo avvio
    clearMarks();
    turnOff(id, id === loading ? WHILE_LOADING : CLOSED_IT);
    console.error(`[Moduli] ${id}: ha chiuso il programma, modulo spento`);
  } catch (e) { console.error('[Moduli]', (e as Error).message); }
}
