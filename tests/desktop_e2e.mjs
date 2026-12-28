// Finestra di Wattly (desktop/): avvio, icona, chiusure, modifiche non salvate, collegamenti, HTTPS ed errori, con il server vero e dati
// inventati. Serve il programma compilato (npm run build) e Electron, che chi lavora sui sorgenti non ha: senza, la prova si salta.
//   WATTLY_ELECTRON=<cartella di Electron per Windows x64 estratta, con electron.exe>  node tests/desktop_e2e.mjs
// Versione e SHA256 sono quelli del pacchetto (.github/workflows/release.yml). Con accanto electron.d.ts si controllano anche i tipi.
// Le finestre non si vedono: electron.exe carica prima la spia scritta qui sotto, che risponde alle domande e raccoglie gli indirizzi
// aperti fuori, poi il programma vero. In Wattly.exe, provato alla fine, la spia non può entrare: lì si guarda da fuori.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fakeBillPdf, adminSession, APP, checker, removeData, requireServer, serverTempEnv } from './helpers.mjs';

const ELECTRON = process.env.WATTLY_ELECTRON && path.resolve(process.env.WATTLY_ELECTRON);
if (process.platform !== 'win32' || !ELECTRON) {
  console.log(`FINESTRA E2E: TUTTO OK (saltato: ${process.platform === 'win32' ? 'indicare in WATTLY_ELECTRON la cartella di Electron estratta' : 'solo Windows'})`);
  process.exit(0);
}
if (!fs.existsSync(path.join(ELECTRON, 'electron.exe'))) throw new Error(`WATTLY_ELECTRON: electron.exe non c'è in ${ELECTRON}`);

const t = checker();
const { check } = t;
const PORT = 3500;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_finestra_'));
const PROGRAM = path.join(ROOT, 'programma');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, fn, seconds = 60) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) { const v = await fn(); if (v) return v; }
  throw new Error(`non successo in ${seconds} s: ${what}`);
};
const has = (list, ...words) => words.some((w) => list.includes(w)); // Windows in italiano o in inglese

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
}

/** Gira in electron.exe prima del programma: niente finestre, niente programmi esterni, e un canale con la prova. */
const SPY = `import * as e from 'electron';
import fs from 'node:fs';
const P = { asked: [], outside: [], folders: [], menus: [], tip: '', shows: 0, saved: [], tray: null };
const open = new Set();
e.dialog.showMessageBox = (...a) => new Promise((resolve) => {
  const o = a.at(-1);
  const q = { ...o, signal: undefined, at: Date.now(), answer: (n) => { open.delete(q); resolve({ response: n }); } };
  open.add(q); P.asked.push(q);
  fs.appendFileSync(process.env.PROVA_DOMANDE, o.message + '\\n');
  o.signal.addEventListener('abort', () => { q.dropped = true; q.answer(o.cancelId); });
});
e.shell.openExternal = async (u) => { P.outside.push(u); };
e.shell.openPath = async (f) => { P.folders.push(f); return ''; };
e.BrowserWindow.prototype.show = function () { P.shows++; };
e.BrowserWindow.prototype.maximize = function () {};
const build = e.Menu.buildFromTemplate;
e.Menu.buildFromTemplate = (items) => { const m = build.call(e.Menu, items); m.popup = () => { P.popup = items.map((i) => i.label ?? '-'); }; return m; };
for (const [k, f] of [['setContextMenu', (m) => { P.menu = m; }], ['setToolTip', (x) => { P.tip = x; }]]) {
  const real = e.Tray.prototype[k];
  e.Tray.prototype[k] = function (x) { P.tray = this; f(x); return real.call(this, x); };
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
await import('../desktop/main.mjs');`;

// ---------------- Un avvio ----------------

const running = new Set();
/** Una cartella %LOCALAPPDATA% finta, con gli avvii che la usano. */
function place(name, port = PORT) {
  const LOCAL = path.join(ROOT, name);
  const DATA = path.join(LOCAL, 'Wattly', 'data');
  fs.mkdirSync(path.join(LOCAL, 'Wattly'), { recursive: true });
  const env = {
    ...process.env, LOCALAPPDATA: LOCAL, APPDATA: path.join(LOCAL, 'Roaming'), PORT: String(port), HOST: '127.0.0.1', WATTLY_NO_PRIVATE: '1', APP_DATA_DIR: path.join(LOCAL, 'altrove'),
    PROVA_SCARICATO: path.join(LOCAL, 'scaricato.bin'), PROVA_DOMANDE: path.join(LOCAL, 'domande.txt'), ...serverTempEnv(LOCAL)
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
    const exit = new Promise((resolve) => { proc.once('exit', (code) => { running.delete(proc); for (const w of waiting.values()) w.no(new Error('programma uscito')); resolve({ code, at: Date.now() }); }); });
    const app = {
      proc, get out() { return out; },
      /** Con un limite, più lungo di quello che si dà il programma: altrimenti una chiusura che non finisce fermerebbe la prova. */
      get exited() { return Promise.race([exit, pause(80_000).then(() => { throw new Error('il programma non si è chiuso in 80 s'); })]); },
      /** Esegue codice dentro il programma: `e` è Electron, `P` ciò che la spia ha raccolto. */
      in: (code) => new Promise((yes, no) => {
        if (proc.exitCode !== null) { no(new Error(`programma uscito con ${proc.exitCode}: ${out.slice(-800)}`)); return; }
        const id = ++seq;
        waiting.set(id, { yes, no });
        proc.send({ id, code }, (e) => { if (e) no(e); });
        setTimeout(() => { no(new Error(`nessuna risposta in 60 s: ${code.slice(0, 200)}`)); }, 60_000).unref();
      }),
      page: (js) => app.in(`return page(${JSON.stringify(js)})`),
      question: (...words) => until(`domanda «${words[0]}»`, async () => { const q = await app.in('return question()'); return q && has(`${q.message} ${q.detail}`, ...words) && q; }, 90),
      answer: (n) => app.in(`answer(${n})`),
      loaded: () => until('pagina di Wattly', () => app.in(`return Boolean(win()?.webContents.getURL().includes(':${port}')) && !win().webContents.isLoading() && page("document.querySelector('#root')?.children.length > 0")`).catch(() => false)),
      goto: async (where) => { await app.in(`await win().loadURL(${JSON.stringify(base + where)})`); await app.loaded(); }
    };
    running.add(proc);
    return app;
  }
  return {
    LOCAL, DATA, env, base, health, start, port,
    script: (...args) => {
      const p = spawn(path.join(PROGRAM, 'node', 'node.exe'), [path.join(PROGRAM, 'scripts', 'windows', 'avvia_installato.mjs'), ...args], { env, stdio: 'ignore' });
      running.add(p);
      return new Promise((resolve) => { p.once('exit', (code) => { running.delete(p); resolve({ code, at: Date.now() }); }); });
    },
    /** Chiuso davvero: nessuno risponde e il database è stato chiuso in ordine. */
    off: async () => !(await health()) && !fs.existsSync(path.join(DATA, 'wattly.db-wal'))
  };
}
/** Scheda di un cliente con una modifica non salvata. */
async function dirty(app, id) {
  await app.goto(`/clienti/${id}`);
  await until('campo cellulare', () => app.page("[...document.querySelectorAll('label')].some((l) => /^(Cellulare|Mobile)/.test(l.textContent.trim()))"), 20).catch(async (e) => { throw new Error(`${e.message}: ${await app.page('location.href + document.body.innerText.slice(0, 600)')}`); });
  await app.page(`(() => { const l = [...document.querySelectorAll('label')].find((x) => /^(Cellulare|Mobile)/.test(x.textContent.trim())); const i = l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '3337654321'); i.dispatchEvent(new Event('input', { bubbles: true })); window.campo = i; window.stessa = true; })()`);
  await pause(300);
}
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
  await until('finestra di attesa', () => app.in("return Boolean(win()) && P.shows > 0 && page(\"document.querySelector('h1')?.textContent ?? ''\")").then((s) => has(String(s), 'si sta avviando', 'is starting')).catch(() => false));
  check(!(await w.health()), `primo avvio: la finestra c'è prima che il server risponda (${seconds(t0, Date.now())})`);
  await app.loaded();
  check(fs.existsSync(path.join(w.DATA, 'wattly.db')) && !fs.existsSync(path.join(w.LOCAL, 'altrove')) && await app.in("return e.app.getPath('userData')") === path.join(w.LOCAL, 'Wattly', 'finestra') && !fs.readdirSync(w.DATA).some((f) => /cache|local|network/i.test(f)),
    `primo avvio: pagina aperta (${seconds(t0, Date.now())}), dati e file della finestra in cartelle diverse`);
  check(await app.in('return win().webContents.navigationHistory.length()') === 1, '«Indietro» non torna alla pagina di attesa');
  const A = await adminSession(w.base, 'Finestra/1.0');
  const client = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', nome: 'Ada', cognome: 'Collaudo', cellulare: '3331234567' })).body;
  const id = client.client?.id ?? client.id;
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
    const p = c.webContents.getLastWebPreferences(); return c.webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith('blob:')).length === 2 && [p.contextIsolation, p.sandbox, p.nodeIntegration, c.isMenuBarVisible()]`), 20).catch(() => null);
  check(JSON.stringify(viewer) === '[true,true,false,false]', 'un PDF interno si apre in una finestra di Wattly, isolata come l\'altra', JSON.stringify(viewer));
  await app.in("e.BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('blob:'))?.close()");
  await until('finestra del PDF chiusa', () => app.in('return e.BrowserWindow.getAllWindows().length === 1'));
  await app.page(`(() => { const f = document.createElement('iframe'); f.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(${JSON.stringify(pdf)}), (c) => c.charCodeAt(0))], { type: 'application/pdf' })); document.body.append(f); })()`);
  check(await until('anteprima', () => app.in("return win().webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith('blob:')).length === 2"), 20).catch(() => false), 'l\'anteprima di un PDF dentro la pagina mostra il documento');

  // File da salvare: la pagina toglie l'indirizzo dopo un secondo, la scelta della cartella dura di più
  await app.page("(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['prova di file'])); a.download = 'prova.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); })()");
  const saved = await until('file salvato', () => app.in('return P.saved.at(-1)?.state && P.saved.at(-1)'), 20);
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
  const old = (await w.health()).instance;
  await app.in('tray(1)');
  let q = await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(1);
  await pause(800);
  check((await w.health())?.instance === old, 'riavvio dall\'icona: con Annulla non succede niente', JSON.stringify(q.buttons));
  const upload = net.connect(PORT, '127.0.0.1');
  upload.on('error', () => undefined);
  upload.write(`POST /api/io/import/table HTTP/1.1\r\nHost: x\r\nUser-Agent: Finestra/1.0\r\nCookie: ${A.cookie}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 5000\r\n\r\n--x\r\n`);
  await pause(500);
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  q = await app.question('importazione', 'import');
  check((await w.health())?.instance === old, 'riavvio dall\'icona durante un\'importazione: rifiutato con lo stesso motivo della pagina', q.detail);
  await app.answer(0);
  upload.destroy();
  await pause(500);
  let from = Date.now();
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  await until('server nuovo', async () => { const h = await w.health(); return h && h.instance !== old; });
  check(await written(app), `riavvio dall'icona: server nuovo in ${seconds(from, Date.now())}, la pagina resta com'è con il testo non salvato`);

  // La pagina che si ricarica da sola (riavvio, ripristino, lingua)
  await app.page('setTimeout(() => location.reload(), 0); 1');
  q = await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(1);
  await pause(500);
  check(has(q.detail, 'ricarica', 'reloads') && q.defaultId === 1 && await written(app), 'ricarica con modifiche non salvate: domanda, e «Resta» tiene il testo', JSON.stringify(q));
  await app.page('setTimeout(() => location.reload(), 0); 1');
  await app.question('Modifiche non salvate', 'Unsaved changes');
  await app.answer(0);
  check(await until('pagina ricaricata', () => app.page('window.stessa === undefined && document.querySelector("#root")?.children.length > 0').catch(() => false), 20).catch(() => false), 'ricarica confermata: la pagina si ricarica');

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
  const inside = await until('menu di Wattly', () => app.page("!!document.querySelector('.app-sidebar')").catch(() => false), 20).catch(() => false);
  const bounds = JSON.stringify(await app.in('return win().getBounds()'));
  check(bounds === '{"x":40,"y":50,"width":900,"height":640}' && inside, 'un clic sull\'icona riapre la finestra dov\'era, senza rientrare', `${bounds} ${inside}`);
  await app.in('win().close()');
  await pause(700);
  check(await app.in('return P.asked.length') === before && Boolean(await w.health()), 'seconda X: nessun avviso');

  // Pagina che non risponde, con modifiche non salvate
  await app.in('tray(0)');
  await app.loaded();
  await dirty(app, id);
  await app.page('setTimeout(() => { for (;;); }, 50); 1');
  await pause(300);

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
  check(end.code === 0 && await w.off() && end.at - from < 15_000, `Esci con la pagina bloccata: tutto chiuso in ordine in ${seconds(from, end.at)}`, String(end.code));

  // Riaperto mentre si chiude, con una richiesta a metà che lo tiene occupato: riparte da solo
  app = w.start();
  await app.loaded();
  const slow = net.connect(PORT, '127.0.0.1');
  slow.on('error', () => undefined);
  slow.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n');
  await pause(300);
  const first = (await w.health()).instance;
  await app.in('tray(2)');
  await app.question('Uscire da Wattly', 'Exit Wattly');
  await app.answer(0);
  await until('chiusura in corso', async () => !(await w.health()));
  check(has(await app.in('return P.tip'), 'si sta chiudendo', 'is closing') && app.proc.exitCode === null, 'chiusura con una richiesta a metà: l\'icona dice che si sta chiudendo');
  await w.start().exited;
  slow.destroy();
  await app.exited;
  const next = await until('ripartito', w.health, 30).catch(() => null);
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
  check(end.code === 0 && command.code === 0 && command.at - end.at < 5000 && await w.off(), `chiusura chiesta dall'installatore: esce tutto il programma in ${seconds(from, end.at)}, non solo il server`, JSON.stringify([end.code, command.code]));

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

  // Fine della sessione: testo non salvato e una richiesta lasciata a metà, che da sola farebbe aspettare 10 secondi
  app = w.start();
  await app.loaded();
  await enter(app);
  await dirty(app, id);
  const half = net.connect(PORT, '127.0.0.1');
  half.on('error', () => undefined);
  half.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n');
  const hwnd = await app.in('return e.BaseWindow.getAllWindows().find((x) => !x.webContents).getNativeWindowHandle().readUInt32LE(0)');
  const questions = () => fs.readFileSync(w.env.PROVA_DOMANDE, 'utf8').split('\n').length;
  const asked = questions();
  const ms = Number((await endSession(hwnd)).trim());
  end = await app.exited;
  half.destroy();
  check(end.code === 0 && ms > 0 && ms < 5000 && questions() === asked && await w.off(), `fine della sessione di Windows: nessuna domanda, database chiuso in ${ms} ms`, JSON.stringify([end.code, questions() - asked]));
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
  check((await w.script('--chiudi')).code === 0 && (await app.exited).code === 0, 'chiusura dall\'installatore senza modifiche in sospeso: nessuna domanda');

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
  check(has(q.message, 'non è partito', 'did not start'), 'server che non parte: rimanda ai registri', q.detail);
  await app.answer(2);
  check((await app.exited).code === 0, 'errore a video: Esci chiude tutto');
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
  await app.in('tray(1)');
  await app.question('Riavviare Wattly', 'Restart Wattly');
  await app.answer(0);
  const secure = `https://127.0.0.1:${w.port}`;
  check(await until('pagina in https', () => app.in(`return win().webContents.getURL().startsWith('${secure}') && page("document.querySelector('#root')?.children.length > 0")`).catch(() => false), 40).catch(() => false), 'HTTPS: dopo il riavvio la finestra passa a https e accetta il certificato di Wattly', await app.in('return win().webContents.getURL()'));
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
  await app.in('win().webContents.reload()');
  const q = await app.question('certificato', 'certificate');
  check(!(await app.in('return win().webContents.getTitle()')).includes('FALSO'), 'HTTPS: un altro certificato sull\'indirizzo di Wattly è rifiutato, e lo si dice', q.detail);
  impostor.close();
  impostor.closeAllConnections();
  app.proc.kill('SIGKILL');
  await app.exited;
}

/** Wattly.exe come arriva a chi installa: nome, funzioni spente, niente comandi da fuori. */
async function packaged() {
  const w = place('pacchetto', PORT + 4);
  const EXE = path.join(PROGRAM, 'electron', 'Wattly.exe');
  const data = fs.readFileSync(EXE);
  const at = data.indexOf('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX') + 34;
  check(data.toString('latin1', at, at + 9) === '010000001', 'Wattly.exe: funzioni che non servono spente', data.toString('latin1', at, at + 9));
  const info = spawnSync('powershell.exe', ['-NoProfile', '-Command', "$v = (Get-Item $env:EXE).VersionInfo; \"$($v.FileDescription)|$($v.ProductName)|$($v.ProductVersion)\"; Add-Type -A System.Drawing; [Drawing.Icon]::ExtractAssociatedIcon($env:EXE).ToBitmap().GetPixel(16, 16).Name"], { env: { ...process.env, EXE }, encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  const { version } = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  check(info[0] === `Wattly|Wattly|${version}` && info.length === 2, 'Wattly.exe: nome e versione nelle proprietà', info.join(' '));
  const left = fs.readdirSync(path.join(PROGRAM, 'electron', 'locales')).concat(fs.readdirSync(path.join(PROGRAM, 'electron', 'resources')));
  check(left.join() === 'en-US.pak,it.pak,app' && ['LICENSE', 'LICENSES.chromium.html'].every((f) => fs.existsSync(path.join(PROGRAM, 'electron', f))), 'Wattly.exe: solo le lingue che servono, nessuna applicazione di prova, licenze presenti', left.join());

  const mark = path.join(w.LOCAL, 'entrato');
  const bad = path.join(w.LOCAL, 'entra.cjs');
  fs.writeFileSync(bad, `require('fs').appendFileSync(${JSON.stringify(mark)}, process.execPath + '\\n')`);
  const app = w.start([`--inspect=${PORT + 5}`, `--remote-debugging-port=${PORT + 6}`, '--solo-icona'], { exe: EXE, first: [], extra: { NODE_OPTIONS: `--require ${bad.replaceAll('\\', '/')}`, ELECTRON_RUN_AS_NODE: '1' } });
  await until('Wattly.exe acceso', w.health);
  await pause(1000);
  const listening = (port) => new Promise((r) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => { r(false); }); });
  check(!(await listening(PORT + 5)) && !(await listening(PORT + 6)), 'Wattly.exe: --inspect e --remote-debugging-port non aprono niente');
  // Il server è un `node` normale e NODE_OPTIONS lo riguarda: conta che non sia entrato in Wattly.exe
  check(!(fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : '').includes('Wattly.exe'), 'Wattly.exe: NODE_OPTIONS non ci carica codice');
  const from = Date.now();
  const command = await w.script('--chiudi');
  const end = await app.exited;
  check(command.code === 0 && end.code === 0 && await w.off(), `Wattly.exe: l'installatore lo chiude in ${seconds(from, end.at)}`, JSON.stringify([command.code, end.code]));
  // Aggiornamento: nessun file resta occupato
  fs.renameSync(EXE, `${EXE}.prima`);
  fs.renameSync(`${EXE}.prima`, EXE);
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
  const all = { everyDay, problems, certificate, packaged };
  await Promise.all(Object.entries(all).filter(([n]) => !process.env.PROVA || process.env.PROVA === n).map(([name, fn]) => fn().catch((e) => { check(false, `${name}: prova interrotta`, e.stack); })));
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  for (const p of running) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  for (const d of ['server', 'web']) try { fs.unlinkSync(path.join(PROGRAM, d)); } catch { /* non creato */ }
  await removeData(ROOT);
}
console.log(t.ok ? 'FINESTRA E2E: TUTTO OK' : 'FINESTRA E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
// Una prova interrotta può lasciare in ascolto i server finti: non si aspettano
setTimeout(() => { process.exit(); }, 500).unref();
