import { useState } from 'react';
import { ExternalLink, Paperclip, Pencil, Plug, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Button, CardHeader, cardClass, EmptyState, IconButton, PageSkeleton, useToast } from '../../components/ui';
import { RecordFilesPanel } from '../../components/files/RecordFiles';
import { AgencyPanel } from './forms';
import { useMandateData, type Agency } from './data';
import { countMandates } from '../../lib/format';
import { isWebAddress } from '@shared/validators';
import { tr } from '../../i18n';

/** Fornitori e agenzie → Agenzie: elenco condiviso di agenzie e terzisti con i fornitori che offrono. */
export function AgenciesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { agencies, loading, reload } = useMandateData();
  const [edit, setEdit] = useState<Agency | 'new' | null>(null);
  const [docs, setDocs] = useState<Agency | null>(null);
  const remove = async (a: Agency) => {
    if (!(await confirm({ title: tr('Eliminare l\'agenzia "{{name}}"?', { name: a.name }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try { await api(`/api/mandates/agencies/${a.id}`, { method: 'DELETE' }); await reload(); } catch (e) { toast.error((e as Error).message); }
  };
  if (loading) return <PageSkeleton />;
  const add = <Button onClick={() => setEdit('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuova agenzia')}</Button>;
  return (
    <div className={`${cardClass} text-xs`}>
      <CardHeader
        title={tr('Agenzie e terzisti')}
        count={agencies.length}
        info={tr('Elenco condiviso: un\'agenzia inserita da un agente è disponibile per tutti.')}
        actions={agencies.length > 0 && add}
      />
      {agencies.length === 0 ? <EmptyState title={tr('Nessuna agenzia inserita.')} description={tr('Serve solo se lavori tramite un\'agenzia o un terzista.')} action={add} /> : (
        <ul className="divide-y divide-line">
          {agencies.map((a) => (
            <li key={a.id} className={`px-4 py-3 space-y-1 ${a.active ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm text-slate-900">{a.name}</span>
                {!a.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold">{tr('non attiva')}</span>}
                {a.portalName && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-brand font-semibold flex items-center gap-1"><Plug className="w-3 h-3" aria-hidden="true" />{a.portalName}</span>}
                <span className="ml-auto text-muted">{countMandates(a.activeMandates)}{a.myMandates ? tr(' (anche tuo)') : ''}</span>
                {a.canEdit && <IconButton onClick={() => setEdit(a)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: a.name })}><Pencil className="w-4 h-4" /></IconButton>}
                {(a.canEdit || a.myMandates > 0) && <IconButton onClick={() => setDocs(a)} title={tr('Documenti')} label={tr('Documenti di {{name}}', { name: a.name })}><Paperclip className="w-4 h-4" /></IconButton>}
                {a.canEdit && a.activeMandates === 0 && <IconButton onClick={() => remove(a)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: a.name })} danger><Trash2 className="w-4 h-4" /></IconButton>}
              </div>
              <div className="text-slate-600">{tr('Fornitori:')} {a.suppliers.length ? a.suppliers.map((s) => s.name).join(', ') : <span className="text-muted">{a.anySupplier ? tr('non indicati') : '—'}</span>}</div>
              <div className="text-muted">{[a.partitaIva && tr('P.IVA {{partitaIva}}', { partitaIva: a.partitaIva }), a.referente, a.email, a.telefono].filter(Boolean).join(' · ') || '—'}</div>
              {isWebAddress(a.website) && <a href={a.website!} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-brand tap-link wrap-anywhere hover:underline"><ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {a.website}</a>}
              {a.notes && <div className="text-muted italic">{a.notes}</div>}
            </li>
          ))}
        </ul>
      )}
      {docs && <RecordFilesPanel owner="agency" ownerId={docs.id} name={docs.name} canEdit={docs.canEdit} onClose={() => setDocs(null)} />}
      {edit && <AgencyPanel key={edit === 'new' ? 'new' : edit.id} a={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
