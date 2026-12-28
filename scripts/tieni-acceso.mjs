// Tiene acceso il server: lo avvia in un processo a parte e, quando si chiude chiedendo di ripartire («Riavvia Wattly» nelle
// Impostazioni), lo riaccende. Con qualsiasi altra uscita finisce anche lui, con lo stesso codice.
// Lo usano avvia-server.mjs (npm run start, dai sorgenti) e windows/avvia_installato.mjs (versione installata).
//
// Messaggi con il server, sul canale tra processi che Node apre con `fork` (server/src/services/system/launcher.ts):
//   al server    { wattly: 'launcher', restartCode }  chi lo ha avviato sa riaccenderlo: per farlo si esce con questo codice
//                { wattly: 'close', hurry }           chiusura ordinata; con `hurry` in circa 2 secondi (finestra chiusa con la X)
//   dal server   { wattly: 'listening' }              risponde alle richieste
//                { wattly: 'reason', text }           perché non parte, da mostrare all'utente
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';

/** Codice di uscita con cui il server chiede di essere riacceso: non è di Node (1-13), né di un processo terminato (128 e oltre). */
export const RESTART_CODE = 75;

const WINDOWS = process.platform === 'win32';
const italian = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('it');
export const text = (it, en) => (italian ? it : en);

// Canale locale tra Wattly acceso e chi lo vuole chiudere: esiste solo finché vive chi tiene acceso il server, anche mentre il server
// riparte, quindi dice anche se è acceso. Nome e messaggio (`chiudi`) sono quelli della 1.4.0: non cambiarli, la chiude l'installatore
const pipeOf = (data) => `\\\\.\\pipe\\wattly-${crypto.createHash('sha256').update(data.toLowerCase()).digest('hex').slice(0, 24)}`;

/** Connessione al Wattly acceso con questi dati, o null se è spento. Solo su Windows. */
export const connectRunning = (data) => new Promise((resolve) => {
  if (!WINDOWS) { resolve(null); return; }
  const s = net.connect(pipeOf(data));
  s.once('connect', () => resolve(s));
  s.once('error', () => resolve(null));
});

/**
 * Accende il server (`entry`) e lo tiene acceso. `onListening` è chiamata ogni volta che risponde: `restarted` dopo un riavvio.
 * Restituisce `close`, per chiuderlo in ordine, e `finished`: codice di uscita e motivo, quando il server è uscito e non riparte.
 * `options` va a `fork`: chi non è un `node` indica quale usare con `execPath`, e senza una finestra propria serve `windowsHide`.
 */
export async function keepServerOn({ entry, data, onListening = () => {}, ...options }) {
  let child = null;
  let closing = false;
  let done;
  const finished = new Promise((resolve) => { done = resolve; });
  // Se intanto il server è uscito non c'è più nessuno a cui dirlo
  const tell = (message) => { child?.send(message, () => {}); };
  /** Una chiusura vale più di un riavvio già chiesto. */
  const close = (hurry = false) => { closing = true; tell({ wattly: 'close', hurry }); };

  if (WINDOWS) {
    const control = net.createServer((s) => {
      s.on('error', () => undefined);
      s.once('data', (d) => { if (String(d).startsWith('chiudi')) close(); });
    });
    await new Promise((resolve, reject) => { control.once('error', reject); control.listen(pipeOf(data), resolve); });
    control.unref();
  }
  // Ctrl+C e la X della finestra arrivano anche al server, che sta nella stessa finestra: qui si resta finché non è uscito.
  // Dopo la X Windows concede circa 5 secondi
  for (const s of ['SIGINT', 'SIGBREAK', 'SIGTERM']) process.on(s, () => { close(); });
  process.on('SIGHUP', () => { close(true); });

  const turnOn = (restarted) => {
    let listening = false;
    let reason = '';
    const started = fork(entry, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], ...options });
    child = started;
    started.on('message', (m) => {
      if (m?.wattly === 'listening') { listening = true; onListening({ restarted }); }
      if (m?.wattly === 'reason') reason = String(m.text);
    });
    started.once('error', (e) => { if (started.pid === undefined) done({ code: 1, reason: e.message }); });
    // `close` e non `exit`: arriva dopo l'ultimo messaggio del server
    started.once('close', (code) => {
      // Riparte solo un server che ha funzionato: uno che non riesce a partire non si riprova all'infinito
      if (code === RESTART_CODE && listening && !closing) {
        console.log(text('Wattly riparte.', 'Wattly is restarting.'));
        turnOn(true);
        return;
      }
      // 0xC000013A: Ctrl+C prima che il server potesse ascoltarlo. È una chiusura chiesta, non un errore
      done({ code: closing && [null, RESTART_CODE, 0xC000013A].includes(code) ? 0 : code ?? 1, reason });
    });
    tell({ wattly: 'launcher', restartCode: RESTART_CODE });
    if (closing) tell({ wattly: 'close', hurry: false });
  };
  turnOn(false);
  return { close, finished };
}
