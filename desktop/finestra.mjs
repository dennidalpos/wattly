// Finestre di Wattly: mostrano solo le pagine del server acceso su questo PC. Nessuna istruzione del programma arriva alle pagine (nessun
// preload, nessun messaggio tra pagina e programma), quindi una pagina qui può fare quello che farebbe in un browser, e niente di più.
// Le altre regole: indirizzi esterni nel browser di Windows e solo di quattro tipi, nessun permesso oltre alla copia negli appunti e alla
// cattura dello schermo per lo screenshot integrato (solo questa origine),
// in HTTPS solo il certificato di questo server. Con modifiche non salvate Electron non chiude e non dice perché: qui lo si chiede.
import { app, BrowserWindow, dialog, Menu, nativeTheme, powerMonitor, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { text } from '../scripts/tieni-acceso.mjs';

/** Il lettore di PDF compreso in Chromium: mostra il documento in un riquadro con un indirizzo suo. */
const PDF_READER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
const OUTSIDE = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** Quanto si aspetta una pagina occupata prima di dire che non risponde. */
const PATIENCE_MS = 5000;
const LOG_LIMIT = 1_000_000;

/** Che cosa fa il server, come lo dicono l'icona e la pagina di attesa. */
export const STATE_WORDS = {
  starting: text('Wattly si sta avviando…', 'Wattly is starting…'),
  on: 'Wattly',
  restarting: text('Wattly si sta riavviando…', 'Wattly is restarting…'),
  stopped: text('Wattly è fermo', 'Wattly is stopped'),
  closing: text('Wattly si sta chiudendo: può volerci fino a un minuto', 'Wattly is closing: it can take up to a minute')
};
/**
 * Stato del server, suo indirizzo (`url`, resta anche mentre è spento: serve a riconoscere i collegamenti interni), impronta del suo
 * certificato in HTTPS, icona, cartella dei file della finestra.
 * @type {{ state: keyof typeof STATE_WORDS, url: string, certificate: string, icon: string, dir: string, onLastClosed: () => void }}
 */
const now = { state: 'starting', url: '', certificate: '', icon: '', dir: '', onLastClosed: () => {} };
const serverOn = () => now.state === 'on';
/** Richieste al server che non hanno ancora l'inizio della risposta: anche quelle che Chromium tiene in coda, o rimanda da solo se cade la connessione. */
const pending = new Set();
/**
 * Stato di ogni finestra aperta. `want` è quello che si sta per fare della pagina, finché non è fatto o si sceglie di restare.
 * @type {WeakMap<Electron.BrowserWindow, { waiting: boolean, asking: boolean, probing: boolean, forced: boolean, sure: boolean, leave: boolean, want: { closing: boolean, way: Way, go: () => void } | null, after: (() => void) | null, back: string, fresh: boolean, stay: () => void }>}
 */
const states = new WeakMap();
/** @type {Electron.BrowserWindow | null} */
let main = null;

// ---------------- Domande e avvisi ----------------

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Mette da parte un registro più lungo di `over`: la copia di prima resta accanto (avvio.prima.log). Si svuota e non si sposta, perché il
 * server può averlo aperto: scrive sempre in fondo, quindi riparte dall'inizio.
 */
export function putAside(name, over = LOG_LIMIT) {
  const file = path.join(now.dir, name);
  try {
    if (fs.statSync(file).size <= over) return;
    fs.copyFileSync(file, file.replace(/\.log$/, '.prima.log'));
    fs.truncateSync(file);
  } catch { /* non c'è ancora, o lo tiene occupato un altro programma: non è un motivo per non partire */ }
}

/** Una riga nel registro della finestra: un programma con le finestre non ha un posto dove scrivere. */
export function note(what) {
  if (!now.dir) return;
  putAside('finestra.log');
  try { fs.appendFileSync(path.join(now.dir, 'finestra.log'), `${new Date().toISOString()} ${what}\n`); } catch { /* disco pieno */ }
}

/** @type {AbortController | null} */
let shown = null;
/** Chiude la domanda aperta. */
export const dropQuestion = () => { shown?.abort(); };
export const questionOpen = () => shown !== null;
/**
 * Domanda o avviso in una finestra di Windows. Restituisce il pulsante scelto: Esc e la X valgono come l'ultimo. Una alla volta: se ne arriva un'altra, o si
 * chiude il programma, questa si chiude e restituisce -1. Non è la versione «Sync»: fermerebbe tutto il programma, e l'installatore non potrebbe più chiuderlo.
 * @param {{ message: string, detail?: string, buttons: string[], type?: 'none' | 'info' | 'warning' | 'error', safe?: boolean, parent?: Electron.BrowserWindow | null }} question
 */
export async function ask({ message, detail = '', buttons, type = 'info', safe = false, parent = main }) {
  dropQuestion();
  const mine = new AbortController();
  shown = mine;
  const last = buttons.length - 1;
  const options = { title: 'Wattly', message, detail, buttons, type, defaultId: safe ? last : 0, cancelId: last, noLink: true, signal: mine.signal };
  const over = parent && !parent.isDestroyed() && parent.isVisible() ? parent : null;
  if (over?.isMinimized()) over.restore();
  const { response } = await (over ? dialog.showMessageBox(over, options) : dialog.showMessageBox(options));
  if (shown === mine) shown = null;
  return mine.signal.aborted ? -1 : response;
}

// ---------------- Posizione e cose da ricordare ----------------

const memoryFile = () => path.join(now.dir, 'finestra.json');
/** @returns {{ bounds?: Electron.Rectangle, maximized?: boolean, explained?: boolean }} */
export function remembered() {
  try { return JSON.parse(fs.readFileSync(memoryFile(), 'utf8')) ?? {}; } catch { return {}; }
}
export function remember(more) {
  try { fs.writeFileSync(memoryFile(), JSON.stringify({ ...remembered(), ...more })); } catch (e) { note(e.message); }
}
export function rememberPlace() {
  if (main && !main.isDestroyed()) remember({ bounds: main.getNormalBounds(), maximized: main.isMaximized() });
}

/** L'ultima posizione, portata per intero dentro uno schermo che c'è ancora. */
function place() {
  const { bounds } = remembered();
  const known = bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite);
  const area = (known ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay()).workArea;
  const width = Math.min(known ? bounds.width : 1360, area.width);
  const height = Math.min(known ? bounds.height : 900, area.height);
  const inside = (at, from, room) => Math.round(Math.min(Math.max(at, from), from + room));
  return {
    width, height,
    x: inside(known ? bounds.x : area.x + (area.width - width) / 2, area.x, area.width - width),
    y: inside(known ? bounds.y : area.y + (area.height - height) / 2, area.y, area.height - height)
  };
}

// ---------------- Pagine ----------------

/** Sotto lo stato del server, nella pagina di attesa. */
const WAITING_DETAIL = {
  starting: text('La prima volta, o dopo un aggiornamento, può volerci qualche minuto.', 'The first time, or after an update, it can take a few minutes.'),
  restarting: text('Di solito bastano pochi secondi.', 'It usually takes a few seconds.'),
  stopped: text('Il motivo è scritto nell\'avviso.', 'The notice says why.')
};
/** Pagina di attesa: niente script, niente indirizzi, niente file. */
const waitingPage = () => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="${text('it', 'en')}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Wattly</title>
<style>:root{color-scheme:light dark}body{margin:0;height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;text-align:center;font:15px 'Segoe UI',sans-serif;background:light-dark(#f8fafc,#0f172a);color:light-dark(#334155,#cbd5e1)}
h1{margin:0;font-size:22px;font-weight:600}p{margin:0}i{width:34px;height:34px;border:4px solid light-dark(#cbd5e1,#334155);border-top-color:#0284c7;border-radius:50%;animation:g 1s linear infinite}@keyframes g{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){i{animation-duration:6s}}</style>
${now.state === 'stopped' ? '' : '<i></i>'}<h1 role="status">${serverOn() ? text('Apertura di Wattly…', 'Opening Wattly…') : STATE_WORDS[now.state]}</h1><p>${WAITING_DETAIL[now.state] ?? ''}</p></html>`)}`;

const stateOf = (w) => states.get(w) ?? follow(w);
const sameSite = (link) => { try { return now.url !== '' && new URL(link).origin === now.url; } catch { return false; } };

/** Mostra la pagina del server se risponde, altrimenti quella di attesa. */
function load(w) {
  const s = stateOf(w);
  s.waiting = !serverOn();
  // Una chiusura già chiesta vale anche per la pagina nuova: dimenticarla lascerebbe Esci e l'installatore ad aspettare per sempre
  if (!s.want?.closing) s.want = null;
  // Un caricamento fermato o non riuscito arriva anche a `did-fail-load`, che decide che cosa fare
  w.loadURL(serverOn() ? (sameSite(s.back) ? s.back : now.url) : waitingPage()).catch(() => undefined);
  if (serverOn()) s.back = '';
}

/** Che cosa fa adesso il server; quando risponde, con il suo indirizzo. Le pagine già aperte restano come sono, tranne se l'indirizzo è cambiato (da http a https). */
export function serverIs(state, url = now.url, certificate = now.certificate) {
  if (state === now.state && url === now.url) return;
  const moved = url !== now.url;
  Object.assign(now, { state, url, certificate });
  for (const w of BrowserWindow.getAllWindows()) {
    if (stateOf(w).waiting) load(w);
    else if (moved) void leavePage(w, false, () => { w.loadURL(url).catch(() => undefined); });
  }
}

/** La pagina risponde? Si richiede ogni mezzo secondo: se intanto la pagina cambia, la prima domanda resta senza risposta. */
async function answers(page) {
  for (const end = Date.now() + PATIENCE_MS; Date.now() < end;) {
    if (page.isDestroyed() || page.isCrashed()) return true;
    const yes = () => true;
    if (await Promise.race([page.mainFrame.executeJavaScript('0').then(yes, yes), wait(500)])) return true;
  }
  return false;
}

/** Domanda a chi sta usando questa finestra: vero se conferma. @param {Electron.BrowserWindow} w */
async function confirmOn(w, message, detail, yes, no) {
  const s = stateOf(w);
  s.asking = true;
  if (!w.isFocused()) w.show();
  const go = await ask({ type: 'warning', safe: true, parent: w, message, detail, buttons: [yes, no] }) === 0;
  s.asking = false;
  return go;
}

/** Che cosa si fa di una pagina che resta aperta. @typedef {'reload' | 'back' | 'forward'} Way */
/** Parole delle domande, secondo quello che si sta per fare: chiudere o `Way`. */
const LEAVING = {
  close: {
    if: text('Se chiudi', 'If you close'), lost: text('Chiudi senza salvare', 'Close without saving'),
    busyIf: text('Se chiudi lo stesso', 'If you close it anyway'), busy: text('Chiudi lo stesso', 'Close anyway')
  },
  reload: {
    if: text('Se la pagina si ricarica', 'If the page reloads'), lost: text('Ricarica senza salvare', 'Reload without saving'),
    busyIf: text('Se la ricarichi lo stesso', 'If you reload it anyway'), busy: text('Ricarica lo stesso', 'Reload anyway')
  },
  back: {
    if: text('Se torni indietro', 'If you go back'), lost: text('Torna indietro senza salvare', 'Go back without saving'),
    busyIf: text('Se torni indietro lo stesso', 'If you go back anyway'), busy: text('Torna indietro lo stesso', 'Go back anyway')
  },
  forward: {
    if: text('Se vai avanti', 'If you go forward'), lost: text('Vai avanti senza salvare', 'Go forward without saving'),
    busyIf: text('Se vai avanti lo stesso', 'If you go forward anyway'), busy: text('Vai avanti lo stesso', 'Go forward anyway')
  }
};

/**
 * Chiude (`closing`) o cambia la pagina, con `go`. A una pagina occupata Chromium concede un secondo, poi la toglie senza chiedere delle
 * modifiche non salvate: quindi prima si aspetta che risponda, e se non risponde lo si dice. @param {Electron.BrowserWindow} w
 * @param {boolean} closing @param {() => void} go @param {Way} [way]
 */
async function leavePage(w, closing, go, way = 'reload') {
  const s = stateOf(w);
  if (!s.want?.closing) s.want = { closing, way, go }; // chiudere vale più di ricaricare
  if (s.asking || s.probing) return;
  s.probing = true;
  const alive = await answers(w.webContents);
  s.probing = false;
  if (w.isDestroyed() || !s.want) return;
  if (alive) { s.want.go(); return; }
  note('Pagina che non risponde');
  if (!s.forced) {
    const words = LEAVING[s.want.closing ? 'close' : s.want.way];
    const sure = await confirmOn(w, text('La pagina non risponde', 'The page is not responding'),
      text(`Puoi aspettare che finisca quello che sta facendo. ${words.busyIf}, le modifiche non salvate vanno perse.`, `You can wait until it finishes what it is doing. ${words.busyIf}, unsaved changes are lost.`),
      words.busy, text('Aspetta', 'Wait'));
    if (w.isDestroyed()) return;
    // Senza più niente da fare: intanto la pagina è caduta e si è già riaperta
    if (!sure || !s.want) { s.want = null; s.stay(); return; }
  }
  if (s.want.closing) { w.destroy(); return; }
  // Una pagina bloccata non si ricarica e non si lascia: la si termina, e `render-process-gone` la riapre o va dove si era chiesto
  if (s.want.way === 'reload') s.back = w.webContents.getURL();
  else s.after = s.want.go;
  w.webContents.forcefullyCrashRenderer();
}

/**
 * Indietro o avanti nella cronologia, con le stesse attenzioni di una ricarica: la pagina di destinazione può essere un altro documento.
 * Tra le pagine di Wattly il documento resta lo stesso, e la domanda sulle modifiche la fa la pagina.
 * @param {Electron.BrowserWindow} w @param {'back' | 'forward'} way
 */
function travel(w, way) {
  const history = w.webContents.navigationHistory;
  if (way === 'back' ? !history.canGoBack() : !history.canGoForward()) return;
  void leavePage(w, false, () => { if (way === 'back') history.goBack(); else history.goForward(); }, way);
}

/** Fuori da Wattly, con il programma scelto in Windows. */
function openOutside(link) {
  let url;
  try { url = new URL(link); } catch { return; }
  if (!OUTSIDE.has(url.protocol)) return;
  shell.openExternal(url.href).catch(() => ask({
    type: 'warning', buttons: ['OK'],
    message: text('Windows non è riuscito ad aprire questo collegamento', 'Windows could not open this link'),
    detail: url.protocol === 'mailto:' || url.protocol === 'tel:' ? text('Forse manca un programma per la posta o per le telefonate.', 'A program for email or phone calls may be missing.') : ''
  }));
}

const SAFE = { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, navigateOnDragDrop: false, spellcheck: false };
/** @returns {Electron.BrowserWindowConstructorOptions} */
const look = () => ({
  title: 'Wattly', icon: now.icon, show: false, minWidth: 400, minHeight: 400, autoHideMenuBar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f172a' : '#f8fafc',
  // `plugins` è il lettore di PDF di Chromium
  webPreferences: { ...SAFE, plugins: true, devTools: !app.isPackaged }
});

/** Regole di ogni pagina, anche di quelle che si aprono da un'altra. @param {Electron.WebContents} page */
function guard(page) {
  page.on('will-attach-webview', (e) => { e.preventDefault(); });
  // Riquadri compresi: dentro la pagina stanno solo i documenti del server e quelli preparati dalla pagina stessa (blob:)
  page.on('will-frame-navigate', (e) => {
    if (sameSite(e.url)) return;
    if (!e.isMainFrame && (/^about:(blank|srcdoc)$/.test(e.url) || e.url.startsWith(PDF_READER))) return;
    e.preventDefault();
    if (e.isMainFrame) openOutside(e.url);
  });
  page.on('will-redirect', (e) => { if (!sameSite(e.url)) e.preventDefault(); });
  page.setWindowOpenHandler(({ url }) => {
    if (sameSite(url)) return { action: 'allow', overrideBrowserWindowOptions: { ...look(), width: 1000, height: 860 } };
    openOutside(url);
    return { action: 'deny' };
  });
  page.on('zoom-changed', (_e, way) => { zoom(page, way === 'in' ? 0.5 : -0.5); });
  page.on('context-menu', (_e, p) => {
    /** @type {Electron.MenuItemConstructorOptions[]} */
    const items = [];
    if (p.isEditable) items.push({ role: 'cut', label: text('Taglia', 'Cut'), enabled: p.editFlags.canCut });
    if (p.isEditable || p.selectionText.trim()) items.push({ role: 'copy', label: text('Copia', 'Copy'), enabled: p.editFlags.canCopy });
    if (p.isEditable) items.push({ role: 'paste', label: text('Incolla', 'Paste'), enabled: p.editFlags.canPaste }, { role: 'selectAll', label: text('Seleziona tutto', 'Select all') });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}

const zoom = (page, step) => { page.setZoomLevel(Math.min(5, Math.max(-3, step ? page.getZoomLevel() + step : 0))); };

// ---------------- Finestre ----------------

/** @param {Electron.BrowserWindow} w */
function follow(w) {
  /** @type {NonNullable<ReturnType<typeof states.get>>} */
  const s = { waiting: false, asking: false, probing: false, forced: false, sure: false, leave: false, want: null, after: null, back: '', fresh: true, stay: () => {} };
  states.set(w, s);
  const page = w.webContents;
  w.on('close', (e) => {
    if (w === main) rememberPlace();
    if (s.sure) { s.sure = false; return; }
    e.preventDefault();
    void leavePage(w, true, () => { s.sure = true; w.close(); });
  });
  // Pulsanti laterali del mouse: Chromium andrebbe indietro o avanti da solo, senza passare da `travel`
  page.on('before-mouse-event', (e, mouse) => {
    const button = String(mouse.button);
    if (button !== 'back' && button !== 'forward') return;
    e.preventDefault();
    if (mouse.type === 'mouseUp') travel(w, button);
  });
  // Un PDF preparato dalla pagina avrebbe per titolo un codice
  w.on('page-title-updated', (e) => { if (page.getURL().startsWith('blob:')) e.preventDefault(); });
  w.on('closed', () => { if (!BrowserWindow.getAllWindows().length) now.onLastClosed(); });
  page.on('did-navigate', (_e, url) => {
    s.leave = false;
    if (!s.asking && !s.probing) s.want = null;
    // «Indietro» non riporta alla pagina di attesa
    if (!sameSite(url)) s.fresh = true; else if (s.fresh) { s.fresh = false; page.navigationHistory.clear(); }
  });
  // Indietro o avanti dentro lo stesso documento: fatto, non resta niente da ripetere
  page.on('did-navigate-in-page', (_e, _url, isMainFrame) => {
    if (isMainFrame && s.want && !s.want.closing && s.want.way !== 'reload' && !s.asking && !s.probing) s.want = null;
  });
  page.on('will-prevent-unload', async (e) => {
    if (s.leave) { e.preventDefault(); return; }
    if (s.asking) return;
    const words = LEAVING[s.want?.closing ? 'close' : s.want?.way ?? 'reload'];
    const go = await confirmOn(w, text('Modifiche non salvate', 'Unsaved changes'),
      text(`Hai modificato dei dati senza salvarli. ${words.if}, le modifiche vanno perse.`, `You changed some data without saving. ${words.if}, the changes are lost.`),
      words.lost, text('Resta sulla pagina', 'Stay on the page'));
    if (w.isDestroyed()) return;
    if (!go) { s.want = null; s.stay(); return; }
    // Finché la pagina non ha finito con la richiesta di prima, Chromium ignora sia una nuova chiusura sia una ricarica. Per chiudere non serve
    // chiederglielo ancora; per ricaricare si aspetta che risponda
    if (s.want?.closing) { w.destroy(); return; }
    s.probing = true;
    await answers(page);
    s.probing = false;
    if (w.isDestroyed()) return;
    if (s.want?.closing) { w.destroy(); return; } // chiesto mentre si aspettava: che le modifiche si perdono è già stato accettato
    s.leave = true;
    if (s.want) s.want.go(); else page.reload();
  });
  // Server che si riavvia mentre si ricarica la pagina: si torna all'attesa e si riprova. -3 è un caricamento lasciato a metà di proposito
  page.on('did-fail-load', async (_e, code, reason, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || s.waiting) return;
    note(`Pagina non caricata: ${reason}`);
    // Un documento preparato dalla pagina dura poco: il suo indirizzo non tornerà a funzionare, riprovare non serve
    const expired = url.startsWith('blob:');
    if (expired && w !== main) {
      w.destroy();
      await ask({ type: 'warning', buttons: ['OK'], message: text('Questo documento non è più disponibile', 'This document is no longer available'), detail: text('Riaprilo dalla pagina di Wattly.', 'Open it again from the Wattly page.') });
      return;
    }
    s.waiting = true;
    s.back = expired ? '' : url;
    page.loadURL(waitingPage()).catch(() => undefined);
    // Certificato rifiutato: riprovare da soli non cambia niente
    if (code <= -200 && code > -300) {
      await ask({
        type: 'error', parent: w, buttons: [text('Riprova', 'Try again')], message: text('La pagina di Wattly non si apre', 'The page of Wattly does not open'),
        detail: text('Il certificato HTTPS non è quello del server acceso su questo PC. Se il messaggio torna, riavvia Wattly dall\'icona accanto all\'orologio.', 'The HTTPS certificate is not the one of the server running on this PC. If this message comes back, restart Wattly from the icon next to the clock.')
      });
    } else await wait(1000);
    // Con il server spento ci pensa `serverIs`, quando torna
    if (!w.isDestroyed() && s.waiting && serverOn()) load(w);
  });
  page.on('render-process-gone', (_e, { reason }) => {
    note(`Pagina caduta: ${reason}`);
    const { after } = s;
    s.after = null;
    if (reason !== 'clean-exit') setTimeout(() => { if (!w.isDestroyed()) { if (after) after(); else load(w); } }, 1000);
  });
  return s;
}

/** Porta in primo piano la finestra di Wattly, o la riapre. */
export function showMain() {
  /** @type {Electron.BrowserWindow} */
  let w;
  if (main && !main.isDestroyed()) w = main;
  else {
    w = new BrowserWindow({ ...look(), ...place() });
    main = w;
    if (remembered().maximized) w.maximize();
    load(w);
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

/** Chiude una finestra, anche se la pagina non risponde. Falso se c'erano modifiche non salvate e chi scrive ha scelto di restare. @param {Electron.BrowserWindow} w */
async function closeOne(w) {
  const s = stateOf(w);
  s.forced = true;
  // Una domanda già aperta riguarda altro (per esempio la pagina da ricaricare): si toglie, e si aspetta che sia finita
  for (; s.asking; await wait(50)) dropQuestion();
  if (w.isDestroyed()) return true;
  const closed = await new Promise((resolve) => {
    w.once('closed', () => { resolve(true); });
    s.stay = () => { resolve(false); };
    w.close();
  });
  s.forced = false;
  return closed;
}
/** Vero se si sono chiuse tutte. */
export async function closeAll() {
  for (const w of BrowserWindow.getAllWindows()) if (!(await closeOne(w))) return false;
  return true;
}

/**
 * Dopo che `serverIs` ha fermato le richieste nuove: finisce quando nessuna di quelle di prima può più partire, e il server può lasciare la
 * porta. A quelle lente (un salvataggio, un documento) si lascia il tempo di avere risposta; poi si toglie quello che è in coda.
 */
export async function requestsOver(limit) {
  for (const end = Date.now() + limit; pending.size && Date.now() < end;) await wait(20);
  if (!pending.size) return;
  note(`Richieste senza risposta alla chiusura del server: ${pending.size}`);
  await session.defaultSession.closeAllConnections();
}

/** Prima di aprire la prima finestra. */
export function prepare({ icon, dir, onLastClosed }) {
  Object.assign(now, { icon, dir, onLastClosed });
  putAside('finestra.log', 0);
  app.on('web-contents-created', (_e, page) => { guard(page); });
  app.on('browser-window-created', (_e, w) => { setImmediate(() => { if (!w.isDestroyed() && !states.has(w)) { follow(w); w.show(); } }); });

  app.on('certificate-error', (e, _page, url, _error, certificate, done) => {
    // «AA:BB:…» detto dal server; Electron scrive la stessa impronta come «sha256/<base64>»
    const ours = now.certificate && `sha256/${Buffer.from(now.certificate.replaceAll(':', ''), 'hex').toString('base64')}`;
    if (!ours || certificate.fingerprint !== ours || !sameSite(url)) return;
    e.preventDefault();
    done(true);
  });

  const s = session.defaultSession;
  // getDisplayMedia chiede 'display-capture' qui prima di arrivare a setDisplayMediaRequestHandler: senza, lo screenshot non parte mai
  const allowed = (what, from) => (what === 'clipboard-sanitized-write' || what === 'display-capture') && sameSite(from);
  s.setPermissionRequestHandler((_page, what, done, details) => { done(allowed(what, details.requestingUrl)); });
  s.setPermissionCheckHandler((_page, what, from) => allowed(what, from));
  // Cattura della finestra corrente per la funzione integrata di screenshot e supporto (solo dalla stessa origine di Wattly)
  s.setDisplayMediaRequestHandler((req, done) => {
    if (sameSite(req.securityOrigin) && req.frame) done({ video: req.frame });
    else done({});
  });
  // Con il server spento la sua porta può prenderla un altro programma: non deve ricevere né le pagine né l'accesso di chi usa Wattly
  s.webRequest.onBeforeRequest(({ id, url }, done) => {
    const toServer = /^(http|ws)s?:/.test(url);
    if (toServer && serverOn()) pending.add(id);
    done({ cancel: toServer && !serverOn() });
  });
  const over = (/** @type {{ id: number }} */ { id }) => { pending.delete(id); };
  s.webRequest.onResponseStarted(over);
  s.webRequest.onCompleted(over);
  s.webRequest.onErrorOccurred(over);
  // Senza un percorso scelto qui, Electron chiede dove salvare
  s.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({ title: text('Salva il file', 'Save the file') });
    item.once('done', (_e2, state) => {
      if (state === 'interrupted') void ask({ type: 'warning', buttons: ['OK'], message: text('Il file non è stato salvato', 'The file was not saved'), detail: item.getFilename() });
    });
  });

  // Rileva l'attività globale su tutto il PC (senza preload né canali IPC verso il programma) per riaccendere la vista oscurata
  let lastIdle = 0;
  const idleTimer = setInterval(() => {
    const visible = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible() && sameSite(w.webContents.getURL()) && !stateOf(w).waiting);
    if (!visible.length) return;
    let idle;
    try { idle = powerMonitor.getSystemIdleTime(); } catch { return; }
    if (idle < 2 || idle < lastIdle) {
      for (const w of visible) {
        w.webContents.mainFrame.executeJavaScript("window.dispatchEvent(new CustomEvent('wattly:pc-activity'))").catch(() => undefined);
      }
    }
    lastIdle = idle;
  }, 1000);
  idleTimer.unref?.();
  app.on('will-quit', () => { clearInterval(idleTimer); });

  const page = (/** @type {(p: Electron.WebContents) => void} */ fn) => (_item, w) => { if (w) fn(w.webContents); };
  const history = (/** @type {'back' | 'forward'} */ way) => (_item, w) => { if (w) travel(w, way); };
  const reload = (_item, w) => { if (w) void leavePage(w, false, () => { w.webContents.reload(); }); };
  // La barra compare con Alt; i tasti valgono sempre
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: text('&Pagina', '&Page'),
      submenu: [
        { label: text('Indietro', 'Back'), accelerator: 'Alt+Left', click: history('back') },
        { label: text('Avanti', 'Forward'), accelerator: 'Alt+Right', click: history('forward') },
        { label: text('Ricarica', 'Reload'), accelerator: 'F5', click: reload },
        { label: text('Ricarica', 'Reload'), accelerator: 'Ctrl+R', visible: false, click: reload },
        { type: 'separator' },
        { label: text('Stampa…', 'Print…'), accelerator: 'Ctrl+P', click: page((p) => { p.print(); }) },
        { type: 'separator' },
        { label: text('Chiudi la finestra', 'Close the window'), accelerator: 'Ctrl+W', role: 'close' }
      ]
    },
    {
      label: text('&Visualizza', '&View'),
      submenu: [
        { label: text('Ingrandisci', 'Zoom in'), accelerator: 'Ctrl+Plus', click: page((p) => { zoom(p, 0.5); }) },
        { label: text('Ingrandisci', 'Zoom in'), accelerator: 'Ctrl+numadd', visible: false, click: page((p) => { zoom(p, 0.5); }) },
        { label: text('Riduci', 'Zoom out'), accelerator: 'Ctrl+-', click: page((p) => { zoom(p, -0.5); }) },
        { label: text('Riduci', 'Zoom out'), accelerator: 'Ctrl+numsub', visible: false, click: page((p) => { zoom(p, -0.5); }) },
        { label: text('Dimensione normale', 'Normal size'), accelerator: 'Ctrl+0', click: page((p) => { zoom(p, 0); }) },
        { type: 'separator' },
        { label: text('Schermo intero', 'Full screen'), role: 'togglefullscreen', accelerator: 'F11' }
      ]
    }
  ]));
}
