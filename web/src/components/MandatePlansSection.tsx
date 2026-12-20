import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { api, ApiError, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useRememberedFilter } from '../context/PreferencesContext';
import { fmtDate, fmtEuro } from '../lib/format';
import { ColumnPicker } from './ColumnPicker';
import { useConfirm } from './ConfirmDialog';
import { Button, DataTable, EmptyState, Field, Input, Select, SidePanel, useDataTable, useFormSnapshot, useToast, type DataColumn } from './ui';
import { tr } from '../i18n';
import { channelLabel } from './StatusBadge';

/** Piani provvigionali inseriti a mano per i mandati senza portale (D5). */
export interface ManualPlan {
  id: number; mandateId: number; mandateLabel: string; userName: string | null; supplierId: number; supplierName: string;
  clientType: string | null; commodity: string | null; offerName: string | null; amount: number;
  validFrom: string | null; validTo: string | null; notes: string | null;
}
export interface ManualMandate { id: number; label: string; userName: string | null; status: string; suppliers: Array<{ id: number; name: string }> }
export interface ManualPlansData { plans: ManualPlan[]; mandates: ManualMandate[] }

interface PlanForm {
  id: number | null; mandateId: string; supplierId: string; clientType: string; commodity: string; offerName: string;
  amount: string; validFrom: string; validTo: string; notes: string;
}
const CLIENT_TYPES: Record<string, string> = { PRIVATE: tr('Privati'), BUSINESS: tr('Aziende'), CONDOMINIUM: tr('Condomini') };
const COMMODITIES: Record<string, string> = { LUCE: tr('Luce'), GAS: tr('Gas'), DUAL: tr('Dual (luce + gas)') };

const nPratiche = (n: number) => (n === 1 ? tr('1 pratica') : tr('{{n}} pratiche', { n }));

const validity = (p: ManualPlan) =>
  p.validFrom || p.validTo ? `${p.validFrom ? tr('dal {{validFrom}}', { validFrom: fmtDate(p.validFrom) }) : ''} ${p.validTo ? tr('al {{validTo}}', { validTo: fmtDate(p.validTo) }) : ''}`.trim() : tr('sempre');

type Col = 'mandate' | 'agent' | 'supplier' | 'offer' | 'clientType' | 'commodity' | 'amount' | 'validity' | 'notes';

export function MandatePlansSection({ data, onChanged }: { data: ManualPlansData; onChanged: () => Promise<void> | void }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const toast = useToast();
  const confirm = useConfirm();
  const [savedMandate, setMandate] = useRememberedFilter('commissions.manualMandate');
  const [form, setForm] = useState<PlanForm | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  // `open` cambia a ogni apertura del pannello: la fotografia del modulo riparte anche riaprendo la stessa riga
  const [open, setOpen] = useState(0);
  const snap = useFormSnapshot('mandate-plan', form, { enabled: form != null });
  useEffect(() => { if (open) snap.markSaved(); }, [open]);

  const { plans, mandates } = data;
  // Un'agenzia senza elenco fornitori li ammette tutti: serve il catalogo
  const needsCatalog = mandates.some((m) => m.suppliers.length === 0);
  useEffect(() => {
    if (needsCatalog) api<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers').then((r) => setSuppliers(r.suppliers)).catch(() => setSuppliers([]));
  }, [needsCatalog]);

  const mandate = mandates.some((m) => String(m.id) === savedMandate) ? savedMandate : '';
  const mandateText = (m: ManualMandate) => `${canAll && m.userName ? `${m.userName} · ` : ''}${m.label}${m.status !== 'ATTIVO' ? ` (${tr(m.status).toLowerCase()})` : ''}`;
  const suppliersOf = (id: string) => {
    const m = mandates.find((x) => String(x.id) === id);
    return !m ? [] : m.suppliers.length ? m.suppliers : suppliers;
  };
  const rows = useMemo(() => plans.filter((p) => !mandate || String(p.mandateId) === mandate), [plans, mandate]);

  const columns = useMemo<DataColumn<ManualPlan, Col>[]>(() => [
    { key: 'mandate', label: tr('Mandato'), sortValue: (p) => p.mandateLabel, render: (p) => channelLabel(p.mandateLabel) },
    { key: 'agent', label: tr('Agente'), defaultVisible: canAll, sortValue: (p) => p.userName || '', render: (p) => p.userName || '—' },
    { key: 'supplier', label: tr('Fornitore'), required: true, primary: true, className: 'font-bold', sortValue: (p) => p.supplierName, render: (p) => <span className="font-bold">{p.supplierName}</span> },
    { key: 'offer', label: tr('Offerta'), sortValue: (p) => p.offerName || '', render: (p) => p.offerName || <span className="text-slate-500">{tr('tutte')}</span> },
    { key: 'clientType', label: tr('Clienti'), sortValue: (p) => p.clientType || '', render: (p) => (p.clientType ? CLIENT_TYPES[p.clientType] : <span className="text-slate-500">{tr('tutti')}</span>) },
    { key: 'commodity', label: tr('Fornitura'), sortValue: (p) => p.commodity || '', render: (p) => (p.commodity ? COMMODITIES[p.commodity] : <span className="text-slate-500">{tr('tutte')}</span>) },
    { key: 'amount', label: tr('Importo'), align: 'right', className: 'font-bold whitespace-nowrap', sortValue: (p) => p.amount, render: (p) => fmtEuro(p.amount) },
    { key: 'validity', label: tr('Validità'), className: 'whitespace-nowrap', sortValue: (p) => p.validFrom || '', render: validity },
    { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-xs', sortValue: (p) => p.notes || '', render: (p) => p.notes || '—' }
  ], [canAll]);
  const table = useDataTable({ rows, columns, rowKey: (p) => p.id, persistKey: 'mandate-plans', defaultSort: { key: 'supplier' } });

  const openForm = (f: PlanForm) => { setErrors({}); setForm(f); setOpen((n) => n + 1); };
  const newForm = () => {
    const usable = mandates.filter((m) => m.status !== 'CESSATO');
    const mandateId = mandate || (usable.length === 1 ? String(usable[0].id) : '');
    const list = suppliersOf(mandateId);
    openForm({ id: null, mandateId, supplierId: list.length === 1 ? String(list[0].id) : '', clientType: '', commodity: '', offerName: '', amount: '', validFrom: '', validTo: '', notes: '' });
  };
  const fromPlan = (p: ManualPlan, copy: boolean) => openForm({
    id: copy ? null : p.id, mandateId: String(p.mandateId), supplierId: String(p.supplierId), clientType: p.clientType || '', commodity: p.commodity || '',
    offerName: p.offerName || '', amount: String(p.amount).replace('.', ','), validFrom: p.validFrom || '', validTo: p.validTo || '', notes: p.notes || ''
  });
  const set = (patch: Partial<PlanForm>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const close = async () => {
    if (snap.dirty && !(await confirm({ title: tr('Modifiche non salvate'), message: tr('Chiudendo il pannello l\'importo scritto va perso.'), confirmLabel: tr('Chiudi senza salvare'), danger: true }))) return;
    setForm(null);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true); setErrors({});
    try {
      const { id, ...body } = form;
      await api(id ? `/api/commission-plans/${id}` : '/api/commission-plans', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      setForm(null);
      toast.success(id ? tr('Importo aggiornato. Le pratiche già inserite non cambiano.') : tr('Importo aggiunto al piano.'));
      await onChanged();
    } catch (ex) {
      const field = ex instanceof ApiError ? String(ex.data.field || '') : '';
      if (field) setErrors({ [field]: (ex as Error).message });
      else toast.error(tr('Importo non salvato: {{message}}', { message: (ex as Error).message }));
    } finally { setBusy(false); }
  };

  const remove = async (p: ManualPlan) => {
    const what = [p.supplierName, p.offerName, fmtEuro(p.amount)].filter(Boolean).join(' · ');
    if (!(await confirm({ title: tr('Eliminare questo importo dal piano?'), message: tr('{{what}}\nLe provvigioni già scritte sulle pratiche restano.', { what }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/commission-plans/${p.id}`, { method: 'DELETE' });
      toast.success(tr('Importo eliminato.'));
      await onChanged();
    } catch (ex) { toast.error((ex as Error).message); }
  };

  const apply = async () => {
    setApplying(true);
    const call = (preview: boolean) =>
      api<{ missing: number; matched: number; total: number }>('/api/commission-plans/apply', { method: 'POST', body: JSON.stringify({ mandateId: mandate ? Number(mandate) : null, preview }) });
    try {
      const p = await call(true);
      if (p.missing === 0) { toast.info(tr('Tutte le pratiche di questi mandati hanno già un importo.')); return; }
      if (p.matched === 0) { toast.info(tr('Nessun piano corrisponde ({{missing}} senza importo).', { missing: nPratiche(p.missing) })); return; }
      const m = mandates.find((x) => String(x.id) === mandate);
      const ok = await confirm({
        title: tr('Scrivere la provvigione attesa su {{matched}}?', { matched: nPratiche(p.matched) }),
        message: tr('Mandato: {{v}}\nTotale: {{total}}{{v2}}\nGli importi già scritti non cambiano.', { v: m ? mandateText(m) : tr('tutti quelli senza portale'), total: fmtEuro(p.total), v2: p.missing > p.matched ? tr('\nSenza un piano corrispondente: {{missing}}, senza modifiche.', { missing: nPratiche(p.missing - p.matched) }) : '' }),
        confirmLabel: tr('Scrivi gli importi')
      });
      if (!ok) return;
      const r = await call(false);
      toast.success(tr('Provvigione attesa scritta su {{matched}} ({{total}}).', { matched: nPratiche(r.matched), total: fmtEuro(r.total) }));
      await onChanged();
    } catch (ex) { toast.error((ex as Error).message); } finally { setApplying(false); }
  };

  const formSuppliers = form ? suppliersOf(form.mandateId) : [];
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-slate-900">{tr('Piani dei mandati senza portale')}</h2>
          <p className="text-xs text-slate-500">{tr('Importi concordati, inseriti a mano: riempiono la provvigione attesa delle nuove pratiche.')}</p>
        </div>
        {mandates.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {mandates.length > 1 && (
              <select value={mandate} onChange={(e) => setMandate(e.target.value)} aria-label={tr('Mandato senza portale')} className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs max-w-[240px]">
                <option value="">{tr('Tutti i mandati')}</option>
                {mandates.map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
              </select>
            )}
            {plans.length > 0 && <ColumnPicker cols={table.cols} />}
            {rows.length > 0 && <Button size="sm" onClick={apply} loading={applying} icon={<Wand2 className="w-3.5 h-3.5" />}>{tr('Applica alle pratiche senza importo')}</Button>}
            <Button size="sm" variant="primary" onClick={newForm} icon={<Plus className="w-3.5 h-3.5" />}>{tr('Nuovo importo')}</Button>
          </div>
        )}
      </div>

      {mandates.length === 0 ? (
        <p className="text-xs text-slate-500">
          {tr('Nessun mandato senza portale. I mandati diretti e le agenzie senza portale si aggiungono in')} <Link to="/impostazioni/mandati" className="font-bold text-sky-800 underline">{tr('Impostazioni → Mandati e agenzie')}</Link>.
        </p>
      ) : (
        <DataTable
          table={table}
          caption={tr('Piani dei mandati senza portale')}
          actionsLabel=""
          rowActions={(p) => (
            <>
              <button type="button" onClick={() => fromPlan(p, false)} title={tr('Modifica')} aria-label={tr('Modifica importo {{supplierName}}', { supplierName: p.supplierName })} className="p-1 text-slate-500 hover:text-sky-700 cursor-pointer"><Pencil className="w-4 h-4" /></button>
              <button type="button" onClick={() => fromPlan(p, true)} title={tr('Duplica')} aria-label={tr('Duplica importo {{supplierName}}', { supplierName: p.supplierName })} className="p-1 text-slate-500 hover:text-sky-700 cursor-pointer"><Copy className="w-4 h-4" /></button>
              <button type="button" onClick={() => remove(p)} title={tr('Elimina')} aria-label={tr('Elimina importo {{supplierName}}', { supplierName: p.supplierName })} className="p-1 text-slate-500 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
            </>
          )}
          empty={plans.length === 0
            ? <EmptyState title={tr('Ancora nessun importo')} description={tr('Aggiungi gli importi concordati per fornitore, offerta o tipo di cliente.')} />
            : <EmptyState title={tr('Nessun importo per questo mandato')} />}
        />
      )}

      <SidePanel
        open={form != null}
        title={form?.id ? tr('Modifica importo') : tr('Nuovo importo')}
        subtitle={tr('I campi lasciati su “tutti” valgono per ogni caso; tra più importi vale il più preciso.')}
        onClose={close}
        footer={
          <>
            <Button onClick={close} disabled={busy}>{tr('Annulla')}</Button>
            <Button type="submit" form="mandate-plan-form" variant="primary" loading={busy}>{tr('Salva')}</Button>
          </>
        }
      >
        {form && (
          <form id="mandate-plan-form" onSubmit={save} className="grid grid-cols-2 gap-3">
            <Field label={tr('Mandato')} error={errors.mandateId} className="col-span-2">
              <Select required disabled={form.id != null} value={form.mandateId} onChange={(e) => {
                const list = suppliersOf(e.target.value);
                set({ mandateId: e.target.value, supplierId: list.length === 1 ? String(list[0].id) : list.some((s) => String(s.id) === form.supplierId) ? form.supplierId : '' });
              }}>
                <option value="">{tr('— scegli —')}</option>
                {mandates.filter((m) => m.status !== 'CESSATO' || String(m.id) === form.mandateId).map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
              </Select>
            </Field>
            <Field label={tr('Fornitore')} error={errors.supplierId} className="col-span-2">
              <Select required value={form.supplierId} onChange={(e) => set({ supplierId: e.target.value })}>
                <option value="">{form.mandateId ? tr('— scegli —') : tr('Scegli prima il mandato')}</option>
                {formSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={tr('Importo per pratica €')} error={errors.amount} className="col-span-2">
              <Input required inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder={tr('es. 80,00')} />
            </Field>
            <Field label={tr('Tipo cliente')} error={errors.clientType}>
              <Select value={form.clientType} onChange={(e) => set({ clientType: e.target.value })}>
                <option value="">{tr('Tutti')}</option>
                {Object.entries(CLIENT_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label={tr('Fornitura')} error={errors.commodity}>
              <Select value={form.commodity} onChange={(e) => set({ commodity: e.target.value })}>
                <option value="">{tr('Tutte')}</option>
                {Object.entries(COMMODITIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label={tr('Offerta')} error={errors.offerName} hint={tr('Vuoto = tutte le offerte. Deve essere scritta come nella pratica (maiuscole indifferenti).')} className="col-span-2">
              <Input value={form.offerName} onChange={(e) => set({ offerName: e.target.value })} />
            </Field>
            <Field label={tr('Valido dal')} error={errors.validFrom}><Input type="date" value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} /></Field>
            <Field label={tr('Valido fino al')} error={errors.validTo}><Input type="date" value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} /></Field>
            <p className="col-span-2 text-slate-500">{tr('Conta la data di stipula della pratica. Senza date l\'importo vale sempre.')}</p>
            <Field label={tr('Note')} className="col-span-2"><Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          </form>
        )}
      </SidePanel>
    </section>
  );
}
