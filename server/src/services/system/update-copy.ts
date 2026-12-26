/**
 * Copia del database prima di un aggiornamento della sua struttura (db/init.ts), per poter tornare alla versione di prima:
 * `data/copie_aggiornamento/wattly_<data_ora>_v<versione del database>.db`. Restano le ultime 3; gli altri file della cartella non si toccano.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../../db/connection.js';
import { snapshotDatabase, stamp } from './backup.js';

export const UPDATE_COPIES_DIR = path.join(DATA_DIR, 'copie_aggiornamento');
const COPY_RE = /^wattly_\d{4}-\d{2}-\d{2}_\d{6}_v\d+\.db$/;
const KEEP = 3;

/** Salva la copia e restituisce il percorso del file. */
export function copyBeforeUpdate(version: number): string {
  const file = path.join(UPDATE_COPIES_DIR, `wattly_${stamp()}_v${version}.db`);
  snapshotDatabase(file);
  // Da qui la copia c'è: un errore nel riordinare la cartella non ferma l'aggiornamento
  try {
    return tidy(file);
  } catch (e) {
    console.error('[Database] Copie vecchie non riordinate:', (e as Error).message);
    return file;
  }
}

function tidy(file: string): string {
  // Quella appena fatta non si conta: con l'orologio del PC indietro sembrerebbe la più vecchia
  const others = fs.readdirSync(UPDATE_COPIES_DIR).filter((f) => COPY_RE.test(f)).sort().map((f) => path.join(UPDATE_COPIES_DIR, f)).filter((f) => f !== file);
  // Dopo un aggiornamento non riuscito ogni avvio ritrova lo stesso database: una copia ripetuta toglierebbe quelle buone
  const same = others.find((f) => sameContent(f, file));
  if (same) {
    fs.rmSync(file);
    return same;
  }
  for (const old of others.slice(0, 1 - KEEP)) fs.rmSync(old);
  return file;
}

/** Confronto a blocchi: un database grande non si carica in memoria. */
function sameContent(a: string, b: string): boolean {
  if (fs.statSync(a).size !== fs.statSync(b).size) return false;
  const [x, y] = [Buffer.alloc(1 << 20), Buffer.alloc(1 << 20)];
  const files: number[] = [];
  try {
    for (const f of [a, b]) files.push(fs.openSync(f, 'r'));
    for (;;) {
      const [n, m] = [fs.readSync(files[0], x), fs.readSync(files[1], y)];
      if (n !== m || !x.subarray(0, n).equals(y.subarray(0, m))) return false;
      if (!n) return true;
    }
  } finally {
    for (const f of files) fs.closeSync(f);
  }
}
