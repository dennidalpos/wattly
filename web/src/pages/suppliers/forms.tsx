import React, { useState } from 'react';
import { RULE_FIELDS, type RuleField, type RuleSectionKey } from '@shared/supplier-rule-fields';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { ViesCheck } from '../../components/records/ViesCheck';
import { Button, Checkbox, Field, Input, Select, SidePanel, Textarea, useFormSnapshot, usePanelClose, useToast } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { RULE_LABELS, RULE_SECTION_TITLES, ruleValueLabel } from '../../lib/supplier-rules';
import { tr } from '../../i18n';

type Rules = Record<string, unknown>;
export interface SupplierForm { id: number; name: string; partitaIva: string | null; referente: string | null; email: string | null; pec: string | null; telefono: string | null; notes: string | null; rules: Rules }

/** Nuovo fornitore o dati di quello scelto. */
export function SupplierPanel({ s, onClose, onSaved }: { s: SupplierForm | null; onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: s?.name || '', partitaIva: s?.partitaIva || '', referente: s?.referente || '', email: s?.email || '', pec: s?.pec || '', telefono: s?.telefono || '', notes: s?.notes || '' });
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`supplier-${s?.id ?? 'new'}`, f);
  const close = usePanelClose(dirty, onClose);
  const errOf = (k: string) => err?.field === k && err.text;
  const input = (k: keyof typeof f, placeholder: string) => <Input placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api<{ supplier: { id: number }; existing?: boolean }>(s ? `/api/suppliers/${s.id}` : '/api/suppliers', { method: s ? 'PUT' : 'POST', body: JSON.stringify(f) });
      if (r.existing) { setErr({ field: 'name', text: tr('Questo fornitore c\'è già.') }); return; }
      markSaved();
      toast.success(tr('Fornitore salvato.'));
      onSaved(r.supplier.id);
      onClose();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };
  return (
    <SidePanel open title={s ? tr('Dati del fornitore') : tr('Nuovo fornitore')} subtitle={s?.name} onClose={close}
      footer={<><Button onClick={close} disabled={busy}>{tr('Annulla')}</Button><Button type="submit" form="supplier-form" variant="primary" loading={busy}>{tr('Salva fornitore')}</Button></>}>
      <form id="supplier-form" onSubmit={save} className="grid grid-cols-2 gap-3 text-xs">
        <Field className="col-span-2" label={tr('Nome')} error={errOf('name')} hint={s ? tr('Il nome nuovo compare anche nelle pratiche collegate.') : undefined}><Input required minLength={2} placeholder={EXAMPLE.fornitore} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="col-span-2">
          <Field label={tr('Partita IVA')} error={errOf('partitaIva')}>{input('partitaIva', EXAMPLE.partitaIva)}</Field>
          {f.partitaIva.trim() && <ViesCheck value={f.partitaIva} />}
        </div>
        <Field label={tr('Referente')} error={errOf('referente')}>{input('referente', tr('Es. Mario Rossi'))}</Field>
        <Field label={tr('Telefono')} error={errOf('telefono')}>{input('telefono', EXAMPLE.telefono)}</Field>
        <Field label={tr('Email')} error={errOf('email')}>{input('email', EXAMPLE.email)}</Field>
        <Field label={tr('PEC')} error={errOf('pec')}>{input('pec', EXAMPLE.pec)}</Field>
        <Field className="col-span-2" label={tr('Note')}><Textarea rows={3} placeholder={EXAMPLE.note} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {!s && <p className="col-span-2 text-muted">{tr('Un fornitore nuovo nasce senza limiti: dopo averlo salvato, scrivi le sue regole con Modifica regole.')}</p>}
        {err && !['name', 'partitaIva', 'referente', 'telefono', 'email', 'pec'].includes(err.field) && <p role="alert" className="col-span-2 text-rose-700 font-medium">{err.text}</p>}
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

/** Regole del fornitore: le stesse voci lette nella pagina e usate da «Verifica regole». */
export function RulesPanel({ s, onClose, onSaved }: { s: SupplierForm; onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState<Rules>(() => toForm(s.rules));
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`supplier-rules-${s.id}`, f);
  const close = usePanelClose(dirty, onClose);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const rules = Object.fromEntries(SECTIONS.flatMap(([, fields]) => Object.entries(fields).map(([k, field]) => [k, field.kind === 'list' ? String(f[k]).split(field.comma ? /[,\n]/ : '\n') : f[k]])));
    try {
      await api(`/api/suppliers/${s.id}`, { method: 'PUT', body: JSON.stringify({ rules }) });
      markSaved();
      toast.success(tr('Regole salvate.'));
      onSaved(s.id);
      onClose();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      setErr(fe);
      toast.error(fe.text);
    } finally { setBusy(false); }
  };
  return (
    <SidePanel open width="max-w-xl" title={tr('Modifica regole')} subtitle={s.name} onClose={close}
      footer={<><Button onClick={close} disabled={busy}>{tr('Annulla')}</Button><Button type="submit" form="rules-form" variant="primary" loading={busy} disabled={!dirty}>{tr('Salva regole')}</Button></>}>
      <form id="rules-form" onSubmit={save} className="space-y-3 text-xs">
        <p className="text-muted">{tr('Scrivi solo i limiti del fornitore: una voce vuota non blocca nulla. «Verifica regole» le controlla prima di ogni pratica.')}</p>
        {SECTIONS.map(([key, fields], i) => (
          // Numero fuori limite in una sezione chiusa: si apre, altrimenti il browser non salva e non può mostrare perché
          <details key={key} open={i === 0 || Boolean(err && err.field in fields) || undefined} onInvalidCapture={(e) => { e.currentTarget.open = true; }} className="rounded-md border border-line">
            <summary className="cursor-pointer px-3 py-2 bg-head font-semibold text-sm text-slate-900">{RULE_SECTION_TITLES[key]}</summary>
            <div className="p-3 space-y-3">
              {Object.entries(fields).map(([k, field]) => <RuleInput key={k} name={k} field={field} value={f[k]} error={err?.field === k && err.text} onChange={(v) => setF((p) => ({ ...p, [k]: v }))} />)}
            </div>
          </details>
        ))}
      </form>
    </SidePanel>
  );
}

/** Unisce un doppione al fornitore da tenere. */
export function MergePanel({ s, others, onClose, onSaved }: { s: SupplierForm; others: Array<{ id: number; name: string }>; onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const merge = async (e: React.FormEvent) => {
    e.preventDefault();
    const to = others.find((o) => String(o.id) === target);
    if (!to) return;
    if (!(await confirm({ title: tr('Unire "{{from}}" a "{{to}}"?', { from: s.name, to: to.name }), message: tr('Pratiche, mandati, documenti e moduli passano a "{{to}}", che tiene le sue regole e i suoi dati. "{{from}}" viene eliminato e non si può tornare indietro.', { from: s.name, to: to.name }), confirmLabel: tr('Unisci'), danger: true }))) return;
    setBusy(true);
    try {
      await api(`/api/suppliers/${s.id}/merge-into/${to.id}`, { method: 'POST' });
      toast.success(tr('Fornitori uniti.'));
      onSaved(to.id);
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
