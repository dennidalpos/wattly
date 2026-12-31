import fs from 'node:fs';
import path from 'node:path';
import { assertPortalVisible } from '../services/modules/module-scope.js';
import { work } from '../services/system/jobs.js';
import { connectorFor } from '../services/portals/connectors.js';
import { listPortals } from '../services/portals/portal-accounts.js';
import { Router } from 'express';
import multer from 'multer';
import { DATA_DIR, sqlite } from '../db/connection.js';
import { canAccessAll, HttpError, requireAuth, requirePermission, resolveAssignee } from '../middleware/auth.js';
import { contractFilter, scopeOf, viewerOf } from '../services/clients/data-scope.js';
import { buildImportTemplateSheets, IMPORT_FIELDS, importTable, parseTable, suggestMapping } from '../services/clients/table-import.js';
import { reversedContracts } from '../services/contracts/commissions.js';
import { describeStatusFile, importStatuses, statusSources } from '../services/contracts/status-import.js';
import { backupDir, lastBackup, listSnapshots, runBackup, snapshotDatabase } from '../services/system/backup.js';
import { countImport } from '../services/system/long-work.js';
import { getSettings } from '../services/system/settings.js';
import { sendCsv, sendXlsx } from '../services/system/table-export.js';
import { localDay } from '../../../shared/src/local-day.js';
import type { ContactType } from '../../../shared/src/contract-values.js';

export const ioRouter = Router();
ioRouter.use(requireAuth);

const memUpload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

/** Oggetto JSON in un campo del modulo. */
function jsonObject(text: unknown): Record<string, unknown> {
  let v: unknown;
  try { v = JSON.parse(String(text || '{}')); } catch { /* rifiutato sotto */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Abbinamento colonne non valido');
  return v as Record<string, unknown>;
}

/** Storno e pagato come in Provvigioni. Il pagato è quello di prima dello storno: tolto lo storno, resta ciò che conta tra le pagate. */
function withReversals(rows: Array<Record<string, unknown>>, agentId: number | null) {
  const reversed = reversedContracts(agentId);
  for (const r of rows) {
    const x = reversed.get(Number(r.id));
    if (x) Object.assign(r, { commission_reversed: x.reversed, reversal_date: x.date }, x.paid > 0 ? { commission_paid: Math.round((x.paid + x.reversed) * 100) / 100 } : {});
  }
  return rows;
}

/** Tipo di contatto di una pratica, con le stesse parole dell'interfaccia; le esportazioni restano in italiano. */
const CONTACT_TYPE_LABELS: Record<ContactType, string> = { VISITA_RICHIESTA: 'Visita chiesta dal cliente', VISITA_NON_RICHIESTA: 'Visita non chiesta dal cliente', UFFICIO: 'In ufficio o negozio', A_DISTANZA: 'A distanza (telefono, internet)' };

/** Dati della pratica aggiunti in fondo alle esportazioni, per non spostare le colonne di prima. */
const withContractTerms = (r: Record<string, unknown>) => ({
  ...r,
  contact_type: CONTACT_TYPE_LABELS[r.contact_type as ContactType] ?? r.contact_type,
  early_execution: r.early_execution == null ? '' : r.early_execution ? 'Sì' : 'No'
});

ioRouter.get('/export/xlsx', async (req, res, next) => {
  try {
    const user = viewerOf(req);
    const all = canAccessAll(user);
    const agentClause = `WHERE ${all ? '1=1' : 'c.assigned_agent_id = ?'}${contractFilter(scopeOf(req))}`;
    const agentParams = all ? [] : [user.id];

    const contractRows = withReversals(sqlite
      .prepare(
        `SELECT c.id, c.expiry_date, cl.display_name, cl.client_type, c.commodity, c.price_type,
                c.supplier_name, c.offer_name, c.operation_type, c.status, c.sign_date, c.activation_date,
                c.duration_months, c.crm_contract_code, c.commission_expected, c.commission_paid, c.payment_date, c.commission_reversed, c.reversal_date,
                sp.code as pod_pdr, u.full_name as agent_name, c.notes, c.contact_type, c.early_execution, c.summary_sheet_date, c.contract_copy_date
         FROM contracts c
         INNER JOIN clients cl ON c.client_id = cl.id
         LEFT JOIN supply_points sp ON c.supply_point_id = sp.id
         LEFT JOIN users u ON c.assigned_agent_id = u.id
         ${agentClause}
         ORDER BY CASE WHEN c.expiry_date IS NULL THEN 1 ELSE 0 END, c.expiry_date ASC, c.id DESC`
      )
      .all(...agentParams)
      .map((r) => withContractTerms(r as Record<string, unknown>)) as Array<Record<string, unknown>>, all ? null : user.id);

    const clientRows = sqlite
      .prepare(
        `SELECT cl.id, cl.display_name, cl.client_type, cl.codice_fiscale, cl.partita_iva,
                cl.cellulare, cl.email, cl.pec, cl.iban, cl.doc_scadenza, cl.rapp_doc_scadenza,
                cl.residenza_comune, cl.residenza_prov, cl.tags, u.full_name as agent_name
         FROM clients cl
         LEFT JOIN users u ON cl.assigned_agent_id = u.id
         ${all ? '' : 'WHERE cl.assigned_agent_id = ?'}
         ORDER BY cl.display_name ASC`
      )
      .all(...agentParams) as Array<Record<string, unknown>>;

    const termColumns = [
      { label: 'Tipo di contatto', key: 'contact_type', width: 30 },
      { label: 'Esecuzione anticipata', key: 'early_execution', width: 22 },
      { label: 'Scheda sintetica consegnata il', key: 'summary_sheet_date', width: 28 },
      { label: 'Copia del contratto consegnata il', key: 'contract_copy_date', width: 30 }
    ];

    const datedColumns = [
      { label: 'Scadenza CE', key: 'expiry_date', width: 14 },
      { label: 'Cliente', key: 'display_name', width: 32 },
      { label: 'Profilo', key: 'client_type', width: 13 },
      { label: 'Utenza', key: 'commodity', width: 10 },
      { label: 'POD / PDR', key: 'pod_pdr', width: 20 },
      { label: 'Tipo', key: 'price_type', width: 10 },
      { label: 'Fornitore', key: 'supplier_name', width: 20 },
      { label: 'Offerta / CTE', key: 'offer_name', width: 26 },
      { label: 'Stato', key: 'status', width: 16 },
      { label: 'Agente', key: 'agent_name', width: 22 },
      { label: 'Note', key: 'notes', width: 45 },
      ...termColumns
    ];

    const undatedColumns = [
      { label: 'Stipula', key: 'sign_date', width: 14 },
      { label: 'Cliente', key: 'display_name', width: 32 },
      { label: 'Utenza', key: 'commodity', width: 10 },
      { label: 'POD / PDR', key: 'pod_pdr', width: 20 },
      { label: 'Tipo', key: 'price_type', width: 10 },
      { label: 'Fornitore', key: 'supplier_name', width: 20 },
      { label: 'Offerta', key: 'offer_name', width: 26 },
      { label: 'Durata (m)', key: 'duration_months', width: 12 },
      { label: 'Stato', key: 'status', width: 16 },
      { label: 'Cod. CRM', key: 'crm_contract_code', width: 18 },
      { label: 'Provv. Attesa €', key: 'commission_expected', width: 15 },
      { label: 'Provv. Pagata €', key: 'commission_paid', width: 15 },
      { label: 'Data Pagamento', key: 'payment_date', width: 15 },
      { label: 'Storno €', key: 'commission_reversed', width: 12 },
      { label: 'Data Storno', key: 'reversal_date', width: 13 },
      ...termColumns
    ];

    const clientColumns = [
      { label: 'ID', key: 'id', width: 8 },
      { label: 'Cliente / Ragione Sociale', key: 'display_name', width: 34 },
      { label: 'Profilo', key: 'client_type', width: 14 },
      { label: 'Codice Fiscale', key: 'codice_fiscale', width: 20 },
      { label: 'Partita IVA', key: 'partita_iva', width: 16 },
      { label: 'Cellulare', key: 'cellulare', width: 16 },
      { label: 'Email', key: 'email', width: 26 },
      { label: 'PEC', key: 'pec', width: 26 },
      { label: 'IBAN', key: 'iban', width: 30 },
      { label: 'Comune', key: 'residenza_comune', width: 20 },
      { label: 'Prov', key: 'residenza_prov', width: 8 },
      { label: 'Etichette', key: 'tags', width: 30 },
      { label: 'Agente', key: 'agent_name', width: 22 }
    ];

    await sendXlsx(res, `wattly_export_${localDay()}.xlsx`, [
      { name: 'Scadenze Datate', columns: datedColumns, rows: contractRows.filter((r) => r.expiry_date) },
      { name: 'Da Attivazione & Lavorazione', columns: undatedColumns, rows: contractRows.filter((r) => !r.expiry_date) },
      { name: 'Anagrafica Clienti', columns: clientColumns, rows: clientRows }
    ]);
  } catch (err) {
    next(err);
  }
});

/** Un elenco come si vede nella pagina: righe filtrate e colonne scelte le manda la pagina, che le ha già; qui diventano un file. */
ioRouter.post('/export/table', async (req, res) => {
  const { name, format, columns, rows } = (req.body ?? {}) as Record<string, unknown>;
  const isCell = (v: unknown) => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
  if (typeof name !== 'string' || !name.trim() || !Array.isArray(columns) || !columns.length || columns.length > 100 || !columns.every((c) => typeof c === 'string')
    || !Array.isArray(rows) || rows.length > 100_000 || !rows.every((r) => Array.isArray(r) && r.length === columns.length && r.every(isCell))) throw new HttpError(400, 'Elenco da esportare non valido');
  // Niente segni vietati nei nomi dei fogli e dei file
  const title = name.replace(/[^\p{L}\p{N} _-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Elenco';
  const cols = (columns as string[]).map((label, i) => ({ key: String(i), label, width: Math.min(60, Math.max(label.length + 2, ...(rows as unknown[][]).slice(0, 200).map((r) => String(r[i] ?? '').length + 2))) }));
  const list = (rows as unknown[][]).map((r) => Object.fromEntries(r.map((v, i) => [String(i), v])));
  const file = `${title.toLowerCase().replaceAll(' ', '_')}_${localDay()}`;
  if (format === 'csv') sendCsv(res, `${file}.csv`, cols, list);
  else await sendXlsx(res, `${file}.xlsx`, [{ name: title, columns: cols, rows: list }]);
});

ioRouter.get('/export/csv', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const rows = withReversals(sqlite
    .prepare(
      `SELECT c.id, c.expiry_date, c.sign_date, cl.display_name, cl.client_type, c.commodity, sp.code as pod_pdr,
              c.supplier_name, c.offer_name, c.price_type, c.status, c.crm_contract_code, c.commission_paid, c.commission_reversed, c.reversal_date, c.notes,
              c.contact_type, c.early_execution, c.summary_sheet_date, c.contract_copy_date
       FROM contracts c
       INNER JOIN clients cl ON c.client_id = cl.id
       LEFT JOIN supply_points sp ON c.supply_point_id = sp.id
       WHERE ${all ? '1=1' : 'c.assigned_agent_id = ?'}${contractFilter(scopeOf(req))}
       ORDER BY CASE WHEN c.expiry_date IS NULL THEN 1 ELSE 0 END, c.expiry_date ASC`
    )
    .all(...(all ? [] : [user.id])) as Array<Record<string, unknown>>, all ? null : user.id);

  const columns = [
    { label: 'Scadenza', key: 'expiry_date' },
    { label: 'Stipula', key: 'sign_date' },
    { label: 'Cliente', key: 'display_name' },
    { label: 'Profilo', key: 'client_type' },
    { label: 'Utenza', key: 'commodity' },
    { label: 'POD_PDR', key: 'pod_pdr' },
    { label: 'Fornitore', key: 'supplier_name' },
    { label: 'Offerta', key: 'offer_name' },
    { label: 'Tipo', key: 'price_type' },
    { label: 'Stato', key: 'status' },
    { label: 'Cod_CRM', key: 'crm_contract_code' },
    { label: 'Provvigione_Pagata', key: 'commission_paid' },
    { label: 'Storno', key: 'commission_reversed' },
    { label: 'Data_Storno', key: 'reversal_date' },
    { label: 'Note', key: 'notes' },
    { label: 'Tipo_Contatto', key: 'contact_type' },
    { label: 'Esecuzione_Anticipata', key: 'early_execution' },
    { label: 'Scheda_Sintetica_Consegnata', key: 'summary_sheet_date' },
    { label: 'Copia_Contratto_Consegnata', key: 'contract_copy_date' }
  ];
  sendCsv(res, `wattly_scadenze_${localDay()}.csv`, columns, rows.map(withContractTerms));
});

/** Le quantità di un'importazione, per l'elenco dei lavori. */
const numbersOf = (r: object): Record<string, number> => Object.fromEntries(Object.entries(r).filter((x): x is [string, number] => typeof x[1] === 'number'));

// Import manuale dell'export Excel "pratiche" scaricato dal portale (alternativa alla sincronizzazione automatica)
ioRouter.post('/import/portal-export', memUpload.single('file'), countImport, async (req, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Carica il file Excel esportato dal portale' }); return; }
    // Senza un portale scelto: l'unico che si legge da file; con più di uno si chiede
    const readable = listPortals(true).filter((p) => connectorFor(p.id)?.importContractsFile);
    const portalId = Number(req.body?.portalId) || (readable.length === 1 ? readable[0].id : 0);
    if (!portalId && readable.length) { res.status(400).json({ error: 'Scegli da quale portale viene il file', field: 'portalId' }); return; }
    if (!portalId && listPortals(true).some((p) => connectorFor(p.id))) { res.status(409).json({ error: 'I moduli accesi non leggono il file degli stati: usa «Aggiorna ora» nei tuoi accessi' }); return; }
    const connector = connectorFor(portalId);
    if (portalId) assertPortalVisible(portalId);
    if (!connector) { res.status(400).json({ error: 'Nessun portale configurato' }); return; }
    if (!connector.importContractsFile) { res.status(409).json({ error: 'Il modulo di questo portale non legge i file' }); return; }
    const read = connector.importContractsFile.bind(connector), { buffer, originalname } = req.file;
    await work(req, res, { kind: 'portal-file', about: originalname, holdsRestart: true, summary: numbersOf }, async () => {
      const summary = (await read(portalId, req.user!.id, buffer, `upload:${originalname}`)) as { changes?: unknown[] };
      return { ok: true, ...summary, changes: (summary.changes || []).slice(0, 100) };
    });
  } catch (err) {
    next(err);
  }
});

// Aggiorna stati da file: qualsiasi Excel o CSV di un portale, anche senza moduli. Prima affiliazioni, colonne e stati; poi simulazione e aggiornamento.
ioRouter.get('/import/status', (req, res) => { res.json({ affiliations: statusSources(req.user!) }); });

ioRouter.post('/import/status/columns', memUpload.single('file'), countImport, async (req, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Carica un file .xlsx o .csv' }); return; }
    const t = await parseTable(req.file.buffer, req.file.originalname, String(req.body?.sheet || ''));
    res.json(describeStatusFile(t, req.user!, String(req.body?.affiliation || ''), req.body?.statusColumn ? Number(req.body.statusColumn) : undefined));
  } catch (err) {
    next(err);
  }
});

ioRouter.post('/import/status', memUpload.single('file'), countImport, async (req, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Carica un file .xlsx o .csv' }); return; }
    const t = await parseTable(req.file.buffer, req.file.originalname, String(req.body?.sheet || ''));
    const { originalname } = req.file;
    await work(req, res, { kind: 'status-import', about: originalname, holdsRestart: true, summary: numbersOf }, () => importStatuses(t, {
      affiliation: String(req.body?.affiliation || ''),
      mapping: jsonObject(req.body?.mapping) as Record<string, number>,
      states: jsonObject(req.body?.states),
      dryRun: req.body?.dryRun === 'true',
      user: req.user!,
      viewer: viewerOf(req),
      fileName: originalname.slice(0, 120)
    }));
  } catch (err) {
    next(err);
  }
});

// Modello Excel a 3 fogli per l'importazione senza abbinamento manuale delle colonne
ioRouter.get('/import/template', async (_req, res, next) => {
  try {
    await sendXlsx(res, 'modello_import_clienti.xlsx', buildImportTemplateSheets());
  } catch (err) {
    next(err);
  }
});

// Import universale da Excel / CSV con colonne abbinabili (qualsiasi elenco clienti, di qualsiasi portale o gestionale).
// Passo 1: colonne e abbinamento proposto. Passo 2: simulazione (dryRun) e poi importazione.
ioRouter.post('/import/table/columns', memUpload.single('file'), countImport, async (req, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Carica un file .xlsx o .csv' }); return; }
    const t = await parseTable(req.file.buffer, req.file.originalname, String(req.body?.sheet || ''));
    res.json({ sheet: t.sheet, sheets: t.sheets, headers: t.headers, sample: t.rows.slice(0, 5), rows: t.rows.length, fields: IMPORT_FIELDS, mapping: suggestMapping(t.headers, t.rows) });
  } catch (err) {
    next(err);
  }
});

ioRouter.post('/import/table', memUpload.single('file'), countImport, async (req, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Carica un file .xlsx o .csv' }); return; }
    let mapping: Record<string, number>;
    try { mapping = JSON.parse(String(req.body?.mapping || '{}')); } catch { res.status(400).json({ error: 'Abbinamento colonne non valido' }); return; }
    const user = req.user!;
    const agentId = resolveAssignee(user, req.body?.agentId || viewerOf(req).id);
    const t = await parseTable(req.file.buffer, req.file.originalname, String(req.body?.sheet || ''));
    const { originalname } = req.file;
    await work(req, res, { kind: 'table-import', about: originalname, holdsRestart: true, summary: numbersOf }, () => {
      const summary = importTable(t, {
      mapping,
      agentId,
      canAssignAny: canAccessAll(user),
      mandateId: req.body?.mandateId ? Number(req.body.mandateId) : null,
      mergeExisting: req.body?.mergeExisting !== 'false',
      dryRun: req.body?.dryRun === 'true',
      userId: user.id,
      userName: user.fullName,
      fileName: originalname.slice(0, 120)
      });
      return { ...summary, outcomes: summary.outcomes.filter((x, i) => i < 300 || x.warnings) };
    });
  } catch (err) {
    next(err);
  }
});

ioRouter.get('/backup/db', requirePermission('backup.manage'), (_req, res, next) => {
  try {
    // Copia coerente anche con scritture in corso (VACUUM INTO), poi rimossa dopo lo scaricamento
    const backupName = `wattly_backup_${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
    const tmpBackup = path.join(DATA_DIR, backupName);
    snapshotDatabase(tmpBackup);
    // dotfiles: la cartella dati può stare in un percorso con cartelle che iniziano con un punto
    res.download(tmpBackup, backupName, { dotfiles: 'allow' }, (err) => {
      // Con lo scaricamento interrotto il file può essere ancora in uso: si riprova, senza fermare il server
      fs.rm(tmpBackup, { force: true, maxRetries: 10, retryDelay: 300 }, (e) => { if (e) console.error('[Backup] copia temporanea non eliminata:', e.message); });
      if (err && !res.headersSent) next(err);
    });
  } catch (err) {
    next(err);
  }
});

// Backup completo automatico: stato, esecuzione immediata
ioRouter.get('/backup/status', requirePermission('backup.manage'), (_req, res) => {
  res.json({ dir: backupDir(), chosen: Boolean(getSettings().backupDir.trim()), last: lastBackup(), snapshots: listSnapshots() });
});

ioRouter.post('/backup/run', requirePermission('backup.manage'), (_req, res) => {
  const r = runBackup('manuale');
  res.status(r.ok ? 200 : 500).json(r);
});
