// Avvio della versione installata con Setup.exe (i collegamenti la chiamano con il Node incluso nel programma).
// I dati stanno in %LOCALAPPDATA%\Wattly\data, separati dal programma. Da sorgente si usa invece avvia_app.bat, con data/.
//   node avvia_installato.mjs                  avvia il server in questa finestra e apre il browser (se è già acceso, solo il browser)
//   node avvia_installato.mjs --senza-browser  avvia soltanto (avvio automatico all'accesso a Windows)
//   node avvia_installato.mjs --chiudi         chiude il server in modo ordinato e aspetta che sia uscito
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = path.resolve(import.meta.dirname, '..', '..');
if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA non impostata: avvio possibile solo su Windows');
const DATA = path.join(process.env.LOCALAPPDATA, 'Wattly', 'data');
const PORT = Number(process.env.PORT || 3000);
const CLOSE_TIMEOUT = 90_000;
const quiet = process.argv.includes('--senza-browser');
const italian = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('it');
const text = (it, en) => (italian ? it : en);

// Canale locale tra il server acceso e chi lo vuole chiudere: esiste solo finché il processo è vivo, quindi dice anche se è acceso
const PIPE = `\\\\.\\pipe\\wattly-${crypto.createHash('sha256').update(DATA.toLowerCase()).digest('hex').slice(0, 24)}`;

/** Connessione al server acceso, o null se è spento. */
const connectRunning = () => new Promise((resolve) => {
  const s = net.connect(PIPE);
  s.once('connect', () => resolve(s));
  s.once('error', () => resolve(null));
});
const portBusy = () => new Promise((resolve) => {
  const s = net.connect(PORT, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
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
  for (let i = 0; i < 240; i++) { await wait(250); if (await portBusy()) break; }
  if (quiet) return;
  const proto = fs.existsSync(path.join(DATA, 'https', 'certificato.pfx')) ? 'https' : 'http';
  spawn('cmd.exe', ['/c', 'start', '""', `${proto}://localhost:${PORT}`], { windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: true });
}

async function stopRunning() {
  const s = await connectRunning();
  if (!s) { console.log(text('Wattly non è acceso.', 'Wattly is not running.')); return true; }
  const closed = new Promise((resolve) => {
    const limit = setTimeout(() => resolve(false), CLOSE_TIMEOUT);
    s.once('close', () => { clearTimeout(limit); resolve(true); });
  });
  s.on('error', () => undefined);
  s.resume();
  s.write('chiudi\n');
  const done = await closed;
  s.destroy();
  if (done) await wait(500); // il processo finisce subito dopo aver lasciato il canale
  console.log(done ? text('Wattly chiuso.', 'Wattly closed.') : text('Wattly non si è chiuso in tempo.', 'Wattly did not close in time.'));
  return done;
}

async function start() {
  const running = await connectRunning();
  if (running) {
    running.destroy();
    console.log(text('Wattly è già acceso.', 'Wattly is already running.'));
    await openBrowser();
    return;
  }
  if (await portBusy()) {
    warn(text(`La porta ${PORT} è già usata da un altro programma (o da un'altra copia di Wattly): chiuderlo e riprovare.`,
      `Port ${PORT} is already used by another program (or another copy of Wattly): close it and try again.`));
    process.exitCode = 1;
    return;
  }
  // Come in server/src/db/connection.ts, ma con una finestra: quella del server si chiude subito
  if (!fs.existsSync(DATA) && ['pronto', 'in_corso'].some((s) => fs.existsSync(`${DATA}_ripristino_${s}`))) {
    const script = path.join(APP, 'scripts', 'windows', 'ripristina_backup.ps1');
    warn(text(`Un ripristino si è interrotto e la cartella dei dati manca: Wattly non parte per non crearne una vuota. I dati non sono persi.\n\nRilanciare lo stesso comando di ripristino, poi avviare Wattly:\n${script}`,
      `A restore was interrupted and the data folder is missing: Wattly does not start, so as not to create an empty one. Your data are not lost.\n\nRun the same restore command again, then start Wattly:\n${script}`));
    process.exitCode = 1;
    return;
  }
  // Prima che il server sia pronto nessuno ascolta SIGTERM e il processo finisce subito; dopo, index.ts lo ascolta fino alla fine della chiusura
  const stop = () => { if (!process.emit('SIGTERM')) process.exit(0); };
  const control = net.createServer((s) => {
    s.on('error', () => undefined);
    s.once('data', (d) => { if (String(d).startsWith('chiudi')) stop(); });
  });
  await new Promise((resolve, reject) => { control.once('error', reject); control.listen(PIPE, resolve); });
  control.unref();
  // Ctrl+C o chiusura della finestra: stessa chiusura ordinata
  for (const s of ['SIGINT', 'SIGBREAK', 'SIGHUP']) process.on(s, stop);
  process.once('exit', (code) => {
    if (!code) return;
    const reason = process.env.WATTLY_STOP_REASON; // scritto da server/src/index.ts quando il motivo è spiegato all'utente
    warn(`${reason ? `${reason}\n\n` : ''}${text(`Wattly non è partito. Dettagli nel registro: ${path.join(DATA, 'logs')}`, `Wattly did not start. Details in the log: ${path.join(DATA, 'logs')}`)}`);
  });

  process.title = 'Wattly - server';
  console.log(text('WATTLY - server. Chiudendo questa finestra il gestionale si spegne.', 'WATTLY - server. Closing this window stops the app.'));
  console.log(text(`Dati: ${DATA}`, `Data: ${DATA}`));
  process.env.APP_DATA_DIR = DATA;
  await import(pathToFileURL(path.join(APP, 'server', 'dist', 'server', 'src', 'index.js')).href);
  await openBrowser();
}

if (process.argv.includes('--chiudi')) process.exitCode = (await stopRunning()) ? 0 : 1;
else await start();
