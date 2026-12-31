import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { can } from '../../api/client';
import { channelLabel } from '../../components/records/StatusBadge';
import { PortalConsole } from '../../components/suppliers/PortalConsole';
import { useAuth } from '../../context/AuthContext';
import { syncResultText, usePortal } from '../../context/PortalContext';
import { buttonClass, CardHeader, cardClass, DataTable, EmptyState, useDataTable, type DataColumn } from '../../components/ui';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { MandateStatus, useMandateData, type Agency, type Mandate, type PortalOpt } from '../mandates/data';
import { AgencyDetails, Lines } from './AgencyDetails';
import type { AffiliationRow } from './data';
import { FiguresRow } from './shared';
import { isWebAddress } from '@shared/validators';
import { tr } from '../../i18n';

type Col = 'agent' | 'label' | 'status' | 'period' | 'code' | 'level' | 'portal';
const levelsText = (m: Mandate) => m.levels.map((l) => [l.level, l.supplierName && `(${l.supplierName})`, l.validFrom && tr('dal {{date}}', { date: fmtDate(l.validFrom) })].filter(Boolean).join(' ')).join(', ');

/** Il portale dell'agenzia e com'è collegato l'utente: nome utente e password restano in Accessi ai portali. */
function PortalCard({ agency, portal }: { agency: Agency; portal?: PortalOpt }) {
  const { portals } = usePortal();
  const p = portals.find((x) => x.id === agency.portalId);
  const linked = Boolean(p?.account?.username);
  const state = !p ? tr('Portale non attivo') : linked ? tr('Portale collegato') : tr('Portale non collegato');
  const consoleLines = p?.job ? p.job.log : (p?.lastRun?.log ?? []);
  return (
    <section className={cardClass}>
      <CardHeader title={tr('Portale')} actions={portal && <Link to="/portali/accessi" className={buttonClass('secondary', 'sm')}>{tr('Apri Accessi ai portali')}</Link>} />
      {!portal ? <p className="p-4 text-slate-700">{tr('Questa agenzia non ha un portale: pratiche e importi si inseriscono a mano.')}</p> : (
        <>
          <Lines rows={[
            [tr('Nome del portale'), portal.name],
            [tr('Indirizzo'), isWebAddress(portal.baseUrl) && <a href={portal.baseUrl} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-brand tap-link hover:underline"><ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {portal.baseUrl}</a>],
            [tr('Il tuo accesso'), state],
            ...(linked ? [
              [tr('Ultimo aggiornamento'), fmtDateTime(p!.account!.lastSyncAt)],
              [tr('Esito'), syncResultText(p!.account!.lastSyncStatus)]
            ] as Array<[string, ReactNode]> : [])
          ]} />
          {linked && consoleLines.length > 0 && (
            <div className="p-4 border-t border-line space-y-2">
              <h3 className="font-semibold text-slate-700">{tr('Console portale')}</h3>
              <PortalConsole lines={consoleLines} running={p?.job?.status === 'running'} empty="" />
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Dati dell'agenzia, il suo portale e i mandati; per i fornitori diretti solo i mandati. Gli altri agenti li vede solo chi gestisce i mandati. */
export function AccessTab({ a, agency, showFigures = false }: { a: AffiliationRow; agency?: Agency; showFigures?: boolean }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { hasPortals } = usePortal();
  const { mandates, portals } = useMandateData();
  const agencyId = a.kind === 'agenzia' ? Number(a.key.slice(2)) : null;
  const rows = useMemo(() => mandates.filter((m) => (agencyId === null ? m.kind === 'DIRETTO' : m.agencyId === agencyId)), [mandates, agencyId]);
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
  return (
    <div className="space-y-4 text-xs">
      {showFigures && <FiguresRow figures={a.figures} />}
      {agency && (
        <div className={`grid items-start gap-4 *:min-w-0 ${hasPortals ? 'lg:grid-cols-2' : ''}`}>
          <AgencyDetails agency={agency} />
          {hasPortals && <PortalCard agency={agency} portal={portals.find((x) => x.id === agency.portalId)} />}
        </div>
      )}
      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={canAll ? tr('Mandati degli agenti') : tr('I miei mandati')} count={rows.length} actions={<Link to="/fornitori/mandati" className={buttonClass('secondary', 'sm')}>{tr('Apri i mandati')}</Link>} />
        <DataTable table={table} scroll={false} caption={tr('Mandati')}
          empty={<EmptyState title={tr('Nessun mandato')} description={agencyId !== null ? (canAll ? tr('Nessun agente ha un mandato con questa agenzia.') : tr('Non hai un mandato con questa agenzia.')) : canAll ? tr('Nessun agente ha un mandato diretto.') : tr('Non hai un mandato diretto.')} />} />
      </section>
    </div>
  );
}
