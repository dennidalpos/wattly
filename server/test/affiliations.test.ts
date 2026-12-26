// Affiliazioni: con quali un agente vende un fornitore, regole generali più differenze, zone, unione ed eliminazione.
// Cartella dati temporanea, dati inventati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_affiliazioni_'));
process.env.APP_DATA_DIR = DATA;
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const A = await import('../src/services/suppliers/affiliations.js');
const { getMandate } = await import('../src/services/suppliers/mandates.js');
const { territorialSources } = await import('../src/services/suppliers/supplier-info.js');
const { withDifferences } = await import('../../shared/src/supplier-rule-fields.js');
await initDatabase();
after(() => { sqlite.close(); fs.rmSync(DATA, { recursive: true, force: true }); });
beforeEach(() => sqlite.exec('DELETE FROM agent_mandates; DELETE FROM agencies; DELETE FROM territorial_rules; DELETE FROM suppliers'));

const now = new Date().toISOString();
const insert = (sql: string, ...args: Array<string | number | null>) => Number(sqlite.prepare(sql).run(...args).lastInsertRowid);
const supplier = (slug: string, rules: object = {}) => ({ slug, id: insert('INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES (?, ?, ?, ?)', slug, slug, JSON.stringify(rules), now) });
const agency = (name: string, ...suppliers: Array<{ id: number }>) => {
  const id = insert('INSERT INTO agencies (name, active, created_at, updated_at) VALUES (?, 1, ?, ?)', name, now, now);
  for (const s of suppliers) insert('INSERT INTO agency_suppliers (agency_id, supplier_id) VALUES (?, ?)', id, s.id);
  return id;
};
const mandate = (o: { agency?: number; supplier?: { id: number }; status?: string }) =>
  insert('INSERT INTO agent_mandates (user_id, kind, agency_id, supplier_id, status, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)',
    o.agency ? 'AGENZIA' : 'DIRETTO', o.agency ?? null, o.supplier?.id ?? null, o.status ?? 'ATTIVO', now, now);
const zone = (slug: string, kind: string, agencyId: number | null, direct = 0, file = 'generale.xlsx') =>
  insert('INSERT INTO territorial_rules (supplier_slug, rule_kind, agency_id, direct, source_file, updated_at) VALUES (?, ?, ?, ?, ?, ?)', slug, kind, agencyId, direct, file, now);
const user = (id: number, ...permissions: string[]) => ({ id, permissions }) as unknown as Parameters<typeof A.visibleAffiliations>[0];
const agent = user(1);
const keys = (s: { slug: string }) => A.agentAffiliations(1, s.slug).map((a) => a.key).join();

test('chiave di un\'affiliazione: solo le due forme previste', () => {
  assert.equal(A.agencyOfKey(A.affiliationKey(12)), 12);
  assert.equal(A.agencyOfKey(A.affiliationKey(null)), null);
  for (const bad of ['', 'a:', 'a:0', 'a:1 OR 1=1', 'd:3', 'A:1', 'diretti ']) assert.throws(() => A.agencyOfKey(bad), /Affiliazione non valida/, bad);
});

test('affiliazioni di un agente: elenco dei fornitori, agenzia senza elenco, mandati sospesi e cessati', () => {
  const [alfa, beta] = [supplier('alfa'), supplier('beta')];
  const [uno, tutti] = [agency('Uno', alfa), agency('Tutti')];
  assert.equal(keys(alfa), '');
  mandate({ agency: tutti });
  assert.equal(keys(alfa), `a:${tutti}`, 'senza elenco: vale per tutti');
  const m = mandate({ agency: uno });
  assert.equal(keys(alfa), `a:${uno}`, 'chi elenca il fornitore viene prima');
  assert.equal(keys(beta), `a:${tutti}`);
  mandate({ supplier: alfa });
  assert.equal(keys(alfa), `a:${uno},diretti`);
  assert.equal(A.agencyNameFor(1, 'alfa'), '');
  for (const status of ['SOSPESO', 'CESSATO']) {
    sqlite.prepare('UPDATE agent_mandates SET status = ? WHERE id = ?').run(status, m);
    assert.equal(keys(alfa), `a:${tutti},diretti`, status);
  }
});

test('ordine: mandato, affiliazione chiesta, unica dell\'agente, generali con avviso solo se cambia qualcosa', () => {
  const alfa = supplier('alfa', { maxAgeYears: 80 });
  const [uno, due, tre] = [agency('Uno', alfa), agency('Due', alfa), agency('Tre', alfa)];
  const pick = (o: object = {}) => {
    const { rulesOf, note } = A.rulesFor({ user: agent, supplier: alfa, agentId: 1, ...o });
    return [rulesOf.key, rulesOf.why, rulesOf.differs, note?.severity ?? null];
  };
  assert.deepEqual(pick(), [null, 'NESSUNA', false, null], 'nessuna differenza: niente da scegliere');
  const first = mandate({ agency: uno });
  assert.deepEqual(pick(), [`a:${uno}`, 'UNICA', false, null]);
  const second = mandate({ agency: due });
  assert.deepEqual(pick(), [null, 'PIU_DI_UNA', false, null], 'due affiliazioni uguali: nessun avviso');
  A.saveDifferences(alfa.id, tre, { maxAgeYears: 80 }, { maxAgeYears: 70 });
  assert.deepEqual(pick(), [null, 'PIU_DI_UNA', true, null], 'cambia solo un\'affiliazione che non è sua');
  A.saveDifferences(alfa.id, due, { maxAgeYears: 80 }, { maxAgeYears: 75 });
  assert.deepEqual(pick(), [null, 'PIU_DI_UNA', true, 'INFO']);
  assert.deepEqual(pick({ asked: `a:${uno}` }), [`a:${uno}`, 'SCELTA', true, null]);
  assert.deepEqual(pick({ asked: `a:${uno}`, mandate: getMandate(second) }), [`a:${due}`, 'MANDATO', true, null], 'il mandato viene prima');
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO' WHERE id = ?").run(first);
  assert.deepEqual(pick({ mandate: getMandate(first) }), [`a:${uno}`, 'MANDATO', true, null], 'la pratica resta del suo mandato anche cessato');
  assert.throws(() => pick({ asked: `a:${tre}` }), /non disponibile/, 'affiliazione di altri');
  assert.throws(() => pick({ asked: 'diretti' }), /non disponibile/);
  assert.deepEqual(pick({ user: user(1, 'suppliers.manage'), asked: `a:${tre}` })[0], `a:${tre}`, 'chi gestisce i fornitori può scegliere tutte');
  sqlite.prepare("UPDATE agent_mandates SET status = 'CESSATO'").run();
  assert.deepEqual(pick(), [null, 'NESSUNA', true, 'INFO']);
  assert.deepEqual(pick({ zonesOnly: true }), [null, 'NESSUNA', false, null], 'solo zone: le regole diverse non contano');
});

test('chi può leggere le affiliazioni', () => {
  const [alfa, beta] = [supplier('alfa'), supplier('beta')];
  const seen = (u: ReturnType<typeof user>, s = alfa) => A.visibleAffiliations(u, s).map((a) => a.key).join();
  const manager = user(1, 'mandates.manage');
  assert.equal(seen(manager), '', 'senza agenzie non c\'è scelta');
  const [uno, due, tutti] = [agency('Uno', alfa), agency('Due', beta), agency('Tutti')];
  mandate({ agency: uno });
  assert.equal(seen(agent), `a:${uno}`);
  assert.equal(seen(user(2)), '');
  assert.equal(seen(manager), `a:${uno},a:${tutti},diretti`, 'prima quella che elenca il fornitore');
  A.saveDifferences(alfa.id, due, {}, { maxAgeYears: 70 });
  assert.equal(seen(manager), `a:${uno},a:${due},a:${tutti},diretti`, 'ha già differenze: resta in elenco');
});

test('una correzione generale arriva a chi non ha fissato quella voce; quella fissata resta anche se diventa uguale', () => {
  const alfa = supplier('alfa');
  const uno = agency('Uno', alfa);
  mandate({ agency: uno });
  mandate({ agency: agency('Due', alfa) });
  let general: Record<string, unknown> = {};
  const setGeneral = (rules: Record<string, unknown>) => { general = rules; sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?').run(JSON.stringify(rules), alfa.id); };
  const stored = () => A.savedDifferences(alfa.id).get(`a:${uno}`) || {};
  const effective = () => withDifferences(general, stored());
  /** Regole che oggi cambiano da un'affiliazione all'altra, e avviso a chi ne ha due */
  const differs = () => { const r = A.rulesFor({ user: agent, supplier: alfa, agentId: 1 }); return [r.rulesOf.differs, Boolean(r.note)].join(); };
  setGeneral({ maxAgeYears: 80, requireColorId: true, billingFrequency: 'Mensile', excludedCaps: ['46100'] });
  const saved = A.saveDifferences(alfa.id, uno, general, { maxAgeYears: 75, requireColorId: false, billingFrequency: 'Mensile', excludedCaps: [], sources: 'x' });
  assert.deepEqual(saved, { maxAgeYears: 75, requireColorId: null, excludedCaps: null }, 'solo le voci diverse; vuota dove la generale ha un valore');
  assert.deepEqual(effective(), { maxAgeYears: 75, billingFrequency: 'Mensile' });
  assert.equal(differs(), 'true,true');
  setGeneral({ maxAgeYears: 75, billingFrequency: 'Bimestrale' });
  assert.deepEqual(effective(), { maxAgeYears: 75, billingFrequency: 'Bimestrale' });
  assert.equal(differs(), 'false,false', 'fissate ma uguali: oggi non cambia niente');
  assert.deepEqual(A.saveDifferences(alfa.id, uno, general, stored()), saved, 'salvate di nuovo: restano');
  setGeneral({ maxAgeYears: 70, requireColorId: true, billingFrequency: 'Bimestrale', excludedCaps: ['46010'] });
  assert.deepEqual(effective(), { maxAgeYears: 75, billingFrequency: 'Bimestrale' }, 'la generale cambia ancora: valgono quelle fissate, anche vuote');
  // Scritta a mano uguale alla generale: non è una differenza; non inviata: torna alla generale
  assert.deepEqual(A.saveDifferences(alfa.id, uno, general, { ...stored(), maxAgeYears: 70 }), { requireColorId: null, excludedCaps: null });
  assert.deepEqual(A.saveDifferences(alfa.id, uno, general, {}), {});
  assert.equal(A.savedDifferences(alfa.id).size, 0, 'non resta neanche la riga');
});

test('impronta delle regole: segue il contenuto, anche senza riga; nome e fonti non contano', () => {
  const general = { maxAgeYears: 60, name: 'Alfa' };
  const read = A.rulesVersion(general, {});
  assert.equal(A.rulesVersion({ name: 'Alfa Nuovo', sources: [], maxAgeYears: 60 }, {}), read);
  for (const [rules, own] of [[general, { maxAgeYears: 75 }], [general, { maxAgeYears: null }], [{ maxAgeYears: 70 }, {}], [general, undefined]] as const) assert.notEqual(A.rulesVersion(rules, own), read);
  A.assertRulesVersion(undefined, general, {});
  A.assertRulesVersion(read, general, {});
  assert.throws(() => A.assertRulesVersion(read, general, { maxAgeYears: 75 }), { status: 409 });
});

test('un mandato diretto vale solo per il suo fornitore', () => {
  const [alfa, beta] = [supplier('alfa', { maxAgeYears: 80 }), supplier('beta')];
  const uno = agency('Uno', alfa);
  A.saveDifferences(alfa.id, null, { maxAgeYears: 80 }, { maxAgeYears: 60 });
  mandate({ agency: uno });
  const other = getMandate(mandate({ supplier: beta }));
  const pick = (o: object) => { const { key, why } = A.rulesFor({ user: agent, supplier: alfa, agentId: 1, mandate: other, ...o }).rulesOf; return `${key} ${why}`; };
  assert.equal(pick({}), `a:${uno} UNICA`);
  assert.equal(pick({ mandate: getMandate(mandate({ supplier: alfa })) }), 'diretti MANDATO');
  assert.equal(pick({ supplier: beta, mandate: getMandate(mandate({ agency: uno, status: 'CESSATO' })) }), `a:${uno} MANDATO`, 'agenzia che non elenca il fornitore: la pratica resta sua');
});

test('una sola riga per affiliazione e fornitore, anche per i fornitori diretti', () => {
  const alfa = supplier('alfa');
  const uno = agency('Uno');
  for (const agencyId of [uno, null]) {
    const add = () => insert("INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, '{}', 'x')", agencyId, alfa.id);
    add();
    assert.throws(add, /UNIQUE/);
  }
});

test('zone: quelle dell\'affiliazione al posto delle generali dello stesso tipo, mai mescolate', () => {
  const alfa = supplier('alfa');
  const [uno, due] = [agency('Uno', alfa), agency('Due', alfa)];
  const [g1, g2] = [zone('alfa', 'COMUNI', null), zone('alfa', 'REMI', null)];
  const own = zone('alfa', 'COMUNI', uno, 0, 'uno.xlsx');
  const direct = zone('alfa', 'REMI', null, 1, 'diretti.xlsx');
  const rows = (kind: string, key?: string | null) => sqlite.prepare(`SELECT id FROM territorial_rules WHERE rule_kind = ? AND ${A.zoneCondition(kind, key)}`).all(kind).map((r) => r.id);
  assert.deepEqual([rows('COMUNI'), rows('COMUNI', `a:${uno}`), rows('COMUNI', `a:${due}`), rows('COMUNI', 'diretti')], [[g1], [own], [g1], [g1]]);
  assert.deepEqual([rows('REMI', null), rows('REMI', `a:${uno}`), rows('REMI', 'diretti')], [[g2], [g2], [direct]]);
  const files = (key?: string) => territorialSources()('alfa', key).map((s) => s.file).sort().join();
  assert.deepEqual([files(), files(`a:${uno}`), files('diretti')], ['generale.xlsx', 'generale.xlsx,uno.xlsx', 'diretti.xlsx,generale.xlsx']);
});

test('fornitori uniti: passano le differenze che il fornitore tenuto non ha; eliminando non resta niente', () => {
  const [from, to] = [supplier('doppio'), supplier('tenuto', { maxAgeYears: 75, requireColorId: true })];
  const [uno, due, tre] = [agency('Uno'), agency('Due'), agency('Tre')];
  A.saveDifferences(from.id, uno, {}, { maxAgeYears: 75, requirePecForBusiness: true });
  A.saveDifferences(from.id, due, {}, { maxAgeYears: 60 });
  A.saveDifferences(from.id, tre, {}, { maxAgeYears: 75 });
  A.saveDifferences(from.id, null, {}, { maxAgeYears: 65 });
  A.saveDifferences(to.id, due, { maxAgeYears: 75 }, { maxAgeYears: 50 });
  A.mergeDifferences(from.id, to.id, { maxAgeYears: 75, requireColorId: true });
  assert.deepEqual(Object.fromEntries(A.savedDifferences(to.id)), {
    [`a:${uno}`]: { requirePecForBusiness: true }, [`a:${due}`]: { maxAgeYears: 50 }, diretti: { maxAgeYears: 65 }
  });
  zone('tenuto', 'COMUNI', uno);
  zone('tenuto', 'COMUNI', null);
  sqlite.prepare('DELETE FROM suppliers WHERE id = ?').run(from.id);
  assert.equal(A.savedDifferences(from.id).size, 0);
  sqlite.prepare('DELETE FROM agencies WHERE id = ?').run(uno);
  assert.deepEqual([...A.savedDifferences(to.id).keys()].sort(), [`a:${due}`, 'diretti']);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM territorial_rules').get()!.n, 1, 'restano solo le zone generali');
});
