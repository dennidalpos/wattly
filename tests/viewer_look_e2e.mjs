// Finestra di anteprima dei documenti, accesso con l'ultimo utente, velo per inattività, console del portale e scelta sul PDF generato:
// quello che si vede e si preme nel browser. Dati inventati, nessuna richiesta verso l'esterno. Prima va compilata l'interfaccia (npm run build).
// PROVA=velo (o parte di un altro titolo) esegue solo quella parte;
// SCHERMATE=<cartella> salva anche le immagini della finestra e del velo, a 390 e 1920 px, chiare e scure.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from './browser.mjs';
import { fakeHeic } from './heic.mjs';
import { addPortalModule, adminSession, APP, checker, MODULES_ON, removeData, requireServer, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const PORT = 3463;
const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_anteprima_', { withTemplates: true });
const c = checker();
const { check } = c;
const { createCanvas } = requireServer('@napi-rs/canvas');
const { PDFDocument } = requireServer('pdf-lib');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Immagine inventata: metà alta rossa, metà bassa blu. */
function picture(width, height) {
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  g.fillStyle = '#c00000'; g.fillRect(0, 0, width, height / 2);
  g.fillStyle = '#0000c0'; g.fillRect(0, height / 2, width, height / 2);
  return canvas.toBuffer('image/png');
}

const portal = addPortalModule(DATA, { name: 'Portale Prova' });
// Un aggiornamento in corso per chi si chiama «corre», con una riga nuova al secondo
fs.writeFileSync(path.join(DATA, 'moduli', 'lettore', 'index.js'), `import { sqlite } from 'wattly';
const from = Date.now();
export default { portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: (user) => {
  if (sqlite.prepare('SELECT username FROM users WHERE id = ?').get(user)?.username !== 'corre') return undefined;
  const n = 20 + Math.floor((Date.now() - from) / 1000);
  return { status: 'running', trigger: 'manuale', startedAt: new Date(from).toISOString(), finishedAt: null, currentStep: 'Lettura', log: Array.from({ length: n }, (_, i) => 'riga ' + i), result: { errors: [] } };
} } };`);

const srv = startOrderly(DATA, PORT, MODULES_ON);
let browser;
const pageOf = async (name, size) => { const p = await browser.newPage(size); await p.signIn(srv.base, name, PASSWORD); return p; };
/** Un errore in una parte non ferma le altre. */
const part = async (name, run) => { if (!name.includes(process.env.PROVA || '')) return; try { await run(); } catch (e) { check(false, name, e.message); } };
const shot = async (p, name) => { if (process.env.SCHERMATE) await p.screenshot(path.join(process.env.SCHERMATE, `${name}.png`)); };
const mouse = (p, type, x, y, more = {}) => p.cmd('Input.dispatchMouseEvent', { type, x, y, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }), ...more });
const BOX = "(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; })()";
const open = async (p, file) => {
  await p.click('button', `Anteprima ${file}`);
  await p.until("!!document.querySelector('dialog[open]')", 'anteprima aperta');
  if (!file.endsWith('.pdf')) await p.until("document.querySelector('dialog[open] img')?.getBoundingClientRect().width > 0", 'immagine disegnata');
};

try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  browser = await openBrowser();
  const A = await adminSession(srv.base, 'Anteprima/1.0');
  for (const username of ['corre', 'mara']) {
    await A.call('POST', '/api/users', { username, password: 'Provvisoria1', fullName: `Prova ${username}`, roleId: await roleId(A, 'agent') });
    await session(srv.base, 'Anteprima/1.0').login(username, 'Provvisoria1', PASSWORD);
  }
  const { client } = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'ANNA', modalitaContatto: 'APPUNTAMENTO' })).body;
  // Inventato: i modelli PDF dell'installazione su GitHub non ci sono
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 3; i++) pdf.addPage([595, 842]).drawText(`Pagina inventata ${i + 1}`, { x: 40, y: 780 });
  const files = { 'alta.png': picture(300, 1200), 'foto.heic': fakeHeic({ width: 160, height: 96 }), 'documento.pdf': Buffer.from(await pdf.save()) };
  const form = new FormData();
  form.append('clientId', String(client.id));
  for (const [name, bytes] of Object.entries(files)) form.append('files', new Blob([bytes]), name);
  const up = await A.call('POST', '/api/media/upload', form);
  if (up.status !== 201) throw new Error(`allegati: ${up.status} ${JSON.stringify(up.body)}`);
  const attachments = `${srv.base}/clienti/${client.id}/allegati`;

  await part('finestra di anteprima', async () => {
    const p = await pageOf('admin', { width: 1280, height: 600 });
    await p.goto(attachments);
    // Pagina più alta dello schermo e già scorsa
    await p.eval("document.querySelector('main').style.paddingTop = '2000px'; true");
    await p.eval("__t.point(__t.button('Anteprima alta.png')); true");
    const from = await p.eval('scrollY');
    await open(p, 'alta.png');
    const at = await p.eval(BOX);
    check(from > 1000 && await p.eval('scrollY') === from && at.y >= 0 && at.bottom <= 600, 'anteprima: si apre dove si sta guardando, senza spostare la pagina', `${from} → ${await p.eval('scrollY')} ${JSON.stringify(at)}`);
    const width = () => p.eval("document.querySelector('dialog[open] img').getBoundingClientRect().width");
    const widths = [await width()];
    await p.click('button', 'Riduci zoom'); await sleep(250); widths.push(await width());
    await p.click('button', '75%'); await p.click('button', 'Aumenta zoom'); await sleep(250); widths.push(await width());
    check(widths[1] < widths[0] && widths[0] < widths[2] && Math.abs(widths[2] / widths[0] - 1.25) < 0.05, 'anteprima: lo zoom parte da quello che si vede', widths.map(Math.round).join(' / '));
    const press = async (name, times) => { for (let i = 0; i < times; i++) { const b = `__t.button('${name}')`; if (await p.eval(`!!${b} && !${b}.disabled`)) await p.click('button', name); } };
    await press('Aumenta zoom', 20);
    check(await p.eval("!!__t.button('400%') && __t.button('Aumenta zoom').disabled"), 'anteprima: lo zoom si ferma a 400%');
    // Scorrendo si arriva a tutti e quattro i bordi
    const reach = await p.eval(`(() => { const img = document.querySelector('dialog[open] img'); let s = img.parentElement; while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement;
      s.scrollTo(0, 0); const a = img.getBoundingClientRect(), b = s.getBoundingClientRect(); return [a.left - b.left, a.top - b.top]; })()`);
    check(reach.every((v) => v >= 0), 'anteprima: con lo zoom si raggiunge l\'inizio dell\'immagine', reach.map(Math.round).join());
    await p.click('button', '400%');
    // Due clic veloci su un pulsante non ingrandiscono la finestra; sulla barra sì
    const point = await p.eval("__t.point(__t.button('Aumenta zoom'))");
    for (const n of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await mouse(p, type, point.x, point.y, { clickCount: n });
    await sleep(200);
    check(await p.eval("!!__t.button('Ingrandisci finestra') && !!__t.button('150%')"), 'anteprima: due clic veloci sullo zoom sono due passi di zoom, la finestra resta com\'è');
    await p.click('button', '1');
    await p.click('button', 'Ruota 90°'); await sleep(300);
    const inside = await p.eval("(() => { const i = document.querySelector('dialog[open] img').getBoundingClientRect(), d = document.querySelector('dialog[open]').getBoundingClientRect(); return i.width > i.height && i.left >= d.left && i.right <= d.right && i.top >= d.top && i.bottom <= d.bottom; })()");
    check(inside, 'anteprima: l\'immagine girata sta tutta nella finestra', JSON.stringify(await p.eval("(() => { const r = document.querySelector('dialog[open] img').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); })()")));

    // Copia: l'immagine com'è sullo schermo. Gli appunti veri non si toccano
    await p.eval(`window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async ([item]) => { const b = await createImageBitmap(await item.getType('image/png')); __copied.push([b.width, b.height].join('x')); }, writeText: async (t) => { __copied.push(t); } } }); true`);
    await p.click('button', 'Copia');
    await p.until('window.__copied.length === 1', 'immagine copiata');
    check(await p.eval('__copied[0]') === '1200x300', 'anteprima: copia l\'immagine girata', await p.eval('__copied[0]'));
    // Stampa: il riquadro nascosto ha tutta l'immagine, dentro la pagina
    await p.eval(`window.__printed = null; new MutationObserver((list) => { for (const f of list.flatMap((m) => [...m.addedNodes])) if (f.tagName === 'IFRAME') {
      const first = f.onload; const hook = () => { f.contentWindow.print = () => { const e = f.contentDocument.querySelector('canvas, img'); __printed = [e.tagName, e.width, e.height].join(); f.contentWindow.dispatchEvent(new Event('afterprint')); }; };
      f.onload = (e) => { hook(); first?.call(f, e); }; if (f.contentWindow) hook(); } }).observe(document.body, { childList: true }); true`);
    await p.click('button', 'Stampa');
    await p.until('window.__printed', 'stampa partita');
    check(await p.eval('__printed') === 'CANVAS,1200,300', 'anteprima: stampa l\'immagine girata, senza tagliarla', await p.eval('__printed'));
    await sleep(200);
    check(await p.eval("!document.querySelector('iframe[aria-hidden]')"), 'anteprima: finita la stampa il riquadro nascosto sparisce');

    // Misura: l'angolo segue il puntatore, le frecce fanno lo stesso, e la prossima volta si ritrova
    const before = await p.eval(BOX);
    await mouse(p, 'mouseMoved', before.right - 5, before.bottom - 5);
    await mouse(p, 'mousePressed', before.right - 5, before.bottom - 5);
    for (const d of [30, 60, 100]) await mouse(p, 'mouseMoved', before.right - 5 - d, before.bottom - 5 - d / 2, { buttons: 1, button: 'left' });
    await mouse(p, 'mouseReleased', before.right - 105, before.bottom - 55);
    await sleep(100);
    const after = await p.eval(BOX);
    check(Math.abs(before.right - 100 - after.right) <= 2 && Math.abs(before.bottom - 50 - after.bottom) <= 2, 'anteprima: l\'angolo resta sotto il puntatore', `${before.right},${before.bottom} → ${after.right},${after.bottom}`);
    await p.eval("[...document.querySelectorAll('dialog[open] button')].find((b) => /Ridimensiona/.test(b.getAttribute('aria-label')))?.focus(); true");
    await p.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await sleep(100);
    const byKey = await p.eval(BOX);
    check(byKey.w < after.w && byKey.h === after.h, 'anteprima: si ridimensiona anche con le frecce', `${after.w} → ${byKey.w}`);
    await p.press('Escape');
    await p.until("!document.querySelector('dialog[open]')", 'chiusa con Esc');
    check(await p.eval("document.activeElement.getAttribute('aria-label') || document.activeElement.textContent").then((t) => t.includes('alta.png')), 'anteprima: chiusa con Esc, il focus torna al pulsante');
    await open(p, 'alta.png');
    check((await p.eval(BOX)).w === byKey.w, 'anteprima: riaperta con la stessa misura');
    await p.press('Escape');
    // Misure salvate non valide, o più grandi dello schermo
    for (const saved of ['{"width":"x"}', 'null', '[]', '{"width":99999,"height":99999}', '{"width":-5,"height":1}', 'rotto']) {
      await p.eval(`localStorage.setItem('wattly.docViewerSize', ${JSON.stringify(saved)}); true`);
      await open(p, 'alta.png');
      const r = await p.eval(BOX);
      if (r.x < 0 || r.y < 0 || r.right > 1280 || r.bottom > 600 || r.w < 400) check(false, 'anteprima: misura salvata non valida', `${saved}: ${JSON.stringify(r)}`);
      await p.press('Escape');
      await p.until("!document.querySelector('dialog[open]')", 'chiusa');
    }

    // Foto HEIC: si copia come immagine, e la copia JPEG si libera chiudendo
    await p.eval("window.__freed = []; const free = URL.revokeObjectURL; URL.revokeObjectURL = (u) => { __freed.push(u); free.call(URL, u); }; __copied.length = 0; true");
    await open(p, 'foto.heic');
    const src = await p.eval("document.querySelector('dialog[open] img').src");
    await p.click('button', 'Copia');
    await p.until('window.__copied.length === 1', 'foto copiata');
    check(await p.eval('__copied[0]') === '160x96', 'foto HEIC: copiata come immagine', await p.eval('__copied[0]'));
    await p.press('Escape');
    await p.until(`window.__freed.includes(${JSON.stringify(src)})`, 'copia della foto liberata');

    await open(p, 'documento.pdf');
    await p.eval('__copied.length = 0; true');
    await p.click('button', 'Copia');
    await p.until('window.__copied.length === 1', 'collegamento copiato');
    await p.until("!!__t.button('Pagina successiva')", 'documento aperto');
    check(/\/api\/media\/\d+\/view$/.test(await p.eval('__copied[0]')) && await p.eval("!!__t.button('Aumenta zoom') && !!__t.button('Stampa') && !!__t.button('Pagina successiva') && !!__t.button('Ruota 90°')"), 'PDF: copia il collegamento, zoom nativo, paginazione, rotazione e stampa', await p.eval('__copied[0]'));

    // Rotella normale scorre il PDF; Ctrl+rotella (modifiers: 2) cambia lo zoom
    await p.until("document.querySelectorAll('dialog[open] [data-pdf-page]').length === 3", 'pagine PDF caricate');
    const pdfCenter = await p.eval("(() => { const r = document.querySelector('dialog[open] [data-pdf-page]').parentElement.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(200, r.height / 2) }; })()");
    const pdfZoomBefore = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pdfCenter.x, y: pdfCenter.y, deltaX: 0, deltaY: 320, modifiers: 0 });
    await sleep(250);
    const pdfScrollAfter = await p.eval("document.querySelector('dialog[open] [data-pdf-page]').parentElement.scrollTop");
    const pdfZoomAfterScroll = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    check(pdfScrollAfter > 50 && pdfZoomAfterScroll === pdfZoomBefore, 'PDF: la rotella scorre la pagina senza cambiare lo zoom', `${pdfScrollAfter}px ${pdfZoomBefore}→${pdfZoomAfterScroll}`);
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pdfCenter.x, y: pdfCenter.y, deltaX: 0, deltaY: -120, modifiers: 2 });
    await sleep(250);
    const pdfZoomAfterCtrl = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    check(pdfZoomAfterCtrl !== pdfZoomBefore, 'PDF: Ctrl+rotella cambia lo zoom', `${pdfZoomBefore}→${pdfZoomAfterCtrl}`);

    // Rotazione PDF e paginazione
    const wBeforeRot = await p.eval("document.querySelector('dialog[open] [data-pdf-page]').getBoundingClientRect().width");
    await p.click('button', 'Ruota 90°');
    await sleep(250);
    const wAfterRot = await p.eval("document.querySelector('dialog[open] [data-pdf-page]').getBoundingClientRect().width");
    check(wAfterRot > wBeforeRot, 'PDF: rotazione 90° inverte orientamento', `${Math.round(wBeforeRot)}→${Math.round(wAfterRot)}`);
    await p.click('button', 'Pagina successiva');
    await sleep(300);
    check(await p.eval("Number(document.querySelector('dialog[open] input[aria-label=\"Numero pagina\"]').value)") >= 2, 'PDF: Pagina successiva avanza');

    // Navigazione tra allegati nello stesso modale
    const firstTitle = await p.eval("document.querySelector('dialog[open] span[title]').getAttribute('title')");
    const hasNav = await p.eval("!!__t.button('Allegato precedente') || !!__t.button('Allegato successivo')");
    if (hasNav) {
      const btn = await p.eval("!__t.button('Allegato successivo')?.disabled ? 'Allegato successivo' : 'Allegato precedente'");
      await p.click('button', btn);
      await p.until(`document.querySelector('dialog[open] span[title]')?.getAttribute('title') !== ${JSON.stringify(firstTitle)}`, 'allegato cambiato');
      const nextTitle = await p.eval("document.querySelector('dialog[open] span[title]').getAttribute('title')");
      check(nextTitle !== firstTitle, 'anteprima: navigazione tra allegati', `${firstTitle} → ${nextTitle}`);
    }
    await p.press('Escape');

    // Verifica scroll vs Ctrl+rotella anche su immagine ingrandita
    await open(p, 'alta.png');
    await p.click('button', 'Aumenta zoom');
    await p.click('button', 'Aumenta zoom');
    await p.click('button', 'Aumenta zoom');
    await p.click('button', 'Aumenta zoom');
    await sleep(200);
    const imgBox = await p.eval("(() => { const img = document.querySelector('dialog[open] img'); let s = img.parentElement; while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement; s.scrollTop = 0; const r = s.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    const imgZoomBefore = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: imgBox.x, y: imgBox.y, deltaX: 0, deltaY: 240, modifiers: 0 });
    await sleep(200);
    const imgScrollAfter = await p.eval("(() => { const img = document.querySelector('dialog[open] img'); let s = img.parentElement; while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement; return s.scrollTop; })()");
    const imgZoomAfterScroll = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    check(imgScrollAfter > 20 && imgZoomAfterScroll === imgZoomBefore, 'immagine: la rotella scorre senza cambiare lo zoom', `${imgScrollAfter}px ${imgZoomBefore}→${imgZoomAfterScroll}`);
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: imgBox.x, y: imgBox.y, deltaX: 0, deltaY: -120, modifiers: 2 });
    await sleep(200);
    const imgZoomAfterCtrl = await p.eval("document.querySelector('dialog[open] [title*=\"Ctrl+rotella\"]').textContent.trim()");
    check(imgZoomAfterCtrl !== imgZoomBefore, 'immagine: Ctrl+rotella cambia lo zoom', `${imgZoomBefore}→${imgZoomAfterCtrl}`);

    check(p.errors.length === 0, 'anteprima: nessun errore nella pagina', p.errors.join(' | '));
  });

  await part('anteprima su telefono e PC, chiara e scura', async () => {
    for (const [width, height, mobile] of [[390, 780, true], [1920, 1080, false]]) {
      for (const theme of ['light', 'dark']) {
        await A.call('PUT', '/api/preferences/ui.theme', { value: theme });
        const p = await pageOf('admin', { width, height, mobile });
        await p.goto(attachments);
        for (const file of ['alta.png', 'documento.pdf']) {
          await open(p, file);
          await sleep(300);
          const out = await p.eval("[...document.querySelectorAll('dialog[open] button, dialog[open] a')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map((b) => b.textContent || b.getAttribute('aria-label'))");
          const title = await p.eval("document.querySelector('dialog[open] span[title]').getBoundingClientRect().width");
          const low = await p.eval('__t.lowContrast()');
          check(out.length === 0 && title >= 60 && low.length === 0, `anteprima ${file} a ${width} px, ${theme}: pulsanti e nome in vista, testi leggibili`, [...out, Math.round(title), ...low].join(' | '));
          await shot(p, `anteprima-${file.split('.')[0]}-${width}-${theme}`);
          await p.press('Escape');
          await p.until("!document.querySelector('dialog[open]')", 'chiusa');
        }
      }
    }
    await A.call('DELETE', '/api/preferences/ui.theme');
  });

  await part('accesso', async () => {
    await A.call('PUT', '/api/preferences/ui.startPage', { value: '/clienti' });
    const p = await pageOf('admin');
    await p.until("location.pathname === '/clienti'", 'pagina iniziale');
    const memory = await p.eval("JSON.stringify({ ...localStorage, ...sessionStorage })");
    check(!memory.includes(PASSWORD), 'accesso: la password non resta nel browser');
    await p.goto(`${srv.base}/`);
    check(await p.eval('location.pathname') === '/', 'accesso: la pagina iniziale si apre una volta sola');
    await p.click('button', 'Utente: ');
    await p.click('button', 'Esci');
    await p.until("!!__t.field('Password')", 'uscita');
    const seen = await p.eval("[__t.field('Utente o email').value, __t.field('Password').value, document.activeElement.type, __t.field('Password').required].join('|')");
    check(seen === 'admin||password|true', 'accesso: ultimo utente già scritto, password vuota, obbligatoria e con il cursore', seen);
    await p.fill('Password', PASSWORD);
    await p.press('Enter');
    await p.until("location.pathname === '/clienti'", 'pagina iniziale dopo il rientro');
    check(true, 'uscita: rientrando si riparte dalla pagina iniziale');
    await A.call('DELETE', '/api/preferences/ui.startPage');
  });

  await part('velo per inattività', async () => {
    const VEIL = "!!document.querySelector('[data-idle-dimmer], .z-\\\\[9999\\\\]')";
    /** Fa passare i minuti: il velo guarda l'orologio della pagina. */
    const wait = (p, minutes) => p.eval(`(() => { const now = Date.now; Date.now = () => now() + ${minutes * 60e3 + 500}; return true; })()`);
    const dim = async (p) => { await wait(p, 1); await p.until(VEIL, 'velo'); await sleep(250); };
    for (const bad of [3, 'x', -1, 90]) {
      await A.call('PUT', '/api/preferences/ui.idleDimMinutes', { value: bad });
      const p = await pageOf('admin');
      await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
      const shown = await p.eval("__t.field('Oscuramento vista per inattività').value");
      if (shown !== '0') check(false, 'velo: una scelta non valida vale spento', `${bad} → «${shown}»`);
    }
    await A.call('PUT', '/api/preferences/ui.idleDimMinutes', { value: 1 });
    const p = await pageOf('admin');
    await p.goto(`${srv.base}/clienti/${client.id}/dati`);
    await p.goto(`${srv.base}/impostazioni/profilo#account`);
    await p.eval("(() => { const i = [...document.querySelectorAll('main input')].find((x) => x.type === 'text' || x.type === 'tel'); i.focus(); window.__field = i; return true; })()");
    await p.cmd('Input.insertText', { text: 'NON SALVATO' });
    await dim(p);
    await shot(p, 'velo-1920');
    check(await p.eval("__field.value.includes('NON SALVATO') && document.activeElement === __field && !!document.querySelector('.app-sidebar nav')"), 'velo: niente uscita, il testo non salvato e il cursore restano');
    await p.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a' });
    await p.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
    await p.until(`!(${VEIL})`, 'riacceso con un tasto');
    check(await p.eval('/NON SALVATO$/.test(__field.value)'), 'velo: il tasto che riaccende non scrive', await p.eval('__field.value'));
    await dim(p);
    await p.eval("window.dispatchEvent(new CustomEvent('wattly:pc-activity')); true");
    await p.until(`!(${VEIL})`, 'riacceso dall\'uso del PC');
    await dim(p);
    await p.eval("document.querySelector('main').dispatchEvent(new Event('scroll')); true");
    await sleep(200);
    check(await p.eval(VEIL), 'velo: una parte che scorre da sola non lo toglie');
    await mouse(p, 'mouseMoved', 300, 300);
    await p.until(`!(${VEIL})`, 'riacceso con il mouse');

    // Con una finestra aperta: la copre, e il clic o il tasto che riaccende non la chiude né preme ciò che c'è sotto
    const q = await pageOf('admin');
    await q.goto(attachments);
    await open(q, 'alta.png');
    await q.eval("window.__clicks = 0; document.addEventListener('click', () => { __clicks++; }); true");
    const over = await q.eval("__t.point(__t.button('Chiudi'))");
    await mouse(q, 'mouseMoved', over.x, over.y);
    await dim(q);
    check(await q.eval(`!!document.elementFromPoint(${over.x}, ${over.y}).closest('[data-idle-dimmer]')`), 'velo: copre anche una finestra aperta');
    await shot(q, 'velo-finestra');
    await mouse(q, 'mousePressed', over.x, over.y);
    await mouse(q, 'mouseReleased', over.x, over.y);
    await q.until(`!(${VEIL})`, 'riacceso con un clic');
    check(await q.eval("!!document.querySelector('dialog[open] img') && __clicks === 0"), 'velo: il clic che riaccende non preme ciò che sta sotto', await q.eval('__clicks'));
    await dim(q);
    await q.press('Escape');
    await q.until(`!(${VEIL})`, 'riacceso con Esc');
    check(await q.eval("!!document.querySelector('dialog[open] img')"), 'velo: Esc riaccende e la finestra resta aperta');
    // Chi legge un PDF muove il mouse sopra il documento, che i gesti se li tiene
    await q.press('Escape');
    await q.until("!document.querySelector('dialog[open]')", 'chiusa');
    await open(q, 'documento.pdf');
    const onPdf = await q.eval("(() => { const r = document.querySelector('dialog[open] [data-pdf-src]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    const under = `document.elementFromPoint(${onPdf.x}, ${onPdf.y})?.closest('[data-pdf-src]') ? 'PDF' : document.elementFromPoint(${onPdf.x}, ${onPdf.y})?.tagName`;
    await mouse(q, 'mouseMoved', onPdf.x, onPdf.y - 60);
    const held = await q.eval(under);
    for (const step of [1, 2]) {
      await wait(q, 40 / 60);
      await sleep(1300);
      if (await q.eval(VEIL)) { check(false, 'velo: leggere un PDF conta come attività', `giro ${step}`); break; }
      await mouse(q, 'mouseMoved', onPdf.x, onPdf.y + 20 * step);
      await sleep(100);
    }
    check(held === 'PDF' && await q.eval(under) === 'PDF' && !(await q.eval(VEIL)), 'velo: leggere un PDF conta come attività, e dopo il gesto il PDF riprende il mouse', held);
    await dim(q);
    check(await q.eval(VEIL), 'velo: con un PDF aperto e nessun gesto si oscura');
    await mouse(q, 'mouseMoved', onPdf.x, onPdf.y);
    await q.until(`!(${VEIL})`, 'riacceso sopra il PDF');
    // Un tocco sul telefono
    const t = await browser.newPage({ width: 390, height: 780, mobile: true });
    await t.signIn(srv.base, 'admin', PASSWORD);
    await t.cmd('Emulation.setTouchEmulationEnabled', { enabled: true });
    await t.goto(attachments);
    await t.eval("window.__clicks = 0; document.addEventListener('click', () => { __clicks++; }); true");
    await dim(t);
    await shot(t, 'velo-390');
    await t.cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 300 }] });
    await t.cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await t.until(`!(${VEIL})`, 'riacceso con un tocco');
    await sleep(400);
    check(await t.eval('__clicks') === 0, 'velo: il tocco che riaccende non preme ciò che sta sotto');
    check(p.errors.length + q.errors.length + t.errors.length === 0, 'velo: nessun errore nella pagina', [...p.errors, ...q.errors, ...t.errors].join(' | '));
    await A.call('DELETE', '/api/preferences/ui.idleDimMinutes');
  });

  await part('console del portale', async () => {
    const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
    db.exec('PRAGMA busy_timeout = 5000;');
    const now = new Date().toISOString();
    const id = db.prepare('SELECT id FROM users WHERE username = ?').get('mara').id;
    db.prepare("INSERT INTO portal_sync_runs (portal_id, user_id, trigger_kind, status, started_at, finished_at, summary_json, log_text) VALUES (?, ?, 'manuale', 'ok', ?, ?, '{\"errors\":[]}', ?)")
      .run(portal, id, now, now, '10:00:00 Accesso riuscito.\n10:00:01 <img src=x onerror="window.__run=1"> riga di MARA');
    db.close();
    const sessions = {};
    for (const name of ['corre', 'mara']) {
      sessions[name] = session(srv.base, 'Anteprima/1.0');
      await sessions[name].login(name, PASSWORD);
      await sessions[name].call('PUT', `/api/portal/${portal}/account`, { username: `utente-${name}`, password: 'PasswordDiProva1' });
    }
    const [mine, admin, other] = await Promise.all([sessions.mara, A, sessions.corre].map(async (s) => JSON.stringify((await s.call('GET', '/api/portal')).body)));
    check(mine.includes('riga di MARA') && !admin.includes('riga di MARA') && !other.includes('riga di MARA'), 'console: il log è solo di chi ha l\'accesso, nemmeno dell\'Amministratore');
    check(!mine.includes('PasswordDiProva1') && !mine.includes('log_text'), 'console: nessuna password nella risposta');

    const p = await pageOf('mara');
    await p.goto(`${srv.base}/portali/accessi`);
    const shown = await p.eval("(() => { const e = document.querySelector('.portal-console'); return e && e.innerText.includes('<img src=x') && !e.querySelector('img') && !window.__run && e.checkVisibility(); })()");
    check(shown && await p.eval("!!__t.button('Copia log')"), 'console: l\'ultima esecuzione si vede, come testo, e si copia');
    const colors = [];
    for (const theme of ['light', 'dark', 'contrast']) { await p.eval(`document.documentElement.setAttribute('data-theme', '${theme}'); true`); colors.push(await p.eval("(() => { const s = getComputedStyle(document.querySelector('.portal-console')); return s.color + s.backgroundColor; })()")); }
    check(new Set(colors).size === 1, 'console: stessi colori in ogni tema', colors.join(' / '));

    const r = await pageOf('corre');
    await r.goto(`${srv.base}/portali/accessi`);
    const line = "Number(document.querySelector('.portal-console').innerText.match(/riga (\\d+)\\s*$/)[1])";
    const gap = "(() => { const e = document.querySelector('.portal-console'); return e.scrollHeight - e.scrollTop - e.clientHeight; })()";
    const first = await r.eval(line);
    await r.until(`${line} > ${first} + 2`, 'righe nuove');
    check(await r.eval(gap) < 24, 'console: segue l\'ultima riga', String(await r.eval(gap)));
    await r.eval("document.querySelector('.portal-console').scrollTop = 0; true");
    const then = await r.eval(line);
    await r.until(`${line} > ${then} + 2`, 'altre righe nuove');
    check(await r.eval("document.querySelector('.portal-console').scrollTop") < 24, 'console: chi è tornato su a leggere resta lì');
    for (const [who, page] of [['mara', p], ['corre', r]]) if (page.errors.length) check(false, `console: errori nella pagina di ${who}`, page.errors.join(' | '));
  });

  await part('PDF generato con «Aggiorna scheda cliente»', async () => {
    const p = await pageOf('admin');
    await p.goto(`${srv.base}/pratiche/moduli?modulo=scheda&clientId=${client.id}`);
    const saved = async () => { const x = (await A.call('GET', `/api/clients/${client.id}`)).body.client; return `${x.modalitaContatto} ${x.rinunciaRipensamento}`; };
    const asked = "__t.text().includes('Il modulo e la scheda del cliente scelto non dicono la stessa cosa')";
    const done = 'PDF scaricato e scheda cliente aggiornata.';
    const generate = async (what) => {
      await p.until(`!__t.text().includes(${JSON.stringify(done)})`, 'messaggio di prima sparito');
      // Il messaggio resta 4,5 s: lo si cerca già dal clic, perché `settled` può aspettare più a lungo
      const seen = p.see(done, 60000);
      seen.catch(() => undefined);
      await p.click('button', 'Genera e scarica il PDF');
      await p.settled();
      for (let i = 0; i < 3 && await p.eval("!!document.querySelector('dialog[open]')"); i++) { await p.eval("[...document.querySelectorAll('dialog[open] button')].at(-1).click(); true"); await p.settled(); }
      await seen;
      return `${what} ${await saved()}`;
    };
    const tick = (label) => p.eval(`(() => { const i = [...document.querySelectorAll('main label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)}).querySelector('input[type=checkbox]'); i.click(); return true; })()`);
    const quiet = !(await p.eval(asked));
    await tick('Appuntamento'); await tick('Porta a porta'); await tick('Richiesta di esecuzione anticipata');
    await p.until(asked, 'domanda sulla scheda');
    const kept = await generate('tenuta:');
    check(quiet && kept === 'tenuta: APPUNTAMENTO false', 'PDF generato: si chiede solo se c\'è una differenza, e senza una scelta la scheda resta', kept);
    await p.until(asked, 'domanda ancora lì');
    await p.eval("[...document.querySelectorAll('main label')].find((l) => l.textContent.startsWith('Usa il modulo: Porta a porta')).querySelector('input').click(); true");
    const used = await generate('scelta:');
    check(used === 'scelta: PORTA_A_PORTA false', 'PDF generato: cambia solo ciò che si è scelto', used);
  });
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  await srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'ANTEPRIMA E ASPETTO E2E: TUTTO OK' : 'ANTEPRIMA E ASPETTO E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
