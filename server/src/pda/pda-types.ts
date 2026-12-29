/**
 * Tipi condivisi per la precompilazione delle PDA originali dei fornitori.
 *
 * Una PDA può essere:
 *  - 'acroform': PDF con campi compilabili veri → si scrive nei campi per nome;
 *  - 'overlay' : PDF "piatto" (testuale o scansione) → si scrive il testo in
 *                sovrimpressione a coordinate fisse (punti PDF, origine in basso a sinistra).
 * Le coordinate sono calibrate sulla copia del PDF archiviata nell'app
 * (data/templates/pda/<file>), per cui il template è "bloccato" a quella versione. La copia si fa una volta sola: un template ricalibrato su un documento nuovo deve avere
 * anche un nome nuovo in `file`, altrimenti resta quella vecchia e la PDA continua a risultare superata (pda-version.ts).
 */

export type PdaValue = string | boolean | null | undefined;
export type PdaData = Record<string, PdaValue>;

/** Sorgente del valore: chiave di PdaData oppure funzione calcolata. */
export type PdaSource = string | ((d: PdaData) => PdaValue);

interface AcroTextSpec {
  kind: 'acroText';
  /** Nome completo del campo AcroForm. */
  name: string;
  value: PdaSource;
  /** Numero di caselle per i campi "a pettine" senza MaxLen nel PDF. */
  combCells?: number;
  /** Dimensione font fissa (0 = automatica). */
  fontSize?: number;
  /** Riduce il font finché il testo sta nella larghezza del campo (min 5 pt). */
  fit?: boolean;
}

interface AcroCheckSpec {
  kind: 'acroCheck';
  name: string;
  when: PdaSource;
  /** Valore di esportazione da selezionare (radio / checkbox con più widget). */
  option?: string;
}

interface OverlayTextSpec {
  kind: 'text';
  /** Pagina 1-based. */
  page: number;
  x: number;
  y: number;
  value: PdaSource;
  size?: number;
  /** Larghezza massima: il font si riduce fino a starci (min 5 pt). */
  maxWidth?: number;
  /** Dimensione minima leggibile: se per starci in maxWidth il testo deve scendere sotto, la revisione lo segnala. */
  minSize?: number;
  /** Testo citato nella segnalazione di minSize, se il valore è solo una riga di un testo diviso: più righe, un avviso solo. */
  warnText?: PdaSource;
  /** Passo fisso tra i caratteri (caselle a pettine stampate). */
  cellPitch?: number;
  /** Quante caselle ha il pettine: un testo più lungo si scrive di seguito, rimpicciolito, nello stesso spazio. */
  combCells?: number;
  /** Testo in verticale, dal basso verso l'alto (righe stampate sul margine). */
  vertical?: boolean;
}

interface OverlayMarkSpec {
  kind: 'mark';
  page: number;
  x: number;
  y: number;
  when: PdaSource;
  size?: number;
}

export type PdaFieldSpec = AcroTextSpec | AcroCheckSpec | OverlayTextSpec | OverlayMarkSpec;

/*
 * Chiavi disponibili in PdaData (costruite dal server a partire da cliente, utenze, contratto e agente):
 *
 *  Generali   : oggi, oggiOra, agenteNome, agenteCodice, agenzia, isBusiness, isCondominio, vulnerabile
 *  Persona    : nome, cognome, nomeCognome, cognomeNome, cf, sesso, nascitaData, nascitaComune, nascitaProv,
 *               docTipo, docNumero, docEmessoDa, docRilascio, docScadenza
 *  Contatti   : email, cellulare, telefono, pec
 *  Azienda    : ragioneSociale, intestatario, piva, cfAzienda, formaGiuridica, sdi, ateco, telAziendale,
 *               rappNomeCognome, rappNome, rappCognome, rappCf, rappCellulare, rappResIndirizzo, rappResCap, rappResComune, rappResProv
 *  Residenza/sede: resVia, resCivico, resCap, resComune, resProv, resIndirizzo, resIndirizzoCompleto
 *  Recapito fatture: fattVia, fattCivico, fattCap, fattComune, fattProv, fattIndirizzoCompleto, fattDiversa
 *  Pagamento  : pagamentoSdd, pagamentoBollettino, pagamentoLabel, iban, ibanPaese, ibanCheck, ibanCin, ibanAbi, ibanCab, ibanConto,
 *               sepaNome, sepaCf, sepaCointNome, sepaCointCf, bollettaWeb
 *  Luce       : haLuce, pod, luceVia, luceCivico, luceIndirizzo, luceCap, luceComune, luceProv, luceIndirizzoCompleto,
 *               luceConsumo, lucePotenza, lucePotDisp, luceTensioneV, luceFornitore, luceDistributore,
 *               luceMercatoLibero, luceMercatoTutela, luceResidente, luceUso (RESIDENTE, NON_RESIDENTE, ALTRI, CONDOMINIO), luceSpesa, luceTitolo, offertaLuce, cteLuce
 *  Gas        : haGas, pdr, gasVia, gasCivico, gasIndirizzo, gasCap, gasComune, gasProv, gasIndirizzoCompleto,
 *               gasConsumo, gasFornitore, gasRemi, gasMatricola, gasResidente, gasUso (come luceUso), gasMercatoLibero, gasMercatoTutela, gasSpesa, gasTitolo,
 *               gasUsoRisc, gasUsoCottura, gasUsoAcqua, gasUsoCottAcqua (cottura e/o acqua calda), gasUsoTec, offertaGas, cteGas
 *  Fornitura  : fornVia, fornCivico, fornCap, fornComune, fornProv, fornIndirizzoCompleto (moduli con un solo indirizzo, da segnare
 *               con singleSupplyAddress: luce o, se manca, gas; fornDa = 'gas' se in revisione si sceglie il gas)
 *  Consensi   : consMarketing, consProfilazione, consTerzi, rinunciaRipensamento
 *  Lotto v6   : settoreMerceologico, fasciaContatto, fasciaMattina/Centrale/Pomeriggio, tipoAbitazione,
 *               abitazioneCondominio, abitazioneIndipendente, luceOpzione, luceMonoraria, luceBioraria,
 *               luceCodiceUso, gasClasseContatore, gasCodiceUso
 */

export interface PdaTemplate {
  id: string;
  supplierSlug: string;
  supplierLabel: string;
  label: string;
  /** Segmento cliente a cui è destinata. */
  segment: 'privati' | 'business';
  commodities: Array<'LUCE' | 'GAS'>;
  mode: 'acroform' | 'overlay';
  /** Il modulo ha un solo indirizzo di fornitura (forn*): se luce e gas sono in posti diversi si sceglie in revisione. */
  singleSupplyAddress?: boolean;
  /** File del template dentro data/templates/pda/. */
  file: string;
  /** Nome file originale nell'archivio modulistica (per riferimento/aggiornamenti). */
  sourceFileName: string;
  /** Pagine in cui compaiono dati compilati (per l'anteprima). */
  previewPages: number[];
  /** Note operative mostrate all'agente. */
  notes?: string[];
  fields: PdaFieldSpec[];
  /** Campi già valorizzati nel PDF vuoto: si azzerano prima di compilare, così non resta una scelta che nessuno ha fatto. */
  clearFields?: string[];
  /** Pagine "copia" (es. Copia Fornitore / Copia Cliente): i campi overlay della pagina chiave vengono ripetuti sulle pagine indicate. */
  pageCopies?: Record<number, number[]>;
  /** Pagine A3 con due copie affiancate: per pagina, offset x aggiuntivi a cui ripetere i campi. */
  pageOffsetsX?: Record<number, number[]>;
}

export interface PdaFillResult {
  bytes: Uint8Array;
  filled: number;
  skippedEmpty: number;
  missingFields: string[];
  warnings: string[];
}
