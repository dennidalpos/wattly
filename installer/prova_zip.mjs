// Prova dello ZIP senza installazione, com'è pubblicato: si estrae, si avvia, si creano i collegamenti, si aggiorna e si chiude, con dati inventati.
// Non tocca il PC: dati, collegamenti e porta sono di questa prova, quindi si può usare anche qui e non solo sui runner di GitHub.
// Uso: node installer/prova_zip.mjs <Wattly-<versione>-browser.zip>
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adminSession, checker } from '../tests/helpers.mjs';

const ZIP = path.resolve(process.argv[2] || '');
const SYSTEM = path.join(process.env.SystemRoot, 'System32');
const PORT = 3457;
const base = `http://127.0.0.1:${PORT}`;
// Spazi e accenti, come nelle cartelle vere
// Nome per esteso: sui runner la cartella temporanea è scritta con il nome breve di Windows (RUNNER~1), e i percorsi non si confronterebbero
const ROOT = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_zip_')));
const PLACE = path.join(ROOT, 'Programmi di Niccolò');
const APP = path.join(PLACE, 'Wattly');
const LINKS = path.join(ROOT, 'collegamenti');
const t = checker();
// Solo i programmi di Windows nel PATH: il Node di chi prova non deve servire
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|app_data_dir|host|npm_.*)$/i.test(k)));
Object.assign(env, { PATH: `${SYSTEM};${process.env.SystemRoot}`, LOCALAPPDATA: path.join(ROOT, 'AppData'), PORT: String(PORT), HOST: '127.0.0.1', WATTLY_COLLEGAMENTI_IN: LINKS });

const cmd = (dir, file, args = '') => spawnSync(path.join(SYSTEM, 'cmd.exe'), ['/d', '/s', '/c', `""${path.join(dir, file)}" ${args}"`], { env, encoding: 'utf8', stdio: args === '--senza-browser' ? 'ignore' : ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: true, timeout: 120_000 });
const ps = (script, extra = {}) => {
  const r = spawnSync(path.join(SYSTEM, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`], { env: { ...env, PSModulePath: '', ...extra }, encoding: 'utf8', timeout: 60_000 });
  return r.stdout.trim() || r.stderr.trim();
};
const answers = async () => { try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; } };
async function until(wanted, what, seconds) {
  for (const end = Date.now() + seconds * 1000; await answers() !== wanted; await new Promise((r) => { setTimeout(r, 300); })) if (Date.now() > end) throw new Error(`tempo scaduto: ${what}`);
}
const extract = () => {
  fs.mkdirSync(PLACE, { recursive: true });
  const r = spawnSync(path.join(SYSTEM, 'tar.exe'), ['-xf', ZIP, '-C', PLACE], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ZIP non estratto: ${r.stderr}`);
};
/** Programma che ascolta sulla porta della prova. */
const listening = () => ps(`(Get-Process -Id (Get-NetTCPConnection -LocalPort ${PORT} -State Listen).OwningProcess).Path`);
const links = () => (fs.existsSync(LINKS) ? fs.readdirSync(LINKS, { recursive: true }).filter((f) => f.endsWith('.lnk')).sort((a, b) => a.localeCompare(b)).join() : '');
const NAME = 'Wattly nel browser';
const allLinks = (...more) => [`Desktop\\${NAME}.lnk`, `Programs\\${NAME}\\Chiudi Wattly.lnk`, `Programs\\${NAME}\\Dati di Wattly.lnk`, `Programs\\${NAME}\\${NAME}.lnk`, ...more].sort((a, b) => a.localeCompare(b)).join();

try {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(ZIP)).digest('hex');
  t.check(fs.readFileSync(`${ZIP}.sha256`, 'utf8') === `${sha}  ${path.basename(ZIP)}\n`, 'lo ZIP corrisponde al suo SHA256');
  extract();
  t.check(fs.readdirSync(PLACE).join() === 'Wattly', 'lo ZIP contiene una sola cartella, Wattly');
  const content = spawnSync(process.execPath, [path.join(import.meta.dirname, 'controlla_pacchetto.mjs'), APP, '--zip'], { encoding: 'utf8' });
  t.check(content.status === 0, 'contenuto dello ZIP', content.stdout + content.stderr);
  const signature = ps("$s = Get-AuthenticodeSignature -LiteralPath $env:FILE; \"$($s.Status) $($s.SignerCertificate.Subject)\"", { FILE: path.join(APP, 'node', 'node.exe') });
  t.check(/^Valid .*OpenJS Foundation/.test(signature), 'l\'unico programma è node.exe, firmato da OpenJS Foundation', signature);

  // Aperto da dentro lo ZIP, Windows estrae solo quel file
  fs.copyFileSync(path.join(APP, 'Avvia Wattly.cmd'), path.join(ROOT, 'Avvia Wattly.cmd'));
  const alone = cmd(ROOT, 'Avvia Wattly.cmd');
  t.check(alone.status === 1 && alone.stdout.includes('estrarre tutto lo ZIP'), 'Avvia da solo, senza la sua cartella: dice di estrarre lo ZIP', `${alone.status} ${alone.stdout}`);
  t.check(cmd(APP, 'Chiudi Wattly.cmd').status === 0, 'Chiudi a Wattly spento: niente da fare');

  t.check(cmd(APP, 'Avvia Wattly.cmd', '--senza-browser').status === 0, 'Avvia: il comando finisce e Wattly resta acceso');
  await until(true, 'risposta dopo Avvia', 120);
  t.check(listening().toLowerCase() === path.join(APP, 'node', 'node.exe').toLowerCase(), 'il server usa il Node dello ZIP', listening());
  const page = await (await fetch(base)).text();
  t.check(page.includes('id="root"'), 'la pagina si apre');
  const A = await adminSession(base);
  const made = await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'ZIP' });
  t.check(made.status === 201 && fs.existsSync(path.join(env.LOCALAPPDATA, 'Wattly', 'data', 'wattly.db')) && !fs.existsSync(path.join(APP, 'data')), 'cliente creato; i dati stanno in %LOCALAPPDATA%\\Wattly\\data, non nella cartella del programma', String(made.status));

  const plain = cmd(APP, 'Collegamenti Wattly.cmd', '--crea');
  t.check(plain.status === 0 && links() === allLinks(), 'Collegamenti: desktop e menu Start, senza avvio con Windows', `${plain.stdout}${plain.stderr} ${links()}`);
  const auto = cmd(APP, 'Collegamenti Wattly.cmd', '--avvio');
  const startup = path.join(LINKS, 'Startup', `${NAME}.lnk`);
  t.check(auto.status === 0 && links() === allLinks(`Startup\\${NAME}.lnk`), 'Collegamenti: anche l\'avvio con Windows', `${auto.stdout}${auto.stderr} ${links()}`);
  const opened = ps("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:FILE); \"$($s.TargetPath)|$($s.Arguments)|$($s.WindowStyle)\"", { FILE: startup });
  t.check(opened === `${path.join(APP, 'node', 'node.exe')}|"${path.join(APP, 'scripts', 'windows', 'avvia_installato.mjs')}" --senza-browser|7`, 'l\'avvio con Windows apre Wattly ridotto a icona e senza browser', opened);

  // Aggiornamento come nel LEGGIMI: chiudere, eliminare la cartella, estrarre nello stesso punto
  const closed = cmd(APP, 'Chiudi Wattly.cmd');
  t.check(closed.status === 0 && !(await answers()), 'Chiudi: Wattly è spento', `${closed.status} ${closed.signal ?? ''} ${closed.stdout}${closed.stderr}`);
  fs.rmSync(APP, { recursive: true, maxRetries: 10, retryDelay: 300 });
  extract();
  ps('Start-Process -FilePath $env:FILE', { FILE: startup });
  await until(true, 'risposta dopo l\'avvio dal collegamento', 120);
  const seen = await A.call('GET', `/api/clients/${made.body.client.id}`);
  t.check(seen.status === 200 && seen.body.client.cognome === 'PROVA', 'cartella sostituita: il collegamento funziona ancora e il cliente c\'è', String(seen.status));

  const removed = cmd(APP, 'Collegamenti Wattly.cmd', '--togli');
  t.check(removed.status === 0 && links() === '' && !fs.existsSync(path.join(LINKS, 'Programs', NAME)), 'Collegamenti: tolti tutti', `${removed.stdout} ${links()}`);
  t.check(cmd(APP, 'Chiudi Wattly.cmd').status === 0 && !(await answers()), 'seconda chiusura');
  const log = fs.readdirSync(path.join(env.LOCALAPPDATA, 'Wattly', 'data', 'logs')).map((f) => fs.readFileSync(path.join(env.LOCALAPPDATA, 'Wattly', 'data', 'logs', f), 'utf8')).join('');
  t.check(log.split('[Wattly] Chiuso').length === 3, 'due chiusure ordinate nel registro');
} catch (e) {
  t.check(false, 'prova interrotta', e.stack);
} finally {
  if (await answers()) cmd(APP, 'Chiudi Wattly.cmd');
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
console.log(t.ok ? 'PROVA DELLO ZIP: TUTTO OK' : 'PROVA DELLO ZIP: ERRORI');
process.exitCode = t.ok ? 0 : 1;
