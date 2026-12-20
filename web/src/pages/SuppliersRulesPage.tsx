import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, CheckCircle2, XCircle, PhoneCall, AlertCircle, MapPin, BookOpen, Search } from 'lucide-react';
import { api, can } from '../api/client';
import { RuleChecklistPanel, type RuleReport } from '../components/RuleChecklistPanel';
import { operationLabel } from '../components/StatusBadge';
import { ComuneAutocomplete } from '../components/ComuneAutocomplete';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../components/ConfirmDialog';
import { locale, tr } from '../i18n';

interface SupplierRow {
  id: number;
  slug: string;
  name: string;
  category: string;
  priorityRank: number;
  isActiveMandate: boolean;
  notes: string | null;
  rules: Record<string, any>;
  stats: { total: number; koCount: number; okCount: number };
  cte?: { expired: number; expiring: number; total: number };
}

export function SuppliersRulesPage() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [mergeTarget, setMergeTarget] = useState('');
  const [mergeMsg, setMergeMsg] = useState('');
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [selected, setSelected] = useState<SupplierRow | null>(null);
  const [supSearch, setSupSearch] = useState('');
  const [supCat, setSupCat] = useState('');
  const [supSort, setSupSort] = useState<'priority' | 'name' | 'total' | 'ko'>('priority');

  const [clients, setClients] = useState<Array<{ id: number; displayName: string; clientType: string }>>([]);
  const [simClientId, setSimClientId] = useState('');
  const [simOp, setSimOp] = useState('SWITCH');
  const [simCommodity, setSimCommodity] = useState('LUCE');
  const [simReport, setSimReport] = useState<RuleReport | null>(null);

  // Territorial / REMI check
  const [terrStats, setTerrStats] = useState<{ counts: Record<string, number>; total: number; lastUpdatedAt: string | null } | null>(null);
  const [terrComune, setTerrComune] = useState('');
  const [terrProv, setTerrProv] = useState('');
  const [terrCap, setTerrCap] = useState('');
  const [terrRemi, setTerrRemi] = useState('');
  const [terrCommodity, setTerrCommodity] = useState<'LUCE' | 'GAS' | 'DUAL'>('LUCE');
  const [terrResult, setTerrResult] = useState<{
    status: 'OK' | 'WARNING' | 'BLOCKED' | 'NOT_APPLICABLE';
    blockers: Array<{ title: string; detail: string }>;
    warnings: Array<{ title: string; detail: string }>;
    info: Array<{ title: string; detail: string }>;
  } | null>(null);

  const mergeSupplier = async () => {
    if (!selected || !mergeTarget) return;
    const target = suppliers.find((s) => String(s.id) === mergeTarget);
    if (!target) return;
    const ok = await confirm({
      title: tr('Unire "{{name}}" in "{{name2}}"?', { name: selected.name, name2: target.name }),
      message: tr('Le {{total}} pratiche, i mandati, le agenzie, le regole territoriali e la modulistica di "{{name}}" passano a "{{name2}}". Poi "{{name}}" viene eliminato. L\'operazione non si può annullare (se non da una copia di sicurezza).', { total: selected.stats.total, name: selected.name, name2: target.name }),
      confirmLabel: tr('Unisci'),
      danger: true
    });
    if (!ok) return;
    try {
      const r = await api<{ counts: Record<string, number> }>(`/api/suppliers/${selected.id}/merge-into/${target.id}`, { method: 'POST' });
      const sRes = await api<{ suppliers: SupplierRow[] }>('/api/suppliers');
      setSuppliers(sRes.suppliers);
      setSelected(sRes.suppliers.find((s) => s.id === target.id) || sRes.suppliers[0] || null);
      setMergeTarget('');
      setMergeMsg(tr('Unione completata: {{pratiche}} pratiche e {{mandati}} mandati spostati.', { pratiche: r.counts.pratiche, mandati: r.counts.mandati }));
    } catch (e) {
      setMergeMsg((e as Error).message);
    }
  };

  useEffect(() => {
    Promise.all([
      api<{ suppliers: SupplierRow[] }>('/api/suppliers'),
      api<{ clients: Array<{ id: number; displayName: string; clientType: string }> }>('/api/clients'),
      api<{ counts: Record<string, number>; total: number; lastUpdatedAt: string | null }>('/api/suppliers/territorial-stats')
    ]).then(([sRes, cRes, tRes]) => {
      setSuppliers(sRes.suppliers);
      setSelected(sRes.suppliers[0] || null);
      setClients(cRes.clients);
      if (cRes.clients[0]) setSimClientId(String(cRes.clients[0].id));
      setTerrStats(tRes);
    });
  }, []);

  const filteredSuppliers = useMemo(() => {
    const list = suppliers.filter((s) => {
      if (supCat && s.category !== supCat) return false;
      if (supSearch.trim() && !s.name.toLowerCase().includes(supSearch.trim().toLowerCase())) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (supSort === 'name') return a.name.localeCompare(b.name, 'it');
      if (supSort === 'total') return b.stats.total - a.stats.total;
      if (supSort === 'ko') return b.stats.koCount - a.stats.koCount;
      return a.priorityRank - b.priorityRank;
    });
  }, [suppliers, supCat, supSearch, supSort]);

  const runTerritorialCheck = async () => {
    if (!selected) return;
    const qs = new URLSearchParams({
      supplierSlug: selected.slug,
      commodity: terrCommodity,
      comune: terrComune,
      provincia: terrProv,
      cap: terrCap,
      remiCode: terrRemi
    });
    const res = await api<typeof terrResult>(`/api/suppliers/territorial-check?${qs.toString()}`);
    setTerrResult(res);
  };

  const runSimulator = async () => {
    if (!selected || !simClientId) return;
    const res = await api<{ report: RuleReport }>('/api/contracts/validate-rules', {
      method: 'POST',
      body: JSON.stringify({
        clientId: Number(simClientId),
        supplierId: selected.id,
        operationType: simOp,
        commodity: simCommodity
      })
    });
    setSimReport(res.report);
  };

  const r = selected?.rules || {};

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs text-slate-500">{tr('Requisiti dei mandanti per caricare le pratiche senza KO')}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden h-fit">
          <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              <input
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
                placeholder={tr('Filtra fornitore...')}
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={supCat} onChange={(e) => setSupCat(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 bg-white">
                <option value="">{tr('Tutti i mandati')}</option>
                <option value="MANDATE_ACTIVE">{tr('Mandato Prioritario')}</option>
                <option value="MANDATE_AVAILABLE">{tr('Mandato Portale')}</option>
                <option value="HISTORIC_OUTGOING">{tr('Storico Uscente')}</option>
              </select>
              <select value={supSort} onChange={(e) => setSupSort(e.target.value as typeof supSort)} className="border border-slate-300 rounded-lg px-2 py-1.5 bg-white">
                <option value="priority">{tr('Ordina: Priorità')}</option>
                <option value="name">{tr('Ordina: Nome A-Z')}</option>
                <option value="total">{tr('Ordina: Pratiche')}</option>
                <option value="ko">{tr('Ordina: Più KO')}</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredSuppliers.map((s) => (
              <button
                key={s.id}
                onClick={() => { setSelected(s); setSimReport(null); setTerrResult(null); }}
                className={`w-full text-left px-4 py-3 flex items-center justify-between hover:bg-slate-50 transition cursor-pointer ${
                  selected?.id === s.id ? 'bg-sky-50 border-l-4 border-sky-800' : ''
                }`}
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">{s.name}</div>
                  <div className="text-xs text-slate-500">
                    {s.category === 'MANDATE_ACTIVE' ? tr('Mandato Attivo Prioritario') : s.category === 'MANDATE_AVAILABLE' ? tr('Mandato disponibile') : tr('Storico Uscente')}
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-slate-800">{tr('{{total}} prat.', { total: s.stats.total })}</div>
                  {s.stats.koCount > 0 && <div className="text-xs text-rose-600 font-semibold">{tr('{{koCount}} KO', { koCount: s.stats.koCount })}</div>}
                  {s.cte && s.cte.expired > 0 && (
                    <div title={tr('CTE scadute in Modulistica')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-xs font-bold">{tr('{{expired}} CTE scadute', { expired: s.cte.expired })}</div>
                  )}
                  {s.cte && s.cte.expiring > 0 && (
                    <div title={tr('CTE in scadenza entro 30 giorni')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-bold">{tr('{{expiring}} in scadenza', { expiring: s.cte.expiring })}</div>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>

        {selected && (
          <div className="lg:col-span-2 space-y-5">
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">{selected.name}</h2>
                  <p className="text-slate-500">{selected.notes}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/offerte/modulistica?supplier=${selected.slug}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-bold hover:bg-sky-100"
                  >
                    <BookOpen className="w-3.5 h-3.5" /> {tr('CTE & Modulistica')}
                  </Link>
                  <span className={`px-2.5 py-1 rounded-full font-bold ${selected.isActiveMandate ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>
                    {selected.isActiveMandate ? tr('Mandato attivo') : tr('Storico')}
                  </span>
                </div>
              </div>

              {can(user, 'suppliers.manage') && (
                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <label className="font-bold text-slate-600">{tr('È un doppione? Unisci in')}
                    <select value={mergeTarget} onChange={(e) => { setMergeTarget(e.target.value); setMergeMsg(''); }} className="ml-2 border border-slate-300 rounded-lg px-2 py-1 font-normal">
                      <option value="">{tr('— scegli il fornitore che resta —')}</option>
                      {suppliers.filter((s) => s.id !== selected.id).sort((a, b) => a.name.localeCompare(b.name, 'it')).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                  <button onClick={() => void mergeSupplier()} disabled={!mergeTarget} className="px-3 py-1 rounded-lg bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-40">{tr('Unisci')}</button>
                  {mergeMsg && <span role="status" className="text-slate-700">{mergeMsg}</span>}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700 uppercase">{tr('Profili & Operazioni Ammesse')}</div>
                  <div>{tr('Profili:')} <span className="font-semibold">{(r.allowedProfiles || []).join(', ')}</span></div>
                  <div>{tr('Operazioni:')} <span className="font-semibold">{(r.allowedOperations || []).map(operationLabel).join(', ')}</span></div>
                  {r.disallowedGasProfiles?.length > 0 && (
                    <div className="text-rose-700 font-semibold flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> {tr('Gas vietato:')} {r.disallowedGasProfiles.join(', ')}</div>
                  )}
                  {r.volturaOnlyLuce && <div className="text-amber-700 font-semibold">{tr('Voltura ammessa SOLO per Luce')}</div>}
                  <div>{tr('Deleghe:')} <span className="font-semibold">{r.allowDelegation || tr('Standard')}</span></div>
                </div>

                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700 uppercase">{tr('Requisiti Pagamento, Età & Territorio')}</div>
                  <div>{tr('RID obbligatorio:')} <span className="font-semibold">{r.requireRidFor?.length ? r.requireRidFor.join(', ') : (r.requireRidAboveKwh ? tr('Sopra {{requireRidAboveKwh}} kWh / {{requireRidAboveSmc}} Smc', { requireRidAboveKwh: r.requireRidAboveKwh, requireRidAboveSmc: r.requireRidAboveSmc }) : tr('Non obbligatorio'))}</span></div>
                  {r.maxAgeYears && <div>{tr('Età max:')} <span className="font-semibold">{r.maxAgeYears} {tr('anni')}</span></div>}
                  {r.minBirthYearResidential && <div>{tr('Anno nascita min (Res):')} <span className="font-semibold">{r.minBirthYearResidential}</span></div>}
                  {r.excludedRegions?.length > 0 && <div className="text-rose-700 font-semibold">{tr('Regioni escluse:')} {r.excludedRegions.join(', ')}</div>}
                  {r.excludedCaps?.length > 0 && <div className="text-rose-700 font-semibold">{tr('CAP esclusi:')} {r.excludedCaps.join(', ')}</div>}
                  {(r.maxBusinessKwh || r.maxBusinessSmc) && (
                    <div>{tr('Soglie Bus:')} <span className="font-semibold">{r.maxBusinessKwh ? tr('<= {{maxBusinessKwh}} kWh', { maxBusinessKwh: r.maxBusinessKwh }) : ''} {r.maxBusinessSmc ? `/ <= ${r.maxBusinessSmc} Smc` : ''}</span></div>
                  )}
                </div>
              </div>

              {(r.confirmationMethod || r.qcSupplierNumbers?.length > 0) && (
                <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 space-y-1">
                  <div className="font-bold text-sky-900 flex items-center gap-1.5"><PhoneCall className="w-4 h-4" /> {tr('Flusso Quality Call & Conferma')}</div>
                  {r.confirmationMethod && <div className="text-sky-900">{r.confirmationMethod}</div>}
                  {r.qcSupplierNumbers?.length > 0 && <div className="font-mono text-sky-800">{tr('Numeri gestore:')} {r.qcSupplierNumbers.join(' · ')}</div>}
                  {r.qcInternalNumbers?.length > 0 && <div className="font-mono text-sky-800">{tr('Numeri QC interna:')} {r.qcInternalNumbers.join(' · ')}</div>}
                </div>
              )}

              {r.borderlineNotes?.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1">
                  <div className="font-bold text-amber-900 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> {tr('Casi Borderline & Note Compilazione')}</div>
                  {r.borderlineNotes.map((n: string, i: number) => (
                    <div key={i} className="text-amber-900 flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                      <span>{tr(n)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live Simulator */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
              <div className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-sky-700" />
                {tr('Simulatore Verifica Regole su Cliente Reale ({{name}})', { name: selected.name })}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <select value={simClientId} onChange={(e) => setSimClientId(e.target.value)} className="md:col-span-2 border border-slate-300 rounded-lg px-2.5 py-2">
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName} ({c.clientType})</option>)}
                </select>
                <select value={simOp} onChange={(e) => setSimOp(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-2">
                  <option value="SWITCH">{tr('Switch')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima Attivazione')}</option>
                </select>
                <div className="flex gap-2">
                  <select value={simCommodity} onChange={(e) => setSimCommodity(e.target.value)} className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2 py-2">
                    <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL')}</option>
                  </select>
                  <button onClick={runSimulator} className="px-3.5 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{tr('Verifica')}</button>
                </div>
              </div>
              <RuleChecklistPanel report={simReport} supplierName={selected.name} />
            </div>

            {/* Territorial / REMI Live Checker */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-sky-700" />
                  {tr('Verifica Vendibilità Territoriale & REMI (fornitori con tabelle caricate)')}
                </div>
                {terrStats && (
                  <span className="text-xs text-slate-500">
                    {tr('Tabelle DB:')} <span className="font-bold text-slate-700">{terrStats.total.toLocaleString(locale)}</span> {tr('zone/REMI')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5 items-end">
                <div className="md:col-span-2">
                  <label className="block font-bold text-slate-600 mb-1">{tr('Comune Fornitura')}</label>
                  <ComuneAutocomplete
                    value={terrComune}
                    onChange={(v) => setTerrComune(v)}
                    onSelect={(c) => { setTerrComune(c.nome); setTerrProv(c.prov); }}
                    placeholder={tr('Es. ABANO TERME, CATTOLICA...')}
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Prov.')}</label>
                  <input maxLength={2} value={terrProv} onChange={(e) => setTerrProv(e.target.value.toUpperCase())} className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 uppercase" />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('CAP')}</label>
                  <input maxLength={5} value={terrCap} onChange={(e) => setTerrCap(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Codice REMI (Gas)')}</label>
                  <input value={terrRemi} onChange={(e) => setTerrRemi(e.target.value.toUpperCase())} placeholder={tr('Es. 14061')} className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono" />
                </div>
                <div className="md:col-span-2 flex gap-1.5">
                  <select value={terrCommodity} onChange={(e) => setTerrCommodity(e.target.value as 'LUCE' | 'GAS' | 'DUAL')} className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2 py-1.5">
                    <option value="LUCE">{tr('LUCE')}</option>
                    <option value="GAS">{tr('GAS')}</option>
                    <option value="DUAL">{tr('DUAL')}</option>
                  </select>
                  <button type="button" onClick={runTerritorialCheck} className="px-3 py-1.5 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">
                    {tr('Controlla')}
                  </button>
                </div>
              </div>

              {terrResult && (
                <div className={`p-3 rounded-lg border space-y-1 ${
                  terrResult.status === 'BLOCKED'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : terrResult.status === 'WARNING'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : terrResult.status === 'OK'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}>
                  {terrResult.status === 'NOT_APPLICABLE' && (
                    <div>{tr('Nessuna restrizione tabellare REMI/Comuni prevista per')} <strong>{selected.name}</strong> ({terrCommodity}).</div>
                  )}
                  {terrResult.blockers.map((b, i) => (
                    <div key={`b-${i}`} className="font-semibold flex items-start gap-1.5">
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                      <div><div>{b.title}</div><div className="text-xs font-normal">{b.detail}</div></div>
                    </div>
                  ))}
                  {terrResult.warnings.map((w, i) => (
                    <div key={`w-${i}`} className="font-semibold flex items-start gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <div><div>{w.title}</div><div className="text-xs font-normal">{w.detail}</div></div>
                    </div>
                  ))}
                  {terrResult.info.map((inf, i) => (
                    <div key={`i-${i}`} className="font-semibold flex items-start gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                      <div><div>{inf.title}</div><div className="text-xs font-normal">{inf.detail}</div></div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
