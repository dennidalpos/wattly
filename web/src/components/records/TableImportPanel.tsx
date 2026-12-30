import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Upload } from 'lucide-react';
import { api, ApiError, can } from '../../api/client';
import { useJobRunner, useResumedJob } from '../../api/jobs';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { useDownload } from '../files/useDownload';
import { useConfirm } from '../ui/ConfirmDialog';
import { Notice, Checkbox, Button, buttonClass, Field, Select, useFormSnapshot, CardHeader, cardClass } from '../ui';
import { tr } from '../../i18n';

/** Normalizza intestazione/etichetta come fa il server per riconoscere il modello Wattly. */
const normHeader = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
const isTemplateMatch = (c: Columns) =>
  c.fields.length > 0 &&
  c.headers.length === c.fields.length &&
  c.fields.every((f) => {
    const idx = c.mapping[f.key];
    return idx !== undefined && normHeader(c.headers[idx] ?? '') === normHeader(f.label);
  });

interface Field { key: string; label: string; group: string }
interface Columns { sheet: string; /** Fogli con dati (vuoto per i CSV) */ sheets: string[]; headers: string[]; sample: string[][]; rows: number; fields: Field[]; mapping: Record<string, number> }
interface Outcome { row: number; name: string; action: 'nuovo' | 'esistente' | 'saltata'; detail: string; warnings?: string[] }
interface Summary { rows: number; newClients: number; existingClients: number; supplyPoints: number; contracts: number; skipped: number; outcomes: Outcome[] }
interface UserOpt { id: number; fullName: string }
interface MandateOpt { id: number; label: string }

/**
 * Import universale (qualsiasi Excel/CSV di clienti): si abbinano le colonne ai campi del gestionale,
 * si guarda la simulazione e poi si importa. I clienti già presenti (stesso CF, P.IVA o POD/PDR) non vengono duplicati.
 */
export function TableImportPanel() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const download = useDownload();
  const canAll = can(user, 'clients.all');
  const { ownerId } = useAgentView();
  const [file, setFile] = useState<File | null>(null);
  const [cols, setCols] = useState<Columns | null>(null);
  /** Foglio predefinito che non si legge: si mostrano i fogli del file per sceglierne un altro */
  const [unread, setUnread] = useState<Pick<Columns, 'sheet' | 'sheets'> | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [templateMatched, setTemplateMatched] = useState(false);
  const [showMapping, setShowMapping] = useState(true);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [agentId, setAgentId] = useState<string>(user ? String(ownerId || user.id) : '');
  const [mandates, setMandates] = useState<MandateOpt[]>([]);
  const [mandateId, setMandateId] = useState('');
  const [mergeExisting, setMergeExisting] = useState(true);
  const [preview, setPreview] = useState<Summary | null>(null);
  const [done, setDone] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const jobs = useJobRunner();
  /** Esito di un'importazione lasciata andare avanti da un'altra pagina */
  const [resumed, setResumed] = useState<Summary | null>(null);
  useResumedJob(['table-import'], (job) => {
    setBusy(true); setErr('');
    jobs.follow<Summary>(job.id).then(setResumed).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
  });
  // 5S.4: abbinamento delle colonne cambiato a mano e non ancora importato
  const mapSnap = useFormSnapshot('import-table', mapping, { enabled: Boolean(cols) });

  useEffect(() => {
    if (canAll) api<{ users: UserOpt[] }>('/api/users/assignable').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, [canAll]);
  useEffect(() => {
    if (!agentId) return;
    let stale = false;
    setMandateId('');
    api<{ mandates: MandateOpt[] }>(`/api/mandates/choices?userId=${agentId}`)
      .then((r) => { if (!stale) setMandates(r.mandates); })
      .catch(() => { if (!stale) setMandates([]); });
    return () => { stale = true; };
  }, [agentId]);

  const reset = () => { setResumed(null); setPreview(null); setDone(null); setErr(''); };

  /** Legge le colonne; con `sheet` si cambia foglio nello stesso file e, se non si legge, resta quello di prima. */
  const readColumns = async (f: File, sheet?: string) => {
    reset(); setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      if (sheet) fd.append('sheet', sheet);
      const r = await api<Columns>('/api/io/import/table/columns', { method: 'POST', body: fd });
      const matched = isTemplateMatch(r);
      setCols(r); setUnread(null);
      setMapping(r.mapping);
      setTemplateMatched(matched);
      setShowMapping(!matched);
      mapSnap.markSaved(r.mapping);
    } catch (e) {
      setErr((e as Error).message);
      const d = e instanceof ApiError ? e.data : {};
      if (Array.isArray(d.sheets)) setUnread({ sheet: String(d.sheet), sheets: d.sheets.map(String) });
    }
    finally { setBusy(false); }
  };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    setCols(null); setUnread(null); setTemplateMatched(false); setShowMapping(true); setFile(f);
    await readColumns(f);
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    if (cols && cols.sheets.length > 1) fd.append('sheet', cols.sheet);
    fd.append('mapping', JSON.stringify(mapping));
    fd.append('agentId', agentId);
    if (mandateId) fd.append('mandateId', mandateId);
    fd.append('mergeExisting', String(mergeExisting));
    fd.append('dryRun', String(dryRun));
    const options = { method: 'POST', body: fd };
    return dryRun ? api<Summary>('/api/io/import/table', options) : jobs.run<Summary>('/api/io/import/table', options);
  };

  const simulate = async () => {
    reset(); setBusy(true);
    try { setPreview((await send(true)) || null); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const runImport = async () => {
    if (!preview) return;
    const ok = await confirm({
      title: tr('Importare i dati?'),
      message: tr('{{newClients}} nuove schede, {{supplyPoints}} forniture e {{contracts}} pratiche{{v}}.\nPrima di importare grandi quantità conviene eseguire una copia di sicurezza.', { newClients: preview.newClients, supplyPoints: preview.supplyPoints, contracts: preview.contracts, v: preview.skipped ? tr('; {{skipped}} righe saltate', { skipped: preview.skipped }) : '' }),
      confirmLabel: tr('Importa')
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try { setDone((await send(false)) || null); setPreview(null); mapSnap.markSaved(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const sheetSelect = (c: Pick<Columns, 'sheet' | 'sheets'>, hint: string) => file && c.sheets.length > 1 && (
    <Field label={tr('Foglio da importare')} hint={hint} className="max-w-sm">
      <Select value={c.sheet} disabled={busy} onChange={(e) => void readColumns(file, e.target.value)}>
        {c.sheets.map((s) => <option key={s} value={s}>{s}</option>)}
      </Select>
    </Field>
  );

  const groups = useMemo(() => {
    const g = new Map<string, Field[]>();
    for (const f of cols?.fields || []) g.set(f.group, [...(g.get(f.group) || []), f]);
    return [...g.entries()];
  }, [cols]);

  const summaryBox = (s: Summary, final: boolean) => (
    <Notice role="status" tone={final ? 'success' : 'info'} className="space-y-2">
      <div className="font-semibold">
        {tr('{{v}}: {{rows}} righe · {{newClients}} nuove schede · {{existingClients}} schede esistenti aggiornate · {{supplyPoints}} forniture · {{contracts}} pratiche · {{skipped}} saltate', { v: final ? tr('Importazione completata') : tr('Simulazione (nulla è stato salvato)'), rows: s.rows, newClients: s.newClients, existingClients: s.existingClients, supplyPoints: s.supplyPoints, contracts: s.contracts, skipped: s.skipped })}
      </div>
      <details open>
        <summary className="cursor-pointer">{tr('Dettaglio per riga')}</summary>
        <ul className="mt-1 max-h-60 overflow-auto font-mono text-xs space-y-0.5">
          {s.outcomes.map((o) => <li key={o.row} className={o.action === 'saltata' ? 'text-rose-700' : ''}>{tr('riga {{row}}: {{name}} — {{action}}{{v}}', { row: o.row, name: o.name, action: tr(o.action), v: o.detail ? ` (${o.detail})` : '' })}{o.warnings?.map((w) => <span key={w} className="block pl-4 font-semibold text-amber-800">{tr('Attenzione: {{v}}', { v: w })}</span>)}</li>)}
        </ul>
      </details>
    </Notice>
  );

  return (
    <div className={cardClass}>
      {resumed && <div className="p-4 text-xs">{summaryBox(resumed, true)}</div>}
      <CardHeader
        title={tr('Importa clienti e pratiche da Excel o CSV')}
        info={tr('Va bene qualsiasi foglio con una riga per cliente o per fornitura. Scegli le colonne, guarda la simulazione, poi importa. I clienti già presenti non vengono duplicati.')}
      />
      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-slate-50 p-3 text-xs">
          <p className="text-slate-600 max-w-2xl">
            {tr('Compilando il foglio «Dati» del modello Excel puoi importare subito senza abbinare le colonne a mano. Puoi comunque caricare qualsiasi file Excel o CSV e abbinare le colonne manualmente.')}
          </p>
          <Button variant="secondary" disabled={busy} onClick={() => void download('/api/io/import/template', 'modello_import_clienti.xlsx')}>
            <Download className="w-4 h-4" aria-hidden="true" />
            {tr('Scarica il modello Excel')}
          </Button>
        </div>
        <label className={buttonClass('primary', 'md', busy ? 'opacity-50' : '')}>
          <Upload className="w-4 h-4" aria-hidden="true" />
          {busy && !cols ? tr('Lettura file…') : file ? tr('File: {{name}}', { name: file.name }) : tr('Seleziona file (.xlsx o .csv)')}
          <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" disabled={busy} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {err && <div role="alert" className="p-2.5 rounded bg-rose-50 text-rose-800 text-xs font-medium">{err}</div>}
        {!cols && unread && sheetSelect(unread, tr('Il foglio «{{sheet}}» non si può importare: sceglierne un altro.', { sheet: unread.sheet }))}
        {cols && (
          <div className="space-y-4 text-xs">
            <div className="text-slate-600">{tr('Foglio «{{sheet}}» · {{rows}} righe di dati · {{n}} colonne', { sheet: cols.sheet, rows: cols.rows, n: cols.headers.length })}</div>
            {sheetSelect(cols, tr('Cambiando foglio le colonne si abbinano di nuovo.'))}
            {templateMatched && (
              <Notice role="status" tone="success" className="flex flex-wrap items-center justify-between gap-2">
                <span>{tr('Modello Wattly riconosciuto: tutte le {{n}} colonne sono abbinate automaticamente.', { n: cols.fields.length })}</span>
                <Button variant="link" aria-expanded={showMapping} onClick={() => setShowMapping((v) => !v)} className="inline-flex items-center gap-1">
                  {showMapping ? <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                  {showMapping ? tr('Nascondi abbinamento colonne') : tr('Mostra abbinamento colonne')}
                </Button>
              </Notice>
            )}
            {showMapping && groups.map(([group, fields]) => (
              <fieldset key={group} className="border border-line rounded-md p-3">
                <legend className="px-1 font-semibold text-slate-700">{tr(group)}{group !== 'Cliente' ? tr(' (facoltativo)') : ''}</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {fields.map((f) => (
                    <Field key={f.key} label={f.label}>
                      <Select
                        value={mapping[f.key] ?? ''}
                        disabled={busy}
                        onChange={(e) => { reset(); setMapping((p) => { const n = { ...p }; if (e.target.value === '') delete n[f.key]; else n[f.key] = Number(e.target.value); return n; }); }}
                        className={mapping[f.key] !== undefined ? 'border-emerald-400 bg-emerald-50' : ''}
                      >
                        <option value="">{tr('— non presente —')}</option>
                        {cols.headers.map((h, i) => <option key={i} value={i}>{h}{cols.sample[0]?.[i] ? tr(' (es. {{v}})', { v: cols.sample[0][i].slice(0, 25) }) : ''}</option>)}
                      </Select>
                    </Field>
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {canAll && (
                <Field label={mapping.agentName !== undefined ? tr('Portafoglio predefinito (se la colonna Agente è vuota)') : tr('Portafoglio di')}><Select value={agentId} disabled={busy} onChange={(e) => { reset(); setAgentId(e.target.value); }} >
                    {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                  </Select>
                </Field>
              )}
              <Field label={tr('Mandato delle pratiche')}><Select value={mandateId} disabled={busy} onChange={(e) => { reset(); setMandateId(e.target.value); }} >
                  <option value="">{tr('— nessuno —')}</option>
                  {mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </Select>
              </Field>
              <Checkbox checked={mergeExisting} disabled={busy} onChange={(e) => { reset(); setMergeExisting(e.target.checked); }} className="font-semibold text-slate-600 md:pt-5">
                {tr('Clienti già presenti: aggiungere forniture e pratiche alla scheda esistente')}
              </Checkbox>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void simulate()} disabled={busy} variant="secondary">
                {busy ? tr('Elaborazione…') : tr('1. Simula importazione')}
              </Button>
              <Button onClick={() => void runImport()} disabled={busy || !preview} variant="primary">
                {tr('2. Importa')}
              </Button>
            </div>
            {preview && summaryBox(preview, false)}
            {done && summaryBox(done, true)}
          </div>
        )}
      </div>
    </div>
  );
}
