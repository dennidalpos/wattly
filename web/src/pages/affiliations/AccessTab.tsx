import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { can } from '../../api/client';
import { EmailLink, PhoneLinks } from '../../components/records/ContactLinks';
import { channelLabel } from '../../components/records/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { syncResultText, usePortal } from '../../context/PortalContext';
import { buttonClass, CardHeader, cardClass, DataTable, EmptyState, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../../components/ui';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { MandateStatus, type Agency, type Mandate, type PortalOpt } from '../mandates/data';
import { useLoaded, type AffiliationRow } from './data';
import { isWebAddress } from '@shared/validators';
import { tr } from '../../i18n';

type Col = 'agent' | 'label' | 'status' | 'period' | 'code' | 'level' | 'portal';
const levelsText = (m: Mandate) => m.levels.map((l) => [l.level, l.supplierName && `(${l.supplierName})`, l.validFrom && tr('dal {{date}}', { date: fmtDate(l.validFrom) })].filter(Boolean).join(' ')).join(', ');

function Lines({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid items-baseline grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5 p-4">
      {rows.map(([label, value]) => <React.Fragment key={label}><dt className="text-muted">{label}</dt><dd className="min-w-0 text-slate-800 wrap-anywhere">{value || '—'}</dd></React.Fragment>)}
    </dl>
  );
}

/** Il portale dell'agenzia e com'è collegato l'utente: nome utente e password restano in I miei accessi. */
function PortalCard({ agency, portal }: { agency: Agency; portal?: PortalOpt }) {
  const { portals } = usePortal();
  const p = portals.find((x) => x.id === agency.portalId);
  const linked = Boolean(p?.account?.username);
  const state = !p ? tr('Portale non attivo') : linked ? tr('Portale collegato') : tr('Portale non collegato');
  return (
    <section className={cardClass}>
      <CardHeader title={tr('Portale')} actions={portal && <Link to="/fornitori/accessi" className={buttonClass('secondary', 'sm')}>{tr('Apri I miei accessi')}</Link>} />
      {!portal ? <p className="p-4 text-slate-700">{tr('Questa agenzia non ha un portale: pratiche e importi si inseriscono a mano.')}</p> : (
        <Lines rows={[
          [tr('Nome del portale'), portal.name],
          [tr('Indirizzo'), isWebAddress(portal.baseUrl) && <a href={portal.baseUrl} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-brand tap-link hover:underline"><ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {portal.baseUrl}</a>],
          [tr('Il tuo accesso'), state],
          ...(linked ? [
            [tr('Ultimo aggiornamento'), fmtDateTime(p!.account!.lastSyncAt)],
            [tr('Esito'), syncResultText(p!.account!.lastSyncStatus)]
          ] as Array<[string, React.ReactNode]> : [])
        ]} />
      )}
    </section>
  );
}

/** Con chi si lavora in un'affiliazione: recapiti dell'agenzia, mandati e portale. Gli altri agenti li vede solo chi gestisce i mandati. */
export function AccessTab({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { hasPortals } = usePortal();
  const mandates = useLoaded<{ mandates: Mandate[] }>('/api/mandates', a.key);
  const agencies = useLoaded<{ agencies: Agency[]; portals: PortalOpt[] }>('/api/mandates/agencies', a.key);
  const agencyId = a.kind === 'agenzia' ? Number(a.key.slice(2)) : null;
  const rows = useMemo(() => (mandates.data?.mandates || []).filter((m) => (agencyId === null ? m.kind === 'DIRETTO' : m.agencyId === agencyId)), [mandates.data, agencyId]);
  const columns = useMemo<DataColumn<Mandate, Col>[]>(() => [
    ...(canAll ? [{ key: 'agent' as const, label: tr('Agente'), className: 'font-medium', sortValue: (m: Mandate) => m.userName || '', render: (m: Mandate) => m.userName }] : []),
    { key: 'label', label: tr('Mandato'), primary: true, required: true, className: 'font-semibold text-slate-900 wrap-anywhere min-w-32', sortValue: (m) => m.label, render: (m) => channelLabel(m.label) },
    { key: 'status', label: tr('Stato'), sortValue: (m) => m.status, render: (m) => <MandateStatus status={m.status} /> },
    { key: 'period', label: tr('Periodo'), className: 'whitespace-nowrap', sortValue: (m) => m.startDate || '', render: (m) => <>{fmtDate(m.startDate)}{m.endDate ? ` → ${fmtDate(m.endDate)}` : ''}</> },
    { key: 'code', label: tr('Codici'), className: 'font-mono wrap-anywhere', sortValue: (m) => m.agentCode || '', render: (m) => m.agentCode || '—' },
    { key: 'level', label: tr('Livello'), render: (m) => levelsText(m) || '—' },
    ...(agencyId !== null && hasPortals ? [{ key: 'portal' as const, label: tr('Portale'), render: (m: Mandate) => (m.portalSync ? (m.portalLinked ? tr('Portale collegato') : tr('Portale non collegato')) : '—') }] : [])
  ], [canAll, agencyId, hasPortals]);
  const table = useDataTable({ rows, columns, rowKey: (m) => m.id, defaultSort: { key: canAll ? 'agent' : 'label' } });
  const error = mandates.error || agencies.error;
  if (error) return <LoadError message={error} onRetry={() => { mandates.load(); agencies.load(); }} />;
  if (!mandates.data || !agencies.data) return <PageSkeleton />;
  const agency = agencies.data.agencies.find((x) => x.id === agencyId);
  return (
    <div className="space-y-4 text-xs">
      {agency && (
        <div className="grid items-start gap-4 lg:grid-cols-2 *:min-w-0">
          <section className={cardClass}>
            <CardHeader title={tr('Contatti dell\'agenzia')} actions={<Link to="/fornitori/agenzie" className={buttonClass('secondary', 'sm')}>{tr('Apri Agenzie')}</Link>} />
            <Lines rows={[
              [tr('Referente'), agency.referente],
              [tr('Telefono'), agency.telefono && <PhoneLinks value={agency.telefono} />],
              [tr('Email'), agency.email && <EmailLink value={agency.email} />],
              [tr('Partita IVA'), agency.partitaIva],
              ...(agency.active ? [] : [[tr('Stato'), tr('non attiva')] as [string, React.ReactNode]])
            ]} />
          </section>
          {hasPortals && <PortalCard agency={agency} portal={agencies.data.portals.find((x) => x.id === agency.portalId)} />}
        </div>
      )}
      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={canAll ? tr('Mandati degli agenti') : tr('I miei mandati')} count={rows.length} actions={<Link to="/fornitori/mandati" className={buttonClass('secondary', 'sm')}>{tr('Apri i mandati')}</Link>} />
        <DataTable table={table} scroll={false} caption={tr('Mandati')}
          empty={<EmptyState title={tr('Nessun mandato')} description={canAll ? tr('Nessun agente ha un mandato con questa affiliazione.') : tr('Non hai un mandato con questa affiliazione.')} />} />
      </section>
    </div>
  );
}
