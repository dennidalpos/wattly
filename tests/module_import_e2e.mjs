// Importazione di un modulo da un file: casella per casella in un Wattly vuoto, poi dove il modulo c'è già con tutte e due le scelte; file cattivi, password
// sbagliate, chi non può, esportato eliminato e importato di nuovo (pratiche, provvigioni, immagini, loghi), copia di sicurezza che non riesce, server chiuso di colpo in ogni punto della scrittura, e la pagina. Dopo ogni rifiuto
// database e cartelle sono quelli di prima. Dati inventati, cartelle temporanee, nessuna richiesta verso l'esterno.
// La pagina si prova su web/dist: prima va compilata (npm run build).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openBrowser } from './browser.mjs';
import { addPortalModule, adminSession, checker, MODULES_ON, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';
import { at, changed, differs, moduleData, noTemp, same, sha, sql, state } from './module-data.mjs';

const c = checker();
const { check } = c;
const PORT = 3452;
const PASSWORD = 'AdminProva2027';
const FILE_PASSWORD = 'Finestra-Verde-88';
const ALL = ['regole', 'documenti', 'impostazioni', 'pratiche', 'accesso'];

/** Se gira, lascia un file: finché il modulo è spento non deve esserci. */
const CODE = `import fs from 'node:fs';
fs.writeFileSync(new URL('../../eseguito', import.meta.url), 'si');
export default { suppliers: [{ slug: 'alfa-inventata', name: 'Alfa Inventata', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 } }],
  portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };`;
const ran = (dir) => fs.existsSync(at(dir, 'eseguito'));

// ---- Zip a mano, per i file cattivi ----

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16LE(x, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b; };
function zip(entries) {
  const [parts, index] = [[], []];
  let pos = 0;
  for (const { name, data, attributes = 0x81a40000 } of entries) {
    const [n, packed] = [Buffer.from(name), zlib.deflateRawSync(data)];
    const sizes = u32(zlib.crc32(data), packed.length, data.length);
    index.push(u32(0x02014b50), Buffer.from([45, 3]), u16(20, 0x800, 8, 0, 0), sizes, u16(n.length, 0, 0, 0, 0), u32(attributes, pos), n);
    const local = Buffer.concat([u32(0x04034b50), u16(20, 0x800, 8, 0, 0), sizes, u16(n.length, 0), n, packed]);
    parts.push(local);
    pos += local.length;
  }
  const table = Buffer.concat(index);
  return Buffer.concat([...parts, table, u32(0x06054b50), u16(0, 0, entries.length, entries.length), u32(table.length, pos), u16(0)]);
}
function unzip(b) {
  const out = new Map();
  let p = b.readUInt32LE(b.length - 6);
  for (let i = 0; i < b.readUInt16LE(b.length - 12); i++) {
    const [method, packed, n, local] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt32LE(p + 42)];
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(from, from + packed);
    out.set(b.toString('utf8', p + 46, p + 46 + n), method ? zlib.inflateRawSync(raw) : raw);
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
/** Un file vero con qualche voce cambiata e l'elenco rifatto: supera i controlli sull'integrità, non gli altri. */
function rebuilt(good, change, more = []) {
  const files = unzip(good);
  const list = JSON.parse(files.get('elenco.json'));
  files.delete('elenco.json');
  change(files, list);
  const entries = [...[...files].map(([name, data]) => ({ name, data: Buffer.from(data) })), ...more.map((m) => ({ ...m, data: Buffer.from(m.data) }))];
  list.files = entries.map((e) => ({ name: e.name, bytes: e.data.length, sha256: sha(e.data) }));
  return zip([...entries, { name: 'elenco.json', data: Buffer.from(JSON.stringify(list)) }]);
}
const editJson = (files, name, run) => { const o = JSON.parse(files.get(name)); run(o); files.set(name, Buffer.from(JSON.stringify(o))); };

// ---- Chiamate ----

const UA = 'Importa/1.0';
const upload = async (srv, who, body, ua = UA, headers = {}) => { const r = await fetch(`${srv.base}/api/modules/import`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'User-Agent': ua, Cookie: who.cookie, ...headers }, body }); return { status: r.status, body: await r.json() }; };
/** Carica e apre: restituisce il codice e il riepilogo, o il rifiuto. */
async function opened(srv, who, file, filePassword = '') {
  const up = await upload(srv, who, file);
  if (up.status !== 200) return up;
  const r = await who.call('POST', '/api/modules/import/open', { code: up.body.code, filePassword });
  return { ...r, code: up.body.code };
}
const preview = (who, o, choices) => who.call('POST', '/api/modules/import/preview', { code: o.code, choices: { ...o.body.choices, ...choices } });
const confirm = (who, o, p = o, more = {}) => who.call('POST', '/api/modules/import/confirm', { code: o.code, choices: p.body.choices, check: p.body.check, password: PASSWORD, ...more });

const SRC = tempDataDir('wattly_importa_da_');
const DST = tempDataDir('wattly_importa_a_');
const ROUND = tempDataDir('wattly_importa_giro_');
const all = [SRC, DST, ROUND];
let srv;
const start = async (dir, env = {}) => { srv = startOrderly(dir, PORT, { ...MODULES_ON, ...env }); await srv.ready(); return srv; };
const signedIn = async () => { const s = session(srv.base, UA); await s.login('admin', PASSWORD); return s; };

try {
  // ==== Il Wattly da cui si esporta ====
  const portal = addPortalModule(SRC, { name: 'Portale Inventato', config: { contractPages: ['/pagina-pratiche'] } });
  fs.writeFileSync(at(SRC, 'moduli', 'lettore', 'index.js'), CODE);
  await start(SRC);
  let A = await adminSession(srv.base, UA);
  const addPeople = async (names) => { for (const [name, role] of names) await A.call('POST', '/api/users', { username: name, password: 'Provvisoria1', nome: name, cognome: 'Prova', email: `${name}@example.com`, roleId: await roleId(A, role) }); };
  await addPeople([['anna', 'agent'], ['bruno', 'agent']]);
  await A.call('PUT', `/api/portal/${portal}/account`, { username: 'utente-mio', password: 'parola-del-portale', savePassword: true, autoSync: true });
  for (const d of ['modulistica/prova', 'portale']) fs.mkdirSync(at(SRC, d), { recursive: true });
  fs.writeFileSync(at(SRC, 'modulistica', 'prova', 'a.pdf'), 'documento-a');
  fs.writeFileSync(at(SRC, 'modulistica', 'prova', 'b.pdf'), 'documento-b');
  fs.writeFileSync(at(SRC, 'portale', 'piano.pdf'), 'piano');
  const now = '2026-02-01T08:00:00.000Z';
  sql(SRC, (d) => {
    const id = (q, v) => d.prepare(q).get(v).id;
    const [anna, bruno] = ['anna', 'bruno'].map((u) => id('SELECT id FROM users WHERE username = ?', u));
    const supplier = id('SELECT id FROM suppliers WHERE slug = ?', 'alfa-inventata');
    d.prepare("UPDATE suppliers SET notes = 'Nota a mano' WHERE id = ?").run(supplier);
    d.prepare("INSERT INTO agencies (name, portal_id, created_at, updated_at) VALUES ('Agenzia Inventata', ?, ?, ?)").run(portal, now, now);
    d.prepare("INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (NULL, ?, '{\"maxAgeYears\":75}', ?)").run(supplier, now);
    d.prepare("INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, '{\"maxAgeYears\":70}', ?)").run(id('SELECT id FROM agencies WHERE name = ?', 'Agenzia Inventata'), supplier, now);
    d.prepare("INSERT INTO territorial_rules (supplier_slug, rule_kind, comune_display, provincia, updated_at) VALUES ('alfa-inventata', 'comuni', 'Comune Prova', 'MN', ?)").run(now);
    const doc = d.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, portal_id, synced_at) VALUES ('Alfa Inventata', 'alfa-inventata', 'x', ?, 'CTE', 1, ?, ?, ?)");
    doc.run('Condizioni.pdf', 'prova/a.pdf', portal, now);
    doc.run('Listino.pdf', 'prova/b.pdf', null, now);
    d.exec("UPDATE modulistica_items SET removed_at = '2026-01-15T12:00:00.000Z' WHERE file_name = 'Listino.pdf'");
    const plan = d.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, importo, pdf_path, synced_at) VALUES (?, ?, 'Alfa Inventata', ?, 12.5, 'piano.pdf', ?)");
    plan.run(portal, anna, 'Offerta 1', now);
    plan.run(portal, bruno, 'Offerta 2', now);
    const line = d.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, ragione_sociale, cf_piva, tipologia, pod_pdr, provvigione, stato, data_pagamento, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, 'RSSMRA80A01F205X', 'Luce', 'IT001E12345678', ?, 'OK', '2026-01-31', ?, ?)");
    line.run(portal, anna, 'r1', 'COD-777', 'CLIENTE UNO', 30, now, now);
    line.run(portal, bruno, 'r2', 'COD-778', 'CLIENTE DUE', 40, now, now);
  });
  check((await A.call('PUT', `/api/suppliers/${sql(SRC, (d) => d.prepare("SELECT id FROM suppliers WHERE slug = 'alfa-inventata'").get().id)}`, { rules: { maxAgeYears: 77 } })).status === 200, 'preparazione: una regola cambiata a mano');
  const exported = async (groups, filePassword = '') => { const r = await A.call('POST', '/api/modules/lettore/export', { groups, filePassword, filePasswordAgain: filePassword, password: PASSWORD }); if (r.status !== 200) throw new Error(`esportazione ${groups}: ${JSON.stringify(r.body)}`); return r.body; };
  const files = { programma: await exported([]) };
  for (const g of ALL.slice(0, 4)) files[g] = await exported([g]);
  files.accesso = await exported(['accesso'], FILE_PASSWORD);
  const open4 = await exported(ALL.slice(0, 4));
  const full = await exported(ALL, FILE_PASSWORD);
  // L'agenzia che Wattly crea da sé quando qualcuno salva un accesso: l'importazione non crea agenzie
  // I nomi scritti nel database a server spento arrivano in maiuscolo, come ogni anagrafica
  const source = JSON.parse(JSON.stringify(moduleData(SRC, 'admin')).replaceAll('Agenzia Inventata', 'AGENZIA INVENTATA').replaceAll('"supplier_label":"Alfa Inventata"', '"supplier_label":"ALFA INVENTATA"'));
  source.agencies = source.agencies.filter((a) => a.name !== 'PORTALE INVENTATO');
  await srv.stop();

  // ==== Un Wattly vuoto ====
  await start(DST);
  A = await adminSession(srv.base, UA);
  await addPeople([['anna', 'agent'], ['bruno', 'agent'], ['ufficio', 'backoffice']]);
  sql(DST, (d) => {
    d.prepare("INSERT INTO agencies (name, created_at, updated_at) VALUES ('agenzia inventata', ?, ?)").run(now, now);
    const anna = d.prepare("SELECT id FROM users WHERE username = 'anna'").get().id;
    // Ogni colonna obbligatoria che la prova non conosce: un valore qualunque
    const add = (table, known) => {
      const cols = d.prepare(`PRAGMA table_info(${table})`).all().filter((x) => x.name in known || (x.notnull && x.dflt_value === null && !x.pk)).map((x) => [x.name, known[x.name] ?? (/INT|REAL/.test(x.type) ? 1 : 'PROVA')]);
      return Number(d.prepare(`INSERT INTO ${table} (${cols.map(([n]) => n).join()}) VALUES (${cols.map(() => '?').join()})`).run(...cols.map(([, v]) => v)).lastInsertRowid);
    };
    const client = add('clients', { assigned_agent_id: anna, created_at: now, updated_at: now });
    add('contracts', { client_id: client, commodity: 'LUCE', crm_contract_code: 'COD-777', created_at: now, updated_at: now });
  });
  const counted = () => sql(DST, (d) => ['clients', 'contracts', 'users'].map((t) => d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
  const people = counted();

  // ---- Chi non può, richieste da altri siti, richieste senza senso ----
  const denied = [];
  for (const name of ['anna', 'ufficio']) {
    const s = session(srv.base, `Importa-${name}`);
    await s.login(name, 'Provvisoria1', `Definitiva-${name}-1`);
    denied.push((await upload(srv, s, files.programma, `Importa-${name}`)).status);
    for (const step of ['open', 'preview', 'confirm', 'cancel']) denied.push((await s.call('POST', `/api/modules/import/${step}`, { code: 'x' })).status);
  }
  check(denied.length === 10 && denied.every((x) => x === 403), 'agente e backoffice: 403 a ogni passo', denied.join());
  check((await upload(srv, A, files.programma, UA, { Origin: 'https://altro.example.com' })).status === 403, 'da un altro sito: rifiutato');
  check((await fetch(`${srv.base}/api/modules/import`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: files.programma })).status === 401, 'senza accesso: 401');
  check(same([(await A.call('POST', '/api/modules/import/open', { code: 'inventato' })).status, (await A.call('POST', '/api/modules/import/confirm', {})).status, (await A.call('POST', '/api/modules/import', { a: 1 })).status], [410, 400, 400]), 'codice inventato, dati mancanti, corpo che non è un file: rifiutati');

  // ---- File cattivi ----
  const empty = state(DST);
  const noChange = () => {};
  const flip = (b, i) => { const x = Buffer.from(b); x[i] ^= 1; return x; };
  const manifest = (change) => rebuilt(files.programma, (f, list) => { editJson(f, 'programma/modulo.json', change); const m = JSON.parse(f.get('programma/modulo.json')); list.module = { id: m.id, name: m.name, version: m.version }; });
  const bad = {
    'un testo qualunque': Buffer.from('non sono un modulo'), 'file vuoto': Buffer.alloc(0),
    'byte cambiato': flip(open4, 200), 'troncato': open4.subarray(0, open4.length - 30), 'cifrato troncato': full.subarray(0, 45),
    'percorso con ../': rebuilt(files.programma, noChange, [{ name: 'programma/../../../fuori.txt', data: 'x' }]),
    'percorso assoluto': rebuilt(files.programma, noChange, [{ name: 'C:/fuori.txt', data: 'x' }]),
    'collegamento': rebuilt(files.programma, noChange, [{ name: 'programma/ponte', data: '../../..', attributes: 0xa1ff0000 }]),
    'nomi doppi': rebuilt(files.programma, noChange, [{ name: 'programma/INDEX.js', data: 'x' }]),
    'nome riservato di Windows': rebuilt(files.programma, noChange, [{ name: 'programma/nul.txt', data: 'x' }]),
    'archivio gonfiato': rebuilt(files.programma, noChange, [{ name: 'programma/grande', data: Buffer.alloc(60 * 1024 ** 2) }]),
    'node_modules': rebuilt(files.programma, noChange, [{ name: 'programma/node_modules/x.js', data: 'x' }]),
    'voce fuori dall\'elenco': (() => { const f = unzip(files.programma); return zip([{ name: 'programma/in-piu.js', data: Buffer.from('x') }, ...[...f].map(([name, data]) => ({ name, data }))]); })(),
    'id che esce dalla cartella': manifest((m) => { m.id = '../../x'; }), 'per un Wattly più nuovo': manifest((m) => { m.wattly = '99.0.0'; }),
    'indirizzo che non è un sito': rebuilt(files.impostazioni, (f) => editJson(f, 'impostazioni.json', (o) => { o.portals[0].base_url = 'file:///C:/Windows'; })),
    'regola che non esiste': rebuilt(files.regole, (f) => editJson(f, 'regole.json', (o) => { o.suppliers[0].rules.allowedProfiles = 'tutti'; })),
    '__proto__': rebuilt(files.regole, (f) => f.set('regole.json', Buffer.from(f.get('regole.json').toString().replace('"rules":{', '"rules":{"__proto__":{"admin":true},'))))
  };
  const accepted = [];
  for (const [what, file] of Object.entries(bad)) {
    const r = await opened(srv, A, file, FILE_PASSWORD);
    if (![400, 409, 413].includes(r.status) || !r.body.error) accepted.push(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    if (!noTemp(DST)) accepted.push(`${what}: file provvisori rimasti`);
  }
  check(!accepted.length, `${Object.keys(bad).length} file cattivi: tutti rifiutati, con il motivo e senza file provvisori`, accepted.join('\n'));
  check(!changed(empty, state(DST)) && !fs.existsSync(at(DST, '..', 'fuori.txt')) && !ran(DST), 'dopo i file cattivi: database e cartelle come prima', changed(empty, state(DST)));

  // ---- Password del file ----
  const wrongFile = await opened(srv, A, full, 'sbagliata');
  const noPassword = await A.call('POST', '/api/modules/import/open', { code: wrongFile.code });
  const retried = await A.call('POST', '/api/modules/import/open', { code: wrongFile.code, filePassword: FILE_PASSWORD });
  check(wrongFile.status === 400 && wrongFile.body.field === 'filePassword' && noPassword.body.field === 'filePassword' && retried.status === 200, 'password del file sbagliata o mancante: si può riprovare', JSON.stringify([wrongFile.body, noPassword.body, retried.status]));
  await A.call('POST', '/api/modules/import/cancel', { code: wrongFile.code });
  check(noTemp(DST) && (await preview(A, { ...retried, code: wrongFile.code })).status === 410 && !changed(empty, state(DST)), 'annullata: file tolti, il codice non vale più, niente è cambiato');

  files.documenti = rebuilt(files.documenti, (f) => editJson(f, 'documenti.json', (o) => { o.documents[0].box_url = 'javascript:alert(1)'; }));
  // ---- Casella per casella ----
  for (const g of ['programma', ...ALL]) {
    const o = await opened(srv, A, files[g], g === 'accesso' ? FILE_PASSWORD : '');
    if (o.status !== 200) { check(false, `casella ${g}`, JSON.stringify(o.body)); continue; }
    const before = state(DST);
    const wrong = await confirm(A, o, o, { password: 'sbagliata' });
    if (g === 'programma') check(wrong.status === 400 && wrong.body.field === 'password' && !changed(before, state(DST)), 'password di Wattly sbagliata: niente è cambiato', JSON.stringify(wrong.body));
    const r = await confirm(A, o);
    check(r.status === 200 && noTemp(DST) && !ran(DST), `solo «${g}»: importato, nessun file provvisorio, il codice del modulo non è partito`, JSON.stringify(r.status === 200 ? r.body.outcome : r.body));
  }
  check(sql(DST, (d) => d.prepare('SELECT COUNT(*) AS n FROM modulistica_items WHERE box_url IS NOT NULL').get().n) === 0, 'documento con un indirizzo javascript: entra senza indirizzo');
  check(sql(DST, (d) => !d.prepare("SELECT enabled FROM modules WHERE id = 'lettore'").get()?.enabled), 'il modulo nuovo resta spento');
  const link = sql(DST, (d) => d.prepare("SELECT line_key, contract_id IS NOT NULL AS linked, client_id IS NOT NULL AS client FROM portal_contracts ORDER BY line_key").all().map((x) => Object.values(x)));
  check(same(link, [['r1', 1, 1], ['r2', 0, 0]]) && same(counted(), people), 'righe collegate solo alla pratica con lo stesso codice; nessun cliente, pratica o utente in più', JSON.stringify([link, counted()]));
  check(ran(DST) === false && (await A.call('PUT', '/api/modules/lettore', { enabled: true })).status === 200, 'acceso dalla pagina');
  await srv.stop();
  await start(DST);
  A = await signedIn();
  check(ran(DST), 'dopo l\'accensione e il riavvio il modulo gira');
  check(!differs(source, moduleData(DST, 'admin')), 'fornitori, regole a mano, zone, portale, CTE, piani, righe e accesso uguali all\'altro Wattly', differs(source, moduleData(DST, 'admin')));

  const names = async (q) => (await A.call('GET', `/api/modulistica${q}`)).body.items.map((it) => [it.fileName, it.removedDate, it.isLocal]);
  const views = [await names(''), await names('?storico=1')];
  check(same(views, [[['Condizioni.pdf', null, true]], [['Listino.pdf', '2026-01-15', true]]]), 'documento ritirato: arriva con il suo file e resta solo nello Storico', JSON.stringify(views));

  // ==== Il modulo c'è già, acceso ====
  let o = await opened(srv, A, full, FILE_PASSWORD);
  const kinds = (p) => Object.values(p.body.outcome.groups).flatMap((g) => Object.values(g)).reduce((s, t) => ({ fresh: s.fresh + t.fresh, same: s.same + t.same, different: s.different + t.different }), { fresh: 0, same: 0, different: 0 });
  check(o.status === 200 && o.body.sameProgram && o.body.installed.on && kinds(o).fresh === 0 && kinds(o).different === 0, 'stesso file di nuovo: tutto uguale', JSON.stringify(o.body.outcome));
  const secret = sql(DST, (d) => {
    d.exec("UPDATE portal_contracts SET stato = 'KO', provvigione = 5 WHERE line_key = 'r1'; UPDATE commission_plans SET importo = 1; UPDATE territorial_rules SET provincia = 'VR'; UPDATE modulistica_items SET category = 'Altro' WHERE file_name = 'Listino.pdf'");
    d.exec("UPDATE suppliers SET notes = 'Nota di qui'; UPDATE portals SET name = 'Nome di qui'; UPDATE portal_accounts SET username = 'utente-di-qui'");
    return d.prepare('SELECT secret_enc AS s FROM portal_accounts').get().s;
  });
  fs.writeFileSync(at(DST, 'modulistica', sql(DST, (d) => d.prepare("SELECT local_path AS p FROM modulistica_items WHERE file_name = 'Condizioni.pdf'").get().p)), 'documento-di-qui');
  const mine = state(DST);
  const stale = await confirm(A, o, o, { trust: true });
  check(stale.status === 409 && stale.body.code === 'RIEPILOGO_CAMBIATO' && !changed(mine, state(DST)), 'dati cambiati dopo il riepilogo: la conferma non vale più', JSON.stringify(stale.body));
  let p = await preview(A, o, {});
  check(p.status === 200 && kinds(p).different >= 7 && !changed(mine, state(DST)), 'riepilogo: conta le voci diverse e non scrive niente', JSON.stringify([kinds(p), changed(mine, state(DST))]));
  const untrusted = await confirm(A, o, p);
  check(untrusted.status === 400 && untrusted.body.field === 'trust' && !changed(mine, state(DST)), 'modulo acceso: senza «mi fido» non si importa', JSON.stringify(untrusted.body));
  const kept = await confirm(A, o, p, { trust: true });
  const after = state(DST);
  delete after.tables.app_settings; delete mine.tables.app_settings;
  check(kept.status === 200 && !changed(mine, after), '«Tieni i miei»: le voci diverse restano com\'erano', changed(mine, after) || JSON.stringify(kept.body.error));

  o = await opened(srv, A, full, FILE_PASSWORD);
  p = await preview(A, o, { keep: 'file' });
  check(!same(p.body.totals.before, p.body.totals.after), 'totali delle provvigioni prima e dopo, già nel riepilogo', JSON.stringify(p.body.totals));

  const [first, other] = o.body.agents.map((x) => x.key);
  const twins = await preview(A, o, { agents: { [first]: o.body.users[0].id, [other]: o.body.users[0].id } });
  const nobody = await preview(A, o, { agents: {} });
  check(twins.status === 400 && twins.body.field === 'agents' && !nobody.body.outcome.groups.pratiche && nobody.body.outcome.left.some((x) => x.why === 'agents' && x.n === 5), 'due agenti del file alla stessa persona: rifiutato; «Non importare»: righe, piani e accessi restano fuori', JSON.stringify([twins.body, nobody.body.outcome]));

  // ---- Copia di sicurezza che non riesce ----
  const before = state(DST);
  const backupDir = `${DST}_backup`;
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.writeFileSync(backupDir, 'un file al posto della cartella');
  const noBackup = await confirm(A, o, p, { trust: true });
  fs.rmSync(backupDir);
  check(noBackup.status === 500 && noBackup.body.error.includes('copia di sicurezza') && !changed(before, state(DST)), 'copia di sicurezza non riuscita: niente è cambiato', JSON.stringify(noBackup.body));

  const replaced = await confirm(A, o, p, { trust: true });
  check(replaced.status === 200 && !differs(source, moduleData(DST, 'admin')), '«Usa quelli del file»: tutto uguale all\'altro Wattly', differs(source, moduleData(DST, 'admin')) || JSON.stringify(replaced.body.error));
  check(sql(DST, (d) => d.prepare('SELECT secret_enc AS s FROM portal_accounts').get().s) !== secret && !JSON.stringify(sql(DST, (d) => d.prepare('SELECT * FROM audit_log').all())).includes('parola-del-portale'), 'password del portale cifrata di nuovo con la chiave di qui, mai nel registro');
  const docFiles = fs.readdirSync(at(DST, 'modulistica'), { recursive: true }).filter((f) => f.endsWith('.pdf')).length;
  check(docFiles === 2, 'il file sostituito è stato tolto', String(docFiles));

  // ---- Un altro modulo con lo stesso id, versione più vecchia, un'importazione per volta ----
  const stranger = await opened(srv, A, manifest((m) => { m.name = 'Tutt\'altro'; }));
  check(stranger.status === 409 && stranger.body.error.includes('altro modulo'), 'stesso id e nome diverso: rifiutato', JSON.stringify(stranger.body));
  const older = await opened(srv, A, manifest((m) => { m.version = '0.9.0'; }));
  const still = state(DST);
  const refusedOld = await confirm(A, older, older, { trust: true });
  check(older.body.older && refusedOld.status === 400 && refusedOld.body.field === 'older' && !changed(still, state(DST)), 'versione più vecchia: serve una conferma in più', JSON.stringify(refusedOld.body));
  await A.call('POST', '/api/users', { username: 'capo', password: 'Provvisoria1', nome: 'Capo', cognome: 'Prova', email: 'capo@example.com', roleId: await roleId(A, 'admin') });
  const B = session(srv.base, 'Importa-capo');
  await B.login('capo', 'Provvisoria1', 'Definitiva-capo-1');
  const [second, stolen] = [await upload(srv, B, files.programma, 'Importa-capo'), await B.call('POST', '/api/modules/import/confirm', { code: older.code, choices: older.body.choices, check: older.body.check, password: 'Definitiva-capo-1', trust: true, older: true })];
  check(second.status === 409 && stolen.status === 410, 'un altro Amministratore: aspetta, e non può usare il codice di chi ha caricato', JSON.stringify([second.body, stolen.body]));
  await A.call('POST', '/api/modules/import/cancel', { code: older.code });

  const log = sql(DST, (d) => d.prepare("SELECT path, status, user_name AS who FROM audit_log WHERE path LIKE '/api/modules/import%' ORDER BY id").all().map((x) => ({ ...x })));
  check(log.some((x) => x.path === `/api/modules/import/confirm?modulo=lettore&versione=1.0.0&contenuto=programma,${ALL.join()}&scelta=file` && x.status === 200 && x.who) && log.some((x) => x.path.endsWith('&scelta=miei')) && !log.some((x) => x.path.includes('preview')),
    'registro attività: chi, modulo, versione, contenuto e scelta', JSON.stringify(log.slice(-6)));

  // ==== Server chiuso di colpo in ogni punto della scrittura ====
  const next = rebuilt(open4, (f, list) => {
    editJson(f, 'programma/modulo.json', (m) => { m.version = '1.1.0'; });
    list.module.version = '1.1.0';
    f.set('programma/nuovo.txt', Buffer.from('versione nuova'));
    editJson(f, 'pratiche.json', (x) => { x.rows[0].provvigione = 99; });
    editJson(f, 'documenti.json', (x) => { x.documents[0].file = 'file/000002'; });
  });
  const seen = {};
  for (const point of ['nota', 'spostamento 1', 'spostamento 2', 'spostamento 3', 'prima del commit', 'dopo il commit']) {
    await srv.stop();
    await start(DST, { WATTLY_MODULE_STOP: point });
    A = await signedIn();
    // Come dopo due minuti di lavoro: chiuso prima, Wattly spegnerebbe il modulo, ed è un'altra cosa
    sql(DST, (d) => { d.exec('UPDATE modules SET started_at = NULL, bad_starts = 0'); });
    const was = state(DST);
    const x = await opened(srv, A, next);
    const y = x.status === 200 ? await preview(A, x, { keep: 'file' }) : x;
    const answer = y.status === 200 ? await confirm(A, x, y, { trust: true }).then((r) => `${r.status} ${JSON.stringify(r.body.error)}`, () => 'chiuso') : JSON.stringify(y.body);
    await Promise.race([srv.exited, new Promise((r) => { setTimeout(r, 5000); })]);
    seen[point] = answer;
    await start(DST);
    A = await signedIn();
    const is = state(DST);
    const done = point === 'dopo il commit';
    const version = JSON.parse(fs.readFileSync(at(DST, 'moduli', 'lettore', 'modulo.json'))).version;
    const row = sql(DST, (d) => d.prepare("SELECT provvigione AS p FROM portal_contracts WHERE line_key = 'r1'").get().p);
    check(answer === 'chiuso' && noTemp(DST) && (done ? version === '1.1.0' && row === 99 && fs.existsSync(at(DST, 'moduli', 'lettore', 'nuovo.txt')) : version === '1.0.0' && !changed(was, is)),
      `chiuso di colpo, «${point}»: al riavvio ${done ? 'l\'importazione è completa' : 'è tutto come prima'}`, JSON.stringify([answer, version, row, done ? '' : changed(was, is)]));
    const documents = sql(DST, (d) => d.prepare('SELECT local_path AS p FROM modulistica_items WHERE local_path IS NOT NULL').all().map((r) => r.p));
    check(documents.every((f) => fs.existsSync(path.resolve(at(DST, 'modulistica'), f))) && (await A.call('GET', '/api/modules')).body.modules.find((m) => m.id === 'lettore')?.active !== false, `«${point}»: ogni documento ha il suo file e il modulo funziona`);
  }

  // Chiuso mentre si guarda il riepilogo: i file provvisori spariscono all'avvio
  const waiting = await opened(srv, A, files.programma);
  const left = !noTemp(DST);
  sql(DST, (d) => { d.exec('UPDATE modules SET started_at = NULL, bad_starts = 0'); });
  await srv.kill();
  await start(DST);
  A = await signedIn();
  check(waiting.status === 200 && left && !fs.existsSync(at(DST, 'importazione')), 'chiuso durante il riepilogo: all\'avvio la cartella provvisoria sparisce');

  // ==== Pagina ====
  const toOpen = at(DST, 'prova.wattly-modulo');
  fs.writeFileSync(toOpen, full);
  const browser = await openBrowser();
  try {
    for (const [width, height, mobile] of [[1920, 1080, false], [375, 760, true]]) {
      const page = await browser.newPage({ width, height, mobile });
      const looks = async (what) => {
        const wide = await page.eval("[document.documentElement.scrollWidth - innerWidth, Math.max(...[...document.querySelectorAll('dialog[open] *')].map((e) => e.scrollWidth - e.clientWidth && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr-only') ? e.scrollWidth - e.clientWidth : 0))]");
        const contrast = await page.eval('__t.lowContrast()');
        check(wide[0] <= 0 && wide[1] <= 1 && !contrast.length, `${width} px, ${what}: niente esce di lato, testi leggibili`, JSON.stringify([wide, contrast]));
        if (process.env.SCREENSHOTS) await page.screenshot(path.join(process.env.SCREENSHOTS, `importa-${width}-${what}.png`));
      };
      await page.signIn(srv.base, 'admin', PASSWORD);
      await page.goto(`${srv.base}/impostazioni/moduli`);
      await page.click('button', 'Importa modulo');
      await page.see('Un modulo è un programma');
      await looks('inizio');
      await page.upload('dialog[open] input[type=file]', [toOpen]);
      await page.see('Password del file');
      await page.fill('Password del file', 'sbagliata');
      await page.click('button', 'Apri il file');
      await page.see('La password del file è sbagliata');
      await page.fill('Password del file', FILE_PASSWORD);
      await page.click('button', 'Apri il file');
      await page.see('Riepilogo');
      await page.see('più vecchia della 1.1.0 installata');
      check(await page.eval("[...document.querySelectorAll('dialog[open] input[name=keep]')].map((x) => x.checked).join()") === 'true,false', `${width} px: «Tieni i miei» già scelto`);
      await looks('riepilogo');
      await page.click('css', '[data-group=accesso] input');
      await page.until("!document.querySelector('[data-group=accesso] input').checked && !document.querySelector('dialog[open] fieldset').disabled", 'casella tolta');
      await page.click('css', 'dialog[open] input[name=keep]:not(:checked)');
      await page.see('Cambiano i totali delle provvigioni');
      await page.fill('La tua password di Wattly', PASSWORD);
      await page.click('button', 'Importa');
      await page.see('conferma che ti fidi');
      await looks('conferma');
      await page.eval("[...document.querySelectorAll('dialog[open] input[type=checkbox]')].slice(-2).forEach((x) => { if (!x.checked) x.click(); })");
      await page.click('button', 'Importa');
      await page.see('importato.');
      await page.see('Riavvia Wattly per usare la versione del file');
      check(await page.eval("!!__t.button('Riavvia')"), `${width} px: alla fine c'è «Riavvia»`);
      await looks('fine');
      await page.goto(`${srv.base}/impostazioni/dati#registro`);
      await page.see('differenze dal file');
      check(!page.errors.length, `${width} px: nessun errore nella pagina`, page.errors.join('; '));
      // La seconda larghezza riparte dalla versione nuova
      if (!mobile) { const x = await opened(srv, A, next); const y = await preview(A, x, { keep: 'file' }); await confirm(A, x, y, { trust: true }); }
    }
  } finally { await browser.close(); }
  check(noTemp(DST), 'alla fine nessun file provvisorio');

  // ==== Esportato, eliminato e importato di nuovo nello stesso Wattly ====
  await srv.stop();
  addPortalModule(ROUND, { name: 'Portale Inventato' });
  fs.writeFileSync(at(ROUND, 'moduli', 'lettore', 'index.js'), CODE);
  await start(ROUND);
  A = await adminSession(srv.base, UA);
  await addPeople([['anna', 'agent'], ['bruno', 'agent']]);
  const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, n)]);
  const LOGOS = "SELECT origin, source, data FROM supplier_logos WHERE slug = 'alfa-inventata' ORDER BY origin";
  const logosNow = () => sql(ROUND, (d) => d.prepare(LOGOS).all().map((l) => [l.origin, l.source, l.data && Buffer.from(l.data).toString('base64')]));
  /** Una pratica con la sua fornitura, e le righe che la riguardano. `client` = di chi è il cliente */
  const adder = (d) => {
    const insert = (table, row) => Number(d.prepare(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row)).lastInsertRowid);
    // Importato di nuovo, il portale ha un altro numero
    const round = d.prepare('SELECT id FROM portals').get().id;
    const user = (name) => d.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
    const times = { created_at: now, updated_at: now };
    const contract = (owner, pod, more) => {
      const client = insert('clients', { assigned_agent_id: user(owner), client_type: 'PRIVATE', display_name: `CLIENTE ${pod}`, ...times });
      const point = insert('supply_points', { client_id: client, commodity: 'LUCE', code: pod, ...times });
      return insert('contracts', { client_id: client, supply_point_id: point, assigned_agent_id: user(owner), supplier_name: 'Alfa Inventata', commodity: 'LUCE', status: 'PAGATO', commission_paid: 30, payment_date: '2026-06-30', ...more, ...times });
    };
    const row = (key, pod, date, contractId, more = {}) => insert('portal_contracts', {
      portal_id: round, user_id: user('anna'), line_key: key, pod_pdr: pod, data_contratto: date, tipologia: 'Luce', gestore: 'Alfa Inventata', stato: 'Pagato', provvigione: 30, data_pagamento: '2026-06-30', first_seen_at: now, last_seen_at: now,
      contract_id: contractId, client_id: contractId && d.prepare('SELECT client_id AS c FROM contracts WHERE id = ?').get(contractId).c, ...more
    });
    return { contract, row, round };
  };
  const links = () => sql(ROUND, (d) => Object.fromEntries(d.prepare('SELECT line_key, contract_id FROM portal_contracts ORDER BY line_key').all().map((r) => [r.line_key, r.contract_id])));
  fs.mkdirSync(at(ROUND, 'modulistica'), { recursive: true });
  const DOCS = ['foto.jpg', 'foto.jpeg', 'foto.png', 'listino.xlsm', 'pagina.html', 'disegno.svg'];
  sql(ROUND, (d) => {
    const { contract, row, round } = adder(d);
    row('codice', 'IT001E00000001', '2026-03-01', contract('anna', 'IT001E00000001', { crm_contract_code: 'COD-1', portal_upload_date: '2026-03-01' }), { contract_code: 'COD-1' });
    row('caricamento', 'it001e 0000 0002', '2026-03-02', contract('anna', 'IT001E00000002', { portal_upload_date: '2026-03-02', sign_date: '2026-02-20' }));
    row('italiana', 'IT001E00000003', '03/04/2026', contract('anna', 'IT 001E00000003', { portal_upload_date: '2026-04-03' }));
    row('firma', 'IT001E00000004', '04/03/2026', contract('anna', 'IT001E00000004', { portal_upload_date: '2026-03-09', sign_date: '2026-03-04' }));
    const doc = d.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, portal_id, synced_at) VALUES ('Alfa Inventata', 'alfa-inventata', 'x', ?, 'ALTRO', 1, ?, ?, ?)");
    for (const name of DOCS) { fs.writeFileSync(at(ROUND, 'modulistica', name), `contenuto di ${name}`); doc.run(name, name, round, now); }
    const logo = d.prepare("INSERT INTO supplier_logos (slug, type, data, version, origin, source, updated_at) VALUES ('alfa-inventata', 'image/png', ?, ?, ?, ?, ?)");
    logo.run(png(1), 'v1', 'PORTALE', null, now);
    logo.run(png(2), 'v2', 'SITO', 'https://alfa.example.com', now);
  });
  const good = { links: links(), logos: logosNow() };
  const roundFile = await exported(ALL.slice(0, 4));
  await A.call('PUT', '/api/modules/lettore', { enabled: false });
  await srv.stop();
  await start(ROUND);
  A = await signedIn();
  const goodbye = (await A.call('GET', '/api/modules/lettore/removal')).body;
  const removed = await A.call('DELETE', '/api/modules/lettore', { check: goodbye.check, password: PASSWORD });
  check(removed.status === 200 && !logosNow().length && !Object.keys(links()).length, 'eliminato: righe e loghi non ci sono più', JSON.stringify(removed.body));
  let back = await opened(srv, A, roundFile);
  const returned = await confirm(A, back);
  const left2 = Object.fromEntries((returned.body.outcome?.left ?? []).map((x) => [x.why, x.n]));
  check(returned.status === 200 && same(links(), good.links) && !left2.unlinked, 'importato di nuovo: ogni riga ritrova la sua pratica, con il codice, il giorno di caricamento o quello della firma', JSON.stringify([links(), good.links, left2]));
  check(same(goodbye.totals.before, back.body.totals.after) && goodbye.totals.before.paid === 120, 'totali delle provvigioni uguali a prima dell\'esportazione: nessuna pratica contata due volte', JSON.stringify([goodbye.totals.before, back.body.totals.after]));
  check(same(logosNow(), good.logos), 'loghi del fornitore: tornati tutti', String(logosNow().length));

  // ---- Immagini e fogli con macro letti dal portale ----
  await A.call('PUT', '/api/modules/lettore', { enabled: true });
  await srv.stop();
  await start(ROUND);
  A = await signedIn();
  const list = (await A.call('GET', '/api/modulistica')).body.items;
  check(same(list.map((x) => x.fileName).sort(), DOCS.slice(0, 4).sort()) && left2.fileType === 2, 'immagini e .xlsm tornano, .html e .svg no', JSON.stringify([list.map((x) => x.fileName), left2]));
  const seenAs = [];
  for (const name of DOCS.slice(0, 4)) {
    const get = (what) => fetch(`${srv.base}/api/modulistica/${list.find((x) => x.fileName === name)?.id}/${what}`, { headers: { Cookie: A.cookie, 'User-Agent': UA } });
    const [view, down] = [await get('view'), await get('download')];
    seenAs.push([view.headers.get('content-type'), view.headers.get('content-disposition').split(';')[0], view.headers.get('x-content-type-options'), down.headers.get('content-disposition').split(';')[0], down.headers.get('x-content-type-options'), await view.text() === `contenuto di ${name}`]);
  }
  const image = (type) => [type, 'inline', 'nosniff', 'attachment', 'nosniff', true];
  check(same(seenAs, [image('image/jpeg'), image('image/jpeg'), image('image/png'), ['application/octet-stream', 'attachment', 'nosniff', 'attachment', 'nosniff', true]]), 'immagini aperte come immagini, .xlsm solo da scaricare', JSON.stringify(seenAs));
  const byHand = [];
  for (const name of DOCS) {
    const form = new FormData();
    form.append('file', new Blob(['x']), name);
    byHand.push((await fetch(`${srv.base}/api/modulistica/upload`, { method: 'POST', headers: { Cookie: A.cookie, 'User-Agent': UA }, body: form })).status);
  }
  check(byHand.every((s) => s === 400), 'a mano questi tipi restano rifiutati', byHand.join());

  // ---- Loghi: quello dell'utente, il file di prima, immagini che non vanno bene ----
  await A.call('PUT', '/api/suppliers/logo/alfa-inventata', { image: `data:image/png;base64,${png(9).toString('base64')}` });
  const own = logosNow();
  const [rulesOnly, choose] = [await exported(['regole']), async (file, keep) => { const o1 = await opened(srv, A, file); const p1 = o1.status === 200 ? await preview(A, o1, { keep }) : o1; return p1.status === 200 ? confirm(A, o1, p1, { trust: true }) : p1; }];
  const logoFile = (change) => rebuilt(rulesOnly, (f) => editJson(f, 'regole.json', (x) => { change(x.suppliers[0]); }));
  const theirs = [{ origin: 'PORTALE', source: 'javascript:alert(1)', data: png(5).toString('base64') }];
  const keepMine = await choose(logoFile((s) => { s.logos = theirs; }), 'mine');
  check(keepMine.status === 200 && same(logosNow(), own) && keepMine.body.outcome.groups.regole.logos.different === 1, 'logo dell\'utente: «Tieni i miei» non lo tocca e non lo copre', JSON.stringify(keepMine.body));
  const old = await choose(logoFile((s) => { delete s.logos; }), 'file');
  check(old.status === 200 && same(logosNow(), own), 'file di prima, senza loghi: entra e i loghi restano', JSON.stringify(old.body.error));
  const useTheirs = await choose(logoFile((s) => { s.logos = theirs; }), 'file');
  check(useTheirs.status === 200 && same(logosNow(), [['PORTALE', null, png(5).toString('base64')]]), '«Usa quelli del file»: i suoi loghi, senza un indirizzo che non è di un sito', JSON.stringify(logosNow()));
  const refusedLogos = [];
  for (const logos of [[{ ...theirs[0], data: Buffer.from('<html><script>1</script></html>').toString('base64') }], [{ ...theirs[0], data: Buffer.concat([png(1), Buffer.alloc(512 * 1024)]).toString('base64') }], [theirs[0], theirs[0]], [{ origin: 'MANUALE', source: null, data: null }], [{ ...theirs[0], origin: 'ALTRO' }]]) {
    refusedLogos.push((await opened(srv, A, logoFile((s) => { s.logos = logos; }))).status);
  }
  check(refusedLogos.every((s) => s === 400) && logosNow().length === 1, 'loghi che non sono immagini, troppo grandi o doppi: file rifiutato', refusedLogos.join());

  // ---- Righe che nel dubbio restano senza pratica ----
  const expected = sql(ROUND, (d) => {
    const { contract, row } = adder(d);
    const day = '2026-05-01';
    const date = { portal_upload_date: day };
    const x = (n) => `IT001E000001${String(n).padStart(2, '0')}`;
    // Due pratiche possibili sulla stessa fornitura e lo stesso giorno
    const twin = contract('anna', x(1), date);
    contract('anna', x(1), date);
    row('a-due pratiche', x(1), day, twin);
    // Luce e gas, stessa pratica
    const dual = contract('anna', x(2), { ...date, commodity: 'DUAL' });
    row('b-due righe', x(2), day, dual);
    row('b-due righe gas', x(2), day, dual, { tipologia: 'Gas' });
    contract('anna', x(3), date);
    row('c-mai collegata', x(3), day, null);
    // La prende la riga con il codice
    const taken = contract('anna', x(4), { ...date, crm_contract_code: 'COD-4' });
    row('d-gia presa', x(4), day, taken);
    row('d-con il codice', x(4), day, taken, { contract_code: 'COD-4' });
    row('e-di un altro', x(5), day, contract('bruno', x(5), date));
    row('f-altro codice', x(6), day, contract('anna', x(6), { ...date, crm_contract_code: 'COD-6' }), { contract_code: 'COD-X' });
    row('g-altro giorno', x(7), '2026-05-02', contract('anna', x(7), date));
    row('h-tipo ignoto', x(8), day, contract('anna', x(8), date), { tipologia: 'Fibra' });
    // Vale prima il giorno di caricamento: la seconda pratica ha quello solo come firma
    const first1 = contract('anna', x(9), date);
    contract('anna', x(9), { portal_upload_date: '2026-05-20', sign_date: day });
    row('i-caricata prima', x(9), day, first1);
    // Il codice non c'è ancora sulla pratica
    const bare = contract('anna', x(10), date);
    row('l-codice nuovo', x(10), day, bare, { contract_code: 'COD-10' });
    return { 'd-con il codice': taken, 'i-caricata prima': first1, 'l-codice nuovo': bare };
  });
  const doubtful = await exported(['pratiche']);
  sql(ROUND, (d) => d.exec('DELETE FROM portal_contracts'));
  const again = await choose(doubtful, 'mine');
  const found = links();
  const unlinked = Object.entries(found).filter(([, k]) => k === null).map(([key]) => key[0]).sort().join('');
  check(again.status === 200 && unlinked === 'abbcdefgh' && Object.entries({ ...good.links, ...expected }).every(([key, k]) => found[key] === k), 'due pratiche, due righe, mai collegata, già presa, di un altro agente, altro codice o giorno: restano senza pratica; le altre la ritrovano', JSON.stringify(found));
  check(again.body.outcome.left.find((x) => x.why === 'unlinked')?.n === 9, 'il riepilogo dice quante restano senza pratica', JSON.stringify(again.body.outcome.left));
  const sameAgain = await choose(doubtful, 'file');
  check(sameAgain.status === 200 && same(links(), found), 'importato un\'altra volta: non cambia niente');
} catch (e) { console.error('ERR ', e); c.fail(); } finally {
  await srv?.stop();
  await removeData(...all);
}
console.log(c.ok ? 'IMPORTAZIONE DEL MODULO E2E: TUTTO OK' : 'IMPORTAZIONE DEL MODULO E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
