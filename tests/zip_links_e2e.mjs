// Versione in ZIP (installer/zip): i file da aprire con un doppio clic fuori dalla loro cartella, e i collegamenti creati, cambiati e tolti.
// I collegamenti finiscono in una cartella temporanea, non sul desktop di chi prova. Lo ZIP vero si prova con installer/prova_zip.mjs.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP, checker } from './helpers.mjs';

const DONE = 'COLLEGAMENTI ZIP E2E: TUTTO OK';
if (process.platform !== 'win32') { console.log(`${DONE} (saltato: solo Windows)`); process.exit(0); }
const c = checker();
const { check } = c;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_collegamenti_'));
const LINKS = path.join(ROOT, 'collegamenti');
const env = { ...process.env, LOCALAPPDATA: path.join(ROOT, 'AppData'), WATTLY_COLLEGAMENTI_IN: LINKS };
const NAME = 'Wattly nel browser';
const run = (args, input = '') => spawnSync(process.execPath, [path.join(APP, 'scripts', 'windows', 'collegamenti.mjs'), ...args], { env, input, encoding: 'utf8', timeout: 60_000 });
const links = () => (fs.existsSync(LINKS) ? fs.readdirSync(LINKS, { recursive: true }).map(String).filter((f) => f.endsWith('.lnk')) : []);
const startup = path.join('Startup', `${NAME}.lnk`);
try {
  for (const name of fs.readdirSync(path.join(APP, 'installer', 'zip')).filter((f) => f.endsWith('.cmd'))) {
    // Come Windows quando si apre un file da dentro lo ZIP: accanto non c'è nient'altro. A capo come nello ZIP
    fs.writeFileSync(path.join(ROOT, name), fs.readFileSync(path.join(APP, 'installer', 'zip', name), 'utf8').replace(/\r?\n/g, '\r\n'));
    const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${path.join(ROOT, name)}""`], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: true, timeout: 30_000 });
    check(r.status === 1 && /ZIP/.test(r.stdout), `${name} da solo: si ferma e dice di usare la cartella estratta`, `${r.status} ${r.stdout}`);
  }
  // Di un altro programma, o del Setup: non si toccano
  const others = [path.join('Desktop', 'Wattly.lnk'), path.join('Programs', 'Wattly', 'Wattly.lnk'), path.join('Startup', 'Wattly.lnk')];
  for (const f of others) { fs.mkdirSync(path.dirname(path.join(LINKS, f)), { recursive: true }); fs.writeFileSync(path.join(LINKS, f), 'del Setup'); }
  const nothing = run([], '\n');
  check(nothing.status === 0 && links().length === 3, 'Invio senza scelta: nessun collegamento', nothing.stdout);
  const auto = run([], '2\n');
  check(auto.status === 0 && links().length === 8 && links().includes(startup), 'scelta 2: desktop, menu Start e avvio con Windows', `${auto.stderr} ${links().join()}`);
  const plain = run([], '1\n');
  check(plain.status === 0 && links().length === 7 && !links().includes(startup), 'scelta 1 dopo la 2: l\'avvio con Windows non c\'è più', `${plain.stderr} ${links().join()}`);
  const gone = run([], '3\n');
  check(gone.status === 0 && links().length === 3 && others.every((f) => fs.readFileSync(path.join(LINKS, f), 'utf8') === 'del Setup'), 'scelta 3: tolti i nostri, quelli del Setup restano uguali', `${gone.stderr} ${links().join()}`);
  check(run(['--altro']).status === 1 && links().length === 3, 'comando sconosciuto: rifiutato, niente cambia');
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(c.ok ? DONE : 'COLLEGAMENTI ZIP E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
