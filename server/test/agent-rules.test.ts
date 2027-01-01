// Regole operative e avvisi profilo agente (#229) + migrazione DB v29 -> v30.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_agent_rules_'));
process.env.APP_DATA_DIR = DATA;

const { localDay } = await import('../../shared/src/local-day.js');
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
const { applyVersionedMigrations, currentVersion, LATEST_VERSION } = await import('../src/db/versions.js');
const { assertAgentCanCreateWork, assertSingleMandateAllowed, evaluateAgentStatus } = await import('../src/services/system/agent-rules.js');
const { PROFILE_USER_COLS } = await import('../src/services/system/profile-file.js');
const { HttpError } = await import('../src/middleware/auth.js');

const TODAY = '2026-12-15';

before(async () => {
  await initDatabase();
});

after(() => {
  sqlite.close();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function insertUser(username: string, extra: Record<string, string | number | null> = {}): number {
  const base: Record<string, string | number | null> = {
    username,
    email: `${username}@example.com`,
    password_hash: 'x',
    full_name: `Utente ${username}`,
    role: 'agent',
    own_clients: 1,
    active: 1,
    created_at: `${TODAY}T09:00:00.000Z`,
    ...extra
  };
  const cols = Object.keys(base);
  const info = sqlite
    .prepare(`INSERT INTO users (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...Object.values(base));
  return Number(info.lastInsertRowid);
}

function insertClient(agentId: number, name: string): number {
  const now = `${TODAY}T09:00:00.000Z`;
  return Number(
    sqlite
      .prepare('INSERT INTO clients (assigned_agent_id, client_type, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(agentId, 'PRIVATE', name, now, now).lastInsertRowid
  );
}

function insertContract(
  agentId: number,
  clientId: number,
  opts: { supplierName?: string; signDate?: string; status?: string; commissionPaid?: number | null; paymentDate?: string | null; mandateId?: number | null } = {}
): number {
  const now = `${TODAY}T09:00:00.000Z`;
  return Number(
    sqlite
      .prepare(
        `INSERT INTO contracts (client_id, assigned_agent_id, supplier_name, commodity, status, sign_date, commission_paid, payment_date, mandate_id, created_at, updated_at)
         VALUES (?, ?, ?, 'LUCE', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        clientId,
        agentId,
        opts.supplierName ?? 'Fornitore Test',
        opts.status ?? 'PAGATO',
        opts.signDate ?? `${TODAY.slice(0, 4)}-05-10`,
        opts.commissionPaid ?? null,
        opts.paymentDate ?? `${TODAY.slice(0, 4)}-06-01`,
        opts.mandateId ?? null,
        now,
        now
      ).lastInsertRowid
  );
}

function completeCommonFields(): Record<string, string | number | null> {
  return {
    nome: 'Mario',
    cognome: 'Rossi',
    codice_fiscale: 'RSSMRA80A01F205X',
    birth_date: '1980-01-01',
    birth_place: 'Milano',
    birth_prov: 'MI',
    indirizzo_via: 'Via Roma',
    indirizzo_civ: '10',
    indirizzo_cap: '20121',
    indirizzo_comune: 'Milano',
    indirizzo_prov: 'MI',
    cellulare: '3331234567',
    work_methods_json: JSON.stringify(['VISITA_RICHIESTA'])
  };
}

function completeVatFields(): Record<string, string | number | null> {
  return {
    vat_number: '12345678903',
    pec: 'pec.test@example.com',
    sdi: 'ABC1234',
    ateco: '46.18.96',
    tax_regime: 'FORFETTARIO',
    iban: 'IT60X0542811101000000123456'
  };
}

describe('sicurezza file profilo (#229)', () => {
  test('profile_unlocked e profile_grace_until non vengono esportati nel file profilo', () => {
    assert.ok(!PROFILE_USER_COLS.includes('profile_unlocked'));
    assert.ok(!PROFILE_USER_COLS.includes('profile_grace_until'));
  });
});

describe('migrazione database v29 -> v30', () => {
  test('utenti già presenti ricevono 30 giorni di tolleranza; nuovi utenti nessuno', () => {
    assert.ok(LATEST_VERSION >= 30);
    assert.ok(currentVersion() >= 30);

    const existing = insertUser('mig_existing');
    sqlite.exec('ALTER TABLE users DROP COLUMN profile_grace_until; ALTER TABLE users DROP COLUMN profile_unlocked; DELETE FROM db_version WHERE version >= 30');
    applyVersionedMigrations();

    const afterMig = sqlite.prepare('SELECT profile_grace_until, profile_unlocked FROM users WHERE id = ?').get(existing) as { profile_grace_until: string | null; profile_unlocked: number };
    assert.equal(afterMig.profile_grace_until, localDay(30));
    assert.equal(afterMig.profile_unlocked, 0);

    const newlyCreated = insertUser('mig_new');
    const newRow = sqlite.prepare('SELECT profile_grace_until, profile_unlocked FROM users WHERE id = ?').get(newlyCreated) as { profile_grace_until: string | null; profile_unlocked: number };
    assert.equal(newRow.profile_grace_until, null);
    assert.equal(newRow.profile_unlocked, 0);
  });
});

describe('stato blocco profilo e deroga', () => {
  test('nuovo agente incompleto senza tolleranza né deroga viene bloccato', () => {
    const uid = insertUser('blocked_ag');
    const st = evaluateAgentStatus(uid, TODAY);
    assert.equal(st.complete, false);
    assert.equal(st.inGrace, false);
    assert.equal(st.unlocked, false);
    assert.equal(st.blockedForNewWork, true);
    assert.equal(st.missing[0]?.field, 'agentFigure');

    const actor = { id: uid, email: null, username: 'blocked_ag', mustChangePassword: false, fullName: 'Blocked', role: 'agent' as const, roleId: null, roleName: null, permissions: [], vatNumber: null, phone: null };
    assert.throws(
      () => assertAgentCanCreateWork(actor, uid),
      (err: unknown) => err instanceof HttpError && err.status === 403 && err.details?.code === 'AGENT_PROFILE_INCOMPLETE' && err.details?.link === '/impostazioni/profilo?campo=agentFigure#account'
    );
    // Backoffice/admin che agisce per un altro agente non viene mai bloccato
    const adminActor = { ...actor, id: uid + 999, role: 'admin' as const };
    assert.doesNotThrow(() => assertAgentCanCreateWork(adminActor, uid));
  });

  test('in periodo di tolleranza non blocca e mostra avviso con giorni rimanenti', () => {
    const uid = insertUser('grace_ag', { profile_grace_until: '2026-12-25' });
    const st = evaluateAgentStatus(uid, TODAY);
    assert.equal(st.inGrace, true);
    assert.equal(st.blockedForNewWork, false);
    const w = st.warnings.find((x) => x.code === 'PROFILE_GRACE');
    assert.ok(w);
    assert.match(w.message, /10 giorni/);
    assert.equal(w.link, '/impostazioni/profilo?campo=agentFigure#account');
  });

  test('deroga amministratore sblocca il profilo incompleto', () => {
    const uid = insertUser('unlocked_ag', { profile_unlocked: 1 });
    const st = evaluateAgentStatus(uid, TODAY);
    assert.equal(st.unlocked, true);
    assert.equal(st.blockedForNewWork, false);
    assert.equal(st.warnings.length, 0);
  });
});

describe('dati che bloccano e dati che avvisano (#426)', () => {
  const identity = { nome: 'Mario', cognome: 'Rossi', codice_fiscale: 'RSSMRA80A01F205X' };
  const fields = (list: Array<{ field: string }>) => list.map((m) => m.field);

  test('con i soli dati d\'identità si lavora, e un avviso ricorda il resto', () => {
    for (const figure of ['AGENTE', 'PROCACCIATORE', 'INCARICATO', 'DIPENDENTE']) {
      const st = evaluateAgentStatus(insertUser(`id_${figure}`, { ...identity, agent_figure: figure }), TODAY);
      assert.equal(st.complete, false, figure);
      assert.deepEqual(st.blocking, [], figure);
      assert.equal(st.blockedForNewWork, false, figure);
      assert.deepEqual(st.warnings.map((w) => w.code), ['PROFILE_INCOMPLETE'], figure);
    }
  });

  test('ogni dato d\'identità mancante blocca; la ragione sociale solo per le società', () => {
    for (const [col, field] of [['nome', 'nome'], ['cognome', 'cognome'], ['codice_fiscale', 'codiceFiscale']]) {
      const st = evaluateAgentStatus(insertUser(`no_${col}`, { ...completeCommonFields(), agent_figure: 'DIPENDENTE', [col]: null }), TODAY);
      assert.deepEqual(fields(st.blocking), [field]);
      assert.equal(st.blockedForNewWork, true, field);
      assert.deepEqual(st.warnings, [], field);
    }
    const company = insertUser('soc_u', { ...identity, agent_figure: 'AGENTE', subject_type: 'SOCIETA' });
    const st = evaluateAgentStatus(company, TODAY);
    assert.deepEqual(fields(st.blocking), ['ragioneSociale']);
    assert.equal(st.blockedForNewWork, true);
    assert.ok(st.warnings.some((w) => w.code === 'PROFILE_INCOMPLETE'));
  });

  test('tolleranza: il conto dei giorni vale solo per i dati che bloccano', () => {
    const st = evaluateAgentStatus(insertUser('grace_id', { ...identity, agent_figure: 'AGENTE', profile_grace_until: '2026-12-25' }), TODAY);
    assert.deepEqual(st.warnings.map((w) => w.code), ['PROFILE_INCOMPLETE']);
  });
});

describe('avvisi di legge e soglie', () => {
  test('dipendente: zero avvisi di legge anche con importi elevati o tesserino scaduto', () => {
    const uid = insertUser('emp_u', {
      ...completeCommonFields(),
      agent_figure: 'DIPENDENTE',
      tax_regime: 'FORFETTARIO',
      badge_expiry: '2020-01-01'
    });
    const cid = insertClient(uid, 'CL EMP');
    insertContract(uid, cid, { commissionPaid: 120000 });
    const st = evaluateAgentStatus(uid, TODAY);
    assert.equal(st.isEmployee, true);
    assert.equal(st.complete, true);
    assert.deepEqual(st.warnings, []);
  });

  test('incaricato occasionale: avvisi 4000/5000 e scadenza tesserino', () => {
    const uid = insertUser('inc_u', {
      ...completeCommonFields(),
      agent_figure: 'INCARICATO',
      incaricato_mode: 'OCCASIONALE',
      incarico_date: '2026-01-10',
      badge_number: 'T-1',
      badge_expiry: '2026-12-01'
    });
    const cid = insertClient(uid, 'CL INC');
    insertContract(uid, cid, { commissionPaid: 4200 });
    let st = evaluateAgentStatus(uid, TODAY);
    assert.ok(st.warnings.some((w) => w.code === 'INCARICATO_NEAR_5000' && w.sourceKey === 'vendita-domicilio'));
    assert.ok(st.warnings.some((w) => w.code === 'BADGE_EXPIRED' && /scaduto il \d\d\/\d\d\/\d{4}:/.test(w.message) && w.field === 'badgeExpiry' && w.link === '/impostazioni/profilo?campo=badgeExpiry#account'));

    insertContract(uid, cid, { commissionPaid: 1000 });
    sqlite.prepare('UPDATE users SET badge_expiry = ? WHERE id = ?').run('2026-12-30', uid);
    st = evaluateAgentStatus(uid, TODAY);
    assert.ok(st.warnings.some((w) => w.code === 'INCARICATO_OVER_5000' && /L\. 173\/2005/.test(w.message)));
    assert.ok(st.warnings.some((w) => w.code === 'BADGE_EXPIRING' && w.field === 'badgeExpiry'));
  });

  test('procacciatore senza P.IVA: avvisi INPS 4000/5000 e continuità >= 3 mesi', () => {
    const uid = insertUser('proc_u', {
      ...completeCommonFields(),
      agent_figure: 'PROCACCIATORE',
      has_vat: 0
    });
    const cid = insertClient(uid, 'CL PROC');
    insertContract(uid, cid, { supplierName: 'Alfa Energia', signDate: '2026-08-01', commissionPaid: 2000 });
    insertContract(uid, cid, { supplierName: 'Alfa Energia', signDate: '2026-09-01', commissionPaid: 2200 });
    insertContract(uid, cid, { supplierName: 'Alfa Energia', signDate: '2026-10-01', commissionPaid: 900 });
    const st = evaluateAgentStatus(uid, TODAY);
    const over = st.warnings.find((w) => w.code === 'PROCACCIATORE_OVER_5000');
    assert.ok(over);
    assert.equal(over.sourceKey, 'contributi-occasionali');
    assert.match(over.message, /INPS gestione separata/);
    assert.match(over.message, /DL 269\/2003/);
    const cont = st.warnings.find((w) => w.code === 'PROCACCIATORE_CONTINUOUS');
    assert.ok(cont);
    assert.equal(cont.sourceKey, 'procacciatore-enasarco');
  });

  test('forfettario: soglie 70k, 85k e 100k', () => {
    const uid = insertUser('forf_u', {
      ...completeCommonFields(),
      ...completeVatFields(),
      agent_figure: 'AGENTE',
      subject_type: 'PERSONA_FISICA',
      mandate_scope: 'PLURIMANDATARIO',
      rea_number: 'MI-1',
      rea_prov: 'MI',
      scia_date: '2025-01-01',
      enasarco: 'EN-1',
      has_collaborators: 0,
      tax_regime: 'FORFETTARIO'
    });
    const cid = insertClient(uid, 'CL FORF');
    insertContract(uid, cid, { commissionPaid: 72000 });
    assert.ok(evaluateAgentStatus(uid, TODAY).warnings.some((w) => w.code === 'FORFETTARIO_NEAR_85000' && w.sourceKey === 'forfettario'));
    insertContract(uid, cid, { commissionPaid: 15000 });
    assert.ok(evaluateAgentStatus(uid, TODAY).warnings.some((w) => w.code === 'FORFETTARIO_OVER_85000' && w.sourceKey === 'forfettario'));
    insertContract(uid, cid, { commissionPaid: 15000 });
    assert.ok(evaluateAgentStatus(uid, TODAY).warnings.some((w) => w.code === 'FORFETTARIO_OVER_100000' && w.sourceKey === 'forfettario'));
  });
});

describe('agente monomandatario', () => {
  test('impedisce un secondo mandato attivo o sospeso ma permette CESSATO', () => {
    const sup1 = Number(sqlite.prepare("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES ('m-sup-1', 'Sup 1', '{}', ?)").run(TODAY).lastInsertRowid);
    const sup2 = Number(sqlite.prepare("INSERT INTO suppliers (slug, name, rules_json, updated_at) VALUES ('m-sup-2', 'Sup 2', '{}', ?)").run(TODAY).lastInsertRowid);
    const mono = insertUser('mono_u', { agent_figure: 'AGENTE', mandate_scope: 'MONOMANDATARIO' });
    const m1 = Number(sqlite.prepare("INSERT INTO agent_mandates (user_id, kind, supplier_id, status, created_at, updated_at) VALUES (?, 'DIRETTO', ?, 'ATTIVO', ?, ?)").run(mono, sup1, TODAY, TODAY).lastInsertRowid);
    assert.doesNotThrow(() => assertSingleMandateAllowed(mono, 'ATTIVO', m1));
    assert.doesNotThrow(() => assertSingleMandateAllowed(mono, 'CESSATO'));
    assert.throws(
      () => assertSingleMandateAllowed(mono, 'ATTIVO'),
      (err: unknown) => err instanceof HttpError && err.status === 409 && err.details?.field === 'status'
    );
    assert.throws(
      () => assertSingleMandateAllowed(mono, 'SOSPESO'),
      (err: unknown) => err instanceof HttpError && err.status === 409
    );

    const pluri = insertUser('pluri_u', { agent_figure: 'AGENTE', mandate_scope: 'PLURIMANDATARIO' });
    sqlite.prepare("INSERT INTO agent_mandates (user_id, kind, supplier_id, status, created_at, updated_at) VALUES (?, 'DIRETTO', ?, 'ATTIVO', ?, ?)").run(pluri, sup2, TODAY, TODAY);
    assert.doesNotThrow(() => assertSingleMandateAllowed(pluri, 'ATTIVO'));
  });
});
