// Blocco della vista dopo l'inattività, con la password per continuare: lo decide il server, quindi ricaricare non lo aggira.
// Solo dati inventati e cartella temporanea. Uso: node tests/lock_e2e.mjs
import http from 'node:http';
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
    const p = await browser.newPage({ width: 1280, height: 800 });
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
