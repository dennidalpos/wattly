import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ShieldCheck, Zap } from 'lucide-react';
import { api } from '../../api/client';
import { AttachmentBox } from '../../components/Attachments';
import { ColumnPicker } from '../../components/ColumnPicker';
import { RuleChecklistPanel, type RuleReport } from '../../components/RuleChecklistPanel';
import { operationLabel, StatusBadge } from '../../components/StatusBadge';
import { fmtEuro } from '../../lib/format';
import { DataTable, DateText, useDataTable, useFormSnapshot, useToast, type DataColumn } from '../../components/ui';
import { tr } from '../../i18n';

type Row = Record<string, any>;
export interface MandateOpt { id: number; label: string; kind: 'DIRETTO' | 'AGENZIA'; suppliers: Array<{ id: number; name: string }> }
export interface SupplierOpt { id: number; slug: string; name: string }

/** Scheda cliente → Pratiche: elenco con filtri e nuova pratica con verifica delle regole. */
export function ClientContractsTab({ clientId, contracts, supplyPoints, media, suppliers, mandates, onChanged }: {
  clientId: number;
  contracts: Row[];
  supplyPoints: Row[];
  media: Row[];
  suppliers: SupplierOpt[];
  mandates: MandateOpt[];
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [ctSearch, setCtSearch] = useState('');
  const [ctStatusFilter, setCtStatusFilter] = useState('');
  const [ctCommFilter, setCtCommFilter] = useState('');
  const [showCtForm, setShowCtForm] = useState(false);
  const [ctForm, setCtForm] = useState<Record<string, any>>({ supplierId: '', supplierName: '', commodity: 'LUCE', operationType: 'SWITCH', priceType: 'FIX', offerName: '', status: 'FIRMATO', durationMonths: 12, signDate: new Date().toISOString().slice(0, 10), supplyPointId: '', commissionExpected: '', ridFlag: true });
  const [planAmount, setPlanAmount] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [ruleReport, setRuleReport] = useState<RuleReport | null>(null);
  const [ruleSupplierName, setRuleSupplierName] = useState('');

  // Fornitore proposto: il primo del catalogo
  useEffect(() => {
    if (suppliers.length === 0 || ctForm.supplierId) return;
    const next = { ...ctForm, supplierId: String(suppliers[0].id), supplierName: suppliers[0].name };
    setCtForm(next);
    ctSnap.markSaved(next);
  }, [suppliers]);
  // D14: "Nuova pratica" aperta con dati scritti e non salvati (confronto con il modulo proposto o con l'ultima pratica creata)
  const ctSnap = useFormSnapshot(`client-${clientId}-new-ct`, ctForm, { enabled: showCtForm, scope: `/clienti/${clientId}`, label: tr('Pratiche') });

  // Importo previsto dal piano del mandato (D5): se il campo resta vuoto lo scrive il server al salvataggio
  useEffect(() => {
    setPlanAmount(null);
    if (!showCtForm || !ctForm.mandateId || !ctForm.supplierId) return;
    let stale = false;
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({
        clientId: String(clientId), mandateId: String(ctForm.mandateId), supplierId: String(ctForm.supplierId),
        commodity: ctForm.commodity, offerName: ctForm.offerName || '', signDate: ctForm.signDate || ''
      });
      api<{ plan: { amount: number } | null }>(`/api/commission-plans/match?${qs}`).then((r) => { if (!stale) setPlanAmount(r.plan?.amount ?? null); }).catch(() => {});
    }, 250);
    return () => { stale = true; window.clearTimeout(t); };
  }, [showCtForm, clientId, ctForm.mandateId, ctForm.supplierId, ctForm.commodity, ctForm.offerName, ctForm.signDate]);

  const runRuleCheck = async () => {
    if (!ctForm.supplierId) return;
    try {
      const res = await api<{ supplier: { name: string }; report: RuleReport }>('/api/contracts/validate-rules', {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          supplierId: Number(ctForm.supplierId),
          supplyPointId: ctForm.supplyPointId ? Number(ctForm.supplyPointId) : null,
          commodity: ctForm.commodity,
          operationType: ctForm.operationType,
          priceType: ctForm.priceType,
          ridFlag: ctForm.ridFlag
        })
      });
      setRuleReport(res.report);
      setRuleSupplierName(res.supplier.name);
    } catch (ex) {
      toast.error(tr('Verifica non riuscita: {{message}}', { message: (ex as Error).message }));
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = suppliers.find((s) => String(s.id) === String(ctForm.supplierId));
    setCreating(true);
    try {
      const res = await api<{ commissionFromPlan: number | null }>('/api/contracts', {
        method: 'POST',
        body: JSON.stringify({
          ...ctForm,
          clientId,
          supplierId: ctForm.supplierId ? Number(ctForm.supplierId) : null,
          supplierName: sup?.name || ctForm.supplierName,
          mandateId: ctForm.mandateId ? Number(ctForm.mandateId) : null,
          supplyPointId: ctForm.supplyPointId ? Number(ctForm.supplyPointId) : null
        })
      });
      toast.success(res.commissionFromPlan != null ? tr('Pratica creata. Provvigione attesa {{commissionFromPlan}}, dal piano del mandato.', { commissionFromPlan: fmtEuro(res.commissionFromPlan) }) : tr('Pratica creata.'));
      // L'importo scritto a mano vale solo per questa pratica
      const next = { ...ctForm, commissionExpected: '' };
      setCtForm(next);
      ctSnap.markSaved(next);
      setShowCtForm(false);
      setRuleReport(null);
      await onChanged();
    } catch (ex) {
      toast.error(tr('Pratica non creata: {{message}}', { message: (ex as Error).message }));
    } finally {
      setCreating(false);
    }
  };

  const filteredContracts = useMemo(() => {
    return contracts.filter((c) => {
      if (ctStatusFilter && c.status !== ctStatusFilter) return false;
      if (ctCommFilter && c.commodity !== ctCommFilter) return false;
      if (ctSearch.trim()) {
        const needle = ctSearch.trim().toLowerCase();
        const hay = `${c.supplierName || ''} ${c.offerName || ''} ${c.notes || ''} ${c.crmContractCode || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [contracts, ctStatusFilter, ctCommFilter, ctSearch]);

  // Tabella unica (lotto v13): ordinamento già salvato ('client-contracts') mantenuto, colonne scelte dall'utente (D4)
  type CtCol = 'supplierName' | 'commodity' | 'signDate' | 'expiryDate' | 'status' | 'docs' | 'notes';
  const ctColumns = useMemo<DataColumn<Record<string, any>, CtCol>[]>(() => [
    {
      key: 'supplierName', label: tr('Fornitore / Offerta'), required: true, primary: true, sortValue: (c) => c.supplierName || '',
      render: (c) => <><div className="font-bold text-slate-900">{c.supplierName}</div><div className="text-xs text-slate-500">{c.offerName || '—'}</div></>
    },
    { key: 'commodity', label: tr('Utenza / Op.'), className: 'font-semibold', sortValue: (c) => `${c.commodity || ''} ${c.operationType || ''}`, render: (c) => `${tr(c.commodity)} · ${operationLabel(c.operationType)}` },
    { key: 'signDate', label: tr('Stipula'), className: 'whitespace-nowrap', sortValue: (c) => c.signDate || '', render: (c) => <DateText value={c.signDate} /> },
    {
      key: 'expiryDate', label: tr('Scadenza CE'), className: 'font-bold whitespace-nowrap', sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => (c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} /> : (c.isIndefinite ? tr('Indeterminato') : tr('Da attivazione')))
    },
    { key: 'status', label: tr('Stato'), sortValue: (c) => c.status || '', render: (c) => <StatusBadge status={c.status} /> },
    // Fase 33: contratto firmato e altri documenti della pratica accanto alla pratica (le bollette stanno nelle Utenze)
    {
      key: 'docs', label: tr('Contratto'), render: (c) => (
        <AttachmentBox compact clientId={clientId} title={tr('contratto firmato')} uploadCategory="PDA_FIRMATA" contractId={c.id} onChanged={onChanged}
          items={media.filter((m) => m.contractId === c.id && !String(m.category).startsWith('BOLLETTA_'))} />
      )
    },
    {
      // Note lunghe (spesso importate) su due righe; il testo intero compare passando sopra
      key: 'notes', label: tr('Note'), className: 'text-slate-600 max-w-xs',
      render: (c) => {
        const t = `${c.crmContractCode ? `[${c.crmContractCode}] ` : ''}${c.notes || c.koReason || '—'}`;
        return <span className="line-clamp-2" title={t}>{t}</span>;
      }
    }
  ], [media, clientId]);
  const ctTable = useDataTable({ rows: filteredContracts, columns: ctColumns, rowKey: (c) => c.id, persistKey: 'client-contracts', defaultSort: { key: 'expiryDate' } });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button onClick={() => setShowCtForm(!showCtForm)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer">
          <Zap className="w-4 h-4" /> {tr('Nuova pratica')}
        </button>
      </div>

      {showCtForm && (
        <div className="bg-white rounded-xl border border-sky-200 p-4 space-y-4">
          <form onSubmit={handleCreateContract} className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Mandato')}</label>
              <select
                value={ctForm.mandateId || ''}
                onChange={(e) => {
                  const m = mandates.find((x) => String(x.id) === e.target.value);
                  // Il fornitore deve essere tra quelli del mandato (se il mandato li elenca)
                  const keep = !m || m.suppliers.length === 0 || m.suppliers.some((s) => String(s.id) === String(ctForm.supplierId));
                  setCtForm({ ...ctForm, mandateId: e.target.value, supplierId: keep ? ctForm.supplierId : String(m!.suppliers[0].id) });
                }}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-2"
              >
                <option value="">{mandates.length ? tr('— Nessun mandato —') : tr('Nessun mandato attivo')}</option>
                {mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              {mandates.length === 0 && <Link to="/impostazioni/mandati" className="text-sky-700 hover:underline">{tr('Aggiungi i mandati dell\'agente')}</Link>}
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Fornitore')}</label>
              <select value={ctForm.supplierId} onChange={(e) => setCtForm({ ...ctForm, supplierId: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
                {(() => {
                  const m = mandates.find((x) => String(x.id) === String(ctForm.mandateId));
                  const list = m && m.suppliers.length ? suppliers.filter((s) => m.suppliers.some((ms) => ms.id === s.id)) : suppliers;
                  return list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
                })()}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Utenza POD/PDR')}</label>
              <select value={ctForm.supplyPointId} onChange={(e) => setCtForm({ ...ctForm, supplyPointId: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
                <option value="">{tr('— Generica / Dual —')}</option>
                {supplyPoints.map((sp) => <option key={sp.id} value={sp.id}>{tr(sp.commodity)} - {sp.code || sp.notes || `#${sp.id}`}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Operazione')}</label>
              <select value={ctForm.operationType} onChange={(e) => setCtForm({ ...ctForm, operationType: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
                <option value="SWITCH">{tr('Switch')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima Attivazione')}</option><option value="RINNOVO">{tr('Rinnovo')}</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Commodity')}</label>
              <select value={ctForm.commodity} onChange={(e) => setCtForm({ ...ctForm, commodity: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
                <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL (Luce+Gas)')}</option>
              </select>
            </div>
            <div><label className="block font-bold text-slate-600 mb-1">{tr('Offerta / CTE')}</label><input value={ctForm.offerName} onChange={(e) => setCtForm({ ...ctForm, offerName: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" /></div>
            <div><label className="block font-bold text-slate-600 mb-1">{tr('Durata (mesi)')}</label><input type="number" value={ctForm.durationMonths} onChange={(e) => setCtForm({ ...ctForm, durationMonths: Number(e.target.value) })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" /></div>
            <div><label className="block font-bold text-slate-600 mb-1">{tr('Data firma')}</label><input type="date" value={ctForm.signDate} onChange={(e) => setCtForm({ ...ctForm, signDate: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" /></div>
            <div>
              <label htmlFor="ct-commission" className="block font-bold text-slate-600 mb-1">{tr('Provvigione attesa €')}</label>
              <input id="ct-commission" type="number" step="0.01" min={0} value={ctForm.commissionExpected} onChange={(e) => setCtForm({ ...ctForm, commissionExpected: e.target.value })} aria-describedby="ct-commission-hint" className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
              {planAmount != null && <p id="ct-commission-hint" className="mt-1 text-slate-600">{ctForm.commissionExpected === '' ? tr('Vuoto: si usa il piano del mandato, {{planAmount}}', { planAmount: fmtEuro(planAmount) }) : tr('Il piano del mandato prevede {{planAmount}}', { planAmount: fmtEuro(planAmount) })}</p>}
            </div>
            <div className="flex items-end gap-2">
              <button type="button" onClick={runRuleCheck} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer">
                <ShieldCheck className="w-4 h-4" /> {tr('Verifica Regole')}
              </button>
              <button type="submit" disabled={creating} className="px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer disabled:opacity-50">{tr('Crea pratica')}</button>
            </div>
          </form>
          <RuleChecklistPanel report={ruleReport} supplierName={ruleSupplierName} />
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-3 border-b border-slate-200 bg-slate-50 grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
          <div className="relative md:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input value={ctSearch} onChange={(e) => setCtSearch(e.target.value)} placeholder={tr('Filtra fornitore, offerta, note, CRM...')} className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg bg-white" />
          </div>
          <select value={ctCommFilter} onChange={(e) => setCtCommFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
            <option value="">{tr('Tutte le utenze')}</option>
            <option value="LUCE">{tr('LUCE')}</option>
            <option value="GAS">{tr('GAS')}</option>
            <option value="DUAL">{tr('DUAL')}</option>
          </select>
          <select value={ctStatusFilter} onChange={(e) => setCtStatusFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
            <option value="">{tr('Tutti gli stati')}</option>
            <option value="ATTIVO">{tr('Attivo')}</option>
            <option value="FIRMATO">{tr('Firmato')}</option>
            <option value="IN_LAVORAZIONE">{tr('In Lavorazione')}</option>
            <option value="PAGATO">{tr('Pagato')}</option>
            <option value="KO">{tr('KO')}</option>
            <option value="SCADUTO">{tr('Scaduto')}</option>
          </select>
          <div className="md:col-span-4 flex justify-end"><ColumnPicker cols={ctTable.cols} /></div>
        </div>
        <DataTable table={ctTable} caption={tr('Pratiche del cliente')} empty={<div className="px-4 py-6 text-center text-slate-400">{tr('Nessuna pratica trovata.')}</div>} />
      </div>
    </div>
  );
}
