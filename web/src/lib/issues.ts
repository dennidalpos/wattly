import { ISSUE_KINDS, issueKind } from '@shared/issues';
import type { AttachmentKey, IssueArea, IssueCode, IssueLevel, MapKey, WrongKey } from '@shared/issues';
import type { CfMismatch } from '@shared/validators';
import { MISSING_LABEL } from '../components/records/useConfirmMissing';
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

const WRONG: Record<WrongKey | MapKey | AttachmentKey, string> = {
  cfDiverso: tr('Codice fiscale e dati della persona non corrispondono'), comuneProvincia: tr('Comune e provincia non corrispondono'),
  comuneProvinciaFornitura: tr('Comune e provincia della fornitura non corrispondono'), dateDocumento: tr('Documento: la scadenza è prima del rilascio'),
  documentoScaduto: tr('Documento scaduto'), pecNonValida: tr('PEC non valida (dominio email ordinario)'),
  reaErrato: tr('Numero REA errato'), atecoErrato: tr('Codice ATECO errato'), sdiErrato: tr('Codice SDI errato'),
  remiErrato: tr('Codice REMI errato'), profiloGasErrato: tr('Profilo di prelievo gas errato'),
  visuraScaduta: tr('Visura camerale oltre 6 mesi'), capProvincia: tr('CAP non coerente con la provincia'), capProvinciaFornitura: tr('CAP della fornitura non coerente con la provincia'),
  potenzaIncoerente: tr('Potenza disponibile inferiore alla potenza impegnata'), belfioreNonTrovato: tr('Comune di nascita del codice fiscale non in elenco: può essere un comune soppresso'),
  cfErrato: tr('Codice fiscale errato'), pivaErrata: tr('Partita IVA errata'), ibanErrato: tr('IBAN errato'), telefonoErrato: tr('Telefono errato'),
  emailErrata: tr('Email errata'), capErrato: tr('CAP errato'), capFornituraErrato: tr('CAP della fornitura errato'), provinciaErrata: tr('Provincia errata'), codiceUtenzaErrato: tr('POD / PDR errato'),
  clienteDoppio: tr('Possibile cliente doppio'), utenzaDoppia: tr('POD / PDR anche in un\'altra scheda'), praticaScaduta: tr('Contratto scaduto: da rinnovare o chiudere'),
  indirizzoNonTrovato: tr('Indirizzo di fornitura non trovato sulla mappa'), indirizzoSoloVia: tr('Civico della fornitura non trovato sulla mappa'),
  consensoSenzaModulo: tr('Privacy firmata o contratto firmato (consenso privacy già spuntato)'),
  contrattoFirmato: tr('Contratto firmato della pratica'), copiaDocumento: tr('Copia del documento d\'identità'),
  visuraCamerale: tr('Visura camerale obbligatoria (azienda)'),
  docIntestatarioCc: tr('Documento intestatario C/C diverso'),
  permessoSoggiorno: tr('Permesso di soggiorno'),
  delegaImmobile: tr('Delega / titolo immobile'),
  nominaAmministratore: tr('Nomina amministratore / delibera condominio'),
  bollettaFornitura: tr('Bolletta della fornitura')
};

export const issueLabel = (code: IssueCode): string => (code in WRONG ? WRONG[code as keyof typeof WRONG] : MISSING_LABEL[code as keyof typeof MISSING_LABEL]);

/** Dati della persona che il codice fiscale smentisce. */
export const CF_PARTS: Record<CfMismatch, string> = { cognome: tr('cognome'), nome: tr('nome'), nascita: tr('data di nascita'), sesso: tr('sesso'), luogoNascita: tr('luogo di nascita') };

/** Prima i campi errati, poi quelli vuoti, gli allegati e ciò che va solo controllato. */
export const byKind = (a: IssueGroup, b: IssueGroup): number => ISSUE_KINDS.indexOf(issueKind(a.code)) - ISSUE_KINDS.indexOf(issueKind(b.code));

/** Dove si sistema: la linguetta giusta della scheda cliente. */
export const issueTo = (g: IssueGroup): string => `/clienti/${g.clientId}${g.area === 'utenza' ? '/utenze' : g.area === 'pratica' ? '/pratiche' : ''}`;

export const issueDetail = (g: IssueGroup): string => {
  const dates = g.code === 'praticaScaduta' || g.code === 'dateDocumento' ? g.details.map((d) => d.replace(/\d{4}-\d{2}-\d{2}/g, (x) => fmtDate(x))) : g.details;
  return dates.slice(0, 4).map((d) => (g.code === 'cfDiverso' ? d.split(' · ').map((x) => CF_PARTS[x as CfMismatch] ?? x).join(' · ') : tr(d))).join(', ') + (dates.length > 4 ? ` (+${dates.length - 4})` : '');
};

export const acceptIssue = (g: IssueGroup, accepted: boolean, wholeClient = false): Promise<unknown> =>
  api('/api/issues/accept', { method: 'POST', body: JSON.stringify({ clientId: g.clientId, code: g.code, accepted, wholeClient }) });
