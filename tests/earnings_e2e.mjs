// Registro compensi, estratti conto trimestrali (#226), Excel commercialista, isolamento, dipendente e ripristino profilo (#230).
// Cartella dati temporanea, dati inventati. Uso: node tests/earnings_e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { adminSession, checker, removeData, requireServer, roleId, session, startServer, tempDataDir } from './helpers.mjs';

const ExcelJS = requireServer('exceljs');
const DATA = tempDataDir('wattly_earnings_e2e_');
const srv = startServer(DATA, 3470);
const c = checker();
const { check } = c;
const UA = 'EarningsE2E/1.0';

try {
  await srv.ready();
  const A = await adminSession(srv.base, UA);
  const agentRole = await roleId(A, 'agent');

  // Create two agents and one employee
  const annaRes = await A.call('POST', '/api/users', {
    username: 'anna.comp',
    password: 'Provvisoria1',
    nome: 'Anna',
    cognome: 'Compensi',
    email: 'anna.comp@example.com',
    roleId: agentRole,
    agentFigure: 'AGENTE',
    vatNumber: '12345678903',
    profileUnlocked: true
  });
  check(annaRes.status === 201 && Boolean(annaRes.body.user?.id), 'creazione agente Anna', JSON.stringify(annaRes.body));
  const annaId = annaRes.body.user.id;

  const brunoRes = await A.call('POST', '/api/users', {
    username: 'bruno.comp',
    password: 'Provvisoria1',
    nome: 'Bruno',
    cognome: 'Altri',
    email: 'bruno.comp@example.com',
    roleId: agentRole,
    agentFigure: 'AGENTE'
  });
  check(brunoRes.status === 201 && Boolean(brunoRes.body.user?.id), 'creazione agente Bruno', JSON.stringify(brunoRes.body));
  const brunoId = brunoRes.body.user.id;

  const dipRes = await A.call('POST', '/api/users', {
    username: 'dip.comp',
    password: 'Provvisoria1',
    nome: 'Carlo',
    cognome: 'Interno',
    email: 'carlo.interno@example.com',
    roleId: agentRole,
    agentFigure: 'DIPENDENTE'
  });
  check(dipRes.status === 201 && Boolean(dipRes.body.user?.id), 'creazione dipendente Carlo', JSON.stringify(dipRes.body));

  const anna = session(srv.base, UA);
  await anna.login('anna.comp', 'Provvisoria1', 'AnnaComp2029!');

  const bruno = session(srv.base, UA);
  await bruno.login('bruno.comp', 'Provvisoria1', 'BrunoComp2029!');

  const dip = session(srv.base, UA);
  await dip.login('dip.comp', 'Provvisoria1', 'DipComp2029!');

  // Supplier, mandate, client & contract for Anna
  const supRes = await A.call('POST', '/api/suppliers', { name: 'FORNITORE COMPENSI' });
  check(supRes.status === 201 || supRes.status === 200, 'creazione fornitore', JSON.stringify(supRes.body));
  const supId = supRes.body.supplier?.id ?? supRes.body.id;
  const mandateRes = await anna.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: supId, startDate: '2026-01-01', status: 'ATTIVO' });
  check(mandateRes.status === 201 || mandateRes.status === 200, 'creazione mandato', JSON.stringify(mandateRes.body));
  const mandateId = mandateRes.body.mandate?.id ?? mandateRes.body.id;
  const clientRes = await anna.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'Cliente Estratto' });
  check(clientRes.status === 201 || clientRes.status === 200, 'creazione cliente', JSON.stringify(clientRes.body));
  const clientId = clientRes.body.client?.id ?? clientRes.body.id;
  const contractRes = await anna.call('POST', '/api/contracts', {
    clientId,
    supplierId: supId,
    mandateId,
    commodity: 'LUCE',
    status: 'PAGATO',
    signDate: '2026-02-01',
    paymentDate: '2026-02-15',
    commissionExpected: 150,
    commissionPaid: 150
  });
  check(contractRes.status === 201 || contractRes.status === 200, 'creazione pratica', JSON.stringify(contractRes.body));

  // Proposals from paid commissions
  const list0 = await anna.call('GET', '/api/earnings?year=2026');
  check(list0.status === 200 && list0.body.isEmployee === false, 'GET /api/earnings agente');
  check(list0.body.proposals.length >= 1 && list0.body.proposals[0].paidAmount === 150, 'proposta da provvigione pagata', JSON.stringify(list0.body.proposals));

  // CRUD
  const created = await anna.call('POST', '/api/earnings', {
    mandateId,
    principalName: 'FORNITORE COMPENSI',
    docType: 'FATTURA',
    docNumber: 'FT-2026-01',
    docDate: '2026-02-20',
    collectionDate: '2026-02-25',
    taxableAmount: 150.15,
    vatAmount: 33.03,
    withholdingAmount: 17.27,
    enasarcoAmount: 12.76,
    netAmount: 153.15,
    status: 'INCASSATA',
    sourceKey: list0.body.proposals[0].sourceKey
  });
  check(created.status === 201 && created.body.entry.quarter === 1, 'POST /api/earnings creato', JSON.stringify(created.body));
  const entryId = created.body.entry.id;

  const updated = await anna.call('PUT', `/api/earnings/${entryId}`, { notes: 'Nota aggiornata' });
  check(updated.status === 200 && updated.body.entry.notes === 'NOTA AGGIORNATA', 'PUT /api/earnings aggiornato');

  // Importi scritti a mano: all'italiana, mai letti come zero o come decimali
  const typed = await anna.call('PUT', `/api/earnings/${entryId}`, { otherDeductions: '1.250', reversalsAmount: '1.250,50' });
  check(typed.status === 200 && typed.body.entry.otherDeductions === 1250 && typed.body.entry.reversalsAmount === 1250.5, 'importi «1.250» e «1.250,50» letti come migliaia', JSON.stringify(typed.body));
  const wrong = await anna.call('PUT', `/api/earnings/${entryId}`, { taxableAmount: '150 circa' });
  check(wrong.status === 400 && wrong.body.field === 'taxableAmount', 'importo illeggibile rifiutato', JSON.stringify(wrong.body));
  const back = await anna.call('PUT', `/api/earnings/${entryId}`, { otherDeductions: '', reversalsAmount: 0 });
  check(back.body.entry.otherDeductions === 0 && back.body.entry.reversalsAmount === 0 && back.body.entry.taxableAmount === 150.15, 'importo vuoto = zero, gli altri restano', JSON.stringify(back.body));
  const noAmount = await anna.call('PUT', '/api/earnings/statements', { mandateId, year: 2026, quarter: 2, statementAmount: ' ' });
  check(noAmount.status === 400 && noAmount.body.field === 'statementAmount', 'estratto conto senza importo rifiutato', JSON.stringify(noAmount.body));

  // Uncollected entry excluded from 2026 totals
  const unpaid = await anna.call('POST', '/api/earnings', {
    mandateId,
    principalName: 'FORNITORE COMPENSI',
    docType: 'FATTURA',
    docNumber: 'FT-2026-02',
    docDate: '2026-03-10',
    collectionDate: null,
    taxableAmount: 80,
    netAmount: 80,
    status: 'EMESSA'
  });
  const unpaidId = unpaid.body.entry.id;

  // Attachment upload, download, delete cycle on entryId (keep a second attachment for profile backup/restore test)
  const fd1 = new FormData();
  fd1.append('file', new Blob(['%PDF-1.4 prova allegato compensi'], { type: 'application/pdf' }), 'fattura_01.pdf');
  const up1 = await anna.call('POST', `/api/earnings/${entryId}/attachment`, fd1);
  check(up1.status === 200 && up1.body.attachment.name === 'fattura_01.pdf', 'upload allegato compenso');

  const dl1 = await anna.call('GET', `/api/earnings/${entryId}/attachment/download`);
  check(dl1.status === 200 && dl1.body.toString().includes('prova allegato compensi'), 'download allegato compenso');

  const view1 = await anna.call('GET', `/api/earnings/${entryId}/attachment/view`);
  check(view1.status === 200, 'view allegato compenso');

  const delAtt = await anna.call('DELETE', `/api/earnings/${entryId}/attachment`);
  check(delAtt.status === 200, 'delete allegato compenso');

  // Upload again so it survives profile export & restore
  const fd2 = new FormData();
  fd2.append('file', new Blob(['%PDF-1.4 allegato persistente'], { type: 'application/pdf' }), 'fattura_persist.pdf');
  await anna.call('POST', `/api/earnings/${entryId}/attachment`, fd2);

  // Cross-agent 403 isolation
  check((await bruno.call('GET', `/api/earnings?userId=${annaId}&year=2026`)).status === 403, 'isolamento GET altro agente 403');
  check((await bruno.call('PUT', `/api/earnings/${entryId}`, { notes: 'hack' })).status === 403, 'isolamento PUT altro agente 403');
  check((await bruno.call('DELETE', `/api/earnings/${entryId}`)).status === 403, 'isolamento DELETE altro agente 403');
  check((await bruno.call('GET', `/api/earnings/export/xlsx?userId=${annaId}&year=2026`)).status === 403, 'isolamento export altro agente 403');
  check((await bruno.call('GET', `/api/earnings/${entryId}/attachment/download`)).status === 403, 'isolamento allegato altro agente 403');

  // Admin can inspect Anna
  const adminView = await A.call('GET', `/api/earnings?userId=${annaId}&year=2026`);
  check(adminView.status === 200 && adminView.body.userId === annaId && adminView.body.entries.length === 1, 'admin vede compensi agente');

  // Employee 403 on Excel export
  const dipList = await dip.call('GET', '/api/earnings?year=2026');
  check(dipList.status === 200 && dipList.body.isEmployee === true, 'dipendente vede isEmployee=true');
  const dipXlsx = await dip.call('GET', '/api/earnings/export/xlsx?year=2026');
  check(dipXlsx.status === 403, 'dipendente export xlsx rifiutato 403');

  // Quarterly statement comparison (#226)
  const stmtPut = await anna.call('PUT', '/api/earnings/statements', {
    mandateId,
    year: 2026,
    quarter: 1,
    statementAmount: 130,
    statementDate: '2026-04-10',
    notes: 'Scostamento T1'
  });
  check(stmtPut.status === 200 && stmtPut.body.statement.statementAmount === 130, 'PUT estratto conto trimestrale');

  const cmp = await anna.call('GET', '/api/earnings/statements?year=2026');
  const q1 = cmp.body.rows.find((r) => r.mandateId === mandateId && r.quarter === 1);
  check(q1 && q1.expectedAmount === 150 && q1.difference === -20 && q1.explainingContracts.length === 1, 'confronto estratto conto e contratti che spiegano', JSON.stringify(q1));

  // Accountant Excel download & verification with ExcelJS
  const xlsxRes = await anna.call('GET', '/api/earnings/export/xlsx?year=2026');
  check(xlsxRes.status === 200 && xlsxRes.headers.get('content-type')?.includes('spreadsheetml'), 'download Excel commercialista');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxRes.body);
  check(
    wb.worksheets.length === 4 && wb.getWorksheet('Registro compensi') && wb.getWorksheet('Estratti conto trimestrali') && wb.getWorksheet('Elementi mancanti'),
    'Excel contiene i 4 fogli attesi',
    wb.worksheets.map((w) => w.name).join(', ')
  );
  const regSheet = wb.getWorksheet('Registro compensi');
  let totalNet = null;
  regSheet.eachRow((row) => {
    if (row.getCell(2).value === 'TOTALE') totalNet = Number(row.getCell(16).value);
  });
  check(totalNet === 153.15, 'totale Excel esclude non incassati e combacia con la riga', String(totalNet));

  // Profile export & restore check (earnings rows, statements, AND attachment survive restore!)
  const expRes = await fetch(`${srv.base}/api/system/profiles/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: A.cookie, 'User-Agent': UA },
    body: JSON.stringify({ userId: annaId })
  });
  const profileBytes = Buffer.from(await expRes.arrayBuffer());
  check(expRes.status === 200 && profileBytes.length > 500, 'esportazione profilo con compensi');

  const upProf = await fetch(`${srv.base}/api/system/profiles/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: A.cookie, 'User-Agent': UA },
    body: profileBytes
  });
  const { code } = await upProf.json();
  const opened = await A.call('POST', '/api/system/profiles/import/open', { code });
  check(opened.status === 200 && opened.body.counts.earningsEntries === 2 && opened.body.counts.commissionStatements === 1, 'anteprima ripristino include compensi e estratti', JSON.stringify(opened.body.counts));

  const confirmed = await A.call('POST', '/api/system/profiles/import/confirm', {
    code,
    mode: 'create',
    newUsername: 'anna.ripristinata',
    newPassword: 'Provvisoria2!',
    strategy: 'merge',
    password: 'AdminProva2027'
  });
  check(confirmed.status === 200 && confirmed.body.restored.earningsEntries === 2 && confirmed.body.restored.commissionStatements === 1, 'ripristino profilo ha ricreato compensi e estratti', JSON.stringify(confirmed.body));

  const restoredId = confirmed.body.targetUserId;
  const restoredData = await A.call('GET', `/api/earnings?userId=${restoredId}&year=2026`);
  const restoredWithAtt = restoredData.body.entries.find((e) => e.attachmentName === 'fattura_persist.pdf');
  check(restoredData.body.entries.length === 1 && restoredData.body.uncollectedEntries.length === 1 && Boolean(restoredWithAtt), 'righe compensi ripristinate su nuovo utente');
  const dlRestored = await A.call('GET', `/api/earnings/${restoredWithAtt.id}/attachment/download`);
  check(dlRestored.status === 200 && dlRestored.body.toString().includes('allegato persistente'), 'allegato compenso sopravvive a backup+ripristino');

  // Verify deleting entry succeeds
  check((await anna.call('DELETE', `/api/earnings/${unpaidId}`)).status === 200, 'DELETE /api/earnings');

  // Dati contabili registrati: né l'utente né il mandato si eliminano, e non si perde niente
  const noUser = await A.call('DELETE', `/api/users/${annaId}`);
  const noMandate = await anna.call('DELETE', `/api/mandates/${mandateId}`);
  const left = await A.call('GET', `/api/earnings?userId=${annaId}&year=2026`);
  check(noUser.status === 409 && noMandate.status === 409 && /CESSATO/.test(noMandate.body.error) && left.body.entries.length === 1, 'utente e mandato con pratiche o dati contabili non si eliminano', `${JSON.stringify(noUser.body)} ${JSON.stringify(noMandate.body)}`);
  const loneMandate = (await bruno.call('POST', '/api/mandates', { kind: 'DIRETTO', supplierId: supId, startDate: '2026-01-01', status: 'ATTIVO' })).body.mandate.id;
  const loneEntry = (await bruno.call('POST', '/api/earnings', { principalName: 'FORNITORE COMPENSI', taxableAmount: 10, collectionDate: '2026-02-01' }));
  await bruno.call('PUT', '/api/earnings/statements', { mandateId: loneMandate, year: 2026, quarter: 1, statementAmount: 12 });
  const refusedUser = await A.call('DELETE', `/api/users/${brunoId}`);
  check(loneEntry.status < 300 && refusedUser.status === 409 && /compensi: 1, estratti conto trimestrali: 1.*disattivalo/.test(refusedUser.body.error), 'utente senza clienti ma con compensi: si può solo disattivare', JSON.stringify(refusedUser.body));
  const refusedMandate = await bruno.call('DELETE', `/api/mandates/${loneMandate}`);
  check(refusedMandate.status === 409 && /estratti conto trimestrali registrati \(1\)/.test(refusedMandate.body.error), 'mandato senza pratiche ma con un estratto conto: non si elimina', JSON.stringify(refusedMandate.body));
  check(brunoId > 0 && fs.existsSync(path.join(DATA, 'uploads', 'compensi')), 'cartella uploads/compensi creata');
} catch (e) {
  console.error('ERR:', e);
  c.fail();
} finally {
  srv.stop();
  await removeData(DATA);
}

console.log(c.ok ? 'COMPENSI E2E: TUTTO OK' : 'COMPENSI E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
