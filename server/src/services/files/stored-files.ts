// File degli allegati e dell'archivio sul disco.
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

/** Estensioni dei documenti dell'archivio (CTE e modulistica) che si possono caricare a mano. */
export const DOCUMENT_EXTS = new Set(['.pdf', '.xlsx', '.xls', '.docx', '.doc', '.csv', '.txt', '.zip']);
/** Un portale ne dà anche altri: arrivano con lui, o importando il suo modulo. */
export const PORTAL_DOCUMENT_EXTS = new Set([...DOCUMENT_EXTS, '.jpg', '.jpeg', '.png', '.xlsm']);
/** Parte leggibile del nome sul disco: il nome vero resta nel database. */
export const safeBase = (fileName: string): string => path.parse(fileName).name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 70);

/** File salvato in una cartella dell'archivio (CTE, piani), scritto come percorso relativo o completo; null se manca o se ne uscirebbe. */
export function fileInside(base: string, stored: string | null): string | null {
  if (!stored) return null;
  const folder = path.resolve(base) + path.sep;
  const target = path.resolve(folder, stored);
  return target.toLowerCase().startsWith(folder.toLowerCase()) && fs.existsSync(target) ? target : null;
}

/**
 * Come `fileInside`, ma solo un file vero: un collegamento porterebbe altrove, per esempio alla chiave delle password. `at` è il percorso dentro la
 * cartella, `real` quello sul disco.
 */
export function realFileInside(base: string, stored: string | null): { at: string; real: string; bytes: number } | null {
  const at = fileInside(base, stored);
  if (!at) return null;
  try {
    const real = fileInside(fs.realpathSync.native(base), fs.realpathSync.native(at));
    const s = fs.lstatSync(at);
    return real && s.isFile() ? { at, real, bytes: s.size } : null;
  } catch { return null; }
}

/** Invia un file già controllato. Se non si legge (tolto o bloccato nel frattempo) risponde con un errore, invece di lasciare la richiesta in attesa. */
export function sendStoredFile(res: Response, next: NextFunction, file: string, type: string, disposition: string): void {
  res.sendFile(file, { dotfiles: 'allow', headers: { 'Content-Type': type, 'Content-Disposition': disposition } }, (err) => { if (err && !res.headersSent) next(err); });
}

/** Scrive la riga di un file appena salvato; se non riesce toglie il file, che senza riga non si vedrebbe mai. */
export async function rowOrDrop<T>(file: string, write: () => PromiseLike<T>): Promise<T> {
  try { return await write(); } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
}
