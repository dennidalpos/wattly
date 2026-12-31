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
  // Come lo legge uno screen reader: senza le parti decorative (es. le iniziali al posto del logo)
  const spoken = (el) => {
    if (!el.querySelector('[aria-hidden="true"]')) return el.textContent;
    const copy = el.cloneNode(true);
    for (const e of copy.querySelectorAll('[aria-hidden="true"]')) e.remove();
    return copy.textContent;
  };
  const name = (el) => norm(el.getAttribute('aria-label') || spoken(el));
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
    /** Testi visibili sotto il contrasto minimo (4,5:1; 3:1 se grandi), con il fondo vero dietro a ognuno. */
    lowContrast: () => {
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const cache = new Map();
      const rgba = (color) => {
        if (!cache.has(color)) {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          cache.set(color, [r, g, b, a / 255]);
        }
        return cache.get(color);
      };
      const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
      const light = (c) => [0.2126, 0.7152, 0.0722].reduce((s, w, i) => { const v = c[i] / 255; return s + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
      const bad = new Map();
      for (const el of all('*')) {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.closest('svg, .sr-only, :disabled, option, [data-text-layer], [data-ocr-layer]')) continue;
        const layers = [];
        let skip = false;
        for (let e = el; e; e = e.parentElement) {
          const s = getComputedStyle(e);
          // Fondi con immagini e parti sbiadite di proposito non si misurano così
          if (s.backgroundImage !== 'none' || Number(s.opacity) < 1) { skip = true; break; }
          layers.push(rgba(s.backgroundColor));
          if (layers.at(-1)[3] === 1) break;
        }
        if (skip) continue;
        const back = layers.reduceRight((under, top) => over(top, under), [255, 255, 255, 1]);
        const style = getComputedStyle(el);
        const [a, b] = [light(over(rgba(style.color), back)), light(back)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        const size = parseFloat(style.fontSize);
        const min = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        if (ratio < min - 0.02) bad.set(`${el.className}`, `"${norm(el.textContent).slice(0, 30)}" ${ratio.toFixed(1)}:1 (${el.className})`);
      }
      return [...bad.values()];
    },
    choose: (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
}

export async function openBrowser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_browser_'));
  // Da un prompt amministratore Edge e Chrome si rilanciano senza quei diritti: il processo avviato qui finirebbe subito e la pulizia non troverebbe l'altro
  const proc = spawn(findBrowser(), [
    '--do-not-de-elevate', '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--lang=it-IT', 'about:blank'
  ], { stdio: 'ignore' });
  const cleanup = async () => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
    await sleep(300);
    // Il browser può tenere aperto un file ancora per un attimo: la prova va avanti, e alla fine la verifica completa riprova a eliminare la cartella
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
  const closed = () => ws.readyState !== WebSocket.OPEN;
  /** Sessioni delle pagine il cui processo è caduto: il browser resta collegato ma non risponde più ai loro comandi. */
  const crashed = new Set();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    // A connessione chiusa ws.send scarta il messaggio senza errore: la risposta non arriverebbe mai
    if (closed()) { reject(new Error('browser chiuso')); return; }
    if (crashed.has(sessionId)) { reject(new Error('pagina del browser caduta')); return; }
    const id = ++seq;
    waiting.set(id, { resolve, reject, method, sessionId });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  /** Pagina con cookie e memoria propri (come una finestra in incognito); con `beside` è un'altra scheda di quella pagina, con lo stesso accesso. */
  async function newPage({ width = 1920, height = 1080, scale = 1, mobile = false, beside } = {}) {
    const browserContextId = beside?.contextId ?? (await send('Target.createBrowserContext')).browserContextId;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (method, params) => send(method, params, sessionId);
    /** Errori JavaScript non gestiti e scritti in console da quando la pagina è aperta. */
    const errors = [];
    /** Richieste al server ancora senza risposta. */
    const pending = new Map();
    listeners.set(sessionId, ({ method, params }) => {
      if (method === 'Inspector.targetCrashed') {
        crashed.add(sessionId);
        for (const [id, w] of waiting) if (w.sessionId === sessionId) { waiting.delete(id); w.reject(new Error('pagina del browser caduta')); }
      }
      // Una pagina nuova annulla le richieste di quella prima, non sempre con un avviso
      if (method === 'Network.requestWillBeSent' && params.type === 'Document') pending.clear();
      if (method === 'Network.requestWillBeSent' && params.request.url.startsWith('http')) pending.set(params.requestId, params.request.url);
      if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') pending.delete(params.requestId);
      if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      // Avviso del browser "uscire senza salvare?": la prova che ricarica la pagina ha già deciso
      // Se il browser si chiude intanto, l'errore arriva già dai comandi della prova
      if (method === 'Page.javascriptDialogOpening') cmd('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    });
    await cmd('Page.enable');
    await cmd('Network.enable');
    // Le prove non chiedono nulla a siti esterni: le immagini della mappa restano vuote
    await cmd('Network.setBlockedURLs', { urls: ['*openstreetmap.org*'] });
    await cmd('Runtime.enable');
    await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `(${pageHelpers})()` });

    const page = {
      contextId: browserContextId,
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
          try { v = await page.eval(expression); } catch (e) { if (closed() || crashed.has(sessionId) || Date.now() > end) throw e; }
          if (v) return v;
          if (Date.now() > end) {
            const seen = await page.eval("location.pathname + ' | ' + (document.querySelector('dialog[open], main') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 300)").catch((e) => e.message);
            throw new Error(`non trovato in ${timeout / 1000} s: ${what}\n     pagina: ${seen}\n     richieste in attesa: ${[...pending.values()].join(', ') || 'nessuna'}`);
          }
          await sleep(60);
        }
      },
      see: (text, timeout) => page.until(`__t.text().includes(${JSON.stringify(text)})`, `testo "${text}"`, timeout),
      async goto(url) {
        // Con la sola àncora diversa il browser terrebbe la pagina di prima: qui la si vuole appena aperta
        if (url.includes('#') && await page.eval('location.href.split("#")[0]') === url.split('#')[0]) await cmd('Page.navigate', { url: 'about:blank' });
        await cmd('Page.navigate', { url });
        await page.settled();
      },
      async reload() {
        await cmd('Page.reload');
        await sleep(100);
        await page.settled();
      },
      /** Pagina caricata (oltre la schermata di avvio), risposte arrivate, nessuna riga animata e contenuto fermo, anche se il server è lento. */
      async settled() {
        await page.until("document.readyState === 'complete' && window.__t && document.querySelector('#root')?.children.length > 0 && !document.querySelector('.animate-pulse') && !/^(Avvio|Starting)…$/.test(document.querySelector('#root').innerText.trim())", 'pagina caricata', 30000);
        let before = '';
        for (const end = Date.now() + 15000; Date.now() < end;) {
          const now = await page.eval("location.href + document.body.innerHTML.length + !!document.querySelector('.animate-pulse')");
          if (now === before && !pending.size && now.endsWith('false')) return;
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
        const focusField = async () => {
          await page.eval(`(() => { const e = ${find}; e.scrollIntoView?.({ block: 'center' }); e.focus(); e.select?.(); })()`);
          await page.until(`(() => { const e = ${find}; return !!e && document.activeElement === e; })()`, `focus "${label}"`, 5000);
        };
        await focusField();
        if (value === '') await page.press('Delete');
        else {
          await cmd('Input.insertText', { text: value });
          // Alcuni campi (es. etichette con virgola) svuotano il testo subito dopo l'inserimento
          if (!/[,;]/.test(value)) {
            const hasText = `(() => { const e = ${find}; return !!e && e.value !== ''; })()`;
            const ok = await page.until(hasText, `testo "${label}"`, 1000).then(() => true, () => false);
            if (!ok) {
              await focusField();
              await cmd('Input.insertText', { text: value });
            }
          }
        }
      },
      async choose(label, value) {
        const find = `__t.field(${JSON.stringify(label)})`;
        await page.until(`!!${find}`, `scelta "${label}"`);
        await page.eval(`__t.choose(${find}, ${JSON.stringify(value)})`);
      },
      /** Sceglie file veri in un campo di caricamento, anche nascosto dietro un pulsante. */
      async upload(selector, files) {
        const { result } = await cmd('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
        if (!result.objectId) throw new Error(`campo file non trovato: ${selector}`);
        await cmd('DOM.setFileInputFiles', { objectId: result.objectId, files });
      },
      async press(key, { ctrl = false } = {}) {
        const code = { Tab: 9, Enter: 13, Escape: 27, Delete: 46, ArrowDown: 40 }[key] ?? key.toUpperCase().charCodeAt(0);
        const base = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers: ctrl ? 2 : 0 };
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
