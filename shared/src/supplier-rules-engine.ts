import { REGION_PROVINCES } from './supplier-rule-fields.js';
import { calcAgeYears, isExtraEuCitizenship, monthsDiffFromToday, validateCF, validateGasProfile, validateIBAN, validatePIVA, validatePOD, validatePDR, validateSDI } from './validators.js';

/** Documento da cui sono state ricavate le regole di un fornitore. */
export interface RuleSource {
  /** Nome del file nell'archivio Modulistica. */
  file: string;
  /** Data del documento (AAAA-MM-GG). */
  docDate: string;
  /** Giorno in cui le regole sono state confrontate con il documento (AAAA-MM-GG). */
  readAt: string;
}

export interface SupplierRulesConfig {
  slug: string;
  name: string;
  priorityRank: number;
  isActiveMandate: boolean;
  allowedProfiles: Array<'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM'>;
  allowedOperations: Array<'SWITCH' | 'VOLTURA' | 'SUBENTRO' | 'PRIMA_ATTIVAZIONE' | 'RINNOVO'>;
  disallowedGasProfiles?: Array<'CONDOMINIUM' | 'PARISH'>;
  allowVolturaGasWithBonusSociale?: boolean;
  volturaOnlyLuce?: boolean;
  volturaOnlySameProfile?: boolean;
  /** Voltura non ammessa in media tensione. */
  blockVolturaMediumVoltage?: boolean;
  /** Voltura non ammessa da azienda a privato: il vecchio intestatario non è registrato, quindi è un avviso da controllare. */
  blockVolturaBusinessToPrivate?: boolean;
  requireRidFor?: Array<'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM' | 'ALTRI_USI_CF'>;
  requireRidAboveKwh?: number;
  requireRidAboveSmc?: number;
  requireEmailForAll?: boolean;
  requireMobileForAll?: boolean;
  requirePecForBusiness?: boolean;
  requirePecOrSdiForBusiness?: boolean;
  requireLandlineAboveKwh?: number;
  requireNonPecEmailForBusiness?: boolean;
  requireStampForBusiness?: boolean;
  allowDelegation?: 'NO' | 'OVER80_PARENTAL_1ST' | 'LEGAL_TUTOR_ONLY' | 'YES';
  over80RequiresDelegation?: boolean;
  maxAgeYears?: number;
  minBirthYearResidential?: number;
  requireItalianDocForForeigners?: boolean;
  foreignBornMustOwnOrDepositEur?: number;
  excludedRegions?: string[]; // e.g. ['CAMPANIA']
  excludedCaps?: string[];
  maxBusinessKwh?: number;
  minBusinessLuceKwhForCommission?: number;
  maxBusinessSmc?: number;
  allowMediumVoltage?: boolean;
  allowMultisiteBusiness?: boolean;
  maxMultisitePoints?: number;
  maxBillAgeMonths?: number;
  requireBillForBusiness?: boolean;
  requireBillForAll?: boolean;
  maxVisuraAgeMonths?: number;
  requireVisuraForBusiness?: boolean;
  requireTesseraSanitaria?: boolean;
  requireColorId?: boolean;
  requireGasProfileCode4?: boolean;
  requireQcTimeSlot?: boolean;
  requireContactModeDeclaration?: boolean;
  allowVatExemptionAtSignup?: boolean;
  forbidSellerDirectContactDuringQc?: boolean;
  excludedOutgoingSuppliers?: string[];
  billingFrequency?: string;
  qcInternalNumbers?: string[];
  qcSupplierNumbers?: string[];
  confirmationMethod?: string;
  originalDocsDeadline?: string;
  borderlineNotes?: string[];
  sources?: RuleSource[];
  /** Voltura gas: lettura del contatore obbligatoria. */
  requireGasReadingOnVoltura?: boolean;
  /** Clienti provenienti da Salvaguardia / Ultima istanza non acquisibili. */
  excludeSalvaguardia?: boolean;
  /** P.IVA con uso domestico residente: non gestibile (true = luce e gas, altrimenti solo la fornitura indicata). */
  blockVatNumberDomesticUse?: boolean | 'LUCE' | 'GAS';
  /** Addebito SDD obbligatorio per le forniture in media tensione. */
  requireRidForMediumVoltage?: boolean;
}

interface RuleCheckInput {
  supplierSlug: string;
  supplierRules: SupplierRulesConfig;
  client: {
    clientType: 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM';
    cognome?: string | null;
    nome?: string | null;
    ragioneSociale?: string | null;
    birthDate?: string | null;
    codiceFiscale?: string | null;
    partitaIva?: string | null;
    cfAzienda?: string | null;
    rappCf?: string | null;
    email?: string | null;
    emailAmm?: string | null;
    pec?: string | null;
    sdi?: string | null;
    cellulare?: string | null;
    telefonoFisso?: string | null;
    /** Businesses: the landline shown on the card */
    telAziendale?: string | null;
    rappCellulare?: string | null;
    docTipo?: string | null;
    docNumero?: string | null;
    docScadenza?: string | null;
    rappDocTipo?: string | null;
    rappDocNumero?: string | null;
    rappDocScadenza?: string | null;
    cittadinanza?: string | null;
    permessoSoggiornoNum?: string | null;
    permessoSoggiornoScad?: string | null;
    tesseraSanitariaFlag?: boolean;
    delegatoFlag?: boolean;
    delegatoNome?: string | null;
    delegatoDocNum?: string | null;
    bonusSocialeFlag?: boolean;
    vulnerabileFlag?: boolean;
    modalitaPagamento?: string | null;
    iban?: string | null;
    ccIntestatarioTipo?: string | null;
    ccIntestatarioNome?: string | null;
    timbroDisponibile?: boolean;
    visuraDate?: string | null;
    fasciaOrariaQc?: string | null;
    modalitaContatto?: string | null;
    regimeIva?: string | null;
    acciseAgevolate?: boolean;
  };
  supplyPoint?: {
    commodity: 'LUCE' | 'GAS';
    code?: string | null;
    cap?: string | null;
    comune?: string | null;
    provincia?: string | null;
    tipologiaCliente?: string | null;
    mercatoAttuale?: string | null;
    fornitoreAttuale?: string | null;
    tensione?: string | null;
    consumoAnnuo?: number | null;
    gasProfiloPrelievo?: string | null;
    gasLettura?: string | null;
    titoloImmobile?: string | null;
  } | null;
  contract: {
    commodity: 'LUCE' | 'GAS' | 'DUAL';
    operationType: 'SWITCH' | 'VOLTURA' | 'SUBENTRO' | 'PRIMA_ATTIVAZIONE' | 'RINNOVO' | 'PMU' | 'STORICO_BOLLETTA';
    priceType?: string | null;
    ridFlag?: boolean;
    /** Tipo di contatto della pratica; senza, vale quello della scheda cliente */
    contactType?: string | null;
    multisiteCount?: number;
  };
  mediaCategories?: string[];
  latestBillDate?: string | null;
}

export interface RuleIssue {
  severity: 'BLOCKER' | 'WARNING' | 'INFO';
  code: string;
  title: string;
  detail: string;
}

interface RuleValidationReport {
  status: 'OK' | 'WARNING' | 'BLOCKED';
  blockers: RuleIssue[];
  warnings: RuleIssue[];
  info: RuleIssue[];
  requiredDocuments: Array<{ label: string; present: boolean; note?: string }>;
}


/**
 * Nota del fornitore che contiene `word`. Le note che iniziano con "Luce" o "Gas" valgono solo per quella fornitura
 * e hanno la precedenza su quelle generali; con un contratto luce + gas si riportano entrambe.
 */
function supplierNote(notes: string[] | undefined, word: string, commodity: 'LUCE' | 'GAS' | 'DUAL'): string | undefined {
  const hits = (notes || []).filter((x) => x.toLowerCase().includes(word));
  const noteFor = (x: string) => x.match(/^\s*(luce|gas)\b/i)?.[1].toUpperCase();
  const specific = hits.filter((x) => { const c = noteFor(x); return c && (commodity === 'DUAL' || c === commodity); });
  if (specific.length) return commodity === 'DUAL' ? specific.join(' ') : specific[0];
  return hits.find((x) => !noteFor(x));
}

export function evaluateSupplierRules(input: RuleCheckInput): RuleValidationReport {
  const { supplierRules: r, client: c, supplyPoint: sp, contract: ct } = input;
  const media = new Set((input.mediaCategories || []).map((x) => x.toUpperCase()));
  const blockers: RuleIssue[] = [];
  const warnings: RuleIssue[] = [];
  const info: RuleIssue[] = [];
  const reqDocs: Array<{ label: string; present: boolean; note?: string }> = [];

  const isBus = c.clientType === 'BUSINESS';
  const isCond = c.clientType === 'CONDOMINIUM';
  const isPriv = c.clientType === 'PRIVATE';

  // 1. Profilo ammesso
  if (!r.allowedProfiles.includes(c.clientType)) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'PROFILE_NOT_ALLOWED',
      title: `Profilo ${c.clientType} non ammesso su ${r.name}`,
      detail: `Profili supportati: ${r.allowedProfiles.join(', ')}.`
    });
  }
  if (isCond && r.disallowedGasProfiles?.includes('CONDOMINIUM') && (ct.commodity === 'GAS' || ct.commodity === 'DUAL')) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'CONDOMINIUM_GAS_BLOCKED',
      title: `${r.name}: Gas vietato per Condomini`,
      detail: 'Il vademecum vieta la vendita della componente GAS a Condomini e Parrocchie.'
    });
  }

  // 2. Operazione ammessa
  if (ct.operationType !== 'PMU' && ct.operationType !== 'STORICO_BOLLETTA') {
    const op = ct.operationType as 'SWITCH' | 'VOLTURA' | 'SUBENTRO' | 'PRIMA_ATTIVAZIONE' | 'RINNOVO';
    if (!r.allowedOperations.includes(op)) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'OPERATION_NOT_ALLOWED',
        title: `Operazione ${op} non gestibile con ${r.name}`,
        detail: `Operazioni ammesse: ${r.allowedOperations.join(', ')}.`
      });
    }
  }

  if (ct.operationType === 'VOLTURA') {
    if (r.volturaOnlyLuce && (ct.commodity === 'GAS' || ct.commodity === 'DUAL')) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'VOLTURA_ONLY_LUCE',
        title: `${r.name}: Voltura ammessa solo per Luce`,
        detail: 'La voltura Gas non è gestibile con questo fornitore.'
      });
    }
    if (!r.allowVolturaGasWithBonusSociale && c.bonusSocialeFlag && (ct.commodity === 'GAS' || ct.commodity === 'DUAL')) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'VOLTURA_BONUS_SOCIALE',
        title: 'Voltura Gas bloccata per Bonus Sociale attivo',
        detail: 'Non è possibile effettuare volture gas se il cliente usufruisce di bonus sociale.'
      });
    }
    if (r.blockVolturaMediumVoltage && sp?.tensione === 'MT') {
      blockers.push({
        severity: 'BLOCKER',
        code: 'VOLTURA_MT_BLOCKED',
        title: `${r.name}: voltura non ammessa in Media Tensione`,
        detail: 'Il vademecum esclude la voltura per le forniture in Media Tensione.'
      });
    }
    if (r.blockVolturaBusinessToPrivate && isPriv) {
      warnings.push({
        severity: 'WARNING',
        code: 'VOLTURA_BUSINESS_TO_PRIVATE',
        title: `${r.name}: voltura da azienda a privato non ammessa`,
        detail: 'Verificare che il vecchio intestatario non sia un\'azienda.'
      });
    }
    if (r.requireGasReadingOnVoltura && (ct.commodity === 'GAS' || ct.commodity === 'DUAL') && !sp?.gasLettura) {
      warnings.push({
        severity: 'WARNING',
        code: 'VOLTURA_GAS_LETTURA',
        title: 'Lettura contatore Gas obbligatoria in Voltura',
        detail: `${r.name} richiede obbligatoriamente la lettura Gas per le volture.`
      });
    }
  }

  // 3. Limiti età & deleghe
  const age = calcAgeYears(c.birthDate);
  if (isPriv && c.birthDate && age !== null) {
    if (r.maxAgeYears && age > r.maxAgeYears) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'MAX_AGE_EXCEEDED',
        title: `Età cliente (${age} anni) oltre il limite (${r.maxAgeYears})`,
        detail: `${r.name} non accetta intestatari privati oltre ${r.maxAgeYears} anni.`
      });
    }
    if (r.minBirthYearResidential) {
      const yr = parseInt(c.birthDate.slice(0, 4), 10);
      if (!isNaN(yr) && yr < r.minBirthYearResidential) {
        blockers.push({
          severity: 'BLOCKER',
          code: 'BIRTH_YEAR_BLOCKED',
          title: `Anno di nascita (${yr}) antecedente al ${r.minBirthYearResidential}`,
          detail: `${r.name} non accetta residenziali nati prima del ${r.minBirthYearResidential}.`
        });
      }
    }
    if (r.over80RequiresDelegation && age >= 80 && !c.delegatoFlag) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'OVER80_DELEGATION_REQUIRED',
        title: 'Cliente Over 80 senza delega parentale',
        detail: `${r.name} richiede delega parentale di 1° grado + documento del delegato (contratto firmato dall'intestatario, delega dal delegato).`
      });
    }
  }

  if (c.delegatoFlag) {
    if (r.allowDelegation === 'NO') {
      blockers.push({
        severity: 'BLOCKER',
        code: 'DELEGATION_FORBIDDEN',
        title: `${r.name}: deleghe non ammesse`,
        detail: 'Il contratto deve essere sottoscritto direttamente dall\'intestatario.'
      });
    } else if (r.allowDelegation === 'LEGAL_TUTOR_ONLY') {
      warnings.push({
        severity: 'WARNING',
        code: 'DELEGATION_TUTOR_ONLY',
        title: `${r.name}: ammessa solo tutela legale documentata`,
        detail: 'Allegare provvedimento di tutela legale e documento del tutore.'
      });
    } else if (!c.delegatoDocNum) {
      warnings.push({
        severity: 'WARNING',
        code: 'DELEGATION_DOC_MISSING',
        title: 'Dati documento delegato mancanti',
        detail: 'Inserire nome, CF e documento del delegato.'
      });
    }
  }

  // 4. Territorio (regioni e CAP esclusi)
  const prov = (sp?.provincia || '').trim().toUpperCase();
  const cap = (sp?.cap || '').trim();
  const outRegion = prov && r.excludedRegions?.find((x) => REGION_PROVINCES[x]?.includes(prov));
  if (outRegion) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'REGION_EXCLUDED',
      title: `Provincia ${prov} (${outRegion}) non vendibile su ${r.name}`,
      detail: 'Le regole del fornitore escludono questa regione.'
    });
  }
  if (r.excludedCaps && cap && r.excludedCaps.includes(cap)) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'CAP_EXCLUDED',
      title: `CAP ${cap} escluso dalla vendibilità ${r.name}`,
      detail: 'Verifica il CAP rispetto alla lista zone escluse del fornitore.'
    });
  }

  // 5. Tecnici: Tensione MT, Consumi, Multisito, Fornitore Uscente
  const consumo = sp?.consumoAnnuo ?? null;
  if (sp?.tensione === 'MT' && r.allowMediumVoltage === false) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'MT_NOT_ALLOWED',
      title: `Media Tensione (MT) non gestibile con ${r.name}`,
      detail: 'Il fornitore accetta solo Bassa Tensione (BT).'
    });
  }
  if (isBus && sp?.commodity === 'LUCE' && consumo !== null) {
    if (r.maxBusinessKwh && consumo > r.maxBusinessKwh) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'MAX_KWH_EXCEEDED',
        title: `Consumo Luce (${consumo} kWh) oltre soglia (${r.maxBusinessKwh} kWh)`,
        detail: `Verifica offerta dedicata o cambia fornitore.`
      });
    }
    if (r.minBusinessLuceKwhForCommission && consumo <= r.minBusinessLuceKwhForCommission) {
      warnings.push({
        severity: 'WARNING',
        code: 'LOW_KWH_NO_COMMISSION',
        title: `Consumo <= ${r.minBusinessLuceKwhForCommission} kWh: nessun compenso`,
        detail: `${r.name} non riconosce provvigione sotto la soglia minima.`
      });
    }
  }
  if (isBus && sp?.commodity === 'GAS' && consumo !== null && r.maxBusinessSmc && consumo > r.maxBusinessSmc) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'MAX_SMC_EXCEEDED',
      title: `Consumo Gas (${consumo} Smc) oltre soglia (${r.maxBusinessSmc} Smc)`,
      detail: `Limite massimo per offerte standard ${r.name}: ${r.maxBusinessSmc} Smc/anno.`
    });
  }
  if ((ct.multisiteCount || 1) > 1) {
    if (r.allowMultisiteBusiness === false || !isBus) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'MULTISITE_NOT_ALLOWED',
        title: `Multisito non ammesso (${r.name})`,
        detail: !isBus ? 'I clienti domestici non possono stipulare contratti multisito.' : 'Questo fornitore richiede pratiche separate per singolo punto.'
      });
    } else if (r.maxMultisitePoints && (ct.multisiteCount || 1) > r.maxMultisitePoints) {
      warnings.push({
        severity: 'WARNING',
        code: 'MULTISITE_SPLIT_PDA',
        title: `Oltre ${r.maxMultisitePoints} punti: caricare più PDA`,
        detail: `Il sistema gestisce al massimo ${r.maxMultisitePoints} siti per PDA.`
      });
    }
  }
  if (r.excludedOutgoingSuppliers?.length && sp?.fornitoreAttuale) {
    // Solo dall'inizio di una parola: "Eni" non è dentro "Sorgenia", mentre "Hera" vale anche per "Heracomm"
    const outLow = ` ${sp.fornitoreAttuale.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
    const hit = r.excludedOutgoingSuppliers.find((x) => outLow.includes(` ${x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`));
    if (hit) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'OUTGOING_SUPPLIER_BLOCKED',
        title: `Fornitore uscente "${sp.fornitoreAttuale}" non acquisibile`,
        detail: `Appartiene al gruppo societario o a regime escluso (${hit}).`
      });
    }
  }
  if (r.excludeSalvaguardia && sp?.mercatoAttuale === 'SALVAGUARDIA') {
    blockers.push({
      severity: 'BLOCKER',
      code: 'SALVAGUARDIA_BLOCKED',
      title: 'Clienti in Salvaguardia / Ultima Istanza non acquisibili',
      detail: `${r.name} esclude clienti provenienti da Salvaguardia.`
    });
  }

  // 6. Casi Borderline (CF vs P.IVA vs Uso)
  const tipoUt = (sp?.tipologiaCliente || '').toLowerCase();
  const hasPiva = !!(c.partitaIva && c.partitaIva.trim());
  const isAltriUsi = tipoUt.includes('non_res') || tipoUt.includes('bta') || tipoUt.includes('pertinenza') || tipoUt.includes('comm') || tipoUt.includes('ind');
  if (isPriv && !hasPiva && isAltriUsi) {
    warnings.push({
      severity: 'WARNING',
      code: 'BORDERLINE_CF_ALTRI_USI',
      title: 'Caso Borderline: Codice Fiscale + Altri Usi/Pertinenza',
      detail: supplierNote(r.borderlineNotes, 'cf', ct.commodity) || 'Verifica abbinamento PDA/CTE per CF + altri usi.'
    });
  }
  if (isBus && hasPiva && tipoUt === 'dom_res') {
    const vatBlock = r.blockVatNumberDomesticUse;
    if (vatBlock === true || (vatBlock && (ct.commodity === 'DUAL' || ct.commodity === vatBlock))) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'BORDERLINE_PIVA_DOMESTICO_BLOCKED',
        title: `${r.name}: P.IVA + Uso Domestico Residente NON gestibile`,
        detail: 'Il vademecum indica questa casistica come non fattibile.'
      });
    } else {
      warnings.push({
        severity: 'WARNING',
        code: 'BORDERLINE_PIVA_DOMESTICO',
        title: 'Caso Borderline: P.IVA + Uso Domestico',
        detail: supplierNote(r.borderlineNotes, 'p.iva', ct.commodity) || 'Verifica regola PDA/CTE e RID obbligatorio.'
      });
    }
  }

  // 7. Pagamento RID / SDD & IBAN
  const usesSdd = ct.ridFlag || c.modalitaPagamento === 'SDD';
  const needRidByProfile = r.requireRidFor?.includes(c.clientType);
  const needRidByAltriUsiCf = r.requireRidFor?.includes('ALTRI_USI_CF') && isPriv && isAltriUsi;
  const needRidByConsumo =
    (sp?.commodity === 'LUCE' && r.requireRidAboveKwh && consumo !== null && consumo > r.requireRidAboveKwh) ||
    (sp?.commodity === 'GAS' && r.requireRidAboveSmc && consumo !== null && consumo > r.requireRidAboveSmc) ||
    (sp?.tensione === 'MT' && Boolean(r.requireRidForMediumVoltage));

  if ((needRidByProfile || needRidByAltriUsiCf || needRidByConsumo) && !usesSdd) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'RID_REQUIRED',
      title: `Addebito SDD (RID) obbligatorio per ${r.name}`,
      detail: 'Imposta modalità di pagamento SDD e inserisci un IBAN valido.'
    });
  }
  if (usesSdd) {
    const ib = validateIBAN(c.iban);
    if (ib.empty || !ib.ok) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'IBAN_INVALID',
        title: ib.empty ? 'IBAN mancante per addebito SDD' : 'IBAN formalmente non valido',
        detail: 'Controlla il codice IBAN (27 caratteri per IT).'
      });
    }
    if (c.ccIntestatarioTipo === 'DIVERSO') {
      reqDocs.push({
        label: 'Documento intestatario C/C diverso',
        present: media.has('DOC_INTESTATARIO_CC') || media.has('CI_FRONTE_RETRO') || media.has('DELEGA_TITOLO_IMMOBILE'),
        note: 'Obbligatoria firma congiunta + copia documento intestatario conto.'
      });
    }
    if (c.ccIntestatarioTipo === 'COINTESTATO') {
      warnings.push({
        severity: 'WARNING',
        code: 'CC_COINTESTATO',
        title: 'Conto cointestato: allegare documenti di entrambi gli intestatari',
        detail: 'Verifica la presenza dei documenti di tutti gli intestatari del conto.'
      });
    }
  }

  // 8. Contatti & Fatturazione Elettronica
  const emailVal = isBus || isCond ? (c.emailAmm || c.email) : c.email;
  if (r.requireEmailForAll && !emailVal) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'EMAIL_REQUIRED',
      title: `Email obbligatoria per ${r.name}`,
      detail: 'Inserire un indirizzo email valido del cliente.'
    });
  }
  if (r.requireMobileForAll && !(isPriv ? c.cellulare : (c.rappCellulare || c.cellulare))) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'MOBILE_REQUIRED',
      title: `Cellulare obbligatorio per ${r.name}`,
      detail: 'Necessario per invio OTP/Link di conferma e Quality Call.'
    });
  }
  if (isBus) {
    if (r.requirePecForBusiness && !c.pec) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'PEC_REQUIRED',
        title: `PEC aziendale obbligatoria per ${r.name}`,
        detail: 'Compilare la PEC aziendale in anagrafica.'
      });
    }
    if (r.requirePecOrSdiForBusiness && !c.pec && !c.sdi) {
      blockers.push({
        severity: 'BLOCKER',
        code: 'PEC_OR_SDI_REQUIRED',
        title: `PEC o Codice SDI obbligatorio per ${r.name}`,
        detail: 'Inserire almeno uno tra PEC aziendale e Codice SDI (7 caratteri).'
      });
    }
    if (c.sdi && !validateSDI(c.sdi)) {
      blockers.push({ severity: 'BLOCKER', code: 'SDI_INVALID', title: 'Codice SDI non valido', detail: 'Sono 7 caratteri tra lettere e cifre, 6 per la pubblica amministrazione.' });
    }
    if (r.requireLandlineAboveKwh && consumo !== null && consumo > r.requireLandlineAboveKwh && !c.telefonoFisso && !c.telAziendale) {
      warnings.push({
        severity: 'WARNING',
        code: 'LANDLINE_REQUIRED',
        title: `Telefono fisso obbligatorio sopra ${r.requireLandlineAboveKwh} kWh`,
        detail: `${r.name} richiede anche il recapito fisso aziendale.`
      });
    }
    if (r.requireStampForBusiness && !c.timbroDisponibile) {
      warnings.push({
        severity: 'WARNING',
        code: 'STAMP_REQUIRED',
        title: `Timbro aziendale obbligatorio per ${r.name}`,
        detail: 'Applicare il timbro su ogni firma, secondo le istruzioni del fornitore.'
      });
    }
  }

  // 9. Validità formale codici anagrafici / fornitura
  if (c.codiceFiscale) {
    const cfOk = c.clientType === 'PRIVATE'
      ? validateCF(c.codiceFiscale).ok
      : (/^\d{11}$/.test(String(c.codiceFiscale).trim()) ? validatePIVA(c.codiceFiscale).ok : validateCF(c.codiceFiscale).ok);
    if (!cfOk) {
      blockers.push({ severity: 'BLOCKER', code: 'CF_INVALID', title: 'Codice Fiscale non valido', detail: 'Verifica carattere di controllo e struttura CF.' });
    }
  }
  if (c.cfAzienda) {
    const cfaOk = /^\d{11}$/.test(String(c.cfAzienda).trim()) ? validatePIVA(c.cfAzienda).ok : validateCF(c.cfAzienda).ok;
    if (!cfaOk) {
      blockers.push({ severity: 'BLOCKER', code: 'CF_AZIENDA_INVALID', title: 'Codice Fiscale azienda/condominio non valido', detail: 'Verifica le 11 cifre o i 16 caratteri del CF.' });
    }
  }
  if (c.rappCf && !validateCF(c.rappCf).ok) {
    blockers.push({ severity: 'BLOCKER', code: 'RAPP_CF_INVALID', title: 'Codice Fiscale legale rappresentante non valido', detail: 'Servono 16 caratteri di una persona fisica.' });
  }
  if (c.partitaIva && !validatePIVA(c.partitaIva).ok) {
    blockers.push({ severity: 'BLOCKER', code: 'PIVA_INVALID', title: 'Partita IVA non valida', detail: 'Verifica le 11 cifre della Partita IVA.' });
  }
  if (sp?.code) {
    if (sp.commodity === 'LUCE' && !validatePOD(sp.code)) {
      blockers.push({ severity: 'BLOCKER', code: 'POD_INVALID', title: 'Codice POD non valido', detail: 'Formato atteso: IT + 3 cifre + E + 8 cifre (es. IT001E12345678); per Areti (Roma) IT002E + 7 cifre + una lettera.' });
    }
    if (sp.commodity === 'GAS' && !validatePDR(sp.code)) {
      blockers.push({ severity: 'BLOCKER', code: 'PDR_INVALID', title: 'Codice PDR non valido', detail: 'Formato atteso: 14 cifre numeriche.' });
    }
  }
  if (r.requireGasProfileCode4 && (ct.commodity === 'GAS' || ct.commodity === 'DUAL') && (!sp?.gasProfiloPrelievo || !validateGasProfile(sp.gasProfiloPrelievo))) {
    warnings.push({
      severity: 'WARNING',
      code: 'GAS_PROFILE_REQUIRED',
      title: `Profilo di prelievo Gas (4 caratteri) richiesto da ${r.name}`,
      detail: 'Es. C3E1 (Uso C1-C5/T1-T2 + Zona climatica A-F + Giorni 1-3).'
    });
  }

  // 10. Checklist Documenti & Scadenze
  // Aziende e condomini: il documento è quello del rappresentante o dell'amministratore
  const docScad = isPriv ? c.docScadenza : c.rappDocScadenza || c.docScadenza;
  // Il giorno della scadenza il documento vale ancora
  const docExpired = docScad ? (monthsDiffFromToday(docScad) ?? -1) >= 1 / 30.4375 : false;
  const hasIdMedia = media.has('CI_FRONTE_RETRO') || media.has('PATENTE') || media.has('PASSAPORTO');
  reqDocs.push({
    label: r.requireColorId ? 'Documento d\'identità a colori nitido e valido' : 'Documento d\'identità valido',
    present: hasIdMedia && !docExpired,
    note: docExpired ? `ATTENZIONE: documento scaduto il ${docScad}` : (!hasIdMedia ? 'Caricare C.I./Patente/Passaporto nei Media' : undefined)
  });
  if (docExpired) {
    blockers.push({
      severity: 'BLOCKER',
      code: 'ID_EXPIRED',
      title: `Documento d'identità scaduto (${docScad})`,
      detail: 'Aggiornare il documento del cliente prima del caricamento.'
    });
  }

  if (r.requireTesseraSanitaria) {
    reqDocs.push({
      label: 'Tessera Sanitaria / Codice Fiscale',
      present: media.has('TESSERA_SANITARIA') || !!c.tesseraSanitariaFlag,
      note: 'Richiesta da alcuni fornitori.'
    });
  }

  const citt = (c.cittadinanza || '').trim().toUpperCase();
  const isForeign = citt && !['IT', 'ITA', 'ITALIA', 'ITALIANA', 'ITALIANO'].includes(citt);
  if (isForeign) {
    if (r.requireItalianDocForForeigners && (c.docTipo === 'PASSAPORTO' || !c.docNumero)) {
      warnings.push({ severity: 'WARNING', code: 'FOREIGN_ITALIAN_DOC', title: `${r.name}: richiesto documento italiano per cittadini stranieri`, detail: 'Verifica C.I. italiana.' });
    }
    if (r.foreignBornMustOwnOrDepositEur && sp?.titoloImmobile !== 'PROPRIETARIO') {
      warnings.push({ severity: 'WARNING', code: 'FOREIGN_DEPOSIT', title: `Nati all'estero non proprietari: deposito €${r.foreignBornMustOwnOrDepositEur}`, detail: `${r.name} richiede atto di proprietà o deposito anticipato.` });
    }
    if (isExtraEuCitizenship(c.cittadinanza)) reqDocs.push({
      label: 'Permesso di Soggiorno (extra-UE)',
      present: media.has('PERMESSO_SOGGIORNO') || !!c.permessoSoggiornoNum,
      note: 'Richiesto da alcuni fornitori per cittadini extracomunitari.'
    });
  }

  const needBill = r.requireBillForAll || (isBus && r.requireBillForBusiness);
  const hasBill = media.has('BOLLETTA_LUCE') || media.has('BOLLETTA_GAS');
  const billDay = hasBill && r.maxBillAgeMonths && input.latestBillDate ? input.latestBillDate.split('-').reverse().join('/') : null;
  // La data si legge dal documento e può essere sbagliata: avvisa, non blocca
  const billTooOld = billDay ? (monthsDiffFromToday(input.latestBillDate) ?? 0) > r.maxBillAgeMonths! : false;
  reqDocs.push({
    label: r.maxBillAgeMonths ? `Bolletta recente (< ${r.maxBillAgeMonths} mesi)` : 'Bolletta recente',
    present: hasBill && !billTooOld,
    note: billDay ? `Bolletta allegata emessa il ${billDay}` : hasBill && r.maxBillAgeMonths ? 'Controllare la data della bolletta: non si è potuta leggere dal documento' : needBill ? 'Obbligatoria per questo fornitore' : 'Consigliata'
  });
  if (billTooOld) {
    warnings.push({ severity: 'WARNING', code: 'BILL_OLD', title: `Bolletta allegata più vecchia di ${r.maxBillAgeMonths} mesi (emessa il ${billDay})`, detail: 'Data letta dal documento: controllarla e, se è giusta, allegare una bolletta più recente.' });
  }

  if (isBus && (r.requireVisuraForBusiness || c.regimeIva === 'AGEVOLATA_10' || c.acciseAgevolate)) {
    const visuraMonths = c.visuraDate ? monthsDiffFromToday(c.visuraDate) : null;
    const visuraExpired = visuraMonths !== null && r.maxVisuraAgeMonths ? visuraMonths > r.maxVisuraAgeMonths : false;
    reqDocs.push({
      label: r.maxVisuraAgeMonths ? `Visura Camerale (< ${r.maxVisuraAgeMonths} mesi)` : 'Visura Camerale',
      present: media.has('VISURA_CAMERALE') && !visuraExpired,
      note: visuraExpired ? `Visura datata ${c.visuraDate} (> ${r.maxVisuraAgeMonths} mesi)` : undefined
    });
    if (visuraExpired) {
      warnings.push({ severity: 'WARNING', code: 'VISURA_OLD', title: `Visura Camerale scaduta (${c.visuraDate})`, detail: `Richiedere visura aggiornata (< ${r.maxVisuraAgeMonths} mesi).` });
    }
  }

  if (ct.operationType === 'VOLTURA' || ct.operationType === 'SUBENTRO') {
    reqDocs.push({
      label: 'Titolo possesso immobile (Affitto/Proprietà) + Legge 80 / Modulo Voltura',
      present: media.has('DELEGA_TITOLO_IMMOBILE'),
      note: 'Spesso obbligatorio per volture e subentri.'
    });
  }
  if (r.requireContactModeDeclaration) {
    reqDocs.push({
      label: 'Dichiarazione verifica modalità contatto',
      present: Boolean(ct.contactType || c.modalitaContatto),
      note: `Obbligatoria per ${r.name}.`
    });
  }
  if (r.requireQcTimeSlot && !c.fasciaOrariaQc) {
    warnings.push({ severity: 'WARNING', code: 'QC_SLOT_MISSING', title: 'Fascia oraria Quality Call non indicata', detail: `${r.name} richiede di indicare le fasce orarie preferite.` });
  }
  if (r.forbidSellerDirectContactDuringQc) {
    info.push({ severity: 'INFO', code: 'NO_DIRECT_CONTACT_QC', title: 'DIVIETO contatto diretto con cliente', detail: `${r.name} vieta di contattare il cliente per telefono/WhatsApp durante la Quality Call (rischio KO e penale).` });
  }
  if (r.allowVatExemptionAtSignup === false && (c.regimeIva === 'AGEVOLATA_10' || c.acciseAgevolate)) {
    info.push({ severity: 'INFO', code: 'VAT_POST_ACTIVATION', title: 'Agevolazioni IVA/Accise solo post-attivazione', detail: `${r.name} non consente richiesta IVA/Accise in fase di contrattualizzazione.` });
  }
  if (r.confirmationMethod) {
    info.push({ severity: 'INFO', code: 'CONFIRMATION_FLOW', title: 'Flusso Conferma Cliente', detail: r.confirmationMethod });
  }
  if (r.originalDocsDeadline) {
    info.push({ severity: 'INFO', code: 'ORIGINALS_DEADLINE', title: 'Invio Originali Cartacei', detail: r.originalDocsDeadline });
  }

  const status: 'OK' | 'WARNING' | 'BLOCKED' = blockers.length > 0 ? 'BLOCKED' : warnings.length > 0 ? 'WARNING' : 'OK';
  return { status, blockers, warnings, info, requiredDocuments: reqDocs };
}
