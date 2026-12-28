import fs from 'node:fs';
import path from 'node:path';

type Entry = { name: string; s: fs.Stats; error?: undefined } | { name: string; s?: undefined; error: Error };

/**
 * Voci di una cartella con il loro tipo vero, come in restore-worker.mjs. `withFileTypes` chiama collegamento anche un file normale di una
 * cartella sincronizzata (OneDrive e simili), che per Windows ha un'aggiunta dello stesso genere: per `lstat` lo sono solo collegamenti
 * simbolici e giunzioni. `error` al posto di `s` se una voce non si può guardare.
 */
export const entriesOf = (dir: string): Entry[] => fs.readdirSync(dir).flatMap((name): Entry[] => {
  try { const s = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }); return s ? [{ name, s }] : []; } catch (error) { return [{ name, error: error as Error }]; }
});
