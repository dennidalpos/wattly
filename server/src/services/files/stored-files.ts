// File degli allegati sul disco.
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Response } from 'express';
import { UPLOADS_DIR } from '../../db/connection.js';

/** Percorso del file di un allegato, null se manca o se uscirebbe dalla cartella degli allegati. */
export function resolveStoredFile(row: { storedPath: string }): string | null {
  if (!row.storedPath || path.isAbsolute(row.storedPath)) return null;
  const base = path.resolve(UPLOADS_DIR);
  const target = path.resolve(base, row.storedPath);
  if (!target.startsWith(base + path.sep)) return null;
  if (!fs.existsSync(target)) return null;
  return target;
}

/** Invia un file già controllato. Se non si legge (tolto o bloccato nel frattempo) risponde con un errore, invece di lasciare la richiesta in attesa. */
export function sendStoredFile(res: Response, next: NextFunction, file: string, type: string, disposition: string): void {
  res.sendFile(file, { dotfiles: 'allow', headers: { 'Content-Type': type, 'Content-Disposition': disposition } }, (err) => { if (err && !res.headersSent) next(err); });
}
