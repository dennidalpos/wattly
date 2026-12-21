import React from 'react';
import { StepBar, type Step } from '../../components/StepBar';
import { statusLabel } from '../../components/StatusBadge';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/**
 * Percorso di una pratica, dalla scheda del cliente: dati, utenza, verifica, PDA, pratica, esito.
 * Finché non c'è nessuna pratica i passi mancanti sono "da fare"; dopo, sono solo un'informazione
 * (molti clienti arrivano da import o dal portale, senza PDA e senza utenza).
 */
export function ClientSteps({ clientId, data, tab }: { clientId: number; data: { client: Row; supplyPoints: Row[]; contracts: Row[]; media: Row[] }; tab: string }) {
  const { client, supplyPoints, contracts, media } = data;
  const base = `/clienti/${clientId}`;
  const started = contracts.length > 0;
  const missing = started ? 'neutral' as const : 'todo' as const;
  const idOk = client.clientType === 'PRIVATE' ? Boolean(client.codiceFiscale) : Boolean(client.partitaIva || client.codiceFiscale);
  const contactOk = Boolean(client.cellulare || client.email || client.rappCellulare || client.emailAmm);
  const pda = media.some((m) => String(m.category).startsWith('PDA_'));
  const last = [...contracts].sort((a, b) => String(b.signDate || '').localeCompare(String(a.signDate || '')) || b.id - a.id)[0];

  const steps: Step[] = [
    { key: 'dati', to: base, label: tr('Dati cliente'), state: idOk && contactOk ? 'done' : missing, status: !idOk ? tr('Manca CF o P.IVA') : !contactOk ? tr('Manca un contatto') : tr('Completi') },
    { key: 'utenza', to: `${base}/utenze`, label: tr('Utenza'), state: supplyPoints.length ? 'done' : missing, status: supplyPoints.length === 0 ? tr('Da inserire') : supplyPoints.length === 1 ? tr('1 utenza') : tr('{{n}} utenze', { n: supplyPoints.length }) },
    { key: 'verifica', to: `/offerte/verifica?clientId=${clientId}`, label: tr('Verifica regole'), state: 'neutral', status: tr('Prima di ogni pratica') },
    { key: 'pda', to: `/offerte/pda?clientId=${clientId}`, label: 'PDA', state: pda ? 'done' : missing, status: pda ? tr('In archivio') : tr('Da compilare') },
    { key: 'pratica', to: `${base}/pratiche`, label: tr('Pratica'), state: started ? 'done' : 'todo', status: started ? (contracts.length === 1 ? tr('1 pratica') : tr('{{n}} pratiche', { n: contracts.length })) : tr('Da creare') },
    {
      key: 'esito', to: `${base}/pratiche`, label: tr('Esito'),
      state: !last ? 'neutral' : last.status === 'KO' ? 'todo' : ['ATTIVO', 'DA_FATTURARE', 'PAGATO'].includes(last.status) ? 'done' : 'neutral',
      status: last ? tr('Ultima: {{status}}', { status: statusLabel(last.status) }) : tr('Dopo la pratica')
    }
  ];

  const here = tab === 'anagrafica' ? base : `${base}/${tab}`;
  const next = started ? null
    : !idOk || !contactOk ? { text: tr('Prossimo passo: completa i dati del cliente'), to: base, cta: tr('Apri anagrafica') }
      : supplyPoints.length === 0 ? { text: tr('Prossimo passo: aggiungi l\'utenza'), to: `${base}/utenze`, cta: tr('Vai alle utenze') }
        : !pda ? { text: tr('Prossimo passo: verifica le regole, poi compila la PDA'), to: `/offerte/verifica?clientId=${clientId}`, cta: tr('Verifica fattibilità') }
          : { text: tr('Prossimo passo: crea la pratica'), to: `${base}/pratiche`, cta: tr('Vai alle pratiche') };
  return <StepBar label={tr('Percorso della pratica')} steps={steps} next={next?.to === here ? { ...next, cta: undefined } : next} />;
}
