// Schermate del README (docs/images), in italiano e in inglese, su dati inventati in una cartella temporanea.
// Quelle da computer sono in QHD (2560×1440), ingrandite quanto si può senza tagliare niente: ogni pagina ci sta per intero.
// Uso (dalla cartella del progetto, dopo `npm run build`):  npm run schermate   [cartella di destinazione]
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from '../tests/browser.mjs';
import { adminSession, APP, startServer, tempDataDir } from '../tests/helpers.mjs';
import { createDemoData, createDemoOffers } from './dati-demo.mjs';

const out = path.resolve(process.argv[2] || path.join(APP, 'docs', 'images'));
fs.mkdirSync(out, { recursive: true });
const dir = tempDataDir('wattly_schermate_');
const srv = startServer(dir, 3101);
let browser;
/** Quanto resta fuori dallo schermo, nella pagina o in un suo elenco che scorre. */
const LEFT = `Math.max(document.documentElement.scrollHeight - innerHeight, ...[...document.querySelectorAll('main *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 200).map((e) => e.scrollHeight - e.clientHeight))`;
/** Porta il riquadro dell'aspetto sotto la barra, senza l'inizio di quelli dopo: quanto ne resta fuori. */
const ASPECT = `(() => { const card = document.querySelector('main [aria-pressed]').closest('section, .card, [class*="rounded"][class*="border"]:not(button)'); scrollBy(0, card.getBoundingClientRect().top - 112); for (let n = card.nextElementSibling; n; n = n.nextElementSibling) n.style.visibility = 'hidden'; return Math.round(card.getBoundingClientRect().bottom - innerHeight); })()`;
try {
  await srv.ready();
  const admin = await adminSession(srv.base, 'Schermate/1.0');
  const data = await createDemoData(admin);
  await createDemoOffers(admin, data);
  const { clients, agency } = data;
  const client = `/clienti/${clients[0].id}`;
  // Pagine larghe, righe fitte ed elenchi senza scorrimento proprio: si vede tutto
  for (const [key, value] of [['width', 'full'], ['density', 'compact'], ['scrollBoxes', false]]) await admin.call('PUT', `/api/preferences/ui.${key}`, { value });
  const shots = {
    today: '/', contracts: '/pratiche/scadenze', clients: '/clienti', client: `${client}/pratiche`, commissions: '/provvigioni', plans: '/provvigioni/piani', offers: '/offerte?vista=storico',
    suppliers: '/fornitori', mandates: '/fornitori/agenzie', affiliation: `/fornitori/agenzie/a:${agency.id}`, preferences: '/impostazioni/profilo#preferenze'
  };
  browser = await openBrowser();
  for (const lang of ['it', 'en']) {
    const page = await browser.newPage({ width: 1920, height: 1080, scale: 4 / 3 });
    await page.signIn(srv.base, 'admin', 'AdminProva2027', lang);
    for (const [name, url] of Object.entries(shots)) {
      let left = 1;
      for (const scale of [4 / 3, 1.25, 1.125, 1]) {
        await page.size(Math.round(2560 / scale), Math.round(1440 / scale), scale);
        await page.goto(srv.base + url);
        // L'elenco dei soli privati e il riquadro dell'aspetto: il resto della pagina non ci starebbe
        if (name === 'clients') { await page.eval("[...document.querySelectorAll('main button')].find((b) => /^(Privati|Private)/.test(b.textContent.trim())).click(); true"); await page.settled(); }
        left = await page.eval(name === 'preferences' ? ASPECT : LEFT);
        if (left <= 3) break;
      }
      if (left > 3) console.log(`Schermata ${name}-${lang}: ${left} px fuori`);
      await page.screenshot(path.join(out, `${name}-${lang}.png`));
    }
    await page.size(390, 780, 1.5, true);
    await page.goto(srv.base + client);
    await page.screenshot(path.join(out, `phone-${lang}.png`));
    console.log(`Schermate ${lang}: fatte`);
  }
} finally {
  await browser?.close();
  srv.stop();
  for (const d of [dir, `${dir}_backup`, `${dir}_tmp`]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
