import { clientJourney, type JourneyStep } from '../../../../shared/src/client-journey';
import { StepBar, type NextStep, type Step } from '../../components/steps/StepBar';
import { statusLabel } from '../../components/records/StatusBadge';
import { fmtDate } from '../../lib/format';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

type Row = Record<string, any>;

/** Percorso della pratica in cima alla scheda cliente: il prossimo passo dipende dalla situazione attuale (`clientJourney`). */
export function ClientSteps({ clientId, data, tab }: {
  clientId: number;
  data: { client: Row; supplyPoints: Row[]; contracts: Row[]; media: Row[]; expiryWarningDays?: number; pdaAvailable?: boolean };
  tab: string;
}) {
  const { supplyPoints, contracts } = data;
  const { hasPortals } = usePortal();
  const j = clientJourney(data, localDay(), data.expiryWarningDays);
  const base = `/clienti/${clientId}`;
  const c = j.contract;
  const sp = c?.supplyPointId ? supplyPoints.find((s) => s.id === c.supplyPointId) : null;
  const supply = c ? [tr(c.commodity), sp?.code, c.supplierName].filter(Boolean).join(' · ') : '';
  const editTo = c ? `${base}/pratiche?pratica=${c.id}` : `${base}/pratiche`;
  const newTo = `${base}/pratiche?nuova=1${j.situation === 'rinnovo' && c ? `&da=${c.id}` : ''}`;
  const checkTo = `/offerte/verifica?clientId=${clientId}`;
  const renew = j.situation === 'rinnovo';
  // La PDA di una pratica già inserita porta l'agenzia del suo mandato; quella di un rinnovo o dopo un KO è di una pratica nuova
  const pdaTo = `/offerte/pda?clientId=${clientId}${c && !renew && j.situation !== 'ko' ? `&pratica=${c.id}` : ''}`;

  const withPda = data.pdaAvailable !== false;
  const allSteps: Step[] = [
    {
      key: 'dati', to: base, label: tr('Dati cliente'), state: j.steps.dati,
      status: j.missing === 'nome' ? tr('Manca il nome') : j.missing === 'identita' ? tr('Manca CF o P.IVA') : j.missing === 'contatto' ? tr('Manca un contatto') : j.missing === 'documento' ? tr('Documento scaduto') : tr('Completi')
    },
    { key: 'utenza', to: `${base}/utenze`, label: tr('Fornitura'), state: j.steps.utenza, status: supplyPoints.length === 0 ? tr('Da inserire') : supplyPoints.length === 1 ? tr('1 fornitura') : tr('{{n}} forniture', { n: supplyPoints.length }) },
    { key: 'verifica', to: checkTo, label: tr('Verifica regole'), state: j.steps.verifica, status: tr('Prima di ogni pratica') },
    { key: 'pda', to: pdaTo, label: 'PDA', state: j.steps.pda, status: j.steps.pda === 'done' ? tr('In archivio') : j.steps.pda === 'todo' ? tr('Da compilare') : tr('Non in archivio') },
    { key: 'pratica', to: `${base}/pratiche`, label: tr('Pratica'), state: j.steps.pratica, status: renew ? tr('Rinnovo da creare') : contracts.length === 0 ? tr('Da creare') : contracts.length === 1 ? tr('1 pratica') : tr('{{n}} pratiche', { n: contracts.length }) },
    { key: 'esito', to: editTo, label: tr('Esito'), state: j.steps.esito, status: c ? statusLabel(c.status) : tr('Dopo la pratica') }
  ];

  const steps = allSteps.filter((s) => withPda || s.key !== 'pda');

  const data1: Record<string, Omit<NextStep, 'key'>> = {
    nome: { text: tr('Completa i dati del cliente'), detail: tr('Serve il nome o la ragione sociale.'), to: base, cta: tr('Apri anagrafica') },
    identita: { text: tr('Completa i dati del cliente'), detail: tr('Serve il codice fiscale o la partita IVA.'), to: base, cta: tr('Apri anagrafica') },
    contatto: { text: tr('Completa i dati del cliente'), detail: tr('Serve almeno un cellulare o un\'email.'), to: base, cta: tr('Apri anagrafica') },
    documento: { text: tr('Aggiorna il documento d\'identità'), detail: tr('Quello registrato è scaduto: per firmare serve un documento valido.'), to: base, cta: tr('Apri anagrafica') }
  };
  const doNext = (k: JourneyStep): Omit<NextStep, 'key'> => {
    switch (k) {
      case 'dati': return data1[j.missing!];
      case 'utenza': return { text: tr('Aggiungi la fornitura'), detail: tr('Servono il POD o il PDR e i consumi, li trovi in bolletta.'), to: `${base}/utenze`, cta: tr('Vai alle forniture') };
      case 'pda': return {
        text: renew ? tr('Compila la PDA del rinnovo') : tr('Compila la PDA'), detail: tr('Prima verifica le regole del fornitore, per evitare un KO.'),
        to: pdaTo, cta: tr('Compila PDA'), extra: { to: checkTo, label: tr('Verifica regole') }
      };
      case 'pratica': return j.situation === 'bozza'
        ? { text: tr('Fai firmare e aggiorna la pratica'), detail: tr('È ancora in bozza: dopo la firma imposta lo stato Firmato.'), to: editTo, cta: tr('Aggiorna la pratica') }
        : { text: renew ? tr('Crea la pratica di rinnovo') : tr('Crea la pratica'), detail: withPda ? tr('La PDA è in archivio: registra fornitore, offerta e data di firma.') : tr('Prima verifica le regole del fornitore, per evitare un KO. Poi registra fornitore, offerta e data di firma.'), to: newTo, cta: tr('Nuova pratica'), ...(withPda ? {} : { extra: { to: checkTo, label: tr('Verifica regole') } }) };
      default: return j.situation === 'ko'
        ? { text: tr('Risolvi il KO'), detail: c?.koReason ? tr('Motivo: {{reason}}. Correggi e aggiorna lo stato, oppure crea una pratica nuova.', { reason: c.koReason }) : tr('Correggi il problema e aggiorna lo stato, oppure crea una pratica nuova.'), to: editTo, cta: tr('Aggiorna la pratica'), extra: { to: newTo, label: tr('Nuova pratica') } }
        : j.situation === 'invio'
          ? { text: hasPortals ? tr('Carica la pratica sul portale del mandante') : tr('Invia la pratica al mandante'), detail: tr('«Copia dati», qui sopra, prepara i dati da incollare. Poi imposta lo stato In lavorazione.'), to: editTo, cta: tr('Aggiorna la pratica') }
          : j.situation === 'attesa'
            ? { text: tr('Attendi l\'esito e aggiorna lo stato'), detail: tr('Quando la fornitura parte, imposta Attivo e la data di attivazione.'), to: editTo, cta: tr('Aggiorna la pratica') }
            : { text: tr('Inserisci la data di scadenza'), detail: tr('La fornitura è attiva ma senza scadenza non compare nello Scadenzario.'), to: editTo, cta: tr('Aggiorna la pratica') };
    }
  };

  const situation: Record<typeof j.situation, string> = {
    nuova: tr('Nuova pratica'),
    ko: tr('Pratica KO'),
    rinnovo: c?.expiryDate && c.expiryDate < localDay() ? tr('Rinnovo: fornitura scaduta il {{date}}', { date: fmtDate(c.expiryDate) }) : c?.expiryDate ? tr('Rinnovo: fornitura in scadenza il {{date}}', { date: fmtDate(c.expiryDate) }) : tr('Rinnovo: fornitura scaduta'),
    bozza: tr('Pratica in bozza'),
    invio: tr('Pratica firmata'),
    attesa: tr('Pratica in lavorazione'),
    scadenza: tr('Fornitura attiva'),
    ok: c?.expiryDate && c.status === 'ATTIVO' ? tr('Niente da fare: prossima scadenza il {{date}}', { date: fmtDate(c.expiryDate) }) : tr('Niente da fare')
  };

  const here = tab === 'anagrafica' ? base : `${base}/${tab}`;
  const step = j.next ? doNext(j.next) : null;
  const next: NextStep | null = step && j.next ? { ...step, key: j.next, cta: step.to === here ? undefined : step.cta } : null;
  return (
    <StepBar
      label={tr('Percorso della pratica')}
      steps={steps}
      next={next}
      intro={<><b className="text-slate-900">{situation[j.situation]}</b>{supply && <span className="text-muted"> · {supply}</span>}{j.others > 0 && <span className="text-muted"> · {j.others === 1 ? tr('un\'altra pratica richiede attenzione') : tr('altre {{n}} pratiche richiedono attenzione', { n: j.others })}</span>}</>}
    />
  );
}
