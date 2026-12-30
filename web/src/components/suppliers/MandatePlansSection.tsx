import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, CopyPlus, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { api, ApiError, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { fmtDate, fmtEuro } from '../../lib/format';
import { ColumnPicker } from '../ui/ColumnPicker';
import { useConfirm } from '../ui/ConfirmDialog';
import { Button, DataTable, EmptyState, Field, IconButton, Input, Select, LoadError, SidePanel, useDataTable, useFormSnapshot, useToast, type DataColumn, CardHeader, cardClass } from '../ui';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { affiliationName } from '../../lib/affiliations';
import { channelLabel } from '../records/StatusBadge';

/** Piani provvigionali inseriti a mano per i mandati senza portale (D5). */
interface ManualPlan {
  id: number; mandateId: number; mandateLabel: string; mandateCode: string | null; affiliation: string; userName: string | null; supplierId: number; supplierName: string;
  clientType: string | null; commodity: string | null; offerName: string | null; level: string | null; amount: number;
  validFrom: string | null; validTo: string | null; notes: string | null;
}
interface ManualMandate { id: number; label: string; code: string | null; affiliation: string; userName: string | null; status: string; suppliers: Array<{ id: number; name: string }>; anySupplier: boolean }
/** Scelte in cima a Piani: vuote = tutte. */
export interface PlansFilter { agency: string; mandate: string }
/** `suspended`: importi scritti a mano per mandati che ora leggono dal portale. Restano salvi, ma non si usano. */
export interface ManualPlansData { plans: ManualPlan[]; suspended: ManualPlan[]; mandates: ManualMandate[] }

interface PlanForm {
  id: number | null; mandateId: string; supplierId: string; clientType: string; commodity: string; offerName: string; level: string;
  amount: string; validFrom: string; validTo: string; notes: string;
}
const CLIENT_TYPES: Record<string, string> = { PRIVATE: tr('Privati'), BUSINESS: tr('Aziende'), CONDOMINIUM: tr('Condomini') };
const COMMODITIES: Record<string, string> = { LUCE: tr('Luce'), GAS: tr('Gas'), DUAL: tr('Dual (luce + gas)') };

const nPratiche = (n: number) => (n === 1 ? tr('1 pratica') : tr('{{n}} pratiche', { n }));

const validity = (p: ManualPlan) =>
  p.validFrom || p.validTo ? `${p.validFrom ? tr('dal {{validFrom}}', { validFrom: fmtDate(p.validFrom) }) : ''} ${p.validTo ? tr('al {{validTo}}', { validTo: fmtDate(p.validTo) }) : ''}`.trim() : tr('sempre');

/** Agenzia di un mandato, o «Fornitori diretti». */
export const agencyText = (m: { affiliation: string; label: string }) => affiliationName({ key: m.affiliation, name: m.label });
export const mandateName = (label: string, code: string | null) => [channelLabel(label), code].filter(Boolean).join(' · ');

type Col = 'agency' | 'mandate' | 'agent' | 'supplier' | 'offer' | 'level' | 'clientType' | 'commodity' | 'amount' | 'validity' | 'notes';

/** Voci dei piani scritti a mano: qui e nello spazio di un'affiliazione. L'agente serve a chi vede i mandati di tutti. */
export const manualPlanColumns = (canAll: boolean): DataColumn<ManualPlan, Col>[] => [
  // Nascosta all'inizio: il nome del mandato dice già l'agenzia, e a 1280 px copriva la validità
  { key: 'agency', label: tr('Agenzia'), defaultVisible: false, sortValue: (p) => agencyText({ affiliation: p.affiliation, label: p.mandateLabel }), render: (p) => agencyText({ affiliation: p.affiliation, label: p.mandateLabel }) },
  { key: 'mandate', label: tr('Mandato'), sortValue: (p) => mandateName(p.mandateLabel, p.mandateCode), render: (p) => mandateName(p.mandateLabel, p.mandateCode) },
  { key: 'agent', label: tr('Agente'), defaultVisible: canAll, sortValue: (p) => p.userName || '', render: (p) => p.userName || '—' },
  { key: 'supplier', label: tr('Fornitore'), required: true, primary: true, className: 'font-semibold', sortValue: (p) => p.supplierName, render: (p) => <span className="font-semibold">{p.supplierName}</span> },
  { key: 'offer', label: tr('Offerta'), sortValue: (p) => p.offerName || '', render: (p) => p.offerName || <span className="text-muted">{tr('tutte')}</span> },
  { key: 'level', label: tr('Livello'), sortValue: (p) => p.level || '', render: (p) => p.level || <span className="text-muted">{tr('tutti')}</span> },
  { key: 'clientType', label: tr('Clienti'), sortValue: (p) => p.clientType || '', render: (p) => (p.clientType ? CLIENT_TYPES[p.clientType] : <span className="text-muted">{tr('tutti')}</span>) },
  { key: 'commodity', label: tr('Fornitura'), sortValue: (p) => p.commodity || '', render: (p) => (p.commodity ? COMMODITIES[p.commodity] : <span className="text-muted">{tr('tutte')}</span>) },
  { key: 'amount', label: tr('Importo'), align: 'right', className: 'font-semibold whitespace-nowrap', sortValue: (p) => p.amount, render: (p) => fmtEuro(p.amount) },
  { key: 'validity', label: tr('Validità'), className: 'whitespace-nowrap', sortValue: (p) => p.validFrom || '', render: validity },
  { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-xs', sortValue: (p) => p.notes || '', render: (p) => p.notes || '—' }
];

export function MandatePlansSection({ data, filter, onChanged }: { data: ManualPlansData; filter: PlansFilter; onChanged: () => Promise<void> | void }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { hasPortals } = usePortal();
  const title = tr('Piani scritti a mano');
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<PlanForm | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  // `open` cambia a ogni apertura del pannello: la fotografia del modulo riparte anche riaprendo la stessa riga
  const [open, setOpen] = useState(0);
  const snap = useFormSnapshot('mandate-plan', form, { enabled: form != null });
  const { markSaved } = snap;
  useEffect(() => { if (open) markSaved(); }, [open, markSaved]);

  const { plans, mandates } = data;
  // Un'agenzia senza elenco fornitori li ammette tutti: serve il catalogo
  const needsCatalog = mandates.some((m) => m.anySupplier);
  const [supplierError, setSupplierError] = useState('');
  const loadSuppliers = useCallback(() => {
    setSupplierError('');
    api<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers').then((r) => setSuppliers(r.suppliers)).catch((e) => setSupplierError((e as Error).message));
  }, []);
  useEffect(() => { if (needsCatalog) loadSuppliers(); }, [needsCatalog, loadSuppliers]);

  // La scelta in cima alla pagina può essere un mandato con portale: qui non ha importi
  const mandate = mandates.some((m) => String(m.id) === filter.mandate) ? filter.mandate : '';
  const shown = useMemo(() => mandates.filter((m) => (!filter.agency || m.affiliation === filter.agency) && (!filter.mandate || String(m.id) === filter.mandate)), [mandates, filter.agency, filter.mandate]);
  const mandateText = (m: ManualMandate) => `${canAll && m.userName ? `${m.userName} · ` : ''}${m.label}${m.status !== 'ATTIVO' ? ` (${tr(m.status).toLowerCase()})` : ''}`;
  const suppliersOf = (id: string) => {
    const m = mandates.find((x) => String(x.id) === id);
    return !m ? [] : m.anySupplier ? suppliers : m.suppliers;
  };
  const rows = useMemo(() => plans.filter((p) => shown.some((m) => m.id === p.mandateId)), [plans, shown]);

  const columns = useMemo(() => manualPlanColumns(canAll), [canAll]);
  const table = useDataTable({ rows, columns, rowKey: (p) => p.id, persistKey: 'mandate-plans', defaultSort: { key: 'supplier' } });

  const openForm = (f: PlanForm) => { setErrors({}); setForm(f); setOpen((n) => n + 1); };
  const newForm = () => {
    const usable = shown.filter((m) => m.status !== 'CESSATO');
    const mandateId = mandate || (usable.length === 1 ? String(usable[0].id) : '');
    const list = suppliersOf(mandateId);
    openForm({ id: null, mandateId, supplierId: list.length === 1 ? String(list[0].id) : '', clientType: '', commodity: '', offerName: '', level: '', amount: '', validFrom: '', validTo: '', notes: '' });
  };
  const fromPlan = (p: ManualPlan, copy: boolean) => openForm({
    id: copy ? null : p.id, mandateId: String(p.mandateId), supplierId: String(p.supplierId), clientType: p.clientType || '', commodity: p.commodity || '',
    offerName: p.offerName || '', level: p.level || '', amount: String(p.amount).replace('.', ','), validFrom: p.validFrom || '', validTo: p.validTo || '', notes: p.notes || ''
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
    const what = [p.supplierName, p.offerName, p.level && tr('livello {{level}}', { level: p.level }), fmtEuro(p.amount)].filter(Boolean).join(' · ');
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
      api<{ missing: number; matched: number; total: number }>('/api/commission-plans/apply', { method: 'POST', body: JSON.stringify({ mandateId: mandate ? Number(mandate) : null, affiliation: filter.agency || null, preview }) });
    try {
      const p = await call(true);
      if (p.missing === 0) { toast.info(tr('Tutte le pratiche di questi mandati hanno già un importo.')); return; }
      if (p.matched === 0) { toast.info(tr('Nessun piano corrisponde ({{missing}} senza importo).', { missing: nPratiche(p.missing) })); return; }
      const m = mandates.find((x) => String(x.id) === mandate);
      const ofAgency = filter.agency && shown.length > 0 ? tr('tutti quelli di {{name}}', { name: agencyText(shown[0]) }) : '';
      const ok = await confirm({
        title: tr('Scrivere la provvigione attesa su {{matched}}?', { matched: nPratiche(p.matched) }),
        message: tr('Mandato: {{v}}\nTotale: {{total}}{{v2}}\nGli importi già scritti non cambiano.', { v: m ? mandateText(m) : ofAgency || (hasPortals ? tr('tutti quelli senza portale') : tr('tutti')), total: fmtEuro(p.total), v2: p.missing > p.matched ? tr('\nSenza un piano corrispondente: {{missing}}, senza modifiche.', { missing: nPratiche(p.missing - p.matched) }) : '' }),
        confirmLabel: tr('Scrivi gli importi')
      });
      if (!ok) return;
      const r = await call(false);
      toast.success(tr('Provvigione attesa scritta su {{matched}} ({{total}}).', { matched: nPratiche(r.matched), total: fmtEuro(r.total) }));
      await onChanged();
    } catch (ex) { toast.error((ex as Error).message); } finally { setApplying(false); }
  };

  const [copyForm, setCopyForm] = useState<{ from: string; to: string } | null>(null);
  const [copyErr, setCopyErr] = useState<Record<string, string>>({});
  const withPlans = mandates.filter((m) => plans.some((p) => p.mandateId === m.id));
  const openCopy = () => {
    setCopyErr({});
    const from = withPlans.find((m) => String(m.id) !== mandate);
    setCopyForm({ from: withPlans.length === 1 && from ? String(from.id) : '', to: mandate });
  };
  const copyPlans = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!copyForm) return;
    setBusy(true); setCopyErr({});
    try {
      const r = await api<{ copied: number; existing: number; otherSuppliers: number }>('/api/commission-plans/copy', { method: 'POST', body: JSON.stringify({ fromMandateId: Number(copyForm.from), toMandateId: Number(copyForm.to) }) });
      setCopyForm(null);
      const text = [
        tr('Importi copiati: {{n}}', { n: r.copied }),
        r.existing > 0 && tr('già presenti: {{n}}', { n: r.existing }),
        r.otherSuppliers > 0 && tr('di fornitori fuori dal mandato: {{n}}', { n: r.otherSuppliers })
      ].filter(Boolean).join(' · ');
      if (r.copied) toast.success(text); else toast.info(text);
      await onChanged();
    } catch (ex) {
      setCopyErr({ [(ex instanceof ApiError && String(ex.data.field || '')) || 'toMandateId']: (ex as Error).message });
    } finally { setBusy(false); }
  };

  const formSuppliers = form ? suppliersOf(form.mandateId) : [];
  // Un importo già scritto per un fornitore ora nascosto si corregge ancora: il suo nome resta scelto
  const kept = form && form.supplierId && !formSuppliers.some((s) => String(s.id) === form.supplierId)
    ? plans.find((p) => String(p.supplierId) === form.supplierId && String(p.mandateId) === form.mandateId) : undefined;
  return (
    <section className={cardClass}>
      <CardHeader
        title={title}
        info={hasPortals ? tr('Importi per i mandati senza portale: compilano la provvigione attesa delle nuove pratiche.') : tr('Importi inseriti a mano: compilano la provvigione attesa delle nuove pratiche.')}
        actions={mandates.length > 0 && (
          <>
            {plans.length > 0 && <ColumnPicker cols={table.cols} />}
            {rows.length > 0 && <Button size="sm" onClick={apply} loading={applying} icon={<Wand2 className="w-3.5 h-3.5" />}>{tr('Applica alle pratiche senza importo')}</Button>}
            {mandates.length > 1 && plans.length > 0 && <Button size="sm" onClick={openCopy} icon={<CopyPlus className="w-3.5 h-3.5" />}>{tr('Copia da un altro mandato')}</Button>}
            <Button size="sm" variant="primary" onClick={newForm} icon={<Plus className="w-3.5 h-3.5" />}>{tr('Nuovo importo')}</Button>
          </>
        )}
      />
      {supplierError && <LoadError message={supplierError} onRetry={loadSuppliers} />}
      <div className="overflow-x-auto">
        {mandates.length === 0 ? (
          <p className="p-4 text-xs text-muted">
            {hasPortals ? tr('Nessun mandato senza portale. I mandati diretti e le agenzie senza portale si aggiungono in') : tr('Nessun mandato: si aggiungono in')} <Link to="/fornitori/mandati" className="font-semibold text-brand underline">{tr('Fornitori e agenzie → Mandati')}</Link>.
          </p>
        ) : (
          <DataTable
            table={table}
            caption={title}
            actionsLabel=""
            rowActions={(p) => (
              <>
                <IconButton onClick={() => fromPlan(p, false)} title={tr('Modifica')} label={tr('Modifica importo {{supplierName}}', { supplierName: p.supplierName })}><Pencil className="w-4 h-4" /></IconButton>
                <IconButton onClick={() => fromPlan(p, true)} title={tr('Duplica')} label={tr('Duplica importo {{supplierName}}', { supplierName: p.supplierName })}><Copy className="w-4 h-4" /></IconButton>
                <IconButton onClick={() => remove(p)} title={tr('Elimina')} label={tr('Elimina importo {{supplierName}}', { supplierName: p.supplierName })} danger><Trash2 className="w-4 h-4" /></IconButton>
              </>
            )}
            empty={plans.length === 0
              ? <EmptyState title={tr('Ancora nessun importo')} description={tr('Aggiungi gli importi concordati per fornitore, offerta o tipo di cliente.')} />
              : <EmptyState title={tr('Nessun importo per l\'agenzia o il mandato scelti')} />}
          />
        )}
        <SidePanel
          open={form != null}
          title={form?.id ? tr('Modifica importo') : tr('Nuovo importo')}
          subtitle={tr('Se più importi vanno bene, vale il più preciso.')}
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
              {supplierError && <div className="col-span-2"><LoadError message={supplierError} onRetry={loadSuppliers} /></div>}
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
                  {kept && <option value={kept.supplierId}>{kept.supplierName}</option>}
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
              <Field label={tr('Offerta')} error={errors.offerName} hint={tr('Vuoto = tutte. Altrimenti scrivi il nome come nella pratica.')} className="col-span-2">
                <Input value={form.offerName} onChange={(e) => set({ offerName: e.target.value })} />
              </Field>
              <Field label={tr('Livello')} info={tr('Il tuo livello si scrive nel mandato: vale l\'importo di quel livello.')} hint={tr('Vuoto = tutti i livelli.')} error={errors.level} className="col-span-2">
                <Input value={form.level} onChange={(e) => set({ level: e.target.value })} placeholder={tr('es. 4,5')} />
              </Field>
              <Field label={tr('Valido dal')} info={tr('Conta la data di stipula della pratica. Senza date l\'importo vale sempre.')} error={errors.validFrom}><Input type="date" value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} /></Field>
              <Field label={tr('Valido fino al')} error={errors.validTo}><Input type="date" value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} /></Field>
                            <Field label={tr('Note')} className="col-span-2"><Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
            </form>
          )}
        </SidePanel>
        <SidePanel
          open={copyForm != null}
          title={tr('Copia da un altro mandato')}
          subtitle={tr('Gli importi già presenti nel mandato di arrivo non cambiano.')}
          onClose={() => setCopyForm(null)}
          footer={
            <>
              <Button onClick={() => setCopyForm(null)} disabled={busy}>{tr('Annulla')}</Button>
              <Button type="submit" form="mandate-plan-copy" variant="primary" loading={busy}>{tr('Copia gli importi')}</Button>
            </>
          }
        >
          {copyForm && (
            <form id="mandate-plan-copy" onSubmit={copyPlans} className="grid gap-3">
              <Field label={tr('Copia da')} error={copyErr.fromMandateId}>
                <Select required value={copyForm.from} onChange={(e) => setCopyForm({ ...copyForm, from: e.target.value })}>
                  <option value="">{tr('— scegli —')}</option>
                  {withPlans.map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
                </Select>
              </Field>
              <Field label={tr('Nel mandato')} error={copyErr.toMandateId}>
                <Select required value={copyForm.to} onChange={(e) => setCopyForm({ ...copyForm, to: e.target.value })}>
                  <option value="">{tr('— scegli —')}</option>
                  {mandates.filter((m) => m.status !== 'CESSATO' && String(m.id) !== copyForm.from).map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
                </Select>
              </Field>
            </form>
          )}
        </SidePanel>
      </div>
    </section>
  );
}

/** Importi scritti a mano che adesso non valgono, da leggere soltanto: chi li ha scritti sa che ci sono ancora e perché non si usano. */
export function SuspendedPlans({ plans, filter }: { plans: ManualPlan[]; filter: PlansFilter }) {
  const canAll = can(useAuth().user, 'mandates.manage');
  const rows = useMemo(() => plans.filter((p) => (!filter.agency || p.affiliation === filter.agency) && (!filter.mandate || String(p.mandateId) === filter.mandate)), [plans, filter]);
  const columns = useMemo(() => manualPlanColumns(canAll), [canAll]);
  const table = useDataTable({ rows, columns, rowKey: (p) => p.id, persistKey: 'mandate-plans-suspended', defaultSort: { key: 'supplier' } });
  if (rows.length === 0) return null;
  const title = tr('Piani scritti a mano, sospesi');
  return (
    <section className={cardClass}>
      <CardHeader title={title} />
      <p className="px-4 pt-3 text-xs text-slate-700">{tr('Questi mandati leggono i piani dal portale, quindi gli importi scritti a mano non si usano. Restano salvi e tornano a valere se il mandato smette di leggere dal portale.')}</p>
      <div className="overflow-x-auto"><DataTable table={table} caption={title} /></div>
    </section>
  );
}
