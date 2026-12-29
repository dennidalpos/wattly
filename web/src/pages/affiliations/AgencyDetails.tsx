import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { isWebAddress } from '@shared/validators';
import { api } from '../../api/client';
import { RecordFiles } from '../../components/files/RecordFiles';
import { EmailLink, PhoneLinks } from '../../components/records/ContactLinks';
import { Button, CardHeader, cardClass, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import type { Agency } from '../mandates/data';
import { AgencyPanel } from '../mandates/forms';
import { tr } from '../../i18n';

/** Righe «voce: valore» di un riquadro. */
export function Lines({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid items-baseline grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5 p-4">
      {rows.map(([label, value]) => <React.Fragment key={label}><dt className="text-muted">{label}</dt><dd className="min-w-0 text-slate-800 wrap-anywhere">{value || '—'}</dd></React.Fragment>)}
    </dl>
  );
}

export function AgencyDetails({ agency: a }: { agency: Agency }) {
  return (
    <section className={`${cardClass} text-xs`}>
      <CardHeader title={tr('Dati dell\'agenzia')} />
      <Lines rows={[
        ...(a.active ? [] : [[tr('Stato'), tr('non attiva')] as [string, React.ReactNode]]),
        [tr('Referente'), a.referente],
        [tr('Telefono'), a.telefono && <PhoneLinks value={a.telefono} />],
        [tr('Email'), a.email && <EmailLink value={a.email} />],
        [tr('Sito web'), isWebAddress(a.website) ? <a href={a.website!} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-brand tap-link hover:underline"><ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {a.website}</a> : a.website],
        [tr('Partita IVA'), a.partitaIva],
        [tr('Fornitori'), a.suppliers.map((s) => s.name).join(', ') || (a.anySupplier && tr('non indicati'))],
        [tr('Note'), a.notes]
      ]} />
    </section>
  );
}

/** Documenti dell'agenzia: per chi la gestisce e per chi ha un mandato con lei. */
export function AgencyFiles({ agency }: { agency?: Agency }) {
  if (!agency || !(agency.canEdit || agency.myMandates > 0)) return null;
  return <RecordFiles owner="agency" ownerId={agency.id} canEdit={agency.canEdit} title={tr('Documenti dell\'agenzia')} />;
}

/** Modifica ed elimina: per chi l'ha inserita e per chi gestisce i mandati. */
export function AgencyActions({ agency, onSaved }: { agency: Agency; onSaved: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [edit, setEdit] = useState(false);
  if (!agency.canEdit) return null;
  const remove = async () => {
    if (!(await confirm({ title: tr('Eliminare l\'agenzia "{{name}}"?', { name: agency.name }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/mandates/agencies/${agency.id}`, { method: 'DELETE' });
      void navigate('/fornitori/agenzie', { replace: true });
    } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={() => setEdit(true)}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica dati')}</Button>
      {agency.activeMandates === 0 && <Button size="sm" variant="dangerOutline" onClick={() => void remove()}><Trash2 className="w-3.5 h-3.5" /> {tr('Elimina agenzia')}</Button>}
      {edit && <AgencyPanel a={agency} onClose={() => setEdit(false)} onSaved={onSaved} />}
    </div>
  );
}
