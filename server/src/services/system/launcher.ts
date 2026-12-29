/**
 * Chi tiene acceso il server: scripts/tieni-acceso.mjs, che lo avvia in un processo a parte e lo riaccende quando esce con il codice
 * per il riavvio. Si presenta con un messaggio sul canale tra i due processi, dove è scritto anche il codice da usare: una variabile
 * d'ambiente rimasta o il codice di un modulo non possono prendere il suo posto per sbaglio. Senza di lui nessuno riaccenderebbe
 * Wattly, quindi non si riavvia (server avviato a mano con `node`, `npm run dev`).
 */
import crypto from 'node:crypto';
import { messageToEnglish } from '../../../../shared/src/messages-en.js';

/** Questo processo del server: cambia a ogni avvio e non dice altro. */
export const INSTANCE = crypto.randomUUID();

interface Closing {
  /** Chiusura ordinata, senza fretta. */
  close: () => void;
  /** Chiusura ordinata in circa 2 secondi. */
  closeNow: () => void;
  /** Chiusura ordinata, poi uscita con il codice che fa riaccendere il server. */
  restart: (exitCode: number) => void;
  /** Lancia un errore con il motivo se adesso non si può riavviare. */
  refuseRestart: () => void;
}

let closing: Closing | undefined;
let restartCode: number | null = null;
let heard = () => {};

export function listenToLauncher(how: Closing): void {
  closing = how;
  process.on('message', (m: { wattly?: string; restartCode?: number; hurry?: boolean; english?: boolean } | null) => {
    if (m?.wattly === 'close') { if (m.hurry) how.closeNow(); else how.close(); }
    if (m?.wattly === 'heard') heard();
    if (m?.wattly === 'restart') {
      try { how.refuseRestart(); } catch (e) {
        const text = (e as Error).message;
        void tellLauncher({ wattly: 'refused', text: m.english ? messageToEnglish(text) : text });
        return;
      }
      console.log('[Wattly] Riavvio chiesto dall\'icona accanto all\'orologio');
      restartServer();
    }
    if (m?.wattly !== 'launcher' || !Number.isInteger(m.restartCode) || restartCode !== null) return;
    restartCode = m.restartCode!;
    // Se chi lo tiene acceso sparisce, il server non resta acceso da solo. Su Windows di solito lo chiude già il sistema
    if (process.connected) process.once('disconnect', how.closeNow); else how.closeNow();
  });
}

/** Finisce quando il messaggio è partito, subito se non c'è nessuno ad ascoltare. */
export const tellLauncher = (message: { wattly: 'listening'; certificate?: string; address?: string } | { wattly: 'reason' | 'refused'; text: string } | { wattly: 'restoring'; on: boolean } | { wattly: 'closing'; restarting: boolean }): Promise<void> => new Promise((resolve) => {
  if (process.send && process.connected) process.send(message, undefined, undefined, () => { resolve(); }); else resolve();
});

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Il server si chiude. Finisce quando la sua porta si può lasciare, perché dopo può prenderla un altro programma: chi lo tiene acceso risponde
 * quando la finestra di Wattly (desktop/finestra.mjs) non ha più richieste per lui, nemmeno in coda. Al massimo `limit` millisecondi.
 */
export async function tellClosing(restarting: boolean, limit: number): Promise<void> {
  const answered = new Promise<void>((resolve) => { heard = resolve; });
  void tellLauncher({ wattly: 'closing', restarting });
  if (canRestart()) await Promise.race([answered, wait(limit)]);
}

export const canRestart = (): boolean => restartCode !== null && process.connected;

/** Finisce le richieste in corso, chiude il database e riparte. Prima si controlla `canRestart`. */
export function restartServer(): void {
  if (restartCode !== null) closing?.restart(restartCode);
}
