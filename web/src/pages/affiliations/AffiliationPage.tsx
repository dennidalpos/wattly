import { Link } from 'react-router-dom';
import { can } from '../../api/client';
import { HubTabs, TabHub, type HubTab } from '../../components/layout/TabHub';
import { useAuth } from '../../context/AuthContext';
import { originDetail, originName } from '../../context/ScopeContext';
import { buttonClass, cardClass, EmptyState, LoadError, Notice, PageHeader, PageSkeleton } from '../../components/ui';
import { NO_MANDATE } from '../contracts/shared';
import { AccessTab } from './AccessTab';
import { CommissionsTab } from './CommissionsTab';
import { useAffiliations, type AffiliationRow } from './data';
import { DocumentsTab } from './DocumentsTab';
import { RulesTab } from './RulesTab';
import { FiguresRow, spaceOf, useFollow } from './shared';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

const BackLink = () => <Link to="/affiliazioni" className="inline-block text-xs font-semibold text-brand tap-link hover:underline">{tr('Tutte le affiliazioni')}</Link>;

/** Dati che non hanno ancora un'affiliazione: si dice perché e dove si sistema. */
function Loose({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const follow = useFollow(a.key);
  const { hasPortals } = usePortal();
  if (a.kind === 'nessuno') {
    return (
      <Notice tone="neutral" title={tr('Pratiche non ancora collegate a un mandato')}>
        <p className="mt-1.5">{hasPortals ? tr('Collegandole a un mandato passano nella sua affiliazione. Se una è già letta da un portale, il suo importo è contato nell\'agenzia di quel portale.') : tr('Collegandole a un mandato passano nella sua affiliazione.')}</p>
        <Link to={`/pratiche/contratti?canale=${NO_MANDATE}`} onClick={follow} className={buttonClass('primary', 'sm', 'mt-3')}>{tr('Collega le pratiche')}</Link>
      </Notice>
    );
  }
  if (a.kind === 'letto') {
    return <Notice tone="neutral" title={tr('Righe senza un\'agenzia')}><p className="mt-1.5">{tr('Lette quando il loro modulo era acceso: contano nei totali, ma non sono di nessuna agenzia.')}</p></Notice>;
  }
  const manage = can(user, 'mandates.manage');
  return (
    <Notice tone="neutral" title={tr('Questo portale non è abbinato a un\'agenzia')}>
      <p className="mt-1.5">{manage ? tr('Scegli il portale nella scheda della sua agenzia: le righe lette passano nella sua affiliazione.') : tr('Lo abbina l\'amministrazione: poi le righe lette passano nell\'affiliazione di quell\'agenzia.')}</p>
      {manage && <Link to="/mandati/agenzie" className={buttonClass('primary', 'sm', 'mt-3')}>{tr('Vai alle agenzie')}</Link>}
    </Notice>
  );
}

/** Spazio di un'affiliazione: riepilogo e schede da leggere, già filtrate. Per cambiare qualcosa si apre la pagina di sempre. */
export function AffiliationPage({ origin }: { origin: string }) {
  const { data, error, load } = useAffiliations();
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const a = data.affiliations.find((x) => x.key === origin);
  if (!a) {
    return (
      <div className="space-y-4">
        <PageHeader title={tr('Affiliazione')} />
        <div className={cardClass}>
          <EmptyState
            title={tr('Affiliazione non trovata')}
            description={tr('Non c\'è più, oppure non hai un mandato o pratiche con lei.')}
            action={<Link to="/affiliazioni" className={buttonClass('primary')}>{tr('Tutte le affiliazioni')}</Link>}
          />
        </div>
      </div>
    );
  }
  const title = <span className="wrap-anywhere">{originName(a)}</span>;
  const summary = <><p className="-mt-3 text-xs text-muted wrap-anywhere">{originDetail(a)}</p><FiguresRow figures={a.figures} /></>;
  if (a.kind === 'nessuno' || a.kind === 'portale' || a.kind === 'letto') {
    return <div className="space-y-4"><BackLink /><PageHeader title={title} />{summary}<Loose a={a} /></div>;
  }
  const tabs: HubTab[] = [
    { path: 'provvigioni', label: tr('Provvigioni e piani'), element: <CommissionsTab a={a} /> },
    { path: 'regole', label: tr('Fornitori e regole'), element: <RulesTab a={a} /> },
    { path: 'documenti', label: tr('Documenti'), element: <DocumentsTab a={a} /> },
    { path: 'accesso', label: tr('Accesso'), element: <AccessTab a={a} /> }
  ];
  return (
    <div className="space-y-2">
      <BackLink />
      <TabHub base={spaceOf(a.key)} title={originName(a)} heading={title} tabs={tabs} wide nav={<>{summary}<HubTabs base={spaceOf(a.key)} title={originName(a)} tabs={tabs} wide /></>} />
    </div>
  );
}
