import type { NextFunction, Request, Response } from 'express';
import { sqlite } from '../db/connection.js';
import { HttpError } from './auth.js';

/** Scritto nel database ripristinato (services/system/restore-worker.mjs): dice da quale ripristino vengono questi dati. */
export const DATA_ID_KEY = '_dataId';
let id: string | undefined;
function dataId(): string {
  if (id === undefined) {
    const r = sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(DATA_ID_KEY) as { value: string } | undefined;
    id = r?.value || '0';
  }
  return id;
}

/**
 * Una pagina aperta prima di un ripristino mostra clienti e pratiche che ora possono avere un altro numero: salvandola si scriverebbe sulla
 * scheda di qualcun altro. La pagina rimanda l'identità dei dati con cui è stata aperta, e con dati diversi non si salva.
 * Non riguarda l'accesso, né i programmi che non mandano l'intestazione.
 */
export function sameData(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Wattly-Data', dataId());
  const known = req.get('X-Wattly-Data');
  if (known && known !== dataId() && !['GET', 'HEAD'].includes(req.method) && !req.path.toLowerCase().startsWith('/auth/')) {
    throw new HttpError(409, 'I dati di Wattly sono stati ripristinati da una copia e questa pagina mostra quelli di prima: ricaricala, poi riprova', { code: 'DATA_RESTORED' });
  }
  next();
}
