import React, { useEffect, useState } from 'react';
import { ExternalLink, Pencil, Plug, Plus, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { usePortal } from '../../context/PortalContext';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, IconButton, LoadError, Notice, PageSkeleton, Select, useFormSnapshot, useToast } from '../../components/ui';
import { LINK_ONLY, PortalPanel, type PortalAdmin } from './forms';
import { useMandateData } from './data';
import { tr } from '../../i18n';

interface SyncSettings { autoSyncEnabled: boolean; autoSyncHour: number }

/** Ora dell'aggiornamento automatico, uguale per tutti gli agenti con password salvata. */
function AutoSyncCard() {
  const toast = useToast();
  const [s, setS] = useState<SyncSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot('auto-sync', s, { enabled: s != null });
  useEffect(() => {
    api<{ settings: SyncSettings }>('/api/settings').then((r) => {
      const v = { autoSyncEnabled: r.settings.autoSyncEnabled, autoSyncHour: r.settings.autoSyncHour };
      setS(v); markSaved(v);
    }).catch((e) => toast.error((e as Error).message));
  }, []);
  if (!s) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(s) });
      markSaved();
      toast.success(tr('Impostazioni salvate.'));
    } catch (e2) { toast.error((e2 as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className={cardClass}>
      <CardHeader icon={<RefreshCw className="w-4 h-4 text-brand" aria-hidden="true" />} title={tr('Aggiornamento automatico')} info={tr('Riguarda solo gli agenti che hanno fatto ricordare la password. Il server deve essere acceso.')} />
      <div className="p-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.autoSyncEnabled} onChange={(e) => setS({ ...s, autoSyncEnabled: e.target.checked })} /> {tr('Leggi i portali ogni giorno')}</label>
        <label className="flex items-center gap-2">{tr('dalle ore')}
          <Select disabled={!s.autoSyncEnabled} value={s.autoSyncHour} onChange={(e) => setS({ ...s, autoSyncHour: Number(e.target.value) })} className="w-auto">
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </Select>
        </label>
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!dirty}>{tr('Salva')}</Button>
      </div>
    </form>
  );
}

/** Mandati e portali → Portali: quali portali o CRM esistono, di che tipo sono e quali agenzie li usano. */
export function PortalsPage() {
  const { reload: reloadPortals, connector } = usePortal();
  const { agencies, reload: reloadMandates } = useMandateData();
  const [portals, setPortals] = useState<PortalAdmin[] | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<PortalAdmin | 'new' | null>(null);
  const load = () => {
    api<{ portals: PortalAdmin[] }>('/api/portal/admin/portals').then((r) => { setPortals(r.portals); setError(''); }).catch((e) => setError((e as Error).message));
  };
  useEffect(load, []);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!portals) return <PageSkeleton />;
  const add = <Button onClick={() => setEdit('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuovo portale')}</Button>;
  return (
    <div className="space-y-4 text-xs">
      <div className={cardClass}>
        <CardHeader icon={<Plug className="w-4 h-4 text-brand" aria-hidden="true" />} title={tr('Portali e CRM')} count={portals.length} actions={portals.length > 0 && add} />
        {portals.length === 0 ? (
          <EmptyState title={tr('Nessun portale registrato')} description={tr('È facoltativo: serve se un\'agenzia ti fa lavorare su un suo portale o CRM.')} action={add} />
        ) : (
          <ul className="divide-y divide-line">
            {portals.map((p) => {
              const link = p.adapter === LINK_ONLY;
              // Il portale proposto su una base nuova ha solo «https://»: niente da aprire finché non si completa
              const hasAddress = /^https?:\/\/[^/]/.test(p.baseUrl);
              const users = agencies.filter((a) => a.portalId === p.id);
              return (
                <li key={p.id} className={`p-4 flex flex-wrap items-center gap-3 ${p.active ? '' : 'opacity-60'}`}>
                  <div className="min-w-0 flex-1 basis-64 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{p.name}</span>
                      <span className={`px-1.5 py-0.5 rounded font-bold ${link ? 'bg-slate-200 text-slate-700' : 'bg-sky-100 text-brand'}`}>{link ? tr('Solo collegamento') : tr('Aggiornamento automatico')}</span>
                      {!p.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-bold">{tr('non attivo')}</span>}
                    </div>
                    <div className="text-muted break-all">{hasAddress ? p.baseUrl : tr('Indirizzo da inserire')}</div>
                    <div className={users.length || !p.active ? 'text-slate-600' : 'text-amber-800 font-semibold'}>
                      {users.length ? tr('Agenzie: {{names}}', { names: users.map((a) => a.name).join(', ') }) : tr('Non ancora abbinato a un\'agenzia: apri Modifica e scegli chi lo usa.')}
                      {!link && ` · ${tr('{{accounts}} agenti collegati', { accounts: p.accounts })}`}
                    </div>
                  </div>
                  {hasAddress && <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri')}</a>}
                  <IconButton onClick={() => setEdit(p)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: p.name })} outlined><Pencil className="w-4 h-4" /></IconButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {!connector && portals.some((p) => p.active && p.adapter !== LINK_ONLY) && (
        <Notice tone="warning">{tr('Su questo server il modulo di collegamento non è installato: gli stati si aggiornano da Strumenti → Stati da file.')}</Notice>
      )}
      {portals.some((p) => p.active && p.adapter !== LINK_ONLY) && <AutoSyncCard />}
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
