// Schermate del README (docs/images), in italiano e in inglese, su dati inventati in una cartella temporanea.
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
try {
  await srv.ready();
  const admin = await adminSession(srv.base, 'Schermate/1.0');
  const data = await createDemoData(admin);
  await createDemoOffers(admin, data);
  const { clients, agency } = data;
  const client = `/clienti/${clients[0].id}`;
  const shots = {
    today: '/', contracts: '/pratiche/scadenze', clients: '/clienti', client, commissions: '/provvigioni', plans: '/provvigioni/piani', offers: '/offerte?vista=storico',
    suppliers: '/fornitori', mandates: '/fornitori/agenzie', affiliation: `/fornitori/agenzie/a:${agency.id}`, preferences: '/impostazioni/profilo#preferenze'
  };
  browser = await openBrowser();
  for (const lang of ['it', 'en']) {
    const page = await browser.newPage();
    await page.signIn(srv.base, 'admin', 'AdminProva2027', lang);
    for (const [name, url] of Object.entries(shots)) {
      await page.goto(srv.base + url);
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
