import { useEffect, useState } from 'react';
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { PausedNotice } from '../../components/layout/RestoreOutcomeNotice';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { usePortal } from '../../context/PortalContext';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, IconButton, LoadError, PageSkeleton, useToast } from '../../components/ui';
import { LINK_ONLY, PortalPanel, type PortalAdmin } from './forms';
import { useMandateData } from './data';
import { tr } from '../../i18n';

/** Mandati e portali → Portali: quali portali o CRM esistono, di che tipo sono e quali agenzie li usano. */
export function PortalsPage() {
  const { reload: reloadPortals, readers, loaded, paused } = usePortal();
  const { agencies, reload: reloadMandates } = useMandateData();
  const [portals, setPortals] = useState<PortalAdmin[] | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<PortalAdmin | 'new' | null>(null);
  const load = () => {
    api<{ portals: PortalAdmin[] }>('/api/portal/admin/portals').then((r) => { setPortals(r.portals); setError(''); }).catch((e) => setError((e as Error).message));
  };
  useEffect(load, []);
  const confirm = useConfirm();
  const toast = useToast();
  const remove = async (p: PortalAdmin) => {
    if (!(await confirm({ title: tr('Eliminare il portale "{{name}}"?', { name: p.name }), message: tr('Le agenzie che lo usano restano, senza portale. Le pratiche lette restano in Clienti e Contratti.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/portal/admin/portals/${p.id}`, { method: 'DELETE' });
      toast.success(tr('Portale eliminato.'));
      load(); void reloadPortals(); void reloadMandates();
    } catch (e) { toast.error((e as Error).message); }
  };
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!portals) return <PageSkeleton />;
  const add = <Button onClick={() => setEdit('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuovo portale')}</Button>;
  return (
    <div className="space-y-4 text-xs">
      {paused && readers.length > 0 && <PausedNotice title={tr('Letture automatiche dei portali in pausa dopo un ripristino')} />}
      <div className={cardClass}>
        <CardHeader title={tr('Portali e CRM')} count={portals.length} actions={portals.length > 0 && add} />
        {portals.length === 0 ? (
          <EmptyState title={tr('Nessun portale registrato')} description={tr('È facoltativo: serve se un\'agenzia ti fa lavorare su un suo portale o CRM.')} action={add} />
        ) : (
          <ul className="divide-y divide-line">
            {portals.map((p) => {
              const link = p.adapter === LINK_ONLY;
              // Quello proposto dalle versioni di prima, se già abbinato, ha solo «https://»: niente da aprire finché non si completa
              const hasAddress = /^https?:\/\/[^/]/.test(p.baseUrl);
              const moduleOff = !link && loaded && !readers.some((r) => r.adapter === p.adapter);
              const users = agencies.filter((a) => a.portalId === p.id);
              return (
                <li key={p.id} className={`p-4 flex flex-wrap items-center gap-3 ${p.active ? '' : 'opacity-60'}`}>
                  <div className="min-w-0 flex-1 basis-64 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900">{p.name}</span>
                      <span className={`px-1.5 py-0.5 rounded font-semibold ${link ? 'bg-slate-200 text-slate-700' : 'bg-sky-100 text-brand'}`}>{link ? tr('Solo collegamento') : tr('Lettura dei dati')}</span>
                      {!p.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold">{tr('non attivo')}</span>}
                    </div>
                    <div className="text-muted break-all">{hasAddress ? p.baseUrl : tr('Indirizzo da inserire')}</div>
                    <div className={users.length || !p.active ? 'text-slate-600' : 'text-amber-800 font-medium'}>
                      {users.length ? tr('Agenzie: {{names}}', { names: users.map((a) => a.name).join(', ') }) : tr('Non ancora abbinato a un\'agenzia: apri Modifica e scegli chi lo usa.')}
                      {!link && ` · ${tr('{{accounts}} agenti collegati', { accounts: p.accounts })}`}
                    </div>
                    {!link && <div className="text-slate-600">{p.schedule.enabled ? tr('Si aggiorna ogni giorno dalle {{hour}}:00', { hour: String(p.schedule.hour).padStart(2, '0') }) : tr('Aggiornamento automatico spento: solo con il pulsante')}</div>}
                    {moduleOff && <div className="text-amber-800 font-medium">{p.module ? tr('Lo legge il modulo «{{name}}», che ora non è attivo: i dati già letti restano, ma non si aggiornano.', { name: p.module }) : tr('Il modulo che legge questo portale è spento, non installato o non funziona: i dati già letti restano, ma non si aggiornano.')}</div>}
                  </div>
                  {hasAddress && <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri')}</a>}
                  <IconButton onClick={() => setEdit(p)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: p.name })} outlined><Pencil className="w-4 h-4" /></IconButton>
                  <IconButton onClick={() => void remove(p)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: p.name })} outlined danger><Trash2 className="w-4 h-4" /></IconButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {edit && (
        <PortalPanel
          key={edit === 'new' ? 'new' : edit.id}
          p={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => { load(); void reloadPortals(); void reloadMandates(); }}
        />
      )}
    </div>
  );
}
