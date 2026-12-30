/**
 * Lavori lunghi da non interrompere con un riavvio o con un ripristino, che finisce con un riavvio. Una chiusura aspetta le richieste in corso, ma al massimo 10 secondi, e non sa di
 * ciò che continua dopo la risposta. La copia di sicurezza non c'è: `runBackup` occupa il server finché non ha finito, quindi la
 * richiesta di riavvio aspetta da sé. Le ricerche delle posizioni sulla mappa riprendono da sole al prossimo avvio.
 */
import type { NextFunction, Request, Response } from 'express';
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { isUpdating } from '../portals/connectors.js';
import { jobsHoldRestart } from './jobs.js';
import { sendingReminders } from './reminders.js';

let imports = 0;
/** Importazioni in corso, da quando il file è arrivato tutto alla risposta: prima non c'è niente da perdere, e un invio lento non deve bloccare. */
export function countImport(_req: Request, res: Response, next: NextFunction): void {
  imports++;
  res.once('close', () => { imports--; });
  next();
}

/** Si ferma con un errore per l'utente se c'è un lavoro lungo in corso. */
export function refuseDuringLongWork(): void {
  const accounts = sqlite.prepare('SELECT a.user_id as userId, a.portal_id as portalId, p.name FROM portal_accounts a JOIN portals p ON p.id = a.portal_id')
    .all() as Array<{ userId: number; portalId: number; name: string }>;
  // Un modulo che non sa dire se sta leggendo (null) non blocca il riavvio: può essere proprio ciò che serve a rimetterlo a posto
  const reading = accounts.find((a) => isUpdating(a.userId, a.portalId));
  if (reading) throw new HttpError(409, `Wattly sta leggendo i dati del portale «${reading.name}»: riprova quando ha finito`);
  if (imports > 0 || jobsHoldRestart()) throw new HttpError(409, 'È in corso un\'importazione da file: riprova quando è finita');
  if (sendingReminders()) throw new HttpError(409, 'Wattly sta mandando gli avvisi email: riprova tra qualche minuto');
}
