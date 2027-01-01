// Regole operative e avvisi del profilo agente (#229): blocco pratiche/PDA per profilo incompleto,
// tolleranza 30 giorni per utenti esistenti, deroga admin, monomandatario 409, avvisi fiscali e dipendente.
// Cartella dati temporanea, dati inventati. Uso: node tests/agent_rules_e2e.mjs
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, localDay, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_agent_rules_');
const srv = startServer(DATA, 3469);
const c = checker();
const { check } = c;
const UA = 'AgentRulesTest/1.0';

const COMMON = {
  nome: 'Mario',
  cognome: 'Rossi',
  codiceFiscale: 'RSSMRA80A01F205X',
  birthDate: '1980-01-01',
  birthPlace: 'Milano',
  birthProv: 'MI',
  indirizzoVia: 'Via Torino',
  indirizzoCiv: '5',
  indirizzoCap: '20123',
  indirizzoComune: 'Milano',
  indirizzoProv: 'MI',
  cellulare: '3331234567',
  workMethods: ['VISITA_RICHIESTA']
};

const VAT = {
  vatNumber: '12345678903',
  pec: 'pec.rules@example.com',
  sdi: 'ABC1234',
  ateco: '46.18.96',
  taxRegime: 'FORFETTARIO',
  iban: 'IT60X0542811101000000123456'
};

function withDb(fn) {
  const db = new DatabaseSync(path.join(DATA, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  try { return fn(db); } finally { db.close(); }
}

try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const roles = (await A.call('GET', '/api/roles')).body.roles;
  const agentRoleId = roles.find((r) => r.slug === 'agent').id;

  // 1. Nuovo agente con profilo incompleto -> blocco immediato su POST /api/contracts e POST /api/pda/fill
  const newAg = await A.call('POST', '/api/users', { username: 'nuovo_inc', password: 'Provvisoria1', nome: 'Luca', cognome: 'Incompleto', roleId: agentRoleId });
  check(newAg.status === 201 && newAg.body.user.profileUnlocked === false && newAg.body.user.profileGraceUntil === null, 'nuovo agente senza tolleranza né deroga', JSON.stringify(newAg.body));
  const G = session(srv.base, UA);
  await G.login('nuovo_inc', 'Provvisoria1', 'AgenteRules2028');

  const stBlocked = (await G.call('GET', '/api/users/me/status')).body;
  check(stBlocked.blockedForNewWork === true && stBlocked.complete === false && stBlocked.inGrace === false, 'stato: nuovo agente incompleto bloccato', JSON.stringify(stBlocked));

  const cl = (await G.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Cliente', nome: 'Uno' })).body.client;
  const blockedCt = await G.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE' });
  check(blockedCt.status === 403 && blockedCt.body.code === 'AGENT_PROFILE_INCOMPLETE' && blockedCt.body.firstField === 'agentFigure' && blockedCt.body.link === '/impostazioni/profilo?campo=agentFigure#account', 'POST /api/contracts bloccato per profilo incompleto', JSON.stringify(blockedCt.body));

  const blockedPda = await G.call('POST', '/api/pda/fill', { clientId: cl.id, templateId: 'inesistente' });
  check(blockedPda.status === 403 && blockedPda.body.code === 'AGENT_PROFILE_INCOMPLETE', 'POST /api/pda/fill bloccato per profilo incompleto', JSON.stringify(blockedPda.body));

  // Admin che agisce per un cliente di un altro agente NON è bloccato
  const adminCt = await A.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', status: 'BOZZA' });
  check(adminCt.status === 201, 'admin può creare pratica per cliente di agente bloccato', JSON.stringify(adminCt.body));

  // Modifica pratica esistente (PUT) e import scheda raccolta dati (pdf-forms) NON sono bloccati
  const editCt = await G.call('PUT', `/api/contracts/${adminCt.body.contract.id}`, { notes: 'Aggiornata da agente incompleto' });
  check(editCt.status === 200, 'PUT /api/contracts/:id permesso anche se profilo incompleto', editCt.status);

  const pdfRes = await G.call('POST', '/api/pdf-forms/import', { mode: 'privati', values: { cognome: 'Pdf', nome: 'Importato' }, checkboxes: {} });
  check(pdfRes.status === 201, 'import scheda raccolta dati permesso anche se profilo incompleto', JSON.stringify(pdfRes.body));

  // 2. Periodo di tolleranza 30 giorni: non blocca e segnala i giorni rimanenti
  withDb((db) => db.prepare('UPDATE users SET profile_grace_until = ? WHERE id = ?').run(localDay(30), newAg.body.user.id));
  const stGrace = (await G.call('GET', '/api/users/me/status')).body;
  check(stGrace.inGrace === true && stGrace.blockedForNewWork === false && stGrace.warnings.some((w) => w.code === 'PROFILE_GRACE'), 'in tolleranza: non blocca e avvisa', JSON.stringify(stGrace));
  const graceCt = await G.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', status: 'BOZZA' });
  check(graceCt.status === 201, 'in tolleranza: creazione pratica consentita', graceCt.status);

  // Fine tolleranza -> admin sblocca con profileUnlocked
  withDb((db) => db.prepare('UPDATE users SET profile_grace_until = NULL WHERE id = ?').run(newAg.body.user.id));
  check((await G.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE' })).status === 403, 'tolleranza scaduta: di nuovo bloccato');
  const unlockRes = await A.call('PATCH', `/api/users/${newAg.body.user.id}`, { profileUnlocked: true });
  check(unlockRes.status === 200 && unlockRes.body.user.profileUnlocked === true, 'admin attiva deroga profileUnlocked');
  const unlockedCt = await G.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', status: 'BOZZA' });
  check(unlockedCt.status === 201, 'con deroga admin: creazione pratica consentita', unlockedCt.status);

  // Con i dati d'identità si lavora anche senza il resto (#426)
  const solo = (await A.call('POST', '/api/users', { username: 'identita', password: 'Provvisoria1', nome: 'Mario', cognome: 'Rossi', codiceFiscale: 'RSSMRA80A01F205X', agentFigure: 'AGENTE', roleId: agentRoleId })).body.user;
  const I = session(srv.base, UA);
  await I.login('identita', 'Provvisoria1', 'IdentitaRules2028');
  const stSolo = (await I.call('GET', '/api/users/me/status')).body;
  check(stSolo.complete === false && stSolo.blocking.length === 0 && stSolo.blockedForNewWork === false && stSolo.missing.some((m) => m.field === 'sciaDate') && stSolo.warnings.some((w) => w.code === 'PROFILE_INCOMPLETE'), 'solo dati d\'identità: non blocca e avvisa', JSON.stringify(stSolo));
  const soloCl = (await I.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Cliente', nome: 'Due' })).body.client;
  check((await I.call('POST', '/api/contracts', { clientId: soloCl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE', status: 'BOZZA' })).status === 201, 'solo dati d\'identità: pratica creata');
  check((await I.call('POST', '/api/pda/fill', { clientId: soloCl.id, templateId: 'inesistente' })).body.code !== 'AGENT_PROFILE_INCOMPLETE', 'solo dati d\'identità: PDA non bloccata dal profilo');
  await A.call('PATCH', `/api/users/${solo.id}`, { codiceFiscale: '' });
  const noCf = await I.call('POST', '/api/contracts', { clientId: soloCl.id, supplierName: 'ALFA ENERGIA', commodity: 'LUCE' });
  check(noCf.status === 403 && noCf.body.missing.map((m) => m.field).join() === 'codiceFiscale' && noCf.body.firstField === 'codiceFiscale', 'senza codice fiscale: bloccata, con il solo dato che manca', JSON.stringify(noCf.body));

  // 3. Non-admin (users.manage) non può impostare o modificare profileUnlocked -> 403
  const mgrRole = (await A.call('POST', '/api/roles', { name: 'Gestore deroga', permissions: ['users.manage'] })).body.role;
  await A.call('POST', '/api/users', { username: 'mgr_u', password: 'Provvisoria1', nome: 'Anna', cognome: 'Gestore', roleId: mgrRole.id });
  const M = session(srv.base, UA);
  await M.login('mgr_u', 'Provvisoria1', 'GestoreRules2028');
  const denyCreate = await M.call('POST', '/api/users', { username: 'try_unlock', password: 'Provvisoria1', nome: 'No', cognome: 'Unlock', roleId: agentRoleId, profileUnlocked: true });
  check(denyCreate.status === 403, 'non-admin: POST /api/users con profileUnlocked -> 403', denyCreate.status);
  const denyPatch = await M.call('PATCH', `/api/users/${newAg.body.user.id}`, { profileUnlocked: false });
  check(denyPatch.status === 403, 'non-admin: PATCH /api/users/:id con profileUnlocked -> 403', denyPatch.status);

  // 4. Agente monomandatario: massimo un mandato attivo/sospeso -> 409 sul secondo
  const s1 = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE MONO 1' })).body.supplier;
  const s2 = (await A.call('POST', '/api/suppliers', { name: 'FORNITORE MONO 2' })).body.supplier;
  const monoRes = await A.call('POST', '/api/users', {
    ...COMMON,
    ...VAT,
    username: 'mono_e2e',
    password: 'Provvisoria1',
    email: 'mono.e2e@example.com',
    roleId: agentRoleId,
    agentFigure: 'AGENTE',
    subjectType: 'PERSONA_FISICA',
    mandateScope: 'MONOMANDATARIO',
    reaNumber: 'MI-100',
    reaProv: 'MI',
    sciaDate: '2025-01-10',
    enasarco: 'EN-100',
    hasCollaborators: false
  });
  check(monoRes.status === 201, 'agente monomandatario creato');
  const Mono = session(srv.base, UA);
  await Mono.login('mono_e2e', 'Provvisoria1', 'MonoRules2028');
  const m1 = await Mono.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s1.id, status: 'ATTIVO' });
  check(m1.status === 201, 'monomandatario: primo mandato attivo creato');
  const m2 = await Mono.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s2.id, status: 'ATTIVO' });
  check(m2.status === 409 && m2.body.field === 'status', 'monomandatario: secondo mandato attivo rifiutato 409', JSON.stringify(m2.body));
  const mCess = await Mono.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: s2.id, status: 'CESSATO' });
  check(mCess.status === 201, 'monomandatario: mandato CESSATO permesso');

  // 5. Avvisi forfettario (70k / 85k / 100k)
  const monoCl = (await Mono.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Forf', nome: 'Test' })).body.client;
  const year = localDay().slice(0, 4);
  await Mono.call('POST', '/api/contracts', { clientId: monoCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', commissionPaid: 75000, paymentDate: `${year}-03-01` });
  let codes = (await Mono.call('GET', '/api/users/me/status')).body.warnings.map((w) => w.code);
  check(codes.includes('FORFETTARIO_NEAR_85000'), 'forfettario vicino a 85k', JSON.stringify(codes));
  await Mono.call('POST', '/api/contracts', { clientId: monoCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', commissionPaid: 12000, paymentDate: `${year}-04-01` });
  codes = (await Mono.call('GET', '/api/users/me/status')).body.warnings.map((w) => w.code);
  check(codes.includes('FORFETTARIO_OVER_85000'), 'forfettario oltre 85k', JSON.stringify(codes));
  await Mono.call('POST', '/api/contracts', { clientId: monoCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', commissionPaid: 15000, paymentDate: `${year}-05-01` });
  codes = (await Mono.call('GET', '/api/users/me/status')).body.warnings.map((w) => w.code);
  check(codes.includes('FORFETTARIO_OVER_100000'), 'forfettario oltre 100k', JSON.stringify(codes));

  // 6. Avvisi incaricato occasionale (soglia + tesserino scaduto)
  await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'inc_e2e',
    password: 'Provvisoria1',
    email: 'inc.e2e@example.com',
    roleId: agentRoleId,
    agentFigure: 'INCARICATO',
    incaricatoMode: 'OCCASIONALE',
    incaricoDate: '2025-01-10',
    badgeNumber: 'T-99',
    badgeExpiry: localDay(-5)
  });
  const Inc = session(srv.base, UA);
  await Inc.login('inc_e2e', 'Provvisoria1', 'IncRules2028');
  const incCl = (await Inc.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Inc', nome: 'Test' })).body.client;
  await Inc.call('POST', '/api/contracts', { clientId: incCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', commissionPaid: 5200, paymentDate: `${year}-02-01` });
  const incSt = (await Inc.call('GET', '/api/users/me/status')).body;
  check(incSt.warnings.some((w) => w.code === 'INCARICATO_OVER_5000') && incSt.warnings.some((w) => w.code === 'BADGE_EXPIRED'), 'incaricato occasionale: avvisi 5000 e tesserino scaduto', JSON.stringify(incSt.warnings));

  // 7. Procacciatore senza P.IVA (INPS + continuità >= 3 mesi)
  await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'proc_e2e',
    password: 'Provvisoria1',
    email: 'proc.e2e@example.com',
    roleId: agentRoleId,
    agentFigure: 'PROCACCIATORE',
    hasVat: false
  });
  const Proc = session(srv.base, UA);
  await Proc.login('proc_e2e', 'Provvisoria1', 'ProcRules2028');
  const procCl = (await Proc.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Proc', nome: 'Test' })).body.client;
  // Firme in tre mesi diversi già passati, qualunque sia il giorno della prova; i pagamenti sono dell'anno in corso
  for (const [days, amt] of [[-5, 2000], [-40, 2000], [-75, 1500]]) {
    await Proc.call('POST', '/api/contracts', { clientId: procCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', signDate: localDay(days), commissionPaid: amt, paymentDate: `${year}-01-01` });
  }
  const procSt = (await Proc.call('GET', '/api/users/me/status')).body;
  check(procSt.warnings.some((w) => w.code === 'PROCACCIATORE_OVER_5000' && /INPS gestione separata/.test(w.message)) && procSt.warnings.some((w) => w.code === 'PROCACCIATORE_CONTINUOUS'), 'procacciatore senza P.IVA: avvisi INPS e continuità', JSON.stringify(procSt.warnings));

  // 8. Dipendente: zero avvisi di legge
  await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'dip_e2e',
    password: 'Provvisoria1',
    email: 'dip.e2e@example.com',
    roleId: agentRoleId,
    agentFigure: 'DIPENDENTE'
  });
  const Dip = session(srv.base, UA);
  await Dip.login('dip_e2e', 'Provvisoria1', 'DipRules2028');
  const dipCl = (await Dip.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Dip', nome: 'Test' })).body.client;
  await Dip.call('POST', '/api/contracts', { clientId: dipCl.id, supplierId: s1.id, commodity: 'LUCE', status: 'PAGATO', commissionPaid: 100000, paymentDate: `${year}-01-15` });
  const dipSt = (await Dip.call('GET', '/api/users/me/status')).body;
  check(dipSt.isEmployee === true && dipSt.warnings.length === 0, 'dipendente: zero avvisi di legge', JSON.stringify(dipSt));
} catch (e) {
  console.error('ERR:', e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'REGOLE AGENTE E2E: TUTTO OK' : 'REGOLE AGENTE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
