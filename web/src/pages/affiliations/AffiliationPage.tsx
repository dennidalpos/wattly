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

const BackLink = () => <Link to="/fornitori/agenzie/cifre" className="inline-block text-xs font-semibold text-brand tap-link hover:underline">{tr('Tutte le agenzie')}</Link>;

/** Dati che non hanno ancora un'affiliazione: si dice perché e dove si sistema. */
function Loose({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const follow = useFollow(a.key);
  const { hasPortals } = usePortal();
  if (a.kind === 'nessuno') {
    return (
      <Notice tone="neutral" title={tr('Pratiche non ancora collegate a un mandato')}>
        <p className="mt-1.5">{hasPortals ? tr('Collegandole a un mandato passano nella sua affiliazione. Se una è già letta da un portale, il suo importo è contato nell\'agenzia di quel portale.') : tr('Collegandole a un mandato passano nella sua affiliazione.')}</p>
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
      <p className="mt-1.5">{manage ? tr('Scegli il portale nella scheda della sua agenzia: le righe lette passano nella sua affiliazione.') : tr('Lo abbina l\'amministrazione: poi le righe lette passano nell\'affiliazione di quell\'agenzia.')}</p>
      {manage && <Link to="/fornitori/agenzie" className={buttonClass('primary', 'sm', 'mt-3')}>{tr('Vai alle agenzie')}</Link>}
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
        <PageHeader title={tr('Agenzia')} />
        <div className={cardClass}>
          <EmptyState
            title={tr('Agenzia non trovata')}
            description={tr('Non c\'è più, oppure non hai un mandato o pratiche con lei.')}
            action={<Link to="/fornitori/agenzie/cifre" className={buttonClass('primary')}>{tr('Tutte le agenzie')}</Link>}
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
  const base = spaceOf(a.key);
  const tabs: HubTab[] = [
    { to: `${base}/provvigioni`, label: tr('Provvigioni e piani'), element: <CommissionsTab a={a} /> },
    { to: `${base}/regole`, label: tr('Fornitori e regole'), element: <RulesTab a={a} /> },
    { to: `${base}/documenti`, label: tr('Documenti'), element: <DocumentsTab a={a} /> },
    { to: `${base}/accesso`, label: tr('Accesso'), element: <AccessTab a={a} /> }
  ];
  return (
    <div className="space-y-2">
      <BackLink />
      <TabHub base={base} title={originName(a)} heading={title} tabs={tabs} nav={<>{summary}<HubTabs title={originName(a)} tabs={tabs} /></>} />
    </div>
  );
}
