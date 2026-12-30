// Che cosa c'è in una cartella di dati, per le prove su importazione ed eliminazione dei moduli: prima e dopo si confrontano.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const at = (dir, ...p) => path.join(dir, ...p);
export const sql = (dir, run) => { const d = new DatabaseSync(at(dir, 'wattly.db')); d.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); d.function('portal_group', { deterministic: true }, String); try { return run(d); } finally { d.close(); } };

/** Tutto ciò che un rifiuto non deve toccare: ogni tabella e ogni file. Fuori registro, accessi e ciò che scrive la copia di sicurezza. */
export function state(dir) {
  const tables = sql(dir, (d) => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name)
    .filter((t) => !/audit|session|attempt/.test(t)).map((t) => [t, JSON.stringify(d.prepare(`SELECT * FROM "${t}"`).all().filter((r) => r.key !== '_lastBackup').map((r) => (t === 'users' ? { ...r, last_login_at: 0, updated_at: 0 } : t === 'modules' ? { ...r, loading_at: 0, started_at: 0 } : r)))]));
  const files = [];
  const walk = (rel) => { for (const e of fs.readdirSync(at(dir, rel), { withFileTypes: true })) { const p = path.join(rel, e.name); files.push([p, e.isDirectory() ? 'cartella' : sha(fs.readFileSync(at(dir, p)))]); if (e.isDirectory()) walk(p); } };
  for (const f of ['moduli', 'modulistica', 'portale', 'uploads']) if (fs.existsSync(at(dir, f))) walk(f);
  return { tables: Object.fromEntries(tables), files: files.sort(([a], [b]) => (a < b ? -1 : 1)) };
}
export function changed(a, b) {
  const t = Object.keys({ ...a.tables, ...b.tables }).filter((k) => a.tables[k] !== b.tables[k]);
  return [...t, ...(same(a.files, b.files) ? [] : ['file'])].join(', ');
}
export const noTemp = (dir) => !fs.existsSync(at(dir, 'importazione')) || !fs.readdirSync(at(dir, 'importazione')).length;

/** I dati del modulo senza numeri interni e date: uguali in due installazioni se l'importazione ha portato tutto. */
export function moduleData(dir, admin) {
  return sql(dir, (d) => {
    const q = (s, ...v) => d.prepare(s).all(...v).map((r) => ({ ...r }));
    const file = (base, p) => (p ? sha(fs.readFileSync(path.resolve(at(dir, base), p))) : null);
    return {
      suppliers: q("SELECT slug, name, rules_json AS r, notes, priority_rank, is_active_mandate, module_id FROM suppliers ORDER BY slug").map((s) => ({ ...s, r: Object.entries(JSON.parse(s.r)).sort(([a], [b]) => (a < b ? -1 : 1)) })),
      hand: q('SELECT s.slug, m.module_id, m.rules_json FROM supplier_module_rules m JOIN suppliers s ON s.id = m.supplier_id ORDER BY s.slug, m.module_id'),
      agencyRules: q('SELECT s.slug, a.name, r.rules_json FROM affiliation_supplier_rules r JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN agencies a ON a.id = r.agency_id ORDER BY s.slug, a.name'),
      zones: q('SELECT z.supplier_slug, a.name, z.direct, z.rule_kind, z.comune_display, z.provincia FROM territorial_rules z LEFT JOIN agencies a ON a.id = z.agency_id ORDER BY z.comune_display'),
      logos: q('SELECT slug, origin, source, version, data IS NULL AS removed FROM supplier_logos ORDER BY slug, origin'),
      portals: q('SELECT name, base_url, adapter, active, module_id, config_json FROM portals ORDER BY id').map((p) => ({ ...p, config_json: JSON.parse(p.config_json).contractPages })),
      agencies: q('SELECT a.name, p.name AS portal FROM agencies a JOIN portals p ON p.id = a.portal_id ORDER BY a.name'),
      documents: q('SELECT supplier_label, supplier_slug, folder_path, file_name, category, portal_id IS NULL AS free, local_path FROM modulistica_items ORDER BY file_name').map((x) => ({ ...x, local_path: file('modulistica', x.local_path) })),
      plans: q('SELECT u.email, p.gestore, p.offerta, p.importo, p.pdf_path FROM commission_plans p JOIN users u ON u.id = p.user_id ORDER BY p.offerta').map((x) => ({ ...x, pdf_path: file('portale', x.pdf_path) })),
      rows: q('SELECT u.email, r.line_key, r.contract_code, r.ragione_sociale, r.stato, r.provvigione, r.data_pagamento, r.paid_before_reversal, r.first_seen_at FROM portal_contracts r JOIN users u ON u.id = r.user_id ORDER BY r.line_key'),
      accounts: q("SELECT a.username, a.auto_sync, a.secret_enc IS NOT NULL AS saved FROM portal_accounts a JOIN users u ON u.id = a.user_id WHERE u.username = ?", admin)
    };
  });
}
export const differs = (a, b) => Object.keys(a).filter((k) => !same(a[k], b[k])).map((k) => `${k}: ${JSON.stringify(a[k])} / ${JSON.stringify(b[k])}`).join('\n');
