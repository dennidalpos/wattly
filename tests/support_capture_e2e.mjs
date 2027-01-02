// Prova E2E del sistema integrato di screenshot, annotazioni (stile Lightshot) e bozza email multi-screen.
// Dati inventati, appunti simulati (gli appunti veri non vengono toccati). Prima va compilata l'interfaccia (npm run build).
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from './browser.mjs';
import { adminSession, APP, checker, removeData, requireServer, startOrderly, tempDataDir } from './helpers.mjs';

const PORT = 3477;
const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_support_', { withTemplates: true });
const c = checker();
const { check } = c;
const { createCanvas } = requireServer('@napi-rs/canvas');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function makeSamplePng(width, height, color, label) {
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#ffffff';
  g.font = 'bold 28px sans-serif';
  g.fillText(label, 24, 64);
  return canvas.toBuffer('image/png');
}

const srv = startOrderly(DATA, PORT);
let browser;

try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  browser = await openBrowser();
  await adminSession(srv.base, 'Supporto/1.0');

  const p = await browser.newPage({ width: 1920, height: 1080 });
  await p.signIn(srv.base, 'admin', PASSWORD);

  // Mock degli appunti per verificare la copia HTML+immagini e solo testo senza toccare gli appunti del sistema
  await p.eval(`
    window.__clip = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items) => {
          const entry = {};
          for (const item of items) {
            for (const type of item.types) {
              const blob = await item.getType(type);
              entry[type] = await blob.text();
            }
          }
          window.__clip.push(entry);
        },
        writeText: async (text) => { window.__clip.push({ 'text/plain': text }); }
      }
    });
    true;
  `);

  // La bozza si apre dal menu utente, anche su PC: nella barra il pulsante non c'è più
  check(await p.eval("![...document.querySelectorAll('.app-topbar button')].some((b) => !b.closest('[popover]') && /Segnala|Aspetto/.test(b.getAttribute('aria-label') || ''))"), 'barra senza i pulsanti Segnala problema e Aspetto');
  const fromUserMenu = async () => {
    await p.click('button', 'Utente: ');
    await p.until("!!document.querySelector('.app-topbar [popover]:popover-open')", 'menu utente aperto');
    await p.click('button', 'Segnala problema / Screenshot');
  };
  await fromUserMenu();
  await p.until("!!document.querySelector('dialog[open] [data-email-preview]')", 'modale supporto aperto');
  check(await p.eval("document.querySelector('dialog[open]').textContent.includes('Anteprima bozza email')"), 'modale bozza email aperto dal menu utente');

  // La cattura non deve riprendere il menu: lo schermo è finto e annota cosa c'è di aperto quando lo si chiede
  await p.eval(`
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.__atCapture = document.querySelectorAll('[popover]:popover-open').length;
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const g = canvas.getContext('2d');
      const stream = canvas.captureStream(30);
      const draw = setInterval(() => g.fillRect(0, 0, 640, 360), 30);
      setTimeout(() => clearInterval(draw), 3000);
      return stream;
    };
    true;
  `);
  await p.click('button', 'Cattura schermo');
  await p.until('window.__atCapture !== undefined', 'cattura richiesta');
  check(await p.eval('window.__atCapture === 0'), 'cattura dal menu utente su PC: il menu è chiuso e non finisce nell\'immagine');
  await p.until("!!document.querySelector('[data-support-overlay]') && !document.querySelector('dialog[open] [data-email-preview]')", 'ritaglio aperto');
  await p.press('Escape');
  await p.until("!!document.querySelector('dialog[open] [data-email-preview]')", 'ritorno alla bozza');

  // Aggiunge due immagini simulate tramite il campo file nascosto (simulando upload/cattura)
  const img1 = makeSamplePng(640, 360, '#1e3a8a', 'Screen 1');
  const img2 = makeSamplePng(640, 360, '#065f46', 'Screen 2');
  const addImage = async (buf, name) => {
    const b64 = buf.toString('base64');
    await p.eval(`(() => {
      const bin = atob(${JSON.stringify(b64)});
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const file = new File([arr], ${JSON.stringify(name)}, { type: 'image/png' });
      const input = document.querySelector('dialog[open] input[type="file"]');
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
  };

  // Primo screen: apre l'editor annotazioni, disegna una freccia, un riquadro, un oscuramento e un commento
  await addImage(img1, 'screen1.png');
  await p.until("!!document.querySelector('dialog[open] canvas')", 'editor annotazioni aperto');

  const drawDrag = async (x1Pct, y1Pct, x2Pct, y2Pct) => {
    const box = await p.eval("(() => { const r = document.querySelector('dialog[open] canvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()");
    const sx = box.x + box.w * x1Pct;
    const sy = box.y + box.h * y1Pct;
    const ex = box.x + box.w * x2Pct;
    const ey = box.y + box.h * y2Pct;
    await p.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', clickCount: 1 });
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ex, y: ey, button: 'left', buttons: 1 });
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ex, y: ey, button: 'left', clickCount: 1 });
    await sleep(100);
  };

  await drawDrag(0.15, 0.2, 0.55, 0.55); // Freccia (default)
  await p.click('button', 'Riquadro');
  await drawDrag(0.5, 0.2, 0.85, 0.6);
  await p.click('button', 'Oscura dati');
  await drawDrag(0.1, 0.7, 0.45, 0.9);
  const covered = await p.eval(`(() => { const c = document.querySelector('dialog[open] canvas'); const d = c.getContext('2d').getImageData(c.width * 0.15, c.height * 0.74, c.width * 0.25, c.height * 0.12).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add([d[i], d[i + 1], d[i + 2], d[i + 3]].join()); return [...s].slice(0, 5).join(' | '); })()`);
  check(covered === '15,23,42,255', 'oscura dati: un solo colore pieno, sotto non si legge nulla', covered);
  await p.click('button', 'Commento');
  const pt = await p.eval("(() => { const r = document.querySelector('dialog[open] canvas').getBoundingClientRect(); return { x: r.x + r.width * 0.65, y: r.y + r.height * 0.35 }; })()");
  await p.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await p.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await p.until("!!document.querySelector('dialog[open] input[placeholder*=\"commento\"]')", 'barra commento aperta');
  await p.eval(`(() => {
    const inp = document.querySelector('dialog[open] input[placeholder*="commento"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'Pulsante fuori posto');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await p.click('button', 'Inserisci nota');
  await p.until("document.querySelector('dialog[open]').textContent.includes('4 annotazioni')", '4 annotazioni registrate');
  check(await p.eval("document.querySelector('dialog[open]').textContent.includes('4 annotazioni')"), 'editor canvas: freccia, riquadro, oscuramento e commento applicati');

  await p.click('button', 'Salva nella bozza');
  await p.until("!!document.querySelector('dialog[open] [data-email-preview]')", 'ritorno alla bozza');

  // Secondo screen
  await addImage(img2, 'screen2.png');
  await p.until("!!document.querySelector('dialog[open] canvas')", 'editor aperto per screen 2');
  await drawDrag(0.2, 0.25, 0.75, 0.7);
  // Un commento scritto e non ancora inserito non si perde salvando
  await p.click('button', 'Commento');
  for (const type of ['mousePressed', 'mouseReleased']) await p.cmd('Input.dispatchMouseEvent', { type, ...await p.eval("(() => { const r = document.querySelector('dialog[open] canvas').getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.5 }; })()"), button: 'left', clickCount: 1 });
  await p.until("!!document.querySelector('dialog[open] input[placeholder*=\"commento\"]')", 'barra commento aperta');
  await p.cmd('Input.insertText', { text: 'Commento in sospeso' });
  await p.click('button', 'Salva nella bozza');
  await p.until("document.querySelectorAll('dialog[open] [data-email-preview] img').length === 2", '2 screen nell\'anteprima email');
  check(await p.eval("document.querySelectorAll('dialog[open] [data-email-preview] img').length") === 2, 'anteprima email mostra entrambi gli screenshot');

  await p.eval("document.querySelectorAll('dialog[open] li button[title*=\"annotazioni\"]')[1].click()");
  await p.until("!!document.querySelector('dialog[open] canvas')", 'editor riaperto');
  check(await p.eval("document.querySelector('dialog[open]').textContent.includes('2 annotazioni')"), 'commento scritto e non inserito: salvato con lo screenshot');
  await p.click('button', 'Annulla');
  await p.until("!!document.querySelector('dialog[open] [data-email-preview]')", 'ritorno alla bozza');

  // Compila descrizione e copia bozza completa (HTML + testo)
  await p.eval(`(() => {
    const ta = document.querySelector('dialog[open] textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Descrizione di prova multi-screen');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await p.click('button', 'Copia bozza completa');
  await p.until('window.__clip.length === 1', 'bozza copiata negli appunti');

  const clip = await p.eval('window.__clip[0]');
  const html = String(clip['text/html'] || '');
  const plain = String(clip['text/plain'] || '');
  const imgMatches = html.match(/src="data:image\/png;base64,/g) || [];
  check(
    imgMatches.length === 2 &&
      html.includes('Descrizione di prova multi-screen') &&
      html.includes('Area ripresa:') &&
      plain.includes('Dettagli tecnici') &&
      plain.includes('Descrizione di prova multi-screen'),
    'copia bozza completa: text/html contiene 2 PNG + specifiche, text/plain contiene testo e dettagli tecnici',
    `imgs=${imgMatches.length} html=${html.length} plain=${plain.length}`
  );

  // La bozza resta dopo la chiusura, e il menu utente dice quanti screenshot ha
  await p.click('button', 'Chiudi');
  await p.until("!document.querySelector('dialog[open]')", 'modale chiuso');
  check(await p.eval("document.body.textContent.includes('Bozza (2)')"), 'pillola flottante e bozza persistono alla chiusura');
  await p.click('button', 'Utente: ');
  await p.until("!!document.querySelector('.app-topbar [popover]:popover-open')", 'menu utente aperto');
  check(await p.eval("[...document.querySelectorAll('.app-topbar [popover]:popover-open button')].find((b) => b.textContent.includes('Segnala problema'))?.querySelector('strong')?.textContent === '2'"), 'menu utente: numero degli screenshot in bozza');
  await p.eval("[...document.querySelectorAll('.app-topbar [popover]:popover-open button')].find((b) => b.textContent.includes('Segnala problema')).click(); true");
  await p.click('button', 'Svuota bozza');
  const asked = await p.until("!!document.querySelector('dialog[role=alertdialog]')", 'domanda', 3000).catch(() => false);
  check(asked, 'svuota bozza: chiede prima');
  if (asked) await p.eval("[...document.querySelectorAll('dialog[role=alertdialog] button')].find((b) => b.textContent.trim() === 'Svuota bozza').click(); true");
  check(await p.until("!!__t.button('Scarica testo')", 'solo testo', 3000).catch(() => false), 'bozza senza screenshot: si scarica il testo');
  check(p.errors.length === 0, 'nessun errore JavaScript nella pagina', p.errors.join(' | '));
} catch (e) {
  check(false, 'prova interrotta', e.message);
} finally {
  await browser?.close();
  await srv.stop();
  await sleep(300);
  await removeData(DATA);
}

console.log(c.ok ? 'SUPPORTO SCREENSHOT E2E: TUTTO OK' : 'SUPPORTO SCREENSHOT E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
