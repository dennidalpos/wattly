// Moduli dell'installazione (cartella <dati>/moduli): due moduli insieme, acceso e spento con riavvio, regole cambiate a mano e aggiornate,
// moduli rotti, permessi, backup, programma compilato. Moduli, fornitori e portali inventati, cartelle temporanee, nessuna richiesta verso
// l'esterno. La versione compilata si prova su server/dist: prima va compilata (npm run build).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addDataPortal, adminSession, APP, checker, fakeBillPdf, removeData, requireServer, roleId, session, startOrderly, tempDataDir } from './helpers.mjs';

const c = checker();
const { check } = c;
const ON = { WATTLY_NO_PRIVATE: '' };
const VERSION = JSON.parse(fs.readFileSync(path.join(APP, 'server', 'package.json'), 'utf8')).version;
const PASSWORD = 'AdminProva2027';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Cartella di un modulo; `manifest` e `code` null = file che manca. */
function put(data, folder, code, manifest = {}) {
  const dir = path.join(data, 'moduli', folder);
  fs.mkdirSync(dir, { recursive: true });
  const m = typeof manifest === 'string' ? manifest : manifest && JSON.stringify({ id: folder, name: `Modulo ${folder}`, version: '1.0.0', wattly: '1.0.0', ...manifest });
  if (m !== null) fs.writeFileSync(path.join(dir, 'modulo.json'), m);
  if (code !== null) fs.writeFileSync(path.join(dir, 'index.js'), code);
}
function sql(data, run) {
  const db = new DatabaseSync(path.join(data, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  try { return run(db); } finally { db.close(); }
}
const base = { allowedProfiles: ['PRIVATE', 'BUSINESS'], allowedOperations: ['SWITCH'] };
const source = (day) => [{ file: 'Vademecum.pdf', docDate: day, readAt: day }];

/** Modulo completo: fornitori, una PDA, aiuti per le bollette, zone e un portale finto, con gli oggetti presi dal programma. */
const full = (id, { suppliers, zone, hidden, file = true }) => `
import { sqlite, inTransaction, HttpError, validatePIVA, not, zoneCondition, DATA_DIR } from 'wattly';
import { label } from './altro.js';
const jobs = new Map();
export default {
  suppliers: ${JSON.stringify(suppliers)},
  pdaTemplates: [{ id: 'pda-${id}', supplierSlug: '${suppliers[0].slug}', supplierLabel: label, label: 'PDA ${id}', segment: 'privati', commodities: ['LUCE'], mode: 'overlay',
    file: '${id}.pdf', sourceFileName: '${id}.pdf', previewPages: [1], fields: [{ kind: 'text', page: 1, x: 50, y: 700, value: 'cognome' }, { kind: 'mark', page: 1, x: 50, y: 600, when: not('isBusiness') }] }],
  supplierPatterns: [{ name: 'Letto da ${id}', re: /marchio ${id}/gi }],
  billHints: { distributors: [{ name: 'Distributore ${id}', re: /rete ${id}/i }], issuerTaxIds: new Set([${id === 'uno' ? "'12345678903'" : "'00743110157'"}]), issuerEmailDomain: /${id}\\.example/i },
  portal: {
    adapter: 'finto-${id}',
    async testLogin(portal, user, password) {
      if (password !== '${id}') return { ok: false, code: 'INVALID_CREDENTIALS', message: 'Credenziali di un altro portale' };
      return { ok: true, code: 'OK', displayName: 'Agente ${id} ' + validatePIVA('00743110157').ok };
    },
    startSync(userId, portalId) {
      const now = new Date().toISOString();
      const job = { status: 'ok', trigger: 'manuale', startedAt: now, finishedAt: now, currentStep: '', log: ['Letto da ${id}'], result: { errors: [] } };
      inTransaction(() => {
        sqlite.prepare("UPDATE portal_accounts SET last_sync_at = ?, last_sync_status = 'ok' WHERE user_id = ? AND portal_id = ?").run(now, userId, portalId);
        sqlite.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, stato, first_seen_at, last_seen_at) VALUES (?, ?, 'riga', 'Cliente ${id}', 'In lavorazione', ?, ?) ON CONFLICT DO NOTHING").run(portalId, userId, now, now);
      });
      jobs.set(userId + ':' + portalId, job);
      return job;
    },
    getJob: (userId, portalId) => jobs.get(userId + ':' + portalId),
    hiddenPlans: (entries) => entries.map((e) => e.offerta === '${hidden}')${file ? `,
    async importContractsFile(portalId, userId, file, source) { if (!file.length) throw new HttpError(400, 'File vuoto'); return { rows: 1, reader: '${id}', portalId, changes: [] }; }` : ''}
  },
  territorial: { check: (p) => { zoneCondition('comuni'); if (!DATA_DIR) throw new Error(); const hit = p.provincia === 'MN'; return { status: hit ? '${zone}' : 'OK', blockers: ${zone === 'BLOCKED' ? `hit ? [{ severity: 'BLOCKER', code: 'Z', title: '${id}', detail: 'Zona ${id}' }] : []` : '[]'}, warnings: hit ? [{ severity: 'WARNING', code: 'W', title: 'Comune', detail: 'Avviso uguale' }] : [], info: [], matches: [] }; } }
};`;
const putFull = (data, id, options, manifest) => { put(data, id, full(id, options), manifest); fs.writeFileSync(path.join(data, 'moduli', id, 'altro.js'), `export const label = 'Etichetta ${id}';`); };
const supplier = (slug, name, rules) => ({ slug, name, rules: { ...base, ...rules } });
const UNO = { suppliers: [supplier('alfa', 'Alfa Prova', { maxAgeYears: 80, requireColorId: true, borderlineNotes: ['Nota uno'], sources: source('2026-01-01') }), supplier('comune', 'Comune Prova', { maxAgeYears: 81 }), supplier('tolto', 'Tolto Prova', {}), supplier('unito', 'Unito Prova', {})], zone: 'WARNING', hidden: 'Nascosta uno' };
const DUE = { suppliers: [supplier('beta', 'Beta Prova', { inventata: { a: 1 }, isActiveMandate: true, maxAgeYears: 75, requireStampForBusiness: true, maxBillAgeMonths: 3, sources: source('2026-01-01') }), supplier('comune', 'Comune Prova', { maxAgeYears: 60, requireColorId: true })], zone: 'BLOCKED', hidden: 'Nascosta due' };

const again = async (srv, ua) => { const s = session(srv.base, ua); await s.login('admin', PASSWORD); return s; };
const modulesOf = async (s) => (await s.call('GET', '/api/modules')).body;
const find = (list, id) => list.modules.find((m) => m.id === id);
const turn = (s, id, enabled) => s.call('PUT', `/api/modules/${id}`, { enabled });
const suppliersOf = async (s) => new Map((await s.call('GET', '/api/suppliers')).body.suppliers.map((x) => [x.slug, x]));
/** Il livello dell'agenzia di un modulo per un fornitore: regole che valgono, origine, versione. Senza agenzie, quello del fornitore. */
const levelOf = (s, moduleId) => {
  const a = s.affiliations.find((x) => x.rulesOrigin?.moduleId === moduleId);
  if (!a) return s;
  const rules = { ...a.base, ...a.differences };
  for (const k of Object.keys(rules)) if (rules[k] === null) delete rules[k];
  return { ...a, rules };
};

/** Due moduli insieme, poi cambi a mano, aggiornamento, spegnimento, tutto spento. */
async function together() {
  const DATA = tempDataDir('wattly_moduli_');
  const BACKUP = `${DATA}_backup`;
  let srv = startOrderly(DATA, 3440, ON);
  const restart = async (env = {}) => { await srv.stop(); srv = startOrderly(DATA, 3440, { ...ON, ...env }); await srv.ready(); return again(srv, 'Moduli/1.0'); };
  try {
    putFull(DATA, 'uno', UNO, { description: 'Descrizione inventata' });
    putFull(DATA, 'due', DUE);
    await srv.ready();
    let A = await adminSession(srv.base, 'Moduli/1.0');

    // Tutti spenti finché non si accendono
    let list = await modulesOf(A);
    const guide = await A.call('GET', '/api/modules/guide');
    const guideText = Buffer.isBuffer(guide.body) ? guide.body.toString('utf8') : String(guide.body ?? '');
    check(guide.status === 200 && String(guide.headers.get('content-type') || '').includes('text/markdown') && guideText.includes('WattlyModule'), 'guida moduli scaricabile (.md)', `${guide.status} ${guide.headers.get('content-type')} len=${guideText.length}`);
    check(list.modules.length === 2 && list.modules.every((m) => !m.enabled && !m.active && m.usable && !m.contents) && find(list, 'uno').description === 'Descrizione inventata' && find(list, 'uno').version === '1.0.0', 'moduli trovati nella cartella: spenti, con nome e versione', JSON.stringify(list));
    check((await suppliersOf(A)).size === 0 && !fs.existsSync(path.join(DATA, 'moduli', 'node_modules')), 'spenti: nessun fornitore, nessun codice caricato');

    // Permessi
    await A.call('POST', '/api/users', { profileUnlocked: true, username: 'agente', fullName: 'Agente Prova', password: 'AgenteProva2027', roleId: await roleId(A, 'agent') });
    const G = session(srv.base, 'Agente/1.0');
    await G.login('agente', 'AgenteProva2027', 'AgenteProva2028');
    const denied = [await G.call('GET', '/api/modules'), await turn(G, 'uno', true), await session(srv.base).call('GET', '/api/modules')].map((r) => r.status);
    check(same(denied, [403, 403, 401]) && !find(await modulesOf(A), 'uno').enabled, 'un agente non vede e non accende i moduli', denied.join());
    check((await turn(A, 'manca', true)).status === 404 && (await turn(A, '..%2F..', true)).status === 404 && (await A.call('PUT', '/api/modules/uno', {})).status === 400, 'modulo inesistente o scelta non valida: rifiutati');

    // Un fornitore già in archivio, con una voce diversa da quella del modulo e una che il modulo non ha
    sql(DATA, (db) => db.prepare("INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, updated_at) VALUES ('alfa', 'Alfa Mia', 'MANDATE_ACTIVE', 1, 1, ?, 'Nota mia', 'x')")
      .run(JSON.stringify({ ...base, slug: 'alfa', name: 'Alfa Mia', maxAgeYears: 70, requireColorId: true, borderlineNotes: ['Nota uno'], maxBillAgeMonths: 2, sources: source('2025-05-05') })));

    await turn(A, 'uno', true);
    list = (await turn(A, 'due', true)).body;
    check(list.modules.every((m) => m.enabled && !m.active) && (await suppliersOf(A)).size === 1, 'accesi: valgono solo dal prossimo avvio');

    A = await restart();
    list = await modulesOf(A);
    const uno = find(list, 'uno');
    check(list.modules.every((m) => m.enabled && m.active && !m.reason) && same(uno.contents, { suppliers: ['Alfa Prova', 'Comune Prova', 'Tolto Prova', 'Unito Prova'], pda: 1, portal: 'finto-uno', zones: true, bills: true }), 'dopo il riavvio: accesi, con ciò che portano', JSON.stringify(list));

    // Fornitori e origine delle regole
    let s = await suppliersOf(A);
    const alfa = levelOf(s.get('alfa'), 'uno');
    check(same([...s.keys()].sort((x, y) => x.localeCompare(y)), ['alfa', 'beta', 'comune', 'tolto', 'unito']) && levelOf(s.get('beta'), 'due').rules.maxAgeYears === 75 && !('inventata' in levelOf(s.get('beta'), 'due').rules) && s.get('beta').rules.isActiveMandate === false, 'fornitori dei due moduli insieme, senza le voci che Wattly non conosce');
    check(s.get('alfa').name === 'Alfa Mia' && s.get('alfa').notes === 'Nota mia' && alfa.rules.maxAgeYears === 70 && alfa.rules.maxBillAgeMonths === 2 && same(alfa.rulesOrigin.changed, { maxAgeYears: 80, maxBillAgeMonths: null }) && alfa.rules.sources[0].docDate === '2026-01-01',
      'regole già in archivio: le diverse sono cambiate a mano e restano, le uguali sono del modulo', JSON.stringify([alfa.rules, alfa.rulesOrigin]));
    check(levelOf(s.get('comune'), 'uno').rules.maxAgeYears === 81 && s.get('comune').rulesOrigin.moduleId === 'uno', 'moduli senza agenzia: le regole valgono per tutti, del primo acceso', JSON.stringify(s.get('comune').rulesOrigin));
    // Da qui ogni portale ha la sua agenzia: le regole di un modulo valgono solo per lei
    const readers = (await A.call('GET', '/api/portal/admin/portals')).body.portals;
    for (const [name, adapter] of [['Portale Uno', 'finto-uno'], ['Portale Due', 'finto-due']]) {
      const made = await A.call('POST', '/api/mandates/agencies', { name, portalId: readers.find((p) => p.adapter === adapter)?.id });
      check(made.status < 300, `agenzia collegata al portale di ${adapter}`, JSON.stringify(made.body));
    }
    s = await suppliersOf(A);
    const shared = s.get('comune');
    const both = ['uno', 'due'].map((id) => levelOf(shared, id));
    check(same(both.map((x) => [x.rules.maxAgeYears, Boolean(x.rules.requireColorId)]), [[81, false], [60, true]]) && both[0].key !== both[1].key && !shared.hasRules, 'fornitore in due moduli: ogni agenzia segue il suo, e il fornitore resta da compilare', JSON.stringify(shared.affiliations));
    const G2 = session(srv.base, 'Agente/1.0');
    await G2.login('agente', 'AgenteProva2028');
    check((await suppliersOf(G2)).get('alfa').affiliations.every((a) => a.rulesOrigin === null), 'l\'origine delle regole si dice solo a chi le gestisce');

    // PDA, bollette e zone
    const templates = (await A.call('GET', '/api/pda/templates')).body.templates;
    check(same(templates.map((t) => `${t.id} ${t.supplierLabel}`), ['pda-uno Etichetta uno', 'pda-due Etichetta due']), 'PDA dei due moduli, dai loro file', JSON.stringify(templates));
    const { PDFDocument } = requireServer('pdf-lib');
    const blank = await PDFDocument.create();
    blank.addPage([595, 842]);
    fs.writeFileSync(path.join(DATA, 'templates', 'pda', 'due.pdf'), await blank.save());
    const client = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'UNO' })).body.client;
    const filled = await A.call('POST', '/api/pda/fill', { clientId: client.id, templateId: 'pda-due' });
    check(filled.status === 200 && filled.headers.get('x-pda-filled') === '2', 'PDA di un modulo compilata', `${filled.status} ${filled.headers.get('x-pda-filled')}`);
    const readBill = async (id) => {
      const form = new FormData();
      form.append('file', new Blob([await fakeBillPdf({ via: `MARCHIO ${id} MARCHIO ${id} RETE ${id}` })], { type: 'application/pdf' }), 'bolletta.pdf');
      return (await A.call('POST', '/api/extraction/analyze', form)).body.analysis?.supplier;
    };
    const hinted = async (id, ownTax) => {
      const form = new FormData();
      form.append('file', new Blob([await fakeBillPdf({ via: `VIA ROMA 10 RETE ${id}`, name: `MARIO ROSSI P.IVA ${ownTax}`, pdr: `00881234567890 info@${id}.example` })], { type: 'application/pdf' }), 'bolletta.pdf');
      const { candidates } = (await A.call('POST', '/api/extraction/analyze', form)).body.analysis;
      return ['distributore', 'partitaIva', 'email'].map((f) => candidates.find((x) => x.field === f)?.value ?? null);
    };
    const bills = [await hinted('uno', '12345678903'), await hinted('due', '00743110157'), await hinted('tre', '01234567897')];
    check(same(bills, [['Distributore uno', null, null], ['Distributore due', null, null], [null, '01234567897', 'info@tre.example']]), 'bollette: distributore riconosciuto, partita IVA ed email della società mai proposte come del cliente', JSON.stringify(bills));
    const read = [await readBill('uno'), await readBill('due')];
    check(same(read, ['Letto da uno', 'Letto da due']), 'bollette: riconosciuti i fornitori dei due moduli', JSON.stringify(read));
    const zones = async (who) => (await who.call('GET', '/api/suppliers/territorial-check?supplierSlug=beta&provincia=MN')).body;
    let z = await zones(A);
    check(z.status === 'BLOCKED' && z.blockers.length === 1 && z.warnings.length === 1, 'zone: vale il controllo più severo, l\'avviso uguale una volta sola', JSON.stringify(z));

    // Portali: ognuno con il connettore del suo tipo. Li hanno registrati i moduli all'avvio, senza indirizzo perché non lo dicono
    const portals = async () => (await A.call('GET', '/api/portal/admin/portals')).body.portals;
    const born = (await portals()).sort((x, y) => x.adapter.localeCompare(y.adapter));
    check(same(born.map((p) => [p.name, p.baseUrl, p.adapter, p.moduleId, p.active]), [['Modulo due', 'https://', 'finto-due', 'due', true], ['Modulo uno', 'https://', 'finto-uno', 'uno', true]]),
      'portali: ogni modulo acceso ha il suo, con l\'indirizzo da inserire', JSON.stringify(born));
    const [p1, p2] = ['uno', 'due'].map((id) => born.find((p) => p.moduleId === id).id);
    const link = (id, password) => A.call('PUT', `/api/portal/${id}/account`, { username: 'agente', password, savePassword: true, autoSync: true });
    const early = await link(p1, 'uno');
    check(early.status === 409 && early.body.error.includes('Impostazioni → Moduli'), 'portale senza indirizzo: non ci si collega e si dice dove si scrive', JSON.stringify(early.body));
    for (const [id, name, adapter] of [[p1, 'Portale Uno', 'finto-uno'], [p2, 'Portale Due', 'finto-due']]) await A.call('PUT', `/api/portal/admin/portals/${id}`, { name, baseUrl: `https://${adapter}.example.com` });
    const wrong = await link(p2, 'uno');
    const linked = [await link(p1, 'uno'), await link(p2, 'due')].map((r) => r.body.displayName);
    check(wrong.status === 401 && same(linked, ['Agente uno true', 'Agente due true']), 'prova della password: dal connettore del portale', JSON.stringify([wrong.body, linked]));
    const jobs = [];
    for (const id of [p1, p2]) jobs.push((await A.call('POST', `/api/portal/${id}/sync`, {})).body.job?.log[0]);
    const mine = (await A.call('GET', '/api/portal')).body;
    check(same(jobs, ['Letto da uno', 'Letto da due']) && same(mine.portals.map((p) => [p.job?.log[0], Boolean(p.nextSyncAt)]), [['Letto da uno', true], ['Letto da due', true]]) && mine.readers.length === 2, 'aggiornamento e stato dal connettore giusto', JSON.stringify([jobs, mine]));
    const upload = async (id) => { const f = new FormData(); f.append('file', new Blob(['righe']), 'stati.xlsx'); if (id) f.append('portalId', String(id)); return A.call('POST', '/api/io/import/portal-export', f); };
    const files = [await upload(p1), await upload(p2), await upload()];
    check(files[0].body.reader === 'uno' && files[1].body.reader === 'due' && files[2].status === 400 && files[2].body.field === 'portalId', 'file degli stati: letto dal modulo del portale scelto; con due portali si chiede', JSON.stringify(files.map((f) => f.body)));
    const from = async (who) => (await who.call('GET', '/api/io/import/status')).body.affiliations;
    check(same((await from(A)).map((x) => [x.key[0], x.name, x.portalId]), [['a', 'Portale Due', p2], ['a', 'Portale Uno', p1]]) && same((await from(G)).map((x) => [x.key, x.portalId]), [[`p:${p1}`, p1], [`p:${p2}`, p2]]),
      'file degli stati: con il modulo acceso lo legge lui, anche per chi non ha ancora un mandato', JSON.stringify([await from(A), await from(G)]));
    sql(DATA, (db) => {
      const add = db.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, synced_at) VALUES (?, 1, 'Alfa Prova', ?, 'x')");
      for (const p of [p1, p2]) for (const o of ['Nascosta uno', 'Nascosta due']) add.run(p, o);
    });
    const plans = async () => (await A.call('GET', '/api/portal/commissions')).body.plans.map((x) => x.offerta).sort().join();
    check(await plans() === 'Nascosta due,Nascosta uno', 'piani nascosti: ogni modulo decide solo sui suoi', await plans());
    // PDF dei piani: una cartella accanto con lo stesso prefisso non deve aprirsi (#290)
    const outsideDir = path.join(DATA, 'portale_x');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(DATA, 'portale', 'piano_ok.pdf'), '%PDF-1.4 ok');
    fs.writeFileSync(path.join(outsideDir, 'segreto.pdf'), '%PDF-1.4 segreto');
    const [okPlanId, badPlanId] = sql(DATA, (db) => {
      const add = db.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, pdf_path, synced_at) VALUES (?, 1, 'Alfa Prova', ?, ?, 'x')");
      return [Number(add.run(p1, 'Pdf valido', 'piano_ok.pdf').lastInsertRowid), Number(add.run(p1, 'Pdf fuori', '../portale_x/segreto.pdf').lastInsertRowid)];
    });
    const [okPdf, badPdf] = [await A.call('GET', `/api/portal/plans/${okPlanId}/pdf`), await A.call('GET', `/api/portal/plans/${badPlanId}/pdf`)];
    check(okPdf.status === 200 && badPdf.status === 404, 'PDF di un piano: rifiutata una cartella accanto con lo stesso prefisso', `${okPdf.status},${badPdf.status}`);
    sql(DATA, (db) => { db.prepare('DELETE FROM commission_plans WHERE id IN (?, ?)').run(okPlanId, badPlanId); });
    fs.rmSync(outsideDir, { recursive: true, force: true });

    // Voci cambiate a mano e ritorno al valore del modulo, una per volta
    const of = { alfa: 'uno', beta: 'due' };
    const level = async (slug) => levelOf((await suppliersOf(A)).get(slug), of[slug]);
    const save = async (slug, change, back = []) => {
      const [x, l] = [(await suppliersOf(A)).get(slug), await level(slug)];
      return A.call('PUT', `/api/suppliers/${x.id}/affiliations/${l.key}`, { rulesVersion: l.rulesVersion, rules: Object.fromEntries(Object.entries({ ...l.differences, ...change }).filter(([k]) => !back.includes(k))) });
    };
    const edit = save;
    await edit('beta', { maxAgeYears: 66, requireStampForBusiness: null });
    let beta = await level('beta');
    await edit('alfa', { maxAgeYears: 70, maxBillAgeMonths: 4 });
    check(same(beta.rulesOrigin.changed, { maxAgeYears: 75, requireStampForBusiness: true }) && beta.rules.maxAgeYears === 66 && !beta.rules.requireStampForBusiness, 'voci cambiate dalla pagina: segnate, con il valore del modulo', JSON.stringify(beta.rulesOrigin));
    await edit('beta', { maxAgeYears: 75 });
    check(same(Object.keys((await level('beta')).rulesOrigin.changed), ['requireStampForBusiness']), 'riscritta uguale al modulo: torna del modulo');
    await edit('beta', { maxAgeYears: 66 });
    const old = await A.call('PUT', `/api/suppliers/${(await suppliersOf(A)).get('beta').id}/affiliations/${beta.key}`, { rulesVersion: 'vecchia', rules: {} });
    await save('alfa', {}, ['maxBillAgeMonths']);
    s = await suppliersOf(A);
    check(old.status === 409 && levelOf(s.get('beta'), 'due').rules.maxAgeYears === 66 && levelOf(s.get('alfa'), 'uno').rules.maxBillAgeMonths === 2 && same(levelOf(s.get('alfa'), 'uno').rulesOrigin.changed, { maxAgeYears: 80 }), 'modifica tolta: solo la voce chiesta, che torna al livello sotto, mai su regole cambiate intanto', JSON.stringify([old.status, s.get('alfa')]));
    check((await A.call('DELETE', `/api/suppliers/${s.get('tolto').id}`)).status === 200, 'fornitore di un modulo eliminato');
    check((await A.call('POST', `/api/suppliers/${s.get('unito').id}/merge-into/${s.get('beta').id}`)).status === 200, 'fornitore di un modulo unito a un altro');

    // Copia di sicurezza con la cartella dei moduli
    await A.call('PUT', '/api/settings', { backupDir: BACKUP });
    const backup = await A.call('POST', '/api/io/backup/run');
    check(backup.body.ok && ['modulo.json', 'index.js', 'altro.js'].every((f) => { const saved = path.join(backup.body.dir, backup.body.backupFolder, 'moduli', 'uno', f); return fs.existsSync(saved) && fs.readFileSync(saved).equals(fs.readFileSync(path.join(DATA, 'moduli', 'uno', f))); }), 'copia di sicurezza: ci sono i moduli', JSON.stringify(backup.body));

    // «due» aggiornato, «uno» spento
    DUE.suppliers[0].rules = { ...base, maxAgeYears: 77, requireStampForBusiness: true, maxBillAgeMonths: 6, requireColorId: true, sources: source('2026-06-06') };
    putFull(DATA, 'due', DUE, { version: '1.1.0' });
    await turn(A, 'uno', false);
    list = await modulesOf(A);
    check(find(list, 'due').runningVersion === '1.0.0' && find(list, 'due').version === '1.1.0' && !find(list, 'uno').enabled && find(list, 'uno').active, 'aggiornato e spento: tutto dal prossimo avvio', JSON.stringify(list));

    A = await restart();
    list = await modulesOf(A);
    s = await suppliersOf(A);
    beta = levelOf(s.get('beta'), 'due');
    check(find(list, 'due').active && !find(list, 'due').runningVersion && !find(list, 'uno').active && find(list, 'uno').contents.pda === 1, 'dopo il riavvio: uno spento, due aggiornato e ancora acceso');
    check(beta.rules.maxAgeYears === 66 && !beta.rules.requireStampForBusiness && beta.rules.maxBillAgeMonths === 6 && beta.rules.requireColorId === true && same(beta.rulesOrigin.changed, { maxAgeYears: 77, requireStampForBusiness: true }) && beta.rules.sources[0].docDate === '2026-06-06',
      'modulo aggiornato: le voci a mano restano, le altre lo seguono', JSON.stringify([beta.rules, beta.rulesOrigin]));
    /** Regole scritte a mano sull'agenzia del modulo, e quelle che il modulo ha lasciato nel database */
    const inDb = (slug) => sql(DATA, (db) => {
      const row = (q) => JSON.parse(db.prepare(q).get(slug).r);
      return { ...row(`SELECT r.rules_json AS r FROM supplier_module_rules r JOIN suppliers s ON s.id = r.supplier_id WHERE s.slug = ? AND r.module_id = '${of[slug]}'`),
        ...row(`SELECT r.rules_json AS r FROM affiliation_supplier_rules r JOIN suppliers s ON s.id = r.supplier_id JOIN agencies a ON a.id = r.agency_id JOIN portals p ON p.id = a.portal_id WHERE s.slug = ? AND p.module_id = '${of[slug]}'`) };
    });
    check(!s.has('alfa') && inDb('alfa').maxAgeYears === 70 && inDb('alfa').requireColorId === true, 'modulo spento: il suo fornitore non si vede, le regole restano salvate', JSON.stringify(inDb('alfa')));
    check(levelOf(s.get('comune'), 'due').rulesOrigin?.state === 'ON' && levelOf(s.get('comune'), 'due').rules.maxAgeYears === 60 && !s.has('tolto') && !s.has('unito'), 'fornitore in comune: resta con il modulo acceso', JSON.stringify(s.get('comune').affiliations));
    z = await zones(A);
    check((await A.call('GET', '/api/pda/templates')).body.templates.length === 1 && z.warnings.length === 1 && await readBill('uno') !== 'Letto da uno', 'modulo spento: niente PDA, zone e bollette sue');
    const after = (await A.call('GET', '/api/portal')).body.portals.map((p) => p.id);
    const rows = (await A.call('GET', '/api/portal/contracts')).body.rows;
    const off = [await A.call('POST', `/api/portal/${p1}/sync`, {}), await link(p1, 'uno'), await upload(p1)];
    check(same(after, [p2]) && rows.length === 1 && off.every((r) => r.status === 409 && r.body.error.includes('«Modulo uno»')) && (await upload()).body.reader === 'due', 'portale del modulo spento: non si vede e non si usa, motivo chiaro', JSON.stringify([after, off.map((r) => r.body)]));
    // La sua agenzia vale come una senza portale: il nome è quello dell'agenzia, che la prova aveva preso dal portale
    const sources = Object.fromEntries((await from(A)).map((x) => [x.name, x]));
    const generic = new FormData();
    generic.append('file', new Blob(['Codice pratica;Stato\r\nMAI-1;KO']), 'stati.csv');
    generic.append('affiliation', sources['Portale Uno'].key);
    check(sources['Portale Uno'].portalId === null && sources['Portale Due'].portalId === p2 && (await A.call('POST', '/api/io/import/status/columns', generic)).body.mapping?.status === 1, 'modulo spento: il file degli stati si legge abbinando le colonne', JSON.stringify(sources));
    const kept = await A.call('PUT', `/api/portal/admin/portals/${p1}`, { name: 'Portale Uno Bis', baseUrl: 'https://finto-uno.example.com' });
    const stored = sql(DATA, (db) => ({ ...db.prepare('SELECT name, adapter FROM portals WHERE id = ?').get(p1) }));
    check(kept.status === 409 && !(await portals()).some((p) => p.id === p1) && same(stored, { name: 'Portale Uno', adapter: 'finto-uno' }) && await plans() === 'Nascosta uno', 'portale del modulo spento: non si modifica, resta salvato, i suoi piani non si vedono', JSON.stringify([kept.body, stored, await plans()]));

    // Variabile che spegne tutto: la scelta resta
    A = await restart({ WATTLY_NO_PRIVATE: '1' });
    list = await modulesOf(A);
    s = await suppliersOf(A);
    check(list.allOff && list.modules.every((m) => !m.active) && find(list, 'due').enabled && (await A.call('GET', '/api/pda/templates')).body.templates.length === 0 && s.size === 0 && inDb('beta').maxAgeYears === 66, 'WATTLY_NO_PRIVATE=1: tutto fermo e nascosto, scelte e regole restano salvate', JSON.stringify([list, [...s.keys()]]));

    // Cartella tolta e «uno» riacceso, che non riprende il fornitore in comune finché l'altro è acceso
    await turn(A, 'uno', true);
    fs.rmSync(path.join(DATA, 'moduli', 'due'), { recursive: true });
    A = await restart();
    list = await modulesOf(A);
    s = await suppliersOf(A);
    check(!s.has('tolto') && !s.has('unito') && !s.has('beta'), 'fornitori eliminati o uniti a un altro: non tornano nemmeno con il loro modulo di nuovo acceso');
    check(find(list, 'due').reason === 'La cartella del modulo non c\'è più' && find(list, 'uno').active && levelOf(s.get('comune'), 'due').rulesOrigin?.state === 'PROBLEM' && levelOf(s.get('alfa'), 'uno').rules.maxAgeYears === 70, 'cartella tolta: il motivo si vede, le regole restano', JSON.stringify([list, s.get('comune').affiliations]));
    list = (await turn(A, 'due', false)).body;
    check(find(list, 'due').enabled === false && find(list, 'due').removable && !find(list, 'uno').removable, 'modulo senza cartella: si può spegnere e, finché restano i suoi dati, eliminare', JSON.stringify(list.modules));
  } finally { await srv.stop(); await removeData(DATA); }
}

/** Moduli che non funzionano: ognuno con il suo motivo, gli altri lavorano. */
async function broken() {
  const DATA = tempDataDir('wattly_moduli_rotti_');
  let srv = startOrderly(DATA, 3441, ON);
  try {
    const good = 'export default { suppliers: [] };';
    const portal = (adapter, site) => `export default { portal: { adapter: '${adapter}', ${site ? `site: ${site}, ` : ''}testLogin() {}, startSync() {}, getJob() {} } };`;
    const pda = "export default { pdaTemplates: [{ id: 'doppia', supplierSlug: 'x', supplierLabel: 'X', label: 'X', segment: 'privati', commodities: ['LUCE'], mode: 'overlay', file: 'x.pdf', sourceFileName: 'x.pdf', previewPages: [1], fields: [] }] };";
    // Non accendibili: motivo letto dalla cartella
    put(DATA, 'senza-manifesto', good, null);
    put(DATA, 'json-rotto', good, '{ "id": ');
    put(DATA, 'id-brutto', good, { id: '../fuori' });
    put(DATA, 'senza-nome', good, { name: '' });
    put(DATA, 'versione-brutta', good, { version: 'uno' });
    put(DATA, 'altro-nome', good, { id: 'nome-vero' });
    put(DATA, 'buono-copia', good, { id: 'buono' });
    put(DATA, 'senza-codice', null);
    put(DATA, 'troppo-nuovo', good, { wattly: '99.0.0' });
    // Una giunzione: il programma la leggerebbe, la copia di sicurezza no
    put(DATA, '../altrove', good, { id: 'collegato' });
    fs.symlinkSync(path.join(DATA, 'altrove'), path.join(DATA, 'moduli', 'collegato'), 'junction');
    // Accendibili, rotti al caricamento
    const LOADED = {
      'chiude': ['process.exit(3);', 'il programma si è chiuso mentre lo caricava'],
      'primo-portale': [portal('finto'), null],
      'sintassi': ['export default {', 'Errore nel codice'],
      'eccezione': ['throw new Error("rotto apposta");', 'rotto apposta'],
      'file-mancante': ['import "./manca.js"; export default {};', 'Errore nel codice'],
      'nome-sconosciuto': ['import { nonEsiste } from "wattly"; export default { nonEsiste };', 'Errore nel codice'],
      'senza-export': ['export const a = 1;', 'senza export default'],
      'forma-sbagliata': ['export default { suppliers: [{ slug: "x", name: "X", rules: { allowedProfiles: "tutti" } }] };', 'non è fatto come Wattly si aspetta'],
      'stesso-portale': [portal('finto'), 'In conflitto con il modulo «Modulo primo-portale»'],
      'sito-senza-nome': [portal('finto-a', "{ name: 'X', url: 'https://portale.example.com' }"), 'portal.site'],
      'sito-incompleto': [portal('finto-b', "{ name: 'Portale Prova', url: 'portale.example.com' }"), 'portal.site'],
      'sito-non-web': [portal('finto-c', "{ name: 'Portale Prova', url: 'javascript:alert(1)' }"), 'portal.site'],
      'sito-testo': [portal('finto-d', "'https://portale.example.com'"), 'portal.site'],
      'fonti-rotte': ['export default { suppliers: [{ slug: "x", name: "X", rules: { allowedProfiles: ["PRIVATE"], allowedOperations: ["SWITCH"], sources: [null] } }] };', 'suppliers, x, sources'],
      'prima-pda': [pda, null],
      'stessa-pda': [pda, 'hanno tutti e due la PDA doppia'],
      'attesa': ['await new Promise(() => { setInterval(() => {}, 1000); }); export default {};', 'non è finito entro 10 secondi'],
      'ciclo': ['while (true) { /* senza fine */ }', 'non è finito entro 10 secondi'],
      'buono': ['export default { suppliers: [{ slug: "buona", name: "Buona Prova", rules: { allowedProfiles: ["PRIVATE"], allowedOperations: ["SWITCH"] } }], territorial: { check() { throw new Error("rotto"); } } };', null]
    };
    for (const [id, [code]] of Object.entries(LOADED)) put(DATA, id, code);
    await srv.ready();
    let A = await adminSession(srv.base, 'Rotti/1.0');
    let list = await modulesOf(A);
    const WHY = { 'senza-manifesto': 'Manca il file modulo.json', 'json-rotto': 'non si legge', 'id-brutto': 'l\'id manca o non va bene', 'senza-nome': 'manca il nome', 'versione-brutta': 'manca la versione', 'altro-nome': 'deve chiamarsi', 'buono-copia': 'Stesso id', 'senza-codice': 'Manca il file index.js', 'collegato': 'è un collegamento', 'troppo-nuovo': `Serve Wattly 99.0.0 o più recente: questa è la versione ${VERSION}` };
    const bad = Object.entries(WHY).filter(([id, why]) => { const m = find(list, id); return m?.usable !== false || !m.reason.includes(why); });
    check(bad.length === 0, `cartelle non valide: ${Object.keys(WHY).length} motivi diversi`, JSON.stringify(bad.map(([id]) => find(list, id))));
    const no = await turn(A, 'troppo-nuovo', true);
    check(no.status === 409 && !find(await modulesOf(A), 'troppo-nuovo').enabled, 'una cartella non valida non si accende', JSON.stringify(no.body.error));
    for (const id of Object.keys(LOADED)) await turn(A, id, true);
    const english = await A.call('GET', '/api/modules', undefined, { 'X-Wattly-Lang': 'en' });
    check(find(english.body, 'senza-codice').reason === 'The file index.js is missing', 'motivi anche in inglese');

    // Il primo chiude il programma: l'avvio dopo lo lascia spento
    await srv.stop();
    srv = startOrderly(DATA, 3441, ON);
    const code = await srv.exited;
    srv = startOrderly(DATA, 3441, ON);
    await srv.ready();
    A = await again(srv, 'Rotti/1.0');
    list = await modulesOf(A);
    const wrong = Object.entries(LOADED).filter(([id, [, why]]) => { const m = find(list, id); return why ? m.active || !m.reason?.includes(why) : !m.active || m.reason; });
    check(code === 3 && wrong.length === 0, 'moduli rotti: ognuno con il suo motivo, gli altri funzionano', JSON.stringify([code, wrong.map(([id]) => find(list, id))]));
    check(['chiude', 'attesa', 'ciclo'].every((id) => !find(list, id).enabled) && find(list, 'eccezione').enabled, 'chi chiude il programma o non finisce viene spento, un errore si riprova', '');
    const s = await suppliersOf(A);
    check(s.has('buona') && !s.has('x'), 'i fornitori del modulo buono ci sono, quelli dei rotti no');
    const own = (await A.call('GET', '/api/portal/admin/portals')).body.portals;
    check(same(own.map((p) => p.moduleId), ['primo-portale']), 'portali: solo quello del modulo che funziona', JSON.stringify(own));
    const z = (await A.call('GET', '/api/suppliers/territorial-check?supplierSlug=buona&provincia=MN')).body;
    check(z.status === 'WARNING' && z.warnings[0].code === 'ZONE_NON_CONTROLLATE', 'controllo delle zone che dà errore: avviso, non «tutto a posto»', JSON.stringify(z));
    // Fonti rovinate già salvate da una versione di prima
    sql(DATA, (db) => db.prepare("UPDATE suppliers SET rules_json = json_set(rules_json, '$.sources', json(?)) WHERE slug = 'buona'").run(JSON.stringify([null, 3, { file: 'a.pdf' }, source('2026-01-01')[0]])));
    const saved = await A.call('GET', '/api/suppliers');
    check(saved.status === 200 && saved.body.suppliers[0].sources.items.length === 1, 'fonti rovinate nel database: la pagina si apre lo stesso', String(saved.status));
    // Riacceso dopo la correzione. Ogni modulo lascia un segno quando il suo codice parte: quelli spenti da Wattly non devono più partire
    const signed = (code) => `import fs from 'node:fs'; fs.writeFileSync(new URL('./partito', import.meta.url), ''); ${code}`;
    const ran = (id) => fs.existsSync(path.join(DATA, 'moduli', id, 'partito'));
    put(DATA, 'chiude', signed(good));
    for (const id of ['attesa', 'ciclo']) put(DATA, id, signed(LOADED[id][0]));
    list = (await turn(A, 'chiude', true)).body;
    check(find(list, 'chiude').enabled && !find(list, 'chiude').reason, 'spento da Wattly: corretto, si può riaccendere');
    await srv.stop();
    srv = startOrderly(DATA, 3441, ON);
    await srv.ready();
    list = await modulesOf(await again(srv, 'Rotti/1.0'));
    check(find(list, 'chiude').active && ran('chiude') && find(list, 'ciclo').reason && !ran('ciclo') && !ran('attesa'), 'avvio dopo: chi non finiva non parte più, quello corretto funziona', JSON.stringify(['chiude', 'ciclo', 'attesa'].map(ran)));
  } finally { await srv.stop(); await removeData(DATA); }
}

/** Il programma compilato, come nella versione installata: dati altrove, nessun TypeScript e nessun node_modules accanto al modulo. */
async function compiled() {
  const DATA = tempDataDir('wattly_moduli_dist_');
  const start = () => startOrderly(DATA, 3442, ON, { compiled: true });
  if (!fs.existsSync(path.join(APP, 'server', 'dist', 'server', 'src', 'plugins', 'start-guard.js'))) { check(false, 'versione compilata da rifare: npm run build'); return; }
  let srv = start();
  try {
    putFull(DATA, 'uno', { ...UNO, file: false });
    await srv.ready();
    await turn(await adminSession(srv.base, 'Compilato/1.0'), 'uno', true);
    await srv.stop();
    srv = start();
    await srv.ready();
    const A = await again(srv, 'Compilato/1.0');
    const m = find(await modulesOf(A), 'uno');
    const { id } = (await A.call('GET', '/api/portal/admin/portals')).body.portals[0];
    await A.call('PUT', `/api/portal/admin/portals/${id}`, { name: 'Portale Uno', baseUrl: 'https://finto-uno.example.com' });
    const link = await A.call('PUT', `/api/portal/${id}/account`, { username: 'agente', password: 'uno' });
    const job = await A.call('POST', `/api/portal/${id}/sync`, {});
    check(m.active && link.body.displayName === 'Agente uno true' && job.body.job?.status === 'ok' && (await suppliersOf(A)).size === 4, 'programma compilato: il modulo usa lo stesso database e le funzioni del programma', JSON.stringify([m, link.body, job.body]));
    const form = new FormData();
    form.append('file', new Blob(['righe']), 'stati.xlsx');
    const upload = await A.call('POST', '/api/io/import/portal-export', form);
    check(upload.status === 409 && upload.body.error.startsWith('I moduli accesi non leggono il file'), 'file degli stati: il modulo c\'è ma non legge i file, e si dice così', JSON.stringify(upload.body));
  } finally { await srv.stop(); await removeData(DATA); }
}

/** Moduli che si caricano bene e poi chiudono o bloccano il programma: un solo avvio perso, e gli altri moduli restano accesi. */
async function crashing(port, compiledToo) {
  const DATA = tempDataDir('wattly_moduli_chiudono_');
  // Conferma dell'avvio dopo mezzo secondo invece di due minuti, solo dove serve
  const start = (ms) => startOrderly(DATA, port, { ...ON, ...(ms ? { WATTLY_MODULE_CONFIRM_MS: String(ms) } : {}) }, { compiled: compiledToo });
  const row = (id) => sql(DATA, (db) => ({ ...db.prepare('SELECT enabled, loading_at, started_at, confirmed_version, bad_starts FROM modules WHERE id = ?').get(id) }));
  let srv = start();
  const restart = async (ms) => { await srv.stop(); srv = start(ms); };
  try {
    put(DATA, 'chiude-dopo', 'setTimeout(() => process.exit(3), 1500); export default {};');
    put(DATA, 'sano', 'export default {};');
    await srv.ready();
    let A = await adminSession(srv.base, 'Chiudono/1.0');
    await turn(A, 'chiude-dopo', true);
    await turn(A, 'sano', true); // acceso per ultimo: sarebbe il primo sospettato
    await restart();
    const code = await srv.exited;
    srv = start(500);
    await srv.ready();
    A = await again(srv, 'Chiudono/1.0');
    let list = await modulesOf(A);
    check(code === 3 && find(list, 'chiude-dopo').reason === 'Spento da Wattly: ha chiuso il programma' && !find(list, 'chiude-dopo').enabled && find(list, 'sano').active && !find(list, 'sano').reason,
      'chiude il programma dopo il caricamento: al riavvio è spento solo lui', JSON.stringify([code, list.modules]));
    for (let i = 0; i < 50 && row('sano').confirmed_version === null; i++) await new Promise((r) => { setTimeout(r, 100); });
    check(row('sano').confirmed_version === '1.0.0' && row('sano').started_at === null, 'avvio confermato: il segno sparisce', JSON.stringify(row('sano')));

    // Un ciclo senza fine partito da un timer: il programma non risponde e l'utente lo termina
    put(DATA, 'blocca', 'setTimeout(() => { while (true) { /* senza fine */ } }, 1500); export default {};');
    await turn(A, 'blocca', true);
    await restart();
    for (let i = 0; i < 100 && row('blocca').started_at === null; i++) await new Promise((r) => { setTimeout(r, 100); });
    await new Promise((r) => { setTimeout(r, 2500); });
    const alive = await fetch(`${srv.base}/api/health`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
    await srv.kill();
    srv = start();
    await srv.ready();
    A = await again(srv, 'Chiudono/1.0');
    list = await modulesOf(A);
    check(!alive && find(list, 'blocca').reason?.startsWith('Spento da Wattly: il programma si è interrotto') && find(list, 'sano').active, 'blocca il programma dopo il caricamento: spento lui, resta quello già provato', JSON.stringify([alive, list.modules]));

    // Spento o acceso mentre l'avvio non è confermato: nessun segno resta
    const marked = row('sano').started_at !== null;
    await turn(A, 'sano', false);
    const offRow = row('sano');
    sql(DATA, (db) => db.exec("UPDATE modules SET loading_at = 'x', started_at = 'x', bad_starts = 1 WHERE id = 'sano'"));
    await turn(A, 'sano', true);
    check(marked && offRow.started_at === null && offRow.loading_at === null && row('sano').started_at === null && row('sano').loading_at === null && row('sano').bad_starts === 0, 'spegnere e riaccendere toglie il segno', JSON.stringify([offRow, row('sano')]));

    // Chiuso in ordine mentre un modulo sano si carica, e subito dopo l'avvio
    put(DATA, 'lento', 'await new Promise((r) => { setTimeout(r, 2500); }); export default {};');
    await turn(A, 'lento', true);
    await restart();
    for (let i = 0; i < 100 && row('lento').loading_at === null; i++) await new Promise((r) => { setTimeout(r, 100); });
    const during = row('lento').loading_at !== null;
    await srv.stop();
    const early = await srv.exited;
    srv = start();
    await srv.ready();
    await restart(); // prima della conferma
    await srv.ready();
    list = await modulesOf(await again(srv, 'Chiudono/1.0'));
    check(during && early === 0 && ['lento', 'sano'].every((id) => find(list, id).active && !find(list, id).reason), 'chiusura in ordine durante il caricamento o subito dopo: nessun modulo si spegne', JSON.stringify([during, early, list.modules]));
  } finally { await srv.kill(); await removeData(DATA); }
}

/** Il pacchetto della versione installata non accetta moduli. */
async function packaged() {
  const dir = tempDataDir('wattly_moduli_pacchetto_');
  try {
    put(path.join(dir, 'server', 'dist', 'server', 'src'), 'prova', 'export default {};');
    const proc = spawn(process.execPath, [path.join(APP, 'installer', 'controlla_pacchetto.mjs'), dir]);
    let out = '';
    for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { out += d; });
    const code = await new Promise((r) => { proc.once('close', r); });
    check(code === 1 && /cartella vietata: .*moduli\/prova\/index\.js/.test(out) && /tipo di file vietato: .*modulo\.json/.test(out), 'pacchetto della versione installata: un modulo lo fa rifiutare');
  } finally { await removeData(dir); }
}

/** Modulo finto che «legge» un portale da un file «codice;stato;importo»: ogni lettura riscrive le righe che il file elenca. */
const READER = `
import { sqlite } from 'wattly';
export default {
  portal: {
    adapter: 'finto-letto',
    async testLogin() { return { ok: true, code: 'OK' }; },
    startSync() { return undefined; },
    getJob: () => undefined,
    async importContractsFile(portalId, userId, file) {
      const now = new Date().toISOString();
      for (const line of file.toString().trim().split('\\n')) {
        const [code, stato, amount] = line.split(';');
        const k = sqlite.prepare('SELECT id FROM contracts WHERE crm_contract_code = ?').get(code);
        sqlite.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, contract_id, gestore, stato, provvigione, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, 'Gamma Prova', ?, ?, ?, ?) ON CONFLICT(portal_id, user_id, line_key) DO UPDATE SET stato = excluded.stato, provvigione = excluded.provvigione, last_seen_at = excluded.last_seen_at")
          .run(portalId, userId, code, k?.id ?? null, stato, Number(amount), now, now);
      }
      return { rows: 1, changes: [] };
    }
  }
};`;

/** Importi aggiornati da file con il modulo del portale spento e riacceso: vale il dato più recente, e nessuna pratica conta due volte. */
async function fileAmounts() {
  const DATA = tempDataDir('wattly_moduli_importi_');
  let srv = startOrderly(DATA, 3448, ON);
  let A;
  const restart = async (enabled) => { await turn(A, 'letto', enabled); await srv.stop(); srv = startOrderly(DATA, 3448, ON); await srv.ready(); A = await again(srv, 'Importi/1.0'); };
  try {
    put(DATA, 'letto', READER);
    await srv.ready();
    A = await adminSession(srv.base, 'Importi/1.0');
    await restart(true);
    const supplierId = (await A.call('POST', '/api/suppliers', { name: 'Gamma Prova' })).body.supplier.id;
    const read = (await A.call('GET', '/api/portal/admin/portals')).body.portals[0].id;
    const link = addDataPortal(DATA, { name: 'Portale Collegato', adapter: 'solo-link' });
    const agency = async (name, portalId) => (await A.call('POST', '/api/mandates/agencies', { name, portalId })).body.agency.id;
    const [north, linked] = [await agency('Agenzia Letta', read), await agency('Agenzia Collegata')];
    // Resta così anche con la 1.6 se il vecchio portale ha righe lette
    sql(DATA, (db) => db.prepare('UPDATE agencies SET portal_id = ? WHERE id = ?').run(link, linked));
    const mandate = async (body) => (await A.call('POST', '/api/mandates', body)).body.mandate.id;
    const [viaRead, viaLink, direct] = [await mandate({ kind: 'AGENZIA', agencyId: north }), await mandate({ kind: 'AGENZIA', agencyId: linked }), await mandate({ kind: 'DIRETTO', supplierId })];
    const client = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'IMPORTI' })).body.client;
    const contract = (code, mandateId, expected) => sql(DATA, (db) => Number(db.prepare(`INSERT INTO contracts (client_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, commodity, status, crm_contract_code, commission_expected, created_at, updated_at)
      VALUES (?, 1, ?, 'Gamma Prova', ?, 'LUCE', 'IN_LAVORAZIONE', ?, ?, 'x', 'x')`).run(client.id, supplierId, mandateId, code, expected).lastInsertRowid));
    const alone = contract('SOLA', viaRead, 10);
    const lined = contract('RIGA', viaRead, 20);
    contract('LINK', viaLink, 5);
    contract('DIRETTA', direct, 7);
    const readPortal = async () => {
      const f = new FormData();
      f.append('file', new Blob(['RIGA;In lavorazione;20']), 'letto.csv');
      f.append('portalId', String(read));
      return (await A.call('POST', '/api/io/import/portal-export', f)).status;
    };
    check(await readPortal() === 200, 'importi: lettura del portale con il modulo acceso');

    /** Le stesse cifre in Provvigioni, Riepilogo e Affiliazioni: [pagate, in arrivo, righe]. */
    const figures = async (label, paid, expected, rows) => {
      const com = (await A.call('GET', '/api/portal/commissions?year=2026')).body;
      const summary = (await A.call('GET', '/api/dashboard')).body.total;
      const { total, affiliations } = (await A.call('GET', '/api/mandates/affiliations')).body;
      const count = (f) => f.paid.rows + f.toInvoice.rows + f.inProgress.rows + f.ko.rows;
      const got = [[com.totals.pagate, com.totals.inLavorazione], [summary.paid.amount, summary.toInvoice.amount + summary.inProgress.amount], [total.paid.amount, total.inProgress.amount]];
      const bySupplier = com.bySupplier.reduce((n, x) => n + x.righe, 0);
      check(got.every((x) => same(x, [paid, expected])) && count(total) === rows && bySupplier === rows && affiliations.reduce((n, x) => n + count(x.figures), 0) === rows,
        `importi: ${label}`, JSON.stringify({ got, rows: [count(total), bySupplier] }));
      return com;
    };
    const onPortal = (await figures('modulo acceso senza file: contano la riga, il solo collegamento e il diretto', 0, 32, 3)).portals;

    await restart(false);
    await figures('modulo spento: conta anche la pratica senza riga', 0, 42, 4);
    const f = new FormData();
    f.append('file', new Blob(['Codice pratica;Stato;Provvigione;Data pagamento\nSOLA;In attesa;11;\nRIGA;Pagata;25;15/03/2026']), 'stati.csv');
    for (const [k, v] of Object.entries({ affiliation: `a:${north}`, mapping: JSON.stringify({ code: 0, status: 1, commission: 2, paymentDate: 3 }), states: JSON.stringify({ 'in attesa': 'INVARIATO', pagata: 'PAGATO' }), dryRun: 'false' })) f.append(k, v);
    const sent = await A.call('POST', '/api/io/import/status', f);
    check(sent.body.updated === 2, 'importi: file degli stati caricato con il modulo spento', JSON.stringify(sent.body));
    const off = await figures('dal file, al posto della riga più vecchia', 25, 23, 4);
    check(same(off.byMonth.map((m) => [m.mese, m.importo]), [['2026-03', 25]]), 'importi: la data di pagamento è quella del file', JSON.stringify(off.byMonth));
    check(onPortal.length === 1 && off.portals.length === 0, 'importi: il confronto con la dashboard del portale c\'è solo con il modulo acceso', JSON.stringify([onPortal, off.portals]));

    await restart(true);
    await figures('modulo riacceso e non ancora letto: vale ancora il file', 25, 23, 4);
    await new Promise((r) => { setTimeout(r, 20); });
    check(await readPortal() === 200, 'importi: nuova lettura del portale');
    await figures('dopo la lettura tornano a valere le righe, come senza file', 0, 32, 3);

    await restart(false);
    await figures('spento di nuovo: la riga appena letta resta, la pratica senza riga torna', 0, 43, 4);
    const stamps = sql(DATA, (db) => db.prepare('SELECT id, file_updated_at as t FROM contracts WHERE file_updated_at IS NOT NULL ORDER BY id').all().map((r) => r.id));
    check(same(stamps, [alone, lined]), 'importi: segnate solo le pratiche cambiate dal file', JSON.stringify(stamps));

    // Wattly non riesce a riscrivere i file da cui i moduli prendono il programma: al loro posto può esserci altro, quindi non se ne carica nessuno
    const program = path.join(DATA, 'moduli', 'node_modules', 'wattly');
    const mark = path.join(DATA, 'ESEGUITO');
    fs.rmSync(path.join(program, 'package.json'));
    fs.mkdirSync(path.join(program, 'package.json'));
    fs.writeFileSync(path.join(program, 'index.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, ''); export const sqlite = null;`);
    await restart(true);
    const refused = find(await modulesOf(A), 'letto');
    check(refused.enabled && !refused.active && /non riesce a scrivere/.test(refused.reason) && !fs.existsSync(mark), 'cartella dei moduli non scrivibile: nessun modulo si carica, e si dice perché', JSON.stringify(refused));
  } finally { await srv.kill(); await removeData(DATA); }
}

/** Portali portati dai moduli: nuovo, con il nome e l'indirizzo del modulo, o già registrati prima e adottati senza perdere niente. */
async function ownPortals() {
  const DATA = tempDataDir('wattly_moduli_portali_');
  let srv = startOrderly(DATA, 3449, ON);
  let A;
  const restart = async () => { await srv.stop(); srv = startOrderly(DATA, 3449, ON); await srv.ready(); A = await again(srv, 'Portali/1.0'); };
  const code = (adapter, site) => `export default { portal: { adapter: '${adapter}', ${site ? `site: ${JSON.stringify(site)}, ` : ''}testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };`;
  const rows = (table) => sql(DATA, (db) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map((r) => ({ ...r })));
  const others = () => ['portal_accounts', 'portal_contracts', 'commission_plans', 'agencies'].map(rows);
  try {
    put(DATA, 'nuovo', code('finto-nuovo', { name: 'Portale Inventato', url: 'https://portale.example.com/crm/' }));
    put(DATA, 'adotta', code('finto-prima', { name: 'Nome Del Modulo', url: 'https://modulo.example.com' }));
    await srv.ready();
    A = await adminSession(srv.base, 'Portali/1.0');
    // Registrati con una versione di prima: due dello stesso tipo, con accessi, orari, percorsi, agenzie e righe, e un solo collegamento
    const [one, two] = [
      addDataPortal(DATA, { name: 'Portale Primo', adapter: 'finto-prima', baseUrl: 'https://primo.example.com', config: { plansPage: '/miei', schedule: { enabled: true, hour: 21 } } }),
      addDataPortal(DATA, { name: 'Portale Secondo', adapter: 'finto-prima', baseUrl: 'https://secondo.example.com', active: 0 })
    ];
    addDataPortal(DATA, { name: 'Vecchio CRM', adapter: 'solo-link' });
    for (const id of [one, two]) {
      await A.call('POST', '/api/mandates/agencies', { name: `Agenzia ${id}`, portalId: id });
      sql(DATA, (db) => {
        db.prepare("INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, last_sync_at, created_at, updated_at) VALUES (1, ?, 'agente', 'v1:prova', 1, ?, 'x', 'x')").run(id, new Date().toISOString());
        db.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, ragione_sociale, first_seen_at, last_seen_at) VALUES (?, 1, 'riga', 'Cliente Prova', 'x', 'x')").run(id);
        db.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, synced_at) VALUES (?, 1, 'Mandante Prova', 'Offerta', 'x')").run(id);
      });
    }
    const [was, kept] = [rows('portals'), others()];
    for (const id of ['nuovo', 'adotta']) await turn(A, id, true);
    check(same(rows('portals'), was), 'portali: accendere il modulo vale dal prossimo avvio');

    await restart();
    const now = rows('portals');
    const made = now.find((p) => p.adapter === 'finto-nuovo');
    check(now.length === 4 && same([made.name, made.base_url, made.module_id, made.active, made.config_json], ['Portale Inventato', 'https://portale.example.com/crm', 'nuovo', 1, '{}']), 'portale nuovo: nome e indirizzo del modulo', JSON.stringify(now));
    check(same(now.filter((p) => p !== made), was.map((p) => ({ ...p, module_id: p.adapter === 'finto-prima' ? 'adotta' : null }))), 'portali di prima: adottati tutti e due, cambia solo il modulo; il solo collegamento resta com\'è', JSON.stringify(now));
    check(same(others(), kept), 'portali adottati: accessi, password, righe, piani e agenzie uguali a prima');
    const seen = (await A.call('GET', '/api/portal/admin/portals')).body.portals;
    // Dalla scheda del modulo si modifica soltanto: il tipo non cambia, l'indirizzo va scritto per intero
    const primo = seen.find((p) => p.name === 'Portale Primo');
    const edits = [];
    for (const type of [{}, { adapter: 'solo-link' }]) {
      const { status } = await A.call('PUT', `/api/portal/admin/portals/${primo.id}`, { name: primo.name, baseUrl: primo.baseUrl, config: primo.config, ...type });
      const p = rows('portals').find((x) => x.id === primo.id);
      edits.push([status, p.adapter, JSON.parse(p.config_json).plansPage]);
    }
    const wrong = [];
    for (const baseUrl of ['https://', 'javascript:alert(1)', 'crm.example.com']) wrong.push(await A.call('PUT', `/api/portal/admin/portals/${primo.id}`, { name: primo.name, baseUrl }));
    check(same(edits, Array(2).fill([200, 'finto-prima', '/miei'])) && wrong.every((x) => x.status === 400 && x.body.field === 'baseUrl') && (await A.call('POST', '/api/portal/admin/portals', { name: 'X Prova', baseUrl: 'https://x.example.com' })).status === 404,
      'portale salvato: resta del suo tipo, solo con un indirizzo completo', JSON.stringify([edits, wrong.map((x) => x.body)]));
    check(same(seen.map((p) => [p.name, p.moduleId, p.module, p.accounts, p.schedule.hour]).sort(), [['Portale Inventato', 'nuovo', 'Modulo nuovo', 0, 6], ['Portale Primo', 'adotta', 'Modulo adotta', 1, 21], ['Portale Secondo', 'adotta', 'Modulo adotta', 1, 6]]), 'elenco: ogni portale dice il suo modulo, senza i soli collegamenti', JSON.stringify(seen));

    await restart();
    const plain = (list) => list.map((p) => ({ ...p, updated_at: '' }));
    check(same(plain(rows('portals')), plain(now)) && same(others(), kept), 'riavvio: nessun portale doppio e niente cambia');
    // Aggiornato e poi spento: ciò che ha scritto l'utente resta
    await A.call('PUT', `/api/portal/admin/portals/${made.id}`, { name: 'Nome Mio', baseUrl: 'https://mio.example.com' });
    put(DATA, 'nuovo', code('finto-nuovo', { name: 'Altro Nome', url: 'https://altro.example.com' }), { version: '1.1.0' });
    await restart();
    const mine = rows('portals');
    check(same(mine.filter((p) => p.id === made.id).map((p) => [p.name, p.base_url]), [['Nome Mio', 'https://mio.example.com']]) && mine.length === 4, 'modulo aggiornato: nome e indirizzo scritti a mano restano', JSON.stringify(mine));
    for (const id of ['nuovo', 'adotta']) await turn(A, id, false);
    await restart();
    check(same(rows('portals'), mine) && same(others(), kept), 'moduli spenti: portali e dati non si toccano');
  } finally { await srv.stop(); await removeData(DATA); }
}

/** Vuoto, acceso, spento e riacceso: spento sparisce ed è rifiutato anche per indirizzo, riacceso torna tutto com'era. */
async function cycle() {
  const DATA = tempDataDir('wattly_moduli_giro_');
  let srv = startOrderly(DATA, 3450, ON);
  let A;
  const restart = async () => { await srv.stop(); srv = startOrderly(DATA, 3450, ON); await srv.ready(); A = await again(srv, 'Giro/1.0'); };
  const get = async (url) => (await A.call('GET', url)).body;
  /** Ciò che si vede nelle pagine. */
  const visible = async () => ({
    suppliers: (await get('/api/suppliers')).suppliers, scope: (await get('/api/mandates/scope')).choices, portals: (await get('/api/portal/admin/portals')).portals,
    documents: (await get('/api/modulistica')).items, pda: (await get('/api/pda/templates')).templates, plans: (await get('/api/portal/commissions')).plans,
    agencies: (await get('/api/mandates/agencies')).agencies, mandates: (await get('/api/mandates')).mandates
  });
  const totals = async () => { const { totals: t, byMonth, bySupplier } = await get('/api/portal/commissions'); const d = await get('/api/dashboard'); return { t, byMonth, bySupplier, paid: d.total.paid.amount, expected: d.total.toInvoice.amount + d.total.inProgress.amount }; };
  const always = async () => ({ clients: (await get('/api/clients')).clients.map((x) => x.displayName), contracts: (await get('/api/contracts')).contracts.map((x) => [x.id, x.supplierName, x.status]) });
  const suppliersInDb = () => sql(DATA, (db) => db.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n);
  try {
    putFull(DATA, 'uno', UNO);
    await srv.ready();
    A = await adminSession(srv.base, 'Giro/1.0');
    const none = await visible();
    check(Object.values(none).every((list) => list.length === 0), 'giro: installazione vuota, niente dai moduli', JSON.stringify(none));

    await turn(A, 'uno', true);
    await restart();
    const s = await suppliersOf(A);
    const [alfa, comune, tolto] = ['alfa', 'comune', 'tolto'].map((k) => s.get(k));
    const hand = (await A.call('POST', '/api/suppliers', { name: 'A Mano' })).body.supplier;
    await A.call('PUT', `/api/suppliers/${alfa.id}`, { rulesVersion: alfa.rulesVersion, rules: { ...alfa.rules, maxAgeYears: 66 } });
    const [{ id: portal }] = (await get('/api/portal/admin/portals')).portals;
    await A.call('PUT', `/api/portal/admin/portals/${portal}`, { name: 'Portale Uno', baseUrl: 'https://finto-uno.example.com' });
    // Senza aggiornamento automatico: parte un minuto dopo l'avvio e su un PC lento aggiungerebbe una riga in mezzo ai confronti
    await A.call('PUT', `/api/portal/${portal}/account`, { username: 'agente', password: 'uno', autoSync: false });
    const agency = (await get('/api/mandates/agencies')).agencies[0];
    await A.call('PUT', `/api/mandates/agencies/${agency.id}`, { name: 'Agenzia Giro', supplierIds: [alfa.id, hand.id] });
    await A.call('PUT', `/api/suppliers/${alfa.id}/affiliations/a:${agency.id}`, { rules: { maxAgeYears: 50 } });
    const direct = (await A.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: alfa.id })).body.mandate;
    const client = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'PROVA', nome: 'GIRO' })).body.client;
    const deal = (await A.call('POST', '/api/contracts', { clientId: client.id, supplierId: alfa.id, commodity: 'LUCE', mandateId: direct.id, status: 'PAGATO', commissionPaid: 20, paymentDate: '2026-03-01' })).body.contract;
    const [cte, byHand] = sql(DATA, (db) => {
      const line = db.prepare("INSERT INTO portal_contracts (portal_id, user_id, line_key, gestore, stato, provvigione, data_pagamento, first_seen_at, last_seen_at) VALUES (?, 1, ?, 'Alfa Prova', ?, ?, ?, 'x', 'x')");
      for (const [key, state, amount, day] of [['a', 'Pagato', 30, '2026-02-01'], ['b', 'Da fatturare', 7, null], ['c', 'KO', 4, null]]) line.run(portal, key, state, amount, day);
      db.prepare("INSERT INTO commission_plans (portal_id, user_id, gestore, offerta, importo, synced_at) VALUES (?, 1, 'Alfa Prova', 'Offerta', 50, 'x')").run(portal);
      const doc = db.prepare("INSERT INTO modulistica_items (supplier_label, supplier_slug, folder_path, file_name, category, synced_at, portal_id) VALUES (?, ?, 'CTE', ?, 'CTE', '2026-01-01', ?)");
      return [doc.run('Alfa Prova', 'alfa', 'cte alfa.pdf', portal), doc.run('A Mano', hand.slug, 'cte a mano.pdf', null)].map((r) => Number(r.lastInsertRowid));
    });
    const [on, sums, rest, count] = [await visible(), await totals(), await always(), suppliersInDb()];
    check(on.suppliers.length === 5 && on.portals.length === 1 && on.documents.length === 2 && on.pda.length === 1 && on.plans.length === 1 && sums.t.pagate === 50 && sums.t.daFatturare === 7, 'giro: acceso, ci sono fornitori, portale, CTE, PDA e piani', JSON.stringify([on, sums]));

    await turn(A, 'uno', false);
    await restart();
    const off = await visible();
    check(same(off.suppliers.map((x) => x.name), ['A Mano']) && !off.portals.length && !off.pda.length && !off.plans.length && same(off.documents.map((x) => x.id), [byHand]) && same(off.agencies.map((a) => [a.name, a.portalId, a.suppliers.map((x) => x.name)]), [['Agenzia Giro', null, ['A Mano']]]),
      'giro: spento, resta solo ciò che è inserito a mano', JSON.stringify(off));
    check(!/portal[ei]/i.test(JSON.stringify([off.scope, off.agencies.map((a) => a.portalName), off.mandates.map((m) => m.portalName)])), 'giro: spento, nessuna provenienza nomina il portale', JSON.stringify(off.scope));
    check(same(await totals(), sums) && same(await always(), rest), 'giro: spento, totali, clienti e pratiche uguali', JSON.stringify([await totals(), sums]));
    const form = (fields, name) => { const f = new FormData(); f.append('file', new Blob(['%PDF-1.4']), name); for (const [k, v] of Object.entries(fields)) f.append(k, v); return f; };
    const refused = {
      'collegare il portale': ['PUT', `/api/portal/${portal}/account`, { username: 'x', password: 'uno' }], 'aggiornare il portale': ['POST', `/api/portal/${portal}/sync`, {}],
      'modificare il portale': ['PUT', `/api/portal/admin/portals/${portal}`, { name: 'Altro', baseUrl: 'https://altro.example.com' }],
      'cambiare le regole': ['PUT', `/api/suppliers/${alfa.id}`, { rules: { maxAgeYears: 40 } }], 'regole di un\'agenzia': ['PUT', `/api/suppliers/${alfa.id}/affiliations/a:${agency.id}`, { rules: { maxAgeYears: 40 } }],
      'eliminare un fornitore': ['DELETE', `/api/suppliers/${tolto.id}`], 'unire un fornitore': ['POST', `/api/suppliers/${comune.id}/merge-into/${hand.id}`],
      'rifare un fornitore': ['POST', '/api/suppliers', { name: 'alfa prova' }], 'scaricare una CTE': ['GET', `/api/modulistica/${cte}/download`], 'aprire una CTE': ['GET', `/api/modulistica/${cte}/view`],
      'eliminare una CTE': ['DELETE', `/api/modulistica/${cte}`], 'caricare una CTE': ['POST', '/api/modulistica/upload', form({ supplierSlug: 'alfa', category: 'CTE' }, 'nuova.pdf')],
      'mandato nuovo': ['POST', '/api/mandates', { kind: 'DIRETTO', supplierId: comune.id }], 'pratica nuova': ['POST', '/api/contracts', { clientId: client.id, supplierId: alfa.id, commodity: 'LUCE' }]
    };
    const wrong = [];
    for (const [what, args] of Object.entries(refused)) {
      const r = await A.call(...args);
      const text = r.body?.error ?? '';
      if (r.status !== 409 || !text.includes('«Modulo uno»') || !text.includes('Impostazioni → Moduli')) wrong.push(`${what}: ${r.status} ${text}`);
    }
    check(wrong.length === 0, `giro: spento, ${Object.keys(refused).length} richieste dirette rifiutate con il nome del modulo`, wrong.join('; '));
    const saved = [await A.call('PUT', `/api/contracts/${deal.id}`, { supplierId: alfa.id, notes: 'x' }), await A.call('PUT', `/api/contracts/${deal.id}`, { notes: null }), await A.call('PUT', `/api/mandates/${direct.id}`, { supplierId: alfa.id })].map((r) => r.status);
    check(same(saved, [200, 200, 200]) && suppliersInDb() === count, 'giro: pratica e mandato che lo usano già si salvano, nessun fornitore doppio', JSON.stringify([saved, suppliersInDb(), count]));

    await turn(A, 'uno', true);
    await restart();
    const back = await visible();
    const differ = Object.keys(on).filter((k) => !same(on[k], back[k]));
    check(differ.length === 0, 'giro: riacceso, fornitori, regole a mano, CTE, PDA, piani, agenzie e portale come prima', differ.map((k) => `${k}: ${JSON.stringify([on[k], back[k]])}`).join('; '));
    check(same(await totals(), sums) && same(await always(), rest) && suppliersInDb() === count, 'giro: riacceso, totali uguali e nessun doppione', JSON.stringify([await totals(), sums]));
  } finally { await srv.stop(); await removeData(DATA); }
}

const results = await Promise.allSettled([cycle(), together(), broken(), compiled(), crashing(3444, true), packaged(), fileAmounts(), ownPortals()]);
for (const r of results) if (r.status === 'rejected') { console.error('ERR ', r.reason); c.fail(); }
console.log(c.ok ? 'MODULI E2E: TUTTO OK' : 'MODULI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
