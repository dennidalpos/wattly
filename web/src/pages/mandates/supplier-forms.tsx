import React, { useState } from 'react';
import { onlyDifferences, RULE_FIELDS, withDifferences, type RuleField, type RuleSectionKey } from '@shared/supplier-rule-fields';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { EmailLink, PhoneLinks } from '../../components/records/ContactLinks';
import { reloadSupplierLogos } from '../../components/suppliers/SupplierLogo';
import { ViesCheck } from '../../components/records/ViesCheck';
import { Button, Checkbox, Field, Input, Select, SidePanel, Textarea, useFormSnapshot, usePanelClose, useToast } from '../../components/ui';
import { affiliationName, type SupplierAffiliation } from '../../lib/affiliations';
import { EXAMPLE } from '../../lib/examples';
import { RULE_LABELS, RULE_SECTION_TITLES, ruleText, ruleValueLabel } from '../../lib/supplier-rules';
import { tr } from '../../i18n';

type Rules = Record<string, unknown>;
export interface SupplierForm {
  id: number;
  name: string;
  partitaIva: string | null;
  referente: string | null;
  email: string | null;
  pec: string | null;
  telefono: string | null;
  legalName: string | null;
  website: string | null;
  address: string | null;
  customerContacts: string | null;
  commodities: 'POWER' | 'GAS' | 'DUAL' | null;
  isActive: boolean;
  notes: string | null;
  rules: Rules;
  /** Impronta delle regole lette: si rimanda salvando */
  rulesVersion: string;
}

/** Nuovo fornitore o dati di quello scelto. */
export function SupplierPanel({ s, onClose, onSaved }: { s: SupplierForm | null; onClose: () => void; /** `slug` = nome breve del fornitore salvato */ onSaved: (slug: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: s?.name || '',
    partitaIva: s?.partitaIva || '',
    legalName: s?.legalName || '',
    website: s?.website || '',
    address: s?.address || '',
    customerContacts: s?.customerContacts || '',
    commodities: (s?.commodities || '') as '' | 'POWER' | 'GAS' | 'DUAL',
    isActive: s ? s.isActive !== false : true,
    referente: s?.referente || '',
    email: s?.email || '',
    pec: s?.pec || '',
    telefono: s?.telefono || '',
    notes: s?.notes || ''
  });
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`supplier-${s?.id ?? 'new'}`, f);
  const close = usePanelClose(dirty, onClose);
  const errOf = (k: string) => err?.field === k && err.text;
  const input = (k: 'partitaIva' | 'legalName' | 'website' | 'address' | 'customerContacts' | 'referente' | 'email' | 'pec' | 'telefono', placeholder: string) => (
    <Input placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api<{ supplier: { slug: string }; existing?: boolean }>(s ? `/api/suppliers/${s.id}` : '/api/suppliers', { method: s ? 'PUT' : 'POST', body: JSON.stringify(f) });
      if (r.existing) { setErr({ field: 'name', text: tr('Questo fornitore c\'è già.') }); return; }
      markSaved();
      toast.success(tr('Fornitore salvato.'));
      onSaved(r.supplier.slug);
      onClose();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };
  return (
    <SidePanel open title={s ? tr('Dati del fornitore') : tr('Nuovo fornitore')} subtitle={s?.name} onClose={close}
      footer={<><Button onClick={close} disabled={busy}>{tr('Annulla')}</Button><Button type="submit" form="supplier-form" variant="primary" loading={busy}>{tr('Salva fornitore')}</Button></>}>
      <form id="supplier-form" onSubmit={save} className="campi-scritti grid grid-cols-2 gap-3 text-xs">
        <Field className="col-span-2" label={tr('Nome del fornitore')} error={errOf('name')} hint={s ? tr('Il nome nuovo compare anche nelle pratiche collegate.') : undefined}><Input required minLength={2} placeholder={EXAMPLE.fornitore} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field className="col-span-2" label={tr('Ragione sociale ufficiale')} error={errOf('legalName')}>{input('legalName', tr('Es. Società Vendita Energia S.p.A.'))}</Field>
        <div className="col-span-2">
          <Field label={tr('Partita IVA')} error={errOf('partitaIva')}>{input('partitaIva', EXAMPLE.partitaIva)}</Field>
          {f.partitaIva.trim() && <ViesCheck value={f.partitaIva} />}
        </div>
        <Field label={tr('Fornitura')} error={errOf('commodities')}>
          <Select value={f.commodities} onChange={(e) => setF({ ...f, commodities: e.target.value as typeof f.commodities })}>
            <option value="">{tr('Non indicata')}</option>
            <option value="POWER">{tr('Luce')}</option>
            <option value="GAS">{tr('Gas')}</option>
            <option value="DUAL">{tr('Luce e Gas')}</option>
          </Select>
        </Field>
        <Field label={tr('Sito web')} error={errOf('website')}>{input('website', 'https://www.esempio.it')}</Field>
        <Field className="col-span-2" label={tr('Sede legale')} error={errOf('address')}>{input('address', tr('Via, CAP, Comune'))}</Field>
        <Field className="col-span-2" label={tr('Contatti clienti')} error={errOf('customerContacts')}>{input('customerContacts', tr('Numero verde o recapiti ufficiali'))}</Field>
        <Field label={tr('Referente')} error={errOf('referente')}>{input('referente', tr('Es. Mario Rossi'))}</Field>
        <Field label={tr('Telefono')} error={errOf('telefono')}>{input('telefono', EXAMPLE.telefono)}</Field>
        <Field label={tr('Email')} error={errOf('email')}>{input('email', EXAMPLE.email)}</Field>
        <Field label={tr('PEC')} error={errOf('pec')}>{input('pec', EXAMPLE.pec)}</Field>
        <div className="col-span-2">
          <Checkbox checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })}>{tr('Fornitore trattato (attivo nei selettori)')}</Checkbox>
        </div>
        <Field className="col-span-2" label={tr('Note')}><Textarea rows={3} placeholder={EXAMPLE.note} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {!s && <p className="col-span-2 text-muted">{tr('Un fornitore nuovo nasce senza limiti: le sue regole si scrivono nella sua pagina, con «Modifica regole».')}</p>}
        {err && !['name', 'partitaIva', 'legalName', 'website', 'address', 'customerContacts', 'commodities', 'referente', 'telefono', 'email', 'pec'].includes(err.field) && <p role="alert" className="col-span-2 text-rose-700 font-medium">{err.text}</p>}
      </form>
    </SidePanel>
  );
}

const SECTIONS = Object.entries(RULE_FIELDS) as Array<[RuleSectionKey, Record<string, RuleField>]>;
/** Gli elenchi liberi si scrivono in un campo di testo: qui restano testo finché non si salva. */
const toForm = (rules: Rules): Rules => Object.fromEntries(SECTIONS.flatMap(([, fields]) => Object.entries(fields).map(([k, field]) => {
  const v = rules[k];
  return [k, field.kind === 'list' ? (Array.isArray(v) ? v.join(field.comma ? ', ' : '\n') : '') : field.kind === 'choices' ? (Array.isArray(v) ? v : []) : v ?? null];
})));

function RuleInput({ name, field, value, error, onChange }: { name: string; field: RuleField; value: unknown; error?: string | false; onChange: (v: unknown) => void }) {
  const label = RULE_LABELS[name] || name;
  if (field.kind === 'flag') return <Checkbox className="items-start" checked={value === true} onChange={(e) => onChange(e.target.checked || null)}>{label}</Checkbox>;
  if (field.kind === 'choices') {
    const list = value as string[];
    return (
      <Field label={label} error={error}>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {field.values.map((x) => <Checkbox key={x} checked={list.includes(x)} onChange={(e) => onChange(e.target.checked ? [...list, x] : list.filter((y) => y !== x))}>{ruleValueLabel(x)}</Checkbox>)}
        </div>
      </Field>
    );
  }
  if (field.kind === 'yesNo') {
    return <Field label={label} error={error}><Select value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'true')}>
      <option value="">{tr('Non indicato')}</option><option value="true">{tr('Sì')}</option><option value="false">{tr('No')}</option>
    </Select></Field>;
  }
  if (field.kind === 'choice') {
    return <Field label={label} error={error}><Select value={value === null ? '' : String(value)} onChange={(e) => onChange(field.values.find((x) => String(x) === e.target.value) ?? null)}>
      <option value="">{tr('Non indicato')}</option>{field.values.map((x) => <option key={String(x)} value={String(x)}>{ruleValueLabel(x)}</option>)}
    </Select></Field>;
  }
  if (field.kind === 'number') return <Field label={label} error={error}><Input type="number" min={0} max={field.max} step="any" value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} /></Field>;
  if (field.kind === 'list') return <Field label={label} error={error} hint={field.comma ? tr('Separati da una virgola.') : tr('Uno per riga.')}><Textarea rows={field.comma ? 2 : 5} value={String(value)} onChange={(e) => onChange(e.target.value)} /></Field>;
  return <Field label={label} error={error}><Input value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value)} /></Field>;
}

/**
 * Regole di un livello: le stesse voci lette nella pagina e usate da «Verifica regole». Con un'affiliazione si parte dalle regole che
 * valgono per lei e si salvano solo le voci diverse da quelle che ha sotto (`base`), più quelle già fissate per lei e non toccate.
 */
export function RulesPanel({ s, affiliation, onClose, onSaved }: { s: SupplierForm; affiliation?: SupplierAffiliation | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const under = affiliation ? affiliation.base : s.rules;
  const [f, setF] = useState<Rules>(() => toForm(affiliation ? withDifferences(under, affiliation.differences) : under));
  /** Voci già fissate per l'affiliazione: restano anche se oggi uguali a quelle sotto, finché non si toglie la modifica */
  const [fixed, setFixed] = useState(() => affiliation?.differences || {});
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`supplier-rules-${s.id}-${affiliation?.key ?? ''}`, [f, fixed]);
  const close = usePanelClose(dirty, onClose);
  const valueOf = (k: string, field: RuleField) => (field.kind === 'list' ? String(f[k]).split(field.comma ? /[,\n]/ : '\n') : f[k]);
  const values = Object.fromEntries(SECTIONS.flatMap(([, fields]) => Object.entries(fields).map(([k, field]) => [k, valueOf(k, field)])));
  const changed = affiliation ? onlyDifferences(under, values) : {};
  const kept = affiliation ? onlyDifferences(under, values, fixed) : {};
  const differing = SECTIONS.map(([, fields]) => Object.keys(fields).filter((k) => k in changed).length);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const rules = affiliation ? Object.fromEntries(Object.entries(values).filter(([k]) => k in kept)) : values;
    try {
      await api(`/api/suppliers/${s.id}${affiliation ? `/affiliations/${encodeURIComponent(affiliation.key)}` : ''}`, { method: 'PUT', body: JSON.stringify({ rules, rulesVersion: (affiliation || s).rulesVersion }) });
      markSaved();
      toast.success(tr('Regole salvate.'));
      onSaved();
      onClose();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      toast.error(fe.text);
      // Cambiate intanto da un altro: il pannello parte da regole vecchie, si chiude e la pagina rilegge quelle di adesso
      if (e2 instanceof ApiError && e2.data.code === 'REGOLE_CAMBIATE') { markSaved(); onSaved(); onClose(); return; }
      setErr(fe);
    } finally { setBusy(false); }
  };
  return (
    <SidePanel open width="max-w-xl" title={tr('Modifica regole')} subtitle={affiliation ? tr('{{supplier}} · regole di {{name}}', { supplier: s.name, name: affiliationName(affiliation) }) : s.name} onClose={close}
      footer={<><Button onClick={close} disabled={busy}>{tr('Annulla')}</Button><Button type="submit" form="rules-form" variant="primary" loading={busy} disabled={!dirty}>{tr('Salva regole')}</Button></>}>
      <form id="rules-form" onSubmit={save} className="space-y-3 text-xs">
        <p className="text-muted">{tr('Scrivi solo i limiti del fornitore: una voce vuota non blocca nulla. «Verifica regole» le controlla prima di ogni pratica.')}</p>
        {affiliation && (
          <div className="space-y-1">
            <p className="text-slate-700">{tr('Cambia solo ciò che è diverso per {{name}}: le altre voci seguono il modulo dell\'agenzia e le regole del fornitore, anche quando vengono corrette.', { name: affiliationName(affiliation) })}</p>
            {Object.keys(kept).length > 0 && <Button variant="link" className="text-xs" onClick={() => { setF(toForm(under)); setFixed({}); }}>{tr('Togli tutte le modifiche')}</Button>}
          </div>
        )}
        {SECTIONS.map(([key, fields], i) => (
          // Numero fuori limite in una sezione chiusa: si apre, altrimenti il browser non salva e non può mostrare perché
          <details key={key} open={i === 0 || Boolean(err && err.field in fields) || undefined} onInvalidCapture={(e) => { e.currentTarget.open = true; }} className="rounded-md border border-line">
            <summary className="cursor-pointer px-3 py-2 bg-head font-semibold text-sm text-slate-900">{RULE_SECTION_TITLES[key]}{differing[i] > 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-900">{differing[i] === 1 ? tr('1 diversa') : tr('{{n}} diverse', { n: differing[i] })}</span>}</summary>
            <div className="p-3 space-y-3">
              {Object.entries(fields).map(([k, field]) => (
                <div key={k}>
                  <RuleInput name={k} field={field} value={f[k]} error={err?.field === k && err.text} onChange={(v) => setF((p) => ({ ...p, [k]: v }))} />
                  {k in kept && (
                    <div className={`mt-1 border-l-2 pl-2 ${k in changed ? 'border-amber-400 text-amber-900' : 'border-slate-400 text-slate-700'}`}>
                      <p className="break-words">{k in changed
                        ? <><b>{tr('Diversa.')}</b> {tr('Senza la modifica: {{value}}', { value: ruleText(k, under[k]) })}</>
                        : <><b>{affiliation!.key === 'diretti' ? tr('Fissata per i fornitori diretti.') : tr('Fissata per questa agenzia.')}</b> {tr('Oggi è uguale a quella sotto: resta così anche se quella cambia.')}</>}</p>
                      {(field.kind === 'list' || field.kind === 'choices') && <p>{tr('Vale tutto l\'elenco: ciò che si aggiunge a quello sotto non arriva qui.')}</p>}
                      <Button variant="link" className="text-xs" aria-label={tr('Togli la modifica: {{rule}}', { rule: RULE_LABELS[k] || k })}
                        onClick={(e) => {
                          // Il pulsante sparisce: si resta sul campo
                          e.currentTarget.parentElement?.parentElement?.querySelector<HTMLElement>('input, select, textarea')?.focus();
                          setF((p) => ({ ...p, [k]: toForm(under)[k] }));
                          setFixed((p) => Object.fromEntries(Object.entries(p).filter(([x]) => x !== k)));
                        }}>{tr('Togli la modifica')}</Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </details>
        ))}
      </form>
    </SidePanel>
  );
}

/** Elimina un fornitore dopo la conferma. */
export function useRemoveSupplier(onRemoved: () => void) {
  const toast = useToast();
  const confirm = useConfirm();
  return async (s: { id: number; name: string }) => {
    if (!(await confirm({ title: tr('Eliminare il fornitore "{{name}}"?', { name: s.name }), message: tr('Vengono eliminati i suoi dati, le regole e i documenti. Se ha pratiche, mandati o consensi di clienti collegati non si elimina: si unisce a un altro.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/suppliers/${s.id}`, { method: 'DELETE' });
      toast.success(tr('Fornitore eliminato.'));
      onRemoved();
    } catch (e) { toast.error((e as Error).message); }
  };
}

/** Partita IVA, dati ufficiali e recapiti in una riga; niente se non ce ne sono. */
export function SupplierContacts({ s }: { s: Pick<SupplierForm, 'name' | 'partitaIva' | 'legalName' | 'website' | 'address' | 'customerContacts' | 'commodities' | 'referente' | 'email' | 'pec' | 'telefono'> }) {
  if (!(s.partitaIva || s.legalName || s.website || s.address || s.customerContacts || s.commodities || s.referente || s.email || s.pec || s.telefono)) return null;
  const commLabel = s.commodities === 'DUAL' ? tr('Luce e Gas') : s.commodities === 'POWER' ? tr('Luce') : s.commodities === 'GAS' ? tr('Gas') : null;
  const safeSite = s.website && /^https?:\/\/\S+$/i.test(s.website) ? s.website : null;
  return (
    <div className="space-y-1 text-slate-700">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {commLabel && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-semibold text-sky-900">{commLabel}</span>}
        {s.partitaIva && <span>{tr('P.IVA {{partitaIva}}', { partitaIva: s.partitaIva })}</span>}
        {s.legalName && s.legalName.toLowerCase() !== s.name.toLowerCase() && <span>{s.legalName}</span>}
        {safeSite && <a href={safeSite} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline break-all">{safeSite.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</a>}
        {s.referente && <span>{s.referente}</span>}
        {s.telefono && <PhoneLinks value={s.telefono} />}
        {s.email && <EmailLink value={s.email} />}
        {s.pec && <span>{tr('PEC')} <EmailLink value={s.pec} /></span>}
      </p>
      {(s.address || s.customerContacts) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
          {s.address && <span>{s.address}</span>}
          {s.customerContacts && <span>{s.customerContacts}</span>}
        </p>
      )}
    </div>
  );
}

/** Unisce un doppione al fornitore da tenere. */
export function MergePanel({ s, others, onClose, onSaved }: { s: SupplierForm; others: Array<{ id: number; name: string; slug: string }>; onClose: () => void; /** `slug` = nome breve del fornitore che resta */ onSaved: (slug: string) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const merge = async (e: React.FormEvent) => {
    e.preventDefault();
    const to = others.find((o) => String(o.id) === target);
    if (!to) return;
    if (!(await confirm({ title: tr('Unire "{{from}}" a "{{to}}"?', { from: s.name, to: to.name }), message: tr('Pratiche, mandati, consensi, documenti e moduli passano a "{{to}}", che tiene le sue regole e i suoi dati. "{{from}}" viene eliminato e non si può tornare indietro.', { from: s.name, to: to.name }), confirmLabel: tr('Unisci'), danger: true }))) return;
    setBusy(true);
    try {
      await api(`/api/suppliers/${s.id}/merge-into/${to.id}`, { method: 'POST' });
      toast.success(tr('Fornitori uniti.'));
      // Il logo passa al fornitore che resta
      void reloadSupplierLogos();
      onSaved(to.slug);
      onClose();
    } catch (e2) { toast.error((e2 as Error).message); } finally { setBusy(false); }
  };
  return (
    <SidePanel open title={tr('Unisci a un altro fornitore')} subtitle={s.name} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button><Button type="submit" form="merge-form" variant="primary" loading={busy} disabled={!target}>{tr('Unisci')}</Button></>}>
      <form id="merge-form" onSubmit={merge} className="space-y-3 text-xs">
        <p className="text-slate-700">{tr('Serve quando lo stesso fornitore è scritto due volte.')}</p>
        <Field label={tr('Fornitore da tenere')}><Select required value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{tr('— scegli —')}</option>{others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select></Field>
      </form>
    </SidePanel>
  );
}
