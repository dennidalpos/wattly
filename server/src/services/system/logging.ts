/**
 * Registro del server su file (audit 19/12/2026): oltre alla finestra del terminale, ogni messaggio finisce in
 * `data/logs/server_AAAA-MM-GG.log`. Si conservano 30 giorni.
 */
import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';
import { DATA_DIR } from '../../db/connection.js';
import { localDay } from '../../../../shared/src/local-day.js';

export const LOG_DIR = path.join(DATA_DIR, 'logs');
const KEEP_DAYS = 30;

export function installFileLogging() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const write = (level: string, args: unknown[]) => {
    try {
      const now = new Date();
      const day = localDay(0, now);
      fs.appendFileSync(path.join(LOG_DIR, `server_${day}.log`), `${now.toISOString()} ${level} ${format(...args)}\n`);
    } catch { /* disco pieno o cartella non scrivibile: resta il terminale */ }
  };
  for (const [method, level] of [['log', 'INFO '], ['info', 'INFO '], ['warn', 'AVVISO'], ['error', 'ERRORE']] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => { original(...args); write(level, args); };
  }
  process.on('uncaughtException', (e) => { console.error('[Errore non gestito]', e); });
  process.on('unhandledRejection', (e) => { console.error('[Promessa rifiutata non gestita]', e); });
  // Pulizia dei registri più vecchi
  const limit = Date.now() - KEEP_DAYS * 86400000;
  for (const f of fs.readdirSync(LOG_DIR)) {
    const m = /^server_(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
    if (m && Date.parse(m[1]) < limit) fs.rmSync(path.join(LOG_DIR, f), { force: true });
  }
}
