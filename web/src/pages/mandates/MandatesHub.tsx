import React from 'react';
import { useLocation } from 'react-router-dom';
import { can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { StepBar, type Step } from '../../components/StepBar';
import { TabHub, type HubTab } from '../../components/TabHub';
import { LoadError } from '../../components/ui';
import { MandateDataProvider, useMandateData } from './data';
import { tr } from '../../i18n';

const BASE = '/mandati';

/** Cosa si fa in ogni pagina, in parole semplici. */
const INTRO: Record<string, string> = {
  agenzie: tr('Inserisci le agenzie con cui lavori e i fornitori che offrono. Se lavori solo in modo diretto con i fornitori, passa ai mandati.'),
  portali: tr('Registra il portale o il CRM di un\'agenzia e abbinalo a lei. Lo fa l\'amministrazione, una volta sola. Senza portale si lavora lo stesso, inserendo le pratiche a mano.'),
  mandati: tr('Un mandato dice con chi lavora un agente: tramite un\'agenzia o diretto con un fornitore. Ogni pratica si collega al suo mandato.'),
  accessi: tr('Ogni agente collega qui il proprio accesso ai portali delle sue agenzie. Da quel momento stati, provvigioni e moduli arrivano da soli.')
};

/** Barra dei passi: sostituisce le linguette e calcola a che punto si è dai dati registrati. */
function MandateSteps() {
  const { user } = useAuth();
  const { portals: myPortals, connector } = usePortal();
  const { mandates, agencies, portals, loading, error, reload } = useMandateData();
  const { pathname } = useLocation();
  if (error) return <LoadError message={error} onRetry={() => void reload()} />;

  const current = pathname.split('/')[2] || 'agenzie';
  const agenciesOn = agencies.filter((a) => a.active);
  const direct = mandates.some((m) => m.kind === 'DIRETTO' && m.status === 'ATTIVO');
  const mine = mandates.filter((m) => m.userId === user?.id && m.status === 'ATTIVO');
  // Chi gestisce i mandati di tutti di solito non ne ha di propri
  const active = can(user, 'mandates.manage') ? mandates.filter((m) => m.status === 'ATTIVO') : mine;
  const portalsOn = portals.filter((p) => p.active);
  const unmatched = portalsOn.filter((p) => !agencies.some((a) => a.portalId === p.id));
  // Un portale non ancora attivato dall'amministrazione non si può collegare: non è un passo da fare
  const needed = [...new Set(mine.filter((m) => m.portalSync && myPortals.some((p) => p.id === m.portalId)).map((m) => m.portalId))];
  const linked = myPortals.filter((p) => p.account);
  const missing = needed.filter((id) => !linked.some((p) => p.id === id));
  const links = myPortals.filter((p) => p.linkOnly).length;

  const steps: Step[] = [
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
      ...(missing.length ? (connector ? { state: 'todo' as const, status: missing.length === 1 ? tr('1 portale da collegare') : tr('{{n}} portali da collegare', { n: missing.length }) } : { state: 'optional' as const, status: tr('Collegamento non installato') })
        : linked.length ? { state: 'done' as const, status: linked.length === 1 ? tr('1 collegato') : tr('{{n}} collegati', { n: linked.length }) }
          : { state: 'optional' as const, status: links ? (links === 1 ? tr('1 portale da aprire') : tr('{{n}} portali da aprire', { n: links })) : tr('Nessuno da collegare') })
    }
  ];

  const NEXT: Record<string, { text: string; cta: string }> = {
    agenzie: { text: tr('Prossimo passo: inserisci un\'agenzia'), cta: tr('Vai alle agenzie') },
    portali: { text: tr('Prossimo passo: abbina il portale alla sua agenzia'), cta: tr('Vai ai portali') },
    mandati: { text: tr('Prossimo passo: aggiungi un mandato'), cta: tr('Vai ai mandati') },
    accessi: { text: tr('Prossimo passo: collega il tuo accesso'), cta: tr('Vai ai miei accessi') }
  };
  const todo = steps.find((s) => s.state === 'todo');
  // Sulla pagina del passo da fare il pulsante è già lì: qui basta la spiegazione
  const next = loading || todo?.key === current ? null
    : todo ? { ...NEXT[todo.key], to: todo.to }
      : { text: tr('Tutto pronto.'), cta: tr('Vai ai clienti'), to: '/clienti' };
  return <StepBar label={tr('Passi da seguire')} steps={loading ? steps.map((s) => ({ ...s, state: 'neutral', status: '…' })) : steps} current={current} next={next} intro={INTRO[current]} />;
}

export function MandatesHub({ title, tabs }: { title: string; tabs: HubTab[] }) {
  return (
    <MandateDataProvider>
      <TabHub base={BASE} title={title} tabs={tabs} nav={<MandateSteps />} />
    </MandateDataProvider>
  );
}
