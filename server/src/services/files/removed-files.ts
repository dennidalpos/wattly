import fs from 'node:fs';
import path from 'node:path';
import { sqlite, UPLOADS_DIR } from '../../db/connection.js';

/** Cartella, dentro gli allegati (e quindi nella copia di sicurezza), con i file degli allegati e dei clienti eliminati. */
const REMOVED_DIR = '_eliminati';

/** Allegati registrati di un cliente: da leggere prima di eliminarlo. */
export function storedFilesOf(clientId: number): string[] {
  return (sqlite.prepare('SELECT stored_path p FROM media_files WHERE client_id = ?').all(clientId) as Array<{ p: string }>).map((r) => r.p);
}

/** Documenti registrati di un mandato, di un'agenzia o di un fornitore: da leggere prima di eliminarlo. */
export function recordFilesOf(owner: 'mandate' | 'agency' | 'supplier', id: number): string[] {
  return (sqlite.prepare(`SELECT stored_path p FROM record_files WHERE ${owner}_id = ?`).all(id) as Array<{ p: string }>).map((r) => r.p);
}

/** Dove va in `_eliminati` il file di un allegato già tolto dal database; null se non c'è, se è fuori dagli allegati o se un altro allegato lo usa ancora. */
export function asidePath(stored: string): { from: string; to: string } | null {
  const base = path.resolve(UPLOADS_DIR);
  if (!stored || path.isAbsolute(stored)) return null;
  const from = path.resolve(base, stored);
  if (!from.startsWith(base + path.sep) || !fs.existsSync(from)) return null;
  if (sqlite.prepare('SELECT 1 FROM media_files WHERE stored_path = ? UNION ALL SELECT 1 FROM record_files WHERE stored_path = ? UNION ALL SELECT 1 FROM earnings_entries WHERE attachment_path = ? LIMIT 1').get(stored, stored, stored)) return null;
  return { from, to: path.join(base, REMOVED_DIR, path.relative(base, from)) };
}

/**
 * Sposta in `_eliminati` i file di allegati già tolti dal database, con lo stesso percorso di prima: si recuperano a mano.
 * Un file usato ancora da un altro allegato resta al suo posto. Le righe non ci sono più: un errore non blocca, si annota.
 */
export function setAsideFiles(storedPaths: string[]): number {
  const base = path.resolve(UPLOADS_DIR);
  let moved = 0;
  for (const stored of new Set(storedPaths)) {
    const place = asidePath(stored);
    if (!place) continue;
    const { from, to } = place;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      moved++;
      const dir = path.dirname(from);
      if (dir !== base && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch (e) {
      console.error('[Allegati] file eliminato non spostato:', stored, (e as Error).message);
    }
  }
  return moved;
}
