// Finestra di Wattly (desktop/): avvio, icona, chiusure, modifiche non salvate, collegamenti, HTTPS ed errori, con il server vero e dati
// inventati. Serve il programma compilato (npm run build) e Electron, che chi lavora sui sorgenti non ha: senza, la prova si salta.
//   WATTLY_ELECTRON=<cartella di Electron per Windows x64 estratta, con electron.exe>  node tests/desktop_e2e.mjs
// Versione e SHA256 sono quelli del pacchetto (.github/workflows/release.yml). Con accanto electron.d.ts si controllano anche i tipi.
// Le finestre non si vedono: electron.exe carica prima la spia scritta qui sotto, che risponde alle domande e raccoglie gli indirizzi
// aperti fuori, poi il programma vero. In Wattly.exe, provato alla fine, la spia non può entrare: lì si guarda da fuori.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connectRunning } from '../scripts/tieni-acceso.mjs';
import { fakeBillPdf, adminSession, APP, checker, closingTimes, diskClosing, localDay, readLogs, removeData, requireServer, serverTempEnv, walSize } from './helpers.mjs';
import { hiddenDesktop } from './hidden_desktop.mjs';

const ELECTRON = process.env.WATTLY_ELECTRON && path.resolve(process.env.WATTLY_ELECTRON);
if (process.platform !== 'win32' || !ELECTRON) {
  console.log(`FINESTRA E2E: TUTTO OK (saltato: ${process.platform === 'win32' ? 'indicare in WATTLY_ELECTRON la cartella di Electron estratta' : 'solo Windows'})`);
  process.exit(0);
}
if (!fs.existsSync(path.join(ELECTRON, 'electron.exe'))) throw new Error(`WATTLY_ELECTRON: electron.exe non c'è in ${ELECTRON}`);

const t = checker();
const { check } = t;
const PORT = Number(process.env.WATTLY_DESKTOP_PORT) || 3500;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_finestra_'));
const PROGRAM = path.join(ROOT, 'programma');
/**
 * Copia a parte per chi prova Wattly.exe: `--chiudi` aspetta che quello del suo programma sia libero, e con una cartella sola le altre parti,
 * che girano insieme, aspetterebbero questo.
 */
const PACKAGE = path.join(ROOT, 'pacchetto');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** I tempi servono solo a non aspettare per sempre: il PC di GitHub è molto più lento di quello di chi sviluppa. */
const until = async (what, fn, seconds = 180) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in ${seconds} s: ${what}`);
};
const has = (list, ...words) => words.some((w) => list.includes(w)); // Windows in italiano o in inglese
/** Chi sta ascoltando su `port` in questo momento (PID, nome e riga di comando), per capire un conflitto di porta. */
function portOwner(port) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `@(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) | ForEach-Object { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$_" -ErrorAction SilentlyContinue; if ($p) { "PID $_ $($p.Name) $($p.CommandLine)" } else { "PID $_" } }`
  ], { encoding: 'utf8', windowsHide: true });
  return (r.stdout || '').trim() || 'nessun processo in ascolto';
}

// ---------------- Il programma come lo prepara l'installatore ----------------

/** Icona con una sola immagine: quella vera la fa installer/prepara_pacchetto.mjs. */
async function writeIcon(file) {
  const { createCanvas, loadImage } = requireServer('@napi-rs/canvas');
  const c = createCanvas(256, 256);
  const svg = fs.readFileSync(path.join(APP, 'web', 'public', 'favicon.svg'), 'utf8').replace('<svg ', '<svg width="256" height="256" ');
  c.getContext('2d').drawImage(await loadImage(Buffer.from(svg)), 0, 0, 256, 256);
  const png = c.toBuffer('image/png');
  const head = Buffer.alloc(22);
  [[1, 2], [1, 4], [1, 10], [32, 12]].forEach(([v, at]) => { head.writeUInt16LE(v, at); });
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  fs.writeFileSync(file, Buffer.concat([head, png]));
}
async function buildProgram() {
  fs.mkdirSync(path.join(PROGRAM, 'node'), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(PROGRAM, 'node', 'node.exe'));
  fs.cpSync(path.join(APP, 'scripts'), path.join(PROGRAM, 'scripts'), { recursive: true });
  // Collegamenti alle cartelle compilate: si tolgono da soli prima di eliminare il resto
  for (const d of ['server', 'web']) fs.symlinkSync(path.join(APP, d), path.join(PROGRAM, d), 'junction');
  await writeIcon(path.join(PROGRAM, 'wattly.ico'));
  const r = spawnSync(process.execPath, [path.join(APP, 'desktop', 'prepara.mjs'), ELECTRON, PROGRAM], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`pacchetto non preparato: ${r.stderr}`);
  fs.mkdirSync(path.join(PROGRAM, 'prova'));
  fs.writeFileSync(path.join(PROGRAM, 'prova', 'package.json'), JSON.stringify({ name: 'wattly', version: '0.0.0', main: 'spia.mjs' }));
  fs.writeFileSync(path.join(PROGRAM, 'prova', 'spia.mjs'), SPY);
  fs.mkdirSync(PACKAGE);
  for (const d of ['node', 'scripts', 'desktop', 'wattly.ico']) fs.cpSync(path.join(PROGRAM, d), path.join(PACKAGE, d), { recursive: true });
  for (const d of ['server', 'web']) fs.symlinkSync(path.join(APP, d), path.join(PACKAGE, d), 'junction');
  fs.renameSync(path.join(PROGRAM, 'electron'), path.join(PACKAGE, 'electron'));
}

/** Gira in electron.exe prima del programma: niente finestre, niente programmi esterni, e un canale con la prova. */
const SPY = `import * as e from 'electron';
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const P = { asked: [], outside: [], folders: [], files: [], every: [], tip: '', shows: 0, saved: [], tray: null, child: null, servers: 0 };
const open = new Set();
const tell = (line) => { fs.appendFileSync(process.env.PROVA_DOMANDE, line + '\\n'); };
// Finita o interrotta la prova finisce anche questo programma, pure se è ripartito da solo e nessuno lo conosce
setInterval(() => { try { process.kill(Number(process.env.PROVA_PID), 0); } catch { e.app.exit(1); } }, 1000);
const every = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...a) => { if (ms >= 60000) P.every.push(fn); return every(fn, ms, ...a); };
const spawn = cp.spawn;
// Chiusura tenuta a metà finché lo dice la prova: il server esce, ma il programma lo sa solo dopo P.letGo(). I 10 secondi che il server
// concede a una richiesta possono finire prima che su un PC lento parta un secondo programma
let held = null;
P.hold = () => { held = []; };
P.letGo = () => { const all = held ?? []; held = null; for (const f of all) f(); };
cp.spawn = (...a) => {
  const c = spawn(...a);
  const emit = c.emit;
  c.emit = (...x) => { if (x[0] === 'close' && held) { held.push(() => emit.apply(c, x)); return true; } return emit.apply(c, x); };
  P.child = c; P.servers++;
  return c;
};
syncBuiltinESMExports();
const relaunch = e.app.relaunch;
e.app.relaunch = (o) => { tell('RIPARTE'); relaunch.call(e.app, o); };
if (process.env.PROVA_FERMO) e.app.whenReady = () => new Promise(() => {});
e.dialog.showErrorBox = (title, message) => { tell('ERRORE ' + message); };
e.dialog.showMessageBox = (...a) => new Promise((resolve) => {
  const o = a.at(-1);
  const q = { ...o, signal: undefined, at: Date.now(), answer: (n) => { open.delete(q); resolve({ response: n }); } };
  open.add(q); P.asked.push(q);
  tell(o.message);
  // Risposta nello stesso istante, prima che la pagina riprenda: su un PC lento succede anche a chi clicca
  if (P.atOnce?.test(o.message)) { const n = P.atOnce.n; P.atOnce = null; q.answer(n); return; }
  o.signal.addEventListener('abort', () => { q.dropped = true; q.answer(o.cancelId); });
});
e.shell.openExternal = async (u) => { P.outside.push(u); };
e.shell.openPath = async (f) => { P.folders.push(f); return ''; };
e.shell.showItemInFolder = (f) => { P.files.push(f); };
e.BrowserWindow.prototype.show = function () { P.shows++; P.shownWith ??= P.tip; };
e.BrowserWindow.prototype.maximize = function () {};
// La pagina di attesa può durare un attimo: la segna chi c'è già, e non la si cerca da fuori quando è passata
e.app.once('browser-window-created', (_e, w) => { w.webContents.once('did-start-navigation', (d) => { P.first = decodeURIComponent(d.url); }); });
const build = e.Menu.buildFromTemplate;
e.Menu.buildFromTemplate = (items) => { const m = build.call(e.Menu, items); m.popup = () => { P.popup = items.map((i) => i.label ?? '-'); }; return m; };
for (const [k, f] of [['setContextMenu', (m) => { P.menu = m; }], ['setToolTip', (x) => { P.tip = x; }]]) {
  const real = e.Tray.prototype[k];
  e.Tray.prototype[k] = function (x) { if (process.env.PROVA_ROTTO) throw new Error('icona rotta'); P.tray = this; f(x); return real.call(this, x); };
}
e.app.on('session-created', (s) => { s.on('will-download', (_e, item) => {
  P.saved.push({ asks: item.getSavePath() === '' });
  item.setSavePath(process.env.PROVA_SCARICATO);
  item.once('done', (_e2, state) => { P.saved.at(-1).state = state; });
}); });
process.on('message', async ({ id, code }) => {
  const win = () => e.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  const page = (js) => win().webContents.executeJavaScript(js, true);
  const question = () => { const q = [...open].at(-1); return q ? { message: q.message, detail: q.detail, buttons: q.buttons, defaultId: q.defaultId } : null; };
  const answer = (n) => { [...open].at(-1).answer(n); };
  const tray = (n) => { P.menu.items.filter((i) => i.type !== 'separator')[n].click(); };
  try {
    const value = await Object.getPrototypeOf(async () => {}).constructor('e', 'P', 'win', 'page', 'question', 'answer', 'tray', code)(e, P, win, page, question, answer, tray);
    process.send({ id, value: value ?? null });
  } catch (x) { process.send({ id, error: String(x?.message ?? x) }); }
});
await import('../desktop/main.mjs');
P.window = await import('../desktop/finestra.mjs');`;

// ---------------- Un avvio ----------------

/** Una cartella %LOCALAPPDATA% finta, con gli avvii che la usano. */
function place(name, port = PORT, program = PROGRAM) {
  const LOCAL = path.join(ROOT, name);
  const DATA = path.join(LOCAL, 'Wattly', 'data');
  fs.mkdirSync(path.join(LOCAL, 'Wattly'), { recursive: true });
  const env = {
    ...process.env, LOCALAPPDATA: LOCAL, APPDATA: path.join(LOCAL, 'Roaming'), PORT: String(port), HOST: '127.0.0.1', WATTLY_NO_PRIVATE: '1', APP_DATA_DIR: path.join(LOCAL, 'altrove'),
    PROVA_SCARICATO: path.join(LOCAL, 'scaricato.bin'), PROVA_DOMANDE: path.join(LOCAL, 'domande.txt'), PROVA_PID: String(process.pid), ...serverTempEnv(LOCAL)
  };
  const base = `http://127.0.0.1:${port}`;
  const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json(), () => null);
  /** Avvia; `exe` è Electron con la spia, o Wattly.exe. */
  function start(args = [], { exe = path.join(ELECTRON, 'electron.exe'), first = [path.join(PROGRAM, 'prova')], extra = {} } = {}) {
    const proc = spawn(exe, [...first, ...args], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = '';
    for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { out += d; });
    let seq = 0;
    const waiting = new Map();
    proc.on('message', (/** @type {any} */ m) => { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(new Error(m.error)); else w?.yes(m.value); });
    const exit = new Promise((resolve) => { proc.once('exit', (code) => { for (const w of waiting.values()) w.no(new Error('programma uscito')); resolve({ code, at: Date.now() }); }); });
    /** Che cosa mostra il programma, quando non fa quello che ci si aspetta. */
    const state = async () => JSON.stringify(await app.in('return [P.tip, question(), P.window.questionOpen(), e.BrowserWindow.getAllWindows().map((x) => [x.webContents.getURL().slice(0, 80), x.webContents.isLoading()])]').catch((e) => e.message))
      + (() => { try { return `\n${fs.readFileSync(path.join(LOCAL, 'Wattly', 'finestra', 'finestra.log'), 'utf8').slice(-600)}`; } catch { return ''; } })()
      + `\nporta ${port}: ${portOwner(port)}`;
    const app = {
      proc, get out() { return out; },
      /** Con un limite, più lungo di quello che si dà il programma: altrimenti una chiusura che non finisce fermerebbe la prova. */
      get exited() { return Promise.race([exit, pause(120_000).then(async () => { throw new Error(`il programma non si è chiuso in 120 s: ${await state()}`); })]); },
      /** Esegue codice dentro il programma: `e` è Electron, `P` ciò che la spia ha raccolto. */
      in: (code) => new Promise((yes, no) => {
        if (proc.exitCode !== null) { no(new Error(`programma uscito con ${proc.exitCode}: ${out.slice(-800)}`)); return; }
        const id = ++seq;
        waiting.set(id, { yes, no });
        proc.send({ id, code }, (e) => { if (e) no(e); });
        setTimeout(() => { no(new Error(`nessuna risposta in 60 s: ${code.slice(0, 200)}`)); }, 60_000).unref();
      }),
      page: (js) => app.in(`return page(${JSON.stringify(js)})`),
      question: (...words) => until(`domanda «${words[0]}»`, async () => { const q = await app.in('return question()'); return q && has(`${q.message} ${q.detail}`, ...words) && q; }),
      answer: (n) => app.in(`answer(${n})`),
      hold: () => app.in('P.hold()'),
      /** Un attimo dopo la risposta: lasciato andare, il programma può uscire subito. */
      letGo: () => app.in('setTimeout(P.letGo, 200)'),
      loaded: () => until('pagina di Wattly', async () => {
        const r = await app.in(`const q = question(); if (q) return { q }; const w = win(); return { ok: Boolean(w?.webContents.getURL().includes(':${port}')) && !w.webContents.isLoading() && Boolean(await page("document.querySelector('#root')?.children.length > 0")) };`).catch(() => null);
        if (r?.q && has(`${r.q.message} ${r.q.detail}`, 'già usata da un altro programma', 'already used by another program')) {
          throw new Error(`porta ${port} già occupata (${portOwner(port)}): ${r.q.detail}`);
        }
        return Boolean(r?.ok);
      }).catch(async (e) => { throw new Error(`${e.message}: ${await state()}`); }),
      goto: async (where) => { await app.in(`await win().loadURL(${JSON.stringify(base + where)})`); await app.loaded(); }
    };
    return app;
  }
  return {
    LOCAL, DATA, env, base, health, start, port,
    script: (...args) => {
      const p = spawn(path.join(program, 'node', 'node.exe'), [path.join(program, 'scripts', 'windows', 'avvia_installato.mjs'), ...args], { env, stdio: 'ignore' });
      return new Promise((resolve) => { p.once('exit', (code) => { resolve({ code, at: Date.now() }); }); });
    },
    /** Quello che il programma ha detto o chiesto, anche dopo che è uscito. */
    said: () => { try { return fs.readFileSync(env.PROVA_DOMANDE, 'utf8').split('\n').slice(0, -1); } catch { return []; } },
    own: (name) => path.join(LOCAL, 'Wattly', 'finestra', name),
    /** Chiuso davvero: nessuno risponde e il database è stato chiuso in ordine. */
    /** Quale server risponde. Un PC lento può superare il limite di una richiesta sola. */
    instance: () => until('server che risponde', async () => (await health())?.instance),
    off: async () => !(await health()) && !fs.existsSync(path.join(DATA, 'wattly.db-wal'))
  };
}
/**
 * Termina quello che la prova ha lasciato acceso, anche un Wattly ripartito da solo: sono suoi i programmi che hanno nel comando la sua
 * cartella, che ha un nome a caso. Electron la passa anche ai suoi processi.
 */
const endAll = () => {
  spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ? { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:MIA) } | % { Stop-Process -Force -Id $_.ProcessId -ErrorAction SilentlyContinue }'], { env: { ...process.env, MIA: path.basename(ROOT) }, stdio: 'ignore', windowsHide: true });
};
async function cleanUp() {
  endAll();
  for (const p of [PROGRAM, PACKAGE]) for (const d of ['server', 'web']) try { fs.unlinkSync(path.join(p, d)); } catch { /* non creato */ }
  await removeData(ROOT);
}
for (const s of ['SIGINT', 'SIGBREAK', 'SIGTERM', 'SIGHUP']) process.once(s, () => { void cleanUp().finally(() => { process.exit(1); }); });
/** Scheda di un cliente con una modifica non salvata. */
async function dirty(app, id) {
  await app.goto(`/clienti/${id}`);
  await write(app);
}
/** Modifica non salvata nella scheda cliente già aperta. */
async function write(app) {
  await until('campo cellulare', () => app.page("[...document.querySelectorAll('label')].some((l) => /^(Cellulare|Mobile)/.test(l.textContent.trim()))"), 60).catch(async (e) => { throw new Error(`${e.message}: ${await app.page('location.href + document.body.innerText.slice(0, 600)')}`); });
  await app.page(`(() => { const l = [...document.querySelectorAll('label')].find((x) => /^(Cellulare|Mobile)/.test(x.textContent.trim())); const i = l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '3337654321'); i.dispatchEvent(new Event('input', { bubbles: true })); window.campo = i; window.stessa = true; })()`);
  await pause(300);
}
/** Pagina occupata per `ms`, senza fine se non indicato. */
const busy = async (app, ms = Infinity) => { await app.page(`setTimeout(() => { for (const end = Date.now() + ${ms}; Date.now() < end;); }, 50); 1`); await pause(300); };
const reload = (app) => app.in('const i = e.Menu.getApplicationMenu().items[0].submenu.items[2]; i.click(i, win())');
/** Chiusura chiesta come fa l'installatore, senza aspettare che finisca. */
const askClose = async (w) => { const s = await connectRunning(w.DATA); s.on('error', () => undefined); await new Promise((r) => { s.write('chiudi\n', r); }); await pause(500); return s; };
/** Richiesta lasciata a metà: il server la aspetta 10 secondi prima di chiudersi. */
const halfRequest = async (port) => {
  const s = net.connect(port, '127.0.0.1');
  s.on('error', () => undefined);
  s.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n');
  await pause(300);
  return s;
};
const newClient = async (w) => {
  const A = await adminSession(w.base, 'Finestra/1.0');
  const { body } = await A.call('POST', '/api/clients', { clientType: 'PRIVATE', nome: 'Ada', cognome: 'Collaudo', cellulare: '3331234567' });
  return { A, id: body.client?.id ?? body.id };
};
const written = (app) => app.page("window.stessa === true && window.campo?.value === '3337654321'").catch(() => false);
/** Entra dalla pagina. La password è quella di `adminSession`. */
const enter = (app) => app.page("fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'AdminProva2027' }) }).then((r) => r.status)");
const seconds = (from, to) => `${((to - from) / 1000).toFixed(1)} s`;

/** Fine della sessione di Windows, con i messaggi veri mandati alla finestra che li ascolta. */
const endSession = (hwnd) => new Promise((resolve) => {
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.once('close', () => { resolve(out); });
  p.stdin.end(`$u = Add-Type -Name U -Namespace P -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);'
$r = [IntPtr]::Zero
[void]$u::SendMessageTimeout([IntPtr]${hwnd}, 0x11, [IntPtr]0, [IntPtr]0, 0, 8000, [ref]$r)
$c = [Diagnostics.Stopwatch]::StartNew()
[void]$u::SendMessageTimeout([IntPtr]${hwnd}, 0x16, [IntPtr]1, [IntPtr]0, 0, 8000, [ref]$r)
"$($c.ElapsedMilliseconds)"
`);
});

// ---------------- Prove ----------------

/** Avvio, pagine, collegamenti, permessi, chiusure. */
async function everyDay() {
  const w = place('utente');
  const t0 = Date.now();
  let app = w.start();
  await app.loaded();
  const begin = await app.in('return [P.shownWith, P.first]');
  check(begin.every((x) => has(x ?? '', 'si sta avviando', 'is starting')), 'primo avvio: la finestra c\'è prima che il server risponda', JSON.stringify(begin.map((x) => x?.slice(-200))));
  check(fs.existsSync(path.join(w.DATA, 'wattly.db')) && !fs.existsSync(path.join(w.LOCAL, 'altrove')) && await app.in("return e.app.getPath('userData')") === path.join(w.LOCAL, 'Wattly', 'finestra') && !fs.readdirSync(w.DATA).some((f) => /cache|local|network/i.test(f)),
    `primo avvio: pagina aperta (${seconds(t0, Date.now())}), dati e file della finestra in cartelle diverse`);
  check(await app.in('return win().webContents.navigationHistory.length()') === 1, '«Indietro» non torna alla pagina di attesa');
  const { A, id } = await newClient(w);
  await enter(app);

  // Sicurezza
  const prefs = await app.in('const p = win().webContents.getLastWebPreferences(); return [p.contextIsolation, p.sandbox, p.nodeIntegration, p.webSecurity, p.webviewTag, p.preload ?? null]');
  check(JSON.stringify(prefs) === '[true,true,false,true,false,null]' && await app.page("typeof require + typeof process + typeof module + /Electron/.test(Object.keys(window).join())") === 'undefinedundefinedundefinedfalse', 'la pagina è isolata e non vede niente del programma', JSON.stringify(prefs));
  const perms = await app.page(`Promise.all([Notification.requestPermission(), new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('data'), () => r('negata'))),
    navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'dato', () => 'negato'), ...['clipboard-write', 'clipboard-read'].map((name) => navigator.permissions.query({ name }).then((p) => p.state))])`);
  check(JSON.stringify(perms) === '["denied","negata","negato","granted","denied"]', 'permessi: solo la copia negli appunti', JSON.stringify(perms));

  // Collegamenti
  const click = (href, blank) => app.page(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(href)}; ${blank ? "a.target = '_blank'; a.rel = 'noreferrer';" : ''} document.body.append(a); a.click(); a.remove(); })()`);
  const outside = ['https://www.example.com/nuova', 'https://wa.me/393331234567?text=Ciao%20Ada', 'mailto:ada@example.com?subject=Prova', 'http://www.example.com/stessa', 'tel:3331234567', 'mailto:ada@example.com'];
  for (const [i, href] of outside.entries()) { await click(href, i < 3); await pause(150); }
  for (const bad of ['file:///C:/Windows/win.ini', 'ms-settings:about', 'javascript:document.title="NO"']) for (const blank of [true, false]) { await click(bad, blank); await pause(100); }
  await pause(500);
  const went = await app.in('return [P.outside, e.BrowserWindow.getAllWindows().length, win().webContents.getURL()]');
  check(JSON.stringify(went[0]) === JSON.stringify(outside) && went[1] === 1 && went[2].startsWith(w.base), 'indirizzi esterni fuori da Wattly, di quattro tipi soltanto; la finestra resta dov\'è', JSON.stringify(went));

  // Un PDF preparato dalla pagina e uno del server: in una finestra di Wattly, con le stesse regole
  await app.goto('/clienti');
  const pdf = (await fakeBillPdf()).toString('base64');
  await app.page(`(() => { const bytes = Uint8Array.from(atob(${JSON.stringify(pdf)}), (c) => c.charCodeAt(0)); window.open(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), '_blank', 'noopener'); })()`).catch((e) => { check(false, 'apertura del PDF', e.message); });
  const viewer = await until('lettore di PDF', () => app.in(`const c = e.BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('blob:')); if (!c) return null;
    const p = c.webContents.getLastWebPreferences(); return c.webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith('blob:')).length === 2 && [p.contextIsolation, p.sandbox, p.nodeIntegration, c.isMenuBarVisible()]`), 60).catch(() => null);
  check(JSON.stringify(viewer) === '[true,true,false,false]', 'un PDF interno si apre in una finestra di Wattly, isolata come l\'altra', JSON.stringify(viewer));
  await app.in("e.BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('blob:'))?.close()");
  await until('finestra del PDF chiusa', () => app.in('return e.BrowserWindow.getAllWindows().length === 1'));
  await app.page(`(() => { const f = document.createElement('iframe'); f.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(${JSON.stringify(pdf)}), (c) => c.charCodeAt(0))], { type: 'application/pdf' })); document.body.append(f); })()`);
  check(await until('anteprima', () => app.in("return win().webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith('blob:')).length === 2"), 60).catch(() => false), 'l\'anteprima di un PDF dentro la pagina mostra il documento');

  // File da salvare: la pagina toglie l'indirizzo dopo un secondo, la scelta della cartella dura di più
  await app.page("(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['prova di file'])); a.download = 'prova.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); })()");
  const saved = await until('file salvato', () => app.in('return P.saved.at(-1)?.state && P.saved.at(-1)'), 60);
  check(saved.asks && saved.state === 'completed' && fs.readFileSync(w.env.PROVA_SCARICATO, 'utf8') === 'prova di file', 'un file da scaricare chiede dove salvarlo', JSON.stringify(saved));

  // Tasto destro, zoom, tasti
  await app.page("(() => { const i = document.createElement('input'); i.id = 'mio'; i.value = 'abc'; i.style = 'position:fixed;top:0;left:0;z-index:999;width:200px;height:40px'; document.body.append(i); i.focus(); i.select(); })()");
  await app.in("win().webContents.emit('context-menu', {}, { isEditable: true, selectionText: 'abc', editFlags: { canCut: true, canCopy: true, canPaste: true } })");
  const popup = await app.in('return P.popup');
  check(popup?.length === 4 && has(popup.join(), 'Taglia,Copia,Incolla,Seleziona tutto', 'Cut,Copy,Paste,Select all'), 'tasto destro: taglia, copia, incolla, seleziona tutto', JSON.stringify(popup));
  const zoom = await app.in(`const m = e.Menu.getApplicationMenu().items[1].submenu.items; const p = win().webContents; const z = [];
    for (const i of [m[0], m[0], m[2], m[4]]) { i.click(i, win()); z.push(p.getZoomLevel()); } p.emit('zoom-changed', {}, 'in'); z.push(p.getZoomLevel()); p.setZoomLevel(0); return z`);
  check(JSON.stringify(zoom) === '[0.5,1,0.5,0,0.5]', 'zoom con i tasti e con la rotella', JSON.stringify(zoom));

  // Secondo avvio: porta in primo piano la finestra che c'è, tranne quello automatico di Windows
  const shows = () => app.in('return P.shows');
  let before = await shows();
  const second = await w.start(['--solo-icona']).exited;
  check(second.code === 0 && await shows() === before, 'secondo avvio automatico: esce e non apre niente');
  await w.start().exited;
  check(await until('finestra in primo piano', async () => await shows() > before, 10).catch(() => false), 'secondo avvio: la finestra che c\'è torna in primo piano');

  // Menu dell'icona e riavvio
  const labels = await app.in('return P.menu.items.map((i) => i.label + i.enabled)');
  check(has(labels.join(), 'Apritrue,Riavviatrue,true,Escitrue', 'Opentrue,Restarttrue,true,Exittrue') && await app.in('return P.tip') === 'Wattly', 'menu dell\'icona', JSON.stringify(labels));
  await dirty(app, id);
  const old = await w.instance();
  await app.in('tray(1)');
  let q = await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(1);
  await pause(800);
  check((await w.health())?.instance === old, 'riavvio dall\'icona: con Annulla non succede niente', JSON.stringify(q.buttons));
  // Un lavoro da non interrompere: avvisi email verso un server di posta che saluta e poi tace
  const calls = [];
  const post = net.createServer((x) => { calls.push(x); x.on('error', () => undefined); x.write('220 posta di prova\r\n'); });
  await new Promise((ok) => { post.listen(0, '127.0.0.1', ok); });
  const me = (await A.call('GET', '/api/users')).body.users.find((u) => u.username === 'admin');
  const setup = [await A.call('PATCH', `/api/users/${me.id}`, { email: 'admin@example.com' }),
    await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SCADENZA', nome: 'PROVA', docScadenza: localDay(10) }),
    await A.call('PUT', '/api/reminders', { enabled: false, hour: 8, host: '127.0.0.1', port: post.address().port, security: 'none', user: '', from: 'avvisi@example.com', appUrl: '' })];
  check(setup.every((r) => r.status < 300), 'avvisi email pronti', JSON.stringify(setup.map((r) => [r.status, r.body?.error])));
  const sending = A.call('POST', '/api/reminders/run');
  await until('avvisi in partenza', () => calls.length > 0, 10);
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  q = await app.question('avvisi email', 'email notices');
  check((await w.health())?.instance === old, 'riavvio dall\'icona mentre partono gli avvisi: rifiutato con lo stesso motivo della pagina', q.detail);
  await app.answer(0);
  for (const x of calls) x.destroy();
  post.close();
  await sending;
  let from = Date.now();
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  await until('server nuovo', async () => { const h = await w.health(); return h && h.instance !== old; });
  check(await written(app), `riavvio dall'icona: server nuovo in ${seconds(from, Date.now())}, la pagina resta com'è con il testo non salvato`);

  // La pagina che si ricarica da sola (riavvio, ripristino)
  await app.page('setTimeout(() => location.reload(), 0); 1');
  q = await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(1);
  await pause(500);
  check(has(q.detail, 'ricarica', 'reloads') && q.defaultId === 1 && await written(app), 'ricarica con modifiche non salvate: domanda, e «Resta» tiene il testo', JSON.stringify(q));
  // Confermata nello stesso istante in cui compare la domanda
  await app.in('P.atOnce = Object.assign(/^(Modifiche non salvate|Unsaved changes)/, { n: 0 })');
  await app.page('setTimeout(() => location.reload(), 0); 1');
  check(await until('pagina ricaricata', () => app.page('window.stessa === undefined && document.querySelector("#root")?.children.length > 0').catch(() => false), 60).catch(() => false), 'ricarica confermata: la pagina si ricarica');

  // La X
  await dirty(app, id);
  await app.in('win().setBounds({ x: 40, y: 50, width: 900, height: 640 }); win().close()');
  q = await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(1);
  await pause(300);
  check(has(q.detail, 'chiudi', 'close') && await written(app), 'X con modifiche non salvate: domanda, e «Resta» tiene finestra e testo');
  await app.in('win().close()');
  await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(0);
  q = await app.question('Wattly resta acceso', 'Wattly is still running');
  await app.answer(0);
  check(await app.in('return !win()') && Boolean(await w.health()), 'prima X: la finestra si chiude, un avviso dice che Wattly resta acceso, e lo è', q.detail);
  before = await app.in('return P.asked.length');
  await app.in("P.tray.emit('click')");
  await app.loaded();
  const inside = await until('menu di Wattly', () => app.page("!!document.querySelector('.app-sidebar')").catch(() => false), 60).catch(() => false);
  const bounds = JSON.stringify(await app.in('return win().getBounds()'));
  check(bounds === '{"x":40,"y":50,"width":900,"height":640}' && inside, 'un clic sull\'icona riapre la finestra dov\'era, senza rientrare', `${bounds} ${inside}`);
  await app.in('win().close()');
  await pause(700);
  check(await app.in('return P.asked.length') === before && Boolean(await w.health()), 'seconda X: nessun avviso');

  // Pagina che non risponde, con modifiche non salvate
  await app.in('tray(0)');
  await app.loaded();
  await dirty(app, id);
  await busy(app);

  // Esci
  await app.in('tray(2)');
  q = await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(1);
  await pause(300);
  check(has(q.detail, 'colleghi', 'colleagues') && q.defaultId === 1 && Boolean(await w.health()), 'Esci: avvisa dei colleghi, e con Annulla resta acceso');
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  from = Date.now();
  await app.answer(0);
  let end = await app.exited;
  check(end.code === 0 && await w.off(), `Esci con la pagina bloccata: tutto chiuso in ordine in ${seconds(from, end.at)}`, String(end.code));

  // Riaperto mentre si chiude, con una richiesta a metà che lo tiene occupato: riparte da solo
  app = w.start();
  await app.loaded();
  const slow = await halfRequest(PORT);
  const first = await w.instance();
  await app.hold();
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(0);
  await until('chiusura in corso', async () => !(await w.health()));
  check(has(await app.in('return P.tip'), 'si sta chiudendo', 'is closing') && app.proc.exitCode === null, 'chiusura con una richiesta a metà: l\'icona dice che si sta chiudendo');
  await w.start().exited;
  slow.destroy();
  await app.letGo();
  await app.exited;
  const next = await until('ripartito', w.health).catch(() => null);
  check(next && next.instance !== first, 'riaperto mentre si chiudeva: riparte appena ha finito');
  await w.script('--chiudi');
  await until('chiuso', w.off);

  // Senza finestra, poi Esci con modifiche non salvate
  fs.writeFileSync(path.join(w.LOCAL, 'Wattly', 'finestra', 'finestra.json'), JSON.stringify({ bounds: { x: 90000, y: -70000, width: 9000, height: 9000 }, explained: true }));
  app = w.start(['--solo-icona']);
  await until('server acceso', w.health);
  await pause(500);
  check(await app.in('return !win() && P.shows === 0 && P.asked.length === 0'), 'avvio con Windows: solo l\'icona');
  await app.in('tray(0)');
  const [b, areas] = await app.in('return [win().getBounds(), e.screen.getAllDisplays().map((d) => d.workArea)]');
  check(areas.some((a) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.width <= a.x + a.width + 1 && b.y + b.height <= a.y + a.height + 1), 'posizione su uno schermo che non c\'è più: la finestra torna in vista', JSON.stringify([b, areas]));
  await enter(app);
  await dirty(app, id);
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(0);
  await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(1);
  await pause(500);
  check(await written(app) && Boolean(await w.health()), 'Esci con modifiche non salvate: con «Resta» non si chiude niente');

  // Installatore: la domanda c'è, e la chiusura riprende dopo la risposta
  const closing = w.script('--chiudi');
  await app.question('Modifiche non salvate', 'Unsaved changes');
  from = Date.now();
  await app.answer(0);
  end = await app.exited;
  const command = await closing;
  check(end.code === 0 && command.code === 0 && command.at - end.at < 20_000 && await w.off(), `chiusura chiesta dall'installatore: esce tutto il programma in ${seconds(from, end.at)}, non solo il server`, JSON.stringify([end.code, command.code]));

  // Server caduto e programma terminato di colpo
  app = w.start();
  await app.loaded();
  await enter(app);
  await dirty(app, id);
  const serverPid = () => Number(spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-NetTCPConnection -LocalPort ${PORT} -State Listen).OwningProcess`], { encoding: 'utf8' }).stdout.trim());
  process.kill(serverPid());
  q = await app.question('Wattly si è fermato', 'Wattly stopped');
  await app.answer(1);
  await app.question('Wattly si è fermato', 'Wattly stopped');
  check((await app.in('return P.folders')).at(-1) === path.join(w.DATA, 'logs'), 'server caduto: lo si dice, e un pulsante apre i registri', q.detail);
  await app.answer(0);
  await until('server riacceso', w.health);
  check(await written(app), 'server caduto: con «Riprova» riparte e il testo non salvato è ancora lì');
  const pid = serverPid();
  from = Date.now();
  app.proc.kill('SIGKILL');
  await app.exited;
  const gone = () => { try { process.kill(pid, 0); return false; } catch { return true; } };
  check(await until('server uscito', gone, 10).catch(() => false), `programma terminato di colpo: il server non resta acceso (${seconds(from, Date.now())})`);

  // Fine della sessione: testo non salvato, pagina bloccata e una richiesta lasciata a metà, che da sola farebbe aspettare 10 secondi
  app = w.start();
  await app.loaded();
  await enter(app);
  await dirty(app, id);
  await busy(app);
  const half = await halfRequest(PORT);
  const hwnd = await app.in('return e.BaseWindow.getAllWindows().find((x) => !x.webContents).getNativeWindowHandle().readUInt32LE(0)');
  const asked = w.said().length;
  const seen = readLogs(w.DATA).length;
  const wal = walSize(w.DATA);
  const ms = Number((await endSession(hwnd)).trim());
  end = await app.exited;
  half.destroy();
  // Se tarda si guarda dove è andato il tempo: nei passi del server, o fuori (il messaggio, la finestra che aspetta la sua uscita)
  const lines = readLogs(w.DATA).slice(seen);
  const times = closingTimes(lines);
  const where = times ? `${times.steps}, fuori dal server ${ms - (times.to - times.from)}` : `il server non si è chiuso in ordine, registro: ${lines.trim() || 'vuoto'}`;
  // Oltre i 5 secondi di Windows, o se il server viene chiuso prima di finire (la finestra lo aspetta 4,5 s), si misura subito lo stesso lavoro sullo
  // stesso disco. È lento il disco solo se tolta quella parte si torna nei limiti: 5 s in tutto, o 2,5 s per le richieste di un server non finito,
  // che lascia il WAL. Altrimenti è un difetto
  const late = ms >= 5000 || (!times && lines.includes('Chiusura in corso'));
  const disk = late ? diskClosing(ROOT, wal) : 0;
  const slowDisk = disk > 1000 && ms - Math.min(disk, times?.database ?? disk) < (times ? 5000 : 2500);
  const compared = late ? `; lo stesso lavoro sul disco, senza il server: ${disk}, WAL di ${wal} byte: ${slowDisk ? 'DISCO LENTO' : 'DIFETTO'}` : '';
  const closed = slowDisk && !times ? !(await w.health()) : await w.off();
  check(end.code === 0 && ms > 0 && (ms < 5000 || slowDisk) && w.said().length === asked && closed, `fine della sessione di Windows: nessuna domanda, in ${ms} ms (${where}${compared})`, JSON.stringify([end.code, w.said().length - asked]));
}

/** Perché non parte. */
async function problems() {
  const w = place('errori', PORT + 1);
  const other = net.createServer(() => undefined);
  await new Promise((r) => { other.listen(w.port, '127.0.0.1', () => { r(undefined); }); });
  let app = w.start(['--solo-icona']);
  let q = await app.question(`${w.port}`);
  check(has(q.message, 'non è partito', 'did not start') && has(q.detail, 'già usata da un altro programma', 'already used by another program') && q.buttons.length === 3 && !fs.existsSync(w.DATA) && await app.in('return P.shows > 0'), 'porta occupata: lo dice in una finestra, anche partendo con Windows, e non crea i dati', JSON.stringify(q));
  await app.answer(1);
  await app.question(`${w.port}`);
  check((await app.in('return P.folders')).at(-1) === path.join(w.LOCAL, 'Wattly', 'finestra'), 'senza dati il pulsante dei registri apre la cartella della finestra');
  await new Promise((r) => { other.close(r); });
  await app.answer(0);
  await app.loaded();
  check(true, 'liberata la porta, «Riprova» lo accende');
  const codes = [(await w.script('--chiudi')).code, (await app.exited).code];
  check(codes.join() === '0,0', 'chiusura dall\'installatore senza modifiche in sospeso: nessuna domanda', JSON.stringify(codes));

  // Acceso in un altro modo sugli stessi dati
  const black = w.script('--senza-browser');
  await until('server della finestra nera', w.health);
  app = w.start();
  q = await app.question('avviato in un altro modo', 'started in another way');
  await w.script('--chiudi');
  await black;
  await app.answer(0);
  await app.loaded();
  check(true, 'già acceso con la versione di prima: lo dice, e chiuso quello parte', q.detail);
  await w.script('--chiudi');
  await app.exited;

  const DB = path.join(w.DATA, 'wattly.db');
  const inDb = (sql) => { const db = new DatabaseSync(DB); try { db.exec(sql); } finally { db.close(); } };
  inDb("INSERT INTO db_version VALUES (999, 'Futura', 'x')");
  app = w.start();
  q = await app.question('999');
  check(has(q.message, 'non è partito', 'did not start') && q.detail.includes('database è alla versione 999'), 'dati di una versione più nuova: il motivo del server', q.detail);
  // Mentre mostra l'errore l'installatore lo chiude lo stesso
  const closed = await w.script('--chiudi');
  check(closed.code === 0 && (await app.exited).code === 0, 'errore a video: l\'installatore chiude lo stesso il programma');
  inDb('DELETE FROM db_version WHERE version = 999');

  fs.renameSync(w.DATA, `${w.DATA}_ripristino_pronto`);
  app = w.start();
  q = await app.question('ripristina_backup.ps1');
  check(!fs.existsSync(w.DATA), 'ripristino interrotto: lo dice e non crea una cartella vuota', q.detail);
  fs.renameSync(`${w.DATA}_ripristino_pronto`, w.DATA);
  await app.answer(0);
  await app.loaded();
  await w.script('--chiudi');
  await app.exited;

  // Un server che non parte affatto
  fs.renameSync(DB, `${DB}.prima`);
  fs.mkdirSync(DB);
  app = w.start();
  q = await app.question('registri', 'logs');
  check(has(q.message, 'non è partito', 'did not start') && has(await app.in('return P.tip') + await app.page("document.querySelector('h1').textContent"), 'Wattly è fermoWattly è fermo', 'Wattly is stoppedWattly is stopped'), 'server che non parte: rimanda ai registri, e icona e pagina dicono che è fermo', q.detail);
  await app.answer(1);
  await app.question('registri', 'logs');
  const [shown] = await app.in('return P.files');
  const why = shown ? fs.readFileSync(shown, 'utf8') : '';
  check(shown === w.own('avvio.log') && /SQLITE|database/i.test(why), 'il pulsante mostra il registro dove è scritto il motivo', `${shown} ${why.slice(0, 200)}`);
  await app.answer(0);
  await until('altro tentativo', async () => await app.in('return P.asked.length') > 2);
  await app.question('registri', 'logs');
  check(fs.existsSync(w.own('avvio.prima.log')) && fs.readFileSync(w.own('avvio.prima.log'), 'utf8') === why, '«Riprova» non cancella il motivo di prima');
  await app.answer(2);
  check((await app.exited).code === 0, 'errore a video: Esci chiude tutto');
}

/** HOST=localhost: il server ascolta 127.0.0.1 o ::1, secondo il PC, e la finestra deve andare lì. */
async function localhost() {
  const w = place('localhost', PORT + 10);
  const app = w.start([], { extra: { HOST: 'localhost' } });
  await app.loaded();
  const { hostname } = new URL(await app.in('return win().webContents.getURL()'));
  check(['127.0.0.1', '[::1]'].includes(hostname) && await app.page("fetch('/api/health').then((r) => r.ok)") === true, `HOST=localhost: la finestra apre Wattly dove il server ascolta (${hostname})`);
  await w.script('--chiudi');
  check((await app.exited).code === 0, 'HOST=localhost: si chiude in ordine');
}

/** HTTPS con il certificato dello script: solo quello, solo su questo indirizzo. */
async function certificate() {
  const w = place('https', PORT + 2);
  const make = (local) => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(PROGRAM, 'scripts', 'windows', 'crea_certificato_https.ps1')], { env: { ...process.env, LOCALAPPDATA: local }, encoding: 'utf8' });
    const dir = path.join(local, 'Wattly', 'data', 'https');
    if (!fs.existsSync(path.join(dir, 'certificato.pfx'))) throw new Error(`certificato non creato: ${r.stderr}`);
    return { pfx: fs.readFileSync(path.join(dir, 'certificato.pfx')), passphrase: fs.readFileSync(path.join(dir, 'password.txt'), 'utf8') };
  };
  // Prima in HTTP, poi il certificato e un riavvio: la finestra deve seguire il server
  let app = w.start();
  await app.loaded();
  const right = make(w.LOCAL);
  const wrong = make(path.join(ROOT, 'altro'));
  // Con del testo non salvato e la pagina occupata: Chromium la cambierebbe dopo un secondo senza chiedere
  await app.page("window.addEventListener('beforeunload', (e) => { e.preventDefault(); }); 1");
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await busy(app, 5000);
  await app.answer(0);
  check(Boolean(await app.question('Modifiche non salvate', 'Unsaved changes').catch(() => null)), 'HTTPS: prima di cambiare indirizzo chiede delle modifiche non salvate, anche a una pagina occupata');
  await app.answer(0).catch(() => undefined);
  const secure = `https://127.0.0.1:${w.port}`;
  check(await until('pagina in https', () => app.in(`return win().webContents.getURL().startsWith('${secure}') && page("document.querySelector('#root')?.children.length > 0")`).catch(() => false), 60).catch(() => false), 'HTTPS: dopo il riavvio la finestra passa a https e accetta il certificato di Wattly', await app.in('return win().webContents.getURL()'));
  check(await app.page("fetch('/api/health').then((r) => r.ok)") === true, 'HTTPS: anche le richieste della pagina');

  // Lo stesso certificato su un altro indirizzo, e un altro certificato sull'indirizzo di Wattly
  const fake = (how, port) => new Promise((r) => { const s = https.createServer(how, (_q, a) => { a.setHeader('Content-Type', 'text/html'); a.end('<title>FALSO</title>'); }); s.listen(port, '127.0.0.1', () => { r(s); }); });
  const elsewhere = await fake(right, PORT + 3);
  const other = await app.in(`const x = new e.BrowserWindow({ show: false }); const r = await x.loadURL('https://127.0.0.1:${PORT + 3}').then(() => 'aperta', (y) => y.code); globalThis.altra = x; return r`);
  await app.question('certificato', 'certificate');
  await app.in('altra.destroy()');
  await app.answer(0);
  check(String(other).startsWith('ERR_'), 'HTTPS: lo stesso certificato su un altro indirizzo è rifiutato', other);
  elsewhere.close();
  await app.in('const p = process.getBuiltinModule("node:child_process"); p.execSync(`powershell -NoProfile -Command "Stop-Process -Force -Id (Get-NetTCPConnection -LocalPort ${process.env.PORT} -State Listen).OwningProcess"`)');
  await app.question('Wattly si è fermato', 'Wattly stopped');
  const impostor = await fake(wrong, w.port);
  // Da spento la finestra non chiede niente a quella porta (prova `troubles`): qui crede che il server sia tornato
  await app.in("P.window.serverIs('on'); win().webContents.reload()");
  const q = await app.question('certificato', 'certificate');
  check(!(await app.in('return win().webContents.getTitle()')).includes('FALSO'), 'HTTPS: un altro certificato sull\'indirizzo di Wattly è rifiutato, e lo si dice', q.detail);
  impostor.close();
  impostor.closeAllConnections();
  app.proc.kill('SIGKILL');
  await app.exited;
}

/** Chiusure che si incrociano, pagine occupate, riavvii doppi. */
async function closings() {
  const w = place('chiusure', PORT + 7);
  // Appena avviato: chi installa deve trovarlo prima ancora che Electron sia pronto
  let app = w.start([], { extra: { PROVA_FERMO: '1' } });
  const early = await until('canale', () => connectRunning(w.DATA), 60).catch(() => null);
  early?.destroy();
  await w.script('--chiudi');
  check(Boolean(early) && Boolean(await app.exited) && !fs.existsSync(w.DATA), 'installatore nel primo istante dell\'avvio: lo trova e lo chiude');

  // Esci prima di ogni X non consuma l'avviso della prima X
  app = w.start();
  await app.loaded();
  const { A, id } = await newClient(w);
  await enter(app);
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(0);
  await app.exited;
  app = w.start();
  await app.loaded();
  await app.in('win().close()');
  const first = await app.question('Wattly resta acceso', 'Wattly is still running').catch(() => null);
  check(first !== null, 'Esci prima della prima X: l\'avviso arriva lo stesso');
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(1);
  await app.in('tray(0)');
  await app.loaded();
  await app.in('win().close()');
  check(await app.question('Wattly resta acceso', 'Wattly is still running').then(() => true, () => false), 'avviso sparito senza risposta: si ripete');
  await app.answer(0);

  // Riavvio confermato dall'icona mentre la pagina ne ha già fatto partire uno
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  const old = await w.instance();
  const servers = await app.in('return P.servers');
  await A.call('POST', '/api/system/restart');
  // Tutto dentro il programma: su un PC lento, chiedendo da fuori, il primo riavvio finiva prima della risposta e il secondo era giusto farlo
  const tip = await app.in(`while (P.servers <= ${servers}) await new Promise((r) => { setTimeout(r, 5); }); const tip = P.tip; answer(0); return tip`);
  // Anche fermo per sempre, se il server nuovo è stato spento prima che rispondesse
  await until('riavviato', async () => has(await app.in('return P.tip'), 'fermo', 'stopped') || (await w.health())?.instance);
  await pause(1500);
  const started = await app.in('return P.servers') - servers;
  const now = (await w.health())?.instance;
  check(started === 1 && now && now !== old, 'due riavvii insieme: il server riparte una volta sola e resta acceso', `${started} ${now}`);
  check(has(tip, 'si sta riavviando', 'is restarting'), 'riavvio: lo dice anche l\'icona', tip);

  // Pagina occupata per qualche secondo, con modifiche non salvate
  await app.in('tray(0)');
  await app.loaded();
  await enter(app);
  await dirty(app, id);
  await busy(app, 3500);
  await reload(app);
  let q = await until('domanda', () => app.in('return question()'), 60).catch(() => null);
  check(has(q?.detail ?? '', 'si ricarica', 'reloads') && await written(app), 'F5 con la pagina occupata: aspetta, poi chiede delle modifiche', JSON.stringify(q));
  if (q) await app.answer(1); else await dirty(app, id);
  await busy(app, 3500);
  await app.in('win().close()');
  q = await until('domanda', () => app.in('return question()'), 60).catch(() => null);
  check(has(q?.detail ?? '', 'Se chiudi', 'If you close') && await written(app), 'X con la pagina occupata: aspetta, poi chiede delle modifiche', JSON.stringify(q));
  await app.answer(1);

  // Pagina che non risponde più
  await busy(app);
  await app.in('win().close()');
  q = await app.question('non risponde', 'not responding');
  await app.answer(1);
  await pause(300);
  check(await app.in('return Boolean(win())'), 'X con la pagina bloccata: lo dice, e con «Aspetta» la finestra resta', JSON.stringify(q));
  await reload(app);
  await app.question('non risponde', 'not responding');
  await app.answer(0);
  await app.loaded();
  check(await until('scheda', () => app.page(`location.pathname === '/clienti/${id}'`), 60).catch(() => false), 'F5 con la pagina bloccata: «Ricarica lo stesso» la riapre dov\'era');
  await busy(app);
  await app.in('win().close()');
  await app.question('non risponde', 'not responding');
  await app.answer(0);
  check(await until('finestra chiusa', () => app.in('return !win()'), 60).catch(() => false) && Boolean(await w.health()), 'X con la pagina bloccata: «Chiudi lo stesso» chiude solo la finestra');

  // L'installatore arriva con la domanda «ricarica» aperta
  await app.in('tray(0)');
  await app.loaded();
  await dirty(app, id);
  await reload(app);
  await app.question('si ricarica', 'reloads');
  const pending = w.script('--chiudi');
  q = await app.question('Se chiudi', 'If you close').catch(() => null);
  check(q !== null, 'installatore con la domanda «ricarica» aperta: la sostituisce quella di chiusura');
  await app.answer(1);
  await pause(500);
  await reload(app);
  q = await app.question('Modifiche non salvate', 'Unsaved changes');
  check(await written(app) && has(q.detail, 'si ricarica', 'reloads'), 'rimasti sulla pagina, le domande dopo sono quelle giuste', q.detail);
  await app.answer(0);
  await app.loaded();

  // Riaperto mentre lo chiude l'installatore, con una richiesta a metà che lo tiene occupato
  let slow = await halfRequest(w.port);
  await app.hold();
  let asked = await askClose(w);
  await until('chiusura in corso', async () => !(await w.health()));
  const closing = await app.in('return P.tip');
  await w.start().exited;
  await app.in("P.tray.emit('click')");
  slow.destroy();
  await app.letGo();
  let end = await app.exited;
  asked.destroy();
  check(end.code === 0 && (await pending).code === 0 && !w.said().includes('RIPARTE'), 'riaperto mentre lo chiude l\'installatore: non riparte');
  check(has(closing, 'un minuto', 'a minute'), 'chiusura: l\'icona dice che può volerci un minuto', closing);

  // Un clic sull'icona dopo Esci non è una riapertura; e se l'installatore arriva dopo una riapertura vera, vince lui
  for (const reopened of [false, true]) {
    app = w.start();
    await app.loaded();
    slow = await halfRequest(w.port);
    await app.hold();
    await app.in('tray(2)');
    await app.question('Uscire da Wattly', 'Exit Wattly');
    await app.answer(0);
    await until('chiusura in corso', async () => !(await w.health()));
    if (reopened) { await w.start().exited; asked = await askClose(w); } else await app.in("P.tray.emit('click')");
    slow.destroy();
    await app.letGo();
    end = await app.exited;
    check(end.code === 0 && !w.said().includes('RIPARTE'), reopened ? 'Esci, riaperto, poi l\'installatore: non riparte' : 'Esci, poi un clic sull\'icona: non riparte');
  }
  asked.destroy();

  // La pagina cade con una domanda aperta, e si riapre da sola: la risposta vale ancora
  app = w.start();
  await app.loaded();
  await enter(app);
  const fall = async () => {
    await app.in('win().webContents.forcefullyCrashRenderer()');
    await until('pagina riaperta', () => app.page("location.pathname === '/' && document.querySelector('#root')?.children.length > 0").catch(() => false));
  };
  await app.goto(`/clienti/${id}`);
  await busy(app);
  await reload(app);
  await app.question('non risponde', 'not responding');
  await fall();
  await app.answer(0);
  await pause(500);
  check(!/TypeError/.test(app.out + fs.readFileSync(w.own('finestra.log'), 'utf8')), 'pagina caduta mentre si chiede se ricaricarla: nessun errore');
  await dirty(app, id);
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(0);
  await app.question('Se chiudi', 'If you close');
  await fall();
  await app.answer(0);
  end = await app.exited.catch(() => null);
  check(end?.code === 0 && await w.off(), 'pagina caduta mentre Esci chiede delle modifiche: si chiude lo stesso');
}

/** Server che si ferma, registri occupati, porta presa da altri. */
async function troubles() {
  const w = place('guasti', PORT + 8);
  const OWN = path.dirname(w.own('x'));
  // Il codice conta poco: uscendo mentre si avvia, una volta su qualche centinaio Electron cade invece di dare il suo
  const quits = async (app) => { await until('programma uscito', () => app.proc.exitCode !== null, 90).catch(() => app.proc.kill('SIGKILL')); return app.proc.exitCode; };
  // Errori prima di avere una finestra: si dicono e si esce, senza restare accesi di nascosto
  fs.writeFileSync(OWN, '');
  let app = w.start();
  check(Boolean(await quits(app)) && w.said().some((m) => m.startsWith('ERRORE') && m.includes('EEXIST')), 'cartella della finestra che non si crea: lo dice ed esce', w.said().join(' | '));
  fs.rmSync(OWN);
  app = w.start([], { extra: { PROVA_ROTTO: '1' } });
  check(Boolean(await quits(app)) && w.said().some((m) => m.includes('icona rotta')), 'errore all\'avvio della finestra: lo dice ed esce', w.said().join(' | '));

  // Registri tenuti occupati da un altro programma (antivirus, editor)
  const logs = ['finestra.log', 'avvio.log'].map(w.own);
  for (const f of logs) fs.writeFileSync(f, 'di prima\n');
  const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f = $env:FILES.Split('|') | % { [IO.File]::Open($_, 'Open', 'Read', 'None') }; 'presi'; [void][Console]::In.ReadLine()`], { env: { ...process.env, FILES: logs.join('|') }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  await new Promise((r) => { holder.stdout.once('data', r); });
  app = w.start();
  check(await app.loaded().then(() => true, () => false), 'registri occupati da un altro programma: Wattly parte lo stesso');
  const released = new Promise((r) => { holder.once('close', r); });
  holder.stdin.end('\n');
  await released;
  const { id } = await newClient(w);
  await w.script('--chiudi');
  await app.exited;

  // Registro lungo, svuotato mentre il server lo tiene aperto
  app = w.start();
  await app.loaded();
  await enter(app);
  fs.appendFileSync(logs[1], 'x'.repeat(1_200_000));
  await app.in('P.every.forEach((f) => f())');
  const kept = fs.statSync(w.own('avvio.prima.log'), { throwIfNoEntry: false })?.size ?? 0;
  const old = await w.instance();
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  await until('riavviato', async () => { const h = await w.health(); return h && h.instance !== old; });
  const log = fs.readFileSync(logs[1], 'utf8');
  check(kept > 1_200_000 && log.length < 20_000 && !log.includes('\0') && log.includes('Riavvio chiesto') && log.includes('In ascolto'), 'registro oltre 1 MB: copia accanto, e il server continua a scrivere dall\'inizio', `${kept} ${log.length}`);

  // Documento preparato dalla pagina, ricaricato quando il suo indirizzo è scaduto
  await app.page("(() => { const u = URL.createObjectURL(new Blob(['<title>documento</title>ciao'], { type: 'text/html' })); window.open(u, '_blank', 'noopener'); window.documento = u; })()");
  const blob = "e.BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('blob:'))";
  await until('documento', () => app.in(`return Boolean(${blob}) && !${blob}.webContents.isLoading()`));
  // La finestra davanti adesso è quella del documento: si parla alla prima
  await app.in("await e.BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0].webContents.executeJavaScript('URL.revokeObjectURL(documento)')");
  await app.in(`const i = e.Menu.getApplicationMenu().items[0].submenu.items[2]; i.click(i, ${blob})`);
  const gone = await until('avviso', () => app.in('return question()'), 60).catch(() => null);
  check(has(gone?.message ?? '', 'non è più disponibile', 'no longer available') && await app.in('return e.BrowserWindow.getAllWindows().length') === 1, 'documento scaduto ricaricato: la finestra si chiude e lo si dice', JSON.stringify(gone));
  if (gone) await app.answer(0); else await app.in(`${blob}?.destroy()`);

  // Il server si chiude da solo, senza errori, e un altro programma prende la sua porta
  await app.goto('/clienti');
  const slow = await halfRequest(w.port);
  const got = [];
  const impostor = http.createServer((r, a) => { got.push(`${r.method} ${r.url} ${r.headers.cookie ?? ''}`); a.setHeader('Content-Type', 'text/html'); a.end('<title>FALSO</title>'); });
  impostor.on('upgrade', (r, s) => { got.push(`ws ${r.url}`); s.destroy(); });
  // La prende appena è libera, mentre la pagina continua a chiedere e Wattly.exe, come su un PC lento, sa in ritardo che il server si chiude:
  // nemmeno una richiesta partita all'ultimo momento deve arrivargli. Fino a 12 insieme, il doppio di quelle che Chromium manda per volta: senza
  // un limite la coda di un PC lento crescerebbe oltre i 3 secondi che il server concede
  await app.page("window.aperte = 0; setInterval(() => { if (aperte < 12) { aperte++; fetch('/api/clients?giro').catch(() => 0).finally(() => { aperte--; }); } }, 3); 1");
  await app.in(`const heard = P.child.listeners('message');
    P.child.removeAllListeners('message');
    P.child.on('message', (m) => { setTimeout(() => { heard.forEach((f) => f(m)); }, 300); });
    P.child.send({ wattly: 'close' })`);
  const taken = () => new Promise((r) => {
    impostor.once('error', () => { r(false); });
    impostor.listen(w.port, '127.0.0.1', () => { r(true); });
  });
  for (const end = Date.now() + 60_000; !(await taken()) && Date.now() < end;) await pause(1);
  const tip = await app.in('return P.tip');
  await app.page(`fetch('/api/clients').catch(() => 0); try { new WebSocket('ws://127.0.0.1:${w.port}/x'); } catch {} const a = document.createElement('a'); a.href = '/pratiche'; a.target = '_blank'; document.body.append(a); a.click(); 1`);
  await pause(1500);
  // Si continua con la prima finestra: l'altra è quella del collegamento
  await app.in('e.BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).slice(1).forEach((x) => x.destroy())');
  await reload(app);
  await pause(1500);
  check(!got.length, 'server in chiusura, porta presa da un altro programma: non riceve pagine né accessi', got.join(' | '));
  check(!fs.readFileSync(w.own('finestra.log'), 'utf8').includes('Richieste senza risposta'), 'server in chiusura: ogni richiesta della pagina ha avuto risposta, e la porta si lascia senza aspettare il limite');
  check(has(tip, 'si sta chiudendo', 'is closing') && !(await app.in('return P.outside.length')), 'server in chiusura: l\'icona lo dice, e i collegamenti interni non vanno nel browser', tip);
  slow.destroy();
  const stopped = await app.question('Wattly si è fermato', 'Wattly stopped').catch(() => null);
  check(stopped !== null, 'server uscito da solo senza errori: lo si dice, Wattly non sparisce');
  const seen = got.length;
  await pause(2500);
  const words = await app.in("return [P.tip, await page(\"document.querySelector('h1')?.textContent ?? ''\")]");
  check(got.length === seen && words.every((s) => has(s, 'Wattly è fermo', 'Wattly is stopped')), 'server fermo: icona e pagina lo dicono, e alla porta non si chiede niente', JSON.stringify(words));
  impostor.close();
  impostor.closeAllConnections();
  await app.answer(0);
  await app.loaded();

  // Esci con modifiche non salvate, e insieme l'installatore: è una chiusura sola
  await dirty(app, id);
  await app.in('P.child.kill()');
  await app.question('Wattly si è fermato', 'Wattly stopped');
  await app.answer(2);
  await app.question('Modifiche non salvate', 'Unsaved changes');
  const questions = await app.in('return P.asked.length');
  const asker = await askClose(w);
  check(await app.in('return P.asked.length') === questions, 'Esci e installatore insieme: la domanda resta quella che c\'era');
  await app.answer(1);
  const back = await until('errore di nuovo', async () => has((await app.in('return question()'))?.message ?? '', 'Wattly si è fermato', 'Wattly stopped'), 60).catch(() => false);
  check(back && await written(app), 'due chiusure insieme e «Resta»: finiscono tutte e due, e l\'avviso torna');
  if (back) {
    await app.in("P.atOnce = Object.assign(/^(Modifiche non salvate|Unsaved changes)/, { n: 0 }); answer(2)");
  } else app.proc.kill('SIGKILL');
  check((await app.exited).code === 0, '«Chiudi senza salvare» cliccato appena compare: si chiude');
  asker.destroy();

  // Indirizzo IPv6
  app = w.start([], { extra: { HOST: '::1' } });
  check(await until('pagina', () => app.in(`return win().webContents.getURL().startsWith('http://[::1]:${w.port}/') && page("document.querySelector('#root')?.children.length > 0")`).catch(() => false), 60).catch(() => false), 'HOST=::1: la finestra apre la pagina', await app.in('return win()?.webContents.getURL()').catch((e) => e.message));
  await w.script('--chiudi');
  await app.exited;
}

/** Indietro e Avanti, dal menu e dai pulsanti del mouse: tra documenti diversi come F5, tra le pagine di Wattly come sempre. */
async function history() {
  const w = place('cronologia', PORT + 9);
  const app = w.start();
  await app.loaded();
  const { id } = await newClient(w);
  await enter(app);
  const card = `/clienti/${id}`;
  const press = (n) => app.in(`const i = e.Menu.getApplicationMenu().items[0].submenu.items[${n}]; i.click(i, win())`);
  const [back, forward] = [() => press(0), () => press(1)];
  const side = (button) => app.in(`const d = win().webContents.debugger; d.attach(); try { for (const type of ['mousePressed', 'mouseReleased']) await d.sendCommand('Input.dispatchMouseEvent', { type, x: 300, y: 300, button: '${button}', clickCount: 1 }); } finally { d.detach(); }`);
  const at = (where) => until(`pagina ${where}`, () => app.in(`return win().webContents.getURL() === ${JSON.stringify(w.base + where)} && !win().webContents.isLoading() && page("document.querySelector('#root')?.children.length > 0")`).catch(() => false), 60).then(() => true, () => false);
  const asked = () => app.in('return P.asked.length');
  /** Preme «Clienti» nel menu di Wattly, un passaggio dentro la stessa pagina; il menu può arrivare un attimo dopo il resto. */
  const toList = () => until('collegamento all\'elenco', () => app.page("(() => { const a = document.querySelector('a[href=\"/clienti\"]'); a?.click(); return Boolean(a); })()"), 60);
  /** La domanda che compare, o null: senza, si va avanti con le altre prove. */
  const next = async (from) => until('domanda', async () => await asked() > from && app.in('return question()'), 30).catch(() => null);

  // L'uso del PC, anche in altri programmi, arriva alla pagina visibile di Wattly (non a finestre nascoste, in attesa o di altre origini) e riaccende il velo idle
  const mainWin = 'e.BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0]';
  const resetCount = (wc) => app.in(`return ${wc}.executeJavaScript(${JSON.stringify('window.__pcAct = 0; if (!window.__pcActFn) { window.__pcActFn = () => { window.__pcAct++; }; window.addEventListener("wattly:pc-activity", window.__pcActFn); } 1')}, true)`);
  const readCount = (wc) => app.in(`return ${wc}.executeJavaScript('window.__pcAct || 0', true)`);
  await app.in(`P.__origIdle ??= e.powerMonitor.getSystemIdleTime.bind(e.powerMonitor); ${mainWin}.isVisible = () => true; e.powerMonitor.getSystemIdleTime = () => 500`);
  await pause(1500);
  await resetCount(`${mainWin}.webContents`);
  await pause(2500);
  const stillCount = await readCount(`${mainWin}.webContents`);
  // idle scende da 500 a 10 (resta >= 2): deve arrivare lo stesso (idle < lastIdle)
  await resetCount(`${mainWin}.webContents`);
  await app.in('e.powerMonitor.getSystemIdleTime = () => 10');
  const dropOk = await until('attività su calo idle', async () => (await readCount(`${mainWin}.webContents`)) > 0, 5).then(() => true, () => false);
  // Finestra nascosta: non riceve niente nemmeno con idle = 0
  await app.in(`${mainWin}.isVisible = () => false; e.powerMonitor.getSystemIdleTime = () => 0`);
  await pause(1500);
  await resetCount(`${mainWin}.webContents`);
  await pause(2500);
  const hiddenCount = await readCount(`${mainWin}.webContents`);
  // Altra origine e finestra in stato waiting: solo la finestra Wattly visibile e pronta riceve wattly:pc-activity
  const otherSrv = http.createServer((_r, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<script>window.__pcAct=0;window.addEventListener("wattly:pc-activity",()=>window.__pcAct++)</script><title>altro</title>'); });
  await new Promise((ok) => { otherSrv.listen(0, '127.0.0.1', ok); });
  let waitDialogShown = false;
  let otherOriginCount = -1;
  let waitingCount = -1;
  let visibleWithOthers = 0;
  let otherWinDestroyed = false;
  try {
    const otherUrl = `http://127.0.0.1:${otherSrv.address().port}/`;
    await app.in(`P.__otherWin = new e.BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
      P.__otherWin.isVisible = () => true;
      await P.__otherWin.loadURL(${JSON.stringify(otherUrl)});
      P.__waitWin = new e.BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
      P.__waitWin.isVisible = () => true;
      await P.__waitWin.loadURL(${JSON.stringify(`${w.base}/`)});
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setTimeout(r, 200));
      await P.__waitWin.webContents.executeJavaScript('window.__pcAct = 0; window.addEventListener("wattly:pc-activity", () => window.__pcAct++); 1', true);
      P.__waitWin.webContents.loadURL = () => Promise.resolve();
      P.__waitWin.webContents.emit('did-fail-load', {}, -200, 'ERR_CERT_AUTHORITY_INVALID', P.__waitWin.webContents.getURL(), true);
      ${mainWin}.isVisible = () => true;
      e.powerMonitor.getSystemIdleTime = () => 500;`);
    waitDialogShown = await until('finestra in attesa', async () => has((await app.in('return question()'))?.message ?? '', 'non si apre', 'does not open'), 15).then(() => true, () => false);
    await pause(1500);
    await resetCount(`${mainWin}.webContents`);
    await app.in('await P.__otherWin.webContents.executeJavaScript("window.__pcAct = 0; 1", true); await P.__waitWin.webContents.executeJavaScript("window.__pcAct = 0; 1", true); e.powerMonitor.getSystemIdleTime = () => 0');
    visibleWithOthers = await until('attività su finestra principale', async () => { const n = await readCount(`${mainWin}.webContents`); return n >= 2 && n; }, 10).catch(() => 0);
    otherOriginCount = await readCount('P.__otherWin.webContents');
    waitingCount = await readCount('P.__waitWin.webContents');
  } finally {
    await app.in('P.__otherWin?.destroy(); P.__waitWin?.destroy(); P.__otherWin = null; P.__waitWin = null; P.window.dropQuestion();').catch(() => undefined);
    otherWinDestroyed = await until('finestre ausiliarie chiuse', () => app.in('return e.BrowserWindow.getAllWindows().length === 1'), 10).then(() => true, () => false);
    otherSrv.close();
  }
  check(stillCount === 0 && dropOk && hiddenCount === 0 && waitDialogShown && visibleWithOthers >= 2 && otherOriginCount === 0 && waitingCount === 0 && otherWinDestroyed,
    'uso del PC: arriva solo alla pagina Wattly visibile e pronta (calo idle compreso), non a finestre nascoste, in attesa o di altre origini',
    JSON.stringify({ stillCount, dropOk, hiddenCount, waitDialogShown, visibleWithOthers, otherOriginCount, waitingCount, otherWinDestroyed }));
  // Riaccende il velo idle (IdleDimmer)
  await app.page("Promise.all([fetch('/api/preferences/ui.idleDimMinutes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 1 }) }), fetch('/api/preferences/ui.idleLock', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: false }) })]).then((rs) => rs.every((r) => r.ok))");
  // Imposta idle alto prima di aprire /clienti così un evento wattly:pc-activity residuo non azzera il timer dopo lo spostamento di Date.now
  await app.in(`${mainWin}.isVisible = () => true; e.powerMonitor.getSystemIdleTime = () => 500`);
  await pause(1200);
  await app.goto('/clienti');
  await until('preferenze caricate', () => app.page("Object.keys(localStorage).some((k) => k.startsWith('prefs:u') && localStorage.getItem(k)?.includes('\"ui.idleDimMinutes\":1'))").catch(() => false), 30);
  await pause(300);
  await app.page('window.__origDateNow = Date.now; Date.now = () => window.__origDateNow() + 65000; 1');
  const dimmed = await until('velo idle', () => app.page("Boolean(document.querySelector('[data-idle-dimmer]'))").catch(() => false), 15).then(() => true, () => false);
  await app.in('e.powerMonitor.getSystemIdleTime = () => 0');
  const woken = dimmed && await until('velo idle spento da attività PC', () => app.page("!document.querySelector('[data-idle-dimmer]')").catch(() => false), 15).then(() => true, () => false);
  check(dimmed && woken, 'uso del PC: riaccende il velo idle', JSON.stringify({ dimmed, woken }));
  await app.page("(() => { if (window.__origDateNow) { Date.now = window.__origDateNow; delete window.__origDateNow; } return fetch('/api/preferences/ui.idleDimMinutes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 0 }) }).then((r) => r.ok); })()").catch(() => undefined);
  await app.in(`delete ${mainWin}.isVisible; if (P.__origIdle) e.powerMonitor.getSystemIdleTime = P.__origIdle;`).catch(() => undefined);

  // Due documenti diversi: l'elenco, poi la scheda caricata da capo
  await app.goto('/clienti');
  for (const [what, go] of [['Alt+Freccia', back], ['pulsante del mouse', () => side('back')]]) {
    await dirty(app, id);
    let from = await asked();
    await go();
    let q = await next(from);
    check(q?.buttons[0] === 'Torna indietro senza salvare' || q?.buttons[0] === 'Go back without saving', `indietro con modifiche non salvate (${what}): la domanda dice che cosa succede`, JSON.stringify(q));
    if (q) await app.answer(1);
    await pause(500);
    check(await written(app), `indietro (${what}) e «Resta»: la pagina e il testo restano`);
    from = await asked();
    await go();
    q = await next(from);
    if (q) await app.answer(0);
    check(await at('/clienti'), `indietro senza salvare (${what}): si torna davvero alla pagina di prima`, await app.in('return win().webContents.getURL()'));
  }
  await forward();
  check(await at(card), 'avanti dal menu');
  await side('back');
  check(await at('/clienti'), 'indietro con il mouse, senza modifiche');
  await side('forward');
  check(await at(card), 'avanti con il mouse');

  // Pagina occupata per poco: si aspetta, e la domanda arriva. Occupata senza fine: lo si dice
  await dirty(app, id);
  let from = await asked();
  await busy(app, 2500);
  await back();
  let q = await next(from);
  check(has(q?.message ?? '', 'Modifiche non salvate', 'Unsaved changes') && has(q.buttons[0], 'Torna indietro senza salvare', 'Go back without saving'), 'indietro con la pagina occupata: non si perde niente senza chiedere', JSON.stringify(q));
  if (q) await app.answer(1);
  await pause(500);
  from = await asked();
  await busy(app);
  await back();
  q = await next(from);
  check(has(q?.message ?? '', 'non risponde', 'not responding') && has(q.buttons[0], 'Torna indietro lo stesso', 'Go back anyway'), 'indietro con la pagina bloccata: lo si dice', JSON.stringify(q));
  if (q) await app.answer(0);
  check(await at('/clienti'), 'pagina bloccata, «Torna indietro lo stesso»: si torna alla pagina di prima', await app.in('return win().webContents.getURL()'));

  // Tra le pagine di Wattly il documento resta quello: subito, e la domanda è quella della pagina
  await app.goto(card);
  await app.page('window.stessa = true');
  await toList();
  check(await at('/clienti'), 'collegamento all\'elenco');
  from = await asked();
  await back();
  check(await at(card) && await app.page('window.stessa === true'), 'indietro tra le pagine di Wattly: senza ricaricare');
  await forward();
  check(await at('/clienti') && await app.page('window.stessa === true'), 'avanti tra le pagine di Wattly: senza ricaricare');
  // Anche se la pagina di prima è dello stesso documento, una pagina bloccata si termina e si torna davvero lì
  from = await asked();
  await busy(app);
  await back();
  q = await next(from);
  if (q) await app.answer(0);
  check(Boolean(q) && await at(card), 'pagina di Wattly bloccata, «Torna indietro lo stesso»: si torna alla pagina di prima', await app.in('return win().webContents.getURL()'));
  await app.goto('/clienti');
  await app.goto(card);
  await toList();
  await at('/clienti');
  await back();
  await at(card);
  from = await asked();
  await write(app);
  await forward();
  check(await until('domanda della pagina', () => app.page("/Modifiche non salvate|Unsaved changes/.test(document.querySelector('dialog[open]')?.textContent ?? '')"), 30).catch(() => false) && await asked() === from && await written(app),
    'avanti con modifiche non salvate tra le pagine di Wattly: chiede la pagina, non Windows', await app.page('location.pathname + document.body.innerText.slice(0, 300)'));
  // La ricarica dopo un indietro resta una ricarica
  await app.page('setTimeout(() => location.reload(), 0); 1');
  q = await next(from);
  check(has(q?.buttons[0] ?? '', 'Ricarica senza salvare', 'Reload without saving'), 'dopo un indietro rimasto a metà, la ricarica della pagina chiede di ricaricare', JSON.stringify(q));
  if (q) await app.answer(0);
  await w.script('--chiudi');
  await app.exited;
}

/** Wattly.exe come arriva a chi installa: nome, funzioni spente, niente comandi da fuori. */
async function packaged() {
  const w = place('confezionato', PORT + 4, PACKAGE);
  const EXE = path.join(PACKAGE, 'electron', 'Wattly.exe');
  const data = fs.readFileSync(EXE);
  const at = data.indexOf('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX') + 34;
  check(data.toString('latin1', at, at + 9) === '010000001', 'Wattly.exe: funzioni che non servono spente', data.toString('latin1', at, at + 9));
  const info = spawnSync('powershell.exe', ['-NoProfile', '-Command', "$v = (Get-Item $env:EXE).VersionInfo; \"$($v.FileDescription)|$($v.ProductName)|$($v.ProductVersion)\"; Add-Type -A System.Drawing; [Drawing.Icon]::ExtractAssociatedIcon($env:EXE).ToBitmap().GetPixel(16, 16).Name"], { env: { ...process.env, EXE }, encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  const { version } = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  check(info[0] === `Wattly|Wattly|${version}` && info.length === 2, 'Wattly.exe: nome e versione nelle proprietà', info.join(' '));
  // Il centro dell'icona di Wattly: con quella di Electron, o con nessuna, ha un altro colore
  check(info[1] === 'ffffd230', 'Wattly.exe: ha l\'icona di Wattly', info[1]);
  const left = fs.readdirSync(path.join(PACKAGE, 'electron', 'locales')).concat(fs.readdirSync(path.join(PACKAGE, 'electron', 'resources')));
  check(left.join() === 'en-US.pak,it.pak,app' && ['LICENSE', 'LICENSES.chromium.html'].every((f) => fs.existsSync(path.join(PACKAGE, 'electron', f))), 'Wattly.exe: solo le lingue che servono, nessuna applicazione di prova, licenze presenti', left.join());

  const mark = path.join(w.LOCAL, 'entrato');
  const bad = path.join(w.LOCAL, 'entra.cjs');
  fs.writeFileSync(bad, `require('fs').appendFileSync(${JSON.stringify(mark)}, process.execPath + '\\n')`);
  const app = w.start([`--inspect=${PORT + 5}`, `--remote-debugging-port=${PORT + 6}`, '--solo-icona'], { exe: EXE, first: [], extra: { NODE_OPTIONS: `--require ${bad.replaceAll('\\', '/')}`, ELECTRON_RUN_AS_NODE: '1' } });
  await until('Wattly.exe acceso', w.health, 120);
  await pause(1000);
  const listening = (port) => new Promise((r) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => { r(false); }); });
  check(!(await listening(PORT + 5)) && !(await listening(PORT + 6)), 'Wattly.exe: --inspect e --remote-debugging-port non aprono niente');
  // Il server è un `node` normale e NODE_OPTIONS lo riguarda: conta che non sia entrato in Wattly.exe
  check(!(fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : '').includes('Wattly.exe'), 'Wattly.exe: NODE_OPTIONS non ci carica codice');
  // Un nome suo per l'agenzia: la finestra lo prende come titolo solo quando la pagina vera è caricata
  const A = await adminSession(w.base, 'Finestra/1.0');
  await A.call('PUT', '/api/settings', { orgName: 'Agenzia Nascosta' });
  let from = Date.now();
  let command = await w.script('--chiudi');
  const end = await app.exited;
  check(command.code === 0 && end.code === 0 && await w.off(), `Wattly.exe: l'installatore lo chiude in ${seconds(from, end.at)}`, JSON.stringify([command.code, end.code]));

  // Finestra e avviso veri, su un desktop che non si vede
  const hidden = hiddenDesktop(EXE, w.env);
  try {
    let seen = [];
    const shown = (what, fits, limit) => until(what, async () => { seen = await hidden.windows(); return seen.find((x) => x.visible && fits(x)); }, limit)
      .catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(seen.filter((x) => x.visible))}`); });
    const window = await shown('finestra di Wattly.exe con la pagina', (x) => x.cls === 'Chrome_WidgetWin_1' && x.title === 'Agenzia Nascosta', 120);
    check(Boolean(await w.health()), 'Wattly.exe: la finestra vera si apre con la pagina caricata');
    await hidden.post(window.hwnd, 0x10); // WM_CLOSE, come la X
    const notice = await shown('avviso della prima X', (x) => x.cls === '#32770', 60);
    check(notice.title === 'Wattly', 'Wattly.exe: alla prima X compare l\'avviso, in una finestra di Windows', notice.title);
    // TDM_CLICK_BUTTON: Electron numera i pulsanti da 100. L'avviso può non accettarlo subito: si ripete finché c'è
    await until('avviso chiuso', async () => { await hidden.post(notice.hwnd, 0x466, 100); await pause(300); seen = await hidden.windows(); return !seen.some((x) => x.hwnd === notice.hwnd); }, 30);
    await pause(700);
    seen = await hidden.windows();
    check(!seen.some((x) => x.hwnd === window.hwnd || (x.visible && x.cls === '#32770')) && Boolean(await w.health()), 'Wattly.exe: finestra e avviso chiusi, e Wattly resta acceso');
    from = Date.now();
    command = await w.script('--chiudi');
    // L'installatore comincia subito dopo: nessun file resta occupato. Si apre in scrittura, perché rinominare si può anche un programma acceso
    let used = '';
    const occupied = () => { try { fs.closeSync(fs.openSync(EXE, 'r+')); return ''; } catch (e) { return e.message; } };
    if (occupied()) {
      // Senza più processi di Wattly lo sta leggendo un altro programma, come un antivirus: deve durare poco
      const { active } = await hidden.state();
      const since = Date.now();
      const holders = new Set();
      const free = await until('Wattly.exe libero', async () => {
        for (const h of await hidden.holders(EXE)) holders.add(h);
        return !occupied();
      }, 3).catch(() => false);
      used = `${active} processi di Wattly, ${free ? `libero dopo ${Date.now() - since} ms` : occupied()}, lo teneva: ${[...holders].join(', ') || 'nessun programma visto da Windows'}`;
      if (!active && free) { console.log(`Wattly.exe occupato da un altro programma: ${used}`); used = ''; }
    }
    check(!used, 'Wattly.exe: finito il comando, l\'installatore lo può sovrascrivere', used);
    const held = fs.openSync(EXE, 'r');
    const who = await hidden.holders(EXE);
    fs.closeSync(held);
    check(who.some((h) => h.endsWith(` PID ${process.pid}`)), 'Wattly.exe: se resta occupato, la prova sa dire da chi', who.join(', '));
    const gone = await until('tutti i processi usciti', async () => { const x = await hidden.state(); return x.active === 0 && x; }, 90).catch(() => hidden.state());
    check(command.code === 0 && gone.active === 0 && gone.code === 0 && await w.off(), `Wattly.exe: l'installatore chiude anche quello con la finestra in ${seconds(from, Date.now())}, senza lasciare processi`, JSON.stringify([command.code, gone]));
  } finally {
    await hidden.close();
  }
}

/** Luminosità media e deviazione di un rettangolo di un'immagine: per dire se una zona è vuota o ha contenuto. */
function regionStats(img, rect) {
  const { createCanvas } = requireServer('@napi-rs/canvas');
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const x = Math.max(0, Math.round(rect.x)), y = Math.max(0, Math.round(rect.y));
  const w = Math.max(1, Math.min(img.width - x, Math.round(rect.width)));
  const h = Math.max(1, Math.min(img.height - y, Math.round(rect.height)));
  const d = g.getImageData(x, y, w, h).data;
  let sum = 0, sumSq = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; sumSq += l * l; n++; }
  const mean = sum / n;
  return { mean, stddev: Math.sqrt(Math.max(0, sumSq / n - mean * mean)) };
}

/**
 * Screenshot dell'anteprima di un allegato: la cattura schermo deve partire davvero e riprendere il documento.
 * Regressione del permesso `display-capture`: getDisplayMedia lo chiede a setPermissionRequestHandler PRIMA di
 * setDisplayMediaRequestHandler; se negato, la cattura non parte (NotAllowedError) e l'overlay non compare mai.
 * La prova headless (support_capture_e2e) simula getDisplayMedia, quindi questo percorso reale si copre solo qui.
 */
async function screenshot() {
  const w = place('screenshot', PORT + 12);
  const app = w.start();
  await app.loaded();
  const { A, id } = await newClient(w);
  const fd = new FormData();
  fd.append('clientId', String(id));
  fd.append('category', 'BOLLETTA_LUCE');
  fd.append('files', new Blob([await fakeBillPdf()], { type: 'application/pdf' }), 'bolletta-prova.pdf');
  const up = await A.call('POST', '/api/media/upload', fd);
  check(up.status === 201, 'allegato PDF di prova caricato', String(up.status));
  await enter(app);
  await app.goto(`/clienti/${id}/allegati`);
  await until('riga allegato visibile', () => app.page(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'bolletta-prova.pdf')`), 60);
  await app.page(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'bolletta-prova.pdf'); b.click(); })()`);
  const preview = `[...document.querySelectorAll('dialog[open]')].find((d) => (d.getAttribute('aria-label') || '').startsWith('Anteprima'))`;
  await until('anteprima aperta', () => app.page(`Boolean(${preview})`), 60);
  await until('pdf renderizzato', () => app.page(`(() => { const c = ${preview}?.querySelector('canvas'); return !!c && c.width > 50 && c.height > 50; })()`), 60);
  await pause(600);
  // La spia non mostra le finestre, e senza scheda video una finestra mai mostrata può non disegnare: qui si mostra davvero,
  // trasparente e senza prendere clic. Sopra le altre: coperta smetterebbe di disegnare
  await app.in('const w = win(); w.setOpacity(0); w.setIgnoreMouseEvents(true); w.setSkipTaskbar(true); w.setAlwaysOnTop(true); w.showInactive();');
  await until('finestra disegnata', () => app.page('new Promise((ok) => { requestAnimationFrame(() => ok(true)); setTimeout(() => ok(false), 2000); })'), 60);

  const geo = await app.page(`(() => { const r = ${preview}.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, vw: window.innerWidth }; })()`);
  // Verità di riferimento: screenshot reale della pagina (CDP), che include il dialog nel top layer
  const truthB64 = await app.in(`const d = win().webContents.debugger; d.attach('1.3'); try { return (await d.sendCommand('Page.captureScreenshot', { format: 'png' })).data; } finally { d.detach(); }`);
  // Clic vero (transient user activation): getDisplayMedia la richiede, un .click() sintetico non basta
  const pt = await app.page(`(() => { const b = [...${preview}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Screenshot'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await app.in(`const d = win().webContents.debugger; d.attach('1.3'); try { for (const type of ['mousePressed', 'mouseReleased']) await d.sendCommand('Input.dispatchMouseEvent', { type, x: ${pt.x}, y: ${pt.y}, button: 'left', clickCount: 1 }); } finally { d.detach(); }`);

  const src = await until('overlay ritaglio con immagine catturata', () => app.page(`(() => { const ds = [...document.querySelectorAll('dialog[open]')]; const img = ds[ds.length - 1]?.querySelector('[data-support-overlay] img'); return img && img.src.startsWith('data:image/png') ? img.src : null; })()`), 30).catch(() => null);
  check(Boolean(src), 'Screenshot nell\'anteprima allegato: la cattura schermo parte (permesso display-capture concesso)', src ? `${src.length} caratteri` : 'nessun overlay: cattura negata');
  if (src) {
    const { loadImage } = requireServer('@napi-rs/canvas');
    const truth = await loadImage(Buffer.from(truthB64, 'base64'));
    const cap = await loadImage(Buffer.from(src.split(',')[1], 'base64'));
    const zone = (img) => regionStats(img, { x: geo.x * (img.width / geo.vw), y: geo.y * (img.width / geo.vw), width: geo.width * (img.width / geo.vw), height: geo.height * (img.width / geo.vw) });
    const a = zone(truth), b = zone(cap);
    check(Math.abs(a.mean - b.mean) < 12 && Math.abs(a.stddev - b.stddev) < 12 && b.stddev > 8,
      'lo screenshot riprende davvero il documento nell\'anteprima, non un riquadro vuoto',
      `verità ${a.mean.toFixed(1)}/${a.stddev.toFixed(1)} · cattura ${b.mean.toFixed(1)}/${b.stddev.toFixed(1)}`);
  }
  await w.script('--chiudi');
  await app.exited;
}

try {
  if (fs.existsSync(path.join(ELECTRON, 'electron.d.ts'))) {
    const config = path.join(ROOT, 'tsconfig.json');
    const own = path.join(APP, 'desktop');
    fs.writeFileSync(config, JSON.stringify({ extends: path.join(own, 'tsconfig.json'), compilerOptions: { typeRoots: [path.join(APP, 'server', 'node_modules', '@types')] }, include: [path.join(own, '*.mjs'), path.join(ELECTRON, 'electron.d.ts')] }));
    const r = spawnSync(process.execPath, [path.join(APP, 'server', 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', config], { encoding: 'utf8' });
    check(r.status === 0, 'tipi, con quelli veri di Electron', r.stdout);
  } else console.log('OK   tipi veri di Electron non controllati: electron.d.ts non è accanto a electron.exe');
  await buildProgram();
  // PROVA=nome ne esegue una sola
  const all = { everyDay, problems, localhost, certificate, closings, history, troubles, packaged, screenshot };
  const jobs = Object.entries(all).filter(([n]) => !process.env.PROVA || process.env.PROVA === n);
  const parallel = Math.min(4, Math.max(2, Math.floor(os.cpus().length / 2)));
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, async () => {
    for (let next = jobs.shift(); next; next = jobs.shift()) {
      const [name, fn] = next;
      await fn().catch((e) => { check(false, `${name}: prova interrotta`, e.stack); });
    }
  }));
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  await cleanUp();
}
console.log(t.ok ? 'FINESTRA E2E: TUTTO OK' : 'FINESTRA E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
// Una prova interrotta può lasciare in ascolto i server finti: non si aspettano
setTimeout(() => { process.exit(); }, 500).unref();
