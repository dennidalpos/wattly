/**
 * Riferimenti alle norme usate dal gestionale, con i collegamenti ai testi ufficiali (#231).
 * Ogni voce dice solo ciò che è scritto nel testo. Nessuna connessione automatica: il collegamento si apre solo se premuto,
 * e dalle date qui sotto non si calcola nulla. I collegamenti si ricontrollano a ogni versione pubblica (CONTRIBUTING.md).
 */

/** Giorno dell'ultimo controllo di collegamenti e testi. */
export const SOURCES_CHECKED_ON = '2026-12-30';

export const SOURCE_SUBJECTS = { clienti: 'Contratti con i clienti', rinnovi: 'Rinnovi e nuove condizioni', agenti: 'Agenti', fornitori: 'Fornitori' } as const;

export interface SourceText {
  act: string;
  url: string;
  /** Primo e ultimo giorno in cui il testo vale (AAAA-MM-GG), dove un atto ne sostituisce un altro o non vale da sempre. */
  from?: string;
  to?: string;
}

export interface Source {
  subject: keyof typeof SOURCE_SUBJECTS;
  /** Etichetta breve e parlante mostrata nei link al posto del generico «Fonte». */
  shortLabel: string;
  /** Una frase in italiano semplice; l'inglese è in web/src/i18n/en.json. */
  rule: string;
  links: SourceText[];
  /** «da confermare»: il documento non è recente o non basta da solo. */
  state: 'letto' | 'da confermare';
  /** Solo per i valori che cambiano ogni anno: l'anno a cui si riferiscono, scritto anche nella frase. */
  year?: number;
}

const nir = (act: string, article: string) => `https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:${act}~art${article}`;
const consumo = (article: string) => nir('decreto.legislativo:2005-09-06;206', article);
const civile = (article: string) => nir('regio.decreto:1942-03-16;262:2', article);
const impostaRedditi = (article: string) => nir('decreto.legislativo:2026-06-19;117:1', article);
const CCC = 'https://www.arera.it/fileadmin/allegati/docs/18/allegato-a-ccc-aggiornato.pdf';
const ccc = (article: string): SourceText => ({ act: `ARERA, Codice di condotta commerciale, ${article}`, url: CCC, from: '2026-11-01' });
const UNTIL_2026 = '2026-12-31';
const FROM_2027 = '2027-01-01';

const LIST = {
  ripensamento: {
    subject: 'clienti',
    shortLabel: 'Diritto di ripensamento (Cod. consumo art. 52)',
    rule: 'Per un contratto a distanza o fuori dai locali commerciali il consumatore può ripensarci entro 14 giorni, 30 se è concluso durante una visita a casa non richiesta. Se l\'ultimo giorno è sabato, domenica o un festivo, il termine finisce il giorno lavorativo successivo.',
    links: [
      { act: 'Codice del consumo, art. 52', url: consumo('52') },
      // Il considerando 41 della direttiva 2011/83/UE lo applica ai termini del ripensamento; letto su EUR-Lex e su legislation.gov.uk
      { act: 'Regolamento (CEE, Euratom) n. 1182/71, art. 3, par. 4', url: 'https://eur-lex.europa.eu/eli/reg/1971/1182/oj' }
    ],
    state: 'letto'
  },
  'contatti-telefonici': {
    subject: 'clienti',
    shortLabel: 'Contatti telefonici (Cod. consumo art. 51)',
    rule: 'Per luce e gas non si può proporre un contratto a un consumatore con chiamate o messaggi al telefono, salvo sua richiesta fatta al venditore dai canali online di questo o, se è già cliente, suo consenso specifico.',
    links: [{ act: 'Codice del consumo, art. 51, commi 8-bis, 8-ter e 8-quater', url: consumo('51'), from: '2026-04-19' }],
    state: 'letto'
  },
  'scheda-sintetica': {
    subject: 'clienti',
    shortLabel: 'Scheda sintetica (ARERA artt. 9 e 22)',
    rule: 'Prima di concludere il contratto il cliente riceve la Scheda sintetica, dove l\'agente scrive il proprio nome o codice e la data della proposta, e firma.',
    links: [ccc('artt. 9 e 22')],
    state: 'letto'
  },
  'esecuzione-anticipata': {
    subject: 'clienti',
    shortLabel: 'Esecuzione anticipata (ARERA art. 9)',
    rule: 'Se un cliente domestico firma a distanza o fuori dai locali commerciali, le attività partono dopo il periodo di ripensamento, salvo richiesta di esecuzione anticipata, che comunque non avvia la fornitura dentro quel periodo.',
    links: [ccc('art. 9, comma 5')],
    state: 'letto'
  },
  'copia-contratto': {
    subject: 'clienti',
    shortLabel: 'Copia del contratto (ARERA art. 12)',
    rule: 'Il cliente domestico riceve la copia o la conferma del contratto e, se l\'ha concluso a distanza o fuori dai locali commerciali, può recedere senza oneri entro il periodo di ripensamento.',
    links: [ccc('art. 12')],
    state: 'letto'
  },
  'preavviso-rinnovo': {
    subject: 'rinnovi',
    shortLabel: 'Preavviso rinnovo 3 mesi (ARERA art. 13)',
    rule: 'Una modifica unilaterale del contratto o un rinnovo con nuove condizioni economiche va comunicato al cliente almeno 3 mesi prima che decorra.',
    links: [ccc('art. 13')],
    state: 'letto'
  },
  'ritenuta-provvigioni': {
    subject: 'agenti',
    shortLabel: 'Ritenuta provvigioni (DPR 600/73)',
    rule: 'Chi paga le provvigioni trattiene una ritenuta d\'acconto, calcolata sul 50% della provvigione o sul 20% se chi la riceve dichiara di avvalersi in via continuativa di dipendenti o di terzi.',
    links: [
      { act: 'DPR 600/1973, art. 25-bis', url: `${nir('decreto.del.presidente.della.repubblica:1973-09-29;600', '25bis')}!vig=2026-12-27`, to: UNTIL_2026 },
      { act: 'D.Lgs. 33/2025, art. 39', url: nir('decreto.legislativo:2025-03-24;33:1', '39'), from: FROM_2027 }
    ],
    state: 'letto'
  },
  forfettario: {
    subject: 'agenti',
    shortLabel: 'Regime forfettario (L. 190/14)',
    rule: 'Chi è nel regime forfettario non subisce la ritenuta d\'acconto sulle provvigioni, e il regime ha requisiti di accesso e cause di uscita.',
    links: [
      { act: 'L. 190/2014, art. 1, commi 54, 67 e 71', url: `${nir('legge:2014-12-23;190', '1')}!vig=2026-12-27`, to: UNTIL_2026 },
      { act: 'D.Lgs. 117/2026, art. 232', url: impostaRedditi('232'), from: FROM_2027 },
      { act: 'D.Lgs. 117/2026, art. 235', url: impostaRedditi('235'), from: FROM_2027 },
      { act: 'D.Lgs. 117/2026, art. 238', url: impostaRedditi('238'), from: FROM_2027 }
    ],
    state: 'letto'
  },
  'vendita-domicilio': {
    subject: 'agenti',
    shortLabel: 'Vendita a domicilio (L. 173/05)',
    rule: 'L\'incaricato alla vendita a domicilio deve avere il tesserino di riconoscimento e, se non è dipendente, può lavorare con un contratto di agenzia oppure con un incarico provato per iscritto.',
    links: [
      { act: 'L. 173/2005, art. 3', url: nir('legge:2005-08-17;173', '3') },
      { act: 'L. 173/2005, art. 4', url: nir('legge:2005-08-17;173', '4') },
      { act: 'D.Lgs. 114/1998, art. 19, commi 5 e 6', url: nir('decreto.legislativo:1998-03-31;114', '19') }
    ],
    state: 'letto'
  },
  'contributi-occasionali': {
    subject: 'agenti',
    shortLabel: 'Contributi occasionali (DL 269/03)',
    rule: 'Chi fa lavoro autonomo occasionale o vendita a domicilio si iscrive alla gestione separata INPS solo se il reddito annuo da queste attività supera 5.000 euro.',
    links: [{ act: 'DL 269/2003, art. 44', url: nir('decreto.legge:2003-09-30;269', '44') }],
    state: 'letto'
  },
  'agente-dipendente': {
    subject: 'agenti',
    shortLabel: 'Agente e lavoro dipendente (L. 204/85)',
    rule: 'La legge dichiara incompatibile con il lavoro dipendente l\'iscrizione nel ruolo degli agenti di commercio; il ruolo è stato poi soppresso, quindi va verificato come si applica oggi.',
    links: [{ act: 'L. 204/1985, art. 5', url: nir('legge:1985-05-03;204', '5') }],
    state: 'da confermare'
  },
  'restituzione-provvigioni': {
    subject: 'agenti',
    shortLabel: 'Restituzione provvigioni (c.c. art. 1748)',
    rule: 'L\'agente restituisce le provvigioni riscosse solo se, e nella misura in cui, è certo che il contratto non sarà eseguito per cause non imputabili al preponente.',
    links: [{ act: 'Codice civile, art. 1748', url: civile('1748') }],
    state: 'letto'
  },
  'estratto-conto-provvigioni': {
    subject: 'agenti',
    shortLabel: 'Estratto conto provvigioni (c.c. art. 1749)',
    rule: 'Il preponente consegna l\'estratto conto delle provvigioni e le paga al più tardi l\'ultimo giorno del mese che segue il trimestre in cui sono maturate.',
    links: [{ act: 'Codice civile, art. 1749', url: civile('1749') }],
    state: 'letto'
  },
  'procacciatore-enasarco': {
    subject: 'agenti',
    shortLabel: 'Procacciatore / Enasarco',
    rule: 'Il procacciatore d\'affari non si iscrive a Enasarco se l\'attività è davvero occasionale; se l\'incarico è stabile può essere considerato un agente.',
    links: [{ act: 'Fondazione Enasarco, Vademecum', url: 'https://www.enasarco.it/wp-content/uploads/2020/04/enasarco_vademecum.pdf' }],
    state: 'da confermare'
  },
  'elenco-venditori': {
    subject: 'fornitori',
    shortLabel: 'Elenco venditori ARERA',
    rule: 'ARERA pubblica l\'elenco dei venditori di energia elettrica e di gas naturale, con ragione sociale, partita IVA e contatti.',
    links: [{ act: 'ARERA, Ricerca operatori', url: 'https://www.arera.it/area-operatori/ricerca-operatori' }],
    state: 'letto'
  },
  'offerte-venditori': {
    subject: 'fornitori',
    shortLabel: 'Dati aperti Portale Offerte',
    rule: 'Il Portale Offerte di Acquirente Unico pubblica ogni giorno le offerte di luce e gas del mercato libero, con partita IVA, sito e telefono del venditore.',
    links: [{ act: 'Portale Offerte, Open data', url: 'https://www.ilportaleofferte.it/portaleOfferte/it/open-data.page' }],
    state: 'letto'
  }
} satisfies Record<string, Source>;

export type SourceKey = keyof typeof LIST;
export const SOURCES: Record<SourceKey, Source> = LIST;

/** Se un testo con date vale nel giorno `today` (AAAA-MM-GG); senza date non c'è nulla da dire. */
export function textStatus({ from, to }: SourceText, today: string): 'in vigore' | 'non ancora in vigore' | 'non più in vigore' | null {
  if (!from && !to) return null;
  if (from && today < from) return 'non ancora in vigore';
  return to && today > to ? 'non più in vigore' : 'in vigore';
}
