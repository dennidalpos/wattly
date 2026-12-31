// Profilo fiscale agente (#228): regole per le quattro figure, controlli di forma, avviso CF e migrazione v28 -> v29.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_agent_prof_'));
process.env.APP_DATA_DIR = DATA;

const ap = await import('../../shared/src/agent-profile.js');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyVersionedMigrations, currentVersion, LATEST_VERSION } = await import('../src/db/versions.js');

after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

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
  workMethods: ['VISITA_RICHIESTA']
};

const VAT = {
  vatNumber: '12345678903',
  pec: 'mario.rossi@example.com',
  sdi: 'ABC1234',
  ateco: '46.18.96',
  taxRegime: 'FORFETTARIO',
  iban: 'IT60X0542811101000000123456'
};

describe('profilo fiscale agente: campi richiesti per figura', () => {
  test('senza inquadramento chiede prima la figura', () => {
    assert.deepEqual(ap.requiredFieldsForProfile({}), ['agentFigure']);
    assert.deepEqual(ap.missingProfileFields({ ...COMMON }), ['agentFigure']);
  });

  test('dipendente o interno: solo campi comuni, nessun dato fiscale autonomo', () => {
    const req = ap.requiredFieldsForProfile({ agentFigure: 'DIPENDENTE' });
    assert.ok(!req.includes('vatNumber'));
    assert.ok(!req.includes('enasarco'));
    assert.ok(!req.includes('reaNumber'));
    assert.equal(ap.needsVatForProfile({ agentFigure: 'DIPENDENTE' }), false);
    assert.deepEqual(ap.missingProfileFields({ ...COMMON, agentFigure: 'DIPENDENTE' }), []);
  });

  test('agente persona fisica e società', () => {
    const baseAgent = {
      ...COMMON,
      ...VAT,
      agentFigure: 'AGENTE',
      subjectType: 'PERSONA_FISICA',
      mandateScope: 'PLURIMANDATARIO',
      reaNumber: 'MI-123456',
      reaProv: 'MI',
      sciaDate: '2025-05-01',
      enasarco: 'EN-987654',
      hasCollaborators: false
    };
    assert.deepEqual(ap.missingProfileFields(baseAgent), []);
    assert.equal(ap.showsCompanyFields(baseAgent), false);

    const companyAgent = { ...baseAgent, subjectType: 'SOCIETA' };
    assert.equal(ap.showsCompanyFields(companyAgent), true);
    assert.deepEqual(
      ap.missingProfileFields(companyAgent).sort(),
      ['companyKind', 'legalForm', 'legalRep', 'ragioneSociale']
    );
    assert.deepEqual(
      ap.missingProfileFields({
        ...companyAgent,
        ragioneSociale: 'Rossi Srl',
        legalForm: 'S.r.l.',
        legalRep: 'Mario Rossi',
        companyKind: 'CAPITALI'
      }),
      []
    );
  });

  test('procacciatore occasionale e con partita IVA', () => {
    assert.deepEqual(ap.missingProfileFields({ ...COMMON, agentFigure: 'PROCACCIATORE' }), ['hasVat']);
    assert.deepEqual(ap.missingProfileFields({ ...COMMON, agentFigure: 'PROCACCIATORE', hasVat: false }), []);
    assert.equal(ap.needsVatForProfile({ agentFigure: 'PROCACCIATORE', hasVat: false }), false);
    assert.deepEqual(
      ap.missingProfileFields({ ...COMMON, agentFigure: 'PROCACCIATORE', hasVat: true }).sort(),
      ['ateco', 'iban', 'pec', 'sdi', 'taxRegime', 'vatNumber']
    );
    assert.deepEqual(
      ap.missingProfileFields({ ...COMMON, ...VAT, agentFigure: 'PROCACCIATORE', hasVat: true }),
      []
    );
  });

  test('incaricato alla vendita a domicilio: occasionale e abituale', () => {
    const baseInc = {
      ...COMMON,
      agentFigure: 'INCARICATO',
      incaricoDate: '2026-01-15',
      badgeNumber: 'T-001',
      badgeExpiry: '2027-01-15'
    };
    assert.deepEqual(ap.missingProfileFields({ ...baseInc, incaricatoMode: 'OCCASIONALE' }), []);
    assert.equal(ap.needsVatForProfile({ ...baseInc, incaricatoMode: 'OCCASIONALE' }), false);
    assert.equal(ap.needsVatForProfile({ ...baseInc, incaricatoMode: 'ABITUALE' }), true);
    assert.deepEqual(
      ap.missingProfileFields({ ...baseInc, incaricatoMode: 'ABITUALE' }).sort(),
      ['ateco', 'iban', 'pec', 'sdi', 'taxRegime', 'vatNumber']
    );
    assert.deepEqual(ap.missingProfileFields({ ...baseInc, ...VAT, incaricatoMode: 'ABITUALE' }), []);
  });

  test('coerenza codice fiscale: solo avviso', () => {
    assert.deepEqual(ap.profileCfMismatches(COMMON), []);
    assert.deepEqual(ap.profileCfMismatches({ ...COMMON, birthDate: '1985-06-10' }), ['nascita']);
    assert.deepEqual(ap.profileCfMismatches({ ...COMMON, cognome: 'Bianchi' }), ['cognome']);
  });
});

describe('migrazione database v28 -> v29', () => {
  test('gli utenti già presenti restano senza inquadramento e conservano tutti i dati', async () => {
    await initDatabase();
    assert.ok(LATEST_VERSION >= 29);
    assert.ok(currentVersion() >= 29);

    const now = '2026-12-01T10:00:00.000Z';
    const uid = Number(
      sqlite
        .prepare("INSERT INTO users (username, email, password_hash, full_name, role, nome, cognome, codice_fiscale, created_at) VALUES ('vecchio', 'vecchio@example.com', 'x', 'VECCHIO UTENTE', 'agent', 'Vecchio', 'Utente', 'RSSMRA80A01F205X', ?)")
        .run(now).lastInsertRowid
    );
    // Simula un DB arrivato solo alla 28: le colonne nuove sono null e db_version non ha 29
    sqlite.prepare('DELETE FROM db_version WHERE version >= 29').run();
    applyVersionedMigrations();

    const row = sqlite.prepare('SELECT full_name, nome, cognome, codice_fiscale, agent_figure, work_methods_json FROM users WHERE id = ?').get(uid) as Record<string, unknown>;
    assert.equal(row.full_name, 'VECCHIO UTENTE');
    assert.equal(row.nome, 'VECCHIO');
    assert.equal(row.codice_fiscale, 'RSSMRA80A01F205X');
    assert.equal(row.agent_figure, null);
    assert.equal(row.work_methods_json, null);
  });
});
