// Registro attività: durata regolabile (6-24 mesi), pulizia, esportazione filtrata e protetta dalle formule, cancellazione per periodo solo per l'Amministratore.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';
import express from 'express';
import { localDay } from '../../shared/src/local-day.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_audit_'));
process.env.APP_DATA_DIR = dir;
const { sqlite } = await import('../src/db/connection.js');
const { auditRouter } = await import('../src/routes/audit.js');
const { ensureAuditTable } = await import('../src/middleware/security.js');
const { dayStart, firstDayKept, pruneAudit, validAuditMonths } = await import('../src/services/system/audit-log.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { sendCsv, sendXlsx } = await import('../src/services/system/table-export.js');

const tokens = { admin: 'tok-audit-admin', viewer: 'tok-audit-viewer' };
let adminId = 0;
let viewerId = 0;

function addUser(username: string, roleSlug: string, token: string): number {
  const roleId = Number((sqlite.prepare('SELECT id FROM roles WHERE slug = ?').get(roleSlug) as { id: number }).id);
  const now = new Date().toISOString();
  const id = Number(
    sqlite.prepare('INSERT INTO users (full_name, username, password_hash, role_id, must_change_password, active, created_at) VALUES (?, ?, ?, ?, 0, 1, ?)')
      .run(username, username, 'x', roleId, now).lastInsertRowid
  );
  sqlite.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(crypto.createHash('sha256').update(token).digest('hex'), id, '2999-01-01', now);
  return id;
}

function addEvent(at: string, userName: string, method: string, p: string, status = 200) {
  sqlite.prepare('INSERT INTO audit_log (at, user_id, user_name, method, path, status, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(at, null, userName, method, p, status, '127.0.0.1');
}

before(async () => {
  const { initDatabase } = await import('../src/db/init.js');
  await initDatabase();
  ensureAuditTable();
  adminId = addUser('AdminAudit', 'admin', tokens.admin);
  // Ruolo con sola lettura del registro (audit.view), non Amministratore
  const now = new Date().toISOString();
  const viewerRole = Number(
    sqlite.prepare("INSERT INTO roles (slug, name, description, is_system, created_at, updated_at) VALUES ('audit-reader', 'Lettore registro', 'Solo lettura', 0, ?, ?)")
      .run(now, now).lastInsertRowid
  );
  sqlite.prepare("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'audit.view')").run(viewerRole);
  viewerId = Number(
    sqlite.prepare('INSERT INTO users (full_name, username, password_hash, role_id, must_change_password, active, created_at) VALUES (?, ?, ?, ?, 0, 1, ?)')
      .run('LettoreAudit', 'lettore-audit', 'x', viewerRole, now).lastInsertRowid
  );
  sqlite.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(crypto.createHash('sha256').update(tokens.viewer).digest('hex'), viewerId, '2999-01-01', now);
});

after(() => { sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('validAuditMonths e firstDayKept', () => {
  for (const ok of [6, 12, 18, 24]) assert.equal(validAuditMonths(ok), true);
  for (const bad of [0, 5, 25, 12.5, '12', null, undefined]) assert.equal(validAuditMonths(bad), false);
  assert.equal(firstDayKept(1, new Date(2026, 2, 31)), '2026-02-28');
  assert.equal(firstDayKept(12, new Date(2026, 11, 30)), '2025-12-30');
});

test('pruneAudit cancella solo gli eventi più vecchi della durata scelta', () => {
  sqlite.exec('DELETE FROM audit_log');
  saveSettings({ auditMonths: 12 });
  const keep = firstDayKept(12);
  addEvent(dayStart(keep, -1), 'Vecchio', 'POST', '/api/clients', 200);
  addEvent(dayStart(keep), 'Limite', 'POST', '/api/clients', 200);
  assert.equal(pruneAudit(), 1);
  const left = sqlite.prepare('SELECT user_name FROM audit_log').all() as Array<{ user_name: string }>;
  assert.deepEqual(left.map((r) => r.user_name), ['Limite']);
});

test('table-export neutralizza formule CSV e gestisce Excel', async () => {
  const headers: Record<string, string> = {};
  let body: Buffer | string = '';
  const res = {
    setHeader(k: string, v: string) { headers[k] = v; },
    send(b: Buffer | string) { body = b; }
  } as never;

  const cols = [{ key: 'a', label: 'Formula' }, { key: 'n', label: 'Importo' }, { key: 'p', label: 'Telefono' }];
  sendCsv(res, 'prova.csv', cols, [
    { a: '=1+1', n: 12.5, p: '+39 0376 123456' },
    { a: '@SUM(A1)', n: -3.2, p: '+CMD|calc' },
    { a: '\tcmd', n: 0, p: '-abc' }
  ]);
  const text = String(body);
  assert.ok(text.startsWith('\uFEFF'));
  assert.ok(text.includes(`"'=1+1";"12,5";"+39 0376 123456"`), text);
  assert.ok(text.includes(`"'@SUM(A1)";"-3,2";"'+CMD|calc"`), text);
  assert.ok(text.includes(`"'\tcmd";"0";"'-abc"`), text);

  await sendXlsx(res, 'prova.xlsx', [{ name: 'Foglio', columns: cols, rows: [{ a: '=1+1', n: 12.5, p: { k: 1 } }] }]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as Buffer);
  const ws = wb.getWorksheet('Foglio')!;
  assert.equal(ws.getRow(2).getCell(1).value, '=1+1');
  assert.equal(ws.getRow(2).getCell(2).value, 12.5);
  assert.equal(ws.getRow(2).getCell(3).value, '{"k":1}');
});

test('API registro: esportazione filtrata, permessi solo Admin, riga di traccia non ricancellabile', async () => {
  sqlite.exec('DELETE FROM audit_log');
  saveSettings({ auditMonths: 12 });
  const old = localDay(-120);
  const mid = localDay(-60);
  const today = localDay();
  addEvent(dayStart(old), 'Anna', 'POST', '/api/clients', 200);
  addEvent(dayStart(mid), 'Bruno', 'POST', '/api/contracts', 403);
  addEvent(dayStart(mid), 'Carla', 'POST', '/api/clients', 200);
  addEvent(dayStart(today), 'Anna', 'POST', '/api/clients', 200);
  assert.ok(adminId > 0 && viewerId > 0);

  const http = express().use(express.json()).use('/api/audit', auditRouter).use((err: { status?: number; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status || 500).json({ error: err.message });
  }).listen(0, '127.0.0.1');

  try {
    await new Promise((r) => { http.once('listening', r); });
    const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
    const call = (who: keyof typeof tokens, method: string, url: string, json?: unknown) =>
      fetch(`${base}${url}`, {
        method,
        headers: { Authorization: `Bearer ${tokens[who]}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: json ? JSON.stringify(json) : undefined
      });

    // Chi ha solo audit.view vede ed esporta, ma non cambia durata né cancella
    assert.equal((await call('viewer', 'GET', '/api/audit')).status, 200);
    const csvRes = await call('viewer', 'GET', `/api/audit/export/csv?errors=1&from=${mid}&to=${mid}`);
    assert.equal(csvRes.status, 200);
    const csv = await csvRes.text();
    assert.ok(csv.includes('Bruno') && !csv.includes('Anna') && !csv.includes('Carla'), csv);
    const xlsxRes = await call('viewer', 'GET', `/api/audit/export/xlsx?q=Carla`);
    assert.equal(xlsxRes.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await xlsxRes.arrayBuffer()));
    assert.equal(wb.getWorksheet('Registro attività')!.rowCount, 2);

    // Le due esportazioni hanno lasciato una riga nel registro
    assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM audit_log WHERE path LIKE '/api/audit/export/%'").get() as { n: number }).n, 2);

    for (const [m, u, b] of [
      ['GET', '/api/audit/retention?months=6'],
      ['PUT', '/api/audit/retention', { months: 6 }],
      ['GET', `/api/audit/period?from=${mid}&to=${mid}`],
      ['DELETE', `/api/audit/period?from=${mid}&to=${mid}`]
    ] as const) {
      assert.equal((await call('viewer', m, u, b)).status, 403, `${m} ${u}`);
    }

    // Admin: limiti durata 6..24
    assert.equal((await call('admin', 'PUT', '/api/audit/retention', { months: 5 })).status, 400);
    assert.equal((await call('admin', 'PUT', '/api/audit/retention', { months: 25 })).status, 400);
    const ret = await call('admin', 'PUT', '/api/audit/retention', { months: 18 });
    assert.equal(ret.status, 200);
    assert.equal(((await ret.json()) as { months: number }).months, 18);

    // Admin: cancella periodo e lascia riga di traccia non eliminabile da una seconda cancellazione sullo stesso periodo
    const del = await call('admin', 'DELETE', `/api/audit/period?from=${mid}&to=${mid}`);
    assert.equal(del.status, 200);
    assert.equal(((await del.json()) as { events: number }).events, 2);
    const trail = sqlite.prepare("SELECT path FROM audit_log WHERE method = 'DELETE' AND path LIKE '/api/audit/period?cancellati=%'").all() as Array<{ path: string }>;
    assert.equal(trail.length, 1);
    assert.ok(trail[0].path.includes(`cancellati=2&dal=${mid}&al=${mid}`), trail[0].path);

    // Un'altra cancellazione che copre oggi (inclusa la riga di traccia) lascia intatta la riga di traccia
    const delToday = await call('admin', 'DELETE', `/api/audit/period?from=${today}&to=${today}`);
    assert.equal(delToday.status, 200);
    const trailsAfter = sqlite.prepare("SELECT path FROM audit_log WHERE method = 'DELETE' AND path LIKE '/api/audit/period?cancellati=%'").all() as Array<{ path: string }>;
    assert.equal(trailsAfter.length, 2, 'la riga di traccia precedente non si cancella');
    assert.ok(trailsAfter.some((r) => r.path.includes(`dal=${mid}&al=${mid}`)));
  } finally {
    http.close();
  }
});
