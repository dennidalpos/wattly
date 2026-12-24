import type { ConsentKey, IssueArea, IssueCode, IssueLevel, MapKey, WrongKey } from '@shared/issues';
import { MISSING_LABEL } from '../components/useConfirmMissing';
import { api } from '../api/client';
import { fmtDate } from './format';
import { tr } from '../i18n';

/** Riga di /api/issues: un problema di un cliente, con tutte le utenze o pratiche interessate. */
export interface IssueGroup {
  clientId: number;
  clientName: string;
  agentName: string | null;
  code: IssueCode;
  level: IssueLevel;
  area: IssueArea;
  accepted: boolean;
  refs: number[];
  details: string[];
  /** Indirizzi da vedere sulla mappa. */
  addresses?: string[];
  other?: { id: number | null; name: string | null };
}

const WRONG: Record<WrongKey | MapKey | ConsentKey, string> = {
  cfDiverso: tr('Codice fiscale e dati della persona non corrispondono'), comuneProvincia: tr('Comune e provincia non corrispondono'),
  comuneProvinciaFornitura: tr('Comune e provincia della fornitura non corrispondono'), dateDocumento: tr('Documento: la scadenza è prima del rilascio'),
  cfErrato: tr('Codice fiscale errato'), pivaErrata: tr('Partita IVA errata'), ibanErrato: tr('IBAN errato'), telefonoErrato: tr('Telefono errato'),
  emailErrata: tr('Email errata'), capErrato: tr('CAP errato'), provinciaErrata: tr('Provincia errata'), codiceUtenzaErrato: tr('POD / PDR errato'),
  clienteDoppio: tr('Possibile cliente doppio'), utenzaDoppia: tr('POD / PDR anche in un\'altra scheda'), praticaScaduta: tr('Contratto scaduto: da rinnovare o chiudere'),
  indirizzoNonTrovato: tr('Indirizzo di fornitura non trovato sulla mappa'), indirizzoSoloVia: tr('Civico della fornitura non trovato sulla mappa'),
  consensoSenzaModulo: tr('Consenso privacy senza contratto o privacy firmata')
};

export const issueLabel = (code: IssueCode): string => (code in WRONG ? WRONG[code as keyof typeof WRONG] : MISSING_LABEL[code as keyof typeof MISSING_LABEL]);

/** Dove si sistema: la linguetta giusta della scheda cliente. */
export const issueTo = (g: IssueGroup): string => `/clienti/${g.clientId}${g.area === 'utenza' ? '/utenze' : g.area === 'pratica' ? '/pratiche' : ''}`;

export const issueDetail = (g: IssueGroup): string => {
  const dates = g.code === 'praticaScaduta' || g.code === 'dateDocumento' ? g.details.map((d) => d.replace(/\d{4}-\d{2}-\d{2}/g, (x) => fmtDate(x))) : g.details;
  return dates.slice(0, 4).map((d) => tr(d)).join(', ') + (dates.length > 4 ? ` (+${dates.length - 4})` : '');
};

export const acceptIssue = (g: IssueGroup, accepted: boolean, wholeClient = false): Promise<unknown> =>
  api('/api/issues/accept', { method: 'POST', body: JSON.stringify({ clientId: g.clientId, code: g.code, accepted, wholeClient }) });
