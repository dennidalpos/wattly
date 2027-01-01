import { eq } from 'drizzle-orm';
import { db, rowsNow, runNow } from '../db/connection.js';
import { clients, supplyPoints, timelineEvents } from '../db/schema.js';
import { HttpError } from '../middleware/auth.js';
import { CLIENT_TO_COMPLETE, companyName } from '../../../shared/src/missing-data.js';
import { displayNameAfterEdit } from '../services/clients/client-identity.js';
import { sameAddress, supplyAddressParts, type AddressParts } from '../services/clients/address.js';
import { validatePDR, validatePOD } from '../../../shared/src/validators.js';
import { joinDateParts } from './date-parts.js';
import { gasUses } from './scheda-prefill.js';
import { localDayOf } from '../../../shared/src/local-day.js';

/* Dalla Scheda raccolta dati al gestionale: i valori del modulo diventano scheda cliente e utenze.
 * Il percorso inverso (precompilazione) è in scheda-prefill.ts: un campo nuovo va aggiunto in entrambi. */

/** POD/PDR del modulo, da controllare prima di salvare (Fase 22). */
export const pdfSupplyCodes = (values: Record<string, string>) => [
  { code: values.luce_pod, commodity: 'LUCE' as const },
  { code: values.gas_pdr, commodity: 'GAS' as const }
];

/** Scrive subito: va chiamata dentro `inTransaction`. */
export function noteVolture(clientId: number, codes: string[], userId: number, now: string) {
  for (const code of codes) {
    runNow(db.insert(timelineEvents).values({
      clientId,
      eventDate: localDayOf(now),
      eventType: 'NOTA',
      title: `Fornitura ${code} aggiunta come voltura/subentro`,
      description: 'Lo stesso codice è presente anche in un\'altra scheda cliente (dalla Scheda raccolta dati).',
      createdByUserId: userId,
      createdAt: now
    }));
  }
}

/**
 * Numero scritto all'italiana su un modulo: "1.234,5", "2700 kWh", "€ 650". Un solo punto seguito da tre cifre è un
 * separatore delle migliaia per consumi e spese ("3.200" = 3200) e un decimale per le potenze ("3.300" = 3,3 kW).
 */
export function parseItalianNumber(val: string | null | undefined, opts?: { decimalPoint?: boolean }): number | null {
  let s = String(val || '').trim().replace(/^€\s*/, '').replace(/\s*(€|[a-z][a-z/³]*)$/i, '').replace(/\s+/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = s.replace(',', '.');
  else if (!opts?.decimalPoint && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isNaN(n) ? null : n;
}

/** Una casella del modulo può valere più voci del gestionale: se quella già salvata è tra queste, resta. */
const keepIfSameBox = (current: string | null | undefined, chosen: string | null, sameBox: string[]) =>
  chosen && current && sameBox.includes(chosen) && sameBox.includes(current) ? current : chosen;

/** Il modulo per privati va su una scheda privata, condomini su condominio, aziende su azienda (retrocompatibile con vecchi PDF aziende+condomini). */
export function assertFormMatchesClient(
  mode: 'privati' | 'condomini' | 'business',
  client: { clientType: string; displayName: string },
  checkboxes?: Record<string, boolean>
) {
  if (mode === 'privati' && client.clientType === 'PRIVATE') return;
  if (mode === 'condomini' && client.clientType === 'CONDOMINIUM') return;
  if (mode === 'business' && (client.clientType === 'BUSINESS' || (client.clientType === 'CONDOMINIUM' && checkboxes?.fg_condominio))) return;
  const actual = client.clientType === 'PRIVATE' ? 'un cliente privato' : client.clientType === 'CONDOMINIUM' ? 'un condominio' : 'un\'azienda';
  const expected = mode === 'privati' ? 'privati' : mode === 'condomini' ? 'condomini' : 'aziende';
  throw new HttpError(400, `Questo è il modulo per ${expected}, ma «${client.displayName}» è ${actual}.`);
}

export function buildClientPayloadFromPdf(
  mode: 'privati' | 'condomini' | 'business',
  values: Record<string, string>,
  checkboxes: Record<string, boolean>,
  existing?: typeof clients.$inferSelect | null
): Record<string, unknown> {
  // Casella che il modulo non ha (modulo di prima, dati parziali): resta il valore della scheda; presente e vuota lo toglie
  const box = (name: string, current: boolean | null | undefined) => (checkboxes[name] !== undefined ? Boolean(checkboxes[name]) : (current ?? false));
  const payload: Record<string, unknown> = {
    modalitaPagamento: checkboxes.pag_bollettino ? 'BOLLETTINO' : (checkboxes.pag_sdd ? 'SDD' : (existing?.modalitaPagamento || 'SDD')),
    bollettaModalita: checkboxes.bolletta_solo_sdi ? 'SOLO_SDI' : checkboxes.bolletta_cartacea ? 'CARTACEA' : checkboxes.bolletta_web ? 'WEB' : (existing?.bollettaModalita || 'WEB'),
    fatturazioneDiversa: box('fatturazione_diversa', existing?.fatturazioneDiversa),
    fatturazioneVia: values.fatt_via || existing?.fatturazioneVia || null,
    fatturazioneCiv: values.fatt_civ || existing?.fatturazioneCiv || null,
    fatturazioneCap: values.fatt_cap || existing?.fatturazioneCap || null,
    fatturazioneComune: values.fatt_comune || existing?.fatturazioneComune || null,
    fatturazioneProv: values.fatt_prov || existing?.fatturazioneProv || null,
    fasciaOrariaQc: values.fascia_oraria_qc || existing?.fasciaOrariaQc || null,
    modalitaContatto: checkboxes.contatto_appuntamento
      ? 'APPUNTAMENTO'
      : checkboxes.contatto_porta
        ? 'PORTA_A_PORTA'
        : checkboxes.contatto_cliente
          ? 'CONTATTO_CLIENTE'
          : (existing?.modalitaContatto || null),
    consensoPrivacy: box('consenso_privacy', existing?.consensoPrivacy),
    consensoMarketing: box('consenso_marketing', existing?.consensoMarketing),
    // Consenso dato di nuovo: data, origine e fornitore scritti erano di quello tolto, e non lo dimostrano
    ...(existing && !existing.consensoMarketing && checkboxes.consenso_marketing ? { consensoMarketingData: null, consensoMarketingOrigine: null, consensoMarketingFornitoreId: null } : {}),
    consensoProfilazione: box('consenso_profilazione', existing?.consensoProfilazione),
    consensoTerzi: box('consenso_terzi', existing?.consensoTerzi),
    rinunciaRipensamento: box('rinuncia_ripensamento', existing?.rinunciaRipensamento),
    notes: values.note || existing?.notes || null
  };

  if (mode === 'privati') {
    const cognome = values.cognome || existing?.cognome || '';
    const nome = values.nome || existing?.nome || '';
    const displayName = (existing && displayNameAfterEdit(existing, { cognome, nome })) || `${cognome} ${nome}`.trim().toUpperCase() || existing?.displayName || CLIENT_TO_COMPLETE;
    Object.assign(payload, {
      clientType: 'PRIVATE',
      cognome: cognome || null,
      nome: nome || null,
      displayName,
      sesso: checkboxes.sesso_f ? 'F' : checkboxes.sesso_m ? 'M' : (existing?.sesso || null),
      birthDate: joinDateParts(values.nascita_gg, values.nascita_mm, values.nascita_aaaa) || existing?.birthDate || null,
      birthPlace: values.luogo_nascita || existing?.birthPlace || null,
      birthProv: values.prov_nascita || existing?.birthProv || null,
      codiceFiscale: values.codice_fiscale ? values.codice_fiscale.toUpperCase() : (existing?.codiceFiscale || null),
      email: values.email || existing?.email || null,
      cellulare: values.cellulare || existing?.cellulare || null,
      telefonoFisso: values.telefono_fisso || existing?.telefonoFisso || null,
      docTipo: checkboxes.doc_passaporto ? 'PASSAPORTO' : checkboxes.doc_patente ? 'PATENTE' : checkboxes.doc_ci ? 'CI' : (existing?.docTipo || null),
      docNumero: values.num_documento || existing?.docNumero || null,
      docEmessoDa: values.emesso_da || existing?.docEmessoDa || null,
      docRilascio: joinDateParts(values.rilascio_gg, values.rilascio_mm, values.rilascio_aaaa) || existing?.docRilascio || null,
      docScadenza: joinDateParts(values.scadenza_gg, values.scadenza_mm, values.scadenza_aaaa) || existing?.docScadenza || null,
      residenzaVia: values.residenza_via || existing?.residenzaVia || null,
      residenzaCiv: values.residenza_civ || existing?.residenzaCiv || null,
      residenzaCap: values.residenza_cap || existing?.residenzaCap || null,
      residenzaComune: values.residenza_comune || existing?.residenzaComune || null,
      residenzaProv: values.residenza_prov || existing?.residenzaProv || null,
      iban: values.iban ? values.iban.toUpperCase().replace(/\s+/g, '') : (existing?.iban || null),
      ccIntestatarioTipo: checkboxes.cc_cointestato ? 'COINTESTATO' : checkboxes.cc_diverso ? 'DIVERSO' : checkboxes.cc_stesso_cliente ? 'STESSO' : (existing?.ccIntestatarioTipo || 'STESSO'),
      // Conto del cliente stesso: svuota eventuali vecchi dati di un intestatario diverso
      ccIntestatarioNome: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_nome || existing?.ccIntestatarioNome || null),
      ccIntestatarioCf: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_cf || existing?.ccIntestatarioCf || null),
      ccIntestatarioRelazione: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_relazione || existing?.ccIntestatarioRelazione || null),
      ccIntestatarioVia: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_via || existing?.ccIntestatarioVia || null),
      ccIntestatarioCivico: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_civ || existing?.ccIntestatarioCivico || null),
      ccIntestatarioCap: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_cap || existing?.ccIntestatarioCap || null),
      ccIntestatarioComune: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_comune || existing?.ccIntestatarioComune || null),
      ccIntestatarioProv: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_prov || existing?.ccIntestatarioProv || null),
      ccIntestatarioDocTipo: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_doc_tipo || existing?.ccIntestatarioDocTipo || null),
      ccIntestatarioDocNum: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_doc_num || existing?.ccIntestatarioDocNum || null),
      ccIntestatarioDocEmessoDa: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_doc_emesso_da || existing?.ccIntestatarioDocEmessoDa || null),
      ccIntestatarioDocScadenza: checkboxes.cc_stesso_cliente ? null : (values.cc_intestatario_doc_scadenza || existing?.ccIntestatarioDocScadenza || null),
      cittadinanza: values.cittadinanza || existing?.cittadinanza || null,
      permessoSoggiornoNum: values.permesso_soggiorno_num || existing?.permessoSoggiornoNum || null,
      permessoSoggiornoScad: joinDateParts(values.permesso_scad_gg, values.permesso_scad_mm, values.permesso_scad_aaaa) || existing?.permessoSoggiornoScad || null,
      tesseraSanitariaFlag: box('tessera_sanitaria_si', existing?.tesseraSanitariaFlag),
      vulnerabileFlag: box('vulnerabile_si', existing?.vulnerabileFlag),
      bonusSocialeFlag: box('bonus_sociale_si', existing?.bonusSocialeFlag),
      delegatoFlag: box('delegato_si', existing?.delegatoFlag),
      delegatoNome: values.delegato_nome || existing?.delegatoNome || null,
      delegatoCf: values.delegato_cf || existing?.delegatoCf || null,
      delegatoRelazione: values.delegato_relazione || existing?.delegatoRelazione || null,
      delegatoDocNum: values.delegato_doc_num || existing?.delegatoDocNum || null,
      ccSecondoIntestatarioNome: values.cc_secondo_nome || existing?.ccSecondoIntestatarioNome || null,
      ccSecondoIntestatarioCf: values.cc_secondo_cf || existing?.ccSecondoIntestatarioCf || null
    });
  } else {
    const ragSoc = (values.ragione_sociale || companyName(existing || {})).trim();
    const isCond = mode === 'condomini' || Boolean(checkboxes.fg_condominio) || existing?.clientType === 'CONDOMINIUM';
    Object.assign(payload, {
      clientType: isCond ? 'CONDOMINIUM' : 'BUSINESS',
      ragioneSociale: ragSoc.toUpperCase() || null,
      displayName: (existing?.ragioneSociale && displayNameAfterEdit(existing, { ragioneSociale: ragSoc })) || ragSoc.toUpperCase() || CLIENT_TO_COMPLETE,
      formaGiuridica: isCond
        ? 'CONDOMINIO'
        : checkboxes.fg_ditta_ind
          ? 'DITTA_IND'
          : checkboxes.fg_srl_spa
            ? 'SRL_SPA'
            : checkboxes.fg_snc_sas
              ? 'SNC_SAS'
              : checkboxes.fg_ass_ente
                ? 'ASS_ENTE'
                : (existing?.formaGiuridica || null),
      partitaIva: values.partita_iva || existing?.partitaIva || null,
      cfAzienda: values.cf_azienda || existing?.cfAzienda || null,
      ateco: values.codice_ateco || existing?.ateco || null,
      sdi: values.codice_sdi ? values.codice_sdi.toUpperCase() : (existing?.sdi || null),
      pec: values.pec_aziendale || existing?.pec || null,
      emailAmm: values.email_amm || existing?.emailAmm || null,
      telAziendale: values.tel_aziendale || existing?.telAziendale || null,
      referenteOperativo: values.referente_operativo || existing?.referenteOperativo || null,
      referenteInVisura: box('referente_in_visura', existing?.referenteInVisura),
      timbroDisponibile: box('timbro_disponibile', existing?.timbroDisponibile),
      visuraDate: joinDateParts(values.visura_gg, values.visura_mm, values.visura_aaaa) || existing?.visuraDate || null,
      reaNumber: values.rea_number || existing?.reaNumber || null,
      // «No» spuntato senza la casella «Sì»: è un no
      acciseAgevolate: box('accise_si', checkboxes.accise_no ? false : existing?.acciseAgevolate),
      // Un regime agevolato o esente si toglie solo con la sua casella vuota o con un'altra spuntata
      regimeIva: checkboxes.iva_agevolata ? 'AGEVOLATA_10' : checkboxes.iva_esente ? 'ESENTE'
        : !checkboxes.iva_ordinaria && ((existing?.regimeIva === 'AGEVOLATA_10' && checkboxes.iva_agevolata === undefined) || (existing?.regimeIva === 'ESENTE' && checkboxes.iva_esente === undefined))
          ? existing.regimeIva
          : 'ORDINARIA_22',
      condominioConAmm: box('condominio_con_amm', existing?.condominioConAmm),
      studioAmmNome: values.studio_amm_nome || existing?.studioAmmNome || null,
      studioAmmPiva: values.studio_amm_piva || existing?.studioAmmPiva || null,
      studioAmmContatti: values.studio_amm_contatti || existing?.studioAmmContatti || null,
      numUnitaImmobiliari: parseItalianNumber(values.num_unita) ?? existing?.numUnitaImmobiliari ?? null,
      rappCognome: values.rapp_cognome || existing?.rappCognome || null,
      rappNome: values.rapp_nome || existing?.rappNome || null,
      rappSesso: checkboxes.rapp_sesso_f ? 'F' : checkboxes.rapp_sesso_m ? 'M' : (existing?.rappSesso || null),
      rappQualifica: checkboxes.qual_titolare ? 'TITOLARE' : checkboxes.qual_amm_procur ? 'AMM_PROCUR' : checkboxes.qual_legale_rapp ? 'LEGALE_RAPP' : (existing?.rappQualifica || null),
      rappBirthDate: joinDateParts(values.rapp_nascita_gg, values.rapp_nascita_mm, values.rapp_nascita_aaaa) || existing?.rappBirthDate || null,
      rappBirthPlace: values.rapp_luogo_nascita || existing?.rappBirthPlace || null,
      rappBirthProv: values.rapp_prov_nascita || existing?.rappBirthProv || null,
      rappCf: values.rapp_cf ? values.rapp_cf.toUpperCase() : (existing?.rappCf || null),
      rappCellulare: values.rapp_cellulare || existing?.rappCellulare || null,
      rappDocTipo: checkboxes.rapp_doc_passaporto ? 'PASSAPORTO' : checkboxes.rapp_doc_patente ? 'PATENTE' : checkboxes.rapp_doc_ci ? 'CI' : (existing?.rappDocTipo || null),
      rappDocNumero: values.rapp_num_doc || existing?.rappDocNumero || null,
      rappDocEmessoDa: values.rapp_emesso_da || existing?.rappDocEmessoDa || null,
      rappDocRilascio: joinDateParts(values.rapp_rilascio_gg, values.rapp_rilascio_mm, values.rapp_rilascio_aaaa) || existing?.rappDocRilascio || null,
      rappDocScadenza: joinDateParts(values.rapp_scadenza_gg, values.rapp_scadenza_mm, values.rapp_scadenza_aaaa) || existing?.rappDocScadenza || null,
      rappResVia: values.rapp_res_via || existing?.rappResVia || null,
      rappResCiv: values.rapp_res_civ || existing?.rappResCiv || null,
      rappResCap: values.rapp_res_cap || existing?.rappResCap || null,
      rappResComune: values.rapp_res_comune || existing?.rappResComune || null,
      rappResProv: values.rapp_res_prov || existing?.rappResProv || null,
      residenzaVia: values.sede_legale_via || existing?.residenzaVia || null,
      residenzaCiv: values.sede_legale_civ || existing?.residenzaCiv || null,
      residenzaCap: values.sede_legale_cap || existing?.residenzaCap || null,
      residenzaComune: values.sede_legale_comune || existing?.residenzaComune || null,
      residenzaProv: values.sede_legale_prov || existing?.residenzaProv || null,
      iban: values.iban_aziendale ? values.iban_aziendale.toUpperCase().replace(/\s+/g, '') : (existing?.iban || null),
      ccIntestatarioTipo: checkboxes.cc_cointestato
        ? 'COINTESTATO'
        : checkboxes.cc_diverso
          ? 'DIVERSO'
          : checkboxes.cc_ditta_pf
            ? 'DITTA_PF'
            : checkboxes.cc_azienda_societa
              ? 'STESSO'
              : (existing?.ccIntestatarioTipo || 'STESSO'),
      ccIntestatarioNome: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_nome || existing?.ccIntestatarioNome || null),
      ccIntestatarioCf: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_cf || existing?.ccIntestatarioCf || null),
      ccIntestatarioRelazione: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_relazione || existing?.ccIntestatarioRelazione || null),
      ccIntestatarioVia: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_via || existing?.ccIntestatarioVia || null),
      ccIntestatarioCivico: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_civ || existing?.ccIntestatarioCivico || null),
      ccIntestatarioCap: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_cap || existing?.ccIntestatarioCap || null),
      ccIntestatarioComune: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_comune || existing?.ccIntestatarioComune || null),
      ccIntestatarioProv: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_prov || existing?.ccIntestatarioProv || null),
      ccIntestatarioDocTipo: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_doc_tipo || existing?.ccIntestatarioDocTipo || null),
      ccIntestatarioDocNum: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_doc_num || existing?.ccIntestatarioDocNum || null),
      ccIntestatarioDocEmessoDa: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_doc_emesso_da || existing?.ccIntestatarioDocEmessoDa || null),
      ccIntestatarioDocScadenza: checkboxes.cc_azienda_societa ? null : (values.cc_intestatario_doc_scadenza || existing?.ccIntestatarioDocScadenza || null),
      ccSecondoIntestatarioNome: values.cc_secondo_nome || existing?.ccSecondoIntestatarioNome || null,
      ccSecondoIntestatarioCf: values.cc_secondo_cf || existing?.ccSecondoIntestatarioCf || null
    });
  }
  return payload;
}

/** Forniture della scheda dai valori del modulo. Scrive subito: va chiamata dentro `inTransaction`, con il cliente già salvato. */
export function syncSupplyPointsFromPdf(
  clientId: number,
  mode: 'privati' | 'condomini' | 'business',
  values: Record<string, string>,
  checkboxes: Record<string, boolean>,
  opts?: { luceSpId?: number | null; gasSpId?: number | null; previous?: typeof clients.$inferSelect | null }
) {
  const now = new Date().toISOString();
  const existingSps = rowsNow(supplyPoints, eq(supplyPoints.clientId, clientId));

  // Il modulo ha un solo indirizzo di fornitura, titolo e catasto: di norma valgono per luce e gas
  const form = mode === 'privati'
    ? {
        same: Boolean(checkboxes.fornitura_uguale_res),
        via: values.fornitura_via || null,
        civico: values.fornitura_civ || null,
        scalaInterno: values.fornitura_scala_int || null,
        cap: values.fornitura_cap || null,
        comune: values.fornitura_comune ? values.fornitura_comune.toUpperCase() : null,
        provincia: values.fornitura_prov ? values.fornitura_prov.toUpperCase() : null,
        titoloImmobile: checkboxes.titolo_proprietario
          ? 'PROPRIETARIO'
          : checkboxes.titolo_affitto
            ? 'AFFITTO'
            : checkboxes.titolo_comodato
              ? 'COMODATO'
              : checkboxes.titolo_usufrutto
                ? 'USUFRUTTO'
                : checkboxes.titolo_altro
                  ? 'ALTRO'
                  : null,
        catastoFoglio: values.catasto_foglio || null,
        catastoParticella: values.catasto_particella || null,
        catastoSubalterno: values.catasto_subalterno || null
      }
    : {
        same: Boolean(checkboxes.sede_forn_uguale),
        via: values.sede_forn_via || null,
        civico: values.sede_forn_civ || null,
        scalaInterno: null,
        cap: values.sede_forn_cap || null,
        comune: values.sede_forn_comune ? values.sede_forn_comune.toUpperCase() : null,
        provincia: values.sede_forn_prov ? values.sede_forn_prov.toUpperCase() : null,
        titoloImmobile: checkboxes.titolo_proprieta
          ? 'PROPRIETARIO'
          : checkboxes.titolo_locazione
            ? 'AFFITTO'
            : checkboxes.titolo_comodato
              ? 'COMODATO'
              : null,
        catastoFoglio: values.catasto_fg || null,
        catastoParticella: values.catasto_part || null,
        catastoSubalterno: values.catasto_sub || null
      };

  const { same, via, civico, scalaInterno, cap, comune, provincia, ...property } = form;
  const formAddress: AddressParts = { via, civico, cap, comune, provincia };
  const clientRow = rowsNow(clients, eq(clients.id, clientId))[0];
  const mainOf = (c: typeof clients.$inferSelect): AddressParts => ({ via: c.residenzaVia, civico: c.residenzaCiv, cap: c.residenzaCap, comune: c.residenzaComune, provincia: c.residenzaProv });
  const effective = (sp: typeof supplyPoints.$inferSelect) => supplyAddressParts({ ...sp, sameAsMain: sp.indirizzoUgualePrincipale }, mainOf(opts?.previous || clientRow));
  const isBlank = !via && !comune;
  // "Uguale alla residenza": non si copia l'indirizzo sull'utenza, così segue la residenza anche quando cambia.
  // Se la casella è spuntata ma l'indirizzo scritto è un altro, vale quello scritto
  const followsMain = same && (isBlank || sameAddress(formAddress, mainOf(clientRow)) || Boolean(opts?.previous && sameAddress(formAddress, mainOf(opts.previous))));

  /** Indirizzo da salvare: sempre il blocco intero, mai pezzi del vecchio e del nuovo. */
  const addressFor = (target: typeof supplyPoints.$inferSelect | undefined): Record<string, unknown> => {
    if (followsMain) return { indirizzoUgualePrincipale: true, via: null, civico: null, cap: null, comune: null, provincia: null, ...(scalaInterno ? { scalaInterno } : {}) };
    if (isBlank) return target ? {} : { indirizzoUgualePrincipale: false };
    if (target && sameAddress(formAddress, target)) {
      return { indirizzoUgualePrincipale: false, cap: cap || target.cap, provincia: provincia || target.provincia, scalaInterno: scalaInterno || target.scalaInterno };
    }
    return { indirizzoUgualePrincipale: false, ...formAddress, scalaInterno };
  };

  /**
   * Utenza a cui si riferisce il modulo: quella con lo stesso codice, quella indicata, oppure una senza codice (o con un
   * codice scritto male, che il modulo corregge). Un POD/PDR diverso da quelli validi della scheda è un'utenza in più.
   */
  const findTarget = (commodity: 'LUCE' | 'GAS', preferredId: number | null | undefined, code: string) => {
    const ofType = existingSps.filter((s) => s.commodity === commodity);
    const codeOf = (s: (typeof ofType)[number]) => (s.code || '').replace(/\s+/g, '').toUpperCase();
    const isValid = commodity === 'GAS' ? validatePDR : validatePOD;
    return (
      (code ? ofType.find((s) => codeOf(s) === code) : undefined) ||
      (preferredId ? ofType.find((s) => s.id === preferredId) : undefined) ||
      ofType.find((s) => !codeOf(s)) ||
      (ofType.length === 1 && (!code || !isValid(codeOf(ofType[0]))) ? ofType[0] : undefined)
    );
  };

  const upsertSp = (
    commodity: 'LUCE' | 'GAS',
    target: typeof supplyPoints.$inferSelect | undefined,
    data: Record<string, unknown>,
    keep: { place?: boolean; property?: boolean } = {}
  ) => {
    const place = keep.place ? {} : addressFor(target);
    const fields = keep.property ? data : { ...data, ...property };
    if (target) {
      const merged: Record<string, unknown> = { ...place, updatedAt: now };
      for (const [k, v] of Object.entries(fields)) if (v !== null && v !== undefined && v !== '') merged[k] = v;
      runNow(db.update(supplyPoints).set(merged).where(eq(supplyPoints.id, target.id)));
    } else {
      runNow(db.insert(supplyPoints).values({ clientId, commodity, ...fields, ...place, createdAt: now, updatedAt: now }));
    }
  };

  const pod = (values.luce_pod || '').replace(/\s+/g, '').toUpperCase();
  const pdr = (values.gas_pdr || '').replace(/\s+/g, '');
  const luceTarget = findTarget('LUCE', opts?.luceSpId, pod);
  const gasTarget = findTarget('GAS', opts?.gasSpId, pdr);

  // LUCE
  const hasLuceData = Boolean(
    pod ||
      checkboxes.fornitura_luce ||
      values.luce_fornitore_uscente ||
      values.luce_consumo_annuo ||
      values.luce_potenza_imp ||
      values.luce_pot_imp
  );
  if (hasLuceData) {
    const luceTipo = mode === 'privati'
      ? (checkboxes.luce_dom_res ? 'dom_res' : checkboxes.luce_non_res ? 'non_res' : checkboxes.luce_pertinenza ? 'pertinenza' : null)
      : (checkboxes.luce_utenza_cond ? 'condominio' : checkboxes.luce_utenza_bta ? 'bta' : null);
    const luceMercato = checkboxes.luce_mercato_libero
      ? 'LIBERO'
      : (checkboxes.luce_mercato_tutela || checkboxes.luce_mercato_stg)
        ? (mode === 'privati' ? 'TUTELA' : 'STG')
        : null;
    upsertSp('LUCE', luceTarget, {
      code: pod || null,
      fornitoreAttuale: values.luce_fornitore_uscente || null,
      distributore: values.luce_distributore || null,
      tipologiaCliente: mode !== 'privati' ? keepIfSameBox(luceTarget?.tipologiaCliente, luceTipo, ['bta', 'dom_res', 'non_res', 'pertinenza', 'comm', 'ind']) : luceTipo,
      mercatoAttuale: keepIfSameBox(luceTarget?.mercatoAttuale, luceMercato, ['STG', 'TUTELA']),
      potenzaImpegnataKw: parseItalianNumber(mode === 'privati' ? values.luce_potenza_imp : values.luce_pot_imp, { decimalPoint: true }),
      potenzaDisponibileKw: parseItalianNumber(values.luce_pot_disp, { decimalPoint: true }),
      consumoAnnuo: parseItalianNumber(values.luce_consumo_annuo),
      spesaAnnua: parseItalianNumber(values.luce_spesa_annua),
      tensione: checkboxes.luce_mt ? 'MT' : checkboxes.luce_bt_400 ? 'BT_400' : checkboxes.luce_bt_230 ? 'BT_230' : null,
      fasi: checkboxes.luce_trifase ? 'TRIFASE' : checkboxes.luce_monofase ? 'MONOFASE' : null
    });
  }

  // GAS
  const hasGasData = Boolean(
    pdr ||
      checkboxes.fornitura_gas ||
      values.gas_fornitore_uscente ||
      values.gas_consumo_annuo ||
      values.gas_remi ||
      values.gas_profilo_prelievo
  );
  if (hasGasData) {
    const gasTipo = mode === 'privati'
      ? (checkboxes.gas_dom_res ? 'dom_res' : checkboxes.gas_non_res ? 'non_res' : checkboxes.gas_condominiale ? 'condominio' : null)
      : (checkboxes.gas_utenza_cond ? 'condominio' : checkboxes.gas_utenza_ind ? 'ind' : checkboxes.gas_utenza_comm ? 'comm' : null);
    const gasMercato = checkboxes.gas_mercato_libero ? 'LIBERO' : checkboxes.gas_mercato_vuln ? 'VULNERABILE' : null;
    const hasAnyUso = Boolean(
      checkboxes.gas_uso_risc || checkboxes.gas_uso_cottura || checkboxes.gas_uso_acqua || checkboxes.gas_uso_tec || checkboxes.gas_uso_proc
    );
    // «Tecnologico» c'è solo nel modulo privati e «processo» solo in quelli aziende e condomini: l'uso senza casella resta com'era
    const had = gasUses(gasTarget?.gasUsiJson);
    const usiJson = hasAnyUso
      ? JSON.stringify({
          risc: Boolean(checkboxes.gas_uso_risc),
          cottura: Boolean(checkboxes.gas_uso_cottura),
          acqua: Boolean(checkboxes.gas_uso_acqua),
          tec: Boolean(checkboxes.gas_uso_tec || (mode !== 'privati' && had.tec)),
          proc: Boolean(checkboxes.gas_uso_proc || (mode === 'privati' && had.proc))
        })
      : null;

    let gasDist = values.gas_distributore || null;
    let gasRemi = values.gas_remi || null;
    if (mode !== 'privati' && values.gas_distributore_remi) {
      const parts = values.gas_distributore_remi.split('/').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        gasDist = gasDist || parts[0];
        gasRemi = gasRemi || parts[1];
      } else if (parts.length === 1) {
        if (/^[A-Z0-9]{4,}$/i.test(parts[0]) && /\d/.test(parts[0])) gasRemi = gasRemi || parts[0];
        else gasDist = gasDist || parts[0];
      }
    }

    // Luce e gas già registrati a indirizzi diversi: quello del modulo è della luce, il gas resta dov'è
    const gasPlaced = Boolean(hasLuceData && luceTarget && gasTarget && effective(gasTarget).via);
    const gasElsewhere = gasPlaced && !sameAddress(effective(luceTarget!), effective(gasTarget!));
    const unchanged = gasPlaced && sameAddress(formAddress, effective(luceTarget!));
    upsertSp('GAS', gasTarget, {
      code: pdr || null,
      fornitoreAttuale: values.gas_fornitore_uscente || null,
      distributore: gasDist,
      gasRemi,
      tipologiaCliente: gasTipo,
      mercatoAttuale: keepIfSameBox(gasTarget?.mercatoAttuale, gasMercato, ['VULNERABILE', 'TUTELA']),
      consumoAnnuo: parseItalianNumber(values.gas_consumo_annuo),
      spesaAnnua: parseItalianNumber(values.gas_spesa_annua),
      gasLettura: values.gas_lettura || null,
      gasMatricola: values.gas_matricola || null,
      gasClasseCalibro: values.gas_classe_calibro || null,
      gasProfiloPrelievo: values.gas_profilo_prelievo ? values.gas_profilo_prelievo.toUpperCase() : null,
      gasUsiJson: usiJson
    }, { place: gasElsewhere || (gasPlaced && unchanged), property: gasElsewhere });
  }
}
