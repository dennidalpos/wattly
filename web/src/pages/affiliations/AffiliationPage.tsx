import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { can } from '../../api/client';
import { HubTabs, TabHub, type HubTab } from '../../components/layout/TabHub';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { useAuth } from '../../context/AuthContext';
import { useNavigationTrail } from '../../context/NavigationTrailContext';
import { originDetail, originName } from '../../context/ScopeContext';
import { buttonClass, cardClass, EmptyState, LoadError, Notice, PageHeader, PageSkeleton } from '../../components/ui';
import { agencyPage } from '../../lib/affiliations';
import { NO_MANDATE } from '../contracts/shared';
import { MandateDataProvider, useMandateData } from '../mandates/data';
import { AccessTab } from './AccessTab';
import { CommissionsTab } from './CommissionsTab';
import { AgencyActions, AgencyDetails, AgencyFiles } from './AgencyDetails';
import { agencyOf, agencyRow, useAffiliations, type AffiliationRow } from './data';
import { DocumentsTab } from './DocumentsTab';
import { RulesTab } from './RulesTab';
import { FiguresRow, useFollow } from './shared';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Dati che non hanno ancora un'affiliazione: si dice perché e dove si sistema. */
function Loose({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const follow = useFollow(a.key);
  const { hasPortals } = usePortal();
  if (a.kind === 'nessuno') {
    return (
      <Notice tone="neutral" title={tr('Pratiche non ancora collegate a un mandato')}>
        <p className="mt-1.5">{hasPortals ? tr('Collegandole a un mandato passano alla sua agenzia, o ai fornitori diretti. Se una è già letta da un portale, il suo importo è contato nell\'agenzia di quel portale.') : tr('Collegandole a un mandato passano alla sua agenzia, o ai fornitori diretti.')}</p>
        <Link to={`/pratiche?canale=${NO_MANDATE}`} onClick={follow} className={buttonClass('primary', 'sm', 'mt-3')}>{tr('Collega le pratiche')}</Link>
      </Notice>
    );
  }
  if (a.kind === 'letto') {
    return <Notice tone="neutral" title={tr('Righe senza un\'agenzia')}><p className="mt-1.5">{tr('Lette quando il loro modulo era acceso: contano nei totali, ma non sono di nessuna agenzia.')}</p></Notice>;
  }
  const manage = can(user, 'mandates.manage');
  return (
    <Notice tone="neutral" title={tr('Questo portale non è abbinato a un\'agenzia')}>
      <p className="mt-1.5">{manage ? tr('Scegli il portale nei dati della sua agenzia: le righe lette passano a quell\'agenzia.') : tr('Lo abbina l\'amministrazione: poi le righe lette passano a quell\'agenzia.')}</p>
      {manage && <Link to="/fornitori/agenzie" className={buttonClass('primary', 'sm', 'mt-3')}>{tr('Vai alle agenzie')}</Link>}
    </Notice>
  );
}

/**
 * Pagina di un'agenzia, dei fornitori diretti o di un'altra provenienza: cifre e schede già filtrate. I dati dell'agenzia si modificano qui, il resto
 * nella pagina di sempre.
 */
export function AffiliationPage({ origin }: { origin: string }) {
  return <MandateDataProvider><Space origin={origin} /></MandateDataProvider>;
}

function Space({ origin }: { origin: string }) {
  const { data, error, load } = useAffiliations();
  const { agencies, loading, error: agenciesError, reload } = useMandateData();
  const location = useLocation();
  const { setCurrentLabel } = useNavigationTrail();
  const seen = data?.affiliations.find((x) => x.key === origin);
  const agency = agencyOf(origin, agencies);
  const a = seen || (agency && agencyRow(agency));
  const currentName = a ? originName(a) : '';
  useEffect(() => {
    if (currentName) setCurrentLabel(currentName);
  }, [currentName, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps -- aggiorna solo il titolo breadcrumb
  if ((error && !data) || (agenciesError && !agencies.length)) return <LoadError message={error || agenciesError} onRetry={() => { load(); void reload(); }} />;
  if (loading || !data) return <PageSkeleton />;
  if (!a) {
    return (
      <div className="space-y-4">
        <Breadcrumbs fallbackBack={{ path: '/fornitori/agenzie', label: tr('Agenzie') }} currentLabel={tr('Agenzia')} />
        <PageHeader title={tr('Agenzia')} />
        <div className={cardClass}>
          <EmptyState
            title={tr('Agenzia non trovata')}
            description={tr('Non c\'è più, oppure l\'indirizzo è sbagliato.')}
            action={<Link to="/fornitori/agenzie" className={buttonClass('primary')}>{tr('Tutte le agenzie')}</Link>}
          />
        </div>
      </div>
    );
  }
  const title = <span className="wrap-anywhere">{currentName}</span>;
  const headerMeta = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted wrap-anywhere">{originDetail(a)}{agency && !agency.active && ` · ${tr('non attiva')}`}</p>
      {agency && <AgencyActions agency={agency} onSaved={load} />}
    </div>
  );
  const looseSummary = (
    <div className="space-y-3">
      {headerMeta}
      {seen && <FiguresRow figures={a.figures} />}
    </div>
  );
  const fallbackLabel = a.kind === 'agenzia' ? tr('Agenzie') : tr('Fornitori e agenzie');
  const crumbs = <Breadcrumbs fallbackBack={{ path: '/fornitori/agenzie', label: fallbackLabel }} currentLabel={currentName} />;
  // Un'agenzia con cui l'utente non ha niente: solo i suoi dati, che sono di tutti
  if (!seen) {
    return (
      <div className="space-y-4">
        {crumbs}<PageHeader title={title} />{headerMeta}
        <p className="text-xs text-slate-700">{tr('Nessun mandato e nessuna pratica da mostrare con questa agenzia: cifre, provvigioni e regole compaiono qui quando ci sono.')}</p>
        <AgencyDetails agency={agency!} /><AgencyFiles agency={agency} />
      </div>
    );
  }
  if (a.kind === 'nessuno' || a.kind === 'portale' || a.kind === 'letto') {
    return <div className="space-y-4">{crumbs}<PageHeader title={title} />{looseSummary}<Loose a={a} /></div>;
  }
  const base = agencyPage(a.key);
  const tabs: HubTab[] = [
    { to: `${base}/accesso`, label: a.kind === 'agenzia' ? tr('Dati e mandati') : tr('Mandati'), element: <AccessTab a={a} agency={agency} showFigures /> },
    { to: `${base}/provvigioni`, label: tr('Provvigioni e piani'), element: <CommissionsTab a={a} showFigures /> },
    { to: `${base}/regole`, label: tr('Fornitori e regole'), element: <RulesTab a={a} /> },
    { to: `${base}/documenti`, label: tr('Documenti'), element: <DocumentsTab a={a} agency={agency} /> }
  ];
  return (
    <div className="space-y-3">
      {crumbs}
      <TabHub base={base} title={currentName} heading={title} tabs={tabs} nav={<>{headerMeta}<HubTabs title={currentName} tabs={tabs} /></>} />
    </div>
  );
}
