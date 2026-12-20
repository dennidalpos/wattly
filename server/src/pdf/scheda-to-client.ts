import { eq } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { clients, supplyPoints, timelineEvents } from '../db/schema.js';
import { joinDateParts } from './date-parts.js';

/* Dalla Scheda raccolta dati al gestionale: i valori del modulo diventano scheda cliente e utenze.
 * Il percorso inverso (precompilazione) è in scheda-prefill.ts: un campo nuovo va aggiunto in entrambi. */

/** POD/PDR del modulo, da controllare prima di salvare (Fase 22). */
export const pdfSupplyCodes = (values: Record<string, string>) => [
  { code: values.luce_pod, commodity: 'LUCE' as const },
  { code: values.gas_pdr, commodity: 'GAS' as const }
];

export async function noteVolture(clientId: number, codes: string[], userId: number, now: string) {
  for (const code of codes) {
    await db.insert(timelineEvents).values({
      clientId,
      eventDate: now.slice(0, 10),
      eventType: 'NOTA',
      title: `Utenza ${code} aggiunta come voltura/subentro`,
      description: 'Lo stesso codice è presente anche in un\'altra scheda cliente (dalla Scheda raccolta dati).',
      createdByUserId: userId,
      createdAt: now
    });
  }
}

function parseNumOrNull(val?: string): number | null {
  const s = String(val || '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return isNaN(n) ? null : n;
}

export function buildClientPayloadFromPdf(
  mode: 'privati' | 'business',
  values: Record<string, string>,
  checkboxes: Record<string, boolean>,
  existing?: typeof clients.$inferSelect | null
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    modalitaPagamento: checkboxes.pag_bollettino ? 'BOLLETTINO' : (checkboxes.pag_sdd ? 'SDD' : (existing?.modalitaPagamento || 'SDD')),
    bollettaModalita: checkboxes.bolletta_solo_sdi ? 'SOLO_SDI' : checkboxes.bolletta_cartacea ? 'CARTACEA' : checkboxes.bolletta_web ? 'WEB' : (existing?.bollettaModalita || 'WEB'),
    fatturazioneDiversa: Boolean(checkboxes.fatturazione_diversa),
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
    consensoPrivacy: checkboxes.consenso_privacy !== undefined ? Boolean(checkboxes.consenso_privacy) : (existing?.consensoPrivacy ?? true),
    consensoMarketing: Boolean(checkboxes.consenso_marketing),
    consensoProfilazione: Boolean(checkboxes.consenso_profilazione),
    rinunciaRipensamento: Boolean(checkboxes.rinuncia_ripensamento),
    notes: values.note || existing?.notes || null
  };

  if (mode === 'privati') {
    const cognome = values.cognome || existing?.cognome || '';
    const nome = values.nome || existing?.nome || '';
    const displayName = `${cognome} ${nome}`.trim().toUpperCase() || existing?.displayName || 'NUOVO CLIENTE PDF';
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
      ccIntestatarioNome: values.cc_intestatario_nome || existing?.ccIntestatarioNome || null,
      ccIntestatarioCf: values.cc_intestatario_cf || existing?.ccIntestatarioCf || null,
      cittadinanza: values.cittadinanza || existing?.cittadinanza || null,
      permessoSoggiornoNum: values.permesso_soggiorno_num || existing?.permessoSoggiornoNum || null,
      permessoSoggiornoScad: joinDateParts(values.permesso_scad_gg, values.permesso_scad_mm, values.permesso_scad_aaaa) || existing?.permessoSoggiornoScad || null,
      tesseraSanitariaFlag: Boolean(checkboxes.tessera_sanitaria_si),
      vulnerabileFlag: Boolean(checkboxes.vulnerabile_si),
      bonusSocialeFlag: Boolean(checkboxes.bonus_sociale_si),
      delegatoFlag: Boolean(checkboxes.delegato_si),
      delegatoNome: values.delegato_nome || existing?.delegatoNome || null,
      delegatoCf: values.delegato_cf || existing?.delegatoCf || null,
      delegatoRelazione: values.delegato_relazione || existing?.delegatoRelazione || null,
      delegatoDocNum: values.delegato_doc_num || existing?.delegatoDocNum || null,
      ccSecondoIntestatarioNome: values.cc_secondo_nome || existing?.ccSecondoIntestatarioNome || null,
      ccSecondoIntestatarioCf: values.cc_secondo_cf || existing?.ccSecondoIntestatarioCf || null
    });
  } else {
    const ragSoc = (values.ragione_sociale || existing?.ragioneSociale || existing?.displayName || 'NUOVA AZIENDA PDF').trim();
    const isCond = Boolean(checkboxes.fg_condominio) || existing?.clientType === 'CONDOMINIUM';
    Object.assign(payload, {
      clientType: isCond ? 'CONDOMINIUM' : 'BUSINESS',
      ragioneSociale: ragSoc.toUpperCase(),
      displayName: ragSoc.toUpperCase(),
      formaGiuridica: checkboxes.fg_condominio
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
      referenteInVisura: Boolean(checkboxes.referente_in_visura),
      timbroDisponibile: Boolean(checkboxes.timbro_disponibile),
      visuraDate: joinDateParts(values.visura_gg, values.visura_mm, values.visura_aaaa) || existing?.visuraDate || null,
      reaNumber: values.rea_number || existing?.reaNumber || null,
      acciseAgevolate: Boolean(checkboxes.accise_si),
      regimeIva: checkboxes.iva_agevolata ? 'AGEVOLATA_10' : checkboxes.iva_esente ? 'ESENTE' : 'ORDINARIA_22',
      condominioConAmm: Boolean(checkboxes.condominio_con_amm),
      studioAmmNome: values.studio_amm_nome || existing?.studioAmmNome || null,
      studioAmmPiva: values.studio_amm_piva || existing?.studioAmmPiva || null,
      studioAmmContatti: values.studio_amm_contatti || existing?.studioAmmContatti || null,
      numUnitaImmobiliari: parseNumOrNull(values.num_unita) ?? existing?.numUnitaImmobiliari ?? null,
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
      residenzaVia: values.sede_legale_via || existing?.residenzaVia || null,
      residenzaCiv: values.sede_legale_civ || existing?.residenzaCiv || null,
      residenzaCap: values.sede_legale_cap || existing?.residenzaCap || null,
      residenzaComune: values.sede_legale_comune || existing?.residenzaComune || null,
      residenzaProv: values.sede_legale_prov || existing?.residenzaProv || null,
      iban: values.iban_aziendale ? values.iban_aziendale.toUpperCase().replace(/\s+/g, '') : (existing?.iban || null),
      ccIntestatarioTipo: checkboxes.cc_ditta_pf ? 'DITTA_PF' : (checkboxes.cc_azienda_societa ? 'STESSO' : (existing?.ccIntestatarioTipo || 'STESSO'))
    });
  }
  return payload;
}

export async function syncSupplyPointsFromPdf(
  clientId: number,
  mode: 'privati' | 'business',
  values: Record<string, string>,
  checkboxes: Record<string, boolean>,
  opts?: { luceSpId?: number | null; gasSpId?: number | null }
) {
  const now = new Date().toISOString();
  const existingSps = await db.select().from(supplyPoints).where(eq(supplyPoints.clientId, clientId));

  const commonSp = mode === 'privati'
    ? {
        indirizzoUgualePrincipale: Boolean(checkboxes.fornitura_uguale_res),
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
        indirizzoUgualePrincipale: Boolean(checkboxes.sede_forn_uguale),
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

  const upsertSp = async (
    commodity: 'LUCE' | 'GAS',
    preferredId: number | null | undefined,
    codeVal: string,
    data: Record<string, unknown>
  ) => {
    const cleanCode = codeVal.trim().toUpperCase();
    const ofType = existingSps.filter((s) => s.commodity === commodity);
    let target = preferredId ? ofType.find((s) => s.id === preferredId) : undefined;
    if (!target && cleanCode) {
      target = ofType.find((s) => (s.code || '').trim().toUpperCase() === cleanCode);
    }
    if (!target) {
      target = ofType.find((s) => !s.code) || (ofType.length === 1 ? ofType[0] : undefined);
    }

    if (target) {
      const merged: Record<string, unknown> = { updatedAt: now };
      for (const [k, v] of Object.entries(data)) {
        if (v !== null && v !== undefined && v !== '') merged[k] = v;
        else if (k === 'indirizzoUgualePrincipale') merged[k] = v;
      }
      await db.update(supplyPoints).set(merged).where(eq(supplyPoints.id, target.id));
    } else {
      await db.insert(supplyPoints).values({
        clientId,
        commodity,
        ...data,
        createdAt: now,
        updatedAt: now
      });
    }
  };

  // LUCE
  const pod = (values.luce_pod || '').replace(/\s+/g, '').toUpperCase();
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
        ? (mode === 'business' ? 'STG' : 'TUTELA')
        : null;
    await upsertSp('LUCE', opts?.luceSpId, pod, {
      ...commonSp,
      code: pod || null,
      fornitoreAttuale: values.luce_fornitore_uscente || null,
      distributore: values.luce_distributore || null,
      tipologiaCliente: luceTipo,
      mercatoAttuale: luceMercato,
      potenzaImpegnataKw: parseNumOrNull(mode === 'privati' ? values.luce_potenza_imp : values.luce_pot_imp),
      potenzaDisponibileKw: parseNumOrNull(values.luce_pot_disp),
      consumoAnnuo: parseNumOrNull(values.luce_consumo_annuo),
      spesaAnnua: parseNumOrNull(values.luce_spesa_annua),
      tensione: checkboxes.luce_mt ? 'MT' : checkboxes.luce_bt_400 ? 'BT_400' : checkboxes.luce_bt_230 ? 'BT_230' : null,
      fasi: checkboxes.luce_trifase ? 'TRIFASE' : checkboxes.luce_monofase ? 'MONOFASE' : null
    });
  }

  // GAS
  const pdr = (values.gas_pdr || '').replace(/\s+/g, '');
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
    const usiJson = hasAnyUso
      ? JSON.stringify({
          risc: Boolean(checkboxes.gas_uso_risc),
          cottura: Boolean(checkboxes.gas_uso_cottura),
          acqua: Boolean(checkboxes.gas_uso_acqua),
          tec: Boolean(checkboxes.gas_uso_tec),
          proc: Boolean(checkboxes.gas_uso_proc)
        })
      : null;

    let gasDist = values.gas_distributore || null;
    let gasRemi = values.gas_remi || null;
    if (mode === 'business' && values.gas_distributore_remi) {
      const parts = values.gas_distributore_remi.split('/').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        gasDist = gasDist || parts[0];
        gasRemi = gasRemi || parts[1];
      } else if (parts.length === 1) {
        if (/^[A-Z0-9]{4,}$/i.test(parts[0]) && /\d/.test(parts[0])) gasRemi = gasRemi || parts[0];
        else gasDist = gasDist || parts[0];
      }
    }

    await upsertSp('GAS', opts?.gasSpId, pdr, {
      ...commonSp,
      code: pdr || null,
      fornitoreAttuale: values.gas_fornitore_uscente || null,
      distributore: gasDist,
      gasRemi,
      tipologiaCliente: gasTipo,
      mercatoAttuale: gasMercato,
      consumoAnnuo: parseNumOrNull(values.gas_consumo_annuo),
      spesaAnnua: parseNumOrNull(values.gas_spesa_annua),
      gasLettura: values.gas_lettura || null,
      gasMatricola: values.gas_matricola || null,
      gasClasseCalibro: values.gas_classe_calibro || null,
      gasProfiloPrelievo: values.gas_profilo_prelievo ? values.gas_profilo_prelievo.toUpperCase() : null,
      gasUsiJson: usiJson
    });
  }
}
