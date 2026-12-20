import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, Eye, RotateCcw, Save, Search } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ui';
import { messageToEnglish } from '@shared/messages-en';
import { lang, tr } from '../i18n';

interface PdaTemplateMeta {
  id: string;
  supplierSlug: string;
  supplierLabel: string;
  label: string;
  segment: 'privati' | 'business';
  commodities: Array<'LUCE' | 'GAS'>;
  mode: 'acroform' | 'overlay';
  notes: string[];
  sourceFileName: string;
  available: boolean;
  version?: { status: 'OK' | 'AGGIORNATA' | 'NUOVA_VERSIONE' | 'NON_PUBBLICATA' | 'NON_VERIFICABILE'; message: string; newerFileName?: string };
}

const VERSION_WARN = new Set(['AGGIORNATA', 'NUOVA_VERSIONE', 'NON_PUBBLICATA']);

interface ClientRow {
  id: number;
  displayName: string;
  clientType: string;
  codiceFiscale?: string | null;
  partitaIva?: string | null;
  podPdrList?: string | null;
}

interface PdaContextResponse {
  client: { id: number; displayName: string; clientType: string };
  supplyPoints: Array<{ id: number; commodity: 'LUCE' | 'GAS'; code: string | null; comune: string | null; fornitoreAttuale: string | null }>;
  contracts: Array<{ id: number; supplierName: string; supplierSlug: string | null; offerName: string | null; commodity: string; status: string; signDate: string | null }>;
}

type PdaValue = string | boolean | null | undefined;
interface FieldLabel { key: string; label: string; group: string; kind?: 'bool' }

const GROUP_ORDER = ['Intestatario', 'Azienda', 'Contatti', 'Indirizzo', 'Pagamento', 'Luce', 'Gas', 'Consensi', 'Agente'];

function readWarnings(res: Response): string[] {
  try {
    const h = res.headers.get('X-Pda-Warnings');
    return h ? (JSON.parse(decodeURIComponent(h)) as string[]).map((w) => (lang === 'en' ? messageToEnglish(w) : w)) : [];
  } catch {
    return [];
  }
}

export function PdaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [templates, setTemplates] = useState<PdaTemplateMeta[]>([]);
  const [clientQuery, setClientQuery] = useState('');
  const [clientHits, setClientHits] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState<number | null>(searchParams.get('clientId') ? Number(searchParams.get('clientId')) : null);
  const [ctx, setCtx] = useState<PdaContextResponse | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [luceSpId, setLuceSpId] = useState<string>('auto');
  const [gasSpId, setGasSpId] = useState<string>('auto');
  const [baseData, setBaseData] = useState<Record<string, PdaValue>>({});
  const [labels, setLabels] = useState<FieldLabel[]>([]);
  const [overrides, setOverrides] = useState<Record<string, PdaValue>>({});
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  /** Errori di caricamento dei dati; gli esiti di anteprima, scarico e salvataggio sono notifiche. */
  const [err, setErr] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    api<{ templates: PdaTemplateMeta[] }>('/api/pda/templates').then((r) => setTemplates(r.templates)).catch((e) => setErr(e.message));
  }, []);

  // Ricerca cliente
  useEffect(() => {
    const q = clientQuery.trim();
    if (q.length < 2) { setClientHits([]); return; }
    const h = setTimeout(() => {
      api<{ clients: ClientRow[] }>(`/api/clients?q=${encodeURIComponent(q)}`)
        .then((r) => setClientHits(r.clients.slice(0, 12)))
        .catch(() => setClientHits([]));
    }, 250);
    return () => clearTimeout(h);
  }, [clientQuery]);

  // Contesto cliente (utenze, contratti)
  useEffect(() => {
    if (!clientId) { setCtx(null); return; }
    setErr('');
    api<PdaContextResponse>(`/api/pda/context/${clientId}`)
      .then((r) => {
        setCtx(r);
        setLuceSpId('auto');
        setGasSpId('auto');
        setOverrides({});
      })
      .catch((e) => { setErr(e.message); setCtx(null); });
  }, [clientId]);

  const segment: 'privati' | 'business' | null = ctx ? (ctx.client.clientType === 'PRIVATE' ? 'privati' : 'business') : null;

  // Preseleziona la PDA in base al segmento e all'ultimo contratto del cliente
  useEffect(() => {
    if (!ctx || !templates.length) return;
    const current = templates.find((t) => t.id === templateId);
    if (current && current.segment === segment) return;
    const lastSupplier = ctx.contracts.find((c) => c.supplierSlug && templates.some((t) => t.supplierSlug === c.supplierSlug && t.segment === segment))?.supplierSlug;
    const pick = templates.find((t) => t.segment === segment && t.supplierSlug === lastSupplier) || templates.find((t) => t.segment === segment);
    if (pick) setTemplateId(pick.id);
  }, [ctx, templates]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dati base dal gestionale
  useEffect(() => {
    if (!clientId || !templateId) { setBaseData({}); return; }
    api<{ data: Record<string, PdaValue>; labels: FieldLabel[] }>('/api/pda/data', {
      method: 'POST',
      body: JSON.stringify({ clientId, templateId, luceSpId, gasSpId })
    })
      .then((r) => { setBaseData(r.data); setLabels(r.labels); })
      .catch((e) => setErr(e.message));
  }, [clientId, templateId, luceSpId, gasSpId]);

  const template = templates.find((t) => t.id === templateId);
  const merged = useMemo(() => ({ ...baseData, ...overrides }), [baseData, overrides]);
  const grouped = useMemo(() => {
    const isBusiness = Boolean(baseData.isBusiness);
    const out: Array<{ group: string; fields: FieldLabel[] }> = [];
    for (const g of GROUP_ORDER) {
      if (g === 'Azienda' && !isBusiness) continue;
      if (g === 'Luce' && template && !template.commodities.includes('LUCE')) continue;
      if (g === 'Gas' && template && !template.commodities.includes('GAS')) continue;
      const fields = labels.filter((l) => l.group === g);
      if (fields.length) out.push({ group: g, fields });
    }
    return out;
  }, [labels, baseData.isBusiness, template]);

  const missingKey = (k: string) => {
    const v = merged[k];
    return typeof v !== 'boolean' && !String(v ?? '').trim();
  };
  const essentialMissing = useMemo(() => {
    if (!template) return [] as string[];
    const keys = baseData.isBusiness ? ['ragioneSociale', 'piva', 'rappNomeCognome', 'email'] : ['nomeCognome', 'cf', 'email', 'cellulare'];
    if (template.commodities.includes('LUCE') && (merged.haLuce || merged.pod)) keys.push('pod');
    if (template.commodities.includes('GAS') && (merged.haGas || merged.pdr)) keys.push('pdr');
    if (merged.pagamentoSdd) keys.push('iban');
    return keys.filter(missingKey).map((k) => labels.find((l) => l.key === k)?.label || k);
  }, [template, merged, labels]); // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (k: string, v: PdaValue) => setOverrides((o) => ({ ...o, [k]: v }));

  const selectClient = (c: ClientRow) => {
    setClientId(c.id);
    setClientQuery('');
    setClientHits([]);
    setSearchParams({ clientId: String(c.id) });
  };

  const fill = async (action: 'preview' | 'download' | 'save') => {
    if (!clientId || !template) return;
    setBusy(true); setWarnings([]);
    try {
      const body = JSON.stringify({ clientId, templateId, luceSpId, gasSpId, overrides, flatten, save: action === 'save' });
      if (action === 'save') {
        const r = await api<{ fileName: string; warnings: string[]; missingFields: string[]; filled: number }>('/api/pda/fill', { method: 'POST', body });
        setWarnings([...r.warnings, ...r.missingFields.map((f) => tr('Campo non trovato: {{f}}', { f }))]);
        toast.success(tr('Salvata nel fascicolo del cliente: {{fileName}} ({{filled}} campi compilati).', { fileName: r.fileName, filled: r.filled }));
        return;
      }
      const res = await fetch('/api/pda/fill', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Wattly-Lang': lang }, body });
      if (!res.ok) {
        let m = tr('Errore {{status}}', { status: res.status });
        try { const d = await res.json(); if (d?.error) m = d.error; } catch { /* ignore */ }
        throw new Error(m);
      }
      setWarnings(readWarnings(res));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (action === 'preview') {
        window.open(url, '_blank', 'noopener');
      } else {
        const disp = res.headers.get('content-disposition') || '';
        const m = disp.match(/filename="?([^";]+)"?/i);
        const a = document.createElement('a');
        a.href = url;
        a.download = m ? m[1] : `PDA_${templateId}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success(action === 'preview' ? tr('Anteprima aperta in una nuova scheda.') : tr('PDA scaricata.'));
    } catch (e) {
      toast.error(tr('PDA non compilata: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const bySupplier = useMemo(() => {
    const m = new Map<string, PdaTemplateMeta[]>();
    templates.forEach((t) => { m.set(t.supplierLabel, [...(m.get(t.supplierLabel) || []), t]); });
    return [...m.entries()];
  }, [templates]);

  const spOptions = (commodity: 'LUCE' | 'GAS') => (ctx?.supplyPoints || []).filter((s) => s.commodity === commodity);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">{tr('Compila in automatico le proposte di contratto originali dei fornitori con i dati del cliente già presenti nel gestionale.')}</p>
        </div>
        <div className="text-xs text-slate-500">{tr('{{n}} PDA disponibili · {{n2}} con campi compilabili', { n: templates.length, n2: templates.filter((t) => t.mode === 'acroform').length })}</div>
      </div>

      {err && <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">{err}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Cliente */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
          <div className="font-extrabold text-slate-800 uppercase tracking-wide text-xs">{tr('1 · Cliente')}</div>
          {ctx ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2">
              <div>
                <div className="font-bold text-slate-900">{ctx.client.displayName}</div>
                <div className="text-xs text-slate-500">{tr('{{v}} · {{n}} utenze', { v: ctx.client.clientType === 'PRIVATE' ? tr('Privato') : ctx.client.clientType === 'CONDOMINIUM' ? tr('Condominio') : tr('Azienda'), n: ctx.supplyPoints.length })}</div>
              </div>
              <Link to={`/clienti/${ctx.client.id}`} className="text-sky-700 font-bold hover:underline">{tr('Scheda')}</Link>
            </div>
          ) : (
            <div className="text-slate-500">{tr('Nessun cliente selezionato.')}</div>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              value={clientQuery}
              onChange={(e) => setClientQuery(e.target.value)}
              placeholder={tr('Cerca per nome, CF, P.IVA, POD/PDR...')}
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300"
            />
            {clientHits.length > 0 && (
              <div className="absolute z-20 mt-1 w-full max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                {clientHits.map((c) => (
                  <button key={c.id} type="button" onClick={() => selectClient(c)} className="block w-full text-left px-3 py-2 hover:bg-sky-50 cursor-pointer">
                    <div className="font-bold text-slate-800">{c.displayName}</div>
                    <div className="text-xs text-slate-500 truncate">{c.codiceFiscale || c.partitaIva || ''} {c.podPdrList ? `· ${c.podPdrList}` : ''}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {ctx && (
            <div className="space-y-2 pt-1">
              <label className="block">
                <span className="font-bold text-slate-600">{tr('Utenza luce')}</span>
                <select value={luceSpId} onChange={(e) => setLuceSpId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5">
                  <option value="auto">{tr('Automatica (prima utenza luce con POD)')}</option>
                  <option value="none">{tr('Nessuna')}</option>
                  {spOptions('LUCE').map((s) => <option key={s.id} value={s.id}>{s.code || tr('POD mancante')} {s.comune ? `· ${s.comune}` : ''}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="font-bold text-slate-600">{tr('Utenza gas')}</span>
                <select value={gasSpId} onChange={(e) => setGasSpId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5">
                  <option value="auto">{tr('Automatica (prima utenza gas con PDR)')}</option>
                  <option value="none">{tr('Nessuna')}</option>
                  {spOptions('GAS').map((s) => <option key={s.id} value={s.id}>{s.code || tr('PDR mancante')} {s.comune ? `· ${s.comune}` : ''}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>

        {/* PDA */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs lg:col-span-2">
          <div className="font-extrabold text-slate-800 uppercase tracking-wide text-xs">{tr('2 · PDA del fornitore')}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {bySupplier.map(([supplier, list]) => (
              <div key={supplier} className="rounded-lg border border-slate-200 p-2">
                <div className="font-bold text-slate-700 mb-1">{supplier}</div>
                <div className="space-y-1">
                  {list.map((t) => {
                    const mismatch = segment && t.segment !== segment;
                    return (
                      <label key={t.id} className={`flex items-start gap-2 rounded px-1.5 py-1 cursor-pointer ${templateId === t.id ? 'bg-sky-50' : 'hover:bg-slate-50'} ${!t.available ? 'opacity-50' : ''}`}>
                        <input type="radio" name="pda" checked={templateId === t.id} disabled={!t.available} onChange={() => setTemplateId(t.id)} className="mt-0.5" />
                        <span>
                          <span className="font-semibold text-slate-800">{t.label.replace(`${t.supplierLabel} – `, '').replace(/^.* – /, '')}</span>
                          <span className="ml-1.5 text-xs text-slate-500">{t.segment === 'privati' ? tr('Privati') : tr('Business')} · {t.commodities.join('+')}</span>
                          {mismatch && <span className="ml-1.5 text-xs font-bold text-amber-700">{tr('segmento diverso')}</span>}
                          {!t.available && <span className="ml-1.5 text-xs font-bold text-rose-700">{tr('PDF assente')}</span>}
                          {t.available && t.version && VERSION_WARN.has(t.version.status) && (
                            <span className="ml-1.5 text-xs font-bold text-amber-700" title={t.version.message}>
                              {t.version.status === 'NON_PUBBLICATA' ? tr('non più pubblicata') : tr('nuova versione')}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {template && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-1">
              <div className="text-xs text-slate-600">
                <span className="font-bold">{template.mode === 'acroform' ? tr('PDF con campi compilabili') : tr('PDF stampato: testo in sovrimpressione')}</span> {tr('· file originale «{{sourceFileName}}»', { sourceFileName: template.sourceFileName })}
              </div>
              {template.version && VERSION_WARN.has(template.version.status) && (
                <div className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{template.version.message}</span>
                </div>
              )}
              {template.notes.map((n) => <div key={n} className="text-xs text-slate-500">• {n}</div>)}
            </div>
          )}
        </div>
      </div>

      {/* Dati */}
      {ctx && template && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-extrabold text-slate-800 uppercase tracking-wide text-xs">{tr('3 · Dati da riportare')}</div>
            <div className="flex items-center gap-3">
              {Object.keys(overrides).length > 0 && (
                <button type="button" onClick={() => setOverrides({})} className="inline-flex items-center gap-1 text-slate-600 font-bold hover:text-slate-900 cursor-pointer">
                  <RotateCcw className="w-3.5 h-3.5" /> {tr('Ripristina dati del gestionale')}
                </button>
              )}
              <span className="text-xs text-slate-500">{tr('Le modifiche valgono solo per questa PDA: la scheda cliente non cambia.')}</span>
            </div>
          </div>

          {essentialMissing.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span><b>{tr('Dati importanti mancanti:')}</b> {tr('{{v}}. Puoi completarli qui sotto o nella scheda cliente.', { v: essentialMissing.join(', ') })}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {grouped.map(({ group, fields }) => (
              <div key={group} className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="font-bold text-slate-700">{tr(group)}</div>
                {fields.map((f) => {
                  const v = merged[f.key];
                  const changed = f.key in overrides;
                  if (f.kind === 'bool' || typeof baseData[f.key] === 'boolean') {
                    return (
                      <label key={f.key} className="flex items-center gap-2">
                        <input type="checkbox" checked={Boolean(v)} onChange={(e) => setField(f.key, e.target.checked)} />
                        <span className={changed ? 'font-bold text-sky-800' : 'text-slate-700'}>{f.label}</span>
                      </label>
                    );
                  }
                  return (
                    <label key={f.key} className="block">
                      <span className={`text-xs ${changed ? 'font-bold text-sky-800' : 'text-slate-500'}`}>{f.label}{changed ? tr(' · modificato') : ''}</span>
                      <input
                        value={String(v ?? '')}
                        onChange={(e) => setField(f.key, e.target.value)}
                        className={`mt-0.5 w-full rounded border px-2 py-1 ${!String(v ?? '').trim() ? 'border-amber-300 bg-amber-50/40' : 'border-slate-300'}`}
                      />
                    </label>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <label className="flex items-center gap-2 text-slate-600">
              <input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} disabled={template.mode !== 'acroform'} />
              {tr('Blocca i campi (PDF non più modificabile){{v}}', { v: template.mode !== 'acroform' ? tr(' – non necessario per questa PDA') : '' })}
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => fill('preview')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 cursor-pointer disabled:opacity-50">
                <Eye className="w-4 h-4" /> {tr('Anteprima')}
              </button>
              <button type="button" disabled={busy} onClick={() => fill('download')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 cursor-pointer disabled:opacity-50">
                <Download className="w-4 h-4" /> {tr('Scarica PDF')}
              </button>
              <button type="button" disabled={busy} onClick={() => fill('save')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold cursor-pointer disabled:opacity-50">
                <Save className="w-4 h-4" /> {tr('Salva nel fascicolo cliente')}
              </button>
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 space-y-0.5">
              {warnings.map((w) => <div key={w}>• {w}</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
