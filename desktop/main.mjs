// Wattly come programma di Windows: una finestra, l'icona accanto all'orologio e, dietro, il server di sempre. Electron fa solo da guscio:
// il server è un processo a parte, con il Node incluso nel programma, tenuto acceso da scripts/tieni-acceso.mjs.
//   Wattly.exe                avvia e apre la finestra; se è già acceso la porta in primo piano
//   Wattly.exe --solo-icona   avvia senza finestra (accesso a Windows)
// Con la X la finestra si chiude e il server resta acceso per i colleghi; si spegne tutto con Esci, quando lo chiede l'installatore
// (canale di tieni-acceso.mjs) e alla fine della sessione di Windows. Se questo processo muore, Windows chiude anche il server.
// I dati stanno in %LOCALAPPDATA%\Wattly\data, che qui non si crea e non si apre mai; i file di Electron in %LOCALAPPDATA%\Wattly\finestra.
import { app, BaseWindow, dialog, Menu, shell, Tray } from 'electron';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { connectRunning, keepServerOn, listenForClose, portBusy, portBusyText, restoreNeedsScript, restoreNeedsScriptText, text } from '../scripts/tieni-acceso.mjs';
import { ask, closeAll, dropQuestion, note, prepare, putAside, questionOpen, remember, remembered, rememberPlace, requestsOver, serverIs, showMain, STATE_WORDS } from './finestra.mjs';

const APP = path.resolve(import.meta.dirname, '..');
if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA non impostata: avvio possibile solo su Windows');
const DATA = path.join(process.env.LOCALAPPDATA, 'Wattly', 'data');
const OWN = path.join(process.env.LOCALAPPDATA, 'Wattly', 'finestra');
const ICON = path.join(APP, 'wattly.ico');
const PORT = Number(process.env.PORT || 3000);
/**
 * Indirizzo del server senza protocollo, come lo vede questo PC. Mai `localhost`, che può voler dire 127.0.0.1 o ::1: il server ne ascolta uno
 * solo, lo dice lui (`address`), e all'altro potrebbe rispondere un altro programma. Quelli IPv6 vanno tra parentesi quadre.
 * @param {string | undefined} address
 */
const siteOf = (address) => {
  const { HOST } = process.env;
  const host = !HOST || HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST.toLowerCase() === 'localhost' ? address ?? '127.0.0.1' : HOST;
  return `${net.isIPv6(host) ? `[${host}]` : host}:${PORT}`;
};
const ICON_ONLY = '--solo-icona';
/** Il server finisce le richieste (10 s) e i modelli PDF (40 s); l'installatore aspetta 90 s che qui non ci sia più nessuno. */
const CLOSE_MS = 70_000;
/** Alla fine della sessione Windows aspetta circa 5 secondi. */
const SESSION_MS = 4500;

app.setName('Wattly');
app.setAppUserModelId('DannyPerondi.Wattly'); // lo stesso dei collegamenti creati dall'installatore: la barra delle applicazioni li unisce
try { fs.mkdirSync(OWN, { recursive: true }); } catch (e) { giveUp(e); }
app.setPath('userData', OWN);
app.enableSandbox();
if (app.isPackaged) for (const s of ['remote-debugging-port', 'remote-debugging-pipe']) app.commandLine.removeSwitch(s);

/** @type {Awaited<ReturnType<typeof keepServerOn>> | null} */
let server = null;
/** @type {keyof typeof STATE_WORDS} */
let state = 'starting';
/** Si sta chiudendo tutto: nessuna domanda, nessun nuovo avvio. */
let leaving = false;
/** Chiusura chiesta e non ancora decisa, perché qualcuno può scegliere di restare. @type {Promise<void> | null} */
let deciding = null;
/** Wattly riaperto mentre si chiudeva: riparte quando ha finito, tranne se lo chiude l'installatore, che sta per cambiarne i file. */
let again = false;
let installer = false;
/** @type {Electron.Tray | undefined} */
let tray;

/** Errore prima di poter mostrare un'icona o una finestra: lo si dice e si esce, invece di restare accesi senza che si veda. */
function giveUp(e) {
  note(e?.stack ?? e);
  dialog.showErrorBox('Wattly', text(`Wattly non è partito: ${e?.message ?? e}`, `Wattly did not start: ${e?.message ?? e}`));
  app.exit(1);
}

/**
 * Che cosa fa adesso il server: lo dicono l'icona e le pagine in attesa.
 * @param {keyof typeof STATE_WORDS} what @param {string} [url] @param {string} [certificate]
 */
function nowIs(what, url, certificate) {
  state = what;
  drawTray();
  serverIs(what, url, certificate);
}

function drawTray() {
  if (!tray) return;
  tray.setToolTip(STATE_WORDS[leaving ? 'closing' : state]);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: text('Apri', 'Open'), enabled: !leaving, click: () => { showMain(); } },
    { label: text('Riavvia', 'Restart'), enabled: state === 'on' && !leaving, click: () => { void restart(); } },
    { type: 'separator' },
    { label: text('Esci', 'Exit'), enabled: !leaving, click: () => { void exit(); } }
  ]));
}

/** Riavvio del server: la finestra aperta resta com'è, come quelle dei colleghi. */
async function restart() {
  const ok = await ask({
    message: text('Riavviare Wattly?', 'Restart Wattly?'),
    detail: text('Per qualche secondo Wattly non risponde, anche ai colleghi collegati. I dati salvati restano e non serve rientrare. Chi sta scrivendo non deve chiudere la pagina.', 'For a few seconds Wattly does not answer, for connected colleagues too. Saved data stay, and nobody has to sign in again. Anyone who is writing should not close the page.'),
    buttons: [text('Riavvia', 'Restart'), text('Annulla', 'Cancel')]
  }) === 0;
  if (!ok || !server || leaving) return;
  const refusal = await server.restart();
  if (refusal && !leaving) await ask({ type: 'warning', buttons: ['OK'], message: text('Adesso Wattly non si può riavviare', 'Wattly cannot be restarted now'), detail: refusal });
}

async function exit() {
  const ok = !server || await ask({
    type: 'warning', safe: true,
    message: text('Uscire da Wattly?', 'Exit Wattly?'),
    detail: text('Wattly si spegne su questo PC: anche i colleghi che lo usano dagli altri PC perdono l\'accesso, finché qualcuno non lo riapre qui.\n\nPer chiudere solo la finestra basta la X.', 'Wattly stops on this PC: colleagues who use it from other PCs lose access too, until someone opens it again here.\n\nTo close only the window, use the X.'),
    buttons: [text('Esci', 'Exit'), text('Annulla', 'Cancel')]
  }) === 0;
  if (ok) await leave();
}

/** Chiude le finestre, poi il server, poi il programma. Se chi scrive sceglie di restare sulla pagina non si chiude niente. Chiesta due volte, è la stessa chiusura. */
function leave() {
  deciding ??= decide().finally(() => { deciding = null; });
  return deciding;
}
async function decide() {
  if (leaving) return;
  if (!(await closeAll())) { installer = false; return; }
  leaving = true;
  dropQuestion();
  drawTray();
  if (server) server.close(); else end();
  // Se il server non esce, Windows lo termina insieme a questo processo
  setTimeout(() => { note('Il server non si è chiuso in tempo'); app.exit(0); }, CLOSE_MS);
}
function end() {
  if (again && !installer) app.relaunch({ args: process.argv.slice(1).filter((a) => a !== ICON_ONLY) });
  app.exit(0);
}

/** Fine della sessione di Windows: niente domande. Il server è uscito quando questa funzione finisce, perché dopo Windows può terminare tutto. */
function endOfSession() {
  leaving = true;
  rememberPlace();
  const pid = server?.pid;
  server?.close(true);
  const still = new Int32Array(new SharedArrayBuffer(4));
  const on = () => { try { return Boolean(pid && process.kill(pid, 0)); } catch { return false; } };
  for (const end = Date.now() + SESSION_MS; on() && Date.now() < end;) Atomics.wait(still, 0, 0, 25);
  app.exit(0);
}

/** Il server ha risposto almeno una volta da quando lo si è acceso. */
let worked = false;
/** Il canale con l'installatore: c'è dal primo momento e finché vive questo programma, anche mentre mostra un errore. @type {Promise<string> | null} */
let channel = null;
/** Lo apre, una volta sola. Restituisce che cosa dire se non si può, o un testo vuoto. */
const openChannel = () => {
  channel ??= (async () => {
    const other = await connectRunning(DATA);
    if (other) {
      other.destroy();
      return text('Wattly è già acceso su questo PC, avviato in un altro modo (una versione precedente, o la finestra nera del server). Chiudi quello, poi riprova.', 'Wattly is already running on this PC, started in another way (an earlier version, or the black server window). Close that one, then try again.');
    }
    await listenForClose(DATA, () => { installer = true; void leave(); });
    return '';
  })().catch((e) => String(e?.message ?? e));
  return channel;
};

/** Quando è partito il tentativo di adesso, per riconoscere i registri che ne parlano. */
let since = 0;
/** Mostra il registro dove è scritto che cosa è successo: un server che si ferma prima di aprire il suo ha scritto solo in avvio.log. */
function showLogs() {
  const logs = path.join(DATA, 'logs');
  const early = path.join(OWN, 'avvio.log');
  const tells = (file) => { try { const s = fs.statSync(file); return s.size > 0 && s.mtimeMs >= since; } catch { return false; } };
  const kept = fs.existsSync(logs);
  if (tells(early) && !(kept && fs.readdirSync(logs).some((f) => tells(path.join(logs, f))))) shell.showItemInFolder(early);
  else void shell.openPath(kept ? logs : OWN);
}
/** avvio.log, o niente se non si può aprire: senza, Wattly funziona lo stesso. Aperto in aggiunta, così si può svuotare mentre il server scrive. */
function openOutput() {
  putAside('avvio.log', 0);
  try { return fs.openSync(path.join(OWN, 'avvio.log'), 'a'); } catch (e) { note(e.message); return null; }
}

/**
 * Accende il server e aspetta che finisca. Restituisce che cosa dire a chi usa Wattly, o null se è stato chiuso apposta.
 * @returns {Promise<string | null>}
 */
async function run() {
  worked = false;
  since = Date.now();
  if (leaving) return null;
  nowIs('starting');
  const taken = await openChannel();
  if (taken) { channel = null; return taken; }
  if (await portBusy(PORT)) return portBusyText(PORT);
  if (restoreNeedsScript(DATA)) return restoreNeedsScriptText(APP);
  if (leaving) return null;
  // Quello che il server scrive prima di avere il suo registro. Un file e non un canale: chi lo legge può sparire, un file no
  const output = openOutput();
  const trim = setInterval(() => { putAside('avvio.log'); }, 600_000);
  try {
    server = await keepServerOn({
      entry: path.join(APP, 'server', 'dist', 'server', 'src', 'index.js'),
      execPath: path.join(APP, 'node', 'node.exe'), execArgv: [], cwd: APP, windowsHide: true, stdio: ['ignore', output ?? 'ignore', output ?? 'ignore', 'ipc'],
      env: { ...process.env, APP_DATA_DIR: DATA },
      onListening: ({ certificate, address }) => {
        worked = true;
        nowIs('on', new URL(`${certificate ? 'https' : 'http'}://${siteOf(address)}`).origin, certificate);
      },
      // Meno dei 10 secondi che il server concede
      onClosing: ({ restarting }) => { nowIs(restarting ? 'restarting' : 'closing'); return requestsOver(8_000); }
    });
    const { reason } = await server.finished;
    if (leaving) return null;
    if (restoreNeedsScript(DATA)) return restoreNeedsScriptText(APP);
    if (reason) return reason;
    if (!worked && await portBusy(PORT)) return portBusyText(PORT);
    return worked ? text('Il server di Wattly si è chiuso da solo. I dati salvati ci sono. Se una pagina è aperta, lasciala aperta: quello che hai scritto resta lì.', 'The Wattly server closed by itself. Saved data are safe. If a page is open, leave it open: what you wrote stays there.')
      : text('Che cosa è successo è scritto nei registri.', 'What happened is written in the logs.');
  } finally {
    clearInterval(trim);
    if (output !== null) fs.closeSync(output);
    server = null;
  }
}

/** Mostra perché Wattly non è acceso, e finisce quando si sceglie di riprovare. */
async function explain(problem) {
  note(problem);
  nowIs('stopped');
  // Anche se è partito da solo con Windows: senza server l'icona da sola non direbbe che cosa non va
  showMain();
  for (;;) {
    const choice = await ask({
      type: 'error', message: worked ? text('Wattly si è fermato', 'Wattly stopped') : text('Wattly non è partito', 'Wattly did not start'), detail: problem,
      buttons: [text('Riprova', 'Try again'), text('Apri la cartella dei registri', 'Open the log folder'), text('Esci', 'Exit')]
    });
    if (choice === 0) return;
    if (choice === 1) showLogs();
    if (choice === 2) await leave();
    // Al suo posto c'è la domanda sulle modifiche non salvate: questa torna dopo, se si resta
    while (choice === -1 && (questionOpen() || deciding || leaving)) await new Promise((r) => { setTimeout(r, 200); });
  }
}

async function live() {
  prepare({ icon: ICON, dir: OWN, onLastClosed: windowsClosed });
  tray = new Tray(ICON).on('click', () => { if (!leaving) showMain(); });
  drawTray();
  // Windows avvisa della fine della sessione le finestre: questa c'è sempre, e non si vede mai
  const guard = new BaseWindow({ show: false, title: 'Wattly', skipTaskbar: true });
  guard.on('session-end', endOfSession);
  if (!process.argv.includes(ICON_ONLY)) showMain();
  for (;;) {
    const problem = await run().catch((e) => String(e?.message ?? e));
    if (problem === null || leaving) break;
    await explain(problem);
  }
  end();
}

/** La X non spegne Wattly: lo si dice la prima volta. Non mentre si chiude tutto, e se l'avviso sparisce da solo lo si ripete. */
async function windowsClosed() {
  if (deciding || leaving || !server || remembered().explained) return;
  const read = await ask({
    message: text('Wattly resta acceso', 'Wattly is still running'),
    detail: text('Hai chiuso solo la finestra: Wattly continua a funzionare, così i colleghi possono lavorare. La sua icona è accanto all\'orologio, a volte dietro la freccetta.\n\nUn clic sull\'icona riapre Wattly. Per spegnerlo: tasto destro sull\'icona, poi Esci.', 'You closed only the window: Wattly keeps running, so that colleagues can work. Its icon is next to the clock, sometimes behind the small arrow.\n\nClick the icon to open Wattly again. To stop it: right-click the icon, then Exit.'),
    buttons: [text('Ho capito', 'Got it')]
  }) !== -1;
  if (read) remember({ explained: true });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_e, argv) => { if (argv.includes(ICON_ONLY)) return; if (leaving) again = true; else showMain(); });
  void openChannel(); // prima di tutto il resto: l'installatore può chiedere di chiudere appena il programma è partito
  // Un errore nella finestra non deve spegnere il server dei colleghi
  process.on('uncaughtException', (e) => { note(e?.stack ?? e); });
  app.on('window-all-closed', () => undefined); // senza, Electron uscirebbe
  // Non si può aspettare qui: Electron è pronto solo quando questo file ha finito di caricarsi
  void app.whenReady().then(live).catch(giveUp);
} else app.exit(0);
