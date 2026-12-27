/**
 * Time limit for the loading of a module. A load that waits for ever is left behind when the time is over. Code that never gives the
 * program back its turn (an endless loop) also blocks every timer of the program: a second thread stops it through the Node inspector.
 */
import { Worker } from 'node:worker_threads';

const STOPPER = `
const { workerData: { flag, ms } } = require('node:worker_threads');
if (Atomics.wait(new Int32Array(flag), 0, 0, ms) === 'timed-out') {
  const { Session } = require('node:inspector');
  const s = new Session();
  s.connectToMainThread();
  s.post('Runtime.terminateExecution');
  setTimeout(() => s.disconnect(), 1000);
}`;

export class TimeOver extends Error {}

export async function withTimeLimit<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const flag = new SharedArrayBuffer(4);
  // Mezzo secondo dopo il tempo limite: un caricamento che aspetta soltanto si lascia senza fermare niente
  const stopper = new Worker(STOPPER, { eval: true, workerData: { flag, ms: ms + 500 }, execArgv: [] });
  stopper.on('error', (e) => { console.error('[Moduli] Controllo del tempo di caricamento non disponibile:', e.message); });
  let timer: NodeJS.Timeout | undefined;
  try {
    // Pronto prima di cominciare, altrimenti un ciclo senza fine partirebbe senza nessuno che lo ferma
    await new Promise<void>((resolve) => { stopper.once('online', resolve); stopper.once('error', () => { resolve(); }); });
    return await Promise.race([run(), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new TimeOver()); }, ms); })]);
  } finally {
    clearTimeout(timer);
    Atomics.store(new Int32Array(flag), 0, 1);
    Atomics.notify(new Int32Array(flag), 0);
    stopper.unref();
  }
}
