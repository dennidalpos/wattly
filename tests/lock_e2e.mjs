// Blocco della vista dopo l'inattività, con la password per continuare: lo decide il server, quindi ricaricare non lo aggira.
// Solo dati inventati e cartella temporanea. Uso: node tests/lock_e2e.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from './browser.mjs';
import { adminSession, checker, removeData, session, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const PASSWORD = 'AdminProva2027';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const maps = http.createServer((_req, res) => { setTimeout(() => { res.setHeader('Content-Type', 'application/json'); res.end('[]'); }, 300); });
await new Promise((ok) => maps.listen(3473, '127.0.0.1', ok));
const DATA = tempDataDir('wattly_lock_');
const srv = startServer(DATA, 3472, { WATTLY_GEOCODER_URL: 'http://127.0.0.1:3473/search' });
const c = checker();
const { check } = c;
let browser;
try {
  await srv.ready();
  const A = await adminSession(srv.base);
  const { client } = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'SEGRETINI', nome: 'ANNA', codiceFiscale: '' })).body;
  for (const via of ['VIA INVENTATA A', 'VIA INVENTATA B', 'VIA INVENTATA C']) await A.call('POST', '/api/supply-points', { clientId: client.id, commodity: 'LUCE', via, civico: '1', comune: 'MANTOVA', provincia: 'MN' });
  const form = new FormData();
  form.append('clientId', String(client.id));
  form.append('files', new Blob(['%PDF-1.4 inventato']), 'documento.pdf');
  const media = (await A.call('POST', '/api/media/upload', form)).body;
  const mediaId = (media.files ?? media.media ?? [media])[0].id;

  // ---- Server ----
  const fileUrls = [`/api/media/${mediaId}/file`, `/api/media/${mediaId}/download`, `/api/media/${mediaId}/view`];
  const open = [];
  for (const u of fileUrls) if ((await A.call('GET', u)).status === 200) open.push(u);
  check(open.length > 0, 'da sbloccata il documento si apre', open.join());
  await A.call('POST', '/api/auth/lock');
  const refused = ['/api/clients', `/api/clients/${client.id}`, '/api/search?q=segretini', '/api/settings', '/api/users', '/api/jobs', '/api/portal', '/api/preferences', '/api/audit', '/api/map/supplies', '/API/CLIENTS', '/api/auth/me/../../clients', ...open];
  const codes = [];
  for (const u of refused) codes.push((await A.call('GET', u)).status);
  check(codes.every((s) => s === 423), 'bloccata: dati, documenti e file rifiutati', refused.map((u, i) => `${u} ${codes[i]}`).filter((x) => !x.endsWith('423')).join('; '));
  const writes = [await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'X' }), await A.call('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Un-altra-2027' }), await A.call('PUT', '/api/preferences/ui.idleLock', { value: false })];
  check(writes.every((r) => r.status === 423), 'bloccata: non si scrive e non si cambia la password', writes.map((r) => r.status).join());
  const me = (await A.call('GET', '/api/auth/me')).body;
  check(me.locked === true && Object.keys(me.user).join() === 'fullName', 'bloccata: si sa solo di chi è', JSON.stringify(me));
  const wrong = await A.call('POST', '/api/auth/unlock', { password: 'sbagliata' });
  check(wrong.status === 400 && (await A.call('GET', '/api/clients')).status === 423, 'password sbagliata: resta bloccata');
  check((await A.call('POST', '/api/auth/unlock', { password: PASSWORD })).status === 200 && (await A.call('GET', '/api/clients')).status === 200, 'password giusta: riaperta');
  await A.call('POST', '/api/auth/lock');
  for (let i = 0; i < 5; i++) await A.call('POST', '/api/auth/unlock', { password: `no${i}` });
  const many = await A.call('POST', '/api/auth/unlock', { password: PASSWORD });
  check(many.status === 429 && (await A.call('GET', '/api/clients')).status === 423, 'dopo cinque errori si aspetta, anche con la password giusta', JSON.stringify(many.body));
  await A.call('POST', '/api/auth/logout');
  check((await A.call('GET', '/api/auth/me')).status === 401, 'da bloccata si può uscire');

  // Il conto dei tentativi sta in memoria: con un server nuovo si riparte da zero
  srv.stop();
  await sleep(800);
  const srv2 = startServer(DATA, 3474, { WATTLY_GEOCODER_URL: 'http://127.0.0.1:3473/search' });
  try {
    await srv2.ready();
    const B = session(srv2.base);
    await B.login('admin', PASSWORD);
    await B.call('PUT', '/api/preferences/ui.idleDimMinutes', { value: 1 });
    await B.call('PUT', '/api/preferences/ui.idleLock', { value: true });

    // ---- Pagina ----
    browser = await openBrowser();
    const LOCK = "!!document.querySelector('[data-lock-view][open]')";
    const wait = (p, minutes) => p.eval(`(() => { const now = Date.now; Date.now = () => now() + ${minutes * 60e3 + 500}; return true; })()`);
    const secret = 'NON SALVATO';
    const type = async (p, text) => { await p.eval("document.querySelector('[data-lock-view] input').focus(); true"); await p.cmd('Input.insertText', { text }); };
    const p = await browser.newPage({ width: 1920, height: 1080 });
    await p.signIn(srv2.base, 'admin', PASSWORD);
    await p.goto(`${srv2.base}/impostazioni/profilo#account`);
    await p.eval("(() => { const i = [...document.querySelectorAll('main input')].find((x) => x.type === 'text' || x.type === 'tel'); i.focus(); window.__field = i; return true; })()");
    await p.cmd('Input.insertText', { text: secret });
    const q = await browser.newPage({ width: 1000, height: 700, beside: p });
    await q.goto(`${srv2.base}/clienti`);
    await q.see('SEGRETINI');
    // L'uso di una finestra vale anche per l'altra
    await wait(p, 0.7);
    await q.eval("window.dispatchEvent(new PointerEvent('pointermove')); true");
    await sleep(300);
    // Il lavoro avviato prima continua
    await fetch(`${srv2.base}/api/map/update`, { method: 'POST', body: '{"mode":"full"}', headers: { 'Content-Type': 'application/json', 'X-Wattly-Job': '1', Cookie: B.cookie, 'User-Agent': 'E2E/1.0' } });

    await wait(p, 1.1);
    await p.until(LOCK, 'blocco');
    await q.until(LOCK, 'blocco nell\'altra finestra');
    check(true, 'dopo il tempo scelto si bloccano tutte le finestre');
    if (process.env.SCREENSHOTS) await p.screenshot(`${process.env.SCREENSHOTS}/blocco.png`);
    const hidden = await q.eval("(() => { const m = document.querySelector('main'); return getComputedStyle(m).visibility + '|' + window.find('SEGRETINI'); })()");
    check(hidden === 'hidden|false', 'sotto il blocco i dati non si vedono e non si trovano', hidden);
    await p.press('Escape'); await p.press('Escape');
    await p.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
    await sleep(200);
    check(await p.eval(`${LOCK} && document.querySelectorAll('dialog[open]').length === 1`), 'Esc e Ctrl+K non lo aggirano');
    await p.eval("document.querySelector('[data-lock-view]').close(); true");
    await p.until(LOCK, 'riaperto da solo');
    // Una finestra che si apre dopo resta sotto
    await p.eval("(() => { const d = document.createElement('dialog'); d.textContent = 'altra'; document.getElementById('root').append(d); d.showModal(); return true; })()");
    check(await p.eval("getComputedStyle(document.querySelector('#root dialog')).visibility") === 'hidden', 'una finestra aperta intanto non si vede');
    await p.eval("document.querySelector('#root dialog').remove(); true");
    await type(p, 'sbagliata');
    await p.press('Enter');
    await p.until("document.querySelector('[data-lock-view]').innerText.includes('Password errata')", 'errore');
    const contrast = await p.eval('__t.lowContrast()');
    check(!contrast.length, 'blocco leggibile', contrast.join('; '));

    // Ricaricando l'altra finestra non si rientra
    await q.cmd('Page.reload');
    await sleep(500);
    await q.until("document.body.innerText.includes('Vista bloccata per inattività') && !document.querySelector('.app-sidebar')", 'pagina bloccata dopo il ricaricamento');
    check(!(await q.eval("document.documentElement.innerHTML.includes('SEGRETINI')")), 'ricaricando resta bloccata, e del gestionale non arriva niente');

    await type(p, PASSWORD);
    await p.press('Enter');
    await p.until(`!document.querySelector('[data-lock-view]')`, 'sbloccata');
    check(await p.eval(`__field.isConnected && __field.value.includes('${secret}') && document.activeElement === __field`), 'dopo lo sblocco il testo non salvato e il cursore sono al loro posto');
    await q.until("!!document.querySelector('.app-sidebar nav')", 'l\'altra finestra rientra da sola', 25000);
    await q.settled();
    await q.until("__t.text().includes('SEGRETINI')", 'testo "SEGRETINI"', 25000);
    check((await B.call('GET', '/api/jobs')).body.jobs.some((j) => j.kind === 'map-update' && j.status !== 'error'), 'il lavoro avviato prima è andato avanti');
    check(p.errors.length + q.errors.length === 0, 'nessun errore JavaScript', [...p.errors, ...q.errors].join(' | '));

    // Uscita dal blocco
    await wait(q, 1.1);
    await q.until(LOCK, 'secondo blocco');
    await q.click('button', 'Esci e cambia utente');
    await q.until("!!__t.field('Utente o email')", 'pagina di accesso');
    check(true, 'dal blocco si può uscire');

    const cookieOf = async (page) => {
      const { cookies } = await page.cmd('Network.getCookies', { urls: [srv2.base] });
      return {
        header: cookies.map((x) => `${x.name}=${x.value}`).join('; '),
        token: cookies.find((x) => x.name === 'wattly_session')?.value ?? '',
        ua: await page.eval('navigator.userAgent')
      };
    };
    const clientsStatus = async (sess) => (await fetch(`${srv2.base}/api/clients`, { headers: { Cookie: sess.header, 'User-Agent': sess.ua } })).status;
    const waitStatus = async (sess, expected, label, timeout = 15000) => {
      let last = 0;
      for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) {
        last = await clientsStatus(sess);
        if (last === expected) return true;
      }
      throw new Error(`stato ${expected} non raggiunto per: ${label} (ultimo=${last})`);
    };
    const expireInDb = (rawToken) => {
      const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
      try {
        const res = db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token = ?").run(hash);
        if (!res.changes) throw new Error('riga sessione non trovata nel DB');
      } finally { db.close(); }
    };

    // ---- Server irraggiungibile al momento del blocco: copre subito e riprova finché il server blocca ----
    const r = await browser.newPage({ width: 1920, height: 1080 });
    await r.signIn(srv2.base, 'admin', PASSWORD);
    await r.goto(`${srv2.base}/clienti`);
    await r.see('SEGRETINI');
    const rCookie = await cookieOf(r);
    await r.cmd('Network.setBlockedURLs', { urls: ['*openstreetmap.org*', '*/api/auth/lock'] });
    await wait(r, 1.1);
    await r.until(LOCK, 'blocco immediato anche con server irraggiungibile');
    const stillOpenBeforeRetry = await clientsStatus(rCookie);
    await r.cmd('Network.setBlockedURLs', { urls: ['*openstreetmap.org*'] });
    await waitStatus(rCookie, 423, 'blocco sul server dopo il ripristino');
    check(stillOpenBeforeRetry === 200, 'con /api/auth/lock irraggiungibile la vista si copre subito e il retry blocca il server', `prima=${stillOpenBeforeRetry}`);
    await r.cmd('Page.reload');
    await sleep(400);
    await r.until("document.body.innerText.includes('Vista bloccata per inattività') && !document.querySelector('.app-sidebar')", 'blocco mantenuto dopo reload');
    check(!(await r.eval("document.documentElement.innerHTML.includes('SEGRETINI')")), 'dopo il retry e il ricaricamento la sessione resta bloccata');
    await r.fill('Password', PASSWORD);
    await r.press('Enter');
    await r.until("!!document.querySelector('.app-sidebar nav')", 'sblocco dopo retry');
    await r.see('SEGRETINI');
    check(r.errors.length === 0, 'retry blocco: nessun errore JavaScript', r.errors.join(' | '));

    // ---- Vista telefono + tasto Indietro mentre è bloccata ----
    const m = await browser.newPage({ width: 390, height: 780, mobile: true });
    await m.signIn(srv2.base, 'admin', PASSWORD);
    await m.goto(`${srv2.base}/clienti`);
    await m.see('SEGRETINI');
    await m.eval("window.__sameDoc = true; true");
    await m.click('link', 'SEGRETINI ANNA');
    await m.until(`location.pathname === '/clienti/${client.id}'`, 'scheda cliente su telefono');
    const mCookie = await cookieOf(m);
    await wait(m, 1.1);
    await m.until(LOCK, 'blocco su telefono');
    await waitStatus(mCookie, 423, 'sessione mobile bloccata');
    const { currentIndex, entries } = await m.cmd('Page.getNavigationHistory');
    const prev = entries[currentIndex - 1];
    check(Boolean(prev && new URL(prev.url).pathname === '/clienti'), 'cronologia telefono ha /clienti prima', JSON.stringify(entries.map((e) => e.url)));
    await m.cmd('Page.navigateToHistoryEntry', { entryId: prev.id });
    await sleep(300);
    const mobileAfterBack = await m.eval(`(() => ({ open: ${LOCK}, sameDoc: window.__sameDoc === true, vis: getComputedStyle(document.querySelector('main')).visibility, found: window.find('SEGRETINI'), path: location.pathname }))()`);
    check(mobileAfterBack.open && mobileAfterBack.vis === 'hidden' && !mobileAfterBack.found && mobileAfterBack.path === '/clienti',
      'su telefono il tasto Indietro non chiude né aggira il blocco', JSON.stringify(mobileAfterBack));
    await m.eval('history.forward(); true');
    await m.until(`location.pathname === '/clienti/${client.id}'`, 'avanti su scheda cliente bloccata');
    await m.eval('history.back(); true');
    await m.until("location.pathname === '/clienti'", 'indietro con history.back()');
    await sleep(250);
    check(await m.eval(`${LOCK} && window.__sameDoc === true && getComputedStyle(document.querySelector('main')).visibility === 'hidden'`), 'anche history.back() lascia il blocco aperto e i dati nascosti');
    await type(m, PASSWORD);
    await m.press('Enter');
    await m.until("!document.querySelector('[data-lock-view]')", 'sblocco su telefono');
    await m.until("getComputedStyle(document.querySelector('main')).visibility === 'visible'", 'main visibile dopo sblocco mobile');
    await m.see('SEGRETINI');
    check(m.errors.length === 0, 'vista telefono + Indietro: nessun errore JavaScript', m.errors.join(' | '));

    // ---- Sessione scaduta mentre è bloccata: invio password e keepAlive riportano all'accesso ----
    const s = await browser.newPage({ width: 1920, height: 1080 });
    await s.signIn(srv2.base, 'admin', PASSWORD);
    await s.goto(`${srv2.base}/clienti`);
    await s.see('SEGRETINI');
    const sCookie = await cookieOf(s);
    await wait(s, 1.1);
    await s.until(LOCK, 'blocco prima della scadenza');
    await waitStatus(sCookie, 423, 'sessione bloccata prima della scadenza');
    expireInDb(sCookie.token);
    await type(s, PASSWORD);
    await s.press('Enter');
    await s.until("!!__t.field('Utente o email')", 'ritorno all\'accesso dopo invio password su sessione scaduta');
    check(await s.eval("!document.querySelector('[data-lock-view]') && !document.documentElement.innerHTML.includes('SEGRETINI')"), 'sessione scaduta (submit): nessun dato trapelato');
    check(s.errors.length === 0, 'sessione scaduta (submit): nessun errore JavaScript', s.errors.join(' | '));

    const s2 = await browser.newPage({ width: 1920, height: 1080 });
    await s2.cmd('Page.addScriptToEvaluateOnNewDocument', {
      source: '(() => { const orig = window.setInterval; window.__keepAliveCbs = []; window.setInterval = (fn, ms, ...a) => { if (ms === 300000) window.__keepAliveCbs.push(fn); return orig.call(window, fn, ms, ...a); }; })()'
    });
    await s2.signIn(srv2.base, 'admin', PASSWORD);
    await s2.goto(`${srv2.base}/clienti`);
    await s2.see('SEGRETINI');
    const s2Cookie = await cookieOf(s2);
    await wait(s2, 1.1);
    await s2.until(LOCK, 'blocco prima della scadenza keepAlive');
    await waitStatus(s2Cookie, 423, 'sessione bloccata prima di keepAlive');
    // Attende che anche il browser abbia ricevuto la risposta di POST /api/auth/lock (pending = false in session-lock.ts)
    await s2.until("performance.getEntriesByType('resource').some((e) => e.name.endsWith('/api/auth/lock'))", 'risposta /api/auth/lock nel browser');
    await sleep(50);
    expireInDb(s2Cookie.token);
    const ranKeepAlive = await s2.eval('(() => { const n = window.__keepAliveCbs.length; window.__keepAliveCbs.forEach((f) => f()); return n; })()');
    check(ranKeepAlive > 0, 'callback keepAlive catturato', String(ranKeepAlive));
    await s2.until("!!__t.field('Utente o email')", 'ritorno all\'accesso dopo keepAlive 401');
    check(await s2.eval("!document.querySelector('[data-lock-view]') && !document.documentElement.innerHTML.includes('SEGRETINI')"), 'sessione scaduta (keepAlive): nessun dato trapelato');
    check(s2.errors.length === 0, 'sessione scaduta (keepAlive): nessun errore JavaScript', s2.errors.join(' | '));

    // ---- Pagina che aspetta l'esito di un lavoro (waitJob) mentre la vista è bloccata ----
    const csvPath = path.join(DATA, 'import_lock_test.csv');
    const csvRows = ['Cognome;Nome;Comune'];
    for (let i = 1; i <= 25; i++) csvRows.push(`LAVORINI;PROVA${i};MANTOVA`);
    fs.writeFileSync(csvPath, csvRows.join('\n'), 'utf8');
    const j = await browser.newPage({ width: 1920, height: 1080 });
    await j.signIn(srv2.base, 'admin', PASSWORD);
    const jCookie = await cookieOf(j);
    await j.goto(`${srv2.base}/clienti/importa`);
    await j.upload('input[type="file"]', [csvPath]);
    await j.until("!!__t.button('1. Simula importazione') && !__t.button('1. Simula importazione').disabled", 'pulsante simula pronto');
    await j.click('button', '1. Simula importazione');
    await j.see('Simulazione (nulla è stato salvato)');
    await j.click('button', '2. Importa');
    await j.until("!!document.querySelector('dialog[open]') && !!__t.button('Importa')", 'conferma importazione');
    // Intercetta la risposta 202 di /api/io/import/table per salvare subito l'ID del lavoro e bloccare la vista prima del primo polling (150 ms) di waitJob
    await j.eval(`(() => {
      window.__importJobId = '';
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const res = await origFetch(input, init);
        const url = typeof input === 'string' ? input : (input instanceof Request ? input.url : String(input));
        if (url.includes('/api/io/import/table') && res.status === 202) {
          window.fetch = origFetch;
          try {
            const d = await res.clone().json();
            window.__importJobId = d?.job?.id ?? '';
          } catch { /* fallback via API */ }
          const now = Date.now;
          Date.now = () => now() + 66500;
          window.dispatchEvent(new PointerEvent('pointermove'));
        }
        return res;
      };
      return true;
    })()`);
    await j.click('button', 'Importa');
    await j.until(LOCK, 'blocco mentre waitJob è in attesa');
    await waitStatus(jCookie, 423, 'sessione bloccata durante waitJob');
    await j.until('Boolean(window.__importJobId)', 'id lavoro table-import intercettato').catch(() => undefined);
    let importJobId = await j.eval('window.__importJobId || ""');
    if (!importJobId) {
      const jobsList = (await B.call('GET', '/api/jobs')).body.jobs ?? [];
      importJobId = jobsList.find((x) => x.kind === 'table-import')?.id ?? '';
    }
    check(Boolean(importJobId), 'lavoro table-import avviato dalla UI', importJobId);
    // Verifica da un'altra sessione dello stesso utente che il lavoro termini sul server mentre j è bloccata
    let finishedWhileLocked = false;
    for (const end = Date.now() + 20000; Date.now() < end; await sleep(100)) {
      const found = ((await B.call('GET', '/api/jobs')).body.jobs ?? []).find((x) => x.id === importJobId);
      if (found && found.status === 'ok') { finishedWhileLocked = true; break; }
    }
    check(finishedWhileLocked, 'il lavoro table-import finisce sul server mentre la vista è bloccata', importJobId);
    await sleep(300); // lascia che il polling di waitJob incontri il blocco/423
    await type(j, PASSWORD);
    await j.press('Enter');
    await j.until("!document.querySelector('[data-lock-view]')", 'sblocco dopo fine lavoro');
    await j.see('Importazione completata');
    await j.see('LAVORINI');
    check(j.errors.length === 0, 'waitJob durante blocco: nessun errore JavaScript', j.errors.join(' | '));
  } finally { await browser?.close(); srv2.stop(); }
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  srv.stop();
  maps.close();
  await removeData(DATA);
}
console.log(c.ok ? 'BLOCCO E2E: TUTTO OK' : 'BLOCCO E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
