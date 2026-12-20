import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Handshake, Pencil, Plus, Plug, Trash2 } from 'lucide-react';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../components/ConfirmDialog';
import { DataTable, useDataTable, useFormSnapshot, useToast, type DataColumn } from '../../components/ui';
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

const input = 'w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-sky-500 outline-none';
const STATUS_TONE: Record<string, string> = {
  ATTIVO: 'bg-emerald-100 text-emerald-800',
  SOSPESO: 'bg-amber-100 text-amber-800',
  CESSATO: 'bg-slate-200 text-slate-600'
};

/** Selettore fornitore con inserimento di un fornitore nuovo (disponibile a tutti gli utenti). */
function SupplierPicker({ suppliers, value, onChange, onCreated }: { suppliers: Sup[]; value: string; onChange: (v: string) => void; onCreated: (s: Sup) => void }) {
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
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Nome del nuovo fornitore')} className={input} />
          <button type="button" onClick={create} className="px-2.5 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{tr('Aggiungi')}</button>
          <button type="button" onClick={() => setAdding(false)} className="px-2 rounded-lg border border-slate-300 cursor-pointer">×</button>
        </div>
        {err && <div className="text-rose-700">{err}</div>}
      </div>
    );
  }
  return (
    <div className="flex gap-1">
      <select required value={value} onChange={(e) => onChange(e.target.value)} className={input}>
        <option value="">{tr('— scegli —')}</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button type="button" onClick={() => setAdding(true)} title={tr('Fornitore non in elenco')} className="px-2 rounded-lg border border-slate-300 whitespace-nowrap cursor-pointer">{tr('+ Nuovo')}</button>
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
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { markSaved } = useFormSnapshot(`mandate-${m?.id ?? 'new'}`, { f, codes });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const body = {
        ...f,
        userId: canAll ? Number(f.userId) : undefined,
        codes: codes.filter((c) => c.code.trim()).map((c) => ({ code: c.code.trim(), supplierId: c.supplierId ? Number(c.supplierId) : null }))
      };
      await api(m ? `/api/mandates/${m.id}` : '/api/mandates', { method: m ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      onSaved();
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };
  const agency = agencies.find((a) => String(a.id) === f.agencyId);
  // Fornitori a cui legare un codice: quelli dell'agenzia (tutti se non indicati); nel mandato diretto il codice vale per il fornitore
  const codeSuppliers = f.kind === 'AGENZIA' ? (agency?.suppliers.length ? agency.suppliers : suppliers) : [];
  const setCode = (i: number, patch: Partial<{ supplierId: string; code: string }>) => setCodes((p) => p.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <form onSubmit={save} className="bg-white border border-sky-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
      {canAll && (
        <label className="font-bold text-slate-600">{tr('Agente')}
          <select value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} className={`${input} mt-1 font-normal`}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </select>
        </label>
      )}
      <div className="font-bold text-slate-600">{tr('Tipo di mandato')}
        <div className="mt-1 flex gap-1">
          {(['AGENZIA', 'DIRETTO'] as const).map((k) => (
            <button type="button" key={k} onClick={() => setF({ ...f, kind: k })}
              className={`flex-1 px-2 py-2 rounded-lg border font-bold cursor-pointer ${f.kind === k ? 'bg-sky-800 text-white border-sky-800' : 'border-slate-300 bg-white'}`}>
              {k === 'AGENZIA' ? tr('Tramite agenzia') : tr('Diretto con fornitore')}
            </button>
          ))}
        </div>
      </div>
      {f.kind === 'AGENZIA' ? (
        <div className="font-bold text-slate-600 md:col-span-2">{tr('Agenzia / terzista')}
          <div className="mt-1 flex gap-1">
            <select required value={f.agencyId} onChange={(e) => setF({ ...f, agencyId: e.target.value })} className={`${input} font-normal`}>
              <option value="">{tr('— scegli —')}</option>
              {agencies.filter((a) => a.active || String(a.id) === f.agencyId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button type="button" onClick={onNewAgency} className="px-2 rounded-lg border border-slate-300 whitespace-nowrap cursor-pointer">{tr('+ Nuova agenzia')}</button>
          </div>
          {agency && (
            <div className="mt-1 font-normal text-slate-500">
              {tr('Fornitori: {{v}}{{v2}}', { v: agency.suppliers.length ? agency.suppliers.map((s) => s.name).join(', ') : tr('non indicati (tutti selezionabili)'), v2: agency.portalName ? tr(' · Portale: {{portalName}}', { portalName: agency.portalName }) : '' })}
            </div>
          )}
        </div>
      ) : (
        <div className="font-bold text-slate-600 md:col-span-2">{tr('Fornitore')}
          <div className="mt-1 font-normal"><SupplierPicker suppliers={suppliers} value={f.supplierId} onChange={(v) => setF({ ...f, supplierId: v })} onCreated={onSupplierCreated} /></div>
        </div>
      )}
      <div className="font-bold text-slate-600 md:col-span-4">{tr('Codici agente / venditore')}
        <span className="font-normal text-slate-500"> {tr('· facoltativi: nessuno, uno valido per tutto il mandato o uno per fornitore')}</span>
        <div className="mt-1 space-y-1 font-normal">
          {codes.map((c, i) => (
            <div key={i} className="flex flex-wrap gap-1 items-center">
              <input value={c.code} onChange={(e) => setCode(i, { code: e.target.value })} placeholder={tr('Codice')} aria-label={tr('Codice {{i}}', { i: i + 1 })} className={`${input} max-w-[14rem] font-mono`} />
              {f.kind === 'AGENZIA' && (
                <select value={c.supplierId} onChange={(e) => setCode(i, { supplierId: e.target.value })} aria-label={tr('Fornitore del codice {{i}}', { i: i + 1 })} className={`${input} max-w-[16rem]`}>
                  <option value="">{tr('Tutti i fornitori del mandato')}</option>
                  {codeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              <button type="button" onClick={() => setCodes((p) => p.filter((_, j) => j !== i))} aria-label={tr('Togli il codice {{i}}', { i: i + 1 })} className="p-2 rounded-lg border border-slate-300 hover:bg-rose-50 cursor-pointer"><Trash2 className="w-3.5 h-3.5 text-rose-700" /></button>
            </div>
          ))}
          <button type="button" onClick={() => setCodes((p) => [...p, { supplierId: '', code: '' }])} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer"><Plus className="w-3.5 h-3.5" /> {tr('Aggiungi codice')}</button>
        </div>
      </div>
      <label className="font-bold text-slate-600">{tr('Dal')}<input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Al (se cessato)')}<input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Stato')}
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Mandate['status'] })} className={`${input} mt-1 font-normal`}>
          <option value="ATTIVO">{tr('Attivo')}</option><option value="SOSPESO">{tr('Sospeso')}</option><option value="CESSATO">{tr('Cessato')}</option>
        </select>
      </label>
      <label className="font-bold text-slate-600 md:col-span-3">{tr('Note (provvigioni concordate, referente…)')}<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      {err && <div className="md:col-span-4 text-rose-700">{err}</div>}
      <div className="md:col-span-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-3 py-2 rounded-lg border border-slate-300 cursor-pointer">{tr('Annulla')}</button>
        <button disabled={busy} className="px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{busy ? tr('Salvataggio…') : tr('Salva mandato')}</button>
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
  const [err, setErr] = useState('');
  const { markSaved } = useFormSnapshot(`agency-${a?.id ?? 'new'}`, { f, sel: [...sel].sort((x, y) => x - y), newSup });
  const toggle = (id: number) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const addSupplier = async () => {
    if (!newSup.trim()) return;
    try {
      const r = await api<{ supplier: Sup }>('/api/suppliers', { method: 'POST', body: JSON.stringify({ name: newSup }) });
      onSupplierCreated(r.supplier);
      setSel((p) => new Set(p).add(r.supplier.id));
      setNewSup('');
    } catch (e) { setErr((e as Error).message); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const body: Record<string, unknown> = { ...f, supplierIds: [...sel] };
      if (canAll) body.portalId = f.portalId ? Number(f.portalId) : null; else delete body.portalId;
      const r = await api<{ agency: Agency }>(a ? `/api/mandates/agencies/${a.id}` : '/api/mandates/agencies', { method: a ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      onSaved(r.agency.id);
    } catch (e2) { setErr((e2 as Error).message); }
  };
  return (
    <form onSubmit={save} className="bg-white border border-sky-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
      <label className="font-bold text-slate-600 md:col-span-2">{tr('Ragione sociale agenzia / terzista')}<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Partita IVA')}<input value={f.partitaIva} onChange={(e) => setF({ ...f, partitaIva: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Referente')}<input value={f.referente} onChange={(e) => setF({ ...f, referente: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Email')}<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Telefono')}<input value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      <label className="font-bold text-slate-600">{tr('Modulo portale')}
        <select disabled={!canAll} value={f.portalId} onChange={(e) => setF({ ...f, portalId: e.target.value })} className={`${input} mt-1 font-normal disabled:bg-slate-100`}>
          <option value="">{tr('Nessun portale (pratiche gestite a mano)')}</option>
          {portals.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : tr(' (non attivo)')}</option>)}
        </select>
        {!canAll && <span className="block font-normal text-slate-500 mt-0.5">{tr('Il collegamento al portale lo imposta l\'amministrazione.')}</span>}
      </label>
      <label className="flex items-center gap-2 font-bold text-slate-600 pt-5"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {tr('Agenzia attiva')}</label>
      <div className="md:col-span-4">
        <div className="font-bold text-slate-600 mb-1">{tr('Fornitori offerti dall\'agenzia')}</div>
        <div className="flex flex-wrap gap-1.5">
          {suppliers.map((s) => (
            <label key={s.id} className={`px-2 py-1 rounded-lg border cursor-pointer ${sel.has(s.id) ? 'bg-sky-50 border-sky-400 text-sky-900 font-semibold' : 'border-slate-300'}`}>
              <input type="checkbox" className="mr-1" checked={sel.has(s.id)} onChange={() => toggle(s.id)} />{s.name}
            </label>
          ))}
          <span className="flex gap-1">
            <input value={newSup} onChange={(e) => setNewSup(e.target.value)} placeholder={tr('Altro fornitore…')} className="px-2 py-1 border border-slate-300 rounded-lg w-40" />
            <button type="button" onClick={addSupplier} className="px-2 rounded-lg border border-slate-300 cursor-pointer">{tr('Aggiungi')}</button>
          </span>
        </div>
      </div>
      <label className="font-bold text-slate-600 md:col-span-4">{tr('Note')}<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className={`${input} mt-1 font-normal`} /></label>
      {err && <div className="md:col-span-4 text-rose-700">{err}</div>}
      <div className="md:col-span-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-3 py-2 rounded-lg border border-slate-300 cursor-pointer">{tr('Annulla')}</button>
        <button className="px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{tr('Salva agenzia')}</button>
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
      render: (m) => <><div className="font-bold text-slate-900">{m.label}</div><div className="text-slate-500">{m.kind === 'DIRETTO' ? tr('Mandato diretto') : tr('Tramite agenzia / terzista')}</div></>
    },
    { key: 'suppliers', label: tr('Fornitori'), className: 'max-w-xs', render: (m) => (m.suppliers.length ? m.suppliers.map((s) => s.name).join(', ') : <span className="text-slate-400">{tr('tutti')}</span>) },
    { key: 'code', label: tr('Codici'), className: 'font-mono', sortValue: (m) => m.agentCode || '', render: (m) => m.agentCode || '—' },
    { key: 'period', label: tr('Periodo'), className: 'whitespace-nowrap', sortValue: (m) => m.startDate || '', render: (m) => <>{m.startDate || '—'}{m.endDate ? ` → ${m.endDate}` : ''}</> },
    { key: 'status', label: tr('Stato'), sortValue: (m) => m.status, render: (m) => <span className={`px-2 py-0.5 rounded font-bold ${STATUS_TONE[m.status]}`}>{tr(m.status)}</span> },
    {
      key: 'modules', label: tr('Moduli'), className: 'space-y-1', sortValue: (m) => m.contracts,
      render: (m) => (
        <>
          <Link to={`/pratiche/scadenze?canale=${encodeURIComponent(m.label)}`} className="block text-sky-800 hover:underline">{tr('{{contracts}} pratiche', { contracts: m.contracts })}</Link>
          {!m.portalId && m.status !== 'CESSATO' && <Link to="/provvigioni" className="block text-sky-800 hover:underline">{m.plans ? tr('Piano provvigionale ({{plans}})', { plans: m.plans }) : tr('Aggiungi il piano provvigionale')}</Link>}
          {m.portalId && (
            m.portalLinked
              ? <span className="flex items-center gap-1 text-emerald-700"><Plug className="w-3.5 h-3.5" /> {tr('Portale collegato')}</span>
              : m.userId === user?.id
                ? <Link to="/impostazioni/portale" className="flex items-center gap-1 text-amber-700 hover:underline"><Plug className="w-3.5 h-3.5" /> {tr('Collega il portale')}</Link>
                : <span className="flex items-center gap-1 text-slate-500"><Plug className="w-3.5 h-3.5" /> {tr('Portale non collegato')}</span>
          )}
        </>
      )
    }
  ];
  const mandateTable = useDataTable({ rows: visible, columns: mandateColumns, rowKey: (m) => m.id, defaultSort: { key: canAll ? 'agent' : 'label' } });

  if (!user) return null;
  return (
    <div className="space-y-6 text-xs">
      <p className="text-slate-500 text-sm">
        {tr('Ogni agente lavora con uno o più mandati:')} <b>{tr('diretti')}</b> {tr('con un fornitore oppure')} <b>{tr('tramite un\'agenzia / terzista')}</b> {tr('che offre più fornitori. Le pratiche si collegano al mandato con cui sono state firmate; se l\'agenzia ha un portale, la sincronizzazione porta le pratiche nel mandato giusto.')}
      </p>
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">{err} <button onClick={() => setErr('')} className="ml-2 underline">{tr('chiudi')}</button></div>}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold text-slate-800 text-sm flex items-center gap-1.5"><Handshake className="w-4 h-4 text-sky-700" />{canAll ? tr('Mandati degli agenti') : tr('I miei mandati')}</h3>
          {canAll && (
            <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5">
              <option value="">{tr('Tutti gli utenti')}</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </select>
          )}
          <label className="flex items-center gap-1 text-slate-600"><input type="checkbox" checked={showCeased} onChange={(e) => setShowCeased(e.target.checked)} /> {tr('mostra cessati')}</label>
          <button onClick={() => setEditM('new')} className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer"><Plus className="w-4 h-4" /> {tr('Nuovo mandato')}</button>
        </div>
        {editM && (
          <MandateForm
            key={editM === 'new' ? 'new' : editM.id}
            m={editM === 'new' ? null : editM} agencies={agencies} suppliers={suppliers} users={users} canAll={canAll} myId={user.id}
            onSaved={() => { setEditM(null); load(); }} onCancel={() => setEditM(null)} onSupplierCreated={addSupplier}
            onNewAgency={() => setEditA('new')}
          />
        )}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <DataTable
            table={mandateTable}
            uppercaseHeaders={false}
            caption={tr('Mandati')}
            rowActions={(m) => (
              <>
                <button type="button" onClick={() => setEditM(m)} title={tr('Modifica')} aria-label={tr('Modifica {{label}}', { label: m.label })} className="p-1 text-slate-500 hover:text-sky-700 cursor-pointer"><Pencil className="w-4 h-4" /></button>
                {m.contracts === 0 && <button type="button" onClick={() => removeMandate(m)} title={tr('Elimina')} aria-label={tr('Elimina {{label}}', { label: m.label })} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>}
              </>
            )}
            actionsLabel=""
            empty={<div className="px-3 py-6 text-slate-400">{tr('Nessun mandato. Aggiungi i rapporti con cui lavori: agenzie / terzisti o fornitori diretti.')}</div>}
          />
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="font-bold text-slate-800 text-sm flex items-center gap-1.5"><Building2 className="w-4 h-4 text-sky-700" />{tr('Agenzie e terzisti')}</h3>
          <span className="text-slate-500">{tr('elenco condiviso: un\'agenzia inserita da un agente è disponibile anche per gli altri')}</span>
          <button onClick={() => setEditA('new')} className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-800 text-sky-800 font-bold cursor-pointer"><Plus className="w-4 h-4" /> {tr('Nuova agenzia')}</button>
        </div>
        {editA && (
          <AgencyForm
            key={editA === 'new' ? 'new' : editA.id}
            a={editA === 'new' ? null : editA} suppliers={suppliers} portals={portals} canAll={canAll}
            onSaved={() => { setEditA(null); load(); }} onCancel={() => setEditA(null)} onSupplierCreated={addSupplier}
          />
        )}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {agencies.map((a) => (
            <div key={a.id} className={`bg-white rounded-xl border p-3 space-y-1.5 ${a.active ? 'border-slate-200' : 'border-slate-200 opacity-60'}`}>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-slate-900">{a.name}</span>
                {!a.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-bold">{tr('non attiva')}</span>}
                {a.portalName && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold flex items-center gap-1"><Plug className="w-3 h-3" />{a.portalName}</span>}
                <span className="ml-auto text-slate-500">{tr('{{activeMandates}} mandati{{v}}', { activeMandates: a.activeMandates, v: a.myMandates ? tr(' (anche tuo)') : '' })}</span>
                {a.canEdit && <button onClick={() => setEditA(a)} title={tr('Modifica')} className="p-1 text-slate-500 hover:text-sky-700 cursor-pointer"><Pencil className="w-4 h-4" /></button>}
                {a.canEdit && a.activeMandates === 0 && <button onClick={() => removeAgency(a)} title={tr('Elimina')} className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>}
              </div>
              <div className="text-slate-600">{tr('Fornitori:')} {a.suppliers.length ? a.suppliers.map((s) => s.name).join(', ') : <span className="text-slate-400">{tr('non indicati')}</span>}</div>
              <div className="text-slate-500">{[a.partitaIva && tr('P.IVA {{partitaIva}}', { partitaIva: a.partitaIva }), a.referente, a.email, a.telefono].filter(Boolean).join(' · ') || '—'}</div>
              {a.notes && <div className="text-slate-500 italic">{a.notes}</div>}
            </div>
          ))}
          {agencies.length === 0 && <div className="text-slate-400">{tr('Nessuna agenzia inserita.')}</div>}
        </div>
      </section>
    </div>
  );
}
