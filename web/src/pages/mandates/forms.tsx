import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, can, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { ViesCheck } from '../../components/records/ViesCheck';
import { Checkbox, Button, choiceClass, Field, fieldErrorClass, IconButton, InfoTip, Input, Select, SidePanel, useFormSnapshot, usePanelClose, useToast } from '../../components/ui';
import { usePortal } from '../../context/PortalContext';
import { useMandateData, type Agency, type Mandate } from './data';
import { EXAMPLE } from '../../lib/examples';
import { tr } from '../../i18n';

/** Selettore fornitore con inserimento di un fornitore nuovo (disponibile a tutti gli utenti). */
function SupplierPicker({ value, current, onChange, error }: { value: string; /** Fornitore già scelto: resta in elenco anche se ora è nascosto */ current?: { id: number | null; name: string | null }; onChange: (v: string) => void; error?: string }) {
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
        {current?.id && !supplierChoices.some((s) => s.id === current.id) && <option value={current.id}>{current.name}</option>}
        {supplierChoices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      <Button onClick={() => setAdding(true)} title={tr('Fornitore non in elenco')} className="whitespace-nowrap">{tr('+ Nuovo')}</Button>
    </div>
  );
}

/** Nuovo mandato o modifica, nel pannello laterale. Una nuova agenzia si crea da qui, in un secondo pannello, e resta scelta. */
interface LevelRow { supplierId: string; level: string; validFrom: string }

export function MandatePanel({ m, defaultSupplierId, onClose }: { m: Mandate | null; defaultSupplierId?: number; onClose: () => void }) {
  const { ownerId } = useAgentView();
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { agencies, supplierChoices, users, portals, reload } = useMandateData();
  const toast = useToast();
  const [f, setF] = useState({
    userId: String(m?.userId ?? ((canAll && ownerId) || user?.id) ?? ''),
    kind: m?.kind ?? (defaultSupplierId ? 'DIRETTO' : 'AGENZIA'),
    agencyId: m?.agencyId ? String(m.agencyId) : '',
    supplierId: m?.supplierId ? String(m.supplierId) : defaultSupplierId ? String(defaultSupplierId) : '',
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
  const codeSuppliers = f.kind === 'AGENZIA' ? (agency && !agency.anySupplier ? agency.suppliers : supplierChoices) : [];
  /** Le scelte di una riga: un fornitore ora nascosto, o che l'agenzia appena scelta non ha, resta scritto con il suo nome. */
  const rowSuppliers = (id: string) => {
    if (!id || codeSuppliers.some((s) => String(s.id) === id)) return codeSuppliers;
    const name = [...(m?.codes ?? []), ...(m?.levels ?? [])].find((x) => String(x.supplierId) === id)?.supplierName
      ?? [...agencies.flatMap((a) => a.suppliers), ...supplierChoices].find((s) => String(s.id) === id)?.name;
    return name ? [...codeSuppliers, { id: Number(id), name }] : codeSuppliers;
  };
  // Con un portale che manda i dati gli importi arrivano da lì: il livello non serve
  const portal = agencyKind ? portals.find((p) => p.id === agency?.portalId) : undefined;
  const manual = !portal;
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
                {m && !users.some((u) => u.id === m.userId) && <option value={m.userId}>{m.userName}</option>}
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
            <div className="col-span-2 font-semibold text-slate-600">{tr('Agenzia')}
              <div className="mt-1 flex gap-1">
                <Select required value={f.agencyId} onChange={(e) => setF({ ...f, agencyId: e.target.value })} aria-label={tr('Agenzia')}
                  aria-invalid={agencyErr ? true : undefined} aria-describedby={agencyErr ? 'mandate-agency-error' : undefined} className={agencyErr ? fieldErrorClass : ''}>
                  <option value="">{tr('— scegli —')}</option>
                  {agencies.filter((a) => a.active || String(a.id) === f.agencyId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
                <Button onClick={() => setNewAgency(true)} aria-haspopup="dialog" className="whitespace-nowrap">{tr('+ Nuova agenzia')}</Button>
              </div>
              {agencyErr && <p id="mandate-agency-error" role="alert" className="mt-1 text-xs text-rose-700 font-medium">{agencyErr}</p>}
              {agency && (
                <div className="mt-1 font-normal text-muted">
                  {tr('Fornitori: {{v}}{{v2}}', { v: agency.suppliers.length ? agency.suppliers.map((s) => s.name).join(', ') : agency.anySupplier ? tr('non indicati (tutti selezionabili)') : '—', v2: agency.portalName ? tr(' · Portale: {{portalName}}', { portalName: agency.portalName }) : '' })}
                </div>
              )}
            </div>
          ) : (
            <div className="col-span-2 font-semibold text-slate-600">{tr('Fornitore')}
              <div className="mt-1 font-normal"><SupplierPicker value={f.supplierId} current={m ? { id: m.supplierId, name: m.supplierName } : undefined} onChange={(v) => setF({ ...f, supplierId: v })} error={supplierErr} /></div>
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
                      {rowSuppliers(c.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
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
                        {rowSuppliers(l.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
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
          <Field label={tr('Fine')} info={tr('Scadenza del mandato o giorno in cui è cessato. Prima della scadenza compare in Oggi e in Scadenze.')} error={err?.field === 'endDate' && err.text}><Input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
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
  const { hasPortals } = usePortal();
  const toast = useToast();
  const [f, setF] = useState({
    name: a?.name || '', partitaIva: a?.partitaIva || '', referente: a?.referente || '', email: a?.email || '', telefono: a?.telefono || '', website: a?.website || '',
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
  const addNew = async (): Promise<number | null> => {
    if (!newSup.trim()) return null;
    setErr(null);
    try {
      const { id } = await addSupplier(newSup);
      setSel((p) => new Set(p).add(id));
      setNewSup('');
      return id;
    } catch (e) { setErr({ field: 'supplier', text: (e as Error).message }); return null; }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const supplierIds = [...sel];
      // Un fornitore scritto senza premere «Aggiungi» fa parte dell'agenzia come gli altri
      if (newSup.trim()) {
        const id = await addNew();
        if (id == null) return;
        if (!supplierIds.includes(id)) supplierIds.push(id);
      }
      const body: Record<string, unknown> = { ...f, supplierIds };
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
      <form id="agency-form" onSubmit={save} className="campi-scritti grid grid-cols-2 gap-3 text-xs">
        <Field className="col-span-2" label={tr('Ragione sociale dell\'agenzia')} error={err?.field === 'name' && err.text}><Input required placeholder={tr('Es. Agenzia Prova Srl')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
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
        {hasPortals && <Field className="col-span-2" label={tr('Portale')} hint={canAll ? undefined : tr('Il collegamento al portale lo imposta l\'amministrazione.')}>
          <Select disabled={!canAll} value={f.portalId} onChange={(e) => setF({ ...f, portalId: e.target.value })}>
            <option value="">{tr('Nessun portale (pratiche gestite a mano)')}</option>
            {portals.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : tr(' (non attivo)')}</option>)}
          </Select>
        </Field>}
        <div>
          <Field label={tr('Partita IVA')} error={errOf('partitaIva')}><Input placeholder={EXAMPLE.partitaIva} value={f.partitaIva} onChange={(e) => setF({ ...f, partitaIva: e.target.value })} /></Field>
          {f.partitaIva.trim() && <ViesCheck value={f.partitaIva} />}
        </div>
        <Field label={tr('Referente')}><Input placeholder={tr('Es. Mario Rossi')} value={f.referente} onChange={(e) => setF({ ...f, referente: e.target.value })} /></Field>
        <Field label={tr('Email')} error={errOf('email')}><Input type="email" placeholder={EXAMPLE.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={tr('Telefono')} error={errOf('telefono')}><Input placeholder={EXAMPLE.telefono} value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} /></Field>
        <Field className="col-span-2" label={tr('Sito web')} info={tr('Il sito o il CRM dell\'agenzia: si apre dall\'elenco, in una nuova scheda.')} error={errOf('website')}><Input type="text" inputMode="url" className="come-scritto" placeholder={tr('Es. https://www.example.com')} value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
        <Field className="col-span-2" label={tr('Note')}><Input placeholder={EXAMPLE.note} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {a && <Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="col-span-2 font-semibold text-slate-600">{tr('Agenzia attiva')}</Checkbox>}
        {err && !['name', 'supplier', 'partitaIva', 'email', 'telefono', 'website'].includes(err.field) && <div role="alert" className="col-span-2 text-rose-700 font-medium">{err.text}</div>}
      </form>
    </SidePanel>
  );
}
