import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, CheckCircle2, XCircle, AlertCircle, BookOpen } from 'lucide-react';
import { api } from '../api/client';
import { RuleChecklistPanel, type RuleReport } from '../components/RuleChecklistPanel';
import { RuleSources, type RuleSourcesInfo } from '../components/RuleSources';
import { ComuneAutocomplete } from '../components/ComuneAutocomplete';
import { fmtDate } from '../lib/format';
import { describeRules } from '../lib/supplier-rules';
import { tr } from '../i18n';
import { Button, Field, Input, SearchInput, Select, CardHeader, cardClass, buttonClass, ScrollBox, TabBar, subTabClass } from '../components/ui';

type MandateStatus = 'ATTIVO' | 'NON_INIZIATO' | 'SOSPESO' | 'SCADUTO' | 'CESSATO';
interface SupplierMandate { status: MandateStatus; agencyName: string | null; userName: string | null; startDate: string | null; endDate: string | null }

interface SupplierRow {
  id: number;
  slug: string;
  name: string;
  /** Dal mandato registrato in Mandati e agenzie; null se non c'è. */
  mandate: SupplierMandate | null;
  sources: RuleSourcesInfo;
  territorialSources: Array<{ file: string; date: string }>;
  notes: string | null;
  rules: Record<string, any>;
  stats: { total: number; koCount: number; okCount: number };
  cte?: { expired: number; expiring: number; total: number };
}

const MANDATE_LABELS: Record<MandateStatus, string> = {
  ATTIVO: tr('Mandato attivo'),
  NON_INIZIATO: tr('Mandato non ancora iniziato'),
  SOSPESO: tr('Mandato sospeso'),
  SCADUTO: tr('Mandato scaduto'),
  CESSATO: tr('Mandato cessato')
};
const mandateLabel = (m: SupplierMandate | null) => (m ? MANDATE_LABELS[m.status] : tr('Nessun mandato'));
const mandateTone = (m: SupplierMandate | null) => (m?.status === 'ATTIVO' ? 'bg-emerald-100 text-emerald-800' : m && m.status !== 'CESSATO' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700');

/** Con chi e in quali date vale il mandato. */
function mandateDetail(m: SupplierMandate): string {
  return [
    m.agencyName ? tr('Tramite {{name}}', { name: m.agencyName }) : tr('Diretto con il fornitore'),
    m.userName,
    m.startDate && tr('dal {{date}}', { date: fmtDate(m.startDate) }),
    m.endDate ? tr('fino al {{date}}', { date: fmtDate(m.endDate) }) : tr('senza scadenza indicata')
  ].filter(Boolean).join(' · ');
}

export function SuppliersRulesPage() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [selected, setSelected] = useState<SupplierRow | null>(null);
  const [supSearch, setSupSearch] = useState('');
  const [supMandate, setSupMandate] = useState('');
  const [supSort, setSupSort] = useState<'name' | 'total' | 'ko'>('total');
  const [checkTab, setCheckTab] = useState<'client' | 'territory'>('client');

  const [clients, setClients] = useState<Array<{ id: number; displayName: string; clientType: string }>>([]);
  const [simClientId, setSimClientId] = useState('');
  const [simOp, setSimOp] = useState('SWITCH');
  const [simCommodity, setSimCommodity] = useState('LUCE');
  const [simReport, setSimReport] = useState<RuleReport | null>(null);

  // Verifica di comuni e REMI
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

  useEffect(() => {
    Promise.all([
      api<{ suppliers: SupplierRow[] }>('/api/suppliers'),
      api<{ clients: Array<{ id: number; displayName: string; clientType: string }> }>('/api/clients')
    ]).then(([sRes, cRes]) => {
      setSuppliers(sRes.suppliers);
      // Apre il primo dell'elenco come ordinato in pagina: quello con più pratiche
      setSelected([...sRes.suppliers].sort((a, b) => b.stats.total - a.stats.total)[0] || null);
      setClients(cRes.clients);
      if (cRes.clients[0]) setSimClientId(String(cRes.clients[0].id));
    });
  }, []);

  const filteredSuppliers = useMemo(() => {
    const list = suppliers.filter((s) => {
      if (supMandate && (s.mandate?.status === 'ATTIVO') !== (supMandate === 'active')) return false;
      if (supSearch.trim() && !s.name.toLowerCase().includes(supSearch.trim().toLowerCase())) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (supSort === 'name') return a.name.localeCompare(b.name, 'it');
      if (supSort === 'ko') return b.stats.koCount - a.stats.koCount;
      return b.stats.total - a.stats.total;
    });
  }, [suppliers, supMandate, supSearch, supSort]);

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
  const hasTerritory = Boolean(selected?.territorialSources.length);
  const tab = hasTerritory ? checkTab : 'client';

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={`${cardClass} overflow-hidden h-fit`}>
          <div className="p-3 border-b border-line bg-head space-y-2 text-xs">
            <SearchInput label={tr('Filtra fornitore...')}
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
                placeholder={tr('Filtra fornitore...')}
              />
            <div className="grid grid-cols-2 gap-2">
              <Select aria-label={tr('Mandato')} value={supMandate} onChange={(e) => setSupMandate(e.target.value)} className="w-auto">
                <option value="">{tr('Tutti i fornitori')}</option>
                <option value="active">{tr('Con mandato attivo')}</option>
                <option value="none">{tr('Senza mandato attivo')}</option>
              </Select>
              <Select aria-label={tr('Ordina per')} value={supSort} onChange={(e) => setSupSort(e.target.value as typeof supSort)} className="w-auto">
                <option value="total">{tr('Ordina: Pratiche')}</option>
                <option value="name">{tr('Ordina: Nome A-Z')}</option>
                <option value="ko">{tr('Ordina: Più KO')}</option>
              </Select>
            </div>
          </div>

          <ScrollBox height="screen" className="divide-y divide-slate-200">
            {filteredSuppliers.map((s) => (
              <button
                key={s.id}
                onClick={() => { setSelected(s); setSimReport(null); setTerrResult(null); }}
                className={`w-full text-left px-4 py-3 flex items-center justify-between hover:bg-slate-50 transition cursor-pointer ${
                  selected?.id === s.id ? 'bg-sky-50 border-l-4 border-brand' : ''
                }`}
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">{s.name}</div>
                  <div className="text-xs text-muted">{mandateLabel(s.mandate)}</div>
                  {s.sources.newer && <div className="text-xs font-semibold text-amber-800">{tr('Regole da ricontrollare')}</div>}
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-slate-800">{tr('{{total}} prat.', { total: s.stats.total })}</div>
                  {s.stats.koCount > 0 && <div className="text-xs text-rose-700 font-semibold">{tr('{{koCount}} KO', { koCount: s.stats.koCount })}</div>}
                  {s.cte && s.cte.expired > 0 && (
                    <div title={tr('CTE scadute in Modulistica')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-xs font-bold">{tr('{{expired}} CTE scadute', { expired: s.cte.expired })}</div>
                  )}
                  {s.cte && s.cte.expiring > 0 && (
                    <div title={tr('CTE in scadenza entro 30 giorni')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-bold">{tr('{{expiring}} in scadenza', { expiring: s.cte.expiring })}</div>
                  )}
                </div>
              </button>
            ))}
          </ScrollBox>
        </div>

        {selected && (
          <div className="lg:col-span-2 space-y-5">
            <div className={cardClass}>
              <CardHeader
                title={selected.name}
                actions={
                  <>
                    <Link to={`/offerte/modulistica?supplier=${selected.slug}`} className={buttonClass('outline', 'xs')}>
                      <BookOpen className="w-3.5 h-3.5" /> {tr('CTE & Modulistica')}
                    </Link>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${mandateTone(selected.mandate)}`}>{mandateLabel(selected.mandate)}</span>
                  </>
                }
              />
              <div className="p-4 space-y-4 text-xs">
                <div className="space-y-2 pb-3 border-b border-line">
                  <RuleSources sources={selected.sources} />
                  <p className="text-slate-700">
                    {selected.mandate ? mandateDetail(selected.mandate) : tr('Nessun mandato registrato per questo fornitore.')}{' '}
                    <Link to="/impostazioni/mandati" className="font-bold text-brand underline">{tr('Mandati e agenzie')}</Link>
                  </p>
                </div>
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-4">
                  {describeRules(r).map((sec) => (
                    <section key={sec.title}>
                      <h3 className="font-bold text-slate-900 mb-1">{sec.title}</h3>
                      <dl className="divide-y divide-slate-200">
                        {sec.lines.map((l) => (
                          <div key={l.label} className="grid grid-cols-[9.5rem_1fr] gap-2 py-1">
                            <dt className="text-muted">{l.label}</dt>
                            <dd className={`font-semibold break-words ${l.tone === 'stop' ? 'text-rose-700' : 'text-slate-800'}`}>{l.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  ))}
                  {(r.borderlineNotes?.length > 0 || selected.notes) && (
                    <section>
                      <h3 className="font-bold text-slate-900 mb-1">{tr('Casi particolari e note')}</h3>
                      <ul className="list-disc pl-4 space-y-1 text-slate-800">
                        {(r.borderlineNotes || []).map((n: string) => <li key={n}>{tr(n).replaceAll('->', '→')}</li>)}
                        {selected.notes && <li>{selected.notes}</li>}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            </div>

            <div className={cardClass}>
              <CardHeader icon={<ShieldCheck className="w-4 h-4 text-brand" aria-hidden="true" />} title={tr('Verifica')} />
              {hasTerritory && (
                <TabBar role="tablist" className="px-4 pt-1">
                  <button type="button" role="tab" aria-selected={tab === 'client'} onClick={() => setCheckTab('client')} className={subTabClass(tab === 'client')}>{tr('Su un cliente')}</button>
                  <button type="button" role="tab" aria-selected={tab === 'territory'} onClick={() => setCheckTab('territory')} className={subTabClass(tab === 'territory')}>{tr('Su un comune o REMI')}</button>
                </TabBar>
              )}
              {tab === 'client' && <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                  <Select aria-label={tr('Cliente')} value={simClientId} onChange={(e) => setSimClientId(e.target.value)} className="w-auto md:col-span-2">
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
                  </Select>
                  <Select aria-label={tr('Operazione')} value={simOp} onChange={(e) => setSimOp(e.target.value)} className="w-auto">
                    <option value="SWITCH">{tr('Switch')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima Attivazione')}</option>
                  </Select>
                  <div className="flex gap-2">
                    <Select aria-label={tr('Utenza')} value={simCommodity} onChange={(e) => setSimCommodity(e.target.value)} className="flex-1 min-w-0">
                      <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL')}</option>
                    </Select>
                    <Button onClick={runSimulator} variant="primary">{tr('Verifica')}</Button>
                  </div>
                </div>
                <RuleChecklistPanel report={simReport} supplierName={selected.name} />
              </div>}
              {tab === 'territory' && <div className="p-4 space-y-3 text-xs">
                <p className="text-muted">{tr('Fonte:')} {selected.territorialSources.map((t) => tr('{{file}} del {{date}}', { file: t.file, date: fmtDate(t.date) })).join(' · ')}</p>
                <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5 items-end">
                  <Field className="md:col-span-2" label={tr('Comune Fornitura')}>
                    <ComuneAutocomplete
                      value={terrComune}
                      onChange={(v) => setTerrComune(v)}
                      onSelect={(c) => { setTerrComune(c.nome); setTerrProv(c.prov); }}
                      placeholder={tr('Es. ABANO TERME, CATTOLICA...')}
                    />
                  </Field>
                  <Field label={tr('Prov.')}>
                    <Input maxLength={2} value={terrProv} onChange={(e) => setTerrProv(e.target.value.toUpperCase())} className="uppercase" />
                  </Field>
                  <Field label={tr('CAP')}>
                    <Input maxLength={5} value={terrCap} onChange={(e) => setTerrCap(e.target.value)} className="font-mono" />
                  </Field>
                  <Field label={tr('Codice REMI (Gas)')}>
                    <Input value={terrRemi} onChange={(e) => setTerrRemi(e.target.value.toUpperCase())} placeholder={tr('Es. 14061')} className="font-mono" />
                  </Field>
                  <div className="md:col-span-2 flex gap-1.5">
                    <Select aria-label={tr('Utenza')} value={terrCommodity} onChange={(e) => setTerrCommodity(e.target.value as 'LUCE' | 'GAS' | 'DUAL')} className="flex-1 min-w-0">
                      <option value="LUCE">{tr('LUCE')}</option>
                      <option value="GAS">{tr('GAS')}</option>
                      <option value="DUAL">{tr('DUAL')}</option>
                    </Select>
                    <Button onClick={runTerritorialCheck} variant="primary" size="sm">
                      {tr('Controlla')}
                    </Button>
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
                          : 'bg-head border-line text-slate-700'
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
              </div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
