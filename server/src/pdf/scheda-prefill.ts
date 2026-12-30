import type { clients, contracts, supplyPoints } from '../db/schema.js';
import { CLIENT_TO_COMPLETE, companyName } from '../../../shared/src/missing-data.js';
import { sameAddress, supplyAddressParts, type AddressParts } from '../services/clients/address.js';
import { clientContactMode } from '../../../shared/src/withdrawal.js';
import { splitDateParts } from './date-parts.js';

/* Dal gestionale alla Scheda raccolta dati: cliente e utenze diventano i valori precompilati del modulo.
 * Il percorso inverso (import) è in scheda-to-client.ts: un campo nuovo va aggiunto in entrambi. */

type Client = typeof clients.$inferSelect;
type SupplyPoint = typeof supplyPoints.$inferSelect;

interface PrefillOptions {
  /** Agente del cliente. */
  agente: string;
  supplierName: string;
  offerName: string;
  /** Pratica per cui si compila il modulo */
  contract?: ContractChoices | null;
}

type ContractChoices = Pick<typeof contracts.$inferSelect, 'contactType' | 'earlyExecution'>;

/** Tipo di contatto ed esecuzione anticipata con i valori della scheda cliente: quelli della pratica, se c'è e li ha, altrimenti del cliente. */
const contactChoices = (client: Client, contract?: ContractChoices | null): Pick<Client, 'modalitaContatto' | 'rinunciaRipensamento'> => ({
  modalitaContatto: contract?.contactType ? clientContactMode(contract.contactType) : client.modalitaContatto,
  rinunciaRipensamento: contract?.earlyExecution ?? client.rinunciaRipensamento
});

/** Indirizzo di fornitura per il modulo, tutto dell'utenza o tutto della residenza, e casella "uguale alla residenza". */
function supplyBlock(client: Client, sp: SupplyPoint): { address: AddressParts; same: boolean } {
  const main = { via: client.residenzaVia, civico: client.residenzaCiv, cap: client.residenzaCap, comune: client.residenzaComune, provincia: client.residenzaProv };
  const address = supplyAddressParts({ ...sp, sameAsMain: sp.indirizzoUgualePrincipale }, main);
  return { address, same: Boolean(sp.indirizzoUgualePrincipale) && sameAddress(address, main) };
}

/** Consumi e spese all'italiana (virgola per i decimali): così "1.200" riletto vale sempre milleduecento. */
const amount = (v: number | null) => (v != null ? String(v).replace('.', ',') : '');

/** Usi del gas salvati nell'utenza. */
export function gasUses(json: string | null | undefined): Record<string, unknown> {
  try {
    return (JSON.parse(json || '{}') as Record<string, unknown>) || {};
  } catch {
    return {};
  }
}

export function buildPrefill(
  client: Client,
  luceSp: SupplyPoint | undefined,
  gasSp: SupplyPoint | undefined,
  opts: PrefillOptions
): { mode: 'privati' | 'condomini' | 'business'; values: Record<string, string>; checkboxes: Record<string, boolean> } {
  const mode: 'privati' | 'condomini' | 'business' = client.clientType === 'PRIVATE' ? 'privati' : client.clientType === 'CONDOMINIUM' ? 'condomini' : 'business';
  const today = new Date();
  const vals: Record<string, string> = {
    mese_anno_mm: String(today.getMonth() + 1).padStart(2, '0'),
    mese_anno_aaaa: String(today.getFullYear()),
    data_gg: String(today.getDate()).padStart(2, '0'),
    data_mm: String(today.getMonth() + 1).padStart(2, '0'),
    data_aaaa: String(today.getFullYear()),
    codice_agente: opts.agente,
    fornitore_destinazione: opts.supplierName,
    offerta_tariffa: opts.offerName,
    fatt_via: client.fatturazioneVia || '',
    fatt_civ: client.fatturazioneCiv || '',
    fatt_cap: client.fatturazioneCap || '',
    fatt_comune: client.fatturazioneComune || '',
    fatt_prov: client.fatturazioneProv || '',
    fascia_oraria_qc: client.fasciaOrariaQc || '',
    note: client.notes || ''
  };

  const { modalitaContatto, rinunciaRipensamento } = contactChoices(client, opts.contract);
  const chks: Record<string, boolean> = {
    fornitura_luce: !!luceSp,
    fornitura_gas: !!gasSp,
    op_switch: true,
    pag_sdd: client.modalitaPagamento !== 'BOLLETTINO',
    pag_bollettino: client.modalitaPagamento === 'BOLLETTINO',
    bolletta_web: client.bollettaModalita === 'WEB',
    bolletta_cartacea: client.bollettaModalita === 'CARTACEA',
    bolletta_solo_sdi: client.bollettaModalita === 'SOLO_SDI',
    fatturazione_diversa: Boolean(client.fatturazioneDiversa),
    contatto_appuntamento: modalitaContatto === 'APPUNTAMENTO',
    contatto_porta: modalitaContatto === 'PORTA_A_PORTA',
    contatto_cliente: modalitaContatto === 'CONTATTO_CLIENTE',
    consenso_privacy: Boolean(client.consensoPrivacy),
    consenso_marketing: Boolean(client.consensoMarketing),
    consenso_profilazione: Boolean(client.consensoProfilazione),
    consenso_terzi: Boolean(client.consensoTerzi),
    rinuncia_ripensamento: rinunciaRipensamento
  };

  if (mode === 'privati') {
    const nasc = splitDateParts(client.birthDate);
    const ril = splitDateParts(client.docRilascio);
    const scad = splitDateParts(client.docScadenza);
    const pScad = splitDateParts(client.permessoSoggiornoScad);
    Object.assign(vals, {
      cognome: client.cognome || '',
      nome: client.nome || '',
      nascita_gg: nasc.gg, nascita_mm: nasc.mm, nascita_aaaa: nasc.aaaa,
      luogo_nascita: client.birthPlace || '',
      prov_nascita: client.birthProv || '',
      codice_fiscale: client.codiceFiscale || '',
      email: client.email || '',
      cellulare: client.cellulare || '',
      telefono_fisso: client.telefonoFisso || '',
      num_documento: client.docNumero || '',
      emesso_da: client.docEmessoDa || '',
      rilascio_gg: ril.gg, rilascio_mm: ril.mm, rilascio_aaaa: ril.aaaa,
      scadenza_gg: scad.gg, scadenza_mm: scad.mm, scadenza_aaaa: scad.aaaa,
      residenza_via: client.residenzaVia || '',
      residenza_civ: client.residenzaCiv || '',
      residenza_cap: client.residenzaCap || '',
      residenza_comune: client.residenzaComune || '',
      residenza_prov: client.residenzaProv || '',
      iban: client.iban || '',
      cc_intestatario_nome: client.ccIntestatarioTipo === 'STESSO' ? (client.displayName === CLIENT_TO_COMPLETE ? '' : client.displayName) : client.ccIntestatarioNome || '',
      cc_intestatario_cf: client.ccIntestatarioTipo === 'STESSO' ? client.codiceFiscale || '' : client.ccIntestatarioCf || '',
      cc_intestatario_relazione: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioRelazione || '' : '',
      cc_intestatario_via: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioVia || '' : '',
      cc_intestatario_civ: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioCivico || '' : '',
      cc_intestatario_cap: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioCap || '' : '',
      cc_intestatario_comune: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioComune || '' : '',
      cc_intestatario_prov: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioProv || '' : '',
      cc_intestatario_doc_tipo: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocTipo || '' : '',
      cc_intestatario_doc_num: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocNum || '' : '',
      cc_intestatario_doc_emesso_da: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocEmessoDa || '' : '',
      cc_intestatario_doc_scadenza: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocScadenza || '' : '',
      cittadinanza: client.cittadinanza || '',
      permesso_soggiorno_num: client.permessoSoggiornoNum || '',
      permesso_scad_gg: pScad.gg, permesso_scad_mm: pScad.mm, permesso_scad_aaaa: pScad.aaaa,
      cc_secondo_nome: client.ccSecondoIntestatarioNome || '',
      cc_secondo_cf: client.ccSecondoIntestatarioCf || '',
      delegato_nome: client.delegatoNome || '',
      delegato_cf: client.delegatoCf || '',
      delegato_relazione: client.delegatoRelazione || '',
      delegato_doc_num: client.delegatoDocNum || ''
    });
    Object.assign(chks, {
      sesso_m: client.sesso === 'M',
      sesso_f: client.sesso === 'F',
      doc_ci: client.docTipo === 'CI',
      doc_patente: client.docTipo === 'PATENTE',
      doc_passaporto: client.docTipo === 'PASSAPORTO',
      cc_stesso_cliente: client.ccIntestatarioTipo === 'STESSO',
      cc_diverso: client.ccIntestatarioTipo === 'DIVERSO',
      cc_cointestato: client.ccIntestatarioTipo === 'COINTESTATO',
      tessera_sanitaria_si: Boolean(client.tesseraSanitariaFlag),
      vulnerabile_si: Boolean(client.vulnerabileFlag),
      bonus_sociale_si: Boolean(client.bonusSocialeFlag),
      delegato_si: Boolean(client.delegatoFlag)
    });
    if (luceSp || gasSp) {
      const refSp = luceSp || gasSp!;
      const { address, same } = supplyBlock(client, refSp);
      Object.assign(vals, {
        fornitura_via: address.via || '',
        fornitura_civ: address.civico || '',
        fornitura_scala_int: refSp.scalaInterno || '',
        fornitura_cap: address.cap || '',
        fornitura_comune: address.comune || '',
        fornitura_prov: address.provincia || '',
        catasto_foglio: refSp.catastoFoglio || '',
        catasto_particella: refSp.catastoParticella || '',
        catasto_subalterno: refSp.catastoSubalterno || ''
      });
      chks.fornitura_uguale_res = same;
      chks.titolo_proprietario = refSp.titoloImmobile === 'PROPRIETARIO';
      chks.titolo_affitto = refSp.titoloImmobile === 'AFFITTO';
      chks.titolo_comodato = refSp.titoloImmobile === 'COMODATO';
      chks.titolo_usufrutto = refSp.titoloImmobile === 'USUFRUTTO';
      chks.titolo_altro = refSp.titoloImmobile === 'ALTRO';
    }
    if (luceSp) {
      Object.assign(vals, {
        luce_pod: luceSp.code || '',
        luce_fornitore_uscente: luceSp.fornitoreAttuale || '',
        luce_potenza_imp: luceSp.potenzaImpegnataKw != null ? String(luceSp.potenzaImpegnataKw) : '',
        luce_pot_disp: luceSp.potenzaDisponibileKw != null ? String(luceSp.potenzaDisponibileKw) : '',
        luce_consumo_annuo: amount(luceSp.consumoAnnuo),
        luce_spesa_annua: amount(luceSp.spesaAnnua),
        luce_distributore: luceSp.distributore || ''
      });
      Object.assign(chks, {
        luce_dom_res: luceSp.tipologiaCliente === 'dom_res',
        luce_non_res: luceSp.tipologiaCliente === 'non_res',
        luce_pertinenza: luceSp.tipologiaCliente === 'pertinenza',
        luce_bt_230: luceSp.tensione === 'BT_230',
        luce_bt_400: luceSp.tensione === 'BT_400',
        luce_mt: luceSp.tensione === 'MT',
        luce_monofase: luceSp.fasi === 'MONOFASE',
        luce_trifase: luceSp.fasi === 'TRIFASE',
        luce_mercato_libero: luceSp.mercatoAttuale === 'LIBERO',
        luce_mercato_tutela: luceSp.mercatoAttuale === 'TUTELA' || luceSp.mercatoAttuale === 'STG'
      });
    }
    if (gasSp) {
      const usi = gasUses(gasSp.gasUsiJson);
      Object.assign(vals, {
        gas_pdr: gasSp.code || '',
        gas_fornitore_uscente: gasSp.fornitoreAttuale || '',
        gas_consumo_annuo: amount(gasSp.consumoAnnuo),
        gas_spesa_annua: amount(gasSp.spesaAnnua),
        gas_lettura: gasSp.gasLettura || '',
        gas_matricola: gasSp.gasMatricola || '',
        gas_distributore: gasSp.distributore || '',
        gas_remi: gasSp.gasRemi || '',
        gas_profilo_prelievo: gasSp.gasProfiloPrelievo || ''
      });
      Object.assign(chks, {
        gas_dom_res: gasSp.tipologiaCliente === 'dom_res',
        gas_non_res: gasSp.tipologiaCliente === 'non_res',
        gas_condominiale: gasSp.tipologiaCliente === 'condominio',
        gas_mercato_libero: gasSp.mercatoAttuale === 'LIBERO',
        gas_mercato_vuln: gasSp.mercatoAttuale === 'VULNERABILE' || gasSp.mercatoAttuale === 'TUTELA',
        gas_uso_risc: Boolean(usi.risc),
        gas_uso_cottura: Boolean(usi.cottura),
        gas_uso_acqua: Boolean(usi.acqua),
        gas_uso_tec: Boolean(usi.tec)
      });
    }
  } else {
    const rNasc = splitDateParts(client.rappBirthDate);
    const rRil = splitDateParts(client.rappDocRilascio);
    const rScad = splitDateParts(client.rappDocScadenza);
    const vis = splitDateParts(client.visuraDate);
    Object.assign(vals, {
      ragione_sociale: companyName(client),
      partita_iva: client.partitaIva || '',
      cf_azienda: client.cfAzienda || client.codiceFiscale || '',
      codice_ateco: client.ateco || '',
      codice_sdi: client.sdi || '',
      pec_aziendale: client.pec || '',
      email_amm: client.emailAmm || client.email || '',
      tel_aziendale: client.telAziendale || client.telefonoFisso || '',
      referente_operativo: client.referenteOperativo || '',
      rapp_cognome: client.rappCognome || '',
      rapp_nome: client.rappNome || '',
      rapp_luogo_nascita: client.rappBirthPlace || '',
      rapp_prov_nascita: client.rappBirthProv || '',
      rapp_nascita_gg: rNasc.gg, rapp_nascita_mm: rNasc.mm, rapp_nascita_aaaa: rNasc.aaaa,
      rapp_cf: client.rappCf || '',
      rapp_cellulare: client.rappCellulare || client.cellulare || '',
      rapp_num_doc: client.rappDocNumero || '',
      rapp_emesso_da: client.rappDocEmessoDa || '',
      rapp_rilascio_gg: rRil.gg, rapp_rilascio_mm: rRil.mm, rapp_rilascio_aaaa: rRil.aaaa,
      rapp_scadenza_gg: rScad.gg, rapp_scadenza_mm: rScad.mm, rapp_scadenza_aaaa: rScad.aaaa,
      rapp_res_via: client.rappResVia || '',
      rapp_res_civ: client.rappResCiv || '',
      rapp_res_cap: client.rappResCap || '',
      rapp_res_comune: client.rappResComune || '',
      rapp_res_prov: client.rappResProv || '',
      sede_legale_via: client.residenzaVia || '',
      sede_legale_civ: client.residenzaCiv || '',
      sede_legale_cap: client.residenzaCap || '',
      sede_legale_comune: client.residenzaComune || '',
      sede_legale_prov: client.residenzaProv || '',
      iban_aziendale: client.iban || '',
      visura_gg: vis.gg, visura_mm: vis.mm, visura_aaaa: vis.aaaa,
      rea_number: client.reaNumber || '',
      studio_amm_nome: client.studioAmmNome || '',
      studio_amm_piva: client.studioAmmPiva || '',
      studio_amm_contatti: client.studioAmmContatti || '',
      num_unita: client.numUnitaImmobiliari != null ? String(client.numUnitaImmobiliari) : ''
    });
    Object.assign(chks, {
      fg_ditta_ind: client.formaGiuridica === 'DITTA_IND',
      fg_srl_spa: client.formaGiuridica === 'SRL_SPA',
      fg_snc_sas: client.formaGiuridica === 'SNC_SAS',
      fg_condominio: client.clientType === 'CONDOMINIUM' || client.formaGiuridica === 'CONDOMINIO',
      fg_ass_ente: client.formaGiuridica === 'ASS_ENTE',
      accise_si: Boolean(client.acciseAgevolate),
      accise_no: !client.acciseAgevolate,
      iva_ordinaria: client.regimeIva === 'ORDINARIA_22',
      iva_agevolata: client.regimeIva === 'AGEVOLATA_10',
      iva_esente: client.regimeIva === 'ESENTE',
      qual_legale_rapp: client.rappQualifica === 'LEGALE_RAPP',
      qual_titolare: client.rappQualifica === 'TITOLARE',
      qual_amm_procur: client.rappQualifica === 'AMM_PROCUR',
      rapp_sesso_m: client.rappSesso === 'M',
      rapp_sesso_f: client.rappSesso === 'F',
      rapp_doc_ci: client.rappDocTipo === 'CI',
      rapp_doc_patente: client.rappDocTipo === 'PATENTE',
      rapp_doc_passaporto: client.rappDocTipo === 'PASSAPORTO',
      timbro_disponibile: Boolean(client.timbroDisponibile),
      referente_in_visura: Boolean(client.referenteInVisura),
      condominio_con_amm: Boolean(client.condominioConAmm),
      condominio_senza_amm: client.clientType === 'CONDOMINIUM' && !client.condominioConAmm,
      cc_azienda_societa: !['DITTA_PF', 'DIVERSO', 'COINTESTATO'].includes(client.ccIntestatarioTipo || ''),
      cc_ditta_pf: client.ccIntestatarioTipo === 'DITTA_PF',
      cc_diverso: client.ccIntestatarioTipo === 'DIVERSO',
      cc_cointestato: client.ccIntestatarioTipo === 'COINTESTATO'
    });
    Object.assign(vals, {
      cc_intestatario_nome: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioNome || '' : '',
      cc_intestatario_cf: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioCf || '' : '',
      cc_intestatario_relazione: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioRelazione || '' : '',
      cc_intestatario_via: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioVia || '' : '',
      cc_intestatario_civ: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioCivico || '' : '',
      cc_intestatario_cap: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioCap || '' : '',
      cc_intestatario_comune: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioComune || '' : '',
      cc_intestatario_prov: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioProv || '' : '',
      cc_intestatario_doc_tipo: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocTipo || '' : '',
      cc_intestatario_doc_num: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocNum || '' : '',
      cc_intestatario_doc_emesso_da: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocEmessoDa || '' : '',
      cc_intestatario_doc_scadenza: client.ccIntestatarioTipo === 'DIVERSO' ? client.ccIntestatarioDocScadenza || '' : '',
      cc_secondo_nome: client.ccSecondoIntestatarioNome || '',
      cc_secondo_cf: client.ccSecondoIntestatarioCf || ''
    });
    if (luceSp || gasSp) {
      const refSp = luceSp || gasSp!;
      const { address, same } = supplyBlock(client, refSp);
      Object.assign(vals, {
        sede_forn_via: address.via || '',
        sede_forn_civ: address.civico || '',
        sede_forn_cap: address.cap || '',
        sede_forn_comune: address.comune || '',
        sede_forn_prov: address.provincia || '',
        catasto_fg: refSp.catastoFoglio || '',
        catasto_part: refSp.catastoParticella || '',
        catasto_sub: refSp.catastoSubalterno || ''
      });
      chks.sede_forn_uguale = same;
      chks.titolo_proprieta = refSp.titoloImmobile === 'PROPRIETARIO';
      chks.titolo_locazione = refSp.titoloImmobile === 'AFFITTO';
      chks.titolo_comodato = refSp.titoloImmobile === 'COMODATO';
    }
    if (luceSp) {
      Object.assign(vals, {
        luce_pod: luceSp.code || '',
        luce_fornitore_uscente: luceSp.fornitoreAttuale || '',
        luce_pot_imp: luceSp.potenzaImpegnataKw != null ? String(luceSp.potenzaImpegnataKw) : '',
        luce_pot_disp: luceSp.potenzaDisponibileKw != null ? String(luceSp.potenzaDisponibileKw) : '',
        luce_consumo_annuo: amount(luceSp.consumoAnnuo),
        luce_spesa_annua: amount(luceSp.spesaAnnua),
        luce_distributore: luceSp.distributore || ''
      });
      Object.assign(chks, {
        // Tipo non indicato: nessuna casella, altrimenti salvare senza modifiche lo scriverebbe
        luce_utenza_bta: Boolean(luceSp.tipologiaCliente) && luceSp.tipologiaCliente !== 'condominio',
        luce_utenza_cond: luceSp.tipologiaCliente === 'condominio',
        luce_bt_230: luceSp.tensione === 'BT_230',
        luce_bt_400: luceSp.tensione === 'BT_400',
        luce_mt: luceSp.tensione === 'MT',
        luce_monofase: luceSp.fasi === 'MONOFASE',
        luce_trifase: luceSp.fasi === 'TRIFASE',
        luce_mercato_libero: luceSp.mercatoAttuale === 'LIBERO',
        luce_mercato_stg: luceSp.mercatoAttuale === 'STG' || luceSp.mercatoAttuale === 'TUTELA'
      });
    }
    if (gasSp) {
      const usi = gasUses(gasSp.gasUsiJson);
      Object.assign(vals, {
        gas_pdr: gasSp.code || '',
        gas_fornitore_uscente: gasSp.fornitoreAttuale || '',
        gas_consumo_annuo: amount(gasSp.consumoAnnuo),
        gas_spesa_annua: amount(gasSp.spesaAnnua),
        gas_matricola: gasSp.gasMatricola || '',
        gas_classe_calibro: gasSp.gasClasseCalibro || '',
        gas_distributore_remi: [gasSp.distributore, gasSp.gasRemi].filter(Boolean).join(' / '),
        gas_lettura: gasSp.gasLettura || '',
        gas_profilo_prelievo: gasSp.gasProfiloPrelievo || ''
      });
      Object.assign(chks, {
        gas_utenza_comm: gasSp.tipologiaCliente === 'comm',
        gas_utenza_ind: gasSp.tipologiaCliente === 'ind',
        gas_utenza_cond: gasSp.tipologiaCliente === 'condominio',
        gas_uso_risc: Boolean(usi.risc),
        gas_uso_cottura: Boolean(usi.cottura),
        gas_uso_acqua: Boolean(usi.acqua),
        gas_uso_proc: Boolean(usi.proc)
      });
    }
  }

  return { mode, values: vals, checkboxes: chks };
}
