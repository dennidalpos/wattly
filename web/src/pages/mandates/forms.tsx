import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, can, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ViesCheck } from '../../components/records/ViesCheck';
import { usePortal } from '../../context/PortalContext';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, choiceClass, Field, fieldErrorClass, IconButton, InfoTip, Input, Notice, Select, SidePanel, useFormSnapshot, usePanelClose, useToast } from '../../components/ui';
import { useMandateData, type Agency, type Mandate } from './data';
import { EXAMPLE } from '../../lib/examples';
import { tr } from '../../i18n';

/** Selettore fornitore con inserimento di un fornitore nuovo (disponibile a tutti gli utenti). */
function SupplierPicker({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const { supplierChoices, addSupplier } = useMandateData();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    setErr('');
    try {
      onChange(String((await addSupplier(name)).id));
      setAdding(false);
      setName('');
    } catch (e) { setErr((e as Error).message); }
  };
  if (adding) {
    return (
      <div className="space-y-1">
        <div className="flex gap-1">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }} placeholder={tr('Nome del nuovo fornitore')} aria-label={tr('Nome del nuovo fornitore')} />
          <Button onClick={create} variant="primary">{tr('Aggiungi')}</Button>
          <Button onClick={() => setAdding(false)} aria-label={tr('Annulla')}>×</Button>
        </div>
        {err && <div role="alert" className="text-rose-700">{err}</div>}
      </div>
    );
  }
  return (
    <div className="flex gap-1">
      <Select required value={value} onChange={(e) => onChange(e.target.value)} aria-label={tr('Fornitore')} aria-invalid={error ? true : undefined} aria-describedby={error ? 'mandate-supplier-error' : undefined} className={error ? fieldErrorClass : ''}>
        <option value="">{tr('— scegli —')}</option>
        {supplierChoices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      <Button onClick={() => setAdding(true)} title={tr('Fornitore non in elenco')} className="whitespace-nowrap">{tr('+ Nuovo')}</Button>
    </div>
  );
}

/** Nuovo mandato o modifica, nel pannello laterale. Una nuova agenzia si crea da qui, in un secondo pannello, e resta scelta. */
interface LevelRow { supplierId: string; level: string; validFrom: string }

export function MandatePanel({ m, onClose }: { m: Mandate | null; onClose: () => void }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { agencies, supplierChoices, users, portals, reload } = useMandateData();
  const toast = useToast();
  const [f, setF] = useState({
    userId: String(m?.userId ?? user?.id ?? ''),
    kind: m?.kind ?? 'AGENZIA',
    agencyId: m?.agencyId ? String(m.agencyId) : '',
    supplierId: m?.supplierId ? String(m.supplierId) : '',
    startDate: m?.startDate || '',
    endDate: m?.endDate || '',
    status: m?.status || 'ATTIVO',
    notes: m?.notes || ''
  });
  const [codes, setCodes] = useState<Array<{ supplierId: string; code: string }>>(() => (m?.codes || []).map((c) => ({ supplierId: c.supplierId ? String(c.supplierId) : '', code: c.code })));
  const [levels, setLevels] = useState<LevelRow[]>(() => (m?.levels || []).map((l) => ({ supplierId: l.supplierId ? String(l.supplierId) : '', level: l.level, validFrom: l.validFrom || '' })));
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const [newAgency, setNewAgency] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`mandate-${m?.id ?? 'new'}`, { f, codes, levels });
  const close = usePanelClose(dirty, onClose);
  const agencyKind = f.kind === 'AGENZIA';
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const body = {
        ...f,
        userId: canAll ? Number(f.userId) : undefined,
        codes: codes.filter((c) => c.code.trim()).map((c) => ({ code: c.code.trim(), supplierId: agencyKind && c.supplierId ? Number(c.supplierId) : null })),
        levels: levels.filter((l) => l.level.trim()).map((l) => ({ level: l.level.trim(), supplierId: agencyKind && l.supplierId ? Number(l.supplierId) : null, validFrom: l.validFrom || null }))
      };
      await api(m ? `/api/mandates/${m.id}` : '/api/mandates', { method: m ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      toast.success(tr('Mandato salvato.'));
      onClose();
      await reload();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };
  const agency = agencies.find((a) => String(a.id) === f.agencyId);
  const agencyErr = err?.field === 'agencyId' ? err.text : '';
  const supplierErr = err?.field === 'supplierId' ? err.text : '';
  // Fornitori a cui legare un codice: quelli dell'agenzia (tutti se non indicati); nel mandato diretto il codice vale per il fornitore
  const codeSuppliers = f.kind === 'AGENZIA' ? (agency?.suppliers.length ? agency.suppliers : supplierChoices) : [];
  // Con un portale che manda i dati gli importi arrivano da lì: il livello non serve
  const portal = agencyKind ? portals.find((p) => p.id === agency?.portalId) : undefined;
  const manual = !portal || Boolean(portal.linkOnly);
  const levelErr = err?.field === 'levels' || err?.field === 'level' ? err.text : '';
  const setLevel = (i: number, patch: Partial<LevelRow>) => setLevels((p) => p.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const setCode = (i: number, patch: Partial<{ supplierId: string; code: string }>) => setCodes((p) => p.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <>
      <SidePanel
        open
        width="max-w-lg"
        title={m ? tr('Modifica mandato') : tr('Nuovo mandato')}
        subtitle={m?.label}
        onClose={close}
        footer={
          <>
            <Button onClick={close} disabled={busy}>{tr('Annulla')}</Button>
            <Button type="submit" form="mandate-form" loading={busy} variant="primary">{tr('Salva mandato')}</Button>
          </>
        }
      >
        <form id="mandate-form" onSubmit={save} className="grid grid-cols-2 gap-3 text-xs">
          {canAll && (
            <Field className="col-span-2" label={tr('Agente')}><Select value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </Select>
            </Field>
          )}
          <div className="col-span-2 font-semibold text-slate-600">{tr('Tipo di mandato')}
            <div className="mt-1 flex gap-1">
              {(['AGENZIA', 'DIRETTO'] as const).map((k) => (
                <button type="button" key={k} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}
                  className={`flex-1 ${choiceClass(f.kind === k)}`}>
                  {k === 'AGENZIA' ? tr('Tramite agenzia') : tr('Diretto con fornitore')}
                </button>
              ))}
            </div>
          </div>
          {f.kind === 'AGENZIA' ? (
            <div className="col-span-2 font-semibold text-slate-600">{tr('Agenzia / terzista')}
              <div className="mt-1 flex gap-1">
                <Select required value={f.agencyId} onChange={(e) => setF({ ...f, agencyId: e.target.value })} aria-label={tr('Agenzia / terzista')}
                  aria-invalid={agencyErr ? true : undefined} aria-describedby={agencyErr ? 'mandate-agency-error' : undefined} className={agencyErr ? fieldErrorClass : ''}>
                  <option value="">{tr('— scegli —')}</option>
                  {agencies.filter((a) => a.active || String(a.id) === f.agencyId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
                <Button onClick={() => setNewAgency(true)} aria-haspopup="dialog" className="whitespace-nowrap">{tr('+ Nuova agenzia')}</Button>
              </div>
              {agencyErr && <p id="mandate-agency-error" role="alert" className="mt-1 text-xs text-rose-700 font-medium">{agencyErr}</p>}
              {agency && (
                <div className="mt-1 font-normal text-muted">
                  {tr('Fornitori: {{v}}{{v2}}', { v: agency.suppliers.length ? agency.suppliers.map((s) => s.name).join(', ') : tr('non indicati (tutti selezionabili)'), v2: agency.portalName ? tr(' · Portale: {{portalName}}', { portalName: agency.portalName }) : '' })}
                </div>
              )}
            </div>
          ) : (
            <div className="col-span-2 font-semibold text-slate-600">{tr('Fornitore')}
              <div className="mt-1 font-normal"><SupplierPicker value={f.supplierId} onChange={(v) => setF({ ...f, supplierId: v })} error={supplierErr} /></div>
              {supplierErr && <p id="mandate-supplier-error" role="alert" className="mt-1 text-xs text-rose-700 font-medium">{supplierErr}</p>}
            </div>
          )}
          <div className="col-span-2 font-semibold text-slate-600">{tr('Codici agente / venditore (facoltativi)')}
            <InfoTip about={tr('Codici agente / venditore (facoltativi)')}>{tr('Uno valido per tutto il mandato oppure uno per fornitore.')}</InfoTip>
            <div className="mt-1 space-y-1 font-normal">
              {codes.map((c, i) => (
                <div key={i} className="flex gap-1 items-center">
                  <Input value={c.code} onChange={(e) => setCode(i, { code: e.target.value })} placeholder={EXAMPLE.agente} aria-label={tr('Codice {{i}}', { i: i + 1 })} className="flex-1 min-w-0 font-mono" />
                  {f.kind === 'AGENZIA' && (
                    <Select value={c.supplierId} onChange={(e) => setCode(i, { supplierId: e.target.value })} aria-label={tr('Fornitore del codice {{i}}', { i: i + 1 })} className="flex-1 min-w-0">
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
          {(manual || levels.length > 0) && (
            <div className="col-span-2 font-semibold text-slate-600">{tr('Livello provvigionale (facoltativo)')}
              <InfoTip about={tr('Livello provvigionale (facoltativo)')}>{tr('Sceglie gli importi del piano. Vale per le pratiche firmate dal giorno indicato; quelle già inserite non cambiano.')}</InfoTip>
              <div className="mt-1 space-y-1 font-normal">
                {levels.map((l, i) => (
                  <div key={i} className="flex flex-wrap gap-1 items-center">
                    <Input value={l.level} onChange={(e) => setLevel(i, { level: e.target.value })} placeholder={tr('es. 4,5')} aria-label={tr('Livello {{i}}', { i: i + 1 })} className="w-24" />
                    {agencyKind && (
                      <Select value={l.supplierId} onChange={(e) => setLevel(i, { supplierId: e.target.value })} aria-label={tr('Fornitore del livello {{i}}', { i: i + 1 })} className="flex-1 min-w-[9rem]">
                        <option value="">{tr('Tutti i fornitori del mandato')}</option>
                        {codeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                    )}
                    <span>{tr('dal')}</span>
                    <Input type="date" value={l.validFrom} onChange={(e) => setLevel(i, { validFrom: e.target.value })} aria-label={tr('Livello {{i}}: valido dal', { i: i + 1 })} className="w-36" />
                    <IconButton onClick={() => setLevels((p) => p.filter((_, j) => j !== i))} label={tr('Togli il livello {{i}}', { i: i + 1 })} outlined danger><Trash2 className="w-3.5 h-3.5 text-rose-700" /></IconButton>
                  </div>
                ))}
                {levelErr && <p role="alert" className="text-xs text-rose-700 font-medium">{levelErr}</p>}
                <Button onClick={() => setLevels((p) => [...p, { supplierId: '', level: '', validFrom: '' }])} size="sm"><Plus className="w-3.5 h-3.5" /> {tr('Aggiungi livello')}</Button>
              </div>
            </div>
          )}
          <Field label={tr('Inizio')} error={err?.field === 'startDate' && err.text}><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
          <Field label={tr('Fine')} info={tr('Scadenza del mandato o giorno in cui è cessato. Prima della scadenza compare in Oggi e nello Scadenzario.')} error={err?.field === 'endDate' && err.text}><Input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
          <Field className="col-span-2" label={tr('Stato')}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Mandate['status'] })}>
              <option value="ATTIVO">{tr('Attivo')}</option><option value="SOSPESO">{tr('Sospeso')}</option><option value="CESSATO">{tr('Cessato')}</option>
            </Select>
          </Field>
          <Field className="col-span-2" label={tr('Note (provvigioni concordate, referente…)')}><Input placeholder={EXAMPLE.note} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          {err && !agencyErr && !supplierErr && !levelErr && !['startDate', 'endDate'].includes(err.field) && <div role="alert" className="col-span-2 text-rose-700 font-medium">{err.text}</div>}
        </form>
      </SidePanel>
      {newAgency && <AgencyPanel a={null} onClose={() => setNewAgency(false)} onSaved={(id) => setF((p) => ({ ...p, agencyId: String(id) }))} />}
    </>
  );
}

/** Nuova agenzia o modifica, nel pannello laterale. */
export function AgencyPanel({ a, onClose, onSaved }: { a: Agency | null; onClose: () => void; onSaved?: (id: number) => void }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { supplierChoices, addSupplier, portals, reload } = useMandateData();
  const toast = useToast();
  const [f, setF] = useState({
    name: a?.name || '', partitaIva: a?.partitaIva || '', referente: a?.referente || '', email: a?.email || '', telefono: a?.telefono || '',
    portalId: a?.portalId ? String(a.portalId) : '', notes: a?.notes || '', active: a?.active ?? true
  });
  const [sel, setSel] = useState<Set<number>>(new Set(a?.suppliers.map((s) => s.id) || []));
  const [newSup, setNewSup] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`agency-${a?.id ?? 'new'}`, { f, sel: [...sel].sort((x, y) => x - y), newSup });
  const close = usePanelClose(dirty, onClose);
  const errOf = (k: string) => err?.field === k && err.text;
  const toggle = (id: number) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const addNew = async () => {
    if (!newSup.trim()) return;
    setErr(null);
    try {
      const { id } = await addSupplier(newSup);
      setSel((p) => new Set(p).add(id));
      setNewSup('');
    } catch (e) { setErr({ field: 'supplier', text: (e as Error).message }); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const body: Record<string, unknown> = { ...f, supplierIds: [...sel] };
      if (canAll) body.portalId = f.portalId ? Number(f.portalId) : null; else delete body.portalId;
      const r = await api<{ agency: Agency }>(a ? `/api/mandates/agencies/${a.id}` : '/api/mandates/agencies', { method: a ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      toast.success(tr('Agenzia salvata.'));
      await reload();
      onSaved?.(r.agency.id);
      onClose();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };
  return (
    <SidePanel
      open
      width="max-w-lg"
      title={a ? tr('Modifica agenzia') : tr('Nuova agenzia')}
      subtitle={a?.name}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={busy}>{tr('Annulla')}</Button>
          <Button type="submit" form="agency-form" loading={busy} variant="primary">{tr('Salva agenzia')}</Button>
        </>
      }
    >
      <form id="agency-form" onSubmit={save} className="grid grid-cols-2 gap-3 text-xs">
        <Field className="col-span-2" label={tr('Ragione sociale agenzia / terzista')} error={err?.field === 'name' && err.text}><Input required placeholder={tr('Es. Agenzia Prova Srl')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="col-span-2">
          <div className="font-semibold text-slate-600 mb-1">{tr('Fornitori offerti dall\'agenzia')}</div>
          <div className="flex flex-wrap gap-1.5">
            {supplierChoices.map((s) => (
              <label key={s.id} className={`px-2 py-1 rounded-md border cursor-pointer ${sel.has(s.id) ? 'bg-sky-50 border-sky-400 text-brand-strong font-medium' : 'border-field'}`}>
                <input type="checkbox" className="mr-1" checked={sel.has(s.id)} onChange={() => toggle(s.id)} />{s.name}
              </label>
            ))}
          </div>
          <div className="mt-1.5 flex gap-1">
            <Input value={newSup} onChange={(e) => setNewSup(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addNew(); } }} placeholder={tr('Altro fornitore…')} aria-label={tr('Altro fornitore…')} />
            <Button onClick={addNew}>{tr('Aggiungi')}</Button>
          </div>
          {err?.field === 'supplier' && <p role="alert" className="mt-1 text-rose-700 font-medium">{err.text}</p>}
        </div>
        <Field className="col-span-2" label={tr('Portale o CRM')} hint={canAll ? undefined : tr('Il collegamento al portale lo imposta l\'amministrazione.')}>
          <Select disabled={!canAll} value={f.portalId} onChange={(e) => setF({ ...f, portalId: e.target.value })}>
            <option value="">{tr('Nessun portale (pratiche gestite a mano)')}</option>
            {portals.map((p) => <option key={p.id} value={p.id}>{p.name}{p.linkOnly ? tr(' (solo collegamento)') : ''}{p.active ? '' : tr(' (non attivo)')}</option>)}
          </Select>
        </Field>
        <div>
          <Field label={tr('Partita IVA')} error={errOf('partitaIva')}><Input placeholder={EXAMPLE.partitaIva} value={f.partitaIva} onChange={(e) => setF({ ...f, partitaIva: e.target.value })} /></Field>
          {f.partitaIva.trim() && <ViesCheck value={f.partitaIva} />}
        </div>
        <Field label={tr('Referente')}><Input placeholder={tr('Es. Mario Rossi')} value={f.referente} onChange={(e) => setF({ ...f, referente: e.target.value })} /></Field>
        <Field label={tr('Email')} error={errOf('email')}><Input type="email" placeholder={EXAMPLE.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={tr('Telefono')} error={errOf('telefono')}><Input placeholder={EXAMPLE.telefono} value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} /></Field>
        <Field className="col-span-2" label={tr('Note')}><Input placeholder={EXAMPLE.note} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {a && <Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="col-span-2 font-semibold text-slate-600">{tr('Agenzia attiva')}</Checkbox>}
        {err && !['name', 'supplier', 'partitaIva', 'email', 'telefono'].includes(err.field) && <div role="alert" className="col-span-2 text-rose-700 font-medium">{err.text}</div>}
      </form>
    </SidePanel>
  );
}

export interface PortalAdmin {
  id: number;
  name: string;
  baseUrl: string;
  adapter: string;
  /** Modulo che lo legge, o che lo leggeva: null se non si sa */
  module: string | null;
  active: boolean;
  config: { loginPath?: string; contractPages?: string[]; plansPage?: string; documentsPage?: string; documentSections?: string[] };
  schedule: { enabled: boolean; hour: number };
  accounts: number;
}
export const LINK_ONLY = 'solo-link';
/** Pagine che il modulo di collegamento legge, solo se diverse dalle sue; gli elenchi si scrivono separati da virgola. */
const PAGES = { contractPages: true, plansPage: false, documentsPage: false, documentSections: true } as const;
type PageKey = keyof typeof PAGES;
const pageText = (v?: string | string[]) => (Array.isArray(v) ? v.join(', ') : v || '');

/** Nuovo portale o modifica: tipo, indirizzo e agenzie che lo usano. */
export function PortalPanel({ p, onClose, onSaved }: { p: PortalAdmin | null; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const canMatch = can(user, 'mandates.manage');
  const { readers } = usePortal();
  const { agencies } = useMandateData();
  const toast = useToast();
  const confirm = useConfirm();
  const [f, setF] = useState({
    name: p?.name || '',
    baseUrl: p?.baseUrl || 'https://',
    adapter: p?.adapter || LINK_ONLY,
    active: p?.active ?? true,
    auto: p?.schedule.enabled ?? true,
    hour: p?.schedule.hour ?? 6,
    contractPages: pageText(p?.config.contractPages),
    plansPage: pageText(p?.config.plansPage),
    documentsPage: pageText(p?.config.documentsPage),
    documentSections: pageText(p?.config.documentSections),
    // Un elenco salvato vuoto vuol dire tutte le sezioni; se manca vale quella del modulo
    allSections: p?.config.documentSections?.length === 0
  });
  const [used, setUsed] = useState<number[]>(() => (p ? agencies.filter((a) => a.portalId === p.id).map((a) => a.id) : []));
  // Portale già creato ma abbinamento non riuscito: il secondo tentativo lo aggiorna invece di crearlo di nuovo
  const [savedId, setSavedId] = useState<number | null>(p?.id ?? null);
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`portal-admin-${p?.id ?? 'new'}`, { f, used: [...used].sort((a, b) => a - b) });
  const close = usePanelClose(dirty, () => { if (savedId && !p) onSaved(); onClose(); });
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const errOf = (k: string) => err?.field === k && err.text;
  // La lettura dei dati la dà un modulo per ogni tipo di portale: senza, resta a chi ce l'ha già
  const isOn = (type: string) => readers.some((r) => r.adapter === type);
  const kinds = [...readers, ...(p && p.adapter !== LINK_ONLY && !isOn(p.adapter) ? [{ adapter: p.adapter, name: p.module ?? p.adapter }] : [])];
  const canRead = kinds.length > 0;
  const adapter = canRead ? f.adapter : LINK_ONLY;
  const sync = adapter !== LINK_ONLY;
  /** Una voce vuota non si manda, così vale quella del modulo; una non toccata resta com'è salvata. */
  const pagesToSave = () => {
    const config = { ...p?.config };
    for (const k of Object.keys(PAGES) as PageKey[]) {
      if (f[k] === pageText(p?.config[k])) continue;
      delete config[k];
      const value = PAGES[k] ? list(f[k]) : f[k].trim();
      if (value.length) Object.assign(config, { [k]: value });
    }
    if (f.allSections) config.documentSections = [];
    else if (!config.documentSections?.length) delete config.documentSections;
    return config;
  };
  const siteOf = (url: string) => { try { return new URL(url).origin; } catch { return ''; } };
  const newSite = Boolean(p && p.accounts > 0 && siteOf(f.baseUrl) && siteOf(f.baseUrl) !== siteOf(p.baseUrl));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Senza il modulo il server non lascia tornare alla lettura dei dati
    if (p && p.adapter !== LINK_ONLY && adapter !== p.adapter && !isOn(p.adapter) && !(await confirm({
      title: sync ? tr('Cambiare modulo per "{{name}}"?', { name: p.name }) : tr('Passare "{{name}}" a Solo collegamento?', { name: p.name }),
      message: sync ? tr('Il modulo di prima non è attivo: dopo il salvataggio non potrai tornare a usarlo finché non viene acceso. Le pratiche già lette restano.')
        : tr('Il modulo che legge questo portale non è attivo: dopo il salvataggio non potrai tornare a Lettura dei dati finché non viene acceso. Le pratiche già lette restano.'),
      confirmLabel: sync ? tr('Cambia modulo') : tr('Passa a Solo collegamento'), danger: true
    }))) return;
    setErr(null); setBusy(true);
    const body = {
      name: f.name, baseUrl: f.baseUrl, adapter, active: f.active,
      config: sync ? pagesToSave() : (p?.config || {}),
      ...(sync ? { schedule: { enabled: f.auto, hour: f.hour } } : {})
    };
    try {
      const r = await api<{ id?: number; passwordsRemoved?: number }>(savedId ? `/api/portal/admin/portals/${savedId}` : '/api/portal/admin/portals', { method: savedId ? 'PUT' : 'POST', body: JSON.stringify(body) });
      const id = savedId ?? r.id!;
      setSavedId(id);
      if (canMatch) {
        for (const a of agencies) {
          const want = used.includes(a.id);
          if (want !== (a.portalId === id)) await api(`/api/mandates/agencies/${a.id}`, { method: 'PUT', body: JSON.stringify({ portalId: want ? id : null }) });
        }
      }
      markSaved();
      toast.success(r.passwordsRemoved ? tr('Portale salvato. Password cancellate: {{n}}. Gli agenti le riscrivono in I miei accessi.', { n: r.passwordsRemoved }) : tr('Portale salvato.'));
      onSaved();
      onClose();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };

  const linkText = tr('Tiene l\'indirizzo e apre il portale o il CRM nel browser. Non legge dati e non salva password.');
  return (
    <SidePanel
      open
      width="max-w-lg"
      title={p ? tr('Modifica portale') : tr('Nuovo portale')}
      subtitle={p?.name}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={busy}>{tr('Annulla')}</Button>
          <Button type="submit" form="portal-form" loading={busy} variant="primary">{tr('Salva portale')}</Button>
        </>
      }
    >
      <form id="portal-form" onSubmit={save} className="space-y-4 text-xs">
        {!canRead ? <p className="text-slate-600">{linkText}</p> : <fieldset className="space-y-2">
          <legend className="font-semibold text-slate-600 mb-1">{tr('Che cosa deve fare il gestionale')}</legend>
          {[
            { v: LINK_ONLY, t: tr('Solo collegamento'), d: linkText },
            ...kinds.map((k) => ({ v: k.adapter, t: tr('Lettura dei dati'), d: tr('Entra con l\'accesso di ogni agente e legge stati, provvigioni e moduli. Funziona solo con i portali per cui è fatto il modulo «{{name}}».', { name: k.name }) }))
          ].map((o) => (
            <label key={o.v} className={`flex items-start gap-2 p-2.5 rounded-md border cursor-pointer ${f.adapter === o.v ? 'border-brand bg-sky-50' : 'border-field'}`}>
              <input type="radio" name="portal-adapter" className="mt-0.5" checked={f.adapter === o.v} onChange={() => setF({ ...f, adapter: o.v })} />
              <span><span className="block font-semibold text-slate-900">{o.t}</span><span className="text-slate-600">{o.d}</span></span>
            </label>
          ))}
          {sync && !isOn(adapter) && <Notice tone="warning">{tr('Questo modulo non è attivo: finché non viene acceso in Impostazioni → Moduli gli agenti non possono collegarsi.')}</Notice>}
        </fieldset>}
        {errOf('adapter') && <p role="alert" className="text-rose-700 font-medium">{errOf('adapter')}</p>}
        <Field label={tr('Nome del portale')} error={errOf('name')}><Input required placeholder={tr('Es. CRM Agenzia')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={tr('Indirizzo del portale')} error={errOf('baseUrl')}><Input required placeholder={tr('Es. https://crm.example.com')} value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} /></Field>
        {newSite && <Notice tone="warning">{tr('Con un altro sito le password salvate dagli agenti si cancellano: ognuno riscrive la sua in I miei accessi.')}</Notice>}
        {sync && (
          <fieldset className="space-y-2">
            <legend className="font-semibold text-slate-600 mb-1">{tr('Aggiornamento automatico')}</legend>
            <div className="flex flex-wrap items-center gap-3">
              <Checkbox checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })}>{tr('Una volta al giorno')}</Checkbox>
              <label className="flex items-center gap-2">{tr('dalle ore')}
                <Select disabled={!f.auto} value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} className="w-auto">
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                </Select>
              </label>
            </div>
            <p className="text-muted">{tr('Vale per gli agenti che hanno salvato la password. Se a quell\'ora il server è spento, l\'aggiornamento parte appena si riaccende.')}</p>
          </fieldset>
        )}
        {canMatch && (
          <div>
            <div className="font-semibold text-slate-600 mb-1">{tr('Agenzie che lo usano')}</div>
            {agencies.length === 0 ? <p className="text-muted">{tr('Nessuna agenzia inserita.')}</p> : (
              <div className="flex flex-wrap gap-1.5">
                {agencies.map((a) => (
                  <label key={a.id} className={`px-2 py-1 rounded-md border cursor-pointer ${used.includes(a.id) ? 'bg-sky-50 border-sky-400 text-brand-strong font-medium' : 'border-field'}`}>
                    <input type="checkbox" className="mr-1" checked={used.includes(a.id)} onChange={() => setUsed((u) => (u.includes(a.id) ? u.filter((x) => x !== a.id) : [...u, a.id]))} />
                    {a.name}{a.portalId && a.portalId !== savedId ? tr(' (ora: {{name}})', { name: a.portalName || '' }) : ''}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        {sync && (
          <details>
            <summary className="cursor-pointer font-semibold text-slate-600">{tr('Percorsi avanzati del portale')}</summary>
            <div className="space-y-3 mt-2">
              <p className="text-muted">{tr('Facoltativi: con un campo vuoto vale quello previsto dal modulo di collegamento.')}</p>
              <Field label={tr('Pagine report pratiche (separate da virgola)')}><Input value={f.contractPages} onChange={(e) => setF({ ...f, contractPages: e.target.value })} /></Field>
              <Field label={tr('Pagina piani provvigionali')}><Input value={f.plansPage} onChange={(e) => setF({ ...f, plansPage: e.target.value })} /></Field>
              <Field label={tr('Pagina modulistica')}><Input value={f.documentsPage} onChange={(e) => setF({ ...f, documentsPage: e.target.value })} /></Field>
              <Field label={tr('Sezioni modulistica da scaricare')}><Input disabled={f.allSections} value={f.allSections ? '' : f.documentSections} onChange={(e) => setF({ ...f, documentSections: e.target.value })} /></Field>
              <Checkbox checked={f.allSections} onChange={(e) => setF({ ...f, allSections: e.target.checked })}>{tr('Tutte le sezioni della modulistica')}</Checkbox>
            </div>
          </details>
        )}
        <Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="font-semibold text-slate-600">{tr('Attivo')}</Checkbox>
        {err && !['name', 'baseUrl', 'adapter'].includes(err.field) && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
      </form>
    </SidePanel>
  );
}
