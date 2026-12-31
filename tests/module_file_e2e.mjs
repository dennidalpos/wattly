// Esportazione di un modulo in un file: ogni casella porta i suoi dati e non gli altri, la password copre tutto, chi può chiederla, errori,
// interruzioni e pagina. Due agenti e dati inventati, cartella temporanea, nessuna richiesta verso l'esterno.
// La pagina si prova su web/dist: prima va compilata (npm run build).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import { openBrowser } from './browser.mjs';
import { addDataPortal, addPortalModule, adminSession, checker, MODULES_ON, removeData, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const c = checker();
const { check } = c;
const PORT = 3451;
const FILE_PASSWORD = 'Finestra-Verde-88';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Voci dello zip dall'indice in fondo: solo «stored» e «deflate», misure e controllo CRC tornano, niente zip64 né voci cifrate. */
function unzip(b) {
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('non è uno zip');
  if (b.includes(Buffer.from('PK\x06\x07', 'latin1'), Math.max(0, end - 20))) throw new Error('zip64');
  const out = new Map();
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [flags, method, crc, packed, size] = [b.readUInt16LE(at + 8), b.readUInt16LE(at + 10), b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24)];
    const [n, extra, comment, local] = [b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32), b.readUInt32LE(at + 42)];
    const name = b.toString('utf8', at + 46, at + 46 + n);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(from, from + packed);
    if (![0, 8].includes(method) || flags & 1 || out.has(name)) throw new Error(`voce non leggibile: ${name}`);
    const data = method ? zlib.inflateRawSync(raw) : raw;
    if (data.length !== size || zlib.crc32(data) !== crc) throw new Error(`voce rovinata: ${name}`);
    out.set(name, data);
    at += 46 + n + extra + comment;
  }
  return out;
}
/** Come lo aprirà l'importazione: la testata dà i parametri, l'etichetta in fondo dice se è tutto intatto. */
function decrypt(b, password) {
  if (b.toString('latin1', 0, 8) !== 'WATTLYMD' || b[8] !== 1) throw new Error('testata');
  const key = crypto.scryptSync(password.normalize('NFC'), b.subarray(12, 28), 32, { N: 2 ** b[9], r: b[10], p: b[11], maxmem: 256 * 1024 ** 2 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(28, 40)).setAAD(b.subarray(0, 40));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(40, -16)), d.final()]);
}
const fails = (run) => { try { run(); return false; } catch { return true; } };
const json = (files, name) => JSON.parse(files.get(name));
/** Tutto ciò che si può leggere nel file: i byte così come sono e ogni voce aperta. */
const readable = (b) => Buffer.concat([b, ...(b.toString('latin1', 0, 2) === 'PK' ? [...unzip(b)].flatMap(([n, d]) => [Buffer.from(n), d]) : [])]);

/** Un testo riconoscibile per ogni dato, con la casella a cui appartiene. Il nome del fornitore e quello dell'agenzia servono a più caselle. */
const MARKS = {
  programma: ['contenuto-del-programma'],
  regole: ['ScrittaAMano-1234'.toUpperCase(), 'Comune Zona Prova', 'REGOLA-AGENZIA'],
  documenti: ['Condizioni prova.pdf', 'testo-del-documento-a', 'Listino a mano.pdf', 'testo-del-documento-b'],
  impostazioni: ['Portale Inventato', 'portale.example.com', '/pagina-pratiche', 'testo-del-piano', 'Offerta del piano'],
  pratiche: ['CLIENTE INVENTATO UNO', 'RSSMRA80A01F205X', 'CLIENTE INVENTATO DUE', 'IT001E12345678', 'COD-777'],
  accesso: ['utente-di-chi-esporta', 'parola-di-chi-esporta']
};
/** Mai, in nessun file. */
const NEVER = ['collega-anna', 'parola-di-anna', 'collega-bruno', 'parola-di-bruno', 'AdminProva2027', 'scrypt:', 'Fornitore Estraneo', 'Portale Estraneo', 'CLIENTE ESTRANEO', 'documento-estraneo', 'chiave-che-non-conosco'];

const DATA = tempDataDir('wattly_esporta_');
const portal = addPortalModule(DATA, { name: 'Portale Inventato', config: { contractPages: ['/pagina-pratiche'], chiave: 'chiave-che-non-conosco' } });
const other = addDataPortal(DATA, { name: 'Portale Estraneo', adapter: 'altro-tipo', baseUrl: 'https://estraneo.example.com' });
const MODULE = path.join(DATA, 'moduli', 'lettore');
fs.writeFileSync(path.join(MODULE, 'index.js'), `export default { suppliers: [{ slug: 'alfa-inventata', name: 'Alfa Inventata', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 } }],
  portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };`);
fs.mkdirSync(path.join(MODULE, 'dati'));
fs.writeFileSync(path.join(MODULE, 'dati', 'tabella è.txt'), 'contenuto-del-programma');
const TEMP = path.join(DATA, 'provvisori');
fs.mkdirSync(TEMP);
fs.writeFileSync(path.join(TEMP, 'rimasto.tmp'), 'interrotto');

let srv = startOrderly(DATA, PORT, MODULES_ON);
const db = () => { const d = new DatabaseSync(path.join(DATA, 'wattly.db')); d.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); return d; };
const sql = (run) => { const d = db(); try { return run(d); } finally { d.close(); } };
const tempEmpty = async () => { for (let i = 0; i < 50; i++) { if (!fs.existsSync(TEMP) || !fs.readdirSync(TEMP).length) return true; await wait(100); } return false; };
const ALL = ['regole', 'documenti', 'impostazioni', 'pratiche', 'accesso'];
const URL_ = '/api/modules/lettore/export';
const protectedBody = (groups, more = {}) => ({ groups, filePassword: FILE_PASSWORD, filePasswordAgain: FILE_PASSWORD, ...more });

try {
  await srv.ready();
  check(!fs.existsSync(TEMP), 'avvio: tolto ciò che aveva lasciato un\'esportazione interrotta');
  const A = await adminSession(srv.base, 'Esporta/1.0');
  const people = {};
  for (const [name, role] of [['anna', 'agent'], ['bruno', 'agent'], ['ufficio', 'backoffice']]) {
    await A.call('POST', '/api/users', { username: name, password: 'Provvisoria1', nome: name, cognome: 'Prova', email: `${name}@example.com`, roleId: await roleId(A, role) });
    people[name] = session(srv.base, `Esporta-${name}/1.0`);
    await people[name].login(name, 'Provvisoria1', `Definitiva-${name}-1`);
  }
  const role = await A.call('POST', '/api/roles', { name: 'Impostazioni sole', permissions: ['settings.manage'] });
  await A.call('POST', '/api/users', { username: 'tecnico', password: 'Provvisoria1', nome: 'Tecnico', cognome: 'Prova', email: 'tecnico@example.com', roleId: role.body.role?.id ?? sql((d) => d.prepare("SELECT id FROM roles WHERE name = 'Impostazioni sole'").get().id) });
  people.tecnico = session(srv.base, 'Esporta-tecnico/1.0');
  await people.tecnico.login('tecnico', 'Provvisoria1', 'Definitiva-tecnico-1');

  const linked = [];
  for (const [who, username, password] of [[A, 'utente-di-chi-esporta', 'parola-di-chi-esporta'], [people.anna, 'collega-anna', 'parola-di-anna'], [people.bruno, 'collega-bruno', 'parola-di-bruno']]) {
    linked.push((await who.call('PUT', `/api/portal/${portal}/account`, { username, password, savePassword: true, autoSync: true })).status);
  }
  check(same(linked, [200, 200, 200]), 'preparazione: tre accessi salvati', JSON.stringify(linked));

  // Documenti: due veri, uno sparito, due che porterebbero fuori dalla cartella (la chiave delle password)
  const docs = path.join(DATA, 'modulistica', 'prova');
  fs.mkdirSync(docs, { recursive: true });
  fs.mkdirSync(path.join(DATA, 'portale'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'a.pdf'), 'testo-del-documento-a');
  fs.writeFileSync(path.join(docs, 'b.pdf'), 'testo-del-documento-b');
  fs.writeFileSync(path.join(docs, 'c.pdf'), 'documento-estraneo');
  fs.writeFileSync(path.join(DATA, 'portale', 'piano.pdf'), 'testo-del-piano');
  fs.symlinkSync(DATA, path.join(DATA, 'modulistica', 'ponte'), 'junction');
  const KEY = fs.readFileSync(path.join(DATA, '.secret.key'), 'utf8').trim();
  sql((d) => {
    const now = new Date().toISOString();
    const [anna, bruno] = ['anna', 'bruno'].map((u) => d.prepare('SELECT id FROM users WHERE username = ?').get(u).id);
    const supplier = d.prepare("SELECT id FROM suppliers WHERE slug = 'alfa-inventata'").get().id;
    d.prepare("UPDATE suppliers SET notes = 'NOTA SCRITTAAMANO-1234' WHERE id = ?").run(supplier);
    d.prepare("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES ('estraneo', 'Fornitore Estraneo', '{}', ?)").run(now);
    d.prepare("INSERT INTO agencies (name, portal_id, created_at, updated_at) VALUES ('Agenzia Inventata', ?, ?, ?)").run(portal, now, now);
    const agency = d.prepare("SELECT id FROM agencies WHERE name = 'Agenzia Inventata'").get().id;
    d.prepare("INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (NULL, ?, '{\"borderlineNotes\":[\"REGOLA-AGENZIA\"]}', ?)").run(supplier, now);
    d.prepare("INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, '{\"maxAgeYears\":70}', ?)").run(agency, supplier, now);
    d.prepare("INSERT INTO territorial_rules (supplier_slug, rule_kind, comune_display, provincia, updated_at) VALUES ('alfa-inventata', 'comuni', 'Comune Zona Prova', 'MN', ?)").run(now);
    const logo = d.prepare("INSERT INTO supplier_logos (slug, type, data, version, origin, updated_at) VALUES (?, 'image/png', ?, 'v1', ?, ?)");
    logo.run('alfa-inventata', Buffer.from('logo-del-fornitore'), 'MANUALE', now);
    logo.run('alfa-inventata', null, 'PORTALE', now);
    logo.run('estraneo', Buffer.from('documento-estraneo'), 'MANUALE', now);
    const doc = d.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, is_local, local_path, portal_id, synced_at) VALUES (?, ?, 'x', ?, 'CTE', 1, ?, ?, ?)");
    doc.run('Alfa Inventata', 'alfa-inventata', 'Condizioni prova.pdf', 'prova/a.pdf', portal, now);
    doc.run('Alfa Inventata', 'ALFA-inventata', 'Listino a mano.pdf', path.join(docs, 'b.pdf'), null, now);
    doc.run('Alfa Inventata', 'alfa-inventata', 'Sparito.pdf', 'prova/manca.pdf', portal, now);
    doc.run('Alfa Inventata', 'alfa-inventata', 'Fuori.pdf', '../.secret.key', portal, now);
    doc.run('Alfa Inventata', 'alfa-inventata', 'Ponte.pdf', 'ponte/.secret.key', portal, now);
    doc.run('Fornitore Estraneo', 'estraneo', 'documento-estraneo.pdf', 'prova/c.pdf', other, now);
    const plan = d.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, importo, pdf_path, synced_at) VALUES (?, ?, 'Alfa Inventata', ?, 12.5, ?, ?)");
    plan.run(portal, anna, 'Offerta del piano', 'piano.pdf', now);
    plan.run(portal, bruno, 'Offerta del piano 2', 'piano.pdf', now);
    const line = d.prepare('INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_code, ragione_sociale, cf_piva, pod_pdr, provvigione, stato, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, 33.5, \'OK\', ?, ?)');
    line.run(portal, anna, 'r1', 'COD-777', 'CLIENTE INVENTATO UNO', 'RSSMRA80A01F205X', 'IT001E12345678', now, now);
    line.run(portal, bruno, 'r2', 'COD-778', 'CLIENTE INVENTATO DUE', '12345678903', '00881234567890', now, now);
    d.prepare("UPDATE modulistica_items SET removed_at = '2026-01-15T12:00:00.000Z' WHERE file_name = 'Listino a mano.pdf'").run();
    line.run(other, bruno, 'r3', 'COD-999', 'CLIENTE ESTRANEO', '00743110157', '', now, now);
  });

  // ---- Che cosa si può esportare ----
  const choices = await A.call('GET', URL_);
  const counts = Object.fromEntries((choices.body.groups ?? []).map((g) => [g.id, g.counts]));
  check(same(counts, { regole: { suppliers: 1, agencyRules: 2, zones: 1, logos: 1 }, documenti: { documents: 5 }, impostazioni: { portals: 1, plans: 2 }, pratiche: { rows: 2 }, accesso: { accounts: 1 } })
    && choices.body.program.files === 3 && choices.body.groups.find((g) => g.id === 'documenti').missing === 3 && choices.body.groups.every((g) => g.bytes > 0), 'quantità, peso e file mancanti di ogni casella', JSON.stringify(choices.body));

  // ---- Una casella per volta ----
  const exported = async (body) => { const r = await A.call('POST', URL_, body); return { r, b: Buffer.isBuffer(r.body) ? r.body : Buffer.alloc(0) }; };
  const checkMarks = (files, inside, what) => {
    const wrong = Object.entries(MARKS).flatMap(([g, list]) => list.filter((m) => files.includes(Buffer.from(m)) !== inside.includes(g)).map((m) => `${g}: ${m}`));
    const leaked = [...NEVER, KEY].filter((m) => files.includes(Buffer.from(m)));
    check(!wrong.length && !leaked.length, what, [...wrong, ...leaked.map((m) => `mai: ${m === KEY ? 'chiave' : m}`)].join('; '));
  };
  for (const groups of [[], ...ALL.slice(0, 4).map((g) => [g])]) {
    const { r, b } = await exported({ groups });
    if (r.status !== 200) { check(false, `casella ${groups}`, JSON.stringify(r.body)); continue; }
    checkMarks(readable(b), ['programma', ...groups], `solo «${groups[0] ?? 'programma'}»: ci sono i suoi dati e non gli altri`);
    const files = unzip(b);
    const list = json(files, 'elenco.json');
    const rest = [...files].filter(([n]) => n !== 'elenco.json');
    check([...files.keys()].at(-1) === 'elenco.json' && list.format === 1 && same(list.module, { id: 'lettore', name: 'Lettore di prova', version: '1.0.0' }) && same(Object.keys(list.groups), groups)
      && same(list.files, rest.map(([name, d]) => ({ name, bytes: d.length, sha256: crypto.createHash('sha256').update(d).digest('hex') }))), `solo «${groups[0] ?? 'programma'}»: elenco con quantità, misure e impronte di ogni voce`, JSON.stringify(list));
    if (groups[0] === 'documenti') {
      check(same(JSON.parse(r.headers.get('x-wattly-export')), { missing: 3, unreadable: 0 }) && same(json(files, 'documenti.json').documents.map((d) => [d.file_name, d.file]), [['Condizioni prova.pdf', 'file/000001'], ['Listino a mano.pdf', 'file/000002'], ['Sparito.pdf', null], ['Fuori.pdf', null], ['Ponte.pdf', null]]),
        'documenti: quelli spariti o fuori dalla cartella si saltano e si contano', files.get('documenti.json').toString());
      check(r.headers.get('content-disposition').includes('lettore-1.0.0.wattly-modulo') && r.headers.get('cache-control') === 'no-store', 'nome del file, mai tenuto dal browser', r.headers.get('content-disposition'));
    }
    if (groups[0] === 'documenti') check(same(json(files, 'documenti.json').documents.map((d) => d.removed_at).filter(Boolean), ['2026-01-15T12:00:00.000Z']), 'documenti: uno ritirato lo dice anche nel file');
    if (groups[0] === 'pratiche') check(same(json(files, 'pratiche.json').rows.map((r) => r.linked), [0, 0]), 'pratiche: ogni riga dice se aveva la sua pratica');
    if (groups[0] === 'impostazioni') {
      const s = json(files, 'impostazioni.json');
      check(same(s.plans.map((p) => [p.agent.email, p.file]), [['anna@example.com', 'file/000001'], ['bruno@example.com', 'file/000001']]) && s.portals[0].agencies.includes('Agenzia Inventata') && same(Object.keys(s.portals[0].config), ['contractPages']), 'impostazioni: piani di ogni agente, lo stesso PDF una volta sola, solo le voci conosciute', files.get('impostazioni.json').toString());
    }
    if (groups[0] === 'regole') {
      check(same(json(files, 'regole.json').suppliers[0].logos, [{ origin: 'PORTALE', source: null, data: null }, { origin: 'MANUALE', source: null, data: Buffer.from('logo-del-fornitore').toString('base64') }]), 'regole: i loghi del fornitore, e il segno di quello del portale tolto a mano');
      const s = json(files, 'regole.json').suppliers[0];
      check(s.module?.module_id === 'lettore' && same(s.agencies.map((a) => [a.agency, a.direct]), [[null, 1], ['Agenzia Inventata', 0]]) && s.zones[0].direct === 0 && s.module.rules.maxAgeYears === 80 && !('maxAgeYears' in s.rules), 'regole: del modulo, dei fornitori diretti, delle agenzie per nome e zone', JSON.stringify(s));
    }
    if (groups[0] === 'pratiche') {
      const rows = json(files, 'pratiche.json').rows;
      check(rows.every((x) => !Object.keys(x).some((k) => /^(id|client_id|contract_id|user_id|portal_id|check_contract_id)$/.test(k))) && same(rows.map((x) => x.agent.email), ['anna@example.com', 'bruno@example.com']) && rows[0].linked === 0, 'pratiche: codici e agente, mai numeri interni', JSON.stringify(rows[0]));
    }
  }

  // ---- File con password ----
  const { r: full, b: locked } = await exported(protectedBody(ALL, { password: 'AdminProva2027' }));
  check(full.status === 200 && locked.toString('latin1', 0, 8) === 'WATTLYMD', 'con password: tutte le caselle', JSON.stringify(full.status));
  const seen = [...Object.values(MARKS).flat(), ...NEVER, 'Lettore di prova', 'lettore', 'elenco.json', 'programma', 'PK\x03\x04', KEY, FILE_PASSWORD].filter((m) => locked.includes(Buffer.from(m, 'utf8')));
  check(!seen.length, 'con password: nel file non si legge niente, nemmeno il nome del modulo', seen.join('; '));
  const open = decrypt(locked, FILE_PASSWORD);
  checkMarks(readable(open), ['programma', ...ALL], 'con password: aperto, ci sono tutti i dati e nessun accesso dei colleghi');
  check(same(json(unzip(open), 'accesso.json').accounts.map((a) => [a.site, a.username, a.password]), [['https://portale.example.com', 'utente-di-chi-esporta', 'parola-di-chi-esporta']]), 'accesso: solo il proprio, con il sito a cui vale');
  check(fails(() => decrypt(locked, 'Finestra-Verde-89')), 'password sbagliata: rifiutata');
  const changed = [9, 20, 30, 41, locked.length >> 1, locked.length - 1].filter((i) => { const x = Buffer.from(locked); x[i] ^= 1; return !fails(() => decrypt(x, FILE_PASSWORD)); });
  check(!changed.length, 'un byte cambiato si vede: testata, contenuto, etichetta', changed.join());
  const again = (await exported(protectedBody([]))).b;
  check(!again.subarray(12, 40).equals(locked.subarray(12, 40)), 'sale e iv nuovi per ogni file');

  // ---- Richieste rifiutate ----
  const refused = async (body, field) => { const r = await A.call('POST', URL_, body); return r.status === 400 && r.body.field === field ? '' : `${JSON.stringify(body)}: ${r.status} ${JSON.stringify(r.body)}`; };
  const wrong = [
    await refused({ groups: ['accesso'], password: 'AdminProva2027' }, 'filePassword'),
    await refused(protectedBody(['accesso'], { password: 'sbagliata' }), 'password'),
    await refused(protectedBody(['accesso']), 'password'),
    await refused({ groups: [], filePassword: 'corta', filePasswordAgain: 'corta' }, 'filePassword'),
    await refused({ groups: [], filePassword: FILE_PASSWORD, filePasswordAgain: `${FILE_PASSWORD}x` }, 'filePasswordAgain'),
    await refused({ groups: ['tutto'] }, undefined)
  ].filter(Boolean);
  check(!wrong.length, 'accesso senza password sul file o con la propria sbagliata, password corta o diversa: rifiutati con il campo', wrong.join('; '));
  const denied = [];
  for (const [name, who] of Object.entries(people)) for (const [method, body] of [['GET'], ['POST', { groups: ['pratiche'] }]]) denied.push([name, method, (await who.call(method, URL_, body)).status]);
  check(denied.length === 8 && denied.every((d) => d[2] === 403) && (await people.tecnico.call('GET', '/api/modules')).status === 200, 'agente, backoffice e ruolo con le sole impostazioni: 403', JSON.stringify(denied));
  const foreign = await A.call('POST', URL_, { groups: [] }, { Origin: 'https://altro.example.com' });
  const unknown = [await A.call('GET', '/api/modules/inesistente/export'), await A.call('POST', '/api/modules/..%2F..%2Fwattly.db/export', { groups: [] })].map((r) => r.status);
  check(foreign.status === 403 && same(unknown, [404, 404]), 'da un altro sito, modulo che non c\'è o fuori dalla cartella: rifiutati', JSON.stringify([foreign.status, unknown]));

  // ---- Password salvata che non si legge ----
  const secret = sql((d) => { const x = d.prepare("SELECT secret_enc AS s FROM portal_accounts WHERE username = 'utente-di-chi-esporta'").get().s; d.prepare("UPDATE portal_accounts SET secret_enc = 'v1:AAAA:AAAA:AAAA' WHERE username = 'utente-di-chi-esporta'").run(); return x; });
  const noSecret = await exported(protectedBody(['accesso'], { password: 'AdminProva2027' }));
  check(JSON.parse(noSecret.r.headers.get('x-wattly-export')).unreadable === 1 && json(unzip(decrypt(noSecret.b, FILE_PASSWORD)), 'accesso.json').accounts[0].password === null, 'password salvata illeggibile: va solo il nome utente, e si dice');
  sql((d) => { d.prepare("UPDATE portal_accounts SET secret_enc = ? WHERE username = 'utente-di-chi-esporta'").run(secret); });

  // ---- Interruzioni: niente resta sul disco e la volta dopo funziona ----
  check(await tempEmpty(), 'file provvisori tolti dopo ogni esportazione');
  fs.writeFileSync(path.join(docs, 'a.pdf'), crypto.randomBytes(120 * 1024 ** 2));
  const audits = () => sql((d) => d.prepare("SELECT path, status, user_name AS who FROM audit_log WHERE path LIKE '/api/modules/%/export%' ORDER BY id").all().map((x) => ({ ...x })));
  const before = audits().length;
  const stop = new AbortController();
  // Connessione sua (`agent: false`): una già aperta può cadere proprio mentre parte la richiesta. L'errore si riporta intero: il solo nome non dice perché
  const left = new Promise((done) => {
    const r = http.request(srv.base + URL_, { method: 'POST', agent: false, signal: stop.signal, headers: { 'Content-Type': 'application/json', Cookie: A.cookie, 'User-Agent': 'Esporta/1.0' } }, (res) => { res.resume(); done(`risposta ${res.statusCode}`); });
    r.on('error', (e) => done(e.name === 'AbortError' ? e.name : `${e.name} ${e.code} ${e.message}`));
    r.end(JSON.stringify({ groups: ['documenti'] }));
  });
  for (let i = 0; i < 100 && !(fs.existsSync(TEMP) && fs.readdirSync(TEMP).length); i++) await wait(20);
  const twice = await A.call('POST', URL_, { groups: [] });
  stop.abort();
  check(await left === 'AbortError' && twice.status === 409 && await tempEmpty(), 'chiusa la pagina mentre il file si prepara: tolto; una esportazione per volta', JSON.stringify([await left, twice.status, twice.body?.error]));
  const cut = new AbortController();
  const partial = await fetch(srv.base + URL_, { method: 'POST', signal: cut.signal, headers: { 'Content-Type': 'application/json', Cookie: A.cookie, 'User-Agent': 'Esporta/1.0' }, body: JSON.stringify({ groups: ['documenti'] }) });
  await partial.body.getReader().read();
  cut.abort();
  check(partial.status === 200 && await tempEmpty(), 'scaricamento interrotto: file provvisorio tolto');
  check(audits().slice(before).some((x) => x.path === `${URL_}?contenuto=programma,documenti&password=no` && x.status === 200), 'scaricamento interrotto: nel registro c\'è lo stesso', JSON.stringify(audits().slice(before)));
  fs.writeFileSync(path.join(docs, 'a.pdf'), 'testo-del-documento-a');

  // ---- Registro attività ----
  const log = audits();
  check(log.filter((x) => x.path === `${URL_}?contenuto=programma,${ALL.join()}&password=si` && x.status === 200 && x.who).length === 1 && log.some((x) => x.path === URL_ && x.status === 403) && log.some((x) => x.path === URL_ && x.status === 400),
    'registro attività: chi, quale modulo, quali caselle, se protetto; anche i rifiuti', JSON.stringify(log));
  check(!JSON.stringify(sql((d) => d.prepare('SELECT * FROM audit_log').all())).includes(FILE_PASSWORD), 'la password del file non è nel registro');

  // ---- Modulo spento, cartella non valida, file che su un altro PC non si scriverebbe ----
  await A.call('PUT', '/api/modules/lettore', { enabled: false });
  await srv.stop();
  srv = startOrderly(DATA, PORT, MODULES_ON);
  await srv.ready();
  await A.login('admin', 'AdminProva2027');
  const off = await exported({ groups: ['regole', 'documenti'] });
  checkMarks(readable(off.b), ['programma', 'regole', 'documenti'], 'modulo spento: si esporta lo stesso');
  fs.symlinkSync(docs, path.join(MODULE, 'collegata'), 'junction');
  const link = await A.call('POST', URL_, { groups: [] });
  fs.rmdirSync(path.join(MODULE, 'collegata'));
  check(link.status === 409 && link.body.error.startsWith('Questo modulo non si può esportare'), 'cartella con un collegamento: rifiutata con il motivo', JSON.stringify(link.body));

  // ---- Pagina ----
  const browser = await openBrowser();
  try {
    for (const [width, height, mobile] of [[1920, 1080, false], [375, 760, true]]) {
      const page = await browser.newPage({ width, height, mobile });
      const downloads = path.join(DATA, `scaricati-${width}`);
      fs.mkdirSync(downloads);
      await page.cmd('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await page.signIn(srv.base, 'admin', 'AdminProva2027');
      await page.goto(`${srv.base}/impostazioni/moduli`);
      await page.click('button', 'Esporta Lettore di prova');
      await page.see('Che cosa mettere nel file');
      const boxes = await page.eval("[...document.querySelectorAll('dialog[open] input[type=checkbox]')].map((x) => [x.checked, x.disabled])");
      check(same(boxes, [[true, true], [true, false], [true, false], [true, false], [false, false], [false, false]]), `${width} px: caselle accese e spente come previsto`, JSON.stringify(boxes));
      const wide = await page.eval("[document.documentElement.scrollWidth - innerWidth, Math.max(...[...document.querySelectorAll('dialog[open] *')].map((e) => e.scrollWidth - e.clientWidth && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))]");
      check(wide[0] <= 0 && wide[1] <= 1, `${width} px: niente esce di lato`, JSON.stringify(wide));
      const contrast = await page.eval('__t.lowContrast()');
      check(!contrast.length, `${width} px: testi leggibili`, contrast.join('; '));
      await page.click('css', '[data-group=pratiche] input');
      await page.see('dati personali dei clienti');
      await page.click('css', '[data-group=accesso] input');
      await page.fill('Password del file', FILE_PASSWORD);
      await page.fill('Ripeti la password del file', FILE_PASSWORD);
      await page.fill('La tua password di Wattly', 'sbagliata');
      if (process.env.SCREENSHOTS) await page.screenshot(path.join(process.env.SCREENSHOTS, `esporta-${width}.png`));
      await page.click('button', 'Esporta');
      await page.see('Password errata');
      await page.fill('La tua password di Wattly', 'AdminProva2027');
      await page.click('button', 'Esporta');
      await page.see('esportato.');
      let file = '';
      for (let i = 0; i < 100 && !file; i++) { file = fs.readdirSync(downloads).find((f) => f.endsWith('.wattly-modulo')) ?? ''; await wait(100); }
      check(file === 'lettore-1.0.0.wattly-modulo' && unzip(decrypt(fs.readFileSync(path.join(downloads, file)), FILE_PASSWORD)).has('accesso.json'), `${width} px: file scaricato e apribile con la sua password`, file);
      await page.goto(`${srv.base}/impostazioni/dati#registro`);
      await page.see('Moduli · lettore · export (programma, regole, documenti, impostazioni, pratiche lette, accesso salvato, con password)');
      // La password sbagliata dà una risposta 400, che il browser scrive da sé in console: non è un errore della pagina
      check(!page.errors.length, `${width} px: nessun errore nella pagina`, page.errors.join('; '));
    }

    sql((d) => { d.exec('DELETE FROM portal_contracts'); });
    const page = await browser.newPage();
    await page.signIn(srv.base, 'admin', 'AdminProva2027');
    await page.goto(`${srv.base}/impostazioni/moduli`);
    await page.click('button', 'Esporta Lettore di prova');
    await page.see('Niente da esportare');
    check(await page.eval("document.querySelector('[data-group=pratiche] input').disabled"), 'casella senza dati: spenta, con «Niente da esportare»');
    const tech = await browser.newPage();
    await tech.signIn(srv.base, 'tecnico', 'Definitiva-tecnico-1');
    await tech.goto(`${srv.base}/impostazioni/moduli`);
    await tech.see('Lettore di prova');
    check(!(await tech.eval("!!__t.button('Esporta Lettore di prova')")), 'chi non è Amministratore non vede il pulsante');
  } finally { await browser.close(); }
  check(await tempEmpty(), 'alla fine nessun file provvisorio');
} catch (e) { console.error('ERR ', e); c.fail(); } finally {
  await srv.stop();
  // Il collegamento prima di tutto, da solo: tolta la cartella per intero si potrebbe seguirlo
  try { fs.rmdirSync(path.join(DATA, 'modulistica', 'ponte')); } catch { /* non ancora creato */ }
  await removeData(DATA);
}
console.log(c.ok ? 'FILE DEL MODULO E2E: TUTTO OK' : 'FILE DEL MODULO E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
