// Avvio senza la finestra di Wattly (desktop/main.mjs): server in una finestra nera e pagina nel browser. È quello della versione in ZIP
// (installer/zip, collegamenti.mjs), e funziona anche con il programma installato con Setup.exe.
// L'installatore usa `--chiudi`, con qualunque dei due avvii Wattly sia acceso.
// I dati stanno in %LOCALAPPDATA%\Wattly\data, separati dal programma. Da sorgente si usa invece avvia_app.bat, con data/.
//   node avvia_installato.mjs                  avvia il server in questa finestra (scripts/tieni-acceso.mjs) e apre il browser; se è già acceso, solo il browser
//   node avvia_installato.mjs --senza-browser  avvia soltanto (avvio automatico all'accesso a Windows)
//   node avvia_installato.mjs --chiudi         chiude Wattly in modo ordinato e aspetta che sia uscito e che i suoi file siano liberi
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { connectRunning, keepServerOn, portBusy, portBusyText, restoreNeedsScript, restoreNeedsScriptText, text } from '../tieni-acceso.mjs';

const APP = path.resolve(import.meta.dirname, '..', '..');
if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA non impostata: avvio possibile solo su Windows');
const DATA = path.join(process.env.LOCALAPPDATA, 'Wattly', 'data');
const PORT = Number(process.env.PORT || 3000);
const CLOSE_TIMEOUT = 90_000;
const FREE_TIMEOUT = 15_000;
const WINDOW = path.join(APP, 'electron', 'Wattly.exe');
const quiet = process.argv.includes('--senza-browser');

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Messaggio in una finestra di Windows: quella del server è ridotta a icona e si chiude subito. */
function warn(message) {
  console.error(message);
  if (quiet) return;
  spawnSync('powershell.exe', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:WATTLY_MESSAGE, 'Wattly')"],
    { env: { ...process.env, WATTLY_MESSAGE: message }, windowsHide: true, stdio: 'ignore' });
}

async function openBrowser() {
  // Prima si aspetta: all'avvio il server apre e richiude la porta per prova, e non risponde ancora
  for (let i = 0; i < 240; i++) { await wait(250); if (await portBusy(PORT)) break; }
  if (quiet) return;
  const proto = fs.existsSync(path.join(DATA, 'https', 'certificato.pfx')) ? 'https' : 'http';
  spawn('cmd.exe', ['/c', 'start', '""', `${proto}://localhost:${PORT}`], { windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: true });
}

/** Un programma acceso non si può aprire in scrittura. Conta solo questo: un file di sola lettura, per esempio, non è un programma acceso. */
function windowInUse() {
  try { fs.closeSync(fs.openSync(WINDOW, 'r+')); return false; } catch (e) { return e.code === 'EBUSY'; }
}
/** I processi delle pagine escono poco dopo quello principale, e fino ad allora l'installatore non può sostituire Wattly.exe. */
async function windowGone() {
  for (const end = Date.now() + FREE_TIMEOUT; windowInUse(); await wait(200)) if (Date.now() > end) return false;
  return true;
}

async function stopRunning() {
  const s = await connectRunning(DATA);
  if (!s) {
    const free = await windowGone();
    console.log(free ? text('Wattly non è acceso.', 'Wattly is not running.') : text('Wattly.exe è ancora in uso.', 'Wattly.exe is still in use.'));
    return free;
  }
  const closed = new Promise((resolve) => {
    const limit = setTimeout(() => resolve(false), CLOSE_TIMEOUT);
    s.once('close', () => { clearTimeout(limit); resolve(true); });
  });
  s.on('error', () => undefined);
  s.resume();
  s.write('chiudi\n');
  let done = await closed;
  s.destroy();
  if (done) {
    await wait(500); // chi tiene acceso il server lascia il canale quando esce, e il server è già uscito
    done = await windowGone();
  }
  console.log(done ? text('Wattly chiuso.', 'Wattly closed.') : text('Wattly non si è chiuso in tempo.', 'Wattly did not close in time.'));
  return done;
}

/** Ripristino interrotto: con una finestra, perché quella del server si chiude subito. */
function warnInterruptedRestore() {
  if (!restoreNeedsScript(DATA)) return false;
  warn(restoreNeedsScriptText(APP));
  return true;
}

async function start() {
  const running = await connectRunning(DATA);
  if (running) {
    running.destroy();
    console.log(text('Wattly è già acceso.', 'Wattly is already running.'));
    await openBrowser();
    return;
  }
  if (await portBusy(PORT)) {
    warn(portBusyText(PORT));
    process.exitCode = 1;
    return;
  }
  if (warnInterruptedRestore()) { process.exitCode = 1; return; }

  process.title = 'Wattly - server';
  console.log(text('WATTLY - server. Chiudendo questa finestra il gestionale si spegne.', 'WATTLY - server. Closing this window stops the app.'));
  console.log(text(`Dati: ${DATA}`, `Data: ${DATA}`));
  const server = await keepServerOn({
    entry: path.join(APP, 'server', 'dist', 'server', 'src', 'index.js'),
    data: DATA,
    env: { ...process.env, APP_DATA_DIR: DATA },
    // Dopo un riavvio la pagina aperta si ricarica da sola
    onListening: ({ restarted }) => { if (!restarted) void openBrowser(); }
  });
  const { code, reason } = await server.finished;
  if (code && !warnInterruptedRestore()) {
    warn(`${reason ? `${reason}\n\n` : ''}${text(`Wattly non è partito. Dettagli nel registro: ${path.join(DATA, 'logs')}`, `Wattly did not start. Details in the log: ${path.join(DATA, 'logs')}`)}`);
  }
  process.exit(code);
}

if (process.argv.includes('--chiudi')) process.exitCode = (await stopRunning()) ? 0 : 1;
else await start();
