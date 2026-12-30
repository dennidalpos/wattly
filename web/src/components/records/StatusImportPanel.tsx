import { useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { useJobRunner } from '../../api/jobs';
import { useConfirm } from '../ui/ConfirmDialog';
import { Button, buttonClass, Field, Notice, ScrollBox, Select, useFormSnapshot } from '../ui';
import { countContracts, fmtDate, fmtEuro } from '../../lib/format';
import { CONTRACT_STATUSES, statusLabel } from './StatusBadge';
import { tr } from '../../i18n';

interface Column { key: string; label: string; group: string }
/** `known`: stato già abbinato in un file di prima; altrimenti `status` è solo una proposta, vuota se non si capisce. */
interface FileState { key: string; text: string; rows: number; known: boolean; status: string }
interface Columns {
  sheet: string; /** Fogli con dati (vuoto per i CSV) */ sheets: string[]; headers: string[]; sample: string[][]; rows: number;
  fields: Column[]; mapping: Record<string, number>; states: FileState[]; tooManyStates: boolean;
}
interface Outcome {
  row: number; name: string; contract: string; action: 'aggiornata' | 'invariata' | 'saltata';
  changes: Array<{ field: string; from: string | number | null; to: string | number | null }>;
  kept?: { from: string; to: string }; reason?: string; warnings: string[];
}
export interface Summary { rows: number; updated: number; statusChanges: number; kept: number; unchanged: number; skipped: number; outcomes: Outcome[] }

const CHANGED: Record<string, string> = {
  status: tr('Stato'), partnerOutcome: tr('Esito'), koReason: tr('Motivo KO'), commissionExpected: tr('Provvigione attesa'), commissionPaid: tr('Provvigione pagata'), commissionReversed: tr('Provvigione stornata'),
  paymentDate: tr('Data pagamento'), activationDate: tr('Data attivazione'), expiryDate: tr('Scadenza'), crmContractCode: tr('Codice pratica')
};
const valueText = (field: string, v: string | number | null): string => {
  if (v === null || v === '') return '—';
  if (field === 'status') return statusLabel(String(v));
  if (field.startsWith('commission')) return fmtEuro(Number(v));
  return field.endsWith('Date') ? fmtDate(String(v)) : String(v);
};
const rowText = (o: Outcome) => tr('riga {{row}}: {{name}}', { row: o.row, name: [o.name, o.contract].filter(Boolean).join(' · ') });

/** Un elenco di righe dell'esito; senza righe non si mostra. */
function RowList({ title, rows, detail }: { title: string; rows: Outcome[]; detail: (o: Outcome) => string }) {
  if (rows.length === 0) return null;
  return (
    <details open>
      <summary className="cursor-pointer font-semibold">{title} ({rows.length})</summary>
      <ScrollBox height="sm" className="mt-1">
        <ul className="space-y-1.5">
          {rows.map((o) => (
            <li key={o.row} className="wrap-anywhere">
              <span className="font-medium">{rowText(o)}</span>
              <span className="block pl-4">{detail(o)}</span>
              {o.warnings.map((w) => <span key={w} className="block pl-4 font-semibold text-amber-800">{tr('Attenzione: {{v}}', { v: w })}</span>)}
            </li>
          ))}
        </ul>
      </ScrollBox>
    </details>
  );
}

export function SummaryBox({ summary: s, final }: { summary: Summary; final: boolean }) {
  const changed = s.outcomes.filter((o) => o.action === 'aggiornata');
  return (
    <Notice role="status" tone={final ? 'success' : 'info'} className="space-y-2">
      <div className="font-semibold">
        {tr('{{v}}: {{rows}} righe · {{updated}} pratiche aggiornate · {{statusChanges}} cambi di stato · {{unchanged}} già a posto · {{skipped}} righe non applicate', { v: final ? tr('Aggiornamento completato') : tr('Simulazione (nulla è stato salvato)'), rows: s.rows, updated: s.updated, statusChanges: s.statusChanges, unchanged: s.unchanged, skipped: s.skipped })}
      </div>
      <RowList title={final ? tr('Pratiche aggiornate') : tr('Pratiche da aggiornare')} rows={changed}
        detail={(o) => o.changes.map((c) => `${CHANGED[c.field] || c.field}: ${valueText(c.field, c.from)} → ${valueText(c.field, c.to)}`).join(' · ')} />
      <RowList title={tr('Stato lasciato com\'è: pratica già attiva, finita o in bozza')} rows={s.outcomes.filter((o) => o.kept).map((o) => ({ ...o, warnings: [] }))}
        detail={(o) => tr('resta {{from}}, nel file è {{to}}', { from: statusLabel(o.kept!.from), to: statusLabel(o.kept!.to) })} />
      <RowList title={tr('Righe non applicate')} rows={s.outcomes.filter((o) => o.action === 'saltata')} detail={(o) => o.reason || ''} />
      <RowList title={tr('Già a posto, ma da controllare')} rows={s.outcomes.filter((o) => o.action === 'invariata' && o.warnings.length > 0)} detail={() => ''} />
    </Notice>
  );
}

/**
 * File degli stati di un portale qualsiasi: si abbinano colonne e stati (ricordati per l'affiliazione), si guarda la simulazione,
 * poi si aggiornano le pratiche già presenti. Mentre lavora (`busy`, che sta nella pagina) non si cambia niente: una risposta in ritardo
 * varrebbe per altre scelte.
 */
export function StatusImportPanel({ affiliation, busy, setBusy }: { affiliation: string; busy: boolean; setBusy: (busy: boolean) => void }) {
  const confirm = useConfirm();
  const jobs = useJobRunner();
  const [file, setFile] = useState<File | null>(null);
  const [cols, setCols] = useState<Columns | null>(null);
  /** Foglio predefinito che non si legge: si mostrano i fogli del file per sceglierne un altro */
  const [unread, setUnread] = useState<Pick<Columns, 'sheet' | 'sheets'> | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  /** Stato scelto per ogni stato del file */
  const [states, setStates] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Summary | null>(null);
  const [done, setDone] = useState<Summary | null>(null);
  const [err, setErr] = useState('');
  const form = useMemo(() => ({ mapping, states }), [mapping, states]);
  const snap = useFormSnapshot('import-status', form, { enabled: Boolean(cols) });

  const reset = () => { setPreview(null); setDone(null); setErr(''); };
  const open = cols?.states.filter((s) => !states[s.key]).length || 0;

  const askColumns = (f: File, sheet?: string, statusColumn?: number) => {
    const fd = new FormData();
    fd.append('file', f);
    fd.append('affiliation', affiliation);
    if (sheet) fd.append('sheet', sheet);
    if (statusColumn !== undefined) fd.append('statusColumn', String(statusColumn));
    return api<Columns>('/api/io/import/status/columns', { method: 'POST', body: fd });
  };

  /** Legge colonne e stati; con `sheet` si cambia foglio nello stesso file e, se non si legge, resta quello di prima. */
  const readColumns = async (f: File, sheet?: string) => {
    reset(); setBusy(true);
    try {
      const r = await askColumns(f, sheet);
      const proposed = Object.fromEntries(r.states.map((s) => [s.key, s.status]));
      setCols(r); setUnread(null); setMapping(r.mapping); setStates(proposed);
      snap.markSaved({ mapping: r.mapping, states: proposed });
    } catch (e) {
      setErr((e as Error).message);
      const d = e instanceof ApiError ? e.data : {};
      if (Array.isArray(d.sheets)) setUnread({ sheet: String(d.sheet), sheets: d.sheets.map(String) });
    } finally { setBusy(false); }
  };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    setCols(null); setUnread(null); setFile(f);
    await readColumns(f);
  };

  /** Con un'altra colonna dello stato cambiano gli stati da abbinare. */
  const pickColumn = async (key: string, value: string) => {
    if (!file || !cols) return;
    reset();
    const next = { ...mapping };
    if (value === '') delete next[key]; else next[key] = Number(value);
    if (key !== 'status') { setMapping(next); return; }
    setBusy(true);
    try {
      const r = value === '' ? { states: [], tooManyStates: false } : await askColumns(file, cols.sheets.length > 1 ? cols.sheet : undefined, Number(value));
      setCols({ ...cols, states: r.states, tooManyStates: r.tooManyStates });
      setStates(Object.fromEntries(r.states.map((s) => [s.key, s.status])));
      setMapping(next);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const send = (dryRun: boolean) => {
    const fd = new FormData();
    fd.append('file', file!);
    if (cols && cols.sheets.length > 1) fd.append('sheet', cols.sheet);
    fd.append('affiliation', affiliation);
    fd.append('mapping', JSON.stringify(mapping));
    fd.append('states', JSON.stringify(states));
    fd.append('dryRun', String(dryRun));
    const options = { method: 'POST', body: fd };
    return dryRun ? api<Summary>('/api/io/import/status', options) : jobs.run<Summary>('/api/io/import/status', options);
  };

  const simulate = async () => {
    reset(); setBusy(true);
    try { setPreview(await send(true)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const runImport = async () => {
    if (!preview) return;
    const ok = await confirm({
      title: tr('Aggiornare le pratiche?'),
      message: tr('{{v}} da aggiornare, con {{statusChanges}} cambi di stato; {{skipped}} righe non applicate.\nColonne e stati scelti si ricordano per i file con la stessa provenienza, per tutti gli utenti.', { v: countContracts(preview.updated), statusChanges: preview.statusChanges, skipped: preview.skipped }),
      confirmLabel: tr('Aggiorna')
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try { setDone(await send(false)); setPreview(null); snap.markSaved(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const sheetSelect = (c: Pick<Columns, 'sheet' | 'sheets'>, hint: string) => file && c.sheets.length > 1 && (
    <Field label={tr('Foglio da leggere')} hint={hint} className="max-w-sm">
      <Select value={c.sheet} disabled={busy} onChange={(e) => void readColumns(file, e.target.value)}>
        {c.sheets.map((s) => <option key={s} value={s}>{s}</option>)}
      </Select>
    </Field>
  );

  const groups = useMemo(() => {
    const g = new Map<string, Column[]>();
    for (const f of cols?.fields || []) g.set(f.group, [...(g.get(f.group) || []), f]);
    return [...g.entries()];
  }, [cols]);

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">{tr('Un elenco in Excel o CSV: aggiorna solo le pratiche già presenti, non ne crea di nuove.')}</p>
      <label className={buttonClass('primary', 'md', busy ? 'opacity-50' : '')}>
        <Upload className="w-4 h-4" aria-hidden="true" />
        <span className="wrap-anywhere">{busy && !cols ? tr('Lettura file…') : file ? tr('File: {{name}}', { name: file.name }) : tr('Seleziona file (.xlsx o .csv)')}</span>
        <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" disabled={busy} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {err && <Notice tone="error">{err}</Notice>}
      {!cols && unread && sheetSelect(unread, tr('Il foglio «{{sheet}}» non si può leggere: sceglierne un altro.', { sheet: unread.sheet }))}
      {cols && (
        <div className="space-y-4 text-xs">
          <div className="text-slate-600">{tr('Foglio «{{sheet}}» · {{rows}} righe di dati · {{n}} colonne', { sheet: cols.sheet, rows: cols.rows, n: cols.headers.length })}</div>
          {sheetSelect(cols, tr('Cambiando foglio le colonne si abbinano di nuovo.'))}
          {groups.map(([group, fields]) => (
            <fieldset key={group} className="border border-line rounded-md p-3 min-w-0">
              <legend className="px-1 font-semibold text-slate-700">{tr(group)}</legend>
              <p className="mb-2 text-muted">{group === 'Da aggiornare' ? tr('Una cella vuota o una colonna non abbinata non cancella niente.') : tr('Serve almeno il codice pratica o il POD/PDR; le altre colonne evitano scambi tra pratiche simili.')}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {fields.map((f) => (
                  <Field key={f.key} label={f.label}>
                    <Select value={mapping[f.key] ?? ''} disabled={busy} onChange={(e) => void pickColumn(f.key, e.target.value)} className={mapping[f.key] !== undefined ? 'border-emerald-400 bg-emerald-50' : ''}>
                      <option value="">{tr('— non presente —')}</option>
                      {cols.headers.map((h, i) => <option key={i} value={i}>{h}{cols.sample[0]?.[i] ? tr(' (es. {{v}})', { v: cols.sample[0][i].slice(0, 25) }) : ''}</option>)}
                    </Select>
                  </Field>
                ))}
              </div>
            </fieldset>
          ))}
          {cols.tooManyStates && <Notice tone="warning">{tr('La colonna scelta per lo stato ha troppi valori diversi: controlla che sia quella giusta.')}</Notice>}
          {!cols.tooManyStates && cols.states.length > 0 && (
            <fieldset className="border border-line rounded-md p-3 min-w-0">
              <legend className="px-1 font-semibold text-slate-700">{tr('Stati scritti nel file')}</legend>
              <p className="mb-2 text-muted">{tr('Per ognuno scegli lo stato della pratica. Le pratiche già attive, finite o in bozza non cambiano stato.')}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {cols.states.map((s) => (
                  <Field key={s.key} label={<span className="wrap-anywhere">{tr('«{{text}}» ({{rows}} righe)', { text: s.text, rows: s.rows })}</span>} hint={s.known || states[s.key] !== s.status ? undefined : s.status ? tr('Proposta: controllala') : tr('Stato nuovo: scegli tu')}>
                    <Select value={states[s.key] || ''} disabled={busy} onChange={(e) => { reset(); setStates((p) => ({ ...p, [s.key]: e.target.value })); }} className={states[s.key] ? 'border-emerald-400 bg-emerald-50' : 'border-amber-300 bg-amber-50'}>
                      <option value="">{tr('— scegli —')}</option>
                      {CONTRACT_STATUSES.filter((x) => x !== 'BOZZA').map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
                      <option value="INVARIATO">{tr('Non cambiare lo stato')}</option>
                    </Select>
                  </Field>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void simulate()} disabled={busy || open > 0 || cols.tooManyStates} variant="secondary">{busy ? tr('Elaborazione…') : tr('1. Simula')}</Button>
            <Button onClick={() => void runImport()} disabled={busy || !preview} variant="primary">{tr('2. Aggiorna le pratiche')}</Button>
            {open > 0 && <span className="text-amber-800">{tr('Stati ancora da scegliere: {{n}}', { n: open })}</span>}
          </div>
          {preview && <SummaryBox summary={preview} final={false} />}
          {done && <SummaryBox summary={done} final />}
        </div>
      )}
    </div>
  );
}
