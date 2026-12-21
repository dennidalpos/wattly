// File degli allegati sul disco.
import fs from 'node:fs';
import path from 'node:path';
import { UPLOADS_DIR } from '../db/connection.js';

/** Percorso del file di un allegato, null se manca o se uscirebbe dalla cartella degli allegati. */
export function resolveStoredFile(row: { storedPath: string }): string | null {
  if (!row.storedPath || path.isAbsolute(row.storedPath)) return null;
  const base = path.resolve(UPLOADS_DIR);
  const target = path.resolve(base, row.storedPath);
  if (!target.startsWith(base + path.sep)) return null;
  if (!fs.existsSync(target)) return null;
  return target;
}
