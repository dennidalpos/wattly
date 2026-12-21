// Browser senza finestra per la prova dell'interfaccia e per le schermate del README: Edge o Chrome già installato,
// comandato con il protocollo DevTools. Nessuna dipendenza, profilo temporaneo cancellato alla fine.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBrowser } from '../server/src/pdf/build-moduli-v3.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Funzioni eseguite nella pagina: cercano solo tra gli elementi visibili e, con una finestra aperta, solo dentro di essa. */
function pageHelpers() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
  const root = () => [...document.querySelectorAll('dialog[open]')].pop() || document;
  const all = (css) => [...root().querySelectorAll(css)].filter(visible);
  const name = (el) => norm(el.getAttribute('aria-label') || el.textContent);
  const best = (list, text) => list.find((e) => name(e) === text) || list.find((e) => name(e).startsWith(text));
  window.__t = {
    text: () => norm(document.body.innerText),
    button: (text) => best(all('button'), text),
    link: (text) => best(all('a'), text),
    css: (sel) => all(sel)[0],
    field: (label) => {
      const l = best(all('label'), label);
      return (l && (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input,select,textarea')))
        || all('input,select,textarea').find((e) => e.getAttribute('aria-label') === label);
    },
    point: (el) => {
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    choose: (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
}

export async function openBrowser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_browser_'));
  const proc = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--lang=it-IT', 'about:blank'
  ], { stdio: 'ignore' });
  const cleanup = async () => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
    await sleep(300);
    // Il browser può tenere aperto un file ancora per un attimo: una cartella temporanea rimasta non è un errore
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* resta tra i file temporanei */ }
  };

  let ws;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    let address = '';
    for (let i = 0; i < 150 && !address; i++) {
      const lines = fs.existsSync(portFile) ? fs.readFileSync(portFile, 'utf8').split('\n') : [];
      if (lines[1]) address = `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`;
      else await sleep(200);
    }
    if (!address) throw new Error('browser non avviato');
    ws = new WebSocket(address);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('browser non raggiungibile')); });
  } catch (e) {
    await cleanup();
    throw e;
  }

  let seq = 0;
  const waiting = new Map();
  const listeners = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id) {
      const w = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) w?.reject(new Error(`${w.method}: ${msg.error.message}`)); else w?.resolve(msg.result);
    } else listeners.get(msg.sessionId)?.(msg);
  };
  ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('browser chiuso')); waiting.clear(); };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  /** Pagina con cookie e memoria propri (come una finestra in incognito). */
  async function newPage({ width = 1280, height = 800, scale = 1, mobile = false } = {}) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (method, params) => send(method, params, sessionId);
    /** Errori JavaScript non gestiti e scritti in console da quando la pagina è aperta. */
    const errors = [];
    listeners.set(sessionId, ({ method, params }) => {
      if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      // Avviso del browser "uscire senza salvare?": la prova che ricarica la pagina ha già deciso
      if (method === 'Page.javascriptDialogOpening') void cmd('Page.handleJavaScriptDialog', { accept: true });
    });
    await cmd('Page.enable');
    await cmd('Runtime.enable');
    await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(${pageHelpers})()` });

    const page = {
      errors,
      cmd,
      size: (w, h, s = 1, m = false) => cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: s, mobile: m }),
      async eval(expression) {
        const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      /** Aspetta che l'espressione sia vera; `what` finisce nel messaggio di errore. */
      async until(expression, what = expression, timeout = 15000) {
        const end = Date.now() + timeout;
        for (;;) {
          let v;
          // Durante un cambio di pagina il contesto sparisce per un attimo
          try { v = await page.eval(expression); } catch (e) { if (Date.now() > end) throw e; }
          if (v) return v;
          if (Date.now() > end) throw new Error(`non trovato in ${timeout / 1000} s: ${what}`);
          await sleep(60);
        }
      },
      see: (text) => page.until(`__t.text().includes(${JSON.stringify(text)})`, `testo "${text}"`),
      async goto(url) {
        await cmd('Page.navigate', { url });
        await page.settled();
      },
      async reload() {
        await cmd('Page.reload');
        await sleep(100);
        await page.settled();
      },
      /** Pagina caricata, dati arrivati (nessuna riga animata) e contenuto fermo. */
      async settled() {
        await page.until("document.readyState === 'complete' && window.__t && document.querySelector('#root')?.children.length > 0 && !document.querySelector('.animate-pulse')", 'pagina caricata');
        let before = '';
        for (let i = 0; i < 40; i++) {
          const now = await page.eval('location.href + document.body.innerHTML.length');
          if (now === before) return;
          before = now;
          await sleep(120);
        }
      },
      /** Clic vero del mouse su un pulsante, un link o un selettore CSS. */
      async click(kind, text) {
        const find = `__t.${kind}(${JSON.stringify(text)})`;
        await page.until(`!!${find}`, `${kind} "${text}"`);
        // Un menu o un pannello che sta entrando si muove: si clicca quando è fermo
        let at = await page.eval(`__t.point(${find})`);
        for (let i = 0; i < 40; i++) {
          await sleep(50);
          const now = await page.eval(`__t.point(${find})`);
          const still = now.x === at.x && now.y === at.y;
          at = now;
          if (still) break;
        }
        for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      },
      /** Scrive in un campo, sostituendo quello che c'è. */
      async fill(label, value) {
        const find = `__t.field(${JSON.stringify(label)})`;
        await page.until(`!!${find}`, `campo "${label}"`);
        await page.eval(`(() => { const e = ${find}; e.focus(); e.select?.(); })()`);
        if (value === '') await page.press('Delete');
        else await cmd('Input.insertText', { text: value });
      },
      async choose(label, value) {
        const find = `__t.field(${JSON.stringify(label)})`;
        await page.until(`!!${find}`, `scelta "${label}"`);
        await page.eval(`__t.choose(${find}, ${JSON.stringify(value)})`);
      },
      async press(key) {
        const code = { Enter: 13, Escape: 27, Delete: 46 }[key];
        const base = { key, code: key, windowsVirtualKeyCode: code };
        await cmd('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) });
        await cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      },
      async screenshot(file) {
        await page.eval('document.fonts.ready.then(() => true)');
        await sleep(300);
        const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
      /** Accesso dalla pagina iniziale, nella lingua indicata. */
      async signIn(base, user, password, lang = 'it') {
        await page.goto(base);
        await page.eval(`localStorage.setItem('wattly.lang', '${lang}'); localStorage.setItem('wattly.lang.pending', '1')`);
        await page.reload();
        await page.fill(lang === 'en' ? 'Username or email' : 'Utente o email', user);
        await page.fill('Password', password);
        await page.press('Enter');
        await page.until("!!document.querySelector('.app-sidebar nav')", 'accesso riuscito');
        await page.settled();
      }
    };
    await page.size(width, height, scale, mobile);
    return page;
  }

  return { newPage, async close() { ws.close(); await cleanup(); } };
}
