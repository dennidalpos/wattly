// Profilo di un utente: chi può esportarlo e ripristinarlo, e la pagina, su computer e su telefono. Che cosa torna si prova in server/test/profile-restore.test.ts.
// Serve il programma compilato (npm run build). Dati inventati, cartella temporanea.
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from './browser.mjs';
import { adminSession, checker, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const t = checker();
const { check } = t;
const PORT = 3466;
const PASSWORD = 'AdminProva2027';
const UA = 'Profilo/1.0';
const DATA = tempDataDir('wattly_profilo_pagina_');
const srv = startOrderly(DATA, PORT, {}, { compiled: true });
let browser;
try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const role = await roleId(A, 'agent');
  const people = {};
  for (const name of ['anna', 'bruno']) {
    people[name] = (await A.call('POST', '/api/users', { username: name, fullName: `Prova ${name}`, password: 'AgenteProva2027', roleId: role, notes: `nota riservata su ${name}` })).body.user.id;
  }
  const anna = session(srv.base, UA);
  await anna.login('anna', 'AgenteProva2027', 'AgenteProva2028');
  await anna.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'CLIENTE DI ANNA' });

  const send = (who, url, body, type = 'application/json') => fetch(`${srv.base}/api/system/profiles/${url}`, { method: 'POST', headers: { 'Content-Type': type, Cookie: who.cookie, 'User-Agent': UA }, body });
  const own = await send(anna, 'export', '{}');
  const bytes = Buffer.from(await own.arrayBuffer());
  const refused = [];
  for (const [url, body] of [['export', JSON.stringify({ userId: people.bruno })], ['import/open', '{}'], ['import/confirm', '{}'], ['import/cancel', '{}']]) refused.push((await send(anna, url, body)).status);
  refused.push((await send(anna, 'import', bytes, 'application/octet-stream')).status);
  check(own.status === 200 && bytes.length > 500 && refused.join() === '403,403,403,403,403', 'un agente esporta solo il suo profilo, e non ripristina', `${own.status} ${refused}`);
  const wrongPassword = await send(A, 'export', JSON.stringify({ userId: people.anna, includePortalPassword: true, filePassword: 'Finestra-Verde-88', password: 'sbagliata' }));
  check(wrongPassword.status === 400 && (await wrongPassword.json()).field === 'password', 'password dei portali: solo con la propria password di Wattly');
  const locked = path.join(DATA, 'provvisori', 'anna.wattly-profilo');
  const sealed = Buffer.from(await (await send(A, 'export', JSON.stringify({ userId: people.anna, filePassword: ' Finestra-Verde-88 ' }))).arrayBuffer());
  fs.mkdirSync(path.dirname(locked), { recursive: true });
  fs.writeFileSync(locked, sealed);

  browser = await openBrowser();
  const page = await browser.newPage();
  await page.signIn(srv.base, 'admin', PASSWORD);
  await page.goto(`${srv.base}/impostazioni/dati#copie`);
  await page.see('Ripristina un profilo da file');
  await page.upload('input[accept=".wattly-profilo"]', [locked]);
  await page.until("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Apri il file')", 'chiede la password del file');
  const FILE_FIELD = `[...document.querySelectorAll('form')].find((f) => f.innerText.includes('Apri il file')).querySelector('input')`;
  const type = async (field, value) => { await page.eval(`(() => { const i = ${field}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`); };
  await type(FILE_FIELD, 'Finestra-Verde-88');
  await page.click('button', 'Apri il file');
  await page.see('La password del file è sbagliata');
  await type(FILE_FIELD, ' Finestra-Verde-88 ');
  await page.click('button', 'Apri il file');
  await page.see('Profilo originale: PROVA ANNA');
  check(await page.eval("document.querySelector('input[name=\"profile-mode\"]').checked"), 'propone la stessa persona, che c\'è già');
  await page.eval("document.querySelectorAll('input[name=\"profile-mode\"]')[1].click()");
  await page.see('Ruolo: Agente');
  await page.size(390, 800);
  await new Promise((r) => setTimeout(r, 150));
  check(await page.eval('document.documentElement.scrollWidth <= innerWidth'), 'a 390 px sta nello schermo');
  await page.fill('Nome utente del nuovo utente', 'anna.copia');
  await page.fill('Password provvisoria', 'Provvisoria-1');
  const CONFIRM_FORM = `[...document.querySelectorAll('form')].find((f) => f.innerText.includes('Ripristina profilo'))`;
  await page.eval(`(() => { const f = ${CONFIRM_FORM}; const vals = [['Nome utente del nuovo utente', 'anna.copia'], ['Password provvisoria', 'Provvisoria-1']]; for (const [lbl, v] of vals) { const i = __t.field(lbl); if (i && i.value !== v) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); } } f?.querySelector('button[type="submit"]')?.scrollIntoView({ block: 'center' }); })()`);
  const CONFIRM = `${CONFIRM_FORM}.querySelector('input[autocomplete="current-password"]')`;
  await type(CONFIRM, 'sbagliata');
  await page.click('button', 'Ripristina profilo');
  await page.until("__t.text().includes('Password errata')", 'testo "Password errata"', 20000);
  await type(CONFIRM, PASSWORD);
  await page.click('button', 'Ripristina profilo');
  await page.until("__t.text().includes('Nuovo utente «PROVA ANNA» creato e profilo ripristinato.')", 'ripristino completato', 20000);
  const users = (await A.call('GET', '/api/users')).body.users;
  const copy = users.find((u) => u.username === 'anna.copia');
  check(copy?.role === 'agent' && copy.clients === 1 && users.find((u) => u.username === 'anna').clients === 1 && users.find((u) => u.username === 'admin').clients === 0, 'ripristinato su un utente nuovo, dopo una password sbagliata', JSON.stringify(copy));
  check(page.errors.length === 0, 'nessun errore JavaScript', JSON.stringify(page.errors));
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  await browser?.close();
  await srv.stop();
  await removeData(DATA);
}
console.log(t.ok ? 'PROFILO E2E: TUTTO OK' : 'PROFILO E2E: ERRORI');
process.exitCode = t.ok ? 0 : 1;
