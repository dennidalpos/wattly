/**
 * Dati che di solito servono e non sono stati scritti. Non bloccano: la pagina li elenca e chiede conferma.
 * I formati sbagliati e i clienti doppi sono un'altra cosa e restano fermati da `validators.ts` e dal server.
 */
type Row = Record<string, any>;

/** Nome in elenco di un cliente salvato senza cognome, nome o ragione sociale. */
export const CLIENT_TO_COMPLETE = 'CLIENTE DA COMPLETARE';

export type MissingKey =
  | 'cognome' | 'nome' | 'ragioneSociale' | 'codiceFiscale' | 'partitaIva' | 'contatto' | 'indirizzo' | 'documento' | 'iban'
  | 'rappresentante' | 'codiceUtenza' | 'pod' | 'pdr' | 'commodity' | 'indirizzoFornitura' | 'fornitoreAttuale' | 'consumo'
  | 'mandato' | 'utenza' | 'offerta' | 'stato' | 'dataFirma';

const has = (...values: unknown[]) => values.some((v) => String(v ?? '').trim() !== '');
const pick = (checks: Array<[MissingKey, boolean]>): MissingKey[] => checks.filter(([, ok]) => !ok).map(([k]) => k);

/** Nome vero dell'azienda: quello provvisorio non conta. */
export const companyName = (c: Row): string =>
  String(c.ragioneSociale || (c.displayName === CLIENT_TO_COMPLETE ? '' : c.displayName) || '').trim();

/** Modalità dei moduli PDF raccolta dati: privati, condomini e aziende. */
export type PdfFormMode = 'privati' | 'condomini' | 'business';

/** Chi è il cliente e come contattarlo: basta per aprire una scheda. */
export function missingIdentity(c: Row): MissingKey[] {
  return pick([
    ...(c.clientType === 'PRIVATE'
      ? [['cognome', has(c.cognome)], ['nome', has(c.nome)], ['codiceFiscale', has(c.codiceFiscale)]] as Array<[MissingKey, boolean]>
      : c.clientType === 'CONDOMINIUM'
        // Un condominio ha denominazione e codice fiscale (non partita IVA)
        ? [['ragioneSociale', has(companyName(c))], ['codiceFiscale', has(c.cfAzienda, c.codiceFiscale)]] as Array<[MissingKey, boolean]>
        : [['ragioneSociale', has(companyName(c))], ['partitaIva', has(c.partitaIva, c.cfAzienda, c.codiceFiscale)]] as Array<[MissingKey, boolean]>),
    ['contatto', has(c.cellulare, c.email, c.rappCellulare, c.emailAmm)]
  ]);
}

/** Scheda completa: identità, indirizzo, documento e, con l'addebito su conto, l'IBAN. */
export function missingClient(c: Row): MissingKey[] {
  const priv = c.clientType === 'PRIVATE';
  return [...missingIdentity(c), ...pick([
    ['indirizzo', has(c.residenzaVia) && has(c.residenzaComune)],
    ['rappresentante', priv || has(c.rappCognome, c.rappNome)],
    ['documento', has(priv ? c.docNumero : c.rappDocNumero)],
    ['iban', c.modalitaPagamento === 'BOLLETTINO' || has(c.iban)]
  ])];
}

/** `followsMain`: la fornitura è all'indirizzo di residenza o della sede, che sta nella scheda. */
export function missingSupply(sp: Row, client: Row, followsMain: boolean): MissingKey[] {
  return pick([
    ['codiceUtenza', has(sp.code)],
    ['indirizzoFornitura', followsMain ? has(client.residenzaVia) && has(client.residenzaComune) : has(sp.via) && has(sp.comune)],
    ['fornitoreAttuale', has(sp.fornitoreAttuale)],
    ['consumo', has(sp.consumoAnnuo)]
  ]);
}

/** Pratica nuova. Cliente e fornitore non sono qui: senza, la pratica non si può collegare a nulla e resta bloccata. */
export function missingContract(ct: Row): MissingKey[] {
  return pick([
    ['mandato', has(ct.mandateId)],
    ['utenza', ct.commodity === 'DUAL' || has(ct.supplyPointId)],
    ['stato', has(ct.status)],
    ['offerta', has(ct.offerName)],
    ['dataFirma', has(ct.signDate)]
  ]);
}

/** Scheda raccolta dati: `values` e `checkboxes` con i nomi dei campi del PDF. */
export function missingDataForm(mode: PdfFormMode, v: Row, boxes: Record<string, boolean>): MissingKey[] {
  const main = mode === 'privati' ? 'residenza' : 'sede_legale';
  return pick([
    ...(mode === 'privati'
      ? [['cognome', has(v.cognome)], ['nome', has(v.nome)], ['codiceFiscale', has(v.codice_fiscale)], ['contatto', has(v.cellulare, v.email)], ['documento', has(v.num_documento)]] as Array<[MissingKey, boolean]>
      : mode === 'condomini'
        ? [['ragioneSociale', has(v.ragione_sociale)], ['codiceFiscale', has(v.cf_azienda)], ['rappresentante', has(v.rapp_cognome, v.rapp_nome)], ['contatto', has(v.rapp_cellulare, v.email_amm)]] as Array<[MissingKey, boolean]>
        : [['ragioneSociale', has(v.ragione_sociale)], ['partitaIva', has(v.partita_iva, v.cf_azienda)], ['rappresentante', has(v.rapp_cognome, v.rapp_nome)], ['contatto', has(v.rapp_cellulare, v.email_amm)]] as Array<[MissingKey, boolean]>),
    ['indirizzo', has(v[`${main}_via`]) && has(v[`${main}_comune`])],
    ['commodity', Boolean(boxes.fornitura_luce || boxes.fornitura_gas) || has(v.luce_pod, v.gas_pdr)],
    ['pod', !boxes.fornitura_luce || has(v.luce_pod)],
    ['pdr', !boxes.fornitura_gas || has(v.gas_pdr)],
    ['iban', Boolean(boxes.pag_bollettino) || has(mode === 'privati' ? v.iban : v.iban_aziendale)]
  ]);
}

/** PDA: dati essenziali da riportare sul modulo del fornitore (nomi di `PDA_FIELD_LABELS`). */
export function missingPda(d: Row, commodities: string[], sddRefused: boolean): string[] {
  const keys = d.isCondominio
    ? ['ragioneSociale', 'cfAzienda', 'rappNomeCognome', 'email']
    : d.isBusiness
      ? ['ragioneSociale', 'piva', 'rappNomeCognome', 'email']
      : ['cognome', 'nome', 'cf', 'email', 'cellulare'];
  if (commodities.includes('LUCE') && (d.haLuce || d.pod)) keys.push('pod');
  if (commodities.includes('GAS') && (d.haGas || d.pdr)) keys.push('pdr');
  if (!d.pagamentoBollettino && !sddRefused) {
    keys.push('iban');
    // Vuoto solo con un correntista diverso dal cliente: se manca il nome del cliente si chiede già quello
    if (has(d.intestatario)) keys.push('sepaNome');
  }
  return keys.filter((k) => typeof d[k] !== 'boolean' && !has(d[k]));
}
