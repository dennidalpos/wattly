import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { can } from '../../api/client';
import { manualPlanColumns, type ManualPlansData } from '../../components/suppliers/MandatePlansSection';
import { useAuth } from '../../context/AuthContext';
import { buttonClass, CardHeader, cardClass, DataTable, EmptyState, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../../components/ui';
import { PLAN_COLUMNS, SUPPLIER_COLUMNS, type Plan } from '../commissions/columns';
import { useCommissions } from '../commissions/data';
import { useFromHere } from '../../context/NavigationTrailContext';
import { originName } from '../../context/ScopeContext';
import { useLoaded, type AffiliationRow } from './data';
import { FiguresRow, useFollow } from './shared';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

const PORTAL_PLAN_COLUMNS: DataColumn<Plan, 'gestore' | (typeof PLAN_COLUMNS)[number]['key']>[] = [
  { key: 'gestore', label: tr('Fornitore'), className: 'font-semibold', sortValue: (p) => p.gestore, render: (p) => p.gestore },
  ...PLAN_COLUMNS.filter((c) => c.key !== 'agency' && c.key !== 'mandate')
];

/** Importi per fornitore e piani provvigionali di un'affiliazione: quelli del portale e quelli scritti per i mandati. */
export function CommissionsTab({ a, showFigures = false }: { a: AffiliationRow; showFigures?: boolean }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const follow = useFollow(a.key);
  const fromHere = useFromHere();
  const { hasPortals } = usePortal();
  const { data, error, load } = useCommissions(a.key);
  const manual = useLoaded<ManualPlansData>('/api/commission-plans', a.key);
  const suppliers = useMemo(() => data?.bySupplier || [], [data]);
  const portalPlans = useMemo(() => (data?.plans || []).filter((p) => p.origin === a.key && p.offerta), [data, a.key]);
  const mandatePlans = useMemo(() => (manual.data?.plans || []).filter((p) => p.affiliation === a.key), [manual.data, a.key]);
  const mandates = (manual.data?.mandates || []).filter((m) => m.affiliation === a.key);
  const manualColumns = useMemo(() => manualPlanColumns(canAll).filter((c) => c.key !== 'agency' && (canAll || c.key !== 'agent')), [canAll]);
  const supplierTable = useDataTable({ rows: suppliers, columns: SUPPLIER_COLUMNS, rowKey: (s) => s.gestore, defaultSort: { key: 'pagate', dir: 'desc' } });
  const portalTable = useDataTable({ rows: portalPlans, columns: PORTAL_PLAN_COLUMNS, rowKey: (p) => p.id, defaultSort: { key: 'gestore' } });
  const manualTable = useDataTable({ rows: mandatePlans, columns: manualColumns, rowKey: (p) => p.id, defaultSort: { key: 'supplier' } });
  const failed = error || manual.error;
  if (failed) return <LoadError message={failed} onRetry={() => { load(); manual.load(); }} />;
  if (!data || !manual.data) return <PageSkeleton />;
  const toManual = <Link to={`/provvigioni/piani${mandates.length === 1 ? `?mandato=${mandates[0].id}` : ''}`} state={fromHere(originName(a))} className={buttonClass('secondary', 'sm')}>{tr('Apri i piani scritti a mano')}</Link>;
  const byHand = mandates.length > 0 || a.kind === 'diretto' || !hasPortals;
  const toPortal = <Link to="/provvigioni/piani#portale" state={fromHere(originName(a))} className={buttonClass('secondary', 'sm')}>{tr('Apri i piani dal portale')}</Link>;
  return (
    <div className="space-y-4">
      {showFigures && <FiguresRow figures={a.figures} />}
      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Provvigioni per fornitore')} actions={<Link to="/provvigioni" onClick={follow} className={buttonClass('secondary', 'sm')}>{tr('Apri Riepilogo')}</Link>} />
        <DataTable table={supplierTable} scroll={false} caption={tr('Provvigioni per fornitore')} empty={<div className="p-4 text-xs text-muted">{tr('Nessuna pratica con provvigione.')}</div>} />
      </section>
      {portalPlans.length > 0 && (
        <section className={`${cardClass} overflow-hidden`}>
          <CardHeader title={tr('Piani dal portale')} count={portalPlans.length} actions={toPortal} />
          <DataTable table={portalTable} caption={tr('Piani dal portale')} />
        </section>
      )}
      {mandatePlans.length > 0 && (
        <section className={`${cardClass} overflow-hidden`}>
          <CardHeader title={tr('Piani scritti a mano')} count={mandatePlans.length} info={tr('Importi inseriti a mano: compilano la provvigione attesa delle nuove pratiche.')} actions={toManual} />
          <DataTable table={manualTable} caption={tr('Piani scritti a mano')} />
        </section>
      )}
      {portalPlans.length === 0 && mandatePlans.length === 0 && (
        <section className={cardClass}>
          <EmptyState title={tr('Nessun piano provvigionale')}
            description={byHand ? tr('Gli importi concordati si scrivono in Provvigioni → Piani.') : tr('Quelli del portale arrivano con l\'aggiornamento del tuo accesso.')}
            action={byHand ? toManual : toPortal} />
        </section>
      )}
    </div>
  );
}
