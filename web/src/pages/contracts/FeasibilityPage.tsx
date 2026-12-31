import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../../api/client';
import { RuleChecklistPanel, type RuleReport } from '../../components/suppliers/RuleChecklistPanel';
import { ComuneAutocomplete } from '../../components/address/ComuneAutocomplete';
import { Notice, Button, buttonClass, CardHeader, cardClass, EmptyState, Field, Input, LoadError, PageSkeleton, Select } from '../../components/ui';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { useFromHere } from '../../context/NavigationTrailContext';
import { affiliationName, hasDifferences, rulesOfText, type RulesOf, type SupplierAffiliation } from '../../lib/affiliations';
import { fmtDate } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';

interface SupplierOpt { id: number; slug: string; name: string; rules: object; territorialSources: Array<{ file: string; date: string }>; affiliations: SupplierAffiliation[]; stats: { total: number } }

/** Pratiche → Verifica regole, prima della firma: un cliente (o un comune) rispetta le regole di un fornitore? Le regole si leggono nella pagina del fornitore. */
export function FeasibilityPage() {
  const [searchParams] = useSearchParams();
  const fromHere = useFromHere();
  const [suppliers, setSuppliers] = useState<SupplierOpt[] | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [affiliation, setAffiliation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [clients, setClients] = useState<Array<{ id: number; displayName: string; clientType: string }>>([]);
  const [simClientId, setSimClientId] = useState('');
  const [simOp, setSimOp] = useState('SWITCH');
  const [simCommodity, setSimCommodity] = useState('LUCE');
  const [simReport, setSimReport] = useState<RuleReport | null>(null);
  const [simRulesOf, setSimRulesOf] = useState<RulesOf | null>(null);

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
    rulesOf: RulesOf | null;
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
  // Con più affiliazioni si sceglie solo se cambia qualcosa
  const affiliations = selected?.affiliations || [];
  const canChoose = affiliations.length > 1 && affiliations.some((a) => hasDifferences(a, selected!.rules));
  // Fonte delle zone usate dal server: quelle dell'esito o, prima, dell'affiliazione scelta o dell'unica con cui vende l'utente
  const own = affiliations.filter((a) => a.own);
  const zonesKey = terrResult ? terrResult.rulesOf?.key : affiliation || (own.length === 1 ? own[0].key : null);
  const zoneSources = (affiliations.find((a) => a.key === zonesKey) || selected)?.territorialSources || [];
  const start = useLatest();
  /** Scelta cambiata: gli esiti di prima, anche in arrivo, non valgono più. */
  const drop = () => { start(); setBusy(false); setCheckError(''); };
  const reset = () => { drop(); setSimReport(null); setTerrResult(null); };

  useEffect(() => { start(); setBusy(false); setTerrResult(null); }, [start, terrComune, terrProv, terrCap, terrRemi, terrCommodity]);

  /** Esegue una verifica; `run` restituisce come mostrarne l'esito, che si scarta se intanto la scelta è cambiata. */
  const attempt = async (run: () => Promise<() => void>) => {
    const isLast = start();
    setBusy(true); setCheckError('');
    try {
      const show = await run();
      if (isLast()) show();
    } catch (e) { if (isLast()) setCheckError((e as Error).message); } finally { if (isLast()) setBusy(false); }
  };
  const runTerritorialCheck = async () => {
    const qs = new URLSearchParams({
      supplierSlug: selected!.slug,
      commodity: terrCommodity,
      comune: terrComune,
      provincia: terrProv,
      cap: terrCap,
      remiCode: terrRemi,
      affiliation
    });
    const res = await api<typeof terrResult>(`/api/suppliers/territorial-check?${qs.toString()}`);
    return () => setTerrResult(res);
  };

  const runSimulator = async () => {
    const res = await api<{ rulesOf: RulesOf; report: RuleReport }>('/api/contracts/validate-rules', {
      method: 'POST',
      body: JSON.stringify({
        clientId: Number(simClientId),
        supplierId: selected!.id,
        affiliation,
        operationType: simOp,
        commodity: simCommodity
      })
    });
    return () => { setSimReport(res.report); setSimRulesOf(res.rulesOf); };
  };

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!suppliers) return <PageSkeleton />;
  if (suppliers.length === 0) {
    return <div className={cardClass}><EmptyState title={tr('Nessun fornitore in catalogo')} description={tr('I fornitori si aggiungono in Fornitori e agenzie → Fornitori.')} action={<Link to="/fornitori" className={buttonClass('primary')}>{tr('Vai ai fornitori')}</Link>} /></div>;
  }
  const queryClientId = searchParams.get('clientId');
  const queryClient = queryClientId ? clients.find((x) => String(x.id) === queryClientId) : null;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        onlyExplicit
        currentLabel={tr('Verifica regole')}
        fallbackBack={queryClient ? { path: `/clienti/${queryClient.id}/pratiche`, label: queryClient.displayName } : null}
      />
      <div className={`${cardClass} p-4 flex flex-wrap items-end gap-3`}>
        <Field label={tr('Fornitore')} className="w-72 max-w-full">
          <Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setAffiliation(''); reset(); }}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        {canChoose && (
          <Field label={tr('Agenzia o fornitori diretti')} className="w-72 max-w-full">
            <Select value={affiliation} onChange={(e) => { setAffiliation(e.target.value); reset(); }}>
              <option value="">{tr('Dai mandati dell\'agente')}</option>
              {affiliations.map((a) => <option key={a.key} value={a.key}>{affiliationName(a)}</option>)}
            </Select>
          </Field>
        )}
        <Link to={selected ? `/fornitori?supplier=${selected.slug}` : '/fornitori'} state={fromHere(tr('Verifica regole'))} className="py-0.75 mb-1.25 text-xs font-semibold text-brand hover:underline">{tr('Leggi le regole del fornitore')}</Link>
      </div>
      {checkError && <Notice tone="error">{checkError}</Notice>}
      {selected && (
        <>
          <section className={cardClass}>
            <CardHeader title={tr('Su un cliente')} />
            <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                  <Select aria-label={tr('Cliente')} value={simClientId} onChange={(e) => { setSimClientId(e.target.value); drop(); setSimReport(null); }} className="w-auto md:col-span-2">
                    <option value="">{tr('Scegli il cliente…')}</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
                  </Select>
                  <Select aria-label={tr('Operazione')} value={simOp} onChange={(e) => { setSimOp(e.target.value); drop(); setSimReport(null); }} className="w-auto">
                    <option value="SWITCH">{tr('Cambio fornitore (switch)')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima attivazione')}</option>
                  </Select>
                  <div className="flex gap-2">
                    <Select aria-label={tr('Fornitura')} value={simCommodity} onChange={(e) => { setSimCommodity(e.target.value); drop(); setSimReport(null); }} className="flex-1 min-w-0">
                      <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL')}</option>
                    </Select>
                    <Button onClick={() => void attempt(runSimulator)} disabled={busy || !simClientId} variant="primary">{tr('Verifica')}</Button>
                  </div>
                </div>
                <RuleChecklistPanel report={simReport} supplierName={selected.name} rulesOf={simRulesOf} />
            </div>
          </section>
          {(zoneSources.length > 0 || affiliations.some((a) => a.territorialSources.length > 0)) && (
            <section className={cardClass}>
              <CardHeader title={tr('Su un comune o REMI')} />
              <div className="p-4 space-y-3 text-xs">
                {zoneSources.length > 0 && <p className="text-muted">{tr('Fonte:')} {zoneSources.map((t) => tr('{{file}} del {{date}}', { file: t.file, date: fmtDate(t.date) })).join(' · ')}</p>}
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
                  <Notice role="status" className="space-y-1" tone={terrResult.status === 'BLOCKED' ? 'error' : terrResult.status === 'WARNING' ? 'warning' : terrResult.status === 'OK' ? 'success' : 'neutral'}>
                    {rulesOfText(terrResult.rulesOf) && <div className="font-semibold">{rulesOfText(terrResult.rulesOf)}</div>}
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
                  </Notice>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
