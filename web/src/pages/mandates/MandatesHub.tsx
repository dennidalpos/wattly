import { useLocation } from 'react-router-dom';
import { can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { StepBar, type Step } from '../../components/steps/StepBar';
import { HubTabs, TabHub, type HubTab } from '../../components/layout/TabHub';
import { LoadError } from '../../components/ui';
import { MandateDataProvider, useMandateData } from './data';
import { tr } from '../../i18n';

const BASE = '/mandati';

/** Cosa si fa in ogni pagina, in parole semplici. */
const INTRO: Record<string, string> = {
  fornitori: tr('Inserisci i fornitori con cui lavori, diretti o tramite un\'agenzia: basta il nome. Le loro regole stanno in Vendita → Fornitori e regole.'),
  agenzie: tr('Inserisci le agenzie con cui lavori e i fornitori che offrono. Se lavori solo in modo diretto con i fornitori, passa ai mandati.'),
  portali: tr('Registra il portale o il CRM di un\'agenzia e abbinalo a lei. Lo fa l\'amministrazione, una volta sola. Senza portale si lavora lo stesso, inserendo le pratiche a mano.'),
  mandati: tr('Un mandato dice con chi lavora un agente: tramite un\'agenzia o diretto con un fornitore. Ogni pratica si collega al suo mandato.'),
  accessi: tr('Ogni agente collega qui il proprio accesso ai portali delle sue agenzie. Da quel momento stati, provvigioni e moduli arrivano da soli.')
};

/** Finché manca qualcosa mostra i passi, calcolati dai dati registrati; quando è tutto fatto resta solo la spiegazione della pagina. */
function MandateSteps({ title, tabs }: { title: string; tabs: HubTab[] }) {
  const { user } = useAuth();
  const { portals: myPortals } = usePortal();
  const { mandates, agencies, portals, suppliers, loading, error, reload } = useMandateData();
  const { pathname } = useLocation();
  if (error) return <LoadError message={error} onRetry={() => void reload()} />;

  const current = pathname.split('/')[2] || 'fornitori';
  const agenciesOn = agencies.filter((a) => a.active);
  const direct = mandates.some((m) => m.kind === 'DIRETTO' && m.status === 'ATTIVO');
  const mine = mandates.filter((m) => m.userId === user?.id && m.status === 'ATTIVO');
  // Chi gestisce i mandati di tutti di solito non ne ha di propri
  const active = can(user, 'mandates.manage') ? mandates.filter((m) => m.status === 'ATTIVO') : mine;
  const portalsOn = portals.filter((p) => p.active);
  const unmatched = portalsOn.filter((p) => !agencies.some((a) => a.portalId === p.id));
  // Un portale non ancora attivato dall'amministrazione non si può collegare: non è un passo da fare
  const needed = [...new Set(mine.filter((m) => m.portalSync && myPortals.some((p) => p.id === m.portalId)).map((m) => m.portalId))];
  const linked = myPortals.filter((p) => p.account?.username);
  const missing = needed.filter((id) => !linked.some((p) => p.id === id));
  // Senza il suo modulo un portale non si collega: non è un passo da fare
  const toLink = missing.filter((id) => myPortals.some((p) => p.id === id && p.moduleOn));
  const links = myPortals.filter((p) => p.linkOnly).length;

  const steps: Step[] = [
    {
      key: 'fornitori', to: `${BASE}/fornitori`, label: tr('Fornitori'),
      ...(suppliers.length ? { state: 'done' as const, status: suppliers.length === 1 ? tr('1 inserito') : tr('{{n}} inseriti', { n: suppliers.length }) } : { state: 'todo' as const, status: tr('Da inserire') })
    },
    {
      key: 'agenzie', to: `${BASE}/agenzie`, label: tr('Agenzie'),
      ...(agenciesOn.length ? { state: 'done' as const, status: agenciesOn.length === 1 ? tr('1 inserita') : tr('{{n}} inserite', { n: agenciesOn.length }) }
        : direct ? { state: 'optional' as const, status: tr('Non servono: mandato diretto') }
          : { state: 'todo' as const, status: tr('Da inserire') })
    },
    ...(can(user, 'settings.manage') ? [{
      key: 'portali', to: `${BASE}/portali`, label: tr('Portali'),
      ...(unmatched.length ? { state: 'todo' as const, status: tr('{{n}} da abbinare a un\'agenzia', { n: unmatched.length }) }
        : portalsOn.length ? { state: 'done' as const, status: portalsOn.length === 1 ? tr('1 registrato') : tr('{{n}} registrati', { n: portalsOn.length }) }
          : { state: 'optional' as const, status: tr('Facoltativo') })
    }] : []),
    {
      key: 'mandati', to: `${BASE}/mandati`, label: tr('Mandati'),
      ...(active.length ? { state: 'done' as const, status: active.length === 1 ? tr('1 attivo') : tr('{{n}} attivi', { n: active.length }) } : { state: 'todo' as const, status: tr('Da inserire') })
    },
    {
      key: 'accessi', to: `${BASE}/accessi`, label: tr('I miei accessi'),
      ...(missing.length ? (toLink.length ? { state: 'todo' as const, status: toLink.length === 1 ? tr('1 portale da collegare') : tr('{{n}} portali da collegare', { n: toLink.length }) } : { state: 'optional' as const, status: tr('Modulo del portale non attivo') })
        : linked.length ? { state: 'done' as const, status: linked.length === 1 ? tr('1 collegato') : tr('{{n}} collegati', { n: linked.length }) }
          : { state: 'optional' as const, status: links ? (links === 1 ? tr('1 portale da aprire') : tr('{{n}} portali da aprire', { n: links })) : tr('Nessuno da collegare') })
    }
  ];

  const NEXT: Record<string, { text: string; cta: string }> = {
    fornitori: { text: tr('Inserisci un fornitore'), cta: tr('Vai ai fornitori') },
    agenzie: { text: tr('Inserisci un\'agenzia'), cta: tr('Vai alle agenzie') },
    portali: { text: tr('Abbina il portale alla sua agenzia'), cta: tr('Vai ai portali') },
    mandati: { text: tr('Aggiungi un mandato'), cta: tr('Vai ai mandati') },
    accessi: { text: tr('Collega il tuo accesso'), cta: tr('Vai ai miei accessi') }
  };
  const todo = steps.find((s) => s.state === 'todo');
  if (loading || !todo) {
    return (
      <>
        <HubTabs base={BASE} title={title} tabs={tabs} wide />
        {INTRO[current] && <p className="max-w-3xl text-xs text-muted">{INTRO[current]}</p>}
      </>
    );
  }
  // Sulla pagina del passo da fare il pulsante è già lì
  const next = { text: NEXT[todo.key].text, cta: todo.key === current ? undefined : NEXT[todo.key].cta, key: todo.key, to: todo.to };
  return <StepBar label={tr('Passi da seguire')} steps={steps} current={current} next={next} intro={INTRO[current]} />;
}

export function MandatesHub({ title, tabs }: { title: string; tabs: HubTab[] }) {
  return (
    <MandateDataProvider>
      <TabHub base={BASE} title={title} tabs={tabs} wide nav={<MandateSteps title={title} tabs={tabs} />} />
    </MandateDataProvider>
  );
}
