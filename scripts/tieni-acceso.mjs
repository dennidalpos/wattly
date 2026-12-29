// Tiene acceso il server: lo avvia in un processo a parte e, quando si chiude chiedendo di ripartire («Riavvia Wattly» nelle
// Impostazioni), lo riaccende. Con qualsiasi altra uscita finisce anche lui, con lo stesso codice.
// Lo usano avvia-server.mjs (npm run start, dai sorgenti), desktop/main.mjs (versione installata) e windows/avvia_installato.mjs.
//
// Messaggi con il server, sul canale tra processi di Node (`ipc`, server/src/services/system/launcher.ts):
//   al server    { wattly: 'launcher', restartCode }  chi lo ha avviato sa riaccenderlo: per farlo si esce con questo codice
//                { wattly: 'close', hurry }           chiusura ordinata; con `hurry` in circa 2 secondi (finestra chiusa con la X)
//                { wattly: 'restart', english }       riavvio, con gli stessi rifiuti della pagina
//                { wattly: 'heard' }                  da qui non parte più niente: può lasciare la porta
//   dal server   { wattly: 'listening', certificate } risponde alle richieste; `certificate` = impronta SHA-256 di quello usato, solo in HTTPS
//                { wattly: 'closing', restarting }   comincia a chiudersi e tra poco non accetta più richieste; `restarting` se poi va riacceso
//                { wattly: 'refused', text }          perché adesso non si riavvia
//                { wattly: 'reason', text }           perché non parte, da mostrare all'utente
//                { wattly: 'restoring', on }          prova i dati di una copia appena ripristinata: se esce prima di rispondere si riaccende, e
//                                                     sarà lui a rimettere quelli di prima (server/src/db/restore-exchange.ts)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/** Codice di uscita con cui il server chiede di essere riacceso: non è di Node (1-13), né di un processo terminato (128 e oltre). */
const RESTART_CODE = 75;

const WINDOWS = process.platform === 'win32';
const italian = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('it');
export const text = (it, en) => (italian ? it : en);

// Canale locale tra Wattly acceso e chi lo vuole chiudere: esiste solo finché vive chi tiene acceso il server, anche mentre il server
// riparte, quindi dice anche se è acceso. Nome e messaggio (`chiudi`) sono quelli della 1.4.0: non cambiarli, la chiude l'installatore
const pipeOf = (data) => `\\\\.\\pipe\\wattly-${crypto.createHash('sha256').update(data.toLowerCase()).digest('hex').slice(0, 24)}`;

/** Connessione al Wattly acceso con questi dati, o null se è spento. Solo su Windows. */
export const connectRunning = (data) => /** @type {Promise<net.Socket | null>} */ (new Promise((resolve) => {
  if (!WINDOWS) { resolve(null); return; }
  const s = net.connect(pipeOf(data));
  s.once('connect', () => resolve(s));
  s.once('error', () => resolve(null));
}));

/** Apre il canale: `onAsked` è chiamata quando qualcuno chiede di chiudere. Resta aperto finché vive questo processo. */
export async function listenForClose(data, onAsked) {
  if (!WINDOWS) return;
  const control = net.createServer((s) => {
    s.on('error', () => undefined);
    s.once('data', (d) => { if (String(d).startsWith('chiudi')) onAsked(); });
  });
  await new Promise((resolve, reject) => { control.once('error', reject); control.listen(pipeOf(data), () => { resolve(undefined); }); });
  control.unref();
}

/**
 * La porta è già presa dove il server ascolterà? `host` come in server/src/port.ts. Senza, o con tutti gli indirizzi, si prova da 127.0.0.1,
 * da dove lo si userà; altrimenti a quell'indirizzo (un nome come `localhost` si prova in tutti i suoi). Senza IPv6 risulta libera.
 */
export const portBusy = (port, host = process.env.HOST) => new Promise((resolve) => {
  const s = net.connect(port, !host || host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host);
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
export const portBusyText = (port) => text(`La porta ${port} è già usata da un altro programma (o da un'altra copia di Wattly): chiuderlo e riprovare.`,
  `Port ${port} is already used by another program (or another copy of Wattly): close it and try again.`);

/**
 * Manca la cartella dei dati e accanto c'è un ripristino a metà che si finisce solo con lo script: Wattly non parte per non creare un
 * archivio vuoto. Quelli chiesti dalla pagina hanno dentro ripristino.json, e il server li finisce da solo.
 */
export function restoreNeedsScript(data) {
  if (fs.existsSync(data)) return false;
  const left = ['pronto', 'in_corso'].map((s) => `${data}_ripristino_${s}`).filter((d) => fs.existsSync(d));
  return left.length > 0 && !left.some((d) => fs.existsSync(`${d}/ripristino.json`));
}

/** Come in server/src/db/connection.ts, per chi avvia Wattly con una finestra. `app` è la cartella del programma. */
export function restoreNeedsScriptText(app) {
  const script = path.join(app, 'scripts', 'windows', 'ripristina_backup.ps1');
  return text(`Un ripristino si è interrotto e la cartella dei dati manca: Wattly non parte per non crearne una vuota. I dati non sono persi.\n\nRilanciare lo stesso comando di ripristino, poi avviare Wattly:\n${script}`,
    `A restore was interrupted and the data folder is missing: Wattly does not start, so as not to create an empty one. Your data are not lost.\n\nRun the same restore command again, then start Wattly:\n${script}`);
}

/** Avvii di fila con i dati di una copia che non si apre: due prove, poi quello che rimette i dati di prima. Uno in più per sicurezza. */
const RESTORE_STARTS = 4;

/**
 * Accende il server (`entry`) e lo tiene acceso. `onListening` è chiamata ogni volta che risponde: `restarted` dopo un riavvio;
 * `onClosing` quando comincia a chiudersi, e il server lascia la porta quando ha finito. Restituisce `close`, per chiuderlo in ordine,
 * `restart`, che dà il motivo del rifiuto o null (anche quando non c'è niente da riavviare, perché sta già ripartendo), `pid` del server di adesso e `finished`:
 * codice di uscita e motivo, quando il server è uscito e non riparte. Senza `data` il canale e i segnali restano a chi chiama.
 * `options` va a `spawn`: chi non è un `node` indica quale usare con `execPath`, e senza una finestra propria serve `windowsHide`. Non `fork`:
 * dentro Electron, chiuso com'è nella versione installata (desktop/prepara.mjs), non si può usare.
 * @param {{ entry: string, data?: string, onListening?: (how: { restarted: boolean, certificate?: string, address?: string }) => void, onClosing?: (how: { restarting: boolean }) => void | Promise<void>, execPath?: string, execArgv?: string[] } & import('node:child_process').SpawnOptions} how
 */
export async function keepServerOn({ entry, data, onListening = () => {}, onClosing = () => {}, execPath = process.execPath, execArgv = process.execArgv, ...options }) {
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null;
  let closing = false;
  /** Il server di adesso risponde e non si sta chiudendo. */
  let on = false;
  let done;
  /** @type {Promise<{ code: number, reason: string }>} */
  const finished = new Promise((resolve) => { done = resolve; });
  /** Chi aspetta di sapere se il riavvio chiesto da qui parte. */
  let answer = (_refusal) => {};
  /** @type {Promise<string | null> | null} */
  let asked = null;
  // Se intanto il server è uscito non c'è più nessuno a cui dirlo
  const tell = (message) => { child?.send(message, () => {}); };
  /** Una chiusura vale più di un riavvio già chiesto. */
  const close = (hurry = false) => { closing = true; tell({ wattly: 'close', hurry }); };

  /** Un server che sta ripartendo non va fatto ripartire: chiederlo a quello nuovo, che non risponde ancora, lo spegnerebbe. */
  const restart = () => {
    if (on && !closing) asked ??= new Promise((resolve) => { answer = (refusal) => { asked = null; resolve(refusal); }; tell({ wattly: 'restart', english: !italian }); });
    return asked ?? Promise.resolve(null);
  };

  if (data) {
    await listenForClose(data, () => { close(); });
    // Ctrl+C e la X della finestra arrivano anche al server, che sta nella stessa finestra: qui si resta finché non è uscito.
    // Dopo la X Windows concede circa 5 secondi
    for (const s of ['SIGINT', 'SIGBREAK', 'SIGTERM']) process.on(s, () => { close(); });
    process.on('SIGHUP', () => { close(true); });
  }

  const turnOn = (restarted, attempt = 1) => {
    let listening = false;
    let restoring = false;
    let reason = '';
    const failed = (e) => {
      const why = text(`Windows non riesce ad avviare il server di Wattly (${e.message}).`, `Windows cannot start the Wattly server (${e.message}).`);
      console.error(why); // dai sorgenti nessun altro lo dice
      done({ code: 1, reason: why });
    };
    child = null;
    let started;
    // Con un node.exe rovinato o occupato l'errore arriva subito, non con `error`
    try { started = spawn(execPath, [...execArgv, entry], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], ...options }); } catch (e) { failed(e); return; }
    child = started;
    started.on('message', (/** @type {any} */ m) => {
      if (m?.wattly === 'listening') { listening = on = true; onListening({ restarted, certificate: m.certificate, address: m.address }); }
      if (m?.wattly === 'closing') {
        on = false;
        answer(null);
        const heard = () => { started.send({ wattly: 'heard' }, () => {}); };
        Promise.resolve(onClosing({ restarting: Boolean(m.restarting) && !closing })).then(heard, heard);
      }
      if (m?.wattly === 'refused') answer(String(m.text));
      if (m?.wattly === 'reason') reason = String(m.text);
      if (m?.wattly === 'restoring') restoring = Boolean(m.on);
    });
    started.once('error', (e) => { if (started.pid === undefined) failed(e); });
    // `close` e non `exit`: arriva dopo l'ultimo messaggio del server
    started.once('close', (code) => {
      on = false;
      answer(null);
      // Riparte solo un server che ha funzionato: uno che non riesce a partire non si riprova all'infinito
      if (code === RESTART_CODE && listening && !closing) {
        console.log(text('Wattly riparte.', 'Wattly is restarting.'));
        turnOn(true);
        return;
      }
      if (restoring && !listening && !closing && attempt < RESTORE_STARTS) {
        console.log(text('I dati della copia non si aprono: Wattly riparte.', 'The data of the backup do not open: Wattly is restarting.'));
        turnOn(restarted, attempt + 1);
        return;
      }
      // 0xC000013A: Ctrl+C prima che il server potesse ascoltarlo. È una chiusura chiesta, non un errore
      done({ code: closing && [null, RESTART_CODE, 0xC000013A].includes(code) ? 0 : code ?? 1, reason });
    });
    tell({ wattly: 'launcher', restartCode: RESTART_CODE });
    if (closing) tell({ wattly: 'close', hurry: false });
  };
  turnOn(false);
  return { close, restart, finished, get pid() { return child?.pid; } };
}
