import { useLocation } from 'react-router-dom';
import { can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { StepBar, type Step } from '../../components/steps/StepBar';
import { HubTabs, TabHub, type HubTab } from '../../components/layout/TabHub';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { LoadError } from '../../components/ui';
import { isWebAddress } from '@shared/validators';
import { MandateDataProvider, useMandateData } from './data';
import { tr } from '../../i18n';

/** Cosa si fa in ogni pagina, in parole semplici. */
const INTRO: Record<string, string> = {
  '/fornitori': tr('Inserisci i fornitori con cui lavori, diretti o tramite un\'agenzia: basta il nome. Aprendone uno trovi recapiti, documenti e regole.'),
  '/fornitori/agenzie': tr('Inserisci le agenzie con cui lavori e i fornitori che offrono: aprendone una trovi dati, cifre, mandati e regole. Se lavori solo in modo diretto con i fornitori, passa ai mandati.'),
  '/fornitori/mandati': tr('Un mandato dice con chi lavora un agente: tramite un\'agenzia o diretto con un fornitore. Ogni pratica si collega al suo mandato.'),
  '/fornitori/accessi': tr('Ogni agente collega qui il proprio accesso ai portali delle sue agenzie. Da quel momento stati, provvigioni e moduli arrivano da soli.')
};

/** Finché manca qualcosa mostra i passi, calcolati dai dati registrati; quando è tutto fatto resta solo la spiegazione della pagina. */
function MandateSteps({ title, tabs }: { title: string; tabs: HubTab[] }) {
  const { user } = useAuth();
  const { portals: myPortals, hasPortals } = usePortal();
  const { mandates, agencies, suppliers, loading, error, reload } = useMandateData();
  const { pathname } = useLocation();
  if (error) return <><HubTabs title={title} tabs={tabs} /><LoadError message={error} onRetry={() => void reload()} /></>;

  const agenciesOn = agencies.filter((a) => a.active);
  const direct = mandates.some((m) => m.kind === 'DIRETTO' && m.status === 'ATTIVO');
  const mine = mandates.filter((m) => m.userId === user?.id && m.status === 'ATTIVO');
  // Chi gestisce i mandati di tutti di solito non ne ha di propri
  const active = can(user, 'mandates.manage') ? mandates.filter((m) => m.status === 'ATTIVO') : mine;
  // Un portale non ancora attivato dall'amministrazione non si può collegare: non è un passo da fare
  const needed = [...new Set(mine.filter((m) => m.portalSync && myPortals.some((p) => p.id === m.portalId)).map((m) => m.portalId))];
  const linked = myPortals.filter((p) => p.account?.username);
  const missing = needed.filter((id) => !linked.some((p) => p.id === id));
  // Senza indirizzo un portale non si collega: non è un passo da fare
  const toLink = missing.filter((id) => myPortals.some((p) => p.id === id && isWebAddress(p.baseUrl)));

  const steps: Step[] = [
    {
      key: '/fornitori', to: '/fornitori', label: tr('Fornitori'),
      ...(suppliers.length ? { state: 'done' as const, status: suppliers.length === 1 ? tr('1 inserito') : tr('{{n}} inseriti', { n: suppliers.length }) } : { state: 'todo' as const, status: tr('Da inserire') })
    },
    {
      key: '/fornitori/agenzie', to: '/fornitori/agenzie', label: tr('Agenzie'),
      ...(agenciesOn.length ? { state: 'done' as const, status: agenciesOn.length === 1 ? tr('1 inserita') : tr('{{n}} inserite', { n: agenciesOn.length }) }
        : direct ? { state: 'optional' as const, status: tr('Non servono: mandato diretto') }
          : { state: 'todo' as const, status: tr('Da inserire') })
    },
    {
      key: '/fornitori/mandati', to: '/fornitori/mandati', label: tr('Mandati'),
      ...(active.length ? { state: 'done' as const, status: active.length === 1 ? tr('1 attivo') : tr('{{n}} attivi', { n: active.length }) } : { state: 'todo' as const, status: tr('Da inserire') })
    },
    ...(hasPortals ? [{
      key: '/fornitori/accessi', to: '/fornitori/accessi', label: tr('I miei accessi'),
      ...(missing.length ? (toLink.length ? { state: 'todo' as const, status: toLink.length === 1 ? tr('1 portale da collegare') : tr('{{n}} portali da collegare', { n: toLink.length }) } : { state: 'optional' as const, status: tr('Indirizzo del portale da inserire') })
        : linked.length ? { state: 'done' as const, status: linked.length === 1 ? tr('1 collegato') : tr('{{n}} collegati', { n: linked.length }) }
          : { state: 'optional' as const, status: tr('Nessuno da collegare') })
    }] : [])
  ];

  const NEXT: Record<string, { text: string; cta: string }> = {
    '/fornitori': { text: tr('Inserisci un fornitore'), cta: tr('Vai ai fornitori') },
    '/fornitori/agenzie': { text: tr('Inserisci un\'agenzia'), cta: tr('Vai alle agenzie') },
    '/fornitori/mandati': { text: tr('Aggiungi un mandato'), cta: tr('Vai ai mandati') },
    '/fornitori/accessi': { text: tr('Collega il tuo accesso'), cta: tr('Vai ai miei accessi') }
  };
  const todo = steps.find((s) => s.state === 'todo');
  if (loading || !todo) {
    return (
      <>
        <HubTabs title={title} tabs={tabs} />
        {INTRO[pathname] && <p className="max-w-3xl text-xs text-muted">{INTRO[pathname]}</p>}
      </>
    );
  }
  // Sulla pagina del passo da fare il pulsante è già lì
  const next = { text: NEXT[todo.key].text, cta: todo.to === pathname ? undefined : NEXT[todo.key].cta, key: todo.key, to: todo.to };
  return <StepBar label={tr('Passi da seguire')} steps={steps} current={pathname} next={next} intro={INTRO[pathname]} />;
}

export function MandatesHub({ base, title, tabs }: { base: string; title: string; tabs: HubTab[] }) {
  return (
    <MandateDataProvider>
      <div className="space-y-3">
        <Breadcrumbs currentLabel={title} />
        <TabHub base={base} title={title} tabs={tabs} nav={<MandateSteps title={title} tabs={tabs} />} />
      </div>
    </MandateDataProvider>
  );
}
