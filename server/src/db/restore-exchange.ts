/**
 * Ripristino chiesto dalla pagina (services/system/restore.ts): lo scambio delle cartelle, a ogni avvio del server prima di aprire il
 * database. Sta qui e non in chi tiene acceso il server perché così lo finisce qualsiasi avvio, anche a mano o dopo che è mancata la corrente.
 *
 * Accanto ai dati ci sono le stesse cartelle di scripts/windows/ripristina_backup.ps1:
 *   <dati>_ripristino_in_corso              copia da finire, o dati della copia che non si sono aperti: non diventa mai <dati>
 *   <dati>_ripristino_pronto                copia completa
 *   <dati>_prima_del_ripristino_<data>      i dati di prima, mai eliminati
 * La richiesta è il file ripristino.json dentro la cartella: si sposta con lei, quindi non può riferirsi a un'altra. Senza quel file
 * _pronto è un resto dello script e non si tocca. In ordine:
 *   1. <dati> → _prima_del_ripristino_<data>   2. _pronto → <dati>
 *   3. in <dati> il file resta finché il server non risponde: se i dati della copia non si aprono tornano quelli di prima, passando da
 *      _in_corso, che anche lo script riconosce come «rimettere i dati di prima».
 * Un'interruzione in qualsiasi punto si riconosce da quali cartelle ci sono, e l'avvio dopo continua.
 */
import fs from 'node:fs';
import path from 'node:path';

export const NOTE_FILE = 'ripristino.json';
/** Il file della richiesta quando i dati della copia non si sono aperti e non si è potuto scriverci il perché. */
const FAILED_FILE = 'ripristino_fallito.json';

export interface RestoreNote {
  id: string;
  /** preparazione = non ancora chiesto, o annullato prima dello scambio; chiesto = da fare o in prova; annullato = sono tornati i dati di prima */
  state: 'preparazione' | 'chiesto' | 'annullato';
  requestedAt: string;
  by: string;
  folder: string;
  copy: string;
  /** Nome della cartella in cui vanno i dati di prima. */
  aside: string;
  /** Avvii già tentati con i dati della copia. */
  tries: number;
  /** Perché i dati della copia non si sono aperti. */
  failed?: string;
  /** Perché sono rimasti, o tornati, i dati di prima. */
  reason?: string;
  /** Copia di sicurezza fatta prima di cominciare. */
  safety?: string;
  modulesOff?: string[];
  /** Password salvate dei portali: si leggono con la chiave trovata, no, oppure non ce ne sono. */
  passwords?: 'ok' | 'unreadable' | 'none';
  /** Impostazioni di questo PC da rimettere nel database ripristinato (null = non c'era). */
  keep?: Record<string, string | null>;
}

/** trial = dati della copia da provare; back = quelli di prima, il ripristino non è riuscito; stop = non si può partire. */
export type Settled = { kind: 'none' } | { kind: 'trial' | 'back'; note: RestoreNote } | { kind: 'stop'; text: string };

/** Esito di questo avvio, per il resto del server. */
export let settled: Settled = { kind: 'none' };

/** Un database modificato dopo la richiesta oltre questo tempo non è quello che si voleva sostituire: qualcuno ci ha lavorato. */
const CLOSING_MS = 5 * 60_000;
/** Tentativi di spostare una cartella, uno ogni mezzo secondo: antivirus e finestre di Esplora file la tengono occupata per poco. */
const MOVE_TRIES = 30;

const STARTS = 'Wattly si è chiuso due volte mentre apriva i dati della copia';
const NO_DATABASE = 'Nella copia preparata manca il database';
const BUSY = 'La cartella dei dati è in uso da un altro programma: chiudi le finestre aperte su quella cartella e riprova';

function readFile(file: string): RestoreNote | null {
  try {
    const n = JSON.parse(fs.readFileSync(file, 'utf8')) as RestoreNote;
    return n && typeof n.id === 'string' && typeof n.aside === 'string' && path.basename(n.aside) === n.aside ? n : null;
  } catch { return null; }
}
export function readNote(dir: string): RestoreNote | null {
  const note = readFile(path.join(dir, NOTE_FILE));
  if (note) return note;
  const failed = readFile(path.join(dir, FAILED_FILE));
  return failed && { ...failed, failed: failed.failed ?? 'I dati della copia non si sono aperti' };
}

/** Scritto per intero e su disco davvero, o per niente. */
export function writeNote(dir: string, note: RestoreNote): void {
  const file = path.join(dir, NOTE_FILE);
  try {
    const f = fs.openSync(`${file}.tmp`, 'w');
    try { fs.writeFileSync(f, JSON.stringify(note, null, 2)); fs.fsyncSync(f); } finally { fs.closeSync(f); }
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) {
    try { fs.rmSync(`${file}.tmp`, { force: true }); } catch { /* resta un avanzo */ }
    throw e;
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** Se un file o una cartella è in uso riprova ogni mezzo secondo. */
async function insist(fn: () => void, tries: number): Promise<void> {
  for (let i = 1; ; i++) {
    try { fn(); return; } catch (e) {
      if (i >= tries || !['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await pause(500);
    }
  }
}

/** Sposta una cartella accanto; se è occupata riprova per qualche secondo. */
export const moveFolder = (from: string, to: string): Promise<void> => insist(() => { fs.renameSync(from, to); }, MOVE_TRIES);

/** Senza il database, o con uno vuoto, Wattly partirebbe con un archivio nuovo come se fosse quello della copia. */
const hasDatabase = (dir: string): boolean => (fs.statSync(path.join(dir, 'wattly.db'), { throwIfNoEntry: false })?.size ?? 0) > 0;

const ready = (data: string) => `${data}_ripristino_pronto`;
const half = (data: string) => `${data}_ripristino_in_corso`;
const asideOf = (data: string, note: RestoreNote) => path.join(path.dirname(data), note.aside);

/** Qualcuno ha usato i dati dopo la richiesta, per esempio con una versione di Wattly che non conosce questi ripristini. */
function usedSince(data: string, note: RestoreNote): boolean {
  const limit = Date.parse(note.requestedAt) + CLOSING_MS;
  return ['wattly.db', 'wattly.db-wal'].some((f) => (fs.statSync(path.join(data, f), { throwIfNoEntry: false })?.mtimeMs ?? 0) > limit);
}

/** La richiesta non vale più: _pronto resta un avanzo da togliere e nessun avvio la riprende. */
function withdraw(data: string, note: RestoreNote, reason: string): Settled {
  try { writeNote(ready(data), { ...note, state: 'preparazione' }); } catch (e) {
    // Con la richiesta ancora valida il prossimo avvio cambierebbe i dati dopo aver detto che non è successo
    try { fs.rmSync(path.join(ready(data), NOTE_FILE)); } catch {
      return { kind: 'stop', text: `Il ripristino chiesto non si può fare e nemmeno annullare: ${(e as Error).message}. I dati sono al loro posto. Spostare altrove la cartella ${ready(data)}, poi avviare di nuovo Wattly.` };
    }
  }
  const back: RestoreNote = { ...note, state: 'annullato', reason };
  try { writeNote(data, back); } catch { /* disco pieno: lo si dice almeno in questo avvio */ }
  return { kind: 'back', note: back };
}

/** Tornano i dati di prima; quelli della copia, che non si sono aperti, vanno in _in_corso. */
async function goBack(data: string, note: RestoreNote, reason: string): Promise<Settled> {
  const old = asideOf(data, note);
  const back: RestoreNote = { ...note, state: 'annullato', reason };
  if (!hasDatabase(old)) {
    return { kind: 'stop', text: `I dati della copia ripristinata non si aprono (${reason}) e la cartella con quelli di prima non c'è più, o è senza database: ${old}. Rimetterla al suo posto, poi avviare di nuovo Wattly.` };
  }
  try { writeNote(old, back); } catch { /* disco pieno: lo si dice almeno in questo avvio */ }
  // Il registro di questi avvii dice che cosa non andava: resta con i dati di prima
  try {
    const logs = path.join(data, 'logs');
    fs.mkdirSync(path.join(old, 'logs'), { recursive: true });
    for (const f of fs.readdirSync(logs)) fs.appendFileSync(path.join(old, 'logs', f), fs.readFileSync(path.join(logs, f)));
  } catch { /* nessun registro */ }
  try {
    await fs.promises.rm(half(data), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    await moveFolder(data, half(data));
    await moveFolder(old, data);
  } catch (e) {
    return { kind: 'stop', text: `I dati della copia ripristinata non si aprono (${reason}) e rimettere quelli di prima non è riuscito: ${(e as Error).message}. Nessun dato è perso: chiudere le finestre aperte su quelle cartelle, poi avviare di nuovo Wattly, che riprende da qui.` };
  }
  return { kind: 'back', note: back };
}

/** Un ripristino chiesto dalla pagina si è interrotto con la cartella dei dati da rimettere al suo posto: lo fa `settleRestore`. */
export const restoreToFinish = (data: string): boolean => !fs.existsSync(data) && [ready(data), half(data)].some((d) => readNote(d)?.state === 'chiesto');

/** Manca la cartella dei dati: un'interruzione tra due spostamenti. Null se si può continuare con quella rimessa al suo posto. */
async function findData(data: string): Promise<Settled | null> {
  const [asked, undone] = [ready(data), half(data)].map(readNote);
  try {
    if (asked?.state === 'chiesto' && hasDatabase(ready(data))) await moveFolder(ready(data), data);
    else if (asked?.state === 'chiesto' && hasDatabase(asideOf(data, asked))) {
      await moveFolder(asideOf(data, asked), data);
      return withdraw(data, asked, NO_DATABASE);
    } else if (undone?.state === 'chiesto' && hasDatabase(asideOf(data, undone))) await moveFolder(asideOf(data, undone), data);
  } catch (e) {
    return { kind: 'stop', text: `Un ripristino non è finito e una cartella non si può spostare: ${(e as Error).message}. Nessun dato è perso: chiudere le finestre aperte su quelle cartelle, poi avviare di nuovo Wattly, che riprende da qui.` };
  }
  if (fs.existsSync(data) || ![ready(data), half(data)].some((d) => fs.existsSync(d))) return null;
  return {
    kind: 'stop',
    text: 'Un ripristino si è interrotto e la cartella dei dati manca: Wattly non parte per non crearne una vuota. I dati non sono persi.\n'
      + 'Rilanciare lo stesso comando di ripristino (scripts\\windows\\ripristina_backup.ps1 -Backup "<cartella delle copie>"), poi avviare Wattly.'
  };
}

/** Lo scambio chiesto: in caso di errore i dati di prima sono, o tornano, al loro posto. */
async function exchange(data: string, note: RestoreNote): Promise<Settled | null> {
  const old = asideOf(data, note);
  if (!hasDatabase(ready(data))) return withdraw(data, note, NO_DATABASE);
  if (usedSince(data, note)) return withdraw(data, note, 'Il ripristino si era interrotto e da allora i dati sono stati usati: non è stato fatto');
  if (fs.existsSync(old)) return withdraw(data, note, 'La cartella in cui mettere da parte i dati attuali esiste già');
  try { await moveFolder(data, old); } catch (e) {
    console.error('[Ripristino]', (e as Error).message);
    return withdraw(data, note, BUSY);
  }
  try { await moveFolder(ready(data), data); return null; } catch (e) {
    console.error('[Ripristino]', (e as Error).message);
    try { await moveFolder(old, data); } catch (e2) {
      return { kind: 'stop', text: `Un ripristino non è finito e una cartella non si può spostare: ${(e2 as Error).message}. Nessun dato è perso: chiudere le finestre aperte su quelle cartelle, poi avviare di nuovo Wattly, che riprende da qui.` };
    }
    return withdraw(data, note, BUSY);
  }
}

/** Mette al loro posto i dati da usare in questo avvio. Prima di aprire il database, e solo nel server. */
export async function settleRestore(data: string): Promise<Settled> {
  const decide = async (): Promise<Settled> => {
    if (!fs.existsSync(data)) {
      const outcome = await findData(data);
      if (outcome) return outcome;
    } else {
      const asked = readNote(ready(data));
      const outcome = asked?.state === 'chiesto' ? await exchange(data, asked) : null;
      if (outcome) return outcome;
    }
    const note = readNote(data);
    if (note?.state === 'annullato') return { kind: 'back', note };
    if (note?.state !== 'chiesto') return { kind: 'none' };
    const reason = note.failed ?? (note.tries >= 2 ? STARTS : hasDatabase(data) ? null : NO_DATABASE);
    if (reason) return goBack(data, note, reason);
    const trial = { ...note, tries: note.tries + 1 };
    // Senza poter contare gli avvii, dati che non si aprono si riproverebbero per sempre, con quelli buoni accanto
    try { await insist(() => { writeNote(data, trial); }, 5); } catch (e) {
      return goBack(data, note, `Non si riesce a scrivere nella cartella dei dati della copia: ${(e as Error).message}`);
    }
    return { kind: 'trial', note: trial };
  };
  settled = await decide();
  return settled;
}

/**
 * Il server non parte con i dati della copia: il prossimo avvio rimette quelli di prima. La porta occupata non dipende dai dati e non conta.
 * Restituisce false se non c'entra un ripristino.
 */
export function trialFailed(data: string, err: unknown): boolean {
  if (settled.kind !== 'trial') return false;
  const e = err as NodeJS.ErrnoException;
  const dataToBlame = e?.syscall !== 'listen';
  const cause = ((e?.cause as Error | undefined)?.cause ?? e?.cause ?? e) as Error | undefined;
  // «Wattly non parte…» vale per i dati in uso: qui riparte con quelli di prima
  const detail = (cause?.message ?? String(err)).split('\n')[0].replace(/\. Wattly non parte.*$/, '').slice(0, 300);
  if (!dataToBlame) { trialStopped(data); return false; }
  try { writeNote(data, { ...settled.note, failed: detail }); } catch (e2) {
    console.error('[Ripristino]', (e2 as Error).message);
    // Per cambiare nome a un file non serve spazio. Se non riesce nemmeno questo decide il conto degli avvii
    try { fs.renameSync(path.join(data, NOTE_FILE), path.join(data, FAILED_FILE)); } catch { /* vedi sopra */ }
  }
  return true;
}

/** Chiusura ordinata, o porta occupata, prima che il server risponda: non dipende dai dati, e la prova non conta. */
export function trialStopped(data: string): void {
  if (settled.kind !== 'trial') return;
  const now = readNote(data);
  if (now?.id !== settled.note.id || now.failed) return; // il server ha già risposto, o si sa già che non si aprono
  try { writeNote(data, { ...settled.note, tries: settled.note.tries - 1 }); } catch (e) { console.error('[Ripristino]', (e as Error).message); }
}

/** I dati sono in uso: il file della richiesta non serve più. Se è occupato si riprova, altrimenti l'avvio dopo sarebbe ancora una prova. */
export function forgetNote(data: string): void {
  try { fs.rmSync(path.join(data, NOTE_FILE), { force: true }); } catch { setTimeout(() => { forgetNote(data); }, 2000).unref(); }
}

/** Toglie gli avanzi dei ripristini chiesti dalla pagina, mai quelli dello script. Il file che li riconosce va via per ultimo. */
export async function removeLeftovers(data: string): Promise<void> {
  for (const dir of [ready(data), half(data)]) {
    const note = readNote(dir);
    if (!note || (dir === ready(data) && note.state === 'chiesto')) continue;
    await removeCopy(dir);
  }
}
export async function removeCopy(dir: string): Promise<void> {
  for (const f of await fs.promises.readdir(dir).catch(() => [])) if (f !== NOTE_FILE) await fs.promises.rm(path.join(dir, f), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

const ASIDE_STAMP_RE = /_prima_del_ripristino_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})$/;

/** Elimina in sicurezza una singola cartella `<dati>_prima_del_ripristino_<data>` (mai collegamenti o nomi fuori schema). */
export async function removeAside(data: string, asideName: string): Promise<boolean> {
  const prefix = `${path.basename(data)}_prima_del_ripristino_`;
  if (!asideName || path.basename(asideName) !== asideName || !asideName.startsWith(prefix) || !ASIDE_STAMP_RE.test(asideName)) return false;
  const target = path.join(path.dirname(data), asideName);
  const st = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!st?.isDirectory()) return false;
  await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  return true;
}

/** Elimina all'avvio le cartelle `<dati>_prima_del_ripristino_<data>` più vecchie di `maxAgeDays` giorni (escludendo `keepName`). */
export async function removeOldAsides(data: string, maxAgeDays = 7, keepName?: string | null): Promise<string[]> {
  const parent = path.dirname(data);
  const prefix = `${path.basename(data)}_prima_del_ripristino_`;
  const maxAgeMs = maxAgeDays * 86_400_000;
  const removed: string[] = [];
  for (const name of await fs.promises.readdir(parent).catch(() => [])) {
    if (!name.startsWith(prefix)) continue;
    if (keepName && name === keepName) continue;
    const m = ASIDE_STAMP_RE.exec(name);
    if (!m) continue;
    const createdMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime();
    if (!Number.isFinite(createdMs) || Date.now() - createdMs < maxAgeMs) continue;
    const target = path.join(parent, name);
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!st?.isDirectory()) continue;
    try {
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      removed.push(name);
    } catch (e) {
      console.error('[Ripristino] Vecchia cartella di sicurezza non rimossa:', name, (e as Error).message);
    }
  }
  return removed;
}
