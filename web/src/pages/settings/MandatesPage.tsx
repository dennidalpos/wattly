import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Handshake, Pencil, Plus, Plug, Trash2 } from 'lucide-react';
import { api, can, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../components/ConfirmDialog';
import { Button, DataTable, Field, IconButton, Input, Select, useDataTable, useFormSnapshot, useToast, type DataColumn, CardHeader, InfoTip, cardClass, fieldErrorClass } from '../../components/ui';
import { tr } from '../../i18n';

/**
 * Mandati e agenzie (lotto v7). Ogni agente lavora con uno o più "moduli":
 *  - mandato diretto con un fornitore;
 *  - mandato tramite un'agenzia / terzista, che offre più fornitori e può avere un portale con sincronizzazione.
 */

interface Sup { id: number; name: string; slug: string }
interface MandateCode { id?: number; supplierId: number | null; supplierName?: string | null; code: string; notes?: string | null }
interface Mandate {
  id: number; userId: number; userName: string | null; kind: 'DIRETTO' | 'AGENZIA';
  supplierId: number | null; supplierName: string | null; agencyId: number | null; agencyName: string | null;
  portalId: number | null; portalName: string | null; agentCode: string | null; codes: MandateCode[]; startDate: string | null; endDate: string | null;
  status: 'ATTIVO' | 'SOSPESO' | 'CESSATO'; notes: string | null; label: string; suppliers: Sup[]; contracts: number; plans: number; portalLinked: boolean;
}
interface Agency {
  id: number; name: string; partitaIva: string | null; referente: string | null; email: string | null; telefono: string | null;
  portalId: number | null; portalName: string | null; notes: string | null; active: boolean; createdByName: string | null;
  activeMandates: number; myMandates: number; suppliers: Sup[]; canEdit: boolean;
}
interface PortalOpt { id: number; name: string; active: number }
interface UserOpt { id: number; fullName: string; role: string }

const STATUS_TONE: Record<string, string> = {
  ATTIVO: 'bg-emerald-100 text-emerald-800',
  SOSPESO: 'bg-amber-100 text-amber-800',
  CESSATO: 'bg-slate-200 text-slate-600'
};

/** Selettore fornitore con inserimento di un fornitore nuovo (disponibile a tutti gli utenti). */
function SupplierPicker({ suppliers, value, onChange, onCreated, error }: { suppliers: Sup[]; value: string; onChange: (v: string) => void; onCreated: (s: Sup) => void; error?: string }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    setErr('');
    try {
      const r = await api<{ supplier: Sup }>('/api/suppliers', { method: 'POST', body: JSON.stringify({ name }) });
      onCreated(r.supplier);
      onChange(String(r.supplier.id));
      setAdding(false);
      setName('');
    } catch (e) { setErr((e as Error).message); }
  };
  if (adding) {
    return (
      <div className="space-y-1">
        <div className="flex gap-1">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }} placeholder={tr('Nome del nuovo fornitore')} />
          <Button onClick={create} variant="primary">{tr('Aggiungi')}</Button>
          <Button onClick={() => setAdding(false)}>×</Button>
        </div>
        {err && <div className="text-rose-700">{err}</div>}
      </div>
    );
  }
  return (
    <div className="flex gap-1">
      <Select required value={value} onChange={(e) => onChange(e.target.value)} aria-label={tr('Fornitore')} aria-invalid={error ? true : undefined} aria-describedby={error ? 'mandate-supplier-error' : undefined} className={error ? fieldErrorClass : ''}>
        <option value="">{tr('— scegli —')}</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      <Button onClick={() => setAdding(true)} title={tr('Fornitore non in elenco')} className="whitespace-nowrap">{tr('+ Nuovo')}</Button>
    </div>
  );
}

function MandateForm({
  m, agencies, suppliers, users, canAll, myId, onSaved, onCancel, onSupplierCreated, onNewAgency
}: {
  m: Mandate | null; agencies: Agency[]; suppliers: Sup[]; users: UserOpt[]; canAll: boolean; myId: number;
  onSaved: () => void; onCancel: () => void; onSupplierCreated: (s: Sup) => void; onNewAgency: () => void;
}) {
  const [f, setF] = useState({
    userId: String(m?.userId ?? myId),
    kind: m?.kind ?? 'AGENZIA',
    agencyId: m?.agencyId ? String(m.agencyId) : '',
    supplierId: m?.supplierId ? String(m.supplierId) : '',
    startDate: m?.startDate || '',
    endDate: m?.endDate || '',
    status: m?.status || 'ATTIVO',
    notes: m?.notes || ''
  });
  const [codes, setCodes] = useState<Array<{ supplierId: string; code: string }>>(() => (m?.codes || []).map((c) => ({ supplierId: c.supplierId ? String(c.supplierId) : '', code: c.code })));
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { markSaved } = useFormSnapshot(`mandate-${m?.id ?? 'new'}`, { f, codes });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const body = {
        ...f,
        userId: canAll ? Number(f.userId) : undefined,
        codes: codes.filter((c) => c.code.trim()).map((c) => ({ code: c.code.trim(), supplierId: c.supplierId ? Number(c.supplierId) : null }))
      };
      await api(m ? `/api/mandates/${m.id}` : '/api/mandates', { method: m ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      onSaved();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };
  const agency = agencies.find((a) => String(a.id) === f.agencyId);
  const agencyErr = err?.field === 'agencyId' ? err.text : '';
  const supplierErr = err?.field === 'supplierId' ? err.text : '';
  // Fornitori a cui legare un codice: quelli dell'agenzia (tutti se non indicati); nel mandato diretto il codice vale per il fornitore
  const codeSuppliers = f.kind === 'AGENZIA' ? (agency?.suppliers.length ? agency.suppliers : suppliers) : [];
  const setCode = (i: number, patch: Partial<{ supplierId: string; code: string }>) => setCodes((p) => p.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <form onSubmit={save} className="bg-white border border-brand rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
      {canAll && (
        <Field label={tr('Agente')}><Select value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} >
            {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </Select>
        </Field>
      )}
      <div className="font-bold text-slate-600">{tr('Tipo di mandato')}
        <div className="mt-1 flex gap-1">
          {(['AGENZIA', 'DIRETTO'] as const).map((k) => (
            <button type="button" key={k} onClick={() => setF({ ...f, kind: k })}
              className={`flex-1 px-2 py-2 rounded-lg border font-bold cursor-pointer ${f.kind === k ? 'bg-brand text-white border-brand' : 'border-field bg-white'}`}>
              {k === 'AGENZIA' ? tr('Tramite agenzia') : tr('Diretto con fornitore')}
            </button>
          ))}
        </div>
      </div>
      {f.kind === 'AGENZIA' ? (
        <div className="font-bold text-slate-600 md:col-span-2">{tr('Agenzia / terzista')}
          <div className="mt-1 flex gap-1">
            <Select required value={f.agencyId} onChange={(e) => setF({ ...f, agencyId: e.target.value })} aria-label={tr('Agenzia / terzista')}
              aria-invalid={agencyErr ? true : undefined} aria-describedby={agencyErr ? 'mandate-agency-error' : undefined} className={agencyErr ? fieldErrorClass : ''}>
              <option value="">{tr('— scegli —')}</option>
              {agencies.filter((a) => a.active || String(a.id) === f.agencyId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
            <Button onClick={onNewAgency} className="whitespace-nowrap">{tr('+ Nuova agenzia')}</Button>
          </div>
          {agencyErr && <p id="mandate-agency-error" role="alert" className="mt-1 text-xs text-rose-700 font-semibold">{agencyErr}</p>}
          {agency && (
            <div className="mt-1 font-normal text-muted">
              {tr('Fornitori: {{v}}{{v2}}', { v: agency.suppliers.length ? agency.suppliers.map((s) => s.name).join(', ') : tr('non indicati (tutti selezionabili)'), v2: agency.portalName ? tr(' · Portale: {{portalName}}', { portalName: agency.portalName }) : '' })}
            </div>
          )}
        </div>
      ) : (
        <div className="font-bold text-slate-600 md:col-span-2">{tr('Fornitore')}
          <div className="mt-1 font-normal"><SupplierPicker suppliers={suppliers} value={f.supplierId} onChange={(v) => setF({ ...f, supplierId: v })} onCreated={onSupplierCreated} error={supplierErr} /></div>
          {supplierErr && <p id="mandate-supplier-error" role="alert" className="mt-1 text-xs text-rose-700 font-semibold">{supplierErr}</p>}
        </div>
      )}
      <div className="font-bold text-slate-600 md:col-span-4">{tr('Codici agente / venditore (facoltativi)')}
        <InfoTip about={tr('Codici agente / venditore (facoltativi)')}>{tr('Uno valido per tutto il mandato oppure uno per fornitore.')}</InfoTip>
        <div className="mt-1 space-y-1 font-normal">
          {codes.map((c, i) => (
            <div key={i} className="flex flex-wrap gap-1 items-center">
              <Input value={c.code} onChange={(e) => setCode(i, { code: e.target.value })} placeholder={tr('Codice')} aria-label={tr('Codice {{i}}', { i: i + 1 })} className="max-w-[14rem] font-mono" />
              {f.kind === 'AGENZIA' && (
                <Select value={c.supplierId} onChange={(e) => setCode(i, { supplierId: e.target.value })} aria-label={tr('Fornitore del codice {{i}}', { i: i + 1 })} className="max-w-[16rem]">
                  <option value="">{tr('Tutti i fornitori del mandato')}</option>
                  {codeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              )}
              <IconButton onClick={() => setCodes((p) => p.filter((_, j) => j !== i))} label={tr('Togli il codice {{i}}', { i: i + 1 })} outlined danger><Trash2 className="w-3.5 h-3.5 text-rose-700" /></IconButton>
            </div>
          ))}
          <Button onClick={() => setCodes((p) => [...p, { supplierId: '', code: '' }])} size="sm"><Plus className="w-3.5 h-3.5" /> {tr('Aggiungi codice')}</Button>
        </div>
      </div>
      <Field label={tr('Dal')}><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })}  /></Field>
      <Field label={tr('Al (se cessato)')}><Input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })}  /></Field>
      <Field label={tr('Stato')}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Mandate['status'] })} >
          <option value="ATTIVO">{tr('Attivo')}</option><option value="SOSPESO">{tr('Sospeso')}</option><option value="CESSATO">{tr('Cessato')}</option>
        </Select>
      </Field>
      <Field className="md:col-span-3" label={tr('Note (provvigioni concordate, referente…)')}><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })}  /></Field>
      {err && !agencyErr && !supplierErr && <div role="alert" className="md:col-span-4 text-rose-700">{err.text}</div>}
      <div className="md:col-span-4 flex justify-end gap-2">
        <Button onClick={onCancel}>{tr('Annulla')}</Button>
        <Button type="submit" disabled={busy} variant="primary">{busy ? tr('Salvataggio…') : tr('Salva mandato')}</Button>
      </div>
    </form>
  );
}

function AgencyForm({
  a, suppliers, portals, canAll, onSaved, onCancel, onSupplierCreated
}: { a: Agency | null; suppliers: Sup[]; portals: PortalOpt[]; canAll: boolean; onSaved: (id: number) => void; onCancel: () => void; onSupplierCreated: (s: Sup) => void }) {
  const [f, setF] = useState({
    name: a?.name || '', partitaIva: a?.partitaIva || '', referente: a?.referente || '', email: a?.email || '', telefono: a?.telefono || '',
    portalId: a?.portalId ? String(a.portalId) : '', notes: a?.notes || '', active: a?.active ?? true
  });
  const [sel, setSel] = useState<Set<number>>(new Set(a?.suppliers.map((s) => s.id) || []));
  const [newSup, setNewSup] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const { markSaved } = useFormSnapshot(`agency-${a?.id ?? 'new'}`, { f, sel: [...sel].sort((x, y) => x - y), newSup });
  const toggle = (id: number) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const addSupplier = async () => {
    if (!newSup.trim()) return;
    try {
      const r = await api<{ supplier: Sup }>('/api/suppliers', { method: 'POST', body: JSON.stringify({ name: newSup }) });
      onSupplierCreated(r.supplier);
      setSel((p) => new Set(p).add(r.supplier.id));
      setNewSup('');
    } catch (e) { setErr(fieldErrorOf(e)); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const body: Record<string, unknown> = { ...f, supplierIds: [...sel] };
      if (canAll) body.portalId = f.portalId ? Number(f.portalId) : null; else delete body.portalId;
      const r = await api<{ agency: Agency }>(a ? `/api/mandates/agencies/${a.id}` : '/api/mandates/agencies', { method: a ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      onSaved(r.agency.id);
    } catch (e2) { setErr(fieldErrorOf(e2)); }
  };
  return (
    <form onSubmit={save} className="bg-white border border-brand rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
      <Field className="md:col-span-2" label={tr('Ragione sociale agenzia / terzista')} error={err?.field === 'name' && err.text}><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}  /></Field>
      <Field label={tr('Partita IVA')}><Input value={f.partitaIva} onChange={(e) => setF({ ...f, partitaIva: e.target.value })}  /></Field>
      <Field label={tr('Referente')}><Input value={f.referente} onChange={(e) => setF({ ...f, referente: e.target.value })}  /></Field>
      <Field label={tr('Email')}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })}  /></Field>
      <Field label={tr('Telefono')}><Input value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })}  /></Field>
      <label className="font-bold text-slate-600">{tr('Modulo portale')}
        <Select disabled={!canAll} value={f.portalId} onChange={(e) => setF({ ...f, portalId: e.target.value })} className="mt-1">
          <option value="">{tr('Nessun portale (pratiche gestite a mano)')}</option>
          {portals.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : tr(' (non attivo)')}</option>)}
        </Select>
        {!canAll && <span className="block font-normal text-muted mt-0.5">{tr('Il collegamento al portale lo imposta l\'amministrazione.')}</span>}
      </label>
      <label className="flex items-center gap-2 font-bold text-slate-600 pt-5"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {tr('Agenzia attiva')}</label>
      <div className="md:col-span-4">
        <div className="font-bold text-slate-600 mb-1">{tr('Fornitori offerti dall\'agenzia')}</div>
        <div className="flex flex-wrap gap-1.5">
          {suppliers.map((s) => (
            <label key={s.id} className={`px-2 py-1 rounded-lg border cursor-pointer ${sel.has(s.id) ? 'bg-sky-50 border-sky-400 text-brand-strong font-semibold' : 'border-field'}`}>
              <input type="checkbox" className="mr-1" checked={sel.has(s.id)} onChange={() => toggle(s.id)} />{s.name}
            </label>
          ))}
          <span className="flex gap-1">
            <Input value={newSup} onChange={(e) => setNewSup(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addSupplier(); } }} placeholder={tr('Altro fornitore…')} className="w-40" />
            <Button onClick={addSupplier}>{tr('Aggiungi')}</Button>
          </span>
        </div>
      </div>
      <Field className="md:col-span-4" label={tr('Note')}><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })}  /></Field>
      {err && err.field !== 'name' && <div role="alert" className="md:col-span-4 text-rose-700">{err.text}</div>}
      <div className="md:col-span-4 flex justify-end gap-2">
        <Button onClick={onCancel}>{tr('Annulla')}</Button>
        <Button type="submit" variant="primary">{tr('Salva agenzia')}</Button>
      </div>
    </form>
  );
}

export function MandatesPage() {
  const confirm = useConfirm();
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const [mandates, setMandates] = useState<Mandate[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [portals, setPortals] = useState<PortalOpt[]>([]);
  const [suppliers, setSuppliers] = useState<Sup[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [agentFilter, setAgentFilter] = useState('');
  const [showCeased, setShowCeased] = useState(false);
  const [editM, setEditM] = useState<Mandate | null | 'new'>(null);
  const [editA, setEditA] = useState<Agency | null | 'new'>(null);
  const [err, setErr] = useState('');
  const toast = useToast();

  const load = async () => {
    try {
      const [m, a, s] = await Promise.all([
        api<{ mandates: Mandate[] }>(`/api/mandates${canAll && agentFilter ? `?userId=${agentFilter}` : ''}`),
        api<{ agencies: Agency[]; portals: PortalOpt[] }>('/api/mandates/agencies'),
        api<{ suppliers: Sup[] }>('/api/suppliers')
      ]);
      setMandates(m.mandates);
      setAgencies(a.agencies);
      setPortals(a.portals);
      setSuppliers(s.suppliers);
    } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { load(); }, [agentFilter]);
  useEffect(() => {
    if (canAll) api<{ users: UserOpt[] }>('/api/users/assignable').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, [canAll]);

  const visible = useMemo(() => mandates.filter((m) => showCeased || m.status !== 'CESSATO'), [mandates, showCeased]);
  const addSupplier = (s: Sup) => setSuppliers((p) => (p.some((x) => x.id === s.id) ? p : [...p, s].sort((a, b) => a.name.localeCompare(b.name))));

  const removeMandate = async (m: Mandate) => {
    if (!(await confirm({
      title: tr('Eliminare il mandato "{{label}}"{{v}}?', { label: m.label, v: canAll && m.userName ? tr(' di {{userName}}', { userName: m.userName }) : '' }),
      message: m.plans ? tr('Viene eliminato anche il suo piano provvigionale (importi inseriti: {{plans}}).', { plans: m.plans }) : undefined,
      confirmLabel: tr('Elimina'), danger: true
    }))) return;
    try { await api(`/api/mandates/${m.id}`, { method: 'DELETE' }); await load(); } catch (e) { toast.error((e as Error).message); }
  };
  const removeAgency = async (a: Agency) => {
    if (!(await confirm(tr('Eliminare l\'agenzia "{{name}}"?', { name: a.name })))) return;
    try { await api(`/api/mandates/agencies/${a.id}`, { method: 'DELETE' }); await load(); } catch (e) { toast.error((e as Error).message); }
  };

  // Tabella unica (lotto v13): ordinabile, schede su telefono
  type MCol = 'agent' | 'label' | 'suppliers' | 'code' | 'period' | 'status' | 'modules';
  const mandateColumns: DataColumn<Mandate, MCol>[] = [
    { key: 'agent', label: tr('Agente'), defaultVisible: canAll, className: 'font-semibold', sortValue: (m) => m.userName || '', render: (m) => m.userName },
    {
      key: 'label', label: tr('Mandato'), primary: true, sortValue: (m) => m.label,
      render: (m) => <><div className="font-bold text-slate-900">{m.label}</div><div className="text-muted">{m.kind === 'DIRETTO' ? tr('Mandato diretto') : tr('Tramite agenzia / terzista')}</div></>
    },
    { key: 'suppliers', label: tr('Fornitori'), className: 'max-w-xs', render: (m) => (m.suppliers.length ? m.suppliers.map((s) => s.name).join(', ') : <span className="text-muted">{tr('tutti')}</span>) },
    { key: 'code', label: tr('Codici'), className: 'font-mono', sortValue: (m) => m.agentCode || '', render: (m) => m.agentCode || '—' },
    { key: 'period', label: tr('Periodo'), className: 'whitespace-nowrap', sortValue: (m) => m.startDate || '', render: (m) => <>{m.startDate || '—'}{m.endDate ? ` → ${m.endDate}` : ''}</> },
    { key: 'status', label: tr('Stato'), sortValue: (m) => m.status, render: (m) => <span className={`px-2 py-0.5 rounded font-bold ${STATUS_TONE[m.status]}`}>{tr(m.status)}</span> },
    {
      key: 'modules', label: tr('Moduli'), className: 'space-y-1', sortValue: (m) => m.contracts,
      render: (m) => (
        <>
          <Link to={`/pratiche/scadenze?canale=${encodeURIComponent(m.label)}`} className="block text-brand hover:underline">{tr('{{contracts}} pratiche', { contracts: m.contracts })}</Link>
          {!m.portalId && m.status !== 'CESSATO' && <Link to="/provvigioni" className="block text-brand hover:underline">{m.plans ? tr('Piano provvigionale ({{plans}})', { plans: m.plans }) : tr('Aggiungi il piano provvigionale')}</Link>}
          {m.portalId && (
            m.portalLinked
              ? <span className="flex items-center gap-1 text-emerald-700"><Plug className="w-3.5 h-3.5" /> {tr('Portale collegato')}</span>
              : m.userId === user?.id
                ? <Link to="/impostazioni/portale" className="flex items-center gap-1 text-amber-700 hover:underline"><Plug className="w-3.5 h-3.5" /> {tr('Collega il portale')}</Link>
                : <span className="flex items-center gap-1 text-muted"><Plug className="w-3.5 h-3.5" /> {tr('Portale non collegato')}</span>
          )}
        </>
      )
    }
  ];
  const mandateTable = useDataTable({ rows: visible, columns: mandateColumns, rowKey: (m) => m.id, defaultSort: { key: canAll ? 'agent' : 'label' } });

  if (!user) return null;
  return (
    <div className="space-y-6 text-xs">
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">{err} <button onClick={() => setErr('')} className="ml-2 underline">{tr('chiudi')}</button></div>}

      <section className="space-y-3">
        {editM && (
          <MandateForm
            key={editM === 'new' ? 'new' : editM.id}
            m={editM === 'new' ? null : editM} agencies={agencies} suppliers={suppliers} users={users} canAll={canAll} myId={user.id}
            onSaved={() => { setEditM(null); load(); }} onCancel={() => setEditM(null)} onSupplierCreated={addSupplier}
            onNewAgency={() => setEditA('new')}
          />
        )}
        <div className={`${cardClass} overflow-hidden`}>
          <CardHeader
            icon={<Handshake className="w-4 h-4 text-brand" aria-hidden="true" />}
            title={canAll ? tr('Mandati degli agenti') : tr('I miei mandati')}
            info={tr('Un mandato è diretto con un fornitore oppure tramite un\'agenzia che ne offre più d\'uno. Ogni pratica si collega al mandato con cui è stata firmata.')}
            actions={
              <>
                {canAll && (
                  <Select aria-label={tr('Agente')} value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="w-auto">
                    <option value="">{tr('Tutti gli utenti')}</option>
                    {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                  </Select>
                )}
                <label className="flex items-center gap-1 text-slate-600"><input type="checkbox" checked={showCeased} onChange={(e) => setShowCeased(e.target.checked)} /> {tr('mostra cessati')}</label>
                <Button onClick={() => setEditM('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuovo mandato')}</Button>
              </>
            }
          />
          <DataTable
            table={mandateTable}
            uppercaseHeaders={false}
            caption={tr('Mandati')}
            rowActions={(m) => (
              <>
                <IconButton onClick={() => setEditM(m)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: m.label })}><Pencil className="w-4 h-4" /></IconButton>
                {m.contracts === 0 && <IconButton onClick={() => removeMandate(m)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: m.label })} danger><Trash2 className="w-4 h-4" /></IconButton>}
              </>
            )}
            actionsLabel=""
            empty={<div className="px-3 py-6 text-muted">{tr('Nessun mandato. Aggiungi le agenzie o i fornitori con cui lavori.')}</div>}
          />
        </div>
      </section>

      <section className="space-y-3">
        {editA && (
          <AgencyForm
            key={editA === 'new' ? 'new' : editA.id}
            a={editA === 'new' ? null : editA} suppliers={suppliers} portals={portals} canAll={canAll}
            onSaved={() => { setEditA(null); load(); }} onCancel={() => setEditA(null)} onSupplierCreated={addSupplier}
          />
        )}
        <div className={cardClass}>
          <CardHeader
            icon={<Building2 className="w-4 h-4 text-brand" aria-hidden="true" />}
            title={tr('Agenzie e terzisti')}
            info={tr('Elenco condiviso: un\'agenzia inserita da un agente è disponibile per tutti.')}
            actions={<Button onClick={() => setEditA('new')} variant="outline"><Plus className="w-4 h-4" /> {tr('Nuova agenzia')}</Button>}
          />
          <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
            {agencies.map((a) => (
              <div key={a.id} className={`rounded-lg border border-line p-3 space-y-1.5 ${a.active ? '' : 'opacity-60'}`}>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{a.name}</span>
                  {!a.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-bold">{tr('non attiva')}</span>}
                  {a.portalName && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-brand font-bold flex items-center gap-1"><Plug className="w-3 h-3" />{a.portalName}</span>}
                  <span className="ml-auto text-muted">{tr('{{activeMandates}} mandati{{v}}', { activeMandates: a.activeMandates, v: a.myMandates ? tr(' (anche tuo)') : '' })}</span>
                  {a.canEdit && <IconButton onClick={() => setEditA(a)} label={tr('Modifica')}><Pencil className="w-4 h-4" /></IconButton>}
                  {a.canEdit && a.activeMandates === 0 && <IconButton onClick={() => removeAgency(a)} label={tr('Elimina')} danger><Trash2 className="w-4 h-4" /></IconButton>}
                </div>
                <div className="text-slate-600">{tr('Fornitori:')} {a.suppliers.length ? a.suppliers.map((s) => s.name).join(', ') : <span className="text-muted">{tr('non indicati')}</span>}</div>
                <div className="text-muted">{[a.partitaIva && tr('P.IVA {{partitaIva}}', { partitaIva: a.partitaIva }), a.referente, a.email, a.telefono].filter(Boolean).join(' · ') || '—'}</div>
                {a.notes && <div className="text-muted italic">{a.notes}</div>}
              </div>
            ))}
            {agencies.length === 0 && <div className="text-muted">{tr('Nessuna agenzia inserita.')}</div>}
          </div>
        </div>
      </section>
    </div>
  );
}
