// Documenti e PDA superati nelle pagine: CTE scadute e documenti ritirati solo nello Storico, PDA cambiate che non si scelgono. Come Amministratore,
// Agente e Backoffice, su PC e su telefono, poi a modulo spento. Modulo, fornitori e documenti inventati, nessuna richiesta verso l'esterno.
// Le pagine vengono da web/dist: prima va compilato (npm run build).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from './browser.mjs';
import { addPortalModule, adminSession, APP, checker, fakeBillPdf, localDay, MODULES_ON, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const PORT = 3459;
const PASSWORD = 'AdminProva2027';
const DATA = tempDataDir('wattly_superati_');
const c = checker();
const { check } = c;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sql = (run) => { const db = new DatabaseSync(path.join(DATA, 'wattly.db')); db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); try { return run(db); } finally { db.close(); } };
const day = (iso) => iso.split('-').reverse().join('/');

const portal = addPortalModule(DATA, { name: 'Portale Prova' });
const pda = (id, slug, name, label, commodities) => ({ id, supplierSlug: slug, supplierLabel: name, label: `${name} – ${label}`, segment: 'privati', commodities, mode: 'overlay', file: `${id}.pdf`, sourceFileName: `${id}.pdf`, previewPages: [1], fields: [] });
const rules = { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'] };
fs.writeFileSync(path.join(DATA, 'moduli', 'lettore', 'index.js'), `export default {
  suppliers: ${JSON.stringify([{ slug: 'alfa', name: 'Alfa Prova', rules }, { slug: 'beta', name: 'Beta Prova', rules }])},
  pdaTemplates: ${JSON.stringify([pda('alfa-luce', 'alfa', 'Alfa Prova', 'Luce', ['LUCE']), pda('alfa-gas', 'alfa', 'Alfa Prova', 'Gas', ['GAS']), pda('beta-dual', 'beta', 'Beta Prova', 'Luce e gas', ['LUCE', 'GAS'])])},
  portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };`);
let srv = startOrderly(DATA, PORT, MODULES_ON);
let browser;
/** Nomi dei documenti in elenco, dal pulsante che li apre: su PC è una tabella, sul telefono delle schede. */
const ROWS = "[...document.querySelectorAll('main button[aria-label^=\"Apri \"]')].map((b) => b.getAttribute('aria-label').slice(5)).filter((n) => n.endsWith('.pdf')).sort()";
const WHY = (f) => `(() => { let e = document.querySelector('main button[aria-label="Apri ${f}"]'); while (e && !/(Ritirato|Scaduta) il /.test(e.innerText)) e = e.parentElement; return e?.innerText.match(/(Ritirato|Scaduta) il \\S+/)[0]; })()`;
const VIEWS = "document.querySelector('main nav[aria-label=\"Quali documenti vedere\"]')";
const noOverflow = 'document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1';
try {
  if (!fs.existsSync(path.join(APP, 'web', 'dist', 'index.html'))) throw new Error('Interfaccia non compilata: eseguire prima npm run build');
  await srv.ready();
  browser = await openBrowser();
  const A = await adminSession(srv.base, 'Superati/1.0');
  for (const [username, role] of [['agente', 'agent'], ['ufficio', 'backoffice']]) {
    await A.call('POST', '/api/users', { profileUnlocked: true, username, password: 'Provvisoria1', fullName: `Prova ${username}`, roleId: await roleId(A, role) });
    await session(srv.base).login(username, 'Provvisoria1', PASSWORD);
  }
  const G = session(srv.base);
  await G.login('agente', PASSWORD);
  const made = async (who, url, body) => { const r = await who.call('POST', url, body); if (r.status >= 300) throw new Error(`${url}: ${r.status} ${JSON.stringify(r.body)}`); return Object.values(r.body)[0]; };
  const suppliers = (await A.call('GET', '/api/suppliers')).body.suppliers;
  const [alfa, beta] = ['alfa', 'beta'].map((slug) => suppliers.find((s) => s.slug === slug));
  const agency = await made(A, '/api/mandates/agencies', { name: 'AGENZIA PROVA', portalId: portal, supplierIds: [alfa.id, beta.id] });
  await made(G, '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, codes: [{ code: 'A1' }] });
  const client = await made(G, '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'UNO', cellulare: '3331112222' });
  const sale = (supplierId, commodity) => made(G, '/api/contracts', { clientId: client.id, supplierId, commodity, status: 'BOZZA' });
  const [luce, gas, dual] = [await sale(alfa.id, 'LUCE'), await sale(alfa.id, 'GAS'), await sale(beta.id, 'DUAL')];

  // Alfa: la PDA della luce è cambiata, quella del gas è uguale. Beta: non è più pubblicata
  const [first, second] = [await fakeBillPdf({ name: 'PRIMA EDIZIONE' }), await fakeBillPdf({ name: 'SECONDA EDIZIONE' })];
  fs.mkdirSync(path.join(DATA, 'templates', 'pda'), { recursive: true });
  for (const id of ['alfa-luce', 'alfa-gas', 'beta-dual']) fs.writeFileSync(path.join(DATA, 'templates', 'pda', `${id}.pdf`), first);
  const WITHDRAWN = localDay(-20);
  sql((db) => {
    const add = db.prepare(`INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, file_type, synced_at, updated_date, expiry_date, removed_at, portal_id, is_local, local_path)
      VALUES (?, ?, 'Cartella', ?, ?, 'PDF', ?, ?, ?, ?, ?, 1, ?)`);
    const doc = (s, name, category, { expiry = null, removed = false, from = portal, content = first } = {}) => {
      fs.writeFileSync(path.join(DATA, 'modulistica', name), content);
      add.run(s.name, s.slug, name, category, new Date().toISOString(), localDay(-30), expiry, removed ? `${WITHDRAWN}T12:00:00` : null, from, name);
    };
    doc(alfa, 'alfa-luce.pdf', 'PDA', { content: second });
    doc(alfa, 'alfa-gas.pdf', 'PDA');
    doc(beta, 'beta-dual.pdf', 'PDA', { removed: true });
    doc(alfa, 'cte-oggi.pdf', 'CTE', { expiry: localDay() });
    doc(alfa, 'cte-ieri.pdf', 'CTE', { expiry: localDay(-1) });
    // A mano e di nessun fornitore del catalogo: si vede anche a modulo spento
    add.run('Generale', 'generale', 'a-mano.pdf', 'CTE', new Date().toISOString(), localDay(-30), localDay(-2), null, null, 'a-mano.pdf');
    fs.writeFileSync(path.join(DATA, 'modulistica', 'a-mano.pdf'), first);
  });
  const LIVE = ['alfa-gas.pdf', 'alfa-luce.pdf', 'cte-oggi.pdf'];
  const OLD = ['a-mano.pdf', 'beta-dual.pdf', 'cte-ieri.pdf'];

  const pageOf = async (name, width) => { const p = await browser.newPage(width < 800 ? { width, height: 800, mobile: true } : { width, height: 800 }); await p.signIn(srv.base, name, PASSWORD); return p; };
  for (const name of ['admin', 'agente', 'ufficio']) for (const width of [1920, 1280, 375]) {
    const p = await pageOf(name, width);
    const who = `${name} a ${width} px`;
    await p.goto(`${srv.base}/offerte`);
    const live = [await p.eval(ROWS), await p.eval(noOverflow), await p.eval("/Offerte scadute|Scadute\\b/.test(__t.text())")];
    check(same(live, [LIVE, true, false]), `${who}: tra i disponibili nessuna CTE scaduta e niente di ritirato`, JSON.stringify(live));
    await p.click('link', 'Storico');
    await p.until(`location.search === '?vista=storico' && ${ROWS}.length > 0 && __t.text().includes('Ritirato il')`, 'Storico aperto');
    await p.settled();
    const why = [await p.eval(WHY('beta-dual.pdf')), await p.eval(WHY('cte-ieri.pdf'))];
    const old = [await p.eval(ROWS), await p.eval(noOverflow), await p.eval(`${VIEWS}.innerText.replace(/\\s+/g, ' ').trim().startsWith('Disponibili 3 Storico 3')`), await p.eval("__t.css('main button[aria-label^=\"Elimina \"]') ? true : false"), await p.eval("!!__t.button('Scarica')")];
    check(same(old, [OLD, true, true, name !== 'agente', true]) && same(why, [`Ritirato il ${day(WITHDRAWN)}`, `Scaduta il ${day(localDay(-1))}`]), `${who}: nello Storico ogni riga dice perché, si scarica, e la elimina solo chi può`, JSON.stringify([old, why]));
    await p.click('button', 'Apri beta-dual.pdf');
    check(await p.eval("fetch(document.querySelector('dialog [data-pdf-src]').getAttribute('data-pdf-src')).then((r) => r.status)") === 200, `${who}: un documento storico si apre`);
    await p.press('Escape');
    await p.until("!document.querySelector('dialog[open]')", 'anteprima chiusa');
    if (width > 800) {
      // A 1280 px lo Storico non deve tagliare «Perché è qui» o far scorrere la tabella di lato (#299)
      const fit = await p.eval(`(() => {
        const tbl = document.querySelector('main table');
        const box = tbl?.closest('.overflow-x-auto') || tbl?.parentElement;
        const th = [...document.querySelectorAll('main table thead th')].find((x) => x.innerText.includes('Perché è qui'));
        if (!box || !th) return { ok: false, reason: 'tabella mancante' };
        const br = box.getBoundingClientRect();
        const tr = th.getBoundingClientRect();
        return { ok: box.scrollWidth <= box.clientWidth + 1 && tr.right <= br.right + 1, scroll: box.scrollWidth, client: box.clientWidth, thRight: Math.round(tr.right), boxRight: Math.round(br.right) };
      })()`);
      check(fit.ok, `${who}: nello Storico la tabella sta nei ${width} px e «Perché è qui» è intera`, JSON.stringify(fit));
      await p.choose('Motivo', 'SCADUTA');
      await p.until(`${ROWS}.length === 2`, 'filtro per motivo');
      check(same(await p.eval(ROWS), ['a-mano.pdf', 'cte-ieri.pdf']), `${who}: filtro per motivo`);
      await p.reload();
      check(await p.eval(`${VIEWS}.querySelector('[aria-current]').textContent.startsWith('Storico')`), `${who}: ricaricando la pagina si resta nello Storico`);
    }
    await p.click('link', 'Disponibili');
    await p.until(`location.search === '' && ${ROWS}.join() === '${LIVE}'`, 'di nuovo i disponibili');

    // La pagina dell'agenzia e la scheda del fornitore non li propongono
    await p.goto(`${srv.base}/fornitori/agenzie/a:${agency.id}/documenti`);
    check(await p.eval("__t.text().includes('cte-oggi.pdf') && !/cte-ieri|beta-dual/.test(__t.text())"), `${who}: nella pagina dell'agenzia solo i disponibili`);

    // PDA: una sola si può scegliere, le altre due si leggono con il motivo
    await p.goto(`${srv.base}/pratiche/moduli?clientId=${client.id}`);
    const radios = "[...document.querySelectorAll('input[name=pda]')].map((x) => x.closest('label').innerText.split('\\n')[0].trim() + (x.checked ? '*' : ''))";
    await p.until("!!document.querySelector('main details summary')", 'PDA non disponibili');
    await p.eval("document.querySelector('main details').open = true; true");
    const list = await p.eval("document.querySelector('main details').innerText");
    const forms = await p.eval(radios);
    check(forms.length === 1 && forms[0].startsWith('Gas') && list.startsWith('2 PDA non disponibili') && /Alfa Prova · Luce[\s\S]*ha cambiato «alfa-luce\.pdf»[\s\S]*Beta Prova · Luce e gas[\s\S]*non pubblica più «beta-dual\.pdf»/.test(list) && await p.eval(noOverflow),
      `${who}: PDA superate contate, con il motivo, e non si possono scegliere`, JSON.stringify([forms, list]));
    const open = async (sale_) => { await p.goto(`${srv.base}/pratiche/moduli?clientId=${client.id}&pratica=${sale_.id}`); return p.eval(`[!!document.querySelector('input[name=pda]:checked'), document.querySelector('main [role=status]')?.innerText || '', !!__t.button('Anteprima')]`); };
    const [fromLuce, fromDual, fromGas] = [await open(luce), await open(dual), await open(gas)];
    check(!fromLuce[0] && !fromLuce[2] && fromLuce[1].includes('La PDA di Alfa Prova non è disponibile') && !fromDual[0] && fromDual[1].includes('La PDA di Beta Prova non è disponibile') && fromGas[0] && !fromGas[1] && fromGas[2],
      `${who}: aperta da una pratica con la PDA superata lo dice e non ne propone un'altra`, JSON.stringify([fromLuce, fromDual, fromGas]));
    check(p.errors.length === 0, `${who}: nessun errore JavaScript`, p.errors[0]);
  }
  const fills = [];
  for (const templateId of ['alfa-luce', 'beta-dual', 'alfa-gas']) for (const save of [false, true]) fills.push((await G.call('POST', '/api/pda/fill', { clientId: client.id, templateId, save })).status);
  check(same(fills, [409, 409, 409, 409, 200, 200]), 'il server compila solo la PDA valida', fills.join());

  // Modulo spento: i suoi documenti non sono nemmeno nello Storico
  await A.call('PUT', '/api/modules/lettore', { enabled: false });
  await srv.stop();
  srv = startOrderly(DATA, PORT, MODULES_ON);
  await srv.ready();
  for (const width of [1920, 1280, 375]) {
    const p = await pageOf('admin', width);
    await p.goto(`${srv.base}/offerte?vista=storico`);
    const seen = [await p.eval(ROWS), await p.eval(`${VIEWS}.innerText.replace(/\\s+/g, ' ').trim().startsWith('Disponibili 0 Storico 1')`), await p.eval(noOverflow)];
    check(same(seen, [['a-mano.pdf'], true, true]), `modulo spento, ${width} px: nello Storico solo ciò che è caricato a mano`, JSON.stringify(seen));
  }
} catch (e) {
  console.error(e);
  c.fail();
} finally {
  await browser?.close();
  await srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'DOCUMENTI SUPERATI E2E: TUTTO OK' : 'DOCUMENTI SUPERATI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
