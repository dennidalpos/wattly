// Profilo fiscale agente (#228): CRUD per le quattro figure, controlli di forma con campo, salvataggio parziale e conservazione utenti esistenti.
// Cartella dati temporanea, dati inventati. Uso: node tests/agent_profile_e2e.mjs
import { adminSession, checker, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_agent_prof_');
const srv = startServer(DATA, 3468);
const c = checker();
const { check } = c;
const UA = 'AgentProfileTest/1.0';

const COMMON = {
  nome: 'Mario',
  cognome: 'Rossi',
  codiceFiscale: 'RSSMRA80A01F205X',
  birthDate: '1980-01-01',
  birthPlace: 'Milano',
  birthProv: 'MI',
  indirizzoVia: 'Via Roma',
  indirizzoCiv: '10',
  indirizzoCap: '20121',
  indirizzoComune: 'Milano',
  indirizzoProv: 'MI',
  cellulare: '3331234567',
  email: 'mario.rossi@example.com',
  workMethods: ['VISITA_RICHIESTA', 'UFFICIO']
};

const VAT = {
  vatNumber: '12345678903',
  pec: 'mario.rossi@example.com',
  sdi: 'abc1234',
  ateco: '461896',
  taxRegime: 'FORFETTARIO',
  iban: 'IT60X0542811101000000123456'
};

try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const roles = (await A.call('GET', '/api/roles')).body.roles;
  const agentRoleId = roles.find((r) => r.slug === 'agent').id;

  // Controllo che l'amministratore già creato resti senza inquadramento
  const meAdmin = (await A.call('GET', '/api/users/me')).body;
  check(meAdmin.profile.agentFigure === null && meAdmin.missingFields.includes('agentFigure'), 'utente esistente senza inquadramento');

  // Rifiuti di forma con il campo esatto
  const badChecks = [
    ['sdi', { sdi: '12' }],
    ['ateco', { ateco: 'abc' }],
    ['reaProv', { reaProv: 'ZZ' }],
    ['sciaDate', { sciaDate: '2026-13-40' }],
    ['badgeExpiry', { badgeExpiry: 'non-data' }],
    ['agentFigure', { agentFigure: 'ALTRO' }],
    ['workMethods', { workMethods: ['VOLANDO'] }]
  ];
  for (const [field, extra] of badChecks) {
    const res = await A.call('POST', '/api/users', { username: `bad_${field}`, password: 'Provvisoria1', nome: 'Test', cognome: 'Forma', roleId: agentRoleId, ...extra });
    check(res.status === 400 && res.body.field === field, `forma errata rifiutata (${field})`, JSON.stringify(res.body));
  }

  // Salvataggio parziale permesso in #228 + normalizzazione SDI/ATECO
  const partial = await A.call('POST', '/api/users', {
    username: 'ag_parz',
    password: 'Provvisoria1',
    nome: 'Anna',
    cognome: 'Bianchi',
    roleId: agentRoleId,
    agentFigure: 'AGENTE',
    sdi: 'ab12345',
    ateco: '461896'
  });
  check(partial.status === 201 && partial.body.user.sdi === 'AB12345' && partial.body.user.ateco === '46.18.96', 'salvataggio parziale e normalizzazione SDI/ATECO', JSON.stringify(partial.body.user));
  check(partial.body.user.missingFields.includes('vatNumber') && partial.body.user.missingFields.includes('enasarco'), 'campi mancanti esposti per agente');

  // Profilo completo per Agente società
  const agComp = await A.call('POST', '/api/users', {
    ...COMMON,
    ...VAT,
    username: 'ag_soc',
    password: 'Provvisoria1',
    roleId: agentRoleId,
    email: 'ag.soc@example.com',
    agentFigure: 'AGENTE',
    subjectType: 'SOCIETA',
    ragioneSociale: 'Rossi Energia Srl',
    legalForm: 'S.r.l.',
    legalRep: 'Mario Rossi',
    companyKind: 'CAPITALI',
    mandateScope: 'PLURIMANDATARIO',
    reaNumber: 'MI-123456',
    reaProv: 'mi',
    sciaDate: '2025-04-10',
    enasarco: 'EN-12345',
    hasCollaborators: true
  });
  check(agComp.status === 201 && agComp.body.user.reaProv === 'MI' && agComp.body.user.missingFields.length === 0 && agComp.body.user.hasCollaborators === true, 'agente società completo');

  // Procacciatore occasionale
  const proc = await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'proc_occ',
    password: 'Provvisoria1',
    roleId: agentRoleId,
    email: 'proc.occ@example.com',
    agentFigure: 'PROCACCIATORE',
    hasVat: false
  });
  check(proc.status === 201 && proc.body.user.hasVat === false && proc.body.user.missingFields.length === 0, 'procacciatore occasionale completo');

  // Incaricato occasionale
  const inc = await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'inc_occ',
    password: 'Provvisoria1',
    roleId: agentRoleId,
    email: 'inc.occ@example.com',
    agentFigure: 'INCARICATO',
    incaricatoMode: 'OCCASIONALE',
    incaricoDate: '2026-01-10',
    badgeNumber: 'TESS-2026-01',
    badgeExpiry: '2027-01-10'
  });
  check(inc.status === 201 && inc.body.user.missingFields.length === 0, 'incaricato occasionale completo');

  // Dipendente / interno
  const dip = await A.call('POST', '/api/users', {
    ...COMMON,
    username: 'dip_int',
    password: 'Provvisoria1',
    roleId: agentRoleId,
    email: 'dip.int@example.com',
    agentFigure: 'DIPENDENTE'
  });
  check(dip.status === 201 && dip.body.user.missingFields.length === 0, 'dipendente completo senza dati fiscali');

  // Aggiornamento dal proprio account (/api/users/me) + avviso incoerenza CF
  const G = session(srv.base, UA);
  await G.login('ag_parz', 'Provvisoria1', 'AgenteProva2029');
  const myPatch = await G.call('PATCH', '/api/users/me', {
    ...COMMON,
    email: 'ag.parz@example.com',
    birthDate: '1985-06-10',
    agentFigure: 'DIPENDENTE'
  });
  check(myPatch.status === 200 && myPatch.body.profile.agentFigure === 'DIPENDENTE' && myPatch.body.cfMismatches.includes('nascita'), 'aggiornamento /me e avviso CF non bloccante', JSON.stringify(myPatch.body));
} catch (e) {
  console.error('ERR:', e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}

console.log(c.ok ? 'PROFILO AGENTE E2E: TUTTO OK' : 'PROFILO AGENTE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
