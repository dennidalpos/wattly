import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, MapPin, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../api/client';
import { RuleChecklistPanel, type RuleReport } from '../components/suppliers/RuleChecklistPanel';
import { ComuneAutocomplete } from '../components/address/ComuneAutocomplete';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, Field, Input, LoadError, PageSkeleton, Select } from '../components/ui';
import { fmtDate } from '../lib/format';
import { tr } from '../i18n';

interface SupplierOpt { id: number; slug: string; name: string; territorialSources: Array<{ file: string; date: string }>; stats: { total: number } }

/** Verifica prima della firma: un cliente (o un comune) rispetta le regole di un fornitore? Le regole si leggono in Fornitori e regole. */
export function FeasibilityPage() {
  const [searchParams] = useSearchParams();
  const [suppliers, setSuppliers] = useState<SupplierOpt[] | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkError, setCheckError] = useState('');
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

  const load = () => {
    setError('');
    Promise.all([
      api<{ suppliers: SupplierOpt[] }>('/api/suppliers'),
      api<{ clients: Array<{ id: number; displayName: string; clientType: string }> }>('/api/clients')
    ]).then(([s, c]) => {
      const list = [...s.suppliers].sort((a, b) => a.name.localeCompare(b.name, 'it'));
      setSuppliers(list);
      setClients(c.clients);
      const asked = searchParams.get('supplier');
      setSupplierId(String((list.find((x) => x.slug === asked) || [...list].sort((a, b) => b.stats.total - a.stats.total)[0])?.id || ''));
      const client = searchParams.get('clientId');
      if (c.clients.some((x) => String(x.id) === client)) setSimClientId(client!);
    }).catch((e) => setError((e as Error).message));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps -- solo all'apertura: l'indirizzo dà la scelta iniziale
  const selected = suppliers?.find((s) => String(s.id) === supplierId) || null;

  const attempt = async (run: () => Promise<void>) => {
    setBusy(true); setCheckError('');
    try { await run(); } catch (e) { setCheckError((e as Error).message); } finally { setBusy(false); }
  };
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

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!suppliers) return <PageSkeleton />;
  if (suppliers.length === 0) {
    return <div className={cardClass}><EmptyState title={tr('Nessun fornitore in catalogo')} description={tr('I fornitori si aggiungono da un\'agenzia o da un mandato diretto.')} action={<Link to="/mandati/agenzie" className={buttonClass('primary')}>{tr('Vai alle agenzie')}</Link>} /></div>;
  }
  return (
    <div className="space-y-4">
      <div className={`${cardClass} p-4 flex flex-wrap items-end gap-3`}>
        <Field label={tr('Fornitore')} className="w-72 max-w-full">
          <Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setSimReport(null); setTerrResult(null); setCheckError(''); }}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Link to="/offerte/regole" className="text-xs font-semibold text-brand hover:underline pb-2">{tr('Leggi le regole dei fornitori')}</Link>
      </div>
      {checkError && <div role="alert" className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">{checkError}</div>}
      {selected && (
        <>
          <section className={cardClass}>
            <CardHeader icon={<ShieldCheck className="w-4 h-4 text-brand" aria-hidden="true" />} title={tr('Su un cliente')} />
            <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                  <Select aria-label={tr('Cliente')} value={simClientId} onChange={(e) => { setSimClientId(e.target.value); setSimReport(null); }} className="w-auto md:col-span-2">
                    <option value="">{tr('Scegli il cliente…')}</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
                  </Select>
                  <Select aria-label={tr('Operazione')} value={simOp} onChange={(e) => { setSimOp(e.target.value); setSimReport(null); }} className="w-auto">
                    <option value="SWITCH">{tr('Switch')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima attivazione')}</option>
                  </Select>
                  <div className="flex gap-2">
                    <Select aria-label={tr('Fornitura')} value={simCommodity} onChange={(e) => { setSimCommodity(e.target.value); setSimReport(null); }} className="flex-1 min-w-0">
                      <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL')}</option>
                    </Select>
                    <Button onClick={() => void attempt(runSimulator)} disabled={busy || !simClientId} variant="primary">{tr('Verifica')}</Button>
                  </div>
                </div>
                <RuleChecklistPanel report={simReport} supplierName={selected.name} />
            </div>
          </section>
          {selected.territorialSources.length > 0 && (
            <section className={cardClass}>
              <CardHeader icon={<MapPin className="w-4 h-4 text-brand" aria-hidden="true" />} title={tr('Su un comune o REMI')} />
              <div className="p-4 space-y-3 text-xs">
                <p className="text-muted">{tr('Fonte:')} {selected.territorialSources.map((t) => tr('{{file}} del {{date}}', { file: t.file, date: fmtDate(t.date) })).join(' · ')}</p>
                <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5 items-end">
                  <Field className="md:col-span-2" label={tr('Comune di fornitura')}>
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
                    <Select aria-label={tr('Fornitura')} value={terrCommodity} onChange={(e) => setTerrCommodity(e.target.value as 'LUCE' | 'GAS' | 'DUAL')} className="flex-1 min-w-0">
                      <option value="LUCE">{tr('LUCE')}</option>
                      <option value="GAS">{tr('GAS')}</option>
                      <option value="DUAL">{tr('DUAL')}</option>
                    </Select>
                    <Button onClick={() => void attempt(runTerritorialCheck)} disabled={busy} variant="primary" size="sm">
                      {tr('Controlla')}
                    </Button>
                  </div>
                </div>
                {terrResult && (
                  <div className={`p-3 rounded-md border space-y-1 ${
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
                      <div key={`b-${i}`} className="font-medium flex items-start gap-1.5">
                        <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                        <div><div>{b.title}</div><div className="text-xs font-normal">{b.detail}</div></div>
                      </div>
                    ))}
                    {terrResult.warnings.map((w, i) => (
                      <div key={`w-${i}`} className="font-medium flex items-start gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                        <div><div>{w.title}</div><div className="text-xs font-normal">{w.detail}</div></div>
                      </div>
                    ))}
                    {terrResult.info.map((inf, i) => (
                      <div key={`i-${i}`} className="font-medium flex items-start gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                        <div><div>{inf.title}</div><div className="text-xs font-normal">{inf.detail}</div></div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
