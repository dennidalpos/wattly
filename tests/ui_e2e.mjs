// Interfaccia provata in un browser vero (Edge o Chrome senza finestra): tutte le pagine si aprono senza errori,
// moduli salvati con Invio e con un clic, errori sotto il campo, menu, filtri, tema, telefono, inglese, permessi.
// Serve l'interfaccia compilata (npm run build). Cartella dati temporanea, dati inventati.
// Uso (dalla cartella del progetto): node tests/ui_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createDemoData } from '../scripts/dati-demo.mjs';
import { openBrowser } from './browser.mjs';
import { adminSession, APP, checker, session, startServer, tempDataDir } from './helpers.mjs';

const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_ui_');
const srv = startServer(DATA, 3430);
const c = checker();
const { check } = c;
let browser;

const PAGES = [
  '/', '/clienti', '/clienti/nuovo-da-documento',
  '/pratiche/scadenze', '/pratiche/contratti', '/pratiche/portale', '/pratiche/riepilogo',
  '/provvigioni/importi', '/provvigioni/portale', '/provvigioni/mandati',
  '/offerte/modulistica', '/offerte/pda', '/offerte/modulo', '/offerte/modelli', '/offerte/regole', '/offerte/verifica',
  '/mandati/agenzie', '/mandati/portali', '/mandati/mandati', '/mandati/accessi',
  '/strumenti/importa', '/strumenti/stati', '/strumenti/esporta',
  '/impostazioni/account', '/impostazioni/preferenze', '/impostazioni/organizzazione', '/impostazioni/utenti', '/impostazioni/ruoli',
  '/impostazioni/trasferimenti', '/impostazioni/copie', '/impostazioni/registro', '/impostazioni/crediti'
];

/** Apre le pagine e segnala errori JavaScript, pagina di errore, dati non caricati, indirizzo cambiato, scorrimento orizzontale. */
async function tour(page, pages, label) {
  const bad = [];
  for (const url of pages) {
    page.errors.length = 0;
    await page.goto(srv.base + url);
    const s = await page.eval(`({
      path: location.pathname,
      title: !!document.querySelector('h1, h2'),
      broken: __t.text().includes('Questa pagina non si è caricata') || __t.text().includes('This page did not load'),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth
    })`);
    const why = [
      page.errors.length && `errori: ${page.errors[0].slice(0, 200)}`, s.broken && 'pagina di errore', !s.title && 'senza titolo',
      s.path !== url && `porta a ${s.path}`, s.wide > 1 && `più larga di ${s.wide} px`
    ].filter(Boolean);
    if (why.length) bad.push(`${url} (${why.join(', ')})`);
  }
  check(bad.length === 0, `${label}: ${pages.length} pagine senza errori`, bad.join('; '));
}

/** Ogni gruppo ha la sua pagina con cookie propri: girano insieme e un errore in uno non ferma gli altri. */
async function group(name, run) {
  try { await run(); } catch (e) { check(false, `${name}: interrotto`, e.message); }
}

try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  const A = await adminSession(srv.base, 'UiTest/1.0');
  const { clients } = await createDemoData(A);
  await A.call('POST', '/api/users', { username: 'agente', password: 'AgenteProva2027', fullName: 'Agente Prova', role: 'agent' });
  // Utente a parte per le preferenze, così i gruppi non si cambiano menu e filtri a vicenda
  await A.call('POST', '/api/users', { username: 'aspetto', password: 'AgenteProva2027', fullName: 'Aspetto Prova', role: 'admin' });
  await session(srv.base, 'UiTest/1.0').login('aspetto', 'AgenteProva2027', PASSWORD);
  browser = await openBrowser();
  const contracts = async () => (await A.call('GET', '/api/contracts')).body.contracts;

  const allPages = [...PAGES, ...['', '/utenze', '/pratiche', '/cronologia', '/allegati'].map((t) => `/clienti/${clients[0].id}${t}`)];

  await Promise.all([
    // Giro delle pagine diviso in due metà per formato, che si aprono insieme
    ...[['computer', { width: 1280, height: 800 }], ['telefono', { width: 390, height: 780, mobile: true }]].flatMap(([label, size]) => [0, 1].map((half) => group(`Pagine ${label}`, async () => {
      const p = await browser.newPage(size);
      await p.signIn(srv.base, 'admin', PASSWORD);
      await tour(p, allPages.filter((_, i) => i % 2 === half), label);
    }))),

    group('Telefono', async () => {
      const p = await browser.newPage({ width: 390, height: 780, mobile: true });
      await p.signIn(srv.base, 'admin', PASSWORD);
      await p.goto(`${srv.base}/pratiche/contratti`);
      check(await p.eval("!document.querySelector('main table') && document.querySelectorAll('main [role=listitem]').length > 5"), 'telefono: le righe diventano schede');
      await p.click('button', 'Apri menu');
      await p.click('link', 'Clienti');
      await p.until("location.pathname === '/clienti' && document.querySelector('.app-sidebar').getBoundingClientRect().right <= 0", 'menu chiuso dopo la scelta');
      check(true, 'telefono: menu aperto, pagina scelta, menu chiuso');
    }),

    group('Accesso e permessi', async () => {
      const p = await browser.newPage();
      await p.goto(srv.base);
      await p.fill('Utente o email', 'agente');
      await p.fill('Password', 'sbagliata');
      await p.click('button', 'Accedi');
      await p.until("!!document.querySelector('form .text-rose-700')", 'errore di accesso');
      check(true, 'password sbagliata: errore nella pagina di accesso');
      await p.fill('Password', 'AgenteProva2027');
      await p.press('Enter');
      await p.see('Scegli una password personale');
      await p.fill('Password attuale', 'AgenteProva2027');
      await p.fill('Nuova password', 'AgenteProva2028');
      await p.fill('Ripeti nuova password', 'diversa');
      await p.press('Enter');
      await p.see('Le due password nuove non coincidono');
      await p.fill('Ripeti nuova password', 'AgenteProva2028');
      await p.press('Enter');
      await p.until("!!document.querySelector('.app-sidebar nav')", 'accesso dopo il cambio password');
      check(true, 'primo accesso: cambio password obbligatorio');
      await p.settled();
      check(await p.eval("!__t.link('Utenti') && !__t.link('Copie di sicurezza') && !!__t.link('Preferenze')"), 'agente: niente voci di amministrazione');
      await p.goto(`${srv.base}/clienti`);
      await p.see('Ancora nessun cliente');
      check(true, 'agente nuovo: elenco vuoto spiegato');
    }),

    group('Moduli', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'admin', PASSWORD);
      // Cliente nuovo: errore sotto il campo, poi salvato con Invio
      await p.goto(`${srv.base}/clienti`);
      await p.click('button', 'Nuovo Cliente');
      await p.fill('Cognome *', 'Collaudo');
      await p.fill('Nome *', 'Ada');
      await p.fill('Codice Fiscale', 'RSSMRA80A01F205A');
      await p.press('Enter');
      await p.until("__t.field('Codice Fiscale')?.getAttribute('aria-invalid') === 'true'", 'errore sotto il codice fiscale');
      check(true, 'cliente nuovo: codice fiscale sbagliato segnalato sotto il campo');
      await p.fill('Codice Fiscale', '');
      await p.fill('Cellulare', '3331234567');
      await p.press('Enter');
      await p.until("/^\\/clienti\\/\\d+$/.test(location.pathname)", 'scheda aperta');
      const id = await p.eval("Number(location.pathname.split('/').pop())");
      const saved = async () => (await A.call('GET', `/api/clients/${id}`)).body.client;
      check((await saved()).cognome === 'COLLAUDO', 'cliente nuovo: salvato con Invio');
      // Scheda cliente: modifica, uscita con conferma, salvataggio
      await p.settled();
      await p.fill('Cellulare', '3337654321');
      await p.click('link', 'Oggi');
      await p.see('Modifiche non salvate');
      await p.click('button', 'Annulla');
      check(await p.eval(`location.pathname === '/clienti/${id}' && __t.field('Cellulare').value === '3337654321'`), 'uscita annullata: la modifica resta');
      await p.click('button', 'Salva');
      await p.until("__t.button('Salva')?.disabled", 'scheda salvata');
      check((await saved()).cellulare === '3337654321', 'scheda cliente: salvata con un clic');
      // Modifica rapida di una pratica dallo Scadenzario
      await p.goto(`${srv.base}/pratiche/scadenze`);
      const first = await p.eval("document.querySelector('main tbody a').textContent");
      await p.click('button', 'Modifica');
      await p.fill('Provvigione attesa €', '1234.5');
      await p.fill('Note', 'Nota di collaudo');
      await p.click('button', 'Salva');
      await p.see('Pratica aggiornata.');
      const row = (await contracts()).find((x) => x.notes === 'Nota di collaudo');
      check(row?.commissionExpected === 1234.5 && row.clientName === first, 'modifica rapida: importo e note salvati sulla pratica giusta', `${first} ${row?.clientName}`);
      await p.goto(`${srv.base}/pratiche/contratti`);
      check(await p.eval("__t.text().includes('1.234,50 €')"), 'importi da 1.000 a 9.999 con il punto delle migliaia');
      // Chiusura con Esc di un pannello modificato: chiede conferma
      await p.click('button', 'Modifica');
      await p.fill('Note', 'Da non salvare');
      await p.press('Escape');
      await p.see('Chiudendo il pannello le modifiche vanno perse.');
      await p.click('button', 'Chiudi senza salvare');
      await p.until("!document.querySelector('dialog[open]')", 'pannello chiuso');
      check(!(await contracts()).some((x) => x.notes === 'Da non salvare'), 'pannello chiuso con Esc: niente salvato');
      check(p.errors.length === 0, 'moduli: nessun errore JavaScript', p.errors[0]);
    }),

    group('Aspetto', async () => {
      const p = await browser.newPage();
      await p.signIn(srv.base, 'aspetto', PASSWORD);
      // Menu: una sezione chiusa resta chiusa dopo il ricaricamento
      await p.click('button', 'Sottovoci di Pratiche');
      await p.until("!__t.link('Scadenzario') || !document.querySelector('.app-sidebar a[href=\"/pratiche/scadenze\"]')", 'sezione chiusa');
      await p.reload();
      const menu = await p.eval("({ closed: !document.querySelector('.app-sidebar a[href=\"/pratiche/scadenze\"]'), others: !!document.querySelector('.app-sidebar a[href=\"/provvigioni/importi\"]') })");
      check(menu.closed && menu.others, 'menu: sezione chiusa ricordata, le altre aperte', JSON.stringify(menu));
      await p.goto(`${srv.base}/pratiche/riepilogo`);
      check(await p.eval("document.querySelector('.app-sidebar a[href=\"/pratiche\"]').className.includes('bg-brand')"), 'menu: la sezione chiusa resta evidenziata nelle sue pagine');
      const amounts = await p.eval("fetch('/api/dashboard').then((r) => r.json()).then((d) => d.kpis.commissionPaid.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' }))");
      check(await p.eval(`__t.text().includes(${JSON.stringify(amounts)}.replace(/\\s/g, ' '))`), 'Riepilogo: provvigioni nello stesso formato di Importi', amounts);
      await p.click('button', 'Sottovoci di Pratiche');
      await p.until("!!document.querySelector('.app-sidebar a[href=\"/pratiche/scadenze\"]')", 'sezione riaperta');
      // Filtri: tre in vista, gli altri nel pannello, etichetta da togliere
      await p.goto(`${srv.base}/pratiche/contratti`);
      const total = await p.eval("document.querySelectorAll('main tbody tr').length");
      check(await p.eval("document.querySelectorAll('main select').length") === 3, 'Contratti: tre filtri in vista');
      await p.click('button', 'Filtri');
      await p.choose('Tipo prezzo', 'VAR');
      await p.click('button', 'Mostra i risultati');
      await p.settled();
      const some = await p.eval("document.querySelectorAll('main tbody tr').length");
      check(some > 0 && some < total && await p.eval("!!__t.button('Tipo prezzo: Variabile')"), 'filtro dal pannello: elenco ridotto ed etichetta in vista', `${some} di ${total}`);
      await p.click('button', 'Tipo prezzo: Variabile');
      await p.until(`document.querySelectorAll('main tbody tr').length === ${total}`, 'filtro tolto');
      check(true, 'filtro tolto dalla sua etichetta');
      // Tema scuro ricordato, crediti
      await p.goto(`${srv.base}/impostazioni/preferenze`);
      await p.click('button', 'Scuro');
      await p.until("document.documentElement.dataset.theme === 'dark'", 'tema scuro');
      await p.goto(`${srv.base}/impostazioni/crediti`);
      check(await p.eval("document.documentElement.dataset.theme === 'dark'"), 'tema scuro ricordato');
      check(await p.eval("[...document.querySelectorAll('main tbody tr')].slice(0, 2).map((r) => r.cells[0].textContent.trim()).join()") === 'Node.js,SQLite', 'crediti: prima Node.js e SQLite');
      // Inglese scelto dal menu
      await p.eval("__t.choose([...document.querySelectorAll('.app-sidebar select')][0], 'en')");
      await p.until("document.documentElement.lang === 'en' && !!__t.link('Clients')", 'interfaccia in inglese');
      check(true, 'lingua cambiata dal menu');
      check(p.errors.length === 0, 'aspetto: nessun errore JavaScript', p.errors[0]);
    })
  ]);
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  srv.stop();
  await new Promise((res) => setTimeout(res, 500));
  for (const d of [DATA, `${DATA}_backup`]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(c.ok ? 'INTERFACCIA E2E: TUTTO OK' : 'INTERFACCIA E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
