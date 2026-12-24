import { useRef } from 'react';
import type { MissingKey } from '@shared/missing-data';
import { tr } from '../../i18n';
import { useConfirm } from '../ui/ConfirmDialog';

export const MISSING_LABEL: Record<MissingKey, string> = {
  cognome: tr('Cognome'), nome: tr('Nome'), ragioneSociale: tr('Ragione sociale'), codiceFiscale: tr('Codice fiscale'),
  partitaIva: tr('Partita IVA o codice fiscale'), contatto: tr('Cellulare o email'), indirizzo: tr('Indirizzo di residenza o della sede'),
  documento: tr('Numero del documento d\'identità'), iban: 'IBAN', rappresentante: tr('Legale rappresentante'),
  codiceUtenza: tr('Codice POD / PDR'), pod: tr('Codice POD (Luce)'), pdr: tr('Codice PDR (Gas)'), commodity: tr('Luce o gas'),
  indirizzoFornitura: tr('Indirizzo di fornitura'), fornitoreAttuale: tr('Fornitore attuale'), consumo: tr('Consumo annuo'),
  mandato: tr('Mandato'), utenza: tr('Fornitura POD/PDR'), offerta: tr('Offerta / CTE'), stato: tr('Stato (sarà Bozza)'), dataFirma: tr('Data firma')
};

export const missingLabels = (keys: MissingKey[]): string[] => keys.map((k) => MISSING_LABEL[k]);

/**
 * Domanda prima di salvare con dati mancanti: li elenca e lascia andare avanti. Vera se non manca nulla o se si conferma.
 * Con `once` la stessa domanda (stessa chiave, stessi dati) non si ripete finché la pagina resta aperta.
 */
export function useConfirmMissing() {
  const confirm = useConfirm();
  const agreed = useRef(new Set<string>());
  return async (labels: string[], { confirmLabel = tr('Salva comunque'), note, once }: { confirmLabel?: string; note?: string; once?: string } = {}): Promise<boolean> => {
    if (labels.length === 0) return true;
    const key = once === undefined ? null : [once, ...labels].join('|');
    if (key && agreed.current.has(key)) return true;
    const ok = await confirm({
      title: tr('Mancano alcuni dati'),
      message: (
        <div className="space-y-2">
          <ul className="list-disc pl-5 text-slate-900">{labels.map((l) => <li key={l}>{l}</li>)}</ul>
          <p>{note || tr('Puoi andare avanti e completarli in seguito.')}</p>
        </div>
      ),
      confirmLabel,
      cancelLabel: tr('Torna a completare')
    });
    if (ok && key) agreed.current.add(key);
    return ok;
  };
}
