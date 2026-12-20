import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { api, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from './ConfirmDialog';
import { useFormSnapshot } from './ui';
import { tr } from '../i18n';

interface Field { key: string; label: string; group: string }
interface Columns { sheet: string; headers: string[]; sample: string[][]; rows: number; fields: Field[]; mapping: Record<string, number> }
interface Outcome { row: number; name: string; action: 'nuovo' | 'esistente' | 'saltata'; detail: string }
interface Summary { rows: number; newClients: number; existingClients: number; supplyPoints: number; contracts: number; skipped: number; outcomes: Outcome[] }
interface UserOpt { id: number; fullName: string }
interface MandateOpt { id: number; label: string; status?: string }

/**
 * Import universale (qualsiasi Excel/CSV di clienti): si abbinano le colonne ai campi del gestionale,
 * si guarda la simulazione e poi si importa. I clienti già presenti (stesso CF, P.IVA o POD/PDR) non vengono duplicati.
 */
export function TableImportPanel() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const canAll = can(user, 'clients.all');
  const [file, setFile] = useState<File | null>(null);
  const [cols, setCols] = useState<Columns | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [agentId, setAgentId] = useState<string>(user ? String(user.id) : '');
  const [mandates, setMandates] = useState<MandateOpt[]>([]);
  const [mandateId, setMandateId] = useState('');
  const [mergeExisting, setMergeExisting] = useState(true);
  const [preview, setPreview] = useState<Summary | null>(null);
  const [done, setDone] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // 5S.4: abbinamento delle colonne cambiato a mano e non ancora importato
  const mapSnap = useFormSnapshot('import-table', mapping, { enabled: Boolean(cols) });

  useEffect(() => {
    if (canAll) api<{ users: UserOpt[] }>('/api/users/assignable').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, [canAll]);
  useEffect(() => {
    if (!agentId) return;
    setMandateId('');
    api<{ mandates: MandateOpt[] }>(`/api/mandates?userId=${agentId}`)
      .then((r) => setMandates(r.mandates.filter((m) => m.status !== 'CESSATO')))
      .catch(() => setMandates([]));
  }, [agentId]);

  const reset = () => { setPreview(null); setDone(null); setErr(''); };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    reset(); setCols(null); setFile(f); setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<Columns>('/api/io/import/table/columns', { method: 'POST', body: fd });
      setCols(r);
      setMapping(r.mapping);
      mapSnap.markSaved(r.mapping);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mapping', JSON.stringify(mapping));
    fd.append('agentId', agentId);
    if (mandateId) fd.append('mandateId', mandateId);
    fd.append('mergeExisting', String(mergeExisting));
    fd.append('dryRun', String(dryRun));
    return api<Summary>('/api/io/import/table', { method: 'POST', body: fd });
  };

  const simulate = async () => {
    reset(); setBusy(true);
    try { setPreview((await send(true)) || null); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const runImport = async () => {
    if (!preview) return;
    const ok = await confirm({
      title: tr('Importare i dati?'),
      message: tr('{{newClients}} nuove schede, {{supplyPoints}} utenze e {{contracts}} pratiche{{v}}.\nPrima di importare grandi quantità conviene eseguire una copia di sicurezza.', { newClients: preview.newClients, supplyPoints: preview.supplyPoints, contracts: preview.contracts, v: preview.skipped ? tr('; {{skipped}} righe saltate', { skipped: preview.skipped }) : '' }),
      confirmLabel: tr('Importa')
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try { setDone((await send(false)) || null); setPreview(null); mapSnap.markSaved(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const groups = useMemo(() => {
    const g = new Map<string, Field[]>();
    for (const f of cols?.fields || []) g.set(f.group, [...(g.get(f.group) || []), f]);
    return [...g.entries()];
  }, [cols]);

  const summaryBox = (s: Summary, final: boolean) => (
    <div className={`p-3 rounded-lg border text-xs space-y-2 ${final ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-sky-50 border-sky-200 text-sky-900'}`}>
      <div className="font-bold">
        {tr('{{v}}: {{rows}} righe · {{newClients}} nuove schede · {{existingClients}} schede esistenti aggiornate · {{supplyPoints}} utenze · {{contracts}} pratiche · {{skipped}} saltate', { v: final ? tr('Importazione completata') : tr('Simulazione (nulla è stato salvato)'), rows: s.rows, newClients: s.newClients, existingClients: s.existingClients, supplyPoints: s.supplyPoints, contracts: s.contracts, skipped: s.skipped })}
      </div>
      <details>
        <summary className="cursor-pointer">{tr('Dettaglio per riga')}</summary>
        <ul className="mt-1 max-h-60 overflow-auto font-mono text-xs space-y-0.5">
          {s.outcomes.map((o) => <li key={o.row} className={o.action === 'saltata' ? 'text-rose-700' : ''}>{tr('riga {{row}}: {{name}} — {{action}}{{v}}', { row: o.row, name: o.name, action: tr(o.action), v: o.detail ? ` (${o.detail})` : '' })}</li>)}
        </ul>
      </details>
    </div>
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 md:col-span-2">
      <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
        <FileSpreadsheet className="w-5 h-5 text-sky-700" aria-hidden="true" />
        {tr('Importa clienti e pratiche da qualsiasi Excel o CSV')}
      </h3>
      <p className="text-xs text-slate-600">
        {tr('Va bene l\'export di qualsiasi portale o gestionale, o un foglio preparato a mano: una riga per cliente (o per utenza). Si sceglie quale colonna corrisponde a quale dato, si guarda la simulazione e poi si importa. I clienti già presenti non vengono duplicati.')}
      </p>
      <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold cursor-pointer focus-within:ring-2 focus-within:ring-sky-400">
        <Upload className="w-4 h-4" aria-hidden="true" />
        {busy && !cols ? tr('Lettura file…') : file ? tr('File: {{name}}', { name: file.name }) : tr('Seleziona file (.xlsx o .csv)')}
        <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {err && <div role="alert" className="p-2.5 rounded bg-rose-50 text-rose-800 text-xs font-semibold">{err}</div>}

      {cols && (
        <div className="space-y-4 text-xs">
          <div className="text-slate-600">{tr('Foglio «{{sheet}}» · {{rows}} righe di dati · {{n}} colonne', { sheet: cols.sheet, rows: cols.rows, n: cols.headers.length })}</div>
          {groups.map(([group, fields]) => (
            <fieldset key={group} className="border border-slate-200 rounded-lg p-3">
              <legend className="px-1 font-bold text-slate-700">{tr(group)}{group !== 'Cliente' ? tr(' (facoltativo)') : ''}</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {fields.map((f) => (
                  <label key={f.key} className="block text-slate-600">{f.label}
                    <select
                      value={mapping[f.key] ?? ''}
                      onChange={(e) => { reset(); setMapping((p) => { const n = { ...p }; if (e.target.value === '') delete n[f.key]; else n[f.key] = Number(e.target.value); return n; }); }}
                      className={`mt-0.5 w-full border rounded-lg px-2 py-1.5 ${mapping[f.key] !== undefined ? 'border-emerald-400 bg-emerald-50' : 'border-slate-300'}`}
                    >
                      <option value="">{tr('— non presente —')}</option>
                      {cols.headers.map((h, i) => <option key={i} value={i}>{h}{cols.sample[0]?.[i] ? tr(' (es. {{v}})', { v: cols.sample[0][i].slice(0, 25) }) : ''}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {canAll && (
              <label className="block font-bold text-slate-600">{tr('Portafoglio di')}
                <select value={agentId} onChange={(e) => { reset(); setAgentId(e.target.value); }} className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-normal">
                  {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                </select>
              </label>
            )}
            <label className="block font-bold text-slate-600">{tr('Mandato delle pratiche')}
              <select value={mandateId} onChange={(e) => { reset(); setMandateId(e.target.value); }} className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-normal">
                <option value="">{tr('— nessuno —')}</option>
                {mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 font-bold text-slate-600 md:pt-5">
              <input type="checkbox" checked={mergeExisting} onChange={(e) => { reset(); setMergeExisting(e.target.checked); }} />
              {tr('Clienti già presenti: aggiungere utenze e pratiche alla scheda esistente')}
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={() => void simulate()} disabled={busy} className="px-4 py-2 rounded-lg border border-sky-700 text-sky-800 font-bold cursor-pointer disabled:opacity-50">
              {busy ? tr('Elaborazione…') : tr('1. Simula importazione')}
            </button>
            <button onClick={() => void runImport()} disabled={busy || !preview} className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50">
              {tr('2. Importa')}
            </button>
          </div>
          {preview && summaryBox(preview, false)}
          {done && summaryBox(done, true)}
        </div>
      )}
    </div>
  );
}
