import { useState } from 'react';
import { Link } from 'react-router-dom';
import { openSteps, type FirstStep, type StepGap, type StepKey } from '@shared/first-steps';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { StepCircle } from './StepCircle';
import { Button, buttonClass, useToast } from '../ui';
import { MISSING_LABEL } from '../records/useConfirmMissing';

export interface FirstStepsData {
  admin?: FirstStep[];
  agent?: FirstStep[];
  adminCompleted: boolean;
  agentCompleted: boolean;
  hidden: boolean;
  worksAlone: boolean;
  agents: Array<{ id: number; name: string; username: string | null; passwordChanged: boolean; steps: FirstStep[] }>;
}

const GAP: Record<Exclude<StepGap, keyof typeof MISSING_LABEL>, string> = {
  inquadramento: tr('Inquadramento'), datiInquadramento: tr('Gli altri dati richiesti dal tuo inquadramento'),
  nomeCompleto: tr('Nome e cognome, o ragione sociale'), codiceFiscaleOPiva: tr('Codice fiscale o partita IVA validi'), cellulare: tr('Cellulare'), email: tr('Email'),
  datiErrati: tr('Un dato da correggere: lo trovi in Da completare'), mandatoNonAttivo: tr('Mandato sospeso o cessato'), mandatoFuoriDate: tr('Mandato fuori dalle sue date'),
  mandatoSenzaFornitori: tr('Nessun fornitore nell\'agenzia del mandato'), codiceAgente: tr('Codice agente: aggiungilo quando lo ricevi')
};
const gapLabel = (g: StepGap): string => (g in MISSING_LABEL ? MISSING_LABEL[g as keyof typeof MISSING_LABEL] : GAP[g as keyof typeof GAP]);

const STEP: Record<StepKey, { title: string; text: string; to: string; cta: string; extra?: { to: string; label: string } }> = {
  organizzazione: { title: tr('Nome dell\'azienda'), text: tr('La ragione sociale mandataria, da riportare sulle PDA quando l\'agente non ha un\'agenzia.'), to: '/impostazioni/azienda#organizzazione', cta: tr('Apri Organizzazione') },
  copie: { title: tr('Copie di sicurezza'), text: tr('Per ora si fanno accanto ai dati, sullo stesso disco. In una cartella su un altro disco o sincronizzata restano anche se il PC si guasta.'), to: '/impostazioni/dati#copie', cta: tr('Scegli la cartella') },
  fornitori: { title: tr('Fornitori'), text: tr('Con chi lavorano gli agenti: si scelgono dall\'elenco ufficiale di ARERA o si scrivono a mano.'), to: '/fornitori?elenco=1', cta: tr('Scegli dall\'elenco'), extra: { to: '/fornitori', label: tr('Aggiungi a mano') } },
  agenzie: { title: tr('Agenzie e mandati'), text: tr('Con quali fornitori lavori tramite un\'agenzia e con quali in modo diretto.'), to: '/fornitori/agenzie', cta: tr('Apri le agenzie'), extra: { to: '/fornitori/mandati', label: tr('Apri i mandati') } },
  modulo: { title: tr('Modulo dell\'agenzia'), text: tr('Se l\'agenzia ti ha dato un file .wattly-modulo, importalo e accendilo: porta le sue regole e i suoi documenti.'), to: '/impostazioni/moduli', cta: tr('Apri i moduli') },
  portale: { title: tr('Portale dell\'agenzia'), text: tr('Abbina il portale all\'agenzia che lo usa: arrivano da soli stati, provvigioni e modulistica.'), to: '/fornitori/agenzie', cta: tr('Abbina il portale') },
  agente: { title: tr('Primo agente'), text: tr('Crea l\'utente e consegnagli nome utente e password provvisoria. Se segui tu i clienti, scegli «Lavoro da solo».'), to: '/impostazioni/utenti?nuovo=1#elenco', cta: tr('Crea l\'agente') },
  dati: { title: tr('I miei dati'), text: tr('Inquadramento, nome, codice fiscale o partita IVA, cellulare ed email.'), to: '/impostazioni/profilo#account', cta: tr('Completa i miei dati') },
  mandato: { title: tr('Il mio mandato'), text: tr('Con quali fornitori o agenzie lavori, e con quale codice agente.'), to: '/fornitori/mandati', cta: tr('Aggiungi un mandato') },
  cliente: { title: tr('Primo cliente'), text: tr('A mano, da una bolletta o importando l\'elenco che usavi finora.'), to: '/clienti?nuovo=1', cta: tr('Nuovo cliente'), extra: { to: '/clienti/importa', label: tr('Importa da Excel/CSV') } },
  fornitura: { title: tr('Prima fornitura'), text: tr('POD o PDR valido e indirizzo completo.'), to: '/clienti', cta: tr('Aggiungi la fornitura') },
  pratica: { title: tr('Prima pratica'), text: tr('Collegata al mandato e alla fornitura.'), to: '/clienti', cta: tr('Aggiungi la pratica') }
};
const CLIENT_TAB: Partial<Record<StepKey, string>> = { cliente: 'anagrafica', fornitura: 'utenze', pratica: 'pratiche' };

/** Passi da proporre in Oggi: prima si prepara l'app, poi si arriva alla prima pratica. Ciò che è già stato completato non torna. */
export const stepsToShow = (d: FirstStepsData | null): FirstStep[] | undefined =>
  !d ? undefined : !d.adminCompleted && openSteps(d.admin) > 0 ? d.admin : !d.agentCompleted && openSteps(d.agent) > 0 ? d.agent : undefined;

/** Dove si completa un passo e come si chiama il pulsante. Un cliente già iniziato si completa, non se ne crea un altro. */
function stepLink(s: FirstStep): { to: string; label: string } {
  const { to, cta } = STEP[s.key];
  const tab = CLIENT_TAB[s.key];
  return {
    to: tab && s.clientId ? `/clienti/${s.clientId}/${tab}` : to,
    label: s.key === 'cliente' && s.clientId ? tr('Completa la scheda') : s.missing.length > 0 && tab ? tr('Completa') : cta
  };
}

/** Il primo passo da fare, in una riga. */
export function NextStep({ steps }: { steps: FirstStep[] }) {
  const next = steps.find((s) => s.state === 'daFare');
  if (!next) return null;
  const { to, label } = stepLink(next);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-slate-700">{tr('Prossimo:')} <strong className="font-semibold">{STEP[next.key].title}</strong></span>
      <Link to={to} className={buttonClass('secondary', 'sm')}>{label}</Link>
    </div>
  );
}

/** «Lavoro da solo», accanto a «Crea l'agente». */
export function WorkAloneButton({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    setBusy(true);
    try { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ worksAlone: true }) }); onDone(); } catch (e) { toast.error((e as Error).message); setBusy(false); }
  };
  return <Button size="sm" disabled={busy} onClick={() => void choose()}>{tr('Lavoro da solo')}</Button>;
}

/** Elenco dei passi: cosa è fatto, cosa manca di preciso e dove si completa. */
export function FirstStepList({ steps, extra }: { steps: FirstStep[]; extra?: Partial<Record<StepKey, React.ReactNode>> }) {
  const next = steps.findIndex((s) => s.state === 'daFare');
  return (
    <ol className="divide-y divide-line">
      {steps.map((s, i) => {
        const { title, text, extra: other } = STEP[s.key];
        const link = stepLink(s);
        const finished = s.state === 'fatto';
        return (
          <li key={s.key} className="px-4 py-3 flex flex-wrap items-center gap-3">
            <StepCircle n={i + 1} done={finished} current={i === next} />
            <div className="min-w-48 flex-1">
              <div className={`text-xs font-semibold ${finished ? 'text-muted' : 'text-slate-900'}`}>{title}{s.state !== 'daFare' && <span className="font-normal"> · {finished ? tr('fatto') : tr('facoltativo')}</span>}</div>
              {!finished && <div className="text-xs text-muted">{text}</div>}
              {s.missing.length > 0 && <div className="text-xs text-amber-800">{finished ? tr('Da ricordare:') : tr('Manca:')} {s.missing.map(gapLabel).join(', ')}</div>}
            </div>
            {!finished && (
              <div className="flex flex-wrap gap-2">
                {extra?.[s.key]}
                {other && !s.clientId && <Link to={other.to} className={buttonClass('secondary', 'sm')}>{other.label}</Link>}
                <Link to={link.to} className={buttonClass(i === next ? 'primary' : 'secondary', 'sm')}>{link.label}</Link>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
