// Primi passi: un passo è fatto solo con dati validi, e dice di preciso cosa manca.
import assert from 'node:assert/strict';
import test from 'node:test';
import { adminSteps, agentSteps, openSteps, profileGaps, stepsCompleted, type AgentFacts } from '../../shared/src/first-steps.js';

const TODAY = '2026-12-23';
const profile = { nome: 'Anna', cognome: 'Prova', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234567', email: 'anna@example.com' };
const mandate = { status: 'ATTIVO', startDate: '2026-01-01', endDate: null, suppliers: 1, codes: 1 };
const client = { id: 1, clientType: 'PRIVATE', cognome: 'ROSSI', nome: 'MARIO', codiceFiscale: 'RSSMRA80A01F205X', cellulare: '3331234567', residenzaVia: 'VIA ROMA', residenzaComune: 'MANTOVA' };
const supply = { id: 1, clientId: 1, commodity: 'LUCE', code: 'IT001E12345678', via: '', comune: '' };
const full: AgentFacts = {
  profile, needsMandate: true, mandates: [mandate], clients: [client],
  supplies: [{ supply, client, followsMain: true }], contracts: [{ id: 1, clientId: 1, mandateId: 1, supplyPointId: 1 }]
};
const states = (f: Partial<AgentFacts>) => Object.fromEntries(agentSteps({ ...full, ...f }, TODAY).map((s) => [s.key, s.state === 'fatto' ? s.missing : s.missing.length ? s.missing : s.state]));

test('tutto valido: ogni passo è fatto', () => {
  assert.deepEqual(states({}), { dati: [], mandato: [], cliente: [], fornitura: [], pratica: [] });
});

test('agente nuovo: tutto da fare', () => {
  const empty = { profile: {}, mandates: [], clients: [], supplies: [], contracts: [] };
  assert.deepEqual(states(empty), { dati: ['nomeCompleto', 'codiceFiscaleOPiva', 'cellulare', 'email'], mandato: 'daFare', cliente: 'daFare', fornitura: 'daFare', pratica: 'daFare' });
  assert.equal('mandato' in states({ ...empty, needsMandate: false }), false);
});

test('dati personali: codici sbagliati non bastano, la partita IVA vale quanto il codice fiscale', () => {
  assert.deepEqual(profileGaps({ ...profile, codiceFiscale: 'RSSMRA80A01F205A' }), ['codiceFiscaleOPiva']);
  assert.deepEqual(profileGaps({ ...profile, codiceFiscale: '', vatNumber: '00743110157' }), []);
  assert.deepEqual(profileGaps({ ...profile, email: 'anna', cellulare: '12' }), ['cellulare', 'email']);
});

test('inquadramento: chiesto quando blocca le pratiche, poi si chiedono i dati della figura scelta', () => {
  assert.deepEqual(states({ blockedBy: ['agentFigure'] }).dati, ['inquadramento']);
  assert.deepEqual(states({ blockedBy: ['iban', 'sciaDate'] }).dati, ['datiInquadramento']);
  assert.deepEqual(states({ blockedBy: [] }).dati, [], 'tolleranza o deroga: il passo non si riapre');
});

test('mandato: attivo, nelle date e con un fornitore; il codice agente mancante è solo un avviso', () => {
  assert.deepEqual(states({ mandates: [{ ...mandate, status: 'SOSPESO' }] }).mandato, ['mandatoNonAttivo']);
  assert.deepEqual(states({ mandates: [{ ...mandate, endDate: '2026-06-30' }] }).mandato, ['mandatoFuoriDate']);
  assert.deepEqual(states({ mandates: [{ ...mandate, suppliers: 0 }] }).mandato, ['mandatoSenzaFornitori']);
  const [, m] = agentSteps({ ...full, mandates: [{ ...mandate, codes: 0 }] }, TODAY);
  assert.deepEqual([m.state, m.missing], ['fatto', ['codiceAgente']]);
  assert.deepEqual(states({ mandates: [{ ...mandate, status: 'CESSATO' }, mandate] }).mandato, [], 'basta un mandato valido');
});

test('cliente, fornitura e pratica: si continua sulla riga a cui manca meno', () => {
  const steps = agentSteps({ ...full, clients: [{ id: 5, clientType: 'PRIVATE' }, { ...client, id: 7, cellulare: '' }], supplies: [], contracts: [] }, TODAY);
  assert.deepEqual(steps.slice(2).map((s) => [s.key, s.state, s.missing, s.clientId]), [['cliente', 'daFare', ['contatto'], 7], ['fornitura', 'daFare', [], 7], ['pratica', 'daFare', [], 7]]);
  assert.deepEqual(states({ clients: [{ ...client, codiceFiscale: 'RSSMRA80A01F205A' }] }).cliente, ['datiErrati']);
  assert.deepEqual(states({ supplies: [{ supply: { ...supply, code: 'IT99' }, client, followsMain: true }] }).fornitura, ['datiErrati']);
  assert.deepEqual(states({ supplies: [{ supply: { ...supply, code: '' }, client, followsMain: false }] }).fornitura, ['codiceUtenza', 'indirizzoFornitura']);
  assert.deepEqual(states({ contracts: [{ id: 1, clientId: 1 }] }).pratica, ['mandato', 'utenza']);
  assert.deepEqual(states({ contracts: [{ id: 1, clientId: 1, mandateId: 1, commodity: 'DUAL' }] }).pratica, []);
});

test('amministratore: app vuota tutta da fare, senza agenti se lavora da solo', () => {
  const empty = { agencyName: '', backupDir: '', suppliers: 0, mandates: 0, modules: 0, portals: 0, linkedPortals: 0, agents: 0, worksAlone: false };
  assert.deepEqual(adminSteps(empty).map((s) => `${s.key}:${s.state}`), ['agente:daFare', 'organizzazione:daFare', 'fornitori:daFare', 'agenzie:facoltativo', 'modulo:facoltativo', 'copie:facoltativo']);
  assert.deepEqual(adminSteps({ agencyName: 'PROVA', backupDir: 'X', suppliers: 1, mandates: 1, modules: 1, portals: 1, linkedPortals: 0, agents: 0, worksAlone: true }).map((s) => s.state), ['fatto', 'fatto', 'fatto', 'fatto', 'fatto', 'facoltativo', 'fatto']);
  // Copie e portale non tengono aperta la preparazione
  assert.equal(openSteps(adminSteps({ ...empty, agencyName: 'PROVA', suppliers: 1, portals: 1, worksAlone: true })), 0);
});

test('completati una volta: un dato che manca non li riapre, i dati di base spariti sì', () => {
  const done = agentSteps(full, TODAY), expired = agentSteps({ ...full, mandates: [{ ...mandate, endDate: '2026-06-30' }] }, TODAY);
  assert.deepEqual([openSteps(done), openSteps(expired)], [0, 1]);
  assert.equal(stepsCompleted(false, done, true), true);
  assert.equal(stepsCompleted(false, expired, true), false, 'mai completati: restano da fare');
  assert.equal(stepsCompleted(true, expired, true), true, 'mandato scaduto: restano completati');
  assert.equal(stepsCompleted(true, expired, false), false, 'senza dati di base si ricomincia');
});
